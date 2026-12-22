import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { ZipFile } from 'yazl';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AppHost, inspectPackage, type ActiveApp } from '@dela-agent/app-host';
import { manifest } from '@dela-agent/sdk/manifest';
import { signature, signaturePath } from '@dela-agent/sdk/signing';
import { appSkillDirectories } from '@dela-agent/harness/skills';
import { hostPorts } from '@dela-agent/platform/ports';
import { activate } from '../runtime';
import { connections, registerAppConnection } from '../access';
import { appFiles } from '../files';
import { Page } from '../pages';

const dialogs = vi.hoisted(() => ({ showSaveDialog: vi.fn(), showOpenDialog: vi.fn() }));
vi.mock('electron', () => ({ dialog: dialogs }));
const id = 'demo.player';
const base = { id, name: '视频演示', version: '1.0.0', apiVersion: 1 };
const view = { id: 'main', title: '视频演示', entry: 'dist/index.html' };
const permission = 'connections:demo.source/video.read';
const source = {
  ...base,
  contributes: { views: [view], primaryNavigation: { view: 'main' }, skills: ['skills/video'] },
  permissions: [permission, 'workspace.export'],
};
function profile() {
  const dir = mkdtempSync(join(tmpdir(), 'dela-app-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  vi.spyOn(hostPorts().paths, 'userData').mockReturnValue(dir);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  return dir;
}
const key = () => generateKeyPairSync('ed25519').privateKey;
const publisher = key();
async function bundle(
  dir: string,
  description: unknown = source,
  options: { key?: ReturnType<typeof key>; tamper?: boolean; extra?: string } = {},
) {
  const files = new Map([
    ['dela.app.json', Buffer.from(JSON.stringify(description))],
    [view.entry, Buffer.from('<!doctype html><p>视频演示</p>')],
    [
      'skills/video/SKILL.md',
      Buffer.from('---\nname: video\ndescription: Video\n---\nRead the transcript.'),
    ],
  ]);
  if (options.extra) files.set(options.extra, Buffer.from('additional file'));
  const proof = signature(files, options.key ?? publisher);
  if (options.tamper) files.set(view.entry, Buffer.from('replaced'));
  const zip = new ZipFile();
  for (const [name, value] of files) zip.addBuffer(value, name);
  zip.addBuffer(proof, signaturePath);
  const data = buffer(zip.outputStream);
  zip.end();
  const path = join(dir, randomUUID() + '.delaapp');
  writeFileSync(path, await data);
  return inspectPackage(path);
}

it('supports a standalone skill, MCP or view, and rejects undeclared navigation and unsafe paths', async () => {
  const dir = profile();
  for (const contributes of [
    { views: [view] },
    { skills: ['skills/video'] },
    { mcpServers: [{ id: 'video', url: 'https://app.dela.invalid/mcp' }] },
  ]) {
    expect(manifest.parse({ ...base, contributes }).id).toBe(id);
  }
  expect(() =>
    manifest.parse({
      ...source,
      contributes: { skills: ['skills/video'], primaryNavigation: { view: 'main' } },
    }),
  ).toThrow();
  expect(() =>
    manifest.parse({
      ...source,
      contributes: { views: [{ ...view, entry: 'dist/../index.html' }] },
    }),
  ).toThrow();
  await expect(bundle(dir, { ...source, apiVersion: 2 })).rejects.toThrow();
  await expect(bundle(dir, source, { tamper: true })).rejects.toThrow();
  await expect(bundle(dir, source, { extra: 'dist/INDEX.html' })).rejects.toThrow();
});

it('preserves revocations, validates publisher, reloads, rolls back and rejects tampered installed files', async () => {
  const dir = profile();
  const attached: ActiveApp[] = [];
  const start = (app: ActiveApp) => {
    attached.push(app);
    return () => {};
  };
  const host = new AppHost(dir, start);
  const original = await bundle(dir);
  host.install(original);
  host.grant(id, permission, false);
  expect(attached[0]?.signal.aborted).toBe(true);
  const replacement = await bundle(dir, { ...source, version: '2.0.0' });
  host.install(replacement);
  expect(host.get(id).grants).not.toContain(permission);
  const foreign = await bundle(dir, source, { key: key() });
  expect(() => host.install(foreign)).toThrow();
  expect(host.get(id).revision).toBe(replacement.revision);
  host.close();
  const next = new AppHost(dir, start);
  next.load(() => {
    throw new Error('invalid catalog');
  });
  next.rollback(id);
  expect(next.get(id).revision).toBe(original.revision);
  expect(next.get(id).grants).not.toContain(permission);
  next.grant(id, permission, true);
  expect(attached.at(-1)?.grants).toContain(permission);
  expect(attached.at(-1)?.signal.aborted).toBe(false);
  next.close();
  writeFileSync(join(next.get(id).directory, view.entry), 'replaced');
  const broken = new AppHost(dir, start);
  const fail = vi.fn();
  broken.load(fail);
  expect(fail).toHaveBeenCalledWith(id);
  expect(broken.list()).toHaveLength(0);
});

it('isolates account data and references, and revokes the old page, media and skills together', async () => {
  const dir = profile();
  const pkg = await bundle(dir);
  let account = 'A';
  registerAppConnection('demo.source/video.read', {
    publisher: pkg.publisher,
    account: async () => account,
    call: async () => null,
  });
  onTestFinished(() => {
    connections.delete('demo.source/video.read');
  });
  let running: ReturnType<typeof activate>;
  const host = new AppHost(dir, (app) => {
    running = activate(
      app,
      async () => false,
      () => host.setEnabled(id, true),
    );
    return running.dispose;
  });
  onTestFinished(() => host.close());
  host.install(pkg);
  const app = running!;
  const target = { id, view: 'main' };
  const info = await app.open(target);
  expect(appSkillDirectories()).toHaveLength(1);
  await app.request('storage.set', { key: 'progress', value: 50 });
  await expect(app.request('secrets.get', { key: 'other' })).rejects.toThrow();
  const url = String(
    await app.request('workbench.link', { view: 'main', params: { videoId: 11 } }),
  );
  const link = url.split('/').at(-1)!;
  expect(url).not.toContain('videoId');
  expect((await app.open({ ...target, link })).params).toEqual({ videoId: 11 });
  const page = app.page()!;
  const resource = page.issue(async () => new Response('movie'));
  const get = (url: string) => page.serve(new Request(url), new URL(url));
  expect((await get(info.url)).status).toBe(404);
  expect((await get(resource)).status).toBe(200);
  account = 'B';
  await expect(app.open({ ...target, link })).rejects.toThrow('账号');
  await expect(running!.open({ ...target, link })).rejects.toThrow('账号');
  expect(await running!.request('storage.get', { key: 'progress' })).toBeNull();
  expect((await get(resource)).status).toBe(404);
  await expect(app.request('storage.get', { key: 'progress' })).rejects.toThrow();
  await running!.request('storage.set', { key: 'progress', value: 20 });
  account = 'A';
  await expect(running!.request('storage.get', { key: 'progress' })).rejects.toThrow('账号');
  expect(await running!.request('storage.get', { key: 'progress' })).toBe(50);
  host.setAgent(id, false);
  expect(appSkillDirectories()).toHaveLength(0);
  expect((await running!.open(target)).app.id).toBe(id);
  host.uninstall(id);
  expect(host.list()).toHaveLength(0);
});

it('serves only signed assets and saves only new files chosen by the user', async () => {
  const dir = profile();
  let active: ActiveApp;
  const host = new AppHost(dir, (app) => {
    active = app;
    return () => {};
  });
  host.install(await bundle(dir));
  const page = new Page(active!, view.entry, null);
  const get = (path: string) => page.serve(new Request(page.url + path), new URL(page.url + path));
  const document = await get(view.entry);
  expect(document.headers.get('content-security-policy')).toContain('sandbox allow-scripts');
  expect((await get('skills/video/SKILL.md')).status).toBe(404);
  const files = appFiles(
    active!,
    () => async () => new Response(null, { status: 404 }),
    () => {},
  );
  const filePath = join(dir, 'lecture.txt');
  dialogs.showSaveDialog.mockResolvedValue({ filePath });
  const doc = { name: 'lecture.txt', text: 'saved transcript' };
  await files('workspace.exportFile', doc);
  await expect(files('workspace.exportFile', { ...doc, text: 'changed' })).rejects.toThrow();
  expect(readFileSync(filePath, 'utf8')).toBe(doc.text);
  await expect(
    files('workspace.exportFiles', [{ ...doc, name: '../outside.txt' }]),
  ).rejects.toThrow();
  host.close();
  await expect(files('workspace.exportFile', doc)).rejects.toThrow();
});
