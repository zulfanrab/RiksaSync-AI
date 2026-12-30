/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Local offline-capable PDF Toolkit for AksaraSync Scanner:
 * 1) Multi-page PDF rasterizer (`pdfjs-dist/legacy` lazy-loaded on demand -> 0 KB main-bundle impact)
 *    so users can upload single/multiple PDFs to edit, reorder, rotate, delete pages, merge, sign/stamp, or compress.
 * 2) Local PDF -> Word (.docx) converter using `pdfjs-dist` text/coordinate layout extraction + `PizZip` OOXML
 *    (with automatic crisp image-page embedding fallback when a PDF is a scanned image without text layer).
 */

import PizZip from 'pizzip';

export const FULL_PAGE_CORNERS = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
] as const;

export function isPdfFile(file: Blob | File | null | undefined): boolean {
  if (!file) return false;
  if (file.type === 'application/pdf' || file.type === 'application/x-pdf') return true;
  if ('name' in file && typeof file.name === 'string') {
    return /\.pdf$/i.test(file.name.trim());
  }
  return false;
}

export function isSupportedScannerInputFile(file: Blob | File | null | undefined): boolean {
  if (!file) return false;
  if (isPdfFile(file)) return true;
  if (file.type && file.type.startsWith('image/')) return true;
  if ('name' in file && typeof file.name === 'string') {
    return /\.(jpe?g|png|webp|bmp|heic|heif|gif)$/i.test(file.name.trim());
  }
  return false;
}

type PdfJsModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJsModule> | null = null;

export async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const [pdfjs, workerUrlMod] = await Promise.all([
        import('pdfjs-dist/legacy/build/pdf.mjs'),
        import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
      ]);
      if (pdfjs.GlobalWorkerOptions && workerUrlMod?.default) {
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
      }
      return pdfjs;
    })();
  }
  return pdfjsPromise;
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.94): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Gagal merender halaman PDF ke gambar.'));
      },
      'image/jpeg',
      quality
    );
  });
}

function normalizePdfError(err: any): Error {
  const name = String(err?.name || '');
  const msg = String(err?.message || '');
  if (name === 'PasswordException' || /password/i.test(msg)) {
    return new Error('File PDF terkunci password. Buka kunci PDF terlebih dahulu.');
  }
  if (name === 'InvalidPDFException' || /invalid pdf/i.test(msg)) {
    return new Error('File PDF tidak valid atau rusak.');
  }
  return new Error(msg || 'Gagal membaca file PDF.');
}

export interface RasterizedPdfPage {
  blob: Blob;
  width: number;
  height: number;
  pageNumber: number;
}

/**
 * Membaca file PDF multi-halaman secara lokal di browser dan merender setiap halaman menjadi
 * gambar tajam (~2100px, ~240 DPI) agar langsung siap diedit, digabung, ditandatangani, atau dikompres.
 */
export async function rasterizePdfToPageBlobs(
  pdfBlob: Blob,
  options?: {
    maxLongSide?: number;
    jpegQuality?: number;
    maxPages?: number;
    onProgress?: (currentPage: number, totalPages: number) => void;
  }
): Promise<{
  pages: RasterizedPdfPage[];
  totalPdfPages: number;
  truncated: boolean;
}> {
  const maxLongSide = options?.maxLongSide ?? 2100;
  const jpegQuality = options?.jpegQuality ?? 0.94;
  const maxPages = options?.maxPages ?? 60;

  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await pdfBlob.arrayBuffer());

  let pdfDoc: Awaited<ReturnType<PdfJsModule['getDocument']>['promise']> | null = null;
  try {
    const loadingTask = pdfjs.getDocument({
      data,
      useSystemFonts: true,
      isEvalSupported: false,
    });
    pdfDoc = await loadingTask.promise;

    const totalPdfPages = pdfDoc.numPages;
    const renderCount = Math.min(totalPdfPages, maxPages);
    const pages: RasterizedPdfPage[] = [];

    for (let pageNum = 1; pageNum <= renderCount; pageNum++) {
      options?.onProgress?.(pageNum, renderCount);
      // Yield 1 frame agar UI & spinner progres tetap mulus di HP Android
      await new Promise<void>((r) => requestAnimationFrame(() => r()));

      const page = await pdfDoc.getPage(pageNum);
      const canvas = document.createElement('canvas');
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const longBase = Math.max(1, baseViewport.width, baseViewport.height);
        const scale = Math.max(1.25, Math.min(3.0, maxLongSide / longBase));
        const viewport = page.getViewport({ scale });

        const w = Math.max(64, Math.round(viewport.width));
        const h = Math.max(64, Math.round(viewport.height));
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) throw new Error('Canvas 2D tidak tersedia.');

        // Latar putih bersih untuk PDF yang halamannya transparan
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);

        await page.render({ canvasContext: ctx, viewport }).promise;
        const blob = await canvasToJpegBlob(canvas, jpegQuality);
        pages.push({ blob, width: w, height: h, pageNumber: pageNum });
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }

    return {
      pages,
      totalPdfPages,
      truncated: totalPdfPages > maxPages,
    };
  } catch (err) {
    throw normalizePdfError(err);
  } finally {
    if (pdfDoc) {
      await pdfDoc.destroy().catch(() => {});
    }
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// PDF -> WORD (.docx) CONVERTER (100% Client-Side OOXML via pdfjs-dist + PizZip)
// ──────────────────────────────────────────────────────────────────────────────

function escapeXml(str: string): string {
  // Buang karakter kontrol ilegal XML 1.0 agar Microsoft Word tidak pernah menolak file .docx
  const cleaned = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

interface PositionedTextRun {
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
}

interface VisualLine {
  y: number;
  fontSize: number;
  minX: number;
  runs: PositionedTextRun[];
}

function buildTextDocxBodyXml(
  pagesLines: Array<{ lines: VisualLine[]; pageWidthPt: number }>
): string {
  const paragraphs: string[] = [];

  for (let pIdx = 0; pIdx < pagesLines.length; pIdx++) {
    const { lines, pageWidthPt } = pagesLines[pIdx];
    const safePageW = Math.max(300, pageWidthPt || 595);

    // Cari margin kiri dominan halaman untuk menghitung indentasi relatif (mis. daftar bernomor / blok TTD kanan)
    const nonEmptyMinXs = lines.map((l) => l.minX).filter((v) => Number.isFinite(v) && v >= 0);
    const baseMarginX = nonEmptyMinXs.length > 0 ? Math.min(...nonEmptyMinXs) : 50;

    let prevY: number | null = null;
    let prevFontSize = 11;

    for (const line of lines) {
      // Hitung spasi vertikal antar baris
      let spaceBeforeTwips = 0;
      if (prevY !== null) {
        const dy = Math.max(0, prevY - line.y);
        const normalLead = Math.max(11, prevFontSize * 1.32);
        if (dy > normalLead * 1.35) {
          spaceBeforeTwips = Math.min(480, Math.round((dy - normalLead * 0.7) * 20));
        }
      }
      prevY = line.y;
      prevFontSize = line.fontSize;

      // Hitung indentasi kiri relatif (1 pt = 20 twips)
      const relIndentPt = Math.max(0, line.minX - baseMarginX);
      const maxIndentPt = safePageW * 0.65;
      const indentTwips = relIndentPt > 14 ? Math.round(Math.min(maxIndentPt, relIndentPt) * 20) : 0;

      const pPrParts: string[] = [];
      pPrParts.push(`<w:spacing w:before="${spaceBeforeTwips}" w:after="40" w:line="260" w:lineRule="auto"/>`);
      if (indentTwips > 0) {
        pPrParts.push(`<w:ind w:left="${indentTwips}"/>`);
      }

      const runXmls: string[] = [];
      let prevEndX: number | null = null;

      for (const run of line.runs) {
        const halfPts = Math.max(14, Math.min(72, Math.round(run.fontSize * 2)));
        const rPr = `<w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>${
          run.bold ? '<w:b/>' : ''
        }${run.italic ? '<w:i/>' : ''}<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/></w:rPr>`;

        let prefix = '';
        let insertTab = false;
        if (prevEndX !== null) {
          const gap = run.x - prevEndX;
          if (gap > Math.max(14, run.fontSize * 1.85)) {
            insertTab = true;
          } else if (gap > run.fontSize * 0.16 && !run.text.startsWith(' ')) {
            prefix = ' ';
          }
        }

        if (insertTab) {
          runXmls.push(`<w:r>${rPr}<w:tab/></w:r>`);
        }
        const safeText = escapeXml(prefix + run.text);
        if (safeText.length > 0) {
          runXmls.push(`<w:r>${rPr}<w:t xml:space="preserve">${safeText}</w:t></w:r>`);
        }

        const estWidth = run.width > 0 ? run.width : run.text.length * run.fontSize * 0.48;
        prevEndX = Math.max(prevEndX ?? 0, run.x + estWidth);
      }

      if (runXmls.length > 0) {
        paragraphs.push(`<w:p><w:pPr>${pPrParts.join('')}</w:pPr>${runXmls.join('')}</w:p>`);
      }
    }

    if (pIdx < pagesLines.length - 1) {
      paragraphs.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    }
  }

  return paragraphs.join('');
}

function packageOoxmlDocx(options: {
  bodyInnerXml: string;
  mediaEntries?: Array<{ rId: string; fileName: string; bytes: Uint8Array }>;
  marginTwips?: number;
}): Blob {
  const { bodyInnerXml, mediaEntries = [], marginTwips = 1080 } = options;
  const zip = new PizZip();

  const hasJpeg = mediaEntries.length > 0;
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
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
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
</w:styles>`
  );

  // A4 portrait: 11906 x 16838 twips
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${bodyInnerXml || '<w:p/>'}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="${marginTwips}" w:right="${marginTwips}" w:bottom="${marginTwips}" w:left="${marginTwips}" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`
  );

  for (const m of mediaEntries) {
    zip.file(`word/media/${m.fileName}`, m.bytes, { binary: true });
  }

  return zip.generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  }) as Blob;
}

function buildImageDrawingParagraphXml(
  rId: string,
  docPrId: number,
  imgW: number,
  imgH: number
): string {
  // Fit neatly inside A4 printable area with 12mm margins (~186mm x 273mm in EMU; 1 mm = 36000 EMU)
  const maxW = 186 * 36000;
  const maxH = 270 * 36000;
  const ar = Math.max(0.1, imgW / Math.max(1, imgH));
  let cx = maxW;
  let cy = Math.round(cx / ar);
  if (cy > maxH) {
    cy = maxH;
    cx = Math.round(cy * ar);
  }
  return `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${docPrId}" name="Halaman ${docPrId}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="page_${docPrId}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

async function blobToBase64Pure(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file PDF.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToDocxBlob(base64: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

/**
 * Mengonversi file PDF ke dokumen Microsoft Word (.docx) dengan presisi layout tinggi:
 * 1) Jalur Cloud Server (/api/convert-docx: PDF2DOCX / ConvertAPI / CloudConvert) bila aktif di server
 * 2) Jalur Lokal Visual-Layout v2 (`pdfToDocxEngine.ts`): mempertahankan Kop Surat, Logo, Watermark,
 *    Tabel asli ber-border & berwarna shading, TTD/Stempel, Footer, font asli, dan tab titik dua presisi!
 */
export async function convertPdfToEditableDocx(
  pdfBlob: Blob,
  originalFileName = 'Dokumen.pdf',
  onProgress?: (pct: number, label: string) => void
): Promise<{
  blob: Blob;
  fileName: string;
  mode: 'cloud-pro' | 'editable-visual' | 'editable-text' | 'image-pages';
  pageCount: number;
  extractedChars: number;
  tablesCount?: number;
  graphicsCount?: number;
  provider?: string;
}> {
  const safeBase = originalFileName.replace(/\.pdf$/i, '').trim() || 'Dokumen';
  const outFileName = `${safeBase}.docx`;

  // 1. Coba jalur server presisi tinggi (/api/convert-docx) untuk file <= 3.5 MB (bila dikonfigurasi)
  if (typeof fetch === 'function' && typeof window !== 'undefined' && pdfBlob.size <= 3.5 * 1024 * 1024) {
    try {
      onProgress?.(6, 'Memeriksa mesin konversi presisi tinggi...');
      const pdfBase64 = await blobToBase64Pure(pdfBlob);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 32000);
      try {
        const res = await fetch('/api/convert-docx', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pdfBase64, fileName: originalFileName }),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.docxBase64) {
            onProgress?.(100, 'Selesai.');
            return {
              blob: base64ToDocxBlob(data.docxBase64),
              fileName: outFileName,
              mode: 'cloud-pro',
              pageCount: 0,
              extractedChars: 1,
              provider: data.provider || 'Cloud',
            };
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Server belum pakai provider cloud atau offline -> langsung lanjut mesin Visual-Layout v2 lokal!
    }
  }

  // 2. Jalur Utama Lokal: Mesin Visual-Layout v2 (Kop, Tabel Asli + Shading, Watermark, TTD, Footer, Tab Presisi!)
  if (typeof document !== 'undefined') {
    try {
      const { convertPdfToDocxVisualLocal } = await import('./pdfToDocxEngine');
      return await convertPdfToDocxVisualLocal(pdfBlob, originalFileName, onProgress);
    } catch (err) {
      console.warn('[PDF->DOCX Visual Local] Fallback ke ekstraksi teks:', err);
    }
  }

  // 3. Fallback darurat (lingkungan headless tanpa Canvas DOM)
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await pdfBlob.arrayBuffer());

  let pdfDoc: Awaited<ReturnType<PdfJsModule['getDocument']>['promise']> | null = null;
  try {
    onProgress?.(8, 'Membuka dokumen PDF...');
    pdfDoc = await pdfjs.getDocument({
      data,
      useSystemFonts: true,
      isEvalSupported: false,
    }).promise;

    const totalPages = Math.min(pdfDoc.numPages, 60);
    const pagesLines: Array<{ lines: VisualLine[]; pageWidthPt: number }> = [];
    let extractedChars = 0;

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      onProgress?.(
        10 + Math.round((pageNum / Math.max(1, totalPages)) * 55),
        `Mengekstrak teks halaman ${pageNum}/${totalPages}...`
      );
      const page = await pdfDoc.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const styles = (tc.styles || {}) as Record<string, { fontFamily?: string }>;
        const runs: PositionedTextRun[] = [];

        for (const item of tc.items as any[]) {
          if (!item || typeof item.str !== 'string') continue;
          const text = item.str;
          if (!text.trim()) continue;
          extractedChars += text.trim().length;

          const tr = Array.isArray(item.transform) ? item.transform : [11, 0, 0, 11, 0, 0];
          const fontSize = Math.max(6, Math.min(40, Math.hypot(tr[0], tr[1]) || Math.abs(tr[3]) || 11));
          const fontName = `${item.fontName || ''} ${styles[item.fontName]?.fontFamily || ''}`;
          runs.push({
            text,
            x: Number(tr[4]) || 0,
            y: Number(tr[5]) || 0,
            width: Number(item.width) || 0,
            fontSize,
            bold: /bold|black|heavy|demi|semi/i.test(fontName),
            italic: /italic|oblique/i.test(fontName),
          });
        }

        runs.sort((a, b) => (Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x));
        const lines: VisualLine[] = [];
        for (const r of runs) {
          let targetLine: VisualLine | null = null;
          for (let k = lines.length - 1; k >= Math.max(0, lines.length - 4); k--) {
            const tol = Math.max(3.5, Math.max(lines[k].fontSize, r.fontSize) * 0.48);
            if (Math.abs(lines[k].y - r.y) <= tol) {
              targetLine = lines[k];
              break;
            }
          }
          if (targetLine) {
            targetLine.runs.push(r);
            targetLine.minX = Math.min(targetLine.minX, r.x);
            targetLine.fontSize = Math.max(targetLine.fontSize, r.fontSize);
          } else {
            lines.push({ y: r.y, fontSize: r.fontSize, minX: r.x, runs: [r] });
          }
        }
        for (const l of lines) {
          l.runs.sort((a, b) => a.x - b.x);
        }
        lines.sort((a, b) => b.y - a.y);

        pagesLines.push({ lines, pageWidthPt: viewport.width });
      } finally {
        page.cleanup();
      }
    }

    if (extractedChars >= 20) {
      onProgress?.(85, 'Menyusun file Word (.docx)...');
      const bodyXml = buildTextDocxBodyXml(pagesLines);
      const docxBlob = packageOoxmlDocx({ bodyInnerXml: bodyXml, marginTwips: 1080 });
      onProgress?.(100, 'Selesai.');
      return {
        blob: docxBlob,
        fileName: outFileName,
        mode: 'editable-text',
        pageCount: totalPages,
        extractedChars,
      };
    }

    await pdfDoc.destroy().catch(() => {});
    pdfDoc = null;

    const rasterized = await rasterizePdfToPageBlobs(pdfBlob, {
      maxLongSide: 1650,
      jpegQuality: 0.9,
      maxPages: 40,
      onProgress: (cur, tot) => {
        onProgress?.(
          55 + Math.round((cur / Math.max(1, tot)) * 35),
          `Menyiapkan halaman gambar ${cur}/${tot} ke Word...`
        );
      },
    });

    const mediaEntries: Array<{ rId: string; fileName: string; bytes: Uint8Array }> = [];
    const paras: string[] = [];
    for (let i = 0; i < rasterized.pages.length; i++) {
      const p = rasterized.pages[i];
      const rId = `rIdImg${i + 1}`;
      const fileName = `page_${i + 1}.jpeg`;
      const bytes = new Uint8Array(await p.blob.arrayBuffer());
      mediaEntries.push({ rId, fileName, bytes });
      paras.push(buildImageDrawingParagraphXml(rId, i + 1, p.width, p.height));
      if (i < rasterized.pages.length - 1) {
        paras.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      }
    }

    onProgress?.(94, 'Menyusun file Word (.docx)...');
    const docxBlob = packageOoxmlDocx({
      bodyInnerXml: paras.join(''),
      mediaEntries,
      marginTwips: 680,
    });
    onProgress?.(100, 'Selesai.');
    return {
      blob: docxBlob,
      fileName: outFileName,
      mode: 'image-pages',
      pageCount: rasterized.pages.length,
      extractedChars,
    };
  } catch (err) {
    throw normalizePdfError(err);
  } finally {
    if (pdfDoc) {
      await pdfDoc.destroy().catch(() => {});
    }
  }
}
