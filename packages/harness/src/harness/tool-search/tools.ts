import type { JsonObject } from '@earendil-works/pi-ai';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { isJsonObject } from '@dela-agent/platform/config-files';
import { errorMessage } from '@dela-agent/platform/contract';
import type { HarnessToolDescriptor, SkillCatalogItem } from '../contracts';
import type { ObserveTool } from '../tool-telemetry';
import { assertSafeJsonNumbers, coerceToolArguments, parseArgumentJson } from './coercion';
import {
  mcpServerName,
  searchSkillDescriptions,
  type SearchHit,
  type ToolSearchIndex,
} from './search-index';

export const TOOL_SEARCH_MAX_RESULT_BYTES = 32 * 1024;

const searchInput = z.object({
  query: z.string().max(512).optional(),
  regex: z.string().max(256).optional(),
  namespace: z.string().max(128).optional(),
  top_k: z.int().min(1).max(20).optional(),
  offset: z.int().nonnegative().optional(),
  schema_offset: z.int().nonnegative().optional(),
});

interface LiveState {
  index: ToolSearchIndex;
  deferredByName: ReadonlyMap<string, HarnessToolDescriptor>;
  inlineNames: ReadonlySet<string>;
  unavailable?: ReadonlySet<string>;
  serverNames: readonly string[];
}

function failure(error: unknown) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify({ error: errorMessage(error) }) }],
    details: undefined,
  };
}

function searchTools(
  state: LiveState,
  input: z.infer<typeof searchInput>,
  skills?: readonly SkillCatalogItem[],
) {
  const { deferredByName, inlineNames, serverNames, index } = state;
  const query = input.query?.trim() ?? '';
  const regex = input.regex?.trim() ? input.regex : undefined;
  const namespace = input.namespace?.trim();
  if (!query && !regex && !namespace)
    throw new Error('Provide a non-empty query, regex or namespace.');

  const skillHits =
    skills?.length &&
    query &&
    !regex &&
    !namespace &&
    !input.offset &&
    !query.startsWith('select:') &&
    !query.startsWith('mcp__')
      ? searchSkillDescriptions(skills, query, Math.min(3, input.top_k ?? 3))
      : [];
  const available: string[] = [];
  const missing: string[] = [];
  const matches: SearchHit[] = [];
  let notice: string | undefined;
  let limit = input.top_k ?? 5;
  if (query.startsWith('select:')) {
    const names = [
      ...new Set(
        query
          .slice(7)
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean),
      ),
    ];
    if (!names.length || names.length > 64) throw new Error('Select 1 to 64 tool names.');
    limit = input.top_k ?? 64;
    for (const name of names) {
      if (deferredByName.has(name)) matches.push({ name, score: 100 });
      else if (inlineNames.has(name)) available.push(name);
      else missing.push(name);
    }
  } else if (!regex && !namespace && deferredByName.has(query)) {
    matches.push({ name: query, score: 100 });
  } else if (!regex && !namespace && inlineNames.has(query)) {
    available.push(query);
  } else if (!regex && !namespace && state.unavailable?.has(query)) {
    missing.push(query);
  } else if (
    !regex &&
    !namespace &&
    query.startsWith('mcp__') &&
    (!query.slice(5).includes('__') || serverNames.includes(query.slice(5)))
  ) {
    const server = query.slice(5);
    limit = input.top_k ?? 20;
    for (const [name, descriptor] of deferredByName) {
      if (mcpServerName(descriptor) === server) matches.push({ name, score: 0 });
    }
    matches.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    if (!matches.length && !serverNames.includes(server)) {
      notice = `Unknown MCP server. Available servers: ${JSON.stringify(serverNames.slice(0, 32))}`;
    }
  } else {
    if (!query && !regex) limit = input.top_k ?? 20;
    const result = index.search({ query, regex, namespace });
    if (result.error) throw new Error(result.error);
    for (const hit of result.hits) matches.push(hit);
  }

  const hits: object[] = [];
  const oversized: string[] = [];
  const offset = input.offset ?? 0;
  let cursor = matches.length === 1 ? 0 : offset;
  let sliced = false;
  function serialize() {
    return JSON.stringify({
      hits,
      skills: skillHits.length ? skillHits : undefined,
      total: matches.length,
      returned: hits.length,
      next_offset: cursor < matches.length || oversized.length ? cursor : undefined,
      already_available: available.length ? available : undefined,
      already_available_note: available.length
        ? 'Tool is already declared inline; call it directly.'
        : undefined,
      not_found: missing.length ? missing : undefined,
      oversized: oversized.length ? oversized : undefined,
      notice,
    });
  }

  while (cursor < matches.length && hits.length < limit) {
    const { name, score } = matches[cursor++]!;
    const { definition, namespace, requiredSkill } = deferredByName.get(name)!;
    const hit = {
      name,
      description: definition.description,
      input_schema: definition.parameters,
      score,
      namespace,
      ...(requiredSkill && { skill: requiredSkill.name, skill_required: true }),
    };
    hits.push(hit);
    if (Buffer.byteLength(serialize()) <= TOOL_SEARCH_MAX_RESULT_BYTES) continue;
    hits.pop();
    if (hits.length) {
      cursor--;
      break;
    }
    if (matches.length === 1 || query.startsWith('select:')) {
      const compact = { ...hit, description: definition.description.slice(0, 256) };
      hits.push(compact);
      if (Buffer.byteLength(serialize()) <= TOOL_SEARCH_MAX_RESULT_BYTES) continue;
      hits.pop();
      if (matches.length === 1) {
        const schema = JSON.stringify(definition.parameters);
        const start = input.schema_offset ?? offset;
        let end = Math.min(schema.length, start + 8192);
        if (end < schema.length && /[\uD800-\uDBFF]/.test(schema[end - 1]!)) end--;
        sliced = true;
        if (start < end)
          hits.push({
            ...compact,
            input_schema: undefined,
            input_schema_json_slice: schema.slice(start, end),
            schema_offset: start,
            schema_next_offset: end < schema.length ? end : undefined,
            schema_total_chars: schema.length,
          });
        notice =
          'Pass schema_next_offset as schema_offset and concatenate input_schema_json_slice values before parsing JSON.';
        break;
      }
    }
    notice = 'Query oversized tools by exact name with tool_search to read their parameter schema.';
    oversized.push(name);
    break;
  }
  if (matches.length === 1 && !sliced && offset > 0) hits.length = 0;
  const text = serialize();
  if (Buffer.byteLength(text) > TOOL_SEARCH_MAX_RESULT_BYTES)
    throw new Error('Tool search metadata exceeds 32 KiB.');
  return { content: [{ type: 'text' as const, text }], details: undefined };
}

export function createToolSearchTool(provider: {
  getLiveState(): Promise<LiveState>;
  getSkills?(): readonly SkillCatalogItem[];
}): ToolDefinition {
  return {
    name: 'tool_search',
    label: 'Tool search',
    description:
      'Find deferred tools by query, regex or namespace. For requests involving an app or service, search by keyword and load matching skills with `skill` before acting. Use select:name1,name2 for exact names or mcp__server to list a server. Follow next_offset with offset and schema_next_offset with schema_offset. Call inline tools directly.',
    parameters: z.toJSONSchema(searchInput, { io: 'input' }) as ToolDefinition['parameters'],
    exposure: 'model-only',
    executionMode: 'parallel',
    async execute(_id, params) {
      try {
        const input = searchInput.parse(params);
        return searchTools(await provider.getLiveState(), input, provider.getSkills?.());
      } catch (error) {
        return failure(error);
      }
    },
  };
}

export async function executeLiveTool(
  { definition, emitToolCall }: HarnessToolDescriptor,
  toolCallId: string,
  value: JsonObject,
  signal: AbortSignal | undefined,
  onUpdate: Parameters<ToolDefinition['execute']>[3],
  ctx: Parameters<ToolDefinition['execute']>[4],
  parentToolCallId?: string,
) {
  const { validateToolArguments } = await import('@earendil-works/pi-ai');
  const { name, description, parameters } = definition;
  const input: Record<string, unknown> = validateToolArguments(
    { name, description, parameters },
    { type: 'toolCall', id: toolCallId, name, arguments: value },
  );
  assertSafeJsonNumbers(input);
  const decision = await emitToolCall?.({
    type: 'tool_call',
    toolName: name,
    toolCallId,
    parentToolCallId,
    input,
  });
  if (decision?.block) throw new Error(decision.reason ?? `Tool ${name} was blocked.`);
  signal?.throwIfAborted();
  return definition.execute(toolCallId, input, signal, onUpdate, ctx);
}

export function createMcpInvokeTool(provider: {
  observeTool?: ObserveTool;
  resolveDeferredTool(
    name: string,
  ): Promise<{ descriptor?: HarnessToolDescriptor; unavailableReason?: string }>;
}): ToolDefinition {
  return {
    name: 'mcp_invoke',
    label: 'Invoke deferred tool',
    description:
      'Call a deferred tool found via tool_search. Provide either arguments or arguments_json.',
    exposure: 'model-only',
    executionMode: 'sequential',
    parameters: {
      type: 'object',
      properties: {
        tool_name: { type: 'string', minLength: 1 },
        arguments: { type: 'object', additionalProperties: true },
        arguments_json: { type: 'string' },
      },
      required: ['tool_name'],
      additionalProperties: false,
    } as ToolDefinition['parameters'],
    async execute(toolCallId, input, signal, onUpdate, ctx) {
      try {
        if (!isJsonObject(input) || typeof input.tool_name !== 'string' || !input.tool_name.trim())
          throw new Error('Provide a tool_name.');
        const { tool_name, arguments: args, arguments_json } = input;
        if (args !== undefined && arguments_json !== undefined)
          throw new Error('Provide either arguments or arguments_json.');
        if (arguments_json !== undefined && typeof arguments_json !== 'string')
          throw new Error('Expected arguments_json to be a string.');
        const raw =
          arguments_json !== undefined
            ? parseArgumentJson(arguments_json)
            : args === undefined
              ? {}
              : args;
        if (!isJsonObject(raw)) throw new Error('Tool arguments must be a JSON object.');
        const { descriptor, unavailableReason } = await provider.resolveDeferredTool(tool_name);
        if (!descriptor || unavailableReason)
          return {
            ...failure(new Error(unavailableReason ?? `Tool ${tool_name} is unavailable.`)),
            details: { code: 'TOOL_UNAVAILABLE' },
          };
        const { definition } = descriptor;
        const { value } = coerceToolArguments(definition.parameters, raw);
        if (ctx?.executeTool && !descriptor.inlineSchemaChanged) {
          const { result, isError, toolCall, durationMs } = await ctx.executeTool(
            tool_name,
            value,
            { signal, onUpdate },
          );
          provider.observeTool?.({
            toolName: tool_name,
            toolCallId: toolCall.id,
            parentToolCallId: toolCallId,
            durationMs,
            isError,
            aborted: isError && signal?.aborted,
            skillRequired:
              isError && isJsonObject(result.details) && result.details.code === 'SKILL_REQUIRED',
          });
          return { ...result, isError };
        }
        const start = provider.observeTool ? performance.now() : 0;
        let isError = true;
        let skillRequired = false;
        try {
          const result = await executeLiveTool(
            descriptor,
            toolCallId,
            value,
            signal,
            onUpdate,
            ctx,
          );
          isError = result.isError === true;
          skillRequired =
            isError && isJsonObject(result.details) && result.details.code === 'SKILL_REQUIRED';
          return result;
        } finally {
          // 定义变化后的直接调用沿用网关的原始编号，仅在日志里给子调用独立编号。
          provider.observeTool?.({
            guardCall: { toolName: tool_name, toolCallId },
            toolName: tool_name,
            toolCallId: `${toolCallId}/live`,
            parentToolCallId: toolCallId,
            durationMs: Math.round(performance.now() - start),
            isError,
            skillRequired,
            aborted: isError && signal?.aborted,
          });
        }
      } catch (error) {
        return failure(error);
      }
    },
  };
}
