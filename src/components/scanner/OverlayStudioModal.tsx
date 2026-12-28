/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Eraser,
  ImagePlus,
  Loader2,
  PenTool,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type { ScannerSavedAsset } from '../../types/scanner';
import { prepareOverlayImageFromBlob, trimTransparentCanvas } from '../../lib/scanner/overlayUtils';

interface OverlayStudioModalProps {
  initialTab?: 'signature' | 'photo';
  savedAssets: ScannerSavedAsset[];
  onInsertOverlay: (payload: {
    kind: 'signature' | 'photo';
    dataUrl: string;
    aspectRatio: number;
    saveToLibrary?: boolean;
    label?: string;
  }) => void;
  onDeleteSavedAsset: (id: string) => void;
  onClose: () => void;
}

interface InkStroke {
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

const INK_COLORS = [
  { id: 'black', label: 'Hitam', hex: '#0f172a' },
  { id: 'blue', label: 'Biru Pulpen', hex: '#1d4ed8' },
  { id: 'red', label: 'Merah', hex: '#b91c1c' },
];

const PEN_WIDTHS = [
  { id: 'thin', label: 'Tipis', px: 2.2 },
  { id: 'medium', label: 'Sedang', px: 3.6 },
  { id: 'bold', label: 'Tebal', px: 5.4 },
];

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
  backgroundSize: '14px 14px',
  backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0',
  backgroundColor: '#f8fafc',
};

export default function OverlayStudioModal({
  initialTab = 'signature',
  savedAssets,
  onInsertOverlay,
  onDeleteSavedAsset,
  onClose,
}: OverlayStudioModalProps) {
  const [tab, setTab] = useState<'signature' | 'photo'>(initialTab);

  // ── Signature Drawing Pad State ──
  const padCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<InkStroke[]>([]);
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const [strokeCount, setStrokeCount] = useState(0);
  const [inkColor, setInkColor] = useState<string>(INK_COLORS[0].hex);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1].px);
  const [saveDrawnToLibrary, setSaveDrawnToLibrary] = useState(true);

  // ── Photo / Stamp Import State ──
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [rawPhotoBlob, setRawPhotoBlob] = useState<Blob | null>(null);
  const [rawPhotoName, setRawPhotoName] = useState('');
  const [removeWhiteBg, setRemoveWhiteBg] = useState(false);
  const [whiteThreshold, setWhiteThreshold] = useState(196);
  const [savePhotoToLibrary, setSavePhotoToLibrary] = useState(false);
  const [preparedPhoto, setPreparedPhoto] = useState<{
    dataUrl: string;
    aspectRatio: number;
  } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isPreparingPhoto, setIsPreparingPhoto] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const lastBlobRef = useRef<Blob | null>(null);

  const redrawSignaturePad = useCallback(() => {
    const canvas = padCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 520;
    const cssH = canvas.clientHeight || 220;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const drawOne = (stroke: InkStroke) => {
      if (stroke.points.length === 0) return;
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.width;

      if (stroke.points.length === 1) {
        const p = stroke.points[0];
        ctx.beginPath();
        ctx.arc(p.x * cssW, p.y * cssH, stroke.width * 0.55, 0, Math.PI * 2);
        ctx.fill();
        return;
      }

      ctx.beginPath();
      const first = stroke.points[0];
      ctx.moveTo(first.x * cssW, first.y * cssH);
      for (let i = 1; i < stroke.points.length - 1; i++) {
        const cur = stroke.points[i];
        const next = stroke.points[i + 1];
        const midX = ((cur.x + next.x) * 0.5) * cssW;
        const midY = ((cur.y + next.y) * 0.5) * cssH;
        ctx.quadraticCurveTo(cur.x * cssW, cur.y * cssH, midX, midY);
      }
      const last = stroke.points[stroke.points.length - 1];
      ctx.lineTo(last.x * cssW, last.y * cssH);
      ctx.stroke();
    };

    for (const s of strokesRef.current) drawOne(s);
    if (activeStrokeRef.current) drawOne(activeStrokeRef.current);
  }, []);

  useEffect(() => {
    if (tab !== 'signature') return;
    const raf = requestAnimationFrame(redrawSignaturePad);
    window.addEventListener('resize', redrawSignaturePad);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', redrawSignaturePad);
    };
  }, [tab, redrawSignaturePad]);

  const getPadNormPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handlePadPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPadNormPoint(e);
    activeStrokeRef.current = {
      color: inkColor,
      width: penWidth,
      points: [pt],
    };
    redrawSignaturePad();
  };

  const handlePadPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeStrokeRef.current;
    if (!active) return;
    e.preventDefault();
    const pt = getPadNormPoint(e);
    const prev = active.points[active.points.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.002) return;
    active.points.push(pt);
    redrawSignaturePad();
  };

  const finishStroke = () => {
    const active = activeStrokeRef.current;
    if (!active) return;
    strokesRef.current.push(active);
    activeStrokeRef.current = null;
    setStrokeCount(strokesRef.current.length);
    redrawSignaturePad();
  };

  const handleUndoStroke = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current.pop();
    setStrokeCount(strokesRef.current.length);
    redrawSignaturePad();
  };

  const handleClearPad = () => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    setStrokeCount(0);
    redrawSignaturePad();
  };

  const handleInsertDrawnSignature = () => {
    const canvas = padCanvasRef.current;
    if (activeStrokeRef.current) {
      strokesRef.current.push(activeStrokeRef.current);
      activeStrokeRef.current = null;
      setStrokeCount(strokesRef.current.length);
    }
    if (!canvas || strokesRef.current.length === 0) return;
    redrawSignaturePad();
    const trimmed = trimTransparentCanvas(canvas, 12);
    if (!trimmed) return;

    onInsertOverlay({
      kind: 'signature',
      dataUrl: trimmed.dataUrl,
      aspectRatio: trimmed.aspectRatio,
      saveToLibrary: saveDrawnToLibrary,
      label: 'Tanda Tangan',
    });
    onClose();
  };

  // ── Photo Processing Effect ──
  useEffect(() => {
    if (!rawPhotoBlob) {
      lastBlobRef.current = null;
      setPreparedPhoto(null);
      setPhotoError(null);
      setIsPreparingPhoto(false);
      return;
    }
    const isNewFile = lastBlobRef.current !== rawPhotoBlob;
    lastBlobRef.current = rawPhotoBlob;
    let cancelled = false;
    setPhotoError(null);
    setIsPreparingPhoto(true);

    const delayMs = isNewFile ? 0 : 75;
    const timer = setTimeout(async () => {
      try {
        const res = await prepareOverlayImageFromBlob(rawPhotoBlob, {
          removeWhiteBg,
          whiteThreshold,
          maxDimension: 960,
        });
        if (!cancelled) {
          setPreparedPhoto({ dataUrl: res.dataUrl, aspectRatio: res.aspectRatio });
          setPhotoError(null);
        }
      } catch (err: any) {
        if (!cancelled) {
          setPreparedPhoto(null);
          setPhotoError(err?.message || 'Gambar tidak dapat dibaca. Coba pilih format JPG atau PNG.');
        }
      } finally {
        if (!cancelled) setIsPreparingPhoto(false);
      }
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rawPhotoBlob, removeWhiteBg, whiteThreshold]);

  // Clipboard paste support in Photo tab
  useEffect(() => {
    if (tab !== 'photo') return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) {
            e.preventDefault();
            setRawPhotoBlob(f);
            setRawPhotoName(f.name || 'Gambar Tempel');
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [tab]);

  const handlePickFile = async (file: File | null | undefined, autoTransparent?: boolean) => {
    if (!file) return;
    setTab('photo');
    setPhotoError(null);
    setRawPhotoName(file.name.replace(/\.[^.]+$/, '') || 'Foto');
    if (autoTransparent !== undefined) {
      setRemoveWhiteBg(autoTransparent);
      setSavePhotoToLibrary(autoTransparent);
    }
    // Salin byte file ke Blob memori segera agar aman saat input file di-reset di Safari/Android WebView
    try {
      const buf = await file.arrayBuffer();
      const safeBlob = new Blob([buf], { type: file.type || 'image/jpeg' });
      setRawPhotoBlob(safeBlob);
    } catch {
      setRawPhotoBlob(file);
    }
  };

  const handleOpenStampPhotoShortcut = () => {
    setTab('photo');
    setRemoveWhiteBg(true);
    setSavePhotoToLibrary(true);
    // Panggil sinkron dalam user-gesture click agar iOS Safari tidak memblokir dialog galeri!
    photoInputRef.current?.click();
  };

  const handleInsertPhoto = () => {
    if (!preparedPhoto) return;
    onInsertOverlay({
      kind: removeWhiteBg ? 'signature' : 'photo',
      dataUrl: preparedPhoto.dataUrl,
      aspectRatio: preparedPhoto.aspectRatio,
      saveToLibrary: savePhotoToLibrary,
      label: rawPhotoName || (removeWhiteBg ? 'TTD / Stempel' : 'Foto'),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[65] bg-slate-950/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* File inputs HARUS berada di dalam container stopPropagation agar synthetic click tidak menutup modal! */}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            const picked = e.target.files?.[0];
            void handlePickFile(picked);
            e.target.value = '';
          }}
        />
        <input
          ref={cameraPhotoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            const picked = e.target.files?.[0];
            void handlePickFile(picked);
            e.target.value = '';
          }}
        />
        {/* Header + 2-Tab Switcher */}
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="inline-flex bg-slate-200/80 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setTab('signature')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                tab === 'signature' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenTool className="h-3.5 w-3.5" />
              <span>Tanda Tangan</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('photo')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                tab === 'photo' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>Foto / Stempel</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-slate-200 flex items-center justify-center text-slate-500 cursor-pointer"
            title="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {/* Saved Signatures / Stamps Library (1-Tap Stamp!) */}
          {savedAssets.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block">
                Koleksi Tersimpan (Ketuk untuk pasang)
              </span>
              <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1">
                {savedAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="relative shrink-0 w-24 h-14 rounded-xl border border-slate-200 hover:border-emerald-500 overflow-hidden group transition-colors"
                    style={CHECKERBOARD_STYLE}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onInsertOverlay({
                          kind: asset.kind,
                          dataUrl: asset.dataUrl,
                          aspectRatio: asset.aspectRatio,
                          saveToLibrary: false,
                        });
                        onClose();
                      }}
                      className="w-full h-full p-1.5 flex items-center justify-center cursor-pointer"
                      title={`Pasang ${asset.label}`}
                    >
                      <img
                        src={asset.dataUrl}
                        alt={asset.label}
                        className="max-w-full max-h-full object-contain pointer-events-none"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSavedAsset(asset.id);
                      }}
                      className="absolute top-0.5 right-0.5 h-5 w-5 rounded-full bg-rose-600/90 hover:bg-rose-600 text-white flex items-center justify-center opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                      title="Hapus dari koleksi"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'signature' ? (
            <div className="space-y-3">
              {/* Drawing Pad */}
              <div className="relative rounded-2xl border-2 border-slate-200 bg-white overflow-hidden shadow-inner">
                <canvas
                  ref={padCanvasRef}
                  onPointerDown={handlePadPointerDown}
                  onPointerMove={handlePadPointerMove}
                  onPointerUp={finishStroke}
                  onPointerCancel={finishStroke}
                  className="w-full h-48 sm:h-52 touch-none cursor-crosshair block"
                />
                {/* Subtle Signature Baseline */}
                <div className="pointer-events-none absolute left-6 right-6 bottom-7 border-b border-dashed border-slate-200" />
                {strokeCount === 0 && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="text-xs font-bold text-slate-300">Tanda tangan di sini</span>
                  </div>
                )}
              </div>

              {/* Ink Color, Pen Thickness & Undo/Clear */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {INK_COLORS.map((c) => {
                    const active = inkColor === c.hex;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setInkColor(c.hex)}
                        title={c.label}
                        className={`h-7 w-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                          active ? 'ring-2 ring-offset-2 ring-emerald-500 scale-105' : 'opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: c.hex }}
                      >
                        {active && <Check className="h-3.5 w-3.5 text-white" />}
                      </button>
                    );
                  })}

                  <div className="h-5 w-px bg-slate-200 mx-0.5" />

                  <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                    {PEN_WIDTHS.map((pw) => {
                      const active = penWidth === pw.px;
                      return (
                        <button
                          key={pw.id}
                          type="button"
                          onClick={() => setPenWidth(pw.px)}
                          className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                            active ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {pw.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={strokeCount === 0}
                    onClick={handleUndoStroke}
                    className="h-8 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    title="Undo goresan terakhir"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    <span>Undo</span>
                  </button>
                  <button
                    type="button"
                    disabled={strokeCount === 0}
                    onClick={handleClearPad}
                    className="h-8 px-2.5 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 text-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    title="Bersihkan"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Save to Library + Upload Photo Shortcut */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveDrawnToLibrary}
                    onChange={(e) => setSaveDrawnToLibrary(e.target.checked)}
                    className="h-4 w-4 rounded accent-emerald-600"
                  />
                  <span>Simpan ke koleksi</span>
                </label>

                <button
                  type="button"
                  onClick={handleOpenStampPhotoShortcut}
                  className="text-xs font-bold text-emerald-700 hover:text-emerald-800 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Scan foto TTD / stempel kertas</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              {!rawPhotoBlob ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    const f = Array.from<File>(e.dataTransfer.files || []).find((x) =>
                      x.type.startsWith('image/')
                    );
                    if (f) handlePickFile(f);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
                    isDraggingFile
                      ? 'border-emerald-500 bg-emerald-50/70'
                      : 'border-slate-300 bg-slate-50/70 hover:border-emerald-400'
                  }`}
                >
                  <Upload className="h-8 w-8 mx-auto text-emerald-600 mb-2" />
                  <p className="text-xs font-extrabold text-slate-800">
                    Pilih foto, materai, stempel, atau tanda tangan
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Bisa tarik file ke sini atau tempel (Ctrl+V)
                  </p>

                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl cursor-pointer active:scale-95"
                    >
                      <ImagePlus className="h-4 w-4" />
                      <span>Pilih Galeri / File</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraPhotoInputRef.current?.click()}
                      className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl cursor-pointer active:scale-95"
                    >
                      <Camera className="h-4 w-4" />
                      <span>Foto Kamera</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Live Checkerboard Preview */}
                  <div
                    className="relative h-48 sm:h-52 rounded-2xl border border-slate-200 overflow-hidden flex items-center justify-center p-3"
                    style={CHECKERBOARD_STYLE}
                  >
                    {preparedPhoto && (
                      <img
                        src={preparedPhoto.dataUrl}
                        alt="Pratinjau sisipan"
                        className="max-w-full max-h-full object-contain"
                      />
                    )}
                    {!isPreparingPhoto && photoError && (
                      <div className="px-4 text-center">
                        <p className="text-xs font-bold text-rose-600">{photoError}</p>
                        <button
                          type="button"
                          onClick={() => photoInputRef.current?.click()}
                          className="mt-2 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Pilih Gambar Lain
                        </button>
                      </div>
                    )}
                    {isPreparingPhoto && (
                      <div className="absolute inset-0 bg-white/55 flex items-center justify-center">
                        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setRawPhotoBlob(null);
                        setPreparedPhoto(null);
                        setPhotoError(null);
                      }}
                      className="absolute top-2 right-2 h-8 px-2.5 rounded-xl bg-white/95 hover:bg-rose-50 text-slate-700 hover:text-rose-600 border border-slate-200 text-[11px] font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Ganti</span>
                    </button>
                  </div>

                  {/* Remove White Background Toggle (Ideal for Stempel & Wet Signature Photos!) */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4 text-emerald-600" />
                        <span>Hapus Latar Putih (Transparan)</span>
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={removeWhiteBg}
                        onClick={() => setRemoveWhiteBg((v) => !v)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          removeWhiteBg ? 'bg-emerald-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                            removeWhiteBg ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    {removeWhiteBg && (
                      <div className="flex items-center gap-3 pt-0.5">
                        <span className="text-[11px] font-bold text-slate-600 shrink-0">Kepekaan</span>
                        <input
                          type="range"
                          min={140}
                          max={230}
                          step={4}
                          value={whiteThreshold}
                          onChange={(e) => setWhiteThreshold(Number(e.target.value))}
                          className="flex-1 accent-emerald-600 cursor-pointer"
                        />
                        <span className="text-[10px] font-mono text-slate-500 w-7 text-right">
                          {whiteThreshold}
                        </span>
                      </div>
                    )}
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={savePhotoToLibrary}
                      onChange={(e) => setSavePhotoToLibrary(e.target.checked)}
                      className="h-4 w-4 rounded accent-emerald-600"
                    />
                    <span>Simpan ke koleksi (stempel / logo)</span>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Action */}
        <div className="px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl bg-slate-200/80 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
          >
            Batal
          </button>
          {tab === 'signature' ? (
            <button
              type="button"
              disabled={strokeCount === 0}
              onClick={handleInsertDrawnSignature}
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer active:scale-95"
            >
              <Check className="h-4 w-4" />
              <span>Pasang TTD</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!preparedPhoto || isPreparingPhoto}
              onClick={handleInsertPhoto}
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer active:scale-95"
            >
              <Check className="h-4 w-4" />
              <span>Pasang ke Halaman</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
