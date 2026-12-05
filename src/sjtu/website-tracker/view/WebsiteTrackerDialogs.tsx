import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/button';
import { Collapsible, CollapsibleChevron } from '../../../ui/collapsible';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { ErrorText } from '../../../ui/error-text';
import { Field } from '../../../ui/field';
import { Input } from '../../../ui/input';
import type { WebsiteTrackerCard, WebsiteTrackerPost } from '../contract';
import { safeHttpUrl } from './PostCard';

export function hostOf(url: string): string {
  return URL.parse(url)?.hostname ?? url;
}

export function AddSiteDialog({
  open,
  onOpenChange,
  onAdd,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (input: { entryUrl: string; preference?: string }) => Promise<unknown>;
  onAdded: () => void;
}) {
  const [entryUrl, setEntryUrl] = useState('');
  const [preference, setPreference] = useState('');

  const add = useMutation({
    mutationFn: onAdd,
    onSuccess: () => {
      setEntryUrl('');
      setPreference('');
      onOpenChange(false);
      onAdded();
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const url = entryUrl.trim();
    if (!url) return;
    add.mutate({
      entryUrl: url,
      preference: preference.trim() || undefined,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>添加官网订阅</DialogTitle>
          <DialogClose />
        </DialogHeader>
        <DialogDescription>
          输入高校或院系官网入口地址，引擎会自动发现站内公告栏目并生成带原文溯源的摘要。
        </DialogDescription>
        <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
          <Field label="官网入口地址">
            <Input
              autoFocus
              disabled={add.isPending}
              placeholder="https://www.sjtu.edu.cn/tg/index.html"
              required
              type="url"
              value={entryUrl}
              onChange={(event) => setEntryUrl(event.target.value)}
            />
          </Field>
          <Field
            hint="留空将追踪全站近期公告；填写偏好后可重点标出匹配内容。"
            label="关注偏好（可选）"
          >
            <Input
              disabled={add.isPending}
              maxLength={4000}
              placeholder="例如：重点关注奖学金、讲座与选课通知"
              value={preference}
              onChange={(event) => setPreference(event.target.value)}
            />
          </Field>
          {add.error && <ErrorText>{errorMessage(add.error)}</ErrorText>}
          <DialogFooter>
            <Button disabled={add.isPending} variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button disabled={add.isPending || !entryUrl.trim()} type="submit">
              {add.isPending ? '正在添加…' : '开始追踪'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PreferenceDialog({
  card,
  onOpenChange,
  onSave,
  onSaved,
}: {
  card: WebsiteTrackerCard | null;
  onOpenChange: (open: boolean) => void;
  onSave: (input: {
    subscriptionId: string;
    preference: string;
  }) => Promise<readonly WebsiteTrackerCard[]>;
  onSaved: (nextCards: readonly WebsiteTrackerCard[]) => void;
}) {
  const [preference, setPreference] = useState('');

  const save = useMutation({
    mutationFn: onSave,
    onSuccess: (nextCards) => {
      onSaved(nextCards);
      setPreference('');
      onOpenChange(false);
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!card) return;
    save.mutate({ subscriptionId: card.subscriptionId, preference: preference.trim() });
  };

  return (
    <Dialog open={card !== null} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        {card && (
          <>
            <DialogHeader>
              <DialogTitle>修改关注偏好 · {hostOf(card.entryUrl)}</DialogTitle>
              <DialogClose />
            </DialogHeader>
            <DialogDescription>
              保存后会基于本地快照重新整理公告重点，不重新抓取网页。
            </DialogDescription>
            <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
              <Field hint="提交空内容可清除已有筛选偏好。" label="关注偏好">
                <Input
                  autoFocus
                  disabled={save.isPending}
                  maxLength={4000}
                  placeholder="例如：只看本科生与奖学金相关通知"
                  value={preference}
                  onChange={(event) => setPreference(event.target.value)}
                />
              </Field>
              {save.error && <ErrorText>{errorMessage(save.error)}</ErrorText>}
              <DialogFooter>
                <Button
                  disabled={save.isPending}
                  variant="ghost"
                  onClick={() => onOpenChange(false)}
                >
                  取消
                </Button>
                <Button disabled={save.isPending} type="submit">
                  {save.isPending ? '正在保存…' : '保存偏好'}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CoverageDisclosure({ card }: { card: WebsiteTrackerCard }) {
  const [open, setOpen] = useState(false);
  const gaps = card.digest?.coverageGaps ?? [];
  if (gaps.length === 0) return null;

  return (
    <div className="rounded-control bg-inset text-xs">
      <button
        className="flex w-full items-center justify-between gap-2 rounded-control px-3 py-2 text-left text-ink-2 transition-colors duration-fast hover:bg-hover hover:text-ink"
        onClick={() => setOpen((prev) => !prev)}
        type="button"
      >
        <span className="inline-flex items-center gap-1.5">
          <CollapsibleChevron open={open} />
          <span>本次未覆盖的范围</span>
        </span>
        <span className="tabular-nums text-ink-3">{gaps.length} 项</span>
      </button>
      <Collapsible open={open}>
        <ul className="space-y-1 border-t border-line px-3 py-2 text-ink-3">
          {gaps.map((gap, index) => {
            const href = gap.url ? safeHttpUrl(gap.url) : undefined;
            return (
              <li key={`${gap.label}-${index}`} className="flex flex-wrap items-center gap-1.5">
                {href ? (
                  <button
                    className="underline underline-offset-4 hover:text-ink"
                    onClick={() => window.open(href)}
                    type="button"
                  >
                    {gap.label}
                  </button>
                ) : (
                  <span>{gap.label}</span>
                )}
                <span>· {gap.reason}</span>
              </li>
            );
          })}
        </ul>
      </Collapsible>
    </div>
  );
}

export function ArchiveDisclosure({ posts }: { posts: readonly WebsiteTrackerPost[] }) {
  const [open, setOpen] = useState(false);
  if (posts.length === 0) return null;

  return (
    <section
      aria-label="近第 8 至 14 天归档公告"
      className="rounded-card border border-line bg-surface"
    >
      <button
        className="flex w-full items-center justify-between gap-2 rounded-card px-4 py-3 text-left text-xs font-medium text-ink-2 transition-colors duration-fast hover:bg-hover hover:text-ink"
        onClick={() => setOpen((prev) => !prev)}
        type="button"
      >
        <span className="inline-flex items-center gap-1.5">
          <CollapsibleChevron open={open} />
          近第 8 至 14 天归档公告
        </span>
        <span className="tabular-nums text-ink-3">{posts.length} 条</span>
      </button>
      <Collapsible open={open}>
        <ul className="divide-y divide-line border-t border-line px-4 py-1.5">
          {posts.map((post) => {
            const href = safeHttpUrl(post.originalUrl);
            return (
              <li
                key={`${post.subscriptionId}-${post.id}-${post.originalUrl}`}
                className="flex items-center justify-between gap-3 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="shrink-0 tabular-nums text-ink-3">{post.publishedAt}</span>
                  <span className="shrink-0 text-ink-3">{post.host}</span>
                  <span className="min-w-0 truncate text-ink">{post.title}</span>
                </div>
                {href && (
                  <button
                    className="inline-flex shrink-0 items-center gap-1 text-accent-ink hover:underline"
                    onClick={() => window.open(href)}
                    type="button"
                  >
                    原文 <ExternalLink aria-hidden="true" className="size-3" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </Collapsible>
    </section>
  );
}
