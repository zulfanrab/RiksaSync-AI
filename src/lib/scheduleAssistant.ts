import type { Manpower, ManpowerAbsence, Schedule, Unit } from '../types';
import { toWibDate } from './dateUtils';
import {
  addDaysIso,
  getCustomAgendaLabel,
  getInspectionProgress,
  normalizeScheduleCategory,
  type ScheduleCategory,
} from './inspectionReport';
import { isInternalManpower } from './manpowerFilter';
import { formatUnitDescriptionWithQty } from './unitQuantity';

export interface AssistantScheduleCard {
  id: string;
  client_name: string;
  start_date: string;
  end_date: string;
  time_label: string;
  agenda_label: string;
  status: Schedule['status'];
  priority: Schedule['priority'];
  team_label: string;
  units_label: string;
  progress_label?: string;
  constraints?: string;
}

export interface AssistantDraftSchedule {
  client_name: string;
  start_date: string;
  end_date: string;
  start_time: string;
  is_until_finished: boolean;
  agenda_type: 'Riksa Uji' | 'Meeting' | 'Survey' | 'Lainnya';
  unit_ids: string[];
  unit_descriptions: string[];
  lead_expert_id?: string;
  support_ids: string[];
  priority: 'P1' | 'P2' | 'P3';
}

export interface LocalAssistantResponse {
  handled: boolean;
  reply: string;
  cards?: AssistantScheduleCard[];
  draft?: AssistantDraftSchedule;
  intent?:
    | 'client'
    | 'date'
    | 'availability'
    | 'person'
    | 'issues'
    | 'conflicts'
    | 'draft'
    | 'summary'
    | 'none';
}

export interface AssistantDataContext {
  schedules: Schedule[];
  manpowerList: Manpower[];
  units: Unit[];
  absences: ManpowerAbsence[];
  todayIso?: string;
}

const DAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const MONTH_NAME_MAP: Record<string, number> = {
  januari: 1, jan: 1,
  februari: 2, feb: 2, pebruari: 2,
  maret: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5,
  juni: 6, jun: 6,
  juli: 7, jul: 7,
  agustus: 8, agu: 8, agt: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, oct: 10,
  november: 11, nov: 11, nop: 11,
  desember: 12, des: 12, dec: 12,
};

const DAY_NAME_MAP: Record<string, number> = {
  minggu: 0, ahad: 0,
  senin: 1,
  selasa: 2,
  rabu: 3,
  kamis: 4,
  jumat: 5, "jum'at": 5,
  sabtu: 6,
};

const STOP_WORDS = new Set([
  'jadwal', 'agenda', 'riksa', 'uji', 'kegiatan', 'proyek', 'project', 'inspeksi',
  'kapan', 'tanggal', 'tgl', 'hari', 'ini', 'besok', 'lusa', 'kemarin', 'minggu',
  'pekan', 'bulan', 'depan', 'lalu', 'cari', 'carikan', 'cek', 'cekin', 'lihat',
  'liat', 'tampilkan', 'tolong', 'dong', 'cuy', 'bro', 'min', 'kak', 'ya', 'yah',
  'apa', 'aja', 'saja', 'ada', 'yang', 'yg', 'di', 'ke', 'dari', 'untuk', 'buat',
  'bikin', 'sama', 'dengan', 'atau', 'dan', 'pada', 'pas', 'itu', 'nih', 'sih',
  'klien', 'client', 'perusahaan', 'pt', 'cv', 'ud', 'tbk', 'status',
  'gimana', 'bagaimana', 'siapa', 'mana', 'berapa', 'tim', 'team', 'orang',
  'personil', 'personel', 'manpower', 'unit', 'alat', 'hasil', 'catatan', 'laporan',
  'rekap', 'ringkasan', 'detail', 'info', 'informasi', 'please', 'pls',
  'terbaru', 'aktif', 'semua', 'seluruh', 'daftar', 'list',
  'bertugas', 'tugas', 'kerja', 'lapangan', 'kantor', 'meeting', 'rapat', 'survey', 'survei',
]);

const SKP_ALIASES: { skp: string; label: string; patterns: RegExp }[] = [
  { skp: 'PTP', label: 'PTP', patterns: /\b(ptp|genset|mesin|produksi|tenaga|kompresor|bubut|press|cnc)\b/i },
  { skp: 'PAA', label: 'PAA', patterns: /\b(paa|forklift|crane|hoist|excavator|loader|angkat|angkut|gondola|conveyor)\b/i },
  { skp: 'PUBT', label: 'PUBT', patterns: /\b(pubt|boiler|ketel|uap|bejana|tekan|tangki|autoclave|sterilizer|silo)\b/i },
  { skp: 'Elevator', label: 'Elevator & Eskalator', patterns: /\b(elevator|lift|eskalator|escalator|travelator)\b/i },
  { skp: 'Instalasi Listrik', label: 'Instalasi Listrik / Petir', patterns: /\b(listrik|panel|trafo|petir|penyalur petir|grounding|genset panel)\b/i },
  { skp: 'Angkur TKPK', label: 'Angkur & TKPK', patterns: /\b(angkur|tkpk|ketinggian|scaffolding|lifeline)\b/i },
];

const EQUIPMENT_KEYWORDS = [
  'Gondola', 'Forklift', 'Overhead Crane', 'Mobile Crane', 'Tower Crane', 'Hoist Crane', 'Crane',
  'Genset', 'Boiler', 'Bejana Tekan', 'Tangki Timbun', 'Kompresor', 'Lift Penumpang', 'Lift Barang',
  'Lift', 'Eskalator', 'Panel Listrik', 'Transformator', 'Instalasi Listrik', 'Instalasi Penyalur Petir',
  'Penyalur Petir', 'Fire Alarm', 'Hydrant', 'Sprinkler', 'APAR', 'Angkur', 'Scaffolding', 'Excavator',
  'Wheel Loader', 'Conveyor', 'Autoclave', 'Sterilizer', 'Chiller', 'Pompa Hydrant', 'MCFA',
];

function parseIsoYmd(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function toIsoLocal(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function formatIndonesianDateLabel(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso;
  const dt = parseIsoYmd(iso);
  return `${DAYS_ID[dt.getDay()]}, ${dt.getDate()} ${MONTHS_ID[dt.getMonth()]} ${dt.getFullYear()}`;
}

export function formatScheduleTimeRange(s: Schedule): string {
  if (s.start_time && (s.is_until_finished || !s.end_time)) {
    return `${s.start_time} WIB - Selesai`;
  }
  if (s.start_time && s.end_time) {
    return `${s.start_time}–${s.end_time} WIB`;
  }
  if (s.is_until_finished) return 'Sampai Selesai';
  return '09:00 WIB - Selesai';
}

export function resolveScheduleTeamText(s: Schedule, manpowerList: Manpower[]): string {
  const names: string[] = [];
  if (!s.hide_lead_expert && s.lead_expert_id) {
    const lead = manpowerList.find(m => m.id === s.lead_expert_id);
    if (lead) names.push(`${lead.name} (Lead)`);
  }
  for (const sid of s.support_ids || []) {
    if (!sid) continue;
    if (sid.startsWith('vendor:')) {
      names.push(`${sid.slice(7)} (Vendor)`);
    } else {
      const m = manpowerList.find(p => p.id === sid);
      if (m) names.push(m.name);
    }
  }
  return names.length > 0 ? names.join(', ') : 'Belum ditentukan';
}

export function resolveScheduleUnitsText(s: Schedule, units: Unit[]): string {
  if (s.unit_descriptions && s.unit_descriptions.length > 0) {
    return s.unit_descriptions.filter(Boolean).join(', ');
  }
  if (s.unit_ids && s.unit_ids.length > 0) {
    return s.unit_ids
      .map(id => units.find(u => u.id === id)?.unit_name)
      .filter(Boolean)
      .join(', ');
  }
  return '';
}

function toScheduleCard(
  s: Schedule,
  manpowerList: Manpower[],
  units: Unit[]
): AssistantScheduleCard {
  const prog = getInspectionProgress(s, units);
  let progressLabel: string | undefined;
  if (prog.hasReport) {
    progressLabel =
      prog.totalUnits > 0
        ? `${prog.status} (${prog.doneUnits}/${prog.totalUnits} unit${prog.pendingUnits + prog.issueUnits > 0 ? `, sisa ${prog.pendingUnits + prog.issueUnits}` : ''})`
        : prog.status;
  }

  return {
    id: s.id,
    client_name: s.client_name,
    start_date: s.start_date,
    end_date: s.end_date || s.start_date,
    time_label: formatScheduleTimeRange(s),
    agenda_label: getCustomAgendaLabel(s),
    status: s.status,
    priority: s.priority,
    team_label: resolveScheduleTeamText(s, manpowerList),
    units_label: resolveScheduleUnitsText(s, units),
    progress_label: progressLabel,
    constraints: s.inspection_report?.constraints?.trim() || undefined,
  };
}

interface ParsedDateRange {
  start: string;
  end: string;
  label: string;
}

export function parseDateRangeFromQuery(
  query: string,
  todayIso: string
): ParsedDateRange | null {
  const q = query.toLowerCase().trim();
  const todayDt = parseIsoYmd(todayIso);
  const curYear = todayDt.getFullYear();
  const curMonth = todayDt.getMonth() + 1;

  // 1. Explicit YYYY-MM-DD
  const isoMatch = q.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    const iso = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    return { start: iso, end: iso, label: formatIndonesianDateLabel(iso) };
  }

  // 2. DD/MM/YYYY or DD-MM-YYYY or DD/MM
  const slashMatch = q.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](20\d{2}))?\b/);
  if (slashMatch) {
    const day = parseInt(slashMatch[1], 10);
    const mon = parseInt(slashMatch[2], 10);
    const yr = slashMatch[3] ? parseInt(slashMatch[3], 10) : curYear;
    if (day >= 1 && day <= 31 && mon >= 1 && mon <= 12) {
      const iso = `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { start: iso, end: iso, label: formatIndonesianDateLabel(iso) };
    }
  }

  // 3. "28 Desember 2026" / "tgl 28 des" / "28 desember"
  const monthNamesPattern = Object.keys(MONTH_NAME_MAP).join('|');
  const dayMonthRe = new RegExp(
    `\\b(?:tanggal|tgl\\.?\\s*)?(\\d{1,2})\\s+(${monthNamesPattern})(?:\\s+(20\\d{2}))?\\b`,
    'i'
  );
  const dmMatch = q.match(dayMonthRe);
  if (dmMatch) {
    const day = parseInt(dmMatch[1], 10);
    const mon = MONTH_NAME_MAP[dmMatch[2].toLowerCase()];
    const yr = dmMatch[3]
      ? parseInt(dmMatch[3], 10)
      : curMonth === 12 && mon === 1
        ? curYear + 1
        : curYear;
    if (day >= 1 && day <= 31 && mon) {
      const iso = `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { start: iso, end: iso, label: formatIndonesianDateLabel(iso) };
    }
  }

  // 4. Relative words
  if (/\b(hari ini|sekarang|today)\b/.test(q)) {
    return { start: todayIso, end: todayIso, label: `Hari Ini (${formatIndonesianDateLabel(todayIso)})` };
  }
  if (/\blusa\b/.test(q)) {
    const iso = addDaysIso(todayIso, 2);
    return { start: iso, end: iso, label: `Lusa (${formatIndonesianDateLabel(iso)})` };
  }
  if (/\b(besok|esok|tomorrow)\b/.test(q)) {
    const iso = addDaysIso(todayIso, 1);
    return { start: iso, end: iso, label: `Besok (${formatIndonesianDateLabel(iso)})` };
  }
  if (/\bkemarin\b/.test(q)) {
    const iso = addDaysIso(todayIso, -1);
    return { start: iso, end: iso, label: `Kemarin (${formatIndonesianDateLabel(iso)})` };
  }

  // 5. Weeks
  if (/\b(minggu|pekan)\s+depan\b/.test(q)) {
    const dow = todayDt.getDay();
    const diffToMon = todayDt.getDate() - dow + (dow === 0 ? -6 : 1) + 7;
    const mon = new Date(curYear, todayDt.getMonth(), diffToMon);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    const s = toIsoLocal(mon);
    const e = toIsoLocal(sun);
    return { start: s, end: e, label: `Minggu Depan (${s} s.d. ${e})` };
  }
  if (/\b(minggu|pekan)\s+ini\b/.test(q)) {
    const dow = todayDt.getDay();
    const diffToMon = todayDt.getDate() - dow + (dow === 0 ? -6 : 1);
    const mon = new Date(curYear, todayDt.getMonth(), diffToMon);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    const s = toIsoLocal(mon);
    const e = toIsoLocal(sun);
    return { start: s, end: e, label: `Minggu Ini (${s} s.d. ${e})` };
  }

  // 6. Months
  if (/\bbulan\s+depan\b/.test(q)) {
    const first = new Date(curYear, todayDt.getMonth() + 1, 1);
    const last = new Date(curYear, todayDt.getMonth() + 2, 0);
    return {
      start: toIsoLocal(first),
      end: toIsoLocal(last),
      label: `Bulan ${MONTHS_ID[first.getMonth()]} ${first.getFullYear()}`,
    };
  }
  if (/\bbulan\s+lalu\b/.test(q)) {
    const first = new Date(curYear, todayDt.getMonth() - 1, 1);
    const last = new Date(curYear, todayDt.getMonth(), 0);
    return {
      start: toIsoLocal(first),
      end: toIsoLocal(last),
      label: `Bulan ${MONTHS_ID[first.getMonth()]} ${first.getFullYear()}`,
    };
  }
  if (/\bbulan\s+ini\b/.test(q)) {
    const first = new Date(curYear, todayDt.getMonth(), 1);
    const last = new Date(curYear, todayDt.getMonth() + 1, 0);
    return {
      start: toIsoLocal(first),
      end: toIsoLocal(last),
      label: `Bulan ${MONTHS_ID[first.getMonth()]} ${first.getFullYear()}`,
    };
  }

  // 7. Named month without day: "bulan januari" / "desember 2026"
  const monthOnlyRe = new RegExp(`\\b(?:bulan\\s+)?(${monthNamesPattern})(?:\\s+(20\\d{2}))?\\b`, 'i');
  const moMatch = q.match(monthOnlyRe);
  if (moMatch && (q.includes('bulan') || moMatch[2] || /\b(jadwal|agenda|rekap|laporan|siapa)\b/.test(q))) {
    const mon = MONTH_NAME_MAP[moMatch[1].toLowerCase()];
    const yr = moMatch[2]
      ? parseInt(moMatch[2], 10)
      : curMonth === 12 && mon === 1
        ? curYear + 1
        : curYear;
    if (mon) {
      const first = new Date(yr, mon - 1, 1);
      const last = new Date(yr, mon, 0);
      return {
        start: toIsoLocal(first),
        end: toIsoLocal(last),
        label: `Bulan ${MONTHS_ID[mon - 1]} ${yr}`,
      };
    }
  }

  // 8. "tanggal 28" / "tgl 28" (without month -> current month)
  const tglMatch = q.match(/\b(?:tanggal|tgl\.?)\s*(\d{1,2})\b/i);
  if (tglMatch) {
    const day = parseInt(tglMatch[1], 10);
    if (day >= 1 && day <= 31) {
      const iso = `${curYear}-${String(curMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { start: iso, end: iso, label: formatIndonesianDateLabel(iso) };
    }
  }

  // 9. Specific weekday name ("senin", "rabu", "sabtu", ...) — skip "minggu ini/depan" already handled
  const weekdayMatch = q.match(/\b(senin|selasa|rabu|kamis|jum'?at|sabtu|minggu)\b/i);
  if (weekdayMatch) {
    const targetDow = DAY_NAME_MAP[weekdayMatch[1].toLowerCase()];
    if (targetDow !== undefined) {
      const curDow = todayDt.getDay();
      let delta = targetDow - curDow;
      if (delta < 0) delta += 7;
      const iso = addDaysIso(todayIso, delta);
      return { start: iso, end: iso, label: formatIndonesianDateLabel(iso) };
    }
  }

  return null;
}

function overlapsRange(s: Schedule, start: string, end: string): boolean {
  if (!s.start_date) return false;
  const sEnd = s.end_date || s.start_date;
  return s.start_date <= end && sEnd >= start;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findMentionedPeople(query: string, manpowerList: Manpower[]): Manpower[] {
  const qLower = query.toLowerCase();
  const hits: { person: Manpower; pos: number }[] = [];
  for (const m of manpowerList) {
    const candidates = [m.name, m.nama_panggilan, m.nama_lengkap]
      .map(v => (v || '').trim())
      .filter(v => v.length >= 3);
    let earliest = -1;
    for (const cand of candidates) {
      const re = new RegExp(`\\b${escapeRegExp(cand.toLowerCase())}\\b`, 'i');
      const match = re.exec(qLower);
      if (match && (earliest === -1 || match.index < earliest)) {
        earliest = match.index;
      }
    }
    if (earliest !== -1) hits.push({ person: m, pos: earliest });
  }
  hits.sort((a, b) => a.pos - b.pos);
  return hits.map(h => h.person);
}

function extractClientSearchTokens(query: string): string[] {
  const cleaned = query
    .toLowerCase()
    .replace(/\b20\d{2}-\d{1,2}-\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]20\d{2})?\b/g, ' ')
    .replace(/\b(?:tanggal|tgl\.?)\s*\d{1,2}\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ');

  return cleaned
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t.length >= 2 && !STOP_WORDS.has(t) && !MONTH_NAME_MAP[t] && DAY_NAME_MAP[t] === undefined && !/^\d+$/.test(t));
}

function sortSchedulesByRelevance(list: Schedule[], todayIso: string): Schedule[] {
  return [...list].sort((a, b) => {
    const aEnd = a.end_date || a.start_date;
    const bEnd = b.end_date || b.start_date;
    const aFuture = aEnd >= todayIso ? 0 : 1;
    const bFuture = bEnd >= todayIso ? 0 : 1;
    if (aFuture !== bFuture) return aFuture - bFuture;
    // Upcoming: nearest first (ASC); Past: most recent first (DESC)
    if (aFuture === 0) return a.start_date.localeCompare(b.start_date);
    return b.start_date.localeCompare(a.start_date);
  });
}

function formatScheduleBulletLines(
  list: Schedule[],
  manpowerList: Manpower[],
  units: Unit[],
  maxItems = 8
): string {
  const shown = list.slice(0, maxItems);
  const lines = shown.map((s, idx) => {
    const dateSpan =
      s.end_date && s.end_date > s.start_date
        ? `${formatIndonesianDateLabel(s.start_date)} s.d. ${formatIndonesianDateLabel(s.end_date)}`
        : formatIndonesianDateLabel(s.start_date);
    const team = resolveScheduleTeamText(s, manpowerList);
    const unitTxt = resolveScheduleUnitsText(s, units);
    const prog = getInspectionProgress(s, units);
    const statusTag = s.status === 'Completed' ? 'Selesai' : s.status === 'Draft' ? 'Draft' : 'Terjadwal';
    let line = `${idx + 1}. **${s.client_name}** (${getCustomAgendaLabel(s)} · ${statusTag})\n`;
    line += `   - Tanggal: ${dateSpan} · ${formatScheduleTimeRange(s)}\n`;
    line += `   - Tim: ${team}`;
    if (unitTxt) line += `\n   - Unit: ${unitTxt}`;
    if (prog.hasReport) {
      const unitProg = prog.totalUnits > 0 ? ` (${prog.doneUnits}/${prog.totalUnits} unit)` : '';
      line += `\n   - Hasil: **${prog.status}**${unitProg}`;
    }
    return line;
  });
  if (list.length > maxItems) {
    lines.push(`\n_...dan ${list.length - maxItems} jadwal lainnya._`);
  }
  return lines.join('\n');
}

function tryParseDraftSchedule(
  query: string,
  ctx: AssistantDataContext,
  todayIso: string
): LocalAssistantResponse | null {
  if (!/\b(buat|bikin|tambah|plot|plotting|jadwalkan)\b/i.test(query)) {
    return null;
  }
  if (!/\b(jadwal|agenda|riksa|meeting|survey|klien|pt|cv|rs|bank|hotel|pabrik)\b/i.test(query)) {
    return null;
  }

  const qLower = query.toLowerCase();
  const agendaType: AssistantDraftSchedule['agenda_type'] = /\bmeeting\b|\brapat\b/i.test(qLower)
    ? 'Meeting'
    : /\bsurvey\b|\bsurvei\b/i.test(qLower)
      ? 'Survey'
      : 'Riksa Uji';

  const dateRange = parseDateRangeFromQuery(query, todayIso);
  const startDate = dateRange?.start || addDaysIso(todayIso, 1);
  const endDate = dateRange?.end || startDate;

  // Time: "jam 09:00" / "jam 9" / "pukul 10.30"
  const timeMatch = query.match(/\b(?:jam|pukul)\s*(\d{1,2})(?:[:.](\d{2}))?\b/i);
  const startTime = timeMatch
    ? `${timeMatch[1].padStart(2, '0')}:${(timeMatch[2] || '00').padStart(2, '0')}`
    : '09:00';

  // Priority
  const priority: 'P1' | 'P2' | 'P3' = /\bp1\b|urgent|mendesak|prioritas tinggi/i.test(qLower)
    ? 'P1'
    : /\bp3\b|rendah/i.test(qLower)
      ? 'P3'
      : 'P2';

  // Extract equipment + quantities
  const unitDescriptions: string[] = [];
  const matchedUnitIds = new Set<string>();
  const matchedEquipLower = new Set<string>();

  for (const equip of EQUIPMENT_KEYWORDS) {
    const escaped = escapeRegExp(equip);
    // Match "forklift 3 unit", "forklift 3", or "3 unit forklift", "3x forklift"
    const afterRe = new RegExp(`\\b${escaped}\\s*(?:sebanyak\\s*)?(\\d+)\\s*(?:unit|buah|set)?\\b`, 'i');
    const beforeRe = new RegExp(`\\b(\\d+)\\s*(?:x|unit|buah|set)?\\s*${escaped}\\b`, 'i');
    const plainRe = new RegExp(`\\b${escaped}\\b`, 'i');

    const mAfter = query.match(afterRe);
    const mBefore = query.match(beforeRe);
    if (mAfter || mBefore || plainRe.test(query)) {
      const key = equip.toLowerCase();
      if (Array.from(matchedEquipLower).some(existing => existing.includes(key) || key.includes(existing))) {
        continue;
      }
      matchedEquipLower.add(key);
      const qty = parseInt((mAfter?.[1] || mBefore?.[1] || '1'), 10) || 1;
      unitDescriptions.push(formatUnitDescriptionWithQty(equip, qty));
    }
  }

  // Map mentioned SKP/equipment to unit_ids
  for (const alias of SKP_ALIASES) {
    if (alias.patterns.test(query)) {
      ctx.units.forEach(u => {
        if (
          u.required_skp.toLowerCase() === alias.skp.toLowerCase() ||
          u.unit_name.toLowerCase().includes(alias.skp.toLowerCase())
        ) {
          matchedUnitIds.add(u.id);
        }
      });
    }
  }
  if (/\b(fire alarm|hydrant|sprinkler|apar|ipk|proteksi kebakaran|mcfa)\b/i.test(query)) {
    ctx.units.forEach(u => {
      if (/proteksi kebakaran|hydrant/i.test(u.unit_name)) matchedUnitIds.add(u.id);
    });
  }

  // Extract people mentioned
  const people = findMentionedPeople(query, ctx.manpowerList);
  let leadExpertId: string | undefined;
  const supportIds: string[] = [];
  people.forEach(p => {
    if (!leadExpertId && agendaType === 'Riksa Uji' && Array.isArray(p.skp) && p.skp.length > 0) {
      leadExpertId = p.id;
    } else {
      supportIds.push(p.id);
    }
  });

  // Extract client name: look for "PT ...", "CV ...", "RS ...", "Bank ...", or text after "jadwal / untuk"
  let clientName = '';
  const entityMatch = query.match(
    /\b((?:PT|CV|UD|RS|RSUD|RSU|Bank|Hotel|P3SRS|Maybank|Landmark|Apartemen|Mall)\.?\s+[A-Za-z0-9.&'\- ]{2,50}?)(?=\s+(?:besok|lusa|hari ini|tanggal|tgl|jam|pukul|senin|selasa|rabu|kamis|jumat|sabtu|minggu|tim|unit|forklift|crane|gondola|genset|boiler|lift|panel|hydrant|fire|apar|meeting|survey|riksa|\d+\s*unit|,|$))/i
  );
  if (entityMatch) {
    clientName = entityMatch[1].trim();
  } else {
    const afterKeyword = query.match(
      /\b(?:buat|bikin|tambah|plot|plotting|jadwalkan)\s+(?:jadwal\s+)?(?:riksa\s+uji\s+|meeting\s+|survey\s+)?(?:untuk\s+|di\s+)?([A-Za-z0-9.&'\- ]{2,45}?)(?=\s+(?:besok|lusa|hari ini|tanggal|tgl|jam|pukul|senin|selasa|rabu|kamis|jumat|sabtu|minggu|tim|forklift|crane|gondola|genset|boiler|lift|panel|hydrant|fire|apar|\d+\s*unit|,|$))/i
    );
    if (afterKeyword) {
      clientName = afterKeyword[1].trim();
    }
  }

  const draft: AssistantDraftSchedule = {
    client_name: clientName,
    start_date: startDate,
    end_date: endDate,
    start_time: startTime,
    is_until_finished: true,
    agenda_type: agendaType,
    unit_ids: agendaType === 'Riksa Uji' ? Array.from(matchedUnitIds) : [],
    unit_descriptions: agendaType === 'Riksa Uji' ? unitDescriptions : [],
    lead_expert_id: leadExpertId,
    support_ids: supportIds,
    priority,
  };

  let reply = `Siap! Saya sudah menyiapkan **draft jadwal** untuk dicek sebelum disimpan:\n\n`;
  reply += `- Klien: **${draft.client_name || '(isi nama klien di form)'}**\n`;
  reply += `- Kegiatan: **${draft.agenda_type}** (${draft.priority})\n`;
  reply += `- Tanggal: **${formatIndonesianDateLabel(draft.start_date)}**${draft.end_date > draft.start_date ? ` s.d. **${formatIndonesianDateLabel(draft.end_date)}**` : ''} · ${draft.start_time} WIB - Selesai\n`;
  if (draft.unit_descriptions.length > 0) {
    reply += `- Unit: ${draft.unit_descriptions.join(', ')}\n`;
  }
  if (people.length > 0) {
    reply += `- Tim: ${people.map(p => p.name).join(', ')}\n`;
  }
  reply += `\nKlik tombol **Buka di Form Jadwal** di bawah untuk melengkapi PIC/alamat lalu simpan.`;

  return {
    handled: true,
    reply,
    draft,
    intent: 'draft',
  };
}

/**
 * Mesin pencari & asisten jadwal lokal deterministik (0ms, akurat 100%, anti-limit kuota).
 * Menjawab pertanyaan praktis penjadwalan langsung dari state live aplikasi.
 */
export function runLocalScheduleAssistant(
  rawQuery: string,
  ctx: AssistantDataContext
): LocalAssistantResponse {
  const query = (rawQuery || '').trim();
  const todayIso = ctx.todayIso || toWibDate(new Date());
  if (!query) return { handled: false, reply: '', intent: 'none' };

  const activeSchedules = (ctx.schedules || []).filter(s => s.status !== 'Cancelled');
  const qLower = query.toLowerCase();

  // 1. Draft Plotting Intent ("buat jadwal PT ABC besok jam 9 forklift 2 unit")
  const draftResult = tryParseDraftSchedule(query, ctx, todayIso);
  if (draftResult) return draftResult;

  const dateRange = parseDateRangeFromQuery(query, todayIso);

  // 2. Cek Konflik / Bentrok Jadwal
  if (/\b(bentrok|konflik|double\s*book|tumpang\s*tindih|tabrakan)\b/i.test(qLower)) {
    const scope = dateRange
      ? activeSchedules.filter(s => overlapsRange(s, dateRange.start, dateRange.end))
      : activeSchedules.filter(s => (s.end_date || s.start_date) >= todayIso);

    const conflicts: string[] = [];
    const involvedIds = new Set<string>();

    // Cek bentrok antar jadwal per personel
    for (let i = 0; i < scope.length; i++) {
      for (let j = i + 1; j < scope.length; j++) {
        const a = scope[i];
        const b = scope[j];
        if (!overlapsRange(a, b.start_date, b.end_date || b.start_date)) continue;
        const teamA = new Set<string>([
          ...(!a.hide_lead_expert && a.lead_expert_id ? [a.lead_expert_id] : []),
          ...(a.support_ids || []).filter(id => !id.startsWith('vendor:')),
        ]);
        const teamB = new Set<string>([
          ...(!b.hide_lead_expert && b.lead_expert_id ? [b.lead_expert_id] : []),
          ...(b.support_ids || []).filter(id => !id.startsWith('vendor:')),
        ]);
        for (const pid of teamA) {
          if (teamB.has(pid)) {
            const pName = ctx.manpowerList.find(m => m.id === pid)?.name || pid;
            conflicts.push(`- **${pName}** bentrok antara **${a.client_name}** (${a.start_date}) dan **${b.client_name}** (${b.start_date})`);
            involvedIds.add(a.id);
            involvedIds.add(b.id);
          }
        }
      }
    }

    // Cek jadwal bentrok dengan Sakit/Cuti/Izin
    for (const s of scope) {
      const sEnd = s.end_date || s.start_date;
      const teamIds = [
        ...(!s.hide_lead_expert && s.lead_expert_id ? [s.lead_expert_id] : []),
        ...(s.support_ids || []).filter(id => !id.startsWith('vendor:')),
      ];
      for (const pid of teamIds) {
        const abs = (ctx.absences || []).find(
          a => a.manpower_id === pid && a.date >= s.start_date && a.date <= sEnd
        );
        if (abs) {
          const pName = ctx.manpowerList.find(m => m.id === pid)?.name || pid;
          conflicts.push(`- **${pName}** diplot di **${s.client_name}** (${abs.date}) padahal tercatat **${abs.absence_type}**`);
          involvedIds.add(s.id);
        }
      }
    }

    const cards = scope
      .filter(s => involvedIds.has(s.id))
      .slice(0, 6)
      .map(s => toScheduleCard(s, ctx.manpowerList, ctx.units));

    const label = dateRange ? dateRange.label : 'mulai hari ini ke depan';
    if (conflicts.length === 0) {
      return {
        handled: true,
        reply: `Aman! Tidak ada bentrok jadwal maupun konflik izin/cuti pada periode **${label}** (${scope.length} jadwal aktif diperiksa).`,
        intent: 'conflicts',
      };
    }
    return {
      handled: true,
      reply: `Ditemukan **${conflicts.length} potensi bentrok** pada periode **${label}**:\n\n${conflicts.slice(0, 10).join('\n')}`,
      cards,
      intent: 'conflicts',
    };
  }

  // 3. Cek Siapa yang Kosong / Tersedia (+ Filter SKP, Strict Internal Manpower!)
  if (/\b(kosong|tersedia|free|luang|nganggur|siapa\s+(?:yg\s+|yang\s+)?(?:bisa|kosong|tersedia|free)|cari\s+ahli|butuh\s+ahli)\b/i.test(qLower)) {
    const range = dateRange || {
      start: todayIso,
      end: todayIso,
      label: `Hari Ini (${formatIndonesianDateLabel(todayIso)})`,
    };
    const requestedSkp = SKP_ALIASES.find(a => a.patterns.test(query));

    const internalActive = (ctx.manpowerList || []).filter(m =>
      isInternalManpower(m, { requireActive: true })
    );
    const eligible = requestedSkp
      ? internalActive.filter(m =>
          Array.isArray(m.skp) &&
          m.skp.some(s => s.toLowerCase() === requestedSkp.skp.toLowerCase())
        )
      : internalActive;

    const rangeSchedules = activeSchedules.filter(s => overlapsRange(s, range.start, range.end));
    const availableExperts: Manpower[] = [];
    const availableSupport: Manpower[] = [];
    const busyList: string[] = [];
    const absentList: string[] = [];

    for (const mp of eligible) {
      const abs = (ctx.absences || []).find(
        a => a.manpower_id === mp.id && a.date >= range.start && a.date <= range.end
      );
      if (abs) {
        absentList.push(`- **${mp.name}** — ${abs.absence_type} (${abs.date}${abs.reason ? `: ${abs.reason}` : ''})`);
        continue;
      }
      const assigned = rangeSchedules.filter(
        s =>
          (!s.hide_lead_expert && s.lead_expert_id === mp.id) ||
          (s.support_ids || []).includes(mp.id)
      );
      if (assigned.length > 0) {
        busyList.push(
          `- **${mp.name}** → ${assigned.map(a => `${a.client_name} (${a.start_date})`).join(', ')}`
        );
      } else if (Array.isArray(mp.skp) && mp.skp.length > 0) {
        availableExperts.push(mp);
      } else {
        availableSupport.push(mp);
      }
    }

    const skpTitle = requestedSkp ? ` khusus SKP **${requestedSkp.label}**` : '';
    let reply = `### Ketersediaan Tim Internal — ${range.label}${skpTitle}\n\n`;
    if (availableExperts.length === 0 && availableSupport.length === 0) {
      reply += `Tidak ada personel internal${skpTitle} yang kosong pada periode ini.\n`;
    } else {
      if (availableExperts.length > 0) {
        reply += `**Ahli / Lead Tersedia (${availableExperts.length}):**\n`;
        reply += availableExperts
          .map(m => `- **${m.name}** (SKP: ${m.skp.join(', ')})`)
          .join('\n');
        reply += '\n\n';
      }
      if (availableSupport.length > 0) {
        reply += `**Tim Support Tersedia (${availableSupport.length}):**\n`;
        reply += availableSupport.map(m => `- **${m.name}** (${m.role})`).join('\n');
        reply += '\n\n';
      }
    }
    if (busyList.length > 0) {
      reply += `**Sedang Bertugas (${busyList.length}):**\n${busyList.join('\n')}\n\n`;
    }
    if (absentList.length > 0) {
      reply += `**Sakit / Cuti / Izin (${absentList.length}):**\n${absentList.join('\n')}\n`;
    }

    return {
      handled: true,
      reply: reply.trim(),
      intent: 'availability',
    };
  }

  // 4. Cek Sisa Unit, Kendala, Tertunda, Belum Lapor, atau Prioritas P1
  if (/\b(sisa\s+unit|belum\s+selesai|kendala|tertunda|belum\s+lapor|belum\s+dilaporkan|prioritas\s+p1|\bp1\b)\b/i.test(qLower)) {
    const scope = dateRange
      ? activeSchedules.filter(s => overlapsRange(s, dateRange.start, dateRange.end))
      : activeSchedules;

    const isP1Query = /\b(prioritas\s+p1|p1)\b/i.test(qLower);
    const isUnreportedQuery = /\b(belum\s+lapor|belum\s+dilaporkan)\b/i.test(qLower);

    const matched = sortSchedulesByRelevance(
      scope.filter(s => {
        if (isP1Query) return s.priority === 'P1' && s.status !== 'Completed';
        const prog = getInspectionProgress(s, ctx.units);
        if (isUnreportedQuery) {
          return !prog.hasReport && s.start_date <= todayIso;
        }
        return (
          prog.status === 'Terlaksana Sebagian' ||
          prog.status === 'Tertunda' ||
          prog.issueUnits > 0 ||
          (prog.pendingUnits > 0 && prog.hasReport) ||
          Boolean(s.inspection_report?.constraints?.trim())
        );
      }),
      todayIso
    );

    const label = dateRange ? ` (${dateRange.label})` : '';
    const title = isP1Query
      ? `Jadwal Prioritas Tinggi (P1)${label}`
      : isUnreportedQuery
        ? `Jadwal Belum Dilaporkan${label}`
        : `Jadwal dengan Sisa Unit / Kendala${label}`;

    if (matched.length === 0) {
      return {
        handled: true,
        reply: `Aman! Tidak ada **${title}** saat ini.`,
        intent: 'issues',
      };
    }

    return {
      handled: true,
      reply: `### ${title} (${matched.length} Jadwal)\n\n${formatScheduleBulletLines(matched, ctx.manpowerList, ctx.units, 8)}`,
      cards: matched.slice(0, 6).map(s => toScheduleCard(s, ctx.manpowerList, ctx.units)),
      intent: 'issues',
    };
  }

  // 5. Cek Jadwal Personel Tertentu ("jadwal Fauzan minggu ini", "Angga kapan?")
  const mentionedPeople = findMentionedPeople(query, ctx.manpowerList || []);
  if (mentionedPeople.length > 0 && !/\b(buat|bikin|plot)\b/i.test(qLower)) {
    const person = mentionedPeople[0];
    const scope = dateRange
      ? activeSchedules.filter(s => overlapsRange(s, dateRange.start, dateRange.end))
      : activeSchedules;

    const personSchedules = sortSchedulesByRelevance(
      scope.filter(
        s =>
          (!s.hide_lead_expert && s.lead_expert_id === person.id) ||
          (s.support_ids || []).includes(person.id)
      ),
      todayIso
    );

    const periodText = dateRange ? ` pada **${dateRange.label}**` : '';
    if (personSchedules.length === 0) {
      return {
        handled: true,
        reply: `Tidak ada jadwal aktif untuk **${person.name}**${periodText}.`,
        intent: 'person',
      };
    }

    return {
      handled: true,
      reply: `### Jadwal ${person.name}${dateRange ? ` — ${dateRange.label}` : ''} (${personSchedules.length} Agenda)\n\n${formatScheduleBulletLines(personSchedules, ctx.manpowerList, ctx.units, 8)}`,
      cards: personSchedules.slice(0, 6).map(s => toScheduleCard(s, ctx.manpowerList, ctx.units)),
      intent: 'person',
    };
  }

  // 6. Pencarian Nama Klien / Lokasi / Unit (termasuk ketik langsung nama klien seperti "Maybank" atau "Landmark"!)
  const tokens = extractClientSearchTokens(query);
  if (tokens.length > 0) {
    const scope = dateRange
      ? activeSchedules.filter(s => overlapsRange(s, dateRange.start, dateRange.end))
      : activeSchedules;

    // Skor kecocokan: prioritaskan cocok semua token di nama klien / lokasi / deskripsi
    const scored = scope
      .map(s => {
        const hayClient = (s.client_name || '').toLowerCase();
        const hayAll = [
          s.client_name,
          s.location,
          s.client_address,
          s.pic_name,
          s.manual_agenda,
          ...(s.unit_descriptions || []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        const clientHits = tokens.filter(t => hayClient.includes(t)).length;
        const allHits = tokens.filter(t => hayAll.includes(t)).length;
        return { schedule: s, clientHits, allHits };
      })
      .filter(item => item.allHits === tokens.length || (tokens.length > 1 && item.clientHits >= 1 && item.allHits >= Math.ceil(tokens.length * 0.6)))
      .sort((a, b) => b.clientHits - a.clientHits || b.allHits - a.allHits);

    if (scored.length > 0) {
      const matched = sortSchedulesByRelevance(
        scored.map(i => i.schedule),
        todayIso
      );
      const queryLabel = tokens.join(' ');
      return {
        handled: true,
        reply: `### Hasil Pencarian "${queryLabel}"${dateRange ? ` — ${dateRange.label}` : ''} (${matched.length} Jadwal)\n\n${formatScheduleBulletLines(matched, ctx.manpowerList, ctx.units, 8)}`,
        cards: matched.slice(0, 6).map(s => toScheduleCard(s, ctx.manpowerList, ctx.units)),
        intent: 'client',
      };
    }

    // Jika user jelas mencari klien ("jadwal PT X", "cari X") tapi tidak ada di DB, jawab jujur tanpa halusinasi!
    const isExplicitSearch =
      /\b(cari|carikan|cek|jadwal|kapan|pt|cv|rs|bank|hotel|klien)\b/i.test(qLower) ||
      tokens.length <= 2;
    if (isExplicitSearch && !/\b(cuaca|hujan|saran|tips|analisis|analisa|kenapa|bagaimana|gimana|jelaskan|buatkan|tulis)\b/i.test(qLower)) {
      return {
        handled: true,
        reply: `Tidak ditemukan jadwal yang cocok dengan **"${tokens.join(' ')}"**${dateRange ? ` pada **${dateRange.label}**` : ''}. Coba cek ejaan nama klien atau hapus filter tanggalnya.`,
        intent: 'client',
      };
    }
  }

  // 7. Cek Jadwal per Tanggal / Periode (dan opsional filter jenis: Meeting / Survey / Riksa Uji)
  const requestedCategory: ScheduleCategory | null = /\b(meeting|rapat)\b/i.test(qLower)
    ? 'Meeting'
    : /\b(survey|survei)\b/i.test(qLower)
      ? 'Survey'
      : /\briksa\s+uji\b/i.test(qLower)
        ? 'Riksa Uji'
        : null;

  if (dateRange || (requestedCategory && /\b(jadwal|agenda|daftar|list|cek|lihat|liat|ada|tampilkan)\b/i.test(qLower))) {
    const baseScope = dateRange
      ? activeSchedules.filter(s => overlapsRange(s, dateRange.start, dateRange.end))
      : activeSchedules.filter(s => (s.end_date || s.start_date) >= todayIso);
    const matched = sortSchedulesByRelevance(
      requestedCategory
        ? baseScope.filter(s => normalizeScheduleCategory(s.agenda_type) === requestedCategory)
        : baseScope,
      todayIso
    );
    const rangeAbsences = dateRange
      ? (ctx.absences || []).filter(a => a.date >= dateRange.start && a.date <= dateRange.end)
      : [];

    const catTag = requestedCategory ? ` (${requestedCategory})` : '';
    const periodLabel = dateRange ? dateRange.label : 'Mendatang';

    if (matched.length === 0) {
      let reply = `Tidak ada jadwal${catTag} aktif pada **${periodLabel}**.`;
      if (rangeAbsences.length > 0 && !requestedCategory) {
        const absTxt = rangeAbsences
          .map(a => {
            const name = ctx.manpowerList.find(m => m.id === a.manpower_id)?.name || a.manpower_id;
            return `- **${name}**: ${a.absence_type} (${a.date})`;
          })
          .join('\n');
        reply += `\n\n**Catatan Ketidakhadiran:**\n${absTxt}`;
      }
      return { handled: true, reply, intent: 'date' };
    }

    let reply = `### Jadwal${catTag} — ${periodLabel} (${matched.length} Agenda)\n\n${formatScheduleBulletLines(matched, ctx.manpowerList, ctx.units, 10)}`;
    if (rangeAbsences.length > 0 && !requestedCategory) {
      const absTxt = rangeAbsences
        .map(a => {
          const name = ctx.manpowerList.find(m => m.id === a.manpower_id)?.name || a.manpower_id;
          return `- **${name}**: ${a.absence_type} (${a.date})`;
        })
        .join('\n');
      reply += `\n\n**Personil Sakit / Cuti / Izin:**\n${absTxt}`;
    }

    return {
      handled: true,
      reply,
      cards: matched.slice(0, 6).map(s => toScheduleCard(s, ctx.manpowerList, ctx.units)),
      intent: 'date',
    };
  }

  // 8. Ringkasan singkat kalau diminta
  if (/\b(ringkasan|rekap|summary|overview)\b/i.test(qLower)) {
    return {
      handled: true,
      reply: buildLocalOperationalSummary(ctx),
      intent: 'summary',
    };
  }

  // Pertanyaan analitis / terbuka -> teruskan ke Gemini (dengan fallback lokal jika Gemini sibuk)
  return { handled: false, reply: '', intent: 'none' };
}

/**
 * Ringkasan operasional deterministik dari state live (instan & anti-error).
 */
export function buildLocalOperationalSummary(ctx: AssistantDataContext): string {
  const todayIso = ctx.todayIso || toWibDate(new Date());
  const active = (ctx.schedules || []).filter(s => s.status !== 'Cancelled');
  const todayList = active.filter(s => overlapsRange(s, todayIso, todayIso));
  const next7End = addDaysIso(todayIso, 6);
  const weekList = active.filter(s => overlapsRange(s, todayIso, next7End));
  const p1Upcoming = weekList.filter(s => s.priority === 'P1' && s.status !== 'Completed');
  const todayAbsences = (ctx.absences || []).filter(a => a.date === todayIso);

  const issueCount = active.filter(s => {
    const p = getInspectionProgress(s, ctx.units);
    return p.status === 'Terlaksana Sebagian' || p.status === 'Tertunda' || p.issueUnits > 0;
  }).length;

  let text = `### Ringkasan Operasional — ${formatIndonesianDateLabel(todayIso)}\n\n`;
  text += `- **Hari Ini:** ${todayList.length} agenda aktif`;
  if (todayList.length > 0) {
    text += ` (${todayList.slice(0, 3).map(s => s.client_name).join(', ')}${todayList.length > 3 ? `, +${todayList.length - 3} lainnya` : ''})`;
  }
  text += `\n- **7 Hari Ke Depan:** ${weekList.length} agenda terjadwal (${p1Upcoming.length} prioritas P1)\n`;
  text += `- **Perlu Tindak Lanjut:** ${issueCount} jadwal masih terlaksana sebagian / tertunda / berkendala\n`;
  if (todayAbsences.length > 0) {
    const names = todayAbsences
      .map(a => `${ctx.manpowerList.find(m => m.id === a.manpower_id)?.name || a.manpower_id} (${a.absence_type})`)
      .join(', ');
    text += `- **Izin / Sakit / Cuti Hari Ini:** ${names}\n`;
  }
  text += `\n_Ketik nama klien (mis. "Maybank"), tanggal ("jadwal besok"), atau "siapa kosong besok?" di kotak chat bawah._`;
  return text;
}

/**
 * Bangun konteks teks ringkas (sudah di-resolve dari UUID ke nama manusia)
 * untuk dikirim ke Gemini agar hemat token, cepat (<2 detik), dan anti-timeout.
 */
export function buildCompactAiContext(ctx: AssistantDataContext): string {
  const todayIso = ctx.todayIso || toWibDate(new Date());
  const windowStart = addDaysIso(todayIso, -14);
  const windowEnd = addDaysIso(todayIso, 45);

  const internalTeam = (ctx.manpowerList || [])
    .filter(m => isInternalManpower(m, { requireActive: true }))
    .map(m => `${m.name} (${m.role}${m.skp?.length ? `, SKP: ${m.skp.join('/')}` : ''})`);

  const relevantSchedules = (ctx.schedules || [])
    .filter(s => s.status !== 'Cancelled' && overlapsRange(s, windowStart, windowEnd))
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
    .slice(0, 60)
    .map(s => {
      const prog = getInspectionProgress(s, ctx.units);
      const unitTxt = resolveScheduleUnitsText(s, ctx.units);
      const progTxt = prog.hasReport
        ? ` | Hasil: ${prog.status}${prog.totalUnits > 0 ? ` ${prog.doneUnits}/${prog.totalUnits}` : ''}`
        : '';
      const span = s.end_date && s.end_date > s.start_date ? `${s.start_date}..${s.end_date}` : s.start_date;
      return `[${span}] ${s.client_name} | ${getCustomAgendaLabel(s)} | ${s.priority} | ${s.status} | Tim: ${resolveScheduleTeamText(s, ctx.manpowerList)}${unitTxt ? ` | Unit: ${unitTxt}` : ''}${progTxt}`;
    });

  const relevantAbsences = (ctx.absences || [])
    .filter(a => a.date >= windowStart && a.date <= windowEnd)
    .map(a => {
      const name = ctx.manpowerList.find(m => m.id === a.manpower_id)?.name || a.manpower_id;
      return `[${a.date}] ${name}: ${a.absence_type}${a.reason ? ` (${a.reason})` : ''}`;
    });

  return [
    `Tanggal & Hari Sekarang (WIB): ${formatIndonesianDateLabel(todayIso)} (${todayIso})`,
    `Tim Internal Aktif (${internalTeam.length}): ${internalTeam.join('; ') || '-'}`,
    `Jadwal Aktif (${relevantSchedules.length} dalam rentang ${windowStart} s.d. ${windowEnd}):`,
    relevantSchedules.join('\n') || '(Kosong)',
    relevantAbsences.length > 0 ? `Ketidakhadiran:\n${relevantAbsences.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
