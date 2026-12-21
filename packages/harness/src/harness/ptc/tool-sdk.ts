import { isJsonObject } from '@dela-agent/platform/config-files';
import type { HarnessToolDescriptor } from '../contracts';
import { collapseSingleLine } from '../token-estimate';
import { isPtcCallable } from './policy';

const resultType = `type ToolResult<T = unknown> = {
  status: 'complete' | 'truncated' | 'failed';
  isError: boolean;
  output: string;
  data: T;
  truncation: { truncated: boolean; hasMore?: boolean; nextOffset?: number; fullOutputPath?: string };
  error?: { code: string; message: string; retryable?: boolean; toolCallId: string };
};`;

export function resolveSchemaRef(ref: string, root: unknown): unknown {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let current = root;
  try {
    for (const part of decodeURIComponent(ref.slice(2)).split('/')) {
      const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
      if (!current || typeof current !== 'object' || !Object.hasOwn(current, key)) return undefined;
      current = (current as Record<string, unknown>)[key];
    }
    return current;
  } catch {
    return undefined;
  }
}

export function schemaToTypeScript(schema: unknown): string {
  if (!isJsonObject(schema)) return 'unknown';
  const root = schema;
  const active = new Set<unknown>();
  let expansions = 0;
  function render(node: unknown, depth: number): string {
    if (!isJsonObject(node) || depth >= 12 || active.has(node)) return 'unknown';
    active.add(node);
    const child = (item: unknown) => render(item, depth + 1);
    try {
      if (typeof node.$ref === 'string') {
        if (++expansions > 32) return 'unknown';
        return child(resolveSchemaRef(node.$ref, root));
      }
      if ('const' in node) return JSON.stringify(node.const) ?? 'unknown';
      if (Array.isArray(node.enum))
        return node.enum.map((item) => JSON.stringify(item)).join(' | ') || 'never';
      const union = node.anyOf ?? node.oneOf;
      if (Array.isArray(union)) return [...new Set(union.map(child))].join(' | ') || 'unknown';
      if (Array.isArray(node.allOf)) {
        return (
          node.allOf
            .map(child)
            .map((type) => (type.includes(' | ') ? `(${type})` : type))
            .join(' & ') || 'unknown'
        );
      }
      if (Array.isArray(node.type))
        return node.type.map((type) => child({ ...node, type })).join(' | ');
      if (node.type === 'array' || node.items) return `Array<${child(node.items)}>`;
      if (node.type === 'object' || node.properties) {
        const fields = isJsonObject(node.properties) ? node.properties : {};
        const required = new Set(Array.isArray(node.required) ? node.required : []);
        const members = Object.entries(fields).map(([name, field]) => {
          const key = /^[a-zA-Z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
          return `${key}${required.has(name) ? '' : '?'}: ${child(field)}`;
        });
        if (node.additionalProperties || (!members.length && node.additionalProperties !== false)) {
          members.push(`[key: string]: ${child(node.additionalProperties)}`);
        }
        return `{ ${members.join('; ')} }`;
      }
      if (node.type === 'integer' || node.type === 'number') return 'number';
      if (node.type === 'string' || node.type === 'boolean' || node.type === 'null')
        return node.type;
      return 'unknown';
    } finally {
      active.delete(node);
    }
  }
  return render(root, 0);
}

export function renderToolSdk(inlineTools: readonly HarnessToolDescriptor[]): string {
  const signatures = inlineTools.filter(isPtcCallable).map(({ definition }) => {
    const { name, description, parameters, outputSchema } = definition;
    const output = outputSchema
      ? schemaToTypeScript(outputSchema)
      : name === 'read'
        ? '{ content: string; rawOutput?: string }'
        : name === 'bash'
          ? '{ output: string; exitCode: number }'
          : 'unknown';
    return `  // ${collapseSingleLine(description)}\n  ${JSON.stringify(name)}: (args: ${schemaToTypeScript(parameters)}) => Promise<ToolResult<${output}>>;`;
  });
  return `${resultType}\ndeclare const tools: {\n${signatures.join('\n')}\n};`;
}
