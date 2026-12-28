/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  Check,
  Download,
  ExternalLink,
  FileImage,
  FileText,
  FolderArchive,
  Loader2,
  Save,
  Send,
  Tag,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  SCANNER_CATEGORIES,
  type PdfExportSettings,
  type PdfPageSize,
  type PdfQualityPreset,
  type ScannerCategory,
} from '../../types/scanner';
import { buildAutoFileName, formatBytesCompact } from '../../lib/scanner/scannerDb';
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
import { toWibDate } from '../../lib/dateUtils';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';

export interface SaveExportMetadataInput {
  title: string;
  generatedFileName: string;
  category: ScannerCategory;
  partyName: string;
  documentDate: string;
  tags: string[];
  notes: string;
  exportSettings: PdfExportSettings;
}

interface SaveExportModalProps {
  isOpen: boolean;
  mode: 'save-and-export' | 'quick-export';
  initialIntent?: 'save' | 'whatsapp';
  pageBlobs: Blob[];
  initialMetadata?: Partial<SaveExportMetadataInput>;
  clientSuggestions?: string[];
  activeUser?: string | null;
  onSaveArchive?: (meta: SaveExportMetadataInput) => Promise<void>;
  onClose: () => void;
}

export default function SaveExportModal({
  isOpen,
  mode,
  initialIntent = 'save',
  pageBlobs,
  initialMetadata,
  clientSuggestions = [],
  activeUser,
  onSaveArchive,
  onClose,
}: SaveExportModalProps) {
  const [category, setCategory] = useState<ScannerCategory>('BAP Riksa Uji');
  const [partyName, setPartyName] = useState('');
  const [documentDate, setDocumentDate] = useState(() => toWibDate(new Date()));
  const [notes, setNotes] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [pageSize, setPageSize] = useState<PdfPageSize>('auto');
  const [quality, setQuality] = useState<PdfQualityPreset>('wa');

  const [isBusy, setIsBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [busyProgress, setBusyProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Khusus iOS Safari bila jeda generate PDF membatalkan user-gesture Web Share
  const [pendingNativeShare, setPendingNativeShare] = useState<{
    files: File[];
    title: string;
    text: string;
  } | null>(null);

  // Khusus Desktop / browser tanpa Web Share Files
  const [desktopFallback, setDesktopFallback] = useState<{
    whatsappUrl: string;
    captionCopied: boolean;
    fileName: string;
  } | null>(null);

  const backdropProps = useBackdropDismiss(onClose, !isBusy);

  useEffect(() => {
    if (!isOpen) return;
    setCategory(initialMetadata?.category || 'BAP Riksa Uji');
    setPartyName(initialMetadata?.partyName || '');
    setDocumentDate(initialMetadata?.documentDate || toWibDate(new Date()));
    setNotes(initialMetadata?.notes || '');
    setTagsText((initialMetadata?.tags || []).join(', '));
    setCustomTitle(initialMetadata?.title || '');
    setPageSize(initialMetadata?.exportSettings?.pageSize || 'auto');
    setQuality(initialMetadata?.exportSettings?.quality || 'wa');
    setIsBusy(false);
    setBusyLabel('');
    setBusyProgress(0);
    setErrorMsg(null);
    setSavedNotice(null);
    setPendingNativeShare(null);
    setDesktopFallback(null);
  }, [isOpen, initialMetadata]);

  const generatedFileName = useMemo(
    () =>
      buildAutoFileName({
        category,
        partyName,
        documentDate,
        notes,
        extension: 'pdf',
      }),
    [category, partyName, documentDate, notes]
  );

  const resolvedTitle = useMemo(() => {
    if (customTitle.trim()) return customTitle.trim();
    const parts = [category];
    if (partyName.trim()) parts.push(partyName.trim());
    if (notes.trim()) parts.push(notes.trim());
    return parts.join(' — ');
  }, [customTitle, category, partyName, notes]);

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
    () => estimatePdfSizeBytes(pageBlobs.length, quality),
    [pageBlobs.length, quality]
  );

  if (!isOpen) return null;

  const collectMeta = (): SaveExportMetadataInput => ({
    title: resolvedTitle,
    generatedFileName,
    category,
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
    setBusyLabel('Menyimpan ke arsip lokal...');
    setBusyProgress(50);
    try {
      await onSaveArchive(collectMeta());
      setBusyProgress(100);
      setSavedNotice('Dokumen berhasil disimpan ke Arsip Lokal.');
      setTimeout(() => onClose(), 450);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan arsip lokal.');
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
      if (mode === 'save-and-export' && onSaveArchive) {
        setBusyLabel('Menyimpan ke arsip lokal...');
        await onSaveArchive(meta);
        setSavedNotice('Tersimpan di Arsip Lokal.');
      }

      const { blob: pdfBlob, sizeBytes } = await buildCleanPdfBlob({
        pageBlobs,
        settings: meta.exportSettings,
        title: meta.title,
        author: activeUser || 'AksaraSync',
        onProgress: (pct, label) => {
          setBusyProgress(pct);
          setBusyLabel(label);
        },
      });

      if (action === 'download') {
        downloadBlobFile(pdfBlob, meta.generatedFileName);
        setSavedNotice(
          `PDF bersih diunduh (${formatBytesCompact(sizeBytes)} · ${pageBlobs.length} halaman).`
        );
        return;
      }

      // Action: Kirim ke WhatsApp
      const pdfFile = new File([pdfBlob], meta.generatedFileName, { type: 'application/pdf' });
      const captionText = buildWhatsappCaption({
        category: meta.category,
        partyName: meta.partyName,
        documentDate: meta.documentDate,
        notes: meta.notes,
        pageCount: pageBlobs.length,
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
        setSavedNotice('Berhasil diteruskan ke menu Share / WhatsApp.');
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
      if (mode === 'save-and-export' && onSaveArchive) {
        setBusyLabel('Menyimpan ke arsip lokal...');
        await onSaveArchive(meta);
      }
      const res = await exportPagesAsJpg({
        pageBlobs,
        baseFileName: meta.generatedFileName,
        quality: meta.exportSettings.quality,
        onProgress: (pct, label) => {
          setBusyProgress(pct);
          setBusyLabel(label);
        },
      });
      setSavedNotice(`Ekspor JPG selesai: ${res.fileName}`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengekspor JPG.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDirectIosShareTap = async () => {
    if (!pendingNativeShare) return;
    const res = await triggerDirectNativeShare(pendingNativeShare);
    if (res === 'shared') {
      setPendingNativeShare(null);
      setSavedNotice('File berhasil dibagikan!');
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
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs overflow-y-auto flex items-start sm:items-center justify-center p-2.5 sm:p-4"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="px-4 py-3.5 sm:px-5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-700 shrink-0">
              <FolderArchive className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-800 truncate">
                {mode === 'quick-export' ? 'Ekspor PDF & Kirim WhatsApp' : 'Simpan Arsip & Kirim Dokumen'}
              </h3>
              <p className="text-[11px] text-slate-500 font-medium truncate">
                {pageBlobs.length} halaman · PDF bersih 100% tanpa watermark
              </p>
            </div>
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

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* Metadata Form (tampil penuh di mode save-and-export, ringkas di quick-export) */}
          {mode === 'save-and-export' && (
            <div className="space-y-3.5">
              {/* Kategori Kantor */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
                  1. Kategori Dokumen Kantor
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {SCANNER_CATEGORIES.map((cat) => {
                    const active = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setCategory(cat.id)}
                        className={`text-left px-2.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            active ? 'bg-white' : cat.dotClass
                          }`}
                        />
                        <span className="truncate">{cat.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Nama Perusahaan / Pihak & Tanggal */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                    <Building2 className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Nama Perusahaan / Pihak</span>
                  </label>
                  <input
                    type="text"
                    list="aksara-scanner-clients-datalist"
                    value={partyName}
                    onChange={(e) => setPartyName(e.target.value)}
                    placeholder="Contoh: PT Maju Jaya Sentosa"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-emerald-500"
                  />
                  {clientSuggestions.length > 0 && (
                    <datalist id="aksara-scanner-clients-datalist">
                      {clientSuggestions.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Tanggal Dokumen</span>
                  </label>
                  <input
                    type="date"
                    value={documentDate}
                    onChange={(e) => setDocumentDate(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Catatan Singkat & Tag */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
                    Catatan Singkat (Masuk ke Nama File)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Mis: Crane 10T / TTD Basah / Termin 1"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                    <Tag className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Tag Opsional (pisahkan koma)</span>
                  </label>
                  <input
                    type="text"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="Mis: PAA, urgent, arsip-2026"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Pratinjau Nama File Otomatis */}
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-extrabold text-emerald-700 uppercase tracking-wider block">
                    Nama File Otomatis
                  </span>
                  <p className="text-xs font-mono font-bold text-slate-800 truncate mt-0.5">
                    {generatedFileName}
                  </p>
                </div>
                <FileText className="h-4.5 w-4.5 text-emerald-600 shrink-0" />
              </div>
            </div>
          )}

          {mode === 'quick-export' && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider block">
                  File Arsip
                </span>
                <p className="text-xs font-mono font-bold text-slate-800 truncate mt-0.5">
                  {generatedFileName}
                </p>
              </div>
              <span className="text-[11px] font-extrabold bg-emerald-100 text-emerald-800 px-2.5 py-1 rounded-lg shrink-0">
                {pageBlobs.length} Hal
              </span>
            </div>
          )}

          {/* Pengaturan Ukuran Halaman & Kualitas PDF */}
          <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">
                Pengaturan PDF Tanpa Watermark
              </span>
              <span className="text-[11px] font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                Estimasi ~{formatBytesCompact(estimatedBytes)}
              </span>
            </div>

            {/* Ukuran Halaman */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                Ukuran Halaman
              </span>
              <div className="grid grid-cols-3 gap-2">
                {PDF_PAGE_SIZE_PRESETS.map((sz) => {
                  const active = pageSize === sz.id;
                  return (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => setPageSize(sz.id)}
                      className={`px-2.5 py-2 rounded-xl border text-center transition-all cursor-pointer ${
                        active
                          ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span className="text-xs font-extrabold block">{sz.label}</span>
                      <span className={`text-[9.5px] block mt-0.5 ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                        {sz.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Kualitas / Kompresi */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                Kualitas &amp; Ukuran File
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {PDF_QUALITY_PRESETS.map((q) => {
                  const active = quality === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setQuality(q.id)}
                      className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50/50'
                      }`}
                    >
                      <span className="text-xs font-extrabold block">{q.label}</span>
                      <span className={`text-[10px] block mt-0.5 leading-snug ${active ? 'text-emerald-100' : 'text-slate-500'}`}>
                        {q.shortDesc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Progress Bar */}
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
                <div
                  className="h-full bg-emerald-600 transition-all duration-200"
                  style={{ width: `${busyProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Error Banner */}
          {errorMsg && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Saved / Success Notice */}
          {savedNotice && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {/* iOS 1-Tap Native Share Continuation Banner */}
          {pendingNativeShare && (
            <div className="bg-emerald-600 text-white rounded-2xl p-4 space-y-2.5 shadow-md">
              <p className="text-xs font-bold leading-relaxed">
                PDF bersih sudah siap! Ketuk tombol di bawah untuk langsung membuka menu Share HP dan pilih WhatsApp:
              </p>
              <button
                type="button"
                onClick={handleDirectIosShareTap}
                className="w-full flex items-center justify-center gap-2 bg-white text-emerald-800 hover:bg-emerald-50 text-xs font-black px-4 py-2.5 rounded-xl shadow cursor-pointer active:scale-95"
              >
                <Send className="h-4 w-4" />
                <span>File Siap · Ketuk untuk Kirim ke WhatsApp</span>
              </button>
            </div>
          )}

          {/* Desktop Fallback Banner (Download PDF + Pintasan WhatsApp Web) */}
          {desktopFallback && (
            <div className="bg-sky-50 border border-sky-200 rounded-2xl p-3.5 space-y-2.5">
              <div className="space-y-0.5">
                <p className="text-xs font-extrabold text-sky-900 flex items-center gap-1.5">
                  <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>PDF berhasil diunduh: {desktopFallback.fileName}</span>
                </p>
                <p className="text-[11px] text-sky-800 font-medium leading-relaxed">
                  Browser desktop belum mendukung kirim lampiran otomatis ke WhatsApp.
                  {desktopFallback.captionCopied
                    ? ' Keterangan dokumen sudah disalin ke clipboard — tinggal buka WhatsApp Web lalu lampirkan file PDF yang baru diunduh.'
                    : ' Buka WhatsApp Web lalu tarik file PDF yang baru diunduh ke chat tujuan.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={desktopFallback.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl shadow-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Buka WhatsApp Web</span>
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Footer Action Buttons */}
        <div className="px-4 py-3.5 sm:px-5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleExportPdf('download')}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 text-slate-600" />
              <span>Unduh PDF</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleExportJpg}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-40"
            >
              <FileImage className="h-3.5 w-3.5 text-slate-600" />
              <span>Ekspor JPG</span>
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
                    ? 'bg-slate-800 hover:bg-slate-900 text-white shadow-sm'
                    : 'bg-white hover:bg-slate-100 text-slate-800 border border-slate-300'
                }`}
              >
                <Save className="h-3.5 w-3.5" />
                <span>Simpan Arsip</span>
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleExportPdf('whatsapp')}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-md cursor-pointer disabled:opacity-40 active:scale-95"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{mode === 'save-and-export' ? 'Simpan & Kirim WA' : 'Kirim ke WhatsApp'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
