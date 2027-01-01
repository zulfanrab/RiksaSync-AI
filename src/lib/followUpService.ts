/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Service Layer Modul Follow Up Klien:
 * - Mengelola CRUD Supabase untuk `clients` (Single Master), `fu_logs`, `fu_pekerjaan`,
 *   `fu_master_pilihan`, `fu_perlu_dicek`, dan `fu_settings`.
 * - Dilengkapi proteksi draf lokal (`localStorage`) agar saat simpan gagal, isian user tidak pernah hilang.
 */

import { supabase, isSupabaseConfigured } from './supabase';
import {
  DEFAULT_FOLLOWUP_SETTINGS,
  type FollowUpClient,
  type FollowUpEditHistoryItem,
  type FollowUpJob,
  type FollowUpLog,
  type FollowUpMasterCategory,
  type FollowUpMasterOption,
  type FollowUpPerluDicek,
  type FollowUpSettings,
} from '../types/followup';
import { getTodayWibIso } from './followUpEngine';

const LAST_KANAL_KEY = 'aksarasync_fu_last_kanal_v1';
const DRAFT_FU_KEY = 'aksarasync_fu_form_draft_v1';
const DRAFT_CLIENT_KEY = 'aksarasync_fu_client_draft_v1';

export interface FollowUpBundle {
  clients: FollowUpClient[];
  logs: FollowUpLog[];
  jobs: FollowUpJob[];
  masterOptions: FollowUpMasterOption[];
  perluDicek: FollowUpPerluDicek[];
  settings: FollowUpSettings;
  schemaMissing?: boolean;
}

export function getLastUsedKanal(): string {
  try {
    return localStorage.getItem(LAST_KANAL_KEY) || 'WhatsApp';
  } catch {
    return 'WhatsApp';
  }
}

export function saveLastUsedKanal(kanal: string): void {
  if (!kanal.trim()) return;
  try {
    localStorage.setItem(LAST_KANAL_KEY, kanal.trim());
  } catch {
    // ignore
  }
}

export function saveLocalFuDraft(keySuffix: string, payload: Record<string, unknown> | null): void {
  try {
    const key = `${DRAFT_FU_KEY}:${keySuffix}`;
    if (!payload) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data: payload }));
  } catch {
    // ignore
  }
}

export function loadLocalFuDraft<T = Record<string, unknown>>(keySuffix: string): T | null {
  try {
    const raw = localStorage.getItem(`${DRAFT_FU_KEY}:${keySuffix}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: T };
    if (!parsed?.data || !parsed.savedAt || Date.now() - parsed.savedAt > 7 * 24 * 3600 * 1000) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

export function saveLocalClientDraft(payload: Record<string, unknown> | null): void {
  try {
    if (!payload) localStorage.removeItem(DRAFT_CLIENT_KEY);
    else localStorage.setItem(DRAFT_CLIENT_KEY, JSON.stringify({ savedAt: Date.now(), data: payload }));
  } catch {
    // ignore
  }
}

export function loadLocalClientDraft<T = Record<string, unknown>>(): T | null {
  try {
    const raw = localStorage.getItem(DRAFT_CLIENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: T };
    if (!parsed?.data || !parsed.savedAt || Date.now() - parsed.savedAt > 7 * 24 * 3600 * 1000) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function isTableMissingError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

async function fetchPaginated<T>(
  table: string,
  orderCol: string,
  ascending = false,
  filterFn?: (q: any) => any
): Promise<{ data: T[]; error: any }> {
  if (!supabase) return { data: [], error: new Error('Supabase belum dikonfigurasi.') };
  const PAGE_SIZE = 1000;
  const all: T[] = [];
  let from = 0;

  while (true) {
    let q = supabase.from(table).select('*').order(orderCol, { ascending }).range(from, from + PAGE_SIZE - 1);
    if (filterFn) q = filterFn(q);
    const { data, error } = await q;
    if (error) return { data: all, error };
    const batch = (data || []) as T[];
    all.push(...batch);
    if (batch.length < PAGE_SIZE || from >= 15000) break;
    from += PAGE_SIZE;
  }
  return { data: all, error: null };
}

export async function loadFollowUpBundle(): Promise<FollowUpBundle> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum terkonfigurasi.');
  }

  const [clientsRes, logsRes, jobsRes, masterRes, reviewRes, settingsRes] = await Promise.all([
    fetchPaginated<FollowUpClient>('clients', 'client_name', true),
    fetchPaginated<FollowUpLog>('fu_logs', 'tanggal_fu', false),
    fetchPaginated<FollowUpJob>('fu_pekerjaan', 'tgl_pemeriksaan', false),
    supabase.from('fu_master_pilihan').select('*').eq('aktif', true).order('urutan', { ascending: true }),
    supabase.from('fu_perlu_dicek').select('*').eq('status_review', 'pending').order('created_at', { ascending: false }).limit(500),
    supabase.from('fu_settings').select('*').eq('id', 1).maybeSingle(),
  ]);

  if (isTableMissingError(logsRes.error) || isTableMissingError(jobsRes.error)) {
    return {
      clients: (clientsRes.data || []).map((c: any) => ({
        ...c,
        kode_klien: c.kode_klien || '',
        pic_name: c.pic_name || '',
        pic_phone: c.pic_phone || '',
      })),
      logs: [],
      jobs: [],
      masterOptions: [],
      perluDicek: [],
      settings: DEFAULT_FOLLOWUP_SETTINGS,
      schemaMissing: true,
    };
  }

  if (clientsRes.error) throw new Error(clientsRes.error.message || 'Gagal memuat daftar klien.');
  if (logsRes.error) throw new Error(logsRes.error.message || 'Gagal memuat riwayat follow up.');
  if (jobsRes.error) throw new Error(jobsRes.error.message || 'Gagal memuat data pekerjaan.');

  const settingsRow = settingsRes.data as any;
  const settings: FollowUpSettings = settingsRow
    ? {
        batas_fu_hari: Number(settingsRow.batas_fu_hari) || 7,
        jatuh_tempo_bulan: Number(settingsRow.jatuh_tempo_bulan) || 12,
        mulai_reachout_bulan: Number(settingsRow.mulai_reachout_bulan) || 3,
        updated_at: settingsRow.updated_at,
        updated_by: settingsRow.updated_by,
      }
    : DEFAULT_FOLLOWUP_SETTINGS;

  return {
    clients: (clientsRes.data || []).map((c: any) => ({
      ...c,
      kode_klien: c.kode_klien || '',
      pic_name: c.pic_name || '',
      pic_phone: c.pic_phone || '',
    })),
    logs: (logsRes.data || []) as FollowUpLog[],
    jobs: (jobsRes.data || []) as FollowUpJob[],
    masterOptions: ((masterRes.data || []) as FollowUpMasterOption[]),
    perluDicek: ((reviewRes.data || []) as FollowUpPerluDicek[]),
    settings,
    schemaMissing: false,
  };
}

export async function createOrUpdateClient(
  payload: {
    id?: string;
    client_name: string;
    grup?: string;
    jenis_klien?: string;
    pic_name?: string;
    pic_phone?: string;
    pic_2?: string;
    no_hp_2?: string;
    client_address?: string;
    bulan_target?: number | null;
    catatan?: string;
    nama_data_lama?: string;
    link_penawaran?: string;
    tgl_periksa_manual?: string | null;
  },
  actorName: string
): Promise<FollowUpClient> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }
  const cleanName = payload.client_name.trim();
  if (!cleanName) throw new Error('Nama klien wajib diisi.');

  const nowIso = new Date().toISOString();
  const currentYear = Number(getTodayWibIso().slice(0, 4)) || 2027;

  const rowData: Record<string, any> = {
    client_name: cleanName,
    grup: payload.grup?.trim() || null,
    jenis_klien: payload.jenis_klien?.trim() || null,
    pic_name: (payload.pic_name || '').trim(),
    pic_phone: (payload.pic_phone || '').trim(),
    pic_2: payload.pic_2?.trim() || null,
    no_hp_2: payload.no_hp_2?.trim() || null,
    client_address: payload.client_address?.trim() || null,
    bulan_target: payload.bulan_target || null,
    catatan: payload.catatan?.trim() || null,
    nama_data_lama: payload.nama_data_lama?.trim() || null,
    link_penawaran: payload.link_penawaran?.trim() || null,
    tgl_periksa_manual: payload.tgl_periksa_manual?.trim() || null,
    updated_by: actorName,
    updated_at: nowIso,
  };

  if (payload.id) {
    const { data, error } = await supabase
      .from('clients')
      .update(rowData)
      .eq('id', payload.id)
      .select('*')
      .single();
    if (error) throw new Error(error.message || 'Gagal memperbarui data klien.');
    return data as FollowUpClient;
  }

  rowData.tahun_input = currentYear;
  rowData.created_by = actorName;

  const { data, error } = await supabase.from('clients').insert([rowData]).select('*').single();
  if (error) {
    if (error.code === '23505') {
      throw new Error(`Klien "${cleanName}" sudah terdaftar di database.`);
    }
    throw new Error(error.message || 'Gagal menyimpan klien baru.');
  }
  return data as FollowUpClient;
}

export async function createFollowUpLog(
  payload: {
    client_id: string;
    kode_klien?: string;
    tanggal_fu: string;
    pic_internal?: string;
    kanal?: string;
    isi: string;
    tahap: string;
    fu_berikutnya?: string | null;
    catatan?: string;
    tracking_cashback?: string;
    link_dokumen?: string;
  },
  actorName: string
): Promise<FollowUpLog> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }
  if (!payload.client_id) throw new Error('Pilih klien terlebih dahulu.');
  if (!payload.isi.trim()) throw new Error('Isi pembicaraan wajib diisi.');
  if (!payload.tahap.trim()) throw new Error('Tahap follow up wajib dipilih.');

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('fu_logs')
    .insert([
      {
        client_id: payload.client_id,
        kode_klien: payload.kode_klien || null,
        tanggal_fu: payload.tanggal_fu || getTodayWibIso(),
        pic_internal: payload.pic_internal?.trim() || actorName,
        kanal: payload.kanal?.trim() || 'WhatsApp',
        isi: payload.isi.trim(),
        tahap: payload.tahap.trim(),
        fu_berikutnya: payload.fu_berikutnya?.trim() || null,
        catatan: payload.catatan?.trim() || null,
        tracking_cashback: payload.tracking_cashback?.trim() || null,
        link_dokumen: payload.link_dokumen?.trim() || null,
        created_by: actorName,
        updated_by: actorName,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ])
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Gagal menyimpan catatan follow up.');
  if (payload.kanal?.trim()) saveLastUsedKanal(payload.kanal.trim());
  return data as FollowUpLog;
}

export async function updateFollowUpLog(
  existing: FollowUpLog,
  patch: {
    tanggal_fu: string;
    pic_internal?: string;
    kanal?: string;
    isi: string;
    tahap: string;
    fu_berikutnya?: string | null;
    catatan?: string;
    tracking_cashback?: string;
    link_dokumen?: string;
  },
  actorName: string
): Promise<FollowUpLog> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }
  const nowIso = new Date().toISOString();
  const prevHistory = Array.isArray(existing.edit_history) ? existing.edit_history : [];
  const nextEntry: FollowUpEditHistoryItem = {
    edited_at: nowIso,
    edited_by: actorName,
    action: 'edit',
    before: {
      tanggal_fu: existing.tanggal_fu,
      isi: existing.isi,
      tahap: existing.tahap,
      fu_berikutnya: existing.fu_berikutnya,
      kanal: existing.kanal,
      pic_internal: existing.pic_internal,
      catatan: existing.catatan,
    },
  };

  const { data, error } = await supabase
    .from('fu_logs')
    .update({
      tanggal_fu: patch.tanggal_fu,
      pic_internal: patch.pic_internal?.trim() || null,
      kanal: patch.kanal?.trim() || null,
      isi: patch.isi.trim(),
      tahap: patch.tahap.trim(),
      fu_berikutnya: patch.fu_berikutnya?.trim() || null,
      catatan: patch.catatan?.trim() || null,
      tracking_cashback: patch.tracking_cashback?.trim() || null,
      link_dokumen: patch.link_dokumen?.trim() || null,
      edit_history: [...prevHistory.slice(-19), nextEntry],
      updated_by: actorName,
      updated_at: nowIso,
    })
    .eq('id', existing.id)
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Gagal memperbarui catatan follow up.');
  return data as FollowUpLog;
}

/**
 * Soft-delete FU yang salah input — tetap mencatat siapa & kapan menghapus di database!
 */
export async function softDeleteFollowUpLog(
  existing: FollowUpLog,
  actorName: string
): Promise<FollowUpLog> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }
  const nowIso = new Date().toISOString();
  const prevHistory = Array.isArray(existing.edit_history) ? existing.edit_history : [];
  const nextEntry: FollowUpEditHistoryItem = {
    edited_at: nowIso,
    edited_by: actorName,
    action: 'delete',
    before: {
      tanggal_fu: existing.tanggal_fu,
      isi: existing.isi,
      tahap: existing.tahap,
      fu_berikutnya: existing.fu_berikutnya,
    },
  };

  const { data, error } = await supabase
    .from('fu_logs')
    .update({
      deleted_at: nowIso,
      deleted_by: actorName,
      updated_at: nowIso,
      updated_by: actorName,
      edit_history: [...prevHistory.slice(-19), nextEntry],
    })
    .eq('id', existing.id)
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Gagal menghapus catatan follow up.');
  return data as FollowUpLog;
}

export async function createFollowUpJob(
  payload: {
    client_id: string;
    kode_klien?: string;
    tgl_pemeriksaan: string;
    lokasi?: string;
    jenis_alat?: string;
    no_bap?: string;
    link_penawaran?: string;
    link_invoice?: string;
    link_faktur_pajak?: string;
    link_kwitansi?: string;
    link_bap?: string;
    link_laporan?: string;
    link_suket?: string;
    catatan?: string;
  },
  actorName: string
): Promise<FollowUpJob> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('fu_pekerjaan')
    .insert([
      {
        client_id: payload.client_id,
        kode_klien: payload.kode_klien || null,
        tgl_pemeriksaan: payload.tgl_pemeriksaan || null,
        lokasi: payload.lokasi?.trim() || null,
        jenis_alat: payload.jenis_alat?.trim() || null,
        no_bap: payload.no_bap?.trim() || null,
        link_penawaran: payload.link_penawaran?.trim() || null,
        link_invoice: payload.link_invoice?.trim() || null,
        link_faktur_pajak: payload.link_faktur_pajak?.trim() || null,
        link_kwitansi: payload.link_kwitansi?.trim() || null,
        link_bap: payload.link_bap?.trim() || null,
        link_laporan: payload.link_laporan?.trim() || null,
        link_suket: payload.link_suket?.trim() || null,
        catatan: payload.catatan?.trim() || null,
        created_by: actorName,
        updated_by: actorName,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ])
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Gagal menyimpan data pekerjaan.');
  return data as FollowUpJob;
}

export async function deleteFollowUpJob(jobId: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase) throw new Error('Koneksi Supabase belum aktif.');
  const { error } = await supabase.from('fu_pekerjaan').delete().eq('id', jobId);
  if (error) throw new Error(error.message || 'Gagal menghapus data pekerjaan.');
}

export async function addMasterOption(
  kategori: FollowUpMasterCategory,
  nilai: string,
  actorName: string
): Promise<FollowUpMasterOption> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }
  const clean = nilai.trim();
  if (!clean) throw new Error('Nilai pilihan tidak boleh kosong.');

  const { data, error } = await supabase
    .from('fu_master_pilihan')
    .upsert(
      [{ kategori, nilai: clean, urutan: 99, aktif: true, created_by: actorName }],
      { onConflict: 'kategori,nilai' }
    )
    .select('*')
    .single();

  if (error) throw new Error(error.message || 'Gagal menambah pilihan baru.');
  return data as FollowUpMasterOption;
}

export async function saveFollowUpSettings(
  next: FollowUpSettings,
  actorName: string
): Promise<FollowUpSettings> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }
  const payload = {
    id: 1,
    batas_fu_hari: Math.max(1, Math.min(90, Math.round(next.batas_fu_hari) || 7)),
    jatuh_tempo_bulan: Math.max(1, Math.min(60, Math.round(next.jatuh_tempo_bulan) || 12)),
    mulai_reachout_bulan: Math.max(1, Math.min(12, Math.round(next.mulai_reachout_bulan) || 3)),
    updated_at: new Date().toISOString(),
    updated_by: actorName,
  };
  const { data, error } = await supabase
    .from('fu_settings')
    .upsert([payload], { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throw new Error(error.message || 'Gagal menyimpan pengaturan.');
  return {
    batas_fu_hari: data.batas_fu_hari,
    jatuh_tempo_bulan: data.jatuh_tempo_bulan,
    mulai_reachout_bulan: data.mulai_reachout_bulan,
    updated_at: data.updated_at,
    updated_by: data.updated_by,
  };
}

export async function resolvePerluDicekItem(
  item: FollowUpPerluDicek,
  resolution:
    | { action: 'ignore' }
    | {
        action: 'promote';
        client: FollowUpClient;
        overrideDate?: string;
        overrideTahap?: string;
      },
  actorName: string
): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }
  const nowIso = new Date().toISOString();

  if (resolution.action === 'promote') {
    const raw = item.raw_payload || {};
    if (item.sumber === 'follow_up') {
      const tgl = (resolution.overrideDate || raw.tanggal_fu || '').trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) {
        throw new Error('Tanggal follow up (YYYY-MM-DD) wajib diisi untuk memindahkan baris ini.');
      }
      await supabase.from('fu_logs').upsert(
        [
          {
            client_id: resolution.client.id,
            kode_klien: resolution.client.kode_klien || null,
            tanggal_fu: tgl,
            pic_internal: (raw.pic_internal || '').trim() || actorName,
            kanal: (raw.kanal || '').trim() || null,
            isi: (raw.isi || '').trim() || '(Hasil pemulihan data impor)',
            tahap: (resolution.overrideTahap || raw.tahap || '').trim() || null,
            fu_berikutnya: /^\d{4}-\d{2}-\d{2}$/.test((raw.fu_berikutnya || '').trim().slice(0, 10))
              ? raw.fu_berikutnya.trim().slice(0, 10)
              : null,
            catatan: (raw.catatan || '').trim() || null,
            tracking_cashback: (raw.tracking_cashback || '').trim() || null,
            link_dokumen: (raw.link_dokumen || '').trim() || null,
            baris_excel: item.baris_excel || null,
            import_key: `resolved_${item.import_key}`,
            created_by: actorName,
            updated_by: actorName,
          },
        ],
        { onConflict: 'import_key' }
      );
    } else {
      const tgl = (resolution.overrideDate || raw.tgl_pemeriksaan || '').trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) {
        throw new Error('Tanggal pemeriksaan (YYYY-MM-DD) wajib diisi untuk memindahkan baris ini.');
      }
      await supabase.from('fu_pekerjaan').upsert(
        [
          {
            client_id: resolution.client.id,
            kode_klien: resolution.client.kode_klien || null,
            tgl_pemeriksaan: tgl,
            lokasi: (raw.lokasi || '').trim() || null,
            jenis_alat: (raw.jenis_alat || '').trim() || null,
            no_bap: (raw.no_bap || '').trim() || null,
            link_penawaran: (raw.link_penawaran || '').trim() || null,
            link_invoice: (raw.link_invoice || '').trim() || null,
            link_faktur_pajak: (raw.link_faktur_pajak || '').trim() || null,
            link_kwitansi: (raw.link_kwitansi || '').trim() || null,
            link_bap: (raw.link_bap || '').trim() || null,
            link_laporan: (raw.link_laporan || '').trim() || null,
            link_suket: (raw.link_suket || '').trim() || null,
            catatan: (raw.catatan || '').trim() || null,
            nama_data_lama: (raw.nama_data_lama || '').trim() || null,
            baris_excel: item.baris_excel || null,
            import_key: `resolved_${item.import_key}`,
            created_by: actorName,
            updated_by: actorName,
          },
        ],
        { onConflict: 'import_key' }
      );
    }
  }

  const { error } = await supabase
    .from('fu_perlu_dicek')
    .update({
      status_review: resolution.action === 'ignore' ? 'ignored' : 'resolved',
      resolved_at: nowIso,
      resolved_by: actorName,
    })
    .eq('id', item.id);

  if (error) throw new Error(error.message || 'Gagal memperbarui status Perlu Dicek.');
}
