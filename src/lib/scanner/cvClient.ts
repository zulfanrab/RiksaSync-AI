/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  detectDocumentCorners,
  enhanceWarpedDocumentInPlace,
  processDocumentPipeline,
  warpAndRotateDocument,
  type CornerDetectionResult,
  type ProcessDocumentOptions,
} from './cvCore';
import type { CvWorkerPayload, CvWorkerRequest, CvWorkerResponse } from './cvWorker';
import type { PageRotation, QuadCorners } from '../../types/scanner';

// ──────────────────────────────────────────────────────────────────────────────
// Web Worker Manager + Main-Thread Fallback Cache
// ──────────────────────────────────────────────────────────────────────────────

interface PendingJob {
  resolve: (res: CvWorkerResponse) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let workerUnavailable = false;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();
const fallbackWarpedCache = new Map<string, { rgba: Uint8ClampedArray; width: number; height: number }>();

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
  fallbackWarpedCache.clear();
}

export function buildWarpCacheKey(
  pageId: string,
  corners: QuadCorners,
  rotation: PageRotation,
  maxDimension: number
): string {
  const c = corners.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';');
  return `${pageId}|${rotation}|${maxDimension}|${c}`;
}

export function clearCvWorkerCache(cacheKey?: string): void {
  if (cacheKey) fallbackWarpedCache.delete(cacheKey);
  else fallbackWarpedCache.clear();
  const w = getCvWorker();
  if (w) {
    const id = nextJobId++;
    w.postMessage({ id, type: 'clear-cache', cacheKey } as CvWorkerRequest);
  }
}

/**
 * Memanaskan model AI DocAligner LCNet100 secara diam-diam di Web Worker (lazy on-demand saat Scanner dibuka).
 * Tidak pernah melempar error jika offline sebelum cache pertama; sistem otomatis memakai Oblique Hough v6.
 */
export function warmupAiCornerDetectorInWorker(): void {
  runWorkerRequest({ type: 'warmup-ai' }, []).catch(() => {});
}

async function runWorkerRequest(req: CvWorkerPayload, transfer: Transferable[]): Promise<CvWorkerResponse> {
  const worker = getCvWorker();
  if (!worker) {
    if (req.type === 'warmup-ai') {
      return { id: 0, ok: true, type: 'warmed', ready: false };
    }
    if (req.type === 'detect') {
      const result = detectDocumentCorners(new Uint8ClampedArray(req.buffer), req.width, req.height);
      return { id: 0, ok: true, type: 'detect', result };
    }
    if (req.type === 'clear-cache') {
      if (req.cacheKey) fallbackWarpedCache.delete(req.cacheKey);
      else fallbackWarpedCache.clear();
      return { id: 0, ok: true, type: 'cleared' };
    }
    if (req.type === 'enhance-cached') {
      const cached = fallbackWarpedCache.get(req.cacheKey);
      if (!cached) return { id: 0, ok: true, type: 'cache-miss' };
      const working = new Uint8ClampedArray(cached.rgba);
      enhanceWarpedDocumentInPlace(working, cached.width, cached.height, req.options);
      return {
        id: 0,
        ok: true,
        type: 'process',
        buffer: working.buffer as ArrayBuffer,
        width: cached.width,
        height: cached.height,
      };
    }
    if (req.cacheKey) {
      const warped = warpAndRotateDocument(
        new Uint8ClampedArray(req.buffer),
        req.width,
        req.height,
        req.options.corners,
        req.options.rotation,
        req.options.maxDimension
      );
      fallbackWarpedCache.set(req.cacheKey, {
        rgba: new Uint8ClampedArray(warped.rgba),
        width: warped.width,
        height: warped.height,
      });
      enhanceWarpedDocumentInPlace(warped.rgba, warped.width, warped.height, {
        filter: req.options.filter,
        brightness: req.options.brightness,
        contrast: req.options.contrast,
        shadowRemoval: req.options.shadowRemoval,
      });
      return {
        id: 0,
        ok: true,
        type: 'process',
        buffer: warped.rgba.buffer as ArrayBuffer,
        width: warped.width,
        height: warped.height,
      };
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
// Canvas & Bitmap Helpers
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
      // Fallback ke HTMLImageElement
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca gambar.'));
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

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.9): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal membuat gambar JPEG.'));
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
 * Single-pass ingest: decode 1x -> simpan sumber pra-crop hingga 3200px (agar setelah meja di sekeliling
 * kertas dipotong, area kertas tetap memiliki ~2200-2500px tajam!) + langsung deteksi 4 sudut di Worker.
 */
export async function ingestAndDetectImageBlob(
  fileOrBlob: Blob,
  maxLongSide = 3200,
  jpegQuality = 0.94
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  detection: CornerDetectionResult;
}> {
  const decoded = await decodeBlobToDrawable(fileOrBlob);
  const normCanvas = document.createElement('canvas');
  const detectCanvas = document.createElement('canvas');

  try {
    const longSide = Math.max(decoded.width, decoded.height);
    const scale = longSide > maxLongSide ? maxLongSide / longSide : 1;
    const width = Math.max(64, Math.round(decoded.width * scale));
    const height = Math.max(64, Math.round(decoded.height * scale));

    normCanvas.width = width;
    normCanvas.height = height;
    const nCtx = normCanvas.getContext('2d');
    if (!nCtx) throw new Error('Canvas 2D tidak tersedia.');
    nCtx.fillStyle = '#ffffff';
    nCtx.fillRect(0, 0, width, height);
    nCtx.drawImage(decoded.source, 0, 0, width, height);

    // Downscale 380px untuk deteksi sudut Hough cepat & presisi di Worker secara paralel dengan encode JPEG
    const dScale = Math.min(1, 380 / Math.max(width, height));
    const dw = Math.max(48, Math.round(width * dScale));
    const dh = Math.max(48, Math.round(height * dScale));
    detectCanvas.width = dw;
    detectCanvas.height = dh;
    const dCtx = detectCanvas.getContext('2d', { willReadFrequently: true });
    if (!dCtx) throw new Error('Canvas deteksi tidak tersedia.');
    dCtx.drawImage(normCanvas, 0, 0, dw, dh);
    const detectImgData = dCtx.getImageData(0, 0, dw, dh);
    const detectBuf = detectImgData.data.buffer as ArrayBuffer;

    const [outBlob, detectResp] = await Promise.all([
      canvasToJpegBlob(normCanvas, jpegQuality),
      runWorkerRequest({ type: 'detect', buffer: detectBuf, width: dw, height: dh, preferAi: true }, [detectBuf]),
    ]);

    const detection: CornerDetectionResult =
      detectResp.ok && detectResp.type === 'detect'
        ? detectResp.result
        : { corners: [
            { x: 0.06, y: 0.06 },
            { x: 0.94, y: 0.06 },
            { x: 0.94, y: 0.94 },
            { x: 0.06, y: 0.94 },
          ], detected: false, confidence: 0 };

    return { blob: outBlob, width, height, detection };
  } finally {
    releaseCanvas(normCanvas);
    releaseCanvas(detectCanvas);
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
 * Render pratinjau SUPER CEPAT (~25-50ms saat ganti filter/slider!) mengembalikan ImageData langsung
 * untuk ditampilkan di <canvas> tanpa JPEG encode & tanpa mengulang perspective warp.
 */
export async function renderFastPreviewImageData(
  pageId: string,
  originalBlob: Blob,
  options: ProcessDocumentOptions
): Promise<{ imageData: ImageData; width: number; height: number }> {
  const previewMax = Math.min(1600, options.maxDimension);
  const cacheKey = buildWarpCacheKey(pageId, options.corners, options.rotation, previewMax);

  // 1. Coba jalur cepat Worker cache (0ms decode, 0ms warp!)
  const cachedResp = await runWorkerRequest(
    {
      type: 'enhance-cached',
      cacheKey,
      options: {
        filter: options.filter,
        brightness: options.brightness,
        contrast: options.contrast,
        shadowRemoval: options.shadowRemoval,
      },
    },
    []
  );

  if (cachedResp.ok && cachedResp.type === 'process') {
    const rgba = new Uint8ClampedArray(cachedResp.buffer);
    return {
      imageData: new ImageData(rgba, cachedResp.width, cachedResp.height),
      width: cachedResp.width,
      height: cachedResp.height,
    };
  }

  // 2. Cache miss -> warp 1x di Worker & simpan ke cache
  const decoded = await decodeBlobToDrawable(originalBlob);
  const srcCanvas = document.createElement('canvas');
  try {
    const srcMax = Math.min(2600, Math.round(previewMax * 1.45));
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
        options: { ...options, maxDimension: previewMax },
        cacheKey,
      },
      [buffer]
    );

    if (!resp.ok || resp.type !== 'process') {
      throw new Error('Gagal memproses pratinjau halaman.');
    }

    const outRgba = new Uint8ClampedArray(resp.buffer);
    return {
      imageData: new ImageData(outRgba, resp.width, resp.height),
      width: resp.width,
      height: resp.height,
    };
  } finally {
    releaseCanvas(srcCanvas);
    decoded.cleanup();
  }
}

/**
 * Membuat thumbnail kecil dari ImageData pratinjau (sangat cepat, tanpa re-warp).
 */
export async function imageDataToThumbBlob(imageData: ImageData, maxSide = 320): Promise<Blob> {
  const srcCanvas = document.createElement('canvas');
  const thumbCanvas = document.createElement('canvas');
  try {
    srcCanvas.width = imageData.width;
    srcCanvas.height = imageData.height;
    const sCtx = srcCanvas.getContext('2d');
    if (!sCtx) throw new Error('Canvas tidak tersedia.');
    sCtx.putImageData(imageData, 0, 0);

    const scale = Math.min(1, maxSide / Math.max(imageData.width, imageData.height));
    const tw = Math.max(48, Math.round(imageData.width * scale));
    const th = Math.max(48, Math.round(imageData.height * scale));
    thumbCanvas.width = tw;
    thumbCanvas.height = th;
    const tCtx = thumbCanvas.getContext('2d');
    if (!tCtx) return await canvasToJpegBlob(srcCanvas, 0.72);
    tCtx.drawImage(srcCanvas, 0, 0, tw, th);
    return await canvasToJpegBlob(thumbCanvas, 0.72);
  } finally {
    releaseCanvas(srcCanvas);
    releaseCanvas(thumbCanvas);
  }
}

/**
 * Render FINAL resolusi tinggi (saat Simpan Arsip / Ekspor PDF) dengan ketajaman maksimal (~2200px).
 */
export async function processPageHighResBlob(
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
    // Baca sumber pra-crop hingga 3200px agar Catmull-Rom Bicubic Warp menghasilkan ~300 DPI tajam!
    const srcMax = Math.min(3200, Math.max(Math.round(options.maxDimension * 1.45), 2400));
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

    const processedBlob = await canvasToJpegBlob(outCanvas, options.jpegQuality ?? 0.9);

    const tScale = Math.min(1, 320 / Math.max(resp.width, resp.height));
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
 * Re-encode 1 halaman untuk preset ukuran PDF (Ringan WA / Standar / HD).
 * Menjaga lantai kualitas JPEG >= 0.72 agar teks kecil & alamat kop surat tidak pernah pecah/buram.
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
    // Jika blob JPEG sumber sudah memenuhi batas ukuran & resolusi, langsung pakai tanpa re-encode ulang (nol penurunan kualitas!)
    const longSide = Math.max(decoded.width, decoded.height);
    if (
      blob.type === 'image/jpeg' &&
      longSide <= maxLongSide + 80 &&
      (!targetMaxBytes || blob.size <= targetMaxBytes * 1.1) &&
      initialQuality >= 0.82
    ) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { bytes, width: decoded.width, height: decoded.height, sizeBytes: bytes.byteLength };
    }

    const scale = Math.min(1, maxLongSide / longSide);
    const w = Math.max(64, Math.round(decoded.width * scale));
    const h = Math.max(64, Math.round(decoded.height * scale));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D tidak tersedia.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, w, h);

    let quality = initialQuality;
    let encoded = await canvasToJpegBlob(canvas, quality);

    // Lantai kualitas 0.72 agar teks 8pt tetap tajam terbaca (tidak pernah turun ke 0.44)
    if (targetMaxBytes && encoded.size > targetMaxBytes) {
      for (const nextQ of [Math.min(quality - 0.08, 0.76), 0.72]) {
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

// Reused tiny offscreen canvas for ultra-lightweight live viewfinder auto-crop preview (zero GC, <2ms readback)
let liveDetectCanvas: HTMLCanvasElement | null = null;
let liveDetectBusy = false;

export async function detectCornersFromVideoElement(
  video: HTMLVideoElement
): Promise<CornerDetectionResult | null> {
  if (liveDetectBusy || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return null;
  }
  liveDetectBusy = true;
  try {
    const maxSide = 280;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(48, Math.round(video.videoWidth * scale));
    const h = Math.max(48, Math.round(video.videoHeight * scale));

    if (!liveDetectCanvas) {
      liveDetectCanvas = document.createElement('canvas');
    }
    if (liveDetectCanvas.width !== w || liveDetectCanvas.height !== h) {
      liveDetectCanvas.width = w;
      liveDetectCanvas.height = h;
    }

    const ctx = liveDetectCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const buffer = imgData.data.buffer as ArrayBuffer;

    const resp = await runWorkerRequest({ type: 'detect', buffer, width: w, height: h, preferAi: false }, [buffer]);
    return resp.ok && resp.type === 'detect' ? resp.result : null;
  } catch {
    return null;
  } finally {
    liveDetectBusy = false;
  }
}
