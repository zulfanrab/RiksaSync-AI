/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronRight,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Loader2,
  RefreshCw,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';

interface CapturedRawItem {
  id: string;
  blob: Blob;
  previewUrl: string;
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

export default function CaptureSheet({
  isActive,
  existingPageCount = 0,
  initialMode = 'camera',
  onFinishFiles,
  onCancel,
}: CaptureSheetProps) {
  const [mode, setMode] = useState<'camera' | 'import'>(initialMode);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [isCapturingFrame, setIsCapturingFrame] = useState(false);
  const [flashShutter, setFlashShutter] = useState(false);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number; key: number } | null>(null);
  const [capturedItems, setCapturedItems] = useState<CapturedRawItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const imageCaptureRef = useRef<any>(null);
  const reqIdRef = useRef(0);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const capturedRef = useRef<CapturedRawItem[]>([]);
  capturedRef.current = capturedItems;

  const stopCamera = useCallback(() => {
    reqIdRef.current += 1;
    imageCaptureRef.current = null;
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
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    if (!isActive) return;

    const myReq = ++reqIdRef.current;
    setCameraError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Kamera langsung tidak tersedia di browser ini. Gunakan Kamera HP atau Galeri.');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 3840 },
            height: { ideal: 2160 },
          },
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: true,
          });
        }
      }

      if (myReq !== reqIdRef.current || !isActive) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];

      if (videoTrack && typeof (window as any).ImageCapture === 'function') {
        try {
          imageCaptureRef.current = new (window as any).ImageCapture(videoTrack);
        } catch {
          imageCaptureRef.current = null;
        }
      }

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
  }, [isActive, stopCamera]);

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
    return () => {
      capturedRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  const enqueueFiles = useCallback(
    (files: File[] | Blob[], autoFinishIfImport = false) => {
      const imageBlobs = Array.from(files).filter((f) => {
        if (!f) return false;
        if (f.type && f.type.startsWith('image/')) return true;
        if ('name' in f && typeof f.name === 'string') {
          return /\.(jpe?g|png|webp|bmp|heic|heif)$/i.test(f.name);
        }
        return false;
      });
      if (imageBlobs.length === 0) return;

      if (autoFinishIfImport && capturedRef.current.length === 0) {
        stopCamera();
        onFinishFiles(imageBlobs);
        return;
      }

      const added: CapturedRawItem[] = imageBlobs.map((blob, i) => ({
        id: `cap_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        blob,
        previewUrl: URL.createObjectURL(blob),
      }));
      setCapturedItems((prev) => [...prev, ...added]);
    },
    [onFinishFiles, stopCamera]
  );

  // Paste gambar Desktop (Ctrl+V)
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

  const handleShutterCapture = async () => {
    const video = videoRef.current;
    if (!video || !cameraReady || isCapturingFrame) return;

    setIsCapturingFrame(true);
    setFlashShutter(true);
    setTimeout(() => setFlashShutter(false), 140);

    try {
      let capturedBlob: Blob | null = null;

      if (imageCaptureRef.current && typeof imageCaptureRef.current.takePhoto === 'function') {
        try {
          let photoSettings: Record<string, unknown> | undefined;
          if (typeof imageCaptureRef.current.getPhotoCapabilities === 'function') {
            const pCaps = await imageCaptureRef.current.getPhotoCapabilities().catch(() => null);
            if (pCaps?.imageWidth?.max && pCaps?.imageHeight?.max) {
              const maxW = Math.min(3200, pCaps.imageWidth.max);
              photoSettings = { imageWidth: maxW };
            }
          }
          capturedBlob = await imageCaptureRef.current.takePhoto(photoSettings);
        } catch {
          capturedBlob = null;
        }
      }

      if (!capturedBlob) {
        const w = video.videoWidth || 1920;
        const h = video.videoHeight || 1080;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h);
          capturedBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.95)
          );
          canvas.width = 0;
          canvas.height = 0;
        }
      }

      if (capturedBlob) {
        enqueueFiles([capturedBlob], false);
      }
    } finally {
      setIsCapturingFrame(false);
    }
  };

  const handleRemoveCaptured = (id: string) => {
    setCapturedItems((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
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

  // Hidden file inputs shared by both modes
  const fileInputs = (
    <>
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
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
          if (e.target.files && e.target.files.length > 0) {
            enqueueFiles(Array.from(e.target.files), false);
          }
          e.target.value = '';
        }}
      />
    </>
  );

  // ── MODE 1: FULL-SCREEN IMMERSIVE CAMERA (seperti aplikasi scanner native) ──
  if (mode === 'camera') {
    return (
      <div className="fixed inset-0 z-50 bg-black text-white flex flex-col select-none">
        {fileInputs}

        {/* Top Floating Bar */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-5 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2.5 bg-gradient-to-b from-black/85 via-black/50 to-transparent z-20 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="h-10 w-10 rounded-full bg-white/12 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer active:scale-95"
            title="Tutup"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-1.5 bg-white/12 p-1 rounded-full">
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
              onClick={() => nativeCameraInputRef.current?.click()}
              className="h-10 px-3 rounded-full bg-white/12 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer active:scale-95"
              title="Pakai kamera asli HP (autofokus & HDR terbaik)"
            >
              <Smartphone className="h-4 w-4 text-emerald-300" />
              <span className="hidden xs:inline">Kamera HP</span>
            </button>
          </div>
        </div>

        {/* Full-Height Live Viewfinder */}
        <div
          onClick={handleTapToFocus}
          className="relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden bg-black"
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="w-full h-full object-cover sm:object-contain"
          />

          {/* Subtle Framing Corner Brackets */}
          {cameraReady && (
            <div className="absolute inset-6 sm:inset-12 max-w-2xl mx-auto pointer-events-none">
              <span className="absolute top-0 left-0 w-7 h-7 border-t-2 border-l-2 border-white/75 rounded-tl-lg" />
              <span className="absolute top-0 right-0 w-7 h-7 border-t-2 border-r-2 border-white/75 rounded-tr-lg" />
              <span className="absolute bottom-0 left-0 w-7 h-7 border-b-2 border-l-2 border-white/75 rounded-bl-lg" />
              <span className="absolute bottom-0 right-0 w-7 h-7 border-b-2 border-r-2 border-white/75 rounded-br-lg" />
            </div>
          )}

          {/* Tap-to-Focus Ring */}
          {focusRing && (
            <span
              key={focusRing.key}
              style={{ left: focusRing.x, top: focusRing.y }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-xl border-2 border-emerald-400 pointer-events-none animate-ping"
            />
          )}

          {/* Shutter Flash */}
          {flashShutter && <div className="absolute inset-0 bg-white/80 pointer-events-none" />}

          {/* Camera Error */}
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
                  onClick={() => nativeCameraInputRef.current?.click()}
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

        {/* Captured Pages Strip (muncul rapi tepat di atas shutter) */}
        {capturedItems.length > 0 && (
          <div className="px-3 py-2 bg-black/90 border-t border-white/10 flex items-center gap-2 overflow-x-auto scrollbar-none shrink-0">
            {capturedItems.map((item, idx) => (
              <div
                key={item.id}
                className="relative shrink-0 w-12 h-16 rounded-lg overflow-hidden border border-white/30 bg-slate-900"
              >
                <img src={item.previewUrl} alt={`Hal ${idx + 1}`} className="w-full h-full object-cover" />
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

        {/* Bottom Shutter Dock (Ramah jempol + safe-area) */}
        <div className="px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-black/95 border-t border-white/10 shrink-0">
          <div className="max-w-md mx-auto flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              className="flex flex-col items-center justify-center gap-1 text-[11px] font-bold text-white/80 hover:text-white w-16 py-1.5 rounded-xl active:scale-95 cursor-pointer"
            >
              <ImagePlus className="h-6 w-6" />
              <span>Galeri</span>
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

  // ── MODE 2: CLEAN CENTERED IMPORT / DROP / PASTE MODAL (Nyaman di Desktop & HP) ──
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
              <span>Pilih Foto</span>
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
                Drop Foto, Pilih Galeri, atau Paste (Ctrl+V)
              </h4>
              <p className="text-xs text-slate-500">Pilih banyak halaman sekaligus untuk langsung diproses.</p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1 w-full">
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-5 py-3 rounded-xl shadow-xs cursor-pointer active:scale-95"
              >
                <ImagePlus className="h-4 w-4" />
                <span>Pilih dari Galeri / File</span>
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
