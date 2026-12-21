import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { ImageContent, TextContent, ToolResultMessage } from '@earendil-works/pi-ai';
import type { FileEntry } from '@earendil-works/pi-coding-agent';
import { isJsonObject } from '@dela-agent/platform/config-files';
import { hostPorts } from '@dela-agent/platform/ports';
import type { ExternalizedOutputRef } from '../contracts';
import { estimateJsonTextTokens, sliceTextTokens } from '../token-estimate';

export const DEFAULT_TOOL_OUTPUT_MAX_BYTES = 64 * 1024;
export const MCP_DETAILS_MAX_BYTES = 32 * 1024;
export const LONG_LINE_THRESHOLD_CHARS = 2_000;
export const READABLE_CHUNK_CODE_POINTS = 240;
export const PREVIEW_HEAD_BYTES = 2_048;

const hasUnpairedSurrogate = (text: string) => /[\uD800-\uDFFF]/u.test(text);

function contentDigest(text: string) {
  // 保持已有 UTF-8 摘要可用，孤立代理码元则按原始 UTF-16 码元区分。
  const hash = createHash('sha256');
  if (!hasUnpairedSurrogate(text)) return hash.update(text, 'utf8').digest('hex');
  return hash.update('utf16le:').update(Buffer.from(text, 'utf16le')).digest('hex');
}

const callDigest = (id: string) => contentDigest(id).slice(0, 12);
const safeSegment = (id: string) => (/^[a-zA-Z0-9_-]+$/.test(id) ? id : `_${contentDigest(id)}`);

export function sessionArtifactsDir(sessionId: string): string {
  return join(
    hostPorts().paths.userData(),
    'pi',
    'session-artifacts',
    safeSegment(sessionId),
    'tool-outputs',
  );
}

export function cloneSessionArtifacts(
  fromSessionId: string,
  toSessionId: string,
  entries?: readonly FileEntry[],
): void {
  if (fromSessionId === toSessionId) return;
  const source = sessionArtifactsDir(fromSessionId);
  if (!existsSync(source)) return;
  const referenced = new Set<string>();
  if (entries) {
    for (const entry of entries) {
      if (entry.type !== 'message' || entry.message.role !== 'toolResult') continue;
      const { details, toolCallId } = entry.message;
      if (!isJsonObject(details) || !isJsonObject(details.externalizedOutput)) continue;
      const { contentSha256 } = details.externalizedOutput;
      if (typeof contentSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(contentSha256)) continue;
      const prefix = `${callDigest(toolCallId)}-${contentSha256}`;
      referenced.add(prefix + '.txt');
      referenced.add(prefix + '.readable.v1.jsonl');
    }
    if (!referenced.size) return;
  }
  const destination = sessionArtifactsDir(toSessionId);
  const files = readdirSync(source, { withFileTypes: true }).filter(
    (file) => file.isFile() && (!entries || referenced.has(file.name)),
  );
  if (!files.length) return;
  mkdirSync(destination, { recursive: true, mode: 0o700 });
  for (const file of files) {
    const target = join(destination, file.name);
    copyFileSync(join(source, file.name), target);
    chmodSync(target, 0o600);
  }
}

export function deleteSessionArtifacts(sessionId: string): void {
  rmSync(dirname(sessionArtifactsDir(sessionId)), { recursive: true, force: true });
}

function writeAtomic(path: string, data: string | Buffer) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, data, { mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function hasLongLine(text: string) {
  let length = 0;
  for (const char of text) {
    if (char === '\n' || char === '\r') length = 0;
    else if (++length > LONG_LINE_THRESHOLD_CHARS) return true;
  }
  return false;
}

function chunkedJsonl(text: string, ref: ExternalizedOutputRef) {
  const lines = [
    JSON.stringify({
      format: 'chunked_jsonl_v1',
      original_bytes: ref.originalBytes,
      content_sha256: ref.contentSha256,
    }),
  ];
  let offset = 0;
  let chunk = '';
  let length = 0;
  for (const char of text) {
    chunk += char;
    if (++length < READABLE_CHUNK_CODE_POINTS) continue;
    lines.push(JSON.stringify({ index: lines.length - 1, byte_offset: offset, text: chunk }));
    offset += Buffer.byteLength(chunk);
    length = 0;
    chunk = '';
  }
  if (chunk)
    lines.push(JSON.stringify({ index: lines.length - 1, byte_offset: offset, text: chunk }));
  return lines.join('\n') + '\n';
}

const recoveryStart = 'Recover exact slices with session_read';

export function externalizedReadId(toolCallId: string, contentSha256?: unknown): string {
  const digest =
    typeof contentSha256 === 'string' && /^[a-f0-9]{16,64}$/.test(contentSha256)
      ? contentSha256.slice(0, 16)
      : undefined;
  if (!digest) return toolCallId || 'sha256:unknown';
  return !toolCallId || toolCallId.length > 48 ? `sha256:${digest}` : `${toolCallId}#${digest}`;
}

function recoveryText(sessionId: string, toolCallId: string, rawPath?: string, maxTokens?: number) {
  const recommendedLimit = maxTokens
    ? Math.min(16_000, Math.max(256, Math.floor(maxTokens * 0.6)))
    : 16_000;
  const hint = `${recoveryStart} ({ "sessionId": ${JSON.stringify(sessionId)}, "toolCallId": ${JSON.stringify(toolCallId)}, "offset": 0, "limit": ${recommendedLimit} }).`;
  return rawPath ? `${hint}\nRaw file: ${rawPath}` : hint;
}

function compactRecoveryText(originalBytes: number, readId: string) {
  return `[Externalized ${originalBytes}B; session_read toolCallId=${JSON.stringify(readId)}]`;
}

export function projectOutputHint(
  message: ToolResultMessage,
  sessionId: string,
  isLocalReadable = true,
  maxTokens?: number,
) {
  const { content, details, toolCallId } = message;
  if (!isJsonObject(details)) return message;
  if (message.toolName === 'session_read' && isJsonObject(details.budgetNotice))
    return {
      ...message,
      content: [{ type: 'text' as const, text: JSON.stringify(details.budgetNotice) }],
    };
  if (!isJsonObject(details.externalizedOutput)) return message;
  const first = content[0];
  if (first?.type !== 'text') return message;
  const { complete, contentSha256, originalBytes } = details.externalizedOutput;
  const readId = externalizedReadId(toolCallId, contentSha256);
  const start = first.text.lastIndexOf('\n' + recoveryStart);
  if (start < 0) {
    if (
      typeof originalBytes !== 'number' ||
      first.text !== compactRecoveryText(originalBytes, toolCallId)
    )
      return message;
    const text = compactRecoveryText(originalBytes, readId);
    return { ...message, content: [{ ...first, text }, ...content.slice(1)] };
  }
  const rawPath =
    isLocalReadable &&
    complete &&
    typeof contentSha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(contentSha256)
      ? join(sessionArtifactsDir(sessionId), `${callDigest(toolCallId)}-${contentSha256}.txt`)
      : undefined;
  const hint = recoveryText(sessionId, readId, rawPath, maxTokens);
  if (first.text.endsWith(hint)) return message;
  return {
    ...message,
    content: [{ ...first, text: first.text.slice(0, start + 1) + hint }, ...content.slice(1)],
  };
}

function compactDetails(metadata: Record<string, unknown>) {
  const ptc = metadata.ptc;
  if (!isJsonObject(ptc)) return { detailsOmitted: true };
  const childCalls = Array.isArray(ptc.childCalls)
    ? ptc.childCalls
        .filter(isJsonObject)
        .map(({ id, name, status, durationMs, isError, outcomeUnknown, error }) => ({
          id,
          name,
          status,
          ...(durationMs !== undefined && { durationMs }),
          ...(isError !== undefined && { isError }),
          ...(outcomeUnknown !== undefined && { outcomeUnknown }),
          ...(typeof error === 'string' && { error: error.slice(0, 240) }),
        }))
    : undefined;
  return { detailsOmitted: true, ptc: { retainedFacts: ptc.retainedFacts, childCalls } };
}

export function externalizeLargeToolOutput(input: {
  sessionId: string;
  toolCallId: string;
  toolName: string;
  parentToolCallId?: string;
  content: readonly (TextContent | ImageContent)[];
  details?: unknown;
  maxBytes?: number;
  maxTokens?: number;
  maxPreviewTokens?: number;
  isLocalReadable?: boolean;
}): {
  externalized: boolean;
  content: (TextContent | ImageContent)[];
  details: unknown;
  ref?: ExternalizedOutputRef;
  recoveryHint?: string;
} {
  const { sessionId, toolCallId, toolName, content, details } = input;
  const unchanged = { externalized: false, content: [...content], details };
  if (input.parentToolCallId !== undefined || toolName === 'session_read') return unchanged;
  const metadata = isJsonObject(details) ? details : {};
  const oversizedDetails = Buffer.byteLength(JSON.stringify(details) ?? '') > MCP_DETAILS_MAX_BYTES;
  const retained = oversizedDetails ? compactDetails(metadata) : metadata;
  if (toolName === 'run_code' && metadata.externalizedOutput)
    return oversizedDetails
      ? {
          externalized: true,
          content: [...content],
          details: { ...retained, externalizedOutput: metadata.externalizedOutput },
        }
      : unchanged;

  const text = content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
  const originalBytes = Buffer.byteLength(text);
  const { maxBytes = DEFAULT_TOOL_OUTPUT_MAX_BYTES, maxTokens = Infinity } = input;
  const tokens = estimateJsonTextTokens(text);
  const previewLimit = Math.max(24, Math.min(maxTokens, input.maxPreviewTokens ?? Infinity));
  const keepShort = tokens <= Math.min(64, previewLimit);
  if (!oversizedDetails && (keepShort || (originalBytes <= maxBytes && tokens <= maxTokens)))
    return unchanged;

  const contentSha256 = contentDigest(text);
  const directory = sessionArtifactsDir(sessionId);
  const base = join(directory, `${callDigest(toolCallId)}-${contentSha256}`);
  const ref: ExternalizedOutputRef = {
    version: 1,
    toolCallId,
    toolName,
    rawPath: `${base}.txt`,
    originalBytes,
    contentSha256,
    complete: false,
  };
  const bytes = Buffer.from(text);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeAtomic(ref.rawPath, bytes);
    if (hasUnpairedSurrogate(text) || hasLongLine(text)) {
      const readable = `${base}.readable.v1.jsonl`;
      writeAtomic(readable, chunkedJsonl(text, ref));
      ref.readableJsonlPath = readable;
    }
    ref.complete = true;
  } catch {
    ref.complete = false;
  }

  const previewSideBytes = Math.min(PREVIEW_HEAD_BYTES, Math.max(256, Math.floor(maxBytes / 6)));
  let head = Math.min(bytes.length, previewSideBytes);
  while (head < bytes.length && (bytes[head]! & 0xc0) === 0x80) head--;
  let tail = Math.max(head, bytes.length - previewSideBytes);
  while (tail < bytes.length && (bytes[tail]! & 0xc0) === 0x80) tail++;
  const status = ref.complete
    ? `Externalized ${originalBytes} bytes (sha256:${contentSha256.slice(0, 16)}) to preserve context window`
    : `WARNING: Could not save the complete tool output (${originalBytes} bytes). Only the preview may be available.`;
  const readId = externalizedReadId(toolCallId, contentSha256);
  const recoveryHint = recoveryText(
    sessionId,
    readId,
    ref.complete && input.isLocalReadable !== false ? ref.rawPath : undefined,
    maxTokens,
  );
  const marker = `\n… [${status}] …\n`;
  const suffix = '\n' + recoveryHint;
  const previewTokens = Math.min(input.maxPreviewTokens ?? 2000, Math.floor(maxTokens * 0.6));
  const sideTokens = Math.floor((previewTokens - estimateJsonTextTokens(marker + suffix)) / 2);
  let preview =
    sliceTextTokens(bytes.toString('utf8', 0, head), sideTokens, 'head', estimateJsonTextTokens) +
    marker +
    sliceTextTokens(bytes.toString('utf8', tail), sideTokens, 'tail', estimateJsonTextTokens) +
    suffix;
  if (estimateJsonTextTokens(preview) > previewLimit)
    preview = ref.complete
      ? compactRecoveryText(originalBytes, readId)
      : `[WARNING: Could not save ${originalBytes}B]`;
  return {
    externalized: true,
    content: keepShort
      ? [...content]
      : [{ type: 'text', text: preview }, ...content.filter((block) => block.type === 'image')],
    details: { ...retained, externalizedOutput: ref },
    ref,
    recoveryHint,
  };
}

export function sliceToolOutput(text: string, offset = 0, limit = 16_000) {
  const start = Math.max(0, Math.floor(offset));
  const end = start + Math.max(1, Math.min(64_000, Math.floor(limit)));
  if (!/[\u{10000}-\u{10FFFF}]/u.test(text)) {
    return {
      text: text.slice(start, end),
      totalChars: text.length,
      nextOffset: end < text.length ? end : null,
    };
  }
  let totalChars = 0;
  let from = 0;
  let to = 0;
  for (const char of text) {
    if (totalChars < start) from += char.length;
    if (totalChars < end) to += char.length;
    totalChars++;
  }
  return { text: text.slice(from, to), totalChars, nextOffset: end < totalChars ? end : null };
}

export function loadExternalizedOutput(
  sessionId: string,
  toolCallId: string,
  expectedSha256?: string,
) {
  const directory = sessionArtifactsDir(sessionId);
  const prefix = callDigest(toolCallId) + '-';
  let file: string | undefined;
  try {
    if (expectedSha256 !== undefined && !/^[a-f0-9]{64}$/.test(expectedSha256)) return undefined;
    const files =
      expectedSha256 === undefined
        ? readdirSync(directory).filter((name) => name.startsWith(prefix))
        : [prefix + expectedSha256 + '.readable.v1.jsonl', prefix + expectedSha256 + '.txt'].filter(
            (name) => existsSync(join(directory, name)),
          );
    file =
      files.find((name) => name.endsWith('.readable.v1.jsonl')) ??
      files.find((name) => name.endsWith('.txt'));
  } catch {
    return undefined;
  }
  if (!file) return undefined;

  const contentSha256 = file.slice(prefix.length, prefix.length + 64);
  const invalid = { contentSha256, verified: false } as const;
  try {
    let text = readFileSync(join(directory, file), 'utf8');
    if (file.endsWith('.jsonl')) {
      const [first, ...lines] = text.trimEnd().split('\n');
      const header = JSON.parse(first!);
      if (header.format !== 'chunked_jsonl_v1' || header.content_sha256 !== contentSha256)
        return invalid;
      const chunks = lines.map(
        (line) => JSON.parse(line) as { index: number; byte_offset: number; text: string },
      );
      chunks.sort((a, b) => a.index - b.index);
      let offset = 0;
      for (const [index, chunk] of chunks.entries()) {
        if (chunk.index !== index || chunk.byte_offset !== offset || typeof chunk.text !== 'string')
          return invalid;
        offset += Buffer.byteLength(chunk.text);
      }
      if (offset !== header.original_bytes) return invalid;
      text = chunks.map((chunk) => chunk.text).join('');
    }
    if (contentDigest(text) !== contentSha256) return invalid;
    return { text, contentSha256, verified: true } as const;
  } catch {
    return invalid;
  }
}

export function readExternalizedOutput(input: {
  sessionId: string;
  toolCallId: string;
  expectedSha256?: string;
  offset?: number;
  limit?: number;
}): {
  found: boolean;
  text?: string;
  totalChars?: number;
  nextOffset?: number | null;
  contentSha256?: string;
  verified?: boolean;
} {
  const output = loadExternalizedOutput(input.sessionId, input.toolCallId, input.expectedSha256);
  if (!output) return { found: false };
  if (!output.verified) return { found: true, ...output };
  return {
    found: true,
    ...sliceToolOutput(output.text, input.offset, input.limit),
    contentSha256: output.contentSha256,
    verified: true,
  };
}
