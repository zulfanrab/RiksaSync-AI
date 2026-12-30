/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Building2,
  Check,
  FileDown,
  FileText,
  Layers,
  Loader2,
  X,
} from 'lucide-react';
import type { KendalaRecord, Manpower } from '../../types';
import type { KendalaPdfLayoutMode } from '../../lib/kendalaPdfExport';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';

interface KendalaExportPdfModalProps {
  isOpen: boolean;
  allRecords: KendalaRecord[];
  filteredRecords: KendalaRecord[];
  activeFilterLabel: string;
  manpowerList: Manpower[];
  activeUser?: string | null;
  onClose: () => void;
  onExportSuccess: (fileName: string, pageCount: number) => void;
  onExportError: (message: string) => void;
}

type ExportScopeChoice = 'filtered' | 'active_only' | 'all';

export default function KendalaExportPdfModal({
  isOpen,
  allRecords,
  filteredRecords,
  activeFilterLabel,
  manpowerList,
  activeUser,
  onClose,
  onExportSuccess,
  onExportError,
}: KendalaExportPdfModalProps) {
  const [layout, setLayout] = useState<KendalaPdfLayoutMode>('full');
  const [scope, setScope] = useState<ExportScopeChoice>('active_only');
  const [meetingNote, setMeetingNote] = useState('');
  const [includeSignature, setIncludeSignature] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  const backdrop = useBackdropDismiss(() => {
    if (!isExporting) onClose();
  }, isOpen && !isExporting);

  if (!isOpen) return null;

  const activeRecords = allRecords.filter(r => r.status !== 'Selesai');
  const targetRecords =
    scope === 'filtered'
      ? filteredRecords
      : scope === 'active_only'
        ? activeRecords
        : allRecords;

  const computedScopeLabel =
    scope === 'filtered'
      ? activeFilterLabel || 'Sesuai Filter Tampilan'
      : scope === 'active_only'
        ? 'Kendala Aktif (Belum & Proses)'
        : 'Seluruh Database Kendala';

  const handleGenerate = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const { exportKendalaExecutivePdf } = await import('../../lib/kendalaPdfExport');
      const res = await exportKendalaExecutivePdf({
        records: targetRecords,
        manpowerList,
        scopeLabel: computedScopeLabel,
        layout,
        preparedBy: activeUser || 'Tim Operasional & Teknik',
        meetingNote: meetingNote.trim(),
        includeSignatureBlock: includeSignature,
      });
      onExportSuccess(res.fileName, res.pageCount);
      onClose();
    } catch (err: any) {
      onExportError(err?.message || 'Gagal menyusun laporan PDF.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[125] bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      {...backdrop}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white sm:rounded-2xl rounded-t-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
              Export Laporan PDF Resmi
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Format korporat A4 Landscape · PT Aksara Riksa Perdana (siap presentasi &amp; cetak)
            </p>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Format Laporan */}
          <div className="space-y-2">
            <label className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 block">
              Format Laporan
            </label>
            <div className="grid grid-cols-1 gap-2">
              {(
                [
                  {
                    id: 'full',
                    icon: Layers,
                    title: 'Laporan Lengkap (Rekomendasi Presentasi)',
                    desc: 'Ringkasan metrik + daftar rinci kendala & rencana lanjut + rekap per perusahaan.',
                  },
                  {
                    id: 'detail',
                    icon: FileText,
                    title: 'Daftar Rinci Operasional Saja',
                    desc: 'Fokus pada tabel temuan, tahapan progres, PIC, target, dan status.',
                  },
                  {
                    id: 'executive',
                    icon: Building2,
                    title: 'Ringkasan Eksekutif per Perusahaan',
                    desc: 'Padat 1–2 halaman untuk pemaparan singkat ke manajemen / direksi.',
                  },
                ] as const
              ).map(opt => {
                const Icon = opt.icon;
                const active = layout === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLayout(opt.id)}
                    className={`text-left p-3 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                      active
                        ? 'border-emerald-600 bg-emerald-50/40 ring-1 ring-emerald-600/20'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div
                      className={`p-2 rounded-lg shrink-0 ${
                        active ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="text-xs font-extrabold text-slate-900 block">
                        {opt.title}
                      </span>
                      <span className="text-[11px] text-slate-500 block mt-0.5 leading-snug">
                        {opt.desc}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cakupan Data */}
          <div className="space-y-2">
            <label className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 block">
              Cakupan Data
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'active_only', label: 'Kendala Aktif', count: activeRecords.length },
                  { id: 'filtered', label: 'Sesuai Filter', count: filteredRecords.length },
                  { id: 'all', label: 'Semua Data', count: allRecords.length },
                ] as const
              ).map(item => {
                const active = scope === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setScope(item.id)}
                    className={`px-2.5 py-2 rounded-xl border text-center transition-all cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <span className="text-[11px] font-bold block">{item.label}</span>
                    <span
                      className={`text-[10px] font-mono block mt-0.5 ${
                        active ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {item.count} item
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Catatan Presentasi Opsional */}
          <div className="space-y-1.5">
            <label className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 block">
              Catatan / Sorotan Rapat (Opsional)
            </label>
            <textarea
              rows={2}
              value={meetingNote}
              onChange={e => setMeetingNote(e.target.value)}
              placeholder="Mis. Prioritas minggu ini: penjadwalan menghadap pengawas spesialis untuk 4 klien Elevator..."
              className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-600"
            />
          </div>

          {/* Toggle Pengesahan */}
          <button
            type="button"
            onClick={() => setIncludeSignature(v => !v)}
            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 cursor-pointer text-left"
          >
            <div>
              <span className="text-xs font-bold text-slate-800 block">
                Sertakan Kolom Pengesahan &amp; Tanda Tangan
              </span>
              <span className="text-[10.5px] text-slate-500 block">
                Disiapkan oleh PIC Operasional &amp; Mengetahui Direktur (Habsi Gufira Pradana, S.AP.)
              </span>
            </div>
            <span
              className={`h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                includeSignature
                  ? 'bg-emerald-700 border-emerald-700 text-white'
                  : 'bg-white border-slate-300'
              }`}
            >
              {includeSignature && <Check className="h-3.5 w-3.5" />}
            </span>
          </button>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-500">
            Mencetak <strong className="text-slate-800">{targetRecords.length}</strong> item
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isExporting}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={isExporting || targetRecords.length === 0}
              onClick={handleGenerate}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-extrabold shadow-xs cursor-pointer"
            >
              {isExporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileDown className="h-3.5 w-3.5" />
              )}
              <span>{isExporting ? 'Menyusun PDF...' : 'Unduh PDF'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
