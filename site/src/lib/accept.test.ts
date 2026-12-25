import { describe, expect, test } from 'bun:test';

import { negotiateAccept, type NegotiatedFormat } from './accept';

const CASES: readonly [name: string, header: string | null, expected: NegotiatedFormat][] = [
  ['null header defaults to html', null, 'html'],
  ['empty string defaults to html', '', 'html'],
  ['whitespace-only defaults to html', '   ', 'html'],
  ['empty comma list defaults to html', ' , , ', 'html'],
  ['wildcard */* returns html', '*/*', 'html'],
  ['text/* returns html', 'text/*', 'html'],
  ['uppercase TEXT/HTML returns html', 'TEXT/HTML', 'html'],
  ['uppercase TEXT/MARKDOWN returns markdown', 'TEXT/MARKDOWN', 'markdown'],
  ['uppercase Q parameter works', 'text/html;Q=0.5, text/markdown;Q=0.9', 'markdown'],
  [
    'browser default Accept returns html',
    'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'html',
  ],
  ['explicit markdown tie with html prefers markdown', 'text/markdown, text/html', 'markdown'],
  ['explicit html then markdown tie prefers markdown', 'text/html, text/markdown', 'markdown'],
  ['html higher q than markdown returns html', 'text/html, text/markdown;q=0.9', 'html'],
  [
    'markdown higher q than html returns markdown',
    'text/markdown;q=0.9, text/html;q=0.8',
    'markdown',
  ],
  [
    'comma inside quoted param does not split media range',
    'text/markdown;variant="foo,bar";q=0, text/html;q=0.7',
    'html',
  ],
  [
    'semicolon and fake q inside quoted param are ignored',
    'text/markdown;variant="a;q=1";q=0, text/html;q=0.7',
    'html',
  ],
  [
    'escaped quotes inside quoted param do not terminate string early',
    'text/markdown;variant="a\\",text/html;q=1";q=0, text/html;q=0.5',
    'html',
  ],
  [
    'unterminated quoted string alone is rejected',
    'text/markdown;variant="unterminated',
    'not-acceptable',
  ],
  [
    'valid range before unterminated tail still negotiates',
    'text/html, text/markdown;variant="unterminated',
    'html',
  ],
  ['scientific notation q=1e0 rejected', 'text/markdown;q=1e0', 'not-acceptable'],
  [
    'scientific notation q=1e0 ignored when valid html present',
    'text/markdown;q=1e0, text/html;q=0.5',
    'html',
  ],
  ['q=NaN rejected', 'text/markdown;q=NaN', 'not-acceptable'],
  ['negative q=-0.5 rejected', 'text/markdown;q=-0.5', 'not-acceptable'],
  ['q=1.5 above 1 rejected', 'text/markdown;q=1.5', 'not-acceptable'],
  ['q=0.1234 with 4 decimals rejected', 'text/markdown;q=0.1234', 'not-acceptable'],
  ['q=1.0000 with 4 decimals rejected', 'text/markdown;q=1.0000', 'not-acceptable'],
  ['leading dot q=.5 rejected', 'text/markdown;q=.5', 'not-acceptable'],
  ['quoted q="0.9" rejected', 'text/markdown;q="0.9"', 'not-acceptable'],
  ['duplicate q parameter rejected', 'text/markdown;q=0.5;q=0.9', 'not-acceptable'],
  ['q=1.000 valid', 'text/markdown;q=1.000', 'markdown'],
  ['q=0.123 valid', 'text/markdown;q=0.123', 'markdown'],
  ['q=1. trailing dot valid per RFC 9110', 'text/markdown;q=1.', 'markdown'],
  ['q=0. trailing dot excludes representation', 'text/markdown;q=0.', 'not-acceptable'],
  [
    'non-utf-8 charset on markdown does not match our utf-8 markdown',
    'text/markdown;charset=iso-8859-1, text/html',
    'html',
  ],
  [
    'non-utf-8 charset alone returns not-acceptable',
    'text/markdown;charset=iso-8859-1',
    'not-acceptable',
  ],
  [
    'non-utf-8 charset on html returns not-acceptable',
    'text/html;charset=iso-8859-1',
    'not-acceptable',
  ],
  [
    'quoted uppercase charset="UTF-8" matches markdown',
    'text/markdown;charset="UTF-8"',
    'markdown',
  ],
  ['text/html;charset=utf-8 returns html', 'text/html;charset=utf-8', 'html'],
  [
    'charset=utf-8 specificity overrides bare type/subtype',
    'text/markdown;charset=utf-8;q=0, text/markdown;q=0.8, text/html;q=0.5',
    'html',
  ],
  ['explicit markdown q=0 overrides text/* wildcard', 'text/markdown;q=0, text/*;q=0.8', 'html'],
  ['explicit html q=0 overrides */* wildcard', 'text/html;q=0, */*;q=0.5', 'markdown'],
  [
    'explicit both q=0 overrides */* wildcard',
    'text/html;q=0, text/markdown;q=0, */*;q=1',
    'not-acceptable',
  ],
  ['invalid */html wildcard rejected', '*/html', 'not-acceptable'],
  ['unacceptable image/png returns not-acceptable', 'image/png', 'not-acceptable'],
  ['unacceptable application/json returns not-acceptable', 'application/json', 'not-acceptable'],
  [
    'unsupported markdown variant=Original;q=1 does not override plain markdown;q=0',
    'text/markdown;variant=Original;q=1, text/markdown;q=0, text/html;q=0.7',
    'html',
  ],
  [
    'unsupported markdown variant alone returns not-acceptable',
    'text/markdown;variant=Original',
    'not-acceptable',
  ],
  [
    'unsupported html media parameter alone returns not-acceptable',
    'text/html;level=2',
    'not-acceptable',
  ],
  [
    'RFC 9110 accept-ext parameters after q are permitted',
    'text/markdown;q=0.9;ext="a,b";flag, text/html;q=0.5',
    'markdown',
  ],
  [
    'post-weight incompatible charset=iso-8859-1 is still rejected',
    'text/markdown;q=1;charset=iso-8859-1, text/html;q=0.7',
    'html',
  ],
  [
    'post-weight compatible charset=utf-8 is accepted',
    'text/markdown;q=0.9;charset=utf-8, text/html;q=0.5',
    'markdown',
  ],
];

describe('negotiateAccept', () => {
  test.each(CASES)('%s', (_name, header, expected) => {
    expect(negotiateAccept(header)).toBe(expected);
  });
});
