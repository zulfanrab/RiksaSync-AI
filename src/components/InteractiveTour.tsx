/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * InteractiveTour v2 — Panduan Praktik Per-Modul (100% Non-Blocking & Anti-Tutup Layar):
 * - TIDAK memakai tirai gelap yang mengunci layar; seluruh tombol, input, dan scroll tetap aktif.
 * - Fokus pada modul yang sedang dibuka (tidak menumpuk semua modul sekaligus di beranda).
 * - Posisi kartu coach otomatis menghindar dari elemen target & modal aktif.
 * - Dilengkapi tombol Pindah Posisi (Atas <-> Bawah) & Perkecil (Minimize jadi pil mungil).
 */

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Check,
  ArrowUpDown,
  Minimize2,
  Maximize2,
  Sparkles,
} from 'lucide-react';
import { markModuleTourSeen, type TourModuleId } from '../lib/appVersion';

// Tetap ekspor TourChapterId untuk kompatibilitas dengan GuideModal & pemanggil lama
export type TourChapterId =
  | TourModuleId
  | 'waiting'
  | 'surat_tugas'
  | 'lainnya';

export interface ModuleTourMeta {
  id: TourModuleId;
  name: string;
  shortLabel: string;
  bannerTitle: string;
  bannerDesc: string;
  isNew?: boolean;
}

export const MODULE_TOUR_META: Record<TourModuleId, ModuleTourMeta> = {
  calendar: {
    id: 'calendar',
    name: 'Jadwal & Plotting',
    shortLabel: 'Jadwal',
    bannerTitle: 'Panduan Praktik Modul Jadwal & Waiting List',
    bannerDesc: '5 langkah singkat: kelola Waiting List PO, plotting jadwal, dan cetak Surat Tugas otomatis masuk Penomoran 2027.',
  },
  followup: {
    id: 'followup',
    name: 'Follow Up Klien',
    shortLabel: 'Follow Up',
    bannerTitle: 'Modul Baru: Panduan Praktik Follow Up Klien',
    bannerDesc: '5 langkah singkat: catat FU < 30 detik, filter kartu telat/reach-out, dan ekspor laporan WA & PDF manajemen.',
    isNew: true,
  },
  kendala: {
    id: 'kendala',
    name: 'Kendala & Revisi',
    shortLabel: 'Kendala',
    bannerTitle: 'Panduan Praktik Modul Kendala & Revisi',
    bannerDesc: '4 langkah singkat: pindah tampilan Tabel/Kanban, catat tindak lanjut, dan cetak PDF presentasi manajemen.',
  },
  penomoran: {
    id: 'penomoran',
    name: 'Penomoran Surat',
    shortLabel: 'Penomoran',
    bannerTitle: 'Panduan Praktik Penomoran Surat 2027',
    bannerDesc: '3 langkah singkat: ganti filter tahun 2027/2026, ambil nomor baru anti-dobel, dan pantau sinkronisasi Sheets.',
  },
  scanner: {
    id: 'scanner',
    name: 'Scan & Arsip',
    shortLabel: 'Scanner',
    bannerTitle: 'Panduan Praktik Scanner & Alat PDF',
    bannerDesc: '3 langkah singkat: scan kamera HP atau impor foto/PDF, gabung/ubah PDF ke Word, dan backup arsip ZIP.',
  },
  attendance: {
    id: 'attendance',
    name: 'Absensi Harian',
    shortLabel: 'Absensi',
    bannerTitle: 'Panduan Praktik Absensi Lapangan',
    bannerDesc: '2 langkah singkat: cek jam operasional WIB, foto selfie GPS terverifikasi, dan lihat rekap kehadiran.',
  },
  links: {
    id: 'links',
    name: 'Akses Cepat Divisi',
    shortLabel: 'Akses Divisi',
    bannerTitle: 'Panduan Praktik Akses Cepat Divisi',
    bannerDesc: '2 langkah singkat: cari tautan kerja dengan cepat dan tambah pintasan dokumen baru untuk tim.',
  },
  meeting: {
    id: 'meeting',
    name: 'Monthly Meeting',
    shortLabel: 'Meeting',
    bannerTitle: 'Panduan Praktik Monthly Meeting',
    bannerDesc: '2 langkah singkat: kelola rundown, notulensi, dan jalankan mode Panggung Acara (Live) di layar proyektor.',
  },
};

export function resolveTourModule(input?: string): TourModuleId {
  switch (input) {
    case 'followup':
      return 'followup';
    case 'kendala':
      return 'kendala';
    case 'penomoran':
      return 'penomoran';
    case 'scanner':
      return 'scanner';
    case 'attendance':
      return 'attendance';
    case 'links':
    case 'lainnya':
      return 'links';
    case 'meeting':
      return 'meeting';
    case 'calendar':
    case 'waiting':
    case 'surat_tugas':
    default:
      return 'calendar';
  }
}

interface TourStepDef {
  id: string;
  title: string;
  body: string;
  selector?: string;
  ensureCalendarView?: 'monthly' | 'waiting';
  interactiveClick?: boolean;
  actionHint?: string;
}

const MODULE_TOUR_STEPS: Record<TourModuleId, TourStepDef[]> = {
  calendar: [
    {
      id: 'cal-views',
      title: '1. Pilih Mode Tampilan Kalender',
      body: 'Pindah cepat antara Bulanan, Mingguan, Agenda, dan Waiting List. Di layar laptop, Waiting List juga bisa dilihat berdampingan di sidebar kanan.',
      selector: '[data-tour="calendar-views"]',
      ensureCalendarView: 'monthly',
    },
    {
      id: 'cal-waiting-btn',
      title: '2. Masuk ke Antrean Waiting List',
      body: 'Semua PO / permintaan klien yang belum punya tanggal fix masuk ke sini dulu agar tanggal kalender tidak penuh oleh draft.',
      selector: '[data-tour="view-waiting-btn"]',
      ensureCalendarView: 'monthly',
      interactiveClick: true,
      actionHint: 'Coba klik tombol "Waiting List" yang bertanda hijau untuk langsung membukanya.',
    },
    {
      id: 'cal-wl-add',
      title: '3. Catat Antrean PO & Unit Alat',
      body: 'Klik "+ Tambah Antrean" untuk memasukkan klien (autofill klien lama aktif) beserta seluruh unit PO. Nanti unit bisa di-plot sekaligus atau dipecah ke beberapa tanggal.',
      selector: '[data-tour="wl-add-btn"]',
      ensureCalendarView: 'waiting',
      actionHint: 'Anda bebas klik "+ Tambah Antrean" sekarang — kartu panduan tidak akan menutupi form.',
    },
    {
      id: 'cal-add-plot',
      title: '4. Tambah Plotting Langsung',
      body: 'Untuk agenda mendadak yang tanggalnya sudah pasti, gunakan tombol "+ Tambah Plotting Baru" (Draft = belum fix, Scheduled = jadwal resmi).',
      selector: '[data-tour="add-plotting-btn"]',
      ensureCalendarView: 'monthly',
    },
    {
      id: 'cal-sidebar-st',
      title: '5. Detail Harian & Surat Tugas 2027',
      body: 'Pilih tanggal di kalender lalu klik "ST & SPPD" di panel ini. Unduhan DOCX/PDF otomatis mencatat nomor resmi (Tim Ahli / Tim Admin) ke Penomoran Surat 2027.',
      selector: '[data-tour="calendar-sidebar"]',
      ensureCalendarView: 'monthly',
    },
  ],

  followup: [
    {
      id: 'fu-topbar',
      title: '1. Cari Klien & Aksi Cepat (+ Follow Up / + Klien)',
      body: 'Ketik nama klien, kode K-..., atau PIC untuk mencari instan. Klik "+ Follow Up" untuk input cepat < 30 detik, atau "+ Klien" (wajib hanya nama, otomatis cek klien mirip).',
      selector: '[data-tour="fu-topbar"]',
    },
    {
      id: 'fu-kpi',
      title: '2. Empat Kartu Angka Bisa Diklik',
      body: 'Klik salah satu kartu (Telat FU, Jadwal Hari Ini, Waktunya Reach-Out, Lewat Jatuh Tempo) untuk langsung menyaring daftar di bawahnya. Klik lagi untuk reset.',
      selector: '[data-tour="fu-kpi-cards"]',
      interactiveClick: true,
      actionHint: 'Coba klik salah satu kartu angka di atas untuk melihat filternya bekerja.',
    },
    {
      id: 'fu-list',
      title: '3. Daftar Klien Prioritas, WA & Catat FU',
      body: 'Daftar otomatis diurutkan dari yang paling mendesak. Gunakan tombol "WA" atau "Catat FU" langsung dari baris, atau klik nama klien untuk membuka Timeline & Riwayat Pekerjaan.',
      selector: '[data-tour="fu-client-list"]',
    },
    {
      id: 'fu-summary',
      title: '4. Ringkasan Bulanan & Laporan Manajemen',
      body: 'Buka bagian ini untuk memantau KPI bulanan, Retensi Siklus %, evaluasi klien Tidak Lanjut, serta tombol "Salin WA" dan "Ekspor PDF" siap kirim ke manajemen.',
      selector: '[data-tour="fu-summary"]',
    },
    {
      id: 'fu-utils',
      title: '5. Impor CSV, Perlu Dicek & Pengaturan',
      body: 'Gunakan "Impor CSV" untuk menyinkronkan data lama sekaligus verifikasi otomatis, tombol "Perlu Dicek" untuk merapikan baris anomali, dan ikon gerigi untuk aturan hari/bulan.',
      selector: '[data-tour="fu-utils"]',
    },
  ],

  kendala: [
    {
      id: 'kdl-views',
      title: '1. Pindah Tampilan Kerja & Presentasi',
      body: 'Gunakan "Tabel Kerja" untuk pemantauan harian, "Papan Progres" (Kanban) untuk rapat tim, dan "Per Klien" untuk mengelompokkan temuan berdasarkan perusahaan.',
      selector: '[data-tour="kendala-views"]',
      interactiveClick: true,
      actionHint: 'Coba klik salah satu tab tampilan di atas untuk berpindah mode.',
    },
    {
      id: 'kdl-add',
      title: '2. Catat Kendala Baru (Sinkron Kalender)',
      body: 'Kendala dari form Hasil Riksa otomatis muncul di sini. Anda juga bisa menambah temuan manual lewat tombol "+ Catat Kendala".',
      selector: '[data-tour="kendala-add-btn"]',
    },
    {
      id: 'kdl-pdf',
      title: '3. Ekspor PDF Resmi & Rekap WA',
      body: 'Klik "Export PDF" untuk mencetak laporan kendala korporat yang rapi untuk presentasi manajemen, atau "Salin WA" untuk laporan singkat ke grup.',
      selector: '[data-tour="kendala-export-pdf"]',
    },
    {
      id: 'kdl-actions',
      title: '4. Klik Baris untuk Detail & Jadwal Ulang',
      body: 'Klik kendala mana saja di daftar untuk melihat tahapan lengkap, memperbarui progres, atau menjadwalkan tindak lanjut langsung ke kalender.',
      selector: '[data-tour="kendala-actions"]',
    },
  ],

  penomoran: [
    {
      id: 'pn-year',
      title: '1. Filter Tahun 2027 (Mulai dari 001)',
      body: 'Penomoran otomatis terbuka di tahun 2027 mulai dari nomor 001 untuk semua jenis surat. Ganti dropdown ini kapan saja bila ingin melihat arsip 2026.',
      selector: '[data-tour="pn-year-filter"]',
    },
    {
      id: 'pn-ambil',
      title: '2. Ambil Nomor Baru Atomik',
      body: 'Klik "Ambil Nomor Baru" untuk menerbitkan nomor resmi (Invoice, Penawaran, Kuitansi, BAP, Surat Tugas, dll.) secara berurutan tanpa pernah ganda.',
      selector: '[data-tour="pn-ambil-btn"]',
    },
    {
      id: 'pn-sync',
      title: '3. Terhubung Otomatis dengan Surat Tugas',
      body: 'Setiap Surat Tugas yang diunduh dari menu Jadwal otomatis masuk ke daftar ini dan tersinkron ke Google Sheets.',
      selector: '[data-tour="pn-ambil-btn"]',
    },
  ],

  scanner: [
    {
      id: 'sc-actions',
      title: '1. Scan Kamera HP atau Pilih Foto / PDF',
      body: 'Di HP, tombol utama membuka kamera asli beresolusi penuh (HDR & autofokus) agar hasil tajam. Bisa juga impor banyak foto/PDF sekaligus dan backup ZIP.',
      selector: '[data-tour="scanner-actions"]',
    },
    {
      id: 'sc-tools',
      title: '2. Alat PDF Cepat Tanpa Watermark',
      body: 'Gabungkan banyak PDF, hapus halaman tertentu, atau ubah PDF ke Word langsung secara lokal tanpa watermark dan tanpa garis bawah di nama file.',
      selector: '[data-tour="scanner-pdf-tools"]',
    },
    {
      id: 'sc-archive',
      title: '3. Arsip Lokal & Kirim WhatsApp',
      body: 'Dokumen yang disimpan bisa dibuka ulang untuk ubah filter, tambah halaman, atau langsung dikirim lewat WhatsApp.',
      selector: '[data-tour="scanner-actions"]',
    },
  ],

  attendance: [
    {
      id: 'att-header',
      title: '1. Jam Resmi WIB & Rekap Tim',
      body: 'Waktu absensi dikunci ke WIB resmi. Admin/manajemen dapat membuka "Rekap Absensi Tim" langsung dari pojok kanan atas.',
      selector: '[data-tour="att-header"]',
    },
    {
      id: 'att-hours',
      title: '2. Absen Masuk/Pulang dengan Selfie GPS',
      body: 'Pilih status Masuk atau Pulang di bawah, ambil foto selfie (stempel GPS & jam otomatis), lalu kirim. Cuti/Sakit yang tercatat di Kelola Manpower terdeteksi otomatis.',
      selector: '[data-tour="att-hours"]',
    },
  ],

  links: [
    {
      id: 'lnk-filter',
      title: '1. Cari & Saring Tautan per Divisi',
      body: 'Ketik kata kunci atau pilih chip divisi untuk menemukan folder Drive, spreadsheet, dan SOP kerja lebih cepat.',
      selector: '[data-tour="links-filter-bar"]',
    },
    {
      id: 'lnk-add',
      title: '2. Tambah Tautan Kerja Baru',
      body: 'Klik "Tambah Tautan" untuk menyimpan link penting tim. Tautan sensitif dapat dilindungi dengan PIN divisi.',
      selector: '[data-tour="links-add-btn"]',
    },
  ],

  meeting: [
    {
      id: 'mtg-tabs',
      title: '1. Rundown, Notulensi & Panggung Live',
      body: 'Susun daftar agenda di "Daftar Rundown", catat keputusan di "Notulensi Meeting", lalu klik "Mulai Acara" untuk tampilan proyektor layar penuh.',
      selector: '[data-tour="meeting-tabs"]',
    },
    {
      id: 'mtg-live',
      title: '2. Praktis untuk Rapat Bulanan',
      body: 'Selama mode Panggung Live berjalan, timer presenter dan link materi tampil rapi tanpa gangguan navigasi samping.',
      selector: '[data-tour="meeting-tabs"]',
    },
  ],
};

interface InteractiveTourProps {
  isOpen: boolean;
  moduleId: TourModuleId;
  onEnsureTab: (tab: TourModuleId) => void;
  onEnsureCalendarView: (mode: 'monthly' | 'waiting') => void;
  onClose: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function rectsOverlap(
  a: { top: number; left: number; width: number; height: number },
  b: { top: number; left: number; width: number; height: number }
): boolean {
  return !(
    a.left + a.width <= b.left ||
    b.left + b.width <= a.left ||
    a.top + a.height <= b.top ||
    b.top + b.height <= a.top
  );
}

export default function InteractiveTour({
  isOpen,
  moduleId,
  onEnsureTab,
  onEnsureCalendarView,
  onClose,
}: InteractiveTourProps) {
  const steps = useMemo(() => MODULE_TOUR_STEPS[moduleId] || MODULE_TOUR_STEPS.calendar, [moduleId]);
  const meta = MODULE_TOUR_META[moduleId] || MODULE_TOUR_META.calendar;

  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState({ w: 1280, h: 720 });
  const [stepDoneToast, setStepDoneToast] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [dockOverride, setDockOverride] = useState<'auto' | 'top' | 'bottom'>('auto');

  // Reset setiap kali tur dibuka atau modul berubah
  useEffect(() => {
    if (!isOpen) return;
    setStepIdx(0);
    setStepDoneToast(false);
    setIsMinimized(false);
    setDockOverride('auto');
  }, [isOpen, moduleId]);

  const currentStep = steps[stepIdx] || steps[0];

  const findTarget = useCallback((step: TourStepDef): HTMLElement | null => {
    if (!step.selector) return null;
    const els = document.querySelectorAll<HTMLElement>(step.selector);
    for (const el of Array.from(els)) {
      const r = el.getBoundingClientRect();
      if (r.width > 6 && r.height > 6) return el;
    }
    return null;
  }, []);

  // Sinkronkan tab modul & ukur target non-blocking
  useEffect(() => {
    if (!isOpen) return;
    setStepDoneToast(false);

    onEnsureTab(moduleId);
    if (moduleId === 'calendar' && currentStep.ensureCalendarView) {
      onEnsureCalendarView(currentStep.ensureCalendarView);
    }

    let rafId = 0;
    let scrolledOnce = false;

    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const el = findTarget(currentStep);
      if (!el) {
        setTargetRect(null);
        return;
      }

      if (!scrolledOnce) {
        scrolledOnce = true;
        const rCheck = el.getBoundingClientRect();
        if (rCheck.top < 74 || rCheck.bottom > window.innerHeight - 150) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
      }

      const r = el.getBoundingClientRect();
      // Jika sedang tergulir jauh keluar layar, sembunyikan bingkai fokusnya sementara
      if (r.bottom < 0 || r.top > window.innerHeight) {
        setTargetRect(null);
        return;
      }
      const pad = 4;
      setTargetRect({
        top: Math.max(4, r.top - pad),
        left: Math.max(4, r.left - pad),
        width: Math.min(window.innerWidth - 8, r.width + pad * 2),
        height: Math.min(window.innerHeight - 8, r.height + pad * 2),
      });
    };

    const t1 = setTimeout(measure, 120);
    const t2 = setTimeout(measure, 400);
    const interval = setInterval(measure, 450);

    const onResizeOrScroll = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(measure);
    };

    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearInterval(interval);
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [isOpen, moduleId, currentStep, findTarget, onEnsureTab, onEnsureCalendarView]);

  // Mode praktik: klik elemen asli -> lanjut otomatis secara halus (tanpa mengunci elemen lain)
  useEffect(() => {
    if (!isOpen || !currentStep.interactiveClick) return;
    let boundEl: HTMLElement | null = null;
    let advanceTimer: ReturnType<typeof setTimeout> | null = null;

    const handleTargetClick = () => {
      setStepDoneToast(true);
      if (advanceTimer) clearTimeout(advanceTimer);
      advanceTimer = setTimeout(() => {
        setStepIdx((prev) => Math.min(steps.length - 1, prev + 1));
      }, 420);
    };

    const attachTimer = setTimeout(() => {
      boundEl = findTarget(currentStep);
      if (boundEl) {
        boundEl.addEventListener('click', handleTargetClick, true);
      }
    }, 180);

    return () => {
      clearTimeout(attachTimer);
      if (advanceTimer) clearTimeout(advanceTimer);
      if (boundEl) boundEl.removeEventListener('click', handleTargetClick, true);
    };
  }, [isOpen, currentStep, findTarget, steps.length]);

  const handleCloseCleanly = useCallback(() => {
    markModuleTourSeen(moduleId);
    onClose();
  }, [moduleId, onClose]);

  // Keyboard shortcuts (Esc tutup, panah kiri/kanan navigasi saat tidak mengetik di input)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
      if (e.key === 'Escape') {
        handleCloseCleanly();
      } else if (!typing && e.key === 'ArrowRight') {
        setStepIdx((s) => Math.min(steps.length - 1, s + 1));
      } else if (!typing && e.key === 'ArrowLeft') {
        setStepIdx((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleCloseCleanly, steps.length]);

  if (!isOpen) return null;

  const isLastStep = stepIdx === steps.length - 1;
  const progressPct = Math.round(((stepIdx + 1) / steps.length) * 100);
  const isMobile = viewport.w < 768;

  // Hitung posisi dock kartu yang PASTI menghindar dari targetRect (tidak pernah di tengah layar!)
  const computeDockStyle = (): React.CSSProperties => {
    const mobileBottomSafe = 72; // di atas 5-slot mobile dock
    const topSafe = isMobile ? 60 : 72;

    if (isMobile) {
      const preferTop =
        dockOverride === 'top' ||
        (dockOverride === 'auto' &&
          Boolean(targetRect && targetRect.top + targetRect.height / 2 > viewport.h * 0.5));

      return preferTop
        ? { top: `${topSafe}px`, left: '8px', right: '8px' }
        : { bottom: `${mobileBottomSafe}px`, left: '8px', right: '8px' };
    }

    // Desktop: pilih salah satu dari 4 sudut yang TIDAK bersinggungan dengan elemen target
    const cardW = 344;
    const estH = isMinimized ? 48 : 210;
    const margin = 16;

    const candidates: Array<{
      id: 'br' | 'bl' | 'tr' | 'tl';
      rect: { top: number; left: number; width: number; height: number };
      style: React.CSSProperties;
    }> = [
      {
        id: 'br',
        rect: { top: viewport.h - estH - margin, left: viewport.w - cardW - margin, width: cardW, height: estH },
        style: { bottom: `${margin}px`, right: `${margin}px`, width: `${cardW}px` },
      },
      {
        id: 'bl',
        rect: { top: viewport.h - estH - margin, left: margin, width: cardW, height: estH },
        style: { bottom: `${margin}px`, left: `${margin}px`, width: `${cardW}px` },
      },
      {
        id: 'tr',
        rect: { top: topSafe, left: viewport.w - cardW - margin, width: cardW, height: estH },
        style: { top: `${topSafe}px`, right: `${margin}px`, width: `${cardW}px` },
      },
      {
        id: 'tl',
        rect: { top: topSafe, left: margin, width: cardW, height: estH },
        style: { top: `${topSafe}px`, left: `${margin}px`, width: `${cardW}px` },
      },
    ];

    // Hormati pilihan manual user (Atas / Bawah) terlebih dahulu
    const ordered =
      dockOverride === 'top'
        ? [candidates[2], candidates[3], candidates[0], candidates[1]]
        : dockOverride === 'bottom'
          ? [candidates[0], candidates[1], candidates[2], candidates[3]]
          : candidates;

    if (targetRect) {
      const clearHit = ordered.find((c) => !rectsOverlap(c.rect, targetRect));
      if (clearHit) return clearHit.style;
    }
    return ordered[0].style;
  };

  const dockStyle = computeDockStyle();

  const toggleDockEdge = () => {
    setDockOverride((prev) => {
      if (prev === 'top') return 'bottom';
      if (prev === 'bottom') return 'top';
      // Jika sedang auto, balikkan dari posisi yang aktif saat ini
      const currentlyTop = Boolean(dockStyle.top);
      return currentlyTop ? 'bottom' : 'top';
    });
  };

  return (
    <div data-tour-overlay="true" className="fixed inset-0 z-[95] pointer-events-none">
      {/* Spotlight bingkai non-blocking: TIDAK menggelapkan atau mengunci klik di mana pun! */}
      {targetRect && !isMinimized && (
        <div
          className="fixed rounded-xl ring-2 ring-emerald-500 ring-offset-2 ring-offset-white/80 bg-emerald-400/[0.06] pointer-events-none transition-all duration-200"
          style={{
            top: `${targetRect.top}px`,
            left: `${targetRect.left}px`,
            width: `${targetRect.width}px`,
            height: `${targetRect.height}px`,
          }}
        >
          {/* Label mungil di pinggir atas bingkai agar jelas bagian mana yang dibahas */}
          <span
            className="absolute -top-6 left-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-700 text-white text-[10px] font-extrabold shadow-sm whitespace-nowrap"
          >
            <Sparkles className="h-2.5 w-2.5" />
            Langkah {stepIdx + 1}/{steps.length}
          </span>
        </div>
      )}

      {/* Kartu Panduan Kompak (Bisa Dilipat & Dipindah Atas/Bawah) */}
      <div
        data-tour-overlay="true"
        className="fixed z-[96] pointer-events-auto transition-all duration-200"
        style={dockStyle}
      >
        {isMinimized ? (
          <div className="inline-flex items-center gap-2 bg-slate-900 text-white border border-emerald-500/60 rounded-full px-3.5 py-2 shadow-xl">
            <Sparkles className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="text-xs font-extrabold whitespace-nowrap">
              Panduan {meta.shortLabel} ({stepIdx + 1}/{steps.length})
            </span>
            <button
              type="button"
              onClick={() => setIsMinimized(false)}
              className="px-2 py-0.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="h-3 w-3" />
              Buka
            </button>
            <button
              type="button"
              onClick={handleCloseCleanly}
              className="p-1 text-slate-400 hover:text-white rounded-full cursor-pointer"
              title="Tutup panduan"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="bg-white border-2 border-emerald-600/75 rounded-2xl shadow-2xl overflow-hidden">
            {/* Progress tipis */}
            <div className="h-1 w-full bg-slate-100">
              <div
                className="h-full bg-emerald-600 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* Header kompak + Pindah Posisi + Perkecil + Tutup */}
            <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 shrink-0">
                  {meta.shortLabel}
                </span>
                <span className="text-[11px] font-bold text-slate-500 font-mono shrink-0">
                  {stepIdx + 1}/{steps.length}
                </span>
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={toggleDockEdge}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-bold text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
                  title="Pindahkan kartu panduan ke sisi atas/bawah"
                >
                  <ArrowUpDown className="h-3 w-3" />
                  <span className="hidden xs:inline">Geser</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMinimized(true)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg cursor-pointer"
                  title="Lipat sementara agar layar 100% lega"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleCloseCleanly}
                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                  title="Tutup panduan (Esc)"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Isi langkah ringkas */}
            <div className="px-3.5 py-2.5 space-y-1.5">
              <h4 className="font-extrabold text-slate-900 text-xs sm:text-[13px] leading-snug">
                {currentStep.title}
              </h4>
              <p className="text-[11.5px] text-slate-600 leading-relaxed">{currentStep.body}</p>

              {currentStep.actionHint && !stepDoneToast && (
                <p className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/80 rounded-lg px-2.5 py-1.5">
                  {currentStep.actionHint}
                </p>
              )}

              {stepDoneToast && (
                <p className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  <span>Mantap! Lanjut ke langkah berikutnya...</span>
                </p>
              )}
            </div>

            {/* Footer navigasi */}
            <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={stepIdx === 0}
                onClick={() => setStepIdx((prev) => Math.max(0, prev - 1))}
                className="text-[11px] font-bold text-slate-600 hover:text-slate-900 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:opacity-35 cursor-pointer inline-flex items-center gap-0.5"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Kembali</span>
              </button>

              <div className="flex items-center gap-1.5">
                {!isLastStep && (
                  <button
                    type="button"
                    onClick={handleCloseCleanly}
                    className="text-[11px] font-semibold text-slate-400 hover:text-slate-700 px-2 py-1.5 rounded-lg cursor-pointer"
                  >
                    Tutup
                  </button>
                )}
                <button
                  type="button"
                  onClick={
                    isLastStep ? handleCloseCleanly : () => setStepIdx((prev) => prev + 1)
                  }
                  className="text-[11px] font-extrabold bg-emerald-700 hover:bg-emerald-800 text-white px-3.5 py-1.5 rounded-lg cursor-pointer inline-flex items-center gap-1 active:scale-95"
                >
                  <span>{isLastStep ? 'Selesai' : 'Lanjut'}</span>
                  {!isLastStep && <ChevronRight className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
