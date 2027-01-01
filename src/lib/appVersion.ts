/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type TourModuleId =
  | 'calendar'
  | 'followup'
  | 'kendala'
  | 'penomoran'
  | 'scanner'
  | 'attendance'
  | 'links'
  | 'meeting';

interface AppVersionMeta {
  version: string;
  label: string;
  releasedAt: string;
  releasedAtLabel?: string;
  title: string;
}

declare const __APP_VERSION_META__: AppVersionMeta | undefined;

// Single-source-of-truth disuntikkan saat build dari public/version.json (vite.config.ts)
// sehingga APP_VERSION selalu 100% identik dengan /version.json dan tidak pernah loop update.
const VERSION_META: AppVersionMeta =
  typeof __APP_VERSION_META__ !== 'undefined' && __APP_VERSION_META__?.version
    ? __APP_VERSION_META__
    : {
        version: '2027.01.02-fu1',
        label: 'v2.7.0',
        releasedAt: '2027-01-02',
        releasedAtLabel: '2 Jan 2027',
        title: 'Follow Up Klien 2027, Surat Tugas Sinkron Penomoran & Panduan Praktik Per-Modul',
      };

export const APP_VERSION = VERSION_META.version;
export const APP_VERSION_LABEL = VERSION_META.label;
export const APP_RELEASE_DATE = VERSION_META.releasedAtLabel || VERSION_META.releasedAt;
export const APP_RELEASE_TITLE = VERSION_META.title;

export const APP_RELEASE_HIGHLIGHTS: { emoji: string; title: string; desc: string }[] = [
  {
    emoji: '📞',
    title: 'Modul Baru: Follow Up Klien & Laporan Manajemen',
    desc: 'Catat follow up < 30 detik, pantau jatuh tempo & reach-out otomatis, deteksi klien dobel, serta ekspor rekap WA & PDF manajemen.',
  },
  {
    emoji: '🔢',
    title: 'Surat Tugas Terhubung Penomoran 2027',
    desc: 'Unduh Surat Tugas (Tim Ahli / Tim Admin) otomatis tercatat ke Penomoran Surat tahun 2027 mulai dari 001 tanpa nomor ganda.',
  },
  {
    emoji: '🧭',
    title: 'Panduan Praktik Per-Modul (Tanpa Tutup Layar)',
    desc: 'Setiap modul kini punya panduan praktiknya masing-masing yang muncul kontekstual saat dibuka, ringan, dan tidak menghalangi tombol.',
  },
  {
    emoji: '📱',
    title: 'Navigasi HP 5-Slot Lega & Scan Bebas Underscore',
    desc: 'Dock HP dirapikan (Jadwal, Follow Up, Absensi, Scan, Lainnya) dan nama file hasil scan/PDF kini bersih tanpa garis bawah.',
  },
];

/**
 * Versi panduan praktik per modul.
 * Naikkan nilai string modul tertentu saja ketika modul tersebut mendapat pembaruan alur,
 * sehingga notifikasi ajakan panduan hanya muncul pada modul yang benar-benar diperbarui.
 */
export const MODULE_TOUR_VERSIONS: Record<TourModuleId, string> = {
  calendar: '2027.01',
  followup: '2027.01',
  kendala: '2027.01',
  penomoran: '2027.01',
  scanner: '2027.01',
  attendance: '2027.01',
  links: '2027.01',
  meeting: '2027.01',
};

const SEEN_VERSION_KEY = 'aksarasync_seen_version_v1';
const COMPLETED_TOUR_KEY = 'aksarasync_tour_completed_v1';
const MODULE_TOUR_PREFIX = 'aksarasync_module_tour_seen_v1_';
export const SW_RELOADED_SESSION_KEY = 'aksarasync_sw_reloaded';
export const UPDATE_RELOAD_GUARD_KEY = 'aksarasync_update_reload_guard_v1';

export function getSeenAppVersion(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(SEEN_VERSION_KEY) || '';
  } catch {
    return '';
  }
}

export function markAppVersionSeen(version = APP_VERSION): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SEEN_VERSION_KEY, version);
  } catch {
    // ignore
  }
}

export function hasSeenModuleTour(moduleId: TourModuleId): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(`${MODULE_TOUR_PREFIX}${moduleId}`) === MODULE_TOUR_VERSIONS[moduleId];
  } catch {
    return true;
  }
}

export function markModuleTourSeen(moduleId: TourModuleId): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${MODULE_TOUR_PREFIX}${moduleId}`, MODULE_TOUR_VERSIONS[moduleId]);
  } catch {
    // ignore
  }
}

export function hasCompletedTour(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(COMPLETED_TOUR_KEY) === APP_VERSION;
  } catch {
    return false;
  }
}

export function markTourCompleted(moduleId?: TourModuleId): void {
  if (typeof window === 'undefined') return;
  try {
    if (moduleId) {
      markModuleTourSeen(moduleId);
    }
    localStorage.setItem(COMPLETED_TOUR_KEY, APP_VERSION);
  } catch {
    // ignore
  }
}
