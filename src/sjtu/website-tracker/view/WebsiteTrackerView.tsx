import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CircleAlert,
  Download,
  ExternalLink,
  Globe,
  Plus,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Streamdown } from 'streamdown';
import { createClient, errorMessage, subscribe } from '../../../core/protocol/contract';
import { Alert } from '../../../ui/alert';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { Collapsible, CollapsibleChevron } from '../../../ui/collapsible';
import { ConfirmDialog } from '../../../ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../ui/dropdown-menu';
import { EmptyState } from '../../../ui/empty-state';
import { ErrorText } from '../../../ui/error-text';
import { cn } from '../../../ui/lib/cn';
import { SearchInput } from '../../../ui/search-input';
import { SegmentedControl } from '../../../ui/segmented-control';
import { showToast } from '../../../ui/toast';
import {
  websiteTrackerContract,
  type WebsiteTrackerCard,
  type WebsiteTrackerDeliveryMode,
  type WebsiteTrackerFeedExportResult,
  type WebsiteTrackerPost,
} from '../contract';
import { PostCard, PostCardSkeleton, PostDetailDialog, safeHttpUrl } from './PostCard';
import { SiteSettingsDialog } from './SiteSettingsDialog';
import { TopicAlertsPanel } from './TopicAlertsPanel';
import {
  AddSiteDialog,
  ArchiveDisclosure,
  CoverageDisclosure,
  hostOf,
  PreferenceDialog,
} from './WebsiteTrackerDialogs';

const client = createClient(websiteTrackerContract, window.dela?.bridge);
const cardsQueryKey = ['websiteTracker', 'list'] as const;

type ViewMode = 'feed' | 'sites' | 'topics';
const VIEW_MODES: readonly ViewMode[] = ['feed', 'sites', 'topics'];
const VIEW_LABELS: Record<ViewMode, string> = {
  feed: '公告流',
  sites: '按站点',
  topics: '主题追踪',
};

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

const statusDotClass: Record<WebsiteTrackerCard['status'], string> = {
  waiting: 'bg-ink-3',
  scanning: 'bg-accent animate-pulse',
  synced: 'bg-success',
  partial: 'bg-warning',
  failed: 'bg-danger',
};

const deliveryBadgeLabel: Record<WebsiteTrackerDeliveryMode, string> = {
  immediate: '实时',
  daily_digest: '每日汇总',
  weekly_digest: '每周汇总',
};

function isPostUpdated(post: WebsiteTrackerPost): boolean {
  return post.changes.length > 0 || post.textChangePendingReview;
}

function triggerFeedDownload(result: WebsiteTrackerFeedExportResult) {
  const blob = new Blob([result.content], { type: result.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast({
    variant: 'success',
    title: `已导出 ${result.format === 'atom' ? 'Atom' : 'JSON Feed'}`,
    description: `${result.filename} · ${result.itemCount} 条公开公告`,
  });
}

function SiteControlPanel({
  card,
  embedded = false,
  onEditPreference,
  onOpenSettings,
  onRequestRemove,
}: {
  card: WebsiteTrackerCard;
  embedded?: boolean;
  onEditPreference: (card: WebsiteTrackerCard) => void;
  onOpenSettings: (card: WebsiteTrackerCard) => void;
  onRequestRemove: (card: WebsiteTrackerCard) => void;
}) {
  const queryClient = useQueryClient();
  const id = card.subscriptionId;

  const action = useMutation({
    mutationFn: async (kind: 'refresh' | 'consent' | 'retry') => {
      switch (kind) {
        case 'refresh':
          return client.refresh(id);
        case 'consent':
          return client.grantConsent(id);
        case 'retry':
          return client.retryModel(id);
      }
    },
    onSuccess: (nextCards) => {
      queryClient.setQueryData(cardsQueryKey, nextCards);
    },
  });

  const busy = action.isPending || card.status === 'scanning';
  const entryHref = safeHttpUrl(card.entryUrl);
  const policyBadges = (
    <>
      {card.signalLevel === 'actionable_only' && (
        <Badge size="2xs" tone="accent">
          仅可行动
        </Badge>
      )}
      {card.deliveryPolicy.mode !== 'immediate' && (
        <Badge size="2xs" tone="neutral">
          {deliveryBadgeLabel[card.deliveryPolicy.mode]}
        </Badge>
      )}
    </>
  );
  const actions = (
    <div className="flex flex-wrap items-center gap-1">
      {entryHref && (
        <Button size="sm" variant="ghost" onClick={() => window.open(entryHref)}>
          官网入口 <ExternalLink aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
        </Button>
      )}
      <Button disabled={busy} size="sm" variant="ghost" onClick={() => action.mutate('refresh')}>
        <RefreshCw
          aria-hidden="true"
          className={cn('size-3.5', busy && 'animate-spin')}
          strokeWidth={1.8}
        />
        刷新
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onEditPreference(card)}>
        <SlidersHorizontal aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
        偏好
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onOpenSettings(card)}>
        <Settings2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
        设置
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onRequestRemove(card)}>
        <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
        退订
      </Button>
    </div>
  );

  return (
    <div
      className={cn('space-y-2.5', !embedded && 'rounded-card border border-line bg-surface p-4')}
    >
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="break-all">{card.entryUrl}</span>
            {card.digest?.windowStart && card.digest.windowEnd && (
              <span className="tabular-nums">
                · {card.digest.windowStart} 至 {card.digest.windowEnd}
              </span>
            )}
            {policyBadges}
          </div>
          {actions}
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Globe aria-hidden="true" className="size-4 text-ink-3" strokeWidth={1.8} />
              <span className="text-sm font-semibold text-ink">{hostOf(card.entryUrl)}</span>
              <Badge size="2xs" tone={statusTone[card.status]}>
                {statusLabel[card.status]}
              </Badge>
              {policyBadges}
              {card.digest?.windowStart && card.digest.windowEnd && (
                <span className="text-xs tabular-nums text-ink-3">
                  {card.digest.windowStart} 至 {card.digest.windowEnd}
                </span>
              )}
            </div>
            <p className="mt-1 break-all text-xs text-ink-3">{card.entryUrl}</p>
            {card.digest && <p className="mt-1.5 text-xs text-ink-2">{card.digest.brief}</p>}
          </div>
          {actions}
        </div>
      )}

      {card.authRequired && (
        <Alert tone="neutral">校园会话已过期或尚未登录。请完成校园登录后手动刷新。</Alert>
      )}

      {card.consentRequired && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-inset px-3 py-2 text-xs">
          <p className="text-ink-2">
            生成摘要需要将受限校园公告内容发送至所选外部云端模型，该授权仅适用于此订阅。
          </p>
          <Button disabled={busy} size="sm" onClick={() => action.mutate('consent')}>
            同意使用外部云端模型并生成摘要
          </Button>
        </div>
      )}

      {card.canRetryModel && !card.consentRequired && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-inset px-3 py-2 text-xs">
          <span className="text-ink-2">摘要生成失败，可使用本地已抓取快照零重抓重试。</span>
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

      <CoverageDisclosure card={card} />
      {action.error && <ErrorText>{errorMessage(action.error)}</ErrorText>}
    </div>
  );
}

function SiteGroupCard({
  card,
  defaultOpen,
  searchQuery,
  onlyUpdates,
  onSelectPost,
  onDismissPost,
  onEditPreference,
  onOpenSettings,
  onRequestRemove,
}: {
  card: WebsiteTrackerCard;
  defaultOpen: boolean;
  searchQuery: string;
  onlyUpdates: boolean;
  onSelectPost: (post: WebsiteTrackerPost) => void;
  onDismissPost: (post: WebsiteTrackerPost) => void;
  onEditPreference: (card: WebsiteTrackerCard) => void;
  onOpenSettings: (card: WebsiteTrackerCard) => void;
  onRequestRemove: (card: WebsiteTrackerCard) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const posts = (card.digest?.posts ?? []).filter((post) => {
    if (onlyUpdates && !post.isNew && !isPostUpdated(post)) return false;
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      post.title.toLowerCase().includes(q) ||
      post.summary.toLowerCase().includes(q) ||
      post.host.toLowerCase().includes(q)
    );
  });

  const legacyFallback =
    Boolean(card.digest?.fullMarkdown) &&
    (card.digest?.posts.length ?? 0) === 0 &&
    (card.digest?.archivePosts.length ?? 0) === 0 &&
    (card.digest?.confirmedCount ?? 0) + (card.digest?.uncertainCount ?? 0) > 0;

  return (
    <section className="rounded-card border border-line bg-surface">
      <button
        className="flex w-full items-center justify-between gap-3 rounded-card px-4 py-3 text-left transition-colors duration-base hover:bg-hover"
        onClick={() => setOpen((prev) => !prev)}
        type="button"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <CollapsibleChevron open={open} />
            <Globe aria-hidden="true" className="size-4 text-ink-3" strokeWidth={1.8} />
            <span className="text-sm font-semibold text-ink">{hostOf(card.entryUrl)}</span>
            <Badge size="2xs" tone={statusTone[card.status]}>
              {statusLabel[card.status]}
            </Badge>
            {(card.digest?.newCount ?? 0) > 0 && (
              <Badge size="2xs" tone="success">
                {card.digest!.newCount} 新
              </Badge>
            )}
          </div>
          {card.digest ? (
            <p className="mt-1 truncate pl-5 text-xs text-ink-2">{card.digest.brief}</p>
          ) : (
            <p className="mt-1 truncate pl-5 text-xs text-ink-3">{card.entryUrl}</p>
          )}
        </div>
        <span className="shrink-0 text-xs tabular-nums text-ink-3">
          {card.digest ? `${card.digest.posts.length} 条` : '待同步'}
        </span>
      </button>

      <Collapsible open={open}>
        <div className="space-y-3 border-t border-line px-4 py-3">
          <SiteControlPanel
            card={card}
            embedded
            onEditPreference={onEditPreference}
            onOpenSettings={onOpenSettings}
            onRequestRemove={onRequestRemove}
          />
          {posts.length > 0 ? (
            <div className="flex flex-col gap-3">
              {posts.map((post) => (
                <PostCard
                  key={`${post.subscriptionId}-${post.id}-${post.originalUrl}`}
                  onDismiss={onDismissPost}
                  onSelect={onSelectPost}
                  post={post}
                />
              ))}
            </div>
          ) : legacyFallback ? (
            <div className="break-words text-sm leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:text-sm [&_h3]:font-semibold [&_li]:my-1 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5">
              <Streamdown mode="static" skipHtml controls={false} linkSafety={{ enabled: false }}>
                {card.digest!.fullMarkdown}
              </Streamdown>
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-ink-3">
              {onlyUpdates || searchQuery
                ? '当前筛选条件下没有匹配的公告。'
                : '当前时间窗暂无公告。'}
            </p>
          )}
          <ArchiveDisclosure posts={card.digest?.archivePosts ?? []} />
        </div>
      </Collapsible>
    </section>
  );
}

export function WebsiteTrackerView({ target }: { target: { subscriptionId?: string } }) {
  const queryClient = useQueryClient();
  const [prevTarget, setPrevTarget] = useState(target);
  const [selectedSiteId, setSelectedSiteId] = useState<string>(target.subscriptionId ?? 'all');
  const [viewMode, setViewMode] = useState<ViewMode>('feed');
  const [search, setSearch] = useState('');
  const [onlyUpdates, setOnlyUpdates] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [prefSubId, setPrefSubId] = useState<string | null>(null);
  const [settingsSubId, setSettingsSubId] = useState<string | null>(null);
  const [removeSubId, setRemoveSubId] = useState<string | null>(null);
  const [selectedPost, setSelectedPost] = useState<WebsiteTrackerPost | null>(null);

  if (prevTarget !== target) {
    setPrevTarget(target);
    if (target.subscriptionId) {
      setSelectedSiteId(target.subscriptionId);
      setViewMode('feed');
    }
  }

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

  const refreshAll = useMutation({
    mutationFn: async (items: readonly WebsiteTrackerCard[]) => {
      const failures: string[] = [];
      for (const item of items) {
        if (item.status !== 'scanning') {
          try {
            await client.refresh(item.subscriptionId);
          } catch (error) {
            failures.push(`${hostOf(item.entryUrl)}：${errorMessage(error)}`);
          }
        }
      }
      const latest = await client.list();
      queryClient.setQueryData(cardsQueryKey, latest);
      if (failures.length > 0) {
        throw new Error(`部分站点刷新失败（${failures.length} 个）：${failures[0]}`);
      }
      return latest;
    },
    onSuccess: (nextCards) => {
      queryClient.setQueryData(cardsQueryKey, nextCards);
    },
  });

  const remove = useMutation({
    mutationFn: (subscriptionId: string) => client.remove(subscriptionId),
    onSuccess: (nextCards, removedId) => {
      queryClient.setQueryData(cardsQueryKey, nextCards);
      if (selectedSiteId === removedId) setSelectedSiteId('all');
      setRemoveSubId(null);
    },
  });

  const dismissPost = useMutation({
    mutationFn: (post: WebsiteTrackerPost) =>
      client.dismissPost({
        subscriptionId: post.subscriptionId,
        originalUrl: post.originalUrl,
        title: post.title,
      }),
    onSuccess: (nextCards) => {
      queryClient.setQueryData(cardsQueryKey, nextCards);
      void queryClient.invalidateQueries({ queryKey: ['websiteTracker', 'suppressions'] });
      showToast({ variant: 'neutral', title: '已忽略该公告并加入屏蔽规则' });
    },
  });

  const exportFeed = useMutation({
    mutationFn: (input: {
      scope: 'combined' | 'subscription' | 'topic';
      format: 'atom' | 'jsonfeed';
      subscriptionId?: string;
      topicAlertId?: string;
    }) => client.exportFeed(input),
    onSuccess: triggerFeedDownload,
    onError: (error) => {
      showToast({ variant: 'error', title: '导出失败', description: errorMessage(error) });
    },
  });

  const siteList = cards.data ?? [];
  const prefCard = siteList.find((c) => c.subscriptionId === prefSubId) ?? null;
  const settingsCard = siteList.find((c) => c.subscriptionId === settingsSubId) ?? null;
  const removeCard = siteList.find((c) => c.subscriptionId === removeSubId) ?? null;
  const activeSiteId =
    selectedSiteId !== 'all' && siteList.some((c) => c.subscriptionId === selectedSiteId)
      ? selectedSiteId
      : 'all';
  const selectedSiteCard =
    activeSiteId === 'all'
      ? undefined
      : siteList.find((item) => item.subscriptionId === activeSiteId);

  const allPosts = siteList.flatMap((card) => card.digest?.posts ?? []);
  const newTotal = allPosts.filter((post) => post.isNew).length;
  const updatedTotal = allPosts.filter(isPostUpdated).length;
  const updatesPostsCount = allPosts.filter((post) => post.isNew || isPostUpdated(post)).length;
  const activeOnlyUpdates = onlyUpdates && updatesPostsCount > 0;
  const anyScanning = refreshAll.isPending || siteList.some((card) => card.status === 'scanning');

  const attentionCards = siteList.filter(
    (card) => card.authRequired || card.consentRequired || card.status === 'failed',
  );

  const scopedCards = selectedSiteCard ? [selectedSiteCard] : siteList;
  const queryText = search.trim().toLowerCase();
  const visiblePosts = scopedCards
    .flatMap((card) => card.digest?.posts ?? [])
    .filter((post) => {
      if (activeOnlyUpdates && !post.isNew && !isPostUpdated(post)) return false;
      if (!queryText) return true;
      return (
        post.title.toLowerCase().includes(queryText) ||
        post.summary.toLowerCase().includes(queryText) ||
        post.host.toLowerCase().includes(queryText)
      );
    })
    .sort((left, right) => {
      if (left.focus !== right.focus) return left.focus ? -1 : 1;
      return (
        right.publishedAt.localeCompare(left.publishedAt) ||
        left.originalUrl.localeCompare(right.originalUrl)
      );
    });

  const visibleArchivePosts = scopedCards
    .flatMap((card) => card.digest?.archivePosts ?? [])
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  const visibleGroups = selectedSiteCard ? (selectedSiteCard.digest?.groups ?? []) : [];
  const legacyFeedFallback =
    !queryText &&
    !activeOnlyUpdates &&
    Boolean(selectedSiteCard?.digest?.fullMarkdown) &&
    (selectedSiteCard?.digest?.posts.length ?? 0) === 0 &&
    (selectedSiteCard?.digest?.archivePosts.length ?? 0) === 0 &&
    (selectedSiteCard?.digest?.confirmedCount ?? 0) +
      (selectedSiteCard?.digest?.uncertainCount ?? 0) >
      0;

  return (
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col overflow-y-auto px-6 py-6 [scrollbar-width:none] max-md:px-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-ink">官网追踪</h1>
            {siteList.length > 0 && (
              <span className="text-xs tabular-nums text-ink-3">
                {siteList.length} 个站点 · {allPosts.length} 条公告
              </span>
            )}
            {updatesPostsCount > 0 && (
              <Badge size="2xs" tone="accent">
                {newTotal > 0 && updatedTotal > 0
                  ? `${newTotal} 条新公告 · ${updatedTotal} 条变更`
                  : newTotal > 0
                    ? `${newTotal} 条新公告`
                    : `${updatedTotal} 条变更`}
              </Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-ink-3">
            自动追踪高校官网近期动态，支持跨站主题追踪、偏好试跑预览与标准订阅源导出。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {siteList.length > 0 && (
            <SegmentedControl
              aria-label="展示模式"
              labels={VIEW_LABELS}
              options={VIEW_MODES}
              value={viewMode}
              onValueChange={setViewMode}
            />
          )}
          {siteList.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  aria-label="导出订阅源"
                  disabled={exportFeed.isPending}
                  size="icon-md"
                  title="导出订阅源（仅含公开公告）"
                  variant="ghost"
                >
                  <Download aria-hidden="true" strokeWidth={1.8} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() =>
                    exportFeed.mutate({
                      scope: selectedSiteCard ? 'subscription' : 'combined',
                      format: 'atom',
                      subscriptionId: selectedSiteCard?.subscriptionId,
                    })
                  }
                >
                  导出 Atom 1.0 (.xml)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    exportFeed.mutate({
                      scope: selectedSiteCard ? 'subscription' : 'combined',
                      format: 'jsonfeed',
                      subscriptionId: selectedSiteCard?.subscriptionId,
                    })
                  }
                >
                  导出 JSON Feed 1.1 (.json)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {siteList.length > 0 && (
            <Button
              aria-label="刷新全部站点"
              disabled={anyScanning}
              size="icon-md"
              title="刷新全部站点"
              variant="ghost"
              onClick={() => refreshAll.mutate(siteList)}
            >
              <RefreshCw
                aria-hidden="true"
                className={cn(anyScanning && 'animate-spin')}
                strokeWidth={1.8}
              />
            </Button>
          )}
          <Button size="md" onClick={() => setAddOpen(true)}>
            <Plus aria-hidden="true" className="size-4" strokeWidth={1.8} />
            添加官网
          </Button>
        </div>
      </header>

      {cards.error && <Alert className="mt-4">{errorMessage(cards.error)}</Alert>}
      {refreshAll.error && <Alert className="mt-4">{errorMessage(refreshAll.error)}</Alert>}
      {dismissPost.error && <Alert className="mt-4">{errorMessage(dismissPost.error)}</Alert>}

      {attentionCards.length > 0 && viewMode !== 'topics' && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-inset px-4 py-3 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-ink-2">
            <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
            <span className="min-w-0">
              {attentionCards.length === 1
                ? `${hostOf(attentionCards[0]!.entryUrl)} ${
                    attentionCards[0]!.authRequired
                      ? '需要重新登录校园会话'
                      : attentionCards[0]!.consentRequired
                        ? '等待确认外部模型授权'
                        : '同步异常，可尝试重试'
                  }`
                : `${attentionCards.length} 个站点需要注意（登录过期、模型授权或同步失败）`}
            </span>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSelectedSiteId(attentionCards[0]!.subscriptionId);
              setViewMode('feed');
            }}
          >
            去处理
          </Button>
        </div>
      )}

      {siteList.length > 0 && viewMode !== 'topics' && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition-colors duration-fast',
                activeSiteId === 'all'
                  ? 'bg-selected font-medium text-ink shadow-hairline'
                  : 'bg-inset text-ink-2 hover:bg-hover hover:text-ink',
              )}
              onClick={() => setSelectedSiteId('all')}
              type="button"
            >
              <span>全部站点</span>
              <span className="tabular-nums text-ink-3">{allPosts.length}</span>
            </button>
            {siteList.map((card) => {
              const active = activeSiteId === card.subscriptionId;
              const count = card.digest?.posts.length ?? 0;
              return (
                <button
                  key={card.subscriptionId}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition-colors duration-fast',
                    active
                      ? 'bg-selected font-medium text-ink shadow-hairline'
                      : 'bg-inset text-ink-2 hover:bg-hover hover:text-ink',
                  )}
                  onClick={() => setSelectedSiteId(card.subscriptionId)}
                  type="button"
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 rounded-full', statusDotClass[card.status])}
                  />
                  <span className="max-w-44 truncate">{hostOf(card.entryUrl)}</span>
                  <span className="tabular-nums text-ink-3">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 max-md:w-full">
            {updatesPostsCount > 0 && (
              <button
                aria-pressed={activeOnlyUpdates}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-xs transition-colors duration-fast',
                  activeOnlyUpdates
                    ? 'bg-accent-tint font-medium text-accent-ink'
                    : 'bg-inset text-ink-2 hover:bg-hover hover:text-ink',
                )}
                onClick={() => setOnlyUpdates((prev) => !prev)}
                type="button"
              >
                <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                <span>仅看新动态</span>
              </button>
            )}
            <SearchInput
              aria-label="搜索公告"
              className="w-48 max-md:flex-1"
              placeholder="搜索公告标题或摘要"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
      )}

      <main className="mt-4 flex flex-col gap-3 pb-8">
        {cards.isPending ? (
          <>
            <PostCardSkeleton />
            <PostCardSkeleton />
            <PostCardSkeleton />
          </>
        ) : siteList.length === 0 ? (
          <EmptyState
            action={
              <Button onClick={() => setAddOpen(true)}>
                <Plus aria-hidden="true" className="size-4" strokeWidth={1.8} />
                添加第一个官网
              </Button>
            }
            className="py-16"
            description="输入学院、教务处或部门官网网址，自动整理近期公告与原文链接。"
            icon={Globe}
            title="还没有订阅高校官网"
          />
        ) : viewMode === 'topics' ? (
          <TopicAlertsPanel
            actions={{
              listTopicAlerts: () => client.listTopicAlerts(),
              createTopicAlert: (input) => client.createTopicAlert(input),
              updateTopicAlert: (input) => client.updateTopicAlert(input),
              deleteTopicAlert: (id) => client.deleteTopicAlert(id),
              listTopicMatches: (input) => client.listTopicMatches(input),
              previewTopicAlert: (input) => client.previewTopicAlert(input),
              exportTopicFeed: (topicAlertId, format) =>
                exportFeed.mutate({ scope: 'topic', format, topicAlertId }),
            }}
          />
        ) : viewMode === 'sites' ? (
          scopedCards.map((card) => (
            <SiteGroupCard
              key={card.subscriptionId}
              card={card}
              defaultOpen={
                scopedCards.length === 1 || target.subscriptionId === card.subscriptionId
              }
              onlyUpdates={activeOnlyUpdates}
              searchQuery={queryText}
              onDismissPost={(post) => dismissPost.mutate(post)}
              onEditPreference={(item) => setPrefSubId(item.subscriptionId)}
              onOpenSettings={(item) => setSettingsSubId(item.subscriptionId)}
              onRequestRemove={(item) => setRemoveSubId(item.subscriptionId)}
              onSelectPost={setSelectedPost}
            />
          ))
        ) : (
          <>
            {selectedSiteCard && (
              <SiteControlPanel
                card={selectedSiteCard}
                onEditPreference={(item) => setPrefSubId(item.subscriptionId)}
                onOpenSettings={(item) => setSettingsSubId(item.subscriptionId)}
                onRequestRemove={(item) => setRemoveSubId(item.subscriptionId)}
              />
            )}

            {visibleGroups.length > 0 && (
              <section aria-label="主题汇总" className="grid gap-2 sm:grid-cols-2">
                {visibleGroups.map((group) => (
                  <div
                    key={group.title}
                    className="rounded-card border border-line bg-inset px-4 py-3"
                  >
                    <h2 className="text-xs font-semibold text-ink">{group.title}</h2>
                    <p className="mt-1 text-xs leading-relaxed text-ink-2">{group.summary}</p>
                  </div>
                ))}
              </section>
            )}

            {visiblePosts.length > 0 ? (
              <div className="flex flex-col gap-3">
                {visiblePosts.map((post) => (
                  <PostCard
                    key={`${post.subscriptionId}-${post.id}-${post.originalUrl}`}
                    onDismiss={(item) => dismissPost.mutate(item)}
                    onSelect={setSelectedPost}
                    post={post}
                  />
                ))}
              </div>
            ) : legacyFeedFallback ? (
              <div className="rounded-card border border-line bg-surface p-4 text-sm leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:text-sm [&_h3]:font-semibold [&_li]:my-1 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5">
                <Streamdown mode="static" skipHtml controls={false} linkSafety={{ enabled: false }}>
                  {selectedSiteCard!.digest!.fullMarkdown}
                </Streamdown>
              </div>
            ) : (
              <EmptyState
                className="py-12"
                description={
                  queryText || activeOnlyUpdates
                    ? '调整搜索关键词或取消“仅看新动态”过滤后查看全部公告。'
                    : '当前时间窗内暂无符合条件的公告，可展开下方归档或点击刷新检查更新。'
                }
                icon={Globe}
                title={queryText || activeOnlyUpdates ? '没有匹配的公告' : '暂无近期公告'}
              />
            )}

            <ArchiveDisclosure posts={visibleArchivePosts} />
          </>
        )}
      </main>

      <AddSiteDialog
        open={addOpen}
        onAdd={(input) => client.add(input)}
        onAdded={() => {
          void queryClient.invalidateQueries({ queryKey: cardsQueryKey });
        }}
        onOpenChange={setAddOpen}
      />
      <PreferenceDialog
        key={prefSubId ?? 'none'}
        card={prefCard}
        onOpenChange={(open) => {
          if (!open) setPrefSubId(null);
        }}
        onPreview={(input) => client.previewPreference(input)}
        onSave={(input) => client.updatePreference(input)}
        onSaved={(nextCards) => {
          queryClient.setQueryData(cardsQueryKey, nextCards);
        }}
      />
      <SiteSettingsDialog
        key={settingsSubId ?? 'none'}
        actions={{
          setSignalLevel: (input) => client.setSignalLevel(input),
          configureDelivery: (input) => client.configureDelivery(input),
          listChannels: (subscriptionId) => client.listChannels(subscriptionId),
          setChannelPolicy: (input) => client.setChannelPolicy(input),
          listSuppressions: (subscriptionId) => client.listSuppressions(subscriptionId),
          addSuppression: (input) => client.addSuppression(input),
          removeSuppression: (ruleId) => client.removeSuppression(ruleId),
        }}
        card={settingsCard}
        onCardsUpdated={(nextCards) => {
          queryClient.setQueryData(cardsQueryKey, nextCards);
        }}
        onOpenChange={(open) => {
          if (!open) setSettingsSubId(null);
        }}
      />
      <ConfirmDialog
        busy={remove.isPending}
        confirmLabel={remove.isPending ? '正在退订…' : '确认退订'}
        description={
          removeCard
            ? `退订 ${hostOf(removeCard.entryUrl)} 将停止后台追踪并删除该站点的本地摘要记录。`
            : ''
        }
        destructive
        open={removeCard !== null}
        title="退订该官网？"
        onConfirm={() => {
          if (removeCard) remove.mutate(removeCard.subscriptionId);
        }}
        onOpenChange={(open) => {
          if (!open) setRemoveSubId(null);
        }}
      />
      <PostDetailDialog
        post={selectedPost}
        onDismiss={(item) => dismissPost.mutate(item)}
        onOpenChange={(open) => {
          if (!open) setSelectedPost(null);
        }}
      />
    </div>
  );
}
