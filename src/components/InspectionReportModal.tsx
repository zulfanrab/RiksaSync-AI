import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  ClipboardCheck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Plus,
  Trash2,
  Copy,
  Check,
  Save,
  Loader2,
  Wrench,
  UserCheck,
} from 'lucide-react';
import type {
  AjayConditionStatus,
  ExecutionOutcome,
  InspectionReport,
  InspectionUnitCheck,
  Manpower,
  Schedule,
  Unit,
  UnitCheckStatus,
} from '../types';
import {
  buildInitialChecklist,
  formatSingleReportWhatsapp,
} from '../lib/inspectionReport';

interface InspectionReportModalProps {
  isOpen: boolean;
  schedule: Schedule | null;
  units: Unit[];
  manpowerList: Manpower[];
  activeUser?: string | null;
  onClose: () => void;
  onSave: (
    scheduleId: string,
    report: InspectionReport,
    markScheduleCompleted: boolean
  ) => Promise<void>;
}

const OUTCOME_OPTIONS: {
  id: ExecutionOutcome;
  label: string;
  activeCls: string;
}[] = [
  {
    id: 'Terlaksana Penuh',
    label: '✅ Terlaksana Penuh',
    activeCls: 'bg-emerald-600 text-white border-emerald-600 shadow-sm',
  },
  {
    id: 'Terlaksana Sebagian',
    label: '🟡 Terlaksana Sebagian',
    activeCls: 'bg-amber-500 text-white border-amber-500 shadow-sm',
  },
  {
    id: 'Tertunda',
    label: '🔴 Tertunda / Reschedule',
    activeCls: 'bg-rose-600 text-white border-rose-600 shadow-sm',
  },
  {
    id: 'Belum Dilaporkan',
    label: '⏳ Belum Dilaporkan',
    activeCls: 'bg-slate-700 text-white border-slate-700 shadow-sm',
  },
];

const AJAY_STATUS_OPTIONS: AjayConditionStatus[] = [
  'Menunggu Dicek',
  'Sedang Dikondisikan',
  'Siap Laporan / BA',
  'Jadwal Ulang',
  'Selesai',
];

const CONSTRAINT_CHIPS = [
  'Unit sedang beroperasi/produksi',
  'Dokumen belum lengkap',
  'Akses / izin lokasi terbatas',
  'Unit rusak / perlu perbaikan',
  'Reschedule oleh klien',
  'Kendala cuaca',
];

export default function InspectionReportModal({
  isOpen,
  schedule,
  units,
  manpowerList,
  activeUser,
  onClose,
  onSave,
}: InspectionReportModalProps) {
  const [executionStatus, setExecutionStatus] =
    useState<ExecutionOutcome>('Belum Dilaporkan');
  const [checklist, setChecklist] = useState<InspectionUnitCheck[]>([]);
  const [constraints, setConstraints] = useState('');
  const [ajayStatus, setAjayStatus] =
    useState<AjayConditionStatus>('Menunggu Dicek');
  const [ajayNotes, setAjayNotes] = useState('');
  const [newUnitName, setNewUnitName] = useState('');
  const [markCompleted, setMarkCompleted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !schedule) return;
    const existing = schedule.inspection_report;
    const initialOutcome = existing?.execution_status || 'Belum Dilaporkan';
    setExecutionStatus(initialOutcome);
    setChecklist(buildInitialChecklist(schedule, units));
    setConstraints(existing?.constraints || '');
    setAjayStatus(existing?.ajay_status || 'Menunggu Dicek');
    setAjayNotes(existing?.ajay_notes || '');
    setNewUnitName('');
    setMarkCompleted(
      schedule.status !== 'Completed' &&
        initialOutcome !== 'Tertunda'
    );
    setErrorMsg(null);
    setIsCopied(false);
  }, [isOpen, schedule, units]);

  const stats = useMemo(() => {
    const total = checklist.length;
    const done = checklist.filter(u => u.status === 'selesai').length;
    const issues = checklist.filter(u => u.status === 'kendala').length;
    return { total, done, issues };
  }, [checklist]);

  if (!isOpen || !schedule) return null;

  const setUnitStatus = (id: string, status: UnitCheckStatus) => {
    setChecklist(prev => {
      const next = prev.map(u => (u.id === id ? { ...u, status } : u));
      // Bantu otomatis tentukan status keterlaksanaan dari progres unit
      if (next.length > 0 && executionStatus !== 'Tertunda') {
        const allDone = next.every(u => u.status === 'selesai');
        const anyDone = next.some(u => u.status === 'selesai');
        if (allDone) {
          setExecutionStatus('Terlaksana Penuh');
          if (schedule.status !== 'Completed') setMarkCompleted(true);
        } else if (anyDone) {
          setExecutionStatus('Terlaksana Sebagian');
          if (schedule.status !== 'Completed') setMarkCompleted(true);
        }
      }
      return next;
    });
  };

  const setUnitNote = (id: string, note: string) => {
    setChecklist(prev => prev.map(u => (u.id === id ? { ...u, note } : u)));
  };

  const handleMarkAllDone = () => {
    setChecklist(prev => prev.map(u => ({ ...u, status: 'selesai' })));
    setExecutionStatus('Terlaksana Penuh');
    if (schedule.status !== 'Completed') setMarkCompleted(true);
  };

  const handleAddUnit = () => {
    const name = newUnitName.trim();
    if (!name) return;
    setChecklist(prev => [
      ...prev,
      { id: `extra-${Date.now()}`, name, status: 'belum', note: '' },
    ]);
    setNewUnitName('');
  };

  const handleRemoveUnit = (id: string) => {
    setChecklist(prev => prev.filter(u => u.id !== id));
  };

  const appendConstraintChip = (chip: string) => {
    setConstraints(prev => {
      const trimmed = prev.trim();
      if (!trimmed) return chip;
      if (trimmed.toLowerCase().includes(chip.toLowerCase())) return prev;
      return `${trimmed}\n${chip}`;
    });
  };

  const resolveFinalOutcome = (): ExecutionOutcome => {
    if (executionStatus !== 'Belum Dilaporkan') return executionStatus;
    if (checklist.length > 0) {
      if (checklist.every(u => u.status === 'selesai')) return 'Terlaksana Penuh';
      if (checklist.some(u => u.status === 'selesai')) return 'Terlaksana Sebagian';
    }
    if (markCompleted && (constraints.trim() || ajayNotes.trim() || ajayStatus !== 'Menunggu Dicek')) {
      return 'Terlaksana Penuh';
    }
    return executionStatus;
  };

  const buildReportPayload = (outcomeOverride?: ExecutionOutcome): InspectionReport => {
    const existing = schedule.inspection_report;
    const nowIso = new Date().toISOString();
    const userLabel = activeUser || 'Tim Lapangan';
    const ajayChanged =
      ajayStatus !== (existing?.ajay_status || 'Menunggu Dicek') ||
      ajayNotes.trim() !== (existing?.ajay_notes || '').trim();

    return {
      execution_status: outcomeOverride || executionStatus,
      units_checklist: checklist,
      constraints: constraints.trim(),
      ajay_status: ajayStatus,
      ajay_notes: ajayNotes.trim(),
      reported_by: userLabel,
      reported_at: nowIso,
      conditioned_by: ajayChanged ? userLabel : existing?.conditioned_by,
      conditioned_at: ajayChanged ? nowIso : existing?.conditioned_at,
    };
  };

  const handleCopyWa = async () => {
    const text = formatSingleReportWhatsapp(
      schedule,
      manpowerList,
      units,
      buildReportPayload(resolveFinalOutcome())
    );
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // fallback below
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        // ignore
      }
    }
    if (ok) {
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const finalOutcome = resolveFinalOutcome();
      const payload = buildReportPayload(finalOutcome);
      const shouldComplete =
        schedule.status !== 'Completed' &&
        markCompleted &&
        finalOutcome !== 'Tertunda';
      await onSave(schedule.id, payload, shouldComplete);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan catatan hasil pemeriksaan.');
    } finally {
      setIsSaving(false);
    }
  };

  const agendaLabel =
    schedule.agenda_type === 'Lainnya'
      ? schedule.manual_agenda || 'Lainnya'
      : schedule.agenda_type || 'Riksa Uji';

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
      onClick={() => !isSaving && onClose()}
    >
      <form
        onSubmit={handleSubmit}
        onClick={e => e.stopPropagation()}
        className="bg-white w-full sm:max-w-2xl max-h-[92vh] sm:rounded-2xl rounded-t-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-100 bg-slate-50/90 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-2 bg-emerald-100 text-emerald-700 rounded-xl border border-emerald-200 shrink-0">
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-slate-800 text-sm sm:text-base leading-tight">
                Catatan Hasil Pemeriksaan
              </h3>
              <p className="text-xs font-bold text-emerald-700 truncate mt-0.5">
                {schedule.client_name}
              </p>
              <p className="text-[11px] text-slate-500 font-medium">
                {agendaLabel} · 📅 {schedule.start_date}
                {schedule.end_date && schedule.end_date !== schedule.start_date
                  ? ` s.d. ${schedule.end_date}`
                  : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
              {errorMsg}
            </div>
          )}

          {/* 1. Status Keterlaksanaan */}
          <div className="space-y-2">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block">
              1. Status Keterlaksanaan Kegiatan
            </label>
            <div className="grid grid-cols-2 gap-2">
              {OUTCOME_OPTIONS.map(opt => {
                const active = executionStatus === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setExecutionStatus(opt.id);
                      if (schedule.status !== 'Completed') {
                        setMarkCompleted(opt.id !== 'Tertunda' && opt.id !== 'Belum Dilaporkan');
                      }
                    }}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-bold text-left transition-all cursor-pointer active:scale-98 ${
                      active
                        ? opt.activeCls
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {schedule.status !== 'Completed' && executionStatus !== 'Tertunda' && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 cursor-pointer w-full">
                <input
                  type="checkbox"
                  checked={markCompleted}
                  onChange={e => setMarkCompleted(e.target.checked)}
                  className="rounded text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                />
                <span>
                  Otomatis tandai jadwal ini menjadi <strong>Completed</strong> saat disimpan (tidak perlu ubah status dua kali)
                </span>
              </label>
            )}
          </div>

          {/* 2. Checklist Progres Unit */}
          <div className="space-y-2.5 bg-slate-50/70 p-3.5 rounded-2xl border border-slate-200">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                  <Wrench className="h-3.5 w-3.5 text-emerald-600" />
                  <span>2. Progres Unit yang Diperiksa</span>
                </label>
                <p className="text-[10px] text-slate-500 font-medium">
                  {stats.total > 0
                    ? `${stats.done}/${stats.total} unit selesai${stats.issues > 0 ? ` · ${stats.issues} kendala` : ''}`
                    : 'Belum ada unit tercatat di jadwal — tambahkan di bawah jika perlu'}
                </p>
              </div>
              {checklist.length > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllDone}
                  className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer active:scale-95"
                >
                  ✓ Tandai Semua Selesai
                </button>
              )}
            </div>

            {checklist.length > 0 && (
              <div className="space-y-2">
                {checklist.map((u, idx) => (
                  <div
                    key={u.id}
                    className={`p-2.5 rounded-xl border bg-white space-y-2 ${
                      u.status === 'selesai'
                        ? 'border-emerald-200'
                        : u.status === 'kendala'
                          ? 'border-amber-300 bg-amber-50/20'
                          : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 leading-snug">
                        {idx + 1}. {u.name}
                      </span>
                      {u.id.startsWith('extra-') && (
                        <button
                          type="button"
                          onClick={() => handleRemoveUnit(u.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                          title="Hapus unit tambahan"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setUnitStatus(u.id, 'selesai')}
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                          u.status === 'selesai'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-emerald-50'
                        }`}
                      >
                        <CheckCircle2 className="h-3 w-3" /> Selesai
                      </button>
                      <button
                        type="button"
                        onClick={() => setUnitStatus(u.id, 'belum')}
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                          u.status === 'belum'
                            ? 'bg-slate-700 text-white border-slate-700'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <Clock className="h-3 w-3" /> Belum
                      </button>
                      <button
                        type="button"
                        onClick={() => setUnitStatus(u.id, 'kendala')}
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                          u.status === 'kendala'
                            ? 'bg-amber-500 text-white border-amber-500'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50'
                        }`}
                      >
                        <AlertTriangle className="h-3 w-3" /> Kendala
                      </button>
                    </div>

                    <input
                      type="text"
                      value={u.note || ''}
                      onChange={e => setUnitNote(u.id, e.target.value)}
                      placeholder="Catatan singkat unit ini (opsional, mis. sedang running / butuh grounding ulang)"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-700 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Add Extra Unit */}
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={newUnitName}
                onChange={e => setNewUnitName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddUnit();
                  }
                }}
                placeholder="Tambah unit tambahan yang ditemukan di lokasi..."
                className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={handleAddUnit}
                disabled={!newUnitName.trim()}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah
              </button>
            </div>
          </div>

          {/* 3. Kendala & Catatan Lapangan */}
          <div className="space-y-2">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block">
              3. Kendala &amp; Catatan Lapangan
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CONSTRAINT_CHIPS.map(chip => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => appendConstraintChip(chip)}
                  className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-slate-100 hover:bg-amber-50 hover:text-amber-800 border border-slate-200 hover:border-amber-300 text-slate-600 cursor-pointer transition-colors"
                >
                  + {chip}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={constraints}
              onChange={e => setConstraints(e.target.value)}
              placeholder="Tuliskan kendala di lokasi, temuan teknis, atau catatan kondisi pekerjaan..."
              className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 resize-y font-medium"
            />
          </div>

          {/* 4. Pengondisian Teknis (Ajay & Tim) */}
          <div className="space-y-2.5 bg-indigo-50/50 border border-indigo-200 rounded-2xl p-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-[11px] font-extrabold text-indigo-800 uppercase tracking-wider flex items-center gap-1.5">
                <UserCheck className="h-3.5 w-3.5 text-indigo-600" />
                <span>4. Pengondisian Teknis (Ajay &amp; Tim)</span>
              </label>
              <span className="text-[10px] font-semibold text-indigo-600">
                Terbuka untuk seluruh tim
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {AJAY_STATUS_OPTIONS.map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setAjayStatus(st)}
                  className={`text-[11px] font-bold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer ${
                    ajayStatus === st
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                      : 'bg-white text-slate-700 border-indigo-100 hover:bg-indigo-50'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <textarea
              rows={2}
              value={ajayNotes}
              onChange={e => setAjayNotes(e.target.value)}
              placeholder="Catatan pengondisian / tindak lanjut teknis (mis. lanjut pembuatan laporan, jadwalkan ulang 1 unit minggu depan)..."
              className="w-full bg-white border border-indigo-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-indigo-500 resize-y font-medium"
            />

            {schedule.inspection_report?.reported_by && (
              <p className="text-[10px] text-slate-500 font-medium">
                Terakhir dilaporkan oleh{' '}
                <strong>{schedule.inspection_report.reported_by}</strong>
                {schedule.inspection_report.conditioned_by
                  ? ` · Dikondisikan oleh ${schedule.inspection_report.conditioned_by}`
                  : ''}
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3.5 sm:px-5 border-t border-slate-100 bg-slate-50 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleCopyWa}
            className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold cursor-pointer active:scale-95"
          >
            {isCopied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700" />
                <span>Tersalin ke WA!</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy WA Hasil Ini</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Tutup
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-5 py-2.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold shadow-md cursor-pointer active:scale-95"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" />
                  <span>Simpan Catatan</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
