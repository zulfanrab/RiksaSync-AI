/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Send,
  Calendar,
  ChevronDown,
  ChevronUp,
  Plus,
  Search,
  AlertCircle,
  Check,
  RotateCcw,
  UserPlus,
} from 'lucide-react';
import type {
  FollowUpClient,
  FollowUpLog,
  FollowUpMasterCategory,
  FollowUpMasterOption,
} from '../../types/followup';
import {
  addDaysIso,
  formatShortIndoDate,
  getTodayWibIso,
} from '../../lib/followUpEngine';
import {
  addMasterOption,
  createFollowUpLog,
  getLastUsedKanal,
  loadLocalFuDraft,
  saveLocalFuDraft,
  updateFollowUpLog,
} from '../../lib/followUpService';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';

interface FollowUpActionPanelProps {
  isOpen: boolean;
  initialClient: FollowUpClient | null;
  editingLog?: FollowUpLog | null;
  allClients: FollowUpClient[];
  masterOptions: FollowUpMasterOption[];
  activeUser: string;
  onClose: () => void;
  onSaved: (savedLog: FollowUpLog, isEdit: boolean) => void;
  onMasterOptionAdded: (option: FollowUpMasterOption) => void;
  onOpenNewClient?: () => void;
}

interface FuDraftShape {
  clientId: string;
  isi: string;
  tahap: string;
  fuBerikutnya: string;
  tanggalFu: string;
  picInternal: string;
  kanal: string;
  catatan: string;
  trackingCashback: string;
  linkDokumen: string;
}

const FALLBACK_TAHAP = [
  'Baru dihubungi',
  'Dalam proses',
  'SURVEY',
  'Deal',
  'Penagihan',
  'Tidak lanjut',
];

const FALLBACK_KANAL = ['WhatsApp', 'Telepon', 'Email', 'Kunjungan', 'Meeting Online'];

export default function FollowUpActionPanel({
  isOpen,
  initialClient,
  editingLog,
  allClients,
  masterOptions,
  activeUser,
  onClose,
  onSaved,
  onMasterOptionAdded,
  onOpenNewClient,
}: FollowUpActionPanelProps) {
  const isEdit = Boolean(editingLog);
  const todayWib = useMemo(() => getTodayWibIso(), []);
  const draftKey = useMemo(
    () => (editingLog ? `edit_${editingLog.id}` : `new_${initialClient?.id || 'pick'}`),
    [editingLog, initialClient?.id]
  );

  const tahapOptions = useMemo(() => {
    const fromDb = masterOptions
      .filter((o) => o.kategori === 'tahap' && o.aktif)
      .map((o) => o.nilai);
    return fromDb.length > 0 ? fromDb : FALLBACK_TAHAP;
  }, [masterOptions]);

  const kanalOptions = useMemo(() => {
    const fromDb = masterOptions
      .filter((o) => o.kategori === 'kanal' && o.aktif)
      .map((o) => o.nilai);
    return fromDb.length > 0 ? fromDb : FALLBACK_KANAL;
  }, [masterOptions]);

  const picOptions = useMemo(() => {
    const fromDb = masterOptions
      .filter((o) => o.kategori === 'pic_internal' && o.aktif)
      .map((o) => o.nilai);
    const set = new Set<string>(fromDb);
    if (activeUser?.trim()) set.add(activeUser.trim());
    return Array.from(set);
  }, [masterOptions, activeUser]);

  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [clientSearch, setClientSearch] = useState('');
  const [showClientPicker, setShowClientPicker] = useState(false);

  const [isi, setIsi] = useState('');
  const [tahap, setTahap] = useState('Dalam proses');
  const [fuBerikutnya, setFuBerikutnya] = useState('');
  const [showCustomDate, setShowCustomDate] = useState(false);

  const [tanggalFu, setTanggalFu] = useState(todayWib);
  const [picInternal, setPicInternal] = useState(activeUser || '');
  const [kanal, setKanal] = useState(() => getLastUsedKanal());
  const [catatan, setCatatan] = useState('');
  const [trackingCashback, setTrackingCashback] = useState('');
  const [linkDokumen, setLinkDokumen] = useState('');

  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);

  // Inline tambah pilihan baru
  const [addingCategory, setAddingCategory] = useState<FollowUpMasterCategory | null>(null);
  const [newOptionValue, setNewOptionValue] = useState('');
  const [addingOptionLoading, setAddingOptionLoading] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Inisialisasi state saat panel dibuka
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setAddingCategory(null);
    setNewOptionValue('');
    setClientSearch('');

    const draft = loadLocalFuDraft<FuDraftShape>(draftKey);
    if (draft && (draft.isi || draft.catatan || draft.fuBerikutnya)) {
      setSelectedClientId(draft.clientId || editingLog?.client_id || initialClient?.id || '');
      setShowClientPicker(!(draft.clientId || editingLog?.client_id || initialClient?.id));
      setIsi(draft.isi || '');
      setTahap(draft.tahap || 'Dalam proses');
      setFuBerikutnya(draft.fuBerikutnya || '');
      setShowCustomDate(Boolean(draft.fuBerikutnya));
      setTanggalFu(draft.tanggalFu || todayWib);
      setPicInternal(draft.picInternal || activeUser || '');
      setKanal(draft.kanal || getLastUsedKanal());
      setCatatan(draft.catatan || '');
      setTrackingCashback(draft.trackingCashback || '');
      setLinkDokumen(draft.linkDokumen || '');
      setShowMoreDetails(Boolean(draft.catatan || draft.trackingCashback || draft.linkDokumen));
      setDraftRestored(true);
      return;
    }

    setDraftRestored(false);
    if (editingLog) {
      setSelectedClientId(editingLog.client_id);
      setShowClientPicker(false);
      setIsi(editingLog.isi || '');
      setTahap(editingLog.tahap || 'Dalam proses');
      setFuBerikutnya(editingLog.fu_berikutnya || '');
      setShowCustomDate(Boolean(editingLog.fu_berikutnya));
      setTanggalFu(editingLog.tanggal_fu || todayWib);
      setPicInternal(editingLog.pic_internal || activeUser || '');
      setKanal(editingLog.kanal || getLastUsedKanal());
      setCatatan(editingLog.catatan || '');
      setTrackingCashback(editingLog.tracking_cashback || '');
      setLinkDokumen(editingLog.link_dokumen || '');
      setShowMoreDetails(
        Boolean(editingLog.catatan || editingLog.tracking_cashback || editingLog.link_dokumen)
      );
    } else {
      const cid = initialClient?.id || '';
      setSelectedClientId(cid);
      setShowClientPicker(!cid);
      setIsi('');
      setTahap('Dalam proses');
      setFuBerikutnya('');
      setShowCustomDate(false);
      setTanggalFu(todayWib);
      setPicInternal(activeUser || '');
      setKanal(getLastUsedKanal());
      setCatatan('');
      setTrackingCashback('');
      setLinkDokumen('');
      setShowMoreDetails(false);
    }
  }, [isOpen, editingLog, initialClient, activeUser, todayWib, draftKey]);

  // Simpan draf lokal otomatis agar tidak hilang kalau jaringan gagal / pindah tab
  useEffect(() => {
    if (!isOpen) return;
    const hasContent = Boolean(
      isi.trim() || catatan.trim() || trackingCashback.trim() || linkDokumen.trim() || fuBerikutnya
    );
    if (!hasContent) return;
    saveLocalFuDraft(draftKey, {
      clientId: selectedClientId,
      isi,
      tahap,
      fuBerikutnya,
      tanggalFu,
      picInternal,
      kanal,
      catatan,
      trackingCashback,
      linkDokumen,
    });
  }, [
    isOpen,
    draftKey,
    selectedClientId,
    isi,
    tahap,
    fuBerikutnya,
    tanggalFu,
    picInternal,
    kanal,
    catatan,
    trackingCashback,
    linkDokumen,
  ]);

  const selectedClient = useMemo(
    () => allClients.find((c) => c.id === selectedClientId) || initialClient || null,
    [allClients, selectedClientId, initialClient]
  );

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return allClients.slice(0, 30);
    return allClients
      .filter((c) =>
        `${c.kode_klien} ${c.client_name} ${c.pic_name} ${c.grup || ''} ${c.nama_data_lama || ''}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 30);
  }, [allClients, clientSearch]);

  const backdropProps = useBackdropDismiss(onClose, isOpen && !saving);

  if (!isOpen) return null;

  const quickNextDates = [
    { label: 'Besok', iso: addDaysIso(todayWib, 1) },
    { label: '3 hari', iso: addDaysIso(todayWib, 3) },
    { label: '1 minggu', iso: addDaysIso(todayWib, 7) },
  ];

  const handleAddMasterInline = async (category: FollowUpMasterCategory) => {
    if (!newOptionValue.trim()) return;
    setAddingOptionLoading(true);
    try {
      const added = await addMasterOption(category, newOptionValue.trim(), activeUser);
      onMasterOptionAdded(added);
      if (category === 'tahap') setTahap(added.nilai);
      if (category === 'kanal') setKanal(added.nilai);
      if (category === 'pic_internal') setPicInternal(added.nilai);
      setAddingCategory(null);
      setNewOptionValue('');
    } catch (e: any) {
      setErrorMsg(e?.message || 'Gagal menambah pilihan.');
    } finally {
      setAddingOptionLoading(false);
    }
  };

  const handleClearDraft = () => {
    saveLocalFuDraft(draftKey, null);
    setDraftRestored(false);
    if (editingLog) {
      setIsi(editingLog.isi || '');
      setTahap(editingLog.tahap || 'Dalam proses');
      setFuBerikutnya(editingLog.fu_berikutnya || '');
      setTanggalFu(editingLog.tanggal_fu || todayWib);
      setPicInternal(editingLog.pic_internal || activeUser || '');
      setKanal(editingLog.kanal || getLastUsedKanal());
      setCatatan(editingLog.catatan || '');
      setTrackingCashback(editingLog.tracking_cashback || '');
      setLinkDokumen(editingLog.link_dokumen || '');
    } else {
      setIsi('');
      setTahap('Dalam proses');
      setFuBerikutnya('');
      setShowCustomDate(false);
      setTanggalFu(todayWib);
      setCatatan('');
      setTrackingCashback('');
      setLinkDokumen('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedClientId) {
      setErrorMsg('Pilih klien terlebih dahulu.');
      setShowClientPicker(true);
      return;
    }
    if (!isi.trim()) {
      setErrorMsg('Isi pembicaraan tidak boleh kosong.');
      return;
    }
    if (!tahap.trim()) {
      setErrorMsg('Pilih tahap follow up terlebih dahulu.');
      return;
    }

    setSaving(true);
    try {
      let saved: FollowUpLog;
      if (editingLog) {
        saved = await updateFollowUpLog(
          editingLog,
          {
            tanggal_fu: tanggalFu || todayWib,
            pic_internal: picInternal || activeUser,
            kanal: kanal || getLastUsedKanal(),
            isi: isi.trim(),
            tahap: tahap.trim(),
            fu_berikutnya: fuBerikutnya || null,
            catatan: catatan.trim(),
            tracking_cashback: trackingCashback.trim(),
            link_dokumen: linkDokumen.trim(),
          },
          activeUser
        );
      } else {
        saved = await createFollowUpLog(
          {
            client_id: selectedClientId,
            kode_klien: selectedClient?.kode_klien,
            tanggal_fu: tanggalFu || todayWib,
            pic_internal: picInternal || activeUser,
            kanal: kanal || getLastUsedKanal(),
            isi: isi.trim(),
            tahap: tahap.trim(),
            fu_berikutnya: fuBerikutnya || null,
            catatan: catatan.trim(),
            tracking_cashback: trackingCashback.trim(),
            link_dokumen: linkDokumen.trim(),
          },
          activeUser
        );
      }
      saveLocalFuDraft(draftKey, null);
      onSaved(saved, isEdit);
    } catch (err: any) {
      // Jangan tutup panel & jangan hapus isian user saat simpan gagal
      setErrorMsg(
        err?.message || 'Gagal menyimpan follow up. Isian Anda aman dan belum hilang — silakan coba simpan lagi.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-stretch sm:justify-end"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-none sm:rounded-l-2xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-full sm:h-full overflow-hidden border-t sm:border-t-0 sm:border-l border-slate-200">
        {/* Handle bar mobile */}
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
              {isEdit ? 'Edit Catatan Follow Up' : 'Catat Follow Up'}
            </h3>
            <p className="text-[11px] text-slate-500 truncate">
              {isEdit
                ? 'Perubahan akan mencatat nama pengedit & waktu otomatis'
                : 'Target < 30 detik · Tanggal, PIC & kanal terisi otomatis'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Tutup panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {draftRestored && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
              <span>Draf terakhir yang belum tersimpan dipulihkan otomatis.</span>
              <button
                type="button"
                onClick={handleClearDraft}
                className="inline-flex items-center gap-1 font-bold text-amber-800 hover:underline shrink-0 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
              <div className="flex-1">
                <p className="font-bold">Belum tersimpan (isian Anda tetap aman)</p>
                <p className="text-[11px] mt-0.5">{errorMsg}</p>
              </div>
            </div>
          )}

          {/* Klien terpilih atau pencarian klien */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700">Klien</label>
              {!isEdit && selectedClient && !showClientPicker && (
                <button
                  type="button"
                  onClick={() => setShowClientPicker(true)}
                  className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                >
                  Ganti klien
                </button>
              )}
            </div>

            {selectedClient && !showClientPicker ? (
              <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-extrabold text-sm text-slate-900 truncate">
                      {selectedClient.client_name}
                    </span>
                    {selectedClient.kode_klien && (
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white text-emerald-800 border border-emerald-200">
                        {selectedClient.kode_klien}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 truncate mt-0.5">
                    {selectedClient.pic_name || 'PIC belum diisi'}
                    {selectedClient.pic_phone ? ` · ${selectedClient.pic_phone}` : ''}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Ketik nama klien, kode K-..., atau PIC..."
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 bg-white text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    autoFocus={!selectedClient}
                  />
                </div>
                <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100 bg-slate-50/50">
                  {filteredClients.length === 0 ? (
                    <div className="p-3 text-center space-y-2">
                      <p className="text-xs text-slate-500">Klien tidak ditemukan.</p>
                      {onOpenNewClient && (
                        <button
                          type="button"
                          onClick={onOpenNewClient}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Tambah Klien Baru
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredClients.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedClientId(c.id);
                          setShowClientPicker(false);
                          setClientSearch('');
                        }}
                        className={`w-full text-left px-3 py-2 hover:bg-emerald-50 transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                          c.id === selectedClientId ? 'bg-emerald-50' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate">{c.client_name}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {c.kode_klien ? `${c.kode_klien} · ` : ''}
                            {c.pic_name || 'Tanpa PIC'}
                          </p>
                        </div>
                        {c.id === selectedClientId && <Check className="h-4 w-4 text-emerald-700 shrink-0" />}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 1. Isi Pembicaraan */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Isi Pembicaraan / Hasil Follow Up <span className="text-rose-500">*</span>
            </label>
            <textarea
              rows={3}
              value={isi}
              onChange={(e) => setIsi(e.target.value)}
              placeholder="Contoh: Sudah kirim penawaran revisi via WA, PIC info akan diajukan ke direktur Jumat ini..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-y"
              autoFocus={Boolean(selectedClient)}
            />
          </div>

          {/* 2. Tahap (tombol pilihan cepat + tambah opsi) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700">
                Tahap <span className="text-rose-500">*</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  setAddingCategory(addingCategory === 'tahap' ? null : 'tahap')
                }
                className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-emerald-700 cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                Pilihan baru
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tahapOptions.map((opt) => {
                const active = tahap === opt;
                const activeStyle =
                  opt === 'Deal' || opt === 'Penagihan'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : opt === 'Tidak lanjut'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-slate-900 text-white border-slate-900';
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setTahap(opt)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      active
                        ? activeStyle
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            {addingCategory === 'tahap' && (
              <div className="mt-2 flex gap-1.5">
                <input
                  type="text"
                  value={newOptionValue}
                  onChange={(e) => setNewOptionValue(e.target.value)}
                  placeholder="Nama tahap baru..."
                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-base sm:text-xs"
                />
                <button
                  type="button"
                  disabled={addingOptionLoading || !newOptionValue.trim()}
                  onClick={() => handleAddMasterInline('tahap')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  Simpan
                </button>
              </div>
            )}
          </div>

          {/* 3. FU Berikutnya (tombol cepat: Besok, 3 hari, 1 minggu, pilih tanggal) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700">
                Jadwal FU Berikutnya <span className="text-slate-400 font-normal">(opsional)</span>
              </label>
              {fuBerikutnya && (
                <button
                  type="button"
                  onClick={() => {
                    setFuBerikutnya('');
                    setShowCustomDate(false);
                  }}
                  className="text-[11px] font-bold text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  Hapus jadwal
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickNextDates.map((item) => {
                const active = fuBerikutnya === item.iso;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      setFuBerikutnya(item.iso);
                      setShowCustomDate(false);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-500'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowCustomDate((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  showCustomDate || (fuBerikutnya && !quickNextDates.some((q) => q.iso === fuBerikutnya))
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-500'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                <Calendar className="h-3.5 w-3.5" />
                Pilih tanggal
              </button>
            </div>
            {showCustomDate && (
              <div className="mt-2">
                <input
                  type="date"
                  value={fuBerikutnya}
                  onChange={(e) => setFuBerikutnya(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs text-slate-900"
                />
              </div>
            )}
            <p className="text-[11px] text-slate-500 mt-1.5">
              {fuBerikutnya
                ? `Pengingat FU diset ke ${formatShortIndoDate(fuBerikutnya)}.`
                : 'Jika kosong, sistem otomatis menghitung batas pengingat sesuai pengaturan (default +7 hari untuk tahap aktif).'}
            </p>
          </div>

          {/* Ringkasan otomatis + Toggle Detail lainnya */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowMoreDetails((prev) => !prev)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-800">Detail lainnya</p>
                <p className="text-[11px] text-slate-500 truncate">
                  {formatShortIndoDate(tanggalFu)} · PIC: {picInternal || '-'} · Kanal: {kanal || '-'}
                </p>
              </div>
              {showMoreDetails ? (
                <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
              )}
            </button>

            {showMoreDetails && (
              <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200 space-y-3 bg-white">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Tanggal FU</label>
                    <input
                      type="date"
                      value={tanggalFu}
                      onChange={(e) => setTanggalFu(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-600">PIC Internal</label>
                      <button
                        type="button"
                        onClick={() =>
                          setAddingCategory(addingCategory === 'pic_internal' ? null : 'pic_internal')
                        }
                        className="text-[10.5px] font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        + PIC
                      </button>
                    </div>
                    <select
                      value={picInternal}
                      onChange={(e) => setPicInternal(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
                    >
                      {picOptions.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {addingCategory === 'pic_internal' && (
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={newOptionValue}
                      onChange={(e) => setNewOptionValue(e.target.value)}
                      placeholder="Nama PIC internal baru..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-base sm:text-xs"
                    />
                    <button
                      type="button"
                      disabled={addingOptionLoading || !newOptionValue.trim()}
                      onClick={() => handleAddMasterInline('pic_internal')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Simpan
                    </button>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-slate-600">Kanal Komunikasi</label>
                    <button
                      type="button"
                      onClick={() => setAddingCategory(addingCategory === 'kanal' ? null : 'kanal')}
                      className="text-[10.5px] font-bold text-emerald-700 hover:underline cursor-pointer"
                    >
                      + Kanal
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {kanalOptions.map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setKanal(k)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          kanal === k
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                  {addingCategory === 'kanal' && (
                    <div className="mt-2 flex gap-1.5">
                      <input
                        type="text"
                        value={newOptionValue}
                        onChange={(e) => setNewOptionValue(e.target.value)}
                        placeholder="Nama kanal baru..."
                        className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-base sm:text-xs"
                      />
                      <button
                        type="button"
                        disabled={addingOptionLoading || !newOptionValue.trim()}
                        onClick={() => handleAddMasterInline('kanal')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Simpan
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Catatan Tambahan</label>
                  <input
                    type="text"
                    value={catatan}
                    onChange={(e) => setCatatan(e.target.value)}
                    placeholder="Kendala klien, alasan tunda, preferensi jadwal..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Tracking Cashback
                    </label>
                    <input
                      type="text"
                      value={trackingCashback}
                      onChange={(e) => setTrackingCashback(e.target.value)}
                      placeholder="Opsional..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Link Dokumen / Drive
                    </label>
                    <input
                      type="url"
                      value={linkDokumen}
                      onChange={(e) => setLinkDokumen(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </form>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/80 flex items-center justify-end gap-2 shrink-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={(e) => handleSubmit(e as any)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shadow-xs disabled:opacity-60 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{saving ? 'Menyimpan...' : isEdit ? 'Simpan Perubahan' : 'Simpan Follow Up'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
