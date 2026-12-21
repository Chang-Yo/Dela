import type { AvailabilityDeviation } from '../contracts';
import { collapseSingleLine } from '../token-estimate';

export interface CatalogSignature {
  signature: string;
  serverName?: string;
}

type Deviations = ReadonlyMap<string, AvailabilityDeviation>;

export function diffSignatures(
  frozen: ReadonlyMap<string, CatalogSignature>,
  live: ReadonlyMap<string, CatalogSignature>,
): Map<string, AvailabilityDeviation> {
  const changes = new Map<string, AvailabilityDeviation>();
  for (const [name, { signature, serverName }] of live) {
    const previous = frozen.get(name);
    if (previous?.signature === signature) continue;
    changes.set(name, { status: previous ? 'changed' : 'added', signature, serverName });
  }
  for (const [name, { serverName }] of frozen) {
    if (!live.has(name)) changes.set(name, { status: 'removed', serverName });
  }
  return changes;
}

export function sameDeviations(a: Deviations | undefined, b: Deviations): boolean {
  if (!a || a.size !== b.size) return false;
  for (const [name, { status, signature }] of a) {
    const other = b.get(name);
    if (other?.status !== status || other.signature !== signature) return false;
  }
  return true;
}

export function shouldEmitDeviationNotice(
  previouslyTold: Deviations | undefined,
  everToldInWindow: boolean,
  current: Deviations,
): boolean {
  return previouslyTold === undefined
    ? current.size > 0 || everToldInWindow
    : !sameDeviations(previouslyTold, current);
}

function availabilityNotice(kind: 'tool' | 'skill', lines: string[]): string {
  const tag = `${kind}-availability-update`;
  return [
    '<system-reminder>',
    `<${tag}>`,
    `Cumulative ${kind} availability update for this window (supersedes earlier ${tag} notices):`,
    ...lines,
    `</${tag}>`,
    '</system-reminder>',
  ].join('\n');
}

export function formatToolAvailabilityNotice(
  deviations: Deviations,
  options: { ptcActive?: boolean; liveTools?: ReadonlyMap<string, CatalogSignature> } = {},
): string {
  if (!deviations.size) {
    return availabilityNotice('tool', [
      'All mid-window changes have reverted. Tool availability matches the initial window catalog.',
    ]);
  }

  const added: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  const removedByServer = new Map<string, string[]>();
  // 未变化的工具不在差异中，判断整台服务器是否移除还要看实时清单。
  const activeServers = new Set<string>();
  for (const { serverName } of options.liveTools?.values() ?? []) {
    if (serverName) activeServers.add(serverName);
  }
  for (const [name, { status, serverName }] of [...deviations].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (status !== 'removed') {
      if (serverName) activeServers.add(serverName);
      if (status === 'added') added.push(name);
      else changed.push(name);
    } else if (serverName) {
      const group = removedByServer.get(serverName) ?? [];
      group.push(name);
      removedByServer.set(serverName, group);
    } else {
      removed.push(name);
    }
  }
  for (const [server, names] of removedByServer) {
    if (names.length >= 3 && !activeServers.has(server)) {
      removed.push(`all ${names.length} tools from server "${server}"`);
    } else {
      removed.push(...names);
    }
  }

  const lines: string[] = [];
  const route = options.ptcActive ? '`run_code`' : '`mcp_invoke`';
  if (added.length)
    lines.push(`Added (discover via \`tool_search\` and call via ${route}): ${added.join(', ')}`);
  if (changed.length)
    lines.push('Changed (re-run `tool_search` to read updated parameters): ' + changed.join(', '));
  if (removed.length)
    lines.push(
      'Unavailable (do not call; execution will return unavailable): ' + removed.join(', '),
    );
  return availabilityNotice('tool', lines);
}

export function formatSkillAvailabilityNotice(
  deviations: Deviations,
  liveDescriptions?: ReadonlyMap<string, string>,
): string {
  if (!deviations.size) {
    return availabilityNotice('skill', [
      'All mid-window changes have reverted. Skill availability matches the initial window catalog.',
    ]);
  }
  const lines: string[] = [];
  for (const [name, { status, signature }] of [...deviations].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (status === 'removed') {
      lines.push(`- ${name} was removed or disabled and is unavailable via the skill tool.`);
      continue;
    }
    const description = collapseSingleLine(
      (liveDescriptions?.get(name) ?? signature ?? '').replace(/\s+/gu, ' '),
    );
    const label = status === 'added' ? 'Added' : 'Updated description for';
    lines.push(`- ${label} ${name}${description ? `: ${description}` : ''}`);
  }
  return availabilityNotice('skill', lines);
}
