import { Workbench, walkGroups, type WorkbenchProps, type TabId } from '@dela-agent/workbench';
import { parseRemoteNodeId } from '../../modules/remotes/contract';
import {
  explorerFileDragType,
  localPathsOf,
  useWorkspaceStore,
  workspaceClient,
} from '../../modules/workspace/view';
import { openFiles } from '../navigation/view';
import { formatByName } from '@dela-agent/platform/protocol/files';
import { showToast } from '@dela-internal/components/toaster';
import { errorMessage } from '@dela-agent/platform/contract';
import { GroupEmptyState } from './GroupEmptyState';
import { useWorkbenchLayout } from './layout-store';
import { DesktopGroupMenu } from './GroupToolbar';
import { iconOf, kindOf, registry, useTabTitles } from './registry';
import { library } from '../../bootstrap/views';
import { useExplorerHidden } from './explorer-state';

const drop: WorkbenchProps['drop'] = {
  accepts(data, target, active, inside) {
    if (data.types.includes(explorerFileDragType)) return true;
    if (!data.types.includes('Files')) return false;

    if (active?.startsWith('chat:') && inside) return false;
    // Markdown 源码编辑器原有的图片拖入会插入图片引用。
    return !(
      target.closest('.cm-editor') &&
      active &&
      formatByName(active) === 'markdown' &&
      data.items?.length &&
      Array.from(data.items).every((item) => item.type.startsWith('image/'))
    );
  },
  open(data, groupId) {
    const ids = data.getData(explorerFileDragType);
    const paths = ids ? ids.split('\n') : localPathsOf(Array.from(data.files));
    void openFiles(paths, groupId);
  },
};
export function DesktopTabs({ onNewChat }: { onNewChat: () => void }) {
  const titleOf = useTabTitles();
  const projectId = useWorkbenchLayout((s) => s.projectId);
  const explorerHidden = useExplorerHidden();
  const groups = walkGroups(useWorkbenchLayout((s) => s.root));
  const entries = useWorkspaceStore((s) => s.workspace.entries);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const projectRoots = entries.flatMap((entry) =>
    entry.kind === 'project' && !entry.remoteId && entry.path
      ? [entry.path.replace(/[\\/]+$/, '')]
      : [],
  );
  // 项目根按最长前缀匹配：标签引用的条目不一定在镜像里，无法沿 parentId 上溯。
  const projectRootOf = (path: string) => {
    const normalize = (value: string) =>
      (/^(?:[a-z]:[\\/]|\\\\)/i.test(value) ? value.toLowerCase() : value).replaceAll('\\', '/');
    const target = normalize(path);
    return (
      projectRoots
        .filter((base) => target.startsWith(`${normalize(base)}/`))
        .sort((a, b) => b.length - a.length)[0] ?? null
    );
  };
  const files = new Map<
    TabId,
    { path: string; relativePath: string | null; revealId: string | null }
  >();
  for (const node of groups)
    for (const tab of node.tabs) {
      if (!tab.startsWith('document:') || tab.startsWith('document:source:')) continue;
      const id = tab.slice('document:'.length);
      const remote = parseRemoteNodeId(id);
      if (remote) {
        const base = byId.get(remote.projectId)?.path?.replace(/[\\/]+$/, '') ?? null;
        files.set(tab, {
          path: remote.path,
          relativePath:
            base && remote.path.startsWith(`${base}/`) ? remote.path.slice(base.length + 1) : null,
          revealId: null,
        });
        continue;
      }
      const entry = byId.get(id);
      const path = entry?.path ?? (/[\\/]/.test(id) ? id : null);
      if (!path) continue;
      const base = projectRootOf(path);
      files.set(tab, {
        path,
        relativePath: base ? path.slice(base.length + 1) : null,
        revealId: entry?.id ?? path,
      });
    }
  const revealInFolder = (id: string) =>
    void workspaceClient
      .openLocal(id)
      .catch((cause: unknown) =>
        showToast({ variant: 'error', title: '定位失败', description: errorMessage(cause) }),
      );

  return (
    <Workbench
      layout={useWorkbenchLayout}
      titleOf={titleOf}
      iconOf={iconOf}
      renderTab={(props) => {
        const Component = registry[kindOf(props.tabId)].component;
        return <Component {...props} />;
      }}
      empty={(group) => <GroupEmptyState locked={group.locked} onNewChat={onNewChat} />}
      groupMenu={(group) => <DesktopGroupMenu group={group} />}
      explorerHidden={explorerHidden && (projectId !== null || !!library)}
      files={files}
      revealInFolder={revealInFolder}
      drop={drop}
    />
  );
}
