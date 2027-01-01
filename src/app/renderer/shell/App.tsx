import { lazy, Suspense, useEffect, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { AppShell, WindowControls } from './AppShell';
import { ErrorBoundary } from './ErrorBoundary';
import {
  CompletionOverlay,
  OnboardingFlow,
  initialLaunchStage,
  isSmokeTest,
  readOnboardingState,
} from '../../../modules/onboarding/view';
const SettingsPage = lazy(() =>
  import('../settings').then((module) => ({ default: module.SettingsPage })),
);
import { browserClient, onBrowserEvent } from '../../../modules/browser/view';
import { ReleaseNotesDialog, UpdatePrompt } from '../../../modules/update/view';
import { GlobalSearchDialog } from '../../../modules/search/view';
import type { ChatSessionSummary } from '../../../core/protocol/agent';
import type { SearchHit } from '../../../modules/search/contract';
import type { NavTarget, PageDrawer } from '../../module';
import { pages, views } from '../../views';
import type { NavSessionSummary } from '../navigation/ProjectSessionNav';
import {
  ChatTabSourceProvider,
  useRuns,
  useSessions,
  updateSession,
  onAgentEvent,
} from '../../../modules/chat/view';
import { closeSessionTabs, useWorkbenchLayout } from '../workbench/layout-store';
import { parseChatTabId } from '../../../core/protocol/workbench';
import { walkGroups } from '../workbench/layout-schema';
import { hasUnsavedText, useDocumentDrafts } from '../../../modules/document/view';
import { useWorkspaceStore } from '../../../modules/workspace/view';
import { showToast } from '../../../ui/toast';
import { TooltipProvider } from '../../../ui/tooltip';
import { cn } from '../../../ui/lib/cn';
import { useNavigationStore } from '../navigation/view';
import { useMobileDrawer } from './mobile-drawer';
import { useNotificationCounts } from '../../../modules/notifications/view';
import { useAppearance } from './theme';
import { BrowserLayer } from '../workbench/BrowserLayer';
import { openBrowserTab, openTarget } from '../workbench/open-target';
import { WorkbenchShell, workbenchChatSource } from '../workbench/WorkbenchShell';
import { errorMessage } from '../../../core/protocol/contract';

/** 通用池会话进导航「对话」节，镜像同时服务会话标签标题与通用聊天定位。 */
function useSessionNavData(): { sessionsByProject: Record<string, NavSessionSummary[]> } {
  const lists = useSessions((state) => state.lists);
  // 选择器必须返回稳定引用（useSyncExternalStore 的 getSnapshot 缓存要求），过滤放渲染期。
  const entries = useWorkspaceStore((state) => state.workspace.entries);
  const projects = entries.filter((entry) => entry.kind === 'project');
  const projectIds = projects.map((project) => project.id);
  useQueries({
    queries: [null, ...projectIds].map((id) => ({
      queryKey: ['chat', 'session-list', id],
      queryFn: () =>
        useSessions
          .getState()
          .refresh(id)
          .then(() => null),
      staleTime: Infinity,
    })),
  });
  const toSummaries = (list: ChatSessionSummary[]): NavSessionSummary[] =>
    list.map((session) => ({
      id: session.id,
      title: session.title,
      updatedAt: session.updatedAt,
      pinned: session.pinned,
    }));
  const sessionsByProject: Record<string, NavSessionSummary[]> = {};
  for (const project of projects)
    sessionsByProject[project.id] = toSummaries(lists[project.id] ?? []);
  sessionsByProject.general = toSummaries(lists.general ?? []);
  return { sessionsByProject };
}

function ModulePage({ target, drawer }: { target: NavTarget; drawer: PageDrawer | null }) {
  const Page = pages.of(target.page)!.component;
  const navigate = useNavigationStore((state) => state.navigate);
  return (
    <ChatTabSourceProvider source={workbenchChatSource}>
      <Page drawer={drawer} navigate={navigate} target={target} />
    </ChatTabSourceProvider>
  );
}

export default function App() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerSlot, setDrawerSlot] = useState<HTMLElement | null>(null);
  const mobileDrawer = useMobileDrawer((state) => state.drawer);
  const setMobileDrawer = useMobileDrawer((state) => state.setDrawer);
  // 首次启动引导：flow 期间主界面不渲染；completion 时主界面已挂载、完成动画叠在其上渐隐。
  // 读到引导状态前什么都不渲染，避免老用户闪过引导页。
  const onboarding = useQuery({
    queryKey: ['onboarding'],
    queryFn: readOnboardingState,
    enabled: !isSmokeTest,
  });
  const [stage, setLaunchStage] = useState<'completion' | 'app'>();
  const launchStage = stage ?? initialLaunchStage(onboarding.data, views);
  const appVisible = launchStage === 'app' || launchStage === 'completion';

  const view = useNavigationStore((state) => state.view);
  const homeBehindSettings = useNavigationStore((state) => state.homeBehindSettings);
  const projectId = useNavigationStore((state) => state.projectId);
  const canBack = useNavigationStore((state) => state.backStack.length > 0);
  const canForward = useNavigationStore((state) => state.forwardStack.length > 0);
  const target = useNavigationStore((state) => state.target);
  const settingsSection = target?.page === 'settings' ? target.section : null;

  const { theme, zoom, fontSize, changeTheme, changeZoom, changeFontSize } = useAppearance();
  const notifications = useNotificationCounts();
  const { sessionsByProject } = useSessionNavData();
  const homeSessionId = useNavigationStore((state) => state.generalChat?.sessionId ?? null);
  const workbenchSessionId = useWorkbenchLayout((state) => {
    const group = walkGroups(state.root).find((node) => node.id === state.focus);
    const chat = parseChatTabId(group?.active ?? null);
    return chat?.parentId ?? chat?.sessionId ?? null;
  });
  const activeSessionId =
    view === 'home' ? homeSessionId : view === 'workbench' ? workbenchSessionId : null;
  // 通用池里据此互斥高亮「通用聊天」与「资料」。
  const activeTabIsChat = workbenchSessionId !== null;

  useEffect(
    () =>
      onBrowserEvent('openPage', (url) => {
        // 首次引导还没有工作台，申请密钥等链接仍需交给系统浏览器。
        if (!appVisible) return void browserClient.openExternal(url);
        const homeChat = view === 'home' && useSessions.getState().homeSessionId;
        if (!useNavigationStore.getState().navigate('workbench')) return;
        if (homeChat) openTarget(`chat:${homeChat}`);
        openBrowserTab(url, { aside: Boolean(homeChat || activeSessionId) });
      }),
    [appVisible, view, activeSessionId],
  );

  useEffect(() => {
    return onAgentEvent('session-update', ({ sessionId, chat }) => {
      if (chat.running) return;
      const store = useWorkspaceStore.getState();
      // 会话终态后的后台自动刷新失败不打扰用户（浮窗只留给用户主动的动作），仅留诊断线索。
      void store.refresh().catch(console.error);
      const drafts = useDocumentDrafts.getState();
      for (const id of drafts.openKeys) void drafts.load(id, 'refresh').catch(console.error);
      // 首条消息会给会话命名：终态时重读所属池的列表镜像，标题才不陈旧。
      const lists = useSessions.getState().lists;
      for (const [pool, list] of Object.entries(lists)) {
        if (list.some((session) => session.id === sessionId)) {
          void useSessions
            .getState()
            .refresh(pool === 'general' ? null : pool)
            .catch(() => {});
          break;
        }
      }
    });
  }, []);

  // 未保存笔记的退出守卫（草稿自动保存有 600ms 防抖窗口）。
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (Object.values(useDocumentDrafts.getState().drafts).some(hasUnsavedText))
        event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  useEffect(() => {
    return window.dela?.window.onTrayAction((action) => {
      const navigation = useNavigationStore.getState();
      if (action === 'new-chat') navigation.openGeneralChat();
      else if (action === 'new-project') navigation.newProject();
      else if (action === 'open-settings') navigation.navigate('settings');
    });
  }, []);

  // 全局搜索入口交给 AppShell 的快捷键派发（Ctrl/⌘+K 可改键）；此处只守卫引导阶段：
  // completion 遮罩期间打开会落在遮罩之下并抢占输入焦点。
  const openSearch = () => {
    if (launchStage !== 'app') return;
    setMobileDrawer(null);
    setSearchOpen(true);
  };

  const finishCompletion = () => setLaunchStage('app');

  // 已在通用池时与「通用聊天」对称：把焦点让给已有的文档标签；没有则保持现状。
  const openSources = () => {
    const navigation = useNavigationStore.getState();
    if (navigation.view !== 'workbench' || navigation.projectId !== null) {
      void navigation.openProject('');
      return;
    }
    const layout = useWorkbenchLayout.getState();
    const docTab = walkGroups(layout.root)
      .flatMap((group) => group.tabs)
      .find((tab) => tab.startsWith('document:'));
    if (docTab) layout.openTab(docTab);
  };

  const openSearchResult = (result: SearchHit) => {
    useNavigationStore.getState().navigate(result.target);
  };

  return (
    <TooltipProvider>
      {appVisible && (
        <AppShell
          canBack={canBack}
          canForward={canForward}
          mobileDrawer={mobileDrawer}
          onBack={() => void useNavigationStore.getState().goBack()}
          onForward={() => void useNavigationStore.getState().goForward()}
          onMobileDrawerChange={setMobileDrawer}
          onDrawerSlot={setDrawerSlot}
          onNavigate={(next) => void useNavigationStore.getState().navigate(next)}
          onZoomChange={(next) =>
            void changeZoom(next).catch((cause) =>
              showToast({
                variant: 'error',
                title: '调整缩放失败',
                description: errorMessage(cause),
              }),
            )
          }
          view={view}
          settingsSection={settingsSection}
          theme={theme}
          onThemeChange={(next) =>
            void changeTheme(next).catch((cause) =>
              showToast({
                variant: 'error',
                title: '切换主题失败',
                description: errorMessage(cause),
              }),
            )
          }
          zoom={zoom}
          projectId={projectId}
          onOpenProject={(id) => void useNavigationStore.getState().openProject(id)}
          onNewProject={() => void useNavigationStore.getState().newProject()}
          onSearch={openSearch}
          onOpenSources={openSources}
          activeTabIsChat={activeTabIsChat}
          notificationCount={notifications.count}
          todoUnreadCount={notifications.todoUnread}
          sessionsByProject={sessionsByProject}
          runBadge={(sessionId) => useRuns.getState().bySession[sessionId]?.status ?? null}
          activeSessionId={activeSessionId}
          onDeleteSession={async (sessionId) => {
            await updateSession(sessionId, { archived: true });
            closeSessionTabs(sessionId);
          }}
          onOpenSession={(sessionId) => {
            const lists = useSessions.getState().lists;
            let owner: string | null = null;
            for (const [pool, list] of Object.entries(lists)) {
              if (list.some((session) => session.id === sessionId)) {
                owner = pool === 'general' ? null : pool;
                break;
              }
            }
            void useNavigationStore.getState().openChat(sessionId, owner);
          }}
          onOpenGeneralChat={() => void useNavigationStore.getState().openGeneralChat()}
          onNavigateBusiness={(id) =>
            void useNavigationStore.getState().navigate({ page: id } as NavTarget)
          }
        >
          {(view === 'home' || view === 'workbench' || homeBehindSettings) && (
            <div
              className={cn(
                'flex min-h-0 flex-1 animate-view-in flex-col motion-reduce:animate-none',
                homeBehindSettings && 'invisible absolute inset-0',
              )}
              inert={homeBehindSettings}
            >
              <ErrorBoundary title="此视图遇到错误">
                <WorkbenchShell home={view === 'home' || homeBehindSettings} />
              </ErrorBoundary>
            </div>
          )}
          {target && (
            <div
              className="flex min-h-0 flex-1 animate-view-in flex-col motion-reduce:animate-none"
              key={view}
            >
              <ErrorBoundary
                key={settingsSection}
                title={settingsSection ? '设置遇到错误' : '此视图遇到错误'}
              >
                <Suspense fallback={null}>
                  {target.page === 'settings' ? (
                    <SettingsPage
                      section={target.section}
                      fontSize={fontSize}
                      onFontSizeChange={changeFontSize}
                      onThemeChange={changeTheme}
                      onZoomChange={changeZoom}
                      theme={theme}
                      zoom={zoom}
                    />
                  ) : (
                    <ModulePage
                      drawer={
                        mobileDrawer === 'page' && drawerSlot
                          ? { container: drawerSlot, close: () => setMobileDrawer(null) }
                          : null
                      }
                      target={target}
                    />
                  )}
                </Suspense>
              </ErrorBoundary>
            </div>
          )}
          <BrowserLayer />
        </AppShell>
      )}
      {appVisible && (
        <GlobalSearchDialog
          open={searchOpen}
          onOpenChange={setSearchOpen}
          onSelect={openSearchResult}
        />
      )}
      {launchStage === 'flow' && onboarding.data && (
        <Suspense fallback={null}>
          <OnboardingFlow
            views={views}
            consented={onboarding.data.consented}
            completedVersion={onboarding.data.completedVersion}
            onConsentDone={() => setLaunchStage('app')}
            onWizardDone={() => setLaunchStage('completion')}
          />
          <div className="absolute top-0 right-0 z-20 h-12 theme-light">
            <WindowControls />
          </div>
        </Suspense>
      )}
      {/* 下载完成的确认弹窗挂在应用层：下载在后台跑完时，用户可能已经离开设置页。 */}
      {appVisible && <UpdatePrompt />}
      {launchStage === 'app' && !isSmokeTest && (
        <Suspense fallback={null}>
          <ReleaseNotesDialog />
        </Suspense>
      )}
      {launchStage === 'completion' && <CompletionOverlay onFinished={finishCompletion} />}
    </TooltipProvider>
  );
}
