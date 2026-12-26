import { describe, expect, it } from 'vitest';
import { chatFileKind, readLegacyChatImages } from '../protocol/chat-input';

const id = '01234567-89ab-cdef-0123-456789abcdef';

it('旧版图文草稿保留正文、图片顺序和普通 Markdown 链接', () => {
  const external = '![外链](https://example.com/a.png)';
  expect(
    readLegacyChatImages('甲![A](dela-img:' + id + ')乙![B](dela-img:' + id + ')' + external),
  ).toEqual({
    text: '甲乙' + external,
    images: [
      { id, name: 'A' },
      { id, name: 'B' },
    ],
  });
});

describe('chatFileKind', () => {
  it('识别图片、文本和文档，拒绝其他二进制附件', () => {
    const text = new TextEncoder().encode('hello');
    const binary = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0]);
    expect(chatFileKind('照片.JPG', binary)).toBe('image');
    expect(chatFileKind('笔记.md', text)).toBe('text');
    expect(chatFileKind('脚本.ts', text)).toBe('text');
    expect(chatFileKind('README', text)).toBe('text');
    expect(chatFileKind('.env', text)).toBe('text');
    expect(chatFileKind('图标.svg', text)).toBe('text');
    expect(chatFileKind('课件.pdf', text)).toBe('document');
    expect(chatFileKind('汇报.pptx.pptx', binary)).toBe('document');
    expect(chatFileKind('预算.XLS', binary)).toBe('document');
    expect(() => chatFileKind('压缩包.zip', binary)).toThrow();
  });
});
