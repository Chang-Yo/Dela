import { z } from 'zod';
import { copyResourceToProject } from '../resources';
import { workspaceEntryIdSchema } from '../../contract';
import { resourceAddressSchema } from '../../../../core/capabilities/resources';
import { tool } from '../../../../core/capabilities/domain-tools';

export const copyFileToProjectTool = tool(
  'Copy a referenced local file or attachment to a local or remote folder. Keep the source; rename duplicate imports.',
  z.object({ source: resourceAddressSchema, parentId: workspaceEntryIdSchema }).strict(),
  copyResourceToProject,
);
