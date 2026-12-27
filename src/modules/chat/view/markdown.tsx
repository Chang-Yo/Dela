import type { ComponentProps, ReactNode } from 'react';
import type { ControlsConfig, LinkSafetyConfig, LinkSafetyModalProps } from 'streamdown';
import { ExternalLink, PanelsLeftRight } from 'lucide-react';
import { ReferenceIcon } from './ReferenceIcon';
import { errorMessage } from '../../../core/protocol/contract';
import { CopyAction } from '../../../ui/agent/copy-action';
import { Button } from '../../../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../../../ui/dialog';
import { InlineButton } from '../../../ui/inline-button';
import { showToast } from '../../../ui/toast';
import { cn } from '../../../ui/lib/cn';
import { Markdown, codeBlockStyles } from '../../document/view';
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
  const kind = props['data-kind'];
  const session = props['data-session'];
  const line = Number(props['data-line']);
  const openFile = referenceSource?.openFile;
  const content = (
    <>
      <ReferenceIcon
        title={title}
        kind={kind === 'session' || kind === 'skill' || kind === 'mcp' ? kind : 'file'}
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

function LinkDialog({
  url,
  onClose,
  onConfirm,
  openBrowser,
}: LinkSafetyModalProps & { openBrowser: (url: string) => void }) {
  const page = URL.parse(url);
  const web = page && (page.protocol === 'https:' || page.protocol === 'http:');
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogTitle>打开外部链接</DialogTitle>
        <DialogDescription>请确认网址可信后再打开。</DialogDescription>
        <div className="mt-3 flex items-start gap-2 rounded-control bg-inset p-2">
          <span
            className="max-h-32 min-w-0 flex-1 overflow-y-auto px-1 py-1 text-sm break-all select-text"
            dir="ltr"
          >
            {web ? page.href : url}
          </span>
          <CopyAction label="复制网址" text={web ? page.href : url} />
        </div>
        <DialogFooter className="flex-wrap">
          <Button variant="ghost" className="mr-auto" onClick={onClose}>
            取消
          </Button>
          {web && (
            <Button
              variant="outline"
              title="在右侧分栏打开"
              onClick={() => {
                onClose();
                openBrowser(page.href);
              }}
            >
              <PanelsLeftRight />
              内置浏览器
            </Button>
          )}
          <Button
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            <ExternalLink />
            系统浏览器
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const markdownStyles =
  '[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_li]:my-1 [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:text-sm [&_h3]:font-semibold [&_blockquote]:border-l-2 [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-ink-3 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_code]:rounded [&_code]:bg-code [&_code]:px-1 [&_code]:py-0.5 [&_:not(pre)>code]:text-[0.85em] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_[data-streamdown=unordered-list]]:list-outside [&_[data-streamdown=unordered-list]]:pl-5 [&_[data-streamdown=ordered-list]]:list-outside [&_[data-streamdown=ordered-list]]:pl-5';

/** 聊天区 Markdown 统一入口；默认 static，仅流式中的消息启用 streaming，完成态不再经 remend 修补。 */
export function ChatMarkdown({
  children,
  className,
  mode = 'static',
  ...props
}: ComponentProps<typeof Markdown>) {
  const { opensLink, openBrowser } = useChatTabSource();
  // 应用内会打开的链接（由模块认领）免外链确认：主进程会把它交回应用内阅读。
  const linkSafety: LinkSafetyConfig = {
    enabled: true,
    onLinkCheck: opensLink,
    renderModal:
      openBrowser &&
      ((props) => props.isOpen && <LinkDialog {...props} openBrowser={openBrowser} />),
  };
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
