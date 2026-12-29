import type { ComponentProps, ReactNode } from 'react';
import { Button } from '../button';
import { cn } from '../lib/cn';
import { DropdownMenuItem } from '../dropdown-menu';
import { FileIcon } from '../file-icon';
import { SplitButton, SplitButtonAction, SplitButtonMenu } from '../split-button';
import { Tooltip } from '../tooltip';
import { DiffStat, type DiffCounts } from './diff-stat';

function ChangedFile({
  path,
  name,
  directory,
  icon,
  counts,
  deleted,
  onReview,
  onOpen,
  openTitle,
  openWith,
  className,
  ...props
}: ComponentProps<'li'> & {
  path: string;
  name: string;
  directory: string;
  icon?: ReactNode;
  counts?: DiffCounts;
  deleted: boolean;
  onReview?: () => void;
  onOpen: () => void;
  openTitle: string;
  openWith: { key: string; icon: ReactNode; label: string; onSelect: () => void }[];
}) {
  return (
    <li
      className={cn(
        'flex min-w-0 items-center gap-2.5 px-3 py-2 transition-colors duration-fast hover:bg-hover',
        className,
      )}
      data-slot="changed-file"
      data-turn-file={path}
      {...props}
    >
      {icon ?? <FileIcon className="size-4" path={path} />}
      <span
        className={cn(
          'min-w-0 shrink-0 truncate text-sm font-medium',
          deleted ? 'text-ink-3 line-through' : 'text-ink',
        )}
        title={path}
      >
        {name}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-ink-3" title={path}>
        {directory}
      </span>
      <div className="flex shrink-0 items-center gap-2">
        {counts && <DiffStat className="mr-1 shrink-0" counts={counts} hideZero />}
        {onReview && (
          <Button className="shrink-0" onClick={onReview} size="sm" type="button" variant="outline">
            审阅
          </Button>
        )}
        <SplitButton>
          <Tooltip content={deleted ? '文件已删除' : openTitle}>
            <span className="inline-flex h-full">
              <SplitButtonAction disabled={deleted} onClick={onOpen} size="sm">
                打开
              </SplitButtonAction>
            </span>
          </Tooltip>
          <SplitButtonMenu disabled={deleted} label="选择打开方式">
            {openWith.map(({ key, icon: itemIcon, label, onSelect }) => (
              <DropdownMenuItem key={key} onSelect={onSelect}>
                {itemIcon}
                {label}
              </DropdownMenuItem>
            ))}
          </SplitButtonMenu>
        </SplitButton>
      </div>
    </li>
  );
}

export { ChangedFile };
