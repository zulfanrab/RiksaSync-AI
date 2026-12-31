import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ClipboardCheck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Plus,
  Minus,
  Trash2,
  Copy,
  Check,
  Save,
  Loader2,
  Wrench,
  UserCheck,
  CalendarPlus,
  CornerDownRight,
  ChevronDown,
  ChevronUp,
  Link2,
  ExternalLink,
  FileText,
  Users,
  RotateCcw,
} from 'lucide-react';
import type {
  ConditionStatus,
  ExecutionOutcome,
  ExternalAttendeeItem,
  InspectionReport,
  InspectionUnitCheck,
  KendalaFollowupType,
  KendalaStatus,
  Manpower,
  ReportLinkItem,
  Schedule,
  Unit,
  UnitCheckStatus,
} from '../types';
import {
  KENDALA_FOLLOWUP_OPTIONS,
  KENDALA_STATUS_OPTIONS,
  inferFollowupType,
} from '../lib/kendalaEngine';
import {
  addDaysIso,
  buildExternalAttendeeSuggestions,
  buildInitialChecklist,
  formatSingleReportWhatsapp,
  getCustomAgendaLabel,
  getReportUiConfig,
  normalizeScheduleCategory,
  rememberExternalAttendees,
  sanitizeExternalAttendees,
  sanitizeReportLinks,
} from '../lib/inspectionReport';
import {
  buildRemainingUnitDescriptions,
  groupChecklistByBaseName,
} from '../lib/unitQuantity';
import { normalizeSafeUrl } from '../lib/meetingLinks';
import { toWibDate } from '../lib/dateUtils';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import {
  clearActiveReportModalRecovery,
  clearReportDraft,
  loadReportDraft,
  saveReportDraft,
  setActiveReportModalRecovery,
  type InspectionReportDraftData,
  type ReportRecoverySource,
} from '../lib/reportDraftStorage';

interface InspectionReportModalProps {
  isOpen: boolean;
  schedule: Schedule | null;
  allSchedules?: Schedule[];
  units: Unit[];
  manpowerList: Manpower[];
  activeUser?: string | null;
  recoverySource?: ReportRecoverySource;
  onClose: () => void;
  onSave: (
    scheduleId: string,
    report: InspectionReport,
    markScheduleCompleted: boolean,
    newEndDate?: string
  ) => Promise<void>;
  onCreateContinuation?: (
    sourceSchedule: Schedule,
    report: InspectionReport,
    remainingDescriptions: string[]
  ) => void;
}

const OUTCOME_OPTIONS: {
  id: ExecutionOutcome;
  label: string;
  activeCls: string;
}[] = [
  {
    id: 'Terlaksana Penuh',
    label: '✅ Terlaksana Penuh',
    activeCls: 'bg-emerald-600 text-white border-emerald-600 shadow-sm',
  },
  {
    id: 'Terlaksana Sebagian',
    label: '🟡 Terlaksana Sebagian',
    activeCls: 'bg-amber-500 text-white border-amber-500 shadow-sm',
  },
  {
    id: 'Tertunda',
    label: '🔴 Tertunda / Dijadwal Ulang',
    activeCls: 'bg-rose-600 text-white border-rose-600 shadow-sm',
  },
  {
    id: 'Belum Dilaporkan',
    label: '⏳ Belum Dilaporkan',
    activeCls: 'bg-slate-700 text-white border-slate-700 shadow-sm',
  },
];

export default function InspectionReportModal({
  isOpen,
  schedule,
  allSchedules = [],
  units,
  manpowerList,
  activeUser,
  recoverySource = 'calendar',
  onClose,
  onSave,
  onCreateContinuation,
}: InspectionReportModalProps) {
  const [executionStatus, setExecutionStatus] =
    useState<ExecutionOutcome>('Belum Dilaporkan');
  const [checklist, setChecklist] = useState<InspectionUnitCheck[]>([]);
  const [externalAttendees, setExternalAttendees] = useState<ExternalAttendeeItem[]>([]);
  const [attendeeNameInput, setAttendeeNameInput] = useState('');
  const [attendeeRoleInput, setAttendeeRoleInput] = useState('');
  const [showAttendeeDropdown, setShowAttendeeDropdown] = useState(false);
  const [highlightedSugIdx, setHighlightedSugIdx] = useState(-1);
  const [resultSummary, setResultSummary] = useState('');
  const [reportLinks, setReportLinks] = useState<ReportLinkItem[]>([]);
  const [showOptionalUnits, setShowOptionalUnits] = useState(false);
  const [constraints, setConstraints] = useState('');
  const [conditionStatus, setConditionStatus] =
    useState<ConditionStatus>('Menunggu Dicek');
  const [conditionNotes, setConditionNotes] = useState('');
  const [kendalaStatus, setKendalaStatus] = useState<KendalaStatus>('Belum');
  const [kendalaFollowupType, setKendalaFollowupType] =
    useState<KendalaFollowupType>('Perbaikan Teknis');
  const [kendalaStatusTouched, setKendalaStatusTouched] = useState(false);
  const [followupTouched, setFollowupTouched] = useState(false);
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitQty, setNewUnitQty] = useState(1);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [markCompleted, setMarkCompleted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [restoredDraftInfo, setRestoredDraftInfo] = useState<{
    updatedAt: number;
    serverIsNewer: boolean;
  } | null>(null);

  const initializedScheduleIdRef = useRef<string | null>(null);
  const baselineJsonRef = useRef<string>('');
  const skipDraftSaveRef = useRef(false);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestDraftCtxRef = useRef<{
    scheduleId: string;
    baseReportedAt: string;
    data: InspectionReportDraftData;
  } | null>(null);

  const buildBaselineData = useCallback(
    (target: Schedule): InspectionReportDraftData => {
      const existing = target.inspection_report;
      const initialOutcome = existing?.execution_status || 'Belum Dilaporkan';
      const initialList = buildInitialChecklist(target, units);
      const initialLinks = sanitizeReportLinks(existing?.links);
      const initialAttendees =
        normalizeScheduleCategory(target.agenda_type) !== 'Riksa Uji'
          ? sanitizeExternalAttendees(existing?.external_attendees)
          : [];
      const initialIssueHint = [
        existing?.constraints || '',
        ...initialList.filter(u => u.status === 'kendala').map(u => `${u.name} ${u.note || ''}`),
        existing?.ajay_notes || '',
      ].join(' ');
      return {
        executionStatus: initialOutcome,
        checklist: initialList,
        externalAttendees: initialAttendees,
        attendeeNameInput: '',
        attendeeRoleInput: '',
        resultSummary: existing?.result_summary || '',
        reportLinks: initialLinks,
        showOptionalUnits: initialList.length > 0,
        constraints: existing?.constraints || '',
        conditionStatus: existing?.ajay_status || 'Menunggu Dicek',
        conditionNotes: existing?.ajay_notes || '',
        kendalaStatus:
          existing?.kendala_status ||
          (existing?.ajay_status === 'Selesai'
            ? 'Selesai'
            : existing?.ajay_status === 'Sedang Dikondisikan'
              ? 'Proses'
              : 'Belum'),
        kendalaFollowupType:
          existing?.kendala_followup_type || inferFollowupType(initialIssueHint),
        kendalaStatusTouched: Boolean(existing?.kendala_status),
        followupTouched: Boolean(existing?.kendala_followup_type),
        markCompleted:
          target.status !== 'Completed' &&
          (initialOutcome === 'Terlaksana Penuh' ||
            initialOutcome === 'Belum Dilaporkan'),
      };
    },
    [units]
  );

  const applyDraftDataToState = useCallback((d: InspectionReportDraftData) => {
    setExecutionStatus(d.executionStatus);
    setChecklist(d.checklist);
    setExternalAttendees(d.externalAttendees);
    setAttendeeNameInput(d.attendeeNameInput || '');
    setAttendeeRoleInput(d.attendeeRoleInput || '');
    setShowAttendeeDropdown(false);
    setHighlightedSugIdx(-1);
    setResultSummary(d.resultSummary || '');
    setReportLinks(d.reportLinks || []);
    setShowOptionalUnits(Boolean(d.showOptionalUnits || (d.checklist && d.checklist.length > 0)));
    setConstraints(d.constraints || '');
    setConditionStatus(d.conditionStatus || 'Menunggu Dicek');
    setConditionNotes(d.conditionNotes || '');
    setKendalaStatus(d.kendalaStatus || 'Belum');
    setKendalaFollowupType(d.kendalaFollowupType || 'Perbaikan Teknis');
    setKendalaStatusTouched(Boolean(d.kendalaStatusTouched));
    setFollowupTouched(Boolean(d.followupTouched));
    setNewUnitName('');
    setNewUnitQty(1);
    setExpandedGroups({});
    setMarkCompleted(Boolean(d.markCompleted));
    setErrorMsg(null);
    setIsCopied(false);
  }, []);

  const flushDraftNow = useCallback(() => {
    if (skipDraftSaveRef.current) return;
    const ctx = latestDraftCtxRef.current;
    if (!ctx) return;
    try {
      const currentJson = JSON.stringify(ctx.data);
      if (currentJson === baselineJsonRef.current) {
        clearReportDraft(ctx.scheduleId);
      } else {
        saveReportDraft(ctx.scheduleId, ctx.baseReportedAt, ctx.data);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleUserClose = useCallback(() => {
    if (isSaving) return;
    flushDraftNow();
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    clearActiveReportModalRecovery(recoverySource);
    onClose();
  }, [isSaving, flushDraftNow, recoverySource, onClose]);

  const backdropProps = useBackdropDismiss(handleUserClose, !isSaving);

  // Inisialisasi HANYA 1x per sesi modal schedule.id agar sync latar belakang / pindah tab tidak pernah mereset ketikan user
  useEffect(() => {
    if (!isOpen || !schedule) {
      initializedScheduleIdRef.current = null;
      latestDraftCtxRef.current = null;
      setRestoredDraftInfo(null);
      if (typeof window !== 'undefined') {
        (window as any).__aksarasyncEditingReport = false;
      }
      return;
    }

    if (initializedScheduleIdRef.current === schedule.id) {
      return;
    }

    initializedScheduleIdRef.current = schedule.id;
    skipDraftSaveRef.current = false;

    const latestSchedule = allSchedules.find(s => s.id === schedule.id) || schedule;
    const baseline = buildBaselineData(latestSchedule);
    baselineJsonRef.current = JSON.stringify(baseline);

    const existingDraft = loadReportDraft(schedule.id);
    if (existingDraft) {
      const draftJson = JSON.stringify(existingDraft.data);
      if (draftJson !== baselineJsonRef.current) {
        applyDraftDataToState(existingDraft.data);
        const serverReportedAt = latestSchedule.inspection_report?.reported_at || '';
        setRestoredDraftInfo({
          updatedAt: existingDraft.updatedAt,
          serverIsNewer: Boolean(
            serverReportedAt &&
              existingDraft.baseReportedAt &&
              serverReportedAt > existingDraft.baseReportedAt
          ),
        });
      } else {
        clearReportDraft(schedule.id);
        applyDraftDataToState(baseline);
        setRestoredDraftInfo(null);
      }
    } else {
      applyDraftDataToState(baseline);
      setRestoredDraftInfo(null);
    }

    setActiveReportModalRecovery(recoverySource, schedule.id);
  }, [
    isOpen,
    schedule,
    allSchedules,
    recoverySource,
    buildBaselineData,
    applyDraftDataToState,
  ]);

  // Simpan draf otomatis secara ringan (debounce 350ms agar mengetik super mulus, plus flush instan saat pindah tab/app)
  useEffect(() => {
    if (!isOpen || !schedule || initializedScheduleIdRef.current !== schedule.id) return;
    if (skipDraftSaveRef.current) return;

    const currentSchedule = allSchedules.find(s => s.id === schedule.id) || schedule;
    latestDraftCtxRef.current = {
      scheduleId: schedule.id,
      baseReportedAt: currentSchedule.inspection_report?.reported_at || '',
      data: {
        executionStatus,
        checklist,
        externalAttendees,
        attendeeNameInput,
        attendeeRoleInput,
        resultSummary,
        reportLinks,
        showOptionalUnits,
        constraints,
        conditionStatus,
        conditionNotes,
        kendalaStatus,
        kendalaFollowupType,
        kendalaStatusTouched,
        followupTouched,
        markCompleted,
      },
    };

    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      flushDraftNow();
    }, 350);

    return () => {
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
    };
  }, [
    isOpen,
    schedule,
    allSchedules,
    executionStatus,
    checklist,
    externalAttendees,
    attendeeNameInput,
    attendeeRoleInput,
    resultSummary,
    reportLinks,
    showOptionalUnits,
    constraints,
    conditionStatus,
    conditionNotes,
    kendalaStatus,
    kendalaFollowupType,
    kendalaStatusTouched,
    followupTouched,
    markCompleted,
    flushDraftNow,
  ]);

  // Segera amankan ketikan saat user pindah tab browser / pindah ke WhatsApp / layar dikunci
  useEffect(() => {
    if (!isOpen || !schedule) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushDraftNow();
      }
    };
    const handlePageHide = () => {
      flushDraftNow();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [isOpen, schedule, flushDraftNow]);

  const liveSchedule = useMemo(() => {
    if (!schedule) return null;
    return allSchedules.find(s => s.id === schedule.id) || schedule;
  }, [allSchedules, schedule]);

  const handleResetToSaved = () => {
    if (!liveSchedule) return;
    clearReportDraft(liveSchedule.id);
    const baseline = buildBaselineData(liveSchedule);
    baselineJsonRef.current = JSON.stringify(baseline);
    applyDraftDataToState(baseline);
    setRestoredDraftInfo(null);
  };

  const stats = useMemo(() => {
    const total = checklist.length;
    const done = checklist.filter(u => u.status === 'selesai').length;
    const issues = checklist.filter(u => u.status === 'kendala').length;
    const remaining = Math.max(0, total - done);
    return { total, done, issues, remaining };
  }, [checklist]);

  const groupedUnits = useMemo(
    () => groupChecklistByBaseName(checklist),
    [checklist]
  );

  const remainingDescriptions = useMemo(
    () => buildRemainingUnitDescriptions(checklist),
    [checklist]
  );

  const isNonRiksaUji = Boolean(
    schedule && normalizeScheduleCategory(schedule.agenda_type) !== 'Riksa Uji'
  );

  const allAttendeeSuggestions = useMemo(() => {
    if (!schedule || !isNonRiksaUji) return [];
    return buildExternalAttendeeSuggestions(schedule, allSchedules, manpowerList);
  }, [schedule, isNonRiksaUji, allSchedules, manpowerList]);

  const availableAttendeeSuggestions = useMemo(() => {
    const addedSet = new Set(externalAttendees.map(a => a.name.trim().toLowerCase()));
    return allAttendeeSuggestions.filter(s => !addedSet.has(s.name.toLowerCase()));
  }, [allAttendeeSuggestions, externalAttendees]);

  const quickAttendeeSuggestions = useMemo(
    () => availableAttendeeSuggestions.filter(s => s.isSameClient).slice(0, 4),
    [availableAttendeeSuggestions]
  );

  const filteredAttendeeSuggestions = useMemo(() => {
    const q = attendeeNameInput.trim().toLowerCase();
    if (!q) return availableAttendeeSuggestions.slice(0, 6);
    return availableAttendeeSuggestions
      .filter(
        s =>
          s.name.toLowerCase().includes(q) ||
          (s.role || '').toLowerCase().includes(q) ||
          s.sourceLabel.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [availableAttendeeSuggestions, attendeeNameInput]);

  if (!isOpen || !schedule) return null;

  const syncOutcomeFromList = (next: InspectionUnitCheck[]) => {
    if (next.length === 0) return;
    const allDone = next.every(u => u.status === 'selesai');
    const anyDone = next.some(u => u.status === 'selesai');
    if (allDone) {
      setExecutionStatus('Terlaksana Penuh');
      if (schedule.status !== 'Completed') setMarkCompleted(true);
    } else if (executionStatus !== 'Tertunda' && anyDone) {
      setExecutionStatus('Terlaksana Sebagian');
      setMarkCompleted(false);
    }
  };

  const setUnitStatus = (id: string, status: UnitCheckStatus) => {
    setChecklist(prev => {
      const next = prev.map(u => (u.id === id ? { ...u, status } : u));
      syncOutcomeFromList(next);
      return next;
    });
  };

  const setUnitNote = (id: string, note: string) => {
    setChecklist(prev => prev.map(u => (u.id === id ? { ...u, note } : u)));
  };

  const adjustGroupDoneCount = (baseName: string, targetDone: number) => {
    setChecklist(prev => {
      const matchingIds = prev
        .filter(item => {
          const itemBase = item.name.replace(/\s+#\d+\s*$/, '').trim() || item.name;
          return itemBase === baseName;
        })
        .map(i => i.id);

      const clamped = Math.max(0, Math.min(matchingIds.length, targetDone));
      const doneSet = new Set(matchingIds.slice(0, clamped));
      const next = prev.map(item => {
        if (!matchingIds.includes(item.id)) return item;
        if (doneSet.has(item.id)) {
          return { ...item, status: 'selesai' as UnitCheckStatus };
        }
        return {
          ...item,
          status: (item.status === 'kendala' ? 'kendala' : 'belum') as UnitCheckStatus,
        };
      });
      syncOutcomeFromList(next);
      return next;
    });
  };

  const handleMarkAllDone = () => {
    setChecklist(prev => prev.map(u => ({ ...u, status: 'selesai' })));
    setExecutionStatus('Terlaksana Penuh');
    if (schedule.status !== 'Completed') setMarkCompleted(true);
  };

  const handleAddUnit = () => {
    const name = newUnitName.trim();
    if (!name) return;
    const qty = Math.max(1, Math.min(100, Math.round(newUnitQty) || 1));
    const ts = Date.now();
    const added: InspectionUnitCheck[] = [];
    if (qty === 1) {
      added.push({ id: `extra-${ts}`, name, status: 'belum', note: '' });
    } else {
      for (let i = 1; i <= qty; i++) {
        added.push({
          id: `extra-${ts}-${i}`,
          name: `${name} #${i}`,
          status: 'belum',
          note: '',
        });
      }
    }
    setChecklist(prev => [...prev, ...added]);
    setNewUnitName('');
    setNewUnitQty(1);
  };

  const handleRemoveUnit = (id: string) => {
    setChecklist(prev => prev.filter(u => u.id !== id));
  };

  const appendConstraintChip = (chip: string) => {
    setConstraints(prev => {
      const trimmed = prev.trim();
      if (!trimmed) return chip;
      if (trimmed.toLowerCase().includes(chip.toLowerCase())) return prev;
      return `${trimmed}\n${chip}`;
    });
  };

  const resolveValidatedLinks = (): { links: ReportLinkItem[]; error: string | null } => {
    const cleaned: ReportLinkItem[] = [];
    for (let i = 0; i < reportLinks.length; i++) {
      const label = (reportLinks[i].label || '').trim();
      const rawUrl = (reportLinks[i].url || '').trim();
      if (!label && !rawUrl) continue;
      if (!rawUrl) {
        return { links: [], error: `Alamat tautan #${i + 1} belum diisi.` };
      }
      const safe = normalizeSafeUrl(rawUrl);
      if (!safe) {
        return {
          links: [],
          error: `Alamat tautan #${i + 1} tidak valid. Gunakan format seperti https://...`,
        };
      }
      cleaned.push({ label, url: safe });
    }
    return { links: cleaned, error: null };
  };

  const handleAddLinkRow = () => {
    setReportLinks(prev => [...prev, { label: '', url: '' }]);
  };

  const handleUpdateLinkRow = (index: number, patch: Partial<ReportLinkItem>) => {
    setReportLinks(prev =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  };

  const handleRemoveLinkRow = (index: number) => {
    setReportLinks(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleAddExternalAttendee = (nameOverride?: string, roleOverride?: string) => {
    const name = (nameOverride ?? attendeeNameInput).trim();
    if (!name) return;
    const role = (roleOverride !== undefined ? roleOverride : attendeeRoleInput).trim();
    setExternalAttendees(prev =>
      sanitizeExternalAttendees([...prev, role ? { name, role } : { name }])
    );
    setAttendeeNameInput('');
    setAttendeeRoleInput('');
    setShowAttendeeDropdown(false);
    setHighlightedSugIdx(-1);
  };

  const handleRemoveExternalAttendee = (name: string) => {
    const target = name.trim().toLowerCase();
    setExternalAttendees(prev => prev.filter(a => a.name.trim().toLowerCase() !== target));
  };

  const getEffectiveExternalAttendees = (): ExternalAttendeeItem[] => {
    if (!isNonRiksaUji) return [];
    const pendingName = attendeeNameInput.trim();
    const pendingRole = attendeeRoleInput.trim();
    const combined = pendingName
      ? [...externalAttendees, pendingRole ? { name: pendingName, role: pendingRole } : { name: pendingName }]
      : externalAttendees;
    return sanitizeExternalAttendees(combined);
  };

  const resolveFinalOutcome = (): ExecutionOutcome => {
    if (executionStatus !== 'Belum Dilaporkan') return executionStatus;
    if (checklist.length > 0) {
      if (checklist.every(u => u.status === 'selesai')) return 'Terlaksana Penuh';
      if (checklist.some(u => u.status === 'selesai')) return 'Terlaksana Sebagian';
    }
    const hasLink = reportLinks.some(l => Boolean(l.url.trim()));
    const hasExternal = getEffectiveExternalAttendees().length > 0;
    if (
      markCompleted &&
      (resultSummary.trim() ||
        constraints.trim() ||
        conditionNotes.trim() ||
        conditionStatus !== 'Menunggu Dicek' ||
        hasLink ||
        hasExternal)
    ) {
      return 'Terlaksana Penuh';
    }
    return executionStatus;
  };

  const buildReportPayload = (
    outcomeOverride?: ExecutionOutcome,
    linksOverride?: ReportLinkItem[]
  ): InspectionReport => {
    const activeSched = liveSchedule || schedule;
    const existing = activeSched.inspection_report;
    const nowIso = new Date().toISOString();
    const todayIso = toWibDate(new Date());
    const userLabel = activeUser || 'Tim Lapangan';
    const finalOutcome = outcomeOverride || executionStatus;
    const conditionChanged =
      conditionStatus !== (existing?.ajay_status || 'Menunggu Dicek') ||
      conditionNotes.trim() !== (existing?.ajay_notes || '').trim();

    const category = normalizeScheduleCategory(schedule.agenda_type);
    const effectiveChecklist =
      category === 'Meeting' || category === 'Survey' ? [] : checklist;
    const effectiveLinks =
      linksOverride !== undefined ? linksOverride : sanitizeReportLinks(reportLinks);
    const effectiveExternalAttendees =
      category !== 'Riksa Uji' ? getEffectiveExternalAttendees() : undefined;

    const issueUnitsText = effectiveChecklist
      .filter(u => u.status === 'kendala')
      .map(u => `${u.name} ${u.note || ''}`)
      .join(' ');
    const hasIssueSignalNow =
      effectiveChecklist.some(u => u.status === 'kendala') ||
      Boolean(constraints.trim()) ||
      finalOutcome === 'Tertunda' ||
      Boolean(existing?.kendala_status);

    let resolvedKendalaStatus: KendalaStatus | undefined;
    let resolvedFollowupType: KendalaFollowupType | undefined;
    if (hasIssueSignalNow) {
      if (
        !kendalaStatusTouched &&
        finalOutcome === 'Terlaksana Penuh' &&
        !effectiveChecklist.some(u => u.status === 'kendala') &&
        !constraints.trim()
      ) {
        resolvedKendalaStatus = 'Selesai';
      } else {
        resolvedKendalaStatus = kendalaStatus;
      }
      resolvedFollowupType = followupTouched
        ? kendalaFollowupType
        : inferFollowupType(`${constraints.trim()} ${issueUnitsText} ${conditionNotes.trim()}`);
    }

    const prevLogs = Array.isArray(existing?.daily_logs) ? [...existing.daily_logs] : [];
    const doneNow = effectiveChecklist.filter(u => u.status === 'selesai').length;
    const totalNow = effectiveChecklist.length;
    const newLog = {
      date: todayIso,
      done_count: doneNow,
      total_count: totalNow,
      summary: `${finalOutcome}${totalNow > 0 ? ` (${doneNow}/${totalNow} Unit)` : ''}`,
      updated_by: userLabel,
      updated_at: nowIso,
    };
    const existingIdx = prevLogs.findIndex(l => l.date === todayIso);
    if (existingIdx >= 0) prevLogs[existingIdx] = newLog;
    else prevLogs.push(newLog);

    return {
      ...existing,
      execution_status: finalOutcome,
      units_checklist: effectiveChecklist,
      result_summary: resultSummary.trim(),
      ...(effectiveExternalAttendees !== undefined
        ? { external_attendees: effectiveExternalAttendees }
        : {}),
      links: effectiveLinks,
      constraints: constraints.trim(),
      ajay_status: conditionStatus,
      ajay_notes: conditionNotes.trim(),
      ...(resolvedKendalaStatus ? { kendala_status: resolvedKendalaStatus } : {}),
      ...(resolvedFollowupType ? { kendala_followup_type: resolvedFollowupType } : {}),
      reported_by: userLabel,
      reported_at: nowIso,
      conditioned_by: conditionChanged ? userLabel : existing?.conditioned_by,
      conditioned_at: conditionChanged ? nowIso : existing?.conditioned_at,
      daily_logs: prevLogs.slice(-14),
    };
  };

  const handleCopyWa = async () => {
    const { links, error } = resolveValidatedLinks();
    if (error) {
      setErrorMsg(error);
      return;
    }
    setErrorMsg(null);
    const text = formatSingleReportWhatsapp(
      schedule,
      manpowerList,
      units,
      buildReportPayload(resolveFinalOutcome(), links)
    );
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // fallback below
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.fontSize = '16px';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        // ignore
      }
    }
    if (ok) {
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    const { links, error } = resolveValidatedLinks();
    if (error) {
      setErrorMsg(error);
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const finalOutcome = resolveFinalOutcome();
      const payload = buildReportPayload(finalOutcome, links);
      if (isNonRiksaUji && payload.external_attendees && payload.external_attendees.length > 0) {
        rememberExternalAttendees(payload.external_attendees, schedule.client_name);
      }
      const shouldComplete =
        schedule.status !== 'Completed' &&
        markCompleted &&
        finalOutcome !== 'Tertunda';
      await onSave(schedule.id, payload, shouldComplete);
      skipDraftSaveRef.current = true;
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      clearReportDraft(schedule.id);
      clearActiveReportModalRecovery(recoverySource);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan catatan hasil kegiatan.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExtendOneDay = async () => {
    if (isSaving) return;
    const { links, error } = resolveValidatedLinks();
    if (error) {
      setErrorMsg(error);
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const baseEnd = schedule.end_date || schedule.start_date;
      const nextEnd = addDaysIso(baseEnd, 1);
      const finalOutcome =
        executionStatus === 'Belum Dilaporkan' ? 'Terlaksana Sebagian' : executionStatus;
      const payload = buildReportPayload(finalOutcome, links);
      if (isNonRiksaUji && payload.external_attendees && payload.external_attendees.length > 0) {
        rememberExternalAttendees(payload.external_attendees, schedule.client_name);
      }
      await onSave(schedule.id, payload, false, nextEnd);
      skipDraftSaveRef.current = true;
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      clearReportDraft(schedule.id);
      clearActiveReportModalRecovery(recoverySource);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memperpanjang tanggal jadwal.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLaunchContinuation = async () => {
    if (isSaving || !onCreateContinuation) return;
    const { links, error } = resolveValidatedLinks();
    if (error) {
      setErrorMsg(error);
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const finalOutcome =
        executionStatus === 'Belum Dilaporkan' ? 'Terlaksana Sebagian' : executionStatus;
      const payload = buildReportPayload(finalOutcome, links);
      if (isNonRiksaUji && payload.external_attendees && payload.external_attendees.length > 0) {
        rememberExternalAttendees(payload.external_attendees, schedule.client_name);
      }
      await onSave(schedule.id, payload, false);
      skipDraftSaveRef.current = true;
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      clearReportDraft(schedule.id);
      clearActiveReportModalRecovery(recoverySource);
      onClose();
      onCreateContinuation(schedule, payload, remainingDescriptions);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyiapkan jadwal lanjutan.');
    } finally {
      setIsSaving(false);
    }
  };

  const ui = getReportUiConfig(schedule.agenda_type);
  const agendaLabel = getCustomAgendaLabel(schedule);
  const statusOptions = ui.statusOptions.includes(conditionStatus)
    ? ui.statusOptions
    : [...ui.statusOptions, conditionStatus];

  const isUnitsVisible =
    ui.showUnitsMode === 'always' || (ui.showUnitsMode === 'optional' && showOptionalUnits);
  const nextDayCandidate = addDaysIso(schedule.end_date || schedule.start_date, 1);
  const showMultiDayFollowup =
    ui.showUnitsMode !== 'hidden' &&
    remainingDescriptions.length > 0 &&
    executionStatus !== 'Terlaksana Penuh';

  // Hitung nomor urut bagian secara dinamis sesuai bagian yang tampil
  let sectionNum = 1;
  const numOutcome = sectionNum++;
  const numExternalAttendees = isNonRiksaUji ? sectionNum++ : 0;
  const numSummary = ui.showUnitsMode !== 'always' ? sectionNum++ : 0;
  const numUnits = ui.showUnitsMode !== 'hidden' ? sectionNum++ : 0;
  const numConstraints = sectionNum++;
  const numLinks = sectionNum++;
  const numCondition = sectionNum++;

  const displaySchedule = liveSchedule || schedule;

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/65 sm:backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
      {...backdropProps}
    >
      <form
        onSubmit={handleSubmit}
        onClick={e => e.stopPropagation()}
        className="bg-white w-full sm:max-w-2xl max-h-[92vh] sm:rounded-2xl rounded-t-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-100 bg-slate-50/90 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-2 bg-emerald-100 text-emerald-700 rounded-xl border border-emerald-200 shrink-0">
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-slate-800 text-sm sm:text-base leading-tight">
                {ui.modalTitle}
              </h3>
              <p className="text-xs font-bold text-emerald-700 truncate mt-0.5">
                {displaySchedule.client_name}
              </p>
              <p className="text-[11px] text-slate-500 font-medium">
                {agendaLabel} · 📅 {displaySchedule.start_date}
                {displaySchedule.end_date && displaySchedule.end_date !== displaySchedule.start_date
                  ? ` s.d. ${displaySchedule.end_date}`
                  : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={handleUserClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {restoredDraftInfo && (
            <div
              className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                restoredDraftInfo.serverIsNewer
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <div className="min-w-0 flex-1">
                <span className="font-extrabold block">
                  {restoredDraftInfo.serverIsNewer
                    ? 'Draf ketikan lokal dipulihkan (ada pembaruan terbaru di server)'
                    : 'Draf ketikan tersimpan otomatis dipulihkan'}
                </span>
                <span className="text-[11px] opacity-80 block">
                  Aman saat berpindah tab/aplikasi sebelum menekan Simpan Catatan.
                </span>
              </div>
              <button
                type="button"
                onClick={handleResetToSaved}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Muat Data Tersimpan</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
              {errorMsg}
            </div>
          )}

          {/* Status Keterlaksanaan */}
          <div className="space-y-2">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block">
              {numOutcome}. Status Keterlaksanaan Kegiatan
            </label>
            <div className="grid grid-cols-2 gap-2">
              {OUTCOME_OPTIONS.map(opt => {
                const active = executionStatus === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setExecutionStatus(opt.id);
                      if (schedule.status !== 'Completed') {
                        setMarkCompleted(opt.id === 'Terlaksana Penuh');
                      }
                    }}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-bold text-left transition-all cursor-pointer active:scale-98 ${
                      active
                        ? opt.activeCls
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {schedule.status !== 'Completed' && executionStatus !== 'Tertunda' && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 cursor-pointer w-full">
                <input
                  type="checkbox"
                  checked={markCompleted}
                  onChange={e => setMarkCompleted(e.target.checked)}
                  className="rounded text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                />
                <span>
                  {executionStatus === 'Terlaksana Sebagian'
                    ? 'Tandai jadwal ini Selesai (centang hanya jika tidak dilanjut di hari lain)'
                    : 'Otomatis tandai jadwal ini menjadi Selesai saat disimpan'}
                </span>
              </label>
            )}
          </div>

          {/* Pihak Eksternal yang Menghadiri (Opsional, khusus kegiatan Non-Riksa Uji + Autofill) */}
          {isNonRiksaUji && (
            <div className="space-y-2.5 bg-slate-50/70 border border-slate-200 rounded-2xl p-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{numExternalAttendees}. Pihak Eksternal yang Menghadiri (Opsional)</span>
                </label>
                {externalAttendees.length > 0 && (
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    {externalAttendees.length} orang
                  </span>
                )}
              </div>

              {externalAttendees.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {externalAttendees.map(att => (
                    <span
                      key={att.name.toLowerCase()}
                      className="inline-flex items-center gap-1.5 bg-white border border-emerald-200 text-slate-800 rounded-xl px-2.5 py-1 text-xs shadow-2xs"
                    >
                      <span className="font-bold">{att.name}</span>
                      {att.role && (
                        <span className="text-[10.5px] text-slate-500 font-medium">
                          · {att.role}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveExternalAttendee(att.name)}
                        className="p-0.5 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                        title={`Hapus ${att.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    type="text"
                    value={attendeeNameInput}
                    onFocus={() => {
                      setShowAttendeeDropdown(true);
                      setHighlightedSugIdx(-1);
                    }}
                    onBlur={() => {
                      setTimeout(() => setShowAttendeeDropdown(false), 160);
                    }}
                    onChange={e => {
                      setAttendeeNameInput(e.target.value);
                      setShowAttendeeDropdown(true);
                      setHighlightedSugIdx(-1);
                    }}
                    onKeyDown={e => {
                      if (e.key === 'ArrowDown' && filteredAttendeeSuggestions.length > 0) {
                        e.preventDefault();
                        setShowAttendeeDropdown(true);
                        setHighlightedSugIdx(prev =>
                          prev < filteredAttendeeSuggestions.length - 1 ? prev + 1 : 0
                        );
                      } else if (e.key === 'ArrowUp' && filteredAttendeeSuggestions.length > 0) {
                        e.preventDefault();
                        setHighlightedSugIdx(prev =>
                          prev > 0 ? prev - 1 : filteredAttendeeSuggestions.length - 1
                        );
                      } else if (e.key === 'Escape') {
                        setShowAttendeeDropdown(false);
                        setHighlightedSugIdx(-1);
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (
                          showAttendeeDropdown &&
                          highlightedSugIdx >= 0 &&
                          filteredAttendeeSuggestions[highlightedSugIdx]
                        ) {
                          const picked = filteredAttendeeSuggestions[highlightedSugIdx];
                          handleAddExternalAttendee(
                            picked.name,
                            attendeeRoleInput.trim() || picked.role || ''
                          );
                        } else if (attendeeNameInput.trim()) {
                          handleAddExternalAttendee();
                        }
                      }
                    }}
                    placeholder="Nama pihak eksternal (ketik untuk autofill)..."
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-emerald-500 font-medium"
                  />

                  {showAttendeeDropdown && filteredAttendeeSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden max-h-52 overflow-y-auto">
                      <div className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                        Saran Autofill (Klik untuk Tambah)
                      </div>
                      {filteredAttendeeSuggestions.map((sug, idx) => (
                        <button
                          key={`${sug.name.toLowerCase()}-${idx}`}
                          type="button"
                          onMouseDown={e => {
                            e.preventDefault();
                            handleAddExternalAttendee(
                              sug.name,
                              attendeeRoleInput.trim() || sug.role || ''
                            );
                          }}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                            idx === highlightedSugIdx
                              ? 'bg-emerald-50 text-emerald-900'
                              : 'hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="font-bold block truncate">{sug.name}</span>
                            {sug.role && (
                              <span className="text-[10.5px] text-slate-500 block truncate">
                                {sug.role}
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-md border shrink-0 ${
                              sug.isSameClient
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-50 text-slate-500 border-slate-200'
                            }`}
                          >
                            {sug.sourceLabel}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <input
                  type="text"
                  value={attendeeRoleInput}
                  onChange={e => setAttendeeRoleInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (attendeeNameInput.trim()) handleAddExternalAttendee();
                    }
                  }}
                  placeholder="Jabatan / Instansi (opsional)"
                  className="sm:w-48 bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-emerald-500 font-medium"
                />

                <button
                  type="button"
                  onClick={() => handleAddExternalAttendee()}
                  disabled={!attendeeNameInput.trim()}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah
                </button>
              </div>

              {quickAttendeeSuggestions.length > 0 && (
                <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
                  <span className="text-[10px] font-bold text-slate-400">Saran cepat:</span>
                  {quickAttendeeSuggestions.map(sug => (
                    <button
                      key={sug.name.toLowerCase()}
                      type="button"
                      onClick={() => handleAddExternalAttendee(sug.name, sug.role || '')}
                      className="text-[10.5px] font-semibold px-2.5 py-1 rounded-full bg-white hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 hover:border-emerald-300 text-slate-700 cursor-pointer transition-colors"
                    >
                      + {sug.name}
                      {sug.role ? ` (${sug.role})` : ''}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Ringkasan Hasil (untuk Meeting, Survey, dan Kegiatan Lainnya) */}
          {ui.showUnitsMode !== 'always' && (
            <div className="space-y-2">
              <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-emerald-600" />
                <span>{numSummary}. {ui.summaryLabel}</span>
              </label>
              <textarea
                rows={4}
                value={resultSummary}
                onChange={e => setResultSummary(e.target.value)}
                placeholder={ui.summaryPlaceholder}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-emerald-500 resize-y font-medium leading-relaxed"
              />
            </div>
          )}

          {/* Daftar Unit: wajib tampil untuk Riksa Uji, opsional dropdown untuk Lainnya, disembunyikan untuk Meeting/Survey */}
          {ui.showUnitsMode !== 'hidden' && (
          <div className="space-y-2.5 bg-slate-50/70 p-3.5 rounded-2xl border border-slate-200">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                  <Wrench className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    {numUnits}. {ui.showUnitsMode === 'optional' ? 'Daftar Unit / Item (Opsional)' : 'Progres Unit yang Diperiksa'}
                  </span>
                </label>
                <p className="text-[10px] text-slate-500 font-medium">
                  {stats.total > 0
                    ? `${stats.done}/${stats.total} unit selesai${stats.remaining > 0 ? ` · Sisa ${stats.remaining} unit` : ''}${stats.issues > 0 ? ` · ${stats.issues} kendala` : ''}`
                    : ui.showUnitsMode === 'optional'
                      ? 'Biarkan tertutup bila kegiatan ini tidak melibatkan pemeriksaan unit'
                      : 'Belum ada unit tercatat di jadwal — tambahkan di bawah jika perlu'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {isUnitsVisible && checklist.length > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllDone}
                    className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer active:scale-95"
                  >
                    ✓ Tandai Semua Selesai
                  </button>
                )}
                {ui.showUnitsMode === 'optional' && (
                  <button
                    type="button"
                    onClick={() => setShowOptionalUnits(prev => !prev)}
                    className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    {showOptionalUnits ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" /> Tutup
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" /> Buka
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {isUnitsVisible && (
              <>

            {groupedUnits.length > 0 && (
              <div className="space-y-2.5">
                {groupedUnits.map(group => {
                  const total = group.items.length;
                  const isMulti = total > 1;
                  const isExpanded =
                    !isMulti ||
                    expandedGroups[group.baseName] === true ||
                    total <= 5 ||
                    group.issues > 0;

                  return (
                    <div
                      key={group.baseName}
                      className={`rounded-xl border bg-white p-2.5 space-y-2 ${
                        group.done === total
                          ? 'border-emerald-200'
                          : group.issues > 0
                            ? 'border-amber-300 bg-amber-50/15'
                            : 'border-slate-200'
                      }`}
                    >
                      {isMulti && (
                        <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 pb-2">
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-slate-800 truncate">
                              {group.baseName}
                            </p>
                            <p className="text-[10px] font-semibold text-slate-500">
                              <span className="text-emerald-700 font-bold">{group.done}/{total}</span> selesai
                              {group.pending + group.issues > 0 && (
                                <span className="text-amber-700"> · Sisa {group.pending + group.issues} unit</span>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => adjustGroupDoneCount(group.baseName, group.done - 1)}
                              disabled={group.done <= 0}
                              className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                              title="Kurangi jumlah selesai"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="text-xs font-mono font-black px-2 text-slate-800">
                              {group.done}/{total}
                            </span>
                            <button
                              type="button"
                              onClick={() => adjustGroupDoneCount(group.baseName, group.done + 1)}
                              disabled={group.done >= total}
                              className="p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 disabled:opacity-40 cursor-pointer"
                              title="Tambah 1 unit selesai"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedGroups(prev => ({
                                  ...prev,
                                  [group.baseName]: !isExpanded,
                                }))
                              }
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
                              title={isExpanded ? 'Sembunyikan rincian unit' : 'Lihat rincian per unit'}
                            >
                              {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>
                      )}

                      {isExpanded && (
                        <div className="space-y-2">
                          {group.items.map(u => (
                            <div
                              key={u.id}
                              className={`p-2 rounded-lg border space-y-1.5 ${
                                u.status === 'selesai'
                                  ? 'border-emerald-200 bg-emerald-50/25'
                                  : u.status === 'kendala'
                                    ? 'border-amber-300 bg-amber-50/30'
                                    : 'border-slate-200 bg-slate-50/40'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-xs font-bold text-slate-800 leading-snug">
                                  {u.name}
                                </span>
                                {u.id.startsWith('extra-') && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveUnit(u.id)}
                                    className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                                    title="Hapus unit tambahan"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>

                              <div className="grid grid-cols-3 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setUnitStatus(u.id, 'selesai')}
                                  className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                                    u.status === 'selesai'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                                  }`}
                                >
                                  <CheckCircle2 className="h-3 w-3" /> Selesai
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setUnitStatus(u.id, 'belum')}
                                  className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                                    u.status === 'belum'
                                      ? 'bg-slate-700 text-white border-slate-700'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  <Clock className="h-3 w-3" /> Belum
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setUnitStatus(u.id, 'kendala')}
                                  className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                                    u.status === 'kendala'
                                      ? 'bg-amber-500 text-white border-amber-500'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-amber-50'
                                  }`}
                                >
                                  <AlertTriangle className="h-3 w-3" /> Kendala
                                </button>
                              </div>

                              <input
                                type="text"
                                value={u.note || ''}
                                onChange={e => setUnitNote(u.id, e.target.value)}
                                placeholder="Catatan singkat unit ini (opsional)"
                                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-base sm:text-[11px] text-slate-700 focus:outline-none focus:border-emerald-500"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Add Extra Unit + Qty */}
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={newUnitName}
                onChange={e => setNewUnitName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddUnit();
                  }
                }}
                placeholder="Tambah unit tambahan di lokasi..."
                className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
              />
              <div className="flex items-center bg-white border border-slate-200 rounded-xl px-2 gap-1 shrink-0">
                <span className="text-[9px] font-extrabold text-slate-400 uppercase">Qty</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={newUnitQty}
                  onChange={e => setNewUnitQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-10 text-center text-base sm:text-xs font-extrabold text-slate-800 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleAddUnit}
                disabled={!newUnitName.trim()}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah
              </button>
            </div>
              </>
            )}
          </div>
          )}

          {/* Aksi Lanjut Hari Berikutnya jika masih ada sisa unit belum selesai */}
          {showMultiDayFollowup && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2.5">
              <div>
                <p className="text-xs font-extrabold text-amber-900">
                  Masih ada {stats.remaining} unit belum selesai ({remainingDescriptions.join(', ')})
                </p>
                <p className="text-[11px] text-amber-800 font-medium mt-0.5">
                  Jika dilanjutkan besok ({nextDayCandidate}), pilih sesuai kondisi tim:
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleExtendOneDay().catch(() => {})}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-amber-100/70 border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer"
                >
                  <CalendarPlus className="h-3.5 w-3.5 text-amber-700" />
                  <span>+ Perpanjang ke {nextDayCandidate} (Tim Sama)</span>
                </button>
                {onCreateContinuation && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleLaunchContinuation().catch(() => {})}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shadow-xs"
                  >
                    <CornerDownRight className="h-3.5 w-3.5" />
                    <span>Buat Jadwal Lanjutan (Sisa Unit)</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Kendala & Catatan */}
          <div className="space-y-2">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block">
              {numConstraints}. {ui.constraintsLabel}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ui.constraintChips.map(chip => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => appendConstraintChip(chip)}
                  className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-slate-100 hover:bg-amber-50 hover:text-amber-800 border border-slate-200 hover:border-amber-300 text-slate-600 cursor-pointer transition-colors"
                >
                  + {chip}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={constraints}
              onChange={e => {
                const val = e.target.value;
                setConstraints(val);
                if (!followupTouched && val.trim()) {
                  const issueTxt = checklist
                    .filter(u => u.status === 'kendala')
                    .map(u => `${u.name} ${u.note || ''}`)
                    .join(' ');
                  setKendalaFollowupType(inferFollowupType(`${val} ${issueTxt}`));
                }
              }}
              placeholder={ui.constraintsPlaceholder}
              className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-emerald-500 resize-y font-medium"
            />

            {/* Sinkronisasi Otomatis ke Database Kendala & Revisi */}
            {(stats.issues > 0 ||
              Boolean(constraints.trim()) ||
              executionStatus === 'Tertunda' ||
              Boolean(displaySchedule.inspection_report?.kendala_status)) && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-extrabold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                    Sinkron ke Database Kendala &amp; Revisi
                  </span>
                  <span className="text-[10px] font-bold bg-white/90 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                    Otomatis Tersambung
                  </span>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-amber-800/80 uppercase tracking-wider block">
                    Jenis Tindak Lanjut
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {KENDALA_FOLLOWUP_OPTIONS.map(opt => {
                      const active = kendalaFollowupType === opt.type;
                      return (
                        <button
                          key={opt.type}
                          type="button"
                          onClick={() => {
                            setKendalaFollowupType(opt.type);
                            setFollowupTouched(true);
                          }}
                          className={`text-[10.5px] font-bold px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
                            active
                              ? 'bg-slate-800 text-white border-slate-800 shadow-2xs'
                              : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100/60'
                          }`}
                        >
                          {opt.icon} {opt.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-amber-800/80 uppercase tracking-wider block">
                    Status Kendala
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {KENDALA_STATUS_OPTIONS.map(st => {
                      const active = kendalaStatus === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            setKendalaStatus(st.id);
                            setKendalaStatusTouched(true);
                          }}
                          className={`text-[11px] font-bold py-1.5 px-2 rounded-lg border transition-all cursor-pointer flex items-center justify-center gap-1 ${
                            active
                              ? st.activeBtnCls
                              : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100/50'
                          }`}
                        >
                          <span>{st.emoji}</span>
                          <span>{st.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Tautan Lampiran (opsional, bisa lebih dari 1) */}
          <div className="space-y-2.5 bg-slate-50/70 border border-slate-200 rounded-2xl p-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5 text-sky-600" />
                <span>{numLinks}. Tautan Lampiran (Opsional)</span>
              </label>
              <button
                type="button"
                onClick={handleAddLinkRow}
                className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white hover:bg-sky-50 text-sky-700 border border-sky-200 flex items-center gap-1 cursor-pointer active:scale-95"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah Link
              </button>
            </div>

            {reportLinks.length === 0 ? (
              <p className="text-[11px] text-slate-500 font-medium">
                Belum ada tautan ditambahkan ({ui.linkPlaceholder}).
              </p>
            ) : (
              <div className="space-y-2">
                {reportLinks.map((link, idx) => {
                  const previewUrl = normalizeSafeUrl(link.url);
                  return (
                    <div
                      key={idx}
                      className="flex flex-col sm:flex-row gap-2 bg-white border border-slate-200 rounded-xl p-2.5"
                    >
                      <input
                        type="text"
                        value={link.label}
                        onChange={e => handleUpdateLinkRow(idx, { label: e.target.value })}
                        placeholder={`Judul link #${idx + 1} (opsional)`}
                        className="sm:w-44 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-sky-500 font-medium"
                      />
                      <div className="flex-1 flex items-center gap-1.5 min-w-0">
                        <input
                          type="text"
                          value={link.url}
                          onChange={e => handleUpdateLinkRow(idx, { url: e.target.value })}
                          placeholder="https://drive.google.com/..."
                          className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-sky-500 font-medium"
                        />
                        {previewUrl && (
                          <a
                            href={previewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 shrink-0"
                            title="Buka tautan"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveLinkRow(idx)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 cursor-pointer shrink-0"
                          title="Hapus tautan"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Pengondisian */}
          <div className="space-y-2.5 bg-indigo-50/50 border border-indigo-200 rounded-2xl p-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-[11px] font-extrabold text-indigo-800 uppercase tracking-wider flex items-center gap-1.5">
                <UserCheck className="h-3.5 w-3.5 text-indigo-600" />
                <span>{numCondition}. Pengondisian</span>
              </label>
              <span className="text-[10px] font-semibold text-indigo-600">
                Terbuka untuk seluruh tim
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {statusOptions.map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setConditionStatus(st);
                    if (!kendalaStatusTouched) {
                      if (st === 'Selesai') setKendalaStatus('Selesai');
                      else if (st === 'Sedang Dikondisikan') setKendalaStatus('Proses');
                    }
                  }}
                  className={`text-[11px] font-bold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer ${
                    conditionStatus === st
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                      : 'bg-white text-slate-700 border-indigo-100 hover:bg-indigo-50'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <textarea
              rows={2}
              value={conditionNotes}
              onChange={e => setConditionNotes(e.target.value)}
              placeholder={ui.notesPlaceholder}
              className="w-full bg-white border border-indigo-200 rounded-xl px-3 py-2 text-base sm:text-xs text-slate-800 focus:outline-none focus:border-indigo-500 resize-y font-medium"
            />

            {displaySchedule.inspection_report?.reported_by && (
              <p className="text-[10px] text-slate-500 font-medium">
                Terakhir dilaporkan oleh{' '}
                <strong>{displaySchedule.inspection_report.reported_by}</strong>
                {displaySchedule.inspection_report.conditioned_by
                  ? ` · Dikondisikan oleh ${displaySchedule.inspection_report.conditioned_by}`
                  : ''}
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3.5 sm:px-5 border-t border-slate-100 bg-slate-50 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleCopyWa}
            className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold cursor-pointer active:scale-95"
          >
            {isCopied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700" />
                <span>Tersalin ke WA!</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Salin WA Hasil Ini</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleUserClose}
              className="flex-1 sm:flex-initial px-4 py-2.5 sm:py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Tutup
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-5 py-2.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold shadow-md cursor-pointer active:scale-95"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" />
                  <span>Simpan Catatan</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
