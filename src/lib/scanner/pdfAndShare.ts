/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import PizZip from 'pizzip';
import { saveAs } from 'file-saver';
import { encodePageForPdfPreset } from './cvClient';
import { safeFormatDate } from '../dateUtils';
import type {
  PdfExportSettings,
  PdfPageSize,
  PdfQualityPreset,
  ScannerCategory,
} from '../../types/scanner';

export interface PdfQualityMeta {
  id: PdfQualityPreset;
  label: string;
  shortDesc: string;
  maxLongSide: number;
  initialQuality: number;
  targetMaxBytes?: number;
  estimatedKbPerPage: number;
}

export const PDF_QUALITY_PRESETS: PdfQualityMeta[] = [
  {
    id: 'wa',
    label: 'Ringan WA',
    shortDesc: '~220–340 KB/hal · cepat dikirim di WhatsApp',
    maxLongSide: 1750,
    initialQuality: 0.8,
    targetMaxBytes: 340 * 1024,
    estimatedKbPerPage: 270,
  },
  {
    id: 'standard',
    label: 'Standar',
    shortDesc: '~380–600 KB/hal · tajam untuk dokumen & WA',
    maxLongSide: 2050,
    initialQuality: 0.86,
    estimatedKbPerPage: 470,
  },
  {
    id: 'hd',
    label: 'HD (Cetak)',
    shortDesc: 'Resolusi tinggi ~300 DPI untuk cetak & legalitas',
    maxLongSide: 2480,
    initialQuality: 0.92,
    estimatedKbPerPage: 920,
  },
];

export const PDF_PAGE_SIZE_PRESETS: Array<{ id: PdfPageSize; label: string; desc: string }> = [
  { id: 'auto', label: 'Auto-Fit', desc: 'Sesuai rasio asli tiap halaman' },
  { id: 'a4', label: 'A4', desc: '210 × 297 mm' },
  { id: 'f4', label: 'Folio / F4', desc: '215 × 330 mm' },
];

export function getQualityPresetMeta(id: PdfQualityPreset): PdfQualityMeta {
  return PDF_QUALITY_PRESETS.find((q) => q.id === id) || PDF_QUALITY_PRESETS[0];
}

export function estimatePdfSizeBytes(pageCount: number, quality: PdfQualityPreset): number {
  const meta = getQualityPresetMeta(quality);
  return Math.max(1, pageCount) * meta.estimatedKbPerPage * 1024;
}

function getPaperDimensionsMm(
  pageSize: PdfPageSize,
  imgWidth: number,
  imgHeight: number
): { pageW: number; pageH: number; orientation: 'p' | 'l'; marginMm: number } {
  const isLandscape = imgWidth > imgHeight * 1.04;
  const orientation: 'p' | 'l' = isLandscape ? 'l' : 'p';

  if (pageSize === 'a4') {
    return isLandscape
      ? { pageW: 297, pageH: 210, orientation, marginMm: 4 }
      : { pageW: 210, pageH: 297, orientation, marginMm: 4 };
  }

  if (pageSize === 'f4') {
    return isLandscape
      ? { pageW: 330, pageH: 215, orientation, marginMm: 4 }
      : { pageW: 215, pageH: 330, orientation, marginMm: 4 };
  }

  // Auto-Fit: pertahankan rasio persis halaman hasil scan tanpa tepi putih berlebih
  const ratio = imgHeight / Math.max(1, imgWidth);
  if (isLandscape) {
    const pageH = 210;
    const pageW = Math.max(80, Math.min(420, pageH / Math.max(0.25, ratio)));
    return { pageW, pageH, orientation: 'l', marginMm: 0 };
  }
  const pageW = 210;
  const pageH = Math.max(80, Math.min(460, pageW * ratio));
  return { pageW, pageH, orientation: 'p', marginMm: 0 };
}

/**
 * Merakit banyak halaman gambar menjadi 1 file PDF bersih TANPA WATERMARK menggunakan jsPDF.
 */
export async function buildCleanPdfBlob(params: {
  pageBlobs: Blob[];
  settings: PdfExportSettings;
  title?: string;
  author?: string;
  onProgress?: (pct: number, label: string) => void;
}): Promise<{ blob: Blob; sizeBytes: number; pageSizesBytes: number[] }> {
  const { pageBlobs, settings, title, author, onProgress } = params;
  if (!pageBlobs || pageBlobs.length === 0) {
    throw new Error('Minimal harus ada 1 halaman untuk membuat PDF.');
  }

  onProgress?.(5, 'Memuat modul PDF...');
  const { jsPDF } = await import('jspdf');
  const qMeta = getQualityPresetMeta(settings.quality);

  let doc: InstanceType<typeof jsPDF> | null = null;
  const pageSizesBytes: number[] = [];

  for (let i = 0; i < pageBlobs.length; i++) {
    const pct = 10 + Math.round(((i + 0.5) / pageBlobs.length) * 80);
    onProgress?.(pct, `Memproses halaman ${i + 1} dari ${pageBlobs.length}...`);

    const encoded = await encodePageForPdfPreset(
      pageBlobs[i],
      qMeta.maxLongSide,
      qMeta.initialQuality,
      qMeta.targetMaxBytes
    );
    pageSizesBytes.push(encoded.sizeBytes);

    const { pageW, pageH, orientation, marginMm } = getPaperDimensionsMm(
      settings.pageSize,
      encoded.width,
      encoded.height
    );

    if (!doc) {
      doc = new jsPDF({
        orientation,
        unit: 'mm',
        format: [pageW, pageH],
        compress: true,
      });
      doc.setProperties({
        title: title || 'Dokumen Scan AksaraSync',
        subject: 'Arsip Digital Kantor',
        author: author || 'AksaraSync',
        creator: 'AksaraSync Document Scanner',
      });
    } else {
      doc.addPage([pageW, pageH], orientation);
    }

    // Fit gambar ke dalam area cetak tanpa distorsi rasio
    const availW = Math.max(10, pageW - marginMm * 2);
    const availH = Math.max(10, pageH - marginMm * 2);
    const imgRatio = encoded.width / Math.max(1, encoded.height);
    const boxRatio = availW / availH;

    let drawW = availW;
    let drawH = availH;
    if (imgRatio > boxRatio) {
      drawW = availW;
      drawH = availW / imgRatio;
    } else {
      drawH = availH;
      drawW = availH * imgRatio;
    }

    const x = (pageW - drawW) * 0.5;
    const y = (pageH - drawH) * 0.5;

    doc.addImage(encoded.bytes, 'JPEG', x, y, drawW, drawH, undefined, 'FAST');
  }

  onProgress?.(95, 'Menyusun file PDF bersih...');
  const pdfBlob = doc!.output('blob');
  onProgress?.(100, 'PDF siap digunakan.');

  return {
    blob: pdfBlob,
    sizeBytes: pdfBlob.size,
    pageSizesBytes,
  };
}

/**
 * Ekspor halaman sebagai gambar JPG:
 * - 1 halaman: langsung unduh .jpg
 * - >1 halaman: kemas semua halaman JPG rapi ke 1 file .zip agar browser tidak memblokir multiple download
 */
export async function exportPagesAsJpg(params: {
  pageBlobs: Blob[];
  baseFileName: string; // tanpa ekstensi atau berakhiran .pdf
  quality: PdfQualityPreset;
  onProgress?: (pct: number, label: string) => void;
}): Promise<{ fileName: string; count: number }> {
  const { pageBlobs, baseFileName, quality, onProgress } = params;
  if (!pageBlobs.length) {
    throw new Error('Tidak ada halaman untuk diekspor.');
  }

  const stem =
    baseFileName
      .replace(/\.(pdf|jpg|jpeg|zip)$/i, '')
      .replace(/[_<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Dokumen Scan';
  const qMeta = getQualityPresetMeta(quality);

  if (pageBlobs.length === 1) {
    onProgress?.(40, 'Menyiapkan gambar JPG...');
    const encoded = await encodePageForPdfPreset(
      pageBlobs[0],
      qMeta.maxLongSide,
      qMeta.initialQuality,
      qMeta.targetMaxBytes
    );
    const jpgBlob = new Blob([encoded.bytes], { type: 'image/jpeg' });
    const fileName = `${stem}.jpg`;
    saveAs(jpgBlob, fileName);
    onProgress?.(100, 'Gambar JPG diunduh.');
    return { fileName, count: 1 };
  }

  const zip = new PizZip();
  for (let i = 0; i < pageBlobs.length; i++) {
    const pct = 10 + Math.round(((i + 1) / pageBlobs.length) * 80);
    onProgress?.(pct, `Menyiapkan JPG halaman ${i + 1}/${pageBlobs.length}...`);
    const encoded = await encodePageForPdfPreset(
      pageBlobs[i],
      qMeta.maxLongSide,
      qMeta.initialQuality,
      qMeta.targetMaxBytes
    );
    const pad = String(i + 1).padStart(2, '0');
    zip.file(`${stem} Hal ${pad}.jpg`, encoded.bytes);
  }

  onProgress?.(95, 'Mengemas gambar JPG ke ZIP...');
  const zipBlob = zip.generate({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'STORE',
  }) as Blob;
  const fileName = `${stem} JPG ${pageBlobs.length} Hal.zip`;
  saveAs(zipBlob, fileName);
  onProgress?.(100, 'Paket JPG selesai diunduh.');
  return { fileName, count: pageBlobs.length };
}

export function downloadBlobFile(blob: Blob, fileName: string): void {
  const cleanName =
    (fileName || 'Dokumen Scan.pdf')
      .replace(/[_<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Dokumen Scan.pdf';
  saveAs(blob, cleanName);
}

// ──────────────────────────────────────────────────────────────────────────────
// WhatsApp Share Helper (Native Web Share Level 2 di HP + Fallback Desktop/iOS)
// ──────────────────────────────────────────────────────────────────────────────

export function buildWhatsappCaption(params: {
  category: ScannerCategory;
  partyName?: string;
  documentDate?: string;
  notes?: string;
  pageCount: number;
  fileName: string;
}): string {
  const lines: string[] = [];
  lines.push(`*${params.category}*${params.partyName ? ` — ${params.partyName}` : ''}`);
  if (params.documentDate) {
    lines.push(`Tanggal: ${safeFormatDate(params.documentDate)}`);
  }
  if (params.notes?.trim()) {
    lines.push(`Catatan: ${params.notes.trim()}`);
  }
  lines.push(`Lampiran: ${params.fileName} (${params.pageCount} halaman)`);
  return lines.join('\n');
}

export function isLikelyMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const coarsePointer = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return mobileUa || coarsePointer;
}

export function canUseNativeFileShare(files: File[]): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

async function copyTextQuietly(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.fontSize = '16px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export type ShareWhatsappOutcome =
  | { status: 'shared' }
  | { status: 'cancelled' }
  | { status: 'needs-gesture'; files: File[]; title: string; text: string }
  | { status: 'desktop-fallback'; whatsappUrl: string; captionCopied: boolean; fileName: string };

/**
 * Mengirim file PDF/JPG ke WhatsApp:
 * - Di HP yang mendukung Web Share Files: langsung buka menu Share sistem (pilih WhatsApp).
 * - Jika iOS Safari menolak karena jeda user-gesture saat build PDF: kembalikan status `needs-gesture`
 *   agar UI tampilkan tombol 1-tap langsung memanggil `triggerDirectNativeShare`.
 * - Di Desktop / browser tanpa dukungan share file: otomatis unduh file + salin keterangan + beri tautan WhatsApp Web.
 */
export async function shareFilesToWhatsApp(params: {
  files: File[];
  title: string;
  captionText: string;
  fallbackDownloadBlob?: Blob;
  fallbackFileName: string;
  forceNativeIfSupported?: boolean;
}): Promise<ShareWhatsappOutcome> {
  const { files, title, captionText, fallbackDownloadBlob, fallbackFileName, forceNativeIfSupported } = params;

  const shouldTryNative =
    (forceNativeIfSupported || isLikelyMobileDevice()) && canUseNativeFileShare(files);

  if (shouldTryNative) {
    try {
      await navigator.share({
        files,
        title,
        text: captionText,
      });
      return { status: 'shared' };
    } catch (err: any) {
      const name = err?.name || '';
      if (name === 'AbortError') {
        return { status: 'cancelled' };
      }
      if (name === 'NotAllowedError') {
        // Khas iOS Safari saat proses generate PDF melewati batas waktu user activation
        return { status: 'needs-gesture', files, title, text: captionText };
      }
      // Error lain -> jatuh ke fallback unduh + WA Web
    }
  }

  // Fallback praktis Desktop / Safari 14 / browser non-share
  if (fallbackDownloadBlob) {
    saveAs(fallbackDownloadBlob, fallbackFileName);
  } else if (files[0]) {
    saveAs(files[0], files[0].name);
  }
  const captionCopied = await copyTextQuietly(captionText);
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(captionText)}`;

  return {
    status: 'desktop-fallback',
    whatsappUrl,
    captionCopied,
    fileName: fallbackFileName,
  };
}

/**
 * Pemanggilan sinkron langsung dari onClick tombol 1-tap (untuk menyelesaikan NotAllowedError di iOS Safari).
 */
export async function triggerDirectNativeShare(payload: {
  files: File[];
  title: string;
  text: string;
}): Promise<'shared' | 'cancelled' | 'failed'> {
  try {
    await navigator.share({
      files: payload.files,
      title: payload.title,
      text: payload.text,
    });
    return 'shared';
  } catch (err: any) {
    if (err?.name === 'AbortError') return 'cancelled';
    return 'failed';
  }
}
