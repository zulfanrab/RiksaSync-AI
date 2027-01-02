/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modul Follow Up Klien (Satu Menu, Satu Halaman):
 * 1. Baris atas: Cari klien, "+ Follow Up" (utama), "+ Klien", utilitas (Perlu Dicek, Impor CSV, Pengaturan)
 * 2. 4 Kartu angka klikable untuk memfilter daftar: Telat FU, Jadwal hari ini, Waktunya reach-out, Lewat jatuh tempo
 * 3. Daftar klien prioritas dengan chip filter + WhatsApp & "Catat FU" langsung per baris
 * 4. Ringkasan bulan ini (bisa dilipat): KPI, retensi layanan, grafik 6 bulan, evaluasi tidak lanjut, Salin WA & Ekspor PDF
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  Plus,
  UserPlus,
  MessageCircle,
  Send,
  Clock,
  CalendarClock,
  BellRing,
  AlertOctagon,
  ChevronDown,
  ChevronUp,
  FileDown,
  Copy,
  Check,
  RefreshCcw,
  Upload,
  Settings,
  AlertTriangle,
  Database,
  X,
  History,
  List,
  Pencil,
} from 'lucide-react';
import {
  DEFAULT_FOLLOWUP_SETTINGS,
  type ComputedClientRow,
  type FollowUpCardFilter,
  type FollowUpChipFilter,
  type FollowUpClient,
  type FollowUpJob,
  type FollowUpLog,
  type FollowUpMasterOption,
  type FollowUpPerluDicek,
  type FollowUpSettings,
} from '../../types/followup';
import {
  MONTH_NAMES_ID,
  buildMonthlySummary,
  buildWhatsappUrlFromPhone,
  computeAllClientRows,
  formatShortIndoDate,
  getTodayWibIso,
  matchesCardFilter,
  matchesChipFilter,
  matchesSearchQuery,
} from '../../lib/followUpEngine';
import { loadFollowUpBundle } from '../../lib/followUpService';
import { runFollowUpCsvImport } from '../../lib/followUpImporter';
import {
  buildFollowUpWhatsappSummary,
  exportFollowUpMonthlyPdf,
} from '../../lib/followUpExport';
import FollowUpActionPanel from './FollowUpActionPanel';
import ClientFormPanel from './ClientFormPanel';
import ClientDetailPanel from './ClientDetailPanel';
import {
  FollowUpImportModal,
  FollowUpPerluDicekModal,
  FollowUpSettingsModal,
} from './FollowUpUtilitiesModals';

interface FollowUpModuleProps {
  isActive: boolean;
  activeUser: string;
  onClientsChanged?: () => void;
}

const CHIP_DEFS: Array<{ id: FollowUpChipFilter; label: string }> = [
  { id: 'perlu_tindakan', label: 'Perlu tindakan' },
  { id: 'semua', label: 'Semua' },
  { id: 'belum_fu', label: 'Belum di-FU' },
  { id: 'dalam_proses', label: 'Dalam proses' },
  { id: 'deal', label: 'Deal' },
  { id: 'tidak_lanjut', label: 'Tidak lanjut' },
];

function getStatusBadgeClass(status: string): string {
  if (status === 'Deal' || status === 'Penagihan') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (status === 'Tidak lanjut') {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (status === 'Dalam proses' || status === 'Baru dihubungi' || status === 'SURVEY') {
    return 'bg-sky-50 text-sky-800 border-sky-200';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

export default function FollowUpModule({
  isActive,
  activeUser,
  onClientsChanged,
}: FollowUpModuleProps) {
  const todayWib = useMemo(() => getTodayWibIso(), []);
  const currentYear = Number(todayWib.slice(0, 4)) || 2027;
  const currentMonth = Number(todayWib.slice(5, 7)) || 1;

  // Data states
  const [clients, setClients] = useState<FollowUpClient[]>([]);
  const [logs, setLogs] = useState<FollowUpLog[]>([]);
  const [jobs, setJobs] = useState<FollowUpJob[]>([]);
  const [masterOptions, setMasterOptions] = useState<FollowUpMasterOption[]>([]);
  const [perluDicek, setPerluDicek] = useState<FollowUpPerluDicek[]>([]);
  const [settings, setSettings] = useState<FollowUpSettings>(DEFAULT_FOLLOWUP_SETTINGS);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [schemaMissing, setSchemaMissing] = useState(false);

  // Filter & view states
  const [listViewMode, setListViewMode] = useState<'clients' | 'recent_logs'>('clients');
  const [searchQuery, setSearchQuery] = useState('');
  const [cardFilter, setCardFilter] = useState<FollowUpCardFilter>(null);
  const [chipFilter, setChipFilter] = useState<FollowUpChipFilter>('perlu_tindakan');
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [logsVisibleLimit, setLogsVisibleLimit] = useState(40);

  // Ringkasan bulanan (default terbuka di desktop, terlipat di HP agar daftar cepat terlihat)
  const [summaryOpen, setSummaryOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [summaryMonth, setSummaryMonth] = useState<number>(currentMonth);
  const [summaryYear, setSummaryYear] = useState<number>(currentYear);
  const [copiedWa, setCopiedWa] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Panel & modal states
  const [fuPanelOpen, setFuPanelOpen] = useState(false);
  const [fuTargetClient, setFuTargetClient] = useState<FollowUpClient | null>(null);
  const [editingLog, setEditingLog] = useState<FollowUpLog | null>(null);

  const [clientFormOpen, setClientFormOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<FollowUpClient | null>(null);

  const [detailClientId, setDetailClientId] = useState<string | null>(null);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [quickSyncing, setQuickSyncing] = useState(false);
  const [quickSyncProgress, setQuickSyncProgress] = useState('');
  const [perluDicekOpen, setPerluDicekOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const fetchData = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    else setRefreshing(true);
    setErrorMsg(null);
    try {
      const bundle = await loadFollowUpBundle();
      setClients(bundle.clients);
      setLogs(bundle.logs);
      setJobs(bundle.jobs);
      setMasterOptions(bundle.masterOptions);
      setPerluDicek(bundle.perluDicek);
      setSettings(bundle.settings);
      setSchemaMissing(Boolean(bundle.schemaMissing));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memuat data Follow Up Klien.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Reset pagination ketika filter berubah
  useEffect(() => {
    setVisibleLimit(40);
    setLogsVisibleLimit(40);
  }, [searchQuery, cardFilter, chipFilter, listViewMode]);

  // Mesin hitung dinamis (langsung berubah seketika setelah simpan/edit/hapus)
  const computedRows = useMemo(
    () => computeAllClientRows(clients, logs, jobs, todayWib, settings),
    [clients, logs, jobs, todayWib, settings]
  );

  // Hitungan 4 kartu angka
  const cardCounts = useMemo(() => {
    let telatFu = 0;
    let jadwalHariIni = 0;
    let waktunyaReachout = 0;
    let lewatJatuhTempo = 0;
    for (const r of computedRows) {
      if (r.isTelatFu) telatFu++;
      if (r.isJadwalHariIni) jadwalHariIni++;
      if (r.statusReachout === 'Waktunya reach-out') waktunyaReachout++;
      if (r.statusReachout === 'Lewat jatuh tempo') lewatJatuhTempo++;
    }
    return { telatFu, jadwalHariIni, waktunyaReachout, lewatJatuhTempo };
  }, [computedRows]);

  // Hitungan chip filter
  const chipCounts = useMemo(() => {
    const counts: Record<FollowUpChipFilter, number> = {
      perlu_tindakan: 0,
      semua: computedRows.length,
      belum_fu: 0,
      dalam_proses: 0,
      deal: 0,
      tidak_lanjut: 0,
    };
    for (const r of computedRows) {
      if (matchesChipFilter(r, 'perlu_tindakan')) counts.perlu_tindakan++;
      if (matchesChipFilter(r, 'belum_fu')) counts.belum_fu++;
      if (matchesChipFilter(r, 'dalam_proses')) counts.dalam_proses++;
      if (matchesChipFilter(r, 'deal')) counts.deal++;
      if (matchesChipFilter(r, 'tidak_lanjut')) counts.tidak_lanjut++;
    }
    return counts;
  }, [computedRows]);

  // Daftar klien terfilter (jika kartu angka diklik, memfilter langsung dari seluruh klien agar akurat)
  const filteredRows = useMemo(() => {
    return computedRows.filter((row) => {
      if (!matchesSearchQuery(row, searchQuery)) return false;
      if (cardFilter) return matchesCardFilter(row, cardFilter);
      return matchesChipFilter(row, chipFilter);
    });
  }, [computedRows, searchQuery, cardFilter, chipFilter]);

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleLimit),
    [filteredRows, visibleLimit]
  );

  // Daftar kronologis seluruh histori FU terbaru (31 Des 2026 paling atas, dst.)
  const clientMapById = useMemo(() => {
    const map = new Map<string, FollowUpClient>();
    clients.forEach((c) => map.set(c.id, c));
    return map;
  }, [clients]);

  const recentLogsFiltered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const active = logs.filter((l) => !l.deleted_at);
    const sorted = [...active].sort((a, b) => {
      const d = (b.tanggal_fu || '').localeCompare(a.tanggal_fu || '');
      if (d !== 0) return d;
      const bRow = b.baris_excel ?? 0;
      const aRow = a.baris_excel ?? 0;
      if (bRow !== aRow) return bRow - aRow;
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
    if (!q) return sorted;
    return sorted.filter((l) => {
      const cl = clientMapById.get(l.client_id);
      return `${cl?.client_name || ''} ${cl?.kode_klien || l.kode_klien || ''} ${l.isi || ''} ${l.tahap || ''} ${l.pic_internal || ''} ${l.kanal || ''} ${l.tanggal_fu || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [logs, searchQuery, clientMapById]);

  const visibleRecentLogs = useMemo(
    () => recentLogsFiltered.slice(0, logsVisibleLimit),
    [recentLogsFiltered, logsVisibleLimit]
  );

  // Ringkasan bulanan
  const targetYm = `${summaryYear}-${String(summaryMonth).padStart(2, '0')}`;
  const monthlySummary = useMemo(
    () => buildMonthlySummary(computedRows, logs, targetYm),
    [computedRows, logs, targetYm]
  );

  const availableYears = useMemo(() => {
    const yrs = new Set<number>([currentYear, currentYear - 1, 2026, 2027]);
    logs.forEach((l) => {
      const y = Number((l.tanggal_fu || '').slice(0, 4));
      if (y >= 2020 && y <= 2100) yrs.add(y);
    });
    return Array.from(yrs).sort((a, b) => b - a);
  }, [logs, currentYear]);

  // Klien yang sedang dibuka di Detail Panel
  const activeDetailRow: ComputedClientRow | null = useMemo(
    () => (detailClientId ? computedRows.find((r) => r.client.id === detailClientId) || null : null),
    [computedRows, detailClientId]
  );

  const deletedLogsForDetail = useMemo(
    () =>
      detailClientId
        ? logs
            .filter((l) => l.client_id === detailClientId && Boolean(l.deleted_at))
            .sort((a, b) => (b.deleted_at || '').localeCompare(a.deleted_at || ''))
        : [],
    [logs, detailClientId]
  );

  // Handlers
  const handleToggleCard = (card: Exclude<FollowUpCardFilter, null>) => {
    setCardFilter((prev) => (prev === card ? null : card));
  };

  const handleOpenCatatFu = (client: FollowUpClient | null) => {
    setEditingLog(null);
    setFuTargetClient(client);
    setFuPanelOpen(true);
  };

  const handleFuSaved = (savedLog: FollowUpLog, isEdit: boolean) => {
    setLogs((prev) => {
      if (isEdit) return prev.map((l) => (l.id === savedLog.id ? savedLog : l));
      return [savedLog, ...prev];
    });
    setFuPanelOpen(false);
    setEditingLog(null);
    showToast(isEdit ? 'Catatan follow up diperbarui.' : 'Follow up tersimpan & daftar langsung diperbarui.');
  };

  const handleLogDeleted = (deletedLog: FollowUpLog) => {
    setLogs((prev) => prev.map((l) => (l.id === deletedLog.id ? deletedLog : l)));
    showToast('Catatan follow up dihapus (riwayat pengedit tetap tercatat).');
  };

  const handleClientSaved = (saved: FollowUpClient, isEdit: boolean) => {
    setClients((prev) => {
      if (isEdit) return prev.map((c) => (c.id === saved.id ? saved : c));
      return [saved, ...prev];
    });
    onClientsChanged?.();
    showToast(isEdit ? 'Data klien diperbarui.' : `Klien ${saved.client_name} berhasil ditambahkan.`);
  };

  const handleJobAdded = (job: FollowUpJob) => {
    setJobs((prev) => [job, ...prev]);
    showToast('Riwayat pekerjaan disimpan — jatuh tempo klien otomatis diperbarui.');
  };

  const handleJobDeleted = (jobId: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
    showToast('Riwayat pekerjaan dihapus.');
  };

  const handleMasterOptionAdded = (option: FollowUpMasterOption) => {
    setMasterOptions((prev) => {
      if (prev.some((p) => p.id === option.id)) return prev;
      return [...prev, option];
    });
  };

  const handleCopyWhatsappSummary = async () => {
    const text = buildFollowUpWhatsappSummary(monthlySummary, computedRows);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedWa(true);
      showToast('Rekap laporan manajemen disalin — siap tempel ke WhatsApp.');
      setTimeout(() => setCopiedWa(false), 2500);
    } catch {
      window.prompt('Salin teks laporan WhatsApp berikut:', text);
    }
  };

  const handleQuickSyncBundled2026 = async () => {
    setQuickSyncing(true);
    setQuickSyncProgress('Memuat snapshot Google Sheet Database_Follow_Up_revisi...');
    setErrorMsg(null);
    try {
      const { FOLLOWUP_SNAPSHOT_FILES } = await import('../../data/followUpSnapshot2026');
      const res = await runFollowUpCsvImport(FOLLOWUP_SNAPSHOT_FILES, activeUser, (msg) =>
        setQuickSyncProgress(msg)
      );
      await fetchData({ silent: true });
      onClientsChanged?.();
      showToast(
        `Sinkronisasi selesai! ${res.clientsUpserted} klien, ${res.fuInserted} histori FU, ${res.jobsInserted} pekerjaan masuk (0 duplikat).`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyinkronkan data Google Sheet 2026.');
    } finally {
      setQuickSyncing(false);
      setQuickSyncProgress('');
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const fileName = await exportFollowUpMonthlyPdf(monthlySummary, computedRows, activeUser);
      showToast(`PDF berhasil diunduh: ${fileName}`);
    } catch (err: any) {
      showToast(err?.message || 'Gagal mengekspor PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const cardDefs: Array<{
    id: Exclude<FollowUpCardFilter, null>;
    label: string;
    value: number;
    sub: string;
    icon: React.ReactNode;
    accentText: string;
    accentBg: string;
    activeRing: string;
  }> = [
    {
      id: 'telat_fu',
      label: 'Telat FU',
      value: cardCounts.telatFu,
      sub: 'Lewat batas pengingat',
      icon: <Clock className="h-3.5 w-3.5 text-rose-600" />,
      accentText: cardCounts.telatFu > 0 ? 'text-rose-700' : 'text-slate-900',
      accentBg: 'bg-rose-50',
      activeRing: 'border-rose-500 ring-2 ring-rose-200 bg-rose-50/40',
    },
    {
      id: 'jadwal_hari_ini',
      label: 'Jadwal Hari Ini',
      value: cardCounts.jadwalHariIni,
      sub: 'Batas / janji FU hari ini',
      icon: <CalendarClock className="h-3.5 w-3.5 text-amber-600" />,
      accentText: cardCounts.jadwalHariIni > 0 ? 'text-amber-700' : 'text-slate-900',
      accentBg: 'bg-amber-50',
      activeRing: 'border-amber-500 ring-2 ring-amber-200 bg-amber-50/40',
    },
    {
      id: 'waktunya_reachout',
      label: 'Waktunya Reach-Out',
      value: cardCounts.waktunyaReachout,
      sub: `H-${settings.mulai_reachout_bulan} bln jatuh tempo`,
      icon: <BellRing className="h-3.5 w-3.5 text-sky-600" />,
      accentText: cardCounts.waktunyaReachout > 0 ? 'text-sky-700' : 'text-slate-900',
      accentBg: 'bg-sky-50',
      activeRing: 'border-sky-500 ring-2 ring-sky-200 bg-sky-50/40',
    },
    {
      id: 'lewat_jatuh_tempo',
      label: 'Lewat Jatuh Tempo',
      value: cardCounts.lewatJatuhTempo,
      sub: 'Belum di-FU siklus ini',
      icon: <AlertOctagon className="h-3.5 w-3.5 text-orange-600" />,
      accentText: cardCounts.lewatJatuhTempo > 0 ? 'text-orange-700' : 'text-slate-900',
      accentBg: 'bg-orange-50',
      activeRing: 'border-orange-500 ring-2 ring-orange-200 bg-orange-50/40',
    },
  ];

  const maxTrendBar = Math.max(1, ...monthlySummary.trend6Months.map((t) => t.totalFu));

  if (!isActive && loading) return null;

  return (
    <div className="space-y-4 pb-6">
      {/* Toast Feedback */}
      {toastMsg && (
        <div className="fixed bottom-20 md:bottom-6 right-4 z-50 max-w-sm px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-xl flex items-center gap-2">
          <Check className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* 1. BARIS ATAS: Judul Ringkas + Cari Klien + "+ Follow Up" + "+ Klien" */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
                Follow Up Klien
              </h2>
              <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-mono">
                {clients.length} klien
              </span>
            </div>
            <p className="text-[11.5px] text-slate-500 mt-0.5">
              Pantau klien lama &amp; baru, catat interaksi cepat, dan jaga retensi layanan Aksara.
            </p>
          </div>

          {/* Utilitas ringkas */}
          <div data-tour="fu-utils" className="flex items-center gap-1.5 flex-wrap">
            {perluDicek.length > 0 && (
              <button
                type="button"
                onClick={() => setPerluDicekOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[11px] font-bold cursor-pointer"
              >
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                <span>Perlu Dicek</span>
                <span className="px-1.5 py-0.2 rounded-full bg-amber-600 text-white text-[10px] font-mono">
                  {perluDicek.length}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer"
              title="Impor langsung 1 file Excel (.xlsx) dari Google Sheet atau 5 file CSV"
            >
              <Upload className="h-3.5 w-3.5 text-emerald-700" />
              <span className="hidden sm:inline">Impor Excel / CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
              title="Pengaturan batas FU & dropdown"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fetchData({ silent: true })}
              disabled={refreshing}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer disabled:opacity-50"
              title="Muat ulang data"
            >
              <RefreshCcw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Search + Primary "+ Follow Up" + "+ Klien" */}
        <div data-tour="fu-topbar" className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama klien, kode K-..., PIC, grup, atau cuplikan FU..."
              className="w-full pl-9 pr-8 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Hapus pencarian"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenCatatFu(null)}
              disabled={schemaMissing}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shadow-xs active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Follow Up</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingClient(null);
                setClientFormOpen(true);
              }}
              disabled={schemaMissing}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-extrabold disabled:opacity-50 cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5 text-emerald-700" />
              <span>+ Klien</span>
            </button>
          </div>
        </div>
      </div>

      {/* Notice bila migrasi SQL Supabase belum dijalankan */}
      {schemaMissing && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-1.5">
          <div className="flex items-center gap-2 font-extrabold">
            <Database className="h-4 w-4 text-amber-700 shrink-0" />
            <span>Tabel Follow Up belum tersedia di Supabase</span>
          </div>
          <p className="text-amber-900">
            Jalankan file migrasi <code className="font-mono font-bold">migrations/011_followup_klien_and_2027.sql</code> di Supabase SQL Editor satu kali, lalu tekan tombol Muat Ulang di kanan atas.
          </p>
        </div>
      )}

      {/* Error State */}
      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => fetchData()}
            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold shrink-0 cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Notice bila belum ada histori FU/Pekerjaan yg diimpor */}
      {!loading && !schemaMissing && clients.length > 0 && logs.length === 0 && jobs.length === 0 && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="font-extrabold">
              Siap Sinkronkan Data Google Sheet 2026 (Database_Follow_Up_revisi)
            </p>
            <p className="text-[11.5px] text-emerald-900/85 mt-0.5">
              {quickSyncing
                ? quickSyncProgress || 'Sedang menyinkronkan data ke Supabase...'
                : `Klik tombol kanan untuk langsung memasukkan 225 klien, 575 histori FU 2026, & 632 riwayat pekerjaan + link Drive (otomatis gabung anti-duplikat dengan ${clients.length} klien jadwal).`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={quickSyncing}
              onClick={handleQuickSyncBundled2026}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold disabled:opacity-60 cursor-pointer shadow-xs"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{quickSyncing ? 'Menyinkronkan...' : 'Sinkronkan Data 2026 (1-Klik)'}</span>
            </button>
            <button
              type="button"
              disabled={quickSyncing}
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-100/60 text-emerald-900 text-xs font-bold cursor-pointer"
            >
              <span>Pilih File Lain</span>
            </button>
          </div>
        </div>
      )}

      {/* 2. EMPAT KARTU ANGKA KLIKABLE */}
      <div data-tour="fu-kpi-cards" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {cardDefs.map((c) => {
          const isSelected = cardFilter === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => handleToggleCard(c.id)}
              className={`text-left bg-white border p-3.5 rounded-2xl transition-all cursor-pointer flex flex-col justify-between ${
                isSelected
                  ? c.activeRing
                  : 'border-slate-200 hover:border-slate-300 hover:shadow-2xs'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                  {c.label}
                </span>
                <span className={`p-1.5 rounded-lg ${c.accentBg}`}>{c.icon}</span>
              </div>
              <div className="mt-2">
                <span
                  className={`text-2xl font-black font-mono tabular-nums leading-none ${c.accentText}`}
                >
                  {loading ? '—' : c.value}
                </span>
                <p className="text-[11px] text-slate-500 mt-1.5 truncate">
                  {isSelected ? 'Filter aktif · klik untuk reset' : c.sub}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* 3. DAFTAR KLIEN + RIWAYAT FU TERBARU + CHIP FILTER */}
      <div data-tour="fu-client-list" className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
        {/* Baris Mode Tampilan & Chip Filter */}
        <div data-tour="fu-filter-bar" className="px-3.5 sm:px-4 py-3 border-b border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200/70">
              <button
                type="button"
                onClick={() => setListViewMode('clients')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  listViewMode === 'clients'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>Daftar Klien</span>
                <span className="text-[10px] font-mono text-slate-400">{filteredRows.length}</span>
              </button>
              <button
                type="button"
                onClick={() => setListViewMode('recent_logs')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  listViewMode === 'recent_logs'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span>Riwayat FU Terbaru</span>
                <span className="text-[10px] font-mono text-emerald-700 font-bold">
                  {recentLogsFiltered.length}
                </span>
              </button>
            </div>

            {cardFilter && listViewMode === 'clients' && (
              <button
                type="button"
                onClick={() => setCardFilter(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
              >
                <span>Filter kartu: {cardDefs.find((d) => d.id === cardFilter)?.label}</span>
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {listViewMode === 'clients' && (
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              {CHIP_DEFS.map((chip) => {
                const active = !cardFilter && chipFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => {
                      setCardFilter(null);
                      setChipFilter(chip.id);
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`text-[10px] font-mono ${
                        active ? 'text-emerald-300' : 'text-slate-400'
                      }`}
                    >
                      {chipCounts[chip.id]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Loading Skeleton */}
        {loading ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="p-4 animate-pulse flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-48 bg-slate-200 rounded" />
                  <div className="h-3 w-72 bg-slate-100 rounded" />
                </div>
                <div className="h-8 w-24 bg-slate-100 rounded-xl" />
              </div>
            ))}
          </div>
        ) : listViewMode === 'recent_logs' ? (
          /* TAB RIWAYAT FU KRONOLOGIS (Terbaru di atas, ala Sheet Follow Up) */
          visibleRecentLogs.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <p className="text-sm font-extrabold text-slate-800">
                {logs.length === 0 ? 'Belum ada catatan follow up tersimpan' : 'Tidak ada riwayat FU cocok dengan pencarian'}
              </p>
              <p className="text-xs text-slate-500">
                {logs.length === 0
                  ? 'Klik "+ Follow Up" untuk mulai mencatat atau "Impor CSV" untuk memuat histori 2026.'
                  : 'Coba ubah kata kunci pencarian di kotak atas.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {visibleRecentLogs.map((log) => {
                const cl = clientMapById.get(log.client_id);
                return (
                  <div
                    key={log.id}
                    onClick={() => cl && setDetailClientId(cl.id)}
                    className="px-3.5 sm:px-4 py-3 hover:bg-slate-50/90 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-mono font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                          {formatShortIndoDate(log.tanggal_fu)}
                        </span>
                        <span className="text-sm font-extrabold text-slate-900">
                          {cl?.client_name || log.kode_klien || 'Klien'}
                        </span>
                        {(cl?.kode_klien || log.kode_klien) && (
                          <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            {cl?.kode_klien || log.kode_klien}
                          </span>
                        )}
                        {log.tahap && (
                          <span
                            className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${getStatusBadgeClass(
                              log.tahap
                            )}`}
                          >
                            {log.tahap}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        {log.isi || <span className="italic text-slate-400">(Tanpa keterangan isi)</span>}
                      </p>
                      <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-500">
                        {log.pic_internal && <span>PIC: <strong className="text-slate-700">{log.pic_internal}</strong></span>}
                        {log.kanal && <span>· {log.kanal}</span>}
                        {log.fu_berikutnya && (
                          <span className="text-sky-700 font-semibold">
                            · Jadwal FU berikut: {formatShortIndoDate(log.fu_berikutnya)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {cl && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setFuTargetClient(cl);
                              setEditingLog(log);
                              setFuPanelOpen(true);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                            title="Edit catatan FU ini"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenCatatFu(cl)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>FU Baru</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

              {recentLogsFiltered.length > logsVisibleLimit && (
                <div className="p-3 text-center bg-slate-50/60">
                  <button
                    type="button"
                    onClick={() => setLogsVisibleLimit((prev) => prev + 40)}
                    className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Tampilkan 40 riwayat lagi ({recentLogsFiltered.length - logsVisibleLimit} tersisa)
                  </button>
                </div>
              )}
            </div>
          )
        ) : visibleRows.length === 0 ? (
          /* Empty State */
          <div className="py-12 px-4 text-center space-y-2.5">
            <p className="text-sm font-extrabold text-slate-800">
              {clients.length === 0
                ? 'Database klien masih kosong'
                : searchQuery
                  ? `Tidak ada klien cocok dengan "${searchQuery}"`
                  : chipFilter === 'perlu_tindakan' && !cardFilter
                    ? 'Semua klien aman — tidak ada antrean mendesak saat ini'
                    : 'Tidak ada klien di filter ini'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {clients.length === 0
                ? 'Mulai dengan mengimpor 5 file CSV data lama lewat tombol Impor CSV atau tambah klien baru secara manual.'
                : 'Coba ubah kata kunci pencarian atau pilih filter "Semua" untuk melihat seluruh daftar klien.'}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              {clients.length === 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setImportModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Impor CSV Sekarang
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingClient(null);
                      setClientFormOpen(true);
                    }}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    + Klien Baru
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCardFilter(null);
                    setChipFilter('semua');
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Tampilkan Semua Klien
                </button>
              )}
            </div>
          </div>
        ) : (
          /* Baris Klien */
          <div className="divide-y divide-slate-100">
            {visibleRows.map((row) => {
              const c = row.client;
              const waUrl = buildWhatsappUrlFromPhone(
                c.pic_phone,
                `Halo ${c.pic_name || 'Bapak/Ibu'}, saya ${activeUser || 'Tim'} dari PT Aksara Riksa Perdana. Ingin follow up kebutuhan riksa uji K3 untuk ${c.client_name}.`
              );

              const deadlineBadge = row.isJadwalHariIni
                ? { text: 'Jadwal FU hari ini', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
                : row.isTelatFu
                  ? {
                      text: `Telat FU ${row.telatHari} hr (${formatShortIndoDate(row.batasFu)})`,
                      cls: 'bg-rose-50 text-rose-700 border-rose-200',
                    }
                  : row.statusReachout === 'Waktunya reach-out'
                    ? {
                        text: `Reach-out · Jth Tempo ${formatShortIndoDate(row.jatuhTempo)}`,
                        cls: 'bg-sky-50 text-sky-800 border-sky-200',
                      }
                    : row.statusReachout === 'Lewat jatuh tempo'
                      ? {
                          text: `Lewat jatuh tempo (${formatShortIndoDate(row.jatuhTempo)})`,
                          cls: 'bg-orange-50 text-orange-800 border-orange-200',
                        }
                      : row.batasFu
                        ? {
                            text: `Batas FU: ${formatShortIndoDate(row.batasFu)}`,
                            cls: 'bg-slate-50 text-slate-600 border-slate-200',
                          }
                        : row.jatuhTempo
                          ? {
                              text: `Jth tempo: ${formatShortIndoDate(row.jatuhTempo)}`,
                              cls: 'bg-slate-50 text-slate-600 border-slate-200',
                            }
                          : null;

              return (
                <div
                  key={c.id}
                  onClick={() => setDetailClientId(c.id)}
                  className="px-3.5 sm:px-4 py-3 hover:bg-slate-50/90 transition-colors cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-2.5"
                >
                  {/* Info Kiri */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-extrabold text-slate-900 leading-snug">
                        {c.client_name}
                      </span>
                      {c.kode_klien && (
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {c.kode_klien}
                        </span>
                      )}
                      <span
                        className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${getStatusBadgeClass(
                          row.statusSaatIni
                        )}`}
                      >
                        {row.statusSaatIni}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap text-[11.5px] text-slate-500">
                      <span>
                        PIC:{' '}
                        <strong className="text-slate-700 font-semibold">
                          {c.pic_name || 'Belum diisi'}
                        </strong>
                      </span>
                      {c.grup && <span>· {c.grup}</span>}
                      {row.tglPeriksaTerakhir && (
                        <span className="text-slate-600">
                          · Periksa terakhir: <strong className="text-slate-800">{formatShortIndoDate(row.tglPeriksaTerakhir)}</strong>
                        </span>
                      )}
                      {deadlineBadge && (
                        <span
                          className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md border ${deadlineBadge.cls}`}
                        >
                          {deadlineBadge.text}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600 line-clamp-1">
                      {row.fuTerakhir ? (
                        <>
                          <span className="font-semibold text-slate-800">
                            FU {formatShortIndoDate(row.fuTerakhir)}:
                          </span>{' '}
                          {row.fuTerakhirIsi || '(Tanpa cuplikan)'}
                        </>
                      ) : (
                        <span className="text-slate-400 italic">Belum pernah di-follow up</span>
                      )}
                    </p>
                  </div>

                  {/* Tombol Aksi Kanan (WhatsApp & Catat FU) */}
                  <div
                    className="flex items-center gap-1.5 shrink-0 pt-1 md:pt-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {waUrl ? (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold transition-colors"
                        title={`Chat WhatsApp ${c.pic_name || c.client_name}`}
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        <span>WA</span>
                      </a>
                    ) : (
                      <span
                        className="inline-flex items-center justify-center px-3 py-2 rounded-xl border border-slate-100 bg-slate-50 text-slate-300 text-xs font-bold cursor-not-allowed"
                        title="Nomor HP belum tersedia"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenCatatFu(c)}
                      className="flex-1 md:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Catat FU</span>
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredRows.length > visibleLimit && (
              <div className="p-3 text-center bg-slate-50/60">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + 40)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Tampilkan lebih banyak ({filteredRows.length - visibleLimit} tersisa)
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. RINGKASAN BULAN INI (BISA DILIPAT) + LAPORAN MANAJEMEN PDF & WA */}
      <div data-tour="fu-summary" className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
        <div
          onClick={() => setSummaryOpen((p) => !p)}
          className="px-4 py-3.5 flex items-center justify-between gap-2 cursor-pointer hover:bg-slate-50/70 transition-colors"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-extrabold text-slate-900">
                Ringkasan &amp; Laporan Manajemen — {monthlySummary.monthLabel}
              </h3>
              {!summaryOpen && (
                <span className="text-[11px] font-semibold text-slate-500">
                  {monthlySummary.klienDihubungi} klien · {monthlySummary.totalFu} FU · {monthlySummary.dealBaru} deal
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Ukur aktivitas tim, tingkat retensi klien, dan evaluasi klien yang tidak lanjut.
            </p>
          </div>
          <button
            type="button"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 shrink-0 cursor-pointer"
            aria-label="Lipat atau buka ringkasan"
          >
            {summaryOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>

        {summaryOpen && (
          <div className="px-4 pb-4 pt-3 border-t border-slate-200 space-y-4">
            {/* Kontrol Bulan/Tahun + Salin WA + Ekspor PDF */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <select
                  value={summaryMonth}
                  onChange={(e) => setSummaryMonth(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-base sm:text-xs font-bold text-slate-800"
                >
                  {MONTH_NAMES_ID.map((m, idx) => (
                    <option key={m} value={idx + 1}>
                      {m}
                    </option>
                  ))}
                </select>
                <select
                  value={summaryYear}
                  onChange={(e) => setSummaryYear(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-base sm:text-xs font-bold text-slate-800 font-mono"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyWhatsappSummary}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold cursor-pointer"
                >
                  {copiedWa ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedWa ? 'Tersalin' : 'Salin WA'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={handleExportPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  <span>{exportingPdf ? 'Membuat PDF...' : 'Ekspor PDF'}</span>
                </button>
              </div>
            </div>

            {/* 4 KPI Bulanan + Indikator Retensi */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[10px] font-bold uppercase text-slate-500">Klien Dihubungi</p>
                <p className="text-xl font-black font-mono text-slate-900 mt-1">
                  {monthlySummary.klienDihubungi}
                </p>
                <p className="text-[10.5px] text-slate-500">klien unik bulan ini</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[10px] font-bold uppercase text-slate-500">Total Follow Up</p>
                <p className="text-xl font-black font-mono text-slate-900 mt-1">
                  {monthlySummary.totalFu}
                </p>
                <p className="text-[10.5px] text-slate-500">aktivitas tercatat</p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                <p className="text-[10px] font-bold uppercase text-emerald-700">Deal Baru</p>
                <p className="text-xl font-black font-mono text-emerald-800 mt-1">
                  {monthlySummary.dealBaru}
                </p>
                <p className="text-[10.5px] text-emerald-700/80">klien deal bulan ini</p>
              </div>
              <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-3">
                <p className="text-[10px] font-bold uppercase text-rose-700">Tidak Lanjut</p>
                <p className="text-xl font-black font-mono text-rose-700 mt-1">
                  {monthlySummary.tidakLanjut}
                </p>
                <p className="text-[10.5px] text-rose-700/80">perlu evaluasi layanan</p>
              </div>
              <div className="col-span-2 lg:col-span-1 rounded-xl border border-slate-200 bg-white p-3">
                <p className="text-[10px] font-bold uppercase text-slate-500">Retensi Siklus</p>
                <p className="text-xl font-black font-mono text-emerald-700 mt-1">
                  {monthlySummary.retensiSiklusPct}%
                </p>
                <div className="h-1.5 w-full rounded-full bg-slate-100 mt-1.5 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600"
                    style={{ width: `${Math.min(100, monthlySummary.retensiSiklusPct)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Grafik 6 Bulan + Evaluasi Tidak Lanjut */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-200 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-extrabold text-slate-800">Grafik Aktivitas FU (6 Bulan)</p>
                  <span className="text-[10.5px] text-slate-500">Total FU &amp; Deal</span>
                </div>
                <div className="grid grid-cols-6 gap-2 items-end h-36 pt-4">
                  {monthlySummary.trend6Months.map((pt) => {
                    const heightPct = Math.max(8, Math.round((pt.totalFu / maxTrendBar) * 100));
                    const isSelectedMonth = pt.ym === targetYm;
                    return (
                      <div key={pt.ym} className="flex flex-col items-center h-full justify-end gap-1">
                        <span className="text-[10px] font-mono font-bold text-slate-700">
                          {pt.totalFu}
                        </span>
                        <div className="w-full flex-1 flex items-end justify-center">
                          <div
                            className={`w-full max-w-[34px] rounded-t-lg transition-all ${
                              isSelectedMonth ? 'bg-emerald-600' : 'bg-slate-200 hover:bg-slate-300'
                            }`}
                            style={{ height: `${heightPct}%` }}
                            title={`${pt.label}: ${pt.totalFu} FU, ${pt.klienUnik} klien unik, ${pt.dealBaru} Deal`}
                          />
                        </div>
                        <span className="text-[10px] font-bold text-slate-500 truncate">
                          {pt.label.split(' ')[0]}
                        </span>
                        <span className="text-[9.5px] font-mono text-emerald-700 font-bold">
                          {pt.dealBaru > 0 ? `${pt.dealBaru}D` : '·'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-extrabold text-slate-800">
                    Evaluasi Klien Tidak Lanjut ({monthlySummary.monthLabel})
                  </p>
                  <span className="text-[10.5px] font-mono font-bold text-rose-600">
                    {monthlySummary.tidakLanjutDetails.length} klien
                  </span>
                </div>
                {monthlySummary.tidakLanjutDetails.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    Tidak ada klien berstatus Tidak Lanjut pada {monthlySummary.monthLabel}.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                    {monthlySummary.tidakLanjutDetails.map((d) => (
                      <button
                        key={`${d.clientId}-${d.date}`}
                        type="button"
                        onClick={() => setDetailClientId(d.clientId)}
                        className="w-full text-left p-2.5 rounded-xl bg-rose-50/50 hover:bg-rose-50 border border-rose-200/70 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {d.clientName}
                          </span>
                          <span className="text-[10px] text-slate-500 shrink-0">
                            {formatShortIndoDate(d.date)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-700 line-clamp-2 mt-0.5">
                          {[d.isi, d.catatan].filter(Boolean).join(' — ') || 'Belum ada keterangan alasan.'}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Posisi Seluruh Klien per Tahap */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] font-bold text-slate-500 mr-1">Posisi seluruh klien:</span>
              {monthlySummary.stageCounts.map((s) => (
                <span
                  key={s.stage}
                  className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${getStatusBadgeClass(
                    s.stage
                  )}`}
                >
                  {s.stage}: <span className="font-mono">{s.count}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* PANEL 1: CATAT / EDIT FOLLOW UP */}
      <FollowUpActionPanel
        isOpen={fuPanelOpen}
        initialClient={fuTargetClient}
        editingLog={editingLog}
        allClients={clients}
        masterOptions={masterOptions}
        activeUser={activeUser}
        onClose={() => {
          setFuPanelOpen(false);
          setEditingLog(null);
        }}
        onSaved={handleFuSaved}
        onMasterOptionAdded={handleMasterOptionAdded}
        onOpenNewClient={() => {
          setFuPanelOpen(false);
          setEditingClient(null);
          setClientFormOpen(true);
        }}
      />

      {/* PANEL 2: KLIEN BARU / EDIT KLIEN */}
      <ClientFormPanel
        isOpen={clientFormOpen}
        editingClient={editingClient}
        allClients={clients}
        masterOptions={masterOptions}
        activeUser={activeUser}
        onClose={() => {
          setClientFormOpen(false);
          setEditingClient(null);
        }}
        onSaved={handleClientSaved}
        onOpenExistingClient={(existing) => {
          setClientFormOpen(false);
          setEditingClient(null);
          setDetailClientId(existing.id);
        }}
        onStartFirstFollowUp={(created) => {
          setClientFormOpen(false);
          setEditingClient(null);
          handleOpenCatatFu(created);
        }}
        onMasterOptionAdded={handleMasterOptionAdded}
      />

      {/* PANEL 3: DETAIL KLIEN */}
      <ClientDetailPanel
        row={activeDetailRow}
        deletedLogsForClient={deletedLogsForDetail}
        masterOptions={masterOptions}
        activeUser={activeUser}
        onClose={() => setDetailClientId(null)}
        onEditClient={() => {
          if (!activeDetailRow) return;
          setEditingClient(activeDetailRow.client);
          setClientFormOpen(true);
        }}
        onAddFollowUp={() => {
          if (!activeDetailRow) return;
          handleOpenCatatFu(activeDetailRow.client);
        }}
        onEditFollowUp={(log) => {
          if (!activeDetailRow) return;
          setFuTargetClient(activeDetailRow.client);
          setEditingLog(log);
          setFuPanelOpen(true);
        }}
        onLogDeleted={handleLogDeleted}
        onJobAdded={handleJobAdded}
        onJobDeleted={handleJobDeleted}
        onMasterOptionAdded={handleMasterOptionAdded}
      />

      {/* MODALS UTILITAS */}
      <FollowUpImportModal
        isOpen={importModalOpen}
        activeUser={activeUser}
        onClose={() => setImportModalOpen(false)}
        onImported={() => {
          fetchData({ silent: true });
          onClientsChanged?.();
        }}
      />

      <FollowUpPerluDicekModal
        isOpen={perluDicekOpen}
        items={perluDicek}
        allClients={clients}
        activeUser={activeUser}
        onClose={() => setPerluDicekOpen(false)}
        onResolved={() => fetchData({ silent: true })}
      />

      <FollowUpSettingsModal
        isOpen={settingsModalOpen}
        settings={settings}
        activeUser={activeUser}
        onClose={() => setSettingsModalOpen(false)}
        onSettingsSaved={(next) => {
          setSettings(next);
          showToast('Pengaturan hitungan disimpan & daftar langsung diperbarui.');
        }}
        onMasterOptionAdded={handleMasterOptionAdded}
      />
    </div>
  );
}
