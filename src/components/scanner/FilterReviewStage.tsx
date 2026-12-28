/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Crop,
  Layers,
  Loader2,
  Plus,
  RotateCw,
  Save,
  Send,
  SlidersHorizontal,
  Sun,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  SCAN_FILTER_PRESETS,
  type PageRotation,
  type ScanFilterPreset,
  type WorkingScanPage,
} from '../../types/scanner';
import { imageDataToThumbBlob, renderFastPreviewImageData } from '../../lib/scanner/cvClient';

interface FilterReviewStageProps {
  pages: WorkingScanPage[];
  activeIndex: number;
  isEditingExisting?: boolean;
  existingTitle?: string;
  onSelectIndex: (index: number) => void;
  onUpdatePageStyle: (
    pageId: string,
    patch: Partial<Pick<WorkingScanPage, 'filter' | 'rotation' | 'brightness' | 'contrast' | 'shadowRemoval'>>
  ) => void;
  onUpdatePageThumb: (pageId: string, thumbBlob: Blob, width: number, height: number) => void;
  onApplyToAllPages: (sourcePage: WorkingScanPage) => void;
  onOpenCropForPage: (index: number) => void;
  onAddMorePages: () => void;
  onReorderPage: (fromIdx: number, toIdx: number) => void;
  onDeletePage: (index: number) => void;
  onOpenSaveExport: (initialIntent: 'save' | 'whatsapp') => void;
  onBackToArchive: () => void;
}

function PageThumb({ blob, pageNum }: { blob: Blob | null; pageNum: number }) {
  const [url, setUrl] = useState<string>('');
  useEffect(() => {
    if (!blob) {
      setUrl('');
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  return url ? (
    <img src={url} alt={`Hal ${pageNum}`} className="w-full h-full object-cover" />
  ) : (
    <div className="w-full h-full flex items-center justify-center bg-slate-800 text-slate-400">
      <Loader2 className="h-3.5 w-3.5 animate-spin" />
    </div>
  );
}

export default function FilterReviewStage({
  pages,
  activeIndex,
  isEditingExisting = false,
  existingTitle,
  onSelectIndex,
  onUpdatePageStyle,
  onUpdatePageThumb,
  onApplyToAllPages,
  onOpenCropForPage,
  onAddMorePages,
  onReorderPage,
  onDeletePage,
  onOpenSaveExport,
  onBackToArchive,
}: FilterReviewStageProps) {
  const activePage = pages[activeIndex] || pages[0];
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderSeqRef = useRef(0);

  const [isRenderingPreview, setIsRenderingPreview] = useState(false);
  const [showAdjustments, setShowAdjustments] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [appliedAllFeedback, setAppliedAllFeedback] = useState(false);
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);

  const cornersKey = activePage
    ? activePage.corners.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';')
    : '';

  useEffect(() => {
    if (!activePage) return;
    const seq = ++renderSeqRef.current;
    let cancelled = false;

    const delay = activePage.brightness !== 0 || activePage.contrast !== 0 ? 55 : 0;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      setIsRenderingPreview(true);
      try {
        // Resolusi pratinjau Retina tajam (1440px di HP, 1600px di Desktop) — warp di-cache 1x di Worker
        // sehingga perpindahan filter tetap super cepat namun teks kecil tampil sejelas CamScanner!
        const previewMax = typeof window !== 'undefined' && window.innerWidth < 768 ? 1440 : 1600;
        const res = await renderFastPreviewImageData(activePage.id, activePage.originalBlob, {
          corners: activePage.corners,
          rotation: activePage.rotation,
          filter: activePage.filter,
          brightness: activePage.brightness,
          contrast: activePage.contrast,
          shadowRemoval: activePage.shadowRemoval,
          maxDimension: previewMax,
        });

        if (cancelled || seq !== renderSeqRef.current) return;

        const canvas = previewCanvasRef.current;
        if (canvas) {
          canvas.width = res.width;
          canvas.height = res.height;
          const ctx = canvas.getContext('2d');
          if (ctx) ctx.putImageData(res.imageData, 0, 0);
        }

        setIsRenderingPreview(false);

        // Update thumbnail di belakang layar setelah jeda 240ms agar klik filter berturut-turut tetap instan
        setTimeout(async () => {
          if (cancelled || seq !== renderSeqRef.current) return;
          const thumb = await imageDataToThumbBlob(res.imageData, 240).catch(() => null);
          if (!cancelled && seq === renderSeqRef.current && thumb) {
            onUpdatePageThumb(activePage.id, thumb, res.width, res.height);
          }
        }, 240);
      } catch {
        if (!cancelled && seq === renderSeqRef.current) {
          setIsRenderingPreview(false);
        }
      }
    }, delay);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    activePage?.id,
    activePage?.originalBlob,
    cornersKey,
    activePage?.rotation,
    activePage?.filter,
    activePage?.brightness,
    activePage?.contrast,
    activePage?.shadowRemoval,
  ]);

  if (!activePage) return null;

  const handleSelectPreset = (preset: ScanFilterPreset) => {
    const meta = SCAN_FILTER_PRESETS.find((f) => f.id === preset);
    onUpdatePageStyle(activePage.id, {
      filter: preset,
      shadowRemoval: meta ? meta.defaultShadowRemoval : activePage.shadowRemoval,
    });
  };

  const handleRotate = () => {
    const nextRot = (((activePage.rotation + 90) % 360) as PageRotation);
    onUpdatePageStyle(activePage.id, { rotation: nextRot });
  };

  const handleApplyAll = () => {
    onApplyToAllPages(activePage);
    setAppliedAllFeedback(true);
    setTimeout(() => setAppliedAllFeedback(false), 1600);
  };

  const handleConfirmDelete = () => {
    if (pages.length <= 1) return;
    if (window.confirm(`Hapus halaman #${activeIndex + 1}?`)) {
      onDeletePage(activeIndex);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 flex flex-col">
      {/* Top Studio Header */}
      <div className="px-3 sm:px-5 pt-[calc(0.6rem+env(safe-area-inset-top))] pb-2.5 bg-slate-900 border-b border-white/10 flex items-center justify-between gap-2 shrink-0 text-white">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToArchive}
            className="h-9 w-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0 active:scale-95"
            title="Kembali"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-extrabold text-white truncate">
              {isEditingExisting && existingTitle ? existingTitle : `Halaman ${activeIndex + 1} / ${pages.length}`}
            </h3>
            {isEditingExisting && pages.length > 1 && (
              <p className="text-[10px] text-slate-400 font-semibold">
                Hal {activeIndex + 1} dari {pages.length}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenSaveExport('save')}
            className="flex items-center gap-1.5 bg-white/12 hover:bg-white/20 text-white text-xs font-extrabold px-3 py-2 rounded-full cursor-pointer active:scale-95"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Simpan</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenSaveExport('whatsapp')}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold px-3.5 py-2 rounded-full shadow-sm cursor-pointer active:scale-95"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Kirim WA</span>
          </button>
        </div>
      </div>

      {/* Main Content Area (Mobile: Full preview + Bottom Dock | Desktop: Split Preview + Right Sidebar) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Document Preview Stage + Filmstrip */}
        <div className="flex-1 min-h-0 flex flex-col bg-slate-950">
          <div
            className={`relative flex-1 min-h-0 flex items-center justify-center p-3 sm:p-6 ${
              zoomed ? 'overflow-auto' : 'overflow-hidden'
            }`}
          >
            <canvas
              ref={previewCanvasRef}
              onClick={() => setZoomed((z) => !z)}
              className={`rounded-xs shadow-2xl bg-white ${
                zoomed
                  ? 'max-w-none w-[155%] sm:w-[125%] cursor-zoom-out'
                  : 'max-w-full max-h-full object-contain cursor-zoom-in'
              }`}
              style={!zoomed ? { width: 'auto', height: 'auto' } : undefined}
            />

            {isRenderingPreview && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-black/80 text-white text-[11px] font-bold px-3 py-1 rounded-full flex items-center gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
                <span>Memproses</span>
              </div>
            )}

            {/* Zoom Toggle Floating Pill */}
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              className="absolute bottom-3 right-3 h-9 w-9 rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/15 flex items-center justify-center cursor-pointer"
              title={zoomed ? 'Perkecil' : 'Perbesar'}
            >
              {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
            </button>
          </div>

          {/* Multi-Page Filmstrip (muncul rapi di bawah preview saat >1 hal atau di Desktop) */}
          <div
            className={`${
              pages.length > 1 ? 'flex' : 'hidden lg:flex'
            } items-center justify-between gap-2 px-3 py-2 bg-slate-900/80 border-t border-white/10 shrink-0`}
          >
            <div className="flex items-center gap-2 overflow-x-auto scrollbar-none flex-1 py-0.5">
              {pages.map((p, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <button
                    key={p.id}
                    type="button"
                    draggable={pages.length > 1}
                    onDragStart={() => setDragFromIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragFromIdx !== null && dragFromIdx !== idx) {
                        onReorderPage(dragFromIdx, idx);
                      }
                      setDragFromIdx(null);
                    }}
                    onClick={() => onSelectIndex(idx)}
                    className={`relative shrink-0 w-11 h-14 sm:w-12 sm:h-16 rounded-lg overflow-hidden border-2 cursor-pointer ${
                      isSelected
                        ? 'border-emerald-400 ring-2 ring-emerald-400/30'
                        : 'border-white/20 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <PageThumb blob={p.thumbBlob || p.processedBlob || p.originalBlob} pageNum={idx + 1} />
                    <span
                      className={`absolute bottom-0.5 left-0.5 text-[9px] font-black px-1 rounded ${
                        isSelected ? 'bg-emerald-600 text-white' : 'bg-black/75 text-white'
                      }`}
                    >
                      {idx + 1}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={onAddMorePages}
                className="shrink-0 w-11 h-14 sm:w-12 sm:h-16 rounded-lg border border-dashed border-white/30 hover:border-emerald-400 text-white/60 hover:text-emerald-300 flex items-center justify-center cursor-pointer"
                title="Tambah halaman"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            {pages.length > 1 && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={activeIndex === 0}
                  onClick={() => onReorderPage(activeIndex, activeIndex - 1)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 text-white cursor-pointer"
                  title="Geser kiri"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={activeIndex >= pages.length - 1}
                  onClick={() => onReorderPage(activeIndex, activeIndex + 1)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 text-white cursor-pointer"
                  title="Geser kanan"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* ── MOBILE BOTTOM CONTROL DOCK (< lg): 100% Thumb-Friendly ala CamScanner ── */}
        <div className="lg:hidden bg-slate-900 border-t border-white/10 text-white shrink-0 pb-[calc(0.6rem+env(safe-area-inset-bottom))]">
          {/* Collapsible Brightness & Contrast Drawer */}
          {showAdjustments && (
            <div className="px-4 py-2.5 bg-slate-950/90 border-b border-white/10 space-y-2">
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-bold text-slate-300 w-16 shrink-0">Cerahkan</span>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={activePage.brightness}
                  onChange={(e) => onUpdatePageStyle(activePage.id, { brightness: Number(e.target.value) })}
                  className="flex-1 accent-emerald-500"
                />
                <span className="text-[10px] font-mono text-slate-400 w-7 text-right">{activePage.brightness}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-bold text-slate-300 w-16 shrink-0">Kontras</span>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={activePage.contrast}
                  onChange={(e) => onUpdatePageStyle(activePage.id, { contrast: Number(e.target.value) })}
                  className="flex-1 accent-emerald-500"
                />
                <span className="text-[10px] font-mono text-slate-400 w-7 text-right">{activePage.contrast}</span>
              </div>
            </div>
          )}

          {/* Horizontal Filter Strip */}
          <div className="px-3 pt-2.5 pb-2 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            {SCAN_FILTER_PRESETS.map((preset) => {
              const active = activePage.filter === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-emerald-500 text-white shadow-sm'
                      : 'bg-white/10 text-slate-300 hover:bg-white/15'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            {pages.length > 1 && (
              <button
                type="button"
                onClick={handleApplyAll}
                className="px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 cursor-pointer flex items-center gap-1"
              >
                {appliedAllFeedback ? <Check className="h-3.5 w-3.5" /> : <Layers className="h-3.5 w-3.5" />}
                <span>{appliedAllFeedback ? 'Diterapkan' : 'Semua Hal'}</span>
              </button>
            )}
          </div>

          {/* Compact Action Icons Row */}
          <div className="px-2 pt-1 grid grid-cols-6 gap-1">
            <button
              type="button"
              onClick={() => onOpenCropForPage(activeIndex)}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-300 active:bg-white/10 cursor-pointer"
            >
              <Crop className="h-4 w-4 text-emerald-400" />
              <span>Sudut</span>
            </button>
            <button
              type="button"
              onClick={handleRotate}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-300 active:bg-white/10 cursor-pointer"
            >
              <RotateCw className="h-4 w-4 text-slate-200" />
              <span>Putar</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdatePageStyle(activePage.id, { shadowRemoval: !activePage.shadowRemoval })}
              className={`flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold active:bg-white/10 cursor-pointer ${
                activePage.shadowRemoval ? 'text-amber-300' : 'text-slate-400'
              }`}
            >
              <Sun className="h-4 w-4" />
              <span>Bayangan</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAdjustments((v) => !v)}
              className={`flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold active:bg-white/10 cursor-pointer ${
                showAdjustments || activePage.brightness !== 0 || activePage.contrast !== 0
                  ? 'text-emerald-300'
                  : 'text-slate-300'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>Atur</span>
            </button>
            <button
              type="button"
              onClick={onAddMorePages}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-300 active:bg-white/10 cursor-pointer"
            >
              <Plus className="h-4 w-4 text-emerald-400" />
              <span>Tambah</span>
            </button>
            <button
              type="button"
              disabled={pages.length <= 1}
              onClick={handleConfirmDelete}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-rose-300 disabled:opacity-30 active:bg-white/10 cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
              <span>Hapus</span>
            </button>
          </div>
        </div>

        {/* ── DESKTOP RIGHT INSPECTOR SIDEBAR (>= lg): Lega & Rapi ── */}
        <aside className="hidden lg:flex lg:w-[330px] shrink-0 bg-white border-l border-slate-200 flex-col justify-between overflow-y-auto p-5 gap-5">
          <div className="space-y-4">
            {/* Quick Geometry Buttons */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => onOpenCropForPage(activeIndex)}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                <Crop className="h-4 w-4 text-emerald-600" />
                <span>Sudut</span>
              </button>
              <button
                type="button"
                onClick={handleRotate}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                <RotateCw className="h-4 w-4 text-slate-600" />
                <span>Putar 90°</span>
              </button>
              <button
                type="button"
                disabled={pages.length <= 1}
                onClick={handleConfirmDelete}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-50 hover:bg-rose-50 disabled:opacity-35 border border-slate-200 hover:border-rose-200 text-slate-700 hover:text-rose-600 text-xs font-bold cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                <span>Hapus</span>
              </button>
            </div>

            {/* 5 Preset Filters */}
            <div className="space-y-2">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block">
                Filter
              </span>
              <div className="grid grid-cols-2 gap-2">
                {SCAN_FILTER_PRESETS.map((preset) => {
                  const active = activePage.filter === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset.id)}
                      className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition-colors cursor-pointer text-center ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                          : 'bg-slate-50 hover:bg-emerald-50/60 text-slate-700 border-slate-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Shadow Removal Toggle */}
            <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Sun className="h-4 w-4 text-amber-500" />
                <span>Hilangkan Bayangan</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={activePage.shadowRemoval}
                onClick={() => onUpdatePageStyle(activePage.id, { shadowRemoval: !activePage.shadowRemoval })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  activePage.shadowRemoval ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    activePage.shadowRemoval ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Brightness & Contrast Sliders */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Kecerahan &amp; Kontras</span>
                </span>
                {(activePage.brightness !== 0 || activePage.contrast !== 0) && (
                  <button
                    type="button"
                    onClick={() => onUpdatePageStyle(activePage.id, { brightness: 0, contrast: 0 })}
                    className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>Kecerahan</span>
                  <span className="font-mono">{activePage.brightness}</span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={activePage.brightness}
                  onChange={(e) => onUpdatePageStyle(activePage.id, { brightness: Number(e.target.value) })}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>Kontras</span>
                  <span className="font-mono">{activePage.contrast}</span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={activePage.contrast}
                  onChange={(e) => onUpdatePageStyle(activePage.id, { contrast: Number(e.target.value) })}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
              </div>
            </div>

            {pages.length > 1 && (
              <button
                type="button"
                onClick={handleApplyAll}
                className="w-full flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold cursor-pointer active:scale-95"
              >
                {appliedAllFeedback ? <Check className="h-4 w-4 text-emerald-600" /> : <Layers className="h-4 w-4 text-emerald-600" />}
                <span>{appliedAllFeedback ? 'Diterapkan ke Semua' : `Terapkan ke Semua (${pages.length} Hal)`}</span>
              </button>
            )}
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onAddMorePages}
              className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-extrabold cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Halaman</span>
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
