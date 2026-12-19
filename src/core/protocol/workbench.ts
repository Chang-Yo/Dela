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
  /** 超过编辑上限时只读；truncated 表示 text 只是开头，large 表示已关闭高亮与 Markdown 预览。 */
  readOnly?: boolean;
  truncated?: boolean;
  large?: boolean;
  bytes?: Uint8Array;
  previewUrl?: string;
  mime?: string;
  url?: string;
  dueAt?: string | null;
  updatedAt?: string | null;
  revision?: string;
}

export const tabKinds = ['chat', 'document', 'review', 'terminal'] as const;
export type TabKind = (typeof tabKinds)[number];
/** chat:{sessionId} | document:{sourceKey|entryId} | review:{...} | terminal:{projectId}:{terminalId} */
export type TabId = `${TabKind}:${string}`;
