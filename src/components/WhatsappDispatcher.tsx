/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion } from 'motion/react';
import {
  Copy,
  Check,
  Calendar,
  Smartphone,
  Info,
  Send,
  Clock,
  ExternalLink,
  ClipboardCheck,
  CalendarDays,
  ListChecks,
} from 'lucide-react';
import { Schedule, Manpower, Unit, ManpowerAbsence } from '../types';
import { toWibDate } from '../lib/dateUtils';
import {
  SCHEDULE_CATEGORIES,
  filterSchedulesByPeriod,
  formatPeriodTechnicalRecapWhatsapp,
  getCustomAgendaLabel,
  getDayIndexLabel,
  normalizeScheduleCategory,
  type ReportCategoryFilter,
  type ScheduleCategory,
} from '../lib/inspectionReport';

const WA_REPORT_FILTER_KEY = 'riksasync_wa_report_filter_v1';

interface PersistedReportFilter {
  categories: ScheduleCategory[];
  customLainnyaLabels: string[] | null;
}

function readPersistedReportFilter(): PersistedReportFilter {
  try {
    const raw = localStorage.getItem(WA_REPORT_FILTER_KEY);
    if (!raw) return { categories: ['Riksa Uji'], customLainnyaLabels: null };
    const parsed = JSON.parse(raw);
    const validCats = Array.isArray(parsed?.categories)
      ? parsed.categories.filter((c: unknown): c is ScheduleCategory =>
          SCHEDULE_CATEGORIES.includes(c as ScheduleCategory)
        )
      : [];
    const customLabels = Array.isArray(parsed?.customLainnyaLabels)
      ? parsed.customLainnyaLabels.filter((x: unknown): x is string => typeof x === 'string')
      : null;
    return {
      categories: validCats.length > 0 ? validCats : ['Riksa Uji'],
      customLainnyaLabels: customLabels,
    };
  } catch {
    return { categories: ['Riksa Uji'], customLainnyaLabels: null };
  }
}

interface WhatsappDispatcherProps {
  schedules: Schedule[];
  units: Unit[];
  manpowerList: Manpower[];
  absences: ManpowerAbsence[];
  selectedDate: string; // YYYY-MM-DD
}

type DispatcherCategory = 'schedule' | 'technical';
type SchedulePeriodMode = 'detailed' | 'daily_compact' | 'weekly' | 'monthly';
type TechnicalPeriodMode = 'daily' | 'weekly' | 'monthly';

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
  selectedDate,
}: WhatsappDispatcherProps) {
  const [category, setCategory] = useState<DispatcherCategory>('schedule');
  const [scheduleMode, setScheduleMode] = useState<SchedulePeriodMode>('detailed');
  const [techMode, setTechMode] = useState<TechnicalPeriodMode>('daily');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [reportFilter, setReportFilter] = useState<PersistedReportFilter>(readPersistedReportFilter);
  const [previewText, setPreviewText] = useState('');
  const [isCopied, setIsCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(WA_REPORT_FILTER_KEY, JSON.stringify(reportFilter));
    } catch {
      // Abaikan jika penyimpanan lokal penuh / dibatasi
    }
  }, [reportFilter]);

  const periodSchedulesForReport = useMemo(
    () => filterSchedulesByPeriod(schedules, selectedDate, techMode),
    [schedules, selectedDate, techMode]
  );

  const lainnyaSubOptions = useMemo(() => {
    const counts = new Map<string, number>();
    periodSchedulesForReport.forEach(s => {
      if (normalizeScheduleCategory(s.agenda_type) !== 'Lainnya') return;
      const label = getCustomAgendaLabel(s);
      counts.set(label, (counts.get(label) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [periodSchedulesForReport]);

  const categoryCounts = useMemo(() => {
    const map: Record<ScheduleCategory, number> = {
      'Riksa Uji': 0,
      Meeting: 0,
      Survey: 0,
      Lainnya: 0,
    };
    periodSchedulesForReport.forEach(s => {
      map[normalizeScheduleCategory(s.agenda_type)] += 1;
    });
    return map;
  }, [periodSchedulesForReport]);

  const toggleReportCategory = (cat: ScheduleCategory) => {
    setReportFilter(prev => {
      const exists = prev.categories.includes(cat);
      const nextCategories = exists
        ? prev.categories.filter(c => c !== cat)
        : [...prev.categories, cat];
      return {
        categories: nextCategories,
        customLainnyaLabels: cat === 'Lainnya' && !exists ? null : prev.customLainnyaLabels,
      };
    });
  };

  const toggleLainnyaSubLabel = (label: string) => {
    setReportFilter(prev => {
      const allLabels = lainnyaSubOptions.map(o => o.label);
      const current = prev.customLainnyaLabels === null ? allLabels : prev.customLainnyaLabels;
      const next = current.includes(label)
        ? current.filter(item => item !== label)
        : [...current, label];
      const allSelected = allLabels.length > 0 && allLabels.every(l => next.includes(l));
      return {
        ...prev,
        categories: prev.categories.includes('Lainnya')
          ? prev.categories
          : [...prev.categories, 'Lainnya'],
        customLainnyaLabels: allSelected ? null : next,
      };
    });
  };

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
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
    ];
    return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  };

  const formatIndonesianShortDate = (d: Date, includeYear = false): string => {
    const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
      'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des',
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
      .map(
        sid =>
          manpowerList.find(m => m.id === sid)?.name ||
          (sid.startsWith('vendor:') ? `${sid.substring(7)} (Vendor)` : null)
      )
      .filter(Boolean) as string[];

    const teamMembers: string[] = [];
    if (lead) teamMembers.push(`${lead.name} (Lead)`);
    supports.forEach(name => teamMembers.push(name));
    return teamMembers;
  };

  const getUnitSummaryInline = (s: Schedule): string => {
    if (s.unit_descriptions && s.unit_descriptions.length > 0) {
      return s.unit_descriptions.join(', ');
    }
    if (s.unit_ids && s.unit_ids.length > 0) {
      return s.unit_ids
        .map(uid => units.find(u => u.id === uid)?.unit_name)
        .filter(Boolean)
        .join(', ');
    }
    return '';
  };

  const generateTodayDetailedText = (): string => {
    const daySchedules = getSchedulesForDay(selectedDate);
    const dayAbsences = absences.filter(a => a.date === selectedDate);
    const isActuallyToday = selectedDate === toWibDate(new Date());

    let text = isActuallyToday ? `*AGENDA TIM - HARI INI*\n` : `*AGENDA TIM OPERASIONAL*\n`;
    text += `📅 ${formatIndonesianDate(selectedDate)}\n`;
    text += `━━━━━━━━━━━━━━━━━━\n\n`;

    if (daySchedules.length === 0) {
      text += `*Status Tim: Standby Operasional*\n`;
      text += `• Tidak ada agenda lapangan terjadwal pada tanggal ini. Seluruh tim standby di kantor.\n\n`;
    } else {
      daySchedules.forEach((s, idx) => {
        const agendaLabel =
          s.agenda_type === 'Lainnya' ? s.manual_agenda || 'Lainnya' : s.agenda_type || 'Riksa Uji';

        const statusLabel =
          s.status === 'Draft'
            ? 'DRAFT'
            : s.status === 'Scheduled'
              ? 'TERJADWAL'
              : s.status === 'Completed'
                ? 'SELESAI'
                : 'BATAL';

        const isRiksa = !s.agenda_type || s.agenda_type === 'Riksa Uji';
        const targetLabel = isRiksa ? 'Klien' : 'Tujuan/Instansi';
        const dayTag = getDayIndexLabel(s, selectedDate);
        text += `*${idx + 1}. [${statusLabel}${dayTag ? ` · ${dayTag}` : ''}] ${targetLabel}: ${s.client_name}*\n`;
        text += `• Kegiatan: ${agendaLabel}\n`;
        text += `• Jam: ${formatDispatchTime(s)}\n`;

        const picContact = s.pic_name
          ? `${s.pic_name}${s.pic_phone ? ` (${s.pic_phone})` : ''}`
          : 'Belum ditentukan';
        text += `• ${isRiksa ? 'PIC Klien' : 'PIC/Penanggung Jawab'}: ${picContact}\n`;

        const loc = s.location || s.client_address;
        if (loc) {
          text += `• Lokasi: ${loc}\n`;
        }

        const teamMembers = getTeamNamesForSchedule(s);
        const teamStr = teamMembers.length > 0 ? teamMembers.join(', ') : 'Belum ditentukan';
        text += `• ${isRiksa ? 'Tim Eksekusi' : 'Tim Penugasan'}: ${teamStr}\n`;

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

  const generateTodayCompactText = (): string => {
    const daySchedules = getSchedulesForDay(selectedDate);
    const dayAbsences = absences.filter(a => a.date === selectedDate);

    let text = `*REKAP AGENDA HARIAN (${daySchedules.length} KEGIATAN)*\n`;
    text += `📅 ${formatIndonesianDate(selectedDate)}\n`;
    text += `━━━━━━━━━━━━━━━━━━\n\n`;

    if (daySchedules.length === 0) {
      text += `• Tidak ada agenda lapangan. Seluruh tim standby di kantor.\n\n`;
    } else {
      daySchedules.forEach((s, idx) => {
        const agendaLabel =
          s.agenda_type === 'Lainnya' ? s.manual_agenda || 'Lainnya' : s.agenda_type || 'Riksa Uji';
        const statusIcon =
          s.status === 'Completed' ? '✅' : s.status === 'Cancelled' ? '❌' : s.status === 'Draft' ? '📝' : '📌';
        const dayTag = getDayIndexLabel(s, selectedDate);
        const teamStr = getTeamNamesForSchedule(s).join(', ') || 'Belum ditentukan';
        const unitInline = getUnitSummaryInline(s);
        text += `${idx + 1}. ${statusIcon} *${s.client_name}* [${agendaLabel}${dayTag ? ` · ${dayTag}` : ''}]\n`;
        text += `   🕒 ${formatDispatchTime(s)} | 👥 ${teamStr}${unitInline ? ` | ⚙️ ${unitInline}` : ''}\n`;
      });
      text += `\n`;
    }

    if (dayAbsences.length > 0) {
      const absList = dayAbsences
        .map(abs => {
          const person = manpowerList.find(m => m.id === abs.manpower_id);
          return `${person?.name || 'Staf'} (${abs.absence_type})`;
        })
        .join(', ');
      text += `🚫 Absen/Izin: ${absList}\n\n`;
    }

    text += `_made by: AksaraSyncAI_`;
    return text;
  };

  const generateWeeklyText = (): string => {
    const weekDays = getWeekDays(selectedDate);

    let text = `*REKAP JADWAL MINGGUAN*\n`;
    text += `📅 Periode: *${formatIndonesianShortDate(weekDays[0])}* s/d *${formatIndonesianShortDate(weekDays[6], true)}*\n`;
    text += `━━━━━━━━━━━━━━━━━━\n\n`;

    let activeDaysCount = 0;

    weekDays.forEach(day => {
      const dateStr = formatDateString(day);
      const daySchedules = getSchedulesForDay(dateStr);
      const dayAbsences = absences.filter(a => a.date === dateStr);

      if (daySchedules.length > 0 || dayAbsences.length > 0) {
        activeDaysCount++;

        const indonesianMonths = [
          'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
          'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
        ];
        const indonesianDays = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const dayLabel = `*${indonesianDays[day.getDay()]}, ${day.getDate()} ${indonesianMonths[day.getMonth()]} ${day.getFullYear()}*`;

        text += `${dayLabel}\n`;

        daySchedules.forEach(s => {
          const agendaLabel =
            s.agenda_type === 'Lainnya' ? s.manual_agenda || 'Lainnya' : s.agenda_type || 'Riksa Uji';
          const timeStr = formatDispatchTime(s);
          const teamMembers = getTeamNamesForSchedule(s);
          const teamDisplay = teamMembers.length > 0 ? teamMembers.join(', ') : 'Belum Ditugaskan';
          const statusLabel =
            s.status === 'Draft'
              ? 'DRAFT'
              : s.status === 'Scheduled'
                ? 'TERJADWAL'
                : s.status === 'Completed'
                  ? 'SELESAI'
                  : 'BATAL';

          text += `• [${statusLabel}] [${agendaLabel}] ${s.client_name} | Jam: ${timeStr} | Tim: ${teamDisplay}\n`;
        });

        if (dayAbsences.length > 0) {
          const absSummary = dayAbsences
            .map(abs => {
              const person = manpowerList.find(m => m.id === abs.manpower_id);
              return `${person?.name || 'Staf'} (${abs.absence_type})`;
            })
            .join(', ');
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

  const generateMonthlyText = (): string => {
    const base = parseLocalYmd(selectedDate);
    const year = base.getFullYear();
    const month = base.getMonth();
    const months = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
    ];
    const firstDayStr = formatDateString(new Date(year, month, 1));
    const lastDayStr = formatDateString(new Date(year, month + 1, 0));

    const monthSchedules = schedules
      .filter(s => {
        if (!s.start_date) return false;
        const endDate = s.end_date || s.start_date;
        return s.start_date <= lastDayStr && endDate >= firstDayStr;
      })
      .sort((a, b) => a.start_date.localeCompare(b.start_date));

    const completedCount = monthSchedules.filter(s => s.status === 'Completed').length;
    const scheduledCount = monthSchedules.filter(s => s.status === 'Scheduled').length;
    const draftCount = monthSchedules.filter(s => s.status === 'Draft').length;

    let text = `*REKAP JADWAL BULANAN*\n`;
    text += `📅 Bulan: *${months[month]} ${year}*\n`;
    text += `━━━━━━━━━━━━━━━━━━\n\n`;

    if (monthSchedules.length === 0) {
      text += `Tidak ada agenda operasional tercatat pada bulan ini.\n\n_made by: AksaraSyncAI_`;
      return text;
    }

    text += `📊 Total: *${monthSchedules.length} Agenda* (✅ ${completedCount} Selesai | 📌 ${scheduledCount} Terjadwal | 📝 ${draftCount} Draft)\n\n`;

    monthSchedules.forEach((s, idx) => {
      const agendaLabel =
        s.agenda_type === 'Lainnya' ? s.manual_agenda || 'Lainnya' : s.agenda_type || 'Riksa Uji';
      const statusIcon =
        s.status === 'Completed' ? '✅' : s.status === 'Cancelled' ? '❌' : s.status === 'Draft' ? '📝' : '📌';
      const dateSpan =
        s.end_date && s.end_date > s.start_date
          ? `${s.start_date.slice(8, 10)}–${s.end_date.slice(8, 10)}/${s.start_date.slice(5, 7)}`
          : `${s.start_date.slice(8, 10)}/${s.start_date.slice(5, 7)}`;
      const teamDisplay = getTeamNamesForSchedule(s).join(', ') || 'Belum Ditugaskan';
      const unitInline = getUnitSummaryInline(s);

      text += `${idx + 1}. ${statusIcon} [${dateSpan}] *${s.client_name}* (${agendaLabel})\n`;
      text += `   👥 ${teamDisplay}${unitInline ? ` | ⚙️ ${unitInline}` : ''}\n`;
    });

    text += `\n_made by: AksaraSyncAI_`;
    return text;
  };

  useEffect(() => {
    if (category === 'technical') {
      const activeFilter: ReportCategoryFilter = {
        categories: reportFilter.categories,
        customLainnyaLabels: reportFilter.customLainnyaLabels,
      };
      setPreviewText(
        formatPeriodTechnicalRecapWhatsapp(
          schedules,
          manpowerList,
          units,
          selectedDate,
          techMode,
          onlyIssues,
          activeFilter
        )
      );
      return;
    }

    if (scheduleMode === 'detailed') {
      setPreviewText(generateTodayDetailedText());
    } else if (scheduleMode === 'daily_compact') {
      setPreviewText(generateTodayCompactText());
    } else if (scheduleMode === 'weekly') {
      setPreviewText(generateWeeklyText());
    } else {
      setPreviewText(generateMonthlyText());
    }
  }, [
    category,
    scheduleMode,
    techMode,
    onlyIssues,
    reportFilter,
    selectedDate,
    schedules,
    absences,
    manpowerList,
    units,
  ]);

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

  const reportFilterBadge =
    reportFilter.categories.length === 0
      ? 'Kosong'
      : reportFilter.categories.length === SCHEDULE_CATEGORIES.length &&
          reportFilter.customLainnyaLabels === null
        ? 'Semua'
        : reportFilter.categories.length === 1
          ? reportFilter.categories[0]
          : `${reportFilter.categories.length} Jenis`;

  const activeBadgeLabel =
    category === 'technical'
      ? `${reportFilterBadge} · ${techMode === 'daily' ? 'Harian' : techMode === 'weekly' ? 'Mingguan' : 'Bulanan'}`
      : scheduleMode === 'detailed'
        ? 'Rinci'
        : scheduleMode === 'daily_compact'
          ? 'Harian'
          : scheduleMode === 'weekly'
            ? 'Mingguan'
            : 'Bulanan';

  return (
    <div id="whatsapp-dispatcher-card" className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3.5">
      {/* Title & Badge */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="bg-emerald-50 p-2 rounded-lg border border-emerald-100 text-emerald-600">
            <Smartphone className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-bold text-slate-800 text-sm tracking-tight">WhatsApp Dispatcher</h3>
            <p className="text-[11px] text-slate-500">Rekap jadwal operasional &amp; laporan hasil kegiatan</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-100 shrink-0">
          <Send className="h-2.5 w-2.5" /> Siap WA
        </span>
      </div>

      {/* Category Switch: Jadwal Operasional vs Laporan Hasil */}
      <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
        <button
          type="button"
          onClick={() => setCategory('schedule')}
          className={`flex items-center justify-center gap-1.5 py-2 text-[11px] font-extrabold rounded-lg transition-all cursor-pointer ${
            category === 'schedule'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-white/60'
          }`}
        >
          <CalendarDays className="h-3.5 w-3.5" />
          <span>Jadwal Operasional</span>
        </button>
        <button
          type="button"
          onClick={() => setCategory('technical')}
          className={`flex items-center justify-center gap-1.5 py-2 text-[11px] font-extrabold rounded-lg transition-all cursor-pointer ${
            category === 'technical'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-white/60'
          }`}
        >
          <ClipboardCheck className="h-3.5 w-3.5" />
          <span>Laporan Hasil</span>
        </button>
      </div>

      {/* Sub-mode Period Toggles */}
      {category === 'schedule' ? (
        <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100/80 rounded-xl">
          {[
            { id: 'detailed' as const, label: 'Rinci', icon: ListChecks },
            { id: 'daily_compact' as const, label: 'Harian', icon: Clock },
            { id: 'weekly' as const, label: 'Mingguan', icon: Calendar },
            { id: 'monthly' as const, label: 'Bulanan', icon: CalendarDays },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setScheduleMode(tab.id)}
              className={`flex items-center justify-center gap-1 py-1.5 text-[10px] font-bold rounded-lg transition-all cursor-pointer ${
                scheduleMode === tab.id
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <tab.icon className="h-3 w-3 shrink-0" />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1 p-1 bg-indigo-50/70 rounded-xl border border-indigo-100">
            {[
              { id: 'daily' as const, label: 'Harian' },
              { id: 'weekly' as const, label: 'Mingguan' },
              { id: 'monthly' as const, label: 'Bulanan' },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTechMode(tab.id)}
                className={`py-1.5 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                  techMode === tab.id
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-indigo-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Filter Jenis Kegiatan (diingat per perangkat) */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[10px] font-extrabold text-slate-600 uppercase tracking-wider">
                Pilih Jenis Kegiatan
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setReportFilter({ categories: ['Riksa Uji'], customLainnyaLabels: null })}
                  className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white hover:bg-emerald-50 text-emerald-700 border border-slate-200 cursor-pointer"
                >
                  Riksa Uji Saja
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setReportFilter({ categories: [...SCHEDULE_CATEGORIES], customLainnyaLabels: null })
                  }
                  className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 cursor-pointer"
                >
                  Pilih Semua
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {SCHEDULE_CATEGORIES.map(cat => {
                const checked = reportFilter.categories.includes(cat);
                return (
                  <label
                    key={cat}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer select-none transition-colors ${
                      checked
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleReportCategory(cat)}
                        className="rounded text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5 cursor-pointer shrink-0"
                      />
                      <span className="truncate">{cat}</span>
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {categoryCounts[cat]}
                    </span>
                  </label>
                );
              })}
            </div>

            {/* Sub-centang otomatis per label kegiatan manual jika kategori Lainnya aktif */}
            {reportFilter.categories.includes('Lainnya') && lainnyaSubOptions.length > 0 && (
              <div className="pt-1.5 border-t border-slate-200/80 space-y-1">
                <span className="text-[10px] font-bold text-slate-500 block">
                  Rincian kegiatan Lainnya di periode ini:
                </span>
                <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
                  {lainnyaSubOptions.map(opt => {
                    const subChecked =
                      reportFilter.customLainnyaLabels === null ||
                      reportFilter.customLainnyaLabels.includes(opt.label);
                    return (
                      <label
                        key={opt.label}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-white border border-slate-200 text-[10px] font-semibold text-slate-700 cursor-pointer hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={subChecked}
                            onChange={() => toggleLainnyaSubLabel(opt.label)}
                            className="rounded text-indigo-600 focus:ring-indigo-500 h-3 w-3 cursor-pointer shrink-0"
                          />
                          <span className="truncate" title={opt.label}>
                            {opt.label}
                          </span>
                        </span>
                        <span className="font-mono text-slate-400 shrink-0">({opt.count})</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-amber-800 bg-amber-50/80 border border-amber-200 rounded-xl px-3 py-1.5 cursor-pointer w-full">
            <input
              type="checkbox"
              checked={onlyIssues}
              onChange={e => setOnlyIssues(e.target.checked)}
              className="rounded text-amber-600 focus:ring-amber-500 h-3.5 w-3.5 cursor-pointer"
            />
            <span>Hanya yang ada kendala / belum selesai</span>
          </label>
        </div>
      )}

      {/* Info Context */}
      <div className="flex items-start gap-2 text-[10px] text-slate-500 bg-slate-50 p-2.5 rounded-xl border border-slate-100 font-medium">
        <Info className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
        <p>
          {category === 'technical'
            ? `Laporan khusus hasil kegiatan sesuai jenis yang dicentang (${techMode === 'daily' ? formatIndonesianDate(selectedDate) : techMode === 'weekly' ? 'Minggu berjalan' : 'Bulan terpilih'}). Pilihan centang diingat di perangkat ini.`
            : scheduleMode === 'detailed'
              ? `Detail lengkap per klien (jam, PIC, lokasi, tim & alat) untuk ${formatIndonesianDate(selectedDate)}.`
              : scheduleMode === 'daily_compact'
                ? `Ringkasan padat 1 hari penuh untuk ${formatIndonesianDate(selectedDate)}.`
                : scheduleMode === 'weekly'
                  ? `Rekap mingguan Senin s.d. Minggu pada periode tanggal terpilih.`
                  : `Rekap lengkap seluruh kegiatan operasional dalam bulan terpilih.`}
        </p>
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
              {activeBadgeLabel}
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
