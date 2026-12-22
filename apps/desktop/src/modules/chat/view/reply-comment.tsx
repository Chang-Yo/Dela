import { MessageCircleQuestion, MessageSquarePlus } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { useChatTabSource } from './chat-source';
import { SelectionFloat, type SelectionTarget } from '@dela-internal/components/selection-float';
import { CommentFloatAction } from '@dela-internal/components/comment-float';
import { CommentInput } from '../../../ui/comment-input';
import { useChatDrafts } from './drafts';

const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);

// 可评论的选区：落在 root 内同一段已完成回复的正文里。端点落在公式内部时扩到整个公式，
// 引用才能取回完整 TeX。
function commentRange(selection: Selection | null, root: HTMLElement): Range | null {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const body = elementOf(range.startContainer)?.closest('[data-assistant-body]');
  if (!body || !root.contains(body) || body.closest('[data-reply-live]')) return null;
  if (!body.contains(range.endContainer)) {
    // 三击选段时终点常落在下一个块的开头：正文之后没有选中文字就收回到正文末尾，否则是跨块选区。
    const tail = document.createRange();
    tail.setStart(body, body.childNodes.length);
    tail.setEnd(range.endContainer, range.endOffset);
    if (tail.toString().trim()) return null;
    range.setEnd(body, body.childNodes.length);
  }
  const startMath = elementOf(range.startContainer)?.closest('.katex');
  if (startMath) range.setStartBefore(startMath);
  const endMath = elementOf(range.endContainer)?.closest('.katex');
  if (endMath) range.setEndAfter(endMath);
  return range;
}

/** 选区 → 引用文字：按渲染后的分行取（innerText），KaTeX 换回 TeX 源码，免得 MathML 与 HTML 两份文字叠在一起。 */
function quoteText(range: Range): string {
  const fragment = range.cloneContents();
  for (const math of fragment.querySelectorAll('.katex')) {
    const tex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (tex == null) continue;
    const display = math.parentElement?.classList.contains('katex-display')
      ? math.parentElement
      : null;
    if (display) {
      const block = document.createElement('div');
      block.textContent = `$$${tex}$$`;
      display.replaceWith(block);
    } else math.replaceWith(`$${tex}$`);
  }
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;top:0;left:-200vw;width:40rem';
  holder.append(fragment);
  document.body.append(holder);
  const text = holder.innerText;
  holder.remove();
  return text.trim();
}

export function acceptReplyComment(
  selection: Selection | null,
  root: HTMLElement,
): SelectionTarget | null {
  const range = commentRange(selection, root);
  const quote = range && quoteText(range);
  return range && quote ? { range, quote } : null;
}

export function ReplyCommentLayer({
  draftKey,
  scrollRef,
  projectId,
  title,
  onSidechat,
}: {
  draftKey: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  projectId: string | null;
  title: string;
  onSidechat?: (quote: string) => void;
}) {
  const { MomentActions } = useChatTabSource();
  const [action, setAction] = useState<'comment' | 'moment'>('comment');
  return (
    <SelectionFloat rootRef={scrollRef} accept={acceptReplyComment}>
      {(target, { editing, setEditing, close }) => (
        <>
          {editing && action === 'comment' ? (
            <CommentInput
              onCancel={close}
              onSubmit={(comment) => {
                const { drafts, update } = useChatDrafts.getState();
                update(draftKey, {
                  comments: [
                    ...(drafts[draftKey]?.comments ?? []),
                    { quote: target.quote, comment },
                  ],
                });
                close();
              }}
            />
          ) : (
            <div data-float-body className="flex items-center divide-x divide-line">
              {!editing && (
                <>
                  <CommentFloatAction
                    onClick={() => {
                      setAction('comment');
                      setEditing(true);
                    }}
                  >
                    <MessageSquarePlus aria-hidden />
                    评注
                  </CommentFloatAction>
                  {onSidechat && (
                    <CommentFloatAction
                      onClick={() => {
                        onSidechat(target.quote);
                        close();
                      }}
                    >
                      <MessageCircleQuestion aria-hidden />
                      旁问
                    </CommentFloatAction>
                  )}
                </>
              )}
              {!draftKey.startsWith('remote:') && MomentActions && (
                <MomentActions
                  target={{ projectId: projectId ?? undefined }}
                  quote={target.quote}
                  source={`对话：${title}`}
                  editing={editing && action === 'moment'}
                  onEditingChange={(value) => {
                    setAction('moment');
                    setEditing(value);
                  }}
                  onDone={close}
                />
              )}
            </div>
          )}
        </>
      )}
    </SelectionFloat>
  );
}
