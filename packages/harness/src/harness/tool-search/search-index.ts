import { createHash } from 'node:crypto';
import { isJsonObject } from '@dela-agent/platform/config-files';
import type { HarnessToolDescriptor } from '../contracts';
import { tokenize } from './tokenize';

const K1 = 1.5;
const B = 0.75;
const NAME_TOKEN_BOOST = 4;
const EXACT_NAME_BONUS = 100;
const SCHEMA_CHARS = 4096;

export type SearchHit = { name: string; score: number };

export interface ToolSearchIndex {
  search(input: { query?: string; regex?: string; namespace?: string }): {
    hits: SearchHit[];
    error?: string;
  };
}

export function mcpServerName(tool: HarnessToolDescriptor): string | undefined {
  return tool.serverName ?? /^mcp__(.+?)__/.exec(tool.definition.name)?.[1];
}

function schemaText(schema: unknown): string {
  let text = '';
  function append(value: unknown) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      text += String(value).slice(0, SCHEMA_CHARS - text.length) + ' ';
    }
  }
  function visit(node: unknown) {
    if (text.length >= SCHEMA_CHARS) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (text.length >= SCHEMA_CHARS) break;
        visit(item);
      }
    } else if (isJsonObject(node)) {
      for (const [key, value] of Object.entries(node)) {
        if (text.length >= SCHEMA_CHARS) break;
        if (key === 'description') append(value);
        else if ((key === 'required' || key === 'enum') && Array.isArray(value)) {
          for (const item of value) {
            if (text.length >= SCHEMA_CHARS) break;
            append(item);
          }
        } else if (key === 'properties' && isJsonObject(value)) {
          for (const [name, field] of Object.entries(value)) {
            if (text.length >= SCHEMA_CHARS) break;
            append(name);
            visit(field);
          }
        } else visit(value);
      }
    }
  }
  visit(schema);
  return text.slice(0, SCHEMA_CHARS);
}

const indices = new Map<string, ToolSearchIndex>();

export function buildToolSearchIndex(
  tools: readonly HarnessToolDescriptor[],
  options: Record<string, unknown> = {},
): ToolSearchIndex {
  const records = tools
    .map((tool) => ({
      name: tool.definition.name,
      namespace: tool.namespace,
      server: mcpServerName(tool),
      description: tool.definition.description,
      parameters: tool.definition.parameters,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
  return buildIndex(records, options);
}

export function searchSkillDescriptions(
  skills: readonly { name: string; description: string }[],
  query: string,
  limit: number,
) {
  const descriptions = new Map(skills.map(({ name, description }) => [name, description]));
  const index = buildIndex(
    skills.map(({ name, description }) => ({ name, description })),
    {},
  );
  return index
    .search({ query })
    .hits.slice(0, limit)
    .map(({ name }) => ({
      name,
      description: descriptions.get(name)?.slice(0, 256),
    }));
}

function buildIndex(
  records: {
    name: string;
    description: string;
    namespace?: string;
    server?: string;
    parameters?: unknown;
  }[],
  options: Record<string, unknown>,
): ToolSearchIndex {
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        Object.keys(options)
          .sort()
          .map((key) => [key, options[key]]),
        records,
      ]),
    )
    .digest('hex');
  const cached = indices.get(key);
  if (cached) {
    indices.delete(key);
    indices.set(key, cached);
    return cached;
  }

  const df = new Map<string, number>();
  const documents = records.map(({ name, server, namespace, description, parameters }) => {
    const text = [server, namespace, name, description, schemaText(parameters)].join(' ');
    const frequencies = new Map<string, number>();
    const tokens = tokenize(text);
    for (const t of tokens) frequencies.set(t, (frequencies.get(t) ?? 0) + 1);
    for (const t of frequencies.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return {
      name,
      namespace: namespace ?? (server ? undefined : 'general'),
      server,
      text,
      frequencies,
      length: tokens.length,
      nameTokens: new Set(tokenize(name)),
    };
  });
  const count = documents.length;
  const avgLength = documents.reduce((sum, doc) => sum + doc.length, 0) / count || 1;
  const maxIdf = Math.log(1 + (count + 0.5) / 0.5);

  const index: ToolSearchIndex = {
    search({ query = '', regex, namespace }) {
      let filter: RegExp | undefined;
      try {
        if (regex) filter = new RegExp(regex, 'i');
      } catch (error) {
        return { hits: [], error: String(error) };
      }
      const exact = query.trim().toLowerCase();
      const terms = [...new Set(tokenize(query))].map((token) => {
        const freq = df.get(token) ?? 0;
        return { token, idf: Math.log(1 + (count - freq + 0.5) / (freq + 0.5)) };
      });
      const hits: SearchHit[] = [];
      for (const doc of documents) {
        if (
          namespace &&
          namespace !== doc.server &&
          namespace !== doc.namespace &&
          (namespace.includes('.') || !doc.namespace?.split('.').includes(namespace))
        )
          continue;
        if (filter && !filter.test(doc.name) && !filter.test(doc.text)) continue;
        const norm = K1 * (1 - B + (B * doc.length) / avgLength);
        let score = 0;
        for (const { token, idf } of terms) {
          const f = doc.frequencies.get(token) ?? 0;
          score += (idf * (f * (K1 + 1))) / (f + norm);
          if (doc.nameTokens.has(token)) score += (NAME_TOKEN_BOOST * idf) / maxIdf;
        }
        const name = doc.name.toLowerCase();
        if (exact && (name === exact || name.replace(/^mcp__.+?__/, '') === exact))
          score += EXACT_NAME_BONUS;
        if (!exact || score > 0) hits.push({ name: doc.name, score });
      }
      return { hits: hits.sort((a, b) => b.score - a.score) };
    },
  };
  indices.set(key, index);
  if (indices.size > 16) indices.delete(indices.keys().next().value!);
  return index;
}
