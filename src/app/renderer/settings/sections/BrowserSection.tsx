import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { errorMessage } from '../../../../core/protocol/contract';
import { searchEngines, type SearchEngine } from '../../../../modules/browser/contract';
import { browserClient, searchEngineQuery } from '../../../../modules/browser/view';
import { SectionHeader, SettingRow, SettingsGroup } from '../../../../modules/settings/view';
import { Button } from '../../../../ui/button';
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
      showToast({ variant: 'success', title: '浏览数据已清除' });
    },
    onError: (cause) =>
      showToast({ variant: 'error', title: '清除失败', description: errorMessage(cause) }),
  });

  return (
    <div className="grid gap-10">
      <SectionHeader title="浏览器" />
      <SettingsGroup>
        <SettingRow
          settingId="browser-search-engine"
          title="搜索引擎"
          description="在地址栏输入关键词时使用。"
        >
          <Select
            disabled={!engine || saveEngine.isPending}
            value={engine ?? ''}
            onValueChange={(next) => saveEngine.mutate(next as SearchEngine)}
          >
            <SelectTrigger aria-label="搜索引擎">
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
          settingId="browser-data"
          title="浏览数据"
          description="清除网页标签的 Cookie、登录状态、网站数据与缓存，不影响校园账号。"
        >
          {confirming ? (
            <div className="flex items-center gap-2">
              <Button
                disabled={clearData.isPending}
                onClick={() => clearData.mutate()}
                size="sm"
                variant="destructive"
              >
                {clearData.isPending ? '清除中…' : '确认清除'}
              </Button>
              <Button
                disabled={clearData.isPending}
                onClick={() => setConfirming(false)}
                size="sm"
                variant="ghost"
              >
                取消
              </Button>
            </div>
          ) : (
            <Button
              disabled={!window.dela}
              onClick={() => setConfirming(true)}
              size="sm"
              variant="secondary"
            >
              <Trash2 />
              清除浏览数据
            </Button>
          )}
        </SettingRow>
      </SettingsGroup>
    </div>
  );
}
