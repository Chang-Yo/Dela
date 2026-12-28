import { useEffect, useEffectEvent, useRef, useState, type ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Ellipsis,
  ExternalLink,
  Globe,
  Minus,
  MousePointerSquareDashed,
  Plus,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import { Alert } from '../../../ui/alert';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { DesktopOnlyNotice } from '../../../ui/desktop-only-notice';
import { EmptyState } from '../../../ui/empty-state';
import { Input } from '../../../ui/input';
import { cn } from '../../../ui/lib/cn';
import { friendlyBrowserError } from '../../../ui/lib/friendly-error';
import { PanelHeader } from '../../../ui/panel-header';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { matchShortcut, type KeybindingMap } from '../../settings/contract';
import { searchEngineDefault, searchEngines } from '../contract';
import { addressToUrl } from './address';
import { BrowserDownloads } from './BrowserDownloads';
import { BrowserFind } from './BrowserFind';
import { BrowserPicker, type CommentTargetsProps } from './BrowserPicker';
import { pageAnchor } from './BrowserPages';
import { browserClient, searchEngineQuery } from './client';
import { useBrowserStore } from './store';

const zoomSteps = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];

export function BrowserTab({
  tabId,
  bindings,
  focused,
  CommentTargets,
}: {
  tabId: string;
  bindings: KeybindingMap;
  focused: boolean;
  CommentTargets: ComponentType<CommentTargetsProps>;
}) {
  const url = useBrowserStore((state) => state.pages[tabId]?.url ?? '');
  const live = useBrowserStore((state) => state.live[tabId]);
  const navigate = useBrowserStore((state) => state.navigate);
  const setVisible = useBrowserStore((state) => state.setVisible);
  const engine = useQuery(searchEngineQuery).data ?? searchEngineDefault;
  const address = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [picking, setPicking] = useState(false);
  const view = live?.view;
  const ready = !!view && !live.error && live.zoom !== null;
  const searching = finding && ready;
  const zoom = live?.zoom ?? 100;
  const smaller = zoomSteps.findLast((value) => value < zoom);
  const larger = zoomSteps.find((value) => value > zoom);
  const setZoom = (percent: number | undefined) => {
    if (!ready || !percent) return;
    view.setZoomFactor(percent / 100);
    useBrowserStore.getState().updateLive(tabId, { zoom: percent });
  };
  const showFind = () => {
    if (!ready) return;
    setPicking(false);
    setFinding(true);
    search.current?.focus();
    search.current?.select();
  };
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const panel = target.closest('[role="tabpanel"]');
    if (
      panel
        ? !panel.contains(address.current)
        : !focused || (target !== document.body && !target.closest('[role="tab"]'))
    )
      return;
    const platform = window.dela?.platform === 'darwin' ? 'mac' : 'other';
    const action = matchShortcut(bindings, event, 'browser', platform);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    switch (action) {
      case 'focus-browser-address':
        // 窄分栏下查找框与地址栏共用一行，先恢复地址栏才能聚焦。
        flushSync(() => {
          setPicking(false);
          setFinding(false);
        });
        address.current?.focus();
        address.current?.select();
        break;
      case 'find-in-document':
        showFind();
        break;
      case 'zoom-in':
        setZoom(larger);
        break;
      case 'zoom-out':
        setZoom(smaller);
        break;
      case 'zoom-reset':
        setZoom(100);
        break;
    }
  });
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => handleKey(event);
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, []);

  if (!window.dela)
    return <DesktopOnlyNotice title="浏览器" description="网页标签仅在 Dela 桌面应用中可用。" />;

  const occupy = () => {
    setVisible(tabId, true);
    return () => setVisible(tabId, false);
  };

  const navigation = (
    <div role="toolbar" aria-label="网页导航" className="flex shrink-0 items-center @xs:gap-1">
      <Tooltip content="上一页">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="上一页"
          disabled={!live?.canGoBack}
          onClick={() => view?.goBack()}
        >
          <ArrowLeft />
        </Button>
      </Tooltip>
      <Tooltip content="下一页">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="下一页"
          disabled={!live?.canGoForward}
          onClick={() => view?.goForward()}
        >
          <ArrowRight />
        </Button>
      </Tooltip>
      <Tooltip content={live?.loading ? '停止加载' : '刷新'}>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={live?.loading ? '停止加载' : '刷新'}
          disabled={!view}
          onClick={() => (live?.loading ? view?.stop() : view?.reload())}
        >
          {live?.loading ? <X /> : <RotateCw />}
        </Button>
      </Tooltip>
    </div>
  );
  const isWebPage = /^https?:\/\//i.test(url);
  const openExternal = () => void browserClient.openExternal(url);
  const pick = (
    <Tooltip content={picking ? '退出选取（Esc）' : '选取网页元素并添加评注'}>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="选取网页元素"
        aria-pressed={picking}
        className="aria-pressed:bg-accent-tint aria-pressed:text-accent-ink"
        disabled={!ready || !isWebPage}
        onClick={() => {
          setFinding(false);
          setPicking(!picking);
        }}
      >
        <MousePointerSquareDashed />
      </Button>
    </Tooltip>
  );
  const find = (
    <Tooltip content="在网页中查找">
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="在网页中查找"
        disabled={!ready}
        onClick={showFind}
      >
        <Search />
      </Button>
    </Tooltip>
  );
  const zoomControls = (
    <div className="flex items-center justify-between gap-1">
      <Tooltip content="缩小网页">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="缩小网页"
          disabled={!smaller}
          onClick={() => setZoom(smaller)}
        >
          <Minus />
        </Button>
      </Tooltip>
      <Tooltip content="重置网页缩放">
        <Button
          size="sm"
          variant="ghost"
          aria-label="重置网页缩放"
          className="tabular-nums"
          onClick={() => setZoom(100)}
        >
          {zoom}%
        </Button>
      </Tooltip>
      <Tooltip content="放大网页">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="放大网页"
          disabled={!larger}
          onClick={() => setZoom(larger)}
        >
          <Plus />
        </Button>
      </Tooltip>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader size="sm" className="relative gap-0.5 @xs:gap-1">
        <div className={searching ? 'hidden @xl:contents' : 'contents'}>
          <div className="hidden @sm:contents">{navigation}</div>
          <form
            className="relative min-w-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (!draft?.trim()) return;
              navigate(tabId, addressToUrl(draft, engine));
              setDraft(null);
              view?.focus();
            }}
          >
            <Input
              ref={address}
              aria-label="网址或搜索内容"
              autoFocus={!url}
              className={cn(
                'h-7 bg-field focus-visible:bg-surface/80 dark:focus-visible:bg-field',
                isWebPage && 'pr-8',
              )}
              placeholder={`输入网址，或用${searchEngines[engine].label}搜索`}
              spellCheck={false}
              value={draft ?? url}
              onBlur={() => setDraft(null)}
              onChange={(event) => setDraft(event.target.value)}
              onFocus={(event) => event.target.select()}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setDraft(null);
              }}
            />
            {isWebPage && (
              <Tooltip content="在系统浏览器中打开">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className="absolute right-0.5 top-1/2 -translate-y-1/2"
                  aria-label="在系统浏览器中打开"
                  onClick={openExternal}
                >
                  <ExternalLink />
                </Button>
              </Tooltip>
            )}
          </form>
        </div>
        {searching ? (
          <BrowserFind view={view} input={search} onClose={() => setFinding(false)} />
        ) : (
          <>
            <div className="hidden @sm:contents">{pick}</div>
            <BrowserDownloads />
            <div className="hidden @sm:contents">
              {find}
              <Popover>
                <Tooltip content="网页缩放">
                  <PopoverTrigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="px-1 tabular-nums"
                      aria-label="网页缩放"
                      disabled={!ready}
                    >
                      {zoom}%
                    </Button>
                  </PopoverTrigger>
                </Tooltip>
                <PopoverContent align="end">{zoomControls}</PopoverContent>
              </Popover>
            </div>
            <Popover>
              <Tooltip content="网页工具">
                <PopoverTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="@sm:hidden"
                    aria-label="网页工具"
                  >
                    <Ellipsis />
                  </Button>
                </PopoverTrigger>
              </Tooltip>
              <PopoverContent align="end" onCloseAutoFocus={(event) => event.preventDefault()}>
                <div className="flex items-center gap-1">
                  {navigation}
                  <PopoverClose asChild>{pick}</PopoverClose>
                  <PopoverClose asChild>{find}</PopoverClose>
                </div>
                {ready && zoomControls}
              </PopoverContent>
            </Popover>
          </>
        )}
        {/* 跳转时改变 webview 高度会让旧页面短暂恢复到 100% 缩放。 */}
        {live?.loading && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 animate-pulse bg-accent/70 motion-reduce:animate-none"
          />
        )}
      </PanelHeader>
      {picking && ready && (
        <BrowserPicker
          tabId={tabId}
          view={view}
          onClose={() => setPicking(false)}
          CommentTargets={CommentTargets}
        />
      )}
      <div
        ref={occupy}
        className="relative flex min-h-0 flex-1 flex-col"
        style={{ anchorName: pageAnchor(tabId) }}
      >
        {!url && <EmptyState className="flex-1" icon={Globe} title="新标签页" />}
        {ready &&
          !picking &&
          (live.responseCode === 429 || live.responseCode === 403) &&
          isWebPage && (
            <div className="pointer-events-none absolute inset-x-2 top-2 z-10 flex justify-center">
              <Alert
                role="status"
                tone="neutral"
                className="floating-panel pointer-events-auto max-w-full gap-0.5 bg-surface py-1 pr-1 pl-2 shadow-raised @3xs:gap-1 @3xs:pl-3"
                action={
                  <>
                    <Tooltip content="在系统浏览器中打开">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="在系统浏览器中打开"
                        onClick={openExternal}
                      >
                        <ExternalLink />
                        <span className="hidden @xs:inline">用系统浏览器打开</span>
                      </Button>
                    </Tooltip>
                    <Tooltip content="关闭访问提示">
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label="关闭访问提示"
                        onClick={() =>
                          useBrowserStore.getState().updateLive(tabId, { responseCode: null })
                        }
                      >
                        <X />
                      </Button>
                    </Tooltip>
                  </>
                }
              >
                {live.responseCode === 429 ? '访问太频繁（429）' : '访问被拒绝（403）'}
              </Alert>
            </div>
          )}
        {live?.error && (
          <EmptyState
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button onClick={() => view?.reload()} size="sm" variant="default">
                  重试
                </Button>
                {isWebPage && (
                  <Button onClick={openExternal} size="sm" variant="outline">
                    <ExternalLink />
                    用系统浏览器打开
                  </Button>
                )}
              </div>
            }
            className="absolute inset-0 z-10 bg-surface"
            description={friendlyBrowserError(live.error)}
            icon={Globe}
            role="alert"
            title="页面无法加载"
          />
        )}
      </div>
    </div>
  );
}
