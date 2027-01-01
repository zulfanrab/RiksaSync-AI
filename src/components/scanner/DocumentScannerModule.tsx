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
  Download,
  Edit3,
  FileText,
  HardDrive,
  ImagePlus,
  Layers,
  LayoutGrid,
  Loader2,
  Plus,
  Scissors,
  Search,
  Send,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useUser } from '../../context/UserContext';
import { safeFormatDate } from '../../lib/dateUtils';
import {
  DEFAULT_INSET_CORNERS,
  SCANNER_CATEGORIES,
  getScannerCategoryMeta,
  normalizeScannerCategory,
  type PageOverlayItem,
  type PageRotation,
  type PdfQualityPreset,
  type QuadCorners,
  type ScanDocumentRecord,
  type ScannerArchiveRepository,
  type ScannerCategory,
  type ScannerSavedAsset,
  type ScannerStorageEstimate,
  type ScanPageRecord,
  type WorkingScanPage,
} from '../../types/scanner';
import {
  formatBytesCompact,
  generateScannerId,
  resolveScannerRepository,
  stripUnderscoresFromFileName,
} from '../../lib/scanner/scannerDb';
import {
  clearCvWorkerCache,
  disposeCvWorker,
  getBlobImageDimensions,
  ingestAndDetectImageBlob,
  processPageHighResBlob,
  warmupAiCornerDetectorInWorker,
} from '../../lib/scanner/cvClient';
import { compositeOverlaysIntoPageBlob } from '../../lib/scanner/overlayUtils';
import {
  exportArchiveBackupZip,
  importArchiveBackupZip,
} from '../../lib/scanner/archiveBackup';
import { buildCleanPdfBlob, downloadBlobFile } from '../../lib/scanner/pdfAndShare';
import {
  FULL_PAGE_CORNERS,
  convertPdfToEditableDocx,
  isPdfFile,
  isSupportedScannerInputFile,
  rasterizePdfToPageBlobs,
} from '../../lib/scanner/pdfTools';
import CaptureSheet from './CaptureSheet';
import CornerCropEditor from './CornerCropEditor';
import FilterReviewStage from './FilterReviewStage';
import SaveExportModal, { type SaveExportMetadataInput } from './SaveExportModal';
import PdfStudioModal, { type PdfStudioInitialMode } from './PdfStudioModal';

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

  const [repo, setRepo] = useState<ScannerArchiveRepository | null>(null);
  const [documents, setDocuments] = useState<ScanDocumentRecord[]>([]);
  const [savedAssets, setSavedAssets] = useState<ScannerSavedAsset[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(true);
  const [storageInfo, setStorageInfo] = useState<ScannerStorageEstimate | null>(null);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ScannerCategory | 'ALL'>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');

  // Flow State
  const [stage, setStage] = useState<ScannerStage>('archive');
  const [captureInitialMode, setCaptureInitialMode] = useState<'native' | 'camera' | 'import'>('camera');
  const [captureReturnStage, setCaptureReturnStage] = useState<'archive' | 'review'>('archive');
  const [isTouchMobile, setIsTouchMobile] = useState(false);
  const [pendingNativeBatch, setPendingNativeBatch] = useState<{ seq: number; blobs: Blob[] } | null>(null);
  const directNativeCamInputRef = useRef<HTMLInputElement | null>(null);
  const nativeBatchSeqRef = useRef(0);

  useEffect(() => {
    const checkMobile = () => {
      if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
      const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
      const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
        navigator.userAgent || ''
      );
      const touchMac =
        typeof navigator.platform === 'string' &&
        /Mac/i.test(navigator.platform) &&
        (navigator.maxTouchPoints || 0) > 1;
      return coarse || mobileUa || touchMac;
    };
    setIsTouchMobile(checkMobile());
  }, []);

  const launchPrimaryScan = useCallback((returnTo: 'archive' | 'review') => {
    setPendingNativeBatch(null);
    setCaptureReturnStage(returnTo);
    const useNativePrimary =
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      ((window.matchMedia?.('(pointer: coarse)')?.matches ?? false) ||
        /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '') ||
        (typeof navigator.platform === 'string' &&
          /Mac/i.test(navigator.platform) &&
          (navigator.maxTouchPoints || 0) > 1));

    if (useNativePrimary) {
      setCaptureInitialMode('native');
      setStage('capture');
      directNativeCamInputRef.current?.click();
    } else {
      setCaptureInitialMode('camera');
      setStage('capture');
    }
  }, []);
  const [cropTargetIndex, setCropTargetIndex] = useState(0);

  // Active Working Session
  const [editingDoc, setEditingDoc] = useState<ScanDocumentRecord | null>(null);
  const [initialSavedPageIds, setInitialSavedPageIds] = useState<string[]>([]);
  const [initialSavedBlobIds, setInitialSavedBlobIds] = useState<string[]>([]);
  const [workingPages, setWorkingPages] = useState<WorkingScanPage[]>([]);
  const [activePageIndex, setActivePageIndex] = useState(0);

  const [busyOverlayLabel, setBusyOverlayLabel] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isDraggingArchiveDrop, setIsDraggingArchiveDrop] = useState(false);

  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveModalIntent, setSaveModalIntent] = useState<'save' | 'whatsapp'>('save');
  const [pdfStudioState, setPdfStudioState] = useState<{
    open: boolean;
    mode: PdfStudioInitialMode;
  }>({ open: false, mode: 'merge' });
  const [quickExportDoc, setQuickExportDoc] = useState<{
    doc: ScanDocumentRecord;
    pageBlobs: Blob[];
  } | null>(null);

  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfToWordInputRef = useRef<HTMLInputElement | null>(null);
  const workingPagesRef = useRef<WorkingScanPage[]>([]);
  workingPagesRef.current = workingPages;

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToastMsg({ type, text });
    setTimeout(() => {
      setToastMsg((cur) => (cur?.text === text ? null : cur));
    }, 3200);
  }, []);

  const refreshArchive = useCallback(
    async (targetRepo?: ScannerArchiveRepository) => {
      const r = targetRepo || repo;
      if (!r) return;
      try {
        const [docs, est] = await Promise.all([r.listDocuments(), r.getStorageEstimate()]);
        setDocuments(docs);
        setStorageInfo(est);
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal memuat arsip.');
      } finally {
        setLoadingArchive(false);
      }
    },
    [repo, showToast]
  );

  useEffect(() => {
    let mounted = true;
    resolveScannerRepository().then(async (r) => {
      if (!mounted) return;
      setRepo(r);
      r.requestPersistentStorage().catch(() => {});
      const [assets] = await Promise.all([
        r.listSavedAssets().catch(() => [] as ScannerSavedAsset[]),
        refreshArchive(r),
      ]);
      if (mounted) setSavedAssets(assets);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Pre-warm AI Corner Detector (DocAligner LCNet100) di Web Worker hanya saat menu Scanner dibuka
  useEffect(() => {
    if (!isActive) return;
    warmupAiCornerDetectorInWorker();
  }, [isActive]);

  useEffect(() => {
    return () => {
      disposeCvWorker();
    };
  }, []);

  // Kunci scroll halaman belakang saat workspace full-screen (Kamera / Atur Sudut / Studio Filter / PDF Studio) aktif
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const lock = isActive && (stage !== 'archive' || pdfStudioState.open);
    if (!lock) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isActive, stage, pdfStudioState.open]);

  // Hybrid ingest: mendukung Foto (auto-crop AI + Magic Color) DAN PDF multi-halaman (siap edit/TTD/merge/kompres!)
  const handleIngestNewBlobs = useCallback(
    async (blobs: Blob[], appendToCurrent: boolean) => {
      if (!blobs || blobs.length === 0) return;

      const startIndex = appendToCurrent ? workingPagesRef.current.length : 0;
      const builtPages: WorkingScanPage[] = [];
      let firstPhotoBuiltIdx = -1;
      let totalPdfPages = 0;
      let pdfTruncated = false;

      try {
        for (let i = 0; i < blobs.length; i++) {
          const item = blobs[i];
          if (isPdfFile(item)) {
            const pdfLabel = blobs.length > 1 ? `PDF ${i + 1}/${blobs.length}` : 'PDF';
            setBusyOverlayLabel(`Membuka ${pdfLabel}...`);
            const { pages: pdfPages, truncated } = await rasterizePdfToPageBlobs(item, {
              maxLongSide: 2100,
              jpegQuality: 0.94,
              maxPages: 60,
              onProgress: (cur, tot) => {
                setBusyOverlayLabel(`Membaca ${pdfLabel} (hal ${cur}/${tot})...`);
              },
            });
            if (truncated) pdfTruncated = true;
            totalPdfPages += pdfPages.length;

            for (const p of pdfPages) {
              const fullCorners: QuadCorners = [
                { ...FULL_PAGE_CORNERS[0] },
                { ...FULL_PAGE_CORNERS[1] },
                { ...FULL_PAGE_CORNERS[2] },
                { ...FULL_PAGE_CORNERS[3] },
              ];
              builtPages.push({
                id: generateScannerId('pg'),
                originalBlobId: generateScannerId('blob'),
                originalBlob: p.blob,
                originalWidth: p.width,
                originalHeight: p.height,
                corners: fullCorners,
                autoDetectedCorners: fullCorners,
                autoDetected: true,
                autoDetectedConfidence: 1,
                rotation: 0,
                filter: 'original',
                brightness: 0,
                contrast: 0,
                shadowRemoval: false,
                overlays: [],
                processedBlob: null,
                processedWidth: p.width,
                processedHeight: p.height,
                thumbBlob: null,
                isProcessing: false,
                createdAt: new Date().toISOString(),
              });
            }
          } else {
            setBusyOverlayLabel(`Memproses halaman ${i + 1}/${blobs.length}...`);
            // Yield 1 frame agar animasi UI tetap lancar di HP Android saat batch beberapa halaman
            await new Promise<void>((r) => requestAnimationFrame(() => r()));
            const { blob, width, height, detection } = await ingestAndDetectImageBlob(item, 3200, 0.94);

            if (firstPhotoBuiltIdx === -1) firstPhotoBuiltIdx = builtPages.length;
            builtPages.push({
              id: generateScannerId('pg'),
              originalBlobId: generateScannerId('blob'),
              originalBlob: blob,
              originalWidth: width,
              originalHeight: height,
              corners: detection.corners,
              autoDetectedCorners: detection.detected ? detection.corners : DEFAULT_INSET_CORNERS,
              autoDetected: detection.detected,
              autoDetectedConfidence: detection.confidence,
              rotation: 0,
              filter: 'magic',
              brightness: 0,
              contrast: 0,
              shadowRemoval: true,
              overlays: [],
              processedBlob: null,
              processedWidth: 0,
              processedHeight: 0,
              thumbBlob: null,
              isProcessing: false,
              createdAt: new Date().toISOString(),
            });
          }
        }

        if (builtPages.length === 0) return;

        if (appendToCurrent) {
          setWorkingPages((prev) => [...prev, ...builtPages]);
        } else {
          clearCvWorkerCache();
          setEditingDoc(null);
          setInitialSavedPageIds([]);
          setInitialSavedBlobIds([]);
          setWorkingPages(builtPages);
        }

        // Jika semua input berupa PDF (sudah rapi persegi penuh), langsung masuk Studio Edit/Review!
        if (firstPhotoBuiltIdx === -1) {
          setActivePageIndex(startIndex);
          setStage('review');
          if (pdfTruncated) {
            showToast('ok', `Dimuat 60 halaman pertama PDF — siap diedit, TTD, atau kompres.`);
          } else if (appendToCurrent) {
            showToast('ok', `Berhasil menggabungkan ${totalPdfPages} halaman PDF.`);
          } else {
            showToast('ok', `PDF dimuat (${totalPdfPages} hal) — siap diedit, TTD, gabung, atau kompres.`);
          }
        } else {
          const targetIdx = startIndex + firstPhotoBuiltIdx;
          setActivePageIndex(targetIdx);
          setCropTargetIndex(targetIdx);
          setStage('crop');
        }
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal membaca file gambar atau PDF.');
      } finally {
        setBusyOverlayLabel(null);
      }
    },
    [showToast]
  );

  const handleConvertPdfToWord = async (file: File) => {
    if (!isPdfFile(file)) {
      showToast('err', 'Pilih file berformat PDF (.pdf) untuk diubah ke Word.');
      return;
    }
    setBusyOverlayLabel('Menyiapkan konversi PDF ke Word...');
    try {
      const res = await convertPdfToEditableDocx(file, file.name, (pct, label) => {
        setBusyOverlayLabel(`${label} (${pct}%)`);
      });
      downloadBlobFile(res.blob, res.fileName);
      if (res.mode === 'cloud-pro') {
        showToast('ok', `Word (.docx) presisi tinggi siap: ${res.fileName}`);
      } else if (res.mode === 'editable-visual') {
        const extras: string[] = [];
        if (res.tablesCount && res.tablesCount > 0) extras.push(`${res.tablesCount} tabel`);
        if (res.graphicsCount && res.graphicsCount > 0) extras.push(`${res.graphicsCount} kop/grafis`);
        const suffix = extras.length > 0 ? ` · ${extras.join(', ')}` : '';
        showToast('ok', `Word (.docx) siap diedit: ${res.fileName} (${res.pageCount} hal${suffix})`);
      } else if (res.mode === 'editable-text') {
        showToast('ok', `Word (.docx) siap diedit: ${res.fileName} (${res.pageCount} hal)`);
      } else {
        showToast('ok', `PDF hasil scan diubah ke Word: ${res.fileName} (${res.pageCount} hal)`);
      }
    } catch (err: any) {
      showToast('err', err?.message || 'Gagal mengonversi PDF ke Word.');
    } finally {
      setBusyOverlayLabel(null);
    }
  };

  // Setelah selesai atur sudut, langsung pindah ke FilterReviewStage (canvas preview otomatis render instan!)
  const handleFinishCropStage = useCallback(() => {
    setStage('review');
  }, []);

  const handleUpdatePageCorners = useCallback(
    (pageId: string, corners: QuadCorners, rotation?: PageRotation) => {
      setWorkingPages((prev) =>
        prev.map((p) =>
          p.id === pageId
            ? {
                ...p,
                corners,
                rotation: rotation !== undefined ? rotation : p.rotation,
                processedBlob: null, // tandai perlu render final resolusi tinggi saat simpan/ekspor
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
      patch: Partial<
        Pick<WorkingScanPage, 'filter' | 'rotation' | 'brightness' | 'contrast' | 'shadowRemoval' | 'overlays'>
      >
    ) => {
      setWorkingPages((prev) =>
        prev.map((p) =>
          p.id === pageId
            ? {
                ...p,
                ...patch,
                processedBlob: null, // invalidasi final high-res blob agar ikut diperbarui saat simpan
              }
            : p
        )
      );
    },
    []
  );

  const handleUpdatePageOverlays = useCallback((pageId: string, overlays: PageOverlayItem[]) => {
    setWorkingPages((prev) =>
      prev.map((p) =>
        p.id === pageId
          ? {
              ...p,
              overlays,
              processedBlob: null, // tandai perlu flatten overlay resolusi tinggi saat simpan/ekspor
            }
          : p
      )
    );
  }, []);

  const handleSaveAsset = useCallback(
    async (asset: ScannerSavedAsset) => {
      setSavedAssets((prev) => [asset, ...prev.filter((a) => a.id !== asset.id)].slice(0, 16));
      if (repo) {
        await repo.saveAsset(asset).catch(() => {});
      }
    },
    [repo]
  );

  const handleDeleteSavedAsset = useCallback(
    async (id: string) => {
      setSavedAssets((prev) => prev.filter((a) => a.id !== id));
      if (repo) {
        await repo.deleteAsset(id).catch(() => {});
      }
    },
    [repo]
  );

  const handleUpdatePageThumb = useCallback(
    (pageId: string, thumbBlob: Blob, width: number, height: number) => {
      setWorkingPages((prev) =>
        prev.map((p) =>
          p.id === pageId
            ? {
                ...p,
                thumbBlob,
                processedWidth: p.processedWidth || width,
                processedHeight: p.processedHeight || height,
              }
            : p
        )
      );
    },
    []
  );

  const handleApplyToAllPages = useCallback(
    (sourcePage: WorkingScanPage) => {
      const patch = {
        filter: sourcePage.filter,
        brightness: sourcePage.brightness,
        contrast: sourcePage.contrast,
        shadowRemoval: sourcePage.shadowRemoval,
      };
      setWorkingPages((prev) =>
        prev.map((p) => (p.id === sourcePage.id ? p : { ...p, ...patch, processedBlob: null }))
      );
      showToast('ok', `Filter diterapkan ke ${workingPagesRef.current.length} halaman.`);
    },
    [showToast]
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

  // Render halaman resolusi tajam (2100px) hanya saat Simpan / Ekspor
  const materializeHighResPages = useCallback(
    async (
      targetMaxDim: number,
      onProgress?: (pct: number, label: string) => void
    ): Promise<WorkingScanPage[]> => {
      const current = [...workingPagesRef.current];
      const out: WorkingScanPage[] = [];

      for (let i = 0; i < current.length; i++) {
        const p = current[i];
        const pct = Math.round(((i + 0.5) / Math.max(1, current.length)) * 90);
        if (p.processedBlob && p.thumbBlob) {
          out.push(p);
          continue;
        }
        onProgress?.(pct, `Merender halaman ${i + 1}/${current.length}...`);
        const res = await processPageHighResBlob(p.originalBlob, {
          corners: p.corners,
          rotation: p.rotation,
          filter: p.filter,
          brightness: p.brightness,
          contrast: p.contrast,
          shadowRemoval: p.shadowRemoval,
          maxDimension: targetMaxDim,
          jpegQuality: 0.92,
        });

        let finalBlob = res.processedBlob;
        let finalThumb = res.thumbBlob;
        let finalW = res.width;
        let finalH = res.height;

        if (p.overlays && p.overlays.length > 0) {
          const composited = await compositeOverlaysIntoPageBlob(res.processedBlob, p.overlays, 0.92);
          finalBlob = composited.processedBlob;
          finalThumb = composited.thumbBlob;
          finalW = composited.width;
          finalH = composited.height;
        }

        out.push({
          ...p,
          processedBlob: finalBlob,
          thumbBlob: finalThumb,
          processedWidth: finalW,
          processedHeight: finalH,
          isProcessing: false,
        });
      }

      setWorkingPages(out);
      return out;
    },
    []
  );

  const handleSaveWorkingArchive = useCallback(
    async (
      meta: SaveExportMetadataInput,
      onProgress?: (pct: number, label: string) => void
    ): Promise<Blob[]> => {
      if (!repo) throw new Error('Penyimpanan lokal belum siap.');
      if (workingPagesRef.current.length === 0) throw new Error('Belum ada halaman.');

      const targetDim = meta.exportSettings.quality === 'hd' ? 2400 : 2050;
      const finalizedPages = await materializeHighResPages(targetDim, onProgress);

      onProgress?.(92, 'Menyimpan ke arsip...');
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
        overlays: p.overlays && p.overlays.length > 0 ? p.overlays : [],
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
        generatedFileName: stripUnderscoresFromFileName(meta.generatedFileName, 'pdf'),
        category: normalizeScannerCategory(meta.category),
        documentNumber: meta.documentNumber,
        customFileName: meta.customFileName,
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
      onProgress?.(100, 'Tersimpan.');
      showToast('ok', `Tersimpan: ${docRecord.title}`);

      return finalizedPages.map((p) => p.processedBlob!);
    },
    [
      repo,
      editingDoc,
      initialSavedPageIds,
      initialSavedBlobIds,
      scannerAuthor,
      materializeHighResPages,
      refreshArchive,
      showToast,
    ]
  );

  const handleResolveWorkingExportBlobs = useCallback(
    async (quality: PdfQualityPreset, onProgress?: (pct: number, label: string) => void): Promise<Blob[]> => {
      const targetDim = quality === 'hd' ? 2400 : quality === 'standard' ? 2050 : 1750;
      const pages = await materializeHighResPages(targetDim, onProgress);
      return pages.map((p) => p.processedBlob!);
    },
    [materializeHighResPages]
  );

  const handleReopenArchiveForEdit = useCallback(
    async (docId: string) => {
      if (!repo) return;
      setBusyOverlayLabel('Membuka arsip...');
      try {
        const full = await repo.getDocumentWithPages(docId);
        if (!full || full.pages.length === 0) {
          showToast('err', 'Halaman arsip tidak ditemukan.');
          return;
        }

        clearCvWorkerCache();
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
            overlays: Array.isArray(rec.overlays) ? rec.overlays : [],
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
        setBusyOverlayLabel(null);
      }
    },
    [repo, showToast]
  );

  const handleOpenQuickExport = useCallback(
    async (docId: string) => {
      if (!repo) return;
      setBusyOverlayLabel('Menyiapkan dokumen...');
      try {
        const full = await repo.getDocumentWithPages(docId);
        if (!full || full.pages.length === 0) return;
        setQuickExportDoc({
          doc: full.document,
          pageBlobs: full.pages.map((p) => p.record.processedBlob),
        });
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal menyiapkan dokumen.');
      } finally {
        setBusyOverlayLabel(null);
      }
    },
    [repo, showToast]
  );

  const handleInstantDownloadPdf = useCallback(
    async (docId: string) => {
      if (!repo) return;
      setBusyOverlayLabel('Membuat PDF...');
      try {
        const full = await repo.getDocumentWithPages(docId);
        if (!full || full.pages.length === 0) return;
        const { blob, sizeBytes } = await buildCleanPdfBlob({
          pageBlobs: full.pages.map((p) => p.record.processedBlob),
          settings: full.document.exportSettings,
          title: full.document.title,
          author: full.document.createdBy || scannerAuthor,
        });
        downloadBlobFile(blob, stripUnderscoresFromFileName(full.document.generatedFileName, 'pdf'));
        showToast('ok', `PDF diunduh (${formatBytesCompact(sizeBytes)}).`);
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal membuat PDF.');
      } finally {
        setBusyOverlayLabel(null);
      }
    },
    [repo, scannerAuthor, showToast]
  );

  const handleDeleteArchive = useCallback(
    async (doc: ScanDocumentRecord) => {
      if (!repo) return;
      if (!window.confirm(`Hapus "${doc.title}"?`)) return;
      try {
        await repo.deleteDocument(doc.id);
        await refreshArchive();
        showToast('ok', 'Arsip dihapus.');
      } catch (err: any) {
        showToast('err', err?.message || 'Gagal menghapus.');
      }
    },
    [repo, refreshArchive, showToast]
  );

  const handleBackupAllZip = async () => {
    if (!repo) return;
    setBusyOverlayLabel('Membuat backup ZIP...');
    try {
      const res = await exportArchiveBackupZip(repo, undefined, (_pct, label) => {
        setBusyOverlayLabel(label);
      });
      showToast('ok', `Backup ${res.documentCount} dokumen diunduh (${formatBytesCompact(res.sizeBytes)}).`);
    } catch (err: any) {
      showToast('err', err?.message || 'Backup gagal.');
    } finally {
      setBusyOverlayLabel(null);
    }
  };

  const handleRestoreZipFile = async (file: File) => {
    if (!repo) return;
    setBusyOverlayLabel('Memulihkan backup...');
    try {
      const res = await importArchiveBackupZip(repo, file, { overwriteExisting: false }, (_pct, label) =>
        setBusyOverlayLabel(label)
      );
      await refreshArchive();
      showToast('ok', `${res.imported} dokumen dipulihkan.`);
    } catch (err: any) {
      showToast('err', err?.message || 'Gagal memulihkan backup.');
    } finally {
      setBusyOverlayLabel(null);
    }
  };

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
      const normCat = normalizeScannerCategory(doc.category);
      if (selectedCategory !== 'ALL' && normCat !== selectedCategory) return false;
      if (selectedMonth !== 'ALL' && !doc.documentDate?.startsWith(selectedMonth)) return false;
      if (!q) return true;
      const hay = [
        doc.title,
        doc.generatedFileName,
        doc.documentNumber || '',
        doc.partyName,
        normCat,
        doc.notes,
        doc.createdBy,
        ...(doc.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [documents, searchQuery, selectedCategory, selectedMonth]);

  return (
    <div
      className="space-y-4"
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
        const files = Array.from<File>(e.dataTransfer.files || []).filter((f) => isSupportedScannerInputFile(f));
        if (files.length > 0) handleIngestNewBlobs(files, false);
      }}
    >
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
      <input
        ref={pdfToWordInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleConvertPdfToWord(f);
          e.target.value = '';
        }}
      />

      {toastMsg && (
        <div
          className={`fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] px-4 py-2.5 rounded-2xl shadow-lg text-xs font-extrabold flex items-center gap-2 max-w-[92vw] ${
            toastMsg.type === 'ok' ? 'bg-emerald-700 text-white' : 'bg-rose-700 text-white'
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

      {busyOverlayLabel && (
        <div className="fixed inset-0 z-[70] bg-slate-900/55 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl px-5 py-4 flex items-center gap-3">
            <Loader2 className="h-5 w-5 text-emerald-600 animate-spin shrink-0" />
            <p className="text-xs font-extrabold text-slate-800">{busyOverlayLabel}</p>
          </div>
        </div>
      )}

      <input
        ref={directNativeCamInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            const picked = Array.from(e.target.files);
            nativeBatchSeqRef.current += 1;
            setPendingNativeBatch({ seq: nativeBatchSeqRef.current, blobs: picked });
          }
          e.target.value = '';
        }}
      />

      {stage === 'capture' && (
        <CaptureSheet
          isActive={isActive && stage === 'capture'}
          existingPageCount={captureReturnStage === 'review' ? workingPages.length : 0}
          initialMode={captureInitialMode}
          externalNativeBatch={pendingNativeBatch}
          isMobilePrimary={isTouchMobile}
          onRequestNativeCamera={() => directNativeCamInputRef.current?.click()}
          onFinishFiles={(blobs) => {
            setPendingNativeBatch(null);
            handleIngestNewBlobs(blobs, captureReturnStage === 'review');
          }}
          onCancel={() => {
            setPendingNativeBatch(null);
            setStage(captureReturnStage);
          }}
        />
      )}

      {stage === 'crop' && workingPages.length > 0 && (
        <CornerCropEditor
          pages={workingPages}
          initialIndex={cropTargetIndex}
          onUpdatePageCorners={handleUpdatePageCorners}
          onDone={handleFinishCropStage}
          onCancel={() => setStage(editingDoc ? 'review' : 'archive')}
        />
      )}

      {stage === 'review' && workingPages.length > 0 && (
        <FilterReviewStage
          pages={workingPages}
          activeIndex={activePageIndex}
          isEditingExisting={Boolean(editingDoc)}
          existingTitle={editingDoc?.title}
          savedAssets={savedAssets}
          onSaveAsset={handleSaveAsset}
          onDeleteSavedAsset={handleDeleteSavedAsset}
          onSelectIndex={setActivePageIndex}
          onUpdatePageStyle={handleUpdatePageStyle}
          onUpdatePageOverlays={handleUpdatePageOverlays}
          onUpdatePageThumb={handleUpdatePageThumb}
          onApplyToAllPages={handleApplyToAllPages}
          onOpenCropForPage={(idx) => {
            setCropTargetIndex(idx);
            setStage('crop');
          }}
          onAddMorePages={() => {
            const isPdfSession =
              workingPages.length > 0 &&
              workingPages.every((p) => p.filter === 'original' && !p.shadowRemoval);
            if (isPdfSession) {
              setPendingNativeBatch(null);
              setCaptureInitialMode('import');
              setCaptureReturnStage('review');
              setStage('capture');
            } else {
              launchPrimaryScan('review');
            }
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
              !window.confirm('Batalkan scan yang belum disimpan?')
            ) {
              return;
            }
            clearCvWorkerCache();
            setStage('archive');
            setWorkingPages([]);
            setEditingDoc(null);
          }}
        />
      )}

      {stage === 'archive' && (
        <>
          {/* Header Bersih & Ringkas */}
          <div
            className={`bg-white border rounded-2xl p-4 sm:p-5 shadow-xs transition-colors ${
              isDraggingArchiveDrop ? 'border-emerald-500 bg-emerald-50/40' : 'border-slate-200'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-slate-800 tracking-tight">
                  Scanner &amp; Arsip Dokumen
                </h2>
                <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-500 font-semibold">
                  <span className="inline-flex items-center gap-1">
                    <HardDrive className="h-3.5 w-3.5 text-emerald-600" />
                    {documents.length} dokumen · {formatBytesCompact(storageInfo?.estimatedArchiveBytes || 0)}
                  </span>
                  {storageInfo && !storageInfo.isIndexedDbAvailable && (
                    <span className="text-amber-700 font-bold">· Mode sementara</span>
                  )}
                </div>
              </div>

              <div data-tour="scanner-actions" className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => launchPrimaryScan('archive')}
                  className="col-span-2 sm:col-span-1 flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl shadow-xs cursor-pointer active:scale-95"
                  title={
                    isTouchMobile
                      ? 'Langsung buka Kamera Asli HP (HDR + Autofokus Optik)'
                      : 'Buka Kamera Scanner'
                  }
                >
                  {isTouchMobile ? <Smartphone className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
                  <span>{isTouchMobile ? 'Scan (Kamera HP)' : 'Scan Baru'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingNativeBatch(null);
                    setCaptureInitialMode('import');
                    setCaptureReturnStage('archive');
                    setStage('capture');
                  }}
                  className="flex items-center justify-center gap-1.5 bg-white hover:bg-slate-50 text-slate-700 text-xs font-extrabold px-3.5 py-2.5 rounded-xl border border-slate-300 cursor-pointer active:scale-95"
                >
                  <ImagePlus className="h-4 w-4 text-emerald-600" />
                  <span>Foto / PDF</span>
                </button>
                <button
                  type="button"
                  disabled={documents.length === 0}
                  onClick={handleBackupAllZip}
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-xs font-bold cursor-pointer"
                  title="Backup semua arsip ke file ZIP"
                >
                  <Archive className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Backup</span>
                </button>
                <button
                  type="button"
                  onClick={() => backupFileInputRef.current?.click()}
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  title="Pulihkan arsip dari file backup ZIP"
                >
                  <Upload className="h-3.5 w-3.5 text-sky-600" />
                  <span>Pulihkan</span>
                </button>
              </div>
            </div>
          </div>

          {/* Alat PDF Cepat ala iLovePDF (Lossless, Tanpa Watermark, 100% Lokal) */}
          <div data-tour="scanner-pdf-tools" className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider">
                Alat PDF Cepat
              </span>
              <span className="text-[10.5px] text-slate-400 font-medium">
                Teks asli tetap tajam · tanpa watermark
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setPdfStudioState({ open: true, mode: 'merge' })}
                className="group text-left p-3 rounded-xl border border-slate-200 hover:border-emerald-400 bg-slate-50/70 hover:bg-emerald-50/40 transition-all cursor-pointer active:scale-[0.98] flex items-start gap-2.5"
              >
                <div className="p-2 rounded-lg bg-emerald-100 text-emerald-700 shrink-0">
                  <Layers className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-extrabold text-slate-800 block leading-tight">
                    Gabung PDF
                  </span>
                  <span className="text-[10px] text-slate-500 block mt-0.5 leading-snug">
                    Satukan beberapa PDF &amp; foto jadi 1 file
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPdfStudioState({ open: true, mode: 'organize' })}
                className="group text-left p-3 rounded-xl border border-slate-200 hover:border-amber-400 bg-slate-50/70 hover:bg-amber-50/40 transition-all cursor-pointer active:scale-[0.98] flex items-start gap-2.5"
              >
                <div className="p-2 rounded-lg bg-amber-100 text-amber-700 shrink-0">
                  <LayoutGrid className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-extrabold text-slate-800 block leading-tight">
                    Hapus &amp; Atur Halaman
                  </span>
                  <span className="text-[10px] text-slate-500 block mt-0.5 leading-snug">
                    Hapus, geser urutan, atau putar 90°
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPdfStudioState({ open: true, mode: 'split' })}
                className="group text-left p-3 rounded-xl border border-slate-200 hover:border-indigo-400 bg-slate-50/70 hover:bg-indigo-50/40 transition-all cursor-pointer active:scale-[0.98] flex items-start gap-2.5"
              >
                <div className="p-2 rounded-lg bg-indigo-100 text-indigo-700 shrink-0">
                  <Scissors className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-extrabold text-slate-800 block leading-tight">
                    Pisah / Ekstrak PDF
                  </span>
                  <span className="text-[10px] text-slate-500 block mt-0.5 leading-snug">
                    Ambil halaman tertentu (mis. 1-3, 5)
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => pdfToWordInputRef.current?.click()}
                className="group text-left p-3 rounded-xl border border-slate-200 hover:border-sky-400 bg-slate-50/70 hover:bg-sky-50/40 transition-all cursor-pointer active:scale-[0.98] flex items-start gap-2.5"
              >
                <div className="p-2 rounded-lg bg-sky-100 text-sky-700 shrink-0">
                  <FileText className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-extrabold text-slate-800 block leading-tight">
                    PDF → Word
                  </span>
                  <span className="text-[10px] text-slate-500 block mt-0.5 leading-snug">
                    Pertahankan kop, tabel, &amp; teks .docx
                  </span>
                </div>
              </button>
            </div>
          </div>

          {/* Pencarian & Filter */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari dokumen, perusahaan, tag..."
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

              <div className="relative shrink-0">
                <Calendar className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="w-full sm:w-auto bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-7 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:border-emerald-500 cursor-pointer"
                >
                  <option value="ALL">Semua Bulan</option>
                  {availableMonths.map((ym) => (
                    <option key={ym} value={ym}>
                      {formatMonthKeyLabel(ym)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto sm:flex-wrap scrollbar-none pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedCategory('ALL')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border whitespace-nowrap cursor-pointer ${
                  selectedCategory === 'ALL'
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Semua ({documents.length})
              </button>
              {SCANNER_CATEGORIES.map((cat) => {
                const count = documents.filter((d) => normalizeScannerCategory(d.category) === cat.id).length;
                const active = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600'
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

          {/* Daftar Arsip */}
          {loadingArchive ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-500" />
            </div>
          ) : filteredDocuments.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center flex flex-col items-center gap-3">
              <Camera className="h-8 w-8 text-emerald-600" />
              <p className="text-xs font-bold text-slate-600">
                {documents.length === 0
                  ? 'Belum ada dokumen tersimpan. Tekan Scan Baru, pilih Foto / PDF, atau tarik file ke sini.'
                  : 'Dokumen tidak ditemukan.'}
              </p>
              {documents.length === 0 ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCaptureInitialMode('camera');
                      setCaptureReturnStage('archive');
                      setStage('capture');
                    }}
                    className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-4 py-2 rounded-xl cursor-pointer active:scale-95"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Scan Baru</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCaptureInitialMode('import');
                      setCaptureReturnStage('archive');
                      setStage('capture');
                    }}
                    className="inline-flex items-center gap-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-extrabold px-4 py-2 rounded-xl cursor-pointer active:scale-95"
                  >
                    <FileText className="h-4 w-4 text-emerald-600" />
                    <span>Upload Foto / PDF</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('ALL');
                    setSelectedMonth('ALL');
                  }}
                  className="text-xs font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3.5 py-1.5 rounded-xl cursor-pointer"
                >
                  Reset Filter
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {filteredDocuments.map((doc) => {
                const catMeta = getScannerCategoryMeta(doc.category);
                return (
                  <div
                    key={doc.id}
                    className="bg-white border border-slate-200 hover:border-emerald-300 rounded-2xl p-3.5 shadow-2xs flex flex-col justify-between gap-3"
                  >
                    <div className="flex gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => handleReopenArchiveForEdit(doc.id)}
                        className="relative w-[72px] h-24 shrink-0 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 cursor-pointer"
                      >
                        <CoverThumbnail blob={doc.coverThumbBlob} title={doc.title} />
                        <span className="absolute bottom-1 right-1 bg-black/75 text-white text-[9.5px] font-black px-1.5 py-0.5 rounded">
                          {doc.pageCount}
                        </span>
                      </button>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${catMeta.badgeClass}`}>
                            {catMeta.shortLabel}
                          </span>
                          <span className="text-[10px] font-bold text-slate-400">
                            {safeFormatDate(doc.documentDate)}
                          </span>
                        </div>

                        <h4 className="text-xs sm:text-sm font-extrabold text-slate-800 line-clamp-2 leading-snug">
                          {doc.title}
                        </h4>

                        <p
                          className="text-[10.5px] font-mono text-slate-500 truncate"
                          title={stripUnderscoresFromFileName(doc.generatedFileName, 'pdf')}
                        >
                          {stripUnderscoresFromFileName(doc.generatedFileName, 'pdf')}
                        </p>

                        {doc.tags && doc.tags.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap">
                            {doc.tags.slice(0, 3).map((t) => (
                              <span key={t} className="text-[9.5px] font-bold bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                                #{t}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenQuickExport(doc.id)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer active:scale-95"
                        >
                          <Send className="h-3 w-3" />
                          <span>Kirim WA</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleInstantDownloadPdf(doc.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer active:scale-95"
                          title="Unduh PDF"
                        >
                          <Download className="h-3 w-3" />
                          <span>PDF</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleReopenArchiveForEdit(doc.id)}
                          className="p-1.5 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-slate-600 hover:text-emerald-700 cursor-pointer active:scale-95"
                          title="Edit dokumen"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteArchive(doc)}
                          className="p-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 text-slate-400 hover:text-rose-600 cursor-pointer active:scale-95"
                          title="Hapus dokumen"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      <SaveExportModal
        isOpen={saveModalOpen}
        mode="save-and-export"
        initialIntent={saveModalIntent}
        pageCount={workingPages.length}
        resolveExportBlobs={handleResolveWorkingExportBlobs}
        initialMetadata={
          editingDoc
            ? {
                title: editingDoc.title,
                generatedFileName: editingDoc.generatedFileName,
                category: normalizeScannerCategory(editingDoc.category),
                documentNumber: editingDoc.documentNumber,
                customFileName: editingDoc.customFileName,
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

      <SaveExportModal
        isOpen={Boolean(quickExportDoc)}
        mode="quick-export"
        initialIntent="whatsapp"
        pageCount={quickExportDoc?.pageBlobs.length || 0}
        resolveExportBlobs={async () => quickExportDoc?.pageBlobs || []}
        initialMetadata={
          quickExportDoc
            ? {
                title: quickExportDoc.doc.title,
                generatedFileName: quickExportDoc.doc.generatedFileName,
                category: normalizeScannerCategory(quickExportDoc.doc.category),
                documentNumber: quickExportDoc.doc.documentNumber,
                customFileName: quickExportDoc.doc.customFileName,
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

      <PdfStudioModal
        isOpen={pdfStudioState.open}
        initialMode={pdfStudioState.mode}
        onClose={() => setPdfStudioState((prev) => ({ ...prev, open: false }))}
        onOpenInScannerReview={(pdfBlob, fileName) => {
          setPdfStudioState((prev) => ({ ...prev, open: false }));
          const file = new File([pdfBlob], fileName, { type: 'application/pdf' });
          void handleIngestNewBlobs([file], false);
        }}
      />
    </div>
  );
}
