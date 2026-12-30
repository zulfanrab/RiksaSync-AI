/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Plus,
  Trash2,
  User,
  Phone,
  MapPin,
  Calendar,
  FileText,
  Save,
  Loader2,
  Inbox,
  Check,
  AlertCircle,
} from 'lucide-react';
import type {
  Schedule,
  Unit,
  WaitingListItem,
  WaitingListReadiness,
  WaitingListUnitItem,
  WaitingListWeekSlot,
} from '../types';
import { HEAVY_EQUIPMENT_DICT } from '../lib/equipmentDict';
import {
  inferEquipmentShortCategory,
  getShortUnitCategory,
} from '../lib/unitQuantity';
import {
  WAITING_LIST_READINESS_OPTIONS,
  WAITING_LIST_WEEK_OPTIONS,
  addMonthsToYm,
  formatYearMonthId,
  generateWaitingListId,
  getCurrentWibMonth,
  inferUnitIdsFromItems,
} from '../lib/waitingListEngine';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';

interface WaitingListFormModalProps {
  isOpen: boolean;
  initialItem?: WaitingListItem | null;
  clients: {
    id: string;
    client_name: string;
    pic_name: string;
    pic_phone: string;
    client_address?: string;
  }[];
  schedules: Schedule[];
  units: Unit[];
  activeUser?: string | null;
  defaultTargetMonth?: string;
  onSave: (item: WaitingListItem) => Promise<void>;
  onClose: () => void;
}

type EditableUnitRow = {
  id: string;
  name: string;
  qty: number;
  unit_id?: string;
  scheduled_schedule_id?: string;
  scheduled_date?: string;
};

export default function WaitingListFormModal({
  isOpen,
  initialItem,
  clients,
  schedules,
  units,
  activeUser,
  defaultTargetMonth,
  onSave,
  onClose,
}: WaitingListFormModalProps) {
  const currentMonth = useMemo(() => getCurrentWibMonth(), []);
  const nextMonth = useMemo(() => addMonthsToYm(currentMonth, 1), [currentMonth]);
  const plus2Month = useMemo(() => addMonthsToYm(currentMonth, 2), [currentMonth]);

  const [clientName, setClientName] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [picName, setPicName] = useState('');
  const [picPhone, setPicPhone] = useState('');
  const [agendaType, setAgendaType] = useState<string>('Riksa Uji');
  const [manualAgenda, setManualAgenda] = useState('');
  const [targetMonth, setTargetMonth] = useState<string>(currentMonth);
  const [targetWeek, setTargetWeek] = useState<WaitingListWeekSlot>('Fleksibel');
  const [preferredDate, setPreferredDate] = useState('');
  const [readiness, setReadiness] = useState<WaitingListReadiness>('PO Masuk / Siap Plot');
  const [priority, setPriority] = useState<'P1' | 'P2' | 'P3'>('P2');
  const [poNumber, setPoNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [unitRows, setUnitRows] = useState<EditableUnitRow[]>([
    { id: generateWaitingListId('u'), name: '', qty: 1 },
  ]);

  const [showClientSuggestions, setShowClientSuggestions] = useState(false);
  const [showAddressSuggestions, setShowAddressSuggestions] = useState(false);
  const [activeUnitIdx, setActiveUnitIdx] = useState<number | null>(null);
  const [showUnitSuggestions, setShowUnitSuggestions] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const backdropProps = useBackdropDismiss(onClose, isOpen && !isSaving);

  const [historyTerms] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('equipment_history') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  // Reset / load form saat modal dibuka
  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    setShowClientSuggestions(false);
    setShowAddressSuggestions(false);
    setShowUnitSuggestions(false);
    setActiveUnitIdx(null);

    if (initialItem) {
      setClientName(initialItem.client_name || '');
      setClientAddress(initialItem.client_address || '');
      setPicName(initialItem.pic_name || '');
      setPicPhone(initialItem.pic_phone || '');
      setAgendaType(initialItem.agenda_type || 'Riksa Uji');
      setManualAgenda(initialItem.manual_agenda || '');
      setTargetMonth(initialItem.target_month || defaultTargetMonth || currentMonth);
      setTargetWeek(initialItem.target_week || 'Fleksibel');
      setPreferredDate(initialItem.preferred_date || '');
      setReadiness(initialItem.readiness || 'PO Masuk / Siap Plot');
      setPriority(initialItem.priority || 'P2');
      setPoNumber(initialItem.po_number || '');
      setNotes(initialItem.notes || '');
      setUnitRows(
        initialItem.unit_items && initialItem.unit_items.length > 0
          ? initialItem.unit_items.map(u => ({
              id: u.id || generateWaitingListId('u'),
              name: u.name || '',
              qty: Math.max(1, Number(u.qty) || 1),
              unit_id: u.unit_id,
              scheduled_schedule_id: u.scheduled_schedule_id,
              scheduled_date: u.scheduled_date,
            }))
          : [{ id: generateWaitingListId('u'), name: '', qty: 1 }]
      );
    } else {
      setClientName('');
      setClientAddress('');
      setPicName('');
      setPicPhone('');
      setAgendaType('Riksa Uji');
      setManualAgenda('');
      setTargetMonth(defaultTargetMonth || currentMonth);
      setTargetWeek('Fleksibel');
      setPreferredDate('');
      setReadiness('PO Masuk / Siap Plot');
      setPriority('P2');
      setPoNumber('');
      setNotes('');
      setUnitRows([{ id: generateWaitingListId('u'), name: '', qty: 1 }]);
    }
  }, [isOpen, initialItem, defaultTargetMonth, currentMonth]);

  // Escape key close
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, onClose]);

  // Autofill klien gabungan (db clients + riwayat schedules terbaru) — identik dengan ScheduleForm
  const mergedClients = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        client_name: string;
        pic_name: string;
        pic_phone: string;
        client_address: string;
        source: 'db' | 'history';
      }
    >();

    (clients || []).forEach(c => {
      const key = (c.client_name || '').trim().toLowerCase();
      if (!key) return;
      map.set(key, {
        id: c.id,
        client_name: c.client_name.trim(),
        pic_name: c.pic_name && c.pic_name !== '-' ? c.pic_name : '',
        pic_phone: c.pic_phone && c.pic_phone !== '-' ? c.pic_phone : '',
        client_address: c.client_address && c.client_address !== '-' ? c.client_address : '',
        source: 'db',
      });
    });

    const sorted = [...(schedules || [])].sort((a, b) =>
      (b.start_date || '').localeCompare(a.start_date || '')
    );
    sorted.forEach(s => {
      const key = (s.client_name || '').trim().toLowerCase();
      if (!key) return;
      const schedAddr = (s.client_address || s.location || '').trim();
      const schedPic = (s.pic_name || '').trim();
      const schedPhone = (s.pic_phone || '').trim();
      const existing = map.get(key);
      if (existing) {
        if (!existing.client_address && schedAddr && schedAddr !== '-')
          existing.client_address = schedAddr;
        if ((!existing.pic_name || existing.pic_name === 'Staff PIC') && schedPic && schedPic !== '-')
          existing.pic_name = schedPic;
        if (!existing.pic_phone && schedPhone && schedPhone !== '-')
          existing.pic_phone = schedPhone;
      } else {
        map.set(key, {
          id: `hist-${s.id}`,
          client_name: s.client_name.trim(),
          pic_name: schedPic !== '-' ? schedPic : '',
          pic_phone: schedPhone !== '-' ? schedPhone : '',
          client_address: schedAddr !== '-' ? schedAddr : '',
          source: 'history',
        });
      }
    });

    return Array.from(map.values());
  }, [clients, schedules]);

  const filteredClients = useMemo(() => {
    const q = clientName.trim().toLowerCase();
    if (!q) return mergedClients.slice(0, 8);
    return mergedClients
      .filter(
        c =>
          c.client_name.toLowerCase().includes(q) ||
          c.pic_name.toLowerCase().includes(q) ||
          c.client_address.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [clientName, mergedClients]);

  const addressSuggestions = useMemo(() => {
    const normClient = clientName.trim().toLowerCase();
    const q = clientAddress.trim().toLowerCase();
    const seen = new Set<string>();
    const matching: { address: string; client?: string }[] = [];
    const others: { address: string; client?: string }[] = [];

    const add = (rawAddr?: string | null, rawClient?: string | null) => {
      const addr = (rawAddr || '').trim();
      if (!addr) return;
      const key = addr.toLowerCase();
      if (seen.has(key)) return;
      if (q && !key.includes(q) && !(rawClient || '').toLowerCase().includes(q)) return;
      seen.add(key);
      const item = { address: addr, client: rawClient?.trim() || undefined };
      if (normClient && (rawClient || '').trim().toLowerCase().includes(normClient)) {
        matching.push(item);
      } else {
        others.push(item);
      }
    };

    schedules.forEach(s => add(s.client_address, s.client_name));
    clients.forEach(c => add(c.client_address, c.client_name));
    return [...matching, ...others].slice(0, 8);
  }, [schedules, clients, clientName, clientAddress]);

  // Autofill alat/unit K3 (HEAVY_EQUIPMENT_DICT + history + units)
  const unitSuggestions = useMemo(() => {
    if (activeUnitIdx === null) return [];
    const val = (unitRows[activeUnitIdx]?.name || '').trim().toLowerCase();
    const combined = Array.from(
      new Set([...HEAVY_EQUIPMENT_DICT, ...historyTerms, ...(units || []).map(u => u.unit_name)])
    );
    if (!val) return combined.slice(0, 10);
    const matches = combined.filter(
      item => item.toLowerCase().includes(val) && item.toLowerCase() !== val
    );
    matches.sort((a, b) => {
      const aStarts = a.toLowerCase().startsWith(val);
      const bStarts = b.toLowerCase().startsWith(val);
      if (aStarts && !bStarts) return -1;
      if (!aStarts && bStarts) return 1;
      return a.localeCompare(b);
    });
    return matches.slice(0, 12);
  }, [activeUnitIdx, unitRows, historyTerms, units]);

  const handleSelectClient = (c: (typeof mergedClients)[number]) => {
    setClientName(c.client_name);
    if (c.pic_name) setPicName(c.pic_name);
    if (c.pic_phone) setPicPhone(c.pic_phone);
    if (c.client_address) setClientAddress(c.client_address);
    setShowClientSuggestions(false);
  };

  const handleAddUnitRow = () => {
    setUnitRows(prev => [...prev, { id: generateWaitingListId('u'), name: '', qty: 1 }]);
  };

  const handleUpdateUnitRow = (idx: number, patch: Partial<EditableUnitRow>) => {
    setUnitRows(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const handleRemoveUnitRow = (idx: number) => {
    setUnitRows(prev => {
      if (prev.length <= 1) return [{ id: generateWaitingListId('u'), name: '', qty: 1 }];
      return prev.filter((_, i) => i !== idx);
    });
  };

  const handlePreferredDateChange = (val: string) => {
    setPreferredDate(val);
    // Sinkronkan target bulan bila tanggal harapan diisi
    if (val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
      setTargetMonth(val.slice(0, 7));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedClient = clientName.trim();
    if (!trimmedClient) {
      setFormError('Nama klien wajib diisi.');
      return;
    }
    if (!targetMonth || !/^\d{4}-\d{2}$/.test(targetMonth)) {
      setFormError('Target bulan wajib dipilih.');
      return;
    }

    const cleanedUnits: WaitingListUnitItem[] = unitRows
      .map(r => {
        const name = r.name.trim();
        if (!name) return null;
        const cat = inferEquipmentShortCategory(name, undefined, units);
        const matchedUnit = cat
          ? units.find(u => getShortUnitCategory(u.unit_name || u.required_skp) === cat.code)
          : undefined;
        return {
          id: r.id || generateWaitingListId('u'),
          name,
          qty: Math.max(1, Math.min(200, Math.round(Number(r.qty) || 1))),
          unit_id: matchedUnit?.id || r.unit_id,
          ...(r.scheduled_schedule_id ? { scheduled_schedule_id: r.scheduled_schedule_id } : {}),
          ...(r.scheduled_date ? { scheduled_date: r.scheduled_date } : {}),
        };
      })
      .filter(Boolean) as WaitingListUnitItem[];

    if (agendaType === 'Riksa Uji' && cleanedUnits.length === 0) {
      setFormError('Tambahkan minimal 1 unit/alat agar tidak ada unit PO yang terlewat.');
      return;
    }

    // Simpan istilah baru ke riwayat autofill lokal
    try {
      const mergedHist = Array.from(
        new Set([...cleanedUnits.map(u => u.name), ...historyTerms])
      ).slice(0, 60);
      localStorage.setItem('equipment_history', JSON.stringify(mergedHist));
    } catch {
      // ignore
    }

    const now = new Date().toISOString();
    const itemToSave: WaitingListItem = {
      id: initialItem?.id || generateWaitingListId('wl'),
      client_name: trimmedClient,
      client_address: clientAddress.trim() || undefined,
      pic_name: picName.trim() || undefined,
      pic_phone: picPhone.trim() || undefined,
      agenda_type: agendaType,
      manual_agenda: agendaType === 'Lainnya' ? manualAgenda.trim() || undefined : undefined,
      target_month: targetMonth,
      target_week: targetWeek,
      preferred_date: preferredDate || undefined,
      readiness,
      priority,
      po_number: poNumber.trim() || undefined,
      notes: notes.trim() || undefined,
      unit_ids: inferUnitIdsFromItems(cleanedUnits, units),
      unit_items: cleanedUnits,
      linked_schedule_ids: initialItem?.linked_schedule_ids || [],
      created_at: initialItem?.created_at || now,
      created_by: initialItem?.created_by || activeUser || undefined,
      updated_at: now,
      updated_by: activeUser || initialItem?.updated_by || undefined,
      deleted: false,
    };

    try {
      setIsSaving(true);
      await onSave(itemToSave);
      onClose();
    } catch (err: any) {
      setFormError(err?.message || 'Gagal menyimpan antrean waiting list.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const totalUnitsCount = unitRows.reduce(
    (sum, r) => (r.name.trim() ? sum + Math.max(1, Math.round(Number(r.qty) || 1)) : sum),
    0
  );

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-start sm:items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
    >
      <form
        onSubmit={handleSubmit}
        onClick={e => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] my-auto flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-100 bg-gradient-to-r from-amber-50/90 to-emerald-50/60 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 bg-amber-100 text-amber-700 rounded-xl border border-amber-200 shrink-0">
              <Inbox className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-slate-800 text-sm sm:text-base leading-tight truncate">
                {initialItem ? 'Edit Antrean Waiting List' : 'Tambah Antrean Waiting List'}
              </h3>
              <p className="text-[11px] text-slate-500 font-medium mt-0.5 truncate">
                Tampung PO / permintaan klien dulu sebelum di-plot ke tanggal kalender
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-white/80 rounded-xl cursor-pointer disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 min-h-0 space-y-4">
          {formError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span className="font-semibold">{formError}</span>
            </div>
          )}

          {/* 1. Klien & Autofill */}
          <div data-tour="wl-form-client" className="space-y-3">
            <div className="relative">
              <label className="text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                <span>Nama Klien / Perusahaan *</span>
                <span className="text-[10px] font-semibold text-emerald-600">
                  Autofill klien lama aktif
                </span>
              </label>
              <input
                type="text"
                value={clientName}
                onChange={e => {
                  setClientName(e.target.value);
                  setShowClientSuggestions(true);
                }}
                onFocus={() => setShowClientSuggestions(true)}
                onBlur={() => setTimeout(() => setShowClientSuggestions(false), 180)}
                placeholder="Ketik nama klien (pilih dari saran untuk autofill PIC & alamat)..."
                className="w-full text-xs sm:text-sm font-semibold bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              {showClientSuggestions && filteredClients.length > 0 && (
                <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {filteredClients.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault();
                        handleSelectClient(c);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-emerald-50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800 truncate">
                          {c.client_name}
                        </span>
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 shrink-0">
                          {c.source === 'db' ? 'Database' : 'Riwayat'}
                        </span>
                      </div>
                      {(c.pic_name || c.client_address) && (
                        <p className="text-[10px] text-slate-500 truncate mt-0.5">
                          {[c.pic_name, c.pic_phone, c.client_address].filter(Boolean).join(' • ')}
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                  <User className="h-3 w-3 text-slate-400" />
                  <span>Nama PIC</span>
                </label>
                <input
                  type="text"
                  value={picName}
                  onChange={e => setPicName(e.target.value)}
                  placeholder="Otomatis terisi bila klien lama"
                  className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                  <Phone className="h-3 w-3 text-slate-400" />
                  <span>No. WA / Kontak PIC</span>
                </label>
                <input
                  type="text"
                  value={picPhone}
                  onChange={e => setPicPhone(e.target.value)}
                  placeholder="08xx / +62..."
                  className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="relative">
              <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                <MapPin className="h-3 w-3 text-slate-400" />
                <span>Alamat / Lokasi (Opsional)</span>
              </label>
              <input
                type="text"
                value={clientAddress}
                onChange={e => {
                  setClientAddress(e.target.value);
                  setShowAddressSuggestions(true);
                }}
                onFocus={() => setShowAddressSuggestions(true)}
                onBlur={() => setTimeout(() => setShowAddressSuggestions(false), 180)}
                placeholder="Lokasi proyek / pabrik klien..."
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              {showAddressSuggestions && addressSuggestions.length > 0 && (
                <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-40 overflow-y-auto divide-y divide-slate-100">
                  {addressSuggestions.map((item, i) => (
                    <button
                      key={i}
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault();
                        setClientAddress(item.address);
                        setShowAddressSuggestions(false);
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-emerald-50 cursor-pointer"
                    >
                      <p className="text-xs text-slate-800 font-medium truncate">{item.address}</p>
                      {item.client && (
                        <p className="text-[9.5px] text-slate-400 truncate">{item.client}</p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 2. Jenis Agenda */}
          <div className="space-y-2">
            <label className="text-[11px] font-bold text-slate-700 block">Jenis Agenda</label>
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { id: 'Riksa Uji', icon: '⚡' },
                { id: 'Survey', icon: '🔍' },
                { id: 'Meeting', icon: '🤝' },
                { id: 'Lainnya', icon: '⚙️' },
              ].map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAgendaType(t.id)}
                  className={`py-2 px-2 rounded-xl border text-[11px] font-bold cursor-pointer transition-all ${
                    agendaType === t.id
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {t.icon} {t.id}
                </button>
              ))}
            </div>
            {agendaType === 'Lainnya' && (
              <input
                type="text"
                value={manualAgenda}
                onChange={e => setManualAgenda(e.target.value)}
                placeholder="Nama kegiatan lainnya..."
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            )}
          </div>

          {/* 3. Daftar Unit / Alat & Qty (Anti-Lupa Unit PO) */}
          <div data-tour="wl-form-units" className="bg-slate-50/90 border border-slate-200 rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="text-[11px] font-extrabold text-slate-700 block">
                  Daftar Unit / Alat PO {agendaType === 'Riksa Uji' ? '*' : '(Opsional)'}
                </span>
                <span className="text-[10px] text-slate-500">
                  Tiap alat dilacak terpisah — tidak bisa terlewat walau dipecah beda tanggal
                </span>
              </div>
              <span className="text-[10px] font-extrabold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-200">
                Total: {totalUnitsCount} Unit
              </span>
            </div>

            <div className="space-y-2">
              {unitRows.map((row, idx) => {
                const cat = row.name.trim()
                  ? inferEquipmentShortCategory(row.name, undefined, units)
                  : null;
                const isAlreadyPlotted = Boolean(row.scheduled_schedule_id);
                return (
                  <div key={row.id} className="relative flex items-center gap-1.5">
                    <div className="flex-1 min-w-0 relative">
                      <input
                        type="text"
                        value={row.name}
                        onChange={e => {
                          handleUpdateUnitRow(idx, { name: e.target.value });
                          setActiveUnitIdx(idx);
                          setShowUnitSuggestions(true);
                        }}
                        onFocus={() => {
                          setActiveUnitIdx(idx);
                          setShowUnitSuggestions(true);
                        }}
                        onBlur={() => setTimeout(() => setShowUnitSuggestions(false), 180)}
                        placeholder={`Alat #${idx + 1} (mis. Forklift 3 Ton, Overhead Crane, Listrik...)`}
                        className="w-full text-xs font-semibold bg-white border border-slate-200 rounded-lg px-2.5 py-2 pr-16 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      {cat && (
                        <span
                          title={cat.fullName}
                          className={`absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] font-extrabold px-1.5 py-0.5 rounded border pointer-events-none ${cat.badgeCls}`}
                        >
                          {cat.code}
                        </span>
                      )}
                      {isAlreadyPlotted && (
                        <span
                          title={`Sudah dijadwalkan (${row.scheduled_date || ''})`}
                          className="sr-only"
                        >
                          Sudah dijadwalkan
                        </span>
                      )}

                      {showUnitSuggestions &&
                        activeUnitIdx === idx &&
                        unitSuggestions.length > 0 && (
                          <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-44 overflow-y-auto divide-y divide-slate-100">
                            {unitSuggestions.map(sug => {
                              const sugCat = inferEquipmentShortCategory(sug, undefined, units);
                              return (
                                <button
                                  key={sug}
                                  type="button"
                                  onMouseDown={e => {
                                    e.preventDefault();
                                    handleUpdateUnitRow(idx, { name: sug });
                                    setShowUnitSuggestions(false);
                                  }}
                                  className="w-full text-left px-3 py-1.5 hover:bg-emerald-50 flex items-center justify-between gap-2 cursor-pointer"
                                >
                                  <span className="text-xs font-medium text-slate-800 truncate">
                                    {sug}
                                  </span>
                                  {sugCat && (
                                    <span
                                      className={`text-[8.5px] font-extrabold px-1.5 py-0.5 rounded border shrink-0 ${sugCat.badgeCls}`}
                                    >
                                      {sugCat.code}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                    </div>

                    {/* Qty */}
                    <div className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateUnitRow(idx, { qty: Math.max(1, (row.qty || 1) - 1) })
                        }
                        className="px-2 py-1.5 text-xs font-black text-slate-500 hover:bg-slate-100 cursor-pointer"
                        title="Kurangi Qty"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={row.qty}
                        onChange={e =>
                          handleUpdateUnitRow(idx, {
                            qty: Math.max(1, Math.min(200, parseInt(e.target.value, 10) || 1)),
                          })
                        }
                        className="w-9 text-center text-xs font-extrabold font-mono text-slate-800 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateUnitRow(idx, { qty: Math.min(200, (row.qty || 1) + 1) })
                        }
                        className="px-2 py-1.5 text-xs font-black text-slate-500 hover:bg-slate-100 cursor-pointer"
                        title="Tambah Qty"
                      >
                        +
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveUnitRow(idx)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer shrink-0"
                      title="Hapus baris unit"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleAddUnitRow}
              className="w-full py-1.5 rounded-lg border border-dashed border-emerald-400 bg-white hover:bg-emerald-50 text-emerald-700 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Tambah Unit / Alat</span>
            </button>
          </div>

          {/* 4. Target Waktu (Minimal cukup Bulan saja!) */}
          <div data-tour="wl-form-target" className="bg-blue-50/50 border border-blue-200/80 rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-blue-600" />
                <span>Target Waktu *</span>
              </span>
              <span className="text-[10px] font-semibold text-blue-700">
                Minimal cukup pilih bulan saja
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-1 flex-wrap">
                  {[
                    { label: 'Bulan Ini', val: currentMonth },
                    { label: 'Bulan Depan', val: nextMonth },
                    { label: '+2 Bulan', val: plus2Month },
                  ].map(opt => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setTargetMonth(opt.val)}
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border cursor-pointer transition-all ${
                        targetMonth === opt.val
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-blue-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <input
                  type="month"
                  value={targetMonth}
                  onChange={e => setTargetMonth(e.target.value)}
                  className="w-full text-xs font-bold bg-white border border-blue-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[10px] text-slate-500 font-medium">
                  Target: <strong>{formatYearMonthId(targetMonth)}</strong>
                </p>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-500 mb-1 block">
                  Tanggal Harapan Klien (Opsional)
                </label>
                <input
                  type="date"
                  value={preferredDate}
                  onChange={e => handlePreferredDateChange(e.target.value)}
                  className="w-full text-xs font-medium bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Otomatis dipakai saat klik Plot ke Jadwal
                </p>
              </div>
            </div>

            <div>
              <label className="text-[10px] font-bold text-slate-500 mb-1 block">
                Perkiraan Minggu (Opsional)
              </label>
              <div className="flex flex-wrap gap-1">
                {WAITING_LIST_WEEK_OPTIONS.map(w => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setTargetWeek(w)}
                    className={`text-[10px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer transition-all ${
                      targetWeek === w
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 5. Kesiapan Admin & Prioritas */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-bold text-slate-700 block">
                Status Kesiapan Admin
              </label>
              <div className="flex flex-wrap gap-1.5">
                {WAITING_LIST_READINESS_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setReadiness(opt.id)}
                    className={`text-[10.5px] font-bold px-2.5 py-1.5 rounded-lg border cursor-pointer transition-all flex items-center gap-1 ${
                      readiness === opt.id
                        ? opt.activeBtnCls
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span>{opt.emoji}</span>
                    <span>{opt.shortLabel}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700 block">Prioritas</label>
              <div className="grid grid-cols-3 gap-1">
                {(['P1', 'P2', 'P3'] as const).map(p => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPriority(p)}
                    className={`py-1.5 rounded-lg text-[11px] font-extrabold border cursor-pointer transition-all ${
                      priority === p
                        ? p === 'P1'
                          ? 'bg-rose-600 text-white border-rose-600'
                          : p === 'P2'
                            ? 'bg-amber-500 text-white border-amber-500'
                            : 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 6. No. PO & Catatan */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                <FileText className="h-3 w-3 text-slate-400" />
                <span>No. PO / Ref (Opsional)</span>
              </label>
              <input
                type="text"
                value={poNumber}
                onChange={e => setPoNumber(e.target.value)}
                placeholder="Mis. PO/2026/123"
                className="w-full text-xs font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[11px] font-bold text-slate-600 mb-1 block">
                Catatan Pengingat (Opsional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Mis. Wajib safety induction H-2, hanya bisa hari Sabtu, dll."
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Jejak Audit saat edit */}
          {initialItem && (initialItem.created_by || initialItem.updated_by) && (
            <div className="text-[10px] text-slate-400 font-medium flex items-center gap-2 pt-1 border-t border-slate-100">
              <Check className="h-3 w-3 text-emerald-500 shrink-0" />
              <span>
                {initialItem.created_by ? `Diinput oleh ${initialItem.created_by}` : ''}
                {initialItem.created_by && initialItem.updated_by ? ' • ' : ''}
                {initialItem.updated_by ? `Terakhir diubah oleh ${initialItem.updated_by}` : ''}
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="text-xs font-bold text-slate-600 hover:text-slate-800 bg-white hover:bg-slate-100 px-4 py-2 rounded-xl border border-slate-200 cursor-pointer disabled:opacity-40"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl border border-emerald-700 shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            <span>{initialItem ? 'Simpan Perubahan' : 'Masukkan ke Waiting List'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
