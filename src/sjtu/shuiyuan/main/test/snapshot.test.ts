import Database from 'better-sqlite3';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { imageMimeOf } from '../../../../core/protocol/files';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { remotesModule } from '../../../../modules/remotes';
import { getWorkspaceState, workspaceModule } from '../../../../modules/workspace';
import { shuiyuanSchema } from '../../data/schema';
import { getShuiyuanTopic, loadShuiyuanPosts } from '../api';
import { exportShuiyuanTopic } from '../desktop-export';
import { exportLegacySnapshot, migrateShuiyuanSnapshots } from '../../data/legacy-export';
import { safeStorage } from 'electron';
let userData = '';
vi.mock('electron', () => ({
  app: { getPath: () => userData },
  nativeImage: {},
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    decryptString: vi.fn((v: Buffer) => {
      if (!v.toString().startsWith('sealed:')) throw new Error('密钥不可读');
      return v.toString().slice(7);
    }),
  },
}));
vi.mock('../credentials', () => ({
  loadShuiyuanCredential: () => ({ key: 'user-key', clientId: 'client' }),
}));
vi.mock('../../../../core/ports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../core/ports')>()),
  emit: vi.fn(),
}));
vi.mock('../../../../modules/notifications', () => ({ systemNotifyToast: vi.fn() }));
vi.mock('../api', () => ({
  shuiyuanTopicUrl: (id: number) => 'https://shuiyuan.sjtu.edu.cn/t/topic/' + id,
  SHUIYUAN_ORIGIN: 'https://shuiyuan.sjtu.edu.cn',
  getShuiyuanTopic: vi.fn(),
  loadShuiyuanPosts: vi.fn(),
}));
vi.mock('../budget', () => ({
  waitForShuiyuanBackgroundSlot: async () => {},
  noteShuiyuanResponse: () => {},
}));

const site = 'https://shuiyuan.sjtu.edu.cn';
const original = `${site}/secure-uploads/original/4X/a/b/c/abc.jpeg`;
const lightbox =
  `<div class="lightbox-wrapper"><a class="lightbox" href="${original}" data-download-href="/x">` +
  `<img src="${site}/secure-uploads/optimized/abc_2_690x432.jpeg" srcset="/a 1.5x"></a></div>`;

let db: Database.Database;
let fetch: ReturnType<typeof vi.fn>;

function post(id: number, cooked = `<p>楼 ${id}</p>`) {
  return {
    id,
    postNumber: id,
    username: `u${id}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    replyToPostNumber: null,
    cooked,
  };
}

function mockTopic(posts: ReturnType<typeof post>[], loaded = 20) {
  vi.mocked(getShuiyuanTopic).mockResolvedValue({
    title: '长帖',
    stream: posts.map((item) => item.id),
    posts: posts.slice(0, loaded),
  } as never);
  vi.mocked(loadShuiyuanPosts).mockImplementation(
    async (_topicId, ids) => posts.filter((item) => (ids as number[]).includes(item.id)) as never,
  );
}

function image(type = 'image/jpeg') {
  return new Response('bytes', { headers: { 'content-type': type } });
}

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'dela-snapshot-'));
  db = new Database(':memory:');
  for (const table of [
    ...shuiyuanSchema.tables,
    ...remotesModule.schema!.tables,
    ...workspaceModule.schema!.tables,
  ])
    db.exec(table);
  db.exec(
    'CREATE TABLE IF NOT EXISTS workspace_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)',
  );
  db.exec(`
    INSERT INTO shuiyuan_topics (topic_id, title, url, added_at)
      VALUES (42, '长帖', 'https://shuiyuan.sjtu.edu.cn/t/42', 'now');
    INSERT INTO workspace_legacy_references (id, name, source_id, updated_at)
      VALUES ('10000000-0000-4000-8000-000000000001', '长帖', 'shuiyuan-topic:42', 'now');
  `);
  provideTestHostPorts({ database: () => db, paths: { storage: () => userData } });
  fetch = vi.fn(async () => image());
  vi.stubGlobal('fetch', fetch);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  db.close();
  rmSync(userData, { recursive: true, force: true });
});

function legacyFixture() {
  const root = join(userData, 'shuiyuan-snapshots');
  const dir = join(root, '42'),
    hash = '0123456789abcdef0123456789abcdef.jpg';
  mkdirSync(join(dir, 'images'), { recursive: true });
  const key = randomBytes(32);
  writeFileSync(join(root, 'key.bin'), 'sealed:' + key.toString('base64'));
  const seal = (text: string) => {
    const header = Buffer.from('DELA-SNAPSHOT-1'),
      nonce = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(header);
    const body = Buffer.concat([cipher.update(text), cipher.final()]);
    return Buffer.concat([header, nonce, cipher.getAuthTag(), body]);
  };
  writeFileSync(
    join(dir, 'index.json'),
    seal(JSON.stringify({ title: '长帖', savedAt: '2026-11-01', postCount: 1, pageSize: 10 })),
  );
  writeFileSync(
    join(dir, 'page-0.json'),
    seal(
      JSON.stringify([post(1, '<img src="dela-resource://shuiyuan-snapshot/42/' + hash + '">')]),
    ),
  );
  writeFileSync(join(dir, 'images', hash), seal('bytes'));
  return { root, dir, seal };
}

it('exports paginated online posts and attachments without using snapshot encryption', async () => {
  mockTopic(
    [post(1, lightbox), post(2, '<a class="attachment" href="/secure-uploads/guide.pdf">讲义</a>')],
    1,
  );
  fetch
    .mockResolvedValueOnce(image('image/avif'))
    .mockResolvedValueOnce(
      new Response('%PDF-1.5', { headers: { 'content-type': 'application/pdf' } }),
    );
  const file = await exportShuiyuanTopic(42, null);
  const body = readFileSync(file.path!, 'utf8');
  expect(body).toContain('## 第 2 楼');
  for (const match of body.matchAll(/\((shuiyuan-42-[^)]*)\)/g))
    expect(existsSync(join(userData, 'workspace', match[1]!))).toBe(true);
  expect(body).toContain('.pdf)');
  const imagePath = body.match(/!\[[^\]]*\]\(([^)]+)\)/)?.[1];
  expect(imageMimeOf(imagePath ?? '')).toBe('image/avif');
  expect(existsSync(join(userData, 'shuiyuan-snapshots'))).toBe(false);
  expect(safeStorage.isEncryptionAvailable).not.toHaveBeenCalled();
  expect(safeStorage.decryptString).not.toHaveBeenCalled();
});

it('exports an encrypted snapshot offline and preserves an edited project copy on repeat', async () => {
  mockTopic([post(1, lightbox)]);
  legacyFixture();
  vi.clearAllMocks();
  const file = await exportLegacySnapshot(42, null);
  const body = readFileSync(file.path!, 'utf8');
  const link = body.match(/\((shuiyuan-42-[^)]*\.jpg)\)/);
  expect(readFileSync(join(userData, 'workspace', link![1]!), 'utf8')).toBe('bytes');
  writeFileSync(file.path!, '我的修改');
  expect((await exportLegacySnapshot(42, null)).id).not.toBe(file.id);
  expect(readFileSync(file.path!, 'utf8')).toBe('我的修改');
  expect(fetch).not.toHaveBeenCalled();
  expect(getShuiyuanTopic).not.toHaveBeenCalled();
  expect(existsSync(join(userData, 'shuiyuan-snapshots', '42', 'index.json'))).toBe(true);
});

it('does not publish incomplete exports if downloading a later asset fails', async () => {
  mockTopic([post(1, lightbox), post(2, '<img src="/secure-uploads/another.jpg">')]);
  fetch.mockResolvedValueOnce(image()).mockRejectedValueOnce(new Error('网络断开'));
  await expect(exportShuiyuanTopic(42, null)).rejects.toThrow('网络断开');
  expect(readdirSync(join(userData, 'workspace'))).toEqual([]);
});

it('migrates both the saved version and an unindexed NDJSON draft once as ordinary project files', async () => {
  const { root, seal } = legacyFixture();
  const partial = join(root, '42.partial');
  mkdirSync(join(partial, 'images'), { recursive: true });
  const hash = createHash('sha256').update(original).digest('hex').slice(0, 32);
  writeFileSync(join(partial, 'images', hash + '.jpg'), seal('draft image'));
  writeFileSync(
    join(partial, 'posts.ndjson'),
    seal(JSON.stringify(post(3, '未完成的楼层' + lightbox))).toString('base64') + '\n',
  );
  expect(await migrateShuiyuanSnapshots()).toEqual([]);
  const paths = getWorkspaceState()
    .entries.filter((item) => item.path?.endsWith('.md'))
    .map((item) => item.path!);
  expect(paths).toHaveLength(2);
  const draft = paths.find((path) => readFileSync(path, 'utf8').includes('未完成的楼层'))!;
  const asset = readFileSync(draft, 'utf8').match(/\((shuiyuan-42-[^)]*\.jpg)\)/);
  expect(readFileSync(join(dirname(draft), asset![1]!), 'utf8')).toBe('draft image');
  writeFileSync(paths[0]!, '用户编辑');
  expect(await migrateShuiyuanSnapshots()).toEqual([]);
  expect(readFileSync(paths[0]!, 'utf8')).toBe('用户编辑');
  expect(fetch).not.toHaveBeenCalled();
});

it('writes independent copies for two projects that shared a source', async () => {
  legacyFixture();
  const first = join(userData, 'first'),
    second = join(userData, 'second');
  for (const path of [first, second]) mkdirSync(path);
  db.prepare('UPDATE workspace_legacy_references SET local_path=?').run(first);
  db.prepare(
    'INSERT INTO workspace_legacy_references(id,name,source_id,local_path,updated_at) VALUES(?,?,?,?,?)',
  ).run('10000000-0000-4000-8000-000000000002', '长帖', 'shuiyuan-topic:42', second, 'now');
  expect(await migrateShuiyuanSnapshots()).toEqual([]);
  const file = join('长帖（升级副本）', '长帖.md');
  writeFileSync(join(first, file), '编辑第一份', { flag: 'r+' });
  expect(readFileSync(join(second, file), 'utf8')).toContain('第 1 楼');
});

it('retains the reference and sealed file until a previously unreadable key can be used', async () => {
  const { root, dir } = legacyFixture(),
    key = join(root, 'key.bin'),
    original = readFileSync(key);
  writeFileSync(key, 'unreadable');
  expect(await migrateShuiyuanSnapshots()).toHaveLength(1);
  expect(db.prepare('SELECT count(*) n FROM workspace_legacy_references').get()).toEqual({ n: 1 });
  expect(existsSync(join(dir, 'page-0.json'))).toBe(true);
  expect(readFileSync(key, 'utf8')).toBe('unreadable');
  writeFileSync(key, original);
  expect(await migrateShuiyuanSnapshots()).toEqual([]);
});

it('retries a pending export alongside an existing copy without overwriting user edits', async () => {
  legacyFixture();
  const parent = join(userData, 'workspace');
  const previous = join(parent, '长帖（升级副本）', '长帖.md');
  mkdirSync(dirname(previous), { recursive: true });
  writeFileSync(previous, '我的修改');

  expect(await migrateShuiyuanSnapshots()).toEqual([]);
  expect(readFileSync(previous, 'utf8')).toBe('我的修改');
  expect(readFileSync(join(parent, '长帖（升级副本） (2)', '长帖.md'), 'utf8')).toContain(
    '第 1 楼',
  );
  expect(db.prepare('SELECT count(*) n FROM workspace_legacy_references').get()).toEqual({ n: 0 });
});
