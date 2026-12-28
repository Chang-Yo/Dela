import type { FileFormat } from './files';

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

export const tabKinds = ['chat', 'document', 'review', 'terminal', 'browser'] as const;
export type TabKind = (typeof tabKinds)[number];
/** chat:{sessionId} | document:{sourceKey|entryId} | review:{...} | terminal:{projectId}:{terminalId} | browser:{projectId|general}:{pageId} */
export type TabId = `${TabKind}:${string}`;
