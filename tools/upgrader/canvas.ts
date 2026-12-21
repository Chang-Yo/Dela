import { createHash } from 'node:crypto';
import {
  chmodSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, posix, win32 } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

const metadata = z.object({
  id: z.string(),
  kind: z.literal('file'),
  fileId: z.int().positive(),
  updatedAt: z.string().nullish(),
  size: z.int().nonnegative().optional(),
});

// 原机路径只用来找相对位置。每级与副本中的真实目录项精确比对，拒绝目录联接和链接文件。
function cachedFile(root: string, index: string, size?: number) {
  if (!posix.isAbsolute(index) && !win32.isAbsolute(index)) return;
  const parts = index.split(/[\\/]/);
  const roots = parts.filter((part) => part === 'courses' || part === '课程资料');
  if (roots.length !== 1 || parts.includes('..') || parts.includes('.')) return;
  const tail = parts.slice(parts.indexOf(roots[0]!));
  if (tail.length < 2 || tail.at(-1)!.endsWith('.part')) return;
  let path = join(root, '工作目录');
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const [i, segment] of tail.entries()) {
    const entry = readdirSync(path, { withFileTypes: true }).find((item) => item.name === segment);
    if (!entry || (i + 1 === tail.length ? !entry.isFile() : !entry.isDirectory())) return;
    path = join(path, entry.name);
  }
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1 || (size && size !== info.size)) return;
  return path;
}

export function recoverCanvas(
  db: DatabaseSync,
  root: string,
  output: string,
): { saved: number; missing: number } {
  const columns = (table: string) =>
    new Set(
      db
        .prepare('SELECT name FROM pragma_table_info(?)')
        .all(table)
        .map((row) => row.name),
    );
  const entries = columns('workspace_entries');
  const sources = columns('canvas_sources');
  const settings = columns('workspace_settings');
  const lookup =
    sources.has('id') && sources.has('data')
      ? db.prepare('SELECT data FROM canvas_sources WHERE id=?')
      : null;
  const cache =
    settings.has('key') && settings.has('value')
      ? db.prepare('SELECT value FROM workspace_settings WHERE key=?')
      : null;
  const directory = join(output, 'Canvas');
  const copied = new Map<string, string>();
  const records = [];
  let saved = 0;

  function recover(id: string) {
    const match = /^(?:canvas-)?file:([1-9]\d*)$/.exec(id);
    if (!match) return { reason: '仅支持课件文件，其他类型请在旧版中另行导出' };
    const raw = lookup?.get(id)?.data;
    if (typeof raw !== 'string') return { reason: '缺少课件记录' };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { reason: '课件记录损坏' };
    }
    const source = metadata.safeParse(parsed).data;
    if (!source || source.id !== id || String(source.fileId) !== match[1])
      return { reason: '课件编号或版本信息不匹配' };
    const key = createHash('sha256')
      .update(`${source.fileId}:${source.updatedAt ?? ''}`)
      .digest('hex');
    const previous = copied.get(key);
    if (previous) return { file: previous };
    const index = cache?.get('canvas-file:' + key)?.value;
    if (typeof index !== 'string') return { reason: '未下载或缺少该版本的缓存索引' };
    const path = cachedFile(root, index, source.size);
    if (!path) return { reason: '备份中的缓存文件缺失、路径不安全或大小不符' };
    const ext = extname(path).toLowerCase();
    const suffix = /^\.(?:pdf|docx?|pptx?|xlsx?|txt|md|csv|zip|png|jpe?g|gif|mp3|mp4)$/.test(ext)
      ? ext
      : '.bin';
    const file = 'file-' + String(copied.size + 1).padStart(4, '0') + suffix;
    const destination = join(directory, file);
    copyFileSync(path, destination, constants.COPYFILE_EXCL);
    chmodSync(destination, 0o600);
    copied.set(key, file);
    return { file };
  }

  for (const table of ['workspace_entries', 'workspace_legacy_references']) {
    const fields = columns(table);
    const shortcuts = table === 'workspace_entries';
    if (!fields.has('source_id') || (shortcuts && !fields.has('kind'))) continue;
    const parent =
      fields.has('parent_id') && entries.has('name') && entries.has('id')
        ? '(SELECT name FROM workspace_entries WHERE id = r.parent_id)'
        : 'NULL';
    const rows = db.prepare(`SELECT r.source_id, ${fields.has('name') ? 'r.name' : 'NULL'} AS title,
      ${parent} AS parent FROM ${table} AS r ${shortcuts ? "WHERE r.kind='source'" : ''}`);
    for (const { source_id: id, title, parent: project } of rows.iterate()) {
      if (
        typeof id !== 'string' ||
        !/^(?:canvas-|(?:file|assignment|discussion|page|module-item):)/.test(id)
      )
        continue;
      if (!records.length) mkdirSync(directory, { mode: 0o700 });
      const result = recover(id);
      if (result.file) saved++;
      records.push({
        sourceId: id,
        project: typeof project === 'string' ? project : null,
        title: typeof title === 'string' ? title : null,
        ...result,
      });
    }
  }
  if (records.length)
    writeFileSync(join(directory, '清单.json'), JSON.stringify(records, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
  return { saved, missing: records.length - saved };
}
