import { Globe, MessageSquareText, Quote, SquareDashedMousePointer } from 'lucide-react';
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
        let Icon = MessageSquareText;
        let label = `${items.length} 条评注`;
        let preview: string | undefined;
        if (type) {
          Icon = element ? SquareDashedMousePointer : Globe;
          const name = element ? '网页元素' : '网页';
          label = items.length === 1 ? name : `${items.length} 个${name}`;
          if (items.length === 1) preview = items[0]?.source?.title;
        } else if (items.every((item) => !item.comment)) {
          Icon = Quote;
          label = `${items.length} 段引用`;
          preview = items.at(-1)?.quote;
        }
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
                <span className="shrink-0">{label}</span>
                {preview && <span className="max-w-36 truncate text-ink-3">{preview}</span>}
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
