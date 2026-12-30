import type {
  ConditionStatus,
  ExternalAttendeeItem,
  InspectionReport,
  InspectionUnitCheck,
  Manpower,
  ReportLinkItem,
  Schedule,
  Unit,
} from '../types';
import {
  expandUnitDescriptionsToChecklist,
  groupChecklistByBaseName,
} from './unitQuantity';

export const SCHEDULE_META_URL_PREFIX = 'sys://schedule-meta/';
const LOCAL_META_KEY = 'riksasync_schedule_meta_v1';
const LOCAL_EXT_ATTENDEES_KEY = 'aksarasync_ext_attendees_v1';

export interface ExternalAttendeeSuggestion {
  name: string;
  role?: string;
  sourceLabel: string;
  isSameClient: boolean;
  priority: number;
}

export type ScheduleCategory = 'Riksa Uji' | 'Meeting' | 'Survey' | 'Lainnya';

export const SCHEDULE_CATEGORIES: ScheduleCategory[] = [
  'Riksa Uji',
  'Meeting',
  'Survey',
  'Lainnya',
];

export interface ReportUiConfig {
  category: ScheduleCategory;
  buttonLabel: string;
  modalTitle: string;
  singleWaTitle: string;
  middleStatus: ConditionStatus;
  statusOptions: ConditionStatus[];
  constraintChips: string[];
  summaryLabel: string;
  summaryPlaceholder: string;
  constraintsLabel: string;
  constraintsPlaceholder: string;
  notesPlaceholder: string;
  linkPlaceholder: string;
  showUnitsMode: 'always' | 'optional' | 'hidden';
}

export interface ReportCategoryFilter {
  categories: ScheduleCategory[];
  /** null/undefined = semua label di kategori Lainnya ikut; array = hanya label yang dipilih */
  customLainnyaLabels?: string[] | null;
}

export function normalizeScheduleCategory(agendaType?: string | null): ScheduleCategory {
  const val = (agendaType || '').trim();
  if (!val || val === 'Riksa Uji') return 'Riksa Uji';
  if (val === 'Meeting') return 'Meeting';
  if (val === 'Survey') return 'Survey';
  return 'Lainnya';
}

export function getCustomAgendaLabel(schedule: Pick<Schedule, 'agenda_type' | 'manual_agenda'>): string {
  const cat = normalizeScheduleCategory(schedule.agenda_type);
  if (cat !== 'Lainnya') return cat;
  const raw = schedule.agenda_type === 'Lainnya' ? schedule.manual_agenda : schedule.agenda_type;
  return (raw || '').trim() || 'Lainnya';
}

export function getReportUiConfig(agendaType?: string | null): ReportUiConfig {
  const category = normalizeScheduleCategory(agendaType);
  if (category === 'Meeting') {
    return {
      category,
      buttonLabel: 'Hasil Meeting',
      modalTitle: 'Catatan Hasil Meeting',
      singleWaTitle: 'LAPORAN HASIL MEETING',
      middleStatus: 'Siap Notulensi',
      statusOptions: ['Menunggu Dicek', 'Sedang Dikondisikan', 'Siap Notulensi', 'Jadwal Ulang', 'Selesai'],
      constraintChips: [
        'Klien menjadwalkan ulang',
        'Menunggu keputusan klien',
        'Menunggu dokumen tambahan',
        'Peserta belum lengkap',
        'Perlu rapat lanjutan',
      ],
      summaryLabel: 'Ringkasan Hasil Meeting',
      summaryPlaceholder: 'Tuliskan poin pembahasan utama dan kesepakatan dari meeting...',
      constraintsLabel: 'Kendala & Catatan',
      constraintsPlaceholder: 'Tuliskan kendala atau hal yang masih perlu dikonfirmasi...',
      notesPlaceholder: 'Catatan tindak lanjut (mis. kirim notulensi, penawaran, atau jadwalkan rapat lanjutan)...',
      linkPlaceholder: 'Mis. Notulensi, rekaman, atau materi presentasi',
      showUnitsMode: 'hidden',
    };
  }
  if (category === 'Survey') {
    return {
      category,
      buttonLabel: 'Hasil Survey',
      modalTitle: 'Catatan Hasil Survey',
      singleWaTitle: 'LAPORAN HASIL SURVEY',
      middleStatus: 'Siap Hasil Survey',
      statusOptions: ['Menunggu Dicek', 'Sedang Dikondisikan', 'Siap Hasil Survey', 'Jadwal Ulang', 'Selesai'],
      constraintChips: [
        'Akses lokasi terbatas',
        'PIC lokasi berhalangan',
        'Data teknis belum lengkap',
        'Perlu survey ulang',
        'Kendala cuaca',
      ],
      summaryLabel: 'Ringkasan Hasil Survey',
      summaryPlaceholder: 'Tuliskan temuan utama, kondisi lokasi, dan perkiraan kebutuhan di lapangan...',
      constraintsLabel: 'Kendala & Catatan',
      constraintsPlaceholder: 'Tuliskan kendala selama survey atau data yang masih kurang...',
      notesPlaceholder: 'Catatan tindak lanjut (mis. susun penawaran atau koordinasi jadwal)...',
      linkPlaceholder: 'Mis. Foto lokasi, denah, atau hasil ukur',
      showUnitsMode: 'hidden',
    };
  }
  if (category === 'Lainnya') {
    return {
      category,
      buttonLabel: 'Hasil Kegiatan',
      modalTitle: 'Catatan Hasil Kegiatan',
      singleWaTitle: 'LAPORAN HASIL KEGIATAN',
      middleStatus: 'Tindak Lanjut',
      statusOptions: ['Menunggu Dicek', 'Sedang Dikondisikan', 'Tindak Lanjut', 'Jadwal Ulang', 'Selesai'],
      constraintChips: [
        'Jadwal berubah',
        'Menunggu konfirmasi pihak terkait',
        'Dokumen belum lengkap',
        'Perlu tindak lanjut',
        'Kendala cuaca',
      ],
      summaryLabel: 'Ringkasan Hasil Kegiatan',
      summaryPlaceholder: 'Tuliskan ringkasan pelaksanaan dan hasil kegiatan...',
      constraintsLabel: 'Kendala & Catatan',
      constraintsPlaceholder: 'Tuliskan kendala atau catatan penting dari kegiatan ini...',
      notesPlaceholder: 'Catatan tindak lanjut atau pengondisian berikutnya...',
      linkPlaceholder: 'Mis. Dokumentasi, dokumen pendukung, atau folder Drive',
      showUnitsMode: 'optional',
    };
  }
  return {
    category: 'Riksa Uji',
    buttonLabel: 'Hasil Riksa',
    modalTitle: 'Catatan Hasil Pemeriksaan',
    singleWaTitle: 'LAPORAN HASIL PEMERIKSAAN',
    middleStatus: 'Siap Laporan / BA',
    statusOptions: ['Menunggu Dicek', 'Sedang Dikondisikan', 'Siap Laporan / BA', 'Jadwal Ulang', 'Selesai'],
    constraintChips: [
      'Unit sedang beroperasi/produksi',
      'Dokumen belum lengkap',
      'Akses / izin lokasi terbatas',
      'Unit rusak / perlu perbaikan',
      'Jadwal ulang oleh klien',
      'Kendala cuaca',
    ],
    summaryLabel: '',
    summaryPlaceholder: '',
    constraintsLabel: 'Kendala & Catatan Lapangan',
    constraintsPlaceholder: 'Tuliskan kendala di lokasi, temuan teknis, atau catatan kondisi pekerjaan...',
    notesPlaceholder: 'Catatan pengondisian atau tindak lanjut (mis. lanjut pembuatan laporan, sisa unit dijadwalkan ulang)...',
    linkPlaceholder: 'Mis. Foto lapangan, berita acara, atau folder Drive',
    showUnitsMode: 'always',
  };
}

export function getPeriodRange(
  selectedDate: string,
  period: 'daily' | 'weekly' | 'monthly'
): { rangeStart: string; rangeEnd: string; titlePeriod: string } {
  const [y, m, d] = (selectedDate || '').slice(0, 10).split('-').map(Number);
  const baseDate = y && m && d ? new Date(y, m - 1, d) : new Date();
  const fmt = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  if (period === 'weekly') {
    const day = baseDate.getDay();
    const diffToMon = baseDate.getDate() - day + (day === 0 ? -6 : 1);
    const mon = new Date(baseDate.getFullYear(), baseDate.getMonth(), diffToMon);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    const rangeStart = fmt(mon);
    const rangeEnd = fmt(sun);
    return {
      rangeStart,
      rangeEnd,
      titlePeriod: `${formatDateIndo(rangeStart)} s.d. ${formatDateIndo(rangeEnd)}`,
    };
  }
  if (period === 'monthly') {
    const first = new Date(baseDate.getFullYear(), baseDate.getMonth(), 1);
    const last = new Date(baseDate.getFullYear(), baseDate.getMonth() + 1, 0);
    return {
      rangeStart: fmt(first),
      rangeEnd: fmt(last),
      titlePeriod: `Bulan ${formatMonthIndo(selectedDate)}`,
    };
  }
  return {
    rangeStart: selectedDate,
    rangeEnd: selectedDate,
    titlePeriod: formatDateIndo(selectedDate),
  };
}

export function filterSchedulesByPeriod(
  schedules: Schedule[],
  selectedDate: string,
  period: 'daily' | 'weekly' | 'monthly'
): Schedule[] {
  const { rangeStart, rangeEnd } = getPeriodRange(selectedDate, period);
  return schedules
    .filter(s => {
      if (!s.start_date) return false;
      const endDate = s.end_date || s.start_date;
      return s.start_date <= rangeEnd && endDate >= rangeStart;
    })
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
}

export function matchesReportCategoryFilter(
  schedule: Schedule,
  filter?: ReportCategoryFilter
): boolean {
  if (!filter) return true;
  const cat = normalizeScheduleCategory(schedule.agenda_type);
  if (!filter.categories.includes(cat)) return false;
  if (cat === 'Lainnya' && Array.isArray(filter.customLainnyaLabels)) {
    const label = getCustomAgendaLabel(schedule);
    return filter.customLainnyaLabels.includes(label);
  }
  return true;
}

export function sanitizeReportLinks(links?: ReportLinkItem[]): ReportLinkItem[] {
  if (!Array.isArray(links)) return [];
  return links
    .map(item => ({
      label: typeof item?.label === 'string' ? item.label.trim() : '',
      url: typeof item?.url === 'string' ? item.url.trim() : '',
    }))
    .filter(item => Boolean(item.url));
}

export function sanitizeExternalAttendees(
  items?: (ExternalAttendeeItem | string)[]
): ExternalAttendeeItem[] {
  if (!Array.isArray(items)) return [];
  const map = new Map<string, ExternalAttendeeItem>();
  for (const raw of items) {
    const name =
      typeof raw === 'string'
        ? raw.trim()
        : typeof raw?.name === 'string'
          ? raw.name.trim()
          : '';
    if (!name || name === '-') continue;
    const role =
      typeof raw === 'object' && raw && typeof raw.role === 'string'
        ? raw.role.trim()
        : '';
    const key = name.toLowerCase();
    const prev = map.get(key);
    if (!prev) {
      map.set(key, role ? { name, role } : { name });
    } else if (!prev.role && role) {
      map.set(key, { name: prev.name, role });
    }
  }
  return Array.from(map.values());
}

export function formatExternalAttendeesText(items?: ExternalAttendeeItem[]): string {
  return sanitizeExternalAttendees(items)
    .map(item => (item.role ? `${item.name} (${item.role})` : item.name))
    .join(', ');
}

interface StoredExternalAttendeeEntry {
  name: string;
  role?: string;
  clientKey?: string;
  updatedAt: number;
}

function readLocalExternalAttendees(): StoredExternalAttendeeEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_EXT_ATTENDEES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function rememberExternalAttendees(
  items: ExternalAttendeeItem[],
  clientName?: string
): void {
  if (typeof window === 'undefined') return;
  const clean = sanitizeExternalAttendees(items);
  if (clean.length === 0) return;
  try {
    const now = Date.now();
    const clientKey = (clientName || '').trim().toLowerCase();
    const existing = readLocalExternalAttendees();
    const byKey = new Map<string, StoredExternalAttendeeEntry>();
    for (const entry of existing) {
      if (!entry?.name) continue;
      const k = `${entry.name.trim().toLowerCase()}::${(entry.clientKey || '').trim().toLowerCase()}`;
      byKey.set(k, entry);
    }
    for (const item of clean) {
      const k = `${item.name.toLowerCase()}::${clientKey}`;
      byKey.set(k, {
        name: item.name,
        role: item.role || undefined,
        clientKey: clientKey || undefined,
        updatedAt: now,
      });
    }
    const merged = Array.from(byKey.values())
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 100);
    localStorage.setItem(LOCAL_EXT_ATTENDEES_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
}

export function buildExternalAttendeeSuggestions(
  currentSchedule: Schedule,
  allSchedules: Schedule[],
  manpowerList: Manpower[]
): ExternalAttendeeSuggestion[] {
  const currentClientKey = (currentSchedule.client_name || '').trim().toLowerCase();
  const byName = new Map<string, ExternalAttendeeSuggestion>();

  const register = (
    rawName: string | undefined | null,
    rawRole: string | undefined | null,
    sourceLabel: string,
    isSameClient: boolean,
    priority: number
  ) => {
    const name = (rawName || '').trim();
    if (!name || name === '-' || name.length < 2) return;
    const role = (rawRole || '').trim() || undefined;
    const key = name.toLowerCase();
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, { name, role, sourceLabel, isSameClient, priority });
      return;
    }
    if (priority < existing.priority) {
      byName.set(key, {
        name,
        role: role || existing.role,
        sourceLabel,
        isSameClient: isSameClient || existing.isSameClient,
        priority,
      });
    } else if (!existing.role && role) {
      byName.set(key, { ...existing, role });
    }
  };

  // 1. PIC langsung dari jadwal saat ini
  if (currentSchedule.pic_name?.trim()) {
    register(
      currentSchedule.pic_name,
      currentSchedule.client_name?.trim()
        ? `PIC ${currentSchedule.client_name.trim()}`
        : 'PIC Klien',
      'PIC Jadwal',
      true,
      1
    );
  }

  // Urutkan jadwal terbaru dulu agar riwayat & jabatan terakhir diprioritaskan
  const sortedSchedules = [...allSchedules].sort((a, b) =>
    (b.start_date || '').localeCompare(a.start_date || '')
  );

  // 2. Riwayat pihak eksternal dari kegiatan klien yang sama
  if (currentClientKey) {
    for (const s of sortedSchedules) {
      const sClientKey = (s.client_name || '').trim().toLowerCase();
      if (sClientKey !== currentClientKey) continue;
      const savedExt = sanitizeExternalAttendees(s.inspection_report?.external_attendees);
      for (const att of savedExt) {
        register(att.name, att.role, 'Riwayat Klien Ini', true, 2);
      }
    }
  }

  // 2b. Cache lokal browser untuk klien yang sama
  const localHistory = readLocalExternalAttendees();
  if (currentClientKey) {
    for (const entry of localHistory) {
      if ((entry.clientKey || '') === currentClientKey) {
        register(entry.name, entry.role, 'Riwayat Klien Ini', true, 2);
      }
    }
  }

  // 3. PIC lain yang pernah tercatat untuk klien yang sama
  if (currentClientKey) {
    for (const s of sortedSchedules) {
      const sClientKey = (s.client_name || '').trim().toLowerCase();
      if (sClientKey !== currentClientKey) continue;
      if (s.pic_name?.trim()) {
        register(
          s.pic_name,
          s.client_name?.trim() ? `PIC ${s.client_name.trim()}` : 'PIC Klien',
          'PIC Klien Ini',
          true,
          3
        );
      }
    }
  }

  // 4. Riwayat pihak eksternal dari seluruh jadwal lain + cache lokal
  for (const s of sortedSchedules) {
    const savedExt = sanitizeExternalAttendees(s.inspection_report?.external_attendees);
    for (const att of savedExt) {
      register(
        att.name,
        att.role || (s.client_name?.trim() || undefined),
        'Riwayat Eksternal',
        false,
        4
      );
    }
  }
  for (const entry of localHistory) {
    register(entry.name, entry.role, 'Riwayat Eksternal', false, 4);
  }

  // 5. PIC dari klien-klien lain di seluruh jadwal (berguna untuk rapat gabungan / lintas instansi)
  for (const s of sortedSchedules) {
    if (s.pic_name?.trim()) {
      register(
        s.pic_name,
        s.client_name?.trim() || 'PIC Klien',
        'PIC Klien',
        false,
        5
      );
    }
  }

  // 6. Manpower berstatus eksternal / vendor
  for (const mp of manpowerList) {
    if (mp.status === 'external' || mp.kategori_tim === 'Eksternal') {
      register(
        mp.nama_lengkap?.trim() || mp.name,
        mp.jabatan_resmi?.trim() || mp.role || 'Eksternal',
        'Tim Eksternal',
        false,
        6
      );
    }
  }

  return Array.from(byName.values()).sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.name.localeCompare(b.name, 'id');
  });
}

export interface ScheduleMetaFallback {
  hide_lead_expert?: boolean;
  inspection_report?: InspectionReport;
}

export function addDaysIso(dateStr: string, days: number): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function getDayIndexLabel(schedule: Schedule, currentDate: string): string | null {
  if (!schedule.start_date || !schedule.end_date || schedule.end_date <= schedule.start_date) {
    return null;
  }
  const toUtc = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const totalDays = Math.round((toUtc(schedule.end_date) - toUtc(schedule.start_date)) / 86400000) + 1;
  const currentDay = Math.round((toUtc(currentDate) - toUtc(schedule.start_date)) / 86400000) + 1;
  if (totalDays <= 1 || currentDay < 1 || currentDay > totalDays) return null;
  return `Hari ${currentDay}/${totalDays}`;
}

export function createEmptyInspectionReport(
  schedule: Schedule,
  units: Unit[]
): InspectionReport {
  return {
    execution_status: 'Belum Dilaporkan',
    units_checklist: buildInitialChecklist(schedule, units),
    constraints: '',
    ajay_status: 'Menunggu Dicek',
    ajay_notes: '',
  };
}

/**
 * Bangun daftar checklist unit otomatis dari inspection_report yang tersimpan,
 * atau pecah dari unit_descriptions (+ Qty) / unit_ids pada jadwal.
 */
export function buildInitialChecklist(
  schedule: Schedule,
  units: Unit[]
): InspectionUnitCheck[] {
  const category = normalizeScheduleCategory(schedule.agenda_type);
  if (category === 'Meeting' || category === 'Survey') {
    return [];
  }

  const existing = schedule.inspection_report?.units_checklist;
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.map((u, idx) => ({
      id: u.id || `u-${idx}`,
      name: u.name,
      status: u.status || 'belum',
      note: u.note || '',
    }));
  }

  if (category !== 'Riksa Uji') {
    // Untuk kegiatan Lainnya, tetap muat hanya jika memang ada deskripsi/unit lama tersimpan
    const hasLegacyUnits =
      (schedule.unit_descriptions?.some(d => Boolean(d?.trim())) ?? false) ||
      (schedule.unit_ids?.length ?? 0) > 0;
    if (!hasLegacyUnits) return [];
  }

  return expandUnitDescriptionsToChecklist(
    schedule.unit_descriptions,
    schedule.unit_ids,
    units
  );
}

export function getInspectionProgress(schedule: Schedule, units: Unit[]) {
  const report = schedule.inspection_report;
  const checklist = buildInitialChecklist(schedule, units);
  const totalUnits = checklist.length;
  const doneUnits = checklist.filter(u => u.status === 'selesai').length;
  const issueUnits = checklist.filter(u => u.status === 'kendala').length;
  const pendingUnits = Math.max(0, totalUnits - doneUnits - issueUnits);
  const status = report?.execution_status || 'Belum Dilaporkan';
  const hasLinks = sanitizeReportLinks(report?.links).length > 0;
  const hasExternalAttendees =
    normalizeScheduleCategory(schedule.agenda_type) !== 'Riksa Uji' &&
    sanitizeExternalAttendees(report?.external_attendees).length > 0;
  const hasNotes = Boolean(
    report?.result_summary?.trim() ||
      report?.constraints?.trim() ||
      report?.ajay_notes?.trim() ||
      hasLinks ||
      hasExternalAttendees
  );
  const hasReport = Boolean(
    report &&
      (status !== 'Belum Dilaporkan' ||
        doneUnits > 0 ||
        issueUnits > 0 ||
        hasNotes ||
        report.ajay_status !== 'Menunggu Dicek')
  );

  return {
    status,
    totalUnits,
    doneUnits,
    issueUnits,
    pendingUnits,
    hasReport,
    ajayStatus: report?.ajay_status || 'Menunggu Dicek',
  };
}

export function isMissingScheduleColumnError(msg: string, code?: string): boolean {
  const lower = (msg || '').toLowerCase();
  const isSchemaCode = code === '42703' || code === 'PGRST204';
  const mentionsMetaCol =
    lower.includes('hide_lead_expert') || lower.includes('inspection_report');
  return (
    mentionsMetaCol &&
    (isSchemaCode ||
      lower.includes('column') ||
      lower.includes('schema cache') ||
      lower.includes('field') ||
      lower.includes('pgrst204'))
  );
}

export function readLocalScheduleMetaMap(): Record<string, ScheduleMetaFallback> {
  try {
    const raw = localStorage.getItem(LOCAL_META_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeLocalScheduleMeta(
  scheduleId: string,
  meta: ScheduleMetaFallback
): void {
  if (!scheduleId) return;
  try {
    const map = readLocalScheduleMetaMap();
    map[scheduleId] = { ...(map[scheduleId] || {}), ...meta };
    localStorage.setItem(LOCAL_META_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function formatTeamNames(schedule: Schedule, manpowerList: Manpower[]): string {
  const names: string[] = [];
  if (!schedule.hide_lead_expert && schedule.lead_expert_id) {
    const lead = manpowerList.find(m => m.id === schedule.lead_expert_id);
    if (lead) names.push(`${lead.name} (Lead)`);
  }
  for (const sid of schedule.support_ids || []) {
    if (sid.startsWith('vendor:')) {
      names.push(`${sid.slice(7)} (Vendor)`);
    } else {
      const m = manpowerList.find(p => p.id === sid);
      if (m) names.push(m.name);
    }
  }
  return names.length > 0 ? names.join(', ') : 'Belum ditentukan';
}

function formatDateIndo(dateStr: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  return `${days[dt.getDay()]}, ${dt.getDate()} ${months[dt.getMonth()]} ${dt.getFullYear()}`;
}

function formatMonthIndo(dateStr: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return dateStr;
  const [y, m] = dateStr.slice(0, 10).split('-').map(Number);
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  return `${months[m - 1] || ''} ${y}`;
}

function formatGroupedUnitsLines(checklist: InspectionUnitCheck[], compact = false): string[] {
  const groups = groupChecklistByBaseName(checklist);
  const lines: string[] = [];
  const indent = compact ? '   ↳ ' : '';

  groups.forEach((g, idx) => {
    const total = g.items.length;
    if (total === 1) {
      const item = g.items[0];
      const icon = item.status === 'selesai' ? '✅' : item.status === 'kendala' ? '⚠️' : '⏳';
      const stLabel = item.status === 'selesai' ? 'Selesai' : item.status === 'kendala' ? 'Kendala' : 'Belum';
      const noteTxt = item.note?.trim() ? ` (${item.note.trim()})` : '';
      lines.push(`${indent}${icon} ${compact ? '' : `${idx + 1}. `}${g.baseName} — ${stLabel}${noteTxt}`);
      return;
    }

    const remaining = g.pending + g.issues;
    const icon = remaining === 0 ? '✅' : g.done > 0 ? '🟡' : g.issues > 0 ? '⚠️' : '⏳';
    const remInfo = remaining > 0 ? ` · Sisa ${remaining} unit` : '';
    lines.push(`${indent}${icon} ${compact ? '' : `${idx + 1}. `}${g.baseName}: ${g.done}/${total} Selesai${remInfo}`);

    // Tampilkan catatan spesifik per nomor unit jika ada
    g.items.forEach(item => {
      if (item.status === 'kendala' || item.note?.trim()) {
        const subIcon = item.status === 'kendala' ? '⚠️' : item.status === 'selesai' ? '✅' : '⏳';
        const subNote = item.note?.trim() ? `: ${item.note.trim()}` : ' (Kendala)';
        lines.push(`${compact ? '      ' : '     '}${subIcon} ${item.name}${subNote}`);
      }
    });
  });

  return lines;
}

function formatCompletedUnitsInline(checklist: InspectionUnitCheck[]): string {
  const groups = groupChecklistByBaseName(checklist);
  return groups
    .map(g => (g.items.length > 1 ? `${g.baseName} (${g.items.length} Unit)` : g.baseName))
    .join(', ');
}

function formatLinkLine(link: ReportLinkItem): string {
  return link.label ? `${link.label} — ${link.url}` : link.url;
}

export function formatSingleReportWhatsapp(
  schedule: Schedule,
  manpowerList: Manpower[],
  units: Unit[],
  reportOverride?: InspectionReport
): string {
  const ui = getReportUiConfig(schedule.agenda_type);
  const report = reportOverride || schedule.inspection_report || createEmptyInspectionReport(schedule, units);
  const category = normalizeScheduleCategory(schedule.agenda_type);
  const checklist =
    category === 'Meeting' || category === 'Survey'
      ? []
      : report.units_checklist.length > 0
        ? report.units_checklist
        : buildInitialChecklist(schedule, units);
  const doneCount = checklist.filter(u => u.status === 'selesai').length;
  const remainingCount = Math.max(0, checklist.length - doneCount);
  const links = sanitizeReportLinks(report.links);
  const externalAttendees =
    category !== 'Riksa Uji' ? sanitizeExternalAttendees(report.external_attendees) : [];

  const agendaLabel = getCustomAgendaLabel(schedule);

  const statusEmoji =
    report.execution_status === 'Terlaksana Penuh'
      ? '✅'
      : report.execution_status === 'Terlaksana Sebagian'
        ? '🟡'
        : report.execution_status === 'Tertunda'
          ? '🔴'
          : '⏳';

  const unitSummary = checklist.length > 0
    ? ` (${doneCount}/${checklist.length} Unit${remainingCount > 0 ? `, Sisa ${remainingCount}` : ''})`
    : '';

  const dateDisplay = schedule.end_date && schedule.end_date > schedule.start_date
    ? `${formatDateIndo(schedule.start_date)} s.d. ${formatDateIndo(schedule.end_date)}`
    : formatDateIndo(schedule.start_date);

  let text = `*${ui.singleWaTitle}*\n`;
  text += `🏢 ${category === 'Riksa Uji' ? 'Klien' : 'Instansi / Klien'}: *${schedule.client_name}*\n`;
  text += `⚙️ Kegiatan: ${agendaLabel}\n`;
  text += `📅 Tanggal: ${dateDisplay}\n`;
  text += `👥 Tim: ${formatTeamNames(schedule, manpowerList)}\n`;
  if (externalAttendees.length > 0) {
    text += `🤝 Pihak Eksternal: ${formatExternalAttendeesText(externalAttendees)}\n`;
  }
  text += `📌 Status: ${statusEmoji} *${report.execution_status.toUpperCase()}${unitSummary}*\n`;

  if (report.result_summary?.trim()) {
    text += `\n*${ui.summaryLabel || 'Ringkasan Hasil'}:*\n• ${report.result_summary.trim().replace(/\n/g, '\n• ')}\n`;
  }

  if (checklist.length > 0) {
    text += `\n*Rincian Unit:*\n`;
    text += formatGroupedUnitsLines(checklist, false).join('\n') + '\n';
  }

  if (report.constraints?.trim()) {
    text += `\n*${ui.constraintsLabel}:*\n• ${report.constraints.trim().replace(/\n/g, '\n• ')}\n`;
  }

  if (links.length > 0) {
    text += `\n*Tautan Lampiran:*\n`;
    links.forEach(link => {
      text += `• ${formatLinkLine(link)}\n`;
    });
  }

  text += `\n*Pengondisian:*\n`;
  text += `• Status: *${report.ajay_status}*\n`;
  if (report.ajay_notes?.trim()) {
    text += `• Tindak Lanjut: ${report.ajay_notes.trim()}\n`;
  }

  if (report.reported_by) {
    text += `\n_Dilaporkan: ${report.reported_by}`;
    if (report.conditioned_by && report.conditioned_by !== report.reported_by) {
      text += ` | Dikondisikan: ${report.conditioned_by}`;
    }
    text += `_`;
  }

  return text;
}

function buildRecapHeaderTitle(
  period: 'daily' | 'weekly' | 'monthly',
  onlyIssues: boolean,
  categoryFilter?: ReportCategoryFilter
): string {
  const periodLabel = period === 'daily' ? 'HARIAN' : period === 'weekly' ? 'MINGGUAN' : 'BULANAN';
  const cats = categoryFilter?.categories;
  const onlyCat = cats && cats.length === 1 ? cats[0] : null;

  if (onlyIssues) {
    if (onlyCat === 'Riksa Uji') {
      return `*LAPORAN KENDALA & SISA UNIT ${periodLabel}*`;
    }
    return `*LAPORAN KENDALA & BELUM SELESAI ${periodLabel}*`;
  }
  if (onlyCat === 'Riksa Uji') return `*LAPORAN HASIL RIKSA UJI ${periodLabel}*`;
  if (onlyCat === 'Meeting') return `*LAPORAN HASIL MEETING ${periodLabel}*`;
  if (onlyCat === 'Survey') return `*LAPORAN HASIL SURVEY ${periodLabel}*`;
  return `*LAPORAN HASIL KEGIATAN ${periodLabel}*`;
}

export function formatPeriodTechnicalRecapWhatsapp(
  schedules: Schedule[],
  manpowerList: Manpower[],
  units: Unit[],
  selectedDate: string,
  period: 'daily' | 'weekly' | 'monthly',
  onlyIssues = false,
  categoryFilter?: ReportCategoryFilter
): string {
  const { titlePeriod } = getPeriodRange(selectedDate, period);
  const periodSchedules = filterSchedulesByPeriod(schedules, selectedDate, period);
  const hasSelectedCategories = !categoryFilter || categoryFilter.categories.length > 0;
  const matchedSchedules = hasSelectedCategories
    ? periodSchedules.filter(s => matchesReportCategoryFilter(s, categoryFilter))
    : [];

  const filtered = onlyIssues
    ? matchedSchedules.filter(s => {
        const prog = getInspectionProgress(s, units);
        return (
          prog.status === 'Terlaksana Sebagian' ||
          prog.status === 'Tertunda' ||
          prog.issueUnits > 0 ||
          (prog.pendingUnits > 0 && prog.hasReport) ||
          Boolean(s.inspection_report?.constraints?.trim())
        );
      })
    : matchedSchedules;

  const headerTitle = buildRecapHeaderTitle(period, onlyIssues, categoryFilter);

  let text = `${headerTitle}\n`;
  text += `📅 ${titlePeriod}\n`;
  if (
    categoryFilter &&
    categoryFilter.categories.includes('Lainnya') &&
    Array.isArray(categoryFilter.customLainnyaLabels) &&
    categoryFilter.customLainnyaLabels.length > 0
  ) {
    text += `🏷️ Kegiatan Lainnya: ${categoryFilter.customLainnyaLabels.join(', ')}\n`;
  }
  text += `━━━━━━━━━━━━━━━━━━\n\n`;

  if (!hasSelectedCategories) {
    text += `• Pilih minimal 1 jenis kegiatan untuk menampilkan laporan.\n\n_dibuat oleh: AksaraSyncAI_`;
    return text;
  }

  if (matchedSchedules.length === 0) {
    text += `• Tidak ada jadwal kegiatan yang cocok dengan filter pada periode ini.\n\n_dibuat oleh: AksaraSyncAI_`;
    return text;
  }

  let fullCount = 0;
  let partialCount = 0;
  let delayedCount = 0;
  let unrepCount = 0;
  let totalAllUnits = 0;
  let totalDoneUnits = 0;

  matchedSchedules.forEach(s => {
    const prog = getInspectionProgress(s, units);
    totalAllUnits += prog.totalUnits;
    totalDoneUnits += prog.doneUnits;
    if (prog.status === 'Terlaksana Penuh') fullCount++;
    else if (prog.status === 'Terlaksana Sebagian') partialCount++;
    else if (prog.status === 'Tertunda') delayedCount++;
    else unrepCount++;
  });

  const summaryBadges = [
    fullCount > 0 ? `✅ ${fullCount} Penuh` : '',
    partialCount > 0 ? `🟡 ${partialCount} Sebagian` : '',
    delayedCount > 0 ? `🔴 ${delayedCount} Tertunda` : '',
    unrepCount > 0 ? `⏳ ${unrepCount} Belum Lapor` : '',
  ].filter(Boolean);

  text += `📊 *Ringkasan (${matchedSchedules.length} Jadwal`;
  if (totalAllUnits > 0) text += ` · ${totalDoneUnits}/${totalAllUnits} Unit Selesai`;
  text += `):*\n`;
  if (summaryBadges.length > 0) {
    text += `${summaryBadges.join('  |  ')}\n`;
  }
  text += `\n`;

  if (filtered.length === 0) {
    text += `✅ Tidak ada kendala atau jadwal belum selesai pada periode ini.\n\n_dibuat oleh: AksaraSyncAI_`;
    return text;
  }

  filtered.forEach((s, idx) => {
    const prog = getInspectionProgress(s, units);
    const report = s.inspection_report;
    const checklist = buildInitialChecklist(s, units);
    const links = sanitizeReportLinks(report?.links);
    const externalAttendees =
      normalizeScheduleCategory(s.agenda_type) !== 'Riksa Uji'
        ? sanitizeExternalAttendees(report?.external_attendees)
        : [];
    const statusIcon =
      prog.status === 'Terlaksana Penuh'
        ? '✅'
        : prog.status === 'Terlaksana Sebagian'
          ? '🟡'
          : prog.status === 'Tertunda'
            ? '🔴'
            : '⏳';
    const agendaLabel = getCustomAgendaLabel(s);
    const dayTag = period === 'daily' ? getDayIndexLabel(s, selectedDate) : null;
    const dateTag = period !== 'daily'
      ? `${s.start_date}${s.end_date && s.end_date > s.start_date ? ` s.d. ${s.end_date}` : ''}`
      : '';
    const subTags = [agendaLabel, dayTag, dateTag].filter(Boolean).join(' · ');

    const hasUnitNotes = checklist.some(u => Boolean(u.note?.trim()));
    const isAllUnitsDoneClean =
      prog.status === 'Terlaksana Penuh' &&
      checklist.length > 0 &&
      prog.pendingUnits === 0 &&
      prog.issueUnits === 0 &&
      !hasUnitNotes;

    text += `*${idx + 1}. ${statusIcon} ${s.client_name}*\n`;
    text += `   _${subTags}_\n`;
    text += `   Tim: ${formatTeamNames(s, manpowerList)}\n`;
    if (externalAttendees.length > 0) {
      text += `   Pihak Eksternal: ${formatExternalAttendeesText(externalAttendees)}\n`;
    }

    if (isAllUnitsDoneClean) {
      text += `   Hasil: *Terlaksana Penuh (${prog.doneUnits}/${prog.totalUnits} Unit)* — ${formatCompletedUnitsInline(checklist)}\n`;
    } else {
      text += `   Hasil: *${prog.status}*${prog.totalUnits > 0 ? ` (${prog.doneUnits}/${prog.totalUnits} Unit selesai)` : ''}\n`;
      if (checklist.length > 0 && prog.hasReport) {
        const groupedLines = formatGroupedUnitsLines(checklist, true);
        if (groupedLines.length > 0) {
          text += groupedLines.join('\n') + '\n';
        }
      }
    }

    if (report?.result_summary?.trim()) {
      text += `   ↳ Ringkasan: ${report.result_summary.trim().replace(/\n+/g, '; ')}\n`;
    }

    if (report?.constraints?.trim()) {
      text += `   ↳ Kendala: ${report.constraints.trim().replace(/\n+/g, '; ')}\n`;
    }

    if (links.length > 0) {
      links.forEach(link => {
        text += `   ↳ Tautan: ${formatLinkLine(link)}\n`;
      });
    }

    const showConditionLine =
      report?.ajay_status &&
      (report.ajay_notes?.trim() ||
        (report.ajay_status !== 'Menunggu Dicek' &&
          !(prog.status === 'Terlaksana Penuh' && report.ajay_status === 'Selesai')));
    if (showConditionLine && report?.ajay_status) {
      const cleanNote = report.ajay_notes?.trim().replace(/\n+/g, '; ');
      text += `   ↳ Pengondisian: *${report.ajay_status}*${cleanNote ? ` — ${cleanNote}` : ''}\n`;
    }
    text += `\n`;
  });

  text += `_dibuat oleh: AksaraSyncAI_`;
  return text;
}

export function formatDailyRecapWhatsapp(
  schedules: Schedule[],
  manpowerList: Manpower[],
  units: Unit[],
  selectedDate: string,
  onlyIssues = false,
  categoryFilter?: ReportCategoryFilter
): string {
  return formatPeriodTechnicalRecapWhatsapp(
    schedules,
    manpowerList,
    units,
    selectedDate,
    'daily',
    onlyIssues,
    categoryFilter
  );
}
