/**
 * Helper konversi link materi (Google Drive / Slides / Docs / Sheets / PDF) ke URL embed/preview.
 */
export interface MaterialEmbed {
  embedUrl: string | null;
  kind: 'slides' | 'drive' | 'docs' | 'sheets' | 'pdf' | 'canva' | 'youtube' | 'other';
}

export const toEmbedUrl = (rawUrl: string | null | undefined): MaterialEmbed => {
  const url = (rawUrl || '').trim();
  if (!url) return { embedUrl: null, kind: 'other' };

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { embedUrl: null, kind: 'other' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { embedUrl: null, kind: 'other' };
  }

  const host = parsed.hostname.replace(/^www\./, '');

  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    let videoId: string | null = null;
    if (host === 'youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] || null;
    } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/embed/')) {
      videoId = parsed.pathname.split('/')[2] || null;
    } else {
      videoId = parsed.searchParams.get('v');
    }
    if (videoId) {
      return { embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(videoId)}`, kind: 'youtube' };
    }
    return { embedUrl: null, kind: 'youtube' };
  }

  if (host === 'docs.google.com') {
    // /presentation/d/<id>/..., /document/d/<id>/..., /spreadsheets/d/<id>/...
    const m = parsed.pathname.match(/^\/(presentation|document|spreadsheets)\/d\/([^/]+)/);
    if (m) {
      const [, type, id] = m;
      const kind = type === 'presentation' ? 'slides' : type === 'document' ? 'docs' : 'sheets';
      return { embedUrl: `https://docs.google.com/${type}/d/${id}/preview`, kind };
    }
  }

  if (host === 'drive.google.com') {
    // /file/d/<id>/view  |  /open?id=<id>  |  /uc?id=<id>
    const fileMatch = parsed.pathname.match(/\/file\/d\/([^/]+)/);
    const id = fileMatch?.[1] || parsed.searchParams.get('id');
    if (id) return { embedUrl: `https://drive.google.com/file/d/${id}/preview`, kind: 'drive' };

    // /drive/folders/<id> atau /drive/u/3/folders/<id>
    const folderMatch = parsed.pathname.match(/\/folders\/([^/?#]+)/);
    if (folderMatch?.[1]) {
      return { embedUrl: `https://drive.google.com/embeddedfolderview?id=${folderMatch[1]}#list`, kind: 'drive' };
    }
    return { embedUrl: null, kind: 'drive' };
  }

  if (host === 'canva.com' || host.endsWith('.canva.com')) {
    const designMatch = parsed.pathname.match(/^(\/design\/[^/]+\/[^/]+)/);
    if (designMatch) {
      return { embedUrl: `https://www.canva.com${designMatch[1]}/view?embed`, kind: 'canva' };
    }
    return { embedUrl: null, kind: 'canva' };
  }

  if (host === 'canva.link') {
    return { embedUrl: null, kind: 'canva' };
  }

  if (/\.pdf($|\?)/i.test(parsed.pathname + parsed.search)) {
    return { embedUrl: url, kind: 'pdf' };
  }

  return { embedUrl: null, kind: 'other' };
};
