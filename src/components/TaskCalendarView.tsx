import React, { useState, useMemo } from 'react';
import { TeamTask, Manpower } from '../types';
import { 
  ChevronLeft, ChevronRight, Calendar as CalendarIcon, 
  Plus, Clock, Send, List
} from 'lucide-react';
import { TASK_CATEGORIES, getDeadlineCountdown, formatIndonesianDateWithDay } from './TaskBoard';
import { toWibDate } from '../lib/dateUtils';

interface TaskCalendarViewProps {
  tasks: TeamTask[];
  manpowerList: Manpower[];
  onSelectTask: (task: TeamTask) => void;
  onAddTaskOnDate: (dateStr: string) => void;
  onSendWhatsappReminder: (task: TeamTask) => void;
}

export default function TaskCalendarView({
  tasks,
  manpowerList,
  onSelectTask,
  onAddTaskOnDate,
  onSendWhatsappReminder
}: TaskCalendarViewProps) {
  const todayStr = toWibDate(new Date());
  const [initY, initM] = todayStr.split('-').map(Number);
  const [currentYear, setCurrentYear] = useState(initY || new Date().getFullYear());
  const [currentMonth, setCurrentMonth] = useState((initM || 1) - 1); // 0 - 11
  const [viewLayout, setViewLayout] = useState<'grid' | 'list'>('grid');

  const monthNames = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const daysOfWeek = [
    { full: 'Senin', short: 'Sen' },
    { full: 'Selasa', short: 'Sel' },
    { full: 'Rabu', short: 'Rab' },
    { full: 'Kamis', short: 'Kam' },
    { full: 'Jumat', short: 'Jum' },
    { full: 'Sabtu', short: 'Sab' },
    { full: 'Minggu', short: 'Min' }
  ];

  const handlePrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear(prev => prev - 1);
    } else {
      setCurrentMonth(prev => prev - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear(prev => prev + 1);
    } else {
      setCurrentMonth(prev => prev + 1);
    }
  };

  const handleToday = () => {
    const wibNow = toWibDate(new Date());
    const [y, m] = wibNow.split('-').map(Number);
    setCurrentYear(y);
    setCurrentMonth(m - 1);
  };

  // Build calendar matrix (Monday-based)
  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(currentYear, currentMonth, 1);
    const lastDayOfMonth = new Date(currentYear, currentMonth + 1, 0);

    // Day of week: 0 (Sun) to 6 (Sat). We want Monday (1) as 0, Sunday (0) as 6
    let startingDay = firstDayOfMonth.getDay() - 1;
    if (startingDay === -1) startingDay = 6;

    const daysInMonth = lastDayOfMonth.getDate();

    // Previous month padding
    const prevMonthLastDay = new Date(currentYear, currentMonth, 0).getDate();
    const days: { dateStr: string; dayNum: number; isCurrentMonth: boolean }[] = [];

    for (let i = startingDay - 1; i >= 0; i--) {
      const pDay = prevMonthLastDay - i;
      const m = currentMonth === 0 ? 12 : currentMonth;
      const y = currentMonth === 0 ? currentYear - 1 : currentYear;
      const dateStr = `${y}-${String(m).padStart(2, '0')}-${String(pDay).padStart(2, '0')}`;
      days.push({ dateStr, dayNum: pDay, isCurrentMonth: false });
    }

    // Current month days
    for (let i = 1; i <= daysInMonth; i++) {
      const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      days.push({ dateStr, dayNum: i, isCurrentMonth: true });
    }

    // Next month padding to fill complete grid of 35 or 42
    const totalCells = days.length > 35 ? 42 : 35;
    const remaining = totalCells - days.length;
    for (let i = 1; i <= remaining; i++) {
      const m = currentMonth === 11 ? 1 : currentMonth + 2;
      const y = currentMonth === 11 ? currentYear + 1 : currentYear;
      const dateStr = `${y}-${String(m).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      days.push({ dateStr, dayNum: i, isCurrentMonth: false });
    }

    return days;
  }, [currentYear, currentMonth]);

  // Index tasks by due_date
  const tasksByDate = useMemo(() => {
    const map: Record<string, TeamTask[]> = {};
    tasks.forEach(task => {
      if (!task.due_date) return;
      if (!map[task.due_date]) {
        map[task.due_date] = [];
      }
      map[task.due_date].push(task);
    });
    return map;
  }, [tasks]);

  // Tasks for the viewed month (for mobile-friendly Agenda List layout)
  const monthTasksSorted = useMemo(() => {
    const prefix = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    return tasks
      .filter(t => (t.due_date || '').startsWith(prefix))
      .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
  }, [tasks, currentYear, currentMonth]);

  const priorityBadgeClasses: Record<string, string> = {
    'P1': 'bg-rose-500 text-white',
    'P2': 'bg-amber-500 text-white',
    'P3': 'bg-emerald-500 text-white'
  };

  return (
    <div className="flex flex-col h-full bg-slate-50/50 p-3 sm:p-5 overflow-y-auto">
      {/* Calendar Header Toolbar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs mb-4">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
            <CalendarIcon className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-800">
              {monthNames[currentMonth]} {currentYear}
            </h3>
            <p className="text-xs text-slate-500">
              Kalender khusus deadline & notulensi tugas tim AksaraSync
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
          {/* Grid / List View Switcher */}
          <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setViewLayout('grid')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                viewLayout === 'grid' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              Kalender
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('list')}
              className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 ${
                viewLayout === 'list' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <List className="h-3 w-3" />
              <span>Daftar</span>
            </button>
          </div>

          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              onClick={handlePrevMonth}
              className="p-1.5 hover:bg-white text-slate-600 hover:text-slate-900 rounded-lg transition-all cursor-pointer"
              title="Bulan Sebelumnya"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={handleToday}
              className="px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-white rounded-lg transition-all cursor-pointer"
            >
              Bulan Ini
            </button>
            <button
              onClick={handleNextMonth}
              className="p-1.5 hover:bg-white text-slate-600 hover:text-slate-900 rounded-lg transition-all cursor-pointer"
              title="Bulan Berikutnya"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <button
            onClick={() => onAddTaskOnDate(todayStr)}
            className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-xs shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Tugas Baru</span>
          </button>
        </div>
      </div>

      {viewLayout === 'list' ? (
        /* Responsive Chronological List View */
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-3 sm:p-4 space-y-2.5 flex-1">
          {monthTasksSorted.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs">
              <CalendarIcon className="h-8 w-8 mx-auto mb-2 text-slate-300" />
              Belum ada deadline tugas pada {monthNames[currentMonth]} {currentYear}.
            </div>
          ) : (
            monthTasksSorted.map(task => {
              const deadlineInfo = getDeadlineCountdown(task.due_date, task.due_time, task.status);
              const categoryObj = TASK_CATEGORIES.find(c => c.id === task.category);
              const ids = task.assignee_ids && task.assignee_ids.length > 0 ? task.assignee_ids : (task.assignee_id ? [task.assignee_id] : []);
              const picNames = manpowerList.filter(m => ids.includes(m.id)).map(m => m.name).join(', ') || 'Tim';
              const isDone = task.status === 'Done';
              const isCancelled = task.status === 'Cancelled';

              return (
                <div
                  key={task.id}
                  onClick={() => onSelectTask(task)}
                  className="p-3 rounded-xl border border-slate-200 hover:border-indigo-300 bg-slate-50/40 hover:bg-white transition-all cursor-pointer flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs">{categoryObj?.icon || '📌'}</span>
                      <span className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded ${priorityBadgeClasses[task.priority] || 'bg-slate-500 text-white'}`}>
                        {task.priority}
                      </span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full ${deadlineInfo.badgeClass}`}>
                        {deadlineInfo.text}
                      </span>
                    </div>
                    <h4 className={`text-xs sm:text-sm font-bold truncate ${isDone ? 'line-through text-slate-400' : 'text-slate-800'}`}>
                      {task.title}
                    </h4>
                    <div className="text-[10px] text-slate-500 flex flex-wrap gap-x-2.5 gap-y-0.5">
                      <span>📅 {formatIndonesianDateWithDay(task.due_date, task.due_time)}</span>
                      <span>👤 {picNames}</span>
                    </div>
                  </div>
                  {!isDone && !isCancelled && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onSendWhatsappReminder(task);
                      }}
                      className="p-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl shrink-0 cursor-pointer"
                      title="Kirim pengingat WhatsApp"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Calendar Grid */
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden flex flex-col flex-1">
          {/* Day of week headers (3-letter short on mobile so they never collide!) */}
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[10px] sm:text-xs font-extrabold text-slate-500 py-2 sm:py-2.5">
            {daysOfWeek.map((day, idx) => (
              <div key={day.full} className={idx === 6 ? 'text-rose-500' : idx === 5 ? 'text-amber-600' : ''}>
                <span className="hidden sm:inline">{day.full}</span>
                <span className="sm:hidden">{day.short}</span>
              </div>
            ))}
          </div>

          {/* Days grid */}
          <div className="grid grid-cols-7 auto-rows-fr flex-1 divide-x divide-y divide-slate-100 min-h-[380px] sm:min-h-[540px]">
            {calendarDays.map((cell, idx) => {
              const dateTasks = tasksByDate[cell.dateStr] || [];
              const isToday = cell.dateStr === todayStr;
              const maxChips = 3;

              return (
                <div
                  key={cell.dateStr + '-' + idx}
                  onClick={() => onAddTaskOnDate(cell.dateStr)}
                  className={`min-h-[72px] sm:min-h-[110px] p-1 sm:p-2 flex flex-col transition-colors group relative cursor-pointer ${
                    cell.isCurrentMonth ? 'bg-white' : 'bg-slate-50/40 text-slate-300'
                  } hover:bg-indigo-50/20`}
                >
                  {/* Cell Header */}
                  <div className="flex justify-between items-center mb-1 sm:mb-1.5">
                    <span
                      className={`text-[10px] sm:text-xs font-bold w-5 h-5 sm:w-6 sm:h-6 flex items-center justify-center rounded-full transition-all ${
                        isToday
                          ? 'bg-indigo-600 text-white shadow-xs font-extrabold'
                          : cell.isCurrentMonth
                          ? 'text-slate-700'
                          : 'text-slate-300'
                      }`}
                    >
                      {cell.dayNum}
                    </span>

                    {/* Add Task button (visible on hover desktop, subtle on touch) */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddTaskOnDate(cell.dateStr);
                      }}
                      className="hidden sm:flex opacity-0 group-hover:opacity-100 text-indigo-600 hover:bg-indigo-50 p-1 rounded-md transition-all text-[10px] font-bold items-center gap-0.5 cursor-pointer"
                      title={`Tambah tugas untuk ${cell.dateStr}`}
                    >
                      <Plus className="h-3 w-3" />
                    </button>

                    {/* Mobile task count pill */}
                    {dateTasks.length > 0 && (
                      <span className="sm:hidden text-[8px] font-extrabold bg-indigo-600 text-white px-1 py-0.5 rounded-full leading-none">
                        {dateTasks.length}
                      </span>
                    )}
                  </div>

                  {/* Mobile Task Dots + Tappable First Task */}
                  <div className="sm:hidden flex flex-col gap-0.5 flex-1">
                    {dateTasks.slice(0, 2).map(task => (
                      <div
                        key={`m-${task.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTask(task);
                        }}
                        className={`text-[8px] font-bold px-1 py-0.5 rounded truncate leading-tight ${
                          task.status === 'Done'
                            ? 'bg-emerald-50 text-emerald-700 line-through'
                            : task.priority === 'P1'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-indigo-50 text-indigo-800'
                        }`}
                      >
                        {task.title}
                      </div>
                    ))}
                    {dateTasks.length > 2 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setViewLayout('list');
                        }}
                        className="text-[8px] font-extrabold text-indigo-600 text-center"
                      >
                        +{dateTasks.length - 2} lagi
                      </button>
                    )}
                  </div>

                  {/* Desktop Task Chips (capped at 3 with +N lagi) */}
                  <div className="hidden sm:flex flex-col flex-1 space-y-1">
                    {dateTasks.slice(0, maxChips).map(task => {
                      const deadlineInfo = getDeadlineCountdown(task.due_date, task.due_time, task.status);
                      const categoryObj = TASK_CATEGORIES.find(c => c.id === task.category);
                      const isDone = task.status === 'Done';
                      const isCancelled = task.status === 'Cancelled';

                      return (
                        <div
                          key={task.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTask(task);
                          }}
                          className={`p-1.5 rounded-lg border text-left transition-all cursor-pointer group/task flex flex-col gap-0.5 shadow-2xs ${
                            isDone
                              ? 'bg-emerald-50/80 border-emerald-200 opacity-70 hover:opacity-100'
                              : isCancelled
                              ? 'bg-slate-100 border-slate-200 opacity-50'
                              : deadlineInfo.type === 'overdue'
                              ? 'bg-rose-50 border-rose-300 hover:border-rose-400'
                              : deadlineInfo.type === 'urgent'
                              ? 'bg-amber-50 border-amber-300 hover:border-amber-400'
                              : 'bg-white border-slate-200 hover:border-indigo-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1 min-w-0">
                              <span className="text-[10px]">{categoryObj?.icon || '📌'}</span>
                              <span className={`text-[9px] font-extrabold px-1 rounded ${priorityBadgeClasses[task.priority] || 'bg-slate-500 text-white'}`}>
                                {task.priority}
                              </span>
                            </div>

                            {/* Quick WA Reminder Button (visible on touch & desktop hover) */}
                            {!isDone && !isCancelled && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSendWhatsappReminder(task);
                                }}
                                className="opacity-100 sm:opacity-0 sm:group-hover/task:opacity-100 hover:bg-emerald-100 text-emerald-700 p-0.5 rounded transition-all shrink-0 cursor-pointer"
                                title="Kirim pengingat WhatsApp"
                              >
                                <Send className="h-2.5 w-2.5" />
                              </button>
                            )}
                          </div>

                          <div className={`text-[11px] font-bold line-clamp-1 leading-tight ${isDone ? 'line-through text-slate-400' : 'text-slate-800 group-hover/task:text-indigo-600'}`}>
                            {task.title}
                          </div>

                          {task.due_time && (
                            <div className="text-[9px] text-slate-400 flex items-center gap-1">
                              <Clock className="h-2.5 w-2.5" />
                              <span>{task.due_time} WIB</span>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {dateTasks.length > maxChips && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setViewLayout('list');
                        }}
                        className="w-full text-[9px] font-extrabold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md py-0.5 text-center cursor-pointer"
                      >
                        +{dateTasks.length - maxChips} lagi
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Legend & Instructions */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 bg-white p-3 rounded-xl border border-slate-200">
        <div className="flex items-center gap-4 flex-wrap">
          <span className="font-bold text-slate-700">Keterangan:</span>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            <span>P1 (Mendesak)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
            <span>P2 (Sedang)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            <span>P3 (Rendah)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-200 border border-rose-400" />
            <span>Terlewat (Overdue)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-200 border border-amber-400" />
            <span>Deadline Hari Ini</span>
          </div>
        </div>

        <div className="text-[11px] text-slate-400 italic">
          💡 Tips: Klik tanggal untuk langsung membuat tugas pada hari tersebut.
        </div>
      </div>
    </div>
  );
}
