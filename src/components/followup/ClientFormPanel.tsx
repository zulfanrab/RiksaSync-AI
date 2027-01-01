/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Save,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Send,
  Plus,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import type {
  FollowUpClient,
  FollowUpMasterOption,
} from '../../types/followup';
import {
  MONTH_NAMES_ID,
  findSimilarClients,
} from '../../lib/followUpEngine';
import {
  addMasterOption,
  createOrUpdateClient,
  loadLocalClientDraft,
  saveLocalClientDraft,
} from '../../lib/followUpService';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';

interface ClientFormPanelProps {
  isOpen: boolean;
  editingClient?: FollowUpClient | null;
  allClients: FollowUpClient[];
  masterOptions: FollowUpMasterOption[];
  activeUser: string;
  onClose: () => void;
  onSaved: (client: FollowUpClient, isEdit: boolean) => void;
  onOpenExistingClient: (client: FollowUpClient) => void;
  onStartFirstFollowUp: (client: FollowUpClient) => void;
  onMasterOptionAdded: (option: FollowUpMasterOption) => void;
}

interface ClientDraftShape {
  clientName: string;
  picName: string;
  picPhone: string;
  grup: string;
  jenisKlien: string;
  pic2: string;
  noHp2: string;
  clientAddress: string;
  bulanTarget: string;
  tglPeriksaManual: string;
  linkPenawaran: string;
  catatan: string;
  namaDataLama: string;
}

export default function ClientFormPanel({
  isOpen,
  editingClient,
  allClients,
  masterOptions,
  activeUser,
  onClose,
  onSaved,
  onOpenExistingClient,
  onStartFirstFollowUp,
  onMasterOptionAdded,
}: ClientFormPanelProps) {
  const isEdit = Boolean(editingClient);

  const jenisOptions = useMemo(
    () =>
      masterOptions
        .filter((o) => o.kategori === 'jenis_klien' && o.aktif)
        .map((o) => o.nilai),
    [masterOptions]
  );

  const [clientName, setClientName] = useState('');
  const [picName, setPicName] = useState('');
  const [picPhone, setPicPhone] = useState('');
  const [grup, setGrup] = useState('');
  const [jenisKlien, setJenisKlien] = useState('');
  const [pic2, setPic2] = useState('');
  const [noHp2, setNoHp2] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [bulanTarget, setBulanTarget] = useState('');
  const [tglPeriksaManual, setTglPeriksaManual] = useState('');
  const [linkPenawaran, setLinkPenawaran] = useState('');
  const [catatan, setCatatan] = useState('');
  const [namaDataLama, setNamaDataLama] = useState('');

  const [showMore, setShowMore] = useState(false);
  const [addingJenis, setAddingJenis] = useState(false);
  const [newJenisVal, setNewJenisVal] = useState('');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [justCreatedClient, setJustCreatedClient] = useState<FollowUpClient | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setJustCreatedClient(null);
    setAddingJenis(false);
    setNewJenisVal('');

    if (editingClient) {
      setClientName(editingClient.client_name || '');
      setPicName(editingClient.pic_name || '');
      setPicPhone(editingClient.pic_phone || '');
      setGrup(editingClient.grup || '');
      setJenisKlien(editingClient.jenis_klien || '');
      setPic2(editingClient.pic_2 || '');
      setNoHp2(editingClient.no_hp_2 || '');
      setClientAddress(editingClient.client_address || '');
      setBulanTarget(editingClient.bulan_target ? String(editingClient.bulan_target) : '');
      setTglPeriksaManual(editingClient.tgl_periksa_manual || '');
      setLinkPenawaran(editingClient.link_penawaran || '');
      setCatatan(editingClient.catatan || '');
      setNamaDataLama(editingClient.nama_data_lama || '');
      setShowMore(true);
      return;
    }

    const draft = loadLocalClientDraft<ClientDraftShape>();
    if (draft?.clientName) {
      setClientName(draft.clientName || '');
      setPicName(draft.picName || '');
      setPicPhone(draft.picPhone || '');
      setGrup(draft.grup || '');
      setJenisKlien(draft.jenisKlien || '');
      setPic2(draft.pic2 || '');
      setNoHp2(draft.noHp2 || '');
      setClientAddress(draft.clientAddress || '');
      setBulanTarget(draft.bulanTarget || '');
      setTglPeriksaManual(draft.tglPeriksaManual || '');
      setLinkPenawaran(draft.linkPenawaran || '');
      setCatatan(draft.catatan || '');
      setNamaDataLama(draft.namaDataLama || '');
      setShowMore(Boolean(draft.grup || draft.clientAddress || draft.bulanTarget || draft.catatan));
    } else {
      setClientName('');
      setPicName('');
      setPicPhone('');
      setGrup('');
      setJenisKlien('');
      setPic2('');
      setNoHp2('');
      setClientAddress('');
      setBulanTarget('');
      setTglPeriksaManual('');
      setLinkPenawaran('');
      setCatatan('');
      setNamaDataLama('');
      setShowMore(false);
    }
  }, [isOpen, editingClient]);

  // Persist draf klien baru otomatis
  useEffect(() => {
    if (!isOpen || isEdit || justCreatedClient) return;
    if (!clientName.trim() && !picName.trim() && !picPhone.trim()) return;
    saveLocalClientDraft({
      clientName,
      picName,
      picPhone,
      grup,
      jenisKlien,
      pic2,
      noHp2,
      clientAddress,
      bulanTarget,
      tglPeriksaManual,
      linkPenawaran,
      catatan,
      namaDataLama,
    });
  }, [
    isOpen,
    isEdit,
    justCreatedClient,
    clientName,
    picName,
    picPhone,
    grup,
    jenisKlien,
    pic2,
    noHp2,
    clientAddress,
    bulanTarget,
    tglPeriksaManual,
    linkPenawaran,
    catatan,
    namaDataLama,
  ]);

  const similarClients = useMemo(
    () => findSimilarClients(clientName, allClients, editingClient?.id),
    [clientName, allClients, editingClient?.id]
  );

  const backdropProps = useBackdropDismiss(onClose, isOpen && !saving);

  if (!isOpen) return null;

  const handleAddJenis = async () => {
    if (!newJenisVal.trim()) return;
    try {
      const added = await addMasterOption('jenis_klien', newJenisVal.trim(), activeUser);
      onMasterOptionAdded(added);
      setJenisKlien(added.nilai);
      setAddingJenis(false);
      setNewJenisVal('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menambah jenis klien.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!clientName.trim()) {
      setErrorMsg('Nama klien wajib diisi.');
      return;
    }

    setSaving(true);
    try {
      const saved = await createOrUpdateClient(
        {
          id: editingClient?.id,
          client_name: clientName.trim(),
          pic_name: picName.trim(),
          pic_phone: picPhone.trim(),
          grup: grup.trim(),
          jenis_klien: jenisKlien.trim(),
          pic_2: pic2.trim(),
          no_hp_2: noHp2.trim(),
          client_address: clientAddress.trim(),
          bulan_target: bulanTarget ? Number(bulanTarget) : null,
          tgl_periksa_manual: tglPeriksaManual || null,
          link_penawaran: linkPenawaran.trim(),
          catatan: catatan.trim(),
          nama_data_lama: namaDataLama.trim(),
        },
        activeUser
      );

      saveLocalClientDraft(null);
      onSaved(saved, isEdit);

      if (isEdit) {
        onClose();
      } else {
        // Setelah simpan klien baru, langsung tawarkan "Catat FU pertama"
        setJustCreatedClient(saved);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan data klien. Isian Anda tetap aman.');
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
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
              {justCreatedClient
                ? 'Klien Berhasil Ditambahkan'
                : isEdit
                  ? 'Edit Data Klien'
                  : 'Tambah Klien Baru'}
            </h3>
            <p className="text-[11px] text-slate-500 truncate">
              {justCreatedClient
                ? 'Langsung catat follow up pertama agar progres langsung terlacak'
                : 'Wajib hanya nama klien — otomatis tersinkron ke Jadwal & Autofill'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {justCreatedClient ? (
          <div className="flex-1 p-5 flex flex-col items-center justify-center text-center space-y-4">
            <div className="h-12 w-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <p className="text-base font-extrabold text-slate-900">{justCreatedClient.client_name}</p>
              {justCreatedClient.kode_klien && (
                <p className="text-xs font-mono font-bold text-emerald-700">
                  Kode: {justCreatedClient.kode_klien}
                </p>
              )}
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                Data klien sudah tersimpan di master database AksaraSync. Ingin langsung mencatat follow up pertama?
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto pt-2">
              <button
                type="button"
                onClick={() => onStartFirstFollowUp(justCreatedClient)}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                Catat FU Pertama
              </button>
              <button
                type="button"
                onClick={() => onOpenExistingClient(justCreatedClient)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
              >
                Lihat Detail
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl text-slate-500 text-xs font-bold hover:bg-slate-100 cursor-pointer"
              >
                Selesai
              </button>
            </div>
          </div>
        ) : (
          <>
            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
              {errorMsg && (
                <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Nama Klien (Wajib) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Nama Perusahaan / Klien <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Contoh: PT Maju Bersama Industri"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  autoFocus
                />

                {/* Deteksi Klien Mirip Anti-Dobel */}
                {similarClients.length > 0 && (
                  <div className="mt-2 p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                    <div className="flex items-center gap-1.5 text-amber-900 text-[11.5px] font-bold">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      <span>Klien mirip sudah ada — cek dulu supaya tidak dobel:</span>
                    </div>
                    <div className="space-y-1">
                      {similarClients.map((sc) => (
                        <div
                          key={sc.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-amber-200/70"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">{sc.client_name}</p>
                            <p className="text-[10.5px] text-slate-500 truncate">
                              {sc.kode_klien ? `${sc.kode_klien} · ` : ''}
                              {sc.pic_name || 'Tanpa PIC'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenExistingClient(sc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] font-bold shrink-0 cursor-pointer"
                          >
                            Buka
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* PIC & No HP (opsional, sering langsung diisi) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nama PIC <span className="text-slate-400 font-normal">(opsional)</span>
                  </label>
                  <input
                    type="text"
                    value={picName}
                    onChange={(e) => setPicName(e.target.value)}
                    placeholder="Contoh: Ibu Rina (HSE)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    No. HP / WhatsApp <span className="text-slate-400 font-normal">(opsional)</span>
                  </label>
                  <input
                    type="text"
                    inputMode="tel"
                    value={picPhone}
                    onChange={(e) => setPicPhone(e.target.value)}
                    placeholder="08xxxxxxxxxx"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                  />
                </div>
              </div>

              {/* Detail lainnya */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowMore((p) => !p)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-slate-100/70 cursor-pointer"
                >
                  <span className="text-xs font-bold text-slate-800">
                    Detail lainnya (Grup, Lokasi, Target Bulan, PIC 2, Catatan)
                  </span>
                  {showMore ? (
                    <ChevronUp className="h-4 w-4 text-slate-500" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-500" />
                  )}
                </button>

                {showMore && (
                  <div className="px-3.5 pb-3.5 pt-2.5 border-t border-slate-200 bg-white space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Grup / Holding</label>
                        <input
                          type="text"
                          value={grup}
                          onChange={(e) => setGrup(e.target.value)}
                          placeholder="Opsional..."
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-600">Jenis Klien</label>
                          <button
                            type="button"
                            onClick={() => setAddingJenis((p) => !p)}
                            className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-emerald-700 hover:underline cursor-pointer"
                          >
                            <Plus className="h-3 w-3" />
                            Pilihan
                          </button>
                        </div>
                        <select
                          value={jenisKlien}
                          onChange={(e) => setJenisKlien(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
                        >
                          <option value="">— Pilih jenis —</option>
                          {jenisOptions.map((j) => (
                            <option key={j} value={j}>
                              {j}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {addingJenis && (
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={newJenisVal}
                          onChange={(e) => setNewJenisVal(e.target.value)}
                          placeholder="Jenis klien baru (mis. Hotel, Pabrik)..."
                          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-base sm:text-xs"
                        />
                        <button
                          type="button"
                          onClick={handleAddJenis}
                          className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                        >
                          Simpan
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">PIC 2</label>
                        <input
                          type="text"
                          value={pic2}
                          onChange={(e) => setPic2(e.target.value)}
                          placeholder="Kontak cadangan..."
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">No. HP 2</label>
                        <input
                          type="text"
                          inputMode="tel"
                          value={noHp2}
                          onChange={(e) => setNoHp2(e.target.value)}
                          placeholder="08xxxxxxxxxx"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Lokasi / Alamat</label>
                      <input
                        type="text"
                        value={clientAddress}
                        onChange={(e) => setClientAddress(e.target.value)}
                        placeholder="Kota / kawasan industri / alamat lengkap..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Bulan Target Riksa
                        </label>
                        <select
                          value={bulanTarget}
                          onChange={(e) => setBulanTarget(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-xs"
                        >
                          <option value="">— Belum ditentukan —</option>
                          {MONTH_NAMES_ID.map((m, idx) => (
                            <option key={m} value={String(idx + 1)}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Tgl Periksa Manual
                        </label>
                        <input
                          type="date"
                          value={tglPeriksaManual}
                          onChange={(e) => setTglPeriksaManual(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Link Penawaran / Folder Klien
                      </label>
                      <input
                        type="url"
                        value={linkPenawaran}
                        onChange={(e) => setLinkPenawaran(e.target.value)}
                        placeholder="https://..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Catatan Khusus Klien
                      </label>
                      <textarea
                        rows={2}
                        value={catatan}
                        onChange={(e) => setCatatan(e.target.value)}
                        placeholder="Catatan penting, preferensi komunikasi, dll."
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Alias / Nama Data Lama
                      </label>
                      <input
                        type="text"
                        value={namaDataLama}
                        onChange={(e) => setNamaDataLama(e.target.value)}
                        placeholder="Pisahkan dengan ; bila ada nama cabang/lama"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-xs"
                      />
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
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Menyimpan...' : isEdit ? 'Simpan Perubahan' : 'Simpan Klien'}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
