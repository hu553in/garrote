export type NegotiatedFormat = 'html' | 'markdown' | 'not-acceptable';

interface MediaRange {
  type: string;
  subtype: string;
  q: number;
  charsetMatched: boolean;
}

const TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const Q_VALUE_RE = /^(?:0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?)$/u;

function splitOutsideQuotes(
  input: string,
  delimiter: string,
  dropUnterminatedTail: boolean
): string[] | null {
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      current += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inQuotes = false;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      current += ch;
    } else if (ch === delimiter) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }

  if (inQuotes || escaped) {
    return dropUnterminatedTail ? parts : null;
  }

  parts.push(current);
  return parts;
}

function parseParamValue(raw: string): { value: string; quoted: boolean } | null {
  if (!raw) return null;

  if (raw[0] === '"') {
    if (raw.length < 2 || raw.at(-1) !== '"') {
      return null;
    }
    let out = '';
    let escaped = false;
    for (let i = 1; i < raw.length - 1; i++) {
      const ch = raw[i]!;
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        return null;
      } else {
        out += ch;
      }
    }
    if (escaped) {
      return null;
    }
    return { value: out, quoted: true };
  }

  if (!TOKEN_RE.test(raw)) {
    return null;
  }
  return { value: raw, quoted: false };
}

function parseMediaRange(rawRange: string): MediaRange | null {
  const segments = splitOutsideQuotes(rawRange, ';', false);
  if (!segments || segments.length === 0) {
    return null;
  }

  const mediaType = segments[0]!.trim().toLowerCase();
  const slash = mediaType.indexOf('/');
  if (slash <= 0 || slash !== mediaType.lastIndexOf('/') || slash === mediaType.length - 1) {
    return null;
  }

  const type = mediaType.slice(0, slash);
  const subtype = mediaType.slice(slash + 1);
  if (!TOKEN_RE.test(type) || !TOKEN_RE.test(subtype)) {
    return null;
  }
  if (type === '*' && subtype !== '*') {
    return null;
  }

  let q = 1;
  let seenQ = false;
  let charsetMatched = false;

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i]!.trim();
    if (!seg) continue;

    const eq = seg.indexOf('=');
    if (eq < 0) {
      if (seenQ && TOKEN_RE.test(seg)) {
        continue;
      }
      return null;
    }
    if (eq === 0) {
      return null;
    }

    const key = seg.slice(0, eq).toLowerCase();
    if (!TOKEN_RE.test(key)) {
      return null;
    }

    const parsedVal = parseParamValue(seg.slice(eq + 1));
    if (!parsedVal) {
      return null;
    }

    if (key === 'q') {
      if (seenQ || parsedVal.quoted || !Q_VALUE_RE.test(parsedVal.value)) {
        return null;
      }
      seenQ = true;
      q = Number(parsedVal.value);
      continue;
    }

    if (key === 'charset') {
      if (parsedVal.value.toLowerCase() !== 'utf-8') {
        return null;
      }
      if (!seenQ) {
        charsetMatched = true;
      }
      continue;
    }

    if (seenQ) {
      continue;
    }

    return null;
  }

  return { type, subtype, q, charsetMatched };
}

function parseAcceptHeader(header: string): {
  ranges: MediaRange[];
  hasNonEmptyElement: boolean;
} {
  const rawParts = splitOutsideQuotes(header, ',', true) ?? [];
  const ranges: MediaRange[] = [];
  let hasNonEmptyElement = false;

  for (const rawPart of rawParts) {
    const trimmed = rawPart.trim();
    if (!trimmed) continue;
    hasNonEmptyElement = true;

    const parsed = parseMediaRange(trimmed);
    if (parsed) {
      ranges.push(parsed);
    }
  }

  if (!hasNonEmptyElement && header.includes('"')) {
    hasNonEmptyElement = true;
  }

  return { ranges, hasNonEmptyElement };
}

function matchQuality(
  ranges: readonly MediaRange[],
  targetType: string,
  targetSubtype: string
): { q: number; explicit: boolean } {
  let bestSpecificity = 0;
  let bestQ = 0;

  for (const range of ranges) {
    let base: number;
    if (range.type === targetType && range.subtype === targetSubtype) {
      base = 3;
    } else if (range.type === targetType && range.subtype === '*') {
      base = 2;
    } else if (range.type === '*' && range.subtype === '*') {
      base = 1;
    } else {
      continue;
    }

    const specificity = base * 10 + (range.charsetMatched ? 1 : 0);

    if (specificity > bestSpecificity || (specificity === bestSpecificity && range.q > bestQ)) {
      bestSpecificity = specificity;
      bestQ = range.q;
    }
  }

  return {
    q: bestSpecificity > 0 ? bestQ : 0,
    explicit: bestSpecificity >= 30 && bestQ > 0,
  };
}

export function negotiateAccept(acceptHeader: string | null): NegotiatedFormat {
  if (!acceptHeader || !acceptHeader.trim()) {
    return 'html';
  }

  const { ranges, hasNonEmptyElement } = parseAcceptHeader(acceptHeader);
  if (!hasNonEmptyElement) {
    return 'html';
  }
  if (ranges.length === 0) {
    return 'not-acceptable';
  }

  const html = matchQuality(ranges, 'text', 'html');
  const markdown = matchQuality(ranges, 'text', 'markdown');

  if (html.q === 0 && markdown.q === 0) {
    return 'not-acceptable';
  }

  if (markdown.q > html.q) {
    return 'markdown';
  }

  if (markdown.q === html.q && markdown.explicit) {
    return 'markdown';
  }

  return 'html';
}
