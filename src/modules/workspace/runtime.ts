import { z } from 'zod';
import { normalizeWindowsShellPath } from '../../core/agent/session-path';

export { availablePath, diskName } from './main/disk-name';

const localPath =
  process.platform === 'win32'
    ? /^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+|\/\/[^/]+\/[^/]+|\/(?:mnt\/|cygdrive\/)?[A-Za-z]\/[^\\]*$)/
    : /^\//;

export const workspaceFileRefSchema = z.strictObject({
  type: z.literal('workspace'),
  id: z
    .union([z.uuid(), z.string().max(32_767).regex(localPath).transform(normalizeWindowsShellPath)])
    .describe('Local file entry ID or absolute local path.'),
});
