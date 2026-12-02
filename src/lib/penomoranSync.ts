/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PnNomor, PnJenis } from '../types/penomoran';

export interface SyncResult {
  success: boolean;
  message: string;
  count?: number;
  error?: string;
  tab?: string;
  no?: string;
}

const DEFAULT_GAS_PENOMORAN_URL = 'https://script.google.com/macros/s/AKfycbypLuxlpxS9ua52Wn05CC5HynEFIttYkxYbC_uEkmf8Jl_S9SCEpv-azrR3o7J4pbB5Xw/exec';
const GAS_URL_REGEX = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const SYNC_TIMEOUT_MS = 25000;

export function isValidGasPenomoranUrl(url: string): boolean {
  return GAS_URL_REGEX.test((url || '').trim());
}

export function getGasPenomoranUrl(): string {
  if (typeof window !== 'undefined') {
    const customUrl = localStorage.getItem('gas_penomoran_url');
    if (customUrl && isValidGasPenomoranUrl(customUrl)) return customUrl.trim();
  }
  const envUrl = (import.meta.env.VITE_GAS_PENOMORAN_URL as string) || '';
  if (envUrl && isValidGasPenomoranUrl(envUrl)) return envUrl.trim();
  return DEFAULT_GAS_PENOMORAN_URL;
}

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs = SYNC_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function parseGasJsonResponse(res: Response): Promise<{ ok: boolean; data: any; error?: string }> {
  const text = await res.text().catch(() => '');
  if (!text) {
    return { ok: res.ok, data: { success: res.ok } };
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed?.error || parsed?.success === false) {
      return { ok: false, data: parsed, error: parsed?.error || parsed?.message || 'Google Apps Script mengembalikan error.' };
    }
    return { ok: res.ok, data: parsed };
  } catch {
    // GAS sometimes returns an HTML login/error page with HTTP 200
    if (/<!doctype html|<html/i.test(text)) {
      return { ok: false, data: null, error: 'Google Apps Script mengembalikan halaman HTML (periksa izin deploy Web App).' };
    }
    return { ok: res.ok, data: { success: res.ok, raw: text } };
  }
}

/**
 * Sinkronisasi single record nomor ke Google Sheets (Nomor Baru atau Pembatalan).
 * Menggunakan Content-Type: 'text/plain;charset=utf-8' agar tidak memicu preflight CORS
 * yang ditolak oleh Google Apps Script, dengan fallback otomatis ke server proxy /api/penomoran/sync-sheets.
 */
export async function syncSingleNomorToSheets(
  nomor: PnNomor,
  jenis: PnJenis,
  creatorName: string,
  revisiDariNo?: number | null
): Promise<SyncResult> {
  const gasUrl = getGasPenomoranUrl();

  const formattedRecord = {
    id: nomor.id,
    jenis_kode: jenis.kode,
    jenis_nama: jenis.nama,
    pad_digit: jenis.pad_digit,
    tahun: nomor.tahun,
    no_urut: nomor.no_urut,
    tanggal: nomor.tanggal,
    dibuat_oleh_nama: creatorName,
    klien: nomor.klien || '',
    perihal: nomor.perihal || '',
    ref: nomor.ref || '',
    revisi_dari_no: revisiDariNo !== undefined ? revisiDariNo : (nomor.revisi_dari_no || null),
    status: nomor.status,
    alasan_batal: nomor.alasan_batal || ''
  };

  const payload = { record: formattedRecord };

  // 1. Coba kirim langsung ke Google Apps Script Web App (CORS Simple Request via text/plain)
  try {
    const directRes = await fetchWithTimeout(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    const parsed = await parseGasJsonResponse(directRes);
    if (parsed.ok) {
      const data = parsed.data || {};
      return {
        success: true,
        message: `Tersinkron ke Google Sheets (${data.tab || jenis.nama} No. ${data.no || nomor.no_urut})`,
        tab: data.tab,
        no: data.no
      };
    }
    console.warn('[GAS Direct Sync returned error]:', parsed.error);
  } catch (directErr) {
    console.warn('[GAS Direct Sync Info: Mencoba melalui server proxy]', directErr);
  }

  // 2. Fallback melalui backend server proxy
  try {
    const proxyRes = await fetchWithTimeout('/api/penomoran/sync-sheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, gas_url: gasUrl })
    });

    const parsed = await parseGasJsonResponse(proxyRes);
    if (parsed.ok) {
      const data = parsed.data || {};
      return {
        success: true,
        message: data.message || `Tersinkron ke Google Sheets via Server Proxy.`
      };
    }

    return {
      success: false,
      message: parsed.error || parsed.data?.error || 'Server proxy gagal memperbarui Google Sheets.'
    };
  } catch (proxyErr: any) {
    return {
      success: false,
      message: proxyErr?.name === 'AbortError'
        ? 'Koneksi ke server sinkronisasi Google Sheets timeout (>25 detik).'
        : (proxyErr?.message || 'Gagal menghubungi server sinkronisasi Google Sheets.')
    };
  }
}

export interface SyncProgressInfo {
  current: number;
  total: number;
  percent: number;
  message: string;
}

/**
 * Sinkronisasi Seluruh Nomor ke Google Sheets (Batch Chunking Anti-Timeout)
 * Mengelompokkan per jenis dokumen (maks 35 baris per batch) agar rapi dan anti-timeout.
 */
export async function syncAllNomorToSheets(
  allNomor: PnNomor[],
  allJenis: PnJenis[],
  onProgress?: (info: SyncProgressInfo) => void
): Promise<SyncResult> {
  const gasUrl = getGasPenomoranUrl();
  const jenisMap = new Map(allJenis.map(j => [j.id, j]));
  const nomorIdToUrut = new Map(allNomor.map(n => [n.id, n.no_urut]));

  // Urutkan per jenis_kode -> tahun -> no_urut ASC
  const sortedNomor = [...allNomor].sort((a, b) => {
    const kodeA = jenisMap.get(a.jenis_id)?.kode || '';
    const kodeB = jenisMap.get(b.jenis_id)?.kode || '';
    if (kodeA !== kodeB) return kodeA.localeCompare(kodeB);
    if (Number(a.tahun) !== Number(b.tahun)) return Number(a.tahun) - Number(b.tahun);
    return Number(a.no_urut) - Number(b.no_urut);
  });

  const formattedRecords = sortedNomor.map(n => {
    const j = jenisMap.get(n.jenis_id);
    const resolvedRevNo = n.revisi_dari_no ?? (n.revisi_dari ? nomorIdToUrut.get(n.revisi_dari) ?? null : null);
    return {
      id: n.id,
      jenis_kode: j?.kode || '',
      jenis_nama: j?.nama || '',
      pad_digit: j?.pad_digit || null,
      tahun: n.tahun,
      no_urut: n.no_urut,
      tanggal: n.tanggal,
      dibuat_oleh_nama: n.dibuat_oleh_nama || 'Admin ARP',
      klien: n.klien || '',
      perihal: n.perihal || '',
      ref: n.ref || '',
      revisi_dari_no: resolvedRevNo,
      status: n.status,
      alasan_batal: n.alasan_batal || ''
    };
  });

  const total = formattedRecords.length;
  if (total === 0) {
    return {
      success: true,
      message: 'Tidak ada data nomor yang perlu disinkronkan.',
      count: 0
    };
  }

  // Kelompokkan per jenis_kode lalu pecah maksimal 35 baris per batch
  const CHUNK_SIZE = 35;
  const grouped = new Map<string, typeof formattedRecords>();
  for (const rec of formattedRecords) {
    const key = rec.jenis_kode || '__unknown__';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(rec);
  }

  const chunks: typeof formattedRecords[] = [];
  for (const groupRecords of grouped.values()) {
    for (let i = 0; i < groupRecords.length; i += CHUNK_SIZE) {
      chunks.push(groupRecords.slice(i, i + CHUNK_SIZE));
    }
  }

  let processed = 0;
  let succeededCount = 0;
  let failedBatches = 0;

  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    const chunk = chunks[cIdx];
    const chunkNum = cIdx + 1;
    const totalChunks = chunks.length;

    onProgress?.({
      current: processed,
      total,
      percent: Math.round((processed / total) * 100),
      message: `Menyinkronkan batch ${chunkNum}/${totalChunks} (${processed}/${total} data)...`
    });

    let chunkSuccess = false;
    let lastError = '';

    // 1. Coba direct fetch ke Google Apps Script terlebih dahulu
    try {
      const directRes = await fetchWithTimeout(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'batch_upsert',
          records: chunk
        })
      });

      const parsed = await parseGasJsonResponse(directRes);
      if (parsed.ok) {
        chunkSuccess = true;
      } else {
        lastError = parsed.error || `HTTP ${directRes.status}`;
      }
    } catch (directErr: any) {
      lastError = directErr?.name === 'AbortError' ? 'Direct GAS timeout' : (directErr?.message || 'Direct GAS sync failed');
    }

    // 2. Fallback melalui server proxy jika direct fetch ditolak/error
    if (!chunkSuccess) {
      try {
        const proxyRes = await fetchWithTimeout('/api/penomoran/sync-sheets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'batch_upsert',
            gas_url: gasUrl,
            records: chunk
          })
        });

        const parsed = await parseGasJsonResponse(proxyRes);
        if (parsed.ok) {
          chunkSuccess = true;
        } else {
          lastError = parsed.error || `Proxy HTTP ${proxyRes.status}`;
        }
      } catch (proxyErr: any) {
        lastError = proxyErr?.name === 'AbortError' ? 'Proxy sync timeout' : (proxyErr?.message || 'Proxy sync failed');
      }
    }

    if (chunkSuccess) {
      succeededCount += chunk.length;
    } else {
      console.warn(`[Sync Batch Warning]: Batch ${chunkNum} mengalami kendala: ${lastError}`);
      failedBatches++;
    }

    processed += chunk.length;
    onProgress?.({
      current: Math.min(processed, total),
      total,
      percent: Math.round((Math.min(processed, total) / total) * 100),
      message: `Diproses ${Math.min(processed, total)} dari ${total} data (${succeededCount} berhasil)...`
    });

    // Istirahat singkat 120ms antar batch agar browser dan Google Sheets responsif
    if (cIdx < chunks.length - 1) {
      await new Promise(r => setTimeout(r, 120));
    }
  }

  return {
    success: failedBatches === 0,
    message: failedBatches > 0
      ? `Sinkronisasi selesai sebagian (${succeededCount}/${total} berhasil, ${failedBatches} batch gagal). Periksa koneksi Google Apps Script.`
      : `Berhasil menyinkronkan seluruh ${succeededCount} nomor ke Google Sheets tanpa ada yang terlewat!`,
    count: succeededCount
  };
}

