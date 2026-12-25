import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { validateToolArguments, type Tool, type ToolCall } from '@earendil-works/pi-ai';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { ZipFile } from 'yazl';
import { z } from 'zod';
import { provideTestHostPorts } from '../../test/host-mock';
import { createDocumentReader, documentInputSchema } from '../documents';
import { registerResourceResolver, resourceAddressSchema } from '../resources';

vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }));

const root = mkdtempSync(join(tmpdir(), 'dela-documents-test-'));
const file = join(root, '课件 1.pdf');
const download = vi.fn(() => file);
const fetch = vi.fn<typeof globalThis.fetch>();
const ref = { type: 'fixture', id: 1 };
registerResourceResolver('fixture', {
  schema: z.strictObject({ type: z.literal('fixture'), id: z.number() }),
  description: 'Temporary file',
  read: vi.fn(),
  withFile: async (_, consume) => consume(download()),
});
registerResourceResolver('page', {
  schema: z.strictObject({ type: z.literal('page'), id: z.number() }),
  description: 'Page',
  read: vi.fn(),
});
beforeEach(() => {
  fetch.mockReset();
  download.mockClear();
  provideTestHostPorts({
    paths: { temp: () => root },
    secrets: { read: () => 'test', write: vi.fn(), remove: vi.fn() },
    network: { fetch },
  });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

it('要求提供路径或文件引用之一，普通页面只可作为资源读取', () => {
  const page = { type: 'page', id: 1 };
  expect(resourceAddressSchema.parse(page)).toEqual(page);
  const tool = {
    name: 'read_document',
    description: '',
    parameters: z.toJSONSchema(documentInputSchema, { io: 'input' }) as Tool['parameters'],
  };
  const validate = (input: ToolCall['arguments']) =>
    validateToolArguments(tool, {
      type: 'toolCall',
      name: tool.name,
      id: 'call',
      arguments: input,
    });
  expect(validate({ path: '资料.pdf' })).toEqual({ path: '资料.pdf' });
  expect(validate({ ref })).toEqual({ ref });
  expect(() => validate({ ref: page })).toThrow();
  expect(() => validate({ ref: { type: 'fixture' } })).toThrow();
  for (const input of [
    {},
    { ref: {} },
    { ref: page },
    { path: file, ref },
    { path: file, offset: -1 },
  ])
    expect(documentInputSchema.safeParse(input).success).toBe(false);
});

it('相对路径、文件 URL 和临时附件共用内容缓存，续读无需重新获取附件', async () => {
  writeFileSync(file, '%PDF-1.7\n%%EOF');
  const markdown = '正文'.repeat(11000);
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from(markdown), 'full.md');
  zip.end();
  fetch
    .mockResolvedValueOnce(
      Response.json({ code: 0, data: { batch_id: 'test', file_urls: ['upload'] } }),
    )
    .mockResolvedValueOnce(new Response())
    .mockResolvedValueOnce(
      Response.json({
        code: 0,
        data: { extract_result: [{ state: 'done', full_zip_url: 'result' }] },
      }),
    )
    .mockResolvedValueOnce(new Response(new Uint8Array(await buffer(zip.outputStream))));
  const read = createDocumentReader();
  const first = await read({ path: '课件 1.pdf' }, root);
  expect(first.nextOffset).toBeGreaterThan(0);
  expect(await read({ path: '@课件 1.pdf' }, root)).toEqual(first);
  expect(await read({ path: pathToFileURL(file).href }, root)).toEqual(first);
  expect(await read({ ref }, root)).toEqual(first);
  const last = await read({ ref, offset: first.nextOffset }, root);
  expect(first.text + last.text).toBe(markdown);
  expect(last.nextOffset).toBeNull();
  expect(download).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(4);
  writeFileSync(file, '已替换为文本');
  await expect(read({ ref }, root)).rejects.toThrow();
  expect(download).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('伪装成 PDF 的文本和目录在申请上传地址之前被拒绝', async () => {
  writeFileSync(file, 'private text');
  const read = createDocumentReader();
  await expect(read({ path: file }, root)).rejects.toThrow();
  await expect(read({ path: root }, root)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});
