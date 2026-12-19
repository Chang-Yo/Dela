import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CodemodeOutputItem } from '@earendil-works/pi-codemode';
import { isJsonObject } from '../../config-files';
import {
  DEFAULT_TOOL_OUTPUT_MAX_BYTES,
  externalizeLargeToolOutput,
} from '../compaction/output-externalizer';
import type { ExternalizedOutputRef, PtcExecutionDetails } from '../contracts';

export const PTC_MAX_RETURN_BYTES = DEFAULT_TOOL_OUTPUT_MAX_BYTES;
export const PTC_MAX_CONSOLE_BYTES = 16 * 1024;

async function saveOutput(content: string) {
  const path = join(tmpdir(), `dela-ptc-${randomUUID()}.txt`);
  await writeFile(path, content, { flag: 'wx', mode: 0o600 });
  return path;
}

function clip(text: string, budget: number): string {
  if (Buffer.byteLength(text) <= budget) return text;
  const bytes = Buffer.from(text.slice(0, budget));
  let end = budget - Buffer.byteLength('…');
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.toString('utf8', 0, Math.max(0, end)) + '…';
}

function preview(value: unknown, budget: number): string {
  if (typeof value === 'string') return clip(value, budget);
  for (let limit = Math.floor(budget / 2); limit >= 1; limit = Math.floor(limit / 2)) {
    const text = JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === 'string') return clip(item, Math.max(3, limit));
      if (Array.isArray(item) && item.length > 2 * limit) {
        return [...item.slice(0, limit), '…', ...item.slice(-limit)];
      }
      return item;
    });
    if (Buffer.byteLength(text) <= budget) return text;
  }
  if (isJsonObject(value)) {
    const entries = Object.keys(value).map((key) => [key, '…']);
    while (entries.length) {
      const text = JSON.stringify(Object.fromEntries([...entries, ['…', '…']]));
      if (Buffer.byteLength(text) <= budget) return text;
      entries.length = Math.floor(entries.length / 2);
    }
  }
  return '"…"';
}

export async function formatPtcReturn(
  value: unknown,
  output: readonly CodemodeOutputItem[],
  ptc: PtcExecutionDetails['ptc'],
  session?: {
    sessionId: string;
    toolCallId: string;
    isLocalReadable?: boolean;
    maxBytes?: number;
    maxTokens?: number;
  },
): Promise<{ text: string; ref?: ExternalizedOutputRef }> {
  const logs: string[] = [];
  const printed: string[] = [];
  for (const item of output) {
    if (item.type === 'text') (item.console ? logs : printed).push(item.text);
  }
  const consoleText = logs.join('\n');
  const consoleBlock = consoleText
    ? `<console_output>\n${clip(consoleText, PTC_MAX_CONSOLE_BYTES)}\n</console_output>\n`
    : '';
  const facts = [...new Set(ptc.retainedFacts)];
  const factBytes = Math.max(3, Math.floor((32 * 1024) / Math.max(1, facts.length)) - 1);
  const factText = facts.map((fact) => clip(fact, factBytes)).join('\n');
  const factsBlock = facts.length
    ? `<execution_facts>\n${clip(factText, 32 * 1024)}\n</execution_facts>\n`
    : '';
  const prefix = factsBlock + consoleBlock;
  const returned = typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '');
  const content = [...printed, returned].join('\n');
  const full = prefix + content;
  if (session) {
    const saved = externalizeLargeToolOutput({
      ...session,
      toolName: 'run_code',
      content: [{ type: 'text', text: full || 'undefined' }],
    });
    if (saved.recoveryHint) ptc.retainedFacts.push(saved.recoveryHint);
    const block = saved.content[0];
    return { text: block?.type === 'text' ? block.text : 'undefined', ref: saved.ref };
  }
  if (Buffer.byteLength(full) <= PTC_MAX_RETURN_BYTES) return { text: full || 'undefined' };
  let notice = '[Return output truncated. Full output could not be saved.]';
  const path = await saveOutput(content).catch(() => undefined);
  if (path) {
    ptc.fullOutputPath = path;
    notice = `[Full return output saved to ${path}; inspect slices with read]`;
  }
  ptc.retainedFacts.push(notice);
  const suffix = '\n' + clip(notice, 4096);
  const budget = PTC_MAX_RETURN_BYTES - Buffer.byteLength(prefix + suffix);
  const printedPreview = printed.length
    ? clip(printed.join('\n'), Math.floor(budget / 2)) + '\n'
    : '';
  const text =
    prefix +
    printedPreview +
    preview(value ?? returned, budget - Buffer.byteLength(printedPreview)) +
    suffix;
  return { text };
}
