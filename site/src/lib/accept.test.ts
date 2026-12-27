import { describe, expect, test } from 'bun:test';

import { negotiateAccept } from './accept';

type NegotiatedFormat = ReturnType<typeof negotiateAccept>;

const CASES: readonly [name: string, header: string | null, expected: NegotiatedFormat][] = [
  ['null header defaults to html', null, 'html'],
  ['empty comma list defaults to html', ' , , ', 'html'],
  ['wildcard */* returns html', '*/*', 'html'],
  ['text/* returns html', 'text/*', 'html'],
  ['uppercase TEXT/MARKDOWN returns markdown', 'TEXT/MARKDOWN', 'markdown'],
  ['uppercase Q parameter works', 'text/html;Q=0.9, text/markdown;Q=0.5', 'html'],
  [
    'browser default Accept returns html',
    'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'html',
  ],
  ['explicit markdown tie with html prefers markdown', 'text/markdown, text/html', 'markdown'],
  ['explicit html then markdown tie prefers markdown', 'text/html, text/markdown', 'markdown'],
  ['html higher q than markdown returns html', 'text/html, text/markdown;q=0.9', 'html'],
  [
    'same-specificity duplicate ranges pick highest q regardless of order',
    'text/markdown;q=0.2, text/markdown;q=0.9, text/markdown;q=0.1, text/html;q=0.5',
    'markdown',
  ],
  [
    'comma and escaped quote inside quoted param do not split range',
    'text/html;charset="a,text/markdown;q=1,\\"c", text/html;q=0.5',
    'html',
  ],
  [
    'escaped backslash before closing quote closes quoted param properly',
    'text/html;charset="foo\\\\", text/markdown',
    'markdown',
  ],
  [
    'escaped character inside quoted charset unescapes cleanly',
    'text/markdown;charset="utf\\-8";q=0.9, text/html;q=0.5',
    'markdown',
  ],
  [
    'inner unescaped quote inside quoted param is rejected (strip-resistant)',
    'text/markdown;charset="utf-""8", text/html;q=0.5',
    'html',
  ],
  [
    'inner unescaped quote inside quoted param is rejected (truncate-resistant)',
    'text/markdown;charset="utf-8""x", text/html;q=0.5',
    'html',
  ],
  [
    'space before parameter equals sign is rejected',
    'text/markdown;q =0.9, text/html;q=0.5',
    'html',
  ],
  [
    'space after parameter equals sign is rejected',
    'text/markdown;q= 0.9, text/html;q=0.5',
    'html',
  ],
  [
    'unterminated quoted param ending with escaped quote is rejected',
    'text/markdown;q=0.9;charset="utf-8\\"',
    'not-acceptable',
  ],
  [
    'valid range before unterminated tail still negotiates',
    'text/html, text/markdown;q=1;charset="unterminated',
    'html',
  ],
  [
    'scientific notation q=1e0 ignored when valid html present',
    'text/markdown;q=1e0, text/html;q=0.5',
    'html',
  ],
  ['q=1.5 above 1 rejected', 'text/markdown;q=1.5', 'not-acceptable'],
  ['q=1.0000 with 4 decimals rejected', 'text/markdown;q=1.0000', 'not-acceptable'],
  ['q=0.1234 with 4 decimals rejected', 'text/markdown;q=0.1234', 'not-acceptable'],
  ['leading dot q=.5 rejected', 'text/markdown;q=.5', 'not-acceptable'],
  ['quoted q="0.9" rejected', 'text/markdown;q="0.9"', 'not-acceptable'],
  [
    'unsupported parameter after q excludes the range',
    'text/markdown;q=1;variant=Original, text/html;q=0.7',
    'html',
  ],
  ['duplicate q parameter rejected', 'text/markdown;q=0.5;q=0.9', 'not-acceptable'],
  ['q=1.000 valid', 'text/markdown;q=1.000', 'markdown'],
  ['q=0.123 valid', 'text/markdown;q=0.123', 'markdown'],
  ['q=1. trailing dot valid per RFC 9110', 'text/markdown;q=1.', 'markdown'],
  ['q=0. trailing dot excludes html over wildcard', 'text/html;q=0., */*;q=0.5', 'markdown'],
  [
    'non-utf-8 charset on markdown does not match our utf-8 markdown',
    'text/markdown;charset=iso-8859-1, text/html',
    'html',
  ],
  [
    'quoted uppercase charset="UTF-8" matches markdown',
    'text/markdown;charset="UTF-8"',
    'markdown',
  ],
  [
    'charset=utf-8 specificity overrides bare type/subtype',
    'text/markdown;charset=utf-8;q=0, text/markdown;q=0.8, text/html;q=0.5',
    'html',
  ],
  [
    'charset has the same specificity after q',
    'text/markdown;q=0;charset=utf-8, text/markdown;q=0.8, text/html;q=0.5',
    'html',
  ],
  ['explicit html q=0 overrides text/* wildcard', 'text/html;q=0, text/*;q=0.8', 'markdown'],
  [
    'explicit markdown q=0 overrides */* wildcard even after earlier explicit html',
    'text/html;q=0.7, */*;q=1, text/markdown;q=0',
    'html',
  ],
  [
    'explicit markdown tying */* wildcard prefers markdown',
    'text/markdown;q=0.5, */*;q=0.5',
    'markdown',
  ],
  [
    'explicit html lower than */* wildcard returns markdown',
    'text/html;q=0.5, */*;q=0.9',
    'markdown',
  ],
  [
    'explicit markdown lower than text/* wildcard returns html',
    'text/markdown;q=0.5, text/*;q=0.9',
    'html',
  ],
  ['text/* q=0 overrides */* wildcard', 'text/*;q=0, */*;q=1', 'not-acceptable'],
  [
    'explicit both q=0 overrides */* wildcard',
    'text/html;q=0, text/markdown;q=0, */*;q=1',
    'not-acceptable',
  ],
  ['invalid */html wildcard rejected', '*/html', 'not-acceptable'],
  ['unacceptable image/png returns not-acceptable', 'image/png', 'not-acceptable'],
  [
    'unsupported markdown variant=Original;q=1 does not override plain markdown;q=0',
    'text/markdown;variant=Original;q=1, text/markdown;q=0, text/html;q=0.7',
    'html',
  ],
  ['valueless parameter is rejected', 'text/markdown;flag;q=0.9, text/html;q=0.5', 'html'],
];

describe('negotiateAccept', () => {
  test.each(CASES)('%s', (_name, header, expected) => {
    expect(negotiateAccept(header)).toBe(expected);
  });
});
