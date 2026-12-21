import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import type { HarnessToolDescriptor, SkillCatalogItem } from '../contracts';
import { normalizeSkillKey } from '../token-estimate';
import { recordSkillUsed } from './usage-store';

const loadedSkillResult = z.object({
  role: z.literal('toolResult'),
  toolName: z.literal('skill'),
  isError: z.literal(false).optional(),
  details: z.object({
    kind: z.literal('skill'),
    found: z.literal(true),
    readable: z.literal(true),
    skill: z.string(),
    origin: z.string(),
  }),
});

export class SessionSkillReceipts {
  private readonly loaded = new Map<
    string,
    Pick<SkillCatalogItem, 'key' | 'name' | 'origin'> & { loadedAt: number }
  >();

  markLoaded(skill: SkillCatalogItem): void {
    const key = normalizeSkillKey(skill.name);
    this.loaded.set(key, { key, name: skill.name, origin: skill.origin, loadedAt: Date.now() });
  }

  hasLoaded(keyOrName: string, requiredOrigin?: SkillCatalogItem['origin']): boolean {
    const receipt = this.loaded.get(normalizeSkillKey(keyOrName));
    return (
      receipt !== undefined && (requiredOrigin === undefined || receipt.origin === requiredOrigin)
    );
  }

  clear(): void {
    this.loaded.clear();
  }

  restoreFromBranchMessages(
    messages: readonly unknown[],
    resolveLiveSkill: (name: string) => SkillCatalogItem | undefined,
  ): void {
    this.clear();
    const summary = messages.findLastIndex(
      (message) =>
        typeof message === 'object' &&
        message !== null &&
        'role' in message &&
        message.role === 'compactionSummary',
    );
    for (const message of messages.slice(summary + 1)) {
      const result = loadedSkillResult.safeParse(message);
      if (!result.success) continue;
      const { skill, origin } = result.data.details;
      const live = resolveLiveSkill(skill);
      if (
        live &&
        !live.disableModelInvocation &&
        live.origin === origin &&
        normalizeSkillKey(live.name) === normalizeSkillKey(skill)
      ) {
        this.markLoaded(live);
      }
    }
  }
}

export async function resolveSafeSkillPath(
  baseDir: string,
  targetPath: string,
): Promise<string | null> {
  try {
    const target = resolve(baseDir, targetPath);
    const [base, file, entry] = await Promise.all([
      realpath(baseDir),
      realpath(target),
      lstat(target),
    ]);
    const path = relative(base, file);
    if (!path || isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)) return null;
    const info = entry.isSymbolicLink() ? await stat(file) : entry;
    return info.isFile() ? file : null;
  } catch {
    return null;
  }
}

async function readLocalSkill(item: SkillCatalogItem, signal?: AbortSignal): Promise<string> {
  if (item.origin === 'remote') throw new Error('Remote skills require a remote reader.');
  const path = await resolveSafeSkillPath(item.baseDir, item.filePath);
  if (!path) throw new Error('Invalid skill path.');
  return readFile(path, { encoding: 'utf8', signal });
}

export interface SkillToolOptions {
  getLiveSkills: () => readonly SkillCatalogItem[];
  isSkillDisabled?: (keyOrName: string) => boolean;
  readSkillContent?: (item: SkillCatalogItem, signal?: AbortSignal) => Promise<string>;
  receipts: SessionSkillReceipts;
  onRecordUsage?: (skillKey: string) => void;
  getManagedToolsForSkill?: (item: SkillCatalogItem) => ReadonlyArray<{
    name: string;
    description: string;
    parameters: unknown;
    directTopLevel?: boolean;
    requiredSkill?: HarnessToolDescriptor['requiredSkill'];
  }>;
  isPtcActive?: () => boolean;
}

export function createSkillTool(options: SkillToolOptions): ToolDefinition {
  const { receipts, readSkillContent = readLocalSkill, onRecordUsage = recordSkillUsed } = options;
  return {
    name: 'skill',
    label: 'skill',
    exposure: 'model-only',
    executionMode: 'parallel',
    description:
      'Before starting a matching workflow, call `skill` with the exact name from <available_skills> or <skill-availability-update> without a leading slash. Never claim it is loaded if found or readable is false.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Skill name from available_skills (without leading slash).',
        },
      },
      required: ['name'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    async execute(_id, params: { name: string }, signal) {
      signal?.throwIfAborted();
      const name = params.name.trim();
      const key = normalizeSkillKey(name);
      const matches = key
        ? options.getLiveSkills().filter((item) => normalizeSkillKey(item.name) === key)
        : [];
      const item = matches.find((skill) => !skill.disableModelInvocation);
      const disabled =
        (!item && matches.length > 0) || Boolean(key && options.isSkillDisabled?.(key));
      if (!item || disabled) {
        const text = disabled
          ? `Skill "${name}" is unavailable in this session (disabled).`
          : key
            ? `Skill "${name}" was not found in this session.`
            : 'A skill name is required.';
        return {
          content: [{ type: 'text', text }],
          details: {
            kind: 'skill',
            skill: name,
            found: false,
            readable: false,
            unavailable: disabled,
          },
          isError: true,
        };
      }

      let content: string;
      try {
        content = await readSkillContent(item, signal);
      } catch {
        signal?.throwIfAborted();
        return {
          content: [
            { type: 'text', text: `Skill "${item.name}" was found but could not be read.` },
          ],
          details: { kind: 'skill', skill: item.name, found: true, readable: false },
          isError: true,
        };
      }
      signal?.throwIfAborted();
      receipts.markLoaded(item);
      onRecordUsage(item.key);

      let text = `# Skill: ${item.name}\nLocation: ${item.filePath}\nBase directory: ${item.baseDir}\n\n${content}`;
      const unlocked = (options.getManagedToolsForSkill?.(item) ?? []).filter(
        ({ requiredSkill }) => {
          if (!requiredSkill) return item.origin === 'builtin';
          return (
            normalizeSkillKey(requiredSkill.name) === key &&
            (requiredSkill.origin === undefined || requiredSkill.origin === item.origin)
          );
        },
      );
      if (unlocked.length) {
        const route = options.isPtcActive?.()
          ? '`run_code` (`await tools["<name>"](args)`)'
          : '`mcp_invoke` (`{ "tool_name": "<name>", "arguments": { ... } }`)';
        const schemas = unlocked.map(({ name, description, parameters }) => ({
          name,
          description,
          input_schema: parameters,
        }));
        text += `\n\n## Tools unlocked by this Skill\nCall these tools via ${route}:\n${JSON.stringify(schemas)}`;
      }
      return {
        content: [{ type: 'text', text }],
        details: {
          kind: 'skill',
          skill: item.name,
          found: true,
          readable: true,
          origin: item.origin,
          location: item.filePath,
          baseDir: item.baseDir,
          ...(unlocked.length ? { unlockedTools: unlocked.map((tool) => tool.name) } : {}),
        },
      };
    },
  };
}

export function guardSkillManagedTool(
  tool: ToolDefinition,
  requirement: NonNullable<HarnessToolDescriptor['requiredSkill']>,
  receipts: SessionSkillReceipts,
): ToolDefinition {
  return {
    ...tool,
    async execute(...args) {
      if (receipts.hasLoaded(requirement.name, requirement.origin)) return tool.execute(...args);
      const code = 'SKILL_REQUIRED';
      const error = `Load skill "${requirement.name}" with the skill tool before calling ${tool.name}.`;
      return {
        content: [{ type: 'text', text: JSON.stringify({ code, error }) }],
        details: { code, requiredSkill: requirement.name },
        isError: true,
      };
    },
  };
}
