/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Inbox,
  Plus,
  Search,
  CalendarPlus,
  Edit,
  Trash2,
  AlertTriangle,
  Link2,
  HelpCircle,
  CheckCircle2,
  Clock,
  FileText,
} from 'lucide-react';
import type { Schedule, Unit, WaitingListItem } from '../types';
import {
  computeWaitingListProgress,
  findCandidateSchedulesForWaitingItem,
  formatYearMonthId,
  getCurrentWibMonth,
  getDerivedStatusMeta,
  getReadinessMeta,
} from '../lib/waitingListEngine';

interface WaitingListPanelProps {
  items: WaitingListItem[];
  schedules: Schedule[];
  units: Unit[];
  variant: 'full' | 'sidebar';
  activeCalendarMonth?: string; // YYYY-MM
  onAdd: () => void;
  onEdit: (item: WaitingListItem) => void;
  onDelete: (item: WaitingListItem) => void;
  onPlot: (item: WaitingListItem) => void;
  onLinkExistingSchedule: (item: WaitingListItem, schedule: Schedule) => void;
  onJumpToDate?: (dateStr: string) => void;
  onStartTour?: () => void;
}

type StatusFilter = 'pending' | 'all' | 'scheduled' | 'completed';

export default function WaitingListPanel({
  items,
  schedules,
  units,
  variant,
  activeCalendarMonth,
  onAdd,
  onEdit,
  onDelete,
  onPlot,
  onLinkExistingSchedule,
  onJumpToDate,
  onStartTour,
}: WaitingListPanelProps) {
  const isSidebar = variant === 'sidebar';
  const currentWibMonth = useMemo(() => getCurrentWibMonth(), []);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  const [monthFilter, setMonthFilter] = useState<string>('ALL'); // 'ALL' | 'YYYY-MM'
  const [searchQuery, setSearchQuery] = useState('');

  const enriched = useMemo(() => {
    return (items || []).map(item => ({
      item,
      progress: computeWaitingListProgress(item, schedules, currentWibMonth),
      candidates: findCandidateSchedulesForWaitingItem(item, schedules),
    }));
  }, [items, schedules, currentWibMonth]);

  const counts = useMemo(() => {
    let pending = 0;
    let scheduled = 0;
    let completed = 0;
    for (const row of enriched) {
      if (row.progress.needsAction) pending++;
      else if (row.progress.derivedStatus === 'Selesai') completed++;
      else scheduled++;
    }
    return { pending, scheduled, completed, all: enriched.length };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enriched.filter(({ item, progress }) => {
      if (statusFilter === 'pending' && !progress.needsAction) return false;
      if (
        statusFilter === 'scheduled' &&
        !(progress.derivedStatus === 'Di Draft' || progress.derivedStatus === 'Terjadwal Penuh')
      ) {
        return false;
      }
      if (statusFilter === 'completed' && progress.derivedStatus !== 'Selesai') return false;

      if (monthFilter !== 'ALL' && item.target_month !== monthFilter) return false;

      if (q) {
        const unitsText = (item.unit_items || []).map(u => u.name).join(' ');
        const hay = `${item.client_name} ${item.pic_name || ''} ${item.po_number || ''} ${item.notes || ''} ${item.agenda_type} ${item.manual_agenda || ''} ${unitsText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enriched, statusFilter, monthFilter, searchQuery]);

  const getPriorityBadgeCls = (p: string) => {
    if (p === 'P1') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (p === 'P3') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    return 'bg-amber-50 text-amber-800 border-amber-200';
  };

  return (
    <div className={isSidebar ? 'flex flex-col h-full min-h-0 gap-2.5' : 'space-y-3'}>
      {/* Header Panel */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {!isSidebar && (
            <div className="p-2 bg-amber-50 border border-amber-200 rounded-xl text-amber-700 shrink-0">
              <Inbox className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0">
            <h4 className="font-extrabold text-slate-800 text-xs sm:text-sm leading-tight truncate">
              Waiting List / Antrean PO
            </h4>
            <p className="text-[10.5px] text-slate-500 font-medium truncate">
              {counts.pending > 0
                ? `${counts.pending} klien menunggu di-plot ke jadwal`
                : 'Semua antrean bersih & terjadwal'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onStartTour && (
            <button
              type="button"
              data-tour="wl-help-btn"
              onClick={onStartTour}
              title="Tur Praktik Waiting List"
              className="w-7 h-7 rounded-lg bg-slate-50 hover:bg-emerald-50 text-slate-500 hover:text-emerald-700 border border-slate-200 flex items-center justify-center cursor-pointer transition-colors"
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            data-tour="wl-add-btn"
            onClick={onAdd}
            className="text-[10.5px] sm:text-xs font-extrabold bg-amber-500 hover:bg-amber-600 text-white px-2.5 py-1.5 rounded-lg border border-amber-600 shadow-2xs flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isSidebar ? 'Antrean' : 'Tambah Antrean'}</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="space-y-1.5 shrink-0 bg-slate-50/90 border border-slate-200/80 rounded-xl p-2">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Cari klien, unit alat, No. PO..."
            className="w-full text-[11px] bg-white border border-slate-200 rounded-lg pl-8 pr-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'pending', label: `Perlu Di-plot (${counts.pending})` },
              { id: 'scheduled', label: `Di Jadwal (${counts.scheduled})` },
              { id: 'completed', label: `Selesai (${counts.completed})` },
              { id: 'all', label: `Semua (${counts.all})` },
            ] as { id: StatusFilter; label: string }[]
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`text-[9.5px] font-bold px-2 py-1 rounded-md border cursor-pointer transition-all ${
                statusFilter === tab.id
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => setMonthFilter('ALL')}
            className={`text-[9.5px] font-bold px-2 py-0.5 rounded border cursor-pointer ${
              monthFilter === 'ALL'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Semua Bulan
          </button>
          {activeCalendarMonth && (
            <button
              type="button"
              onClick={() => setMonthFilter(activeCalendarMonth)}
              className={`text-[9.5px] font-bold px-2 py-0.5 rounded border cursor-pointer ${
                monthFilter === activeCalendarMonth
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {formatYearMonthId(activeCalendarMonth)}
            </button>
          )}
          <input
            type="month"
            value={monthFilter === 'ALL' ? '' : monthFilter}
            onChange={e => setMonthFilter(e.target.value || 'ALL')}
            className="text-[10px] font-semibold bg-white border border-slate-200 rounded px-1.5 py-0.5 text-slate-700 ml-auto"
            title="Filter bulan target tertentu"
          />
        </div>
      </div>

      {/* List Antrean */}
      <div
        data-tour="wl-area"
        className={
          isSidebar
            ? 'space-y-2.5 overflow-y-auto flex-1 min-h-0 max-h-[420px] lg:max-h-none pr-0.5'
            : 'grid grid-cols-1 md:grid-cols-2 gap-3'
        }
      >
        {filtered.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center py-10 px-4 text-center bg-slate-50/70 rounded-xl border border-dashed border-slate-300 space-y-2.5">
            <div className="p-2.5 bg-white rounded-full border border-slate-200 text-slate-400">
              <Inbox className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-extrabold text-slate-700">
                {items.length === 0
                  ? 'Belum ada antrean Waiting List'
                  : 'Tidak ada antrean yang cocok dengan filter'}
              </p>
              <p className="text-[10.5px] text-slate-500 mt-0.5 max-w-xs">
                {items.length === 0
                  ? 'Catat PO atau permintaan klien di sini dulu sebelum masuk tanggal fix agar tidak ada unit yang terlewat.'
                  : 'Ubah filter bulan/status atau ketik kata kunci lain.'}
              </p>
            </div>
            {items.length === 0 && (
              <button
                type="button"
                onClick={onAdd}
                className="text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl border border-emerald-700 flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Antrean Baru</span>
              </button>
            )}
          </div>
        ) : (
          filtered.map(({ item, progress, candidates }) => {
            const statusMeta = getDerivedStatusMeta(progress.derivedStatus);
            const readinessMeta = getReadinessMeta(item.readiness);
            const scheduledIdMap = new Map<string, Schedule>(
              progress.scheduledItems.map(entry => [entry.item.id, entry.schedule])
            );

            return (
              <div
                key={item.id}
                className={`rounded-xl border bg-white p-3 space-y-2 relative overflow-hidden transition-all shadow-2xs ${
                  progress.isOverdueMonth
                    ? 'border-rose-300 ring-1 ring-rose-200/70'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                {/* Left accent strip */}
                <div className={`absolute top-0 bottom-0 left-0 w-1 ${statusMeta.stripCls}`} />

                <div className="pl-2 space-y-2">
                  {/* Top Badges */}
                  <div className="flex flex-wrap items-center gap-1">
                    {progress.isOverdueMonth && (
                      <span className="text-[9px] font-black bg-rose-600 text-white px-1.5 py-0.5 rounded flex items-center gap-0.5">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        Lewat Target Bulan
                      </span>
                    )}
                    <span
                      className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded border ${statusMeta.badgeCls}`}
                    >
                      {statusMeta.label}
                      {progress.totalUnits > 0
                        ? ` (${progress.scheduledUnits}/${progress.totalUnits} Unit)`
                        : ''}
                    </span>
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${readinessMeta.badgeCls}`}
                    >
                      {readinessMeta.emoji} {readinessMeta.shortLabel}
                    </span>
                    <span
                      className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded border ${getPriorityBadgeCls(item.priority)}`}
                    >
                      {item.priority}
                    </span>
                  </div>

                  {/* Client & Target Time */}
                  <div>
                    <h5 className="font-extrabold text-slate-800 text-xs sm:text-sm leading-snug break-words">
                      {item.client_name}
                    </h5>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-slate-500 mt-0.5 font-medium">
                      <span className="flex items-center gap-1 text-blue-700 font-bold">
                        <Clock className="h-3 w-3 shrink-0" />
                        {formatYearMonthId(item.target_month)}
                        {item.target_week && item.target_week !== 'Fleksibel'
                          ? ` • ${item.target_week}`
                          : ''}
                        {item.preferred_date ? ` (Req: ${item.preferred_date})` : ''}
                      </span>
                      {item.po_number && (
                        <span className="font-mono text-slate-600 flex items-center gap-0.5">
                          <FileText className="h-2.5 w-2.5" />
                          {item.po_number}
                        </span>
                      )}
                      {item.agenda_type && item.agenda_type !== 'Riksa Uji' && (
                        <span className="font-bold text-indigo-700">
                          {item.agenda_type === 'Lainnya'
                            ? item.manual_agenda || 'Lainnya'
                            : item.agenda_type}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Per-Unit Tracking Chips */}
                  {item.unit_items && item.unit_items.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {item.unit_items.map(u => {
                        const sched = scheduledIdMap.get(u.id);
                        return sched ? (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => onJumpToDate && sched.start_date && onJumpToDate(sched.start_date)}
                            className="text-[9.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded-md flex items-center gap-1 cursor-pointer hover:bg-emerald-100"
                            title={`Sudah masuk jadwal ${sched.start_date} (${sched.status}) — klik untuk lihat tanggal`}
                          >
                            <CheckCircle2 className="h-2.5 w-2.5 text-emerald-600 shrink-0" />
                            <span>
                              {u.name}
                              {u.qty > 1 ? ` (${u.qty})` : ''} • {sched.start_date.slice(5)}
                            </span>
                          </button>
                        ) : (
                          <span
                            key={u.id}
                            className="text-[9.5px] font-bold bg-amber-50 text-amber-900 border border-amber-300 px-1.5 py-0.5 rounded-md flex items-center gap-1"
                            title="Belum dijadwalkan di kalender"
                          >
                            <span>⬜</span>
                            <span>
                              {u.name}
                              {u.qty > 1 ? ` (${u.qty})` : ''}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* Notes */}
                  {item.notes && (
                    <p className="text-[10.5px] text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2 py-1 leading-snug">
                      💡 {item.notes}
                    </p>
                  )}

                  {/* Auto-Match Existing Schedule Suggestion (Anti-Duplikat!) */}
                  {candidates.length > 0 && progress.needsAction && (
                    <div className="bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] text-sky-800 font-semibold leading-tight">
                        Terdeteksi jadwal di{' '}
                        <strong className="font-mono">{candidates[0].start_date}</strong> (
                        {candidates[0].status})
                      </span>
                      <button
                        type="button"
                        onClick={() => onLinkExistingSchedule(item, candidates[0])}
                        className="text-[9.5px] font-extrabold bg-white hover:bg-sky-100 text-sky-700 border border-sky-300 px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Link2 className="h-2.5 w-2.5" />
                        <span>Tautkan</span>
                      </button>
                    </div>
                  )}

                  {/* Audit Trail + Actions */}
                  <div className="pt-1.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[9.5px] text-slate-400 font-medium truncate max-w-[160px]">
                      {item.created_by ? `Input: ${item.created_by}` : ''}
                      {item.created_by && item.updated_by && item.updated_by !== item.created_by
                        ? ` • Edit: ${item.updated_by}`
                        : ''}
                    </span>

                    <div className="flex items-center gap-1 shrink-0">
                      {progress.needsAction && (
                        <button
                          type="button"
                          onClick={() => onPlot(item)}
                          className="text-[10px] font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-lg border border-emerald-700 flex items-center gap-1 cursor-pointer shadow-2xs active:scale-95"
                        >
                          <CalendarPlus className="h-3 w-3" />
                          <span>Plot ke Jadwal</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onEdit(item)}
                        className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg border border-slate-200 cursor-pointer"
                        title="Edit antrean"
                      >
                        <Edit className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(item)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg border border-slate-200 cursor-pointer"
                        title="Hapus antrean"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
