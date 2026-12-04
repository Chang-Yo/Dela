import { describe, expect, it } from 'vitest';
import { findShsmuLink, SHSMU_LINKS } from '../links';

describe('shsmu links', () => {
  it('only lists https/http entries on shsmu hosts or the discovery system', () => {
    for (const link of SHSMU_LINKS) {
      const url = new URL(link.url);
      expect(['http:', 'https:']).toContain(url.protocol);
      expect(url.hostname.endsWith('shsmu.edu.cn') || url.hostname === 'findshsmu.libsp.cn').toBe(
        true,
      );
    }
  });

  it('keeps ids unique so the renderer can address each entry', () => {
    const ids = SHSMU_LINKS.map((link) => link.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('resolves the library entry and rejects unknown ids', () => {
    expect(findShsmuLink('library')?.url).toBe('https://www.shsmu.edu.cn/lib/');
    expect(findShsmuLink('unknown')).toBeUndefined();
  });
});
