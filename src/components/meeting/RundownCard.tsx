import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, User, Play, Trash2, StickyNote, Radio, ArrowUp, ArrowDown, ChevronUp } from 'lucide-react';
import type { MeetingRundown } from '../../types/meeting';
import MaterialLinksManager from './MaterialLinksManager';

interface RundownCardProps {
  rundown: MeetingRundown;
  number: number;
  isFirst: boolean;
  isLast: boolean;
  editMode: boolean;
  isTimerActive: boolean;
  onStartTimer: (r: MeetingRundown) => void;
  onUpdate: (id: string, patch: Partial<MeetingRundown>) => Promise<void>;
  onDelete: (r: MeetingRundown) => void;
  onMove: (id: string, direction: 'up' | 'down') => Promise<void>;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const isBreak = (title: string) => /ishoma|break|istirahat/i.test(title);

const RundownCard: React.FC<RundownCardProps> = ({
  rundown,
  number,
  isFirst,
  isLast,
  editMode,
  isTimerActive,
  onStartTimer,
  onUpdate,
  onDelete,
  onMove,
}) => {
  const [notes, setNotes] = useState(rundown.session_notes || '');
  const [notesState, setNotesState] = useState<SaveState>('idle');
  const [notesOpen, setNotesOpen] = useState(() => Boolean((rundown.session_notes || '').trim()));
  const [draft, setDraft] = useState({
    time_range: rundown.time_range || '',
    agenda_title: rundown.agenda_title,
    pic: rundown.pic || '',
    duration_minutes: String(rundown.duration_minutes),
    section_name: rundown.section_name,
  });

  const notesTimer = useRef<number | null>(null);
  const notesRef = useRef(notes);
  const lastSavedNotes = useRef(rundown.session_notes || '');
  notesRef.current = notes;

  const flushNotes = useCallback(async () => {
    if (notesTimer.current) {
      window.clearTimeout(notesTimer.current);
      notesTimer.current = null;
    }
    const currentText = notesRef.current;
    if (currentText === lastSavedNotes.current) return;
    setNotesState('saving');
    try {
      await onUpdate(rundown.id, { session_notes: currentText });
      lastSavedNotes.current = currentText;
      setNotesState('saved');
    } catch {
      setNotesState('error');
    }
  }, [rundown.id, onUpdate]);

  // Sinkron saat data berganti (misal pindah bulan)
  useEffect(() => {
    setNotes(rundown.session_notes || '');
    setNotesOpen(Boolean((rundown.session_notes || '').trim()));
    notesRef.current = rundown.session_notes || '';
    lastSavedNotes.current = rundown.session_notes || '';
    setNotesState('idle');
    setDraft({
      time_range: rundown.time_range || '',
      agenda_title: rundown.agenda_title,
      pic: rundown.pic || '',
      duration_minutes: String(rundown.duration_minutes),
      section_name: rundown.section_name,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rundown.id]);

  // Auto-save catatan sesi (debounce 1 detik) + flush saat unmount agar tidak hilang
  useEffect(() => {
    if (notes === lastSavedNotes.current) return;
    if (notesTimer.current) window.clearTimeout(notesTimer.current);
    setNotesState('saving');
    notesTimer.current = window.setTimeout(() => {
      flushNotes().catch(() => {});
    }, 1000);
    return () => {
      if (notesTimer.current) window.clearTimeout(notesTimer.current);
    };
  }, [notes, flushNotes]);

  useEffect(() => {
    return () => {
      if (notesRef.current !== lastSavedNotes.current) {
        onUpdate(rundown.id, { session_notes: notesRef.current }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rundown.id]);

  const saveDraft = async () => {
    const duration = Math.max(0, parseInt(draft.duration_minutes, 10) || 0);
    if (!draft.agenda_title.trim()) return;
    await onUpdate(rundown.id, {
      time_range: draft.time_range.trim() || null,
      agenda_title: draft.agenda_title.trim(),
      pic: draft.pic.trim() || null,
      duration_minutes: duration,
      section_name: draft.section_name.trim() || 'Umum',
    });
  };

  const breakItem = isBreak(rundown.agenda_title);
  const inputCls =
    'w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-medium';

  return (
    <div
      id={`rundown-${rundown.id}`}
      className={`scroll-mt-28 rounded-2xl border bg-white shadow-sm transition-all ${
        isTimerActive ? 'border-emerald-500 ring-2 ring-emerald-500/20' : breakItem ? 'border-amber-200 bg-amber-50/30' : 'border-slate-200'
      }`}
    >
      {/* Header */}
      <div className="p-4 flex items-start gap-3">
        <div
          className={`h-9 w-9 shrink-0 rounded-xl flex items-center justify-center text-xs font-black border ${
            isTimerActive ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 text-slate-600 border-slate-200'
          }`}
        >
          {number}
        </div>

        {editMode ? (
          <div className="flex-1 grid grid-cols-12 gap-2">
            <input
              className={`${inputCls} col-span-2`}
              value={draft.time_range}
              placeholder="10.00–10.10"
              onChange={e => setDraft(d => ({ ...d, time_range: e.target.value }))}
              onBlur={saveDraft}
            />
            <input
              className={`${inputCls} col-span-5`}
              value={draft.agenda_title}
              placeholder="Judul agenda"
              onChange={e => setDraft(d => ({ ...d, agenda_title: e.target.value }))}
              onBlur={saveDraft}
            />
            <input
              className={`${inputCls} col-span-3`}
              value={draft.pic}
              placeholder="PIC"
              onChange={e => setDraft(d => ({ ...d, pic: e.target.value }))}
              onBlur={saveDraft}
            />
            <input
              className={`${inputCls} col-span-2`}
              type="number"
              min={0}
              value={draft.duration_minutes}
              placeholder="Menit"
              onChange={e => setDraft(d => ({ ...d, duration_minutes: e.target.value }))}
              onBlur={saveDraft}
            />
            <input
              className={`${inputCls} col-span-8`}
              value={draft.section_name}
              placeholder="Nama sesi (mis. SESI 1 · Pemaparan Divisi)"
              onChange={e => setDraft(d => ({ ...d, section_name: e.target.value }))}
              onBlur={saveDraft}
            />
            <div className="col-span-2 flex items-center gap-1">
              <button
                type="button"
                disabled={isFirst}
                onClick={() => onMove(rundown.id, 'up').catch(() => {})}
                title="Naikkan urutan"
                className="flex-1 h-full flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={isLast}
                onClick={() => onMove(rundown.id, 'down').catch(() => {})}
                title="Turunkan urutan"
                className="flex-1 h-full flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => onDelete(rundown)}
              className="col-span-2 flex items-center justify-center gap-1 text-[11px] font-bold text-rose-600 border border-rose-200 rounded-lg hover:bg-rose-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> Hapus
            </button>
          </div>
        ) : (
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                <Clock className="h-3 w-3" /> {rundown.time_range || '—'}
              </span>
              <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-full">
                {rundown.duration_minutes} menit
              </span>
              {isTimerActive && (
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-white bg-emerald-600 px-2 py-0.5 rounded-full animate-pulse">
                  <Radio className="h-3 w-3" /> SEDANG BERLANGSUNG
                </span>
              )}
            </div>
            <h4 className="mt-1 text-sm font-extrabold text-slate-800 leading-snug">{rundown.agenda_title}</h4>
            <p className="text-xs text-slate-500 font-medium flex items-center gap-1 mt-0.5">
              <User className="h-3 w-3" /> {rundown.pic || '-'}
            </p>
          </div>
        )}

        {!editMode && (
          <button
            type="button"
            onClick={() => onStartTimer(rundown)}
            disabled={rundown.duration_minutes <= 0}
            className={`shrink-0 flex items-center gap-1.5 text-[11px] font-bold px-3 py-2 rounded-xl border transition-all cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed ${
              isTimerActive
                ? 'bg-white text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                : 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
            }`}
          >
            <Play className="h-3.5 w-3.5" />
            {isTimerActive ? 'Ulangi Timer' : 'Mulai Timer'}
          </button>
        )}
      </div>

      {/* Body: Compact Materi Chips & Collapsible Catatan Sesi (tanpa 23 textarea kosong terbuka) */}
      {!editMode && (
        <div className="px-4 pb-3.5 pt-0.5 space-y-2.5 border-t border-slate-100/80">
          <div className="flex items-center justify-between gap-2 flex-wrap pt-2">
            <MaterialLinksManager
              materialUrl={rundown.material_url}
              sessionTitle={rundown.agenda_title}
              variant="card"
              onSaveMaterialUrl={serialized => onUpdate(rundown.id, { material_url: serialized })}
            />

            {!notesOpen && !isTimerActive && !notes.trim() && (
              <button
                type="button"
                onClick={() => setNotesOpen(true)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg cursor-pointer shrink-0"
              >
                <StickyNote className="h-3 w-3 text-slate-400" />
                <span>+ Catatan Sesi</span>
              </button>
            )}
          </div>

          {(notesOpen || isTimerActive || Boolean(notes.trim())) && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <StickyNote className="h-3 w-3" /> Catatan Sesi
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold text-slate-400">
                    {notesState === 'saving' && 'Menyimpan...'}
                    {notesState === 'saved' && '✓ Tersimpan otomatis'}
                    {notesState === 'error' && <span className="text-rose-600">Gagal menyimpan</span>}
                  </span>
                  {!notes.trim() && !isTimerActive && (
                    <button
                      type="button"
                      onClick={() => setNotesOpen(false)}
                      className="text-[10px] font-bold text-slate-400 hover:text-slate-700 inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <ChevronUp className="h-3 w-3" /> Tutup
                    </button>
                  )}
                </div>
              </div>
              <textarea
                rows={2}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                onBlur={() => flushNotes().catch(() => {})}
                placeholder="Poin penting, keputusan, atau tindak lanjut dari sesi ini..."
                className={`${inputCls} resize-y`}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RundownCard;
