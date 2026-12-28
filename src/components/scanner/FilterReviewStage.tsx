/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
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
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  ZoomIn,
  ZoomOut,
  Send,
} from 'lucide-react';
import {
  SCAN_FILTER_PRESETS,
  type PageRotation,
  type ScanFilterPreset,
  type WorkingScanPage,
} from '../../types/scanner';
import { formatBytesCompact } from '../../lib/scanner/scannerDb';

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
    <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
      <Loader2 className="h-4 w-4 animate-spin" />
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
  onApplyToAllPages,
  onOpenCropForPage,
  onAddMorePages,
  onReorderPage,
  onDeletePage,
  onOpenSaveExport,
  onBackToArchive,
}: FilterReviewStageProps) {
  const activePage = pages[activeIndex] || pages[0];
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [showAdjustments, setShowAdjustments] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [appliedAllFeedback, setAppliedAllFeedback] = useState(false);
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);

  useEffect(() => {
    const blob = activePage?.processedBlob || activePage?.originalBlob || null;
    if (!blob) {
      setPreviewUrl('');
      return;
    }
    const u = URL.createObjectURL(blob);
    setPreviewUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [activePage?.processedBlob, activePage?.originalBlob]);

  if (!activePage) return null;

  const isAnyProcessing = pages.some((p) => p.isProcessing);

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
    setTimeout(() => setAppliedAllFeedback(false), 1800);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden flex flex-col">
      {/* Top Studio Header */}
      <div className="px-4 py-3 sm:px-5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackToArchive}
            className="p-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 cursor-pointer shrink-0"
            title="Kembali ke daftar arsip"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-800 tracking-tight truncate">
              {isEditingExisting && existingTitle ? `Edit Arsip: ${existingTitle}` : 'Review & Filter Dokumen'}
            </h3>
            <p className="text-[11px] text-slate-500 font-medium truncate">
              Halaman {activeIndex + 1} dari {pages.length} ·{' '}
              {activePage.processedWidth > 0
                ? `${activePage.processedWidth}×${activePage.processedHeight}px`
                : 'Memproses...'}
              {activePage.processedBlob ? ` · ${formatBytesCompact(activePage.processedBlob.size)}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            disabled={isAnyProcessing}
            onClick={() => onOpenSaveExport('save')}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl cursor-pointer active:scale-95"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Simpan Arsip</span>
          </button>
          <button
            type="button"
            disabled={isAnyProcessing}
            onClick={() => onOpenSaveExport('whatsapp')}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold px-4 py-2 rounded-xl shadow-sm cursor-pointer active:scale-95"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Simpan &amp; Kirim WA</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace (Mobile Stacked / Desktop 2-Column) */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left: Preview Canvas + Page Filmstrip */}
        <div className="lg:col-span-8 flex flex-col border-b lg:border-b-0 lg:border-r border-slate-200">
          {/* Document Preview Stage */}
          <div
            className={`relative bg-slate-900/95 flex items-center justify-center p-3 sm:p-6 min-h-[340px] h-[48vh] sm:h-[58vh] ${
              zoomed ? 'overflow-auto' : 'overflow-hidden'
            }`}
          >
            {previewUrl ? (
              <img
                src={previewUrl}
                alt={`Pratinjau halaman ${activeIndex + 1}`}
                onClick={() => setZoomed((z) => !z)}
                className={`rounded shadow-2xl bg-white transition-all cursor-zoom-in ${
                  zoomed
                    ? 'max-w-none w-[160%] sm:w-[130%] cursor-zoom-out'
                    : 'max-w-full max-h-full object-contain'
                }`}
              />
            ) : (
              <div className="text-slate-400 flex flex-col items-center gap-2">
                <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
                <span className="text-xs font-bold">Merapikan halaman...</span>
              </div>
            )}

            {/* Processing Overlay Pill */}
            {activePage.isProcessing && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-slate-950/85 text-emerald-300 text-xs font-bold px-3.5 py-1.5 rounded-full border border-emerald-500/40 flex items-center gap-2 shadow-lg backdrop-blur-xs">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Menerapkan filter...</span>
              </div>
            )}

            {/* Quick Floating Preview Actions */}
            <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="p-2 rounded-xl bg-slate-950/75 hover:bg-slate-800 text-white border border-white/15 backdrop-blur-xs cursor-pointer"
                title={zoomed ? 'Perkecil tampilan' : 'Perbesar pratinjau'}
              >
                {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => onOpenCropForPage(activeIndex)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800 text-white text-xs font-bold border border-white/15 backdrop-blur-xs cursor-pointer"
                title="Atur ulang 4 sudut potong halaman ini"
              >
                <Crop className="h-3.5 w-3.5 text-emerald-300" />
                <span>Atur Sudut</span>
              </button>
              <button
                type="button"
                onClick={handleRotate}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800 text-white text-xs font-bold border border-white/15 backdrop-blur-xs cursor-pointer"
                title="Putar 90°"
              >
                <RotateCw className="h-3.5 w-3.5 text-emerald-300" />
                <span className="hidden xs:inline">Putar 90°</span>
              </button>
            </div>
          </div>

          {/* Multi-Page Filmstrip Bar (Tambah, Urutkan, Hapus Halaman) */}
          <div className="px-3.5 py-3 bg-slate-50 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 text-emerald-600" />
                <span>Daftar Halaman ({pages.length})</span>
              </span>

              <div className="flex items-center gap-1.5">
                {pages.length > 1 && (
                  <>
                    <button
                      type="button"
                      disabled={activeIndex === 0}
                      onClick={() => onReorderPage(activeIndex, activeIndex - 1)}
                      className="p-1.5 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-35 border border-slate-200 text-slate-600 cursor-pointer"
                      title="Geser halaman ini ke kiri"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={activeIndex >= pages.length - 1}
                      onClick={() => onReorderPage(activeIndex, activeIndex + 1)}
                      className="p-1.5 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-35 border border-slate-200 text-slate-600 cursor-pointer"
                      title="Geser halaman ini ke kanan"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
                {pages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Hapus halaman #${activeIndex + 1} dari dokumen ini?`)) {
                        onDeletePage(activeIndex);
                      }
                    }}
                    className="p-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-slate-500 hover:text-rose-600 cursor-pointer"
                    title="Hapus halaman aktif"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onAddMorePages}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-extrabold cursor-pointer active:scale-95"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Tambah Hal</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-1">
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
                    className={`relative shrink-0 w-16 h-22 rounded-xl overflow-hidden border-2 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-emerald-600 ring-2 ring-emerald-500/30 scale-[1.03]'
                        : 'border-slate-200 hover:border-slate-400 opacity-85 hover:opacity-100'
                    }`}
                  >
                    <PageThumb blob={p.thumbBlob || p.processedBlob || p.originalBlob} pageNum={idx + 1} />
                    <span
                      className={`absolute bottom-1 left-1 text-[9px] font-black px-1.5 py-0.5 rounded-md ${
                        isSelected ? 'bg-emerald-600 text-white' : 'bg-slate-900/75 text-white'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    {p.isProcessing && (
                      <span className="absolute inset-0 bg-slate-900/40 flex items-center justify-center">
                        <Loader2 className="h-4 w-4 text-white animate-spin" />
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Quick + Card at end of filmstrip */}
              <button
                type="button"
                onClick={onAddMorePages}
                className="shrink-0 w-16 h-22 rounded-xl border-2 border-dashed border-slate-300 hover:border-emerald-500 hover:bg-emerald-50/50 text-slate-400 hover:text-emerald-600 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer"
                title="Tambah halaman lagi"
              >
                <Plus className="h-5 w-5" />
                <span className="text-[9px] font-bold">Tambah</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right: Filter & Enhancement Studio Controls */}
        <div className="lg:col-span-4 p-4 sm:p-5 space-y-4 bg-white">
          {/* 5 Preset Filter */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                <span>Preset Filter Scan</span>
              </span>
              <span className="text-[10px] font-bold text-slate-400">Tanpa Watermark</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-2">
              {SCAN_FILTER_PRESETS.map((preset) => {
                const active = activePage.filter === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-slate-50/70 hover:bg-emerald-50/50 text-slate-700 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-extrabold">{preset.label}</span>
                      {preset.id === 'magic' && (
                        <span
                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                            active ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          Default
                        </span>
                      )}
                    </div>
                    <p
                      className={`text-[10px] mt-0.5 leading-snug hidden lg:block ${
                        active ? 'text-emerald-100' : 'text-slate-500'
                      }`}
                    >
                      {preset.shortDesc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Shadow Removal Toggle */}
          <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                <Sun className="h-3.5 w-3.5 text-amber-500" />
                <span>Hilangkan Bayangan</span>
              </p>
              <p className="text-[10px] text-slate-500 font-medium">
                Ratakan bayangan tangan &amp; lampu redup jadi kertas putih
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={activePage.shadowRemoval}
              onClick={() =>
                onUpdatePageStyle(activePage.id, { shadowRemoval: !activePage.shadowRemoval })
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                activePage.shadowRemoval ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                  activePage.shadowRemoval ? 'translate-x-5.5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Brightness & Contrast Sliders */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdjustments((v) => !v)}
              className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-extrabold text-slate-700 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600" />
                <span>Kecerahan &amp; Kontras</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                {activePage.brightness === 0 && activePage.contrast === 0
                  ? 'Normal'
                  : `B:${activePage.brightness > 0 ? '+' : ''}${activePage.brightness} · C:${activePage.contrast > 0 ? '+' : ''}${activePage.contrast}`}
              </span>
            </button>

            {showAdjustments && (
              <div className="p-3.5 space-y-3 bg-white border-t border-slate-100">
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
                    onChange={(e) =>
                      onUpdatePageStyle(activePage.id, { brightness: Number(e.target.value) })
                    }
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
                    onChange={(e) =>
                      onUpdatePageStyle(activePage.id, { contrast: Number(e.target.value) })
                    }
                    className="w-full accent-emerald-600 cursor-pointer"
                  />
                </div>
                {(activePage.brightness !== 0 || activePage.contrast !== 0) && (
                  <button
                    type="button"
                    onClick={() => onUpdatePageStyle(activePage.id, { brightness: 0, contrast: 0 })}
                    className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    Reset ke Normal
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Apply to All Pages */}
          {pages.length > 1 && (
            <button
              type="button"
              onClick={handleApplyAll}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold cursor-pointer active:scale-95 transition-all"
            >
              {appliedAllFeedback ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600" />
                  <span>Diterapkan ke {pages.length} Halaman!</span>
                </>
              ) : (
                <>
                  <Layers className="h-4 w-4 text-emerald-600" />
                  <span>Terapkan Filter ke Semua ({pages.length} Hal)</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
