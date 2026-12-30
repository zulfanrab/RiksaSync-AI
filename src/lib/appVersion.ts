/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const APP_VERSION = '2026.12.30-wl1';
export const APP_VERSION_LABEL = 'v2.5';
export const APP_RELEASE_DATE = '30 Des 2026';
export const APP_RELEASE_TITLE = 'Waiting List Anti-Lupa Unit & Tur Panduan Interaktif';

export const APP_RELEASE_HIGHLIGHTS: { emoji: string; title: string; desc: string }[] = [
  {
    emoji: '📥',
    title: 'Waiting List (Antrean PO)',
    desc: 'Simpan permintaan klien & daftar unit sebelum masuk tanggal fix. Plot 1 klik ke Draft atau Scheduled — nol risiko unit PO kelewat.',
  },
  {
    emoji: '🎮',
    title: 'Tur Praktik Ala Game',
    desc: 'Panduan langkah-demi-langkah langsung di tombol asli aplikasi. Bisa lewati bab yang sudah hafal, dan ulangi kapan saja lewat ikon "?".',
  },
  {
    emoji: '📄',
    title: 'Surat Tugas + TTD Digital & Folder Pilihan',
    desc: 'Lampiran SPPD auto-OFF, pasang TTD/stempel digital langsung di Word & PDF, dan simpan langsung ke folder lokal pilihan.',
  },
  {
    emoji: '📖',
    title: 'Panduan Lengkap Hulu ke Hilir',
    desc: 'Buku panduan baru fokus alur Jadwal → Surat Tugas → Hasil Riksa → Kendala, dipisah rapi dengan menu pendukung & Akses Cepat.',
  },
];

const SEEN_VERSION_KEY = 'aksarasync_seen_version_v1';
const COMPLETED_TOUR_KEY = 'aksarasync_tour_completed_v1';
export const SW_RELOADED_SESSION_KEY = 'aksarasync_sw_reloaded';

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
