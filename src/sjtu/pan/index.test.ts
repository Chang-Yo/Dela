import { beforeEach, expect, it, vi } from 'vitest';
import type { ModuleDefinition } from '../../app/module';
import type { PanResult, PanState } from './contract';

const fixture = vi.hoisted(() => ({
  project: {
    id: '63f299d5-c22e-45b0-84ee-9847b889157b',
    name: 'Golang Learning',
    path: '/test/project',
  },
  settings: new Map<string, string>(),
  connect: vi.fn(async () => ({})),
  sync: vi.fn(async () => {}),
}));
vi.mock('../../modules/workspace', () => ({
  workspaceProjects: { local: () => [fixture.project] },
}));
vi.mock('./main/api', () => ({ connectPan: fixture.connect }));
vi.mock('./main/sync', () => ({ synchronize: fixture.sync }));
vi.mock('../../modules/settings', () => ({
  readSetting: (key: string) => fixture.settings.get(key),
  writeSetting: (key: string, value: string) => fixture.settings.set(key, value),
  registerSettingsSearch: () => {},
}));
let panModule: ModuleDefinition;
const call = (name: string, input: unknown) => panModule.ipc!.call(name, input);
const state = async () => (await call('state', undefined)) as PanState;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  fixture.settings.clear();
  panModule = (await import('./index')).panModule;
  panModule.start!();
  const { provideTestHostPorts } = await import('../../core/test/host-mock');
  provideTestHostPorts({ workspaceClient: () => ({}) });
  await call('dismissResult', undefined);
});

it.each([false, true])(
  'starts upload only after its in-app confirmation accepts=%s',
  async (accept) => {
    const pending = call('upload', fixture.project.id) as Promise<PanResult>;
    await vi.waitFor(async () => expect((await state()).confirmation).not.toBeNull());
    const confirmation = (await state()).confirmation!;
    expect(fixture.connect).not.toHaveBeenCalled();
    expect(() =>
      call('confirmUpload', { confirmationId: crypto.randomUUID(), accept: true }),
    ).toThrow();
    await call('confirmUpload', { confirmationId: confirmation.id, accept });
    const result = await pending;
    expect(fixture.connect).toHaveBeenCalledTimes(accept ? 1 : 0);
    expect(fixture.sync).toHaveBeenCalledTimes(accept ? 1 : 0);
    expect(result.cancelled).toBe(!accept);
    expect((await state()).confirmation).toBeNull();
    expect((await state()).result).toEqual(accept ? result : null);
    await call('dismissResult', undefined);
    expect((await state()).result).toBeNull();
  },
);

it('cancels a pending upload confirmation without connecting to the cloud', async () => {
  const pending = call('upload', fixture.project.id) as Promise<PanResult>;
  await vi.waitFor(async () => expect((await state()).confirmation).not.toBeNull());
  await call('cancel', undefined);
  expect((await pending).cancelled).toBe(true);
  expect(fixture.connect).not.toHaveBeenCalled();
  expect((await state()).busy).toBe(false);
});

it.each([false, true])('runs startup fetch once, only when enabled=%s', async (enabled) => {
  expect(await call('autoPull', undefined)).toBe(true);
  expect(await call('setAutoPull', enabled)).toBe(enabled);
  expect(await call('autoPull', undefined)).toBe(enabled);
  await call('autoFetch', undefined);
  await call('autoFetch', undefined);
  expect(fixture.connect).toHaveBeenCalledTimes(enabled ? 1 : 0);
  if (enabled) {
    expect(fixture.connect).toHaveBeenCalledWith(expect.anything(), expect.any(AbortSignal), false);
    expect(fixture.sync).toHaveBeenCalledWith(
      expect.anything(),
      'pull',
      undefined,
      expect.any(AbortSignal),
      expect.anything(),
      expect.any(Function),
      true,
    );
  }
  expect((await state()).result).toBeNull();
});
