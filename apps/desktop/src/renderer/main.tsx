import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { appsContract } from '../modules/apps/contract';
import { useChatDrafts } from '../modules/chat/view';
import { subscribe } from '@dela-agent/platform/contract';
import { views } from '../bootstrap/views';
import { useUpdateState } from '../modules/update/view';
import { ErrorBoundary } from '@dela-internal/components/error-boundary';
import App from './shell/App';
import { connectQueryEvents } from './shell/query-events';
import { saveWorkspace } from './shell/save-workspace';
import { openFiles, useNavigationStore } from './navigation/view';
import { useShortcuts } from './shell/shortcuts';
import { onWorkspaceEvent, useWorkspaceStore } from '../modules/workspace/view';
import './styles/globals.css';
import { closeTabEverywhere, useWorkbenchLayout } from './workbench/layout-store';
import { walkGroups } from '@dela-agent/workbench/layout-schema';
import { useDocumentDrafts } from '../modules/document/view';
import { showToast } from '@dela-internal/components/toaster';

// 后端数据的查询缓存：数据都在本机主进程，失败不重试，切回窗口不重查。
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const bridge = window.dela?.bridge;
if (bridge) connectQueryEvents(queryClient, bridge.queryEvents, bridge);
for (const view of views) view.start?.(useNavigationStore.getState().navigate);
useUpdateState.setState({ beforeInstall: saveWorkspace });
if (bridge) onWorkspaceEvent('openFiles', (paths) => void openFiles(paths));
subscribe(appsContract, bridge, 'openDocument', (path) => void openFiles([path]));
subscribe(appsContract, bridge, 'compose', async (text) => {
  const id = await useNavigationStore.getState().newChat(null);
  if (!id) return;
  const drafts = useChatDrafts.getState();
  drafts.update(id, { prompt: [drafts.drafts[id]?.prompt, text].filter(Boolean).join('\n') });
});
subscribe(appsContract, bridge, 'list', (apps) => {
  const state = useNavigationStore.getState();
  const libraries = new Map(
    apps.filter((app) => app.enabled && app.library).map((app) => [app.id, app.library!.key]),
  );
  const staleTab = (tab: unknown) => {
    if (typeof tab !== 'string' || !tab.startsWith('document:source:app:')) return false;
    const [, , , id, key] = tab.split(':');
    return !id || !key || libraries.get(id) !== key;
  };
  const layout = useWorkbenchLayout.getState();
  if (layout.ready)
    for (const tab of new Set(walkGroups(layout.root).flatMap((group) => group.tabs))) {
      if (staleTab(tab)) closeTabEverywhere(tab);
    }
  queryClient.removeQueries({
    predicate: ({ queryKey: [scope, path, id, key] }) =>
      (scope === 'preview' && staleTab(path)) ||
      (scope === 'apps' &&
        path === 'library' &&
        typeof id === 'string' &&
        libraries.get(id) !== key),
  });
  void queryClient.resetQueries({ queryKey: ['apps', 'references'] });
  const available = (target: typeof state.target) =>
    target?.page !== 'application' ||
    apps.some((a) => a.enabled && a.id === target.id && a.views.some((v) => v.id === target.view));
  useNavigationStore.setState({
    backStack: state.backStack.filter((r) => available(r.target)),
    forwardStack: state.forwardStack.filter((r) => available(r.target)),
  });
  if (!available(state.target)) {
    if (!state.goBack()) state.navigate({ page: 'apps' });
    useNavigationStore.setState((s) => ({
      forwardStack: s.forwardStack.filter((r) => available(r.target)),
      backStack: s.backStack.filter((r) => available(r.target)),
    }));
  }
});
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
