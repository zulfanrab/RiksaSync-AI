/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Executive Corporate PDF Report Generator — Kendala & Revisi Klien (PT Aksara Riksa Perdana)
 * Desain editorial korporat yang bersih, berwibawa, mudah dibaca di ruang rapat/proyektor,
 * dan bebas elemen bergaya AI (tanpa emoji rusak, tanpa gradien mencolok, tanpa watermark AI).
 */

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { KendalaRecord, Manpower } from '../types';
import {
  buildCompanyKendalaSummary,
  buildFollowupBreakdown,
  computeKendalaAging,
  computeKendalaProgress,
  formatKendalaUnitPill,
  formatLongIndoDate,
  formatShortIndoDate,
} from './kendalaEngine';

export type KendalaPdfLayoutMode = 'full' | 'detail' | 'executive';

export interface KendalaPdfExportOptions {
  records: KendalaRecord[];
  manpowerList: Manpower[];
  scopeLabel: string;
  layout: KendalaPdfLayoutMode;
  preparedBy?: string;
  meetingNote?: string;
  includeSignatureBlock?: boolean;
  todayIso?: string;
  /** Bila true, kembalikan Blob/ArrayBuffer tanpa langsung trigger unduhan (untuk pengujian) */
  returnBufferOnly?: boolean;
}

const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN_X = 15;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 267 mm

const CLR = {
  ink: [24, 34, 48] as [number, number, number],
  slate: [71, 85, 105] as [number, number, number],
  muted: [115, 128, 145] as [number, number, number],
  line: [216, 224, 232] as [number, number, number],
  lineLight: [236, 240, 244] as [number, number, number],
  surface: [248, 250, 252] as [number, number, number],
  altRow: [250, 251, 252] as [number, number, number],
  headerBg: [30, 41, 59] as [number, number, number],
  forest: [15, 95, 68] as [number, number, number],
  gold: [175, 134, 58] as [number, number, number],
  belumBg: [254, 242, 242] as [number, number, number],
  belumBd: [245, 198, 198] as [number, number, number],
  belumInk: [168, 32, 32] as [number, number, number],
  prosesBg: [255, 250, 235] as [number, number, number],
  prosesBd: [238, 212, 148] as [number, number, number],
  prosesInk: [156, 86, 12] as [number, number, number],
  selesaiBg: [236, 253, 245] as [number, number, number],
  selesaiBd: [176, 228, 204] as [number, number, number],
  selesaiInk: [15, 108, 74] as [number, number, number],
};

/**
 * Bersihkan karakter non-Latin-1 / emoji agar font Helvetica jsPDF selalu tercetak bersih
 * tanpa simbol rusak (`ðŸ...`).
 */
function sanitizePdfText(raw?: string | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/[•▪▫●○◆◇■□]/g, '-')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/→/g, '->')
    .replace(/·/g, ' | ')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Ekstrak HANYA lambang geometris ARP (hijau-emas) dari `/logo-AksaraSyncAI.png`
 * tanpa menyertakan tulisan aplikasi di bawahnya -> tampilan kop resmi murni korporat.
 */
let cachedEmblemDataUrl: string | null | undefined = undefined;

async function loadCorporateEmblemDataUrl(): Promise<string | null> {
  if (cachedEmblemDataUrl !== undefined) return cachedEmblemDataUrl;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    cachedEmblemDataUrl = null;
    return null;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Logo tidak tersedia'));
      el.src = '/logo-AksaraSyncAI.png';
    });
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (sw < 64 || sh < 64) {
      cachedEmblemDataUrl = null;
      return null;
    }
    // Crop area lambang ARP murni (atas 11%..66%, tengah horizontal 21%..79%)
    const cropX = Math.round(sw * 0.21);
    const cropY = Math.round(sh * 0.11);
    const cropW = Math.round(sw * 0.58);
    const cropH = Math.round(sh * 0.55);

    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = Math.round((240 * cropH) / cropW);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      cachedEmblemDataUrl = null;
      return null;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/png');
    canvas.width = 0;
    canvas.height = 0;
    cachedEmblemDataUrl = url;
    return url;
  } catch {
    cachedEmblemDataUrl = null;
    return null;
  }
}

function getTodayIsoWib(): string {
  const now = new Date();
  const wibMs = now.getTime() + 7 * 3600 * 1000;
  const d = new Date(wibMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

function drawSectionHeading(doc: jsPDF, y: number, title: string, rightCaption?: string): number {
  doc.setFillColor(...CLR.forest);
  doc.rect(MARGIN_X, y - 3.2, 1.4, 4.2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...CLR.ink);
  doc.text(title, MARGIN_X + 3.5, y);

  if (rightCaption) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...CLR.muted);
    const w = doc.getTextWidth(rightCaption);
    doc.text(rightCaption, PAGE_W - MARGIN_X - w, y);
  }

  doc.setDrawColor(...CLR.line);
  doc.setLineWidth(0.25);
  doc.line(MARGIN_X, y + 2, PAGE_W - MARGIN_X, y + 2);
  return y + 5;
}

export async function exportKendalaExecutivePdf(
  options: KendalaPdfExportOptions
): Promise<{ fileName: string; pageCount: number; buffer?: Uint8Array }> {
  const {
    records,
    manpowerList,
    scopeLabel,
    layout,
    preparedBy = 'Tim Operasional & Teknik',
    meetingNote = '',
    includeSignatureBlock = true,
    todayIso = getTodayIsoWib(),
    returnBufferOnly = false,
  } = options;

  const mpById = new Map((manpowerList || []).map(m => [m.id, m.name]));
  const emblemUrl = await loadCorporateEmblemDataUrl();

  // Urutkan rapi: Prioritas Tinggi & Belum -> Proses -> Selesai -> update terbaru
  const statusRank: Record<string, number> = { Belum: 0, Proses: 1, Selesai: 2 };
  const sortedRecords = [...records].sort((a, b) => {
    const sr = (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9);
    if (sr !== 0) return sr;
    const pa = a.priority === 'Tinggi' ? 0 : 1;
    const pb = b.priority === 'Tinggi' ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  const companySummary = buildCompanyKendalaSummary(sortedRecords);
  const followupStats = buildFollowupBreakdown(sortedRecords);

  const total = sortedRecords.length;
  const belumCount = sortedRecords.filter(r => r.status === 'Belum').length;
  const prosesCount = sortedRecords.filter(r => r.status === 'Proses').length;
  const selesaiCount = sortedRecords.filter(r => r.status === 'Selesai').length;
  const activeClients = new Set(
    sortedRecords
      .filter(r => r.status !== 'Selesai')
      .map(r => (r.client_name || '').trim().toLowerCase())
      .filter(Boolean)
  ).size;
  const totalCompanies = companySummary.length;
  const totalUnitsAll = companySummary.reduce((sum, c) => sum + c.totalUnits, 0);
  const priorityActiveCount = sortedRecords.filter(
    r => r.status !== 'Selesai' && r.priority === 'Tinggi'
  ).length;
  const staleActiveCount = sortedRecords.filter(
    r => r.status !== 'Selesai' && computeKendalaAging(r, todayIso).needsFollowup
  ).length;
  const completionPct = total > 0 ? Math.round((selesaiCount / total) * 100) : 0;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const dateLong = formatLongIndoDate(todayIso);
  const cleanScope = sanitizePdfText(scopeLabel) || 'Semua Data';
  const cleanPreparer = sanitizePdfText(preparedBy) || 'Tim Operasional & Teknik';

  // ── 1. KOP SURAT KORPORAT RESMI PT AKSARA RIKSA PERDANA ──────────────────
  let brandTextX = MARGIN_X;
  if (emblemUrl) {
    try {
      doc.addImage(emblemUrl, 'PNG', MARGIN_X, 11.2, 13.2, 12.6, undefined, 'FAST');
      brandTextX = MARGIN_X + 16.2;
    } catch {
      brandTextX = MARGIN_X;
    }
  } else {
    // Fallback aksen geometris korporat (hijau-emas) bila berjalan di lingkungan headless
    doc.setFillColor(...CLR.forest);
    doc.rect(MARGIN_X, 12, 1.8, 11.5, 'F');
    doc.setFillColor(...CLR.gold);
    doc.rect(MARGIN_X + 2.5, 12, 0.8, 11.5, 'F');
    brandTextX = MARGIN_X + 6;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(...CLR.ink);
  doc.text('PT AKSARA RIKSA PERDANA', brandTextX, 15.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...CLR.slate);
  doc.text('Perusahaan Jasa Keselamatan dan Kesehatan Kerja (PJK3) - Divisi Operasional & Teknik', brandTextX, 19.8);

  doc.setFontSize(7);
  doc.setTextColor(...CLR.muted);
  doc.text('Jl. Cibodas Raya No. 82, Antapani Kidul, Kota Bandung, Jawa Barat 40291', brandTextX, 23.4);

  // Judul Laporan & Metadata (Rata Kanan)
  const reportTitle =
    layout === 'executive'
      ? 'RINGKASAN EKSEKUTIF KENDALA & REVISI KLIEN'
      : 'LAPORAN PROGRES KENDALA & REVISI KLIEN';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...CLR.ink);
  doc.text(reportTitle, PAGE_W - MARGIN_X - doc.getTextWidth(reportTitle), 15.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...CLR.slate);
  const metaLine1 = `Tanggal Laporan: ${dateLong}   |   Cakupan: ${cleanScope}`;
  doc.text(metaLine1, PAGE_W - MARGIN_X - doc.getTextWidth(metaLine1), 19.8);

  doc.setFontSize(7.2);
  doc.setTextColor(...CLR.muted);
  const metaLine2 = `Disiapkan oleh: ${cleanPreparer}`;
  doc.text(metaLine2, PAGE_W - MARGIN_X - doc.getTextWidth(metaLine2), 23.4);

  // Garis Kop Ganda Khas Dokumen Resmi
  doc.setDrawColor(...CLR.forest);
  doc.setLineWidth(0.7);
  doc.line(MARGIN_X, 26.8, PAGE_W - MARGIN_X, 26.8);
  doc.setDrawColor(...CLR.gold);
  doc.setLineWidth(0.25);
  doc.line(MARGIN_X, 27.9, PAGE_W - MARGIN_X, 27.9);

  // ── 2. EXECUTIVE SUMMARY STRIP (4 KOLOM BERSIH + STACKED BAR) ────────────
  let cursorY = 31.5;
  const bandH = 19.5;
  doc.setFillColor(...CLR.surface);
  doc.setDrawColor(...CLR.line);
  doc.setLineWidth(0.28);
  doc.rect(MARGIN_X, cursorY, CONTENT_W, bandH, 'FD');

  // Garis aksen kiri tipis
  doc.setFillColor(...CLR.forest);
  doc.rect(MARGIN_X, cursorY, 1.3, bandH, 'F');

  const colW = CONTENT_W / 4;
  for (let i = 1; i < 4; i++) {
    doc.setDrawColor(...CLR.line);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X + colW * i, cursorY + 3, MARGIN_X + colW * i, cursorY + bandH - 3);
  }

  const drawMetricCol = (
    idx: number,
    label: string,
    value: string,
    sub: string,
    valColor: [number, number, number]
  ) => {
    const x = MARGIN_X + colW * idx + 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...CLR.muted);
    doc.text(label, x, cursorY + 5.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...valColor);
    doc.text(value, x, cursorY + 12.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...CLR.slate);
    doc.text(sub, x, cursorY + 16.8);
  };

  drawMetricCol(
    0,
    'TOTAL ITEM DIPANTAU',
    `${total} Item`,
    `${totalCompanies} perusahaan${totalUnitsAll > 0 ? ` (${totalUnitsAll} unit)` : ''}`,
    CLR.ink
  );
  drawMetricCol(
    1,
    'MENUNGGU TINDAKAN',
    `${belumCount} Item`,
    priorityActiveCount > 0 || staleActiveCount > 0
      ? `${priorityActiveCount} prioritas | ${staleActiveCount} perlu follow-up`
      : 'Perlu penjadwalan / tindak awal',
    belumCount > 0 ? CLR.belumInk : CLR.slate
  );
  drawMetricCol(
    2,
    'SEDANG BERJALAN',
    `${prosesCount} Item`,
    `Aktif di ${activeClients} perusahaan klien`,
    prosesCount > 0 ? CLR.prosesInk : CLR.slate
  );

  // Kolom 4: Persentase Penyelesaian + Stacked Progress Bar Minimalis
  {
    const x = MARGIN_X + colW * 3 + 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...CLR.muted);
    doc.text('TINGKAT PENYELESAIAN', x, cursorY + 5.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...CLR.forest);
    const pctStr = `${completionPct}%`;
    doc.text(pctStr, x, cursorY + 12.0);
    const pctW = doc.getTextWidth(pctStr);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...CLR.slate);
    doc.text(`${selesaiCount} dari ${total} tuntas`, x + pctW + 3.2, cursorY + 11.4);

    // Stacked bar tipis (2.2mm)
    const barX = x;
    const barY = cursorY + 14.6;
    const barW = colW - 10;
    const barH = 2.2;
    doc.setFillColor(226, 232, 240);
    doc.rect(barX, barY, barW, barH, 'F');
    if (total > 0) {
      const wDone = (selesaiCount / total) * barW;
      const wProc = (prosesCount / total) * barW;
      const wOpen = (belumCount / total) * barW;
      let bx = barX;
      if (wDone > 0) {
        doc.setFillColor(...CLR.selesaiInk);
        doc.rect(bx, barY, wDone, barH, 'F');
        bx += wDone;
      }
      if (wProc > 0) {
        doc.setFillColor(217, 138, 22);
        doc.rect(bx, barY, wProc, barH, 'F');
        bx += wProc;
      }
      if (wOpen > 0) {
        doc.setFillColor(200, 68, 68);
        doc.rect(bx, barY, wOpen, barH, 'F');
      }
    }
  }

  cursorY += bandH + 3.5;

  // Baris Distribusi Jenis Tindak Lanjut (1 baris ringkas — langsung menunjukkan letak bottleneck!)
  if (followupStats.length > 0) {
    const distLine = followupStats
      .map(f => `${f.type}: ${f.total}${f.aktif > 0 ? ` (${f.aktif} aktif)` : ' (tuntas)'}`)
      .join('   |   ');
    const distLabel = 'Distribusi Tindak Lanjut:';
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...CLR.slate);
    doc.text(distLabel, MARGIN_X, cursorY + 2.5);
    const labelW = doc.getTextWidth(distLabel) + 2.5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...CLR.muted);
    const wrappedDist = doc.splitTextToSize(sanitizePdfText(distLine), CONTENT_W - labelW);
    doc.text(wrappedDist, MARGIN_X + labelW, cursorY + 2.5);
    cursorY += wrappedDist.length * 3.4 + 3.5;
  }

  // Catatan / Arahan Rapat Opsional (bila diisi oleh presenter)
  const cleanMeetingNote = sanitizePdfText(meetingNote);
  if (cleanMeetingNote) {
    const noteLines = doc.splitTextToSize(cleanMeetingNote, CONTENT_W - 10);
    const noteBoxH = Math.max(9.5, noteLines.length * 3.7 + 4.8);
    doc.setFillColor(252, 250, 245);
    doc.setDrawColor(228, 218, 195);
    doc.setLineWidth(0.25);
    doc.rect(MARGIN_X, cursorY, CONTENT_W, noteBoxH, 'FD');
    doc.setFillColor(...CLR.gold);
    doc.rect(MARGIN_X, cursorY, 1.2, noteBoxH, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...CLR.prosesInk);
    doc.text('CATATAN / ARAHAN PRESENTASI:', MARGIN_X + 4, cursorY + 3.8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(...CLR.ink);
    doc.text(noteLines, MARGIN_X + 4, cursorY + 7.5);
    cursorY += noteBoxH + 4.5;
  } else {
    cursorY += 1.5;
  }

  // ── 3. BAGIAN I: DAFTAR RINCI KENDALA & PROGRES TINDAK LANJUT ────────────
  const showDetail = layout === 'full' || layout === 'detail';
  const showSummary = layout === 'full' || layout === 'executive';

  if (showDetail) {
    cursorY = drawSectionHeading(
      doc,
      cursorY + 1.5,
      'I. DAFTAR RINCI KENDALA, PROGRES, & RENCANA TINDAK LANJUT',
      'Diurutkan berdasarkan status aktif & prioritas'
    );

    const detailRows = sortedRecords.map((r, idx) => {
      const unitInfo = formatKendalaUnitPill(r);
      const progInfo = computeKendalaProgress(r);
      const aging = computeKendalaAging(r, todayIso);
      const picNames = (r.pic_ids || [])
        .map(id => mpById.get(id))
        .filter(Boolean)
        .join(', ');

      // Kolom 1: Perusahaan & Objek
      const clientLines: string[] = [sanitizePdfText(r.client_name)];
      const objSub = [r.object_category, unitInfo ? sanitizePdfText(unitInfo) : '']
        .filter(Boolean)
        .join(' - ');
      if (objSub) clientLines.push(objSub);
      if (r.priority === 'Tinggi' && r.status !== 'Selesai') {
        clientLines.push('[PRIORITAS TINGGI]');
      }

      // Kolom 2: Temuan Kendala
      const issueParts: string[] = [
        `[${sanitizePdfText(r.followup_type)}]`,
        sanitizePdfText(r.issue_description) || '-',
      ];

      // Kolom 3: Progres Terkini + Tahapan + Rencana Berikutnya
      const progParts: string[] = [];
      const cleanProg = sanitizePdfText(r.progress_note);
      if (cleanProg) progParts.push(cleanProg);
      if (progInfo.hasChecklist) {
        progParts.push(`Tahapan: ${progInfo.doneSteps}/${progInfo.totalSteps} selesai (${progInfo.pct}%)`);
      }
      const nextStep = sanitizePdfText(r.next_action) || sanitizePdfText(progInfo.nextPendingStep);
      if (nextStep && r.status !== 'Selesai') {
        progParts.push(`Langkah lanjut: ${nextStep}`);
      }
      if (progParts.length === 0) progParts.push('Belum ada pembaruan progres.');

      // Kolom 5: Target / Umur
      const timeLines: string[] = [];
      if (r.target_date) {
        timeLines.push(`Target: ${formatShortIndoDate(r.target_date)}`);
        if (aging.isOverdue) {
          timeLines.push(`Lewat ${Math.abs(aging.targetDeltaDays || 0)} hari`);
        }
      }
      timeLines.push(`Update: ${formatShortIndoDate(r.updated_at)}`);
      if (r.status !== 'Selesai' && aging.staleDays >= 7) {
        timeLines.push(`Diam ${aging.staleDays} hr`);
      }

      return [
        String(idx + 1),
        clientLines.join('\n'),
        issueParts.join('\n'),
        progParts.join('\n'),
        sanitizePdfText(picNames) || '-',
        timeLines.join('\n'),
        r.status.toUpperCase(),
      ];
    });

    autoTable(doc, {
      startY: cursorY,
      margin: { left: MARGIN_X, right: MARGIN_X, top: 18, bottom: 16 },
      head: [
        [
          'NO',
          'PERUSAHAAN & OBJEK',
          'JENIS & TEMUAN KENDALA',
          'PROGRES TERKINI & RENCANA LANJUT',
          'PIC',
          'TARGET / UPDATE',
          'STATUS',
        ],
      ],
      body:
        detailRows.length > 0
          ? detailRows
          : [['-', 'Tidak ada data kendala pada filter yang dipilih.', '', '', '', '', '-']],
      theme: 'plain',
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: 7.4,
        textColor: CLR.ink,
        cellPadding: { top: 2.8, bottom: 2.8, left: 2.2, right: 2.2 },
        overflow: 'linebreak',
        valign: 'top',
        lineColor: CLR.lineLight,
        lineWidth: { bottom: 0.25 },
      },
      headStyles: {
        fillColor: CLR.headerBg,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7,
        cellPadding: { top: 2.8, bottom: 2.8, left: 2.2, right: 2.2 },
        valign: 'middle',
      },
      alternateRowStyles: {
        fillColor: CLR.altRow,
      },
      columnStyles: {
        0: { cellWidth: 9, halign: 'center', textColor: CLR.muted },
        1: { cellWidth: 47 },
        2: { cellWidth: 65 },
        3: { cellWidth: 69 },
        4: { cellWidth: 25, textColor: CLR.slate },
        5: { cellWidth: 27, fontSize: 6.9, textColor: CLR.slate },
        6: { cellWidth: 25, halign: 'center', valign: 'middle' },
      },
      didParseCell: data => {
        if (data.section === 'head' && (data.column.index === 0 || data.column.index === 6)) {
          data.cell.styles.halign = 'center';
        }
        if (data.section === 'body' && data.column.index === 6) {
          // Kosongkan render teks default agar lencana editorial digambar murni di didDrawCell (nol ghost text!)
          data.cell.text = [];
        }
      },
      didDrawCell: data => {
        if (data.section !== 'body' || data.column.index !== 6) return;
        const rawStatus = String(data.cell.raw || '').toUpperCase();
        if (!rawStatus || rawStatus === '-') return;

        const isDone = rawStatus === 'SELESAI';
        const isProc = rawStatus === 'PROSES';
        const bg = isDone ? CLR.selesaiBg : isProc ? CLR.prosesBg : CLR.belumBg;
        const bd = isDone ? CLR.selesaiBd : isProc ? CLR.prosesBd : CLR.belumBd;
        const ink = isDone ? CLR.selesaiInk : isProc ? CLR.prosesInk : CLR.belumInk;

        const pillW = Math.min(20.5, data.cell.width - 3);
        const pillH = 5.4;
        const px = data.cell.x + (data.cell.width - pillW) / 2;
        const py = data.cell.y + Math.min(4.2, Math.max(2, (data.cell.height - pillH) / 2));

        doc.setFillColor(...bg);
        doc.setDrawColor(...bd);
        doc.setLineWidth(0.25);
        doc.roundedRect(px, py, pillW, pillH, 1.1, 1.1, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(...ink);
        const tw = doc.getTextWidth(rawStatus);
        doc.text(rawStatus, px + (pillW - tw) / 2, py + 3.7);
      },
    });

    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY) + 8;
  }

  // ── 4. BAGIAN II: REKAPITULASI PROGRES PER PERUSAHAAN ────────────────────
  if (showSummary) {
    if (showDetail && cursorY > PAGE_H - 52) {
      doc.addPage();
      cursorY = 20;
    }

    const secPrefix = showDetail ? 'II.' : 'I.';
    cursorY = drawSectionHeading(
      doc,
      cursorY,
      `${secPrefix} REKAPITULASI PROGRES PENYELESAIAN PER PERUSAHAAN`,
      `${companySummary.length} perusahaan · Total unit dihitung tanpa duplikasi objek`
    );

    const summaryRows = companySummary.map((c, idx) => [
      String(idx + 1),
      sanitizePdfText(c.clientName),
      sanitizePdfText(c.objects.join(', ')),
      c.totalUnits > 0 ? String(c.totalUnits) : '-',
      String(c.totalIssues),
      String(c.belum),
      String(c.proses),
      String(c.selesai),
      `${c.progressPct}%`, // progress bar + tanggal update digambar bersih di didDrawCell
    ]);

    const summaryFoot = [
      '',
      `TOTAL KESELURUHAN (${companySummary.length} PERUSAHAAN)`,
      '',
      totalUnitsAll > 0 ? String(totalUnitsAll) : '-',
      String(total),
      String(belumCount),
      String(prosesCount),
      String(selesaiCount),
      `${completionPct}% Tuntas`,
    ];

    autoTable(doc, {
      startY: cursorY,
      margin: { left: MARGIN_X, right: MARGIN_X, top: 18, bottom: 16 },
      head: [
        [
          'NO',
          'PERUSAHAAN / LOKASI',
          'OBJEK K3',
          'UNIT',
          'TOTAL',
          'BELUM',
          'PROSES',
          'SELESAI',
          'PENYELESAIAN & UPDATE',
        ],
      ],
      body: summaryRows.length > 0 ? summaryRows : [['-', 'Belum ada data perusahaan.', '', '', '', '', '', '', '-']],
      foot: summaryRows.length > 0 ? [summaryFoot] : undefined,
      theme: 'plain',
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: 7.5,
        textColor: CLR.ink,
        cellPadding: { top: 2.6, bottom: 2.6, left: 2.2, right: 2.2 },
        valign: 'middle',
        lineColor: CLR.lineLight,
        lineWidth: { bottom: 0.25 },
      },
      headStyles: {
        fillColor: CLR.headerBg,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7,
        halign: 'center',
      },
      footStyles: {
        fillColor: [241, 245, 249],
        textColor: CLR.ink,
        fontStyle: 'bold',
        fontSize: 7.5,
        lineColor: CLR.line,
        lineWidth: { top: 0.35, bottom: 0.35 },
      },
      alternateRowStyles: {
        fillColor: CLR.altRow,
      },
      columnStyles: {
        0: { cellWidth: 9, halign: 'center', textColor: CLR.muted },
        1: { cellWidth: 68, fontStyle: 'bold' },
        2: { cellWidth: 38, textColor: CLR.slate },
        3: { cellWidth: 18, halign: 'center' },
        4: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
        5: { cellWidth: 18, halign: 'center' },
        6: { cellWidth: 18, halign: 'center' },
        7: { cellWidth: 18, halign: 'center' },
        8: { cellWidth: 62 },
      },
      didParseCell: data => {
        if (data.section === 'head' && (data.column.index === 1 || data.column.index === 2 || data.column.index === 8)) {
          data.cell.styles.halign = 'left';
        }
        if (data.section === 'foot' && data.column.index >= 3 && data.column.index <= 7) {
          data.cell.styles.halign = 'center';
        }
        if (data.section === 'body') {
          const val = Number(data.cell.raw || 0);
          if (data.column.index === 5 && val > 0) {
            data.cell.styles.textColor = CLR.belumInk;
            data.cell.styles.fontStyle = 'bold';
          } else if (data.column.index === 6 && val > 0) {
            data.cell.styles.textColor = CLR.prosesInk;
            data.cell.styles.fontStyle = 'bold';
          } else if (data.column.index === 7 && val > 0) {
            data.cell.styles.textColor = CLR.selesaiInk;
            data.cell.styles.fontStyle = 'bold';
          } else if (data.column.index === 8) {
            data.cell.text = [];
          }
        }
      },
      didDrawCell: data => {
        if (data.section !== 'body' || data.column.index !== 8) return;
        const row = companySummary[data.row.index];
        if (!row) return;

        const pct = row.progressPct;
        const barX = data.cell.x + 2.2;
        const barY = data.cell.y + data.cell.height / 2 - 1.1;
        const barW = 24;
        const barH = 2.2;

        doc.setFillColor(226, 232, 240);
        doc.rect(barX, barY, barW, barH, 'F');
        if (pct > 0) {
          doc.setFillColor(...(pct === 100 ? CLR.selesaiInk : CLR.prosesInk));
          doc.rect(barX, barY, (pct / 100) * barW, barH, 'F');
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(...(pct === 100 ? CLR.selesaiInk : CLR.ink));
        doc.text(`${pct}%`, barX + barW + 2.5, data.cell.y + data.cell.height / 2 + 1);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(...CLR.muted);
        const updStr = formatShortIndoDate(row.latestUpdate);
        doc.text(updStr, data.cell.x + data.cell.width - 2.2 - doc.getTextWidth(updStr), data.cell.y + data.cell.height / 2 + 1);
      },
    });

    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY) + 8;
  }

  // ── 5. BLOK PENGESAHAN RESMI (OPSIONAL) ──────────────────────────────────
  if (includeSignatureBlock) {
    if (cursorY > PAGE_H - 42) {
      doc.addPage();
      cursorY = 24;
    }

    const sigY = cursorY + 2;
    const leftX = MARGIN_X + 18;
    const rightX = PAGE_W - MARGIN_X - 72;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...CLR.slate);
    doc.text('Disiapkan oleh,', leftX, sigY);
    doc.text('Divisi Operasional & Teknik', leftX, sigY + 4.2);

    doc.text(`Bandung, ${dateLong}`, rightX, sigY);
    doc.text('Mengetahui, PT Aksara Riksa Perdana', rightX, sigY + 4.2);

    // Ruang tanda tangan rapi
    doc.setDrawColor(...CLR.line);
    doc.setLineWidth(0.25);
    doc.line(leftX, sigY + 21.5, leftX + 54, sigY + 21.5);
    doc.line(rightX, sigY + 21.5, rightX + 60, sigY + 21.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...CLR.ink);
    doc.text(cleanPreparer, leftX, sigY + 25.5);
    doc.text('Habsi Gufira Pradana, S.AP.', rightX, sigY + 25.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...CLR.muted);
    doc.text('PIC / Admin Operasional', leftX, sigY + 29.2);
    doc.text('Direktur', rightX, sigY + 29.2);
  }

  // ── 6. RUNNING HEADER (HALAMAN 2+) & FOOTER RESMI DI SEMUA HALAMAN ───────
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);

    if (p >= 2) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...CLR.ink);
      doc.text('PT AKSARA RIKSA PERDANA', MARGIN_X, 10.2);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...CLR.muted);
      const runRight = `${reportTitle}  |  ${dateLong}`;
      doc.text(runRight, PAGE_W - MARGIN_X - doc.getTextWidth(runRight), 10.2);

      doc.setDrawColor(...CLR.line);
      doc.setLineWidth(0.25);
      doc.line(MARGIN_X, 12.2, PAGE_W - MARGIN_X, 12.2);
    }

    // Footer bawah halaman (tanpa label "AI" — bersih layaknya dokumen manajemen korporat)
    doc.setDrawColor(...CLR.line);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_X, PAGE_H - 11.5, PAGE_W - MARGIN_X, PAGE_H - 11.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...CLR.muted);
    doc.text('Dokumen Internal Operasional - PT Aksara Riksa Perdana', MARGIN_X, PAGE_H - 7.5);

    const centerText = `Per ${dateLong} (${cleanScope})`;
    doc.text(centerText, (PAGE_W - doc.getTextWidth(centerText)) / 2, PAGE_H - 7.5);

    const pageStr = `Halaman ${p} dari ${pageCount}`;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...CLR.slate);
    doc.text(pageStr, PAGE_W - MARGIN_X - doc.getTextWidth(pageStr), PAGE_H - 7.5);
  }

  const suffix = layout === 'executive' ? 'Ringkasan_Eksekutif' : layout === 'detail' ? 'Daftar_Rinci' : 'Laporan_Lengkap';
  const fileName = `Laporan_Kendala_Revisi_ARP_${suffix}_${todayIso}.pdf`;

  if (returnBufferOnly) {
    const ab = doc.output('arraybuffer');
    return { fileName, pageCount, buffer: new Uint8Array(ab) };
  }

  doc.save(fileName);
  return { fileName, pageCount };
}
