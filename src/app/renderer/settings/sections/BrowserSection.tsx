import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderOpen, Trash2 } from 'lucide-react';
import { errorMessage } from '../../../../core/protocol/contract';
import {
  browserLanguages,
  type BrowserLanguage,
  searchEngines,
  type SearchEngine,
} from '../../../../modules/browser/contract';
import { browserClient, searchEngineQuery, SiteDataDialog } from '../../../../modules/browser/view';
import {
  ProxySetting,
  SectionHeader,
  SettingRow,
  SettingsGroup,
} from '../../../../modules/settings/view';
import { formatBytes } from '../../../../ui/lib/format-bytes';
import { InfoTip } from '../../../../ui/info-tip';
import { Switch } from '../../../../ui/switch';
import { ErrorText } from '../../../../ui/error-text';
import { Button } from '../../../../ui/button';
import { ConfirmDialog } from '../../../../ui/dialog';
import { InlineConfirm } from '../../../../ui/inline-confirm';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../../ui/select';
import { showToast } from '../../../../ui/toast';

export function BrowserSection() {
  const queryClient = useQueryClient();
  const engine = useQuery(searchEngineQuery).data;
  const [confirming, setConfirming] = useState(false);
  const [managingSites, setManagingSites] = useState(false);
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const {
    data: prefs,
    error,
    refetch,
  } = useQuery({
    queryKey: ['browser', 'preferences'],
    queryFn: () => browserClient.preferences(),
    enabled: Boolean(window.dela),
  });
  const cache = useQuery({
    queryKey: ['browser', 'cacheSize'],
    queryFn: () => browserClient.cacheSize(),
    enabled: Boolean(window.dela),
  });
  const update = useMutation({
    mutationFn: (save: () => Promise<void>) => save(),
    onSuccess: async () => {
      await refetch();
    },
    onError: (cause) =>
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) }),
  });
  const clearCache = useMutation({
    mutationFn: () => browserClient.clearCache(),
    onSuccess: () => {
      void cache.refetch();
      showToast({ variant: 'success', title: '网页缓存已清除，登录状态已保留' });
    },
    onError: (cause) =>
      showToast({ variant: 'error', title: '清除失败', description: errorMessage(cause) }),
  });
  const saveEngine = useMutation({
    mutationFn: (next: SearchEngine) => browserClient.setSearchEngine(next),
    onSuccess: (saved) => queryClient.setQueryData(searchEngineQuery.queryKey, saved),
    onError: (cause) =>
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) }),
  });
  const clearData = useMutation({
    mutationFn: () => browserClient.clearData(),
    onSuccess: () => {
      setConfirming(false);
      void cache.refetch();
      showToast({ variant: 'success', title: '浏览数据已清除' });
    },
    onError: (cause) =>
      showToast({ variant: 'error', title: '清除失败', description: errorMessage(cause) }),
  });

  const disabled = !prefs || update.isPending;
  const clearing = clearData.isPending || clearCache.isPending;
  return (
    <div className="grid gap-10">
      <SectionHeader title="浏览器" />
      {error && <ErrorText>{errorMessage(error)}</ErrorText>}
      <SettingsGroup>
        <SettingRow
          settingId="browser-open-links"
          title="默认在内置浏览器打开链接"
          description="关闭后，网页链接会在系统浏览器中打开。"
        >
          <Switch
            disabled={disabled}
            checked={prefs?.openLinksInBrowser ?? true}
            aria-label="默认在内置浏览器打开链接"
            onCheckedChange={(enabled) =>
              update.mutate(() => browserClient.setOpenLinksInBrowser(enabled))
            }
          />
        </SettingRow>
        <SettingRow settingId="browser-search-engine" title="搜索引擎">
          <Select
            disabled={!engine || saveEngine.isPending}
            value={engine ?? ''}
            onValueChange={(next) => saveEngine.mutate(next as SearchEngine)}
          >
            <SelectTrigger className="w-32" aria-label="搜索引擎">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(searchEngines).map(([id, { label }]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          settingId="browser-language"
          title={
            <span className="inline-flex items-center gap-1">
              网页首选语言
              <InfoTip label="网页首选语言说明" align="start">
                新标签页会向网站请求使用此语言，实际显示由网站决定。
              </InfoTip>
            </span>
          }
        >
          <Select
            disabled={disabled}
            value={prefs?.language ?? ''}
            onValueChange={(next) =>
              update.mutate(() => browserClient.setLanguage(next as BrowserLanguage))
            }
          >
            <SelectTrigger className="w-32" aria-label="网页首选语言">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(browserLanguages).map(([id, label]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          settingId="browser-downloads"
          title="下载文件夹"
          description={
            prefs?.downloadFolder && (
              <span className="break-all select-text">{prefs.downloadFolder}</span>
            )
          }
        >
          <div className="flex items-center gap-1">
            {prefs && !prefs.defaultFolder && (
              <Button
                disabled={disabled}
                size="sm"
                variant="ghost"
                onClick={() => update.mutate(() => browserClient.changeDownloadFolder('reset'))}
              >
                恢复默认
              </Button>
            )}
            <Button
              disabled={disabled}
              size="sm"
              variant="secondary"
              onClick={() => update.mutate(() => browserClient.changeDownloadFolder('choose'))}
            >
              <FolderOpen /> 更改
            </Button>
          </div>
        </SettingRow>
        <SettingRow
          settingId="browser-acceleration"
          title={
            <span className="inline-flex items-center gap-1">
              图形硬件加速
              <InfoTip label="图形硬件加速说明" align="start">
                此设置影响整个 Dela，重启后生效。画面异常时可尝试关闭。
              </InfoTip>
            </span>
          }
          description={
            prefs && prefs.activeAcceleration !== prefs.acceleration && '重启 Dela 后生效'
          }
        >
          <Switch
            disabled={disabled}
            checked={prefs?.acceleration ?? false}
            aria-label="图形硬件加速"
            onCheckedChange={(enabled) =>
              update.mutate(() => browserClient.setAcceleration(enabled))
            }
          />
        </SettingRow>
      </SettingsGroup>
      {window.dela && (
        <ProxySetting
          title="浏览器代理"
          settingId="browser-proxy"
          read={() => browserClient.proxy()}
          write={(next) => browserClient.setProxy(next)}
          notice="保存后网页将重新连接，下载可能中断。"
          help={() => (
            <p>
              仅用于内置浏览器。跟随系统时，未设置代理则直连。代理可看到访问的域名，请选择可信的服务。
            </p>
          )}
        />
      )}
      <SettingsGroup title="隐私与数据">
        <SettingRow settingId="browser-sites" title="网站数据">
          <Button
            size="sm"
            variant="secondary"
            disabled={!window.dela || clearing}
            aria-label="管理网站数据"
            onClick={() => setManagingSites(true)}
          >
            管理
          </Button>
        </SettingRow>
        <SettingRow
          settingId="browser-cache"
          title={
            <span className="inline-flex items-center gap-1">
              网页缓存
              <InfoTip label="网页缓存说明" align="start">
                清除缓存会保留 Cookie 和登录状态。
              </InfoTip>
            </span>
          }
        >
          <div className="flex items-center gap-2">
            {cache.data !== undefined && (
              <span className="text-xs text-ink-3 tabular-nums">
                {formatBytes(cache.data) ?? '0 B'}
              </span>
            )}
            {confirmClearCache ? (
              <InlineConfirm
                busy={clearCache.isPending}
                confirmLabel={clearCache.isPending ? '清除中…' : '确认清除'}
                onCancel={() => setConfirmClearCache(false)}
                onConfirm={() =>
                  clearCache.mutate(undefined, { onSettled: () => setConfirmClearCache(false) })
                }
              />
            ) : (
              <Button
                variant="secondary"
                size="sm"
                disabled={!window.dela || clearing}
                onClick={() => setConfirmClearCache(true)}
              >
                清除缓存
              </Button>
            )}
          </div>
        </SettingRow>
        <SettingRow settingId="browser-data" title="全部浏览数据">
          <Button
            disabled={!window.dela || clearing}
            aria-label="清除全部浏览数据"
            onClick={() => setConfirming(true)}
            size="sm"
            variant="secondary"
          >
            <Trash2 />
            清除全部
          </Button>
        </SettingRow>
      </SettingsGroup>
      {managingSites && (
        <SiteDataDialog
          onClose={() => setManagingSites(false)}
          onCleared={() => void cache.refetch()}
        />
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!clearing) setConfirming(open);
        }}
        title="清除全部浏览数据？"
        description="清除内置浏览器所有网站的 Cookie、本地数据和缓存。未同步的内容会丢失，可能需要重新登录。校园服务和已下载的文件不受影响。"
        confirmLabel={clearData.isPending ? '清除中…' : '清除全部'}
        onConfirm={() => clearData.mutate()}
        destructive
        busy={clearing}
      />
    </div>
  );
}
