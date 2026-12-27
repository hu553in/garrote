type NegotiatedFormat = 'html' | 'markdown' | 'not-acceptable';
type MediaType = 'text/html' | 'text/markdown';

interface MediaRange {
  media: MediaType | 'text/*' | '*/*';
  q: number;
  charset: boolean;
}

const Q_VALUE_RE = /^(?:0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?)$/u;

function splitRanges(header: string): string[] {
  const ranges: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < header.length; i++) {
    if (quoted && header[i] === '\\') {
      i++;
    } else if (header[i] === '"') {
      quoted = !quoted;
    } else if (!quoted && header[i] === ',') {
      ranges.push(header.slice(start, i));
      start = i + 1;
    }
  }
  if (!quoted) ranges.push(header.slice(start));
  return ranges;
}

function parseMediaRange(raw: string): MediaRange | null {
  const [type, ...params] = raw.toLowerCase().split(';');
  const media = type?.trim();
  if (media !== 'text/html' && media !== 'text/markdown' && media !== 'text/*' && media !== '*/*') {
    return null;
  }

  let q: number | undefined;
  let charset = false;
  for (const param of params) {
    const field = param.trim();
    if (!field) continue;
    if (field.startsWith('q=')) {
      const value = field.slice(2);
      if (q !== undefined || !Q_VALUE_RE.test(value)) return null;
      q = Number(value);
    } else if (field.startsWith('charset=')) {
      const value = field.slice('charset='.length);
      const decoded =
        value.startsWith('"') && value.endsWith('"')
          ? value.slice(1, -1).replaceAll(/\\(.)/gu, '$1')
          : value;
      if (decoded !== 'utf-8') return null;
      charset = true;
    } else {
      return null;
    }
  }
  return { media, q: q ?? 1, charset };
}

function matchQuality(ranges: readonly MediaRange[], target: MediaType) {
  let best: MediaRange | undefined;
  let specificity = -1;
  for (const range of ranges) {
    if (range.media !== target && range.media !== 'text/*' && range.media !== '*/*') continue;
    const rank = range.media === target ? 4 : range.media === 'text/*' ? 2 : 0;
    const score = rank + Number(range.charset);
    if (score > specificity || (score === specificity && range.q > (best?.q ?? 0))) {
      best = range;
      specificity = score;
    }
  }
  return { q: best?.q ?? 0, explicit: best?.media === target };
}

export function negotiateAccept(acceptHeader: string | null): NegotiatedFormat {
  if (!acceptHeader || !/[^\s,]/u.test(acceptHeader)) return 'html';

  const ranges = splitRanges(acceptHeader)
    .map(part => parseMediaRange(part))
    .filter(range => range !== null);
  const html = matchQuality(ranges, 'text/html');
  const markdown = matchQuality(ranges, 'text/markdown');
  if (html.q === 0 && markdown.q === 0) return 'not-acceptable';
  if (markdown.q > html.q || (markdown.q === html.q && markdown.explicit)) return 'markdown';
  return 'html';
}
