// 审阅视图共用的展示件：状态文案、路径切片、材质文件图标与居中占位。
// 路径切片只用于界面呈现，不保证与宿主 path 规则一致。
import type { ReactNode } from 'react';
import { FileIcon } from '../../../../ui/file-icon';
import { cn } from '../../../../ui/lib/cn';
import { fileIconUrl } from '../../../workspace/view';

export const STATUS_TEXT = {
  added: '新增',
  modified: '修改',
  deleted: '删除',
  renamed: '重命名',
} as const;

const lastSeparator = (path: string) => Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
export const basenameOf = (path: string) => path.slice(lastSeparator(path) + 1) || path;
export const dirnameOf = (path: string) => path.slice(0, Math.max(0, lastSeparator(path)));

export function ReviewFileIcon({ path, className }: { path: string; className?: string }) {
  const url = fileIconUrl(path);
  return url ? (
    <img alt="" className={cn('size-4 shrink-0', className)} draggable={false} src={url} />
  ) : (
    <FileIcon className={cn('size-4', className)} path={path} />
  );
}

export function Centered({ children, ...rest }: { children: ReactNode; role?: string }) {
  return (
    <div
      className="flex min-h-0 flex-1 items-center justify-center gap-1.5 p-6 text-center text-sm text-ink-3"
      {...rest}
    >
      {children}
    </div>
  );
}
