import { createHash } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished } from 'vitest';
import { recoverCanvas } from './canvas.ts';

function fixture(version: 14 | 18) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'Dela 课件-'));
  const root = join(temp.path, '备份');
  const output = join(temp.path, '恢复');
  const directory = join(output, 'Canvas');
  mkdirSync(join(root, '应用数据'), { recursive: true });
  mkdirSync(output);
  const path = join(root, '应用数据', 'dela.db');
  const db = new DatabaseSync(path);
  onTestFinished(() => {
    if (db.isOpen) db.close();
    temp.remove();
  });
  const legacy = version === 14;
  db.exec(`PRAGMA user_version=${version};
    CREATE TABLE workspace_entries(id TEXT, name TEXT, kind TEXT, parent_id TEXT ${legacy ? ',source_id TEXT' : ''});
    INSERT INTO workspace_entries(id,name,kind) VALUES ('p','原项目','project');
    CREATE TABLE workspace_settings(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE canvas_sources(id TEXT PRIMARY KEY,data TEXT);`);
  if (!legacy)
    db.exec('CREATE TABLE workspace_legacy_references(name TEXT,parent_id TEXT,source_id TEXT)');
  const add = db.prepare(
    legacy
      ? "INSERT INTO workspace_entries(name,kind,parent_id,source_id) VALUES('实验材料','source','p',?)"
      : "INSERT INTO workspace_legacy_references VALUES('实验材料','p',?)",
  );
  const reference = (id: string) => add.run(id);
  function file(fileId: number, index?: string, size = 5) {
    const id = (legacy ? 'file:' : 'canvas-file:') + fileId;
    const updatedAt = legacy ? null : '2026-10-12';
    db.prepare('INSERT INTO canvas_sources VALUES (?,?)').run(
      id,
      JSON.stringify({
        id,
        kind: 'file',
        fileId,
        updatedAt,
        size,
        title: '../../outside.exe',
        html: 'private-text',
      }),
    );
    if (index) {
      const hash = createHash('sha256')
        .update(fileId + ':' + (updatedAt ?? ''))
        .digest('hex');
      db.prepare('INSERT INTO workspace_settings VALUES (?,?)').run('canvas-file:' + hash, index);
    }
    return id;
  }
  function run() {
    db.close();
    const before = readFileSync(path);
    const snapshot = new DatabaseSync(path, { readOnly: true });
    try {
      return recoverCanvas(snapshot, root, output);
    } finally {
      snapshot.close();
      expect(readFileSync(path)).toEqual(before);
    }
  }
  const records = () => JSON.parse(readFileSync(join(directory, '清单.json'), 'utf8'));
  return { root, output, directory, reference, file, run, records };
}

it.each([14, 18] as const)('v%i 只复制项目引用的缓存，重复引用共用一个安全文件', (version) => {
  const data = fixture(version);
  const relative =
    version === 14
      ? ['课程资料', '2026 秋', '操作系统 [1]', '文件']
      : ['courses', 'term-2026-fall', '操作系统 [1]', 'files'];
  const dir = join(data.root, '工作目录', ...relative);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '讲义.pdf'), '%PDF-');
  writeFileSync(join(dir, '其他.pdf'), 'other');
  const index =
    version === 14
      ? 'D:\\Dela\\' + relative.join('\\') + '\\讲义.pdf'
      : '/Users/demo/Dela/' + relative.join('/') + '/讲义.pdf';
  const id = data.file(7, index);
  data.reference(id);
  data.reference(id);
  data.file(8, index.replace('讲义', '其他'));
  data.reference('shuiyuan-topic:2');
  expect(data.run()).toEqual({ saved: 2, missing: 0 });
  expect(readdirSync(data.output)).toEqual(['Canvas']);
  expect(readdirSync(data.directory).sort()).toEqual(['file-0001.pdf', '清单.json']);
  expect(readFileSync(join(data.directory, 'file-0001.pdf'), 'utf8')).toBe('%PDF-');
  expect(data.records()).toEqual(
    Array(2).fill({
      sourceId: id,
      project: '原项目',
      title: '实验材料',
      file: 'file-0001.pdf',
    }),
  );
  expect(readFileSync(join(dir, '讲义.pdf'), 'utf8')).toBe('%PDF-');
});

it('缺失、未下载、大小不符、链接、越界和非文件引用逐条说明，不读取原机绝对路径', () => {
  const data = fixture(18);
  const dir = join(data.root, '工作目录', 'courses');
  const original = join(data.root, '模拟原机', 'courses');
  mkdirSync(dir, { recursive: true });
  mkdirSync(original, { recursive: true });
  const outside = join(original, 'only-original.pdf');
  writeFileSync(outside, 'other');
  symlinkSync(original, join(dir, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  linkSync(outside, join(dir, 'linked.pdf'));
  writeFileSync(join(dir, 'short.pdf'), 'bad');
  data.reference(data.file(1, outside));
  data.reference(data.file(2));
  data.reference(data.file(3, '/home/user/courses/short.pdf'));
  data.reference(data.file(4, '/home/user/courses/alias/only-original.pdf'));
  data.reference(data.file(5, '/home/user/courses/linked.pdf'));
  data.reference(data.file(6, '/home/user/courses/../courses/short.pdf', 3));
  data.reference('canvas-assignment:11');
  data.reference('canvas-file:404');
  expect(data.run()).toEqual({ saved: 0, missing: 8 });
  expect(readdirSync(data.directory)).toEqual(['清单.json']);
  const rows = data.records();
  expect(rows).toHaveLength(8);
  for (const row of rows) expect(row.reason).toEqual(expect.any(String));
  expect(rows[1].reason).toMatch(/未下载/);
  expect(rows[6].reason).toMatch(/仅支持/);
  expect(JSON.stringify(rows)).not.toMatch(/private-text|only-original|outside.exe|home\/user/);
});

it('没有旧表或旧记录时不生成空目录，缺少课件表时仍能列出未恢复引用', () => {
  const data = fixture(18);
  const db = new DatabaseSync(':memory:');
  try {
    expect(recoverCanvas(db, data.root, data.output)).toEqual({ saved: 0, missing: 0 });
    expect(readdirSync(data.output)).toEqual([]);
    db.exec(
      "CREATE TABLE workspace_legacy_references(source_id TEXT); INSERT INTO workspace_legacy_references VALUES ('canvas-file:123')",
    );
    expect(recoverCanvas(db, data.root, data.output)).toEqual({ saved: 0, missing: 1 });
    expect(data.records()[0].reason).toMatch(/记录/);
  } finally {
    db.close();
  }
});
