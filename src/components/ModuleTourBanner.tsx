/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Banner Kontekstual Panduan Praktik Per-Modul:
 * - Muncul ramping & non-blocking tepat di bagian atas modul aktif SAJA
 *   ketika user belum pernah melihat/melewati panduan versi terbaru modul tersebut.
 * - Tidak menumpuk semua tutorial di beranda, dan tidak menghalangi area kerja.
 */

import React from 'react';
import { Play, Sparkles, X } from 'lucide-react';
import { type TourModuleId } from '../lib/appVersion';
import { MODULE_TOUR_META } from './InteractiveTour';

interface ModuleTourBannerProps {
  moduleId: TourModuleId;
  onStart: () => void;
  onDismiss: () => void;
}

export default function ModuleTourBanner({
  moduleId,
  onStart,
  onDismiss,
}: ModuleTourBannerProps) {
  const meta = MODULE_TOUR_META[moduleId];
  if (!meta) return null;

  return (
    <div className="bg-emerald-50/90 border border-emerald-200 rounded-2xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <div className="h-7 w-7 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
          <Sparkles className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-extrabold text-emerald-950">{meta.bannerTitle}</span>
            {meta.isNew && (
              <span className="text-[9.5px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-700 text-white leading-none">
                Baru
              </span>
            )}
          </div>
          <p className="text-[11px] text-emerald-900/80 leading-snug mt-0.5">{meta.bannerDesc}</p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
        <button
          type="button"
          onClick={onStart}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-extrabold shadow-2xs cursor-pointer active:scale-95 transition-all whitespace-nowrap"
        >
          <Play className="h-3 w-3 fill-current" />
          <span>Mulai Praktik</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-emerald-900/70 hover:text-emerald-950 hover:bg-emerald-100 text-[11px] font-bold cursor-pointer whitespace-nowrap"
          title="Jangan tampilkan lagi untuk modul ini"
        >
          <span>Nanti</span>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
