/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Importer CSV Idempotent + Verifikator Otomatis `cek_hasil_status.csv`:
 * - Membaca UTF-8 CSV dengan benar (nomor HP selalu dibaca sebagai TEXT, menjaga angka 0 di depan).
 * - Aman diulang berkali-kali tanpa menghasilkan duplikat (`kode_klien` + `import_key`).
 * - Menyambungkan `klien.csv` ke tabel `public.clients` yang sudah ada (Single Master Klien).
 * - Baris bermasalah masuk ke `fu_perlu_dicek` (tidak dibuang diam-diam), `PT XXX` dilewati.
 * - Membandingkan hasil kalkulasi per `2027-01-01` terhadap `cek_hasil_status.csv` & menjelaskan setiap selisih.
 */

import { supabase, isSupabaseConfigured } from './supabase';
import {
  DEFAULT_FOLLOWUP_SETTINGS,
  type CsvImportResultReport,
  type CsvVerificationMismatch,
  type FollowUpClient,
  type FollowUpJob,
  type FollowUpLog,
  type FollowUpMasterCategory,
} from '../types/followup';
import {
  computeAllClientRows,
  normalizeIsoDate,
  parseIndonesianMonthName,
} from './followUpEngine';

/**
 * Parser CSV standar RFC-4180 (UTF-8, strip BOM, mendukung koma & newline di dalam tanda kutip).
 * Seluruh kolom tetap dibaca sebagai string agar nomor HP tidak kehilangan angka 0 di depan.
 */
export function parseUtf8Csv(rawText: string): Record<string, string>[] {
  const text = (rawText || '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const out: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    if (cells.every((c) => !c.trim())) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      if (headers[c]) obj[headers[c]] = (cells[c] ?? '').trim();
    }
    out.push(obj);
  }
  return out;
}

export interface CsvImportFilesInput {
  klienCsv?: string;
  followUpCsv?: string;
  pekerjaanCsv?: string;
  masterPilihanCsv?: string;
  cekHasilStatusCsv?: string;
}

export interface WorkbookParseSummary {
  klien: number;
  followUp: number;
  pekerjaan: number;
  master: number;
}

function escapeCsvCell(val: string): string {
  const s = val ?? '';
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function rowsToCsv(headers: string[], records: Record<string, string>[]): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const rec of records) {
    lines.push(headers.map((h) => escapeCsvCell(rec[h] || '')).join(','));
  }
  return lines.join('\n');
}

function excelValueToIsoDate(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 30000 && raw < 80000) {
    const ms = Date.UTC(1899, 11, 30) + Math.round(raw) * 86_400_000;
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;
  }
  const s = String(raw).trim();
  const iso = normalizeIsoDate(s);
  if (iso) return iso;
  // Format DD/MM/YYYY atau DD-MM-YYYY
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) {
    const candidate = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return normalizeIsoDate(candidate) || '';
  }
  return '';
}

function getSheetCellText(ws: any, XLSX: any, r: number, c: number, preferLink = false): string {
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = ws?.[addr];
  if (!cell) return '';
  if (preferLink && cell.l?.Target) {
    return String(cell.l.Target).trim();
  }
  if (typeof cell.w === 'string' && cell.w.trim()) {
    // Jika link teksnya cuma "Buka link", prioritaskan URL hyperlink bila ada
    if (cell.l?.Target && /^buka\s*link$/i.test(cell.w.trim())) {
      return String(cell.l.Target).trim();
    }
    return cell.w.trim();
  }
  if (cell.v === null || cell.v === undefined) return '';
  return String(cell.v).trim();
}

function getSheetCellDate(ws: any, XLSX: any, r: number, c: number): string {
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = ws?.[addr];
  if (!cell) return '';
  if (typeof cell.v === 'number') return excelValueToIsoDate(cell.v);
  return excelValueToIsoDate(cell.w || cell.v);
}

function findHeaderRow(ws: any, XLSX: any, requiredTokens: string[]): { rowIdx: number; colMap: Map<string, number> } | null {
  const ref = ws?.['!ref'];
  if (!ref) return null;
  const range = XLSX.utils.decode_range(ref);
  const maxScan = Math.min(range.e.r, 10);
  for (let r = range.s.r; r <= maxScan; r++) {
    const map = new Map<string, number>();
    for (let c = range.s.c; c <= range.e.c; c++) {
      const txt = getSheetCellText(ws, XLSX, r, c).toLowerCase().replace(/\s+/g, ' ');
      if (txt && !map.has(txt)) map.set(txt, c);
    }
    const keys = Array.from(map.keys());
    const matched = requiredTokens.every((tok) => keys.some((k) => k.includes(tok)));
    if (matched) return { rowIdx: r, colMap: map };
  }
  return null;
}

function findCol(colMap: Map<string, number>, matchers: string[]): number {
  for (const m of matchers) {
    for (const [k, idx] of colMap.entries()) {
      if (k === m || k.includes(m)) return idx;
    }
  }
  return -1;
}

/**
 * Baca file Excel `.xlsx` langsung (mis. hasil Download dari Google Sheet `Database_Follow_Up_revisi`)
 * ke format input standar importer — otomatis mengekstrak tab Klien, Follow Up, Pekerjaan, & Master
 * termasuk URL hyperlink asli & tanggal serial Excel yang bebas geser zona waktu.
 */
export async function parseWorkbookToFollowUpInputs(
  buffer: ArrayBuffer
): Promise<{ files: CsvImportFilesInput; summary: WorkbookParseSummary }> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const files: CsvImportFilesInput = {};
  const summary: WorkbookParseSummary = { klien: 0, followUp: 0, pekerjaan: 0, master: 0 };

  const findSheet = (candidates: string[]) => {
    for (const name of wb.SheetNames) {
      const low = name.trim().toLowerCase();
      if (candidates.some((c) => low === c || low.includes(c))) return wb.Sheets[name];
    }
    return null;
  };

  // 1. Sheet Klien
  const wsKlien = findSheet(['klien']);
  if (wsKlien) {
    const hdr = findHeaderRow(wsKlien, XLSX, ['nama klien', 'pic']);
    if (hdr) {
      const range = XLSX.utils.decode_range(wsKlien['!ref']);
      const cId = findCol(hdr.colMap, ['id']);
      const cNama = findCol(hdr.colMap, ['nama klien']);
      const cGrup = findCol(hdr.colMap, ['grup']);
      const cJenis = findCol(hdr.colMap, ['jenis klien']);
      const cPic = findCol(hdr.colMap, ['pic']);
      const cHp = findCol(hdr.colMap, ['no hp']);
      const cPic2 = findCol(hdr.colMap, ['pic 2']);
      const cHp2 = findCol(hdr.colMap, ['no hp 2']);
      const cLok = findCol(hdr.colMap, ['lokasi']);
      const cBulan = findCol(hdr.colMap, ['bulan target']);
      const cCat = findCol(hdr.colMap, ['catatan']);
      const cAlias = findCol(hdr.colMap, ['nama di data lama', 'nama data lama']);
      const cLink = findCol(hdr.colMap, ['link penawaran']);
      const cTglMan = findCol(hdr.colMap, ['tgl periksa terakhir (isi manual)', 'tgl_periksa_manual']);

      const recs: Record<string, string>[] = [];
      for (let r = hdr.rowIdx + 1; r <= range.e.r; r++) {
        const nama = cNama >= 0 ? getSheetCellText(wsKlien, XLSX, r, cNama) : '';
        if (!nama) continue;
        recs.push({
          id_klien: cId >= 0 ? getSheetCellText(wsKlien, XLSX, r, cId) : '',
          nama,
          grup: cGrup >= 0 ? getSheetCellText(wsKlien, XLSX, r, cGrup) : '',
          jenis_klien: cJenis >= 0 ? getSheetCellText(wsKlien, XLSX, r, cJenis) : '',
          pic: cPic >= 0 ? getSheetCellText(wsKlien, XLSX, r, cPic) : '',
          no_hp: cHp >= 0 ? getSheetCellText(wsKlien, XLSX, r, cHp) : '',
          pic_2: cPic2 >= 0 ? getSheetCellText(wsKlien, XLSX, r, cPic2) : '',
          no_hp_2: cHp2 >= 0 ? getSheetCellText(wsKlien, XLSX, r, cHp2) : '',
          lokasi: cLok >= 0 ? getSheetCellText(wsKlien, XLSX, r, cLok) : '',
          bulan_target: cBulan >= 0 ? getSheetCellText(wsKlien, XLSX, r, cBulan) : '',
          catatan: cCat >= 0 ? getSheetCellText(wsKlien, XLSX, r, cCat) : '',
          nama_data_lama: cAlias >= 0 ? getSheetCellText(wsKlien, XLSX, r, cAlias) : '',
          link_penawaran: cLink >= 0 ? getSheetCellText(wsKlien, XLSX, r, cLink, true) : '',
          tgl_periksa_manual: cTglMan >= 0 ? getSheetCellDate(wsKlien, XLSX, r, cTglMan) : '',
          baris_excel: String(r + 1),
        });
      }
      if (recs.length > 0) {
        files.klienCsv = rowsToCsv(Object.keys(recs[0]), recs);
        summary.klien = recs.length;
      }
    }
  }

  // 2. Sheet Follow Up
  const wsFu = findSheet(['follow up', 'followup']);
  if (wsFu) {
    const hdr = findHeaderRow(wsFu, XLSX, ['tanggal fu', 'klien']);
    if (hdr) {
      const range = XLSX.utils.decode_range(wsFu['!ref']);
      const cTgl = findCol(hdr.colMap, ['tanggal fu']);
      const cKlien = findCol(hdr.colMap, ['klien']);
      const cId = findCol(hdr.colMap, ['id klien']);
      const cPic = findCol(hdr.colMap, ['pic internal']);
      const cKanal = findCol(hdr.colMap, ['kanal']);
      const cIsi = findCol(hdr.colMap, ['isi pembicaraan', 'isi']);
      const cTahap = findCol(hdr.colMap, ['tahap']);
      const cNext = findCol(hdr.colMap, ['fu berikutnya']);
      const cCat = findCol(hdr.colMap, ['catatan']);
      const cCb = findCol(hdr.colMap, ['cashback']);
      const cLink = findCol(hdr.colMap, ['link dokumen']);

      const recs: Record<string, string>[] = [];
      for (let r = hdr.rowIdx + 1; r <= range.e.r; r++) {
        const nama = cKlien >= 0 ? getSheetCellText(wsFu, XLSX, r, cKlien) : '';
        const tgl = cTgl >= 0 ? getSheetCellDate(wsFu, XLSX, r, cTgl) : '';
        const isi = cIsi >= 0 ? getSheetCellText(wsFu, XLSX, r, cIsi) : '';
        const tahap = cTahap >= 0 ? getSheetCellText(wsFu, XLSX, r, cTahap) : '';
        if (!nama && !tgl && !isi && !tahap) continue;
        recs.push({
          baris_excel: String(r + 1),
          tanggal_fu: tgl,
          nama_klien: nama,
          id_klien: cId >= 0 ? getSheetCellText(wsFu, XLSX, r, cId) : '',
          pic_internal: cPic >= 0 ? getSheetCellText(wsFu, XLSX, r, cPic) : '',
          kanal: cKanal >= 0 ? getSheetCellText(wsFu, XLSX, r, cKanal) : '',
          isi,
          tahap,
          fu_berikutnya: cNext >= 0 ? getSheetCellDate(wsFu, XLSX, r, cNext) : '',
          catatan: cCat >= 0 ? getSheetCellText(wsFu, XLSX, r, cCat) : '',
          tracking_cashback: cCb >= 0 ? getSheetCellText(wsFu, XLSX, r, cCb) : '',
          link_dokumen: cLink >= 0 ? getSheetCellText(wsFu, XLSX, r, cLink, true) : '',
        });
      }
      if (recs.length > 0) {
        files.followUpCsv = rowsToCsv(Object.keys(recs[0]), recs);
        summary.followUp = recs.length;
      }
    }
  }

  // 3. Sheet Pekerjaan
  const wsPek = findSheet(['pekerjaan']);
  if (wsPek) {
    const hdr = findHeaderRow(wsPek, XLSX, ['tgl pemeriksaan', 'klien']);
    if (hdr) {
      const range = XLSX.utils.decode_range(wsPek['!ref']);
      const cTgl = findCol(hdr.colMap, ['tgl pemeriksaan']);
      const cKlien = findCol(hdr.colMap, ['klien']);
      const cId = findCol(hdr.colMap, ['id klien']);
      const cLok = findCol(hdr.colMap, ['lokasi']);
      const cAlat = findCol(hdr.colMap, ['jenis alat']);
      const cBapNo = findCol(hdr.colMap, ['no bap']);
      const cPen = findCol(hdr.colMap, ['link surat penawaran', 'link penawaran']);
      const cInv = findCol(hdr.colMap, ['link invoice']);
      const cFak = findCol(hdr.colMap, ['link faktur']);
      const cKwi = findCol(hdr.colMap, ['link kwitansi']);
      const cBap = findCol(hdr.colMap, ['link bap']);
      const cLap = findCol(hdr.colMap, ['link laporan']);
      const cSuk = findCol(hdr.colMap, ['link suket']);
      const cCat = findCol(hdr.colMap, ['catatan']);
      const cLama = findCol(hdr.colMap, ['nama di data', 'nama data lama']);

      const recs: Record<string, string>[] = [];
      for (let r = hdr.rowIdx + 1; r <= range.e.r; r++) {
        const nama = cKlien >= 0 ? getSheetCellText(wsPek, XLSX, r, cKlien) : '';
        const tgl = cTgl >= 0 ? getSheetCellDate(wsPek, XLSX, r, cTgl) : '';
        const alat = cAlat >= 0 ? getSheetCellText(wsPek, XLSX, r, cAlat) : '';
        if (!nama && !tgl && !alat) continue;
        recs.push({
          baris_excel: String(r + 1),
          tgl_pemeriksaan: tgl,
          nama_klien: nama,
          id_klien: cId >= 0 ? getSheetCellText(wsPek, XLSX, r, cId) : '',
          lokasi: cLok >= 0 ? getSheetCellText(wsPek, XLSX, r, cLok) : '',
          jenis_alat: alat,
          no_bap: cBapNo >= 0 ? getSheetCellText(wsPek, XLSX, r, cBapNo) : '',
          link_penawaran: cPen >= 0 ? getSheetCellText(wsPek, XLSX, r, cPen, true) : '',
          link_invoice: cInv >= 0 ? getSheetCellText(wsPek, XLSX, r, cInv, true) : '',
          link_faktur_pajak: cFak >= 0 ? getSheetCellText(wsPek, XLSX, r, cFak, true) : '',
          link_kwitansi: cKwi >= 0 ? getSheetCellText(wsPek, XLSX, r, cKwi, true) : '',
          link_bap: cBap >= 0 ? getSheetCellText(wsPek, XLSX, r, cBap, true) : '',
          link_laporan: cLap >= 0 ? getSheetCellText(wsPek, XLSX, r, cLap, true) : '',
          link_suket: cSuk >= 0 ? getSheetCellText(wsPek, XLSX, r, cSuk, true) : '',
          catatan: cCat >= 0 ? getSheetCellText(wsPek, XLSX, r, cCat) : '',
          nama_data_lama: cLama >= 0 ? getSheetCellText(wsPek, XLSX, r, cLama) : '',
        });
      }
      if (recs.length > 0) {
        files.pekerjaanCsv = rowsToCsv(Object.keys(recs[0]), recs);
        summary.pekerjaan = recs.length;
      }
    }
  }

  // 4. Sheet Master
  const wsMaster = findSheet(['master']);
  if (wsMaster) {
    const hdr = findHeaderRow(wsMaster, XLSX, ['tahap', 'kanal']);
    if (hdr) {
      const range = XLSX.utils.decode_range(wsMaster['!ref']);
      const colMapping: Array<{ cat: FollowUpMasterCategory; col: number }> = [
        { cat: 'tahap', col: findCol(hdr.colMap, ['tahap']) },
        { cat: 'kanal', col: findCol(hdr.colMap, ['kanal']) },
        { cat: 'jenis_klien', col: findCol(hdr.colMap, ['jenis klien']) },
        { cat: 'pic_internal', col: findCol(hdr.colMap, ['pic internal']) },
        { cat: 'bulan', col: findCol(hdr.colMap, ['bulan']) },
        { cat: 'jenis_alat', col: findCol(hdr.colMap, ['jenis alat']) },
      ];
      const recs: Record<string, string>[] = [];
      for (const m of colMapping) {
        if (m.col < 0) continue;
        for (let r = hdr.rowIdx + 1; r <= range.e.r; r++) {
          const val = getSheetCellText(wsMaster, XLSX, r, m.col);
          if (val) recs.push({ kategori: m.cat, nilai: val });
        }
      }
      if (recs.length > 0) {
        files.masterPilihanCsv = rowsToCsv(['kategori', 'nilai'], recs);
        summary.master = recs.length;
      }
    }
  }

  return { files, summary };
}

function normalizeMatchText(s?: string | null): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Kunci perbandingan perusahaan yang toleran terhadap variasi penulisan jadwal lama vs sheet:
 * - Menghapus awalan/akhiran badan usaha & label cabang umum (PT, CV, UD, Tbk, Kc, Cabang)
 * - Menghapus tanda baca & merapatkan huruf ganda (mis. "Soeta" <-> "Soetta")
 */
export function buildFuzzyCompanyKey(s?: string | null): string {
  return (s || '')
    .toLowerCase()
    .replace(/\b(pt|cv|ud|tbk|persero|kc|kcp|cabang|cab)\b\.?/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/(.)\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLegacyScheduleClientCode(kode?: string | null): boolean {
  if (!kode || !kode.trim()) return true;
  const m = kode.trim().toUpperCase().match(/^K-(\d+)$/);
  if (!m) return true;
  return Number(m[1]) >= 227;
}

function findFuzzyLegacyClientMatch(
  nama: string,
  aliases: string[],
  existingClients: FollowUpClient[],
  claimedIds: Set<string>
): FollowUpClient | undefined {
  const targetKeys = [buildFuzzyCompanyKey(nama), ...aliases.map(buildFuzzyCompanyKey)].filter(
    (k) => k.length >= 4
  );
  if (targetKeys.length === 0) return undefined;

  // Hanya gabungkan dengan klien lama bawaan Jadwal (kode kosong / >= K-0227) agar K-0001..K-0226 tidak pernah saling menimpa
  for (const c of existingClients) {
    if (claimedIds.has(c.id)) continue;
    if (!isLegacyScheduleClientCode(c.kode_klien)) continue;
    const cKey = buildFuzzyCompanyKey(c.client_name);
    if (!cKey || cKey.length < 4) continue;

    // 1. Cocok identik setelah normalisasi badan usaha, tanda baca & huruf ganda (mis. "Adira - Soeta" <-> "Adira Soetta", "Angkasa Pura Kc. Bandara" <-> "PT Angkasa Pura (Bandara)")
    if (targetKeys.includes(cKey)) {
      return c;
    }

    // 2. Kecocokan token simetris sangat ketat (>= 90%) agar cabang berbeda (mis. Maybank Palembang vs Bandung) TIDAK pernah salah gabung
    const cTokens = new Set(cKey.split(' ').filter((t) => t.length >= 2));
    if (cTokens.size < 2) continue;
    for (const tk of targetKeys) {
      const tTokens = new Set(tk.split(' ').filter((t) => t.length >= 2));
      if (tTokens.size < 2) continue;
      let inter = 0;
      for (const w of tTokens) {
        if (cTokens.has(w)) inter++;
      }
      const union = cTokens.size + tTokens.size - inter;
      if (union > 0 && inter / union >= 0.88) {
        return c;
      }
    }
  }
  return undefined;
}

function isPtXxxTestRow(name?: string | null): boolean {
  const n = normalizeMatchText(name).replace(/\./g, '');
  return n === 'pt xxx' || n === 'xxx';
}

export async function runFollowUpCsvImport(
  files: CsvImportFilesInput,
  actorName: string,
  onProgress?: (label: string) => void
): Promise<CsvImportResultReport> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }

  const report: CsvImportResultReport = {
    clientsUpserted: 0,
    clientsMatchedExisting: 0,
    fuInserted: 0,
    fuSkippedTest: 0,
    fuEmptyTahapCount: 0,
    fuFlaggedReview: 0,
    jobsInserted: 0,
    jobsSkippedHeader: 0,
    jobsFlaggedReview: 0,
    masterOptionsAdded: 0,
  };

  // 1. Impor Master Pilihan (opsional, idempotent)
  if (files.masterPilihanCsv) {
    onProgress?.('Menyinkronkan master pilihan dropdown...');
    const rows = parseUtf8Csv(files.masterPilihanCsv);
    const validCats = new Set<FollowUpMasterCategory>([
      'tahap',
      'kanal',
      'jenis_klien',
      'pic_internal',
      'jenis_alat',
      'bulan',
    ]);
    const seen = new Set<string>();
    const toUpsert: Array<{ kategori: string; nilai: string; urutan: number; aktif: boolean; created_by: string }> = [];
    rows.forEach((r, idx) => {
      const kat = (r.kategori || '').trim().toLowerCase() as FollowUpMasterCategory;
      const val = (r.nilai || '').trim();
      if (!validCats.has(kat) || !val) return;
      const key = `${kat}::${val.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      toUpsert.push({ kategori: kat, nilai: val, urutan: idx + 1, aktif: true, created_by: actorName });
    });

    if (toUpsert.length > 0) {
      const { error } = await supabase
        .from('fu_master_pilihan')
        .upsert(toUpsert, { onConflict: 'kategori,nilai', ignoreDuplicates: true });
      if (error) throw new Error(`Gagal impor master_pilihan: ${error.message}`);
      report.masterOptionsAdded = toUpsert.length;
    }
  }

  // 2. Muat semua klien existing di `public.clients` untuk menyambungkan Single Master tanpa duplikasi
  onProgress?.('Membaca master klien yang sudah ada...');
  const { data: existingClientsRaw, error: fetchClientsErr } = await supabase
    .from('clients')
    .select('*')
    .limit(5000);
  if (fetchClientsErr) throw new Error(`Gagal membaca tabel clients: ${fetchClientsErr.message}`);

  const existingClients = (existingClientsRaw || []) as FollowUpClient[];
  const byKode = new Map<string, FollowUpClient>();
  const byNormName = new Map<string, FollowUpClient>();
  for (const c of existingClients) {
    if (c.kode_klien) byKode.set(c.kode_klien.trim().toUpperCase(), c);
    if (c.client_name) byNormName.set(normalizeMatchText(c.client_name), c);
  }

  // 3. Impor `klien.csv` / tab Klien ke `public.clients` (batch paralel 8 agar selesai dalam beberapa detik)
  if (files.klienCsv) {
    const klienRows = parseUtf8Csv(files.klienCsv).filter(
      (r) => (r.nama || '').trim() && !isPtXxxTestRow(r.nama)
    );
    const nowIso = new Date().toISOString();
    const claimedClientIds = new Set<string>();
    let processed = 0;

    const processSingleClient = async (r: Record<string, string>) => {
      const nama = (r.nama || '').trim();
      const kode = (r.id_klien || '').trim().toUpperCase();

      const aliases = (r.nama_data_lama || '')
        .split(';')
        .map((a) => normalizeMatchText(a))
        .filter(Boolean);

      let matched = (kode ? byKode.get(kode) : undefined) || byNormName.get(normalizeMatchText(nama));
      if (!matched) {
        for (const al of aliases) {
          const hit = byNormName.get(al);
          if (hit) {
            matched = hit;
            break;
          }
        }
      }
      if (!matched) {
        matched = findFuzzyLegacyClientMatch(nama, aliases, existingClients, claimedClientIds);
      }
      if (matched) {
        claimedClientIds.add(matched.id);
      }

      const bulanNum = parseIndonesianMonthName(r.bulan_target);
      const barisNum = parseInt(r.baris_excel || '', 10);
      const csvRowPayload: Record<string, any> = {
        kode_klien: kode || null,
        client_name: nama,
        grup: r.grup || null,
        jenis_klien: r.jenis_klien || null,
        pic_name: r.pic || matched?.pic_name || '',
        pic_phone: r.no_hp || matched?.pic_phone || '',
        pic_2: r.pic_2 || null,
        no_hp_2: r.no_hp_2 || null,
        client_address: r.lokasi || matched?.client_address || null,
        bulan_target: bulanNum,
        tahun_input: 2026,
        catatan: r.catatan || null,
        nama_data_lama: r.nama_data_lama || null,
        link_penawaran: r.link_penawaran || null,
        tgl_periksa_manual: normalizeIsoDate(r.tgl_periksa_manual),
        baris_excel: Number.isFinite(barisNum) ? barisNum : null,
        updated_at: nowIso,
        updated_by: actorName,
      };

      if (matched) {
        // Jika matched via alias, pastikan tidak menabrak client_name lain yang sudah terdaftar
        const nameHolder = byNormName.get(normalizeMatchText(nama));
        if (nameHolder && nameHolder.id !== matched.id) {
          delete csvRowPayload.client_name;
        }
        const { data: updated, error } = await supabase!
          .from('clients')
          .update(csvRowPayload)
          .eq('id', matched.id)
          .select('*')
          .single();
        if (error) throw new Error(`Gagal memperbarui klien ${kode || nama}: ${error.message}`);
        const saved = updated as FollowUpClient;
        if (saved.kode_klien) byKode.set(saved.kode_klien.toUpperCase(), saved);
        byNormName.set(normalizeMatchText(saved.client_name), saved);
        report.clientsMatchedExisting++;
        report.clientsUpserted++;
      } else {
        const { data: inserted, error } = await supabase!
          .from('clients')
          .insert([{ ...csvRowPayload, created_by: actorName }])
          .select('*')
          .single();
        if (error) {
          // Fallback bila bentrok nama persis di DB (case-sensitive / paralel)
          if (error.code === '23505') {
            const { data: fallbackRow } = await supabase!
              .from('clients')
              .select('*')
              .ilike('client_name', nama)
              .maybeSingle();
            if (fallbackRow) {
              const { data: upd2, error: err2 } = await supabase!
                .from('clients')
                .update(csvRowPayload)
                .eq('id', fallbackRow.id)
                .select('*')
                .single();
              if (err2) throw new Error(`Gagal memperbarui klien ${kode || nama}: ${err2.message}`);
              const saved = upd2 as FollowUpClient;
              if (saved.kode_klien) byKode.set(saved.kode_klien.toUpperCase(), saved);
              byNormName.set(normalizeMatchText(saved.client_name), saved);
              report.clientsMatchedExisting++;
              report.clientsUpserted++;
              return;
            }
          }
          throw new Error(`Gagal menambah klien ${kode || nama}: ${error.message}`);
        }
        const saved = inserted as FollowUpClient;
        if (saved.kode_klien) byKode.set(saved.kode_klien.toUpperCase(), saved);
        byNormName.set(normalizeMatchText(saved.client_name), saved);
        report.clientsUpserted++;
      }
    };

    const CONCURRENCY = 8;
    for (let i = 0; i < klienRows.length; i += CONCURRENCY) {
      const slice = klienRows.slice(i, i + CONCURRENCY);
      await Promise.all(slice.map(processSingleClient));
      processed += slice.length;
      onProgress?.(`Menyinkronkan master klien (${processed}/${klienRows.length})...`);
    }
  }

  const perluDicekBatch: Array<{
    sumber: 'follow_up' | 'pekerjaan';
    baris_excel: number | null;
    alasan: string[];
    raw_payload: Record<string, string>;
    status_review: 'pending';
    import_key: string;
  }> = [];

  // 4. Impor `follow_up.csv`
  if (files.followUpCsv) {
    onProgress?.('Mengimpor riwayat follow up (follow_up.csv)...');
    const fuRows = parseUtf8Csv(files.followUpCsv);
    const validFuBatch: any[] = [];

    fuRows.forEach((r, idx) => {
      const nama = (r.nama_klien || '').trim();
      if (isPtXxxTestRow(nama)) {
        report.fuSkippedTest++;
        return;
      }

      const barisNum = parseInt(r.baris_excel || '', 10);
      const safeBaris = Number.isFinite(barisNum) ? barisNum : idx + 2;
      const kode = (r.id_klien || '').trim().toUpperCase();
      const matchedClient =
        (kode.startsWith('K-') ? byKode.get(kode) : undefined) ||
        (nama ? byNormName.get(normalizeMatchText(nama)) : undefined);
      const tglFu = normalizeIsoDate(r.tanggal_fu);
      const tahap = (r.tahap || '').trim();

      const alasan: string[] = [];
      if (!nama) alasan.push('FU tanpa nama klien');
      else if (!matchedClient) alasan.push('Klien tidak terdaftar');
      if (!tglFu) alasan.push('FU tanpa tanggal valid');

      // Baris tanpa klien/tanggal masuk Perlu Dicek (tidak dibuang diam-diam!)
      if (alasan.length > 0) {
        if (!tahap) alasan.push('Tahap kosong');
        perluDicekBatch.push({
          sumber: 'follow_up',
          baris_excel: safeBaris,
          alasan,
          raw_payload: r,
          status_review: 'pending',
          import_key: `review_fu_row_${safeBaris}`,
        });
        report.fuFlaggedReview++;
        return;
      }

      // Baris klien valid + tanggal valid tetapi tahap kosong: tetap masuk timeline (tidak menimpa status klien) + ikut dicatat di Perlu Dicek bila ingin dilengkapi
      if (!tahap) {
        report.fuEmptyTahapCount++;
        perluDicekBatch.push({
          sumber: 'follow_up',
          baris_excel: safeBaris,
          alasan: ['Tahap kosong (sudah masuk timeline tanpa menimpa status klien)'],
          raw_payload: r,
          status_review: 'pending',
          import_key: `review_fu_tahap_row_${safeBaris}`,
        });
      }

      validFuBatch.push({
        client_id: matchedClient!.id,
        kode_klien: matchedClient!.kode_klien || kode || null,
        tanggal_fu: tglFu,
        pic_internal: (r.pic_internal || '').trim() || null,
        kanal: (r.kanal || '').trim() || null,
        isi: (r.isi || '').trim(),
        tahap: tahap || null,
        fu_berikutnya: normalizeIsoDate(r.fu_berikutnya),
        catatan: (r.catatan || '').trim() || null,
        tracking_cashback: (r.tracking_cashback || '').trim() || null,
        link_dokumen: (r.link_dokumen || '').trim() || null,
        baris_excel: safeBaris,
        import_key: `csv_fu_row_${safeBaris}`,
        created_by: actorName,
        updated_by: actorName,
      });
    });

    for (let i = 0; i < validFuBatch.length; i += 150) {
      const chunk = validFuBatch.slice(i, i + 150);
      const { error } = await supabase
        .from('fu_logs')
        .upsert(chunk, { onConflict: 'import_key' });
      if (error) throw new Error(`Gagal impor follow_up batch ${i + 1}: ${error.message}`);
    }
    report.fuInserted = validFuBatch.length;
  }

  // 5. Impor `pekerjaan.csv`
  if (files.pekerjaanCsv) {
    onProgress?.('Mengimpor riwayat pekerjaan & link dokumen (pekerjaan.csv)...');
    const jobRows = parseUtf8Csv(files.pekerjaanCsv);
    const validJobsBatch: any[] = [];

    jobRows.forEach((r, idx) => {
      if ((r.tgl_pemeriksaan || '').trim().toLowerCase() === 'tgl pemeriksaan') {
        report.jobsSkippedHeader++;
        return;
      }
      const nama = (r.nama_klien || '').trim();
      if (isPtXxxTestRow(nama)) return;

      const barisNum = parseInt(r.baris_excel || '', 10);
      const safeBaris = Number.isFinite(barisNum) ? barisNum : idx + 2;
      const kode = (r.id_klien || '').trim().toUpperCase();
      const matchedClient =
        (kode.startsWith('K-') ? byKode.get(kode) : undefined) ||
        (nama ? byNormName.get(normalizeMatchText(nama)) : undefined);
      const tglPeriksa = normalizeIsoDate(r.tgl_pemeriksaan);

      const alasan: string[] = [];
      if (!nama) alasan.push('Pekerjaan tanpa nama klien');
      else if (!matchedClient) alasan.push('Klien tidak terdaftar');
      if (!tglPeriksa) alasan.push('Pekerjaan tanpa tanggal pemeriksaan');

      if (alasan.length > 0) {
        perluDicekBatch.push({
          sumber: 'pekerjaan',
          baris_excel: safeBaris,
          alasan,
          raw_payload: r,
          status_review: 'pending',
          import_key: `review_pek_row_${safeBaris}`,
        });
        report.jobsFlaggedReview++;
        return;
      }

      validJobsBatch.push({
        client_id: matchedClient!.id,
        kode_klien: matchedClient!.kode_klien || kode || null,
        tgl_pemeriksaan: tglPeriksa,
        lokasi: (r.lokasi || '').trim() || null,
        jenis_alat: (r.jenis_alat || '').trim() || null,
        no_bap: (r.no_bap || '').trim() || null,
        link_penawaran: (r.link_penawaran || '').trim() || null,
        link_invoice: (r.link_invoice || '').trim() || null,
        link_faktur_pajak: (r.link_faktur_pajak || '').trim() || null,
        link_kwitansi: (r.link_kwitansi || '').trim() || null,
        link_bap: (r.link_bap || '').trim() || null,
        link_laporan: (r.link_laporan || '').trim() || null,
        link_suket: (r.link_suket || '').trim() || null,
        catatan: (r.catatan || '').trim() || null,
        nama_data_lama: (r.nama_data_lama || '').trim() || null,
        baris_excel: safeBaris,
        import_key: `csv_pek_row_${safeBaris}`,
        created_by: actorName,
        updated_by: actorName,
      });
    });

    for (let i = 0; i < validJobsBatch.length; i += 150) {
      const chunk = validJobsBatch.slice(i, i + 150);
      const { error } = await supabase
        .from('fu_pekerjaan')
        .upsert(chunk, { onConflict: 'import_key' });
      if (error) throw new Error(`Gagal impor pekerjaan batch ${i + 1}: ${error.message}`);
    }
    report.jobsInserted = validJobsBatch.length;
  }

  // 6. Simpan seluruh antrean Perlu Dicek (idempotent)
  if (perluDicekBatch.length > 0) {
    onProgress?.(`Menyimpan ${perluDicekBatch.length} baris ke daftar Perlu Dicek...`);
    for (let i = 0; i < perluDicekBatch.length; i += 100) {
      const chunk = perluDicekBatch.slice(i, i + 100);
      await supabase
        .from('fu_perlu_dicek')
        .upsert(chunk, { onConflict: 'import_key', ignoreDuplicates: true });
    }
  }

  // 7. Verifikasi otomatis terhadap `cek_hasil_status.csv` per 2027-01-01 (jika dilampirkan)
  if (files.cekHasilStatusCsv) {
    onProgress?.('Mencocokkan hasil hitungan dengan cek_hasil_status.csv per 1 Jan 2027...');
    const [allClRes, allFuRes, allJobRes] = await Promise.all([
      supabase.from('clients').select('*').limit(5000),
      supabase.from('fu_logs').select('*').is('deleted_at', null).limit(5000),
      supabase.from('fu_pekerjaan').select('*').limit(5000),
    ]);

    const clientsNow = (allClRes.data || []) as FollowUpClient[];
    const logsNow = (allFuRes.data || []) as FollowUpLog[];
    const jobsNow = (allJobRes.data || []) as FollowUpJob[];

    const computedWithRollover = computeAllClientRows(
      clientsNow,
      logsNow,
      jobsNow,
      '2027-01-01',
      DEFAULT_FOLLOWUP_SETTINGS,
      { enableYearRollover: true }
    );
    const computedNoRollover = computeAllClientRows(
      clientsNow,
      logsNow,
      jobsNow,
      '2027-01-01',
      DEFAULT_FOLLOWUP_SETTINGS,
      { enableYearRollover: false }
    );

    const byKodeRoll = new Map(computedWithRollover.map((r) => [r.client.kode_klien.toUpperCase(), r]));
    const byKodeNoRoll = new Map(computedNoRollover.map((r) => [r.client.kode_klien.toUpperCase(), r]));

    const expectedRows = parseUtf8Csv(files.cekHasilStatusCsv);
    const diffByReason: Record<CsvVerificationMismatch['reasonCategory'], number> = {
      excel_row_cutoff: 0,
      blank_tahap_preserved: 0,
      year_rollover: 0,
      other: 0,
    };
    const sampleDiffs: CsvVerificationMismatch[] = [];
    let exactMatchCount = 0;

    for (const exp of expectedRows) {
      const kode = (exp.id_klien || '').trim().toUpperCase();
      const got = byKodeRoll.get(kode);
      const gotNoRoll = byKodeNoRoll.get(kode);
      if (!got || !gotNoRoll) continue;

      const checks: Array<{ field: string; appVal: string; noRollVal: string; expVal: string }> = [
        { field: 'status_saat_ini', appVal: got.statusSaatIni, noRollVal: gotNoRoll.statusSaatIni, expVal: exp.status_saat_ini || '' },
        { field: 'fu_terakhir', appVal: got.fuTerakhir || '', noRollVal: gotNoRoll.fuTerakhir || '', expVal: exp.fu_terakhir || '' },
        { field: 'jumlah_fu', appVal: String(got.jumlahFu), noRollVal: String(gotNoRoll.jumlahFu), expVal: exp.jumlah_fu || '0' },
        { field: 'batas_fu', appVal: got.batasFu || '', noRollVal: gotNoRoll.batasFu || '', expVal: exp.batas_fu || '' },
        { field: 'status_reachout', appVal: got.statusReachout, noRollVal: gotNoRoll.statusReachout, expVal: exp.status_reachout || '' },
        { field: 'jatuh_tempo', appVal: got.jatuhTempo || '', noRollVal: gotNoRoll.jatuhTempo || '', expVal: exp.jatuh_tempo || '' },
      ];

      const mismatch = checks.find((c) => c.appVal !== c.expVal);
      if (!mismatch) {
        exactMatchCount++;
        continue;
      }

      const hasRowAbove1500 = got.logs.some((l) => (l.baris_excel || 0) >= 1500);
      const hasBlankLatestTahap = got.logs.length > 0 && !(got.logs[0].tahap || '').trim();
      const isRolloverDiff = mismatch.noRollVal === mismatch.expVal && mismatch.appVal !== mismatch.noRollVal;

      let reasonCategory: CsvVerificationMismatch['reasonCategory'] = 'other';
      let explanation = 'Perbedaan sumber data atau tanggal.';
      if (isRolloverDiff) {
        reasonCategory = 'year_rollover';
        explanation = 'Aturan ganti tahun 2027 memajukan jatuh tempo (+12 bln) karena siklus 2026 sudah di-FU.';
      } else if (hasRowAbove1500) {
        reasonCategory = 'excel_row_cutoff';
        explanation = 'Di follow_up.csv ada baris baru (baris_excel >= 1516) yang sebelumnya terpotong batas rentang rumus Excel.';
      } else if (hasBlankLatestTahap) {
        reasonCategory = 'blank_tahap_preserved';
        explanation = 'Baris FU terakhir memiliki tahap kosong; aplikasi menjaga tahap terisi sebelumnya (bukan menimpa).';
      }

      diffByReason[reasonCategory]++;
      if (sampleDiffs.length < 25) {
        sampleDiffs.push({
          kodeKlien: kode,
          nama: got.client.client_name,
          field: mismatch.field,
          appValue: mismatch.appVal || '(kosong)',
          excelValue: mismatch.expVal || '(kosong)',
          reasonCategory,
          explanation,
        });
      }
    }

    report.verification = {
      checkedCount: expectedRows.length,
      exactMatchCount,
      diffCount: expectedRows.length - exactMatchCount,
      diffByReason,
      sampleDiffs,
    };
  }

  return report;
}
