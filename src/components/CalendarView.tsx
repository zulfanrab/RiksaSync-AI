/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  Calendar as CalendarIcon, 
  ChevronLeft, 
  ChevronRight, 
  MapPin, 
  Users, 
  Tag, 
  AlertCircle, 
  Plus, 
  FileDown, 
  PanelRightClose, 
  PanelRightOpen, 
  X, 
  Clock, 
  Edit, 
  Trash2, 
  ExternalLink, 
  Eye,
  List,
  ClipboardCheck,
  Search,
  ChevronDown,
  ChevronUp,
  Inbox,
  HelpCircle
} from 'lucide-react';
import { Schedule, Unit, Manpower, ManpowerAbsence, TeamTask, InspectionReport, WaitingListItem } from '../types';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import SuratTugasModal from './SuratTugasModal';
import InspectionReportModal from './InspectionReportModal';
import WaitingListPanel from './WaitingListPanel';
import { getActiveReportModalRecovery } from '../lib/reportDraftStorage';
import {
  computeWaitingListProgress,
  formatYearMonthId,
} from '../lib/waitingListEngine';
import {
  formatExternalAttendeesText,
  getInspectionProgress,
  getReportUiConfig,
  normalizeScheduleCategory,
  sanitizeExternalAttendees,
  sanitizeReportLinks,
} from '../lib/inspectionReport';
import {
  getScheduleShortUnitTags,
  inferEquipmentShortCategory,
} from '../lib/unitQuantity';
import { toWibDate, getWibTimeParts } from '../lib/dateUtils';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';

interface CalendarViewProps {
  schedules: Schedule[];
  units: Unit[];
  manpowerList: Manpower[];
  absences: ManpowerAbsence[];
  tasks?: TeamTask[];
  selectedDate: string; // YYYY-MM-DD
  activeUser?: string | null;
  onSelectDate: (dateStr: string) => void;
  onEditSchedule: (schedule: Schedule) => void;
  onDeleteSchedule: (id: string) => void;
  onQuickAddSchedule?: (dateStr: string) => void;
  onUpdateScheduleStatus?: (id: string, newStatus: Schedule['status']) => void;
  onSaveInspectionReport?: (
    scheduleId: string,
    report: InspectionReport,
    markCompleted: boolean,
    newEndDate?: string
  ) => Promise<void>;
  onCreateContinuationSchedule?: (
    sourceSchedule: Schedule,
    report: InspectionReport,
    remainingDescriptions: string[]
  ) => void;
  waitingListItems?: WaitingListItem[];
  onAddWaitingItem?: () => void;
  onEditWaitingItem?: (item: WaitingListItem) => void;
  onDeleteWaitingItem?: (item: WaitingListItem) => void;
  onPlotWaitingItem?: (item: WaitingListItem) => void;
  onLinkWaitingToSchedule?: (item: WaitingListItem, schedule: Schedule) => void;
  onStartTour?: (chapterId?: 'waiting' | 'calendar' | 'surat_tugas' | 'kendala' | 'lainnya') => void;
  forcedViewMode?: { mode: 'monthly' | 'weekly' | 'agenda' | 'waiting'; seq: number } | null;
}

export default function CalendarView({
  schedules,
  units,
  manpowerList,
  absences = [],
  tasks = [],
  selectedDate,
  activeUser,
  onSelectDate,
  onEditSchedule,
  onDeleteSchedule,
  onQuickAddSchedule,
  onUpdateScheduleStatus,
  onSaveInspectionReport,
  onCreateContinuationSchedule,
  waitingListItems = [],
  onAddWaitingItem,
  onEditWaitingItem,
  onDeleteWaitingItem,
  onPlotWaitingItem,
  onLinkWaitingToSchedule,
  onStartTour,
  forcedViewMode
}: CalendarViewProps) {
  const parseLocalDate = (dateStr?: string): Date => {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
      const wib = toWibDate(new Date());
      const [y, m, d] = wib.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d);
  };

  const [currentMonth, setCurrentMonth] = useState<Date>(() => parseLocalDate(selectedDate));

  // Sinkronkan bulan kalender bila selectedDate diubah dari luar (mis. klik "Lihat di Kalender" di Chat AI)
  useEffect(() => {
    const target = parseLocalDate(selectedDate);
    setCurrentMonth(prev =>
      prev.getFullYear() === target.getFullYear() && prev.getMonth() === target.getMonth()
        ? prev
        : new Date(target.getFullYear(), target.getMonth(), 1)
    );
  }, [selectedDate]);
  const [viewMode, setViewMode] = useState<'monthly' | 'weekly' | 'agenda' | 'waiting'>('monthly');
  const [sidebarTab, setSidebarTab] = useState<'day' | 'waiting'>('day');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);

  useEffect(() => {
    if (forcedViewMode) {
      setViewMode(forcedViewMode.mode);
    }
  }, [forcedViewMode?.seq]);

  const currentMonthYm = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;
  const waitingStats = React.useMemo(() => {
    let totalPending = 0;
    let monthPending = 0;
    let monthPendingUnits = 0;
    for (const item of waitingListItems) {
      const p = computeWaitingListProgress(item, schedules);
      if (p.needsAction) {
        totalPending++;
        if (item.target_month === currentMonthYm) {
          monthPending++;
          monthPendingUnits += p.unscheduledUnits;
        }
      }
    }
    return { totalPending, monthPending, monthPendingUnits };
  }, [waitingListItems, schedules, currentMonthYm]);
  const [activeModalDate, setActiveModalDate] = useState<string | null>(null);
  const [selectedModalScheduleId, setSelectedModalScheduleId] = useState<string | null>(null);
  const [modalSearchQuery, setModalSearchQuery] = useState<string>('');
  const [agendaSearchQuery, setAgendaSearchQuery] = useState<string>('');
  const [agendaTypeFilter, setAgendaTypeFilter] = useState<'ALL' | 'Riksa Uji' | 'Meeting' | 'Survey' | 'Lainnya'>('ALL');
  const [suratTugasModalSchedule, setSuratTugasModalSchedule] = useState<Schedule | null>(null);
  const [reportModalSchedule, setReportModalSchedule] = useState<Schedule | null>(null);
  const didRecoverReportRef = useRef(false);

  // Pulihkan modal Hasil Riksa / Kegiatan secara otomatis bila browser HP sempat reload/discard tab saat pindah aplikasi
  useEffect(() => {
    if (didRecoverReportRef.current || schedules.length === 0 || !onSaveInspectionReport) return;
    didRecoverReportRef.current = true;
    const pendingId = getActiveReportModalRecovery('calendar');
    if (!pendingId) return;
    const target = schedules.find(s => s.id === pendingId);
    if (target) {
      setReportModalSchedule(target);
    }
  }, [schedules, onSaveInspectionReport]);

  const openDateDetail = (dateStr: string, focusScheduleId?: string | null) => {
    onSelectDate(dateStr);
    setActiveModalDate(dateStr);
    setSelectedModalScheduleId(focusScheduleId || null);
    setModalSearchQuery('');
  };

  const closeDateDetail = () => {
    setActiveModalDate(null);
    setSelectedModalScheduleId(null);
    setModalSearchQuery('');
  };

  const renderReportBadge = (s: Schedule) => {
    const prog = getInspectionProgress(s, units);
    if (!prog.hasReport) return null;
    const unitInfo = prog.totalUnits > 0 ? ` (${prog.doneUnits}/${prog.totalUnits} Unit)` : '';
    const tone =
      prog.status === 'Terlaksana Penuh'
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : prog.status === 'Terlaksana Sebagian'
          ? 'bg-amber-50 text-amber-700 border-amber-200'
          : prog.status === 'Tertunda'
            ? 'bg-rose-50 text-rose-700 border-rose-200'
            : 'bg-indigo-50 text-indigo-700 border-indigo-200';
    return (
      <span className={`text-[8.5px] font-extrabold px-1.5 py-0.5 rounded-md border ${tone}`}>
        📝 {prog.status}{unitInfo}
      </span>
    );
  };

  const renderCompactUnitSection = (s: Schedule, variant: 'modal' | 'sidebar') => {
    const descList = (s.unit_descriptions || []).map(d => d.trim()).filter(Boolean);
    const shortTags = getScheduleShortUnitTags(s.unit_ids, units);

    if (descList.length === 0 && shortTags.length === 0) return null;

    if (descList.length > 0) {
      const rows = descList.map(desc => ({
        desc,
        cat: inferEquipmentShortCategory(desc, s.unit_ids, units),
      }));
      const inferredCodes = new Set(rows.map(r => r.cat?.code).filter(Boolean));
      const extraTags = shortTags.filter(t => !inferredCodes.has(t.code));
      const isSidebar = variant === 'sidebar';

      return (
        <div
          className={
            isSidebar
              ? 'mt-2 px-2.5 py-2 bg-slate-50 border border-slate-200/70 rounded-lg space-y-1'
              : 'mt-2.5 p-2.5 sm:p-3 bg-slate-50/90 border border-slate-200/80 rounded-xl space-y-1.5'
          }
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span
              className={
                isSidebar
                  ? 'font-bold text-slate-500 uppercase tracking-wider text-[8px]'
                  : 'font-extrabold text-slate-500 uppercase tracking-wider text-[9.5px]'
              }
            >
              Rincian Unit Alat ({descList.length})
            </span>
            {extraTags.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                {extraTags.map(tag => (
                  <span
                    key={tag.code}
                    title={tag.fullName}
                    className={`text-[8px] font-extrabold px-1.5 py-0.5 rounded border leading-none ${tag.badgeCls}`}
                  >
                    {tag.code}
                  </span>
                ))}
              </div>
            )}
          </div>

          <ul className={isSidebar ? 'space-y-1' : 'divide-y divide-slate-200/60'}>
            {rows.map(({ desc, cat }, idx) => (
              <li
                key={idx}
                className={
                  isSidebar
                    ? 'flex items-center justify-between gap-1.5 text-[10px]'
                    : 'flex items-center justify-between gap-2.5 py-1.5 first:pt-0.5 last:pb-0 text-xs'
                }
              >
                <div className="flex items-start gap-1.5 min-w-0 flex-1">
                  <span
                    className={
                      isSidebar
                        ? 'w-1 h-1 rounded-full bg-emerald-500 mt-1.5 shrink-0'
                        : 'w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0'
                    }
                  />
                  <span
                    className={
                      isSidebar
                        ? 'font-semibold text-slate-700 truncate'
                        : 'font-semibold text-slate-800 break-words leading-snug'
                    }
                    title={desc}
                  >
                    {desc}
                  </span>
                </div>
                {cat && (
                  <span
                    title={cat.fullName}
                    className={`shrink-0 font-extrabold rounded-md border leading-none ${
                      isSidebar
                        ? 'text-[8px] px-1.5 py-0.5'
                        : 'text-[9.5px] px-2 py-0.5'
                    } ${cat.badgeCls}`}
                  >
                    {cat.code}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      );
    }

    // Fallback bila hanya ada kategori unit_ids tanpa rincian nama alat
    return (
      <div
        className={
          variant === 'sidebar'
            ? 'mt-2 px-2 py-1.5 bg-slate-50 border border-slate-200/70 rounded-lg flex items-center gap-1.5 flex-wrap'
            : 'mt-2.5 px-3 py-2 bg-slate-50 border border-slate-200/80 rounded-xl flex items-center gap-1.5 flex-wrap'
        }
      >
        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mr-0.5">
          Jenis Riksa:
        </span>
        {shortTags.map(tag => (
          <span
            key={tag.code}
            title={tag.fullName}
            className={`text-[9.5px] font-extrabold px-2 py-0.5 rounded-md border leading-none ${tag.badgeCls}`}
          >
            {tag.code}
          </span>
        ))}
      </div>
    );
  };

  const dateDetailBackdrop = useBackdropDismiss(
    closeDateDetail,
    Boolean(activeModalDate)
  );

  // Close Date Detail Modal on Escape key (jangan tutup bila modal anak di atasnya sedang terbuka)
  useEffect(() => {
    if (!activeModalDate) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !reportModalSchedule && !suratTugasModalSchedule) {
        closeDateDetail();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModalDate, reportModalSchedule, suratTugasModalSchedule]);

  const formatSupportNames = (supportIds?: string[]): string => {
    const names = (supportIds || [])
      .map(sid => {
        if (!sid) return null;
        if (sid.startsWith('vendor:')) return `${sid.substring(7)} (Vendor)`;
        return manpowerList.find(m => m.id === sid)?.name || null;
      })
      .filter(Boolean);
    return names.join(', ');
  };

  const getAgendaBadgeInfo = (s: Schedule) => {
    if (s.agenda_type === 'Meeting') {
      return { icon: '🤝', label: 'Meeting', cls: 'bg-sky-50 border-sky-200 text-sky-700' };
    }
    if (s.agenda_type === 'Survey') {
      return { icon: '🔍', label: 'Survey', cls: 'bg-indigo-50 border-indigo-200 text-indigo-700' };
    }
    if (s.agenda_type === 'Lainnya') {
      return { icon: '⚙️', label: s.manual_agenda || 'Lainnya', cls: 'bg-slate-100 border-slate-200 text-slate-700' };
    }
    return { icon: '⚡', label: 'Riksa Uji', cls: 'bg-emerald-50 border-emerald-200 text-emerald-700' };
  };

  // Helper for generating month calendar grid
  const getDaysInMonth = (date: Date): Date[] => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);

    const days: Date[] = [];
    
    // Fill previous month trailing days
    const startOffset = firstDay.getDay(); // 0 is Sunday
    for (let i = startOffset - 1; i >= 0; i--) {
      days.push(new Date(year, month, -i));
    }

    // Current month days
    for (let i = 1; i <= lastDay.getDate(); i++) {
      days.push(new Date(year, month, i));
    }

    // Fill next month leading days
    const endOffset = 42 - days.length; // standard 6-row calendar
    for (let i = 1; i <= endOffset; i++) {
      days.push(new Date(year, month + 1, i));
    }

    return days;
  };

  const getWeekDays = (dateStr: string): Date[] => {
    const date = parseLocalDate(dateStr);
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

  const formatIndonesianShortDate = (d: Date, includeYear = false): string => {
    const daysList = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
      'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'
    ];
    return `${daysList[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]}${includeYear ? ` ${d.getFullYear()}` : ''}`;
  };

  const formatIndonesianFullDate = (dateStr: string): string => {
    if (!dateStr) return '';
    const dateObj = parseLocalDate(dateStr);
    const daysList = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const monthsFull = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
    ];
    return `${daysList[dateObj.getDay()]}, ${dateObj.getDate()} ${monthsFull[dateObj.getMonth()]} ${dateObj.getFullYear()}`;
  };

  const days = getDaysInMonth(currentMonth);
  const weekDays = getWeekDays(selectedDate);

  const prevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };

  const nextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };

  const prevWeek = () => {
    const prev = parseLocalDate(selectedDate);
    prev.setDate(prev.getDate() - 7);
    const prevStr = formatDateString(prev);
    onSelectDate(prevStr);
    setCurrentMonth(prev);
  };

  const nextWeek = () => {
    const next = parseLocalDate(selectedDate);
    next.setDate(next.getDate() + 7);
    const nextStr = formatDateString(next);
    onSelectDate(nextStr);
    setCurrentMonth(next);
  };

  const handlePrev = () => {
    if (viewMode === 'weekly') {
      prevWeek();
    } else {
      prevMonth();
    }
  };

  const handleNext = () => {
    if (viewMode === 'weekly') {
      nextWeek();
    } else {
      nextMonth();
    }
  };

  const goToToday = () => {
    const todayWib = toWibDate(new Date());
    setCurrentMonth(parseLocalDate(todayWib));
    onSelectDate(todayWib);
  };

  const formatDateString = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const todayWibStr = toWibDate(new Date());

  const indonesianDaysShort = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

  // Check schedules on a given day (null-safe end_date fallback)
  const getSchedulesForDay = (dateStr: string): Schedule[] => {
    return schedules.filter(s => {
      const endDate = s.end_date || s.start_date;
      return Boolean(s.start_date) && dateStr >= s.start_date && dateStr <= endDate;
    });
  };

  const monthNames = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const getPriorityColor = (priority: 'P1' | 'P2' | 'P3') => {
    switch (priority) {
      case 'P1': return 'bg-red-50 border-red-100 text-red-600 font-bold';
      case 'P2': return 'bg-amber-50 border-amber-100 text-amber-600 font-bold';
      case 'P3': return 'bg-emerald-50 border-emerald-100 text-emerald-600 font-bold';
    }
  };

  const getPriorityDot = (priority: 'P1' | 'P2' | 'P3') => {
    switch (priority) {
      case 'P1': return 'bg-red-500';
      case 'P2': return 'bg-amber-500';
      case 'P3': return 'bg-emerald-500';
    }
  };

  const getStatusColor = (status: Schedule['status']) => {
    switch (status) {
      case 'Draft': return 'bg-slate-100 border-slate-300 text-slate-700 border-dashed';
      case 'Scheduled': return 'bg-blue-50 border-blue-300 text-blue-700';
      case 'Completed': return 'bg-emerald-50 border-emerald-300 text-emerald-700';
      case 'Cancelled': return 'bg-rose-50 border-rose-300 text-rose-700 line-through opacity-70';
      default: return 'bg-slate-50 border-slate-200 text-slate-700';
    }
  };

  // PDF Export Generator (PT Aksara Riksa Perdana Corporate Standard)
  const handleExportPDF = () => {
    let activeSchedules: Schedule[] = [];
    let periodeText = '';
    
    if (viewMode === 'weekly') {
      const firstDayStr = formatDateString(weekDays[0]);
      const lastDayStr = formatDateString(weekDays[6]);
      
      activeSchedules = schedules.filter(s => {
        if (s.status === 'Cancelled') return false;
        const endDate = s.end_date || s.start_date;
        return s.start_date <= lastDayStr && endDate >= firstDayStr;
      });
      periodeText = `${formatIndonesianShortDate(weekDays[0])} s.d. ${formatIndonesianShortDate(weekDays[6], true)}`;
    } else {
      const year = currentMonth.getFullYear();
      const month = currentMonth.getMonth();
      const firstDayStr = formatDateString(new Date(year, month, 1));
      const lastDayStr = formatDateString(new Date(year, month + 1, 0));
      
      activeSchedules = schedules.filter(s => {
        if (s.status === 'Cancelled') return false;
        const endDate = s.end_date || s.start_date;
        return s.start_date <= lastDayStr && endDate >= firstDayStr;
      });
      periodeText = `${monthNames[month]} ${year}`;
    }

    // Sort schedules by starting date
    activeSchedules.sort((a, b) => a.start_date.localeCompare(b.start_date));

    // Initialize document
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4'
    });

    // 1. Header / Kop Surat (Landscape Width is 297mm)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42); // slate-900
    doc.text('PT AKSARA RIKSA PERDANA', 14, 15);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105); // slate-600
    doc.text('PJK3 Bidang Pemeriksaan dan Pengujian Teknik K3', 14, 20);

    // Right aligned Document Title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    const docTitle = 'LAPORAN JADWAL OPERASIONAL';
    doc.text(docTitle, 283 - doc.getTextWidth(docTitle), 15);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const docPeriod = `Periode: ${periodeText}`;
    doc.text(docPeriod, 283 - doc.getTextWidth(docPeriod), 20);

    // Header Horizontal Divider Line
    doc.setDrawColor(226, 232, 240); // slate-200
    doc.setLineWidth(0.4);
    doc.line(14, 24, 283, 24);

    // 2. Executive Summary Bar (Metrics Shaded Box — pas di dalam 14..283mm tanpa overflow)
    const totalAgendas = activeSchedules.length;
    const p1Agendas = activeSchedules.filter(s => s.priority === 'P1').length;
    const p2Agendas = activeSchedules.filter(s => s.priority === 'P2').length;
    const p3Agendas = activeSchedules.filter(s => s.priority === 'P3').length;

    doc.setFillColor(248, 250, 252); // slate-50
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, 28, 269, 12, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text('RINGKASAN OPERASIONAL:', 18, 35.5);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text('Total Agenda:', 64, 35.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${totalAgendas} Kegiatan`, 84, 35.5);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text('Prioritas Tinggi (P1):', 112, 35.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(220, 38, 38);
    doc.text(`${p1Agendas} Proyek`, 141, 35.5);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text('Prioritas Sedang (P2):', 166, 35.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(217, 119, 6);
    doc.text(`${p2Agendas} Proyek`, 196, 35.5);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text('Prioritas Rendah (P3):', 222, 35.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(5, 150, 105);
    doc.text(`${p3Agendas} Proyek`, 252, 35.5);

    // 3. Prepare data for the autoTable
    const headers = [['Tanggal & Jam', 'Klien & PIC', 'Jenis Agenda', 'Deskripsi Alat / Lokasi', 'Tim Penugasan']];
    
    const tableRows = activeSchedules.map(s => {
      const endDate = s.end_date || s.start_date;
      let dateCell = `${s.start_date}`;
      if (endDate !== s.start_date) {
        dateCell += ` s/d ${endDate}`;
      }
      const isUntil = Boolean(s.is_until_finished || !s.end_time);
      let timeStr = '';
      if (s.start_time && isUntil) {
        timeStr = `\n${s.start_time} WIB - Selesai`;
      } else if (s.start_time && s.end_time) {
        timeStr = `\n${s.start_time} - ${s.end_time} WIB`;
      } else if (isUntil && s.is_until_finished) {
        timeStr = '\nSampai Selesai';
      }
      dateCell += timeStr;

      const clientCell = `${s.client_name}\nPIC: ${s.pic_name || 'No PIC'}\nPriority: ${s.priority}`;
      const agendaCell = getAgendaBadgeInfo(s).label;

      const matchedUnits = (s.unit_ids || [])
        .map(uid => units.find(u => u.id === uid)?.unit_name)
        .filter(Boolean)
        .join(', ');
      
      const unitParts: string[] = [];
      if (matchedUnits) unitParts.push(matchedUnits);
      if (s.unit_descriptions && s.unit_descriptions.length > 0) {
        unitParts.push(`Detail: ${s.unit_descriptions.join(', ')}`);
      }
      const locStr = s.location || s.client_address;
      if (locStr) {
        unitParts.push(`Lokasi: ${locStr}`);
      }
      const unitCell = unitParts.join('\n') || '-';

      const leadExpert = !s.hide_lead_expert ? (manpowerList.find(m => m.id === s.lead_expert_id)?.name || '') : '';
      const supportTeam = formatSupportNames(s.support_ids);
      const teamParts: string[] = [];
      if (leadExpert) teamParts.push(`Lead: ${leadExpert}`);
      if (supportTeam) teamParts.push(`Tim: ${supportTeam}`);
      const teamCell = teamParts.join('\n') || 'Belum Ditugaskan';

      return [dateCell, clientCell, agendaCell, unitCell, teamCell];
    });

    // 4. Generate AutoTable
    autoTable(doc, {
      startY: 44,
      head: headers,
      body: tableRows,
      theme: 'grid',
      styles: {
        fontSize: 8,
        cellPadding: 3,
        overflow: 'linebreak',
        valign: 'middle',
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.5,
        halign: 'left',
      },
      columnStyles: {
        0: { cellWidth: 42, fontStyle: 'bold' },
        1: { cellWidth: 55 },
        2: { cellWidth: 32 },
        3: { cellWidth: 78 },
        4: { cellWidth: 62 },
      },
      alternateRowStyles: {
        fillColor: [250, 250, 250],
      }
    });

    // Post-render pagination footer agar "Halaman X dari Y" selalu akurat di semua halaman
    const pageCount = (doc as any).getNumberOfPages ? (doc as any).getNumberOfPages() : 1;
    const nowWib = toWibDate(new Date());
    const nowParts = getWibTimeParts(new Date());
    const [ny, nm, nd] = nowWib.split('-').map(Number);
    const todayStamp = `${nd} ${monthNames[(nm || 1) - 1]} ${ny} ${nowParts.timeStr} WIB`;

    for (let p = 1; p <= pageCount; p++) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);

      const footerLeft = `Halaman ${p} dari ${pageCount}`;
      doc.text(footerLeft, 14, 201);

      const footerRight = `Laporan resmi dicetak otomatis pada: ${todayStamp}`;
      doc.text(footerRight, 283 - doc.getTextWidth(footerRight), 201);
    }

    const cleanPeriodStr = periodeText.replace(/[^a-zA-Z0-9]/g, '_');
    doc.save(`Laporan_Jadwal_Operasional_${cleanPeriodStr}.pdf`);
  };

  // Get active schedules for selected day
  const selectedDaySchedules = getSchedulesForDay(selectedDate);
  const maxBadgesShown = isSidebarOpen ? 2 : 4;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 relative">
      {/* Calendar Grid - Expand to 12 columns when Sidebar is closed */}
      <div className={`${isSidebarOpen ? 'lg:col-span-8' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3 sm:p-5 shadow-2xs transition-all duration-300`}>
        {/* Clean Single-Row Calendar Toolbar */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 mb-3.5">
          {/* Left: Period Heading + Inline Prev / Today / Next */}
          <div className="flex items-center justify-between sm:justify-start gap-2.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="bg-emerald-50 p-1.5 rounded-lg border border-emerald-100 text-emerald-700 shrink-0">
                <CalendarIcon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h3 className="font-extrabold text-slate-900 text-sm sm:text-base tracking-tight leading-tight whitespace-nowrap">
                  {viewMode === 'waiting'
                    ? `Antrean PO · ${monthNames[currentMonth.getMonth()]} ${currentMonth.getFullYear()}`
                    : viewMode === 'weekly'
                      ? `${formatIndonesianShortDate(weekDays[0])} – ${formatIndonesianShortDate(weekDays[6])}`
                      : `${monthNames[currentMonth.getMonth()]} ${currentMonth.getFullYear()}`}
                </h3>
              </div>
            </div>

            {viewMode !== 'waiting' && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handlePrev}
                  className="p-1.5 bg-white hover:bg-slate-50 text-slate-600 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                  title={viewMode === 'monthly' ? 'Bulan Sebelumnya' : 'Minggu Sebelumnya'}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={goToToday}
                  className="text-[11px] bg-white hover:bg-slate-50 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200 transition-colors font-bold cursor-pointer"
                >
                  Hari Ini
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  className="p-1.5 bg-white hover:bg-slate-50 text-slate-600 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                  title={viewMode === 'monthly' ? 'Bulan Berikutnya' : 'Minggu Berikutnya'}
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Right: View Switcher + PDF + Help + Sidebar Icon Toggle */}
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 shrink-0">
            <div data-tour="calendar-views" className="flex flex-wrap p-0.5 bg-slate-100 rounded-xl border border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('monthly')}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'monthly'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Bulanan
              </button>
              <button
                type="button"
                onClick={() => setViewMode('weekly')}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'weekly'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Mingguan
              </button>
              <button
                type="button"
                onClick={() => setViewMode('agenda')}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  viewMode === 'agenda'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <List className="h-3 w-3" />
                <span>Agenda</span>
              </button>
              <button
                type="button"
                data-tour="view-waiting-btn"
                onClick={() => setViewMode('waiting')}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  viewMode === 'waiting'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Inbox className="h-3 w-3" />
                <span>Waiting List</span>
                {waitingStats.totalPending > 0 && (
                  <span
                    className={`text-[9.5px] font-extrabold font-mono px-1.5 py-0.2 rounded-full leading-tight ${
                      viewMode === 'waiting'
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {waitingStats.totalPending}
                  </span>
                )}
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleExportPDF}
                className="text-[11px] bg-white hover:bg-slate-50 text-slate-700 px-2.5 py-1.5 rounded-lg border border-slate-200 transition-colors font-bold inline-flex items-center gap-1 cursor-pointer"
                title="Ekspor Jadwal Operasional Aktif ke PDF"
              >
                <FileDown className="h-3.5 w-3.5 text-emerald-700" />
                <span>PDF</span>
              </button>

              {onStartTour && (
                <button
                  type="button"
                  data-tour="calendar-help-btn"
                  onClick={() => onStartTour(viewMode === 'waiting' ? 'waiting' : 'calendar')}
                  className="p-1.5 bg-white hover:bg-slate-50 text-slate-500 hover:text-slate-800 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                  title="Mulai Tur Praktik Interaktif"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                className={`hidden lg:inline-flex text-[11px] px-2 py-1.5 rounded-lg border font-bold items-center gap-1.5 transition-colors cursor-pointer ${
                  isSidebarOpen
                    ? 'bg-white hover:bg-slate-50 text-slate-600 border-slate-200'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                }`}
                title={isSidebarOpen ? 'Sembunyikan Panel Kanan (Mode Lebar)' : 'Tampilkan Panel Kanan'}
              >
                {isSidebarOpen ? (
                  <PanelRightClose className="h-3.5 w-3.5" />
                ) : (
                  <>
                    <PanelRightOpen className="h-3.5 w-3.5" />
                    <span>Panel Kanan</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Compact Status & Priority Legend */}
        <div data-tour="calendar-legend" className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10px] text-slate-600 mb-3 bg-slate-50/80 px-3 py-1.5 rounded-xl border border-slate-200/80">
          <span className="font-bold text-slate-400 uppercase tracking-wider">Status:</span>
          <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-slate-100 border border-slate-300 border-dashed" /> Draft</span>
          <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-blue-50 border border-blue-300" /> Scheduled</span>
          <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-50 border border-emerald-300" /> Selesai</span>
          <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-rose-50 border border-rose-300" /> Batal</span>
          <div className="inline-flex items-center gap-2 ml-auto pl-3 border-l border-slate-200">
            <span className="font-bold text-slate-400 uppercase tracking-wider">Prioritas:</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" /> P1</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" /> P2</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> P3</span>
          </div>
        </div>

        {/* Strip pengingat ringkas jika ada Waiting List bulan ini yang belum masuk jadwal penuh */}
        {viewMode !== 'waiting' && waitingStats.monthPending > 0 && (
          <div className="mb-3 bg-amber-50/70 border border-amber-200/90 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-amber-900 inline-flex items-center gap-1.5">
              <Inbox className="h-3.5 w-3.5 text-amber-700 shrink-0" />
              <span>
                <strong>{waitingStats.monthPending} antrean PO</strong> ({formatYearMonthId(currentMonthYm)}) belum terjadwal penuh
                {waitingStats.monthPendingUnits > 0 ? ` · ${waitingStats.monthPendingUnits} unit menunggu` : ''}
              </span>
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (window.innerWidth >= 1024 && isSidebarOpen) {
                    setSidebarTab('waiting');
                  } else {
                    setViewMode('waiting');
                  }
                }}
                className="text-[10.5px] font-bold bg-white hover:bg-amber-100/70 text-amber-900 border border-amber-300 px-2.5 py-1 rounded-lg cursor-pointer"
              >
                Lihat di Samping
              </button>
              {onAddWaitingItem && (
                <button
                  type="button"
                  onClick={onAddWaitingItem}
                  className="text-[10.5px] font-bold bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 rounded-lg cursor-pointer inline-flex items-center gap-1"
                >
                  <Plus className="h-3 w-3" /> Antrean
                </button>
              )}
            </div>
          </div>
        )}

        {viewMode === 'waiting' ? (
          <WaitingListPanel
            items={waitingListItems}
            schedules={schedules}
            units={units}
            variant="full"
            activeCalendarMonth={currentMonthYm}
            onAdd={() => onAddWaitingItem?.()}
            onEdit={(item) => onEditWaitingItem?.(item)}
            onDelete={(item) => onDeleteWaitingItem?.(item)}
            onPlot={(item) => onPlotWaitingItem?.(item)}
            onLinkExistingSchedule={(item, s) => onLinkWaitingToSchedule?.(item, s)}
            onJumpToDate={(dateStr) => {
              setViewMode('monthly');
              onSelectDate(dateStr);
              openDateDetail(dateStr);
            }}
            onStartTour={onStartTour ? () => onStartTour('waiting') : undefined}
          />
        ) : viewMode === 'monthly' ? (
          <>
            {/* Day labels */}
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1.5 text-center">
              {['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'].map((d, idx) => (
                <span 
                  key={d} 
                  className={`text-[9px] sm:text-xs font-black uppercase tracking-wider py-1 rounded-md transition-colors ${
                    idx === 0 
                      ? 'text-rose-600 bg-rose-50/70 border border-rose-100' 
                      : idx === 6 
                      ? 'text-amber-600/90' 
                      : 'text-slate-500'
                  }`}
                >
                  {d}
                </span>
              ))}
            </div>

            {/* Calendar days grid */}
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {days.map((day, idx) => {
                const dateStr = formatDateString(day);
                const isSelected = dateStr === selectedDate;
                const isCurrentMonth = day.getMonth() === currentMonth.getMonth();
                const isToday = todayWibStr === dateStr;
                const isSunday = day.getDay() === 0;
                const daySchedules = getSchedulesForDay(dateStr);
                const dayAbsences = absences.filter(a => a.date === dateStr);
                const dayTasks = tasks.filter(t => t.due_date === dateStr);
                const hasAnyItem = daySchedules.length > 0 || dayTasks.length > 0 || dayAbsences.length > 0;

                return (
                  <div
                    key={idx}
                    onClick={() => {
                      onSelectDate(dateStr);
                      // Tapping a date with schedules, tasks, or absences on mobile opens the Date Detail Modal!
                      if (hasAnyItem && window.innerWidth < 640) {
                        openDateDetail(dateStr);
                      }
                    }}
                    className={`p-1 sm:p-2 rounded-lg sm:rounded-xl border cursor-pointer flex flex-col justify-between transition-all group/cell relative ${
                      isSidebarOpen ? 'min-h-[54px] sm:min-h-[76px]' : 'min-h-[72px] sm:min-h-[110px] md:min-h-[130px]'
                    } ${
                      isSelected
                        ? 'bg-emerald-50/80 border-emerald-500 text-emerald-900 font-bold ring-2 ring-emerald-500/20 shadow-xs'
                        : isToday
                        ? 'bg-slate-100 border-slate-300 text-slate-900 font-bold shadow-xs'
                        : isCurrentMonth
                        ? isSunday
                          ? 'bg-rose-50/25 border-rose-100/90 text-rose-950 hover:border-rose-300 hover:bg-rose-50/50 hover:shadow-xs'
                          : 'bg-slate-50/20 border-slate-200 text-slate-700 hover:border-emerald-300 hover:bg-slate-50/80 hover:shadow-xs'
                        : 'bg-slate-50/10 border-transparent text-slate-300 hover:text-slate-400'
                    }`}
                  >
                    {/* Date Header */}
                    <div className="flex justify-between items-center w-full pb-0.5 sm:pb-1">
                      <span className={`text-[10px] sm:text-xs font-black ${
                        isToday && !isSelected 
                          ? 'text-emerald-600 font-bold' 
                          : isSunday && isCurrentMonth && !isSelected
                          ? 'text-rose-600 font-black' 
                          : ''
                      }`}>
                        {day.getDate()}
                      </span>
                      
                      {/* Desktop Cell Actions & Badges (Hidden on mobile to prevent overlapping) */}
                      <div className="hidden sm:flex items-center gap-1">
                        {hasAnyItem && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDateDetail(dateStr);
                            }}
                            title="Buka rincian lengkap tanggal ini"
                            className="p-0.5 text-slate-400 hover:text-emerald-700 hover:bg-emerald-100/80 rounded border border-slate-200/80 shadow-2xs flex items-center justify-center shrink-0 transition-all active:scale-90"
                          >
                            <Eye className="h-3 w-3" />
                          </button>
                        )}

                        {onQuickAddSchedule && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onQuickAddSchedule(dateStr);
                            }}
                            title={`Tambah plotting cepat untuk tanggal ${dateStr}`}
                            className="p-0.5 text-slate-500 hover:text-emerald-600 hover:bg-slate-100 rounded border border-slate-200 shadow-xs flex items-center justify-center shrink-0 transition-all active:scale-90"
                          >
                            <Plus className="h-2.5 w-2.5 font-bold" />
                          </button>
                        )}

                        {dayAbsences.length > 0 && (
                          <span className="text-[8px] bg-rose-50 text-rose-600 px-1 py-0.5 rounded border border-rose-100 font-bold shrink-0" title="Manpower Absen">
                            🚫 {dayAbsences.length}
                          </span>
                        )}

                        {daySchedules.length > 0 && (
                          <span className="text-[8px] sm:text-[9px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded-full border border-slate-200 font-extrabold shrink-0" title="Plotting Agenda">
                            {daySchedules.length}
                          </span>
                        )}

                        {dayTasks.length > 0 && (
                          <span className="text-[8px] sm:text-[9px] bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded-full border border-indigo-200 font-extrabold shrink-0" title="Deadline Tugas">
                            T {dayTasks.length}
                          </span>
                        )}
                      </div>

                      {/* Mobile Cell Badge (Clean, non-clashing) */}
                      <div className="flex sm:hidden items-center gap-0.5 shrink-0">
                        {dayAbsences.length > 0 && (
                          <span className="text-[8px] leading-none text-rose-600 font-bold" title="Manpower Absen">
                            🚫
                          </span>
                        )}
                        {daySchedules.length > 0 && (
                          <span className="text-[8px] leading-none bg-emerald-600 text-white font-extrabold px-1.5 py-0.5 rounded-full">
                            {daySchedules.length}
                          </span>
                        )}
                        {dayTasks.length > 0 && (
                          <span className="text-[8px] leading-none bg-indigo-600 text-white font-extrabold px-1.5 py-0.5 rounded-full">
                            {dayTasks.length}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Schedule Indicators */}
                    <div className="space-y-1 mt-0.5 flex-1 flex flex-col justify-start">
                      {/* For Mobile: clean priority dots */}
                      <div className="flex flex-wrap gap-0.5 justify-center sm:hidden">
                        {daySchedules.map((s) => (
                          <span
                            key={s.id}
                            className={`w-1.5 h-1.5 rounded-full ${getPriorityDot(s.priority)}`}
                            title={`${s.client_name} (${s.priority})`}
                          />
                        ))}
                        {dayTasks.map((t) => (
                          <span
                            key={`task-${t.id}`}
                            className="w-1.5 h-1.5 rounded-full bg-indigo-500"
                            title={`${t.title}`}
                          />
                        ))}
                      </div>

                      {/* For Desktop: full text badges */}
                      <div className="hidden sm:flex flex-col space-y-1">
                        {daySchedules.slice(0, maxBadgesShown).map((s) => {
                          const iconPrefix = getAgendaBadgeInfo(s).icon;
                          const timeDisplay = s.start_time ? ` (${s.start_time})` : '';

                          return (
                            <div
                              key={s.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                openDateDetail(dateStr, s.id);
                              }}
                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md border truncate flex items-center justify-between gap-1 transition-all hover:scale-[1.01] hover:shadow-2xs cursor-pointer ${getStatusColor(s.status)}`}
                              title={`${s.client_name} - Status: ${s.status} - Klik untuk rincian lengkap`}
                            >
                              <div className="flex items-center gap-1 truncate">
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${getPriorityDot(s.priority)}`} />
                                <span className="truncate">
                                  {iconPrefix} {s.client_name}
                                </span>
                              </div>
                              {!isSidebarOpen && (
                                <span className="text-[7.5px] opacity-80 font-mono shrink-0">
                                  {timeDisplay || s.priority}
                                </span>
                              )}
                            </div>
                          );
                        })}
                        {dayTasks.slice(0, 2).map((t) => (
                          <div
                            key={`task-${t.id}`}
                            className="text-[9px] font-bold px-1.5 py-0.5 rounded-md border truncate bg-indigo-50 border-indigo-100 text-indigo-700"
                            title={t.title}
                          >
                            📝 {t.title}
                          </div>
                        ))}

                        {/* Interactive "+N lagi" indicator badge */}
                        {daySchedules.length > maxBadgesShown && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDateDetail(dateStr);
                            }}
                            className="w-full text-[8.5px] bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-extrabold text-center py-0.5 rounded-md border border-emerald-200 transition-all cursor-pointer shadow-2xs hover:scale-[1.01] mt-0.5"
                            title="Klik untuk melihat rincian seluruh kegiatan pada tanggal ini"
                          >
                            +{daySchedules.length - maxBadgesShown} lagi (Lihat Rincian)
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : viewMode === 'weekly' ? (
          /* Weekly Cards Grid */
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 min-h-[300px]">
            {weekDays.map((day, idx) => {
              const dateStr = formatDateString(day);
              const isSelected = dateStr === selectedDate;
              const isToday = todayWibStr === dateStr;
              const isSunday = day.getDay() === 0;
              const daySchedules = getSchedulesForDay(dateStr);
              const dayAbsences = absences.filter(a => a.date === dateStr);
              const dayTasks = tasks.filter(t => t.due_date === dateStr);
              const hasAnyItem = daySchedules.length > 0 || dayTasks.length > 0 || dayAbsences.length > 0;
              const dayName = indonesianDaysShort[day.getDay()];
              const dateLabel = `${day.getDate()} ${monthNames[day.getMonth()].slice(0, 3)}`;

              return (
                <div
                  key={idx}
                  onClick={() => {
                    onSelectDate(dateStr);
                    if (hasAnyItem && window.innerWidth < 640) {
                      openDateDetail(dateStr);
                    }
                  }}
                  className={`flex flex-col border rounded-xl transition-all cursor-pointer p-3 min-h-[200px] sm:min-h-[220px] select-none hover:shadow-sm relative group/weekly ${
                    isSelected
                      ? 'bg-emerald-50/40 border-emerald-500 ring-1 ring-emerald-500/20 text-emerald-900 font-medium'
                      : isToday
                      ? 'bg-slate-100/80 border-slate-300 text-slate-900 font-medium shadow-sm'
                      : isSunday
                      ? 'bg-rose-50/25 border-rose-200/80 text-rose-950 hover:border-rose-300 hover:bg-rose-50/50'
                      : 'bg-slate-50/20 border-slate-100 text-slate-700 hover:border-slate-200 hover:bg-slate-50/60'
                  }`}
                >
                  {/* Today highlight pill */}
                  {isToday && (
                    <span className="absolute -top-1.5 left-1/2 -translate-x-1/2 bg-emerald-600 text-white text-[7px] font-extrabold uppercase px-1.5 py-0.5 rounded-full tracking-wider border border-white">
                      Hari Ini
                    </span>
                  )}

                  {/* Header */}
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100/80">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h4 className={`text-xs font-black ${
                          isToday 
                            ? 'text-emerald-700' 
                            : isSunday 
                            ? 'text-rose-600' 
                            : 'text-slate-800'
                        }`}>
                          {dayName}
                        </h4>
                        {isSunday && (
                          <span className="text-[8px] font-extrabold bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded-full border border-rose-200">
                            Minggu
                          </span>
                        )}
                      </div>
                      <span className={`text-[10px] font-mono font-medium ${isSunday ? 'text-rose-400' : 'text-slate-400'}`}>
                        {dateLabel}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {hasAnyItem && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDateDetail(dateStr);
                          }}
                          className="p-0.5 text-slate-400 hover:text-emerald-600 hover:bg-slate-100 rounded border border-slate-200 flex items-center justify-center shrink-0 transition-all active:scale-90"
                          title="Buka rincian lengkap tanggal ini"
                        >
                          <Eye className="h-3 w-3" />
                        </button>
                      )}

                      {onQuickAddSchedule && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickAddSchedule(dateStr);
                          }}
                          className="p-0.5 text-slate-500 hover:text-emerald-600 hover:bg-slate-100 rounded border border-slate-200 flex items-center justify-center shrink-0 transition-all active:scale-90"
                          title="Tambah plotting cepat"
                        >
                          <Plus className="h-2.5 w-2.5 font-bold" />
                        </button>
                      )}
                      
                      {dayAbsences.length > 0 && (
                        <span className="text-[7px] bg-rose-50 text-rose-600 px-1 py-0.5 rounded border border-rose-100 font-bold" title="Manpower Absen">
                          🚫 {dayAbsences.length}
                        </span>
                      )}

                      {daySchedules.length > 0 && (
                        <span className="text-[8px] bg-slate-100 text-slate-600 px-1 rounded-full border border-slate-200/50 font-bold">
                          {daySchedules.length}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Agendas & Tasks List */}
                  <div className="flex-1 space-y-2 overflow-y-auto max-h-[190px] pr-0.5 scrollbar-thin">
                    {daySchedules.length === 0 && dayTasks.length === 0 ? (
                      <div className="flex flex-col items-center justify-center h-full py-10 text-center">
                        <p className="text-[9px] text-slate-400 font-sans italic">Tidak ada agenda</p>
                      </div>
                    ) : (
                      <>
                        {daySchedules.map((s) => {
                          const leadExpert = !s.hide_lead_expert ? manpowerList.find(m => m.id === s.lead_expert_id) : undefined;
                          const badge = getAgendaBadgeInfo(s);
                          const firstSupport = formatSupportNames(s.support_ids).split(',')[0]?.trim();
                          
                          const isUntil = Boolean(s.is_until_finished || !s.end_time);
                          const timeText = isUntil
                            ? (s.start_time ? `${s.start_time} WIB - Selesai` : 'Sampai Selesai')
                            : (s.start_time && s.end_time ? `${s.start_time} - ${s.end_time} WIB` : s.start_time ? `${s.start_time} WIB` : 'Standar');

                          return (
                            <div
                              key={s.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                openDateDetail(dateStr, s.id);
                              }}
                              className={`p-2 rounded-lg border text-[9px] leading-tight space-y-1 transition-all ${getStatusColor(s.status)} hover:border-slate-400 hover:shadow-xs cursor-pointer`}
                              title={`${s.client_name} - Status: ${s.status}${leadExpert ? ` - Lead: ${leadExpert.name}` : firstSupport ? ` - Tim: ${firstSupport}` : ''}`}
                            >
                              <div className="font-extrabold truncate text-slate-800">{badge.icon} {s.client_name}</div>
                              <div className="flex items-center justify-between text-[8px] text-slate-500 font-medium">
                                <span className="font-mono">🕒 {timeText}</span>
                                <span className="truncate max-w-[65px] font-sans font-bold text-slate-600">
                                  {leadExpert ? leadExpert.name.split(' ')[0] : (firstSupport || 'Tim')}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                        {dayTasks.map((t) => (
                          <div
                            key={`wtask-${t.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openDateDetail(dateStr);
                            }}
                            className="p-1.5 rounded-lg border bg-indigo-50 border-indigo-200 text-indigo-800 text-[9px] font-bold truncate cursor-pointer hover:bg-indigo-100/70"
                            title={`Tugas: ${t.title}`}
                          >
                            📝 {t.title}
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Agenda Chronological List View — Dikelompokkan per Tanggal + Filter Cepat */
          <div className="space-y-3">
            {(() => {
              const year = currentMonth.getFullYear();
              const month = currentMonth.getMonth();
              const firstDayStr = formatDateString(new Date(year, month, 1));
              const lastDayStr = formatDateString(new Date(year, month + 1, 0));

              const monthSchedules = schedules
                .filter(s => {
                  const endDate = s.end_date || s.start_date;
                  return Boolean(s.start_date) && s.start_date <= lastDayStr && endDate >= firstDayStr;
                })
                .sort((a, b) => a.start_date.localeCompare(b.start_date));

              const q = agendaSearchQuery.trim().toLowerCase();
              const filteredAgendaSchedules = monthSchedules.filter(s => {
                const effectiveType = s.agenda_type || 'Riksa Uji';
                if (agendaTypeFilter !== 'ALL' && effectiveType !== agendaTypeFilter) return false;
                if (!q) return true;
                const leadName = !s.hide_lead_expert ? (manpowerList.find(m => m.id === s.lead_expert_id)?.name || '') : '';
                const supportStr = formatSupportNames(s.support_ids);
                const shortCodes = getScheduleShortUnitTags(s.unit_ids, units).map(t => t.code).join(' ');
                const descStr = (s.unit_descriptions || []).join(' ');
                const hay = `${s.client_name} ${s.pic_name || ''} ${s.manual_agenda || ''} ${effectiveType} ${leadName} ${supportStr} ${shortCodes} ${descStr}`.toLowerCase();
                return hay.includes(q);
              });

              // Kelompokkan berdasarkan tanggal mulai (dalam bulan aktif)
              const groupedByDate: [string, Schedule[]][] = [];
              const dateBucket = new Map<string, Schedule[]>();
              for (const s of filteredAgendaSchedules) {
                const key = s.start_date < firstDayStr ? firstDayStr : s.start_date;
                const list = dateBucket.get(key);
                if (list) list.push(s);
                else dateBucket.set(key, [s]);
              }
              Array.from(dateBucket.keys())
                .sort((a, b) => a.localeCompare(b))
                .forEach(dateKey => {
                  groupedByDate.push([dateKey, dateBucket.get(dateKey) || []]);
                });

              const filterTabs: { id: 'ALL' | 'Riksa Uji' | 'Meeting' | 'Survey' | 'Lainnya'; label: string }[] = [
                { id: 'ALL', label: 'Semua' },
                { id: 'Riksa Uji', label: '⚡ Riksa Uji' },
                { id: 'Meeting', label: '🤝 Meeting' },
                { id: 'Survey', label: '🔍 Survey' },
                { id: 'Lainnya', label: '⚙️ Lainnya' },
              ];

              return (
                <>
                  {/* Toolbar Pencarian & Filter Agenda */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/90 border border-slate-200/80 rounded-xl p-2.5">
                    <div className="relative flex-1 min-w-0">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={agendaSearchQuery}
                        onChange={(e) => setAgendaSearchQuery(e.target.value)}
                        placeholder="Cari klien, tim, PIC, atau jenis alat (PTP, PAA, Listrik...)"
                        className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                      />
                      {agendaSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setAgendaSearchQuery('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                          title="Bersihkan pencarian"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1 overflow-x-auto scrollbar-none shrink-0">
                      {filterTabs.map(tab => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setAgendaTypeFilter(tab.id)}
                          className={`text-[10px] font-bold px-2.5 py-1.5 rounded-lg border transition-all whitespace-nowrap cursor-pointer ${
                            agendaTypeFilter === tab.id
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {groupedByDate.length === 0 ? (
                    <div className="py-12 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-400">
                      <AlertCircle className="h-8 w-8 mx-auto mb-2 text-slate-300" />
                      <p className="text-xs font-bold text-slate-600">
                        {monthSchedules.length === 0
                          ? `Belum ada agenda pada ${monthNames[month]} ${year}`
                          : 'Tidak ada agenda yang cocok dengan filter'}
                      </p>
                      <p className="text-[11px] mt-0.5">
                        {monthSchedules.length === 0
                          ? 'Klik "Tambah Plotting" untuk menambahkan agenda baru.'
                          : 'Coba ubah kata kunci pencarian atau pilih filter "Semua".'}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4 max-h-[600px] overflow-y-auto pr-1">
                      {groupedByDate.map(([dateKey, dayItems]) => {
                        const isDayToday = todayWibStr === dateKey;
                        const isDaySunday = parseLocalDate(dateKey).getDay() === 0;
                        const totalDayCount = getSchedulesForDay(dateKey).length;

                        return (
                          <div key={dateKey} className="space-y-2">
                            {/* Header Kelompok Tanggal */}
                            <div
                              className={`sticky top-0 z-10 flex items-center justify-between gap-2 px-3 py-2 rounded-xl border backdrop-blur-xs ${
                                isDayToday
                                  ? 'bg-emerald-50/95 border-emerald-200 text-emerald-900'
                                  : isDaySunday
                                    ? 'bg-rose-50/95 border-rose-200 text-rose-900'
                                    : 'bg-slate-100/95 border-slate-200 text-slate-800'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                <span className="font-extrabold text-xs tracking-tight truncate">
                                  📅 {formatIndonesianFullDate(dateKey)}
                                </span>
                                <span className="text-[10px] font-extrabold bg-white/90 text-slate-700 px-2 py-0.5 rounded-full border border-slate-200/80 shrink-0">
                                  {dayItems.length} Agenda
                                </span>
                                {isDayToday && (
                                  <span className="text-[9px] font-extrabold uppercase bg-emerald-600 text-white px-2 py-0.5 rounded-full shrink-0">
                                    Hari Ini
                                  </span>
                                )}
                                {isDaySunday && (
                                  <span className="text-[9px] font-extrabold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full border border-rose-200 shrink-0">
                                    Minggu
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openDateDetail(dateKey, dayItems[0]?.id)}
                                  className="text-[10px] font-bold bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200/90 px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 shadow-2xs"
                                  title={`Lihat rincian lengkap ${totalDayCount} agenda pada tanggal ini`}
                                >
                                  <Eye className="h-3 w-3" />
                                  <span className="hidden sm:inline">Rincian Tanggal</span>
                                </button>
                                {onQuickAddSchedule && (
                                  <button
                                    type="button"
                                    onClick={() => onQuickAddSchedule(dateKey)}
                                    className="p-1 bg-white hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 border border-slate-200 rounded-lg transition-all cursor-pointer shadow-2xs"
                                    title={`Tambah plotting untuk ${dateKey}`}
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Daftar Kartu Agenda pada Tanggal Tersebut */}
                            <div className="space-y-2 pl-0 sm:pl-1">
                              {dayItems.map((s) => {
                                const badge = getAgendaBadgeInfo(s);
                                const leadExpertName = !s.hide_lead_expert ? (manpowerList.find(m => m.id === s.lead_expert_id)?.name || '') : '';
                                const supportNames = formatSupportNames(s.support_ids);
                                const isUntil = Boolean(s.is_until_finished || !s.end_time);
                                const timeText = isUntil
                                  ? (s.start_time ? `${s.start_time} WIB - Selesai` : 'Sampai Selesai')
                                  : (s.start_time && s.end_time ? `${s.start_time} - ${s.end_time} WIB` : 'Standar');
                                const shortTags = getScheduleShortUnitTags(s.unit_ids, units);
                                const unitCount = (s.unit_descriptions || []).filter(d => d.trim()).length;

                                return (
                                  <div
                                    key={s.id}
                                    onClick={() => openDateDetail(dateKey, s.id)}
                                    className="p-3 sm:p-3.5 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:shadow-sm transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 relative overflow-hidden"
                                  >
                                    <div className={`absolute top-0 bottom-0 left-0 w-1.5 ${getPriorityDot(s.priority)}`} />
                                    <div className="pl-2.5 min-w-0 flex-1 space-y-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded border ${badge.cls}`}>
                                          {badge.icon} {badge.label}
                                        </span>
                                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${getStatusColor(s.status)}`}>
                                          {s.status}
                                        </span>
                                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${getPriorityColor(s.priority)}`}>
                                          {s.priority}
                                        </span>
                                        {renderReportBadge(s)}
                                        {shortTags.length > 0 && (
                                          <div className="flex items-center gap-1 flex-wrap">
                                            {shortTags.map(tag => (
                                              <span
                                                key={tag.code}
                                                title={tag.fullName}
                                                className={`text-[8.5px] font-extrabold px-1.5 py-0.5 rounded border leading-none ${tag.badgeCls}`}
                                              >
                                                {tag.code}
                                              </span>
                                            ))}
                                            {unitCount > 0 && (
                                              <span className="text-[9px] font-semibold text-slate-400">
                                                • {unitCount} item
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                      <h4 className="font-extrabold text-slate-800 text-xs sm:text-sm leading-snug break-words">
                                        {s.client_name}
                                      </h4>
                                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
                                        <span className="font-mono">🕒 {timeText}</span>
                                        {s.end_date && s.end_date !== s.start_date && (
                                          <span className="font-mono font-semibold text-emerald-700">
                                            📆 s/d {s.end_date}
                                          </span>
                                        )}
                                        {(leadExpertName || supportNames) && (
                                          <span className="leading-snug">
                                            👥 {[leadExpertName ? `${leadExpertName} (Lead)` : '', supportNames].filter(Boolean).join(', ')}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                    <div className="pl-2.5 sm:pl-0 flex items-center gap-1.5 shrink-0 flex-wrap">
                                      {onSaveInspectionReport && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setReportModalSchedule(s);
                                          }}
                                          className="text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1.5 rounded-lg border border-emerald-200 cursor-pointer flex items-center gap-1"
                                        >
                                          <ClipboardCheck className="h-3 w-3" /> {getReportUiConfig(s.agenda_type).buttonLabel}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setSuratTugasModalSchedule(s);
                                        }}
                                        className="text-[10px] font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-2.5 py-1.5 rounded-lg border border-blue-200 cursor-pointer flex items-center gap-1"
                                      >
                                        <FileDown className="h-3 w-3" /> ST/SPPD
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onEditSchedule(s);
                                        }}
                                        className="text-[10px] font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200 cursor-pointer"
                                      >
                                        Edit
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </div>

      {/* Selected Day Projects List / Side-by-Side Waiting List - Right 4 columns (Collapsible) */}
      <div className={`${isSidebarOpen ? 'lg:col-span-4 flex flex-col gap-4 lg:relative lg:min-h-[620px]' : 'hidden'} transition-all duration-300`}>
        <div data-tour="calendar-sidebar" className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-4 shadow-2xs flex-1 flex flex-col lg:absolute lg:inset-0 lg:overflow-hidden">
          {/* Tab Switch Sidebar — Hanya tampil bila panel kiri bukan mode Waiting List penuh (cegah duplikasi tab kembar) */}
          {viewMode !== 'waiting' && (
            <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 rounded-xl border border-slate-200 mb-3 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarTab('day')}
                className={`text-[11px] font-bold py-1.5 px-2 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 truncate ${
                  sidebarTab === 'day'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <CalendarIcon className="h-3 w-3 shrink-0 text-emerald-700" />
                <span className="truncate">Agenda ({selectedDaySchedules.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('waiting')}
                className={`text-[11px] font-bold py-1.5 px-2 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 truncate ${
                  sidebarTab === 'waiting'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Inbox className="h-3 w-3 shrink-0 text-amber-600" />
                <span className="truncate">Antrean PO</span>
                {waitingStats.totalPending > 0 && (
                  <span className="text-[9.5px] font-extrabold font-mono px-1.5 rounded-full leading-tight shrink-0 bg-amber-100 text-amber-800">
                    {waitingStats.totalPending}
                  </span>
                )}
              </button>
            </div>
          )}

          {viewMode !== 'waiting' && sidebarTab === 'waiting' ? (
            <div className="flex-1 min-h-0 flex flex-col">
              <WaitingListPanel
                items={waitingListItems}
                schedules={schedules}
                units={units}
                variant="sidebar"
                activeCalendarMonth={currentMonthYm}
                onAdd={() => onAddWaitingItem?.()}
                onEdit={(item) => onEditWaitingItem?.(item)}
                onDelete={(item) => onDeleteWaitingItem?.(item)}
                onPlot={(item) => onPlotWaitingItem?.(item)}
                onLinkExistingSchedule={(item, s) => onLinkWaitingToSchedule?.(item, s)}
                onJumpToDate={(dateStr) => {
                  onSelectDate(dateStr);
                  setSidebarTab('day');
                }}
                onStartTour={onStartTour ? () => onStartTour('waiting') : undefined}
              />
            </div>
          ) : (
          <>
          <div className="mb-3 flex items-center justify-between gap-2 shrink-0">
            {(() => {
              const dt = parseLocalDate(selectedDate);
              const isSunday = dt.getDay() === 0;
              const dayNamesIndo = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
              const formattedSelectedDate = `${dayNamesIndo[dt.getDay()]}, ${formatIndonesianShortDate(dt)} ${dt.getFullYear()}`;
              return (
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h4 className="font-extrabold text-slate-900 text-xs tracking-tight">
                      {formattedSelectedDate}
                    </h4>
                    {isSunday && (
                      <span className="text-[9px] font-bold bg-rose-50 text-rose-700 px-1.5 py-0.5 rounded border border-rose-200">
                        Hari Minggu
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {selectedDaySchedules.length > 0
                      ? `${selectedDaySchedules.length} agenda terjadwal`
                      : 'Belum ada agenda pada tanggal ini'}
                  </p>
                </div>
              );
            })()}
            <button
              type="button"
              onClick={() => openDateDetail(selectedDate)}
              className="text-[10.5px] bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
              title="Buka rincian lengkap tanggal ini"
            >
              <Eye className="h-3 w-3 text-slate-500" />
              <span>Rincian</span>
            </button>
          </div>

          <div className="space-y-2.5 overflow-y-auto flex-1 min-h-0 max-h-[420px] lg:max-h-none pr-1">
            {selectedDaySchedules.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center bg-slate-50/50 rounded-xl border border-slate-200 border-dashed h-full px-4">
                <AlertCircle className="h-7 w-7 text-slate-300 mb-2" />
                <p className="text-xs text-slate-600 font-semibold">Tidak ada agenda terjadwal</p>
                <p className="text-[10.5px] text-slate-400 mt-1">Klik &ldquo;Tambah Plotting Baru&rdquo; untuk menambahkan jadwal</p>
              </div>
            ) : (
              selectedDaySchedules.map((s) => {
                const showLead = !s.hide_lead_expert && Boolean(s.lead_expert_id);
                const leadExpertName = showLead ? (manpowerList.find(m => m.id === s.lead_expert_id)?.name || 'Belum Ditentukan') : '';
                const supportNames = formatSupportNames(s.support_ids) || 'Tidak ada';
                const badge = getAgendaBadgeInfo(s);

                return (
                  <div
                    key={s.id}
                    className="p-3 bg-white rounded-xl border border-slate-200 hover:border-slate-300 transition-colors space-y-2 relative"
                  >
                    {/* Priority Bar Indicator */}
                    <div className={`absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r ${getPriorityDot(s.priority)}`} />

                    <div className="pl-2">
                      <div className="flex items-start justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDateDetail(selectedDate, s.id)}
                          className="font-extrabold text-slate-900 hover:text-emerald-700 text-xs text-left leading-snug line-clamp-2 cursor-pointer transition-colors"
                          title={`${s.client_name} — Klik untuk lihat rincian lengkap`}
                        >
                          {s.client_name}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${getPriorityColor(s.priority)}`}>
                            {s.priority}
                          </span>
                          <button
                            type="button"
                            onClick={() => onDeleteSchedule(s.id)}
                            className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            title="Hapus jadwal ini"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {/* Agenda Type & Report Badges */}
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className={`text-[9px] font-bold uppercase border px-1.5 py-0.5 rounded-md truncate max-w-[220px] ${badge.cls}`} title={badge.label}>
                          {badge.label}
                        </span>
                        {renderReportBadge(s)}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1.5 text-[10.5px] text-slate-500">
                        <div className="inline-flex items-center gap-1 min-w-0">
                          <Tag className="h-3 w-3 text-slate-400 shrink-0" />
                          <span className="truncate font-medium">{s.pic_name || 'Tanpa PIC'}</span>
                        </div>
                        {(s.start_time || s.end_time || s.is_until_finished) && (
                          <div className="inline-flex items-center gap-1 text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded font-mono text-[9.5px] font-semibold shrink-0">
                            <Clock className="h-2.5 w-2.5 text-slate-400" />
                            <span>
                              {s.is_until_finished || !s.end_time
                                ? (s.start_time ? `${s.start_time} – Selesai` : 'Sampai Selesai')
                                : `${s.start_time || '09:00'} – ${s.end_time} WIB`}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Rincian Unit Ringkas dengan Tag Kategori K3 Singkat */}
                      {renderCompactUnitSection(s, 'sidebar')}

                      {/* Compact Staff Plot (tanpa ruang kosong jauh di tengah) */}
                      <div className="mt-2 pt-2 border-t border-slate-100 space-y-0.5 text-[10.5px]">
                        {showLead && (
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-slate-400 font-medium shrink-0">Lead:</span>
                            <span className="text-slate-800 font-bold break-words">{leadExpertName}</span>
                          </div>
                        )}
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-slate-400 font-medium shrink-0">{showLead ? 'Support:' : 'Tim:'}</span>
                          <span className="text-slate-700 font-semibold leading-snug break-words" title={supportNames}>
                            {supportNames}
                          </span>
                        </div>
                      </div>

                      {/* Log creator/updater */}
                      {(s.created_by || s.updated_by) && (
                        <div className="mt-1.5 text-[9.5px] text-slate-400 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          {s.created_by && (
                            <span>Input: <strong className="font-semibold text-slate-500">{s.created_by}</strong></span>
                          )}
                          {s.updated_by && s.updated_by !== s.created_by && (
                            <span>Edit: <strong className="font-semibold text-slate-500">{s.updated_by}</strong></span>
                          )}
                        </div>
                      )}

                      {/* Quick Status Selector & Clean Action Row (Tanpa tombol Hapus merah di bar bawah) */}
                      <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1.5">
                        {onUpdateScheduleStatus ? (
                          <select
                            value={s.status}
                            onChange={(e) => {
                              e.stopPropagation();
                              onUpdateScheduleStatus(s.id, e.target.value as Schedule['status']);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className={`text-[10px] font-bold py-0.5 px-2 rounded-md border cursor-pointer focus:outline-none transition-colors ${getStatusColor(s.status)}`}
                          >
                            <option value="Draft">Draft</option>
                            <option value="Scheduled">Scheduled</option>
                            <option value="Completed">Completed</option>
                            <option value="Cancelled">Cancelled</option>
                          </select>
                        ) : <div />}

                        <div className="flex items-center gap-1 flex-wrap">
                          {onSaveInspectionReport && (
                            <button
                              type="button"
                              onClick={() => setReportModalSchedule(s)}
                              className="text-[10px] font-bold text-emerald-800 hover:bg-emerald-100 bg-emerald-50 px-2 py-1 rounded-md border border-emerald-200 transition-colors cursor-pointer inline-flex items-center gap-1"
                              title="Catat hasil kegiatan & pengondisian"
                            >
                              <ClipboardCheck className="h-3 w-3" />
                              <span>{getReportUiConfig(s.agenda_type).buttonLabel}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSuratTugasModalSchedule(s)}
                            className="text-[10px] font-bold text-slate-700 hover:bg-slate-100 bg-slate-50 px-2 py-1 rounded-md border border-slate-200 transition-colors cursor-pointer inline-flex items-center gap-1"
                            title="Konfigurasi & Cetak Surat Tugas & SPPD"
                          >
                            <FileDown className="h-3 w-3 text-slate-500" />
                            <span>ST/SPPD</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditSchedule(s)}
                            className="text-[10px] font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 bg-white px-2 py-1 rounded-md border border-slate-200 transition-colors cursor-pointer inline-flex items-center gap-1"
                            title="Reschedule / Edit Detail Jadwal"
                          >
                            <Edit className="h-2.5 w-2.5" />
                            <span>Edit</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Absensi Hari Ini Section */}
          {(() => {
            const selectedDayAbsences = absences.filter(a => a.date === selectedDate);
            if (selectedDayAbsences.length === 0) return null;
            return (
              <div className="mt-4 pt-4 border-t border-slate-200 shrink-0">
                <h4 className="font-bold text-slate-800 text-[10px] uppercase tracking-wider flex items-center gap-1.5 mb-2.5">
                  <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
                  <span>Tim Tidak Hadir ({selectedDayAbsences.length})</span>
                </h4>
                <div className="space-y-1.5 max-h-[120px] overflow-y-auto pr-1">
                  {selectedDayAbsences.map(abs => {
                    const person = manpowerList.find(m => m.id === abs.manpower_id);
                    const badgeColor = abs.absence_type === 'Sakit' 
                      ? 'bg-rose-50 text-rose-700 border-rose-200/60' 
                      : abs.absence_type === 'Cuti'
                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200/60'
                      : 'bg-amber-50 text-amber-700 border-amber-200/60';

                    return (
                      <div key={abs.id} className={`p-2 rounded-xl border flex items-center justify-between text-xs font-semibold ${badgeColor}`}>
                        <span className="font-bold truncate max-w-[120px]">{person?.name || 'Unknown'}</span>
                        <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
                          <span className="uppercase tracking-wider font-extrabold text-[8px] px-1 py-0.5 bg-white/70 rounded-md border border-inherit">
                            {abs.absence_type}
                          </span>
                          {abs.reason && (
                            <span className="text-slate-500 font-medium italic truncate max-w-[100px]" title={abs.reason}>
                              "{abs.reason}"
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* Tugas Hari Ini Section */}
          {(() => {
            const selectedDayTasks = tasks.filter(t => t.due_date === selectedDate);
            if (selectedDayTasks.length === 0) return null;
            return (
              <div className="mt-4 pt-4 border-t border-slate-200 shrink-0">
                <h4 className="font-bold text-slate-800 text-[10px] uppercase tracking-wider flex items-center gap-1.5 mb-2.5">
                  <span className="h-2 w-2 rounded-full bg-indigo-500 shrink-0" />
                  <span>Tugas Tim ({selectedDayTasks.length})</span>
                </h4>
                <div className="space-y-2 max-h-[150px] overflow-y-auto pr-1">
                  {selectedDayTasks.map(task => {
                    const ids = task.assignee_ids && task.assignee_ids.length > 0 ? task.assignee_ids : (task.assignee_id ? [task.assignee_id] : []);
                    const assigneeNames = ids.map(id => manpowerList.find(m => m.id === id)?.name).filter(Boolean).join(', ') || 'Tim';
                    return (
                      <div key={`side-task-${task.id}`} className="bg-white p-2.5 rounded-xl border border-indigo-100 shadow-sm flex flex-col gap-1.5">
                        <div className="flex justify-between items-start">
                          <span className="font-bold text-xs text-indigo-700">{task.title}</span>
                          <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded ${task.priority === 'P1' ? 'bg-rose-100 text-rose-700' : task.priority === 'P2' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                            {task.priority}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 line-clamp-2 leading-tight">{task.description}</p>
                        <div className="flex justify-between items-center mt-1">
                          <div className="flex items-center gap-1 text-[9px] text-slate-600 font-medium truncate">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-300 shrink-0" />
                            <span className="truncate">{assigneeNames}</span>
                          </div>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md shrink-0 ${task.status === 'Done' ? 'bg-emerald-50 text-emerald-600' : task.status === 'In Progress' ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-500'}`}>
                            {task.status}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
          </>
          )}
        </div>
      </div>

      {/* Interactive Date Detail Modal Popup — Master-Detail Split View untuk Banyak Agenda */}
      {activeModalDate && (() => {
        const daySchedules = getSchedulesForDay(activeModalDate);
        const dayAbsences = absences.filter(a => a.date === activeModalDate);
        const modalDayTasks = tasks.filter(t => t.due_date === activeModalDate);
        const isSunday = parseLocalDate(activeModalDate).getDay() === 0;
        const isMultiAgenda = daySchedules.length >= 2;

        const q = modalSearchQuery.trim().toLowerCase();
        const filteredDaySchedules = q
          ? daySchedules.filter(s => {
              const leadName = !s.hide_lead_expert ? (manpowerList.find(m => m.id === s.lead_expert_id)?.name || '') : '';
              const supportStr = formatSupportNames(s.support_ids);
              const shortCodes = getScheduleShortUnitTags(s.unit_ids, units).map(t => t.code).join(' ');
              const descStr = (s.unit_descriptions || []).join(' ');
              const hay = `${s.client_name} ${s.pic_name || ''} ${s.manual_agenda || ''} ${s.agenda_type || 'Riksa Uji'} ${leadName} ${supportStr} ${shortCodes} ${descStr}`.toLowerCase();
              return hay.includes(q);
            })
          : daySchedules;

        const activeScheduleIdx = Math.max(
          0,
          filteredDaySchedules.findIndex(s => s.id === selectedModalScheduleId)
        );
        const activeSchedule = filteredDaySchedules[activeScheduleIdx] || filteredDaySchedules[0] || null;
        // Untuk mobile accordion: biarkan user bisa menutup semua jika selectedModalScheduleId === '__none__'
        const mobileExpandedId =
          selectedModalScheduleId === '__none__'
            ? null
            : (filteredDaySchedules.some(s => s.id === selectedModalScheduleId)
                ? selectedModalScheduleId
                : (filteredDaySchedules[0]?.id ?? null));

        const renderScheduleDetailCard = (s: Schedule, opts?: { hideHeader?: boolean }) => {
          const showLead = !s.hide_lead_expert && Boolean(s.lead_expert_id);
          const leadExpertName = showLead ? (manpowerList.find(m => m.id === s.lead_expert_id)?.name || 'Belum Ditentukan') : '';
          const supportNames = formatSupportNames(s.support_ids) || 'Tidak ada support';
          const badge = getAgendaBadgeInfo(s);

          return (
            <div className={opts?.hideHeader ? 'space-y-3' : 'p-3.5 sm:p-5 bg-slate-50/60 rounded-2xl border border-slate-200/90 space-y-3 relative shadow-2xs'}>
              {!opts?.hideHeader && (
                <div className={`absolute top-0 bottom-0 left-0 w-1.5 rounded-l-2xl ${getPriorityDot(s.priority)}`} />
              )}

              <div className={opts?.hideHeader ? '' : 'pl-2'}>
                {!opts?.hideHeader && (
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <h4 className="font-extrabold text-slate-800 text-sm sm:text-base leading-snug break-words">
                        {s.client_name}
                      </h4>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span className={`text-[9px] font-extrabold uppercase border px-2 py-0.5 rounded-md ${badge.cls}`} title={badge.label}>
                          {badge.icon} {badge.label}
                        </span>
                        {s.is_until_finished && (
                          <span className="text-[9px] font-extrabold uppercase bg-rose-50 border border-rose-200 text-rose-700 px-2 py-0.5 rounded-md">
                            🔄 Sampai Selesai
                          </span>
                        )}
                        {s.end_date && s.end_date !== s.start_date && (
                          <span className="text-[9px] font-bold bg-sky-50 border border-sky-200 text-sky-700 px-2 py-0.5 rounded-md font-mono">
                            📆 {s.start_date} s/d {s.end_date}
                          </span>
                        )}
                        {renderReportBadge(s)}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5 shrink-0 items-end">
                      <span className={`text-[9.5px] sm:text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${getStatusColor(s.status)}`}>
                        Status: {s.status}
                      </span>
                      <span className={`text-[9.5px] sm:text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${getPriorityColor(s.priority)}`}>
                        Prioritas {s.priority}
                      </span>
                    </div>
                  </div>
                )}

                {/* Meta details */}
                <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${opts?.hideHeader ? '' : 'mt-3'} text-xs text-slate-600 bg-white p-2.5 sm:p-3 rounded-xl border border-slate-200`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <Tag className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span className="break-words"><strong className="text-slate-700">PIC Klien:</strong> {s.pic_name || 'Tanpa PIC'}</span>
                  </div>

                  <div className="flex items-center gap-2 min-w-0">
                    <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>
                      <strong className="text-slate-700">Jam Operasional:</strong>{' '}
                      {s.is_until_finished || !s.end_time
                        ? (s.start_time ? `${s.start_time} WIB - Selesai` : 'Sampai Selesai')
                        : (s.start_time && s.end_time ? `${s.start_time} - ${s.end_time} WIB` : 'Standar Operasional')}
                    </span>
                  </div>
                </div>

                {/* Location if any */}
                {(s.location || s.client_address) && (
                  <div className="mt-2 text-xs bg-slate-100/70 p-2.5 rounded-xl border border-slate-200 text-slate-700 flex items-start gap-2">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span className="font-medium leading-snug break-words">{s.location || s.client_address}</span>
                  </div>
                )}

                {/* Rincian Unit Alat dengan Badge Kategori K3 Singkat di Kanan */}
                {renderCompactUnitSection(s, 'modal')}

                {/* Team Section — Tidak terpotong agar seluruh nama tim terbaca jelas */}
                <div className={`mt-2.5 pt-2.5 border-t border-slate-200/60 grid grid-cols-1 ${showLead ? 'sm:grid-cols-2' : ''} gap-2 text-xs`}>
                  {showLead && (
                    <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                      <Users className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] text-slate-400 font-bold uppercase block">Lead Expert</span>
                        <span className="font-extrabold text-slate-800 leading-snug break-words block mt-0.5">{leadExpertName}</span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-start gap-2.5 bg-white p-2.5 rounded-xl border border-slate-200">
                    <Users className="h-3.5 w-3.5 text-indigo-500 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <span className="text-[10px] text-slate-400 font-bold uppercase block">{showLead ? 'Support Manpower' : 'Tim Pelaksana'}</span>
                      <span className="font-semibold text-slate-700 leading-snug break-words block mt-0.5">{supportNames}</span>
                    </div>
                  </div>
                </div>

                {/* Ringkasan hasil kegiatan jika sudah diisi */}
                {s.inspection_report && getInspectionProgress(s, units).hasReport && (
                  <div className="mt-2.5 p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-200 text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-extrabold text-emerald-800">
                        📋 Hasil: {s.inspection_report.execution_status}
                      </span>
                      <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                        Pengondisian: {s.inspection_report.ajay_status}
                      </span>
                    </div>
                    {normalizeScheduleCategory(s.agenda_type) !== 'Riksa Uji' &&
                      sanitizeExternalAttendees(s.inspection_report.external_attendees).length > 0 && (
                        <p className="text-slate-600 line-clamp-2">
                          <strong>Pihak Eksternal:</strong>{' '}
                          {formatExternalAttendeesText(s.inspection_report.external_attendees)}
                        </p>
                      )}
                    {s.inspection_report.result_summary?.trim() && (
                      <p className="text-slate-600 line-clamp-2">
                        <strong>Ringkasan:</strong> {s.inspection_report.result_summary}
                      </p>
                    )}
                    {s.inspection_report.constraints && (
                      <p className="text-slate-600 line-clamp-2">
                        <strong>Kendala:</strong> {s.inspection_report.constraints}
                      </p>
                    )}
                    {sanitizeReportLinks(s.inspection_report.links).length > 0 && (
                      <p className="text-sky-700 font-semibold text-[10px]">
                        🔗 {sanitizeReportLinks(s.inspection_report.links).length} tautan lampiran
                      </p>
                    )}
                  </div>
                )}

                {/* Log signature */}
                {(s.created_by || s.updated_by) && (
                  <div className="mt-2.5 text-[10px] text-slate-400 italic flex flex-wrap justify-between items-center gap-1.5 border-t border-slate-100 pt-2">
                    {s.created_by && (
                      <span>Dibuat oleh: <strong className="text-slate-600">{s.created_by}</strong></span>
                    )}
                    {s.updated_by && (
                      <span>Terakhir diedit: <strong className="text-slate-600">{s.updated_by}</strong></span>
                    )}
                  </div>
                )}

                {/* Action buttons inside Modal */}
                <div className="mt-3 pt-2.5 border-t border-slate-200/60 flex flex-wrap items-center justify-between gap-2">
                  {onUpdateScheduleStatus ? (
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-slate-500 font-bold">Ubah Status Cepat:</span>
                      <select
                        value={s.status}
                        onChange={(e) => {
                          onUpdateScheduleStatus(s.id, e.target.value as Schedule['status']);
                        }}
                        className={`text-xs font-bold py-1 px-2.5 rounded-xl border cursor-pointer focus:outline-none transition-all ${getStatusColor(s.status)}`}
                      >
                        <option value="Draft">Draft (Belum Pasti)</option>
                        <option value="Scheduled">Scheduled (Terjadwal/Fix)</option>
                        <option value="Completed">Completed (Selesai Inspeksi)</option>
                        <option value="Cancelled">Cancelled (Batal)</option>
                      </select>
                    </div>
                  ) : <div />}

                  <div className="flex items-center gap-2 flex-wrap">
                    {onSaveInspectionReport && (
                      <button
                        type="button"
                        onClick={() => setReportModalSchedule(s)}
                        className="text-xs font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 rounded-xl border border-emerald-200 transition-all flex items-center gap-1.5 cursor-pointer"
                        title="Catat hasil kegiatan & pengondisian"
                      >
                        <ClipboardCheck className="h-3.5 w-3.5" />
                        <span>{getReportUiConfig(s.agenda_type).buttonLabel}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSuratTugasModalSchedule(s)}
                      className="text-xs font-bold text-blue-700 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-xl border border-blue-200 transition-all flex items-center gap-1.5 cursor-pointer"
                      title="Konfigurasi & Cetak Surat Tugas & SPPD"
                    >
                      <FileDown className="h-3.5 w-3.5" />
                      <span>Surat Tugas & SPPD</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeDateDetail();
                        onEditSchedule(s);
                      }}
                      className="text-xs font-bold text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 px-3 py-1.5 rounded-xl border border-amber-200 transition-all flex items-center gap-1 cursor-pointer"
                      title="Jadwalkan Ulang / Edit Informasi Jadwal"
                    >
                      <Edit className="h-3.5 w-3.5" />
                      <span>Reschedule / Ubah</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeDateDetail();
                        onDeleteSchedule(s.id);
                      }}
                      className="text-xs font-bold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-xl border border-rose-200 transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        };

        const renderAbsencesAndTasks = () => (
          <>
            {dayAbsences.length > 0 && (
              <div className="pt-4 border-t border-slate-200">
                <h4 className="font-extrabold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-2 mb-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                  <span>Tim Manpower Tidak Hadir ({dayAbsences.length})</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {dayAbsences.map(abs => {
                    const person = manpowerList.find(m => m.id === abs.manpower_id);
                    const badgeColor = abs.absence_type === 'Sakit'
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : abs.absence_type === 'Cuti'
                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200';

                    return (
                      <div key={abs.id} className={`p-2.5 rounded-xl border space-y-1 text-xs font-bold ${badgeColor}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate">{person?.name || 'Unknown'}</span>
                          <span className="uppercase text-[9px] px-1.5 py-0.5 bg-white/80 rounded-md border border-inherit shrink-0">
                            {abs.absence_type}
                          </span>
                        </div>
                        {abs.reason && (
                          <p className="text-[10px] font-normal italic opacity-80">"{abs.reason}"</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {modalDayTasks.length > 0 && (
              <div className="pt-4 border-t border-slate-200">
                <h4 className="font-extrabold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-2 mb-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-indigo-500 shrink-0" />
                  <span>Tugas Tim ({modalDayTasks.length})</span>
                </h4>
                <div className="grid grid-cols-1 gap-2">
                  {modalDayTasks.map(task => {
                    const ids = task.assignee_ids && task.assignee_ids.length > 0 ? task.assignee_ids : (task.assignee_id ? [task.assignee_id] : []);
                    const assigneeNames = ids.map(id => manpowerList.find(m => m.id === id)?.name).filter(Boolean).join(', ') || 'Tim';
                    return (
                      <div key={`modal-task-${task.id}`} className="bg-indigo-50/30 p-3 rounded-xl border border-indigo-100 flex flex-col gap-1.5">
                        <div className="flex justify-between items-start gap-2">
                          <span className="font-bold text-xs text-indigo-700">{task.title}</span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md border shrink-0 ${task.priority === 'P1' ? 'bg-rose-100 text-rose-700 border-rose-200' : task.priority === 'P2' ? 'bg-amber-100 text-amber-700 border-amber-200' : 'bg-emerald-100 text-emerald-700 border-emerald-200'}`}>
                            {task.priority}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 leading-tight">{task.description}</p>
                        <div className="flex justify-between items-center mt-1 border-t border-indigo-100/50 pt-1.5">
                          <div className="flex items-center gap-1.5 text-[9px] text-slate-600 font-bold truncate">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-300 shrink-0" />
                            <span className="truncate">{assigneeNames}</span>
                          </div>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md shrink-0 ${task.status === 'Done' ? 'bg-emerald-50 text-emerald-600' : task.status === 'In Progress' ? 'bg-amber-50 text-amber-600' : 'bg-white text-slate-500 border border-slate-200'}`}>
                            {task.status}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        );

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4 transition-all duration-200 animate-in fade-in"
            {...dateDetailBackdrop}
          >
            <div
              className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full ${
                isMultiAgenda ? 'max-w-5xl max-h-[90vh] lg:h-[86vh]' : 'max-w-2xl max-h-[90vh]'
              } flex flex-col overflow-hidden animate-in zoom-in-95 duration-200`}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="p-3.5 sm:px-5 sm:py-4 border-b border-slate-100 bg-slate-50/90 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="p-2 sm:p-2.5 bg-emerald-100/80 text-emerald-700 rounded-xl border border-emerald-200/80 shrink-0">
                    <CalendarIcon className="h-4 w-4 sm:h-5 sm:w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-extrabold text-slate-800 text-xs sm:text-base tracking-tight flex items-center gap-1.5 sm:gap-2 flex-wrap">
                      <span>Rincian Agenda Operasional</span>
                      <span className="text-[10px] bg-emerald-100/80 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full font-extrabold">
                        {daySchedules.length} Agenda
                      </span>
                      {dayAbsences.length > 0 && (
                        <span className="text-[10px] bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full font-bold">
                          🚫 {dayAbsences.length} Absen
                        </span>
                      )}
                      {modalDayTasks.length > 0 && (
                        <span className="text-[10px] bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded-full font-bold">
                          📝 {modalDayTasks.length} Tugas
                        </span>
                      )}
                      {isSunday && (
                        <span className="text-[10px] font-extrabold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full border border-rose-200 flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                          Hari Minggu (Libur / Lembur K3)
                        </span>
                      )}
                    </h3>
                    <p className={`text-[11px] sm:text-xs font-medium ${isSunday ? 'text-rose-600 font-bold' : 'text-slate-500'}`}>
                      {formatIndonesianFullDate(activeModalDate)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={closeDateDetail}
                  className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 rounded-xl transition-all cursor-pointer shrink-0"
                  title="Tutup Modal"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Modal Body */}
              {daySchedules.length === 0 ? (
                <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
                  <div className="flex flex-col items-center justify-center py-8 text-center bg-slate-50/50 rounded-2xl border border-slate-200 border-dashed">
                    <AlertCircle className="h-9 w-9 text-slate-400 mb-2" />
                    <h4 className="font-bold text-slate-700 text-sm">Tidak ada agenda kegiatan</h4>
                    <p className="text-xs text-slate-400 mt-1 max-w-xs">
                      Tidak ada inspeksi atau survey yang dijadwalkan pada {formatIndonesianFullDate(activeModalDate)}.
                    </p>
                  </div>
                  {renderAbsencesAndTasks()}
                </div>
              ) : !isMultiAgenda ? (
                <div className="p-3.5 sm:p-5 overflow-y-auto flex-1 space-y-4">
                  {renderScheduleDetailCard(daySchedules[0])}
                  {renderAbsencesAndTasks()}
                </div>
              ) : (
                <>
                  {/* DESKTOP (>= lg): Master-Detail Split View agar banyak agenda tetap lega & mudah dibaca */}
                  <div className="hidden lg:flex flex-1 min-h-0 overflow-hidden">
                    {/* Left Pane: Daftar Ringkas Agenda Tanggal Ini */}
                    <div className="w-80 xl:w-[340px] border-r border-slate-200 bg-slate-50/75 flex flex-col shrink-0 min-h-0">
                      <div className="p-3 border-b border-slate-200/80 bg-white/80 space-y-2 shrink-0">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-extrabold text-slate-700 uppercase tracking-wider">
                            Daftar Agenda
                          </span>
                          <span className="font-bold text-slate-400">
                            {q ? `${filteredDaySchedules.length}/${daySchedules.length}` : `${daySchedules.length} item`}
                          </span>
                        </div>
                        {daySchedules.length >= 4 && (
                          <div className="relative">
                            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={modalSearchQuery}
                              onChange={(e) => setModalSearchQuery(e.target.value)}
                              placeholder="Filter klien / tim / unit..."
                              className="w-full bg-slate-50 focus:bg-white border border-slate-200 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                            />
                            {modalSearchQuery && (
                              <button
                                type="button"
                                onClick={() => setModalSearchQuery('')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
                        {filteredDaySchedules.length === 0 ? (
                          <div className="py-10 px-3 text-center text-xs text-slate-400">
                            Tidak ada agenda yang cocok dengan "<span className="font-bold text-slate-600">{modalSearchQuery}</span>".
                          </div>
                        ) : (
                          filteredDaySchedules.map((s) => {
                            const isActive = activeSchedule?.id === s.id;
                            const badge = getAgendaBadgeInfo(s);
                            const leadName = !s.hide_lead_expert ? (manpowerList.find(m => m.id === s.lead_expert_id)?.name || '') : '';
                            const firstSupport = formatSupportNames(s.support_ids).split(',')[0]?.trim();
                            const shortTags = getScheduleShortUnitTags(s.unit_ids, units);
                            const prog = getInspectionProgress(s, units);
                            const isUntil = Boolean(s.is_until_finished || !s.end_time);
                            const timeBrief = isUntil
                              ? (s.start_time ? `${s.start_time} - Selesai` : 'Sampai Selesai')
                              : (s.start_time && s.end_time ? `${s.start_time}-${s.end_time}` : s.start_time || 'Standar');

                            return (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => setSelectedModalScheduleId(s.id)}
                                className={`w-full text-left p-2.5 rounded-xl border transition-all relative overflow-hidden cursor-pointer ${
                                  isActive
                                    ? 'bg-white border-emerald-500 ring-2 ring-emerald-500/15 shadow-sm'
                                    : 'bg-white/80 border-slate-200/80 hover:bg-white hover:border-slate-300'
                                }`}
                              >
                                <div className={`absolute top-0 bottom-0 left-0 w-1 ${getPriorityDot(s.priority)}`} />
                                <div className="pl-2 space-y-1.5">
                                  <div className="flex items-start justify-between gap-1.5">
                                    <span className={`font-extrabold text-xs leading-snug line-clamp-2 ${isActive ? 'text-emerald-900' : 'text-slate-800'}`}>
                                      {s.client_name}
                                    </span>
                                    <span className={`text-[8.5px] font-extrabold px-1.5 py-0.5 rounded border shrink-0 ${getPriorityColor(s.priority)}`}>
                                      {s.priority}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1 flex-wrap">
                                    <span className={`text-[8px] font-extrabold uppercase px-1.5 py-0.5 rounded border ${badge.cls}`}>
                                      {badge.icon} {badge.label}
                                    </span>
                                    <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded border ${getStatusColor(s.status)}`}>
                                      {s.status}
                                    </span>
                                    {prog.hasReport && (
                                      <span className="text-[8px] font-extrabold px-1.5 py-0.5 rounded border bg-emerald-50 text-emerald-700 border-emerald-200">
                                        ✓ Hasil
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                                    <span className="font-mono truncate">🕒 {timeBrief}</span>
                                    <span className="font-semibold text-slate-600 truncate max-w-[115px]">
                                      👤 {leadName || firstSupport || '-'}
                                    </span>
                                  </div>

                                  {shortTags.length > 0 && (
                                    <div className="flex items-center gap-1 flex-wrap pt-0.5">
                                      {shortTags.slice(0, 4).map(tag => (
                                        <span
                                          key={tag.code}
                                          title={tag.fullName}
                                          className={`text-[8px] font-extrabold px-1.5 py-0.5 rounded border leading-none ${tag.badgeCls}`}
                                        >
                                          {tag.code}
                                        </span>
                                      ))}
                                      {shortTags.length > 4 && (
                                        <span className="text-[8px] font-bold text-slate-400">
                                          +{shortTags.length - 4}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Right Pane: Rincian Lengkap Agenda Terpilih */}
                    <div className="flex-1 overflow-y-auto p-5 bg-white min-w-0 space-y-4">
                      {activeSchedule ? (
                        <>
                          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                            <span className="text-xs font-bold text-slate-500">
                              Menampilkan <strong className="text-slate-800">Agenda {activeScheduleIdx + 1}</strong> dari <strong className="text-slate-800">{filteredDaySchedules.length}</strong>
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={activeScheduleIdx <= 0}
                                onClick={() => {
                                  const prev = filteredDaySchedules[activeScheduleIdx - 1];
                                  if (prev) setSelectedModalScheduleId(prev.id);
                                }}
                                className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" />
                                <span>Sebelumnya</span>
                              </button>
                              <button
                                type="button"
                                disabled={activeScheduleIdx >= filteredDaySchedules.length - 1}
                                onClick={() => {
                                  const next = filteredDaySchedules[activeScheduleIdx + 1];
                                  if (next) setSelectedModalScheduleId(next.id);
                                }}
                                className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
                              >
                                <span>Berikutnya</span>
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {renderScheduleDetailCard(activeSchedule)}
                        </>
                      ) : (
                        <div className="py-16 text-center text-xs text-slate-400">
                          Pilih agenda di sisi kiri untuk melihat detail lengkapnya.
                        </div>
                      )}

                      {renderAbsencesAndTasks()}
                    </div>
                  </div>

                  {/* MOBILE & TABLET (< lg): Accordion Ringkas yang Mudah Di-Tap */}
                  <div className="flex lg:hidden flex-col flex-1 min-h-0 overflow-hidden">
                    {daySchedules.length >= 4 && (
                      <div className="px-3.5 pt-3 pb-2.5 border-b border-slate-100 bg-white shrink-0">
                        <div className="relative">
                          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={modalSearchQuery}
                            onChange={(e) => setModalSearchQuery(e.target.value)}
                            placeholder={`Cari di ${daySchedules.length} agenda tanggal ini...`}
                            className="w-full bg-slate-50 focus:bg-white border border-slate-200 rounded-xl pl-8 pr-7 py-1.5 text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                          />
                          {modalSearchQuery && (
                            <button
                              type="button"
                              onClick={() => setModalSearchQuery('')}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                      {filteredDaySchedules.length === 0 ? (
                        <div className="py-10 text-center text-xs text-slate-400">
                          Tidak ada agenda yang cocok dengan pencarian.
                        </div>
                      ) : (
                        filteredDaySchedules.map((s) => {
                          const isExpanded = mobileExpandedId === s.id;
                          const badge = getAgendaBadgeInfo(s);
                          const shortTags = getScheduleShortUnitTags(s.unit_ids, units);
                          const isUntil = Boolean(s.is_until_finished || !s.end_time);
                          const timeBrief = isUntil
                            ? (s.start_time ? `${s.start_time} WIB - Selesai` : 'Sampai Selesai')
                            : (s.start_time && s.end_time ? `${s.start_time} - ${s.end_time} WIB` : 'Standar');

                          return (
                            <div
                              key={s.id}
                              className={`rounded-2xl border transition-all relative overflow-hidden ${
                                isExpanded
                                  ? 'bg-slate-50/70 border-emerald-400 shadow-xs'
                                  : 'bg-white border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <div className={`absolute top-0 bottom-0 left-0 w-1.5 ${getPriorityDot(s.priority)}`} />
                              <button
                                type="button"
                                onClick={() => setSelectedModalScheduleId(isExpanded ? '__none__' : s.id)}
                                className="w-full text-left pl-4 pr-3 py-3 flex items-start justify-between gap-2 cursor-pointer"
                              >
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`text-[8.5px] font-extrabold uppercase border px-1.5 py-0.5 rounded-md ${badge.cls}`}>
                                      {badge.icon} {badge.label}
                                    </span>
                                    <span className={`text-[8.5px] font-bold px-1.5 py-0.5 rounded-md border ${getStatusColor(s.status)}`}>
                                      {s.status}
                                    </span>
                                    <span className={`text-[8.5px] font-extrabold px-1.5 py-0.5 rounded-md border ${getPriorityColor(s.priority)}`}>
                                      {s.priority}
                                    </span>
                                    {renderReportBadge(s)}
                                  </div>
                                  <h4 className="font-extrabold text-slate-800 text-xs sm:text-sm leading-snug break-words">
                                    {s.client_name}
                                  </h4>
                                  <div className="flex items-center gap-2 flex-wrap text-[10px] text-slate-500">
                                    <span className="font-mono">🕒 {timeBrief}</span>
                                    {shortTags.length > 0 && (
                                      <div className="flex items-center gap-1 flex-wrap">
                                        {shortTags.slice(0, 4).map(tag => (
                                          <span
                                            key={tag.code}
                                            className={`text-[8px] font-extrabold px-1.5 py-0.5 rounded border leading-none ${tag.badgeCls}`}
                                          >
                                            {tag.code}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <span className="p-1 rounded-lg bg-slate-100 text-slate-500 shrink-0 mt-0.5">
                                  {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                                </span>
                              </button>

                              {isExpanded && (
                                <div className="pl-4 pr-3 pb-3.5 pt-1 border-t border-slate-200/70">
                                  {renderScheduleDetailCard(s, { hideHeader: true })}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}

                      {renderAbsencesAndTasks()}
                    </div>
                  </div>
                </>
              )}

              {/* Modal Footer */}
              <div className="p-3.5 sm:px-5 sm:py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2.5 shrink-0">
                {onQuickAddSchedule ? (
                  <button
                    type="button"
                    onClick={() => {
                      const targetDate = activeModalDate;
                      closeDateDetail();
                      onQuickAddSchedule(targetDate);
                    }}
                    className="text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 sm:px-4 sm:py-2 rounded-xl border border-emerald-700 transition-all flex items-center gap-1.5 shadow-xs active:scale-95 cursor-pointer truncate"
                  >
                    <Plus className="h-4 w-4 shrink-0" />
                    <span className="truncate">Tambah Plotting Tanggal Ini</span>
                  </button>
                ) : <div />}

                <button
                  type="button"
                  onClick={closeDateDetail}
                  className="text-xs font-bold text-slate-600 hover:text-slate-800 bg-white hover:bg-slate-100 px-3.5 py-2 sm:px-4 sm:py-2 rounded-xl border border-slate-200 transition-all cursor-pointer shadow-2xs shrink-0"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Cetak Surat Tugas & SPPD */}
      <SuratTugasModal
        isOpen={!!suratTugasModalSchedule}
        onClose={() => setSuratTugasModalSchedule(null)}
        schedule={suratTugasModalSchedule}
        manpowerList={manpowerList}
        units={units}
      />

      {/* Modal Catatan Hasil Kegiatan & Pengondisian */}
      {onSaveInspectionReport && (
        <InspectionReportModal
          isOpen={!!reportModalSchedule}
          schedule={reportModalSchedule}
          allSchedules={schedules}
          units={units}
          manpowerList={manpowerList}
          activeUser={activeUser}
          recoverySource="calendar"
          onClose={() => setReportModalSchedule(null)}
          onSave={onSaveInspectionReport}
          onCreateContinuation={onCreateContinuationSchedule}
        />
      )}
    </div>
  );
}
