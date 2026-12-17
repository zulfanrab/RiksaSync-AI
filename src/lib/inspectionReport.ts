import type {
  InspectionReport,
  InspectionUnitCheck,
  Manpower,
  Schedule,
  Unit,
} from '../types';
import {
  expandUnitDescriptionsToChecklist,
  groupChecklistByBaseName,
} from './unitQuantity';

export const SCHEDULE_META_URL_PREFIX = 'sys://schedule-meta/';
const LOCAL_META_KEY = 'riksasync_schedule_meta_v1';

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
  const existing = schedule.inspection_report?.units_checklist;
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.map((u, idx) => ({
      id: u.id || `u-${idx}`,
      name: u.name,
      status: u.status || 'belum',
      note: u.note || '',
    }));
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
  const remainingCount = Math.max(0, checklist.length - doneCount);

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

  const unitSummary = checklist.length > 0
    ? ` (${doneCount}/${checklist.length} Unit${remainingCount > 0 ? `, Sisa ${remainingCount}` : ''})`
    : '';

  const dateDisplay = schedule.end_date && schedule.end_date > schedule.start_date
    ? `${formatDateIndo(schedule.start_date)} s.d. ${formatDateIndo(schedule.end_date)}`
    : formatDateIndo(schedule.start_date);

  let text = `*LAPORAN HASIL PEMERIKSAAN*\n`;
  text += `🏢 Klien: *${schedule.client_name}*\n`;
  text += `⚙️ Kegiatan: ${agendaLabel}\n`;
  text += `📅 Tanggal: ${dateDisplay}\n`;
  text += `👥 Tim: ${formatTeamNames(schedule, manpowerList)}\n`;
  text += `📌 Status: ${statusEmoji} *${report.execution_status.toUpperCase()}${unitSummary}*\n`;

  if (checklist.length > 0) {
    text += `\n*Rincian Unit:*\n`;
    text += formatGroupedUnitsLines(checklist, false).join('\n') + '\n';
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

export function formatPeriodTechnicalRecapWhatsapp(
  schedules: Schedule[],
  manpowerList: Manpower[],
  units: Unit[],
  selectedDate: string,
  period: 'daily' | 'weekly' | 'monthly',
  onlyIssues = false
): string {
  const [y, m, d] = (selectedDate || '').slice(0, 10).split('-').map(Number);
  const baseDate = y && m && d ? new Date(y, m - 1, d) : new Date();
  const fmt = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  let rangeStart = selectedDate;
  let rangeEnd = selectedDate;
  let titlePeriod = formatDateIndo(selectedDate);

  if (period === 'weekly') {
    const day = baseDate.getDay();
    const diffToMon = baseDate.getDate() - day + (day === 0 ? -6 : 1);
    const mon = new Date(baseDate.getFullYear(), baseDate.getMonth(), diffToMon);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    rangeStart = fmt(mon);
    rangeEnd = fmt(sun);
    titlePeriod = `${formatDateIndo(rangeStart)} s.d. ${formatDateIndo(rangeEnd)}`;
  } else if (period === 'monthly') {
    const first = new Date(baseDate.getFullYear(), baseDate.getMonth(), 1);
    const last = new Date(baseDate.getFullYear(), baseDate.getMonth() + 1, 0);
    rangeStart = fmt(first);
    rangeEnd = fmt(last);
    titlePeriod = `Bulan ${formatMonthIndo(selectedDate)}`;
  }

  const matchedSchedules = schedules
    .filter(s => {
      if (!s.start_date) return false;
      const endDate = s.end_date || s.start_date;
      return s.start_date <= rangeEnd && endDate >= rangeStart;
    })
    .sort((a, b) => a.start_date.localeCompare(b.start_date));

  const filtered = onlyIssues
    ? matchedSchedules.filter(s => {
        const prog = getInspectionProgress(s, units);
        return (
          prog.status === 'Terlaksana Sebagian' ||
          prog.status === 'Tertunda' ||
          prog.issueUnits > 0 ||
          prog.pendingUnits > 0 && prog.hasReport ||
          Boolean(s.inspection_report?.constraints?.trim())
        );
      })
    : matchedSchedules;

  const headerTitle = onlyIssues
    ? '*REPORT KENDALA & SISA UNIT (AJAY)*'
    : period === 'daily'
      ? '*REPORT TEKNIS HARIAN (AJAY)*'
      : period === 'weekly'
        ? '*REPORT TEKNIS MINGGUAN (AJAY)*'
        : '*REPORT TEKNIS BULANAN (AJAY)*';

  let text = `${headerTitle}\n`;
  text += `📅 ${titlePeriod}\n`;
  text += `━━━━━━━━━━━━━━━━━━\n\n`;

  if (matchedSchedules.length === 0) {
    text += `• Tidak ada jadwal kegiatan pada periode ini.\n\n_made by: AksaraSyncAI_`;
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
    text += `✅ Tidak ada kendala atau sisa unit tertunda pada periode ini.\n\n_made by: AksaraSyncAI_`;
    return text;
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

    if (report?.constraints?.trim()) {
      text += `   ↳ Kendala: ${report.constraints.trim().replace(/\n+/g, '; ')}\n`;
    }
    const showAjayLine =
      report?.ajay_status &&
      (report.ajay_notes?.trim() ||
        (report.ajay_status !== 'Menunggu Dicek' &&
          !(prog.status === 'Terlaksana Penuh' && report.ajay_status === 'Selesai')));
    if (showAjayLine && report?.ajay_status) {
      const cleanNote = report.ajay_notes?.trim().replace(/\n+/g, '; ');
      text += `   ↳ Tindak Lanjut Ajay: *${report.ajay_status}*${cleanNote ? ` — ${cleanNote}` : ''}\n`;
    }
    text += `\n`;
  });

  text += `_made by: AksaraSyncAI_`;
  return text;
}

export function formatDailyRecapWhatsapp(
  schedules: Schedule[],
  manpowerList: Manpower[],
  units: Unit[],
  selectedDate: string,
  onlyIssues = false
): string {
  return formatPeriodTechnicalRecapWhatsapp(
    schedules,
    manpowerList,
    units,
    selectedDate,
    'daily',
    onlyIssues
  );
}
