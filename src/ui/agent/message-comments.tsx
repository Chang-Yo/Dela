import { useState, type ComponentProps } from 'react';
import { cn } from '../lib/cn';
import { MessageSquareText } from 'lucide-react';
import { HoverCard, HoverCardTrigger, HoverCardContent } from '../hover-card';
import { Chip } from './chip';
import { QuoteBlock } from './quote-block';

function MessageComments({
  comments,
  className,
  ...props
}: ComponentProps<'div'> & { comments: { quote: string; comment?: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn('mb-1.5', className)} data-slot="message-comments" {...props}>
      <HoverCard open={open} onOpenChange={setOpen} openDelay={150}>
        <HoverCardTrigger asChild>
          <Chip asChild className="gap-1.5 rounded-full bg-surface px-2.5">
            <button type="button" aria-expanded={open} onClick={() => setOpen(true)}>
              <MessageSquareText className="size-3.5" />
              {comments.length} 条批注
            </button>
          </Chip>
        </HoverCardTrigger>
        <HoverCardContent align="end" className="max-h-80 w-80 max-w-full overflow-y-auto">
          <ol className="grid list-decimal gap-2 ps-4">
            {comments.map(({ quote, comment }, index) => (
              <li key={index} className="space-y-1 text-sm wrap-anywhere">
                <QuoteBlock>{quote}</QuoteBlock>
                {comment && <p className="whitespace-pre-wrap text-ink">{comment}</p>}
              </li>
            ))}
          </ol>
        </HoverCardContent>
      </HoverCard>
    </div>
  );
}

export { MessageComments };
