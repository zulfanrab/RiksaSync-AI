import type {
  ConditionStatus,
  ExecutionOutcome,
  ExternalAttendeeItem,
  InspectionUnitCheck,
  KendalaFollowupType,
  KendalaStatus,
  ReportLinkItem,
} from '../types';

export interface InspectionReportDraftData {
  executionStatus: ExecutionOutcome;
  checklist: InspectionUnitCheck[];
  externalAttendees: ExternalAttendeeItem[];
  attendeeNameInput: string;
  attendeeRoleInput: string;
  resultSummary: string;
  reportLinks: ReportLinkItem[];
  showOptionalUnits: boolean;
  constraints: string;
  conditionStatus: ConditionStatus;
  conditionNotes: string;
  kendalaStatus: KendalaStatus;
  kendalaFollowupType: KendalaFollowupType;
  kendalaStatusTouched: boolean;
  followupTouched: boolean;
  markCompleted: boolean;
}

export interface StoredInspectionReportDraft {
  v: 1;
  scheduleId: string;
  updatedAt: number;
  baseReportedAt: string;
  data: InspectionReportDraftData;
}

export type ReportRecoverySource = 'calendar' | 'kendala';

const DRAFT_KEY_PREFIX = 'aksarasync_report_draft_v1:';
const ACTIVE_MODAL_SESSION_KEY = 'aksarasync_active_report_modal_v1';
const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const RECOVERY_MAX_AGE_MS = 4 * 60 * 60 * 1000;

let didPruneStaleDrafts = false;

export function getReportDraftKey(scheduleId: string): string {
  return `${DRAFT_KEY_PREFIX}${scheduleId}`;
}

export function pruneStaleReportDrafts(): void {
  if (didPruneStaleDrafts || typeof window === 'undefined') return;
  didPruneStaleDrafts = true;
  try {
    const now = Date.now();
    const toDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(DRAFT_KEY_PREFIX)) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        toDelete.push(key);
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<StoredInspectionReportDraft>;
        if (
          !parsed ||
          parsed.v !== 1 ||
          !parsed.updatedAt ||
          now - parsed.updatedAt > DRAFT_MAX_AGE_MS
        ) {
          toDelete.push(key);
        }
      } catch {
        toDelete.push(key);
      }
    }
    for (const k of toDelete) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage access errors
  }
}

export function loadReportDraft(scheduleId: string): StoredInspectionReportDraft | null {
  if (!scheduleId || typeof window === 'undefined') return null;
  pruneStaleReportDrafts();
  try {
    const raw = window.localStorage.getItem(getReportDraftKey(scheduleId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredInspectionReportDraft;
    if (
      !parsed ||
      parsed.v !== 1 ||
      parsed.scheduleId !== scheduleId ||
      !parsed.data ||
      typeof parsed.updatedAt !== 'number'
    ) {
      return null;
    }
    if (Date.now() - parsed.updatedAt > DRAFT_MAX_AGE_MS) {
      window.localStorage.removeItem(getReportDraftKey(scheduleId));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveReportDraft(
  scheduleId: string,
  baseReportedAt: string,
  data: InspectionReportDraftData
): void {
  if (!scheduleId || typeof window === 'undefined') return;
  try {
    const payload: StoredInspectionReportDraft = {
      v: 1,
      scheduleId,
      updatedAt: Date.now(),
      baseReportedAt,
      data,
    };
    window.localStorage.setItem(getReportDraftKey(scheduleId), JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function clearReportDraft(scheduleId: string): void {
  if (!scheduleId || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getReportDraftKey(scheduleId));
  } catch {
    // ignore
  }
}

export function hasReportDraftData(scheduleId: string): boolean {
  return Boolean(loadReportDraft(scheduleId));
}

export function setActiveReportModalRecovery(
  source: ReportRecoverySource,
  scheduleId: string
): void {
  if (!scheduleId || typeof window === 'undefined') return;
  try {
    (window as any).__aksarasyncEditingReport = true;
    window.sessionStorage.setItem(
      ACTIVE_MODAL_SESSION_KEY,
      JSON.stringify({ source, scheduleId, ts: Date.now() })
    );
  } catch {
    // ignore
  }
}

export function getActiveReportModalRecovery(source: ReportRecoverySource): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_MODAL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      source?: string;
      scheduleId?: string;
      ts?: number;
    };
    if (
      !parsed ||
      parsed.source !== source ||
      !parsed.scheduleId ||
      typeof parsed.ts !== 'number'
    ) {
      return null;
    }
    if (Date.now() - parsed.ts > RECOVERY_MAX_AGE_MS) {
      window.sessionStorage.removeItem(ACTIVE_MODAL_SESSION_KEY);
      return null;
    }
    return parsed.scheduleId;
  } catch {
    return null;
  }
}

export function clearActiveReportModalRecovery(expectedSource?: ReportRecoverySource): void {
  if (typeof window === 'undefined') return;
  try {
    (window as any).__aksarasyncEditingReport = false;
    if (!expectedSource) {
      window.sessionStorage.removeItem(ACTIVE_MODAL_SESSION_KEY);
      return;
    }
    const raw = window.sessionStorage.getItem(ACTIVE_MODAL_SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { source?: string };
    if (!parsed?.source || parsed.source === expectedSource) {
      window.sessionStorage.removeItem(ACTIVE_MODAL_SESSION_KEY);
    }
  } catch {
    try {
      window.sessionStorage.removeItem(ACTIVE_MODAL_SESSION_KEY);
    } catch {
      // ignore
    }
  }
}
