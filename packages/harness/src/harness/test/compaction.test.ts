import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, ToolResultMessage, UserMessage } from '@earendil-works/pi-ai';
import { getBuiltinModel } from '@earendil-works/pi-ai/providers/all';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../test/host-mock';
import { BackgroundCompactor, prepareBackgroundCut } from '../compaction/background-compactor';
import {
  computeCompactionBudgets,
  estimateMessageTokens,
  estimatePayloadTokens,
  estimateProjectedFootprint,
  TOOL_RESULT_SOFT_WATERMARK_BYTES,
} from '../compaction/budget';
import {
  appendHostContextAppendix,
  extractCarryForwardUserRequests,
  generateCheckpointSummary,
  validateCheckpointSummary,
  type Summarize,
} from '../compaction/checkpoint';
import {
  buildCompactionCandidates,
  sanitizeConversationPairs,
} from '../compaction/history-reduction';
import {
  externalizedReadId,
  externalizeLargeToolOutput,
  projectOutputHint,
  readExternalizedOutput,
  sessionArtifactsDir,
} from '../compaction/output-externalizer';
import { fitRequest } from '../compaction/wire-request';
import { estimateJsonTextTokens, estimateTextTokens } from '../token-estimate';

const budgets = computeCompactionBudgets(8_192);
const user = (content: UserMessage['content']): UserMessage => ({
  role: 'user',
  content,
  timestamp: 1,
});
const call = (id: string) => ({
  type: 'toolCall' as const,
  id,
  name: 'read',
  arguments: { path: 'log' },
});
const assistant = (text: string, ...ids: string[]): AssistantMessage => ({
  role: 'assistant',
  content: [...(text ? [{ type: 'text' as const, text }] : []), ...ids.map(call)],
  stopReason: ids.length ? 'toolUse' : 'stop',
  provider: 'dela',
  model: 'model',
  api: 'openai-completions',
  timestamp: 2,
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});
const result = (id: string, text = 'output'): ToolResultMessage => ({
  role: 'toolResult',
  toolCallId: id,
  toolName: 'read',
  isError: false,
  timestamp: 3,
  content: [{ type: 'text', text }],
});
const tokens = (messages: AgentMessage[]) =>
  messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);

it('COMP-07 按模型上限和预留空间计算预算，小窗口使用 85% 输入上限', () => {
  expect(computeCompactionBudgets(128_000, 16_384)).toEqual({
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    lMax: 111_616,
    softLine: 66_969,
    hardLine: 106_035,
    maxToolOutputTokens: 26_508,
    providerInputLimit: 109_568,
    rebuildBudget: 13_393,
    summaryBudget: 4_017,
    keepRecentTokens: 14_733,
  });
  expect(budgets).toMatchObject({
    providerInputLimit: 6_963,
    maxOutputTokens: 2_048,
    keepRecentTokens: 2_000,
  });
  expect(computeCompactionBudgets(512_000, 32_000).rebuildBudget).toBe(25_000);
});

it.each([2_048, undefined])(
  '最大输出 %s 时扩大窗口不降低强制线，后台线更早，达到强制线时仍有足够输出空间',
  (output) => {
    for (const contextWindow of [18_432, 18_433, 32_768, 65_536, 128_000]) {
      const { softLine, hardLine, maxOutputTokens } = computeCompactionBudgets(
        contextWindow,
        output,
      );
      expect(hardLine).toBeGreaterThanOrEqual(
        computeCompactionBudgets(contextWindow - 1, output).hardLine,
      );
      expect(softLine).toBeLessThan(hardLine);
      const model = {
        ...getBuiltinModel('openai', 'gpt-4.1'),
        contextWindow,
        maxTokens: maxOutputTokens,
      };
      const payload = { input: '', max_output_tokens: maxOutputTokens };
      payload.input = '问'.repeat(hardLine - estimatePayloadTokens(payload));
      expect(fitRequest(payload, model)).toBe(hardLine);
      expect(payload.max_output_tokens).toBe(maxOutputTokens);
      expect(hardLine + maxOutputTokens).toBeLessThan(contextWindow);
    }
  },
);

it('Pi 和各服务商按每张 30 KB PNG 估算 1200 token，字节数保留原始大小', () => {
  const data = readFileSync('assets/credits/aletheiar/avatar.png', 'base64');
  const message = user([{ type: 'image', mimeType: 'image/png', data }]);
  const tokens = 1_200 + estimateTextTokens(JSON.stringify(message).replace(data, ''));
  expect(estimateMessageTokens(message)).toBe(tokens);
  expect(estimateProjectedFootprint({ messages: [message] })).toMatchObject({
    inputTokens: tokens,
    serializedBytes: Buffer.byteLength(JSON.stringify(message)),
  });
  const url = 'data:image/png;base64,' + data;
  for (const image of [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
    { type: 'image_url', image_url: { url, detail: 'auto' } },
    { type: 'input_image', image_url: url },
    { inlineData: { mimeType: 'image/png', data } },
    { inline_data: { mime_type: 'image/png', data } },
  ]) {
    const payload = [image, image];
    const stripped = JSON.stringify(payload).replaceAll(url, '').replaceAll(data, '');
    expect(estimatePayloadTokens(payload)).toBe(2_400 + estimateTextTokens(stripped));
  }
  expect(estimatePayloadTokens({ type: 'input_image', image_url: { url } })).toBe(
    1_200 + estimateTextTokens(JSON.stringify({ type: 'input_image', image_url: '' })),
  );
  const empty = [{ type: 'image', data: '' }, { inlineData: { data: '' } }];
  expect(estimatePayloadTokens(empty)).toBe(estimateTextTokens(JSON.stringify(empty)));
});

it('以图片数据地址开头的用户文本按完整字符串计费', () => {
  const message = user('data:image/jpeg;base64,' + 'a'.repeat(10_480));
  expect(estimatePayloadTokens(message)).toBe(estimateTextTokens(JSON.stringify(message)));
});

it('从最近一次有效用量接着估算，独立统计所有工具正文的 UTF-8 字节', () => {
  const anchor = assistant('ok');
  Object.assign(anchor.usage, { input: 10, output: 5, cacheRead: 4, cacheWrite: 6 });
  const error = assistant('failed');
  error.stopReason = 'error';
  error.usage.totalTokens = 200;
  const after = [error, assistant(''), result('b', '汉字')];
  const prefix = { systemPrompt: 'Hello', tools: [{ name: 'read' }] };
  const messages = [result('a', '📄'), anchor, ...after];
  expect(estimateProjectedFootprint({ ...prefix, messages })).toMatchObject({
    inputTokens: 25 + tokens(after),
    toolResultTextBytes: 10,
  });
  anchor.usage.totalTokens = 100;
  expect(estimateProjectedFootprint({ messages }).inputTokens).toBe(100 + tokens(after));
  expect(estimateProjectedFootprint({ ...prefix, messages: after })).toEqual({
    inputTokens:
      estimateTextTokens(prefix.systemPrompt) +
      estimateTextTokens(JSON.stringify(prefix.tools)) +
      tokens(after),
    serializedBytes: Buffer.byteLength(
      prefix.systemPrompt +
        JSON.stringify(prefix.tools) +
        after.map((m) => JSON.stringify(m)).join(''),
    ),
    toolResultTextBytes: 6,
  });
});

function branch() {
  const manager = SessionManager.inMemory();
  manager.appendMessage(user('检查日志'));
  const lastCovered = manager.appendMessage(assistant('记录'.repeat(1_500)));
  const kept = manager.appendMessage(user('新'.repeat(budgets.keepRecentTokens)));
  manager.appendMessage(assistant('继续'));
  return {
    manager,
    lastCovered,
    kept,
    input: {
      branchEntries: manager.getBranch(),
      budgets,
      footprint: { inputTokens: budgets.softLine + 1, toolResultTextBytes: 0 },
    },
  };
}

function pendingJob() {
  let finish!: (value: { text: string }) => void;
  const completion = new Promise<{ text: string }>((resolve) => {
    finish = resolve;
  });
  const summarize = vi.fn<Summarize>(() => completion);
  const compactor = new BackgroundCompactor({ sessionId: 'current', summarize });
  return { compactor, summarize, finish };
}

describe('后台压缩', () => {
  it('采纳时合计新消息、摘要和系统占用，超过硬上限就丢弃', async () => {
    const { manager, input } = branch();
    const { compactor, finish } = pendingJob();
    compactor.maybeStart(input);
    manager.appendMessage(user('尾'.repeat(2000)));
    finish({ text: 'short' });
    const entries = manager.getBranch();
    expect(
      await compactor.awaitInFlightIfMatching(entries, 5000, budgets, () => ({
        overheadTokens: 2000,
      })),
    ).toEqual({
      adopted: false,
      reason: 'exceeds_budget',
    });
    expect(compactor.tryAdoptReady(entries)).toMatchObject({ adopted: false, reason: 'not_ready' });
  });

  it('采纳时保留原问题并按最新的任务、技能和脚本存储更新附录', async () => {
    const { input } = branch();
    const { compactor, finish } = pendingJob();
    compactor.maybeStart({ ...input, loadedSkills: ['old-skill'], ptcStoreKeys: ['old-key'] });
    finish({ text: 'short' });
    const hostContext = {
      sessionId: 'current',
      loadedSkills: ['new-skill'],
      ptcStoreKeys: ['new-key'],
      activeTasks: [{ id: '1', kind: 'test', label: 'new-task' }],
    };
    const result = await compactor.awaitInFlightIfMatching(
      input.branchEntries,
      5000,
      budgets,
      () => ({ hostContext }),
    );
    if (!result.adopted) throw new Error(result.reason);
    const summary = result.artifact.summaryWithAppendix;
    expect(extractCarryForwardUserRequests(summary, [])).toEqual(['检查日志']);
    expect(summary).not.toContain('old-');
    for (const field of ['new-skill', 'new-key', 'new-task']) expect(summary).toContain(field);
  });

  it('COMP-01/02 超过软线即返回，Pi 采纳后原样保留最近消息和新增的十条消息', async () => {
    const { manager, kept, input } = branch();
    const { compactor, summarize, finish } = pendingJob();
    expect(
      compactor.maybeStart({
        ...input,
        footprint: {
          inputTokens: budgets.softLine,
          toolResultTextBytes: TOOL_RESULT_SOFT_WATERMARK_BYTES,
        },
      }),
    ).toBe(false);
    expect(compactor.maybeStart(input)).toBe(true);
    expect(compactor.maybeStart(input)).toBe(false);
    await vi.waitFor(() => expect(summarize).toHaveBeenCalledOnce());
    expect(compactor.tryAdoptReady(input.branchEntries)).toEqual({
      adopted: false,
      reason: 'not_ready',
    });
    for (let i = 0; i < 5; i++) {
      manager.appendMessage(user(`新增提问 ${i}`));
      manager.appendMessage(assistant(`新增回答 ${i}`));
    }
    const current = manager.getBranch();
    const tail = manager.buildSessionContext().messages.slice(2);
    finish({ text: '完成检查' });
    const adopted = await compactor.awaitInFlightIfMatching(current);
    expect(adopted).toMatchObject({
      adopted: true,
      retainedTailCount: 12,
      artifact: {
        firstKeptEntryId: kept,
        coveredCount: 2,
        prefixDigest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      },
    });
    if (!adopted.adopted) throw new Error(adopted.reason);
    const { summaryWithAppendix, firstKeptEntryId, tokensBefore, usage } = adopted.artifact;
    expect(extractCarryForwardUserRequests(summaryWithAppendix, [])).toEqual(['检查日志']);
    manager.appendCompaction(
      summaryWithAppendix,
      firstKeptEntryId,
      tokensBefore,
      undefined,
      true,
      usage,
    );
    expect(manager.buildSessionContext().messages.slice(1)).toEqual(tail);
    expect(compactor.tryAdoptReady(current).adopted).toBe(false);
  });

  it('COMP-03 等待期间改写相同 ID 的前文，采纳前再次校验并丢弃摘要', async () => {
    const { input } = branch();
    const { compactor, finish } = pendingJob();
    compactor.maybeStart(input);
    const adoption = compactor.awaitInFlightIfMatching(input.branchEntries);
    const first = input.branchEntries[0]!;
    if (first.type === 'message') first.message = user('改过的要求');
    finish({ text: '旧摘要' });
    expect(await adoption).toEqual({ adopted: false, reason: 'prefix_digest_mismatch' });
    expect(compactor.tryAdoptReady(input.branchEntries).adopted).toBe(false);
  });

  it('COMP-04 回退另起分支或有更新的压缩记录时拒绝旧摘要', async () => {
    for (const fork of [true, false]) {
      const { input, manager, lastCovered, kept } = branch();
      const { compactor, finish } = pendingJob();
      compactor.maybeStart(input);
      const current = input.branchEntries.slice();
      const adoption = compactor.awaitInFlightIfMatching(current);
      if (fork) {
        manager.branch(lastCovered);
        manager.appendMessage(user('另一个分支'));
      } else manager.appendCompaction('已压缩', kept, 3_000);
      current.splice(0, current.length, ...manager.getBranch());
      const unchanged = structuredClone(current);
      finish({ text: '旧摘要' });
      expect(await adoption).toEqual({ adopted: false, reason: 'branch_diverged' });
      expect(manager.getBranch()).toEqual(unchanged);
    }
  });

  it('COMP-05 工具字节超线可单独触发，失败后按 1、5、15 分钟重试，保留原始历史', async () => {
    const { input } = branch();
    input.footprint = { inputTokens: 0, toolResultTextBytes: TOOL_RESULT_SOFT_WATERMARK_BYTES + 1 };
    const history = structuredClone(input.branchEntries);
    const compactor = new BackgroundCompactor({
      sessionId: 's',
      summarize: async () => {
        throw new Error('offline');
      },
    });
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      for (const minutes of [1, 5, 15, 15]) {
        expect(compactor.maybeStart(input)).toBe(true);
        expect((await compactor.awaitInFlightIfMatching(input.branchEntries)).adopted).toBe(false);
        now += minutes * 60_000 - 1;
        expect(compactor.maybeStart(input)).toBe(false);
        now++;
      }
    } finally {
      clock.mockRestore();
    }
    expect(input.branchEntries).toEqual(history);
  });

  it('硬线等待超时不改动主会话，销毁时只取消独立的摘要请求', async () => {
    const { input } = branch();
    const { compactor, summarize, finish } = pendingJob();
    compactor.maybeStart(input);
    await vi.waitFor(() => expect(summarize).toHaveBeenCalledOnce());
    const signal = summarize.mock.calls[0]![1];
    expect(await compactor.awaitInFlightIfMatching(input.branchEntries, 1)).toEqual({
      adopted: false,
      reason: 'timeout',
    });
    expect(signal.aborted).toBe(false);
    compactor.dispose();
    expect(signal.aborted).toBe(true);
    finish({ text: '迟到的摘要' });
    expect(compactor.maybeStart(input)).toBe(false);
  });

  it('再次压缩继承上一份摘要和上次保留的消息，切点不会拆开工具调用与结果', async () => {
    const { manager, kept, input } = branch();
    manager.appendCompaction(
      appendHostContextAppendix('旧摘要', { sessionId: 's', recentUserRequests: ['旧要求'] }),
      kept,
      5_000,
    );
    manager.appendMessage(user('本次要求'));
    manager.appendMessage(assistant('开始'));
    const nextKept = manager.appendMessage(assistant('', 'r'));
    manager.appendMessage(result('r', '长'.repeat(3_000)));
    input.branchEntries = manager.getBranch();
    expect(prepareBackgroundCut(input.branchEntries, budgets)).toMatchObject({
      firstKeptEntryId: nextKept,
      coveredCount: 2,
    });
    const summarize = vi.fn<Summarize>(async () => ({ text: '新摘要' }));
    const compactor = new BackgroundCompactor({ sessionId: 's', summarize });
    compactor.maybeStart(input);
    const adoption = await compactor.awaitInFlightIfMatching(input.branchEntries);
    const sent = JSON.stringify(summarize.mock.calls[0]![0].messages);
    expect(sent).toContain('旧摘要');
    expect(sent).toContain('继续');
    expect(sent).not.toContain('记录记录');
    if (!adoption.adopted) throw new Error(adoption.reason);
    expect(extractCarryForwardUserRequests(adoption.artifact.summaryWithAppendix, [])).toEqual([
      expect.stringMatching(/^新+…$/),
      '本次要求',
    ]);
  });

  it('加上附录后比原文更长的摘要不能采纳', async () => {
    const { input } = branch();
    const { compactor, finish } = pendingJob();
    compactor.maybeStart(input);
    finish({ text: '长'.repeat(4_000) });
    expect(await compactor.awaitInFlightIfMatching(input.branchEntries)).toEqual({
      adopted: false,
      reason: 'no_token_reduction',
    });
  });
});

describe('输出外置', () => {
  const root = mkdtempSync(join(tmpdir(), 'dela-compaction-'));
  provideTestHostPorts({ paths: { userData: () => root } });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('恢复编号只在原编号非空且不超过 48 个字符时保留原编号', () => {
    const id = 'x'.repeat(48);
    const digest = 'a'.repeat(16);
    expect(externalizedReadId(id, digest)).toBe(id + '#' + digest);
    expect(externalizedReadId(id + 'x', digest)).toBe('sha256:' + digest);
    expect(externalizedReadId('', digest)).toBe('sha256:' + digest);
    expect(externalizedReadId(id, 'invalid')).toBe(id);
    expect(externalizedReadId('')).toBe('sha256:unknown');
  });

  it('孤立代理码元即使没有长行也分段保存，缺少分段时拒绝把替换字符当作原文', () => {
    const ids = { sessionId: 'surrogate', toolCallId: 'call_0' };
    const text = '📄\uDC00\n'.repeat(1000);
    const saved = externalizeLargeToolOutput({
      ...ids,
      toolName: 'read',
      content: [{ type: 'text', text }],
      maxTokens: 120,
    });
    expect(saved.ref?.originalBytes).toBe(Buffer.byteLength(text));
    const expectedSha256 = createHash('sha256')
      .update('utf16le:')
      .update(Buffer.from(text, 'utf16le'))
      .digest('hex');
    expect(readExternalizedOutput({ ...ids, expectedSha256 })).toMatchObject({
      text,
      verified: true,
    });
    rmSync(saved.ref!.readableJsonlPath!);
    expect(readExternalizedOutput({ ...ids, expectedSha256 })).toMatchObject({ verified: false });
  });

  it('旧会话的短提示也补上摘要，原记录保留原样', () => {
    const original = '[Externalized 24000B; session_read toolCallId=""]';
    const message = {
      ...result('', original),
      details: {
        externalizedOutput: { complete: true, originalBytes: 24000, contentSha256: 'a'.repeat(64) },
      },
    };
    expect(projectOutputHint(message, 'legacy').content).toEqual([
      {
        type: 'text',
        text: '[Externalized 24000B; session_read toolCallId="sha256:aaaaaaaaaaaaaaaa"]',
      },
    ]);
    expect(message.content).toEqual([{ type: 'text', text: original }]);
  });

  it('COMP-06 120 KiB 单行 JSON 按码点分块，乱序重组后逐页读回，篡改头部会校验失败', () => {
    const ids = { sessionId: 'long', toolCallId: 'read/1' };
    const data = 'a'.repeat(229) + '📄汉'.repeat(8_000);
    const text = JSON.stringify({
      data: data + 'x'.repeat(120 * 1024 - Buffer.byteLength(JSON.stringify({ data }))),
    });
    const content = [{ type: 'text' as const, text }];
    const image = { type: 'image' as const, data: 'abc', mimeType: 'image/png' };
    const {
      ref,
      details,
      content: preview,
    } = externalizeLargeToolOutput({
      ...ids,
      toolName: 'read',
      content: [...content, image],
      details: { id: 'keep' },
      isLocalReadable: false,
    });
    const hash = createHash('sha256').update(text).digest('hex');
    expect(ref).toMatchObject({ originalBytes: 120 * 1024, contentSha256: hash, complete: true });
    expect(details).toMatchObject({ id: 'keep', externalizedOutput: ref });
    expect(preview.at(-1)).toBe(image);
    expect(JSON.stringify(preview)).not.toContain('Raw file:');
    expect(JSON.stringify(preview)).toContain('session_read');
    expect(readFileSync(ref!.rawPath).equals(Buffer.from(text))).toBe(true);
    const path = ref!.readableJsonlPath!;
    const [header, ...chunks] = readFileSync(path, 'utf8').trimEnd().split('\n');
    expect(JSON.parse(header!)).toEqual({
      format: 'chunked_jsonl_v1',
      original_bytes: 120 * 1024,
      content_sha256: hash,
    });
    const codePoints = Array.from(text).length;
    let byteOffset = 0;
    for (const [index, line] of chunks.entries()) {
      const chunk = JSON.parse(line);
      expect([chunk.index, chunk.byte_offset]).toEqual([index, byteOffset]);
      expect(Array.from(chunk.text)).toHaveLength(Math.min(240, codePoints - index * 240));
      byteOffset += Buffer.byteLength(chunk.text);
    }
    writeFileSync(path, [header, ...chunks.reverse()].join('\n'));
    let recovered = '';
    let offset: number | null = 0;
    while (offset !== null) {
      const page = readExternalizedOutput({ ...ids, offset, limit: 8_001 });
      expect(page).toMatchObject({ found: true, verified: true, contentSha256: hash });
      recovered += page.text;
      offset = page.nextOffset!;
    }
    expect(recovered).toBe(text);
    writeFileSync(path, [header, ...chunks].join('\n').replace('xxxxx', 'yyyyy'));
    expect(readExternalizedOutput(ids)).toMatchObject({ verified: false });
    writeFileSync(path, [header!.replace(hash, 'bad'), ...chunks].join('\n'));
    expect(readExternalizedOutput(ids)).toEqual({
      found: true,
      verified: false,
      contentSha256: hash,
    });
  });

  it('仅超过 token 上限也保存全文，预览保留首尾且含恢复提示的总量受限', () => {
    const ids = { sessionId: 'tokens', toolCallId: 'wide' };
    const text = '开头' + '读'.repeat(1600) + '结尾';
    const input = { ...ids, toolName: 'read', content: [{ type: 'text' as const, text }] };
    expect(externalizeLargeToolOutput(input).externalized).toBe(false);
    const saved = externalizeLargeToolOutput({ ...input, maxTokens: 1500 });
    expect(saved.ref?.complete).toBe(true);
    const block = saved.content[0]!;
    if (block.type !== 'text') throw new Error('Expected preview');
    expect(estimateTextTokens(block.text)).toBeLessThanOrEqual(900);
    expect(block.text).toMatch(/^开头.*结尾.*session_read/s);
    expect(readFileSync(saved.ref!.rawPath)).toEqual(Buffer.from(text));
    expect(readExternalizedOutput(ids)).toMatchObject({ verified: true, text });
  });

  it.each([
    [500, 1500, 900],
    [14, 24, 24],
  ])(
    '含 %i 条记录的 JSON 转义后超过 %i 时，预览和取回提示共用 %i 的额度',
    (count, maxTokens, limit) => {
      const ids = { sessionId: 'json', toolCallId: 'quoted-' + count };
      const text = JSON.stringify(Array(count).fill({ k: 'v' }));
      const saved = externalizeLargeToolOutput({
        ...ids,
        toolName: 'read',
        content: [{ type: 'text', text }],
        maxTokens,
      });
      const preview = saved.content[0]!;
      if (preview.type !== 'text') throw new Error('Expected preview');
      expect(estimateJsonTextTokens(preview.text)).toBeLessThanOrEqual(limit);
      expect(preview.text).toContain('session_read');
      expect(preview.text).toContain(ids.toolCallId + '#' + saved.ref!.contentSha256.slice(0, 16));
      expect(readExternalizedOutput(ids)).toMatchObject({ verified: true, text });
    },
  );

  it('仅超过元数据上限也外置，跳过子调用与 session_read，普通短行直接读取原文件', () => {
    const input = {
      sessionId: 'small',
      toolCallId: 'one',
      toolName: 'read',
      content: [
        { type: 'text' as const, text: '你好' },
        { type: 'text' as const, text: '📄test' },
      ],
      details: { data: 'x'.repeat(32 * 1024) },
    };
    expect(
      externalizeLargeToolOutput({ ...input, details: {}, maxTokens: 0, maxBytes: 0 }).externalized,
    ).toBe(false);
    expect(externalizeLargeToolOutput({ ...input, parentToolCallId: 'ptc' }).externalized).toBe(
      false,
    );
    expect(externalizeLargeToolOutput({ ...input, toolName: 'session_read' }).externalized).toBe(
      false,
    );
    const saved = externalizeLargeToolOutput(input);
    expect(saved.ref?.readableJsonlPath).toBeUndefined();
    expect(saved.details).not.toHaveProperty('data');
    expect(saved.content).toEqual(input.content);
    expect(readExternalizedOutput({ ...input, offset: 2, limit: 1 })).toMatchObject({
      text: '📄',
      totalChars: 7,
      nextOffset: 3,
      verified: true,
    });
  });

  it('磁盘写入失败时返回不完整标记和可读预览', () => {
    const sessionId = 'blocked';
    const directory = sessionArtifactsDir(sessionId);
    mkdirSync(dirname(directory), { recursive: true });
    writeFileSync(directory, '');
    const output = externalizeLargeToolOutput({
      sessionId,
      toolCallId: 'tool',
      toolName: 'read',
      content: [{ type: 'text', text: '开头' + '好'.repeat(30_000) + '结尾' }],
    });
    expect(output.ref?.complete).toBe(false);
    expect(output.content[0]).toMatchObject({
      text: expect.stringMatching(/开头.*WARNING.*结尾/s),
    });
    expect(readExternalizedOutput({ sessionId, toolCallId: 'tool' }).found).toBe(false);
  });
});

describe('摘要历史和附录', () => {
  it('小窗口的附录按转义后的大小保留任务、技能、存储键和最近两条请求片段', () => {
    const summary = appendHostContextAppendix('进度', {
      sessionId: 'current',
      maxAppendixTokens: 165,
      recentUserRequests: ['问'.repeat(1000), '<"\n新'.repeat(250)],
      activeTasks: [{ id: 'a', kind: 'shell', label: 'build' }],
      loadedSkills: ['editor'],
      ptcStoreKeys: ['item'],
    });
    expect(
      estimateJsonTextTokens(summary.slice(summary.indexOf('<dela-context-appendix'))),
    ).toBeLessThanOrEqual(165);
    expect(summary).toMatch(/build.*editor.*item.*current/s);
    expect(extractCarryForwardUserRequests(summary, [])).toEqual([
      expect.stringMatching(/^问+…$/),
      expect.stringMatching(/^<"\n新.*…$/s),
    ]);
  });

  it('修复缺失、重复、孤立和跨轮的工具结果，保留同一回复中配对的调用', () => {
    const paired = result('paired');
    expect(
      sanitizeConversationPairs([
        result('orphan'),
        assistant('', 'missing'),
        assistant('正文', 'paired', 'lost'),
        paired,
        result('paired', 'duplicate'),
        user('下一轮'),
        result('lost'),
      ]),
    ).toEqual([assistant('正文', 'paired'), paired, user('下一轮')]);
  });

  it('独立摘要按调用顺序保留同一回复内两个同编号工具的参数和结果', async () => {
    const calls: AssistantMessage = {
      ...assistant(''),
      stopReason: 'toolUse',
      content: ['A', 'B'].map((path) => ({ ...call('call_0'), arguments: { path } })),
    };
    const summarize = vi.fn<Summarize>().mockResolvedValue({ text: 'done' });
    await generateCheckpointSummary({
      messages: [calls, result('call_0', 'end-A'), result('call_0', 'end-B')],
      budgets,
      summarize,
      signal: new AbortController().signal,
    });
    const [request] = summarize.mock.calls[0]!;
    expect(request.mode).toBe('isolated');
    expect(request.messages[0]!.content).toMatch(
      /<conversation>.*path="A".*path="B".*end-A.*end-B.*<\/conversation>/s,
    );
  });

  it('四档历史逐步去除图片、旧输出和最小中间组，保留 PTC 事实和用户原文', () => {
    const first = user([
      { type: 'text', text: '首问' },
      { type: 'image', data: 'base64', mimeType: 'image/png' },
    ]);
    const history = [
      first,
      assistant('', 'a'),
      { ...result('a', '旧数据'), details: { ptc: { retainedFacts: ['结论'] } } },
      user('第二问'),
      assistant('', 'b', 'c'),
      result('c'),
      result('b'),
      assistant('完成'),
      user('第三问'),
      assistant('', 'd'),
      result('d'),
      user('/compact now'),
    ];
    const [full, all] = buildCompactionCandidates(history, 5_000);
    expect(full![0]).toMatchObject({
      content: [{ text: '首问' }, { text: '[image omitted during compaction]' }],
    });
    expect(all![2]).toMatchObject({
      content: [{ text: expect.stringMatching(/session_read.*结论/s) }],
      details: { ptc: { retainedFacts: ['结论'] } },
    });
    expect(all!.slice(4, 7)).toEqual([assistant('', 'b', 'c'), result('b'), result('c')]);
    const budget = tokens(all!) - tokens([assistant('完成')]) - 1;
    const [, , mid, min] = buildCompactionCandidates(history, budget);
    expect(mid).toEqual([...all!.slice(0, 4), ...all!.slice(8)]);
    expect(tokens(mid!)).toBeLessThanOrEqual(budget);
    expect(min).toEqual([user('首问'), user('第二问'), user('第三问')]);
    const tiny = buildCompactionCandidates([user('答'.repeat(3_000))], 60)[3]!;
    expect(tokens(tiny)).toBe(60);
  });

  it('最小历史从最新提问向前累计，所有问题共享重建预算', () => {
    const requests = Array.from({ length: 12 }, (_, i) => user(`request-${i} ` + 'x'.repeat(8000)));
    const minimum = buildCompactionCandidates(requests, budgets.rebuildBudget)[3]!;
    expect(tokens(minimum)).toBeLessThanOrEqual(budgets.rebuildBudget);
    expect(minimum).toMatchObject([{ content: expect.stringMatching(/^request-11 /) }]);
    const short = [user('a'.repeat(1400)), user('b'.repeat(1400)), user('c'.repeat(1400))];
    expect(buildCompactionCandidates(short, 800)[3]).toEqual(short.slice(1));
  });

  it('空白无效，八个标题顺序正确才算完整，普通摘要可降级使用', () => {
    const headings = [
      'Goal',
      'Constraints & Preferences',
      'Completed Work',
      'Current State',
      'Blockers',
      'Key Decisions',
      'Pending User Asks',
      'Critical Context & Relevant Files',
    ];
    const exact = headings.map((title) => `## ${title}\n(none)`).join('\n\n');
    expect(validateCheckpointSummary(exact)).toEqual({
      valid: true,
      cleaned: exact,
      schemaStatus: 'exact',
    });
    expect(validateCheckpointSummary(exact.replace('## Goal', '## Goals')).schemaStatus).toBe(
      'soft_fallback',
    );
    expect(validateCheckpointSummary('  进度  ')).toEqual({
      valid: true,
      cleaned: '进度',
      schemaStatus: 'soft_fallback',
    });
    expect(validateCheckpointSummary(' \n ').valid).toBe(false);
  });

  it('连续压缩沿用最近两条用户请求，工具、命令和附录标签不干扰提取', () => {
    const sessionId = 's';
    const ask = '保留\n</dela-context-appendix>';
    const prior = appendHostContextAppendix('摘要', {
      sessionId,
      recentUserRequests: ['最早', ask],
    });
    const requests = extractCarryForwardUserRequests(prior, [
      user('/compact'),
      result('tool'),
      user('📄'.repeat(1_100)),
    ]);
    expect(requests).toEqual([ask, '📄'.repeat(1_000)]);
    const next = appendHostContextAppendix('再次摘要', {
      sessionId,
      recentUserRequests: requests,
      activeTasks: [{ id: 'job-1', kind: 'shell', label: 'build' }],
      loadedSkills: ['editor'],
      ptcStoreKeys: ['item-1'],
    });
    expect(next).toMatch(/job-1.*editor.*item-1.*session_read/s);
    expect(extractCarryForwardUserRequests(next, [])).toEqual(requests);
    expect(extractCarryForwardUserRequests(next, [user('下一步')])).toEqual([
      '📄'.repeat(1_000),
      '下一步',
    ]);
  });

  it('换小窗口后每次摘要请求都装得下旧摘要、附录、最新问题和提示', async () => {
    const summary = appendHostContextAppendix('prior-start' + '旧'.repeat(10000), {
      sessionId: 'old',
      recentUserRequests: ['carry-forward'],
    });
    const summarize = vi
      .fn<Summarize>()
      .mockRejectedValueOnce(new Error('retry'))
      .mockResolvedValue({ text: 'short' });
    await generateCheckpointSummary({
      budgets,
      systemPrompt: 'too long'.repeat(10000),
      customInstructions: 'keep this',
      messages: [
        { role: 'compactionSummary', summary, tokensBefore: 40000, timestamp: 1 },
        user('\\"\n文'.repeat(6000) + 'newest-request'),
      ],
      signal: new AbortController().signal,
      summarize,
    });
    expect(summarize).toHaveBeenCalledTimes(2);
    for (const [request] of summarize.mock.calls) {
      expect(request.mode).toBe('isolated');
      expect(estimateTextTokens(JSON.stringify(request))).toBeLessThanOrEqual(
        budgets.providerInputLimit - request.maxOutputTokens,
      );
      expect(request.messages[0]!.content).toMatch(
        /prior-start.*carry-forward.*newest-request.*keep this/s,
      );
    }
  });

  it('剩余输入连提示都放不下时不把预算补到 512', async () => {
    const summarize = vi.fn<Summarize>().mockResolvedValue({ text: 'unexpected' });
    await expect(
      generateCheckpointSummary({
        budgets: { ...budgets, providerInputLimit: budgets.summaryBudget + 100 },
        messages: [user('latest')],
        signal: new AbortController().signal,
        summarize,
      }),
    ).rejects.toThrow('budget');
    expect(summarize).not.toHaveBeenCalled();
  });

  it('8K 窗口遇到密集数字溢出时，最后按完整请求字符数保留旧摘要首尾和最新问题', async () => {
    const summary = 'prior-start\n' + '1,'.repeat(5_000) + 'prior-end';
    const summarize = vi.fn<Summarize>(async (request) => {
      const chars = Array.from(JSON.stringify(request)).length;
      if (chars + request.maxOutputTokens > budgets.providerInputLimit)
        throw new Error('context overflow');
      return { text: 'recovered' };
    });
    const result = await generateCheckpointSummary({
      budgets,
      messages: [
        { role: 'compactionSummary', summary, tokensBefore: 10_000, timestamp: 1 },
        user('1,'.repeat(5_000) + 'latest'),
      ],
      customInstructions: 'keep IDs',
      signal: new AbortController().signal,
      summarize,
    });
    expect(result).toMatchObject({ mode: 'isolated', summary: 'recovered' });
    expect(summarize.mock.calls.length).toBeGreaterThan(1);
    expect(summarize.mock.calls.at(-1)![0].messages[0]!.content).toMatch(
      /prior-start.*prior-end.*latest.*keep IDs/s,
    );
  });

  it('复用当前提示和工具，遇到工具调用、溢出或空摘要后用独立请求逐档缩短', async () => {
    const messages = [
      user('起点'),
      assistant('', 'a'),
      result('a', '旧输出'),
      user('中段'),
      assistant('长'.repeat(2_000)),
      user('终点'),
      assistant('结束'),
    ];
    const tools = [{ name: 'read', description: 'read', parameters: {} }];
    const summarize = vi
      .fn<Summarize>()
      .mockResolvedValueOnce(assistant('未完成', 'bad'))
      .mockRejectedValueOnce(new Error('context overflow'))
      .mockResolvedValueOnce({ text: '' })
      .mockRejectedValueOnce(new Error('overflow'))
      .mockResolvedValueOnce({ text: '最后的摘要' });
    const signal = new AbortController().signal;
    expect(
      await generateCheckpointSummary({
        messages,
        systemPrompt: 'system',
        tools,
        budgets,
        signal,
        summarize,
      }),
    ).toMatchObject({ mode: 'isolated', summary: '最后的摘要' });
    const requests = summarize.mock.calls.map(([request]) => request);
    expect(requests.map((request) => request.mode)).toEqual([
      'shared_prefix',
      'isolated',
      'isolated',
      'isolated',
      'isolated',
    ]);
    expect(requests[0]).toMatchObject({
      systemPrompt: 'system',
      tools,
      maxOutputTokens: budgets.summaryBudget,
    });
    expect(requests[0]!.messages.at(-1)).toMatchObject({
      role: 'user',
      content: expect.stringContaining('Do not call tools'),
    });
    expect(requests[1]!.tools).toBeUndefined();
    expect(JSON.stringify(requests[1]!.messages)).toContain('旧输出');
    expect(JSON.stringify(requests[2]!.messages)).toContain('session_read');
    expect(JSON.stringify(requests[3]!.messages)).not.toContain('长长长');
    expect(JSON.stringify(requests[4]!.messages)).not.toContain('结束');
  });
});
