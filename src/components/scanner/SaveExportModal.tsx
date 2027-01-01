/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  FileImage,
  FileText,
  FolderArchive,
  Hash,
  Loader2,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import {
  SCANNER_CATEGORIES,
  getScannerCategoryMeta,
  normalizeScannerCategory,
  type PdfExportSettings,
  type PdfPageSize,
  type PdfQualityPreset,
  type ScannerCategory,
} from '../../types/scanner';
import { formatNomorUrut, type PnJenis, type PnNomor } from '../../types/penomoran';
import {
  buildAutoFileName,
  formatBytesCompact,
  formatScanDocumentNumber,
  sanitizeCustomFileName,
  stripUnderscoresFromFileName,
} from '../../lib/scanner/scannerDb';
import {
  PDF_PAGE_SIZE_PRESETS,
  PDF_QUALITY_PRESETS,
  buildCleanPdfBlob,
  buildWhatsappCaption,
  downloadBlobFile,
  estimatePdfSizeBytes,
  exportPagesAsJpg,
  shareFilesToWhatsApp,
  triggerDirectNativeShare,
} from '../../lib/scanner/pdfAndShare';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { toWibDate } from '../../lib/dateUtils';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';

export interface SaveExportMetadataInput {
  title: string;
  generatedFileName: string;
  category: ScannerCategory;
  documentNumber?: string;
  customFileName?: string;
  partyName: string;
  documentDate: string;
  tags: string[];
  notes: string;
  exportSettings: PdfExportSettings;
}

interface PenomoranQuickPick {
  id: string;
  nomorFormatted: string;
  jenisNama: string;
  jenisKode: string;
  kelompok: string;
  klien: string;
  perihal: string;
  tanggal: string;
}

interface SaveExportModalProps {
  isOpen: boolean;
  mode: 'save-and-export' | 'quick-export';
  initialIntent?: 'save' | 'whatsapp';
  pageCount: number;
  /** Dipanggil tepat sebelum ekspor agar halaman dirender di resolusi tajam sesuai preset */
  resolveExportBlobs: (quality: PdfQualityPreset, onProgress?: (pct: number, label: string) => void) => Promise<Blob[]>;
  initialMetadata?: Partial<SaveExportMetadataInput>;
  clientSuggestions?: string[];
  activeUser?: string | null;
  onSaveArchive?: (meta: SaveExportMetadataInput, onProgress?: (pct: number, label: string) => void) => Promise<Blob[]>;
  onClose: () => void;
}

function readCachedPenomoranQuickPicks(): PenomoranQuickPick[] {
  if (typeof window === 'undefined') return [];
  try {
    const rawJenis = window.localStorage.getItem('cached_pn_jenis');
    const rawNomor = window.localStorage.getItem('cached_pn_nomor');
    if (!rawJenis || !rawNomor) return [];
    const jenisArr = JSON.parse(rawJenis) as PnJenis[];
    const nomorArr = JSON.parse(rawNomor) as PnNomor[];
    if (!Array.isArray(jenisArr) || !Array.isArray(nomorArr)) return [];

    const jenisMap = new Map<string, PnJenis>();
    jenisArr.forEach((j) => jenisMap.set(j.id, j));

    return nomorArr
      .filter((n) => n.status === 'aktif')
      .sort((a, b) => (b.tanggal || '').localeCompare(a.tanggal || '') || (b.created_at || '').localeCompare(a.created_at || ''))
      .slice(0, 80)
      .map((n) => {
        const j = jenisMap.get(n.jenis_id);
        return {
          id: n.id,
          nomorFormatted: formatNomorUrut(n.no_urut, j?.pad_digit),
          jenisNama: j?.nama || '',
          jenisKode: (j?.kode || '').toLowerCase(),
          kelompok: (j?.kelompok || '').toLowerCase(),
          klien: (n.klien || '').trim(),
          perihal: (n.perihal || '').trim(),
          tanggal: (n.tanggal || '').slice(0, 10),
        };
      })
      .filter((item) => Boolean(item.jenisKode));
  } catch {
    return [];
  }
}

function doesPenomoranMatchCategory(item: PenomoranQuickPick, category: ScannerCategory): boolean {
  const code = item.jenisKode;
  const name = item.jenisNama.toLowerCase();
  switch (category) {
    case 'Surat Tugas':
      return item.kelompok === 'tugas' || code.includes('surat-tugas') || name.includes('surat tugas');
    case 'Invoice':
      return code === 'invoice' || name.includes('invoice');
    case 'Penawaran':
      return code === 'penawaran' || name.includes('penawaran');
    case 'Kuitansi':
      return code.includes('kuitansi') || code.includes('kwitansi') || name.includes('kuitansi') || name.includes('kwitansi');
    case 'BAP Riksa Uji':
      return code.startsWith('bap-') || code === 'bastp' || name.includes('bap');
    case 'Surat Evaluasi/Permohonan':
      return (
        (code.startsWith('surat-') && !code.includes('surat-tugas')) ||
        code === 'pemberitahuan' ||
        code === 'pernyataan'
      );
    case 'SKP & Legalitas':
      return code === 'sk-dalam-proses' || name.includes('skp');
    case 'Dokumen Klien':
      return code === 'kontrak' || code === 'purchase-order';
    default:
      return false;
  }
}

export default function SaveExportModal({
  isOpen,
  mode,
  initialIntent = 'save',
  pageCount,
  resolveExportBlobs,
  initialMetadata,
  clientSuggestions = [],
  activeUser,
  onSaveArchive,
  onClose,
}: SaveExportModalProps) {
  const [category, setCategory] = useState<ScannerCategory>('Surat Tugas');
  const [documentNumber, setDocumentNumber] = useState('');
  const [partyName, setPartyName] = useState('');
  const [documentDate, setDocumentDate] = useState(() => toWibDate(new Date()));
  const [notes, setNotes] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [namingMode, setNamingMode] = useState<'auto' | 'custom'>('auto');
  const [customFileStem, setCustomFileStem] = useState('');
  const [quickRenameOpen, setQuickRenameOpen] = useState(false);
  const [pageSize, setPageSize] = useState<PdfPageSize>('auto');
  const [quality, setQuality] = useState<PdfQualityPreset>('standard');

  const [penomoranPicks, setPenomoranPicks] = useState<PenomoranQuickPick[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [busyProgress, setBusyProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [pendingNativeShare, setPendingNativeShare] = useState<{
    files: File[];
    title: string;
    text: string;
  } | null>(null);

  const [desktopFallback, setDesktopFallback] = useState<{
    whatsappUrl: string;
    captionCopied: boolean;
    fileName: string;
  } | null>(null);

  const backdropProps = useBackdropDismiss(onClose, !isBusy);

  useEffect(() => {
    if (!isOpen) return;
    const initCat = normalizeScannerCategory(initialMetadata?.category || 'BAP Riksa Uji');
    setCategory(initialMetadata?.category ? initCat : 'BAP Riksa Uji');
    setDocumentNumber(initialMetadata?.documentNumber || '');
    setPartyName(initialMetadata?.partyName || '');
    setDocumentDate(initialMetadata?.documentDate || toWibDate(new Date()));
    setNotes(initialMetadata?.notes || '');
    setTagsText((initialMetadata?.tags || []).join(', '));

    const initCustom = (initialMetadata?.customFileName || '').trim();
    if (initCustom) {
      setNamingMode('custom');
      setCustomFileStem(stripUnderscoresFromFileName(initCustom, 'pdf').replace(/\.pdf$/i, ''));
    } else if (mode === 'quick-export' && initialMetadata?.generatedFileName) {
      setNamingMode('auto');
      setCustomFileStem(
        stripUnderscoresFromFileName(initialMetadata.generatedFileName, 'pdf').replace(/\.pdf$/i, '')
      );
    } else {
      setNamingMode('auto');
      setCustomFileStem('');
    }
    setQuickRenameOpen(false);
    setPageSize(initialMetadata?.exportSettings?.pageSize || 'auto');
    setQuality(initialMetadata?.exportSettings?.quality || 'standard');
    setIsBusy(false);
    setBusyLabel('');
    setBusyProgress(0);
    setErrorMsg(null);
    setSavedNotice(null);
    setPendingNativeShare(null);
    setDesktopFallback(null);
  }, [isOpen, mode, initialMetadata]);

  // Muat saran cepat dari Penomoran (instan dari cache lokal, lalu refresh ringan dari Supabase jika online)
  useEffect(() => {
    if (!isOpen || mode !== 'save-and-export') return;
    const cached = readCachedPenomoranQuickPicks();
    if (cached.length > 0) {
      setPenomoranPicks(cached);
    }
    if (!isSupabaseConfigured || !supabase) return;

    let alive = true;
    (async () => {
      try {
        const [{ data: jenisRows }, { data: nomorRows }] = await Promise.all([
          supabase.from('pn_jenis').select('id, kode, nama, kelompok, pad_digit').eq('aktif', true),
          supabase
            .from('pn_nomor')
            .select('id, jenis_id, no_urut, tanggal, klien, perihal, created_at')
            .eq('status', 'aktif')
            .order('tanggal', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(60),
        ]);
        if (!alive || !Array.isArray(jenisRows) || !Array.isArray(nomorRows)) return;

        const jenisMap = new Map<string, any>();
        jenisRows.forEach((j: any) => jenisMap.set(j.id, j));

        const fresh: PenomoranQuickPick[] = nomorRows
          .map((n: any) => {
            const j = jenisMap.get(n.jenis_id);
            return {
              id: String(n.id),
              nomorFormatted: formatNomorUrut(Number(n.no_urut) || 0, j?.pad_digit),
              jenisNama: String(j?.nama || ''),
              jenisKode: String(j?.kode || '').toLowerCase(),
              kelompok: String(j?.kelompok || '').toLowerCase(),
              klien: String(n.klien || '').trim(),
              perihal: String(n.perihal || '').trim(),
              tanggal: String(n.tanggal || '').slice(0, 10),
            };
          })
          .filter((item) => Boolean(item.jenisKode));

        if (fresh.length > 0) {
          setPenomoranPicks(fresh);
        }
      } catch {
        // Offline / tabel penomoran tidak tersedia -> tetap aman pakai cache/input manual
      }
    })();

    return () => {
      alive = false;
    };
  }, [isOpen, mode]);

  const activeCategoryMeta = useMemo(() => getScannerCategoryMeta(category), [category]);

  const formattedDocNumberPreview = useMemo(
    () => formatScanDocumentNumber(category, documentNumber),
    [category, documentNumber]
  );

  const matchingPenomoranPicks = useMemo(() => {
    const matched = penomoranPicks.filter((p) => doesPenomoranMatchCategory(p, category));
    if (matched.length === 0) return [];
    const q = partyName.trim().toLowerCase();
    if (!q) return matched.slice(0, 5);
    const prioritized = [
      ...matched.filter((m) => m.klien.toLowerCase().includes(q) || m.perihal.toLowerCase().includes(q)),
      ...matched.filter((m) => !m.klien.toLowerCase().includes(q) && !m.perihal.toLowerCase().includes(q)),
    ];
    return prioritized.slice(0, 5);
  }, [penomoranPicks, category, partyName]);

  const autoFileName = useMemo(
    () =>
      buildAutoFileName({
        category,
        documentNumber,
        partyName,
        documentDate,
        notes,
        extension: 'pdf',
      }),
    [category, documentNumber, partyName, documentDate, notes]
  );

  const generatedFileName = useMemo(() => {
    if (mode === 'quick-export') {
      if (quickRenameOpen || customFileStem.trim()) {
        return sanitizeCustomFileName(customFileStem || autoFileName, 'pdf');
      }
      if (initialMetadata?.generatedFileName) {
        return stripUnderscoresFromFileName(initialMetadata.generatedFileName, 'pdf');
      }
      return autoFileName;
    }
    if (namingMode === 'custom') {
      return customFileStem.trim()
        ? sanitizeCustomFileName(customFileStem, 'pdf')
        : autoFileName;
    }
    return autoFileName;
  }, [mode, quickRenameOpen, namingMode, customFileStem, autoFileName, initialMetadata?.generatedFileName]);

  const resolvedTitle = useMemo(() => {
    if (namingMode === 'custom' && customFileStem.trim()) {
      return sanitizeCustomFileName(customFileStem, 'pdf').replace(/\.pdf$/i, '');
    }
    const parts = [activeCategoryMeta.filePrefix];
    if (formattedDocNumberPreview) parts.push(formattedDocNumberPreview);
    if (partyName.trim()) parts.push(partyName.trim());
    if (notes.trim()) parts.push(notes.trim());
    return parts.join(' — ');
  }, [namingMode, customFileStem, activeCategoryMeta.filePrefix, formattedDocNumberPreview, partyName, notes]);

  const parsedTags = useMemo(
    () =>
      Array.from(
        new Set(
          tagsText
            .split(/[,;#]+/)
            .map((t) => t.trim())
            .filter(Boolean)
        )
      ).slice(0, 10),
    [tagsText]
  );

  const estimatedBytes = useMemo(
    () => estimatePdfSizeBytes(pageCount, quality),
    [pageCount, quality]
  );

  if (!isOpen) return null;

  const switchToCustomNaming = () => {
    if (!customFileStem.trim()) {
      setCustomFileStem(autoFileName.replace(/\.pdf$/i, ''));
    }
    setNamingMode('custom');
  };

  const handleApplyPenomoranPick = (pick: PenomoranQuickPick) => {
    setDocumentNumber(pick.nomorFormatted);
    if (pick.klien) setPartyName(pick.klien);
    if (pick.tanggal && /^\d{4}-\d{2}-\d{2}$/.test(pick.tanggal)) {
      setDocumentDate(pick.tanggal);
    }
    if (namingMode === 'custom') {
      const nextAuto = buildAutoFileName({
        category,
        documentNumber: pick.nomorFormatted,
        partyName: pick.klien || partyName,
        documentDate: pick.tanggal || documentDate,
        notes,
        extension: 'pdf',
      });
      setCustomFileStem(nextAuto.replace(/\.pdf$/i, ''));
    }
  };

  const appendToCustomName = (snippet: string) => {
    const cleanSnippet = snippet.replace(/[_<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanSnippet) return;
    setCustomFileStem((prev) => {
      const base = prev.trim();
      if (!base) return cleanSnippet;
      if (base.toLowerCase().includes(cleanSnippet.toLowerCase())) return base;
      return `${base} ${cleanSnippet}`;
    });
  };

  const collectMeta = (): SaveExportMetadataInput => ({
    title: resolvedTitle,
    generatedFileName,
    category,
    documentNumber: formattedDocNumberPreview || undefined,
    customFileName:
      namingMode === 'custom' && customFileStem.trim()
        ? sanitizeCustomFileName(customFileStem, 'pdf')
        : undefined,
    partyName: partyName.trim(),
    documentDate: documentDate || toWibDate(new Date()),
    tags: parsedTags,
    notes: notes.trim(),
    exportSettings: { pageSize, quality },
  });

  const handleOnlySave = async () => {
    if (!onSaveArchive) return;
    setErrorMsg(null);
    setSavedNotice(null);
    setIsBusy(true);
    setBusyProgress(10);
    setBusyLabel('Menyimpan...');
    try {
      await onSaveArchive(collectMeta(), (pct, label) => {
        setBusyProgress(pct);
        setBusyLabel(label);
      });
      setBusyProgress(100);
      setSavedNotice('Tersimpan di arsip.');
      setTimeout(() => onClose(), 380);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan arsip.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportPdf = async (action: 'download' | 'whatsapp') => {
    setErrorMsg(null);
    setSavedNotice(null);
    setPendingNativeShare(null);
    setDesktopFallback(null);
    setIsBusy(true);
    setBusyProgress(5);

    try {
      const meta = collectMeta();
      let readyBlobs: Blob[];

      if (mode === 'save-and-export' && onSaveArchive) {
        readyBlobs = await onSaveArchive(meta, (pct, label) => {
          setBusyProgress(Math.round(pct * 0.55));
          setBusyLabel(label);
        });
      } else {
        readyBlobs = await resolveExportBlobs(meta.exportSettings.quality, (pct, label) => {
          setBusyProgress(Math.round(pct * 0.5));
          setBusyLabel(label);
        });
      }

      const { blob: pdfBlob, sizeBytes } = await buildCleanPdfBlob({
        pageBlobs: readyBlobs,
        settings: meta.exportSettings,
        title: meta.title,
        author: activeUser || 'AksaraSync',
        onProgress: (pct, label) => {
          setBusyProgress(55 + Math.round(pct * 0.45));
          setBusyLabel(label);
        },
      });

      if (action === 'download') {
        downloadBlobFile(pdfBlob, meta.generatedFileName);
        setSavedNotice(`PDF diunduh (${formatBytesCompact(sizeBytes)}).`);
        return;
      }

      const pdfFile = new File([pdfBlob], meta.generatedFileName, { type: 'application/pdf' });
      const captionText = buildWhatsappCaption({
        category: meta.category,
        partyName: meta.partyName,
        documentDate: meta.documentDate,
        notes: meta.notes,
        pageCount: readyBlobs.length,
        fileName: meta.generatedFileName,
      });

      const outcome = await shareFilesToWhatsApp({
        files: [pdfFile],
        title: meta.title,
        captionText,
        fallbackDownloadBlob: pdfBlob,
        fallbackFileName: meta.generatedFileName,
      });

      if (outcome.status === 'shared') {
        setSavedNotice('Berhasil diteruskan ke WhatsApp.');
      } else if (outcome.status === 'needs-gesture') {
        setPendingNativeShare({
          files: outcome.files,
          title: outcome.title,
          text: outcome.text,
        });
      } else if (outcome.status === 'desktop-fallback') {
        setDesktopFallback({
          whatsappUrl: outcome.whatsappUrl,
          captionCopied: outcome.captionCopied,
          fileName: outcome.fileName,
        });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyiapkan PDF.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportJpg = async () => {
    setErrorMsg(null);
    setSavedNotice(null);
    setIsBusy(true);
    try {
      const meta = collectMeta();
      const readyBlobs =
        mode === 'save-and-export' && onSaveArchive
          ? await onSaveArchive(meta, (pct, label) => {
              setBusyProgress(Math.round(pct * 0.55));
              setBusyLabel(label);
            })
          : await resolveExportBlobs(meta.exportSettings.quality);

      const res = await exportPagesAsJpg({
        pageBlobs: readyBlobs,
        baseFileName: meta.generatedFileName,
        quality: meta.exportSettings.quality,
        onProgress: (pct, label) => {
          setBusyProgress(55 + Math.round(pct * 0.45));
          setBusyLabel(label);
        },
      });
      setSavedNotice(`JPG diunduh: ${res.fileName}`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal ekspor JPG.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDirectIosShareTap = async () => {
    if (!pendingNativeShare) return;
    const res = await triggerDirectNativeShare(pendingNativeShare);
    if (res === 'shared') {
      setPendingNativeShare(null);
      setSavedNotice('Berhasil dibagikan.');
    } else if (res === 'failed') {
      const f = pendingNativeShare.files[0];
      if (f) downloadBlobFile(f, f.name);
      setDesktopFallback({
        whatsappUrl: `https://wa.me/?text=${encodeURIComponent(pendingNativeShare.text)}`,
        captionCopied: false,
        fileName: f?.name || generatedFileName,
      });
      setPendingNativeShare(null);
    }
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-slate-900/55 overflow-y-auto flex items-start sm:items-center justify-center p-2.5 sm:p-4"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header Ringkas */}
        <div className="px-4 py-3 sm:px-5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FolderArchive className="h-4.5 w-4.5 text-emerald-600 shrink-0" />
            <h3 className="text-sm sm:text-base font-extrabold text-slate-800 truncate">
              {mode === 'quick-export' ? 'Ekspor & Kirim' : 'Simpan & Kirim'}
            </h3>
            <span className="text-[11px] font-bold text-slate-500">· {pageCount} hal</span>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-slate-200 text-slate-500 cursor-pointer disabled:opacity-40"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {mode === 'save-and-export' && (
            <div className="space-y-3">
              {/* Toggle Opsi Cepat Penamaan File */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">
                  Opsi Penamaan File
                </span>
                <div className="inline-flex bg-slate-100 border border-slate-200 p-0.5 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setNamingMode('auto')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition-colors ${
                      namingMode === 'auto'
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Format Otomatis
                  </button>
                  <button
                    type="button"
                    onClick={switchToCustomNaming}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition-colors flex items-center gap-1 ${
                      namingMode === 'custom'
                        ? 'bg-slate-800 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Edit3 className="h-3 w-3" />
                    <span>Nama Sendiri</span>
                  </button>
                </div>
              </div>

              {/* Kategori Berdiri Sendiri (Sesuai Penomoran: Surat Tugas, Invoice, Penawaran, Kuitansi, dll.) */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
                  Jenis Dokumen
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {SCANNER_CATEGORIES.map((cat) => {
                    const active = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setCategory(cat.id)}
                        className={`text-left px-2.5 py-2 rounded-xl border text-[11.5px] sm:text-xs font-bold cursor-pointer flex items-center gap-1.5 transition-colors ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                            : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        <span className={`h-2 w-2 rounded-full shrink-0 ${active ? 'bg-white' : cat.dotClass}`} />
                        <span className="truncate">{cat.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Saran Cepat 1-Tap dari Penomoran (otomatis tampil bila ada data cocok untuk jenis ini) */}
              {matchingPenomoranPicks.length > 0 && (
                <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-extrabold text-emerald-800 flex items-center gap-1">
                      <Sparkles className="h-3 w-3 text-emerald-600 shrink-0" />
                      <span>Isi cepat dari Penomoran ({activeCategoryMeta.shortLabel})</span>
                    </span>
                    <span className="text-[10px] font-semibold text-emerald-700/80">1 ketuk</span>
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
                    {matchingPenomoranPicks.map((pick) => (
                      <button
                        key={pick.id}
                        type="button"
                        onClick={() => handleApplyPenomoranPick(pick)}
                        className="shrink-0 text-left px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-100/70 border border-emerald-200 text-[11px] font-bold text-slate-700 cursor-pointer active:scale-95 transition-colors max-w-[230px]"
                        title={`${pick.jenisNama} ${pick.nomorFormatted} — ${pick.klien || pick.perihal} (${pick.tanggal})`}
                      >
                        <span className="text-emerald-700 font-mono font-extrabold">#{pick.nomorFormatted}</span>
                        {pick.klien && <span className="ml-1 truncate">· {pick.klien}</span>}
                        {pick.tanggal && <span className="ml-1 text-[10px] text-slate-400 font-normal">({pick.tanggal})</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {namingMode === 'custom' ? (
                /* MODE NAMA FILE SENDIRI (OPSIONAL) */
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Edit3 className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Nama File Sendiri (Opsional)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomFileStem('');
                        setNamingMode('auto');
                      }}
                      className="text-[10.5px] font-bold text-slate-500 hover:text-emerald-700 flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Kembali ke Otomatis</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 bg-white border border-slate-300 focus-within:border-emerald-500 rounded-xl px-3 py-1.5">
                    <input
                      type="text"
                      value={customFileStem}
                      onChange={(e) => setCustomFileStem(e.target.value)}
                      placeholder={`Contoh: ${autoFileName.replace(/\.pdf$/i, '')}`}
                      className="flex-1 min-w-0 bg-transparent py-1 text-base sm:text-xs font-semibold text-slate-800 focus:outline-none"
                    />
                    {customFileStem && (
                      <button
                        type="button"
                        onClick={() => setCustomFileStem('')}
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                        title="Kosongkan nama"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <span className="text-[11px] font-mono font-extrabold text-slate-400 shrink-0">.pdf</span>
                  </div>

                  {/* Chip sisip cepat untuk menamakan file sendiri */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-bold text-slate-400">Sisip cepat:</span>
                    <button
                      type="button"
                      onClick={() => appendToCustomName(activeCategoryMeta.filePrefix)}
                      className="text-[10.5px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 cursor-pointer"
                    >
                      + {activeCategoryMeta.filePrefix}
                    </button>
                    {formattedDocNumberPreview && (
                      <button
                        type="button"
                        onClick={() => appendToCustomName(formattedDocNumberPreview)}
                        className="text-[10.5px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 cursor-pointer"
                      >
                        + {formattedDocNumberPreview}
                      </button>
                    )}
                    {partyName.trim() && (
                      <button
                        type="button"
                        onClick={() => appendToCustomName(partyName.trim())}
                        className="text-[10.5px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 cursor-pointer max-w-[180px] truncate"
                      >
                        + {partyName.trim()}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => appendToCustomName(documentDate || toWibDate(new Date()))}
                      className="text-[10.5px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 cursor-pointer"
                    >
                      + {documentDate || toWibDate(new Date())}
                    </button>
                  </div>

                  {/* Perusahaan opsional untuk arsip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-slate-200/70">
                    <div className="sm:col-span-2">
                      <input
                        type="text"
                        list="aksara-scanner-clients-datalist"
                        value={partyName}
                        onChange={(e) => setPartyName(e.target.value)}
                        placeholder="Perusahaan / Pihak (opsional untuk arsip)"
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-base sm:text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <input
                        type="date"
                        value={documentDate}
                        onChange={(e) => setDocumentDate(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-base sm:text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                /* MODE FORMAT OTOMATIS (SERAGAM SURAT TUGAS TANPA UNDERSCORE) */
                <div className="space-y-2.5">
                  {/* Nomor Urut & Perusahaan */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-4 space-y-1">
                      <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center justify-between gap-1">
                        <span className="flex items-center gap-1">
                          <Hash className="h-3.5 w-3.5 text-emerald-600" />
                          <span>No. Urut</span>
                        </span>
                        {formattedDocNumberPreview && formattedDocNumberPreview !== documentNumber.trim() && (
                          <span className="text-[10px] font-mono text-emerald-700 font-bold">
                            → {formattedDocNumberPreview}
                          </span>
                        )}
                      </label>
                      <input
                        type="text"
                        inputMode={activeCategoryMeta.padDigit ? 'numeric' : 'text'}
                        value={documentNumber}
                        onChange={(e) => setDocumentNumber(e.target.value)}
                        placeholder={activeCategoryMeta.numberPlaceholder || 'Opsional'}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div className="sm:col-span-8 space-y-1">
                      <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                        <Building2 className="h-3.5 w-3.5 text-emerald-600" />
                        <span>Perusahaan / Pihak</span>
                      </label>
                      <input
                        type="text"
                        list="aksara-scanner-clients-datalist"
                        value={partyName}
                        onChange={(e) => setPartyName(e.target.value)}
                        placeholder="Contoh: PT Indofood CBP Sukses Makmur Tbk"
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>

                  {/* Tanggal, Catatan, & Tag */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-4 space-y-1">
                      <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 text-emerald-600" />
                        <span>Tanggal</span>
                      </label>
                      <input
                        type="date"
                        value={documentDate}
                        onChange={(e) => setDocumentDate(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div className="sm:col-span-5 space-y-1">
                      <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
                        Catatan (Opsional)
                      </label>
                      <input
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Mis: Crane 10T / Rev 1 / Termin 1"
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div className="sm:col-span-3 space-y-1">
                      <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                        <Tag className="h-3.5 w-3.5 text-emerald-600" />
                        <span>Tag</span>
                      </label>
                      <input
                        type="text"
                        value={tagsText}
                        onChange={(e) => setTagsText(e.target.value)}
                        placeholder="Opsional"
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                </div>
              )}

              {clientSuggestions.length > 0 && (
                <datalist id="aksara-scanner-clients-datalist">
                  {clientSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              )}

              {/* Live Preview Nama File (Selalu tanpa underscore) */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-emerald-600 shrink-0" />
                  <div className="min-w-0">
                    <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400 block leading-none">
                      Hasil Nama File (Tanpa Underscore)
                    </span>
                    <p className="text-xs font-bold text-slate-800 truncate mt-0.5" title={generatedFileName}>
                      {generatedFileName}
                    </p>
                  </div>
                </div>
                {namingMode === 'auto' && (
                  <button
                    type="button"
                    onClick={switchToCustomNaming}
                    className="shrink-0 text-[10.5px] font-bold px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 cursor-pointer flex items-center gap-1"
                    title="Ubah nama file secara manual"
                  >
                    <Edit3 className="h-3 w-3" />
                    <span>Ubah</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {mode === 'quick-export' && (
            <div className="space-y-2">
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-emerald-600 shrink-0" />
                  <p className="text-xs font-bold text-slate-800 truncate" title={generatedFileName}>
                    {generatedFileName}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setQuickRenameOpen((prev) => !prev)}
                    className="text-[10.5px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 cursor-pointer flex items-center gap-1"
                  >
                    <Edit3 className="h-3 w-3" />
                    <span>{quickRenameOpen ? 'Selesai' : 'Ubah Nama'}</span>
                  </button>
                  <span className="text-[11px] font-extrabold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-lg">
                    {pageCount} Hal
                  </span>
                </div>
              </div>
              {quickRenameOpen && (
                <div className="flex items-center gap-1.5 bg-white border border-slate-300 focus-within:border-emerald-500 rounded-xl px-3 py-1.5">
                  <input
                    type="text"
                    value={customFileStem}
                    onChange={(e) => setCustomFileStem(e.target.value)}
                    placeholder="Ketik nama file tanpa underscore..."
                    className="flex-1 min-w-0 bg-transparent py-1 text-base sm:text-xs font-semibold text-slate-800 focus:outline-none"
                  />
                  <span className="text-[11px] font-mono font-extrabold text-slate-400 shrink-0">.pdf</span>
                </div>
              )}
            </div>
          )}

          {/* Pengaturan PDF */}
          <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">
                Format PDF
              </span>
              <span className="text-[11px] font-mono font-bold text-emerald-700">
                ~{formatBytesCompact(estimatedBytes)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {PDF_PAGE_SIZE_PRESETS.map((sz) => {
                const active = pageSize === sz.id;
                return (
                  <button
                    key={sz.id}
                    type="button"
                    onClick={() => setPageSize(sz.id)}
                    className={`px-2.5 py-2 rounded-xl border text-center cursor-pointer ${
                      active
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-xs font-extrabold block">{sz.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {PDF_QUALITY_PRESETS.map((q) => {
                const active = quality === q.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setQuality(q.id)}
                    className={`px-2.5 py-2 rounded-xl border text-center cursor-pointer ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50/50'
                    }`}
                  >
                    <span className="text-xs font-extrabold block">{q.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {isBusy && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-800">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{busyLabel || 'Memproses...'}</span>
                </span>
                <span className="font-mono">{busyProgress}%</span>
              </div>
              <div className="h-1.5 bg-emerald-200/70 rounded-full overflow-hidden">
                <div className="h-full bg-emerald-600 transition-all duration-150" style={{ width: `${busyProgress}%` }} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {savedNotice && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {pendingNativeShare && (
            <button
              type="button"
              onClick={handleDirectIosShareTap}
              className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black px-4 py-3 rounded-xl shadow cursor-pointer active:scale-95"
            >
              <Send className="h-4 w-4" />
              <span>Ketuk untuk Kirim ke WhatsApp</span>
            </button>
          )}

          {desktopFallback && (
            <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs font-bold text-sky-900 flex items-center gap-1.5">
                <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>PDF diunduh{desktopFallback.captionCopied ? ' · teks disalin' : ''}</span>
              </p>
              <a
                href={desktopFallback.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl shrink-0"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Buka WhatsApp Web</span>
              </a>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleExportPdf('download')}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleExportJpg}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-40"
            >
              <FileImage className="h-3.5 w-3.5" />
              <span>JPG</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {mode === 'save-and-export' && onSaveArchive && (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleOnlySave}
                className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-40 active:scale-95 ${
                  initialIntent === 'save'
                    ? 'bg-slate-800 hover:bg-slate-900 text-white'
                    : 'bg-white hover:bg-slate-100 text-slate-800 border border-slate-300'
                }`}
              >
                <Save className="h-3.5 w-3.5" />
                <span>Simpan</span>
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleExportPdf('whatsapp')}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-40 active:scale-95"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Kirim WA</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
