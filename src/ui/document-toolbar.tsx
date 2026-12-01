import type { ReactNode } from 'react';
import { Code, Eye, FolderOpen, MoreHorizontal, RefreshCw } from 'lucide-react';
import { Button } from './button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu';

type DocumentMode = 'preview' | 'source';

type DocumentToolbarSlots = {
  items?: ReactNode;
  actions?: ReactNode;
  tools?: ReactNode;
};

const pillClass =
  'pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-line bg-surface/80 p-1 shadow-raised backdrop-blur-sm transition-colors duration-base hover:bg-surface focus-within:bg-surface has-[[data-state=open]]:bg-surface';

function DocumentToolbar({
  path,
  mode = 'preview',
  onModeChange,
  onOpenInFolder,
  onReload,
  status,
  actions,
  tools,
  children,
}: {
  path: string[];
  mode?: DocumentMode;
  onModeChange?: (mode: DocumentMode) => void;
  onOpenInFolder?: () => void;
  onReload: () => void;
  status?: ReactNode;
  children?: ReactNode;
} & DocumentToolbarSlots) {
  const source = mode === 'source';
  const toggleLabel = source ? '切换到只读预览' : '切换到代码';
  return (
    <div
      data-slot="document-toolbar"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3"
    >
      <span
        className="pointer-events-auto min-w-0 max-w-full truncate rounded-full border border-line bg-surface/80 px-3 py-2 text-sm text-ink-2 shadow-raised backdrop-blur-sm"
        title={path.join(' / ')}
      >
        {path.at(-1)}
      </span>
      {actions && (
        <div role="toolbar" aria-label="画布调整" className={pillClass}>
          {actions}
        </div>
      )}
      <div className="col-start-3 flex min-w-0 items-center justify-end gap-3">
        {status}
        <div role="toolbar" aria-label="文件操作" className={pillClass}>
          {tools}
          {onModeChange && (
            <Button
              size="icon-sm"
              variant={source ? 'secondary' : 'ghost'}
              className="rounded-full"
              title={toggleLabel}
              aria-label={toggleLabel}
              aria-pressed={source}
              onClick={() => onModeChange(source ? 'preview' : 'source')}
            >
              {source ? <Eye /> : <Code />}
            </Button>
          )}
          {onOpenInFolder && (
            <Button
              size="icon-sm"
              variant="ghost"
              className="rounded-full"
              title="在文件夹中显示"
              aria-label="在文件夹中显示"
              onClick={onOpenInFolder}
            >
              <FolderOpen />
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                className="rounded-full"
                title="更多"
                aria-label="更多文件操作"
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {children}
              {children && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={onReload}>
                <RefreshCw />
                重新载入
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
}

export { DocumentToolbar, type DocumentMode, type DocumentToolbarSlots };
