import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { manifest } from '@dela-agent/sdk/manifest';
import { appBrowser } from '../browser';

const vault = vi.hoisted(() => ({
  readCredential: vi.fn(),
  writeCredential: vi.fn(),
  removeCredential: vi.fn(),
}));
const fromPartition = vi.hoisted(() => vi.fn());
vi.mock('@dela-agent/platform/data/credentials', () => vault);
vi.mock('electron', () => ({ session: { fromPartition } }));

it('checks the declared origin before opening the vault and discards cookie reads that finish after logout', async () => {
  const app = manifest.parse({
    id: 'demo.library',
    name: '示例',
    version: '1.0.0',
    apiVersion: 1,
    runtime: { location: 'local', entry: 'dist/server.cjs' },
    contributes: { views: [{ id: 'home', title: '示例', entry: 'dist/index.html' }] },
    permissions: ['browser.session'],
    browserOrigins: ['https://login.example.org'],
  });
  const browser = appBrowser(
    {
      id: app.id,
      publisher: 'a'.repeat(64),
      revision: 'b'.repeat(64),
      manifest: app,
      directory: '.',
      files: new Set(),
      enabled: true,
      agent: false,
      grants: app.permissions,
      signal: new AbortController().signal,
    },
    async () => false,
  );
  await expect(
    browser.call('browser.request', { url: 'https://login.example.org.invalid/' }),
  ).rejects.toThrow();
  expect(vault.readCredential).not.toHaveBeenCalled();
  let finish!: (values: unknown[]) => void;
  const snapshot = new Promise<unknown[]>((resolve) => {
    finish = resolve;
  });
  const cookies = Object.assign(new EventEmitter(), { get: vi.fn(() => snapshot) });
  const clearStorageData = vi.fn(async () => {});
  fromPartition.mockReturnValueOnce({
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    on: vi.fn(),
    cookies,
    clearStorageData,
  });
  await browser.get();
  cookies.emit('changed');
  expect(cookies.get).toHaveBeenCalledOnce();
  await browser.call('browser.clear', undefined);
  expect(clearStorageData).toHaveBeenCalledOnce();
  expect(vault.removeCredential).toHaveBeenCalledOnce();
  finish([{ domain: 'login.example.org', name: 'session', value: 'expired' }]);
  await snapshot;
  expect(vault.writeCredential).not.toHaveBeenCalled();
});
