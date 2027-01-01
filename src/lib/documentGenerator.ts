/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * documentGenerator.ts
 * Utility untuk generate Surat Tugas & SPPD.
 * - Format .DOCX: Dirender langsung di client menggunakan docxtemplater & pizzip.
 * - Format .PDF: Menghasilkan PDF 1:1 identik dengan Microsoft Word dengan cara
 *   mengirimkan Blob .DOCX yang sudah jadi ke Server-side Document Conversion API
 *   (ConvertAPI / Gotenberg / LibreOffice API), bukan rendering HTML browser.
 */

import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { Schedule, Manpower } from '../types';
import { toWibDate } from './dateUtils';
import {
  saveBlobToPreferredTarget,
  type FsDirectoryHandle,
  type FsFileHandle,
  type SaveBlobOutcome,
} from './localSaveDir';

// ── BAGIAN 1: OFFICIAL PERSONNEL DATABASE ─────────────────────────────────────

export interface OfficialPersonnel {
  nama_lengkap: string; // Resmi, tanpa gelar akademik
  nik: string;          // 11 digit resmi
  title: string;        // Jabatan resmi Bahasa Inggris
  aliases: string[];    // Panggilan, variasi nama
}

export const OFFICIAL_PERSONNEL_DB: OfficialPersonnel[] = [
  {
    nama_lengkap: 'Habsi Gufira Pradana',
    nik: '20250701001',
    title: 'Director',
    aliases: ['habsi', 'habsi gufira', 'habsi gufira pradana']
  },
  {
    nama_lengkap: 'Rama Regawa Sri Anggayana',
    nik: '20220203001',
    title: 'Chief Safety Inspector',
    aliases: ['rama', 'rama regawa', 'rama regawa sri anggayana']
  },
  {
    nama_lengkap: 'Imam Taufiq Rakhman Hidayat',
    nik: '20220503003',
    title: 'Safety Technical Inspector',
    aliases: ['imam', 'imam taufiq', 'imam taufiq rakhman hidayat']
  },
  {
    nama_lengkap: 'Fauzan Akmaluddin',
    nik: '20240903002',
    title: 'Safety Technical Inspector',
    aliases: ['fauzan', 'fauzan akmaluddin']
  },
  {
    nama_lengkap: 'Fakhziar Wildan Hidayat',
    nik: '20250103001',
    title: 'Safety Technical Inspector',
    aliases: ['fakhziar', 'fakhziar wildan', 'wildan', 'fakhziar wildan hidayat']
  },
  {
    nama_lengkap: 'Demas Cahyadi Ningrat',
    nik: '20261003001',
    title: 'Inspector Assistant',
    aliases: ['demas', 'demas cahyadi', 'demas cahyadi ningrat']
  },
  {
    nama_lengkap: 'Arya Rizki Pratama',
    nik: '20240904002',
    title: 'Technical Support Officer',
    aliases: ['arya', 'arya rizki', 'arya rizki pratama']
  },
  {
    nama_lengkap: 'Muhammad Fazar Maulana',
    nik: '20220905001',
    title: 'Technical Administration Officer',
    aliases: ['fazar', 'fajar', 'muhammad fazar maulana', 'muhammad fajar maulana', 'm fazar maulana']
  },
  {
    nama_lengkap: 'Aulia Zahra Dikrika',
    nik: '20260904005',
    title: 'Finance Administration Officer',
    aliases: ['aulia', 'zahra', 'aulia zahra', 'aulia zahra dikrika']
  },
  {
    nama_lengkap: 'Marsya Aulia Rohmah',
    nik: '20261004006',
    title: 'HR & General Affairs Officer',
    aliases: ['marsya', 'marsya aulia', 'marsya aulia rohmah']
  },
  {
    nama_lengkap: 'Rio Adrianto',
    nik: '20250404001',
    title: 'Office Support Staff',
    aliases: ['rio', 'rio adrianto']
  },
  {
    nama_lengkap: 'Reyhan Afril Julianto',
    nik: '20261104007',
    title: 'Office Support Staff',
    aliases: ['reyhan', 'reyhan afril', 'reyhan afril julianto']
  },
  {
    nama_lengkap: 'Zulfan Rafly Baihaqi',
    nik: '20251105001',
    title: 'IT & Digital Specialist',
    aliases: ['zulfan', 'zulfan rafly', 'zulfan rafly baihaqi']
  }
];

// ── KONSTANTA & HELPERS PENANGGALAN ──────────────────────────────────────────

const BULAN_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const ROMAWI = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

const TERBILANG_1_30: Record<number, string> = {
  1: 'Satu', 2: 'Dua', 3: 'Tiga', 4: 'Empat', 5: 'Lima',
  6: 'Enam', 7: 'Tujuh', 8: 'Delapan', 9: 'Sembilan', 10: 'Sepuluh',
  11: 'Sebelas', 12: 'Dua Belas', 13: 'Tiga Belas', 14: 'Empat Belas',
  15: 'Lima Belas', 16: 'Enam Belas', 17: 'Tujuh Belas', 18: 'Delapan Belas',
  19: 'Sembilan Belas', 20: 'Dua Puluh', 21: 'Dua Puluh Satu',
  22: 'Dua Puluh Dua', 23: 'Dua Puluh Tiga', 24: 'Dua Puluh Empat',
  25: 'Dua Puluh Lima', 26: 'Dua Puluh Enam', 27: 'Dua Puluh Tujuh',
  28: 'Dua Puluh Delapan', 29: 'Dua Puluh Sembilan', 30: 'Tiga Puluh'
};

/**
 * Bersihkan string nama dari gelar akademik (prefix & suffix: Ir., Dr., S.T., S.AP., S.H., M.K3, dsb).
 */
export function stripAcademicTitle(rawName: string): string {
  if (!rawName) return '';
  return rawName
    .replace(/^(Ir\.|Dr\.|Drs\.|Dra\.|Prof\.|H\.|Hj\.)\s+/gi, '')
    .replace(/,\s*(S\.T\.?|S\.AP\.?|S\.Pd\.?|M\.T\.?|A\.Md(?:\.T)?\.?|S\.Kom\.?|S\.E\.?|S\.Si\.?|S\.H\.?|S\.K\.M\.?|M\.K3\.?|Ir\.?|M\.M\.?|M\.Si\.?)/gi, '')
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Mencocokkan input nama/panggilan dengan database resmi secara aman (word-boundary)
 * agar nama mitra eksternal seperti "Mario" tidak salah cocok dengan alias "rio".
 */
export function matchOfficialPersonnel(inputName: string): OfficialPersonnel | null {
  if (!inputName) return null;
  const cleaned = stripAcademicTitle(inputName).toLowerCase().trim();
  if (!cleaned) return null;

  // 1. Exact match on full official name
  for (const person of OFFICIAL_PERSONNEL_DB) {
    if (person.nama_lengkap.toLowerCase() === cleaned) return person;
  }

  // 2. Exact match on aliases
  for (const person of OFFICIAL_PERSONNEL_DB) {
    if (person.aliases.some(a => a.toLowerCase() === cleaned)) return person;
  }

  // 3. Word-boundary match for multi-word aliases or exact full official name inside string
  for (const person of OFFICIAL_PERSONNEL_DB) {
    const pClean = person.nama_lengkap.toLowerCase();
    if (new RegExp(`\\b${escapeRegExp(pClean)}\\b`, 'i').test(cleaned)) return person;
    for (const a of person.aliases) {
      const aliasLower = a.toLowerCase().trim();
      // Only allow multi-word alias match via word boundary to prevent "Fajar Setiawan" -> "Muhammad Fazar Maulana"
      if (aliasLower.includes(' ') && new RegExp(`\\b${escapeRegExp(aliasLower)}\\b`, 'i').test(cleaned)) {
        return person;
      }
    }
  }

  return null;
}

export interface ResolvedPersonnel {
  NO: number;
  NAMA: string;
  NIK: string;
  JABATAN: string;
  isLead?: boolean;
}

/**
 * Resolves single manpower / person input to official personnel representation.
 */
function resolvePerson(
  rawName: string,
  rawNik?: string,
  rawJabatan?: string,
  isInternal = true
): { nama: string; nik: string; jabatan: string } {
  const matched = matchOfficialPersonnel(rawName);
  if (matched) {
    return {
      nama: matched.nama_lengkap,
      nik: matched.nik,
      jabatan: matched.title
    };
  }

  // If not matched:
  const cleanedName = stripAcademicTitle(rawName) || '-';
  if (!isInternal) {
    return {
      nama: cleanedName,
      nik: '-',
      jabatan: 'Tenaga Ahli Mitra (External Specialist)'
    };
  }

  return {
    nama: cleanedName,
    nik: rawNik && rawNik !== '-' ? rawNik : '-',
    jabatan: rawJabatan || 'Technical Support Officer'
  };
}

/**
 * Resolves schedule personnels with strict ordering:
 * 1. No. 1 is ALWAYS Lead Expert (Ahli SKP)
 * 2. No. 2, 3, etc. are support team without duplicating the lead expert
 */
export function resolveSchedulePersonnels(
  schedule: Schedule,
  manpowerList: Manpower[] = []
): ResolvedPersonnel[] {
  const result: ResolvedPersonnel[] = [];
  const processedKeys = new Set<string>();

  // ── Step 1: Lead Expert (No. 1) ───────────────────────────────────────────
  let leadPerson: Manpower | undefined;
  if (schedule.lead_expert_id) {
    leadPerson = manpowerList.find(m => m.id === schedule.lead_expert_id);
  }

  if (leadPerson) {
    const isInternal = leadPerson.kategori_tim ? leadPerson.kategori_tim === 'Internal' : leadPerson.status === 'internal';
    const resolved = resolvePerson(
      leadPerson.nama_lengkap || leadPerson.name,
      leadPerson.nik,
      leadPerson.jabatan_resmi || leadPerson.role,
      isInternal
    );
    result.push({
      NO: 1,
      NAMA: resolved.nama,
      NIK: resolved.nik,
      JABATAN: resolved.jabatan,
      isLead: true
    });
    processedKeys.add(leadPerson.id);
    processedKeys.add(resolved.nama.toLowerCase());
    if (resolved.nik !== '-') processedKeys.add(resolved.nik);
  }

  // ── Step 2: Support Team (No. 2, 3, dst) ──────────────────────────────────
  if (schedule.support_team_details && schedule.support_team_details.length > 0) {
    for (const member of schedule.support_team_details) {
      if (member.id && processedKeys.has(member.id)) continue;
      const rawName = member.nama_lengkap || member.name;
      if (processedKeys.has(rawName.toLowerCase())) continue;

      const isInternal = member.kategori_tim
        ? member.kategori_tim === 'Internal'
        : !(member.id?.startsWith('vendor:') || /eksternal|vendor/i.test(member.role || ''));
      const resolved = resolvePerson(rawName, member.nik, member.jabatan_resmi || member.role, isInternal);
      if (processedKeys.has(resolved.nama.toLowerCase())) continue;
      if (resolved.nik !== '-' && processedKeys.has(resolved.nik)) continue;

      result.push({
        NO: result.length + 1,
        NAMA: resolved.nama,
        NIK: resolved.nik,
        JABATAN: resolved.jabatan,
        isLead: false
      });
      if (member.id) processedKeys.add(member.id);
      processedKeys.add(resolved.nama.toLowerCase());
      if (resolved.nik !== '-') processedKeys.add(resolved.nik);
    }
  } else if (schedule.support_ids && schedule.support_ids.length > 0) {
    for (const sid of schedule.support_ids) {
      if (processedKeys.has(sid)) continue;
      if (sid.startsWith('vendor:')) {
        const vendorName = sid.replace('vendor:', '').trim();
        if (!vendorName || processedKeys.has(vendorName.toLowerCase())) continue;
        result.push({
          NO: result.length + 1,
          NAMA: vendorName,
          NIK: '-',
          JABATAN: 'Tenaga Ahli Mitra (External Specialist)',
          isLead: false
        });
        processedKeys.add(sid);
        processedKeys.add(vendorName.toLowerCase());
        continue;
      }
      const mp = manpowerList.find(m => m.id === sid);
      if (!mp) continue;

      const rawName = mp.nama_lengkap || mp.name;
      if (processedKeys.has(rawName.toLowerCase())) continue;

      const isInternal = mp.kategori_tim ? mp.kategori_tim === 'Internal' : mp.status === 'internal';
      const resolved = resolvePerson(rawName, mp.nik, mp.jabatan_resmi || mp.role, isInternal);
      if (processedKeys.has(resolved.nama.toLowerCase())) continue;
      if (resolved.nik !== '-' && processedKeys.has(resolved.nik)) continue;

      result.push({
        NO: result.length + 1,
        NAMA: resolved.nama,
        NIK: resolved.nik,
        JABATAN: resolved.jabatan,
        isLead: false
      });
      processedKeys.add(sid);
      processedKeys.add(resolved.nama.toLowerCase());
      if (resolved.nik !== '-') processedKeys.add(resolved.nik);
    }
  }

  // Fallback jika tidak ada lead dan tidak ada support
  if (result.length === 0) {
    result.push({
      NO: 1,
      NAMA: 'Petugas Inspeksi Lapangan',
      NIK: '-',
      JABATAN: 'Safety Technical Inspector',
      isLead: true
    });
  }

  // Pastikan nomor urut selalu 1, 2, 3...
  return result.map((item, idx) => ({ ...item, NO: idx + 1 }));
}

/**
 * Format tanggal dari string YYYY-MM-DD ke format Indonesia murni (tanpa jam).
 * Contoh: "2026-11-12" -> "12 November 2026"
 */
export function formatTanggalIndonesia(dateStr: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length < 3) return dateStr;
  const day = parseInt(parts[2], 10);
  const month = parseInt(parts[1], 10);
  const year = parseInt(parts[0], 10);
  return `${day} ${BULAN_ID[month - 1] ?? ''} ${year}`;
}

/**
 * Mengembalikan nama hari Bahasa Indonesia dari string YYYY-MM-DD.
 * Contoh: "2026-11-27" -> "Jumat"
 */
export function formatHariIndonesia(dateStr?: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length < 3) return '-';
  const dt = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
  if (isNaN(dt.getTime())) return '-';
  const hariNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  return hariNames[dt.getDay()] ?? '-';
}

/**
 * Format jam pelaksanaan Surat Tugas (Pukul ... WIB).
 */
export function formatWaktuPukul(schedule: Schedule): string {
  const start = (schedule.start_time || '09:00').trim();
  const end = (schedule.end_time || '').trim();
  if (schedule.is_until_finished || !end) {
    return `Pukul ${start} WIB - Selesai`;
  }
  return `Pukul ${start} - ${end} WIB`;
}

/**
 * Konversi angka hari ke terbilang Bahasa Indonesia (mendukung 1-999).
 */
export function terbilangHari(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return 'Satu';
  const num = Math.floor(n);
  if (TERBILANG_1_30[num]) return TERBILANG_1_30[num];
  const satuan = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const convert = (x: number): string => {
    if (x < 12) return satuan[x];
    if (x < 20) return `${satuan[x - 10]} Belas`;
    if (x < 100) return `${satuan[Math.floor(x / 10)]} Puluh${x % 10 ? ' ' + satuan[x % 10] : ''}`;
    if (x < 200) return `Seratus${x - 100 ? ' ' + convert(x - 100) : ''}`;
    if (x < 1000) return `${satuan[Math.floor(x / 100)]} Ratus${x % 100 ? ' ' + convert(x % 100) : ''}`;
    return String(x);
  };
  return convert(num);
}

/**
 * Hitung selisih hari antara dua YYYY-MM-DD (inklusif, minimal 1, aman dari NaN & UTC shift).
 */
export function hitungLamaHari(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 1;
  const sp = startDate.split('-').map(Number);
  const ep = endDate.split('-').map(Number);
  if (sp.length < 3 || ep.length < 3) return 1;
  const start = new Date(sp[0], sp[1] - 1, sp[2]);
  const end = new Date(ep[0], ep[1] - 1, ep[2]);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return 1;
  const diffMs = end.getTime() - start.getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;
  return Number.isFinite(diffDays) ? Math.max(1, diffDays) : 1;
}

/**
 * Ekstrak nama kota/kabupaten yang valid dari alamat atau nama kawasan industri.
 * Menghindari pencocokan nama jalan (cth: "Jl. Raya Bandung-Garut, Sumedang" -> "Sumedang").
 */
export function extractKotaTujuan(address: string): string {
  if (!address) return 'Bandung';

  // 1. Cek kawasan industri populer Indonesia
  const industrialMap: Array<[RegExp, string]> = [
    [/\b(mm\s?2100|jababeka|ejip|deltamas|lippo\s?cikarang|hyundai\s?cikarang|cikarang)\b/i, 'Bekasi'],
    [/\b(kiic|suryacipta|kim\s?karawang|bukit\s?indah)\b/i, 'Karawang'],
    [/\b(cikande|modern\s?cikande)\b/i, 'Serang'],
    [/\b(rancaekek|majalaya|padalarang|batujajar|cicalengka|soreang|dayeuhkolot)\b/i, 'Bandung'],
    [/\b(pulogadung|sunter|cakung|marunda|tanjung\s?priok)\b/i, 'Jakarta'],
  ];

  // 2. Daftar kota/kabupaten dikenal
  const knownCities = [
    'Jakarta', 'Bandung', 'Bekasi', 'Karawang', 'Bogor', 'Depok', 'Tangerang',
    'Cilegon', 'Serang', 'Semarang', 'Surabaya', 'Cirebon', 'Purwakarta', 'Subang',
    'Sukabumi', 'Cianjur', 'Tasikmalaya', 'Garut', 'Cimahi', 'Sumedang', 'Majalengka',
    'Indramayu', 'Kuningan', 'Batam', 'Medan', 'Palembang', 'Balikpapan', 'Samarinda',
    'Makassar', 'Cikarang', 'Yogyakarta', 'Solo', 'Malang', 'Sidoarjo', 'Gresik'
  ];

  // Evaluasi per segmen dari belakang (belakang ke depan lebih akurat dibanding nama jalan di awal)
  const segments = address
    .split(',')
    .map(seg => seg.replace(/\b\d{5}\b/g, '').trim())
    .filter(seg => seg && !/^(jawa barat|jawa tengah|jawa timur|banten|dki jakarta|indonesia|jabar|jateng|jatim)$/i.test(seg));

  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    if (/^(jl\.?|jalan)\b/i.test(seg)) continue;
    for (const [pattern, mappedCity] of industrialMap) {
      if (pattern.test(seg)) return mappedCity;
    }
    for (const city of knownCities) {
      if (new RegExp(`\\b${city}\\b`, 'i').test(seg)) return city;
    }
  }

  // Fallback: cek kawasan industri di seluruh string alamat
  for (const [pattern, mappedCity] of industrialMap) {
    if (pattern.test(address)) return mappedCity;
  }

  // Fallback: ambil segmen non-provinsi terakhir yang valid
  if (segments.length > 1) {
    const candidate = segments[segments.length - 1].replace(/^(kab\.?|kabupaten|kota)\s+/i, '').trim();
    if (candidate && !/^(pt|cv|tbk|jl\.?|jalan)\b/i.test(candidate) && candidate.length <= 30) {
      return candidate;
    }
  }

  for (const city of knownCities) {
    if (new RegExp(`\\b${city}\\b`, 'i').test(address)) return city;
  }

  return 'Bandung';
}

// ── BAGIAN PENOMORAN SURAT & FILENAME HELPER ──────────────────────────────────

/**
 * Format nomor surat standar: 003/ARP/ST/XI/2026 atau 003/ARP/SPPD/XI/2026
 * Parsing YYYY-MM-DD langsung tanpa UTC Date shift.
 */
export function formatNomorSurat(nomorUrut: number, jenis: 'ST' | 'SPPD', dateStr?: string): string {
  const safeWib = dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr) ? dateStr.slice(0, 10) : toWibDate(new Date());
  const parts = safeWib.split('-').map(Number);
  const year = parts[0] || new Date().getFullYear();
  const month = Math.min(12, Math.max(1, parts[1] || (new Date().getMonth() + 1)));
  const padded = String(Math.max(1, nomorUrut || 1)).padStart(3, '0');
  return `${padded}/ARP/${jenis}/${ROMAWI[month] || 'I'}/${year}`;
}

/**
 * Format nama file hasil download:
 * - Menggunakan nomor surat murni (tanpa kode surat, e.g. "003")
 * - TANPA menggunakan tanda baca underscore (_), melainkan spasi
 * Contoh: "Surat Tugas 003 PT Indofood CBP Sukses Makmur Tbk 2026-11-12.docx"
 */
export function buildDocFileName(
  nomorUrut: number,
  clientName: string,
  startDate: string,
  extension: 'docx' | 'pdf'
): string {
  const paddedNomor = String(Math.max(1, nomorUrut || 1)).padStart(3, '0');
  // Hapus tanda baca underscore, slash, backslash, simbol dilarang di filesystem
  const cleanClient = (clientName || 'Klien')
    .replace(/[_/\\?%*:|"<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Klien';
  const cleanDate = (startDate || '')
    .replace(/[_/\\?%*:|"<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const stem = ['Surat Tugas', paddedNomor, cleanClient, cleanDate].filter(Boolean).join(' ');
  return `${stem}.${extension}`;
}

/**
 * Ambil nomor urut yang sudah tersimpan untuk schedule tertentu,
 * atau ambil counter terakhir + 1 jika belum pernah disimpan.
 */
export function getStoredNomorUrut(scheduleId: string, scheduleDate?: string): number {
  const year = scheduleDate && /^\d{4}/.test(scheduleDate)
    ? parseInt(scheduleDate.slice(0, 4), 10)
    : parseInt(toWibDate(new Date()).slice(0, 4), 10);
  try {
    const scheduleKey = `st_nomor_${scheduleId}`;
    const savedForSchedule = localStorage.getItem(scheduleKey);
    if (savedForSchedule) {
      const parsed = parseInt(savedForSchedule, 10);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }

    const globalCounterKey = `st_last_counter_${year}`;
    const lastGlobal = parseInt(localStorage.getItem(globalCounterKey) || '0', 10);
    return lastGlobal + 1;
  } catch {
    return 1;
  }
}

/**
 * Simpan nomor urut untuk schedule tertentu dan update counter global jika lebih besar.
 */
export function saveStoredNomorUrut(scheduleId: string, nomorUrut: number, scheduleDate?: string): void {
  const year = scheduleDate && /^\d{4}/.test(scheduleDate)
    ? parseInt(scheduleDate.slice(0, 4), 10)
    : parseInt(toWibDate(new Date()).slice(0, 4), 10);
  try {
    localStorage.setItem(`st_nomor_${scheduleId}`, String(nomorUrut));

    const globalCounterKey = `st_last_counter_${year}`;
    const lastGlobal = parseInt(localStorage.getItem(globalCounterKey) || '0', 10);
    if (nomorUrut > lastGlobal) {
      localStorage.setItem(globalCounterKey, String(nomorUrut));
    }
  } catch {}
}

// ── BAGIAN 2: AUTO-PATCH XML TEMPLATE WORD ───────────────────────────────────

export interface SignatureImageOption {
  /** Data URL PNG/JPEG hasil gambar pad tanda tangan atau upload foto/stempel */
  dataUrl: string;
  /** Rasio lebar/tinggi gambar agar proporsi tidak pernah gepeng */
  aspectRatio?: number;
  /** Tinggi target dalam milimeter (default 21mm, aman tidak menggeser halaman 1 ke halaman 2) */
  heightMm?: number;
}

export interface GenerateDocOptions {
  nomorUrut?: number;
  customNomorSurat?: string;
  jenisAgenda?: string;
  detailUnit?: string;
  picName?: string;
  picPhone?: string;
  clientAddress?: string;
  kotaTujuan?: string;
  includeSppd?: boolean;
  /** Opsional: sisipkan tanda tangan digital / stempel / gambar tepat di blok TTD Direktur */
  signatureImage?: SignatureImageOption | null;
  /** Opsional: tulis file langsung ke folder lokal pilihan pengguna (File System Access API) */
  targetDirectoryHandle?: FsDirectoryHandle | null;
  /** Opsional: tulis file langsung ke file handle hasil Save As dialog */
  targetFileHandle?: FsFileHandle | null;
}

/**
 * Mengubah dataUrl PNG/JPEG menjadi Uint8Array + ekstensi file untuk disematkan ke word/media/ di dalam .docx.
 */
function decodeImageDataUrl(dataUrl: string): { bytes: Uint8Array; ext: 'png' | 'jpeg'; mime: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i.exec((dataUrl || '').trim());
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const ext: 'png' | 'jpeg' = rawMime === 'image/png' ? 'png' : 'jpeg';
  const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes.length > 32 ? { bytes, ext, mime } : null;
}

/**
 * Menyematkan gambar tanda tangan / stempel tepat di baris sel TTD (antara PT AKSARA RIKSA PERDANA
 * dan HABSI GUFIRA PRADANA / DIRECTOR) pada Halaman 1 (Surat Tugas) dan Halaman 2 (SPPD bila aktif).
 * Menggunakan DrawingML inline resmi ECMA-376 sehingga tampil 1:1 di Microsoft Word & PDF Gotenberg!
 */
function injectSignatureImageIntoDocx(zip: PizZip, sig: SignatureImageOption): void {
  const decoded = decodeImageDataUrl(sig.dataUrl);
  if (!decoded) return;

  const docFile = zip.file('word/document.xml');
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const ctFile = zip.file('[Content_Types].xml');
  if (!docFile || !relsFile || !ctFile) return;

  const mediaFileName = `surat_tugas_ttd.${decoded.ext}`;
  const relId = 'rIdSuratTugasSig1';

  // 1. Simpan binary gambar ke word/media/
  zip.file(`word/media/${mediaFileName}`, decoded.bytes, { binary: true });

  // 2. Pastikan Content_Types mendukung ekstensi png/jpeg
  let ctXml = ctFile.asText();
  const extRe = new RegExp(`Extension="${decoded.ext}"`, 'i');
  if (!extRe.test(ctXml)) {
    ctXml = ctXml.replace(
      '</Types>',
      `<Default ContentType="${decoded.mime}" Extension="${decoded.ext}"/></Types>`
    );
    zip.file('[Content_Types].xml', ctXml);
  }

  // 3. Daftarkan relasi gambar di word/_rels/document.xml.rels
  let relsXml = relsFile.asText();
  if (!relsXml.includes(`Id="${relId}"`)) {
    relsXml = relsXml.replace(
      '</Relationships>',
      `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mediaFileName}"/></Relationships>`
    );
    zip.file('word/_rels/document.xml.rels', relsXml);
  }

  // 4. Hitung dimensi EMU (1 mm = 36000 EMU) agar pas di lebar kolom TTD (54mm) & tidak mendorong halaman 1!
  const targetH = Math.max(10, Math.min(30, sig.heightMm ?? 18));
  const ar = Math.max(0.25, Math.min(6, sig.aspectRatio || 2.1));
  let hMm = targetH;
  let wMm = hMm * ar;
  const maxWMm = 54;
  if (wMm > maxWMm) {
    wMm = maxWMm;
    hMm = wMm / ar;
  }
  const cx = Math.round(wMm * 36000);
  const cy = Math.round(hMm * 36000);

  const buildInlineDrawingRun = (docPrId: number) =>
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="TandaTangan_${docPrId}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${mediaFileName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

  let xml = docFile.asText();

  // Helper: rapatkan margin sel di atas (bottom) atau di bawah (top) sel TTD
  // Template asli memiliki <w:tcMar> 283.46 dxa (~5mm) di baris atas & bawah untuk TTD basah -> buat rapat 20 dxa (~0.35mm)!
  const tightenAdjacentCellMargin = (paraId: string, side: 'top' | 'bottom', valDxa = 20): void => {
    const marker = `w14:paraId="${paraId}"`;
    const pMarkerIdx = xml.indexOf(marker);
    if (pMarkerIdx === -1) return;
    const tcStart = xml.lastIndexOf('<w:tc>', pMarkerIdx);
    const tcEnd = xml.indexOf('</w:tc>', pMarkerIdx);
    if (tcStart === -1 || tcEnd === -1) return;

    const cellXml = xml.slice(tcStart, tcEnd + 7);
    const sideRe = new RegExp(`<w:${side}\\s+w:w="[^"]*"\\s+w:type="dxa"\\/>`);
    if (!sideRe.test(cellXml)) return;

    const updatedCell = cellXml.replace(sideRe, `<w:${side} w:w="${valDxa}" w:type="dxa"/>`);
    xml = xml.slice(0, tcStart) + updatedCell + xml.slice(tcEnd + 7);
  };

  // Helper: ganti sel TTD kosong berdasarkan paraId (Page 1 = "00000034", Page 2 = "0000005B")
  const patchSigCellByParaId = (paraId: string, docPrId: number): boolean => {
    const marker = `w14:paraId="${paraId}"`;
    const pMarkerIdx = xml.indexOf(marker);
    if (pMarkerIdx === -1) return false;
    const tcStart = xml.lastIndexOf('<w:tc>', pMarkerIdx);
    const tcEnd = xml.indexOf('</w:tc>', pMarkerIdx);
    if (tcStart === -1 || tcEnd === -1) return false;

    const newCell =
      `<w:tc><w:tcPr>` +
      `<w:tcBorders><w:top w:color="000000" w:space="0" w:sz="0" w:val="nil"/><w:left w:color="000000" w:space="0" w:sz="0" w:val="nil"/><w:bottom w:color="000000" w:space="0" w:sz="0" w:val="nil"/><w:right w:color="000000" w:space="0" w:sz="0" w:val="nil"/></w:tcBorders>` +
      `<w:tcMar><w:top w:w="0" w:type="dxa"/><w:left w:w="40" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="40" w:type="dxa"/></w:tcMar>` +
      `<w:vAlign w:val="center"/></w:tcPr>` +
      `<w:p w14:paraId="${paraId}"><w:pPr><w:widowControl w:val="0"/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/></w:pPr>` +
      `${buildInlineDrawingRun(docPrId)}</w:p></w:tc>`;

    xml = xml.slice(0, tcStart) + newCell + xml.slice(tcEnd + 7);
    return true;
  };

  // Page 1 (Surat Tugas): rapatkan sel atas (00000033) & sel bawah (00000035), lalu sisipkan TTD (00000034)
  if (patchSigCellByParaId('00000034', 901)) {
    tightenAdjacentCellMargin('00000033', 'bottom', 20);
    tightenAdjacentCellMargin('00000035', 'top', 20);
  }
  // Page 2 (SPPD bila aktif): rapatkan sel atas (0000005A) & sel bawah (0000005C), lalu sisipkan TTD (0000005B)
  if (patchSigCellByParaId('0000005B', 902)) {
    tightenAdjacentCellMargin('0000005A', 'bottom', 20);
    tightenAdjacentCellMargin('0000005C', 'top', 20);
  }
  zip.file('word/document.xml', xml);
}

/**
 * Auto-patch XML template Word:
 * 1. Ubah kemunculan kedua {{NOMOR_SURAT_AUTO}} menjadi {{NOMOR_SURAT_SPPD}}
 * 2. Patch 1. {{NAMA_PERSONEL_2}} 2. {{NAMA_PERSONEL_3}} menjadi {{DAFTAR_PENGIKUT}}
 * 3. Typo & Format Tanda Tangan:
 *    - Di form awal: "Habsi Gufira Pradana" (Kapital pada huruf awal saja, tanpa gelar S.AP.)
 *    - Di bagian TTD: "HABSI GUFIRA PRADANA" (Kapital semua) & "DIRECTOR" (Kapital semua)
 * 4. Hapus duplikasi kalimat "Mengesahkan, Perwakilan Perusahaan / Instansi Tujuan" pada Lembar Visum
 * 5. Potong Halaman 2 jika includeSppd === false (Presisi XML tanpa merusak penutup tag)
 * 6. Normalisasi {{VAR}} -> {VAR}
 */
export function patchTemplateXml(zip: PizZip, options: { includeSppd?: boolean; isSingleDay?: boolean } = {}): void {
  const xmlFile = zip.file('word/document.xml');
  if (!xmlFile) return;

  let xml = xmlFile.asText();

  // 1. Nomor SPPD Terpisah Kode pada kemunculan kedua
  const firstIndex = xml.indexOf('{{NOMOR_SURAT_AUTO}}');
  if (firstIndex !== -1) {
    const secondIndex = xml.indexOf('{{NOMOR_SURAT_AUTO}}', firstIndex + 20);
    if (secondIndex !== -1) {
      xml = xml.slice(0, secondIndex) + '{{NOMOR_SURAT_SPPD}}' + xml.slice(secondIndex + 20);
    }
  }

  // 2. Patch Pengikut SPPD menjadi variabel loop {{PENGIKUT_LIST}} dengan Jabatan Italic
  // PENTING: Seluruh tag docxtemplater ({{#PENGIKUT_LIST}}, {{/PENGIKUT_LIST}}, {{^PENGIKUT_LIST}})
  // WAJIB berada di dalam elemen <w:t> agar valid OOXML & dieksekusi oleh docxtemplater!
  const pengikutLoopXml =
    '<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">{{#PENGIKUT_LIST}}{{NO}}. {{NAMA}} (</w:t></w:r>' +
    '<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman"/><w:i w:val="1"/><w:iCs w:val="1"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">{{JABATAN}}</w:t></w:r>' +
    '<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">)</w:t><w:br/><w:t xml:space="preserve">{{/PENGIKUT_LIST}}{{^PENGIKUT_LIST}}-{{/PENGIKUT_LIST}}</w:t></w:r>';
  xml = xml.replace(/<w:r [^>]*><w:rPr>[^<]*<w:rFonts [^>]*\/>[^<]*<w:sz [^>]*\/>[^<]*<w:szCs [^>]*\/>[^<]*<w:rtl [^>]*\/><\/w:rPr><w:t xml:space="preserve">1\.\s*\{\{NAMA_PERSONEL_2\}\}\s*2\.\s*\{\{NAMA_PERSONEL_3\}\}\s*<\/w:t><\/w:r>/, pengikutLoopXml);
  xml = xml.replace(/1\.\s*\{\{NAMA_PERSONEL_2\}\}\s*2\.\s*\{\{NAMA_PERSONEL_3\}\}\s*/g, '{{DAFTAR_PENGIKUT}}');
  xml = xml.replace(/1\.\s*\{NAMA_PERSONEL_2\}\s*2\.\s*\{NAMA_PERSONEL_3\}\s*/g, '{DAFTAR_PENGIKUT}');

  // 2b. Patch Waktu Pelaksanaan Surat Tugas (kemunculan pertama pada Tabel Surat Tugas)
  // agar menampilkan informasi lengkap: Hari, Tanggal, dan Pukul (WIB)
  xml = xml.replace(
    /\{\{TANGGAL_MULAI\}\}\s*s\.?d\.?\s*\{\{TANGGAL_SELESAI\}\}/i,
    '{{WAKTU_PELAKSANAAN_ST}}'
  );
  if (options.isSingleDay) {
    xml = xml.replace(/\{\{TANGGAL_MULAI\}\}\s*s\.?d\.?\s*\{\{TANGGAL_SELESAI\}\}/gi, '{{TANGGAL_MULAI}}');
    xml = xml.replace(/\{TANGGAL_MULAI\}\s*s\.?d\.?\s*\{TANGGAL_SELESAI\}/gi, '{TANGGAL_MULAI}');
  }

  // 2c. Patch Jabatan Personel di Tabel Surat Tugas agar selalu Italic (Bahasa Inggris)
  xml = xml.replace(
    /<w:rPr><w:sz w:val="20"\/><w:szCs w:val="20"\/><w:rtl w:val="0"\/><\/w:rPr><w:t xml:space="preserve">\{\{JABATAN\}\}\s*<\/w:t>/g,
    '<w:rPr><w:i w:val="1"/><w:iCs w:val="1"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">{{JABATAN}} </w:t>'
  );

  // 2d. Patch Jabatan Ketua di SPPD agar Italic
  xml = xml.replace(
    '<w:t xml:space="preserve">{{NAMA_KETUA}} ({{JABATAN_KETUA}})</w:t>',
    '<w:t xml:space="preserve">{{NAMA_KETUA}} (</w:t></w:r><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman"/><w:i w:val="1"/><w:iCs w:val="1"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">{{JABATAN_KETUA}}</w:t></w:r><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">)</w:t>'
  );

  // 2e. Patch Jabatan Director di Form Header menjadi Italic
  xml = xml.replace(
    '<w:tab/><w:tab/><w:t xml:space="preserve">: Director </w:t>',
    '<w:tab/><w:tab/><w:t xml:space="preserve">: </w:t></w:r><w:r><w:rPr><w:i w:val="1"/><w:iCs w:val="1"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">Director</w:t>'
  );

  // 3. Nama Pak Habsi (dengan gelar resmi S.AP. di awal maupun di blok tanda tangan):
  // - Di form awal & SPPD: "Habsi Gufira Pradana, S.AP." (Title case + gelar S.AP.)
  // - Di tanda tangan (Hal. 1 & Hal. 2): "HABSI GUFIRA PRADANA, S.AP." (All caps) & "DIRECTOR" (All caps Italic)
  xml = xml.replace(
    /<w:t xml:space="preserve">HABSI GUFIRA PRADANA(?:,\s*S\.AP\.)?<\/w:t><w:br w:type="textWrapping"\/><w:t xml:space="preserve">DIREKTUR<\/w:t>/g,
    '<w:t xml:space="preserve">HABSI GUFIRA PRADANA, S.AP.</w:t><w:br/></w:r><w:r><w:rPr><w:b w:val="1"/><w:bCs w:val="1"/><w:i w:val="1"/><w:iCs w:val="1"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr><w:t xml:space="preserve">DIRECTOR</w:t>'
  );
  xml = xml.replace(/HABSI GUFIRA PRADANADIREKTUR/g, 'HABSI GUFIRA PRADANA, S.AP.<w:br/></w:r><w:r><w:rPr><w:b w:val="1"/><w:bCs w:val="1"/><w:i w:val="1"/><w:iCs w:val="1"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr><w:t>DIRECTOR</w:t>');
  xml = xml.replace(/HABSI GUFIRA PRADANA,\s*S\.AP\.<w:br\/>Director/gi, 'HABSI GUFIRA PRADANA, S.AP.<w:br/></w:r><w:r><w:rPr><w:b w:val="1"/><w:bCs w:val="1"/><w:i w:val="1"/><w:iCs w:val="1"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr><w:t>DIRECTOR</w:t>');
  xml = xml.replace(/Habsi Gufira Pradana,\s*S\.AP\.\s*\(Director\)/gi, 'Habsi Gufira Pradana, S.AP. (DIRECTOR)');
  xml = xml.replace(/Habsi Gufira Pradana\s*\(Director\)/gi, 'Habsi Gufira Pradana, S.AP. (DIRECTOR)');

  // 3b. Pastikan tabel blok TTD (Hal. 1 & Hal. 2) cukup lebar agar "HABSI GUFIRA PRADANA, S.AP."
  // selalu muat 1 baris utuh (tidak pernah turun baris) & padding vertikal ringkas agar Hal. 1 tidak pernah meluber ke Hal. 2!
  const normalizeSignatureTable = (
    anchorParaId: string,
    oldWidth: number,
    newWidth: number,
    oldInd: string,
    newInd: string,
    compactFloating = false
  ) => {
    const pIdx = xml.indexOf(`w14:paraId="${anchorParaId}"`);
    if (pIdx === -1) return;
    const tblStart = xml.lastIndexOf('<w:tbl>', pIdx);
    const tblEnd = xml.indexOf('</w:tbl>', pIdx);
    if (tblStart === -1 || tblEnd === -1) return;

    let tblXml = xml.slice(tblStart, tblEnd + 8);
    tblXml = tblXml
      .replace(new RegExp(`w:w="${oldWidth}(?:\\.0)?"`, 'g'), `w:w="${newWidth}"`)
      .replace(`w:tblInd w:w="${oldInd}"`, `w:tblInd w:w="${newInd}"`)
      .replace(/<w:left w:w="[^"]*" w:type="dxa"\/>/g, '<w:left w:w="40" w:type="dxa"/>')
      .replace(/<w:right w:w="[^"]*" w:type="dxa"\/>/g, '<w:right w:w="40" w:type="dxa"/>');

    if (compactFloating) {
      // Kurangi jarak vertikal floating table & padding vertikal berlebih (283.46 dxa = 5mm per sisi)
      // agar blok TTD selalu tetap di Halaman 1 dan tidak terdorong ke Halaman 2
      tblXml = tblXml
        .replace('w:topFromText="180"', 'w:topFromText="40"')
        .replace('w:bottomFromText="180"', 'w:bottomFromText="0"');

      // Row 1 (00000032/00000033): top 40 dxa (hemat jarak atas), bottom 120 dxa
      tblXml = tblXml.replace(
        /(<w:tcMar>)<w:top w:w="[^"]*" w:type="dxa"\/><w:left w:w="40" w:type="dxa"\/><w:bottom w:w="[^"]*" w:type="dxa"\/><w:right w:w="40" w:type="dxa"\/>(<\/w:tcMar>(?:(?!<\/w:tc>)[\s\S])*?w14:paraId="00000032")/,
        '$1<w:top w:w="40" w:type="dxa"/><w:left w:w="40" w:type="dxa"/><w:bottom w:w="120" w:type="dxa"/><w:right w:w="40" w:type="dxa"/>$2'
      );
      // Row 2 (00000034, ruang TTD basah + stempel ~2.2cm): top 380 dxa, bottom 380 dxa (otomatis jadi 0 dxa bila TTD digital dipasang)
      tblXml = tblXml.replace(
        /(<w:tcMar>)<w:top w:w="[^"]*" w:type="dxa"\/><w:left w:w="40" w:type="dxa"\/><w:bottom w:w="[^"]*" w:type="dxa"\/><w:right w:w="40" w:type="dxa"\/>(<\/w:tcMar>(?:(?!<\/w:tc>)[\s\S])*?w14:paraId="00000034")/,
        '$1<w:top w:w="380" w:type="dxa"/><w:left w:w="40" w:type="dxa"/><w:bottom w:w="380" w:type="dxa"/><w:right w:w="40" w:type="dxa"/>$2'
      );
      // Row 3 (00000035): top 100 dxa, bottom 0 dxa (hemat jarak bawah agar tidak meluber ke Hal. 2)
      tblXml = tblXml.replace(
        /(<w:tcMar>)<w:top w:w="[^"]*" w:type="dxa"\/><w:left w:w="40" w:type="dxa"\/><w:bottom w:w="[^"]*" w:type="dxa"\/><w:right w:w="40" w:type="dxa"\/>(<\/w:tcMar>(?:(?!<\/w:tc>)[\s\S])*?w14:paraId="00000035")/,
        '$1<w:top w:w="100" w:type="dxa"/><w:left w:w="40" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="40" w:type="dxa"/>$2'
      );
    }

    xml = xml.slice(0, tblStart) + tblXml + xml.slice(tblEnd + 8);
  };

  normalizeSignatureTable('00000034', 3525, 4200, '7185.0', '6510.0', true);
  normalizeSignatureTable('0000005B', 3645, 4200, '6030.0', '5475.0', false);

  // 4. Hapus duplikasi kalimat "Mengesahkan, Perwakilan Perusahaan / Instansi Tujuan" pada Lembar Visum
  const visumDuplicateRegex = /<w:p[^>]*w14:paraId="00000064"[\s\S]*?<w:p[^>]*w14:paraId="00000067"[\s\S]*?<\/w:p>/;
  if (visumDuplicateRegex.test(xml)) {
    xml = xml.replace(visumDuplicateRegex, '');
  } else {
    xml = xml.replace(
      /<w:p[^>]*>(?:(?!<\/w:p>)[\s\S])*?Mengesahkan,[\s\S]*?<\/w:p>\s*<w:p[^>]*>(?:(?!<\/w:p>)[\s\S])*?Perwakilan Perusahaan \/ Instansi Tujuan[\s\S]*?<\/w:p>/,
      ''
    );
  }

  // 5. Opsi Hanya Halaman 1: Jika includeSppd === false, hapus blok XML halaman 2
  // Sisipkan <w:p/> sebelum <w:sectPr> agar memenuhi validasi WordprocessingML
  if (options.includeSppd === false) {
    const pb = xml.indexOf('<w:br w:type="page"/>');
    if (pb !== -1) {
      const pStart = xml.lastIndexOf('<w:p ', pb);
      const sectPrStart = xml.lastIndexOf('<w:sectPr');
      if (pStart !== -1 && sectPrStart !== -1) {
        xml = xml.slice(0, pStart) + '<w:p/>' + xml.slice(sectPrStart);
      }
    }
  }

  // 6. Kerapihan Tabel Personel: Berikan margin/padding sel yang seimbang dan cegah teks berdempetan ke garis
  const startP = xml.indexOf('PERSONNELS');
  if (startP !== -1) {
    const tblStart = xml.lastIndexOf('<w:tbl>', startP);
    const tblEnd = xml.indexOf('</w:tbl>', startP) + 8;
    if (tblStart !== -1 && tblEnd > tblStart) {
      let tblXml = xml.slice(tblStart, tblEnd);

      // Pastikan gridCol 420 diubah menjadi 600 (30pt, kecil dan pas agar 'No' tidak wrap vertikal)
      // dan 4425 diubah menjadi 4245 (menjaga total lebar tabel tetap 9930 dxa)
      tblXml = tblXml.replace(/<w:gridCol w:w="420"\/>/g, '<w:gridCol w:w="600"/>');
      tblXml = tblXml.replace(/<w:gridCol w:w="4425"\/>/g, '<w:gridCol w:w="4245"/>');

      // Ganti padding 0.0 menjadi padding seimbang:
      // Untuk kolom No (Col 0): top/bottom/left/right 60 dxa (3pt)
      tblXml = tblXml.replace(
        /(<w:tc><w:tcPr>[\s\S]*?<w:tcMar>)<w:top w:w="0\.0" w:type="dxa"\/><w:left w:w="0\.0" w:type="dxa"\/><w:bottom w:w="0\.0" w:type="dxa"\/><w:right w:w="0\.0" w:type="dxa"\/>(<\/w:tcMar>[\s\S]*?<w:t xml:space="preserve">No<\/w:t>)/,
        '$1<w:top w:w="60" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/>$2'
      );
      tblXml = tblXml.replace(
        /(<w:tc><w:tcPr>[\s\S]*?<w:tcMar>)<w:top w:w="0\.0" w:type="dxa"\/><w:left w:w="0\.0" w:type="dxa"\/><w:bottom w:w="0\.0" w:type="dxa"\/><w:right w:w="0\.0" w:type="dxa"\/>(<\/w:tcMar>[\s\S]*?\{+#[A-Z]+\}+)/,
        '$1<w:top w:w="60" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/>$2'
      );

      // Sisanya (Col 1-3) berikan top/bottom 60 dxa, left 120 dxa, right 100 dxa
      tblXml = tblXml.replace(
        /<w:tcMar><w:top w:w="0\.0" w:type="dxa"\/><w:left w:w="0\.0" w:type="dxa"\/><w:bottom w:w="0\.0" w:type="dxa"\/><w:right w:w="0\.0" w:type="dxa"\/><\/w:tcMar>/g,
        '<w:tcMar><w:top w:w="60" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar>'
      );

      // Header vertikal align center
      tblXml = tblXml.replace(/<w:vAlign w:val="bottom"\/>/g, '<w:vAlign w:val="center"/>');

      // Ratakan spasi paragraf di dalam baris agar vertikal centering sempurna
      tblXml = tblXml.replace(
        /<w:spacing w:after="100" w:before="0" w:line="276" w:lineRule="auto"\/>/g,
        '<w:spacing w:after="0" w:before="0" w:line="240" w:lineRule="auto"/>'
      );

      // Sisipkan default tblCellMar di w:tblPr sesuai schema ECMA-376 (setelah w:tblLayout, sebelum w:tblLook)
      if (!tblXml.includes('<w:tblCellMar>')) {
        tblXml = tblXml.replace(
          /(<w:tblLayout w:type="fixed"\/>)(<w:tblLook )/,
          '$1<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar>$2'
        );
      }

      xml = xml.slice(0, tblStart) + tblXml + xml.slice(tblEnd);
    }
  }

  // 7. Normalisasi SEMUA tag placeholder di dokumen agar selalu seragam tepat 2 kurung kurawal {{TAG}}
  // Menggunakan regex {+([#\/]?[A-Z0-9_]+)}+ sehingga berapa pun kurung awalnya (1, 2, atau 3) selalu dinormalisasi menjadi tepat 2 kurung
  xml = xml.replace(/\{+([#\/]?[A-Z0-9_]+)\}+/g, '{{$1}}');

  // 8. Paksa seluruh font di document.xml dan styles.xml menjadi Times New Roman
  xml = xml.replace(/w:(ascii|hAnsi|cs|eastAsia)="[^"]*"/g, 'w:$1="Times New Roman"');
  zip.file('word/document.xml', xml);

  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    let stylesXml = stylesFile.asText();
    stylesXml = stylesXml.replace(/w:(ascii|hAnsi|cs|eastAsia)="[^"]*"/g, 'w:$1="Times New Roman"');
    zip.file('word/styles.xml', stylesXml);
  }
}

// ── BUILD PAYLOAD HELPER ──────────────────────────────────────────────────────

function buildPayload(
  schedule: Schedule,
  manpowerList: Manpower[] = [],
  options: GenerateDocOptions = {}
) {
  const nomorUrut = options.nomorUrut ?? getStoredNomorUrut(schedule.id);
  const nomorSuratAuto = options.customNomorSurat ?? formatNomorSurat(nomorUrut, 'ST', schedule.start_date);
  const nomorSuratSppd = nomorSuratAuto.replace('/ST/', '/SPPD/');

  // Resolusi Personel dengan Lead Expert selalu No. 1
  const personnelsList = resolveSchedulePersonnels(schedule, manpowerList);

  const ketuaNama = personnelsList[0]?.NAMA || '-';
  const ketuaJabatan = personnelsList[0]?.JABATAN || '-';

  // Daftar Pengikut SPPD:
  let daftarPengikut = '-';
  const pengikutList = personnelsList.slice(1).map((p, idx) => ({
    NO: idx + 1,
    NAMA: p.NAMA,
    JABATAN: p.JABATAN
  }));

  if (personnelsList.length > 1) {
    daftarPengikut = pengikutList
      .map(p => `${p.NO}. ${p.NAMA} (${p.JABATAN})`)
      .join('\n');
  }

  // Format tanggal cetak: murni tanggal WIB (tidak mundur 1 hari jam 00:00-06:59 WIB)
  const tglMulaiFormatted = formatTanggalIndonesia(schedule.start_date);
  const tglSelesaiFormatted = formatTanggalIndonesia(schedule.end_date || schedule.start_date);
  const hariMulai = formatHariIndonesia(schedule.start_date);
  const hariSelesai = formatHariIndonesia(schedule.end_date || schedule.start_date);
  const pukulFormatted = formatWaktuPukul(schedule);
  const todayIso = toWibDate(new Date());
  const tglCetakFormatted = formatTanggalIndonesia(todayIso);

  // Lama Hari: cukup angka + terbilang, contoh "1 (Satu)"
  const lamaHari = hitungLamaHari(schedule.start_date, schedule.end_date);
  const lamaHariFormatted = `${lamaHari} (${terbilangHari(lamaHari)})`;
  const isSingleDay = !schedule.end_date || schedule.start_date === schedule.end_date || lamaHari <= 1;

  // Format Waktu Pelaksanaan lengkap untuk Surat Tugas (Hari, Tanggal + Pukul)
  const waktuPelaksanaanSt = isSingleDay
    ? `${hariMulai}, ${tglMulaiFormatted}\n${pukulFormatted}`
    : `${hariMulai}, ${tglMulaiFormatted} s.d. ${hariSelesai}, ${tglSelesaiFormatted}\n${pukulFormatted}`;

  const detailUnit = options.detailUnit ?? (
    schedule.agenda_type === 'Riksa Uji' && schedule.unit_descriptions && schedule.unit_descriptions.length > 0
      ? schedule.unit_descriptions.join(', ')
      : (schedule.unit_descriptions?.join(', ') || '-')
  );

  const picName = options.picName ?? (schedule.pic_name || '-');
  const picPhone = options.picPhone ?? (schedule.pic_phone || '-');
  const alamatKlien = options.clientAddress ?? (schedule.client_address || schedule.location || '-');
  const kotaTujuan = options.kotaTujuan ?? extractKotaTujuan(alamatKlien || schedule.client_name || '');

  const jenisAgenda = options.jenisAgenda?.trim() || (
    schedule.agenda_type === 'Lainnya'
      ? (schedule.manual_agenda?.trim() || 'Lainnya')
      : (schedule.agenda_type?.trim() || 'Riksa Uji')
  );

  return {
    payload: {
      NOMOR_SURAT_AUTO: nomorSuratAuto,
      NOMOR_SURAT_SPPD: nomorSuratSppd,
      PERSONNELS: personnelsList,
      JENIS_AGENDA: jenisAgenda,
      DETAIL_UNIT: detailUnit,
      NAMA_KLIEN: schedule.client_name || '-',
      PIC_LAPANGAN: picName,
      KONTAK_PIC: picPhone,
      ALAMAT_KLIEN: alamatKlien,
      TANGGAL_MULAI: tglMulaiFormatted,
      TANGGAL_SELESAI: tglSelesaiFormatted,
      WAKTU_PELAKSANAAN_ST: waktuPelaksanaanSt,
      TANGGAL_CETAK: tglCetakFormatted,
      NAMA_KETUA: ketuaNama,
      JABATAN_KETUA: ketuaJabatan,
      DAFTAR_PENGIKUT: daftarPengikut,
      PENGIKUT_LIST: pengikutList,
      LOKASI_KOTA_TUJUAN: kotaTujuan,
      LAMA_HARI: lamaHariFormatted,
      NAMA_PERSONEL_2: personnelsList[1]?.NAMA || '-',
      NAMA_PERSONEL_3: personnelsList[2]?.NAMA || '-',
    },
    nomorUrut,
    includeSppd: options.includeSppd === true,
    isSingleDay
  };
}

// ── CORE DOCX BLOB RENDERER ───────────────────────────────────────────────────

/**
 * Render file .docx di memory menggunakan template Word statis & docxtemplater.
 * Menghasilkan Blob Word murni yang siap diunduh atau dikirim ke API konversi.
 */
export async function renderSuratTugasDocxBlob(
  schedule: Schedule,
  manpowerList: Manpower[] = [],
  options: GenerateDocOptions = {}
): Promise<{
  blob: Blob;
  nomorUrut: number;
  fileNameBase: string;
}> {
  const templatePath = '/templates/template_surat_tugas.docx';
  let content: ArrayBuffer;
  try {
    const response = await fetch(templatePath);
    if (!response.ok) {
      throw new Error(`Template tidak ditemukan (HTTP ${response.status}). Path: ${templatePath}`);
    }
    content = await response.arrayBuffer();
  } catch (err) {
    throw new Error(`Gagal mengambil template Word: ${(err as Error).message}`);
  }

  const { payload, nomorUrut, includeSppd, isSingleDay } = buildPayload(schedule, manpowerList, options);

  let zip: PizZip;
  try {
    zip = new PizZip(content);
  } catch {
    throw new Error('File template Word rusak atau format .docx tidak valid.');
  }

  // Auto-patch XML (termasuk patch satu tanggal jika agenda 1 hari)
  patchTemplateXml(zip, { includeSppd, isSingleDay });

  // Sisipkan gambar tanda tangan digital / stempel bila dipilih pengguna
  if (options.signatureImage?.dataUrl) {
    injectSignatureImageIntoDocx(zip, options.signatureImage);
  }

  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
    delimiters: { start: '{{', end: '}}' },
  });

  try {
    doc.render(payload);
  } catch (renderError) {
    const e = renderError as { properties?: { errors?: Array<{ message?: string; name?: string }> }; message?: string };
    if (e?.properties?.errors?.length) {
      const details = e.properties.errors.map(err => `• ${err.name ?? 'Error'}: ${err.message ?? ''}`).join('\n');
      throw new Error(`Render template Word gagal:\n${details}`);
    }
    throw new Error(`Render template Word gagal: ${e?.message ?? 'Unknown error'}`);
  }

  const blob = doc.getZip().generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  });

  const fileNameBase = buildDocFileName(
    nomorUrut,
    schedule.client_name || 'Klien',
    schedule.start_date || '',
    'docx'
  ).replace(/\.docx$/i, '');

  return { blob, nomorUrut, fileNameBase };
}

/**
 * Alias untuk renderSuratTugasDocxBlob
 */
export const generateSuratTugasDocxBlob = renderSuratTugasDocxBlob;

// ── GENERATE DOCX DOWNLOAD ────────────────────────────────────────────────────

export async function generateSuratTugasDocx(
  schedule: Schedule,
  manpowerList: Manpower[] = [],
  options: GenerateDocOptions = {}
): Promise<SaveBlobOutcome> {
  const { blob, nomorUrut, fileNameBase } = await renderSuratTugasDocxBlob(schedule, manpowerList, options);
  saveStoredNomorUrut(schedule.id, nomorUrut, schedule.start_date);
  return await saveBlobToPreferredTarget(blob, `${fileNameBase}.docx`, {
    directoryHandle: options.targetDirectoryHandle,
    fileHandle: options.targetFileHandle,
  });
}

// ── BAGIAN 3: GENERATE PDF VIA SERVER-SIDE WORD CONVERSION API ────────────────

/**
 * Helper: Konversi Blob ke string Base64 murni
 */
async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function base64ToPdfBlob(base64: string): Blob {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'application/pdf' });
}

async function assertValidPdfBlob(blob: Blob, source: string): Promise<Blob> {
  if (!blob || blob.size < 100) {
    throw new Error(`${source} mengembalikan file PDF kosong/terlalu kecil.`);
  }
  const magic = await blob.slice(0, 5).text();
  if (magic !== '%PDF-') {
    throw new Error(`${source} tidak mengembalikan file PDF yang valid.`);
  }
  return blob;
}

function normalizeGotenbergEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.includes('/forms/libreoffice/convert') || trimmed.endsWith('/convert')) {
    return trimmed;
  }
  return `${trimmed}/forms/libreoffice/convert`;
}

async function readResponseErrorMessage(response: Response): Promise<string> {
  const rawText = await response.text().catch(() => '');
  if (!rawText) return response.statusText || `HTTP ${response.status}`;
  try {
    const errJson = JSON.parse(rawText);
    return errJson.error || errJson.Message || errJson.InvalidParameters || JSON.stringify(errJson);
  } catch {
    return rawText.slice(0, 400);
  }
}

/**
 * Konversi DOCX Blob ke PDF menggunakan backend proxy /api/convert-pdf
 * (Mendukung Gotenberg, iLoveAPI, CloudConvert, Google Apps Script, atau ConvertAPI secara aman di sisi server).
 */
async function convertDocxToPdfViaBackendProxy(
  docxBlob: Blob,
  fileName: string
): Promise<Blob> {
  const docxBase64 = await blobToBase64(docxBlob);
  const response = await fetch('/api/convert-pdf', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ docxBase64, fileName }),
  });

  if (!response.ok) {
    const errDetail = await readResponseErrorMessage(response);
    throw new Error(`Proxy Conversion Error (${response.status}): ${errDetail}`);
  }

  const result = await response.json();
  if (result.pdfBase64) {
    return assertValidPdfBlob(base64ToPdfBlob(result.pdfBase64), 'Backend proxy');
  }

  throw new Error('Backend proxy tidak mengembalikan data PDF yang valid.');
}

/**
 * Konversi DOCX Blob ke PDF menggunakan Custom / Self-hosted LibreOffice API (Gotenberg / Hugging Face Spaces):
 * Endpoint: VITE_DOCX_TO_PDF_API_URL (e.g. https://username-space.hf.space/forms/libreoffice/convert)
 */
async function convertDocxToPdfViaCustomService(
  docxBlob: Blob,
  fileName: string,
  apiUrl: string
): Promise<Blob> {
  const endpoint = normalizeGotenbergEndpoint(apiUrl);
  const formData = new FormData();
  formData.append('files', docxBlob, fileName);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new Error(`API Konversi Error (${response.status}): ${await response.text()}`);
  }

  return assertValidPdfBlob(await response.blob(), 'Gotenberg API');
}

/**
 * Konversi DOCX Blob ke PDF via Google Apps Script Web App (Drive API -> PDF).
 */
async function convertDocxToPdfViaGas(
  docxBlob: Blob,
  fileName: string,
  gasUrl: string
): Promise<Blob> {
  const docxBase64 = await blobToBase64(docxBlob);
  const response = await fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ docxBase64, fileName }),
    redirect: 'follow',
  });

  if (!response.ok) {
    throw new Error(`GAS Konversi Error (${response.status}): ${await response.text()}`);
  }

  const result = await response.json();
  if (result?.ok && result?.pdfBase64) {
    return assertValidPdfBlob(base64ToPdfBlob(result.pdfBase64), 'Google Apps Script');
  }

  throw new Error(`GAS Konversi gagal: ${result?.error || 'pdfBase64 tidak ditemukan'}`);
}

/**
 * Konversi DOCX Blob ke PDF menggunakan ConvertAPI REST API langsung (hanya jika secret valid tersedia):
 * Endpoint: https://v2.convertapi.com/convert/docx/to/pdf
 */
async function convertDocxToPdfViaConvertApi(
  docxBlob: Blob,
  fileName: string,
  secret: string
): Promise<Blob> {
  const formData = new FormData();
  formData.append('File', docxBlob, fileName);
  formData.append('StoreFile', 'false');

  const response = await fetch(`https://v2.convertapi.com/convert/docx/to/pdf?Secret=${encodeURIComponent(secret)}`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const errDetail = await readResponseErrorMessage(response);
    throw new Error(`ConvertAPI Error (${response.status}): ${errDetail}`);
  }

  const result = await response.json();
  if (result.Files && result.Files.length > 0) {
    const fileItem = result.Files[0];
    if (fileItem.FileData) {
      return assertValidPdfBlob(base64ToPdfBlob(fileItem.FileData), 'ConvertAPI');
    }
    if (fileItem.Url) {
      const fileRes = await fetch(fileItem.Url);
      if (!fileRes.ok) {
        throw new Error(`Gagal mengunduh file PDF dari ConvertAPI (HTTP ${fileRes.status}).`);
      }
      return assertValidPdfBlob(await fileRes.blob(), 'ConvertAPI');
    }
  }

  throw new Error('ConvertAPI tidak mengembalikan file PDF yang valid.');
}

/**
 * Fungsi Utama: Generate Surat Tugas & SPPD sebagai PDF 1:1 identik dengan Word.
 * Urutan prioritas:
 * 1. Direct Gotenberg / LibreOffice API (VITE_DOCX_TO_PDF_API_URL) - gratis unlimited & timeout ramah cold-start
 * 2. Backend Proxy /api/convert-pdf (Gotenberg / iLoveAPI / CloudConvert / GAS / ConvertAPI)
 * 3. Direct Google Apps Script PDF Converter (VITE_GAS_PDF_CONVERTER_URL)
 * 4. Direct ConvertAPI (hanya jika VITE_CONVERTAPI_SECRET diset secara eksplisit)
 */
export async function generateSuratTugasPdf(
  schedule: Schedule,
  manpowerList: Manpower[] = [],
  options: GenerateDocOptions = {}
): Promise<SaveBlobOutcome> {
  // 1. Render .docx di memory terlebih dahulu
  const { blob: docxBlob, nomorUrut, fileNameBase } = await renderSuratTugasDocxBlob(schedule, manpowerList, options);
  const customApiUrl = (import.meta.env.VITE_DOCX_TO_PDF_API_URL as string | undefined)?.trim();
  const gasPdfUrl = (import.meta.env.VITE_GAS_PDF_CONVERTER_URL as string | undefined)?.trim();
  const convertApiSecret = (
    (import.meta.env.VITE_CONVERTAPI_SECRET as string | undefined) ||
    (import.meta.env.CONVERTAPI_SECRET as string | undefined) ||
    ''
  ).trim();

  let pdfBlob: Blob | null = null;
  let lastError: Error | null = null;

  // Jalur 1: Direct Custom / Gotenberg API (paling akurat 1:1 dengan Word, bypass timeout 10s Vercel)
  if (customApiUrl) {
    try {
      pdfBlob = await convertDocxToPdfViaCustomService(docxBlob, `${fileNameBase}.docx`, customApiUrl);
    } catch (customErr) {
      console.warn('[PDF Generator] Direct Gotenberg/Custom API failed, fallback ke backend proxy:', customErr);
      lastError = customErr as Error;
    }
  }

  // Jalur 2: Backend proxy /api/convert-pdf (Gotenberg -> iLoveAPI -> CloudConvert -> GAS -> ConvertAPI)
  if (!pdfBlob) {
    try {
      pdfBlob = await convertDocxToPdfViaBackendProxy(docxBlob, `${fileNameBase}.docx`);
    } catch (proxyErr) {
      console.warn('[PDF Generator] Backend proxy conversion failed:', proxyErr);
      lastError = proxyErr as Error;
    }
  }

  // Jalur 3: Direct Google Apps Script PDF Converter jika dikonfigurasi di client
  if (!pdfBlob && gasPdfUrl) {
    try {
      pdfBlob = await convertDocxToPdfViaGas(docxBlob, `${fileNameBase}.docx`, gasPdfUrl);
    } catch (gasErr) {
      console.warn('[PDF Generator] Direct GAS conversion failed:', gasErr);
      lastError = gasErr as Error;
    }
  }

  // Jalur 4: Direct ConvertAPI hanya jika secret diisi secara eksplisit
  if (!pdfBlob && convertApiSecret) {
    try {
      pdfBlob = await convertDocxToPdfViaConvertApi(docxBlob, `${fileNameBase}.docx`, convertApiSecret);
    } catch (directErr) {
      console.warn('[PDF Generator] Direct ConvertAPI failed:', directErr);
      lastError = directErr as Error;
    }
  }

  // Jika semua jalur REST API gagal -> lempar error agar modal menampilkan banner rapi (tanpa double alert)
  if (!pdfBlob) {
    throw lastError || new Error('Gagal menghubungi server konversi PDF. Coba unduh versi Word (.docx) terlebih dahulu.');
  }

  // Simpan nomor urut hanya setelah PDF benar-benar berhasil dihasilkan
  saveStoredNomorUrut(schedule.id, nomorUrut, schedule.start_date);
  return await saveBlobToPreferredTarget(pdfBlob, `${fileNameBase}.pdf`, {
    directoryHandle: options.targetDirectoryHandle,
    fileHandle: options.targetFileHandle,
  });
}
