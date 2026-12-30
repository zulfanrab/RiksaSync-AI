/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronRight,
  FileText,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Loader2,
  RefreshCw,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { detectCornersFromVideoElement } from '../../lib/scanner/cvClient';
import { isPdfFile, isSupportedScannerInputFile } from '../../lib/scanner/pdfTools';
import type { QuadCorners } from '../../types/scanner';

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
  initialMode?: 'camera' | 'import';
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

function computeCentralSharpness(canvas: HTMLCanvasElement, probeCanvas: HTMLCanvasElement): number {
  const pw = 160;
  const ph = 160;
  if (probeCanvas.width !== pw || probeCanvas.height !== ph) {
    probeCanvas.width = pw;
    probeCanvas.height = ph;
  }
  const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
  if (!pCtx) return 0;
  const sw = canvas.width;
  const sh = canvas.height;
  const cropW = Math.max(64, Math.round(sw * 0.56));
  const cropH = Math.max(64, Math.round(sh * 0.56));
  const sx = Math.max(0, Math.round((sw - cropW) * 0.5));
  const sy = Math.max(0, Math.round((sh - cropH) * 0.5));
  pCtx.drawImage(canvas, sx, sy, cropW, cropH, 0, 0, pw, ph);
  const data = pCtx.getImageData(0, 0, pw, ph).data;

  // Varians Laplacian cepat (<0.5ms) — mendeteksi bingkai paling tajam & bebas goyang tangan!
  const gray = new Float32Array(pw * ph);
  for (let i = 0; i < pw * ph; i++) {
    const o = i << 2;
    gray[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < ph - 1; y += 2) {
    const row = y * pw;
    for (let x = 1; x < pw - 1; x += 2) {
      const idx = row + x;
      const lap =
        gray[idx - 1] + gray[idx + 1] + gray[idx - pw] + gray[idx + pw] - 4 * gray[idx];
      sumSq += lap * lap;
      count++;
    }
  }
  return count > 0 ? sumSq / count : 0;
}

export default function CaptureSheet({
  isActive,
  existingPageCount = 0,
  initialMode = 'camera',
  onFinishFiles,
  onCancel,
}: CaptureSheetProps) {
  const [mode, setMode] = useState<'camera' | 'import'>(initialMode);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraQualityBadge, setCameraQualityBadge] = useState<string>('');
  const [cameraError, setCameraError] = useState<string | null>(null);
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
  const isCapturingRef = useRef(false);
  const reqIdRef = useRef(0);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const capturedRef = useRef<CapturedRawItem[]>([]);
  capturedRef.current = capturedItems;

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
    takePhotoFailCountRef.current = 0;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Kamera langsung tidak tersedia di browser ini. Gunakan Kamera HP atau Galeri.');
      return;
    }

    try {
      const hasImageCapture =
        typeof window !== 'undefined' && typeof (window as any).ImageCapture === 'function';

      // Daftar preset standar hardware sensor (4:3 penuh memaksimalkan tinggi kertas A4 tanpa crop 16:9!)
      // - iOS Safari (tanpa ImageCapture): preset resmi AVFoundation (4032x3024 -> 3840x2160 4K -> 1920x1440 -> 1920x1080)
      //   Catatan: 2560x1920 BUKAN preset standar Apple sehingga dulu WebKit diam-diam turun ke 720p!
      // - Android Chrome (dengan ImageCapture): stream 1920x1440 (4:3 tajam!) + still-capture penuh via takePhoto()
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
              width: { ideal: 4032 },
              height: { ideal: 3024 },
              frameRate: { ideal: 30, max: 30 },
            },
            {
              facingMode: { ideal: 'environment' },
              width: { ideal: 3840 },
              height: { ideal: 2160 },
              frameRate: { ideal: 30, max: 30 },
            },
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
        setCameraReady(true);
        setTimeout(() => {
          measureVideoRect();
          const vw = videoEl.videoWidth || 0;
          const vh = videoEl.videoHeight || 0;
          if (vw > 0 && vh > 0) {
            const longSide = Math.max(vw, vh);
            setCameraQualityBadge((cur) =>
              cur ? cur : longSide >= 3600 ? '4K HD' : longSide >= 1800 ? 'Full HD' : 'HD'
            );
          }
        }, 120);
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
      setCapturedItems((prev) => [...prev, ...added]);
    },
    [onFinishFiles, stopCamera]
  );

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
  const captureSharpestVideoFrame = async (video: HTMLVideoElement): Promise<Blob | null> => {
    const w = video.videoWidth || 1920;
    const h = video.videoHeight || 1080;
    const bestCanvas = document.createElement('canvas');
    const workCanvas = document.createElement('canvas');
    const probeCanvas = document.createElement('canvas');
    bestCanvas.width = w;
    bestCanvas.height = h;
    workCanvas.width = w;
    workCanvas.height = h;

    try {
      const bestCtx = bestCanvas.getContext('2d');
      const workCtx = workCanvas.getContext('2d');
      if (!bestCtx || !workCtx) return null;

      // Redakan getaran mikro saat jari menekan tombol jepret
      await new Promise((r) => setTimeout(r, 65));

      let bestScore = -1;
      for (let i = 0; i < 3; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 55));
        workCtx.drawImage(video, 0, 0, w, h);
        const score = computeCentralSharpness(workCanvas, probeCanvas);
        if (score >= bestScore) {
          bestScore = score;
          bestCtx.drawImage(workCanvas, 0, 0);
        }
      }

      return await new Promise<Blob | null>((resolve) =>
        bestCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.97)
      );
    } finally {
      bestCanvas.width = 0;
      bestCanvas.height = 0;
      workCanvas.width = 0;
      workCanvas.height = 0;
      probeCanvas.width = 0;
      probeCanvas.height = 0;
    }
  };

  const handleOpenNativeCamera = () => {
    // Lepaskan stream WebRTC sinkron sebelum memanggil kamera bawaan HP agar tidak bentrok di iOS/Android
    if (mode === 'camera' && streamRef.current) {
      waitingNativeReturnRef.current = true;
      stopCamera();
    }
    nativeCameraInputRef.current?.click();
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
    setFlashShutter(true);
    setTimeout(() => setFlashShutter(false), 130);

    try {
      let capturedBlob: Blob | null = null;

      // 1. Hardware Still-Photo ISP Capture (Android Chrome / Edge):
      //    Mengambil foto sensor asli penuh (HDR, multi-frame denoise, autofokus optik) seperti Kamera HP!
      //    - Pertama coba dengan snapped photoSettings (timeout 4.2 detik untuk autofokus)
      //    - Bila HAL menolak photoSettings custom, LANGSUNG coba ulang takePhoto() TANPA argumen!
      if (
        takePhotoFailCountRef.current < 2 &&
        imageCaptureRef.current &&
        typeof imageCaptureRef.current.takePhoto === 'function'
      ) {
        const ic = imageCaptureRef.current;
        const tryTake = async (settings?: Record<string, unknown>, timeoutMs = 4200): Promise<Blob | null> => {
          try {
            const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
            const photoPromise: Promise<Blob | null> = (
              settings ? ic.takePhoto(settings) : ic.takePhoto()
            ).catch(() => null);
            const res = await Promise.race([photoPromise, timeoutPromise]);
            return res && res.size > 12_000 ? res : null;
          } catch {
            return null;
          }
        };

        if (cachedPhotoSettingsRef.current) {
          capturedBlob = await tryTake(cachedPhotoSettingsRef.current, 4200);
          if (!capturedBlob) {
            // HAL beberapa ponsel menolak imageWidth custom -> coba takePhoto() default hardware (resolusi maks native!)
            cachedPhotoSettingsRef.current = undefined;
            capturedBlob = await tryTake(undefined, 3200);
          }
        } else {
          capturedBlob = await tryTake(undefined, 4200);
        }

        if (capturedBlob) {
          takePhotoFailCountRef.current = 0;
        } else {
          takePhotoFailCountRef.current += 1;
        }
      }

      // 2. Fallback Anti-Blur 3-Frame Sharpness Burst (iOS Safari 4K/FHD atau fallback Android)
      if (!capturedBlob) {
        capturedBlob = await captureSharpestVideoFrame(video);
      }

      if (capturedBlob) {
        enqueueFiles([capturedBlob], false);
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
            enqueueFiles(Array.from(e.target.files), false);
          }
          e.target.value = '';
          if (isActive && mode === 'camera' && !streamRef.current) {
            setTimeout(() => {
              if (isActive && mode === 'camera' && !streamRef.current) startCamera();
            }, 250);
          }
        }}
      />
    </>
  );

  // ── MODE 1: FULL-SCREEN CAMERA (720p 60fps preview + Live Auto-Crop + Fast Shutter) ──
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
              onClick={() => setMode('camera')}
              className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-600 text-white cursor-pointer"
            >
              Kamera
            </button>
            <button
              type="button"
              onClick={() => setMode('import')}
              className="px-3 py-1 rounded-full text-xs font-bold text-white/80 hover:text-white cursor-pointer"
            >
              File / Drop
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
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white cursor-pointer"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>Foto / PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('camera')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Kamera</span>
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
                onClick={() => nativeCameraInputRef.current?.click()}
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
