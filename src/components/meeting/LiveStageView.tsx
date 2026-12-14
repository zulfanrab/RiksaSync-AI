import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play, Pause, RotateCcw, Plus, Minus, PictureInPicture2, ChevronLeft, ChevronRight,
  Clock, User, StickyNote, Radio, CheckCircle2, Volume2, VolumeX, PanelLeftClose, PanelLeftOpen, Link2, FileCheck2
} from 'lucide-react';
import type { MeetingRundown } from '../../types/meeting';
import { parseMaterialLinks } from '../../lib/meetingLinks';
import { formatClock, type PipController, type SessionTimerApi } from './SessionTimer';
import MaterialLinksManager from './MaterialLinksManager';

interface LiveStageViewProps {
  rundowns: MeetingRundown[];
  stageId: string | null;
  timer: SessionTimerApi;
  pip: PipController;
  onSelectSession: (r: MeetingRundown, autoStartTimer?: boolean) => void;
  onUpdateRundown: (id: string, patch: Partial<MeetingRundown>) => Promise<void>;
  onFinishMeeting?: () => void;
}

const LiveStageView: React.FC<LiveStageViewProps> = ({
  rundowns, stageId, timer, pip, onSelectSession, onUpdateRundown, onFinishMeeting
}) => {
  const currentIdx = useMemo(() => {
    if (rundowns.length === 0) return -1;
    const idx = stageId ? rundowns.findIndex(r => r.id === stageId) : -1;
    return idx >= 0 ? idx : 0;
  }, [rundowns, stageId]);

  const current = currentIdx >= 0 ? rundowns[currentIdx] : null;
  const prevItem = currentIdx > 0 ? rundowns[currentIdx - 1] : null;
  const nextItem = currentIdx >= 0 && currentIdx < rundowns.length - 1 ? rundowns[currentIdx + 1] : null;

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [notes, setNotes] = useState(current?.session_notes || '');
  const [notesState, setNotesState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const notesRef = useRef(notes);
  const lastSavedNotes = useRef(current?.session_notes || '');
  const notesTimer = useRef<number | null>(null);
  notesRef.current = notes;

  const flushNotesFor = useCallback(async (targetId: string | undefined) => {
    if (notesTimer.current) {
      window.clearTimeout(notesTimer.current);
      notesTimer.current = null;
    }
    if (!targetId) return;
    const latestText = notesRef.current;
    if (latestText === lastSavedNotes.current) return;
    setNotesState('saving');
    try {
      await onUpdateRundown(targetId, { session_notes: latestText });
      lastSavedNotes.current = latestText;
      setNotesState('saved');
    } catch {
      setNotesState('error');
    }
  }, [onUpdateRundown]);

  useEffect(() => {
    setNotes(current?.session_notes || '');
    notesRef.current = current?.session_notes || '';
    lastSavedNotes.current = current?.session_notes || '';
    setNotesState('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  // Auto-save catatan sesi (debounce 1s)
  useEffect(() => {
    if (!current || notes === lastSavedNotes.current) return;
    if (notesTimer.current) window.clearTimeout(notesTimer.current);
    setNotesState('saving');
    const targetId = current.id;
    notesTimer.current = window.setTimeout(() => {
      flushNotesFor(targetId).catch(() => {});
    }, 1000);
    return () => {
      if (notesTimer.current) window.clearTimeout(notesTimer.current);
    };
  }, [notes, current, flushNotesFor]);

  // Flush saat keluar dari LiveStageView agar catatan tidak hilang
  useEffect(() => {
    const activeId = current?.id;
    return () => {
      if (activeId && notesRef.current !== lastSavedNotes.current) {
        onUpdateRundown(activeId, { session_notes: notesRef.current }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const handleSelectWithFlush = (target: MeetingRundown, autoStartTimer = true) => {
    if (current && notesRef.current !== lastSavedNotes.current) {
      flushNotesFor(current.id).catch(() => {});
    }
    onSelectSession(target, autoStartTimer);
  };

  const sections = useMemo(() => {
    const groups: { name: string; items: { r: MeetingRundown; number: number }[] }[] = [];
    rundowns.forEach((r, idx) => {
      const last = groups[groups.length - 1];
      if (last && last.name === r.section_name) last.items.push({ r, number: idx + 1 });
      else groups.push({ name: r.section_name, items: [{ r, number: idx + 1 }] });
    });
    return groups;
  }, [rundowns]);

  if (!current) {
    return (
      <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-sm text-slate-500 font-medium">
        Rundown masih kosong. Buka tab <b>Daftar Rundown</b> untuk menambahkan agenda.
      </div>
    );
  }

  const isTimerForCurrent = timer.state.rundownId === current.id;
  const displayMs = isTimerForCurrent ? timer.state.remainingMs : current.duration_minutes * 60 * 1000;
  const isOver = isTimerForCurrent && displayMs <= 0;
  const isWarning = isTimerForCurrent && !isOver && displayMs < 60_000;
  const progressPct = rundowns.length > 0 ? ((currentIdx + 1) / rundowns.length) * 100 : 0;

  return (
    <div className="flex gap-5 items-start">
      {/* ── KIRI: Progress Acara ─────────────────────────────────────────── */}
      {!sidebarCollapsed && (
        <aside className="w-72 shrink-0 sticky top-[72px] bg-white border border-slate-200 rounded-2xl shadow-sm p-3.5 space-y-3 max-h-[calc(100vh-6rem)] overflow-y-auto">
          <div className="space-y-1.5 pb-2 border-b border-slate-100">
            <div className="flex items-center justify-between text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">
              <span>Progress Acara</span>
              <div className="flex items-center gap-2">
                <span className="text-emerald-700">{currentIdx + 1} / {rundowns.length}</span>
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(true)}
                  title="Mode Fokus (Sembunyikan sidebar progress)"
                  className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${progressPct}%` }} />
            </div>
          </div>

          <div className="space-y-2.5">
            {sections.map(sec => (
              <div key={`${sec.name}-${sec.items[0].r.id}`} className="space-y-0.5">
                <p className="text-[10px] font-extrabold text-emerald-700 uppercase tracking-wider px-1.5 pt-1">{sec.name}</p>
                {sec.items.map(({ r, number }) => {
                  const isCurrent = r.id === current.id;
                  const isPassed = number - 1 < currentIdx;
                  const linkCount = parseMaterialLinks(r.material_url).length;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleSelectWithFlush(r, true)}
                      className={`w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-xl text-xs transition-all cursor-pointer ${
                        isCurrent
                          ? 'bg-emerald-600 text-white font-bold shadow-xs'
                          : isPassed
                            ? 'text-slate-400 hover:bg-slate-50'
                            : 'text-slate-700 hover:bg-slate-50 font-medium'
                      }`}
                    >
                      {isCurrent ? (
                        <Radio className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                      ) : isPassed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <span className="w-4 shrink-0 text-[10px] font-bold text-center text-slate-400">{number}</span>
                      )}
                      <span className="truncate flex-1">{r.agenda_title}</span>
                      {linkCount > 0 && (
                        <span
                          className={`inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                            isCurrent ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-600'
                          }`}
                          title={`${linkCount} link materi`}
                        >
                          <Link2 className="h-2.5 w-2.5" /> {linkCount}
                        </span>
                      )}
                      <span className={`text-[10px] shrink-0 ${isCurrent ? 'text-emerald-100' : 'text-slate-400'}`}>
                        {r.duration_minutes}m
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </aside>
      )}

      {/* ── KANAN: Layar Utama / Main Stage ──────────────────────────────── */}
      <div className="flex-1 min-w-0 space-y-4">
        {/* Stage Header + Live Timer */}
        <div className={`rounded-2xl border p-6 shadow-md transition-colors ${
          isOver
            ? 'bg-rose-700 text-white border-rose-800'
            : isWarning
              ? 'bg-rose-950 text-white border-rose-700'
              : 'bg-slate-900 text-white border-slate-800'
        }`}>
          <div className="flex items-center justify-between gap-6">
            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                {sidebarCollapsed && (
                  <button
                    type="button"
                    onClick={() => setSidebarCollapsed(false)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 cursor-pointer"
                    title="Tampilkan sidebar Progress Acara"
                  >
                    <PanelLeftOpen className="h-3 w-3" /> Progress
                  </button>
                )}
                <span className="text-[11px] font-extrabold uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                  {current.section_name}
                </span>
                <span className="text-xs font-bold text-slate-300 flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-emerald-400" /> {current.time_range || '—'} WIB
                </span>
                <span className="text-xs font-bold text-slate-400">
                  Agenda #{currentIdx + 1} dari {rundowns.length}
                </span>
              </div>

              <h2 className="text-2xl xl:text-3xl font-black tracking-tight leading-tight text-white">
                {current.agenda_title}
              </h2>

              <p className="text-sm text-slate-300 font-semibold flex items-center gap-1.5">
                <User className="h-4 w-4 text-emerald-400" />
                Penanggung Jawab: <span className="text-white font-bold">{current.pic || '-'}</span>
                <span className="text-slate-500">·</span>
                <span>Durasi {current.duration_minutes} menit</span>
              </p>
            </div>

            {/* Timer Box */}
            <div className="shrink-0 bg-black/25 border border-white/10 rounded-2xl p-4 flex flex-col items-end gap-2.5 min-w-[270px]">
              <div className="w-full flex items-center justify-between gap-3">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
                  {isOver ? 'Waktu Habis (Overtime)' : isTimerForCurrent ? (timer.state.running ? 'Timer Berjalan' : 'Timer Dijeda') : 'Siap Dimulai'}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={timer.toggleMute}
                    className={`p-1 rounded-lg border border-white/15 hover:bg-white/10 cursor-pointer ${timer.muted ? 'text-rose-300' : 'text-emerald-300'}`}
                    title={timer.muted ? 'Nyalakan suara alert' : 'Bisukan suara alert'}
                  >
                    {timer.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => isTimerForCurrent ? timer.adjust(-60) : handleSelectWithFlush(current, true)}
                    className="p-1 rounded-lg border border-white/15 hover:bg-white/10 cursor-pointer"
                    title="Kurangi 1 menit"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => isTimerForCurrent ? timer.adjust(60) : handleSelectWithFlush(current, true)}
                    className="p-1 rounded-lg border border-white/15 hover:bg-white/10 cursor-pointer"
                    title="Tambah 1 menit"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className={`font-mono font-black text-5xl tabular-nums tracking-tight leading-none ${isWarning || isOver ? 'animate-pulse text-rose-200' : 'text-white'}`}>
                {formatClock(displayMs)}
              </div>

              <div className="w-full flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => isTimerForCurrent ? timer.toggle() : handleSelectWithFlush(current, true)}
                  className="flex-1 flex items-center justify-center gap-1.5 text-xs font-bold py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition-colors cursor-pointer"
                >
                  {isTimerForCurrent && timer.state.running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {isTimerForCurrent ? (timer.state.running ? 'Pause' : 'Lanjut') : 'Mulai'}
                </button>
                <button
                  type="button"
                  onClick={() => isTimerForCurrent ? timer.reset() : handleSelectWithFlush(current, true)}
                  className="p-2 rounded-xl border border-white/20 hover:bg-white/10 cursor-pointer"
                  title="Reset timer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={pip.togglePip}
                  className={`flex items-center gap-1 text-xs font-bold py-2 px-3 rounded-xl border transition-colors cursor-pointer ${
                    pip.isPopped ? 'bg-white text-slate-900 border-white' : 'border-white/20 hover:bg-white/10 text-white'
                  }`}
                  title="Float timer selalu di atas aplikasi lain"
                >
                  <PictureInPicture2 className="h-3.5 w-3.5" />
                  {pip.isPopped ? 'Tutup Float' : 'Float'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Material / Slide Area (Multi-Link) */}
        <MaterialLinksManager
          materialUrl={current.material_url}
          sessionTitle={current.agenda_title}
          variant="stage"
          onSaveMaterialUrl={serialized => onUpdateRundown(current.id, { material_url: serialized })}
        />

        {/* Catatan Sesi Live */}
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <StickyNote className="h-3.5 w-3.5 text-emerald-600" /> Catatan Sesi Ini
            </label>
            <span className="text-[11px] font-semibold text-slate-400">
              {notesState === 'saving' && 'Menyimpan...'}
              {notesState === 'saved' && '✓ Tersimpan otomatis'}
              {notesState === 'error' && <span className="text-rose-600">Gagal menyimpan</span>}
            </span>
          </div>
          <textarea
            rows={3}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            onBlur={() => flushNotesFor(current.id).catch(() => {})}
            placeholder="Catat poin penting, keputusan, atau tindak lanjut selama sesi berlangsung..."
            className="w-full bg-slate-50/60 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-emerald-500 resize-y font-medium"
          />
        </div>

        {/* Navigasi Sebelumnya / Selanjutnya */}
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 flex items-center justify-between gap-4">
          <button
            type="button"
            disabled={!prevItem}
            onClick={() => prevItem && handleSelectWithFlush(prevItem, true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
            <div className="text-left">
              <span className="block text-[10px] text-slate-400 uppercase">Sebelumnya</span>
              <span className="block truncate max-w-[180px]">{prevItem ? prevItem.agenda_title : 'Awal Acara'}</span>
            </div>
          </button>

          {nextItem ? (
            <button
              type="button"
              onClick={() => handleSelectWithFlush(nextItem, true)}
              className="flex items-center gap-3 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md transition-all active:scale-95 cursor-pointer"
            >
              <div className="text-right">
                <span className="block text-[10px] text-emerald-100 uppercase">Berikutnya · {nextItem.duration_minutes} menit</span>
                <span className="block truncate max-w-[280px]">{nextItem.agenda_title} ({nextItem.pic || '-'})</span>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0" />
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <div className="px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                ✓ Sesi Terakhir Acara
              </div>
              {onFinishMeeting && (
                <button
                  type="button"
                  onClick={() => {
                    flushNotesFor(current.id).catch(() => {});
                    onFinishMeeting();
                  }}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  <FileCheck2 className="h-3.5 w-3.5" /> Selesaikan &amp; Buka Notulensi
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default LiveStageView;
