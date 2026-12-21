import type { WorkspaceEntry } from '@dela-agent/platform/protocol/workbench';

function isInside(path: string, base: string): boolean {
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(base);
  const normalize = (value: string) =>
    windows ? value.replaceAll('\\', '/').toLowerCase() : value;
  return normalize(path).startsWith(normalize(base).replace(/\/+$/, '') + '/');
}

export function libraryEntriesOf(entries: WorkspaceEntry[], libraryRoot: string): WorkspaceEntry[] {
  const children = new Map<string, WorkspaceEntry[]>();
  for (const entry of entries) {
    if (!entry.parentId) continue;
    children.set(entry.parentId, [...(children.get(entry.parentId) ?? []), entry]);
  }
  const hidden = new Set<string>();
  const queue = entries.filter(
    (entry) =>
      entry.kind === 'project' &&
      (entry.remoteId || (entry.path && !isInside(entry.path, libraryRoot))),
  );
  for (let entry = queue.pop(); entry; entry = queue.pop()) {
    if (hidden.has(entry.id)) continue;
    hidden.add(entry.id);
    queue.push(...(children.get(entry.id) ?? []));
  }
  return entries.filter((entry) => !hidden.has(entry.id));
}

export function personalRoot(directory: string) {
  return directory + (directory.includes('\\') ? '\\' : '/') + 'workspace';
}

type FileReference = { key: string; title: string };
// 同名候选只保留工作区文件，避免手动引用时指向另一份资料。
export function mergeReferences(
  local: FileReference[],
  sourceFiles: { path: string; title: string }[],
): FileReference[] {
  const seen = new Set(local.map((ref) => ref.title));
  const merged = [...local];
  for (const file of sourceFiles) {
    if (seen.has(file.title)) continue;
    seen.add(file.title);
    merged.push({ key: file.path, title: file.title });
  }
  return merged;
}
