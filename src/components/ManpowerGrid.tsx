/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { User, ShieldCheck, Clock, CheckCircle2, AlertTriangle, AlertOctagon } from 'lucide-react';
import { Manpower, Schedule, ManpowerAbsence } from '../types';

interface ManpowerGridProps {
  manpowerList: Manpower[];
  schedules: Schedule[];
  absences: ManpowerAbsence[];
  selectedDate: string; // YYYY-MM-DD
}

function formatIndoDateShort(dateStr: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${days[dt.getDay()]}, ${d} ${months[m - 1]} ${y}`;
}

export default function ManpowerGrid({ manpowerList, schedules, absences = [], selectedDate }: ManpowerGridProps) {
  // Check ALL active bookings for a person on a specific date (detects double-booking!)
  const getBookings = (manId: string, dateStr: string): { clientName: string; isLead: boolean }[] => {
    const activeSchedules = schedules.filter(s => s.status !== 'Cancelled');
    return activeSchedules
      .filter(s => {
        const isBooked = s.lead_expert_id === manId || (s.support_ids || []).includes(manId);
        const endDate = s.end_date || s.start_date;
        const isOverlapping = Boolean(s.start_date) && dateStr >= s.start_date && dateStr <= endDate;
        return isBooked && isOverlapping;
      })
      .map(s => ({
        clientName: s.client_name,
        isLead: s.lead_expert_id === manId
      }));
  };

  // Sembunyikan personel nonaktif kecuali mereka sedang terplot/absen pada tanggal ini
  const visibleManpower = manpowerList.filter((person) => {
    if (person.status_aktif !== false) return true;
    const hasBooking = getBookings(person.id, selectedDate).length > 0;
    const hasAbsence = absences.some(a => a.manpower_id === person.id && a.date === selectedDate);
    return hasBooking || hasAbsence;
  });

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4">
        <div>
          <h3 className="font-bold text-slate-800 text-sm tracking-tight">Status Manpower & Direktori SKP</h3>
          <p className="text-xs text-slate-500">
            Status penugasan tim pada <span className="text-emerald-600 font-semibold">{formatIndoDateShort(selectedDate)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 sm:gap-2 text-[10px]">
          <span className="flex items-center gap-1.5 bg-rose-50 text-rose-600 px-2.5 py-1 rounded-full border border-rose-100 font-medium">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" /> Absen/Izin
          </span>
          <span className="flex items-center gap-1.5 bg-emerald-50 text-emerald-600 px-2.5 py-1 rounded-full border border-emerald-100 font-medium">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.5)]" /> Tersedia
          </span>
          <span className="flex items-center gap-1.5 bg-amber-50 text-amber-600 px-2.5 py-1 rounded-full border border-amber-100 font-medium">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> Bertugas
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[360px] overflow-y-auto pr-1">
        {visibleManpower.map((person) => {
          const bookings = getBookings(person.id, selectedDate);
          const isBooked = bookings.length > 0;
          const isDoubleBooked = bookings.length > 1;
          
          const dayAbsence = absences.find(a => a.manpower_id === person.id && a.date === selectedDate);
          const isAbsent = !!dayAbsence;
          const hasAbsentConflict = isAbsent && isBooked;
          const isExternal = person.kategori_tim === 'Eksternal' || person.status === 'external';
          const isInactive = person.status_aktif === false;

          return (
            <div
              key={person.id}
              className={`p-3 rounded-xl border transition-all ${
                hasAbsentConflict
                  ? 'bg-rose-50/70 border-rose-400 ring-1 ring-rose-300'
                  : isAbsent
                  ? 'bg-rose-50/15 border-rose-200 opacity-90 hover:opacity-100'
                  : isDoubleBooked
                  ? 'bg-orange-50/60 border-orange-300 ring-1 ring-orange-200'
                  : isBooked
                  ? 'bg-amber-50/30 border-amber-200 hover:border-amber-300'
                  : 'bg-slate-50/50 border-slate-200 hover:bg-slate-50/80 hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`p-1.5 rounded-lg border shrink-0 ${
                    hasAbsentConflict || isAbsent
                      ? 'bg-rose-100/60 border-rose-200 text-rose-700'
                      : isBooked 
                      ? 'bg-amber-100/40 border-amber-200 text-amber-700' 
                      : 'bg-emerald-100/40 border-emerald-200 text-emerald-700'
                  }`}>
                    <User className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-slate-800 text-xs truncate">{person.name}</span>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase border ${
                        !isExternal
                          ? 'bg-emerald-50 text-emerald-600 border-emerald-100' 
                          : 'bg-purple-50 text-purple-600 border-purple-100'
                      }`}>
                        {isExternal ? 'Eksternal' : 'Internal'}
                      </span>
                      {isInactive && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded uppercase border bg-slate-200 text-slate-600 border-slate-300">
                          Nonaktif
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-500 block mt-0.5 font-medium truncate">{person.role}</span>
                  </div>
                </div>

                {/* Booking status badge */}
                <div className="text-right shrink-0 flex flex-col items-end gap-1">
                  {hasAbsentConflict ? (
                    <span className="inline-flex items-center gap-1 text-[9px] font-black px-2 py-0.5 rounded border text-white bg-rose-600 border-rose-700 animate-pulse">
                      <AlertOctagon className="h-2.5 w-2.5" /> KONFLIK!
                    </span>
                  ) : isAbsent && dayAbsence ? (
                    <span className={`inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded border ${
                      dayAbsence.absence_type === 'Sakit'
                        ? 'text-rose-700 bg-rose-50 border-rose-200'
                        : dayAbsence.absence_type === 'Cuti'
                        ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
                        : 'text-amber-700 bg-amber-50 border-amber-200'
                    }`}>
                      <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse shrink-0" />
                      {dayAbsence.absence_type}
                    </span>
                  ) : isDoubleBooked ? (
                    <span className="inline-flex items-center gap-1 text-[9px] font-black text-orange-800 bg-orange-100 px-2 py-0.5 rounded border border-orange-300">
                      <AlertTriangle className="h-2.5 w-2.5" /> {bookings.length} Jadwal
                    </span>
                  ) : isBooked ? (
                    <span className="inline-flex items-center gap-1 text-[9px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                      <Clock className="h-2.5 w-2.5" /> Sibuk
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[9px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      <CheckCircle2 className="h-2.5 w-2.5" /> Ready
                    </span>
                  )}
                </div>
              </div>

              {/* SKP List */}
              <div className="mt-2.5 pt-2 border-t border-slate-100 flex flex-wrap gap-1 items-center">
                <span className="text-[9px] text-slate-400 mr-1 flex items-center gap-0.5 font-sans font-semibold uppercase tracking-wider">
                  <ShieldCheck className="h-3 w-3 text-amber-500" /> SKP:
                </span>
                {person.skp && person.skp.length > 0 ? (
                  person.skp.map((license) => (
                    <span
                      key={license}
                      className="text-[9px] bg-slate-100 text-slate-600 font-mono font-semibold px-2 py-0.5 rounded border border-slate-200"
                    >
                      {license}
                    </span>
                  ))
                ) : (
                  <span className="text-[9px] text-slate-400 italic">Tidak ada SKP</span>
                )}
              </div>

              {/* CRITICAL CONFLICT: Absent + Booked on same date */}
              {hasAbsentConflict && dayAbsence && (
                <div className="mt-2 text-[10px] px-2.5 py-2 rounded-lg border bg-rose-100 text-rose-900 border-rose-300 flex items-start gap-1.5 font-semibold">
                  <AlertOctagon className="h-3.5 w-3.5 text-rose-600 shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-black">PERHATIAN KONFLIK:</strong> Tercatat <strong>{dayAbsence.absence_type}</strong>
                    {dayAbsence.reason ? ` ("${dayAbsence.reason}")` : ''}, namun masih terplot di:{' '}
                    {bookings.map(b => `${b.isLead ? 'Lead' : 'Support'} "${b.clientName}"`).join(', ')}. Segera ganti personel!
                  </span>
                </div>
              )}

              {/* Leave detail if absent (without booking conflict) */}
              {!hasAbsentConflict && isAbsent && dayAbsence && (
                <div className={`mt-2 text-[10px] px-2.5 py-1.5 rounded-lg border flex items-start gap-1.5 font-medium ${
                  dayAbsence.absence_type === 'Sakit'
                    ? 'bg-rose-50/50 text-rose-800 border-rose-100'
                    : dayAbsence.absence_type === 'Cuti'
                    ? 'bg-indigo-50/50 text-indigo-800 border-indigo-100'
                    : 'bg-amber-50/50 text-amber-800 border-amber-100'
                }`}>
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-500 shrink-0 mt-0.5" />
                  <span>
                    Berhalangan hadir: <strong className="font-extrabold">{dayAbsence.absence_type}</strong>
                    {dayAbsence.reason ? ` - "${dayAbsence.reason}"` : ''}
                  </span>
                </div>
              )}

              {/* Assignment details (supports single or double-booked multiple schedules) */}
              {!hasAbsentConflict && isBooked && (
                <div className="mt-2 space-y-1">
                  {bookings.map((b, bIdx) => (
                    <div
                      key={bIdx}
                      className={`text-[10px] px-2.5 py-1.5 rounded-lg border flex items-start gap-1.5 font-medium ${
                        isDoubleBooked
                          ? 'bg-orange-50 text-orange-900 border-orange-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      <AlertTriangle className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${isDoubleBooked ? 'text-orange-500' : 'text-amber-500'}`} />
                      <span className="truncate">
                        {isDoubleBooked ? `[Dobel #${bIdx + 1}] ` : ''}
                        {b.isLead ? 'Lead Expert' : 'Support'} di <strong className="font-bold">"{b.clientName}"</strong>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
