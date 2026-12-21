import type { ModuleDefinition } from './module';
import { messagesModule } from '../modules/messages';
import { tasksModule } from '../modules/tasks';
import { appsModule } from '../modules/apps';
import { chatModule } from '../modules/chat';
import { onboardingModule } from '../modules/onboarding';
import { documentModule } from '../modules/document';
import { remotesModule } from '../modules/remotes';
import { searchModule } from '../modules/search';
import { settingsModule } from '../modules/settings';
import { terminalModule } from '../modules/terminal';
import { updateModule } from '../modules/update';
import { workspaceModule } from '../modules/workspace';

const inner = import.meta.glob<ModuleDefinition>('../../extensions/*/index.ts', {
  eager: true,
  import: 'default',
});

function enabled(id: string) {
  if (process.argv.includes('--no-extensions') || process.argv.includes(`--no-${id}`)) return false;
  if (id === 'library' && process.env.DELA_LIBRARY === 'off') return false;
  return id !== 'document-agent' || import.meta.env.VITE_DELA_DOCUMENT_AGENT !== 'off';
}

const active = Object.entries(inner)
  .map(([path, module]) => ({ id: path.split('/').at(-2)!, module }))
  .filter(({ id }) => enabled(id));
const libraryEnabled =
  enabled('library') &&
  Object.keys(import.meta.glob('../../extensions/library/package.json', { eager: true })).length >
    0;
export const enabledExtensions = [
  ...active.map(({ id }) => id),
  ...(libraryEnabled ? ['library'] : []),
];

export const modules: ModuleDefinition[] = [
  workspaceModule,
  documentModule,
  remotesModule,
  terminalModule,
  chatModule,
  settingsModule,
  updateModule,
  onboardingModule,
  searchModule,
  tasksModule,
  ...active.map(({ module }) => module),
  appsModule,
  messagesModule,
];
