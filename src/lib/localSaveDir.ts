/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Helper manajemen Folder Tujuan Simpan Lokal (File System Access API + IndexedDB):
 * Memungkinkan pengguna memilih 1 folder lokal (mis. D:\Kerja\Surat Tugas 2026 atau folder sinkronisasi Drive)
 * agar file Word (.docx) dan PDF (.pdf) langsung tersimpan ke folder pilihan — tidak menumpuk di folder Downloads.
 * Jika browser belum mendukung File System Access API (HP Android/iOS/Firefox/Safari), otomatis fallback ke download biasa.
 */

import { saveAs } from 'file-saver';

const FS_DB_NAME = 'aksarasync_fs_prefs_v1';
const FS_STORE_NAME = 'dir_handles';
export const SURAT_TUGAS_DIR_KEY = 'surat_tugas_output_dir';

// Minimal TypeScript declarations for File System Access API (Chromium Desktop / Edge / Brave / Opera)
export interface FsPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface FsWritableFileStream {
  write(data: Blob | ArrayBuffer | Uint8Array | string): Promise<void>;
  close(): Promise<void>;
}

export interface FsFileHandle {
  kind: 'file';
  name: string;
  createWritable(): Promise<FsWritableFileStream>;
}

export interface FsDirectoryHandle {
  kind: 'directory';
  name: string;
  queryPermission?: (desc?: FsPermissionDescriptor) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: FsPermissionDescriptor) => Promise<'granted' | 'denied' | 'prompt'>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsFileHandle>;
}

type WindowWithFsAccess = Window & {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos' | FsDirectoryHandle;
  }) => Promise<FsDirectoryHandle>;
  showSaveFilePicker?: (options?: {
    id?: string;
    suggestedName?: string;
    startIn?: 'desktop' | 'documents' | 'downloads' | FsDirectoryHandle;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FsFileHandle>;
};

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as WindowWithFsAccess).showDirectoryPicker === 'function';
}

export function supportsSaveFilePicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as WindowWithFsAccess).showSaveFilePicker === 'function';
}

function openFsPrefsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia.'));
      return;
    }
    const req = indexedDB.open(FS_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FS_STORE_NAME)) {
        db.createObjectStore(FS_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka penyimpanan folder.'));
  });
}

export async function loadSavedDirectoryHandle(key = SURAT_TUGAS_DIR_KEY): Promise<FsDirectoryHandle | null> {
  if (!supportsDirectoryPicker()) return null;
  try {
    const db = await openFsPrefsDb();
    return await new Promise<FsDirectoryHandle | null>((resolve) => {
      const tx = db.transaction(FS_STORE_NAME, 'readonly');
      const req = tx.objectStore(FS_STORE_NAME).get(key);
      req.onsuccess = () => {
        const val = req.result as FsDirectoryHandle | undefined;
        resolve(val && val.kind === 'directory' ? val : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function persistDirectoryHandle(
  handle: FsDirectoryHandle | null,
  key = SURAT_TUGAS_DIR_KEY
): Promise<void> {
  try {
    const db = await openFsPrefsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(FS_STORE_NAME);
      if (handle) store.put(handle, key);
      else store.delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Abaikan bila penyimpanan lokal dibatasi
  }
}

export function sanitizeFsFileName(rawName: string): string {
  const cleaned = (rawName || 'Surat Tugas.pdf')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[_<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Windows melarang titik/spasi di akhir nama file sebelum ekstensi atau di akhir string
  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot > 0) {
    const base = cleaned.slice(0, lastDot).replace(/[. ]+$/g, '').trim() || 'Surat Tugas';
    const ext = cleaned.slice(lastDot).replace(/[ ]+$/g, '');
    return `${base.slice(0, 150)}${ext}`;
  }
  return cleaned.replace(/[. ]+$/g, '').slice(0, 150) || 'Surat Tugas';
}

/**
 * Membuka dialog pemilih folder sistem dan menyimpan handle-nya secara permanen ke IndexedDB.
 * Mengembalikan `null` jika pengguna menekan Batal (tanpa melempar error).
 */
export async function pickAndSaveOutputDirectory(
  existingHandle?: FsDirectoryHandle | null,
  key = SURAT_TUGAS_DIR_KEY
): Promise<FsDirectoryHandle | null> {
  const win = window as WindowWithFsAccess;
  if (typeof win.showDirectoryPicker !== 'function') return null;

  try {
    const handle = await win.showDirectoryPicker({
      id: 'aksarasync-surat-tugas-dir',
      mode: 'readwrite',
      startIn: existingHandle || 'documents',
    });
    await persistDirectoryHandle(handle, key);
    return handle;
  } catch (err: any) {
    if (err?.name === 'AbortError') return null;
    // Jika startIn handle lama sudah tidak valid / dipindah, coba ulang dengan 'documents'
    if (existingHandle) {
      try {
        const handle = await win.showDirectoryPicker({
          id: 'aksarasync-surat-tugas-dir',
          mode: 'readwrite',
          startIn: 'documents',
        });
        await persistDirectoryHandle(handle, key);
        return handle;
      } catch (retryErr: any) {
        if (retryErr?.name === 'AbortError') return null;
        throw retryErr;
      }
    }
    throw err;
  }
}

/**
 * Memastikan handle folder sudah memiliki izin baca-tulis.
 * WAJIB dipanggil di awal event klik (sebelum proses async panjang seperti konversi PDF Gotenberg)
 * agar tidak kehilangan user-gesture activation browser!
 */
export async function ensureDirectoryWritePermission(
  handle: FsDirectoryHandle
): Promise<boolean> {
  try {
    if (typeof handle.queryPermission === 'function') {
      const state = await handle.queryPermission({ mode: 'readwrite' });
      if (state === 'granted') return true;
    }
    if (typeof handle.requestPermission === 'function') {
      const state = await handle.requestPermission({ mode: 'readwrite' });
      return state === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Membuka dialog "Simpan Sebagai (Save As)" untuk 1 file spesifik (dipanggil di awal event klik).
 * Mengembalikan `'cancelled'` jika pengguna membatalkan dialog.
 */
export async function pickSingleSaveFileHandle(
  suggestedName: string,
  extension: 'docx' | 'pdf',
  startIn?: FsDirectoryHandle | null
): Promise<FsFileHandle | 'cancelled' | null> {
  const win = window as WindowWithFsAccess;
  if (typeof win.showSaveFilePicker !== 'function') return null;

  const types =
    extension === 'pdf'
      ? [{ description: 'Dokumen PDF', accept: { 'application/pdf': ['.pdf'] } }]
      : [
          {
            description: 'Dokumen Microsoft Word',
            accept: {
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
            },
          },
        ];

  try {
    return await win.showSaveFilePicker({
      id: 'aksarasync-surat-tugas-file',
      suggestedName,
      startIn: startIn || 'documents',
      types,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') return 'cancelled';
    return null;
  }
}

export interface SaveBlobOutcome {
  savedTo: 'folder' | 'picker' | 'download';
  fileName: string;
  folderName?: string;
  /** Terisi bila penulisan langsung ke folder gagal dan otomatis dialihkan ke Downloads browser */
  fallbackReason?: string;
}

/**
 * Menulis Blob langsung ke handle file / folder pilihan pengguna, atau fallback mulus ke unduhan browser.
 * Dijamin tidak pernah "hilang diam-diam": bila penulisan folder ditolak/gagal setelah proses konversi,
 * file otomatis tetap diunduh ke folder Downloads browser beserta info alasannya.
 */
export async function saveBlobToPreferredTarget(
  blob: Blob,
  fileName: string,
  targets?: {
    directoryHandle?: FsDirectoryHandle | null;
    fileHandle?: FsFileHandle | null;
  }
): Promise<SaveBlobOutcome> {
  const safeName = sanitizeFsFileName(fileName);

  // 1. Jika pengguna memilih lokasi spesifik lewat Save As dialog
  if (targets?.fileHandle) {
    try {
      const writable = await targets.fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {
        savedTo: 'picker',
        fileName: targets.fileHandle.name || safeName,
      };
    } catch (err: any) {
      console.warn('[localSaveDir] Gagal menulis via Save As handle, fallback ke Downloads:', err);
      saveAs(blob, safeName);
      return {
        savedTo: 'download',
        fileName: safeName,
        fallbackReason: err?.message || 'Izin tulis file ditolak oleh sistem/browser.',
      };
    }
  }

  // 2. Jika ada folder tujuan tetap yang sudah diizinkan
  if (targets?.directoryHandle) {
    try {
      const fileHandle = await targets.directoryHandle.getFileHandle(safeName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {
        savedTo: 'folder',
        fileName: safeName,
        folderName: targets.directoryHandle.name,
      };
    } catch (err: any) {
      console.warn('[localSaveDir] Gagal menulis ke folder tujuan, fallback otomatis ke Downloads:', err);
      saveAs(blob, safeName);
      return {
        savedTo: 'download',
        fileName: safeName,
        folderName: targets.directoryHandle.name,
        fallbackReason: err?.message || 'Folder tidak dapat ditulis (izin kedaluwarsa/terkunci).',
      };
    }
  }

  // 3. Fallback unduhan browser standar (folder Downloads)
  saveAs(blob, safeName);
  return {
    savedTo: 'download',
    fileName: safeName,
  };
}
