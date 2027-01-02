import { describe, expect, test } from 'bun:test';

import { isHttpUrl } from './meta';

describe('isHttpUrl', () => {
  test('accepts http and https URLs', () => {
    expect(isHttpUrl('https://garrote.hu553in.dev')).toBe(true);
    expect(isHttpUrl('http://localhost:4321')).toBe(true);
  });

  test('rejects non-HTTP schemes and relative paths', () => {
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('ftp://example.com')).toBe(false);
    expect(isHttpUrl('/install.sh')).toBe(false);
    expect(isHttpUrl('')).toBe(false);
  });
});
