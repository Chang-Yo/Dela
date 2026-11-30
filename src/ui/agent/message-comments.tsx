import { useState, type ComponentProps } from 'react';
import { cn } from '../lib/cn';
import { MessageSquareText, X } from 'lucide-react';
import { HoverCard, HoverCardTrigger, HoverCardContent } from '../hover-card';
import { Popover, PopoverContent, PopoverTrigger } from '../popover';
import { Button } from '../button';
import { Chip } from './chip';
import { CommentInput } from './comment-input';
import { QuoteBlock } from './quote-block';

type Comment = { quote: string; comment: string };

function MessageComments({
  comments,
  onChange,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'onChange'> & {
  comments: Comment[];
  onChange?: (comments: Comment[]) => void;
}) {
  const [peek, setPeek] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const list = (
    <ol className="grid list-decimal gap-2 ps-4">
      {comments.map(({ quote, comment }, index) => {
        const summary = (
          <>
            <QuoteBlock>{quote}</QuoteBlock>
            {comment && <span className="block whitespace-pre-wrap text-ink">{comment}</span>}
          </>
        );
        return (
          <li key={index} className="text-sm wrap-anywhere">
            {onChange && editing === index ? (
              <>
                <QuoteBlock>{quote}</QuoteBlock>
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
              </>
            ) : onChange ? (
              <div className="flex items-start gap-1">
                <button
                  type="button"
                  aria-label={`编辑第 ${index + 1} 条批注`}
                  className="min-w-0 flex-1 space-y-1 rounded-control text-left hover:bg-hover"
                  onClick={() => {
                    setPeek(false);
                    setPinned(true);
                    setEditing(index);
                  }}
                >
                  {summary}
                </button>
                <Button
                  disabled={editing !== null}
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`移除第 ${index + 1} 条批注`}
                  onClick={() => onChange(comments.filter((_, i) => i !== index))}
                >
                  <X />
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
              <Chip asChild className="gap-1.5 rounded-full bg-surface px-2.5">
                <button type="button">
                  <MessageSquareText className="size-3.5" />
                  {comments.length} 条批注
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
