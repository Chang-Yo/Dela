import type { ReactNode } from 'react';
import { Code, Eye, FolderOpen, MoreHorizontal, RefreshCw, ZoomIn } from 'lucide-react';
import { Button } from '../../../ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../ui/dropdown-menu';
import { cn } from '../../../ui/lib/cn';
import { PanelHeader } from '../../../ui/panel-header';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';

type DocumentMode = 'preview' | 'source';

type DocumentToolbarSlots = {
  items?: ReactNode;
  actions?: ReactNode;
  tools?: ReactNode;
  find?: ReactNode;
};

export function DocumentToolbar({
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
    <PanelHeader data-slot="document-toolbar" size="sm" className="relative @container">
      <div
        className={cn(
          'min-w-0 flex-1 items-center gap-1',
          actions ? 'grid grid-cols-[1fr_auto_1fr]' : 'flex',
        )}
      >
        {items && (
          <div role="toolbar" aria-label="文件导航" className="flex items-center gap-1">
            {items}
          </div>
        )}
        {actions && (
          <div role="toolbar" aria-label="画布调整" className="col-start-2 flex items-center">
            <div className="hidden items-center gap-1 @xs:flex">{actions}</div>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="缩放选项"
                  title="缩放选项"
                  className="@xs:hidden"
                >
                  <ZoomIn />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="flex w-fit items-center gap-1">{actions}</PopoverContent>
            </Popover>
          </div>
        )}
        <div
          className={cn(
            'col-start-3 ml-auto flex items-center justify-end gap-1',
            !actions && 'min-w-0',
          )}
        >
          {status}
          <div role="toolbar" aria-label="文件操作" className="flex shrink-0 items-center gap-1">
            {tools}
            {onModeChange && (
              <Button
                size="icon-sm"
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
            {find}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" title="更多" aria-label="更多文件操作">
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
    </PanelHeader>
  );
}

export type { DocumentMode, DocumentToolbarSlots };
