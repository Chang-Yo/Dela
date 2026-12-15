// 渲染端清单：外壳据此渲染模块的页面；去掉一行，对应页面随之消失。
import type { DocumentContent } from '../core/protocol/workbench';
import type { WorkspaceEntry } from '../modules/workspace/contract';
import { canvasLibrary } from '../sjtu/canvas/view';
import type { QueryClient } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import type {
  NavTarget,
  NavTargets,
  Navigate,
  PageDefinition,
  PageDrawer,
  SourceDefinition,
  ViewDefinition,
} from './module';
import { mailChatSuggestion, mailView } from '../modules/mail/view';
import { automationView } from '../modules/automation/view';
import { notificationsView } from '../modules/notifications/view';
import { todoView } from '../modules/todo/view';
import { updateView } from '../modules/update/view';
import { campusView } from '../sjtu/campus/view';
import { canvasChatSuggestion, canvasView } from '../sjtu/canvas/view';
import { classroomView } from '../sjtu/classroom/view';
import { jcourseView } from '../sjtu/jcourse/view';
import { jwcView } from '../sjtu/jwc/view';
import { sjtuMailView } from '../sjtu/mail/view';
import { shuiyuanChatSuggestion, shuiyuanView } from '../sjtu/shuiyuan/view';
import { timetableView } from '../sjtu/timetable/view';
import { panView } from '../sjtu/pan/view';
import { websiteTrackerView } from '../sjtu/website-tracker/view';

const moduleViews = [
  mailView,
  sjtuMailView,
  todoView,
  campusView,
  timetableView,
  classroomView,
  shuiyuanView,
  canvasView,
  jcourseView,
  jwcView,
  panView,
  websiteTrackerView,
];

const noticeKinds = Object.assign({}, ...moduleViews.map((view) => view.notices));
const automation = automationView(noticeKinds);
// views 顺序即主导航入口顺序：自动化排在业务模块最前，紧随「资料」。
export const views: ViewDefinition[] = [
  automation,
  ...moduleViews,
  notificationsView({ ...noticeKinds, ...automation.notices }),
  updateView,
];

/** 页面的参数类型因页而异，按 target.page 取出的定义与 target 必然匹配，这里统一放宽。 */
interface AnyPage {
  component: ComponentType<{ target: NavTarget; navigate: Navigate; drawer: PageDrawer | null }>;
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

type Library = SourceDefinition & {
  read(id: string): Promise<DocumentContent>;
  exportToProject(id: string, parentId: string): Promise<WorkspaceEntry>;
};

const sourceList: Library[] = [canvasLibrary];
function libraryFor(id: string) {
  const library = sourceList.find((item) => id.startsWith(item.prefix));
  if (!library) throw new Error('无法打开这条资料引用，请从项目文件或资料库中重新选择');
  return library;
}
export function readLibrarySource(id: string) {
  return libraryFor(id).read(id);
}
export function exportLibrarySource(id: string, parentId: string) {
  return libraryFor(id).exportToProject(id, parentId);
}
export const sources = {
  of: (sourceId: string): SourceDefinition | undefined =>
    sourceList.find((source) => sourceId.startsWith(source.prefix)),
  title: (sourceId: string, client: QueryClient) => sources.of(sourceId)?.title?.(sourceId, client),
  fromLink: (url: string, client: QueryClient) =>
    sourceList.map((source) => source.fromLink?.(url, client)).find((id) => id !== undefined),
  libraries: (position: NonNullable<SourceDefinition['libraryPosition']>) =>
    sourceList.flatMap((source) =>
      source.library && (source.libraryPosition ?? 'after-files') === position
        ? [{ key: source.prefix, Library: source.library }]
        : [],
    ),
  references: sourceList.flatMap((source) => source.references ?? []),
};

export const chatSuggestions = [shuiyuanChatSuggestion, canvasChatSuggestion, mailChatSuggestion];
export const chatReplyActions = views.flatMap((view) => view.chatReplyActions ?? []);
export const projectMenus = views.flatMap((view) => view.projectMenu ?? []);
export const projectMenuIcons = views.flatMap((view) => view.projectMenuIcon ?? []);
export const projectHeaders = views.flatMap((view) => view.projectHeader ?? []);

export function opensInApp(url: string): boolean {
  return views.some((view) => view.opensLink?.(url));
}
