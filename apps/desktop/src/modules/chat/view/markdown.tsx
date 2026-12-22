import type { ComponentProps, ReactNode } from 'react';
import type { ControlsConfig, LinkSafetyConfig } from 'streamdown';
import { ReferenceIcon } from './ReferenceIcon';
import { errorMessage } from '@dela-agent/platform/contract';
import { InlineButton } from '@kynthos/ui/InlineButton';
import { showToast } from '@dela-internal/components/toaster';
import { cn } from '@dela-internal/components/lib/cn';
import { Markdown, codeBlockStyles } from '@dela-agent/markdown';
import { useChatTabSource } from './chat-source';

const chatControls: ControlsConfig = {
  code: { copy: true, download: false },
  table: false,
  mermaid: { copy: false, download: false },
  image: false,
};

function ChatTable({
  children,
  className,
  node: _node,
  ...props
}: ComponentProps<'table'> & { node?: unknown }) {
  return (
    <div className="my-2 w-full overflow-x-auto">
      <table className={cn('w-full text-xs', className)} {...props}>
        {children}
      </table>
    </div>
  );
}

function InlineReference(props: Record<string, unknown>) {
  const { referenceSource } = useChatTabSource();
  const title = String(props.title);
  const session = props['data-session'];
  const line = Number(props['data-line']);
  const openFile = referenceSource?.openFile;
  const content = (
    <>
      <ReferenceIcon
        title={title}
        session={props['data-kind'] === 'session'}
        className="me-0.5 inline size-3.5 align-text-bottom text-ink-2"
      />
      {props.children as ReactNode}
    </>
  );
  if (typeof session === 'string' && line && openFile)
    return (
      <InlineButton
        className="max-w-full text-left break-all text-accent"
        title={`${title}:${line}`}
        onClick={() =>
          void openFile(session, title, line).catch((cause) =>
            showToast({
              variant: 'error',
              title: '打开文件失败',
              description: errorMessage(cause),
            }),
          )
        }
      >
        {content}
      </InlineButton>
    );
  return (
    <span title={title} className="font-semibold text-accent-ink">
      {content}
    </span>
  );
}
const chatComponents = { table: ChatTable, 'dela-inline-reference': InlineReference };

const markdownStyles =
  '[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_li]:my-1 [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:text-sm [&_h3]:font-semibold [&_blockquote]:border-l-2 [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-ink-3 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_code]:rounded [&_code]:bg-code [&_code]:px-1 [&_code]:py-0.5 [&_:not(pre)>code]:text-[0.85em] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_[data-streamdown=unordered-list]]:list-outside [&_[data-streamdown=unordered-list]]:pl-5 [&_[data-streamdown=ordered-list]]:list-outside [&_[data-streamdown=ordered-list]]:pl-5';

/** 聊天区 Markdown 统一入口；默认 static，仅流式中的消息启用 streaming，完成态不再经 remend 修补。 */
export function ChatMarkdown({
  children,
  className,
  mode = 'static',
  ...props
}: ComponentProps<typeof Markdown>) {
  const { opensLink } = useChatTabSource();
  // 应用内会打开的链接（由模块认领）免外链确认：主进程会把它交回应用内阅读。
  const linkSafety: LinkSafetyConfig = { enabled: true, onLinkCheck: opensLink };
  return (
    <Markdown
      className={cn(markdownStyles, codeBlockStyles, className)}
      codeBlockMaxHeight={0}
      components={chatComponents}
      controls={chatControls}
      linkSafety={linkSafety}
      mode={mode}
      skipHtml
      {...props}
    >
      {children}
    </Markdown>
  );
}
