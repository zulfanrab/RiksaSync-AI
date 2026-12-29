/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PageOverlayItem } from '../../types/scanner';

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar sisipan.'));
    img.src = src;
  });
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Gagal membaca data gambar.'));
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(blob);
  });
}

async function loadBlobAsDrawable(blob: Blob): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  // 1) createImageBitmap paling cepat & otomatis koreksi rotasi EXIF foto kamera iOS/Android
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            try {
              bitmap.close();
            } catch {
              // ignore
            }
          },
        };
      }
      bitmap.close();
    } catch {
      // Lanjut fallback ke HTMLImageElement
    }
  }

  // 2) Object URL -> HTMLImageElement
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(url);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w > 0 && h > 0) {
      return { source: img, width: w, height: h, cleanup: () => URL.revokeObjectURL(url) };
    }
    URL.revokeObjectURL(url);
  } catch {
    URL.revokeObjectURL(url);
  }

  // 3) Fallback terakhir: FileReader DataURL (untuk WebView Android tertentu yang ketat thd blob URL)
  const dataUrl = await readBlobAsDataUrl(blob);
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (w < 1 || h < 1) throw new Error('Dimensi gambar tidak valid.');
  return { source: img, width: w, height: h, cleanup: () => {} };
}

function canvasToBlob(canvas: HTMLCanvasElement, mime = 'image/jpeg', quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Gagal menghasilkan gambar komposit.'));
      },
      mime,
      quality
    );
  });
}

/**
 * Memangkas ruang kosong transparan di sekeliling tanda tangan/stempel
 * agar kotak pilih & penempatan di atas dokumen rapat dan presisi.
 */
export function trimTransparentCanvas(
  sourceCanvas: HTMLCanvasElement,
  padding = 10
): { dataUrl: string; width: number; height: number; aspectRatio: number } | null {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w < 2 || h < 2) return null;

  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (d[((row + x) << 2) + 3] > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const x0 = Math.max(0, minX - padding);
  const y0 = Math.max(0, minY - padding);
  const x1 = Math.min(w - 1, maxX + padding);
  const y1 = Math.min(h - 1, maxY + padding);
  const cw = Math.max(4, x1 - x0 + 1);
  const ch = Math.max(4, y1 - y0 + 1);

  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  const oCtx = out.getContext('2d');
  if (!oCtx) return null;
  oCtx.drawImage(sourceCanvas, x0, y0, cw, ch, 0, 0, cw, ch);

  const dataUrl = out.toDataURL('image/png');
  out.width = 0;
  out.height = 0;

  return {
    dataUrl,
    width: cw,
    height: ch,
    aspectRatio: cw / Math.max(1, ch),
  };
}

/**
 * Mengonversi file foto/gambar (TTD di kertas, stempel, materai, foto bukti) menjadi
 * dataUrl siap tempel. Jika `removeWhiteBg` aktif, latar kertas terang/abu-abu diubah
 * mulus menjadi transparan sambil mempertajam tinta hitam/biru/merah stempel.
 */
export async function prepareOverlayImageFromBlob(
  fileOrBlob: Blob,
  options: {
    removeWhiteBg: boolean;
    /** 135..235 (makin rendah makin agresif menghapus latar abu-abu) */
    whiteThreshold?: number;
    maxDimension?: number;
  }
): Promise<{ dataUrl: string; width: number; height: number; aspectRatio: number }> {
  const { removeWhiteBg, whiteThreshold = 195, maxDimension = 960 } = options;
  const loaded = await loadBlobAsDrawable(fileOrBlob);
  const canvas = document.createElement('canvas');

  try {
    const natW = loaded.width;
    const natH = loaded.height;
    const scale = Math.min(1, maxDimension / Math.max(1, natW, natH));
    const w = Math.max(16, Math.round(natW * scale));
    const h = Math.max(16, Math.round(natH * scale));

    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D tidak tersedia.');

    ctx.drawImage(loaded.source, 0, 0, w, h);

    if (removeWhiteBg) {
      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;

      // Estimasi warna kertas paling netral & terang di foto agar kertas redup/kuning tetap jadi transparan bersih
      let bgSum = 0;
      let bgCount = 0;
      const step = Math.max(1, Math.floor((w * h) / 4000));
      for (let i = 0; i < w * h; i += step) {
        const o = i << 2;
        if (d[o + 3] < 200) continue;
        const r = d[o];
        const g = d[o + 1];
        const b = d[o + 2];
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum > 120 && maxC - minC < 42) {
          bgSum += lum;
          bgCount++;
        }
      }
      const paperLum = bgCount > 20 ? Math.max(145, Math.min(255, bgSum / bgCount)) : 235;
      const normGain = 248 / paperLum;

      const softBand = 38;
      const hi = Math.max(125, Math.min(242, whiteThreshold));
      const lo = Math.max(60, hi - softBand);

      for (let i = 0; i < w * h; i++) {
        const o = i << 2;
        const a0 = d[o + 3];
        if (a0 < 8) {
          d[o + 3] = 0;
          continue;
        }
        const r = Math.min(255, d[o] * normGain);
        const g = Math.min(255, d[o + 1] * normGain);
        const b = Math.min(255, d[o + 2] * normGain);
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const chroma = maxC - minC;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        // Tinta berwarna (stempel biru/merah/ungu, pulpen biru) dijaga tetap solid meski cukup terang!
        const effectiveLum = lum - chroma * 0.65;

        if (effectiveLum >= hi) {
          d[o + 3] = 0;
        } else if (effectiveLum <= lo) {
          // Pekatkan tinta agar tidak pudar di atas kertas scan putih
          const inkBoost = chroma > 28 ? 0.92 : 0.78;
          d[o] = Math.max(0, Math.min(255, Math.round(d[o] * inkBoost)));
          d[o + 1] = Math.max(0, Math.min(255, Math.round(d[o + 1] * inkBoost)));
          d[o + 2] = Math.max(0, Math.min(255, Math.round(d[o + 2] * inkBoost)));
          d[o + 3] = a0;
        } else {
          const t = (hi - effectiveLum) / softBand; // 0..1
          const smoothAlpha = Math.round(a0 * Math.pow(t, 1.15));
          const inkBoost = chroma > 28 ? 0.94 : 0.84;
          d[o] = Math.max(0, Math.min(255, Math.round(d[o] * inkBoost)));
          d[o + 1] = Math.max(0, Math.min(255, Math.round(d[o + 1] * inkBoost)));
          d[o + 2] = Math.max(0, Math.min(255, Math.round(d[o + 2] * inkBoost)));
          d[o + 3] = smoothAlpha;
        }
      }

      ctx.putImageData(imgData, 0, 0);
      const trimmed = trimTransparentCanvas(canvas, 2);
      if (trimmed) return trimmed;
      return {
        dataUrl: canvas.toDataURL('image/png'),
        width: w,
        height: h,
        aspectRatio: w / Math.max(1, h),
      };
    }

    // Mode Foto Biasa: jika PNG/WebP transparan, pangkas ruang kosong transparan di pinggir agar rapat!
    const isPngLike = fileOrBlob.type === 'image/png' || fileOrBlob.type === 'image/webp';
    if (isPngLike) {
      const trimmedPng = trimTransparentCanvas(canvas, 2);
      if (trimmedPng) return trimmedPng;
    }
    const dataUrl = isPngLike ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
    return {
      dataUrl,
      width: w,
      height: h,
      aspectRatio: w / Math.max(1, h),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    loaded.cleanup();
  }
}

/**
 * Menggambar seluruh overlay (TTD, stempel, foto) di atas kanvas halaman sesuai posisi,
 * ukuran, rotasi, dan opasitas ternormalisasi.
 */
export async function drawOverlaysOnCanvasContext(
  ctx: CanvasRenderingContext2D,
  pageW: number,
  pageH: number,
  overlays: PageOverlayItem[]
): Promise<void> {
  if (!overlays || overlays.length === 0) return;

  for (const ov of overlays) {
    try {
      const img = await loadImageElement(ov.dataUrl);
      const drawW = Math.max(4, ov.width * pageW);
      const drawH = Math.max(4, ov.height * pageH);
      const cx = ov.cx * pageW;
      const cy = ov.cy * pageH;

      ctx.save();
      ctx.globalAlpha = Math.max(0.15, Math.min(1, ov.opacity ?? 1));
      ctx.translate(cx, cy);
      if (ov.rotation) {
        ctx.rotate((ov.rotation * Math.PI) / 180);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.restore();
    } catch {
      // Lewati overlay rusak agar proses ekspor halaman tetap berjalan
    }
  }
}

/**
 * Menggabungkan (flatten) semua overlay ke atas blob halaman resolusi tinggi
 * saat Simpan Arsip / Ekspor PDF / Kirim WhatsApp, sekaligus membuat thumbnail terbaru.
 */
export async function compositeOverlaysIntoPageBlob(
  baseBlob: Blob,
  overlays: PageOverlayItem[],
  jpegQuality = 0.92
): Promise<{ processedBlob: Blob; thumbBlob: Blob; width: number; height: number }> {
  const loaded = await loadBlobAsDrawable(baseBlob);
  const mainCanvas = document.createElement('canvas');
  const thumbCanvas = document.createElement('canvas');

  try {
    const w = loaded.width;
    const h = loaded.height;
    mainCanvas.width = w;
    mainCanvas.height = h;
    const ctx = mainCanvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D tidak tersedia.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(loaded.source, 0, 0, w, h);

    await drawOverlaysOnCanvasContext(ctx, w, h, overlays);

    const processedBlob = await canvasToBlob(mainCanvas, 'image/jpeg', jpegQuality);

    const tScale = Math.min(1, 320 / Math.max(1, w, h));
    const tw = Math.max(48, Math.round(w * tScale));
    const th = Math.max(48, Math.round(h * tScale));
    thumbCanvas.width = tw;
    thumbCanvas.height = th;
    const tCtx = thumbCanvas.getContext('2d');
    const thumbBlob = tCtx
      ? (tCtx.drawImage(mainCanvas, 0, 0, tw, th), await canvasToBlob(thumbCanvas, 'image/jpeg', 0.75))
      : processedBlob;

    return { processedBlob, thumbBlob, width: w, height: h };
  } finally {
    mainCanvas.width = 0;
    mainCanvas.height = 0;
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
    loaded.cleanup();
  }
}

/**
 * Menghitung ukuran awal ternormalisasi (width, height) overlay di atas halaman dengan rasio
 * halaman `pageW / pageH`, sehingga gambar tidak pernah gepeng.
 */
export function computeNormalizedOverlayBox(
  overlayAspectRatio: number,
  pageW: number,
  pageH: number,
  targetWidthFraction = 0.34
): { width: number; height: number } {
  const safePageW = Math.max(1, pageW);
  const safePageH = Math.max(1, pageH);
  const safeAr = Math.max(0.15, Math.min(8, overlayAspectRatio || 1));

  let normW = Math.max(0.1, Math.min(0.65, targetWidthFraction));
  let normH = (normW * safePageW) / (safeAr * safePageH);

  // Jaga agar tinggi tidak melampaui 45% tinggi halaman untuk gambar vertikal (misal pas foto/materai)
  if (normH > 0.42) {
    const k = 0.42 / normH;
    normH *= k;
    normW *= k;
  }

  return { width: normW, height: normH };
}

/**
 * Menyesuaikan koordinat overlay ketika halaman diputar 90° searah jarum jam
 * agar tanda tangan/foto ikut berputar mulus bersama dokumen tanpa gepeng.
 */
export function rotateOverlaysClockwise90(
  overlays: PageOverlayItem[],
  oldPageW: number,
  oldPageH: number
): PageOverlayItem[] {
  const safeW = Math.max(1, oldPageW);
  const safeH = Math.max(1, oldPageH);
  return overlays.map((ov) => {
    let nextRot = (ov.rotation + 90) % 360;
    if (nextRot > 180) nextRot -= 360;
    if (nextRot <= -180) nextRot += 360;
    return {
      ...ov,
      cx: 1 - ov.cy,
      cy: ov.cx,
      // Dimensi piksel lokal gambar tetap sama (rotasi CSS/canvas yang memutarnya 90°),
      // sehingga lebar ternormalisasi baru = (ov.width * oldW) / newW (= oldH)
      width: (ov.width * safeW) / safeH,
      height: (ov.height * safeH) / safeW,
      rotation: nextRot,
    };
  });
}
