/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CalendarPlus,
  Check,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  Clock,
  Flag,
  History,
  ListChecks,
  Pencil,
  Plus,
  Send,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  KendalaChecklistStep,
  KendalaRecord,
  KendalaStatus,
  Schedule,
} from '../../types';
import {
  KENDALA_STATUS_OPTIONS,
  computeKendalaAging,
  computeKendalaProgress,
  createChecklistFromTemplate,
  formatKendalaUnitPill,
  formatShortIndoDate,
  getKendalaObjectOption,
} from '../../lib/kendalaEngine';
import { toWibDate } from '../../lib/dateUtils';

interface KendalaDetailDrawerProps {
  record: KendalaRecord | null;
  linkedSchedule?: Schedule;
  mpNameById: Map<string, string>;
  activeUser?: string | null;
  busy: boolean;
  onClose: () => void;
  onUpdateRecord: (updated: KendalaRecord, toastText?: string) => Promise<void>;
  onOpenEdit: (rec: KendalaRecord) => void;
  onDelete: (rec: KendalaRecord) => void;
  onScheduleFollowup: (rec: KendalaRecord) => void;
  onOpenReportModal: (schedule: Schedule) => void;
}

export default function KendalaDetailDrawer({
  record,
  linkedSchedule,
  mpNameById,
  activeUser,
  busy,
  onClose,
  onUpdateRecord,
  onOpenEdit,
  onDelete,
  onScheduleFollowup,
  onOpenReportModal,
}: KendalaDetailDrawerProps) {
  const [newStepText, setNewStepText] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [noteStatus, setNoteStatus] = useState<KendalaStatus>('Proses');
  const [editingPlan, setEditingPlan] = useState(false);
  const [planNextAction, setPlanNextAction] = useState('');
  const [planTargetDate, setPlanTargetDate] = useState('');

  useEffect(() => {
    if (!record) return;
    setNoteInput('');
    setNoteStatus(record.status);
    setNewStepText('');
    setEditingPlan(false);
    setPlanNextAction(record.next_action || '');
    setPlanTargetDate(record.target_date || '');
  }, [record?.id]);

  useEffect(() => {
    if (!record) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [record, onClose]);

  if (!record) return null;

  const objMeta = getKendalaObjectOption(record.object_category);
  const unitPill = formatKendalaUnitPill(record);
  const progress = computeKendalaProgress(record);
  const aging = computeKendalaAging(record);
  const checklist = Array.isArray(record.action_checklist) ? record.action_checklist : [];
  const logs = Array.isArray(record.updates_log) ? record.updates_log : [];
  const picNames = (record.pic_ids || [])
    .map(id => mpNameById.get(id))
    .filter(Boolean) as string[];
  const userLabel = activeUser || 'Tim';

  const pushUpdate = async (
    patch: Partial<KendalaRecord>,
    logEntry?: { status?: KendalaStatus; note: string },
    toast?: string
  ) => {
    const nowIso = new Date().toISOString();
    const todayIso = toWibDate(new Date());
    const nextStatus = patch.status ?? record.status;
    const nextLogs = [...logs];
    if (logEntry) {
      nextLogs.push({
        date: todayIso,
        status: logEntry.status ?? nextStatus,
        note: logEntry.note,
        by: userLabel,
      });
    }
    await onUpdateRecord(
      {
        ...record,
        ...patch,
        updates_log: nextLogs.slice(-25),
        updated_at: nowIso,
        updated_by: userLabel,
      },
      toast
    );
  };

  const handleApplyTemplateChecklist = async () => {
    const steps = createChecklistFromTemplate(record.followup_type, record.status);
    await pushUpdate(
      { action_checklist: steps },
      { note: `Tahapan progres (${record.followup_type}) ditambahkan (${steps.length} tahap)` },
      'Tahapan progres siap digunakan'
    );
  };

  const handleToggleChecklistStep = async (stepId: string) => {
    const todayIso = toWibDate(new Date());
    const targetStep = checklist.find(s => s.id === stepId);
    if (!targetStep) return;
    const nextDone = !targetStep.done;
    const nextList: KendalaChecklistStep[] = checklist.map(s =>
      s.id === stepId
        ? {
            ...s,
            done: nextDone,
            done_at: nextDone ? todayIso : undefined,
            done_by: nextDone ? userLabel : undefined,
          }
        : s
    );

    const doneCount = nextList.filter(s => s.done).length;
    let nextStatus = record.status;
    if (nextDone && record.status === 'Belum') {
      nextStatus = 'Proses';
    }
    const nextPending = nextList.find(s => !s.done)?.text;

    await pushUpdate(
      {
        action_checklist: nextList,
        status: nextStatus,
        next_action: nextPending || record.next_action,
      },
      {
        status: nextStatus,
        note: nextDone
          ? `Tahap selesai (${doneCount}/${nextList.length}): ${targetStep.text}`
          : `Tahap dibuka kembali: ${targetStep.text}`,
      }
    );
  };

  const handleAddChecklistStep = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newStepText.trim();
    if (!clean) return;
    const nextStep: KendalaChecklistStep = {
      id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      text: clean,
      done: false,
    };
    setNewStepText('');
    await pushUpdate(
      { action_checklist: [...checklist, nextStep] },
      { note: `Menambah tahapan baru: ${clean}` },
      'Tahapan ditambahkan'
    );
  };

  const handleRemoveChecklistStep = async (stepId: string) => {
    const nextList = checklist.filter(s => s.id !== stepId);
    await pushUpdate({ action_checklist: nextList });
  };

  const handleSavePlan = async () => {
    const cleanNext = planNextAction.trim();
    const cleanDate = planTargetDate.trim();
    setEditingPlan(false);
    await pushUpdate(
      {
        next_action: cleanNext || undefined,
        target_date: cleanDate || undefined,
      },
      {
        note: [
          cleanNext ? `Rencana lanjut: ${cleanNext}` : null,
          cleanDate ? `Target: ${formatShortIndoDate(cleanDate)}` : null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Rencana & target diperbarui',
      },
      'Rencana tindak lanjut disimpan'
    );
  };

  const handleSubmitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNote = noteInput.trim();
    if (!cleanNote && noteStatus === record.status) return;
    await pushUpdate(
      {
        status: noteStatus,
        progress_note: cleanNote || record.progress_note,
      },
      {
        status: noteStatus,
        note: cleanNote || `Status diubah menjadi ${noteStatus}`,
      },
      'Progres tercatat di riwayat'
    );
    setNoteInput('');
  };

  const allChecklistDone = checklist.length > 0 && checklist.every(s => s.done);

  return (
    <div
      className="fixed inset-0 z-[115] bg-slate-900/45 backdrop-blur-[1px] flex justify-end"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Top Bar */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/80 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${objMeta.badgeCls}`}
              >
                {objMeta.label}
              </span>
              {unitPill && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-white text-slate-700 border-slate-200">
                  {unitPill}
                </span>
              )}
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-white text-slate-600 border-slate-200">
                {record.followup_type}
              </span>
              {record.priority === 'Tinggi' && record.status !== 'Selesai' && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                  <Flag className="h-2.5 w-2.5" />
                  Prioritas
                </span>
              )}
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 leading-snug break-words">
              {record.client_name}
            </h3>
            <div className="flex items-center gap-3 text-[11px] text-slate-500 flex-wrap">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3 text-slate-400" />
                Update {formatShortIndoDate(record.updated_at)}
                {record.updated_by ? ` oleh ${record.updated_by}` : ''}
              </span>
              {record.status !== 'Selesai' && (
                <span
                  className={`font-semibold ${
                    aging.needsFollowup ? 'text-rose-600' : 'text-slate-500'
                  }`}
                >
                  {aging.staleDays === 0
                    ? 'Aktif hari ini'
                    : `Diam ${aging.staleDays} hari`}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                pushUpdate(
                  { priority: record.priority === 'Tinggi' ? 'Normal' : 'Tinggi' },
                  undefined,
                  record.priority === 'Tinggi'
                    ? 'Prioritas dikembalikan ke Normal'
                    : 'Ditandai Prioritas Tinggi'
                )
              }
              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                record.priority === 'Tinggi'
                  ? 'bg-rose-50 border-rose-200 text-rose-600'
                  : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-100'
              }`}
              title={record.priority === 'Tinggi' ? 'Hapus Prioritas Tinggi' : 'Tandai Prioritas Tinggi'}
            >
              <Flag className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onOpenEdit(record)}
              className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
              title="Edit detail lengkap"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onDelete(record)}
              className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-slate-500 cursor-pointer"
              title="Hapus kendala"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer ml-1"
              title="Tutup panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Status & Quick Actions Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 w-fit">
              {KENDALA_STATUS_OPTIONS.map(st => {
                const active = record.status === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (record.status !== st.id) {
                        pushUpdate(
                          { status: st.id },
                          { status: st.id, note: `Status diubah ke ${st.label}` },
                          `${record.client_name} -> ${st.label}`
                        );
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                      active
                        ? st.activeBtnCls
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => onScheduleFollowup(record)}
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                <CalendarPlus className="h-3.5 w-3.5 text-emerald-700" />
                <span>Jadwalkan</span>
              </button>
              {linkedSchedule && (
                <button
                  type="button"
                  onClick={() => onOpenReportModal(linkedSchedule)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  <span>Hasil Riksa</span>
                </button>
              )}
            </div>
          </div>

          {/* Temuan Kendala */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 block">
              Temuan Kendala / Revisi
            </span>
            <p className="text-xs sm:text-[13px] font-medium text-slate-800 whitespace-pre-line leading-relaxed">
              {record.issue_description}
            </p>
            {picNames.length > 0 && (
              <div className="pt-2 mt-2 border-t border-slate-200/70 flex items-center gap-1.5 text-[11px] text-slate-600 font-semibold">
                <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                <span>PIC Internal: {picNames.join(', ')}</span>
              </div>
            )}
          </div>

          {/* Rencana Aksi Berikutnya & Target */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <ArrowRight className="h-3.5 w-3.5 text-emerald-700" />
                Langkah Berikutnya &amp; Target
              </span>
              {!editingPlan && (
                <button
                  type="button"
                  onClick={() => {
                    setPlanNextAction(record.next_action || '');
                    setPlanTargetDate(record.target_date || '');
                    setEditingPlan(true);
                  }}
                  className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                >
                  Ubah
                </button>
              )}
            </div>

            {editingPlan ? (
              <div className="space-y-2.5">
                <input
                  type="text"
                  value={planNextAction}
                  onChange={e => setPlanNextAction(e.target.value)}
                  placeholder="Langkah konkret berikutnya (mis. konfirmasi jadwal uji ulang dengan teknisi gedung)..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
                />
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-semibold text-slate-600">Target:</label>
                    <input
                      type="date"
                      value={planTargetDate}
                      onChange={e => setPlanTargetDate(e.target.value)}
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingPlan(false)}
                      className="text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSavePlan}
                      className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
                    >
                      Simpan
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                <div className="sm:col-span-8">
                  <p className="text-slate-800 font-semibold leading-relaxed">
                    {record.next_action?.trim() ||
                      progress.nextPendingStep || (
                        <span className="text-slate-400 font-normal">
                          Belum ditetapkan — klik &ldquo;Ubah&rdquo; atau buat tahapan di bawah.
                        </span>
                      )}
                  </p>
                </div>
                <div className="sm:col-span-4 sm:text-right">
                  {record.target_date ? (
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                        aging.isOverdue
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      <Calendar className="h-3 w-3" />
                      {formatShortIndoDate(record.target_date)}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400">Tanpa target tanggal</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Tahapan Progres (Interactive Milestone Checklist) */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-emerald-700" />
                <span className="text-xs font-extrabold text-slate-800">
                  Tahapan Progres yang Dijalani
                </span>
              </div>
              <span className="text-xs font-mono font-bold text-slate-700">
                {progress.hasChecklist
                  ? `${progress.doneSteps}/${progress.totalSteps} (${progress.pct}%)`
                  : `${progress.pct}%`}
              </span>
            </div>

            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  progress.pct === 100
                    ? 'bg-emerald-600'
                    : progress.pct > 0
                      ? 'bg-amber-500'
                      : 'bg-slate-300'
                }`}
                style={{ width: `${progress.pct}%` }}
              />
            </div>

            {checklist.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="text-[11px] text-slate-500">
                  Pecah kendala ini menjadi tahapan konkret agar progres terpantau jelas.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleApplyTemplateChecklist}
                  className="text-[11px] font-bold px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white shrink-0 cursor-pointer"
                >
                  Buat 4 Tahap ({record.followup_type})
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                {checklist.map(step => (
                  <div
                    key={step.id}
                    className={`group flex items-start gap-2.5 p-2 rounded-lg border transition-colors ${
                      step.done
                        ? 'bg-emerald-50/40 border-emerald-100'
                        : 'bg-white border-slate-200/80 hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleToggleChecklistStep(step.id)}
                      className="mt-0.5 shrink-0 cursor-pointer text-emerald-700 disabled:opacity-50"
                      title={step.done ? 'Tandai belum selesai' : 'Tandai selesai'}
                    >
                      {step.done ? (
                        <CheckSquare className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-400 hover:text-slate-700" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs leading-snug ${
                          step.done
                            ? 'line-through text-slate-400'
                            : 'text-slate-800 font-medium'
                        }`}
                      >
                        {step.text}
                      </p>
                      {step.done && (step.done_at || step.done_by) && (
                        <span className="text-[10px] text-emerald-700/80 block mt-0.5">
                          Selesai {step.done_at ? formatShortIndoDate(step.done_at) : ''}
                          {step.done_by ? ` · ${step.done_by}` : ''}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRemoveChecklistStep(step.id)}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer transition-opacity"
                      title="Hapus tahapan"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}

                {allChecklistDone && record.status !== 'Selesai' && (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
                    <span className="text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      Semua tahapan tuntas. Tutup kendala ini?
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        pushUpdate(
                          { status: 'Selesai' },
                          { status: 'Selesai', note: 'Seluruh tahapan selesai — kendala ditutup.' },
                          `${record.client_name} ditandai Selesai`
                        )
                      }
                      className="text-[11px] font-extrabold px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer shrink-0"
                    >
                      Tandai Selesai
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Add custom step */}
            <form onSubmit={handleAddChecklistStep} className="flex items-center gap-1.5 pt-1">
              <input
                type="text"
                value={newStepText}
                onChange={e => setNewStepText(e.target.value)}
                placeholder="Tambah langkah tahapan khusus..."
                className="flex-1 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
              />
              <button
                type="submit"
                disabled={busy || !newStepText.trim()}
                className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah</span>
              </button>
            </form>
          </div>

          {/* Catat Update Progres Cepat */}
          <form
            onSubmit={handleSubmitNote}
            className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-600">
                Catat Progres Terbaru
              </span>
              <div className="flex items-center gap-1">
                {KENDALA_STATUS_OPTIONS.map(st => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setNoteStatus(st.id)}
                    className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md border cursor-pointer ${
                      noteStatus === st.id
                        ? st.activeBtnCls
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {record.progress_note && (
              <p className="text-[11px] text-slate-600 bg-white border border-slate-200/80 rounded-lg px-2.5 py-2">
                <span className="font-bold text-slate-500">Saat ini: </span>
                {record.progress_note}
              </p>
            )}

            <textarea
              rows={2}
              value={noteInput}
              onChange={e => setNoteInput(e.target.value)}
              placeholder="Tulis perkembangan terbaru (mis. sudah follow-up PIC klien, penawaran disetujui, perbaikan mulai Senin)..."
              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy || (!noteInput.trim() && noteStatus === record.status)}
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white cursor-pointer"
              >
                <Send className="h-3 w-3" />
                <span>Simpan Update</span>
              </button>
            </div>
          </form>

          {/* Riwayat Progres (Visual Vertical Timeline) */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <History className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
                Riwayat Progres ({logs.length})
              </span>
            </div>

            {logs.length === 0 ? (
              <p className="text-xs text-slate-400 italic">Belum ada riwayat perubahan.</p>
            ) : (
              <div className="relative pl-4 space-y-3 before:content-[''] before:absolute before:left-[5px] before:top-1.5 before:bottom-1.5 before:w-px before:bg-slate-200">
                {[...logs].reverse().map((entry, idx) => {
                  const dotCls =
                    entry.status === 'Selesai'
                      ? 'bg-emerald-600'
                      : entry.status === 'Proses'
                        ? 'bg-amber-500'
                        : 'bg-rose-500';
                  return (
                    <div key={idx} className="relative">
                      <span
                        className={`absolute -left-4 top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${dotCls}`}
                      />
                      <div className="bg-white border border-slate-200/80 rounded-lg px-3 py-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-[10.5px]">
                          <span className="font-bold text-slate-700">{entry.status}</span>
                          <span className="font-mono text-slate-400">
                            {formatShortIndoDate(entry.date)}
                            {entry.by ? ` · ${entry.by}` : ''}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 leading-relaxed break-words">
                          {entry.note}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Subtle Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-[11px] text-slate-500 shrink-0">
          <span>
            Sumber:{' '}
            <strong className="text-slate-700">
              {record.source === 'report'
                ? 'Hasil Riksa / Kegiatan'
                : record.source === 'seed_2026'
                  ? 'Rekap 2026'
                  : 'Input Manual'}
            </strong>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 font-bold text-slate-700 hover:text-slate-900 cursor-pointer"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Selesai</span>
          </button>
        </div>
      </div>
    </div>
  );
}
