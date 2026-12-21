import { documentAgent } from '../extensions/document-agent';
import { readLibrarySource } from '../../views';
import { useEffect, type ReactNode } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import type { TabId } from '@dela/workbench/layout';
import {
  ChatTabSourceProvider,
  type ChatTabSource,
  type ReferenceEntry,
  type ReferenceSource,
  ChatHome,
  chatClient,
  referenceEntryCandidates,
  useSessions,
} from '../../../modules/chat/view';
import {
  useDocumentDrafts,
  ContentLoaderProvider,
  parseDocumentTabId,
  revealDocumentLine,
  type ContentLoader,
  type LoadedDocument,
} from '../../../modules/document/view';
import { closeTabEverywhere, useWorkbenchLayout } from './layout-store';
import { useShortcuts } from '../shell/shortcuts';
import { parseRemoteNodeId, remoteNodeId } from '../../../modules/remotes/contract';
import { matchShortcut, acceleratorKeys } from '../../../modules/settings/contract';
import { walkGroups } from '@dela/workbench/layout-schema';
import { purgeRemovedEntries } from './removed-cleanup';
import { Workbench } from './Workbench';
import { EntryDialogs } from '../workspace/entry-dialogs';
import { useEntryDialog } from '../workspace/entry-dialog-store';
import { prefillNoteText, type EntryAction } from '../workspace/entry-actions';
import { ancestorChainOf, useTreeState } from '../navigation/store';
import { useLocalReferences } from '../navigation/remote-references';
import { documentTabId, useNavigationStore } from '../navigation/view';
import { currentContainerOf, WorkbenchExplorer } from './WorkbenchExplorer';
import { openTarget } from './open-target';
import { ErrorText } from '../../../ui/error-text';
import { chatReplyActions, chatSuggestions, opensInApp, sources } from '../../views';
import {
  onWorkspaceEvent,
  workspaceClient,
  useWorkspaceStore,
} from '../../../modules/workspace/view';

function tabDocumentKey(tabId: TabId | null): string | null {
  if (!tabId) return null;
  if (tabId.startsWith('document:')) return tabId.slice('document:'.length);
  return null;
}

const flattenReferences = (results: Array<{ data?: Array<{ path: string; title: string }> }>) =>
  results.flatMap((result) => result.data ?? []);

function newChatInCurrentPool() {
  void useNavigationStore.getState().newChat(useWorkbenchLayout.getState().projectId);
}

// 注入给标签的 hook 定义在模块级：组件体里的 hook 函数表达式会让编译器放弃整个 WorkbenchShell。
function useReferenceEntries(projectId: string | null, cwd: string | null) {
  const entries = useWorkspaceStore((state) => state.workspace.entries);
  const remote = entries.find((item) => item.id === projectId)?.remoteId;
  const localFiles = useLocalReferences(remote ? null : cwd);
  const workspaceDirectory = useWorkspaceStore((state) => state.workspace.directory);
  const workspaceRoot =
    projectId === null && !remote && workspaceDirectory
      ? `${workspaceDirectory}${workspaceDirectory.includes('\\') ? '\\' : '/'}workspace`
      : null;
  const workspaceFiles = useLocalReferences(workspaceRoot);
  const courseFiles = useQueries({
    queries: sources.references.map((query) => ({
      ...query,
      enabled: projectId === null && !remote,
      staleTime: 30_000,
    })),
    combine: flattenReferences,
  });
  const files = referenceEntryCandidates(
    [
      ...new Map(
        [...entries, ...localFiles, ...workspaceFiles].map((item) => [item.id, item]),
      ).values(),
    ],
    cwd,
    projectId,
    remote,
    [],
    courseFiles,
    workspaceRoot,
  );
  return {
    files,
    search:
      remote && projectId
        ? (query: string) => workspaceClient.remoteReferences({ projectId, query })
        : undefined,
  };
}

function ReferenceEntries({
  projectId,
  cwd,
  children,
}: {
  projectId: string | null;
  cwd: string | null;
  children: (
    entries: ReferenceEntry[],
    search?: (query: string) => Promise<ReferenceEntry[]>,
  ) => ReactNode;
}) {
  const { files, search } = useReferenceEntries(projectId, cwd);
  return children(files, search);
}

function openDocumentTab(entryId: string) {
  const tab = documentTabId(entryId);
  useWorkbenchLayout.getState().openTab(tab);
  const { root, focus } = useWorkbenchLayout.getState();
  return walkGroups(root).find((group) => group.id === focus && group.active === tab)?.id;
}

const referenceSource: ReferenceSource = {
  Entries: ReferenceEntries,
  openFile: async (sessionId, path, line) => {
    const chat = useSessions.getState().chats[sessionId];
    if (!chat) throw new Error('找不到文件所属的对话');
    const project = useWorkspaceStore
      .getState()
      .workspace.entries.find((item) => item.id === chat.projectId);
    const target = project?.remoteId
      ? remoteNodeId(
          project.id,
          path.startsWith('/') ? path : `${chat.cwd ?? project.path}/${path}`,
        )
      : await chatClient.locateFile({ sessionId, path });
    const file = await workspaceClient.inspectEntry(target);
    if (file.kind !== 'file') throw new Error('链接指向的不是文件');
    const nav = useNavigationStore.getState();
    if (nav.projectId !== chat.projectId || !nav.navigate('workbench')) return;
    const group = openDocumentTab(file.id);
    if (group) revealDocumentLine(file.id, group, line);
  },
  flushReference: async (key) => {
    const projectId = useWorkbenchLayout.getState().projectId;
    if (
      projectId &&
      key.startsWith('/') &&
      useWorkspaceStore
        .getState()
        .workspace.entries.some((item) => item.id === projectId && item.remoteId)
    )
      key = remoteNodeId(projectId, key);
    if (!(await useDocumentDrafts.getState().save(key)))
      throw new Error('引用的笔记尚未保存成功，请先保存或移除该引用');
  },
};

export const workbenchChatSource: ChatTabSource = {
  MomentActions: documentAgent?.MomentActions,
  referenceSource,
  suggestions: chatSuggestions,
  replyActions: chatReplyActions,
  navigate: (target) => useNavigationStore.getState().navigate(target),
  workbench: {
    open: openTarget,
    openDocument: (key, options) =>
      options?.aside
        ? openTarget(documentTabId(key), { aside: true })
        : void useNavigationStore.getState().openDocument(key),
    close: closeTabEverywhere,
  },
  opensLink: opensInApp,
};

export function WorkbenchShell({ home }: { home?: boolean }) {
  const projectId = useNavigationStore((s) => (home ? null : s.projectId));
  const generalChat = useNavigationStore((s) => s.generalChat);
  const loaded = useWorkspaceStore((s) => s.loaded);
  const bindings = useShortcuts((s) => s.bindings);
  const workspaceError = useWorkspaceStore((s) => s.error);
  const entries = useWorkspaceStore((s) => s.workspace.entries);
  const dialog = useEntryDialog((s) => s.request);
  const queryClient = useQueryClient();
  // 远端工具或文件监视器报告变化，走普通文档刷新。编辑器会保留有未保存修改的版本。
  useEffect(
    () =>
      onWorkspaceEvent('remoteChange', (directory) => {
        const prefix = directory.replace(/\/+$/, '') + '/';
        void queryClient.invalidateQueries({
          queryKey: ['preview'],
          predicate: (query) => {
            const key = query.queryKey[1];
            if (typeof key !== 'string' || !key.startsWith('document:')) return false;
            const node = parseRemoteNodeId(key.slice('document:'.length));
            return Boolean(node && (node.path === directory || node.path.startsWith(prefix)));
          },
        });
      }),
    [queryClient],
  );

  const activeTab = useWorkbenchLayout((s) => {
    const group = walkGroups(s.root).find((node) => node.id === s.focus);
    return group?.active ?? null;
  });
  const activeDocKey = tabDocumentKey(activeTab);
  const rootId = useWorkspaceStore((s) =>
    s.workspace.entries.some((entry) => entry.id === projectId) ? projectId : null,
  );

  const openDialog = (action: EntryAction | 'link', id: string | null, text?: string) =>
    useEntryDialog.getState().open({
      action,
      id,
      text,
      initialTarget:
        action === 'move' || action === 'link'
          ? (currentContainerOf(useTreeState.getState().selected ?? activeDocKey, rootId) ?? '')
          : undefined,
    });

  const onCreated = async (entry: WorkspaceEntry) => {
    if (entry.kind === 'project') return;
    if (window.dela && entry.path && !entry.remoteId) {
      try {
        useWorkspaceStore
          .getState()
          .rememberEntries(await workspaceClient.localAncestors(entry.id));
      } catch (error) {
        useWorkspaceStore.getState().setError(error);
      }
    }
    const chain = ancestorChainOf(useWorkspaceStore.getState().workspace.entries, entry.id);
    useTreeState.getState().reveal(chain);
    if (entry.kind === 'file') useWorkbenchLayout.getState().openTab(documentTabId(entry.id));
    else if (entry.parentId) useTreeState.getState().expand(entry.parentId, true);
  };

  // home 也预热布局，切进工作台时不会先闪一帧空白；同项目重复 init 会早退。
  useEffect(() => {
    if (!loaded) return;
    void useWorkbenchLayout.getState().init(projectId);
  }, [loaded, projectId]);

  const chatSource: ChatTabSource = {
    ...workbenchChatSource,
    onSaveNote: (text) =>
      openDialog(
        'note',
        currentContainerOf(useTreeState.getState().selected ?? activeDocKey, rootId),
        prefillNoteText(activeDocKey, text, queryClient),
      ),
  };

  const loader: ContentLoader = {
    selectionAction: entries.some((entry) => entry.id === projectId && entry.remoteId)
      ? undefined
      : documentAgent?.selectionAction,
    documentShortcut: (event, groupId) =>
      useWorkbenchLayout.getState().focus === groupId
        ? matchShortcut(
            bindings,
            event,
            'document',
            window.dela?.platform === 'darwin' ? 'mac' : 'other',
          )
        : null,
    documentShortcutKeys: (id) =>
      acceleratorKeys(bindings[id], window.dela?.platform === 'darwin' ? 'mac' : 'other'),
    onEdit: (key) => useWorkbenchLayout.getState().keepTab(`document:${key}`),
    saveAsNewFile: (entryId, text) =>
      openDialog(
        'note',
        currentContainerOf(useTreeState.getState().selected ?? activeDocKey, rootId),
        prefillNoteText(entryId, text, queryClient),
      ),
    loadDocument: async (tabKey: TabId): Promise<LoadedDocument> => {
      const target = parseDocumentTabId(tabKey);
      if (!target) throw new Error('无效的预览标签');
      if (!window.dela) throw new Error('文件预览仅在桌面端可用');
      if ('sourceId' in target) {
        const { sourceId } = target;
        const content = await readLibrarySource(sourceId);
        const document = sources.of(sourceId)?.document;
        return { content, source: document ? { id: sourceId, document } : undefined };
      }
      return {
        content: await workspaceClient.read(target.entryId),
        watchesDisk: !parseRemoteNodeId(target.entryId),
      };
    },
    openDocument: openDocumentTab,
    openLink: (url) => {
      const sourceId = sources.fromLink(url, queryClient);
      if (sourceId) void useNavigationStore.getState().openDocument(`source:${sourceId}`);
      else window.open(url);
    },
    navigate: (target) => useNavigationStore.getState().navigate(target),
  };

  if (!loaded && workspaceError === null && window.dela)
    // 工作区镜像载入前不渲染：布局种子与标题解析都依赖条目树。
    return <div className="min-h-0 flex-1 bg-surface" />;

  return (
    <ChatTabSourceProvider source={chatSource}>
      <ContentLoaderProvider loader={loader}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {workspaceError && (
            <ErrorText size="sm" className="px-4 py-2">
              {workspaceError}
            </ErrorText>
          )}
          <div className="relative flex min-h-0 flex-1">
            {home ? (
              <ChatHome request={generalChat} />
            ) : (
              <>
                <WorkbenchExplorer
                  activeDocKey={activeDocKey}
                  onAction={openDialog}
                  onCreated={onCreated}
                  onOpenDocument={(key) => void useNavigationStore.getState().openDocument(key)}
                  onOpenToSide={(key) => openTarget(documentTabId(key), { aside: true })}
                  projectId={projectId}
                />
                <Workbench bindings={bindings} onNewChat={newChatInCurrentPool} />
              </>
            )}
          </div>
          <EntryDialogs
            onClose={() => useEntryDialog.getState().close()}
            onCreated={onCreated}
            onOpenProject={(id) => void useNavigationStore.getState().openProject(id)}
            onRemoved={purgeRemovedEntries}
            request={dialog}
          />
        </div>
      </ContentLoaderProvider>
    </ChatTabSourceProvider>
  );
}
