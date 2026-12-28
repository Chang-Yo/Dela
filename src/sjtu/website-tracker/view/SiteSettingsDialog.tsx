import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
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
import { showToast } from '../../../ui/toast';
import type {
  WebsiteTrackerCard,
  WebsiteTrackerChannelInfo,
  WebsiteTrackerChannelPolicy,
  WebsiteTrackerDeliveryMode,
  WebsiteTrackerSignalLevel,
  WebsiteTrackerSuppressionKind,
  WebsiteTrackerSuppressionRule,
} from '../contract';
import { hostOf } from './WebsiteTrackerDialogs';

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

const SUPPRESSION_KIND_LABELS: Record<WebsiteTrackerSuppressionKind, string> = {
  title_keyword: '标题关键词',
  url_pattern: 'URL 匹配',
  channel_url: '栏目地址',
  message_id: '单条记录',
};

const CHANNEL_POLICY_LABELS: Record<WebsiteTrackerChannelPolicy, string> = {
  enabled: '启用',
  priority: '优先',
  muted: '静音',
};

export interface SiteSettingsActions {
  setSignalLevel: (input: {
    subscriptionId: string;
    signalLevel: WebsiteTrackerSignalLevel;
  }) => Promise<readonly WebsiteTrackerCard[]>;
  configureDelivery: (input: {
    subscriptionId: string;
    mode: WebsiteTrackerDeliveryMode;
    hourLocal?: number;
    weekday?: number;
  }) => Promise<readonly WebsiteTrackerCard[]>;
  listChannels: (subscriptionId: string) => Promise<readonly WebsiteTrackerChannelInfo[]>;
  setChannelPolicy: (input: {
    subscriptionId: string;
    channelUrl: string;
    policy: WebsiteTrackerChannelPolicy;
  }) => Promise<readonly WebsiteTrackerChannelInfo[]>;
  listSuppressions: (subscriptionId?: string) => Promise<readonly WebsiteTrackerSuppressionRule[]>;
  addSuppression: (input: {
    subscriptionId?: string | null;
    kind: WebsiteTrackerSuppressionKind;
    pattern: string;
    reason?: string;
  }) => Promise<readonly WebsiteTrackerSuppressionRule[]>;
  removeSuppression: (ruleId: string) => Promise<readonly WebsiteTrackerSuppressionRule[]>;
}

export function SiteSettingsDialog({
  card,
  actions,
  onCardsUpdated,
  onOpenChange,
}: {
  card: WebsiteTrackerCard | null;
  actions: SiteSettingsActions;
  onCardsUpdated: (cards: readonly WebsiteTrackerCard[]) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const subId = card?.subscriptionId ?? '';
  const [signalLevel, setSignalLevel] = useState<WebsiteTrackerSignalLevel>(
    card?.signalLevel ?? 'all',
  );
  const [deliveryMode, setDeliveryMode] = useState<WebsiteTrackerDeliveryMode>(
    card?.deliveryPolicy.mode ?? 'immediate',
  );
  const [hourLocal, setHourLocal] = useState<number>(card?.deliveryPolicy.hourLocal ?? 8);
  const [weekday, setWeekday] = useState<number>(card?.deliveryPolicy.weekday ?? 1);
  const [ruleKind, setRuleKind] = useState<'title_keyword' | 'url_pattern'>('title_keyword');
  const [rulePattern, setRulePattern] = useState('');

  const channelsKey = ['websiteTracker', 'channels', subId] as const;
  const suppressionsKey = ['websiteTracker', 'suppressions', subId] as const;

  const channels = useQuery({
    queryKey: channelsKey,
    queryFn: () => actions.listChannels(subId),
    enabled: Boolean(card),
  });

  const suppressions = useQuery({
    queryKey: suppressionsKey,
    queryFn: () => actions.listSuppressions(subId),
    enabled: Boolean(card),
  });

  const savePolicy = useMutation({
    mutationFn: async () => {
      if (!card) return [];
      const afterSignal = await actions.setSignalLevel({
        subscriptionId: card.subscriptionId,
        signalLevel,
      });
      onCardsUpdated(afterSignal);
      return actions.configureDelivery({
        subscriptionId: card.subscriptionId,
        mode: deliveryMode,
        hourLocal,
        weekday,
      });
    },
    onSuccess: (nextCards) => {
      onCardsUpdated(nextCards);
      showToast({ variant: 'success', title: '站点提醒设置已保存' });
    },
  });

  const updateChannel = useMutation({
    mutationFn: actions.setChannelPolicy,
    onSuccess: (nextChannels) => {
      queryClient.setQueryData(channelsKey, nextChannels);
    },
  });

  const addRule = useMutation({
    mutationFn: actions.addSuppression,
    onSuccess: (nextRules) => {
      queryClient.setQueryData(suppressionsKey, nextRules);
      setRulePattern('');
    },
  });

  const removeRule = useMutation({
    mutationFn: async (ruleId: string) => {
      await actions.removeSuppression(ruleId);
      return actions.listSuppressions(subId);
    },
    onSuccess: (nextRules) => {
      queryClient.setQueryData(suppressionsKey, nextRules);
    },
  });

  const handleAddRule = (event: FormEvent) => {
    event.preventDefault();
    const pattern = rulePattern.trim();
    if (!card || !pattern) return;
    addRule.mutate({
      subscriptionId: card.subscriptionId,
      kind: ruleKind,
      pattern,
    });
  };

  return (
    <Dialog open={card !== null} onOpenChange={onOpenChange}>
      <DialogContent scroll size="xl">
        {card && (
          <>
            <DialogHeader>
              <DialogTitle>站点设置 · {hostOf(card.entryUrl)}</DialogTitle>
              <DialogClose />
            </DialogHeader>
            <DialogDescription>
              调整提醒信号量级、投递节奏、站内栏目优先级与屏蔽规则。
            </DialogDescription>

            <div className="mt-4 space-y-5">
              <section
                aria-label="信号量级与投递节奏"
                className="space-y-3 rounded-card border border-line bg-inset p-4"
              >
                <h2 className="text-xs font-semibold text-ink">信号量级与投递节奏</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="信号量级">
                    <Select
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
                  <Field label="投递节奏">
                    <Select
                      value={deliveryMode}
                      onValueChange={(value) =>
                        setDeliveryMode(value as WebsiteTrackerDeliveryMode)
                      }
                    >
                      <SelectTrigger aria-label="投递节奏">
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
                        value={String(hourLocal)}
                        onValueChange={(value) => setHourLocal(Number(value))}
                      >
                        <SelectTrigger aria-label="汇总小时">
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
                        value={String(weekday)}
                        onValueChange={(value) => setWeekday(Number(value))}
                      >
                        <SelectTrigger aria-label="汇总星期">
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
                {savePolicy.error && <ErrorText>{errorMessage(savePolicy.error)}</ErrorText>}
                <div className="flex justify-end">
                  <Button
                    disabled={savePolicy.isPending}
                    size="sm"
                    onClick={() => savePolicy.mutate()}
                  >
                    {savePolicy.isPending ? '正在保存…' : '保存提醒设置'}
                  </Button>
                </div>
              </section>

              <section
                aria-label="站内栏目策略"
                className="space-y-2.5 rounded-card border border-line bg-surface p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-ink">站内栏目策略</h2>
                  <span className="text-xs text-ink-3">
                    {channels.data ? `${channels.data.length} 个栏目` : '加载中…'}
                  </span>
                </div>
                {channels.error && <ErrorText>{errorMessage(channels.error)}</ErrorText>}
                {updateChannel.error && <ErrorText>{errorMessage(updateChannel.error)}</ErrorText>}
                {channels.data && channels.data.length === 0 ? (
                  <p className="py-2 text-xs text-ink-3">尚未发现可配置的站内栏目。</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {(channels.data ?? []).map((channel) => (
                      <li
                        key={channel.channelUrl}
                        className="flex flex-wrap items-center justify-between gap-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-medium text-ink">
                              {channel.channelLabel || channel.channelUrl}
                            </span>
                            {channel.lastErrorCode && (
                              <Badge size="2xs" tone="warning">
                                {channel.lastErrorCode}
                              </Badge>
                            )}
                          </div>
                          <p className="truncate text-ink-3">{channel.channelUrl}</p>
                        </div>
                        <div className="w-28 shrink-0">
                          <Select
                            disabled={updateChannel.isPending}
                            value={channel.policy}
                            onValueChange={(value) =>
                              updateChannel.mutate({
                                subscriptionId: card.subscriptionId,
                                channelUrl: channel.channelUrl,
                                policy: value as WebsiteTrackerChannelPolicy,
                              })
                            }
                          >
                            <SelectTrigger
                              aria-label={`${channel.channelLabel || channel.channelUrl} 策略`}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {(
                                Object.keys(CHANNEL_POLICY_LABELS) as WebsiteTrackerChannelPolicy[]
                              ).map((policy) => (
                                <SelectItem key={policy} value={policy}>
                                  {CHANNEL_POLICY_LABELS[policy]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section
                aria-label="屏蔽规则"
                className="space-y-3 rounded-card border border-line bg-surface p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-ink">屏蔽规则（负反馈）</h2>
                  <span className="text-xs text-ink-3">
                    {suppressions.data ? `${suppressions.data.length} 条` : '加载中…'}
                  </span>
                </div>
                <form className="flex flex-wrap items-center gap-2" onSubmit={handleAddRule}>
                  <div className="w-32 shrink-0">
                    <Select
                      value={ruleKind}
                      onValueChange={(value) =>
                        setRuleKind(value as 'title_keyword' | 'url_pattern')
                      }
                    >
                      <SelectTrigger aria-label="屏蔽规则类型">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="title_keyword">标题关键词</SelectItem>
                        <SelectItem value="url_pattern">URL 匹配</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Input
                    className="min-w-44 flex-1"
                    disabled={addRule.isPending}
                    placeholder={
                      ruleKind === 'title_keyword'
                        ? '输入要屏蔽的关键词，如：食堂菜单'
                        : '输入要屏蔽的 URL 片段或完整地址'
                    }
                    value={rulePattern}
                    onChange={(event) => setRulePattern(event.target.value)}
                  />
                  <Button
                    disabled={addRule.isPending || !rulePattern.trim()}
                    size="sm"
                    type="submit"
                    variant="outline"
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    添加
                  </Button>
                </form>
                {suppressions.error && <ErrorText>{errorMessage(suppressions.error)}</ErrorText>}
                {addRule.error && <ErrorText>{errorMessage(addRule.error)}</ErrorText>}
                {removeRule.error && <ErrorText>{errorMessage(removeRule.error)}</ErrorText>}
                {(suppressions.data ?? []).length === 0 ? (
                  <p className="py-1 text-xs text-ink-3">
                    暂无屏蔽规则。也可以在公告卡片上点击“忽略”快速屏蔽。
                  </p>
                ) : (
                  <ul className="divide-y divide-line">
                    {(suppressions.data ?? []).map((rule) => (
                      <li
                        key={rule.id}
                        className="flex items-center justify-between gap-2 py-2 text-xs"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <Badge size="2xs" tone="neutral">
                            {SUPPRESSION_KIND_LABELS[rule.kind]}
                          </Badge>
                          <span className="truncate font-medium text-ink">{rule.pattern}</span>
                          {rule.reason && (
                            <span className="truncate text-ink-3">· {rule.reason}</span>
                          )}
                        </div>
                        <Button
                          aria-label={`删除屏蔽规则 ${rule.pattern}`}
                          disabled={removeRule.isPending}
                          size="icon-sm"
                          title="删除屏蔽规则"
                          variant="ghost"
                          onClick={() => removeRule.mutate(rule.id)}
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                关闭
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
