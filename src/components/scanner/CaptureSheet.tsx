/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronRight,
  FileText,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { detectCornersFromVideoElement } from '../../lib/scanner/cvClient';
import { isPdfFile, isSupportedScannerInputFile } from '../../lib/scanner/pdfTools';
import type { QuadCorners } from '../../types/scanner';

export type CaptureSheetMode = 'native' | 'camera' | 'import';

const NATIVE_SINGLE_PREF_KEY = 'aksarasync_scanner_native_single_v1';

interface CapturedRawItem {
  id: string;
  blob: Blob;
  previewUrl: string;
  isPdf: boolean;
  fileName?: string;
}

interface CaptureSheetProps {
  isActive: boolean;
  existingPageCount?: number;
  initialMode?: CaptureSheetMode;
  externalNativeBatch?: { seq: number; blobs: Blob[] } | null;
  isMobilePrimary?: boolean;
  onRequestNativeCamera?: () => void;
  onFinishFiles: (blobs: Blob[]) => void;
  onCancel: () => void;
}

type ExtendedCapabilities = MediaTrackCapabilities & {
  torch?: boolean;
  focusMode?: string[];
  exposureMode?: string[];
  whiteBalanceMode?: string[];
};

function lerpCorners(prev: QuadCorners, next: QuadCorners, alpha = 0.45): QuadCorners {
  return [
    { x: prev[0].x + (next[0].x - prev[0].x) * alpha, y: prev[0].y + (next[0].y - prev[0].y) * alpha },
    { x: prev[1].x + (next[1].x - prev[1].x) * alpha, y: prev[1].y + (next[1].y - prev[1].y) * alpha },
    { x: prev[2].x + (next[2].x - prev[2].x) * alpha, y: prev[2].y + (next[2].y - prev[2].y) * alpha },
    { x: prev[3].x + (next[3].x - prev[3].x) * alpha, y: prev[3].y + (next[3].y - prev[3].y) * alpha },
  ];
}

function assessCanvasSignal(
  canvas: HTMLCanvasElement,
  probeCanvas: HTMLCanvasElement
): { nonBlack: boolean; sharpness: number } {
  const pw = 96;
  const ph = 96;
  if (probeCanvas.width !== pw || probeCanvas.height !== ph) {
    probeCanvas.width = pw;
    probeCanvas.height = ph;
  }
  const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
  if (!pCtx || canvas.width <= 0 || canvas.height <= 0) {
    return { nonBlack: false, sharpness: 0 };
  }
  // Isi hitam solid lebih dulu agar bingkai transparan (0,0,0,0) ikut terdeteksi sebagai gelap/blank
  pCtx.fillStyle = '#000000';
  pCtx.fillRect(0, 0, pw, ph);
  pCtx.drawImage(canvas, 0, 0, pw, ph);
  const data = pCtx.getImageData(0, 0, pw, ph).data;

  let minL = 255;
  let maxL = 0;
  let sumL = 0;
  let brightCount = 0;
  const gray = new Float32Array(pw * ph);
  for (let i = 0; i < pw * ph; i++) {
    const o = i << 2;
    const lum = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
    gray[i] = lum;
    sumL += lum;
    if (lum < minL) minL = lum;
    if (lum > maxL) maxL = lum;
    if (lum >= 16) brightCount++;
  }
  const meanL = sumL / (pw * ph);
  const nonBlack = maxL >= 16 && (brightCount >= 24 || maxL - minL >= 10) && meanL >= 2.5;
  if (!nonBlack) {
    return { nonBlack: false, sharpness: 0 };
  }

  // Varians Laplacian cepat pada area tengah 60% untuk memilih bingkai bebas goyang tangan
  const x0 = Math.max(1, Math.floor(pw * 0.2));
  const x1 = Math.min(pw - 1, Math.ceil(pw * 0.8));
  const y0 = Math.max(1, Math.floor(ph * 0.2));
  const y1 = Math.min(ph - 1, Math.ceil(ph * 0.8));
  let sumSq = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * pw;
    for (let x = x0; x < x1; x++) {
      const idx = row + x;
      const lap = gray[idx - 1] + gray[idx + 1] + gray[idx - pw] + gray[idx + pw] - 4 * gray[idx];
      sumSq += lap * lap;
      count++;
    }
  }
  return { nonBlack: true, sharpness: count > 0 ? sumSq / count : 0 };
}

async function validateNonBlackBlob(blob: Blob): Promise<boolean> {
  if (!blob || blob.size < 4000) return false;
  const probe = document.createElement('canvas');
  probe.width = 48;
  probe.height = 48;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) return true;

  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(blob, {
        resizeWidth: 48,
        resizeHeight: 48,
        resizeQuality: 'low',
      });
      try {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, 48, 48);
        ctx.drawImage(bmp, 0, 0, 48, 48);
      } finally {
        bmp.close();
      }
    } else {
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = url;
        });
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, 48, 48);
        ctx.drawImage(img, 0, 0, 48, 48);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const data = ctx.getImageData(0, 0, 48, 48).data;
    let maxL = 0;
    let minL = 255;
    let sumL = 0;
    let bright = 0;
    for (let i = 0; i < 48 * 48; i++) {
      const o = i << 2;
      const lum = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      sumL += lum;
      if (lum > maxL) maxL = lum;
      if (lum < minL) minL = lum;
      if (lum >= 16) bright++;
    }
    const meanL = sumL / (48 * 48);
    return maxL >= 16 && (bright >= 8 || maxL - minL >= 10) && meanL >= 2.5;
  } catch {
    return false;
  } finally {
    probe.width = 0;
    probe.height = 0;
  }
}

export default function CaptureSheet({
  isActive,
  existingPageCount = 0,
  initialMode = 'camera',
  externalNativeBatch = null,
  isMobilePrimary = false,
  onRequestNativeCamera,
  onFinishFiles,
  onCancel,
}: CaptureSheetProps) {
  const [mode, setMode] = useState<CaptureSheetMode>(initialMode);
  const [nativeSingleAuto, setNativeSingleAuto] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(NATIVE_SINGLE_PREF_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraQualityBadge, setCameraQualityBadge] = useState<string>('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [captureWarning, setCaptureWarning] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [isCapturingFrame, setIsCapturingFrame] = useState(false);
  const [flashShutter, setFlashShutter] = useState(false);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number; key: number } | null>(null);
  const [liveCorners, setLiveCorners] = useState<QuadCorners | null>(null);
  const [videoDisplayRect, setVideoDisplayRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [capturedItems, setCapturedItems] = useState<CapturedRawItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const viewfinderRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const imageCaptureRef = useRef<any>(null);
  const cachedPhotoSettingsRef = useRef<Record<string, unknown> | undefined>(undefined);
  const takePhotoFailCountRef = useRef(0);
  const waitingNativeReturnRef = useRef(false);
  const lastExternalBatchSeqRef = useRef(0);
  const isCapturingRef = useRef(false);
  const reqIdRef = useRef(0);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const capturedRef = useRef<CapturedRawItem[]>([]);
  capturedRef.current = capturedItems;

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const measureVideoRect = useCallback(() => {
    const box = viewfinderRef.current;
    const video = videoRef.current;
    if (!box || !video || !video.videoWidth || !video.videoHeight) return;

    const bw = box.clientWidth;
    const bh = box.clientHeight;
    if (bw <= 0 || bh <= 0) return;

    // Hitung kotak presisi video dengan object-contain agar overlay hijau 100% sejajar tepi kertas
    const vRatio = video.videoWidth / video.videoHeight;
    const bRatio = bw / bh;
    let drawW = bw;
    let drawH = bh;
    if (vRatio > bRatio) {
      drawW = bw;
      drawH = bw / vRatio;
    } else {
      drawH = bh;
      drawW = bh * vRatio;
    }
    setVideoDisplayRect({
      left: (bw - drawW) * 0.5,
      top: (bh - drawH) * 0.5,
      width: drawW,
      height: drawH,
    });
  }, []);

  const stopCamera = useCallback(() => {
    reqIdRef.current += 1;
    imageCaptureRef.current = null;
    cachedPhotoSettingsRef.current = undefined;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setCameraQualityBadge('');
    setTorchOn(false);
    setTorchSupported(false);
    setLiveCorners(null);
    setVideoDisplayRect(null);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    if (!isActive) return;

    const myReq = ++reqIdRef.current;
    setCameraError(null);
    setCaptureWarning(null);
    takePhotoFailCountRef.current = 0;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Kamera langsung tidak tersedia di browser ini. Gunakan Kamera HP atau Galeri.');
      return;
    }

    try {
      const hasImageCapture =
        typeof window !== 'undefined' && typeof (window as any).ImageCapture === 'function';

      // Preset 4:3 (1920x1440) stabil untuk semua iOS Safari/WKWebView & Android Chrome:
      // Menghindari 4032x3024 AVFoundation photo-preset video stream yang rawan hitam/OOM di iOS!
      const videoPresets: MediaTrackConstraints[] = hasImageCapture
        ? [
            {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1440 },
              frameRate: { ideal: 30, max: 30 },
            },
            {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30, max: 30 },
            },
            {
              facingMode: { ideal: 'environment' },
              width: { min: 640, ideal: 1280 },
              height: { min: 480, ideal: 720 },
            },
            { facingMode: { ideal: 'environment' } },
          ]
        : [
            {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1440 },
              frameRate: { ideal: 30, max: 30 },
            },
            {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30, max: 30 },
            },
            {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            { facingMode: { ideal: 'environment' } },
          ];

      let stream: MediaStream | null = null;
      let lastErr: unknown = null;
      for (const videoConstraint of videoPresets) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: videoConstraint,
          });
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!stream) {
        throw lastErr || new Error('Kamera gagal dibuka.');
      }

      if (myReq !== reqIdRef.current || !isActive) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];

      // Pre-init ImageCapture & snap `imageWidth` ke kelipatan `step` yang sah agar Camera2 HAL Android
      // TIDAK pernah melempar OperationError lalu diam-diam jatuh ke frame video!
      if (videoTrack && hasImageCapture) {
        try {
          const ic = new (window as any).ImageCapture(videoTrack);
          imageCaptureRef.current = ic;
          if (typeof ic.getPhotoCapabilities === 'function') {
            ic.getPhotoCapabilities()
              .then((pCaps: any) => {
                if (myReq !== reqIdRef.current) return;
                const iw = pCaps?.imageWidth;
                if (iw && typeof iw.max === 'number' && iw.max >= 1200) {
                  const minW = typeof iw.min === 'number' ? iw.min : 640;
                  const step = typeof iw.step === 'number' && iw.step > 0 ? iw.step : 1;
                  const desired = Math.min(4096, iw.max);
                  const snapped = Math.max(
                    minW,
                    Math.min(iw.max, minW + Math.round((desired - minW) / step) * step)
                  );
                  cachedPhotoSettingsRef.current = { imageWidth: snapped };
                  const mp = ((snapped * (snapped * 0.75)) / 1_000_000).toFixed(0);
                  setCameraQualityBadge(`Still ${mp}MP`);
                }
              })
              .catch(() => {});
          }
        } catch {
          imageCaptureRef.current = null;
        }
      }

      // Aktifkan continuous autofocus/exposure/white-balance bila didukung
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities() as ExtendedCapabilities;
          setTorchSupported(Boolean(caps?.torch));

          const adv: Record<string, unknown> = {};
          if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
            adv.focusMode = 'continuous';
          }
          if (Array.isArray(caps?.exposureMode) && caps.exposureMode.includes('continuous')) {
            adv.exposureMode = 'continuous';
          }
          if (Array.isArray(caps?.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous')) {
            adv.whiteBalanceMode = 'continuous';
          }
          if (Object.keys(adv).length > 0) {
            await videoTrack.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] }).catch(() => {});
          }
        } catch {
          setTorchSupported(false);
        }
      }

      const videoEl = videoRef.current;
      if (videoEl) {
        videoEl.srcObject = stream;
        await videoEl.play().catch(() => {});
        const deadline = Date.now() + 1600;
        while (myReq === reqIdRef.current && Date.now() < deadline) {
          if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) break;
          await new Promise((r) => setTimeout(r, 45));
        }
        if (myReq !== reqIdRef.current || !isActive) return;

        setCameraReady(true);
        measureVideoRect();
        const vw = videoEl.videoWidth || 0;
        const vh = videoEl.videoHeight || 0;
        if (vw > 0 && vh > 0) {
          const longSide = Math.max(vw, vh);
          setCameraQualityBadge((cur) =>
            cur ? cur : longSide >= 3600 ? '4K HD' : longSide >= 1800 ? 'Full HD' : 'HD'
          );
        }
      }
    } catch (err: any) {
      if (myReq !== reqIdRef.current) return;
      const msg = String(err?.name || err?.message || '');
      if (msg.includes('NotAllowed') || msg.includes('Permission')) {
        setCameraError('Izin kamera ditolak. Aktifkan izin kamera atau gunakan Kamera HP.');
      } else if (msg.includes('NotFound')) {
        setCameraError('Kamera tidak ditemukan. Pilih foto dari galeri atau file.');
      } else {
        setCameraError('Kamera gagal dibuka. Gunakan Kamera HP atau pilih foto.');
      }
    }
  }, [isActive, stopCamera, measureVideoRect]);

  useEffect(() => {
    if (isActive && mode === 'camera') {
      startCamera();
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [isActive, mode, startCamera, stopCamera]);

  useEffect(() => {
    window.addEventListener('resize', measureVideoRect);
    return () => window.removeEventListener('resize', measureVideoRect);
  }, [measureVideoRect]);

  // Live Auto-Crop Preview ringan (kanvas 240px di Web Worker setiap 500ms -> bebas lag di Android & iOS!)
  useEffect(() => {
    if (!isActive || mode !== 'camera' || !cameraReady) return;
    let alive = true;
    let missStreak = 0;

    const timer = setInterval(async () => {
      if (!alive || document.hidden || isCapturingRef.current || !videoRef.current) return;
      const res = await detectCornersFromVideoElement(videoRef.current);
      if (!alive) return;

      if (res && res.detected && res.confidence >= 0.44) {
        missStreak = 0;
        setLiveCorners((prev) => (prev ? lerpCorners(prev, res.corners, 0.5) : res.corners));
      } else {
        missStreak += 1;
        if (missStreak >= 3) {
          setLiveCorners(null);
        }
      }
    }, 420);

    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [isActive, mode, cameraReady]);

  useEffect(() => {
    return () => {
      capturedRef.current.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    };
  }, []);

  const enqueueFiles = useCallback(
    (files: File[] | Blob[], autoFinishIfImport = false) => {
      const validBlobs = Array.from(files).filter((f) => isSupportedScannerInputFile(f));
      if (validBlobs.length === 0) return;

      if (autoFinishIfImport && capturedRef.current.length === 0) {
        stopCamera();
        onFinishFiles(validBlobs);
        return;
      }

      const added: CapturedRawItem[] = validBlobs.map((blob, i) => {
        const pdf = isPdfFile(blob);
        return {
          id: `cap_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          blob,
          previewUrl: pdf ? '' : URL.createObjectURL(blob),
          isPdf: pdf,
          fileName: 'name' in blob && typeof blob.name === 'string' ? blob.name : undefined,
        };
      });
      setCaptureWarning(null);
      setCapturedItems((prev) => [...prev, ...added]);
    },
    [onFinishFiles, stopCamera]
  );

  // Terima foto yang dijepret langsung lewat trigger sinkron tombol Scan Baru / + Halaman
  useEffect(() => {
    if (!isActive || !externalNativeBatch) return;
    if (externalNativeBatch.seq <= lastExternalBatchSeqRef.current) return;
    lastExternalBatchSeqRef.current = externalNativeBatch.seq;
    if (externalNativeBatch.blobs.length > 0) {
      const autoSingle =
        nativeSingleAuto &&
        capturedRef.current.length === 0 &&
        externalNativeBatch.blobs.length === 1;
      enqueueFiles(externalNativeBatch.blobs, autoSingle);
    }
  }, [isActive, externalNativeBatch, nativeSingleAuto, enqueueFiles]);

  useEffect(() => {
    if (!isActive) return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pasted: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) pasted.push(f);
        }
      }
      if (pasted.length > 0) {
        e.preventDefault();
        enqueueFiles(pasted, mode === 'import');
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [isActive, enqueueFiles, mode]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleTapToFocus = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (!cameraReady) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const nx = Math.max(0, Math.min(1, x / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, y / Math.max(1, rect.height)));
    setFocusRing({ x, y, key: Date.now() });
    setTimeout(() => {
      setFocusRing((cur) => (cur && Date.now() - cur.key >= 850 ? null : cur));
    }, 900);

    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    try {
      const caps = track.getCapabilities?.() as ExtendedCapabilities | undefined;
      const adv: Record<string, unknown> = { pointsOfInterest: [{ x: nx, y: ny }] };
      if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('single-shot')) {
        adv.focusMode = 'single-shot';
      }
      await track.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] });
      if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
        setTimeout(() => {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
        }, 1200);
      }
    } catch {
      // ignore
    }
  };

  /**
   * 3-Frame Anti-Blur Sharpness Burst untuk iOS Safari / fallback video stream:
   * Tunggu 65ms setelah ketukan jari agar getaran mereda, lalu bandingkan 3 bingkai (~110ms total)
   * dengan skor Laplacian tengah dan ambil bingkai PALING TAJAM di kualitas JPEG 0.97!
   */
  const captureSingleDrawableBlob = async (
    source: CanvasImageSource,
    sw: number,
    sh: number,
    probeCanvas: HTMLCanvasElement
  ): Promise<{ blob: Blob; sharpness: number } | null> => {
    if (sw <= 0 || sh <= 0) return null;
    const scale = Math.min(1, 2400 / Math.max(1, sw, sh));
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;

    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, dw, dh);
      ctx.drawImage(source, 0, 0, dw, dh);

      const sig = assessCanvasSignal(canvas, probeCanvas);
      if (!sig.nonBlack) return null;

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.95)
      );
      if (!blob || blob.size < 4000) return null;
      return { blob, sharpness: sig.sharpness };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  /**
   * Capture bingkai live paling tajam + anti-layar hitam (single-canvas 2400px max + grabFrame fallback).
   * Menjamin hasil TIDAK PERNAH blank hitam meski stream video iOS/Android sedang transisi atau OOM.
   */
  const captureSharpestVideoFrame = async (
    video: HTMLVideoElement,
    ic?: any,
    samples = 3
  ): Promise<Blob | null> => {
    const probeCanvas = document.createElement('canvas');
    let bestBlob: Blob | null = null;
    let bestScore = -1;

    try {
      for (let i = 0; i < samples; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 48));

        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          const hit = await captureSingleDrawableBlob(
            video,
            video.videoWidth,
            video.videoHeight,
            probeCanvas
          );
          if (hit && hit.sharpness >= bestScore) {
            bestScore = hit.sharpness;
            bestBlob = hit.blob;
          }
        }

        // Chromium Android fallback: grabFrame() membaca langsung frame kamera tanpa lewat compositor <video>
        if (!bestBlob && ic && typeof ic.grabFrame === 'function') {
          try {
            const bmp: ImageBitmap = await ic.grabFrame();
            try {
              const hit = await captureSingleDrawableBlob(bmp, bmp.width, bmp.height, probeCanvas);
              if (hit && hit.sharpness >= bestScore) {
                bestScore = hit.sharpness;
                bestBlob = hit.blob;
              }
            } finally {
              bmp.close();
            }
          } catch {
            // ignore grabFrame error
          }
        }
      }
      return bestBlob;
    } finally {
      probeCanvas.width = 0;
      probeCanvas.height = 0;
    }
  };

  const triggerNativeCameraInput = () => {
    if (onRequestNativeCamera) {
      onRequestNativeCamera();
    } else {
      nativeCameraInputRef.current?.click();
    }
  };

  const handleOpenNativeCamera = () => {
    // Lepaskan stream WebRTC sinkron & alihkan ke hub Kamera HP agar tidak bentrok dengan sensor kamera OS
    if (mode === 'camera' && streamRef.current) {
      stopCamera();
    }
    waitingNativeReturnRef.current = false;
    setMode('native');
    triggerNativeCameraInput();
  };

  useEffect(() => {
    const handleFocusBack = () => {
      if (waitingNativeReturnRef.current && isActive && mode === 'camera' && !streamRef.current) {
        waitingNativeReturnRef.current = false;
        setTimeout(() => {
          if (isActive && mode === 'camera' && !streamRef.current) {
            startCamera();
          }
        }, 320);
      }
    };
    window.addEventListener('focus', handleFocusBack);
    return () => window.removeEventListener('focus', handleFocusBack);
  }, [isActive, mode, startCamera]);

  const handleShutterCapture = async () => {
    const video = videoRef.current;
    if (!video || !cameraReady || isCapturingRef.current) return;

    isCapturingRef.current = true;
    setIsCapturingFrame(true);
    setCaptureWarning(null);
    setFlashShutter(true);
    setTimeout(() => setFlashShutter(false), 130);

    try {
      let capturedBlob: Blob | null = null;
      const ic = imageCaptureRef.current;

      // Redakan getaran mikro jari lalu amankan 1 frame video NON-HITAM SEBELUM takePhoto()
      // (beberapa driver Camera2 HAL Android membuat preview video hitam/macet saat takePhoto dipanggil)
      await new Promise((r) => setTimeout(r, 45));
      const preSafetyBlob = await captureSharpestVideoFrame(video, ic, 1);

      // 1. Hardware Still-Photo ISP Capture (Android Chrome / Edge) dengan validasi piksel non-hitam
      if (
        takePhotoFailCountRef.current < 2 &&
        ic &&
        typeof ic.takePhoto === 'function'
      ) {
        const tryTake = async (settings?: Record<string, unknown>, timeoutMs = 2600): Promise<Blob | null> => {
          try {
            const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
            const photoPromise: Promise<Blob | null> = (
              settings ? ic.takePhoto(settings) : ic.takePhoto()
            ).catch(() => null);
            const res = await Promise.race([photoPromise, timeoutPromise]);
            if (!res || res.size < 4000) return null;
            const ok = await validateNonBlackBlob(res);
            return ok ? res : null;
          } catch {
            return null;
          }
        };

        if (cachedPhotoSettingsRef.current) {
          capturedBlob = await tryTake(cachedPhotoSettingsRef.current, 2600);
          if (!capturedBlob) {
            cachedPhotoSettingsRef.current = undefined;
            capturedBlob = await tryTake(undefined, 2200);
          }
        } else {
          capturedBlob = await tryTake(undefined, 2600);
        }

        if (capturedBlob) {
          takePhotoFailCountRef.current = 0;
        } else {
          takePhotoFailCountRef.current += 1;
        }

        // Pulihkan preview video bila driver HAL men-jeda stream sesudah still-shot
        if (video.paused) {
          video.play().catch(() => {});
          measureVideoRect();
        }
      }

      // 2. Fallback anti-blur 3-frame non-black burst -> lalu fallback preSafetyBlob bila video baru saja stall
      if (!capturedBlob) {
        capturedBlob = (await captureSharpestVideoFrame(video, ic, 3)) || preSafetyBlob;
      }

      if (capturedBlob) {
        enqueueFiles([capturedBlob], false);
      } else {
        setCaptureWarning(
          'Hasil jepret kamera browser terbaca gelap/macet di perangkat ini. Tap "Kamera HP" agar memakai kamera asli perangkat.'
        );
      }
    } finally {
      isCapturingRef.current = false;
      setIsCapturingFrame(false);
    }
  };

  const handleRemoveCaptured = (id: string) => {
    setCapturedItems((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleProceed = () => {
    if (capturedItems.length === 0) return;
    const blobs = capturedItems.map((i) => i.blob);
    stopCamera();
    onFinishFiles(blobs);
  };

  const handleClose = () => {
    stopCamera();
    onCancel();
  };

  const fileInputs = (
    <>
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*,application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            enqueueFiles(Array.from(e.target.files), mode === 'import');
          }
          e.target.value = '';
        }}
      />
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          waitingNativeReturnRef.current = false;
          if (e.target.files && e.target.files.length > 0) {
            const picked = Array.from(e.target.files);
            const autoSingle =
              mode === 'native' &&
              nativeSingleAuto &&
              capturedRef.current.length === 0 &&
              picked.length === 1;
            enqueueFiles(picked, autoSingle);
          }
          e.target.value = '';
        }}
      />
    </>
  );

  // ── MODE 0: KAMERA HP ASLI UTAMA (Native OS HDR/Autofokus + Multi-Halaman Staging) ──
  if (mode === 'native') {
    const toggleNativeSinglePref = () => {
      setNativeSingleAuto((prev) => {
        const next = !prev;
        try {
          window.localStorage.setItem(NATIVE_SINGLE_PREF_KEY, next ? '1' : '0');
        } catch {
          // ignore
        }
        return next;
      });
    };

    return (
      <div className="fixed inset-0 z-50 bg-slate-950 text-white flex flex-col select-none">
        {fileInputs}

        {/* Top Bar */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-5 pt-[calc(0.7rem+env(safe-area-inset-top))] pb-2.5 bg-slate-950/95 border-b border-white/10 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="h-10 w-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer active:scale-95"
            title="Tutup"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-1 bg-white/10 p-1 rounded-full">
            <button
              type="button"
              onClick={() => setMode('native')}
              className="px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-extrabold bg-emerald-600 text-white cursor-pointer"
            >
              Kamera HP
            </button>
            <button
              type="button"
              onClick={() => setMode('camera')}
              className="px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold text-white/75 hover:text-white cursor-pointer"
            >
              Live
            </button>
            <button
              type="button"
              onClick={() => setMode('import')}
              className="px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold text-white/75 hover:text-white cursor-pointer"
            >
              File / PDF
            </button>
          </div>

          <button
            type="button"
            onClick={toggleNativeSinglePref}
            className={`h-9 px-2.5 rounded-full text-[10.5px] font-bold border flex items-center gap-1 cursor-pointer active:scale-95 ${
              nativeSingleAuto
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                : 'bg-white/8 border-white/15 text-white/75'
            }`}
            title="Aktifkan agar setelah 1 jepretan langsung masuk ke layar Crop & Filter"
          >
            {nativeSingleAuto && <Check className="h-3 w-3 text-emerald-400" />}
            <span>{nativeSingleAuto ? 'Auto 1 Hal' : 'Multi-Hal'}</span>
          </button>
        </div>

        {/* Center Staging Workspace */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-5 flex flex-col items-center justify-center">
          {capturedItems.length === 0 ? (
            <div className="w-full max-w-md bg-slate-900/90 border border-white/12 rounded-3xl p-6 text-center space-y-5 shadow-2xl">
              <div className="mx-auto h-16 w-16 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-400">
                <Smartphone className="h-8 w-8" />
              </div>

              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10.5px] font-extrabold">
                  <span>{isMobilePrimary ? 'Mode Utama HP' : 'Kamera Asli Perangkat'}</span>
                </div>
                <h3 className="text-base sm:text-lg font-extrabold text-white">
                  Jepret dengan Kamera Bawaan HP
                </h3>
                <p className="text-xs text-slate-300/85 leading-relaxed">
                  Memakai autofokus optik, HDR, &amp; prosesor foto asli HP Anda — hasil jauh lebih tajam dan bebas layar hitam browser.
                </p>
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={triggerNativeCameraInput}
                  className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-extrabold py-3.5 px-5 rounded-2xl shadow-lg shadow-emerald-950/50 cursor-pointer active:scale-[0.98]"
                >
                  <Camera className="h-5 w-5" />
                  <span>{existingPageCount > 0 ? 'Buka Kamera HP (+ Halaman)' : 'Buka Kamera HP'}</span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/15 text-white text-xs font-bold py-2.5 px-3 rounded-xl cursor-pointer active:scale-95"
                  >
                    <ImagePlus className="h-4 w-4 text-emerald-300" />
                    <span>Galeri / PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('camera')}
                    className="flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/15 text-white text-xs font-bold py-2.5 px-3 rounded-xl cursor-pointer active:scale-95"
                  >
                    <Camera className="h-4 w-4 text-slate-300" />
                    <span>Kamera Live</span>
                  </button>
                </div>
              </div>

              {existingPageCount > 0 && (
                <p className="text-[11px] text-slate-400 font-semibold">
                  Akan ditambahkan ke {existingPageCount} halaman yang sudah ada
                </p>
              )}
            </div>
          ) : (
            <div className="w-full max-w-2xl space-y-4">
              <div className="flex items-center justify-between gap-2 px-1">
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-white">
                    {capturedItems.length} Halaman Siap Diproses
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Tambah halaman lagi dengan Kamera HP, atau lanjut ke Auto-Crop &amp; Filter.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-emerald-300" />
                  <span>+ Galeri</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {capturedItems.map((item, idx) => (
                  <div
                    key={item.id}
                    className="relative aspect-[3/4] rounded-2xl overflow-hidden border border-white/15 bg-slate-900 shadow-md"
                  >
                    {item.isPdf ? (
                      <div className="w-full h-full bg-rose-950/90 flex flex-col items-center justify-center p-2 text-center">
                        <FileText className="h-8 w-8 text-rose-400" />
                        <span className="text-[10px] font-bold text-rose-200 mt-1 truncate w-full">
                          {item.fileName || 'PDF'}
                        </span>
                      </div>
                    ) : (
                      <img src={item.previewUrl} alt={`Halaman ${idx + 1}`} className="w-full h-full object-cover" />
                    )}
                    <span className="absolute bottom-2 left-2 bg-black/75 border border-white/15 text-white text-[10px] font-extrabold px-2 py-0.5 rounded-full">
                      Hal {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCaptured(item.id)}
                      className="absolute top-2 right-2 h-7 w-7 rounded-full bg-rose-600/95 hover:bg-rose-500 text-white flex items-center justify-center shadow cursor-pointer active:scale-90"
                      title="Hapus halaman ini"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={triggerNativeCameraInput}
                  className="aspect-[3/4] rounded-2xl border-2 border-dashed border-emerald-500/45 bg-emerald-500/8 hover:bg-emerald-500/15 flex flex-col items-center justify-center gap-2 text-emerald-300 cursor-pointer active:scale-95 transition-colors"
                >
                  <div className="h-11 w-11 rounded-full bg-emerald-500/20 flex items-center justify-center">
                    <Plus className="h-6 w-6" />
                  </div>
                  <span className="text-xs font-extrabold px-2 text-center">Foto Hal {capturedItems.length + 1}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Dock */}
        {capturedItems.length > 0 && (
          <div className="px-4 sm:px-6 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-slate-950/95 border-t border-white/10 shrink-0">
            <div className="max-w-2xl mx-auto flex items-center gap-2.5">
              <button
                type="button"
                onClick={triggerNativeCameraInput}
                className="flex-1 flex items-center justify-center gap-2 bg-white/12 hover:bg-white/18 text-white text-xs sm:text-sm font-extrabold py-3.5 px-4 rounded-2xl cursor-pointer active:scale-95"
              >
                <Camera className="h-4 w-4 text-emerald-300" />
                <span>Foto Lagi (Kamera HP)</span>
              </button>
              <button
                type="button"
                onClick={handleProceed}
                className="flex-[1.2] flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-extrabold py-3.5 px-4 rounded-2xl shadow-lg shadow-emerald-950/60 cursor-pointer active:scale-95"
              >
                <span>Lanjut Crop &amp; Filter ({capturedItems.length})</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── MODE 1: FULL-SCREEN CAMERA (Preview + Live Auto-Crop + Zero-Black Verified Shutter) ──
  if (mode === 'camera') {
    const livePolyPoints =
      liveCorners && videoDisplayRect
        ? liveCorners
            .map(
              (p) =>
                `${videoDisplayRect.left + p.x * videoDisplayRect.width},${
                  videoDisplayRect.top + p.y * videoDisplayRect.height
                }`
            )
            .join(' ')
        : '';

    return (
      <div className="fixed inset-0 z-50 bg-black text-white flex flex-col select-none">
        {fileInputs}

        {/* Top Bar */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-5 pt-[calc(0.7rem+env(safe-area-inset-top))] pb-2 bg-black/85 z-20 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="h-10 w-10 rounded-full bg-white/12 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer active:scale-95"
            title="Tutup"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-1 bg-white/12 p-1 rounded-full">
            <button
              type="button"
              onClick={() => setMode('native')}
              className="px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold text-white/80 hover:text-white cursor-pointer"
            >
              Kamera HP
            </button>
            <button
              type="button"
              onClick={() => setMode('camera')}
              className="px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-extrabold bg-emerald-600 text-white cursor-pointer"
            >
              Live
            </button>
            <button
              type="button"
              onClick={() => setMode('import')}
              className="px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold text-white/80 hover:text-white cursor-pointer"
            >
              File / PDF
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {torchSupported && (
              <button
                type="button"
                onClick={handleToggleTorch}
                className={`h-10 w-10 rounded-full flex items-center justify-center cursor-pointer active:scale-95 ${
                  torchOn ? 'bg-amber-400 text-slate-950' : 'bg-white/12 hover:bg-white/20 text-white'
                }`}
                title={torchOn ? 'Matikan Flash' : 'Flash'}
              >
                {torchOn ? <Flashlight className="h-4 w-4" /> : <FlashlightOff className="h-4 w-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenNativeCamera}
              className="h-10 px-2.5 sm:px-3 rounded-full bg-emerald-500/20 border border-emerald-400/40 hover:bg-emerald-500/30 text-white text-[11px] sm:text-xs font-bold flex items-center gap-1.5 cursor-pointer active:scale-95"
              title="Buka kamera bawaan HP (resolusi sensor penuh + HDR + autofokus optik)"
            >
              <Smartphone className="h-4 w-4 text-emerald-300 shrink-0" />
              <span>Kamera HP</span>
            </button>
          </div>
        </div>

        {/* Live Viewfinder with Pixel-Accurate Auto-Crop Overlay */}
        <div
          ref={viewfinderRef}
          onClick={handleTapToFocus}
          className="relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden bg-black"
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            onLoadedMetadata={measureVideoRect}
            className="w-full h-full object-contain"
          />

          {/* Live Auto-Crop Green Polygon (sejajar persis dengan kertas) */}
          {cameraReady && livePolyPoints && (
            <svg className="absolute inset-0 w-full h-full pointer-events-none">
              <polygon
                points={livePolyPoints}
                fill="rgba(16, 185, 129, 0.14)"
                stroke="#10b981"
                strokeWidth="2.5"
                strokeLinejoin="round"
              />
            </svg>
          )}

          {/* Status Indicator Pill */}
          {cameraReady && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 pointer-events-none">
              {livePolyPoints && (
                <span className="bg-emerald-600/90 text-white text-[10.5px] font-extrabold px-3 py-1 rounded-full shadow">
                  Kertas Terdeteksi
                </span>
              )}
              {cameraQualityBadge && (
                <span className="bg-black/60 border border-white/15 text-white/85 text-[10px] font-bold px-2.5 py-1 rounded-full">
                  {cameraQualityBadge}
                </span>
              )}
            </div>
          )}

          {/* Subtle Corner Brackets when searching */}
          {cameraReady && !livePolyPoints && (
            <div className="absolute inset-8 sm:inset-12 max-w-xl mx-auto pointer-events-none">
              <span className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-white/55 rounded-tl-lg" />
              <span className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-white/55 rounded-tr-lg" />
              <span className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-white/55 rounded-bl-lg" />
              <span className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-white/55 rounded-br-lg" />
            </div>
          )}

          {focusRing && (
            <span
              key={focusRing.key}
              style={{ left: focusRing.x, top: focusRing.y }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-14 h-14 rounded-xl border-2 border-emerald-400 pointer-events-none animate-ping"
            />
          )}

          {flashShutter && <div className="absolute inset-0 bg-white/75 pointer-events-none" />}

          {captureWarning && !cameraError && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-4 left-3 right-3 max-w-md mx-auto bg-amber-950/95 border border-amber-400/50 text-amber-100 rounded-2xl p-3 shadow-2xl flex items-center justify-between gap-2.5 z-20"
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
                <p className="text-[11px] font-semibold leading-snug">{captureWarning}</p>
              </div>
              <button
                type="button"
                onClick={handleOpenNativeCamera}
                className="shrink-0 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold px-3 py-1.5 rounded-xl cursor-pointer active:scale-95"
              >
                Kamera HP
              </button>
            </div>
          )}

          {cameraError && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-0 bg-slate-950/95 p-6 flex flex-col items-center justify-center text-center gap-3.5"
            >
              <AlertTriangle className="h-8 w-8 text-amber-400" />
              <p className="text-sm font-bold text-white max-w-sm leading-relaxed">{cameraError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleOpenNativeCamera}
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl cursor-pointer"
                >
                  <Smartphone className="h-4 w-4" />
                  <span>Kamera HP</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="flex items-center gap-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-bold px-4 py-2.5 rounded-xl cursor-pointer"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>Galeri</span>
                </button>
                <button
                  type="button"
                  onClick={startCamera}
                  className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold px-3.5 py-2.5 rounded-xl cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Ulang</span>
                </button>
              </div>
            </div>
          )}

          {!cameraReady && !cameraError && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
            </div>
          )}
        </div>

        {/* Captured Pages Strip */}
        {capturedItems.length > 0 && (
          <div className="px-3 py-2 bg-black/95 border-t border-white/10 flex items-center gap-2 overflow-x-auto scrollbar-none shrink-0">
            {capturedItems.map((item, idx) => (
              <div
                key={item.id}
                className="relative shrink-0 w-12 h-16 rounded-lg overflow-hidden border border-white/30 bg-slate-900"
              >
                {item.isPdf ? (
                  <div className="w-full h-full bg-rose-950/90 flex flex-col items-center justify-center p-1 text-center">
                    <FileText className="h-5 w-5 text-rose-400" />
                    <span className="text-[8px] font-black text-rose-200 mt-0.5 truncate w-full">PDF</span>
                  </div>
                ) : (
                  <img src={item.previewUrl} alt={`Hal ${idx + 1}`} className="w-full h-full object-cover" />
                )}
                <span className="absolute bottom-0.5 left-0.5 bg-black/75 text-white text-[9px] font-bold px-1 rounded">
                  {idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveCaptured(item.id)}
                  className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-rose-600 text-white cursor-pointer"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Bottom Shutter Dock */}
        <div className="px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-black border-t border-white/10 shrink-0">
          <div className="max-w-md mx-auto flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              className="flex flex-col items-center justify-center gap-1 text-[11px] font-bold text-white/80 hover:text-white w-16 py-1.5 rounded-xl active:scale-95 cursor-pointer"
            >
              <ImagePlus className="h-6 w-6" />
              <span>File / PDF</span>
            </button>

            <button
              type="button"
              disabled={!cameraReady || isCapturingFrame}
              onClick={handleShutterCapture}
              className="h-[72px] w-[72px] rounded-full bg-white disabled:opacity-40 flex items-center justify-center ring-4 ring-white/30 active:scale-90 transition-transform cursor-pointer shadow-xl"
              title="Jepret"
            >
              <span className="h-[58px] w-[58px] rounded-full border-[3px] border-slate-900 bg-white flex items-center justify-center">
                {isCapturingFrame && <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />}
              </span>
            </button>

            <button
              type="button"
              disabled={capturedItems.length === 0}
              onClick={handleProceed}
              className="flex items-center justify-center gap-1 bg-emerald-600 hover:bg-emerald-500 disabled:bg-white/10 disabled:text-white/35 text-white text-xs font-extrabold px-4 py-3 rounded-2xl min-w-[96px] active:scale-95 cursor-pointer transition-colors"
            >
              <span>Lanjut{capturedItems.length > 0 ? ` (${capturedItems.length})` : ''}</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          {existingPageCount > 0 && (
            <p className="text-center text-[10px] text-white/50 font-semibold mt-2">
              Menambah ke {existingPageCount} halaman sebelumnya
            </p>
          )}
        </div>
      </div>
    );
  }

  // ── MODE 2: IMPORT / DROP / PASTE MODAL ──
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-3 sm:p-6">
      {fileInputs}
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-4 py-3.5 sm:px-5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
          <div className="inline-flex bg-slate-200/75 p-0.5 rounded-xl">
            <button
              type="button"
              onClick={() => setMode('import')}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white cursor-pointer"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>Foto / PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('native')}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Kamera HP</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('camera')}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Live</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-xl hover:bg-slate-200 text-slate-500 cursor-pointer"
            title="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 sm:p-7 space-y-4 overflow-y-auto">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                enqueueFiles(Array.from(e.dataTransfer.files), true);
              }
            }}
            className={`border-2 border-dashed rounded-2xl p-7 sm:p-10 text-center transition-colors flex flex-col items-center justify-center gap-3.5 ${
              isDragging
                ? 'border-emerald-500 bg-emerald-50'
                : 'border-slate-300 bg-slate-50/70 hover:border-emerald-400'
            }`}
          >
            <div className="h-14 w-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Upload className="h-7 w-7" />
            </div>

            <div className="space-y-1">
              <h4 className="text-sm sm:text-base font-extrabold text-slate-800">
                Drop Foto atau PDF, Pilih File, atau Paste (Ctrl+V)
              </h4>
              <p className="text-xs text-slate-500">
                Bisa pilih banyak foto sekaligus atau upload PDF untuk diedit, ditandatangani, digabung, &amp; dikompres.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1 w-full">
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-5 py-3 rounded-xl shadow-xs cursor-pointer active:scale-95"
              >
                <ImagePlus className="h-4 w-4" />
                <span>Pilih Foto / PDF</span>
              </button>
              <button
                type="button"
                onClick={handleOpenNativeCamera}
                className="sm:hidden flex-1 flex items-center justify-center gap-2 bg-slate-900 text-white text-xs font-extrabold px-4 py-3 rounded-xl cursor-pointer active:scale-95"
              >
                <Smartphone className="h-4 w-4 text-emerald-400" />
                <span>Kamera HP</span>
              </button>
            </div>
          </div>

          {capturedItems.length > 0 && (
            <div className="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-2xl p-3">
              <span className="text-xs font-extrabold text-emerald-900">
                {capturedItems.length} halaman dipilih
              </span>
              <button
                type="button"
                onClick={handleProceed}
                className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-4 py-2 rounded-xl cursor-pointer"
              >
                <span>Lanjut</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
