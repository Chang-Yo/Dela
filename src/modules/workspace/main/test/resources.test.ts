import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { workspaceFilePath } from '../api';
import { copyResourceToProject } from '../resources';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { workspaceResourceResolver } from '../read-resource';
import {
  fileAddressSchema,
  registerResourceResolver,
} from '../../../../core/capabilities/resources';
import { toolFilePath } from '../../../../core/agent/session-path';

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  importWorkspaceFiles: vi.fn(),
  workspaceFilePath: vi.fn(),
}));

registerResourceResolver('workspace', workspaceResourceResolver);

const parentId = 'a03d4e01-ae55-4168-8572-ef88cb9f2e10';
afterEach(() => vi.resetAllMocks());
provideTestHostPorts({});

it('工作区引用和工具路径指向同一文件，不把远端节点当成本地文件', () => {
  const windows = process.platform === 'win32';
  const cwd = windows ? 'C:\\project' : '/project';
  const target = resolve(cwd, '资料', 'week 1.pdf');
  const paths = windows
    ? ['C:/project/资料/week 1.pdf', '/C/project/资料/week 1.pdf', '/mnt/C/project/资料/week 1.pdf']
    : [target];
  for (const path of paths) {
    const ref = fileAddressSchema.parse({ type: 'workspace', id: path });
    expect(resolve(String(ref.id))).toBe(target);
    expect(toolFilePath(path, cwd)).toBe(target);
  }
  expect(
    fileAddressSchema.safeParse({ type: 'workspace', id: parentId + ':/home/file.pdf' }).success,
  ).toBe(false);
});

describe('copyResourceToProject', () => {
  it('rejects raw paths before accessing a resource', async () => {
    await expect(
      copyResourceToProject({
        parentId,
        source: { type: 'workspace', id: parentId, path: 'private' },
      }),
    ).rejects.toThrow();
    expect(workspaceFilePath).not.toHaveBeenCalled();
  });
});
