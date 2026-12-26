import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Globe, RotateCw, X } from 'lucide-react';
import { Alert } from '../../../ui/alert';
import { Button } from '../../../ui/button';
import { DesktopOnlyNotice } from '../../../ui/desktop-only-notice';
import { EmptyState } from '../../../ui/empty-state';
import { Input } from '../../../ui/input';
import { PanelHeader } from '../../../ui/panel-header';
import { searchEngineDefault, searchEngines } from '../contract';
import { addressToUrl } from './address';
import { pageAnchor } from './BrowserPages';
import { searchEngineQuery } from './client';
import { useBrowserStore } from './store';

export function BrowserTab({ tabId }: { tabId: string }) {
  const url = useBrowserStore((state) => state.pages[tabId]?.url ?? '');
  const live = useBrowserStore((state) => state.live[tabId]);
  const navigate = useBrowserStore((state) => state.navigate);
  const setVisible = useBrowserStore((state) => state.setVisible);
  const engine = useQuery(searchEngineQuery).data ?? searchEngineDefault;
  const [draft, setDraft] = useState<string | null>(null);
  const view = live?.view;

  if (!window.dela)
    return <DesktopOnlyNotice title="浏览器" description="网页标签仅在 Dela 桌面应用中可用。" />;

  const occupy = () => {
    setVisible(tabId, true);
    return () => setVisible(tabId, false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface">
      <PanelHeader size="sm" className="gap-1">
        <div role="toolbar" aria-label="网页导航" className="flex shrink-0 items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="上一页"
            title="上一页"
            disabled={!live?.canGoBack}
            onClick={() => view?.goBack()}
          >
            <ArrowLeft />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="下一页"
            title="下一页"
            disabled={!live?.canGoForward}
            onClick={() => view?.goForward()}
          >
            <ArrowRight />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={live?.loading ? '停止加载' : '刷新'}
            title={live?.loading ? '停止加载' : '刷新'}
            disabled={!view}
            onClick={() => (live?.loading ? view?.stop() : view?.reload())}
          >
            {live?.loading ? <X /> : <RotateCw />}
          </Button>
        </div>
        <form
          className="min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft?.trim()) return;
            navigate(tabId, addressToUrl(draft, engine));
            setDraft(null);
            view?.focus();
          }}
        >
          <Input
            aria-label="网址或搜索内容"
            autoFocus={!url}
            className="h-7"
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
        </form>
      </PanelHeader>
      <div
        ref={occupy}
        className="flex min-h-0 flex-1 flex-col"
        style={{ anchorName: pageAnchor(tabId) }}
      >
        {!url && (
          <EmptyState
            className="flex-1"
            icon={Globe}
            title="新标签页"
            description="在地址栏输入网址或关键词"
          />
        )}
        {live?.error && (
          <Alert
            className="m-3"
            action={
              <Button size="sm" variant="ghost" onClick={() => view?.reload()}>
                重试
              </Button>
            }
          >
            无法打开 {url}：{live.error}
          </Alert>
        )}
      </div>
    </div>
  );
}
