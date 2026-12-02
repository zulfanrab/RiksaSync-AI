/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import { PnNomor, PnJenis, formatNomorUrut } from '../types/penomoran';

const KELOMPOK_NAMES: Record<string, string> = {
  tagihan: '1. Tagihan & Komersial',
  pemeriksaan: '2. Pemeriksaan & Riksa Uji',
  umum: '3. Dokumen Umum & Pengajuan',
  tugas: '4. Surat Tugas Lapangan'
};

export interface ExportFilterInfo {
  startDate?: string;
  endDate?: string;
  jenisName?: string;
  status?: string;
  totalData?: number;
}

/**
 * Mencegah formula injection (CSV/Excel DDE injection) ketika sel teks diawali =, +, -, @, tab, atau CR.
 */
function sanitizeFormulaCell(value: unknown): string {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Membersihkan teks untuk format TSV agar baris baru / tab tidak memecah kolom saat di-paste ke Excel/Sheets.
 */
function sanitizeTsvCell(value: unknown): string {
  const flat = String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  return sanitizeFormulaCell(flat);
}

function sanitizeFilenamePart(raw?: string, fallback = 'Semua'): string {
  const cleaned = (raw || fallback).trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return cleaned || fallback;
}

/**
 * Ekspor data rekapan penomoran ke file Microsoft Excel (.xlsx)
 */
export function exportPenomoranToExcel(
  nomorList: PnNomor[],
  allJenis: PnJenis[],
  filterInfo?: ExportFilterInfo
) {
  const jenisMap = new Map<string, PnJenis>(allJenis.map(j => [j.id, j]));

  // 1. Data Rows
  const tableData = nomorList.map((n, idx) => {
    const j = jenisMap.get(n.jenis_id);
    const noFormatted = formatNomorUrut(n.no_urut, j?.pad_digit);
    const revFormatted = n.revisi_dari_no ? `Rev No. ${formatNomorUrut(n.revisi_dari_no, j?.pad_digit)}` : '';
    const kelompokStr = j ? (KELOMPOK_NAMES[j.kelompok] || j.kelompok) : '-';
    const statusStr = n.status === 'batal' ? 'BATAL' : (n.direvisi_di_no ? 'DIREVISI' : 'AKTIF');

    return [
      idx + 1,                                                // No baris
      sanitizeFormulaCell(noFormatted),                       // No Dokumen Resmi (string menjaga leading zero)
      sanitizeFormulaCell(j?.nama || 'Lainnya'),              // Jenis Dokumen
      sanitizeFormulaCell(kelompokStr),                       // Kelompok
      sanitizeFormulaCell(n.tanggal || ''),                   // Tanggal
      sanitizeFormulaCell(n.dibuat_oleh_nama || 'Karyawan ARP'), // Dibuat Oleh
      sanitizeFormulaCell(n.klien || ''),                     // Klien / Lokasi Tujuan
      sanitizeFormulaCell(n.perihal || ''),                   // Perihal / Pekerjaan
      sanitizeFormulaCell(n.ref || ''),                       // Ref / No. PO / Kontrak
      sanitizeFormulaCell(revFormatted),                      // Revisi dari
      statusStr,                                              // Status
      sanitizeFormulaCell(n.alasan_batal || '')               // Alasan Batal
    ];
  });

  // 2. Buat Header Rekapan
  const headers = [
    'No.',
    'No. Dokumen',
    'Jenis Dokumen',
    'Kelompok Dokumen',
    'Tanggal',
    'Dibuat Oleh',
    'Klien / Lokasi Tujuan',
    'Perihal / Pekerjaan',
    'Ref / Keterangan',
    'Revisi Dari',
    'Status',
    'Alasan Pembatalan'
  ];

  // 3. Susun Sheet dengan Info Filter di Atas (WIB)
  const dateStr = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta'
  });

  const statusMeta = filterInfo?.status ? ` | Status: ${filterInfo.status}` : '';
  const totalMeta = ` | Total: ${filterInfo?.totalData ?? nomorList.length} dokumen`;

  const titleRows = [
    ['PT AKSARA RIKSA PERDANA (PJK3)'],
    ['REKAPITULASI PENOMORAN SURAT & DOKUMEN RESMI'],
    [
      `Periode: ${filterInfo?.startDate || 'Semua'} s/d ${filterInfo?.endDate || 'Semua'} | Jenis: ${filterInfo?.jenisName || 'Semua Dokumen'}${statusMeta}${totalMeta} | Dicetak: ${dateStr} WIB`
    ],
    [] // baris kosong sebelum tabel
  ];

  const fullSheetData = [...titleRows, headers, ...tableData];

  // 4. Buat Worksheet & Workbook
  const ws = XLSX.utils.aoa_to_sheet(fullSheetData);

  // Set lebar kolom agar langsung rapi saat dibuka
  ws['!cols'] = [
    { wch: 6 },  // No baris
    { wch: 15 }, // No Dokumen
    { wch: 28 }, // Jenis Dokumen
    { wch: 26 }, // Kelompok
    { wch: 14 }, // Tanggal
    { wch: 20 }, // Dibuat Oleh
    { wch: 32 }, // Klien
    { wch: 42 }, // Perihal
    { wch: 22 }, // Ref
    { wch: 18 }, // Revisi
    { wch: 12 }, // Status
    { wch: 35 }  // Alasan Batal
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rekap Penomoran');

  // 5. Tulis binary dan simpan
  const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  const safeStart = sanitizeFilenamePart(filterInfo?.startDate, 'Awal');
  const safeEnd = sanitizeFilenamePart(filterInfo?.endDate, 'Akhir');
  const safeJenis = sanitizeFilenamePart(filterInfo?.jenisName, 'Semua');
  const filename = `Rekap_Penomoran_ARP_${safeJenis}_${safeStart}_sd_${safeEnd}.xlsx`;

  saveAs(blob, filename);
}

/**
 * Ekspor data ke format CSV
 */
export function exportPenomoranToCSV(
  nomorList: PnNomor[],
  allJenis: PnJenis[],
  filterInfo?: ExportFilterInfo
) {
  const jenisMap = new Map<string, PnJenis>(allJenis.map(j => [j.id, j]));

  const headers = [
    'No.',
    'No Dokumen',
    'Jenis Dokumen',
    'Kelompok',
    'Tanggal',
    'Dibuat Oleh',
    'Klien',
    'Perihal',
    'Ref',
    'Revisi Dari',
    'Status',
    'Alasan Batal'
  ];

  const rows = nomorList.map((n, idx) => {
    const j = jenisMap.get(n.jenis_id);
    const noFormatted = formatNomorUrut(n.no_urut, j?.pad_digit);
    const revFormatted = n.revisi_dari_no ? `Rev No. ${formatNomorUrut(n.revisi_dari_no, j?.pad_digit)}` : '';
    const kelompokStr = j ? (KELOMPOK_NAMES[j.kelompok] || j.kelompok) : '-';
    const statusStr = n.status === 'batal' ? 'BATAL' : (n.direvisi_di_no ? 'DIREVISI' : 'AKTIF');

    // Jaga leading zero di Excel saat membuka CSV jika kode bertipe zero-padded (mis. 001 -> ="001" dihindari agar aman dari formula injection; gunakan prefix tab/teks aman)
    const safeNoCell = /^0\d+$/.test(noFormatted) ? `\t${noFormatted}` : noFormatted;

    return [
      String(idx + 1),
      safeNoCell,
      sanitizeFormulaCell(j?.nama || ''),
      sanitizeFormulaCell(kelompokStr),
      sanitizeFormulaCell(n.tanggal || ''),
      sanitizeFormulaCell(n.dibuat_oleh_nama || ''),
      sanitizeFormulaCell(n.klien || ''),
      sanitizeFormulaCell(n.perihal || ''),
      sanitizeFormulaCell(n.ref || ''),
      sanitizeFormulaCell(revFormatted),
      statusStr,
      sanitizeFormulaCell(n.alasan_batal || '')
    ].map(val => `"${String(val).replace(/"/g, '""')}"`);
  });

  const csvContent = '\uFEFF' + [headers.map(h => `"${h}"`).join(','), ...rows.map(r => r.join(','))].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });

  const safeStart = sanitizeFilenamePart(filterInfo?.startDate, 'Awal');
  const safeEnd = sanitizeFilenamePart(filterInfo?.endDate, 'Akhir');
  const safeJenis = sanitizeFilenamePart(filterInfo?.jenisName, 'Semua');
  const filename = `Rekap_Penomoran_ARP_${safeJenis}_${safeStart}_sd_${safeEnd}.csv`;

  saveAs(blob, filename);
}

/**
 * Salin data tabel ke clipboard (TSV Format - siap di-paste ke Excel / Google Sheets)
 */
export async function copyPenomoranTableToClipboard(
  nomorList: PnNomor[],
  allJenis: PnJenis[]
): Promise<boolean> {
  const jenisMap = new Map<string, PnJenis>(allJenis.map(j => [j.id, j]));

  const headers = [
    'No.',
    'No Dokumen',
    'Jenis Dokumen',
    'Kelompok',
    'Tanggal',
    'Dibuat Oleh',
    'Klien',
    'Perihal',
    'Ref',
    'Revisi Dari',
    'Status',
    'Alasan Batal'
  ];

  const rows = nomorList.map((n, idx) => {
    const j = jenisMap.get(n.jenis_id);
    const noFormatted = formatNomorUrut(n.no_urut, j?.pad_digit);
    const revFormatted = n.revisi_dari_no ? `Rev No. ${formatNomorUrut(n.revisi_dari_no, j?.pad_digit)}` : '';
    const kelompokStr = j ? (KELOMPOK_NAMES[j.kelompok] || j.kelompok) : '-';
    const statusStr = n.status === 'batal' ? 'BATAL' : (n.direvisi_di_no ? 'DIREVISI' : 'AKTIF');

    return [
      idx + 1,
      sanitizeTsvCell(noFormatted),
      sanitizeTsvCell(j?.nama || ''),
      sanitizeTsvCell(kelompokStr),
      sanitizeTsvCell(n.tanggal || ''),
      sanitizeTsvCell(n.dibuat_oleh_nama || ''),
      sanitizeTsvCell(n.klien || ''),
      sanitizeTsvCell(n.perihal || ''),
      sanitizeTsvCell(n.ref || ''),
      sanitizeTsvCell(revFormatted),
      statusStr,
      sanitizeTsvCell(n.alasan_batal || '')
    ].join('\t');
  });

  const tsv = [headers.join('\t'), ...rows].join('\n');

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(tsv);
      return true;
    }
  } catch (err) {
    console.warn('navigator.clipboard failed, trying fallback:', err);
  }

  // Fallback untuk mobile Safari / HTTP non-secure context
  try {
    const textarea = document.createElement('textarea');
    textarea.value = tsv;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch (err) {
    console.error('Clipboard copy fallback error:', err);
    return false;
  }
}

