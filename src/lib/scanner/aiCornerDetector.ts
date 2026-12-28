/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * DocAligner LCNet100 AI Corner Detector (runs 100% client-side inside CV Web Worker).
 * Uses Apache-2.0 official weights (`docaligner-lcnet100.onnx`, 4.54 MB) cached locally via Cache API.
 * Input: RGB float32 [1, 3, 256, 256] normalized to [0, 1].
 * Output: 4-channel spatial heatmap [1, 4, 128, 128] -> sub-pixel weighted centroids [TL, TR, BR, BL].
 */

import { DEFAULT_INSET_CORNERS, type QuadCorners } from '../../types/scanner';
import { orderQuadCorners, type CornerDetectionResult } from './cvCore';

const MODEL_PATH = '/models/docaligner-lcnet100.onnx';
const MODEL_CACHE_NAME = 'aksarasync-scanner-models-v1';

type OrtModule = typeof import('onnxruntime-web/wasm');
type OrtSession = Awaited<ReturnType<OrtModule['InferenceSession']['create']>>;

let ortModuleRef: OrtModule | null = null;
let sessionPromise: Promise<OrtSession | null> | null = null;
let sessionReady: OrtSession | null = null;
let aiLoadFailed = false;
let lastAiDurationMs = 0;

/**
 * Mengambil aset biner (model ONNX / runtime WASM) dari Cache API lokal bila sudah pernah diunduh
 * (instan & 100% offline di lapangan), atau mengunduhnya sekali lalu menyimpannya ke cache permanen.
 */
async function loadBinaryWithCache(url: string, sameOrigin: boolean): Promise<ArrayBuffer> {
  const fetchInit: RequestInit = sameOrigin ? { credentials: 'same-origin' } : { mode: 'cors' };
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached && cached.ok) {
        return await cached.arrayBuffer();
      }
      const resp = await fetch(url, fetchInit);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      await cache.put(url, resp.clone()).catch(() => {});
      return await resp.arrayBuffer();
    } catch {
      // Fallback ke fetch biasa jika Cache API dibatasi (mis. mode incognito ketat)
    }
  }

  const resp = await fetch(url, fetchInit);
  if (!resp.ok) throw new Error(`Gagal memuat aset AI (HTTP ${resp.status}).`);
  return await resp.arrayBuffer();
}

function resolveAbsoluteModelUrl(): string {
  try {
    if (typeof self !== 'undefined' && self.location?.origin && self.location.origin !== 'null') {
      return `${self.location.origin}${MODEL_PATH}`;
    }
  } catch {
    // ignore
  }
  return MODEL_PATH;
}

/**
 * Memuat runtime ONNX WASM + sesi model DocAligner secara lazy di belakang layar.
 * Aman dipanggil berkali-kali (idempotent). Jika offline sebelum cache pertama atau gagal,
 * mengembalikan `null` sehingga sistem langsung jatuh ke detektor Hough Oblique v6 tanpa error.
 */
export function warmupAiCornerDetector(): Promise<boolean> {
  if (sessionReady) return Promise.resolve(true);
  if (aiLoadFailed) return Promise.resolve(false);
  if (sessionPromise) return sessionPromise.then((s) => Boolean(s));

  sessionPromise = (async (): Promise<OrtSession | null> => {
    try {
      const ort = await import('onnxruntime-web/wasm');
      ortModuleRef = ort;
      ort.env.wasm.numThreads = 1; // Single-thread SIMD di dalam Worker -> nol butuh COOP/COEP!
      ort.env.wasm.simd = true;
      ort.env.wasm.proxy = false;
      // Biarkan Vite memuat ort-wasm-simd-threaded.wasm same-origin (otomatis di-cache offline oleh sw.js!)

      const modelBytes = await loadBinaryWithCache(resolveAbsoluteModelUrl(), true);

      const session = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });

      sessionReady = session;
      return session;
    } catch (err) {
      aiLoadFailed = true;
      console.warn('[ScannerAI] Model AI belum dapat dimuat, memakai detektor CV klasik:', err);
      return null;
    }
  })();

  return sessionPromise.then((s) => Boolean(s));
}

export function isAiCornerDetectorReady(): boolean {
  return sessionReady !== null;
}

/**
 * Mengembalikan true jika model AI sudah siap di memori DAN inferensi terakhir cukup cepat (<280ms)
 * untuk dipakai pada live viewfinder tanpa membuat Android lag.
 */
export function canUseAiForLivePreview(): boolean {
  if (!sessionReady) return false;
  return lastAiDurationMs === 0 || lastAiDurationMs < 280;
}

function quadAreaNorm(q: QuadCorners): number {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p1 = q[i];
    const p2 = q[(i + 1) % 4];
    a += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(a) * 0.5;
}

function isConvexValidNormQuad(q: QuadCorners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const vx = c.x - b.x;
    const vy = c.y - b.y;
    const cross = ux * vy - uy * vx;
    if (Math.abs(cross) < 1e-4) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
    if (Math.hypot(ux, uy) < 0.08 || Math.hypot(vx, vy) < 0.08) return false;
  }
  const area = quadAreaNorm(q);
  return area >= 0.06 && area <= 0.99;
}

/**
 * Menjalankan deteksi 4 sudut dokumen menggunakan DocAligner LCNet100 (RGB [1,3,256,256] / 255).
 * Mengembalikan `null` jika model tidak tersedia atau dokumen tidak terdeteksi yakin (caller fallback ke Hough).
 */
export async function detectDocumentCornersWithAi(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  waitIfLoading = true
): Promise<CornerDetectionResult | null> {
  if (w < 32 || h < 32 || rgba.length < w * h * 4) return null;

  let session = sessionReady;
  if (!session) {
    if (!waitIfLoading || aiLoadFailed) return null;
    const ok = await warmupAiCornerDetector();
    if (!ok) return null;
    session = sessionReady;
  }
  if (!session || !ortModuleRef) return null;

  const t0 = performance.now();
  try {
    const sz = 256;
    const plane = sz * sz;
    const f32 = new Float32Array(3 * plane);
    const inv255 = 1 / 255;

    // Bilinear-like center sampling -> RGB CHW [0..1] (terbukti empiris jauh lebih akurat drpd BGR!)
    for (let y = 0; y < sz; y++) {
      const sy = Math.min(h - 1, Math.floor(((y + 0.5) * h) / sz));
      const rowOff = sy * w;
      const dstRow = y * sz;
      for (let x = 0; x < sz; x++) {
        const sx = Math.min(w - 1, Math.floor(((x + 0.5) * w) / sz));
        const o = (rowOff + sx) << 2;
        const dst = dstRow + x;
        f32[dst] = rgba[o] * inv255;
        f32[plane + dst] = rgba[o + 1] * inv255;
        f32[plane * 2 + dst] = rgba[o + 2] * inv255;
      }
    }

    const inputTensor = new ortModuleRef.Tensor('float32', f32, [1, 3, sz, sz]);
    const outputs = await session.run({ img: inputTensor });
    lastAiDurationMs = performance.now() - t0;

    const hmTensor = outputs.heatmap || outputs[session.outputNames[0]];
    if (!hmTensor || !hmTensor.data || hmTensor.dims.length < 4) return null;

    const hmData = hmTensor.data as Float32Array;
    const ch = hmTensor.dims[1];
    const hmH = hmTensor.dims[2];
    const hmW = hmTensor.dims[3];
    if (ch < 4 || hmH < 16 || hmW < 16) return null;

    const hmPlane = hmH * hmW;
    const rawPts: Array<{ x: number; y: number }> = [];
    let minPeak = 1;
    let sumPeak = 0;

    for (let c = 0; c < 4; c++) {
      const base = c * hmPlane;
      let maxV = 0;
      let maxX = 0;
      let maxY = 0;
      for (let y = 0; y < hmH; y++) {
        const row = base + y * hmW;
        for (let x = 0; x < hmW; x++) {
          const v = hmData[row + x];
          if (v > maxV) {
            maxV = v;
            maxX = x;
            maxY = y;
          }
        }
      }

      if (maxV < minPeak) minPeak = maxV;
      sumPeak += maxV;

      // Centroid berbobot probabilitas di sekitar puncak heatmap -> koordinat sub-piksel mulus!
      const cut = Math.max(0.25, maxV * 0.5);
      const rad = Math.max(6, Math.round(hmW * 0.1));
      let sw = 0;
      let sx = 0;
      let sy = 0;
      const y0 = Math.max(0, maxY - rad);
      const y1 = Math.min(hmH - 1, maxY + rad);
      const x0 = Math.max(0, maxX - rad);
      const x1 = Math.min(hmW - 1, maxX + rad);

      for (let y = y0; y <= y1; y++) {
        const row = base + y * hmW;
        for (let x = x0; x <= x1; x++) {
          const v = hmData[row + x];
          if (v >= cut) {
            sw += v;
            sx += (x + 0.5) * v;
            sy += (y + 0.5) * v;
          }
        }
      }

      if (sw > 0) {
        rawPts.push({
          x: Math.max(0, Math.min(1, sx / sw / hmW)),
          y: Math.max(0, Math.min(1, sy / sw / hmH)),
        });
      } else {
        rawPts.push({
          x: Math.max(0, Math.min(1, (maxX + 0.5) / hmW)),
          y: Math.max(0, Math.min(1, (maxY + 0.5) / hmH)),
        });
      }
    }

    const avgPeak = sumPeak * 0.25;
    if (minPeak < 0.26 || avgPeak < 0.36) {
      return { corners: DEFAULT_INSET_CORNERS, detected: false, confidence: avgPeak };
    }

    const ordered = orderQuadCorners(rawPts);
    if (!isConvexValidNormQuad(ordered)) {
      return null;
    }

    // Sedikit inset 0.5% agar garis gelap meja di luar tepi fisik kertas tidak terbawa
    const cx = (ordered[0].x + ordered[1].x + ordered[2].x + ordered[3].x) * 0.25;
    const cy = (ordered[0].y + ordered[1].y + ordered[2].y + ordered[3].y) * 0.25;
    const pull = 0.005;
    const inset: QuadCorners = [
      { x: Math.max(0, Math.min(1, ordered[0].x + (cx - ordered[0].x) * pull)), y: Math.max(0, Math.min(1, ordered[0].y + (cy - ordered[0].y) * pull)) },
      { x: Math.max(0, Math.min(1, ordered[1].x + (cx - ordered[1].x) * pull)), y: Math.max(0, Math.min(1, ordered[1].y + (cy - ordered[1].y) * pull)) },
      { x: Math.max(0, Math.min(1, ordered[2].x + (cx - ordered[2].x) * pull)), y: Math.max(0, Math.min(1, ordered[2].y + (cy - ordered[2].y) * pull)) },
      { x: Math.max(0, Math.min(1, ordered[3].x + (cx - ordered[3].x) * pull)), y: Math.max(0, Math.min(1, ordered[3].y + (cy - ordered[3].y) * pull)) },
    ];

    return {
      corners: inset,
      detected: true,
      confidence: Math.min(0.99, Math.max(0.55, avgPeak)),
    };
  } catch (err) {
    lastAiDurationMs = performance.now() - t0;
    console.warn('[ScannerAI] Inferensi gagal, fallback ke CV klasik:', err);
    return null;
  }
}
