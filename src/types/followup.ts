/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type FollowUpMasterCategory =
  | 'tahap'
  | 'kanal'
  | 'jenis_klien'
  | 'pic_internal'
  | 'jenis_alat'
  | 'bulan';

export type ReachOutStatus =
  | 'Belum ada tanggal target'
  | 'Tidak lanjut'
  | 'Sudah di-FU siklus ini'
  | 'Belum waktunya'
  | 'Waktunya reach-out'
  | 'Lewat jatuh tempo';

export type FollowUpCardFilter =
  | 'telat_fu'
  | 'jadwal_hari_ini'
  | 'waktunya_reachout'
  | 'lewat_jatuh_tempo'
  | null;

export type FollowUpChipFilter =
  | 'perlu_tindakan'
  | 'semua'
  | 'belum_fu'
  | 'dalam_proses'
  | 'deal'
  | 'tidak_lanjut';

export interface FollowUpSettings {
  batas_fu_hari: number; // default 7
  jatuh_tempo_bulan: number; // default 12
  mulai_reachout_bulan: number; // default 3
  updated_at?: string;
  updated_by?: string | null;
}

export const DEFAULT_FOLLOWUP_SETTINGS: FollowUpSettings = {
  batas_fu_hari: 7,
  jatuh_tempo_bulan: 12,
  mulai_reachout_bulan: 3,
};

export interface FollowUpClient {
  id: string;
  kode_klien: string;
  client_name: string;
  grup?: string | null;
  jenis_klien?: string | null;
  pic_name: string;
  pic_phone: string;
  pic_2?: string | null;
  no_hp_2?: string | null;
  client_address?: string | null;
  bulan_target?: number | null; // 1..12
  tahun_input?: number | null; // 2026 untuk impor CSV; tahun berjalan untuk klien baru
  catatan?: string | null;
  nama_data_lama?: string | null;
  link_penawaran?: string | null;
  tgl_periksa_manual?: string | null; // YYYY-MM-DD
  baris_excel?: number | null;
  created_at?: string;
  created_by?: string | null;
  updated_at?: string;
  updated_by?: string | null;
}

export interface FollowUpEditHistoryItem {
  edited_at: string;
  edited_by: string;
  action: 'edit' | 'delete';
  before: Partial<Pick<FollowUpLog, 'tanggal_fu' | 'isi' | 'tahap' | 'fu_berikutnya' | 'kanal' | 'pic_internal' | 'catatan'>>;
}

export interface FollowUpLog {
  id: string;
  client_id: string;
  kode_klien?: string | null;
  tanggal_fu: string; // YYYY-MM-DD
  pic_internal?: string | null;
  kanal?: string | null;
  isi: string;
  tahap?: string | null;
  fu_berikutnya?: string | null; // YYYY-MM-DD
  catatan?: string | null;
  tracking_cashback?: string | null;
  link_dokumen?: string | null;
  baris_excel?: number | null;
  import_key?: string | null;
  edit_history?: FollowUpEditHistoryItem[];
  created_at: string;
  created_by?: string | null;
  updated_at?: string;
  updated_by?: string | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
}

export interface FollowUpJob {
  id: string;
  client_id: string;
  kode_klien?: string | null;
  tgl_pemeriksaan?: string | null; // YYYY-MM-DD
  lokasi?: string | null;
  jenis_alat?: string | null;
  no_bap?: string | null;
  link_penawaran?: string | null;
  link_invoice?: string | null;
  link_faktur_pajak?: string | null;
  link_kwitansi?: string | null;
  link_bap?: string | null;
  link_laporan?: string | null;
  link_suket?: string | null;
  catatan?: string | null;
  nama_data_lama?: string | null;
  baris_excel?: number | null;
  import_key?: string | null;
  created_at?: string;
  created_by?: string | null;
  updated_at?: string;
  updated_by?: string | null;
}

export interface FollowUpMasterOption {
  id: string;
  kategori: FollowUpMasterCategory;
  nilai: string;
  urutan: number;
  aktif: boolean;
}

export interface FollowUpPerluDicek {
  id: string;
  sumber: 'follow_up' | 'pekerjaan';
  baris_excel?: number | null;
  alasan: string[];
  raw_payload: Record<string, string>;
  status_review: 'pending' | 'resolved' | 'ignored';
  resolved_at?: string | null;
  resolved_by?: string | null;
  import_key: string;
  created_at?: string;
}

export interface ComputedClientRow {
  client: FollowUpClient;
  statusSaatIni: string;
  fuTerakhir: string | null;
  fuTerakhirIsi: string;
  fuTerakhirCatatan: string;
  fuTerakhirKanal: string;
  fuTerakhirPic: string;
  jumlahFu: number;
  batasFu: string | null;
  isTelatFu: boolean;
  telatHari: number;
  isJadwalHariIni: boolean;
  tglPeriksaTerakhir: string | null;
  jatuhTempo: string | null;
  mulaiReachout: string | null;
  statusReachout: ReachOutStatus;
  jumlahPekerjaan: number;
  perluTindakan: boolean;
  priorityBucket: 1 | 2 | 3 | 4 | 5;
  logs: FollowUpLog[];
  jobs: FollowUpJob[];
}

export interface FollowUpMonthlyTrendPoint {
  ym: string; // YYYY-MM
  label: string; // Jan, Feb, ...
  totalFu: number;
  klienUnik: number;
  dealBaru: number;
  tidakLanjut: number;
}

export interface FollowUpDropReasonItem {
  clientId: string;
  clientName: string;
  kodeKlien: string;
  date: string;
  isi: string;
  catatan: string;
  picInternal: string;
}

export interface FollowUpMonthlySummary {
  ym: string;
  monthLabel: string;
  klienDihubungi: number;
  totalFu: number;
  dealBaru: number;
  tidakLanjut: number;
  retensiSiklusPct: number;
  sudahFuSiklusIni: number;
  lewatJatuhTempo: number;
  waktunyaReachout: number;
  telatFu: number;
  jadwalHariIni: number;
  totalKlien: number;
  stageCounts: Array<{ stage: string; count: number }>;
  trend6Months: FollowUpMonthlyTrendPoint[];
  tidakLanjutDetails: FollowUpDropReasonItem[];
}

export interface CsvVerificationMismatch {
  kodeKlien: string;
  nama: string;
  field: string;
  appValue: string;
  excelValue: string;
  reasonCategory: 'excel_row_cutoff' | 'blank_tahap_preserved' | 'year_rollover' | 'other';
  explanation: string;
}

export interface CsvImportResultReport {
  clientsUpserted: number;
  clientsMatchedExisting: number;
  fuInserted: number;
  fuSkippedTest: number;
  fuEmptyTahapCount: number;
  fuFlaggedReview: number;
  jobsInserted: number;
  jobsSkippedHeader: number;
  jobsFlaggedReview: number;
  masterOptionsAdded: number;
  verification?: {
    checkedCount: number;
    exactMatchCount: number;
    diffCount: number;
    diffByReason: Record<CsvVerificationMismatch['reasonCategory'], number>;
    sampleDiffs: CsvVerificationMismatch[];
  };
}
