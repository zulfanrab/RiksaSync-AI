/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface Manpower {
  id: string;
  name: string;
  role: string;
  status: 'internal' | 'external';
  skp: string[]; // List of SKP licenses/skills
  nama_panggilan?: string;
  nama_lengkap?: string;
  nik?: string;
  jabatan_resmi?: string;
  kategori_tim?: 'Internal' | 'Eksternal';
  status_aktif?: boolean;
}

export interface Unit {
  id: string;
  unit_name: string;
  required_skp: string;
}

export interface SupportTeamDetail {
  id: string;
  name: string;
  nama_panggilan?: string;
  nama_lengkap?: string;
  nik?: string;
  jabatan_resmi?: string;
  role?: string;
  kategori_tim?: 'Internal' | 'Eksternal';
  status_aktif?: boolean;
}

export type ExecutionOutcome =
  | 'Belum Dilaporkan'
  | 'Terlaksana Penuh'
  | 'Terlaksana Sebagian'
  | 'Tertunda';

export type UnitCheckStatus = 'selesai' | 'belum' | 'kendala';

export type ConditionStatus =
  | 'Menunggu Dicek'
  | 'Sedang Dikondisikan'
  | 'Siap Laporan / BA'
  | 'Siap Notulensi'
  | 'Siap Hasil Survey'
  | 'Tindak Lanjut'
  | 'Jadwal Ulang'
  | 'Selesai';

/** Alias lama untuk kompatibilitas tipe */
export type AjayConditionStatus = ConditionStatus;

export interface ReportLinkItem {
  label: string;
  url: string;
}

export interface ExternalAttendeeItem {
  name: string;
  role?: string;
}

export interface InspectionUnitCheck {
  id: string;
  name: string;
  status: UnitCheckStatus;
  note?: string;
}

export interface InspectionDailyLog {
  date: string;
  done_count: number;
  total_count: number;
  summary?: string;
  updated_by?: string;
  updated_at?: string;
}

export type KendalaStatus = 'Belum' | 'Proses' | 'Selesai';

export type KendalaObjectCode =
  | 'PTP'
  | 'PAA'
  | 'PUBT'
  | 'E&E'
  | 'Listrik'
  | 'Petir'
  | 'TKPK'
  | 'IPK'
  | 'Survey'
  | 'Meeting'
  | 'Umum';

export type KendalaFollowupType =
  | 'Perbaikan Teknis'
  | 'Data & Laporan'
  | 'Uji / Ukur Ulang'
  | 'Menghadap Spesialis'
  | 'Koordinasi & Penawaran';

export type KendalaPriority = 'Tinggi' | 'Normal';

export interface KendalaChecklistStep {
  id: string;
  text: string;
  done: boolean;
  done_at?: string;
  done_by?: string;
}

export interface KendalaUpdateLog {
  date: string; // YYYY-MM-DD atau ISO
  status: KendalaStatus;
  note: string;
  by?: string;
}

export interface KendalaRecord {
  id: string;
  client_name: string;
  object_category: KendalaObjectCode;
  /** Label alat/objek spesifik (opsional), mis. "Elevator", "Motor Diesel #2" */
  unit_label?: string;
  /** Jumlah unit yang terdampak kendala (opsional) */
  affected_units?: number;
  /** Total unit di lokasi/kategori terkait (opsional) */
  total_units?: number;
  followup_type: KendalaFollowupType;
  issue_description: string;
  progress_note: string;
  status: KendalaStatus;
  /** Prioritas penanganan (opsional, default Normal) */
  priority?: KendalaPriority;
  /** Target tanggal penyelesaian YYYY-MM-DD (opsional) */
  target_date?: string;
  /** Langkah aksi konkret berikutnya yang akan dijalani (opsional) */
  next_action?: string;
  /** Daftar tahapan progres yang bisa dicentang satu per satu (opsional) */
  action_checklist?: KendalaChecklistStep[];
  /** ID personel Manpower internal (eksternal dilarang masuk) */
  pic_ids?: string[];
  /** Tautan ke jadwal asal (Hasil Riksa / Hasil Kegiatan) */
  schedule_id?: string;
  schedule_date?: string;
  agenda_type?: string;
  source: 'report' | 'manual' | 'seed_2026';
  updates_log?: KendalaUpdateLog[];
  updated_at: string; // ISO string
  updated_by?: string;
  created_at?: string;
  created_by?: string;
  /** Tombstone soft-delete agar penghapusan sinkron lintas perangkat */
  deleted?: boolean;
}

export interface InspectionReport {
  execution_status: ExecutionOutcome;
  units_checklist: InspectionUnitCheck[];
  result_summary?: string;
  /** Daftar pihak eksternal yang menghadiri kegiatan non-Riksa Uji (opsional) */
  external_attendees?: ExternalAttendeeItem[];
  links?: ReportLinkItem[];
  constraints: string;
  /** Key JSON dipertahankan agar kompatibel dengan data yang sudah tersimpan */
  ajay_status: ConditionStatus;
  /** Key JSON dipertahankan agar kompatibel dengan data yang sudah tersimpan */
  ajay_notes: string;
  /** Status sinkronisasi ke Database Kendala & Revisi */
  kendala_status?: KendalaStatus;
  /** Jenis tindak lanjut kendala yang dipilih saat melaporkan hasil */
  kendala_followup_type?: KendalaFollowupType;
  reported_by?: string;
  reported_at?: string;
  conditioned_by?: string;
  conditioned_at?: string;
  parent_schedule_id?: string;
  continued_to_schedule_id?: string;
  daily_logs?: InspectionDailyLog[];
}

export interface Schedule {
  id: string;
  client_name: string;
  client_address?: string; // Alamat Lokasi Proyek / Klien (wajib untuk Surat Tugas)
  pic_name: string;
  pic_phone?: string; // Contact PIC
  start_date: string; // YYYY-MM-DD
  end_date: string;   // YYYY-MM-DD
  start_time?: string; // Optional HH:MM
  end_time?: string;   // Optional HH:MM
  unit_ids?: string[]; // Array of Unit IDs (optional for non-technical agendas)
  lead_expert_id?: string | null; // Optional for non-technical agendas or when hide_lead_expert is true
  hide_lead_expert?: boolean; // Opsi khusus Riksa Uji jika di lapangan tanpa Lead Expert / SKP
  support_ids: string[]; // Array of Support Manpower IDs / Participants
  support_team_details?: SupportTeamDetail[]; // Object detail support team untuk print PDF
  priority: 'P1' | 'P2' | 'P3'; // P1: Critical, P2: High, P3: Medium
  status: 'Draft' | 'Scheduled' | 'Completed' | 'Cancelled';
  unit_descriptions?: string[]; // Optional unit descriptions
  created_by?: string;
  updated_by?: string;
  agenda_type?: string;        // 'Riksa Uji' | 'Meeting' | 'Survey' | 'Lainnya'
  manual_agenda?: string;      // Manual text input for 'Lainnya'
  is_until_finished?: boolean; // Until finished option
  location?: string;           // Meeting or Survey Location
  inspection_report?: InspectionReport; // Catatan hasil kegiatan & pengondisian
}

export interface Client {
  id: string;
  client_name: string;
  pic_name: string;
  pic_phone: string;
}

export interface AppUser {
  id: string;
  auth_id?: string;
  username: string;
  email?: string;
  full_name?: string;
  division?: string;
  role: string;
}

export interface ManpowerAbsence {
  id: string;
  manpower_id: string;
  date: string; // YYYY-MM-DD
  absence_type: 'Sakit' | 'Cuti' | 'Izin';
  reason?: string;
}

export type TaskCategory = 
  | 'Notulensi' 
  | 'Laporan Bulanan' 
  | 'Buat Surat' 
  | 'Ketemu Klien' 
  | 'Riksa Uji' 
  | 'Survey' 
  | 'Follow-up' 
  | 'Lainnya';

export interface TeamTask {
  id: string;
  title: string;
  description: string;
  assignee_id: string; // References Manpower.id (primary or first assignee)
  assignee_ids?: string[]; // Multiple assignees (array of Manpower.id)
  due_date: string; // YYYY-MM-DD
  due_time?: string; // HH:MM
  priority: 'P1' | 'P2' | 'P3'; // P1: Tinggi (Red), P2: Sedang (Yellow), P3: Rendah (Green)
  status: 'To Do' | 'In Progress' | 'Done' | 'Cancelled';
  category: TaskCategory | string;
  recurrence: 'None' | 'Daily' | 'Weekly' | 'Monthly';
  visibility: 'Public' | 'Private';
  cancel_reason?: string;
  created_at: string;
  created_by?: string;
  updated_at?: string;
}

export interface QuickLinkPinsConfig {
  masterPin: string;
  divisionPins: Record<string, string>;
}

export interface QuickLink {
  id: string;
  title: string;
  url: string;
  emoji: string;
  division?: string;
  /** ID personel Manpower internal yang bertanggung jawab mengelola tautan / database */
  owners?: string[];
  is_locked?: boolean;
  pin?: string;
  is_custom_pin?: boolean;
  created_by?: string;
  created_at: string;
}

export interface DBState {
  manpower: Manpower[];
  units: Unit[];
  schedules: Schedule[];
  tasks: TeamTask[];
}

// ============================================================
// MODULE: Waiting List (Antrean Jadwal / PO Masuk)
// ============================================================

export type WaitingListReadiness =
  | 'PO Masuk / Siap Plot'
  | 'Follow-up Klien'
  | 'Menunggu PO';

export type WaitingListWeekSlot =
  | 'Fleksibel'
  | 'Minggu 1'
  | 'Minggu 2'
  | 'Minggu 3'
  | 'Minggu 4';

export type WaitingListDerivedStatus =
  | 'Belum Dijadwalkan'
  | 'Terjadwal Sebagian'
  | 'Di Draft'
  | 'Terjadwal Penuh'
  | 'Selesai';

export interface WaitingListUnitItem {
  id: string;
  name: string;
  qty: number;
  unit_id?: string;
  scheduled_schedule_id?: string;
  scheduled_date?: string;
}

export interface WaitingListItem {
  id: string;
  client_name: string;
  client_address?: string;
  pic_name?: string;
  pic_phone?: string;
  agenda_type: string;
  manual_agenda?: string;
  target_month: string; // YYYY-MM
  target_week?: WaitingListWeekSlot;
  preferred_date?: string; // YYYY-MM-DD (optional)
  readiness: WaitingListReadiness;
  priority: 'P1' | 'P2' | 'P3';
  po_number?: string;
  notes?: string;
  unit_ids?: string[];
  unit_items: WaitingListUnitItem[];
  linked_schedule_ids?: string[];
  created_at: string;
  created_by?: string;
  updated_at: string;
  updated_by?: string;
  deleted?: boolean;
}

// ============================================================
// MODULE: Absensi (Attendance)
// ============================================================

export type AttendanceType = 'Masuk' | 'Pulang' | 'Sakit' | 'Cuti';
export type WorkLocationType = 'Kantor' | 'On Site' | 'WFH';

export interface AttendanceRecord {
  id?: string;
  employee_name: string;
  employee_email: string;
  type: AttendanceType;
  work_location_type?: WorkLocationType; // 'Kantor' | 'On Site' | 'WFH'
  building_name?: string;               // Nama Gedung / Fasilitas
  location_name?: string;               // Nama ringkas lokasi / gedung
  address?: string;                     // Alamat lengkap
  timestamp: string;                    // ISO string
  latitude: number;
  longitude: number;
  photo_drive_url?: string;             // Google Drive link
  created_at?: string;
  notes?: string;                       // Keterangan manual (konfirmasi via WA / Surat)
  note_source?: 'WhatsApp' | 'Surat' | 'Telepon' | 'Lisan';
  noted_by?: string;                    // 'Zulfan' | 'Marsya'
}
