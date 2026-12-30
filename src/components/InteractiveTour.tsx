/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { X, ChevronLeft, ChevronRight, SkipForward, CheckCircle2, Sparkles } from 'lucide-react';
import { markTourCompleted } from '../lib/appVersion';

export type TourChapterId = 'waiting' | 'calendar' | 'surat_tugas' | 'kendala' | 'lainnya';

export interface TourChapterMeta {
  id: TourChapterId;
  label: string;
  shortLabel: string;
  emoji: string;
}

export const TOUR_CHAPTERS: TourChapterMeta[] = [
  { id: 'waiting', label: 'Waiting List', shortLabel: 'Waiting', emoji: '📥' },
  { id: 'calendar', label: 'Kalender & Draft', shortLabel: 'Kalender', emoji: '📅' },
  { id: 'surat_tugas', label: 'Surat Tugas', shortLabel: 'Surat Tugas', emoji: '📄' },
  { id: 'kendala', label: 'Hasil & Kendala', shortLabel: 'Kendala', emoji: '⚠️' },
  { id: 'lainnya', label: 'Akses Cepat & Lainnya', shortLabel: 'Lainnya', emoji: '🔗' },
];

interface TourStepDef {
  id: string;
  chapter: TourChapterId;
  title: string;
  body: string;
  tip?: string;
  selector?: string;
  mobileSelector?: string;
  ensureTab?: 'calendar';
  ensureCalendarView?: 'monthly' | 'waiting';
  interactiveClick?: boolean;
  actionHint?: string;
}

const TOUR_STEPS: TourStepDef[] = [
  // BAB 1: Waiting List
  {
    id: 'wl-intro',
    chapter: 'waiting',
    title: 'Bab 1 • Kenalan dengan Waiting List',
    body: 'Tombol ini membuka wadah khusus untuk PO & permintaan klien yang belum punya tanggal fix. Tanggal di kalender jadi tetap bersih tanpa tumpukan draft!',
    tip: 'Kamu bisa klik langsung tombol yang disorot ini untuk langsung mencoba!',
    selector: '[data-tour="view-waiting-btn"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
    interactiveClick: true,
    actionHint: 'Klik tombol "Waiting List" yang menyala atau tekan Lanjut',
  },
  {
    id: 'wl-add',
    chapter: 'waiting',
    title: 'Catat PO & Daftar Unit (Anti-Kelewat)',
    body: 'Tim Admin cukup tekan "+ Tambah Antrean", pilih nama klien (autofill PIC/alamat/alat!), pilih minimal Target Bulan saja, lalu masukkan semua unit dari PO beserta jumlahnya.',
    tip: 'Semua akun karyawan boleh menambah & mengedit — riwayat siapa yang input/ubah tercatat otomatis di tiap kartu.',
    selector: '[data-tour="wl-add-btn"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'waiting',
  },
  {
    id: 'wl-plot',
    chapter: 'waiting',
    title: 'Alur Plot 1-Klik & Pecah Multi-Tanggal',
    body: 'Di area kartu ini, tiap unit dilacak satu per satu (⬜ Belum / ✅ Terjadwal). Klik "Plot ke Jadwal" untuk mengisi Form Jadwal otomatis — bahkan bisa centang sebagian unit jika 1 PO harus dipecah beda hari!',
    tip: 'Kalau jadwal di kalender dihapus atau dibatalkan, unitnya otomatis terbuka lagi di Waiting List agar tidak pernah hilang.',
    selector: '[data-tour="wl-area"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'waiting',
  },

  // BAB 2: Kalender, Draft & Plotting
  {
    id: 'cal-views',
    chapter: 'calendar',
    title: 'Bab 2 • Mode Tampilan Kalender',
    body: 'Pindah bebas antara Bulanan, Mingguan, daftar Agenda, dan Waiting List sesuai gaya kerja tim. Di layar laptop, sidebar kanan juga bisa langsung menampilkan Waiting List berdampingan dengan kalender!',
    selector: '[data-tour="calendar-views"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
  },
  {
    id: 'cal-legend',
    chapter: 'calendar',
    title: 'Arti Status: Draft vs Scheduled vs Completed',
    body: 'Bedanya jelas: Waiting List = belum punya tanggal, Draft = calon tanggal (belum fix), Scheduled = fix jalan, Completed = selesai. Prioritas P1 (Merah), P2 (Kuning), P3 (Hijau).',
    selector: '[data-tour="calendar-legend"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
  },
  {
    id: 'cal-add',
    chapter: 'calendar',
    title: 'Tambah Plotting Langsung',
    body: 'Untuk agenda mendadak yang sudah langsung punya tanggal pasti, gunakan tombol "Tambah Plotting Baru" ini. Form otomatis menyarankan tenaga ahli berlisensi SKP yang tidak bentrok jadwal.',
    selector: '[data-tour="add-plotting-btn"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
  },

  // BAB 3: Surat Tugas
  {
    id: 'st-overview',
    chapter: 'surat_tugas',
    title: 'Bab 3 • Cetak Surat Tugas & TTD Digital',
    body: 'Klik tanggal/jadwal mana saja di kalender, lalu tekan tombol "ST/SPPD" pada kartu jadwal untuk membuka pencetakan Surat Tugas otomatis (Word .docx & PDF identik).',
    tip: 'Lampiran SPPD & Visum kini otomatis OFF (cetak 1 halaman saja). Centang hanya jika butuh SPPD.',
    selector: '[data-tour="calendar-sidebar"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
  },
  {
    id: 'st-features',
    chapter: 'surat_tugas',
    title: 'Tanda Tangan Digital & Folder Simpan Lokal',
    body: 'Di dalam modal Surat Tugas, kamu bisa memasang TTD/stempel digital (atau biarkan kosong untuk TTD basah dengan ruang lega), dan memilih Folder Tujuan Simpan lokal di Chrome/Edge Desktop supaya file langsung masuk folder kerja!',
    tip: 'Semua rincian lengkapnya juga ada di tombol "Panduan" → Bab 3 (Surat Tugas).',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
  },

  // BAB 4: Hasil Riksa & Kendala
  {
    id: 'kendala-tab',
    chapter: 'kendala',
    title: 'Bab 4 • Lapor Hasil & Kendala (2 Arah)',
    body: 'Setelah kegiatan di lapangan selesai, buka jadwal dan klik "Lapor Hasil". Jika ada unit belum selesai atau berkendala, catatan otomatis tersinkron ke tab "Kendala & Revisi" ini!',
    tip: 'Dari tab Kendala, kamu juga bisa jadwalkan kunjungan lanjutan/ukur ulang dengan 1 klik tanpa mengetik ulang.',
    selector: '[data-tour="tab-kendala"]',
    mobileSelector: '[data-tour-mobile="tab-kendala"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
  },

  // BAB 5: Akses Cepat & Menu Lainnya
  {
    id: 'links-tab',
    chapter: 'lainnya',
    title: 'Bab 5 • Akses Cepat & Menu Pendukung',
    body: 'Tab "Akses Cepat Divisi" menyimpan seluruh link penting (Drive, Sheet, Disnaker) yang bisa diamankan PIN. Di menu sebelah juga tersedia Absensi, Penomoran Surat, Scan & Arsip PDF, dan Monthly Meeting.',
    selector: '[data-tour="tab-links"]',
    mobileSelector: '[data-tour-mobile="tab-links"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
  },
  {
    id: 'replay-help',
    chapter: 'lainnya',
    title: 'Bisa Ulangi Tur Kapan Saja!',
    body: 'Selesai! Kalau suatu saat lupa atau ada anggota tim baru, klik ikon "?" kecil di area Kalender atau Waiting List untuk mengulang tur praktik ini, atau klik "Panduan" untuk membaca buku panduan lengkap.',
    selector: '[data-tour="calendar-help-btn"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
  },
];

interface InteractiveTourProps {
  isOpen: boolean;
  initialChapter?: TourChapterId;
  onEnsureTab: (tab: 'calendar') => void;
  onEnsureCalendarView: (mode: 'monthly' | 'waiting') => void;
  onClose: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export default function InteractiveTour({
  isOpen,
  initialChapter = 'waiting',
  onEnsureTab,
  onEnsureCalendarView,
  onClose,
}: InteractiveTourProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState({ w: 1280, h: 720 });
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  // Set initial step when opening tour
  useEffect(() => {
    if (!isOpen) return;
    const found = TOUR_STEPS.findIndex(s => s.chapter === initialChapter);
    setStepIdx(found >= 0 ? found : 0);
    setActionSuccessMsg(null);
  }, [isOpen, initialChapter]);

  const currentStep = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];

  const findVisibleTarget = useCallback((step: TourStepDef): HTMLElement | null => {
    const candidates: string[] = [];
    if (step.selector) candidates.push(step.selector);
    if (step.mobileSelector) candidates.push(step.mobileSelector);
    for (const sel of candidates) {
      const els = document.querySelectorAll<HTMLElement>(sel);
      for (const el of Array.from(els)) {
        const r = el.getBoundingClientRect();
        if (r.width > 4 && r.height > 4) return el;
      }
    }
    return null;
  }, []);

  // Ensure tab & viewMode, scroll target into view, measure rect continuously
  useEffect(() => {
    if (!isOpen) return;
    setActionSuccessMsg(null);

    if (currentStep.ensureTab) onEnsureTab(currentStep.ensureTab);
    if (currentStep.ensureCalendarView) onEnsureCalendarView(currentStep.ensureCalendarView);

    let rafId = 0;
    let scrolledOnce = false;

    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const el = findVisibleTarget(currentStep);
      if (el) {
        if (!scrolledOnce) {
          scrolledOnce = true;
          const rCheck = el.getBoundingClientRect();
          if (rCheck.top < 70 || rCheck.bottom > window.innerHeight - 120) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          }
        }
        const r = el.getBoundingClientRect();
        const pad = 6;
        setTargetRect({
          top: Math.max(2, r.top - pad),
          left: Math.max(2, r.left - pad),
          width: Math.min(window.innerWidth - 4, r.width + pad * 2),
          height: Math.min(window.innerHeight - 4, r.height + pad * 2),
        });
      } else {
        setTargetRect(null);
      }
    };

    const t1 = setTimeout(measure, 120);
    const t2 = setTimeout(measure, 420);
    const interval = setInterval(measure, 350);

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
  }, [isOpen, currentStep, findVisibleTarget, onEnsureTab, onEnsureCalendarView]);

  // Hands-on click listener ("sambil praktik"): saat user klik tombol asli yang disorot, otomatis lanjut!
  useEffect(() => {
    if (!isOpen || !currentStep.interactiveClick) return;
    let boundEl: HTMLElement | null = null;
    let advanceTimer: ReturnType<typeof setTimeout> | null = null;

    const handleTargetClick = () => {
      setActionSuccessMsg('Mantap! Lanjut ke langkah berikutnya...');
      if (advanceTimer) clearTimeout(advanceTimer);
      advanceTimer = setTimeout(() => {
        setStepIdx(prev => Math.min(TOUR_STEPS.length - 1, prev + 1));
      }, 420);
    };

    const attachTimer = setTimeout(() => {
      boundEl = findVisibleTarget(currentStep);
      if (boundEl) {
        boundEl.addEventListener('click', handleTargetClick, true);
      }
    }, 180);

    return () => {
      clearTimeout(attachTimer);
      if (advanceTimer) clearTimeout(advanceTimer);
      if (boundEl) boundEl.removeEventListener('click', handleTargetClick, true);
    };
  }, [isOpen, currentStep, findVisibleTarget]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markTourCompleted();
        onClose();
      } else if (e.key === 'ArrowRight') {
        if (stepIdx < TOUR_STEPS.length - 1) setStepIdx(s => s + 1);
      } else if (e.key === 'ArrowLeft') {
        if (stepIdx > 0) setStepIdx(s => s - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, stepIdx, onClose]);

  const chapterIndex = useMemo(
    () => TOUR_CHAPTERS.findIndex(c => c.id === currentStep.chapter),
    [currentStep.chapter]
  );

  const nextChapterFirstIdx = useMemo(() => {
    const nextChap = TOUR_CHAPTERS[chapterIndex + 1];
    if (!nextChap) return -1;
    return TOUR_STEPS.findIndex(s => s.chapter === nextChap.id);
  }, [chapterIndex]);

  if (!isOpen) return null;

  const isLastStep = stepIdx === TOUR_STEPS.length - 1;

  const handleFinish = () => {
    markTourCompleted();
    onClose();
  };

  const handleJumpChapter = (chapterId: TourChapterId) => {
    const idx = TOUR_STEPS.findIndex(s => s.chapter === chapterId);
    if (idx >= 0) setStepIdx(idx);
  };

  const handleSkipChapter = () => {
    if (nextChapterFirstIdx >= 0) {
      setStepIdx(nextChapterFirstIdx);
    } else {
      handleFinish();
    }
  };

  // Hitung posisi kartu coachmark agar selalu rapi di dalam layar (Desktop & HP)
  const cardWidth = Math.min(390, Math.max(290, viewport.w - 24));
  const cardStyle: React.CSSProperties = { width: `${cardWidth}px` };

  if (!targetRect) {
    cardStyle.left = '50%';
    cardStyle.top = '50%';
    cardStyle.transform = 'translate(-50%, -50%)';
  } else {
    const spaceBelow = viewport.h - (targetRect.top + targetRect.height);
    const spaceAbove = targetRect.top;
    const estCardHeight = 255;

    let left = targetRect.left + targetRect.width / 2 - cardWidth / 2;
    left = Math.max(12, Math.min(viewport.w - cardWidth - 12, left));
    cardStyle.left = `${left}px`;

    if (spaceBelow >= estCardHeight || spaceBelow >= spaceAbove) {
      const top = Math.min(viewport.h - estCardHeight - 12, targetRect.top + targetRect.height + 14);
      cardStyle.top = `${Math.max(12, top)}px`;
    } else {
      const bottom = Math.min(viewport.h - estCardHeight - 12, viewport.h - targetRect.top + 14);
      cardStyle.bottom = `${Math.max(12, bottom)}px`;
    }
  }

  return (
    <div className="fixed inset-0 z-[100] pointer-events-none">
      {/* 4 Panel Backdrop di sekeliling target agar area target ASLI tetap bisa diklik langsung! */}
      {targetRect ? (
        <>
          <div
            className="fixed left-0 right-0 top-0 bg-slate-950/60 backdrop-blur-[1px] pointer-events-auto transition-all duration-200"
            style={{ height: `${targetRect.top}px` }}
          />
          <div
            className="fixed left-0 right-0 bottom-0 bg-slate-950/60 backdrop-blur-[1px] pointer-events-auto transition-all duration-200"
            style={{ top: `${targetRect.top + targetRect.height}px` }}
          />
          <div
            className="fixed left-0 bg-slate-950/60 backdrop-blur-[1px] pointer-events-auto transition-all duration-200"
            style={{
              top: `${targetRect.top}px`,
              width: `${targetRect.left}px`,
              height: `${targetRect.height}px`,
            }}
          />
          <div
            className="fixed right-0 bg-slate-950/60 backdrop-blur-[1px] pointer-events-auto transition-all duration-200"
            style={{
              top: `${targetRect.top}px`,
              left: `${targetRect.left + targetRect.width}px`,
              height: `${targetRect.height}px`,
            }}
          />
          {/* Spotlight Frame Glowing */}
          <div
            className="fixed rounded-xl ring-4 ring-emerald-400 shadow-[0_0_24px_rgba(16,185,129,0.55)] pointer-events-none transition-all duration-200"
            style={{
              top: `${targetRect.top}px`,
              left: `${targetRect.left}px`,
              width: `${targetRect.width}px`,
              height: `${targetRect.height}px`,
            }}
          />
        </>
      ) : (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px] pointer-events-auto" />
      )}

      {/* Coachmark Card */}
      <div
        className="fixed z-[101] pointer-events-auto transition-all duration-200"
        style={cardStyle}
      >
        <div className="bg-white border-2 border-emerald-500 rounded-2xl shadow-2xl overflow-hidden">
          {/* Chapter Tabs (loncat / skip bebas per bab) */}
          <div className="bg-slate-900 px-3 py-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto scrollbar-none min-w-0">
              {TOUR_CHAPTERS.map(chap => {
                const isActive = chap.id === currentStep.chapter;
                return (
                  <button
                    key={chap.id}
                    type="button"
                    onClick={() => handleJumpChapter(chap.id)}
                    className={`shrink-0 text-[9.5px] font-bold px-2 py-1 rounded-lg cursor-pointer transition-all ${
                      isActive
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {chap.emoji} {chap.shortLabel}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={handleFinish}
              className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
              title="Tutup Tur"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Content */}
          <div className="p-3.5 sm:p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                <Sparkles className="h-2.5 w-2.5" />
                Bab {chapterIndex + 1}/{TOUR_CHAPTERS.length} • Langkah {stepIdx + 1}/
                {TOUR_STEPS.length}
              </span>
            </div>

            <h4 className="font-extrabold text-slate-800 text-sm leading-snug">
              {currentStep.title}
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">{currentStep.body}</p>

            {currentStep.tip && (
              <p className="text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-snug">
                💡 {currentStep.tip}
              </p>
            )}

            {currentStep.interactiveClick && !actionSuccessMsg && (
              <p className="text-[10.5px] font-bold text-emerald-700 bg-emerald-50/80 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                🎮 {currentStep.actionHint}
              </p>
            )}

            {actionSuccessMsg && (
              <p className="text-[11px] font-extrabold text-emerald-700 bg-emerald-100 border border-emerald-300 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{actionSuccessMsg}</span>
              </p>
            )}
          </div>

          {/* Controls */}
          <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-1.5">
            <button
              type="button"
              disabled={stepIdx === 0}
              onClick={() => setStepIdx(prev => Math.max(0, prev - 1))}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:opacity-35 cursor-pointer flex items-center gap-0.5"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Kembali</span>
            </button>

            <div className="flex items-center gap-1.5">
              {!isLastStep && (
                <button
                  type="button"
                  onClick={handleSkipChapter}
                  className="text-[10.5px] font-bold text-slate-500 hover:text-slate-800 px-2 py-1.5 rounded-lg hover:bg-slate-200/60 cursor-pointer flex items-center gap-1"
                  title="Lewati sisa bab ini dan lanjut ke bab berikutnya"
                >
                  <SkipForward className="h-3 w-3" />
                  <span>{nextChapterFirstIdx >= 0 ? 'Lewati Bab' : 'Tutup'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={isLastStep ? handleFinish : () => setStepIdx(prev => prev + 1)}
                className="text-[11px] font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-lg border border-emerald-700 cursor-pointer flex items-center gap-1 shadow-xs active:scale-95"
              >
                <span>{isLastStep ? 'Selesai 🎉' : 'Lanjut'}</span>
                {!isLastStep && <ChevronRight className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
