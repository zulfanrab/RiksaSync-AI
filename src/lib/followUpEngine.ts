/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mesin Hitung Dinamis Modul Follow Up Klien (WIB-Safe):
 * - Seluruh status klien, batas FU, jatuh tempo, mulai reach-out, dan rollover ganti tahun
 *   dihitung deterministik dari data mentah (tidak disimpan manual).
 */

import { toWibDate } from './dateUtils';
import {
  DEFAULT_FOLLOWUP_SETTINGS,
  type ComputedClientRow,
  type FollowUpCardFilter,
  type FollowUpChipFilter,
  type FollowUpClient,
  type FollowUpDropReasonItem,
  type FollowUpJob,
  type FollowUpLog,
  type FollowUpMonthlySummary,
  type FollowUpMonthlyTrendPoint,
  type FollowUpSettings,
  type ReachOutStatus,
} from '../types/followup';

export const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

const MIN_REACHOUT_FLOOR_ISO = '2026-01-01';

export function getTodayWibIso(): string {
  return toWibDate(new Date());
}

export function isValidIsoDate(val?: string | null): val is string {
  if (!val) return false;
  const s = val.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function normalizeIsoDate(val?: string | null): string | null {
  if (!val) return null;
  const s = val.trim().slice(0, 10);
  return isValidIsoDate(s) ? s : null;
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Tambah/kurang bulan ala Excel EDATE (aman di akhir bulan seperti 31 Jan + 1 bln -> 28 Feb).
 */
export function addMonthsIso(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const ny = Math.floor(totalMonths / 12);
  const nm = ((totalMonths % 12) + 12) % 12; // 0..11
  const lastDayOfTargetMonth = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d, lastDayOfTargetMonth);
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = toIso.slice(0, 10).split('-').map(Number);
  const ms = Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd);
  return Math.round(ms / 86_400_000);
}

export function parseIndonesianMonthName(raw?: string | null): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/^\d{1,2}$/.test(s)) {
    const n = parseInt(s, 10);
    return n >= 1 && n <= 12 ? n : null;
  }
  const idx = MONTH_NAMES_ID.findIndex((m) => m.toLowerCase() === s || m.toLowerCase().startsWith(s.slice(0, 3)));
  return idx >= 0 ? idx + 1 : null;
}

export function formatShortIndoDate(iso?: string | null): string {
  const clean = normalizeIsoDate(iso);
  if (!clean) return '-';
  const [y, m, d] = clean.split('-').map(Number);
  return `${d} ${MONTH_SHORT_ID[m - 1] || ''} ${y}`;
}

export function formatMonthYearLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${MONTH_NAMES_ID[m - 1]} ${y}`;
}

/**
 * Normalisasi nomor HP Indonesia ke format wa.me (`628...`) tanpa mengubah angka 0 asli yang tersimpan di DB.
 * Mengembalikan null bila kolom hanya berisi teks seperti "Pak Ricko (Pengawas)".
 */
export function buildWhatsappUrlFromPhone(rawPhone?: string | null, prefillText?: string): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 8) return null;
  let normalized = digits;
  if (normalized.startsWith('0')) {
    normalized = `62${normalized.slice(1)}`;
  } else if (normalized.startsWith('8')) {
    normalized = `62${normalized}`;
  }
  if (!/^62\d{7,14}$/.test(normalized) && !/^\d{9,15}$/.test(normalized)) {
    return null;
  }
  const base = `https://wa.me/${normalized}`;
  return prefillText ? `${base}?text=${encodeURIComponent(prefillText)}` : base;
}

export function normalizeCompanySearchKey(name?: string | null): string {
  return (name || '')
    .toLowerCase()
    .replace(/\b(pt|cv|ud|tbk|persero|p3srs)\b\.?/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Cari klien yang mirip saat user mengetik nama klien baru (mencegah data dobel).
 */
export function findSimilarClients(
  queryName: string,
  clients: FollowUpClient[],
  excludeClientId?: string
): FollowUpClient[] {
  const rawQ = queryName.trim().toLowerCase();
  const normQ = normalizeCompanySearchKey(queryName);
  if (rawQ.length < 2 && normQ.length < 2) return [];

  const tokens = normQ.split(' ').filter((t) => t.length >= 2);
  const scored: Array<{ client: FollowUpClient; score: number }> = [];

  for (const c of clients) {
    if (excludeClientId && c.id === excludeClientId) continue;
    const rawName = (c.client_name || '').toLowerCase();
    const normName = normalizeCompanySearchKey(c.client_name);
    const aliases = (c.nama_data_lama || '').toLowerCase();

    let score = 0;
    if (rawName === rawQ || (normQ && normName === normQ)) {
      score = 100;
    } else if (rawName.includes(rawQ) || (normQ && normName.includes(normQ))) {
      score = 80;
    } else if (aliases && aliases.includes(rawQ)) {
      score = 72;
    } else if (tokens.length > 0) {
      let matchedTokens = 0;
      for (const tok of tokens) {
        if (normName.includes(tok) || aliases.includes(tok)) matchedTokens++;
      }
      if (matchedTokens > 0) {
        score = Math.round((matchedTokens / tokens.length) * 65);
      }
    }

    if (score >= 45) {
      scored.push({ client: c, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.client.client_name.localeCompare(b.client.client_name, 'id'))
    .slice(0, 5)
    .map((s) => s.client);
}

/**
 * Urutkan log FU sebuah klien dari paling lama ke paling baru:
 * 1. tanggal_fu ASC
 * 2. baris_excel ASC (untuk data impor di tanggal sama)
 * 3. created_at ASC (untuk input baru dari aplikasi)
 */
export function sortFollowUpLogsAsc(logs: FollowUpLog[]): FollowUpLog[] {
  return [...logs].sort((a, b) => {
    const dCmp = (a.tanggal_fu || '').localeCompare(b.tanggal_fu || '');
    if (dCmp !== 0) return dCmp;
    const aRow = a.baris_excel ?? Number.MAX_SAFE_INTEGER;
    const bRow = b.baris_excel ?? Number.MAX_SAFE_INTEGER;
    if (aRow !== bRow) return aRow - bRow;
    return (a.created_at || '').localeCompare(b.created_at || '');
  });
}

export function computeSingleClientState(
  client: FollowUpClient,
  clientLogsRaw: FollowUpLog[],
  clientJobsRaw: FollowUpJob[],
  todayWib: string,
  settings: FollowUpSettings = DEFAULT_FOLLOWUP_SETTINGS,
  options?: { enableYearRollover?: boolean }
): ComputedClientRow {
  const enableYearRollover = options?.enableYearRollover !== false;
  const activeLogs = sortFollowUpLogsAsc(
    clientLogsRaw.filter((l) => !l.deleted_at && isValidIsoDate(l.tanggal_fu))
  );
  const sortedJobs = [...clientJobsRaw].sort((a, b) =>
    (b.tgl_pemeriksaan || '').localeCompare(a.tgl_pemeriksaan || '')
  );

  const jumlahFu = activeLogs.length;
  const latestLog = jumlahFu > 0 ? activeLogs[jumlahFu - 1] : null;
  const fuTerakhir = latestLog ? latestLog.tanggal_fu.slice(0, 10) : null;

  // Status klien = tahap terisi terakhir; tahap kosong TIDAK menimpa tahap sebelumnya
  let statusSaatIni = 'Belum di-FU';
  if (jumlahFu > 0) {
    let foundTahap = '';
    for (let i = activeLogs.length - 1; i >= 0; i--) {
      const t = (activeLogs[i].tahap || '').trim();
      if (t) {
        foundTahap = t;
        break;
      }
    }
    statusSaatIni = foundTahap || 'Belum di-FU';
  }

  // Batas FU (hanya status aktif "Baru dihubungi" / "Dalam proses")
  let batasFu: string | null = null;
  const isActiveFollowUpStage =
    statusSaatIni === 'Baru dihubungi' || statusSaatIni === 'Dalam proses';
  if (latestLog && isActiveFollowUpStage) {
    const explicitNext = normalizeIsoDate(latestLog.fu_berikutnya);
    batasFu = explicitNext || addDaysIso(latestLog.tanggal_fu.slice(0, 10), Math.max(1, settings.batas_fu_hari || 7));
  }

  const isTelatFu = Boolean(batasFu && batasFu < todayWib);
  const telatHari = isTelatFu && batasFu ? diffDaysIso(batasFu, todayWib) : 0;
  const explicitNextOnLatest = normalizeIsoDate(latestLog?.fu_berikutnya);
  const isJadwalHariIni = Boolean(
    batasFu === todayWib || (explicitNextOnLatest === todayWib && statusSaatIni !== 'Tidak lanjut')
  );

  // Tanggal periksa terakhir = terbaru antara pekerjaan.tgl_pemeriksaan & klien.tgl_periksa_manual
  let tglPeriksaTerakhir: string | null = normalizeIsoDate(client.tgl_periksa_manual);
  for (const job of sortedJobs) {
    const jt = normalizeIsoDate(job.tgl_pemeriksaan);
    if (jt && (!tglPeriksaTerakhir || jt > tglPeriksaTerakhir)) {
      tglPeriksaTerakhir = jt;
    }
  }

  const cycleMonths = Math.max(1, settings.jatuh_tempo_bulan || 12);
  const reachoutLeadMonths = Math.max(1, settings.mulai_reachout_bulan || 3);

  // Jatuh tempo awal
  let jatuhTempo: string | null = null;
  if (tglPeriksaTerakhir) {
    jatuhTempo = addMonthsIso(tglPeriksaTerakhir, cycleMonths);
  } else if (client.bulan_target && client.bulan_target >= 1 && client.bulan_target <= 12) {
    const baseYear =
      client.tahun_input && client.tahun_input >= 2020
        ? client.tahun_input
        : client.baris_excel
          ? 2026
          : Number(todayWib.slice(0, 4)) || 2027;
    jatuhTempo = `${baseYear}-${String(client.bulan_target).padStart(2, '0')}-01`;
  }

  // Aturan Ganti Tahun: jika jatuh tempo sudah lewat DAN klien sudah di-FU di siklus tersebut, majukan +12 bulan
  if (enableYearRollover && jatuhTempo) {
    let guard = 0;
    while (jatuhTempo < todayWib && guard < 8) {
      const cycleReachout = addMonthsIso(jatuhTempo, -reachoutLeadMonths);
      const effectiveStart =
        cycleReachout < MIN_REACHOUT_FLOOR_ISO ? MIN_REACHOUT_FLOOR_ISO : cycleReachout;
      if (fuTerakhir && fuTerakhir >= effectiveStart) {
        jatuhTempo = addMonthsIso(jatuhTempo, cycleMonths);
        guard++;
      } else {
        break;
      }
    }
  }

  let mulaiReachout: string | null = null;
  if (jatuhTempo) {
    const rawStart = addMonthsIso(jatuhTempo, -reachoutLeadMonths);
    mulaiReachout = rawStart < MIN_REACHOUT_FLOOR_ISO ? MIN_REACHOUT_FLOOR_ISO : rawStart;
  }

  // Status Reach-Out sesuai prioritas mutlak
  let statusReachout: ReachOutStatus;
  if (!jatuhTempo) {
    statusReachout = 'Belum ada tanggal target';
  } else if (statusSaatIni === 'Tidak lanjut') {
    statusReachout = 'Tidak lanjut';
  } else if (fuTerakhir && mulaiReachout && fuTerakhir >= mulaiReachout) {
    statusReachout = 'Sudah di-FU siklus ini';
  } else if (mulaiReachout && todayWib < mulaiReachout) {
    statusReachout = 'Belum waktunya';
  } else if (mulaiReachout && todayWib >= mulaiReachout && todayWib <= jatuhTempo) {
    statusReachout = 'Waktunya reach-out';
  } else {
    statusReachout = 'Lewat jatuh tempo';
  }

  // Bucket urutan aksi:
  // 1 = Jadwal hari ini, 2 = Telat FU, 3 = Waktunya reach-out, 4 = Lewat jatuh tempo, 5 = Lainnya
  let priorityBucket: 1 | 2 | 3 | 4 | 5 = 5;
  if (isJadwalHariIni) priorityBucket = 1;
  else if (isTelatFu) priorityBucket = 2;
  else if (statusReachout === 'Waktunya reach-out') priorityBucket = 3;
  else if (statusReachout === 'Lewat jatuh tempo') priorityBucket = 4;

  const perluTindakan = priorityBucket <= 4;

  // Cuplikan isi FU terbaru (ambil isi non-kosong terbaru bila baris terakhir hanya ganti tahap)
  let fuTerakhirIsi = (latestLog?.isi || '').trim();
  if (!fuTerakhirIsi && jumlahFu > 1) {
    for (let i = activeLogs.length - 1; i >= 0; i--) {
      if ((activeLogs[i].isi || '').trim()) {
        fuTerakhirIsi = activeLogs[i].isi.trim();
        break;
      }
    }
  }

  return {
    client,
    statusSaatIni,
    fuTerakhir,
    fuTerakhirIsi,
    fuTerakhirCatatan: (latestLog?.catatan || '').trim(),
    fuTerakhirKanal: (latestLog?.kanal || '').trim(),
    fuTerakhirPic: (latestLog?.pic_internal || '').trim(),
    jumlahFu,
    batasFu,
    isTelatFu,
    telatHari,
    isJadwalHariIni,
    tglPeriksaTerakhir,
    jatuhTempo,
    mulaiReachout,
    statusReachout,
    jumlahPekerjaan: sortedJobs.length,
    perluTindakan,
    priorityBucket,
    logs: [...activeLogs].reverse(), // Terbaru di atas untuk tampilan Timeline UI
    jobs: sortedJobs,
  };
}

export function compareComputedClientRows(a: ComputedClientRow, b: ComputedClientRow): number {
  if (a.priorityBucket !== b.priorityBucket) {
    return a.priorityBucket - b.priorityBucket;
  }
  // Bucket 2 (Telat FU): paling baru telat dulu -> batasFu DESC (telat 1 hari sebelum telat 40 hari)
  if (a.priorityBucket === 2) {
    const cmp = (b.batasFu || '').localeCompare(a.batasFu || '');
    if (cmp !== 0) return cmp;
  }
  // Bucket 3 (Waktunya reach-out): jatuh tempo terdekat duluan -> jatuhTempo ASC
  if (a.priorityBucket === 3) {
    const cmp = (a.jatuhTempo || '9999-12-31').localeCompare(b.jatuhTempo || '9999-12-31');
    if (cmp !== 0) return cmp;
  }
  // Bucket 4 (Lewat jatuh tempo): paling baru lewat duluan -> jatuhTempo DESC
  if (a.priorityBucket === 4) {
    const cmp = (b.jatuhTempo || '').localeCompare(a.jatuhTempo || '');
    if (cmp !== 0) return cmp;
  }
  // Bucket 5 / tie-breaker: FU terakhir terbaru, lalu abjad nama klien
  const fuCmp = (b.fuTerakhir || '').localeCompare(a.fuTerakhir || '');
  if (fuCmp !== 0) return fuCmp;
  return (a.client.client_name || '').localeCompare(b.client.client_name || '', 'id');
}

export function computeAllClientRows(
  clients: FollowUpClient[],
  logs: FollowUpLog[],
  jobs: FollowUpJob[],
  todayWib: string,
  settings: FollowUpSettings = DEFAULT_FOLLOWUP_SETTINGS,
  options?: { enableYearRollover?: boolean }
): ComputedClientRow[] {
  const logsByClient = new Map<string, FollowUpLog[]>();
  for (const log of logs) {
    if (log.deleted_at) continue;
    const arr = logsByClient.get(log.client_id);
    if (arr) arr.push(log);
    else logsByClient.set(log.client_id, [log]);
  }

  const jobsByClient = new Map<string, FollowUpJob[]>();
  for (const job of jobs) {
    const arr = jobsByClient.get(job.client_id);
    if (arr) arr.push(job);
    else jobsByClient.set(job.client_id, [job]);
  }

  return clients
    .map((c) =>
      computeSingleClientState(
        c,
        logsByClient.get(c.id) || [],
        jobsByClient.get(c.id) || [],
        todayWib,
        settings,
        options
      )
    )
    .sort(compareComputedClientRows);
}

export function matchesCardFilter(row: ComputedClientRow, card: FollowUpCardFilter): boolean {
  if (!card) return true;
  if (card === 'telat_fu') return row.isTelatFu;
  if (card === 'jadwal_hari_ini') return row.isJadwalHariIni;
  if (card === 'waktunya_reachout') return row.statusReachout === 'Waktunya reach-out';
  if (card === 'lewat_jatuh_tempo') return row.statusReachout === 'Lewat jatuh tempo';
  return true;
}

export function matchesChipFilter(row: ComputedClientRow, chip: FollowUpChipFilter): boolean {
  switch (chip) {
    case 'perlu_tindakan':
      return row.perluTindakan;
    case 'semua':
      return true;
    case 'belum_fu':
      return row.statusSaatIni === 'Belum di-FU';
    case 'dalam_proses':
      return (
        row.statusSaatIni === 'Baru dihubungi' ||
        row.statusSaatIni === 'Dalam proses' ||
        row.statusSaatIni === 'SURVEY' ||
        (row.statusSaatIni !== 'Belum di-FU' &&
          row.statusSaatIni !== 'Deal' &&
          row.statusSaatIni !== 'Penagihan' &&
          row.statusSaatIni !== 'Tidak lanjut')
      );
    case 'deal':
      return row.statusSaatIni === 'Deal' || row.statusSaatIni === 'Penagihan';
    case 'tidak_lanjut':
      return row.statusSaatIni === 'Tidak lanjut';
    default:
      return true;
  }
}

export function matchesSearchQuery(row: ComputedClientRow, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const c = row.client;
  const hay = [
    c.kode_klien,
    c.client_name,
    c.grup || '',
    c.jenis_klien || '',
    c.pic_name || '',
    c.pic_phone || '',
    c.pic_2 || '',
    c.client_address || '',
    c.nama_data_lama || '',
    row.statusSaatIni,
    row.fuTerakhirIsi,
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

/**
 * Susun ringkasan bulanan & metrik retensi kualitas layanan untuk manajemen (Dashboard, PDF, & WA).
 */
export function buildMonthlySummary(
  rows: ComputedClientRow[],
  allLogs: FollowUpLog[],
  targetYm: string // YYYY-MM
): FollowUpMonthlySummary {
  const activeLogs = allLogs.filter((l) => !l.deleted_at && isValidIsoDate(l.tanggal_fu));
  const clientById = new Map<string, FollowUpClient>();
  rows.forEach((r) => clientById.set(r.client.id, r.client));

  const monthLogs = activeLogs.filter((l) => l.tanggal_fu.startsWith(targetYm));
  const uniqueClientsMonth = new Set(monthLogs.map((l) => l.client_id));
  const dealClientsMonth = new Set(
    monthLogs.filter((l) => (l.tahap || '').trim() === 'Deal').map((l) => l.client_id)
  );
  const dropLogsMonth = monthLogs.filter((l) => (l.tahap || '').trim() === 'Tidak lanjut');
  const dropClientsMonth = new Set(dropLogsMonth.map((l) => l.client_id));

  // Detail alasan klien tidak lanjut bulan ini (sebagai bahan evaluasi kualitas layanan)
  const seenDropClient = new Set<string>();
  const tidakLanjutDetails: FollowUpDropReasonItem[] = [];
  for (const log of [...dropLogsMonth].sort((a, b) => b.tanggal_fu.localeCompare(a.tanggal_fu))) {
    if (seenDropClient.has(log.client_id)) continue;
    seenDropClient.add(log.client_id);
    const cl = clientById.get(log.client_id);
    tidakLanjutDetails.push({
      clientId: log.client_id,
      clientName: cl?.client_name || log.kode_klien || 'Klien',
      kodeKlien: cl?.kode_klien || log.kode_klien || '',
      date: log.tanggal_fu,
      isi: (log.isi || '').trim(),
      catatan: (log.catatan || '').trim(),
      picInternal: (log.pic_internal || '').trim(),
    });
  }

  // Hitung 6 bulan terakhir berakhir di targetYm untuk grafik bulanan
  const trend6Months: FollowUpMonthlyTrendPoint[] = [];
  const baseFirstDay = `${targetYm}-01`;
  for (let offset = -5; offset <= 0; offset++) {
    const ymIso = addMonthsIso(baseFirstDay, offset).slice(0, 7);
    const mLogs = activeLogs.filter((l) => l.tanggal_fu.startsWith(ymIso));
    const mUniq = new Set(mLogs.map((l) => l.client_id));
    const mDeal = new Set(mLogs.filter((l) => (l.tahap || '').trim() === 'Deal').map((l) => l.client_id));
    const mDrop = new Set(
      mLogs.filter((l) => (l.tahap || '').trim() === 'Tidak lanjut').map((l) => l.client_id)
    );
    const monthIdx = Number(ymIso.slice(5, 7)) - 1;
    trend6Months.push({
      ym: ymIso,
      label: `${MONTH_SHORT_ID[monthIdx] || ymIso} '${ymIso.slice(2, 4)}`,
      totalFu: mLogs.length,
      klienUnik: mUniq.size,
      dealBaru: mDeal.size,
      tidakLanjut: mDrop.size,
    });
  }

  // Posisi klien saat ini per tahap
  const stageMap = new Map<string, number>();
  let sudahFuSiklusIni = 0;
  let lewatJatuhTempo = 0;
  let waktunyaReachout = 0;
  let telatFu = 0;
  let jadwalHariIni = 0;

  for (const r of rows) {
    stageMap.set(r.statusSaatIni, (stageMap.get(r.statusSaatIni) || 0) + 1);
    if (r.statusReachout === 'Sudah di-FU siklus ini') sudahFuSiklusIni++;
    if (r.statusReachout === 'Lewat jatuh tempo') lewatJatuhTempo++;
    if (r.statusReachout === 'Waktunya reach-out') waktunyaReachout++;
    if (r.isTelatFu) telatFu++;
    if (r.isJadwalHariIni) jadwalHariIni++;
  }

  const stageOrder = [
    'Deal',
    'Penagihan',
    'Dalam proses',
    'Baru dihubungi',
    'SURVEY',
    'Belum di-FU',
    'Tidak lanjut',
  ];
  const stageCounts = Array.from(stageMap.entries())
    .map(([stage, count]) => ({ stage, count }))
    .sort((a, b) => {
      const ia = stageOrder.indexOf(a.stage);
      const ib = stageOrder.indexOf(b.stage);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return b.count - a.count;
    });

  const cycleDenom = sudahFuSiklusIni + lewatJatuhTempo + waktunyaReachout;
  const retensiSiklusPct =
    cycleDenom > 0 ? Math.round((sudahFuSiklusIni / cycleDenom) * 100) : 0;

  return {
    ym: targetYm,
    monthLabel: formatMonthYearLabel(targetYm),
    klienDihubungi: uniqueClientsMonth.size,
    totalFu: monthLogs.length,
    dealBaru: dealClientsMonth.size,
    tidakLanjut: dropClientsMonth.size,
    retensiSiklusPct,
    sudahFuSiklusIni,
    lewatJatuhTempo,
    waktunyaReachout,
    telatFu,
    jadwalHariIni,
    totalKlien: rows.length,
    stageCounts,
    trend6Months,
    tidakLanjutDetails,
  };
}
