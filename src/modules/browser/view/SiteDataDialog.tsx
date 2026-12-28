import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Globe, RefreshCw, Trash2 } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { Alert } from '../../../ui/alert';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import {
  ConfirmDialog,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { EmptyState } from '../../../ui/empty-state';
import { InfoTip } from '../../../ui/info-tip';
import { SearchInput } from '../../../ui/search-input';
import { showToast } from '../../../ui/toast';
import type { BrowserSite } from '../contract';
import { browserClient } from './client';

export function SiteDataDialog({
  onClose,
  onCleared,
}: {
  onClose: () => void;
  onCleared: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<BrowserSite | null>(null);
  const sites = useQuery({
    queryKey: ['browser', 'sites'],
    queryFn: () => browserClient.sites(),
    gcTime: 0,
  });
  const clear = useMutation({
    mutationFn: (domain: string) => browserClient.clearSite(domain),
    onSuccess: (_, domain) => {
      onCleared();
      showToast({ variant: 'success', title: `已清除 ${domain} 的网站数据` });
    },
    onError: (cause) =>
      showToast({ variant: 'error', title: '清除失败', description: errorMessage(cause) }),
    onSettled: () => {
      setSelected(null);
      void sites.refetch();
    },
  });
  const search = query.trim().toLowerCase();
  const filtered = sites.data?.filter(
    ({ domain, hosts }) => domain.includes(search) || hosts.some((host) => host.includes(search)),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !clear.isPending) onClose();
      }}
    >
      <DialogContent size="lg" scroll className="flex flex-col">
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>网站数据</DialogTitle>
            <InfoTip label="网站数据说明" align="start" side="bottom">
              <div className="grid gap-2">
                <p>子站按主域名合并。网站有数据并不代表已登录。</p>
                <p>持久 Cookie 的有效期由网站决定，会话 Cookie 在退出 Dela 时失效。</p>
              </div>
            </InfoTip>
          </div>
          <DialogClose />
        </DialogHeader>
        <DialogDescription className="sr-only">按域名查找或清除网站数据。</DialogDescription>
        <div className="mt-4 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SearchInput
              autoFocus
              aria-label="搜索域名"
              placeholder="搜索域名"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <Tooltip content="刷新网站数据">
            <Button
              aria-label="刷新网站数据"
              variant="ghost"
              size="icon-md"
              disabled={sites.isFetching || clear.isPending}
              onClick={() => void sites.refetch()}
            >
              <RefreshCw />
            </Button>
          </Tooltip>
        </div>
        <div className="mt-2 max-h-80 overflow-y-auto">
          {sites.isPending ? (
            <p className="py-6 text-center text-sm text-ink-3">正在读取网站数据…</p>
          ) : sites.error ? (
            <Alert role="alert">{errorMessage(sites.error)}</Alert>
          ) : !filtered?.length ? (
            <EmptyState icon={Globe} title={search ? '没有匹配的网站' : '暂无网站数据'} />
          ) : (
            <ul className="divide-y divide-line">
              {filtered.map((site) => {
                const { domain, hosts, persistentCookies, sessionCookies, hasStorage, openTabs } =
                  site;
                const subdomains = hosts.filter((host) => host !== domain);
                const details = [
                  persistentCookies && `${persistentCookies} 个持久 Cookie`,
                  sessionCookies && `${sessionCookies} 个会话 Cookie`,
                  hasStorage && '本地数据',
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <li key={domain} className="flex items-center gap-3 py-3">
                    <Globe aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium wrap-anywhere select-text">
                          {domain}
                        </span>
                        {openTabs > 0 && <Badge dot={false}>已打开 {openTabs} 页</Badge>}
                      </div>
                      {subdomains.length > 0 && (
                        <p
                          className="truncate text-xs text-ink-2 select-text"
                          title={subdomains.join('、')}
                        >
                          {subdomains.filter((host) => host.includes(search)).join('、')}
                        </p>
                      )}
                      <p className="text-xs text-ink-3">{details}</p>
                    </div>
                    <Tooltip content="清除网站数据">
                      <Button
                        aria-label={`清除 ${domain} 的网站数据`}
                        variant="ghost"
                        size="icon-sm"
                        disabled={sites.isFetching || clear.isPending}
                        onClick={() => setSelected(site)}
                      >
                        <Trash2 />
                      </Button>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {selected && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open && !clear.isPending) setSelected(null);
            }}
            title={<span className="wrap-anywhere">清除 {selected.domain} 的网站数据？</span>}
            description={
              <>
                一并清除该域名和子站的
                Cookie、已检测到的本地数据和缓存。未同步的内容会丢失，可能需要重新登录。
                {selected.hosts.some((host) => host !== selected.domain) && (
                  <span className="mt-2 block max-h-24 overflow-y-auto text-ink-2 wrap-anywhere select-text">
                    {selected.hosts.filter((host) => host !== selected.domain).join('、')}
                  </span>
                )}
                {selected.openTabs > 0 && (
                  <span className="mt-2 block">
                    仍有 {selected.openTabs} 个标签页打开，可能重新写入数据。
                  </span>
                )}
              </>
            }
            confirmLabel={clear.isPending ? '清除中…' : '清除该站点'}
            destructive
            busy={clear.isPending}
            onConfirm={() => clear.mutate(selected.domain)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
