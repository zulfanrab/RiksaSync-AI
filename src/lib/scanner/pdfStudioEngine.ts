/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lossless PDF Studio Engine (powered by `pdf-lib` + `pdfjs-dist` thumbnails, both lazy-loaded on demand):
 * - Gabung (Merge) banyak file PDF (dan bisa campur foto JPG/PNG) TANPA merasterisasi teks asli PDF!
 * - Hapus halaman, ubah urutan halaman, putar 90° (lossless PDF /Rotate), dan pisah/ekstrak halaman tertentu (Split).
 * - Output 100% vektor tajam, teks tetap bisa diseleksi/dicari, ukuran file efisien, dan TANPA WATERMARK.
 */

import { getPdfJs, isPdfFile } from './pdfTools';

export type StudioRotation = 0 | 90 | 180 | 270;

export interface PdfStudioSource {
  id: string;
  name: string;
  kind: 'pdf' | 'image';
  bytes: Uint8Array;
  mime: string;
  pageCount: number;
  fileSizeBytes: number;
  colorIndex: number;
}

export interface PdfStudioPageItem {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceColorIndex: number;
  /** 0-based index di dalam file sumber (0 untuk gambar tunggal) */
  sourcePageIndex: number;
  /** Rotasi tambahan searah jarum jam (0 | 90 | 180 | 270) */
  rotation: StudioRotation;
  /** Object URL thumbnail JPEG ringan untuk preview grid */
  thumbUrl: string;
  aspectRatio: number;
}

export const SOURCE_BADGE_COLORS = [
  'bg-emerald-50 text-emerald-700 border-emerald-200',
  'bg-sky-50 text-sky-700 border-sky-200',
  'bg-amber-50 text-amber-800 border-amber-200',
  'bg-violet-50 text-violet-700 border-violet-200',
  'bg-rose-50 text-rose-700 border-rose-200',
  'bg-teal-50 text-teal-700 border-teal-200',
];

function makeStudioId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeStudioPdfError(err: any, fileName: string): Error {
  const msg = String(err?.message || err || '');
  const name = String(err?.name || '');
  if (name === 'PasswordException' || /password|encrypted/i.test(msg)) {
    return new Error(`"${fileName}" terkunci password. Buka proteksi PDF terlebih dahulu.`);
  }
  if (name === 'InvalidPDFException' || /invalid pdf|header|xref|not a pdf/i.test(msg)) {
    return new Error(`"${fileName}" bukan file PDF yang valid atau rusak.`);
  }
  return new Error(`Gagal membuka "${fileName}": ${msg || 'kesalahan tak terduga'}`);
}

function canvasToThumbBlob(canvas: HTMLCanvasElement, quality = 0.78): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal membuat pratinjau halaman.'))),
      'image/jpeg',
      quality
    );
  });
}

/**
 * Mengonversi gambar non-JPG/PNG (mis. WebP/BMP) ke JPEG standar agar 100% didukung oleh `pdf-lib`.
 */
async function normalizeImageForPdfLib(file: File | Blob): Promise<{
  bytes: Uint8Array;
  mime: 'image/jpeg' | 'image/png';
  thumbUrl: string;
  aspectRatio: number;
}> {
  const rawType = (file.type || '').toLowerCase();
  const url = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      el.src = url;
    });

    const natW = Math.max(1, img.naturalWidth || img.width);
    const natH = Math.max(1, img.naturalHeight || img.height);
    const aspectRatio = natW / natH;

    // Buat thumbnail ringan (~320px sisi panjang)
    const tScale = Math.min(1, 320 / Math.max(natW, natH));
    const tw = Math.max(32, Math.round(natW * tScale));
    const th = Math.max(32, Math.round(natH * tScale));
    const tCanvas = document.createElement('canvas');
    tCanvas.width = tw;
    tCanvas.height = th;
    const tCtx = tCanvas.getContext('2d');
    let thumbUrl = '';
    if (tCtx) {
      tCtx.fillStyle = '#ffffff';
      tCtx.fillRect(0, 0, tw, th);
      tCtx.drawImage(img, 0, 0, tw, th);
      const tBlob = await canvasToThumbBlob(tCanvas, 0.78);
      thumbUrl = URL.createObjectURL(tBlob);
    }
    tCanvas.width = 0;
    tCanvas.height = 0;

    if (rawType === 'image/jpeg' || rawType === 'image/jpg') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return { bytes, mime: 'image/jpeg', thumbUrl, aspectRatio };
    }
    if (rawType === 'image/png') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return { bytes, mime: 'image/png', thumbUrl, aspectRatio };
    }

    // Format lain (WebP/GIF/BMP) -> encode JPEG tajam maks 2400px
    const eScale = Math.min(1, 2400 / Math.max(natW, natH));
    const ew = Math.max(32, Math.round(natW * eScale));
    const eh = Math.max(32, Math.round(natH * eScale));
    const eCanvas = document.createElement('canvas');
    eCanvas.width = ew;
    eCanvas.height = eh;
    const eCtx = eCanvas.getContext('2d');
    if (!eCtx) throw new Error('Canvas 2D tidak tersedia.');
    eCtx.fillStyle = '#ffffff';
    eCtx.fillRect(0, 0, ew, eh);
    eCtx.drawImage(img, 0, 0, ew, eh);
    const jpegBlob = await canvasToThumbBlob(eCanvas, 0.92);
    eCanvas.width = 0;
    eCanvas.height = 0;
    const bytes = new Uint8Array(await jpegBlob.arrayBuffer());
    return { bytes, mime: 'image/jpeg', thumbUrl, aspectRatio };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Memuat 1 file PDF atau gambar ke dalam PDF Studio:
 * - Memvalidasi integritas PDF dengan `pdf-lib`
 * - Merender thumbnail cepat (~300px) per halaman dengan `pdfjs-dist` agar halaman terlihat jelas di grid
 */
export async function loadFileIntoPdfStudio(
  file: File,
  colorIndex: number,
  onProgress?: (label: string) => void
): Promise<{ source: PdfStudioSource; pages: PdfStudioPageItem[] }> {
  const fileName = file.name || (isPdfFile(file) ? 'Dokumen.pdf' : 'Gambar.jpg');
  const sourceId = makeStudioId('src');

  if (!isPdfFile(file)) {
    onProgress?.(`Membaca gambar "${fileName}"...`);
    const imgInfo = await normalizeImageForPdfLib(file);
    const source: PdfStudioSource = {
      id: sourceId,
      name: fileName,
      kind: 'image',
      bytes: imgInfo.bytes,
      mime: imgInfo.mime,
      pageCount: 1,
      fileSizeBytes: imgInfo.bytes.byteLength,
      colorIndex,
    };
    const pages: PdfStudioPageItem[] = [
      {
        id: makeStudioId('pg'),
        sourceId,
        sourceName: fileName,
        sourceColorIndex: colorIndex,
        sourcePageIndex: 0,
        rotation: 0,
        thumbUrl: imgInfo.thumbUrl,
        aspectRatio: imgInfo.aspectRatio,
      },
    ];
    return { source, pages };
  }

  // File PDF: simpan bytes murni untuk penggabungan lossless
  onProgress?.(`Memvalidasi "${fileName}"...`);
  const rawBytes = new Uint8Array(await file.arrayBuffer());

  try {
    const { PDFDocument } = await import('pdf-lib');
    // Validasi awal agar PDF terkunci/rusak langsung tertangkap jelas
    const checkDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: false });
    const pageCount = checkDoc.getPageCount();
    if (pageCount < 1) {
      throw new Error('File PDF tidak memiliki halaman.');
    }

    const source: PdfStudioSource = {
      id: sourceId,
      name: fileName,
      kind: 'pdf',
      bytes: rawBytes,
      mime: 'application/pdf',
      pageCount,
      fileSizeBytes: rawBytes.byteLength,
      colorIndex,
    };

    // Render thumbnail ringan pakai PDF.js (pakai copy buffer karena PDF.js bisa mentransfer ArrayBuffer ke worker!)
    const pdfjs = await getPdfJs();
    const pdfjsCopy = new Uint8Array(rawBytes);
    const loadingTask = pdfjs.getDocument({
      data: pdfjsCopy,
      useSystemFonts: true,
      isEvalSupported: false,
    });
    const pdfDoc = await loadingTask.promise;

    const pages: PdfStudioPageItem[] = [];
    try {
      const renderCount = Math.min(pageCount, pdfDoc.numPages);
      for (let i = 1; i <= renderCount; i++) {
        onProgress?.(`Membuat pratinjau "${fileName}" (${i}/${renderCount})...`);
        await new Promise<void>((r) => requestAnimationFrame(() => r()));

        const page = await pdfDoc.getPage(i);
        const canvas = document.createElement('canvas');
        try {
          const baseVp = page.getViewport({ scale: 1 });
          const longSide = Math.max(1, baseVp.width, baseVp.height);
          const scale = Math.max(0.25, Math.min(1.0, 300 / longSide));
          const vp = page.getViewport({ scale });
          const w = Math.max(32, Math.round(vp.width));
          const h = Math.max(32, Math.round(vp.height));

          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { alpha: false });
          let thumbUrl = '';
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            const thumbBlob = await canvasToThumbBlob(canvas, 0.76);
            thumbUrl = URL.createObjectURL(thumbBlob);
          }

          pages.push({
            id: makeStudioId('pg'),
            sourceId,
            sourceName: fileName,
            sourceColorIndex: colorIndex,
            sourcePageIndex: i - 1,
            rotation: 0,
            thumbUrl,
            aspectRatio: baseVp.width / Math.max(1, baseVp.height),
          });
        } finally {
          canvas.width = 0;
          canvas.height = 0;
          page.cleanup();
        }
      }
    } finally {
      try {
        await pdfDoc.destroy();
      } catch {
        // ignore
      }
    }

    return { source, pages };
  } catch (err) {
    throw normalizeStudioPdfError(err, fileName);
  }
}

/**
 * Membangun file PDF output secara LOSSLESS (vektor asli tetap tajam, teks tetap bisa diseleksi,
 * ukuran file tetap hemat, dan TANPA WATERMARK) berdasarkan urutan halaman, penghapusan, dan rotasi pengguna.
 */
export async function buildLosslessPdfFromPages(params: {
  sources: PdfStudioSource[];
  pages: PdfStudioPageItem[];
  title?: string;
  onProgress?: (label: string) => void;
}): Promise<{
  blob: Blob;
  bytes: Uint8Array;
  pageCount: number;
  sizeBytes: number;
}> {
  const { sources, pages, title, onProgress } = params;
  if (!pages || pages.length === 0) {
    throw new Error('Minimal harus ada 1 halaman untuk disimpan ke PDF.');
  }

  onProgress?.('Menyiapkan penyusun PDF lossless...');
  const { PDFDocument, degrees } = await import('pdf-lib');

  const sourceMap = new Map<string, PdfStudioSource>();
  for (const s of sources) {
    sourceMap.set(s.id, s);
  }

  const loadedPdfDocs = new Map<string, Awaited<ReturnType<typeof PDFDocument.load>>>();
  const outDoc = await PDFDocument.create();
  outDoc.setTitle(title || 'Dokumen PDF AksaraSync');
  outDoc.setCreator('AksaraSync PDF Studio');
  outDoc.setProducer('AksaraSync');

  for (let i = 0; i < pages.length; i++) {
    const item = pages[i];
    const src = sourceMap.get(item.sourceId);
    if (!src) continue;

    if (i === 0 || i % 5 === 0 || i === pages.length - 1) {
      onProgress?.(`Menyusun halaman ${i + 1}/${pages.length}...`);
    }

    if (src.kind === 'pdf') {
      let srcDoc = loadedPdfDocs.get(src.id);
      if (!srcDoc) {
        srcDoc = await PDFDocument.load(src.bytes, { ignoreEncryption: false });
        loadedPdfDocs.set(src.id, srcDoc);
      }

      const [copiedPage] = await outDoc.copyPages(srcDoc, [item.sourcePageIndex]);
      if (item.rotation !== 0) {
        const currentAngle = copiedPage.getRotation().angle || 0;
        const nextAngle = ((currentAngle + item.rotation) % 360 + 360) % 360;
        copiedPage.setRotation(degrees(nextAngle));
      }
      outDoc.addPage(copiedPage);
    } else {
      // Embed foto JPG/PNG pada halaman A4 proporsional
      const embedded =
        src.mime === 'image/png'
          ? await outDoc.embedPng(src.bytes)
          : await outDoc.embedJpg(src.bytes);
      const imgW = Math.max(1, embedded.width);
      const imgH = Math.max(1, embedded.height);
      const isLandscape = imgW > imgH * 1.04;
      const pageW = isLandscape ? 841.89 : 595.28; // A4 dalam PDF points (72 DPI)
      const pageH = isLandscape ? 595.28 : 841.89;
      const margin = 12;
      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2;

      const scale = Math.min(availW / imgW, availH / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;
      const x = (pageW - drawW) / 2;
      const y = (pageH - drawH) / 2;

      const page = outDoc.addPage([pageW, pageH]);
      page.drawImage(embedded, { x, y, width: drawW, height: drawH });
      if (item.rotation !== 0) {
        page.setRotation(degrees(item.rotation));
      }
    }
  }

  if (outDoc.getPageCount() === 0) {
    throw new Error('Tidak ada halaman valid yang dapat disusun.');
  }

  onProgress?.('Mengemas file PDF akhir...');
  const outBytes = await outDoc.save({ useObjectStreams: true });
  // Salin ke ArrayBuffer baru agar kompatibel ketat dengan TypeScript DOM BlobPart
  const cleanBytes = new Uint8Array(outBytes.byteLength);
  cleanBytes.set(outBytes);
  const blob = new Blob([cleanBytes], { type: 'application/pdf' });

  return {
    blob,
    bytes: cleanBytes,
    pageCount: outDoc.getPageCount(),
    sizeBytes: cleanBytes.byteLength,
  };
}

/**
 * Mengurai string rentang halaman ala iLovePDF, contoh:
 * "1-3, 5, 8-9" -> [0, 1, 2, 4, 7, 8] (indeks 0-based unik & terurut).
 */
export function parsePageRangeSelection(rawInput: string, totalPages: number): number[] {
  const safeTotal = Math.max(0, Math.floor(totalPages));
  if (!rawInput || safeTotal === 0) return [];

  const result = new Set<number>();
  const parts = rawInput
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    const rangeMatch = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      let start = parseInt(rangeMatch[1], 10);
      let end = parseInt(rangeMatch[2], 10);
      if (start > end) [start, end] = [end, start];
      const clampedStart = Math.max(1, start);
      const clampedEnd = Math.min(safeTotal, end);
      for (let p = clampedStart; p <= clampedEnd; p++) {
        result.add(p - 1);
      }
      continue;
    }

    const singleMatch = /^(\d+)$/.exec(part);
    if (singleMatch) {
      const p = parseInt(singleMatch[1], 10);
      if (p >= 1 && p <= safeTotal) {
        result.add(p - 1);
      }
    }
  }

  return Array.from(result).sort((a, b) => a - b);
}

/**
 * Membuat saran nama file PDF bersih dari daftar file sumber & mode yang dipakai.
 */
export function buildDefaultStudioFileName(
  sources: PdfStudioSource[],
  mode: 'merge' | 'organize' | 'split'
): string {
  const today = new Date();
  const dateTag = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;

  if (sources.length === 1) {
    const base =
      sources[0].name
        .replace(/\.[^.]+$/, '')
        .replace(/[_<>:"/\\|?*]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || 'Dokumen';
    const suffix = mode === 'split' ? 'Ekstrak' : 'Edit';
    return `${base} ${suffix}.pdf`;
  }
  if (sources.length > 1) {
    const firstBase =
      sources[0].name
        .replace(/\.[^.]+$/, '')
        .replace(/[_<>:"/\\|?*]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 36) || 'Dokumen';
    return `Gabungan ${firstBase} +${sources.length - 1} file ${dateTag}.pdf`;
  }
  return `Dokumen PDF ${dateTag}.pdf`;
}
