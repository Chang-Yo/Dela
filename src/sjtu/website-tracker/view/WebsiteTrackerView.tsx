import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Globe, RefreshCw } from 'lucide-react';
import { Streamdown } from 'streamdown';
import { createClient, errorMessage, subscribe } from '../../../core/protocol/contract';
import { Alert } from '../../../ui/alert';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { EmptyState } from '../../../ui/empty-state';
import { ErrorText } from '../../../ui/error-text';
import { Input } from '../../../ui/input';
import { websiteTrackerContract, type WebsiteTrackerCard } from '../contract';

const client = createClient(websiteTrackerContract, window.dela?.bridge);
const cardsQueryKey = ['websiteTracker', 'list'] as const;

const statusLabel: Record<WebsiteTrackerCard['status'], string> = {
  waiting: '等待抓取',
  scanning: '正在同步',
  synced: '已同步',
  partial: '部分获取',
  failed: '同步失败',
};

const statusTone: Record<
  WebsiteTrackerCard['status'],
  'neutral' | 'accent' | 'success' | 'warning' | 'danger'
> = {
  waiting: 'neutral',
  scanning: 'accent',
  synced: 'success',
  partial: 'warning',
  failed: 'danger',
};

function safeHttpUrl(value: string): string | undefined {
  const parsed = URL.parse(value);
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) return undefined;
  if (parsed.username || parsed.password) return undefined;
  return parsed.href;
}

function SiteCard({ card, defaultOpen }: { card: WebsiteTrackerCard; defaultOpen: boolean }) {
  const queryClient = useQueryClient();
  const [preference, setPreference] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const id = card.subscriptionId;

  const action = useMutation({
    mutationFn: async (kind: 'refresh' | 'preference' | 'consent' | 'retry' | 'remove') => {
      switch (kind) {
        case 'refresh':
          return client.refresh(id);
        case 'preference':
          return client.updatePreference({ subscriptionId: id, preference: preference.trim() });
        case 'consent':
          return client.grantConsent(id);
        case 'retry':
          return client.retryModel(id);
        case 'remove':
          return client.remove(id);
      }
    },
    onSuccess: (nextCards, kind) => {
      queryClient.setQueryData(cardsQueryKey, nextCards);
      if (kind === 'preference') setPreference('');
    },
  });

  const busy = action.isPending || card.status === 'scanning';
  const host = URL.parse(card.entryUrl)?.hostname ?? card.entryUrl;
  const entryHref = safeHttpUrl(card.entryUrl);

  return (
    <article className="rounded-card border border-line bg-surface">
      <details open={defaultOpen}>
        <summary className="cursor-pointer rounded-card px-4 py-3 transition-colors duration-base hover:bg-hover">
          <span className="inline-flex flex-wrap items-center gap-2 align-middle text-sm font-semibold">
            <Globe aria-hidden="true" className="size-4 text-ink-3" />
            <span>{host}</span>
            <Badge size="2xs" tone={statusTone[card.status]}>
              {statusLabel[card.status]}
            </Badge>
          </span>
          <span className="mt-1 block break-all text-xs text-ink-3">{card.entryUrl}</span>
          {card.digest && (
            <span className="mt-2 block text-xs text-ink-2">
              <span className="block">{card.digest.brief}</span>
              <span className="mt-1 block tabular-nums text-ink-3">
                {card.digest.confirmedCount} 条已确认 · {card.digest.uncertainCount} 条待核实
              </span>
            </span>
          )}
        </summary>

        <div className="border-t border-line px-4 py-3">
          {entryHref && (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs text-accent-ink underline underline-offset-4"
              onClick={() => window.open(entryHref)}
            >
              官网入口 <ExternalLink aria-hidden="true" className="size-3" />
            </button>
          )}

          {card.digest ? (
            <div className="mt-3 break-words text-sm leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:text-sm [&_h3]:font-semibold [&_li]:my-1 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5">
              <Streamdown mode="static" skipHtml controls={false} linkSafety={{ enabled: false }}>
                {card.digest.fullMarkdown}
              </Streamdown>
            </div>
          ) : (
            <p className="mt-3 text-xs text-ink-3">暂无可读摘要。</p>
          )}

          <form
            className="mt-4 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              action.mutate('preference');
            }}
          >
            <label className="grid min-w-0 flex-1 gap-1 text-xs text-ink-2">
              修改关注偏好
              <Input
                disabled={action.isPending}
                maxLength={4000}
                placeholder="留空可清除偏好"
                value={preference}
                onChange={(event) => setPreference(event.target.value)}
              />
            </label>
            <Button disabled={action.isPending} size="sm" type="submit" variant="outline">
              保存偏好
            </Button>
          </form>
        </div>
      </details>

      {card.authRequired && (
        <Alert className="mx-4 mb-3" tone="neutral">
          校园会话已过期或尚未登录。请完成校园登录后手动刷新。
        </Alert>
      )}

      {card.consentRequired && (
        <div className="mx-4 mb-3 space-y-2 rounded-card border border-line bg-inset px-3 py-2 text-xs">
          <p className="text-ink-2">
            生成摘要需要将受限校园公告内容发送至所选外部云端模型。该授权仅适用于此订阅。
          </p>
          <Button disabled={busy} size="sm" onClick={() => action.mutate('consent')}>
            同意使用外部云端模型并生成摘要
          </Button>
        </div>
      )}

      {card.canRetryModel && !card.consentRequired && (
        <div className="mx-4 mb-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-ink-3">摘要生成失败，可使用本地已抓取快照零重抓重试。</span>
          <Button
            disabled={busy}
            size="sm"
            variant="outline"
            onClick={() => action.mutate('retry')}
          >
            仅重试生成摘要
          </Button>
        </div>
      )}

      {action.error && <ErrorText className="mx-4 mb-3">{errorMessage(action.error)}</ErrorText>}

      <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
        <Button disabled={busy} size="sm" variant="ghost" onClick={() => action.mutate('refresh')}>
          <RefreshCw aria-hidden="true" className="size-3.5" /> 手动刷新
        </Button>
        {confirmRemove ? (
          <>
            <span className="text-xs text-ink-3">退订将删除本站本地摘要。</span>
            <Button
              disabled={action.isPending}
              size="sm"
              variant="destructive"
              onClick={() => action.mutate('remove')}
            >
              确认退订
            </Button>
            <Button
              disabled={action.isPending}
              size="sm"
              variant="ghost"
              onClick={() => setConfirmRemove(false)}
            >
              取消
            </Button>
          </>
        ) : (
          <Button
            disabled={action.isPending}
            size="sm"
            variant="ghost"
            onClick={() => setConfirmRemove(true)}
          >
            退订
          </Button>
        )}
      </div>
    </article>
  );
}

export function WebsiteTrackerView({ target }: { target: { subscriptionId?: string } }) {
  const queryClient = useQueryClient();
  const [entryUrl, setEntryUrl] = useState('');
  const [preference, setPreference] = useState('');

  const cards = useQuery({
    queryKey: cardsQueryKey,
    queryFn: () => client.list(),
  });

  useEffect(
    () =>
      subscribe(websiteTrackerContract, window.dela?.bridge, 'list', (nextCards) => {
        queryClient.setQueryData(cardsQueryKey, nextCards);
      }),
    [queryClient],
  );

  const add = useMutation({
    mutationFn: (input: { entryUrl: string; preference?: string }) => client.add(input),
    onSuccess: () => {
      setEntryUrl('');
      setPreference('');
      void queryClient.invalidateQueries({ queryKey: cardsQueryKey });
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
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col overflow-y-auto px-6 py-6 [scrollbar-width:none] max-md:px-4">
      <header className="border-b border-line pb-4">
        <h1 className="text-xl font-semibold tracking-tight">官网追踪</h1>
        <p className="mt-1 text-xs text-ink-3">
          输入高校官网入口地址，自动追踪最近三个自然日公告并生成带原文溯源的摘要。
        </p>
      </header>

      <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={handleSubmit}>
        <label className="grid min-w-0 flex-1 gap-1 text-xs text-ink-2">
          官网入口地址
          <Input
            disabled={add.isPending}
            placeholder="https://www.sjtu.edu.cn/tg/index.html"
            required
            type="url"
            value={entryUrl}
            onChange={(event) => setEntryUrl(event.target.value)}
          />
        </label>
        <label className="grid min-w-0 flex-1 gap-1 text-xs text-ink-2">
          关注偏好（可选）
          <Input
            disabled={add.isPending}
            maxLength={4000}
            placeholder="例如：重点关注奖学金与选课通知"
            value={preference}
            onChange={(event) => setPreference(event.target.value)}
          />
        </label>
        <Button disabled={add.isPending || !entryUrl.trim()} type="submit">
          添加追踪
        </Button>
      </form>

      {add.error && <ErrorText className="mt-2">{errorMessage(add.error)}</ErrorText>}
      {cards.error && <Alert className="mt-4">{errorMessage(cards.error)}</Alert>}

      <section aria-label="已追踪网站" className="mt-6 flex flex-col gap-3 pb-6">
        {cards.isPending ? (
          <p className="py-12 text-center text-xs text-ink-3">正在加载官网追踪列表…</p>
        ) : !cards.data?.length ? (
          <EmptyState
            icon={Globe}
            title="还没有订阅官网"
            description="在上方输入高校官网入口网址开始追踪。"
          />
        ) : (
          cards.data.map((card) => (
            <SiteCard
              key={card.subscriptionId}
              card={card}
              defaultOpen={target.subscriptionId === card.subscriptionId}
            />
          ))
        )}
      </section>
    </div>
  );
}
