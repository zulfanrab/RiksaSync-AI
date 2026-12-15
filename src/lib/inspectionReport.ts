import type {
  InspectionReport,
  InspectionUnitCheck,
  Manpower,
  Schedule,
  Unit,
} from '../types';

export const SCHEDULE_META_URL_PREFIX = 'sys://schedule-meta/';
const LOCAL_META_KEY = 'riksasync_schedule_meta_v1';

export interface ScheduleMetaFallback {
  hide_lead_expert?: boolean;
  inspection_report?: InspectionReport;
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
 * atau fallback dari unit_descriptions / unit_ids pada jadwal.
 */
export function buildInitialChecklist(
  schedule: Schedule,
  units: Unit[]
): InspectionUnitCheck[] {
  const existing = schedule.inspection_report?.units_checklist;
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.map((u, idx) => ({
      id: u.id || `u-${idx}`,
      name: u.name,
      status: u.status || 'belum',
      note: u.note || '',
    }));
  }

  const descItems = (schedule.unit_descriptions || [])
    .map(d => d.trim())
    .filter(Boolean);
  if (descItems.length > 0) {
    return descItems.map((name, idx) => ({
      id: `desc-${idx}`,
      name,
      status: 'belum',
      note: '',
    }));
  }

  const unitItems = (schedule.unit_ids || [])
    .map(uid => units.find(u => u.id === uid)?.unit_name)
    .filter((n): n is string => Boolean(n));
  if (unitItems.length > 0) {
    return unitItems.map((name, idx) => ({
      id: `unit-${idx}`,
      name,
      status: 'belum',
      note: '',
    }));
  }

  return [];
}

export function getInspectionProgress(schedule: Schedule, units: Unit[]) {
  const report = schedule.inspection_report;
  const checklist = buildInitialChecklist(schedule, units);
  const totalUnits = checklist.length;
  const doneUnits = checklist.filter(u => u.status === 'selesai').length;
  const issueUnits = checklist.filter(u => u.status === 'kendala').length;
  const pendingUnits = Math.max(0, totalUnits - doneUnits - issueUnits);
  const status = report?.execution_status || 'Belum Dilaporkan';
  const hasNotes = Boolean(report?.constraints?.trim() || report?.ajay_notes?.trim());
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

export function isMissingScheduleColumnError(msg: string): boolean {
  const lower = (msg || '').toLowerCase();
  return (
    (lower.includes('hide_lead_expert') || lower.includes('inspection_report')) &&
    (lower.includes('column') || lower.includes('schema cache') || lower.includes('pgrst204'))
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

export function formatSingleReportWhatsapp(
  schedule: Schedule,
  manpowerList: Manpower[],
  units: Unit[],
  reportOverride?: InspectionReport
): string {
  const report = reportOverride || schedule.inspection_report || createEmptyInspectionReport(schedule, units);
  const checklist = report.units_checklist.length > 0
    ? report.units_checklist
    : buildInitialChecklist(schedule, units);
  const doneCount = checklist.filter(u => u.status === 'selesai').length;

  const agendaLabel =
    schedule.agenda_type === 'Lainnya'
      ? schedule.manual_agenda || 'Lainnya'
      : schedule.agenda_type || 'Riksa Uji';

  const statusEmoji =
    report.execution_status === 'Terlaksana Penuh'
      ? '✅'
      : report.execution_status === 'Terlaksana Sebagian'
        ? '🟡'
        : report.execution_status === 'Tertunda'
          ? '🔴'
          : '⏳';

  const unitSummary = checklist.length > 0 ? ` (${doneCount}/${checklist.length} Unit)` : '';

  let text = `*LAPORAN HASIL PEMERIKSAAN*\n`;
  text += `🏢 Klien: *${schedule.client_name}*\n`;
  text += `⚙️ Kegiatan: ${agendaLabel}\n`;
  text += `📅 Tanggal: ${formatDateIndo(schedule.start_date)}\n`;
  text += `👥 Tim: ${formatTeamNames(schedule, manpowerList)}\n`;
  text += `📌 Status: ${statusEmoji} *${report.execution_status.toUpperCase()}${unitSummary}*\n`;

  if (checklist.length > 0) {
    text += `\n*Rincian Unit:*\n`;
    checklist.forEach((u, idx) => {
      const icon = u.status === 'selesai' ? '✅' : u.status === 'kendala' ? '⚠️' : '⏳';
      const stLabel = u.status === 'selesai' ? 'Selesai' : u.status === 'kendala' ? 'Kendala' : 'Belum';
      text += `${icon} ${idx + 1}. ${u.name} — ${stLabel}${u.note?.trim() ? ` (${u.note.trim()})` : ''}\n`;
    });
  }

  if (report.constraints?.trim()) {
    text += `\n*Kendala / Catatan Lapangan:*\n• ${report.constraints.trim().replace(/\n/g, '\n• ')}\n`;
  }

  text += `\n*Pengondisian Teknis (Ajay):*\n`;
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

export function formatDailyRecapWhatsapp(
  schedules: Schedule[],
  manpowerList: Manpower[],
  units: Unit[],
  selectedDate: string,
  onlyIssues = false
): string {
  const daySchedules = schedules.filter(s => {
    const endDate = s.end_date || s.start_date;
    return Boolean(s.start_date) && selectedDate >= s.start_date && selectedDate <= endDate;
  });

  const filtered = onlyIssues
    ? daySchedules.filter(s => {
        const prog = getInspectionProgress(s, units);
        return (
          prog.status === 'Terlaksana Sebagian' ||
          prog.status === 'Tertunda' ||
          prog.issueUnits > 0 ||
          Boolean(s.inspection_report?.constraints?.trim())
        );
      })
    : daySchedules;

  let text = onlyIssues
    ? `*REKAP KENDALA & TINDAK LANJUT RIKSA*\n`
    : `*REKAP HASIL PEMERIKSAAN HARIAN*\n`;
  text += `📅 ${formatDateIndo(selectedDate)}\n`;
  text += `━━━━━━━━━━━━━━━━━━\n\n`;

  if (daySchedules.length === 0) {
    text += `• Tidak ada jadwal kegiatan pada tanggal ini.\n`;
    return text + `\n_made by: AksaraSyncAI_`;
  }

  let fullCount = 0;
  let partialCount = 0;
  let delayedCount = 0;
  let unrepCount = 0;
  daySchedules.forEach(s => {
    const st = getInspectionProgress(s, units).status;
    if (st === 'Terlaksana Penuh') fullCount++;
    else if (st === 'Terlaksana Sebagian') partialCount++;
    else if (st === 'Tertunda') delayedCount++;
    else unrepCount++;
  });

  text += `📊 Ringkasan (${daySchedules.length} Jadwal): ✅ ${fullCount} Penuh | 🟡 ${partialCount} Sebagian | 🔴 ${delayedCount} Tertunda | ⏳ ${unrepCount} Belum Lapor\n\n`;

  if (filtered.length === 0) {
    text += `✅ Tidak ada kendala atau jadwal tertunda pada tanggal ini.\n`;
    return text + `\n_made by: AksaraSyncAI_`;
  }

  filtered.forEach((s, idx) => {
    const prog = getInspectionProgress(s, units);
    const report = s.inspection_report;
    const checklist = buildInitialChecklist(s, units);
    const statusIcon =
      prog.status === 'Terlaksana Penuh'
        ? '✅'
        : prog.status === 'Terlaksana Sebagian'
          ? '🟡'
          : prog.status === 'Tertunda'
            ? '🔴'
            : '⏳';
    const agendaLabel =
      s.agenda_type === 'Lainnya' ? s.manual_agenda || 'Lainnya' : s.agenda_type || 'Riksa Uji';

    text += `*${idx + 1}. ${statusIcon} ${s.client_name}* (${agendaLabel})\n`;
    text += `• Tim: ${formatTeamNames(s, manpowerList)}\n`;
    text += `• Hasil: *${prog.status}*${prog.totalUnits > 0 ? ` — ${prog.doneUnits}/${prog.totalUnits} Unit selesai` : ''}\n`;

    if (checklist.length > 0 && (prog.issueUnits > 0 || prog.pendingUnits > 0) && prog.hasReport) {
      const pendingOrIssue = checklist.filter(u => u.status !== 'selesai');
      pendingOrIssue.forEach(u => {
        const icon = u.status === 'kendala' ? '⚠️' : '⏳';
        text += `   ${icon} ${u.name}${u.note?.trim() ? ` (${u.note.trim()})` : ''}\n`;
      });
    }

    if (report?.constraints?.trim()) {
      text += `• Kendala: ${report.constraints.trim()}\n`;
    }
    if (report?.ajay_status && (report.ajay_status !== 'Menunggu Dicek' || report.ajay_notes?.trim())) {
      text += `• Pengondisian Ajay: *${report.ajay_status}*${report.ajay_notes?.trim() ? ` — ${report.ajay_notes.trim()}` : ''}\n`;
    }
    text += `\n`;
  });

  text += `_made by: AksaraSyncAI_`;
  return text;
}
