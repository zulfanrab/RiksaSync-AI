/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  Schedule,
  Unit,
  WaitingListDerivedStatus,
  WaitingListItem,
  WaitingListReadiness,
  WaitingListUnitItem,
  WaitingListWeekSlot,
} from '../types';
import {
  formatUnitDescriptionWithQty,
  getShortUnitCategory,
  inferEquipmentShortCategory,
} from './unitQuantity';
import { toWibDate } from './dateUtils';

export const WAITING_LIST_META_URL_PREFIX = 'sys://waiting-list/';
export const LOCAL_WAITING_LIST_STORAGE_KEY = 'riksasync_waiting_list_v1';

export const WAITING_LIST_READINESS_OPTIONS: {
  id: WaitingListReadiness;
  shortLabel: string;
  emoji: string;
  badgeCls: string;
  activeBtnCls: string;
}[] = [
  {
    id: 'PO Masuk / Siap Plot',
    shortLabel: 'PO Masuk / Siap Plot',
    emoji: '🟢',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    activeBtnCls: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
  },
  {
    id: 'Follow-up Klien',
    shortLabel: 'Follow-up Klien',
    emoji: '🟡',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    activeBtnCls: 'bg-amber-500 text-white border-amber-500 shadow-xs',
  },
  {
    id: 'Menunggu PO',
    shortLabel: 'Menunggu PO',
    emoji: '⚪',
    badgeCls: 'bg-slate-100 text-slate-600 border-slate-200',
    activeBtnCls: 'bg-slate-700 text-white border-slate-700 shadow-xs',
  },
];

export const WAITING_LIST_WEEK_OPTIONS: WaitingListWeekSlot[] = [
  'Fleksibel',
  'Minggu 1',
  'Minggu 2',
  'Minggu 3',
  'Minggu 4',
];

export function getReadinessMeta(readiness?: WaitingListReadiness) {
  return (
    WAITING_LIST_READINESS_OPTIONS.find(o => o.id === readiness) ||
    WAITING_LIST_READINESS_OPTIONS[0]
  );
}

export function getDerivedStatusMeta(status: WaitingListDerivedStatus) {
  switch (status) {
    case 'Belum Dijadwalkan':
      return {
        label: 'Belum Dijadwalkan',
        badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
        stripCls: 'bg-rose-500',
      };
    case 'Terjadwal Sebagian':
      return {
        label: 'Terjadwal Sebagian',
        badgeCls: 'bg-amber-50 text-amber-800 border-amber-300',
        stripCls: 'bg-amber-500',
      };
    case 'Di Draft':
      return {
        label: 'Di Draft Kalender',
        badgeCls: 'bg-slate-100 text-slate-700 border-slate-300 border-dashed',
        stripCls: 'bg-slate-400',
      };
    case 'Terjadwal Penuh':
      return {
        label: 'Terjadwal Penuh',
        badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',
        stripCls: 'bg-blue-500',
      };
    case 'Selesai':
      return {
        label: 'Selesai',
        badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        stripCls: 'bg-emerald-500',
      };
  }
}

export function generateWaitingListId(prefix = 'wl'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function getCurrentWibMonth(): string {
  try {
    return toWibDate(new Date()).slice(0, 7);
  } catch {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
}

export function addMonthsToYm(ym: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  const baseYear = match ? parseInt(match[1], 10) : new Date().getFullYear();
  const baseMonth = match ? parseInt(match[2], 10) - 1 : new Date().getMonth();
  const dt = new Date(baseYear, baseMonth + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

export function formatYearMonthId(ym?: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  if (!match) return ym || '-';
  const monthIdx = Math.max(0, Math.min(11, parseInt(match[2], 10) - 1));
  return `${MONTH_NAMES_ID[monthIdx]} ${match[1]}`;
}

// ── Local Storage Helpers (kosong secara default, nol seed data) ─────────────

export function readLocalWaitingListMap(): Record<string, WaitingListItem> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LOCAL_WAITING_LIST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, WaitingListItem>;
    }
    return {};
  } catch {
    return {};
  }
}

export function writeLocalWaitingListMap(map: Record<string, WaitingListItem>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_WAITING_LIST_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Abaikan quota error
  }
}

export function writeLocalWaitingListItem(item: WaitingListItem): void {
  if (!item?.id) return;
  const map = readLocalWaitingListMap();
  map[item.id] = item;
  writeLocalWaitingListMap(map);
}

const PRIORITY_RANK: Record<string, number> = { P1: 0, P2: 1, P3: 2 };

export function mergeWaitingListItems(
  map: Record<string, WaitingListItem>,
  schedules: Schedule[] = [],
  currentWibMonth?: string
): WaitingListItem[] {
  const activeMonth = currentWibMonth || getCurrentWibMonth();
  return Object.values(map)
    .filter(item => item && item.id && !item.deleted)
    .sort((a, b) => {
      const pa = computeWaitingListProgress(a, schedules, activeMonth);
      const pb = computeWaitingListProgress(b, schedules, activeMonth);

      // 1. Overdue yang belum selesai di paling atas
      if (pa.isOverdueMonth !== pb.isOverdueMonth) {
        return pa.isOverdueMonth ? -1 : 1;
      }
      // 2. Belum selesai/penuh di atas yang sudah terjadwal penuh/selesai
      const aDone = pa.derivedStatus === 'Terjadwal Penuh' || pa.derivedStatus === 'Selesai';
      const bDone = pb.derivedStatus === 'Terjadwal Penuh' || pb.derivedStatus === 'Selesai';
      if (aDone !== bDone) return aDone ? 1 : -1;

      // 3. Urut bulan target paling dekat
      const mCmp = (a.target_month || '9999-99').localeCompare(b.target_month || '9999-99');
      if (mCmp !== 0) return mCmp;

      // 4. Prioritas P1 -> P3
      const pCmp = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
      if (pCmp !== 0) return pCmp;

      // 5. Terbaru diperbarui
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });
}

// ── Progress & Auto-Reopen Tracking ──────────────────────────────────────────

export interface WaitingListProgress {
  derivedStatus: WaitingListDerivedStatus;
  totalUnits: number;
  scheduledUnits: number;
  draftUnits: number;
  completedUnits: number;
  unscheduledUnits: number;
  unscheduledItems: WaitingListUnitItem[];
  scheduledItems: { item: WaitingListUnitItem; schedule: Schedule }[];
  activeLinkedSchedules: Schedule[];
  isOverdueMonth: boolean;
  needsAction: boolean;
}

export function computeWaitingListProgress(
  item: WaitingListItem,
  schedules: Schedule[],
  currentWibMonth?: string
): WaitingListProgress {
  const currentMonth = currentWibMonth || getCurrentWibMonth();

  // Hanya jadwal aktif (tidak dibatalkan) yang dianggap mengisi slot
  const activeScheduleMap = new Map<string, Schedule>();
  for (const s of schedules || []) {
    if (s && s.id && s.status !== 'Cancelled') {
      activeScheduleMap.set(s.id, s);
    }
  }

  const linkedIdSet = new Set<string>(item.linked_schedule_ids || []);
  const unitItems = Array.isArray(item.unit_items) ? item.unit_items : [];

  const unscheduledItems: WaitingListUnitItem[] = [];
  const scheduledItems: { item: WaitingListUnitItem; schedule: Schedule }[] = [];
  const activeLinkedScheduleMap = new Map<string, Schedule>();

  let totalUnits = 0;
  let scheduledUnits = 0;
  let draftUnits = 0;
  let completedUnits = 0;

  for (const sid of linkedIdSet) {
    const found = activeScheduleMap.get(sid);
    if (found) activeLinkedScheduleMap.set(sid, found);
  }

  if (unitItems.length > 0) {
    for (const u of unitItems) {
      const qty = Math.max(1, Math.round(Number(u.qty) || 1));
      totalUnits += qty;

      const linkedSched = u.scheduled_schedule_id
        ? activeScheduleMap.get(u.scheduled_schedule_id)
        : undefined;

      if (linkedSched) {
        scheduledItems.push({ item: u, schedule: linkedSched });
        activeLinkedScheduleMap.set(linkedSched.id, linkedSched);
        scheduledUnits += qty;
        if (linkedSched.status === 'Draft') draftUnits += qty;
        if (linkedSched.status === 'Completed') completedUnits += qty;
      } else {
        // Jika jadwal asal dihapus atau dibatalkan, unit OTOMATIS terbuka kembali!
        unscheduledItems.push(u);
      }
    }
  }

  const activeLinkedSchedules = Array.from(activeLinkedScheduleMap.values()).sort((a, b) =>
    (a.start_date || '').localeCompare(b.start_date || '')
  );

  let derivedStatus: WaitingListDerivedStatus;
  if (unitItems.length > 0) {
    if (scheduledUnits === 0) {
      derivedStatus = 'Belum Dijadwalkan';
    } else if (scheduledUnits < totalUnits) {
      derivedStatus = 'Terjadwal Sebagian';
    } else if (completedUnits === totalUnits) {
      derivedStatus = 'Selesai';
    } else if (draftUnits > 0) {
      derivedStatus = 'Di Draft';
    } else {
      derivedStatus = 'Terjadwal Penuh';
    }
  } else {
    // Agenda tanpa daftar unit (mis. Meeting / Survey / Lainnya)
    if (activeLinkedSchedules.length === 0) {
      derivedStatus = 'Belum Dijadwalkan';
    } else if (activeLinkedSchedules.every(s => s.status === 'Completed')) {
      derivedStatus = 'Selesai';
    } else if (activeLinkedSchedules.some(s => s.status === 'Draft')) {
      derivedStatus = 'Di Draft';
    } else {
      derivedStatus = 'Terjadwal Penuh';
    }
  }

  const unscheduledUnits = Math.max(0, totalUnits - scheduledUnits);
  const needsAction =
    derivedStatus === 'Belum Dijadwalkan' || derivedStatus === 'Terjadwal Sebagian';
  const isOverdueMonth = Boolean(
    item.target_month &&
      item.target_month < currentMonth &&
      (unscheduledItems.length > 0 || derivedStatus === 'Belum Dijadwalkan') &&
      derivedStatus !== 'Selesai'
  );

  return {
    derivedStatus,
    totalUnits,
    scheduledUnits,
    draftUnits,
    completedUnits,
    unscheduledUnits,
    unscheduledItems,
    scheduledItems,
    activeLinkedSchedules,
    isOverdueMonth,
    needsAction,
  };
}

// ── Auto-Match Existing Schedules (Anti-Duplikat) ────────────────────────────

function normalizeClientForMatch(raw?: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\b(pt|cv|ud|rs|rsud|toko|yayasan|tbk|persero|indonesia)\b\.?/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function findCandidateSchedulesForWaitingItem(
  item: WaitingListItem,
  schedules: Schedule[]
): Schedule[] {
  const rawName = (item.client_name || '').trim().toLowerCase();
  const normName = normalizeClientForMatch(item.client_name);
  if (rawName.length < 4 && normName.length < 4) return [];

  const linkedSet = new Set<string>(item.linked_schedule_ids || []);
  for (const u of item.unit_items || []) {
    if (u.scheduled_schedule_id) linkedSet.add(u.scheduled_schedule_id);
  }

  const matches: Schedule[] = [];
  for (const s of schedules || []) {
    if (!s || !s.id || s.status === 'Cancelled' || linkedSet.has(s.id)) continue;
    const sRaw = (s.client_name || '').trim().toLowerCase();
    const sNorm = normalizeClientForMatch(s.client_name);
    if (!sRaw && !sNorm) continue;

    const exactOrContains =
      (rawName.length >= 4 && (sRaw === rawName || sRaw.includes(rawName) || rawName.includes(sRaw))) ||
      (normName.length >= 4 && (sNorm === normName || sNorm.includes(normName) || normName.includes(sNorm)));

    if (exactOrContains) {
      matches.push(s);
    }
  }

  return matches.sort((a, b) => {
    const aSameMonth = item.target_month && (a.start_date || '').startsWith(item.target_month) ? 0 : 1;
    const bSameMonth = item.target_month && (b.start_date || '').startsWith(item.target_month) ? 0 : 1;
    if (aSameMonth !== bSameMonth) return aSameMonth - bSameMonth;
    return (b.start_date || '').localeCompare(a.start_date || '');
  });
}

// ── Infer Unit IDs & Build Schedule Draft ────────────────────────────────────

export function inferUnitIdsFromItems(
  unitItems: { name: string; unit_id?: string }[],
  units: Unit[]
): string[] {
  const ids = new Set<string>();
  const safeUnits = units || [];

  for (const item of unitItems || []) {
    if (item.unit_id && safeUnits.some(u => u.id === item.unit_id)) {
      ids.add(item.unit_id);
      continue;
    }
    const inferred = inferEquipmentShortCategory(item.name, undefined, safeUnits);
    if (!inferred) continue;
    const match = safeUnits.find(u => getShortUnitCategory(u.unit_name || u.required_skp) === inferred.code);
    if (match) ids.add(match.id);
  }

  return Array.from(ids);
}

export function buildScheduleDraftFromWaitingItem(
  item: WaitingListItem,
  selectedUnitItemIds: string[],
  targetStatus: 'Draft' | 'Scheduled',
  startDate: string,
  units: Unit[]
): Schedule {
  const selectedSet = new Set(selectedUnitItemIds);
  const chosenUnits =
    selectedUnitItemIds.length > 0
      ? (item.unit_items || []).filter(u => selectedSet.has(u.id))
      : [];

  const unitIds =
    chosenUnits.length > 0
      ? inferUnitIdsFromItems(chosenUnits, units)
      : item.unit_ids || [];

  const unitDescriptions = chosenUnits
    .map(u => formatUnitDescriptionWithQty(u.name, u.qty))
    .filter(Boolean);

  const safeStartDate = startDate || item.preferred_date || toWibDate(new Date());
  const parts = safeStartDate.split('-').map(Number);
  const dt =
    parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date();
  const isSat = !isNaN(dt.getTime()) && dt.getDay() === 6;

  return {
    id: '', // PENTING: string kosong memicu mode Tambah Baru di App.tsx:handleSaveSchedule
    client_name: item.client_name,
    client_address: item.client_address || '',
    pic_name: item.pic_name || '',
    pic_phone: item.pic_phone || '',
    start_date: safeStartDate,
    end_date: safeStartDate,
    start_time: '09:00',
    end_time: isSat ? '14:00' : '17:00',
    unit_ids: unitIds,
    unit_descriptions: unitDescriptions,
    lead_expert_id: null,
    hide_lead_expert: false,
    support_ids: [],
    priority: item.priority || 'P2',
    status: targetStatus,
    agenda_type: item.agenda_type || 'Riksa Uji',
    manual_agenda: item.manual_agenda || '',
    location: item.client_address || '',
  };
}

export function markWaitingItemsScheduled(
  item: WaitingListItem,
  plottedUnitItemIds: string[],
  scheduleId: string,
  scheduleDate: string,
  updatedBy?: string
): WaitingListItem {
  const plottedSet = new Set(plottedUnitItemIds);
  const markAllWhenNoSelection = plottedSet.size === 0 && (item.unit_items || []).length === 0;

  const updatedUnits = (item.unit_items || []).map(u => {
    if (plottedSet.has(u.id)) {
      return {
        ...u,
        scheduled_schedule_id: scheduleId,
        scheduled_date: scheduleDate,
      };
    }
    return u;
  });

  const nextLinkedIds = Array.from(
    new Set([...(item.linked_schedule_ids || []), scheduleId].filter(Boolean))
  );

  // Untuk agenda tanpa unit atau penautan manual
  if (markAllWhenNoSelection || plottedUnitItemIds.length > 0) {
    // linked_schedule_ids sudah diperbarui di atas
  }

  return {
    ...item,
    unit_items: updatedUnits,
    linked_schedule_ids: nextLinkedIds,
    updated_at: new Date().toISOString(),
    updated_by: updatedBy || item.updated_by,
  };
}
