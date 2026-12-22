import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('@dela-agent/platform/remote/operations', () => ({
  statRemoteFile: vi.fn(),
  readRemoteRange: vi.fn(),
}));

const saveText = vi.hoisted(() => vi.fn());
vi.mock('@dela-agent/platform/remote/helper', () => ({ helperSession: () => ({ saveText }) }));

import { readRemoteDocument, saveRemoteDocument } from '../documents';
import { readRemoteRange, statRemoteFile } from '@dela-agent/platform/remote/operations';
import {
  TEXT_FILE_MAX_BYTES,
  TEXT_HIGHLIGHT_MAX_LENGTH,
  TEXT_LARGE_FILE_LINES,
} from '@dela-agent/platform/protocol/files';

const target = { host: 'user@host', port: null, keyPath: null };
const stat = vi.mocked(statRemoteFile);
const read = vi.mocked(readRemoteRange);
const entry = (size: number, modifiedAt: number | null = 1000) => ({
  name: 'file',
  directory: false,
  size,
  modifiedAt,
});

describe('远端文件预览', () => {
  beforeEach(() => vi.clearAllMocks());

  it('完整读取返回可编辑正文与内容版本，未读完的文件仅能查看', async () => {
    stat.mockResolvedValue(entry(5));
    read.mockResolvedValue(Buffer.from('hello'));
    const doc = await readRemoteDocument('p-1', target, '/home/u/proj/a.txt');
    expect(read).toHaveBeenCalledWith(target, '/home/u/proj/a.txt', 0, TEXT_FILE_MAX_BYTES + 1);
    expect(doc).toMatchObject({
      title: 'a.txt',
      format: 'text',
      text: 'hello',
      revision: createHash('sha256').update('hello').digest('hex'),
      readOnly: false,
    });

    stat.mockResolvedValue(entry(100, 2000));
    read.mockResolvedValue(Buffer.from('head'));
    const big = await readRemoteDocument('p-1', target, '/home/u/proj/b.txt');
    expect(big).toMatchObject({ text: 'head', readOnly: true, truncated: true, large: true });
    expect(big.revision).toBe('2000-100');
  });

  it('超过高亮阈值的远端正文仍可完整读写', async () => {
    const bytes = Buffer.alloc(TEXT_HIGHLIGHT_MAX_LENGTH + 1, 97);
    stat.mockResolvedValue(entry(bytes.length));
    read.mockResolvedValue(bytes);
    const big = await readRemoteDocument('p-1', target, '/home/u/proj/b.txt');
    expect(big.text).toHaveLength(bytes.length);
    expect(big).toMatchObject({
      disableHighlighting: true,
      readOnly: false,
      revision: createHash('sha256').update(bytes).digest('hex'),
    });
    const edited = big.text + '结尾';
    saveText.mockResolvedValueOnce('next');
    const path = '/home/u/proj/b.txt';
    expect(await saveRemoteDocument(target, path, edited, big.revision!)).toBe('next');
    expect(saveText).toHaveBeenCalledWith(path, edited, big.revision);
  });

  it('超出整份读取上限的远端文件不下载', async () => {
    stat.mockResolvedValue(entry(TEXT_FILE_MAX_BYTES + 1));
    const huge = await readRemoteDocument('p-1', target, '/home/u/proj/huge.txt');
    expect(huge.format).toBe('binary');
    expect(read).not.toHaveBeenCalled();
  });

  it('行数超过大文件阈值时只关闭高亮，仍可编辑', async () => {
    stat.mockResolvedValue(entry(TEXT_LARGE_FILE_LINES + 1));
    read.mockResolvedValue(Buffer.from('\n'.repeat(TEXT_LARGE_FILE_LINES + 1)));
    const doc = await readRemoteDocument('p-1', target, '/home/u/proj/lines.txt');
    expect(doc).toMatchObject({ large: true, disableHighlighting: true, readOnly: false });
  });

  it('PDF/Office 只给按 Range 分块的地址，字节不拉回本地', async () => {
    stat.mockResolvedValue(entry(2048, 7));
    const pdf = await readRemoteDocument('p-1', target, '/home/u/proj/manual.pdf');
    expect(pdf.previewUrl).toBe(
      'dela-resource://remote/p-1?path=%2Fhome%2Fu%2Fproj%2Fmanual.pdf&v=7-2048',
    );
    expect(pdf.format).toBe('pdf');
    expect(pdf.mime).toBe('application/pdf');
    expect(pdf.bytes).toBeUndefined();

    const docx = await readRemoteDocument('p-1', target, '/home/u/proj/a.docx');
    expect(docx.format).toBe('docx');
    expect(docx.mime).toContain('wordprocessingml');
    const pptx = await readRemoteDocument('p-1', target, '/home/u/proj/slides.pptx');
    expect(pptx.format).toBe('pptx');
    expect(pptx.mime).toContain('presentationml');
    expect(read).not.toHaveBeenCalled();
  });

  it('图片在上限内直传字节，超过上限直接报错', async () => {
    stat.mockResolvedValue(entry(4, 3));
    read.mockResolvedValue(Buffer.from([1, 2, 3, 4]));
    const image = await readRemoteDocument('p-1', target, '/home/u/proj/logo.png');
    expect(image.format).toBe('image');
    expect([...(image.bytes ?? [])]).toEqual([1, 2, 3, 4]);
    expect(image.mime).toBe('image/png');

    stat.mockResolvedValue(entry(40 * 1024 * 1024));
    await expect(readRemoteDocument('p-1', target, '/home/u/proj/huge.png')).rejects.toThrow(
      '预览上限',
    );
  });
});
