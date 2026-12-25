export type NegotiatedFormat = 'html' | 'markdown' | 'not-acceptable'

interface MediaRange {
  type: string
  subtype: string
  q: number
}

function parseAcceptHeader(header: string): MediaRange[] {
  const ranges: MediaRange[] = []

  for (const rawPart of header.split(',')) {
    const part = rawPart.trim()
    if (!part) continue

    const segments = part.split(';').map((s) => s.trim())
    const mediaType = segments[0]?.toLowerCase() ?? ''
    const slash = mediaType.indexOf('/')
    if (slash <= 0 || slash === mediaType.length - 1) continue

    const type = mediaType.slice(0, slash).trim()
    const subtype = mediaType.slice(slash + 1).trim()
    if (!type || !subtype) continue

    let q = 1
    let validQ = true
    for (let i = 1; i < segments.length; i++) {
      const param = segments[i] ?? ''
      const eq = param.indexOf('=')
      if (eq === -1) continue
      const key = param.slice(0, eq).trim().toLowerCase()
      if (key === 'q') {
        const rawValue = param.slice(eq + 1).trim()
        const parsed = Number(rawValue)
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
          validQ = false
        } else {
          q = parsed
        }
        break
      }
    }

    if (!validQ) continue
    ranges.push({ type, subtype, q })
  }

  return ranges
}

function matchQuality(
  ranges: readonly MediaRange[],
  targetType: string,
  targetSubtype: string,
): { q: number; explicit: boolean } {
  let bestSpecificity = 0
  let bestQ = 0

  for (const range of ranges) {
    let specificity = 0
    if (range.type === targetType && range.subtype === targetSubtype) {
      specificity = 3
    } else if (range.type === targetType && range.subtype === '*') {
      specificity = 2
    } else if (range.type === '*' && range.subtype === '*') {
      specificity = 1
    } else {
      continue
    }

    if (
      specificity > bestSpecificity ||
      (specificity === bestSpecificity && range.q > bestQ)
    ) {
      bestSpecificity = specificity
      bestQ = range.q
    }
  }

  return {
    q: bestSpecificity > 0 ? bestQ : 0,
    explicit: bestSpecificity === 3 && bestQ > 0,
  }
}

export function negotiateAccept(acceptHeader: string | null): NegotiatedFormat {
  if (!acceptHeader || !acceptHeader.trim()) {
    return 'html'
  }

  const ranges = parseAcceptHeader(acceptHeader)
  if (ranges.length === 0) {
    return 'not-acceptable'
  }

  const html = matchQuality(ranges, 'text', 'html')
  const markdown = matchQuality(ranges, 'text', 'markdown')

  if (html.q === 0 && markdown.q === 0) {
    return 'not-acceptable'
  }

  if (markdown.q > html.q) {
    return 'markdown'
  }

  if (markdown.q === html.q && markdown.explicit) {
    return 'markdown'
  }

  return 'html'
}
