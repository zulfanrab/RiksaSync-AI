/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  detectDocumentCorners,
  enhanceWarpedDocumentInPlace,
  processDocumentPipeline,
  refineAiQuadWithEdges,
  warpAndRotateDocument,
  type CornerDetectionResult,
  type EnhanceOnlyOptions,
  type ProcessDocumentOptions,
} from './cvCore';
import {
  canUseAiForLivePreview,
  detectDocumentCornersWithAi,
  isAiCornerDetectorReady,
  warmupAiCornerDetector,
} from './aiCornerDetector';

export type CvWorkerPayload =
  | {
      type: 'warmup-ai';
    }
  | {
      type: 'detect';
      buffer: ArrayBuffer;
      width: number;
      height: number;
      /** true saat foto baru dijepret/impor galeri (prioritaskan AI DocAligner); false saat live viewfinder */
      preferAi?: boolean;
    }
  | {
      type: 'process';
      buffer: ArrayBuffer;
      width: number;
      height: number;
      options: ProcessDocumentOptions;
      /** Jika diisi, hasil warp+rotasi disimpan di cache Worker agar pergantian filter berikutnya instan */
      cacheKey?: string;
    }
  | {
      type: 'enhance-cached';
      cacheKey: string;
      options: EnhanceOnlyOptions;
    }
  | {
      type: 'clear-cache';
      cacheKey?: string;
    };

export type CvWorkerRequest = CvWorkerPayload & { id: number };

export type CvWorkerResponse =
  | {
      id: number;
      ok: true;
      type: 'warmed';
      ready: boolean;
    }
  | {
      id: number;
      ok: true;
      type: 'detect';
      result: CornerDetectionResult;
    }
  | {
      id: number;
      ok: true;
      type: 'process';
      buffer: ArrayBuffer;
      width: number;
      height: number;
    }
  | {
      id: number;
      ok: true;
      type: 'cache-miss';
    }
  | {
      id: number;
      ok: true;
      type: 'cleared';
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

// LRU kecil (maks 6 halaman pratinjau) untuk cache hasil warp agar ganti filter 10x lebih cepat & hemat RAM
const MAX_CACHE_ENTRIES = 6;
const warpedCache = new Map<string, { rgba: Uint8ClampedArray; width: number; height: number }>();

function putWarpedCache(key: string, rgba: Uint8ClampedArray, width: number, height: number): void {
  if (warpedCache.has(key)) warpedCache.delete(key);
  warpedCache.set(key, { rgba, width, height });
  while (warpedCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = warpedCache.keys().next().value;
    if (oldestKey) warpedCache.delete(oldestKey);
    else break;
  }
}

const workerSelf = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<CvWorkerRequest>) => void) | null;
  postMessage: (msg: CvWorkerResponse, transfer?: Transferable[]) => void;
};

workerSelf.onmessage = async (ev: MessageEvent<CvWorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'warmup-ai') {
      const ready = await warmupAiCornerDetector();
      workerSelf.postMessage({ id: msg.id, ok: true, type: 'warmed', ready });
      return;
    }

    if (msg.type === 'detect') {
      const rgba = new Uint8ClampedArray(msg.buffer);
      let aiResult: CornerDetectionResult | null = null;

      if (msg.preferAi) {
        // Jepretan kamera / impor galeri: tunggu model AI maks 8 detik jika masih mengunduh pertama kali
        // (langsung instan <90ms setelah masuk Cache API!), lalu jalankan Dual-Pass AI + Sub-Pixel Edge Snap!
        if (isAiCornerDetectorReady()) {
          aiResult = await detectDocumentCornersWithAi(rgba, msg.width, msg.height, false, true);
        } else {
          const warmedInTime = await Promise.race<boolean>([
            warmupAiCornerDetector(),
            new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 8000)),
          ]);
          if (warmedInTime) {
            aiResult = await detectDocumentCornersWithAi(rgba, msg.width, msg.height, false, true);
          }
        }
      } else if (canUseAiForLivePreview()) {
        // Live viewfinder: 1 pass cepat (edge-clamp letterbox) hanya bila sudah di RAM & <280ms -> 0 lag di Android!
        aiResult = await detectDocumentCornersWithAi(rgba, msg.width, msg.height, false, false);
      }

      if (aiResult && aiResult.detected) {
        const refined = msg.preferAi
          ? refineAiQuadWithEdges(rgba, msg.width, msg.height, aiResult.corners)
          : aiResult.corners;
        workerSelf.postMessage({
          id: msg.id,
          ok: true,
          type: 'detect',
          result: { ...aiResult, corners: refined },
        });
        return;
      }

      const result = detectDocumentCorners(rgba, msg.width, msg.height);
      workerSelf.postMessage({ id: msg.id, ok: true, type: 'detect', result });
      return;
    }

    if (msg.type === 'clear-cache') {
      if (msg.cacheKey) warpedCache.delete(msg.cacheKey);
      else warpedCache.clear();
      workerSelf.postMessage({ id: msg.id, ok: true, type: 'cleared' });
      return;
    }

    if (msg.type === 'enhance-cached') {
      const cached = warpedCache.get(msg.cacheKey);
      if (!cached) {
        workerSelf.postMessage({ id: msg.id, ok: true, type: 'cache-miss' });
        return;
      }
      // Clone ringan dari cache lalu jalankan filter (0ms decode, 0ms warp!)
      const working = new Uint8ClampedArray(cached.rgba);
      enhanceWarpedDocumentInPlace(working, cached.width, cached.height, msg.options);
      const outBuf = working.buffer as ArrayBuffer;
      workerSelf.postMessage(
        {
          id: msg.id,
          ok: true,
          type: 'process',
          buffer: outBuf,
          width: cached.width,
          height: cached.height,
        },
        [outBuf]
      );
      return;
    }

    if (msg.type === 'process') {
      const rgba = new Uint8ClampedArray(msg.buffer);
      if (msg.cacheKey) {
        const warped = warpAndRotateDocument(
          rgba,
          msg.width,
          msg.height,
          msg.options.corners,
          msg.options.rotation,
          msg.options.maxDimension
        );
        // Simpan salinan sebelum difilter ke cache Worker
        putWarpedCache(msg.cacheKey, new Uint8ClampedArray(warped.rgba), warped.width, warped.height);
        enhanceWarpedDocumentInPlace(warped.rgba, warped.width, warped.height, {
          filter: msg.options.filter,
          brightness: msg.options.brightness,
          contrast: msg.options.contrast,
          shadowRemoval: msg.options.shadowRemoval,
        });
        const outBuf = warped.rgba.buffer as ArrayBuffer;
        workerSelf.postMessage(
          {
            id: msg.id,
            ok: true,
            type: 'process',
            buffer: outBuf,
            width: warped.width,
            height: warped.height,
          },
          [outBuf]
        );
        return;
      }

      const processed = processDocumentPipeline(rgba, msg.width, msg.height, msg.options);
      const outBuf = processed.rgba.buffer as ArrayBuffer;
      workerSelf.postMessage(
        {
          id: msg.id,
          ok: true,
          type: 'process',
          buffer: outBuf,
          width: processed.width,
          height: processed.height,
        },
        [outBuf]
      );
      return;
    }
  } catch (err: any) {
    workerSelf.postMessage({
      id: msg.id,
      ok: false,
      error: err?.message || 'Terjadi kesalahan saat memproses gambar.',
    });
  }
};
