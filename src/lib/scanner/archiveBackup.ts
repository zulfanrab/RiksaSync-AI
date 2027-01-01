/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import PizZip from 'pizzip';
import { saveAs } from 'file-saver';
import { toWibDate } from '../dateUtils';
import {
  normalizeScannerCategory,
  type PageOverlayItem,
  type PdfExportSettings,
  type QuadCorners,
  type ScanDocumentRecord,
  type ScanFilterPreset,
  type ScannerArchiveRepository,
  type ScannerCategory,
  type ScanPageRecord,
  type PageRotation,
} from '../../types/scanner';
import { stripUnderscoresFromFileName } from './scannerDb';

const LAST_BACKUP_STORAGE_KEY = 'aksara_scanner_last_backup_at';
const BACKUP_SCHEMA_VERSION = 1;

interface SerializedPageManifest {
  id: string;
  documentId: string;
  originalBlobId: string;
  corners: QuadCorners;
  autoDetectedCorners?: QuadCorners;
  autoDetectedConfidence?: number;
  rotation: PageRotation;
  filter: ScanFilterPreset;
  brightness: number;
  contrast: number;
  shadowRemoval: boolean;
  overlays?: PageOverlayItem[];
  width: number;
  height: number;
  createdAt: string;
  updatedAt: string;
  originalFile: string;
  processedFile: string;
  thumbFile: string;
}

interface SerializedDocumentManifest {
  id: string;
  title: string;
  generatedFileName: string;
  category: ScannerCategory;
  documentNumber?: string;
  customFileName?: string;
  partyName: string;
  documentDate: string;
  tags: string[];
  notes: string;
  pageIds: string[];
  pageCount: number;
  exportSettings: PdfExportSettings;
  estimatedSizeBytes: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  sync: ScanDocumentRecord['sync'];
  linkedScheduleId?: string | null;
  linkedClientName?: string | null;
  coverThumbFile?: string;
}

interface BackupManifest {
  app: 'AksaraSync-Scanner';
  schemaVersion: number;
  exportedAt: string;
  documentCount: number;
  documents: SerializedDocumentManifest[];
  pages: SerializedPageManifest[];
}

export function getLastBackupTimestamp(): string | null {
  try {
    return localStorage.getItem(LAST_BACKUP_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function markBackupCompletedNow(): string {
  const iso = new Date().toISOString();
  try {
    localStorage.setItem(LAST_BACKUP_STORAGE_KEY, iso);
  } catch {
    // ignore
  }
  return iso;
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Ekspor seluruh arsip lokal (atau daftar ID tertentu) ke 1 file .zip mandiri
 * menggunakan PizZip yang sudah terpasang di AksaraSync.
 */
export async function exportArchiveBackupZip(
  repo: ScannerArchiveRepository,
  documentIds?: string[],
  onProgress?: (pct: number, label: string) => void
): Promise<{ fileName: string; documentCount: number; sizeBytes: number }> {
  onProgress?.(5, 'Membaca daftar arsip lokal...');
  const allDocs = await repo.listDocuments();
  const targetDocs =
    documentIds && documentIds.length > 0
      ? allDocs.filter((d) => documentIds.includes(d.id))
      : allDocs;

  if (targetDocs.length === 0) {
    throw new Error('Belum ada dokumen arsip untuk dibackup.');
  }

  const zip = new PizZip();
  const docManifests: SerializedDocumentManifest[] = [];
  const pageManifests: SerializedPageManifest[] = [];
  const addedBlobIds = new Set<string>();

  for (let i = 0; i < targetDocs.length; i++) {
    const doc = targetDocs[i];
    const pct = 10 + Math.round(((i + 1) / targetDocs.length) * 75);
    onProgress?.(pct, `Mengemas (${i + 1}/${targetDocs.length}): ${doc.title}`);

    const full = await repo.getDocumentWithPages(doc.id);
    if (!full) continue;

    let coverThumbFile: string | undefined;
    if (full.document.coverThumbBlob) {
      coverThumbFile = `covers/${full.document.id}.jpg`;
      zip.file(coverThumbFile, await blobToUint8Array(full.document.coverThumbBlob));
    }

    docManifests.push({
      id: full.document.id,
      title: full.document.title,
      generatedFileName: stripUnderscoresFromFileName(full.document.generatedFileName, 'pdf'),
      category: normalizeScannerCategory(full.document.category),
      documentNumber: full.document.documentNumber,
      customFileName: full.document.customFileName,
      partyName: full.document.partyName,
      documentDate: full.document.documentDate,
      tags: full.document.tags || [],
      notes: full.document.notes || '',
      pageIds: full.document.pageIds,
      pageCount: full.document.pageCount,
      exportSettings: full.document.exportSettings,
      estimatedSizeBytes: full.document.estimatedSizeBytes,
      createdBy: full.document.createdBy,
      createdAt: full.document.createdAt,
      updatedAt: full.document.updatedAt,
      sync: full.document.sync,
      linkedScheduleId: full.document.linkedScheduleId ?? null,
      linkedClientName: full.document.linkedClientName ?? null,
      coverThumbFile,
    });

    for (const item of full.pages) {
      const p = item.record;
      const originalFile = `originals/${p.originalBlobId}.jpg`;
      const processedFile = `processed/${p.id}.jpg`;
      const thumbFile = `thumbs/${p.id}.jpg`;

      if (!addedBlobIds.has(p.originalBlobId)) {
        addedBlobIds.add(p.originalBlobId);
        zip.file(originalFile, await blobToUint8Array(item.originalBlob));
      }
      zip.file(processedFile, await blobToUint8Array(p.processedBlob));
      zip.file(thumbFile, await blobToUint8Array(p.thumbBlob));

      pageManifests.push({
        id: p.id,
        documentId: p.documentId,
        originalBlobId: p.originalBlobId,
        corners: p.corners,
        autoDetectedCorners: p.autoDetectedCorners,
        autoDetectedConfidence: p.autoDetectedConfidence,
        rotation: p.rotation,
        filter: p.filter,
        brightness: p.brightness,
        contrast: p.contrast,
        shadowRemoval: p.shadowRemoval,
        overlays: p.overlays && p.overlays.length > 0 ? p.overlays : undefined,
        width: p.width,
        height: p.height,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        originalFile,
        processedFile,
        thumbFile,
      });
    }
  }

  const manifest: BackupManifest = {
    app: 'AksaraSync-Scanner',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    documentCount: docManifests.length,
    documents: docManifests,
    pages: pageManifests,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  onProgress?.(92, 'Menyusun file backup ZIP...');
  const outBlob = zip.generate({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'STORE', // JPEG sudah terkompresi — STORE jauh lebih cepat & hemat RAM di HP!
  }) as Blob;

  const dateTag = toWibDate(new Date()) || 'backup';
  const fileName = `AksaraSync Arsip Scanner ${dateTag}.zip`;
  saveAs(outBlob, fileName);
  markBackupCompletedNow();
  onProgress?.(100, 'Backup lokal selesai diunduh.');

  return {
    fileName,
    documentCount: docManifests.length,
    sizeBytes: outBlob.size,
  };
}

/**
 * Impor & pulihkan arsip lokal dari file backup ZIP (.zip) yang diekspor AksaraSync.
 */
export async function importArchiveBackupZip(
  repo: ScannerArchiveRepository,
  file: File,
  options: { overwriteExisting?: boolean } = {},
  onProgress?: (pct: number, label: string) => void
): Promise<{ imported: number; skipped: number; totalInBackup: number }> {
  onProgress?.(10, 'Membaca file backup...');
  const buf = await file.arrayBuffer();
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch {
    throw new Error('File tidak valid. Pilih file backup .zip hasil ekspor AksaraSync Scanner.');
  }

  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) {
    throw new Error('Struktur backup tidak dikenali (manifest.json tidak ditemukan).');
  }

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(manifestEntry.asText()) as BackupManifest;
  } catch {
    throw new Error('Manifest backup rusak atau tidak dapat dibaca.');
  }

  if (manifest.app !== 'AksaraSync-Scanner' || !Array.isArray(manifest.documents)) {
    throw new Error('File ZIP ini bukan backup Arsip Scanner AksaraSync.');
  }

  const existingDocs = await repo.listDocuments();
  const existingMap = new Map(existingDocs.map((d) => [d.id, d]));

  const pagesByDoc = new Map<string, SerializedPageManifest[]>();
  for (const pm of manifest.pages || []) {
    const list = pagesByDoc.get(pm.documentId) || [];
    list.push(pm);
    pagesByDoc.set(pm.documentId, list);
  }

  let imported = 0;
  let skipped = 0;

  for (let i = 0; i < manifest.documents.length; i++) {
    const dm = manifest.documents[i];
    const pct = 20 + Math.round(((i + 1) / Math.max(1, manifest.documents.length)) * 75);
    onProgress?.(pct, `Memulihkan (${i + 1}/${manifest.documents.length}): ${dm.title}`);

    if (existingMap.has(dm.id) && !options.overwriteExisting) {
      skipped++;
      continue;
    }

    const rawPages = pagesByDoc.get(dm.id) || [];
    const pageById = new Map(rawPages.map((p) => [p.id, p]));
    const orderedPages = (dm.pageIds || [])
      .map((pid) => pageById.get(pid))
      .filter((p): p is SerializedPageManifest => Boolean(p));

    const newOriginalBlobs: Array<{ id: string; blob: Blob }> = [];
    const seenBlobs = new Set<string>();
    const pageRecords: ScanPageRecord[] = [];

    for (const pm of orderedPages) {
      const origZip = zip.file(pm.originalFile);
      const procZip = zip.file(pm.processedFile);
      const thumbZip = zip.file(pm.thumbFile);
      if (!procZip) continue;

      const processedBlob = new Blob([procZip.asUint8Array()], { type: 'image/jpeg' });
      const thumbBlob = thumbZip
        ? new Blob([thumbZip.asUint8Array()], { type: 'image/jpeg' })
        : processedBlob;
      const originalBlob = origZip
        ? new Blob([origZip.asUint8Array()], { type: 'image/jpeg' })
        : processedBlob;

      if (!seenBlobs.has(pm.originalBlobId)) {
        seenBlobs.add(pm.originalBlobId);
        newOriginalBlobs.push({ id: pm.originalBlobId, blob: originalBlob });
      }

      pageRecords.push({
        id: pm.id,
        documentId: pm.documentId,
        originalBlobId: pm.originalBlobId,
        corners: pm.corners,
        autoDetectedCorners: pm.autoDetectedCorners,
        autoDetectedConfidence: pm.autoDetectedConfidence,
        rotation: pm.rotation || 0,
        filter: pm.filter || 'magic',
        brightness: pm.brightness || 0,
        contrast: pm.contrast || 0,
        shadowRemoval: pm.shadowRemoval !== false,
        overlays: Array.isArray(pm.overlays) ? pm.overlays : [],
        width: pm.width || 1200,
        height: pm.height || 1600,
        thumbBlob,
        processedBlob,
        createdAt: pm.createdAt || dm.createdAt,
        updatedAt: pm.updatedAt || dm.updatedAt,
      });
    }

    if (pageRecords.length === 0) {
      skipped++;
      continue;
    }

    let coverThumbBlob: Blob | undefined = pageRecords[0].thumbBlob;
    if (dm.coverThumbFile) {
      const coverZip = zip.file(dm.coverThumbFile);
      if (coverZip) {
        coverThumbBlob = new Blob([coverZip.asUint8Array()], { type: 'image/jpeg' });
      }
    }

    const docRecord: ScanDocumentRecord = {
      id: dm.id,
      title: dm.title,
      generatedFileName: stripUnderscoresFromFileName(dm.generatedFileName, 'pdf'),
      category: normalizeScannerCategory(dm.category),
      documentNumber: dm.documentNumber,
      customFileName: dm.customFileName,
      partyName: dm.partyName || '',
      documentDate: dm.documentDate || toWibDate(new Date()),
      tags: Array.isArray(dm.tags) ? dm.tags : [],
      notes: dm.notes || '',
      pageIds: pageRecords.map((p) => p.id),
      pageCount: pageRecords.length,
      coverThumbBlob,
      exportSettings: dm.exportSettings || { pageSize: 'auto', quality: 'wa' },
      estimatedSizeBytes: dm.estimatedSizeBytes || pageRecords.reduce((s, p) => s + p.processedBlob.size, 0),
      createdBy: dm.createdBy || 'Import Backup',
      createdAt: dm.createdAt || new Date().toISOString(),
      updatedAt: dm.updatedAt || new Date().toISOString(),
      sync: dm.sync || { status: 'local' },
      linkedScheduleId: dm.linkedScheduleId ?? null,
      linkedClientName: dm.linkedClientName ?? null,
    };

    await repo.saveDocument({
      document: docRecord,
      pages: pageRecords,
      newOriginalBlobs,
    });
    imported++;
  }

  onProgress?.(100, 'Pemulihan arsip selesai.');
  return {
    imported,
    skipped,
    totalInBackup: manifest.documents.length,
  };
}
