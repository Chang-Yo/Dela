import { Globe, MessageSquareText, SquareDashedMousePointer } from 'lucide-react';
import type { ChatComment } from '../../../core/protocol/agent';
import { MessageComments } from '../../../ui/agent/message-comments';
import { QuoteBlock } from '../../../ui/agent/quote-block';

export function ChatComments({
  comments,
  onChange,
}: {
  comments: ChatComment[];
  onChange?: (comments: ChatComment[]) => void;
}) {
  const types = new Set(comments.map(({ source }) => source?.type));
  return (
    <div className="mb-1.5 flex min-w-0 max-w-full flex-wrap gap-1.5 last:mb-0">
      {Array.from(types, (type) => {
        const include = (item: ChatComment) => item.source?.type === type;
        const items = comments.filter(include);
        const element = type === 'web-element';
        const Icon = !type ? MessageSquareText : element ? SquareDashedMousePointer : Globe;
        const name = !type ? '批注' : element ? '网页元素' : '网页';
        return (
          <MessageComments
            key={type ?? 'comment'}
            className="mb-0 min-w-0 max-w-full"
            comments={comments}
            onChange={onChange}
            include={include}
            label={
              <>
                <Icon className="size-3.5 shrink-0 text-ink-3" />
                <span className="shrink-0">
                  {type && items.length === 1
                    ? name
                    : `${items.length} ${type ? '个' : '条'}${name}`}
                </span>
                {type && items.length === 1 && (
                  <span className="max-w-36 truncate text-ink-3">{items[0]?.source?.title}</span>
                )}
              </>
            }
            renderQuote={({ source, quote }) =>
              source && (
                <>
                  <span className="block truncate font-medium text-ink" title={source.title}>
                    {source.title}
                  </span>
                  <span className="block truncate text-xs text-ink-3" title={source.url}>
                    {source.url}
                  </span>
                  {element && <QuoteBlock>{quote}</QuoteBlock>}
                  <span className="block text-xs text-ink-3">
                    {element ? '选取于' : '引用于'} {new Date(source.capturedAt).toLocaleString()}
                  </span>
                </>
              )
            }
          />
        );
      })}
    </div>
  );
}
