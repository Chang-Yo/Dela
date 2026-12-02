import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../../modules/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../modules/workspace')>()),
  localExportDirectory: () => root,
  entry: (path: string) => ({ kind: 'file', id: path, path }),
}));
vi.mock('../../../../modules/workspace/main/read-resource', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../modules/workspace/main/read-resource')>()),
  readDocument: vi.fn(),
}));
vi.mock('../api', () => ({
  cachedFile: vi.fn(),
  canvasFilePath: vi.fn(),
  canvasPreviewPath: vi.fn(),
  getSource: vi.fn(),
  readCanvasPage: vi.fn(),
  readCanvasSource: vi.fn(),
}));

import { cachedFile, canvasFilePath, getSource, readCanvasSource } from '../api';
import { readCanvasResource, exportCanvasSource } from '../resources';

const root = mkdtempSync(join(tmpdir(), 'dela-canvas-resource-'));
beforeEach(() => vi.clearAllMocks());
afterAll(() => rmSync(root, { recursive: true, force: true }));

it('Agent 读取 Canvas 文件只给元数据，图片才下载并内联，都不走 GUI 预览', async () => {
  vi.mocked(getSource).mockReturnValue({
    id: 'canvas-file:7',
    kind: 'file',
    courseId: 1,
    title: '课件.pptx',
  });
  expect(await readCanvasResource('canvas-file:7')).toEqual({
    title: '课件.pptx',
    format: 'file',
  });
  expect(cachedFile).not.toHaveBeenCalled();

  const picture = join(root, 'picture.jpg');
  writeFileSync(picture, Buffer.from([1, 2, 3]));
  vi.mocked(getSource).mockReturnValue({
    id: 'canvas-file:8',
    kind: 'file',
    courseId: 1,
    title: 'picture.jpg',
    mime: 'image/jpeg',
  });
  vi.mocked(cachedFile).mockResolvedValue({ path: picture, mime: 'image/jpeg' });
  expect(await readCanvasResource('canvas-file:8')).toMatchObject({
    format: 'image',
    bytes: Buffer.from([1, 2, 3]),
    mime: 'image/jpeg',
  });
  expect(readCanvasSource).not.toHaveBeenCalled();
});

it('copies independent course files and preserves an edited same-name file', async () => {
  const course = join(root, 'course.pdf');
  writeFileSync(course, '原始课件');
  vi.mocked(getSource).mockReturnValue({
    id: 'canvas-file:7',
    courseId: 1,
    kind: 'file',
    title: '课件.pdf',
  });
  vi.mocked(canvasFilePath).mockResolvedValue(course);
  const file = await exportCanvasSource('canvas-file:7', null);
  writeFileSync(file.id, '修改');
  const copy = await exportCanvasSource('canvas-file:7', null);
  expect(copy.id).not.toBe(file.id);
  expect(readFileSync(file.id, 'utf8')).toBe('修改');
  expect(readFileSync(copy.id, 'utf8')).toBe('原始课件');
  expect(readFileSync(course, 'utf8')).toBe('原始课件');
});
