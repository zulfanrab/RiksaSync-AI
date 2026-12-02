import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useUser } from '../context/UserContext';
import { AttendanceType, WorkLocationType, AttendanceRecord, Manpower, ManpowerAbsence } from '../types';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import {
  safeParseDate,
  safeIsoDate,
  safeIsoString,
  safeFormatTime,
  safeFormatDate,
  safeToFixed,
  toWibDate,
  getWibTimeParts,
  getWibDayOfWeek,
  wibToUtcIso,
  checkLateMinutesWib,
  formatDurationHours
} from '../lib/dateUtils';
import AttendanceRecapModule, { isAllowedAttendanceAdmin, ManualAttendanceNote } from './AttendanceRecapModule';
import {
  FileText,
  Camera,
  MapPin,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  UserCheck,
  ShieldCheck,
  ExternalLink,
  Calendar,
  RotateCcw,
  Send,
  Navigation,
  Sparkles,
  Info,
  Check,
  ArrowRight,
  ClipboardList,
  Building2,
  Lock,
  Users,
  User,
  Edit3,
  Cloud,
  Settings,
  X,
  Upload,
  Timer,
  TrendingUp,
  MessageSquare,
  Plus,
  Trash2,
  Image as ImageIcon
} from 'lucide-react';

/**
 * Kompresi gambar client-side menggunakan HTML5 Canvas
 * Lebar maksimal 800px, format JPEG, quality 0.7 sehingga ukuran file < 150KB
 */
async function compressImageToJpeg(dataUrl: string, maxWidth = 800, quality = 0.7): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
      resolve(compressedDataUrl);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Ekstrak thumbnail preview URL dari Google Drive link publik
 */
function getDriveDirectImageUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('data:image')) return url;
  const match = url.match(/\/d\/([a-zA-Z0-9_-]+)/) || url.match(/id=([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    return `https://drive.google.com/thumbnail?id=${match[1]}&sz=w1000`;
  }
  return url;
}

interface Coords {
  latitude: number;
  longitude: number;
  accuracy: number;
}

interface GeoLocationInfo {
  buildingName: string;
  road: string;
  area: string;
  city: string;
  fullAddress: string;
}

interface AttendanceModuleProps {
  absences?: ManpowerAbsence[];
  manpowerList?: Manpower[];
  onOpenManpowerMgmt?: () => void;
  isActive?: boolean;
}

export default function AttendanceModule({
  absences = [],
  manpowerList = [],
  onOpenManpowerMgmt,
  isActive = true
}: AttendanceModuleProps) {
  const { activeUser, activeUserEmail, currentUser, appUsers } = useUser();

  // Absensi selection: Strictly 'Masuk' or 'Pulang' (Sakit & Cuti are managed in Kelola Manpower)
  const [attendanceType, setAttendanceType] = useState<'Masuk' | 'Pulang'>('Masuk');

  // Mode Lokasi Penugasan: 'Kantor' | 'On Site' | 'WFH'
  const [workLocationType, setWorkLocationType] = useState<WorkLocationType>('Kantor');
  
  // Camera & Image state
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraRequestIdRef = useRef(0);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  // GPS & Location state
  const [coords, setCoords] = useState<Coords | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [locationInfo, setLocationInfo] = useState<GeoLocationInfo | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [customLocationName, setCustomLocationName] = useState<string>('Kantor Pusat PT Aksara Riksa Perdana');

  // Live time ticker
  const [now, setNow] = useState(new Date());

  // IT Super Admin Hak Akses (zulfan@aksarariksapjk3.com / Role IT word-boundary / Division IT)
  const isItAdmin = Boolean(
    activeUser?.toLowerCase() === 'zulfan' ||
    currentUser?.username?.toLowerCase() === 'zulfan' ||
    activeUserEmail?.toLowerCase() === 'zulfan@aksarariksapjk3.com' ||
    currentUser?.email?.toLowerCase() === 'zulfan@aksarariksapjk3.com' ||
    /\bit\b/i.test(currentUser?.role || '') ||
    currentUser?.division?.toLowerCase() === 'it'
  );
  const isZulfan = isItAdmin;

  // Privacy & Manager permission check
  const isPrivilegedManager = Boolean(
    isItAdmin ||
    currentUser?.role?.toLowerCase().includes('leader') ||
    currentUser?.role?.toLowerCase().includes('superadmin') ||
    currentUser?.role?.toLowerCase().includes('direktur') ||
    currentUser?.role?.toLowerCase().includes('owner') ||
    activeUser?.toLowerCase() === 'angga'
  );

  // Akses Otoritas Admin (Zulfan, Marsya, Aulia, IT Staff & Leader)
  const isAllowedRecapAdmin = Boolean(
    isAllowedAttendanceAdmin(activeUser) ||
    isAllowedAttendanceAdmin(currentUser?.username) ||
    isAllowedAttendanceAdmin(activeUserEmail) ||
    isAllowedAttendanceAdmin(currentUser?.email)
  );
  const [showRecapModal, setShowRecapModal] = useState<boolean>(false);

  // Daftar lengkap seluruh personel tim PT Aksara Riksa Perdana
  const allEmployeesList = useMemo(() => {
    if (manpowerList && manpowerList.length > 0) {
      return manpowerList;
    }
    return [
      { id: 'm1',  name: 'Angga',    role: 'Leader & Ahli Utama' },
      { id: 'm2',  name: 'Imam',     role: 'Ahli Spesialis' },
      { id: 'm3',  name: 'Fauzan',   role: 'Ahli Spesialis' },
      { id: 'm4',  name: 'Fakhziar', role: 'Ahli Spesialis' },
      { id: 'm5',  name: 'Fazar',    role: 'Ahli Spesialis' },
      { id: 'm6',  name: 'Arya',     role: 'Support Staff' },
      { id: 'm7',  name: 'Rio',      role: 'Support Staff' },
      { id: 'm8',  name: 'Aulia',    role: 'Support Staff' },
      { id: 'm9',  name: 'Disa',     role: 'Support Staff' },
      { id: 'm10', name: 'Marsya',   role: 'Support Staff' },
      { id: 'm11', name: 'Zulfan',   role: 'IT Staff' },
      { id: 'm12', name: 'Katez',    role: 'Ahli Eksternal' },
      { id: 'm13', name: 'Riyan',    role: 'Helper & Teknisi' }
    ];
  }, [manpowerList]);

  // Manual Notes State (Konfirmasi via WhatsApp / Surat)
  const [manualNotes, setManualNotes] = useState<ManualAttendanceNote[]>([]);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [targetNoteEmp, setTargetNoteEmp] = useState('');
  const [targetNoteEmail, setTargetNoteEmail] = useState('');
  const [targetNoteDate, setTargetNoteDate] = useState('');
  const [noteSource, setNoteSource] = useState<'WhatsApp' | 'Surat' | 'Telepon' | 'Lisan'>('WhatsApp');
  const [noteCategory, setNoteCategory] = useState<ManualAttendanceNote['category']>('Dispensasi Keterlambatan');
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const loadManualNotes = useCallback(() => {
    try {
      const raw = localStorage.getItem('attendance_manual_notes');
      if (raw) setManualNotes(JSON.parse(raw));
    } catch (e) {}
  }, []);

  useEffect(() => {
    loadManualNotes();
  }, [loadManualNotes]);

  const handleSaveNote = async () => {
    if (!noteText.trim()) {
      alert('Harap isi keterangan/alasan.');
      return;
    }
    setSavingNote(true);
    const newNote: ManualAttendanceNote = {
      id: 'note_' + Date.now(),
      employee_email: targetNoteEmail.trim().toLowerCase(),
      employee_name: targetNoteEmp || activeUser || 'Karyawan',
      date: targetNoteDate || todayStr,
      source: noteSource,
      category: noteCategory,
      note: noteText.trim(),
      created_by: activeUser || currentUser?.full_name || currentUser?.username || 'Admin ARP',
      created_at: new Date().toISOString()
    };
    try {
      const updated = [newNote, ...manualNotes.filter(n => n.id !== newNote.id)];
      localStorage.setItem('attendance_manual_notes', JSON.stringify(updated));
      setManualNotes(updated);
      setNoteText('');
      setShowNoteModal(false);
    } catch (e) {
      console.warn(e);
    } finally {
      setSavingNote(false);
    }
  };

  // State untuk modal koreksi waktu presensi (IT Super Admin Override)
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);
  const [editDate, setEditDate] = useState<string>('');
  const [editTime, setEditTime] = useState<string>('');
  const [editType, setEditType] = useState<AttendanceType>('Masuk');
  const [editWorkLocation, setEditWorkLocation] = useState<WorkLocationType>('Kantor');
  const [savingEdit, setSavingEdit] = useState<boolean>(false);

  // IT Super Admin Action States & Photo Preview
  const [cleaningDuplicates, setCleaningDuplicates] = useState<boolean>(false);
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    employee: string;
    type: string;
    timestamp: string;
    location?: string;
  } | null>(null);
  const [photoLoadError, setPhotoLoadError] = useState(false);

  useEffect(() => {
    setPhotoLoadError(false);
  }, [previewPhoto?.url]);

  // Submit & History state
  const [submitting, setSubmitting] = useState(false);
  const submittingLockRef = useRef(false);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [history, setHistory] = useState<AttendanceRecord[]>([]);
  const [ownRecords, setOwnRecords] = useState<AttendanceRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const hasEditedLocationRef = useRef(false);
  const didAutoSwitchRef = useRef<string>('');

  // Google Apps Script Web App URL default & konfigurasi
  const DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbwJ7Cj-z2P14FGZbN2J_hFfwRA8-6LMmWShJTV_2Med6TUEfCfYfywqbwLmS3gsrk34IA/exec';

  const [gasUrl, setGasUrl] = useState<string>(() => {
    return localStorage.getItem('gas_attendance_url') || import.meta.env.VITE_GAS_ATTENDANCE_URL || DEFAULT_GAS_URL;
  });
  const [showGasModal, setShowGasModal] = useState<boolean>(false);
  const [inputGasUrl, setInputGasUrl] = useState<string>(() => {
    return localStorage.getItem('gas_attendance_url') || import.meta.env.VITE_GAS_ATTENDANCE_URL || DEFAULT_GAS_URL;
  });
  const [testingGas, setTestingGas] = useState<boolean>(false);
  const [gasTestResult, setGasTestResult] = useState<{ success: boolean; message: string } | null>(null);

  const handleTestGas = async () => {
    if (!inputGasUrl.trim()) {
      setGasTestResult({ success: false, message: 'Harap masukkan URL Web App Google Apps Script terlebih dahulu.' });
      return;
    }
    setTestingGas(true);
    setGasTestResult(null);
    try {
      const res = await fetch(inputGasUrl.trim(), { method: 'GET' });
      const text = await res.text();
      if (text.includes('Halaman Tidak Ditemukan') || text.includes('not found') || !res.ok) {
        setGasTestResult({
          success: false,
          message: 'Google merespons 404 (Halaman Tidak Ditemukan). Pastikan Web App sudah di-Deploy dengan benar (New Deployment) dan opsi akses diatur ke "Anyone".'
        });
      } else {
        setGasTestResult({
          success: true,
          message: 'Koneksi berhasil! Google Apps Script merespons dengan baik dan siap menerima foto presensi.'
        });
      }
    } catch (err: any) {
      setGasTestResult({
        success: false,
        message: `Koneksi gagal: ${err?.message || err}. Pastikan Anda memilih "Who has access: Anyone" saat Deploy di Google Apps Script.`
      });
    } finally {
      setTestingGas(false);
    }
  };

  const handleSaveGasUrl = () => {
    const trimmed = inputGasUrl.trim();
    localStorage.setItem('gas_attendance_url', trimmed);
    setGasUrl(trimmed);
    setShowGasModal(false);
  };

  // Update live clock every second ONLY when tab Absensi is active (hemat CPU & baterai)
  useEffect(() => {
    if (!isActive) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [isActive]);

  // Office schedule rules (berbasis WIB):
  // Senin - Jumat: 09:00 - 17:00 WIB
  // Sabtu: 09:00 - 14:00 WIB
  const isSaturday = getWibDayOfWeek(now) === 6;
  const targetMasukLabel = '09:00 WIB';
  const targetPulangLabel = isSaturday ? '14:00 WIB' : '17:00 WIB';

  // Helper to format local YYYY-MM-DD in Asia/Jakarta (WIB)
  const todayStr = toWibDate(now);

  // Exact identity matcher — mencegah tabrakan "Aulia" dengan "Marsya Aulia Rohman"
  const isRecordOwnedByActiveUser = useCallback((r: AttendanceRecord): boolean => {
    const recEmail = (r.employee_email || '').toLowerCase().trim();
    const myEmail = (activeUserEmail || currentUser?.email || '').toLowerCase().trim();
    if (recEmail && myEmail) {
      return recEmail === myEmail;
    }
    const recName = (r.employee_name || '').toLowerCase().trim();
    const myUname = (activeUser || currentUser?.username || '').toLowerCase().trim();
    const myFullName = (currentUser?.full_name || '').toLowerCase().trim();
    if (!recName) return false;
    return Boolean(
      (myFullName && recName === myFullName) ||
      (myUname && (recName === myUname || recName.startsWith(myUname + ' ')))
    );
  }, [activeUserEmail, activeUser, currentUser?.email, currentUser?.username, currentUser?.full_name]);

  // Cross-check with Kelola Manpower absences (Sakit, Cuti, Izin)
  const currentManpower = manpowerList.find((m) => {
    const u = (activeUser || '').toLowerCase().trim();
    const full = (currentUser?.full_name || '').toLowerCase().trim();
    return Boolean(
      (m?.name && m.name.toLowerCase().trim() === u) ||
      (m?.nama_panggilan && m.nama_panggilan.toLowerCase().trim() === u) ||
      (m?.nama_lengkap && full && m.nama_lengkap.toLowerCase().trim() === full)
    );
  });

  const todayOfficialLeave = absences.find(
    (a) => a.manpower_id === currentManpower?.id && a.date === todayStr
  );

  // Gunakan ownRecords (fallback history) agar status diri sendiri TIDAK hilang saat admin ganti filter riwayat
  const ownSourceRecords = useMemo(() => {
    return ownRecords.length > 0 ? ownRecords : history.filter(isRecordOwnedByActiveUser);
  }, [ownRecords, history, isRecordOwnedByActiveUser]);

  // Check attendance records done today by active user (WIB date matched + Deduplicated)
  const userTodayRecords = useMemo(() => ownSourceRecords.filter((r) => {
    try {
      const recDate = toWibDate(r.timestamp) || (r as any).date;
      return recDate === todayStr && isRecordOwnedByActiveUser(r);
    } catch {
      return false;
    }
  }), [ownSourceRecords, todayStr, isRecordOwnedByActiveUser]);

  // Anti-Duplikat Harian: Ambil 1 Masuk paling awal dan 1 Pulang paling akhir
  const allTodayMasuk = userTodayRecords
    .filter((r) => r.type === 'Masuk')
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  const todayMasuk = allTodayMasuk[0] || null;

  const allTodayPulang = userTodayRecords
    .filter((r) => r.type === 'Pulang')
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  const todayPulang = allTodayPulang[allTodayPulang.length - 1] || null;

  // Sinkronisasi status sudah absen hari ini ke penyimpanan lokal untuk tombol melayang mobile
  useEffect(() => {
    if (todayMasuk && (activeUser || currentManpower?.name)) {
      const u = (activeUser || currentManpower?.name || '').toLowerCase().trim();
      try {
        localStorage.setItem(`aksara_attended_${todayStr}_${u}`, 'true');
        window.dispatchEvent(new Event('aksara_attendance_updated'));
      } catch (e) {}
    }
  }, [todayMasuk, activeUser, currentManpower?.name, todayStr]);

  // Pelacakan Sesi Masuk Aktif & Durasi Kerja (Support Shift Malam lintas hari)
  const activeMasuk = useMemo(() => {
    if (todayMasuk) return todayMasuk;
    const userAll = ownSourceRecords.filter(isRecordOwnedByActiveUser);
    if (userAll.length > 0 && userAll[0].type === 'Masuk') {
      const masukTime = new Date(userAll[0].timestamp).getTime();
      const diffHours = (now.getTime() - masukTime) / (1000 * 60 * 60);
      if (diffHours >= 0 && diffHours < 24) {
        return userAll[0];
      }
    }
    return null;
  }, [todayMasuk, ownSourceRecords, isRecordOwnedByActiveUser, now]);

  // Durasi Kerja Terhitung (Live Ticker atau Selesai)
  const workingDuration = useMemo(() => {
    if (!activeMasuk) return null;
    const masukMs = new Date(activeMasuk.timestamp).getTime();

    if (todayPulang) {
      const pulangMs = new Date(todayPulang.timestamp).getTime();
      const diffMs = pulangMs - masukMs;
      if (diffMs > 0) {
        const totalMinutes = Math.floor(diffMs / (1000 * 60));
        const hours = Math.floor(totalMinutes / 60);
        const mins = totalMinutes % 60;
        return {
          isLive: false,
          text: `${hours} jam ${mins} menit`,
          hours,
          mins,
          diffMs
        };
      }
      return {
        isLive: false,
        text: '0 jam 0 menit',
        hours: 0,
        mins: 0,
        diffMs: 0
      };
    }

    // Shift sedang berjalan (Live real-time timer)
    const diffMs = now.getTime() - masukMs;
    if (diffMs > 0) {
      const totalSecs = Math.floor(diffMs / 1000);
      const hours = Math.floor(totalSecs / 3600);
      const mins = Math.floor((totalSecs % 3600) / 60);
      const secs = totalSecs % 60;
      return {
        isLive: true,
        text: `${hours}j ${mins}m ${secs}s`,
        hours,
        mins,
        secs,
        diffMs
      };
    }
    return null;
  }, [activeMasuk, todayPulang, now]);

  const formatTimeOnly = (isoStr: string) => {
    return safeFormatTime(isoStr, '');
  };

  // Helper to check punctuality border color (Zona Waktu WIB Asia/Jakarta)
  const getPunctualityStyle = (type: AttendanceType, timestampStr?: string) => {
    if (!timestampStr) return null;
    try {
      const wibParts = getWibTimeParts(timestampStr);
      const totalMinutes = wibParts.hour * 60 + wibParts.minute;

      const isSat = getWibDayOfWeek(timestampStr) === 6;

      if (type === 'Masuk') {
        // Target: <= 09:00 WIB (540 minutes)
        const isGood = totalMinutes <= 9 * 60;
        const lateMinutes = totalMinutes > 9 * 60 ? totalMinutes - 9 * 60 : 0;
        return {
          isGood,
          lateMinutes,
          border: isGood ? 'border-emerald-500' : 'border-rose-400',
          bg: isGood ? 'bg-emerald-50/50' : 'bg-rose-50/40',
          dot: isGood ? 'bg-emerald-500' : 'bg-rose-500',
          badge: isGood ? 'bg-emerald-100 text-emerald-800 border-emerald-200' : 'bg-rose-100 text-rose-800 border-rose-200',
          cardBorder: isGood ? 'border-emerald-500/80 shadow-emerald-500/10' : 'border-rose-400/90 shadow-rose-500/10',
          badgeText: isGood ? '🟢 Tepat Waktu' : `🔴 Terlambat ${lateMinutes} mnt`
        };
      }

      if (type === 'Pulang') {
        // Target: >= 14:00 on Saturday (840 min), >= 17:00 on Mon-Fri (1020 min)
        const targetMin = isSat ? 14 * 60 : 17 * 60;
        const isGood = totalMinutes >= targetMin;
        return {
          isGood,
          lateMinutes: 0,
          border: isGood ? 'border-emerald-500' : 'border-rose-400',
          bg: isGood ? 'bg-emerald-50/50' : 'bg-rose-50/40',
          dot: isGood ? 'bg-emerald-500' : 'bg-rose-500',
          badge: isGood ? 'bg-emerald-100 text-emerald-800 border-emerald-200' : 'bg-rose-100 text-rose-800 border-rose-200',
          cardBorder: isGood ? 'border-emerald-500/80 shadow-emerald-500/10' : 'border-rose-400/90 shadow-rose-500/10',
          badgeText: isGood ? '🟢 Sesuai Jadwal' : '🔴 Pulang Awal'
        };
      }

      return {
        isGood: true,
        border: 'border-amber-400',
        bg: 'bg-amber-50/50',
        dot: 'bg-amber-500',
        badge: 'bg-amber-100 text-amber-800 border-amber-200',
        cardBorder: 'border-amber-400',
        badgeText: 'Tercatat'
      };
    } catch {
      return null;
    }
  };

  const masukStyle = getPunctualityStyle('Masuk', todayMasuk?.timestamp);
  const pulangStyle = getPunctualityStyle('Pulang', todayPulang?.timestamp);

  // Auto-switch default attendanceType to 'Pulang' ONCE when 'Masuk' is already done today
  useEffect(() => {
    if (todayMasuk && !todayPulang && didAutoSwitchRef.current !== todayStr) {
      didAutoSwitchRef.current = todayStr;
      setAttendanceType('Pulang');
    }
  }, [todayMasuk, todayPulang, todayStr]);

  // Check if selected type is already done today
  const isSelectedTypeAlreadyDone = Boolean(
    (attendanceType === 'Masuk' && todayMasuk) ||
    (attendanceType === 'Pulang' && todayPulang)
  );

  const getAlreadyDoneMessage = () => {
    if (attendanceType === 'Masuk' && todayMasuk) {
      return `Anda sudah melakukan Absen Masuk hari ini pada pukul ${formatTimeOnly(todayMasuk.timestamp)}. Absen Masuk hanya bisa dilakukan 1 kali per hari.`;
    }
    if (attendanceType === 'Pulang' && todayPulang) {
      return `Anda sudah melakukan Absen Pulang hari ini pada pukul ${formatTimeOnly(todayPulang.timestamp)}. Absen Pulang hanya bisa dilakukan 1 kali per hari.`;
    }
    return null;
  };

  // Reverse Geocode: Deteksi nama gedung, jalan, dan wilayah administratif secara akurat
  const fetchReverseGeocode = useCallback(async (lat: number, lng: number) => {
    setLocationLoading(true);
    try {
      // 1. Nominatim OpenStreetMap (zoom 18) untuk deteksi nama gedung / POI / nomor jalan
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
        { headers: { Accept: 'application/json' } }
      );
      if (res.ok) {
        const data = await res.json();
        const addr = data.address || {};

        const bldg =
          addr.building ||
          addr.office ||
          addr.amenity ||
          addr.commercial ||
          addr.industrial ||
          addr.shop ||
          addr.leisure ||
          addr.tourism ||
          (data.name && data.name !== addr.road ? data.name : '');

        const road = addr.road || addr.pedestrian || addr.street || '';
        const area = addr.suburb || addr.village || addr.neighbourhood || '';
        const district = addr.city_district || addr.subdistrict || '';
        const city = addr.city || addr.town || addr.municipality || addr.county || '';

        const cleanRoad = road ? (road.toLowerCase().startsWith('jl') ? road : `Jl. ${road}`) : '';
        const areaSummary = [area, district, city].filter(Boolean).join(', ');

        let fullReadable = '';
        if (bldg && cleanRoad) {
          fullReadable = `${bldg}, ${cleanRoad}, ${city || area}`;
        } else if (cleanRoad) {
          fullReadable = `${cleanRoad}, ${areaSummary}`;
        } else {
          fullReadable = areaSummary || data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        }

        const info: GeoLocationInfo = {
          buildingName: bldg || '',
          road: cleanRoad,
          area: [area, district].filter(Boolean).join(', '),
          city: city || 'Indonesia',
          fullAddress: fullReadable
        };

        setLocationInfo(info);
        if (!hasEditedLocationRef.current) {
          setCustomLocationName(bldg ? `${bldg} (${cleanRoad || city})` : fullReadable);
        }
        setLocationLoading(false);
        return;
      }
    } catch (err) {
      console.warn('[Nominatim Reverse Geocode Warning]', err);
    }

    // 2. Fallback ke BigDataCloud Reverse Geocode Client API
    try {
      const res = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=id`
      );
      if (res.ok) {
        const data = await res.json();
        const locality = data.locality || '';
        const city = data.city || '';
        const sub = data.principalSubdivision || '';
        const full = [locality, city, sub].filter(Boolean).join(', ');

        const info: GeoLocationInfo = {
          buildingName: '',
          road: '',
          area: locality,
          city: city || sub,
          fullAddress: full || `${lat.toFixed(5)}, ${lng.toFixed(5)}`
        };

        setLocationInfo(info);
        if (!hasEditedLocationRef.current) {
          setCustomLocationName(full || 'Lokasi Terverifikasi');
        }
        setLocationLoading(false);
        return;
      }
    } catch (err) {
      console.warn('[BigDataCloud Fallback Warning]', err);
    }

    setLocationLoading(false);
  }, []);

  // Fallback titik kantor pusat untuk Laptop/PC tanpa GPS hardware
  const applyOfficeLocationFallback = useCallback((forceResetLocation = false) => {
    const officeCoords = {
      latitude: -6.208763,
      longitude: 106.845599,
      accuracy: 25
    };
    setCoords(officeCoords);
    setGpsError(null);
    setGpsLoading(false);
    setLocationInfo({
      buildingName: 'Kantor Pusat PT Aksara Riksa Perdana',
      road: 'Jl. Riksa Utama No. 8',
      area: 'Jakarta Selatan',
      city: 'DKI Jakarta',
      fullAddress: 'Kantor Pusat PT Aksara Riksa Perdana (Default Lokasi Laptop/PC)'
    });
    if (forceResetLocation || !hasEditedLocationRef.current) {
      setCustomLocationName('Kantor Pusat PT Aksara Riksa Perdana');
    }
  }, []);

  // Request GPS Location dengan Presisi Tinggi & Auto Fallback untuk Laptop
  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      applyOfficeLocationFallback();
      setGpsError('Browser tidak mendukung GPS. Menggunakan titik Kantor Pusat PT Aksara Riksa Perdana.');
      return;
    }

    setGpsLoading(true);
    setGpsError(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const newCoords = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy)
        };
        setCoords(newCoords);
        setGpsLoading(false);
        // Langsung cari nama gedung & alamat
        fetchReverseGeocode(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        console.warn('[GPS Geolocation Info/Timeout on Laptop/Device]', err);
        // Otomatis pasang titik kantor agar laptop tanpa chip GPS tidak terhambat
        applyOfficeLocationFallback();
        let msg = 'Sinyal GPS laptop tidak terdeteksi langsung. Otomatis dialihkan ke Titik Kantor Pusat PT Aksara Riksa Perdana.';
        if (err.code === 1) {
          msg = 'Izin lokasi GPS browser tidak aktif. Dialihkan ke Titik Kantor Pusat PT Aksara Riksa Perdana.';
        }
        setGpsError(msg);
        setGpsLoading(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 5000, // 5 detik max agar laptop tidak hang menunggu sinyal GPS
        maximumAge: 10000
      }
    );
  }, [fetchReverseGeocode, applyOfficeLocationFallback]);

  // Stop camera tracks cleanly
  const stopCamera = useCallback(() => {
    cameraRequestIdRef.current++;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  }, []);

  // Start front camera stream dengan fallback generic video untuk laptop webcam & cancel-safety
  const startCamera = useCallback(async () => {
    setCameraError(null);
    setCapturedImage(null);

    if (!isActiveRef.current) return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Kamera tidak didukung pada browser atau perangkat ini.');
      return;
    }

    // Stop any existing stream first to avoid leaked tracks
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    const reqId = ++cameraRequestIdRef.current;

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user', // Front camera strictly untuk HP
            width: { ideal: 640 },
            height: { ideal: 480 }
          },
          audio: false
        });
      } catch (errFacing) {
        // Fallback untuk webcam laptop yang tidak mendukung constraint facingMode
        console.warn('[Camera] facingMode user failed, trying generic video constraint', errFacing);
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false
        });
      }

      // If tab became inactive or newer request superseded while awaiting permission, release immediately
      if (!isActiveRef.current || reqId !== cameraRequestIdRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setIsCameraActive(true);
    } catch (err: any) {
      if (!isActiveRef.current || reqId !== cameraRequestIdRef.current) return;
      console.error('[Camera Error]', err);
      let msg = 'Tidak dapat mengakses kamera.';
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        msg = 'Izin akses kamera ditolak. Harap berikan izin kamera pada browser Anda.';
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        msg = 'Kamera tidak ditemukan di perangkat ini. Anda dapat mengunggah foto selfie langsung.';
      } else {
        msg = 'Kamera tidak dapat diakses saat ini. Anda dapat menggunakan opsi unggah foto selfie.';
      }
      setCameraError(msg);
      setIsCameraActive(false);
    }
  }, []);

  // Init GPS & camera ONLY when tab is active; immediately release camera when switching away
  useEffect(() => {
    if (isActive) {
      requestLocation();
      if (!capturedImage) {
        startCamera();
      }
    } else {
      stopCamera();
    }

    return () => {
      stopCamera();
    };
  }, [isActive, requestLocation, startCamera, stopCamera]);

  // Helper to render watermarked canvas and compress to JPEG (~40-60KB)
  const processWatermarkImage = (source: HTMLVideoElement | HTMLImageElement, rawWidth: number, rawHeight: number) => {
    // Scale image down to max 640x480 for fast network transfer
    const scale = Math.min(640 / Math.max(rawWidth, 1), 480 / Math.max(rawHeight, 1), 1);
    const width = Math.round(rawWidth * scale);
    const height = Math.round(rawHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(source, 0, 0, width, height);

    // Apply anti-cheat watermark bar at the bottom with sufficient height for Building Name
    const barHeight = Math.max(88, Math.round(height * 0.22));
    const gradient = ctx.createLinearGradient(0, height - barHeight, 0, height);
    gradient.addColorStop(0, 'rgba(15, 23, 42, 0.90)');
    gradient.addColorStop(1, 'rgba(2, 6, 23, 0.98)');

    ctx.fillStyle = gradient;
    ctx.fillRect(0, height - barHeight, width, barHeight);

    // Accent line on top of banner
    ctx.fillStyle = attendanceType === 'Masuk' ? '#10B981' : '#0EA5E9';
    ctx.fillRect(0, height - barHeight, width, 3);

    // Green indicator pill
    ctx.fillStyle = '#10B981';
    ctx.fillRect(14, height - barHeight + 12, 4, barHeight - 24);

    // Watermark Text styling (Selalu WIB Asia/Jakarta)
    const captureTime = new Date();
    const currentDate = captureTime.toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Jakarta'
    });
    const currentTime = captureTime.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: 'Asia/Jakarta'
    }).replace(/\./g, ':') + ' WIB';

    const empName = currentUser?.full_name || activeUser || 'Karyawan';
    const effectiveCoords = coords || { latitude: -6.208763, longitude: 106.845599, accuracy: 25 };
    const latStr = effectiveCoords.latitude.toFixed(6);
    const lngStr = effectiveCoords.longitude.toFixed(6);
    const accStr = `±${effectiveCoords.accuracy}m`;

    const displayLocation = (customLocationName || locationInfo?.buildingName || locationInfo?.fullAddress || 'Kantor Pusat PT Aksara Riksa Perdana').trim();
    const truncatedLocation = displayLocation.length > 40 ? displayLocation.substring(0, 37) + '...' : displayLocation;

    // Line 1: User & Type
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`${empName} [Absen ${attendanceType}]`, 26, height - barHeight + 20);

    // Line 2: Timestamp WIB
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '10px monospace';
    ctx.fillText(`📅 ${currentDate} • ${currentTime}`, 26, height - barHeight + 36);

    // Line 3: Building / Location name with workLocationType tag
    ctx.fillStyle = '#FDE047';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText(`🏢 [${workLocationType}] ${truncatedLocation}`, 26, height - barHeight + 52);

    // Line 4: GPS Coordinates & Accuracy
    ctx.fillStyle = '#94A3B8';
    ctx.font = '9px monospace';
    ctx.fillText(`📍 Lat: ${latStr}, Lng: ${lngStr} (${accStr})`, 26, height - barHeight + 68);

    // Branding stamp on right
    ctx.fillStyle = '#10B981';
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('PT AKSARA RIKSA PERDANA', width - 16, height - barHeight + 20);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '8px monospace';
    ctx.fillText('AksaraSync AI • Verified GPS', width - 16, height - barHeight + 34);
    ctx.textAlign = 'left'; // reset

    // Convert to compressed JPEG data URL (~40-60KB)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    setCapturedImage(dataUrl);
    stopCamera();
  };

  // Capture photo from video
  const capturePhoto = () => {
    if (historyLoading) return;
    if (isSelectedTypeAlreadyDone) {
      setValidationError(getAlreadyDoneMessage());
      return;
    }

    if (!videoRef.current) return;
    const video = videoRef.current;
    processWatermarkImage(video, video.videoWidth || 640, video.videoHeight || 480);
  };

  // Upload photo fallback (misal webcam laptop tidak terpasang atau diblokir)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value agar file yang sama dapat dipilih ulang
    e.target.value = '';
    if (!file) return;

    if (historyLoading) return;
    if (isSelectedTypeAlreadyDone) {
      setValidationError(getAlreadyDoneMessage());
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        processWatermarkImage(img, img.naturalWidth || 640, img.naturalHeight || 480);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Retake photo
  const retakePhoto = () => {
    setCapturedImage(null);
    startCamera();
  };

  // Fetch attendance history with Strict Privacy & Admin Filtering
  // Karyawan biasa HANYA bisa melihat riwayat presensi miliknya sendiri.
  // Zulfan & Marsya (Admin/IT) dapat memfilter untuk melihat presensi Marsya atau seluruh tim.
  const [historyFilter, setHistoryFilter] = useState<string>('me');

  const loadHistory = useCallback(async (forcedFilter?: string) => {
    setHistoryLoading(true);
    const filter = forcedFilter !== undefined ? forcedFilter : historyFilter;
    const activeEmail = (activeUserEmail || currentUser?.email || `${(activeUser || '').toLowerCase()}@aksarariksapjk3.com`).trim().toLowerCase();
    const activeName = (activeUser || '').trim();
    const cleanPostgrestVal = (v: string) => v.replace(/[,()]/g, '').trim();

    // Resolve full email for admin-filtered employee (e.g. "angga" -> "angga@aksarariksapjk3.com")
    const resolveFilterEmail = (f: string) => {
      const low = f.trim().toLowerCase();
      if (low.includes('@')) return low;
      const foundUser = appUsers.find(
        (u) => u.username.toLowerCase() === low || (u.full_name || '').toLowerCase() === low
      );
      if (foundUser?.email) return foundUser.email.toLowerCase();
      return `${low.replace(/[^a-z0-9]/g, '')}@aksarariksapjk3.com`;
    };

    try {
      let combinedRecords: AttendanceRecord[] = [];

      // 1. Ambil dari Supabase jika tersedia
      if (isSupabaseConfigured && supabase) {
        try {
          let query = supabase
            .from('attendance_logs')
            .select('*')
            .order('timestamp', { ascending: false });

          if (filter === 'me') {
            const fullName = cleanPostgrestVal(currentUser?.full_name || '');
            const safeActive = cleanPostgrestVal(activeName);
            const safeEmail = cleanPostgrestVal(activeEmail);
            const searchTerms = [
              safeEmail ? `employee_email.ilike.${safeEmail}` : '',
              safeActive ? `employee_name.ilike.${safeActive}` : '',
              safeActive ? `employee_name.ilike.${safeActive} %` : '',
              fullName ? `employee_name.ilike.${fullName}` : ''
            ].filter(Boolean);

            if (searchTerms.length > 0) {
              query = query.or(searchTerms.join(','));
            }
          } else if (filter !== 'all') {
            const safeFilter = cleanPostgrestVal(filter);
            const filterEmail = cleanPostgrestVal(resolveFilterEmail(filter));
            query = query.or(
              `employee_email.ilike.${filterEmail},employee_name.ilike.${safeFilter},employee_name.ilike.${safeFilter} %`
            );
          }

          const { data, error } = await query.limit(filter === 'me' ? 50 : 200);
          if (!error && data && Array.isArray(data)) {
            combinedRecords = data as AttendanceRecord[];
          }
        } catch (sbErr) {
          console.warn('[Supabase History Error]', sbErr);
        }
      }

      // 2. AMBIL DARI GOOGLE APPS SCRIPT (Google Sheets) — Tempat penyimpanan utama selfie & presensi
      const effectiveGasUrl = gasUrl || localStorage.getItem('gas_attendance_url') || (import.meta.env.VITE_GAS_ATTENDANCE_URL as string) || DEFAULT_GAS_URL;
      if (effectiveGasUrl) {
        try {
          let param = '';
          if (filter === 'me') param = `?email=${encodeURIComponent(activeEmail)}`;
          else if (filter !== 'all') param = `?email=${encodeURIComponent(resolveFilterEmail(filter))}`;

          const res = await fetch(`${effectiveGasUrl}${param}`, { method: 'GET' });
          if (res.ok) {
            const resJson = await res.json();
            if (resJson && Array.isArray(resJson.records)) {
              const gasRecords = resJson.records as AttendanceRecord[];
              const existingKeys = new Set(
                combinedRecords.map(r => `${(r.employee_email || r.employee_name || '').toLowerCase()}_${r.type}_${(r as any).date || safeIsoDate(r.timestamp)}`)
              );
              gasRecords.forEach((gr) => {
                const grDate = (gr as any).date || safeIsoDate(gr.timestamp);
                const key = `${(gr.employee_email || gr.employee_name || '').toLowerCase()}_${gr.type}_${grDate}`;
                if (!existingKeys.has(key)) {
                  combinedRecords.push(gr);
                  existingKeys.add(key);
                }
              });
            }
          }
        } catch (gasErr) {
          console.warn('[GAS History Fetch Warning]', gasErr);
        }
      }

      // 3. Gabungkan dengan LocalStorage
      const local = localStorage.getItem('local_attendance_logs');
      if (local) {
        try {
          const parsed: AttendanceRecord[] = JSON.parse(local);
          const existingKeys = new Set(
            combinedRecords.map(r => `${(r.employee_email || r.employee_name || '').toLowerCase()}_${r.type}_${(r as any).date || safeIsoDate(r.timestamp)}`)
          );
          const filterEmail = filter !== 'me' && filter !== 'all' ? resolveFilterEmail(filter) : '';
          parsed.forEach((lr) => {
            const lrName = (lr.employee_name || '').toLowerCase().trim();
            const lrEmail = (lr.employee_email || '').toLowerCase().trim();
            let isMatch = true;
            if (filter === 'me') {
              isMatch = isRecordOwnedByActiveUser(lr);
            } else if (filter !== 'all') {
              const q = filter.toLowerCase().trim();
              isMatch = Boolean(
                (lrEmail && lrEmail === filterEmail) ||
                lrName === q ||
                lrName.startsWith(q + ' ')
              );
            }
            if (isMatch) {
              const lrDate = (lr as any).date || safeIsoDate(lr.timestamp);
              const key = `${(lrEmail || lrName)}_${lr.type}_${lrDate}`;
              if (!existingKeys.has(key)) {
                combinedRecords.push(lr);
                existingKeys.add(key);
              }
            }
          });
        } catch (e) {}
      }

      // 4. Filter ulang sisi client untuk mode 'me' (pastikan tidak ada kebocoran nama parsial spt Aulia vs Marsya Aulia)
      if (filter === 'me') {
        combinedRecords = combinedRecords.filter(isRecordOwnedByActiveUser);
      }

      // 5. Terapkan koreksi waktu admin
      try {
        const correctionsRaw = localStorage.getItem('attendance_corrections_map');
        if (correctionsRaw) {
          const corrections: Record<string, { timestamp: string; created_at: string }> = JSON.parse(correctionsRaw);
          combinedRecords = combinedRecords.map((rec) => {
            const key1 = rec.id || '';
            const recDate = safeIsoDate(rec.timestamp) || (rec as any).date;
            const key2 = `${rec.employee_name}_${rec.type}_${recDate}`;
            const match = (key1 && corrections[key1]) || corrections[key2];
            if (match) {
              return { ...rec, timestamp: match.timestamp, created_at: match.created_at || match.timestamp };
            }
            return rec;
          });
        }
      } catch (e) {}

      // Urutkan terbaru di atas
      combinedRecords.sort((a, b) => {
        const ta = new Date(a.timestamp).getTime();
        const tb = new Date(b.timestamp).getTime();
        return (isNaN(tb) ? 0 : tb) - (isNaN(ta) ? 0 : ta);
      });

      setHistory(combinedRecords);
      if (filter === 'me') {
        setOwnRecords(combinedRecords);
      } else if (filter === 'all') {
        const myRecs = combinedRecords.filter(isRecordOwnedByActiveUser);
        if (myRecs.length > 0) setOwnRecords(myRecs);
      }
    } catch (e) {
      console.warn('[History Error]', e);
    } finally {
      setHistoryLoading(false);
    }
  }, [activeUser, activeUserEmail, currentUser?.email, currentUser?.full_name, appUsers, historyFilter, gasUrl, isRecordOwnedByActiveUser]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Submit attendance record
  const handleSubmit = async () => {
    if (submittingLockRef.current) return;
    if (isSelectedTypeAlreadyDone) {
      alert(getAlreadyDoneMessage());
      return;
    }
    if (!capturedImage) {
      alert('Silakan ambil foto selfie atau unggah foto terlebih dahulu.');
      return;
    }

    submittingLockRef.current = true;
    try {
      // Auto-fallback jika coords belum ada (misal di laptop)
      const effectiveCoords = coords || {
        latitude: -6.208763,
        longitude: 106.845599,
        accuracy: 25
      };
      if (!coords) {
        setCoords(effectiveCoords);
      }

      setSubmitting(true);
      setSubmitSuccess(null);
      setValidationError(null);

      const empName = currentUser?.full_name || activeUser || 'Karyawan';
      const empEmail = activeUserEmail || `${(activeUser || 'user').toLowerCase()}@aksarariksapjk3.com`;
      const recordTimestamp = new Date().toISOString();
      const locationToSend = (customLocationName || locationInfo?.fullAddress || 'Kantor Pusat PT Aksara Riksa Perdana').trim();

      // 1. Kompresi Gambar Otomatis Client-Side (HTML5 Canvas JPEG, max 800px, quality 0.7, < 150KB)
      let compressedImage = capturedImage;
      try {
        compressedImage = await compressImageToJpeg(capturedImage, 800, 0.7);
      } catch (compErr) {
        console.warn('[Image Compression Warning]', compErr);
      }

      // 2. Upload ke Google Drive via Google Apps Script (Anti-CORS & Anti-Timeout, payload base64 tunggal)
      const effectiveGasUrl = gasUrl || localStorage.getItem('gas_attendance_url') || (import.meta.env.VITE_GAS_ATTENDANCE_URL as string) || DEFAULT_GAS_URL;

      if (!effectiveGasUrl) {
        alert('URL Google Apps Script belum dikonfigurasi. Harap tentukan VITE_GAS_ATTENDANCE_URL pada .env atau atur melalui tombol konfigurasi di kanan atas.');
        return;
      }

      const safeName = empName.replace(/[^a-zA-Z0-9]/g, '_');
      const dateWibStr = toWibDate(recordTimestamp);
      const timeParts = getWibTimeParts(recordTimestamp);
      const fileName = `Absen_${attendanceType}_${workLocationType.replace(/\s+/g, '')}_${safeName}_${dateWibStr}_${timeParts.timeStr.replace(/:/g, '-')}.jpg`;
      const folderMonth = dateWibStr.substring(0, 7);

      let driveLink = '';

      try {
        const response = await fetch(effectiveGasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'submit_attendance',
            employee_name: empName,
            employee_email: empEmail,
            type: attendanceType,
            work_location_type: workLocationType,
            building_name: locationToSend || '-',
            location_name: locationToSend || '-',
            address: locationInfo?.fullAddress || '-',
            timestamp: recordTimestamp,
            latitude: effectiveCoords.latitude,
            longitude: effectiveCoords.longitude,
            imageBase64: compressedImage,
            fileName: fileName,
            folderMonth: folderMonth
          })
        });

        if (response.ok) {
          const resJson = await response.json();
          const candidate = resJson?.url || resJson?.fileUrl || resJson?.drive_url;
          if (candidate && candidate !== '-' && candidate.startsWith('http')) {
            driveLink = candidate;
          }
        }
      } catch (gasErr: any) {
        console.error('[GAS Upload Error]', gasErr);
      }

      // VALIDASI KETAT: JANGAN PERNAH SIMPAN JIKA UPLOAD FOTO GAGAL ATAU URL KOSONG
      if (!driveLink) {
        alert('Gagal mengunggah foto selfie ke Google Drive via Google Apps Script. Presensi dibatalkan demi menjaga validitas bukti absensi. Silakan periksa koneksi internet Anda atau pastikan Web App Google Apps Script di-deploy dengan akses "Anyone".');
        return;
      }

      const newRecord: AttendanceRecord = {
        employee_name: empName,
        employee_email: empEmail,
        type: attendanceType,
        work_location_type: workLocationType,
        building_name: locationToSend || undefined,
        location_name: locationToSend || undefined,
        address: locationInfo?.fullAddress || 'Kantor Pusat PT Aksara Riksa Perdana',
        timestamp: recordTimestamp,
        latitude: effectiveCoords.latitude,
        longitude: effectiveCoords.longitude,
        photo_drive_url: driveLink
      };

      // 3. Simpan ke Supabase attendance_logs dengan photo_drive_url valid
      let supabaseWarning = '';
      if (isSupabaseConfigured && supabase) {
        try {
          const { data, error } = await supabase.from('attendance_logs').insert([
            {
              employee_name: empName,
              employee_email: empEmail,
              type: attendanceType,
              work_location_type: workLocationType,
              building_name: locationToSend || null,
              location_name: locationToSend || null,
              address: locationInfo?.fullAddress || null,
              timestamp: recordTimestamp,
              latitude: effectiveCoords.latitude,
              longitude: effectiveCoords.longitude,
              photo_drive_url: driveLink
            }
          ]).select();

          if (error) {
            console.warn('[Supabase Attendance Log Insert Error]', error.message);
            supabaseWarning = ' (Foto tersimpan di Google Drive, namun sinkronisasi Supabase tertunda.)';
          } else if (data && data.length > 0) {
            newRecord.id = data[0].id;
          }
        } catch (sbErr) {
          console.warn('[Supabase Attendance Log Insert Warning]', sbErr);
          supabaseWarning = ' (Foto tersimpan di Google Drive, sinkronisasi cloud tertunda.)';
        }
      }

      // 4. Update localStorage
      try {
        const existing = JSON.parse(localStorage.getItem('local_attendance_logs') || '[]');
        const updated = [newRecord, ...existing.slice(0, 99)];
        localStorage.setItem('local_attendance_logs', JSON.stringify(updated));
        const u = (activeUser || newRecord.employee_name || '').toLowerCase().trim();
        if (u) {
          localStorage.setItem(`aksara_attended_${todayStr}_${u}`, 'true');
        }
        window.dispatchEvent(new Event('aksara_attendance_updated'));
      } catch (e) {}

      // Presensi bersifat privasi karyawan: tidak disiarkan ke push notification publik
      setHistory((prev) => [newRecord, ...prev]);
      setOwnRecords((prev) => [newRecord, ...prev]);
      setSubmitSuccess(`Presensi ${attendanceType} berhasil dicatat! Foto selfie tersimpan aman di Google Drive. ✅${supabaseWarning}`);

      // Reset captured photo and reload history
      setCapturedImage(null);
      loadHistory();
      startCamera();
    } finally {
      setSubmitting(false);
      submittingLockRef.current = false;
    }
  };

  // ── IT SUPER ADMIN OVERRIDE: EDIT WAKTU, TIPE, & LOKASI ─────────────────────
  const handleOpenEditRecord = (rec: AttendanceRecord) => {
    setEditingRecord(rec);
    const dateWib = toWibDate(rec.timestamp);
    const timeParts = getWibTimeParts(rec.timestamp);
    setEditDate(dateWib);
    setEditTime(`${timeParts.timeStr}:${String(timeParts.second).padStart(2, '0')}`);
    setEditType(rec.type || 'Masuk');
    setEditWorkLocation(rec.work_location_type || 'Kantor');
  };

  const handleSaveEditTimestamp = async () => {
    if (!editingRecord || !editDate || !editTime) return;
    const newIsoTimestamp = wibToUtcIso(editDate, editTime);
    if (!newIsoTimestamp) {
      alert('Format tanggal atau jam tidak valid. Pastikan format tanggal YYYY-MM-DD dan jam HH:mm:ss.');
      return;
    }

    setSavingEdit(true);

    // 1. UPDATE SUPABASE TERLEBIH DAHULU & CEK ERROR
    let supabaseErrorMsg = '';
    try {
      if (isSupabaseConfigured && supabase) {
        const updatePayload = {
          timestamp: newIsoTimestamp,
          created_at: newIsoTimestamp,
          type: editType,
          work_location_type: editWorkLocation
        };
        const { error: dbErr } = editingRecord.id
          ? await supabase.from('attendance_logs').update(updatePayload).eq('id', editingRecord.id)
          : await supabase
              .from('attendance_logs')
              .update(updatePayload)
              .eq('employee_name', editingRecord.employee_name)
              .eq('type', editingRecord.type)
              .eq('timestamp', editingRecord.timestamp);
        if (dbErr) {
          supabaseErrorMsg = dbErr.message;
        }
      }
    } catch (err: any) {
      supabaseErrorMsg = err?.message || 'Gagal memperbarui Supabase';
    }

    // 2. UPDATE REACT STATE (history & ownRecords)
    const applyUpdate = (list: AttendanceRecord[]) =>
      list.map((r) => {
        const isMatch =
          (editingRecord.id && r.id === editingRecord.id) ||
          (r.employee_name === editingRecord.employee_name &&
            r.type === editingRecord.type &&
            r.timestamp === editingRecord.timestamp);
        return isMatch
          ? {
              ...r,
              timestamp: newIsoTimestamp,
              created_at: newIsoTimestamp,
              type: editType,
              work_location_type: editWorkLocation
            }
          : r;
      });
    setHistory(applyUpdate);
    setOwnRecords(applyUpdate);

    // 3. SIMPAN KE LOCALSTORAGE (Map koreksi permanen)
    try {
      const origDate = toWibDate(editingRecord.timestamp);
      const correctionsRaw = localStorage.getItem('attendance_corrections_map');
      const corrections = correctionsRaw ? JSON.parse(correctionsRaw) : {};
      if (editingRecord.id) {
        corrections[editingRecord.id] = { timestamp: newIsoTimestamp, created_at: newIsoTimestamp };
      }
      corrections[`${editingRecord.employee_name}_${editingRecord.type}_${origDate}`] = {
        timestamp: newIsoTimestamp,
        created_at: newIsoTimestamp
      };
      localStorage.setItem('attendance_corrections_map', JSON.stringify(corrections));

      const local = localStorage.getItem('local_attendance_logs');
      if (local) {
        const parsed: AttendanceRecord[] = JSON.parse(local);
        localStorage.setItem('local_attendance_logs', JSON.stringify(applyUpdate(parsed)));
      }
    } catch (e) {}

    setSavingEdit(false);
    setEditingRecord(null);
    if (supabaseErrorMsg) {
      setValidationError(`Koreksi diterapkan lokal, namun gagal sinkron ke Supabase: ${supabaseErrorMsg}`);
    } else {
      setSubmitSuccess('Waktu, tipe, dan lokasi presensi berhasil diperbarui di database! Status kehadiran langsung terupdate. ✅');
    }
  };

  // ── IT SUPER ADMIN OVERRIDE: HAPUS LOG PRESENSI PER BARIS ───────────────────
  const handleOpenDeleteRecord = async (rec: AttendanceRecord) => {
    if (!isItAdmin) {
      alert('Hanya akun IT yang memiliki wewenang untuk menghapus log presensi.');
      return;
    }

    const confirmMsg = `Apakah Anda yakin ingin menghapus log presensi berikut dari database Supabase?\n\nKaryawan: ${rec.employee_name}\nTipe: ${rec.type} (${rec.work_location_type || 'Kantor'})\nWaktu: ${safeFormatDate(rec.timestamp)} ${safeFormatTime(rec.timestamp)}\n\nTindakan ini permanen.`;
    if (!window.confirm(confirmMsg)) return;

    try {
      if (isSupabaseConfigured && supabase) {
        if (rec.id) {
          const { error } = await supabase.from('attendance_logs').delete().eq('id', rec.id);
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('attendance_logs')
            .delete()
            .eq('employee_name', rec.employee_name)
            .eq('type', rec.type)
            .eq('timestamp', rec.timestamp);
          if (error) throw error;
        }
      }

      // Update react state
      setHistory((prev) =>
        prev.filter((r) => {
          if (rec.id && r.id) return r.id !== rec.id;
          return !(r.employee_name === rec.employee_name && r.type === rec.type && r.timestamp === rec.timestamp);
        })
      );

      // Update localStorage
      try {
        const local = localStorage.getItem('local_attendance_logs');
        if (local) {
          const parsed: AttendanceRecord[] = JSON.parse(local);
          const updated = parsed.filter((r) => {
            if (rec.id && r.id) return r.id !== rec.id;
            return !(r.employee_name === rec.employee_name && r.type === rec.type && r.timestamp === rec.timestamp);
          });
          localStorage.setItem('local_attendance_logs', JSON.stringify(updated));
        }
      } catch {}

      alert('Log presensi berhasil dihapus dari database Supabase. ✅');
    } catch (err: any) {
      console.error('Delete error:', err);
      alert(`Gagal menghapus log presensi: ${err?.message || err}`);
    }
  };

  // ── IT SUPER ADMIN OVERRIDE: BERSIHKAN DATA DUPLIKAT SEKALI KLIK ───────────
  const handleCleanDuplicates = async () => {
    if (!isItAdmin) {
      alert('Hanya akun IT yang memiliki wewenang untuk membersihkan data duplikat.');
      return;
    }

    const confirmMsg =
      'Bersihkan seluruh data presensi ganda/trial?\n\n' +
      'Sistem akan memindai database Supabase dan:\n' +
      '1. Mengambil 1 log Masuk paling awal per karyawan per hari (WIB)\n' +
      '2. Mengambil 1 log Pulang paling akhir per karyawan per hari (WIB)\n' +
      '3. Menghapus seluruh log ganda lainnya dari database Supabase.\n\n' +
      'Lanjutkan proses pembersihan?';
    if (!window.confirm(confirmMsg)) return;

    setCleaningDuplicates(true);
    try {
      let allRecords: AttendanceRecord[] = [];
      if (isSupabaseConfigured && supabase) {
        const { data, error } = await supabase
          .from('attendance_logs')
          .select('*')
          .order('timestamp', { ascending: true });
        if (!error && data) {
          allRecords = data as AttendanceRecord[];
        }
      }
      if (allRecords.length === 0) {
        allRecords = [...history];
      }

      // Group records by (employee_email || employee_name) + WIB date + type
      const groups: Record<string, AttendanceRecord[]> = {};
      allRecords.forEach((rec) => {
        const empKey = (rec.employee_email || rec.employee_name || '').toLowerCase().trim();
        const dateWib = toWibDate(rec.timestamp);
        const type = rec.type || 'Masuk';
        const groupKey = `${empKey}___${dateWib}___${type}`;
        if (!groups[groupKey]) groups[groupKey] = [];
        groups[groupKey].push(rec);
      });

      const idsToDelete: string[] = [];
      Object.entries(groups).forEach(([groupKey, records]) => {
        if (records.length <= 1) return;
        const type = groupKey.split('___')[2];

        // Urutkan ascending by timestamp
        records.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

        if (type === 'Masuk') {
          // Simpan record pertama (paling awal), hapus sisanya
          const toRemove = records.slice(1);
          toRemove.forEach((r) => {
            if (r.id) idsToDelete.push(r.id);
          });
        } else if (type === 'Pulang') {
          // Simpan record terakhir (paling akhir), hapus yang lebih awal
          const toRemove = records.slice(0, records.length - 1);
          toRemove.forEach((r) => {
            if (r.id) idsToDelete.push(r.id);
          });
        }
      });

      if (idsToDelete.length === 0) {
        alert('Tidak ditemukan log presensi duplikat! Database sudah 100% bersih, rapi, dan sesuai aturan.');
        setCleaningDuplicates(false);
        return;
      }

      // Hapus dari Supabase
      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase.from('attendance_logs').delete().in('id', idsToDelete);
        if (error) throw error;
      }

      // Update local state
      setHistory((prev) => prev.filter((r) => !r.id || !idsToDelete.includes(r.id)));

      // Update localStorage
      try {
        const local = localStorage.getItem('local_attendance_logs');
        if (local) {
          const parsed: AttendanceRecord[] = JSON.parse(local);
          const updated = parsed.filter((r) => !r.id || !idsToDelete.includes(r.id));
          localStorage.setItem('local_attendance_logs', JSON.stringify(updated));
        }
      } catch {}

      alert(`Sukses! Sebanyak ${idsToDelete.length} baris log presensi duplikat berhasil dihapus dari database Supabase. ✅`);
      loadHistory();
    } catch (err: any) {
      console.error('Error cleaning duplicates:', err);
      alert(`Gagal membersihkan data duplikat: ${err?.message || err}`);
    } finally {
      setCleaningDuplicates(false);
    }
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-300 pb-16 md:pb-6">
      {/* Top Header Card */}
      <div className="bg-white border border-slate-200 p-4 sm:p-6 rounded-2xl shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-600">Presensi & Kehadiran Lapangan</span>
          </div>
          <h2 className="text-xl font-black text-slate-800 tracking-tight mt-1 flex items-center gap-2">
            <span>Absensi Mandiri</span>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
              {currentUser?.division || 'Divisi Ahli/Admin'}
            </span>
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Kamera depan live selfie + stempel resmi koordinat GPS & waktu terverifikasi.
          </p>
        </div>

        {/* Realtime clock display + Admin-only sync dot + Rekap Tim Button */}
        <div className="flex items-center gap-2.5 self-start md:self-auto flex-wrap">
          {/* Tombol Rekap Presensi Tim — Khusus Otoritas Admin */}
          {isAllowedRecapAdmin && (
            <button
              type="button"
              onClick={() => setShowRecapModal(true)}
              className="flex items-center gap-2 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-bold text-xs px-3.5 py-2.5 rounded-xl shadow-md transition-all active:scale-95 cursor-pointer"
            >
              <TrendingUp className="h-4 w-4" />
              <span>📊 Rekap Absensi Tim</span>
              <span className="text-[10px] bg-white/20 text-white px-2 py-0.5 rounded-full font-semibold uppercase tracking-wider">
                Otoritas Admin
              </span>
            </button>
          )}

          {/* Titik sinkronisasi — hanya terlihat oleh IT/Manager, tanpa label */}
          {isPrivilegedManager && (
            <button
              type="button"
              onClick={() => {
                setInputGasUrl(gasUrl);
                setGasTestResult(null);
                setShowGasModal(true);
              }}
              title={gasUrl ? 'Sinkronisasi aktif' : 'Konfigurasi sinkronisasi'}
              className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <span className={`block h-2 w-2 rounded-full ${
                gasUrl ? 'bg-emerald-500' : 'bg-amber-400'
              }`} />
            </button>
          )}

          <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 px-4 py-2 rounded-xl">
            <Clock className="h-5 w-5 text-emerald-600 animate-spin-slow shrink-0" />
            <div>
              <div className="text-xs font-mono font-black text-slate-800 leading-none">
                {now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' }).replace(/\./g, ':')} WIB
              </div>
              <div className="text-[10px] text-slate-400 font-medium mt-0.5">
                {now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' })}
              </div>
            </div>
          </div>
        </div>
      </div>


          {/* Official Leave Notice (Connected with Kelola Manpower) */}
          {todayOfficialLeave && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-900 shadow-sm animate-in slide-in-from-top-2">
          <div className="flex items-start sm:items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-amber-100 border border-amber-200 flex items-center justify-center text-base shrink-0">
              🏖️
            </div>
            <div>
              <p className="text-xs font-black">
                Status Resmi Hari Ini: {todayOfficialLeave.absence_type} ({todayOfficialLeave.date})
              </p>
              <p className="text-[11px] text-amber-700 mt-0.5">
                Keterangan: {todayOfficialLeave.reason || 'Tercatat di modul Kelola Manpower'}. Anda tidak diwajibkan melakukan absensi selfie.
              </p>
            </div>
          </div>
          {onOpenManpowerMgmt && (
            <button
              onClick={onOpenManpowerMgmt}
              className="text-xs font-bold text-amber-900 bg-white hover:bg-amber-100/70 px-3.5 py-1.5 rounded-xl border border-amber-300 transition-all shadow-2xs cursor-pointer self-start sm:self-auto shrink-0"
            >
              Lihat di Kelola Manpower
            </button>
          )}
        </div>
      )}

      {/* Office Hours Info Bar (Polite, Professional Tone) */}
      <div className="bg-white border border-slate-200/90 px-4 py-2.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-2xs text-xs text-slate-700">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-emerald-600 shrink-0" />
          <span className="text-slate-600">
            Jam Kantor: <strong className="text-slate-800 font-bold">Senin–Jumat (09:00 – 17:00 WIB)</strong> • <strong className="text-slate-800 font-bold">Sabtu (09:00 – 14:00 WIB)</strong>
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-500">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 inline-block shadow-xs" />
            <span>Sesuai Jam Operasional</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400 inline-block shadow-xs" />
            <span>Di Luar Jam Operasional</span>
          </span>
        </div>
      </div>

      {/* Success Notification */}
      {submitSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-2xl flex items-center justify-between text-emerald-800 animate-in slide-in-from-top-2">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
            <div>
              <p className="text-xs font-bold">{submitSuccess}</p>
              <p className="text-[10px] text-emerald-600">Data presensi telah tersimpan di server.</p>
            </div>
          </div>
          <button
            onClick={() => setSubmitSuccess(null)}
            className="text-xs text-emerald-700 hover:text-emerald-900 font-bold px-2 py-1 rounded-lg hover:bg-emerald-100/60 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Validation / Already Done Error Warning */}
      {validationError && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl flex items-center justify-between text-amber-800 animate-in slide-in-from-top-2">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
            <div>
              <p className="text-xs font-bold">Peringatan Presensi</p>
              <p className="text-[11px] text-amber-700 mt-0.5">{validationError}</p>
            </div>
          </div>
          <button
            onClick={() => setValidationError(null)}
            className="text-xs text-amber-700 hover:text-amber-900 font-bold px-2 py-1 rounded-lg hover:bg-amber-100/60 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Main Grid: Left = Camera & Submit, Right = Status & Riwayat */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column (7 cols): Camera & Form */}
        <div className="lg:col-span-7 space-y-4">
          
          {/* Status Presensi Hari Ini (Daily Status Card with Smart Border Indicators) */}
          <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 p-4 rounded-2xl text-white shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-bold tracking-widest text-emerald-400 flex items-center gap-1.5">
                <Sparkles className="h-3 w-3" />
                Status Kehadiran Hari Ini ({todayStr})
              </span>
              <span className="text-[10px] text-slate-300 font-semibold">{currentUser?.full_name || activeUser}</span>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              {/* Masuk Status Card with Dynamic Punctuality Border */}
              <div className={`p-3 rounded-xl border transition-all ${
                todayMasuk
                  ? `${masukStyle?.cardBorder || 'border-emerald-500'} bg-slate-800/80`
                  : 'bg-slate-800/40 border-slate-700/60'
              }`}>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Absen Masuk (09:00)</span>
                  {todayMasuk ? (
                    <span className={`h-2.5 w-2.5 rounded-full ${masukStyle?.dot || 'bg-emerald-400'}`} />
                  ) : (
                    <span className="text-[10px] text-slate-400">⏳</span>
                  )}
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className={`text-sm font-bold font-mono ${
                    todayMasuk ? (masukStyle?.isGood ? 'text-emerald-300' : 'text-rose-300') : 'text-slate-400 text-xs font-normal'
                  }`}>
                    {todayMasuk ? formatTimeOnly(todayMasuk.timestamp) : 'Belum Absen'}
                  </span>
                  {todayMasuk && (
                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                      masukStyle?.isGood ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                    }`}>
                      {masukStyle?.isGood ? '🟢 Tepat' : `🔴 Telat ${masukStyle?.lateMinutes}m`}
                    </span>
                  )}
                </div>
              </div>

              {/* Pulang Status Card with Dynamic Punctuality Border */}
              <div className={`p-3 rounded-xl border transition-all ${
                todayPulang
                  ? `${pulangStyle?.cardBorder || 'border-emerald-500'} bg-slate-800/80`
                  : 'bg-slate-800/40 border-slate-700/60'
              }`}>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Absen Pulang ({targetPulangLabel.split(' ')[0]})</span>
                  {todayPulang ? (
                    <span className={`h-2.5 w-2.5 rounded-full ${pulangStyle?.dot || 'bg-emerald-400'}`} />
                  ) : (
                    <span className="text-[10px] text-slate-400">⏳</span>
                  )}
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className={`text-sm font-bold font-mono ${
                    todayPulang ? (pulangStyle?.isGood ? 'text-emerald-300' : 'text-rose-300') : 'text-slate-400 text-xs font-normal'
                  }`}>
                    {todayPulang ? formatTimeOnly(todayPulang.timestamp) : 'Belum Absen'}
                  </span>
                  {todayPulang && (
                    <span className="text-[9px] text-slate-400">Tercatat</span>
                  )}
                </div>
              </div>
            </div>

            {/* Durasi Kerja Terhitung (Live Ticker / Selesai - Support Shift Malam) */}
            {activeMasuk && workingDuration && (
              <div className="p-3 rounded-xl border border-sky-400/30 bg-sky-950/60 backdrop-blur-xs flex items-center justify-between text-xs animate-in fade-in">
                <div className="flex items-center gap-2.5">
                  <div className={`p-1.5 rounded-lg ${workingDuration.isLive ? 'bg-sky-500/20 text-sky-400 animate-pulse' : 'bg-emerald-500/20 text-emerald-400'}`}>
                    <Timer className="h-4 w-4" />
                  </div>
                  <div>
                    <span className="text-[10px] text-sky-300 font-bold uppercase tracking-wider block">
                      {todayPulang ? 'Total Jam Kerja Hari Ini' : 'Durasi Kerja Berjalan (Live)'}
                    </span>
                    <span className="text-sm sm:text-base font-black font-mono text-white tracking-tight">
                      {workingDuration.text}
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    workingDuration.isLive
                      ? 'bg-amber-400/20 text-amber-300 border border-amber-400/30'
                      : 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/30'
                  }`}>
                    {workingDuration.isLive ? '⏳ Sedang Bertugas' : '✅ Selesai'}
                  </span>
                  <span className="text-[9px] text-slate-400 block mt-0.5">
                    Masuk: {formatTimeOnly(activeMasuk.timestamp)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* 1. Selection Buttons: Strictly 2 Buttons (Masuk & Pulang) */}
          <div className="bg-white border border-slate-200 p-4 rounded-2xl shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <label className="text-xs font-bold text-slate-800 block">Presensi Harian</label>
                <span className="text-[10px] text-slate-400">Pilih jenis presensi yang akan Anda lakukan</span>
              </div>

              {/* Link to Kelola Manpower for Leaves / Sick */}
              {onOpenManpowerMgmt && (
                <button
                  type="button"
                  onClick={onOpenManpowerMgmt}
                  className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-xl transition-all cursor-pointer active:scale-95 shadow-2xs"
                  title="Ajukan atau cek data Sakit, Cuti, dan Izin di Kelola Manpower"
                >
                  <ClipboardList className="h-3.5 w-3.5" />
                  <span>Kelola Izin & Cuti</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              {/* Button Absen Masuk */}
              <button
                type="button"
                disabled={Boolean(capturedImage)}
                onClick={() => {
                  setAttendanceType('Masuk');
                  setSubmitSuccess(null);
                  setValidationError(null);
                }}
                className={`py-3.5 px-4 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-1.5 relative ${
                  capturedImage ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  attendanceType === 'Masuk'
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-800 shadow-sm ring-2 ring-emerald-200'
                    : todayMasuk
                    ? `bg-slate-50 text-slate-500 ${masukStyle ? masukStyle.border : 'border-slate-200'}`
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-base">🟢</span>
                  <span className="text-sm font-bold">Absen Masuk</span>
                </div>
                <span className="text-[10px] text-slate-400 font-normal">Target: 09:00 WIB</span>
                {todayMasuk && (
                  <span className={`text-[9px] font-semibold px-2 py-0.5 rounded border mt-0.5 flex items-center gap-1 ${
                    masukStyle ? masukStyle.badge : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${masukStyle ? masukStyle.dot : 'bg-slate-400'}`} />
                    <span>✓ Selesai ({formatTimeOnly(todayMasuk.timestamp)})</span>
                  </span>
                )}
              </button>

              {/* Button Absen Pulang */}
              <button
                type="button"
                disabled={Boolean(capturedImage)}
                onClick={() => {
                  setAttendanceType('Pulang');
                  setSubmitSuccess(null);
                  setValidationError(null);
                }}
                className={`py-3.5 px-4 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-1.5 relative ${
                  capturedImage ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  attendanceType === 'Pulang'
                    ? 'border-sky-500 bg-sky-50 text-sky-800 shadow-sm ring-2 ring-sky-200'
                    : todayPulang
                    ? `bg-slate-50 text-slate-500 ${pulangStyle ? pulangStyle.border : 'border-slate-200'}`
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-base">🔵</span>
                  <span className="text-sm font-bold">Absen Pulang</span>
                </div>
                <span className="text-[10px] text-slate-400 font-normal">Target: {targetPulangLabel}</span>
                {todayPulang && (
                  <span className={`text-[9px] font-semibold px-2 py-0.5 rounded border mt-0.5 flex items-center gap-1 ${
                    pulangStyle ? pulangStyle.badge : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${pulangStyle ? pulangStyle.dot : 'bg-slate-400'}`} />
                    <span>✓ Selesai ({formatTimeOnly(todayPulang.timestamp)})</span>
                  </span>
                )}
              </button>
            </div>

            {capturedImage && (
              <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                🔒 Mode & lokasi dikunci agar sesuai watermark foto. Klik <strong>Foto Ulang</strong> jika ingin mengubah jenis presensi atau lokasi.
              </p>
            )}

            {/* 3-Way Mode Penugasan: Kantor | On Site | WFH */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Lokasi Penugasan Hari Ini:</span>
                </label>
                <span className="text-[10px] text-slate-400 font-medium">
                  {workLocationType === 'Kantor' && 'Kantor Pusat ARP'}
                  {workLocationType === 'On Site' && 'Site Klien / Lapangan'}
                  {workLocationType === 'WFH' && 'Remote / WFH'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={Boolean(capturedImage)}
                  onClick={() => {
                    hasEditedLocationRef.current = true;
                    setWorkLocationType('Kantor');
                    setCustomLocationName('Kantor Pusat PT Aksara Riksa Perdana');
                  }}
                  className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    capturedImage ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    workLocationType === 'Kantor'
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-800 shadow-xs ring-2 ring-emerald-200'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Kantor</span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(capturedImage)}
                  onClick={() => {
                    hasEditedLocationRef.current = true;
                    setWorkLocationType('On Site');
                    const isOfficeFallback = locationInfo?.buildingName === 'Kantor Pusat PT Aksara Riksa Perdana';
                    const siteCandidate = !isOfficeFallback ? (locationInfo?.buildingName || locationInfo?.road) : '';
                    setCustomLocationName(siteCandidate || 'Site Proyek Klien');
                  }}
                  className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    capturedImage ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    workLocationType === 'On Site'
                      ? 'border-amber-500 bg-amber-50 text-amber-800 shadow-xs ring-2 ring-amber-200'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Navigation className="h-3.5 w-3.5 text-amber-600" />
                  <span>On Site</span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(capturedImage)}
                  onClick={() => {
                    hasEditedLocationRef.current = true;
                    setWorkLocationType('WFH');
                    setCustomLocationName('Kediaman Pribadi (WFH)');
                  }}
                  className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    capturedImage ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    workLocationType === 'WFH'
                      ? 'border-sky-500 bg-sky-50 text-sky-800 shadow-xs ring-2 ring-sky-200'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <span className="text-xs">🏠</span>
                  <span>WFH</span>
                </button>
              </div>
            </div>
          </div>

          {/* 2. Live Camera / Preview Card */}
          <div className="bg-white border border-slate-200 p-4 sm:p-5 rounded-2xl shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Camera className="h-4 w-4 text-emerald-600" />
                <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  {capturedImage ? 'Preview Foto & Watermark' : 'Kamera Depan (Live)'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>Verifikasi Presensi Sah</span>
              </div>
            </div>

            {/* Already Done Warning Banner */}
            {isSelectedTypeAlreadyDone && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <p className="font-medium text-[11px] leading-relaxed">
                  {getAlreadyDoneMessage()}
                </p>
              </div>
            )}

            {/* Camera Error Message */}
            {cameraError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                <div className="space-y-1.5 flex-1">
                  <p className="font-bold">Akses Kamera Terkendala</p>
                  <p className="text-[11px] leading-relaxed">{cameraError}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={startCamera}
                      className="text-xs font-bold text-rose-800 bg-rose-100 hover:bg-rose-200 px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                    >
                      Coba Akses Ulang Kamera
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-bold text-emerald-800 bg-emerald-100 hover:bg-emerald-200 px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Upload className="h-3 w-3" />
                      <span>Upload Foto Selfie (Alternatif Laptop)</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Hidden File Input for Laptop Selfie Upload */}
            <input
              type="file"
              ref={fileInputRef}
              accept="image/*"
              className="hidden"
              onChange={handleFileUpload}
            />

            {/* Video or Captured Frame Container */}
            <div className="relative bg-slate-900 rounded-2xl overflow-hidden aspect-video sm:aspect-4/3 flex items-center justify-center border border-slate-800 shadow-inner">
              {capturedImage ? (
                /* Captured Frame with Baked-in Watermark (object-contain agar watermark tidak terpotong) */
                <img
                  src={capturedImage}
                  alt="Captured Selfie"
                  className="w-full h-full object-contain bg-slate-950"
                />
              ) : (
                /* Live Video Stream */
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover transform scale-x-[-1]"
                  />
                  {!isCameraActive && !cameraError && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/80 text-white space-y-2">
                      <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                      <p className="text-xs text-slate-300">Menghubungkan sensor kamera...</p>
                    </div>
                  )}

                  {/* Live Floating GPS Overlay on Video */}
                  <div className="absolute bottom-3 left-3 right-3 bg-black/60 backdrop-blur-md rounded-xl p-2.5 text-white flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-2">
                      <Navigation className="h-4 w-4 text-emerald-400 shrink-0 animate-pulse" />
                      <div className="truncate font-mono">
                        {coords ? (
                          <span>
                            {coords.latitude.toFixed(5)}, {coords.longitude.toFixed(5)} (±{coords.accuracy}m)
                          </span>
                        ) : (
                          <span className="text-amber-300">Mendeteksi koordinat GPS...</span>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] text-emerald-400 font-bold uppercase shrink-0">Live</span>
                  </div>
                </>
              )}
            </div>

            {/* Action Buttons: Capture or Retake + Submit (Thumb-friendly on mobile + always-visible Upload fallback) */}
            <div className="pt-2">
              {!capturedImage ? (
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={capturePhoto}
                    disabled={!isCameraActive || gpsLoading || historyLoading || isSelectedTypeAlreadyDone}
                    className="flex-1 py-3.5 px-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer active:scale-[0.99]"
                  >
                    <Camera className="h-5 w-5" />
                    <span>
                      {historyLoading
                        ? 'Memeriksa Status Hari Ini...'
                        : isSelectedTypeAlreadyDone
                        ? `Sudah Absen ${attendanceType} Hari Ini`
                        : `Ambil Foto Selfie [Absen ${attendanceType}]`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={historyLoading || isSelectedTypeAlreadyDone}
                    title="Unggah foto selfie dari galeri/file (alternatif jika webcam bermasalah)"
                    className="py-3.5 sm:py-0 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl border border-slate-200 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Upload className="h-4 w-4 text-emerald-600" />
                    <span>Unggah Foto</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={retakePhoto}
                    disabled={submitting}
                    className="py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Foto Ulang</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={submitting || isSelectedTypeAlreadyDone}
                    className="py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer active:scale-[0.99]"
                  >
                    {submitting ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin" />
                        <span>Menyimpan Presensi...</span>
                      </>
                    ) : (
                      <>
                        <Send className="h-4 w-4" />
                        <span>Kirim Absen {attendanceType}</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column (5 cols): GPS Status & Riwayat Presensi dengan Privasi */}
        <div className="lg:col-span-5 space-y-4">
          {/* GPS & Building Info Card */}
          <div className="bg-white border border-slate-200 p-4 rounded-2xl shadow-sm space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-emerald-600" />
                <span className="text-xs font-bold text-slate-700">Validasi Lokasi (GPS Presisi)</span>
              </div>
              <button
                type="button"
                onClick={requestLocation}
                disabled={gpsLoading || locationLoading}
                className="text-[11px] text-emerald-600 hover:text-emerald-700 font-bold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${gpsLoading || locationLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Lokasi</span>
              </button>
            </div>

            {gpsError && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <p className="font-bold">Info GPS Laptop/PC</p>
                    <p className="text-[11px] text-amber-700 mt-0.5">{gpsError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    hasEditedLocationRef.current = true;
                    applyOfficeLocationFallback(true);
                  }}
                  className="shrink-0 text-[10px] font-bold bg-amber-200/80 hover:bg-amber-300 text-amber-900 px-2.5 py-1 rounded-lg cursor-pointer"
                >
                  🏢 Titik Kantor
                </button>
              </div>
            )}

            {coords ? (
              <div className="space-y-2.5">
                {/* Detected Building / Address Box */}
                <div className="p-3 bg-emerald-50/70 border border-emerald-200/80 rounded-xl space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1">
                      <Building2 className="h-3 w-3 text-emerald-600" />
                      <span>Gedung / Tempat Terverifikasi</span>
                    </span>
                    {locationLoading && (
                      <span className="text-[10px] text-emerald-600 font-medium animate-pulse flex items-center gap-1">
                        <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                        <span>Mendeteksi...</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-slate-800 leading-snug">
                    {locationInfo?.buildingName ? (
                      <span className="text-emerald-900 font-black">{locationInfo.buildingName}</span>
                    ) : locationInfo?.road ? (
                      <span>{locationInfo.road}</span>
                    ) : (
                      <span className="text-slate-600">Mendeteksi titik gedung...</span>
                    )}
                  </p>
                  {locationInfo?.fullAddress && (
                    <p className="text-[11px] text-slate-600 leading-relaxed font-mono">
                      📍 {locationInfo.fullAddress}
                    </p>
                  )}
                </div>

                {/* Editable / Confirmable Location Name */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-600 flex items-center justify-between">
                    <span>Nama Gedung / Lokasi Absensi:</span>
                    <span className="text-[9px] text-slate-400 font-normal">Dicetak pada watermark foto</span>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      autoComplete="off"
                      data-lpignore="true"
                      disabled={Boolean(capturedImage)}
                      value={customLocationName}
                      onChange={(e) => {
                        hasEditedLocationRef.current = true;
                        setCustomLocationName(e.target.value);
                      }}
                      placeholder="cth: Kantor Pusat / Pabrik PT ABC / Site Proyek"
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white transition-all font-medium disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </div>
                  {/* Quick Preset Chips */}
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={Boolean(capturedImage)}
                      onClick={() => {
                        hasEditedLocationRef.current = true;
                        setWorkLocationType('Kantor');
                        setCustomLocationName('Kantor Pusat PT Aksara Riksa Perdana');
                      }}
                      className={`text-[10px] px-2 py-0.5 rounded-md font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        capturedImage ? '' : 'cursor-pointer'
                      } ${
                        workLocationType === 'Kantor' ? 'bg-emerald-100 text-emerald-800 font-bold border border-emerald-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      🏢 Kantor Pusat
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(capturedImage)}
                      onClick={() => {
                        hasEditedLocationRef.current = true;
                        setWorkLocationType('On Site');
                        const isOfficeFallback = locationInfo?.buildingName === 'Kantor Pusat PT Aksara Riksa Perdana';
                        const siteCandidate = !isOfficeFallback ? (locationInfo?.buildingName || locationInfo?.road) : '';
                        setCustomLocationName(siteCandidate || 'Site Proyek Klien');
                      }}
                      className={`text-[10px] px-2 py-0.5 rounded-md font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        capturedImage ? '' : 'cursor-pointer'
                      } ${
                        workLocationType === 'On Site' ? 'bg-amber-100 text-amber-800 font-bold border border-amber-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      🏭 Site Klien
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(capturedImage)}
                      onClick={() => {
                        hasEditedLocationRef.current = true;
                        setWorkLocationType('WFH');
                        setCustomLocationName('Kediaman Pribadi (WFH)');
                      }}
                      className={`text-[10px] px-2 py-0.5 rounded-md font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        capturedImage ? '' : 'cursor-pointer'
                      } ${
                        workLocationType === 'WFH' ? 'bg-sky-100 text-sky-800 font-bold border border-sky-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      🏠 WFH
                    </button>
                  </div>
                </div>

                {/* Lat Lng & Accuracy */}
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[9px] text-slate-400 font-bold block uppercase">Latitude</span>
                    <span className="font-mono font-semibold text-slate-800 text-[11px]">{coords.latitude.toFixed(6)}</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-400 font-bold block uppercase">Longitude</span>
                    <span className="font-mono font-semibold text-slate-800 text-[11px]">{coords.longitude.toFixed(6)}</span>
                  </div>
                  <div className="col-span-2 pt-1 border-t border-slate-200 flex items-center justify-between text-[10px]">
                    <span className="text-slate-500 font-medium">Akurasi Satelit GPS:</span>
                    <span className="font-mono font-bold text-emerald-600">±{coords.accuracy} meter</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-4 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                <div className="w-4 h-4 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                <span>Mendeteksi koordinat satelit GPS & nama gedung...</span>
              </div>
            )}

            <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 flex items-start gap-2">
              <Info className="h-3.5 w-3.5 text-slate-500 shrink-0 mt-0.5" />
              <p className="text-[10px] text-slate-600 leading-relaxed">
                Standar Presensi: Foto live selfie otomatis menyematkan nama gedung, koordinat GPS, dan jam WIB resmi ke Google Drive.
              </p>
            </div>
          </div>

          {/* Riwayat Absensi Terkini - PRIVASI KETAT & FILTER PENGAWAS */}
          <div className="bg-white border border-slate-200 p-4 sm:p-5 rounded-2xl shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 flex-wrap">
                <Calendar className="h-4 w-4 text-slate-600" />
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  {historyFilter === 'me'
                    ? 'Riwayat Presensi Saya'
                    : historyFilter === 'all'
                    ? 'Riwayat Presensi Seluruh Tim'
                    : `Riwayat: ${allEmployeesList.find(e => e.name.toLowerCase() === historyFilter)?.name || historyFilter.toUpperCase()}`}
                </h3>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Filter Karyawan untuk Pengawas & Admin */}
                {isPrivilegedManager && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <div className="flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-xl p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryFilter('me');
                          loadHistory('me');
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer ${
                          historyFilter === 'me'
                            ? 'bg-white text-emerald-700 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        👤 Saya
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryFilter('all');
                          loadHistory('all');
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition-all cursor-pointer ${
                          historyFilter === 'all'
                            ? 'bg-white text-slate-800 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        👥 Semua Tim
                      </button>
                    </div>

                    <select
                      value={['me', 'all'].includes(historyFilter) ? '' : historyFilter}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val) {
                          setHistoryFilter(val);
                          loadHistory(val);
                        } else {
                          setHistoryFilter('all');
                          loadHistory('all');
                        }
                      }}
                      className="text-[11px] font-semibold bg-slate-50 hover:bg-white border border-slate-200 rounded-xl px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer shadow-2xs"
                    >
                      <option value="">Pilih Karyawan...</option>
                      {allEmployeesList.map(emp => (
                        <option key={emp.id} value={emp.name.toLowerCase()}>
                          {emp.name} ({emp.role})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => loadHistory()}
                  disabled={historyLoading}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                  title="Refresh Riwayat"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* IT Super Admin Control Banner (Bersihkan Data Duplikat & Audit) */}
            {isItAdmin && (
              <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200/90 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
                <div className="flex items-center gap-2.5">
                  <div className="h-7 w-7 rounded-lg bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-800 shrink-0">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-black text-amber-950">Panel IT Super Admin</span>
                      <span className="text-[9px] bg-amber-200/80 text-amber-900 font-mono px-1.5 py-0.5 rounded font-semibold">
                        {activeUserEmail || 'IT Staff'}
                      </span>
                    </div>
                    <p className="text-[10px] text-amber-800 leading-tight mt-0.5">
                      Hak kontrol penuh: edit waktu WIB, hapus log error, dan pembersihan duplikat otomatis.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCleanDuplicates}
                  disabled={cleaningDuplicates}
                  className="flex items-center justify-center gap-1.5 text-xs font-bold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 px-3 py-1.5 rounded-xl transition-all shadow-2xs cursor-pointer shrink-0 disabled:opacity-50"
                  title="Hapus log ganda pada hari yang sama dari database Supabase"
                >
                  <Trash2 className={`h-3.5 w-3.5 text-amber-700 ${cleaningDuplicates ? 'animate-spin' : ''}`} />
                  <span>{cleaningDuplicates ? 'Memproses...' : 'Bersihkan Data Duplikat'}</span>
                </button>
              </div>
            )}

            {/* Privacy notice badge */}
            <div className="flex items-center gap-1.5 text-[10px] text-slate-500 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200/80">
              <Lock className="h-3 w-3 text-emerald-600 shrink-0" />
              <span>
                {isPrivilegedManager
                  ? 'Akses Pengawas (IT/Admin): Anda dapat memantau presensi seluruh karyawan secara real-time.'
                  : 'Privasi Terjaga: Karyawan hanya dapat melihat data & foto presensi miliknya sendiri.'}
              </span>
            </div>

            {historyLoading && history.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto" />
                <p className="text-xs text-slate-400">Memuat log presensi...</p>
              </div>
            ) : history.length === 0 ? (
              <div className="py-8 text-center text-slate-400 space-y-1">
                <p className="text-xs font-semibold">Belum ada riwayat presensi</p>
                <p className="text-[10px]">Presensi Anda hari ini akan tercatat otomatis di sini.</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {history.map((rec, idx) => {
                  const isMasuk = rec.type === 'Masuk';
                  const punctuality = getPunctualityStyle(rec.type, rec.timestamp);
                  const dateLabel = safeFormatDate(rec.timestamp, { day: '2-digit', month: 'short', year: 'numeric' });
                  const timeLabel = safeFormatTime(rec.timestamp);

                  return (
                    <div
                      key={rec.id || idx}
                      className={`p-3.5 border-l-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all text-xs shadow-2xs ${
                        punctuality ? `${punctuality.border} ${punctuality.bg}` : 'border-slate-300 bg-slate-50'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                            isMasuk ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'
                          }`}>
                            {rec.type}
                          </span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                            rec.work_location_type === 'On Site'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : rec.work_location_type === 'WFH'
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}>
                            {rec.work_location_type === 'On Site' ? '🏭 On Site' : rec.work_location_type === 'WFH' ? '🏠 WFH' : '🏢 Kantor'}
                          </span>
                          <span className="font-bold text-slate-800">
                            {rec.employee_name || 'Presensi Karyawan'}
                            {isRecordOwnedByActiveUser(rec) && (
                              <span className="ml-1 text-[9px] text-emerald-600 font-semibold">(Saya)</span>
                            )}
                          </span>
                          {/* Indikator Warna Keterlambatan Jelas */}
                          {isMasuk && punctuality && (
                            <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border ${
                              punctuality.isGood
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                : 'bg-rose-100 text-rose-800 border-rose-300'
                            }`}>
                              {punctuality.badgeText}
                            </span>
                          )}
                        </div>

                        {/* Location / Building name */}
                        {(rec.building_name || rec.location_name) && (
                          <div
                            className="text-[10px] text-slate-600 font-medium flex items-center gap-1 truncate max-w-sm"
                            title={rec.address || rec.building_name || rec.location_name}
                          >
                            <Building2 className="h-3 w-3 text-emerald-600 shrink-0" />
                            <span className="truncate">{rec.building_name || rec.location_name}</span>
                          </div>
                        )}

                        <div className="text-[10px] text-slate-400 font-mono">
                          {dateLabel} • {timeLabel}
                        </div>

                        {/* Catatan Konfirmasi Manual (WhatsApp / Surat) — terisolasi per karyawan & tanggal WIB */}
                        {manualNotes
                          .filter((n) => {
                            const noteDate = toWibDate(n.date) || n.date;
                            const recDate = toWibDate(rec.timestamp) || safeIsoDate(rec.timestamp);
                            if (noteDate !== recDate) return false;
                            const nEmail = (n.employee_email || '').trim().toLowerCase();
                            const rEmail = (rec.employee_email || '').trim().toLowerCase();
                            if (nEmail && rEmail) return nEmail === rEmail;
                            const nName = (n.employee_name || '').trim().toLowerCase();
                            const rName = (rec.employee_name || '').trim().toLowerCase();
                            if (!nName || !rName) return false;
                            return nName === rName || rName.startsWith(nName + ' ') || nName.startsWith(rName + ' ');
                          })
                          .map((n) => (
                            <div
                              key={n.id}
                              className="mt-1 p-2 bg-indigo-50/90 border border-indigo-200 rounded-xl text-[10px] text-indigo-900 flex items-center justify-between gap-1.5"
                            >
                              <span>
                                💬 <strong className="uppercase">[{n.source}]</strong> {n.note}
                              </span>
                              <span className="text-[9px] text-indigo-500 font-mono shrink-0">
                                by {n.created_by}
                              </span>
                            </div>
                          ))}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap self-end sm:self-center">
                        {/* Tombol Preview Bukti Foto Selfie */}
                        {rec.photo_drive_url && rec.photo_drive_url !== '-' ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewPhoto({
                                  url: rec.photo_drive_url!,
                                  employee: rec.employee_name || 'Karyawan',
                                  type: rec.type,
                                  timestamp: rec.timestamp,
                                  location: rec.location_name || rec.building_name || rec.address || ''
                                })
                              }
                              className="flex items-center gap-1 text-[11px] text-emerald-700 bg-emerald-50 hover:bg-emerald-100 font-bold px-2.5 py-1.5 rounded-xl border border-emerald-200 transition-all cursor-pointer shadow-2xs"
                              title="Buka bukti foto selfie presensi"
                            >
                              <Camera className="h-3.5 w-3.5 text-emerald-600" />
                              <span>Lihat Foto</span>
                            </button>
                            <a
                              href={rec.photo_drive_url}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1.5 rounded-xl text-slate-400 hover:text-emerald-700 hover:bg-slate-100 transition-colors"
                              title="Buka langsung di tab Google Drive baru"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400 font-mono px-2 py-1">
                            {rec.latitude ? `📍 ${safeToFixed(rec.latitude, 2)}` : '✅'}
                          </span>
                        )}

                        {/* Tombol Input Keterangan Manual */}
                        {isAllowedRecapAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setTargetNoteEmp(rec.employee_name || activeUser || 'Karyawan');
                              setTargetNoteEmail(rec.employee_email || '');
                              setTargetNoteDate(toWibDate(rec.timestamp) || safeIsoDate(rec.timestamp));
                              setNoteText('');
                              setShowNoteModal(true);
                            }}
                            title="Beri Keterangan / Konfirmasi Surat/WA"
                            className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-colors cursor-pointer shadow-2xs"
                          >
                            <MessageSquare className="h-3.5 w-3.5 text-indigo-600" />
                            <span className="hidden sm:inline">Keterangan</span>
                          </button>
                        )}

                        {/* Tombol IT Super Admin Override (Edit Waktu & Hapus Log) */}
                        {isItAdmin && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenEditRecord(rec)}
                              title="Edit Waktu Presensi (Khusus IT Admin)"
                              className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 transition-colors cursor-pointer shadow-2xs"
                            >
                              <Edit3 className="h-3.5 w-3.5 text-amber-600" />
                              <span className="hidden sm:inline">Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenDeleteRecord(rec)}
                              title="Hapus Log Presensi dari Database (Khusus IT Admin)"
                              className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 transition-colors cursor-pointer shadow-2xs"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal Pengaturan Google Apps Script & Drive */}
      {showGasModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4 animate-in zoom-in-95 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Cloud className="h-5 w-5 text-emerald-600" />
                <h3 className="text-base font-black text-slate-800">Integrasi Google Drive & Sheets</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGasModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="text-xs text-slate-600 space-y-2 leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <p className="font-bold text-slate-800 flex items-center gap-1.5">
                <span>📋 Panduan Setup (Hanya Sekali):</span>
              </p>
              <ol className="list-decimal list-inside space-y-1.5 text-slate-600 pl-1">
                <li>Buka Google Sheets di Google Drive Anda (misal: "Data Absensi Aksara Riksa").</li>
                <li>Klik menu <strong>Extensions (Ekstensi) &gt; Apps Script</strong>.</li>
                <li>Hapus seluruh isi Code.gs, lalu paste seluruh isi file <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 text-emerald-700 font-mono">google-apps-script/absensi.gs</code>.</li>
                <li>Klik tombol biru <strong>Deploy &gt; New deployment</strong>:
                  <ul className="list-disc list-inside pl-4 mt-1 space-y-0.5 text-[11px] text-slate-500">
                    <li>Select type: <strong>Web app</strong></li>
                    <li>Execute as: <strong>Me (Akun Google Anda)</strong></li>
                    <li>Who has access: <strong>Anyone (Siapa saja)</strong></li>
                  </ul>
                </li>
                <li>Klik <strong>Deploy</strong>, izinkan akses Google jika diminta.</li>
                <li>Salin <strong>Web app URL</strong> (format: <code className="font-mono text-[10px] text-slate-700">.../macros/s/.../exec</code>) dan tempelkan di bawah ini.</li>
              </ol>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                <span>Web App URL Google Apps Script:</span>
                {gasUrl && (
                  <span className="text-[10px] text-emerald-600 font-semibold">Tersimpan di browser</span>
                )}
              </label>
              <input
                type="url"
                value={inputGasUrl}
                onChange={(e) => setInputGasUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="w-full text-xs font-mono p-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
              <p className="text-[10px] text-slate-400">
                URL ini akan langsung dipakai untuk menyimpan foto selfie ke folder Google Drive dan mencatat baris absensi ke Google Sheets.
              </p>
            </div>

            {/* Test result message */}
            {gasTestResult && (
              <div
                className={`p-3 rounded-xl text-xs flex items-start gap-2 ${
                  gasTestResult.success
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border border-rose-200'
                }`}
              >
                {gasTestResult.success ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                )}
                <span className="leading-relaxed">{gasTestResult.message}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 gap-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleTestGas}
                disabled={testingGas || !inputGasUrl.trim()}
                className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
              >
                {testingGas && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                <span>{testingGas ? 'Mengetes...' : 'Test Koneksi URL'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowGasModal(false)}
                  className="text-xs font-semibold px-3.5 py-2 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={handleSaveGasUrl}
                  className="text-xs font-bold px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer shadow-xs"
                >
                  Simpan URL
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Preview Bukti Foto Presensi (In-App Modal & Drive Link) */}
      {previewPhoto && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 animate-in zoom-in-95 flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50 shrink-0">
              <div className="min-w-0 pr-2">
                <div className="flex items-center gap-2">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                    previewPhoto.type === 'Masuk' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'
                  }`}>
                    Absen {previewPhoto.type}
                  </span>
                  <h4 className="text-xs font-black text-slate-800 truncate">
                    {previewPhoto.employee}
                  </h4>
                </div>
                <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                  📅 {safeFormatDate(previewPhoto.timestamp)} • ⏰ {safeFormatTime(previewPhoto.timestamp)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Image Preview Box (Pure React fallback, aman dari XSS) */}
            <div className="p-4 bg-slate-950 flex items-center justify-center overflow-auto flex-1 min-h-[260px]">
              {!photoLoadError ? (
                <img
                  src={getDriveDirectImageUrl(previewPhoto.url)}
                  alt={`Bukti Presensi ${previewPhoto.employee}`}
                  className="max-h-[50vh] w-auto object-contain rounded-xl shadow-lg border border-slate-800"
                  onError={() => setPhotoLoadError(true)}
                />
              ) : (
                <div className="text-center p-6 text-white space-y-3">
                  <p className="text-xs text-slate-300">
                    Preview langsung gambar memerlukan izin cookie Google Drive atau sedang dibatasi browser.
                  </p>
                  <a
                    href={/^https?:\/\//i.test(previewPhoto.url) ? previewPhoto.url : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-md"
                  >
                    <span>Buka Foto di Google Drive</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}
            </div>

            {/* Bottom info & actions */}
            <div className="p-4 bg-white border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="min-w-0 text-slate-600 text-xs">
                <span className="font-bold text-slate-800 block text-[10px] uppercase">Lokasi Tercatat:</span>
                <span className="text-[11px] text-slate-500 truncate block">
                  {previewPhoto.location || 'Kantor Pusat PT Aksara Riksa Perdana'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewPhoto.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3.5 py-2 rounded-xl transition-all shadow-xs cursor-pointer"
                >
                  <span>Buka di Google Drive</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewPhoto(null)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs px-3.5 py-2 rounded-xl transition-colors cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal IT Super Admin Override: Edit Waktu, Tipe, & Lokasi Presensi */}
      {editingRecord && isItAdmin && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-200 space-y-4 animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-amber-600" />
                <h3 className="text-base font-black text-slate-800">Edit Waktu Presensi</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 leading-relaxed">
              <strong>Otoritas IT Super Admin:</strong> Edit jam presensi dalam format WIB. Tanggal & jam akan otomatis dikonversi ke ISO UTC saat disimpan ke Supabase.
            </div>

            <div className="space-y-3">
              <div>
                <span className="text-[10px] text-slate-400 font-bold uppercase block">Karyawan:</span>
                <span className="text-xs font-bold text-slate-800">{editingRecord.employee_name}</span>
                <span className="text-[10px] text-slate-500 font-mono block">{editingRecord.employee_email || '-'}</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">Tipe Presensi:</label>
                  <select
                    value={editType}
                    onChange={(e) => setEditType(e.target.value as AttendanceType)}
                    className="w-full text-xs font-bold p-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="Masuk">🟢 Masuk</option>
                    <option value="Pulang">🔵 Pulang</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">Lokasi Kerja:</label>
                  <select
                    value={editWorkLocation}
                    onChange={(e) => setEditWorkLocation(e.target.value as WorkLocationType)}
                    className="w-full text-xs font-bold p-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="Kantor">🏢 Kantor</option>
                    <option value="On Site">🏭 On Site</option>
                    <option value="WFH">🏠 WFH</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Tanggal Presensi (WIB):</label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full text-xs font-mono p-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Jam Presensi (WIB) — Format HH:mm:ss:
                </label>
                <input
                  type="time"
                  step="1"
                  value={editTime}
                  onChange={(e) => setEditTime(e.target.value)}
                  className="w-full text-xs font-mono font-bold p-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  💡 Tips: Masuk sebelum pukul 09:00:00 WIB untuk status Tepat Waktu.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="text-xs font-semibold px-3.5 py-2 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveEditTimestamp}
                disabled={savingEdit}
                className="text-xs font-bold px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                {savingEdit && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                <span>{savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Rekapitulasi Presensi Tim (Strictly Zulfan, Marsya & Aulia) */}
      {showRecapModal && isAllowedRecapAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="w-full max-w-6xl max-h-[95vh] overflow-y-auto rounded-3xl animate-in zoom-in-95">
            <AttendanceRecapModule
              absences={absences}
              manpowerList={manpowerList}
              onClose={() => setShowRecapModal(false)}
            />
          </div>
        </div>
      )}

      {/* Modal Input Keterangan Manual (WhatsApp / Surat) */}
      {showNoteModal && isAllowedRecapAdmin && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4 animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5 text-indigo-600" />
                <h3 className="text-base font-black text-slate-800">Catat Keterangan Karyawan</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNoteModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Nama Karyawan:</label>
                <input
                  type="text"
                  value={targetNoteEmp}
                  onChange={(e) => setTargetNoteEmp(e.target.value)}
                  placeholder="Nama karyawan"
                  className="w-full p-2.5 rounded-xl border border-slate-300 font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Tanggal:</label>
                  <input
                    type="date"
                    value={targetNoteDate}
                    onChange={(e) => setTargetNoteDate(e.target.value)}
                    className="w-full p-2 rounded-xl border border-slate-300 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Media Konfirmasi:</label>
                  <select
                    value={noteSource}
                    onChange={(e) => setNoteSource(e.target.value as any)}
                    className="w-full p-2 rounded-xl border border-slate-300 font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="WhatsApp">🟢 WhatsApp</option>
                    <option value="Surat">📄 Surat Resmi</option>
                    <option value="Telepon">📞 Telepon Langsung</option>
                    <option value="Lisan">🗣️ Lisan / Di Tempat</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Kategori:</label>
                <select
                  value={noteCategory}
                  onChange={(e) => setNoteCategory(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="Dispensasi Keterlambatan">⏰ Dispensasi Keterlambatan</option>
                  <option value="Izin Dinas / Lapangan">🏭 Izin Dinas Lapangan / Site Klien</option>
                  <option value="Shift Malam / Lembur">🌙 Shift Malam / Lembur</option>
                  <option value="Surat Dokter">🩺 Sakit (Surat Dokter)</option>
                  <option value="Lainnya">📝 Lainnya</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Isi Keterangan / Konfirmasi:</label>
                <textarea
                  rows={3}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Contoh: Konfirmasi via WA jam 08:30 bahwa teknisi langsung menuju site klien PT X untuk shift riksa."
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[10px] text-slate-500">
                🔒 Dicatat oleh: <strong>{activeUser || currentUser?.full_name || currentUser?.username || 'Admin ARP'}</strong>. Catatan ini otomatis tersimpan dan terlampir pada log kehadiran karyawan yang bersangkutan.
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowNoteModal(false)}
                className="text-xs font-semibold px-3.5 py-2 rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveNote}
                disabled={savingNote}
                className="text-xs font-bold px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white transition-all cursor-pointer flex items-center gap-1.5 shadow-sm"
              >
                {savingNote && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                <span>{savingNote ? 'Menyimpan...' : 'Simpan Keterangan'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
