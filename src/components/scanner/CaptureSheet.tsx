/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronRight,
  ClipboardPaste,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Loader2,
  RefreshCw,
  Smartphone,
  Upload,
  X,
  AlertTriangle,
} from 'lucide-react';
import { detectCornersFromVideoElement } from '../../lib/scanner/cvClient';
import type { QuadCorners } from '../../types/scanner';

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

export default function CaptureSheet({
  isActive,
  existingPageCount = 0,
  initialMode = 'import',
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
  const [liveCorners, setLiveCorners] = useState<QuadCorners | null>(null);
  const [capturedItems, setCapturedItems] = useState<CapturedRawItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [pasteToast, setPasteToast] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const reqIdRef = useRef(0);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const capturedRef = useRef<CapturedRawItem[]>([]);
  capturedRef.current = capturedItems;

  const stopCamera = useCallback(() => {
    reqIdRef.current += 1;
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
    setLiveCorners(null);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    if (!isActive) return;

    const myReq = ++reqIdRef.current;
    setCameraError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Browser ini tidak mendukung akses kamera langsung (atau halaman tidak dibuka lewat HTTPS). Gunakan tombol "Kamera HP Bawaan" atau "Pilih Foto".'
      );
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 2560 },
            height: { ideal: 1920 },
          },
        });
      } catch {
        // Fallback kamera standar (misal webcam laptop)
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
      }

      if (myReq !== reqIdRef.current || !isActive) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps?.torch));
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
        setCameraError(
          'Izin kamera ditolak oleh browser. Aktifkan izin kamera pada ikon gembok di address bar, atau gunakan "Kamera HP Bawaan" / "Pilih Foto".'
        );
      } else if (msg.includes('NotFound')) {
        setCameraError('Perangkat kamera tidak ditemukan. Gunakan pilihan unggah foto / drag-and-drop.');
      } else {
        setCameraError(
          'Kamera tidak dapat dibuka saat ini. Anda tetap bisa memotret via "Kamera HP Bawaan" atau memilih foto dari galeri.'
        );
      }
    }
  }, [isActive, stopCamera]);

  // Lifecycle kamera sesuai mode & isActive (mencegah bentrok kamera dengan modul Absensi)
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

  // Cleanup preview ObjectURLs saat unmount
  useEffect(() => {
    return () => {
      capturedRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  // Deteksi sudut ringan real-time pada viewfinder kamera (~1.5 fps)
  useEffect(() => {
    if (!isActive || mode !== 'camera' || !cameraReady) return;
    let alive = true;
    const timer = setInterval(async () => {
      if (!alive || !videoRef.current) return;
      const res = await detectCornersFromVideoElement(videoRef.current);
      if (!alive) return;
      if (res && res.detected && res.confidence >= 0.4) {
        setLiveCorners(res.corners);
      } else {
        setLiveCorners(null);
      }
    }, 650);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [isActive, mode, cameraReady]);

  // Tambah gambar dari file/clipboard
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

  // Dukungan Ctrl+V (paste gambar dari clipboard di Desktop)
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
        setPasteToast(`${pasted.length} gambar ditempel dari clipboard`);
        setTimeout(() => setPasteToast(null), 2200);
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

  const handleShutterCapture = async () => {
    const video = videoRef.current;
    if (!video || !cameraReady || isCapturingFrame) return;

    setIsCapturingFrame(true);
    setFlashShutter(true);
    setTimeout(() => setFlashShutter(false), 160);

    try {
      const w = video.videoWidth || 1280;
      const h = video.videoHeight || 720;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, w, h);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
      );
      canvas.width = 0;
      canvas.height = 0;

      if (blob) {
        enqueueFiles([blob], false);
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

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden flex flex-col">
      {/* Top Header Bar */}
      <div className="px-4 py-3 sm:px-5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
        <div className="min-w-0">
          <h3 className="text-sm sm:text-base font-extrabold text-slate-800 tracking-tight truncate">
            {existingPageCount > 0 ? `Tambah Halaman (${existingPageCount} hal sudah ada)` : 'Ambil atau Pilih Halaman Dokumen'}
          </h3>
          <p className="text-[11px] text-slate-500 font-medium truncate">
            Jepret banyak halaman sekaligus lewat kamera, pilih galeri, atau drop/paste gambar.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            stopCamera();
            onCancel();
          }}
          className="p-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
          title="Kembali"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Mode Switcher */}
      <div className="px-4 pt-3 sm:px-5 flex items-center gap-2 flex-wrap">
        <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setMode('camera')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              mode === 'camera'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Kamera Multi-Halaman</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('import')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              mode === 'import'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span>Galeri / Drop / Paste</span>
          </button>
        </div>

        {pasteToast && (
          <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
            {pasteToast}
          </span>
        )}
      </div>

      {/* Hidden File Inputs */}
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

      {/* Body Area */}
      <div className="p-4 sm:p-5 space-y-4">
        {mode === 'camera' ? (
          <div className="space-y-3">
            {/* Viewfinder Container */}
            <div className="relative bg-slate-950 rounded-2xl overflow-hidden border border-slate-800 aspect-[3/4] sm:aspect-[4/3] max-h-[62vh] mx-auto w-full flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="w-full h-full object-contain"
              />

              {/* Live Quad Detection Overlay */}
              {cameraReady && liveCorners && (
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  <polygon
                    points={liveCorners.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                    fill="rgba(16, 185, 129, 0.14)"
                    stroke="#10b981"
                    strokeWidth="0.7"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}

              {/* Subtle Guide Frame when no live quad */}
              {cameraReady && !liveCorners && (
                <div className="absolute inset-5 sm:inset-8 border-2 border-dashed border-white/35 rounded-xl pointer-events-none flex items-end justify-center pb-2.5">
                  <span className="bg-slate-900/75 text-white/90 text-[10px] font-bold px-2.5 py-1 rounded-full backdrop-blur-xs">
                    Posisikan dokumen di dalam bingkai · pencahayaan merata lebih optimal
                  </span>
                </div>
              )}

              {/* Shutter Flash Feedback */}
              {flashShutter && (
                <div className="absolute inset-0 bg-white/80 pointer-events-none transition-opacity" />
              )}

              {/* Top Overlay Controls */}
              <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2">
                <span className="bg-slate-900/75 text-emerald-300 text-[10px] font-bold px-2.5 py-1 rounded-full border border-emerald-500/30 backdrop-blur-xs">
                  {liveCorners ? '● Kertas Terdeteksi' : cameraReady ? 'Kamera Aktif' : 'Menghubungkan...'}
                </span>

                <div className="flex items-center gap-1.5">
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={handleToggleTorch}
                      className={`p-2 rounded-xl border backdrop-blur-xs cursor-pointer transition-all ${
                        torchOn
                          ? 'bg-amber-400 text-slate-950 border-amber-300'
                          : 'bg-slate-900/75 text-white border-white/20 hover:bg-slate-800'
                      }`}
                      title={torchOn ? 'Matikan Flash' : 'Nyalakan Flash'}
                    >
                      {torchOn ? <Flashlight className="h-4 w-4" /> : <FlashlightOff className="h-4 w-4" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => nativeCameraInputRef.current?.click()}
                    className="flex items-center gap-1 bg-slate-900/75 hover:bg-slate-800 text-white text-[11px] font-bold px-2.5 py-1.5 rounded-xl border border-white/20 backdrop-blur-xs cursor-pointer"
                    title="Gunakan aplikasi kamera bawaan HP (autofokus & HDR native)"
                  >
                    <Smartphone className="h-3.5 w-3.5 text-emerald-300" />
                    <span className="hidden xs:inline">Kamera HP</span>
                  </button>
                </div>
              </div>

              {/* Camera Error Overlay */}
              {cameraError && (
                <div className="absolute inset-0 bg-slate-900/95 p-6 flex flex-col items-center justify-center text-center gap-3">
                  <div className="p-3 bg-amber-500/15 border border-amber-400/30 rounded-2xl text-amber-400">
                    <AlertTriangle className="h-6 w-6" />
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-white max-w-md leading-relaxed">
                    {cameraError}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => nativeCameraInputRef.current?.click()}
                      className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold px-4 py-2.5 rounded-xl cursor-pointer"
                    >
                      <Smartphone className="h-4 w-4" />
                      <span>Buka Kamera HP Bawaan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold px-4 py-2.5 rounded-xl border border-white/20 cursor-pointer"
                    >
                      <ImagePlus className="h-4 w-4" />
                      <span>Pilih Foto Galeri</span>
                    </button>
                    <button
                      type="button"
                      onClick={startCamera}
                      className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold px-3.5 py-2.5 rounded-xl cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Coba Lagi</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Loading Overlay */}
              {!cameraReady && !cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-300 gap-2 pointer-events-none">
                  <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
                  <span className="text-xs font-bold">Menyiapkan kamera belakang...</span>
                </div>
              )}
            </div>

            {/* Camera Shutter Action Bar */}
            <div className="flex items-center justify-between gap-3 bg-slate-900 text-white px-4 py-3 rounded-2xl">
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold text-slate-300 hover:text-white px-2.5 py-1.5 rounded-xl hover:bg-white/10 cursor-pointer min-w-[64px]"
              >
                <ImagePlus className="h-5 w-5" />
                <span>Galeri</span>
              </button>

              {/* Main Shutter Button */}
              <button
                type="button"
                disabled={!cameraReady || isCapturingFrame}
                onClick={handleShutterCapture}
                className="relative h-16 w-16 rounded-full bg-white disabled:opacity-40 flex items-center justify-center ring-4 ring-emerald-500/50 active:scale-90 transition-transform cursor-pointer shadow-lg"
                title="Jepret halaman dokumen"
              >
                <span className="h-12 w-12 rounded-full border-2 border-slate-900 bg-white flex items-center justify-center">
                  {isCapturingFrame && <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />}
                </span>
              </button>

              <button
                type="button"
                disabled={capturedItems.length === 0}
                onClick={handleProceed}
                className="flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-white text-xs font-extrabold px-3.5 py-2.5 rounded-xl cursor-pointer transition-all min-w-[92px]"
              >
                <span>Lanjut ({capturedItems.length})</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : (
          /* Import / Drag-and-Drop / Paste Area */
          <div className="space-y-4">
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
              className={`border-2 border-dashed rounded-2xl p-6 sm:p-10 text-center transition-all flex flex-col items-center justify-center gap-3 ${
                isDragging
                  ? 'border-emerald-500 bg-emerald-50/80 scale-[1.01]'
                  : 'border-slate-300 bg-slate-50/70 hover:border-emerald-400 hover:bg-emerald-50/30'
              }`}
            >
              <div className="h-14 w-14 rounded-2xl bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center shadow-2xs">
                <Upload className="h-7 w-7" />
              </div>

              <div className="space-y-1 max-w-md">
                <h4 className="text-sm sm:text-base font-extrabold text-slate-800">
                  Tarik &amp; Lepas Foto Dokumen di Sini
                </h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Pilih banyak foto sekaligus dari galeri, jepret langsung dengan kamera belakang HP, atau tekan{' '}
                  <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 font-mono text-[10px] font-bold text-slate-700">
                    Ctrl+V
                  </kbd>{' '}
                  untuk menempel gambar dari clipboard.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setMode('camera')}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl shadow-sm cursor-pointer active:scale-95"
                >
                  <Camera className="h-4 w-4" />
                  <span>Buka Kamera (Multi-Halaman)</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-white hover:bg-slate-100 text-slate-800 text-xs font-extrabold px-4 py-2.5 rounded-xl border border-slate-300 shadow-2xs cursor-pointer active:scale-95"
                >
                  <ImagePlus className="h-4 w-4 text-emerald-600" />
                  <span>Pilih Foto Galeri / File</span>
                </button>
                <button
                  type="button"
                  onClick={() => nativeCameraInputRef.current?.click()}
                  className="sm:hidden w-full flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-xl cursor-pointer active:scale-95"
                >
                  <Smartphone className="h-4 w-4 text-emerald-300" />
                  <span>Foto via Kamera Bawaan HP</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-medium pt-1">
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span>Mendukung JPG, PNG, WebP · Auto-Crop &amp; Magic Color aktif otomatis</span>
              </div>
            </div>
          </div>
        )}

        {/* Antrean Halaman yang Baru Dijepret */}
        {capturedItems.length > 0 && (
          <div className="bg-emerald-50/60 border border-emerald-200 rounded-2xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-emerald-900">
                Antrean Hasil Jepret ({capturedItems.length} halaman)
              </span>
              <button
                type="button"
                onClick={handleProceed}
                className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-3.5 py-1.5 rounded-xl shadow-xs cursor-pointer active:scale-95"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Rapikan Sudut &amp; Filter</span>
              </button>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {capturedItems.map((item, idx) => (
                <div
                  key={item.id}
                  className="relative shrink-0 w-16 h-22 rounded-xl overflow-hidden border border-emerald-300 bg-white shadow-2xs"
                >
                  <img src={item.previewUrl} alt={`Halaman ${idx + 1}`} className="w-full h-full object-cover" />
                  <span className="absolute bottom-1 left-1 bg-slate-900/75 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-md">
                    #{idx + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveCaptured(item.id)}
                    className="absolute top-1 right-1 p-0.5 rounded-full bg-rose-600 text-white shadow cursor-pointer"
                    title="Hapus halaman ini"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
