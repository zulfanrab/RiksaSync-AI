import { supabase, isSupabaseConfigured } from './supabase';
import { SEED_MEETING, SEED_MATERIAL_BY_ORDER, buildSeedRundowns } from './meetingSeed';
import type { MonthlyMeeting, MeetingRundown, NewMeetingInput, RundownInput } from '../types/meeting';

/**
 * Data layer Monthly Meeting.
 * - Mode "cloud": Supabase (tabel monthly_meetings & meeting_rundowns, lihat migrations/009_monthly_meeting.sql)
 * - Mode "local": localStorage fallback otomatis jika Supabase belum dikonfigurasi / tabel belum dibuat.
 */
export type MeetingStoreMode = 'cloud' | 'local';

export interface MeetingRepository {
  mode: MeetingStoreMode;
  listMeetings(): Promise<MonthlyMeeting[]>;
  listRundowns(meetingId: string): Promise<MeetingRundown[]>;
  createMeeting(input: NewMeetingInput, duplicateFromId?: string | null): Promise<MonthlyMeeting>;
  updateMeeting(id: string, patch: Partial<MonthlyMeeting>): Promise<void>;
  deleteMeeting(id: string): Promise<void>;
  createRundown(input: RundownInput): Promise<MeetingRundown>;
  updateRundown(id: string, patch: Partial<MeetingRundown>): Promise<void>;
  deleteRundown(id: string): Promise<void>;
  uploadNotulensiFile(meetingId: string, file: File): Promise<string>;
}

const STRUCTURE_FIELDS = (r: MeetingRundown, meetingId: string): RundownInput => ({
  meeting_id: meetingId,
  order_index: r.order_index,
  section_name: r.section_name,
  time_range: r.time_range,
  agenda_title: r.agenda_title,
  pic: r.pic,
  duration_minutes: r.duration_minutes,
  material_url: null,
  session_notes: ''
});

// ──────────────────────────────────────────────────────────────────────────────
// CLOUD (Supabase)
// ──────────────────────────────────────────────────────────────────────────────
const cloudRepo: MeetingRepository = {
  mode: 'cloud',
  async listMeetings() {
    const { data, error } = await supabase!
      .from('monthly_meetings')
      .select('*')
      .order('meeting_date', { ascending: false });
    if (error) throw error;
    return (data || []) as MonthlyMeeting[];
  },
  async listRundowns(meetingId) {
    const { data, error } = await supabase!
      .from('meeting_rundowns')
      .select('*')
      .eq('meeting_id', meetingId)
      .order('order_index', { ascending: true });
    if (error) throw error;
    return (data || []) as MeetingRundown[];
  },
  async createMeeting(input, duplicateFromId) {
    const { data, error } = await supabase!
      .from('monthly_meetings')
      .insert({ ...input, status: 'upcoming', notulensi_content: '' })
      .select('*')
      .single();
    if (error) throw error;
    const meeting = data as MonthlyMeeting;
    if (duplicateFromId) {
      const source = await cloudRepo.listRundowns(duplicateFromId);
      if (source.length > 0) {
        const { error: insErr } = await supabase!
          .from('meeting_rundowns')
          .insert(source.map(r => STRUCTURE_FIELDS(r, meeting.id)));
        if (insErr) throw insErr;
      }
    }
    return meeting;
  },
  async updateMeeting(id, patch) {
    const { id: _ignore, created_at: _c, ...rest } = patch;
    const { error } = await supabase!.from('monthly_meetings').update(rest).eq('id', id);
    if (error) throw error;
  },
  async deleteMeeting(id) {
    const { error } = await supabase!.from('monthly_meetings').delete().eq('id', id);
    if (error) throw error;
  },
  async createRundown(input) {
    const { data, error } = await supabase!.from('meeting_rundowns').insert(input).select('*').single();
    if (error) throw error;
    return data as MeetingRundown;
  },
  async updateRundown(id, patch) {
    const { id: _ignore, ...rest } = patch;
    const { error } = await supabase!.from('meeting_rundowns').update(rest).eq('id', id);
    if (error) throw error;
  },
  async deleteRundown(id) {
    const { error } = await supabase!.from('meeting_rundowns').delete().eq('id', id);
    if (error) throw error;
  },
  async uploadNotulensiFile(meetingId, file) {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
    const path = `${meetingId}/${Date.now()}_${safeName}`;
    const { error } = await supabase!.storage
      .from('meeting-files')
      .upload(path, file, { upsert: true, contentType: file.type || undefined });
    if (error) throw error;
    const { data } = supabase!.storage.from('meeting-files').getPublicUrl(path);
    return data.publicUrl;
  }
};

// ──────────────────────────────────────────────────────────────────────────────
// LOCAL (localStorage fallback)
// ──────────────────────────────────────────────────────────────────────────────
const LS_MEETINGS = 'riksasync_monthly_meetings_v1';
const LS_RUNDOWNS = 'riksasync_meeting_rundowns_v1';

const genId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const readLs = <T,>(key: string): T[] => {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
const writeLs = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

const ensureLocalSeed = () => {
  if (localStorage.getItem(LS_MEETINGS) !== null) {
    // Backfill link materi pada data seed 2026-12-12 jika masih kosong
    const meetings = readLs<MonthlyMeeting>(LS_MEETINGS);
    const decMeeting = meetings.find(m => m.meeting_date === SEED_MEETING.meeting_date);
    if (!decMeeting) return;
    let changed = false;
    const updated = readLs<MeetingRundown>(LS_RUNDOWNS).map(r => {
      const seedUrl = r.meeting_id === decMeeting.id ? SEED_MATERIAL_BY_ORDER[r.order_index] : undefined;
      if (seedUrl && !r.material_url) {
        changed = true;
        return { ...r, material_url: seedUrl };
      }
      return r;
    });
    if (changed) writeLs(LS_RUNDOWNS, updated);
    return;
  }
  const id = genId();
  const meeting: MonthlyMeeting = { ...SEED_MEETING, id, created_at: new Date().toISOString() };
  const rundowns: MeetingRundown[] = buildSeedRundowns(id).map(r => ({ ...r, id: genId() }));
  writeLs(LS_MEETINGS, [meeting]);
  writeLs(LS_RUNDOWNS, rundowns);
};

const localRepo: MeetingRepository = {
  mode: 'local',
  async listMeetings() {
    ensureLocalSeed();
    return readLs<MonthlyMeeting>(LS_MEETINGS).sort((a, b) => b.meeting_date.localeCompare(a.meeting_date));
  },
  async listRundowns(meetingId) {
    return readLs<MeetingRundown>(LS_RUNDOWNS)
      .filter(r => r.meeting_id === meetingId)
      .sort((a, b) => a.order_index - b.order_index);
  },
  async createMeeting(input, duplicateFromId) {
    const meeting: MonthlyMeeting = {
      ...input,
      id: genId(),
      notulensi_content: '',
      notulensi_file_url: null,
      status: 'upcoming',
      created_at: new Date().toISOString()
    };
    writeLs(LS_MEETINGS, [...readLs<MonthlyMeeting>(LS_MEETINGS), meeting]);
    if (duplicateFromId) {
      const source = await localRepo.listRundowns(duplicateFromId);
      const copies = source.map(r => ({ ...STRUCTURE_FIELDS(r, meeting.id), id: genId() }));
      writeLs(LS_RUNDOWNS, [...readLs<MeetingRundown>(LS_RUNDOWNS), ...copies]);
    }
    return meeting;
  },
  async updateMeeting(id, patch) {
    writeLs(LS_MEETINGS, readLs<MonthlyMeeting>(LS_MEETINGS).map(m => (m.id === id ? { ...m, ...patch, id } : m)));
  },
  async deleteMeeting(id) {
    writeLs(LS_MEETINGS, readLs<MonthlyMeeting>(LS_MEETINGS).filter(m => m.id !== id));
    writeLs(LS_RUNDOWNS, readLs<MeetingRundown>(LS_RUNDOWNS).filter(r => r.meeting_id !== id));
  },
  async createRundown(input) {
    const row: MeetingRundown = { ...input, id: genId() };
    writeLs(LS_RUNDOWNS, [...readLs<MeetingRundown>(LS_RUNDOWNS), row]);
    return row;
  },
  async updateRundown(id, patch) {
    writeLs(LS_RUNDOWNS, readLs<MeetingRundown>(LS_RUNDOWNS).map(r => (r.id === id ? { ...r, ...patch, id } : r)));
  },
  async deleteRundown(id) {
    writeLs(LS_RUNDOWNS, readLs<MeetingRundown>(LS_RUNDOWNS).filter(r => r.id !== id));
  },
  async uploadNotulensiFile() {
    throw new Error('Upload file membutuhkan database Supabase. Jalankan migrations/009_monthly_meeting.sql atau tempel link PDF/Doc.');
  }
};

const withTimeout = <T,>(promise: PromiseLike<T>, ms = 6000): Promise<T> =>
  Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Koneksi ke Supabase timeout')), ms))
  ]);

/**
 * Pilih repository: coba Supabase dulu; jika gagal / timeout (tabel belum ada / offline), fallback ke localStorage.
 */
export const resolveMeetingRepository = async (): Promise<{ repo: MeetingRepository; warning: string | null }> => {
  if (!isSupabaseConfigured || !supabase) {
    return { repo: localRepo, warning: 'Supabase belum dikonfigurasi. Data Monthly Meeting disimpan lokal di browser ini.' };
  }
  try {
    const { error } = await withTimeout(supabase.from('monthly_meetings').select('id').limit(1), 6000);
    if (error) throw error;
    return { repo: cloudRepo, warning: null };
  } catch {
    return {
      repo: localRepo,
      warning:
        'Tabel Monthly Meeting belum tersedia atau koneksi Supabase lambat/timeout. Jalankan migrations/009_monthly_meeting.sql di SQL Editor. Sementara data disimpan lokal di browser ini.'
    };
  }
};
