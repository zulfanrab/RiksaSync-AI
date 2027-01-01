/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  X,
  MessageCircle,
  Send,
  Pencil,
  Trash2,
  Plus,
  ExternalLink,
  Calendar,
  MapPin,
  Building2,
  FileText,
  Clock,
  ChevronDown,
  ChevronUp,
  History,
  AlertCircle,
} from 'lucide-react';
import type {
  ComputedClientRow,
  FollowUpJob,
  FollowUpLog,
  FollowUpMasterOption,
} from '../../types/followup';
import {
  MONTH_NAMES_ID,
  buildWhatsappUrlFromPhone,
  formatShortIndoDate,
  getTodayWibIso,
} from '../../lib/followUpEngine';
import {
  addMasterOption,
  createFollowUpJob,
  deleteFollowUpJob,
  softDeleteFollowUpLog,
} from '../../lib/followUpService';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';

interface ClientDetailPanelProps {
  row: ComputedClientRow | null;
  deletedLogsForClient: FollowUpLog[];
  masterOptions: FollowUpMasterOption[];
  activeUser: string;
  onClose: () => void;
  onEditClient: () => void;
  onAddFollowUp: () => void;
  onEditFollowUp: (log: FollowUpLog) => void;
  onLogDeleted: (deletedLog: FollowUpLog) => void;
  onJobAdded: (job: FollowUpJob) => void;
  onJobDeleted: (jobId: string) => void;
  onMasterOptionAdded: (option: FollowUpMasterOption) => void;
}

function safeHref(url?: string | null): string | null {
  const s = (url || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.includes('.') && !s.includes(' ')) return `https://${s}`;
  return null;
}

function formatAuditTime(iso?: string | null): string {
  if (!iso) return '';
  try {
    const dt = new Date(iso);
    return dt.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16);
  }
}

export default function ClientDetailPanel({
  row,
  deletedLogsForClient,
  masterOptions,
  activeUser,
  onClose,
  onEditClient,
  onAddFollowUp,
  onEditFollowUp,
  onLogDeleted,
  onJobAdded,
  onJobDeleted,
  onMasterOptionAdded,
}: ClientDetailPanelProps) {
  const [innerTab, setInnerTab] = useState<'timeline' | 'pekerjaan'>('timeline');
  const [confirmDeleteLogId, setConfirmDeleteLogId] = useState<string | null>(null);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);
  const [showDeletedLogs, setShowDeletedLogs] = useState(false);

  // Form Tambah Pekerjaan
  const [showAddJob, setShowAddJob] = useState(false);
  const [jobDate, setJobDate] = useState(() => getTodayWibIso());
  const [jobAlat, setJobAlat] = useState('');
  const [jobLokasi, setJobLokasi] = useState('');
  const [jobNoBap, setJobNoBap] = useState('');
  const [jobCatatan, setJobCatatan] = useState('');
  const [showJobLinks, setShowJobLinks] = useState(false);
  const [linkPenawaran, setLinkPenawaran] = useState('');
  const [linkInvoice, setLinkInvoice] = useState('');
  const [linkFaktur, setLinkFaktur] = useState('');
  const [linkKwitansi, setLinkKwitansi] = useState('');
  const [linkBap, setLinkBap] = useState('');
  const [linkLaporan, setLinkLaporan] = useState('');
  const [linkSuket, setLinkSuket] = useState('');
  const [addingAlat, setAddingAlat] = useState(false);
  const [newAlatVal, setNewAlatVal] = useState('');
  const [savingJob, setSavingJob] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const alatOptions = useMemo(
    () =>
      masterOptions
        .filter((o) => o.kategori === 'jenis_alat' && o.aktif)
        .map((o) => o.nilai),
    [masterOptions]
  );

  const backdropProps = useBackdropDismiss(onClose, Boolean(row));

  if (!row) return null;

  const { client } = row;
  const waUrl = buildWhatsappUrlFromPhone(
    client.pic_phone,
    `Halo ${client.pic_name || 'Bapak/Ibu'}, saya ${activeUser || 'Tim'} dari PT Aksara Riksa Perdana. Ingin menindaklanjuti kebutuhan riksa uji K3 untuk ${client.client_name}.`
  );
  const waUrl2 = buildWhatsappUrlFromPhone(client.no_hp_2);

  const handleConfirmDeleteLog = async (log: FollowUpLog) => {
    setActionError(null);
    setDeletingLogId(log.id);
    try {
      const updated = await softDeleteFollowUpLog(log, activeUser);
      setConfirmDeleteLogId(null);
      onLogDeleted(updated);
    } catch (err: any) {
      setActionError(err?.message || 'Gagal menghapus catatan follow up.');
    } finally {
      setDeletingLogId(null);
    }
  };

  const handleAddAlatOption = async () => {
    if (!newAlatVal.trim()) return;
    try {
      const added = await addMasterOption('jenis_alat', newAlatVal.trim(), activeUser);
      onMasterOptionAdded(added);
      setJobAlat(added.nilai);
      setAddingAlat(false);
      setNewAlatVal('');
    } catch (err: any) {
      setActionError(err?.message || 'Gagal menambah jenis alat.');
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    if (!jobDate) {
      setActionError('Tanggal pemeriksaan wajib diisi.');
      return;
    }
    setSavingJob(true);
    try {
      const created = await createFollowUpJob(
        {
          client_id: client.id,
          kode_klien: client.kode_klien,
          tgl_pemeriksaan: jobDate,
          jenis_alat: jobAlat,
          lokasi: jobLokasi || client.client_address || '',
          no_bap: jobNoBap,
          catatan: jobCatatan,
          link_penawaran: linkPenawaran,
          link_invoice: linkInvoice,
          link_faktur_pajak: linkFaktur,
          link_kwitansi: linkKwitansi,
          link_bap: linkBap,
          link_laporan: linkLaporan,
          link_suket: linkSuket,
        },
        activeUser
      );
      onJobAdded(created);
      setShowAddJob(false);
      setJobAlat('');
      setJobNoBap('');
      setJobCatatan('');
      setLinkPenawaran('');
      setLinkInvoice('');
      setLinkFaktur('');
      setLinkKwitansi('');
      setLinkBap('');
      setLinkLaporan('');
      setLinkSuket('');
      setShowJobLinks(false);
    } catch (err: any) {
      setActionError(err?.message || 'Gagal menyimpan data pekerjaan.');
    } finally {
      setSavingJob(false);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    if (!window.confirm('Hapus riwayat pekerjaan ini?')) return;
    setActionError(null);
    try {
      await deleteFollowUpJob(jobId);
      onJobDeleted(jobId);
    } catch (err: any) {
      setActionError(err?.message || 'Gagal menghapus pekerjaan.');
    }
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-stretch sm:justify-end"
    >
      <div className="w-full sm:max-w-xl bg-white rounded-t-2xl sm:rounded-none sm:rounded-l-2xl shadow-2xl flex flex-col max-h-[93vh] sm:max-h-full sm:h-full overflow-hidden border-t sm:border-t-0 sm:border-l border-slate-200">
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 shrink-0 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                  {client.client_name}
                </h3>
                {client.kode_klien && (
                  <span className="text-[10.5px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                    {client.kode_klien}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {row.statusSaatIni}
                </span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  {row.statusReachout}
                </span>
                {client.jenis_klien && (
                  <span className="text-[11px] text-slate-500">· {client.jenis_klien}</span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Aksi cepat klien */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={onAddFollowUp}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              Catat FU
            </button>
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp
              </a>
            )}
            <button
              type="button"
              onClick={onEditClient}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit Data
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {actionError && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}

          {/* Ringkasan Profil & Siklus Klien */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <p className="text-[10.5px] font-bold uppercase text-slate-400">PIC Utama</p>
                <p className="font-bold text-slate-800 mt-0.5">
                  {client.pic_name || <span className="text-slate-400 font-normal">Belum diisi</span>}
                </p>
                {client.pic_phone && (
                  <p className="text-[11px] font-mono text-slate-600">{client.pic_phone}</p>
                )}
              </div>
              {(client.pic_2 || client.no_hp_2) && (
                <div>
                  <p className="text-[10.5px] font-bold uppercase text-slate-400">PIC 2</p>
                  <p className="font-bold text-slate-800 mt-0.5">{client.pic_2 || '-'}</p>
                  {client.no_hp_2 && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono text-slate-600">{client.no_hp_2}</span>
                      {waUrl2 && (
                        <a
                          href={waUrl2}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[10.5px] font-bold text-emerald-700 hover:underline"
                        >
                          WA
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}
              {client.grup && (
                <div className="flex items-center gap-1.5 text-slate-700">
                  <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span>Grup: <strong>{client.grup}</strong></span>
                </div>
              )}
              {client.client_address && (
                <div className="flex items-start gap-1.5 text-slate-700 sm:col-span-2">
                  <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <span>{client.client_address}</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/80">
              <div className="bg-white rounded-xl p-2 border border-slate-200/70">
                <p className="text-[10px] font-bold text-slate-400 uppercase">Periksa Terakhir</p>
                <p className="text-xs font-extrabold text-slate-800 mt-0.5">
                  {row.tglPeriksaTerakhir ? formatShortIndoDate(row.tglPeriksaTerakhir) : '-'}
                </p>
              </div>
              <div className="bg-white rounded-xl p-2 border border-slate-200/70">
                <p className="text-[10px] font-bold text-slate-400 uppercase">Jatuh Tempo</p>
                <p className="text-xs font-extrabold text-slate-800 mt-0.5">
                  {row.jatuhTempo ? formatShortIndoDate(row.jatuhTempo) : '-'}
                </p>
              </div>
              <div className="bg-white rounded-xl p-2 border border-slate-200/70">
                <p className="text-[10px] font-bold text-slate-400 uppercase">Mulai Reach-Out</p>
                <p className="text-xs font-extrabold text-emerald-800 mt-0.5">
                  {row.mulaiReachout ? formatShortIndoDate(row.mulaiReachout) : '-'}
                </p>
              </div>
            </div>

            {(client.bulan_target || client.catatan || safeHref(client.link_penawaran)) && (
              <div className="pt-2 border-t border-slate-200/80 space-y-1">
                {client.bulan_target && (
                  <p className="text-[11px] text-slate-600">
                    Bulan Target: <strong>{MONTH_NAMES_ID[client.bulan_target - 1] || client.bulan_target}</strong>
                  </p>
                )}
                {client.catatan && (
                  <p className="text-[11px] text-slate-700 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200/70">
                    {client.catatan}
                  </p>
                )}
                {safeHref(client.link_penawaran) && (
                  <a
                    href={safeHref(client.link_penawaran)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline pt-0.5"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Buka Link Penawaran Klien
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Tabs: Timeline FU & Pekerjaan */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setInnerTab('timeline')}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                innerTab === 'timeline'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Timeline FU ({row.logs.length})
            </button>
            <button
              type="button"
              onClick={() => setInnerTab('pekerjaan')}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                innerTab === 'pekerjaan'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pekerjaan &amp; Dokumen ({row.jobs.length})
            </button>
          </div>

          {/* TAB 1: TIMELINE FU */}
          {innerTab === 'timeline' && (
            <div className="space-y-3">
              {row.logs.length === 0 ? (
                <div className="text-center py-8 px-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 space-y-2">
                  <p className="text-xs font-bold text-slate-700">Belum ada riwayat follow up</p>
                  <p className="text-[11px] text-slate-500">
                    Catat interaksi pertama dengan klien ini agar batas tindak lanjut mulai berjalan otomatis.
                  </p>
                  <button
                    type="button"
                    onClick={onAddFollowUp}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Catat FU Pertama
                  </button>
                </div>
              ) : (
                row.logs.map((log) => {
                  const docHref = safeHref(log.link_dokumen);
                  const editCount = Array.isArray(log.edit_history) ? log.edit_history.length : 0;
                  const isConfirming = confirmDeleteLogId === log.id;

                  return (
                    <div
                      key={log.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2 hover:border-slate-300 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-extrabold text-slate-900">
                            {formatShortIndoDate(log.tanggal_fu)}
                          </span>
                          {log.tahap ? (
                            <span
                              className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full ${
                                log.tahap === 'Deal' || log.tahap === 'Penagihan'
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : log.tahap === 'Tidak lanjut'
                                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {log.tahap}
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                              Tahap kosong
                            </span>
                          )}
                          {log.kanal && (
                            <span className="text-[10.5px] text-slate-500">· {log.kanal}</span>
                          )}
                          {log.pic_internal && (
                            <span className="text-[10.5px] text-slate-500">· {log.pic_internal}</span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onEditFollowUp(log)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            title="Edit follow up"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteLogId(isConfirming ? null : log.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Hapus follow up"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-slate-800 whitespace-pre-line leading-relaxed">
                        {log.isi || <span className="italic text-slate-400">(Tidak ada uraian isi)</span>}
                      </p>

                      {(log.fu_berikutnya || log.catatan || log.tracking_cashback || docHref) && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                          {log.fu_berikutnya && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 font-semibold border border-sky-200/70">
                              <Calendar className="h-3 w-3" />
                              FU berikut: {formatShortIndoDate(log.fu_berikutnya)}
                            </span>
                          )}
                          {log.tracking_cashback && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-semibold">
                              Cashback: {log.tracking_cashback}
                            </span>
                          )}
                          {docHref && (
                            <a
                              href={docHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline"
                            >
                              <ExternalLink className="h-3 w-3" />
                              Dokumen
                            </a>
                          )}
                          {log.catatan && (
                            <p className="w-full text-slate-500">Catatan: {log.catatan}</p>
                          )}
                        </div>
                      )}

                      {/* Audit trail */}
                      <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                        <span>
                          Input: {log.created_by || log.pic_internal || 'Sistem'}
                          {editCount > 0 && log.updated_by
                            ? ` · Diedit ${log.updated_by} (${formatAuditTime(log.updated_at)})`
                            : ''}
                        </span>
                      </div>

                      {isConfirming && (
                        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-rose-800">
                            Hapus FU ini? Riwayat penghapus tetap tercatat.
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteLogId(null)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 text-[11px] font-bold cursor-pointer"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={deletingLogId === log.id}
                              onClick={() => handleConfirmDeleteLog(log)}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer"
                            >
                              {deletingLogId === log.id ? '...' : 'Ya, Hapus'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {/* Jejak FU yang dihapus (audit log transparan) */}
              {deletedLogsForClient.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowDeletedLogs((p) => !p)}
                    className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <History className="h-3.5 w-3.5" />
                      Riwayat FU dihapus ({deletedLogsForClient.length})
                    </span>
                    {showDeletedLogs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                  {showDeletedLogs && (
                    <div className="px-3 pb-3 space-y-2 border-t border-slate-200 pt-2">
                      {deletedLogsForClient.map((dl) => (
                        <div key={dl.id} className="text-[11px] text-slate-500 bg-white p-2 rounded-lg border border-slate-200/70">
                          <p className="line-through">{dl.isi || '(kosong)'}</p>
                          <p className="text-[10px] text-rose-600 font-semibold mt-0.5">
                            Dihapus oleh {dl.deleted_by || '-'} pada {formatAuditTime(dl.deleted_at)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: PEKERJAAN & LINK DOKUMEN */}
          {innerTab === 'pekerjaan' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-700">Riwayat Pemeriksaan &amp; Dokumen</p>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddJob((p) => !p);
                    setJobLokasi(client.client_address || '');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah Pekerjaan
                </button>
              </div>

              {showAddJob && (
                <form
                  onSubmit={handleCreateJob}
                  className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/40 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Tanggal Pemeriksaan *
                      </label>
                      <input
                        type="date"
                        value={jobDate}
                        onChange={(e) => setJobDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
                        required
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-bold text-slate-700">Jenis Alat</label>
                        <button
                          type="button"
                          onClick={() => setAddingAlat((p) => !p)}
                          className="text-[10.5px] font-bold text-emerald-700 hover:underline cursor-pointer"
                        >
                          + Alat baru
                        </button>
                      </div>
                      <select
                        value={jobAlat}
                        onChange={(e) => setJobAlat(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
                      >
                        <option value="">— Pilih jenis alat —</option>
                        {alatOptions.map((a) => (
                          <option key={a} value={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {addingAlat && (
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newAlatVal}
                        onChange={(e) => setNewAlatVal(e.target.value)}
                        placeholder="Nama jenis alat baru..."
                        className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-base sm:text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleAddAlatOption}
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Tambah
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">No. BAP</label>
                      <input
                        type="text"
                        value={jobNoBap}
                        onChange={(e) => setJobNoBap(e.target.value)}
                        placeholder="Opsional..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">Lokasi</label>
                      <input
                        type="text"
                        value={jobLokasi}
                        onChange={(e) => setJobLokasi(e.target.value)}
                        placeholder="Lokasi riksa..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Catatan</label>
                    <input
                      type="text"
                      value={jobCatatan}
                      onChange={(e) => setJobCatatan(e.target.value)}
                      placeholder="Jumlah unit, keterangan tambahan..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowJobLinks((p) => !p)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 hover:underline cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {showJobLinks ? 'Sembunyikan 7 link dokumen' : 'Tambah link dokumen (Penawaran, Invoice, BAP, Suket, dll.)'}
                  </button>

                  {showJobLinks && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {[
                        ['Link Penawaran', linkPenawaran, setLinkPenawaran],
                        ['Link Invoice', linkInvoice, setLinkInvoice],
                        ['Link Faktur Pajak', linkFaktur, setLinkFaktur],
                        ['Link Kwitansi', linkKwitansi, setLinkKwitansi],
                        ['Link BAP', linkBap, setLinkBap],
                        ['Link Laporan', linkLaporan, setLinkLaporan],
                        ['Link Suket', linkSuket, setLinkSuket],
                      ].map(([label, val, setter]) => (
                        <input
                          key={label as string}
                          type="url"
                          value={val as string}
                          onChange={(e) => (setter as (v: string) => void)(e.target.value)}
                          placeholder={`${label as string} (https://...)`}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-base sm:text-xs"
                        />
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAddJob(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-600 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={savingJob}
                      className="px-4 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-extrabold disabled:opacity-60 cursor-pointer"
                    >
                      {savingJob ? 'Menyimpan...' : 'Simpan Pekerjaan'}
                    </button>
                  </div>
                </form>
              )}

              {row.jobs.length === 0 ? (
                <div className="text-center py-8 px-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/50">
                  <p className="text-xs font-bold text-slate-700">Belum ada riwayat pekerjaan tercatat</p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Menambahkan tanggal pemeriksaan otomatis memperbarui Jatuh Tempo (+12 bulan) &amp; jadwal Reach-Out.
                  </p>
                </div>
              ) : (
                row.jobs.map((job) => {
                  const docLinks = [
                    { label: 'Penawaran', href: safeHref(job.link_penawaran) },
                    { label: 'Invoice', href: safeHref(job.link_invoice) },
                    { label: 'Faktur Pajak', href: safeHref(job.link_faktur_pajak) },
                    { label: 'Kwitansi', href: safeHref(job.link_kwitansi) },
                    { label: 'BAP', href: safeHref(job.link_bap) },
                    { label: 'Laporan', href: safeHref(job.link_laporan) },
                    { label: 'Suket', href: safeHref(job.link_suket) },
                  ].filter((d) => Boolean(d.href));

                  return (
                    <div
                      key={job.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="inline-flex items-center gap-1 text-xs font-extrabold text-slate-900">
                              <Clock className="h-3.5 w-3.5 text-emerald-700" />
                              {formatShortIndoDate(job.tgl_pemeriksaan)}
                            </span>
                            {job.jenis_alat && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                                {job.jenis_alat}
                              </span>
                            )}
                          </div>
                          {(job.no_bap || job.lokasi) && (
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {job.no_bap ? `BAP: ${job.no_bap}` : ''}
                              {job.no_bap && job.lokasi ? ' · ' : ''}
                              {job.lokasi || ''}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteJob(job.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Hapus pekerjaan"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {job.catatan && <p className="text-xs text-slate-700">{job.catatan}</p>}

                      {docLinks.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {docLinks.map((d) => (
                            <a
                              key={d.label}
                              href={d.href!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/70 text-[11px] font-bold"
                            >
                              <ExternalLink className="h-3 w-3" />
                              {d.label}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
