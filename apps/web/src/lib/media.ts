/**
 * Helpers for lesson media links, shared by the learner player and the
 * instructor's lesson editor so both treat the same link the same way.
 */

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * The YouTube video ID in a link, or the link itself when it is a bare ID.
 * Handles watch?v=, youtu.be/, embed/, shorts/, live/ and v= in any position.
 */
export function youtubeId(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (YT_ID.test(value)) return value;
  const m =
    value.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed|shorts|live|v)\/|youtu\.be\/)([A-Za-z0-9_-]{11})/) ??
    value.match(/youtube\.com\/.*[?&]v=([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

/** The Vimeo video ID in a link, or the value itself when it is a bare number. */
export function vimeoId(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (/^\d+$/.test(value)) return value;
  const m = value.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  return m ? m[1] : null;
}

/** Which hosted player a lesson needs, if any. */
export function hostedKind(storage: string, filePath: string): 'youtube' | 'vimeo' | null {
  if (storage === 'vimeo' || /vimeo\.com\//.test(filePath)) return vimeoId(filePath) ? 'vimeo' : null;
  // A bare 11-character ID only counts as YouTube when YouTube is the chosen source.
  if (storage === 'youtube') return youtubeId(filePath) ? 'youtube' : null;
  return /youtube(?:-nocookie)?\.com|youtu\.be/.test(filePath) && youtubeId(filePath) ? 'youtube' : null;
}

export function youtubeEmbedUrl(id: string, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({ rel: '0', modestbranding: '1', playsinline: '1', ...extra });
  return `https://www.youtube-nocookie.com/embed/${id}?${params.toString()}`;
}

export function vimeoEmbedUrl(id: string): string {
  return `https://player.vimeo.com/video/${id}?title=0&byline=0&portrait=0&transparent=0&dnt=1`;
}

/**
 * The address to frame for an Embed lesson. Accepts a plain URL or pasted
 * <iframe> code (its src is used). Only http(s) addresses are allowed.
 */
export function embedSrc(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const fromTag = value.match(/<iframe[^>]*\ssrc=["']([^"']+)["']/i);
  const url = (fromTag ? fromTag[1] : value).replace(/&amp;/g, '&');
  if (!/^https?:\/\//i.test(url)) return null;
  const yt = /youtube(?:-nocookie)?\.com|youtu\.be/.test(url) ? youtubeId(url) : null;
  if (yt) return youtubeEmbedUrl(yt);
  const vm = /vimeo\.com/.test(url) && !/player\.vimeo\.com/.test(url) ? vimeoId(url) : null;
  if (vm) return vimeoEmbedUrl(vm);
  return url;
}

export interface QuizQuestion {
  q: string;
  options: string[];
  answer: number;
}

/** Reads the quiz JSON a quiz lesson stores. Bad or missing data gives no questions. */
export function parseQuiz(raw: string | null | undefined): QuizQuestion[] {
  try {
    const data = JSON.parse(raw || '[]');
    if (!Array.isArray(data)) return [];
    return data
      .filter((d) => d && typeof d === 'object')
      .map((d) => ({
        q: String(d.q ?? d.question ?? ''),
        options: Array.isArray(d.options) ? d.options.map((o: unknown) => String(o ?? '')) : [],
        answer: Number.isInteger(d.answer) ? d.answer : 0,
      }));
  } catch {
    return [];
  }
}
