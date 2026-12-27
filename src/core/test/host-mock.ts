import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { vi } from 'vitest';
import { provideHostPorts, type BundledResource, type HostPorts } from '../ports';

// 默认把用户数据目录指到临时目录，避免相对路径把测试产物写进仓库。
const scratch = mkdtempSync(join(tmpdir(), 'dela-test-'));
const secrets = new Map<string, string>();
const bundledInRepo: Record<BundledResource, string> = {
  'dela-helper': 'vendor/dela-helper',
  'remote-rg': '.build/remote-rg',
  openssh: 'vendor/openssh',
  skills: 'out/skills',
  'node-modules': 'node_modules',
};

const testPorts: HostPorts = {
  paths: {
    userData: () => scratch,
    home: () => scratch,
    documents: () => scratch,
    temp: () => scratch,
    storage: () => scratch,
    setStorage: () => {},
    bundled: (name) => resolve(bundledInRepo[name]),
    bash: () => 'bash',
  },
  secrets: {
    write: (namespace, plaintext) => void secrets.set(namespace, plaintext),
    read: (namespace) => secrets.get(namespace) ?? null,
    remove: (namespace) => void secrets.delete(namespace),
  },
  notifier: {
    notifyRunFinished: vi.fn(),
    show: vi.fn(),
  },
  broadcaster: {
    subscribe: vi.fn(),
    send: vi.fn(),
  },
  imageCodec: {
    previewDataUrl: vi.fn(() => null),
  },
  desktop: {
    readBrowser: vi.fn(async () => ({ tabs: [] })),
    pickFiles: vi.fn(async () => []),
    pickSavePath: vi.fn(async () => null),
    reveal: vi.fn(),
    open: vi.fn(async () => {}),
    trash: vi.fn(async () => {}),
    sendToWindows: vi.fn(),
  },
  network: {
    fetch: async (input, init) => {
      const { hostname } = new URL(input instanceof Request ? input.url : input);
      if (!vi.isMockFunction(fetch) && !['127.0.0.1', 'localhost', '[::1]'].includes(hostname))
        throw new Error('单元测试不访问外网');
      return fetch(input, init);
    },
    withAgentFetch: (operation) => operation(),
    proxyEnv: async () => ({}),
  },
  // setupFile 不能 import 主进程模块，否则用例里的 vi.mock 对它们失效；用到数据库的用例自己提供。
  database: () => {
    throw new Error('用例未提供数据库：provideTestHostPorts({ database })');
  },
  workspaceClient: () => null,
  projects: { find: () => null, local: () => [], remoteOf: () => null },
};

provideHostPorts(testPorts);

export function provideTestHostPorts({
  paths,
  network,
  ...overrides
}: Partial<Omit<HostPorts, 'paths' | 'network'>> & {
  paths?: Partial<HostPorts['paths']>;
  network?: Partial<HostPorts['network']>;
}): void {
  provideHostPorts({
    ...testPorts,
    ...overrides,
    paths: { ...testPorts.paths, ...paths },
    network: { ...testPorts.network, ...network },
  });
}
