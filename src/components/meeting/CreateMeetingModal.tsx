import React, { useMemo, useState } from 'react';
import { X, Plus, Copy, Loader2, Pencil, Check } from 'lucide-react';
import type { MonthlyMeeting, NewMeetingInput } from '../../types/meeting';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';

interface CreateMeetingModalProps {
  meetings: MonthlyMeeting[];
  editingMeeting?: MonthlyMeeting | null;
  onClose: () => void;
  onCreate: (input: NewMeetingInput, duplicateFromId: string | null) => Promise<void>;
  onEdit?: (id: string, input: NewMeetingInput) => Promise<void>;
}

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

const nextMonthDate = (latest?: string) => {
  const base = latest ? new Date(`${latest}T00:00:00`) : new Date();
  const targetMonth = base.getMonth() + (latest ? 1 : 0);
  const lastDay = new Date(base.getFullYear(), targetMonth + 1, 0).getDate();
  const d = new Date(base.getFullYear(), targetMonth, Math.min(base.getDate(), lastDay));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const titleFor = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? 'Monthly Meeting' : `Monthly Meeting ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
};

const CreateMeetingModal: React.FC<CreateMeetingModalProps> = ({
  meetings,
  editingMeeting = null,
  onClose,
  onCreate,
  onEdit,
}) => {
  const isEdit = Boolean(editingMeeting);
  const latest = meetings[0];
  const initialDate = useMemo(
    () => (editingMeeting ? editingMeeting.meeting_date : nextMonthDate(latest?.meeting_date)),
    [editingMeeting, latest?.meeting_date]
  );

  const [date, setDate] = useState(initialDate);
  const [title, setTitle] = useState(editingMeeting ? editingMeeting.title : titleFor(initialDate));
  const [titleTouched, setTitleTouched] = useState(isEdit);
  const [location, setLocation] = useState(
    editingMeeting ? (editingMeeting.location || '') : (latest?.location || 'Kantor PT Aksara Riksa Perdana')
  );
  const [agenda, setAgenda] = useState(editingMeeting?.summary_agenda || '');
  const [duplicateFrom, setDuplicateFrom] = useState<string>(latest?.id || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !date) return;
    setSaving(true);
    setError(null);
    const payload: NewMeetingInput = {
      title: title.trim(),
      meeting_date: date,
      location: location.trim() || null,
      summary_agenda: agenda.trim() || null,
    };
    try {
      if (isEdit && editingMeeting && onEdit) {
        await onEdit(editingMeeting.id, payload);
      } else {
        await onCreate(payload, duplicateFrom || null);
      }
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  const modalBackdrop = useBackdropDismiss(() => {
    if (!saving) onClose();
  }, !saving);

  const inputCls =
    'w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-medium';

  return (
    <div className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4" {...modalBackdrop}>
      <form
        onSubmit={submit}
        onClick={e => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden"
      >
        <div className="p-5 border-b border-slate-100 bg-slate-50/80 flex items-center justify-between">
          <h3 className="font-extrabold text-slate-800 flex items-center gap-2">
            {isEdit ? <Pencil className="h-4 w-4 text-emerald-600" /> : <Plus className="h-4 w-4 text-emerald-600" />}
            {isEdit ? 'Edit Detail Monthly Meeting' : 'Buat Monthly Meeting Baru'}
          </h3>
          <button type="button" onClick={onClose} disabled={saving} className="p-1.5 rounded-lg hover:bg-slate-200/60 cursor-pointer">
            <X className="h-4 w-4 text-slate-500" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Tanggal</label>
              <input
                type="date"
                required
                value={date}
                onChange={e => {
                  setDate(e.target.value);
                  if (!titleTouched) setTitle(titleFor(e.target.value));
                }}
                className={inputCls}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Lokasi</label>
              <input value={location} onChange={e => setLocation(e.target.value)} className={inputCls} />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Judul</label>
            <input
              required
              value={title}
              onChange={e => { setTitle(e.target.value); setTitleTouched(true); }}
              className={inputCls}
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Ringkasan Agenda</label>
            <textarea rows={3} value={agenda} onChange={e => setAgenda(e.target.value)} placeholder="Evaluasi bulanan, ..." className={`${inputCls} resize-y`} />
          </div>

          {!isEdit && (
            <div className="space-y-1 bg-emerald-50/50 border border-emerald-100 rounded-xl p-3">
              <label className="text-[11px] font-extrabold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                <Copy className="h-3.5 w-3.5" /> Duplikasi Struktur Rundown
              </label>
              <select value={duplicateFrom} onChange={e => setDuplicateFrom(e.target.value)} className={inputCls}>
                <option value="">— Mulai dari kosong —</option>
                {meetings.map(m => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
              <p className="text-[10px] text-emerald-800/80 font-medium">
                Menyalin sesi, waktu, agenda, PIC &amp; durasi. Link materi dan catatan sesi tidak ikut disalin.
              </p>
            </div>
          )}

          {error && <p className="text-xs text-rose-600 font-semibold">Gagal menyimpan meeting: {error}</p>}
        </div>

        <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 text-xs font-bold rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer">
            Batal
          </button>
          <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-bold rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60 flex items-center gap-1.5 cursor-pointer">
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : isEdit ? <Check className="h-3.5 w-3.5" /> : null}
            {isEdit ? 'Simpan Perubahan' : 'Buat Meeting'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default CreateMeetingModal;
