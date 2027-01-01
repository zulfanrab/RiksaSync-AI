/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type ScannerCategory =
  | 'Surat Tugas'
  | 'BAP Riksa Uji'
  | 'Invoice'
  | 'Penawaran'
  | 'Kuitansi'
  | 'Surat Evaluasi/Permohonan'
  | 'SKP & Legalitas'
  | 'Dokumen Klien'
  | 'Umum';

export interface ScannerCategoryMeta {
  id: ScannerCategory;
  shortLabel: string;
  filePrefix: string;
  badgeClass: string;
  dotClass: string;
  driveSubfolder: string;
  /** Padding digit nomor urut otomatis sesuai aturan Penomoran (mis. Surat Tugas -> 3 digit: 003) */
  padDigit?: number;
  numberPlaceholder?: string;
}

export const SCANNER_CATEGORIES: ScannerCategoryMeta[] = [
  {
    id: 'Surat Tugas',
    shortLabel: 'Surat Tugas',
    filePrefix: 'Surat Tugas',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    dotClass: 'bg-blue-500',
    driveSubfolder: 'Surat Tugas',
    padDigit: 3,
    numberPlaceholder: '003',
  },
  {
    id: 'BAP Riksa Uji',
    shortLabel: 'BAP Riksa Uji',
    filePrefix: 'BAP Riksa Uji',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
    driveSubfolder: 'BAP Riksa Uji',
    numberPlaceholder: 'Opsional',
  },
  {
    id: 'Invoice',
    shortLabel: 'Invoice',
    filePrefix: 'Invoice',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
    driveSubfolder: 'Invoice',
    numberPlaceholder: '175',
  },
  {
    id: 'Penawaran',
    shortLabel: 'Penawaran',
    filePrefix: 'Penawaran',
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
    dotClass: 'bg-violet-500',
    driveSubfolder: 'Penawaran',
    numberPlaceholder: '281',
  },
  {
    id: 'Kuitansi',
    shortLabel: 'Kuitansi',
    filePrefix: 'Kuitansi',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
    dotClass: 'bg-orange-500',
    driveSubfolder: 'Kuitansi',
    numberPlaceholder: '012',
  },
  {
    id: 'Surat Evaluasi/Permohonan',
    shortLabel: 'Surat Evaluasi',
    filePrefix: 'Surat Evaluasi',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    dotClass: 'bg-sky-500',
    driveSubfolder: 'Surat Evaluasi Permohonan',
    numberPlaceholder: 'Opsional',
  },
  {
    id: 'SKP & Legalitas',
    shortLabel: 'SKP & Legalitas',
    filePrefix: 'SKP Legalitas',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    dotClass: 'bg-indigo-500',
    driveSubfolder: 'SKP Legalitas',
    numberPlaceholder: 'Opsional',
  },
  {
    id: 'Dokumen Klien',
    shortLabel: 'Dokumen Klien',
    filePrefix: 'Dokumen Klien',
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200',
    dotClass: 'bg-teal-500',
    driveSubfolder: 'Dokumen Klien',
    numberPlaceholder: 'Opsional',
  },
  {
    id: 'Umum',
    shortLabel: 'Umum',
    filePrefix: 'Dokumen Umum',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    dotClass: 'bg-slate-400',
    driveSubfolder: 'Umum',
    numberPlaceholder: 'Opsional',
  },
];

export function normalizeScannerCategory(category?: string | null): ScannerCategory {
  const raw = (category || '').trim();
  if (!raw) return 'Umum';
  if (raw === 'Invoice/Kwitansi' || raw === 'Invoice/Kuitansi') return 'Invoice';
  if (raw.toLowerCase() === 'kwitansi') return 'Kuitansi';
  const matched = SCANNER_CATEGORIES.find((c) => c.id === raw);
  return matched ? matched.id : 'Umum';
}

export function getScannerCategoryMeta(category: ScannerCategory | string): ScannerCategoryMeta {
  const normalized = normalizeScannerCategory(category);
  return SCANNER_CATEGORIES.find((c) => c.id === normalized) || SCANNER_CATEGORIES[SCANNER_CATEGORIES.length - 1];
}

export type ScanFilterPreset = 'magic' | 'bw' | 'grayscale' | 'lighten' | 'original';

export interface ScanFilterMeta {
  id: ScanFilterPreset;
  label: string;
  shortDesc: string;
  defaultShadowRemoval: boolean;
}

export const SCAN_FILTER_PRESETS: ScanFilterMeta[] = [
  {
    id: 'magic',
    label: 'Magic Color',
    shortDesc: 'Latar putih bersih, stempel & TTD tetap berwarna tajam',
    defaultShadowRemoval: true,
  },
  {
    id: 'bw',
    label: 'B&W Tajam',
    shortDesc: 'Hitam-putih adaptif, teks kecil tetap terbaca jelas',
    defaultShadowRemoval: true,
  },
  {
    id: 'grayscale',
    label: 'Grayscale',
    shortDesc: 'Abu-abu bersih berkontras tinggi ala fotokopi laser',
    defaultShadowRemoval: true,
  },
  {
    id: 'lighten',
    label: 'Terangkan',
    shortDesc: 'Angkat pencahayaan redup dengan warna tetap natural',
    defaultShadowRemoval: true,
  },
  {
    id: 'original',
    label: 'Asli',
    shortDesc: 'Foto asli yang sudah diluruskan tanpa filter warna',
    defaultShadowRemoval: false,
  },
];

export type PdfPageSize = 'auto' | 'a4' | 'f4';
export type PdfQualityPreset = 'wa' | 'standard' | 'hd';
export type PageRotation = 0 | 90 | 180 | 270;

export interface PdfExportSettings {
  pageSize: PdfPageSize;
  quality: PdfQualityPreset;
}

/** Koordinat ternormalisasi (0..1) relatif terhadap foto sumber asli */
export interface NormalizedPoint {
  x: number;
  y: number;
}

/** Urutan sudut kanonik: [Top-Left, Top-Right, Bottom-Right, Bottom-Left] */
export type QuadCorners = [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint];

export const FULL_FRAME_CORNERS: QuadCorners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export const DEFAULT_INSET_CORNERS: QuadCorners = [
  { x: 0.06, y: 0.06 },
  { x: 0.94, y: 0.06 },
  { x: 0.94, y: 0.94 },
  { x: 0.06, y: 0.94 },
];

/**
 * Metadata sinkronisasi cloud (siap disambungkan ke Google Drive /api/upload-drive di fase berikutnya).
 */
export interface ScanDocumentSyncMeta {
  status: 'local' | 'pending' | 'synced' | 'error';
  provider?: 'google_drive';
  driveFileId?: string;
  driveWebViewLink?: string;
  driveFolderPath?: string;
  lastSyncedAt?: string;
  lastError?: string;
}

/**
 * Elemen sisipan (Tanda Tangan, Stempel, atau Foto) di atas halaman scan.
 * Disimpan non-destruktif agar filter halaman bisa diubah tanpa merusak warna TTD/foto,
 * serta bisa digeser/diubah ukuran/dihapus lagi saat arsip dibuka ulang.
 */
export interface PageOverlayItem {
  id: string;
  kind: 'signature' | 'photo';
  /** Data URL PNG/JPEG (TTD/stempel transparan atau foto terkompresi) */
  dataUrl: string;
  /** Rasio asli gambar sisipan (naturalWidth / naturalHeight) */
  aspectRatio: number;
  /** Posisi pusat ternormalisasi (0..1) relatif terhadap halaman yang sudah diluruskan & diputar */
  cx: number;
  cy: number;
  /** Ukuran lebar & tinggi ternormalisasi (0..1) relatif terhadap lebar & tinggi halaman */
  width: number;
  height: number;
  /** Rotasi bebas dalam derajat (-180..180) */
  rotation: number;
  /** Opasitas (0.2..1.0) */
  opacity: number;
}

/**
 * Koleksi Tanda Tangan / Stempel / Foto tersimpan secara lokal agar bisa 1-klik tempel di dokumen lain.
 */
export interface ScannerSavedAsset {
  id: string;
  kind: 'signature' | 'photo';
  label: string;
  dataUrl: string;
  aspectRatio: number;
  createdAt: string;
}

/**
 * Metadata halaman tersimpan di object store `pages` (non-destruktif agar bisa diedit ulang).
 */
export interface ScanPageRecord {
  id: string;
  documentId: string;
  originalBlobId: string;
  corners: QuadCorners;
  autoDetectedCorners?: QuadCorners;
  autoDetectedConfidence?: number;
  rotation: PageRotation;
  filter: ScanFilterPreset;
  brightness: number; // -50..50
  contrast: number; // -50..50
  shadowRemoval: boolean;
  /** Daftar tanda tangan, stempel, atau foto sisipan di atas halaman ini */
  overlays?: PageOverlayItem[];
  width: number;
  height: number;
  thumbBlob: Blob;
  processedBlob: Blob;
  createdAt: string;
  updatedAt: string;
}

/**
 * Metadata dokumen di object store `documents` (ringan agar pencarian & daftar arsip instan).
 */
export interface ScanDocumentRecord {
  id: string;
  title: string;
  generatedFileName: string;
  category: ScannerCategory;
  /** Nomor urut / nomor dokumen opsional (mis. 003 untuk Surat Tugas, 175 untuk Invoice) */
  documentNumber?: string;
  /** Nama file kustom bila pengguna memilih mode penamaan sendiri */
  customFileName?: string;
  partyName: string;
  documentDate: string; // YYYY-MM-DD (WIB)
  tags: string[];
  notes: string;
  pageIds: string[];
  pageCount: number;
  coverThumbBlob?: Blob;
  exportSettings: PdfExportSettings;
  estimatedSizeBytes: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Jalur integrasi cloud (Tahap 2: Google Drive Sync) */
  sync: ScanDocumentSyncMeta;
  /** Jalur integrasi laporan K3 (Tahap 2: lampirkan langsung ke InspectionReport / schedule_files) */
  linkedScheduleId?: string | null;
  linkedClientName?: string | null;
}

/**
 * Halaman kerja aktif di memori saat pengguna sedang memindai / mengedit dokumen.
 */
export interface WorkingScanPage {
  id: string;
  originalBlobId: string;
  originalBlob: Blob;
  originalWidth: number;
  originalHeight: number;
  corners: QuadCorners;
  autoDetectedCorners: QuadCorners;
  autoDetected: boolean;
  autoDetectedConfidence: number;
  rotation: PageRotation;
  filter: ScanFilterPreset;
  brightness: number;
  contrast: number;
  shadowRemoval: boolean;
  overlays: PageOverlayItem[];
  processedBlob: Blob | null;
  processedWidth: number;
  processedHeight: number;
  thumbBlob: Blob | null;
  isProcessing?: boolean;
  createdAt: string;
}

export interface ScannerStorageEstimate {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  documentCount: number;
  estimatedArchiveBytes: number;
  isPersisted: boolean;
  isIndexedDbAvailable: boolean;
}

export interface ScannerDocumentWithPages {
  document: ScanDocumentRecord;
  pages: Array<{
    record: ScanPageRecord;
    originalBlob: Blob;
  }>;
}

/**
 * Kontrak Repository Arsip Scanner (sepola dengan MeetingRepository di src/lib/meetingService.ts).
 * Tahap 1 berjalan 100% lokal (IndexedDB); Tahap 2 dapat menambahkan Cloud/Drive sync tanpa mengubah UI.
 */
export interface ScannerArchiveRepository {
  readonly mode: 'local-idb' | 'memory-fallback';
  listDocuments(): Promise<ScanDocumentRecord[]>;
  getDocument(id: string): Promise<ScanDocumentRecord | null>;
  getDocumentWithPages(id: string): Promise<ScannerDocumentWithPages | null>;
  saveDocument(params: {
    document: ScanDocumentRecord;
    pages: ScanPageRecord[];
    newOriginalBlobs: Array<{ id: string; blob: Blob }>;
    removedPageIds?: string[];
    removedBlobIds?: string[];
  }): Promise<ScanDocumentRecord>;
  deleteDocument(id: string): Promise<void>;
  updateSyncMeta(id: string, sync: ScanDocumentSyncMeta): Promise<void>;
  linkToSchedule(id: string, scheduleId: string | null, clientName?: string | null): Promise<void>;
  getStorageEstimate(): Promise<ScannerStorageEstimate>;
  requestPersistentStorage(): Promise<boolean>;
  listSavedAssets(): Promise<ScannerSavedAsset[]>;
  saveAsset(asset: ScannerSavedAsset): Promise<ScannerSavedAsset>;
  deleteAsset(id: string): Promise<void>;
}

/**
 * Kontrak siap-pakai untuk fase integrasi Google Drive (/api/upload-drive atau Apps Script).
 */
export interface ScannerCloudSyncAdapter {
  readonly isEnabled: boolean;
  readonly providerName: string;
  syncDocument(
    doc: ScanDocumentRecord,
    pdfBlob: Blob
  ): Promise<{ driveFileId: string; driveWebViewLink: string; driveFolderPath: string }>;
}

/**
 * Kontrak siap-pakai untuk fase integrasi penarikan hasil scan ke Laporan K3 (InspectionReportModal).
 */
export interface ScannerAttachmentBridge {
  documentId: string;
  fileName: string;
  category: ScannerCategory;
  partyName: string;
  documentDate: string;
  driveWebViewLink?: string;
  pdfBlob?: Blob;
}
