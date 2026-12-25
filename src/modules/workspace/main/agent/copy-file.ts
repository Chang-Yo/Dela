import { copyResourceSchema, copyResourceToProject } from '../resources';

export const copyFileToProjectTool = {
  description:
    'Copy a file reference to a local or remote folder. Keep the source and rename duplicate imports.',
  schema: copyResourceSchema,
  execute: copyResourceToProject,
};
