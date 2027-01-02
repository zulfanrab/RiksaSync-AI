/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { X, Check, Copy, AlertCircle, FileText, RefreshCw, Send, Sheet } from 'lucide-react';
import { PnJenis, PnNomor, formatNomorUrut } from '../types/penomoran';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useUser } from '../context/UserContext';
import { syncSingleNomorToSheets } from '../lib/penomoranSync';
import { toWibDate } from '../lib/dateUtils';

interface PenomoranFormModalProps {
  jenis: PnJenis;
  availableJenis?: PnJenis[];
  allowJenisChange?: boolean;
  revisiDariNomor?: PnNomor | null;
  existingClients?: string[];
  onClose: () => void;
  onSuccess: (newNomor: PnNomor) => void;
}

const PenomoranFormModal: React.FC<PenomoranFormModalProps> = ({
  jenis,
  availableJenis = [],
  allowJenisChange = false,
  revisiDariNomor,
  existingClients = [],
  onClose,
  onSuccess
}) => {
  const { activeUser, currentUser } = useUser();

  const isRevisi = Boolean(revisiDariNomor);
  const [selectedJenis, setSelectedJenis] = useState<PnJenis>(jenis);
  const activeJenis = isRevisi ? jenis : selectedJenis;

  useEffect(() => {
    setSelectedJenis(jenis);
  }, [jenis.id]);

  const buildRevisiPerihal = (orig?: string) => {
    if (!orig) return '';
    const cleaned = orig.replace(/^(Revisi:\s*)+/i, '').trim();
    return `Revisi: ${cleaned}`;
  };

  const buildRevisiRef = (rev?: PnNomor | null) => {
    if (!rev) return '';
    const revTag = `Revisi dari No. ${formatNomorUrut(rev.no_urut, activeJenis.pad_digit)}`;
    const origRef = (rev.ref || '').trim();
    if (origRef && !origRef.toLowerCase().includes(revTag.toLowerCase())) {
      return `${revTag} | ${origRef}`;
    }
    return revTag;
  };

  // Form states (default tanggal menggunakan WIB agar tidak mundur 1 hari/tahun di 00:00–06:59 WIB)
  const [klien, setKlien] = useState(revisiDariNomor?.klien || '');
  const [perihal, setPerihal] = useState(revisiDariNomor ? buildRevisiPerihal(revisiDariNomor.perihal) : '');
  const [ref, setRef] = useState(revisiDariNomor ? buildRevisiRef(revisiDariNomor) : '');
  const [tanggal, setTanggal] = useState(() => toWibDate(new Date()));

  // Re-sync autofill when target document / revision props change
  useEffect(() => {
    setKlien(revisiDariNomor?.klien || '');
    setPerihal(revisiDariNomor ? buildRevisiPerihal(revisiDariNomor.perihal) : '');
    setRef(revisiDariNomor ? buildRevisiRef(revisiDariNomor) : '');
    setTanggal(toWibDate(new Date()));
  }, [jenis.id, revisiDariNomor?.id]);

  // UI & feedback states
  const [loading, setLoading] = useState(false);
  const submittingLockRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [issuedNomor, setIssuedNomor] = useState<PnNomor | null>(null);
  const [copied, setCopied] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{
    status: 'idle' | 'syncing' | 'synced' | 'failed';
    message: string;
  }>({ status: 'idle', message: '' });

  const creatorName = currentUser?.full_name || currentUser?.username || activeUser || 'Saya';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingLockRef.current || loading) return;
    if (!perihal.trim() || perihal.trim().length < 3) {
      setErrorMsg(`${activeJenis.label_perihal} wajib diisi minimal 3 karakter.`);
      return;
    }

    if (!isSupabaseConfigured || !supabase) {
      setErrorMsg('Koneksi Supabase belum terkonfigurasi. Tidak dapat mengambil nomor.');
      return;
    }

    submittingLockRef.current = true;
    setLoading(true);
    setErrorMsg(null);

    try {
      // Panggil fungsi database pn_ambil_nomor
      const { data, error } = await supabase.rpc('pn_ambil_nomor', {
        p_jenis_kode: activeJenis.kode,
        p_klien: klien.trim() || null,
        p_perihal: perihal.trim(),
        p_ref: ref.trim() || null,
        p_revisi_dari: revisiDariNomor ? revisiDariNomor.id : null,
        p_tanggal: tanggal
      });

      if (error) {
        throw new Error(error.message || 'Gagal mengambil nomor surat.');
      }

      const record = data as PnNomor;
      setIssuedNomor(record);
      onSuccess(record);

      // Sinkronisasi otomatis ke Google Sheets
      setSyncStatus({ status: 'syncing', message: 'Menyinkronkan ke Google Sheets...' });
      syncSingleNomorToSheets(record, activeJenis, creatorName, revisiDariNomor?.no_urut)
        .then((res) => {
          if (res.success) {
            setSyncStatus({ status: 'synced', message: res.message });
          } else {
            setSyncStatus({ status: 'failed', message: res.message });
          }
        })
        .catch((err) => {
          setSyncStatus({ status: 'failed', message: err.message || 'Gagal sinkronisasi Sheets' });
        });

    } catch (err: any) {
      console.error('[pn_ambil_nomor Error]:', err);
      setErrorMsg(err.message || 'Terjadi kesalahan saat memproses penomoran.');
    } finally {
      submittingLockRef.current = false;
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!issuedNomor) return;
    const formatted = formatNomorUrut(issuedNomor.no_urut, activeJenis.pad_digit);
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(formatted);
        ok = true;
      }
    } catch {}
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = formatted;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {}
    }
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white border border-slate-200 rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]">
        
        {/* Header Modal */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-xl text-white ${isRevisi ? 'bg-amber-500' : 'bg-emerald-600'}`}>
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-800 leading-tight">
                {isRevisi ? 'Revisi Nomor Dokumen' : 'Ambil Nomor Dokumen Baru'}
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                {activeJenis.nama} • {activeJenis.kelompok.toUpperCase()}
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
        <div className="p-5 overflow-y-auto space-y-4">

          {/* SUCCESS SCREEN: NOMOR TERBIT BESAR */}
          {issuedNomor ? (
            <div className="text-center py-6 px-4 space-y-5 animate-in zoom-in-95 duration-200">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 mb-1">
                <Check className="h-6 w-6 stroke-[3]" />
              </div>

              <div>
                <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">
                  Nomor Resmi Berhasil Diterbitkan
                </span>
                <div className="mt-2 text-5xl sm:text-6xl font-black text-slate-900 tracking-tight font-mono py-3 px-6 bg-emerald-50/70 border-2 border-emerald-300 rounded-3xl inline-block shadow-inner">
                  {formatNomorUrut(issuedNomor.no_urut, activeJenis.pad_digit)}
                </div>
                <p className="text-xs text-slate-500 mt-2 font-medium">
                  {activeJenis.nama} • Tahun {issuedNomor.tahun}
                </p>
              </div>

              {/* Rincian Singkat Dokumen */}
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3.5 text-left text-xs space-y-1.5 max-w-sm mx-auto">
                {issuedNomor.klien && (
                  <div className="flex justify-between">
                    <span className="text-slate-400">{activeJenis.label_klien}:</span>
                    <span className="font-semibold text-slate-700 text-right">{issuedNomor.klien}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-400">{activeJenis.label_perihal}:</span>
                  <span className="font-semibold text-slate-700 text-right truncate max-w-[200px]">{issuedNomor.perihal}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Tanggal:</span>
                  <span className="font-semibold text-slate-700">{issuedNomor.tanggal}</span>
                </div>
                {isRevisi && revisiDariNomor && (
                  <div className="flex justify-between text-amber-700 pt-1 border-t border-slate-200">
                    <span>Revisi Dari:</span>
                    <span className="font-bold">No. {formatNomorUrut(revisiDariNomor.no_urut, activeJenis.pad_digit)}</span>
                  </div>
                )}
              </div>

              {/* Status Sinkronisasi Google Sheets */}
              <div className="max-w-sm mx-auto">
                {syncStatus.status === 'syncing' && (
                  <div className="flex items-center justify-center gap-2 py-2 px-3 bg-sky-50 border border-sky-200 rounded-xl text-sky-700 text-[11px] font-medium">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    <span>{syncStatus.message}</span>
                  </div>
                )}
                {syncStatus.status === 'synced' && (
                  <div className="flex items-center justify-center gap-2 py-2 px-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-[11px] font-medium">
                    <Check className="h-3.5 w-3.5 text-emerald-600 stroke-[3]" />
                    <span>{syncStatus.message}</span>
                  </div>
                )}
                {syncStatus.status === 'failed' && (
                  <div className="flex items-center justify-center gap-2 py-2 px-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-[11px] font-medium">
                    <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                    <span>Tersimpan di database. Info: {syncStatus.message}</span>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3 rounded-2xl font-bold text-xs sm:text-sm bg-slate-900 text-white hover:bg-slate-800 transition-all cursor-pointer shadow-md active:scale-95"
                >
                  {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                  <span>{copied ? 'Berhasil Disalin!' : 'Salin Nomor'}</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto px-5 py-3 rounded-2xl font-bold text-xs sm:text-sm bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer"
                >
                  Selesai
                </button>
              </div>
            </div>
          ) : (
            /* FORM INPUT */
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMsg && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-700 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-500" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Alert Mode Revisi */}
              {isRevisi && revisiDariNomor && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-800 flex items-start gap-2">
                  <RefreshCw className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <span className="font-bold">Mode Revisi:</span> Menerbitkan nomor baru yang akan merujuk ke{' '}
                    <strong>No. {formatNomorUrut(revisiDariNomor.no_urut, activeJenis.pad_digit)}</strong>.
                  </div>
                </div>
              )}

              {/* Pemilih Jenis Dokumen (tampil saat dibuka dari tombol header "Ambil Nomor Baru") */}
              {allowJenisChange && !isRevisi && availableJenis.length > 1 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Pilih Jenis Dokumen <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={activeJenis.id}
                    onChange={(e) => {
                      const next = availableJenis.find(j => j.id === e.target.value);
                      if (next) setSelectedJenis(next);
                    }}
                    className="w-full text-xs font-bold px-3.5 py-2.5 rounded-xl border border-emerald-300 bg-emerald-50/40 text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                  >
                    {availableJenis.map(j => (
                      <option key={j.id} value={j.id}>
                        {j.nama} ({j.kode})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Field: Tanggal & Dibuat Oleh (Otomatis) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Tanggal Dokumen
                  </label>
                  <input
                    type="date"
                    value={tanggal}
                    onChange={(e) => setTanggal(e.target.value)}
                    className="w-full text-base sm:text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-200 bg-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Dibuat Oleh (Otomatis)
                  </label>
                  <div className="w-full text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-600 truncate">
                    👤 {creatorName}
                  </div>
                </div>
              </div>

              {/* Indikator Tahun Penomoran Anti-Salah-Tahun (khususnya transisi 2026 -> 2027) */}
              {tanggal && (
                <div
                  className={`px-3 py-2 rounded-xl border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                    tanggal.startsWith('2026')
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <span>
                    Akan masuk urutan <strong>Tahun {tanggal.slice(0, 4)}</strong>
                    {tanggal.startsWith('2027')
                      ? ' · Butuh nomor susulan 2026? Ubah tanggal ke Des 2026.'
                      : ' · Mode nomor susulan 2026 aktif.'}
                  </span>
                  {tanggal.startsWith('2027') ? (
                    <button
                      type="button"
                      onClick={() => setTanggal('2026-12-31')}
                      className="px-2 py-0.5 rounded-lg bg-white border border-emerald-300 text-emerald-900 font-bold hover:bg-emerald-100 cursor-pointer shrink-0"
                    >
                      Pakai 31 Des 2026
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setTanggal(toWibDate(new Date()))}
                      className="px-2 py-0.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold hover:bg-amber-100 cursor-pointer shrink-0"
                    >
                      Kembali ke 2027
                    </button>
                  )}
                </div>
              )}

              {/* Field: Klien / Vendor / Lokasi */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {activeJenis.label_klien} <span className="text-slate-400 font-normal">(Opsional)</span>
                </label>
                <input
                  type="text"
                  list="pn-existing-clients"
                  autoComplete="off"
                  data-lpignore="true"
                  value={klien}
                  onChange={(e) => setKlien(e.target.value)}
                  placeholder={`Contoh: PT Tatamulia Nusantara Indah`}
                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                />
                {existingClients.length > 0 && (
                  <datalist id="pn-existing-clients">
                    {existingClients.map((clientOption) => (
                      <option key={clientOption} value={clientOption} />
                    ))}
                  </datalist>
                )}
              </div>

              {/* Field: Perihal (Wajib) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {activeJenis.label_perihal} <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={2}
                  autoComplete="off"
                  value={perihal}
                  onChange={(e) => setPerihal(e.target.value)}
                  placeholder="Ketik keterangan perihal atau nama pekerjaan secara jelas..."
                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-emerald-500 resize-none"
                  required
                />
              </div>

              {/* Field: Ref / No Kontrak / Keterangan */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {activeJenis.label_ref} <span className="text-slate-400 font-normal">(Opsional)</span>
                </label>
                <input
                  type="text"
                  autoComplete="off"
                  data-lpignore="true"
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                  placeholder="Contoh: No. PO / No. Kontrak / Catatan Tambahan"
                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Footer Modal Action */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={loading}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-all cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className={`flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold text-white transition-all shadow-md active:scale-95 cursor-pointer ${
                    isRevisi ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'
                  } disabled:opacity-50`}
                >
                  {loading ? (
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>{loading ? 'Menerbitkan...' : isRevisi ? 'Terbitkan Nomor Revisi' : 'Ambil Nomor Sekarang'}</span>
                </button>
              </div>
            </form>
          )}

        </div>
      </div>
    </div>
  );
};

export default PenomoranFormModal;

