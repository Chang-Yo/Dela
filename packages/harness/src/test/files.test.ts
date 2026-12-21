import { describe, expect, it } from 'vitest';
import {
  SNIFF_BYTES,
  TEXT_HIGHLIGHT_MAX_LENGTH,
  TEXT_LARGE_FILE_LINES,
  fileFormatOf,
  isTextContent,
  textDisplayOptions,
} from '@dela-agent/platform/protocol/files';

const utf8 = (text: string) => new TextEncoder().encode(text);

describe('textDisplayOptions', () => {
  it('语法高亮按文本长度判断，多字节字符只影响文件体积', () => {
    const text = '汉a'.repeat(TEXT_HIGHLIGHT_MAX_LENGTH / 2);
    const bytes = Buffer.byteLength(text, 'utf8');
    const options = textDisplayOptions(text, bytes);
    expect(options.large).toBe(true);
    expect(options.disableHighlighting).toBeUndefined();
    expect(textDisplayOptions(text + 'a', bytes + 1).disableHighlighting).toBe(true);
  });

  it('CRLF 算一次换行，超过行数上限才停用高亮', () => {
    const text = '\r\n'.repeat(TEXT_LARGE_FILE_LINES - 1);
    expect(textDisplayOptions(text, text.length).disableHighlighting).toBeUndefined();
    expect(textDisplayOptions(text + '\r', text.length + 1).disableHighlighting).toBe(true);
  });
});

describe('fileFormatOf', () => {
  it('专用查看器只看扩展名；其余按内容判定，不依赖扩展名白名单', () => {
    expect(fileFormatOf('a/README.MD', Uint8Array.of(0))).toBe('markdown');
    expect(fileFormatOf('课件.pdf', utf8('x'))).toBe('pdf');
    expect(fileFormatOf('logo.svg', utf8('<svg/>'))).toBe('image');
    for (const name of ['.env', '.gitignore', 'Makefile', 'run.log', 'main.zig', 'x.unknown'])
      expect(fileFormatOf(name, utf8('content\n'))).toBe('text');
    expect(fileFormatOf('core', Uint8Array.of(0x7f, 0x45, 0x4c, 0x46, 0, 0))).toBe('binary');
    expect(fileFormatOf('empty', new Uint8Array())).toBe('text');
  });
});

describe('isTextContent', () => {
  it('非 UTF-8 文本（GBK）按二进制处理，防止按 UTF-8 写回损坏', () => {
    expect(isTextContent(Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4))).toBe(false);
    expect(isTextContent(utf8('中文'))).toBe(true);
  });

  it('NUL 只在嗅探窗口内检查', () => {
    const late = new Uint8Array(SNIFF_BYTES + 1).fill(0x61);
    late[SNIFF_BYTES] = 0;
    expect(isTextContent(late)).toBe(true);
  });

  it('截断的头部末尾切开多字节字符时仍判为文本；完整内容里的残缺字符不行', () => {
    const cut = utf8('ab中').subarray(0, 4);
    expect(isTextContent(cut, true)).toBe(true);
    expect(isTextContent(cut, false)).toBe(false);
  });
});
