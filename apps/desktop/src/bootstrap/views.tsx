// 渲染端清单：外壳据此渲染模块的页面；去掉一行，对应页面随之消失。
import type { ComponentType } from 'react';
import type { AttachLibrary } from '../../../../host/library';
import type {
  AutomationHost,
  Notices,
  ExplanationProps,
  ExplanationView,
} from '../../../../host/inner-views';
import { SelectionFloat } from '@dela-internal/components/selection-float';
import type {
  NavTarget,
  NavTargets,
  Navigate,
  NoticeKind,
  PageDefinition,
  PageDrawer,
  ViewDefinition,
} from '../../../../host/module';
import { appsView, appLibrary, useAppNotices } from '../modules/apps/view';
import {
  ChatTab,
  ChatMarkdown,
  ModelOptions,
  llmClient,
  acceptReplyComment,
} from '../modules/chat/view';
import { MomentActions, type ContentLoader } from '../modules/document/view';
import { useWorkspaceStore } from '../modules/workspace/view';
import { updateView } from '../modules/update/view';

// 主进程决定实际启用的扩展。浏览器预览和组件测试按当前工作树装配。
function optional<T>(id: string, entries: Record<string, T>) {
  if (
    typeof window !== 'undefined' &&
    window.dela?.extensions &&
    !window.dela.extensions.includes(id)
  )
    return undefined;
  return Object.values(entries)[0];
}

function withNotices(builtin: Record<string, NoticeKind>): Notices {
  return function NoticeKinds({ children }) {
    return children(useAppNotices(builtin));
  };
}

const todo = optional(
  'todo',
  import.meta.glob<ViewDefinition>('../../../../extensions/todo/view/index.ts', {
    eager: true,
    import: 'todoView',
  }),
);
const makeAutomation = optional(
  'automation',
  import.meta.glob<(host: AutomationHost) => ViewDefinition>(
    '../../../../extensions/automation/view/index.tsx',
    {
      eager: true,
      import: 'automationView',
    },
  ),
);
const makeNotifications = optional(
  'notifications',
  import.meta.glob<(notices: Notices) => ViewDefinition>(
    '../../../../extensions/notifications/view/index.ts',
    {
      eager: true,
      import: 'notificationsView',
    },
  ),
);

type SelectionAction = NonNullable<ContentLoader['selectionAction']>;
const action = optional(
  'document-agent',
  import.meta.glob<
    Omit<SelectionAction, 'Panel'> & { Panel: ComponentType<ExplanationProps & ExplanationView> }
  >('../../../../extensions/document-agent/view/index.ts', {
    eager: true,
    import: 'selectionAction',
  }),
);
const explanation: ExplanationView = {
  renderText: (text, busy, animate) => (
    <ChatMarkdown
      mode={busy ? 'streaming' : 'static'}
      isAnimating={busy}
      animated={animate ? { animation: 'fadeIn', sep: 'char' } : false}
    >
      {text}
    </ChatMarkdown>
  ),
  renderComments: (rootRef, entryId, source) => (
    <SelectionFloat rootRef={rootRef} accept={acceptReplyComment}>
      {(target, { editing, setEditing, close }) => (
        <MomentActions
          target={{ entryId }}
          quote={target.quote}
          source={source}
          editing={editing}
          onEditingChange={setEditing}
          onDone={close}
        />
      )}
    </SelectionFloat>
  ),
};
export const documentAgent = action
  ? {
      selectionAction: {
        ...action,
        Panel: (props) => <action.Panel {...props} {...explanation} />,
      } satisfies SelectionAction,
      MomentActions,
    }
  : undefined;

const noticeKinds: Record<string, NoticeKind> = { ...todo?.notices };
const automation = makeAutomation?.({
  Notices: withNotices(noticeKinds),
  ChatTab,
  ModelOptions,
  Projects({ children }) {
    return children(useWorkspaceStore((state) => state.workspace.entries));
  },
  listModels: () => llmClient.list(),
});
const notifications = makeNotifications?.(withNotices({ ...noticeKinds, ...automation?.notices }));
export const views: ViewDefinition[] = [
  ...(todo ? [todo] : []),
  ...(automation ? [automation] : []),
  appsView,
  ...(notifications ? [notifications] : []),
  updateView,
];
export const noticeCenter = notifications?.noticeCenter;
export const NavAction = views.find((view) => view.navAction)?.navAction;
export const SessionMarker = views.find((view) => view.sessionMarker)?.sessionMarker;

/** 页面的参数类型因页而异，按 target.page 取出的定义与 target 必然匹配，这里统一放宽。 */
interface AnyPage {
  component: ComponentType<{
    target: NavTarget;
    navigate: Navigate;
    noticeCenter?: NavTarget;
    drawer: PageDrawer | null;
  }>;
  drawer?: boolean;
  open?(target: NavTarget): void;
}

const pageEntries = views.flatMap(
  (view) =>
    Object.entries(view.pages) as Array<[keyof NavTargets, PageDefinition<keyof NavTargets>]>,
);
const pageById = new Map(pageEntries as Array<[string, AnyPage]>);

export const pages = {
  of: (page: string) => pageById.get(page),
  nav: pageEntries.flatMap(([id, page]) => (page.nav ? [{ id, ...page.nav }] : [])),
};

const contributions = [appLibrary] as const;
const attach = optional(
  'library',
  import.meta.glob<AttachLibrary<typeof appLibrary>>('../../../../extensions/library/desktop.ts', {
    eager: true,
    import: 'default',
  }),
);
export const library = attach?.(contributions);

export function canRestoreTab(tab: string) {
  return (
    !tab.startsWith('document:source:') ||
    Boolean(library?.of(tab.slice('document:source:'.length)))
  );
}

export const chatReplyActions = views.flatMap((view) => view.chatReplyActions ?? []);

export function opensInApp(url: string): boolean {
  return views.some((view) => view.opensLink?.(url));
}
