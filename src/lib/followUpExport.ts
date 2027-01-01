/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Laporan Manajemen Modul Follow Up Klien (PDF Bersih & Rekap WhatsApp):
 * - Membantu manajemen memantau aktivitas bulanan, konversi Deal, retensi siklus klien,
 *   serta evaluasi alasan klien tidak lanjut sebagai titik ukur kualitas layanan PT Aksara Riksa Perdana.
 */

import type { ComputedClientRow, FollowUpMonthlySummary } from '../types/followup';
import { formatShortIndoDate } from './followUpEngine';

/**
 * Buat teks rekap rapi siap kirim ke WhatsApp Manajemen.
 */
export function buildFollowUpWhatsappSummary(
  summary: FollowUpMonthlySummary,
  priorityRows: ComputedClientRow[]
): string {
  const lines: string[] = [];
  lines.push(`*LAPORAN FOLLOW UP KLIEN — ${summary.monthLabel.toUpperCase()}*`);
  lines.push(`PT Aksara Riksa Perdana`);
  lines.push('');
  lines.push(`📊 *Ringkasan Aktivitas ${summary.monthLabel}:*`);
  lines.push(`• Klien Dihubungi (Unik): *${summary.klienDihubungi} klien*`);
  lines.push(`• Total Aktivitas Follow Up: *${summary.totalFu} kali*`);
  lines.push(`• Deal Baru: *${summary.dealBaru} klien*`);
  lines.push(`• Tidak Lanjut: *${summary.tidakLanjut} klien*`);
  lines.push(`• Retensi Siklus Klien Terjaga: *${summary.retensiSiklusPct}%* (${summary.sudahFuSiklusIni} klien siklus aktif sudah di-FU)`);
  lines.push('');
  lines.push(`🎯 *Status Tindak Lanjut Saat Ini (${summary.totalKlien} Total Klien):*`);
  lines.push(`• Jadwal FU Hari Ini: *${summary.jadwalHariIni}*`);
  lines.push(`• Telat FU: *${summary.telatFu}*`);
  lines.push(`• Waktunya Reach-Out: *${summary.waktunyaReachout}*`);
  lines.push(`• Lewat Jatuh Tempo (Belum Di-FU): *${summary.lewatJatuhTempo}*`);

  if (summary.stageCounts.length > 0) {
    lines.push('');
    lines.push(`📌 *Posisi Klien per Tahap:*`);
    summary.stageCounts.forEach((s) => {
      lines.push(`• ${s.stage}: ${s.count}`);
    });
  }

  if (summary.tidakLanjutDetails.length > 0) {
    lines.push('');
    lines.push(`⚠️ *Evaluasi Klien Tidak Lanjut (${summary.monthLabel}):*`);
    summary.tidakLanjutDetails.slice(0, 6).forEach((d, idx) => {
      const note = [d.isi, d.catatan].filter(Boolean).join(' — ') || 'Belum ada keterangan';
      lines.push(`${idx + 1}. ${d.clientName} (${formatShortIndoDate(d.date)}): ${note}`);
    });
  }

  const topAction = priorityRows.filter((r) => r.perluTindakan).slice(0, 8);
  if (topAction.length > 0) {
    lines.push('');
    lines.push(`🔔 *Prioritas Tindak Lanjut Terdekat:*`);
    topAction.forEach((r, idx) => {
      const tag = r.isJadwalHariIni
        ? 'Hari Ini'
        : r.isTelatFu
          ? `Telat ${r.telatHari} hr`
          : r.statusReachout;
      lines.push(`${idx + 1}. ${r.client.client_name} [${tag}]${r.client.pic_name ? ` — PIC: ${r.client.pic_name}` : ''}`);
    });
  }

  return lines.join('\n');
}

/**
 * Ekspor Laporan Bulanan Manajemen ke PDF bersih tanpa watermark & tanpa underscore di nama file.
 */
export async function exportFollowUpMonthlyPdf(
  summary: FollowUpMonthlySummary,
  rows: ComputedClientRow[],
  generatedBy: string
): Promise<string> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 16;

  // Kop & Judul Korporat Tenang
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text('PT AKSARA RIKSA PERDANA', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Laporan Follow Up, Retensi & Kualitas Layanan Klien', margin, y + 5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(4, 120, 87);
  const periodTitle = summary.monthLabel.toUpperCase();
  doc.text(periodTitle, pageW - margin - doc.getTextWidth(periodTitle), y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  const subMeta = `Disusun oleh: ${generatedBy || 'Tim Admin'}`;
  doc.text(subMeta, pageW - margin - doc.getTextWidth(subMeta), y + 5);

  y += 9;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(margin, y, pageW - margin, y);
  y += 6;

  // 4 Kartu KPI Bulanan
  const kpiW = (pageW - margin * 2 - 9) / 4;
  const kpis = [
    { label: 'KLIEN DIHUBUNGI', val: String(summary.klienDihubungi), sub: 'klien unik' },
    { label: 'TOTAL AKTIVITAS FU', val: String(summary.totalFu), sub: 'catatan FU' },
    { label: 'DEAL BARU', val: String(summary.dealBaru), sub: 'klien deal' },
    { label: 'RETENSI SIKLUS', val: `${summary.retensiSiklusPct}%`, sub: `${summary.tidakLanjut} tidak lanjut` },
  ];

  kpis.forEach((k, i) => {
    const x = margin + i * (kpiW + 3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, kpiW, 18, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(k.label, x + 3, y + 5);

    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(k.val, x + 3, y + 11.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(k.sub, x + 3, y + 15.8);
  });

  y += 24;

  // Tabel 1: Tren 6 Bulan & Posisi Tahap
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Tren Aktivitas Follow Up (6 Bulan Terakhir)', margin, y);
  y += 2.5;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Bulan', 'Klien Dihubungi', 'Total FU', 'Deal Baru', 'Tidak Lanjut']],
    body: summary.trend6Months.map((t) => [
      t.label,
      `${t.klienUnik} klien`,
      `${t.totalFu} FU`,
      `${t.dealBaru}`,
      `${t.tidakLanjut}`,
    ]),
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [30, 41, 59] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  y = ((doc as any).lastAutoTable?.finalY || y) + 7;

  // Tabel 2: Posisi Klien per Tahap & Status Tindakan
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`2. Posisi Seluruh Klien (${summary.totalKlien} Klien) & Status Tindakan`, margin, y);
  y += 2.5;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Tahap Saat Ini', 'Jumlah Klien', 'Persentase']],
    body: summary.stageCounts.map((s) => [
      s.stage,
      String(s.count),
      summary.totalKlien > 0 ? `${Math.round((s.count / summary.totalKlien) * 100)}%` : '0%',
    ]),
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [30, 41, 59] },
    headStyles: { fillColor: [4, 120, 87], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  y = ((doc as any).lastAutoTable?.finalY || y) + 7;

  // Tabel 3: Evaluasi Klien Tidak Lanjut (bila ada)
  if (summary.tidakLanjutDetails.length > 0) {
    if (y > 240) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(190, 18, 60);
    doc.text(`3. Evaluasi Klien Tidak Lanjut — ${summary.monthLabel}`, margin, y);
    y += 2.5;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Tanggal', 'Klien', 'Keterangan / Alasan', 'PIC']],
      body: summary.tidakLanjutDetails.map((d) => [
        formatShortIndoDate(d.date),
        d.clientName,
        [d.isi, d.catatan].filter(Boolean).join(' — ') || '-',
        d.picInternal || '-',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [190, 18, 60], textColor: [255, 255, 255], fontStyle: 'bold' },
    });
    y = ((doc as any).lastAutoTable?.finalY || y) + 7;
  }

  // Tabel 4: Daftar Prioritas Tindak Lanjut (maks 35 baris paling mendesak)
  const urgentRows = rows.filter((r) => r.perluTindakan).slice(0, 35);
  if (urgentRows.length > 0) {
    if (y > 235) {
      doc.addPage();
      y = 16;
    }
    const sectionNo = summary.tidakLanjutDetails.length > 0 ? 4 : 3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `${sectionNo}. Daftar Klien Perlu Tindakan Prioritas (Menampilkan ${urgentRows.length} teratas)`,
      margin,
      y
    );
    y += 2.5;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Klien', 'PIC', 'Status', 'Prioritas', 'FU Terakhir / Batas']],
      body: urgentRows.map((r) => [
        `${r.client.client_name}${r.client.kode_klien ? ` (${r.client.kode_klien})` : ''}`,
        r.client.pic_name || '-',
        r.statusSaatIni,
        r.isJadwalHariIni
          ? 'Jadwal Hari Ini'
          : r.isTelatFu
            ? `Telat ${r.telatHari} hr`
            : r.statusReachout,
        r.batasFu
          ? `Batas: ${formatShortIndoDate(r.batasFu)}`
          : r.jatuhTempo
            ? `Jth Tempo: ${formatShortIndoDate(r.jatuhTempo)}`
            : '-',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
  }

  // Footer halaman
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `AksaraSync AI · Follow Up Klien · Hal ${p} / ${pageCount}`,
      pageW - margin,
      doc.internal.pageSize.getHeight() - 8,
      { align: 'right' }
    );
  }

  const cleanMonth = summary.monthLabel.replace(/[_/\\?%*:|"<>]/g, ' ').replace(/\s+/g, ' ').trim();
  const fileName = `Laporan Follow Up Klien ${cleanMonth}.pdf`;
  doc.save(fileName);
  return fileName;
}
