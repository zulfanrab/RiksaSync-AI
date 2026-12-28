/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  detectDocumentCorners,
  processDocumentPipeline,
  type CornerDetectionResult,
  type ProcessDocumentOptions,
} from './cvCore';
import type { CvWorkerPayload, CvWorkerRequest, CvWorkerResponse } from './cvWorker';

// ──────────────────────────────────────────────────────────────────────────────
// Web Worker Manager (On-demand, zero-copy ArrayBuffer transfer, safe fallback)
// ──────────────────────────────────────────────────────────────────────────────

interface PendingJob {
  resolve: (res: CvWorkerResponse) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let workerUnavailable = false;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();

function getCvWorker(): Worker | null {
  if (workerUnavailable || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;

  try {
    const w = new Worker(new URL('./cvWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<CvWorkerResponse>) => {
      const data = ev.data;
      const pending = pendingJobs.get(data.id);
      if (!pending) return;
      pendingJobs.delete(data.id);
      if (data.ok === false) {
        pending.reject(new Error(data.error));
      } else {
        pending.resolve(data);
      }
    };
    w.onerror = () => {
      workerUnavailable = true;
      for (const [, p] of pendingJobs) {
        p.reject(new Error('CV Worker error'));
      }
      pendingJobs.clear();
      try {
        w.terminate();
      } catch {
        // ignore
      }
      workerInstance = null;
    };
    workerInstance = w;
    return w;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

export function disposeCvWorker(): void {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // ignore
    }
    workerInstance = null;
  }
  pendingJobs.clear();
}

async function runWorkerRequest(req: CvWorkerPayload, transfer: Transferable[]): Promise<CvWorkerResponse> {
  const worker = getCvWorker();
  if (!worker) {
    // Graceful main-thread fallback (Safari 14 / restricted WebView)
    if (req.type === 'detect') {
      const result = detectDocumentCorners(new Uint8ClampedArray(req.buffer), req.width, req.height);
      return { id: 0, ok: true, type: 'detect', result };
    }
    const processed = processDocumentPipeline(new Uint8ClampedArray(req.buffer), req.width, req.height, req.options);
    return {
      id: 0,
      ok: true,
      type: 'process',
      buffer: processed.rgba.buffer as ArrayBuffer,
      width: processed.width,
      height: processed.height,
    };
  }

  const id = nextJobId++;
  return new Promise<CvWorkerResponse>((resolve, reject) => {
    pendingJobs.set(id, { resolve, reject });
    worker.postMessage({ ...req, id } as CvWorkerRequest, transfer);
  });
}

// ──────────────────────────────────────────────────────────────────────────────
// Canvas & Bitmap Helpers (Aman terhadap limit memori Safari iOS)
// ──────────────────────────────────────────────────────────────────────────────

async function decodeBlobToDrawable(blob: Blob): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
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
    } catch {
      // Fallback ke HTMLImageElement jika format/EXIF ditolak createImageBitmap
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.88): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal mengonversi hasil scan ke JPEG.'));
      },
      'image/jpeg',
      quality
    );
  });
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Normalisasi foto kamera 12-50MP saat masuk ke maks ~2480px (~300 DPI A4)
 * agar memori HP aman dan pemrosesan cepat tanpa mengorbankan ketajaman teks.
 */
export async function normalizeInputImageBlob(
  fileOrBlob: Blob,
  maxLongSide = 2480,
  jpegQuality = 0.92
): Promise<{ blob: Blob; width: number; height: number }> {
  const decoded = await decodeBlobToDrawable(fileOrBlob);
  try {
    const longSide = Math.max(decoded.width, decoded.height);
    const scale = longSide > maxLongSide ? maxLongSide / longSide : 1;
    const width = Math.max(64, Math.round(decoded.width * scale));
    const height = Math.max(64, Math.round(decoded.height * scale));

    // Jika sudah JPEG dan ukuran <= maxLongSide, tetap render lewat canvas untuk
    // mem-bake orientasi EXIF secara konsisten di semua browser.
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D tidak tersedia.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);
    const outBlob = await canvasToJpegBlob(canvas, jpegQuality);
    releaseCanvas(canvas);
    return { blob: outBlob, width, height };
  } finally {
    decoded.cleanup();
  }
}

export async function getBlobImageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  const decoded = await decodeBlobToDrawable(blob);
  try {
    return { width: decoded.width, height: decoded.height };
  } finally {
    decoded.cleanup();
  }
}

/**
 * Deteksi 4 sudut kertas otomatis dari blob foto (dijalankan di Web Worker).
 */
export async function detectCornersFromBlob(blob: Blob): Promise<CornerDetectionResult> {
  const decoded = await decodeBlobToDrawable(blob);
  const canvas = document.createElement('canvas');
  try {
    const maxDetectSide = 480;
    const scale = Math.min(1, maxDetectSide / Math.max(decoded.width, decoded.height));
    const w = Math.max(48, Math.round(decoded.width * scale));
    const h = Math.max(48, Math.round(decoded.height * scale));

    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D tidak tersedia.');
    ctx.drawImage(decoded.source, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const buffer = imgData.data.buffer as ArrayBuffer;

    const resp = await runWorkerRequest({ type: 'detect', buffer, width: w, height: h }, [buffer]);
    if (resp.ok && resp.type === 'detect') {
      return resp.result;
    }
    throw new Error('Deteksi sudut gagal.');
  } finally {
    releaseCanvas(canvas);
    decoded.cleanup();
  }
}

let liveDetectBusy = false;

/**
 * Deteksi 4 sudut ringan untuk pratinjau viewfinder kamera langsung (non-blocking).
 */
export async function detectCornersFromVideoElement(
  video: HTMLVideoElement
): Promise<CornerDetectionResult | null> {
  if (liveDetectBusy || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return null;
  }
  liveDetectBusy = true;
  const canvas = document.createElement('canvas');
  try {
    const maxSide = 320;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(64, Math.round(video.videoWidth * scale));
    const h = Math.max(64, Math.round(video.videoHeight * scale));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const buffer = imgData.data.buffer as ArrayBuffer;
    const resp = await runWorkerRequest({ type: 'detect', buffer, width: w, height: h }, [buffer]);
    return resp.ok && resp.type === 'detect' ? resp.result : null;
  } catch {
    return null;
  } finally {
    releaseCanvas(canvas);
    liveDetectBusy = false;
  }
}

/**
 * Proses lengkap 1 halaman: Perspective Warp + Rotasi + Shadow Removal + Filter + Brightness/Contrast.
 * Menghasilkan blob siap pakai + thumbnail ringan untuk daftar halaman & sampul arsip.
 */
export async function processPageFromBlob(
  originalBlob: Blob,
  options: ProcessDocumentOptions & { jpegQuality?: number }
): Promise<{
  processedBlob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
}> {
  const decoded = await decodeBlobToDrawable(originalBlob);
  const srcCanvas = document.createElement('canvas');
  const outCanvas = document.createElement('canvas');
  const thumbCanvas = document.createElement('canvas');

  try {
    // Decode sumber secukupnya untuk menghemat RAM saat live preview
    const srcMax = Math.min(2480, Math.max(options.maxDimension + 200, 1400));
    const scale = Math.min(1, srcMax / Math.max(decoded.width, decoded.height));
    const sw = Math.max(64, Math.round(decoded.width * scale));
    const sh = Math.max(64, Math.round(decoded.height * scale));

    srcCanvas.width = sw;
    srcCanvas.height = sh;
    const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (!sCtx) throw new Error('Canvas 2D tidak tersedia.');
    sCtx.drawImage(decoded.source, 0, 0, sw, sh);
    const srcData = sCtx.getImageData(0, 0, sw, sh);
    const buffer = srcData.data.buffer as ArrayBuffer;

    const resp = await runWorkerRequest(
      {
        type: 'process',
        buffer,
        width: sw,
        height: sh,
        options,
      },
      [buffer]
    );

    if (!resp.ok || resp.type !== 'process') {
      throw new Error('Pemrosesan halaman gagal.');
    }

    const outRgba = new Uint8ClampedArray(resp.buffer);
    outCanvas.width = resp.width;
    outCanvas.height = resp.height;
    const oCtx = outCanvas.getContext('2d');
    if (!oCtx) throw new Error('Canvas output tidak tersedia.');
    oCtx.putImageData(new ImageData(outRgba, resp.width, resp.height), 0, 0);

    const processedBlob = await canvasToJpegBlob(outCanvas, options.jpegQuality ?? 0.88);

    // Generate lightweight thumbnail (max 340px)
    const tScale = Math.min(1, 340 / Math.max(resp.width, resp.height));
    const tw = Math.max(48, Math.round(resp.width * tScale));
    const th = Math.max(48, Math.round(resp.height * tScale));
    thumbCanvas.width = tw;
    thumbCanvas.height = th;
    const tCtx = thumbCanvas.getContext('2d');
    if (!tCtx) {
      return { processedBlob, thumbBlob: processedBlob, width: resp.width, height: resp.height };
    }
    tCtx.drawImage(outCanvas, 0, 0, tw, th);
    const thumbBlob = await canvasToJpegBlob(thumbCanvas, 0.72);

    return {
      processedBlob,
      thumbBlob,
      width: resp.width,
      height: resp.height,
    };
  } finally {
    releaseCanvas(srcCanvas);
    releaseCanvas(outCanvas);
    releaseCanvas(thumbCanvas);
    decoded.cleanup();
  }
}

/**
 * Re-encode 1 halaman hasil scan ke resolusi & target ukuran KB tertentu (untuk preset PDF WA/Standar/HD).
 */
export async function encodePageForPdfPreset(
  blob: Blob,
  maxLongSide: number,
  initialQuality: number,
  targetMaxBytes?: number
): Promise<{ bytes: Uint8Array; width: number; height: number; sizeBytes: number }> {
  const decoded = await decodeBlobToDrawable(blob);
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, maxLongSide / Math.max(decoded.width, decoded.height));
    const w = Math.max(64, Math.round(decoded.width * scale));
    const h = Math.max(64, Math.round(decoded.height * scale));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D tidak tersedia.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(decoded.source, 0, 0, w, h);

    let quality = initialQuality;
    let encoded = await canvasToJpegBlob(canvas, quality);

    // Penyesuaian kualitas adaptif khusus mode Ringan WA agar konsisten ~150–300 KB/hal
    if (targetMaxBytes && encoded.size > targetMaxBytes) {
      for (const nextQ of [Math.min(quality - 0.12, 0.62), 0.52, 0.44]) {
        if (nextQ >= quality) continue;
        quality = nextQ;
        encoded = await canvasToJpegBlob(canvas, quality);
        if (encoded.size <= targetMaxBytes) break;
      }
    }

    const bytes = new Uint8Array(await encoded.arrayBuffer());
    return { bytes, width: w, height: h, sizeBytes: bytes.byteLength };
  } finally {
    releaseCanvas(canvas);
    decoded.cleanup();
  }
}
