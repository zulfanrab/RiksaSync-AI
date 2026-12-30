/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { X, ChevronLeft, ChevronRight, SkipForward, Check } from 'lucide-react';
import { markTourCompleted } from '../lib/appVersion';

export type TourChapterId = 'waiting' | 'calendar' | 'surat_tugas' | 'kendala' | 'lainnya';

export interface TourChapterMeta {
  id: TourChapterId;
  label: string;
}

export const TOUR_CHAPTERS: TourChapterMeta[] = [
  { id: 'waiting', label: 'Waiting List' },
  { id: 'calendar', label: 'Kalender' },
  { id: 'surat_tugas', label: 'Surat Tugas' },
  { id: 'kendala', label: 'Kendala' },
  { id: 'lainnya', label: 'Lainnya' },
];

interface TourStepDef {
  id: string;
  chapter: TourChapterId;
  title: string;
  body: string;
  selector?: string;
  mobileSelector?: string;
  ensureTab?: 'calendar';
  ensureCalendarView?: 'monthly' | 'waiting';
  /** 'open' membuka form Waiting List agar user praktik langsung di dalam form; 'closed' menutup form */
  ensureWaitingForm?: 'open' | 'closed';
  /** Jika true, klik langsung pada tombol yang disorot otomatis lanjut ke langkah berikutnya */
  interactiveClick?: boolean;
  actionHint?: string;
}

const TOUR_STEPS: TourStepDef[] = [
  // BAB 1: Waiting List (langsung praktik buka tab & form)
  {
    id: 'wl-tab',
    chapter: 'waiting',
    title: 'Buka Daftar Waiting List',
    body: 'Semua PO dan permintaan klien yang belum punya tanggal fix masuk ke sini dulu, supaya tanggal kalender tetap bersih.',
    selector: '[data-tour="view-waiting-btn"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
    ensureWaitingForm: 'closed',
    interactiveClick: true,
    actionHint: 'Klik tombol "Waiting List" yang disorot untuk mencoba',
  },
  {
    id: 'wl-add',
    chapter: 'waiting',
    title: 'Tambah Antrean Baru',
    body: 'Semua anggota tim bisa mencatat permintaan klien lewat tombol ini. Nama penginput dan pengedit tercatat otomatis di kartu.',
    selector: '[data-tour="wl-add-btn"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'waiting',
    ensureWaitingForm: 'closed',
    interactiveClick: true,
    actionHint: 'Klik "+ Tambah Antrean" untuk membuka form (atau tekan Lanjut)',
  },
  {
    id: 'wl-form-client',
    chapter: 'waiting',
    title: 'Autofill Klien Lama & Baru',
    body: 'Ketik nama klien lama maka PIC, No. WA, dan alamat langsung terisi otomatis dari riwayat. Untuk klien baru, cukup ketik langsung.',
    selector: '[data-tour="wl-form-client"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'waiting',
    ensureWaitingForm: 'open',
  },
  {
    id: 'wl-form-units',
    chapter: 'waiting',
    title: 'Catat Semua Unit dari PO',
    body: 'Masukkan tiap alat beserta jumlahnya (Qty). Tiap baris dilacak terpisah sehingga tidak ada unit PO yang terlewat saat dijadwalkan.',
    selector: '[data-tour="wl-form-units"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'waiting',
    ensureWaitingForm: 'open',
  },
  {
    id: 'wl-form-target',
    chapter: 'waiting',
    title: 'Target Waktu Fleksibel',
    body: 'Minimal cukup pilih Target Bulan saja jika klien belum memberi tanggal pasti. Minggu dan tanggal harapan bersifat opsional.',
    selector: '[data-tour="wl-form-target"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'waiting',
    ensureWaitingForm: 'open',
  },
  {
    id: 'wl-plot',
    chapter: 'waiting',
    title: 'Plot ke Jadwal & Pecah Tanggal',
    body: 'Di kartu antrean, klik "Plot ke Jadwal" untuk memindahkan semua atau sebagian unit ke Draft / Scheduled. Unit yang belum dipilih tetap aman menunggu di sini.',
    selector: '[data-tour="wl-area"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'waiting',
    ensureWaitingForm: 'closed',
  },

  // BAB 2: Kalender & Draft
  {
    id: 'cal-views',
    chapter: 'calendar',
    title: 'Tampilan Kalender & Split-View',
    body: 'Ganti mode antara Bulanan, Mingguan, Agenda, dan Waiting List. Di laptop, sidebar kanan juga bisa menampilkan Waiting List berdampingan dengan kalender.',
    selector: '[data-tour="calendar-views"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
    ensureWaitingForm: 'closed',
  },
  {
    id: 'cal-add',
    chapter: 'calendar',
    title: 'Draft, Scheduled & Tambah Langsung',
    body: 'Waiting List = belum ada tanggal, Draft = calon tanggal belum fix, Scheduled = jadwal resmi. Untuk agenda mendadak yang sudah pasti tanggalnya, klik tombol ini.',
    selector: '[data-tour="add-plotting-btn"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
    ensureWaitingForm: 'closed',
  },

  // BAB 3: Surat Tugas
  {
    id: 'st-overview',
    chapter: 'surat_tugas',
    title: 'Cetak Surat Tugas, TTD & Folder Simpan',
    body: 'Klik jadwal di kalender lalu tekan "ST/SPPD" untuk unduh Word atau PDF. Lampiran SPPD default OFF (1 halaman), bisa pasang TTD digital, dan bisa pilih folder simpan lokal.',
    selector: '[data-tour="calendar-sidebar"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
    ensureWaitingForm: 'closed',
  },

  // BAB 4: Hasil & Kendala
  {
    id: 'kendala-tab',
    chapter: 'kendala',
    title: 'Lapor Hasil & Kendala (Sinkron 2 Arah)',
    body: 'Saat melapor hasil kegiatan di kalender, unit yang belum tuntas atau berkendala otomatis masuk ke menu Kendala & Revisi dan bisa dijadwalkan ulang 1 klik.',
    selector: '[data-tour="tab-kendala"]',
    mobileSelector: '[data-tour-mobile="tab-kendala"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
    ensureWaitingForm: 'closed',
  },

  // BAB 5: Akses Cepat & Lainnya
  {
    id: 'links-tab',
    chapter: 'lainnya',
    title: 'Akses Cepat & Menu Pendukung',
    body: 'Akses Cepat Divisi menyimpan tautan kerja ber-PIN, bersama menu Absensi, Penomoran Surat, Scan PDF, dan AI Chat (Ctrl+J). Ulangi tur kapan saja lewat ikon "?".',
    selector: '[data-tour="tab-links"]',
    mobileSelector: '[data-tour-mobile="tab-links"]',
    ensureTab: 'calendar',
    ensureCalendarView: 'monthly',
    ensureWaitingForm: 'closed',
  },
];

interface InteractiveTourProps {
  isOpen: boolean;
  initialChapter?: TourChapterId;
  onEnsureTab: (tab: 'calendar') => void;
  onEnsureCalendarView: (mode: 'monthly' | 'waiting') => void;
  onEnsureWaitingForm: (open: boolean) => void;
  onClose: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Cek apakah elemen target benar-benar terlihat (tidak tertutup oleh modal lain di atasnya).
 */
function isElementVisibleAndUnoccluded(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 6 || r.height < 6) return false;
  if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
    return false;
  }
  const cx = Math.max(2, Math.min(window.innerWidth - 2, r.left + r.width / 2));
  const cy = Math.max(2, Math.min(window.innerHeight - 2, r.top + r.height / 2));
  const topEl = document.elementFromPoint(cx, cy);
  if (!topEl) return true;
  // Izinkan jika topEl adalah el, di dalam el, atau bagian dari overlay tur itu sendiri
  if (el === topEl || el.contains(topEl) || topEl.contains(el)) return true;
  if (topEl.closest('[data-tour-overlay="true"]')) return true;
  return false;
}

export default function InteractiveTour({
  isOpen,
  initialChapter = 'waiting',
  onEnsureTab,
  onEnsureCalendarView,
  onEnsureWaitingForm,
  onClose,
}: InteractiveTourProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState({ w: 1280, h: 720 });
  const [stepDoneToast, setStepDoneToast] = useState(false);
  const openedFormByTourRef = useRef(false);

  // Reset saat tur dibuka
  useEffect(() => {
    if (!isOpen) return;
    const found = TOUR_STEPS.findIndex(s => s.chapter === initialChapter);
    setStepIdx(found >= 0 ? found : 0);
    setStepDoneToast(false);
    openedFormByTourRef.current = false;
  }, [isOpen, initialChapter]);

  const currentStep = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];

  const findTarget = useCallback((step: TourStepDef): HTMLElement | null => {
    const candidates: string[] = [];
    if (step.selector) candidates.push(step.selector);
    if (step.mobileSelector) candidates.push(step.mobileSelector);
    for (const sel of candidates) {
      const els = document.querySelectorAll<HTMLElement>(sel);
      for (const el of Array.from(els)) {
        const r = el.getBoundingClientRect();
        if (r.width > 6 && r.height > 6) return el;
      }
    }
    return null;
  }, []);

  // Sinkronkan tab, tampilan kalender, status modal form, lalu ukur spotlight
  useEffect(() => {
    if (!isOpen) return;
    setStepDoneToast(false);

    if (currentStep.ensureTab) onEnsureTab(currentStep.ensureTab);
    if (currentStep.ensureCalendarView) onEnsureCalendarView(currentStep.ensureCalendarView);
    if (currentStep.ensureWaitingForm === 'open') {
      openedFormByTourRef.current = true;
      onEnsureWaitingForm(true);
    } else if (currentStep.ensureWaitingForm === 'closed') {
      onEnsureWaitingForm(false);
      openedFormByTourRef.current = false;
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
        if (rCheck.top < 72 || rCheck.bottom > window.innerHeight - 130) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
      }

      if (!isElementVisibleAndUnoccluded(el)) {
        setTargetRect(null);
        return;
      }

      const r = el.getBoundingClientRect();
      const pad = 4;
      setTargetRect({
        top: Math.max(2, r.top - pad),
        left: Math.max(2, r.left - pad),
        width: Math.min(window.innerWidth - 4, r.width + pad * 2),
        height: Math.min(window.innerHeight - 4, r.height + pad * 2),
      });
    };

    const t1 = setTimeout(measure, 100);
    const t2 = setTimeout(measure, 360);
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
  }, [
    isOpen,
    currentStep,
    findTarget,
    onEnsureTab,
    onEnsureCalendarView,
    onEnsureWaitingForm,
  ]);

  // Mode praktik: klik tombol asli yang disorot -> otomatis lanjut!
  useEffect(() => {
    if (!isOpen || !currentStep.interactiveClick) return;
    let boundEl: HTMLElement | null = null;
    let advanceTimer: ReturnType<typeof setTimeout> | null = null;

    const handleTargetClick = () => {
      setStepDoneToast(true);
      if (advanceTimer) clearTimeout(advanceTimer);
      advanceTimer = setTimeout(() => {
        setStepIdx(prev => Math.min(TOUR_STEPS.length - 1, prev + 1));
      }, 280);
    };

    const attachTimer = setTimeout(() => {
      boundEl = findTarget(currentStep);
      if (boundEl) {
        boundEl.addEventListener('click', handleTargetClick, true);
      }
    }, 150);

    return () => {
      clearTimeout(attachTimer);
      if (advanceTimer) clearTimeout(advanceTimer);
      if (boundEl) boundEl.removeEventListener('click', handleTargetClick, true);
    };
  }, [isOpen, currentStep, findTarget]);

  const handleCloseCleanly = useCallback(() => {
    if (openedFormByTourRef.current) {
      onEnsureWaitingForm(false);
      openedFormByTourRef.current = false;
    }
    markTourCompleted();
    onClose();
  }, [onClose, onEnsureWaitingForm]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseCleanly();
      } else if (e.key === 'ArrowRight') {
        setStepIdx(s => Math.min(TOUR_STEPS.length - 1, s + 1));
      } else if (e.key === 'ArrowLeft') {
        setStepIdx(s => Math.max(0, s - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleCloseCleanly]);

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
  const progressPct = Math.round(((stepIdx + 1) / TOUR_STEPS.length) * 100);

  const handleJumpChapter = (chapterId: TourChapterId) => {
    const idx = TOUR_STEPS.findIndex(s => s.chapter === chapterId);
    if (idx >= 0) setStepIdx(idx);
  };

  const handleSkipChapter = () => {
    if (nextChapterFirstIdx >= 0) {
      setStepIdx(nextChapterFirstIdx);
    } else {
      handleCloseCleanly();
    }
  };

  // Posisi kartu coachmark rapi di dalam layar tanpa menutupi target
  const cardWidth = Math.min(368, Math.max(280, viewport.w - 24));
  const cardStyle: React.CSSProperties = { width: `${cardWidth}px` };

  if (!targetRect) {
    cardStyle.left = '50%';
    cardStyle.top = '50%';
    cardStyle.transform = 'translate(-50%, -50%)';
  } else {
    const estCardHeight = 220;
    const spaceBelow = viewport.h - (targetRect.top + targetRect.height);
    const spaceAbove = targetRect.top;

    let left = targetRect.left + targetRect.width / 2 - cardWidth / 2;
    left = Math.max(12, Math.min(viewport.w - cardWidth - 12, left));
    cardStyle.left = `${left}px`;

    if (spaceBelow >= estCardHeight + 12 || spaceBelow >= spaceAbove) {
      const top = Math.min(viewport.h - estCardHeight - 12, targetRect.top + targetRect.height + 12);
      cardStyle.top = `${Math.max(12, top)}px`;
    } else {
      const bottom = Math.min(viewport.h - estCardHeight - 12, viewport.h - targetRect.top + 12);
      cardStyle.bottom = `${Math.max(12, bottom)}px`;
    }
  }

  return (
    <div data-tour-overlay="true" className="fixed inset-0 z-[100] pointer-events-none">
      {/* Backdrop 4 sisi: area target asli tetap terbuka & bisa diklik langsung */}
      {targetRect ? (
        <>
          <div
            data-tour-overlay="true"
            className="fixed left-0 right-0 top-0 bg-slate-950/55 pointer-events-auto transition-all duration-150"
            style={{ height: `${targetRect.top}px` }}
          />
          <div
            data-tour-overlay="true"
            className="fixed left-0 right-0 bottom-0 bg-slate-950/55 pointer-events-auto transition-all duration-150"
            style={{ top: `${targetRect.top + targetRect.height}px` }}
          />
          <div
            data-tour-overlay="true"
            className="fixed left-0 bg-slate-950/55 pointer-events-auto transition-all duration-150"
            style={{
              top: `${targetRect.top}px`,
              width: `${targetRect.left}px`,
              height: `${targetRect.height}px`,
            }}
          />
          <div
            data-tour-overlay="true"
            className="fixed right-0 bg-slate-950/55 pointer-events-auto transition-all duration-150"
            style={{
              top: `${targetRect.top}px`,
              left: `${targetRect.left + targetRect.width}px`,
              height: `${targetRect.height}px`,
            }}
          />
          {/* Border fokus bersih tanpa glow berlebihan */}
          <div
            className="fixed rounded-xl ring-2 ring-emerald-400 pointer-events-none transition-all duration-150"
            style={{
              top: `${targetRect.top}px`,
              left: `${targetRect.left}px`,
              width: `${targetRect.width}px`,
              height: `${targetRect.height}px`,
            }}
          />
        </>
      ) : (
        <div
          data-tour-overlay="true"
          className="fixed inset-0 bg-slate-950/55 pointer-events-auto"
        />
      )}

      {/* Coachmark Card — ringkas, bersih, bebas clutter */}
      <div
        data-tour-overlay="true"
        className="fixed z-[101] pointer-events-auto transition-all duration-150"
        style={cardStyle}
      >
        <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden">
          {/* Progress bar tipis di paling atas */}
          <div className="h-1 w-full bg-slate-100">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Header & Bab (semua tombol pas, tidak ada yang terpotong) */}
          <div className="px-3.5 pt-2.5 pb-2 border-b border-slate-100 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider">
                Panduan Praktik • {stepIdx + 1}/{TOUR_STEPS.length}
              </span>
              <button
                type="button"
                onClick={handleCloseCleanly}
                className="p-1 -mr-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                title="Tutup Tur (Esc)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {TOUR_CHAPTERS.map(chap => {
                const isActive = chap.id === currentStep.chapter;
                return (
                  <button
                    key={chap.id}
                    type="button"
                    onClick={() => handleJumpChapter(chap.id)}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {chap.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Konten Langkah */}
          <div className="px-3.5 py-3 space-y-2">
            <h4 className="font-extrabold text-slate-900 text-sm leading-snug">
              {currentStep.title}
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">{currentStep.body}</p>

            {currentStep.interactiveClick && !stepDoneToast && currentStep.actionHint && (
              <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 rounded-lg px-2.5 py-1.5">
                {currentStep.actionHint}
              </p>
            )}

            {stepDoneToast && (
              <p className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>Lanjut ke langkah berikutnya...</span>
              </p>
            )}
          </div>

          {/* Tombol Navigasi */}
          <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={stepIdx === 0}
              onClick={() => setStepIdx(prev => Math.max(0, prev - 1))}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:opacity-35 cursor-pointer flex items-center gap-0.5"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Kembali</span>
            </button>

            <div className="flex items-center gap-1.5">
              {!isLastStep && (
                <button
                  type="button"
                  onClick={handleSkipChapter}
                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 px-2 py-1.5 rounded-lg hover:bg-slate-200/60 cursor-pointer flex items-center gap-1"
                  title="Lewati bab ini"
                >
                  <SkipForward className="h-3 w-3" />
                  <span>{nextChapterFirstIdx >= 0 ? 'Lewati Bab' : 'Tutup'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={isLastStep ? handleCloseCleanly : () => setStepIdx(prev => prev + 1)}
                className="text-[11px] font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-lg cursor-pointer flex items-center gap-1 active:scale-95"
              >
                <span>{isLastStep ? 'Selesai' : 'Lanjut'}</span>
                {!isLastStep && <ChevronRight className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
