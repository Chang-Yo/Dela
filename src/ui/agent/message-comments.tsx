import { useState, type ComponentProps, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { MessageSquareText, X } from 'lucide-react';
import { HoverCard, HoverCardTrigger, HoverCardContent } from '../hover-card';
import { Popover, PopoverContent, PopoverTrigger } from '../popover';
import { Button } from '../button';
import { Chip } from './chip';
import { CommentInput } from './comment-input';
import { QuoteBlock } from './quote-block';

type Comment = { quote: string; comment: string };

function MessageComments<T extends Comment>({
  comments,
  label,
  include,
  renderQuote,
  onChange,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'onChange'> & {
  comments: T[];
  label?: ReactNode;
  include?: (item: T) => boolean;
  renderQuote?: (item: T) => ReactNode;
  onChange?: (comments: T[]) => void;
}) {
  const [peek, setPeek] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const list = (
    <ol className="grid list-decimal gap-1 ps-4 marker:text-ink-3">
      {comments.map((item, index) => {
        if (include && !include(item)) return null;
        const { comment } = item;
        const excerpt = renderQuote?.(item) ?? <QuoteBlock>{item.quote}</QuoteBlock>;
        const summary = (
          <>
            {excerpt}
            {comment && <span className="block whitespace-pre-wrap text-ink">{comment}</span>}
          </>
        );
        return (
          <li key={index} className="group/row text-sm wrap-anywhere">
            {onChange && editing === index ? (
              <div className="space-y-1 p-1">
                {excerpt}
                <CommentInput
                  initial={comment}
                  onCancel={() => setEditing(null)}
                  onSubmit={(value) => {
                    onChange(
                      comments.map((item, i) => (i === index ? { ...item, comment: value } : item)),
                    );
                    setEditing(null);
                  }}
                />
              </div>
            ) : onChange ? (
              <div className="flex items-start gap-1 rounded-control p-1 transition-colors hover:bg-hover">
                <button
                  type="button"
                  aria-label={`编辑第 ${index + 1} 条批注`}
                  className="min-w-0 flex-1 space-y-1 px-1 text-left"
                  onClick={() => {
                    setPeek(false);
                    setPinned(true);
                    setEditing(index);
                  }}
                >
                  {summary}
                </button>
                <Button
                  className="opacity-0 transition-opacity duration-fast group-focus-within/row:opacity-100 group-hover/row:opacity-100"
                  disabled={editing !== null}
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`移除第 ${index + 1} 条批注`}
                  onClick={() => onChange(comments.filter((_, i) => i !== index))}
                >
                  <X strokeWidth={2.2} />
                </Button>
              </div>
            ) : (
              summary
            )}
          </li>
        );
      })}
    </ol>
  );
  const panelClass = 'max-h-80 w-80 overflow-y-auto p-3';
  return (
    <div className={cn('mb-1.5', className)} data-slot="message-comments" {...props}>
      <Popover
        open={pinned}
        onOpenChange={(open) => {
          setPinned(open);
          setPeek(false);
          setEditing(null);
        }}
      >
        <HoverCard open={peek && !pinned} onOpenChange={setPeek} openDelay={150}>
          <HoverCardTrigger asChild>
            <PopoverTrigger asChild>
              <Chip
                asChild
                className="gap-1.5 px-2 transition-colors hover:bg-hover-strong hover:text-ink aria-expanded:bg-hover-strong"
              >
                <button type="button">
                  {label ?? (
                    <>
                      <MessageSquareText className="size-3.5 shrink-0 text-ink-3" />
                      {comments.length} 条批注
                    </>
                  )}
                </button>
              </Chip>
            </PopoverTrigger>
          </HoverCardTrigger>
          <HoverCardContent side="top" align={onChange ? 'start' : 'end'} className={panelClass}>
            {list}
          </HoverCardContent>
        </HoverCard>
        <PopoverContent side="top" align={onChange ? 'start' : 'end'} className={panelClass}>
          {list}
        </PopoverContent>
      </Popover>
    </div>
  );
}

export { MessageComments };
