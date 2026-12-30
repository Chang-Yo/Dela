import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  ChevronLeft,
  CodeXml,
  Copy,
  FolderOpen,
  Globe,
  Keyboard,
  LayoutGrid,
  Menu,
  MessageCirclePlus,
  Minus,
  Monitor,
  Moon,
  PanelLeft,
  SquarePaddingLeft,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Square,
  SquareCheckBig,
  SquareTerminal,
  Sun,
  X,
} from 'lucide-react';
import { Resizable } from '../../../ui/resizable';
import { useEditorSettings } from '../../../modules/document/view';
import { FeedbackDialog, useFeedbackUpdates, useWallpaper } from '../../../modules/settings/view';
import { usePreferenceWidth, usePreferences } from './preferences';
import { showToast, Toaster } from '../../../ui/toast';
import { Lightbox } from '../../../ui/lightbox';
import { cn } from '../../../ui/lib/cn';
import { useMediaQuery } from '../../../ui/hooks/use-media-query';
import type { NavTarget } from '../../module';
import { useNavigationStore, type AppView, type ShellView } from '../navigation/view';
import { SettingsNav } from '../settings/SettingsNav';
import type { MobileDrawer } from './mobile-drawer';
import { useShortcuts } from './shortcuts';
import { useViewportWidth } from '../../../ui/hooks/use-viewport-width';
import {
  ProjectSessionNav,
  type BusinessNavId,
  type NavSessionSummary,
  type SessionRunBadge,
} from '../navigation/ProjectSessionNav';
import {
  zoomLevels,
  type SettingsSectionId,
  type ZoomPreference,
  type ThemePreference,
} from '../../../modules/settings/contract';
import { Popover, PopoverAnchor, PopoverContent } from '../../../ui/popover';
import { SegmentedControl } from '../../../ui/segmented-control';
import { acceleratorKeys, matchShortcut, shortcutGroups } from '../../../modules/settings/contract';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../ui/dropdown-menu';
import { SplitButton, SplitButtonAction, SplitButtonMenu } from '../../../ui/split-button';
import { drawerFromLeft, fadeIn, overlayFade } from '../../../ui/lib/motion';
import { navIcon, navRow } from '../navigation/nav-styles';
import { runUpdateAction, UpdateBadge } from '../../../modules/update/view';
import { sourcesEntry, useVisibleNavEntries } from '../navigation/entries';
import { pages } from '../../views';
import { Button } from '../../../ui/button';
import { Kbd } from '../../../ui/kbd';
import { Tooltip } from '../../../ui/tooltip';
import { workspaceClient, useWorkspaceStore } from '../../../modules/workspace/view';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { errorMessage } from '../../../core/protocol/contract';

const platform = window.dela?.platform === 'darwin' ? 'mac' : 'other';
const fileManagerName = window.dela?.platform === 'darwin' ? 'Finder' : '资源管理器';

const labelFade = 'transition-opacity duration-slow ease-out';

function ShortcutSection({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section aria-label={title}>
      <h3 className="text-xs font-medium tracking-[0.12em] text-ink-3">{title}</h3>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function ShortcutRow({ hint, keys, label }: { hint?: string; keys?: string[]; label: string }) {
  return (
    <div className="flex h-9 items-center justify-between gap-8">
      <span className="min-w-0 truncate text-sm text-ink-2">{label}</span>
      {keys ? (
        <span className="flex shrink-0 items-center gap-1">
          {keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
        </span>
      ) : (
        <span className="shrink-0 text-sm text-ink-3">{hint}</span>
      )}
    </div>
  );
}

export function WindowControls() {
  const queryClient = useQueryClient();
  const windowState = useQuery({
    queryKey: ['window', 'state'],
    queryFn: () => window.dela!.window.getState(),
    enabled: Boolean(window.dela),
  });
  const maximized = windowState.data?.maximized ?? false;
  useEffect(
    () =>
      window.dela?.window.onStateChange((state) =>
        queryClient.setQueryData(['window', 'state'], state),
      ),
    [queryClient],
  );

  if (!window.dela || platform === 'mac') return null;

  return (
    <div className="[-webkit-app-region:no-drag] flex h-full">
      <Tooltip content="最小化">
        <button
          aria-label="最小化"
          className="grid h-full w-12 place-items-center text-ink-2 transition-colors duration-base hover:bg-hover-strong hover:text-ink"
          onClick={() => window.dela?.window.minimize()}
          type="button"
        >
          <Minus className="size-4" strokeWidth={1.8} />
        </button>
      </Tooltip>
      <Tooltip content={maximized ? '还原' : '最大化'}>
        <button
          aria-label={maximized ? '还原' : '最大化'}
          className="grid h-full w-12 place-items-center text-ink-2 transition-colors duration-base hover:bg-hover-strong hover:text-ink"
          onClick={() => window.dela?.window.toggleMaximize()}
          type="button"
        >
          {maximized ? (
            <Copy className="size-3.5" strokeWidth={1.8} />
          ) : (
            <Square className="size-3" strokeWidth={1.8} />
          )}
        </button>
      </Tooltip>
      <Tooltip content="关闭">
        <button
          aria-label="关闭"
          className="grid h-full w-12 place-items-center text-ink-2 transition-colors duration-base hover:bg-window-close hover:text-on-accent"
          onClick={() => window.dela?.window.close()}
          type="button"
        >
          <X className="size-4" strokeWidth={1.8} />
        </button>
      </Tooltip>
    </div>
  );
}

type AppShellProps = {
  view: AppView;
  settingsSection: SettingsSectionId | null;
  onNavigate: (next: ShellView | NavTarget) => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  mobileDrawer?: MobileDrawer | null;
  onMobileDrawerChange?: (drawer: MobileDrawer | null) => void;
  onDrawerSlot: (element: HTMLElement | null) => void;
  onBack: () => void;
  onForward: () => void;
  canBack: boolean;
  canForward: boolean;
  zoom: ZoomPreference;
  onZoomChange: (zoom: ZoomPreference) => void;
  children: ReactNode;
  onNewProject: () => void;
  onSearch: () => void;
  notificationCount: number;
  todoUnreadCount: number;
  sessionsByProject: Record<string, NavSessionSummary[]>;
  runBadge: (sessionId: string) => SessionRunBadge;
  activeSessionId: string | null;
  projectId: string | null;
  onOpenProject: (id: string) => void;
  onOpenSession: (sessionId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  onOpenGeneralChat: () => void;
  onOpenSources: () => void;
  activeTabIsChat: boolean;
  onNavigateBusiness: (id: BusinessNavId) => void;
};

export function AppShell({
  view,
  settingsSection,
  onNavigate,
  theme,
  onThemeChange,
  mobileDrawer,
  onMobileDrawerChange,
  onDrawerSlot,
  onBack,
  onForward,
  canBack,
  canForward,
  zoom,
  onZoomChange,
  children,
  onNewProject,
  onSearch,
  notificationCount,
  todoUnreadCount,
  sessionsByProject,
  runBadge,
  activeSessionId,
  projectId,
  onOpenProject,
  onOpenSession,
  onDeleteSession,
  onOpenGeneralChat,
  onOpenSources,
  activeTabIsChat,
  onNavigateBusiness,
}: AppShellProps) {
  const {
    width: sidebarWidth,
    resizing: sidebarResizing,
    onValueChange: setSidebarWidth,
    onResizingChange: setSidebarResizing,
  } = usePreferenceWidth('shellSidebarWidth');
  const wallpaper = useWallpaper();
  const [quickPanel, setQuickPanel] = useState<'hover' | 'keyboard' | 'feedback' | null>(null);
  useFeedbackUpdates();
  const navButton = useRef<HTMLButtonElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const bindings = useShortcuts((state) => state.bindings);
  const searchShortcut = bindings['global-search']
    ? acceleratorKeys(bindings['global-search'], platform)
    : undefined;
  const settingsShortcut = bindings['open-settings']
    ? acceleratorKeys(bindings['open-settings'], platform)
    : undefined;
  const sidebarCollapsed =
    usePreferences((state) => state.shellSidebarCollapsed) && !settingsSection;
  const projectOpenTarget = usePreferences((state) => state.projectOpenTarget);
  const setPreference = usePreferences((state) => state.setPreference);
  const narrow = useMediaQuery('(max-width: 767px)');
  const sidebarDocked = !narrow && !sidebarCollapsed;
  const drawer = mobileDrawer ?? null;
  const navDrawerOpen = drawer === 'nav' || drawer === 'page';
  const [helpOpen, setHelpOpen] = useState(false);
  const viewportWidth = useViewportWidth();
  // 远端项目的目录在远端：VS Code 是经 Remote-SSH 打开的，文案必须写明，否则会被当成开本地目录。
  const projectIsRemote = useWorkspaceStore(
    (state) => state.workspace.entries.find((item) => item.id === projectId)?.remoteId != null,
  );
  const effectiveOpenTarget: 'vscode' | 'explorer' = projectIsRemote ? 'vscode' : projectOpenTarget;
  const vscodeOpenLabel = projectIsRemote ? '在 VS Code 中打开（SSH）' : '在 VS Code 打开项目';

  // 主导航按视口限制显示宽度，保留用户拖拽偏好。文件树按剩余工作区宽度单独计算。
  const effectiveSidebarWidth = Math.min(
    sidebarWidth,
    Math.max(200, Math.round(viewportWidth * 0.28)),
  );

  const navHidden = narrow ? !navDrawerOpen : sidebarCollapsed;
  const visibleEntries = useVisibleNavEntries();
  const sourcesActive = view === 'workbench' && projectId === null && !activeTabIsChat;

  // 图片载入时取一次平均色，覆盖在不透明文档上的菜单也能跟随自定义壁纸。
  useEffect(() => {
    if (typeof wallpaper === 'string') return;
    const image = new Image();
    image.onload = () => {
      const sample = new OffscreenCanvas(1, 1).getContext('2d');
      if (!sample) return;
      sample.imageSmoothingQuality = 'high';
      sample.drawImage(image, 0, 0, 1, 1);
      const [r, g, b] = sample.getImageData(0, 0, 1, 1).data;
      document.body.style.setProperty('--wallpaper-photo', `rgb(${r} ${g} ${b})`);
    };
    image.src = wallpaper.src;
    return () => {
      image.onload = null;
      document.body.style.removeProperty('--wallpaper-photo');
    };
  }, [wallpaper]);

  const openProjectDirectory = (target: 'vscode' | 'explorer') => {
    if (view !== 'workbench' || !projectId || !window.dela) return;
    const effective: 'vscode' | 'explorer' = projectIsRemote ? 'vscode' : target;
    if (effective === target) setPreference('projectOpenTarget', target);
    void workspaceClient
      .openProjectDirectory({ id: projectId, target: effective })
      .catch((cause: unknown) => {
        showToast({
          variant: 'error',
          title: '打开项目目录失败',
          description: errorMessage(cause),
        });
      });
  };

  const navigate = (next: ShellView | NavTarget) => {
    setQuickPanel(null);
    onNavigate(next);
    if (narrow)
      onMobileDrawerChange?.(
        typeof next !== 'string' && pages.of(next.page)?.drawer ? 'page' : null,
      );
  };

  const leaveSettings = () => {
    if (canBack) onBack();
    else navigate('home');
  };

  const stepZoom = (direction: 1 | -1 | 0) => {
    const next =
      direction === 0
        ? 1
        : zoomLevels[
            Math.max(0, Math.min(zoomLevels.indexOf(zoom) + direction, zoomLevels.length - 1))
          ]!;
    onZoomChange(next);
    showToast({ variant: 'neutral', title: `界面缩放 ${Math.round(next * 100)}%` });
  };

  const runShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing) return;
    const action = matchShortcut(bindings, event, 'global', platform);
    if (!action) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (narrow && navDrawerOpen) {
        onMobileDrawerChange?.(null);
        navButton.current?.focus();
      } else if (settingsSection) leaveSettings();
      return;
    }
    event.preventDefault();
    switch (action) {
      case 'global-search':
        onSearch();
        break;
      case 'zoom-in':
        stepZoom(1);
        break;
      case 'zoom-out':
        stepZoom(-1);
        break;
      case 'zoom-reset':
        stepZoom(0);
        break;
      case 'toggle-word-wrap': {
        useEditorSettings.getState().toggleWordWrap();
        const wrapped = useEditorSettings.getState().wordWrap;
        showToast({
          variant: 'neutral',
          title: wrapped ? '已开启自动换行' : '已关闭自动换行',
        });
        break;
      }
      case 'open-settings':
        navigate('settings');
        break;
      case 'open-shortcuts':
        setHelpOpen(true);
        break;
    }
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => runShortcut(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      className={cn(
        'app-shell relative grid h-dvh grid-cols-[var(--sidebar-width)_0px_auto_minmax(0,1fr)] grid-rows-[env(titlebar-area-height,2.25rem)_minmax(0,1fr)] bg-page text-ink transition-[grid-template-columns] duration-slow ease-(--ease-out-strong) motion-reduce:transition-none',
        (sidebarResizing || settingsSection) && 'transition-none',
      )}
      data-wallpaper={
        wallpaper === 'plain' ? undefined : typeof wallpaper === 'string' ? wallpaper : 'custom'
      }
      style={
        {
          '--sidebar-width': sidebarDocked ? `${effectiveSidebarWidth}px` : '0px',
          '--wallpaper-image':
            typeof wallpaper === 'string' ? undefined : `url("${wallpaper.src}")`,
        } as CSSProperties
      }
    >
      <header
        className={cn(
          'col-span-full flex items-center justify-between',
          'select-none [-webkit-app-region:drag]',
          'pl-[env(titlebar-area-x,0px)] [&_button]:max-h-[env(titlebar-area-height,none)] [&_div]:max-h-[env(titlebar-area-height,none)]',
        )}
      >
        <div className="flex h-full min-w-0 items-center">
          <Tooltip content={navHidden ? '展开侧边栏' : '收起侧边栏'}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-controls="main-nav"
              ref={navButton}
              aria-expanded={!navHidden}
              aria-label={navHidden ? '展开侧边栏' : '收起侧边栏'}
              className={cn(
                '[-webkit-app-region:no-drag] ml-2 aria-expanded:bg-transparent',
                settingsSection && !narrow && 'hidden',
                !navHidden && 'opacity-70 hover:opacity-100',
              )}
              onClick={() =>
                narrow
                  ? onMobileDrawerChange?.(
                      navDrawerOpen ? null : pages.of(view)?.drawer ? 'page' : 'nav',
                    )
                  : setPreference('shellSidebarCollapsed', !sidebarCollapsed)
              }
            >
              {navHidden ? (
                narrow ? (
                  <Menu strokeWidth={1.8} />
                ) : (
                  <SquarePaddingLeft strokeWidth={1.8} />
                )
              ) : (
                <PanelLeft strokeWidth={1.8} />
              )}
            </Button>
          </Tooltip>
          {settingsSection ? (
            <Tooltip content="返回" shortcut={['Esc']}>
              <Button
                variant="ghost"
                size="sm"
                className="[-webkit-app-region:no-drag] ml-2"
                onClick={leaveSettings}
              >
                <ArrowLeft strokeWidth={1.8} />
                返回
              </Button>
            </Tooltip>
          ) : (
            <Tooltip content="后退">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="后退"
                className="[-webkit-app-region:no-drag] ml-1.5"
                disabled={!canBack}
                onClick={onBack}
              >
                <ArrowLeft strokeWidth={1.8} />
              </Button>
            </Tooltip>
          )}
          <Tooltip content="前进">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="前进"
              className="[-webkit-app-region:no-drag] ml-0.5"
              disabled={!canForward}
              onClick={onForward}
            >
              <ArrowRight strokeWidth={1.8} />
            </Button>
          </Tooltip>
          {!narrow && sidebarCollapsed && (
            <div className="[-webkit-app-region:no-drag] ml-1 flex h-full min-w-0 items-center gap-0.5">
              <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-line" />
              <Tooltip content="新对话">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-current={view === 'home' ? 'page' : undefined}
                  aria-label="新对话"
                  onClick={onOpenGeneralChat}
                >
                  <MessageCirclePlus strokeWidth={1.8} />
                </Button>
              </Tooltip>
              <div className="hidden items-center gap-0.5 lg:flex">
                {[sourcesEntry, ...visibleEntries].map((item) => {
                  const Icon = item.icon;
                  const active = item.id === 'sources' ? sourcesActive : view === item.id;
                  return (
                    <Tooltip content={item.label} key={item.id}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-current={active ? 'page' : undefined}
                        aria-label={item.label}
                        onClick={() =>
                          item.id === 'sources' ? onOpenSources() : onNavigateBusiness(item.id)
                        }
                      >
                        <Icon strokeWidth={1.8} />
                      </Button>
                    </Tooltip>
                  );
                })}
              </div>
              <div className="flex items-center lg:hidden">
                <DropdownMenu>
                  <Tooltip content="切换模块">
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label="切换模块">
                        <LayoutGrid strokeWidth={1.8} />
                      </Button>
                    </DropdownMenuTrigger>
                  </Tooltip>
                  <DropdownMenuContent align="start">
                    {[sourcesEntry, ...visibleEntries].map((item) => {
                      const Icon = item.icon;
                      const active = item.id === 'sources' ? sourcesActive : view === item.id;
                      return (
                        <DropdownMenuItem
                          key={item.id}
                          onSelect={() =>
                            item.id === 'sources' ? onOpenSources() : onNavigateBusiness(item.id)
                          }
                        >
                          <Icon strokeWidth={1.8} />
                          {item.label}
                          {active && <Check className="ml-auto" />}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <Tooltip content="设置" shortcut={settingsShortcut}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="设置"
                  onClick={() => navigate('settings')}
                >
                  <Settings strokeWidth={1.8} />
                </Button>
              </Tooltip>
            </div>
          )}
          <UpdateBadge onOpen={() => navigate('settings')} />
        </div>
        <div aria-hidden="true" className="min-w-8 flex-1" />
        <div className="flex h-full shrink-0 items-center">
          {!narrow && sidebarCollapsed && (
            <div className="[-webkit-app-region:no-drag] flex h-full items-center gap-0.5 pr-1">
              <Tooltip content="TODO">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-current={view === 'todo' ? 'page' : undefined}
                  aria-label={todoUnreadCount > 0 ? `TODO，${todoUnreadCount} 条新消息` : 'TODO'}
                  onClick={() => navigate({ page: 'todo' })}
                >
                  <SquareCheckBig
                    className={cn('size-4', todoUnreadCount > 0 && 'text-accent')}
                    strokeWidth={1.8}
                  />
                </Button>
              </Tooltip>
              <Tooltip content="通知">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={notificationCount > 0 ? `通知，${notificationCount} 条未读` : '通知'}
                  aria-current={view === 'notifications' ? 'page' : undefined}
                  className="relative"
                  onClick={() => navigate({ page: 'notifications' })}
                >
                  <Bell strokeWidth={1.8} />
                  {notificationCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 top-1 size-1.5 rounded-full bg-accent"
                    />
                  )}
                </Button>
              </Tooltip>
              <Tooltip content="全局搜索" shortcut={searchShortcut}>
                <Button variant="ghost" size="icon-sm" aria-label="搜索" onClick={onSearch}>
                  <Search strokeWidth={1.8} />
                </Button>
              </Tooltip>
              {view === 'workbench' && window.dela && (
                <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-line" />
              )}
            </div>
          )}
          {view === 'workbench' && projectId && window.dela && (
            <div className="[-webkit-app-region:no-drag] flex shrink-0 items-center gap-1 px-2">
              <SplitButton>
                <Tooltip
                  content={
                    effectiveOpenTarget === 'vscode'
                      ? vscodeOpenLabel
                      : `在 ${fileManagerName} 中打开项目`
                  }
                >
                  <SplitButtonAction
                    aria-label={
                      effectiveOpenTarget === 'vscode'
                        ? vscodeOpenLabel
                        : `在 ${fileManagerName} 中打开项目`
                    }
                    onClick={() => openProjectDirectory(effectiveOpenTarget)}
                    size="icon-sm"
                  >
                    {effectiveOpenTarget === 'vscode' ? (
                      <CodeXml className="text-accent" />
                    ) : (
                      <FolderOpen />
                    )}
                  </SplitButtonAction>
                </Tooltip>
                <SplitButtonMenu label="选择项目打开方式">
                  {!projectIsRemote && (
                    <DropdownMenuItem onSelect={() => openProjectDirectory('explorer')}>
                      <FolderOpen />
                      {fileManagerName}
                      {effectiveOpenTarget === 'explorer' && <Check className="ml-auto" />}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => openProjectDirectory('vscode')}>
                    <CodeXml className="text-accent" />
                    {projectIsRemote ? 'VS Code（SSH）' : 'VS Code'}
                    {effectiveOpenTarget === 'vscode' && <Check className="ml-auto" />}
                  </DropdownMenuItem>
                </SplitButtonMenu>
              </SplitButton>
              <Tooltip content="新建终端">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="新建终端"
                  onClick={() => projectId && useNavigationStore.getState().newTerminal(projectId)}
                >
                  <SquareTerminal strokeWidth={1.8} />
                </Button>
              </Tooltip>
              <Tooltip content="新建浏览器标签">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="新建浏览器标签"
                  onClick={() => useNavigationStore.getState().newBrowser(projectId)}
                >
                  <Globe strokeWidth={1.8} />
                </Button>
              </Tooltip>
            </div>
          )}
          {view === 'workbench' && projectId === null && window.dela && (
            <Tooltip content="新对话">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="新对话"
                className="[-webkit-app-region:no-drag] mr-1"
                onClick={() => void useNavigationStore.getState().newChat(null)}
              >
                <MessageCirclePlus strokeWidth={1.8} />
              </Button>
            </Tooltip>
          )}
          <WindowControls />
        </div>
      </header>
      <Dialog onOpenChange={setHelpOpen} open={helpOpen}>
        <DialogContent size="xl" scroll className="p-8 max-md:p-6">
          <DialogHeader className="items-start gap-4">
            <div>
              <DialogTitle className="text-lg tracking-tight">快捷键</DialogTitle>
              <DialogDescription>
                与设置 › 快捷键 同源；工作台类快捷键需焦点在工作区内。
              </DialogDescription>
            </div>
            <DialogClose className="-mr-1 -mt-1" />
          </DialogHeader>
          <div className="mt-8 grid items-start gap-x-12 gap-y-8 sm:grid-cols-2">
            {shortcutGroups().map((group) => (
              <ShortcutSection key={group.title} title={group.title}>
                {group.actions.map((action) => {
                  const keys = bindings[action.id]
                    ? acceleratorKeys(bindings[action.id], platform, action.family)
                    : null;
                  return (
                    <ShortcutRow
                      hint={keys ? undefined : '未绑定'}
                      key={action.id}
                      keys={keys ?? undefined}
                      label={action.label}
                    />
                  );
                })}
              </ShortcutSection>
            ))}
            <ShortcutSection title="鼠标">
              <ShortcutRow hint="关闭标签" label="中键点击标签" />
              <ShortcutRow hint="新建文件" label="双击目录空白处" />
            </ShortcutSection>
          </div>
        </DialogContent>
      </Dialog>
      {narrow && navDrawerOpen && (
        <div
          aria-hidden="true"
          className={cn(overlayFade, 'absolute inset-0 row-start-2 z-scrim bg-scrim')}
          onMouseDown={() => onMobileDrawerChange?.(null)}
        />
      )}
      <aside
        aria-label="主导航"
        inert={navHidden}
        className={cn(
          'flex min-h-0 flex-col overflow-hidden pb-3 text-ink',
          narrow
            ? cn(
                wallpaper === 'plain' ? drawerFromLeft : fadeIn,
                'nav-drawer absolute inset-y-0 left-0 row-start-2 z-overlay w-70 max-w-[85vw] bg-page px-2 shadow-overlay',
                !navDrawerOpen && 'hidden',
              )
            : cn(
                // 收起时延后 invisible,让文字先随宽度动画淡出;w-0 会让内容立即消失。
                'col-start-1 row-start-2 transition-[visibility] duration-0 motion-reduce:delay-0 motion-reduce:transition-none',
                sidebarCollapsed && 'invisible delay-200',
              ),
        )}
        id="main-nav"
      >
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col select-none',
            narrow ? cn('min-w-0', drawer === 'page' && 'hidden') : 'pl-2 pr-0.5',
          )}
          style={narrow ? undefined : { width: effectiveSidebarWidth }}
        >
          <div className="flex h-11 shrink-0 items-center gap-1.5 px-1">
            <span
              className={cn(
                'min-w-0 px-1 text-base font-semibold tracking-tight text-ink',
                labelFade,
                sidebarCollapsed && 'opacity-0',
              )}
            >
              {settingsSection ? '设置' : 'Dela'}
            </span>
            <div className="flex-1" />
            {!settingsSection && (
              <>
                <Tooltip content="TODO">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-current={view === 'todo' ? 'page' : undefined}
                    aria-label={todoUnreadCount > 0 ? `TODO，${todoUnreadCount} 条新消息` : 'TODO'}
                    onClick={() => navigate({ page: 'todo' })}
                  >
                    <SquareCheckBig
                      className={cn('size-4', todoUnreadCount > 0 && 'text-accent')}
                      strokeWidth={1.8}
                    />
                  </Button>
                </Tooltip>
                <Tooltip content="通知">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={
                      notificationCount > 0 ? `通知，${notificationCount} 条未读` : '通知'
                    }
                    aria-current={view === 'notifications' ? 'page' : undefined}
                    className={cn('relative', view === 'notifications' && 'bg-selected text-ink')}
                    onClick={() => navigate({ page: 'notifications' })}
                  >
                    <Bell strokeWidth={1.8} />
                    {notificationCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute right-1 top-1 size-1.5 rounded-full bg-accent"
                      />
                    )}
                  </Button>
                </Tooltip>
              </>
            )}
            <Tooltip content="全局搜索" shortcut={searchShortcut}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="搜索"
                onClick={() => {
                  onMobileDrawerChange?.(null);
                  onSearch();
                }}
              >
                <Search strokeWidth={1.8} />
              </Button>
            </Tooltip>
          </div>
          {settingsSection ? (
            !navHidden && (
              <SettingsNav
                value={settingsSection}
                onSectionChange={(section) => navigate({ page: 'settings', section })}
              />
            )
          ) : (
            <>
              <ProjectSessionNav
                activeBusinessId={visibleEntries.find((entry) => entry.id === view)?.id ?? null}
                activeProjectId={view === 'workbench' ? projectId : null}
                activeSessionId={activeSessionId}
                collapsed={!narrow && sidebarCollapsed}
                generalChatActive={view === 'home' && activeSessionId === null}
                onDeleteSession={onDeleteSession}
                onNewChat={(projectId) => navigate({ page: 'chat', projectId })}
                onNavigateBusiness={onNavigateBusiness}
                onNewProject={() => {
                  onNewProject();
                  if (narrow) onMobileDrawerChange?.(null);
                }}
                onOpenGeneralChat={() => {
                  onOpenGeneralChat();
                  if (narrow) onMobileDrawerChange?.(null);
                }}
                onOpenProject={(id) => {
                  onOpenProject(id);
                  if (narrow) onMobileDrawerChange?.(null);
                }}
                onOpenSession={onOpenSession}
                onOpenSources={() => {
                  onOpenSources();
                  if (narrow) onMobileDrawerChange?.(null);
                }}
                runBadge={runBadge}
                sessionsByProject={sessionsByProject}
                sourcesActive={sourcesActive}
              />
              <div
                className="grid shrink-0 gap-0.5 pt-2"
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse' && sidebarDocked)
                    setQuickPanel((current) => current ?? 'hover');
                }}
                onPointerLeave={() => {
                  setQuickPanel((current) => (current === 'hover' ? null : current));
                }}
              >
                <Popover
                  open={sidebarDocked && (quickPanel === 'hover' || quickPanel === 'keyboard')}
                  onOpenChange={(open) => {
                    if (!open) setQuickPanel(null);
                  }}
                >
                  <PopoverAnchor asChild>
                    <button
                      ref={settingsButton}
                      className={navRow(false)}
                      onClick={() => navigate('settings')}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowUp' && sidebarDocked) {
                          event.preventDefault();
                          setQuickPanel('keyboard');
                        }
                      }}
                      type="button"
                    >
                      <Settings className={navIcon(false)} strokeWidth={1.8} />
                      <span
                        className={cn(
                          'truncate',
                          labelFade,
                          !narrow && sidebarCollapsed && 'opacity-0',
                        )}
                      >
                        设置
                      </span>
                    </button>
                  </PopoverAnchor>
                  <PopoverContent
                    side="top"
                    align="start"
                    className="grid w-48 gap-2 p-2.5 shadow-btn"
                    aria-label="快捷设置"
                    onOpenAutoFocus={(event) => {
                      if (quickPanel !== 'keyboard') event.preventDefault();
                    }}
                    onCloseAutoFocus={(event) => event.preventDefault()}
                    onEscapeKeyDown={() => {
                      if (quickPanel === 'keyboard') settingsButton.current?.focus();
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-ink-3">主题</span>
                      <SegmentedControl<ThemePreference>
                        aria-label="主题"
                        className="w-28"
                        options={['light', 'system', 'dark']}
                        labels={{ light: '浅色', system: '跟随系统', dark: '深色' }}
                        icons={{ light: Sun, system: Monitor, dark: Moon }}
                        iconOnly
                        value={theme}
                        onValueChange={onThemeChange}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
                      <span className="text-xs font-medium text-ink-3">界面缩放</span>
                      <div className="flex items-center gap-1" role="group" aria-label="界面缩放">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="缩小界面"
                          disabled={zoom === zoomLevels[0]}
                          onClick={() => stepZoom(-1)}
                        >
                          <Minus />
                        </Button>
                        <Tooltip content="恢复默认缩放">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="w-12 px-1 tabular-nums"
                            aria-label="恢复默认缩放"
                            onClick={() => stepZoom(0)}
                          >
                            {Math.round(zoom * 100)}%
                          </Button>
                        </Tooltip>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="放大界面"
                          disabled={zoom === zoomLevels.at(-1)}
                          onClick={() => stepZoom(1)}
                        >
                          <Plus />
                        </Button>
                      </div>
                    </div>
                    <div className="grid gap-1 border-t border-line pt-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="-mx-1.5 justify-between px-1.5 text-ink-3"
                        onClick={() => {
                          setQuickPanel(null);
                          setHelpOpen(true);
                        }}
                      >
                        快捷键
                        <span className="grid size-7 place-items-center">
                          <Keyboard aria-hidden="true" />
                        </span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="-mx-1.5 justify-between px-1.5 text-ink-3"
                        onClick={() => {
                          navigate('settings');
                          void runUpdateAction('check');
                        }}
                      >
                        检查更新
                        <span className="grid size-7 place-items-center">
                          <RefreshCw aria-hidden="true" />
                        </span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="-mx-1.5 justify-between px-1.5 text-ink-3"
                        onClick={() => setQuickPanel('feedback')}
                      >
                        反馈建议
                        <span className="grid size-7 place-items-center">
                          <Send aria-hidden="true" />
                        </span>
                      </Button>
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
            </>
          )}
        </div>
        <div
          className={cn(
            'min-h-0 min-w-0 flex-1 flex-col',
            narrow && drawer === 'page' ? cn('flex', fadeIn) : 'hidden',
          )}
        >
          <div className="flex h-11 shrink-0 items-center px-1">
            <button
              aria-label="返回主菜单"
              className={navRow(false)}
              onClick={() => onMobileDrawerChange?.('nav')}
              type="button"
            >
              <ChevronLeft className="size-4" strokeWidth={1.8} />
              <span>主菜单</span>
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col" ref={onDrawerSlot} />
        </div>
      </aside>
      <Resizable
        className={cn(
          'col-start-3 row-start-2 z-10 mt-4 border-transparent',
          !sidebarDocked && 'hidden',
        )}
        label="调整侧边栏宽度"
        max={360}
        min={200}
        onValueChange={setSidebarWidth}
        onResizingChange={setSidebarResizing}
        value={sidebarWidth}
      />
      <main
        className={cn(
          'relative col-start-3 col-end-5 row-start-2 flex min-w-0 flex-col overflow-hidden rounded-tl-window border-l border-t border-line bg-surface transition-[padding] duration-slow ease-(--ease-out-strong) motion-reduce:transition-none',
          (sidebarResizing || settingsSection) && 'transition-none',
          sidebarDocked && 'pl-1',
          'max-md:rounded-none max-md:border-0 inert:isolate',
        )}
        id="app-main"
        inert={narrow && navDrawerOpen}
      >
        {children}
        {quickPanel === 'feedback' && <FeedbackDialog onClose={() => setQuickPanel(null)} />}
        <Toaster />
        <Lightbox />
      </main>
    </div>
  );
}
