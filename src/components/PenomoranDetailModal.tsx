/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { X, AlertTriangle, CheckCircle2, History, Ban, Copy, Check, Pencil, Trash2, Save } from 'lucide-react';
import { PnJenis, PnNomor, PnLog, formatNomorUrut } from '../types/penomoran';
import { supabase } from '../lib/supabase';
import { syncSingleNomorToSheets } from '../lib/penomoranSync';

interface PenomoranDetailModalProps {
  nomor: PnNomor;
  jenis: PnJenis;
  isAdmin: boolean;
  isSuperAdmin?: boolean;
  isLatestNumber?: boolean;
  actorUsername?: string;
  onClose: () => void;
  onCancelSuccess: (updatedNomor: PnNomor) => void;
  onEditSuccess?: (updatedNomor: PnNomor) => void;
  onDeleteSuccess?: (deletedId: string) => void;
  onRevisiClick: (nomor: PnNomor) => void;
}

export default function PenomoranDetailModal({
  nomor,
  jenis,
  isAdmin,
  isSuperAdmin = false,
  isLatestNumber = false,
  actorUsername = '',
  onClose,
  onCancelSuccess,
  onEditSuccess,
  onDeleteSuccess,
  onRevisiClick
}: PenomoranDetailModalProps) {
  const [logs, setLogs] = useState<PnLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Pembatalan state
  const [showCancelPrompt, setShowCancelPrompt] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const cancellingLockRef = useRef(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [copiedNo, setCopiedNo] = useState(false);

  // Koreksi / Edit minor state (tanpa cancel)
  const [showEditForm, setShowEditForm] = useState(false);
  const [editKlien, setEditKlien] = useState(nomor.klien || '');
  const [editPerihal, setEditPerihal] = useState(nomor.perihal || '');
  const [editRef, setEditRef] = useState(nomor.ref || '');
  const [editTanggal, setEditTanggal] = useState(nomor.tanggal || '');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Hapus nomor paling terakhir (KHUSUS Zulfan + rollback counter)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Ambil data audit log (pn_log)
  useEffect(() => {
    async function fetchLogs() {
      if (!supabase) return;
      setLoadingLogs(true);
      try {
        const { data, error } = await supabase
          .from('pn_log')
          .select('*')
          .eq('nomor_id', nomor.id)
          .order('waktu', { ascending: true });

        if (!error && data) {
          setLogs(data as PnLog[]);
        }
      } catch (err) {
        console.warn('Gagal memuat log:', err);
      } finally {
        setLoadingLogs(false);
      }
    }
    fetchLogs();
  }, [nomor.id]);

  const handleCancelNomor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cancellingLockRef.current || cancelling) return;
    if (!isAdmin) {
      setCancelError('Hanya Admin Penomoran yang berhak membatalkan nomor dokumen.');
      return;
    }
    if (!cancelReason.trim() || cancelReason.trim().length < 3) {
      setCancelError('Alasan pembatalan wajib diisi dengan jelas (minimal 3 karakter).');
      return;
    }

    if (!supabase) return;
    cancellingLockRef.current = true;
    setCancelling(true);
    setCancelError(null);

    try {
      const reason = cancelReason.trim();
      let rpcRes = await supabase.rpc('pn_batalkan', {
        p_id: nomor.id,
        p_alasan: reason
      });

      // Fallback signature jika RPC di Supabase menggunakan nama parameter p_nomor_id
      if (rpcRes.error && /p_nomor_id|Could not find the function/i.test(rpcRes.error.message || '')) {
        rpcRes = await supabase.rpc('pn_batalkan', {
          p_nomor_id: nomor.id,
          p_alasan: reason
        });
      }

      if (rpcRes.error) {
        throw new Error(rpcRes.error.message || 'Gagal membatalkan nomor surat.');
      }

      const updated = (rpcRes.data || { ...nomor, status: 'batal', alasan_batal: reason }) as PnNomor;

      // Sinkronisasi status pembatalan ke Google Sheets (tunggu maks 4 detik agar tidak hang)
      await Promise.race([
        syncSingleNomorToSheets(
          { ...updated, status: 'batal', alasan_batal: reason },
          jenis,
          updated.dibuat_oleh_nama || nomor.dibuat_oleh_nama || 'Admin ARP',
          updated.revisi_dari_no || nomor.revisi_dari_no
        ).catch((syncErr) => console.warn('[Cancel Sync to Sheets Warning]:', syncErr)),
        new Promise((r) => setTimeout(r, 4000))
      ]);

      onCancelSuccess(updated);
      onClose();
    } catch (err: any) {
      console.error('[pn_batalkan Error]:', err);
      setCancelError(err.message || 'Terjadi kesalahan saat membatalkan nomor.');
    } finally {
      cancellingLockRef.current = false;
      setCancelling(false);
    }
  };

  const isBatal = nomor.status === 'batal';
  const formattedNo = formatNomorUrut(nomor.no_urut, jenis.pad_digit);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingEdit || !supabase) return;
    if (!editPerihal.trim() || editPerihal.trim().length < 3) {
      setEditError(`${jenis.label_perihal} wajib diisi minimal 3 karakter.`);
      return;
    }
    if (editTanggal && Number(editTanggal.slice(0, 4)) !== nomor.tahun) {
      setEditError(`Tanggal harus tetap berada di tahun ${nomor.tahun}.`);
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      const { data, error } = await supabase.rpc('pn_ubah', {
        p_id: nomor.id,
        p_klien: editKlien.trim(),
        p_perihal: editPerihal.trim(),
        p_ref: editRef.trim(),
        p_tanggal: editTanggal || nomor.tanggal,
      });
      if (error) throw new Error(error.message || 'Gagal memperbarui data nomor surat.');
      const updated = (data || {
        ...nomor,
        klien: editKlien.trim(),
        perihal: editPerihal.trim(),
        ref: editRef.trim(),
        tanggal: editTanggal || nomor.tanggal,
      }) as PnNomor;

      await Promise.race([
        syncSingleNomorToSheets(
          updated,
          jenis,
          updated.dibuat_oleh_nama || nomor.dibuat_oleh_nama || 'Admin ARP',
          updated.revisi_dari_no || nomor.revisi_dari_no
        ).catch((syncErr) => console.warn('[Edit Sync to Sheets Warning]:', syncErr)),
        new Promise((r) => setTimeout(r, 3500)),
      ]);

      setShowEditForm(false);
      onEditSuccess?.(updated);
      onClose();
    } catch (err: any) {
      setEditError(err?.message || 'Gagal menyimpan perubahan.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteLastNumber = async () => {
    if (deleting || !supabase || !isSuperAdmin || !isLatestNumber) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const { error } = await supabase.rpc('pn_hapus_terakhir', {
        p_id: nomor.id,
        p_actor_username: actorUsername || 'zulfan',
      });
      if (error) {
        if (/Could not find the function|pn_hapus_terakhir/i.test(error.message || '')) {
          throw new Error(
            'Fungsi SQL pn_hapus_terakhir belum dijalankan di Supabase. Jalankan migrations/012_penomoran_delete_last_and_edit.sql terlebih dahulu.'
          );
        }
        throw new Error(error.message || 'Gagal menghapus nomor terakhir.');
      }
      onDeleteSuccess?.(nomor.id);
      onClose();
    } catch (err: any) {
      setDeleteError(err?.message || 'Gagal menghapus nomor terakhir.');
    } finally {
      setDeleting(false);
    }
  };

  const handleCopyFormattedNo = async () => {
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(formattedNo);
        ok = true;
      }
    } catch {}
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = formattedNo;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {}
    }
    if (ok) {
      setCopiedNo(true);
      setTimeout(() => setCopiedNo(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white border border-slate-200 rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]">

        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-xl text-white font-mono font-bold text-xs ${
              isBatal ? 'bg-slate-400' : 'bg-slate-900'
            }`}>
              #{formattedNo}
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-800 leading-tight">
                Detail Dokumen: {jenis.nama}
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                Tahun {nomor.tahun} • No. Urut: {formattedNo}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/50 rounded-xl transition-all cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">

          {/* Banner Status */}
          {isBatal ? (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-800 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-rose-700">
                <Ban className="h-4 w-4" />
                <span>Nomor Surat Dibatalkan</span>
              </div>
              <p className="text-[11px] text-rose-600">
                Alasan: <em>"{nomor.alasan_batal || 'Tidak disertakan'}"</em>
              </p>
              <p className="text-[10px] text-rose-500 mt-0.5">
                Nomor yang telah dibatalkan tidak akan pernah diterbitkan ulang ke dokumen lain.
              </p>
            </div>
          ) : (
            <div className="flex items-center justify-between p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-800">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span className="font-bold">Status: Aktif</span>
              </div>
              {nomor.direvisi_di_no && (
                <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded-full border border-amber-300">
                  Direvisi di No. {formatNomorUrut(nomor.direvisi_di_no, jenis.pad_digit)}
                </span>
              )}
            </div>
          )}

          {/* Rincian Data */}
          <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-4 space-y-2.5">
            <div className="grid grid-cols-3 gap-2 items-center">
              <span className="text-slate-400 font-semibold">Nomor Surat:</span>
              <div className="col-span-2 flex items-center gap-2">
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {formattedNo}
                </span>
                <button
                  type="button"
                  onClick={handleCopyFormattedNo}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-[10px] font-bold text-slate-600 hover:text-emerald-700 transition-all cursor-pointer"
                  title="Salin Nomor Surat"
                >
                  {copiedNo ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedNo ? 'Tersalin!' : 'Salin'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <span className="text-slate-400 font-semibold">Tanggal:</span>
              <span className="col-span-2 font-medium text-slate-800">
                {nomor.tanggal}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <span className="text-slate-400 font-semibold">Dibuat Oleh:</span>
              <span className="col-span-2 font-medium text-slate-800">
                👤 {nomor.dibuat_oleh_nama || 'Karyawan'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <span className="text-slate-400 font-semibold">{jenis.label_klien}:</span>
              <span className="col-span-2 font-medium text-slate-800">
                {nomor.klien || '-'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <span className="text-slate-400 font-semibold">{jenis.label_perihal}:</span>
              <span className="col-span-2 font-medium text-slate-800 leading-relaxed">
                {nomor.perihal}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <span className="text-slate-400 font-semibold">{jenis.label_ref}:</span>
              <span className="col-span-2 font-medium text-slate-800">
                {nomor.ref || '-'}
              </span>
            </div>

            {nomor.revisi_dari_no && (
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-amber-800">
                <span className="font-semibold">Revisi Dari:</span>
                <span className="col-span-2 font-bold">
                  No. {formatNomorUrut(nomor.revisi_dari_no, jenis.pad_digit)}
                </span>
              </div>
            )}
          </div>

          {/* Audit Trail Log History */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-1.5 font-bold text-slate-700">
              <History className="h-3.5 w-3.5 text-slate-500" />
              <span>Riwayat Perubahan (Audit Trail)</span>
            </div>

            {loadingLogs ? (
              <p className="text-[11px] text-slate-400">Memuat log perubahan...</p>
            ) : logs.length === 0 ? (
              <p className="text-[11px] text-slate-400 italic">Belum ada catatan log tersimpan.</p>
            ) : (
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-36 overflow-y-auto">
                {logs.map((log) => (
                  <div key={log.id} className="p-2.5 flex items-start justify-between gap-2 text-[11px]">
                    <div>
                      <span className={`inline-block font-bold uppercase text-[9px] px-1.5 py-0.5 rounded-sm mr-1.5 ${
                        log.aksi === 'buat' ? 'bg-emerald-100 text-emerald-800' :
                        log.aksi === 'revisi' ? 'bg-amber-100 text-amber-800' :
                        log.aksi === 'batal' ? 'bg-rose-100 text-rose-800' :
                        'bg-sky-100 text-sky-800'
                      }`}>
                        {log.aksi}
                      </span>
                      <span className="text-slate-600 font-medium">
                        {log.aksi === 'buat' ? 'Nomor diterbitkan pertama kali' :
                         log.aksi === 'revisi' ? 'Diterbitkan sebagai revisi' :
                         log.aksi === 'batal' ? 'Dibatalkan oleh admin' :
                         'Data informasi diperbarui'}
                      </span>
                    </div>
                    <span className="text-slate-400 shrink-0 font-mono text-[10px]">
                      {new Date(log.waktu).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta' })} WIB
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* FORM KOREKSI / EDIT MINOR (TANPA CANCEL) */}
          {showEditForm && !isBatal && (
            <form onSubmit={handleSaveEdit} className="p-3.5 bg-sky-50 border border-sky-200 rounded-2xl space-y-3 animate-in fade-in">
              <div className="flex items-center gap-1.5 text-sky-900 font-bold">
                <Pencil className="h-4 w-4 text-sky-600" />
                <span>Edit / Koreksi Typo (Tetap Nomor #{formattedNo})</span>
              </div>
              <p className="text-[11px] text-sky-800">
                Cocok untuk typo minor tanpa membatalkan nomor. Perubahan tercatat otomatis di Audit Trail.
              </p>

              {editError && (
                <p className="text-[11px] text-rose-700 font-bold bg-rose-100/80 p-2 rounded-lg">
                  {editError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Tanggal (Tahun {nomor.tahun})
                  </label>
                  <input
                    type="date"
                    value={editTanggal}
                    min={`${nomor.tahun}-01-01`}
                    max={`${nomor.tahun}-12-31`}
                    onChange={(e) => setEditTanggal(e.target.value)}
                    className="w-full text-base sm:text-xs px-2.5 py-2 rounded-xl border border-sky-200 bg-white"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {jenis.label_klien}
                  </label>
                  <input
                    type="text"
                    value={editKlien}
                    onChange={(e) => setEditKlien(e.target.value)}
                    className="w-full text-base sm:text-xs px-2.5 py-2 rounded-xl border border-sky-200 bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {jenis.label_perihal} <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={2}
                  value={editPerihal}
                  onChange={(e) => setEditPerihal(e.target.value)}
                  className="w-full text-base sm:text-xs p-2.5 rounded-xl border border-sky-200 bg-white resize-none"
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {jenis.label_ref}
                </label>
                <input
                  type="text"
                  value={editRef}
                  onChange={(e) => setEditRef(e.target.value)}
                  className="w-full text-base sm:text-xs px-2.5 py-2 rounded-xl border border-sky-200 bg-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowEditForm(false)}
                  disabled={savingEdit}
                  className="px-3 py-1.5 rounded-xl bg-white text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-sky-700 hover:bg-sky-800 text-white font-bold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingEdit ? 'Menyimpan...' : 'Simpan Koreksi'}</span>
                </button>
              </div>
            </form>
          )}

          {/* KONFIRMASI HAPUS NOMOR TERAKHIR (KHUSUS ZULFAN + ROLLBACK COUNTER) */}
          {showDeleteConfirm && isSuperAdmin && isLatestNumber && (
            <div className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-2xl space-y-2.5 animate-in fade-in">
              <div className="flex items-center gap-1.5 text-rose-900 font-extrabold">
                <Trash2 className="h-4 w-4 text-rose-600" />
                <span>Hapus Nomor Terakhir #{formattedNo} ({nomor.tahun}) — Khusus Zulfan</span>
              </div>
              <p className="text-[11px] text-rose-800 leading-relaxed">
                Baris ini akan dihapus permanen dan counter <strong>{jenis.nama} {nomor.tahun}</strong> otomatis mundur dari <strong>{nomor.no_urut}</strong> ke <strong>{Math.max(0, nomor.no_urut - 1)}</strong>, sehingga nomor <strong>#{formattedNo}</strong> bisa diambil kembali dengan bersih.
              </p>
              {deleteError && (
                <p className="text-[11px] text-rose-700 font-bold bg-rose-100 p-2 rounded-lg">
                  {deleteError}
                </p>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(false)}
                  disabled={deleting}
                  className="px-3 py-1.5 rounded-xl bg-white text-slate-700 font-bold hover:bg-slate-100 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleDeleteLastNumber}
                  disabled={deleting}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-extrabold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{deleting ? 'Menghapus...' : 'Ya, Hapus & Mundurkan Counter'}</span>
                </button>
              </div>
            </div>
          )}

          {/* FORM PEMBATALAN OLEH ADMIN */}
          {showCancelPrompt && (
            <form onSubmit={handleCancelNomor} className="p-3.5 bg-rose-50 border border-rose-300 rounded-2xl space-y-3 animate-in fade-in">
              <div className="flex items-center gap-1.5 text-rose-800 font-bold">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                <span>Konfirmasi Pembatalan Nomor Surat</span>
              </div>
              <p className="text-[11px] text-rose-700">
                Peringatan: Tindakan ini permanen. Nomor tidak akan dihapus dari sistem namun ditandai sebagai batal dan tidak dapat digunakan lagi.
              </p>

              {cancelError && (
                <p className="text-[11px] text-rose-600 font-bold bg-rose-100/70 p-2 rounded-lg">
                  {cancelError}
                </p>
              )}

              <div>
                <label className="block text-[11px] font-bold text-rose-900 mb-1">
                  Alasan Pembatalan <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={2}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Contoh: Salah perihal / dibatalkan oleh klien / terjadi kesalahan administrasi"
                  className="w-full text-xs p-2.5 rounded-xl border border-rose-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-rose-500 resize-none"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCancelPrompt(false)}
                  disabled={cancelling}
                  className="px-3 py-1.5 rounded-xl bg-white text-slate-700 font-bold hover:bg-slate-100 transition-all cursor-pointer"
                >
                  Kembali
                </button>
                <button
                  type="submit"
                  disabled={cancelling}
                  className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold transition-all shadow-xs active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  {cancelling ? 'Membatalkan...' : 'Ya, Batalkan Nomor Ini'}
                </button>
              </div>
            </form>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {!isBatal && !showEditForm && (
              <button
                type="button"
                onClick={() => {
                  setShowCancelPrompt(false);
                  setShowDeleteConfirm(false);
                  setEditKlien(nomor.klien || '');
                  setEditPerihal(nomor.perihal || '');
                  setEditRef(nomor.ref || '');
                  setEditTanggal(nomor.tanggal || '');
                  setEditError(null);
                  setShowEditForm(true);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-sky-50 text-sky-800 border border-sky-200 hover:bg-sky-100 transition-all cursor-pointer"
                title="Koreksi typo klien/perihal/ref tanpa ganti nomor"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Edit Typo</span>
              </button>
            )}

            {!isBatal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRevisiClick(nomor);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-all cursor-pointer shadow-2xs active:scale-95"
              >
                <span>Revisi Nomor</span>
              </button>
            )}

            {!isBatal && isAdmin && !showCancelPrompt && (
              <button
                type="button"
                onClick={() => {
                  setShowEditForm(false);
                  setShowDeleteConfirm(false);
                  setShowCancelPrompt(true);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-rose-700 hover:bg-rose-50 transition-all cursor-pointer"
              >
                <Ban className="h-3.5 w-3.5" />
                <span>Batalkan</span>
              </button>
            )}

            {isSuperAdmin && isLatestNumber && !showDeleteConfirm && (
              <button
                type="button"
                onClick={() => {
                  setShowEditForm(false);
                  setShowCancelPrompt(false);
                  setDeleteError(null);
                  setShowDeleteConfirm(true);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold bg-rose-600 hover:bg-rose-700 text-white transition-all cursor-pointer shadow-2xs"
                title="Khusus Zulfan: hapus nomor paling terakhir & mundurkan counter"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hapus Terakhir</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-200 hover:bg-slate-300 text-slate-800 transition-all cursor-pointer"
          >
            Tutup
          </button>
        </div>

      </div>
    </div>
  );
}

