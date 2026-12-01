import type { ReactNode } from 'react';
import { Code, Eye, FolderOpen, MoreHorizontal, RefreshCw } from 'lucide-react';
import { Button } from './button';
import { cn } from './lib/cn';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu';

type DocumentMode = 'preview' | 'source';

function DocumentToolbar({
  path,
  mode = 'preview',
  onModeChange,
  onOpenInFolder,
  onReload,
  status,
  align = 'end',
  actions,
  children,
}: {
  path: string[];
  mode?: DocumentMode;
  onModeChange?: (mode: DocumentMode) => void;
  onOpenInFolder?: () => void;
  onReload: () => void;
  status?: ReactNode;
  align?: 'start' | 'center' | 'end';
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const source = mode === 'source';
  const toggleLabel = source ? '切换到只读预览' : '切换到代码';
  return (
    <div
      data-slot="document-toolbar"
      className="relative z-10 flex min-w-0 shrink-0 items-center gap-3 px-4 py-3"
    >
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-sm text-ink-2',
          align === 'start' ? 'order-2' : 'order-1',
        )}
        title={path.join(' / ')}
      >
        {path.at(-1)}
      </span>
      <div
        className={cn(
          'flex min-w-0 justify-end',
          align === 'end' ? 'order-2' : 'order-3',
          align === 'center' && 'flex-1',
        )}
      >
        {status}
      </div>
      <div
        role="toolbar"
        aria-label="文件操作"
        className={cn(
          'flex max-w-full shrink-0 flex-wrap items-center gap-1 rounded-full border border-line bg-surface/80 p-1 shadow-raised backdrop-blur-sm transition-colors duration-base hover:bg-surface focus-within:bg-surface has-[[data-state=open]]:bg-surface',
          align === 'start' ? 'order-1' : align === 'center' ? 'order-2' : 'order-3',
        )}
      >
        {actions}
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
          <DropdownMenuContent align={align}>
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
  );
}

export { DocumentToolbar, type DocumentMode };
