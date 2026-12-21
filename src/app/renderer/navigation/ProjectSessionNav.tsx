// 顶部功能入口与按项目分组的会话历史；会话数据与运行徽标由接入方注入。
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@dela/ui/button';
import { useDismissOnOutsidePointer } from '../../../ui/hooks/use-dismiss-on-outside-pointer';
import { CollapsibleChevron } from '../../../ui/collapsible';
import {
  MessageCirclePlus,
  Server,
  Folder,
  FolderOpen,
  MoreHorizontal,
  Plus,
  SlidersHorizontal,
  SquarePen,
  Pencil,
  Pin,
  PinOff,
  Archive,
  Trash2,
  List,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@dela/ui/popover';
import { Switch } from '../../../ui/switch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@dela/ui/dropdown-menu';
import { EntryDialogs, type EntryDialogRequest } from '../workspace/entry-dialogs';
import { automationClient } from '../../../modules/automation/view';
import { cn } from '@dela/ui/lib/cn';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import { remoteAccent } from '../../../modules/remotes/view';
import { sourcesEntry, useVisibleNavEntries, useNavigationEntries } from './entries';
import { showToast } from '@dela/ui/toast';
import { SessionRow, type NavSessionSummary, type SessionRunBadge } from './SessionRow';
import { usePreferences } from '../shell/preferences';
import { useTreeState } from './store';
import { refreshSessionLists, chatClient } from '../../../modules/chat/view';
import { closeTabEverywhere } from '../workbench/layout-store';
import { Input } from '@dela/ui/input';
import { purgeRemovedEntries } from '../workbench/removed-cleanup';
import { navIcon, navRow, navSectionTitle, rowActions } from './nav-styles';
import { ProjectHoverCard } from './ProjectHoverCard';
import { useRemoteConnections } from './remote-connections';
import { workspaceClient, useWorkspaceStore } from '../../../modules/workspace/view';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@dela/ui/dialog';
import { errorMessage } from '@dela/platform/contract';
import type { NavTargets } from '../../module';
import { projectHeaders, projectMenus } from '../../views';

const fileManagerName = window.dela?.platform === 'darwin' ? 'Finder' : '资源管理器';

export type { NavSessionSummary, SessionRunBadge };

export type BusinessNavId = keyof NavTargets | `app:${string}`;

const RECENT_SESSIONS = 10;

const labelFade = 'transition-opacity duration-slow ease-out';

function NavEntriesCustomizer({ collapsed = false }: { collapsed?: boolean }) {
  const [open, setOpen] = useState(false);
  const entries = useNavigationEntries();
  const pinned = usePreferences((state) => state.pinnedApps);
  const setPreference = usePreferences((state) => state.setPreference);
  const setEntryVisible = usePreferences((state) => state.setNavEntryVisible);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button className={navRow(false)} title="自定义导航" type="button">
          <SlidersHorizontal className={navIcon(false)} strokeWidth={1.8} />
          <span className={cn('truncate', labelFade, collapsed && 'opacity-0')}>自定义导航</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56" hideWhenDetached side="right">
        {entries.map((entry) => {
          const Icon = entry.icon;
          return (
            <div
              className="flex h-8 items-center gap-2.5 rounded-control px-2 text-sm text-ink-2"
              key={entry.id}
            >
              <Icon className="size-4 shrink-0 text-ink-3" strokeWidth={1.8} />
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              <Switch
                aria-label={`在导航中显示${entry.label}`}
                checked={entry.visible}
                onCheckedChange={(next) => {
                  if (!('pin' in entry)) return setEntryVisible(entry.id, next);
                  if (entry.preference) return setEntryVisible(entry.preference, next);
                  setPreference(
                    'pinnedApps',
                    next ? [...pinned, entry.pin] : pinned.filter((key) => key !== entry.pin),
                  );
                }}
              />
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

function SectionHeader({
  sectionId,
  label,
  open,
  collapsed = false,
  children,
}: {
  sectionId: string;
  label: string;
  open: boolean;
  collapsed?: boolean;
  children?: ReactNode;
}) {
  const toggleSection = useTreeState((state) => state.toggleSection);
  return (
    <div className={cn(navSectionTitle, 'sticky top-0 z-10 flex items-center gap-1 bg-page pr-1')}>
      <button
        aria-expanded={open}
        className={cn(
          'flex flex-1 items-center gap-1 self-stretch rounded-chip transition-colors duration-base hover:text-ink-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
          labelFade,
          collapsed && 'opacity-0',
        )}
        onClick={() => toggleSection(sectionId)}
        type="button"
      >
        {label}
        <CollapsibleChevron open={open} />
      </button>
      {children}
    </div>
  );
}

export function ProjectSessionNav({
  sessionsByProject,
  runBadge,
  onOpenSession,
  onDeleteSession,
  activeSessionId = null,
  onOpenProject,
  onNewProject,
  onNewChat,
  onOpenGeneralChat,
  generalChatActive = false,
  onOpenSources,
  sourcesActive = false,
  activeProjectId = null,
  onNavigateBusiness,
  activeBusinessId = null,
  collapsed = false,
}: {
  sessionsByProject: Record<string, NavSessionSummary[]>;
  runBadge: (sessionId: string) => SessionRunBadge;
  onOpenSession: (sessionId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  activeSessionId?: string | null;
  onOpenProject: (projectId: string) => void;
  onNewProject: () => void;
  onNewChat: (projectId: string | null) => void;
  onOpenGeneralChat: () => void;
  generalChatActive?: boolean;
  onOpenSources?: () => void;
  sourcesActive?: boolean;
  activeProjectId?: string | null;
  onNavigateBusiness?: (id: BusinessNavId) => void;
  activeBusinessId?: BusinessNavId | null;
  collapsed?: boolean;
}) {
  const entries = useWorkspaceStore((s) => s.workspace.entries);
  const visibleEntries = useVisibleNavEntries();
  const openProjects = useTreeState((s) => s.openProjects);
  const toggleProject = useTreeState((s) => s.toggleProject);
  const fullSessionLists = useTreeState((s) => s.fullSessionLists);
  const toggleFullSessionList = useTreeState((s) => s.toggleFullSessionList);
  const collapsedSections = useTreeState((s) => s.collapsedSections);
  const pinnedOpen = !collapsedSections.includes('pinned');
  const projectsOpen = !collapsedSections.includes('projects');
  const chatsOpen = !collapsedSections.includes('chats');
  const generalSessions = sessionsByProject.general ?? [];
  const generalUnpinned = generalSessions.filter((session) => !session.pinned);
  const generalFull = fullSessionLists.includes('general');
  const generalVisible = generalFull ? generalUnpinned : generalUnpinned.slice(0, RECENT_SESSIONS);
  const preferences = usePreferences((state) => state.projectNav);
  const setProjectPreference = usePreferences((state) => state.patchProjectNav);
  const connections = useRemoteConnections();
  const projects = entries
    .filter((entry) => entry.kind === 'project')
    .sort(
      (a, b) =>
        Number(Boolean(preferences[b.id]?.pinned)) - Number(Boolean(preferences[a.id]?.pinned)),
    );
  // 自动化状态快照由主进程推入同一查询键（见 query-events），runs 即定时任务的全部会话。
  const automationState = useQuery({
    queryKey: ['automation', 'state'],
    queryFn: () => automationClient.state(),
  });
  const automationSessionIds = new Set(
    automationState.data?.runs.map((run) => run.sessionId) ?? [],
  );
  const [entryRequest, setEntryRequest] = useState<EntryDialogRequest | null>(null);
  const [sectionProjectId, setSectionProjectId] = useState<string | null>(null);
  const [sectionName, setSectionName] = useState('');
  const [archiving, setArchiving] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState<string | null>(null);
  useDismissOnOutsidePointer(confirmArchive !== null, '[data-archive-confirm]', () =>
    setConfirmArchive(null),
  );
  const sectionNames = [
    ...new Set(
      Object.values(preferences)
        .map((pref) => pref.section)
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  const runAction = async (title: string, action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (cause) {
      showToast({ variant: 'error', title, description: errorMessage(cause) });
    }
  };
  const hidden = cn('truncate', labelFade, collapsed && 'opacity-0');

  const sessionGroup = (
    project: WorkspaceEntry,
    sessions: NavSessionSummary[],
    groupActive: boolean,
  ) => {
    const key = project.id;
    const label = project.name;
    const expanded = openProjects.includes(key);
    const Icon = project.remoteId ? Server : expanded ? FolderOpen : Folder;
    const accent = project.remoteId ? { color: remoteAccent(project.remoteId, 'text') } : undefined;
    const full = fullSessionLists.includes(key);
    const unpinned = sessions.filter((session) => !session.pinned);
    const visible = full ? unpinned : unpinned.slice(0, RECENT_SESSIONS);
    // 会话行已高亮时项目行不再叠加底色：位置强调只落在最深的一个可见行上。
    const shownActiveSession =
      expanded && visible.some((session) => session.id === activeSessionId);
    const rowActive =
      groupActive &&
      !shownActiveSession &&
      !sessions.some((session) => session.pinned && session.id === activeSessionId);
    return (
      <div key={key} className="min-w-0">
        <div
          className={cn(
            navRow(rowActive),
            'group group/nav relative pl-2 -outline-offset-2 outline-accent has-[>button:focus-visible]:outline-2',
          )}
        >
          <ProjectHoverCard
            project={project}
            connection={project.remoteId ? connections[project.remoteId] : undefined}
          >
            <button
              aria-current={rowActive ? 'page' : undefined}
              aria-expanded={expanded}
              className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-control text-left focus-visible:outline-none"
              onClick={() => toggleProject(key)}
              type="button"
            >
              <Icon className={navIcon(rowActive)} strokeWidth={1.8} style={accent} />
              <span
                className={cn('sidebar-title min-w-0 flex-1', labelFade, collapsed && 'opacity-0')}
              >
                {label}
              </span>
            </button>
          </ProjectHoverCard>
          {!collapsed && (
            <div
              className={cn(rowActions, rowActive ? 'bg-selected' : 'bg-page group-hover:bg-hover')}
            >
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`${label} 的项目菜单`}
                    title="项目菜单"
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="right" className="w-48">
                  <DropdownMenuItem onSelect={() => onOpenProject(key)}>
                    <FolderOpen />
                    打开项目
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      setProjectPreference(key, { pinned: !preferences[key]?.pinned })
                    }
                  >
                    {preferences[key]?.pinned ? <PinOff /> : <Pin />}
                    {preferences[key]?.pinned ? '取消置顶' : '置顶'}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setEntryRequest({ action: 'rename', id: key })}>
                    <Pencil />
                    编辑项目
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <List />
                      移动到分组
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-40 min-w-0">
                      <DropdownMenuItem onSelect={() => setProjectPreference(key, { section: '' })}>
                        默认分组
                      </DropdownMenuItem>
                      {sectionNames.map((name) => (
                        <DropdownMenuItem
                          key={name}
                          onSelect={() => setProjectPreference(key, { section: name })}
                        >
                          <span className="truncate" title={name}>
                            {name}
                          </span>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => {
                          setSectionProjectId(key);
                          setSectionName('');
                        }}
                      >
                        <Plus />
                        新建分组
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  {!project.remoteId && (
                    <DropdownMenuItem
                      onSelect={() =>
                        void runAction('打开目录失败', async () => workspaceClient.openLocal(key))
                      }
                    >
                      <FolderOpen />在{fileManagerName}中显示
                    </DropdownMenuItem>
                  )}
                  {!project.remoteId && projectMenus.length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      {projectMenus.map((Menu, index) => (
                        <Menu key={index} projectId={key} />
                      ))}
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={archiving} onSelect={() => setConfirmArchive(key)}>
                    <Archive />
                    归档项目对话
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setEntryRequest({ action: 'remove', id: key })}
                  >
                    <Trash2 />
                    移除项目
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`在 ${label} 中新建对话`}
                title="新对话"
                onClick={() => onNewChat(key)}
              >
                <SquarePen />
              </Button>
            </div>
          )}
        </div>
        {confirmArchive === key && (
          <div className="flex items-center gap-2 py-1 pl-8">
            <Button
              data-archive-confirm=""
              size="sm"
              variant="destructive"
              disabled={archiving}
              onClick={() =>
                void runAction('归档失败', async () => {
                  if (!window.dela) throw new Error('会话管理仅在桌面端可用');
                  setArchiving(true);
                  try {
                    const ids = await chatClient.archiveProject(key);
                    ids.forEach((id) => closeTabEverywhere(`chat:${id}`));
                    await refreshSessionLists();
                    setConfirmArchive(null);
                  } catch (cause) {
                    setArchiving(false);
                    throw cause;
                  }
                  setArchiving(false);
                })
              }
            >
              确认归档全部对话
            </Button>
          </div>
        )}
        {expanded && (
          <div className="grid grid-cols-1 gap-px pb-1">
            {sessions.length === 0 && (
              <p className="flex h-7 items-center pl-8 pr-2 text-sm text-ink-3">无对话记录</p>
            )}
            {visible.map((session) => (
              <SessionRow
                active={session.id === activeSessionId}
                badge={runBadge(session.id)}
                key={session.id}
                onDelete={onDeleteSession}
                onOpen={onOpenSession}
                scheduled={automationSessionIds.has(session.id)}
                session={session}
              />
            ))}
            {unpinned.length > RECENT_SESSIONS && (
              <button
                className="flex h-7 items-center rounded-control pl-8 pr-2 text-left text-xs text-ink-3 transition-colors duration-base hover:bg-hover hover:text-ink-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                onClick={() => toggleFullSessionList(key)}
                type="button"
              >
                {full ? '收起' : `显示更多（${unpinned.length - RECENT_SESSIONS}）`}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav aria-label="常用入口" className="grid shrink-0 gap-px border-b border-line pb-1">
        <button
          aria-current={generalChatActive ? 'page' : undefined}
          className={navRow(generalChatActive)}
          onClick={onOpenGeneralChat}
          type="button"
        >
          <MessageCirclePlus className={navIcon(generalChatActive)} strokeWidth={1.8} />
          <span className={hidden}>新对话</span>
        </button>
        {sourcesEntry && (
          <button
            aria-current={sourcesActive ? 'page' : undefined}
            className={navRow(sourcesActive)}
            onClick={onOpenSources}
            type="button"
          >
            <sourcesEntry.icon className={navIcon(sourcesActive)} strokeWidth={1.8} />
            <span className={hidden}>{sourcesEntry.label}</span>
          </button>
        )}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden md:-mr-0.5 md:scrollbar-gutter-stable">
        <nav aria-label="功能入口" className="grid gap-px pt-1">
          {visibleEntries.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeBusinessId;
            return (
              <button
                aria-current={active ? 'page' : undefined}
                className={navRow(active)}
                key={item.id}
                onClick={() => onNavigateBusiness?.(item.id)}
                type="button"
              >
                {'logo' in item && item.logo ? (
                  <img alt="" className={navIcon(active)} src={item.logo} />
                ) : (
                  <Icon className={navIcon(active)} strokeWidth={1.8} />
                )}
                <span className={hidden}>{item.label}</span>
              </button>
            );
          })}
          <NavEntriesCustomizer collapsed={collapsed} />
        </nav>
        {(projects.some((project) => preferences[project.id]?.pinned) ||
          projects.some((project) =>
            sessionsByProject[project.id]?.some((session) => session.pinned),
          ) ||
          generalSessions.some((session) => session.pinned)) && (
          <section aria-label="置顶" className="mt-5 grid content-start gap-px">
            <SectionHeader
              collapsed={collapsed}
              label="置顶"
              open={pinnedOpen}
              sectionId="pinned"
            />
            {pinnedOpen && (
              <>
                {projects
                  .filter((project) => preferences[project.id]?.pinned)
                  .map((project) =>
                    sessionGroup(
                      project,
                      sessionsByProject[project.id] ?? [],
                      project.id === activeProjectId,
                    ),
                  )}
                {projects.flatMap((project) =>
                  (sessionsByProject[project.id] ?? [])
                    .filter((session) => session.pinned)
                    .map((session) => (
                      <SessionRow
                        key={session.id}
                        session={session}
                        active={session.id === activeSessionId}
                        onOpen={onOpenSession}
                        onDelete={onDeleteSession}
                        scheduled={automationSessionIds.has(session.id)}
                      />
                    )),
                )}
                {generalSessions
                  .filter((session) => session.pinned)
                  .map((session) => (
                    <SessionRow
                      key={session.id}
                      session={session}
                      active={session.id === activeSessionId}
                      onOpen={onOpenSession}
                      onDelete={onDeleteSession}
                      scheduled={automationSessionIds.has(session.id)}
                    />
                  ))}
              </>
            )}
          </section>
        )}
        <section aria-label="项目" className="mt-5 grid content-start gap-px">
          <SectionHeader
            collapsed={collapsed}
            label="项目"
            open={projectsOpen}
            sectionId="projects"
          >
            {projectHeaders.map((Header, index) => (
              <Header key={index} />
            ))}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="新建项目"
              onClick={onNewProject}
              title="新建项目"
            >
              <Plus strokeWidth={1.8} />
            </Button>
          </SectionHeader>
          {projectsOpen &&
            ['', ...sectionNames].map((section) => (
              <div key={section} className="min-w-0">
                {section &&
                  projects.some(
                    (project) =>
                      !preferences[project.id]?.pinned &&
                      preferences[project.id]?.section === section,
                  ) && <p className={cn(navSectionTitle, 'pt-3 font-normal')}>{section}</p>}
                {projects
                  .filter(
                    (project) =>
                      !preferences[project.id]?.pinned &&
                      (preferences[project.id]?.section ?? '') === section,
                  )
                  .map((project) =>
                    sessionGroup(
                      project,
                      sessionsByProject[project.id] ?? [],
                      project.id === activeProjectId,
                    ),
                  )}
              </div>
            ))}
        </section>
        <section aria-label="对话" className="mt-5 grid content-start gap-px">
          <SectionHeader collapsed={collapsed} label="对话" open={chatsOpen} sectionId="chats">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="新建对话"
              onClick={() => onNewChat(null)}
              title="新建对话"
            >
              <Plus strokeWidth={1.8} />
            </Button>
          </SectionHeader>
          {chatsOpen && generalUnpinned.length > 0 && (
            <div className="grid grid-cols-1 gap-px pb-1">
              {generalVisible.map((session) => (
                <SessionRow
                  active={session.id === activeSessionId}
                  key={session.id}
                  onDelete={onDeleteSession}
                  onOpen={onOpenSession}
                  scheduled={automationSessionIds.has(session.id)}
                  session={session}
                />
              ))}
              {generalUnpinned.length > RECENT_SESSIONS && (
                <button
                  className="flex h-7 items-center rounded-control pl-8 pr-2 text-left text-xs text-ink-3 transition-colors duration-base hover:bg-hover hover:text-ink-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  onClick={() => toggleFullSessionList('general')}
                  type="button"
                >
                  {generalFull ? '收起' : `显示更多（${generalUnpinned.length - RECENT_SESSIONS}）`}
                </button>
              )}
            </div>
          )}
        </section>
      </div>
      <EntryDialogs
        request={entryRequest}
        onClose={() => setEntryRequest(null)}
        onRemoved={purgeRemovedEntries}
      />
      <Dialog
        open={sectionProjectId !== null}
        onOpenChange={(open) => {
          if (!open) setSectionProjectId(null);
        }}
      >
        <DialogContent size="sm">
          <DialogTitle>新建项目分组</DialogTitle>
          <DialogDescription>将当前项目放入此分组。</DialogDescription>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = sectionName.trim();
              if (sectionProjectId && name) {
                setProjectPreference(sectionProjectId, { section: name });
                setSectionProjectId(null);
              }
            }}
          >
            <Input
              aria-label="分组名称"
              className="my-4"
              value={sectionName}
              maxLength={80}
              onChange={(event) => setSectionName(event.target.value)}
              autoFocus
            />
            <DialogFooter className="mt-0">
              <Button onClick={() => setSectionProjectId(null)} variant="ghost">
                取消
              </Button>
              <Button type="submit" disabled={!sectionName.trim()}>
                创建
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
