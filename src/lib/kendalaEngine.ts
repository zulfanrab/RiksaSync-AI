import type {
  KendalaChecklistStep,
  KendalaFollowupType,
  KendalaObjectCode,
  KendalaRecord,
  KendalaStatus,
  KendalaUpdateLog,
  Manpower,
  Schedule,
  Unit,
} from '../types';
import { isInternalManpower } from './manpowerFilter';
import {
  getScheduleShortUnitTags,
  getShortUnitCategory,
  groupChecklistByBaseName,
  inferEquipmentShortCategory,
} from './unitQuantity';
import {
  buildInitialChecklist,
  normalizeScheduleCategory,
} from './inspectionReport';

export const KENDALA_META_URL_PREFIX = 'sys://kendala/';
export const LOCAL_KENDALA_STORAGE_KEY = 'riksasync_kendala_records_v1';

export interface KendalaObjectOption {
  code: KendalaObjectCode;
  label: string;
  fullName: string;
  badgeCls: string;
  isTechnical: boolean;
}

export const KENDALA_OBJECT_OPTIONS: KendalaObjectOption[] = [
  {
    code: 'PTP',
    label: 'PTP',
    fullName: 'Pesawat Tenaga dan Produksi (PTP)',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    isTechnical: true,
  },
  {
    code: 'PAA',
    label: 'PAA',
    fullName: 'Pesawat Angkat dan Angkut (PAA)',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    isTechnical: true,
  },
  {
    code: 'PUBT',
    label: 'PUBT',
    fullName: 'Pesawat Uap dan Bejana Tekan (PUBT)',
    badgeCls: 'bg-orange-50 text-orange-700 border-orange-200',
    isTechnical: true,
  },
  {
    code: 'E&E',
    label: 'E&E',
    fullName: 'Elevator & Eskalator',
    badgeCls: 'bg-sky-50 text-sky-700 border-sky-200',
    isTechnical: true,
  },
  {
    code: 'Listrik',
    label: 'Listrik',
    fullName: 'Instalasi Listrik',
    badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',
    isTechnical: true,
  },
  {
    code: 'Petir',
    label: 'Petir',
    fullName: 'Instalasi Penyalur Petir',
    badgeCls: 'bg-violet-50 text-violet-700 border-violet-200',
    isTechnical: true,
  },
  {
    code: 'TKPK',
    label: 'TKPK',
    fullName: 'Angkur & TKPK',
    badgeCls: 'bg-teal-50 text-teal-700 border-teal-200',
    isTechnical: true,
  },
  {
    code: 'IPK',
    label: 'IPK',
    fullName: 'Instalasi Proteksi Kebakaran',
    badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
    isTechnical: true,
  },
  {
    code: 'Survey',
    label: 'Survey',
    fullName: 'Survey Lokasi / Teknis',
    badgeCls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    isTechnical: false,
  },
  {
    code: 'Meeting',
    label: 'Meeting',
    fullName: 'Meeting & Koordinasi',
    badgeCls: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    isTechnical: false,
  },
  {
    code: 'Umum',
    label: 'Umum',
    fullName: 'Operasional / Lainnya',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-200',
    isTechnical: false,
  },
];

export interface KendalaFollowupOption {
  type: KendalaFollowupType;
  shortLabel: string;
  icon: string;
  badgeCls: string;
}

export const KENDALA_FOLLOWUP_OPTIONS: KendalaFollowupOption[] = [
  {
    type: 'Perbaikan Teknis',
    shortLabel: 'Perbaikan',
    icon: '🔧',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    type: 'Data & Laporan',
    shortLabel: 'Data/Laporan',
    icon: '📄',
    badgeCls: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  {
    type: 'Uji / Ukur Ulang',
    shortLabel: 'Uji/Ukur Ulang',
    icon: '🧪',
    badgeCls: 'bg-violet-50 text-violet-800 border-violet-200',
  },
  {
    type: 'Menghadap Spesialis',
    shortLabel: 'Spesialis',
    icon: '🏛️',
    badgeCls: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  {
    type: 'Koordinasi & Penawaran',
    shortLabel: 'Koordinasi',
    icon: '💬',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-200',
  },
];

export const KENDALA_STATUS_OPTIONS: {
  id: KendalaStatus;
  label: string;
  emoji: string;
  badgeCls: string;
  stripCls: string;
  activeBtnCls: string;
}[] = [
  {
    id: 'Belum',
    label: 'Belum',
    emoji: '🔴',
    badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
    stripCls: 'bg-rose-500',
    activeBtnCls: 'bg-rose-600 text-white border-rose-600 shadow-xs',
  },
  {
    id: 'Proses',
    label: 'Proses',
    emoji: '🟡',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    stripCls: 'bg-amber-500',
    activeBtnCls: 'bg-amber-500 text-white border-amber-500 shadow-xs',
  },
  {
    id: 'Selesai',
    label: 'Selesai',
    emoji: '🟢',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    stripCls: 'bg-emerald-500',
    activeBtnCls: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
  },
];

export function getKendalaObjectOption(code?: string | null): KendalaObjectOption {
  return (
    KENDALA_OBJECT_OPTIONS.find(o => o.code === code) ||
    KENDALA_OBJECT_OPTIONS[KENDALA_OBJECT_OPTIONS.length - 1]
  );
}

export function getKendalaFollowupOption(type?: string | null): KendalaFollowupOption {
  return (
    KENDALA_FOLLOWUP_OPTIONS.find(o => o.type === type) ||
    KENDALA_FOLLOWUP_OPTIONS[KENDALA_FOLLOWUP_OPTIONS.length - 1]
  );
}

export function getKendalaStatusOption(status?: KendalaStatus) {
  return (
    KENDALA_STATUS_OPTIONS.find(s => s.id === status) ||
    KENDALA_STATUS_OPTIONS[0]
  );
}

/**
 * Klasifikasikan jenis tindak lanjut PJK3 secara otomatis dari teks temuan/kendala.
 */
export function inferFollowupType(rawText?: string | null): KendalaFollowupType {
  const text = (rawText || '').toLowerCase();
  if (!text.trim()) return 'Koordinasi & Penawaran';

  // Prioritaskan pengurusan/menghadap pengawas spesialis
  if (/(menghadap|spesialis|disnaker|pengawas|menghada\b)/.test(text)) {
    return 'Menghadap Spesialis';
  }

  // Pengujian / pengukuran ulang / loadtest
  if (/(load\s*test|ukur\s*ulang|pengukuran\s*ulang|uji\s*ulang|pemeriksaan\s*ulang|riksa\s*ulang|re-?test|penjadwalan\s*ulang\s*load)/.test(text)) {
    return 'Uji / Ukur Ulang';
  }

  // Kelengkapan dokumen, nameplate, spek, laporan tidak memenuhi
  if (/(name\s*plate|spek|spesifikasi|tidak\s*memenuhi|dokumen|laporan|ba\b|bap\b|sertifikat|suket|notulensi)/.test(text)) {
    return 'Data & Laporan';
  }

  // Perbaikan fisik / teknis lapangan
  if (/(perbaik|ganti|kabel|putus|grounding|pembumian|ard\b|tombak|bushba|civil|sipil|rusak|maintenance|pencurian|box\s*control|ipp\b|lilit|bocor|akses\s*ke\s*atas)/.test(text)) {
    return 'Perbaikan Teknis';
  }

  return 'Koordinasi & Penawaran';
}

function normalizeObjectCode(raw?: string | null): KendalaObjectCode {
  const valid = new Set<string>(KENDALA_OBJECT_OPTIONS.map(o => o.code));
  const code = getShortUnitCategory(raw);
  if (valid.has(code)) return code as KendalaObjectCode;
  const lower = String(raw || '').toLowerCase();
  if (lower.includes('survey')) return 'Survey';
  if (lower.includes('meeting')) return 'Meeting';
  if (lower.includes('papa')) return 'PAA';
  if (lower.includes('lift') || lower.includes('elevator') || lower.includes('eskalator')) return 'E&E';
  if (lower.includes('petir')) return 'Petir';
  if (lower.includes('listrik')) return 'Listrik';
  return 'Umum';
}

/**
 * Cari ID unit master yang cocok dengan kode kategori K3 singkat (Petir -> u5, E&E -> u3, dll.).
 */
export function objectCodeToUnitId(code: KendalaObjectCode, units: Unit[]): string | null {
  if (!code || code === 'Survey' || code === 'Meeting' || code === 'Umum') {
    return null;
  }
  const matched = (units || []).find(
    u => getShortUnitCategory(u.unit_name || u.required_skp) === code
  );
  return matched?.id || null;
}

/**
 * Cek apakah sebuah jadwal memiliki sinyal kendala/revisi/tindak lanjut dari Hasil Riksa / Hasil Kegiatan.
 */
export function scheduleHasKendala(schedule: Schedule, units: Unit[]): boolean {
  const report = schedule.inspection_report;
  if (!report || schedule.status === 'Cancelled') return false;

  const checklist = buildInitialChecklist(schedule, units);
  if (checklist.some(u => u.status === 'kendala')) return true;
  if (report.constraints && report.constraints.trim().length > 0) return true;
  if (report.execution_status === 'Tertunda') return true;
  if (report.ajay_status === 'Tindak Lanjut' || report.ajay_status === 'Jadwal Ulang') return true;
  if (report.kendala_status === 'Belum' || report.kendala_status === 'Proses') return true;
  return false;
}

function mapReportToKendalaStatus(schedule: Schedule, issueUnitCount: number): KendalaStatus {
  const report = schedule.inspection_report;
  if (!report) return 'Belum';
  if (report.kendala_status) return report.kendala_status;
  if (report.ajay_status === 'Selesai') return 'Selesai';
  if (
    report.ajay_status === 'Sedang Dikondisikan' ||
    report.ajay_status === 'Siap Laporan / BA' ||
    report.ajay_status === 'Siap Notulensi' ||
    report.ajay_status === 'Siap Hasil Survey'
  ) {
    return 'Proses';
  }
  if (report.execution_status === 'Terlaksana Penuh' && issueUnitCount === 0 && !report.constraints?.trim()) {
    return 'Selesai';
  }
  return 'Belum';
}

/**
 * Ubah atau sinkronkan laporan hasil jadwal (Hasil Riksa / Hasil Kegiatan) menjadi satu KendalaRecord.
 */
export function buildKendalaFromSchedule(
  schedule: Schedule,
  units: Unit[],
  manpowerList: Manpower[],
  existing?: KendalaRecord
): KendalaRecord {
  const report = schedule.inspection_report;
  const checklist = buildInitialChecklist(schedule, units);
  const issueItems = checklist.filter(u => u.status === 'kendala');
  const category = normalizeScheduleCategory(schedule.agenda_type);

  // Tentukan objek kategori singkat
  let objectCategory: KendalaObjectCode = 'Umum';
  if (issueItems.length > 0) {
    const inferred = inferEquipmentShortCategory(
      issueItems[0].name,
      schedule.unit_ids,
      units
    );
    objectCategory = inferred
      ? normalizeObjectCode(inferred.code)
      : 'Umum';
  } else {
    const shortTags = getScheduleShortUnitTags(schedule.unit_ids, units);
    if (shortTags.length > 0) {
      objectCategory = normalizeObjectCode(shortTags[0].code);
    } else if (category === 'Survey') {
      objectCategory = 'Survey';
    } else if (category === 'Meeting') {
      objectCategory = 'Meeting';
    }
  }

  // Susun label alat yang natural
  const issueGroups = groupChecklistByBaseName(issueItems);
  const unitLabel =
    issueGroups.length > 0
      ? issueGroups.map(g => g.baseName).join(', ')
      : existing?.unit_label || '';

  // Susun deskripsi temuan/kendala secara jelas
  const descParts: string[] = [];
  if (issueItems.length > 0) {
    const unitLines = issueItems.map(u => {
      const note = u.note?.trim();
      return note ? `${u.name}: ${note}` : `${u.name} (terkendala)`;
    });
    descParts.push(unitLines.join('\n'));
  }
  const constraintsText = (report?.constraints || '').trim();
  if (constraintsText) {
    descParts.push(constraintsText);
  }
  if (descParts.length === 0 && report?.execution_status === 'Tertunda') {
    descParts.push('Kegiatan tertunda / perlu dijadwalkan ulang.');
  }
  if (descParts.length === 0 && report?.result_summary?.trim()) {
    descParts.push(report.result_summary.trim());
  }
  const issueDescription =
    descParts.join('\n') || existing?.issue_description || 'Perlu tindak lanjut.';

  const computedStatus = mapReportToKendalaStatus(schedule, issueItems.length);
  const followupType =
    report?.kendala_followup_type ||
    inferFollowupType(`${issueDescription} ${report?.ajay_notes || ''}`);

  // PIC internal only (eksternal dilarang masuk ke database internal kendala)
  const internalIdSet = new Set(
    (manpowerList || []).filter(m => isInternalManpower(m, { requireActive: false })).map(m => m.id)
  );
  const candidatePicIds = [
    ...(!schedule.hide_lead_expert && schedule.lead_expert_id ? [schedule.lead_expert_id] : []),
    ...(schedule.support_ids || []).filter(sid => !sid.startsWith('vendor:')),
  ].filter(id => internalIdSet.has(id));
  const picIds =
    existing?.pic_ids && existing.pic_ids.length > 0
      ? existing.pic_ids.filter(id => internalIdSet.has(id))
      : Array.from(new Set(candidatePicIds));

  const updatedAt =
    report?.conditioned_at ||
    report?.reported_at ||
    existing?.updated_at ||
    new Date().toISOString();
  const updatedBy =
    report?.conditioned_by ||
    report?.reported_by ||
    existing?.updated_by ||
    schedule.updated_by ||
    schedule.created_by;

  const progressNote = (report?.ajay_notes || '').trim() || existing?.progress_note || '';
  const affectedUnits =
    issueItems.length > 0
      ? issueItems.length
      : checklist.length > 0
        ? Math.max(0, checklist.filter(u => u.status !== 'selesai').length) || undefined
        : existing?.affected_units;
  const totalUnits = checklist.length > 0 ? checklist.length : existing?.total_units;

  const logEntries: KendalaUpdateLog[] = Array.isArray(existing?.updates_log)
    ? [...existing.updates_log]
    : [];
  const logDate = updatedAt.slice(0, 10);
  const lastLog = logEntries[logEntries.length - 1];
  if (
    !lastLog ||
    lastLog.status !== computedStatus ||
    lastLog.note !== (progressNote || 'Disinkronkan dari laporan hasil kegiatan')
  ) {
    logEntries.push({
      date: logDate,
      status: computedStatus,
      note: progressNote || 'Disinkronkan dari laporan hasil kegiatan',
      by: updatedBy,
    });
  }

  return {
    id: existing?.id || `sched-${schedule.id}`,
    client_name: schedule.client_name,
    object_category: objectCategory,
    unit_label: unitLabel || undefined,
    affected_units: affectedUnits,
    total_units: totalUnits,
    followup_type: followupType,
    issue_description: issueDescription,
    progress_note: progressNote,
    status: computedStatus,
    pic_ids: picIds,
    schedule_id: schedule.id,
    schedule_date: schedule.start_date,
    agenda_type: schedule.agenda_type || 'Riksa Uji',
    source: existing?.source === 'manual' ? 'manual' : 'report',
    updates_log: logEntries.slice(-15),
    updated_at: updatedAt,
    updated_by: updatedBy,
    created_at: existing?.created_at || report?.reported_at || updatedAt,
    created_by: existing?.created_by || report?.reported_by || updatedBy,
  };
}

/**
 * 15 data riil awal dari sheet "PROGRES CATATAN PELAPORAN 2026" (Progres Revisi)
 * agar tim bisa langsung melanjutkan tanpa input ulang dari nol.
 */
export const INITIAL_KENDALA_SEEDS_2026: KendalaRecord[] = [
  {
    id: 'seed-2026-01',
    client_name: 'PT Perkebunan Nasional',
    object_category: 'Petir',
    unit_label: 'Penyalur Petir',
    affected_units: 1,
    total_units: 4,
    followup_type: 'Data & Laporan',
    issue_description: 'Dibuatkan laporan bahwa hasil tidak memenuhi.',
    progress_note: 'Maintenance dilakukan segera. Estimasi Desember belum ada progres.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Maintenance dilakukan segera. Estimasi Desember belum ada progres.',
      },
    ],
  },
  {
    id: 'seed-2026-02',
    client_name: 'Mahawira Digdaya',
    object_category: 'PAA',
    unit_label: 'Unit PAA',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Data & Laporan',
    issue_description: 'Name Plate belum ada, data spek alat belum ada.',
    progress_note: 'Belum ada respon. Dibuatkan pelaporannya untuk menginformasikan keterangan tidak memenuhi.',
    status: 'Belum',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Belum',
        note: 'Belum ada respon. Dibuatkan pelaporannya untuk menginformasikan keterangan tidak memenuhi.',
      },
    ],
  },
  {
    id: 'seed-2026-03',
    client_name: 'RSUD Otista',
    object_category: 'E&E',
    unit_label: 'Elevator',
    affected_units: 6,
    total_units: 6,
    followup_type: 'Menghadap Spesialis',
    issue_description: 'Load test sudah dilakukan, selanjutnya pembuatan laporan dan menyesuaikan jadwal pengawas untuk menghadap.',
    progress_note: 'Load test sudah dilaksanakan, lanjut input laporan dan menghadap spesialis.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Load test sudah dilaksanakan, lanjut input laporan dan menghadap spesialis.',
      },
    ],
  },
  {
    id: 'seed-2026-04',
    client_name: 'Maybank Asia Afrika',
    object_category: 'Petir',
    unit_label: 'Jalur Grounding',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Perbaikan Teknis',
    issue_description: 'Proses perbaikan civil untuk jalur Grounding.',
    progress_note: 'Perbaikan sedang dilakukan, kemungkinan selesai di Januari karena cut-off akhir tahun.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Perbaikan sedang dilakukan, kemungkinan selesai di Januari karena cut-off akhir tahun.',
      },
    ],
  },
  {
    id: 'seed-2026-05',
    client_name: 'JBA INDONESIA',
    object_category: 'Petir',
    unit_label: 'Penyalur Petir',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Perbaikan Teknis',
    issue_description:
      '- Ganti sambungan kabel yang kecil ke kabel BC min ukuran 50 mm2\n- Ganti cara sambungan jangan hanya dililit, buat lebih proper bisa memakai bushba',
    progress_note: 'Selesai dilakukan perbaikan maintenance.',
    status: 'Selesai',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Selesai',
        note: 'Selesai dilakukan perbaikan maintenance.',
      },
    ],
  },
  {
    id: 'seed-2026-06',
    client_name: 'PT Varia Cipta Utama',
    object_category: 'PAA',
    unit_label: 'Unit PAA',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Uji / Ukur Ulang',
    issue_description: 'Pemeriksaan ulang setelah bertemu pengawas spesialis.',
    progress_note: 'Izin Rodalink masih dinegosiasikan.',
    status: 'Belum',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Belum',
        note: 'Izin Rodalink masih dinegosiasikan.',
      },
    ],
  },
  {
    id: 'seed-2026-07',
    client_name: 'PT Angkasa Pura Indonesia',
    object_category: 'E&E',
    unit_label: 'Elevator',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Perbaikan Teknis',
    issue_description: 'Perbaiki ARD sesuai di BAP.',
    progress_note: 'Menunggu update dari klien.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Menunggu update dari klien.',
      },
    ],
  },
  {
    id: 'seed-2026-08',
    client_name: 'PT Angkasa Pura Indonesia',
    object_category: 'E&E',
    unit_label: 'Elevator',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Menghadap Spesialis',
    issue_description: 'Ahli K3 menghadap spesialis.',
    progress_note: 'Penjadwalan menghadap spesialis.',
    status: 'Belum',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Belum',
        note: 'Penjadwalan menghadap spesialis.',
      },
    ],
  },
  {
    id: 'seed-2026-09',
    client_name: 'Grand Asia Afrika Residence',
    object_category: 'E&E',
    unit_label: 'Elevator',
    affected_units: 7,
    total_units: 7,
    followup_type: 'Menghadap Spesialis',
    issue_description: 'Ahli K3 menghadap spesialis.',
    progress_note: 'Penjadwalan menghadap spesialis.',
    status: 'Belum',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Belum',
        note: 'Penjadwalan menghadap spesialis.',
      },
    ],
  },
  {
    id: 'seed-2026-10',
    client_name: 'Apartement Parahyangan',
    object_category: 'E&E',
    unit_label: 'Elevator',
    affected_units: 9,
    total_units: 9,
    followup_type: 'Uji / Ukur Ulang',
    issue_description: 'Elevator butuh dilakukan load test.',
    progress_note: 'Penjadwalan ulang load test.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Penjadwalan ulang load test.',
      },
    ],
  },
  {
    id: 'seed-2026-11',
    client_name: 'RS Kebon Jati',
    object_category: 'E&E',
    unit_label: 'Elevator',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Menghadap Spesialis',
    issue_description: 'Ahli K3 menghadap spesialis.',
    progress_note: 'Penjadwalan Ahli K3 menghadap spesialis.',
    status: 'Belum',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Belum',
        note: 'Penjadwalan Ahli K3 menghadap spesialis.',
      },
    ],
  },
  {
    id: 'seed-2026-12',
    client_name: 'Adira Sumedang',
    object_category: 'Petir',
    unit_label: 'Penyalur Petir',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Perbaikan Teknis',
    issue_description: 'Kabel putus, nilai grounding tidak terukur, tombak tidak ada 1. Sudah dikoordinasikan dengan pihak gedung.',
    progress_note: 'Perbaikan sedang dilakukan, belum ada update informasi lagi dari pihak terkait.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Perbaikan sedang dilakukan, belum ada update informasi lagi dari pihak terkait.',
      },
    ],
  },
  {
    id: 'seed-2026-13',
    client_name: 'PT Agronesia-Inkaba',
    object_category: 'Petir',
    unit_label: 'Penyalur Petir',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Perbaikan Teknis',
    issue_description: 'Perlu perbaikan dikarenakan kabel terputus dan tidak ada akses ke atas.',
    progress_note: 'Belum ada update dari pihak terkait.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Belum ada update dari pihak terkait.',
      },
    ],
  },
  {
    id: 'seed-2026-14',
    client_name: 'HOTEL 88 Alun Alun Bandung',
    object_category: 'Petir',
    unit_label: 'Box Control IPP',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Uji / Ukur Ulang',
    issue_description: 'Lokasi box control IPP (pembumian) tidak diketahui oleh pihak engineering gedung.',
    progress_note: 'Penjadwalan ulang untuk pengukuran ulang.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Penjadwalan ulang untuk pengukuran ulang.',
      },
    ],
  },
  {
    id: 'seed-2026-15',
    client_name: 'Maybank Rancaekek',
    object_category: 'Petir',
    unit_label: 'Penyalur Petir',
    affected_units: 1,
    total_units: 1,
    followup_type: 'Koordinasi & Penawaran',
    issue_description:
      'Kabel penerima ke grounding tidak sesuai standar.\nPenghubung antar penerima terputus akibat pencurian kabel BC.',
    progress_note:
      'Telah direkomendasikan perbaikan. Pihak Maybank menunggu penawaran untuk perbaikan penyalur petir tersebut.',
    status: 'Proses',
    source: 'seed_2026',
    updated_at: '2026-12-23T09:00:00.000Z',
    updates_log: [
      {
        date: '2026-12-23',
        status: 'Proses',
        note: 'Telah direkomendasikan perbaikan. Pihak Maybank menunggu penawaran untuk perbaikan penyalur petir tersebut.',
      },
    ],
  },
];

export function readLocalKendalaMap(): Record<string, KendalaRecord> {
  try {
    const raw = localStorage.getItem(LOCAL_KENDALA_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeLocalKendalaMap(map: Record<string, KendalaRecord>): void {
  try {
    localStorage.setItem(LOCAL_KENDALA_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Abaikan error quota penyimpanan lokal
  }
}

export function writeLocalKendalaRecord(record: KendalaRecord): void {
  if (!record?.id) return;
  const map = readLocalKendalaMap();
  map[record.id] = record;
  writeLocalKendalaMap(map);
}

const STATUS_SORT_ORDER: Record<KendalaStatus, number> = {
  Belum: 0,
  Proses: 1,
  Selesai: 2,
};

/**
 * Gabungkan:
 * 1. Seed 2026 (INITIAL_KENDALA_SEEDS_2026)
 * 2. Data cloud/lokal tersimpan (storedMap, termasuk override & soft-delete tombstone)
 * 3. Kendala otomatis dari jadwal (Hasil Riksa / Hasil Kegiatan) yang belum di-override
 */
export function mergeKendalaRecords(
  storedMap: Record<string, KendalaRecord>,
  schedules: Schedule[],
  units: Unit[],
  manpowerList: Manpower[]
): KendalaRecord[] {
  const byId = new Map<string, KendalaRecord>();

  // 1. Seed awal
  for (const seed of INITIAL_KENDALA_SEEDS_2026) {
    byId.set(seed.id, seed);
  }

  // 2. Override / data custom / tombstone dari cloud & lokal
  for (const [id, rec] of Object.entries(storedMap || {})) {
    if (!rec || typeof rec !== 'object') continue;
    byId.set(id, { ...rec, id });
  }

  // Catat schedule_id yang sudah punya entri aktif/tombstone manual agar tidak duplikat
  const linkedScheduleIds = new Set<string>();
  for (const rec of byId.values()) {
    if (rec.schedule_id) linkedScheduleIds.add(rec.schedule_id);
  }

  // 3. Auto-derive dari laporan jadwal yang memiliki kendala
  for (const s of schedules || []) {
    const derivedId = `sched-${s.id}`;
    if (byId.has(derivedId) || linkedScheduleIds.has(s.id)) continue;
    if (!scheduleHasKendala(s, units)) continue;
    byId.set(derivedId, buildKendalaFromSchedule(s, units, manpowerList));
  }

  return Array.from(byId.values())
    .filter(rec => !rec.deleted)
    .sort((a, b) => {
      const stDiff = STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status];
      if (stDiff !== 0) return stDiff;
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });
}

export interface CompanyKendalaSummaryRow {
  clientKey: string;
  clientName: string;
  objects: KendalaObjectCode[];
  /** Dihitung cerdas: MAX(total_units) per (client, objek) agar tidak double-counting seperti di Excel */
  totalUnits: number;
  totalIssues: number;
  selesai: number;
  proses: number;
  belum: number;
  progressPct: number;
  latestUpdate: string;
}

export function buildCompanyKendalaSummary(
  records: KendalaRecord[]
): CompanyKendalaSummaryRow[] {
  const bucket = new Map<
    string,
    {
      clientName: string;
      objectsSet: Set<KendalaObjectCode>;
      maxUnitsByObj: Map<string, number>;
      totalIssues: number;
      selesai: number;
      proses: number;
      belum: number;
      latestUpdate: string;
    }
  >();

  for (const r of records) {
    const cleanName = (r.client_name || 'Tanpa Nama Klien').trim();
    const key = cleanName.toLowerCase();
    let entry = bucket.get(key);
    if (!entry) {
      entry = {
        clientName: cleanName,
        objectsSet: new Set(),
        maxUnitsByObj: new Map(),
        totalIssues: 0,
        selesai: 0,
        proses: 0,
        belum: 0,
        latestUpdate: '',
      };
      bucket.set(key, entry);
    }

    entry.objectsSet.add(r.object_category);
    const unitQty = Number(r.total_units || r.affected_units || 0);
    if (unitQty > 0) {
      const prevMax = entry.maxUnitsByObj.get(r.object_category) || 0;
      if (unitQty > prevMax) entry.maxUnitsByObj.set(r.object_category, unitQty);
    }

    entry.totalIssues += 1;
    if (r.status === 'Selesai') entry.selesai += 1;
    else if (r.status === 'Proses') entry.proses += 1;
    else entry.belum += 1;

    if ((r.updated_at || '') > entry.latestUpdate) {
      entry.latestUpdate = r.updated_at || '';
    }
  }

  return Array.from(bucket.entries())
    .map(([clientKey, entry]) => {
      let totalUnits = 0;
      for (const v of entry.maxUnitsByObj.values()) totalUnits += v;
      const progressPct =
        entry.totalIssues > 0
          ? Math.round((entry.selesai / entry.totalIssues) * 100)
          : 0;
      return {
        clientKey,
        clientName: entry.clientName,
        objects: Array.from(entry.objectsSet),
        totalUnits,
        totalIssues: entry.totalIssues,
        selesai: entry.selesai,
        proses: entry.proses,
        belum: entry.belum,
        progressPct,
        latestUpdate: entry.latestUpdate,
      };
    })
    .sort((a, b) => {
      const activeA = a.belum + a.proses;
      const activeB = b.belum + b.proses;
      if (activeA !== activeB) return activeB - activeA;
      return b.totalIssues - a.totalIssues;
    });
}

export function formatShortIndoDate(isoOrDate?: string | null): string {
  if (!isoOrDate) return '-';
  const match = String(isoOrDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoOrDate;
  const [, y, m, d] = match;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
    'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
  ];
  return `${Number(d)} ${months[Number(m) - 1] || m} ${y}`;
}

export function formatLongIndoDate(isoOrDate?: string | null): string {
  if (!isoOrDate) return '-';
  const match = String(isoOrDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoOrDate;
  const [, y, m, d] = match;
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  return `${Number(d)} ${months[Number(m) - 1] || m} ${y}`;
}

/**
 * Template tahapan kerja standar PJK3 berdasarkan jenis tindak lanjut,
 * memudahkan tim melacak progres kendala secara konkret langkah demi langkah.
 */
export const KENDALA_STAGE_TEMPLATES: Record<KendalaFollowupType, string[]> = {
  'Perbaikan Teknis': [
    'Konfirmasi temuan & kirim rekomendasi perbaikan ke klien',
    'Klien / vendor melaksanakan perbaikan teknis di lokasi',
    'Verifikasi bukti perbaikan / pengecekan ulang lapangan',
    'Finalisasi laporan & penerbitan dokumen K3',
  ],
  'Data & Laporan': [
    'Permintaan kelengkapan data / nameplate / dokumen ke klien',
    'Verifikasi kesesuaian data teknis & spesifikasi alat',
    'Penyusunan revisi laporan / BAP / keterangan hasil riksa',
    'Penyerahan laporan final & arsip dokumen',
  ],
  'Uji / Ukur Ulang': [
    'Koordinasi kesiapan unit & izin akses lokasi uji ulang',
    'Penjadwalan tim & penugasan inspektor di kalender',
    'Pelaksanaan pengujian / pengukuran ulang (load test / ukur)',
    'Input hasil uji ulang & finalisasi laporan K3',
  ],
  'Menghadap Spesialis': [
    'Penyiapan berkas laporan, BAP, & dokumentasi teknis lengkap',
    'Penjadwalan pertemuan dengan Pengawas Spesialis Disnaker',
    'Pelaksanaan asistensi / pemaparan bersama Pengawas Spesialis',
    'Tindak lanjut catatan spesialis & penerbitan suket/sertifikat',
  ],
  'Koordinasi & Penawaran': [
    'Penyampaian temuan & estimasi ruang lingkup tindak lanjut',
    'Pengiriman penawaran / koordinasi persetujuan pihak klien',
    'Konfirmasi jadwal & PIC pelaksana dari pihak klien',
    'Pelaksanaan tindak lanjut & penutupan kendala',
  ],
};

export function createChecklistFromTemplate(
  followupType: KendalaFollowupType,
  initialStatus: KendalaStatus = 'Belum'
): KendalaChecklistStep[] {
  const steps = KENDALA_STAGE_TEMPLATES[followupType] || KENDALA_STAGE_TEMPLATES['Koordinasi & Penawaran'];
  return steps.map((text, idx) => ({
    id: `chk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    text,
    done: initialStatus === 'Selesai' ? true : initialStatus === 'Proses' && idx === 0,
  }));
}

export interface KendalaProgressInfo {
  pct: number;
  doneSteps: number;
  totalSteps: number;
  hasChecklist: boolean;
  nextPendingStep: string | null;
}

export function computeKendalaProgress(record: KendalaRecord): KendalaProgressInfo {
  const list = Array.isArray(record.action_checklist) ? record.action_checklist : [];
  if (list.length > 0) {
    const doneSteps = list.filter(s => s.done).length;
    const pct = record.status === 'Selesai' ? 100 : Math.round((doneSteps / list.length) * 100);
    const nextPending = list.find(s => !s.done)?.text || null;
    return {
      pct,
      doneSteps: record.status === 'Selesai' ? list.length : doneSteps,
      totalSteps: list.length,
      hasChecklist: true,
      nextPendingStep: record.status === 'Selesai' ? null : nextPending,
    };
  }
  const pct = record.status === 'Selesai' ? 100 : record.status === 'Proses' ? 50 : 0;
  return {
    pct,
    doneSteps: 0,
    totalSteps: 0,
    hasChecklist: false,
    nextPendingStep: null,
  };
}

export interface KendalaAgingInfo {
  /** Umur sejak tercatat (hari) */
  openDays: number;
  /** Lama hari sejak update progres terakhir */
  staleDays: number;
  /** True bila masih aktif dan belum ada update >= 7 hari */
  needsFollowup: boolean;
  /** Selisih hari menuju target_date (negatif = lewat target) */
  targetDeltaDays: number | null;
  isOverdue: boolean;
}

function parseIsoDayMs(isoOrDate?: string | null): number | null {
  if (!isoOrDate) return null;
  const m = String(isoOrDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function computeKendalaAging(
  record: KendalaRecord,
  todayIso?: string
): KendalaAgingInfo {
  const now = new Date();
  const refIso =
    todayIso ||
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const todayMs = parseIsoDayMs(refIso) ?? Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const dayMs = 86_400_000;

  const createdMs =
    parseIsoDayMs(record.created_at) ??
    parseIsoDayMs(record.schedule_date) ??
    parseIsoDayMs(record.updated_at) ??
    todayMs;
  const updatedMs = parseIsoDayMs(record.updated_at) ?? createdMs;

  const openDays = Math.max(0, Math.floor((todayMs - createdMs) / dayMs));
  const staleDays = Math.max(0, Math.floor((todayMs - updatedMs) / dayMs));
  const isActive = record.status !== 'Selesai';

  const targetMs = parseIsoDayMs(record.target_date);
  const targetDeltaDays = targetMs !== null ? Math.round((targetMs - todayMs) / dayMs) : null;
  const isOverdue = Boolean(isActive && targetDeltaDays !== null && targetDeltaDays < 0);
  const needsFollowup = Boolean(isActive && (staleDays >= 7 || isOverdue));

  return {
    openDays,
    staleDays,
    needsFollowup,
    targetDeltaDays,
    isOverdue,
  };
}

export function buildFollowupBreakdown(records: KendalaRecord[]): {
  type: KendalaFollowupType;
  shortLabel: string;
  total: number;
  aktif: number;
  selesai: number;
}[] {
  return KENDALA_FOLLOWUP_OPTIONS.map(opt => {
    const matched = records.filter(r => r.followup_type === opt.type);
    const selesai = matched.filter(r => r.status === 'Selesai').length;
    return {
      type: opt.type,
      shortLabel: opt.shortLabel,
      total: matched.length,
      aktif: matched.length - selesai,
      selesai,
    };
  }).filter(item => item.total > 0);
}

export function formatKendalaUnitPill(record: Pick<KendalaRecord, 'unit_label' | 'affected_units' | 'total_units'>): string | null {
  const parts: string[] = [];
  if (record.unit_label?.trim()) parts.push(record.unit_label.trim());
  const aff = Number(record.affected_units || 0);
  const tot = Number(record.total_units || 0);
  if (aff > 0 && tot > 0 && aff < tot) {
    parts.push(`${aff}/${tot} Unit`);
  } else if (tot > 0) {
    parts.push(`${tot} Unit`);
  } else if (aff > 0) {
    parts.push(`${aff} Unit`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function formatKendalaWhatsappRecap(
  records: KendalaRecord[],
  manpowerList: Manpower[],
  filterLabel?: string
): string {
  const mpById = new Map((manpowerList || []).map(m => [m.id, m.name]));
  const belum = records.filter(r => r.status === 'Belum').length;
  const proses = records.filter(r => r.status === 'Proses').length;
  const selesai = records.filter(r => r.status === 'Selesai').length;
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  let text = `*LAPORAN PROGRES KENDALA & REVISI KLIEN*\n`;
  text += `PT Aksara Riksa Perdana · Per ${formatShortIndoDate(todayIso)}`;
  if (filterLabel) text += ` (${filterLabel})`;
  text += `\n-----------------------------------\n`;
  text += `Ringkasan: *${records.length} Item* (Belum: ${belum} | Proses: ${proses} | Selesai: ${selesai})\n\n`;

  if (records.length === 0) {
    text += `Tidak ada data kendala pada filter ini.`;
    return text;
  }

  records.forEach((r, idx) => {
    const statusTag = r.status === 'Selesai' ? '[SELESAI]' : r.status === 'Proses' ? '[PROSES]' : '[BELUM]';
    const unitInfo = formatKendalaUnitPill(r);
    const picNames = (r.pic_ids || []).map(id => mpById.get(id)).filter(Boolean).join(', ');
    const cleanIssue = r.issue_description.trim().replace(/\n+/g, '; ');
    const cleanProg = r.progress_note.trim().replace(/\n+/g, '; ');
    const progInfo = computeKendalaProgress(r);
    const nextStep = r.next_action?.trim() || progInfo.nextPendingStep;

    text += `*${idx + 1}. ${r.client_name}* ${statusTag}${r.priority === 'Tinggi' ? ' [PRIORITAS]' : ''}\n`;
    text += `   Objek: ${r.object_category}${unitInfo ? ` · ${unitInfo}` : ''} | ${r.followup_type}\n`;
    text += `   Temuan: ${cleanIssue}\n`;
    if (cleanProg) {
      text += `   Progres: ${cleanProg}${progInfo.hasChecklist ? ` (${progInfo.doneSteps}/${progInfo.totalSteps} tahap)` : ''}\n`;
    } else if (progInfo.hasChecklist) {
      text += `   Tahapan: ${progInfo.doneSteps}/${progInfo.totalSteps} selesai (${progInfo.pct}%)\n`;
    }
    if (nextStep && r.status !== 'Selesai') {
      text += `   Langkah Berikutnya: ${nextStep}\n`;
    }
    if (r.target_date) {
      text += `   Target Selesai: ${formatShortIndoDate(r.target_date)}\n`;
    }
    if (picNames) {
      text += `   PIC: ${picNames}\n`;
    }
    text += `\n`;
  });

  return text.trim();
}

/**
 * Buat draft jadwal tindak lanjut dari suatu entri kendala untuk langsung dibuka di ScheduleForm.
 */
export function buildFollowupScheduleDraft(
  record: KendalaRecord,
  units: Unit[],
  clients: { id: string; client_name: string; pic_name: string; pic_phone: string; client_address?: string }[],
  schedules: Schedule[],
  targetDate: string
): Schedule {
  const clientKey = (record.client_name || '').trim().toLowerCase();
  const matchedClient = (clients || []).find(
    c => (c.client_name || '').trim().toLowerCase() === clientKey
  );
  const matchedSched = record.schedule_id
    ? schedules.find(s => s.id === record.schedule_id)
    : schedules.find(s => (s.client_name || '').trim().toLowerCase() === clientKey);

  const unitId = objectCodeToUnitId(record.object_category, units);
  let agendaType = 'Riksa Uji';
  let manualAgenda = '';

  if (record.followup_type === 'Menghadap Spesialis') {
    agendaType = 'Lainnya';
    manualAgenda = `Menghadap Pengawas Spesialis (${record.object_category})`;
  } else if (record.object_category === 'Meeting') {
    agendaType = 'Meeting';
  } else if (record.object_category === 'Survey') {
    agendaType = 'Survey';
  } else if (record.object_category === 'Umum') {
    agendaType = 'Lainnya';
    manualAgenda = `Tindak Lanjut ${record.followup_type}`;
  }

  const unitDescBase = record.unit_label?.trim() || getKendalaObjectOption(record.object_category).fullName;
  const qty = Number(record.affected_units || record.total_units || 1);
  const unitDescriptions =
    agendaType === 'Riksa Uji'
      ? [qty > 1 ? `${unitDescBase} (${qty} Unit)` : unitDescBase]
      : [];

  return {
    id: '', // Jadwal baru
    client_name: record.client_name,
    client_address: matchedSched?.client_address || matchedClient?.client_address || '',
    pic_name: matchedSched?.pic_name || matchedClient?.pic_name || '',
    pic_phone: matchedSched?.pic_phone || matchedClient?.pic_phone || '',
    start_date: targetDate,
    end_date: targetDate,
    start_time: '09:00',
    is_until_finished: true,
    agenda_type: agendaType,
    manual_agenda: manualAgenda || undefined,
    unit_ids: agendaType === 'Riksa Uji' && unitId ? [unitId] : [],
    unit_descriptions: unitDescriptions,
    lead_expert_id: matchedSched?.lead_expert_id || null,
    support_ids: Array.isArray(record.pic_ids) ? record.pic_ids : [],
    priority: record.status === 'Belum' ? 'P1' : 'P2',
    status: 'Scheduled',
    location: matchedSched?.location || '',
    inspection_report: {
      execution_status: 'Belum Dilaporkan',
      units_checklist: [],
      constraints: `Tindak lanjut kendala (${record.followup_type}): ${record.issue_description.trim().replace(/\n+/g, '; ')}`,
      ajay_status: 'Menunggu Dicek',
      ajay_notes: record.progress_note || '',
      kendala_status: record.status === 'Selesai' ? 'Selesai' : 'Proses',
      kendala_followup_type: record.followup_type,
      parent_schedule_id: record.schedule_id,
    },
  };
}
