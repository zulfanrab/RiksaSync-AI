/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { Copy, Check, Calendar, Smartphone, Info, Send, Clock, ExternalLink, ClipboardCheck } from 'lucide-react';
import { Schedule, Manpower, Unit, ManpowerAbsence } from '../types';
import { toWibDate } from '../lib/dateUtils';
import { formatDailyRecapWhatsapp } from '../lib/inspectionReport';

interface WhatsappDispatcherProps {
  schedules: Schedule[];
  units: Unit[];
  manpowerList: Manpower[];
  absences: ManpowerAbsence[];
  selectedDate: string; // YYYY-MM-DD
}

function parseLocalYmd(dateStr: string): Date {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return new Date();
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export default function WhatsappDispatcher({
  schedules,
  units,
  manpowerList,
  absences = [],
  selectedDate
}: WhatsappDispatcherProps) {
  const [activeTab, setActiveTab] = useState<'today' | 'weekly' | 'report'>('today');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [previewText, setPreviewText] = useState('');
  const [isCopied, setIsCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const getSchedulesForDay = (dateStr: string): Schedule[] => {
    return schedules.filter(s => {
      const endDate = s.end_date || s.start_date;
      return Boolean(s.start_date) && dateStr >= s.start_date && dateStr <= endDate;
    });
  };

  const getWeekDays = (dateStr: string): Date[] => {
    const date = parseLocalYmd(dateStr);
    const day = date.getDay(); // 0 is Sunday, 1 is Monday...
    const diffToMonday = date.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(date.getFullYear(), date.getMonth(), diffToMonday);
    
    const week: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const nextDay = new Date(monday);
      nextDay.setDate(monday.getDate() + i);
      week.push(nextDay);
    }
    return week;
  };

  const formatIndonesianDate = (dateStr: string): string => {
    const d = parseLocalYmd(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const months = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
    ];
    return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  };

  const formatIndonesianShortDate = (d: Date, includeYear = false): string => {
    const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
      'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'
    ];
    return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]}${includeYear ? ` ${d.getFullYear()}` : ''}`;
  };

  const formatDateString = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const formatDispatchTime = (s: Schedule): string => {
    const isUntil = Boolean(s.is_until_finished);

    if (s.start_time && (isUntil || !s.end_time)) {
      return `${s.start_time} WIB - Selesai`;
    }
    if (s.start_time && s.end_time) {
      return `${s.start_time} - ${s.end_time} WIB`;
    }
    if (isUntil) {
      return 'Sampai Selesai';
    }
    if (s.end_time) {
      return `s.d. ${s.end_time} WIB`;
    }
    return '09:00 WIB - Selesai';
  };

  const getTeamNamesForSchedule = (s: Schedule): string[] => {
    const lead = !s.hide_lead_expert ? manpowerList.find(m => m.id === s.lead_expert_id) : undefined;
    const supports = (s.support_ids || [])
      .map(sid => manpowerList.find(m => m.id === sid)?.name || (sid.startsWith('vendor:') ? `${sid.substring(7)} (Vendor)` : null))
      .filter(Boolean) as string[];

    const teamMembers: string[] = [];
    if (lead) teamMembers.push(`${lead.name} (Lead)`);
    supports.forEach(name => teamMembers.push(name));
    return teamMembers;
  };

  const generateTodayText = (): string => {
    const daySchedules = getSchedulesForDay(selectedDate);
    const dayAbsences = absences.filter(a => a.date === selectedDate);
    const isActuallyToday = selectedDate === toWibDate(new Date());
    
    let text = isActuallyToday
      ? `*AGENDA TIM - HARI INI*\n`
      : `*AGENDA TIM OPERASIONAL*\n`;
    text += `📅 ${formatIndonesianDate(selectedDate)}\n`;
    text += `━━━━━━━━━━━━━━━━━━\n\n`;

    if (daySchedules.length === 0) {
      text += `*Status Tim: Standby Operasional*\n`;
      text += `• Tidak ada agenda lapangan terjadwal pada tanggal ini. Seluruh tim standby di kantor.\n\n`;
    } else {
      daySchedules.forEach((s, idx) => {
        const agendaLabel = s.agenda_type === 'Lainnya' 
          ? (s.manual_agenda || 'Lainnya') 
          : s.agenda_type || 'Riksa Uji';

        const statusLabel = s.status === 'Draft' ? 'DRAFT' : s.status === 'Scheduled' ? 'TERJADWAL' : s.status === 'Completed' ? 'SELESAI' : 'BATAL';

        const isRiksa = !s.agenda_type || s.agenda_type === 'Riksa Uji';
        const targetLabel = isRiksa ? 'Klien' : 'Tujuan/Instansi';
        text += `*${idx + 1}. [${statusLabel}] ${targetLabel}: ${s.client_name}*\n`;
        text += `• Kegiatan: ${agendaLabel}\n`;
        
        // Time (Format WIB & Sampai Selesai yang presisi tanpa '--:--')
        const timeStr = formatDispatchTime(s);
        text += `• Jam: ${timeStr}\n`;

        // PIC Klien
        const picContact = s.pic_name 
          ? `${s.pic_name}${s.pic_phone ? ` (${s.pic_phone})` : ''}` 
          : 'Belum ditentukan';
        text += `• ${isRiksa ? 'PIC Klien' : 'PIC/Penanggung Jawab'}: ${picContact}\n`;

        // Location (location fallback ke client_address)
        const loc = s.location || s.client_address;
        if (loc) {
          text += `• Lokasi: ${loc}\n`;
        }

        // Personnel (Combine Lead, Supports & Vendor, no SKP)
        const teamMembers = getTeamNamesForSchedule(s);
        const teamStr = teamMembers.length > 0 ? teamMembers.join(', ') : 'Belum ditentukan';
        text += `• ${isRiksa ? 'Tim Eksekusi' : 'Tim Penugasan'}: ${teamStr}\n`;

        // Unit descriptions if any
        if (s.unit_descriptions && s.unit_descriptions.length > 0) {
          text += `• Detail / Daftar Alat:\n`;
          s.unit_descriptions.forEach(desc => {
            text += `   - ${desc}\n`;
          });
        } else if (s.unit_ids && s.unit_ids.length > 0) {
          const matchedUnits = s.unit_ids
            .map(uid => units.find(u => u.id === uid)?.unit_name)
            .filter(Boolean);
          if (matchedUnits.length > 0) {
            text += `• Detail / Daftar Alat:\n`;
            matchedUnits.forEach(u => {
              text += `   - ${u}\n`;
            });
          }
        }
        text += `\n`;
      });
    }

    // Absences Section
    if (dayAbsences.length > 0) {
      text += `*Berhalangan Hadir / Absen:*\n`;
      dayAbsences.forEach(abs => {
        const person = manpowerList.find(m => m.id === abs.manpower_id);
        const reasonStr = abs.reason ? ` (${abs.reason})` : '';
        text += `• ${person?.name || 'Staf'} (${abs.absence_type}${reasonStr})\n`;
      });
      text += `\n`;
    }

    if (daySchedules.length > 0) {
      text += `_Note: Tim lapangan jangan lupa bawa kelengkapan peralatan uji. Silakan hubungi PIC Klien sebelum meluncur ke lokasi._\n\n`;
    }
    text += `_made by: AksaraSyncAI (Developed by IT)_`;
    
    return text;
  };

  const generateWeeklyText = (): string => {
    const weekDays = getWeekDays(selectedDate);

    let text = `*REKAP JADWAL MINGGUAN*\n`;
    text += `📅 Periode: *${formatIndonesianShortDate(weekDays[0])}* s/d *${formatIndonesianShortDate(weekDays[6], true)}*\n`;
    text += `━━━━━━━━━━━━━━━━━━\n\n`;

    let activeDaysCount = 0;

    weekDays.forEach((day) => {
      const dateStr = formatDateString(day);
      const daySchedules = getSchedulesForDay(dateStr);
      const dayAbsences = absences.filter(a => a.date === dateStr);
      
      if (daySchedules.length > 0 || dayAbsences.length > 0) {
        activeDaysCount++;
        
        const indonesianMonths = [
          'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
          'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
        ];
        const indonesianDays = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const dayLabel = `*${indonesianDays[day.getDay()]}, ${day.getDate()} ${indonesianMonths[day.getMonth()]} ${day.getFullYear()}*`;
        
        text += `${dayLabel}\n`;
        
        daySchedules.forEach((s) => {
          const agendaLabel = s.agenda_type === 'Lainnya' ? (s.manual_agenda || 'Lainnya') : s.agenda_type || 'Riksa Uji';
          const timeStr = formatDispatchTime(s);
          const teamMembers = getTeamNamesForSchedule(s);
          const teamDisplay = teamMembers.length > 0 ? teamMembers.join(', ') : 'Belum Ditugaskan';
          const statusLabel = s.status === 'Draft' ? 'DRAFT' : s.status === 'Scheduled' ? 'TERJADWAL' : s.status === 'Completed' ? 'SELESAI' : 'BATAL';
          
          text += `• [${statusLabel}] [${agendaLabel}] ${s.client_name} | Jam: ${timeStr} | Tim: ${teamDisplay}\n`;
        });

        if (dayAbsences.length > 0) {
          const absSummary = dayAbsences.map(abs => {
            const person = manpowerList.find(m => m.id === abs.manpower_id);
            return `${person?.name || 'Staf'} (${abs.absence_type})`;
          }).join(', ');
          text += `• 🚫 Absen/Izin: ${absSummary}\n`;
        }
        text += `\n`;
      }
    });

    if (activeDaysCount === 0) {
      text += `Tidak ada agenda pada minggu ini. Seluruh tim standby.\n\n`;
    }

    text += `_made by: AksaraSyncAI (Developed by IT)_`;

    return text;
  };

  useEffect(() => {
    if (activeTab === 'today') {
      setPreviewText(generateTodayText());
    } else if (activeTab === 'weekly') {
      setPreviewText(generateWeeklyText());
    } else {
      setPreviewText(formatDailyRecapWhatsapp(schedules, manpowerList, units, selectedDate, onlyIssues));
    }
  }, [activeTab, onlyIssues, selectedDate, schedules, absences, manpowerList, units]);

  const handleCopy = async () => {
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(previewText);
        copied = true;
      }
    } catch (err) {
      console.warn('navigator.clipboard failed, trying fallback:', err);
    }

    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = previewText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (e) {
        console.error('Failed to copy text:', e);
      }
    }

    if (copied) {
      setIsCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setIsCopied(false), 2000);
    }
  };

  const handleOpenWhatsApp = () => {
    const waUrl = `https://wa.me/?text=${encodeURIComponent(previewText)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div id="whatsapp-dispatcher-card" className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
      {/* Title & Badge */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="bg-emerald-50 p-2 rounded-lg border border-emerald-100 text-emerald-600">
            <Smartphone className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-bold text-slate-800 text-sm tracking-tight">WhatsApp Dispatcher</h3>
            <p className="text-[11px] text-slate-500">Kirim format rekap jadwal operasional secara instan</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-100">
          <Send className="h-2.5 w-2.5" /> WA Ready
        </span>
      </div>

      {/* Button Toggles */}
      <div className="flex gap-1.5 p-1 bg-slate-100 rounded-xl">
        <button
          onClick={() => setActiveTab('today')}
          className={`flex-1 flex items-center justify-center gap-1 py-2 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
            activeTab === 'today'
              ? 'bg-white text-slate-800 shadow-sm'
              : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50/50'
          }`}
        >
          <Clock className="h-3.5 w-3.5" />
          Hari Ini
        </button>
        <button
          onClick={() => setActiveTab('weekly')}
          className={`flex-1 flex items-center justify-center gap-1 py-2 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
            activeTab === 'weekly'
              ? 'bg-white text-slate-800 shadow-sm'
              : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50/50'
          }`}
        >
          <Calendar className="h-3.5 w-3.5" />
          Mingguan
        </button>
        <button
          onClick={() => setActiveTab('report')}
          className={`flex-1 flex items-center justify-center gap-1 py-2 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
            activeTab === 'report'
              ? 'bg-white text-emerald-700 shadow-sm'
              : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50/50'
          }`}
        >
          <ClipboardCheck className="h-3.5 w-3.5" />
          Hasil Riksa
        </button>
      </div>

      {/* Info Context */}
      <div className="space-y-2">
        <div className="flex items-start gap-2 text-[10px] text-slate-500 bg-slate-50 p-2.5 rounded-xl border border-slate-100 font-medium">
          <Info className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
          <p>
            {activeTab === 'today'
              ? `Menghasilkan rekap agenda berangkat untuk tanggal ${formatIndonesianDate(selectedDate)}.`
              : activeTab === 'weekly'
                ? `Menghasilkan rekap mingguan dari Senin s.d. Minggu yang berisi rekap hari-demi-hari.`
                : `Rekap hasil pemeriksaan, progres unit, kendala & pengondisian Ajay untuk ${formatIndonesianDate(selectedDate)}.`}
          </p>
        </div>

        {activeTab === 'report' && (
          <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-amber-800 bg-amber-50/80 border border-amber-200 rounded-xl px-3 py-1.5 cursor-pointer w-full">
            <input
              type="checkbox"
              checked={onlyIssues}
              onChange={e => setOnlyIssues(e.target.checked)}
              className="rounded text-amber-600 focus:ring-amber-500 h-3.5 w-3.5 cursor-pointer"
            />
            <span>Tampilkan hanya yang ada kendala / tertunda (atensi Ajay)</span>
          </label>
        )}
      </div>

      {/* Text Preview Box */}
      <div className="space-y-1">
        <div className="flex justify-between items-center px-1">
          <label className="text-[10px] uppercase font-bold tracking-wider text-slate-400">Pratinjau Pesan WA</label>
          <span className="text-[10px] font-mono text-slate-400">format markdown (*bold*, _italic_)</span>
        </div>
        <div className="relative">
          <textarea
            value={previewText}
            readOnly
            className="w-full h-44 p-3 bg-slate-900 text-emerald-400 font-mono text-[10px] rounded-xl border border-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500 resize-none leading-relaxed"
          />
          <div className="absolute top-2 right-2 flex items-center gap-1.5">
            <span className="text-[8px] uppercase tracking-widest font-extrabold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              {activeTab === 'today' ? 'Harian' : activeTab === 'weekly' ? 'Mingguan' : 'Hasil Riksa'}
            </span>
          </div>
        </div>
      </div>

      {/* Copy & Direct WhatsApp Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <motion.button
          whileTap={{ scale: 0.98 }}
          onClick={handleCopy}
          className={`w-full flex items-center justify-center gap-2 font-bold text-xs py-2.5 rounded-xl shadow-md transition-all active:scale-95 cursor-pointer ${
            isCopied
              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
              : 'bg-green-500 text-white hover:bg-green-600'
          }`}
        >
          {isCopied ? (
            <>
              <Check className="h-4 w-4 text-white" />
              <span>Berhasil Disalin!</span>
            </>
          ) : (
            <>
              <Copy className="h-4 w-4" />
              <span>Salin untuk WA</span>
            </>
          )}
        </motion.button>
        <button
          type="button"
          onClick={handleOpenWhatsApp}
          className="w-full flex items-center justify-center gap-2 font-bold text-xs py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-all active:scale-95 cursor-pointer"
        >
          <ExternalLink className="h-4 w-4 text-emerald-600" />
          <span>Kirim ke WhatsApp</span>
        </button>
      </div>
    </div>
  );
}
