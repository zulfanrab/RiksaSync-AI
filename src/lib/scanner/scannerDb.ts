/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  getScannerCategoryMeta,
  type ScanDocumentRecord,
  type ScanDocumentSyncMeta,
  type ScannerArchiveRepository,
  type ScannerCloudSyncAdapter,
  type ScannerCategory,
  type ScannerDocumentWithPages,
  type ScannerSavedAsset,
  type ScannerStorageEstimate,
  type ScanPageRecord,
} from '../../types/scanner';

const DB_NAME = 'aksarasync_scanner_db';
const DB_VERSION = 2;

const STORE_DOCUMENTS = 'documents';
const STORE_PAGES = 'pages';
const STORE_BLOBS = 'blobs';
const STORE_ASSETS = 'assets';

interface BlobEntry {
  id: string;
  blob: Blob;
  createdAt: string;
}

export function generateScannerId(prefix = 'scan'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Sanitasi segmen nama file agar aman di Windows, Android, iOS, macOS, dan Google Drive.
 * Selalu menggunakan spasi rapi — TANPA tanda baca underscore (_).
 */
function sanitizeFileSegment(raw: string, maxLen = 52): string {
  const cleaned = (raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[_/\\?%*:|"<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-. ]+|[-. ]+$/g, '');

  if (!cleaned) return '';
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).replace(/[-. ]+$/g, '').trim() : cleaned;
}

/**
 * Format nomor urut dokumen scan sesuai aturan Penomoran & Surat Tugas:
 * - Surat Tugas: 3 digit (mis. "3" -> "003") agar 100% identik dengan "Surat Tugas 003 ..."
 * - Invoice / Penawaran / Kuitansi / lainnya: angka bersih tanpa underscore
 */
export function formatScanDocumentNumber(
  category: ScannerCategory | string,
  rawNumber?: string
): string {
  const cleaned = sanitizeFileSegment(rawNumber || '', 24);
  if (!cleaned) return '';
  const meta = getScannerCategoryMeta(category);
  if (meta.padDigit && /^\d+$/.test(cleaned)) {
    const parsed = parseInt(cleaned, 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      return String(parsed).padStart(meta.padDigit, '0');
    }
  }
  return cleaned;
}

/**
 * Sanitasi nama file kustom dari input bebas pengguna:
 * - Mengubah underscore (_) dan karakter terlarang OS menjadi spasi bersih
 * - Menjamin ekstensi akhir (.pdf / .jpg) selalu rapi
 */
export function sanitizeCustomFileName(
  rawName: string,
  extension: 'pdf' | 'jpg' = 'pdf'
): string {
  const withoutExt = (rawName || '').trim().replace(/\.(pdf|jpe?g|png|zip)$/i, '');
  const cleaned = sanitizeFileSegment(withoutExt, 130) || 'Dokumen Scan';
  return `${cleaned}.${extension}`;
}

/**
 * Pastikan nama file (termasuk arsip lama) bersih tanpa underscore (_) saat diunduh / dibagikan.
 */
export function stripUnderscoresFromFileName(
  rawName: string,
  fallbackExtension: 'pdf' | 'jpg' | 'docx' | 'zip' = 'pdf'
): string {
  const trimmed = (rawName || '').trim();
  const extMatch = /\.([a-zA-Z0-9]{2,5})$/.exec(trimmed);
  const ext = (extMatch ? extMatch[1].toLowerCase() : fallbackExtension);
  const stemRaw = extMatch ? trimmed.slice(0, -extMatch[0].length) : trimmed;
  const cleanStem = sanitizeFileSegment(stemRaw, 140) || 'Dokumen Scan';
  return `${cleanStem}.${ext}`;
}

/**
 * Format nama file otomatis seragam dengan Surat Tugas (TANPA underscore, pemisah spasi):
 * `[Jenis] [Nomor (opsional)] [Perusahaan / Pihak] [Tanggal] [Catatan (opsional)].pdf`
 * Contoh:
 * - `Surat Tugas 003 PT Indofood CBP Sukses Makmur Tbk 2026-11-12.pdf`
 * - `Invoice 175 PT Combiphar 2026-12-31.pdf`
 * - `Penawaran 281 PT Combiphar 2026-12-31.pdf`
 * - `Kuitansi 012 PT Combiphar 2026-12-31.pdf`
 */
export function buildAutoFileName(params: {
  category: ScannerCategory | string;
  documentNumber?: string;
  partyName?: string;
  documentDate?: string;
  notes?: string;
  extension?: 'pdf' | 'jpg';
}): string {
  const meta = getScannerCategoryMeta(params.category);
  const parts: string[] = [sanitizeFileSegment(meta.filePrefix, 32) || 'Dokumen Scan'];

  const numSeg = formatScanDocumentNumber(meta.id, params.documentNumber);
  if (numSeg) parts.push(numSeg);

  const partySeg = sanitizeFileSegment(params.partyName || '', 56);
  if (partySeg) parts.push(partySeg);

  const dateSeg = (params.documentDate || '').trim().replace(/[^0-9-]/g, '').slice(0, 10);
  if (dateSeg) parts.push(dateSeg);

  const noteSeg = sanitizeFileSegment(params.notes || '', 36);
  if (noteSeg) parts.push(noteSeg);

  const ext = params.extension || 'pdf';
  return `${parts.join(' ')}.${ext}`;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
}

// ──────────────────────────────────────────────────────────────────────────────
// IndexedDB Core Wrapper (Zero dependency, kompatibel Chrome 87+ & Safari 14+)
// ──────────────────────────────────────────────────────────────────────────────

let dbPromise: Promise<IDBDatabase> | null = null;

function openScannerDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB tidak tersedia di browser ini.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
          const docStore = db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'id' });
          docStore.createIndex('by_updatedAt', 'updatedAt', { unique: false });
          docStore.createIndex('by_category', 'category', { unique: false });
          docStore.createIndex('by_documentDate', 'documentDate', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_PAGES)) {
          const pageStore = db.createObjectStore(STORE_PAGES, { keyPath: 'id' });
          pageStore.createIndex('by_documentId', 'documentId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          db.createObjectStore(STORE_BLOBS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_ASSETS)) {
          const assetStore = db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
          assetStore.createIndex('by_createdAt', 'createdAt', { unique: false });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        reject(request.error || new Error('Gagal membuka database lokal IndexedDB.'));
      };

      request.onblocked = () => {
        dbPromise = null;
        reject(new Error('Database lokal sedang digunakan tab lain. Tutup tab lain lalu coba lagi.'));
      };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Operasi IndexedDB gagal.'));
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Transaksi IndexedDB gagal.'));
    tx.onabort = () => reject(tx.error || new Error('Transaksi IndexedDB dibatalkan.'));
  });
}

// ──────────────────────────────────────────────────────────────────────────────
// IndexedDB Repository Implementation
// ──────────────────────────────────────────────────────────────────────────────

class IndexedDbScannerRepository implements ScannerArchiveRepository {
  readonly mode = 'local-idb' as const;

  async listDocuments(): Promise<ScanDocumentRecord[]> {
    const db = await openScannerDatabase();
    const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
    const store = tx.objectStore(STORE_DOCUMENTS);
    const docs = (await idbRequest(store.getAll())) as ScanDocumentRecord[];
    return docs.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  async getDocument(id: string): Promise<ScanDocumentRecord | null> {
    const db = await openScannerDatabase();
    const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
    const doc = (await idbRequest(tx.objectStore(STORE_DOCUMENTS).get(id))) as ScanDocumentRecord | undefined;
    return doc || null;
  }

  async getDocumentWithPages(id: string): Promise<ScannerDocumentWithPages | null> {
    const db = await openScannerDatabase();
    const tx = db.transaction([STORE_DOCUMENTS, STORE_PAGES, STORE_BLOBS], 'readonly');
    const docStore = tx.objectStore(STORE_DOCUMENTS);
    const pageStore = tx.objectStore(STORE_PAGES);
    const blobStore = tx.objectStore(STORE_BLOBS);

    const doc = (await idbRequest(docStore.get(id))) as ScanDocumentRecord | undefined;
    if (!doc) return null;

    const pages: ScannerDocumentWithPages['pages'] = [];
    for (const pageId of doc.pageIds) {
      const pageRec = (await idbRequest(pageStore.get(pageId))) as ScanPageRecord | undefined;
      if (!pageRec) continue;
      const blobEntry = (await idbRequest(blobStore.get(pageRec.originalBlobId))) as BlobEntry | undefined;
      const originalBlob = blobEntry?.blob || pageRec.processedBlob;
      pages.push({ record: pageRec, originalBlob });
    }

    return { document: doc, pages };
  }

  async saveDocument(params: {
    document: ScanDocumentRecord;
    pages: ScanPageRecord[];
    newOriginalBlobs: Array<{ id: string; blob: Blob }>;
    removedPageIds?: string[];
    removedBlobIds?: string[];
  }): Promise<ScanDocumentRecord> {
    const db = await openScannerDatabase();
    const tx = db.transaction([STORE_DOCUMENTS, STORE_PAGES, STORE_BLOBS], 'readwrite');
    const docStore = tx.objectStore(STORE_DOCUMENTS);
    const pageStore = tx.objectStore(STORE_PAGES);
    const blobStore = tx.objectStore(STORE_BLOBS);

    const nowIso = new Date().toISOString();

    for (const entry of params.newOriginalBlobs) {
      const blobRec: BlobEntry = { id: entry.id, blob: entry.blob, createdAt: nowIso };
      blobStore.put(blobRec);
    }

    for (const page of params.pages) {
      pageStore.put(page);
    }

    for (const pageId of params.removedPageIds || []) {
      pageStore.delete(pageId);
    }

    for (const blobId of params.removedBlobIds || []) {
      blobStore.delete(blobId);
    }

    docStore.put(params.document);
    await idbTransactionDone(tx);
    return params.document;
  }

  async deleteDocument(id: string): Promise<void> {
    const db = await openScannerDatabase();
    const existing = await this.getDocumentWithPages(id);

    const tx = db.transaction([STORE_DOCUMENTS, STORE_PAGES, STORE_BLOBS], 'readwrite');
    const docStore = tx.objectStore(STORE_DOCUMENTS);
    const pageStore = tx.objectStore(STORE_PAGES);
    const blobStore = tx.objectStore(STORE_BLOBS);

    docStore.delete(id);
    if (existing) {
      for (const item of existing.pages) {
        pageStore.delete(item.record.id);
        blobStore.delete(item.record.originalBlobId);
      }
    }
    await idbTransactionDone(tx);
  }

  async updateSyncMeta(id: string, sync: ScanDocumentSyncMeta): Promise<void> {
    const db = await openScannerDatabase();
    const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
    const docStore = tx.objectStore(STORE_DOCUMENTS);
    const existing = (await idbRequest(docStore.get(id))) as ScanDocumentRecord | undefined;
    if (!existing) return;
    docStore.put({
      ...existing,
      sync,
      updatedAt: new Date().toISOString(),
    });
    await idbTransactionDone(tx);
  }

  async linkToSchedule(id: string, scheduleId: string | null, clientName?: string | null): Promise<void> {
    const db = await openScannerDatabase();
    const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
    const docStore = tx.objectStore(STORE_DOCUMENTS);
    const existing = (await idbRequest(docStore.get(id))) as ScanDocumentRecord | undefined;
    if (!existing) return;
    docStore.put({
      ...existing,
      linkedScheduleId: scheduleId,
      linkedClientName: clientName ?? existing.linkedClientName ?? null,
      updatedAt: new Date().toISOString(),
    });
    await idbTransactionDone(tx);
  }

  async getStorageEstimate(): Promise<ScannerStorageEstimate> {
    let usageBytes = 0;
    let quotaBytes = 0;
    let supported = false;
    let isPersisted = false;

    try {
      if (typeof navigator !== 'undefined' && navigator.storage) {
        if (typeof navigator.storage.estimate === 'function') {
          const est = await navigator.storage.estimate();
          usageBytes = est.usage || 0;
          quotaBytes = est.quota || 0;
          supported = true;
        }
        if (typeof navigator.storage.persisted === 'function') {
          isPersisted = await navigator.storage.persisted();
        }
      }
    } catch {
      // Abaikan jika browser membatasi StorageManager API
    }

    const docs = await this.listDocuments().catch(() => [] as ScanDocumentRecord[]);
    const estimatedArchiveBytes = docs.reduce((sum, d) => sum + (d.estimatedSizeBytes || 0), 0);

    return {
      supported,
      usageBytes,
      quotaBytes,
      documentCount: docs.length,
      estimatedArchiveBytes,
      isPersisted,
      isIndexedDbAvailable: true,
    };
  }

  async requestPersistentStorage(): Promise<boolean> {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
        return await navigator.storage.persist();
      }
    } catch {
      // ignore
    }
    return false;
  }

  async listSavedAssets(): Promise<ScannerSavedAsset[]> {
    const db = await openScannerDatabase();
    if (!db.objectStoreNames.contains(STORE_ASSETS)) return [];
    const tx = db.transaction(STORE_ASSETS, 'readonly');
    const all = (await idbRequest(tx.objectStore(STORE_ASSETS).getAll())) as ScannerSavedAsset[];
    return all.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async saveAsset(asset: ScannerSavedAsset): Promise<ScannerSavedAsset> {
    const db = await openScannerDatabase();
    if (!db.objectStoreNames.contains(STORE_ASSETS)) return asset;
    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    tx.objectStore(STORE_ASSETS).put(asset);
    await idbTransactionDone(tx);
    return asset;
  }

  async deleteAsset(id: string): Promise<void> {
    const db = await openScannerDatabase();
    if (!db.objectStoreNames.contains(STORE_ASSETS)) return;
    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    tx.objectStore(STORE_ASSETS).delete(id);
    await idbTransactionDone(tx);
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// In-Memory Fallback (untuk browser incognito super ketat jika IndexedDB diblokir)
// ──────────────────────────────────────────────────────────────────────────────

class MemoryFallbackScannerRepository implements ScannerArchiveRepository {
  readonly mode = 'memory-fallback' as const;
  private docs = new Map<string, ScanDocumentRecord>();
  private pages = new Map<string, ScanPageRecord>();
  private blobs = new Map<string, Blob>();
  private assets = new Map<string, ScannerSavedAsset>();

  async listDocuments(): Promise<ScanDocumentRecord[]> {
    return Array.from(this.docs.values()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  async getDocument(id: string): Promise<ScanDocumentRecord | null> {
    return this.docs.get(id) || null;
  }

  async getDocumentWithPages(id: string): Promise<ScannerDocumentWithPages | null> {
    const doc = this.docs.get(id);
    if (!doc) return null;
    const pages: ScannerDocumentWithPages['pages'] = [];
    for (const pageId of doc.pageIds) {
      const rec = this.pages.get(pageId);
      if (!rec) continue;
      const originalBlob = this.blobs.get(rec.originalBlobId) || rec.processedBlob;
      pages.push({ record: rec, originalBlob });
    }
    return { document: doc, pages };
  }

  async saveDocument(params: {
    document: ScanDocumentRecord;
    pages: ScanPageRecord[];
    newOriginalBlobs: Array<{ id: string; blob: Blob }>;
    removedPageIds?: string[];
    removedBlobIds?: string[];
  }): Promise<ScanDocumentRecord> {
    for (const b of params.newOriginalBlobs) this.blobs.set(b.id, b.blob);
    for (const p of params.pages) this.pages.set(p.id, p);
    for (const pid of params.removedPageIds || []) this.pages.delete(pid);
    for (const bid of params.removedBlobIds || []) this.blobs.delete(bid);
    this.docs.set(params.document.id, params.document);
    return params.document;
  }

  async deleteDocument(id: string): Promise<void> {
    const doc = this.docs.get(id);
    if (doc) {
      for (const pid of doc.pageIds) {
        const rec = this.pages.get(pid);
        if (rec) this.blobs.delete(rec.originalBlobId);
        this.pages.delete(pid);
      }
    }
    this.docs.delete(id);
  }

  async updateSyncMeta(id: string, sync: ScanDocumentSyncMeta): Promise<void> {
    const existing = this.docs.get(id);
    if (!existing) return;
    this.docs.set(id, { ...existing, sync, updatedAt: new Date().toISOString() });
  }

  async linkToSchedule(id: string, scheduleId: string | null, clientName?: string | null): Promise<void> {
    const existing = this.docs.get(id);
    if (!existing) return;
    this.docs.set(id, {
      ...existing,
      linkedScheduleId: scheduleId,
      linkedClientName: clientName ?? existing.linkedClientName ?? null,
      updatedAt: new Date().toISOString(),
    });
  }

  async getStorageEstimate(): Promise<ScannerStorageEstimate> {
    const docs = await this.listDocuments();
    const estimatedArchiveBytes = docs.reduce((sum, d) => sum + (d.estimatedSizeBytes || 0), 0);
    return {
      supported: false,
      usageBytes: estimatedArchiveBytes,
      quotaBytes: 0,
      documentCount: docs.length,
      estimatedArchiveBytes,
      isPersisted: false,
      isIndexedDbAvailable: false,
    };
  }

  async requestPersistentStorage(): Promise<boolean> {
    return false;
  }

  async listSavedAssets(): Promise<ScannerSavedAsset[]> {
    return Array.from(this.assets.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async saveAsset(asset: ScannerSavedAsset): Promise<ScannerSavedAsset> {
    this.assets.set(asset.id, asset);
    return asset;
  }

  async deleteAsset(id: string): Promise<void> {
    this.assets.delete(id);
  }
}

let cachedRepo: ScannerArchiveRepository | null = null;

export async function resolveScannerRepository(): Promise<ScannerArchiveRepository> {
  if (cachedRepo) return cachedRepo;
  try {
    await openScannerDatabase();
    cachedRepo = new IndexedDbScannerRepository();
  } catch (err) {
    console.warn('[ScannerDB] IndexedDB tidak dapat dibuka, memakai penyimpanan sementara memori:', err);
    cachedRepo = new MemoryFallbackScannerRepository();
  }
  return cachedRepo;
}

/**
 * Stub adapter Google Drive (Tahap 2).
 * Struktur folder & metadata sudah diselaraskan dengan POST /api/upload-drive di AksaraSync.
 */
export const scannerGoogleDriveAdapterStub: ScannerCloudSyncAdapter = {
  isEnabled: false,
  providerName: 'Google Drive (AksaraSync)',
  async syncDocument(doc) {
    const meta = getScannerCategoryMeta(doc.category);
    const folder = `${doc.partyName || 'Arsip Kantor'}/${meta.driveSubfolder}`;
    throw new Error(
      `Sinkronisasi Google Drive belum diaktifkan pada tahap lokal ini (target folder siap: ${folder}).`
    );
  },
};
