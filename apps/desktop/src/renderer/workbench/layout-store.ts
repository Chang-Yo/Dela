import { createWorkbenchLayout } from '@dela-agent/workbench';
import { workspaceClient } from '../../modules/workspace/view';
import { useTerminalStore } from '../../modules/terminal/view';
import { parseTerminalTabId } from '../../modules/terminal/contract';
import { showToast } from '@dela-internal/components/toaster';
import { errorMessage } from '@dela-agent/platform/contract';
export { previewable } from '@dela-agent/workbench';
export const { useWorkbenchLayout, closeTabEverywhere, saveWorkbenchLayout } =
  createWorkbenchLayout({
    load: (projectId) => workspaceClient.layout(projectId),
    save: (snapshot) => workspaceClient.saveLayout(snapshot),
    closed(tabId) {
      const terminal = parseTerminalTabId(tabId);
      if (terminal)
        void useTerminalStore
          .getState()
          .close(terminal.terminalId)
          .catch((cause) => {
            console.error(cause);
            showToast({
              variant: 'error',
              title: '关闭终端失败',
              description: errorMessage(cause),
            });
          });
    },
  });
