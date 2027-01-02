/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  X,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Settings,
  Save,
  Plus,
  Search,
  ArrowRight,
  Ban,
  ShieldCheck,
} from 'lucide-react';
import type {
  CsvImportResultReport,
  FollowUpClient,
  FollowUpMasterCategory,
  FollowUpMasterOption,
  FollowUpPerluDicek,
  FollowUpSettings,
} from '../../types/followup';
import {
  parseWorkbookToFollowUpInputs,
  runFollowUpCsvImport,
  type CsvImportFilesInput,
} from '../../lib/followUpImporter';
import {
  addMasterOption,
  resolvePerluDicekItem,
  saveFollowUpSettings,
} from '../../lib/followUpService';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';

/* ============================================================================
 * 1. MODAL IMPOR CSV & VERIFIKASI OTOMATIS
 * ==========================================================================*/
interface FollowUpImportModalProps {
  isOpen: boolean;
  activeUser: string;
  onClose: () => void;
  onImported: () => void;
}

export function FollowUpImportModal({
  isOpen,
  activeUser,
  onClose,
  onImported,
}: FollowUpImportModalProps) {
  const [files, setFiles] = useState<CsvImportFilesInput>({});
  const [fileNames, setFileNames] = useState<Record<string, string>>({});
  const [excelSummary, setExcelSummary] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<CsvImportResultReport | null>(null);

  const handleRunBundledSheetSync = async () => {
    setRunning(true);
    setErrorMsg(null);
    setReport(null);
    try {
      setProgress('Memuat snapshot Google Sheet Database_Follow_Up_revisi...');
      const { FOLLOWUP_SNAPSHOT_FILES } = await import('../../data/followUpSnapshot2026');
      const res = await runFollowUpCsvImport(FOLLOWUP_SNAPSHOT_FILES, activeUser, (msg) =>
        setProgress(msg)
      );
      setReport(res);
      onImported();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyinkronkan data Google Sheet 2026.');
    } finally {
      setRunning(false);
      setProgress('');
    }
  };

  const backdropProps = useBackdropDismiss(onClose, isOpen && !running);

  if (!isOpen) return null;

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []) as File[];
    if (selected.length === 0) return;
    setErrorMsg(null);

    const nextFiles: CsvImportFilesInput = { ...files };
    const nextNames: Record<string, string> = { ...fileNames };

    for (const f of selected) {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        try {
          setProgress(`Membaca workbook Excel ${f.name}...`);
          const buf = await f.arrayBuffer();
          const parsed = await parseWorkbookToFollowUpInputs(buf);
          if (parsed.files.klienCsv) {
            nextFiles.klienCsv = parsed.files.klienCsv;
            nextNames.klien = `${f.name} (Tab Klien: ${parsed.summary.klien})`;
          }
          if (parsed.files.followUpCsv) {
            nextFiles.followUpCsv = parsed.files.followUpCsv;
            nextNames.followUp = `${f.name} (Tab Follow Up: ${parsed.summary.followUp})`;
          }
          if (parsed.files.pekerjaanCsv) {
            nextFiles.pekerjaanCsv = parsed.files.pekerjaanCsv;
            nextNames.pekerjaan = `${f.name} (Tab Pekerjaan: ${parsed.summary.pekerjaan})`;
          }
          if (parsed.files.masterPilihanCsv) {
            nextFiles.masterPilihanCsv = parsed.files.masterPilihanCsv;
            nextNames.master = `${f.name} (Tab Master: ${parsed.summary.master})`;
          }
          setExcelSummary(
            `Workbook terbaca: ${parsed.summary.klien} klien, ${parsed.summary.followUp} follow up, ${parsed.summary.pekerjaan} pekerjaan, ${parsed.summary.master} pilihan.`
          );
        } catch (err: any) {
          setErrorMsg(`Gagal membaca file Excel ${f.name}: ${err?.message || 'Format tidak didukung.'}`);
        } finally {
          setProgress('');
        }
        continue;
      }

      const text = await f.text();
      if (lower.includes('klien')) {
        nextFiles.klienCsv = text;
        nextNames.klien = f.name;
      } else if (lower.includes('follow_up') || lower.includes('followup')) {
        nextFiles.followUpCsv = text;
        nextNames.followUp = f.name;
      } else if (lower.includes('pekerjaan')) {
        nextFiles.pekerjaanCsv = text;
        nextNames.pekerjaan = f.name;
      } else if (lower.includes('master')) {
        nextFiles.masterPilihanCsv = text;
        nextNames.master = f.name;
      } else if (lower.includes('cek_hasil')) {
        nextFiles.cekHasilStatusCsv = text;
        nextNames.cek = f.name;
      }
    }
    setFiles(nextFiles);
    setFileNames(nextNames);
    e.target.value = '';
  };

  const hasAnyFile = Boolean(
    files.klienCsv ||
      files.followUpCsv ||
      files.pekerjaanCsv ||
      files.masterPilihanCsv ||
      files.cekHasilStatusCsv
  );

  const handleRunImport = async () => {
    setRunning(true);
    setErrorMsg(null);
    setReport(null);
    try {
      const res = await runFollowUpCsvImport(files, activeUser, (msg) => setProgress(msg));
      setReport(res);
      onImported();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menjalankan impor CSV.');
    } finally {
      setRunning(false);
      setProgress('');
    }
  };

  const checklist = [
    { key: 'klien', label: 'klien.csv (Master Klien)', ok: Boolean(files.klienCsv) },
    { key: 'followUp', label: 'follow_up.csv (Riwayat FU)', ok: Boolean(files.followUpCsv) },
    { key: 'pekerjaan', label: 'pekerjaan.csv (Riwayat Pekerjaan)', ok: Boolean(files.pekerjaanCsv) },
    { key: 'master', label: 'master_pilihan.csv (Dropdown)', ok: Boolean(files.masterPilihanCsv) },
    { key: 'cek', label: 'cek_hasil_status.csv (Verifikasi 1 Jan 2027)', ok: Boolean(files.cekHasilStatusCsv) },
  ];

  return (
    <div {...backdropProps} className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3">
      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
              Impor Excel (.xlsx) / CSV &amp; Verifikasi Otomatis
            </h3>
            <p className="text-[11px] text-slate-500">
              Bisa langsung pilih 1 file Excel hasil download Google Sheet (Database_Follow_Up_revisi.xlsx) ATAU 5 file CSV sekaligus.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              File CSV diproses langsung dari perangkat Anda ke database Supabase (tidak disimpan ke kode sumber / publik).
              Klien yang sudah ada di tabel jadwal dicocokkan otomatis agar tidak dobel.
            </span>
          </div>

          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs text-emerald-950">
              <p className="font-extrabold">Sinkronisasi 1-Klik dari Google Sheet Terbaru (2 Jan 2027)</p>
              <p className="text-[11px] text-emerald-900/85">
                Langsung masukkan <strong>225 klien</strong>, <strong>575 histori FU 2026</strong>, <strong>632 riwayat pekerjaan &amp; link Drive</strong> dari <em>Database_Follow_Up_revisi</em> tanpa perlu upload file manual — otomatis gabung anti-duplikat!
              </p>
            </div>
            <button
              type="button"
              disabled={running}
              onClick={handleRunBundledSheetSync}
              className="px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shrink-0 disabled:opacity-50 cursor-pointer shadow-xs"
            >
              {running ? 'Menyinkronkan...' : 'Sinkronkan 1-Klik Sekarang'}
            </button>
          </div>

          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-slate-200" />
            <span className="shrink mx-3 text-[10.5px] font-bold uppercase text-slate-400">
              Atau unggah file Excel / CSV lain
            </span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <label className="block border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-5 text-center cursor-pointer transition-colors bg-slate-50/60">
            <Upload className="h-6 w-6 text-emerald-700 mx-auto mb-1.5" />
            <p className="text-xs font-extrabold text-slate-800">
              Klik untuk memilih 1 file Excel (.xlsx) atau 5 file CSV sekaligus
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Otomatis membaca tab Klien, Follow Up (histori 2026), Pekerjaan (link dokumen), &amp; Master — angka 0 nomor HP &amp; hyperlink Google Drive terjaga.
            </p>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              multiple
              onChange={handleSelectFiles}
              className="hidden"
              disabled={running}
            />
          </label>

          {excelSummary && (
            <div className="px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs font-semibold">
              {excelSummary}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {checklist.map((item) => (
              <div
                key={item.key}
                className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  item.ok
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900 font-bold'
                    : 'bg-white border-slate-200 text-slate-500'
                }`}
              >
                <span className="truncate">{item.label}</span>
                {item.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <span className="text-[10px] text-slate-400">Opsional</span>
                )}
              </div>
            ))}
          </div>

          {running && (
            <div className="p-3 rounded-xl bg-slate-900 text-white text-xs flex items-center gap-2.5">
              <div className="h-4 w-4 rounded-full border-2 border-emerald-400 border-t-transparent animate-spin shrink-0" />
              <span>{progress || 'Memproses impor...'}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              {errorMsg}
            </div>
          )}

          {report && (
            <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
              <p className="text-xs font-extrabold text-emerald-900">Ringkasan Hasil Impor</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                  <p className="text-[10px] text-slate-500 uppercase font-bold">Klien Disinkron</p>
                  <p className="text-base font-black text-slate-900">{report.clientsUpserted}</p>
                  <p className="text-[10px] text-slate-500">{report.clientsMatchedExisting} cocok data lama</p>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                  <p className="text-[10px] text-slate-500 uppercase font-bold">Follow Up Masuk</p>
                  <p className="text-base font-black text-slate-900">{report.fuInserted}</p>
                  <p className="text-[10px] text-slate-500">
                    {report.fuSkippedTest} tes dilewati · {report.fuFlaggedReview} perlu dicek
                  </p>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                  <p className="text-[10px] text-slate-500 uppercase font-bold">Pekerjaan Masuk</p>
                  <p className="text-base font-black text-slate-900">{report.jobsInserted}</p>
                  <p className="text-[10px] text-slate-500">
                    {report.jobsSkippedHeader} header dobel · {report.jobsFlaggedReview} perlu dicek
                  </p>
                </div>
              </div>

              {report.verification && (
                <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <p className="font-extrabold text-slate-900">
                      Verifikasi vs cek_hasil_status.csv (per 1 Jan 2027)
                    </p>
                    <span className="text-[11px] font-bold text-emerald-700">
                      {report.verification.exactMatchCount}/{report.verification.checkedCount} identik persis
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 font-semibold">
                      Rollover 2027: {report.verification.diffByReason.year_rollover}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold">
                      Baris Excel &ge;1516: {report.verification.diffByReason.excel_row_cutoff}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-violet-50 text-violet-800 font-semibold">
                      Tahap kosong dijaga: {report.verification.diffByReason.blank_tahap_preserved}
                    </span>
                    {report.verification.diffByReason.other > 0 && (
                      <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold">
                        Lainnya: {report.verification.diffByReason.other}
                      </span>
                    )}
                  </div>
                  {report.verification.sampleDiffs.length > 0 && (
                    <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-lg">
                      {report.verification.sampleDiffs.map((d, idx) => (
                        <div key={`${d.kodeKlien}-${idx}`} className="p-2 text-[11px]">
                          <p className="font-bold text-slate-800">
                            {d.kodeKlien} · {d.nama} ({d.field})
                          </p>
                          <p className="text-slate-600">
                            Aplikasi: <strong>{d.appValue}</strong> vs Excel: {d.excelValue}
                          </p>
                          <p className="text-[10.5px] text-slate-500">{d.explanation}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 cursor-pointer"
          >
            Tutup
          </button>
          <button
            type="button"
            disabled={!hasAnyFile || running}
            onClick={handleRunImport}
            className="px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold disabled:opacity-50 cursor-pointer"
          >
            {running ? 'Mengimpor...' : 'Jalankan Impor & Verifikasi'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. MODAL PERLU DICEK (BARIS ANOMALI IMPOR)
 * ==========================================================================*/
interface FollowUpPerluDicekModalProps {
  isOpen: boolean;
  items: FollowUpPerluDicek[];
  allClients: FollowUpClient[];
  activeUser: string;
  onClose: () => void;
  onResolved: () => void;
}

export function FollowUpPerluDicekModal({
  isOpen,
  items,
  allClients,
  activeUser,
  onClose,
  onResolved,
}: FollowUpPerluDicekModalProps) {
  const [filterSrc, setFilterSrc] = useState<'all' | 'follow_up' | 'pekerjaan'>('all');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [clientQuery, setClientQuery] = useState('');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [overrideDate, setOverrideDate] = useState('');
  const [overrideTahap, setOverrideTahap] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const backdropProps = useBackdropDismiss(onClose, isOpen && !busyId);

  const visibleItems = useMemo(
    () => items.filter((it) => filterSrc === 'all' || it.sumber === filterSrc),
    [items, filterSrc]
  );

  const matchingClients = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    if (!q) return allClients.slice(0, 20);
    return allClients
      .filter((c) => `${c.kode_klien} ${c.client_name}`.toLowerCase().includes(q))
      .slice(0, 20);
  }, [allClients, clientQuery]);

  if (!isOpen) return null;

  const handleOpenResolve = (it: FollowUpPerluDicek) => {
    setErrorMsg(null);
    setActiveId(it.id);
    setSelectedClientId('');
    setClientQuery(it.raw_payload?.nama_klien || '');
    setOverrideDate(
      (it.sumber === 'follow_up' ? it.raw_payload?.tanggal_fu : it.raw_payload?.tgl_pemeriksaan) || ''
    );
    setOverrideTahap(it.raw_payload?.tahap || '');
  };

  const handlePromote = async (it: FollowUpPerluDicek) => {
    const cl = allClients.find((c) => c.id === selectedClientId);
    if (!cl) {
      setErrorMsg('Pilih klien tujuan terlebih dahulu.');
      return;
    }
    setBusyId(it.id);
    setErrorMsg(null);
    try {
      await resolvePerluDicekItem(
        it,
        { action: 'promote', client: cl, overrideDate, overrideTahap },
        activeUser
      );
      setActiveId(null);
      onResolved();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memindahkan baris.');
    } finally {
      setBusyId(null);
    }
  };

  const handleIgnore = async (it: FollowUpPerluDicek) => {
    setBusyId(it.id);
    setErrorMsg(null);
    try {
      await resolvePerluDicekItem(it, { action: 'ignore' }, activeUser);
      if (activeId === it.id) setActiveId(null);
      onResolved();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengabaikan baris.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div {...backdropProps} className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3">
      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Perlu Dicek ({items.length})
            </h3>
            <p className="text-[11px] text-slate-500">
              Baris CSV bermasalah tidak dibuang diam-diam — lengkapi lalu pindahkan ke data aktif, atau abaikan.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-2.5 border-b border-slate-100 flex items-center gap-1.5 bg-slate-50/70">
          {[
            { id: 'all', label: `Semua (${items.length})` },
            { id: 'follow_up', label: `Follow Up (${items.filter((i) => i.sumber === 'follow_up').length})` },
            { id: 'pekerjaan', label: `Pekerjaan (${items.filter((i) => i.sumber === 'pekerjaan').length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilterSrc(t.id as any)}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                filterSrc === t.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              {errorMsg}
            </div>
          )}

          {visibleItems.length === 0 ? (
            <div className="text-center py-10 text-xs text-slate-500">
              Tidak ada baris tersisa yang perlu dicek.
            </div>
          ) : (
            visibleItems.map((it) => {
              const raw = it.raw_payload || {};
              const expanded = activeId === it.id;
              return (
                <div key={it.id} className="rounded-xl border border-slate-200 p-3 space-y-2 bg-white">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {it.sumber === 'follow_up' ? 'Follow Up' : 'Pekerjaan'} · Baris {it.baris_excel || '-'}
                        </span>
                        {(it.alasan || []).map((a) => (
                          <span
                            key={a}
                            className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200"
                          >
                            {a}
                          </span>
                        ))}
                      </div>
                      <p className="text-xs font-bold text-slate-900 mt-1">
                        {raw.nama_klien || '(Tanpa nama klien)'}
                        {raw.tanggal_fu || raw.tgl_pemeriksaan
                          ? ` · ${raw.tanggal_fu || raw.tgl_pemeriksaan}`
                          : ''}
                      </p>
                      <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5">
                        {raw.isi || raw.jenis_alat || raw.catatan || '-'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => (expanded ? setActiveId(null) : handleOpenResolve(it))}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold cursor-pointer"
                      >
                        {expanded ? 'Tutup' : 'Perbaiki'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === it.id}
                        onClick={() => handleIgnore(it)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Abaikan baris ini"
                      >
                        <Ban className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="pt-2.5 border-t border-slate-100 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                            Cari Klien Tujuan *
                          </label>
                          <div className="relative">
                            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={clientQuery}
                              onChange={(e) => setClientQuery(e.target.value)}
                              placeholder="Cari nama klien..."
                              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 text-base sm:text-xs"
                            />
                          </div>
                          <select
                            value={selectedClientId}
                            onChange={(e) => setSelectedClientId(e.target.value)}
                            className="w-full mt-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-base sm:text-xs"
                          >
                            <option value="">— Pilih klien —</option>
                            {matchingClients.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.kode_klien ? `[${c.kode_klien}] ` : ''}
                                {c.client_name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-2">
                          <div>
                            <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                              Tanggal (YYYY-MM-DD) *
                            </label>
                            <input
                              type="date"
                              value={overrideDate}
                              onChange={(e) => setOverrideDate(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-base sm:text-xs"
                            />
                          </div>
                          {it.sumber === 'follow_up' && (
                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-1">
                                Tahap (opsional)
                              </label>
                              <input
                                type="text"
                                value={overrideTahap}
                                onChange={(e) => setOverrideTahap(e.target.value)}
                                placeholder="Dalam proses / Deal / ..."
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-base sm:text-xs"
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={busyId === it.id}
                          onClick={() => handlePromote(it)}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                          Pindahkan ke Data Aktif
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. MODAL PENGATURAN HITUNGAN (7 / 12 / 3) & MASTER PILIHAN
 * ==========================================================================*/
interface FollowUpSettingsModalProps {
  isOpen: boolean;
  settings: FollowUpSettings;
  activeUser: string;
  onClose: () => void;
  onSettingsSaved: (next: FollowUpSettings) => void;
  onMasterOptionAdded: (option: FollowUpMasterOption) => void;
}

export function FollowUpSettingsModal({
  isOpen,
  settings,
  activeUser,
  onClose,
  onSettingsSaved,
  onMasterOptionAdded,
}: FollowUpSettingsModalProps) {
  const [batasHari, setBatasHari] = useState(String(settings.batas_fu_hari));
  const [jatuhTempoBulan, setJatuhTempoBulan] = useState(String(settings.jatuh_tempo_bulan));
  const [reachoutBulan, setReachoutBulan] = useState(String(settings.mulai_reachout_bulan));
  const [saving, setSaving] = useState(false);

  const [optCat, setOptCat] = useState<FollowUpMasterCategory>('tahap');
  const [optVal, setOptVal] = useState('');
  const [optSavedNotice, setOptSavedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const backdropProps = useBackdropDismiss(onClose, isOpen && !saving);

  if (!isOpen) return null;

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const saved = await saveFollowUpSettings(
        {
          batas_fu_hari: Number(batasHari) || 7,
          jatuh_tempo_bulan: Number(jatuhTempoBulan) || 12,
          mulai_reachout_bulan: Number(reachoutBulan) || 3,
        },
        activeUser
      );
      onSettingsSaved(saved);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddOption = async () => {
    if (!optVal.trim()) return;
    setErrorMsg(null);
    try {
      const added = await addMasterOption(optCat, optVal.trim(), activeUser);
      onMasterOptionAdded(added);
      setOptVal('');
      setOptSavedNotice(`"${added.nilai}" ditambahkan ke ${optCat}.`);
      setTimeout(() => setOptSavedNotice(''), 3000);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menambah pilihan.');
    }
  };

  return (
    <div {...backdropProps} className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <Settings className="h-4 w-4 text-emerald-700" />
            Pengaturan Follow Up &amp; Dropdown
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSaveSettings} className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              {errorMsg}
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Batas pengingat FU otomatis (hari)
              </label>
              <input
                type="number"
                min={1}
                max={90}
                value={batasHari}
                onChange={(e) => setBatasHari(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
              />
              <p className="text-[10.5px] text-slate-500 mt-0.5">
                Default: 7 hari setelah FU terakhir (jika tanggal FU berikutnya kosong).
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Siklus jatuh tempo (bulan)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={jatuhTempoBulan}
                  onChange={(e) => setJatuhTempoBulan(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                />
                <p className="text-[10.5px] text-slate-500 mt-0.5">Default: 12 bulan</p>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mulai reach-out (bulan sebelum)
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={reachoutBulan}
                  onChange={(e) => setReachoutBulan(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                />
                <p className="text-[10.5px] text-slate-500 mt-0.5">Default: 3 bulan</p>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 space-y-2">
            <p className="text-xs font-bold text-slate-800">Tambah Pilihan Dropdown Baru</p>
            <div className="flex gap-1.5">
              <select
                value={optCat}
                onChange={(e) => setOptCat(e.target.value as FollowUpMasterCategory)}
                className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
              >
                <option value="tahap">Tahap</option>
                <option value="kanal">Kanal</option>
                <option value="jenis_klien">Jenis Klien</option>
                <option value="pic_internal">PIC Internal</option>
                <option value="jenis_alat">Jenis Alat</option>
              </select>
              <input
                type="text"
                value={optVal}
                onChange={(e) => setOptVal(e.target.value)}
                placeholder="Nama pilihan..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
              />
              <button
                type="button"
                onClick={handleAddOption}
                className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
            {optSavedNotice && <p className="text-[11px] font-bold text-emerald-700">{optSavedNotice}</p>}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
