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
  type EnhanceOnlyOptions,
  type ProcessDocumentOptions,
} from './cvCore';

export type CvWorkerPayload =
  | {
      type: 'detect';
      buffer: ArrayBuffer;
      width: number;
      height: number;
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

workerSelf.onmessage = (ev: MessageEvent<CvWorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'detect') {
      const rgba = new Uint8ClampedArray(msg.buffer);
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
