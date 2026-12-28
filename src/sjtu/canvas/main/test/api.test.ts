import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const state = vi.hoisted(() => ({ root: '' }));

vi.mock('electron', () => ({ app: { getPath: () => state.root } }));
vi.mock('../credentials', () => ({
  loadCanvasToken: () => 'token',
  saveCanvasToken: vi.fn(),
}));

import { closeDatabase, getDatabase, openDatabase } from '../../../../app/main/database';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { canvasSchema } from '../../data/schema';
import { cachedCourseFiles, canvasFilePath, configureCanvas, syncCanvasCourse } from '../api';
import { saveCanvasToken } from '../credentials';

const course = {
  id: 1,
  name: '操作系统',
  term: '2026 秋',
  code: 'CS260',
  syncedAt: null,
  error: null,
};

const announcement = {
  id: 900,
  title: '期中考试安排',
  message: '<p>下周期中考试</p>',
  html_url: 'https://oc.sjtu.edu.cn/courses/1/discussion_topics/900',
  last_reply_at: null,
};

function respond(body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  });
}

function stubCanvas(topics: unknown[], announcements: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/discussion_topics'))
        return respond(
          url.searchParams.get('only_announcements') === 'true' ? announcements : topics,
        );
      return respond([]);
    }),
  );
}

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'dela-canvas-'));
  provideTestHostPorts({
    database: getDatabase,
    paths: { userData: () => state.root, storage: () => state.root },
  });
  openDatabase([{ id: 'canvas', schema: canvasSchema }])
    .prepare('INSERT INTO canvas_courses(id, data, items) VALUES (?, ?, ?)')
    .run(1, JSON.stringify(course), '[]');
});

afterEach(() => {
  vi.unstubAllGlobals();
  closeDatabase();
  rmSync(state.root, { recursive: true, force: true });
});

it('更换令牌时用新令牌读取课程，读取失败保留旧令牌', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(respond({ id: 1 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetch);
  await expect(configureCanvas(' candidate ')).rejects.toThrow('403');
  expect(fetch.mock.calls[1]?.[1]?.headers).toEqual({ Authorization: 'Bearer candidate' });
  expect(saveCanvasToken).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(respond({ id: 1 })).mockResolvedValueOnce(respond([]));
  await configureCanvas(' candidate ');
  expect(saveCanvasToken).toHaveBeenCalledWith('candidate');
});

describe('syncCanvasCourse discussions', () => {
  it('includes announcements that the discussion list omits', async () => {
    stubCanvas([], [announcement]);
    const synced = await syncCanvasCourse(1);
    expect(
      synced.items.filter((item) => item.courseId === 1 && item.kind === 'discussion'),
    ).toEqual([
      {
        id: 'canvas-discussion:1:900',
        parentId: '1:discussions',
        courseId: 1,
        name: '期中考试安排',
        kind: 'discussion',
        sourceId: 'canvas-discussion:1:900',
      },
    ]);
    const stored = getDatabase()
      .prepare('SELECT data FROM canvas_sources WHERE id=?')
      .get('canvas-discussion:1:900') as { data: string };
    expect(JSON.parse(stored.data)).toMatchObject({ title: '期中考试安排', courseId: 1 });
  });
});

it('课件换版后，@ 候选只列出已下载的当前版本，保留同名的其他课件', async () => {
  const file = { id: 3, display_name: '课件.pdf', updated_at: '2026-09-01' };
  const other = { ...file, id: 4 };
  const fetch = vi.fn(async (input: URL) => {
    const { pathname } = new URL(input);
    if (pathname.endsWith('/courses/1/files')) return respond([file, other]);
    if (pathname.startsWith('/api/v1/files/')) return respond({ url: '/download' });
    if (pathname === '/download') return new Response(file.updated_at);
    return respond([]);
  });
  vi.stubGlobal('fetch', fetch);
  await syncCanvasCourse(1);
  const original = await canvasFilePath('canvas-file:3');
  const unchanged = await canvasFilePath('canvas-file:4');
  const paths = () => cachedCourseFiles().map((entry) => entry.path);
  expect(paths()).toEqual(expect.arrayContaining([original, unchanged]));

  file.updated_at = '2026-10-01';
  await syncCanvasCourse(1);
  fetch.mockClear();
  expect(paths()).toEqual([unchanged]);
  expect(fetch).not.toHaveBeenCalled();

  const current = await canvasFilePath('canvas-file:3');
  expect(new Set(paths())).toEqual(new Set([current, unchanged]));
  expect(readFileSync(current, 'utf8')).toBe('2026-10-01');
  expect(readFileSync(original, 'utf8')).toBe('2026-09-01');
});

it('旧版下载完成时不覆盖下载期间同步到的新版', async () => {
  const file = { id: 3, display_name: '课件.pdf', updated_at: '2026-09-01' };
  vi.stubGlobal('fetch', async (input: URL) => {
    const { pathname } = new URL(input);
    if (pathname.endsWith('/courses/1/files')) return respond([file]);
    if (pathname === '/api/v1/files/3') return respond({ url: '/download' });
    if (pathname === '/download') {
      file.updated_at = '2026-10-01';
      await syncCanvasCourse(1);
      return new Response('旧版');
    }
    return respond([]);
  });
  await syncCanvasCourse(1);
  await canvasFilePath('canvas-file:3');
  expect(cachedCourseFiles()).toEqual([]);
});

it('opens a course file from the old cache directory offline and updates its location', async () => {
  const source = {
    id: 'canvas-file:3',
    courseId: 1,
    fileId: 3,
    kind: 'file',
    title: '课件.pdf',
    updatedAt: '2026-09-01',
  };
  const old = join(
    state.root,
    '课程资料',
    '2026 秋',
    '操作系统 [1]',
    '文件',
    '第三章',
    source.title,
  );
  mkdirSync(dirname(old), { recursive: true });
  writeFileSync(old, '%PDF-1.4 fixture');
  const db = getDatabase();
  const items = [
    { id: '1:files', parentId: null, courseId: 1, name: '文件', kind: 'folder' },
    { id: 'folder:11', parentId: '1:files', courseId: 1, name: '第三章', kind: 'folder' },
    {
      id: source.id,
      parentId: 'folder:11',
      courseId: 1,
      name: source.title,
      kind: 'file',
      sourceId: source.id,
    },
  ];
  db.prepare('UPDATE canvas_courses SET items=? WHERE id=?').run(JSON.stringify(items), 1);
  db.prepare('INSERT INTO canvas_sources (id, course_id, data) VALUES (?, ?, ?)').run(
    source.id,
    1,
    JSON.stringify(source),
  );
  const hash = createHash('sha256').update('3:2026-09-01').digest('hex');
  db.prepare('INSERT INTO workspace_settings VALUES (?, ?)').run('canvas-file:' + hash, old);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  const path = await canvasFilePath(source.id);
  expect(path).toBe(
    join(
      state.root,
      'courses',
      'term-2026-fall',
      '操作系统 [1]',
      'files',
      'folder-11',
      source.title,
    ),
  );
  expect(readFileSync(path, 'utf8')).toBe('%PDF-1.4 fixture');
  expect(existsSync(old)).toBe(false);
  expect(cachedCourseFiles().map((file) => file.path)).toEqual([path]);
  expect(fetch).not.toHaveBeenCalled();
});
