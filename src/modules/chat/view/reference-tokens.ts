// 输入、发送和历史消息用同一套引用边界。
import type {
  ChatCapability,
  ChatSessionSummary,
  WorkspaceChat,
} from '../../../core/protocol/agent';
import type { WorkspaceEntry } from '../../workspace/contract';
import { parseRemoteNodeId } from '../../remotes/contract';
import type { ChatReference } from './drafts';

export interface ReferenceToken {
  start: number;
  end: number;
  ref: ChatReference;
}

const prefixes = { file: '@', session: '#', skill: 'skill:', mcp: 'mcp:' } as const;

export function capabilityReference({ kind, name }: ChatCapability): ChatReference {
  return { kind, key: prefixes[kind] + name, title: name };
}

export function referenceText(ref: ChatReference) {
  return `“${prefixes[ref.kind ?? 'file']}${ref.title.replaceAll('”', '””')}”`;
}

export function referenceLabel(ref: ChatReference) {
  return ref.kind ? ref.title : ref.title.split(/[\\/]/).at(-1) || ref.title;
}

// token 尾部这些标点视为句子成分而非路径的一部分（如「@a.md。」末尾的句号）。
const TRAILING_PUNCT = new Set([
  '.',
  ',',
  ';',
  ':',
  '!',
  '?',
  ')',
  ']',
  '}',
  '"',
  "'",
  '`',
  '、',
  '，',
  '。',
  '；',
  '：',
  '！',
  '？',
  '）',
  '】',
  '》',
  '」',
  '’',
  '”',
]);

// title 可含空格（文件名带空格合法）：run 未命中时向后按空白段扩展再试，最多 8 段。
const MAX_SPACE_EXTENSIONS = 8;

/** 逐个去掉尾部标点直到命中已知 title：标题本身可能以标点结尾（「怎么复习？」）。 */
function knownTitle(value: string, titles: Map<string, ChatReference>): string {
  let end = value.length;
  while (end > 0 && !titles.has(value.slice(0, end)) && TRAILING_PUNCT.has(value[end - 1]!))
    end -= 1;
  return value.slice(0, end);
}

type SigilIndex = Record<keyof typeof sigils, Map<string, ChatReference>>;
const sigils = { '@': true, '#': true, 'skill:': true, 'mcp:': true } as const;
const sigilIndexCache = new WeakMap<ChatReference[], SigilIndex>();

function indexReferences(options: ChatReference[]): SigilIndex {
  const cached = sigilIndexCache.get(options);
  if (cached) return cached;
  const bySigil: SigilIndex = {
    '@': new Map(),
    '#': new Map(),
    'skill:': new Map(),
    'mcp:': new Map(),
  };
  // 同名时先到先得：会话候选按最近更新排在前面。
  for (const ref of options) {
    const titles = bySigil[prefixes[ref.kind ?? 'file']];
    if (!titles.has(ref.title)) titles.set(ref.title, ref);
  }
  sigilIndexCache.set(options, bySigil);
  return bySigil;
}

// 引号内整段精确匹配，标题自带的右引号写两次。旧消息和手动输入仍支持裸 @ 和 #。
export function matchReferenceTokens(text: string, options: ChatReference[]): ReferenceToken[] {
  if (!options.length || !/[@#]|“(?:skill|mcp):/.test(text)) return [];
  const bySigil = indexReferences(options);
  const tokens: ReferenceToken[] = [];
  const run = /“([@#]|skill:|mcp:)((?:[^”\r\n]|””)*)”|(?:^|\s)([@#])(\S+)/g;
  for (const match of text.matchAll(run)) {
    // 旧格式跨空格匹配后，标题里的 @ 或 # 仍属同一条引用。
    if (match.index < (tokens.at(-1)?.end ?? 0)) continue;
    const byTitle = bySigil[(match[1] ?? match[3]) as keyof typeof bySigil];
    const end = match.index + match[0].length;
    if (match[1]) {
      const ref = byTitle.get(match[2]!.replaceAll('””', '”'));
      if (ref) tokens.push({ start: match.index, end, ref });
      continue;
    }
    const at = end - match[4]!.length - 1;
    let segEnd = end;
    for (let extend = 0; ; extend += 1) {
      const candidate = knownTitle(text.slice(at + 1, segEnd), byTitle);
      const ref = byTitle.get(candidate);
      if (ref) {
        tokens.push({ start: at, end: at + 1 + candidate.length, ref });
        break;
      }
      if (extend === MAX_SPACE_EXTENSIONS) break;
      const space = text.indexOf(' ', segEnd);
      if (space < 0) break;
      const nextBlank = /\s/.exec(text.slice(space + 1));
      segEnd = nextBlank ? space + 1 + nextBlank.index : text.length;
    }
  }
  return tokens;
}

export function referenceContext(text: string, options: ChatReference[]): ChatReference[] {
  const seen = new Set<string>();
  const refs: ChatReference[] = [];
  for (const token of matchReferenceTokens(text, options)) {
    if (seen.has(token.ref.key)) continue;
    seen.add(token.ref.key);
    refs.push(token.ref);
  }
  return refs;
}

export function referencePayload(references: ChatReference[]) {
  const files = references.filter((ref) => !ref.kind);
  const sessions = references
    .filter((ref) => ref.kind === 'session')
    .map(({ key, title }) => ({ id: key, title }));
  const capabilities = references.flatMap(({ kind, title }) =>
    kind === 'skill' || kind === 'mcp' ? [{ kind, name: title }] : [],
  );
  return {
    context: files.map((ref) => ref.key),
    contextTitles: files.map((ref) => ref.title),
    ...(sessions.length ? { sessions } : {}),
    ...(capabilities.length ? { capabilities } : {}),
  };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** # 引用候选：同项目的其他会话，最近更新的在前；重名的缀上创建时间，文本仍能唯一对应一个会话。 */
export function sessionReferences(
  sessions: ChatSessionSummary[],
  currentId: string | null,
): ChatReference[] {
  const others = sessions
    .filter((session) => session.id !== currentId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const counts = new Map<string, number>();
  for (const { title } of others) counts.set(title, (counts.get(title) ?? 0) + 1);
  const used = new Set<string>();
  return others.map(({ id, title, createdAt }) => {
    const at = new Date(createdAt);
    const suffix = ` · ${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
    const base = counts.get(title)! > 1 ? `${title}${suffix}` : title;
    let label = base;
    for (let n = 2; used.has(label); n++) label = `${base}（${n}）`;
    used.add(label);
    return { key: id, title: label, kind: 'session' };
  });
}

function relativeTo(path: string, base: string): string | null {
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(base);
  const target = windows ? path.replaceAll('\\', '/') : path;
  const root = (windows ? base.replaceAll('\\', '/') : base).replace(/\/+$/, '') + '/';
  const matches = windows
    ? target.toLowerCase().startsWith(root.toLowerCase())
    : target.startsWith(root);
  return matches && target.length > root.length ? target.slice(root.length) : null;
}

/** 项目候选覆盖 cwd 下的全部文件；通用池再并入资料根目录，两者都排除项目目录，title 相对各自的根。
 *  title 冲突时先出现的保留。 */
export function referenceCandidates(
  entries: WorkspaceEntry[],
  cwd: string | null,
  projectId: string | null,
  workspaceRoot: string | null = null,
): ChatReference[] {
  if (!cwd) return [];
  const general = projectId === null;
  const foreign = general
    ? entries.filter((entry) => entry.kind === 'project' && entry.path).map((entry) => entry.path!)
    : [];
  const roots = general && workspaceRoot ? [cwd, workspaceRoot] : [cwd];
  const seen = new Set<string>();
  const refs: ChatReference[] = [];
  for (const root of roots) {
    for (const entry of entries) {
      const path = entry.path;
      if (!path || entry.kind === 'folder' || entry.kind === 'project') continue;
      const title = relativeTo(path, root);
      if (title === null || seen.has(title)) continue;
      if (foreign.some((project) => relativeTo(path, project) !== null)) continue;
      seen.add(title);
      refs.push({ key: path, title });
    }
  }
  return refs;
}

/** 通用池会话在 cwd 与资料根目录之外并入已下载课件候选：课件文件不在 workspace 镜像里。
 *  title 冲突时工作区文件优先。 */
export function withCourseReferences(
  local: ChatReference[],
  courseFiles: { path: string; title: string }[],
): ChatReference[] {
  const seen = new Set(local.map((ref) => ref.title));
  const merged = [...local];
  for (const file of courseFiles) {
    if (seen.has(file.title)) continue;
    seen.add(file.title);
    merged.push({ key: file.path, title: file.title });
  }
  return merged;
}

/** 远端会话的文件不在本地镜像里，用远端索引候选。 */
export function referenceEntryCandidates(
  entries: WorkspaceEntry[],
  cwd: string | null,
  projectId: string | null,
  remote: string | null | undefined,
  remoteEntries: ChatReference[],
  courseFiles: { path: string; title: string }[],
  workspaceRoot: string | null = null,
): ChatReference[] {
  if (remote) return remoteEntries;
  const local = referenceCandidates(entries, cwd, projectId, workspaceRoot);
  if (projectId !== null) return local;
  return withCourseReferences(local, courseFiles);
}

/** 本地只接受当前会话 @ 列表中的文件。远端列表按需搜索，改为核对项目和相对路径。 */
export function droppedFileReferences(
  entryIds: string[],
  projectId: string | null,
  entries: WorkspaceEntry[],
  options: ChatReference[],
): ChatReference[] {
  const project = entries.find((entry) => entry.id === projectId);
  const refs: ChatReference[] = [];
  for (const id of new Set(entryIds)) {
    if (project?.remoteId) {
      const node = parseRemoteNodeId(id);
      if (!node || node.projectId !== projectId || !project.path) continue;
      const title = relativeTo(node.path, project.path);
      if (title && !title.split('/').includes('..')) refs.push({ key: node.path, title });
    } else {
      const path = entries.find((entry) => entry.id === id)?.path ?? id;
      const ref = options.find((item) => !item.kind && item.key === path);
      if (ref) refs.push(ref);
    }
  }
  return refs;
}

export function savedReferenceOptions(
  message:
    | Pick<WorkspaceChat['messages'][number], 'sources' | 'sessions' | 'capabilities'>
    | undefined,
): ChatReference[] {
  return [
    ...(message?.sources ?? []).flatMap((source) => {
      if (source.title !== source.key) return [source];
      const parts = source.key.replaceAll('\\', '/').split('/');
      return [
        source,
        ...parts.slice(1).map((_, i) => ({ key: source.key, title: parts.slice(i + 1).join('/') })),
      ];
    }),
    ...(message?.sessions ?? []).map(({ id, title }) => ({
      key: id,
      title,
      kind: 'session' as const,
    })),
    ...(message?.capabilities ?? []).map(capabilityReference),
  ];
}
