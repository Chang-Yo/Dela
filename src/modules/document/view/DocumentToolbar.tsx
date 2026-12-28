import { createContext, useContext, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  Code,
  Eye,
  FolderOpen,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Search,
  ZoomIn,
} from 'lucide-react';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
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

type DocumentFindState = {
  open: boolean;
  focus: 'find' | 'replace';
  show: (target: DocumentFindState['focus']) => void;
  close: () => void;
  /** 打开前把选区填进查找框；查找条挂载后登记，入口按钮与快捷键共用。 */
  seedRef: RefObject<(() => void) | null>;
};

const DocumentFindContext = createContext<DocumentFindState | null>(null);

/** 查找条覆盖整行，所以开合状态归工具栏：行内按钮整体让位，查找条自己负责查找与替换。 */
export function useDocumentFind(): DocumentFindState {
  const state = useContext(DocumentFindContext);
  if (!state) throw new Error('DocumentFind 只能放在 DocumentToolbar 的 find 槽位里');
  return state;
}

export function DocumentToolbar({
  mode = 'preview',
  plainText = false,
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
  plainText?: boolean;
  onModeChange?: (mode: DocumentMode) => void;
  onOpenInFolder?: () => void;
  onReload: () => void;
  status?: ReactNode;
  children?: ReactNode;
} & DocumentToolbarSlots) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState<DocumentFindState['focus']>('find');
  const seedRef = useRef<(() => void) | null>(null);
  const show = (target: DocumentFindState['focus']) => {
    seedRef.current?.();
    setFocus(target);
    setOpen(true);
  };
  const source = mode === 'source';
  const toggleLabel = plainText
    ? source
      ? '切换到只读'
      : '编辑文件'
    : source
      ? '切换到预览'
      : '切换到代码';
  return (
    <PanelHeader data-slot="document-toolbar" size="sm" className="relative @container">
      <div
        inert={open}
        className={cn(
          'min-w-0 flex-1 items-center gap-1 transition-[opacity,translate] duration-slow ease-out-strong motion-reduce:transition-none',
          actions ? 'flex @md:grid @md:grid-cols-[1fr_auto_1fr]' : 'flex',
          open && '-translate-x-1 opacity-0',
        )}
      >
        {items && (
          <div role="toolbar" aria-label="文件导航" className="flex items-center gap-1">
            {items}
          </div>
        )}
        {actions && (
          <div role="toolbar" aria-label="画布调整" className="flex items-center @md:col-start-2">
            <div className="hidden items-center gap-1 @xs:flex">{actions}</div>
            <Popover>
              <Tooltip content="缩放选项">
                <PopoverTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="缩放选项"
                    className="@xs:hidden"
                  >
                    <ZoomIn />
                  </Button>
                </PopoverTrigger>
              </Tooltip>
              <PopoverContent className="flex w-fit items-center gap-1">{actions}</PopoverContent>
            </Popover>
          </div>
        )}
        <div
          className={cn(
            'ml-auto flex items-center justify-end gap-1 @md:col-start-3',
            !actions && 'min-w-0',
          )}
        >
          {status}
          <div role="toolbar" aria-label="文件操作" className="flex shrink-0 items-center gap-1">
            {tools}
            {onModeChange && (
              <Tooltip content={toggleLabel}>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="aria-pressed:bg-transparent"
                  aria-label={toggleLabel}
                  aria-pressed={source}
                  onClick={() => onModeChange(source ? 'preview' : 'source')}
                >
                  {source ? <Eye /> : plainText ? <Pencil /> : <Code />}
                </Button>
              </Tooltip>
            )}
            {find && (
              <Tooltip content="查找">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="查找"
                  aria-expanded={open}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => show('find')}
                >
                  <Search />
                </Button>
              </Tooltip>
            )}
            {!onOpenInFolder && !children ? (
              <Tooltip content="重新载入">
                <Button size="icon-sm" variant="ghost" aria-label="重新载入" onClick={onReload}>
                  <RefreshCw />
                </Button>
              </Tooltip>
            ) : (
              <DropdownMenu>
                <Tooltip content="更多">
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label="更多文件操作">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                </Tooltip>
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
            )}
          </div>
        </div>
      </div>
      <DocumentFindContext.Provider
        value={{ open, focus, show, close: () => setOpen(false), seedRef }}
      >
        {find}
      </DocumentFindContext.Provider>
    </PanelHeader>
  );
}

export type { DocumentMode, DocumentToolbarSlots };
