/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';

const GAS_URL_ALLOWLIST = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

export interface PdfConversionResult {
  pdfBuffer: Buffer;
  provider: string;
}

function assertValidPdfBuffer(buf: Buffer, provider: string): Buffer {
  if (!buf || buf.length < 100 || buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error(`${provider} mengembalikan output yang bukan file PDF valid.`);
  }
  return buf;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeGotenbergUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.includes('/forms/libreoffice/convert') || trimmed.endsWith('/convert')) {
    return trimmed;
  }
  return `${trimmed}/forms/libreoffice/convert`;
}

/**
 * Provider 1: Gotenberg / Self-hosted LibreOffice API (kualitas 1:1 identik Word, gratis unlimited)
 */
async function convertViaGotenberg(
  docxBuffer: Buffer,
  fileName: string,
  rawUrl: string
): Promise<Buffer> {
  const endpoint = normalizeGotenbergUrl(rawUrl);
  const formData = new FormData();
  const blob = new Blob([new Uint8Array(docxBuffer)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  formData.append('files', blob, fileName);

  const headers: Record<string, string> = {};
  const hfToken = (process.env.HF_TOKEN || process.env.GOTENBERG_BEARER_TOKEN || '').trim();
  if (hfToken) {
    headers.Authorization = `Bearer ${hfToken}`;
  }

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      body: formData,
      headers,
    },
    55000
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Gotenberg HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const pdfBuf = Buffer.from(await res.arrayBuffer());
  return assertValidPdfBuffer(pdfBuf, 'Gotenberg');
}

function signILovePdfJwt(publicKey: string, secretKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode({
    iss: '',
    aud: '',
    iat: now,
    exp: now + 3600,
    jti: publicKey,
  });
  const signature = crypto
    .createHmac('sha256', secretKey)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

/**
 * Provider 2: iLoveAPI (iLovePDF REST API) — Free tier 2.500 kredit/bulan, reset tiap bulan.
 */
async function convertViaILovePdf(
  docxBuffer: Buffer,
  fileName: string,
  publicKey: string,
  secretKey?: string
): Promise<Buffer> {
  let token = '';
  if (secretKey?.trim()) {
    token = signILovePdfJwt(publicKey, secretKey.trim());
  } else {
    const authRes = await fetchWithTimeout(
      'https://api.ilovepdf.com/v1/auth',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ public_key: publicKey }),
      },
      15000
    );
    if (!authRes.ok) {
      const errText = await authRes.text().catch(() => authRes.statusText);
      throw new Error(`iLovePDF auth HTTP ${authRes.status}: ${errText.slice(0, 250)}`);
    }
    const authJson: any = await authRes.json();
    token = authJson.token;
  }

  if (!token) {
    throw new Error('iLovePDF token kosong.');
  }

  const startRes = await fetchWithTimeout(
    'https://api.ilovepdf.com/v1/start/officepdf',
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    15000
  );
  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => startRes.statusText);
    throw new Error(`iLovePDF start HTTP ${startRes.status}: ${errText.slice(0, 250)}`);
  }
  const startJson: any = await startRes.json();
  const { server, task } = startJson;
  if (!server || !task) {
    throw new Error('iLovePDF tidak mengembalikan server/task ID.');
  }

  const uploadForm = new FormData();
  uploadForm.append('task', task);
  uploadForm.append(
    'file',
    new Blob([new Uint8Array(docxBuffer)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    fileName
  );

  const uploadRes = await fetchWithTimeout(
    `https://${server}/v1/upload`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: uploadForm,
    },
    25000
  );
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => uploadRes.statusText);
    throw new Error(`iLovePDF upload HTTP ${uploadRes.status}: ${errText.slice(0, 250)}`);
  }
  const uploadJson: any = await uploadRes.json();
  const serverFilename = uploadJson.server_filename;
  if (!serverFilename) {
    throw new Error('iLovePDF upload gagal mengembalikan server_filename.');
  }

  const processRes = await fetchWithTimeout(
    `https://${server}/v1/process`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        task,
        tool: 'officepdf',
        files: [{ server_filename: serverFilename, filename: fileName }],
      }),
    },
    35000
  );
  if (!processRes.ok) {
    const errText = await processRes.text().catch(() => processRes.statusText);
    throw new Error(`iLovePDF process HTTP ${processRes.status}: ${errText.slice(0, 250)}`);
  }

  const downloadRes = await fetchWithTimeout(
    `https://${server}/v1/download/${encodeURIComponent(task)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    25000
  );
  if (!downloadRes.ok) {
    const errText = await downloadRes.text().catch(() => downloadRes.statusText);
    throw new Error(`iLovePDF download HTTP ${downloadRes.status}: ${errText.slice(0, 250)}`);
  }

  const pdfBuf = Buffer.from(await downloadRes.arrayBuffer());
  return assertValidPdfBuffer(pdfBuf, 'iLovePDF');
}

/**
 * Provider 3: CloudConvert API v2 — Free tier 10 konversi/hari, reset harian.
 */
async function convertViaCloudConvert(
  docxBuffer: Buffer,
  fileName: string,
  apiKey: string
): Promise<Buffer> {
  const createRes = await fetchWithTimeout(
    'https://api.cloudconvert.com/v2/jobs',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        tasks: {
          'upload-docx': { operation: 'import/upload' },
          'convert-pdf': {
            operation: 'convert',
            input: 'upload-docx',
            input_format: 'docx',
            output_format: 'pdf',
            engine: 'office',
          },
          'export-pdf': {
            operation: 'export/url',
            input: 'convert-pdf',
          },
        },
      }),
    },
    15000
  );

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => createRes.statusText);
    throw new Error(`CloudConvert job HTTP ${createRes.status}: ${errText.slice(0, 250)}`);
  }

  const jobJson: any = await createRes.json();
  const jobId = jobJson?.data?.id;
  const tasks: any[] = jobJson?.data?.tasks || [];
  const uploadTask = tasks.find((t) => t.name === 'upload-docx');
  const formUrl = uploadTask?.result?.form?.url;
  const formParams = uploadTask?.result?.form?.parameters || {};

  if (!jobId || !formUrl) {
    throw new Error('CloudConvert tidak mengembalikan form upload.');
  }

  const uploadForm = new FormData();
  for (const [k, v] of Object.entries(formParams)) {
    uploadForm.append(k, String(v));
  }
  uploadForm.append(
    'file',
    new Blob([new Uint8Array(docxBuffer)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    fileName
  );

  const uploadRes = await fetchWithTimeout(
    formUrl,
    { method: 'POST', body: uploadForm },
    25000
  );
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => uploadRes.statusText);
    throw new Error(`CloudConvert upload HTTP ${uploadRes.status}: ${errText.slice(0, 250)}`);
  }

  // Gunakan sync endpoint untuk menunggu selesai, atau polling singkat
  let exportUrl = '';
  for (let attempt = 0; attempt < 15; attempt++) {
    const waitRes = await fetchWithTimeout(
      `https://sync.api.cloudconvert.com/v2/jobs/${encodeURIComponent(jobId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
      },
      30000
    );
    if (!waitRes.ok) {
      const errText = await waitRes.text().catch(() => waitRes.statusText);
      throw new Error(`CloudConvert wait HTTP ${waitRes.status}: ${errText.slice(0, 250)}`);
    }
    const waitJson: any = await waitRes.json();
    const status = waitJson?.data?.status;
    const waitTasks: any[] = waitJson?.data?.tasks || [];
    if (status === 'error') {
      const failedTask = waitTasks.find((t) => t.status === 'error');
      throw new Error(
        `CloudConvert failed: ${failedTask?.message || failedTask?.code || 'unknown error'}`
      );
    }
    if (status === 'finished') {
      const exportTask = waitTasks.find((t) => t.name === 'export-pdf');
      exportUrl = exportTask?.result?.files?.[0]?.url || '';
      break;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!exportUrl) {
    throw new Error('CloudConvert timeout menunggu hasil PDF.');
  }

  const fileRes = await fetchWithTimeout(exportUrl, { method: 'GET' }, 25000);
  if (!fileRes.ok) {
    throw new Error(`Gagal mengunduh PDF CloudConvert (HTTP ${fileRes.status}).`);
  }

  const pdfBuf = Buffer.from(await fileRes.arrayBuffer());
  return assertValidPdfBuffer(pdfBuf, 'CloudConvert');
}

/**
 * Provider 4: Google Apps Script Drive Converter — Gratis tanpa server Docker/VPS.
 */
async function convertViaGas(
  docxBuffer: Buffer,
  fileName: string,
  gasUrl: string
): Promise<Buffer> {
  if (!GAS_URL_ALLOWLIST.test(gasUrl)) {
    throw new Error('URL GAS_PDF_CONVERTER_URL tidak valid.');
  }

  const res = await fetchWithTimeout(
    gasUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        docxBase64: docxBuffer.toString('base64'),
        fileName,
      }),
      redirect: 'follow',
    },
    45000
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`GAS HTTP ${res.status}: ${errText.slice(0, 250)}`);
  }

  const data: any = await res.json();
  if (!data?.ok || !data?.pdfBase64) {
    throw new Error(`GAS converter error: ${data?.error || 'pdfBase64 kosong'}`);
  }

  const pdfBuf = Buffer.from(data.pdfBase64, 'base64');
  return assertValidPdfBuffer(pdfBuf, 'Google Apps Script');
}

/**
 * Provider 5 (Opsional): ConvertAPI — hanya jika secret valid diisi di env.
 */
async function convertViaConvertApi(
  docxBuffer: Buffer,
  fileName: string,
  secret: string
): Promise<Buffer> {
  const formData = new FormData();
  const blob = new Blob([new Uint8Array(docxBuffer)]);
  formData.append('File', blob, fileName);
  formData.append('StoreFile', 'false');

  const convertRes = await fetchWithTimeout(
    `https://v2.convertapi.com/convert/docx/to/pdf?Secret=${encodeURIComponent(secret)}`,
    { method: 'POST', body: formData },
    30000
  );

  if (!convertRes.ok) {
    const errText = await convertRes.text().catch(() => convertRes.statusText);
    throw new Error(`ConvertAPI (${convertRes.status}): ${errText.slice(0, 250)}`);
  }

  const result: any = await convertRes.json();
  const fileItem = result?.Files?.[0];
  if (fileItem?.FileData) {
    return assertValidPdfBuffer(Buffer.from(fileItem.FileData, 'base64'), 'ConvertAPI');
  }
  if (fileItem?.Url) {
    const fileRes = await fetchWithTimeout(fileItem.Url, { method: 'GET' }, 25000);
    if (!fileRes.ok) {
      throw new Error(`Gagal mengunduh PDF ConvertAPI (HTTP ${fileRes.status}).`);
    }
    return assertValidPdfBuffer(Buffer.from(await fileRes.arrayBuffer()), 'ConvertAPI');
  }

  throw new Error('ConvertAPI tidak mengembalikan file PDF yang valid.');
}

/**
 * Jalankan konversi DOCX -> PDF melalui rantai provider gratis yang terkonfigurasi.
 */
export async function convertDocxBufferToPdf(
  docxBuffer: Buffer,
  fileName: string
): Promise<PdfConversionResult> {
  const providers: Array<{ name: string; run: () => Promise<Buffer> }> = [];

  const gotenbergUrl = (
    process.env.DOCX_TO_PDF_API_URL ||
    process.env.VITE_DOCX_TO_PDF_API_URL ||
    ''
  ).trim();
  if (gotenbergUrl) {
    providers.push({
      name: 'Gotenberg',
      run: () => convertViaGotenberg(docxBuffer, fileName, gotenbergUrl),
    });
  }

  const iLovePublicKey = (
    process.env.ILOVEPDF_PUBLIC_KEY ||
    process.env.VITE_ILOVEPDF_PUBLIC_KEY ||
    ''
  ).trim();
  const iLoveSecretKey = (
    process.env.ILOVEPDF_SECRET_KEY ||
    process.env.VITE_ILOVEPDF_SECRET_KEY ||
    ''
  ).trim();
  if (iLovePublicKey) {
    providers.push({
      name: 'iLoveAPI',
      run: () => convertViaILovePdf(docxBuffer, fileName, iLovePublicKey, iLoveSecretKey),
    });
  }

  const cloudConvertKey = (process.env.CLOUDCONVERT_API_KEY || '').trim();
  if (cloudConvertKey) {
    providers.push({
      name: 'CloudConvert',
      run: () => convertViaCloudConvert(docxBuffer, fileName, cloudConvertKey),
    });
  }

  const gasPdfUrl = (
    process.env.GAS_PDF_CONVERTER_URL ||
    process.env.VITE_GAS_PDF_CONVERTER_URL ||
    ''
  ).trim();
  if (gasPdfUrl) {
    providers.push({
      name: 'Google Apps Script',
      run: () => convertViaGas(docxBuffer, fileName, gasPdfUrl),
    });
  }

  const convertApiSecret = (
    process.env.CONVERTAPI_SECRET ||
    process.env.VITE_CONVERTAPI_SECRET ||
    ''
  ).trim();
  if (convertApiSecret) {
    providers.push({
      name: 'ConvertAPI',
      run: () => convertViaConvertApi(docxBuffer, fileName, convertApiSecret),
    });
  }

  if (providers.length === 0) {
    throw new Error(
      'Server konversi PDF gratis belum dikonfigurasi. Atur salah satu env: DOCX_TO_PDF_API_URL (Gotenberg HF Spaces gratis), ILOVEPDF_PUBLIC_KEY (2.500/bln gratis), CLOUDCONVERT_API_KEY (10/hari gratis), atau GAS_PDF_CONVERTER_URL (Apps Script gratis). Sementara ini Anda tetap bisa menggunakan tombol Download Word (.docx).'
    );
  }

  const errors: string[] = [];
  for (const p of providers) {
    try {
      const pdfBuffer = await p.run();
      return { pdfBuffer, provider: p.name };
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.warn(`[PDF Converter] Provider ${p.name} gagal:`, msg);
      errors.push(`${p.name}: ${msg}`);
    }
  }

  throw new Error(`Semua layanan konversi PDF gagal (${errors.join(' | ')})`);
}
