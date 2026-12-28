/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Calendar,
  Camera,
  CheckCircle2,
  CloudOff,
  Download,
  Edit3,
  FileText,
  HardDrive,
  ImagePlus,
  Loader2,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useUser } from '../../context/UserContext';
import { safeFormatDate, toWibDate } from '../../lib/dateUtils';
import {
  DEFAULT_INSET_CORNERS,
  SCANNER_CATEGORIES,
  getScannerCategoryMeta,
  type PageRotation,
  type QuadCorners,
  type ScanDocumentRecord,
  type ScannerArchiveRepository,
  type ScannerCategory,
  type ScannerStorageEstimate,
  type ScanPageRecord,
  type WorkingScanPage,
} from '../../types/scanner';
import {
  formatBytesCompact,
  generateScannerId,
  resolveScannerRepository,
} from '../../lib/scanner/scannerDb';
import {
  detectCornersFromBlob,
  disposeCvWorker,
  getBlobImageDimensions,
  normalizeInputImageBlob,
  processPageFromBlob,
} from '../../lib/scanner/cvClient';
import {
  exportArchiveBackupZip,
  getLastBackupTimestamp,
  importArchiveBackupZip,
} from '../../lib/scanner/archiveBackup';
import { buildCleanPdfBlob, downloadBlobFile } from '../../lib/scanner/pdfAndShare';
import CaptureSheet from './CaptureSheet';
import CornerCropEditor from './CornerCropEditor';
import FilterReviewStage from './FilterReviewStage';
import SaveExportModal, { type SaveExportMetadataInput } from './SaveExportModal';

interface DocumentScannerModuleProps {
  isActive: boolean;
  clientSuggestions?: string[];
}

type ScannerStage = 'archive' | 'capture' | 'crop' | 'review';

const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function formatMonthKeyLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${MONTH_NAMES_ID[m - 1]} ${y}`;
}

function CoverThumbnail({ blob, title }: { blob?: Blob; title: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!blob) {
      setUrl('');
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  if (!url) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
        <FileText className="h-7 w-7" />
      </div>
    );
  }
  return <img src={url} alt={title} className="w-full h-full object-cover" />;
}

export default function DocumentScannerModule({
  isActive,
  clientSuggestions = [],
}: DocumentScannerModuleProps) {
  const { activeUser, currentUser } = useUser();
  const scannerAuthor = currentUser?.full_name || activeUser || 'Tim AksaraSync';

  // Repository & Archive state
  const [repo, setRepo] = useState<ScannerArchiveRepository | null>(null);
  const [documents, setDocuments] = useState<ScanDocumentRecord[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(true);
  const [storageInfo, setStorageInfo] = useState<ScannerStorageEstimate | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => getLastBackupTimestamp());

  // Archive Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ScannerCategory | 'ALL'>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');

  // Active Flow Stage
  const [stage, setStage] = useState<ScannerStage>('archive');
  const [captureInitialMode, setCaptureInitialMode] = useState<'camera' | 'import'>('camera');
  const [captureReturnStage, setCaptureReturnStage] = useState<'archive' | 'review'>('archive');
  const [cropReturnStage, setCropReturnStage] = useState<'review'>('review');
  const [cropTargetIndex, setCropTargetIndex] = useState(0);

  // Active Working Document Session
  const [editingDoc, setEditingDoc] = useState<ScanDocumentRecord | null>(null);
  const [initialSavedPageIds, setInitialSavedPageIds] = useState<string[]>([]);
  const [initialSavedBlobIds, setInitialSavedBlobIds] = useState<string[]>([]);
  const [workingPages, setWorkingPages] = useState<WorkingScanPage[]>([]);
  const [activePageIndex, setActivePageIndex] = useState(0);

  // Global ingestion / action busy overlays
  const [ingestingLabel, setIngestingLabel] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isDraggingArchiveDrop, setIsDraggingArchiveDrop] = useState(false);

  // Save/Export Modal State
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveModalIntent, setSaveModalIntent] = useState<'save' | 'whatsapp'>('save');

  // Quick Export Modal for an existing archived document
  const [quickExportDoc, setQuickExportDoc] = useState<{
    doc: ScanDocumentRecord;
    pageBlobs: Blob[];
  } | null>(null);

  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const reprocessTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const workingPagesRef = useRef<WorkingScanPage[]>([]);
  workingPagesRef.current = workingPages;

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToastMsg({ type, text });
    setTimeout(() => {
      setToastMsg((cur) => (cur?.text === text ? null : cur));
    }, 3600);
  }, []);

  // Init Repository & Load Archive List
  const refreshArchive = useCallback(async (targetRepo?: ScannerArchiveRepository) => {
    const r = targetRepo || repo;
    if (!r) return;
    try {
      const [docs, est] = await Promise.all([r.listDocuments(), r.getStorageEstimate()]);
      setDocuments(docs);
      setStorageInfo(est);
    } catch (err: any) {
      showToast('err', err?.message || 'Gagal memuat arsip lokal.');
    } finally {
      setLoadingArchive(false);
    }
  }, [repo, showToast]);

  useEffect(() => {
    let mounted = true;
    resolveScannerRepository().then(async (r) => {
      if (!mounted) return;
      setRepo(r);
      r.requestPersistentStorage().catch(() => {});
      await refreshArchive(r);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Terminate worker saat modul benar-benar di-unmount
  useEffect(() => {
    return () => {
      reprocessTimersRef.current.forEach((t) => clearTimeout(t));
      reprocessTimersRef.current.clear();
      disposeCvWorker();
    };
  }, []);

  // ── Pemrosesan Halaman (Auto-Crop & Perspective + Filter via Web Worker) ───

  const renderSingleWorkingPage = useCallback(
    async (page: WorkingScanPage, maxDimension = 1800): Promise<WorkingScanPage> => {
      const res = await processPageFromBlob(page.originalBlob, {
        corners: page.corners,
        rotation: page.rotation,
        filter: page.filter,
        brightness: page.brightness,
        contrast: page.contrast,
        shadowRemoval: page.shadowRemoval,
        maxDimension,
        jpegQuality: 0.88,
      });
      return {
        ...page,
        processedBlob: res.processedBlob,
        processedWidth: res.width,
        processedHeight: res.height,
        thumbBlob: res.thumbBlob,
        isProcessing: false,
      };
    },
    []
  );

  const scheduleReprocessPage = useCallback(
    (pageId: string, delayMs = 80) => {
      const prevTimer = reprocessTimersRef.current.get(pageId);
      if (prevTimer) clearTimeout(prevTimer);

      const timer = setTimeout(async () => {
        reprocessTimersRef.current.delete(pageId);
        const target = workingPagesRef.current.find((p) => p.id === pageId);
        if (!target) return;

        setWorkingPages((prev) =>
          prev.map((p) => (p.id === pageId ? { ...p, isProcessing: true } : p))
        );

        try {
          const updated = await renderSingleWorkingPage(target, 1800);
          setWorkingPages((prev) =>
            prev.map((p) => (p.id === pageId ? { ...p, ...updated, isProcessing: false } : p))
          );
        } catch {
          setWorkingPages((prev) =>
            prev.map((p) => (p.id === pageId ? { ...p, isProcessing: false } : p))
          );
        }
      }, delayMs);

      reprocessTimersRef.current.set(pageId, timer);
    },
    [renderSingleWorkingPage]
  );

  // Proses file/foto baru masuk -> normalize -> auto-detect corners -> buka editor sudut
  const handleIngestNewBlobs = useCallback(
    async (blobs: Blob[], appendToCurrent: boolean) => {
      if (!blobs || blobs.length === 0) return;

      const startIndex = appendToCurrent ? workingPagesRef.current.length : 0;
      const builtPages: WorkingScanPage[] = [];

      try {
        for (let i = 0; i < blobs.length; i++) {
          setIngestingLabel(`Menyiapkan & deteksi sudut halaman ${i + 1} dari ${blobs.length}...`);
          const normalized = await normalizeInputImageBlob(blobs[i], 2480, 0.92);
          const detect = await detectCornersFromBlob(normalized.blob);

          const pageDraft: WorkingScanPage = {
            id: generateScannerId('pg'),
            originalBlobId: generateScannerId('blob'),
            originalBlob: normalized.blob,
            originalWidth: normalized.width,
            originalHeight: normalized.height,
            corners: detect.corners,
            autoDetectedCorners: detect.detected ? detect.corners : DEFAULT_INSET_CORNERS,
            autoDetected: detect.detected,
            autoDetectedConfidence: detect.confidence,
            rotation: 0,
            filter: 'magic', // Default: Magic Color
            brightness: 0,
            contrast: 0,
            shadowRemoval: true,
            processedBlob: null,
            processedWidth: 0,
            processedHeight: 0,
            thumbBlob: null,
            isProcessing: false,
            createdAt: new Date().toISOString(),
          };
          builtPages.push(pageDraft);
        }

        if (appendToCurrent) {
          setWorkingPages((prev) => [...prev, ...builtPages]);
        } else {
          setEditingDoc(null);
          setInitialSavedPageIds([]);
          setInitialSavedBlobIds([]);
          setWorkingPages(builtPages);
        }

        setActivePageIndex(startIndex);
        setCropTargetIndex(startIndex);
        setCropReturnStage('review');
        setStage('crop');
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal membaca gambar yang dipilih.');
      } finally {
        setIngestingLabel(null);
      }
    },
    [showToast]
  );

  // Setelah selesai merapikan sudut, render halaman yang belum diproses secara sekuensial (hemat RAM HP)
  const handleFinishCropStage = useCallback(async () => {
    setStage(cropReturnStage);
    const currentList = [...workingPagesRef.current];
    const indicesToRender = currentList
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => !p.processedBlob || p.isProcessing);

    if (indicesToRender.length === 0) return;

    setWorkingPages((prev) =>
      prev.map((p, idx) =>
        indicesToRender.some((x) => x.idx === idx) ? { ...p, isProcessing: true } : p
      )
    );

    for (const { p } of indicesToRender) {
      const latest = workingPagesRef.current.find((wp) => wp.id === p.id) || p;
      try {
        const rendered = await renderSingleWorkingPage(latest, 1800);
        setWorkingPages((prev) =>
          prev.map((wp) => (wp.id === p.id ? { ...wp, ...rendered, isProcessing: false } : wp))
        );
      } catch {
        setWorkingPages((prev) =>
          prev.map((wp) => (wp.id === p.id ? { ...wp, isProcessing: false } : wp))
        );
      }
    }
  }, [cropReturnStage, renderSingleWorkingPage]);

  const handleUpdatePageCorners = useCallback(
    (pageId: string, corners: QuadCorners, rotation?: PageRotation) => {
      setWorkingPages((prev) =>
        prev.map((p) =>
          p.id === pageId
            ? {
                ...p,
                corners,
                rotation: rotation !== undefined ? rotation : p.rotation,
                processedBlob: null, // tandai perlu re-warp
              }
            : p
        )
      );
    },
    []
  );

  const handleUpdatePageStyle = useCallback(
    (
      pageId: string,
      patch: Partial<Pick<WorkingScanPage, 'filter' | 'rotation' | 'brightness' | 'contrast' | 'shadowRemoval'>>
    ) => {
      setWorkingPages((prev) =>
        prev.map((p) => (p.id === pageId ? { ...p, ...patch } : p))
      );
      const isSliderChange = patch.brightness !== undefined || patch.contrast !== undefined;
      scheduleReprocessPage(pageId, isSliderChange ? 140 : 20);
    },
    [scheduleReprocessPage]
  );

  const handleApplyToAllPages = useCallback(
    async (sourcePage: WorkingScanPage) => {
      const patch = {
        filter: sourcePage.filter,
        brightness: sourcePage.brightness,
        contrast: sourcePage.contrast,
        shadowRemoval: sourcePage.shadowRemoval,
      };
      setWorkingPages((prev) =>
        prev.map((p) =>
          p.id === sourcePage.id ? p : { ...p, ...patch, isProcessing: true }
        )
      );

      const others = workingPagesRef.current.filter((p) => p.id !== sourcePage.id);
      for (const other of others) {
        const target = { ...other, ...patch };
        try {
          const rendered = await renderSingleWorkingPage(target, 1800);
          setWorkingPages((prev) =>
            prev.map((p) => (p.id === other.id ? { ...p, ...rendered, isProcessing: false } : p))
          );
        } catch {
          setWorkingPages((prev) =>
            prev.map((p) => (p.id === other.id ? { ...p, isProcessing: false } : p))
          );
        }
      }
      showToast('ok', `Pengaturan filter diterapkan ke semua ${workingPagesRef.current.length} halaman.`);
    },
    [renderSingleWorkingPage, showToast]
  );

  const handleReorderPage = useCallback((fromIdx: number, toIdx: number) => {
    setWorkingPages((prev) => {
      if (fromIdx < 0 || toIdx < 0 || fromIdx >= prev.length || toIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
    setActivePageIndex(toIdx);
  }, []);

  const handleDeletePage = useCallback((idx: number) => {
    setWorkingPages((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, i) => i !== idx);
      setActivePageIndex((cur) => Math.max(0, Math.min(next.length - 1, cur >= idx ? cur - 1 : cur)));
      return next;
    });
  }, []);

  // Simpan dokumen & semua halaman secara non-destruktif ke IndexedDB
  const handleSaveWorkingArchive = useCallback(
    async (meta: SaveExportMetadataInput) => {
      if (!repo) throw new Error('Penyimpanan lokal belum siap.');
      const currentPages = [...workingPagesRef.current];
      if (currentPages.length === 0) throw new Error('Belum ada halaman untuk disimpan.');

      // Pastikan seluruh halaman sudah ter-render
      const finalizedPages: WorkingScanPage[] = [];
      for (const p of currentPages) {
        if (!p.processedBlob || !p.thumbBlob) {
          finalizedPages.push(await renderSingleWorkingPage(p, 2000));
        } else {
          finalizedPages.push(p);
        }
      }
      setWorkingPages(finalizedPages);

      const nowIso = new Date().toISOString();
      const docId = editingDoc?.id || generateScannerId('doc');

      const pageRecords: ScanPageRecord[] = finalizedPages.map((p) => ({
        id: p.id,
        documentId: docId,
        originalBlobId: p.originalBlobId,
        corners: p.corners,
        autoDetectedCorners: p.autoDetectedCorners,
        autoDetectedConfidence: p.autoDetectedConfidence,
        rotation: p.rotation,
        filter: p.filter,
        brightness: p.brightness,
        contrast: p.contrast,
        shadowRemoval: p.shadowRemoval,
        width: p.processedWidth || p.originalWidth,
        height: p.processedHeight || p.originalHeight,
        thumbBlob: p.thumbBlob || p.processedBlob!,
        processedBlob: p.processedBlob!,
        createdAt: p.createdAt || nowIso,
        updatedAt: nowIso,
      }));

      const keptPageIds = new Set(pageRecords.map((p) => p.id));
      const keptBlobIds = new Set(pageRecords.map((p) => p.originalBlobId));
      const removedPageIds = initialSavedPageIds.filter((id) => !keptPageIds.has(id));
      const removedBlobIds = initialSavedBlobIds.filter((id) => !keptBlobIds.has(id));

      const existingBlobSet = new Set(initialSavedBlobIds);
      const newOriginalBlobs = finalizedPages
        .filter((p) => !existingBlobSet.has(p.originalBlobId))
        .map((p) => ({ id: p.originalBlobId, blob: p.originalBlob }));

      const estimatedSizeBytes = finalizedPages.reduce(
        (sum, p) => sum + (p.processedBlob?.size || 0) + (p.originalBlob?.size || 0),
        0
      );

      const docRecord: ScanDocumentRecord = {
        id: docId,
        title: meta.title,
        generatedFileName: meta.generatedFileName,
        category: meta.category,
        partyName: meta.partyName,
        documentDate: meta.documentDate,
        tags: meta.tags,
        notes: meta.notes,
        pageIds: pageRecords.map((p) => p.id),
        pageCount: pageRecords.length,
        coverThumbBlob: pageRecords[0]?.thumbBlob,
        exportSettings: meta.exportSettings,
        estimatedSizeBytes,
        createdBy: editingDoc?.createdBy || scannerAuthor,
        createdAt: editingDoc?.createdAt || nowIso,
        updatedAt: nowIso,
        sync: editingDoc?.sync || { status: 'local' },
        linkedScheduleId: editingDoc?.linkedScheduleId ?? null,
        linkedClientName: editingDoc?.linkedClientName ?? (meta.partyName || null),
      };

      await repo.saveDocument({
        document: docRecord,
        pages: pageRecords,
        newOriginalBlobs,
        removedPageIds,
        removedBlobIds,
      });

      setEditingDoc(docRecord);
      setInitialSavedPageIds(pageRecords.map((p) => p.id));
      setInitialSavedBlobIds(pageRecords.map((p) => p.originalBlobId));
      await refreshArchive();
      showToast('ok', `Arsip "${docRecord.title}" tersimpan di perangkat.`);
    },
    [
      repo,
      editingDoc,
      initialSavedPageIds,
      initialSavedBlobIds,
      scannerAuthor,
      renderSingleWorkingPage,
      refreshArchive,
      showToast,
    ]
  );

  // Buka kembali arsip tersimpan untuk Edit Ulang (non-destruktif)
  const handleReopenArchiveForEdit = useCallback(
    async (docId: string) => {
      if (!repo) return;
      setIngestingLabel('Membuka arsip untuk diedit ulang...');
      try {
        const full = await repo.getDocumentWithPages(docId);
        if (!full || full.pages.length === 0) {
          showToast('err', 'Data halaman arsip tidak ditemukan.');
          return;
        }

        const loaded: WorkingScanPage[] = [];
        for (const item of full.pages) {
          const rec = item.record;
          const dims = await getBlobImageDimensions(item.originalBlob).catch(() => ({
            width: rec.width,
            height: rec.height,
          }));
          loaded.push({
            id: rec.id,
            originalBlobId: rec.originalBlobId,
            originalBlob: item.originalBlob,
            originalWidth: dims.width,
            originalHeight: dims.height,
            corners: rec.corners,
            autoDetectedCorners: rec.autoDetectedCorners || rec.corners,
            autoDetected: Boolean(rec.autoDetectedCorners),
            autoDetectedConfidence: rec.autoDetectedConfidence || 0.7,
            rotation: rec.rotation,
            filter: rec.filter,
            brightness: rec.brightness,
            contrast: rec.contrast,
            shadowRemoval: rec.shadowRemoval,
            processedBlob: rec.processedBlob,
            processedWidth: rec.width,
            processedHeight: rec.height,
            thumbBlob: rec.thumbBlob,
            isProcessing: false,
            createdAt: rec.createdAt,
          });
        }

        setEditingDoc(full.document);
        setInitialSavedPageIds(loaded.map((p) => p.id));
        setInitialSavedBlobIds(loaded.map((p) => p.originalBlobId));
        setWorkingPages(loaded);
        setActivePageIndex(0);
        setStage('review');
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal membuka arsip.');
      } finally {
        setIngestingLabel(null);
      }
    },
    [repo, showToast]
  );

  // Buka modal cepat Ekspor/Kirim WA untuk arsip tersimpan
  const handleOpenQuickExport = useCallback(
    async (docId: string) => {
      if (!repo) return;
      setIngestingLabel('Menyiapkan halaman dokumen...');
      try {
        const full = await repo.getDocumentWithPages(docId);
        if (!full || full.pages.length === 0) {
          showToast('err', 'Halaman dokumen tidak ditemukan.');
          return;
        }
        setQuickExportDoc({
          doc: full.document,
          pageBlobs: full.pages.map((p) => p.record.processedBlob),
        });
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal menyiapkan dokumen.');
      } finally {
        setIngestingLabel(null);
      }
    },
    [repo, showToast]
  );

  // Unduh PDF 1-klik langsung dari kartu arsip
  const handleInstantDownloadPdf = useCallback(
    async (docId: string) => {
      if (!repo) return;
      setIngestingLabel('Merakit PDF bersih tanpa watermark...');
      try {
        const full = await repo.getDocumentWithPages(docId);
        if (!full || full.pages.length === 0) return;
        const { blob, sizeBytes } = await buildCleanPdfBlob({
          pageBlobs: full.pages.map((p) => p.record.processedBlob),
          settings: full.document.exportSettings,
          title: full.document.title,
          author: full.document.createdBy || scannerAuthor,
        });
        downloadBlobFile(blob, full.document.generatedFileName);
        showToast('ok', `PDF diunduh (${formatBytesCompact(sizeBytes)}).`);
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal membuat PDF.');
      } finally {
        setIngestingLabel(null);
      }
    },
    [repo, scannerAuthor, showToast]
  );

  const handleDeleteArchive = useCallback(
    async (doc: ScanDocumentRecord) => {
      if (!repo) return;
      if (!window.confirm(`Hapus permanen arsip "${doc.title}" (${doc.pageCount} halaman) dari perangkat ini?`)) {
        return;
      }
      try {
        await repo.deleteDocument(doc.id);
        await refreshArchive();
        showToast('ok', `Arsip "${doc.title}" telah dihapus.`);
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal menghapus arsip.');
      }
    },
    [repo, refreshArchive, showToast]
  );

  // Backup & Restore Lokal (.zip)
  const handleBackupAllZip = async () => {
    if (!repo) return;
    setIngestingLabel('Menyiapkan file backup arsip lokal (.zip)...');
    try {
      const res = await exportArchiveBackupZip(repo, undefined, (_pct, label) => {
        setIngestingLabel(label);
      });
      setLastBackupAt(getLastBackupTimestamp());
      showToast(
        'ok',
        `Backup ${res.documentCount} dokumen selesai diunduh (${formatBytesCompact(res.sizeBytes)}).`
      );
    } catch (err: any) {
      showToast('err', err?.message || 'Backup lokal gagal.');
    } finally {
      setIngestingLabel(null);
    }
  };

  const handleRestoreZipFile = async (file: File) => {
    if (!repo) return;
    setIngestingLabel('Memulihkan arsip dari file backup...');
    try {
      const res = await importArchiveBackupZip(
        repo,
        file,
        { overwriteExisting: false },
        (_pct, label) => setIngestingLabel(label)
      );
      await refreshArchive();
      showToast(
        'ok',
        `Pemulihan selesai: ${res.imported} dokumen dipulihkan${res.skipped > 0 ? `, ${res.skipped} sudah ada dilewati` : ''}.`
      );
    } catch (err: any) {
      showToast('err', err?.message || 'Gagal memulihkan file backup.');
    } finally {
      setIngestingLabel(null);
    }
  };

  // Filter & Pencarian Arsip
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    documents.forEach((d) => {
      if (d.documentDate && /^\d{4}-\d{2}/.test(d.documentDate)) {
        set.add(d.documentDate.slice(0, 7));
      }
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      if (selectedCategory !== 'ALL' && doc.category !== selectedCategory) return false;
      if (selectedMonth !== 'ALL' && !doc.documentDate?.startsWith(selectedMonth)) return false;
      if (!q) return true;
      const hay = [
        doc.title,
        doc.generatedFileName,
        doc.partyName,
        doc.category,
        doc.notes,
        doc.createdBy,
        ...(doc.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [documents, searchQuery, selectedCategory, selectedMonth]);

  // Cek apakah sudah >7 hari sejak backup terakhir
  const needsBackupReminder = useMemo(() => {
    if (documents.length === 0) return false;
    if (!lastBackupAt) return true;
    const diffDays = (Date.now() - new Date(lastBackupAt).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays >= 7;
  }, [documents.length, lastBackupAt]);

  const activeWorkingBlobs = useMemo(
    () => workingPages.map((p) => p.processedBlob || p.originalBlob),
    [workingPages]
  );

  // ── RENDER ─────────────────────────────────────────────────────────────────

  return (
    <div
      className="space-y-4 sm:space-y-5"
      onDragOver={(e) => {
        if (stage === 'archive') {
          e.preventDefault();
          setIsDraggingArchiveDrop(true);
        }
      }}
      onDragLeave={() => setIsDraggingArchiveDrop(false)}
      onDrop={(e) => {
        if (stage !== 'archive') return;
        e.preventDefault();
        setIsDraggingArchiveDrop(false);
        const files = Array.from<File>(e.dataTransfer.files || []).filter((f) => f.type.startsWith('image/'));
        if (files.length > 0) {
          handleIngestNewBlobs(files, false);
        }
      }}
    >
      {/* Hidden Backup Restore File Input */}
      <input
        ref={backupFileInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleRestoreZipFile(f);
          e.target.value = '';
        }}
      />

      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={`fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl shadow-xl border text-xs font-extrabold flex items-center gap-2 max-w-[92vw] ${
            toastMsg.type === 'ok'
              ? 'bg-emerald-700 text-white border-emerald-500'
              : 'bg-rose-700 text-white border-rose-500'
          }`}
        >
          {toastMsg.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span className="truncate">{toastMsg.text}</span>
        </div>
      )}

      {/* Global Processing Modal Overlay */}
      {ingestingLabel && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl px-6 py-5 flex flex-col items-center gap-3 max-w-sm w-full text-center">
            <Loader2 className="h-8 w-8 text-emerald-600 animate-spin" />
            <p className="text-xs sm:text-sm font-extrabold text-slate-800">{ingestingLabel}</p>
            <p className="text-[11px] text-slate-500 font-medium">
              Diproses lokal di perangkat Anda (tanpa unggah ke server luar).
            </p>
          </div>
        </div>
      )}

      {/* ── STAGE 1: CAPTURE SHEET ────────────────────────────────────────── */}
      {stage === 'capture' && (
        <CaptureSheet
          isActive={isActive && stage === 'capture'}
          existingPageCount={captureReturnStage === 'review' ? workingPages.length : 0}
          initialMode={captureInitialMode}
          onFinishFiles={(blobs) =>
            handleIngestNewBlobs(blobs, captureReturnStage === 'review')
          }
          onCancel={() => setStage(captureReturnStage)}
        />
      )}

      {/* ── STAGE 2: CORNER CROP EDITOR + LOUPE ───────────────────────────── */}
      {stage === 'crop' && workingPages.length > 0 && (
        <CornerCropEditor
          pages={workingPages}
          initialIndex={cropTargetIndex}
          onUpdatePageCorners={handleUpdatePageCorners}
          onDone={handleFinishCropStage}
          onCancel={() => setStage(editingDoc ? 'review' : 'archive')}
        />
      )}

      {/* ── STAGE 3: FILTER & REVIEW STUDIO ───────────────────────────────── */}
      {stage === 'review' && workingPages.length > 0 && (
        <FilterReviewStage
          pages={workingPages}
          activeIndex={activePageIndex}
          isEditingExisting={Boolean(editingDoc)}
          existingTitle={editingDoc?.title}
          onSelectIndex={setActivePageIndex}
          onUpdatePageStyle={handleUpdatePageStyle}
          onApplyToAllPages={handleApplyToAllPages}
          onOpenCropForPage={(idx) => {
            setCropTargetIndex(idx);
            setCropReturnStage('review');
            setStage('crop');
          }}
          onAddMorePages={() => {
            setCaptureInitialMode('camera');
            setCaptureReturnStage('review');
            setStage('capture');
          }}
          onReorderPage={handleReorderPage}
          onDeletePage={handleDeletePage}
          onOpenSaveExport={(intent) => {
            setSaveModalIntent(intent);
            setSaveModalOpen(true);
          }}
          onBackToArchive={() => {
            if (
              workingPages.length > 0 &&
              !editingDoc &&
              !window.confirm('Kembali ke daftar arsip? Draft scan yang belum disimpan akan dibatalkan.')
            ) {
              return;
            }
            setStage('archive');
            setWorkingPages([]);
            setEditingDoc(null);
          }}
        />
      )}

      {/* ── STAGE 0: DASHBOARD ARSIP KANTOR ───────────────────────────────── */}
      {stage === 'archive' && (
        <>
          {/* Hero Header Card */}
          <div
            className={`bg-white border rounded-2xl p-4 sm:p-6 shadow-sm transition-all ${
              isDraggingArchiveDrop
                ? 'border-emerald-500 ring-4 ring-emerald-500/20 bg-emerald-50/40'
                : 'border-slate-200'
            }`}
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                    <ShieldCheck className="h-3 w-3" />
                    Tanpa Watermark · Offline-First
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 px-2.5 py-0.5 rounded-full">
                    <CloudOff className="h-3 w-3 text-slate-500" />
                    Arsip Lokal (Siap Sync Google Drive)
                  </span>
                </div>
                <h2 className="text-lg sm:text-xl font-extrabold text-slate-800 tracking-tight">
                  Document Scanner &amp; Arsip Kantor
                </h2>
                <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
                  Pindai BAP Riksa Uji, surat evaluasi, SKP, invoice, dan dokumen klien dengan auto-crop, hilangkan bayangan, Magic Color, PDF ringan untuk WhatsApp, dan penamaan arsip otomatis.
                </p>
              </div>

              <div className="flex flex-col xs:flex-row items-stretch xs:items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setCaptureInitialMode('camera');
                    setCaptureReturnStage('archive');
                    setStage('capture');
                  }}
                  className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-4 py-3 sm:py-2.5 rounded-xl shadow-md cursor-pointer active:scale-95 transition-all"
                >
                  <Camera className="h-4 w-4" />
                  <span>Scan Dokumen Baru</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCaptureInitialMode('import');
                    setCaptureReturnStage('archive');
                    setStage('capture');
                  }}
                  className="flex items-center justify-center gap-2 bg-white hover:bg-slate-50 text-slate-700 text-xs font-extrabold px-4 py-3 sm:py-2.5 rounded-xl border border-slate-300 shadow-2xs cursor-pointer active:scale-95 transition-all"
                >
                  <ImagePlus className="h-4 w-4 text-emerald-600" />
                  <span>Pilih Foto / Drop</span>
                </button>
              </div>
            </div>

            {/* Storage & Local Backup Strip */}
            <div className="mt-4 pt-3.5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-600 font-semibold">
                <span className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-lg">
                  <HardDrive className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    {documents.length} Dokumen ·{' '}
                    {formatBytesCompact(storageInfo?.estimatedArchiveBytes || 0)}
                  </span>
                </span>
                {storageInfo && !storageInfo.isIndexedDbAvailable && (
                  <span className="inline-flex items-center gap-1 text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg font-bold">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Mode Incognito/Memori: backup ZIP sebelum menutup tab!
                  </span>
                )}
                {storageInfo?.isIndexedDbAvailable && needsBackupReminder && (
                  <span className="inline-flex items-center gap-1 text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg font-bold">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {lastBackupAt
                      ? `Backup terakhir ${safeFormatDate(lastBackupAt)} — disarankan backup berkala`
                      : 'Belum pernah backup lokal — unduh ZIP untuk berjaga-jaga'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={documents.length === 0}
                  onClick={handleBackupAllZip}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-[11px] font-extrabold cursor-pointer"
                  title="Ekspor seluruh arsip lokal ke 1 file ZIP agar aman jika pindah perangkat / hapus cache"
                >
                  <Archive className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Backup Lokal (.zip)</span>
                </button>
                <button
                  type="button"
                  onClick={() => backupFileInputRef.current?.click()}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-extrabold cursor-pointer"
                  title="Pulihkan arsip dari file backup .zip"
                >
                  <Upload className="h-3.5 w-3.5 text-sky-600" />
                  <span>Pulihkan</span>
                </button>
              </div>
            </div>
          </div>

          {/* Search & Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama perusahaan, kategori, catatan, tag, atau nama file..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-8 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:bg-white focus:border-emerald-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="relative flex-1 sm:flex-initial">
                  <Calendar className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="w-full sm:w-auto bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-7 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:border-emerald-500 cursor-pointer"
                  >
                    <option value="ALL">Semua Bulan / Tahun</option>
                    {availableMonths.map((ym) => (
                      <option key={ym} value={ym}>
                        {formatMonthKeyLabel(ym)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Category Filter Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedCategory('ALL')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border whitespace-nowrap cursor-pointer transition-all ${
                  selectedCategory === 'ALL'
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Semua ({documents.length})
              </button>
              {SCANNER_CATEGORIES.map((cat) => {
                const count = documents.filter((d) => d.category === cat.id).length;
                const active = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer transition-all flex items-center gap-1.5 ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-white' : cat.dotClass}`} />
                    <span>{cat.shortLabel}</span>
                    {count > 0 && (
                      <span
                        className={`text-[10px] font-mono px-1 rounded ${
                          active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Archive Grid / Empty State */}
          {loadingArchive ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 flex flex-col items-center justify-center text-slate-400 gap-2">
              <Loader2 className="h-7 w-7 animate-spin text-emerald-500" />
              <span className="text-xs font-bold">Memuat arsip scanner lokal...</span>
            </div>
          ) : filteredDocuments.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 sm:p-12 text-center flex flex-col items-center gap-3">
              <div className="h-14 w-14 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center">
                <Camera className="h-7 w-7" />
              </div>
              <div className="space-y-1 max-w-md">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-800">
                  {documents.length === 0
                    ? 'Belum Ada Arsip Hasil Scan di Perangkat Ini'
                    : 'Tidak Ada Dokumen yang Cocok dengan Filter'}
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {documents.length === 0
                    ? 'Mulai pindai BAP, surat evaluasi, SKP, atau invoice langsung dari kamera HP, pilih foto galeri, atau tarik & lepas gambar ke halaman ini.'
                    : 'Coba ubah kata kunci pencarian, kategori, atau pilihan bulan/tahun.'}
                </p>
              </div>
              {documents.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setCaptureInitialMode('camera');
                    setCaptureReturnStage('archive');
                    setStage('capture');
                  }}
                  className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-5 py-2.5 rounded-xl shadow-md cursor-pointer active:scale-95"
                >
                  <Plus className="h-4 w-4" />
                  <span>Mulai Scan Pertama</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('ALL');
                    setSelectedMonth('ALL');
                  }}
                  className="text-xs font-extrabold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-4 py-2 rounded-xl cursor-pointer"
                >
                  Reset Filter
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {filteredDocuments.map((doc) => {
                const catMeta = getScannerCategoryMeta(doc.category);
                return (
                  <div
                    key={doc.id}
                    className="bg-white border border-slate-200 hover:border-emerald-300 rounded-2xl p-3.5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-3"
                  >
                    <div className="flex gap-3 min-w-0">
                      {/* Cover Thumbnail */}
                      <button
                        type="button"
                        onClick={() => handleReopenArchiveForEdit(doc.id)}
                        className="relative w-20 h-26 shrink-0 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 cursor-pointer group"
                        title="Klik untuk buka & edit ulang halaman"
                      >
                        <CoverThumbnail blob={doc.coverThumbBlob} title={doc.title} />
                        <span className="absolute bottom-1 right-1 bg-slate-900/80 text-white text-[9.5px] font-black px-1.5 py-0.5 rounded-md">
                          {doc.pageCount} hal
                        </span>
                      </button>

                      {/* Metadata Summary */}
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${catMeta.badgeClass}`}
                          >
                            {catMeta.shortLabel}
                          </span>
                          <span className="text-[10px] font-bold text-slate-400">
                            {safeFormatDate(doc.documentDate)}
                          </span>
                        </div>

                        <h4
                          className="text-xs sm:text-sm font-extrabold text-slate-800 line-clamp-2 leading-snug"
                          title={doc.title}
                        >
                          {doc.title}
                        </h4>

                        <p
                          className="text-[10.5px] font-mono text-slate-500 truncate"
                          title={doc.generatedFileName}
                        >
                          {doc.generatedFileName}
                        </p>

                        {doc.tags && doc.tags.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap pt-0.5">
                            {doc.tags.slice(0, 4).map((t) => (
                              <span
                                key={t}
                                className="text-[9.5px] font-bold bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded-md"
                              >
                                #{t}
                              </span>
                            ))}
                          </div>
                        )}

                        <p className="text-[10px] text-slate-400 font-medium pt-0.5 truncate">
                          Pemindai: <strong className="text-slate-600">{doc.createdBy}</strong> ·{' '}
                          {doc.sync?.status === 'synced' ? 'Tersinkron Drive' : 'Lokal'}
                        </p>
                      </div>
                    </div>

                    {/* Card Action Buttons */}
                    <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenQuickExport(doc.id)}
                        className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer active:scale-95"
                        title="Kirim PDF/JPG ke WhatsApp atau ubah kualitas"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>Kirim WA</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleInstantDownloadPdf(doc.id)}
                        className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95"
                        title="Unduh langsung PDF bersih"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span className="hidden xs:inline">PDF</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleReopenArchiveForEdit(doc.id)}
                        className="px-2.5 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-200 text-slate-700 hover:text-emerald-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95"
                        title="Edit ulang halaman, filter, urutan, atau tambah halaman"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteArchive(doc)}
                        className="p-2 rounded-xl bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-slate-400 hover:text-rose-600 cursor-pointer active:scale-95"
                        title="Hapus arsip dari perangkat"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modal Simpan & Ekspor (dari alur Scan/Edit) */}
      <SaveExportModal
        isOpen={saveModalOpen}
        mode="save-and-export"
        initialIntent={saveModalIntent}
        pageBlobs={activeWorkingBlobs}
        initialMetadata={
          editingDoc
            ? {
                title: editingDoc.title,
                generatedFileName: editingDoc.generatedFileName,
                category: editingDoc.category,
                partyName: editingDoc.partyName,
                documentDate: editingDoc.documentDate,
                tags: editingDoc.tags,
                notes: editingDoc.notes,
                exportSettings: editingDoc.exportSettings,
              }
            : undefined
        }
        clientSuggestions={clientSuggestions}
        activeUser={scannerAuthor}
        onSaveArchive={handleSaveWorkingArchive}
        onClose={() => setSaveModalOpen(false)}
      />

      {/* Modal Cepat Ekspor & Kirim WA (dari kartu arsip tersimpan) */}
      <SaveExportModal
        isOpen={Boolean(quickExportDoc)}
        mode="quick-export"
        initialIntent="whatsapp"
        pageBlobs={quickExportDoc?.pageBlobs || []}
        initialMetadata={
          quickExportDoc
            ? {
                title: quickExportDoc.doc.title,
                generatedFileName: quickExportDoc.doc.generatedFileName,
                category: quickExportDoc.doc.category,
                partyName: quickExportDoc.doc.partyName,
                documentDate: quickExportDoc.doc.documentDate,
                tags: quickExportDoc.doc.tags,
                notes: quickExportDoc.doc.notes,
                exportSettings: quickExportDoc.doc.exportSettings,
              }
            : undefined
        }
        activeUser={scannerAuthor}
        onClose={() => setQuickExportDoc(null)}
      />
    </div>
  );
}
