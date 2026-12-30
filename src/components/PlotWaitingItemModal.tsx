/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  CalendarPlus,
  CheckSquare,
  Square,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';
import type { Schedule, Unit, WaitingListItem } from '../types';
import { computeWaitingListProgress, formatYearMonthId } from '../lib/waitingListEngine';
import { inferEquipmentShortCategory } from '../lib/unitQuantity';
import { toWibDate } from '../lib/dateUtils';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';

interface PlotWaitingItemModalProps {
  item: WaitingListItem | null;
  schedules: Schedule[];
  units: Unit[];
  selectedDate: string;
  onConfirm: (payload: {
    item: WaitingListItem;
    selectedUnitItemIds: string[];
    targetStatus: 'Draft' | 'Scheduled';
    startDate: string;
  }) => void;
  onClose: () => void;
}

export default function PlotWaitingItemModal({
  item,
  schedules,
  units,
  selectedDate,
  onConfirm,
  onClose,
}: PlotWaitingItemModalProps) {
  const progress = useMemo(
    () => (item ? computeWaitingListProgress(item, schedules) : null),
    [item, schedules]
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetStatus, setTargetStatus] = useState<'Draft' | 'Scheduled'>('Draft');
  const [startDate, setStartDate] = useState<string>(selectedDate || toWibDate(new Date()));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const backdropProps = useBackdropDismiss(onClose, Boolean(item));

  useEffect(() => {
    if (!item || !progress) return;
    setSelectedIds(progress.unscheduledItems.map(u => u.id));
    setTargetStatus('Draft');
    setStartDate(item.preferred_date || selectedDate || toWibDate(new Date()));
    setErrorMsg(null);
  }, [item, selectedDate]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item || !progress) return null;

  const hasUnitList = (item.unit_items || []).length > 0;
  const unscheduled = progress.unscheduledItems;

  const toggleUnit = (uid: string) => {
    setErrorMsg(null);
    setSelectedIds(prev =>
      prev.includes(uid) ? prev.filter(id => id !== uid) : [...prev, uid]
    );
  };

  const selectAll = () => {
    setErrorMsg(null);
    setSelectedIds(unscheduled.map(u => u.id));
  };

  const clearAll = () => {
    setSelectedIds([]);
  };

  const selectedUnitQty = unscheduled
    .filter(u => selectedIds.includes(u.id))
    .reduce((sum, u) => sum + Math.max(1, Number(u.qty) || 1), 0);

  const handleProceed = () => {
    if (hasUnitList && unscheduled.length > 0 && selectedIds.length === 0) {
      setErrorMsg('Pilih minimal 1 unit yang mau dimasukkan ke jadwal.');
      return;
    }
    if (!startDate) {
      setErrorMsg('Pilih calon tanggal pelaksanaan terlebih dahulu.');
      return;
    }
    onConfirm({
      item,
      selectedUnitItemIds: selectedIds,
      targetStatus,
      startDate,
    });
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden my-auto"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-100 bg-emerald-50/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 bg-emerald-100 text-emerald-700 rounded-xl border border-emerald-200 shrink-0">
              <CalendarPlus className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-slate-800 text-sm leading-tight truncate">
                Plot ke Jadwal Kalender
              </h3>
              <p className="text-[11px] text-slate-600 font-semibold truncate mt-0.5">
                {item.client_name}
                {item.target_month ? ` • Target ${formatYearMonthId(item.target_month)}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-white rounded-xl cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          {errorMsg && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-center gap-2 font-semibold">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Unit Checklist (bisa dipecah multi-tanggal!) */}
          {hasUnitList && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-700">
                  Pilih Unit yang Di-plot ({selectedUnitQty} dari {progress.unscheduledUnits} unit)
                </span>
                <div className="flex items-center gap-2 text-[10.5px] font-bold">
                  <button
                    type="button"
                    onClick={selectAll}
                    className="text-emerald-700 hover:underline cursor-pointer"
                  >
                    Semua
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={clearAll}
                    className="text-slate-500 hover:underline cursor-pointer"
                  >
                    Kosongkan
                  </button>
                </div>
              </div>

              <p className="text-[10.5px] text-slate-500">
                Pecah beda hari? Cukup centang sebagian unit saja — sisanya tetap aman menunggu di
                Waiting List.
              </p>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-52 overflow-y-auto">
                {unscheduled.map(u => {
                  const checked = selectedIds.includes(u.id);
                  const cat = inferEquipmentShortCategory(u.name, undefined, units);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleUnit(u.id)}
                      className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                        checked ? 'bg-emerald-50/70' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {checked ? (
                          <CheckSquare className="h-4 w-4 text-emerald-600 shrink-0" />
                        ) : (
                          <Square className="h-4 w-4 text-slate-300 shrink-0" />
                        )}
                        <span className="text-xs font-bold text-slate-800 truncate">{u.name}</span>
                        {u.qty > 1 && (
                          <span className="text-[10px] font-extrabold font-mono bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200 shrink-0">
                            {u.qty} Unit
                          </span>
                        )}
                      </div>
                      {cat && (
                        <span
                          className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded border shrink-0 ${cat.badgeCls}`}
                        >
                          {cat.code}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Status Tujuan di Kalender */}
          <div className="space-y-1.5">
            <span className="text-xs font-extrabold text-slate-700 block">
              Masukkan ke Kalender Sebagai:
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTargetStatus('Draft')}
                className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                  targetStatus === 'Draft'
                    ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="text-xs font-extrabold block">📝 Draft (Disarankan)</span>
                <span
                  className={`text-[10px] block mt-0.5 ${
                    targetStatus === 'Draft' ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  Calon tanggal, belum fix
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTargetStatus('Scheduled')}
                className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                  targetStatus === 'Scheduled'
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                }`}
              >
                <span className="text-xs font-extrabold block">📅 Scheduled (Fix)</span>
                <span
                  className={`text-[10px] block mt-0.5 ${
                    targetStatus === 'Scheduled' ? 'text-blue-100' : 'text-slate-500'
                  }`}
                >
                  Langsung jadwal resmi
                </span>
              </button>
            </div>
          </div>

          {/* Calon Tanggal */}
          <div className="space-y-1">
            <label className="text-xs font-extrabold text-slate-700 block">
              Calon Tanggal Pelaksanaan
            </label>
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="w-full text-xs font-bold bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <p className="text-[10px] text-slate-400">
              Di langkah berikutnya, Form Jadwal terbuka otomatis terisi lengkap — tinggal pilih tim
              personel &amp; simpan.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-bold text-slate-600 hover:text-slate-800 bg-white px-4 py-2 rounded-xl border border-slate-200 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleProceed}
            className="text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl border border-emerald-700 flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <span>Lanjut ke Form Jadwal</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
