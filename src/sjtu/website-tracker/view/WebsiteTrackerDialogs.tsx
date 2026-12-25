import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ExternalLink, FlaskConical, Sparkles } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { Badge } from '../../../ui/badge';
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import { Textarea } from '../../../ui/textarea';
import type {
  WebsiteTrackerCard,
  WebsiteTrackerPost,
  WebsiteTrackerPreferencePreview,
  WebsiteTrackerSignalLevel,
} from '../contract';
import { safeHttpUrl } from './PostCard';

export function hostOf(url: string): string {
  return URL.parse(url)?.hostname ?? url;
}

const PREVIEW_DECISION_LABEL: Record<'included' | 'excluded' | 'uncertain', string> = {
  included: '收录',
  excluded: '排除',
  uncertain: '待核实',
};

const PREVIEW_DECISION_TONE: Record<
  'included' | 'excluded' | 'uncertain',
  'success' | 'neutral' | 'warning'
> = {
  included: 'success',
  excluded: 'neutral',
  uncertain: 'warning',
};

export function AddSiteDialog({
  open,
  onOpenChange,
  onAdd,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (input: {
    entryUrl: string;
    preference?: string;
    signalLevel?: WebsiteTrackerSignalLevel;
  }) => Promise<unknown>;
  onAdded: () => void;
}) {
  const [entryUrl, setEntryUrl] = useState('');
  const [preference, setPreference] = useState('');
  const [signalLevel, setSignalLevel] = useState<WebsiteTrackerSignalLevel>('all');

  const add = useMutation({
    mutationFn: onAdd,
    onSuccess: () => {
      setEntryUrl('');
      setPreference('');
      setSignalLevel('all');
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
      signalLevel,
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
            hint="支持自然语言或结构化查询语法，例如：奖学金 OR 选课 -体育 has:deadline"
            label="关注偏好（可选）"
          >
            <Textarea
              disabled={add.isPending}
              maxLength={4000}
              placeholder="例如：重点关注奖学金、讲座与选课通知"
              rows={2}
              value={preference}
              onChange={(event) => setPreference(event.target.value)}
            />
          </Field>
          <Field
            hint="仅可行动提醒会过滤掉无截止日、活动时间或关键变更的常规动态。"
            label="信号量级"
          >
            <Select
              disabled={add.isPending}
              value={signalLevel}
              onValueChange={(value) => setSignalLevel(value as WebsiteTrackerSignalLevel)}
            >
              <SelectTrigger aria-label="信号量级">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部公告</SelectItem>
                <SelectItem value="actionable_only">仅可行动提醒</SelectItem>
              </SelectContent>
            </Select>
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
  onPreview,
  onSaved,
}: {
  card: WebsiteTrackerCard | null;
  onOpenChange: (open: boolean) => void;
  onSave: (input: {
    subscriptionId: string;
    preference: string;
  }) => Promise<readonly WebsiteTrackerCard[]>;
  onPreview: (input: {
    subscriptionId: string;
    candidatePreference: string;
    signalLevel?: WebsiteTrackerSignalLevel;
  }) => Promise<WebsiteTrackerPreferencePreview>;
  onSaved: (nextCards: readonly WebsiteTrackerCard[]) => void;
}) {
  const [preference, setPreference] = useState('');
  const [previewResult, setPreviewResult] = useState<WebsiteTrackerPreferencePreview | null>(null);

  const preview = useMutation({
    mutationFn: onPreview,
    onSuccess: (result) => {
      setPreviewResult(result);
    },
  });

  const save = useMutation({
    mutationFn: onSave,
    onSuccess: (nextCards) => {
      onSaved(nextCards);
      setPreference('');
      setPreviewResult(null);
      onOpenChange(false);
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!card) return;
    save.mutate({ subscriptionId: card.subscriptionId, preference: preference.trim() });
  };

  const busy = save.isPending || preview.isPending;

  return (
    <Dialog open={card !== null} onOpenChange={onOpenChange}>
      <DialogContent scroll size="lg">
        {card && (
          <>
            <DialogHeader>
              <DialogTitle>修改关注偏好 · {hostOf(card.entryUrl)}</DialogTitle>
              <DialogClose />
            </DialogHeader>
            <DialogDescription>
              保存后会基于本地快照重新整理公告重点，不重新抓取网页。可先试跑预览筛选效果。
            </DialogDescription>
            <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
              <Field
                hint="支持自然语言或结构化查询（如 奖学金 OR 资助 -体育 has:deadline）；留空可清除筛选。"
                label="关注偏好"
              >
                <Textarea
                  autoFocus
                  disabled={busy}
                  maxLength={4000}
                  placeholder="例如：只看本科生与奖学金相关通知，排除体育活动"
                  rows={3}
                  value={preference}
                  onChange={(event) => setPreference(event.target.value)}
                />
              </Field>

              {previewResult && (
                <section
                  aria-label="偏好试跑预览结果"
                  className="space-y-2.5 rounded-card border border-line bg-inset p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge size="2xs" tone="accent">
                        重点 {previewResult.focusCount}
                      </Badge>
                      <Badge size="2xs" tone="success">
                        收录 {previewResult.includedCount}
                      </Badge>
                      <Badge size="2xs" tone="neutral">
                        排除 {previewResult.excludedCount}
                      </Badge>
                      {previewResult.uncertainCount > 0 && (
                        <Badge size="2xs" tone="warning">
                          待核实 {previewResult.uncertainCount}
                        </Badge>
                      )}
                    </div>
                    <span className="text-ink-3">共评估 {previewResult.totalEvaluated} 条</span>
                  </div>
                  {previewResult.items.length > 0 ? (
                    <ul className="divide-y divide-line">
                      {previewResult.items.slice(0, 8).map((item) => (
                        <li
                          key={item.messageId}
                          className="flex items-start justify-between gap-2 py-1.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-ink">{item.title}</p>
                            {item.summary && <p className="truncate text-ink-3">{item.summary}</p>}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {item.focus && (
                              <Badge size="2xs" tone="accent">
                                <Sparkles aria-hidden="true" className="size-3" />
                                重点
                              </Badge>
                            )}
                            <Badge size="2xs" tone={PREVIEW_DECISION_TONE[item.decision]}>
                              {PREVIEW_DECISION_LABEL[item.decision]}
                            </Badge>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="py-2 text-center text-ink-3">本地快照暂无可评估公告。</p>
                  )}
                </section>
              )}

              {preview.error && <ErrorText>{errorMessage(preview.error)}</ErrorText>}
              {save.error && <ErrorText>{errorMessage(save.error)}</ErrorText>}
              <DialogFooter>
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() =>
                    preview.mutate({
                      subscriptionId: card.subscriptionId,
                      candidatePreference: preference.trim(),
                      signalLevel: card.signalLevel,
                    })
                  }
                >
                  <FlaskConical aria-hidden="true" className="size-4" />
                  {preview.isPending ? '正在试跑…' : '试跑预览'}
                </Button>
                <Button disabled={busy} variant="ghost" onClick={() => onOpenChange(false)}>
                  取消
                </Button>
                <Button disabled={busy} type="submit">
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
