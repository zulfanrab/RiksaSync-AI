import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, User, Play, Link2, ExternalLink, ChevronDown, ChevronUp, Save, Trash2, CheckCircle2, Loader2, StickyNote, Radio } from 'lucide-react';
import type { MeetingRundown } from '../../types/meeting';
import { toEmbedUrl } from '../../lib/drivePreview';

interface RundownCardProps {
  rundown: MeetingRundown;
  number: number;
  editMode: boolean;
  isTimerActive: boolean;
  onStartTimer: (r: MeetingRundown) => void;
  onUpdate: (id: string, patch: Partial<MeetingRundown>) => Promise<void>;
  onDelete: (r: MeetingRundown) => void;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const isBreak = (title: string) => /ishoma|break|istirahat/i.test(title);

const RundownCard: React.FC<RundownCardProps> = ({ rundown, number, editMode, isTimerActive, onStartTimer, onUpdate, onDelete }) => {
  const [notes, setNotes] = useState(rundown.session_notes || '');
  const [notesState, setNotesState] = useState<SaveState>('idle');
  const [materialInput, setMaterialInput] = useState(rundown.material_url || '');
  const [materialState, setMaterialState] = useState<SaveState>('idle');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [draft, setDraft] = useState({
    time_range: rundown.time_range || '',
    agenda_title: rundown.agenda_title,
    pic: rundown.pic || '',
    duration_minutes: String(rundown.duration_minutes),
    section_name: rundown.section_name
  });
  const notesTimer = useRef<number | null>(null);
  const lastSavedNotes = useRef(rundown.session_notes || '');

  // Sinkron saat data berganti (misal pindah bulan)
  useEffect(() => {
    setNotes(rundown.session_notes || '');
    lastSavedNotes.current = rundown.session_notes || '';
    setMaterialInput(rundown.material_url || '');
    setDraft({
      time_range: rundown.time_range || '',
      agenda_title: rundown.agenda_title,
      pic: rundown.pic || '',
      duration_minutes: String(rundown.duration_minutes),
      section_name: rundown.section_name
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rundown.id]);

  // Auto-save catatan sesi (debounce 1 detik)
  useEffect(() => {
    if (notes === lastSavedNotes.current) return;
    if (notesTimer.current) window.clearTimeout(notesTimer.current);
    setNotesState('saving');
    notesTimer.current = window.setTimeout(async () => {
      try {
        await onUpdate(rundown.id, { session_notes: notes });
        lastSavedNotes.current = notes;
        setNotesState('saved');
      } catch {
        setNotesState('error');
      }
    }, 1000);
    return () => {
      if (notesTimer.current) window.clearTimeout(notesTimer.current);
    };
  }, [notes, rundown.id, onUpdate]);

  const embed = useMemo(() => toEmbedUrl(rundown.material_url), [rundown.material_url]);

  const saveMaterial = async () => {
    const value = materialInput.trim() || null;
    if (value === (rundown.material_url || null)) return;
    setMaterialState('saving');
    try {
      await onUpdate(rundown.id, { material_url: value });
      setMaterialState('saved');
      if (value && toEmbedUrl(value).embedUrl) setPreviewOpen(true);
    } catch {
      setMaterialState('error');
    }
  };

  const saveDraft = async () => {
    const duration = Math.max(0, parseInt(draft.duration_minutes, 10) || 0);
    if (!draft.agenda_title.trim()) return;
    await onUpdate(rundown.id, {
      time_range: draft.time_range.trim() || null,
      agenda_title: draft.agenda_title.trim(),
      pic: draft.pic.trim() || null,
      duration_minutes: duration,
      section_name: draft.section_name.trim() || 'Umum'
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
            <input className={`${inputCls} col-span-2`} value={draft.time_range} placeholder="10.00–10.10"
              onChange={e => setDraft(d => ({ ...d, time_range: e.target.value }))} onBlur={saveDraft} />
            <input className={`${inputCls} col-span-5`} value={draft.agenda_title} placeholder="Judul agenda"
              onChange={e => setDraft(d => ({ ...d, agenda_title: e.target.value }))} onBlur={saveDraft} />
            <input className={`${inputCls} col-span-3`} value={draft.pic} placeholder="PIC"
              onChange={e => setDraft(d => ({ ...d, pic: e.target.value }))} onBlur={saveDraft} />
            <input className={`${inputCls} col-span-2`} type="number" min={0} value={draft.duration_minutes} placeholder="Menit"
              onChange={e => setDraft(d => ({ ...d, duration_minutes: e.target.value }))} onBlur={saveDraft} />
            <input className={`${inputCls} col-span-10`} value={draft.section_name} placeholder="Nama sesi (mis. SESI 1 · Pemaparan Divisi)"
              onChange={e => setDraft(d => ({ ...d, section_name: e.target.value }))} onBlur={saveDraft} />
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

      {/* Body: Materi & Catatan */}
      {!editMode && (
        <div className="px-4 pb-4 space-y-3">
          {/* Link Materi */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Link2 className="h-3 w-3" /> Link Materi (Google Drive / Slides / PDF)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="url"
                value={materialInput}
                onChange={e => { setMaterialInput(e.target.value); setMaterialState('idle'); }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveMaterial(); } }}
                onBlur={saveMaterial}
                placeholder="Tempel link Google Slides / Drive / PDF..."
                className={inputCls}
              />
              <button
                type="button"
                onClick={saveMaterial}
                className="shrink-0 flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {materialState === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : materialState === 'saved' ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <Save className="h-3.5 w-3.5" />}
                Simpan
              </button>
            </div>
            {materialState === 'error' && <p className="text-[10px] text-rose-600 font-semibold">Gagal menyimpan link materi.</p>}

            {rundown.material_url && (
              <div className="flex items-center gap-2 flex-wrap">
                {embed.embedUrl ? (
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(o => !o)}
                    className="flex items-center gap-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-lg hover:bg-indigo-100 cursor-pointer"
                  >
                    {previewOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    {previewOpen ? 'Sembunyikan Preview' : 'Tampilkan Preview'}
                  </button>
                ) : (
                  <span className="text-[10px] text-slate-400 font-medium">
                    {embed.kind === 'canva'
                      ? 'Shortlink Canva dibuka di tab baru.'
                      : 'Preview tidak tersedia untuk link ini.'}
                  </span>
                )}
                <a
                  href={rundown.material_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-[11px] font-bold text-slate-600 border border-slate-200 px-2.5 py-1 rounded-lg hover:bg-slate-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Buka di Tab Baru
                </a>
              </div>
            )}

            {previewOpen && embed.embedUrl && (
              <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                <iframe
                  src={embed.embedUrl}
                  title={`Materi ${rundown.agenda_title}`}
                  className="absolute inset-0 w-full h-full"
                  allow="autoplay; fullscreen"
                  allowFullScreen
                />
              </div>
            )}
          </div>

          {/* Catatan Sesi */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <StickyNote className="h-3 w-3" /> Catatan Sesi
              </label>
              <span className="text-[10px] font-semibold text-slate-400">
                {notesState === 'saving' && 'Menyimpan...'}
                {notesState === 'saved' && '✓ Tersimpan otomatis'}
                {notesState === 'error' && <span className="text-rose-600">Gagal menyimpan</span>}
              </span>
            </div>
            <textarea
              rows={2}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Poin penting, keputusan, atau tindak lanjut dari sesi ini..."
              className={`${inputCls} resize-y`}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default RundownCard;
