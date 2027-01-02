/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * InteractiveTour v3 — Panduan Praktik Per-Modul 60fps, Jelas Terbaca, Anti-Tutup Layar:
 * - Spotlight mengikuti elemen via GPU `translate3d` langsung di DOM (0ms lag saat scroll, tanpa CSS transition-all).
 * - Kartu panduan lega (430px di desktop, font 14-16px super jelas) & muncul dekat elemen target (tidak dibuang kecil di pojok).
 * - Dijamin non-blocking (tanpa tirai gelap pengunci layar) + tombol Geser (Atas <-> Bawah) & Perkecil (Minimize).
 * - Materi detail & praktikal khusus per modul: Jadwal & Waiting List (8 langkah), Follow Up Klien (7 langkah),
 *   Kendala & Revisi (6 langkah), serta seluruh modul lainnya.
 */

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Check,
  ArrowUpDown,
  Minimize2,
  Maximize2,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { markModuleTourSeen, type TourModuleId } from '../lib/appVersion';

export type TourChapterId = TourModuleId | 'waiting' | 'surat_tugas' | 'lainnya';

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
    name: 'Jadwal & Waiting List',
    shortLabel: 'Jadwal',
    bannerTitle: 'Panduan Praktik Detail: Jadwal, Plotting & Waiting List',
    bannerDesc:
      '8 langkah praktikal dari antrean PO Waiting List, pecah unit multi-tanggal, plotting jadwal, hingga Surat Tugas otomatis masuk Penomoran 2027.',
  },
  followup: {
    id: 'followup',
    name: 'Follow Up Klien',
    shortLabel: 'Follow Up',
    bannerTitle: 'Modul Baru: Panduan Praktik Detail Follow Up Klien',
    bannerDesc:
      '7 langkah praktikal: impor 5 CSV data 2026, catat FU < 30 detik, pantau jatuh tempo suket H-3 bulan, riwayat kronologis, & laporan PDF/WA.',
    isNew: true,
  },
  kendala: {
    id: 'kendala',
    name: 'Kendala & Revisi',
    shortLabel: 'Kendala',
    bannerTitle: 'Panduan Praktik Detail: Kendala & Revisi Klien',
    bannerDesc:
      '6 langkah praktikal: pantau KPI tertahan, pindah mode Tabel/Kanban/Per Klien, jadwalkan ulang ke kalender, & cetak PDF resmi manajemen.',
  },
  penomoran: {
    id: 'penomoran',
    name: 'Penomoran Surat',
    shortLabel: 'Penomoran',
    bannerTitle: 'Panduan Praktik Penomoran Surat 2027',
    bannerDesc:
      '3 langkah singkat: filter tahun 2027/2026, ambil nomor baru anti-dobel, dan pantau integrasi Surat Tugas & Google Sheets.',
  },
  scanner: {
    id: 'scanner',
    name: 'Scan & Arsip',
    shortLabel: 'Scanner',
    bannerTitle: 'Panduan Praktik Scanner & Alat PDF',
    bannerDesc:
      '3 langkah singkat: scan kamera HP atau impor foto/PDF, gabung/ubah PDF ke Word, dan backup arsip ZIP.',
  },
  attendance: {
    id: 'attendance',
    name: 'Absensi Harian',
    shortLabel: 'Absensi',
    bannerTitle: 'Panduan Praktik Absensi Lapangan',
    bannerDesc:
      '2 langkah singkat: cek jam operasional WIB, foto selfie GPS terverifikasi, dan lihat rekap kehadiran.',
  },
  links: {
    id: 'links',
    name: 'Akses Cepat Divisi',
    shortLabel: 'Akses Divisi',
    bannerTitle: 'Panduan Praktik Akses Cepat Divisi',
    bannerDesc:
      '2 langkah singkat: cari tautan kerja dengan cepat dan tambah pintasan dokumen baru ber-PIN.',
  },
  meeting: {
    id: 'meeting',
    name: 'Monthly Meeting',
    shortLabel: 'Meeting',
    bannerTitle: 'Panduan Praktik Monthly Meeting',
    bannerDesc:
      '2 langkah singkat: kelola rundown, notulensi, dan jalankan mode Panggung Acara (Live) untuk proyektor.',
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
  points?: string[];
  selector?: string;
  ensureCalendarView?: 'monthly' | 'waiting';
  interactiveClick?: boolean;
  actionHint?: string;
}

const MODULE_TOUR_STEPS: Record<TourModuleId, TourStepDef[]> = {
  // ── 1. MODUL JADWAL, PLOTTING & WAITING LIST (8 LANGKAH DETAIL) ────────────
  calendar: [
    {
      id: 'cal-kpi',
      title: 'Ringkasan Operasional Hari Ini',
      body: 'Empat kartu di atas memberi gambaran kondisi lapangan secara instan tanpa harus membuka satu per satu tanggal.',
      points: [
        'Agenda Hari Ini & Personil Lapangan: jumlah job aktif dan tim yang sedang bertugas.',
        'Bulan Ini & Prioritas P1: pantau progres selesai bulanan dan agenda mendesak.',
      ],
      selector: '[data-tour="calendar-kpi"]',
      ensureCalendarView: 'monthly',
    },
    {
      id: 'cal-views',
      title: 'Pilih Mode Tampilan Kerja',
      body: 'Sesuaikan tampilan kalender dengan kebutuhan harian Anda:',
      points: [
        'Bulanan & Mingguan: melihat kepadatan jadwal tim dan tanggal kosong.',
        'Agenda: daftar pencarian cepat jadwal berdasarkan nama klien / alat.',
        'Waiting List: ruang antrean khusus PO klien sebelum punya tanggal pasti.',
      ],
      selector: '[data-tour="calendar-views"]',
      ensureCalendarView: 'monthly',
    },
    {
      id: 'cal-legend',
      title: 'Bedakan Draft, Scheduled & Selesai',
      body: 'Warna status membantu tim Admin & Teknik tahu kepastian setiap jadwal di kalender:',
      points: [
        'Draft = calon tanggal sementara (belum pasti). Scheduled = jadwal resmi lapangan.',
        'Completed = riksa selesai. Cancelled = dibatalkan (unit otomatis balik ke Waiting List).',
      ],
      selector: '[data-tour="calendar-legend"]',
      ensureCalendarView: 'monthly',
    },
    {
      id: 'cal-waiting-btn',
      title: 'Buka Antrean Waiting List (Anti-Lupa Unit PO)',
      body: 'Semua PO atau permintaan klien yang baru memberi target bulan (belum tanggal fix) wajib masuk Waiting List dulu agar tanggal kalender tidak penuh oleh draft.',
      selector: '[data-tour="view-waiting-btn"]',
      ensureCalendarView: 'monthly',
      interactiveClick: true,
      actionHint: 'Coba klik tombol "Waiting List" yang disorot hijau untuk langsung membukanya.',
    },
    {
      id: 'cal-wl-add',
      title: 'Input Antrean Baru & Semua Unit dari PO',
      body: 'Semua anggota tim boleh mencatat dan mengedit antrean — nama penginput & pengedit otomatis terekam di kartu.',
      points: [
        'Ketik nama klien lama → PIC, No. WA, dan alamat terisi otomatis (autofill).',
        'Masukkan tiap alat beserta jumlah (Qty) — minimal cukup isi Target Bulan saja.',
      ],
      selector: '[data-tour="wl-add-btn"]',
      ensureCalendarView: 'waiting',
      actionHint: 'Bebas klik "+ Tambah Antrean" untuk mencoba — kartu panduan bisa dilipat kapan saja.',
    },
    {
      id: 'cal-wl-plot',
      title: 'Plot ke Jadwal & Pecah Beberapa Tanggal',
      body: 'Saat klien sudah memberi tanggal pelaksanaan, klik "Plot ke Jadwal" pada kartu antrean di area ini:',
      points: [
        'Bisa pilih SEMUA unit sekaligus, atau centang SEBAGIAN unit dulu (mis. 2 dari 5 unit).',
        'Form jadwal terisi otomatis; unit yang belum dipilih tetap aman menunggu berstatus "Terjadwal Sebagian".',
      ],
      selector: '[data-tour="wl-area"]',
      ensureCalendarView: 'waiting',
    },
    {
      id: 'cal-add-plot',
      title: 'Tambah Plotting Langsung (Jadwal Mendadak)',
      body: 'Jika ada pekerjaan mendadak yang tanggalnya sudah pasti, langsung klik "+ Tambah Plotting Baru".',
      points: [
        'Sistem otomatis mengecek bentrok jadwal personel & cuti/sakit dari menu Absensi.',
        'Pemilihan jenis alat otomatis menyarankan Ahli K3 yang memiliki SKP sesuai.',
      ],
      selector: '[data-tour="add-plotting-btn"]',
      ensureCalendarView: 'monthly',
    },
    {
      id: 'cal-sidebar-st',
      title: 'Panel Harian: Surat Tugas 2027 & Hasil Riksa',
      body: 'Klik tanggal mana saja di kalender untuk mengelola jadwal hari itu dari panel kanan ini:',
      points: [
        'ST & SPPD: pilih ST Tim Ahli / Tim Admin, pasang TTD digital, & unduh DOCX/PDF (otomatis catat nomor ke Penomoran 2027 tanpa dobel).',
        'Hasil Riksa / Kegiatan: lapor temuan lapangan — kendala otomatis masuk ke menu Kendala & Revisi.',
      ],
      selector: '[data-tour="calendar-sidebar"]',
      ensureCalendarView: 'monthly',
    },
  ],

  // ── 2. MODUL FOLLOW UP KLIEN (7 LANGKAH DETAIL) ────────────────────────────
  followup: [
    {
      id: 'fu-topbar',
      title: 'Cari Klien, + Follow Up (< 30 Detik) & + Klien Baru',
      body: 'Pusat kontrol harian Marsya & tim untuk memantau seluruh klien lama maupun baru dalam satu halaman.',
      points: [
        'Kotak Cari: cari instan berdasarkan nama perusahaan, kode K-xxxx, PIC, grup, atau isi pembicaraan.',
        '+ Follow Up: input cepat tanpa pindah halaman (tanggal, PIC & kanal terakhir terisi otomatis).',
        '+ Klien: wajib hanya Nama Klien, otomatis cek nama mirip agar database tidak dobel.',
      ],
      selector: '[data-tour="fu-topbar"]',
    },
    {
      id: 'fu-utils',
      title: 'Impor 5 File CSV Data 2026 & Pengaturan Siklus',
      body: 'Gunakan tombol utilitas di pojok kanan atas ini untuk sinkronisasi data lama dan pengaturan aturan hitung:',
      points: [
        'Impor CSV: pilih sekaligus 5 file CSV (klien, follow_up, pekerjaan, master_pilihan, cek_hasil_status) — aman diulang tanpa duplikat & menjaga angka 0 nomor HP.',
        'Ikon Gerigi: atur batas pengingat FU (7 hari), masa suket (12 bulan), & mulai reach-out (H-3 bulan).',
      ],
      selector: '[data-tour="fu-utils"]',
    },
    {
      id: 'fu-kpi',
      title: '4 Kartu Angka Klikable (Filter Prioritas Harian)',
      body: 'Setiap kartu bisa diklik langsung untuk menyaring daftar klien di bawahnya (klik sekali lagi untuk reset):',
      points: [
        'Telat FU & Jadwal Hari Ini: klien tahap aktif yang melewati / pas batas pengingat FU.',
        'Waktunya Reach-Out (H-3 bln) & Lewat Jatuh Tempo: dihitung otomatis dari Tgl Periksa Terakhir + 12 bulan.',
      ],
      selector: '[data-tour="fu-kpi-cards"]',
      interactiveClick: true,
      actionHint: 'Coba klik salah satu kartu angka di atas untuk melihat filter bekerja langsung.',
    },
    {
      id: 'fu-filter-bar',
      title: 'Pindah Daftar Klien vs Riwayat FU Terbaru & Chip Tahap',
      body: 'Pilih sudut pandang sesuai kebutuhan pemantauan Anda:',
      points: [
        'Daftar Klien: default di chip "Perlu tindakan" (urutan prioritas otomatis); bisa pindah ke Semua, Belum di-FU, Dalam proses, Deal, atau Tidak lanjut.',
        'Riwayat FU Terbaru: lihat seluruh catatan follow up berurutan dari tanggal paling baru (31 Des, 30 Des, dst.) beserta tombol Edit langsung.',
      ],
      selector: '[data-tour="fu-filter-bar"]',
    },
    {
      id: 'fu-list-actions',
      title: 'Baris Klien: Tanggal Periksa, Chat WA & Catat FU 1-Klik',
      body: 'Tiap baris langsung menampilkan info inti tanpa harus bolak-balik layar:',
      points: [
        'Menampilkan status tahap, PIC, Periksa terakhir, Jatuh tempo / Batas FU, dan cuplikan FU terbaru.',
        'Tombol WA langsung membuka WhatsApp PIC; tombol Catat FU langsung membuka form dengan klien terisi otomatis.',
      ],
      selector: '[data-tour="fu-client-list"]',
    },
    {
      id: 'fu-detail-audit',
      title: 'Detail Klien: Timeline FU (Edit/Hapus) & 7 Link Dokumen',
      body: 'Klik nama klien mana saja pada daftar untuk membuka panel lengkap di sebelah kanan:',
      points: [
        'Timeline FU: FU yang salah input bisa diedit atau dihapus (nama pengedit/penghapus & waktu tercatat otomatis).',
        'Pekerjaan & Dokumen: simpan tanggal pemeriksaan baru (otomatis hitung jatuh tempo +12 bln) serta 7 link dokumen (Penawaran, Invoice, Faktur, Kwitansi, BAP, Laporan, Suket).',
      ],
      selector: '[data-tour="fu-client-list"]',
    },
    {
      id: 'fu-summary',
      title: 'Dashboard Bulanan, Retensi & Laporan Manajemen (WA/PDF)',
      body: 'Klik bagian Ringkasan ini untuk melihat performa bulanan sekaligus bahan evaluasi layanan ke manajemen:',
      points: [
        'Pilih bulan/tahun (mis. Desember 2026 atau bulan berjalan) untuk melihat Klien Dihubungi, Deal Baru, Retensi Siklus %, grafik 6 bulan, & alasan klien Tidak Lanjut.',
        'Klik "Salin WA" untuk laporan teks rapi ke grup, atau "Ekspor PDF" untuk laporan resmi siap presentasi.',
      ],
      selector: '[data-tour="fu-summary"]',
    },
  ],

  // ── 3. MODUL KENDALA & REVISI (6 LANGKAH DETAIL) ───────────────────────────
  kendala: [
    {
      id: 'kdl-kpi',
      title: 'KPI Penyelesaian & Kendala Tertahan',
      body: 'Pantau kesehatan tindak lanjut temuan lapangan dari empat kartu ringkasan atas (bisa diklik sebagai filter cepat):',
      points: [
        'Tingkat Penyelesaian: rasio kendala yang sudah tuntas dibanding total temuan.',
        'Perlu Follow-Up: menyorot kendala yang diam >= 7 hari atau sudah melewati target tanggal.',
      ],
      selector: '[data-tour="kendala-kpi"]',
    },
    {
      id: 'kdl-views',
      title: '3 Mode Tampilan + Grafik Distribusi',
      body: 'Ubah tampilan sesuai konteks kerja atau rapat evaluasi tim:',
      points: [
        'Tabel Kerja: daftar terstruktur untuk pemantauan detail dan pembaruan progres harian.',
        'Papan Progres (Kanban): 3 kolom visual (Belum / Proses / Selesai) ideal untuk presentasi rapat.',
        'Per Klien & Distribusi: rekap kendala dikelompokkan per perusahaan dan grafik per kategori alat K3.',
      ],
      selector: '[data-tour="kendala-views"]',
      interactiveClick: true,
      actionHint: 'Coba klik "Papan Progres" atau "Per Klien" untuk melihat perpindahan tampilannya.',
    },
    {
      id: 'kdl-filters',
      title: 'Filter Cepat Status & Kategori Objek K3',
      body: 'Gunakan chip filter dua baris untuk langsung menyaring kendala yang ingin ditangani:',
      points: [
        'Baris atas menyaring status: Aktif, Belum, Proses, Selesai, dan Perlu Follow-Up.',
        'Baris bawah menyaring objek K3: PTP, PAA, E&E, Listrik, Petir, TKPK, dan Non-Unit.',
      ],
      selector: '[data-tour="kendala-filters"]',
    },
    {
      id: 'kdl-add',
      title: 'Catat Kendala Baru (Sinkron 2 Arah dengan Kalender)',
      body: 'Setiap temuan yang dilaporkan dari form Hasil Riksa / Kegiatan di Kalender otomatis tercatat di sini.',
      points: [
        'Untuk kendala tambahan, revisi laporan, atau kelengkapan dokumen susulan, klik "+ Catat Kendala".',
        'Tersedia autofill perusahaan dari master klien agar penamaan selalu seragam.',
      ],
      selector: '[data-tour="kendala-add-btn"]',
    },
    {
      id: 'kdl-workspace',
      title: 'Perluas Detail, Update Tahapan & Jadwalkan Ulang 1-Klik',
      body: 'Kelola tindak lanjut langsung dari daftar kendala di area kerja ini:',
      points: [
        'Klik teks temuan untuk membuka isi penuh, atau klik baris untuk membuka laci Detail & Checklist Tahapan.',
        'Dari detail kendala, klik "Jadwalkan Ulang" untuk langsung membuat plotting lanjutan di Kalender tanpa ketik ulang.',
      ],
      selector: '[data-tour="kendala-workspace"]',
    },
    {
      id: 'kdl-actions',
      title: 'Laporan Manajemen: Export PDF Resmi, Excel & Salin WA',
      body: 'Siapkan bahan presentasi atau laporan grup dalam satu klik dari kanan atas:',
      points: [
        'Export PDF: cetak laporan kendala bergaya eksekutif yang rapi dan siap dipresentasikan.',
        'Excel & Salin WA: unduh spreadsheet untuk arsip atau salin ringkasan teks siap kirim ke WhatsApp.',
      ],
      selector: '[data-tour="kendala-actions"]',
    },
  ],

  // ── 4–8. MODUL PENDUKUNG LAINNYA ───────────────────────────────────────────
  penomoran: [
    {
      id: 'pn-year',
      title: 'Filter Tahun 2027 (Mulai dari 001)',
      body: 'Penomoran otomatis terbuka di tahun 2027 mulai dari 001 untuk semua jenis dokumen. Pilih 2026 di dropdown ini kapan saja untuk melihat arsip lama.',
      selector: '[data-tour="pn-year-filter"]',
    },
    {
      id: 'pn-ambil',
      title: 'Ambil Nomor Baru Atomik Anti-Dobel',
      body: 'Klik "Ambil Nomor Baru" untuk menerbitkan nomor resmi (Invoice, Penawaran, Kuitansi, BAP, Surat Tugas, dll.) secara berurutan tanpa pernah bentrok walau dipakai bersamaan.',
      selector: '[data-tour="pn-ambil-btn"]',
    },
    {
      id: 'pn-sync',
      title: 'Terhubung Otomatis dengan Surat Tugas & Sheets',
      body: 'Setiap Surat Tugas yang diunduh dari menu Jadwal otomatis masuk ke daftar penomoran ini dan langsung disinkronkan ke Google Sheets.',
      selector: '[data-tour="pn-ambil-btn"]',
    },
  ],

  scanner: [
    {
      id: 'sc-actions',
      title: 'Scan Kamera Asli HP atau Impor Foto / PDF',
      body: 'Di HP, tombol utama membuka kamera bawaan beresolusi penuh (HDR & autofokus optik) agar teks tajam. Bisa juga impor banyak foto/PDF sekaligus serta Backup & Pulihkan arsip ZIP.',
      selector: '[data-tour="scanner-actions"]',
    },
    {
      id: 'sc-tools',
      title: 'Alat PDF Cepat Tanpa Watermark',
      body: 'Gabung beberapa PDF, hapus halaman tertentu, atau ubah PDF ke Word secara lokal tanpa watermark dan tanpa underscore (_) di nama file.',
      selector: '[data-tour="scanner-pdf-tools"]',
    },
    {
      id: 'sc-archive',
      title: 'Edit Ulang & Kirim Langsung ke WhatsApp',
      body: 'Dokumen yang disimpan di arsip lokal bisa dibuka ulang untuk tambah halaman, ganti filter, pilih kategori (Surat Tugas, Invoice, Penawaran, Kuitansi, dll.), lalu kirim WA.',
      selector: '[data-tour="scanner-actions"]',
    },
  ],

  attendance: [
    {
      id: 'att-header',
      title: 'Jam Resmi WIB & Rekap Absensi Tim',
      body: 'Waktu presensi dikunci ke WIB resmi. Admin/manajemen dapat membuka "Rekap Absensi Tim" dari tombol di kanan atas.',
      selector: '[data-tour="att-header"]',
    },
    {
      id: 'att-hours',
      title: 'Absen Masuk / Pulang dengan Selfie GPS',
      body: 'Pilih status Masuk atau Pulang di bawah, ambil foto selfie (stempel koordinat & jam WIB otomatis), lalu kirim. Cuti/Sakit dari Kelola Manpower terdeteksi otomatis.',
      selector: '[data-tour="att-hours"]',
    },
  ],

  links: [
    {
      id: 'lnk-filter',
      title: 'Cari & Saring Tautan per Divisi',
      body: 'Ketik kata kunci atau pilih chip divisi untuk menemukan folder Drive, spreadsheet, dan SOP kerja lebih cepat.',
      selector: '[data-tour="links-filter-bar"]',
    },
    {
      id: 'lnk-add',
      title: 'Tambah Tautan Kerja & Proteksi PIN',
      body: 'Klik "Tambah Tautan" untuk menyimpan link penting tim. Tautan sensitif dapat dikunci dengan PIN divisi.',
      selector: '[data-tour="links-add-btn"]',
    },
  ],

  meeting: [
    {
      id: 'mtg-tabs',
      title: 'Rundown, Notulensi & Panggung Live',
      body: 'Susun daftar agenda di "Daftar Rundown", catat keputusan di "Notulensi Meeting", lalu klik "Mulai Acara" untuk mode layar penuh proyektor.',
      selector: '[data-tour="meeting-tabs"]',
    },
    {
      id: 'mtg-live',
      title: 'Timer Presenter & Materi Terintegrasi',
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

function rectsEqual(a: SpotlightRect | null, b: SpotlightRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.top - b.top) < 2 &&
    Math.abs(a.left - b.left) < 2 &&
    Math.abs(a.width - b.width) < 2 &&
    Math.abs(a.height - b.height) < 2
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
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));
  const [stepDoneToast, setStepDoneToast] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [dockOverride, setDockOverride] = useState<'auto' | 'top' | 'bottom'>('auto');

  const spotlightElRef = useRef<HTMLDivElement | null>(null);
  const cardElRef = useRef<HTMLDivElement | null>(null);
  const lastRectRef = useRef<SpotlightRect | null>(null);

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

  // Update posisi spotlight LANGSUNG ke GPU transform (0ms lag, tanpa React re-render saat scroll!)
  useEffect(() => {
    if (!isOpen) return;
    setStepDoneToast(false);

    onEnsureTab(moduleId);
    if (moduleId === 'calendar' && currentStep.ensureCalendarView) {
      onEnsureCalendarView(currentStep.ensureCalendarView);
    }

    let rafId = 0;
    let scrolledOnce = false;
    let resizeObs: ResizeObserver | null = null;
    let observedTarget: HTMLElement | null = null;

    const syncGeometry = (updateReactCardPos: boolean) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const el = findTarget(currentStep);

      if (!el) {
        if (spotlightElRef.current) spotlightElRef.current.style.opacity = '0';
        if (lastRectRef.current !== null) {
          lastRectRef.current = null;
          setTargetRect(null);
        }
        return;
      }

      if (el !== observedTarget) {
        if (resizeObs && observedTarget) resizeObs.unobserve(observedTarget);
        observedTarget = el;
        if (typeof ResizeObserver !== 'undefined') {
          if (!resizeObs) {
            resizeObs = new ResizeObserver(() => {
              if (rafId) cancelAnimationFrame(rafId);
              rafId = requestAnimationFrame(() => syncGeometry(true));
            });
          }
          resizeObs.observe(el);
        }
      }

      if (!scrolledOnce) {
        scrolledOnce = true;
        const rCheck = el.getBoundingClientRect();
        if (rCheck.top < 78 || rCheck.bottom > vh - 160) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
      }

      const r = el.getBoundingClientRect();
      const visible = r.bottom > 10 && r.top < vh - 10;
      const pad = 4;
      const nextRect: SpotlightRect = {
        top: Math.max(4, Math.round(r.top - pad)),
        left: Math.max(4, Math.round(r.left - pad)),
        width: Math.min(vw - 8, Math.round(r.width + pad * 2)),
        height: Math.min(vh - 8, Math.round(r.height + pad * 2)),
      };

      // Tulis langsung ke transform GPU agar bingkai menempel 60fps tanpa ngelag
      if (spotlightElRef.current) {
        if (visible) {
          spotlightElRef.current.style.opacity = '1';
          spotlightElRef.current.style.transform = `translate3d(${nextRect.left}px, ${nextRect.top}px, 0)`;
          spotlightElRef.current.style.width = `${nextRect.width}px`;
          spotlightElRef.current.style.height = `${nextRect.height}px`;
        } else {
          spotlightElRef.current.style.opacity = '0';
        }
      }

      const nextForState = visible ? nextRect : null;
      if (updateReactCardPos && !rectsEqual(lastRectRef.current, nextForState)) {
        lastRectRef.current = nextForState;
        setTargetRect(nextForState);
      }
    };

    // Sinkron awal saat ganti langkah (termasuk setelah DOM tab/view selesai mount)
    const t0 = setTimeout(() => syncGeometry(true), 60);
    const t1 = setTimeout(() => syncGeometry(true), 260);
    const t2 = setTimeout(() => syncGeometry(true), 520);

    let scrollEndTimer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (rafId) cancelAnimationFrame(rafId);
      // Saat scroll aktif: hanya update transform GPU (0 re-render!), lalu re-kalkulasi kartu setelah scroll berhenti 120ms
      rafId = requestAnimationFrame(() => syncGeometry(false));
      if (scrollEndTimer) clearTimeout(scrollEndTimer);
      scrollEndTimer = setTimeout(() => syncGeometry(true), 120);
    };

    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => syncGeometry(true));
    };

    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      clearTimeout(t0);
      clearTimeout(t1);
      clearTimeout(t2);
      if (scrollEndTimer) clearTimeout(scrollEndTimer);
      if (rafId) cancelAnimationFrame(rafId);
      if (resizeObs) resizeObs.disconnect();
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [isOpen, moduleId, currentStep, findTarget, onEnsureTab, onEnsureCalendarView]);

  // Mode praktik: klik elemen target -> lanjut otomatis dengan halus
  useEffect(() => {
    if (!isOpen || !currentStep.interactiveClick) return;
    let boundEl: HTMLElement | null = null;
    let advanceTimer: ReturnType<typeof setTimeout> | null = null;

    const handleTargetClick = () => {
      setStepDoneToast(true);
      if (advanceTimer) clearTimeout(advanceTimer);
      advanceTimer = setTimeout(() => {
        setStepIdx((prev) => Math.min(steps.length - 1, prev + 1));
      }, 450);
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

  // Penempatan kartu dekat elemen target, besar & jelas terbaca, dan TIDAK pernah menutupi target
  const computeCardStyle = (): React.CSSProperties => {
    const mobileBottomSafe = 74;
    const topSafe = isMobile ? 60 : 72;

    if (isMinimized) {
      return isMobile
        ? { bottom: `${mobileBottomSafe}px`, right: '10px' }
        : { bottom: '20px', right: '20px' };
    }

    if (isMobile) {
      const preferTop =
        dockOverride === 'top' ||
        (dockOverride === 'auto' &&
          Boolean(targetRect && targetRect.top + targetRect.height / 2 > viewport.h * 0.5));
      return preferTop
        ? { top: `${topSafe}px`, left: '10px', right: '10px' }
        : { bottom: `${mobileBottomSafe}px`, left: '10px', right: '10px' };
    }

    // Desktop: lebar 440px, posisi dekat elemen target (bawah / atas / samping target), bukan terbuang di pojok jauh!
    const cardW = Math.min(440, viewport.w - 32);
    const cardH = Math.max(220, cardElRef.current?.offsetHeight || 260);
    const gap = 14;

    if (dockOverride === 'top') {
      return {
        top: `${topSafe}px`,
        left: `${Math.round((viewport.w - cardW) / 2)}px`,
        width: `${cardW}px`,
      };
    }
    if (dockOverride === 'bottom') {
      return {
        bottom: '20px',
        left: `${Math.round((viewport.w - cardW) / 2)}px`,
        width: `${cardW}px`,
      };
    }

    if (!targetRect) {
      return {
        bottom: '24px',
        left: `${Math.round((viewport.w - cardW) / 2)}px`,
        width: `${cardW}px`,
      };
    }

    const spaceBelow = viewport.h - (targetRect.top + targetRect.height) - 16;
    const spaceAbove = targetRect.top - topSafe;
    const spaceLeft = targetRect.left - 16;
    const spaceRight = viewport.w - (targetRect.left + targetRect.width) - 16;

    // Posisi horizontal sejajar tengah target, dibatasi aman dalam viewport
    const alignedLeft = Math.max(
      16,
      Math.min(viewport.w - cardW - 16, Math.round(targetRect.left + targetRect.width / 2 - cardW / 2))
    );

    // 1. Tepat di bawah target bila muat lega
    if (spaceBelow >= cardH + gap) {
      return {
        top: `${Math.round(targetRect.top + targetRect.height + gap)}px`,
        left: `${alignedLeft}px`,
        width: `${cardW}px`,
      };
    }

    // 2. Tepat di atas target bila muat lega
    if (spaceAbove >= cardH + gap) {
      return {
        bottom: `${Math.round(viewport.h - targetRect.top + gap)}px`,
        left: `${alignedLeft}px`,
        width: `${cardW}px`,
      };
    }

    // 3. Di sebelah kiri target (cocok untuk sidebar kanan kalender!)
    if (spaceLeft >= cardW + gap) {
      const midTop = Math.max(
        topSafe,
        Math.min(viewport.h - cardH - 16, Math.round(targetRect.top + 16))
      );
      return {
        top: `${midTop}px`,
        left: `${Math.round(targetRect.left - cardW - gap)}px`,
        width: `${cardW}px`,
      };
    }

    // 4. Di sebelah kanan target
    if (spaceRight >= cardW + gap) {
      const midTop = Math.max(
        topSafe,
        Math.min(viewport.h - cardH - 16, Math.round(targetRect.top + 16))
      );
      return {
        top: `${midTop}px`,
        left: `${Math.round(targetRect.left + targetRect.width + gap)}px`,
        width: `${cardW}px`,
      };
    }

    // 5. Fallback untuk area besar (mis. seluruh daftar klien/tabel): dock rapi di tengah bawah (jelas & mudah dibaca)
    return {
      bottom: '20px',
      left: `${Math.round((viewport.w - cardW) / 2)}px`,
      width: `${cardW}px`,
    };
  };

  const cardStyle = computeCardStyle();

  const toggleDockEdge = () => {
    setDockOverride((prev) => {
      if (prev === 'top') return 'bottom';
      if (prev === 'bottom') return 'top';
      const currentlyNearTop =
        typeof cardStyle.top === 'string' && parseInt(cardStyle.top, 10) < viewport.h * 0.45;
      return currentlyNearTop ? 'bottom' : 'top';
    });
  };

  return (
    <div data-tour-overlay="true" className="fixed inset-0 z-[95] pointer-events-none">
      {/* Bingkai Fokus GPU 60fps: selalu menempel mulus tanpa lag saat scroll & TIDAK mengunci klik */}
      <div
        ref={spotlightElRef}
        className="fixed top-0 left-0 rounded-xl ring-[2.5px] ring-emerald-500 ring-offset-2 ring-offset-white/90 bg-emerald-500/[0.05] pointer-events-none will-change-transform"
        style={{
          opacity: targetRect && !isMinimized ? 1 : 0,
          transform: targetRect
            ? `translate3d(${targetRect.left}px, ${targetRect.top}px, 0)`
            : 'translate3d(-9999px, -9999px, 0)',
          width: targetRect ? `${targetRect.width}px` : '0px',
          height: targetRect ? `${targetRect.height}px` : '0px',
        }}
      >
        {/* Tag langkah di pojok kanan atas bingkai (tidak menabrak judul di sebelah kiri) */}
        <span className="absolute -top-3 right-3 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-[10.5px] font-extrabold shadow-md border-2 border-white whitespace-nowrap">
          <Sparkles className="h-2.5 w-2.5" />
          Langkah {stepIdx + 1}/{steps.length}
        </span>
      </div>

      {/* Kartu Panduan Praktik Proper: Lega, Jelas Terbaca, Dekat Target, Bisa Geser & Lipat */}
      <div
        ref={cardElRef}
        data-tour-overlay="true"
        className="fixed z-[96] pointer-events-auto"
        style={cardStyle}
      >
        {isMinimized ? (
          <div className="inline-flex items-center gap-2.5 bg-slate-900 text-white border-2 border-emerald-500 rounded-full px-4 py-2.5 shadow-2xl">
            <Sparkles className="h-4 w-4 text-emerald-400 shrink-0" />
            <span className="text-xs sm:text-sm font-extrabold whitespace-nowrap">
              Panduan {meta.shortLabel} ({stepIdx + 1}/{steps.length})
            </span>
            <button
              type="button"
              onClick={() => setIsMinimized(false)}
              className="px-2.5 py-1 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Buka
            </button>
            <button
              type="button"
              onClick={handleCloseCleanly}
              className="p-1 text-slate-400 hover:text-white rounded-full cursor-pointer"
              title="Tutup panduan"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="bg-white border-2 border-emerald-600 rounded-2xl shadow-[0_20px_50px_rgba(15,23,42,0.22)] overflow-hidden">
            {/* Progress Bar */}
            <div className="h-1.5 w-full bg-slate-100">
              <div
                className="h-full bg-emerald-600 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* Header Kartu */}
            <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-emerald-700 text-white shrink-0">
                  {meta.shortLabel}
                </span>
                <span className="text-xs font-bold text-slate-600 font-mono shrink-0">
                  Langkah {stepIdx + 1} / {steps.length}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={toggleDockEdge}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-200/80 cursor-pointer"
                  title="Pindahkan kartu ke sisi atas atau bawah"
                >
                  <ArrowUpDown className="h-3.5 w-3.5" />
                  <span>Geser</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMinimized(true)}
                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/80 rounded-lg cursor-pointer"
                  title="Lipat sementara agar layar 100% lega"
                >
                  <Minimize2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleCloseCleanly}
                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                  title="Tutup panduan (Esc)"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Konten Detail & Jelas Terbaca */}
            <div className="px-4 sm:px-5 py-3.5 space-y-2.5 max-h-[52vh] overflow-y-auto">
              <h4 className="font-extrabold text-slate-950 text-sm sm:text-base leading-snug">
                {currentStep.title}
              </h4>
              <p className="text-xs sm:text-[13.5px] text-slate-700 leading-relaxed">
                {currentStep.body}
              </p>

              {currentStep.points && currentStep.points.length > 0 && (
                <ul className="space-y-1.5 pt-0.5">
                  {currentStep.points.map((pt, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 text-xs sm:text-[13px] text-slate-700 leading-snug"
                    >
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              )}

              {currentStep.actionHint && !stepDoneToast && (
                <p className="text-xs sm:text-[12.5px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  {currentStep.actionHint}
                </p>
              )}

              {stepDoneToast && (
                <p className="text-xs sm:text-[12.5px] font-extrabold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-xl px-3 py-2 flex items-center gap-2">
                  <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>Mantap! Melanjutkan ke langkah berikutnya...</span>
                </p>
              )}
            </div>

            {/* Step Dots Interaktif + Tombol Navigasi */}
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                disabled={stepIdx === 0}
                onClick={() => setStepIdx((prev) => Math.max(0, prev - 1))}
                className="text-xs font-bold text-slate-700 hover:text-slate-950 bg-white px-3 py-1.5 rounded-xl border border-slate-200 disabled:opacity-35 cursor-pointer inline-flex items-center gap-1"
              >
                <ChevronLeft className="h-4 w-4" />
                <span>Kembali</span>
              </button>

              {/* Titik lompat langkah cepat */}
              <div className="hidden sm:flex items-center gap-1.5">
                {steps.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStepIdx(idx)}
                    className={`h-2 rounded-full transition-all cursor-pointer ${
                      idx === stepIdx
                        ? 'w-5 bg-emerald-600'
                        : idx < stepIdx
                          ? 'w-2 bg-emerald-300 hover:bg-emerald-500'
                          : 'w-2 bg-slate-300 hover:bg-slate-400'
                    }`}
                    title={`Langkah ${idx + 1}: ${s.title}`}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                {!isLastStep && (
                  <button
                    type="button"
                    onClick={handleCloseCleanly}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 px-2.5 py-1.5 rounded-xl cursor-pointer"
                  >
                    Tutup
                  </button>
                )}
                <button
                  type="button"
                  onClick={
                    isLastStep ? handleCloseCleanly : () => setStepIdx((prev) => prev + 1)
                  }
                  className="text-xs font-extrabold bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-1.5 rounded-xl cursor-pointer inline-flex items-center gap-1 active:scale-95 shadow-xs"
                >
                  <span>{isLastStep ? 'Selesai' : 'Lanjut'}</span>
                  {!isLastStep && <ChevronRight className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
