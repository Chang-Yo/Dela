import { afterEach, describe, expect, it, vi } from 'vitest';
import { workspaceFilePath } from '../api';
import { copyResourceToProject } from '../resources';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { workspaceResourceResolver } from '../read-resource';
import { attachmentResourceResolver, mailResourceResolver } from '../../../mail/main/resources';
import { registerResourceResolver } from '../../../../core/capabilities/resources';

vi.mock('../../../mail/main/api', () => ({
  readMailMessage: vi.fn(),
  saveMailAttachment: vi.fn(),
}));
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  importWorkspaceFiles: vi.fn(),
  workspaceFilePath: vi.fn(),
}));

registerResourceResolver('workspace', workspaceResourceResolver);
registerResourceResolver('mail', mailResourceResolver);
registerResourceResolver('attachment', attachmentResourceResolver);

const parentId = 'a03d4e01-ae55-4168-8572-ef88cb9f2e10';
afterEach(() => vi.resetAllMocks());
provideTestHostPorts({});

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
