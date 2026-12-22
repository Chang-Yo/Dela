import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@kynthos/ui/Button';
import { cn } from '@dela-internal/components/lib/cn';
import { DropdownMenuItem } from '@kynthos/ui/DropdownMenu';
import { FileIcon } from '@kynthos/ui/FileIcon';
import { SplitButton } from '@kynthos/ui/SplitButton';
import { DiffStat, type DiffCounts } from './diff-stat';

function ChangedFile({
  path,
  name,
  directory,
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
  counts?: DiffCounts;
  deleted: boolean;
  onReview?: () => void;
  onOpen: () => void;
  openTitle: string;
  openWith: { key: string; icon: ReactNode; label: string; onSelect: () => void }[];
}) {
  return (
    <li
      className={cn('flex min-w-0 items-center gap-2 px-3 py-1.5', className)}
      data-slot="changed-file"
      data-turn-file={path}
      {...props}
    >
      <FileIcon path={path} />
      <span className="min-w-0 truncate text-sm" title={path}>
        {name}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-ink-3" title={path}>
        {directory}
      </span>
      {counts && <DiffStat className="shrink-0" counts={counts} hideZero />}
      {onReview && (
        <Button className="shrink-0" onClick={onReview} size="sm" type="button" variant="outline">
          审阅
        </Button>
      )}
      {openWith.length === 0 ? (
        <Button
          disabled={deleted}
          onClick={onOpen}
          size="sm"
          variant="outline"
          title={deleted ? '文件已删除' : openTitle}
        >
          打开
        </Button>
      ) : (
        <SplitButton
          disabled={deleted}
          menuDisabled={deleted}
          label="打开"
          menuLabel="选择打开方式"
          onAction={onOpen}
          size="sm"
          variant="outline"
          title={deleted ? '文件已删除' : openTitle}
        >
          {openWith.map(({ key, icon, label, onSelect }) => (
            <DropdownMenuItem key={key} onSelect={onSelect}>
              {icon}
              {label}
            </DropdownMenuItem>
          ))}
        </SplitButton>
      )}
    </li>
  );
}

export { ChangedFile };
