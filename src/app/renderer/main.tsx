import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { views } from '../views';
import { useUpdateState } from '../../modules/update/view';
import { ErrorBoundary } from './shell/ErrorBoundary';
import App from './shell/App';
import { connectQueryEvents } from './shell/query-events';
import { saveWorkspace } from './shell/save-workspace';
import { openFiles, useNavigationStore } from './navigation/view';
import { useShortcuts } from './shell/shortcuts';
import { onWorkspaceEvent, useWorkspaceStore } from '../../modules/workspace/view';
import './styles/globals.css';
import { useWorkbenchLayout } from './workbench/layout-store';
import { walkGroups } from './workbench/layout-schema';
import { useDocumentDrafts } from '../../modules/document/view';
import { showToast } from '../../ui/toast';

// 后端数据的查询缓存：数据都在本机主进程，失败不重试，切回窗口不重查。
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const bridge = window.dela?.bridge;
if (window.dela?.window?.reportError) {
  window.addEventListener('error', (event) => {
    const error = event.error instanceof Error ? event.error : undefined;
    window.dela?.window?.reportError?.({
      source: 'error',
      name: error?.name || 'Error',
      message: error?.message || event.message || 'Uncaught error',
      ...(error?.stack ? { stack: error.stack } : {}),
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason: unknown = event.reason;
    const error = reason instanceof Error ? reason : undefined;
    window.dela?.window?.reportError?.({
      source: 'unhandledrejection',
      name: error?.name || 'UnhandledRejection',
      message: error?.message || String(reason ?? 'Unhandled rejection'),
      ...(error?.stack ? { stack: error.stack } : {}),
    });
  });
}
if (bridge) connectQueryEvents(queryClient, bridge.queryEvents, bridge);
for (const view of views) view.start?.(useNavigationStore.getState().navigate);
useUpdateState.setState({ beforeInstall: saveWorkspace });
if (bridge) onWorkspaceEvent('openFiles', (paths) => void openFiles(paths));
void useWorkspaceStore.getState().load();
void useShortcuts.getState().load();

// 页面切换不关闭文档；同一项目中最后一个标签消失时才保存并释放。
useWorkbenchLayout.subscribe((current, previous) => {
  if (
    !current.ready ||
    !previous.ready ||
    current.projectId !== previous.projectId ||
    current.root === previous.root
  )
    return;
  const remaining = new Set(walkGroups(current.root).flatMap((group) => group.tabs));
  const removed = new Set(walkGroups(previous.root).flatMap((group) => group.tabs));
  for (const tab of removed) {
    if (!tab.startsWith('document:') || remaining.has(tab)) continue;
    void useDocumentDrafts
      .getState()
      .close(tab.slice('document:'.length))
      .then((saved) => {
        if (!saved)
          showToast({
            variant: 'error',
            title: '文件尚未保存',
            description: '修改仍保留在内存中，重新打开文件后可以重试保存。',
          });
      });
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary title="应用遇到错误">
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
