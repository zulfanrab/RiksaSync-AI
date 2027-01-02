/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  Calendar,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Copy,
  FileDown,
  FileSpreadsheet,
  FileText,
  Flag,
  FlaskConical,
  Kanban,
  Landmark,
  ListChecks,
  MessageSquare,
  Plus,
  Search,
  Table2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type {
  InspectionReport,
  KendalaFollowupType,
  KendalaObjectCode,
  KendalaPriority,
  KendalaRecord,
  KendalaStatus,
  Manpower,
  Schedule,
  Unit,
} from '../types';
import {
  KENDALA_FOLLOWUP_OPTIONS,
  KENDALA_OBJECT_OPTIONS,
  KENDALA_STATUS_OPTIONS,
  buildCompanyKendalaSummary,
  buildFollowupBreakdown,
  computeKendalaAging,
  computeKendalaProgress,
  createChecklistFromTemplate,
  formatKendalaUnitPill,
  formatKendalaWhatsappRecap,
  formatShortIndoDate,
  getKendalaFollowupOption,
  getKendalaObjectOption,
  getKendalaStatusOption,
  inferFollowupType,
} from '../lib/kendalaEngine';
import { isInternalManpower } from '../lib/manpowerFilter';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { getActiveReportModalRecovery } from '../lib/reportDraftStorage';
import { toWibDate } from '../lib/dateUtils';
import InspectionReportModal from './InspectionReportModal';
import KendalaDetailDrawer from './kendala/KendalaDetailDrawer';
import KendalaExportPdfModal from './kendala/KendalaExportPdfModal';

interface KendalaModuleProps {
  records: KendalaRecord[];
  schedules: Schedule[];
  units: Unit[];
  manpowerList: Manpower[];
  clients: {
    id: string;
    client_name: string;
    pic_name: string;
    pic_phone: string;
    client_address?: string;
  }[];
  activeUser?: string | null;
  onUpsertKendala: (record: KendalaRecord) => Promise<void>;
  onDeleteKendala: (record: KendalaRecord) => Promise<void>;
  onScheduleFollowup: (record: KendalaRecord) => void;
  onSaveInspectionReport: (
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
}

type StatusFilter = 'ALL' | 'AKTIF' | 'FOLLOWUP' | 'PRIORITAS' | KendalaStatus;
type ViewMode = 'table' | 'board' | 'company';
type SortMode = 'status_priority' | 'latest_update' | 'oldest_stale' | 'nearest_target' | 'client_az';

function FollowupIcon({ type, className = 'h-3.5 w-3.5' }: { type: KendalaFollowupType; className?: string }) {
  switch (type) {
    case 'Perbaikan Teknis':
      return <Wrench className={className} />;
    case 'Data & Laporan':
      return <FileText className={className} />;
    case 'Uji / Ukur Ulang':
      return <FlaskConical className={className} />;
    case 'Menghadap Spesialis':
      return <Landmark className={className} />;
    default:
      return <MessageSquare className={className} />;
  }
}

export default function KendalaModule({
  records,
  schedules,
  units,
  manpowerList,
  clients,
  activeUser,
  onUpsertKendala,
  onDeleteKendala,
  onScheduleFollowup,
  onSaveInspectionReport,
  onCreateContinuationSchedule,
}: KendalaModuleProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('AKTIF');
  const [objectFilter, setObjectFilter] = useState<'ALL' | 'NON_UNIT' | KendalaObjectCode>('ALL');
  const [followupFilter, setFollowupFilter] = useState<'ALL' | KendalaFollowupType>('ALL');
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>('status_priority');
  const [showAnalytics, setShowAnalytics] = useState(false);

  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [copiedWa, setCopiedWa] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  // Detail & Progress Slide-Over Drawer
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [expandedTextIds, setExpandedTextIds] = useState<Record<string, boolean>>({});
  const toggleRowText = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedTextIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Buka InspectionReportModal langsung dari drawer/baris kendala
  const [reportModalSchedule, setReportModalSchedule] = useState<Schedule | null>(null);
  const didRecoverReportRef = useRef(false);

  // Pulihkan modal Hasil Riksa / Kegiatan bila browser HP sempat reload saat pindah tab/aplikasi
  useEffect(() => {
    if (didRecoverReportRef.current || schedules.length === 0) return;
    didRecoverReportRef.current = true;
    const pendingId = getActiveReportModalRecovery('kendala');
    if (!pendingId) return;
    const target = schedules.find(s => s.id === pendingId);
    if (target) {
      setReportModalSchedule(target);
    }
  }, [schedules]);

  // Create / Edit Modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<KendalaRecord | null>(null);
  const [formClientName, setFormClientName] = useState('');
  const [showClientSuggest, setShowClientSuggest] = useState(false);
  const [formObject, setFormObject] = useState<KendalaObjectCode>('Petir');
  const [formUnitLabel, setFormUnitLabel] = useState('');
  const [formAffectedUnits, setFormAffectedUnits] = useState<string>('');
  const [formTotalUnits, setFormTotalUnits] = useState<string>('');
  const [formFollowupType, setFormFollowupType] = useState<KendalaFollowupType>('Perbaikan Teknis');
  const [formFollowupTouched, setFormFollowupTouched] = useState(false);
  const [formStatus, setFormStatus] = useState<KendalaStatus>('Belum');
  const [formPriority, setFormPriority] = useState<KendalaPriority>('Normal');
  const [formTargetDate, setFormTargetDate] = useState('');
  const [formNextAction, setFormNextAction] = useState('');
  const [formAutoChecklist, setFormAutoChecklist] = useState(true);
  const [formIssue, setFormIssue] = useState('');
  const [formProgress, setFormProgress] = useState('');
  const [formPicIds, setFormPicIds] = useState<string[]>([]);
  const [formScheduleId, setFormScheduleId] = useState('');
  const [isSavingForm, setIsSavingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const formBackdrop = useBackdropDismiss(() => {
    if (!isSavingForm) setIsFormOpen(false);
  }, isFormOpen && !isSavingForm);

  const todayIso = useMemo(() => toWibDate(new Date()), []);

  const showToast = (text: string, tone: 'ok' | 'err' = 'ok') => {
    setToastMsg({ text, tone });
    setTimeout(() => {
      setToastMsg(prev => (prev?.text === text ? null : prev));
    }, 3200);
  };

  // Strict Internal Only untuk pemilihan PIC
  const internalManpower = useMemo(
    () =>
      manpowerList
        .filter(m => isInternalManpower(m, { requireActive: true }))
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [manpowerList]
  );

  const mpNameById = useMemo(() => {
    const map = new Map<string, string>();
    manpowerList.forEach(m => map.set(m.id, m.name));
    return map;
  }, [manpowerList]);

  const scheduleById = useMemo(() => {
    const map = new Map<string, Schedule>();
    schedules.forEach(s => map.set(s.id, s));
    return map;
  }, [schedules]);

  const selectedRecord = useMemo(
    () => (selectedRecordId ? records.find(r => r.id === selectedRecordId) || null : null),
    [records, selectedRecordId]
  );

  // Statistik Eksekutif KPI
  const kpi = useMemo(() => {
    const total = records.length;
    const belum = records.filter(r => r.status === 'Belum').length;
    const proses = records.filter(r => r.status === 'Proses').length;
    const selesai = records.filter(r => r.status === 'Selesai').length;
    const aktif = belum + proses;
    const priorityActive = records.filter(
      r => r.status !== 'Selesai' && r.priority === 'Tinggi'
    ).length;
    const followupNeeded = records.filter(
      r => r.status !== 'Selesai' && computeKendalaAging(r, todayIso).needsFollowup
    ).length;
    const activeClients = new Set(
      records
        .filter(r => r.status !== 'Selesai')
        .map(r => (r.client_name || '').trim().toLowerCase())
        .filter(Boolean)
    ).size;
    const pct = total > 0 ? Math.round((selesai / total) * 100) : 0;
    const prosesPct = total > 0 ? Math.round((proses / total) * 100) : 0;
    return {
      total,
      belum,
      proses,
      selesai,
      aktif,
      priorityActive,
      followupNeeded,
      activeClients,
      pct,
      prosesPct,
    };
  }, [records, todayIso]);

  const followupBreakdown = useMemo(() => buildFollowupBreakdown(records), [records]);

  const objectCounts = useMemo(() => {
    const map = new Map<string, number>();
    records.forEach(r => {
      map.set(r.object_category, (map.get(r.object_category) || 0) + 1);
    });
    return map;
  }, [records]);

  const companySummary = useMemo(() => buildCompanyKendalaSummary(records), [records]);

  const staleCountByCompany = useMemo(() => {
    const map = new Map<string, number>();
    records.forEach(r => {
      if (r.status === 'Selesai') return;
      if (computeKendalaAging(r, todayIso).needsFollowup) {
        const key = (r.client_name || '').trim().toLowerCase();
        map.set(key, (map.get(key) || 0) + 1);
      }
    });
    return map;
  }, [records, todayIso]);

  const companySuggestions = useMemo(() => {
    const q = formClientName.trim().toLowerCase();
    const seen = new Set<string>();
    const names: string[] = [];
    const pushName = (raw?: string) => {
      const clean = (raw || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      if (q && !key.includes(q)) return;
      seen.add(key);
      names.push(clean);
    };
    clients.forEach(c => pushName(c.client_name));
    schedules.forEach(s => pushName(s.client_name));
    records.forEach(r => pushName(r.client_name));
    return names.sort((a, b) => a.localeCompare(b, 'id')).slice(0, 8);
  }, [formClientName, clients, schedules, records]);

  const matchingClientSchedules = useMemo(() => {
    const key = formClientName.trim().toLowerCase();
    if (!key) return [];
    return schedules
      .filter(s => s.status !== 'Cancelled' && (s.client_name || '').trim().toLowerCase().includes(key))
      .sort((a, b) => b.start_date.localeCompare(a.start_date))
      .slice(0, 8);
  }, [formClientName, schedules]);

  // Filter & Sorting
  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = records.filter(r => {
      if (selectedCompanyFilter && r.client_name.trim().toLowerCase() !== selectedCompanyFilter) {
        return false;
      }
      if (viewMode !== 'board') {
        if (statusFilter === 'AKTIF' && r.status === 'Selesai') return false;
        if (statusFilter === 'FOLLOWUP') {
          if (r.status === 'Selesai' || !computeKendalaAging(r, todayIso).needsFollowup) return false;
        }
        if (statusFilter === 'PRIORITAS') {
          if (r.status === 'Selesai' || r.priority !== 'Tinggi') return false;
        }
        if (
          statusFilter === 'Belum' ||
          statusFilter === 'Proses' ||
          statusFilter === 'Selesai'
        ) {
          if (r.status !== statusFilter) return false;
        }
      }
      if (objectFilter === 'NON_UNIT') {
        if (!['Survey', 'Meeting', 'Umum'].includes(r.object_category)) return false;
      } else if (objectFilter !== 'ALL' && r.object_category !== objectFilter) {
        return false;
      }
      if (followupFilter !== 'ALL' && r.followup_type !== followupFilter) return false;
      if (q) {
        const picNames = (r.pic_ids || []).map(id => mpNameById.get(id) || '').join(' ');
        const hay = `${r.client_name} ${r.object_category} ${r.unit_label || ''} ${r.followup_type} ${r.issue_description} ${r.progress_note} ${r.next_action || ''} ${picNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const stRank: Record<KendalaStatus, number> = { Belum: 0, Proses: 1, Selesai: 2 };
    return list.sort((a, b) => {
      if (sortMode === 'client_az') {
        return a.client_name.localeCompare(b.client_name, 'id');
      }
      if (sortMode === 'latest_update') {
        return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
      }
      if (sortMode === 'oldest_stale') {
        const sa = a.status === 'Selesai' ? -1 : computeKendalaAging(a, todayIso).staleDays;
        const sb = b.status === 'Selesai' ? -1 : computeKendalaAging(b, todayIso).staleDays;
        if (sa !== sb) return sb - sa;
        return stRank[a.status] - stRank[b.status];
      }
      if (sortMode === 'nearest_target') {
        const ta = a.target_date || '9999-12-31';
        const tb = b.target_date || '9999-12-31';
        if (ta !== tb) return ta.localeCompare(tb);
        return stRank[a.status] - stRank[b.status];
      }
      // default: status_priority
      const sr = stRank[a.status] - stRank[b.status];
      if (sr !== 0) return sr;
      const pa = a.priority === 'Tinggi' ? 0 : 1;
      const pb = b.priority === 'Tinggi' ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });
  }, [
    records,
    searchQuery,
    statusFilter,
    objectFilter,
    followupFilter,
    selectedCompanyFilter,
    viewMode,
    sortMode,
    mpNameById,
    todayIso,
  ]);

  const activeFilterLabel = useMemo(() => {
    const parts: string[] = [];
    if (statusFilter === 'AKTIF') parts.push('Kendala Aktif');
    else if (statusFilter === 'FOLLOWUP') parts.push('Perlu Follow-Up');
    else if (statusFilter === 'PRIORITAS') parts.push('Prioritas Tinggi');
    else if (statusFilter !== 'ALL') parts.push(`Status ${statusFilter}`);
    if (objectFilter === 'NON_UNIT') parts.push('Non-Unit');
    else if (objectFilter !== 'ALL') parts.push(`Objek ${objectFilter}`);
    if (followupFilter !== 'ALL') parts.push(followupFilter);
    if (selectedCompanyFilter) {
      const matched = records.find(r => r.client_name.trim().toLowerCase() === selectedCompanyFilter);
      if (matched) parts.push(matched.client_name);
    }
    return parts.join(' · ') || 'Semua Data';
  }, [statusFilter, objectFilter, followupFilter, selectedCompanyFilter, records]);

  const openCreateModal = () => {
    setEditingRecord(null);
    setFormClientName(
      selectedCompanyFilter
        ? records.find(r => r.client_name.trim().toLowerCase() === selectedCompanyFilter)?.client_name || ''
        : ''
    );
    setShowClientSuggest(false);
    setFormObject('Petir');
    setFormUnitLabel('');
    setFormAffectedUnits('');
    setFormTotalUnits('');
    setFormFollowupType('Perbaikan Teknis');
    setFormFollowupTouched(false);
    setFormStatus('Belum');
    setFormPriority('Normal');
    setFormTargetDate('');
    setFormNextAction('');
    setFormAutoChecklist(true);
    setFormIssue('');
    setFormProgress('');
    setFormPicIds([]);
    setFormScheduleId('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditModal = (rec: KendalaRecord) => {
    setEditingRecord(rec);
    setFormClientName(rec.client_name);
    setShowClientSuggest(false);
    setFormObject(rec.object_category);
    setFormUnitLabel(rec.unit_label || '');
    setFormAffectedUnits(rec.affected_units ? String(rec.affected_units) : '');
    setFormTotalUnits(rec.total_units ? String(rec.total_units) : '');
    setFormFollowupType(rec.followup_type);
    setFormFollowupTouched(true);
    setFormStatus(rec.status);
    setFormPriority(rec.priority || 'Normal');
    setFormTargetDate(rec.target_date || '');
    setFormNextAction(rec.next_action || '');
    setFormAutoChecklist(false);
    setFormIssue(rec.issue_description);
    setFormProgress(rec.progress_note);
    setFormPicIds((rec.pic_ids || []).filter(id => internalManpower.some(m => m.id === id)));
    setFormScheduleId(rec.schedule_id || '');
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingForm) return;
    const cleanClient = formClientName.trim();
    const cleanIssue = formIssue.trim();
    if (!cleanClient) {
      setFormError('Nama perusahaan / klien wajib diisi.');
      return;
    }
    if (!cleanIssue) {
      setFormError('Rincian kendala / revisi wajib diisi.');
      return;
    }

    setIsSavingForm(true);
    setFormError(null);
    try {
      const nowIso = new Date().toISOString();
      const userLabel = activeUser || 'Tim';
      const parsedAff = formAffectedUnits.trim()
        ? Math.max(1, parseInt(formAffectedUnits, 10) || 1)
        : undefined;
      const parsedTot = formTotalUnits.trim()
        ? Math.max(parsedAff || 1, parseInt(formTotalUnits, 10) || 1)
        : undefined;
      const linkedSched = formScheduleId ? scheduleById.get(formScheduleId) : undefined;
      const cleanProg = formProgress.trim();

      const prevLogs = Array.isArray(editingRecord?.updates_log) ? [...editingRecord.updates_log] : [];
      if (
        !editingRecord ||
        editingRecord.status !== formStatus ||
        editingRecord.progress_note.trim() !== cleanProg
      ) {
        prevLogs.push({
          date: todayIso,
          status: formStatus,
          note: cleanProg || (editingRecord ? `Status diubah menjadi ${formStatus}` : 'Kendala baru dicatat'),
          by: userLabel,
        });
      }

      const initialChecklist = editingRecord
        ? editingRecord.action_checklist
        : formAutoChecklist
          ? createChecklistFromTemplate(formFollowupType, formStatus)
          : undefined;

      const payload: KendalaRecord = {
        id: editingRecord?.id || `kdl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        client_name: cleanClient,
        object_category: formObject,
        unit_label: formUnitLabel.trim() || undefined,
        affected_units: parsedAff,
        total_units: parsedTot,
        followup_type: formFollowupType,
        issue_description: cleanIssue,
        progress_note: cleanProg,
        status: formStatus,
        priority: formPriority,
        target_date: formTargetDate.trim() || undefined,
        next_action: formNextAction.trim() || undefined,
        action_checklist: initialChecklist,
        pic_ids: formPicIds,
        schedule_id: formScheduleId || undefined,
        schedule_date: linkedSched?.start_date || editingRecord?.schedule_date,
        agenda_type: linkedSched?.agenda_type || editingRecord?.agenda_type,
        source: editingRecord?.source || 'manual',
        updates_log: prevLogs.slice(-25),
        updated_at: nowIso,
        updated_by: userLabel,
        created_at: editingRecord?.created_at || nowIso,
        created_by: editingRecord?.created_by || userLabel,
      };

      await onUpsertKendala(payload);
      setIsFormOpen(false);
      setEditingRecord(null);
      showToast(editingRecord ? 'Perubahan kendala disimpan.' : 'Kendala baru berhasil dicatat.');
    } catch (err: any) {
      setFormError(err?.message || 'Gagal menyimpan data kendala.');
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleUpdateRecord = async (updated: KendalaRecord, toastText?: string) => {
    setBusyId(updated.id);
    try {
      await onUpsertKendala(updated);
      if (toastText) showToast(toastText);
    } catch (err: any) {
      showToast(err?.message || 'Gagal menyimpan pembaruan.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickStatusChange = async (rec: KendalaRecord, newStatus: KendalaStatus) => {
    if (rec.status === newStatus || busyId === rec.id) return;
    const nowIso = new Date().toISOString();
    const userLabel = activeUser || 'Tim';
    const logs = Array.isArray(rec.updates_log) ? [...rec.updates_log] : [];
    logs.push({
      date: todayIso,
      status: newStatus,
      note: `Status diubah ke ${newStatus}`,
      by: userLabel,
    });
    await handleUpdateRecord(
      {
        ...rec,
        status: newStatus,
        updates_log: logs.slice(-25),
        updated_at: nowIso,
        updated_by: userLabel,
      },
      `${rec.client_name} -> ${newStatus}`
    );
  };

  const handleDeleteClick = async (rec: KendalaRecord) => {
    if (!window.confirm(`Hapus catatan kendala untuk "${rec.client_name}"?`)) return;
    setBusyId(rec.id);
    try {
      await onDeleteKendala(rec);
      if (selectedRecordId === rec.id) setSelectedRecordId(null);
      showToast('Catatan kendala dihapus.');
    } catch (err: any) {
      showToast(err?.message || 'Gagal menghapus kendala.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyWa = async () => {
    const text = formatKendalaWhatsappRecap(filteredRecords, manpowerList, activeFilterLabel);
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
      setCopiedWa(true);
      showToast('Rekap WA berhasil disalin.');
      setTimeout(() => setCopiedWa(false), 2000);
    }
  };

  const handleExportExcel = async () => {
    if (isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const XLSX = await import('xlsx');
      const detailRows = filteredRecords.map((r, idx) => {
        const prog = computeKendalaProgress(r);
        return {
          No: idx + 1,
          'Perusahaan / Lokasi': r.client_name,
          Prioritas: r.priority || 'Normal',
          Objek: r.object_category,
          'Nama Alat / Unit': r.unit_label || '-',
          'Unit Terkendala': r.affected_units ?? '',
          'Total Unit': r.total_units ?? '',
          'Jenis Tindak Lanjut': r.followup_type,
          'Temuan Kendala / Revisi': r.issue_description,
          Status: r.status,
          'Tahapan (%)': prog.hasChecklist ? `${prog.doneSteps}/${prog.totalSteps} (${prog.pct}%)` : `${prog.pct}%`,
          'Progres Terbaru': r.progress_note || '-',
          'Langkah Berikutnya': r.next_action || prog.nextPendingStep || '-',
          'Target Selesai': r.target_date ? formatShortIndoDate(r.target_date) : '-',
          'PIC Internal':
            (r.pic_ids || [])
              .map(id => mpNameById.get(id))
              .filter(Boolean)
              .join(', ') || '-',
          'Tgl Update': formatShortIndoDate(r.updated_at),
          'Diupdate Oleh': r.updated_by || '-',
        };
      });

      const summaryRows = companySummary.map((row, idx) => ({
        No: idx + 1,
        'Perusahaan / Lokasi': row.clientName,
        Objek: row.objects.join(', '),
        'Total Unit': row.totalUnits || '',
        'Jumlah Kendala': row.totalIssues,
        Belum: row.belum,
        Proses: row.proses,
        Selesai: row.selesai,
        'Progres (%)': `${row.progressPct}%`,
        'Update Terakhir': formatShortIndoDate(row.latestUpdate),
      }));

      const wb = XLSX.utils.book_new();
      const ws1 = XLSX.utils.json_to_sheet(detailRows);
      ws1['!cols'] = [
        { wch: 5 },
        { wch: 28 },
        { wch: 10 },
        { wch: 10 },
        { wch: 18 },
        { wch: 13 },
        { wch: 10 },
        { wch: 22 },
        { wch: 42 },
        { wch: 10 },
        { wch: 14 },
        { wch: 36 },
        { wch: 34 },
        { wch: 14 },
        { wch: 20 },
        { wch: 14 },
        { wch: 14 },
      ];
      XLSX.utils.book_append_sheet(wb, ws1, 'Progres Kendala & Revisi');

      const ws2 = XLSX.utils.json_to_sheet(summaryRows);
      ws2['!cols'] = [
        { wch: 5 },
        { wch: 28 },
        { wch: 16 },
        { wch: 10 },
        { wch: 14 },
        { wch: 9 },
        { wch: 9 },
        { wch: 9 },
        { wch: 12 },
        { wch: 15 },
      ];
      XLSX.utils.book_append_sheet(wb, ws2, 'Ringkasan Per Perusahaan');

      XLSX.writeFile(wb, `Rekap_Kendala_Revisi_ARP_${todayIso}.xlsx`);
      showToast('File Excel berhasil diunduh.');
    } catch (err: any) {
      showToast(err?.message || 'Gagal export Excel.', 'err');
    } finally {
      setIsExportingExcel(false);
    }
  };

  const resetFilters = () => {
    setStatusFilter('ALL');
    setObjectFilter('ALL');
    setFollowupFilter('ALL');
    setSearchQuery('');
    setSelectedCompanyFilter(null);
  };

  const hasActiveFilters =
    statusFilter !== 'ALL' ||
    objectFilter !== 'ALL' ||
    followupFilter !== 'ALL' ||
    Boolean(searchQuery) ||
    Boolean(selectedCompanyFilter);

  return (
    <div className="space-y-4">
      {/* Corporate Page Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-extrabold text-lg sm:text-xl text-slate-900 tracking-tight">
              Kendala &amp; Revisi Klien
            </h2>
            <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/80 px-2.5 py-0.5 rounded-full">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
              Sinkron Hasil Riksa &amp; Kalender
            </span>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
            Pantau temuan lapangan, kelola tahapan tindak lanjut per klien, dan cetak laporan PDF resmi untuk presentasi manajemen.
          </p>
        </div>

        <div data-tour="kendala-actions" className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyWa}
            className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedWa ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-500" />
            )}
            <span>{copiedWa ? 'Tersalin' : 'Salin WA'}</span>
          </button>
          <button
            type="button"
            disabled={isExportingExcel}
            onClick={handleExportExcel}
            className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            <span>{isExportingExcel ? 'Memproses...' : 'Excel'}</span>
          </button>
          <button
            type="button"
            data-tour="kendala-export-pdf"
            onClick={() => setIsPdfModalOpen(true)}
            className="text-xs font-extrabold px-3.5 py-2 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 text-white inline-flex items-center gap-1.5 shadow-xs cursor-pointer active:scale-[0.98]"
          >
            <FileDown className="h-3.5 w-3.5 text-emerald-400" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            data-tour="kendala-add-btn"
            onClick={openCreateModal}
            className="text-xs font-extrabold px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white shadow-xs inline-flex items-center gap-1.5 cursor-pointer active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" />
            <span>Catat Kendala</span>
          </button>
        </div>
      </div>

      {/* Toast Feedback */}
      {toastMsg && (
        <div
          className={`fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[140] px-4 py-2.5 rounded-xl shadow-xl border text-xs font-bold flex items-center gap-2 ${
            toastMsg.tone === 'ok'
              ? 'bg-slate-900 text-white border-slate-700'
              : 'bg-rose-700 text-white border-rose-600'
          }`}
        >
          {toastMsg.tone === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-white shrink-0" />
          )}
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* Executive KPI Strip (4 Clean Hairline Cards) */}
      <div data-tour="kendala-kpi" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Card 1: Tingkat Penyelesaian */}
        <button
          type="button"
          onClick={() => {
            setViewMode('table');
            setStatusFilter('ALL');
          }}
          className={`text-left bg-white p-4 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === 'ALL' && viewMode === 'table'
              ? 'border-emerald-500 ring-2 ring-emerald-500/10'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider">
              Tingkat Penyelesaian
            </span>
            <span className="text-[11px] font-mono font-bold text-slate-400">
              {kpi.selesai}/{kpi.total}
            </span>
          </div>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span className="text-2xl font-black font-mono tabular-nums text-emerald-700 leading-none">
              {kpi.pct}%
            </span>
            <span className="text-[11px] font-medium text-slate-500">tuntas</span>
          </div>
          {/* 3-segment stacked bar: Selesai / Proses / Belum */}
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden flex mt-3">
            {kpi.total > 0 && (
              <>
                <div
                  className="bg-emerald-600 h-full transition-all duration-300"
                  style={{ width: `${(kpi.selesai / kpi.total) * 100}%` }}
                />
                <div
                  className="bg-amber-500 h-full transition-all duration-300"
                  style={{ width: `${(kpi.proses / kpi.total) * 100}%` }}
                />
                <div
                  className="bg-rose-500 h-full transition-all duration-300"
                  style={{ width: `${(kpi.belum / kpi.total) * 100}%` }}
                />
              </>
            )}
          </div>
        </button>

        {/* Card 2: Sedang Berjalan */}
        <button
          type="button"
          onClick={() => {
            setViewMode('table');
            setStatusFilter('Proses');
          }}
          className={`text-left bg-white p-4 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === 'Proses' && viewMode === 'table'
              ? 'border-amber-500 ring-2 ring-amber-500/15'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider">
              Sedang Berjalan
            </span>
            <span className="h-2 w-2 rounded-full bg-amber-500" />
          </div>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span className="text-2xl font-black font-mono tabular-nums text-slate-900 leading-none">
              {kpi.proses}
            </span>
            <span className="text-[11px] font-medium text-slate-500">item proses</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2.5 truncate">
            Aktif di <strong className="text-slate-700">{kpi.activeClients}</strong> perusahaan klien
          </p>
        </button>

        {/* Card 3: Menunggu Tindakan */}
        <button
          type="button"
          onClick={() => {
            setViewMode('table');
            setStatusFilter('Belum');
          }}
          className={`text-left bg-white p-4 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === 'Belum' && viewMode === 'table'
              ? 'border-rose-500 ring-2 ring-rose-500/15'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider">
              Menunggu Tindakan
            </span>
            <span className="h-2 w-2 rounded-full bg-rose-500" />
          </div>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span className="text-2xl font-black font-mono tabular-nums text-rose-700 leading-none">
              {kpi.belum}
            </span>
            <span className="text-[11px] font-medium text-slate-500">belum jalan</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2.5 truncate">
            {kpi.priorityActive > 0 ? (
              <span className="text-rose-700 font-semibold">
                {kpi.priorityActive} ditandai Prioritas Tinggi
              </span>
            ) : (
              'Perlu tindak awal & penjadwalan'
            )}
          </p>
        </button>

        {/* Card 4: Perlu Follow-Up / Stale */}
        <button
          type="button"
          onClick={() => {
            setViewMode('table');
            setStatusFilter(kpi.followupNeeded > 0 ? 'FOLLOWUP' : 'AKTIF');
          }}
          className={`text-left bg-white p-4 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === 'FOLLOWUP' && viewMode === 'table'
              ? 'border-rose-500 ring-2 ring-rose-500/15'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider">
              Perlu Follow-Up
            </span>
            <AlertCircle
              className={`h-3.5 w-3.5 ${
                kpi.followupNeeded > 0 ? 'text-rose-600' : 'text-emerald-600'
              }`}
            />
          </div>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span
              className={`text-2xl font-black font-mono tabular-nums leading-none ${
                kpi.followupNeeded > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {kpi.followupNeeded}
            </span>
            <span className="text-[11px] font-medium text-slate-500">kendala tertahan</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2.5 truncate">
            {kpi.followupNeeded > 0
              ? 'Tertahan ≥ 7 hari atau lewat target'
              : 'Seluruh kendala aktif terpantau rutin'}
          </p>
        </button>
      </div>

      {/* Collapsible Executive Analytics Panel (Ideal saat Presentasi Rapat!) */}
      {showAnalytics && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Distribusi Jenis Tindak Lanjut */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Distribusi Jenis Tindak Lanjut
              </h3>
              <span className="text-[11px] text-slate-400">Klik baris untuk menyaring</span>
            </div>
            <div className="space-y-2">
              {followupBreakdown.map(item => {
                const maxTotal = Math.max(1, ...followupBreakdown.map(f => f.total));
                const widthPct = Math.round((item.total / maxTotal) * 100);
                const active = followupFilter === item.type;
                return (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => {
                      setFollowupFilter(active ? 'ALL' : item.type);
                      if (viewMode === 'company') setViewMode('table');
                    }}
                    className={`w-full text-left p-2 rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-50/70 border-emerald-300'
                        : 'bg-slate-50/60 border-transparent hover:border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-bold text-slate-700 inline-flex items-center gap-1.5">
                        <FollowupIcon type={item.type} className="h-3.5 w-3.5 text-slate-500" />
                        {item.type}
                      </span>
                      <span className="font-mono text-[11px] text-slate-600">
                        <strong className="text-slate-900">{item.aktif}</strong> aktif · {item.selesai} tuntas
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-slate-800 rounded-full"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Distribusi Objek K3 */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Beban Kendala per Objek K3
              </h3>
              <span className="text-[11px] text-slate-400">Aktif vs Tuntas</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {KENDALA_OBJECT_OPTIONS.filter(opt => (objectCounts.get(opt.code) || 0) > 0).map(opt => {
                const totalObj = objectCounts.get(opt.code) || 0;
                const activeObj = records.filter(
                  r => r.object_category === opt.code && r.status !== 'Selesai'
                ).length;
                const active = objectFilter === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => {
                      setObjectFilter(active ? 'ALL' : opt.code);
                      if (viewMode === 'company') setViewMode('table');
                    }}
                    className={`text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50/70 hover:bg-white border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-xs font-extrabold ${
                          active ? 'text-white' : 'text-slate-800'
                        }`}
                      >
                        {opt.label}
                      </span>
                      <span
                        className={`font-mono text-sm font-black ${
                          active ? 'text-emerald-300' : 'text-slate-900'
                        }`}
                      >
                        {totalObj}
                      </span>
                    </div>
                    <span
                      className={`text-[10.5px] block mt-0.5 ${
                        active ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {activeObj} aktif · {totalObj - activeObj} selesai
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Toolbar: View Switcher, Search, Filters & Sort */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          {/* 3-View Switcher + Analytics Toggle */}
          <div className="flex items-center gap-2 flex-wrap">
            <div data-tour="kendala-views" className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200/70">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                  viewMode === 'table'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span>Tabel Kerja</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                  viewMode === 'board'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Kanban className="h-3.5 w-3.5" />
                <span>Papan Progres</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('company')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                  viewMode === 'company'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Building2 className="h-3.5 w-3.5" />
                <span>Per Klien ({companySummary.length})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowAnalytics(v => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                showAnalytics
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Distribusi</span>
            </button>
          </div>

          {/* Search, Followup & Sort */}
          {viewMode !== 'company' && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 xl:max-w-3xl">
              <div className="relative flex-1 min-w-[210px]">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Cari perusahaan, objek, temuan, atau PIC..."
                  className="w-full bg-slate-50 focus:bg-white border border-slate-200 rounded-xl pl-8 pr-7 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <select
                value={followupFilter}
                onChange={e => setFollowupFilter(e.target.value as any)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:border-emerald-600 cursor-pointer"
              >
                <option value="ALL">Semua Tindak Lanjut</option>
                {KENDALA_FOLLOWUP_OPTIONS.map(opt => (
                  <option key={opt.type} value={opt.type}>
                    {opt.type}
                  </option>
                ))}
              </select>

              <select
                value={sortMode}
                onChange={e => setSortMode(e.target.value as SortMode)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:border-emerald-600 cursor-pointer"
              >
                <option value="status_priority">Urut: Status &amp; Prioritas</option>
                <option value="oldest_stale">Urut: Terlama Tertahan</option>
                <option value="nearest_target">Urut: Target Terdekat</option>
                <option value="latest_update">Urut: Terbaru Diupdate</option>
                <option value="client_az">Urut: Perusahaan A-Z</option>
              </select>
            </div>
          )}
        </div>

        {/* Clean Status & Object Filter Chips (Zero Emoji!) */}
        {viewMode !== 'company' && (
          <div data-tour="kendala-filters" className="pt-2.5 border-t border-slate-100 flex flex-col gap-2">
            {viewMode === 'table' && (
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
                {(
                  [
                    { id: 'AKTIF', label: 'Aktif', count: kpi.aktif, dot: 'bg-slate-700' },
                    { id: 'Belum', label: 'Belum', count: kpi.belum, dot: 'bg-rose-500' },
                    { id: 'Proses', label: 'Proses', count: kpi.proses, dot: 'bg-amber-500' },
                    { id: 'Selesai', label: 'Selesai', count: kpi.selesai, dot: 'bg-emerald-600' },
                    { id: 'FOLLOWUP', label: 'Perlu Follow-Up', count: kpi.followupNeeded, dot: 'bg-rose-600' },
                    ...(kpi.priorityActive > 0
                      ? [{ id: 'PRIORITAS' as StatusFilter, label: 'Prioritas', count: kpi.priorityActive, dot: 'bg-rose-500' }]
                      : []),
                    { id: 'ALL', label: 'Semua', count: kpi.total, dot: '' },
                  ] as { id: StatusFilter; label: string; count: number; dot: string }[]
                ).map(tab => {
                  const active = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStatusFilter(tab.id)}
                      className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-3 py-1.5 rounded-lg border transition-all whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {tab.dot && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-white' : tab.dot}`}
                        />
                      )}
                      <span>{tab.label}</span>
                      <span
                        className={`font-mono text-[10px] ${
                          active ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}

                {selectedCompanyFilter && (
                  <button
                    type="button"
                    onClick={() => setSelectedCompanyFilter(null)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border bg-emerald-50 text-emerald-800 border-emerald-200 whitespace-nowrap cursor-pointer"
                  >
                    <Building2 className="h-3 w-3" />
                    <span>
                      {records.find(r => r.client_name.trim().toLowerCase() === selectedCompanyFilter)
                        ?.client_name || selectedCompanyFilter}
                    </span>
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              <button
                type="button"
                onClick={() => setObjectFilter('ALL')}
                className={`text-[10.5px] font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer ${
                  objectFilter === 'ALL'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-white'
                }`}
              >
                Semua Objek
              </button>
              {KENDALA_OBJECT_OPTIONS.filter(
                opt => opt.isTechnical && (objectCounts.get(opt.code) || 0) > 0
              ).map(opt => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setObjectFilter(objectFilter === opt.code ? 'ALL' : opt.code)}
                  className={`text-[10.5px] font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer ${
                    objectFilter === opt.code
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {opt.label}{' '}
                  <span className={objectFilter === opt.code ? 'text-emerald-200' : 'text-slate-400'}>
                    {objectCounts.get(opt.code) || 0}
                  </span>
                </button>
              ))}
              {(['Survey', 'Meeting', 'Umum'] as KendalaObjectCode[]).some(
                c => (objectCounts.get(c) || 0) > 0
              ) && (
                <button
                  type="button"
                  onClick={() => setObjectFilter(objectFilter === 'NON_UNIT' ? 'ALL' : 'NON_UNIT')}
                  className={`text-[10.5px] font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer ${
                    objectFilter === 'NON_UNIT'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  Non-Unit{' '}
                  <span className={objectFilter === 'NON_UNIT' ? 'text-emerald-200' : 'text-slate-400'}>
                    {(objectCounts.get('Survey') || 0) +
                      (objectCounts.get('Meeting') || 0) +
                      (objectCounts.get('Umum') || 0)}
                  </span>
                </button>
              )}

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="ml-auto text-[10.5px] font-bold text-slate-500 hover:text-slate-800 px-2 py-1 cursor-pointer whitespace-nowrap"
                >
                  Reset Filter
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── VIEW 1: TABEL KERJA (CLEAN EXECUTIVE TRACKER) ── */}
      <div data-tour="kendala-workspace" className="space-y-4">
      {viewMode === 'table' && (
        filteredRecords.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-2xl py-14 px-6 text-center space-y-2">
            <CheckCircle2 className="h-9 w-9 text-emerald-500 mx-auto" />
            <h3 className="font-extrabold text-slate-800 text-sm">
              Tidak ada kendala pada filter ini
            </h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Kendala dari Hasil Riksa / Kegiatan akan masuk otomatis ke sini, atau klik <strong>Catat Kendala</strong> untuk menambah baru.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-2 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3.5 py-1.5 rounded-xl cursor-pointer"
              >
                Tampilkan Semua Kendala
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Executive Table */}
            <div className="hidden lg:block bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[960px] table-fixed text-left border-collapse">
                  <colgroup>
                    <col className="w-[18%]" />
                    <col className="w-[34%]" />
                    <col className="w-[19%]" />
                    <col className="w-[12.5%]" />
                    <col className="w-[8.5%]" />
                    <col className="w-[8%]" />
                  </colgroup>
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
                      <th className="py-3 pl-4 pr-3">Perusahaan &amp; Objek</th>
                      <th className="py-3 px-3">Temuan &amp; Langkah Berikutnya</th>
                      <th className="py-3 px-3">Progres &amp; Tahapan</th>
                      <th className="py-3 px-2.5">PIC &amp; Target</th>
                      <th className="py-3 px-2 text-center">Status</th>
                      <th className="py-3 pl-1.5 pr-3 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredRecords.map(rec => {
                      const objMeta = getKendalaObjectOption(rec.object_category);
                      const followupMeta = getKendalaFollowupOption(rec.followup_type);
                      const statusMeta = getKendalaStatusOption(rec.status);
                      const unitPill = formatKendalaUnitPill(rec);
                      const prog = computeKendalaProgress(rec);
                      const aging = computeKendalaAging(rec, todayIso);
                      const nextStep = rec.next_action?.trim() || prog.nextPendingStep;
                      const picNames = (rec.pic_ids || [])
                        .map(id => mpNameById.get(id))
                        .filter(Boolean) as string[];
                      const linkedSchedule = rec.schedule_id ? scheduleById.get(rec.schedule_id) : undefined;
                      const isSelected = selectedRecordId === rec.id;
                      const isTextExpanded = Boolean(expandedTextIds[rec.id]);
                      const issueText = (rec.issue_description || '').trim();
                      const progressText = (rec.progress_note || '').trim();
                      const isLongIssue = issueText.length > 90 || issueText.includes('\n');
                      const isLongNext = Boolean(
                        nextStep && rec.status !== 'Selesai' && (nextStep.length > 52 || nextStep.includes('\n'))
                      );
                      const isLongProgress = progressText.length > 62 || progressText.includes('\n');
                      const showToggleInTemuan = isLongIssue || isLongNext;
                      const showToggleInProgress = !showToggleInTemuan && isLongProgress;

                      return (
                        <tr
                          key={rec.id}
                          onClick={() => setSelectedRecordId(rec.id)}
                          className={`group transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-emerald-50/50'
                              : isTextExpanded
                                ? 'bg-slate-50/75'
                                : 'hover:bg-slate-50/90'
                          }`}
                        >
                          {/* Col 1: Perusahaan & Objek */}
                          <td className="py-3.5 pl-4 pr-3 align-top relative">
                            <span
                              className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r ${statusMeta.stripCls}`}
                            />
                            <div className="space-y-1.5">
                              <div className="flex items-start gap-1.5">
                                {rec.priority === 'Tinggi' && rec.status !== 'Selesai' && (
                                  <Flag
                                    className="h-3.5 w-3.5 text-rose-600 shrink-0 mt-0.5"
                                    title="Prioritas Tinggi"
                                  />
                                )}
                                <span className="font-extrabold text-slate-900 leading-snug break-words group-hover:text-emerald-800 transition-colors">
                                  {rec.client_name}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 flex-wrap">
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${objMeta.badgeCls}`}
                                >
                                  {objMeta.label}
                                </span>
                                {unitPill && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-slate-50 text-slate-600 border-slate-200 break-words">
                                    {unitPill}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-start gap-1.5 text-[10.5px] text-slate-500">
                                <FollowupIcon type={rec.followup_type} className="h-3 w-3 text-slate-400 shrink-0 mt-0.5" />
                                <span className="leading-snug break-words">{followupMeta.type}</span>
                              </div>
                            </div>
                          </td>

                          {/* Col 2: Temuan & Langkah Berikutnya (ringkas default, teks penuh via dropdown) */}
                          <td className="py-3.5 px-3 align-top space-y-1.5">
                            <p
                              className={`text-xs text-slate-800 font-medium leading-relaxed whitespace-pre-line break-words ${
                                isTextExpanded ? '' : 'line-clamp-2'
                              }`}
                            >
                              {rec.issue_description}
                            </p>
                            {nextStep && rec.status !== 'Selesai' && (
                              <div className="inline-flex items-start gap-1.5 text-[11px] text-emerald-800 bg-emerald-50/70 border border-emerald-200/70 rounded-lg px-2 py-1 max-w-full">
                                <ArrowRight className="h-3 w-3 shrink-0 mt-0.5 text-emerald-700" />
                                <span
                                  className={`font-semibold leading-snug break-words ${
                                    isTextExpanded ? 'whitespace-pre-line' : 'line-clamp-1'
                                  }`}
                                >
                                  {nextStep}
                                </span>
                              </div>
                            )}
                            {showToggleInTemuan && (
                              <div>
                                <button
                                  type="button"
                                  onClick={e => toggleRowText(rec.id, e)}
                                  className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50/60 hover:bg-emerald-100/80 border border-emerald-200/70 px-2 py-0.5 rounded-md transition-colors cursor-pointer"
                                >
                                  {isTextExpanded ? (
                                    <>
                                      <ChevronUp className="h-3 w-3" />
                                      <span>Ringkas</span>
                                    </>
                                  ) : (
                                    <>
                                      <ChevronDown className="h-3 w-3" />
                                      <span>Lihat teks penuh</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </td>

                          {/* Col 3: Progres & Tahapan (ringkas default, teks penuh via dropdown) */}
                          <td className="py-3.5 px-3 align-top space-y-1.5">
                            <p
                              className={`text-xs text-slate-600 leading-relaxed whitespace-pre-line break-words ${
                                isTextExpanded ? '' : 'line-clamp-2'
                              }`}
                            >
                              {rec.progress_note || (
                                <span className="text-slate-400 italic">Belum ada catatan progres</span>
                              )}
                            </p>
                            {showToggleInProgress && (
                              <div>
                                <button
                                  type="button"
                                  onClick={e => toggleRowText(rec.id, e)}
                                  className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50/60 hover:bg-emerald-100/80 border border-emerald-200/70 px-2 py-0.5 rounded-md transition-colors cursor-pointer"
                                >
                                  {isTextExpanded ? (
                                    <>
                                      <ChevronUp className="h-3 w-3" />
                                      <span>Ringkas</span>
                                    </>
                                  ) : (
                                    <>
                                      <ChevronDown className="h-3 w-3" />
                                      <span>Lihat teks penuh</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                            <div className="flex items-center gap-2 pt-0.5">
                              <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden max-w-[110px]">
                                <div
                                  className={`h-full rounded-full ${
                                    prog.pct === 100
                                      ? 'bg-emerald-600'
                                      : prog.pct > 0
                                        ? 'bg-amber-500'
                                        : 'bg-slate-300'
                                  }`}
                                  style={{ width: `${prog.pct}%` }}
                                />
                              </div>
                              <span className="text-[10.5px] font-mono font-bold text-slate-500 shrink-0">
                                {prog.hasChecklist
                                  ? `${prog.doneSteps}/${prog.totalSteps} tahap`
                                  : `${prog.pct}%`}
                              </span>
                            </div>
                          </td>

                          {/* Col 4: PIC & Target / Umur (ringkas & rapat) */}
                          <td className="py-3.5 px-2.5 align-top space-y-1">
                            {picNames.length > 0 ? (
                              <div className="flex items-start gap-1 text-[11px] font-semibold text-slate-700">
                                <Users className="h-3 w-3 text-slate-400 shrink-0 mt-0.5" />
                                <span className="leading-snug break-words">{picNames.join(', ')}</span>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400 block">PIC belum diatur</span>
                            )}

                            {rec.target_date && (
                              <div
                                className={`inline-flex items-center gap-1 text-[10.5px] font-bold ${
                                  aging.isOverdue ? 'text-rose-700' : 'text-slate-600'
                                }`}
                              >
                                <Calendar className="h-3 w-3 shrink-0" />
                                <span>{formatShortIndoDate(rec.target_date)}</span>
                              </div>
                            )}

                            <div className="flex items-center flex-wrap gap-1 text-[10.5px] text-slate-400">
                              <Clock className="h-3 w-3 shrink-0" />
                              <span>{formatShortIndoDate(rec.updated_at)}</span>
                              {rec.status !== 'Selesai' && aging.staleDays >= 7 && (
                                <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">
                                  {aging.staleDays} hr
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Col 5: Status 1-Klik */}
                          <td
                            className="py-3.5 px-2 align-middle text-center"
                            onClick={e => e.stopPropagation()}
                          >
                            <select
                              disabled={busyId === rec.id}
                              value={rec.status}
                              onChange={e =>
                                handleQuickStatusChange(rec, e.target.value as KendalaStatus)
                              }
                              className={`text-[11px] font-extrabold px-2 py-1 rounded-lg border cursor-pointer focus:outline-none max-w-full ${statusMeta.badgeCls}`}
                            >
                              {KENDALA_STATUS_OPTIONS.map(st => (
                                <option key={st.id} value={st.id} className="bg-white text-slate-800">
                                  {st.label}
                                </option>
                              ))}
                            </select>
                          </td>

                          {/* Col 6: Quick Actions */}
                          <td
                            className="py-3.5 pl-1.5 pr-3 align-middle text-right"
                            onClick={e => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => onScheduleFollowup(rec)}
                                className="p-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                                title="Jadwalkan tindak lanjut ke kalender"
                              >
                                <CalendarPlus className="h-3.5 w-3.5" />
                              </button>
                              {linkedSchedule && (
                                <button
                                  type="button"
                                  onClick={() => setReportModalSchedule(linkedSchedule)}
                                  className="p-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                                  title="Buka Hasil Riksa terkait"
                                >
                                  <ClipboardCheck className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedRecordId(rec.id)}
                                className="p-1 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                title="Buka detail & tahapan progres"
                              >
                                <ChevronRight className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="px-4 py-2.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  Menampilkan <strong className="text-slate-700">{filteredRecords.length}</strong> dari {records.length} kendala · Klik baris mana saja untuk membuka panel tahapan &amp; riwayat.
                </span>
              </div>
            </div>

            {/* Mobile Clean Compact List */}
            <div className="lg:hidden space-y-2.5">
              {filteredRecords.map(rec => {
                const objMeta = getKendalaObjectOption(rec.object_category);
                const statusMeta = getKendalaStatusOption(rec.status);
                const unitPill = formatKendalaUnitPill(rec);
                const prog = computeKendalaProgress(rec);
                const aging = computeKendalaAging(rec, todayIso);
                const nextStep = rec.next_action?.trim() || prog.nextPendingStep;
                const isTextExpanded = Boolean(expandedTextIds[rec.id]);
                const issueText = (rec.issue_description || '').trim();
                const hasExpandableMobile =
                  issueText.length > 85 ||
                  issueText.includes('\n') ||
                  Boolean(nextStep && rec.status !== 'Selesai' && nextStep.length > 48);

                return (
                  <div
                    key={rec.id}
                    onClick={() => setSelectedRecordId(rec.id)}
                    className="bg-white border border-slate-200 rounded-2xl p-3.5 pl-4 relative overflow-hidden active:bg-slate-50 cursor-pointer space-y-2"
                  >
                    <span
                      className={`absolute left-0 top-0 bottom-0 w-1 ${statusMeta.stripCls}`}
                    />
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {rec.priority === 'Tinggi' && rec.status !== 'Selesai' && (
                            <Flag className="h-3 w-3 text-rose-600 shrink-0" />
                          )}
                          <h3 className="font-extrabold text-sm text-slate-900 leading-snug truncate">
                            {rec.client_name}
                          </h3>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap mt-1">
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${objMeta.badgeCls}`}
                          >
                            {objMeta.label}
                          </span>
                          {unitPill && (
                            <span className="text-[10px] font-semibold text-slate-500">
                              {unitPill}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400">· {rec.followup_type}</span>
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border shrink-0 ${statusMeta.badgeCls}`}
                      >
                        {rec.status}
                      </span>
                    </div>

                    <p
                      className={`text-xs text-slate-700 leading-relaxed whitespace-pre-line break-words ${
                        isTextExpanded ? '' : 'line-clamp-2'
                      }`}
                    >
                      {rec.issue_description}
                    </p>

                    {nextStep && rec.status !== 'Selesai' && (
                      <div className="flex items-start gap-1.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50/70 rounded-lg px-2 py-1">
                        <ArrowRight className="h-3 w-3 shrink-0 mt-0.5" />
                        <span
                          className={`leading-snug break-words ${
                            isTextExpanded ? 'whitespace-pre-line' : 'line-clamp-1'
                          }`}
                        >
                          {nextStep}
                        </span>
                      </div>
                    )}

                    {hasExpandableMobile && (
                      <div>
                        <button
                          type="button"
                          onClick={e => toggleRowText(rec.id, e)}
                          className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50/60 hover:bg-emerald-100/80 border border-emerald-200/70 px-2 py-0.5 rounded-md transition-colors cursor-pointer"
                        >
                          {isTextExpanded ? (
                            <>
                              <ChevronUp className="h-3 w-3" />
                              <span>Ringkas</span>
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3 w-3" />
                              <span>Lihat teks penuh</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[10.5px] text-slate-500">
                      <div className="flex items-center gap-2">
                        <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              prog.pct === 100
                                ? 'bg-emerald-600'
                                : prog.pct > 0
                                  ? 'bg-amber-500'
                                  : 'bg-slate-300'
                            }`}
                            style={{ width: `${prog.pct}%` }}
                          />
                        </div>
                        <span className="font-mono font-bold">
                          {prog.hasChecklist ? `${prog.doneSteps}/${prog.totalSteps}` : `${prog.pct}%`}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {rec.status !== 'Selesai' && aging.needsFollowup && (
                          <span className="text-[10px] font-bold text-rose-700">
                            Follow-up ({aging.staleDays} hr)
                          </span>
                        )}
                        <span className="text-slate-400">{formatShortIndoDate(rec.updated_at)}</span>
                        <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )
      )}

      {/* ── VIEW 2: PAPAN PROGRES (3-COLUMN PIPELINE BOARD FOR PRESENTATIONS!) ── */}
      {viewMode === 'board' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          {(
            [
              {
                status: 'Belum' as KendalaStatus,
                title: 'Menunggu Tindakan',
                dot: 'bg-rose-500',
                headerBg: 'bg-rose-50/60 border-rose-200/70',
                nextStatus: 'Proses' as KendalaStatus,
                nextLabel: 'Mulai Proses',
              },
              {
                status: 'Proses' as KendalaStatus,
                title: 'Sedang Berjalan',
                dot: 'bg-amber-500',
                headerBg: 'bg-amber-50/60 border-amber-200/70',
                nextStatus: 'Selesai' as KendalaStatus,
                nextLabel: 'Tandai Tuntas',
              },
              {
                status: 'Selesai' as KendalaStatus,
                title: 'Tuntas / Selesai',
                dot: 'bg-emerald-600',
                headerBg: 'bg-emerald-50/60 border-emerald-200/70',
                nextStatus: null,
                nextLabel: '',
              },
            ]
          ).map(col => {
            const colItems = filteredRecords.filter(r => r.status === col.status);
            return (
              <div
                key={col.status}
                className="bg-slate-50/80 border border-slate-200 rounded-2xl overflow-hidden flex flex-col"
              >
                <div
                  className={`px-4 py-3 border-b flex items-center justify-between ${col.headerBg}`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${col.dot}`} />
                    <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                      {col.title}
                    </h3>
                  </div>
                  <span className="text-xs font-mono font-black px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700">
                    {colItems.length}
                  </span>
                </div>

                <div className="p-3 space-y-2.5 max-h-[68vh] overflow-y-auto">
                  {colItems.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      Tidak ada kendala di tahap ini.
                    </div>
                  ) : (
                    colItems.map(rec => {
                      const objMeta = getKendalaObjectOption(rec.object_category);
                      const unitPill = formatKendalaUnitPill(rec);
                      const prog = computeKendalaProgress(rec);
                      const aging = computeKendalaAging(rec, todayIso);
                      const nextStep = rec.next_action?.trim() || prog.nextPendingStep;

                      return (
                        <div
                          key={rec.id}
                          onClick={() => setSelectedRecordId(rec.id)}
                          className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl p-3.5 shadow-2xs transition-all cursor-pointer space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                {rec.priority === 'Tinggi' && rec.status !== 'Selesai' && (
                                  <Flag className="h-3 w-3 text-rose-600 shrink-0" />
                                )}
                                <h4 className="font-extrabold text-xs sm:text-[13px] text-slate-900 leading-snug">
                                  {rec.client_name}
                                </h4>
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                                <span
                                  className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded border ${objMeta.badgeCls}`}
                                >
                                  {objMeta.label}
                                </span>
                                {unitPill && (
                                  <span className="text-[10px] text-slate-500 font-medium">
                                    {unitPill}
                                  </span>
                                )}
                              </div>
                            </div>
                            {rec.status !== 'Selesai' && aging.staleDays >= 7 && (
                              <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                                {aging.staleDays} hr
                              </span>
                            )}
                          </div>

                          <p className="text-[11.5px] text-slate-700 line-clamp-2 leading-relaxed">
                            {rec.issue_description}
                          </p>

                          {nextStep && rec.status !== 'Selesai' && (
                            <div className="flex items-start gap-1 text-[10.5px] font-semibold text-emerald-800 bg-emerald-50/70 rounded-lg px-2 py-1">
                              <ArrowRight className="h-3 w-3 shrink-0 mt-0.5" />
                              <span className="line-clamp-1">{nextStep}</span>
                            </div>
                          )}

                          {/* Mini Progress Bar */}
                          <div className="flex items-center gap-2 pt-0.5">
                            <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  prog.pct === 100
                                    ? 'bg-emerald-600'
                                    : prog.pct > 0
                                      ? 'bg-amber-500'
                                      : 'bg-slate-300'
                                }`}
                                style={{ width: `${prog.pct}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-mono font-bold text-slate-500">
                              {prog.hasChecklist
                                ? `${prog.doneSteps}/${prog.totalSteps}`
                                : `${prog.pct}%`}
                            </span>
                          </div>

                          <div
                            className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2"
                            onClick={e => e.stopPropagation()}
                          >
                            <span className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                              <FollowupIcon type={rec.followup_type} className="h-3 w-3" />
                              <span className="truncate max-w-[125px]">{rec.followup_type}</span>
                            </span>
                            {col.nextStatus ? (
                              <button
                                type="button"
                                disabled={busyId === rec.id}
                                onClick={() => handleQuickStatusChange(rec, col.nextStatus!)}
                                className="text-[10.5px] font-bold text-emerald-800 hover:text-emerald-950 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <span>{col.nextLabel}</span>
                                <ArrowRight className="h-3 w-3" />
                              </button>
                            ) : (
                              <span className="text-[10px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                                <Check className="h-3 w-3" />
                                {formatShortIndoDate(rec.updated_at)}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── VIEW 3: RINGKASAN PER PERUSAHAAN ── */}
      {viewMode === 'company' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="font-extrabold text-sm text-slate-900">
                Matriks Progres Penyelesaian per Perusahaan
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Total unit dihitung tanpa duplikasi objek. Klik perusahaan untuk meninjau daftar kendalanya.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Perusahaan / Lokasi</th>
                  <th className="py-3 px-3">Objek K3</th>
                  <th className="py-3 px-3 text-center">Unit</th>
                  <th className="py-3 px-3 text-center">Total</th>
                  <th className="py-3 px-3 text-center">Belum</th>
                  <th className="py-3 px-3 text-center">Proses</th>
                  <th className="py-3 px-3 text-center">Selesai</th>
                  <th className="py-3 px-4 min-w-[165px]">Penyelesaian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {companySummary.map(row => {
                  const staleCount = staleCountByCompany.get(row.clientKey) || 0;
                  return (
                    <tr
                      key={row.clientKey}
                      onClick={() => {
                        setSelectedCompanyFilter(row.clientKey);
                        setStatusFilter('ALL');
                        setViewMode('table');
                      }}
                      className="hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-slate-900">{row.clientName}</span>
                          {staleCount > 0 && (
                            <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                              {staleCount} follow-up
                            </span>
                          )}
                        </div>
                        <span className="text-[10.5px] text-slate-400">
                          Update terakhir: {formatShortIndoDate(row.latestUpdate)}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1 flex-wrap">
                          {row.objects.map(code => {
                            const meta = getKendalaObjectOption(code);
                            return (
                              <span
                                key={code}
                                className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded border ${meta.badgeCls}`}
                              >
                                {meta.label}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-semibold text-slate-600">
                        {row.totalUnits > 0 ? row.totalUnits : '-'}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-extrabold text-slate-900">
                        {row.totalIssues}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-rose-700">
                        {row.belum}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-amber-700">
                        {row.proses}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-emerald-700">
                        {row.selesai}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="flex-1 bg-slate-100 h-2 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                row.progressPct === 100
                                  ? 'bg-emerald-600'
                                  : row.progressPct > 0
                                    ? 'bg-amber-500'
                                    : 'bg-slate-300'
                              }`}
                              style={{ width: `${row.progressPct}%` }}
                            />
                          </div>
                          <span className="font-mono font-extrabold text-[11px] text-slate-700 w-9 text-right">
                            {row.progressPct}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {companySummary.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400 text-xs">
                      Belum ada data kendala untuk diringkas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </div>

      {/* ── SLIDE-OVER DETAIL, CHECKLIST TAHAPAN & TIMELINE DRAWER ── */}
      <KendalaDetailDrawer
        record={selectedRecord}
        linkedSchedule={
          selectedRecord?.schedule_id ? scheduleById.get(selectedRecord.schedule_id) : undefined
        }
        mpNameById={mpNameById}
        activeUser={activeUser}
        busy={Boolean(selectedRecord && busyId === selectedRecord.id)}
        onClose={() => setSelectedRecordId(null)}
        onUpdateRecord={handleUpdateRecord}
        onOpenEdit={rec => openEditModal(rec)}
        onDelete={handleDeleteClick}
        onScheduleFollowup={onScheduleFollowup}
        onOpenReportModal={sched => setReportModalSchedule(sched)}
      />

      {/* ── MODAL EXPORT PDF EKSEKUTIF ── */}
      <KendalaExportPdfModal
        isOpen={isPdfModalOpen}
        allRecords={records}
        filteredRecords={filteredRecords}
        activeFilterLabel={activeFilterLabel}
        manpowerList={manpowerList}
        activeUser={activeUser}
        onClose={() => setIsPdfModalOpen(false)}
        onExportSuccess={(fileName, pages) =>
          showToast(`Laporan PDF diunduh (${pages} hal): ${fileName}`)
        }
        onExportError={msg => showToast(msg, 'err')}
      />

      {/* ── CREATE / EDIT MODAL (CLEAN CORPORATE FORM) ── */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-[125] bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          {...formBackdrop}
        >
          <form
            onSubmit={handleSaveForm}
            onClick={e => e.stopPropagation()}
            className="bg-white w-full sm:max-w-xl max-h-[92vh] sm:rounded-2xl rounded-t-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
              <div>
                <h3 className="font-extrabold text-slate-900 text-sm sm:text-base">
                  {editingRecord ? 'Edit Catatan Kendala' : 'Catat Kendala / Revisi Baru'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Tersinkron otomatis ke seluruh tim secara realtime
                </p>
              </div>
              <button
                type="button"
                disabled={isSavingForm}
                onClick={() => setIsFormOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                  {formError}
                </div>
              )}

              {/* Perusahaan & Prioritas */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-8 relative space-y-1">
                  <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                    Perusahaan / Lokasi <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formClientName}
                    onChange={e => {
                      setFormClientName(e.target.value);
                      setShowClientSuggest(true);
                    }}
                    onFocus={() => setShowClientSuggest(true)}
                    onBlur={() => setTimeout(() => setShowClientSuggest(false), 160)}
                    placeholder="Contoh: PT Angkasa Pura Indonesia / Maybank..."
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-600"
                    required
                  />
                  {showClientSuggest && companySuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-20 max-h-44 overflow-y-auto py-1">
                      {companySuggestions.map(name => (
                        <button
                          key={name}
                          type="button"
                          onMouseDown={() => {
                            setFormClientName(name);
                            setShowClientSuggest(false);
                          }}
                          className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-emerald-50 cursor-pointer"
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="sm:col-span-4 space-y-1">
                  <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                    Prioritas
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['Normal', 'Tinggi'] as KendalaPriority[]).map(p => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setFormPriority(p)}
                        className={`py-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                          formPriority === p
                            ? p === 'Tinggi'
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Tautkan ke Jadwal (Opsional) */}
              {matchingClientSchedules.length > 0 && (
                <div className="space-y-1">
                  <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                    Tautkan ke Jadwal Kalender (Opsional)
                  </label>
                  <select
                    value={formScheduleId}
                    onChange={e => setFormScheduleId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 focus:outline-none focus:border-emerald-600"
                  >
                    <option value="">— Tidak ditautkan ke jadwal tertentu —</option>
                    {matchingClientSchedules.map(s => (
                      <option key={s.id} value={s.id}>
                        {formatShortIndoDate(s.start_date)} · {s.agenda_type || 'Riksa Uji'} · {s.client_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Objek K3 / Kategori */}
              <div className="space-y-1.5">
                <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                  Objek / Kategori
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {KENDALA_OBJECT_OPTIONS.map(opt => {
                    const active = formObject === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => setFormObject(opt.code)}
                        title={opt.fullName}
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer transition-all ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Nama Alat, Jumlah Unit, & Target Selesai */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-5 space-y-1">
                  <label className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider block">
                    Nama Alat / Area
                  </label>
                  <input
                    type="text"
                    value={formUnitLabel}
                    onChange={e => setFormUnitLabel(e.target.value)}
                    placeholder="Mis. Elevator, Grounding..."
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider block">
                    Kendala
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={formAffectedUnits}
                    onChange={e => setFormAffectedUnits(e.target.value)}
                    placeholder="Unit"
                    className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider block">
                    Total
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={formTotalUnits}
                    onChange={e => setFormTotalUnits(e.target.value)}
                    placeholder="Unit"
                    className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <label className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider block">
                    Target Selesai
                  </label>
                  <input
                    type="date"
                    value={formTargetDate}
                    onChange={e => setFormTargetDate(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              {/* Jenis Tindak Lanjut */}
              <div className="space-y-1.5">
                <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                  Jenis Tindak Lanjut
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {KENDALA_FOLLOWUP_OPTIONS.map(opt => (
                    <button
                      key={opt.type}
                      type="button"
                      onClick={() => {
                        setFormFollowupType(opt.type);
                        setFormFollowupTouched(true);
                      }}
                      className={`text-[11px] font-bold px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                        formFollowupType === opt.type
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <FollowupIcon type={opt.type} className="h-3 w-3" />
                      <span>{opt.type}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Status Penyelesaian */}
              <div className="space-y-1.5">
                <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                  Status Penyelesaian
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {KENDALA_STATUS_OPTIONS.map(st => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setFormStatus(st.id)}
                      className={`py-2 px-3 rounded-xl border text-xs font-extrabold cursor-pointer transition-all ${
                        formStatus === st.id
                          ? st.activeBtnCls
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Temuan Kendala */}
              <div className="space-y-1">
                <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                  Temuan Kendala / Tugas Revisi <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={formIssue}
                  onChange={e => {
                    const val = e.target.value;
                    setFormIssue(val);
                    if (!formFollowupTouched && val.trim()) {
                      setFormFollowupType(inferFollowupType(val));
                    }
                  }}
                  placeholder="Tuliskan temuan teknis atau hal yang perlu dibereskan..."
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600 resize-y"
                />
              </div>

              {/* Langkah Berikutnya & Progres */}
              <div className="grid grid-cols-1 gap-3">
                <div className="space-y-1">
                  <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                    Langkah Berikutnya yang Akan Dijalani (Opsional)
                  </label>
                  <input
                    type="text"
                    value={formNextAction}
                    onChange={e => setFormNextAction(e.target.value)}
                    placeholder="Contoh: Kirim penawaran perbaikan grounding ke pihak gedung minggu ini"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                    Catatan Progres Terkini
                  </label>
                  <textarea
                    rows={2}
                    value={formProgress}
                    onChange={e => setFormProgress(e.target.value)}
                    placeholder="Contoh: Menunggu konfirmasi jadwal dari teknisi klien..."
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600 resize-y"
                  />
                </div>
              </div>

              {/* Auto Checklist Toggle for new records */}
              {!editingRecord && (
                <button
                  type="button"
                  onClick={() => setFormAutoChecklist(v => !v)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ListChecks className="h-4 w-4 text-emerald-700 shrink-0" />
                    <div>
                      <span className="text-xs font-bold text-slate-800 block">
                        Buat 4 tahapan progres otomatis ({formFollowupType})
                      </span>
                      <span className="text-[10.5px] text-slate-500 block">
                        Memudahkan pemantauan langkah kerja yang akan dijalani satu per satu
                      </span>
                    </div>
                  </div>
                  <span
                    className={`h-5 w-5 rounded-md border flex items-center justify-center shrink-0 ${
                      formAutoChecklist
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white border-slate-300'
                    }`}
                  >
                    {formAutoChecklist && <Check className="h-3.5 w-3.5" />}
                  </span>
                </button>
              )}

              {/* PIC Internal */}
              <div className="space-y-1.5">
                <label className="text-[10.5px] font-extrabold text-slate-600 uppercase tracking-wider block">
                  PIC Internal (Opsional)
                </label>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 bg-slate-50 border border-slate-200 rounded-xl">
                  {internalManpower.map(m => {
                    const active = formPicIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          setFormPicIds(prev =>
                            prev.includes(m.id)
                              ? prev.filter(id => id !== m.id)
                              : [...prev, m.id]
                          )
                        }
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer transition-all ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {m.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={isSavingForm}
                onClick={() => setIsFormOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSavingForm}
                className="px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-xs font-extrabold text-white shadow-xs cursor-pointer"
              >
                {isSavingForm
                  ? 'Menyimpan...'
                  : editingRecord
                    ? 'Simpan Perubahan'
                    : 'Simpan Kendala'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Buka Hasil Riksa / Kegiatan langsung dari kendala */}
      <InspectionReportModal
        isOpen={Boolean(reportModalSchedule)}
        schedule={reportModalSchedule}
        allSchedules={schedules}
        units={units}
        manpowerList={manpowerList}
        activeUser={activeUser}
        recoverySource="kendala"
        onClose={() => setReportModalSchedule(null)}
        onSave={onSaveInspectionReport}
        onCreateContinuation={onCreateContinuationSchedule}
      />
    </div>
  );
}
