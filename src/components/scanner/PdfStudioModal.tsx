/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckSquare,
  Download,
  FilePlus2,
  FileStack,
  FileText,
  GripVertical,
  Layers,
  LayoutGrid,
  Loader2,
  PenTool,
  RotateCw,
  Scissors,
  Send,
  Square,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  SOURCE_BADGE_COLORS,
  buildDefaultStudioFileName,
  buildLosslessPdfFromPages,
  loadFileIntoPdfStudio,
  parsePageRangeSelection,
  type PdfStudioPageItem,
  type PdfStudioSource,
  type StudioRotation,
} from '../../lib/scanner/pdfStudioEngine';
import {
  downloadBlobFile,
  shareFilesToWhatsApp,
  triggerDirectNativeShare,
} from '../../lib/scanner/pdfAndShare';
import { formatBytesCompact } from '../../lib/scanner/scannerDb';
import { isSupportedScannerInputFile } from '../../lib/scanner/pdfTools';

export type PdfStudioInitialMode = 'merge' | 'organize' | 'split';

interface PdfStudioModalProps {
  isOpen: boolean;
  initialMode: PdfStudioInitialMode;
  onClose: () => void;
  /** Opsional: kirim file PDF hasil susunan ke Studio Scan/TTD jika pengguna ingin langsung menempel TTD/stempel */
  onOpenInScannerReview?: (pdfBlob: Blob, fileName: string) => void;
}

interface UndoSnapshot {
  pages: PdfStudioPageItem[];
  label: string;
}

const MODE_META: Record<
  PdfStudioInitialMode,
  { title: string; subtitle: string; emptyHint: string }
> = {
  merge: {
    title: 'Gabung PDF (Merge)',
    subtitle: 'Gabungkan beberapa PDF atau foto menjadi 1 file rapi · teks asli tetap tajam & bisa diseleksi',
    emptyHint: 'Pilih 2 atau lebih file PDF (boleh campur foto JPG/PNG) untuk digabungkan',
  },
  organize: {
    title: 'Atur & Hapus Halaman PDF',
    subtitle: 'Hapus halaman tidak perlu, geser urutan, putar 90°, atau tambah file PDF lain',
    emptyHint: 'Pilih file PDF untuk melihat pratinjau halaman, menghapus, memutar, atau menyusun ulang',
  },
  split: {
    title: 'Pisah / Ekstrak Halaman PDF',
    subtitle: 'Centang halaman tertentu atau ketik rentang (mis. 1-3, 5) lalu unduh sebagai PDF baru',
    emptyHint: 'Pilih file PDF untuk memisahkan atau mengekstrak halaman tertentu',
  },
};

export default function PdfStudioModal({
  isOpen,
  initialMode,
  onClose,
  onOpenInScannerReview,
}: PdfStudioModalProps) {
  const [sources, setSources] = useState<PdfStudioSource[]>([]);
  const [pages, setPages] = useState<PdfStudioPageItem[]>([]);
  const [viewMode, setViewMode] = useState<'files' | 'pages'>('pages');
  const [selectedPageIds, setSelectedPageIds] = useState<Set<string>>(new Set());
  const [rangeInput, setRangeInput] = useState('');
  const [outputFileName, setOutputFileName] = useState('');
  const [fileNameEdited, setFileNameEdited] = useState(false);

  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [isDraggingFileDrop, setIsDraggingFileDrop] = useState(false);

  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pendingShareGesture, setPendingShareGesture] = useState<{
    files: File[];
    title: string;
    text: string;
  } | null>(null);
  const [desktopWaUrl, setDesktopWaUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const thumbUrlsRef = useRef<Set<string>>(new Set());
  const nextColorIdxRef = useRef<number>(0);

  const revokeAllThumbs = useCallback(() => {
    thumbUrlsRef.current.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    });
    thumbUrlsRef.current.clear();
  }, []);

  // Reset workspace saat modal dibuka/ditutup
  useEffect(() => {
    if (!isOpen) {
      revokeAllThumbs();
      setSources([]);
      setPages([]);
      setSelectedPageIds(new Set());
      setRangeInput('');
      setOutputFileName('');
      setFileNameEdited(false);
      setUndoStack([]);
      setBusyLabel(null);
      setFeedback(null);
      setPendingShareGesture(null);
      setDesktopWaUrl(null);
      nextColorIdxRef.current = 0;
      return;
    }
    setViewMode(initialMode === 'merge' ? 'files' : 'pages');
  }, [isOpen, initialMode, revokeAllThumbs]);

  useEffect(() => {
    return () => {
      revokeAllThumbs();
    };
  }, [revokeAllThumbs]);

  // Escape key close (saat tidak sedang memproses)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyLabel) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, busyLabel, onClose]);

  // Auto-update saran nama file jika pengguna belum mengedit manual
  useEffect(() => {
    if (!fileNameEdited && sources.length > 0) {
      setOutputFileName(buildDefaultStudioFileName(sources, initialMode));
    }
  }, [sources, initialMode, fileNameEdited]);

  const showFeedback = useCallback((type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
  }, []);

  const pushUndo = useCallback((currentPages: PdfStudioPageItem[], label: string) => {
    setUndoStack((prev) => [...prev.slice(-14), { pages: currentPages, label }]);
  }, []);

  const handleIngestFiles = useCallback(
    async (rawFiles: File[]) => {
      const validFiles = rawFiles.filter((f) => isSupportedScannerInputFile(f));
      if (validFiles.length === 0) {
        showFeedback('err', 'Pilih file berformat PDF atau gambar (JPG/PNG/WebP).');
        return;
      }

      setFeedback(null);
      setPendingShareGesture(null);
      setDesktopWaUrl(null);

      const addedSources: PdfStudioSource[] = [];
      const addedPages: PdfStudioPageItem[] = [];
      const errors: string[] = [];

      try {
        for (let i = 0; i < validFiles.length; i++) {
          const f = validFiles[i];
          const colorIdx = nextColorIdxRef.current++;
          try {
            const loaded = await loadFileIntoPdfStudio(f, colorIdx, (msg) => {
              const prefix = validFiles.length > 1 ? `[${i + 1}/${validFiles.length}] ` : '';
              setBusyLabel(`${prefix}${msg}`);
            });
            addedSources.push(loaded.source);
            loaded.pages.forEach((p) => {
              if (p.thumbUrl) thumbUrlsRef.current.add(p.thumbUrl);
            });
            addedPages.push(...loaded.pages);
          } catch (err: any) {
            errors.push(err?.message || `Gagal membuka ${f.name}`);
          }
        }

        if (addedSources.length > 0) {
          setSources((prev) => [...prev, ...addedSources]);
          setPages((prev) => {
            if (prev.length > 0) pushUndo(prev, `Tambah ${addedSources.length} file`);
            return [...prev, ...addedPages];
          });

          // Jika cuma 1 file di mode organize/split, langsung tampilkan Grid Halaman
          if (initialMode !== 'merge' || (sources.length + addedSources.length === 1 && addedPages.length > 1)) {
            setViewMode('pages');
          }
          showFeedback(
            errors.length > 0 ? 'err' : 'ok',
            errors.length > 0
              ? `Dimuat ${addedPages.length} halaman. Gagal: ${errors[0]}`
              : `Berhasil memuat ${addedSources.length} file (${addedPages.length} halaman).`
          );
        } else if (errors.length > 0) {
          showFeedback('err', errors[0]);
        }
      } finally {
        setBusyLabel(null);
      }
    },
    [initialMode, pushUndo, showFeedback, sources.length]
  );

  // Hitung jumlah halaman aktif per file sumber
  const activePagesCountBySource = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of pages) {
      map.set(p.sourceId, (map.get(p.sourceId) || 0) + 1);
    }
    return map;
  }, [pages]);

  const activeSources = useMemo(
    () => sources.filter((s) => (activePagesCountBySource.get(s.id) || 0) > 0),
    [sources, activePagesCountBySource]
  );

  const totalEstimatedInputBytes = useMemo(
    () => activeSources.reduce((sum, s) => sum + s.fileSizeBytes, 0),
    [activeSources]
  );

  // ── Aksi Urutan File (Mode Gabung Cepat) ───────────────────────────────────
  const handleMoveSource = (sourceIndex: number, dir: -1 | 1) => {
    const targetIdx = sourceIndex + dir;
    if (targetIdx < 0 || targetIdx >= activeSources.length) return;

    pushUndo(pages, 'Ubah urutan file');

    const nextOrderedIds = activeSources.map((s) => s.id);
    const [movedId] = nextOrderedIds.splice(sourceIndex, 1);
    nextOrderedIds.splice(targetIdx, 0, movedId);

    // Susun ulang array `sources` & susun ulang blok halaman sesuai urutan file baru
    const byId = new Map<string, PdfStudioSource>(sources.map((s) => [s.id, s]));
    const reorderedSources = nextOrderedIds
      .map((id) => byId.get(id))
      .filter((s): s is PdfStudioSource => Boolean(s));
    setSources(reorderedSources);

    const pagesBySource = new Map<string, PdfStudioPageItem[]>();
    for (const p of pages) {
      const list = pagesBySource.get(p.sourceId) || [];
      list.push(p);
      pagesBySource.set(p.sourceId, list);
    }
    const reorderedPages: PdfStudioPageItem[] = [];
    for (const id of nextOrderedIds) {
      const bucket = pagesBySource.get(id);
      if (bucket) reorderedPages.push(...bucket);
    }
    setPages(reorderedPages);
  };

  const handleRemoveSource = (sourceId: string, sourceName: string) => {
    pushUndo(pages, `Hapus file "${sourceName}"`);
    const removedPageIds = new Set(pages.filter((p) => p.sourceId === sourceId).map((p) => p.id));
    setPages((prev) => prev.filter((p) => p.sourceId !== sourceId));
    setSelectedPageIds((prev) => {
      const next = new Set(prev);
      removedPageIds.forEach((id) => next.delete(id));
      return next;
    });
    showFeedback('ok', `File "${sourceName}" dikeluarkan. Klik Undo jika ingin membatalkan.`);
  };

  // ── Aksi Per-Halaman (Grid Halaman) ────────────────────────────────────────
  const handleRotatePage = (pageId: string) => {
    pushUndo(pages, 'Putar halaman 90°');
    setPages((prev) =>
      prev.map((p) =>
        p.id === pageId
          ? { ...p, rotation: (((p.rotation + 90) % 360) as StudioRotation) }
          : p
      )
    );
  };

  const handleDeleteSinglePage = (pageId: string, displayNum: number) => {
    pushUndo(pages, `Hapus halaman ${displayNum}`);
    setPages((prev) => prev.filter((p) => p.id !== pageId));
    setSelectedPageIds((prev) => {
      const next = new Set(prev);
      next.delete(pageId);
      return next;
    });
    showFeedback('ok', `Halaman ${displayNum} dihapus. Klik Undo jika ingin mengembalikan.`);
  };

  const handleMovePage = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= pages.length) return;
    pushUndo(pages, `Pindah halaman ${fromIndex + 1} ke ${toIndex + 1}`);
    setPages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const handleToggleSelectPage = (pageId: string) => {
    setSelectedPageIds((prev) => {
      const next = new Set(prev);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
  };

  const handleApplyPageRange = () => {
    const indices = parsePageRangeSelection(rangeInput, pages.length);
    if (indices.length === 0) {
      showFeedback('err', `Rentang tidak valid. Contoh: 1-3, 5 (maksimal halaman ${pages.length}).`);
      return;
    }
    const nextSet = new Set<string>();
    indices.forEach((idx) => {
      if (pages[idx]) nextSet.add(pages[idx].id);
    });
    setSelectedPageIds(nextSet);
    showFeedback('ok', `${nextSet.size} halaman terpilih sesuai rentang.`);
  };

  const handleDeleteSelectedPages = () => {
    if (selectedPageIds.size === 0) return;
    const count = selectedPageIds.size;
    if (count >= pages.length) {
      showFeedback('err', 'Minimal sisakan 1 halaman di dokumen.');
      return;
    }
    pushUndo(pages, `Hapus ${count} halaman terpilih`);
    setPages((prev) => prev.filter((p) => !selectedPageIds.has(p.id)));
    setSelectedPageIds(new Set());
    showFeedback('ok', `${count} halaman terpilih dihapus. Klik Undo untuk membatalkan.`);
  };

  const handleRotateSelectedPages = () => {
    if (selectedPageIds.size === 0) return;
    pushUndo(pages, `Putar ${selectedPageIds.size} halaman terpilih`);
    setPages((prev) =>
      prev.map((p) =>
        selectedPageIds.has(p.id)
          ? { ...p, rotation: (((p.rotation + 90) % 360) as StudioRotation) }
          : p
      )
    );
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setPages(last.pages);
    setSelectedPageIds(new Set());
    showFeedback('ok', `Dibatalkan: ${last.label}`);
  };

  // ── Export Lossless PDF (Unduh / Ekstrak Terpilih / Kirim WA / Buka di Studio TTD) ──
  const normalizeFinalFileName = (raw: string, fallbackSuffix = ''): string => {
    let cleaned = (raw || 'Dokumen PDF.pdf')
      .replace(/[_<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) cleaned = 'Dokumen PDF';
    if (!/\.pdf$/i.test(cleaned)) cleaned += '.pdf';
    if (fallbackSuffix) {
      const cleanSuffix = fallbackSuffix.replace(/[_<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (cleanSuffix) {
        cleaned = cleaned.replace(/\.pdf$/i, ` ${cleanSuffix}.pdf`);
      }
    }
    return cleaned;
  };

  const handleExportPdf = async (action: 'download' | 'extract-selected' | 'whatsapp' | 'scanner-review') => {
    const targetPages =
      action === 'extract-selected'
        ? pages.filter((p) => selectedPageIds.has(p.id))
        : pages;

    if (targetPages.length === 0) {
      showFeedback(
        'err',
        action === 'extract-selected'
          ? 'Pilih minimal 1 halaman terlebih dahulu untuk diekstrak.'
          : 'Tambahkan minimal 1 file PDF atau foto terlebih dahulu.'
      );
      return;
    }

    setFeedback(null);
    setPendingShareGesture(null);
    setDesktopWaUrl(null);

    try {
      const fileName = normalizeFinalFileName(
        outputFileName || buildDefaultStudioFileName(activeSources, initialMode),
        action === 'extract-selected' ? `Terpilih ${targetPages.length} hal` : ''
      );

      const built = await buildLosslessPdfFromPages({
        sources,
        pages: targetPages,
        title: fileName.replace(/\.pdf$/i, ''),
        onProgress: (msg) => setBusyLabel(msg),
      });

      if (action === 'download' || action === 'extract-selected') {
        downloadBlobFile(built.blob, fileName);
        showFeedback(
          'ok',
          `PDF berhasil dibuat (${built.pageCount} hal · ${formatBytesCompact(built.sizeBytes)}): ${fileName}`
        );
        return;
      }

      if (action === 'scanner-review' && onOpenInScannerReview) {
        setBusyLabel(null);
        onOpenInScannerReview(built.blob, fileName);
        return;
      }

      if (action === 'whatsapp') {
        const pdfFile = new File([built.blob], fileName, { type: 'application/pdf' });
        const outcome = await shareFilesToWhatsApp({
          files: [pdfFile],
          title: fileName.replace(/\.pdf$/i, ''),
          captionText: `${fileName.replace(/\.pdf$/i, '')} (${built.pageCount} halaman)`,
          fallbackDownloadBlob: built.blob,
          fallbackFileName: fileName,
          forceNativeIfSupported: true,
        });

        if (outcome.status === 'shared') {
          showFeedback('ok', `Berhasil dibagikan (${built.pageCount} hal · ${formatBytesCompact(built.sizeBytes)}).`);
        } else if (outcome.status === 'needs-gesture') {
          setPendingShareGesture({
            files: outcome.files,
            title: outcome.title,
            text: outcome.text,
          });
        } else if (outcome.status === 'desktop-fallback') {
          setDesktopWaUrl(outcome.whatsappUrl);
          showFeedback(
            'ok',
            `PDF diunduh (${formatBytesCompact(built.sizeBytes)}). Lampirkan file di WhatsApp Web.`
          );
        }
      }
    } catch (err: any) {
      showFeedback('err', err?.message || 'Gagal menyusun file PDF.');
    } finally {
      setBusyLabel(null);
    }
  };

  if (!isOpen) return null;

  const meta = MODE_META[initialMode];
  const hasContent = pages.length > 0;
  const selectedCount = selectedPageIds.size;

  return (
    <div
      className="fixed inset-0 z-[75] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFileDrop(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFileDrop(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFileDrop(false);
        const dropped = Array.from(e.dataTransfer.files || []);
        if (dropped.length > 0) void handleIngestFiles(dropped);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf,image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          if (picked.length > 0) void handleIngestFiles(picked);
          e.target.value = '';
        }}
      />

      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-white w-full h-full sm:h-[92vh] sm:max-w-5xl sm:rounded-2xl shadow-2xl border flex flex-col overflow-hidden transition-colors ${
          isDraggingFileDrop ? 'border-emerald-500 ring-4 ring-emerald-500/20' : 'border-slate-200'
        }`}
      >
        {/* Header Bar */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-emerald-100 text-emerald-700 border border-emerald-200 shrink-0">
              {initialMode === 'merge' ? (
                <Layers className="h-4.5 w-4.5" />
              ) : initialMode === 'split' ? (
                <Scissors className="h-4.5 w-4.5" />
              ) : (
                <LayoutGrid className="h-4.5 w-4.5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-slate-800 text-sm sm:text-base leading-tight truncate">
                  {meta.title}
                </h3>
                {hasContent && (
                  <span className="text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0">
                    {activeSources.length} file · {pages.length} hal
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-medium truncate mt-0.5">
                {meta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {undoStack.length > 0 && (
              <button
                type="button"
                disabled={Boolean(busyLabel)}
                onClick={handleUndo}
                className="text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 px-2.5 py-1.5 rounded-xl border border-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-40"
                title={`Batalkan: ${undoStack[undoStack.length - 1]?.label || ''}`}
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Undo</span>
              </button>
            )}
            <button
              type="button"
              disabled={Boolean(busyLabel)}
              onClick={() => fileInputRef.current?.click()}
              className="text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-xl border border-emerald-700 flex items-center gap-1 cursor-pointer shadow-2xs disabled:opacity-40"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              <span>Tambah File</span>
            </button>
            <button
              type="button"
              disabled={Boolean(busyLabel)}
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-xl cursor-pointer disabled:opacity-40"
              title="Tutup"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Sub-Toolbar: Switch Urutan File <-> Grid Halaman + Rentang Pilih Halaman */}
        {hasContent && (
          <div className="px-4 py-2.5 sm:px-5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode('files')}
                className={`text-[11px] font-extrabold px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  viewMode === 'files'
                    ? 'bg-white text-slate-800 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <FileStack className="h-3.5 w-3.5" />
                <span>Urutan File ({activeSources.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('pages')}
                className={`text-[11px] font-extrabold px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  viewMode === 'pages'
                    ? 'bg-white text-slate-800 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Grid Halaman ({pages.length})</span>
              </button>
            </div>

            {viewMode === 'pages' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={rangeInput}
                    onChange={(e) => setRangeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyPageRange();
                      }
                    }}
                    placeholder="Pilih hal: 1-3, 5"
                    className="w-32 sm:w-36 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-800 focus:outline-none focus:bg-white focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={handleApplyPageRange}
                    className="text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1.5 rounded-lg border border-slate-200 cursor-pointer"
                  >
                    Pilih
                  </button>
                </div>

                {selectedCount > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleExportPdf('extract-selected')}
                      className="text-[11px] font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                    >
                      <Scissors className="h-3 w-3" />
                      <span>Ekstrak {selectedCount} Hal</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRotateSelectedPages}
                      className="text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-700 px-2 py-1.5 rounded-lg border border-slate-200 flex items-center gap-1 cursor-pointer"
                      title="Putar halaman terpilih 90°"
                    >
                      <RotateCw className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteSelectedPages}
                      className="text-[11px] font-extrabold bg-rose-50 hover:bg-rose-100 text-rose-700 px-2.5 py-1.5 rounded-lg border border-rose-200 flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Hapus ({selectedCount})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPageIds(new Set())}
                      className="text-[11px] font-bold text-slate-500 hover:text-slate-800 px-1.5 py-1 cursor-pointer"
                    >
                      Batal
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSelectedPageIds(new Set(pages.map((p) => p.id)))}
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-800 px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    Pilih Semua
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Workspace Area */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 bg-slate-50/70 relative">
          {busyLabel && (
            <div className="absolute inset-0 z-20 bg-white/80 backdrop-blur-[1px] flex items-center justify-center p-4">
              <div className="bg-white border border-slate-200 rounded-2xl shadow-lg px-5 py-4 flex items-center gap-3">
                <Loader2 className="h-5 w-5 text-emerald-600 animate-spin shrink-0" />
                <span className="text-xs font-extrabold text-slate-800">{busyLabel}</span>
              </div>
            </div>
          )}

          {!hasContent ? (
            /* Clean Dropzone Empty State */
            <div className="h-full flex items-center justify-center">
              <div
                onClick={() => fileInputRef.current?.click()}
                className="w-full max-w-lg border-2 border-dashed border-slate-300 hover:border-emerald-500 bg-white hover:bg-emerald-50/20 rounded-2xl p-8 sm:p-10 text-center cursor-pointer transition-all space-y-3"
              >
                <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                  <Upload className="h-7 w-7" />
                </div>
                <div className="space-y-1">
                  <h4 className="font-extrabold text-slate-800 text-sm sm:text-base">
                    Pilih File PDF atau Tarik ke Sini
                  </h4>
                  <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto">
                    {meta.emptyHint}
                  </p>
                </div>
                <div className="pt-1">
                  <span className="inline-flex items-center gap-1.5 bg-emerald-600 text-white text-xs font-extrabold px-5 py-2.5 rounded-xl shadow-xs">
                    <FilePlus2 className="h-4 w-4" />
                    <span>Pilih File PDF / Foto</span>
                  </span>
                </div>
                <p className="text-[10.5px] text-slate-400 font-medium">
                  100% diproses lokal di perangkat · teks vektor tetap tajam · tanpa watermark
                </p>
              </div>
            </div>
          ) : viewMode === 'files' ? (
            /* MODE URUTAN FILE (Ideal untuk Gabung 2–10 File PDF dengan cepat!) */
            <div className="max-w-3xl mx-auto space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold px-1">
                <span>Atur urutan file dari atas ke bawah (file teratas menjadi halaman pertama)</span>
                <button
                  type="button"
                  onClick={() => setViewMode('pages')}
                  className="text-emerald-700 font-extrabold hover:underline cursor-pointer"
                >
                  Edit per halaman →
                </button>
              </div>

              {activeSources.map((src, idx) => {
                const count = activePagesCountBySource.get(src.id) || 0;
                const badgeCls = SOURCE_BADGE_COLORS[src.colorIndex % SOURCE_BADGE_COLORS.length];
                const firstPage = pages.find((p) => p.sourceId === src.id);

                return (
                  <div
                    key={src.id}
                    className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3 shadow-2xs hover:border-slate-300 transition-all"
                  >
                    <span className="w-6 text-center text-xs font-black font-mono text-slate-400 shrink-0">
                      {idx + 1}
                    </span>

                    <div className="w-11 h-14 rounded-lg border border-slate-200 bg-slate-50 overflow-hidden shrink-0 flex items-center justify-center">
                      {firstPage?.thumbUrl ? (
                        <img
                          src={firstPage.thumbUrl}
                          alt={src.name}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <FileText className="h-5 w-5 text-slate-400" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <p className="text-xs sm:text-sm font-extrabold text-slate-800 truncate">
                        {src.name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${badgeCls}`}
                        >
                          {count} halaman
                          {count < src.pageCount ? ` (dari ${src.pageCount})` : ''}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500">
                          {formatBytesCompact(src.fileSizeBytes)}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-400 uppercase">
                          {src.kind === 'pdf' ? 'PDF Vektor' : 'Gambar'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveSource(idx, -1)}
                        className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 disabled:opacity-30 cursor-pointer"
                        title="Geser ke atas"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === activeSources.length - 1}
                        onClick={() => handleMoveSource(idx, 1)}
                        className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 disabled:opacity-30 cursor-pointer"
                        title="Geser ke bawah"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveSource(src.id, src.name)}
                        className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-600 hover:border-rose-200 cursor-pointer ml-1"
                        title="Keluarkan file ini"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-3 rounded-xl border-2 border-dashed border-slate-300 hover:border-emerald-500 bg-white hover:bg-emerald-50/30 text-slate-600 hover:text-emerald-700 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <FilePlus2 className="h-4 w-4" />
                <span>Tambah File PDF / Foto Lainnya</span>
              </button>
            </div>
          ) : (
            /* MODE GRID HALAMAN (Hapus, Putar, Geser Drag-and-Drop, Centang & Pisah Halaman!) */
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {pages.map((p, idx) => {
                const isSelected = selectedPageIds.has(p.id);
                const badgeCls = SOURCE_BADGE_COLORS[p.sourceColorIndex % SOURCE_BADGE_COLORS.length];
                const isDragOver = dragOverIndex === idx && dragIndex !== idx;

                return (
                  <div
                    key={p.id}
                    draggable
                    onDragStart={() => setDragIndex(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverIndex(idx);
                    }}
                    onDragLeave={() => {
                      if (dragOverIndex === idx) setDragOverIndex(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (dragIndex !== null && dragIndex !== idx) {
                        handleMovePage(dragIndex, idx);
                      }
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    className={`bg-white rounded-xl border p-2 flex flex-col gap-1.5 transition-all select-none ${
                      isSelected
                        ? 'border-indigo-500 ring-2 ring-indigo-500/25 shadow-sm'
                        : isDragOver
                          ? 'border-emerald-500 ring-2 ring-emerald-500/30 scale-[1.02]'
                          : 'border-slate-200 hover:border-slate-300 shadow-2xs'
                    }`}
                  >
                    {/* Baris Atas Kartu: Checkbox + Nomor Halaman + Hapus */}
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => handleToggleSelectPage(p.id)}
                        className="flex items-center gap-1 text-[10.5px] font-extrabold text-slate-700 cursor-pointer"
                        title="Centang untuk Ekstrak / Hapus Massal"
                      >
                        {isSelected ? (
                          <CheckSquare className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                        ) : (
                          <Square className="h-3.5 w-3.5 text-slate-300 hover:text-slate-500 shrink-0" />
                        )}
                        <span>Hal {idx + 1}</span>
                      </button>

                      <div className="flex items-center gap-0.5">
                        <span
                          className="hidden sm:inline-flex text-slate-300 cursor-grab active:cursor-grabbing p-0.5"
                          title="Seret untuk mengubah urutan halaman"
                        >
                          <GripVertical className="h-3 w-3" />
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteSinglePage(p.id, idx + 1)}
                          className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title={`Hapus halaman ${idx + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Thumbnail Halaman */}
                    <div
                      onClick={() => handleToggleSelectPage(p.id)}
                      className="aspect-[3/4] w-full bg-slate-100 rounded-lg border border-slate-200/80 overflow-hidden flex items-center justify-center p-1 cursor-pointer relative"
                    >
                      {p.thumbUrl ? (
                        <img
                          src={p.thumbUrl}
                          alt={`Halaman ${idx + 1}`}
                          style={{
                            transform: p.rotation ? `rotate(${p.rotation}deg)` : undefined,
                          }}
                          className="max-w-full max-h-full object-contain transition-transform duration-150 pointer-events-none"
                        />
                      ) : (
                        <FileText className="h-7 w-7 text-slate-300" />
                      )}

                      {p.rotation !== 0 && (
                        <span className="absolute bottom-1 right-1 bg-slate-900/75 text-white text-[9px] font-mono font-bold px-1.5 py-0.5 rounded">
                          {p.rotation}°
                        </span>
                      )}
                    </div>

                    {/* Nama File Sumber (warna berbeda per file saat Merge!) */}
                    <div
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded border truncate text-center ${badgeCls}`}
                      title={`${p.sourceName} (hal asal ${p.sourcePageIndex + 1})`}
                    >
                      {p.sourceName}
                    </div>

                    {/* Kontrol Cepat Bawah: Geser Kiri/Kanan + Putar 90° */}
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMovePage(idx, idx - 1)}
                        className="flex-1 py-1 rounded-md bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                        title="Geser ke kiri"
                      >
                        <ArrowLeft className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRotatePage(p.id)}
                        className="flex-1 py-1 rounded-md bg-slate-50 hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 border border-slate-200 flex items-center justify-center cursor-pointer"
                        title="Putar 90° searah jarum jam"
                      >
                        <RotateCw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={() => handleMovePage(idx, idx + 1)}
                        className="flex-1 py-1 rounded-md bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                        title="Geser ke kanan"
                      >
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {/* Kartu + Tambah File di akhir grid */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[210px] rounded-xl border-2 border-dashed border-slate-300 hover:border-emerald-500 bg-white hover:bg-emerald-50/30 flex flex-col items-center justify-center gap-2 p-3 text-slate-500 hover:text-emerald-700 cursor-pointer transition-colors"
              >
                <FilePlus2 className="h-6 w-6" />
                <span className="text-[11px] font-extrabold text-center leading-snug">
                  Tambah PDF / Foto
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Feedback Banner tepat di atas footer (selalu terlihat!) */}
        {(feedback || pendingShareGesture || desktopWaUrl) && (
          <div className="px-4 py-2 sm:px-5 border-t border-slate-200 bg-white shrink-0 space-y-1.5">
            {feedback && (
              <div
                className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 border ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {feedback.type === 'ok' && <Check className="h-3.5 w-3.5 shrink-0" />}
                  <span className="truncate">{feedback.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="text-current opacity-60 hover:opacity-100 cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {pendingShareGesture && (
              <button
                type="button"
                onClick={async () => {
                  const res = await triggerDirectNativeShare(pendingShareGesture);
                  if (res === 'shared') {
                    setPendingShareGesture(null);
                    showFeedback('ok', 'Berhasil dibagikan ke WhatsApp.');
                  }
                }}
                className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Ketuk Sekali Lagi untuk Kirim ke WhatsApp</span>
              </button>
            )}

            {desktopWaUrl && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px]">
                <span className="text-slate-600 font-semibold truncate">
                  File sudah terunduh — siap dilampirkan di chat:
                </span>
                <a
                  href={desktopWaUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-700 font-extrabold hover:underline shrink-0"
                >
                  Buka WhatsApp Web ↗
                </a>
              </div>
            )}
          </div>
        )}

        {/* Sticky Footer Output Actions */}
        {hasContent && (
          <div className="px-4 py-3 sm:px-5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
            <div className="flex-1 min-w-0 flex items-center gap-2">
              <FileText className="h-4 w-4 text-slate-400 shrink-0 hidden sm:block" />
              <input
                type="text"
                value={outputFileName}
                onChange={(e) => {
                  setOutputFileName(e.target.value);
                  setFileNameEdited(true);
                }}
                placeholder="Nama file hasil.pdf"
                className="w-full text-xs font-bold bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <span className="hidden md:inline text-[10.5px] font-mono text-slate-400 shrink-0">
                ~{formatBytesCompact(totalEstimatedInputBytes)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
              {onOpenInScannerReview && (
                <button
                  type="button"
                  disabled={Boolean(busyLabel)}
                  onClick={() => void handleExportPdf('scanner-review')}
                  className="text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 px-3 py-2 rounded-xl border border-slate-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                  title="Buka hasil PDF di Studio Scan untuk menempel tanda tangan / stempel"
                >
                  <PenTool className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="hidden sm:inline">TTD / Stempel</span>
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(busyLabel)}
                onClick={() => void handleExportPdf('whatsapp')}
                className="text-xs font-extrabold bg-teal-600 hover:bg-teal-700 text-white px-3 py-2 rounded-xl border border-teal-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-40 active:scale-95"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Kirim WA</span>
              </button>
              <button
                type="button"
                disabled={Boolean(busyLabel)}
                onClick={() => void handleExportPdf('download')}
                className="text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl border border-emerald-700 shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 active:scale-95"
              >
                <Download className="h-4 w-4" />
                <span>Unduh PDF ({pages.length} Hal)</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
