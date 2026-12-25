import { ArrowRight, ExternalLink, EyeOff, Globe, Paperclip, Sparkles } from 'lucide-react';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { Card } from '../../../ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { cn } from '../../../ui/lib/cn';
import { Skeleton } from '../../../ui/skeleton';
import type { WebsiteTrackerPost, WebsiteTrackerPostChangeKind } from '../contract';

const CHANGE_LABELS: Record<WebsiteTrackerPostChangeKind, string> = {
  deadline: '申请截止日',
  event_time: '活动时间',
  location: '地点',
  eligibility: '适用对象',
  application_method: '办理方式',
  attachment: '附件要求',
};

export function safeHttpUrl(value: string): string | undefined {
  const parsed = URL.parse(value);
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) return undefined;
  if (parsed.username || parsed.password) return undefined;
  return parsed.href;
}

function attachmentLabel(url: string, index: number): string {
  const parsed = URL.parse(url);
  const tail = parsed?.pathname.split('/').filter(Boolean).pop();
  if (!tail) return `附件 ${index + 1}`;
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}

function PostBadges({ post }: { post: WebsiteTrackerPost }) {
  return (
    <>
      {post.focus && (
        <Badge size="2xs" tone="accent">
          <Sparkles aria-hidden="true" className="size-3" strokeWidth={1.8} />
          重点关注
        </Badge>
      )}
      {post.isNew && (
        <Badge size="2xs" tone="success">
          新公告
        </Badge>
      )}
      {(post.changes.length > 0 || post.textChangePendingReview) && (
        <Badge size="2xs" tone="warning">
          内容变更
        </Badge>
      )}
      {post.decision === 'uncertain' && (
        <Badge size="2xs" tone="neutral">
          待核实
        </Badge>
      )}
      {post.wechatAuthRequired && (
        <Badge size="2xs" tone="warning">
          微信正文需授权
        </Badge>
      )}
    </>
  );
}

function PostChangesBlock({ post }: { post: WebsiteTrackerPost }) {
  if (post.changes.length === 0 && !post.textChangePendingReview) return null;
  return (
    <div className="space-y-1 rounded-control bg-inset px-3 py-2 text-xs text-ink-2">
      {post.changes.map((change, index) => (
        <div key={`${change.kind}-${index}`} className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-ink">{CHANGE_LABELS[change.kind]}：</span>
          <span className="line-through text-ink-3">{change.before}</span>
          <ArrowRight aria-hidden="true" className="size-3 shrink-0 text-ink-3" />
          <span className="font-medium text-warning">{change.after}</span>
        </div>
      ))}
      {post.textChangePendingReview && post.changes.length === 0 && (
        <p className="text-ink-3">原文补充变动（待复核）：正文文本有变动，未触发关键事实修订。</p>
      )}
    </div>
  );
}

export function PostCard({
  post,
  onSelect,
  onDismiss,
}: {
  post: WebsiteTrackerPost;
  onSelect: (post: WebsiteTrackerPost) => void;
  onDismiss?: (post: WebsiteTrackerPost) => void;
}) {
  const href = safeHttpUrl(post.originalUrl);

  return (
    <article
      className={cn(
        'group flex flex-col gap-2.5 rounded-card border bg-surface p-4 shadow-hairline transition-colors duration-base hover:bg-hover',
        post.focus ? 'border-line-strong' : 'border-line',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-2">
            <Globe aria-hidden="true" className="size-3.5 shrink-0 text-ink-3" strokeWidth={1.8} />
            <span className="truncate">{post.host}</span>
          </span>
          <PostBadges post={post} />
        </div>
        <time
          className="shrink-0 text-xs tabular-nums text-ink-3"
          dateTime={post.publishedAt}
          title={`发布日期 ${post.publishedAt}`}
        >
          {post.publishedAt}
        </time>
      </div>

      <button
        className="rounded-chip text-left text-base font-semibold leading-snug text-ink outline-none transition-colors duration-fast hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onClick={() => onSelect(post)}
        type="button"
      >
        <span className="line-clamp-2 break-words">{post.title}</span>
      </button>

      {post.summary ? (
        <p className="line-clamp-3 break-words text-sm leading-relaxed text-ink-2">
          {post.summary}
        </p>
      ) : post.wechatAuthRequired ? (
        <p className="text-xs leading-relaxed text-ink-3">
          该条由官网跳转至微信公众号文章，正文需微信授权后查看。
        </p>
      ) : post.contentScope === 'title_only' ? (
        <p className="text-xs leading-relaxed text-ink-3">仅取得官网标题与发布日期。</p>
      ) : null}

      <PostChangesBlock post={post} />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-ink-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {post.attachmentUrls.length > 0 && (
            <button
              className="inline-flex items-center gap-1 rounded-chip text-ink-2 transition-colors duration-fast hover:text-ink"
              onClick={() => onSelect(post)}
              type="button"
            >
              <Paperclip aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.8} />
              <span className="tabular-nums">{post.attachmentUrls.length} 个附件</span>
            </button>
          )}
          {post.contentScope === 'partial_body' && <span>已取得部分正文</span>}
        </div>
        <div className="flex items-center gap-1">
          {onDismiss && (
            <Button
              aria-label={`忽略 ${post.title}`}
              size="sm"
              title="忽略此类公告并记为负反馈"
              variant="ghost"
              onClick={() => onDismiss(post)}
            >
              <EyeOff aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              忽略
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => onSelect(post)}>
            查看详情
          </Button>
          {href && (
            <Button size="sm" variant="ghost" onClick={() => window.open(href)}>
              查看原文 <ExternalLink aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

export function PostDetailDialog({
  post,
  onOpenChange,
  onDismiss,
}: {
  post: WebsiteTrackerPost | null;
  onOpenChange: (open: boolean) => void;
  onDismiss?: (post: WebsiteTrackerPost) => void;
}) {
  const href = post ? safeHttpUrl(post.originalUrl) : undefined;

  return (
    <Dialog open={post !== null} onOpenChange={onOpenChange}>
      <DialogContent scroll size="xl">
        {post && (
          <>
            <DialogHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-ink-3">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink-2">
                  <Globe aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                  {post.host}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{post.publishedAt}</span>
                <PostBadges post={post} />
              </div>
              <DialogClose />
            </DialogHeader>

            <DialogTitle className="mt-2 break-words text-lg leading-snug">
              {post.title}
            </DialogTitle>
            <DialogDescription className="break-all">{post.originalUrl}</DialogDescription>

            <div className="mt-4 space-y-3">
              {post.summary ? (
                <p className="break-words text-sm leading-relaxed text-ink">{post.summary}</p>
              ) : (
                <p className="text-sm leading-relaxed text-ink-3">
                  {post.wechatAuthRequired
                    ? '该条由官网跳转至微信公众号文章，当前仅保留官网标题、发布日期与原文入口。'
                    : '该公告当前仅取得标题与发布日期，请打开官方原文查看完整内容。'}
                </p>
              )}

              <PostChangesBlock post={post} />

              {post.attachmentUrls.length > 0 && (
                <section aria-label="相关附件" className="border-t border-line pt-3">
                  <h3 className="text-xs font-medium text-ink-3">
                    附件（{post.attachmentUrls.length}）
                  </h3>
                  <ul className="mt-2 space-y-1">
                    {post.attachmentUrls.map((url, index) => {
                      const attachmentHref = safeHttpUrl(url);
                      if (!attachmentHref) return null;
                      return (
                        <li key={url}>
                          <button
                            className="flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-left text-xs text-ink-2 transition-colors duration-fast hover:bg-hover hover:text-ink"
                            onClick={() => window.open(attachmentHref)}
                            type="button"
                          >
                            <Paperclip
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-ink-3"
                              strokeWidth={1.8}
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {attachmentLabel(url, index)}
                            </span>
                            <ExternalLink
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-ink-3"
                              strokeWidth={1.8}
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>

            <DialogFooter>
              {onDismiss && post && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    onDismiss(post);
                    onOpenChange(false);
                  }}
                >
                  <EyeOff aria-hidden="true" className="size-4" />
                  忽略此类
                </Button>
              )}
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                关闭
              </Button>
              {href && (
                <Button onClick={() => window.open(href)}>
                  打开官方原文 <ExternalLink aria-hidden="true" className="size-4" />
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function PostCardSkeleton() {
  return (
    <Card aria-hidden="true" className="space-y-3" variant="surface">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-4 w-20" />
      </div>
      <Skeleton className="h-5 w-4/5" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-2/3" />
    </Card>
  );
}
