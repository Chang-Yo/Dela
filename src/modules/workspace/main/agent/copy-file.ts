import { z } from 'zod';
import { copyResourceToProject } from '../resources';
import { workspaceEntryIdSchema } from '../../contract';
import { resourceAddressSchema } from '../../../../core/capabilities/resources';
import { tool } from '../../../../core/capabilities/domain-tools';

export const copyFileToProjectTool = tool(
  'Copy a referenced file or attachment into the workspace and return its new path.',
  z.object({ source: resourceAddressSchema, parentId: workspaceEntryIdSchema }).strict(),
  copyResourceToProject,
);
