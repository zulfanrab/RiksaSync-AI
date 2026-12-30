/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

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
        version: '2026.12.31-kdl2',
        label: 'v2.6.1',
        releasedAt: '2026-12-31',
        releasedAtLabel: '31 Des 2026',
        title: 'Kendala & Revisi Pro (PDF Resmi), Scanner HD v7.2, & PDF ke Word v2',
      };

export const APP_VERSION = VERSION_META.version;
export const APP_VERSION_LABEL = VERSION_META.label;
export const APP_RELEASE_DATE = VERSION_META.releasedAtLabel || VERSION_META.releasedAt;
export const APP_RELEASE_TITLE = VERSION_META.title;

export const APP_RELEASE_HIGHLIGHTS: { emoji: string; title: string; desc: string }[] = [
  {
    emoji: '📊',
    title: 'Kendala & Revisi Pro + Laporan PDF Resmi',
    desc: 'Tabel kerja lega tanpa teks terpotong, panel detail tahapan per kendala, papan progres Kanban, dan ekspor PDF korporat siap presentasi.',
  },
  {
    emoji: '📷',
    title: 'Scanner Dokumen HD & Filter Halus v7.2',
    desc: 'Kamera jepret resolusi tinggi, auto-crop lebih presisi, serta filter Magic Color anti-bintik dengan penghilang bayangan lebih mulus.',
  },
  {
    emoji: '📝',
    title: 'PDF ke Word v2, Gabung & Hapus Halaman PDF',
    desc: 'Konversi PDF ke Word menjaga kop surat, tabel, dan watermark tetap rapi — plus gabung beberapa PDF dan hapus halaman tertentu.',
  },
  {
    emoji: '📥',
    title: 'Waiting List Anti-Lupa Unit & Tur Praktik',
    desc: 'Simpan permintaan PO klien sebelum masuk kalender fix, lengkap dengan autofill klien & alat serta tur panduan interaktif.',
  },
];

const SEEN_VERSION_KEY = 'aksarasync_seen_version_v1';
const COMPLETED_TOUR_KEY = 'aksarasync_tour_completed_v1';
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

export function hasCompletedTour(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(COMPLETED_TOUR_KEY) === APP_VERSION;
  } catch {
    return false;
  }
}

export function markTourCompleted(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(COMPLETED_TOUR_KEY, APP_VERSION);
  } catch {
    // ignore
  }
}
