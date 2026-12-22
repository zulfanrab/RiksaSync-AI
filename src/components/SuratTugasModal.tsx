/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { 
  X, 
  FileText, 
  Download, 
  Calendar, 
  MapPin, 
  User, 
  Phone, 
  Briefcase, 
  ShieldCheck, 
  CheckSquare, 
  Square, 
  Loader2,
  FileDown,
  Info,
  RefreshCw
} from 'lucide-react';
import { Schedule, Manpower, Unit } from '../types';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { 
  getStoredNomorUrut, 
  formatNomorSurat, 
  buildDocFileName,
  resolveSchedulePersonnels, 
  extractKotaTujuan, 
  formatTanggalIndonesia,
  formatWaktuPukul,
  generateSuratTugasDocx,
  generateSuratTugasPdf
} from '../lib/documentGenerator';

interface SuratTugasModalProps {
  isOpen: boolean;
  onClose: () => void;
  schedule: Schedule | null;
  manpowerList: Manpower[];
  units?: Unit[];
}

export default function SuratTugasModal({
  isOpen,
  onClose,
  schedule,
  manpowerList,
  units = []
}: SuratTugasModalProps) {
  // ── STATE FORM (Selalu dipanggil sebelum early return agar mematuhi React Rules of Hooks) ──
  const [nomorUrutInput, setNomorUrutInput] = useState<string>('1');
  const [jenisKegiatan, setJenisKegiatan] = useState<string>('Riksa Uji');
  const [detailUnit, setDetailUnit] = useState<string>('');
  const [picName, setPicName] = useState<string>('');
  const [picPhone, setPicPhone] = useState<string>('');
  const [clientAddress, setClientAddress] = useState<string>('');
  const [kotaTujuan, setKotaTujuan] = useState<string>('Bandung');
  const [includeSppd, setIncludeSppd] = useState<boolean>(true);

  const [isDownloadingDocx, setIsDownloadingDocx] = useState<boolean>(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dbNextNomor, setDbNextNomor] = useState<number | null>(null);
  const [loadingDbNomor, setLoadingDbNomor] = useState<boolean>(false);

  const isBusy = isDownloadingDocx || isDownloadingPdf;
  const backdropProps = useBackdropDismiss(onClose, !isBusy);
  const nomorUrut = Math.max(1, Math.min(9999, parseInt(nomorUrutInput, 10) || 1));

  // Fetch suggested next Surat Tugas number from Supabase Penomoran DB
  const fetchDbNextNomor = async (targetSchedule: Schedule) => {
    if (!isSupabaseConfigured || !supabase) return;
    setLoadingDbNomor(true);
    try {
      const year = targetSchedule.start_date
        ? parseInt(targetSchedule.start_date.split('-')[0], 10) || new Date().getFullYear()
        : new Date().getFullYear();
      const { data: jenisRows } = await supabase
        .from('pn_jenis')
        .select('id, kode')
        .eq('kelompok', 'tugas');
      const tugasIds = (jenisRows || []).map((j: any) => j.id);
      if (tugasIds.length > 0) {
        const { data: counterRows } = await supabase
          .from('pn_counter')
          .select('terakhir')
          .in('jenis_id', tugasIds)
          .eq('tahun', year);
        const maxCounter = (counterRows || []).reduce(
          (acc: number, row: any) => Math.max(acc, Number(row.terakhir) || 0),
          0
        );
        if (maxCounter > 0) {
          const nextNum = maxCounter + 1;
          setDbNextNomor(nextNum);
          // Jika jadwal ini belum pernah menyimpan nomor khusus di localStorage, sinkronkan otomatis dengan DB Penomoran
          try {
            const raw = localStorage.getItem('riksasync_surat_tugas_counter_v1');
            const parsed = raw ? JSON.parse(raw) : {};
            const hasSavedScheduleNomor = Boolean(parsed?.scheduleMap?.[targetSchedule.id]);
            if (!hasSavedScheduleNomor) {
              setNomorUrutInput(String(nextNum));
            }
          } catch {
            // ignore
          }
          return;
        }
      }
      setDbNextNomor(null);
    } catch {
      setDbNextNomor(null);
    } finally {
      setLoadingDbNomor(false);
    }
  };

  // Escape key close (disabled while generating DOCX/PDF)
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isBusy, onClose]);

  // ── INITIALIZE / PREFILL FROM SCHEDULE ──────────────────────────────────────
  useEffect(() => {
    if (!isOpen || !schedule) return;

    // Nomor urut tersimpan atau counter baru
    const initialNomor = getStoredNomorUrut(schedule.id, schedule.start_date);
    setNomorUrutInput(String(initialNomor));
    setDbNextNomor(null);
    fetchDbNextNomor(schedule);

    // Jenis Kegiatan / Agenda (prioritaskan manual_agenda jika tipe Lainnya)
    const initialJenis = schedule.agenda_type === 'Lainnya'
      ? (schedule.manual_agenda?.trim() || 'Lainnya')
      : (schedule.agenda_type?.trim() || 'Riksa Uji');
    setJenisKegiatan(initialJenis);

    // Detail Unit: prioritaskan unit_descriptions, lalu nama unit dari schedule.unit_ids
    let initialUnit = '-';
    if (schedule.unit_descriptions && schedule.unit_descriptions.length > 0) {
      initialUnit = schedule.unit_descriptions.join(', ');
    } else if (schedule.unit_ids && schedule.unit_ids.length > 0) {
      const matchedUnitNames = schedule.unit_ids
        .map(uid => units.find(u => u.id === uid)?.unit_name)
        .filter(Boolean) as string[];
      initialUnit = matchedUnitNames.length > 0
        ? matchedUnitNames.join(', ')
        : (schedule.agenda_type === 'Riksa Uji' ? 'Peralatan & Instalasi K3' : '-');
    } else if (schedule.agenda_type === 'Riksa Uji') {
      initialUnit = 'Peralatan & Instalasi K3';
    }
    setDetailUnit(initialUnit);

    // PIC & Kontak
    setPicName(schedule.pic_name || '');
    setPicPhone(schedule.pic_phone || '');

    // Alamat & Kota
    const initialAddress = schedule.client_address || schedule.location || '';
    setClientAddress(initialAddress);
    setKotaTujuan(extractKotaTujuan(initialAddress || schedule.client_name || ''));

    setIncludeSppd(true);
    setErrorMessage(null);
  }, [isOpen, schedule, units]);

  // ── LIVE PREVIEW NOMOR SURAT ───────────────────────────────────────────────
  const nomorSuratST = useMemo(() => {
    return formatNomorSurat(nomorUrut, 'ST', schedule?.start_date);
  }, [nomorUrut, schedule?.start_date]);

  const nomorSuratSPPD = useMemo(() => {
    return formatNomorSurat(nomorUrut, 'SPPD', schedule?.start_date);
  }, [nomorUrut, schedule?.start_date]);

  const sampleFileName = useMemo(() => {
    return buildDocFileName(nomorUrut, schedule?.client_name || 'Klien', schedule?.start_date || '', 'docx');
  }, [nomorUrut, schedule?.client_name, schedule?.start_date]);

  // ── RESOLVED PERSONNELS ────────────────────────────────────────────────────
  const resolvedPersonnels = useMemo(() => {
    if (!schedule) return [];
    return resolveSchedulePersonnels(schedule, manpowerList);
  }, [schedule, manpowerList]);

  if (!isOpen || !schedule) return null;

  // ── DOWNLOAD HANDLERS ──────────────────────────────────────────────────────
  const getGeneratorOptions = () => ({
    nomorUrut,
    customNomorSurat: nomorSuratST,
    jenisAgenda: jenisKegiatan.trim() || (schedule.agenda_type === 'Lainnya' ? (schedule.manual_agenda || 'Lainnya') : (schedule.agenda_type || 'Riksa Uji')),
    detailUnit: detailUnit.trim() || '-',
    picName: picName.trim() || '-',
    picPhone: picPhone.trim() || '-',
    clientAddress: clientAddress.trim() || '-',
    kotaTujuan: kotaTujuan.trim() || 'Bandung',
    includeSppd
  });

  // Sync nomor urut yang dipakai ke Supabase pn_counter (kelompok 'tugas') agar sinkron dengan Penomoran Surat
  const syncCounterToPenomoranDb = async (targetSchedule: Schedule, usedNomor: number) => {
    if (!isSupabaseConfigured || !supabase) return;
    try {
      const year = targetSchedule.start_date
        ? parseInt(targetSchedule.start_date.split('-')[0], 10) || new Date().getFullYear()
        : new Date().getFullYear();
      const { data: jenisRows } = await supabase
        .from('pn_jenis')
        .select('id')
        .eq('kelompok', 'tugas');
      const tugasIds = (jenisRows || []).map((j: any) => j.id);
      if (tugasIds.length === 0) return;

      for (const jenisId of tugasIds) {
        const { data: existing } = await supabase
          .from('pn_counter')
          .select('id, terakhir')
          .eq('jenis_id', jenisId)
          .eq('tahun', year)
          .maybeSingle();

        if (existing) {
          if (usedNomor > (Number(existing.terakhir) || 0)) {
            await supabase
              .from('pn_counter')
              .update({ terakhir: usedNomor })
              .eq('id', existing.id);
          }
        } else {
          await supabase
            .from('pn_counter')
            .insert({ jenis_id: jenisId, tahun: year, terakhir: usedNomor });
        }
      }
      setDbNextNomor(usedNomor + 1);
    } catch (err) {
      console.warn('Gagal sinkronisasi counter ke DB Penomoran:', err);
    }
  };

  const handleDownloadDocx = async () => {
    try {
      setIsDownloadingDocx(true);
      setErrorMessage(null);
      await generateSuratTugasDocx(schedule, manpowerList, getGeneratorOptions());
      await syncCounterToPenomoranDb(schedule, nomorUrut);
    } catch (err) {
      console.error(err);
      setErrorMessage(`Gagal generate Word (.docx): ${(err as Error).message}`);
    } finally {
      setIsDownloadingDocx(false);
    }
  };

  const handleDownloadPdf = async () => {
    try {
      setIsDownloadingPdf(true);
      setErrorMessage(null);
      await generateSuratTugasPdf(schedule, manpowerList, getGeneratorOptions());
      await syncCounterToPenomoranDb(schedule, nomorUrut);
    } catch (err) {
      console.error(err);
      setErrorMessage(`Gagal generate PDF (.pdf): ${(err as Error).message}`);
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-2.5 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
      {...backdropProps}
    >
      <div 
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] my-auto flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/90 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-blue-100 text-blue-700 rounded-xl border border-blue-200/80 shrink-0">
              <FileText className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-slate-800 text-sm sm:text-base leading-tight">
                Cetak Surat Tugas & SPPD
              </h3>
              <p className="text-xs text-slate-500 font-medium mt-0.5 truncate">
                {schedule.client_name} • <span className="font-semibold text-blue-600">{schedule.agenda_type === 'Lainnya' ? (schedule.manual_agenda || 'Lainnya') : (schedule.agenda_type || 'Riksa Uji')}</span>
              </p>
              <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                📅 {formatTanggalIndonesia(schedule.start_date)}
                {schedule.end_date && schedule.end_date !== schedule.start_date ? ` s.d. ${formatTanggalIndonesia(schedule.end_date)}` : ''} • 🕒 {formatWaktuPukul(schedule)}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 disabled:opacity-40 rounded-xl transition-all cursor-pointer shrink-0"
            title="Tutup Modal (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 min-h-0 space-y-4">
          {/* Error Banner */}
          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-start gap-2">
              <Info className="h-4 w-4 shrink-0 mt-0.5 text-rose-500" />
              <div className="font-medium whitespace-pre-line">{errorMessage}</div>
            </div>
          )}

          {/* Section 1: Nomor Surat Configuration & Live Preview */}
          <div className="bg-gradient-to-r from-blue-50 to-indigo-50/60 border border-blue-200/80 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <span>Nomor Urut Surat</span>
              </label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {dbNextNomor !== null && (
                  <button
                    type="button"
                    onClick={() => setNomorUrutInput(String(dbNextNomor))}
                    className="text-[10px] font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1 cursor-pointer transition-colors"
                    title="Gunakan nomor urut berikutnya dari Database Penomoran"
                  >
                    <RefreshCw className={`h-2.5 w-2.5 ${loadingDbNomor ? 'animate-spin' : ''}`} />
                    <span>Gunakan DB Penomoran (#{String(dbNextNomor).padStart(3, '0')})</span>
                  </button>
                )}
                <span className="text-[10px] text-blue-700 font-medium bg-blue-100/80 px-2 py-0.5 rounded-full border border-blue-200">
                  Counter Lokal
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
              <div>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={nomorUrutInput}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                    setNomorUrutInput(digits);
                  }}
                  onBlur={() => {
                    const normalized = Math.max(1, Math.min(9999, parseInt(nomorUrutInput, 10) || 1));
                    setNomorUrutInput(String(normalized));
                  }}
                  className="w-full font-mono text-base font-bold bg-white border border-blue-300 rounded-lg px-3 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 text-center"
                />
                <span className="text-[10px] text-slate-400 block text-center mt-1">Ubah manual jika perlu</span>
              </div>

              <div className="sm:col-span-2 bg-white/90 p-2.5 rounded-lg border border-blue-200/70 space-y-1">
                <div className="text-[11px] text-slate-600 flex justify-between">
                  <span className="font-semibold text-slate-500">No. Surat Tugas:</span>
                  <span className="font-mono font-bold text-blue-700">{nomorSuratST}</span>
                </div>
                {includeSppd && (
                  <div className="text-[11px] text-slate-600 flex justify-between border-t border-slate-100 pt-1">
                    <span className="font-semibold text-slate-500">No. SPPD:</span>
                    <span className="font-mono font-bold text-indigo-700">{nomorSuratSPPD}</span>
                  </div>
                )}
                <div className="text-[10px] text-slate-500 border-t border-slate-100 pt-1 flex items-center justify-between">
                  <span className="font-semibold text-slate-400">File:</span>
                  <span className="font-mono text-slate-600 truncate max-w-[260px]" title={sampleFileName}>{sampleFileName}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Personel Bertugas Preview */}
          <div className="border border-slate-200 rounded-xl p-3.5 space-y-2 bg-slate-50/50">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>Susunan Tim Personel ({resolvedPersonnels.length})</span>
              </span>
              <span className="text-[10px] text-slate-500">
                {schedule.hide_lead_expert || !schedule.lead_expert_id ? 'No. 1 = Ketua Pelaksana' : 'No. 1 = Ketua / Lead Expert'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-[10px] uppercase font-bold">
                    <th className="py-1 px-2 w-8 text-center">No</th>
                    <th className="py-1 px-2">Nama Resmi</th>
                    <th className="py-1 px-2 w-28 text-center">NIK</th>
                    <th className="py-1 px-2">Jabatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {resolvedPersonnels.map((p) => (
                    <tr key={p.NO} className={p.isLead ? 'bg-emerald-50/60 font-semibold' : ''}>
                      <td className="py-1.5 px-2 text-center text-slate-600 font-mono text-[11px]">{p.NO}</td>
                      <td className="py-1.5 px-2 text-slate-800">
                        {p.NAMA}
                        {p.isLead && (
                          <span className="ml-1.5 text-[9px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded font-bold uppercase tracking-wider">
                            Lead
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-center font-mono text-[11px] text-slate-600">{p.NIK}</td>
                      <td className="py-1.5 px-2 text-slate-600 italic font-medium">{p.JABATAN}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 3: Quick Edit Fields */}
          <div className="space-y-3">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
              Detail Dokumen Penugasan
            </span>

            {/* Jenis Kegiatan / Agenda Penugasan */}
            <div>
              <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <FileText className="h-3 w-3 text-slate-400" />
                  <span>Jenis Kegiatan / Agenda Penugasan</span>
                </span>
                {schedule.agenda_type === 'Lainnya' && (
                  <span className="text-[10px] text-amber-700 font-bold bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                    Agenda Manual
                  </span>
                )}
              </label>
              <input
                type="text"
                value={jenisKegiatan}
                onChange={(e) => setJenisKegiatan(e.target.value)}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 font-semibold"
                placeholder="Contoh: Riksa Uji, Survey Lapangan, Training K3, Meeting..."
              />
            </div>

            {/* Objek Pemeriksaan */}
            <div>
              <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                <Briefcase className="h-3 w-3 text-slate-400" />
                <span>Objek Pemeriksaan / Detail Unit</span>
              </label>
              <textarea
                value={detailUnit}
                onChange={(e) => setDetailUnit(e.target.value)}
                rows={2}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="Contoh: Forklift 3 Ton, Boiler 5 Ton, Over Head Crane"
              />
            </div>

            {/* PIC Lapangan & Kontak */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                  <User className="h-3 w-3 text-slate-400" />
                  <span>Nama PIC Lapangan</span>
                </label>
                <input
                  type="text"
                  value={picName}
                  onChange={(e) => setPicName(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Nama PIC Klien"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                  <Phone className="h-3 w-3 text-slate-400" />
                  <span>Kontak PIC</span>
                </label>
                <input
                  type="text"
                  value={picPhone}
                  onChange={(e) => setPicPhone(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Nomor HP / WhatsApp"
                />
              </div>
            </div>

            {/* Alamat Lengkap Penugasan */}
            <div>
              <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                <MapPin className="h-3 w-3 text-slate-400" />
                <span>Alamat Lengkap Lokasi Penugasan</span>
              </label>
              <textarea
                value={clientAddress}
                onChange={(e) => setClientAddress(e.target.value)}
                rows={2}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="Alamat lengkap proyek / pabrik / kantor klien"
              />
            </div>

            {/* Kota Tujuan SPPD */}
            <div>
              <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <MapPin className="h-3 w-3 text-indigo-500" />
                  <span>Kota Tujuan (untuk Lembar SPPD)</span>
                </span>
                <span className="text-[10px] text-slate-400 font-normal">Contoh: Bandung, Bekasi, Karawang</span>
              </label>
              <input
                type="text"
                value={kotaTujuan}
                onChange={(e) => setKotaTujuan(e.target.value)}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-semibold"
                placeholder="Nama Kota Tujuan"
              />
            </div>
          </div>

          {/* Section 4: Checkbox Opsi SPPD (Halaman 2) */}
          <div className="pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setIncludeSppd(!includeSppd)}
              className="flex items-center gap-2.5 text-xs text-slate-700 font-semibold hover:text-slate-900 cursor-pointer select-none"
            >
              {includeSppd ? (
                <CheckSquare className="h-4 w-4 text-blue-600" />
              ) : (
                <Square className="h-4 w-4 text-slate-400" />
              )}
              <span>Sertakan Lampiran SPPD & Lembar Visum (Halaman 2)</span>
            </button>
            <p className="text-[10px] text-slate-400 ml-7 mt-0.5">
              Jika tidak dicentang, dokumen yang dicetak hanya 1 halaman (Surat Tugas saja).
            </p>
          </div>
        </div>

        {/* Footer Buttons */}
        <div className="p-3.5 sm:p-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="text-xs font-bold text-slate-600 hover:text-slate-800 bg-white hover:bg-slate-100 px-4 py-2 rounded-xl border border-slate-200 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
          >
            Batal
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {/* Tombol Download Word (.docx) */}
            <button
              type="button"
              onClick={handleDownloadDocx}
              disabled={isDownloadingDocx || isDownloadingPdf}
              className="text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 rounded-xl border border-blue-700 transition-all flex items-center gap-1.5 shadow-xs active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isDownloadingDocx ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              ) : (
                <FileDown className="h-4 w-4 shrink-0" />
              )}
              <span>Download Word (.docx)</span>
            </button>

            {/* Tombol Download PDF (.pdf) */}
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloadingDocx || isDownloadingPdf}
              className="text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl border border-emerald-700 transition-all flex items-center gap-1.5 shadow-xs active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isDownloadingPdf ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              ) : (
                <Download className="h-4 w-4 shrink-0" />
              )}
              <span>Download PDF (.pdf)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

