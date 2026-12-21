/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Sparkles, User, Save, X, AlertTriangle, Check, Phone, 
  MapPin, Copy, Trash2, Plus, Loader, Calendar, Clock 
} from 'lucide-react';
import { Schedule, Manpower, Unit, ManpowerAbsence, SupportTeamDetail } from '../types';
import { toWibDate } from '../lib/dateUtils';
import { isInternalManpower } from '../lib/manpowerFilter';
import {
  formatUnitDescriptionWithQty,
  parseUnitDescriptionWithQty,
  type UnitDescItem
} from '../lib/unitQuantity';

interface ScheduleFormProps {
  initialSchedule?: Schedule | null;
  manpowerList: Manpower[];
  units: Unit[];
  schedules: Schedule[]; // for checking overlap conflicts
  clients: { id: string; client_name: string; pic_name: string; pic_phone: string; client_address?: string }[];
  absences?: ManpowerAbsence[];
  onSave: (scheduleData: Omit<Schedule, 'id'> & { id?: string }) => Promise<string | undefined>;
  onCancel: () => void;
}

const HEAVY_EQUIPMENT_DICT = [
  // --- KATEGORI PAA (PESAWAT ANGKAT DAN ANGKUT) ---
  "Forklift", "Mobile Crane", "Overhead Crane", "Tower Crane", "Truck Mounted Crane",
  "Gantry Crane", "Excavator", "Dump Truck", "Wheel Loader", "Bulldozer", "Hoist Crane",
  "Belt Conveyor", "Reach Stacker", "Passenger Hoist", "Tractor", "Motor Grader", 
  "Skid Steer Loader", "Crawler Crane", "Jib Crane", "Monorail Crane", "Pedestal Crane", 
  "Portal Crane", "Bucket Elevator", "Screw Conveyor", "Pneumatic Conveyor", 
  "Roller Conveyor", "Chain Conveyor", "Hand Pallet", "Pallet Mover", "Reach Truck", 
  "Bobcat", "Backhoe Loader", "Scraper", "Compactor", "Tandem Roller", "Asphalt Finisher",

  // --- KATEGORI PTP (PESAWAT TENAGA DAN PRODUKSI) ---
  "Genset (Generator Set)", "Mesin Bubut", "Mesin Press", "Mesin CNC", "Mesin Milling",
  "Mesin Kompresor", "Mesin Pemecah Batu (Crusher)", "Mesin Tenun", "Mesin Plong", 
  "Mesin Potong (Cutting Machine)", "Mesin Las (Welding Machine)", "Mesin Bor (Drilling Machine)", 
  "Mesin Gerinda", "Mesin Gergaji (Saw Machine)", "Mesin Cetak (Printing Press)", 
  "Mesin Kemas (Packaging Machine)", "Mesin Mixer", "Mesin Penggiling (Grinding)", 
  "Mesin Injeksi Plastik (Injection Molding)", "Mesin Sentrifugal", "Furnace (Tungku Peleburan)", 
  "Turbin Uap", "Turbin Gas", "Kincir Angin", "Pompa Air (Water Pump)",

  // --- KATEGORI PUBT (PESAWAT UAP DAN BEJANA TEKAN) ---
  "Boiler", "Ketel Uap", "Bejana Tekan", "Tangki Timbun", "Air Compressor Tank",
  "Sterilizer", "Autoclave", "Tangki LPG", "Silo", "Pemanas Air (Water Heater)",
  "Heat Exchanger", "Tangki Reaktor", "Tangki Oksigen", "Tangki Nitrogen", 
  "Tangki Amoniak", "Accumulator", "Dearator", "Evaporator", "Separator", 
  "Jacketed Vessel", "Pipanisasi Bertekanan", "Tangki Solar (Fuel Storage Tank)",

  // --- KATEGORI ELEVATOR & ESKALATOR ---
  "Lift Penumpang (Passenger Elevator)", "Lift Barang (Freight Elevator)", 
  "Eskalator", "Travelator (Moving Walk)", "Dumbwaiter", "Lift Rumah Sakit (Bed Elevator)", 
  "Lift Panorama (Panoramic Elevator)", "Lift Servis (Service Elevator)", "Platform Lift",

  // --- KATEGORI INSTALASI LISTRIK & PENYALUR PETIR ---
  "Panel Listrik (MDP/SDP/LVMDP)", "Transformator (Trafo)", "Instalasi Penyalur Petir", 
  "Sistem Grounding (Pembumian)", "Kabel Feeder", "Panel Kapasitor Bank", 
  "Genset Control Panel (AMF/ATS)", "UPS (Uninterruptible Power Supply)", 
  "Instalasi Listrik Gedung", "Gardu Hubung", "Panel Sinkron",

  // --- KATEGORI PROTEKSI KEBAKARAN (HYDRANT & ALARM) ---
  "Fire Alarm System", "Instalasi Hydrant", "Sprinkler System", "APAR (Alat Pemadam Api Ringan)", 
  "Pompa Diesel Hydrant", "Pompa Elektrik Hydrant", "Jockey Pump", "FM200 Suppression System",

  // --- KATEGORI TKPK & LINGKUNGAN KERJA KETINGGIAN ---
  "Angkur (Anchor Point)", "Gondola (Temporary Suspended Platform)", "Scaffolding (Perancah)", 
  "Lifeline System", "Fall Arrester", "Safety Net"
];

// Helper to inspect day of the week, weekend, and Sunday
const getDayDetailInfo = (dateStr: string) => {
  if (!dateStr) return null;
  const parts = dateStr.split('-');
  if (parts.length !== 3) return null;
  const dt = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
  if (isNaN(dt.getTime())) return null;
  const dayIdx = dt.getDay(); // 0 = Sunday, 6 = Saturday
  const dayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return {
    dayName: dayNames[dayIdx],
    isSunday: dayIdx === 0,
    isSaturday: dayIdx === 6,
    formattedShort: `${dayNames[dayIdx]}, ${dt.getDate()} ${monthNames[dt.getMonth()]}`,
    formattedFull: `${dayNames[dayIdx]}, ${dt.getDate()} ${monthNames[dt.getMonth()]} ${dt.getFullYear()}`
  };
};

export default function ScheduleForm({
  initialSchedule,
  manpowerList,
  units,
  schedules,
  clients,
  absences = [],
  onSave,
  onCancel
}: ScheduleFormProps) {
  // Form States
  const [clientName, setClientName] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [picName, setPicName] = useState('');
  const [picPhone, setPicPhone] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const [unitItems, setUnitItems] = useState<UnitDescItem[]>([{ name: '', qty: 1 }]);
  const [leadExpertId, setLeadExpertId] = useState('');
  const [hideLeadExpert, setHideLeadExpert] = useState(false);
  const [selectedSupportIds, setSelectedSupportIds] = useState<string[]>([]);
  const [supportTeamDetails, setSupportTeamDetails] = useState<SupportTeamDetail[]>([]);
  const [priority, setPriority] = useState<'P1' | 'P2' | 'P3'>('P2');
  const [status, setStatus] = useState<Schedule['status']>('Scheduled');

  // New Upgrade Features States
  const [agendaType, setAgendaType] = useState<string>('Riksa Uji');
  const [manualAgenda, setManualAgenda] = useState('');
  const [isUntilFinished, setIsUntilFinished] = useState<boolean>(false);
  const [isTodayChecked, setIsTodayChecked] = useState<boolean>(false);
  const [location, setLocation] = useState('');
  const [vendorInput, setVendorInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const savingLockRef = useRef(false);

  // Autocomplete & UI Helper States
  const [showClientSuggestions, setShowClientSuggestions] = useState(false);
  const [showAddressSuggestions, setShowAddressSuggestions] = useState(false);
  const [showAgendaSuggestions, setShowAgendaSuggestions] = useState(false);
  const [activeDescIndex, setActiveDescIndex] = useState<number | null>(null);
  const [showDescSuggestions, setShowDescSuggestions] = useState(false);

  // Autofill Alamat: prioritaskan alamat yang cocok dengan clientName saat ini, lalu riwayat lainnya
  const addressSuggestions = useMemo(() => {
    const normalizedClient = clientName.trim().toLowerCase();
    const query = clientAddress.trim().toLowerCase();
    const seen = new Set<string>();
    const matchingClient: { address: string; client?: string }[] = [];
    const others: { address: string; client?: string }[] = [];

    const addEntry = (rawAddr?: string | null, rawClient?: string | null) => {
      const addr = (rawAddr || '').trim();
      if (!addr) return;
      const key = addr.toLowerCase();
      if (seen.has(key)) return;
      if (query && !key.includes(query) && !(rawClient || '').toLowerCase().includes(query)) return;
      seen.add(key);

      const item = { address: addr, client: rawClient?.trim() || undefined };
      if (normalizedClient && (rawClient || '').trim().toLowerCase().includes(normalizedClient)) {
        matchingClient.push(item);
      } else {
        others.push(item);
      }
    };

    schedules.forEach(s => addEntry(s.client_address, s.client_name));
    clients.forEach(c => addEntry(c.client_address, c.client_name));

    return [...matchingClient, ...others].slice(0, 8);
  }, [schedules, clients, clientName, clientAddress]);

  // Rekomendasi Nama Kegiatan: gabungkan riwayat manual_agenda dari schedules + preset umum
  const manualAgendaSuggestions = useMemo(() => {
    const presets = [
      'Pengurusan Dokumen Disnaker',
      'Serah Terima Sertifikat / Suket',
      'Kalibrasi Alat',
      'Kunjungan Klien',
      'Audit Internal',
      'Koordinasi Teknis'
    ];
    const query = manualAgenda.trim().toLowerCase();
    const seen = new Set<string>();
    const historyItems: { label: string; isHistory: boolean }[] = [];
    const presetItems: { label: string; isHistory: boolean }[] = [];

    schedules.forEach(s => {
      const val = (s.manual_agenda || '').trim();
      if (!val) return;
      const key = val.toLowerCase();
      if (seen.has(key)) return;
      if (query && !key.includes(query)) return;
      seen.add(key);
      historyItems.push({ label: val, isHistory: true });
    });

    presets.forEach(p => {
      const key = p.toLowerCase();
      if (seen.has(key)) return;
      if (query && !key.includes(query)) return;
      seen.add(key);
      presetItems.push({ label: p, isHistory: false });
    });

    return [...historyItems, ...presetItems].slice(0, 8);
  }, [schedules, manualAgenda]);
  const [historyTerms, setHistoryTerms] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('equipment_history') || '[]');
    } catch {
      return [];
    }
  });

  // Sync end date with start date if isUntilFinished is true
  useEffect(() => {
    if (isUntilFinished && startDate) {
      setEndDate(startDate);
    }
  }, [startDate, isUntilFinished]);

  // AI Recommendation Feedback State
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiRecommendation, setAiRecommendation] = useState<{
    recommendedLeadExpertId: string;
    recommendedSupportIds: string[];
    rescheduleAdvice: string;
    reasoning: string;
  } | null>(null);

  // Helper to get today's YYYY-MM-DD strictly in Asia/Jakarta (WIB)
  const getTodayWibStr = () => toWibDate(new Date());
  const getTomorrowWibStr = () => {
    const todayWib = getTodayWibStr();
    const parts = todayWib.split('-').map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2] + 1);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  // Load initial values if editing
  useEffect(() => {
    const todayStr = getTodayWibStr();
    if (initialSchedule) {
      setClientName(initialSchedule.client_name || '');
      setClientAddress(initialSchedule.client_address || initialSchedule.location || '');
      setPicName(initialSchedule.pic_name || '');
      setPicPhone(initialSchedule.pic_phone || '');
      setStartDate(initialSchedule.start_date || todayStr);
      setEndDate(initialSchedule.end_date || todayStr);
      setStartTime(initialSchedule.start_time || '');
      setEndTime(initialSchedule.end_time || '');
      setSelectedUnitIds(initialSchedule.unit_ids || []);
      setUnitItems(
        initialSchedule.unit_descriptions && initialSchedule.unit_descriptions.length > 0
          ? initialSchedule.unit_descriptions.map(parseUnitDescriptionWithQty)
          : [{ name: '', qty: 1 }]
      );
      setLeadExpertId(initialSchedule.lead_expert_id || '');
      setHideLeadExpert(Boolean(initialSchedule.hide_lead_expert || ((initialSchedule.agenda_type || 'Riksa Uji') === 'Riksa Uji' && !initialSchedule.lead_expert_id)));
      setSelectedSupportIds(initialSchedule.support_ids || []);
      setPriority(initialSchedule.priority || 'P2');
      setStatus(initialSchedule.status || 'Scheduled');
      
      // Load new fields
      setAgendaType(initialSchedule.agenda_type || 'Riksa Uji');
      setManualAgenda(initialSchedule.manual_agenda || '');
      setIsUntilFinished(initialSchedule.is_until_finished || false);
      setLocation(initialSchedule.location || '');
      setVendorInput('');
      
      setIsTodayChecked(initialSchedule.start_date === todayStr && initialSchedule.end_date === todayStr);
    } else {
      // Clear form & Set Dynamic defaults based on company operating hours (WIB)
      setClientName('');
      setClientAddress('');
      setPicName('');
      setPicPhone('');
      const isSat = getDayDetailInfo(todayStr)?.isSaturday || false;
      setStartDate(todayStr);
      setEndDate(todayStr);
      setStartTime('09:00');
      setEndTime(isSat ? '14:00' : '17:00'); // Senin-Jumat: 09:00-17:00, Sabtu: 09:00-14:00
      setSelectedUnitIds([]);
      setUnitItems([{ name: '', qty: 1 }]);
      setLeadExpertId('');
      setHideLeadExpert(false);
      setSelectedSupportIds([]);
      setSupportTeamDetails([]);
      setPriority('P2');
      setStatus('Scheduled');
      setAiRecommendation(null);
      
      // Reset new fields
      setAgendaType('Riksa Uji');
      setManualAgenda('');
      setIsUntilFinished(false);
      setIsTodayChecked(false);
      setLocation('');
      setVendorInput('');
    }
  }, [initialSchedule]);

  // Quick Date Handlers with automatic company operating hours adjustment (WIB)
  const handleSetToday = () => {
    const todayStr = getTodayWibStr();
    const isSat = getDayDetailInfo(todayStr)?.isSaturday || false;
    setStartDate(todayStr);
    setEndDate(todayStr);
    setIsTodayChecked(true);
    if (!isUntilFinished && (!endTime || endTime === '17:00' || endTime === '14:00')) {
      setEndTime(isSat ? '14:00' : '17:00');
    }
  };

  const handleSetTomorrow = () => {
    const tomorrowStr = getTomorrowWibStr();
    const isSat = getDayDetailInfo(tomorrowStr)?.isSaturday || false;
    setStartDate(tomorrowStr);
    setEndDate(tomorrowStr);
    setIsTodayChecked(false);
    if (!isUntilFinished && (!endTime || endTime === '17:00' || endTime === '14:00')) {
      setEndTime(isSat ? '14:00' : '17:00');
    }
  };

  const handleStartDateChange = (val: string) => {
    setStartDate(val);
    setIsTodayChecked(false);
    if (!endDate || endDate < val) {
      setEndDate(val);
    }
    // Auto-adjust operating hours to Saturday (14:00) vs Weekday (17:00) if not custom
    if (!isUntilFinished && val) {
      const parts = val.split('-');
      if (parts.length === 3) {
        const dt = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        if (!isNaN(dt.getTime())) {
          const isSat = dt.getDay() === 6;
          if (!endTime || endTime === '17:00' || endTime === '14:00') {
            setEndTime(isSat ? '14:00' : '17:00');
          }
        }
      }
    }
  };

  const handleEndDateChange = (val: string) => {
    setEndDate(val);
    setIsTodayChecked(false);
  };

  // Quick Time Preset Handler
  const handleQuickTime = (start: string, end: string, untilFinished: boolean) => {
    setStartTime(start);
    setIsUntilFinished(untilFinished);
    if (untilFinished) {
      setEndTime('');
    } else {
      setEndTime(end);
    }
  };

  // Sync Support Team Details whenever selectedSupportIds or manpowerList changes
  useEffect(() => {
    const details: SupportTeamDetail[] = selectedSupportIds.map(sid => {
      if (sid.startsWith('vendor:')) {
        const vendorName = sid.replace('vendor:', '');
        return {
          id: sid,
          name: vendorName,
          nama_panggilan: vendorName,
          nama_lengkap: vendorName,
          nik: '-',
          jabatan_resmi: 'Vendor / Tim Eksternal',
          role: 'Vendor Eksternal',
          kategori_tim: 'Eksternal',
          status_aktif: true
        };
      }
      const person = manpowerList.find(m => m.id === sid);
      return {
        id: sid,
        name: person?.name || sid,
        nama_panggilan: person?.nama_panggilan || person?.name || sid,
        nama_lengkap: person?.nama_lengkap || person?.name || sid,
        nik: person?.nik || '',
        jabatan_resmi: person?.jabatan_resmi || person?.role || 'Support Staff',
        role: person?.role || 'Support Staff',
        kategori_tim: person?.kategori_tim || 'Internal',
        status_aktif: person?.status_aktif !== false
      };
    });
    setSupportTeamDetails(details);
  }, [selectedSupportIds, manpowerList]);

  // Unified Client Autocomplete List (Merges DB clients + historical schedules so client_address, PIC, and Phone always autofill!)
  const mergedClients = useMemo(() => {
    const map = new Map<string, { id: string; client_name: string; pic_name: string; pic_phone: string; client_address: string; source: 'db' | 'history' }>();

    // 1. Seed from clients table
    (clients || []).forEach(c => {
      const key = (c.client_name || '').trim().toLowerCase();
      if (!key) return;
      map.set(key, {
        id: c.id,
        client_name: c.client_name.trim(),
        pic_name: c.pic_name && c.pic_name !== '-' ? c.pic_name : '',
        pic_phone: c.pic_phone && c.pic_phone !== '-' ? c.pic_phone : '',
        client_address: c.client_address && c.client_address !== '-' ? c.client_address : '',
        source: 'db'
      });
    });

    // 2. Enrich / add from schedules sorted newest-first so latest PIC & mandatory client_address autofill automatically
    const sortedSchedules = [...(schedules || [])].sort((a, b) =>
      (b.start_date || '').localeCompare(a.start_date || '')
    );
    sortedSchedules.forEach(s => {
      const key = (s.client_name || '').trim().toLowerCase();
      if (!key) return;
      const schedAddr = (s.client_address || s.location || '').trim();
      const schedPic = (s.pic_name || '').trim();
      const schedPhone = (s.pic_phone || '').trim();

      const existing = map.get(key);
      if (existing) {
        if (!existing.client_address && schedAddr && schedAddr !== '-') existing.client_address = schedAddr;
        if ((!existing.pic_name || existing.pic_name === 'Staff PIC') && schedPic && schedPic !== '-') existing.pic_name = schedPic;
        if (!existing.pic_phone && schedPhone && schedPhone !== '-') existing.pic_phone = schedPhone;
      } else {
        map.set(key, {
          id: `hist-${s.id}`,
          client_name: s.client_name.trim(),
          pic_name: schedPic !== '-' ? schedPic : '',
          pic_phone: schedPhone !== '-' ? schedPhone : '',
          client_address: schedAddr !== '-' ? schedAddr : '',
          source: 'history'
        });
      }
    });

    return Array.from(map.values());
  }, [clients, schedules]);

  const filteredClients = useMemo(() => {
    const q = clientName.toLowerCase().trim();
    if (!q) {
      // Show top 8 recent/saved clients on focus so user can 1-tap autofill
      return mergedClients.slice(0, 8);
    }
    return mergedClients
      .filter(c =>
        c.client_name.toLowerCase().includes(q) ||
        c.pic_name.toLowerCase().includes(q) ||
        c.client_address.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [clientName, mergedClients]);

  // K3 Technical Tool Autocomplete Suggestions (Matches multi-word tail or last word cleanly)
  const descSuggestions = useMemo(() => {
    if (activeDescIndex === null) return [];
    const val = unitItems[activeDescIndex]?.name || '';
    if (!val.trim()) return [];

    // Extract active search fragment after last comma/semicolon/colon or trailing words
    const segments = val.split(/[,;:]/);
    const activeSegment = (segments[segments.length - 1] || '').trimStart();
    if (!activeSegment.trim()) return [];

    const words = activeSegment.trim().split(/\s+/);
    const fullTail = activeSegment.trim().toLowerCase();
    const lastWord = (words[words.length - 1] || '').toLowerCase();

    const unitsList = (units || []).map(u => u.unit_name);
    const combinedList = Array.from(new Set([...HEAVY_EQUIPMENT_DICT, ...historyTerms, ...unitsList]));

    // Prefer full trailing phrase match (e.g. "Mobile Cra" -> "Mobile Crane"), fall back to last word
    let searchStr = fullTail;
    let matches = combinedList.filter(item => item.toLowerCase().includes(searchStr) && item.toLowerCase() !== searchStr);
    if (matches.length === 0 && lastWord && lastWord !== fullTail) {
      searchStr = lastWord;
      matches = combinedList.filter(item => item.toLowerCase().includes(searchStr) && item.toLowerCase() !== searchStr);
    }

    matches.sort((a, b) => {
      const aLower = a.toLowerCase();
      const bLower = b.toLowerCase();
      const aStarts = aLower.startsWith(searchStr);
      const bStarts = bLower.startsWith(searchStr);
      if (aStarts && !bStarts) return -1;
      if (!aStarts && bStarts) return 1;
      return a.localeCompare(b);
    });

    return matches.slice(0, 15);
  }, [activeDescIndex, unitItems, historyTerms, units]);

  // Apply K3 autocomplete recommendation cleanly without duplicating previous words (e.g. "Mobile Cra" -> "Mobile Crane")
  const selectDescSuggestion = (suggestion: string) => {
    if (activeDescIndex === null) return;
    setUnitItems(prev => {
      const updated = [...prev];
      const currentItem = updated[activeDescIndex] || { name: '', qty: 1 };
      const currentVal = currentItem.name;
      const words = currentVal.trimEnd().split(/\s+/);
      const suggestionLower = suggestion.toLowerCase();

      // Find the longest suffix of typed words that is a prefix/substring of the suggestion
      let overlapCount = 1;
      for (let len = Math.min(words.length, 4); len >= 1; len--) {
        const tail = words.slice(words.length - len).join(' ').toLowerCase();
        if (suggestionLower.startsWith(tail) || suggestionLower.includes(tail)) {
          overlapCount = len;
          break;
        }
      }
      const prefixWords = words.slice(0, words.length - overlapCount);
      updated[activeDescIndex] = { ...currentItem, name: [...prefixWords, suggestion].join(' ') };
      return updated;
    });
    setShowDescSuggestions(false);
  };

  // Capture Enter / Tab keys for autocomplete select
  const handleDescKeyDown = (e: React.KeyboardEvent, index: number) => {
    if ((e.key === 'Enter' || e.key === 'Tab') && descSuggestions.length > 0 && showDescSuggestions) {
      e.preventDefault();
      selectDescSuggestion(descSuggestions[0]);
    }
  };

  // Helper: append Quick-Add template chip labels
  const handleAppendChip = (chipLabel: string) => {
    const targetIdx = activeDescIndex !== null ? activeDescIndex : 0;
    setUnitItems(prev => {
      const updated = [...prev];
      const currentItem = updated[targetIdx] || { name: '', qty: 1 };
      const currentVal = currentItem.name;
      updated[targetIdx] = {
        ...currentItem,
        name: currentVal + (currentVal ? ' ' : '') + chipLabel + ': '
      };
      return updated;
    });
  };

  // Handle unit checkbox toggle
  const handleUnitToggle = (unitId: string) => {
    setSelectedUnitIds(prev => {
      const exists = prev.includes(unitId);
      if (exists) {
        return prev.filter(id => id !== unitId);
      } else {
        return [...prev, unitId];
      }
    });
  };

  // Check if manpower is absent within the selected date range (safe local YYYY-MM-DD iteration)
  const getAbsenceInDateRange = (manId: string): { date: string; type: string; reason?: string }[] => {
    if (!absences || absences.length === 0 || !startDate || !endDate) return [];
    try {
      const sp = startDate.split('-').map(Number);
      const ep = endDate.split('-').map(Number);
      if (sp.length !== 3 || ep.length !== 3) return [];
      const start = new Date(sp[0], sp[1] - 1, sp[2]);
      const end = new Date(ep[0], ep[1] - 1, ep[2]);
      const dateList: string[] = [];
      for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        dateList.push(`${y}-${m}-${day}`);
      }
      return absences
        .filter(a => a.manpower_id === manId && dateList.includes(a.date))
        .map(a => ({ date: a.date, type: a.absence_type, reason: a.reason }));
    } catch (e) {
      return [];
    }
  };

  // Find required SKPs based on selected units (ignoring units with empty required_skp like Proteksi Kebakaran)
  const requiredSKPs = useMemo(() => {
    const skps = new Set<string>();
    selectedUnitIds.forEach(uid => {
      const unit = units.find(u => u.id === uid);
      if (unit && unit.required_skp && unit.required_skp.trim()) {
        skps.add(unit.required_skp.trim());
      }
    });
    return Array.from(skps);
  }, [selectedUnitIds, units]);

  // SMART DROP-DOWN FILTER: Filter Lead Experts based on required SKP licenses
  const filteredLeadExperts = useMemo(() => {
    if (requiredSKPs.length === 0) {
      // If no unit is selected, show all experts who have at least one SKP license
      return manpowerList.filter(m => m.skp.length > 0 && m.status_aktif !== false);
    }
    // Filter to only experts whose licenses overlap with ANY of the required SKPs for selected units
    return manpowerList.filter(m => {
      return m.status_aktif !== false && m.skp.some(license => requiredSKPs.includes(license));
    });
  }, [requiredSKPs, manpowerList]);

  // Reset Lead Expert if they no longer match the filtered list (unless it's empty)
  useEffect(() => {
    if (leadExpertId && filteredLeadExperts.length > 0 && agendaType === 'Riksa Uji') {
      const isStillEligible = filteredLeadExperts.some(e => e.id === leadExpertId);
      if (!isStillEligible) {
        setLeadExpertId('');
      setHideLeadExpert(false);
      }
    }
  }, [filteredLeadExperts, leadExpertId, agendaType]);

  // Helper: check overlap between two date ranges
  const checkDateOverlap = (s1: string, e1: string, s2: string, e2: string) => {
    return s1 <= e2 && e1 >= s2;
  };

  // Conflict lists: check who is booked on the current dates
  const bookingsForCurrentDates = useMemo(() => {
    if (!startDate || !endDate) return [];
    
    // Filter active schedules (excluding this schedule itself if we are editing)
    const activeSchedules = schedules.filter(s => {
      if (s.status === 'Cancelled') return false;
      if (initialSchedule && s.id === initialSchedule.id) return false;
      return checkDateOverlap(s.start_date, s.end_date, startDate, endDate);
    });

    const bookings: { manId: string; clientName: string; priority: string; isLead: boolean }[] = [];
    activeSchedules.forEach(s => {
      if (s.lead_expert_id) {
        bookings.push({
          manId: s.lead_expert_id,
          clientName: s.client_name,
          priority: s.priority,
          isLead: true
        });
      }
      (s.support_ids || []).forEach(sid => {
        bookings.push({
          manId: sid,
          clientName: s.client_name,
          priority: s.priority,
          isLead: false
        });
      });
    });

    return bookings;
  }, [startDate, endDate, schedules, initialSchedule]);

  // Conflict maps
  const leadExpertConflict = useMemo(() => {
    if (!leadExpertId || agendaType !== 'Riksa Uji') return null;
    return bookingsForCurrentDates.find(b => b.manId === leadExpertId) || null;
  }, [leadExpertId, bookingsForCurrentDates, agendaType]);

  const supportConflictsMap = useMemo(() => {
    const map = new Map<string, typeof bookingsForCurrentDates[0]>();
    selectedSupportIds.forEach(sid => {
      const booking = bookingsForCurrentDates.find(b => b.manId === sid);
      if (booking) map.set(sid, booking);
    });
    return map;
  }, [selectedSupportIds, bookingsForCurrentDates]);

  // =========================================================================
  // SUPPORT TEAM FILTER:
  // HANYA menampilkan personel dengan kategori_tim === 'Internal' DAN status_aktif !== false
  // Dan jika Riksa Uji, exclude leadExpertId
  // =========================================================================
  const availableSupportList = useMemo(() => {
    return manpowerList.filter(m => {
      const isInternal = isInternalManpower(m, { requireActive: false });
      const isActive = m.status_aktif !== false;
      const notLeadExpert = agendaType !== 'Riksa Uji' || m.id !== leadExpertId;
      return isInternal && isActive && notLeadExpert;
    });
  }, [manpowerList, agendaType, leadExpertId]);

  const areAllSupportSelected = useMemo(() => {
    if (availableSupportList.length === 0) return false;
    return availableSupportList.every(m => selectedSupportIds.includes(m.id));
  }, [availableSupportList, selectedSupportIds]);

  const handleToggleSelectAllSupport = () => {
    if (areAllSupportSelected) {
      const displayedIds = availableSupportList.map(m => m.id);
      setSelectedSupportIds(prev => prev.filter(id => !displayedIds.includes(id)));
    } else {
      setSelectedSupportIds(prev => {
        const currentSet = new Set(prev);
        availableSupportList.forEach(m => currentSet.add(m.id));
        return Array.from(currentSet);
      });
    }
  };

  // AI Sudden Plotter action
  const handleAiAutoPlot = async () => {
    if (!startDate || !endDate || selectedUnitIds.length === 0) {
      setAiError('Mohon isi Tanggal dan pilih minimal 1 Unit sebelum menggunakan AI Auto-Plot.');
      return;
    }

    setAiLoading(true);
    setAiError(null);
    setAiRecommendation(null);

    try {
      const response = await fetch('/api/ai-plotter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: clientName || 'Sudden Inspection',
          pic_name: picName || 'Operator',
          start_date: startDate,
          end_date: endDate,
          unit_ids: selectedUnitIds,
          priority
        })
      });

      if (!response.ok) {
        throw new Error('Gagal memproses rekomendasi AI.');
      }

      const recommendation = await response.json();
      setAiRecommendation(recommendation);

      // Automatically apply the recommendation to the form states!
      if (!hideLeadExpert && recommendation.recommendedLeadExpertId) {
        setLeadExpertId(recommendation.recommendedLeadExpertId);
      }
      if (recommendation.recommendedSupportIds && recommendation.recommendedSupportIds.length > 0) {
        setSelectedSupportIds(recommendation.recommendedSupportIds);
      }
    } catch (err: any) {
      setAiError(err.message || 'Gagal berkomunikasi dengan AI.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleAddDescriptionRow = () => {
    setUnitItems(prev => [...prev, { name: '', qty: 1 }]);
  };

  const handleDuplicateDescriptionRow = (index: number) => {
    setUnitItems(prev => {
      const updated = [...prev];
      const valToDuplicate = updated[index] ? { ...updated[index] } : { name: '', qty: 1 };
      updated.splice(index + 1, 0, valToDuplicate);
      return updated;
    });
  };

  const handleDescriptionChange = (index: number, value: string) => {
    setUnitItems(prev => {
      const updated = [...prev];
      const current = updated[index] || { name: '', qty: 1 };
      updated[index] = { ...current, name: value };
      return updated;
    });
  };

  const handleQtyChange = (index: number, qty: number) => {
    setUnitItems(prev => {
      const updated = [...prev];
      const current = updated[index] || { name: '', qty: 1 };
      updated[index] = { ...current, qty: Math.max(1, Math.min(200, Math.round(qty) || 1)) };
      return updated;
    });
  };

  const handleRemoveDescriptionRow = (index: number) => {
    setUnitItems(prev => {
      if (prev.length <= 1) {
        return [{ name: '', qty: 1 }];
      }
      return prev.filter((_, idx) => idx !== index);
    });
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingLockRef.current || isSaving) return;
    if (!clientName.trim()) return alert('Mohon isi Nama Klien / Perusahaan');
    if (!clientAddress.trim()) return alert('Mohon isi Alamat Lokasi Proyek/Klien (wajib untuk Surat Tugas)');
    if (!picPhone.trim()) return alert('Mohon isi Kontak PIC');
    if (!agendaType) return alert('Mohon tentukan Jenis Agenda');
    if (!startDate || !endDate) return alert('Mohon tentukan tanggal kegiatan');
    if (startDate > endDate) return alert('Tanggal Selesai tidak boleh mendahului Tanggal Mulai');

    // Auto-include any vendor typed in vendorInput even if user forgot to press Enter
    const pendingVendor = vendorInput.trim();
    const finalSupportIds = pendingVendor && !selectedSupportIds.includes(`vendor:${pendingVendor}`)
      ? [...selectedSupportIds, `vendor:${pendingVendor}`]
      : selectedSupportIds;

    // Strict validation guidelines: only technical fields are conditional based on type Riksa Uji
    if (agendaType === 'Riksa Uji') {
      if (selectedUnitIds.length === 0) return alert('Mohon pilih minimal satu unit untuk Riksa Uji');
      if (!hideLeadExpert && !leadExpertId) {
        return alert('Mohon tentukan Lead Expert (atau centang Tanpa Lead Expert jika di lapangan tidak ada pemegang SKP)');
      }
      if (hideLeadExpert && finalSupportIds.length === 0) {
        return alert('Mohon pilih minimal satu Tim Support / Vendor jika opsi Tanpa Lead Expert dicentang');
      }
    }

    if (agendaType === 'Lainnya' && !manualAgenda.trim()) {
      return alert('Mohon isi nama kegiatan manual untuk jenis agenda Lainnya');
    }

    // Save to local storage history on submit
    const newItems = unitItems.map(u => u.name.trim()).filter(Boolean);
    if (newItems.length > 0) {
      try {
        const currentHist = JSON.parse(localStorage.getItem('equipment_history') || '[]');
        const updatedHist = Array.from(new Set([...newItems, ...currentHist])).slice(0, 100);
        localStorage.setItem('equipment_history', JSON.stringify(updatedHist));
        setHistoryTerms(updatedHist);
      } catch (err) {
        console.error(err);
      }
    }

    // Construct full support team details for saving/exporting to PDF
    const resolvedSupportDetails: SupportTeamDetail[] = finalSupportIds.map(sid => {
      if (sid.startsWith('vendor:')) {
        const vendorName = sid.replace('vendor:', '');
        return {
          id: sid,
          name: vendorName,
          nama_panggilan: vendorName,
          nama_lengkap: vendorName,
          nik: '-',
          jabatan_resmi: 'Vendor / Tim Eksternal',
          role: 'Vendor Eksternal',
          kategori_tim: 'Eksternal',
          status_aktif: true
        };
      }
      const person = manpowerList.find(m => m.id === sid);
      return {
        id: sid,
        name: person?.name || sid,
        nama_panggilan: person?.nama_panggilan || person?.name || sid,
        nama_lengkap: person?.nama_lengkap || person?.name || sid,
        nik: person?.nik || '',
        jabatan_resmi: person?.jabatan_resmi || person?.role || 'Support Staff',
        role: person?.role || 'Support Staff',
        kategori_tim: person?.kategori_tim || 'Internal',
        status_aktif: person?.status_aktif !== false
      };
    });

    const serializedDescriptions = unitItems
      .map(u => formatUnitDescriptionWithQty(u.name, u.qty))
      .filter(Boolean);

    savingLockRef.current = true;
    setIsSaving(true);
    try {
      await onSave({
        client_name: clientName.trim(),
        client_address: clientAddress.trim(),
        pic_name: picName.trim() || 'Staff PIC',
        pic_phone: picPhone.trim(),
        start_date: startDate,
        end_date: endDate,
        start_time: startTime || undefined,
        end_time: isUntilFinished ? undefined : (endTime || undefined),
        unit_ids: agendaType === 'Riksa Uji' ? selectedUnitIds : [],
        unit_descriptions: agendaType === 'Riksa Uji' ? serializedDescriptions : [],
        lead_expert_id: agendaType === 'Riksa Uji' && !hideLeadExpert ? (leadExpertId || null) : null,
        hide_lead_expert: agendaType === 'Riksa Uji' ? hideLeadExpert : false,
        support_ids: finalSupportIds,
        support_team_details: resolvedSupportDetails,
        priority,
        status,
        agenda_type: agendaType,
        manual_agenda: agendaType === 'Lainnya' ? manualAgenda.trim() : undefined,
        is_until_finished: isUntilFinished,
        location: location || clientAddress.trim() || undefined,
        ...(initialSchedule && !initialSchedule.id && initialSchedule.inspection_report
          ? { inspection_report: initialSchedule.inspection_report }
          : {})
      });
    } catch (err: any) {
      console.error(err);
      alert(`Gagal menyimpan plotting: ${err.message || err}`);
    } finally {
      savingLockRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <form
      id="schedule_plotting_form"
      autoComplete="off"
      onSubmit={handleSaveForm}
      className="bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col max-h-[92vh] md:max-h-[85vh] text-slate-800 overflow-hidden w-full transition-all"
    >
      {/* STICKY HEADER */}
      <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 shrink-0 bg-white z-10">
        <div>
          <h3 className="font-bold text-slate-800 text-sm md:text-base tracking-tight uppercase">
            {initialSchedule?.id
              ? 'Ubah Plotting Jadwal'
              : initialSchedule?.inspection_report?.parent_schedule_id
                ? 'Buat Jadwal Lanjutan (Sisa Unit)'
                : 'Tambah Plotting Baru'}
          </h3>
          <p className="text-[10px] text-slate-400 mt-0.5">Lengkapi data koordinasi riksa teknik & persiapan Surat Tugas di bawah ini</p>
        </div>
        <button
          id="btn_cancel_form"
          type="button"
          onClick={onCancel}
          className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-50 transition-all cursor-pointer"
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* SCROLLABLE FORM BODY */}
      <div className="overflow-y-auto flex-1 p-3 sm:p-6 space-y-3.5">
        
        {/* Basic Inputs (Klien, PIC, and Contact) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* PT Client input with dropdown autocomplete suggestions */}
          <div className="space-y-1 relative">
            <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider block">
              {agendaType === 'Riksa Uji' ? 'Nama Klien / Perusahaan' : 'Instansi / Tujuan / Klien'}
            </label>
            <input
              id="input_client_name"
              type="text"
              required
              autoComplete="off"
              data-lpignore="true"
              value={clientName}
              onChange={e => {
                setClientName(e.target.value);
                setShowClientSuggestions(true);
              }}
              onFocus={() => setShowClientSuggestions(true)}
              onBlur={() => {
                // Slight delay so suggestions list items registers clicks properly
                setTimeout(() => setShowClientSuggestions(false), 250);
              }}
              placeholder="PT Sukses Sejahtera"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 placeholder-slate-400 font-medium h-10"
            />
            {showClientSuggestions && filteredClients.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-50 max-h-56 overflow-y-auto divide-y divide-slate-100">
                {filteredClients.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setClientName(c.client_name);
                      setPicName(c.pic_name || '');
                      setPicPhone(c.pic_phone || '');
                      setClientAddress(c.client_address || '');
                      setShowClientSuggestions(false);
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-emerald-50/70 transition-colors flex items-start justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-800 truncate">{c.client_name}</p>
                      <p className="text-[10px] text-slate-500 truncate">
                        PIC: {c.pic_name || '-'} {c.pic_phone ? `(${c.pic_phone})` : ''}
                      </p>
                      {c.client_address && (
                        <p className="text-[9px] text-emerald-700 truncate mt-0.5">
                          📍 {c.client_address}
                        </p>
                      )}
                    </div>
                    <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded-lg border flex items-center gap-1 shrink-0 mt-0.5 ${
                      c.source === 'db'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                        : 'bg-sky-50 text-sky-700 border-sky-100'
                    }`}>
                      <Check className="h-2 w-2" />
                      {c.source === 'db' ? 'Database' : 'Riwayat'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider block">
              {agendaType === 'Riksa Uji' ? 'PIC Lapangan' : 'PIC / Penanggung Jawab'}
            </label>
            <input
              id="input_pic_name"
              type="text"
              autoComplete="off"
              data-lpignore="true"
              value={picName}
              onChange={e => setPicName(e.target.value)}
              placeholder="Budi Setiawan"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 placeholder-slate-400 font-medium h-10"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider block flex items-center gap-1">
              <span>Kontak PIC (WA/HP)</span>
              <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                id="input_pic_phone"
                type="text"
                required
                autoComplete="off"
                data-lpignore="true"
                value={picPhone}
                onChange={e => setPicPhone(e.target.value)}
                placeholder="0812-xxxx-xxxx"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 placeholder-slate-400 font-medium h-10"
              />
              <Phone className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
            </div>
          </div>
        </div>

        {/* 2. FIELD MANDATORY: Alamat Lokasi Proyek / Klien (Wajib untuk Surat Tugas) */}
        <div className="space-y-1 bg-slate-50/60 p-3 rounded-xl border border-slate-200/80">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-emerald-600" />
              <span>Alamat Lokasi Proyek / Klien</span>
              <span className="text-rose-500 font-bold">*</span>
            </label>
            <span className="text-[9px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-bold border border-emerald-100">
              Wajib untuk Cetak PDF Surat Tugas
            </span>
          </div>
          <div className="relative">
            <textarea
              id="input_client_address"
              required
              autoComplete="off"
              rows={2}
              value={clientAddress}
              onFocus={() => setShowAddressSuggestions(true)}
              onBlur={() => setTimeout(() => setShowAddressSuggestions(false), 250)}
              onChange={e => {
                setClientAddress(e.target.value);
                setShowAddressSuggestions(true);
              }}
              placeholder="Contoh: Kawasan Industri MM2100, Jl. Irian Blok NN-1, Cikarang Barat, Kab. Bekasi, Jawa Barat"
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 placeholder-slate-400 font-medium resize-y"
            />
            {showAddressSuggestions && addressSuggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-30 max-h-52 overflow-y-auto divide-y divide-slate-100">
                <div className="px-3 py-1.5 bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  Riwayat Alamat Tersimpan
                </div>
                {addressSuggestions.map((item, idx) => (
                  <button
                    key={`${item.address}-${idx}`}
                    type="button"
                    onMouseDown={e => {
                      e.preventDefault();
                      setClientAddress(item.address);
                      setShowAddressSuggestions(false);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-emerald-50 transition-colors flex flex-col gap-0.5 cursor-pointer"
                  >
                    {item.client && (
                      <span className="text-[10px] font-bold text-emerald-700 truncate">
                        {item.client}
                      </span>
                    )}
                    <span className="text-xs text-slate-700 font-medium line-clamp-2">
                      {item.address}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Jenis Agenda */}
        <div className="space-y-1.5 bg-slate-50/70 p-3.5 rounded-xl border border-slate-200/60">
          <label className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block">Jenis Agenda Kegiatan</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { id: 'Riksa Uji', label: 'Riksa Uji' },
              { id: 'Meeting', label: 'Meeting' },
              { id: 'Survey', label: 'Survey' },
              { id: 'Lainnya', label: 'Lainnya' }
            ].map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAgendaType(opt.id)}
                className={`px-1.5 py-2 text-[10px] md:text-[11px] font-extrabold rounded-lg border text-center transition-all cursor-pointer ${
                  agendaType === opt.id
                    ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {agendaType === 'Lainnya' && (
            <div className="mt-2.5 space-y-2 relative">
              <input
                id="input_manual_agenda"
                type="text"
                required
                autoComplete="off"
                value={manualAgenda}
                onFocus={() => setShowAgendaSuggestions(true)}
                onBlur={() => setTimeout(() => setShowAgendaSuggestions(false), 250)}
                onChange={e => {
                  setManualAgenda(e.target.value);
                  setShowAgendaSuggestions(true);
                }}
                placeholder="Tuliskan nama kegiatan manual..."
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-medium h-10"
              />
              {showAgendaSuggestions && manualAgendaSuggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-10 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-30 max-h-48 overflow-y-auto divide-y divide-slate-100">
                  <div className="px-3 py-1.5 bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Rekomendasi Nama Kegiatan
                  </div>
                  {manualAgendaSuggestions.map((item, idx) => (
                    <button
                      key={`${item.label}-${idx}`}
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault();
                        setManualAgenda(item.label);
                        setShowAgendaSuggestions(false);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-emerald-50 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-xs text-slate-700 font-medium truncate">{item.label}</span>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                        item.isHistory
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                          : 'bg-slate-100 text-slate-500'
                      }`}>
                        {item.isHistory ? 'Riwayat' : 'Saran'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {manualAgendaSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {manualAgendaSuggestions.slice(0, 5).map((item, idx) => (
                    <button
                      key={`chip-${item.label}-${idx}`}
                      type="button"
                      onClick={() => setManualAgenda(item.label)}
                      className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-600 hover:border-emerald-400 hover:text-emerald-700 hover:bg-emerald-50/60 transition-colors cursor-pointer"
                    >
                      + {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Conditional Location Field for Meeting, Survey or Lainnya */}
        {agendaType !== 'Riksa Uji' && (
          <div className="space-y-1 bg-emerald-50/20 p-3 rounded-xl border border-emerald-100">
            <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider block flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-emerald-600" />
              <span>Lokasi Spesifik Ruangan / Gedung (Opsional)</span>
            </label>
            <input
              id="input_location"
              type="text"
              autoComplete="off"
              value={location}
              onChange={e => setLocation(e.target.value)}
              placeholder="Contoh: Gedung A Lt. 3 atau Ruang Rapat Utama"
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 placeholder-slate-400 font-medium h-10"
            />
          </div>
        )}

        {/* Date Row with Options */}
        <div className={`space-y-3 p-3 sm:p-4 rounded-xl border transition-all ${
          (getDayDetailInfo(startDate)?.isSunday || getDayDetailInfo(endDate)?.isSunday)
            ? 'bg-rose-50/25 border-rose-200 ring-1 ring-rose-100'
            : 'bg-slate-50/50 border-slate-200/70'
        }`}>
          {/* Header & Quick Date Chips */}
          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Calendar className="h-4 w-4 text-emerald-600 shrink-0" />
              <label className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider">
                Tanggal Kegiatan
              </label>
              {(getDayDetailInfo(startDate)?.isSunday || getDayDetailInfo(endDate)?.isSunday) && (
                <span className="text-[10px] font-extrabold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full border border-rose-200 animate-pulse flex items-center gap-1">
                  🔴 Hari Minggu (Lembur)
                </span>
              )}
            </div>

            {/* Quick 1-tap Date Presets */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-bold text-slate-400 mr-0.5">Preset:</span>
              <button
                type="button"
                onClick={handleSetToday}
                className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition-all active:scale-95 ${
                  isTodayChecked 
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs' 
                    : 'bg-white text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/50 border-slate-200'
                }`}
              >
                Hari Ini
              </button>
              <button
                type="button"
                onClick={handleSetTomorrow}
                className="text-[10px] font-bold px-2 py-1 rounded-lg border bg-white text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/50 border-slate-200 transition-all active:scale-95"
              >
                Besok
              </button>
            </div>
          </div>

          {/* Date Input Grid (Strict symmetrical 2 columns with min-w-0 for mobile precision) */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3 min-w-0">
            {/* Tanggal Mulai */}
            <div className="space-y-1 min-w-0 overflow-hidden">
              <div className="flex items-center justify-between min-w-0 gap-1">
                <span className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-0.5 shrink-0">
                  <span>Mulai</span>
                  <span className="text-rose-500">*</span>
                </span>
                {startDate && (
                  <span className={`text-[9px] sm:text-[10px] font-bold px-1.5 py-0.5 rounded truncate ${
                    getDayDetailInfo(startDate)?.isSunday 
                      ? 'bg-rose-100 text-rose-700 font-extrabold' 
                      : getDayDetailInfo(startDate)?.isSaturday
                        ? 'bg-amber-100 text-amber-800 font-bold'
                        : 'text-slate-500 bg-slate-100'
                  }`}>
                    {getDayDetailInfo(startDate)?.formattedShort}
                  </span>
                )}
              </div>
              <input
                type="date"
                required
                value={startDate}
                onChange={e => handleStartDateChange(e.target.value)}
                className={`w-full min-w-0 max-w-full bg-white border rounded-lg px-2 sm:px-3 py-1.5 text-xs text-slate-800 focus:outline-none font-semibold h-10 transition-colors ${
                  getDayDetailInfo(startDate)?.isSunday
                    ? 'border-rose-300 focus:border-rose-500 focus:ring-1 focus:ring-rose-500/20'
                    : 'border-slate-200 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10'
                }`}
              />
            </div>

            {/* Tanggal Selesai */}
            <div className="space-y-1 min-w-0 overflow-hidden">
              <div className="flex items-center justify-between min-w-0 gap-1">
                <span className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-0.5 shrink-0">
                  <span>Selesai</span>
                  <span className="text-rose-500">*</span>
                </span>
                {endDate ? (
                  <span className={`text-[9px] sm:text-[10px] font-bold px-1.5 py-0.5 rounded truncate ${
                    getDayDetailInfo(endDate)?.isSunday 
                      ? 'bg-rose-100 text-rose-700 font-extrabold' 
                      : getDayDetailInfo(endDate)?.isSaturday
                        ? 'bg-amber-100 text-amber-800 font-bold'
                        : 'text-slate-500 bg-slate-100'
                  }`}>
                    {getDayDetailInfo(endDate)?.formattedShort}
                  </span>
                ) : null}
              </div>
              <input
                type="date"
                required
                min={startDate || undefined}
                value={endDate}
                onChange={e => handleEndDateChange(e.target.value)}
                className={`w-full min-w-0 max-w-full bg-white border rounded-lg px-2 sm:px-3 py-1.5 text-xs text-slate-800 focus:outline-none font-semibold h-10 transition-colors ${
                  getDayDetailInfo(endDate)?.isSunday
                    ? 'border-rose-300 focus:border-rose-500 focus:ring-1 focus:ring-rose-500/20'
                    : 'border-slate-200 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10'
                }`}
              />
            </div>
          </div>

          {/* Sunday Alert Banner */}
          {(getDayDetailInfo(startDate)?.isSunday || getDayDetailInfo(endDate)?.isSunday) && (
            <div className="flex items-start gap-2 bg-rose-50 border border-rose-200/90 text-rose-800 p-2.5 rounded-lg text-xs leading-relaxed">
              <span className="shrink-0 text-sm">⚠️</span>
              <div>
                <span className="font-extrabold block text-[11px] text-rose-900">Agenda di Hari Minggu (Hari Libur)</span>
                <span className="text-[10px] text-rose-700">
                  Kegiatan ini memerlukan koordinasi lembur personil dan persetujuan izin masuk lokasi pada akhir pekan.
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Jam Kerja */}
        <div className="bg-slate-50/50 p-3 sm:p-4 rounded-xl border border-slate-200/60 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Clock className="h-4 w-4 text-emerald-600 shrink-0" />
              <span className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wider block">
                Jam Operasional
              </span>
              <span className="text-[9px] font-mono font-bold text-emerald-700 bg-emerald-100/80 px-1.5 py-0.5 rounded border border-emerald-200/50">
                Sen-Jum 09:00-17:00 • Sab 09:00-14:00 WIB
              </span>
            </div>

            {/* Checkbox Sampai Selesai */}
            <label className="flex items-center gap-1.5 cursor-pointer text-[10px] font-extrabold text-slate-600 hover:text-emerald-700 select-none bg-white px-2.5 py-1 rounded-lg border border-slate-200/80 shadow-2xs self-start sm:self-auto transition-all">
              <input
                type="checkbox"
                checked={isUntilFinished}
                onChange={e => {
                  const checked = e.target.checked;
                  setIsUntilFinished(checked);
                  if (checked) {
                    setEndTime('');
                  }
                }}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500/10 h-3.5 w-3.5"
              />
              <span>Sampai Selesai (Jam Fleksibel)</span>
            </label>
          </div>

          {/* Quick Shift Chips for Fast Mobile Input */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-bold text-slate-400 mr-0.5">Preset:</span>
            <button
              type="button"
              onClick={() => handleQuickTime('09:00', '17:00', false)}
              className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition-all active:scale-95 ${
                startTime === '09:00' && endTime === '17:00' && !isUntilFinished
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                  : 'bg-white text-slate-600 hover:bg-emerald-50 border-slate-200'
              }`}
            >
              09:00 - 17:00 (Sen-Jum)
            </button>
            <button
              type="button"
              onClick={() => handleQuickTime('09:00', '14:00', false)}
              className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition-all active:scale-95 ${
                startTime === '09:00' && endTime === '14:00' && !isUntilFinished
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                  : 'bg-white text-slate-600 hover:bg-emerald-50 border-slate-200'
              }`}
            >
              09:00 - 14:00 (Sabtu)
            </button>
            <button
              type="button"
              onClick={() => handleQuickTime('09:00', '', true)}
              className={`text-[10px] font-bold px-2 py-1 rounded-lg border transition-all active:scale-95 ${
                startTime === '09:00' && isUntilFinished
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                  : 'bg-white text-slate-600 hover:bg-emerald-50 border-slate-200'
              }`}
            >
              09:00 - Selesai
            </button>
          </div>

          {/* Time Input Grid (Strict symmetrical 2 columns with min-w-0 for mobile precision) */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3 min-w-0">
            <div className="space-y-1 min-w-0 overflow-hidden">
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block truncate">
                Jam Mulai
              </label>
              <input
                type="time"
                value={startTime}
                onChange={e => setStartTime(e.target.value)}
                className="w-full min-w-0 max-w-full bg-white border border-slate-200 rounded-lg px-2 sm:px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-mono font-semibold h-10"
              />
            </div>

            <div className="space-y-1 min-w-0 overflow-hidden">
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block truncate">
                Jam Selesai
              </label>
              {isUntilFinished ? (
                <div className="w-full h-10 min-w-0 max-w-full bg-emerald-50 border border-emerald-300 rounded-lg px-2 flex items-center justify-center gap-1.5 text-xs font-bold text-emerald-800 select-none shadow-2xs">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 animate-pulse"></span>
                  <span className="truncate">Sampai Selesai</span>
                </div>
              ) : (
                <input
                  type="time"
                  value={endTime}
                  onChange={e => setEndTime(e.target.value)}
                  className="w-full min-w-0 max-w-full bg-white border border-slate-200 rounded-lg px-2 sm:px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-mono font-semibold h-10"
                />
              )}
            </div>
          </div>
        </div>

        {/* Priority & Status Controls */}
        <div className="grid grid-cols-2 gap-2 sm:gap-3 min-w-0">
          <div className="space-y-1 min-w-0 overflow-hidden">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block truncate">Prioritas Riksa</label>
            <select
              value={priority}
              onChange={e => setPriority(e.target.value as any)}
              className="w-full min-w-0 max-w-full bg-slate-50 border border-slate-200 rounded-lg px-2 sm:px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-semibold h-10"
            >
              <option value="P1">P1 - Critical (Red)</option>
              <option value="P2">P2 - High (Yellow)</option>
              <option value="P3">P3 - Medium (Green)</option>
            </select>
          </div>
          <div className="space-y-1 min-w-0 overflow-hidden">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block truncate">Status Riksa</label>
            <select
              value={status}
              onChange={e => setStatus(e.target.value as any)}
              className="w-full min-w-0 max-w-full bg-slate-50 border border-slate-200 rounded-lg px-2 sm:px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-semibold h-10"
            >
              <option value="Draft">Draft (Rencana)</option>
              <option value="Scheduled">Scheduled (Aktif)</option>
              <option value="Completed">Completed (Selesai)</option>
              <option value="Cancelled">Cancelled (Batal)</option>
            </select>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* CONDITIONAL RENDERING: HANYA TAMPIL JIKA agendaType === 'Riksa Uji'        */}
        {/* (Unit Alat yang Diinspeksi, Detail Deskripsi Unit, AI Auto-Plot, Lead)   */}
        {/* ========================================================================= */}
        {agendaType === 'Riksa Uji' && (
          <div className="space-y-4 pt-1">
            {/* Unit Inspeksi (Checkboxes) */}
            <div className="space-y-2">
              <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider block">Unit Alat yang Diinspeksi</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50/50 p-3 rounded-xl border border-slate-200">
                {units.map(unit => {
                  const isChecked = selectedUnitIds.includes(unit.id);
                  return (
                    <label
                      key={unit.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-all ${
                        isChecked
                          ? 'bg-emerald-50/50 border-emerald-300 text-emerald-900'
                          : 'bg-slate-100/30 border-slate-200 text-slate-600 hover:bg-slate-100/50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleUnitToggle(unit.id)}
                        className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 h-4 w-4 shrink-0 cursor-pointer"
                      />
                      <div className="text-[11px]">
                        <p className="font-bold leading-tight">{unit.unit_name}</p>
                        <span className="text-[9px] text-[#B8860B] font-mono font-semibold">Lisensi SKP: {unit.required_skp}</span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Dynamic Detail Deskripsi Unit with Quantity & Autocomplete */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider block">
                  Detail Unit &amp; Jumlah (Qty)
                </label>
                <span className="text-[10px] text-slate-400 font-medium">
                  {unitItems.filter(d => d.name.trim() !== '').length} jenis · Total {unitItems.reduce((acc, u) => acc + (u.name.trim() ? u.qty : 0), 0)} unit
                </span>
              </div>

              {/* Quick-Add Template Chips */}
              <div className="flex flex-wrap gap-1.5 mb-1 bg-slate-50 p-2 rounded-lg border border-slate-200">
                <span className="text-[9px] font-extrabold text-slate-400 self-center uppercase mr-1">Template Chips:</span>
                {[
                  { label: '+ Merek', value: 'Merek' },
                  { label: '+ Kapasitas', value: 'Kapasitas' },
                  { label: '+ No. Seri', value: 'No. Seri' },
                  { label: '+ Kode Lokasi', value: 'Kode Lokasi' }
                ].map(chip => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => handleAppendChip(chip.value)}
                    className="px-2 py-1 text-[10px] font-bold bg-white hover:bg-emerald-50 text-emerald-700 border border-slate-200 rounded-md transition-all active:scale-95 cursor-pointer"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2 bg-slate-50/50 p-3 rounded-xl border border-slate-200">
                <div className="space-y-2">
                  {unitItems.map((item, index) => (
                    <div key={index} className="flex items-center gap-2 relative">
                      <div className="flex-1 relative min-w-0">
                        <input
                          type="text"
                          autoComplete="off"
                          data-lpignore="true"
                          value={item.name}
                          onChange={e => handleDescriptionChange(index, e.target.value)}
                          onKeyDown={e => handleDescKeyDown(e, index)}
                          onFocus={() => {
                            setActiveDescIndex(index);
                            setShowDescSuggestions(true);
                          }}
                          onBlur={() => {
                            // delay slightly so mouse clicks can trigger selectDescSuggestion
                            setTimeout(() => {
                              setShowDescSuggestions(false);
                            }, 250);
                          }}
                          placeholder={`Contoh: Gondola atau Forklift No. Ser_09${index + 1}`}
                          className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 placeholder-slate-400 font-medium h-10"
                        />

                        {/* Floating Autocomplete recommendation for specified K3 tools */}
                        {activeDescIndex === index && showDescSuggestions && descSuggestions.length > 0 && (
                          <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-50 max-h-40 overflow-y-auto divide-y divide-slate-50">
                            {descSuggestions.map(tool => (
                              <button
                                key={tool}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  selectDescSuggestion(tool);
                                }}
                                className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 text-slate-800 text-xs font-bold transition-colors flex items-center justify-between cursor-pointer"
                              >
                                <span>{tool}</span>
                                <span className="text-[8px] text-emerald-600 bg-emerald-50 px-1 rounded uppercase font-mono tracking-wider">K3 Tool</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Quantity Input */}
                      <div className="flex items-center bg-white border border-slate-200 rounded-lg h-10 px-1.5 gap-1 shrink-0" title="Jumlah Unit (Qty)">
                        <span className="text-[9px] font-extrabold text-slate-400 uppercase pl-1">Qty</span>
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={item.qty}
                          onChange={e => handleQtyChange(index, parseInt(e.target.value, 10) || 1)}
                          className="w-11 text-center text-xs font-extrabold text-slate-800 focus:outline-none bg-transparent"
                        />
                      </div>
                      
                      {/* Duplicate Button */}
                      <button
                        type="button"
                        onClick={() => handleDuplicateDescriptionRow(index)}
                        title="Duplikat Baris"
                        className="p-2.5 bg-slate-100 hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 border border-slate-200 rounded-lg transition-all flex items-center justify-center shrink-0 h-10 w-10 active:scale-95 cursor-pointer"
                      >
                        <Copy className="h-4 w-4" />
                      </button>

                      {/* Trash Button */}
                      <button
                        type="button"
                        onClick={() => handleRemoveDescriptionRow(index)}
                        title="Hapus Baris"
                        className="p-2.5 bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 rounded-lg transition-all flex items-center justify-center shrink-0 h-10 w-10 active:scale-95 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Add Row Button at the bottom */}
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={handleAddDescriptionRow}
                    className="w-full flex items-center justify-center gap-2 py-2 border border-dashed border-emerald-300 text-emerald-700 bg-emerald-50/20 hover:bg-emerald-50 hover:border-emerald-500 rounded-xl text-xs font-bold transition-all active:scale-[0.98] cursor-pointer select-none h-10"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Tambah Unit / Baris Baru</span>
                  </button>
                </div>

                <p className="text-[10px] text-slate-400 italic font-sans leading-tight mt-2.5">
                  Ketik nama alat teknis K3 (e.g. Forklift, Crane, Boiler, Genset, Panel, Hydrant) untuk memunculkan autocomplete cerdas dari database & kamus K3. Tekan <strong>Enter</strong> atau <strong>Tab</strong> untuk memilih.
                </p>
              </div>
            </div>

            {/* AI AUTO-PLOTTER BUTTON */}
            <div className="pt-1">
              <button
                type="button"
                onClick={handleAiAutoPlot}
                disabled={aiLoading}
                className="w-full bg-[#D4AF37] hover:bg-[#B8860B] text-white font-bold text-xs py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.98] disabled:opacity-50 h-11 cursor-pointer"
              >
                <Sparkles className={`h-4 w-4 text-white ${aiLoading ? 'animate-spin' : ''}`} />
                {aiLoading ? 'Mengotomatisasi Plotting via AI...' : 'AI Auto-Plot (Smart Planner)'}
              </button>
              <p className="text-[10px] text-slate-400 text-center mt-1.5 font-sans leading-tight">
                AI akan memeriksa SKP, mencocokkan ketersediaan jadwal, & merekomendasikan personil secara instan!
              </p>
            </div>

            {/* AI Output Alert Area */}
            {aiError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs p-3 rounded-lg flex items-start gap-2 font-medium">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-500" />
                <span>{aiError}</span>
              </div>
            )}

            {aiRecommendation && (
              <div className="bg-amber-50/40 border border-amber-200 rounded-xl p-3.5 relative overflow-hidden space-y-2">
                <div className="absolute top-0 right-0 p-1 text-[8px] bg-amber-100 text-[#B8860B] uppercase font-mono tracking-wider rounded-bl border-l border-b border-amber-200 font-bold">
                  Rekomendasi AI
                </div>
                <div className="flex items-center gap-1.5 text-amber-800 font-bold text-[11px]">
                  <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                  <span>Saran Plotting & Penjadwalan Ulang</span>
                </div>
                <p className="text-xs text-slate-700 italic leading-relaxed font-medium">
                  "{aiRecommendation.rescheduleAdvice}"
                </p>
                <div className="text-[10px] text-slate-600 bg-slate-50 p-2 rounded-lg border border-slate-200">
                  <span className="font-bold text-slate-800">Justifikasi Teknis:</span> {aiRecommendation.reasoning}
                </div>
              </div>
            )}

            {/* SMART DROPDOWN: Lead Expert Selection */}
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider flex items-center gap-1.5 shrink-0">
                    <span>Lead Expert (Ahli SKP)</span>
                    {!hideLeadExpert && <span className="text-rose-500">*</span>}
                  </label>
                  {!hideLeadExpert && (
                    <span className="text-[9px] text-slate-400 font-bold font-mono">
                      ({filteredLeadExperts.length} qualified)
                    </span>
                  )}
                </div>

                <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={hideLeadExpert}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setHideLeadExpert(next);
                      if (next) setLeadExpertId('');
                    }}
                    className="rounded text-emerald-600 focus:ring-emerald-500 h-3.5 w-3.5 cursor-pointer"
                  />
                  <span className="text-[10px] font-bold text-slate-700">
                    Tanpa Lead Expert (tidak ditampilkan)
                  </span>
                </label>
              </div>

              {hideLeadExpert ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600 font-medium">
                  Opsi <strong>Tanpa Lead Expert</strong> aktif — baris Lead tidak akan ditampilkan di kalender &amp; WhatsApp Dispatcher. Pastikan memilih minimal 1 Tim Support / Vendor di bawah.
                </div>
              ) : (
                <>
                  {requiredSKPs.length > 0 && (
                    <div className="text-[9px] bg-amber-50 text-[#B8860B] px-2 py-1 rounded border border-amber-200 uppercase font-mono font-bold inline-block mb-1">
                      Butuh SKP: {requiredSKPs.join(', ')}
                    </div>
                  )}

                  <select
                    value={leadExpertId}
                    required={agendaType === 'Riksa Uji' && !hideLeadExpert}
                    onChange={e => setLeadExpertId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-semibold h-10"
                  >
                    <option value="">-- Pilih Lead Expert (Disaring Berdasarkan SKP) --</option>
                    {filteredLeadExperts.map(expert => {
                      const rangeAbsences = getAbsenceInDateRange(expert.id);
                      const prefix = rangeAbsences.length > 0 
                        ? `[🔴 ABSEN: ${rangeAbsences.map(ra => ra.type).join(',')}] ` 
                        : '';
                      const displayName = expert.nama_lengkap || expert.name;
                      const nickname = expert.nama_panggilan ? ` (${expert.nama_panggilan})` : '';
                      return (
                        <option key={expert.id} value={expert.id}>
                          {prefix}{displayName}{nickname} ({expert.jabatan_resmi || expert.role}) - SKP: {expert.skp.join(', ')}
                        </option>
                      );
                    })}
                  </select>

                  {/* Warning Badge if Selected Lead Expert is Absent */}
                  {(() => {
                    if (!leadExpertId) return null;
                    const rangeAbsences = getAbsenceInDateRange(leadExpertId);
                    if (rangeAbsences.length === 0) return null;
                    const expertObj = manpowerList.find(m => m.id === leadExpertId);
                    return (
                      <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs p-2.5 rounded-lg flex items-start gap-2 mt-1 font-medium animate-pulse">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
                        <div>
                          <span className="font-extrabold">⚠️ Peringatan Manpower Absen/Izin:</span> {expertObj?.nama_lengkap || expertObj?.name} tercatat berhalangan hadir pada tanggal berikut:
                          <ul className="list-disc list-inside mt-1 font-bold">
                            {rangeAbsences.map((ra, idx) => (
                              <li key={idx}>
                                {ra.date}: {ra.type} {ra.reason ? `("${ra.reason}")` : ''}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Warning Badge if Lead Expert has Schedule Conflict */}
                  {leadExpertConflict && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs p-2.5 rounded-lg flex items-start gap-2 mt-1 font-medium">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                      <div>
                        <span className="font-bold">⚠️ Warning Konflik Jadwal:</span> {manpowerList.find(m => m.id === leadExpertId)?.name} sudah memiliki jadwal riksa aktif pada tanggal ini di <strong className="text-slate-900">"{leadExpertConflict.clientName}"</strong> ({leadExpertConflict.priority}).
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TIM SUPPORT SELECTION:                                                    */}
        {/* HANYA menampilkan personel Internal & Aktif. Label checkbox: nama_panggilan*/}
        {/* ========================================================================= */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider block">
              {agendaType === 'Riksa Uji' 
                ? 'Daftar Tim Support Internal (Rekomendasi 1-3 orang)' 
                : 'Daftar Peserta / Personel yang Ditugaskan'}
            </label>
            {availableSupportList.length > 0 && (
              <button
                type="button"
                onClick={handleToggleSelectAllSupport}
                className={`text-[10px] font-extrabold px-2.5 py-1 rounded-md border transition-all active:scale-95 flex items-center gap-1 cursor-pointer select-none shrink-0 ${
                  areAllSupportSelected
                    ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                }`}
              >
                {areAllSupportSelected ? 'Batalkan Semua' : 'Pilih Semua'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50/50 p-3 rounded-xl border border-slate-200">
            {availableSupportList.length === 0 ? (
              <div className="col-span-2 text-center py-4 text-xs text-slate-400">
                Tidak ada personel internal aktif yang tersedia.
              </div>
            ) : (
              availableSupportList.map(support => {
                const isChecked = selectedSupportIds.includes(support.id);
                const conflict = supportConflictsMap.get(support.id);
                const labelPanggilan = support.nama_panggilan || support.name;
                const namaResmi = support.nama_lengkap || support.name;

                return (
                  <div
                    key={support.id}
                    className={`p-2.5 rounded-lg border flex flex-col justify-between transition-all ${
                      isChecked
                        ? 'bg-emerald-50/40 border-emerald-300'
                        : 'bg-slate-100/40 border-slate-200 hover:bg-slate-100/80'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {
                          setSelectedSupportIds(prev =>
                            isChecked ? prev.filter(id => id !== support.id) : [...prev, support.id]
                          );
                        }}
                        className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer shrink-0"
                      />
                      <div className="text-[11px] min-w-0">
                        {/* Checkbox label: nama_panggilan */}
                        <span className="font-bold text-slate-800 block leading-tight">
                          {labelPanggilan}
                        </span>
                        {/* Subtitle: nama_lengkap & jabatan_resmi untuk Surat Tugas */}
                        {namaResmi !== labelPanggilan && (
                          <span className="text-[9px] text-slate-400 block leading-tight truncate">
                            {namaResmi}
                          </span>
                        )}
                        <span className="text-[9px] text-slate-500 block mt-1 font-medium">
                          <span className="italic">{support.jabatan_resmi || support.role}</span> {support.skp && support.skp.length > 0 ? `- SKP: ${support.skp.join(', ')}` : ''}
                        </span>
                      </div>
                    </label>

                    {(() => {
                      const rangeAbsences = getAbsenceInDateRange(support.id);
                      if (rangeAbsences.length === 0) return null;
                      return (
                        <span className="text-[8px] text-rose-700 font-bold bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded mt-1.5 block leading-normal" title="Berhalangan hadir">
                          🔴 Absen: {rangeAbsences.map(ra => `${ra.type} (${ra.date})`).join(', ')}
                        </span>
                      );
                    })()}

                    {conflict && (
                      <span className="text-[8px] text-amber-700 font-bold bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded mt-1.5 block truncate" title={`Bentrok di ${conflict.clientName}`}>
                        ⚠️ Bentrok di {conflict.clientName}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Add Vendor Input (Tetap Terpisah Sesuai Arahan) */}
          <div className="mt-2 p-3 bg-slate-50/50 rounded-xl border border-slate-200">
            <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider block mb-1.5">Tambah Vendor / Tim Eksternal (Opsional)</label>
            <div className="flex gap-2">
              <input 
                type="text"
                autoComplete="off"
                list="vendor-options"
                value={vendorInput}
                onChange={(e) => setVendorInput(e.target.value)}
                placeholder="Ketik nama vendor (Cth: Multi Hijau)..."
                className="flex-1 min-w-0 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 shadow-sm outline-none h-10"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const val = vendorInput.trim();
                    if (val && !selectedSupportIds.includes(`vendor:${val}`)) {
                      setSelectedSupportIds(prev => [...prev, `vendor:${val}`]);
                      setVendorInput('');
                    }
                  }
                }}
              />
              <button
                type="button"
                onClick={() => {
                  const val = vendorInput.trim();
                  if (val && !selectedSupportIds.includes(`vendor:${val}`)) {
                    setSelectedSupportIds(prev => [...prev, `vendor:${val}`]);
                    setVendorInput('');
                  }
                }}
                disabled={!vendorInput.trim()}
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold rounded-lg transition-all flex items-center gap-1 shrink-0 h-10 cursor-pointer active:scale-95"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah</span>
              </button>
              <datalist id="vendor-options">
                <option value="Multi Hijau" />
              </datalist>
            </div>
            <p className="text-[9px] text-slate-400 mt-1.5">Tekan Enter atau klik tombol Tambah untuk memasukkan vendor ke daftar support (otomatis ikut tersimpan).</p>
          </div>

          {/* Render Selected Vendors */}
          {selectedSupportIds.filter(id => id.startsWith('vendor:')).map(vendorId => (
            <div key={vendorId} className="mt-2 p-2.5 rounded-lg border flex flex-col justify-between transition-all bg-emerald-50/40 border-emerald-300">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={true}
                  onChange={() => setSelectedSupportIds(prev => prev.filter(id => id !== vendorId))}
                  className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer shrink-0"
                />
                <div className="text-[11px]">
                  <span className="font-bold text-slate-800 block leading-tight">{vendorId.replace('vendor:', '')}</span>
                  <span className="text-[9px] text-slate-500 block mt-1 font-medium">Vendor / Tim Eksternal</span>
                </div>
              </label>
            </div>
          ))}
        </div>
      </div>

      {/* STICKY FOOTER */}
      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 px-4 sm:px-6 py-4 border-t border-slate-100 bg-slate-50 shrink-0 z-10 w-full">
        <button
          id="btn_cancel_form_footer"
          type="button"
          disabled={isSaving}
          onClick={onCancel}
          className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-white hover:bg-slate-100 text-slate-700 text-[11px] sm:text-xs font-bold rounded-xl border border-slate-200 transition-all shadow-sm flex items-center justify-center cursor-pointer disabled:opacity-50"
        >
          Batalkan
        </button>
        <button
          id="btn_submit_form"
          type="submit"
          disabled={isSaving}
          className="w-full sm:w-auto px-5 py-2.5 sm:py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] sm:text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-md active:scale-95 cursor-pointer disabled:opacity-50"
        >
          {isSaving ? (
            <>
              <Loader className="h-4 w-4 animate-spin shrink-0" />
              <span>Menyimpan...</span>
            </>
          ) : (
            <>
              <Save className="h-4 w-4 shrink-0" />
              <span>Simpan Jadwal Plotting</span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}
