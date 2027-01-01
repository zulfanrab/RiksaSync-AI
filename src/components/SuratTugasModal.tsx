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
  RefreshCw,
  FolderOpen,
  FolderCheck,
  CheckCircle2,
  RotateCcw,
  PenTool,
  ImagePlus,
  Trash2
} from 'lucide-react';
import { Schedule, Manpower, Unit } from '../types';
import type { PnJenis, PnNomor } from '../types/penomoran';
import type { ScannerSavedAsset } from '../types/scanner';
import { useUser } from '../context/UserContext';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { syncSingleNomorToSheets } from '../lib/penomoranSync';
import { toWibDate } from '../lib/dateUtils';
import { 
  getStoredNomorUrut, 
  formatNomorSurat, 
  buildDocFileName,
  resolveSchedulePersonnels, 
  extractKotaTujuan, 
  formatTanggalIndonesia,
  formatWaktuPukul,
  generateSuratTugasDocx,
  generateSuratTugasPdf,
  type SignatureImageOption
} from '../lib/documentGenerator';
import { generateScannerId, resolveScannerRepository } from '../lib/scanner/scannerDb';
import OverlayStudioModal from './scanner/OverlayStudioModal';
import {
  ensureDirectoryWritePermission,
  loadSavedDirectoryHandle,
  persistDirectoryHandle,
  pickAndSaveOutputDirectory,
  pickSingleSaveFileHandle,
  supportsDirectoryPicker,
  supportsSaveFilePicker,
  type FsDirectoryHandle,
  type FsFileHandle,
} from '../lib/localSaveDir';

const ASK_EACH_TIME_STORAGE_KEY = 'aksarasync_st_ask_save_as_v1';
const ST_PN_LINK_PREFIX = 'aksarasync_st_pn_link_v1:';

type SuratTugasJenisKode = 'surat-tugas-ahli' | 'surat-tugas-admin';

interface LinkedPenomoranInfo {
  id: string;
  no_urut: number;
  tahun: number;
  jenis_kode: SuratTugasJenisKode;
}

function readStoredStPnLink(scheduleId: string): LinkedPenomoranInfo | null {
  try {
    const raw = localStorage.getItem(`${ST_PN_LINK_PREFIX}${scheduleId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LinkedPenomoranInfo;
    if (parsed && parsed.id && parsed.no_urut > 0 && parsed.tahun > 0) return parsed;
    return null;
  } catch {
    return null;
  }
}

function writeStoredStPnLink(scheduleId: string, info: LinkedPenomoranInfo): void {
  try {
    localStorage.setItem(`${ST_PN_LINK_PREFIX}${scheduleId}`, JSON.stringify(info));
  } catch {
    // ignore
  }
}

function inferDefaultSuratTugasJenis(schedule: Schedule): SuratTugasJenisKode {
  if (schedule.agenda_type === 'Riksa Uji' || schedule.lead_expert_id) {
    return 'surat-tugas-ahli';
  }
  return 'surat-tugas-admin';
}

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
  const { activeUser, currentUser } = useUser();
  const [nomorUrutInput, setNomorUrutInput] = useState<string>('1');
  const [penomoranJenisKode, setPenomoranJenisKode] = useState<SuratTugasJenisKode>('surat-tugas-ahli');
  const [autoRegisterPenomoran, setAutoRegisterPenomoran] = useState<boolean>(true);
  const [linkedPnInfo, setLinkedPnInfo] = useState<LinkedPenomoranInfo | null>(null);
  const [pnJenisRow, setPnJenisRow] = useState<PnJenis | null>(null);
  const [jenisKegiatan, setJenisKegiatan] = useState<string>('Riksa Uji');
  const [detailUnit, setDetailUnit] = useState<string>('');
  const [picName, setPicName] = useState<string>('');
  const [picPhone, setPicPhone] = useState<string>('');
  const [clientAddress, setClientAddress] = useState<string>('');
  const [kotaTujuan, setKotaTujuan] = useState<string>('Bandung');
  // Auto-OFF secara default: dicentang hanya ketika memang membutuhkan lampiran SPPD & Lembar Visum
  const [includeSppd, setIncludeSppd] = useState<boolean>(false);

  // Direktori tujuan simpan lokal (persisten di IndexedDB)
  const [savedDirHandle, setSavedDirHandle] = useState<FsDirectoryHandle | null>(null);
  const [askSaveAsEachTime, setAskSaveAsEachTime] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ASK_EACH_TIME_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);

  // Tanda Tangan Digital / Gambar / Stempel di blok Direktur
  const [signatureAsset, setSignatureAsset] = useState<{
    dataUrl: string;
    aspectRatio: number;
    label: string;
  } | null>(null);
  const [signatureHeightMm, setSignatureHeightMm] = useState<number>(18);
  const [savedSigAssets, setSavedSigAssets] = useState<ScannerSavedAsset[]>([]);
  const [sigStudioTab, setSigStudioTab] = useState<'signature' | 'photo' | null>(null);

  const [isDownloadingDocx, setIsDownloadingDocx] = useState<boolean>(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dbNextNomor, setDbNextNomor] = useState<number | null>(null);
  const [loadingDbNomor, setLoadingDbNomor] = useState<boolean>(false);

  const canPickDirectory = useMemo(() => supportsDirectoryPicker(), []);
  const canPickSaveFile = useMemo(() => supportsSaveFilePicker(), []);

  const isBusy = isDownloadingDocx || isDownloadingPdf;
  const backdropProps = useBackdropDismiss(onClose, !isBusy && !sigStudioTab);
  const nomorUrut = Math.max(1, Math.min(9999, parseInt(nomorUrutInput, 10) || 1));

  // Fetch nomor urut berikutnya dari Supabase Penomoran DB sesuai JENIS & TAHUN jadwal (2027 mulai 001!)
  const fetchDbNextNomor = async (targetSchedule: Schedule, targetJenisKode: SuratTugasJenisKode) => {
    if (!isSupabaseConfigured || !supabase) return;
    setLoadingDbNomor(true);
    try {
      const year = targetSchedule.start_date && /^\d{4}/.test(targetSchedule.start_date)
        ? parseInt(targetSchedule.start_date.slice(0, 4), 10)
        : parseInt(toWibDate(new Date()).slice(0, 4), 10);

      const { data: jenisRow } = await supabase
        .from('pn_jenis')
        .select('*')
        .eq('kode', targetJenisKode)
        .maybeSingle();

      if (!jenisRow) {
        setPnJenisRow(null);
        setDbNextNomor(1);
        return;
      }

      setPnJenisRow(jenisRow as PnJenis);
      const jenisId = (jenisRow as PnJenis).id;
      const schedTag = `[JDW:${targetSchedule.id.slice(0, 8)}]`;

      // Cek apakah jadwal ini sudah punya nomor resmi tercatat di pn_nomor pada jenis & tahun ini
      const [counterRes, maxNomorRes, existingLinkRes] = await Promise.all([
        supabase
          .from('pn_counter')
          .select('terakhir')
          .eq('jenis_id', jenisId)
          .eq('tahun', year)
          .maybeSingle(),
        supabase
          .from('pn_nomor')
          .select('no_urut')
          .eq('jenis_id', jenisId)
          .eq('tahun', year)
          .order('no_urut', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('pn_nomor')
          .select('id, no_urut, tahun')
          .eq('jenis_id', jenisId)
          .eq('tahun', year)
          .eq('status', 'aktif')
          .ilike('ref', `%${schedTag}%`)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const maxCounter = Math.max(
        Number((counterRes.data as any)?.terakhir) || 0,
        Number((maxNomorRes.data as any)?.no_urut) || 0
      );
      const nextNum = maxCounter + 1;
      setDbNextNomor(nextNum);

      const existingDbLink = existingLinkRes.data as { id: string; no_urut: number; tahun: number } | null;
      const storedLocalLink = readStoredStPnLink(targetSchedule.id);
      const matchedLink =
        existingDbLink
          ? { id: existingDbLink.id, no_urut: existingDbLink.no_urut, tahun: existingDbLink.tahun, jenis_kode: targetJenisKode }
          : storedLocalLink && storedLocalLink.jenis_kode === targetJenisKode && storedLocalLink.tahun === year
            ? storedLocalLink
            : null;

      if (matchedLink) {
        setLinkedPnInfo(matchedLink);
        writeStoredStPnLink(targetSchedule.id, matchedLink);
        setNomorUrutInput(String(matchedLink.no_urut));
        return;
      }

      setLinkedPnInfo(null);
      setNomorUrutInput(String(nextNum));
    } catch {
      setDbNextNomor(null);
    } finally {
      setLoadingDbNomor(false);
    }
  };

  // Escape key close (tutup studio TTD dulu bila sedang terbuka, nonaktif saat generating DOCX/PDF)
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        if (sigStudioTab) setSigStudioTab(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isBusy, sigStudioTab, onClose]);

  // ── INITIALIZE / PREFILL FROM SCHEDULE ──────────────────────────────────────
  useEffect(() => {
    if (!isOpen || !schedule) return;

    // Jenis Surat Tugas default di Penomoran (Tim Ahli vs Tim Admin) & nomor tersimpan
    const storedLink = readStoredStPnLink(schedule.id);
    const defaultJenis = storedLink?.jenis_kode || inferDefaultSuratTugasJenis(schedule);
    setPenomoranJenisKode(defaultJenis);
    setAutoRegisterPenomoran(true);
    setLinkedPnInfo(storedLink);

    const initialNomor = storedLink?.no_urut || getStoredNomorUrut(schedule.id, schedule.start_date);
    setNomorUrutInput(String(initialNomor));
    setDbNextNomor(null);
    fetchDbNextNomor(schedule, defaultJenis);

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

    // Auto-OFF lampiran SPPD & Visum setiap kali modal dibuka (dicentang manual bila diperlukan)
    setIncludeSppd(false);
    setErrorMessage(null);
    setSaveSuccessMessage(null);

    // Muat kembali folder tujuan tersimpan & koleksi tanda tangan/stempel dari IndexedDB
    let active = true;
    loadSavedDirectoryHandle().then((h) => {
      if (active) setSavedDirHandle(h);
    });
    resolveScannerRepository()
      .then((repo) => repo.listSavedAssets())
      .then((assets) => {
        if (active) setSavedSigAssets(assets);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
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
  const getGeneratorOptions = (nomorOverride?: number) => {
    const finalNomor = nomorOverride ?? nomorUrut;
    const signatureImage: SignatureImageOption | null = signatureAsset
      ? {
          dataUrl: signatureAsset.dataUrl,
          aspectRatio: signatureAsset.aspectRatio,
          heightMm: signatureHeightMm,
        }
      : null;

    return {
      nomorUrut: finalNomor,
      customNomorSurat: formatNomorSurat(finalNomor, 'ST', schedule.start_date),
      jenisAgenda: jenisKegiatan.trim() || (schedule.agenda_type === 'Lainnya' ? (schedule.manual_agenda || 'Lainnya') : (schedule.agenda_type || 'Riksa Uji')),
      detailUnit: detailUnit.trim() || '-',
      picName: picName.trim() || '-',
      picPhone: picPhone.trim() || '-',
      clientAddress: clientAddress.trim() || '-',
      kotaTujuan: kotaTujuan.trim() || 'Bandung',
      includeSppd,
      signatureImage,
    };
  };

  const handleSelectSignatureFromStudio = async (payload: {
    kind: 'signature' | 'photo';
    dataUrl: string;
    aspectRatio: number;
    saveToLibrary?: boolean;
    label?: string;
  }) => {
    const label = payload.label || (payload.kind === 'signature' ? 'Tanda Tangan' : 'Gambar / Stempel');
    setSignatureAsset({
      dataUrl: payload.dataUrl,
      aspectRatio: payload.aspectRatio,
      label,
    });
    if (payload.saveToLibrary) {
      const newAsset: ScannerSavedAsset = {
        id: generateScannerId('asset'),
        kind: payload.kind,
        label,
        dataUrl: payload.dataUrl,
        aspectRatio: payload.aspectRatio,
        createdAt: new Date().toISOString(),
      };
      setSavedSigAssets((prev) => [newAsset, ...prev.filter((a) => a.id !== newAsset.id)].slice(0, 16));
      resolveScannerRepository()
        .then((repo) => repo.saveAsset(newAsset))
        .catch(() => {});
    }
  };

  const handleDeleteSavedSigAsset = async (id: string) => {
    setSavedSigAssets((prev) => prev.filter((a) => a.id !== id));
    resolveScannerRepository()
      .then((repo) => repo.deleteAsset(id))
      .catch(() => {});
  };

  // Daftarkan nomor Surat Tugas resmi melalui RPC SECURITY DEFINER `pn_ambil_nomor` SEBELUM generate file
  // sehingga nomor di file Word/PDF 100% identik dengan daftar Penomoran Surat & tidak pernah ganda!
  const ensureRegisteredInPenomoran = async (
    targetSchedule: Schedule
  ): Promise<{ finalNomor: number; pnNote?: string }> => {
    const targetYear = targetSchedule.start_date && /^\d{4}/.test(targetSchedule.start_date)
      ? parseInt(targetSchedule.start_date.slice(0, 4), 10)
      : parseInt(toWibDate(new Date()).slice(0, 4), 10);

    if (!autoRegisterPenomoran || !isSupabaseConfigured || !supabase) {
      return { finalNomor: nomorUrut };
    }

    // Jika jadwal ini sudah memiliki nomor resmi untuk jenis & tahun ini, pakai ulang agar tidak loncat nomor
    if (
      linkedPnInfo &&
      linkedPnInfo.jenis_kode === penomoranJenisKode &&
      linkedPnInfo.tahun === targetYear
    ) {
      return {
        finalNomor: linkedPnInfo.no_urut,
        pnNote: `Nomor Penomoran #${String(linkedPnInfo.no_urut).padStart(3, '0')} (${targetYear}) dipakai ulang tanpa duplikat.`,
      };
    }

    try {
      const schedTag = `[JDW:${targetSchedule.id.slice(0, 8)}]`;
      const petugasList = resolvedPersonnels.map((p) => p.NAMA).filter(Boolean).join(', ');
      const refStr = `${petugasList ? `${petugasList} ` : ''}${schedTag}`.trim().slice(0, 220);
      const agendaLabel = jenisKegiatan.trim() || targetSchedule.agenda_type || 'Riksa Uji';
      const unitDetailClean = detailUnit.trim() && detailUnit.trim() !== '-' ? ` — ${detailUnit.trim()}` : '';
      const perihalStr = `${agendaLabel}${unitDetailClean}`.slice(0, 220);
      const tanggalStr = targetSchedule.start_date || toWibDate(new Date());

      const { data, error } = await supabase.rpc('pn_ambil_nomor', {
        p_jenis_kode: penomoranJenisKode,
        p_klien: (targetSchedule.client_name || '').trim() || null,
        p_perihal: perihalStr.length >= 3 ? perihalStr : 'Surat Tugas Operasional',
        p_ref: refStr || null,
        p_revisi_dari: null,
        p_tanggal: tanggalStr,
      });

      if (error || !data) {
        console.warn('[SuratTugas -> Penomoran RPC] Gagal mencatat otomatis:', error?.message);
        return {
          finalNomor: nomorUrut,
          pnNote: `Catatan: file tetap dibuat, namun gagal masuk otomatis ke Penomoran (${error?.message || 'sesi login tidak aktif'}).`,
        };
      }

      const record = data as PnNomor;
      const newLink: LinkedPenomoranInfo = {
        id: record.id,
        no_urut: record.no_urut,
        tahun: record.tahun,
        jenis_kode: penomoranJenisKode,
      };
      setLinkedPnInfo(newLink);
      writeStoredStPnLink(targetSchedule.id, newLink);
      setNomorUrutInput(String(record.no_urut));
      setDbNextNomor(record.no_urut + 1);

      // Sinkronkan juga ke Google Sheets Penomoran di latar belakang
      if (pnJenisRow) {
        const creatorName = currentUser?.full_name || currentUser?.username || activeUser || 'Staf';
        syncSingleNomorToSheets(record, pnJenisRow, creatorName).catch(() => {});
      }

      return {
        finalNomor: record.no_urut,
        pnNote: `Tercatat otomatis di Penomoran Surat (${pnJenisRow?.nama || penomoranJenisKode} #${String(record.no_urut).padStart(3, '0')} · ${record.tahun}).`,
      };
    } catch (err: any) {
      console.warn('[SuratTugas -> Penomoran] Exception:', err);
      return { finalNomor: nomorUrut };
    }
  };

  const handleChooseOutputFolder = async () => {
    setErrorMessage(null);
    setSaveSuccessMessage(null);
    try {
      const picked = await pickAndSaveOutputDirectory(savedDirHandle);
      if (picked) {
        setSavedDirHandle(picked);
        setAskSaveAsEachTime(false);
        try {
          localStorage.setItem(ASK_EACH_TIME_STORAGE_KEY, '0');
        } catch {
          // ignore
        }
        setSaveSuccessMessage(`Folder tujuan disetel ke "${picked.name}". Semua unduhan Surat Tugas akan langsung masuk ke folder ini.`);
      }
    } catch (err) {
      setErrorMessage(`Gagal memilih folder tujuan: ${(err as Error).message}`);
    }
  };

  const handleResetOutputFolder = async () => {
    await persistDirectoryHandle(null);
    setSavedDirHandle(null);
    setSaveSuccessMessage(null);
  };

  const handleToggleAskSaveAs = () => {
    const next = !askSaveAsEachTime;
    setAskSaveAsEachTime(next);
    try {
      localStorage.setItem(ASK_EACH_TIME_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  // Siapkan izin folder / file handle DI AWAL klik (user-gesture masih aktif sebelum proses async Gotenberg!)
  const resolveTargetHandlesBeforeExport = async (
    extension: 'docx' | 'pdf'
  ): Promise<{
    cancelled: boolean;
    directoryHandle: FsDirectoryHandle | null;
    fileHandle: FsFileHandle | null;
  }> => {
    const suggestedName = buildDocFileName(nomorUrut, schedule.client_name || 'Klien', schedule.start_date || '', extension);

    // Opsi 1: Pengguna memilih "Tanya lokasi (Save As)" tiap simpan
    if (askSaveAsEachTime && canPickSaveFile) {
      const pickedFile = await pickSingleSaveFileHandle(suggestedName, extension, savedDirHandle);
      if (pickedFile === 'cancelled') {
        return { cancelled: true, directoryHandle: null, fileHandle: null };
      }
      if (pickedFile) return { cancelled: false, directoryHandle: null, fileHandle: pickedFile };
    }

    // Opsi 2: Pengguna sudah memilih Folder Tujuan tetap (langsung tulis ke dalam folder itu!)
    if (savedDirHandle) {
      const granted = await ensureDirectoryWritePermission(savedDirHandle);
      if (granted) {
        return { cancelled: false, directoryHandle: savedDirHandle, fileHandle: null };
      }
      // Jika izin sesi ditolak/kedaluwarsa, tawarkan pilih ulang folder (aman jika browser menolak dialog sekunder)
      try {
        const repicked = await pickAndSaveOutputDirectory(savedDirHandle);
        if (repicked) {
          setSavedDirHandle(repicked);
          return { cancelled: false, directoryHandle: repicked, fileHandle: null };
        }
        return { cancelled: true, directoryHandle: null, fileHandle: null };
      } catch (err: any) {
        console.warn('[SuratTugasModal] Gagal memperbarui izin folder, lanjut fallback ke Downloads:', err);
        setErrorMessage(
          `Izin akses folder "${savedDirHandle.name}" ditolak/kedaluwarsa. File dialihkan ke folder Downloads browser — klik "Ganti Folder" untuk mengaktifkan ulang.`
        );
        return { cancelled: false, directoryHandle: null, fileHandle: null };
      }
    }

    // Opsi 3: Default fallback ke folder Downloads browser
    return { cancelled: false, directoryHandle: null, fileHandle: null };
  };

  const handleDownloadDocx = async () => {
    try {
      setErrorMessage(null);
      setSaveSuccessMessage(null);
      const target = await resolveTargetHandlesBeforeExport('docx');
      if (target.cancelled) return;

      setIsDownloadingDocx(true);
      const { finalNomor, pnNote } = await ensureRegisteredInPenomoran(schedule);
      const outcome = await generateSuratTugasDocx(schedule, manpowerList, {
        ...getGeneratorOptions(finalNomor),
        targetDirectoryHandle: target.directoryHandle,
        targetFileHandle: target.fileHandle,
      });

      const suffix = pnNote ? ` · ${pnNote}` : '';
      if (outcome.savedTo === 'folder' && outcome.folderName) {
        setSaveSuccessMessage(
          `Berhasil tersimpan langsung ke folder "${outcome.folderName}" → ${outcome.fileName}${suffix}`
        );
      } else if (outcome.savedTo === 'picker') {
        setSaveSuccessMessage(`File Word berhasil disimpan: ${outcome.fileName}${suffix}`);
      } else if (outcome.fallbackReason) {
        setErrorMessage(
          `Gagal menulis langsung ke folder "${outcome.folderName || 'pilihan'}" (${outcome.fallbackReason}). File Word otomatis tetap diunduh ke Downloads: ${outcome.fileName}${suffix}`
        );
      } else {
        setSaveSuccessMessage(`File Word berhasil diunduh: ${outcome.fileName}${suffix}`);
      }
    } catch (err) {
      console.error(err);
      setErrorMessage(`Gagal generate Word (.docx): ${(err as Error).message}`);
    } finally {
      setIsDownloadingDocx(false);
    }
  };

  const handleDownloadPdf = async () => {
    try {
      setErrorMessage(null);
      setSaveSuccessMessage(null);
      const target = await resolveTargetHandlesBeforeExport('pdf');
      if (target.cancelled) return;

      setIsDownloadingPdf(true);
      const { finalNomor, pnNote } = await ensureRegisteredInPenomoran(schedule);
      const outcome = await generateSuratTugasPdf(schedule, manpowerList, {
        ...getGeneratorOptions(finalNomor),
        targetDirectoryHandle: target.directoryHandle,
        targetFileHandle: target.fileHandle,
      });

      const suffix = pnNote ? ` · ${pnNote}` : '';
      if (outcome.savedTo === 'folder' && outcome.folderName) {
        setSaveSuccessMessage(
          `Berhasil tersimpan langsung ke folder "${outcome.folderName}" → ${outcome.fileName}${suffix}`
        );
      } else if (outcome.savedTo === 'picker') {
        setSaveSuccessMessage(`File PDF berhasil disimpan: ${outcome.fileName}${suffix}`);
      } else if (outcome.fallbackReason) {
        setErrorMessage(
          `Gagal menulis langsung ke folder "${outcome.folderName || 'pilihan'}" (${outcome.fallbackReason}). File PDF otomatis tetap diunduh ke Downloads: ${outcome.fileName}${suffix}`
        );
      } else {
        setSaveSuccessMessage(`File PDF berhasil diunduh: ${outcome.fileName}${suffix}`);
      }
    } catch (err) {
      console.error(err);
      setErrorMessage(`Gagal generate PDF (.pdf): ${(err as Error).message}`);
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  return (
    <>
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
          {/* Section 1: Nomor Surat Configuration & Live Preview */}
          <div className="bg-gradient-to-r from-blue-50 to-indigo-50/60 border border-blue-200/80 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <span>Nomor Urut &amp; Sinkron Penomoran</span>
              </label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {linkedPnInfo && linkedPnInfo.jenis_kode === penomoranJenisKode ? (
                  <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                    <span>Tercatat di Penomoran (#{String(linkedPnInfo.no_urut).padStart(3, '0')})</span>
                  </span>
                ) : dbNextNomor !== null ? (
                  <button
                    type="button"
                    onClick={() => setNomorUrutInput(String(dbNextNomor))}
                    className="text-[10px] font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1 cursor-pointer transition-colors"
                    title="Gunakan nomor urut berikutnya dari Database Penomoran"
                  >
                    <RefreshCw className={`h-2.5 w-2.5 ${loadingDbNomor ? 'animate-spin' : ''}`} />
                    <span>Nomor DB Berikutnya (#{String(dbNextNomor).padStart(3, '0')})</span>
                  </button>
                ) : null}
              </div>
            </div>

            {/* Pemilih Jenis Buku Penomoran (Tim Ahli vs Tim Admin) + Toggle Catat Otomatis */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white/80 border border-blue-200/70 rounded-xl p-2">
              <div className="inline-flex bg-slate-100 p-0.5 rounded-lg self-start">
                <button
                  type="button"
                  onClick={() => {
                    setPenomoranJenisKode('surat-tugas-ahli');
                    fetchDbNextNomor(schedule, 'surat-tugas-ahli');
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                    penomoranJenisKode === 'surat-tugas-ahli'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ST Tim Ahli
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPenomoranJenisKode('surat-tugas-admin');
                    fetchDbNextNomor(schedule, 'surat-tugas-admin');
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                    penomoranJenisKode === 'surat-tugas-admin'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ST Tim Admin
                </button>
              </div>

              <button
                type="button"
                onClick={() => setAutoRegisterPenomoran((v) => !v)}
                className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer"
                title="Jika aktif, nomor resmi langsung diterbitkan & masuk ke modul Penomoran Surat saat unduh"
              >
                {autoRegisterPenomoran ? (
                  <CheckSquare className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <Square className="h-4 w-4 text-slate-400 shrink-0" />
                )}
                <span>Catat otomatis ke Penomoran Surat</span>
              </button>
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

            {/* Kota Tujuan SPPD (muncul hanya saat Lampiran SPPD & Visum dicentang) */}
            {includeSppd && (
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
            )}
          </div>

          {/* Section 4: Opsi SPPD (Default OFF) & Direktori Simpan Lokal */}
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div>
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
                <span>Sertakan Lampiran SPPD &amp; Lembar Visum (Halaman 2)</span>
              </button>
              <p className="text-[10px] text-slate-400 ml-7 mt-0.5">
                {includeSppd
                  ? 'Aktif: mencetak 2 halaman (Surat Tugas + Lampiran SPPD & Visum).'
                  : 'Default nonaktif: hanya mencetak 1 halaman (Surat Tugas saja). Centang bila perlu SPPD.'}
              </p>
            </div>

            {/* Section 4b: Tanda Tangan Digital / Gambar / Stempel Direktur (Opsional) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <PenTool className="h-4 w-4 text-emerald-600 shrink-0" />
                  <div className="min-w-0">
                    <span className="text-[11px] font-extrabold text-slate-700 block leading-tight">
                      Tanda Tangan Digital / Gambar (Opsional)
                    </span>
                    <span className="text-[10.5px] font-medium text-slate-500 block">
                      {signatureAsset
                        ? `Terpasang: ${signatureAsset.label} (ikut tampil di Word & PDF)`
                        : 'Kosongkan untuk tanda tangan basah, atau pasang TTD / stempel digital'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setSigStudioTab('signature')}
                    className="text-[11px] font-extrabold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40"
                  >
                    <PenTool className="h-3 w-3" />
                    <span>{signatureAsset ? 'Gambar Ulang' : 'Tanda Tangan'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setSigStudioTab('photo')}
                    className="text-[11px] font-extrabold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40"
                  >
                    <ImagePlus className="h-3 w-3 text-emerald-600" />
                    <span>Upload Gambar</span>
                  </button>
                </div>
              </div>

              {/* Koleksi 1-Tap bila sudah pernah menyimpan TTD / Stempel */}
              {!signatureAsset && savedSigAssets.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-0.5">
                  <span className="text-[10px] font-bold text-slate-400 shrink-0">Koleksi:</span>
                  {savedSigAssets.slice(0, 6).map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() =>
                        setSignatureAsset({
                          dataUrl: asset.dataUrl,
                          aspectRatio: asset.aspectRatio,
                          label: asset.label,
                        })
                      }
                      className="shrink-0 h-10 px-2 rounded-lg bg-white hover:border-emerald-500 border border-slate-200 flex items-center gap-1.5 cursor-pointer transition-colors"
                      title={`Pasang ${asset.label}`}
                    >
                      <img
                        src={asset.dataUrl}
                        alt={asset.label}
                        className="h-7 max-w-[68px] object-contain pointer-events-none"
                      />
                    </button>
                  ))}
                </div>
              )}

              {/* Pratinjau Mini Blok TTD + Pengatur Ukuran */}
              {signatureAsset && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white border border-emerald-200/80 rounded-xl p-2.5">
                  <div className="text-center px-3 py-1.5 border border-dashed border-slate-200 rounded-lg bg-white min-w-[180px]">
                    <p className="text-[9px] font-bold text-slate-700 tracking-wide">PT AKSARA RIKSA PERDANA</p>
                    <div className="my-0.5 flex items-center justify-center">
                      <img
                        src={signatureAsset.dataUrl}
                        alt="Pratinjau TTD"
                        style={{ height: `${Math.round(signatureHeightMm * 2.1)}px` }}
                        className="max-w-[155px] object-contain"
                      />
                    </div>
                    <p className="text-[9px] font-bold text-slate-800 leading-tight">HABSI GUFIRA PRADANA, S.AP.</p>
                    <p className="text-[8.5px] font-bold italic text-slate-600 leading-tight">DIRECTOR</p>
                  </div>

                  <div className="flex-1 w-full sm:w-auto flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold text-slate-600">Ukuran di Dokumen</span>
                      <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                        {[
                          { label: 'Kecil', mm: 14 },
                          { label: 'Sedang', mm: 18 },
                          { label: 'Besar', mm: 23 },
                        ].map((sz) => (
                          <button
                            key={sz.mm}
                            type="button"
                            onClick={() => setSignatureHeightMm(sz.mm)}
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold cursor-pointer ${
                              signatureHeightMm === sz.mm
                                ? 'bg-white text-emerald-700 shadow-2xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            {sz.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSignatureAsset(null)}
                      className="self-end text-[11px] font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Lepas TTD / Gambar</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Pemilih Folder Tujuan Simpan (File System Access API — tersimpan permanen di browser ini) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {savedDirHandle ? (
                    <FolderCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                  ) : (
                    <FolderOpen className="h-4 w-4 text-blue-600 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <span className="text-[11px] font-extrabold text-slate-700 block leading-tight">
                      Folder Tujuan Simpan
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500 truncate block">
                      {savedDirHandle
                        ? `Langsung ke folder: ${savedDirHandle.name}`
                        : askSaveAsEachTime && canPickSaveFile
                          ? 'Pilih folder manual setiap kali simpan (Save As)'
                          : 'Folder Downloads bawaan browser'}
                    </span>
                  </div>
                </div>

                {canPickDirectory ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleChooseOutputFolder}
                      className="text-[11px] font-extrabold bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>{savedDirHandle ? 'Ganti Folder' : 'Pilih Folder'}</span>
                    </button>
                    {savedDirHandle && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleResetOutputFolder}
                        className="text-[11px] font-bold bg-white hover:bg-rose-50 text-slate-500 hover:text-rose-600 border border-slate-200 p-1.5 rounded-lg cursor-pointer transition-colors disabled:opacity-40"
                        title="Kembalikan ke folder Downloads bawaan"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="text-[10px] font-semibold text-slate-400">
                    Pilih folder didukung di Chrome/Edge Desktop
                  </span>
                )}
              </div>

              {canPickSaveFile && !savedDirHandle && (
                <button
                  type="button"
                  onClick={handleToggleAskSaveAs}
                  className="flex items-center gap-2 text-[11px] text-slate-600 hover:text-slate-900 font-semibold cursor-pointer select-none pt-0.5"
                >
                  {askSaveAsEachTime ? (
                    <CheckSquare className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <Square className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  )}
                  <span>Atau tampilkan dialog pilih folder (Save As) tiap kali download</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Banner Status / Error / Sukses — selalu terlihat tepat di atas tombol Footer */}
        {(errorMessage || saveSuccessMessage || isBusy) && (
          <div className="px-3.5 sm:px-4 pt-2.5 pb-1 border-t border-slate-200 bg-white shrink-0 space-y-1.5">
            {isBusy && (
              <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-blue-800 text-xs flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin shrink-0 text-blue-600" />
                <span className="font-semibold">
                  {isDownloadingPdf
                    ? `Mengonversi ke PDF${savedDirHandle ? ` & menyimpan ke folder "${savedDirHandle.name}"` : ''}...`
                    : `Menyiapkan dokumen Word${savedDirHandle ? ` untuk folder "${savedDirHandle.name}"` : ''}...`}
                </span>
              </div>
            )}
            {errorMessage && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-start gap-2">
                <Info className="h-4 w-4 shrink-0 mt-0.5 text-rose-500" />
                <div className="font-medium whitespace-pre-line">{errorMessage}</div>
              </div>
            )}
            {saveSuccessMessage && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
                <div className="font-semibold leading-relaxed">{saveSuccessMessage}</div>
              </div>
            )}
          </div>
        )}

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
              <span>{savedDirHandle ? 'Simpan Word (.docx)' : 'Download Word (.docx)'}</span>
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
              <span>{savedDirHandle ? 'Simpan PDF (.pdf)' : 'Download PDF (.pdf)'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    {/* Modal Studio Tanda Tangan & Upload Gambar/Stempel (sibling di luar backdrop agar 0 event bubbling!) */}
    {sigStudioTab && (
      <OverlayStudioModal
        initialTab={sigStudioTab}
        savedAssets={savedSigAssets}
        onInsertOverlay={handleSelectSignatureFromStudio}
        onDeleteSavedAsset={handleDeleteSavedSigAsset}
        onClose={() => setSigStudioTab(null)}
      />
    )}
    </>
  );
}

