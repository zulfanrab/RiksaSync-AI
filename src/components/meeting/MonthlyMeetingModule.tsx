import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays, MapPin, Plus, Monitor, Loader2, Archive, ListChecks, FileText, Pencil, Check,
  Trash2, AlertTriangle, Clock, Users, Radio, ChevronRight, ArrowLeft, ExternalLink, Mic, Play, Presentation,
  Search, Link2, X
} from 'lucide-react';
import type { MonthlyMeeting, MeetingRundown, MeetingStatus, NewMeetingInput } from '../../types/meeting';
import { MEETING_STATUS_META } from '../../types/meeting';
import { resolveMeetingRepository, type MeetingRepository } from '../../lib/meetingService';
import { parseMaterialLinks } from '../../lib/meetingLinks';
import RundownCard from './RundownCard';
import NotulensiPanel from './NotulensiPanel';
import CreateMeetingModal from './CreateMeetingModal';
import LiveStageView from './LiveStageView';
import { GlobalSessionTimer, useSessionTimer, useDocumentPip, formatClock } from './SessionTimer';

// ──────────────────────────────────────────────────────────────────────────────
// Desktop guard (>= 1024px)
// ──────────────────────────────────────────────────────────────────────────────
const DESKTOP_QUERY = '(min-width: 1024px)';
const useIsDesktop = () => {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(DESKTOP_QUERY).matches : true
  );
  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_QUERY);
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);
  return isDesktop;
};

const formatTanggal = (iso: string, opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('id-ID', opts);
};

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const isArchived = (m: MonthlyMeeting) => m.status === 'completed' || (m.status !== 'ongoing' && m.meeting_date < todayIso());

interface MonthlyMeetingModuleProps {
  isActive: boolean;
  onExit: () => void;
  onLiveStageChange?: (isLive: boolean) => void;
}

const MonthlyMeetingModule: React.FC<MonthlyMeetingModuleProps> = ({
  isActive,
  onExit,
  onLiveStageChange,
}) => {
  const isDesktop = useIsDesktop();

  const [repo, setRepo] = useState<MeetingRepository | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<MonthlyMeeting[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rundowns, setRundowns] = useState<MeetingRundown[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingRundown, setLoadingRundown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'live' | 'rundown' | 'notulensi'>('rundown');
  const [stageId, setStageId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState<MonthlyMeeting | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [materialFilter, setMaterialFilter] = useState<'all' | 'with' | 'without'>('all');
  const [toast, setToast] = useState<string | null>(null);

  const timer = useSessionTimer();

  useEffect(() => {
    onLiveStageChange?.(isActive && view === 'live');
  }, [isActive, view, onLiveStageChange]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(t => (t === msg ? null : t)), 5000);
  }, []);

  const pip = useDocumentPip(notify);

  // ── Load repository & daftar meeting ──────────────────────────────────────
  const repoLoadedRef = useRef(false);
  useEffect(() => {
    if (!isDesktop || repoLoadedRef.current) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const { repo: r, warning: w } = await resolveMeetingRepository();
        const list = await r.listMeetings();
        if (cancelled) return;
        repoLoadedRef.current = true;
        setRepo(r);
        setWarning(w);
        setMeetings(list);
        // Default: meeting yang sedang berlangsung, lalu upcoming terdekat, lalu terbaru
        const ongoing = list.find(m => m.status === 'ongoing');
        const upcoming = [...list].filter(m => !isArchived(m)).sort((a, b) => a.meeting_date.localeCompare(b.meeting_date))[0];
        setSelectedId((ongoing || upcoming || list[0])?.id || null);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isDesktop]);

  // ── Load rundown saat meeting dipilih ─────────────────────────────────────
  useEffect(() => {
    if (!repo || !selectedId) {
      setRundowns([]);
      return;
    }
    let cancelled = false;
    setLoadingRundown(true);
    repo.listRundowns(selectedId)
      .then(list => { if (!cancelled) setRundowns(list); })
      .catch(err => { if (!cancelled) setError((err as Error).message); })
      .finally(() => { if (!cancelled) setLoadingRundown(false); });
    return () => { cancelled = true; };
  }, [repo, selectedId]);

  const selected = useMemo(() => meetings.find(m => m.id === selectedId) || null, [meetings, selectedId]);
  const activeMeetings = useMemo(() => meetings.filter(m => !isArchived(m)), [meetings]);
  const archivedMeetings = useMemo(() => meetings.filter(isArchived), [meetings]);

  const totalMinutes = useMemo(() => rundowns.reduce((acc, r) => acc + (r.duration_minutes || 0), 0), [rundowns]);
  const materialStats = useMemo(() => {
    let sessionsWithLinks = 0;
    let totalLinks = 0;
    for (const r of rundowns) {
      const count = parseMaterialLinks(r.material_url).length;
      if (count > 0) {
        sessionsWithLinks += 1;
        totalLinks += count;
      }
    }
    return { sessionsWithLinks, totalLinks };
  }, [rundowns]);

  const filteredRundowns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rundowns
      .map((r, idx) => ({ r, number: idx + 1 }))
      .filter(({ r }) => {
        const linkCount = parseMaterialLinks(r.material_url).length;
        if (materialFilter === 'with' && linkCount === 0) return false;
        if (materialFilter === 'without' && linkCount > 0) return false;
        if (!q) return true;
        return (
          r.agenda_title.toLowerCase().includes(q) ||
          (r.pic || '').toLowerCase().includes(q) ||
          r.section_name.toLowerCase().includes(q)
        );
      });
  }, [rundowns, searchQuery, materialFilter]);

  const filteredSections = useMemo(() => {
    const groups: { name: string; items: { r: MeetingRundown; number: number }[] }[] = [];
    filteredRundowns.forEach(item => {
      const last = groups[groups.length - 1];
      if (last && last.name === item.r.section_name) last.items.push(item);
      else groups.push({ name: item.r.section_name, items: [item] });
    });
    return groups;
  }, [filteredRundowns]);

  // ── Mutations (optimistic) ────────────────────────────────────────────────
  const updateRundown = useCallback(async (id: string, patch: Partial<MeetingRundown>) => {
    if (!repo) return;
    setRundowns(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
    await repo.updateRundown(id, patch);
  }, [repo]);

  const updateSelectedMeeting = useCallback(async (patch: Partial<MonthlyMeeting>) => {
    if (!repo || !selectedId) return;
    setMeetings(prev => prev.map(m => (m.id === selectedId ? { ...m, ...patch } : m)));
    await repo.updateMeeting(selectedId, patch);
  }, [repo, selectedId]);

  const uploadFile = useCallback(async (file: File) => {
    if (!repo || !selectedId) throw new Error('Meeting belum dipilih.');
    return repo.uploadNotulensiFile(selectedId, file);
  }, [repo, selectedId]);

  const handleCreate = async (input: NewMeetingInput, duplicateFromId: string | null) => {
    if (!repo) return;
    const created = await repo.createMeeting(input, duplicateFromId);
    const list = await repo.listMeetings();
    setMeetings(list);
    setSelectedId(created.id);
    setView('rundown');
    setShowCreate(false);
    notify(`"${created.title}" berhasil dibuat.`);
  };

  const handleEditMeeting = async (id: string, input: NewMeetingInput) => {
    if (!repo) return;
    setMeetings(prev => prev.map(m => (m.id === id ? { ...m, ...input } : m)));
    await repo.updateMeeting(id, input);
    setEditingMeeting(null);
    notify('Detail meeting diperbarui.');
  };

  const handleMoveRundown = async (id: string, direction: 'up' | 'down') => {
    if (!repo) return;
    const idx = rundowns.findIndex(r => r.id === id);
    if (idx < 0) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= rundowns.length) return;

    const currentItem = rundowns[idx];
    const swapItem = rundowns[targetIdx];
    const currentOrder = currentItem.order_index;
    const swapOrder = swapItem.order_index === currentOrder
      ? (direction === 'up' ? currentOrder - 1 : currentOrder + 1)
      : swapItem.order_index;

    const nextList = [...rundowns];
    nextList[idx] = { ...swapItem, order_index: currentOrder };
    nextList[targetIdx] = { ...currentItem, order_index: swapOrder };
    nextList.sort((a, b) => a.order_index - b.order_index);
    setRundowns(nextList);

    try {
      await Promise.all([
        repo.updateRundown(currentItem.id, { order_index: swapOrder }),
        repo.updateRundown(swapItem.id, { order_index: currentOrder }),
      ]);
    } catch (err) {
      notify(`Gagal mengubah urutan: ${(err as Error).message}`);
      const fresh = await repo.listRundowns(currentItem.meeting_id);
      setRundowns(fresh);
    }
  };

  const handleDeleteMeeting = async () => {
    if (!repo || !selected) return;
    if (!window.confirm(`Hapus "${selected.title}" beserta seluruh rundown, catatan sesi & notulensinya?\nTindakan ini tidak bisa dibatalkan.`)) return;
    try {
      await repo.deleteMeeting(selected.id);
      if (timer.state.rundownId && rundowns.some(r => r.id === timer.state.rundownId)) timer.clear();
      const list = meetings.filter(m => m.id !== selected.id);
      setMeetings(list);
      setSelectedId(list[0]?.id || null);
      notify('Meeting dihapus.');
    } catch (err) {
      notify(`Gagal menghapus: ${(err as Error).message}`);
    }
  };

  const handleAddRundown = async () => {
    if (!repo || !selectedId) return;
    const last = rundowns[rundowns.length - 1];
    try {
      const row = await repo.createRundown({
        meeting_id: selectedId,
        order_index: (last?.order_index || 0) + 1,
        section_name: last?.section_name || 'Umum',
        time_range: null,
        agenda_title: 'Agenda baru',
        pic: null,
        duration_minutes: 10,
        material_url: null,
        session_notes: ''
      });
      setRundowns(prev => [...prev, row]);
    } catch (err) {
      notify(`Gagal menambah agenda: ${(err as Error).message}`);
    }
  };

  const handleDeleteRundown = async (r: MeetingRundown) => {
    if (!repo) return;
    if (!window.confirm(`Hapus agenda "${r.agenda_title}"?`)) return;
    try {
      await repo.deleteRundown(r.id);
      setRundowns(prev => prev.filter(x => x.id !== r.id));
      if (timer.state.rundownId === r.id) timer.clear();
    } catch (err) {
      notify(`Gagal menghapus agenda: ${(err as Error).message}`);
    }
  };

  const handleStartTimer = (r: MeetingRundown) => {
    setStageId(r.id);
    timer.start({ rundownId: r.id, label: r.agenda_title, pic: r.pic || '-', durationMinutes: r.duration_minutes });
    if (selected && selected.status === 'upcoming') {
      updateSelectedMeeting({ status: 'ongoing' }).catch(() => {});
    }
  };

  const handleStartEvent = () => {
    const target = rundowns.find(r => r.id === (timer.state.rundownId || stageId)) || rundowns[0];
    setView('live');
    setEditMode(false);
    if (target) {
      setStageId(target.id);
      if (timer.state.rundownId !== target.id) {
        handleStartTimer(target);
      }
    }
  };

  // ── Guard: desktop only ───────────────────────────────────────────────────
  if (!isDesktop) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-sm text-center bg-white border border-slate-200 rounded-2xl shadow-sm p-8 space-y-4">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center">
            <Monitor className="h-7 w-7 text-slate-500" />
          </div>
          <h3 className="font-extrabold text-slate-800">Monthly Meeting</h3>
          <p className="text-sm text-slate-500 font-medium">Fitur Monthly Meeting hanya tersedia di tampilan Desktop.</p>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 text-xs font-bold px-4 py-2 rounded-xl bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Kembali ke Aplikasi
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center gap-2 text-slate-500 text-sm font-semibold">
        <Loader2 className="h-5 w-5 animate-spin" /> Memuat Monthly Meeting...
      </div>
    );
  }

  const renderMeetingItem = (m: MonthlyMeeting) => {
    const active = m.id === selectedId;
    const meta = MEETING_STATUS_META[m.status];
    return (
      <button
        key={m.id}
        type="button"
        onClick={() => { setSelectedId(m.id); setEditMode(false); setSearchQuery(''); setMaterialFilter('all'); }}
        className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
          active ? 'bg-emerald-50 border-emerald-300 shadow-xs' : 'bg-white border-transparent hover:bg-slate-50 hover:border-slate-200'
        }`}
      >
        <p className={`text-xs font-extrabold truncate ${active ? 'text-emerald-800' : 'text-slate-700'}`}>{m.title}</p>
        <div className="flex items-center justify-between gap-2 mt-1">
          <span className="text-[10px] text-slate-500 font-semibold">{formatTanggal(m.meeting_date, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${meta.badge}`}>{meta.label}</span>
        </div>
      </button>
    );
  };

  const openStandaloneTab = () => {
    const url = `${window.location.origin}${window.location.pathname}?tab=meeting`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const isLiveStage = view === 'live';

  return (
    <div className={isLiveStage ? 'min-h-screen bg-slate-100/80 flex flex-col' : 'flex flex-col'}>
      {/* ── Topbar Hitam Khusus Saat Mode Panggung Acara (Live) Aktif ──────── */}
      {isLiveStage && (
        <header className="sticky top-0 z-40 bg-slate-900 text-white border-b border-slate-800 shadow-lg px-5 xl:px-8 py-3">
          <div className="w-full flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setView('rundown')}
                className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer shrink-0"
                title="Kembali ke Daftar Rundown & Workspace"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Tutup Panggung Live
              </button>
              <div className="h-5 w-px bg-slate-700 shrink-0" />
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
                  <Presentation className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-400 leading-none">
                    PT Aksara Riksa Perdana · Panggung Acara
                  </p>
                  <p className="text-sm font-black text-white truncate mt-0.5">
                    {selected ? selected.title : 'Monthly Meeting'}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {timer.state.rundownId && (
                <div className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold ${
                  timer.state.remainingMs < 60_000
                    ? 'bg-rose-600/20 border-rose-400/40 text-rose-200 animate-pulse'
                    : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                }`}>
                  <Radio className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span className="max-w-[200px] truncate">{timer.state.label}</span>
                  <span className="font-mono font-black text-sm tabular-nums text-white">
                    {formatClock(timer.state.remainingMs)}
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={openStandaloneTab}
                className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
                title="Buka Monthly Meeting di tab browser terpisah"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Buka di Tab Baru
              </button>
            </div>
          </div>
        </header>
      )}

      <div className={isLiveStage ? 'flex-1 w-full px-5 xl:px-8 py-5 flex gap-5 items-start' : 'flex-1 w-full flex gap-4 items-start'}>
      {/* ── Sidebar Daftar Bulan ─────────────────────────────────────────── */}
      <aside className="w-56 shrink-0 sticky top-[72px] space-y-3">
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          disabled={!repo}
          className="w-full flex items-center justify-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl shadow-2xs transition-colors active:scale-[0.98] cursor-pointer disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> Buat Monthly Baru
        </button>

        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-2.5 space-y-3 max-h-[calc(100vh-10rem)] overflow-y-auto">
          <div className="space-y-1">
            <p className="px-1.5 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <CalendarDays className="h-3 w-3" /> Aktif & Mendatang
            </p>
            {activeMeetings.length === 0 && <p className="px-1.5 text-[11px] text-slate-400">Belum ada.</p>}
            {activeMeetings.map(renderMeetingItem)}
          </div>
          <div className="space-y-1">
            <p className="px-1.5 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Archive className="h-3 w-3" /> Arsip Bulan Sebelumnya
            </p>
            {archivedMeetings.length === 0 && <p className="px-1.5 text-[11px] text-slate-400">Belum ada arsip.</p>}
            {archivedMeetings.map(renderMeetingItem)}
          </div>
        </div>
      </aside>

      {/* ── Konten Utama ─────────────────────────────────────────────────── */}
      <section className="flex-1 min-w-0 space-y-4">
        {warning && (
          <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-2.5 text-xs font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-px" /> {warning}
          </div>
        )}
        {error && (
          <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-2.5 text-xs font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-px" /> {error}
          </div>
        )}

        {!selected ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center text-sm text-slate-500 font-medium">
            Belum ada Monthly Meeting. Klik <b>Buat Monthly Baru</b> untuk memulai.
          </div>
        ) : (
          <>
            {/* Header Meeting */}
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <h2 className="text-lg font-black text-slate-800 leading-tight">{selected.title}</h2>
                  <div className="flex items-center gap-4 flex-wrap text-xs text-slate-500 font-semibold">
                    <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5 text-emerald-600" /> {formatTanggal(selected.meeting_date)}</span>
                    {selected.location && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-emerald-600" /> {selected.location}</span>}
                    <span className="flex items-center gap-1"><ListChecks className="h-3.5 w-3.5 text-emerald-600" /> {rundowns.length} agenda</span>
                    <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5 text-emerald-600" /> {Math.floor(totalMinutes / 60)} jam {totalMinutes % 60} menit</span>
                    <span className="flex items-center gap-1"><Link2 className="h-3.5 w-3.5 text-indigo-600" /> {materialStats.sessionsWithLinks}/{rundowns.length} sesi bermateri ({materialStats.totalLinks} link)</span>
                  </div>
                  {selected.summary_agenda && (
                    <p className="text-xs text-slate-600 font-medium whitespace-pre-line leading-relaxed max-w-3xl">{selected.summary_agenda}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={openStandaloneTab}
                    title="Buka di tab browser terpisah (cocok untuk layar proyektor)"
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingMeeting(selected)}
                    title="Edit judul, tanggal, lokasi & ringkasan agenda"
                    className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    <Pencil className="h-3 w-3" /> Edit Info
                  </button>
                  <select
                    value={selected.status}
                    onChange={e => updateSelectedMeeting({ status: e.target.value as MeetingStatus }).catch(err => notify(`Gagal ubah status: ${err.message}`))}
                    className={`text-[11px] font-bold px-2.5 py-1.5 rounded-lg border cursor-pointer focus:outline-none ${MEETING_STATUS_META[selected.status].badge}`}
                  >
                    {(Object.keys(MEETING_STATUS_META) as MeetingStatus[]).map(s => (
                      <option key={s} value={s}>{MEETING_STATUS_META[s].label}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleDeleteMeeting}
                    title="Hapus meeting ini"
                    className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Tabs & Mulai Acara */}
              <div data-tour="meeting-tabs" className="flex items-center justify-between mt-4 border-t border-slate-100 pt-3 gap-3 flex-wrap">
                <div className="flex items-center gap-1.5">
                  {([
                    { id: 'live', label: 'Panggung Acara (Live)', icon: Presentation },
                    { id: 'rundown', label: 'Daftar Rundown', icon: ListChecks },
                    { id: 'notulensi', label: 'Notulensi Meeting', icon: FileText }
                  ] as const).map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setView(t.id)}
                      className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                        view === t.id ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-100'
                      }`}
                    >
                      <t.icon className="h-3.5 w-3.5" /> {t.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  {view !== 'live' && rundowns.length > 0 && (
                    <button
                      type="button"
                      onClick={handleStartEvent}
                      className="flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold rounded-xl bg-slate-900 hover:bg-emerald-700 text-white shadow-sm transition-all active:scale-95 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      {timer.state.rundownId ? 'Lanjutkan Acara (Live)' : 'Mulai Acara'}
                    </button>
                  )}
                  {view === 'rundown' && (
                    <button
                      type="button"
                      onClick={() => setEditMode(v => !v)}
                      className={`flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                        editMode ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {editMode ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                      {editMode ? 'Selesai Edit' : 'Edit Rundown'}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {view === 'notulensi' ? (
              <NotulensiPanel
                meeting={selected}
                rundowns={rundowns}
                canUpload={repo?.mode === 'cloud'}
                onUpdateMeeting={updateSelectedMeeting}
                onUploadFile={uploadFile}
              />
            ) : loadingRundown ? (
              <div className="py-16 flex items-center justify-center gap-2 text-slate-500 text-sm font-semibold">
                <Loader2 className="h-5 w-5 animate-spin" /> Memuat rundown...
              </div>
            ) : view === 'live' ? (
              <LiveStageView
                rundowns={rundowns}
                stageId={stageId || timer.state.rundownId}
                timer={timer}
                pip={pip}
                onSelectSession={(r, autoStart) => {
                  setStageId(r.id);
                  if (autoStart) handleStartTimer(r);
                }}
                onUpdateRundown={updateRundown}
                onFinishMeeting={() => {
                  if (selected && selected.status !== 'completed') {
                    updateSelectedMeeting({ status: 'completed' }).catch(() => {});
                  }
                  setView('notulensi');
                  notify('Sesi selesai. Silakan lengkapi & ekspor Notulensi Meeting.');
                }}
              />
            ) : (
              <div className="space-y-5">
                {rundowns.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-3 flex items-center justify-between gap-3 flex-wrap">
                    <div className="relative flex-1 min-w-[220px] max-w-md">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        placeholder="Cari judul agenda, PIC, atau sesi..."
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-8 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 font-medium"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                          title="Hapus pencarian"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {([
                        { id: 'all', label: `Semua (${rundowns.length})` },
                        { id: 'with', label: `Ada Materi (${materialStats.sessionsWithLinks})` },
                        { id: 'without', label: `Belum Ada (${Math.max(0, rundowns.length - materialStats.sessionsWithLinks)})` },
                      ] as const).map(f => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setMaterialFilter(f.id)}
                          className={`text-[11px] font-bold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer ${
                            materialFilter === f.id
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {rundowns.length === 0 && (
                  <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center text-sm text-slate-500 font-medium">
                    Rundown masih kosong. Klik <b>Edit Rundown</b> lalu <b>Tambah Agenda</b>.
                  </div>
                )}
                {rundowns.length > 0 && filteredSections.length === 0 && (
                  <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center text-sm text-slate-500 font-medium">
                    Tidak ada agenda yang cocok dengan pencarian/filter saat ini.
                  </div>
                )}
                {filteredSections.map(sec => (
                  <div key={`${sec.name}-${sec.items[0].r.id}`} className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <ChevronRight className="h-4 w-4 text-emerald-600" />
                      <h3 className="text-xs font-black text-slate-700 uppercase tracking-wider">{sec.name}</h3>
                      <span className="text-[10px] font-bold text-slate-400 flex items-center gap-1">
                        <Users className="h-3 w-3" /> {sec.items.length} agenda · {sec.items.reduce((a, i) => a + i.r.duration_minutes, 0)} menit
                      </span>
                      <div className="flex-1 h-px bg-slate-200" />
                    </div>
                    {sec.items.map(({ r, number }) => (
                      <RundownCard
                        key={r.id}
                        rundown={r}
                        number={number}
                        isFirst={number === 1}
                        isLast={number === rundowns.length}
                        editMode={editMode}
                        isTimerActive={r.id === timer.state.rundownId}
                        onStartTimer={handleStartTimer}
                        onUpdate={updateRundown}
                        onDelete={handleDeleteRundown}
                        onMove={handleMoveRundown}
                      />
                    ))}
                  </div>
                ))}
                {editMode && (
                  <button
                    type="button"
                    onClick={handleAddRundown}
                    className="w-full flex items-center justify-center gap-2 text-xs font-bold py-3 rounded-2xl border-2 border-dashed border-emerald-300 text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" /> Tambah Agenda
                  </button>
                )}
                <div className="h-24" />
              </div>
            )}
          </>
        )}
      </section>

      {/* Floating Session Timer (hanya tampil saat tab Monthly Meeting aktif, PiP tetap jalan) */}
      <div className={isActive ? '' : 'hidden'}>
        <GlobalSessionTimer api={timer} pip={pip} hideDock={view === 'live'} />
      </div>

      {(showCreate || editingMeeting) && (
        <CreateMeetingModal
          meetings={meetings}
          editingMeeting={editingMeeting}
          onClose={() => { setShowCreate(false); setEditingMeeting(null); }}
          onCreate={handleCreate}
          onEdit={handleEditMeeting}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[90] bg-slate-900 text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-xl max-w-md text-center">
          {toast}
        </div>
      )}
      </div>
    </div>
  );
};

export default MonthlyMeetingModule;
