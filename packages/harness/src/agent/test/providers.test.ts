import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostPorts } from '@dela-agent/platform/ports';
import { configFilePath } from '@dela-agent/platform/config-files';
import { deleteLlmProvider, loadLlmConfig } from '../llm-config';
import {
  listLlmProviders,
  saveLlmProvider,
  setLlmProviderEnabled,
  usableLlmProviders,
  verifyLlm,
  verifyLlmModel,
} from '../providers';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

vi.mock('../pi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pi')>()),
  llmCatalog: vi.fn(async () => [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com',
      models: [
        {
          id: 'deepseek-v4-pro',
          name: 'DeepSeek V4 Pro',
          contextWindow: 1000000,
          maxOutputTokens: 384000,
          vision: false,
          effortLevels: ['none', 'low', 'high', 'max'],
        },
      ],
    },
  ]),
}));

const configPath = configFilePath('config.json');
const stored = () => loadLlmConfig().providers;

beforeEach(() => rmSync(configPath, { force: true }));

afterEach(() => vi.unstubAllGlobals());

it('detects actual model output over the same streaming API as chat', async () => {
  const server = await MockOpenAiServer.start();
  try {
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('OK'), mockFrames.finishFrame('stop')],
    });
    expect(
      await verifyLlmModel({ baseUrl: server.baseUrl, apiKey: 'test-only', model: 'test-model' }),
    ).toEqual({ ok: true, message: '模型可用' });
    expect(server.requests[0]?.url).toBe('/v1/chat/completions');
    expect(server.requests[0]?.body).toMatchObject({
      model: 'test-model',
      max_completion_tokens: 256,
    });
    server.enqueue({
      kind: 'status',
      status: 403,
      json: { error: { message: 'private-upstream-message' } },
    });
    const failure = await verifyLlmModel({
      baseUrl: server.baseUrl,
      apiKey: 'test-only',
      model: 'forbidden',
    });
    expect(failure).toEqual({ ok: false, message: '模型检测失败（HTTP 403）' });
  } finally {
    await server.close();
  }
});

it('requires an explicit key before probing a model on another origin', async () => {
  const created = await saveLlmProvider(input);
  const fetcher = vi.fn().mockRejectedValue(new TypeError('network'));
  vi.stubGlobal('fetch', fetcher);
  const result = await verifyLlmModel({
    id: created.id,
    baseUrl: 'https://other.example',
    model: 'deepseek-v4-pro',
  });
  expect(result.ok).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
  await expect(
    saveLlmProvider({ ...input, baseUrl: 'https://other.example', id: created.id, apiKey: '' }),
  ).rejects.toThrow('重新填写');
  expect(stored()[0]?.baseUrl).toBe(input.baseUrl);
});

const input = {
  name: 'DeepSeek',
  baseUrl: 'https://api.deepseek.com',
  apiKey: 'test-only',
  models: ['deepseek-v4-pro', 'deepseek-flash'],
  piProvider: null,
};

describe('LLM provider config', () => {
  it('takes the address and effort levels of a built-in vendor from the Pi catalog', async () => {
    const view = await saveLlmProvider({
      name: 'DeepSeek',
      apiKey: 'test-only',
      models: ['deepseek-v4-pro'],
      piProvider: 'deepseek',
    });
    expect(view.baseUrl).toBe('https://api.deepseek.com');
    expect(view.modelConfigs?.['deepseek-v4-pro']).toEqual({
      effortLevels: ['none', 'low', 'high', 'max'],
      effort: 'high',
    });
    await expect(
      saveLlmProvider({ ...input, models: ['deepseek-chat'], piProvider: 'deepseek' }),
    ).rejects.toThrow('deepseek-chat');
  });

  it('lets a built-in vendor model override its limits, checked against the catalog values', async () => {
    const builtin = {
      name: 'DeepSeek',
      apiKey: 'test-only',
      models: ['deepseek-v4-pro'],
      piProvider: 'deepseek',
    };
    const view = await saveLlmProvider({
      ...builtin,
      modelConfigs: { 'deepseek-v4-pro': { maxOutputTokens: 500000 } },
    });
    expect(view.modelConfigs?.['deepseek-v4-pro']).toMatchObject({ maxOutputTokens: 500000 });
    await expect(
      saveLlmProvider({
        ...builtin,
        modelConfigs: { 'deepseek-v4-pro': { contextWindow: 200000 } },
      }),
    ).rejects.toThrow('最大输出（384000）必须小于上下文窗口（200000）');
  });

  it('rejects invalid model limits and settings for models outside the list', async () => {
    await expect(
      saveLlmProvider({
        ...input,
        modelConfigs: { 'deepseek-v4-pro': { maxOutputTokens: 512000 } },
      }),
    ).rejects.toThrow();
    await expect(
      saveLlmProvider({ ...input, modelConfigs: { 'deepseek-v4-pro': { contextWindow: 8192 } } }),
    ).rejects.toThrow();
    await expect(
      saveLlmProvider({ ...input, modelConfigs: { 'deepseek-v4-pro': { contextWindow: -1 } } }),
    ).rejects.toThrow();
    await expect(
      saveLlmProvider({
        ...input,
        modelConfigs: { 'deepseek-v4-pro': { contextWindow: 1000, maxOutputTokens: 2000 } },
      }),
    ).rejects.toThrow();
    await expect(
      saveLlmProvider({ ...input, modelConfigs: { unknown: { contextWindow: 1000000 } } }),
    ).rejects.toThrow('模型配置必须属于模型列表');
  });

  it('keeps entries and fields written by other tools when saving its own provider', async () => {
    const magpie = { name: 'Magpie', baseUrl: 'http://127.0.0.1:3425/v1', apiKey: 'm', models: {} };
    writeFileSync(configPath, JSON.stringify({ providers: { magpie }, theme: 'x' }));
    const created = await saveLlmProvider(input);
    const file = JSON.parse(readFileSync(configPath, 'utf8'));
    file.providers[created.id].note = 'mine';
    writeFileSync(configPath, JSON.stringify(file));
    setLlmProviderEnabled(created.id, false);
    const saved = JSON.parse(readFileSync(configPath, 'utf8'));
    expect(saved.theme).toBe('x');
    expect(saved.providers.magpie).toEqual(magpie);
    expect(saved.providers[created.id]).toMatchObject({ note: 'mine', enabled: false });
    expect(listLlmProviders().map(({ id }) => id)).toEqual(['magpie', created.id]);
  });

  it('refuses to overwrite a config file the user broke', async () => {
    writeFileSync(configPath, '{ broken');
    await expect(saveLlmProvider(input)).rejects.toThrow('不是有效的 JSON');
    expect(readFileSync(configPath, 'utf8')).toBe('{ broken');
  });

  it('names a new provider after its domain, numbering duplicates, and returns the masked view', async () => {
    const view = await saveLlmProvider(input);
    expect((await saveLlmProvider(input)).id).toBe('deepseek-2');
    expect(view).toEqual({
      id: 'deepseek',
      name: input.name,
      baseUrl: input.baseUrl,
      models: input.models,
      piProvider: null,
      enabled: true,
    });
    expect('apiKey' in view).toBe(false);
    expect(stored()[0]!.apiKey).toBe('test-only');
  });

  it('keeps the stored key when editing with an empty apiKey', async () => {
    const created = await saveLlmProvider(input);
    await saveLlmProvider({ ...input, id: created.id, apiKey: '', name: 'DeepSeek 备用' });
    expect(stored()[0]!.apiKey).toBe('test-only');
    expect(stored()[0]!.name).toBe('DeepSeek 备用');
  });

  it('offers only enabled providers with a key to sessions, keeping disabled ones configured', async () => {
    const created = await saveLlmProvider(input);
    setLlmProviderEnabled(created.id, false);
    expect(usableLlmProviders()).toEqual([]);
    expect(listLlmProviders()[0]!.enabled).toBe(false);
    setLlmProviderEnabled(created.id, true);
    expect(usableLlmProviders().map(({ id }) => id)).toEqual([created.id]);
    expect(() => setLlmProviderEnabled('00000000-0000-4000-8000-000000000000', true)).toThrow();
    deleteLlmProvider(created.id);
    expect(stored()).toHaveLength(0);
  });
});

describe('verifyLlm', () => {
  const verifyInput = { baseUrl: 'https://api.deepseek.com', apiKey: 'test-only' };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  it('reuses the stored key for discovery only on the saved origin', async () => {
    const created = await saveLlmProvider(input);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ data: [] }))
      .mockResolvedValueOnce(json({ data: [] }));
    vi.stubGlobal('fetch', fetcher);
    const result = await verifyLlm({ id: created.id, baseUrl: input.baseUrl });
    expect(result).toEqual({
      ok: true,
      message: '连接成功',
      models: [],
      baseUrl: `${input.baseUrl}/v1`,
    });
    expect(fetcher.mock.calls[0]![1]!.headers).toEqual({ Authorization: 'Bearer test-only' });
    fetcher.mockClear();
    const elsewhere = await verifyLlm({ id: created.id, baseUrl: 'https://gateway.internal/v1' });
    expect(elsewhere.ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('allows verification at a new endpoint with an explicit key', async () => {
    const created = await saveLlmProvider(input);
    const fetcher = vi.fn().mockResolvedValue(json({ data: [] }));
    vi.stubGlobal('fetch', fetcher);
    expect(
      (
        await verifyLlm({
          id: created.id,
          baseUrl: 'https://other.example',
          apiKey: 'new-test-key',
        })
      ).ok,
    ).toBe(true);
    expect(fetcher.mock.calls[0]![1]!.headers).toEqual({ Authorization: 'Bearer new-test-key' });
  });

  it('reports invalid keys on 401 without trying other candidates', async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ error: {} }, 401));
    vi.stubGlobal('fetch', fetcher);
    const result = await verifyLlm(verifyInput);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('401');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]![1]!.headers).toEqual({ Authorization: 'Bearer test-only' });
  });

  it('falls back to {base}/models when /v1/models is missing', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ error: {} }, 404))
      .mockResolvedValueOnce(json({ data: [{ id: 'deepseek-chat' }] }));
    vi.stubGlobal('fetch', fetcher);
    const result = await verifyLlm(verifyInput);
    expect(result).toEqual({
      ok: true,
      message: '连接成功，发现 1 个模型',
      models: ['deepseek-chat'],
    });
    expect(fetcher.mock.calls[1]![0]).toBe('https://api.deepseek.com/models');
  });

  it('corrects a bare origin to the versioned root that actually serves the API', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ data: [{ id: 'mimo-v2.6-flash' }] })));
    expect(
      await verifyLlm({ baseUrl: 'http://192.168.60.110:13000/', apiKey: 'test-only' }),
    ).toEqual({
      ok: true,
      message: '连接成功，发现 1 个模型',
      models: ['mimo-v2.6-flash'],
      baseUrl: 'http://192.168.60.110:13000/v1',
    });
  });

  it('does not read a gateway HTML page as an empty model list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><title>New API</title>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    );
    const result = await verifyLlm(verifyInput);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('/v1');
  });
});

it('迁移旧密钥前验证写入结果，地址变更时单独停用并允许重新填写', async () => {
  const legacy = JSON.stringify({
    providers: {
      school: {
        name: 'school',
        baseUrl: 'https://school.invalid',
        apiKey: 'test-only',
        models: {},
      },
    },
  });
  writeFileSync(configPath, legacy);
  expect(stored()[0]?.apiKey).toBe('test-only');
  const read = vi.spyOn(hostPorts().configSecrets!, 'read').mockReturnValueOnce(null);
  expect(() => setLlmProviderEnabled('school', false)).toThrow('读回');
  read.mockRestore();
  expect(readFileSync(configPath, 'utf8')).toBe(legacy);
  setLlmProviderEnabled('school', false);
  const text = readFileSync(configPath, 'utf8');
  expect(text).not.toContain('test-only');
  expect(stored()[0]?.apiKey).toBe('test-only');
  writeFileSync(configPath, text.replace('school.invalid', 'other.invalid'));
  expect(stored()[0]).toMatchObject({ apiKey: '', enabled: false });
  expect(() => setLlmProviderEnabled('school', true)).toThrow('密钥');
  await saveLlmProvider({
    name: 'other',
    baseUrl: 'https://ok.invalid',
    apiKey: 'second',
    models: ['m'],
  });
  expect(usableLlmProviders().map((item) => item.name)).toEqual(['other']);
  await saveLlmProvider({
    id: 'school',
    name: 'school',
    baseUrl: 'https://other.invalid',
    apiKey: 'fresh',
    models: ['m'],
  });
  expect(stored()[0]?.apiKey).toBe('fresh');
});
