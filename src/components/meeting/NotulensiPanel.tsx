import React, { useEffect, useRef, useState } from 'react';
import { FileText, Upload, Link2, Download, ExternalLink, Loader2, CheckCircle2, Trash2 } from 'lucide-react';
import { saveAs } from 'file-saver';
import type { MonthlyMeeting, MeetingRundown } from '../../types/meeting';
import { getDisplayLinkLabel, parseMaterialLinks } from '../../lib/meetingLinks';

interface NotulensiPanelProps {
  meeting: MonthlyMeeting;
  rundowns: MeetingRundown[];
  canUpload: boolean;
  onUpdateMeeting: (patch: Partial<MonthlyMeeting>) => Promise<void>;
  onUploadFile: (file: File) => Promise<string>;
}

const formatTanggal = (iso: string) => {
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return iso;
  }
};

export const buildNotulensiExport = (meeting: MonthlyMeeting, rundowns: MeetingRundown[], format: 'md' | 'txt') => {
  const md = format === 'md';
  const lines: string[] = [];
  const h1 = (t: string) => (md ? `# ${t}` : `${t.toUpperCase()}\n${'='.repeat(t.length)}`);
  const h2 = (t: string) => (md ? `## ${t}` : `\n${t}\n${'-'.repeat(t.length)}`);
  const h3 = (t: string) => (md ? `### ${t}` : `\n${t}`);

  lines.push(h1(meeting.title));
  lines.push('');
  lines.push(`${md ? '- **Tanggal:**' : 'Tanggal :'} ${formatTanggal(meeting.meeting_date)}`);
  lines.push(`${md ? '- **Tempat:**' : 'Tempat  :'} ${meeting.location || '-'}`);
  if (meeting.summary_agenda) lines.push(`${md ? '- **Agenda:**' : 'Agenda  :'} ${meeting.summary_agenda.replace(/\n/g, ' ')}`);
  if (meeting.notulensi_file_url) lines.push(`${md ? '- **File Notulensi:**' : 'File    :'} ${meeting.notulensi_file_url}`);
  lines.push('');

  lines.push(h2('Notulensi Utama'));
  lines.push('');
  lines.push(meeting.notulensi_content?.trim() || '(Belum ada notulensi utama)');
  lines.push('');

  lines.push(h2('Catatan per Sesi'));
  let currentSection = '';
  rundowns.forEach((r, idx) => {
    if (r.section_name !== currentSection) {
      currentSection = r.section_name;
      lines.push('');
      lines.push(h3(currentSection));
    }
    const head = `${idx + 1}. [${r.time_range || '-'}] ${r.agenda_title} — PIC: ${r.pic || '-'} (${r.duration_minutes} menit)`;
    lines.push(md ? `- **${head}**` : head);
    const links = parseMaterialLinks(r.material_url);
    if (links.length === 1 && !links[0].label) {
      lines.push(`${md ? '  - Materi:' : '   Materi :'} ${links[0].url}`);
    } else if (links.length > 0) {
      lines.push(md ? '  - Materi:' : '   Materi :');
      links.forEach((lnk, lIdx) => {
        const lbl = getDisplayLinkLabel(lnk, lIdx);
        lines.push(md ? `    - [${lbl}](${lnk.url})` : `     - ${lbl}: ${lnk.url}`);
      });
    }
    const note = r.session_notes?.trim();
    if (note) {
      note.split('\n').forEach(l => lines.push(`${md ? '  > ' : '   '}${l}`));
    } else {
      lines.push(md ? '  - _(tidak ada catatan)_' : '   (tidak ada catatan)');
    }
  });
  lines.push('');
  lines.push(md ? `---\n_Diekspor dari RiksaSync · ${new Date().toLocaleString('id-ID')}_` : `\nDiekspor dari RiksaSync · ${new Date().toLocaleString('id-ID')}`);
  return lines.join('\n');
};

const NotulensiPanel: React.FC<NotulensiPanelProps> = ({ meeting, rundowns, canUpload, onUpdateMeeting, onUploadFile }) => {
  const [content, setContent] = useState(meeting.notulensi_content || '');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [linkInput, setLinkInput] = useState(meeting.notulensi_file_url || '');
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const contentRef = useRef(content);
  const lastSaved = useRef(meeting.notulensi_content || '');
  const timer = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  contentRef.current = content;

  useEffect(() => {
    setContent(meeting.notulensi_content || '');
    contentRef.current = meeting.notulensi_content || '';
    lastSaved.current = meeting.notulensi_content || '';
    setLinkInput(meeting.notulensi_file_url || '');
    setMessage(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meeting.id]);

  const flushContent = async () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    if (contentRef.current === lastSaved.current) return;
    setSaveState('saving');
    try {
      await onUpdateMeeting({ notulensi_content: contentRef.current });
      lastSaved.current = contentRef.current;
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  useEffect(() => {
    if (content === lastSaved.current) return;
    if (timer.current) window.clearTimeout(timer.current);
    setSaveState('saving');
    timer.current = window.setTimeout(() => {
      flushContent().catch(() => {});
    }, 1200);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, onUpdateMeeting]);

  useEffect(() => {
    return () => {
      if (contentRef.current !== lastSaved.current) {
        onUpdateMeeting({ notulensi_content: contentRef.current }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meeting.id]);

  const saveLink = async () => {
    const value = linkInput.trim() || null;
    try {
      await onUpdateMeeting({ notulensi_file_url: value });
      setMessage(value ? 'Link file notulensi tersimpan.' : 'Link file notulensi dihapus.');
    } catch (err) {
      setMessage(`Gagal menyimpan link: ${(err as Error).message}`);
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setMessage('Ukuran file maksimal 20 MB.');
      return;
    }
    setUploading(true);
    setMessage(null);
    try {
      const url = await onUploadFile(file);
      await onUpdateMeeting({ notulensi_file_url: url });
      setLinkInput(url);
      setMessage(`File "${file.name}" berhasil diunggah & tersimpan di arsip bulan ini.`);
    } catch (err) {
      setMessage(`Gagal upload: ${(err as Error).message}`);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const exportAs = (format: 'md' | 'txt') => {
    const text = buildNotulensiExport({ ...meeting, notulensi_content: content }, rundowns, format);
    const blob = new Blob([text], { type: format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8' });
    const safeTitle = meeting.title.replace(/[^a-zA-Z0-9 _-]+/g, '').trim().replace(/\s+/g, '_');
    saveAs(blob, `Notulensi_${safeTitle}.${format}`);
  };

  const notesCount = rundowns.filter(r => r.session_notes?.trim()).length;

  return (
    <div className="grid grid-cols-3 gap-5">
      {/* Editor Notulensi */}
      <div className="col-span-2 bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
            <FileText className="h-4 w-4 text-emerald-600" /> Notulensi Meeting
          </h3>
          <span className="text-[11px] font-semibold text-slate-400">
            {saveState === 'saving' && 'Menyimpan...'}
            {saveState === 'saved' && '✓ Tersimpan otomatis'}
            {saveState === 'error' && <span className="text-rose-600">Gagal menyimpan</span>}
          </span>
        </div>
        <textarea
          value={content}
          onChange={e => setContent(e.target.value)}
          onBlur={() => flushContent().catch(() => {})}
          rows={22}
          placeholder={'Tulis ringkasan hasil meeting (mendukung Markdown)...\n\n## Keputusan\n- ...\n\n## Tindak Lanjut\n- [ ] PIC — tugas — deadline'}
          className="w-full bg-slate-50/60 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-800 font-mono leading-relaxed focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 resize-y"
        />
      </div>

      {/* Sidebar: Upload & Export */}
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3">
          <h4 className="text-xs font-extrabold text-slate-700 uppercase tracking-wider">File Notulensi Final</h4>

          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.doc,.docx,.odt,.txt,.md"
            className="hidden"
            onChange={e => handleFile(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={!canUpload || uploading}
            onClick={() => fileRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 text-xs font-bold px-3 py-2.5 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {uploading ? 'Mengunggah...' : 'Upload File (PDF/DOC)'}
          </button>
          {!canUpload && (
            <p className="text-[10px] text-amber-700 font-semibold">Upload aktif setelah migrasi Supabase dijalankan. Sementara gunakan tempel link.</p>
          )}

          <div className="space-y-1.5">
            <label className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Link2 className="h-3 w-3" /> Atau tempel link PDF/Doc
            </label>
            <div className="flex gap-1.5">
              <input
                type="url"
                value={linkInput}
                onChange={e => setLinkInput(e.target.value)}
                placeholder="https://drive.google.com/..."
                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
              />
              <button type="button" onClick={saveLink} className="shrink-0 px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer">
                Simpan
              </button>
            </div>
          </div>

          {meeting.notulensi_file_url && (
            <div className="flex items-center gap-1.5">
              <a
                href={meeting.notulensi_file_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 flex items-center justify-center gap-1.5 text-[11px] font-bold px-2.5 py-2 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-100 hover:bg-indigo-100"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Buka File Notulensi
              </a>
              <button
                type="button"
                title="Hapus link file"
                onClick={async () => {
                  if (!window.confirm('Hapus link file notulensi dari arsip bulan ini?')) return;
                  setLinkInput('');
                  await onUpdateMeeting({ notulensi_file_url: null });
                }}
                className="p-2 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {message && (
            <p className="text-[11px] font-semibold text-slate-600 flex items-start gap-1">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-px" /> {message}
            </p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3">
          <h4 className="text-xs font-extrabold text-slate-700 uppercase tracking-wider">Export Notulensi</h4>
          <p className="text-[11px] text-slate-500 font-medium">
            Menggabungkan notulensi utama + {notesCount} dari {rundowns.length} catatan sesi.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => exportAs('md')} className="flex items-center justify-center gap-1.5 text-[11px] font-bold px-3 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer">
              <Download className="h-3.5 w-3.5" /> .md
            </button>
            <button type="button" onClick={() => exportAs('txt')} className="flex items-center justify-center gap-1.5 text-[11px] font-bold px-3 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer">
              <Download className="h-3.5 w-3.5" /> .txt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default NotulensiPanel;
