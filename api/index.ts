/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express from 'express';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { GoogleGenAI, Type } from '@google/genai';
import webpush from 'web-push';
import { google } from 'googleapis';
import { Readable } from 'stream';
import crypto from 'crypto';

// ── Google Drive API Setup ─────────────────────────────────────────────────
const GOOGLE_CLIENT_EMAIL = process.env.GOOGLE_CLIENT_EMAIL || '';
const GOOGLE_PRIVATE_KEY = process.env.GOOGLE_PRIVATE_KEY || '';
const GOOGLE_DRIVE_FOLDER_ID = process.env.GOOGLE_DRIVE_FOLDER_ID || '';

let driveConfigStatus = 'Not Configured';
let googleAuth: any = null;

if (GOOGLE_CLIENT_EMAIL && GOOGLE_PRIVATE_KEY) {
  try {
    let formattedKey = GOOGLE_PRIVATE_KEY.trim();
    // Strip wrapping quotes if present
    if (formattedKey.startsWith('"') && formattedKey.endsWith('"')) {
      formattedKey = formattedKey.substring(1, formattedKey.length - 1);
    }
    if (formattedKey.startsWith("'") && formattedKey.endsWith("'")) {
      formattedKey = formattedKey.substring(1, formattedKey.length - 1);
    }
    formattedKey = formattedKey.replace(/\\n/g, '\n');

    googleAuth = new google.auth.JWT({
      email: GOOGLE_CLIENT_EMAIL,
      key: formattedKey,
      scopes: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/drive']
    });
    driveConfigStatus = 'Configured Successfully';
    console.log('[Google Drive] Authenticated successfully with Service Account.');
  } catch (err: any) {
    driveConfigStatus = `Error: ${err.message}`;
    console.error('[Google Drive] Configuration failed:', err.message);
  }
} else {
  console.warn('[Google Drive] Credentials not set. Drive uploads will be disabled.');
}

// ── VAPID Setup for Web Push ───────────────────────────────────────────────
const VAPID_PUBLIC_KEY = (process.env.VAPID_PUBLIC_KEY || '').trim();
const VAPID_PRIVATE_KEY = (process.env.VAPID_PRIVATE_KEY || '').trim();
const VAPID_SUBJECT = (process.env.VAPID_SUBJECT || 'mailto:admin@aksarasync.com').trim();
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
const GEMINI_FALLBACK_MODELS = Array.from(
  new Set([GEMINI_MODEL, 'gemini-2.5-flash-lite', 'gemini-2.0-flash'].filter(Boolean))
);
const GAS_URL_ALLOWLIST = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

function getWibTodayMeta(): { iso: string; label: string } {
  const now = new Date();
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth() + 1;
  const d = wib.getUTCDate();
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  return {
    iso,
    label: `${days[wib.getUTCDay()]}, ${d} ${months[m - 1]} ${y}`,
  };
}

function addDaysServerIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

const SERVER_EXTERNAL_ROLE_RE = /\b(eksternal|external|mitra|vendor|freelance)\b/i;

function isInternalManpowerServer(m: any): boolean {
  if (!m || m.status_aktif === false) return false;
  const st = String(m.status || '').trim().toLowerCase();
  const kat = String(m.kategori_tim || '').trim().toLowerCase();
  const role = String(m.role || '').trim();
  const jabatan = String(m.jabatan_resmi || '').trim();
  if (st === 'external' || st === 'eksternal') return false;
  if (kat === 'eksternal' || kat === 'external') return false;
  if (SERVER_EXTERNAL_ROLE_RE.test(role) || SERVER_EXTERNAL_ROLE_RE.test(jabatan)) return false;
  return true;
}

function buildCompactServerContext(dbState: DBState): string {
  const { iso: todayIso, label: todayLabel } = getWibTodayMeta();
  const winStart = addDaysServerIso(todayIso, -14);
  const winEnd = addDaysServerIso(todayIso, 45);
  const mpById = new Map(dbState.manpower.map(m => [m.id, m]));
  const unitById = new Map(dbState.units.map(u => [u.id, u.unit_name]));

  const internalTeam = dbState.manpower
    .filter(isInternalManpowerServer)
    .map(m => `${m.name} (${m.role}${m.skp?.length ? `, SKP: ${m.skp.join('/')}` : ''})`);

  const schedulesLines = dbState.schedules
    .filter(s => {
      if (s.status === 'Cancelled' || !s.start_date) return false;
      const end = s.end_date || s.start_date;
      return s.start_date <= winEnd && end >= winStart;
    })
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
    .slice(0, 60)
    .map((s: any) => {
      const team: string[] = [];
      if (!s.hide_lead_expert && s.lead_expert_id) {
        const lead = mpById.get(s.lead_expert_id);
        if (lead) team.push(`${lead.name} (Lead)`);
      }
      for (const sid of s.support_ids || []) {
        if (!sid) continue;
        if (sid.startsWith('vendor:')) team.push(`${sid.slice(7)} (Vendor)`);
        else {
          const p = mpById.get(sid);
          if (p) team.push(p.name);
        }
      }
      const unitTxt =
        Array.isArray(s.unit_descriptions) && s.unit_descriptions.length > 0
          ? s.unit_descriptions.join(', ')
          : (s.unit_ids || []).map((id: string) => unitById.get(id)).filter(Boolean).join(', ');
      const agenda = s.agenda_type === 'Lainnya' ? s.manual_agenda || 'Lainnya' : s.agenda_type || 'Riksa Uji';
      const span = s.end_date && s.end_date > s.start_date ? `${s.start_date}..${s.end_date}` : s.start_date;
      return `[${span}] ${s.client_name} | ${agenda} | ${s.priority} | ${s.status} | Tim: ${team.join(', ') || '-'}${unitTxt ? ` | Unit: ${unitTxt}` : ''}`;
    });

  const absencesLines = (dbState.absences || [])
    .filter(a => a.date >= winStart && a.date <= winEnd)
    .map(a => `[${a.date}] ${mpById.get(a.manpower_id)?.name || a.manpower_id}: ${a.absence_type}${a.reason ? ` (${a.reason})` : ''}`);

  return [
    `Tanggal & Hari Sekarang (WIB): ${todayLabel} (${todayIso})`,
    `Tim Internal Aktif (${internalTeam.length}): ${internalTeam.join('; ') || '-'}`,
    `Jadwal Aktif (${schedulesLines.length} dalam rentang ${winStart} s.d. ${winEnd}):`,
    schedulesLines.join('\n') || '(Kosong)',
    absencesLines.length > 0 ? `Ketidakhadiran:\n${absencesLines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

async function generateGeminiFast(
  ai: GoogleGenAI,
  params: {
    contents: any;
    systemInstruction: string;
    timeoutMs?: number;
    responseMimeType?: string;
    responseSchema?: any;
  }
): Promise<string> {
  const timeoutMs = params.timeoutMs ?? 7000;
  let lastError: any = null;

  for (const model of GEMINI_FALLBACK_MODELS) {
    try {
      const config: Record<string, any> = {
        systemInstruction: params.systemInstruction,
      };
      if (params.responseMimeType) {
        config.responseMimeType = params.responseMimeType;
      }
      if (params.responseSchema) {
        config.responseSchema = params.responseSchema;
      }
      // Matikan thinking budget pada Gemini 2.5 agar respon cepat (<2 detik) dan tidak kena timeout serverless
      if (/^gemini-2\.5/i.test(model)) {
        config.thinkingConfig = { thinkingBudget: 0 };
      }

      const callPromise = ai.models.generateContent({
        model,
        contents: params.contents,
        config,
      });

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Gemini timeout (${timeoutMs}ms) pada model ${model}`)), timeoutMs)
      );

      const response = await Promise.race([callPromise, timeoutPromise]);
      const text = response?.text?.trim();
      if (text) return text;
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || err);
      console.warn(`[AI Fallback] Model ${model} gagal (${msg.slice(0, 120)}), mencoba fallback berikutnya...`);
    }
  }

  throw lastError || new Error('Semua model Gemini sedang tidak tersedia.');
}

let cachedAdminSupabase: SupabaseClient<any, any, any> | null = null;
function getAdminSupabase(): SupabaseClient<any, any, any> | null {
  if (cachedAdminSupabase) return cachedAdminSupabase;
  const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const supabaseKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!supabaseUrl || !supabaseKey || !supabaseUrl.startsWith('https://')) {
    return null;
  }
  cachedAdminSupabase = createClient(supabaseUrl, supabaseKey);
  return cachedAdminSupabase;
}

function sanitizeManpowerForAI(manpower: Manpower[]) {
  return manpower
    .filter((m: any) => m.status_aktif !== false)
    .map((m: any) => {
      const { nik, ...safe } = m;
      return safe;
    });
}

let pushConfigStatus = 'Not Configured';

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    pushConfigStatus = 'Configured Successfully';
    console.log('[Push] VAPID keys configured successfully.');
  } catch (err: any) {
    pushConfigStatus = `Error: ${err.message}`;
    console.error('[Push] VAPID configuration failed:', err.message);
  }
} else {
  console.warn('[Push] VAPID keys not configured. Push notifications will not work.');
}

// --- Type Interfaces ---
export interface Manpower {
  id: string;
  name: string;
  role: string;
  status: 'internal' | 'external';
  skp: string[]; // List of SKP licenses/skills
}

export interface Unit {
  id: string;
  unit_name: string;
  required_skp: string;
}

export interface Schedule {
  id: string;
  client_name: string;
  pic_name: string;
  pic_phone?: string; // Contact PIC
  start_date: string; // YYYY-MM-DD
  end_date: string;   // YYYY-MM-DD
  start_time?: string; // Optional HH:MM
  end_time?: string;   // Optional HH:MM
  unit_ids?: string[]; // Array of Unit IDs (optional for non-technical)
  lead_expert_id?: string; // Optional for non-technical
  support_ids: string[]; // Array of Support Manpower IDs
  priority: 'P1' | 'P2' | 'P3'; // P1: Critical, P2: High, P3: Medium
  status: 'Draft' | 'Scheduled' | 'Completed' | 'Cancelled';
  unit_descriptions?: string[]; // Optional unit descriptions
  created_by?: string;
  updated_by?: string;
  agenda_type?: string;        // 'Riksa Uji' | 'Meeting' | 'Survey' | 'Lainnya'
  manual_agenda?: string;      // Manual text input for 'Lainnya'
  is_until_finished?: boolean; // Until finished option
  location?: string;           // Meeting or Survey Location
}

export interface AppUser {
  id: string;
  username: string;
  role: string;
}

export interface ManpowerAbsence {
  id: string;
  manpower_id: string;
  date: string; // YYYY-MM-DD
  absence_type: 'Sakit' | 'Cuti' | 'Izin';
  reason?: string;
}

export interface DBState {
  manpower: Manpower[];
  units: Unit[];
  schedules: Schedule[];
  absences: ManpowerAbsence[];
}

// --- Database Manager ---
export class DatabaseManager {
  private supabase: any = null;

  constructor() {
    this.initDatabase();
  }

  private initDatabase() {
    const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
    const supabaseKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

    if (supabaseUrl && supabaseKey && supabaseUrl.startsWith('https://')) {
      try {
        this.supabase = createClient(supabaseUrl, supabaseKey);
        console.log('Supabase client successfully initialized on backend.');
      } catch (err) {
        console.error('Failed to initialize Supabase client:', err);
      }
    } else {
      console.error('Supabase credentials not configured in backend environment.');
    }
  }

  // --- Manpower API ---
  async getManpower(): Promise<Manpower[]> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('manpower').select('*');
    if (error) {
      throw new Error(`Error fetching manpower: ${error.message}`);
    }
    return data as Manpower[];
  }

  async addManpower(person: Omit<Manpower, 'id'>): Promise<Manpower> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('manpower').insert([person]).select();
    if (error) {
      throw new Error(`Error adding manpower: ${error.message}`);
    }
    if (!data || data.length === 0) {
      throw new Error('Failed to insert manpower: No data returned');
    }
    return data[0] as Manpower;
  }

  // --- Units API ---
  async getUnits(): Promise<Unit[]> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('units').select('*');
    if (error) {
      throw new Error(`Error fetching units: ${error.message}`);
    }
    return data as Unit[];
  }

  async addUnit(unit: Omit<Unit, 'id'>): Promise<Unit> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('units').insert([unit]).select();
    if (error) {
      throw new Error(`Error adding unit: ${error.message}`);
    }
    if (!data || data.length === 0) {
      throw new Error('Failed to insert unit: No data returned');
    }
    return data[0] as Unit;
  }

  // --- Schedules API ---
  async getSchedules(): Promise<Schedule[]> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('schedules').select('*');
    if (error) {
      throw new Error(`Error fetching schedules: ${error.message}`);
    }
    return data as Schedule[];
  }

  async addSchedule(schedule: Omit<Schedule, 'id'>): Promise<Schedule> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('schedules').insert([schedule]).select();
    if (error) {
      throw new Error(`Error adding schedule: ${error.message}`);
    }
    if (!data || data.length === 0) {
      throw new Error('Failed to insert schedule: No data returned');
    }
    return data[0] as Schedule;
  }

  async updateSchedule(id: string, updates: Partial<Schedule>): Promise<Schedule | null> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('schedules').update(updates).eq('id', id).select();
    if (error) {
      throw new Error(`Error updating schedule: ${error.message}`);
    }
    if (!data || data.length === 0) {
      return null;
    }
    return data[0] as Schedule;
  }

  async deleteSchedule(id: string): Promise<boolean> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { error } = await this.supabase.from('schedules').delete().eq('id', id);
    if (error) {
      throw new Error(`Error deleting schedule: ${error.message}`);
    }
    return true;
  }

  async getAppUsers(): Promise<AppUser[]> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('app_users').select('*');
    if (error) {
      throw new Error(`Error fetching app_users: ${error.message}`);
    }
    return data as AppUser[];
  }

  // --- Absences API ---
  async getAbsences(): Promise<ManpowerAbsence[]> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('manpower_absences').select('*');
    if (error) {
      console.warn(`Error fetching manpower_absences: ${error.message}`);
      return [];
    }
    return data as ManpowerAbsence[];
  }

  async addAbsence(absence: Omit<ManpowerAbsence, 'id'>): Promise<ManpowerAbsence> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { data, error } = await this.supabase.from('manpower_absences').insert([absence]).select();
    if (error) {
      throw new Error(`Error adding absence: ${error.message}`);
    }
    if (!data || data.length === 0) {
      throw new Error('Failed to insert absence: No data returned');
    }
    return data[0] as ManpowerAbsence;
  }

  async deleteAbsence(manpowerId: string, date: string): Promise<boolean> {
    if (!this.supabase) {
      throw new Error('Supabase is not configured on the backend.');
    }
    const { error } = await this.supabase.from('manpower_absences').delete().match({ manpower_id: manpowerId, date });
    if (error) {
      throw new Error(`Error deleting absence: ${error.message}`);
    }
    return true;
  }

  async getFullState(): Promise<DBState> {
    const [manpower, units, schedules, absences] = await Promise.all([
      this.getManpower(),
      this.getUnits(),
      this.getSchedules(),
      this.getAbsences().catch(() => [] as ManpowerAbsence[])
    ]);
    return { manpower, units, schedules, absences };
  }

  isSupabaseConnected(): boolean {
    return !!this.supabase;
  }
}

const dbManager = new DatabaseManager();

// --- AI Engine & Helpers ---
let aiClient: GoogleGenAI | null = null;

function getAIClient(): GoogleGenAI {
  if (!aiClient) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error('GEMINI_API_KEY is not defined in environment variables.');
    }
    aiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

export function isGeminiConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

function localDeterministicPlotter(
  newSchedule: {
    client_name: string;
    pic_name: string;
    start_date: string;
    end_date: string;
    unit_ids: string[];
    priority: 'P1' | 'P2' | 'P3';
    agenda_type?: string;
  },
  dbState: DBState
): {
  recommendedLeadExpertId: string;
  recommendedSupportIds: string[];
  rescheduleAdvice: string;
  reasoning: string;
} {
  const { manpower, units, schedules, absences = [] } = dbState;
  const activeManpower = manpower.filter((m: any) => m.status_aktif !== false);
  const internalActiveManpower = activeManpower.filter(isInternalManpowerServer);
  const isRiksaUji = !newSchedule.agenda_type || newSchedule.agenda_type === 'Riksa Uji';

  const checkOverlap = (start1: string, end1: string, start2: string, end2: string) => {
    return start1 <= end2 && end1 >= start2;
  };

  const isAbsentDuring = (manpowerId: string) =>
    absences.some(a => a.manpower_id === manpowerId && a.date >= newSchedule.start_date && a.date <= newSchedule.end_date);

  let eligibleExperts = internalActiveManpower;
  if (isRiksaUji) {
    const requiredSKPs = Array.from(new Set(
      (newSchedule.unit_ids || []).map(uid => {
        const unit = units.find(u => u.id === uid);
        return unit ? unit.required_skp : '';
      }).filter(Boolean)
    ));
    eligibleExperts = activeManpower
      .filter(m => {
        const skpList = Array.isArray(m.skp) ? m.skp : [];
        return requiredSKPs.length === 0 ? isInternalManpowerServer(m) : skpList.some(license => requiredSKPs.includes(license));
      })
      // Prioritaskan ahli internal sebelum eksternal
      .sort((a, b) => Number(isInternalManpowerServer(b)) - Number(isInternalManpowerServer(a)));
  }

  if (eligibleExperts.length === 0) {
    return {
      recommendedLeadExpertId: '',
      recommendedSupportIds: [],
      rescheduleAdvice: 'Tidak ada ahli internal maupun eksternal dengan SKP yang sesuai untuk unit ini.',
      reasoning: 'System could not find any manpower with matching SKP in the database.'
    };
  }

  const availableExperts = eligibleExperts.filter(expert => {
    if (isAbsentDuring(expert.id)) return false;
    const hasConflict = schedules.some(s => {
      if (s.status === 'Cancelled') return false;
      const isBooked = s.lead_expert_id === expert.id || (s.support_ids || []).includes(expert.id);
      return isBooked && checkOverlap(s.start_date, s.end_date || s.start_date, newSchedule.start_date, newSchedule.end_date);
    });
    return !hasConflict;
  });

  let recommendedLeadId = '';
  let advice = '';
  let reason = '';

  if (availableExperts.length > 0) {
    recommendedLeadId = availableExperts[0].id;
    advice = isRiksaUji
      ? `Menyarankan ${availableExperts[0].name} sebagai Lead Expert karena memiliki SKP yang sesuai (${(availableExperts[0].skp || []).join(', ')}) dan tersedia pada tanggal tersebut.`
      : `Menyarankan ${availableExperts[0].name} sebagai penanggung jawab/peserta utama karena tidak memiliki bentrokan jadwal.`;
    reason = 'Menemukan personil yang tersedia sesuai dengan jadwal kosong.';
  } else {
    const p3Schedules = schedules.filter(s => s.priority === 'P3' && s.status !== 'Cancelled');
    const overlappingP3 = p3Schedules.find(s => {
      const isLeadEligible = eligibleExperts.some(e => e.id === s.lead_expert_id && !isAbsentDuring(e.id));
      return isLeadEligible && checkOverlap(s.start_date, s.end_date || s.start_date, newSchedule.start_date, newSchedule.end_date);
    });

    if (overlappingP3) {
      recommendedLeadId = overlappingP3.lead_expert_id || '';
      const expertName = activeManpower.find(m => m.id === recommendedLeadId)?.name || 'Ahli';
      advice = `[SARAN PENJADWALAN ULANG] Semua personil yang cocok sedang bertugas. Direkomendasikan untuk menjadwalkan ulang proyek P3/Medium "${overlappingP3.client_name}" (${overlappingP3.start_date} s/d ${overlappingP3.end_date}) untuk membebaskan ${expertName}.`;
      reason = 'Terjadi konflik jadwal dengan proyek prioritas rendah (P3) yang bisa disesuaikan.';
    } else {
      const nonAbsentFallback = eligibleExperts.find(e => !isAbsentDuring(e.id)) || eligibleExperts[0];
      recommendedLeadId = nonAbsentFallback.id;
      advice = `Semua personil yang memenuhi kriteria sedang bertugas atau sedang izin/cuti/sakit dan tidak ada proyek prioritas rendah (P3) yang bisa ditunda. Disarankan menjadwalkan ulang agenda baru ini.`;
      reason = 'Semua personil penuh, sibuk, atau sedang absen.';
    }
  }

  // Support selalu diprioritaskan ketat dari tim Internal aktif
  const availableSupport = internalActiveManpower.filter(m => {
    if (m.id === recommendedLeadId) return false;
    if (isAbsentDuring(m.id)) return false;
    const hasConflict = schedules.some(s => {
      if (s.status === 'Cancelled') return false;
      const isBooked = s.lead_expert_id === m.id || (s.support_ids || []).includes(m.id);
      return isBooked && checkOverlap(s.start_date, s.end_date || s.start_date, newSchedule.start_date, newSchedule.end_date);
    });
    return !hasConflict;
  });

  const sortedSupport = [...availableSupport].sort((a, b) => {
    const scoreA = (a.skp || []).length === 0 ? 2 : 1;
    const scoreB = (b.skp || []).length === 0 ? 2 : 1;
    return scoreB - scoreA;
  });

  const recommendedSupportIds = sortedSupport.slice(0, 2).map(s => s.id);

  return {
    recommendedLeadExpertId: recommendedLeadId,
    recommendedSupportIds,
    rescheduleAdvice: advice,
    reasoning: `${reason} (Deterministic Fallback)`
  };
}

export async function getAiSchedulePlot(
  newSchedule: {
    client_name: string;
    pic_name: string;
    start_date: string;
    end_date: string;
    unit_ids: string[];
    priority: 'P1' | 'P2' | 'P3';
    agenda_type?: string;
  },
  dbState: DBState
) {
  if (!isGeminiConfigured()) {
    return localDeterministicPlotter(newSchedule, dbState);
  }

  try {
    const ai = getAIClient();
    const startIso = newSchedule.start_date;
    const endIso = newSchedule.end_date || newSchedule.start_date;
    const windowStart = /^\d{4}-\d{2}-\d{2}$/.test(startIso) ? addDaysServerIso(startIso, -3) : startIso;
    const windowEnd = /^\d{4}-\d{2}-\d{2}$/.test(endIso) ? addDaysServerIso(endIso, 3) : endIso;

    const compactManpower = sanitizeManpowerForAI(dbState.manpower).map((m: any) => ({
      id: m.id,
      name: m.name,
      role: m.role,
      is_internal: isInternalManpowerServer(m),
      skp: Array.isArray(m.skp) ? m.skp : [],
    }));

    const relevantSchedules = dbState.schedules
      .filter(s => {
        if (s.status === 'Cancelled' || !s.start_date) return false;
        const sEnd = s.end_date || s.start_date;
        return s.start_date <= windowEnd && sEnd >= windowStart;
      })
      .map(s => ({
        id: s.id,
        client_name: s.client_name,
        start_date: s.start_date,
        end_date: s.end_date || s.start_date,
        priority: s.priority,
        status: s.status,
        lead_expert_id: s.lead_expert_id || '',
        support_ids: s.support_ids || [],
        agenda_type: s.agenda_type || 'Riksa Uji',
      }));

    const relevantAbsences = (dbState.absences || []).filter(
      a => a.date >= startIso && a.date <= endIso
    );

    const prompt = `
Anda adalah Resource Manager AI bernama AksaraSync AI.
Tugas Anda adalah merencanakan plot manpower secara cerdas untuk proyek baru.

DATA AGENDA/PROYEK BARU:
- Nama Klien: ${newSchedule.client_name}
- PIC: ${newSchedule.pic_name}
- Tanggal Mulai: ${startIso}
- Tanggal Selesai: ${endIso}
- Jenis Agenda: ${newSchedule.agenda_type || 'Riksa Uji'}
- ID Unit yang diinspeksi (jika ada): ${JSON.stringify(newSchedule.unit_ids || [])}
- Prioritas Proyek: ${newSchedule.priority}

DATA RINGKAS DATABASE (RENTANG RELEVAN):
1. Manpower Aktif: ${JSON.stringify(compactManpower)}
2. Unit & SKP: ${JSON.stringify(dbState.units)}
3. Jadwal Eksisting di Sekitar Tanggal (${windowStart}..${windowEnd}): ${JSON.stringify(relevantSchedules)}
4. Ketidakhadiran (${startIso}..${endIso}): ${JSON.stringify(relevantAbsences)}

ATURAN BISNIS PLOTTING:
1. Jika Jenis Agenda adalah 'Riksa Uji':
   Lead Expert WAJIB memiliki lisensi SKP yang cocok dengan 'required_skp' dari unit yang diinspeksi (prioritaskan is_internal: true terlebih dahulu).
2. Jika Jenis Agenda BUKAN 'Riksa Uji' (Meeting, Survey, Lainnya):
   TIDAK PERLU cek SKP. Pilih personel Internal (is_internal: true) yang jadwalnya kosong dan tidak absen.
3. Ketersediaan: Seseorang sibuk jika sudah menjadi lead_expert_id atau ada di support_ids pada tanggal tumpang tindih (${startIso} s/d ${endIso}) ATAU tercatat di daftar ketidakhadiran.
4. Tim Support / Peserta: Rekomendasikan 1-2 orang yang tersedia dan WAJIB is_internal: true (jangan masukkan personel eksternal ke support).
5. ATURAN PENJADWALAN ULANG: Jika semua ahli cocok sedang sibuk, cek proyek prioritas 'P3' yang bentrok dan sarankan penjadwalan ulang proyek P3 tersebut dalam 'rescheduleAdvice'.

Berikan output JSON sesuai skema.
`;

    const resultText = await generateGeminiFast(ai, {
      contents: prompt,
      systemInstruction:
        'Anda adalah asisten perencana manpower profesional yang sangat teliti dalam memeriksa jadwal, SKP, status internal/eksternal, dan jenis agenda kerja lapangan.',
      timeoutMs: 6000,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          recommendedLeadExpertId: {
            type: Type.STRING,
            description: 'ID dari Lead Expert atau peserta utama yang direkomendasikan.'
          },
          recommendedSupportIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Array ID tim support/peserta internal yang direkomendasikan (1-2 orang).'
          },
          rescheduleAdvice: {
            type: Type.STRING,
            description: 'Saran dalam bahasa Indonesia tentang plot ini. Jika terjadi konflik jadwal, berikan solusi konkret tentang proyek P3 mana yang harus ditunda.'
          },
          reasoning: {
            type: Type.STRING,
            description: 'Alasan teknis singkat atas pemilihan manpower ini berdasarkan kecocokan SKP (jika Riksa Uji) atau ketersediaan jadwal kosong.'
          }
        },
        required: ['recommendedLeadExpertId', 'recommendedSupportIds', 'rescheduleAdvice', 'reasoning']
      }
    });

    const parsed = JSON.parse(resultText);
    const activeIds = new Set(dbState.manpower.filter((m: any) => m.status_aktif !== false).map(m => m.id));
    const internalIds = new Set(dbState.manpower.filter(isInternalManpowerServer).map(m => m.id));

    const safeLeadId = activeIds.has(parsed?.recommendedLeadExpertId) ? parsed.recommendedLeadExpertId : '';
    const safeSupportIds = Array.isArray(parsed?.recommendedSupportIds)
      ? Array.from(
          new Set(
            parsed.recommendedSupportIds.filter(
              (id: any): id is string => typeof id === 'string' && id !== safeLeadId && internalIds.has(id)
            )
          )
        ).slice(0, 3)
      : [];

    if (!safeLeadId && safeSupportIds.length === 0) {
      return localDeterministicPlotter(newSchedule, dbState);
    }

    return {
      recommendedLeadExpertId: safeLeadId,
      recommendedSupportIds: safeSupportIds,
      rescheduleAdvice: String(parsed?.rescheduleAdvice || '').trim() || 'Plot berhasil disusun.',
      reasoning: String(parsed?.reasoning || '').trim() || 'Berdasarkan ketersediaan jadwal dan kompetensi SKP.'
    };
  } catch (error: any) {
    const errMsg = error?.message || String(error);
    const isQuota = errMsg.includes('429') || errMsg.includes('quota') || errMsg.includes('RESOURCE_EXHAUSTED');
    const isBusy = errMsg.includes('503') || errMsg.includes('UNAVAILABLE') || errMsg.includes('demand');
    
    if (isQuota) {
      console.log('[AI Info] Gemini Smart Plotter quota limit reached. Using local deterministic fallback.');
    } else if (isBusy) {
      console.log('[AI Info] Gemini Smart Plotter model is temporarily busy. Using local deterministic fallback.');
    } else {
      console.log('[AI Info] Gemini Smart Plotter is temporarily unavailable. Using local deterministic fallback.');
    }
    return localDeterministicPlotter(newSchedule, dbState);
  }
}

function localDeterministicSummary(dbState: DBState): string {
  const activeSchedules = dbState.schedules.filter(s => s.status !== 'Cancelled');
  const scheduledCount = activeSchedules.filter(s => s.status === 'Scheduled').length;
  const draftCount = activeSchedules.filter(s => s.status === 'Draft').length;
  
  const expertCounts: Record<string, number> = {};
  activeSchedules.forEach(s => {
    if (s.lead_expert_id) {
      expertCounts[s.lead_expert_id] = (expertCounts[s.lead_expert_id] || 0) + 1;
    }
  });
  
  let busiestExpertName = '';
  let maxCount = 0;
  Object.entries(expertCounts).forEach(([id, count]) => {
    if (count > maxCount) {
      maxCount = count;
      const exp = dbState.manpower.find(m => m.id === id);
      if (exp) {
        busiestExpertName = exp.name;
      }
    }
  });

  const p1Count = activeSchedules.filter(s => s.priority === 'P1').length;

  let text = `Saat ini terdapat ${activeSchedules.length} kegiatan riksa uji aktif (${scheduledCount} terplot, ${draftCount} draf rencana). `;
  if (busiestExpertName) {
    text += `Ahli keselamatan dengan penugasan terbanyak saat ini adalah ${busiestExpertName} (${maxCount} proyek). `;
  }
  if (p1Count > 0) {
    text += `Terdapat ${p1Count} agenda berprioritas tinggi (P1/Critical) yang memerlukan perhatian khusus untuk memastikan kelancaran inspeksi lapangan. `;
  } else {
    text += `Semua agenda terpantau berjalan kondusif dengan tingkat risiko operasional yang terkendali. `;
  }
  text += `Rencana penjadwalan personil terdistribusi optimal untuk mendukung kepatuhan regulasi keselamatan kerja di semua klien PJK3.`;
  return text;
}

export async function getAiDashboardSummary(dbState: DBState): Promise<string> {
  if (!isGeminiConfigured()) {
    return 'Ringkasan Operasional (Lokal): ' + localDeterministicSummary(dbState);
  }

  try {
    const ai = getAIClient();
    const compactContext = buildCompactServerContext(dbState);

    const prompt = `
Analisis data penjadwalan dan manpower berikut. Berikan ringkasan eksekutif singkat (3–4 kalimat), jelas, dan langsung pakai dalam Bahasa Indonesia.

${compactContext}

POIN YANG HARUS DIANGKAT:
1. Agenda hari ini & beberapa hari ke depan.
2. Beban kerja tim (siapa yang paling padat) dan ketidakhadiran bila ada.
3. Prioritas P1 atau jadwal yang perlu perhatian khusus.

Tulis ringkasannya langsung tanpa basa-basi pembuka.
`;

    const text = await generateGeminiFast(ai, {
      contents: prompt,
      systemInstruction: 'Anda adalah asisten operasional PJK3 yang merangkum jadwal kerja tim secara singkat, akurat, dan berdasarkan tanggal WIB saat ini.',
      timeoutMs: 6500,
    });

    return text || localDeterministicSummary(dbState);
  } catch (error: any) {
    const errMsg = error?.message || String(error);
    console.log('[AI Info] Gemini Dashboard Summary fallback to local:', errMsg.slice(0, 140));
    return localDeterministicSummary(dbState);
  }
}

// --- Express App Setup ---
const app = express();
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// --- API Routes ---

// Get current state / status of the system
app.get('/api/status', (req, res) => {
  res.json({
    supabase: dbManager.isSupabaseConnected(),
    gemini: isGeminiConfigured(),
    push: pushConfigStatus,
    drive: driveConfigStatus
  });
});

// App users endpoint
app.get('/api/app_users', async (req, res) => {
  try {
    const users = await dbManager.getAppUsers();
    res.json(users);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Manpower endpoints
app.get('/api/manpower', async (req, res) => {
  try {
    const manpower = await dbManager.getManpower();
    res.json(manpower);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Absences endpoints
app.get('/api/absences', async (req, res) => {
  try {
    const absences = await dbManager.getAbsences();
    res.json(absences);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/absences', async (req, res) => {
  try {
    const newAbsence = await dbManager.addAbsence(req.body);
    res.status(201).json(newAbsence);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/absences', async (req, res) => {
  try {
    const { manpower_id, date } = req.body;
    if (!manpower_id || !date) {
      return res.status(400).json({ error: 'Missing manpower_id or date' });
    }
    await dbManager.deleteAbsence(manpower_id, date);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Units endpoints
app.get('/api/units', async (req, res) => {
  try {
    const units = await dbManager.getUnits();
    res.json(units);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Schedules endpoints
app.get('/api/schedules', async (req, res) => {
  try {
    const schedules = await dbManager.getSchedules();
    res.json(schedules);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/schedules', async (req, res) => {
  try {
    const newSchedule = await dbManager.addSchedule(req.body);
    res.status(201).json(newSchedule);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/schedules/:id', async (req, res) => {
  try {
    const updated = await dbManager.updateSchedule(req.params.id, req.body);
    if (!updated) {
      return res.status(404).json({ error: 'Schedule not found' });
    }
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/schedules/:id', async (req, res) => {
  try {
    const success = await dbManager.deleteSchedule(req.params.id);
    if (!success) {
      return res.status(404).json({ error: 'Schedule not found' });
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// AI-Powered Sudden Schedule Plotter endpoint
app.post('/api/ai-plotter', async (req, res) => {
  try {
    const { client_name, pic_name, start_date, end_date, unit_ids, priority, agenda_type } = req.body;
    const isRiksaUji = !agenda_type || agenda_type === 'Riksa Uji';

    if (!start_date || !end_date) {
      return res.status(400).json({ error: 'Missing required parameters: start_date, end_date' });
    }
    if (isRiksaUji && (!unit_ids || unit_ids.length === 0)) {
      return res.status(400).json({ error: 'Agenda Riksa Uji memerlukan minimal 1 Unit.' });
    }

    const dbState = await dbManager.getFullState();

    const plotRecommendation = await getAiSchedulePlot({
      client_name: client_name || 'Sudden Inspection',
      pic_name: pic_name || 'Operational PIC',
      start_date,
      end_date,
      unit_ids: unit_ids || [],
      priority: priority || 'P1',
      agenda_type: agenda_type || 'Riksa Uji'
    }, dbState);

    res.json(plotRecommendation);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Multi-Provider DOCX to PDF Helpers (Gotenberg / iLoveAPI / CloudConvert / GAS / ConvertAPI) ──
function assertValidPdfBuffer(buf: Buffer, provider: string): Buffer {
  if (!buf || buf.length < 100 || buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error(`${provider} mengembalikan output yang bukan file PDF valid.`);
  }
  return buf;
}

async function fetchPdfWithTimeout(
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
  if (hfToken) headers.Authorization = `Bearer ${hfToken}`;

  const res = await fetchPdfWithTimeout(endpoint, { method: 'POST', body: formData, headers }, 55000);
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Gotenberg HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  return assertValidPdfBuffer(Buffer.from(await res.arrayBuffer()), 'Gotenberg');
}

function signILovePdfJwt(publicKey: string, secretKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode({ iss: '', aud: '', iat: now, exp: now + 3600, jti: publicKey });
  const signature = crypto
    .createHmac('sha256', secretKey)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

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
    const authRes = await fetchPdfWithTimeout(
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

  if (!token) throw new Error('iLovePDF token kosong.');

  const startRes = await fetchPdfWithTimeout(
    'https://api.ilovepdf.com/v1/start/officepdf',
    { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
    15000
  );
  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => startRes.statusText);
    throw new Error(`iLovePDF start HTTP ${startRes.status}: ${errText.slice(0, 250)}`);
  }
  const startJson: any = await startRes.json();
  const serverHost = String(startJson?.server || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const task = startJson?.task;
  if (!serverHost || !task) {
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

  const uploadRes = await fetchPdfWithTimeout(
    `https://${serverHost}/v1/upload`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: uploadForm },
    25000
  );
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => uploadRes.statusText);
    throw new Error(`iLovePDF upload HTTP ${uploadRes.status}: ${errText.slice(0, 250)}`);
  }
  const uploadJson: any = await uploadRes.json();
  const serverFilename = uploadJson?.server_filename;
  if (!serverFilename) {
    throw new Error('iLovePDF upload gagal mengembalikan server_filename.');
  }

  const processRes = await fetchPdfWithTimeout(
    `https://${serverHost}/v1/process`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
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

  const downloadRes = await fetchPdfWithTimeout(
    `https://${serverHost}/v1/download/${encodeURIComponent(task)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
    25000
  );
  if (!downloadRes.ok) {
    const errText = await downloadRes.text().catch(() => downloadRes.statusText);
    throw new Error(`iLovePDF download HTTP ${downloadRes.status}: ${errText.slice(0, 250)}`);
  }

  return assertValidPdfBuffer(Buffer.from(await downloadRes.arrayBuffer()), 'iLovePDF');
}

async function convertViaCloudConvert(
  docxBuffer: Buffer,
  fileName: string,
  apiKey: string
): Promise<Buffer> {
  const createRes = await fetchPdfWithTimeout(
    'https://api.cloudconvert.com/v2/jobs',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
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
          'export-pdf': { operation: 'export/url', input: 'convert-pdf' },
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
  if (!jobId || !formUrl) throw new Error('CloudConvert tidak mengembalikan form upload.');

  const uploadForm = new FormData();
  for (const [k, v] of Object.entries(formParams)) uploadForm.append(k, String(v));
  uploadForm.append(
    'file',
    new Blob([new Uint8Array(docxBuffer)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    fileName
  );

  const uploadRes = await fetchPdfWithTimeout(formUrl, { method: 'POST', body: uploadForm }, 25000);
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => uploadRes.statusText);
    throw new Error(`CloudConvert upload HTTP ${uploadRes.status}: ${errText.slice(0, 250)}`);
  }

  let exportUrl = '';
  for (let attempt = 0; attempt < 15; attempt++) {
    const waitRes = await fetchPdfWithTimeout(
      `https://sync.api.cloudconvert.com/v2/jobs/${encodeURIComponent(jobId)}`,
      { method: 'GET', headers: { Authorization: `Bearer ${apiKey}` } },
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
      throw new Error(`CloudConvert failed: ${failedTask?.message || failedTask?.code || 'unknown error'}`);
    }
    if (status === 'finished') {
      exportUrl = waitTasks.find((t) => t.name === 'export-pdf')?.result?.files?.[0]?.url || '';
      break;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!exportUrl) throw new Error('CloudConvert timeout menunggu hasil PDF.');

  const fileRes = await fetchPdfWithTimeout(exportUrl, { method: 'GET' }, 25000);
  if (!fileRes.ok) throw new Error(`Gagal mengunduh PDF CloudConvert (HTTP ${fileRes.status}).`);
  return assertValidPdfBuffer(Buffer.from(await fileRes.arrayBuffer()), 'CloudConvert');
}

async function convertViaGasPdf(
  docxBuffer: Buffer,
  fileName: string,
  gasUrl: string
): Promise<Buffer> {
  if (!GAS_URL_ALLOWLIST.test(gasUrl)) {
    throw new Error('URL GAS_PDF_CONVERTER_URL tidak valid.');
  }
  const res = await fetchPdfWithTimeout(
    gasUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ docxBase64: docxBuffer.toString('base64'), fileName }),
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
  return assertValidPdfBuffer(Buffer.from(data.pdfBase64, 'base64'), 'Google Apps Script');
}

async function convertViaConvertApi(
  docxBuffer: Buffer,
  fileName: string,
  secret: string
): Promise<Buffer> {
  const formData = new FormData();
  formData.append('File', new Blob([new Uint8Array(docxBuffer)]), fileName);
  formData.append('StoreFile', 'false');

  const convertRes = await fetchPdfWithTimeout(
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
    const fileRes = await fetchPdfWithTimeout(fileItem.Url, { method: 'GET' }, 25000);
    if (!fileRes.ok) throw new Error(`Gagal mengunduh PDF ConvertAPI (HTTP ${fileRes.status}).`);
    return assertValidPdfBuffer(Buffer.from(await fileRes.arrayBuffer()), 'ConvertAPI');
  }
  throw new Error('ConvertAPI tidak mengembalikan file PDF yang valid.');
}

async function convertDocxBufferToPdf(
  docxBuffer: Buffer,
  fileName: string
): Promise<{ pdfBuffer: Buffer; provider: string }> {
  const providers: Array<{ name: string; run: () => Promise<Buffer> }> = [];

  const gotenbergUrl = (
    process.env.DOCX_TO_PDF_API_URL ||
    process.env.VITE_DOCX_TO_PDF_API_URL ||
    ''
  ).trim();
  if (gotenbergUrl) {
    providers.push({ name: 'Gotenberg', run: () => convertViaGotenberg(docxBuffer, fileName, gotenbergUrl) });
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
    providers.push({ name: 'CloudConvert', run: () => convertViaCloudConvert(docxBuffer, fileName, cloudConvertKey) });
  }

  const gasPdfUrl = (
    process.env.GAS_PDF_CONVERTER_URL ||
    process.env.VITE_GAS_PDF_CONVERTER_URL ||
    ''
  ).trim();
  if (gasPdfUrl) {
    providers.push({ name: 'Google Apps Script', run: () => convertViaGasPdf(docxBuffer, fileName, gasPdfUrl) });
  }

  const convertApiSecret = (
    process.env.CONVERTAPI_SECRET ||
    process.env.VITE_CONVERTAPI_SECRET ||
    ''
  ).trim();
  if (convertApiSecret) {
    providers.push({ name: 'ConvertAPI', run: () => convertViaConvertApi(docxBuffer, fileName, convertApiSecret) });
  }

  if (providers.length === 0) {
    throw new Error(
      'Server konversi PDF gratis belum dikonfigurasi. Atur salah satu env: ILOVEPDF_PUBLIC_KEY (2.500/bln gratis), CLOUDCONVERT_API_KEY (10/hari gratis), GAS_PDF_CONVERTER_URL, atau DOCX_TO_PDF_API_URL.'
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

// DOCX to PDF Conversion Proxy endpoint (Multi-provider: Gotenberg / iLoveAPI / CloudConvert / GAS / ConvertAPI)
app.post('/api/convert-pdf', async (req, res) => {
  try {
    const { docxBase64, fileName } = req.body;
    if (!docxBase64) {
      return res.status(400).json({ error: 'Missing docxBase64 payload' });
    }

    const docxBuffer = Buffer.from(docxBase64, 'base64');
    const { pdfBuffer, provider } = await convertDocxBufferToPdf(
      docxBuffer,
      fileName || 'document.docx'
    );

    return res.json({
      pdfBase64: pdfBuffer.toString('base64'),
      provider,
    });
  } catch (err: any) {
    console.error('[API convert-pdf error]:', err);
    const message = err?.message || 'Internal conversion error';
    const status = message.includes('belum dikonfigurasi') ? 503 : 502;
    res.status(status).json({ error: message });
  }
});

// ── PDF to DOCX High-Fidelity Proxy (ConvertAPI / CloudConvert / Custom pdf2docx API) ──
function assertValidDocxBuffer(buf: Buffer, source: string): Buffer {
  if (!buf || buf.length < 200 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    throw new Error(`${source} tidak mengembalikan file Word (.docx) yang valid.`);
  }
  return buf;
}

async function convertPdfToDocxViaCustomApi(
  pdfBuffer: Buffer,
  fileName: string,
  apiUrl: string
): Promise<Buffer> {
  const formData = new FormData();
  const safeName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  formData.append('file', new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }), safeName);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const res = await fetch(apiUrl.trim(), { method: 'POST', body: formData, signal: controller.signal });
    if (!res.ok) throw new Error(`Custom PDF2DOCX HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return assertValidDocxBuffer(Buffer.from(await res.arrayBuffer()), 'PDF2DOCX API');
  } finally {
    clearTimeout(timer);
  }
}

async function convertPdfToDocxViaConvertApi(
  pdfBuffer: Buffer,
  fileName: string,
  secret: string
): Promise<Buffer> {
  const formData = new FormData();
  const safeName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  formData.append('File', new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }), safeName);
  formData.append('StoreFile', 'false');

  const res = await fetch(
    `https://v2.convertapi.com/convert/pdf/to/docx?Secret=${encodeURIComponent(secret)}`,
    { method: 'POST', body: formData }
  );
  if (!res.ok) {
    throw new Error(`ConvertAPI PDF->DOCX (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
  }
  const result: any = await res.json();
  const fileItem = result?.Files?.[0];
  if (fileItem?.FileData) {
    return assertValidDocxBuffer(Buffer.from(fileItem.FileData, 'base64'), 'ConvertAPI');
  }
  if (fileItem?.Url) {
    const dl = await fetch(fileItem.Url);
    if (!dl.ok) throw new Error(`Gagal mengunduh DOCX ConvertAPI (HTTP ${dl.status}).`);
    return assertValidDocxBuffer(Buffer.from(await dl.arrayBuffer()), 'ConvertAPI');
  }
  throw new Error('ConvertAPI tidak mengembalikan file DOCX.');
}

async function convertPdfToDocxViaCloudConvert(
  pdfBuffer: Buffer,
  fileName: string,
  apiKey: string
): Promise<Buffer> {
  const safeName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  const createRes = await fetch('https://api.cloudconvert.com/v2/jobs', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tasks: {
        'import-pdf': { operation: 'import/upload' },
        'convert-docx': {
          operation: 'convert',
          input: 'import-pdf',
          input_format: 'pdf',
          output_format: 'docx',
        },
        'export-docx': { operation: 'export/url', input: 'convert-docx' },
      },
    }),
  });
  if (!createRes.ok) {
    throw new Error(`CloudConvert job HTTP ${createRes.status}: ${(await createRes.text().catch(() => '')).slice(0, 200)}`);
  }
  const created: any = await createRes.json();
  const jobId = created?.data?.id;
  const uploadTask = (created?.data?.tasks || []).find((t: any) => t.name === 'import-pdf');
  const formUrl = uploadTask?.result?.form?.url;
  const formParams = uploadTask?.result?.form?.parameters || {};
  if (!jobId || !formUrl) throw new Error('CloudConvert tidak mengembalikan form upload.');

  const uploadForm = new FormData();
  for (const [k, v] of Object.entries(formParams)) uploadForm.append(k, String(v));
  uploadForm.append('file', new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }), safeName);

  const upRes = await fetch(formUrl, { method: 'POST', body: uploadForm });
  if (!upRes.ok) throw new Error(`CloudConvert upload HTTP ${upRes.status}`);

  const waitRes = await fetch(`https://sync.api.cloudconvert.com/v2/jobs/${encodeURIComponent(jobId)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!waitRes.ok) throw new Error(`CloudConvert wait HTTP ${waitRes.status}`);
  const waited: any = await waitRes.json();
  const exportTask = (waited?.data?.tasks || []).find((t: any) => t.name === 'export-docx');
  const exportUrl = exportTask?.result?.files?.[0]?.url;
  if (!exportUrl) throw new Error('CloudConvert gagal menghasilkan URL DOCX.');

  const fileRes = await fetch(exportUrl);
  if (!fileRes.ok) throw new Error(`Gagal mengunduh DOCX CloudConvert (HTTP ${fileRes.status}).`);
  return assertValidDocxBuffer(Buffer.from(await fileRes.arrayBuffer()), 'CloudConvert');
}

app.post('/api/convert-docx', async (req, res) => {
  try {
    const { pdfBase64, fileName } = req.body || {};
    if (!pdfBase64) {
      return res.status(400).json({ error: 'Missing pdfBase64 payload' });
    }

    const pdfBuffer = Buffer.from(pdfBase64, 'base64');
    const safeName = fileName || 'document.pdf';
    const providers: Array<{ name: string; run: () => Promise<Buffer> }> = [];

    const customPdf2DocxUrl = (process.env.PDF_TO_DOCX_API_URL || '').trim();
    if (customPdf2DocxUrl) {
      providers.push({
        name: 'PDF2DOCX',
        run: () => convertPdfToDocxViaCustomApi(pdfBuffer, safeName, customPdf2DocxUrl),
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
        run: () => convertPdfToDocxViaConvertApi(pdfBuffer, safeName, convertApiSecret),
      });
    }

    const cloudConvertKey = (process.env.CLOUDCONVERT_API_KEY || '').trim();
    if (cloudConvertKey) {
      providers.push({
        name: 'CloudConvert',
        run: () => convertPdfToDocxViaCloudConvert(pdfBuffer, safeName, cloudConvertKey),
      });
    }

    if (providers.length === 0) {
      return res.status(503).json({ error: 'Provider cloud PDF->DOCX belum dikonfigurasi; gunakan mesin lokal.' });
    }

    const errors: string[] = [];
    for (const p of providers) {
      try {
        const docxBuffer = await p.run();
        return res.json({
          docxBase64: docxBuffer.toString('base64'),
          provider: p.name,
        });
      } catch (err: any) {
        errors.push(`${p.name}: ${err?.message || String(err)}`);
      }
    }

    return res.status(502).json({ error: `Konversi cloud gagal (${errors.join(' | ')})` });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Internal error' });
  }
});

// AI Daily/Weekly Summary endpoint (maintained for compatibility, upgraded to utilize full analytical power)
app.get('/api/ai-summary', async (req, res) => {
  try {
    const dbState = await dbManager.getFullState();
    const summary = await getAiDashboardSummary(dbState);
    res.json({ summary });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// AI Interactive Chatbot endpoint (ON-DEMAND & CHAT-BASED — fast, WIB-aware, zero-500 fallback)
app.post('/api/ai-chat', async (req, res) => {
  const { message, history, userName, userRole, compactContext } = req.body || {};
  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  const cleanUserName = typeof userName === 'string' && userName.trim() ? userName.trim() : 'Tim ARP';
  const cleanUserRole = typeof userRole === 'string' && userRole.trim() ? userRole.trim() : 'Staff Operasional';
  const { iso: todayIso, label: todayLabel } = getWibTodayMeta();

  let dbState: DBState | null = null;
  let contextBlock = typeof compactContext === 'string' && compactContext.trim()
    ? compactContext.trim().slice(0, 14000)
    : '';

  if (!contextBlock) {
    try {
      dbState = await dbManager.getFullState();
      contextBlock = buildCompactServerContext(dbState);
    } catch (dbErr: any) {
      console.warn('[AI Chat] Gagal membaca DB langsung:', dbErr?.message || dbErr);
      contextBlock = `Tanggal & Hari Sekarang (WIB): ${todayLabel} (${todayIso})\n(Data jadwal tidak tersedia dari server saat ini.)`;
    }
  }

  if (!isGeminiConfigured()) {
    const localSummary = dbState ? localDeterministicSummary(dbState) : '';
    return res.json({
      mode: 'local',
      reply: `Halo ${cleanUserName}! Mode AI Gemini belum aktif di server.\n\n${localSummary || 'Anda tetap bisa langsung mengetik nama klien (mis. "Maybank"), tanggal ("jadwal besok"), atau "siapa kosong besok?" untuk pencarian cepat langsung dari data jadwal.'}`,
    });
  }

  try {
    const ai = getAIClient();

    // Map frontend history to Gemini content structure (capped to last 12 valid turns)
    const contents: any[] = [];
    if (history && Array.isArray(history)) {
      history
        .filter((h: any) => h && typeof h.text === 'string' && h.text.trim())
        .slice(-12)
        .forEach((h: any) => {
          contents.push({
            role: h.role === 'model' ? 'model' : 'user',
            parts: [{ text: h.text.trim().slice(0, 2000) }]
          });
        });
    }
    contents.push({
      role: 'user',
      parts: [{ text: message.trim() }]
    });

    const systemInstruction = `
Anda adalah AksaraSync AI, asisten operasional penjadwalan PJK3 PT Aksara Riksa Perdana.
Pengguna saat ini: ${cleanUserName} (${cleanUserRole}).
Tanggal & Hari Hari Ini (WIB): ${todayLabel} (${todayIso}).
Jam operasional kantor: Senin–Jumat 09:00–17:00 WIB, Sabtu 09:00–14:00 WIB (Minggu Libur/Lembur).

DATA OPERASIONAL TERKINI (SUDAH DIRINGKAS & AKURAT):
${contextBlock}

ATURAN WAJIB:
- Jawab singkat, tajam, langsung ke intinya dalam Bahasa Indonesia yang natural (hindari bahasa kaku/bertele-tele).
- Jangan pernah mengarang jadwal, nama klien, atau nama personel yang tidak ada di data di atas. Jika tidak ditemukan, katakan terus terang tidak ada di jadwal.
- Selalu jadikan tanggal hari ini (${todayLabel}) sebagai patokan "hari ini", "besok", "minggu ini", dan "bulan ini".
- Jika ada saran penjadwalan, prioritaskan tim internal aktif yang tidak bentrok dan tidak sedang izin/sakit/cuti.
`;

    const reply = await generateGeminiFast(ai, {
      contents,
      systemInstruction,
      timeoutMs: 7500,
    });

    return res.json({ mode: 'gemini', reply });
  } catch (err: any) {
    console.warn('[AI Chat] Gemini gagal, mengembalikan fallback aman:', err?.message || err);
    if (!dbState) {
      try {
        dbState = await dbManager.getFullState();
      } catch {}
    }
    const fallbackText = dbState
      ? `${localDeterministicSummary(dbState)}\n\n_Catatan: Server Gemini sedang sibuk/limit, jadi ringkasan dihitung langsung dari data jadwal. Untuk cari klien, cek tanggal, atau cek personil kosong, ketik langsung nama klien/tanggalnya._`
      : `Maaf ${cleanUserName}, server Gemini sedang sibuk sementara. Anda tetap bisa mengetik langsung **nama klien**, **tanggal** (mis. *"jadwal besok"*), **"siapa kosong besok?"**, atau **"buat jadwal ..."** agar langsung dijawab instan dari data lokal.`;
    return res.json({ mode: 'local', reply: fallbackText });
  }
});

// AI Operational Insight endpoint (Weather & Holiday Analyzer)
app.get('/api/ai-operational-insight', async (req, res) => {
  try {
    const dbState = await dbManager.getFullState();

    if (!isGeminiConfigured()) {
      return res.json({
        insight: "### Operational Insight (Lokal)\n\n- **Analisis Cuaca**: Harap waspadai curah hujan yang tinggi bagi tim lapangan yang bertugas di luar ruangan (outdoor). Pastikan personil membawa jas hujan, sepatu safety, dan pelindung alat ukur listrik.\n- **Tanggal Merah**: Hindari memplot jadwal penting pada hari libur nasional resmi Indonesia untuk mencegah bentrokan dengan jadwal pabrik klien.\n\n*(Hubungkan GEMINI_API_KEY di Secrets untuk analisis cerdas Gemini)*"
      });
    }

    const ai = getAIClient();
    const prompt = `
Analisis rentang tanggal dari jadwal kegiatan aktif berikut di Indonesia:
Schedules: ${JSON.stringify(dbState.schedules.filter(s => s.status !== 'Cancelled'), null, 2)}

Tugas Anda:
1. Analisis tanggal-tanggal proyek aktif tersebut.
2. Berikan analisis perkiraan cuaca taktis (misal: kondisi umum iklim/cuaca wilayah tropis Indonesia di rentang bulan-bulan tersebut, kesiapan menghadapi hujan badai, cuaca ekstrem, atau panas terik) dan dampaknya bagi inspektur lapangan.
3. Berikan informasi potensi hari libur nasional atau tanggal merah penting di Indonesia yang perlu diwaspadai agar tidak mengganggu operasional klien atau tim lapangan.
4. Berikan rekomendasi operasional konkret dan tajam (misal: "Siapkan jas hujan & pelindung alat kelistrikan", "Konfirmasi ulang operasional pabrik jika jatuh di akhir pekan", dll.).

Format output: Berikan penjelasan yang rapi menggunakan Markdown, langsung ke pokok bahasan operasional lapangan secara berbobot, tanpa basa-basi pembuka. Gunakan nada bicara asisten operasional senior K3.
`;

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        systemInstruction: 'Anda adalah Manajer Keselamatan Lapangan & Analis Risiko Operasional K3 senior.'
      }
    });

    res.json({ insight: response.text?.trim() || 'Tidak ada insight operasional yang dihasilkan.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/push-subscribe ─────────────────────────────────────────────
// Receives a PushSubscription object from the browser and stores it in Supabase.
app.post('/api/push-subscribe', async (req, res) => {
  try {
    const subscription = req.body;
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: 'Invalid subscription object.' });
    }

    const supa = getAdminSupabase();
    if (!supa) {
      return res.status(500).json({ error: 'Supabase credentials not configured on server.' });
    }

    // Upsert: update if endpoint already exists, insert if new
    const { error } = await supa.from('push_subscriptions').upsert(
      {
        endpoint: subscription.endpoint,
        p256dh: subscription.keys?.p256dh || '',
        auth: subscription.keys?.auth || '',
        user_agent: req.headers['user-agent'] || ''
      },
      { onConflict: 'endpoint' }
    );

    if (error) {
      console.error('[Push] Failed to save subscription to Supabase:', error.message);
      return res.status(500).json({ error: `Gagal menyimpan ke push_subscriptions: ${error.message}` });
    }

    console.log('[Push] Subscription saved successfully:', subscription.endpoint.substring(0, 60) + '...');
    res.json({ success: true, message: 'Subscription saved.' });
  } catch (err: any) {
    console.error('[Push] push-subscribe error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/push-send ───────────────────────────────────────────────────
// Called by Supabase Webhook or frontend when schedules change.
// Fetches stored subscriptions and sends push notifications.
app.post('/api/push-send', async (req, res) => {
  try {
    const pubKey = (process.env.VAPID_PUBLIC_KEY || VAPID_PUBLIC_KEY || '').trim();
    const privKey = (process.env.VAPID_PRIVATE_KEY || VAPID_PRIVATE_KEY || '').trim();
    const subject = (process.env.VAPID_SUBJECT || VAPID_SUBJECT || 'mailto:admin@aksarasync.com').trim();

    if (!pubKey || !privKey) {
      return res.status(500).json({ error: 'VAPID keys not configured in server environment.' });
    }

    try {
      webpush.setVapidDetails(subject, pubKey, privKey);
    } catch (e) {}

    const payload = req.body || {};
    const table = payload?.table || 'schedules';
    const record = payload?.record || payload?.new || {};
    const eventType = payload?.type || 'INSERT';
    const isTestPush = payload?.type === 'TEST' || payload?.action === 'test';
    const targetEndpoint = typeof payload?.targetEndpoint === 'string' ? payload.targetEndpoint.trim() : '';

    // Absensi / Presensi bersifat privasi: tidak disiarkan ke push notification publik
    if (table === 'manpower_absences' || payload?.tag === 'aksarasync-attendance' || payload?.tag === 'aksarasync-absence') {
      return res.status(200).json({ success: true, message: 'Absensi bersifat privasi, tidak dipublikasikan ke notifikasi tim.' });
    }

    // Build notification content based on event
    let title = '🔔 AksaraSync AI';
    let body = 'Ada pembaruan baru di database.';
    let tag = payload?.tag || 'aksarasync-general';

    if (isTestPush) {
      title = payload?.title || '🔔 Tes Notifikasi AksaraSync AI';
      body = payload?.body || 'Mantap! Notifikasi banner HP Anda berhasil terhubung dan aktif! 🎉';
      tag = 'aksarasync-test';
    } else if (payload?.title && payload?.body) {
      title = payload.title;
      body = payload.body;
      tag = payload.tag || 'aksarasync-custom';
    } else if (table === 'schedules') {
      const clientName = (record.client_name || 'Klien').trim();
      const agendaType = record.agenda_type || 'Riksa Uji';
      const status = record.status || 'Scheduled';

      const bulanId = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
      const bulanShort = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      const fmtDate = (d?: string) => {
        if (!d) return '';
        const p = String(d).trim().slice(0, 10).split('-');
        if (p.length < 3) return d;
        const m = parseInt(p[1], 10) - 1;
        const dayNum = parseInt(p[2], 10);
        if (isNaN(m) || isNaN(dayNum) || m < 0 || m > 11) return d;
        return `${dayNum} ${bulanId[m]} ${p[0]}`;
      };
      const fmtDateShort = (d?: string) => {
        if (!d) return '';
        const p = String(d).trim().slice(0, 10).split('-');
        if (p.length < 3) return d;
        const m = parseInt(p[1], 10) - 1;
        const dayNum = parseInt(p[2], 10);
        if (isNaN(m) || isNaN(dayNum) || m < 0 || m > 11) return d;
        return `${dayNum} ${bulanShort[m]}`;
      };

      const startDate = record.start_date || '';
      const endDate = record.end_date || '';
      let dateStr = startDate ? fmtDate(startDate) : 'Tanggal belum diatur';
      if (startDate && endDate) {
        if (startDate === endDate) {
          dateStr = fmtDate(startDate);
        } else {
          dateStr = `${fmtDateShort(startDate)} - ${fmtDate(endDate)}`;
        }
      }

      let timeStr = '09:00 WIB';
      if (record.is_until_finished) {
        timeStr = `${record.start_time || '09:00'} WIB - Selesai`;
      } else if (record.start_time && record.end_time) {
        timeStr = `${record.start_time} - ${record.end_time} WIB`;
      } else if (record.start_time) {
        timeStr = `${record.start_time} WIB`;
      }

      const leadName = record.lead_expert_name || (record.lead_expert_id ? 'Ahli K3' : '');
      const supportNames = Array.isArray(record.support_names) ? record.support_names : [];
      let timStr = '';
      if (leadName && supportNames.length > 0) {
        timStr = `${leadName} (Lead), ${supportNames.join(', ')}`;
      } else if (leadName) {
        timStr = `${leadName} (Lead)`;
      } else if (supportNames.length > 0) {
        timStr = supportNames.join(', ');
      } else {
        timStr = 'Tim Lapangan';
      }

      let unitStr = '';
      if (Array.isArray(record.unit_descriptions) && record.unit_descriptions.length > 0) {
        unitStr = record.unit_descriptions.filter(Boolean).slice(0, 3).join(', ');
      }

      if (eventType === 'INSERT') {
        if (agendaType === 'Riksa Uji') {
          title = `⚙️ Riksa Uji Baru: ${clientName}`;
          body = `📅 ${dateStr} (${timeStr}) • Tim: ${timStr}${record.pic_name ? ` • PIC: ${record.pic_name}` : ''}${unitStr ? ` • Unit: ${unitStr}` : ''}`;
          tag = 'aksarasync-schedule-riksa';
        } else if (agendaType === 'Meeting') {
          title = `🤝 Agenda Meeting: ${clientName}`;
          const loc = record.location || record.client_address || 'Kantor Klien';
          body = `📅 ${dateStr} (${timeStr}) • Lokasi: ${loc} • Tim: ${timStr}${record.pic_name ? ` • PIC: ${record.pic_name}` : ''}`;
          tag = 'aksarasync-schedule-meeting';
        } else if (agendaType === 'Survey') {
          title = `🔍 Survey Lapangan: ${clientName}`;
          const loc = record.location || record.client_address || 'Site Klien';
          body = `📅 ${dateStr} (${timeStr}) • Lokasi: ${loc} • Surveyor: ${timStr}${record.pic_name ? ` • PIC: ${record.pic_name}` : ''}`;
          tag = 'aksarasync-schedule-survey';
        } else {
          const label = record.manual_agenda || 'Agenda Baru';
          title = `📌 ${label}: ${clientName}`;
          const loc = record.location || record.client_address;
          body = `📅 ${dateStr} (${timeStr}) • Klien: ${clientName} • Tim: ${timStr}${loc ? ` • Lokasi: ${loc}` : ''}`;
          tag = 'aksarasync-schedule-other';
        }
      } else if (eventType === 'UPDATE') {
        if (status === 'Completed') {
          title = `✅ Selesai: ${clientName} [${agendaType}]`;
          body = `Pekerjaan ${agendaType} untuk ${clientName} telah rampung diselesaikan oleh tim (${timStr}).`;
          tag = 'aksarasync-schedule-done';
        } else if (status === 'Cancelled') {
          title = `⚠️ Dibatalkan: ${clientName} [${agendaType}]`;
          body = `Agenda ${agendaType} pada ${dateStr} untuk ${clientName} resmi dibatalkan.`;
          tag = 'aksarasync-schedule-cancel';
        } else {
          title = `🔄 Reschedule: ${clientName} [${agendaType}]`;
          body = `Jadwal ${agendaType} dialihkan ke tanggal ${dateStr} (${timeStr}) • Tim: ${timStr}. Mohon cek kalender kerja.`;
          tag = 'aksarasync-schedule-update';
        }
      }
    }

    const pushPayload = JSON.stringify({ title, body, tag, url: '/' });

    const supa = getAdminSupabase();
    if (!supa) {
      return res.status(500).json({ error: 'Supabase credentials not configured on server.' });
    }

    // Simpan notifikasi nyata ke database (jangan polusi log untuk tombol TEST)
    if (!isTestPush) {
      try {
        const { error: logError } = await supa.from('notifications_log').insert([{
          title: title,
          message: body,
          priority: payload.priority || (tag && tag.includes('cancel') ? 'P1' : (tag && (tag.includes('riksa') || tag.includes('meeting') || tag.includes('survey')) ? 'P2' : 'P3')),
          is_read: false
        }]);
        if (logError) console.error('[Push] Failed to log notification:', logError.message);
      } catch (e) {
        console.error('[Push] Failed to log notification (exception):', e);
      }
    }

    // Untuk TEST push dengan targetEndpoint, kirim hanya ke perangkat pengirim agar tidak spam HP tim lain
    let subQuery = supa.from('push_subscriptions').select('*');
    if (isTestPush && targetEndpoint) {
      subQuery = subQuery.eq('endpoint', targetEndpoint);
    }

    const { data: subscriptions, error: fetchError } = await subQuery;

    if (fetchError) {
      console.error('[Push] Failed to fetch subscriptions from push_subscriptions:', fetchError.message);
      return res.status(500).json({ error: `Gagal membaca tabel push_subscriptions: ${fetchError.message}` });
    }

    if (!subscriptions || subscriptions.length === 0) {
      console.warn('[Push] Zero matching subscriptions found in push_subscriptions table.');
      return res.json({ success: true, sent: 0, message: 'Belum ada perangkat yang terdaftar di database push_subscriptions.' });
    }

    console.log(`[Push] Sending to ${subscriptions.length} registered device(s)...`);

    // Send push to target subscriptions in parallel
    const results = await Promise.allSettled(
      subscriptions.map(async (sub: any) => {
        const pushSub = {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth }
        };
        try {
          await webpush.sendNotification(pushSub, pushPayload);
          return true;
        } catch (pushErr: any) {
          console.error('[Push Send Error for sub]:', pushErr.statusCode, pushErr.message);
          // Remove expired/invalid subscriptions (410 Gone, 404 Not Found, 401/403 Auth revoked)
          if ([410, 404, 401, 403].includes(pushErr.statusCode)) {
            console.log('[Push] Removing dead subscription:', sub.endpoint.substring(0, 60));
            await supa.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
          }
          // Rethrow so failed/expired devices are NOT counted as delivered
          throw pushErr;
        }
      })
    );

    const successCount = results.filter(r => r.status === 'fulfilled').length;
    console.log(`[Push] Successfully sent to ${successCount}/${subscriptions.length} devices.`);
    res.json({ success: true, sent: successCount, total: subscriptions.length });
  } catch (err: any) {
    console.error('[Push] push-send error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Google Drive API Helper Functions ────────────────────────────────────────

function bufferToStream(buffer: Buffer) {
  const stream = new Readable();
  stream.push(buffer);
  stream.push(null);
  return stream;
}

async function findOrCreateFolder(folderName: string, parentId?: string): Promise<string> {
  const drive = google.drive({ version: 'v3', auth: googleAuth });
  
  const escapedName = folderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  let query = `name = '${escapedName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  if (parentId) {
    query += ` and '${parentId.replace(/'/g, "\\'")}' in parents`;
  }
  
  const response = await drive.files.list({
    q: query,
    fields: 'files(id)',
    spaces: 'drive',
  });
  
  if (response.data.files && response.data.files.length > 0) {
    return response.data.files[0].id!;
  }
  
  // Create folder if not exists
  const fileMetadata: any = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    fileMetadata.parents = [parentId];
  }
  
  const folder = await drive.files.create({
    requestBody: fileMetadata,
    fields: 'id',
  });
  
  return folder.data.id!;
}

async function uploadToGoogleDrive(
  fileName: string,
  mimeType: string,
  base64Data: string,
  clientName: string,
  category: string
): Promise<{ fileId: string; webViewLink: string; fileSize: number }> {
  const drive = google.drive({ version: 'v3', auth: googleAuth });
  
  // Find or Create Client Folder
  const clientFolderId = await findOrCreateFolder(clientName, GOOGLE_DRIVE_FOLDER_ID || undefined);
  
  // Find or Create Category Folder
  const categoryFolderId = await findOrCreateFolder(category, clientFolderId);
  
  // Upload File
  const commaIdx = base64Data.indexOf(',');
  const base64Body = commaIdx >= 0 ? base64Data.substring(commaIdx + 1) : base64Data;
  const buffer = Buffer.from(base64Body, 'base64');
  
  const media = {
    mimeType: mimeType,
    body: bufferToStream(buffer),
  };
  
  const fileMetadata = {
    name: fileName,
    parents: [categoryFolderId],
  };
  
  const file = await drive.files.create({
    requestBody: fileMetadata,
    media: media,
    fields: 'id, webViewLink',
  });
  
  const fileId = file.data.id!;
  
  // Set permission to anyone with link can view
  await drive.permissions.create({
    fileId: fileId,
    requestBody: {
      role: 'reader',
      type: 'anyone',
    },
  });
  
  // Get updated file info (with public webViewLink)
  const fileInfo = await drive.files.get({
    fileId: fileId,
    fields: 'webViewLink',
  });
  
  return {
    fileId,
    webViewLink: fileInfo.data.webViewLink!,
    fileSize: buffer.length,
  };
}

async function deleteFromGoogleDrive(fileId: string): Promise<void> {
  const drive = google.drive({ version: 'v3', auth: googleAuth });
  await drive.files.delete({
    fileId: fileId,
  });
}

// ── Google Drive API Endpoints ──────────────────────────────────────────────

// Get linked files for a schedule
app.get('/api/schedule-files/:scheduleId', async (req, res) => {
  try {
    const { scheduleId } = req.params;
    const supa = getAdminSupabase();
    if (!supa) {
      return res.status(500).json({ error: 'Supabase not configured on server.' });
    }

    const { data, error } = await supa
      .from('schedule_files')
      .select('*')
      .eq('schedule_id', scheduleId)
      .order('uploaded_at', { ascending: false });

    if (error) {
      return res.status(500).json({ error: error.message });
    }
    res.json(data || []);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Upload file to Google Drive and log in Supabase
app.post('/api/upload-drive', async (req, res) => {
  try {
    if (!googleAuth) {
      return res.status(500).json({ error: 'Google Drive integration is not configured.' });
    }

    const { fileName, mimeType, base64Data, clientName, category, scheduleId } = req.body;
    if (!fileName || !mimeType || !base64Data || !clientName || !category) {
      return res.status(400).json({ error: 'Missing required parameters (fileName, mimeType, base64Data, clientName, category).' });
    }

    // 1. Upload to Google Drive
    const uploadResult = await uploadToGoogleDrive(
      fileName,
      mimeType,
      base64Data,
      clientName,
      category
    );

    // 2. Insert metadata into Supabase
    const supa = getAdminSupabase();
    if (!supa) {
      await deleteFromGoogleDrive(uploadResult.fileId).catch(() => {});
      return res.status(500).json({ error: 'Supabase not configured on server.' });
    }

    const { data, error } = await supa.from('schedule_files').insert([{
      schedule_id: scheduleId || null,
      file_name: fileName,
      file_size: uploadResult.fileSize,
      category,
      google_drive_link: uploadResult.webViewLink,
      google_file_id: uploadResult.fileId
    }]).select();

    if (error) {
      // Clean up Google Drive file if Supabase insertion fails
      await deleteFromGoogleDrive(uploadResult.fileId).catch(() => {});
      return res.status(500).json({ error: `Failed to insert file metadata: ${error.message}` });
    }

    res.json({ success: true, file: data[0] });
  } catch (err: any) {
    console.error('[Google Drive] Upload error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Delete file from Google Drive and Supabase
app.post('/api/delete-drive', async (req, res) => {
  try {
    if (!googleAuth) {
      return res.status(500).json({ error: 'Google Drive integration is not configured.' });
    }

    const { fileId } = req.body;
    if (!fileId) {
      return res.status(400).json({ error: 'Missing required parameter: fileId.' });
    }

    const supa = getAdminSupabase();
    if (!supa) {
      return res.status(500).json({ error: 'Supabase not configured on server.' });
    }

    const { data, error } = await supa
      .from('schedule_files')
      .select('google_file_id')
      .eq('id', fileId)
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'File metadata not found in database.' });
    }

    // Delete from Google Drive
    await deleteFromGoogleDrive(data.google_file_id);

    // Delete from Supabase
    const { error: deleteError } = await supa.from('schedule_files').delete().eq('id', fileId);
    if (deleteError) {
      return res.status(500).json({ error: `Failed to delete metadata: ${deleteError.message}` });
    }

    res.json({ success: true });
  } catch (err: any) {
    console.error('[Google Drive] Delete error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Penomoran: Sinkron Data ke Google Sheets (Single Record, Batch Upsert & Rebuild All) ──
app.post('/api/penomoran/sync-sheets', async (req, res) => {
  try {
    const gasUrl = (req.body?.gas_url || process.env.GAS_PENOMORAN_URL || process.env.VITE_GAS_PENOMORAN_URL || '').trim();

    if (!gasUrl) {
      return res.status(400).json({ error: 'GAS_PENOMORAN_URL belum dikonfigurasi di server atau request body.' });
    }

    if (!GAS_URL_ALLOWLIST.test(gasUrl)) {
      return res.status(400).json({ error: 'URL Google Apps Script tidak valid (harus berformat https://script.google.com/macros/s/.../exec).' });
    }

    const postToGas = async (bodyObj: Record<string, any>) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      try {
        const gasResponse = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(bodyObj),
          signal: controller.signal
        });
        const text = await gasResponse.text().catch(() => '');
        let parsed: any = null;
        try {
          parsed = text ? JSON.parse(text) : { success: gasResponse.ok };
        } catch {
          if (/<!doctype html|<html/i.test(text)) {
            return { ok: false, status: 502, error: 'GAS mengembalikan HTML error/login page. Pastikan Web App di-deploy untuk Anyone.' };
          }
          parsed = { success: gasResponse.ok, raw: text };
        }
        if (!gasResponse.ok || parsed?.error || parsed?.success === false) {
          return { ok: false, status: gasResponse.ok ? 502 : gasResponse.status, error: parsed?.error || parsed?.message || `GAS HTTP ${gasResponse.status}`, data: parsed };
        }
        return { ok: true, status: 200, data: parsed };
      } finally {
        clearTimeout(timer);
      }
    };

    // MODE 1: SINKRONISASI SINGLE RECORD (Nomor baru atau pembatalan nomor)
    if (req.body?.record) {
      const record = req.body.record;
      console.log(`[Penomoran Sync] Forwarding single record (Tab: ${record.jenis_nama || record.jenis_kode}, No: ${record.no_urut}) to GAS`);

      const gasOut = await postToGas({ record });
      if (!gasOut.ok) {
        return res.status(gasOut.status).json({ error: gasOut.error || 'Gagal sinkronisasi ke Google Sheets.' });
      }
      return res.json({
        success: true,
        message: `Berhasil menyinkronkan nomor ${record.no_urut} ke Google Sheets.`,
        gasResult: gasOut.data
      });
    }

    // MODE 2: BATCH UPSERT / REBUILD ALL TABS
    let formattedRecords = req.body?.records;
    const requestedAction = req.body?.action === 'batch_upsert' ? 'batch_upsert' : 'rebuild_all';
    const supa = getAdminSupabase();

    // Jika records tidak dikirim dari client, ambil dari Supabase jika kredensial tersedia di server
    if (!formattedRecords && supa) {
      const { data: rows, error: fetchErr } = await supa
        .from('pn_nomor')
        .select(`
          id,
          jenis_id,
          tahun,
          no_urut,
          tanggal,
          dibuat_oleh,
          klien,
          perihal,
          ref,
          revisi_dari,
          status,
          alasan_batal,
          pn_jenis:jenis_id (kode, nama, pad_digit, kelompok)
        `)
        .order('tahun', { ascending: true })
        .order('no_urut', { ascending: true });

      if (fetchErr) {
        return res.status(500).json({ error: fetchErr.message });
      }

      // Ambil nama pembuat dari app_users
      const { data: users } = await supa
        .from('app_users')
        .select('auth_id, full_name, username');

      const userMap = new Map<string, string>();
      (users || []).forEach((u: any) => {
        if (u.auth_id) userMap.set(u.auth_id, u.full_name || u.username);
      });

      const idToNoUrut = new Map<string, number>();
      (rows || []).forEach((r: any) => {
        if (r.id) idToNoUrut.set(r.id, r.no_urut);
      });

      formattedRecords = (rows || []).map((r: any) => ({
        jenis_kode: r.pn_jenis?.kode || '',
        jenis_nama: r.pn_jenis?.nama || '',
        pad_digit: r.pn_jenis?.pad_digit ?? null,
        tahun: r.tahun,
        no_urut: r.no_urut,
        tanggal: r.tanggal,
        dibuat_oleh_nama: userMap.get(r.dibuat_oleh) || 'Admin ARP',
        klien: r.klien || '',
        perihal: r.perihal || '',
        ref: r.ref || '',
        revisi_dari_no: r.revisi_dari ? (idToNoUrut.get(r.revisi_dari) ?? null) : null,
        status: r.status,
        alasan_batal: r.alasan_batal || ''
      }));

      // Catat ke pn_sync_log jika database Supabase aktif
      try {
        await supa.from('pn_sync_log').insert([{
          target: 'sheets',
          endpoint: gasUrl,
          status: 'sukses',
          payload: { count: formattedRecords.length }
        }]);
      } catch (_) {}
    }

    if (!formattedRecords || !Array.isArray(formattedRecords) || formattedRecords.length === 0) {
      return res.status(400).json({ error: 'Tidak ada data rekaman (records) yang diberikan untuk sinkronisasi.' });
    }

    // Kirim bulk payload ke Google Apps Script Web App sesuai action ('batch_upsert' atau 'rebuild_all')
    const gasOut = await postToGas({
      action: requestedAction,
      records: formattedRecords
    });

    if (!gasOut.ok) {
      return res.status(gasOut.status).json({ error: gasOut.error || 'Gagal menyinkronkan batch ke Google Sheets.' });
    }

    return res.json({
      success: true,
      message: `Berhasil menyinkronkan ${formattedRecords.length} nomor ke Google Sheets.`,
      count: formattedRecords.length,
      gasResult: gasOut.data
    });
  } catch (err: any) {
    console.error('[Penomoran Sync Sheets Error]:', err);
    return res.status(500).json({ error: err.message });
  }
});

export { app };
export default app;
