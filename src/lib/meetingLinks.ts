import { toEmbedUrl, type MaterialEmbed } from './drivePreview';

export interface MaterialLinkItem {
  label: string;
  url: string;
}

export interface LinkPlatformMeta {
  kind: MaterialEmbed['kind'] | 'youtube';
  platformLabel: string;
  badgeClass: string;
}

/**
 * Pastikan URL valid dan hanya mengizinkan protokol http/https (mencegah javascript:/data: XSS).
 * Jika user menempel domain tanpa protokol (mis. canva.link/xxx), otomatis tambahkan https://.
 */
export function normalizeSafeUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z0-9.-]+\.[a-z]{2,}(\/|$|\?)/i.test(trimmed)
      ? `https://${trimmed}`
      : trimmed;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getLinkMeta(url: string): LinkPlatformMeta {
  const embed = toEmbedUrl(url);
  if (embed.kind === 'slides') {
    return { kind: 'slides', platformLabel: 'Google Slides', badgeClass: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  if (embed.kind === 'docs') {
    return { kind: 'docs', platformLabel: 'Google Docs', badgeClass: 'bg-sky-50 text-sky-700 border-sky-200' };
  }
  if (embed.kind === 'sheets') {
    return { kind: 'sheets', platformLabel: 'Google Sheets', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  if (embed.kind === 'drive') {
    return { kind: 'drive', platformLabel: 'Google Drive', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' };
  }
  if (embed.kind === 'canva') {
    return { kind: 'canva', platformLabel: 'Canva', badgeClass: 'bg-violet-50 text-violet-700 border-violet-200' };
  }
  if (embed.kind === 'youtube') {
    return { kind: 'youtube', platformLabel: 'YouTube', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' };
  }
  if (embed.kind === 'pdf') {
    return { kind: 'pdf', platformLabel: 'PDF', badgeClass: 'bg-red-50 text-red-700 border-red-200' };
  }
  return { kind: 'other', platformLabel: 'Tautan', badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' };
}

/**
 * Parse kolom material_url (TEXT) menjadi array MaterialLinkItem.
 * Backward compatible 100% dengan data lama (single URL string) maupun format baru (JSON array).
 */
export function parseMaterialLinks(raw: string | null | undefined): MaterialLinkItem[] {
  const text = (raw || '').trim();
  if (!text) return [];

  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        const items: MaterialLinkItem[] = [];
        for (const entry of parsed) {
          if (typeof entry === 'string') {
            const safe = normalizeSafeUrl(entry);
            if (safe) items.push({ label: '', url: safe });
          } else if (entry && typeof entry === 'object' && typeof entry.url === 'string') {
            const safe = normalizeSafeUrl(entry.url);
            if (safe) {
              items.push({
                label: typeof entry.label === 'string' ? entry.label.trim() : '',
                url: safe,
              });
            }
          }
        }
        return items;
      }
    } catch {
      // Fallback di bawah jika bukan JSON valid
    }
  }

  // Dukungan newline-separated URL jika pernah ditempel manual sekaligus
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const items: MaterialLinkItem[] = [];
  for (const line of lines) {
    const safe = normalizeSafeUrl(line);
    if (safe) items.push({ label: '', url: safe });
  }
  return items;
}

/**
 * Serialisasi array link kembali ke kolom material_url (TEXT).
 * - 0 link -> null
 * - 1 link tanpa label khusus -> string URL polos (kompatibel penuh dengan sistem lama)
 * - >1 link atau memiliki label khusus -> JSON array
 */
export function serializeMaterialLinks(links: MaterialLinkItem[]): string | null {
  const clean: MaterialLinkItem[] = [];
  for (const item of links) {
    const safe = normalizeSafeUrl(item.url);
    if (!safe) continue;
    clean.push({ label: (item.label || '').trim(), url: safe });
  }

  if (clean.length === 0) return null;
  if (clean.length === 1 && !clean[0].label) {
    return clean[0].url;
  }
  return JSON.stringify(clean);
}

export function getDisplayLinkLabel(item: MaterialLinkItem, index: number): string {
  if (item.label.trim()) return item.label.trim();
  const meta = getLinkMeta(item.url);
  return `${meta.platformLabel} #${index + 1}`;
}
