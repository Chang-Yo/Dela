import type { FileFormat } from './files.js';

/** 资源地址：Agent 与界面指代一份资料的方式；type 由登记它的模块解释，其余字段也由它校验。 */
export interface ResourceAddress {
  type: string;
  [field: string]: unknown;
}

export interface DocumentContent {
  title: string;
  /** html 只来自模块登记的资料；工作区与远端文件按 FileFormat 分类。 */
  format: FileFormat | 'html';
  text?: string;
  readOnly?: boolean;
  truncated?: boolean;
  /** 大文件默认显示源码，跳过 Markdown 全文预览。语法高亮另按文本长度和行数决定。 */
  large?: boolean;
  disableHighlighting?: boolean;
  bytes?: Uint8Array;
  previewUrl?: string;
  mime?: string;
  url?: string;
  dueAt?: string | null;
  updatedAt?: string | null;
  revision?: string;
}

export interface WorkspaceEntry {
  gitIgnored?: boolean;
  id: string;
  parentId: string | null;
  name: string;
  /** file 是磁盘上的任意文件，格式在打开时按内容判定（@dela-agent/platform/protocol/files）。 */
  kind: 'folder' | 'project' | 'file';
  path?: string;
  /** 远程项目及其子条目标记：path 是远端 POSIX 绝对路径，本地磁盘上没有对应文件。 */
  remoteId?: string | null;
  updatedAt: string;
}
