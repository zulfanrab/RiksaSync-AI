import React, { useEffect, useMemo, useState } from 'react';
import {
  Link2, Plus, ExternalLink, Trash2, Pencil, Check, X, Eye, EyeOff, Loader2, AlertCircle
} from 'lucide-react';
import { toEmbedUrl } from '../../lib/drivePreview';
import {
  getDisplayLinkLabel,
  getLinkMeta,
  normalizeSafeUrl,
  parseMaterialLinks,
  serializeMaterialLinks,
  type MaterialLinkItem,
} from '../../lib/meetingLinks';

interface MaterialLinksManagerProps {
  materialUrl: string | null | undefined;
  sessionTitle: string;
  variant: 'card' | 'stage';
  onSaveMaterialUrl: (serialized: string | null) => Promise<void>;
}

const MaterialLinksManager: React.FC<MaterialLinksManagerProps> = ({
  materialUrl,
  sessionTitle,
  variant,
  onSaveMaterialUrl,
}) => {
  const links = useMemo(() => parseMaterialLinks(materialUrl), [materialUrl]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [draftUrl, setDraftUrl] = useState('');
  const [draftLabel, setDraftLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Reset pilihan aktif saat daftar link / sesi berganti
  useEffect(() => {
    setActiveIndex(prev => (links.length === 0 ? 0 : Math.min(prev, links.length - 1)));
    setAdding(false);
    setEditingIdx(null);
    setFormError(null);
    setPreviewOpen(false);
  }, [materialUrl, sessionTitle, links.length]);

  const persistLinks = async (next: MaterialLinkItem[]) => {
    setSaving(true);
    setFormError(null);
    try {
      await onSaveMaterialUrl(serializeMaterialLinks(next));
    } catch (err) {
      setFormError(`Gagal menyimpan link: ${(err as Error).message}`);
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const openAddForm = () => {
    setEditingIdx(null);
    setDraftUrl('');
    setDraftLabel('');
    setFormError(null);
    setAdding(true);
  };

  const openEditForm = (idx: number) => {
    const item = links[idx];
    if (!item) return;
    setAdding(false);
    setEditingIdx(idx);
    setDraftUrl(item.url);
    setDraftLabel(item.label);
    setFormError(null);
  };

  const cancelForm = () => {
    setAdding(false);
    setEditingIdx(null);
    setDraftUrl('');
    setDraftLabel('');
    setFormError(null);
  };

  const submitForm = async () => {
    // Mendukung paste lebih dari 1 link sekaligus (dipisah baris baru) saat menambah
    const rawLines = draftUrl
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);

    if (rawLines.length === 0) {
      setFormError('Masukkan URL materi yang valid (contoh: https://docs.google.com/...).');
      return;
    }

    const normalizedList: string[] = [];
    for (const line of rawLines) {
      const safe = normalizeSafeUrl(line);
      if (!safe) {
        setFormError(`URL tidak valid: "${line}". Pastikan link diawali https:// atau domain yang valid.`);
        return;
      }
      normalizedList.push(safe);
    }

    if (editingIdx !== null) {
      const next = links.map((item, i) =>
        i === editingIdx ? { label: draftLabel.trim(), url: normalizedList[0] } : item
      );
      await persistLinks(next);
      setActiveIndex(editingIdx);
      cancelForm();
      return;
    }

    const newItems: MaterialLinkItem[] = normalizedList.map((url, idx) => ({
      label: normalizedList.length === 1 ? draftLabel.trim() : (draftLabel.trim() ? `${draftLabel.trim()} ${idx + 1}` : ''),
      url,
    }));
    const next = [...links, ...newItems];
    await persistLinks(next);
    const firstNewIdx = links.length;
    setActiveIndex(firstNewIdx);
    if (variant === 'card' && toEmbedUrl(newItems[0].url).embedUrl) {
      setPreviewOpen(true);
    }
    cancelForm();
  };

  const removeLink = async (idx: number) => {
    const next = links.filter((_, i) => i !== idx);
    await persistLinks(next);
    if (activeIndex >= next.length) {
      setActiveIndex(Math.max(0, next.length - 1));
    }
  };

  const activeLink = links[activeIndex] || links[0] || null;
  const activeEmbed = useMemo(() => toEmbedUrl(activeLink?.url), [activeLink?.url]);

  const inputCls =
    'w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/10 font-medium';

  const renderForm = () => (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
      <div className="grid grid-cols-12 gap-2">
        <input
          type="text"
          value={draftLabel}
          onChange={e => setDraftLabel(e.target.value)}
          placeholder="Label link (opsional, mis. Slide Utama / Lampiran PDF)"
          className={`${inputCls} col-span-4`}
          disabled={saving}
        />
        <input
          type="url"
          value={draftUrl}
          onChange={e => { setDraftUrl(e.target.value); setFormError(null); }}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitForm().catch(() => {});
            } else if (e.key === 'Escape') {
              cancelForm();
            }
          }}
          placeholder="Tempel link Google Slides / Drive / Canva / YouTube / PDF..."
          className={`${inputCls} col-span-8`}
          autoFocus
          disabled={saving}
        />
      </div>
      {formError && (
        <p className="text-[11px] text-rose-600 font-semibold flex items-center gap-1">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {formError}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-slate-500 font-medium">
          Tekan Enter untuk simpan. Bisa tambah banyak link dalam satu sesi.
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={cancelForm}
            disabled={saving}
            className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            <X className="h-3 w-3" /> Batal
          </button>
          <button
            type="button"
            onClick={() => submitForm().catch(() => {})}
            disabled={saving}
            className="flex items-center gap-1 text-[11px] font-bold px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 cursor-pointer"
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            {editingIdx !== null ? 'Simpan Perubahan' : 'Tambahkan Link'}
          </button>
        </div>
      </div>
    </div>
  );

  // ── STAGE VARIANT (Live Stage View) ─────────────────────────────────────────
  if (variant === 'stage') {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5 text-emerald-600" /> Materi Presentasi
            </h3>
            {links.length > 0 && (
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                {links.length} link
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {activeLink && (
              <a
                href={activeLink.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Buka di Tab Baru
              </a>
            )}
            <button
              type="button"
              onClick={adding ? cancelForm : openAddForm}
              className="flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Tambah Link
            </button>
          </div>
        </div>

        {(adding || editingIdx !== null) && renderForm()}

        {links.length > 0 ? (
          <>
            {/* Tab pemilih antar link materi */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {links.map((item, idx) => {
                const isActive = idx === activeIndex;
                const meta = getLinkMeta(item.url);
                const label = getDisplayLinkLabel(item, idx);
                return (
                  <div
                    key={`${item.url}-${idx}`}
                    className={`inline-flex items-center rounded-xl border transition-all ${
                      isActive
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveIndex(idx)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold cursor-pointer"
                    >
                      <span
                        className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded border ${
                          isActive ? 'bg-white/15 text-emerald-300 border-white/20' : meta.badgeClass
                        }`}
                      >
                        {meta.platformLabel}
                      </span>
                      <span className="max-w-[200px] truncate">{label}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(idx)}
                      title="Edit label / URL"
                      className={`p-1.5 hover:opacity-80 cursor-pointer ${isActive ? 'text-slate-300' : 'text-slate-400'}`}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeLink(idx).catch(() => {})}
                      disabled={saving}
                      title="Hapus link ini"
                      className={`pr-2.5 pl-1 py-1.5 hover:text-rose-500 cursor-pointer ${isActive ? 'text-slate-300' : 'text-slate-400'}`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {activeLink && (
              activeEmbed.embedUrl ? (
                <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <iframe
                    key={activeEmbed.embedUrl}
                    src={activeEmbed.embedUrl}
                    title={`Materi ${sessionTitle} - ${getDisplayLinkLabel(activeLink, activeIndex)}`}
                    className="absolute inset-0 w-full h-full"
                    allow="autoplay; fullscreen"
                    allowFullScreen
                  />
                </div>
              ) : (
                <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-6 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-slate-800">
                      {activeEmbed.kind === 'canva' ? 'Presentasi Canva siap dibuka' : 'Materi eksternal tersedia'}
                      {activeLink.label ? ` · ${activeLink.label}` : ''}
                    </p>
                    <p className="text-xs text-slate-500 font-medium mt-0.5 truncate max-w-2xl">{activeLink.url}</p>
                  </div>
                  <a
                    href={activeLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 flex items-center gap-2 text-xs font-bold px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm"
                  >
                    <ExternalLink className="h-4 w-4" /> Buka Presentasi
                  </a>
                </div>
              )
            )}
          </>
        ) : (
          !adding && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 py-8 text-center text-xs text-slate-400 font-medium">
              Belum ada link materi untuk sesi ini. Klik <b>+ Tambah Link</b> di kanan atas untuk menempel satu atau beberapa link materi.
            </div>
          )
        )}
      </div>
    );
  }

  // ── CARD VARIANT (Rundown Card) ─────────────────────────────────────────────
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
          <Link2 className="h-3 w-3" /> Link Materi ({links.length})
        </label>
        <button
          type="button"
          onClick={adding ? cancelForm : openAddForm}
          className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg hover:bg-emerald-100 cursor-pointer"
        >
          <Plus className="h-3 w-3" /> Tambah Link
        </button>
      </div>

      {(adding || editingIdx !== null) && renderForm()}

      {links.length > 0 ? (
        <div className="space-y-1.5">
          {links.map((item, idx) => {
            const meta = getLinkMeta(item.url);
            const embed = toEmbedUrl(item.url);
            const isPreviewing = previewOpen && activeIndex === idx && !!embed.embedUrl;
            const displayLabel = getDisplayLinkLabel(item, idx);

            return (
              <div
                key={`${item.url}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 px-2.5 py-1.5"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${meta.badgeClass}`}>
                    {meta.platformLabel}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-slate-700 truncate">{displayLabel}</p>
                    <p className="text-[10px] text-slate-400 truncate">{item.url}</p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {embed.embedUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isPreviewing) {
                          setPreviewOpen(false);
                        } else {
                          setActiveIndex(idx);
                          setPreviewOpen(true);
                        }
                      }}
                      className={`flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-lg border cursor-pointer ${
                        isPreviewing
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-indigo-50 text-indigo-700 border-indigo-100 hover:bg-indigo-100'
                      }`}
                    >
                      {isPreviewing ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      {isPreviewing ? 'Tutup' : 'Preview'}
                    </button>
                  )}
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    title="Buka di tab baru"
                  >
                    <ExternalLink className="h-3 w-3" /> Buka
                  </a>
                  <button
                    type="button"
                    onClick={() => openEditForm(idx)}
                    className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 cursor-pointer"
                    title="Edit link"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeLink(idx).catch(() => {})}
                    disabled={saving}
                    className="p-1.5 rounded-lg border border-rose-200 bg-white text-rose-500 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                    title="Hapus link"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        !adding && (
          <p className="text-[11px] text-slate-400 font-medium italic">
            Belum ada link materi untuk sesi ini.
          </p>
        )
      )}

      {previewOpen && activeEmbed.embedUrl && (
        <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
          <iframe
            key={activeEmbed.embedUrl}
            src={activeEmbed.embedUrl}
            title={`Materi ${sessionTitle}`}
            className="absolute inset-0 w-full h-full"
            allow="autoplay; fullscreen"
            allowFullScreen
          />
        </div>
      )}
    </div>
  );
};

export default MaterialLinksManager;
