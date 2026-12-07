import { mkdtemp, readFile, rm, writeFile, utimes } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { WebContents } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  campus: {},
  chunks: [] as Buffer[],
  confirmed: 0,
  fail: false,
  loginRequired: false,
  metadata: undefined as { localModificationTime?: string } | undefined,
}));
vi.mock('../../campus', () => ({
  getCampusSession: async () => fixture.campus,
  flushCampusSession: async () => {},
  createCampusLoginWindow: () => {
    throw new Error('Unexpected login window');
  },
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    net: {
      request(options: { url: string; method: string; credentials: string; session?: object }) {
        const request = new EventEmitter();
        const headers: Record<string, string> = {};
        return Object.assign(request, {
          abort() {},
          setHeader(name: string, value: string) {
            headers[name] = value;
          },
          end(body?: Buffer) {
            queueMicrotask(() => {
              const url = new URL(options.url);
              if (url.hostname === 'pan.sjtu.edu.cn') {
                expect(options.credentials).toBe('include');
                expect(options.session).toBe(fixture.campus);
              } else {
                expect(url.hostname).toBe('storage.example.test');
                expect(options.credentials).toBe('omit');
                expect(options.session).toBeUndefined();
                expect(headers.Cookie).toBeUndefined();
                expect(headers.Host).toBeUndefined();
              }
              let data: object = {};
              let statusCode = 200;
              if (url.pathname.includes('sso-login-redirect') && !fixture.loginRequired) {
                request.emit('redirect', 302, 'GET', 'https://pan.sjtu.edu.cn/?code=fixture-code');
                return;
              }
              if (url.pathname.includes('verify-account-login'))
                data = { userToken: 'fixture-user-token' };
              else if (url.pathname.includes('/personal'))
                data = {
                  accessToken: 'fixture-access-token',
                  libraryId: 'library',
                  spaceId: 'space',
                };
              else if (fixture.fail) statusCode = 403;
              else if (url.searchParams.has('multipart')) {
                expect(options.method).toBe('POST');
                const bodyValue = JSON.parse(body!.toString()) as { partNumberRange: number[] };
                data = {
                  confirmKey: 'confirm',
                  uploadId: 'upload',
                  domain: 'storage.example.test',
                  path: '/object',
                  parts: Object.fromEntries(
                    bodyValue.partNumberRange.map((part) => [
                      part,
                      {
                        headers: {
                          Authorization: 'fixture-signature',
                          Cookie: 'do-not-forward',
                          Host: 'storage.example.test',
                        },
                      },
                    ]),
                  ),
                };
                statusCode = 201;
              } else if (url.hostname === 'storage.example.test') {
                expect(options.method).toBe('PUT');
                expect(headers.Authorization).toBe('fixture-signature');
                fixture.chunks.push(Buffer.from(body!));
              } else if (url.searchParams.has('confirm')) {
                fixture.confirmed++;
                fixture.metadata = body ? JSON.parse(body.toString()) : undefined;
                statusCode = 204;
              } else if (url.pathname.includes('/file/')) {
                request.emit(
                  'redirect',
                  302,
                  'GET',
                  'https://storage.example.test/download?signature=fixture-signature',
                );
                return;
              }
              const response = Object.assign(new EventEmitter(), { statusCode });
              request.emit('response', response);
              if (statusCode !== 204) response.emit('data', Buffer.from(JSON.stringify(data)));
              response.emit('end');
            });
          },
        });
      },
      async fetch(_url: string, options: { credentials: string; redirect: string }) {
        expect(options.credentials).toBe('omit');
        expect(options.redirect).toBe('error');
        return new Response(new Uint8Array(Buffer.concat(fixture.chunks)));
      },
    },
  };
});
import { connectPan } from './api';

let temporary: string;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'dela-pan-api-test-'));
  fixture.chunks = [];
  fixture.confirmed = 0;
  fixture.fail = false;
  fixture.loginRequired = false;
  fixture.metadata = undefined;
});
afterEach(async () => {
  await rm(temporary, { recursive: true, force: true });
});

it('uploads in bounded chunks and streams the signed download without campus credentials', async () => {
  const client = await connectPan({} as WebContents, new AbortController().signal);
  const source = Buffer.alloc(4 * 1024 * 1024 + 31, 'a');
  const hash = createHash('sha256').update(source).digest('hex');
  await client.upload('Dela/test.txt', source, hash);
  expect(fixture.chunks.map((chunk) => chunk.length)).toEqual([4 * 1024 * 1024, 31]);
  expect(fixture.confirmed).toBe(1);
  const destination = join(temporary, 'download.txt');
  expect(await client.download('Dela/test.txt', destination)).toBe(hash);
  expect((await readFile(destination)).equals(source)).toBe(true);
});

it('does not confirm changed content and reports expired authentication without exposing tokens', async () => {
  const abort = new AbortController();
  const client = await connectPan({} as WebContents, abort.signal);
  await expect(
    client.upload('Dela/test.txt', Buffer.from('changed'), 'wrong-hash'),
  ).rejects.toThrow('本地文件发生变化');
  expect(fixture.confirmed).toBe(0);
  fixture.fail = true;
  await expect(client.list('Dela')).rejects.toThrow('云盘登录已失效');
  abort.abort();
  await expect(client.list('Dela')).rejects.toThrow();
});

it('asks for manual login during startup instead of opening a login window', async () => {
  fixture.loginRequired = true;
  await expect(connectPan({} as WebContents, new AbortController().signal, false)).rejects.toThrow(
    '请手动拉取并登录',
  );
});

it('preserves the source modification time in the cloud upload metadata', async () => {
  const client = await connectPan({} as WebContents, new AbortController().signal);
  const source = join(temporary, 'source.txt');
  await writeFile(source, 'content');
  const savedAt = new Date('2026-12-01T12:00:00.123Z');
  await utimes(source, savedAt, savedAt);
  await client.upload(
    'Dela/test.txt',
    source,
    createHash('sha256').update('content').digest('hex'),
  );
  expect(fixture.metadata).toEqual({ localModificationTime: savedAt.toISOString() });
});
