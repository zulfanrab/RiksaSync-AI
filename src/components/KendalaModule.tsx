import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Copy,
  FileSpreadsheet,
  History,
  List,
  MessageSquarePlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  InspectionReport,
  KendalaFollowupType,
  KendalaObjectCode,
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
import { toWibDate } from '../lib/dateUtils';
import InspectionReportModal from './InspectionReportModal';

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

type StatusFilter = 'ALL' | 'AKTIF' | KendalaStatus;
type ViewMode = 'list' | 'company';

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
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('AKTIF');
  const [objectFilter, setObjectFilter] = useState<'ALL' | 'NON_UNIT' | KendalaObjectCode>('ALL');
  const [followupFilter, setFollowupFilter] = useState<'ALL' | KendalaFollowupType>('ALL');
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState<string | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [copiedWa, setCopiedWa] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  // Inline quick progress update state
  const [updatingRecordId, setUpdatingRecordId] = useState<string | null>(null);
  const [quickProgressNote, setQuickProgressNote] = useState('');
  const [quickProgressStatus, setQuickProgressStatus] = useState<KendalaStatus>('Proses');
  const [expandedLogIds, setExpandedLogIds] = useState<Set<string>>(new Set());

  // Buka InspectionReportModal langsung dari kartu kendala
  const [reportModalSchedule, setReportModalSchedule] = useState<Schedule | null>(null);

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
  const [formIssue, setFormIssue] = useState('');
  const [formProgress, setFormProgress] = useState('');
  const [formPicIds, setFormPicIds] = useState<string[]>([]);
  const [formScheduleId, setFormScheduleId] = useState('');
  const [isSavingForm, setIsSavingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const formBackdrop = useBackdropDismiss(() => {
    if (!isSavingForm) setIsFormOpen(false);
  }, isFormOpen && !isSavingForm);

  const showToast = (text: string, tone: 'ok' | 'err' = 'ok') => {
    setToastMsg({ text, tone });
    setTimeout(() => {
      setToastMsg(prev => (prev?.text === text ? null : prev));
    }, 3000);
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

  // Statistik global KPI
  const kpi = useMemo(() => {
    const total = records.length;
    const belum = records.filter(r => r.status === 'Belum').length;
    const proses = records.filter(r => r.status === 'Proses').length;
    const selesai = records.filter(r => r.status === 'Selesai').length;
    const activeClients = new Set(
      records
        .filter(r => r.status !== 'Selesai')
        .map(r => (r.client_name || '').trim().toLowerCase())
        .filter(Boolean)
    ).size;
    const pct = total > 0 ? Math.round((selesai / total) * 100) : 0;
    return { total, belum, proses, selesai, aktif: belum + proses, activeClients, pct };
  }, [records]);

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

  // Jadwal terkait untuk opsi link manual di modal
  const matchingClientSchedules = useMemo(() => {
    const key = formClientName.trim().toLowerCase();
    if (!key) return [];
    return schedules
      .filter(s => s.status !== 'Cancelled' && (s.client_name || '').trim().toLowerCase().includes(key))
      .sort((a, b) => b.start_date.localeCompare(a.start_date))
      .slice(0, 8);
  }, [formClientName, schedules]);

  // Data hasil filter
  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter(r => {
      if (selectedCompanyFilter && r.client_name.trim().toLowerCase() !== selectedCompanyFilter) {
        return false;
      }
      if (statusFilter === 'AKTIF' && r.status === 'Selesai') return false;
      if (
        statusFilter !== 'ALL' &&
        statusFilter !== 'AKTIF' &&
        r.status !== statusFilter
      ) {
        return false;
      }
      if (objectFilter === 'NON_UNIT') {
        if (!['Survey', 'Meeting', 'Umum'].includes(r.object_category)) return false;
      } else if (objectFilter !== 'ALL' && r.object_category !== objectFilter) {
        return false;
      }
      if (followupFilter !== 'ALL' && r.followup_type !== followupFilter) return false;
      if (q) {
        const picNames = (r.pic_ids || []).map(id => mpNameById.get(id) || '').join(' ');
        const hay = `${r.client_name} ${r.object_category} ${r.unit_label || ''} ${r.followup_type} ${r.issue_description} ${r.progress_note} ${picNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    records,
    searchQuery,
    statusFilter,
    objectFilter,
    followupFilter,
    selectedCompanyFilter,
    mpNameById,
  ]);

  const companySummary = useMemo(
    () => buildCompanyKendalaSummary(records),
    [records]
  );

  // Hitungan objek untuk pill filter dinamis
  const objectCounts = useMemo(() => {
    const map = new Map<string, number>();
    records.forEach(r => {
      map.set(r.object_category, (map.get(r.object_category) || 0) + 1);
    });
    return map;
  }, [records]);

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
    setFormIssue(rec.issue_description);
    setFormProgress(rec.progress_note);
    setFormPicIds(
      (rec.pic_ids || []).filter(id => internalManpower.some(m => m.id === id))
    );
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
      const todayIso = toWibDate(new Date());
      const userLabel = activeUser || 'Tim';
      const parsedAff = formAffectedUnits.trim() ? Math.max(1, parseInt(formAffectedUnits, 10) || 1) : undefined;
      const parsedTot = formTotalUnits.trim() ? Math.max(parsedAff || 1, parseInt(formTotalUnits, 10) || 1) : undefined;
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
        pic_ids: formPicIds,
        schedule_id: formScheduleId || undefined,
        schedule_date: linkedSched?.start_date || editingRecord?.schedule_date,
        agenda_type: linkedSched?.agenda_type || editingRecord?.agenda_type,
        source: editingRecord?.source || 'manual',
        updates_log: prevLogs.slice(-15),
        updated_at: nowIso,
        updated_by: userLabel,
        created_at: editingRecord?.created_at || nowIso,
        created_by: editingRecord?.created_by || userLabel,
      };

      await onUpsertKendala(payload);
      setIsFormOpen(false);
      setEditingRecord(null);
      showToast(editingRecord ? 'Data kendala diperbarui & disinkronkan!' : 'Kendala baru berhasil dicatat!');
    } catch (err: any) {
      setFormError(err?.message || 'Gagal menyimpan data kendala.');
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleQuickStatusChange = async (rec: KendalaRecord, newStatus: KendalaStatus) => {
    if (rec.status === newStatus || busyId === rec.id) return;
    setBusyId(rec.id);
    try {
      const nowIso = new Date().toISOString();
      const todayIso = toWibDate(new Date());
      const userLabel = activeUser || 'Tim';
      const logs = Array.isArray(rec.updates_log) ? [...rec.updates_log] : [];
      logs.push({
        date: todayIso,
        status: newStatus,
        note: `Status diubah ke ${newStatus}`,
        by: userLabel,
      });
      await onUpsertKendala({
        ...rec,
        status: newStatus,
        updates_log: logs.slice(-15),
        updated_at: nowIso,
        updated_by: userLabel,
      });
      showToast(`${rec.client_name} → ${newStatus}`);
    } catch (err: any) {
      showToast(err?.message || 'Gagal memperbarui status.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveQuickProgress = async (rec: KendalaRecord) => {
    if (busyId === rec.id) return;
    const cleanNote = quickProgressNote.trim();
    if (!cleanNote && quickProgressStatus === rec.status) {
      setUpdatingRecordId(null);
      return;
    }
    setBusyId(rec.id);
    try {
      const nowIso = new Date().toISOString();
      const todayIso = toWibDate(new Date());
      const userLabel = activeUser || 'Tim';
      const logs = Array.isArray(rec.updates_log) ? [...rec.updates_log] : [];
      logs.push({
        date: todayIso,
        status: quickProgressStatus,
        note: cleanNote || `Status diubah ke ${quickProgressStatus}`,
        by: userLabel,
      });
      await onUpsertKendala({
        ...rec,
        status: quickProgressStatus,
        progress_note: cleanNote || rec.progress_note,
        updates_log: logs.slice(-15),
        updated_at: nowIso,
        updated_by: userLabel,
      });
      setUpdatingRecordId(null);
      setQuickProgressNote('');
      showToast('Progres berhasil disimpan!');
    } catch (err: any) {
      showToast(err?.message || 'Gagal menyimpan progres.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteClick = async (rec: KendalaRecord) => {
    if (!window.confirm(`Hapus catatan kendala untuk "${rec.client_name}"?`)) return;
    setBusyId(rec.id);
    try {
      await onDeleteKendala(rec);
      showToast('Catatan kendala dihapus.');
    } catch (err: any) {
      showToast(err?.message || 'Gagal menghapus kendala.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyWa = async () => {
    const labelParts: string[] = [];
    if (statusFilter === 'AKTIF') labelParts.push('Belum & Proses');
    else if (statusFilter !== 'ALL') labelParts.push(statusFilter);
    if (objectFilter === 'NON_UNIT') labelParts.push('Non-Unit');
    else if (objectFilter !== 'ALL') labelParts.push(objectFilter);
    if (selectedCompanyFilter) {
      const matched = records.find(r => r.client_name.trim().toLowerCase() === selectedCompanyFilter);
      if (matched) labelParts.push(matched.client_name);
    }
    const text = formatKendalaWhatsappRecap(
      filteredRecords,
      manpowerList,
      labelParts.join(' · ') || undefined
    );

    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {}
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {}
    }
    if (ok) {
      setCopiedWa(true);
      showToast('Rekap WA berhasil disalin!');
      setTimeout(() => setCopiedWa(false), 2000);
    }
  };

  const handleExportExcel = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const XLSX = await import('xlsx');
      const detailRows = filteredRecords.map((r, idx) => ({
        No: idx + 1,
        'Perusahaan / Lokasi': r.client_name,
        Objek: r.object_category,
        'Nama Alat / Unit': r.unit_label || '-',
        'Unit Terkendala': r.affected_units ?? '',
        'Total Unit': r.total_units ?? '',
        'Jenis Tindak Lanjut': r.followup_type,
        'Temuan Kendala / Revisi': r.issue_description,
        Status: r.status,
        'Progres Terbaru': r.progress_note || '-',
        'PIC Internal': (r.pic_ids || [])
          .map(id => mpNameById.get(id))
          .filter(Boolean)
          .join(', ') || '-',
        'Tgl Update': formatShortIndoDate(r.updated_at),
        'Diupdate Oleh': r.updated_by || '-',
        Sumber: r.source === 'report' ? 'Hasil Riksa / Kegiatan' : r.source === 'seed_2026' ? 'Rekap 2026' : 'Manual',
      }));

      const summaryRows = companySummary.map((row, idx) => ({
        No: idx + 1,
        'Perusahaan / Lokasi': row.clientName,
        Objek: row.objects.join(', '),
        'Total Unit': row.totalUnits || '',
        'Jumlah Kendala': row.totalIssues,
        Selesai: row.selesai,
        Proses: row.proses,
        Belum: row.belum,
        'Progres (%)': `${row.progressPct}%`,
        'Update Terakhir': formatShortIndoDate(row.latestUpdate),
      }));

      const wb = XLSX.utils.book_new();
      const ws1 = XLSX.utils.json_to_sheet(detailRows);
      ws1['!cols'] = [
        { wch: 5 },
        { wch: 28 },
        { wch: 10 },
        { wch: 20 },
        { wch: 14 },
        { wch: 11 },
        { wch: 22 },
        { wch: 42 },
        { wch: 10 },
        { wch: 38 },
        { wch: 20 },
        { wch: 14 },
        { wch: 15 },
        { wch: 20 },
      ];
      XLSX.utils.book_append_sheet(wb, ws1, 'Progres Kendala & Revisi');

      const ws2 = XLSX.utils.json_to_sheet(summaryRows);
      ws2['!cols'] = [
        { wch: 5 },
        { wch: 28 },
        { wch: 16 },
        { wch: 11 },
        { wch: 14 },
        { wch: 9 },
        { wch: 9 },
        { wch: 9 },
        { wch: 12 },
        { wch: 15 },
      ];
      XLSX.utils.book_append_sheet(wb, ws2, 'Ringkasan Per Perusahaan');

      const dateTag = toWibDate(new Date());
      XLSX.writeFile(wb, `Rekap_Kendala_Revisi_Aksara_${dateTag}.xlsx`);
      showToast('File Excel berhasil diunduh!');
    } catch (err: any) {
      showToast(err?.message || 'Gagal export Excel.', 'err');
    } finally {
      setIsExporting(false);
    }
  };

  const toggleLogExpand = (id: string) => {
    setExpandedLogIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="p-2 rounded-xl bg-amber-100 text-amber-700 border border-amber-200 shrink-0">
              <AlertTriangle className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <h2 className="font-black text-base sm:text-lg text-slate-800 tracking-tight">
              Database Kendala &amp; Revisi Klien
            </h2>
            <span className="text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">
              Tersambung 2 Arah dengan Hasil Riksa
            </span>
          </div>
          <p className="text-xs text-slate-500 font-medium leading-relaxed">
            Semua kendala dari <strong>Hasil Riksa / Hasil Kegiatan</strong> otomatis masuk ke sini. Perbarui progres, cetak rekap WA/Excel, atau langsung jadwalkan tindak lanjutnya dalam 1 klik.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyWa}
            className="text-xs font-bold px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 flex items-center gap-1.5 cursor-pointer active:scale-95"
          >
            {copiedWa ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedWa ? 'Tersalin!' : 'Salin WA'}</span>
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={handleExportExcel}
            className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
            <span>{isExporting ? 'Memproses...' : 'Export Excel'}</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="text-xs font-extrabold px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white shadow-sm flex items-center gap-1.5 cursor-pointer active:scale-95"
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
              : 'bg-rose-600 text-white border-rose-500'
          }`}
        >
          {toastMsg.tone === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-white" />
          )}
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* KPI Bento Cards (Klik untuk filter cepat!) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setViewMode('list');
            setStatusFilter('AKTIF');
          }}
          className={`text-left bg-white p-3.5 rounded-2xl border shadow-xs transition-all cursor-pointer ${
            statusFilter === 'AKTIF'
              ? 'border-amber-400 ring-2 ring-amber-500/15'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Kendala Aktif</span>
            <span className="text-sm">⚠️</span>
          </div>
          <p className="text-2xl font-black font-mono text-slate-800 mt-1 leading-none">
            {kpi.aktif}
          </p>
          <p className="text-[10px] text-amber-700 font-semibold mt-1">
            Di {kpi.activeClients} perusahaan
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('list');
            setStatusFilter('Belum');
          }}
          className={`text-left bg-white p-3.5 rounded-2xl border shadow-xs transition-all cursor-pointer ${
            statusFilter === 'Belum'
              ? 'border-rose-400 ring-2 ring-rose-500/15'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Belum Jalan</span>
            <span className="text-sm">🔴</span>
          </div>
          <p className="text-2xl font-black font-mono text-rose-600 mt-1 leading-none">
            {kpi.belum}
          </p>
          <p className="text-[10px] text-slate-500 font-medium mt-1">
            Perlu tindakan awal
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('list');
            setStatusFilter('Proses');
          }}
          className={`text-left bg-white p-3.5 rounded-2xl border shadow-xs transition-all cursor-pointer ${
            statusFilter === 'Proses'
              ? 'border-amber-400 ring-2 ring-amber-500/15'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Sedang Proses</span>
            <span className="text-sm">🟡</span>
          </div>
          <p className="text-2xl font-black font-mono text-amber-600 mt-1 leading-none">
            {kpi.proses}
          </p>
          <p className="text-[10px] text-slate-500 font-medium mt-1">
            Menunggu update / perbaikan
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('list');
            setStatusFilter('Selesai');
          }}
          className={`text-left bg-white p-3.5 rounded-2xl border shadow-xs transition-all cursor-pointer ${
            statusFilter === 'Selesai'
              ? 'border-emerald-400 ring-2 ring-emerald-500/15'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Tuntas / Selesai</span>
            <span className="text-sm font-mono font-bold text-emerald-600">{kpi.pct}%</span>
          </div>
          <p className="text-2xl font-black font-mono text-emerald-600 mt-1 leading-none">
            {kpi.selesai}
          </p>
          <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden mt-2">
            <div
              className="bg-emerald-500 h-full rounded-full transition-all duration-300"
              style={{ width: `${kpi.pct}%` }}
            />
          </div>
        </button>
      </div>

      {/* Mode Switch & Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          {/* View Tabs */}
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                viewMode === 'list'
                  ? 'bg-white text-slate-800 shadow-xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span>Daftar Kendala ({filteredRecords.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('company')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                viewMode === 'company'
                  ? 'bg-white text-slate-800 shadow-xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              <span>Ringkasan per Klien ({companySummary.length})</span>
            </button>
          </div>

          {/* Search & Followup dropdown */}
          {viewMode === 'list' && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 md:max-w-lg">
              <div className="relative flex-1 min-w-0">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Cari klien, objek, alat, kendala, atau progres..."
                  className="w-full bg-slate-50 focus:bg-white border border-slate-200 rounded-xl pl-8 pr-7 py-2 text-xs text-slate-700 focus:outline-none focus:border-amber-500"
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
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:border-amber-500 cursor-pointer"
              >
                <option value="ALL">Semua Tindak Lanjut</option>
                {KENDALA_FOLLOWUP_OPTIONS.map(opt => (
                  <option key={opt.type} value={opt.type}>
                    {opt.icon} {opt.type}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Filter Chips */}
        {viewMode === 'list' && (
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              {(
                [
                  { id: 'AKTIF', label: `Aktif (${kpi.aktif})` },
                  { id: 'ALL', label: `Semua (${kpi.total})` },
                  { id: 'Belum', label: `🔴 Belum (${kpi.belum})` },
                  { id: 'Proses', label: `🟡 Proses (${kpi.proses})` },
                  { id: 'Selesai', label: `🟢 Selesai (${kpi.selesai})` },
                ] as { id: StatusFilter; label: string }[]
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`text-[11px] font-bold px-3 py-1.5 rounded-full border transition-all whitespace-nowrap cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              {selectedCompanyFilter && (
                <button
                  type="button"
                  onClick={() => setSelectedCompanyFilter(null)}
                  className="text-[11px] font-bold px-2.5 py-1.5 rounded-full border bg-indigo-50 text-indigo-700 border-indigo-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <span>
                    🏢{' '}
                    {records.find(r => r.client_name.trim().toLowerCase() === selectedCompanyFilter)?.client_name ||
                      selectedCompanyFilter}
                  </span>
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              <button
                type="button"
                onClick={() => setObjectFilter('ALL')}
                className={`text-[10.5px] font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer ${
                  objectFilter === 'ALL'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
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
                  onClick={() => setObjectFilter(opt.code)}
                  className={`text-[10.5px] font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer ${
                    objectFilter === opt.code
                      ? 'bg-amber-600 text-white border-amber-600'
                      : `${opt.badgeCls} hover:opacity-90`
                  }`}
                >
                  {opt.label} ({objectCounts.get(opt.code) || 0})
                </button>
              ))}
              {(['Survey', 'Meeting', 'Umum'] as KendalaObjectCode[]).some(
                c => (objectCounts.get(c) || 0) > 0
              ) && (
                <button
                  type="button"
                  onClick={() => setObjectFilter('NON_UNIT')}
                  className={`text-[10.5px] font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer ${
                    objectFilter === 'NON_UNIT'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Non-Unit (
                  {(objectCounts.get('Survey') || 0) +
                    (objectCounts.get('Meeting') || 0) +
                    (objectCounts.get('Umum') || 0)}
                  )
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MAIN CONTENT */}
      {viewMode === 'list' ? (
        filteredRecords.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-2xl py-14 px-6 text-center space-y-2">
            <CheckCircle2 className="h-10 w-10 text-emerald-400 mx-auto" />
            <h3 className="font-extrabold text-slate-700 text-sm">
              Tidak ada kendala yang cocok dengan filter ini
            </h3>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Kendala dari <strong>Hasil Riksa / Kegiatan</strong> akan otomatis muncul di sini, atau klik tombol <strong>+ Catat Kendala</strong> untuk menambah catatan manual.
            </p>
            {(statusFilter !== 'ALL' || objectFilter !== 'ALL' || followupFilter !== 'ALL' || searchQuery || selectedCompanyFilter) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ALL');
                  setObjectFilter('ALL');
                  setFollowupFilter('ALL');
                  setSearchQuery('');
                  setSelectedCompanyFilter(null);
                }}
                className="mt-2 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-3.5 py-1.5 rounded-xl cursor-pointer"
              >
                Tampilkan Semua Kendala
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
            {filteredRecords.map(rec => {
              const objMeta = getKendalaObjectOption(rec.object_category);
              const followupMeta = getKendalaFollowupOption(rec.followup_type);
              const statusMeta = getKendalaStatusOption(rec.status);
              const unitPill = formatKendalaUnitPill(rec);
              const linkedSchedule = rec.schedule_id ? scheduleById.get(rec.schedule_id) : undefined;
              const picNames = (rec.pic_ids || [])
                .map(id => mpNameById.get(id))
                .filter(Boolean);
              const isUpdatingThis = updatingRecordId === rec.id;
              const isLogOpen = expandedLogIds.has(rec.id);
              const logs = Array.isArray(rec.updates_log) ? rec.updates_log : [];

              return (
                <div
                  key={rec.id}
                  className="bg-white border border-slate-200 hover:border-slate-300 rounded-2xl shadow-xs overflow-hidden relative flex flex-col transition-all"
                >
                  <div className={`absolute top-0 bottom-0 left-0 w-1.5 ${statusMeta.stripCls}`} />

                  <div className="p-4 pl-5 flex-1 flex flex-col gap-3">
                    {/* Top Row: Client & Inline Status Switcher */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <h3 className="font-extrabold text-slate-800 text-sm sm:text-base leading-snug break-words">
                          {rec.client_name}
                        </h3>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            title={objMeta.fullName}
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${objMeta.badgeCls}`}
                          >
                            {objMeta.label}
                          </span>
                          {unitPill && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-slate-50 text-slate-700 border-slate-200">
                              {unitPill}
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${followupMeta.badgeCls}`}
                          >
                            {followupMeta.icon} {followupMeta.shortLabel}
                          </span>
                          {linkedSchedule && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-emerald-50 text-emerald-700 border-emerald-200">
                              📅 Dari Hasil {linkedSchedule.agenda_type || 'Riksa'} · {formatShortIndoDate(linkedSchedule.start_date)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* 1-Click Status Switcher */}
                      <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-xl border border-slate-200 shrink-0">
                        {KENDALA_STATUS_OPTIONS.map(st => {
                          const active = rec.status === st.id;
                          return (
                            <button
                              key={st.id}
                              type="button"
                              disabled={busyId === rec.id}
                              onClick={() => handleQuickStatusChange(rec, st.id)}
                              className={`text-[10px] font-extrabold px-2 py-1 rounded-lg transition-all cursor-pointer disabled:opacity-50 ${
                                active
                                  ? st.activeBtnCls
                                  : 'text-slate-500 hover:text-slate-800 hover:bg-white/70'
                              }`}
                              title={`Ubah status ke ${st.label}`}
                            >
                              {st.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Temuan / Kendala */}
                    <div className="bg-slate-50/90 border border-slate-200/80 rounded-xl p-3 space-y-1">
                      <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400 block">
                        Temuan Kendala / Revisi
                      </span>
                      <p className="text-xs font-semibold text-slate-800 whitespace-pre-line leading-relaxed break-words">
                        {rec.issue_description}
                      </p>
                    </div>

                    {/* Progres Terbaru */}
                    <div className="bg-indigo-50/40 border border-indigo-100 rounded-xl p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-indigo-700">
                          Progres Terbaru
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium flex items-center gap-1">
                          <Clock className="h-3 w-3 text-slate-400" />
                          {formatShortIndoDate(rec.updated_at)}
                          {rec.updated_by ? ` · ${rec.updated_by}` : ''}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed break-words">
                        {rec.progress_note || 'Belum ada catatan progres.'}
                      </p>
                      {picNames.length > 0 && (
                        <div className="pt-1 flex items-center gap-1.5 flex-wrap text-[10px] text-indigo-800 font-bold">
                          <Users className="h-3 w-3 text-indigo-500 shrink-0" />
                          <span>PIC: {picNames.join(', ')}</span>
                        </div>
                      )}
                    </div>

                    {/* Inline Quick Progress Update Box */}
                    {isUpdatingThis && (
                      <div className="p-3 rounded-xl border border-amber-300 bg-amber-50/60 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-extrabold text-amber-900">
                            Update Progres Cepat
                          </span>
                          <div className="flex items-center gap-1">
                            {KENDALA_STATUS_OPTIONS.map(st => (
                              <button
                                key={st.id}
                                type="button"
                                onClick={() => setQuickProgressStatus(st.id)}
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border cursor-pointer ${
                                  quickProgressStatus === st.id
                                    ? st.activeBtnCls
                                    : 'bg-white text-slate-600 border-slate-200'
                                }`}
                              >
                                {st.emoji} {st.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <textarea
                          rows={2}
                          value={quickProgressNote}
                          onChange={e => setQuickProgressNote(e.target.value)}
                          placeholder="Tulis update terbaru (mis. sudah di-WA ke klien, menunggu penawaran, atau sudah selesai perbaikan)..."
                          className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setUpdatingRecordId(null)}
                            className="text-[11px] font-bold px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 cursor-pointer"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={busyId === rec.id}
                            onClick={() => handleSaveQuickProgress(rec)}
                            className="text-[11px] font-extrabold px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white cursor-pointer disabled:opacity-50"
                          >
                            Simpan Update
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Collapsible History Log */}
                    {isLogOpen && logs.length > 0 && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-1.5 max-h-40 overflow-y-auto">
                        {[...logs].reverse().map((entry, idx) => {
                          const eMeta = getKendalaStatusOption(entry.status);
                          return (
                            <div
                              key={idx}
                              className="text-[10.5px] flex items-start justify-between gap-2 border-b border-slate-200/60 last:border-b-0 pb-1.5 last:pb-0"
                            >
                              <div className="min-w-0 flex-1">
                                <span
                                  className={`inline-block text-[9px] font-extrabold px-1.5 py-0.5 rounded border mr-1.5 ${eMeta.badgeCls}`}
                                >
                                  {entry.status}
                                </span>
                                <span className="text-slate-700 font-medium break-words">
                                  {entry.note}
                                </span>
                              </div>
                              <span className="text-[9.5px] text-slate-400 font-mono shrink-0 whitespace-nowrap">
                                {formatShortIndoDate(entry.date)}
                                {entry.by ? ` · ${entry.by}` : ''}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Action Bar */}
                    <div className="mt-auto pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            if (isUpdatingThis) {
                              setUpdatingRecordId(null);
                            } else {
                              setUpdatingRecordId(rec.id);
                              setQuickProgressStatus(rec.status);
                              setQuickProgressNote(rec.progress_note || '');
                            }
                          }}
                          className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 flex items-center gap-1 cursor-pointer"
                        >
                          <MessageSquarePlus className="h-3.5 w-3.5" />
                          <span>Update Progres</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onScheduleFollowup(rec)}
                          className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 flex items-center gap-1 cursor-pointer"
                          title="Buat jadwal tindak lanjut / riksa ulang di kalender"
                        >
                          <CalendarPlus className="h-3.5 w-3.5" />
                          <span>Jadwalkan</span>
                        </button>

                        {linkedSchedule && (
                          <button
                            type="button"
                            onClick={() => setReportModalSchedule(linkedSchedule)}
                            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 flex items-center gap-1 cursor-pointer"
                            title="Buka Catatan Hasil Riksa / Kegiatan terkait"
                          >
                            <ClipboardCheck className="h-3.5 w-3.5" />
                            <span>Hasil Riksa</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        {logs.length > 1 && (
                          <button
                            type="button"
                            onClick={() => toggleLogExpand(rec.id)}
                            className="text-[10.5px] font-bold px-2 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center gap-1 cursor-pointer"
                            title="Lihat riwayat update"
                          >
                            <History className="h-3 w-3" />
                            <span>{logs.length}</span>
                            {isLogOpen ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(rec)}
                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                          title="Edit kendala"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === rec.id}
                          onClick={() => handleDeleteClick(rec)}
                          className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer disabled:opacity-50"
                          title="Hapus kendala"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* RINGKASAN PER PERUSAHAAN VIEW (Bebas #REF! dan bebas double-counting unit!) */
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="font-extrabold text-sm text-slate-800">
                Ringkasan Kendala &amp; Progres per Perusahaan
              </h3>
              <p className="text-[11px] text-slate-500">
                Total unit dihitung cerdas (tidak dobel saat 1 perusahaan punya beberapa tugas revisi di objek yang sama). Klik baris untuk melihat daftar kendalanya.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Perusahaan / Lokasi</th>
                  <th className="py-3 px-3">Objek</th>
                  <th className="py-3 px-3 text-center">Total Unit</th>
                  <th className="py-3 px-3 text-center">Jml Kendala</th>
                  <th className="py-3 px-3 text-center">Belum</th>
                  <th className="py-3 px-3 text-center">Proses</th>
                  <th className="py-3 px-3 text-center">Selesai</th>
                  <th className="py-3 px-4 min-w-[140px]">Progres</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {companySummary.map(row => (
                  <tr
                    key={row.clientKey}
                    onClick={() => {
                      setSelectedCompanyFilter(row.clientKey);
                      setStatusFilter('ALL');
                      setViewMode('list');
                    }}
                    className="hover:bg-amber-50/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4">
                      <span className="font-extrabold text-slate-800 block">
                        {row.clientName}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        Update: {formatShortIndoDate(row.latestUpdate)}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-1 flex-wrap">
                        {row.objects.map(code => {
                          const meta = getKendalaObjectOption(code);
                          return (
                            <span
                              key={code}
                              className={`text-[9.5px] font-extrabold px-1.5 py-0.5 rounded border ${meta.badgeCls}`}
                            >
                              {meta.label}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-bold text-slate-700">
                      {row.totalUnits > 0 ? row.totalUnits : '-'}
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-extrabold text-slate-800">
                      {row.totalIssues}
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-bold text-rose-600">
                      {row.belum}
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-bold text-amber-600">
                      {row.proses}
                    </td>
                    <td className="py-3 px-3 text-center font-mono font-bold text-emerald-600">
                      {row.selesai}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              row.progressPct === 100
                                ? 'bg-emerald-500'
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
                ))}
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

      {/* CREATE / EDIT MODAL */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-[110] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          {...formBackdrop}
        >
          <form
            onSubmit={handleSaveForm}
            onClick={e => e.stopPropagation()}
            className="bg-white w-full sm:max-w-xl max-h-[92vh] sm:rounded-2xl rounded-t-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-100 text-amber-700 border border-amber-200">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-800 text-sm sm:text-base">
                    {editingRecord ? 'Edit Catatan Kendala' : 'Catat Kendala / Revisi Baru'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Tersinkron otomatis ke seluruh tim secara realtime
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSavingForm}
                onClick={() => setIsFormOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                  {formError}
                </div>
              )}

              {/* Perusahaan / Klien */}
              <div className="relative space-y-1">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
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
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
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
                        className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-amber-50 cursor-pointer"
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Tautkan ke Jadwal (Opsional bila klien ada di kalender) */}
              {matchingClientSchedules.length > 0 && (
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
                    Tautkan ke Jadwal Kalender (Opsional)
                  </label>
                  <select
                    value={formScheduleId}
                    onChange={e => setFormScheduleId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 focus:outline-none focus:border-amber-500"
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
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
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
                        className={`text-[11px] font-extrabold px-2.5 py-1 rounded-lg border cursor-pointer transition-all ${
                          active
                            ? 'bg-slate-800 text-white border-slate-800 shadow-2xs'
                            : `${opt.badgeCls} hover:opacity-90`
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Nama Alat & Jumlah Unit (Opsional & Natural) */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-6 space-y-1">
                  <label className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider block">
                    Nama Alat / Area (Opsional)
                  </label>
                  <input
                    type="text"
                    value={formUnitLabel}
                    onChange={e => setFormUnitLabel(e.target.value)}
                    placeholder="Mis. Elevator, Jalur Grounding..."
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <label className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider block">
                    Unit Kendala
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={formAffectedUnits}
                    onChange={e => setFormAffectedUnits(e.target.value)}
                    placeholder="Ops."
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <label className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider block">
                    Total Unit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={formTotalUnits}
                    onChange={e => setFormTotalUnits(e.target.value)}
                    placeholder="Ops."
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              {/* Jenis Tindak Lanjut & Status */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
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
                      className={`text-[11px] font-bold px-2.5 py-1.5 rounded-lg border cursor-pointer transition-all ${
                        formFollowupType === opt.type
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {opt.icon} {opt.type}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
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
                      {st.emoji} {st.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Temuan Kendala */}
              <div className="space-y-1">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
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
                  placeholder="Tuliskan temuan atau hal yang perlu dibereskan..."
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500 resize-y"
                />
              </div>

              {/* Progres */}
              <div className="space-y-1">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
                  Catatan Progres / Status Terakhir
                </label>
                <textarea
                  rows={2}
                  value={formProgress}
                  onChange={e => setFormProgress(e.target.value)}
                  placeholder="Contoh: Menunggu respon klien / perbaikan estimasi Januari..."
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500 resize-y"
                />
              </div>

              {/* PIC Internal */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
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
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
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
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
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
                className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-xs font-extrabold text-white shadow-sm cursor-pointer"
              >
                {isSavingForm ? 'Menyimpan...' : editingRecord ? 'Simpan Perubahan' : 'Simpan Kendala'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Buka Hasil Riksa / Kegiatan langsung dari kartu kendala */}
      <InspectionReportModal
        isOpen={Boolean(reportModalSchedule)}
        schedule={reportModalSchedule}
        units={units}
        manpowerList={manpowerList}
        activeUser={activeUser}
        onClose={() => setReportModalSchedule(null)}
        onSave={onSaveInspectionReport}
        onCreateContinuation={onCreateContinuationSchedule}
      />
    </div>
  );
}
