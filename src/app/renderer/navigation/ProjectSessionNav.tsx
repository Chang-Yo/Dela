// 顶部功能入口与按项目分组的会话历史；会话数据与运行徽标由接入方注入。
import { useId, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SESSION_LIST_LIMIT } from '../../../core/protocol/agent';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { InlineConfirm } from '../../../ui/inline-confirm';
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
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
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
} from '../../../ui/dropdown-menu';
import { EntryDialogs, type EntryDialogRequest } from '../workspace/entry-dialogs';
import { automationClient } from '../../../modules/automation/view';
import { cn } from '../../../ui/lib/cn';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import { remoteAccent } from '../../../modules/remotes/view';
import { sourcesEntry, useVisibleNavEntries } from './entries';
import { showToast } from '../../../ui/toast';
import { SessionRow, type NavSessionSummary, type SessionRunBadge } from './SessionRow';
import { usePreferences } from '../shell/preferences';
import { useTreeState } from './store';
import { refreshSessionLists, chatClient } from '../../../modules/chat/view';
import { closeSessionTabs } from '../workbench/layout-store';
import { Input } from '../../../ui/input';
import { purgeRemovedEntries } from '../workbench/removed-cleanup';
import { navIcon, navRow, navSectionTitle, rowActions } from './nav-styles';
import { ProjectHoverCard } from './ProjectHoverCard';
import { useRemoteConnections } from './remote-connections';
import { workspaceClient, useWorkspaceStore } from '../../../modules/workspace/view';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../../../ui/dialog';
import { errorMessage } from '../../../core/protocol/contract';
import { ErrorText } from '../../../ui/error-text';
import type { NavTargets } from '../../module';
import { pages, projectHeaders, projectMenus } from '../../views';

const fileManagerName = window.dela?.platform === 'darwin' ? 'Finder' : '资源管理器';

export type { NavSessionSummary, SessionRunBadge };

export type BusinessNavId = keyof NavTargets;

const RECENT_SESSIONS = 10;

const labelFade = 'transition-opacity duration-slow ease-out';

type SectionRequest =
  | { action: 'create'; projectId?: string }
  | { action: 'rename'; name: string }
  | { action: 'remove'; name: string };

function ProjectSectionDialog({
  request,
  names,
  onClose,
}: {
  request: SectionRequest;
  names: string[];
  onClose: () => void;
}) {
  const original = request.action === 'rename' ? request.name : '';
  const [draft, setDraft] = useState(original);
  const errorId = useId();
  const name = draft.trim();
  const duplicate = name !== original && (name === '默认分组' || names.includes(name));
  const canSave = name.length > 0 && name !== original && !duplicate;
  const createSection = usePreferences((state) => state.createProjectSection);
  const renameSection = usePreferences((state) => state.renameProjectSection);

  if (request.action === 'remove') {
    return (
      <ConfirmDialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={<span className="wrap-anywhere">移除分组「{request.name}」？</span>}
        description="组内项目将回到默认分组，项目文件和对话都会保留。"
        confirmLabel="移除分组"
        destructive
        onConfirm={() => {
          renameSection(request.name, '');
          onClose();
        }}
      />
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <DialogTitle>{request.action === 'rename' ? '重命名分组' : '新建项目分组'}</DialogTitle>
        <DialogDescription>
          {request.action === 'rename'
            ? '输入新的分组名称。'
            : request.projectId
              ? '将当前项目放入此分组。'
              : '创建后，可通过项目菜单将项目移入此分组。'}
        </DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            if (request.action === 'create') createSection(name, request.projectId);
            else renameSection(original, name);
            onClose();
          }}
        >
          <Input
            aria-describedby={duplicate ? errorId : undefined}
            aria-label="分组名称"
            aria-invalid={duplicate}
            className="mt-4"
            maxLength={80}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={request.action === 'create' ? '例如：课程、科研' : undefined}
            value={draft}
            autoFocus
          />
          {duplicate && (
            <ErrorText className="mt-1.5" id={errorId}>
              该分组名称已存在。
            </ErrorText>
          )}
          <DialogFooter className="mt-4">
            <Button onClick={onClose} variant="ghost">
              取消
            </Button>
            <Button type="submit" disabled={!canSave}>
              {request.action === 'rename' ? '保存' : '创建'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NavEntriesCustomizer({ collapsed = false }: { collapsed?: boolean }) {
  const [open, setOpen] = useState(false);
  const hiddenEntries = usePreferences((state) => state.hiddenNavEntries);
  const setEntryVisible = usePreferences((state) => state.setNavEntryVisible);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Tooltip content="自定义导航">
        <PopoverTrigger asChild>
          <button className={navRow(false)} type="button">
            <SlidersHorizontal className={navIcon(false)} strokeWidth={1.8} />
            <span className={cn('truncate', labelFade, collapsed && 'opacity-0')}>自定义导航</span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="start" className="w-56" hideWhenDetached side="right">
        {pages.nav.map((entry) => {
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
                checked={!hiddenEntries.includes(entry.id)}
                onCheckedChange={(next) => setEntryVisible(entry.id, next)}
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
    <div
      className={cn(
        navSectionTitle,
        'nav-section sticky top-0 z-10 flex h-7 items-center gap-1 bg-page py-0 pr-1',
      )}
    >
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
  const projectSections = usePreferences((state) => state.projectSections);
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
  const [sectionRequest, setSectionRequest] = useState<SectionRequest | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState<string | null>(null);
  useDismissOnOutsidePointer(confirmArchive !== null, '[data-archive-confirm]', () =>
    setConfirmArchive(null),
  );
  // 旧版只在项目上记录分组，按原顺序保留仍在使用的分组。
  const projectIds = new Set(projects.map((project) => project.id));
  const legacySections = new Set<string>();
  for (const [id, { section }] of Object.entries(preferences)) {
    if (section && projectIds.has(id) && !projectSections.includes(section)) {
      legacySections.add(section);
    }
  }
  const sectionNames = [...legacySections, ...projectSections];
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
    // 归档返回的编号还包含旁问和子 Agent。历史列表达到上限后，界面只说明范围。
    const archiveScope = sessions.length < SESSION_LIST_LIMIT ? ` ${sessions.length} 条` : '全部';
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
            <div className={rowActions}>
              <DropdownMenu>
                <Tooltip content="项目菜单">
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-xs" aria-label={`${label} 的项目菜单`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                </Tooltip>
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
                        onSelect={() => setSectionRequest({ action: 'create', projectId: key })}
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
                  <DropdownMenuItem
                    disabled={archiving || sessions.length === 0}
                    onSelect={() => setConfirmArchive(key)}
                  >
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
              <Tooltip content="新对话">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`在 ${label} 中新建对话`}
                  onClick={() => onNewChat(key)}
                >
                  <SquarePen />
                </Button>
              </Tooltip>
            </div>
          )}
        </div>
        {confirmArchive === key && (
          <div className="flex items-center py-1 pl-8">
            <InlineConfirm
              busy={archiving}
              confirmLabel={`确认归档${archiveScope}`}
              onCancel={() => setConfirmArchive(null)}
              onConfirm={() =>
                void runAction('归档失败', async () => {
                  if (!window.dela) throw new Error('对话管理仅在桌面端可用');
                  setArchiving(true);
                  try {
                    const ids = await chatClient.archiveProject(key);
                    ids.forEach(closeSessionTabs);
                    await refreshSessionLists();
                    setConfirmArchive(null);
                    if (ids.length > 0)
                      showToast({
                        variant: 'success',
                        title: `已归档${archiveScope}对话`,
                        description: '可在「设置 › 已归档对话」中恢复。',
                      });
                  } catch (cause) {
                    setArchiving(false);
                    throw cause;
                  }
                  setArchiving(false);
                })
              }
              size="xs"
            />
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
        <button
          aria-current={sourcesActive ? 'page' : undefined}
          className={navRow(sourcesActive)}
          onClick={onOpenSources}
          type="button"
        >
          <sourcesEntry.icon className={navIcon(sourcesActive)} strokeWidth={1.8} />
          <span className={hidden}>{sourcesEntry.label}</span>
        </button>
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
                <Icon className={navIcon(active)} strokeWidth={1.8} />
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
            <Tooltip content="新建项目">
              <Button variant="ghost" size="icon-xs" aria-label="新建项目" onClick={onNewProject}>
                <Plus strokeWidth={1.8} />
              </Button>
            </Tooltip>
          </SectionHeader>
          {projectsOpen &&
            ['', ...sectionNames].map((section) => {
              const sectionProjects = projects.filter(
                (project) =>
                  !preferences[project.id]?.pinned &&
                  (preferences[project.id]?.section ?? '') === section,
              );
              return (
                <div key={section} className="min-w-0">
                  {section && (
                    <div
                      className={cn(
                        navSectionTitle,
                        'group mt-2 flex h-7 items-center gap-1 py-0 pr-1 font-normal',
                      )}
                    >
                      <span className={cn('flex-1', hidden)} title={section}>
                        {section}
                      </span>
                      {!collapsed && (
                        <DropdownMenu>
                          <Tooltip content="分组菜单">
                            <DropdownMenuTrigger asChild>
                              <Button
                                aria-label={`${section} 的分组菜单`}
                                className="opacity-0 transition-opacity duration-base group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100 max-md:opacity-100"
                                size="icon-xs"
                                variant="ghost"
                              >
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                          </Tooltip>
                          <DropdownMenuContent align="start" side="right" className="w-40">
                            <DropdownMenuItem
                              onSelect={() =>
                                setSectionRequest({ action: 'rename', name: section })
                              }
                            >
                              <Pencil />
                              重命名
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => setSectionRequest({ action: 'create' })}
                            >
                              <Plus />
                              新建分组
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() =>
                                setSectionRequest({ action: 'remove', name: section })
                              }
                            >
                              <Trash2 />
                              移除分组
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  )}
                  {sectionProjects.length > 0
                    ? sectionProjects.map((project) =>
                        sessionGroup(
                          project,
                          sessionsByProject[project.id] ?? [],
                          project.id === activeProjectId,
                        ),
                      )
                    : section &&
                      !collapsed && (
                        <p className="px-2 py-1 text-xs text-ink-3">暂无项目，可从项目菜单移入</p>
                      )}
                </div>
              );
            })}
        </section>
        <section aria-label="对话" className="mt-5 grid content-start gap-px">
          <SectionHeader collapsed={collapsed} label="对话" open={chatsOpen} sectionId="chats">
            <Tooltip content="新建对话">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="新建对话"
                onClick={() => onNewChat(null)}
              >
                <Plus strokeWidth={1.8} />
              </Button>
            </Tooltip>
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
      {sectionRequest && (
        <ProjectSectionDialog
          request={sectionRequest}
          names={sectionNames}
          onClose={() => setSectionRequest(null)}
        />
      )}
    </div>
  );
}
