import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  ClipboardCheck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Plus,
  Minus,
  Trash2,
  Copy,
  Check,
  Save,
  Loader2,
  Wrench,
  UserCheck,
  CalendarPlus,
  CornerDownRight,
  ChevronDown,
  ChevronUp,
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
  addDaysIso,
  buildInitialChecklist,
  formatSingleReportWhatsapp,
} from '../lib/inspectionReport';
import {
  buildRemainingUnitDescriptions,
  groupChecklistByBaseName,
} from '../lib/unitQuantity';
import { toWibDate } from '../lib/dateUtils';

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
    markScheduleCompleted: boolean,
    newEndDate?: string
  ) => Promise<void>;
  onCreateContinuation?: (
    sourceSchedule: Schedule,
    report: InspectionReport,
    remainingDescriptions: string[]
  ) => void;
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
  onCreateContinuation,
}: InspectionReportModalProps) {
  const [executionStatus, setExecutionStatus] =
    useState<ExecutionOutcome>('Belum Dilaporkan');
  const [checklist, setChecklist] = useState<InspectionUnitCheck[]>([]);
  const [constraints, setConstraints] = useState('');
  const [ajayStatus, setAjayStatus] =
    useState<AjayConditionStatus>('Menunggu Dicek');
  const [ajayNotes, setAjayNotes] = useState('');
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitQty, setNewUnitQty] = useState(1);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [markCompleted, setMarkCompleted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !schedule) return;
    const existing = schedule.inspection_report;
    const initialOutcome = existing?.execution_status || 'Belum Dilaporkan';
    const initialList = buildInitialChecklist(schedule, units);
    setExecutionStatus(initialOutcome);
    setChecklist(initialList);
    setConstraints(existing?.constraints || '');
    setAjayStatus(existing?.ajay_status || 'Menunggu Dicek');
    setAjayNotes(existing?.ajay_notes || '');
    setNewUnitName('');
    setNewUnitQty(1);
    setExpandedGroups({});
    // Hanya otomatis centang Completed jika belum Completed & bukan Tertunda/Terlaksana Sebagian (agar jadwal 2 hari tidak tertutup prematur di hari ke-1)
    setMarkCompleted(
      schedule.status !== 'Completed' &&
        (initialOutcome === 'Terlaksana Penuh' ||
          initialOutcome === 'Belum Dilaporkan')
    );
    setErrorMsg(null);
    setIsCopied(false);
  }, [isOpen, schedule, units]);

  const stats = useMemo(() => {
    const total = checklist.length;
    const done = checklist.filter(u => u.status === 'selesai').length;
    const issues = checklist.filter(u => u.status === 'kendala').length;
    const remaining = Math.max(0, total - done);
    return { total, done, issues, remaining };
  }, [checklist]);

  const groupedUnits = useMemo(
    () => groupChecklistByBaseName(checklist),
    [checklist]
  );

  const remainingDescriptions = useMemo(
    () => buildRemainingUnitDescriptions(checklist),
    [checklist]
  );

  if (!isOpen || !schedule) return null;

  const syncOutcomeFromList = (next: InspectionUnitCheck[]) => {
    if (next.length === 0) return;
    const allDone = next.every(u => u.status === 'selesai');
    const anyDone = next.some(u => u.status === 'selesai');
    if (allDone) {
      setExecutionStatus('Terlaksana Penuh');
      if (schedule.status !== 'Completed') setMarkCompleted(true);
    } else if (executionStatus !== 'Tertunda' && anyDone) {
      setExecutionStatus('Terlaksana Sebagian');
      setMarkCompleted(false);
    }
  };

  const setUnitStatus = (id: string, status: UnitCheckStatus) => {
    setChecklist(prev => {
      const next = prev.map(u => (u.id === id ? { ...u, status } : u));
      syncOutcomeFromList(next);
      return next;
    });
  };

  const setUnitNote = (id: string, note: string) => {
    setChecklist(prev => prev.map(u => (u.id === id ? { ...u, note } : u)));
  };

  const adjustGroupDoneCount = (baseName: string, targetDone: number) => {
    setChecklist(prev => {
      const matchingIds = prev
        .filter(item => {
          const itemBase = item.name.replace(/\s+#\d+\s*$/, '').trim() || item.name;
          return itemBase === baseName;
        })
        .map(i => i.id);

      const clamped = Math.max(0, Math.min(matchingIds.length, targetDone));
      const doneSet = new Set(matchingIds.slice(0, clamped));
      const next = prev.map(item => {
        if (!matchingIds.includes(item.id)) return item;
        if (doneSet.has(item.id)) {
          return { ...item, status: 'selesai' as UnitCheckStatus };
        }
        return {
          ...item,
          status: (item.status === 'kendala' ? 'kendala' : 'belum') as UnitCheckStatus,
        };
      });
      syncOutcomeFromList(next);
      return next;
    });
  };

  const handleMarkAllDone = () => {
    setChecklist(prev => prev.map(u => ({ ...u, status: 'selesai' })));
    setExecutionStatus('Terlaksana Penuh');
    if (schedule.status !== 'Completed') setMarkCompleted(true);
  };

  const handleAddUnit = () => {
    const name = newUnitName.trim();
    if (!name) return;
    const qty = Math.max(1, Math.min(100, Math.round(newUnitQty) || 1));
    const ts = Date.now();
    const added: InspectionUnitCheck[] = [];
    if (qty === 1) {
      added.push({ id: `extra-${ts}`, name, status: 'belum', note: '' });
    } else {
      for (let i = 1; i <= qty; i++) {
        added.push({
          id: `extra-${ts}-${i}`,
          name: `${name} #${i}`,
          status: 'belum',
          note: '',
        });
      }
    }
    setChecklist(prev => [...prev, ...added]);
    setNewUnitName('');
    setNewUnitQty(1);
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
    if (
      markCompleted &&
      (constraints.trim() || ajayNotes.trim() || ajayStatus !== 'Menunggu Dicek')
    ) {
      return 'Terlaksana Penuh';
    }
    return executionStatus;
  };

  const buildReportPayload = (outcomeOverride?: ExecutionOutcome): InspectionReport => {
    const existing = schedule.inspection_report;
    const nowIso = new Date().toISOString();
    const todayIso = toWibDate(new Date());
    const userLabel = activeUser || 'Tim Lapangan';
    const finalOutcome = outcomeOverride || executionStatus;
    const ajayChanged =
      ajayStatus !== (existing?.ajay_status || 'Menunggu Dicek') ||
      ajayNotes.trim() !== (existing?.ajay_notes || '').trim();

    const prevLogs = Array.isArray(existing?.daily_logs) ? [...existing.daily_logs] : [];
    const doneNow = checklist.filter(u => u.status === 'selesai').length;
    const totalNow = checklist.length;
    const newLog = {
      date: todayIso,
      done_count: doneNow,
      total_count: totalNow,
      summary: `${finalOutcome}${totalNow > 0 ? ` (${doneNow}/${totalNow} Unit)` : ''}`,
      updated_by: userLabel,
      updated_at: nowIso,
    };
    const existingIdx = prevLogs.findIndex(l => l.date === todayIso);
    if (existingIdx >= 0) prevLogs[existingIdx] = newLog;
    else prevLogs.push(newLog);

    return {
      ...existing,
      execution_status: finalOutcome,
      units_checklist: checklist,
      constraints: constraints.trim(),
      ajay_status: ajayStatus,
      ajay_notes: ajayNotes.trim(),
      reported_by: userLabel,
      reported_at: nowIso,
      conditioned_by: ajayChanged ? userLabel : existing?.conditioned_by,
      conditioned_at: ajayChanged ? nowIso : existing?.conditioned_at,
      daily_logs: prevLogs.slice(-14),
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

  const handleExtendOneDay = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const baseEnd = schedule.end_date || schedule.start_date;
      const nextEnd = addDaysIso(baseEnd, 1);
      const finalOutcome =
        executionStatus === 'Belum Dilaporkan' ? 'Terlaksana Sebagian' : executionStatus;
      const payload = buildReportPayload(finalOutcome);
      await onSave(schedule.id, payload, false, nextEnd);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memperpanjang tanggal jadwal.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLaunchContinuation = async () => {
    if (isSaving || !onCreateContinuation) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const finalOutcome =
        executionStatus === 'Belum Dilaporkan' ? 'Terlaksana Sebagian' : executionStatus;
      const payload = buildReportPayload(finalOutcome);
      await onSave(schedule.id, payload, false);
      onClose();
      onCreateContinuation(schedule, payload, remainingDescriptions);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyiapkan jadwal lanjutan.');
    } finally {
      setIsSaving(false);
    }
  };

  const agendaLabel =
    schedule.agenda_type === 'Lainnya'
      ? schedule.manual_agenda || 'Lainnya'
      : schedule.agenda_type || 'Riksa Uji';

  const nextDayCandidate = addDaysIso(schedule.end_date || schedule.start_date, 1);
  const showMultiDayFollowup =
    remainingDescriptions.length > 0 && executionStatus !== 'Terlaksana Penuh';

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
                        setMarkCompleted(opt.id === 'Terlaksana Penuh');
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
                  {executionStatus === 'Terlaksana Sebagian'
                    ? 'Tandai jadwal ini Completed (centang hanya jika tidak dilanjut di hari lain)'
                    : 'Otomatis tandai jadwal ini menjadi Completed saat disimpan'}
                </span>
              </label>
            )}
          </div>

          {/* 2. Checklist Progres Unit (Tergrup by Nama Unit + Qty) */}
          <div className="space-y-2.5 bg-slate-50/70 p-3.5 rounded-2xl border border-slate-200">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                  <Wrench className="h-3.5 w-3.5 text-emerald-600" />
                  <span>2. Progres Unit yang Diperiksa</span>
                </label>
                <p className="text-[10px] text-slate-500 font-medium">
                  {stats.total > 0
                    ? `${stats.done}/${stats.total} unit selesai${stats.remaining > 0 ? ` · Sisa ${stats.remaining} unit` : ''}${stats.issues > 0 ? ` · ${stats.issues} kendala` : ''}`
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

            {groupedUnits.length > 0 && (
              <div className="space-y-2.5">
                {groupedUnits.map(group => {
                  const total = group.items.length;
                  const isMulti = total > 1;
                  const isExpanded =
                    !isMulti ||
                    expandedGroups[group.baseName] === true ||
                    total <= 5 ||
                    group.issues > 0;

                  return (
                    <div
                      key={group.baseName}
                      className={`rounded-xl border bg-white p-2.5 space-y-2 ${
                        group.done === total
                          ? 'border-emerald-200'
                          : group.issues > 0
                            ? 'border-amber-300 bg-amber-50/15'
                            : 'border-slate-200'
                      }`}
                    >
                      {isMulti && (
                        <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 pb-2">
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-slate-800 truncate">
                              {group.baseName}
                            </p>
                            <p className="text-[10px] font-semibold text-slate-500">
                              <span className="text-emerald-700 font-bold">{group.done}/{total}</span> selesai
                              {group.pending + group.issues > 0 && (
                                <span className="text-amber-700"> · Sisa {group.pending + group.issues} unit</span>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => adjustGroupDoneCount(group.baseName, group.done - 1)}
                              disabled={group.done <= 0}
                              className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                              title="Kurangi jumlah selesai"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="text-xs font-mono font-black px-2 text-slate-800">
                              {group.done}/{total}
                            </span>
                            <button
                              type="button"
                              onClick={() => adjustGroupDoneCount(group.baseName, group.done + 1)}
                              disabled={group.done >= total}
                              className="p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 disabled:opacity-40 cursor-pointer"
                              title="Tambah 1 unit selesai"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedGroups(prev => ({
                                  ...prev,
                                  [group.baseName]: !isExpanded,
                                }))
                              }
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
                              title={isExpanded ? 'Sembunyikan rincian unit' : 'Lihat rincian per unit'}
                            >
                              {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>
                      )}

                      {isExpanded && (
                        <div className="space-y-2">
                          {group.items.map(u => (
                            <div
                              key={u.id}
                              className={`p-2 rounded-lg border space-y-1.5 ${
                                u.status === 'selesai'
                                  ? 'border-emerald-200 bg-emerald-50/25'
                                  : u.status === 'kendala'
                                    ? 'border-amber-300 bg-amber-50/30'
                                    : 'border-slate-200 bg-slate-50/40'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-xs font-bold text-slate-800 leading-snug">
                                  {u.name}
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
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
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
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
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
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-amber-50'
                                  }`}
                                >
                                  <AlertTriangle className="h-3 w-3" /> Kendala
                                </button>
                              </div>

                              <input
                                type="text"
                                value={u.note || ''}
                                onChange={e => setUnitNote(u.id, e.target.value)}
                                placeholder="Catatan singkat unit ini (opsional)"
                                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-700 focus:outline-none focus:border-emerald-500"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Add Extra Unit + Qty */}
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
                placeholder="Tambah unit tambahan di lokasi..."
                className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
              />
              <div className="flex items-center bg-white border border-slate-200 rounded-xl px-2 gap-1 shrink-0">
                <span className="text-[9px] font-extrabold text-slate-400 uppercase">Qty</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={newUnitQty}
                  onChange={e => setNewUnitQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-10 text-center text-xs font-extrabold text-slate-800 focus:outline-none"
                />
              </div>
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

          {/* Aksi Lanjut Hari Berikutnya jika masih ada sisa unit belum selesai */}
          {showMultiDayFollowup && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2.5">
              <div>
                <p className="text-xs font-extrabold text-amber-900">
                  Masih ada {stats.remaining} unit belum selesai ({remainingDescriptions.join(', ')})
                </p>
                <p className="text-[11px] text-amber-800 font-medium mt-0.5">
                  Jika dilanjutkan besok ({nextDayCandidate}), pilih sesuai kondisi tim:
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleExtendOneDay().catch(() => {})}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-amber-100/70 border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer"
                >
                  <CalendarPlus className="h-3.5 w-3.5 text-amber-700" />
                  <span>+ Perpanjang ke {nextDayCandidate} (Tim Sama)</span>
                </button>
                {onCreateContinuation && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleLaunchContinuation().catch(() => {})}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shadow-xs"
                  >
                    <CornerDownRight className="h-3.5 w-3.5" />
                    <span>Buat Jadwal Lanjutan (Sisa Unit)</span>
                  </button>
                )}
              </div>
            </div>
          )}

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
              placeholder="Catatan pengondisian / tindak lanjut teknis (mis. lanjut pembuatan laporan, sisa unit dijadwalkan ulang)..."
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
