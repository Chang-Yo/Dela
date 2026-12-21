// 模块与 app 之间唯一的中立文件：模块用它声明主进程与界面两侧，app 读取这些声明。
import type { Implementation } from '@dela/platform/contract';
import type { Schema } from '@dela/platform/ports';
import type { QueryClient } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import type { AgentToolResult } from '@dela/platform/protocol/agent';
import type { DocumentContent } from '@dela/platform/protocol/workbench';
import type { TabId } from '@dela/workbench/layout';

/** 页面所属的模块用接口合并登记自己的跳转参数。 */
export interface NavTargets {}

export type NavTarget = {
  [Page in keyof NavTargets]: { page: Page } & NavTargets[Page];
}[keyof NavTargets];

export interface ModuleDefinition {
  id: string;
  /** 本模块的表与迁移，由宿主建表并记在模块 id 名下。 */
  schema?: Schema;
  /** 数据库打开后迁移本模块的旧文件，返回需要在下次启动重试的错误。 */
  migrateFiles?(): Promise<string[]>;
  ipc?: Implementation;
  /** 应用就绪后、窗口创建前调用：登记 IPC、工具、Skills与各类注册口。冒烟测试同样调用。 */
  register?(): void;
  /** 应用就绪后调用：启动后台同步；返回值在退出时调用。冒烟测试不调用。 */
  start?(): (() => void) | void;
  /** 主窗口要打开外部链接时依次询问；返回 true 表示模块已在应用内处理。 */
  openLink?(url: string): boolean;
  /** 页面阻止关闭时，返回 true 表示模块已接手保存或放弃的确认。 */
  handlePreventUnload?(quitting: boolean): boolean;
}

export function defineModule(definition: ModuleDefinition): ModuleDefinition {
  return definition;
}

/** 唯一的跳转动作；被拦下（例如写信未保存）或页面未启用时返回 false。 */
export type Navigate = (target: NavTarget) => boolean;

/** 工作台端口：标签落在哪个组、是否预览由外壳的 open-target 决定。 */
export interface Workbench {
  /** aside 放到焦点组右侧，必要时分屏。 */
  open(tab: TabId, options?: { aside?: boolean }): void;
  /** 文档 key（条目、来源、远端节点、绝对路径）由外壳换成笔记或预览标签。 */
  openDocument(key: string, options?: { aside?: boolean }): void;
  close(tab: TabId): void;
}

/** 窄屏页面抽屉：容器由外壳提供，页面往里渲染内容，选定后调用 close 收起。 */
export interface PageDrawer {
  container: HTMLElement;
  close(): void;
}

/** 模块的一个页面：组件收到跳转参数 target，每次跳转都是新对象，可据此重置本地状态。 */
export interface PageDefinition<Page extends keyof NavTargets> {
  component: ComponentType<{
    target: NavTargets[Page];
    navigate: Navigate;
    drawer: PageDrawer | null;
  }>;
  /** 窄屏下本页有自己的抽屉，由外壳在主导航位置渲染挂载点。 */
  drawer?: boolean;
  /** 侧栏入口，顺序为清单顺序；带入口的页面须能不带参数打开。 */
  nav?: { label: string; icon: ComponentType<{ className?: string; strokeWidth?: number }> };
  /** navigate 跳到此页时调用，承载随跳转发生的副作用，例如标记已读；后退与前进不调用。 */
  open?(target: NavTargets[Page]): void;
}

export interface OnboardingStep {
  component: ComponentType<{ onDone: () => void }>;
  position?: 'after-document';
  footer?: string;
  /** 旧用户重新确认条款时，只补上次完成引导后增加的步骤。 */
  since?: number;
}

export interface ViewDefinition {
  pages: { [Page in keyof NavTargets]?: PageDefinition<Page> };
  projectMenu?: ComponentType<{ projectId: string }>;
  /** 项目云盘入口的图标；模块自己决定是否在任务进行中换成转圈。 */
  projectMenuIcon?: ComponentType;
  projectHeader?: ComponentType;
  /** 本模块通知来源的名称与图标，键为来源 id。 */
  notices?: Record<string, NoticeKind>;
  /** 渲染端启动时调用一次，承载常驻的订阅，例如系统通知被点击后的跳转。 */
  start?(navigate: Navigate): void;
  /** 安装更新前保存本模块未提交的内容，抛错会中止安装。 */
  beforeInstall?(): Promise<void>;
  /** 设置页各分区里属于本模块的行，按清单顺序汇总。 */
  settings?: {
    credentials?: ComponentType<{ navigate: Navigate }>;
    storage?: ComponentType;
  };
  /** 首启向导中本模块的一步，完成或跳过后调用 onDone。 */
  onboarding?: OnboardingStep;
  /** 每次跳转前调用；要先确认（例如写信未保存）时返回 false，确认后由本模块调用 proceed 重试。 */
  leaveGuard?(proceed: () => void): boolean;
  /** 本模块会在应用内打开的链接，聊天里点击时免去外链确认。 */
  opensLink?(url: string): boolean;
  /** 渲染在每条助手回复下方的操作，例如邮件的「检查并发送邮件」。 */
  chatReplyActions?: ChatReplyActions;
}

/** 拿到这条回复的工具结果，自己决定显示什么，可以什么都不显示。 */
export type ChatReplyActions = ComponentType<{ tools: readonly AgentToolResult[] }>;

export interface LibraryProps {
  query: string;
  expanded: string[];
  onExpand(id: string, open: boolean): void;
  /** 当前标签的 key（source:<sourceId>）。 */
  selected: string | null;
  onOpen(key: string): void;
  onOpenToSide(key: string): void;
  onLink(key: string): void;
}

/** 工作台资料库的列表、预览和会话引用入口。 */
export interface SourceDefinition {
  prefix: string;
  icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
  badge?: ComponentType<{ sourceId: string }>;
  /** 预览标签里的正文；不提供时按内容格式通用预览。 */
  document?: ComponentType<SourceDocumentProps>;
  /** 标签页与「添加到项目」用的资料名；资料尚未同步时返回 undefined。 */
  title?(sourceId: string, client: QueryClient): string | undefined;
  /** 预览正文里的链接若指向已同步的资料，返回它的 sourceId，改在标签页打开。 */
  fromLink?(url: string, client: QueryClient): string | undefined;
  /** 资料页（通用工作台）里本模块的一组资料。 */
  library?: ComponentType<LibraryProps>;
  /** 相对“我的文件”的显示位置，默认排在其后。 */
  libraryPosition?: 'before-files' | 'after-files';
  /** 通用池会话的 @ 引用候选：path 为本地绝对路径，title 为展示路径。 */
  references?: {
    queryKey: readonly unknown[];
    queryFn: () => Promise<Array<{ path: string; title: string }>>;
  };
}

export interface SourceDocumentProps {
  sourceId: string;
  content: DocumentContent;
  navigate: Navigate;
  onReload: () => void;
}

export interface NoticeKind {
  label: string;
  icon: ComponentType<{ className?: string }>;
}

export function defineView(definition: ViewDefinition): ViewDefinition {
  return definition;
}
