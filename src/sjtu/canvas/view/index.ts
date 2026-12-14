import { ClipboardCheck, Megaphone } from 'lucide-react';
import { defineView, type SourceDefinition } from '../../../app/module';
import { CANVAS_SOURCE_PREFIX } from '../contract';
import { CanvasCredential } from './CanvasCredential';
import { CanvasLibrary } from './CanvasLibrary';
import { CanvasOnboardingStep } from './CanvasOnboardingStep';
import { cachedCanvasState, canvasClient } from './use-canvas';

export const canvasChatSuggestion = { icon: ClipboardCheck, prompt: '看看最近Canvas的作业提交' };

export const canvasView = defineView({
  pages: {},
  notices: { canvas: { label: 'Canvas', icon: Megaphone } },
  settings: { credentials: CanvasCredential },
  onboarding: { component: CanvasOnboardingStep },
});

export { canvasClient } from './use-canvas';

const preview: SourceDefinition = {
  prefix: CANVAS_SOURCE_PREFIX,
  title: (sourceId, client) =>
    cachedCanvasState(client).items.find((item) => item.sourceId === sourceId)?.name,
  fromLink(url, client) {
    const parsed = URL.parse(url);
    const file =
      parsed?.origin === 'https://oc.sjtu.edu.cn'
        ? parsed.pathname.match(/\/files\/(\d+)/)?.[1]
        : undefined;
    const sourceId = `canvas-file:${file}`;
    return file && cachedCanvasState(client).items.some((item) => item.sourceId === sourceId)
      ? sourceId
      : undefined;
  },
  library: CanvasLibrary,
  libraryPosition: 'before-files',
  references: { queryKey: ['canvas', 'cachedFiles'], queryFn: () => canvasClient.cachedFiles() },
};

export const canvasLibrary = {
  ...preview,
  read: canvasClient.preview,
  exportToProject: (sourceId: string, parentId: string) =>
    canvasClient.exportToProject({ sourceId, parentId }),
};
