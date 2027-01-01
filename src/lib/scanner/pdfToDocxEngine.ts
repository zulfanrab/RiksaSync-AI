/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * High-Fidelity Client-Side PDF -> Word (.docx) Reconstruction Engine v2:
 * - Memisahkan lapisan grafis non-teks (Kop Surat, Logo, Watermark, Garis, Shading Tabel, TTD/Stempel, Footer)
 *   dengan menekan fillText/strokeText langsung pada Canvas 2D (aman lintas browser) sambil merekam warna teks asli!
 * - Mendeteksi Tabel ber-border secara presisi dari kanvas non-teks -> merekonstruksi `<w:tbl>` Microsoft Word ASLI
 *   lengkap dengan garis border, warna shading header/sel (disampling langsung dari piksel kanvas!), lebar kolom presisi,
 *   alignment sel, dan teks 100% bisa diedit!
 * - Menyematkan Kop Surat, TTD/Stempel, Footer, dan Watermark sebagai PNG tajam (inline untuk gambar mandiri &
 *   `<wp:anchor behindDoc="1">` transparan untuk watermark/latar belakang di balik teks).
 * - Mengukur font asli (Times New Roman / Arial / Calibri / Courier), ukuran, bold/italic, warna teks, alignment
 *   (kiri/tengah/blok TTD kanan), dan posisi `<w:tabs>` presisi agar titik dua (`:`) sejajar rapi.
 */

import PizZip from 'pizzip';
import { getPdfJs } from './pdfTools';

function escapeXml(str: string): string {
  const cleaned = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    clamp(r).toString(16).padStart(2, '0') +
    clamp(g).toString(16).padStart(2, '0') +
    clamp(b).toString(16).padStart(2, '0')
  ).toUpperCase();
}

function mapPdfFontToWordFont(rawFontName: string, defaultFont: string): string {
  const f = (rawFontName || '').toLowerCase();
  if (/times|serif|caladea|georgia|cambria|garamond|palatino|tinos|liberationserif/.test(f)) {
    return 'Times New Roman';
  }
  if (/courier|mono|consolas|menlo|dejavusansmono/.test(f)) {
    return 'Courier New';
  }
  if (/calibri|carlito/.test(f)) {
    return 'Calibri';
  }
  if (/arial|helvetica|roboto|sans|tahoma|verdana|segoe|inter|liberationsans|arimo/.test(f)) {
    return 'Arial';
  }
  return defaultFont;
}

/**
 * Parse warna CSS (`#rrggbb`, `#rgb`, `rgb(r, g, b)`, `rgba(...)`) ke hex 6-digit uppercase.
 */
function parseCssColorToHex(style: unknown): string | null {
  if (typeof style !== 'string') return null;
  const s = style.trim().toLowerCase();
  if (s.startsWith('#')) {
    if (s.length === 7) return s.slice(1).toUpperCase();
    if (s.length === 4) {
      return (s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
    }
    return null;
  }
  const m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (m) {
    return rgbToHex(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  return null;
}

function hexLuminance(hex: string): number {
  if (!hex || hex.length !== 6) return 255;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

interface PaintedTextColorSample {
  xPt: number;
  yPt: number;
  colorHex: string;
}

/**
 * Menjalankan callback render pdf.js dengan `fillText` & `strokeText` ditekan langsung pada
 * instance `CanvasRenderingContext2D` (aman di Chrome, Firefox, Android WebView, & iOS Safari
 * tanpa Proxy overhead), sekaligus merekam warna teks asli (`ctx.fillStyle`) pada koordinatnya!
 */
async function renderNonTextLayerAndSampleTextColors(
  ctx: CanvasRenderingContext2D,
  scale: number,
  renderFn: () => Promise<void>
): Promise<PaintedTextColorSample[]> {
  const samples: PaintedTextColorSample[] = [];
  const origFillText = ctx.fillText;
  const origStrokeText = ctx.strokeText;

  const recordSample = (x: number, y: number, styleVal: unknown) => {
    if (samples.length >= 6000) return;
    const hex = parseCssColorToHex(styleVal);
    if (!hex || hex === '000000') return;
    try {
      const mat = ctx.getTransform();
      const tx = mat.a * x + mat.c * y + mat.e;
      const ty = mat.b * x + mat.d * y + mat.f;
      samples.push({ xPt: tx / scale, yPt: ty / scale, colorHex: hex });
    } catch {
      // Abaikan bila getTransform tidak tersedia
    }
  };

  try {
    (ctx as any).fillText = function (_text: string, x: number, y: number) {
      recordSample(x, y, ctx.fillStyle);
    };
    (ctx as any).strokeText = function (_text: string, x: number, y: number) {
      recordSample(x, y, ctx.strokeStyle);
    };
    await renderFn();
  } finally {
    ctx.fillText = origFillText;
    ctx.strokeText = origStrokeText;
  }

  return samples;
}

export interface TextRunPt {
  text: string;
  /** X kiri dalam PDF pt (origin kiri-atas halaman!) */
  x: number;
  /** Y baseline dari atas halaman dalam PDF pt */
  yTop: number;
  width: number;
  height: number;
  fontSize: number;
  fontFamily: string;
  bold: boolean;
  italic: boolean;
  colorHex?: string;
}

export interface VisualLinePt {
  yTop: number;
  yBottom: number;
  minX: number;
  maxX: number;
  fontSize: number;
  runs: TextRunPt[];
}

export interface DetectedTableGrid {
  /** Koordinat dalam piksel kanvas non-teks */
  x0Px: number;
  y0Px: number;
  x1Px: number;
  y1Px: number;
  colXsPx: number[];
  rowYsPx: number[];
  /** Koordinat dalam PDF pt (origin kiri-atas) */
  x0Pt: number;
  y0Pt: number;
  x1Pt: number;
  y1Pt: number;
  colXsPt: number[];
  rowYsPt: number[];
  /** Warna latar hex per sel [row][col] (null = putih/transparan) */
  cellFills: Array<Array<string | null>>;
  /** Ada atau tidaknya sekat vertikal kanan sel [row][col] (untuk deteksi merged cell / gridSpan) */
  cellHasRightBorder: Array<Array<boolean>>;
}

interface HorizontalSeg {
  y: number;
  x0: number;
  x1: number;
}

interface VerticalSeg {
  x: number;
  y0: number;
  y1: number;
}

function isDarkStrokePixel(data: Uint8ClampedArray, offset: number): boolean {
  const a = data[offset + 3];
  if (a < 80) return false;
  const r = data[offset];
  const g = data[offset + 1];
  const b = data[offset + 2];
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum < 212;
}

function isNonWhitePixel(data: Uint8ClampedArray, offset: number): boolean {
  const a = data[offset + 3];
  if (a < 18) return false;
  const r = data[offset];
  const g = data[offset + 1];
  const b = data[offset + 2];
  return r < 249 || g < 249 || b < 249;
}

/**
 * Mendeteksi tabel ber-border (beserta kolom, baris, & warna shading tiap sel) langsung dari
 * kanvas grafis non-teks. Bekerja untuk tabel Word, Excel, LibreOffice, maupun PDF bisnis lainnya.
 */
export function detectTablesOnNonTextImageData(
  imgData: ImageData,
  scale: number,
  textRuns: TextRunPt[]
): DetectedTableGrid[] {
  const { width: w, height: h, data } = imgData;
  const minHorizLen = Math.max(80, Math.round(w * 0.24));
  const minVertLen = Math.max(16, Math.round(11 * scale));

  // 1. Cari segmen garis horizontal gelap
  const rawHoriz: HorizontalSeg[] = [];
  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    let runStart = -1;
    let gapAllowance = 0;

    for (let x = 0; x < w; x++) {
      const dark = isDarkStrokePixel(data, rowOff + x * 4);
      if (dark) {
        if (runStart === -1) runStart = x;
        gapAllowance = 0;
      } else if (runStart !== -1) {
        gapAllowance++;
        if (gapAllowance > 2) {
          const endX = x - gapAllowance;
          if (endX - runStart + 1 >= minHorizLen) {
            rawHoriz.push({ y, x0: runStart, x1: endX });
          }
          runStart = -1;
          gapAllowance = 0;
        }
      }
    }
    if (runStart !== -1) {
      const endX = w - 1 - gapAllowance;
      if (endX - runStart + 1 >= minHorizLen) {
        rawHoriz.push({ y, x0: runStart, x1: endX });
      }
    }
  }

  // Gabungkan garis horizontal yang bertumpuk:
  // - Ketebalan 1–7 px = 1 garis border (ambil titik tengah)
  // - Ketebalan > 7 px = blok header gelap solid (ambil HANYA batas atas & batas bawah, cegah baris palsu!)
  interface HorizBand {
    yStart: number;
    yEnd: number;
    x0: number;
    x1: number;
  }
  const horizBands: HorizBand[] = [];
  for (const seg of rawHoriz) {
    const match = horizBands.find(
      (b) =>
        seg.y <= b.yEnd + 2 &&
        seg.y >= b.yStart - 2 &&
        Math.abs(b.x0 - seg.x0) <= 14 &&
        Math.abs(b.x1 - seg.x1) <= 14
    );
    if (match) {
      match.yStart = Math.min(match.yStart, seg.y);
      match.yEnd = Math.max(match.yEnd, seg.y);
      match.x0 = Math.min(match.x0, seg.x0);
      match.x1 = Math.max(match.x1, seg.x1);
    } else {
      horizBands.push({ yStart: seg.y, yEnd: seg.y, x0: seg.x0, x1: seg.x1 });
    }
  }

  const mergedHoriz: HorizontalSeg[] = [];
  for (const b of horizBands) {
    const thickness = b.yEnd - b.yStart + 1;
    if (thickness <= 7) {
      mergedHoriz.push({ y: Math.round((b.yStart + b.yEnd) * 0.5), x0: b.x0, x1: b.x1 });
    } else {
      mergedHoriz.push({ y: b.yStart, x0: b.x0, x1: b.x1 });
      mergedHoriz.push({ y: b.yEnd, x0: b.x0, x1: b.x1 });
    }
  }

  if (mergedHoriz.length < 2) return [];

  // 2. Cari segmen garis vertikal gelap
  const rawVert: VerticalSeg[] = [];
  for (let x = 0; x < w; x++) {
    let runStart = -1;
    let gapAllowance = 0;

    for (let y = 0; y < h; y++) {
      const dark = isDarkStrokePixel(data, (y * w + x) * 4);
      if (dark) {
        if (runStart === -1) runStart = y;
        gapAllowance = 0;
      } else if (runStart !== -1) {
        gapAllowance++;
        if (gapAllowance > 2) {
          const endY = y - gapAllowance;
          if (endY - runStart + 1 >= minVertLen) {
            rawVert.push({ x, y0: runStart, y1: endY });
          }
          runStart = -1;
          gapAllowance = 0;
        }
      }
    }
    if (runStart !== -1) {
      const endY = h - 1 - gapAllowance;
      if (endY - runStart + 1 >= minVertLen) {
        rawVert.push({ x, y0: runStart, y1: endY });
      }
    }
  }

  interface VertBand {
    xStart: number;
    xEnd: number;
    y0: number;
    y1: number;
  }
  const vertBands: VertBand[] = [];
  for (const seg of rawVert) {
    const match = vertBands.find(
      (b) =>
        seg.x <= b.xEnd + 2 &&
        seg.x >= b.xStart - 2 &&
        Math.abs(b.y0 - seg.y0) <= 14 &&
        Math.abs(b.y1 - seg.y1) <= 14
    );
    if (match) {
      match.xStart = Math.min(match.xStart, seg.x);
      match.xEnd = Math.max(match.xEnd, seg.x);
      match.y0 = Math.min(match.y0, seg.y0);
      match.y1 = Math.max(match.y1, seg.y1);
    } else {
      vertBands.push({ xStart: seg.x, xEnd: seg.x, y0: seg.y0, y1: seg.y1 });
    }
  }

  const mergedVert: VerticalSeg[] = [];
  for (const b of vertBands) {
    const thickness = b.xEnd - b.xStart + 1;
    if (thickness <= 7) {
      mergedVert.push({ x: Math.round((b.xStart + b.xEnd) * 0.5), y0: b.y0, y1: b.y1 });
    } else {
      mergedVert.push({ x: b.xStart, y0: b.y0, y1: b.y1 });
      mergedVert.push({ x: b.xEnd, y0: b.y0, y1: b.y1 });
    }
  }

  if (mergedVert.length < 2) return [];

  // 3. Kelompokkan garis horizontal yang saling berbagi rentang X dan terhubung oleh >= 2 garis vertikal
  mergedHoriz.sort((a, b) => a.y - b.y);
  const usedH = new Set<number>();
  const tables: DetectedTableGrid[] = [];

  for (let i = 0; i < mergedHoriz.length; i++) {
    if (usedH.has(i)) continue;
    const base = mergedHoriz[i];
    const groupIndices = [i];

    for (let j = i + 1; j < mergedHoriz.length; j++) {
      if (usedH.has(j)) continue;
      const cand = mergedHoriz[j];
      const overlapX = Math.min(base.x1, cand.x1) - Math.max(base.x0, cand.x0);
      const baseLen = Math.max(1, base.x1 - base.x0);
      const candLen = Math.max(1, cand.x1 - cand.x0);
      if (overlapX / Math.min(baseLen, candLen) < 0.8) continue;

      const prevY = mergedHoriz[groupIndices[groupIndices.length - 1]].y;
      // Cek ada minimal 2 garis vertikal yang menjembatani prevY .. cand.y
      const bridgingVerts = mergedVert.filter(
        (v) =>
          v.x >= Math.min(base.x0, cand.x0) - 10 &&
          v.x <= Math.max(base.x1, cand.x1) + 10 &&
          v.y0 <= prevY + 8 &&
          v.y1 >= cand.y - 8
      );
      if (bridgingVerts.length >= 2) {
        groupIndices.push(j);
      }
    }

    if (groupIndices.length < 2) continue;
    groupIndices.forEach((idx) => usedH.add(idx));

    const groupH = groupIndices.map((idx) => mergedHoriz[idx]);
    const x0Px = Math.min(...groupH.map((g) => g.x0));
    const x1Px = Math.max(...groupH.map((g) => g.x1));
    const y0Px = groupH[0].y;
    const y1Px = groupH[groupH.length - 1].y;
    const tableHeight = y1Px - y0Px;
    if (tableHeight < minVertLen) continue;

    // Kumpulkan koordinat baris unik (jarak minimal 10px)
    const rowYsPx: number[] = [];
    for (const g of groupH) {
      if (rowYsPx.length === 0 || g.y - rowYsPx[rowYsPx.length - 1] >= 10) {
        rowYsPx.push(g.y);
      }
    }
    if (rowYsPx.length < 2) continue;

    // Kumpulkan pembatas kolom dari garis vertikal yang melintasi minimal 40% tinggi tabel
    const rawCols = mergedVert
      .filter(
        (v) =>
          v.x >= x0Px - 8 &&
          v.x <= x1Px + 8 &&
          Math.min(v.y1, y1Px) - Math.max(v.y0, y0Px) >= tableHeight * 0.4
      )
      .map((v) => v.x);
    rawCols.push(x0Px, x1Px);
    rawCols.sort((a, b) => a - b);

    const colXsPx: number[] = [];
    for (const cx of rawCols) {
      if (colXsPx.length === 0 || cx - colXsPx[colXsPx.length - 1] >= 14) {
        colXsPx.push(cx);
      }
    }
    if (colXsPx.length < 2) continue;

    const x0Pt = x0Px / scale;
    const y0Pt = y0Px / scale;
    const x1Pt = x1Px / scale;
    const y1Pt = y1Px / scale;

    // Pastikan ada minimal 1 teks di dalam kotak tabel agar logo/dekorasi kotak tidak dianggap tabel
    const runsInside = textRuns.filter((r) => {
      const cx = r.x + Math.max(1, r.width) * 0.5;
      const cy = r.yTop + Math.max(2, r.height) * 0.5;
      return cx >= x0Pt - 4 && cx <= x1Pt + 4 && cy >= y0Pt - 4 && cy <= y1Pt + 4;
    });
    if (runsInside.length === 0) continue;

    // Sampling warna shading (latar sel) langsung dari piksel interior tiap sel!
    // Karena sy0..sy1 dan sx0..sx1 sudah diberi inset 5px dari border, piksel gelap interior
    // (mis. header biru tua/hijau tua) ikut terbaca secara akurat!
    const cellFills: Array<Array<string | null>> = [];
    const cellHasRightBorder: Array<Array<boolean>> = [];
    for (let r = 0; r < rowYsPx.length - 1; r++) {
      const rowFills: Array<string | null> = [];
      const rowRightBorders: boolean[] = [];
      const sy0 = Math.min(h - 1, Math.round(rowYsPx[r] + 5));
      const sy1 = Math.max(sy0 + 1, Math.round(rowYsPx[r + 1] - 5));
      for (let c = 0; c < colXsPx.length - 1; c++) {
        const sx0 = Math.min(w - 1, Math.round(colXsPx[c] + 5));
        const sx1 = Math.max(sx0 + 1, Math.round(colXsPx[c + 1] - 5));

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        const stepX = Math.max(1, Math.floor((sx1 - sx0) / 14));
        const stepY = Math.max(1, Math.floor((sy1 - sy0) / 6));

        for (let py = sy0; py < sy1; py += stepY) {
          for (let px = sx0; px < sx1; px += stepX) {
            const o = (py * w + px) * 4;
            rSum += data[o];
            gSum += data[o + 1];
            bSum += data[o + 2];
            count++;
          }
        }

        let fillHex: string | null = null;
        if (count > 0) {
          const avgR = rSum / count;
          const avgG = gSum / count;
          const avgB = bSum / count;
          if (avgR < 247 || avgG < 247 || avgB < 247) {
            fillHex = rgbToHex(avgR, avgG, avgB);
          }
        }
        rowFills.push(fillHex);

        // Deteksi sekat vertikal kanan sel untuk mendukung merged cells (colSpan/gridSpan)
        if (c === colXsPx.length - 2) {
          rowRightBorders.push(true);
        } else if (fillHex && hexLuminance(fillHex) < 195) {
          // Untuk sel gelap solid, pertahankan kolom apa adanya agar tidak salah gabung
          rowRightBorders.push(true);
        } else {
          const seamX = Math.round(colXsPx[c + 1]);
          let seamHits = 0;
          let seamSamples = 0;
          for (let py = sy0; py < sy1; py += 2) {
            seamSamples++;
            let hit = false;
            for (let dx = -3; dx <= 3; dx++) {
              const px = seamX + dx;
              if (px < 0 || px >= w) continue;
              if (isDarkStrokePixel(data, (py * w + px) * 4)) {
                hit = true;
                break;
              }
            }
            if (hit) seamHits++;
          }
          rowRightBorders.push(seamSamples === 0 || seamHits / seamSamples >= 0.32);
        }
      }
      cellFills.push(rowFills);
      cellHasRightBorder.push(rowRightBorders);
    }

    tables.push({
      x0Px,
      y0Px,
      x1Px,
      y1Px,
      colXsPx,
      rowYsPx,
      x0Pt,
      y0Pt,
      x1Pt,
      y1Pt,
      colXsPt: colXsPx.map((v) => v / scale),
      rowYsPt: rowYsPx.map((v) => v / scale),
      cellFills,
      cellHasRightBorder,
    });
  }

  return tables.sort((a, b) => a.y0Pt - b.y0Pt);
}

/**
 * Mengelompokkan text runs menjadi baris visual berdasarkan koordinat Y (dari atas ke bawah).
 */
function groupRunsIntoLines(runs: TextRunPt[]): VisualLinePt[] {
  if (runs.length === 0) return [];
  const sorted = [...runs].sort((a, b) =>
    Math.abs(a.yTop - b.yTop) > 2.2 ? a.yTop - b.yTop : a.x - b.x
  );
  const lines: VisualLinePt[] = [];

  for (const r of sorted) {
    let target: VisualLinePt | null = null;
    for (let k = lines.length - 1; k >= Math.max(0, lines.length - 5); k--) {
      const tol = Math.max(3.2, Math.max(lines[k].fontSize, r.fontSize) * 0.45);
      if (Math.abs(lines[k].yTop - r.yTop) <= tol) {
        target = lines[k];
        break;
      }
    }
    const rEndX = r.x + (r.width > 0 ? r.width : r.text.length * r.fontSize * 0.48);
    if (target) {
      target.runs.push(r);
      target.minX = Math.min(target.minX, r.x);
      target.maxX = Math.max(target.maxX, rEndX);
      target.yBottom = Math.max(target.yBottom, r.yTop + r.height);
      target.fontSize = Math.max(target.fontSize, r.fontSize);
    } else {
      lines.push({
        yTop: r.yTop,
        yBottom: r.yTop + r.height,
        minX: r.x,
        maxX: rEndX,
        fontSize: r.fontSize,
        runs: [r],
      });
    }
  }

  for (const l of lines) {
    l.runs.sort((a, b) => a.x - b.x);
  }
  lines.sort((a, b) => a.yTop - b.yTop);
  return lines;
}

function buildRunXml(run: TextRunPt, prefix = '', allowLightColorOnDarkBg = false): string {
  const halfPts = Math.max(14, Math.min(72, Math.round(run.fontSize * 2)));
  const fontEsc = escapeXml(run.fontFamily);
  let validColor = run.colorHex && run.colorHex !== '000000' ? run.colorHex : '';
  if (validColor && !allowLightColorOnDarkBg && hexLuminance(validColor) > 215) {
    validColor = '';
  }
  const colorTag = validColor ? `<w:color w:val="${validColor}"/>` : '';
  const rPr = `<w:rPr><w:rFonts w:ascii="${fontEsc}" w:hAnsi="${fontEsc}" w:cs="${fontEsc}" w:eastAsia="${fontEsc}"/>${
    run.bold ? '<w:b/><w:bCs/>' : ''
  }${run.italic ? '<w:i/><w:iCs/>' : ''}${colorTag}<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/></w:rPr>`;

  const safeText = escapeXml(prefix + run.text);
  if (!safeText) return '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${safeText}</w:t></w:r>`;
}

const LIST_MARKER_RE = /^(?:\d+\.|[a-z]\.|[•\-–—])$/i;

function buildLineRunsWithExactTabs(
  line: VisualLinePt,
  marginLeftPt: number,
  allowTabs: boolean,
  allowLightColorOnDarkBg = false
): { runXml: string; tabPositionsTwips: number[]; hasColonTab: boolean } {
  const parts: string[] = [];
  const tabPositionsTwips: number[] = [];
  let prevEndX: number | null = null;
  let prevTrimmed = '';
  let hasColonTab = false;

  for (let i = 0; i < line.runs.length; i++) {
    const run = line.runs[i];
    const trimmed = run.text.trim();
    let prefix = '';

    if (prevEndX !== null) {
      const gap = run.x - prevEndX;
      const isColonAnchor = trimmed.startsWith(':') && gap > Math.max(2.2, run.fontSize * 0.22);
      const isPostListMarker =
        i === 1 && LIST_MARKER_RE.test(prevTrimmed) && gap > Math.max(4, run.fontSize * 0.42);
      const isWideGap = gap > Math.max(10.5, run.fontSize * 1.25);

      if (allowTabs && (isColonAnchor || isPostListMarker || isWideGap)) {
        const tabPosTwips = Math.max(120, Math.round((run.x - marginLeftPt) * 20));
        tabPositionsTwips.push(tabPosTwips);
        if (isColonAnchor || trimmed.startsWith(':')) hasColonTab = true;
        const halfPts = Math.max(14, Math.min(72, Math.round(run.fontSize * 2)));
        const fontEsc = escapeXml(run.fontFamily);
        parts.push(
          `<w:r><w:rPr><w:rFonts w:ascii="${fontEsc}" w:hAnsi="${fontEsc}" w:cs="${fontEsc}"/><w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/></w:rPr><w:tab/></w:r>`
        );
      } else if (gap > run.fontSize * 0.16 && !run.text.startsWith(' ')) {
        prefix = ' ';
      }
    }
    const xml = buildRunXml(run, prefix, allowLightColorOnDarkBg);
    if (xml) parts.push(xml);

    const estW = run.width > 0 ? run.width : run.text.length * run.fontSize * 0.48;
    prevEndX = Math.max(prevEndX ?? 0, run.x + estW);
    prevTrimmed = trimmed;
  }

  return { runXml: parts.join(''), tabPositionsTwips, hasColonTab };
}

function buildTableWordXml(table: DetectedTableGrid, allRuns: TextRunPt[], marginLeftPt: number): string {
  const numRows = table.rowYsPt.length - 1;
  const numCols = table.colXsPt.length - 1;
  const colWidthsTwips: number[] = [];
  let totalWidthTwips = 0;

  for (let c = 0; c < numCols; c++) {
    const wTwips = Math.max(280, Math.round((table.colXsPt[c + 1] - table.colXsPt[c]) * 20));
    colWidthsTwips.push(wTwips);
    totalWidthTwips += wTwips;
  }

  const tblIndTwips = Math.max(0, Math.round((table.x0Pt - marginLeftPt) * 20));
  const gridColsXml = colWidthsTwips.map((w) => `<w:gridCol w:w="${w}"/>`).join('');

  const borderDef = '<w:top w:val="single" w:sz="4" w:space="0" w:color="333333"/><w:left w:val="single" w:sz="4" w:space="0" w:color="333333"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="333333"/><w:right w:val="single" w:sz="4" w:space="0" w:color="333333"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="333333"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="333333"/>';

  const rowXmls: string[] = [];

  for (let r = 0; r < numRows; r++) {
    const ry0 = table.rowYsPt[r];
    const ry1 = table.rowYsPt[r + 1];
    const cellXmls: string[] = [];

    let c = 0;
    while (c < numCols) {
      let span = 1;
      while (c + span < numCols && table.cellHasRightBorder[r]?.[c + span - 1] === false) {
        span++;
      }

      const cx0 = table.colXsPt[c];
      const cx1 = table.colXsPt[c + span];
      const cellW = cx1 - cx0;
      let cellWidthTwips = 0;
      for (let sc = c; sc < c + span; sc++) cellWidthTwips += colWidthsTwips[sc];

      const cellRuns = allRuns.filter((run) => {
        const rx = run.x + Math.max(1, run.width) * 0.5;
        const ry = run.yTop + Math.max(2, run.height) * 0.5;
        return rx >= cx0 - 2 && rx <= cx1 + 2 && ry >= ry0 - 2 && ry <= ry1 + 2;
      });

      const cellLines = groupRunsIntoLines(cellRuns);
      const fillHex = table.cellFills[r]?.[c] || null;
      const isDarkFill = Boolean(fillHex && hexLuminance(fillHex) < 155);
      const shdTag = fillHex ? `<w:shd w:val="clear" w:color="auto" w:fill="${fillHex}"/>` : '';
      const gridSpanTag = span > 1 ? `<w:gridSpan w:val="${span}"/>` : '';

      const pXmls: string[] = [];
      if (cellLines.length === 0) {
        pXmls.push('<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="220" w:lineRule="auto"/></w:pPr></w:p>');
      } else {
        for (const cl of cellLines) {
          const lineW = Math.max(1, cl.maxX - cl.minX);
          const leftGap = Math.max(0, cl.minX - cx0);
          const rightGap = Math.max(0, cx1 - cl.maxX);
          let jc = 'left';
          if (lineW < cellW * 0.85) {
            if (Math.abs(leftGap - rightGap) <= Math.max(6, cellW * 0.14) && leftGap > 3) {
              jc = 'center';
            } else if (rightGap < 8 && leftGap > cellW * 0.35) {
              jc = 'right';
            }
          }
          const { runXml } = buildLineRunsWithExactTabs(cl, cx0, false, isDarkFill);
          pXmls.push(
            `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="220" w:lineRule="auto"/><w:jc w:val="${jc}"/></w:pPr>${runXml}</w:p>`
          );
        }
      }

      cellXmls.push(
        `<w:tc><w:tcPr><w:tcW w:w="${cellWidthTwips}" w:type="dxa"/>${gridSpanTag}${shdTag}<w:tcMar><w:top w:w="45" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="45" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr>${pXmls.join('')}</w:tc>`
      );

      c += span;
    }

    rowXmls.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellXmls.join('')}</w:tr>`);
  }

  return `<w:tbl><w:tblPr><w:tblW w:w="${totalWidthTwips}" w:type="dxa"/>${
    tblIndTwips > 40 ? `<w:tblInd w:w="${tblIndTwips}" w:type="dxa"/>` : ''
  }<w:tblBorders>${borderDef}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${gridColsXml}</w:tblGrid>${rowXmls.join('')}</w:tbl>`;
}

interface StandaloneGraphicBand {
  y0Pt: number;
  y1Pt: number;
  x0Pt: number;
  x1Pt: number;
  x0Px: number;
  y0Px: number;
  x1Px: number;
  y1Px: number;
}

/**
 * Mencari pita grafis mandiri (mis. Kop Surat di atas, Tanda Tangan/Stempel, Foto/Diagram, atau Footer)
 * pada kanvas non-teks (setelah area tabel dimasking putih) yang TIDAK menimpa baris teks.
 */
function extractStandaloneGraphicBands(
  imgData: ImageData,
  scale: number,
  bodyLines: VisualLinePt[],
  tables: DetectedTableGrid[]
): StandaloneGraphicBand[] {
  const { width: w, height: h, data } = imgData;

  // Tandai baris Y yang terisi teks atau tabel
  const occupiedY = new Uint8Array(h);
  for (const l of bodyLines) {
    const py0 = Math.max(0, Math.floor((l.yTop - 1) * scale));
    const py1 = Math.min(h - 1, Math.ceil((l.yBottom + 1) * scale));
    for (let y = py0; y <= py1; y++) occupiedY[y] = 1;
  }
  for (const t of tables) {
    const py0 = Math.max(0, Math.floor(t.y0Px - 4));
    const py1 = Math.min(h - 1, Math.ceil(t.y1Px + 4));
    for (let y = py0; y <= py1; y++) occupiedY[y] = 1;
  }

  // Cari rentang vertikal non-putih yang bebas dari baris teks/tabel
  const rowHasInk = new Uint8Array(h);
  const rowMinX = new Int32Array(h).fill(w);
  const rowMaxX = new Int32Array(h).fill(-1);

  for (let y = 0; y < h; y++) {
    if (occupiedY[y]) continue;
    const rowOff = y * w * 4;
    let minX = w;
    let maxX = -1;
    let nonWhiteCount = 0;
    for (let x = 0; x < w; x++) {
      if (isNonWhitePixel(data, rowOff + x * 4)) {
        nonWhiteCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    if (nonWhiteCount >= 6) {
      rowHasInk[y] = 1;
      rowMinX[y] = minX;
      rowMaxX[y] = maxX;
    }
  }

  // Gabungkan baris berdekatan (gap maks 12px) menjadi blok grafis mandiri
  const bands: StandaloneGraphicBand[] = [];
  let y = 0;
  while (y < h) {
    if (!rowHasInk[y]) {
      y++;
      continue;
    }
    const y0 = y;
    let y1 = y;
    let minX = rowMinX[y];
    let maxX = rowMaxX[y];
    let gap = 0;

    y++;
    while (y < h) {
      if (occupiedY[y]) break;
      if (rowHasInk[y]) {
        y1 = y;
        if (rowMinX[y] < minX) minX = rowMinX[y];
        if (rowMaxX[y] > maxX) maxX = rowMaxX[y];
        gap = 0;
      } else {
        gap++;
        if (gap > Math.round(10 * scale)) break;
      }
      y++;
    }

    const bw = maxX - minX + 1;
    const bh = y1 - y0 + 1;
    // Abaikan bintik noise sangat kecil; terima garis kop tipis (lebar > 25% halaman) atau gambar/logo/TTD (>= 10pt)
    if ((bh >= Math.round(10 * scale) && bw >= Math.round(14 * scale)) || (bw >= w * 0.25 && bh >= 2)) {
      const pad = 3;
      const cx0 = Math.max(0, minX - pad);
      const cy0 = Math.max(0, y0 - pad);
      const cx1 = Math.min(w - 1, maxX + pad);
      const cy1 = Math.min(h - 1, y1 + pad);
      bands.push({
        x0Px: cx0,
        y0Px: cy0,
        x1Px: cx1,
        y1Px: cy1,
        x0Pt: cx0 / scale,
        y0Pt: cy0 / scale,
        x1Pt: cx1 / scale,
        y1Pt: cy1 / scale,
      });
    }
  }

  return bands;
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error('Gagal menghasilkan gambar PNG.'));
        return;
      }
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, 'image/png');
  });
}

function buildInlineImageParagraphXml(params: {
  rId: string;
  docPrId: number;
  fileName: string;
  widthPt: number;
  heightPt: number;
  jc: 'left' | 'center' | 'right';
  spaceBeforeTwips?: number;
  spaceAfterTwips?: number;
}): string {
  const { rId, docPrId, fileName, widthPt, heightPt, jc, spaceBeforeTwips = 0, spaceAfterTwips = 40 } = params;
  // 1 PDF pt = 12700 EMU
  const cx = Math.max(12700, Math.round(widthPt * 12700));
  const cy = Math.max(12700, Math.round(heightPt * 12700));
  return `<w:p><w:pPr><w:spacing w:before="${spaceBeforeTwips}" w:after="${spaceAfterTwips}" w:line="240" w:lineRule="auto"/><w:jc w:val="${jc}"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="${escapeXml(fileName)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${escapeXml(fileName)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

/**
 * Menyematkan lapisan grafis latar (watermark, border bingkai, logo kop di belakang teks)
 * sebagai gambar transparan `<wp:anchor behindDoc="1">` tepat di koordinat halaman (0, 0).
 */
function buildBehindPageOverlayRunXml(params: {
  rId: string;
  docPrId: number;
  fileName: string;
  pageWidthPt: number;
  pageHeightPt: number;
}): string {
  const { rId, docPrId, fileName, pageWidthPt, pageHeightPt } = params;
  const cx = Math.max(12700, Math.round(pageWidthPt * 12700));
  const cy = Math.max(12700, Math.round(pageHeightPt * 12700));
  return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251658240" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${docPrId}" name="${escapeXml(fileName)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${escapeXml(fileName)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
}

/**
 * Mengonversi PDF -> Word (.docx) secara lokal dengan rekonstruksi visual penuh:
 * Kop Surat, Tabel asli (border + shading), TTD/Stempel, Watermark/Latar, Footer, dan teks 100% bisa diedit!
 */
export async function convertPdfToDocxVisualLocal(
  pdfBlob: Blob,
  originalFileName = 'Dokumen.pdf',
  onProgress?: (pct: number, label: string) => void
): Promise<{
  blob: Blob;
  fileName: string;
  mode: 'editable-visual' | 'image-pages';
  pageCount: number;
  extractedChars: number;
  tablesCount: number;
  graphicsCount: number;
}> {
  const safeBase =
    originalFileName
      .replace(/\.pdf$/i, '')
      .replace(/[_<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Dokumen';
  const outFileName = `${safeBase}.docx`;

  const pdfjs = await getPdfJs();
  const rawData = new Uint8Array(await pdfBlob.arrayBuffer());
  const pdfDoc = await pdfjs.getDocument({
    data: rawData,
    useSystemFonts: true,
    isEvalSupported: false,
  }).promise;

  const mediaEntries: Array<{ rId: string; fileName: string; bytes: Uint8Array; ext: 'png' | 'jpeg' }> = [];
  let nextDocPrId = 100;
  let totalChars = 0;
  let totalTables = 0;
  let totalGraphics = 0;
  let firstPageW = 595.28;
  let firstPageH = 841.89;
  let dominantLeftMarginPt = 54;
  let dominantRightMarginPt = 54;

  const pageBodyChunks: string[] = [];
  const totalPages = Math.min(pdfDoc.numPages, 40);

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const pctBase = 8 + Math.round(((pageNum - 1) / Math.max(1, totalPages)) * 78);
      onProgress?.(pctBase, `Menganalisis kop, tabel & teks hal ${pageNum}/${totalPages}...`);
      await new Promise<void>((r) => requestAnimationFrame(() => r()));

      const page = await pdfDoc.getPage(pageNum);
      const canvas = document.createElement('canvas');

      try {
        const vp1 = page.getViewport({ scale: 1 });
        const pageW = Math.max(200, vp1.width);
        const pageH = Math.max(200, vp1.height);
        if (pageNum === 1) {
          firstPageW = pageW;
          firstPageH = pageH;
        }

        // 1. Ekstrak seluruh teks dengan koordinat persis (origin kiri-atas halaman!)
        const tc = await page.getTextContent();
        const styles = (tc.styles || {}) as Record<string, { fontFamily?: string }>;
        const runs: TextRunPt[] = [];

        // Tebak font dominan halaman terlebih dahulu
        let serifVotes = 0;
        let sansVotes = 0;
        for (const item of tc.items as any[]) {
          if (!item || typeof item.str !== 'string' || !item.str.trim()) continue;
          const fn = `${item.fontName || ''} ${styles[item.fontName]?.fontFamily || ''}`.toLowerCase();
          if (/times|serif|caladea|georgia|cambria/.test(fn)) serifVotes++;
          else if (/arial|helvetica|roboto|calibri|sans/.test(fn)) sansVotes++;
        }
        const defaultFont = serifVotes >= sansVotes ? 'Times New Roman' : 'Calibri';

        for (const item of tc.items as any[]) {
          if (!item || typeof item.str !== 'string') continue;
          const text = item.str;
          if (!text.trim()) continue;
          totalChars += text.trim().length;

          const tr = Array.isArray(item.transform) ? item.transform : [10, 0, 0, 10, 0, 0];
          const vpTr =
            pdfjs.Util && typeof pdfjs.Util.transform === 'function'
              ? pdfjs.Util.transform(vp1.transform, tr)
              : [tr[0], tr[1], tr[2], tr[3], Number(tr[4]) || 0, pageH - (Number(tr[5]) || 0)];
          const fontSize = Math.max(
            6,
            Math.min(42, Math.hypot(vpTr[0], vpTr[1]) || Math.hypot(vpTr[2], vpTr[3]) || 10)
          );
          const xPt = Math.max(0, Number(vpTr[4]) || 0);
          const yBaselinePt = Number(vpTr[5]) || 0;
          const yTopPt = Math.max(0, yBaselinePt - fontSize * 0.85);
          const fontRaw = `${item.fontName || ''} ${styles[item.fontName]?.fontFamily || ''}`;

          runs.push({
            text,
            x: xPt,
            yTop: yTopPt,
            width: Number(item.width) || text.length * fontSize * 0.48,
            height: Math.max(fontSize, Number(item.height) || fontSize * 1.15),
            fontSize,
            fontFamily: mapPdfFontToWordFont(fontRaw, defaultFont),
            bold: /bold|black|heavy|demi|semi|\bb\b/i.test(fontRaw),
            italic: /italic|oblique/i.test(fontRaw),
          });
        }

        // 2. Render halaman:
        //    - Jika PDF murni hasil scan gambar (hampir tanpa teks) -> render penuh jadi gambar A4 tajam!
        //    - Jika PDF memiliki teks digital -> render lapisan GRAFIS NON-TEKS dengan Proxy (fillText suppressed)
        const scale = Math.max(1.5, Math.min(2.0, 1280 / Math.max(pageW, pageH)));
        const vp = page.getViewport({ scale });
        const cw = Math.max(64, Math.round(vp.width));
        const ch = Math.max(64, Math.round(vp.height));
        canvas.width = cw;
        canvas.height = ch;

        const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D tidak tersedia.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cw, ch);

        if (runs.length < 3) {
          // Halaman hasil scan gambar penuh -> render utuh
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const jpegBlob = await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Gagal encode gambar.'))), 'image/jpeg', 0.92)
          );
          const bytes = new Uint8Array(await jpegBlob.arrayBuffer());
          const rId = `rIdMedia${mediaEntries.length + 1}`;
          const fileName = `page_${pageNum}.jpeg`;
          mediaEntries.push({ rId, fileName, bytes, ext: 'jpeg' });
          totalGraphics++;

          const availW = pageW - 48;
          const availH = pageH - 48;
          const ratio = cw / Math.max(1, ch);
          let drawW = availW;
          let drawH = drawW / ratio;
          if (drawH > availH) {
            drawH = availH;
            drawW = drawH * ratio;
          }
          pageBodyChunks.push(
            buildInlineImageParagraphXml({
              rId,
              docPrId: nextDocPrId++,
              fileName,
              widthPt: drawW,
              heightPt: drawH,
              jc: 'center',
              spaceBeforeTwips: 0,
              spaceAfterTwips: 0,
            })
          );
          continue;
        }

        // Render HANYA grafis non-teks (Kop, Logo, Watermark, Garis, Border & Shading Tabel, TTD, Footer)
        // sekaligus merekam warna teks asli (biru, merah, putih di header gelap, abu-abu) dari ctx.fillStyle!
        const paintedTextColors = await renderNonTextLayerAndSampleTextColors(ctx, scale, async () => {
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
        });

        // Tempelkan warna teks asli pada text runs yang cocok koordinatnya
        if (paintedTextColors.length > 0) {
          for (const run of runs) {
            const targetY = run.yTop + run.fontSize * 0.85;
            let bestDist = 10;
            let bestHex: string | undefined;
            for (const s of paintedTextColors) {
              const dy = Math.abs(s.yPt - targetY);
              if (dy > 7) continue;
              const dx = Math.abs(s.xPt - run.x);
              if (dx > Math.max(12, run.width + 6)) continue;
              const d = Math.hypot(dx, dy);
              if (d < bestDist) {
                bestDist = d;
                bestHex = s.colorHex;
              }
            }
            if (bestHex) run.colorHex = bestHex;
          }
        }

        const nonTextData = ctx.getImageData(0, 0, cw, ch);

        // 3. Deteksi tabel ber-border + warna shading selnya!
        const tables = detectTablesOnNonTextImageData(nonTextData, scale, runs);
        totalTables += tables.length;

        // Pisahkan text runs di luar tabel
        const outsideRuns = runs.filter((r) => {
          const cx = r.x + Math.max(1, r.width) * 0.5;
          const cy = r.yTop + Math.max(2, r.height) * 0.5;
          return !tables.some(
            (t) => cx >= t.x0Pt - 3 && cx <= t.x1Pt + 3 && cy >= t.y0Pt - 3 && cy <= t.y1Pt + 3
          );
        });
        const outsideLines = groupRunsIntoLines(outsideRuns);

        // Hitung margin kiri/kanan efektif halaman dari konten asli (agar tidak terlalu sempit atau overflow)
        const leftCandidates = [
          ...outsideLines.filter((l) => l.minX < pageW * 0.35).map((l) => l.minX),
          ...tables.map((t) => t.x0Pt),
        ];
        const rightCandidates = [
          ...outsideLines.filter((l) => l.maxX > pageW * 0.65).map((l) => pageW - l.maxX),
          ...tables.map((t) => pageW - t.x1Pt),
        ];
        const pageMarginLeftPt =
          leftCandidates.length > 0
            ? Math.max(24, Math.min(68, Math.min(...leftCandidates) - 4))
            : 48;
        const pageMarginRightPt =
          rightCandidates.length > 0
            ? Math.max(22, Math.min(64, Math.min(...rightCandidates) - 6))
            : 46;
        if (pageNum === 1) {
          dominantLeftMarginPt = pageMarginLeftPt;
          dominantRightMarginPt = pageMarginRightPt;
        }
        const contentWidthPt = Math.max(240, pageW - pageMarginLeftPt - pageMarginRightPt);

        // 4. Mask area tabel menjadi putih di kanvas non-teks (karena tabel sudah direkonstruksi sebagai <w:tbl> asli!)
        for (const t of tables) {
          ctx.fillStyle = '#ffffff';
          const rx = Math.max(0, t.x0Px - 4);
          const ry = Math.max(0, t.y0Px - 4);
          ctx.fillRect(
            rx,
            ry,
            Math.min(cw - rx, t.x1Px - t.x0Px + 8),
            Math.min(ch - ry, t.y1Px - t.y0Px + 8)
          );
        }

        const maskedData = ctx.getImageData(0, 0, cw, ch);

        // 5. Ekstrak blok grafis mandiri (Kop Surat, TTD/Stempel, Foto/Diagram) yang bebas teks.
        //    Grafis footer murni di paling bawah (>= 90% tinggi halaman, tanpa teks di bawahnya) dibiarkan
        //    masuk ke `behindOverlay` (anchored pada koordinat halaman tepat) agar tidak pernah tumpah ke halaman 2!
        const allGraphicBands = extractStandaloneGraphicBands(maskedData, scale, outsideLines, tables);
        const lowestTextOrTableY = Math.max(
          0,
          ...outsideLines.map((l) => l.yBottom),
          ...tables.map((t) => t.y1Pt)
        );
        const graphicBands = allGraphicBands.filter((b) => {
          const isBottomFooterBanner = b.y0Pt >= pageH * 0.9 && b.y0Pt > lowestTextOrTableY;
          return !isBottomFooterBanner;
        });
        const extractedInlineImages: Array<{
          y0Pt: number;
          y1Pt: number;
          x0Pt: number;
          x1Pt: number;
          xml: string;
          centeredXml: string;
        }> = [];

        for (const band of graphicBands) {
          const bw = band.x1Px - band.x0Px + 1;
          const bh = band.y1Px - band.y0Px + 1;
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = bw;
          cropCanvas.height = bh;
          const cCtx = cropCanvas.getContext('2d');
          if (cCtx) {
            cCtx.drawImage(canvas, band.x0Px, band.y0Px, bw, bh, 0, 0, bw, bh);
            const pngBytes = await canvasToPngBytes(cropCanvas);
            const rId = `rIdMedia${mediaEntries.length + 1}`;
            const fileName = `graphic_p${pageNum}_${mediaEntries.length + 1}.png`;
            mediaEntries.push({ rId, fileName, bytes: pngBytes, ext: 'png' });
            totalGraphics++;

            const rawWPt = band.x1Pt - band.x0Pt;
            const rawHPt = band.y1Pt - band.y0Pt;
            const fitScale = rawWPt > contentWidthPt ? contentWidthPt / rawWPt : 1;
            const drawW = rawWPt * fitScale;
            const drawH = rawHPt * fitScale;

            // Tentukan alignment gambar (kiri, tengah, kanan — mis. TTD kanan!)
            const bandCenterX = (band.x0Pt + band.x1Pt) * 0.5;
            let jc: 'left' | 'center' | 'right' = 'center';
            if (band.x0Pt > pageW * 0.45 && bandCenterX > pageW * 0.6) {
              jc = 'right';
            } else if (rawWPt < contentWidthPt * 0.55 && bandCenterX < pageW * 0.4) {
              jc = 'left';
            }

            const docPrId = nextDocPrId++;
            extractedInlineImages.push({
              y0Pt: band.y0Pt,
              y1Pt: band.y1Pt,
              x0Pt: band.x0Pt,
              x1Pt: band.x1Pt,
              xml: buildInlineImageParagraphXml({
                rId,
                docPrId,
                fileName,
                widthPt: drawW,
                heightPt: drawH,
                jc,
                spaceBeforeTwips: 0,
                spaceAfterTwips: 40,
              }),
              centeredXml: buildInlineImageParagraphXml({
                rId,
                docPrId,
                fileName,
                widthPt: drawW,
                heightPt: drawH,
                jc: 'center',
                spaceBeforeTwips: 20,
                spaceAfterTwips: 20,
              }),
            });

            // Mask area grafis yang sudah diekstrak menjadi putih agar tidak dobel di layer watermark belakang!
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(band.x0Px, band.y0Px, bw, bh);
          }
          cropCanvas.width = 0;
          cropCanvas.height = 0;
        }

        // 6. Cek sisa grafis yang menimpa teks (Watermark, bingkai halaman, logo di belakang teks kop/footer)
        let behindOverlayRunXml = '';
        const remData = ctx.getImageData(0, 0, cw, ch);
        let remNonWhitePixels = 0;
        const rd = remData.data;
        for (let idx = 0; idx < cw * ch; idx++) {
          const o = idx * 4;
          const r = rd[o];
          const g = rd[o + 1];
          const b = rd[o + 2];
          if (r >= 249 && g >= 249 && b >= 249) {
            rd[o + 3] = 0; // Jadikan putih -> transparan murni agar teks & tabel tidak tertutup
          } else {
            remNonWhitePixels++;
          }
        }

        // Jika masih ada watermark / logo / garis footer yang bermakna (> 180 piksel non-putih)
        if (remNonWhitePixels > 180) {
          const wmCanvas = document.createElement('canvas');
          wmCanvas.width = cw;
          wmCanvas.height = ch;
          const wmCtx = wmCanvas.getContext('2d');
          if (wmCtx) {
            wmCtx.putImageData(remData, 0, 0);
            const wmBytes = await canvasToPngBytes(wmCanvas);
            const rId = `rIdMedia${mediaEntries.length + 1}`;
            const fileName = `bg_layer_p${pageNum}.png`;
            mediaEntries.push({ rId, fileName, bytes: wmBytes, ext: 'png' });
            totalGraphics++;
            behindOverlayRunXml = buildBehindPageOverlayRunXml({
              rId,
              docPrId: nextDocPrId++,
              fileName,
              pageWidthPt: pageW,
              pageHeightPt: pageH,
            });
          }
          wmCanvas.width = 0;
          wmCanvas.height = 0;
        }

        // 7. Susun seluruh elemen halaman secara berurutan dari atas -> bawah (Kop, Teks, Tabel, TTD, Footer)
        type PageBlock =
          | { kind: 'graphic'; y0: number; y1: number; x0: number; x1: number; xml: string; centeredXml: string }
          | { kind: 'table'; y0: number; y1: number; xml: string }
          | { kind: 'line'; y0: number; y1: number; line: VisualLinePt };

        const blocks: PageBlock[] = [
          ...extractedInlineImages.map((g) => ({
            kind: 'graphic' as const,
            y0: g.y0Pt,
            y1: g.y1Pt,
            x0: g.x0Pt,
            x1: g.x1Pt,
            xml: g.xml,
            centeredXml: g.centeredXml,
          })),
          ...tables.map((t) => ({
            kind: 'table' as const,
            y0: t.y0Pt,
            y1: t.y1Pt,
            xml: buildTableWordXml(t, runs, pageMarginLeftPt),
          })),
          ...outsideLines.map((l) => ({
            kind: 'line' as const,
            y0: l.yTop,
            y1: l.yBottom,
            line: l,
          })),
        ];

        blocks.sort((a, b) => a.y0 - b.y0);

        const xmlParts: string[] = [];
        let attachedBehindOverlay = false;
        let prevBottomPt: number | null = null;

        for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
          const blk = blocks[bIdx];

          if (blk.kind === 'graphic' || blk.kind === 'table') {
            if (behindOverlayRunXml && !attachedBehindOverlay && blk.kind === 'graphic') {
              xmlParts.push(blk.xml.replace('</w:p>', `${behindOverlayRunXml}</w:p>`));
              attachedBehindOverlay = true;
            } else {
              xmlParts.push(blk.xml);
            }
            prevBottomPt = blk.y1;
            continue;
          }

          // Kelompokkan blok tanda tangan kanan (baris teks + gambar TTD/stempel di separuh kanan halaman!)
          const l = blk.line;
          const isRightClusterLine = (ln: VisualLinePt) =>
            ln.minX > pageW * 0.45 && ln.maxX - ln.minX < contentWidthPt * 0.56;
          const isRightClusterGraphic = (g: Extract<PageBlock, { kind: 'graphic' }>) =>
            g.x0 > pageW * 0.45 && g.x1 - g.x0 < contentWidthPt * 0.56;

          if (isRightClusterLine(l)) {
            const clusterBlocks: PageBlock[] = [blk];
            let k = bIdx + 1;
            while (k < blocks.length) {
              const nb = blocks[k];
              if (nb.kind === 'line' && isRightClusterLine(nb.line)) {
                clusterBlocks.push(nb);
                k++;
              } else if (nb.kind === 'graphic' && isRightClusterGraphic(nb)) {
                clusterBlocks.push(nb);
                k++;
              } else {
                break;
              }
            }

            if (clusterBlocks.length >= 2) {
              // Render sebagai blok kanan rapi yang rata tengah di kolom kanan (termasuk gambar TTD di tengahnya!)
              const xsMin = clusterBlocks.map((cb) =>
                cb.kind === 'line' ? cb.line.minX : cb.kind === 'graphic' ? cb.x0 : pageW
              );
              const xsMax = clusterBlocks.map((cb) =>
                cb.kind === 'line' ? cb.line.maxX : cb.kind === 'graphic' ? cb.x1 : 0
              );
              const clusterMinX = Math.min(...xsMin);
              const clusterMaxX = Math.max(...xsMax);
              const boxWidthTwips = Math.max(
                3200,
                Math.min(5400, Math.round((clusterMaxX - clusterMinX + 28) * 20))
              );
              const gapBeforePt = prevBottomPt !== null ? Math.max(0, clusterBlocks[0].y0 - prevBottomPt) : 0;
              if (gapBeforePt > 16) {
                const spTwips = Math.min(480, Math.round((gapBeforePt - 8) * 20));
                xmlParts.push(`<w:p><w:pPr><w:spacing w:before="${spTwips}" w:after="0" w:line="200" w:lineRule="auto"/></w:pPr></w:p>`);
              }

              const sigParas: string[] = [];
              let prevSigBottom: number | null = null;
              for (const cb of clusterBlocks) {
                if (cb.kind === 'graphic') {
                  sigParas.push(cb.centeredXml);
                  prevSigBottom = cb.y1;
                } else if (cb.kind === 'line') {
                  let spBefore = 0;
                  if (prevSigBottom !== null) {
                    const dy = cb.y0 - prevSigBottom;
                    if (dy > 14) {
                      spBefore = Math.min(1100, Math.round(dy * 20));
                    }
                  }
                  prevSigBottom = cb.y1;
                  const { runXml } = buildLineRunsWithExactTabs(cb.line, clusterMinX, false);
                  sigParas.push(
                    `<w:p><w:pPr><w:spacing w:before="${spBefore}" w:after="20" w:line="230" w:lineRule="auto"/><w:jc w:val="center"/></w:pPr>${runXml}</w:p>`
                  );
                }
              }

              const nilBorders =
                '<w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>';
              xmlParts.push(
                `<w:tbl><w:tblPr><w:tblW w:w="${boxWidthTwips}" w:type="dxa"/><w:jc w:val="right"/><w:tblBorders>${nilBorders}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="${boxWidthTwips}"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="${boxWidthTwips}" w:type="dxa"/></w:tcPr>${sigParas.join('')}</w:tc></w:tr></w:tbl>`
              );
              prevBottomPt = clusterBlocks[clusterBlocks.length - 1].y1;
              bIdx = k - 1;
              continue;
            }
          }

          // Paragraf biasa (deteksi rata tengah, indentasi, spasi vertikal, exact tab stops, & gabung baris terbungkus rapi!)
          let spaceBeforeTwips = 0;
          if (prevBottomPt !== null) {
            const gapPt = l.yTop - prevBottomPt;
            if (gapPt > 4.5) {
              spaceBeforeTwips = Math.min(360, Math.round(gapPt * 16));
            }
          } else if (behindOverlayRunXml && l.yTop > 30) {
            // Selaraskan vertikal paragraf pertama dengan logo/kop yang berada di behindOverlay
            spaceBeforeTwips = Math.min(1800, Math.round((l.yTop - 26) * 20));
          }

          const lineW = Math.max(1, l.maxX - l.minX);
          const lineMidX = (l.minX + l.maxX) * 0.5;
          const isCentered =
            Math.abs(lineMidX - pageW * 0.5) <= 18 &&
            l.minX > pageMarginLeftPt + 24 &&
            lineW < contentWidthPt * 0.82;
          const isRightAligned =
            !isCentered &&
            l.minX > pageW * 0.52 &&
            Math.abs(pageW - pageMarginRightPt - l.maxX) < 35;

          const firstResult = buildLineRunsWithExactTabs(
            l,
            pageMarginLeftPt,
            !isCentered && !isRightAligned
          );
          if (!firstResult.runXml) {
            prevBottomPt = l.yBottom;
            continue;
          }

          let combinedRunXml = firstResult.runXml;
          let hangingIndentTwips = 0;
          let baseLeftIndentPt = Math.max(0, l.minX - pageMarginLeftPt);
          let lastLineBottom = l.yBottom;

          // Gabungkan baris lanjutan (soft-wrapped paragraph / list item panjang) agar tidak patah per baris saat diedit!
          if (!isCentered && !isRightAligned && !firstResult.hasColonTab) {
            const firstRunText = l.runs[0]?.text.trim() || '';
            const startsWithListMarker = LIST_MARKER_RE.test(firstRunText) && l.runs.length >= 2;
            const continuationTargetX = startsWithListMarker ? l.runs[1].x : l.minX;
            const rightReachThreshold = pageW - pageMarginRightPt - 58;

            let curLine = l;
            while (bIdx + 1 < blocks.length) {
              const nextBlk = blocks[bIdx + 1];
              if (nextBlk.kind !== 'line') break;
              const nl = nextBlk.line;
              const dy = nl.yTop - curLine.yBottom;
              if (dy > Math.max(5.5, curLine.fontSize * 0.58) || dy < -2) break;
              if (curLine.maxX < rightReachThreshold) break;

              const curFullTrim = curLine.runs.map((r) => r.text).join('').trim();
              if (curFullTrim.endsWith(':')) break;

              const nlFirstTrim = nl.runs[0]?.text.trim() || '';
              if (LIST_MARKER_RE.test(nlFirstTrim)) break;
              if (Math.abs(nl.minX - continuationTargetX) > 6) break;

              const nlRes = buildLineRunsWithExactTabs(nl, pageMarginLeftPt, true);
              if (nlRes.hasColonTab || !nlRes.runXml) break;

              // Sisipkan 1 spasi antar baris terbungkus
              const spHalfPts = Math.max(14, Math.min(72, Math.round(curLine.fontSize * 2)));
              const spFont = escapeXml(curLine.runs[curLine.runs.length - 1]?.fontFamily || 'Times New Roman');
              combinedRunXml += `<w:r><w:rPr><w:rFonts w:ascii="${spFont}" w:hAnsi="${spFont}" w:cs="${spFont}"/><w:sz w:val="${spHalfPts}"/><w:szCs w:val="${spHalfPts}"/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>${nlRes.runXml}`;

              if (startsWithListMarker && hangingIndentTwips === 0) {
                const hangPt = Math.max(0, continuationTargetX - l.minX);
                if (hangPt > 4) {
                  baseLeftIndentPt = Math.max(0, continuationTargetX - pageMarginLeftPt);
                  hangingIndentTwips = Math.round(hangPt * 20);
                }
              }

              curLine = nl;
              lastLineBottom = nl.yBottom;
              bIdx++;
            }
          }

          prevBottomPt = lastLineBottom;

          const pPrParts: string[] = [
            `<w:spacing w:before="${spaceBeforeTwips}" w:after="20" w:line="240" w:lineRule="auto"/>`,
          ];
          if (isCentered) {
            pPrParts.push('<w:jc w:val="center"/>');
          } else if (isRightAligned) {
            pPrParts.push('<w:jc w:val="right"/>');
          } else {
            if (hangingIndentTwips > 0) {
              const leftTwips = Math.min(
                Math.round(contentWidthPt * 0.65 * 20),
                Math.round(baseLeftIndentPt * 20)
              );
              pPrParts.push(`<w:ind w:left="${leftTwips}" w:hanging="${hangingIndentTwips}"/>`);
            } else if (baseLeftIndentPt > 8) {
              const indentTwips = Math.min(
                Math.round(contentWidthPt * 0.65 * 20),
                Math.round(baseLeftIndentPt * 20)
              );
              pPrParts.push(`<w:ind w:left="${indentTwips}"/>`);
            }
            if (firstResult.tabPositionsTwips.length > 0) {
              const uniqueTabs = Array.from(new Set(firstResult.tabPositionsTwips)).sort((a, b) => a - b);
              pPrParts.push(
                `<w:tabs>${uniqueTabs.map((pos) => `<w:tab w:val="left" w:pos="${pos}"/>`).join('')}</w:tabs>`
              );
            }
          }

          let extraOverlay = '';
          if (behindOverlayRunXml && !attachedBehindOverlay) {
            extraOverlay = behindOverlayRunXml;
            attachedBehindOverlay = true;
          }
          xmlParts.push(`<w:p><w:pPr>${pPrParts.join('')}</w:pPr>${extraOverlay}${combinedRunXml}</w:p>`);
        }

        if (behindOverlayRunXml && !attachedBehindOverlay) {
          xmlParts.unshift(`<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>${behindOverlayRunXml}</w:p>`);
        }

        pageBodyChunks.push(xmlParts.join(''));
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }

    onProgress?.(92, 'Mengemas dokumen Word (.docx)...');
    const bodyInnerXml = pageBodyChunks.join('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    const pgWT = Math.round(firstPageW * 20);
    const pgHT = Math.round(firstPageH * 20);
    const orientAttr = firstPageW > firstPageH ? ' w:orient="landscape"' : '';
    const marginLeftTwips = Math.max(480, Math.min(1150, Math.round(dominantLeftMarginPt * 20)));
    const marginRightTwips = Math.max(480, Math.min(1150, Math.round(dominantRightMarginPt * 20)));

    const zip = new PizZip();
    const hasPng = mediaEntries.some((m) => m.ext === 'png');
    const hasJpeg = mediaEntries.some((m) => m.ext === 'jpeg');

    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${hasPng ? '<Default Extension="png" ContentType="image/png"/>' : ''}
  ${hasJpeg ? '<Default Extension="jpeg" ContentType="image/jpeg"/>' : ''}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
    );

    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
    );

    const mediaRelsXml = mediaEntries
      .map(
        (m) =>
          `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.fileName}"/>`
      )
      .join('\n  ');

    zip.file(
      'word/_rels/document.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${mediaRelsXml}
</Relationships>`
    );

    zip.file(
      'word/styles.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>
        <w:sz w:val="20"/>
        <w:szCs w:val="20"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
</w:styles>`
    );

    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${bodyInnerXml || '<w:p/>'}
    <w:sectPr>
      <w:pgSz w:w="${pgWT}" w:h="${pgHT}"${orientAttr}/>
      <w:pgMar w:top="520" w:right="${marginRightTwips}" w:bottom="520" w:left="${marginLeftTwips}" w:header="420" w:footer="420" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`
    );

    for (const m of mediaEntries) {
      zip.file(`word/media/${m.fileName}`, m.bytes, { binary: true });
    }

    const blob = zip.generate({
      type: 'blob',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      compression: 'DEFLATE',
    }) as Blob;

    onProgress?.(100, 'Selesai.');
    return {
      blob,
      fileName: outFileName,
      mode: totalChars >= 20 ? 'editable-visual' : 'image-pages',
      pageCount: totalPages,
      extractedChars: totalChars,
      tablesCount: totalTables,
      graphicsCount: totalGraphics,
    };
  } finally {
    await pdfDoc.destroy().catch(() => {});
  }
}
