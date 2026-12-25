import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Download,
  ExternalLink,
  FlaskConical,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { Alert } from '../../../ui/alert';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import {
  ConfirmDialog,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { EmptyState } from '../../../ui/empty-state';
import { ErrorText } from '../../../ui/error-text';
import { Field } from '../../../ui/field';
import { Input } from '../../../ui/input';
import { cn } from '../../../ui/lib/cn';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import { Switch } from '../../../ui/switch';
import { Textarea } from '../../../ui/textarea';
import type {
  WebsiteTrackerDeliveryMode,
  WebsiteTrackerSignalLevel,
  WebsiteTrackerTopicAlert,
  WebsiteTrackerTopicMatch,
} from '../contract';
import { safeHttpUrl } from './PostCard';

const DELIVERY_LABELS: Record<WebsiteTrackerDeliveryMode, string> = {
  immediate: '实时',
  daily_digest: '每日汇总',
  weekly_digest: '每周汇总',
};

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export interface TopicAlertsActions {
  listTopicAlerts: () => Promise<readonly WebsiteTrackerTopicAlert[]>;
  createTopicAlert: (input: {
    name: string;
    queryText: string;
    signalLevel?: WebsiteTrackerSignalLevel;
    deliveryMode?: WebsiteTrackerDeliveryMode;
    deliveryHourLocal?: number;
    deliveryWeekday?: number;
    enabled?: boolean;
  }) => Promise<readonly WebsiteTrackerTopicAlert[]>;
  updateTopicAlert: (input: {
    id: string;
    name?: string;
    queryText?: string;
    signalLevel?: WebsiteTrackerSignalLevel;
    deliveryMode?: WebsiteTrackerDeliveryMode;
    deliveryHourLocal?: number;
    deliveryWeekday?: number;
    enabled?: boolean;
  }) => Promise<readonly WebsiteTrackerTopicAlert[]>;
  deleteTopicAlert: (id: string) => Promise<readonly WebsiteTrackerTopicAlert[]>;
  listTopicMatches: (input: {
    topicAlertId: string;
    limit?: number;
  }) => Promise<readonly WebsiteTrackerTopicMatch[]>;
  previewTopicAlert: (input: {
    queryText: string;
    signalLevel?: WebsiteTrackerSignalLevel;
    limit?: number;
  }) => Promise<readonly WebsiteTrackerTopicMatch[]>;
  exportTopicFeed: (topicAlertId: string, format: 'atom' | 'jsonfeed') => void;
}

function TopicAlertDialog({
  open,
  editing,
  actions,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  editing: WebsiteTrackerTopicAlert | null;
  actions: TopicAlertsActions;
  onOpenChange: (open: boolean) => void;
  onSaved: (topics: readonly WebsiteTrackerTopicAlert[]) => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const [queryText, setQueryText] = useState(editing?.queryText ?? '');
  const [signalLevel, setSignalLevel] = useState<WebsiteTrackerSignalLevel>(
    editing?.signalLevel ?? 'all',
  );
  const [deliveryMode, setDeliveryMode] = useState<WebsiteTrackerDeliveryMode>(
    editing?.deliveryMode ?? 'immediate',
  );
  const [hourLocal, setHourLocal] = useState<number>(editing?.deliveryHourLocal ?? 8);
  const [weekday, setWeekday] = useState<number>(editing?.deliveryWeekday ?? 1);
  const [previewItems, setPreviewItems] = useState<readonly WebsiteTrackerTopicMatch[] | null>(
    null,
  );

  const preview = useMutation({
    mutationFn: () =>
      actions.previewTopicAlert({ queryText: queryText.trim(), signalLevel, limit: 8 }),
    onSuccess: (items) => {
      setPreviewItems(items);
    },
  });

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        queryText: queryText.trim(),
        signalLevel,
        deliveryMode,
        deliveryHourLocal: hourLocal,
        deliveryWeekday: weekday,
      };
      return editing
        ? actions.updateTopicAlert({ id: editing.id, ...payload })
        : actions.createTopicAlert(payload);
    },
    onSuccess: (nextTopics) => {
      onSaved(nextTopics);
      onOpenChange(false);
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !queryText.trim()) return;
    save.mutate();
  };

  const busy = save.isPending || preview.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent scroll size="lg">
        <DialogHeader>
          <DialogTitle>{editing ? '编辑主题追踪' : '新建主题追踪'}</DialogTitle>
          <DialogClose />
        </DialogHeader>
        <DialogDescription>
          跨全部已订阅高校官网持续检索匹配公告，支持布尔查询与属性筛选。
        </DialogDescription>
        <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
          <Field label="主题名称">
            <Input
              autoFocus
              disabled={busy}
              maxLength={120}
              placeholder="例如：本科生奖学金与资助"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field
            hint="支持 AND / OR / -排除、精确短语以及 site: / has:deadline / has:attachment / change:major"
            label="查询规则"
          >
            <Textarea
              disabled={busy}
              maxLength={2000}
              placeholder="例如：(奖学金 OR 助学金) -体育 has:deadline"
              required
              rows={3}
              value={queryText}
              onChange={(event) => setQueryText(event.target.value)}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="信号量级">
              <Select
                disabled={busy}
                value={signalLevel}
                onValueChange={(value) => setSignalLevel(value as WebsiteTrackerSignalLevel)}
              >
                <SelectTrigger aria-label="主题信号量级">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部匹配公告</SelectItem>
                  <SelectItem value="actionable_only">仅可行动提醒</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="投递节奏">
              <Select
                disabled={busy}
                value={deliveryMode}
                onValueChange={(value) => setDeliveryMode(value as WebsiteTrackerDeliveryMode)}
              >
                <SelectTrigger aria-label="主题投递节奏">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="immediate">实时提醒</SelectItem>
                  <SelectItem value="daily_digest">每日汇总</SelectItem>
                  <SelectItem value="weekly_digest">每周汇总</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {deliveryMode !== 'immediate' && (
              <Field label="汇总时间（本地小时）">
                <Select
                  disabled={busy}
                  value={String(hourLocal)}
                  onValueChange={(value) => setHourLocal(Number(value))}
                >
                  <SelectTrigger aria-label="主题汇总小时">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 24 }, (_, hour) => (
                      <SelectItem key={hour} value={String(hour)}>
                        {String(hour).padStart(2, '0')}:00
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {deliveryMode === 'weekly_digest' && (
              <Field label="汇总星期">
                <Select
                  disabled={busy}
                  value={String(weekday)}
                  onValueChange={(value) => setWeekday(Number(value))}
                >
                  <SelectTrigger aria-label="主题汇总星期">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAY_LABELS.map((label, index) => (
                      <SelectItem key={label} value={String(index)}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>

          {previewItems && (
            <section
              aria-label="主题试跑匹配结果"
              className="space-y-2 rounded-card border border-line bg-inset p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink">本地预览匹配</span>
                <span className="tabular-nums text-ink-3">{previewItems.length} 条</span>
              </div>
              {previewItems.length === 0 ? (
                <p className="py-1 text-ink-3">当前公开缓存中暂无匹配公告。</p>
              ) : (
                <ul className="divide-y divide-line">
                  {previewItems.map((item) => (
                    <li
                      key={item.canonicalMessageId}
                      className="flex items-baseline justify-between gap-2 py-1.5"
                    >
                      <span className="min-w-0 flex-1 truncate text-ink">{item.title}</span>
                      <span className="shrink-0 tabular-nums text-ink-3">
                        {item.primarySiteName} · {item.publishedAt}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {preview.error && <ErrorText>{errorMessage(preview.error)}</ErrorText>}
          {save.error && <ErrorText>{errorMessage(save.error)}</ErrorText>}
          <DialogFooter>
            <Button
              disabled={busy || !queryText.trim()}
              variant="outline"
              onClick={() => preview.mutate()}
            >
              <FlaskConical aria-hidden="true" className="size-4" />
              {preview.isPending ? '正在预览…' : '试跑预览'}
            </Button>
            <Button disabled={busy} variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button disabled={busy || !name.trim() || !queryText.trim()} type="submit">
              {save.isPending ? '正在保存…' : editing ? '保存修改' : '创建追踪'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TopicAlertsPanel({ actions }: { actions: TopicAlertsActions }) {
  const queryClient = useQueryClient();
  const topicsKey = ['websiteTracker', 'topicAlerts'] as const;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<WebsiteTrackerTopicAlert | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WebsiteTrackerTopicAlert | null>(null);

  const topics = useQuery({
    queryKey: topicsKey,
    queryFn: () => actions.listTopicAlerts(),
  });

  const topicList = topics.data ?? [];
  const activeTopic = topicList.find((item) => item.id === selectedId) ?? topicList[0] ?? undefined;

  const matches = useQuery({
    queryKey: ['websiteTracker', 'topicMatches', activeTopic?.id ?? 'none'] as const,
    queryFn: () => actions.listTopicMatches({ topicAlertId: activeTopic!.id, limit: 50 }),
    enabled: Boolean(activeTopic),
  });

  const toggleEnabled = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) => actions.updateTopicAlert(input),
    onSuccess: (nextTopics) => {
      queryClient.setQueryData(topicsKey, nextTopics);
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => actions.deleteTopicAlert(id),
    onSuccess: (nextTopics, removedId) => {
      queryClient.setQueryData(topicsKey, nextTopics);
      if (selectedId === removedId) setSelectedId(null);
      setDeleteTarget(null);
    },
  });

  const handleSaved = (nextTopics: readonly WebsiteTrackerTopicAlert[]) => {
    queryClient.setQueryData(topicsKey, nextTopics);
    void queryClient.invalidateQueries({ queryKey: ['websiteTracker', 'topicMatches'] });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-3">
          仅索引公开公告（遵循隐私边界）。新匹配的主题结果会按设定的投递节奏提醒。
        </p>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          新建主题追踪
        </Button>
      </div>

      {topics.error && <Alert>{errorMessage(topics.error)}</Alert>}
      {toggleEnabled.error && <Alert>{errorMessage(toggleEnabled.error)}</Alert>}

      {topicList.length === 0 ? (
        <EmptyState
          action={
            <Button
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus aria-hidden="true" className="size-4" />
              创建第一个主题
            </Button>
          }
          className="py-12"
          description="设置关键词或布尔规则，跨所有已订阅高校官网自动汇聚匹配公告。"
          icon={Bell}
          title="还没有跨站主题追踪"
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <ul className="space-y-2">
            {topicList.map((topic) => {
              const active = activeTopic?.id === topic.id;
              return (
                <li key={topic.id}>
                  <div
                    className={cn(
                      'rounded-card border p-3 transition-colors duration-fast',
                      active
                        ? 'border-line-strong bg-selected'
                        : 'border-line bg-surface hover:bg-hover',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        className="min-w-0 flex-1 text-left"
                        type="button"
                        onClick={() => setSelectedId(topic.id)}
                      >
                        <p className="truncate text-sm font-semibold text-ink">{topic.name}</p>
                        <p className="mt-0.5 truncate text-xs text-ink-3">{topic.queryText}</p>
                      </button>
                      <Switch
                        aria-label={`启用主题 ${topic.name}`}
                        checked={topic.enabled}
                        disabled={toggleEnabled.isPending}
                        onCheckedChange={(checked) =>
                          toggleEnabled.mutate({ id: topic.id, enabled: checked })
                        }
                      />
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge size="2xs" tone="neutral">
                          {DELIVERY_LABELS[topic.deliveryMode]}
                        </Badge>
                        {topic.signalLevel === 'actionable_only' && (
                          <Badge size="2xs" tone="accent">
                            仅可行动
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5">
                        <Button
                          aria-label={`导出 ${topic.name} JSON Feed`}
                          size="icon-sm"
                          title="导出 JSON Feed"
                          variant="ghost"
                          onClick={() => actions.exportTopicFeed(topic.id, 'jsonfeed')}
                        >
                          <Download aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                        </Button>
                        <Button
                          aria-label={`编辑主题 ${topic.name}`}
                          size="icon-sm"
                          title="编辑主题"
                          variant="ghost"
                          onClick={() => {
                            setEditing(topic);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                        </Button>
                        <Button
                          aria-label={`删除主题 ${topic.name}`}
                          size="icon-sm"
                          title="删除主题"
                          variant="ghost"
                          onClick={() => setDeleteTarget(topic)}
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                        </Button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <section
            aria-label="主题匹配公告"
            className="space-y-3 rounded-card border border-line bg-surface p-4"
          >
            {activeTopic && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-ink">{activeTopic.name}</h2>
                  <p className="truncate text-xs text-ink-3">{activeTopic.queryText}</p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => actions.exportTopicFeed(activeTopic.id, 'atom')}
                  >
                    Atom
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => actions.exportTopicFeed(activeTopic.id, 'jsonfeed')}
                  >
                    JSON Feed
                  </Button>
                </div>
              </div>
            )}

            {matches.error && <ErrorText>{errorMessage(matches.error)}</ErrorText>}
            {matches.isPending ? (
              <p className="py-6 text-center text-xs text-ink-3">正在加载匹配结果…</p>
            ) : (matches.data ?? []).length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-3">
                暂无匹配的公开公告。新公告入库后会自动评估并展示在这里。
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {(matches.data ?? []).map((item) => {
                  const href = safeHttpUrl(item.originalUrl);
                  return (
                    <li key={item.canonicalMessageId} className="space-y-1.5 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge size="2xs" tone="neutral">
                            {item.primarySiteName}
                          </Badge>
                          {item.focus && (
                            <Badge size="2xs" tone="accent">
                              <Sparkles aria-hidden="true" className="size-3" />
                              重点
                            </Badge>
                          )}
                          {item.hasMajorChange && (
                            <Badge size="2xs" tone="warning">
                              关键变更
                            </Badge>
                          )}
                          {item.sources.length > 1 && (
                            <Badge size="2xs" tone="neutral">
                              {item.sources.length} 站重复
                            </Badge>
                          )}
                        </div>
                        <span className="tabular-nums text-ink-3">{item.publishedAt}</span>
                      </div>
                      <p className="text-sm font-medium text-ink">{item.title}</p>
                      {item.summary && (
                        <p className="line-clamp-2 text-xs leading-relaxed text-ink-2">
                          {item.summary}
                        </p>
                      )}
                      {href && (
                        <Button size="sm" variant="ghost" onClick={() => window.open(href)}>
                          查看原文 <ExternalLink aria-hidden="true" className="size-3.5" />
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      <TopicAlertDialog
        key={`${editing?.id ?? 'new'}-${dialogOpen ? 'open' : 'closed'}`}
        actions={actions}
        editing={editing}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={handleSaved}
      />

      <ConfirmDialog
        busy={remove.isPending}
        confirmLabel={remove.isPending ? '正在删除…' : '确认删除'}
        description={deleteTarget ? `删除主题「${deleteTarget.name}」后将停止跨站匹配提醒。` : ''}
        destructive
        open={deleteTarget !== null}
        title="删除该主题追踪？"
        onConfirm={() => {
          if (deleteTarget) remove.mutate(deleteTarget.id);
        }}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
