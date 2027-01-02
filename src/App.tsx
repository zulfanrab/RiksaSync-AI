/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { Plus, Users, CalendarDays, Award, CheckCircle2, Shield, Settings, Info, Sparkles, AlertTriangle, ClipboardList, Database, Code, Copy, X, BookOpen, MapPin, Link2, FileText, RefreshCcw, ScanLine, Presentation, CloudSun, PhoneCall, LayoutGrid } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import Navbar from './components/Navbar';
import SummaryWidget from './components/SummaryWidget';
import CalendarView from './components/CalendarView';
import ManpowerGrid from './components/ManpowerGrid';
import ScheduleForm from './components/ScheduleForm';
import ManpowerManagement from './components/ManpowerManagement';
import WhatsappDispatcher from './components/WhatsappDispatcher';
import { Manpower, Unit, Schedule, ManpowerAbsence, QuickLink, InspectionReport, KendalaRecord, WaitingListItem } from './types';
import { useUser } from './context/UserContext';
import LoginScreen from './components/LoginScreen';
import { supabase, isSupabaseConfigured } from './lib/supabase';
import GuideModal from './components/GuideModal';
import WaitingListFormModal from './components/WaitingListFormModal';
import PlotWaitingItemModal from './components/PlotWaitingItemModal';
import AppUpdateNotifier from './components/AppUpdateNotifier';
import InteractiveTour, { MODULE_TOUR_META, resolveTourModule } from './components/InteractiveTour';
import ModuleTourBanner from './components/ModuleTourBanner';
import { hasSeenModuleTour, markModuleTourSeen, type TourModuleId } from './lib/appVersion';

import { lazyWithRetry } from './lib/lazyWithRetry';

// Lazy-load modul sekunder dengan auto-recovery pasca-deploy (tetap keep-alive lewat visitedTabs)
const KendalaModule = lazyWithRetry(() => import('./components/KendalaModule'), 'KendalaModule');
const DivisionLinksModule = lazyWithRetry(() => import('./components/DivisionLinksModule'), 'DivisionLinksModule');
const AttendanceModule = lazyWithRetry(() => import('./components/AttendanceModule'), 'AttendanceModule');
const PenomoranModule = lazyWithRetry(() => import('./components/PenomoranModule'), 'PenomoranModule');
const MonthlyMeetingModule = lazyWithRetry(() => import('./components/meeting/MonthlyMeetingModule'), 'MonthlyMeetingModule');
const DocumentScannerModule = lazyWithRetry(() => import('./components/scanner/DocumentScannerModule'), 'DocumentScannerModule');
const FollowUpModule = lazyWithRetry(() => import('./components/followup/FollowUpModule'), 'FollowUpModule');

const TabLoadingFallback = () => (
  <div className="flex flex-col items-center justify-center py-20 text-center text-slate-400">
    <div className="h-8 w-8 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin mb-3" />
    <p className="text-xs font-bold text-slate-500">Memuat modul...</p>
  </div>
);
import { safeIsoDate, toWibDate, getWibTimeParts, getWibDayOfWeek } from './lib/dateUtils';
import { sendPushNotification, formatScheduleNotification } from './lib/pushNotifier';
import { useBackdropDismiss } from './lib/useBackdropDismiss';
import { getActiveReportModalRecovery } from './lib/reportDraftStorage';
import {
  SCHEDULE_META_URL_PREFIX,
  ScheduleMetaFallback,
  addDaysIso,
  isMissingScheduleColumnError,
  readLocalScheduleMetaMap,
  writeLocalScheduleMeta
} from './lib/inspectionReport';
import {
  KENDALA_META_URL_PREFIX,
  buildFollowupScheduleDraft,
  buildKendalaFromSchedule,
  mergeKendalaRecords,
  readLocalKendalaMap,
  scheduleHasKendala,
  writeLocalKendalaMap,
  writeLocalKendalaRecord
} from './lib/kendalaEngine';
import {
  WAITING_LIST_META_URL_PREFIX,
  buildScheduleDraftFromWaitingItem,
  markWaitingItemsScheduled,
  mergeWaitingListItems,
  readLocalWaitingListMap,
  writeLocalWaitingListItem,
  writeLocalWaitingListMap
} from './lib/waitingListEngine';

const INITIAL_MANPOWER: Manpower[] = [
  { id: 'm1',  name: 'Angga',    role: 'Leader & Ahli Utama', status: 'internal', skp: ['PTP', 'PAA', 'Elevator', 'Eskalator'] },
  { id: 'm2',  name: 'Imam',     role: 'Ahli Spesialis',      status: 'internal', skp: ['PUBT', 'Instalasi Listrik'] },
  { id: 'm3',  name: 'Fauzan',   role: 'Ahli Spesialis',      status: 'internal', skp: ['Instalasi Listrik', 'PAA'] },
  { id: 'm4',  name: 'Fakhziar', role: 'Ahli Spesialis',      status: 'internal', skp: ['PUBT'] },
  { id: 'm5',  name: 'Fazar',    role: 'Ahli Spesialis',      status: 'internal', skp: ['PTP', 'Instalasi Listrik'] },
  { id: 'm6',  name: 'Arya',     role: 'Support Staff',       status: 'internal', skp: [] },
  { id: 'm7',  name: 'Rio',      role: 'Support Staff',       status: 'internal', skp: [] },
  { id: 'm8',  name: 'Aulia',    role: 'Support Staff',       status: 'internal', skp: [] },
  { id: 'm9',  name: 'Disa',     role: 'Support Staff',       status: 'internal', skp: [] },
  { id: 'm10', name: 'Marsya',   role: 'Support Staff',       status: 'internal', skp: [] },
  { id: 'm11', name: 'Zulfan',   role: 'IT Staff',            status: 'internal', skp: [] },
  { id: 'm12', name: 'Katez',    role: 'Ahli Eksternal',      status: 'external', skp: ['Angkur TKPK'] },
  { id: 'm13', name: 'Riyan',    role: 'Helper & Teknisi',    status: 'external', skp: [] }
];

const INITIAL_UNITS: Unit[] = [
  { id: 'u1', unit_name: 'Pesawat Tenaga dan Produksi (PTP)', required_skp: 'PTP' },
  { id: 'u2', unit_name: 'Pesawat Angkat dan Angkut (PAA)', required_skp: 'PAA' },
  { id: 'u3', unit_name: 'Elevator & Eskalator', required_skp: 'Elevator' },
  { id: 'u4', unit_name: 'Pesawat Uap dan Bejana Tekan (PUBT)', required_skp: 'PUBT' },
  { id: 'u5', unit_name: 'Instalasi Penyalur Petir', required_skp: 'Instalasi Listrik' },
  { id: 'u6', unit_name: 'Angkur & TKPK', required_skp: 'Angkur TKPK' },
  { id: 'u7', unit_name: 'Instalasi Listrik', required_skp: 'Instalasi Listrik' },
  { id: 'u8', unit_name: 'Instalasi Proteksi Kebakaran', required_skp: '' }
];

const INITIAL_SCHEDULES: Schedule[] = [
  {
    id: 's1',
    client_name: 'PT Maju Jaya Sentosa',
    pic_name: 'Bpk. Budi',
    start_date: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    end_date: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    unit_ids: ['u1', 'u2'],
    lead_expert_id: 'm1',
    support_ids: ['m7', 'm8'],
    priority: 'P2',
    status: 'Scheduled'
  },
  {
    id: 's2',
    client_name: 'Rumah Sakit Sehat Sejahtera',
    pic_name: 'Ibu Linda',
    start_date: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    end_date: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    unit_ids: ['u4'],
    lead_expert_id: 'm2',
    support_ids: ['m6'],
    priority: 'P1',
    status: 'Scheduled'
  },
  {
    id: 's3',
    client_name: 'Apartemen Green View',
    pic_name: 'Bpk. Rahmat',
    start_date: new Date().toISOString().split('T')[0],
    end_date: new Date().toISOString().split('T')[0],
    unit_ids: ['u3'],
    lead_expert_id: 'm1',
    support_ids: ['m6', 'm7'],
    priority: 'P3',
    status: 'Scheduled'
  }
];


const INITIAL_CLIENTS: any[] = [];
const INITIAL_CLIENT_EQUIPMENTS: any[] = [];

const getLocalSchedules = (): Schedule[] => {
  if (typeof window === 'undefined') return INITIAL_SCHEDULES;
  const stored = localStorage.getItem('local_schedules');
  if (stored) {
    try {
      return JSON.parse(stored);
    } catch (e) {
      return INITIAL_SCHEDULES;
    }
  }
  localStorage.setItem('local_schedules', JSON.stringify(INITIAL_SCHEDULES));
  return INITIAL_SCHEDULES;
};

const saveLocalSchedules = (list: Schedule[]) => {
  if (typeof window !== 'undefined') {
    localStorage.setItem('local_schedules', JSON.stringify(list));
  }
};

export default function App() {
  const { activeUser, activeUserEmail, activeUserRole, currentUser, loading, logout, error: authError } = useUser();

  // Otoritas Admin / Manager / IT / Leader (untuk akses Kelola Manpower & Akun)
  const canManageAdmin = useMemo(() => {
    const uname = (currentUser?.username || activeUser || '').toLowerCase().trim();
    const fname = (currentUser?.full_name || '').toLowerCase().trim();
    const role = (currentUser?.role || activeUserRole || '').toLowerCase().trim();
    return (
      uname === 'zulfan' ||
      uname === 'angga' ||
      uname === 'marsya' ||
      uname === 'aulia' ||
      uname.includes('nisa') ||
      fname.includes('nisa') ||
      role.includes('leader') ||
      role.includes('manager') ||
      role.includes('admin') ||
      role.includes('owner') ||
      role.includes('director') ||
      role.includes('direktur') ||
      /\bit\b/i.test(role)
    );
  }, [activeUser, activeUserRole, currentUser]);

  // Helper exact identity matcher (mencegah bentrok substring seperti Aulia vs Marsya Aulia)
  const isAttendanceRecordOwnedByUser = (record: any): boolean => {
    const emailNorm = (activeUserEmail || currentUser?.email || '').toLowerCase().trim();
    const recEmail = (record?.employee_email || record?.email || '').toLowerCase().trim();
    if (emailNorm && recEmail) {
      return emailNorm === recEmail;
    }
    const candidates = new Set(
      [activeUser, currentUser?.username, currentUser?.full_name]
        .filter(Boolean)
        .map(v => String(v).toLowerCase().trim())
    );
    const recName = (record?.employee_name || '').toLowerCase().trim();
    return Boolean(recName && candidates.has(recName));
  };

  // Database States
  const [manpowerList, setManpowerList] = useState<Manpower[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [clients, setClients] = useState<{ id: string; client_name: string; pic_name: string; pic_phone: string; client_address?: string }[]>([]);
  const [absences, setAbsences] = useState<ManpowerAbsence[]>([]);
  const [isMeetingLiveStage, setIsMeetingLiveStage] = useState(false);
  const [storedKendalaMap, setStoredKendalaMap] = useState<Record<string, KendalaRecord>>(() => readLocalKendalaMap());
  const [storedWaitingListMap, setStoredWaitingListMap] = useState<Record<string, WaitingListItem>>(() => readLocalWaitingListMap());
  const [quickLinks, setQuickLinks] = useState<QuickLink[]>(() => {
    try {
      const cached = localStorage.getItem('cached_quick_links');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  });
  const [activeTab, setActiveTab] = useState<'calendar' | 'followup' | 'kendala' | 'links' | 'attendance' | 'penomoran' | 'meeting' | 'scanner'>(() => {
    if (typeof window !== 'undefined') {
      const tabParam = new URLSearchParams(window.location.search).get('tab');
      if (tabParam === 'meeting') return 'meeting';
      if (tabParam === 'scanner') return 'scanner';
      if (tabParam === 'followup') return 'followup';
      if (getActiveReportModalRecovery('kendala')) return 'kendala';
    }
    return 'calendar';
  });
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  // Lazy-mount tabs on first visit, then preserve keep-alive (eliminates eager 10k-row Penomoran query on login)
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => new Set([activeTab]));
  useEffect(() => {
    setVisitedTabs(prev => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);
  useEffect(() => {
    if (!activeUser) {
      setVisitedTabs(new Set(['calendar']));
    }
  }, [activeUser]);
  const [dbError, setDbError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Deteksi status absensi user hari ini (WIB) untuk indikator mobile dock
  const [hasAttendedToday, setHasAttendedToday] = useState(false);
  const didAutoRouteAttendanceRef = useRef(false);

  // AI Assistant Drawer / Floating Window Open State (Opsional)
  const [isAiChatOpen, setIsAiChatOpen] = useState(false);

  // Check status kehadiran user hari ini (WIB) untuk badge absensi
  useEffect(() => {
    const checkTodayAttendance = () => {
      if (!activeUser) {
        setHasAttendedToday(false);
        return;
      }
      try {
        const todayWib = toWibDate(new Date());
        const username = activeUser.toLowerCase().trim();
        const fullNameNorm = (currentUser?.full_name || '').toLowerCase().trim();

        // Minggu = hari libur operasional, tidak perlu badge pengingat absen
        if (getWibDayOfWeek(new Date()) === 0) {
          setHasAttendedToday(true);
          return;
        }

        // 1. Cek dari direct flag
        if (username && localStorage.getItem(`aksara_attended_${todayWib}_${username}`) === 'true') {
          setHasAttendedToday(true);
          return;
        }

        // 2. Cek apakah ada record di local_attendance_logs (exact match email/nama)
        const rawLogs = localStorage.getItem('local_attendance_logs');
        if (rawLogs) {
          const logs = JSON.parse(rawLogs);
          if (Array.isArray(logs)) {
            const found = logs.some((l: any) => {
              const lDate = l.timestamp ? safeIsoDate(l.timestamp) : (l.date || '');
              return lDate === todayWib && isAttendanceRecordOwnedByUser(l) && l.type === 'Masuk';
            });
            if (found) {
              setHasAttendedToday(true);
              return;
            }
          }
        }

        // 3. Cek apakah user sedang Sakit/Cuti/Izin di tabel absences
        if (manpowerList.length > 0 && absences.length > 0) {
          const currentManpower = manpowerList.find((m) => {
            const mName = (m.name || '').toLowerCase().trim();
            const mCall = (m.nama_panggilan || '').toLowerCase().trim();
            const mFull = (m.nama_lengkap || '').toLowerCase().trim();
            return (
              mName === username ||
              (mCall && mCall === username) ||
              (fullNameNorm && (mName === fullNameNorm || mFull === fullNameNorm))
            );
          });
          if (currentManpower) {
            const hasLeave = absences.some(
              (a) => a.manpower_id === currentManpower.id && a.date === todayWib
            );
            if (hasLeave) {
              setHasAttendedToday(true);
              return;
            }
          }
        }

        setHasAttendedToday(false);
      } catch {
        setHasAttendedToday(false);
      }
    };

    checkTodayAttendance();
    window.addEventListener('storage', checkTodayAttendance);
    window.addEventListener('aksara_attendance_updated', checkTodayAttendance);
    return () => {
      window.removeEventListener('storage', checkTodayAttendance);
      window.removeEventListener('aksara_attendance_updated', checkTodayAttendance);
    };
  }, [activeUser, activeUserEmail, currentUser, manpowerList, absences]);

  // System status
  const [supabaseConnected, setSupabaseConnected] = useState(false);
  const [geminiConnected, setGeminiConnected] = useState(false);

  // State to track if SQL is copied
  const [isCopied, setIsCopied] = useState(false);

  const dbErrorCombined = dbError || authError;

  const SQL_SEED_SCRIPT = `-- 0. Enable UUID extension (Required for gen_random_uuid())
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Create app_users table
CREATE TABLE IF NOT EXISTS app_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL
);

-- 2. Create manpower table
CREATE TABLE IF NOT EXISTS manpower (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('internal', 'external')),
  skp TEXT[] NOT NULL DEFAULT '{}'
);

-- 2b. Create clients table (UPGRADE 2026)
CREATE TABLE IF NOT EXISTS clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_name TEXT UNIQUE NOT NULL,
  pic_name TEXT NOT NULL,
  pic_phone TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2c. Create manpower_absences table
CREATE TABLE IF NOT EXISTS manpower_absences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manpower_id TEXT NOT NULL,
  date TEXT NOT NULL,
  absence_type TEXT NOT NULL CHECK (absence_type IN ('Sakit', 'Cuti', 'Izin')),
  reason TEXT,
  UNIQUE(manpower_id, date)
);

-- 3. Create units table
CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY,
  unit_name TEXT NOT NULL,
  required_skp TEXT NOT NULL
);

-- 4. Create schedules table
CREATE TABLE IF NOT EXISTS schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_name TEXT NOT NULL,
  pic_name TEXT NOT NULL,
  pic_phone TEXT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  unit_ids TEXT[] DEFAULT '{}',
  lead_expert_id TEXT,
  support_ids TEXT[] NOT NULL DEFAULT '{}',
  priority TEXT NOT NULL CHECK (priority IN ('P1', 'P2', 'P3')),
  status TEXT NOT NULL CHECK (status IN ('Draft', 'Scheduled', 'Completed', 'Cancelled')) DEFAULT 'Scheduled',
  unit_descriptions TEXT[] DEFAULT '{}',
  created_by TEXT,
  updated_by TEXT,
  agenda_type TEXT DEFAULT 'Riksa Uji',
  manual_agenda TEXT,
  is_until_finished BOOLEAN DEFAULT false,
  location TEXT
);

-- 4b. Migration Fallback: Ensure all columns exist on existing schedules table
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS agenda_type TEXT DEFAULT 'Riksa Uji';
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS manual_agenda TEXT;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS is_until_finished BOOLEAN DEFAULT false;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS location TEXT;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS unit_descriptions TEXT[] DEFAULT '{}';
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS unit_ids TEXT[] DEFAULT '{}';
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS lead_expert_id TEXT;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS support_ids TEXT[] DEFAULT '{}';
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS client_address TEXT;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS support_team_details JSONB;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS hide_lead_expert BOOLEAN DEFAULT false;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS inspection_report JSONB;

-- 4c. Migration Fallback: Ensure all columns exist on existing manpower table
ALTER TABLE manpower ADD COLUMN IF NOT EXISTS skp TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE manpower ADD COLUMN IF NOT EXISTS nama_panggilan TEXT;
ALTER TABLE manpower ADD COLUMN IF NOT EXISTS nama_lengkap TEXT;
ALTER TABLE manpower ADD COLUMN IF NOT EXISTS nik TEXT;
ALTER TABLE manpower ADD COLUMN IF NOT EXISTS jabatan_resmi TEXT;
ALTER TABLE manpower ADD COLUMN IF NOT EXISTS kategori_tim TEXT DEFAULT 'Internal';
ALTER TABLE manpower ADD COLUMN IF NOT EXISTS status_aktif BOOLEAN DEFAULT true;

-- 5. Seed app_users
INSERT INTO app_users (id, username, role) VALUES
  ('u1', 'Zulfan', 'IT Staff'),
  ('u2', 'Angga', 'Leader & Ahli Utama'),
  ('u3', 'Imam', 'Ahli Spesialis'),
  ('u4', 'Fakhziar', 'Ahli Spesialis'),
  ('u5', 'Fauzan', 'Ahli Spesialis'),
  ('u6', 'Ajay', 'Support Staff'),
  ('u7', 'Arya', 'Support Staff')
ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role;

-- 6. Seed manpower
INSERT INTO manpower (id, name, role, status, skp) VALUES
  ('m1', 'Angga', 'Leader & Ahli Utama', 'internal', ARRAY['PTP', 'PAA', 'Elevator', 'Eskalator']),
  ('m2', 'Imam', 'Ahli Spesialis', 'internal', ARRAY['PUBT', 'Instalasi Listrik']),
  ('m3', 'Fakhziar', 'Ahli Spesialis', 'internal', ARRAY['PUBT']),
  ('m4', 'Fauzan', 'Ahli Spesialis', 'internal', ARRAY['Instalasi Listrik', 'PAA']),
  ('m5', 'Katez', 'Ahli Eksternal', 'external', ARRAY['Angkur TKPK']),
  ('m6', 'Riyan', 'Helper & Teknisi', 'external', ARRAY[]::TEXT[]),
  ('m7', 'Ajay', 'Support Staff', 'internal', ARRAY[]::TEXT[]),
  ('m8', 'Arya', 'Support Staff', 'internal', ARRAY[]::TEXT[]),
  ('m9', 'Zulfan', 'Support Staff', 'internal', ARRAY[]::TEXT[])
ON CONFLICT (id) DO NOTHING;

-- 7. Seed units
INSERT INTO units (id, unit_name, required_skp) VALUES
  ('u1', 'Pesawat Tenaga dan Produksi (PTP)', 'PTP'),
  ('u2', 'Pesawat Angkat dan Angkut (PAA)', 'PAA'),
  ('u3', 'Elevator & Eskalator', 'Elevator'),
  ('u4', 'Pesawat Uap dan Bejana Tekan (PUBT)', 'PUBT'),
  ('u5', 'Instalasi Penyalur Petir', 'Instalasi Listrik'),
  ('u6', 'Angkur & TKPK', 'Angkur TKPK'),
  ('u7', 'Instalasi Listrik', 'Instalasi Listrik')
ON CONFLICT (id) DO NOTHING;

-- 8. Create team_tasks table for Task Management feature
CREATE TABLE IF NOT EXISTS team_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  assignee_id TEXT NOT NULL REFERENCES manpower(id) ON DELETE CASCADE,
  assignee_ids TEXT[] DEFAULT '{}',
  due_date TEXT NOT NULL,
  due_time TEXT,
  priority TEXT NOT NULL CHECK (priority IN ('P1', 'P2', 'P3')),
  status TEXT NOT NULL DEFAULT 'To Do' CHECK (status IN ('To Do', 'In Progress', 'Done', 'Cancelled')),
  category TEXT NOT NULL DEFAULT 'Lainnya',
  recurrence TEXT NOT NULL DEFAULT 'None' CHECK (recurrence IN ('None', 'Daily', 'Weekly', 'Monthly')),
  visibility TEXT NOT NULL DEFAULT 'Public' CHECK (visibility IN ('Public', 'Private')),
  cancel_reason TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  created_by TEXT,
  updated_at TIMESTAMP WITH TIME ZONE
);

-- 9. Create quick_links table for pinned quick access links
CREATE TABLE IF NOT EXISTS quick_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🔗',
  division TEXT NOT NULL DEFAULT 'Umum',
  is_locked BOOLEAN NOT NULL DEFAULT true,
  pin TEXT NOT NULL DEFAULT '0000',
  created_by TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 9b. Upgrade quick_links table with division and PIN protection
ALTER TABLE quick_links ADD COLUMN IF NOT EXISTS division TEXT DEFAULT 'Umum';
ALTER TABLE quick_links ADD COLUMN IF NOT EXISTS is_locked BOOLEAN DEFAULT true;
ALTER TABLE quick_links ADD COLUMN IF NOT EXISTS pin TEXT DEFAULT '0000';

-- 10. Create client_equipments table for Retention Module
CREATE TABLE IF NOT EXISTS client_equipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  equipment_name TEXT NOT NULL,
  equipment_type TEXT NOT NULL DEFAULT 'Lainnya',
  last_inspection_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  certificate_number TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 11. Create follow_up_logs table for Retention Module
CREATE TABLE IF NOT EXISTS follow_up_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  equipment_id UUID REFERENCES client_equipments(id) ON DELETE SET NULL,
  stage TEXT NOT NULL DEFAULT 'FU 1' CHECK (stage IN ('FU 1', 'FU 2', 'FU 3')),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Contacted', 'Minta Mundur', 'Deal (Lanjut)', 'Lost (Lepas)')),
  contacted_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  contacted_by TEXT,
  notes TEXT,
  offer_doc_url TEXT,
  invoice_doc_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 12. Create inspection_jobs table for Progress Pemeriksaan Module
CREATE TABLE IF NOT EXISTS inspection_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
  equipment_id UUID REFERENCES client_equipments(id) ON DELETE SET NULL,
  client_name TEXT NOT NULL,
  pic_name TEXT NOT NULL DEFAULT '',
  pic_phone TEXT,
  equipment_name TEXT NOT NULL,
  equipment_type TEXT NOT NULL DEFAULT 'Lainnya',
  due_date TEXT,
  stage TEXT NOT NULL DEFAULT 'Penawaran'
    CHECK (stage IN ('Penawaran', 'SPK Diterima', 'Penjadwalan', 'Pelaksanaan', 'Laporan', 'Suket Terbit')),
  offer_doc_url TEXT,
  spk_doc_url TEXT,
  report_doc_url TEXT,
  suket_doc_url TEXT,
  scheduled_date TEXT,
  completed_date TEXT,
  assigned_lead TEXT,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE,
  created_by TEXT,
  updated_by TEXT
);

-- 12b. Migration: Upgrade clients table with new columns for Retention Module
ALTER TABLE clients ADD COLUMN IF NOT EXISTS drive_folder_url TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS pic_email TEXT;

-- 12c. Migration: Upgrade team_tasks table
ALTER TABLE team_tasks ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE team_tasks ADD COLUMN IF NOT EXISTS assignee_ids TEXT[] DEFAULT '{}';
ALTER TABLE team_tasks DROP CONSTRAINT IF EXISTS team_tasks_status_check;
ALTER TABLE team_tasks ADD CONSTRAINT team_tasks_status_check CHECK (status IN ('To Do', 'In Progress', 'Done', 'Cancelled'));
ALTER TABLE team_tasks DROP CONSTRAINT IF EXISTS team_tasks_category_check;
`;

  const copyTextSafe = async (text: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.fontSize = '16px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch {}
  };

  const handleCopySql = () => {
    copyTextSafe(SQL_SEED_SCRIPT);
  };

  // App UI state (Strict WIB initialization)
  const [selectedDate, setSelectedDate] = useState<string>(() => toWibDate(new Date()));
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isManpowerMgmtOpen, setIsManpowerMgmtOpen] = useState(false);
  const [isSqlEditorOpen, setIsSqlEditorOpen] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [showWelcomeBanner, setShowWelcomeBanner] = useState(false);
  const [customSql, setCustomSql] = useState(SQL_SEED_SCRIPT);
  const [editingSchedule, setEditingSchedule] = useState<Schedule | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [summaryTrigger, setSummaryTrigger] = useState(0);

  // Waiting List & Tur Panduan Interaktif state
  const [isWaitingFormOpen, setIsWaitingFormOpen] = useState(false);
  const [editingWaitingItem, setEditingWaitingItem] = useState<WaitingListItem | null>(null);
  const [plottingWaitingItem, setPlottingWaitingItem] = useState<WaitingListItem | null>(null);
  const pendingPlotRef = useRef<{ waitingItemId: string; unitItemIds: string[] } | null>(null);
  const [forcedCalendarView, setForcedCalendarView] = useState<{ mode: 'monthly' | 'weekly' | 'agenda' | 'waiting'; seq: number } | null>(null);
  const [activeTour, setActiveTour] = useState<{ open: boolean; moduleId: TourModuleId }>({
    open: false,
    moduleId: 'calendar'
  });
  const [tourBannerTick, setTourBannerTick] = useState(0);

  const handleStartTour = (target?: string) => {
    const mod = resolveTourModule(target || activeTab);
    setActiveTab(mod);
    setActiveTour({ open: true, moduleId: mod });
  };

  // Tutup otomatis tur modul lama jika user berpindah ke tab modul lain secara manual
  useEffect(() => {
    if (activeTour.open && activeTab !== activeTour.moduleId) {
      setActiveTour((prev) => (prev.open ? { ...prev, open: false } : prev));
    }
  }, [activeTab, activeTour.open, activeTour.moduleId]);

  const showModuleTourBanner = useMemo(() => {
    void tourBannerTick;
    if (!activeUser || activeTour.open || isMeetingLiveStage) return false;
    return !hasSeenModuleTour(activeTab);
  }, [activeUser, activeTab, activeTour.open, isMeetingLiveStage, tourBannerTick]);

  const scheduleFormBackdrop = useBackdropDismiss(() => {
    setIsFormOpen(false);
    setEditingSchedule(null);
    pendingPlotRef.current = null;
  }, isFormOpen);
  const manpowerBackdrop = useBackdropDismiss(
    () => setIsManpowerMgmtOpen(false),
    isManpowerMgmtOpen
  );
  const sqlEditorBackdrop = useBackdropDismiss(
    () => setIsSqlEditorOpen(false),
    isSqlEditorOpen
  );
  const aiMobileBackdrop = useBackdropDismiss(
    () => setIsAiChatOpen(false),
    isAiChatOpen
  );
  const mobileMoreBackdrop = useBackdropDismiss(
    () => setMobileMoreOpen(false),
    mobileMoreOpen
  );

  // Global Keyboard Shortcut: Ctrl+J / Cmd+J toggle AI Chat, Escape closes topmost modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setIsAiChatOpen(prev => !prev);
        return;
      }
      if (e.key === 'Escape') {
        if (isAiChatOpen) { setIsAiChatOpen(false); return; }
        if (isGuideOpen) { setIsGuideOpen(false); return; }
        if (isSqlEditorOpen) { setIsSqlEditorOpen(false); return; }
        if (isManpowerMgmtOpen) { setIsManpowerMgmtOpen(false); return; }
        if (isFormOpen) { setIsFormOpen(false); setEditingSchedule(null); return; }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAiChatOpen, isGuideOpen, isSqlEditorOpen, isManpowerMgmtOpen, isFormOpen]);

  useEffect(() => {
    const hasSeen = localStorage.getItem('aksara_welcome_seen');
    if (!hasSeen && activeUser) {
      setShowWelcomeBanner(true);
    }
  }, [activeUser]);

  // UX Otomatis (1x per sesi login, Strict WIB): Arahkan ke tab 'Absensi' jika belum absen masuk/pulang pada hari kerja & tidak sedang Cuti/Sakit/Izin
  useEffect(() => {
    if (!activeUser) {
      didAutoRouteAttendanceRef.current = false;
      return;
    }
    if (didAutoRouteAttendanceRef.current) return;
    didAutoRouteAttendanceRef.current = true;

    // Hormati deep-link tab eksplisit (?tab=scanner / ?tab=meeting)
    if (typeof window !== 'undefined') {
      const explicitTab = new URLSearchParams(window.location.search).get('tab');
      if (explicitTab === 'scanner' || explicitTab === 'meeting') return;
    }

    try {
      const wibDay = getWibDayOfWeek(new Date());
      // Minggu = libur operasional, tetap di Kalender
      if (wibDay === 0) return;

      const todayStr = toWibDate(new Date());
      const username = activeUser.toLowerCase().trim();
      const fullNameNorm = (currentUser?.full_name || '').toLowerCase().trim();

      // Cek apakah ada direct flag attended hari ini
      const hasDirectFlag = localStorage.getItem(`aksara_attended_${todayStr}_${username}`) === 'true';

      // Cek apakah sedang Sakit/Cuti/Izin di cache/state
      let absenceSource: ManpowerAbsence[] = absences;
      if (absenceSource.length === 0) {
        try {
          absenceSource = JSON.parse(localStorage.getItem('local_manpower_absences') || '[]');
        } catch { absenceSource = []; }
      }
      if (manpowerList.length > 0 && absenceSource.length > 0) {
        const me = manpowerList.find(m => {
          const mName = (m.name || '').toLowerCase().trim();
          const mCall = (m.nama_panggilan || '').toLowerCase().trim();
          const mFull = (m.nama_lengkap || '').toLowerCase().trim();
          return mName === username || (mCall && mCall === username) || (fullNameNorm && (mName === fullNameNorm || mFull === fullNameNorm));
        });
        if (me && absenceSource.some(a => a.manpower_id === me.id && a.date === todayStr)) {
          return;
        }
      }

      const localAttendance = JSON.parse(localStorage.getItem('local_attendance_logs') || '[]');
      const userToday = Array.isArray(localAttendance)
        ? localAttendance.filter((r: any) => {
            const d = r.timestamp ? safeIsoDate(r.timestamp) : (r.date || '');
            return d === todayStr && isAttendanceRecordOwnedByUser(r);
          })
        : [];

      const hasMasuk = hasDirectFlag || userToday.some((r: any) => r.type === 'Masuk');
      const hasPulang = userToday.some((r: any) => r.type === 'Pulang');

      // Jika hari kerja & belum absen masuk, langsung buka tab absensi
      if (!hasMasuk) {
        setActiveTab('attendance');
      } else {
        // Jika sudah masuk tapi sudah jam pulang (Senin-Jumat >= 17:00 WIB, Sabtu >= 14:00 WIB) dan belum absen pulang
        const { hour: wibHour } = getWibTimeParts(new Date());
        const targetPulangHour = wibDay === 6 ? 14 : 17;
        if (wibHour >= targetPulangHour && !hasPulang) {
          setActiveTab('attendance');
        }
      }
    } catch (e) {
      console.warn('[Attendance UX Auto-Tab]', e);
    }
  }, [activeUser]);

  const lastSyncAtRef = useRef<number>(0);

  // Fetch all initial data directly from Supabase
  const loadAllData = async (opts?: { silent?: boolean } | unknown) => {
    const silent = Boolean(
      opts && typeof opts === 'object' && 'silent' in opts && (opts as { silent?: boolean }).silent
    );
    if (!silent) {
      setIsRefreshing(true);
      setDbError(null);
    }
    try {
      if (!isSupabaseConfigured || !supabase) {
        throw new Error('Supabase client is not configured. Please supply valid VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment variables.');
      }

      lastSyncAtRef.current = Date.now();
      setSupabaseConnected(true);
      setGeminiConnected(true);

      // Call Supabase queries in parallel for ultra fast load times
      const [manpowerRes, unitsRes, schedulesRes, clientsRes, absencesRes, quickLinksRes] = await Promise.all([
        supabase.from('manpower').select('*'),
        supabase.from('units').select('*'),
        supabase.from('schedules').select('*'),
        (async () => {
          try { return await supabase.from('clients').select('*'); }
          catch (e) { return { data: [], error: e } as any; }
        })(),
        (async () => {
          try { return await supabase.from('manpower_absences').select('*'); }
          catch (e) { return { data: [], error: e } as any; }
        })(),
        (async () => {
          try {
            const ordered = await supabase.from('quick_links').select('*').order('created_at', { ascending: false }).limit(2000);
            if (ordered.error && (ordered.error.code === '42703' || ordered.error.code === 'PGRST204' || /created_at/i.test(ordered.error.message || ''))) {
              return await supabase.from('quick_links').select('*').limit(2000);
            }
            return ordered;
          } catch (e) {
            return { data: [], error: e } as any;
          }
        })()
      ]);

      if (manpowerRes.error) {
        throw new Error(`Error fetching manpower from Supabase: ${manpowerRes.error.message || JSON.stringify(manpowerRes.error)}`);
      }
      if (unitsRes.error) {
        throw new Error(`Error fetching units from Supabase: ${unitsRes.error.message || JSON.stringify(unitsRes.error)}`);
      }
      if (schedulesRes.error) {
        throw new Error(`Error fetching schedules from Supabase: ${schedulesRes.error.message || JSON.stringify(schedulesRes.error)}`);
      }

      let manpowerData = manpowerRes.data as Manpower[] || [];
      if (manpowerData.length === 0) {
        console.log('[App] manpower table is empty. Auto-seeding initial manpower...');
        const initialManpower: Manpower[] = [
          { id: 'm1', name: 'Angga', role: 'Leader & Ahli Utama', status: 'internal', skp: ['PTP', 'PAA', 'Elevator', 'Eskalator'] },
          { id: 'm2', name: 'Imam', role: 'Ahli Spesialis', status: 'internal', skp: ['PUBT', 'Instalasi Listrik'] },
          { id: 'm3', name: 'Fakhziar', role: 'Ahli Spesialis', status: 'internal', skp: ['PUBT'] },
          { id: 'm4', name: 'Fauzan', role: 'Ahli Spesialis', status: 'internal', skp: ['Instalasi Listrik', 'PAA'] },
          { id: 'm5', name: 'Katez', role: 'Ahli Eksternal', status: 'external', skp: ['Angkur TKPK'] },
          { id: 'm6', name: 'Riyan', role: 'Helper & Teknisi', status: 'external', skp: [] },
          { id: 'm7', name: 'Ajay', role: 'Support Staff', status: 'internal', skp: [] },
          { id: 'm8', name: 'Arya', role: 'Support Staff', status: 'internal', skp: [] },
          { id: 'm9', name: 'Zulfan', role: 'Support Staff', status: 'internal', skp: [] }
        ];
        const { data: seeded, error: err } = await supabase.from('manpower').insert(initialManpower).select();
        if (!err && seeded) {
          manpowerData = seeded as Manpower[];
        } else {
          manpowerData = initialManpower;
        }
      }

      let unitsData = unitsRes.data as Unit[] || [];
      if (unitsData.length === 0) {
        console.log('[App] units table is empty. Auto-seeding initial units...');
        const initialUnits = [
          { id: 'u1', unit_name: 'Pesawat Tenaga dan Produksi (PTP)', required_skp: 'PTP' },
          { id: 'u2', unit_name: 'Pesawat Angkat dan Angkut (PAA)', required_skp: 'PAA' },
          { id: 'u3', unit_name: 'Elevator & Eskalator', required_skp: 'Elevator' },
          { id: 'u4', unit_name: 'Pesawat Uap dan Bejana Tekan (PUBT)', required_skp: 'PUBT' },
          { id: 'u5', unit_name: 'Instalasi Penyalur Petir', required_skp: 'Instalasi Listrik' },
          { id: 'u6', unit_name: 'Angkur & TKPK', required_skp: 'Angkur TKPK' },
          { id: 'u7', unit_name: 'Instalasi Listrik', required_skp: 'Instalasi Listrik' },
          { id: 'u8', unit_name: 'Instalasi Proteksi Kebakaran', required_skp: '' }
        ];
        const { data: seeded, error: err } = await supabase.from('units').insert(initialUnits).select();
        if (!err && seeded) {
          unitsData = seeded as Unit[];
        } else {
          unitsData = initialUnits;
        }
      }

      const clientsData = clientsRes && !clientsRes.error ? (clientsRes.data || []) : [];

      let absencesData = absencesRes && !absencesRes.error ? (absencesRes.data || []) : [];
      if (!absencesRes || absencesRes.error) {
        const local = localStorage.getItem('local_manpower_absences');
        if (local) {
          try { absencesData = JSON.parse(local); } catch (e) {}
        }
      }

      const quickLinksFetchOk = Boolean(quickLinksRes && !quickLinksRes.error && Array.isArray(quickLinksRes.data));
      let quickLinksData: any[] = [];

      let cloudScheduleMetaMap: Record<string, ScheduleMetaFallback> = {};
      const cloudKendalaMap: Record<string, KendalaRecord> = {};
      const cloudWaitingListMap: Record<string, WaitingListItem> = {};
      if (quickLinksFetchOk) {
        quickLinksData = [...quickLinksRes.data];
        const localLinksStr = localStorage.getItem('local_quick_links');
        let localLinks: any[] = [];
        if (localLinksStr) {
          try {
            localLinks = JSON.parse(localLinksStr);
            if (Array.isArray(localLinks)) {
              const urls = new Set(quickLinksData.map((l: any) => l.url));
              const uniqueLocal = localLinks.filter((l: any) => !urls.has(l.url));
              quickLinksData = [...quickLinksData, ...uniqueLocal];
            }
          } catch (e) {}
        }

        // 1. Extract and sync system pins config if present (ordered newest first)
        const configRow = quickLinksData.find((l: any) => l.url === 'sys://quick-links/pins-config');
        if (configRow && configRow.created_by) {
          try {
            const parsedConfig = JSON.parse(configRow.created_by);
            if (parsedConfig && typeof parsedConfig === 'object') {
              localStorage.setItem('quick_links_pins_config', JSON.stringify(parsedConfig));
            }
          } catch (e) {}
        }

        // 1b. Extract schedule meta fallbacks (hide_lead_expert & inspection_report), choosing newest revision
        const metaUpdatedAtMap: Record<string, string> = {};
        quickLinksData.forEach((l: any) => {
          if (typeof l.url === 'string' && l.url.startsWith(SCHEDULE_META_URL_PREFIX) && l.created_by) {
            const sid = l.url.slice(SCHEDULE_META_URL_PREFIX.length);
            if (!sid) return;
            try {
              const parsed = JSON.parse(l.created_by);
              if (!parsed || typeof parsed !== 'object') return;
              const ts = String(
                parsed.inspection_report?.conditioned_at ||
                parsed.inspection_report?.reported_at ||
                l.created_at ||
                ''
              );
              const existing = cloudScheduleMetaMap[sid];
              if (!existing || (ts && ts > (metaUpdatedAtMap[sid] || ''))) {
                cloudScheduleMetaMap[sid] = { ...(existing || {}), ...parsed };
                if (ts) metaUpdatedAtMap[sid] = ts;
              }
            } catch (e) {}
          } else if (typeof l.url === 'string' && l.url.startsWith(KENDALA_META_URL_PREFIX) && l.created_by) {
            const kid = l.url.slice(KENDALA_META_URL_PREFIX.length);
            if (!kid) return;
            try {
              const parsed = JSON.parse(l.created_by) as KendalaRecord;
              if (!parsed || typeof parsed !== 'object') return;
              const ts = String(parsed.updated_at || l.created_at || '');
              const existing = cloudKendalaMap[kid];
              if (!existing || (ts && ts >= String(existing.updated_at || ''))) {
                cloudKendalaMap[kid] = { ...parsed, id: kid };
              }
            } catch (e) {}
          } else if (typeof l.url === 'string' && l.url.startsWith(WAITING_LIST_META_URL_PREFIX) && l.created_by) {
            const wid = l.url.slice(WAITING_LIST_META_URL_PREFIX.length);
            if (!wid) return;
            try {
              const parsed = JSON.parse(l.created_by) as WaitingListItem;
              if (!parsed || typeof parsed !== 'object') return;
              const ts = String(parsed.updated_at || l.created_at || '');
              const existing = cloudWaitingListMap[wid];
              if (!existing || (ts && ts >= String(existing.updated_at || ''))) {
                cloudWaitingListMap[wid] = { ...parsed, id: wid };
              }
            } catch (e) {}
          }
        });

        // 2. Filter out ALL sys:// internal rows (pins config, schedule meta, kendala records) from visible quick links
        quickLinksData = quickLinksData.filter(
          (l: any) => !(typeof l.url === 'string' && l.url.startsWith('sys://'))
        );

        // 3. Enrich metadata from created_by JSON and local storage
        let metaMap: Record<string, any> = {};
        try {
          metaMap = JSON.parse(localStorage.getItem('quick_links_metadata') || '{}');
        } catch (e) {}

        quickLinksData = quickLinksData.map((l: any) => {
          let div = l.division;
          let locked = l.is_locked;
          let pin = l.pin;
          let isCustomPin: boolean | undefined = undefined;
          let owners: string[] | undefined = undefined;
          let author = l.created_by || 'System';

          if (typeof l.created_by === 'string' && l.created_by.startsWith('{')) {
            try {
              const meta = JSON.parse(l.created_by);
              if (meta && typeof meta === 'object') {
                author = meta.u || meta.author || author;
                if (!div) div = meta.d || meta.division;
                if (locked === undefined) locked = meta.l !== undefined ? meta.l : meta.is_locked;
                if (Array.isArray(meta.ow)) {
                  owners = meta.ow.filter((id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()));
                } else if (Array.isArray(meta.owners)) {
                  owners = meta.owners.filter((id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()));
                }
                if (meta.cp !== undefined) {
                  isCustomPin = Boolean(meta.cp);
                  pin = isCustomPin ? (meta.p || meta.pin || l.pin || '') : '';
                } else if (meta.p !== undefined || meta.pin !== undefined) {
                  pin = meta.p ?? meta.pin ?? '';
                }
              }
            } catch (e) {}
          }

          const localMatch = localLinks.find((loc: any) => loc.id === l.id || loc.url === l.url);
          const meta = metaMap[l.url] || metaMap[l.id] || {};
          const resolvedCustomPinFlag = isCustomPin !== undefined ? isCustomPin : localMatch?.is_custom_pin;
          const resolvedPin = resolvedCustomPinFlag === false
            ? ''
            : (pin || localMatch?.pin || meta.pin || '');
          const resolvedOwners = owners !== undefined
            ? owners
            : (Array.isArray(localMatch?.owners) ? localMatch.owners : []);

          return {
            ...l,
            created_by: author,
            division: div || localMatch?.division || meta.division || 'Umum',
            owners: resolvedOwners,
            is_locked: locked !== undefined ? locked : (localMatch?.is_locked !== undefined ? localMatch.is_locked : (meta.is_locked !== undefined ? meta.is_locked : true)),
            pin: resolvedPin,
            is_custom_pin: resolvedCustomPinFlag
          };
        });

        // 4. Deduplicate links by id & normalized (title + url) so identical links never appear multiple times
        const seenIds = new Set<string>();
        const seenTitleUrl = new Set<string>();
        quickLinksData = quickLinksData.filter((l: any) => {
          if (l.id && seenIds.has(l.id)) return false;
          const normKey = `${(l.title || '').trim().toLowerCase()}|${(l.url || '').trim().replace(/\/+$/, '').toLowerCase()}`;
          if (seenTitleUrl.has(normKey)) return false;
          if (l.id) seenIds.add(l.id);
          seenTitleUrl.add(normKey);
          return true;
        });
      }

      // Gabungkan cache kendala lokal + cloud (revisi updated_at terbaru menang)
      const localKendalaMap = readLocalKendalaMap();
      const mergedKendalaMap: Record<string, KendalaRecord> = { ...localKendalaMap };
      for (const [kid, cloudRec] of Object.entries(cloudKendalaMap)) {
        const localRec = mergedKendalaMap[kid];
        if (!localRec || String(cloudRec.updated_at || '') >= String(localRec.updated_at || '')) {
          mergedKendalaMap[kid] = cloudRec;
        }
      }
      if (quickLinksFetchOk) {
        writeLocalKendalaMap(mergedKendalaMap);
      }

      // Gabungkan cache waiting list lokal + cloud (revisi updated_at terbaru menang)
      const localWaitingListMap = readLocalWaitingListMap();
      const mergedWaitingListMap: Record<string, WaitingListItem> = { ...localWaitingListMap };
      for (const [wid, cloudItem] of Object.entries(cloudWaitingListMap)) {
        const localItem = mergedWaitingListMap[wid];
        if (!localItem || String(cloudItem.updated_at || '') >= String(localItem.updated_at || '')) {
          mergedWaitingListMap[wid] = cloudItem;
        }
      }
      if (quickLinksFetchOk) {
        writeLocalWaitingListMap(mergedWaitingListMap);
      }

      const localMetaMap = readLocalScheduleMetaMap();
      const enrichedSchedules = ((schedulesRes.data as Schedule[]) || []).map(s => {
        const fallbackMeta = cloudScheduleMetaMap[s.id] || localMetaMap[s.id];
        if (!fallbackMeta) return s;
        return {
          ...s,
          hide_lead_expert: s.hide_lead_expert ?? fallbackMeta.hide_lead_expert ?? false,
          inspection_report: s.inspection_report ?? fallbackMeta.inspection_report
        };
      });

      setManpowerList(manpowerData);
      setUnits(unitsData);
      setSchedules(enrichedSchedules);
      setClients(clientsData);
      setAbsences(absencesData as ManpowerAbsence[]);
      setStoredKendalaMap(mergedKendalaMap);
      setStoredWaitingListMap(mergedWaitingListMap);
      if (quickLinksFetchOk) {
        setQuickLinks(quickLinksData);
        try {
          localStorage.setItem('cached_quick_links', JSON.stringify(quickLinksData));
        } catch (e) {}
      } else {
        console.warn('[Supabase Warning] quick_links fetch failed, preserving cached links:', quickLinksRes?.error);
        setQuickLinks(prev => {
          if (prev && prev.length > 0) return prev;
          try {
            const cached = localStorage.getItem('cached_quick_links');
            if (cached) {
              const parsed = JSON.parse(cached);
              if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            }
          } catch (e) {}
          return quickLinksData;
        });
      }
    } catch (err: any) {
      const exceptionMsg = err?.message || String(err);
      if (silent) {
        console.warn('[Auto-Sync Background Warning]', exceptionMsg);
        return;
      }
      console.warn('[Supabase Warning] Direct data fetching failed, loading local values:', exceptionMsg);
      setDbError(exceptionMsg);
      // Load local fallbacks so the app remains fully interactive!
      setManpowerList(INITIAL_MANPOWER);
      setUnits(INITIAL_UNITS);
      setSchedules(getLocalSchedules());
      setClients(INITIAL_CLIENTS);
      setStoredKendalaMap(readLocalKendalaMap());
      setStoredWaitingListMap(readLocalWaitingListMap());
      // Keep existing quickLinks or recover from persistent cache (NEVER wipe out with [])
      setQuickLinks(prev => {
        if (prev && prev.length > 0) return prev;
        try {
          const cached = localStorage.getItem('cached_quick_links');
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
          }
        } catch (e) {}
        return [];
      });
      const localAbs = localStorage.getItem('local_manpower_absences');
      if (localAbs) {
        try {
          setAbsences(JSON.parse(localAbs));
        } catch (e) {}
      }
    } finally {
      if (!silent) {
        setIsRefreshing(false);
      }
    }
  };

  const loadAllDataRef = useRef(loadAllData);
  loadAllDataRef.current = loadAllData;

  // Hanya fetch data setelah user terautentikasi; bersihkan state & modal saat logout
  useEffect(() => {
    if (!activeUser) {
      setIsFormOpen(false);
      setIsManpowerMgmtOpen(false);
      setIsSqlEditorOpen(false);
      setIsGuideOpen(false);
      setIsAiChatOpen(false);
      setEditingSchedule(null);
      setActiveTab('calendar');
      setManpowerList([]);
      setUnits([]);
      setSchedules([]);
      setClients([]);
      setAbsences([]);
      setStoredKendalaMap({});
      setStoredWaitingListMap({});
      setIsWaitingFormOpen(false);
      setEditingWaitingItem(null);
      setPlottingWaitingItem(null);
      setActiveTour({ open: false, initialChapter: 'waiting' });
      pendingPlotRef.current = null;
      setQuickLinks([]);
      return;
    }
    loadAllData();

    if (!isSupabaseConfigured || !supabase) return;

    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    const queueSilentSync = () => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        loadAllDataRef.current({ silent: true });
      }, 450);
    };

    const channel = supabase
      .channel('riksasync-shared-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'schedules' }, queueSilentSync)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quick_links' }, queueSilentSync)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'manpower_absences' }, queueSilentSync)
      .subscribe();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastSyncAtRef.current > 15000) {
        loadAllDataRef.current({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      if (syncTimer) clearTimeout(syncTimer);
      supabase.removeChannel(channel);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [activeUser]);

  // Sinkronkan fallback metadata (hide_lead_expert / inspection_report) ke quick_links & localStorage jika kolom schedules belum dimigrasi
  const syncScheduleMetaFallback = async (scheduleId: string, patchMeta: ScheduleMetaFallback) => {
    if (!scheduleId) return;

    if (!isSupabaseConfigured || !supabase || scheduleId.startsWith('local-')) {
      const existingLocal = readLocalScheduleMetaMap()[scheduleId] || {};
      writeLocalScheduleMeta(scheduleId, { ...existingLocal, ...patchMeta });
      return;
    }

    const metaUrl = `${SCHEDULE_META_URL_PREFIX}${scheduleId}`;
    const { data: existingRows, error: fetchErr } = await supabase
      .from('quick_links')
      .select('id, created_by')
      .eq('url', metaUrl);

    if (fetchErr) {
      throw new Error(`Gagal membaca sinkronisasi cloud (quick_links): ${fetchErr.message}`);
    }

    let prevCloud: ScheduleMetaFallback = {};
    let bestTs = '';
    if (existingRows && existingRows.length > 0) {
      for (const row of existingRows) {
        if (!row.created_by) continue;
        try {
          const parsed = JSON.parse(row.created_by);
          if (!parsed || typeof parsed !== 'object') continue;
          const rowTs = String(
            parsed.inspection_report?.conditioned_at ||
              parsed.inspection_report?.reported_at ||
              ''
          );
          if (!bestTs || rowTs >= bestTs) {
            prevCloud = { ...prevCloud, ...parsed };
            if (rowTs) bestTs = rowTs;
          }
        } catch {}
      }
    }

    const finalMerged: ScheduleMetaFallback = { ...prevCloud, ...patchMeta };

    const serialized = JSON.stringify(finalMerged);
    // Gunakan 4 kolom inti quick_links agar kompatibel di tabel yang belum punya division/is_locked/pin
    const minimalPayload = {
      title: `SYS_META_${scheduleId}`,
      url: metaUrl,
      emoji: '⚙️',
      created_by: serialized
    };

    if (existingRows && existingRows.length > 0) {
      const { data: updatedRows, error: updateErr } = await supabase
        .from('quick_links')
        .update({ created_by: serialized })
        .eq('id', existingRows[0].id)
        .select('id');

      if (updateErr || !updatedRows || updatedRows.length === 0) {
        await supabase.from('quick_links').delete().eq('url', metaUrl);
        const { error: reinsertErr } = await supabase
          .from('quick_links')
          .insert([minimalPayload])
          .select('id');
        if (reinsertErr) {
          throw new Error(`Gagal menyimpan laporan ke cloud (quick_links fallback): ${reinsertErr.message}`);
        }
      }
    } else {
      const { error: insertErr } = await supabase
        .from('quick_links')
        .insert([minimalPayload])
        .select('id');
      if (insertErr) {
        throw new Error(`Gagal menyimpan laporan ke cloud (quick_links fallback): ${insertErr.message}`);
      }
    }

    writeLocalScheduleMeta(scheduleId, finalMerged);
  };

  // Sinkronkan entri Database Kendala & Revisi ke cloud lewat 4 kolom inti quick_links (tanpa migrasi SQL baru)
  const syncKendalaRecordCloud = async (record: KendalaRecord) => {
    if (!record?.id) return;
    writeLocalKendalaRecord(record);
    setStoredKendalaMap(prev => ({ ...prev, [record.id]: record }));

    if (!isSupabaseConfigured || !supabase || record.id.startsWith('local-')) {
      return;
    }

    const url = `${KENDALA_META_URL_PREFIX}${record.id}`;
    const serialized = JSON.stringify(record);
    const minimalPayload = {
      title: `SYS_KENDALA_${record.id}`,
      url,
      emoji: '⚠️',
      created_by: serialized,
    };

    const { data: existingRows, error: fetchErr } = await supabase
      .from('quick_links')
      .select('id')
      .eq('url', url);

    if (fetchErr) {
      throw new Error(`Gagal sinkronisasi kendala ke cloud: ${fetchErr.message}`);
    }

    if (existingRows && existingRows.length > 0) {
      const { data: updatedRows, error: updateErr } = await supabase
        .from('quick_links')
        .update({ created_by: serialized })
        .eq('id', existingRows[0].id)
        .select('id');

      if (updateErr || !updatedRows || updatedRows.length === 0) {
        await supabase.from('quick_links').delete().eq('url', url);
        const { error: reinsertErr } = await supabase
          .from('quick_links')
          .insert([minimalPayload])
          .select('id');
        if (reinsertErr) {
          throw new Error(`Gagal memperbarui kendala di cloud: ${reinsertErr.message}`);
        }
      }
    } else {
      const { error: insertErr } = await supabase
        .from('quick_links')
        .insert([minimalPayload])
        .select('id');
      if (insertErr) {
        throw new Error(`Gagal menyimpan kendala baru ke cloud: ${insertErr.message}`);
      }
    }
  };

  const handleUpsertKendala = async (record: KendalaRecord) => {
    await syncKendalaRecordCloud(record);

    // Sinkron balik ke laporan hasil jadwal bila kendala tertaut ke jadwal
    if (record.schedule_id && !record.deleted) {
      const targetSched = schedules.find(s => s.id === record.schedule_id);
      if (targetSched) {
        const prevReport = targetSched.inspection_report;
        if (prevReport) {
          const nextAjayStatus =
            record.status === 'Selesai'
              ? 'Selesai'
              : record.status === 'Proses' && prevReport.ajay_status === 'Menunggu Dicek'
                ? 'Sedang Dikondisikan'
                : prevReport.ajay_status;
          const patchedReport: InspectionReport = {
            ...prevReport,
            kendala_status: record.status,
            kendala_followup_type: record.followup_type,
            ajay_status: nextAjayStatus,
            ajay_notes: record.progress_note || prevReport.ajay_notes,
            conditioned_by: activeUser || prevReport.conditioned_by,
            conditioned_at: record.updated_at || new Date().toISOString(),
          };
          await handleSaveInspectionReport(targetSched.id, patchedReport, false, undefined, {
            skipKendalaSync: true,
          });
        }
      }
    }
  };

  const handleDeleteKendala = async (record: KendalaRecord) => {
    const tombstone: KendalaRecord = {
      ...record,
      deleted: true,
      updated_at: new Date().toISOString(),
      updated_by: activeUser || record.updated_by,
    };
    await syncKendalaRecordCloud(tombstone);
  };

  const handleScheduleKendalaFollowup = (record: KendalaRecord) => {
    const targetDate = addDaysIso(toWibDate(new Date()), 1);
    const draft = buildFollowupScheduleDraft(record, units, clients, schedules, targetDate);
    setSelectedDate(targetDate);
    setEditingSchedule(draft);
    setIsFormOpen(true);
  };

  // Sinkronkan item Waiting List ke cloud lewat 4 kolom inti quick_links (zero SQL breaking change!)
  const syncWaitingListItemCloud = async (item: WaitingListItem) => {
    if (!item?.id) return;
    writeLocalWaitingListItem(item);
    setStoredWaitingListMap(prev => ({ ...prev, [item.id]: item }));

    if (!isSupabaseConfigured || !supabase || item.id.startsWith('local-')) {
      return;
    }

    const url = `${WAITING_LIST_META_URL_PREFIX}${item.id}`;
    const serialized = JSON.stringify(item);
    const minimalPayload = {
      title: `SYS_WL_${item.id}`,
      url,
      emoji: '📥',
      created_by: serialized,
    };

    const { data: existingRows, error: fetchErr } = await supabase
      .from('quick_links')
      .select('id')
      .eq('url', url);

    if (fetchErr) {
      throw new Error(`Gagal sinkronisasi Waiting List ke cloud: ${fetchErr.message}`);
    }

    if (existingRows && existingRows.length > 0) {
      const { data: updatedRows, error: updateErr } = await supabase
        .from('quick_links')
        .update({ created_by: serialized })
        .eq('id', existingRows[0].id)
        .select('id');

      if (updateErr || !updatedRows || updatedRows.length === 0) {
        await supabase.from('quick_links').delete().eq('url', url);
        const { error: reinsertErr } = await supabase
          .from('quick_links')
          .insert([minimalPayload])
          .select('id');
        if (reinsertErr) {
          throw new Error(`Gagal memperbarui Waiting List di cloud: ${reinsertErr.message}`);
        }
      }
    } else {
      const { error: insertErr } = await supabase
        .from('quick_links')
        .insert([minimalPayload])
        .select('id');
      if (insertErr) {
        throw new Error(`Gagal menyimpan Waiting List baru ke cloud: ${insertErr.message}`);
      }
    }
  };

  const handleUpsertWaitingList = async (item: WaitingListItem) => {
    await syncWaitingListItemCloud(item);
  };

  const handleDeleteWaitingList = async (item: WaitingListItem) => {
    if (!confirm(`Hapus antrean Waiting List "${item.client_name}"?`)) return;
    const tombstone: WaitingListItem = {
      ...item,
      deleted: true,
      updated_at: new Date().toISOString(),
      updated_by: activeUser || item.updated_by,
    };
    await syncWaitingListItemCloud(tombstone).catch(err => {
      console.warn('[WaitingList Delete Sync Warning]', err);
    });
  };

  const handleConfirmPlotWaitingItem = (payload: {
    item: WaitingListItem;
    selectedUnitItemIds: string[];
    targetStatus: 'Draft' | 'Scheduled';
    startDate: string;
  }) => {
    pendingPlotRef.current = {
      waitingItemId: payload.item.id,
      unitItemIds: payload.selectedUnitItemIds,
    };
    const draft = buildScheduleDraftFromWaitingItem(
      payload.item,
      payload.selectedUnitItemIds,
      payload.targetStatus,
      payload.startDate,
      units
    );
    setPlottingWaitingItem(null);
    setSelectedDate(payload.startDate);
    setEditingSchedule(draft);
    setIsFormOpen(true);
  };

  const handleLinkWaitingToSchedule = async (item: WaitingListItem, schedule: Schedule) => {
    const unitIdsToLink = (item.unit_items || [])
      .filter(u => !u.scheduled_schedule_id)
      .map(u => u.id);
    const updated = markWaitingItemsScheduled(
      item,
      unitIdsToLink,
      schedule.id,
      schedule.start_date,
      activeUser || undefined
    );
    await syncWaitingListItemCloud(updated).catch(err => {
      console.warn('[WaitingList Link Warning]', err);
    });
  };

  // Handle saving a schedule directly on Supabase
  const handleSaveSchedule = async (scheduleData: Omit<Schedule, 'id'> & { id?: string }) => {
    try {
      setIsRefreshing(true);
      setActionError(null);
      if (!isSupabaseConfigured || !supabase) {
        throw new Error('Supabase client is not configured. Cannot save schedule.');
      }

      // Check if client is new (or has empty/placeholder PIC) and automatically insert/enrich in clients table
      if (scheduleData.client_name) {
        const trimmedClient = scheduleData.client_name.trim();
        const existingClient = clients.find(
          c => c.client_name.toLowerCase() === trimmedClient.toLowerCase()
        );
        if (!existingClient && trimmedClient !== '') {
          try {
            const { error: insertClientErr } = await supabase.from('clients').insert([
              {
                client_name: trimmedClient,
                pic_name: scheduleData.pic_name || 'Staff PIC',
                pic_phone: scheduleData.pic_phone || '-',
                client_address: scheduleData.client_address || undefined
              }
            ]);
            if (insertClientErr) {
              // Fallback if clients table doesn't have client_address column yet
              const { error: fbClientErr } = await supabase.from('clients').insert([
                {
                  client_name: trimmedClient,
                  pic_name: scheduleData.pic_name || 'Staff PIC',
                  pic_phone: scheduleData.pic_phone || '-'
                }
              ]);
              if (fbClientErr) {
                console.warn('Auto insert new client failed:', fbClientErr.message);
              }
            }
          } catch (clientErr) {
            console.warn('Auto insert new client failed (table clients might be missing or trigger error):', clientErr);
          }
        } else if (existingClient && trimmedClient !== '') {
          // Refresh placeholder PIC/phone on existing client record if newer info was entered
          const needsUpdate =
            (!existingClient.pic_name || existingClient.pic_name === '-' || existingClient.pic_name === 'Staff PIC') && scheduleData.pic_name
            || (!existingClient.pic_phone || existingClient.pic_phone === '-') && scheduleData.pic_phone;
          if (needsUpdate) {
            supabase
              .from('clients')
              .update({
                pic_name: scheduleData.pic_name || existingClient.pic_name,
                pic_phone: scheduleData.pic_phone || existingClient.pic_phone
              })
              .eq('id', existingClient.id)
              .then(() => {}, () => {});
          }
        }
      }

      if (editingSchedule && editingSchedule.id && !editingSchedule.id.startsWith('local-')) {
        // Edit flow
        const updatedData: any = {
          ...scheduleData,
          updated_by: activeUser || undefined
        };

        let { error } = await supabase.from('schedules').update(updatedData).eq('id', editingSchedule.id);
        let usedMetaFallback = false;
        if (error && isMissingScheduleColumnError(error.message, (error as any).code)) {
          usedMetaFallback = true;
          const { hide_lead_expert: _h, inspection_report: _r, ...safePayload } = updatedData;
          const retryRes = await supabase.from('schedules').update(safePayload).eq('id', editingSchedule.id);
          error = retryRes.error;
        }
        if (error) {
          throw new Error(`Gagal memperbarui jadwal di Supabase: ${error.message}`);
        }
        if (usedMetaFallback || scheduleData.hide_lead_expert) {
          await syncScheduleMetaFallback(editingSchedule.id, {
            hide_lead_expert: Boolean(scheduleData.hide_lead_expert)
          });
        }

        await loadAllData();
        setSummaryTrigger(p => p + 1); // trigger AI Summary recalculation
        setIsFormOpen(false);
        const savedId = editingSchedule.id;
        setEditingSchedule(null);

        // Format narasi kaya dan detail sesuai jenis agenda
        const notifMeta = formatScheduleNotification(
          { ...scheduleData, id: savedId },
          'UPDATE',
          manpowerList,
          units
        );

        // Broadcast Web Push to all devices
        sendPushNotification({
          table: 'schedules',
          type: 'UPDATE',
          title: notifMeta.title,
          body: notifMeta.body,
          tag: notifMeta.tag,
          record: {
            ...scheduleData,
            title: notifMeta.title,
            body: notifMeta.body,
            id: savedId
          }
        }).catch(() => {});

        return savedId;
      } else {
        // Add flow (or edit local flow)
        const newData = {
          ...scheduleData,
          created_by: activeUser || undefined
        };

        const insertPayload: any = { ...newData };
        delete insertPayload.id; // Auto-generate primary key on Supabase side

        let { data, error } = await supabase.from('schedules').insert([insertPayload]).select('id');
        let usedMetaFallback = false;
        if (error && isMissingScheduleColumnError(error.message, (error as any).code)) {
          usedMetaFallback = true;
          const { hide_lead_expert: _h, inspection_report: _r, ...safeInsert } = insertPayload;
          const retryRes = await supabase.from('schedules').insert([safeInsert]).select('id');
          data = retryRes.data;
          error = retryRes.error;
        }
        if (error) {
          throw new Error(`Gagal menyimpan jadwal baru di Supabase: ${error.message}`);
        }

        const newId = data?.[0]?.id;
        if (newId && (usedMetaFallback || scheduleData.hide_lead_expert || scheduleData.inspection_report)) {
          await syncScheduleMetaFallback(newId, {
            hide_lead_expert: Boolean(scheduleData.hide_lead_expert),
            ...(scheduleData.inspection_report ? { inspection_report: scheduleData.inspection_report } : {})
          });
        }

        // Tautkan otomatis unit yang baru di-plot dari Waiting List ke jadwal yang baru tersimpan
        if (newId && pendingPlotRef.current) {
          const pending = pendingPlotRef.current;
          pendingPlotRef.current = null;
          const wlItem = storedWaitingListMap[pending.waitingItemId];
          if (wlItem) {
            const updatedWl = markWaitingItemsScheduled(
              wlItem,
              pending.unitItemIds,
              newId,
              scheduleData.start_date,
              activeUser || undefined
            );
            await syncWaitingListItemCloud(updatedWl).catch(wlErr => {
              console.warn('[WaitingList Auto-Link Warning]', wlErr);
            });
          }
        }

        await loadAllData();
        setSummaryTrigger(p => p + 1); // trigger AI Summary recalculation
        setIsFormOpen(false);

        // Format narasi kaya dan detail sesuai jenis agenda
        const notifMeta = formatScheduleNotification(
          { ...scheduleData, id: newId },
          'INSERT',
          manpowerList,
          units
        );

        // Broadcast Web Push to all devices
        sendPushNotification({
          table: 'schedules',
          type: 'INSERT',
          title: notifMeta.title,
          body: notifMeta.body,
          tag: notifMeta.tag,
          record: {
            ...scheduleData,
            title: notifMeta.title,
            body: notifMeta.body,
            id: newId
          }
        }).catch(() => {});

        return newId;
      }
    } catch (err: any) {
      const exceptionMsg = err?.message || String(err);
      console.warn('[Supabase Warning] Direct saving failed, falling back to LocalStorage:', exceptionMsg);
      
      // Local fallback saving
      try {
        const localSchedules = getLocalSchedules();
        if (editingSchedule && editingSchedule.id) {
          const updated = localSchedules.map(s => 
            s.id === editingSchedule.id ? { ...s, ...scheduleData, updated_by: activeUser || undefined } : s
          );
          saveLocalSchedules(updated);
          setSchedules(updated);
        } else {
          const newLocalSchedule: Schedule = {
            ...scheduleData,
            id: 'local-' + Date.now(),
            created_by: activeUser || undefined
          };
          const updated = [newLocalSchedule, ...localSchedules];
          saveLocalSchedules(updated);
          setSchedules(updated);

          if (pendingPlotRef.current) {
            const pending = pendingPlotRef.current;
            pendingPlotRef.current = null;
            const wlItem = storedWaitingListMap[pending.waitingItemId];
            if (wlItem) {
              const updatedWl = markWaitingItemsScheduled(
                wlItem,
                pending.unitItemIds,
                newLocalSchedule.id,
                newLocalSchedule.start_date,
                activeUser || undefined
              );
              writeLocalWaitingListItem(updatedWl);
              setStoredWaitingListMap(prev => ({ ...prev, [updatedWl.id]: updatedWl }));
            }
          }
        }
        setActionError(`Penyimpanan ke Supabase gagal (${exceptionMsg}). Namun jangan khawatir, jadwal Anda TELAH BERHASIL DISIMPAN SECARA LOKAL di browser Anda sehingga data Anda aman! Untuk memperbaiki sinkronisasi Supabase secara permanen, silakan salin dan jalankan script migrasi SQL melalui tombol "Perbaiki Struktur Supabase" di bawah.`);
        setIsFormOpen(false);
        setEditingSchedule(null);
        setSummaryTrigger(p => p + 1);
      } catch (localErr) {
        setActionError(`Gagal menyimpan jadwal: ${exceptionMsg}`);
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  // Delete schedule directly from Supabase
  const handleDeleteSchedule = async (id: string) => {
    if (!confirm('Apakah Anda yakin ingin menghapus agenda plotting ini?')) return;
    try {
      setIsRefreshing(true);
      setActionError(null);
      
      if (id.startsWith('local-')) {
        throw new Error('Local schedule. Deleting locally.');
      }

      if (!isSupabaseConfigured || !supabase) {
        throw new Error('Supabase client is not configured. Cannot delete schedule.');
      }

      const { error } = await supabase.from('schedules').delete().eq('id', id);
      if (error) {
        throw new Error(`Gagal menghapus jadwal di Supabase: ${error.message}`);
      }

      await loadAllData();
      setSummaryTrigger(p => p + 1); // trigger AI Summary update
    } catch (err: any) {
      const exceptionMsg = err?.message || String(err);
      console.warn('[Supabase Warning] Direct deletion failed, deleting from LocalStorage:', exceptionMsg);
      try {
        const localSchedules = getLocalSchedules();
        const updated = localSchedules.filter(s => s.id !== id);
        saveLocalSchedules(updated);
        setSchedules(updated);
        setActionError(`Penghapusan dari Supabase gagal (${exceptionMsg}). Namun, jadwal telah berhasil dihapus dari browser lokal Anda.`);
        setSummaryTrigger(p => p + 1);
      } catch (localErr) {
        setActionError(`Gagal menghapus jadwal: ${exceptionMsg}`);
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleEditTrigger = (schedule: Schedule) => {
    setEditingSchedule(schedule);
    setIsFormOpen(true);
  };

  // Quick Status Update directly from Calendar without opening the full form
  const handleUpdateScheduleStatus = async (id: string, newStatus: Schedule['status']) => {
    const targetSchedule = schedules.find(s => s.id === id);
    try {
      setIsRefreshing(true);
      setActionError(null);

      // Optimistic update local state immediately for instant feedback
      setSchedules(prev => prev.map(s => s.id === id ? { ...s, status: newStatus, updated_by: activeUser || undefined } : s));

      if (!id.startsWith('local-') && isSupabaseConfigured && supabase) {
        const { error } = await supabase
          .from('schedules')
          .update({ status: newStatus, updated_by: activeUser || undefined })
          .eq('id', id);

        if (error) {
          throw new Error(error.message);
        }

        // Kirim notifikasi perubahan status ke perangkat tim
        if (targetSchedule) {
          const updatedSchedule = { ...targetSchedule, status: newStatus };
          const statusLabel = newStatus === 'Completed'
            ? '✅ Selesai'
            : newStatus === 'Cancelled'
              ? '❌ Dibatalkan'
              : newStatus === 'Scheduled'
                ? '📅 Dijadwalkan Kembali'
                : newStatus;
          const notifMeta = formatScheduleNotification(
            updatedSchedule,
            'UPDATE',
            manpowerList,
            units
          );
          sendPushNotification({
            table: 'schedules',
            type: 'UPDATE',
            title: `${statusLabel} • ${targetSchedule.client_name}`,
            body: notifMeta.body,
            tag: `status-${id}-${newStatus}`,
            priority: targetSchedule.priority,
            record: { ...updatedSchedule, id }
          }).catch(() => {});
        }
      } else {
        const localSchedules = getLocalSchedules();
        const updated = localSchedules.map(s => s.id === id ? { ...s, status: newStatus, updated_by: activeUser || undefined } : s);
        saveLocalSchedules(updated);
      }

      setSummaryTrigger(p => p + 1);
    } catch (err: any) {
      console.warn('Failed to update schedule status:', err);
      setActionError(`Gagal memperbarui status jadwal: ${err?.message || String(err)}`);
      // Reload from DB if failed
      loadAllData();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSaveInspectionReport = async (
    scheduleId: string,
    report: InspectionReport,
    markCompleted: boolean,
    newEndDate?: string,
    opts?: { skipKendalaSync?: boolean }
  ) => {
    setActionError(null);
    const existingSchedule = schedules.find(s => s.id === scheduleId);
    const updatedScheduleForSync: Schedule | null = existingSchedule
      ? {
          ...existingSchedule,
          inspection_report: report,
          status: markCompleted ? 'Completed' : existingSchedule.status,
          end_date: newEndDate || existingSchedule.end_date,
          updated_by: activeUser || existingSchedule.updated_by,
        }
      : null;

    if (scheduleId.startsWith('local-') || !isSupabaseConfigured || !supabase) {
      writeLocalScheduleMeta(scheduleId, { inspection_report: report });
      const localSchedules = getLocalSchedules();
      const updated = localSchedules.map(s =>
        s.id === scheduleId
          ? {
              ...s,
              inspection_report: report,
              status: markCompleted ? ('Completed' as const) : s.status,
              end_date: newEndDate || s.end_date,
              updated_by: activeUser || s.updated_by
            }
          : s
      );
      saveLocalSchedules(updated);
      setSchedules(prev =>
        prev.map(s =>
          s.id === scheduleId
            ? {
                ...s,
                inspection_report: report,
                status: markCompleted ? 'Completed' : s.status,
                end_date: newEndDate || s.end_date,
                updated_by: activeUser || s.updated_by
              }
            : s
        )
      );
      if (!opts?.skipKendalaSync && updatedScheduleForSync) {
        const derivedId = `sched-${scheduleId}`;
        const prevKendala = storedKendalaMap[derivedId];
        if (scheduleHasKendala(updatedScheduleForSync, units) || (prevKendala && !prevKendala.deleted)) {
          const syncedRec = buildKendalaFromSchedule(updatedScheduleForSync, units, manpowerList, prevKendala);
          syncKendalaRecordCloud(syncedRec).catch(() => {});
        }
      }
      setSummaryTrigger(p => p + 1);
      return;
    }

    const updatePayload: any = {
      inspection_report: report,
      updated_by: activeUser || undefined
    };
    if (markCompleted) {
      updatePayload.status = 'Completed';
    }
    if (newEndDate) {
      updatePayload.end_date = newEndDate;
    }

    let { error } = await supabase.from('schedules').update(updatePayload).eq('id', scheduleId);
    if (error && isMissingScheduleColumnError(error.message, (error as any).code)) {
      const fallbackPatch: any = { updated_by: activeUser || undefined };
      if (markCompleted) fallbackPatch.status = 'Completed';
      if (newEndDate) fallbackPatch.end_date = newEndDate;
      if (markCompleted || newEndDate) {
        const retryRes = await supabase
          .from('schedules')
          .update(fallbackPatch)
          .eq('id', scheduleId);
        error = retryRes.error;
      } else {
        error = null;
      }
      if (error) {
        throw new Error(`Gagal memperbarui jadwal di Supabase: ${error.message}`);
      }
      await syncScheduleMetaFallback(scheduleId, { inspection_report: report });
    } else if (error) {
      throw new Error(`Gagal menyimpan catatan hasil pemeriksaan: ${error.message}`);
    } else {
      // Tetap sinkronkan cache meta lokal setelah cloud sukses
      writeLocalScheduleMeta(scheduleId, { inspection_report: report });
    }

    setSchedules(prev =>
      prev.map(s =>
        s.id === scheduleId
          ? {
              ...s,
              inspection_report: report,
              status: markCompleted ? 'Completed' : s.status,
              end_date: newEndDate || s.end_date,
              updated_by: activeUser || s.updated_by
            }
          : s
      )
    );

    // Sinkronkan otomatis ke Database Kendala & Revisi bila ada kendala atau sudah pernah terdaftar
    if (!opts?.skipKendalaSync && updatedScheduleForSync) {
      const derivedId = `sched-${scheduleId}`;
      const prevKendala = storedKendalaMap[derivedId];
      if (scheduleHasKendala(updatedScheduleForSync, units) || (prevKendala && !prevKendala.deleted)) {
        const syncedRec = buildKendalaFromSchedule(updatedScheduleForSync, units, manpowerList, prevKendala);
        await syncKendalaRecordCloud(syncedRec).catch(syncErr => {
          console.warn('[Kendala Auto-Sync Warning]', syncErr);
        });
      }
    }

    setSummaryTrigger(p => p + 1);
  };

  const handleCreateContinuationSchedule = (
    sourceSchedule: Schedule,
    report: InspectionReport,
    remainingDescriptions: string[]
  ) => {
    const nextDate = addDaysIso(sourceSchedule.end_date || sourceSchedule.start_date, 1);
    setSelectedDate(nextDate);
    setEditingSchedule({
      id: '', // Buat baru (bukan timpa jadwal asal)
      client_name: sourceSchedule.client_name,
      client_address: sourceSchedule.client_address,
      pic_name: sourceSchedule.pic_name,
      pic_phone: sourceSchedule.pic_phone,
      start_date: nextDate,
      end_date: nextDate,
      start_time: sourceSchedule.start_time || '09:00',
      end_time: sourceSchedule.end_time,
      is_until_finished: sourceSchedule.is_until_finished,
      unit_ids: sourceSchedule.unit_ids || [],
      unit_descriptions: remainingDescriptions,
      lead_expert_id: sourceSchedule.lead_expert_id || undefined,
      hide_lead_expert: sourceSchedule.hide_lead_expert,
      support_ids: sourceSchedule.support_ids || [],
      priority: sourceSchedule.priority,
      status: 'Scheduled',
      agenda_type: sourceSchedule.agenda_type || 'Riksa Uji',
      manual_agenda: sourceSchedule.manual_agenda,
      location: sourceSchedule.location,
      inspection_report: {
        execution_status: 'Belum Dilaporkan',
        units_checklist: [],
        constraints: report.constraints ? `Lanjutan dari ${sourceSchedule.start_date}: ${report.constraints}` : '',
        ajay_status: 'Menunggu Dicek',
        ajay_notes: report.ajay_notes || '',
        parent_schedule_id: sourceSchedule.id
      }
    });
    setIsFormOpen(true);
  };

  const handleQuickAddSchedule = (dateStr: string) => {
    setEditingSchedule({
      id: '', // Blank ID denotes custom quick template
      client_name: '',
      pic_name: '',
      start_date: dateStr,
      end_date: dateStr,
      unit_ids: [],
      lead_expert_id: '',
      support_ids: [],
      priority: 'P2',
      status: 'Scheduled'
    });
    setIsFormOpen(true);
  };

  // Calculated widgets statistics - Actionable Monthly & Daily Operational Breakdown (Strict WIB)
  const stats = React.useMemo(() => {
    const todayStr = toWibDate(new Date());
    const currentMonthStr = todayStr.substring(0, 7); // YYYY-MM

    // 1. Today's schedules
    const todaySchedules = schedules.filter(s => 
      s.start_date <= todayStr && s.end_date >= todayStr && s.status !== 'Cancelled'
    );

    // 2. Current Month schedules
    const monthSchedules = schedules.filter(s => 
      (s.start_date.startsWith(currentMonthStr) || s.end_date.startsWith(currentMonthStr)) && s.status !== 'Cancelled'
    );
    const monthCompleted = monthSchedules.filter(s => s.status === 'Completed').length;
    const monthTotal = monthSchedules.length;
    const monthProgressPct = monthTotal > 0 ? Math.round((monthCompleted / monthTotal) * 100) : 0;

    // 3. Priority P1 active
    const p1Count = schedules.filter(s => s.status === 'Scheduled' && s.priority === 'P1').length;

    // 4. Manpower assigned today
    const activeManpowerSet = new Set<string>();
    todaySchedules.forEach(s => {
      if (s.lead_expert_id) activeManpowerSet.add(s.lead_expert_id);
      (s.support_ids || []).forEach(id => activeManpowerSet.add(id));
    });

    const uniqueClients = new Set(schedules.map(s => s.client_name)).size;

    return {
      todayCount: todaySchedules.length,
      todaySchedules,
      monthTotal,
      monthCompleted,
      monthProgressPct,
      p1Count,
      activeManpowerTodayCount: activeManpowerSet.size,
      uniqueClients
    };
  }, [schedules]);

  // Gabungan Database Kendala & Revisi (Seed 2026 + Cloud/Lokal + Auto-derive Hasil Riksa / Kegiatan)
  const kendalaRecords = useMemo(
    () => mergeKendalaRecords(storedKendalaMap, schedules, units, manpowerList),
    [storedKendalaMap, schedules, units, manpowerList]
  );

  const activeKendalaCount = useMemo(
    () => kendalaRecords.filter(k => k.status !== 'Selesai').length,
    [kendalaRecords]
  );

  // Daftar Waiting List aktif (diurutkan overdue → belum terjadwal → bulan target → prioritas)
  const waitingListItems = useMemo(
    () => mergeWaitingListItems(storedWaitingListMap, schedules),
    [storedWaitingListMap, schedules]
  );

  // Saran otomatis nama perusahaan/klien untuk modul Document Scanner & Arsip Kantor
  const scannerClientSuggestions = useMemo(() => {
    const names = new Set<string>();
    clients.forEach(c => {
      if (c?.client_name?.trim()) names.add(c.client_name.trim());
    });
    schedules.forEach(s => {
      if (s?.client_name?.trim()) names.add(s.client_name.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [clients, schedules]);

  // Check login and display loading/login screen
  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFB] flex flex-col items-center justify-center p-4">
        <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-slate-400 font-medium font-mono mt-3 animate-pulse">Menghubungkan sesi...</p>
      </div>
    );
  }

  if (!activeUser) {
    return <LoginScreen />;
  }

  if (dbErrorCombined) {
    return (
      <div className="min-h-screen bg-[#F8FAFB] flex flex-col items-center justify-center p-4 py-12">
        <div className="absolute top-0 left-0 w-full h-1.5 bg-rose-600" />
        <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-3xl shadow-2xl p-8 space-y-6 relative overflow-hidden">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center justify-center p-3 bg-rose-50 border border-rose-100 rounded-2xl text-rose-600 mb-2">
              <AlertTriangle className="h-6 w-6 text-rose-600 animate-bounce" />
            </div>
            <h1 className="text-2xl font-black text-slate-800 tracking-tight">Koneksi / Inisialisasi Database Gagal</h1>
            <p className="text-xs text-slate-500 font-medium">
              Sistem tidak dapat terhubung, memuat data, atau menemukan tabel di database Supabase Anda.
            </p>
          </div>

          <div className="p-5 bg-rose-50 border border-rose-200 rounded-2xl space-y-2 font-mono text-xs">
            <p className="font-bold text-rose-800">Detail Kesalahan:</p>
            <p className="text-rose-700 leading-relaxed break-all whitespace-pre-wrap">{dbErrorCombined}</p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Solusi: Jalankan Script SQL di Supabase SQL Editor
              </h2>
              <button
                onClick={handleCopySql}
                className="text-xs font-bold text-emerald-600 hover:text-emerald-700 flex items-center gap-1 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 transition-all active:scale-95 cursor-pointer"
              >
                {isCopied ? 'Tersalin!' : 'Salin SQL'}
              </button>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Silakan salin kode SQL di bawah ini dan jalankan pada menu <strong>SQL Editor</strong> di dashboard Supabase Anda untuk membuat dan mengisi tabel yang diperlukan secara instan:
            </p>
            <div className="relative">
              <pre className="p-4 bg-slate-900 text-slate-100 rounded-xl font-mono text-[10px] leading-relaxed max-h-48 overflow-y-auto whitespace-pre select-all border border-slate-800">
                {SQL_SEED_SCRIPT}
              </pre>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              onClick={() => {
                setDbError(null);
                loadAllData();
              }}
              className="flex-1 flex items-center justify-center gap-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs px-4 py-3 rounded-xl shadow-md transition-all active:scale-95 cursor-pointer"
            >
              <RefreshCcw className="h-4 w-4 animate-spin-reverse" />
              Coba Hubungkan Kembali
            </button>
            <button
              onClick={() => {
                setDbError(null);
              }}
              className="flex-1 flex items-center justify-center gap-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold text-xs px-4 py-3 rounded-xl border border-emerald-200 transition-all active:scale-95 cursor-pointer"
            >
              Lanjutkan Mode Offline / Lokal
            </button>
            <button
              onClick={() => {
                setDbError(null);
                logout();
              }}
              className="flex-none flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs px-5 py-3 rounded-xl border border-slate-200 transition-all active:scale-95 cursor-pointer"
            >
              Keluar Sesi
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Mode fokus layar penuh HANYA aktif saat Panggung Acara (Live) dibuka untuk proyektor/TV
  const isMeetingFocus = activeTab === 'meeting' && isMeetingLiveStage;

  return (
    <div className="min-h-screen bg-[#F8FAFB] text-slate-800 flex flex-col font-sans">
      {!isMeetingFocus && (
        <Navbar
          supabaseConnected={supabaseConnected}
          geminiConnected={geminiConnected}
          onRefreshAll={loadAllData}
          isRefreshing={isRefreshing}
          onOpenGuide={() => setIsGuideOpen(true)}
          onStartTour={() => handleStartTour(activeTab)}
          activeTourLabel={MODULE_TOUR_META[activeTab]?.shortLabel}
          onToggleAi={() => setIsAiChatOpen(prev => !prev)}
          manpowerList={manpowerList}
          units={units}
          canManageAdmin={canManageAdmin}
          onOpenManpowerMgmt={() => setIsManpowerMgmtOpen(true)}
        />
      )}

      {/* Main Container (tetap satu pohon DOM supaya Monthly Meeting timer & PiP tidak pernah unmount) */}
      <main
        className={
          isMeetingFocus
            ? 'flex-1 w-full'
            : 'flex-1 max-w-7xl w-full mx-auto px-3 py-3 sm:px-6 sm:py-5 space-y-4 pb-24 md:pb-6'
        }
      >

        {/* New user welcome and guide recommendation banner */}
        {showWelcomeBanner && (
          <div className="bg-emerald-600 text-white p-5 rounded-2xl shadow-md border border-emerald-500/20 relative overflow-hidden flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 animate-fadeIn">
            {/* Dynamic Glow */}
            <div className="absolute -top-20 -left-20 w-48 h-48 bg-emerald-400/20 rounded-full blur-2xl pointer-events-none" />
            
            <div className="space-y-1 relative z-10">
              <div className="flex items-center gap-1.5 bg-emerald-700/40 px-2.5 py-0.5 rounded-full border border-emerald-500/20 w-fit">
                <Sparkles className="h-3 w-3 text-emerald-200 animate-pulse" />
                <span className="text-[9px] uppercase font-bold tracking-widest text-emerald-100">Selamat &amp; Selamat Datang!</span>
              </div>
              <h3 className="text-xs font-black tracking-tight md:text-sm">
                Aplikasi AksaraSync AI Berhasil Terkonfigurasi! 🎉
              </h3>
              <p className="text-[10px] text-emerald-100 leading-relaxed max-w-2xl font-medium">
                Selamat, database Supabase dan integrasi lokal Anda telah terhubung secara real-time. Sebagai pengguna baru, kami sangat menyarankan Anda membaca <strong>Buku Panduan Penggunaan</strong> terlebih dahulu agar dapat memanfaatkan fitur AI Plotter, Absensi, dan WhatsApp Dispatcher secara maksimal!
              </p>
            </div>

            <div className="flex items-center gap-2 relative z-10 w-full sm:w-auto shrink-0">
              <button
                onClick={() => {
                  setIsGuideOpen(true);
                  localStorage.setItem('aksara_welcome_seen', 'true');
                  setShowWelcomeBanner(false);
                }}
                className="w-full sm:w-auto bg-white hover:bg-slate-50 text-emerald-700 font-extrabold text-[10px] px-3.5 py-2 rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer border-0 flex items-center justify-center gap-1 shrink-0"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>Lihat Panduan</span>
              </button>
              <button
                onClick={() => {
                  localStorage.setItem('aksara_welcome_seen', 'true');
                  setShowWelcomeBanner(false);
                }}
                className="p-2 bg-emerald-700/40 hover:bg-emerald-700/60 rounded-xl text-emerald-100 hover:text-white transition-colors cursor-pointer border-0 flex items-center justify-center shrink-0"
                title="Tutup & Jangan Tampilkan Lagi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Action Error alert banner with SQL solution */}
        {actionError && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 px-5 py-4 rounded-2xl shadow-sm space-y-3 relative overflow-hidden animate-fadeIn">
            <div className="absolute top-0 left-0 w-1.5 h-full bg-amber-500" />
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-800">
                    Masalah Sinkronisasi Database
                  </h3>
                  <p className="text-xs text-amber-800 leading-relaxed mt-1 whitespace-pre-wrap">
                    {actionError}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setActionError(null)}
                className="text-amber-500 hover:text-amber-700 font-bold text-xs p-1 rounded-lg hover:bg-amber-100 transition-all cursor-pointer shrink-0"
              >
                Tutup
              </button>
            </div>
            <div className="flex items-center gap-3 pt-2 border-t border-amber-200">
              <button
                onClick={handleCopySql}
                className="inline-flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10px] px-3 py-1.5 rounded-lg shadow-sm transition-all active:scale-95 cursor-pointer shrink-0"
              >
                <ClipboardList className="h-3.5 w-3.5" />
                {isCopied ? 'Tersalin!' : 'Salin SQL Migrasi'}
              </button>
              <span className="text-[10px] text-amber-700 font-medium font-sans">
                Lalu jalankan di dashboard Supabase SQL Editor untuk memperbarui struktur tabel schedules secara instan.
              </span>
            </div>
          </div>
        )}
        
        {/* Desktop Tab Bar — Posisi tetap di paling atas semua modul (sembunyi hanya saat Panggung Acara Live) */}
        {!isMeetingFocus && (
        <div className="hidden md:flex items-center gap-1 border-b border-slate-200 pb-px overflow-x-auto scrollbar-none">
          <button
            type="button"
            onClick={() => setActiveTab('calendar')}
            className={`px-3.5 py-2.5 sm:px-4 text-xs font-bold transition-colors rounded-t-xl cursor-pointer border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 focus:outline-none ${
              activeTab === 'calendar'
                ? 'border-emerald-700 bg-white text-emerald-800 shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <CalendarDays className={`h-3.5 w-3.5 ${activeTab === 'calendar' ? 'text-emerald-700' : 'text-slate-400'}`} />
            <span>Kalender &amp; Plotting</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('followup')}
            className={`px-3.5 py-2.5 sm:px-4 text-xs font-bold transition-colors rounded-t-xl cursor-pointer border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 focus:outline-none ${
              activeTab === 'followup'
                ? 'border-emerald-700 bg-white text-emerald-800 shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <PhoneCall className={`h-3.5 w-3.5 ${activeTab === 'followup' ? 'text-emerald-700' : 'text-slate-400'}`} />
            <span>Follow Up Klien</span>
          </button>

          <button
            type="button"
            data-tour="tab-kendala"
            onClick={() => setActiveTab('kendala')}
            className={`px-3.5 py-2.5 sm:px-4 text-xs font-bold transition-colors rounded-t-xl cursor-pointer border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 focus:outline-none ${
              activeTab === 'kendala'
                ? 'border-emerald-700 bg-white text-emerald-800 shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <AlertTriangle className={`h-3.5 w-3.5 ${activeTab === 'kendala' ? 'text-emerald-700' : 'text-slate-400'}`} />
            <span>Kendala &amp; Revisi</span>
            {activeKendalaCount > 0 && (
              <span className="text-[10px] font-extrabold font-mono bg-rose-600 text-white px-1.5 py-0.5 rounded-full leading-none">
                {activeKendalaCount}
              </span>
            )}
          </button>

          <button
            type="button"
            data-tour="tab-links"
            onClick={() => setActiveTab('links')}
            className={`px-3.5 py-2.5 sm:px-4 text-xs font-bold transition-colors rounded-t-xl cursor-pointer border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 focus:outline-none ${
              activeTab === 'links'
                ? 'border-emerald-700 bg-white text-emerald-800 shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <Link2 className={`h-3.5 w-3.5 ${activeTab === 'links' ? 'text-emerald-700' : 'text-slate-400'}`} />
            <span>Akses Cepat Divisi</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('attendance')}
            className={`px-3.5 py-2.5 sm:px-4 text-xs font-bold transition-colors rounded-t-xl cursor-pointer border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 focus:outline-none ${
              activeTab === 'attendance'
                ? 'border-emerald-700 bg-white text-emerald-800 shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <MapPin className={`h-3.5 w-3.5 ${activeTab === 'attendance' ? 'text-emerald-700' : 'text-slate-400'}`} />
            <span>Absensi</span>
            {!hasAttendedToday && (
              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" title="Belum absen hari ini" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('penomoran')}
            className={`px-3.5 py-2.5 sm:px-4 text-xs font-bold transition-colors rounded-t-xl cursor-pointer border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 focus:outline-none ${
              activeTab === 'penomoran'
                ? 'border-emerald-700 bg-white text-emerald-800 shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <FileText className={`h-3.5 w-3.5 ${activeTab === 'penomoran' ? 'text-emerald-700' : 'text-slate-400'}`} />
            <span>Penomoran Surat</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('scanner')}
            className={`px-3.5 py-2.5 sm:px-4 text-xs font-bold transition-colors rounded-t-xl cursor-pointer border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 focus:outline-none ${
              activeTab === 'scanner'
                ? 'border-emerald-700 bg-white text-emerald-800 shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <ScanLine className={`h-3.5 w-3.5 ${activeTab === 'scanner' ? 'text-emerald-700' : 'text-slate-400'}`} />
            <span>Scan &amp; Arsip</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('meeting')}
            className={`px-3.5 py-2.5 sm:px-4 text-xs font-bold transition-colors rounded-t-xl cursor-pointer border-b-2 whitespace-nowrap inline-flex items-center gap-1.5 focus:outline-none ${
              activeTab === 'meeting'
                ? 'border-emerald-700 bg-white text-emerald-800 shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <Presentation className={`h-3.5 w-3.5 ${activeTab === 'meeting' ? 'text-emerald-700' : 'text-slate-400'}`} />
            <span>Monthly Meeting</span>
          </button>
        </div>
        )}

        {/* Notifikasi Kontekstual Panduan Praktik Per-Modul (hanya tampil di modul aktif bila belum dilihat) */}
        {showModuleTourBanner && !isMeetingFocus && (
          <ModuleTourBanner
            moduleId={activeTab}
            onStart={() => handleStartTour(activeTab)}
            onDismiss={() => {
              markModuleTourSeen(activeTab);
              setTourBannerTick((t) => t + 1);
            }}
          />
        )}

        {/* VIEW ROUTING (Preserved in DOM to prevent unmounting & data disappearing on tab switch) */}
        <div className={activeTab === 'calendar' ? 'space-y-4' : 'hidden'}>
          {/* Compact Workspace Header + KPI Strip (Khusus tab Kalender & Plotting, hemat ruang vertikal) */}
          <div className="space-y-3">
            <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
                    Jadwal &amp; Plotting Operasional
                  </h2>
                  <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/80 px-2.5 py-0.5 rounded-full">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                    Halo, {activeUser}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kelola penugasan ahli K3, support tim, dan antrean PO klien tanpa bentrok jadwal.
                </p>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setIsAiChatOpen(true)}
                  className="hidden sm:inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition-colors cursor-pointer"
                  title="Cek prakiraan cuaca lapangan & sintesis jadwal AI (Ctrl+J)"
                >
                  <CloudSun className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Cuaca &amp; Ringkasan</span>
                </button>

                <button
                  type="button"
                  data-tour="add-plotting-btn"
                  onClick={() => {
                    setEditingSchedule(null);
                    pendingPlotRef.current = null;
                    setIsFormOpen(true);
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold text-xs px-4 py-2 rounded-xl shadow-xs transition-all active:scale-[0.98] cursor-pointer"
                >
                  <Plus className="h-4 w-4 text-white" />
                  <span>Tambah Plotting Baru</span>
                </button>
              </div>
            </div>

            {/* Clean Executive KPI Strip (Seragam dengan gaya Kendala & Revisi) */}
            <div data-tour="calendar-kpi" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Stat 1: Agenda Hari Ini */}
              <div className="bg-white border border-slate-200 p-3.5 rounded-2xl flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-slate-500 font-bold uppercase tracking-wider">Agenda Hari Ini</span>
                  <CalendarDays className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                </div>
                <div className="mt-1.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-black font-mono tabular-nums text-slate-900 leading-none">
                      {stats.todayCount}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">jadwal aktif</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-2 truncate">
                    {stats.todayCount > 0 ? (
                      <span className="text-emerald-700 font-semibold">Berjalan di lapangan hari ini</span>
                    ) : (
                      'Tidak ada agenda terjadwal hari ini'
                    )}
                  </p>
                </div>
              </div>

              {/* Stat 2: Progres Bulan Ini */}
              <div className="bg-white border border-slate-200 p-3.5 rounded-2xl flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-slate-500 font-bold uppercase tracking-wider">Realisasi Bulan Ini</span>
                  <span className="text-[11px] font-bold text-slate-400 font-mono">{stats.monthCompleted}/{stats.monthTotal}</span>
                </div>
                <div className="mt-1.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-black font-mono tabular-nums text-emerald-700 leading-none">
                      {stats.monthProgressPct}%
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">selesai</span>
                  </div>
                  <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden mt-2.5">
                    <div
                      className="bg-emerald-600 h-full rounded-full transition-all duration-500"
                      style={{ width: `${stats.monthProgressPct}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Stat 3: Prioritas P1 Active */}
              <div className="bg-white border border-slate-200 p-3.5 rounded-2xl flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-slate-500 font-bold uppercase tracking-wider">Prioritas P1</span>
                  <span className={`h-2 w-2 rounded-full ${stats.p1Count > 0 ? 'bg-rose-500' : 'bg-slate-300'}`} />
                </div>
                <div className="mt-1.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className={`text-2xl font-black font-mono tabular-nums leading-none ${stats.p1Count > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                      {stats.p1Count}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">agenda kritis</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-2 truncate">
                    {stats.p1Count > 0 ? 'Prioritas tinggi aktif' : 'Tidak ada agenda P1 tertahan'}
                  </p>
                </div>
              </div>

              {/* Stat 4: Personil On-Site Hari Ini */}
              <div className="bg-white border border-slate-200 p-3.5 rounded-2xl flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-slate-500 font-bold uppercase tracking-wider">Personel Bertugas</span>
                  <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                </div>
                <div className="mt-1.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-black font-mono tabular-nums text-slate-900 leading-none">
                      {stats.activeManpowerTodayCount}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">orang hari ini</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-2 truncate">
                    Terplot pada agenda aktif
                  </p>
                </div>
              </div>
            </div>
          </div>

            {/* Central Calendar & Manpower Row */}
            <div className="space-y-6">
              {/* Main Calendar View with Selected Day Projects */}
              <CalendarView
                schedules={schedules}
                units={units}
                manpowerList={manpowerList}
                absences={absences}
                selectedDate={selectedDate}
                activeUser={activeUser}
                onSelectDate={setSelectedDate}
                onEditSchedule={handleEditTrigger}
                onDeleteSchedule={handleDeleteSchedule}
                onQuickAddSchedule={handleQuickAddSchedule}
                onUpdateScheduleStatus={handleUpdateScheduleStatus}
                onSaveInspectionReport={handleSaveInspectionReport}
                onCreateContinuationSchedule={handleCreateContinuationSchedule}
                waitingListItems={waitingListItems}
                onAddWaitingItem={() => {
                  setEditingWaitingItem(null);
                  setIsWaitingFormOpen(true);
                }}
                onEditWaitingItem={(item) => {
                  setEditingWaitingItem(item);
                  setIsWaitingFormOpen(true);
                }}
                onDeleteWaitingItem={handleDeleteWaitingList}
                onPlotWaitingItem={(item) => setPlottingWaitingItem(item)}
                onLinkWaitingToSchedule={handleLinkWaitingToSchedule}
                onStartTour={handleStartTour}
                forcedViewMode={forcedCalendarView}
              />

              {/* Manpower & WhatsApp Dispatcher Row */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-8">
                  <ManpowerGrid
                    manpowerList={manpowerList}
                    schedules={schedules}
                    absences={absences}
                    selectedDate={selectedDate}
                  />
                </div>
                <div className="lg:col-span-4">
                  <WhatsappDispatcher
                    schedules={schedules}
                    units={units}
                    manpowerList={manpowerList}
                    absences={absences}
                    selectedDate={selectedDate}
                  />
                </div>
              </div>
            </div>
          </div>

        {/* FOLLOW UP KLIEN VIEW (Lazy-mounted on first visit, preserved keep-alive) */}
        {visitedTabs.has('followup') && (
          <div className={activeTab === 'followup' ? 'h-full flex-1' : 'hidden'}>
            <Suspense fallback={<TabLoadingFallback />}>
              <FollowUpModule
                isActive={activeTab === 'followup'}
                activeUser={activeUser}
                onClientsChanged={() => loadAllData({ silent: true })}
              />
            </Suspense>
          </div>
        )}

        {/* KENDALA & REVISI VIEW (Menggantikan Workspace & Tugas, terhubung 2 arah dengan Hasil Riksa / Kegiatan) */}
        {visitedTabs.has('kendala') && (
          <div className={activeTab === 'kendala' ? 'h-full flex-1' : 'hidden'}>
            <Suspense fallback={<TabLoadingFallback />}>
              <KendalaModule
                records={kendalaRecords}
                schedules={schedules}
                units={units}
                manpowerList={manpowerList}
                clients={clients}
                activeUser={activeUser}
                onUpsertKendala={handleUpsertKendala}
                onDeleteKendala={handleDeleteKendala}
                onScheduleFollowup={handleScheduleKendalaFollowup}
                onSaveInspectionReport={handleSaveInspectionReport}
                onCreateContinuationSchedule={handleCreateContinuationSchedule}
                waitingListItems={waitingListItems}
                onAddWaitingItem={() => {
                  setEditingWaitingItem(null);
                  setIsWaitingFormOpen(true);
                }}
                onEditWaitingItem={(item) => {
                  setEditingWaitingItem(item);
                  setIsWaitingFormOpen(true);
                }}
                onDeleteWaitingItem={handleDeleteWaitingList}
                onPlotWaitingItem={(item) => setPlottingWaitingItem(item)}
                onLinkWaitingToSchedule={handleLinkWaitingToSchedule}
                onStartTour={handleStartTour}
                forcedViewMode={forcedCalendarView}
              />
            </Suspense>
          </div>
        )}

        {/* LINKS VIEW (Lazy-mounted on first visit, preserved keep-alive) */}
        {visitedTabs.has('links') && (
          <div className={activeTab === 'links' ? 'h-full flex-1' : 'hidden'}>
            <Suspense fallback={<TabLoadingFallback />}>
              <DivisionLinksModule
                quickLinks={quickLinks}
                manpowerList={manpowerList}
                activeUser={activeUser}
                onRefreshAll={loadAllData}
              />
            </Suspense>
          </div>
        )}

        {/* ATTENDANCE VIEW (Lazy-mounted on first visit, camera/GPS gated via isActive) */}
        {visitedTabs.has('attendance') && (
          <div className={activeTab === 'attendance' ? 'h-full flex-1' : 'hidden'}>
            <Suspense fallback={<TabLoadingFallback />}>
              <AttendanceModule
                isActive={activeTab === 'attendance'}
                absences={absences}
                manpowerList={manpowerList}
                onOpenManpowerMgmt={canManageAdmin ? () => setIsManpowerMgmtOpen(true) : undefined}
              />
            </Suspense>
          </div>
        )}

        {/* PENOMORAN VIEW (Lazy-mounted on first visit, preserved keep-alive) */}
        {visitedTabs.has('penomoran') && (
          <div className={activeTab === 'penomoran' ? 'h-full flex-1' : 'hidden'}>
            <Suspense fallback={<TabLoadingFallback />}>
              <PenomoranModule />
            </Suspense>
          </div>
        )}

        {/* DOCUMENT SCANNER & ARSIP KANTOR VIEW (Lazy-mounted on demand, camera gated via isActive) */}
        {visitedTabs.has('scanner') && (
          <div className={activeTab === 'scanner' ? 'h-full flex-1' : 'hidden'}>
            <Suspense fallback={<TabLoadingFallback />}>
              <DocumentScannerModule
                isActive={activeTab === 'scanner'}
                clientSuggestions={scannerClientSuggestions}
              />
            </Suspense>
          </div>
        )}

        {/* MONTHLY MEETING VIEW (Menyatu di workspace normal; masuk mode panggung penuh hanya saat Live Stage) */}
        {visitedTabs.has('meeting') && (
          <div className={activeTab === 'meeting' ? 'h-full flex-1' : 'hidden'}>
            <Suspense fallback={<TabLoadingFallback />}>
              <MonthlyMeetingModule
                isActive={activeTab === 'meeting'}
                onExit={() => setActiveTab('calendar')}
                onLiveStageChange={setIsMeetingLiveStage}
              />
            </Suspense>
          </div>
        )}
      </main>

      {/* Modal Slideover for Creating/Modifying Plotting */}
      <AnimatePresence>
        {isGuideOpen && (
          <GuideModal
            onClose={() => setIsGuideOpen(false)}
            onStartTour={(chapter) => handleStartTour(chapter)}
          />
        )}
        {isFormOpen && (
          <div
            {...scheduleFormBackdrop}
            className="fixed inset-0 z-50 overflow-y-auto flex items-start sm:items-center justify-center p-2.5 sm:p-4 bg-slate-900/40 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              transition={{ duration: 0.2 }}
              className="w-full max-w-2xl relative"
            >
              <ScheduleForm
                initialSchedule={editingSchedule}
                manpowerList={manpowerList}
                units={units}
                schedules={schedules}
                clients={clients}
                absences={absences}
                onSave={handleSaveSchedule}
                onCancel={() => {
                  setIsFormOpen(false);
                  setEditingSchedule(null);
                  pendingPlotRef.current = null;
                }}
              />
            </motion.div>
          </div>
        )}

        {isManpowerMgmtOpen && (
          <div
            {...manpowerBackdrop}
            className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              transition={{ duration: 0.2 }}
              className="w-full max-w-5xl relative flex justify-center"
            >
              <ManpowerManagement
                manpowerList={manpowerList}
                absences={absences}
                onRefreshAll={loadAllData}
                onClose={() => setIsManpowerMgmtOpen(false)}
              />
            </motion.div>
          </div>
        )}

        {isSqlEditorOpen && (
          <div
            {...sqlEditorBackdrop}
            className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              transition={{ duration: 0.2 }}
              className="w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl flex flex-col text-slate-100 overflow-hidden max-h-[92vh] md:max-h-[85vh]"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4 bg-slate-950">
                <div className="flex items-center gap-2">
                  <div className="bg-amber-500/15 border border-amber-500/30 p-1.5 rounded-lg text-amber-500">
                    <Database className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-100 text-sm md:text-base tracking-tight uppercase flex items-center gap-2">
                      <span>Supabase SQL Schema & Editor</span>
                      <span className="text-[9px] bg-emerald-500/10 text-emerald-400 font-mono font-bold px-1.5 py-0.5 rounded border border-emerald-500/20 uppercase tracking-widest">v2.0</span>
                    </h3>
                    <p className="text-[10px] text-slate-400 mt-0.5">Konfigurasi struktur tabel database dan seed data</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSqlEditorOpen(false)}
                  className="text-slate-400 hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-800 transition-all cursor-pointer border-0 bg-transparent"
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-6 overflow-y-auto space-y-4">
                <div className="bg-amber-500/5 border border-amber-500/10 p-4 rounded-xl space-y-1.5 text-xs">
                  <div className="flex items-center gap-2 text-amber-500 font-bold">
                    <Info className="h-4 w-4" />
                    <span>Petunjuk Penggunaan SQL Editor</span>
                  </div>
                  <p className="text-slate-300 leading-relaxed">
                    Sistem menggunakan Supabase sebagai database cloud. Jika Anda menambahkan fitur absensi baru (<code className="font-mono bg-slate-950 px-1 py-0.5 rounded text-emerald-400">manpower_absences</code>) atau memperbarui kolom jadwal, Anda perlu memastikan struktur tabel tersebut sudah dibuat di dashboard Supabase Anda.
                  </p>
                  <ol className="list-decimal pl-4 space-y-1 mt-2 text-slate-400 font-medium">
                    <li>Salin script SQL di bawah ini menggunakan tombol <strong className="text-slate-200">Salin Script SQL</strong>.</li>
                    <li>Buka dashboard proyek Anda di <a href="https://supabase.com" target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline inline-flex items-center gap-0.5 font-bold">Supabase Console ↗</a>.</li>
                    <li>Pilih menu <strong>SQL Editor</strong> di bilah sisi kiri.</li>
                    <li>Klik <strong>New Query</strong>, paste script yang telah disalin, lalu klik tombol <strong className="text-emerald-400">Run</strong>.</li>
                  </ol>
                </div>

                {/* SQL Code Block Editor Panel */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Script SQL Generator (Dapat Diedit/Disalin)</span>
                    <button
                      type="button"
                      onClick={() => copyTextSafe(customSql)}
                      className="text-xs font-bold text-emerald-400 hover:text-emerald-300 flex items-center gap-1.5 bg-emerald-500/10 px-3 py-1.5 rounded-lg border border-emerald-500/20 transition-all active:scale-95 cursor-pointer border-0"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {isCopied ? 'Script Tersalin!' : 'Salin Script SQL'}
                    </button>
                  </div>

                  <div className="relative border border-slate-800 rounded-xl overflow-hidden bg-slate-950">
                    {/* Fake Editor Window Rail */}
                    <div className="flex items-center justify-between px-4 py-2 bg-slate-900 border-b border-slate-800">
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                        <span className="text-[10px] font-mono font-medium text-slate-400 ml-2">initialize_pjk3_schema.sql</span>
                      </div>
                      <span className="text-[9px] font-mono text-slate-500 uppercase tracking-widest">postgres / sql</span>
                    </div>

                    <textarea
                      value={customSql}
                      onChange={(e) => setCustomSql(e.target.value)}
                      spellCheck={false}
                      className="w-full h-80 bg-slate-950 p-4 font-mono text-xs text-emerald-400 focus:outline-none resize-none leading-relaxed overflow-y-auto selection:bg-slate-800 selection:text-white border-0"
                    />
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end gap-3 bg-slate-950 border-t border-slate-800 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setCustomSql(SQL_SEED_SCRIPT)}
                  className="px-4 py-2 text-xs font-bold text-slate-400 hover:text-slate-200 transition-all cursor-pointer bg-transparent border-0"
                >
                  Reset ke Default
                </button>
                <button
                  type="button"
                  onClick={() => setIsSqlEditorOpen(false)}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all active:scale-95 cursor-pointer border-0"
                >
                  Selesai
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Footer */}
      {!isMeetingFocus && (
        <footer className="border-t border-slate-200 bg-white py-4 text-center text-[10.5px] text-slate-400 font-medium tracking-wide mt-auto pb-20 md:pb-4">
          <p>© {new Date().getFullYear()} PT Aksara Riksa Perdana · AksaraSync Operational Workspace</p>
        </footer>
      )}

      {/* AI Assistant Modal (Mobile: Bottom Sheet / Desktop: Floating Window) */}
      <AnimatePresence>
        {isAiChatOpen && (
          <>
            {/* Backdrop on mobile only */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              {...aiMobileBackdrop}
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 sm:hidden"
            />

            {/* AI Widget Container */}
            <motion.div
              initial={{ opacity: 0, y: 50, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 50, scale: 0.95 }}
              transition={{ type: 'spring', damping: 26, stiffness: 320 }}
              className="fixed inset-x-0 bottom-0 sm:inset-x-auto sm:right-6 sm:bottom-6 z-50 h-[88vh] sm:h-[640px] sm:max-h-[86vh] sm:w-[480px] w-full"
            >
              <SummaryWidget
                onClose={() => setIsAiChatOpen(false)}
                isFloating={true}
                summaryTrigger={summaryTrigger}
                schedules={schedules}
                manpowerList={manpowerList}
                units={units}
                absences={absences}
                onJumpToDate={(dateStr) => {
                  setSelectedDate(dateStr);
                  setActiveTab('calendar');
                  if (window.innerWidth < 768) {
                    setIsAiChatOpen(false);
                  }
                }}
                onEditScheduleById={(scheduleId) => {
                  const found = schedules.find(s => s.id === scheduleId);
                  if (!found) return;
                  setEditingSchedule(found);
                  setIsFormOpen(true);
                  setIsAiChatOpen(false);
                }}
                onCreateScheduleDraft={(draft) => {
                  setSelectedDate(draft.start_date);
                  setEditingSchedule({
                    id: '',
                    client_name: draft.client_name,
                    pic_name: '',
                    start_date: draft.start_date,
                    end_date: draft.end_date,
                    start_time: draft.start_time,
                    is_until_finished: draft.is_until_finished,
                    agenda_type: draft.agenda_type,
                    unit_ids: draft.unit_ids,
                    unit_descriptions: draft.unit_descriptions,
                    lead_expert_id: draft.lead_expert_id || null,
                    support_ids: draft.support_ids,
                    priority: draft.priority,
                    status: 'Scheduled',
                  });
                  setIsFormOpen(true);
                  setIsAiChatOpen(false);
                }}
              />
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Mobile Bottom Sheet "Lainnya" (Menu sekunder agar dock HP tetap lega 5 slot) */}
      {mobileMoreOpen && !isMeetingFocus && (
        <div
          {...mobileMoreBackdrop}
          className="md:hidden fixed inset-0 z-50 bg-slate-900/45 flex items-end"
        >
          <div className="w-full bg-white rounded-t-2xl border-t border-slate-200 shadow-2xl px-4 pt-2.5 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3">
            <div className="flex justify-center">
              <div className="w-10 h-1 rounded-full bg-slate-300" />
            </div>
            <div className="flex items-center justify-between">
              <p className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">Menu Lainnya</p>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-tour-mobile="tab-kendala"
                onClick={() => {
                  setActiveTab('kendala');
                  setMobileMoreOpen(false);
                }}
                className={`relative flex items-center gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  activeTab === 'kendala'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-slate-50/70 border-slate-200 text-slate-800'
                }`}
              >
                <div className="h-8 w-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold truncate">Kendala &amp; Revisi</p>
                  <p className="text-[10px] text-slate-500">
                    {activeKendalaCount > 0 ? `${activeKendalaCount} aktif` : 'Semua aman'}
                  </p>
                </div>
                {activeKendalaCount > 0 && (
                  <span className="absolute top-2 right-2 min-w-[18px] h-4 px-1 flex items-center justify-center rounded-full bg-rose-600 text-white text-[9.5px] font-black">
                    {activeKendalaCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('penomoran');
                  setMobileMoreOpen(false);
                }}
                className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  activeTab === 'penomoran'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-slate-50/70 border-slate-200 text-slate-800'
                }`}
              >
                <div className="h-8 w-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <FileText className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold truncate">Penomoran Surat</p>
                  <p className="text-[10px] text-slate-500">Nomor 2027</p>
                </div>
              </button>

              <button
                type="button"
                data-tour-mobile="tab-links"
                onClick={() => {
                  setActiveTab('links');
                  setMobileMoreOpen(false);
                }}
                className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  activeTab === 'links'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-slate-50/70 border-slate-200 text-slate-800'
                }`}
              >
                <div className="h-8 w-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                  <Link2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold truncate">Akses Divisi</p>
                  <p className="text-[10px] text-slate-500">Pintasan folder</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('meeting');
                  setMobileMoreOpen(false);
                }}
                className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  activeTab === 'meeting'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-slate-50/70 border-slate-200 text-slate-800'
                }`}
              >
                <div className="h-8 w-8 rounded-lg bg-violet-100 text-violet-700 flex items-center justify-center shrink-0">
                  <Presentation className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold truncate">Monthly Meeting</p>
                  <p className="text-[10px] text-slate-500">Presentasi tim</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setIsAiChatOpen(true);
                }}
                className="col-span-2 flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70 text-slate-800 text-left cursor-pointer"
              >
                <div className="h-8 w-8 rounded-lg bg-slate-900 text-emerald-400 flex items-center justify-center shrink-0">
                  <CloudSun className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold truncate">Cuaca Lapangan &amp; Asisten AI</p>
                  <p className="text-[10px] text-slate-500">Ringkasan jadwal &amp; prakiraan cuaca K3</p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Dock (5 slot lega & ramah jempol: Jadwal | Follow Up | Absensi | Scan | Lainnya) */}
      {!isMeetingFocus && (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-slate-200 px-1.5 pt-1.5 pb-[calc(0.4rem+env(safe-area-inset-bottom))] grid grid-cols-5 items-end gap-1 shadow-xl">
        <button
          type="button"
          onClick={() => {
            setMobileMoreOpen(false);
            setActiveTab('calendar');
          }}
          className={`flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl text-[10px] font-bold transition-all cursor-pointer min-w-0 ${
            activeTab === 'calendar' ? 'text-emerald-700 bg-emerald-50/90 font-black' : 'text-slate-500'
          }`}
        >
          <CalendarDays className="h-4 w-4 shrink-0" />
          <span className="truncate w-full text-center">Jadwal</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileMoreOpen(false);
            setActiveTab('followup');
          }}
          className={`flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl text-[10px] font-bold transition-all cursor-pointer min-w-0 focus:outline-none ${
            activeTab === 'followup' ? 'text-emerald-700 bg-emerald-50/90 font-black' : 'text-slate-500'
          }`}
        >
          <PhoneCall className="h-4 w-4 shrink-0" />
          <span className="truncate w-full text-center">Follow Up</span>
        </button>

        {/* Highlighted Attendance Button (dengan dot pengingat halus bila belum absen hari ini) */}
        <button
          type="button"
          onClick={() => {
            setMobileMoreOpen(false);
            setActiveTab('attendance');
          }}
          className={`relative flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded-2xl text-[10px] font-black transition-all cursor-pointer -mt-2.5 shadow-sm min-w-0 focus:outline-none ${
            activeTab === 'attendance'
              ? 'bg-emerald-700 text-white ring-2 ring-emerald-200'
              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
          }`}
        >
          {!hasAttendedToday && activeTab !== 'attendance' && (
            <span className="absolute -top-1 right-1 flex h-2.5 w-2.5" title="Belum absen hari ini">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500 border-2 border-white" />
            </span>
          )}
          <MapPin className="h-4 w-4 shrink-0" />
          <span className="truncate w-full text-center">Absensi</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileMoreOpen(false);
            setActiveTab('scanner');
          }}
          className={`flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl text-[10px] font-bold transition-all cursor-pointer min-w-0 focus:outline-none ${
            activeTab === 'scanner' ? 'text-emerald-700 bg-emerald-50/90 font-black' : 'text-slate-500'
          }`}
        >
          <ScanLine className="h-4 w-4 shrink-0" />
          <span className="truncate w-full text-center">Scan</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMoreOpen((prev) => !prev)}
          className={`relative flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl text-[10px] font-bold transition-all cursor-pointer min-w-0 focus:outline-none ${
            mobileMoreOpen ||
            activeTab === 'kendala' ||
            activeTab === 'penomoran' ||
            activeTab === 'links' ||
            activeTab === 'meeting'
              ? 'text-emerald-700 bg-emerald-50/90 font-black'
              : 'text-slate-500'
          }`}
        >
          <LayoutGrid className="h-4 w-4 shrink-0" />
          <span className="truncate w-full text-center">Lainnya</span>
          {activeKendalaCount > 0 && (
            <span className="absolute -top-0.5 right-1.5 min-w-[15px] h-3.5 px-1 flex items-center justify-center rounded-full bg-rose-600 text-white text-[8.5px] font-black leading-none border border-white">
              {activeKendalaCount}
            </span>
          )}
        </button>
      </nav>
      )}

      {/* Waiting List Modals */}
      <WaitingListFormModal
        isOpen={isWaitingFormOpen}
        initialItem={editingWaitingItem}
        clients={clients}
        schedules={schedules}
        units={units}
        activeUser={activeUser}
        defaultTargetMonth={selectedDate ? selectedDate.slice(0, 7) : undefined}
        onSave={handleUpsertWaitingList}
        onClose={() => {
          setIsWaitingFormOpen(false);
          setEditingWaitingItem(null);
        }}
      />

      <PlotWaitingItemModal
        item={plottingWaitingItem}
        schedules={schedules}
        units={units}
        selectedDate={selectedDate}
        onConfirm={handleConfirmPlotWaitingItem}
        onClose={() => setPlottingWaitingItem(null)}
      />

      {/* Notifikasi Update Aplikasi & Kartu Sambutan Pasca-Update */}
      <AppUpdateNotifier
        activeUser={activeUser}
        onOpenModule={(mod) => setActiveTab(mod)}
        onOpenGuide={() => setIsGuideOpen(true)}
      />

      {/* Tur Panduan Praktik Per-Modul (Non-Blocking & Anti-Tutup Layar) */}
      <InteractiveTour
        isOpen={activeTour.open}
        moduleId={activeTour.moduleId}
        onEnsureTab={(tab) => setActiveTab(tab)}
        onEnsureCalendarView={(mode) =>
          setForcedCalendarView(prev => ({ mode, seq: (prev?.seq || 0) + 1 }))
        }
        onClose={() => {
          setActiveTour(prev => ({ ...prev, open: false }));
          setTourBannerTick((t) => t + 1);
        }}
      />
    </div>
  );
}
