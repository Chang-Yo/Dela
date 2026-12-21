// 渲染端清单：外壳据此渲染模块的页面；去掉一行，对应页面随之消失。
import type { DocumentContent, WorkspaceEntry } from '@dela/platform/protocol/workbench';
import type { ExplorerSectionProps } from '@dela/workbench';
import type { QueryClient } from '@tanstack/react-query';
import type { ComponentType, ReactNode } from 'react';
import type {
  NavTarget,
  NavTargets,
  Navigate,
  NoticeKind,
  PageDefinition,
  PageDrawer,
  ViewDefinition,
} from './module';
import { appsView } from '../modules/apps/view';
import type { ChatTabSource } from '../modules/chat/view';
import type { ContentLoader } from '../modules/document/view';
import { updateView } from '../modules/update/view';
import { campusView } from '../sjtu/campus/view';
import { canvasChatSuggestion, canvasLibrary, canvasView } from '../sjtu/canvas/view';
import { jcourseView } from '../sjtu/jcourse/view';
import { jwcView } from '../sjtu/jwc/view';
import { mailChatSuggestion, mailView } from '../sjtu/mail/view';
import { shuiyuanChatSuggestion, shuiyuanView } from '../sjtu/shuiyuan/view';
import { timetableView } from '../sjtu/timetable/view';
import { panView } from '../sjtu/pan/view';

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

type WithNotices = (kinds: Record<string, NoticeKind>) => ViewDefinition;
const todo = optional(
  'todo',
  import.meta.glob<ViewDefinition>('../../extensions/todo/view/index.ts', {
    eager: true,
    import: 'todoView',
  }),
);
const makeAutomation = optional(
  'automation',
  import.meta.glob<WithNotices>('../../extensions/automation/view/index.tsx', {
    eager: true,
    import: 'automationView',
  }),
);
const makeNotifications = optional(
  'notifications',
  import.meta.glob<WithNotices>('../../extensions/notifications/view/index.ts', {
    eager: true,
    import: 'notificationsView',
  }),
);

type DocumentAgent = Pick<ContentLoader, 'selectionAction'> & Pick<ChatTabSource, 'MomentActions'>;
export const documentAgent = optional(
  'document-agent',
  import.meta.glob<DocumentAgent>('../../extensions/document-agent/view/index.ts', {
    eager: true,
    import: 'documentAgent',
  }),
);

const moduleViews: ViewDefinition[] = [
  mailView,
  campusView,
  timetableView,
  shuiyuanView,
  canvasView,
  jcourseView,
  jwcView,
  panView,
];

const noticeKinds: Record<string, NoticeKind> = Object.assign(
  {},
  todo?.notices,
  ...moduleViews.map((view) => view.notices),
);
const automation = makeAutomation?.(noticeKinds);
const notifications = makeNotifications?.({ ...noticeKinds, ...automation?.notices });
export const views: ViewDefinition[] = [
  ...(todo ? [todo] : []),
  ...(automation ? [automation] : []),
  ...moduleViews,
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

const contributions = [canvasLibrary] as const;
type FileReference = { key: string; title: string };
type Candidate = { path: string; title: string };
export type AttachLibrary = (sources: typeof contributions) => {
  nav: {
    id: 'sources';
    label: string;
    icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  };
  Panel: ComponentType<ExplorerSectionProps & { children: ReactNode; rootId: string }>;
  root(directory: string): string;
  entries(entries: WorkspaceEntry[], root: string): WorkspaceEntry[];
  references: { queryKey: readonly unknown[]; queryFn(): Promise<Candidate[]> }[];
  mergeReferences(files: FileReference[], extra: Candidate[]): FileReference[];
  of(id: string):
    | {
        read(id: string): Promise<DocumentContent>;
        exportToProject(id: string, parentId: string): Promise<WorkspaceEntry>;
      }
    | undefined;
  title(id: string, client: QueryClient): string | undefined;
  fromLink(url: string, client: QueryClient): string | undefined;
};

const attach = optional(
  'library',
  import.meta.glob<AttachLibrary>('../../extensions/library/desktop.ts', {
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

export const chatSuggestions = [shuiyuanChatSuggestion, canvasChatSuggestion, mailChatSuggestion];
export const chatReplyActions = views.flatMap((view) => view.chatReplyActions ?? []);
export const projectMenus = views.flatMap((view) => view.projectMenu ?? []);
export const projectMenuIcons = views.flatMap((view) => view.projectMenuIcon ?? []);
export const projectHeaders = views.flatMap((view) => view.projectHeader ?? []);

export function opensInApp(url: string): boolean {
  return views.some((view) => view.opensLink?.(url));
}
