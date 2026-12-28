/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, type ComponentType } from 'react';

const RELOAD_STAMP_KEY = 'aksarasync_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15_000;
const PRESERVED_CACHE_NAMES = new Set(['aksarasync-scanner-models-v1']);

/**
 * Mendeteksi error gagal memuat chunk ES module akibat deploy versi baru di Vercel
 * atau cache Service Worker lama yang mengembalikan HTML/404.
 */
export function isChunkLoadError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'string'
        ? err
        : String((err as any)?.message || err || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('loading chunk') ||
    lower.includes('chunkloaderror') ||
    lower.includes('unable to preload css')
  );
}

/**
 * Membersihkan cache aplikasi PWA (tanpa menghapus model AI Scanner offline & data IndexedDB)
 * lalu meminta pembaruan Service Worker agar browser langsung mengambil build terbaru.
 */
export async function purgeStaleAppCaches(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => !PRESERVED_CACHE_NAMES.has(k))
          .map((k) => caches.delete(k).catch(() => false))
      );
    }
  } catch {
    // ignore
  }
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update().catch(() => {});
    }
  } catch {
    // ignore
  }
}

/**
 * Memicu 1x reload aman saat terdeteksi chunk usang pasca-deploy (dengan jeda anti-loop 15 detik
 * sehingga tidak pernah reload berulang jika pengguna memang sedang offline total).
 */
export function recoverFromStaleChunkOnce(reason = 'chunk'): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastStr = sessionStorage.getItem(RELOAD_STAMP_KEY);
    const lastAt = lastStr ? Number(lastStr) : 0;
    if (Number.isFinite(lastAt) && Date.now() - lastAt < RELOAD_COOLDOWN_MS) {
      return false;
    }
    sessionStorage.setItem(RELOAD_STAMP_KEY, String(Date.now()));
  } catch {
    // Jika sessionStorage diblokir, tetap coba reload sekali
  }

  console.info(`[AksaraSync] Memuat ulang otomatis untuk mengambil versi terbaru (${reason})...`);
  purgeStaleAppCaches().finally(() => {
    window.location.reload();
  });
  return true;
}

/**
 * Wrapper React.lazy tahan banting terhadap deploy baru:
 * 1) Coba ulang ringan 1x (250ms) untuk mengatasi kedipan jaringan singkat tanpa reload.
 * 2) Jika tetap gagal karena chunk usang pasca-deploy, otomatis bersihkan cache & reload 1x
 *    tanpa pernah menampilkan layar error merah ke pengguna!
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  moduleName: string
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstErr) {
      // Retry singkat 1x sebelum memutuskan reload penuh
      await new Promise((resolve) => setTimeout(resolve, 250));
      try {
        return await importer();
      } catch (secondErr) {
        if (isChunkLoadError(secondErr) || isChunkLoadError(firstErr)) {
          const reloading = recoverFromStaleChunkOnce(moduleName);
          if (reloading) {
            // Tahan Suspense tetap di spinner sambil halaman reload mulus
            return await new Promise<{ default: T }>(() => {});
          }
        }
        throw secondErr;
      }
    }
  });
}
