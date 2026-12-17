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
  find?: ReactNode;
};

const pillClass =
  'pointer-events-auto flex max-w-full items-center gap-1 rounded-control border border-line bg-surface/80 p-0.5 shadow-raised transition-colors duration-base hover:bg-surface focus-within:bg-surface has-[[data-state=open]]:bg-surface';

function DocumentToolbar({
  mode = 'preview',
  onModeChange,
  onOpenInFolder,
  onReload,
  status,
  items,
  actions,
  tools,
  find,
  children,
}: {
  mode?: DocumentMode;
  onModeChange?: (mode: DocumentMode) => void;
  onOpenInFolder?: () => void;
  onReload: () => void;
  status?: ReactNode;
  children?: ReactNode;
} & DocumentToolbarSlots) {
  const source = mode === 'source';
  const toggleLabel = source ? '切换到预览' : '切换到代码';
  return (
    <div
      data-slot="document-toolbar"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3 @max-[360px]:gap-1 @max-[360px]:px-2"
    >
      {items && (
        <div role="toolbar" aria-label="文件导航" className={`justify-self-start ${pillClass}`}>
          {items}
        </div>
      )}
      {actions && (
        <div role="toolbar" aria-label="画布调整" className={`col-start-2 ${pillClass}`}>
          {actions}
        </div>
      )}
      <div className="col-start-3 flex items-center justify-end gap-3 @max-[360px]:gap-1">
        {status}
        <div role="toolbar" aria-label="文件操作" className={pillClass}>
          {tools}
          {onModeChange && (
            <Button
              size="icon-xs"
              variant="ghost"
              className="aria-pressed:bg-transparent"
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
              size="icon-xs"
              variant="ghost"
              className="@max-[360px]:hidden"
              title="在文件夹中显示"
              aria-label="在文件夹中显示"
              onClick={onOpenInFolder}
            >
              <FolderOpen />
            </Button>
          )}
          {find}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-xs" variant="ghost" title="更多" aria-label="更多文件操作">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onOpenInFolder && (
                <DropdownMenuItem onSelect={onOpenInFolder}>
                  <FolderOpen />
                  在文件夹中显示
                </DropdownMenuItem>
              )}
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
