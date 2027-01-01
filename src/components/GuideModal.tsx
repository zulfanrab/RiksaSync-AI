/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  BookOpen,
  Inbox,
  Calendar,
  FileText,
  AlertTriangle,
  MessageSquare,
  Link2,
  Play,
  ArrowRight,
  CheckCircle2,
  Lightbulb,
  PhoneCall,
} from 'lucide-react';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { APP_VERSION_LABEL } from '../lib/appVersion';
import type { TourChapterId } from './InteractiveTour';

interface GuideModalProps {
  onClose: () => void;
  onStartTour?: (chapterId?: TourChapterId) => void;
}

type ChapterId =
  | 'waiting_list'
  | 'calendar_plotting'
  | 'followup_klien'
  | 'surat_tugas'
  | 'hasil_kendala'
  | 'whatsapp_ai'
  | 'akses_lainnya';

interface GuideChapter {
  id: ChapterId;
  group: 'core' | 'support';
  label: string;
  badge: string;
  icon: React.ComponentType<{ className?: string }>;
  tourChapter?: TourChapterId;
  title: string;
  subtitle: string;
  flowSteps?: string[];
  bullets: { heading: string; text: string }[];
  tips: string[];
  subCards?: { emoji: string; name: string; desc: string }[];
  image?: string;
}

const CHAPTERS: GuideChapter[] = [
  {
    id: 'waiting_list',
    group: 'core',
    label: 'Waiting List (Antrean PO)',
    badge: 'Bab 1',
    icon: Inbox,
    tourChapter: 'waiting',
    title: 'Bab 1: Waiting List — Antrean PO Anti-Kelewat Unit',
    subtitle:
      'Wadah tektokan antara Tim Admin & Admin Teknik untuk mencatat permintaan klien sebelum punya tanggal fix di kalender.',
    flowSteps: [
      'PO / Request Klien Masuk',
      'Input di Waiting List',
      'Admin Teknik Plot → Draft',
      'Fix → Scheduled',
    ],
    bullets: [
      {
        heading: 'Minimal Cukup Pilih Bulan',
        text: 'Kalau klien hanya bilang "minta bulan Desember", cukup pilih Target Bulan saja. Pilihan Minggu (1–4) dan Tanggal Harapan bersifat opsional.',
      },
      {
        heading: 'Lacak Unit PO Satu per Satu',
        text: 'Masukkan seluruh nama alat beserta jumlah (Qty) memakai autofill yang sama dengan Form Jadwal. Tiap unit ditandai ⬜ Belum Dijadwalkan atau ✅ Terjadwal.',
      },
      {
        heading: 'Plot 1-Klik & Bisa Pecah Multi-Tanggal',
        text: 'Klik "Plot ke Jadwal", centang unit yang mau dikerjakan pada tanggal tersebut (mis. 2 dari 4 unit dulu). Form Jadwal langsung terisi otomatis tanpa ketik ulang — sisanya tetap aman menunggu dengan status "Terjadwal Sebagian".',
      },
      {
        heading: 'Auto-Cek Duplikat & Auto-Buka Ulang',
        text: 'Kalau klien sudah punya jadwal di kalender, muncul tombol "Tautkan" agar tidak ganda. Jika suatu jadwal dihapus atau dibatalkan, unitnya otomatis kembali terbuka di Waiting List.',
      },
      {
        heading: 'Terbuka Untuk Semua Tim + Jejak Audit',
        text: 'Seluruh karyawan bisa menambah & mengedit antrean. Nama penginput dan pengedit terakhir tercatat otomatis di bagian bawah setiap kartu.',
      },
    ],
    tips: [
      'Di layar Laptop/Desktop, buka Sidebar kanan kalender → tab "Waiting List" supaya bisa melihat tanggal kosong di kalender sambil klik "Plot ke Jadwal" di sampingnya.',
      'Kartu yang melewati bulan target tapi masih punya unit belum terjadwal otomatis diberi tanda merah "Lewat Target Bulan" di posisi paling atas.',
    ],
  },
  {
    id: 'followup_klien',
    group: 'core',
    label: 'Follow Up Klien (2027)',
    badge: 'Baru',
    icon: PhoneCall,
    tourChapter: 'followup',
    title: 'Follow Up Klien — CRM Harian, Reach-Out & Laporan Manajemen',
    subtitle:
      'Satu halaman khusus untuk memantau klien lama maupun baru, mencatat interaksi < 30 detik, dan mengukur retensi layanan Aksara.',
    flowSteps: [
      'Pilih / Tambah Klien',
      'Catat FU (< 30 dtk)',
      'Pantau Telat & Reach-Out',
      'Laporan WA / PDF',
    ],
    bullets: [
      {
        heading: 'Satu Master Klien untuk Seluruh Aplikasi',
        text: 'Data klien tersimpan terpusat di tabel Master Klien yang sama dengan Jadwal & Waiting List — saat mengetik klien baru, sistem otomatis mendeteksi nama mirip agar tidak dobel.',
      },
      {
        heading: '4 Kartu Angka Klikable & Urutan Prioritas',
        text: 'Klik kartu Telat FU, Jadwal Hari Ini, Waktunya Reach-Out (H-3 bulan sebelum jatuh tempo), atau Lewat Jatuh Tempo untuk langsung memfilter daftar klien.',
      },
      {
        heading: 'Input < 30 Detik + Anti-Hilang & Audit Trail',
        text: 'Tanggal, PIC internal, dan kanal terakhir terisi otomatis. Jika koneksi gagal saat simpan, isian tidak hilang. FU yang salah input bisa diedit atau dihapus sambil mencatat siapa & kapan.',
      },
      {
        heading: 'Laporan Manajemen (Salin WA & Ekspor PDF)',
        text: 'Bagian Ringkasan Bulan Ini menampilkan Klien Dihubungi, Deal Baru, Retensi Siklus %, grafik 6 bulan, dan daftar Evaluasi Klien Tidak Lanjut siap kirim ke WA atau unduh PDF.',
      },
    ],
    tips: [
      'Di HP, tab Follow Up tersedia langsung di baris navigasi bawah sehingga Marsya bisa mencatat FU 1 sentuhan dari lapangan.',
      'Semua angka jatuh tempo & batas pengingat (default 7 hari / 12 bulan / 3 bulan) bisa disesuaikan lewat tombol Pengaturan di pojok kanan atas modul Follow Up.',
    ],
  },
  {
    id: 'calendar_plotting',
    group: 'core',
    label: 'Kalender, Draft & Plotting',
    badge: 'Bab 2',
    icon: Calendar,
    tourChapter: 'calendar',
    title: 'Bab 2: Kalender Jadwal, Status Draft & Plotting Tim',
    subtitle:
      'Mengatur pelaksanaan lapangan dengan perbedaan jelas antara antrean, rencana tanggal (Draft), jadwal resmi, dan selesai.',
    flowSteps: ['Draft (Calon Tgl)', 'Scheduled (Fix)', 'Completed (Selesai)', 'Cancelled (Batal)'],
    bullets: [
      {
        heading: '4 Mode Tampilan Praktis',
        text: 'Gunakan toggle Bulanan, Mingguan, daftar Agenda (lengkap dengan pencarian & filter jenis agenda), serta Waiting List langsung dari satu halaman kalender.',
      },
      {
        heading: 'Arti Warna Status Jadwal',
        text: 'Draft (abu putus-putus) = calon tanggal belum fix • Scheduled (biru) = jadwal resmi sudah fix • Completed (hijau) = pekerjaan selesai • Cancelled (merah) = dibatalkan.',
      },
      {
        heading: 'Autofill Klien, Alamat & Alat K3',
        text: 'Saat mengetik nama klien lama, nama PIC, nomor WA, dan alamat otomatis terisi dari database & riwayat jadwal terbaru. Nama alat juga otomatis mendeteksi kategori SKP (PTP, PAA, PUBT, E&E, Listrik, Petir, TKPK, IPK).',
      },
      {
        heading: 'Cek Bentrok & Rekomendasi Tim AI',
        text: 'Sistem menampilkan siapa yang sedang absen (Sakit/Cuti/Izin) atau sudah punya jadwal di tanggal sama agar tidak terjadi double booking.',
      },
      {
        heading: 'Ekspor PDF Jadwal Aktif',
        text: 'Klik tombol "PDF" di kanan atas kalender untuk mengunduh rekap jadwal operasional bulan yang sedang dibuka.',
      },
    ],
    tips: [
      'Gunakan tombol "Tambah Plotting Baru" hanya jika jadwal sudah langsung punya tanggal pasti; jika masih menunggu kepastian, masukkan ke Waiting List dulu.',
    ],
    image: '/guide/add_plotting.png',
  },
  {
    id: 'surat_tugas',
    group: 'core',
    label: 'Surat Tugas, TTD & Folder',
    badge: 'Bab 3',
    icon: FileText,
    tourChapter: 'surat_tugas',
    title: 'Bab 3: Cetak Surat Tugas, TTD Digital & Folder Simpan',
    subtitle:
      'Membuat file Word (.docx) dan PDF (.pdf) resmi identik langsung dari kartu jadwal di kalender.',
    flowSteps: ['Klik Jadwal', 'Tombol ST/SPPD', 'Cek Nomor & TTD', 'Simpan Word / PDF'],
    bullets: [
      {
        heading: 'Nomor Surat Otomatis Sinkron',
        text: 'Sistem mengusulkan nomor urut terbaru dari database Penomoran Surat. Nomor masih bisa disesuaikan manual jika diperlukan.',
      },
      {
        heading: 'Lampiran SPPD & Visum Default OFF',
        text: 'Secara default hanya mencetak 1 halaman (Surat Tugas saja) dengan nama Direktur resmi "HABSI GUFIRA PRADANA, S.AP.". Centang kotak SPPD hanya ketika membutuhkan Halaman 2.',
      },
      {
        heading: 'Tanda Tangan Digital / Stempel / TTD Basah',
        text: 'Bisa gambar TTD langsung di pad, upload foto TTD/stempel (latar putih otomatis dibersihkan), atau pilih dari Koleksi 1-Tap. Jika dikosongkan, ruang TTD basah otomatis dibuat lega (±2.2 cm) tanpa meluber ke Halaman 2.',
      },
      {
        heading: 'Langsung Simpan ke Folder Kerja Pilihan',
        text: 'Di Chrome/Edge Desktop, klik "Pilih Folder" sekali agar file Word/PDF langsung masuk ke folder kerja pilihanmu (tidak menumpuk di folder Downloads). Status berhasil selalu muncul tepat di atas tombol Download.',
      },
    ],
    tips: [
      'Penyimpanan langsung ke folder tidak memunculkan pop-up bar Downloads browser — cek langsung di folder pilihan atau baca banner hijau di atas tombol simpan.',
      'Koleksi TTD/stempel tersimpan di perangkat (berbagi koleksi dengan fitur Scan & Arsip).',
    ],
  },
  {
    id: 'hasil_kendala',
    group: 'core',
    label: 'Lapor Hasil & Kendala',
    badge: 'Bab 4',
    icon: AlertTriangle,
    tourChapter: 'kendala',
    title: 'Bab 4: Lapor Hasil Riksa & Sinkronisasi Kendala & Revisi',
    subtitle:
      'Menghubungkan laporan hasil di kalender secara 2 arah dengan tab Kendala & Revisi supaya temuan tidak tercecer.',
    flowSteps: ['Lapor Hasil di Jadwal', 'Tandai Unit Kendala', 'Auto-Masuk Tab Kendala', 'Jadwalkan Tindak Lanjut'],
    bullets: [
      {
        heading: 'Checklist per Unit di Lapangan',
        text: 'Dari kartu jadwal di kalender, klik "Lapor Hasil". Centang tiap unit: Selesai, Belum, atau Kendala — lengkap dengan catatan singkat dan link dokumentasi/BA.',
      },
      {
        heading: 'Sinkron 2 Arah ke Kendala & Revisi',
        text: 'Setiap jadwal yang memiliki kendala otomatis tercatat di tab "Kendala & Revisi" dengan kategori objek (PTP, PAA, PUBT, Listrik, dll.) dan jenis tindak lanjut (Perbaikan Teknis, Data & Laporan, Uji/Ukur Ulang, Menghadap Spesialis, Koordinasi).',
      },
      {
        heading: '1-Klik Jadwal Lanjutan / Ukur Ulang',
        text: 'Dari daftar Kendala, klik tombol jadwalkan tindak lanjut untuk membuka Form Jadwal yang sudah terisi klien, unit sisa, dan catatan kendalanya.',
      },
      {
        heading: 'Status Pantauan Terpadu',
        text: 'Saat tim memperbarui status kendala menjadi Proses atau Selesai di tab Kendala, status pada laporan jadwal asalnya otomatis ikut terbarui.',
      },
    ],
    tips: [
      'Angka merah pada tab "Kendala & Revisi" menandakan jumlah temuan aktif (Belum / Proses) yang masih perlu dipantau tim.',
    ],
  },
  {
    id: 'whatsapp_ai',
    group: 'support',
    label: 'WhatsApp & Asisten AI',
    badge: 'Pendukung',
    icon: MessageSquare,
    tourChapter: 'lainnya',
    title: 'Menu Pendukung: WhatsApp Dispatcher & Asisten AI',
    subtitle: 'Mempercepat koordinasi harian grup tim lapangan tanpa salin-tempel manual.',
    bullets: [
      {
        heading: 'WhatsApp Dispatcher',
        text: 'Terletak di bawah kalender. Otomatis menyusun format pesan jadwal harian lengkap (klien, jam operasional, lokasi, personel bertugas, dan catatan K3) — tinggal klik kirim ke grup WA.',
      },
      {
        heading: 'AksaraSync AI Assistant (Ctrl+J)',
        text: 'Bisa diajak tanya jawab soal jadwal tanggal tertentu, siapa yang kosong, membuat ringkasan harian, hingga membuat draf jadwal langsung dari kalimat obrolan biasa.',
      },
    ],
    tips: [
      'Di layar HP, Asisten AI bisa dibuka lewat tombol "AI Chat" di navbar atas supaya tidak menutupi navigasi bawah.',
    ],
    image: '/guide/dashboard_main.png',
  },
  {
    id: 'akses_lainnya',
    group: 'support',
    label: 'Akses Cepat & Menu Lainnya',
    badge: 'Pendukung',
    icon: Link2,
    tourChapter: 'lainnya',
    title: 'Menu Pendukung: Akses Cepat Divisi & Modul Kantor Lainnya',
    subtitle: 'Ringkasan singkat fungsi tiap menu tambahan di AksaraSync AI (dipisah rapi per fitur).',
    bullets: [],
    subCards: [
      {
        emoji: '🔗',
        name: 'Akses Cepat Divisi',
        desc: 'Kumpulan tautan penting per divisi (Google Drive, Spreadsheet, portal Disnaker, dll.). Mendukung kunci PIN dan penanggung jawab per tautan.',
      },
      {
        emoji: '📍',
        name: 'Absensi Karyawan',
        desc: 'Presensi Masuk/Pulang/Sakit/Cuti lengkap dengan lokasi (Kantor, On Site, WFH). Terhubung dengan penanda otomatis di kalender agar tim yang sedang absen tidak salah di-plot.',
      },
      {
        emoji: '📜',
        name: 'Penomoran Surat',
        desc: 'Buku register nomor surat resmi lintas jenis dokumen (termasuk Surat Tugas & SPPD) yang langsung tersinkron ke modal cetak Surat Tugas.',
      },
      {
        emoji: '📷',
        name: 'Scan & Arsip (PDF Tanpa Watermark)',
        desc: 'Pemindai dokumen lokal (auto-crop AI, hilangkan bayangan, Magic Color), tempel TTD/stempel, upload & edit PDF multi-halaman, konversi PDF → Word (.docx), dan kirim cepat ke WA.',
      },
      {
        emoji: '🎤',
        name: 'Monthly Meeting',
        desc: 'Mode rapat bulanan dengan rundown, timer sesi, link materi terintegrasi, dan panel notulensi bersama.',
      },
      {
        emoji: '👥',
        name: 'Kelola Manpower (Admin)',
        desc: 'Khusus akun Admin/Manager: mengatur data karyawan, lisensi SKP, dan pencatatan absen/cuti tim.',
      },
    ],
    tips: [
      'Gunakan ikon "?" kecil di area Kalender atau Waiting List kapan pun kamu ingin mengulang Tur Praktik Interaktif tanpa harus membuka seluruh buku panduan.',
    ],
  },
];

export default function GuideModal({ onClose, onStartTour }: GuideModalProps) {
  const [activeId, setActiveId] = useState<ChapterId>('waiting_list');
  const backdropProps = useBackdropDismiss(onClose, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const activeChapter = CHAPTERS.find(c => c.id === activeId) || CHAPTERS[0];
  const coreChapters = CHAPTERS.filter(c => c.group === 'core');
  const supportChapters = CHAPTERS.filter(c => c.group === 'support');

  const handleLaunchTour = (chapterId?: TourChapterId) => {
    onClose();
    if (onStartTour) onStartTour(chapterId);
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-[70] overflow-y-auto flex items-center justify-center p-2.5 sm:p-4 bg-slate-900/50 backdrop-blur-sm"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col text-slate-800 overflow-hidden w-full max-w-5xl h-[92vh] md:h-[82vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-4 sm:px-6 py-3.5 sm:py-4 shrink-0 bg-slate-50 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="bg-emerald-100 p-2 rounded-xl text-emerald-700 border border-emerald-200 shrink-0">
              <BookOpen className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-slate-800 text-sm sm:text-base tracking-tight truncate">
                Panduan Lengkap AksaraSync AI ({APP_VERSION_LABEL})
              </h3>
              <p className="text-[10.5px] text-slate-500 truncate">
                Fokus alur Jadwal hulu → hilir (Waiting List, Kalender, Surat Tugas, Kendala) &amp;
                menu pendukung
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onStartTour && (
              <button
                type="button"
                onClick={() => handleLaunchTour(activeChapter.tourChapter || 'waiting')}
                className="hidden sm:flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold px-3 py-1.5 rounded-xl border border-emerald-700 cursor-pointer shadow-2xs active:scale-95"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>Mulai Tur Praktik</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-200/60 transition-all cursor-pointer"
              title="Tutup Panduan"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body Split */}
        <div className="flex-1 flex overflow-hidden flex-col md:flex-row min-h-0">
          {/* Sidebar Menu */}
          <div className="w-full md:w-64 bg-slate-50 border-b md:border-b-0 md:border-r border-slate-100 p-3 md:p-4 flex flex-row md:flex-col gap-1.5 overflow-x-auto md:overflow-x-visible md:overflow-y-auto shrink-0 scrollbar-none">
            <span className="hidden md:block text-[9.5px] font-black uppercase tracking-wider text-slate-400 px-2 pt-1 pb-0.5">
              Alur Utama Jadwal
            </span>
            {coreChapters.map(chap => {
              const Icon = chap.icon;
              const isActive = chap.id === activeId;
              return (
                <button
                  key={chap.id}
                  type="button"
                  onClick={() => setActiveId(chap.id)}
                  className={`w-auto md:w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer text-left border ${
                    isActive
                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200/80'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-white' : 'text-emerald-600'}`}
                  />
                  <div className="min-w-0">
                    <span className="block truncate leading-tight">{chap.label}</span>
                    <span
                      className={`hidden md:block text-[9px] font-semibold mt-0.5 ${
                        isActive ? 'text-emerald-100' : 'text-slate-400'
                      }`}
                    >
                      {chap.badge}
                    </span>
                  </div>
                </button>
              );
            })}

            <div className="hidden md:block border-t border-slate-200/80 my-2" />
            <span className="hidden md:block text-[9.5px] font-black uppercase tracking-wider text-slate-400 px-2 pb-0.5">
              Menu Pendukung &amp; Akses Cepat
            </span>
            {supportChapters.map(chap => {
              const Icon = chap.icon;
              const isActive = chap.id === activeId;
              return (
                <button
                  key={chap.id}
                  type="button"
                  onClick={() => setActiveId(chap.id)}
                  className={`w-auto md:w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer text-left border ${
                    isActive
                      ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200/80'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-white' : 'text-indigo-600'}`}
                  />
                  <span className="truncate">{chap.label}</span>
                </button>
              );
            })}
          </div>

          {/* Content Panel */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-7 space-y-5 min-h-0">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                    activeChapter.group === 'core'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  }`}
                >
                  {activeChapter.group === 'core' ? 'Alur Utama Jadwal' : 'Menu Pendukung'} •{' '}
                  {activeChapter.badge}
                </span>

                {onStartTour && activeChapter.tourChapter && (
                  <button
                    type="button"
                    onClick={() => handleLaunchTour(activeChapter.tourChapter)}
                    className="text-[11px] font-extrabold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    <span>Praktikkan Bab Ini (Tur Interaktif)</span>
                  </button>
                )}
              </div>

              <h4 className="font-extrabold text-slate-800 text-base sm:text-lg tracking-tight leading-snug">
                {activeChapter.title}
              </h4>
              <p className="text-xs text-slate-500 leading-relaxed font-medium">
                {activeChapter.subtitle}
              </p>
            </div>

            {/* Flow Diagram Hulu -> Hilir */}
            {activeChapter.flowSteps && activeChapter.flowSteps.length > 0 && (
              <div className="bg-gradient-to-r from-emerald-50 via-teal-50/60 to-blue-50/60 border border-emerald-200/70 rounded-xl p-3 flex flex-wrap items-center gap-1.5">
                {activeChapter.flowSteps.map((step, i) => (
                  <React.Fragment key={step}>
                    <span className="text-[10.5px] font-extrabold bg-white text-slate-800 border border-emerald-200 px-2.5 py-1 rounded-lg shadow-2xs">
                      {i + 1}. {step}
                    </span>
                    {i < activeChapter.flowSteps!.length - 1 && (
                      <ArrowRight className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}

            {/* Main Bullet Points */}
            {activeChapter.bullets.length > 0 && (
              <div className="space-y-2.5">
                {activeChapter.bullets.map((b, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2.5 bg-slate-50/70 border border-slate-200/70 rounded-xl p-3 text-xs leading-relaxed"
                  >
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                    <p className="text-slate-600">
                      <strong className="text-slate-800 font-extrabold">{b.heading}: </strong>
                      <span>{b.text}</span>
                    </p>
                  </div>
                ))}
              </div>
            )}

            {/* Sub-cards for "Akses Cepat & Menu Lainnya" */}
            {activeChapter.subCards && activeChapter.subCards.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {activeChapter.subCards.map(card => (
                  <div
                    key={card.name}
                    className="border border-slate-200 bg-white rounded-xl p-3.5 space-y-1 shadow-2xs"
                  >
                    <h5 className="font-extrabold text-slate-800 text-xs flex items-center gap-1.5">
                      <span className="text-sm leading-none">{card.emoji}</span>
                      <span>{card.name}</span>
                    </h5>
                    <p className="text-[11px] text-slate-600 leading-relaxed">{card.desc}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Tips Box */}
            {activeChapter.tips.length > 0 && (
              <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5 space-y-1.5">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                  <Lightbulb className="h-3.5 w-3.5 text-amber-600" />
                  Tips Penting Anti-Error
                </span>
                <ul className="space-y-1 text-xs text-amber-900/90 leading-relaxed list-disc pl-4">
                  {activeChapter.tips.map((tip, i) => (
                    <li key={i}>{tip}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Optional Screenshot */}
            {activeChapter.image && (
              <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-100/60 max-h-56 relative shadow-sm">
                <img
                  src={activeChapter.image}
                  alt={activeChapter.label}
                  className="w-full h-full object-cover object-top"
                />
                <div className="absolute bottom-2 left-2 bg-slate-900/65 text-white text-[9px] font-mono px-2 py-0.5 rounded font-bold tracking-wider">
                  ILUSTRASI TAMPILAN
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border-t border-slate-100 px-4 sm:px-6 py-3 shrink-0">
          <span className="text-[10px] text-slate-400 font-semibold">
            AksaraSync AI • Panduan Operasional {APP_VERSION_LABEL}
          </span>
          <div className="flex items-center gap-2">
            {onStartTour && (
              <button
                type="button"
                onClick={() => handleLaunchTour(activeChapter.tourChapter)}
                className="sm:hidden px-3 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-300 text-xs font-extrabold rounded-xl flex items-center gap-1 cursor-pointer"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>Tur Praktik</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 sm:py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold rounded-xl transition-all active:scale-95 cursor-pointer"
            >
              Tutup Panduan
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
