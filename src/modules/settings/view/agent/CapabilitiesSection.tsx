import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, SlidersHorizontal } from 'lucide-react';
import { SUBAGENT_LIMIT, type AgentCapabilityView } from '../../../../core/protocol/capabilities';
import { Button } from '../../../../ui/button';
import { Tooltip } from '../../../../ui/tooltip';
import { Input } from '../../../../ui/input';
import { Switch } from '../../../../ui/switch';
import { SectionHeader } from '../SectionHeader';
import { SettingsGroup } from '../SettingsGroup';
import { showToast } from '../../../../ui/toast';
import { SearchConfigDialog } from './SearchConfigDialog';
import { DocumentTokenDialog } from './DocumentTokenDialog';
import { ErrorText } from '../../../../ui/error-text';
import { Spinner } from '../../../../ui/spinner';
import { capabilitiesClient, onWebSearchChanged } from '../../../chat/view';
import { errorMessage } from '../../../../core/protocol/contract';

function groupByDomain(capabilities: AgentCapabilityView[]) {
  const groups = new Map<string, { id: string; label: string; items: AgentCapabilityView[] }>();
  for (const capability of capabilities) {
    const group = groups.get(capability.domain);
    if (group) group.items.push(capability);
    else
      groups.set(capability.domain, {
        id: capability.domain,
        label: capability.domainLabel,
        items: [capability],
      });
  }
  return [...groups.values()];
}

function SubagentLimit() {
  const queryClient = useQueryClient();
  const saved = useQuery({
    queryKey: ['capabilities', 'subagentLimit'],
    queryFn: () => capabilitiesClient.subagentLimit(),
  }).data;
  // null 表示没有未保存的编辑，输入框显示已保存值。
  const [edited, setEdited] = useState<string | null>(null);
  if (saved === undefined) return null;
  const draft = edited ?? String(saved);
  const save = async () => {
    const limit = Number(draft);
    if (limit === saved) return;
    try {
      queryClient.setQueryData(
        ['capabilities', 'subagentLimit'],
        await capabilitiesClient.setSubagentLimit(limit),
      );
    } catch {
      showToast({
        variant: 'error',
        title: '保存失败',
        description: `上限须为 ${SUBAGENT_LIMIT.min} 到 ${SUBAGENT_LIMIT.max} 的整数`,
      });
    }
    setEdited(null);
  };
  return (
    <div
      className="flex items-center justify-between gap-4 border-b py-3 last:border-0"
      data-setting-id="capability-subagent-limit"
    >
      <div className="grid min-w-0 gap-0.5">
        <span className="truncate text-sm font-medium">同时运行上限</span>
        <span className="line-clamp-2 text-xs leading-relaxed text-ink-3">
          全应用同时运行的子 Agent 数，超出时派发失败，不排队
        </span>
      </div>
      <Input
        aria-label="子 Agent 同时运行上限"
        className="w-16 shrink-0"
        max={SUBAGENT_LIMIT.max}
        min={SUBAGENT_LIMIT.min}
        step="1"
        type="number"
        value={draft}
        onBlur={() => void save()}
        onChange={(event) => setEdited(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </div>
  );
}

export function CapabilitiesSection() {
  const queryClient = useQueryClient();
  // 未读到清单（data 为 undefined）时不渲染开关，避免闪烁出错误的“全开”状态。
  const list = useQuery({
    queryKey: ['capabilities', 'builtin'],
    queryFn: () => capabilitiesClient.listBuiltinCapabilities(),
    enabled: Boolean(window.dela),
  });
  const capabilities = list.data;
  const [busy, setBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [documentOpen, setDocumentOpen] = useState(false);
  const hasDocumentToken = useQuery({
    queryKey: ['capabilities', 'documentToken'],
    queryFn: () => capabilitiesClient.hasDocumentToken(),
    enabled: Boolean(window.dela),
  }).data;

  useEffect(
    () =>
      onWebSearchChanged(
        () => void queryClient.invalidateQueries({ queryKey: ['capabilities', 'builtin'] }),
      ),
    [queryClient],
  );

  const run = async (operation: () => Promise<AgentCapabilityView[]>) => {
    if (!window.dela || busy) return;
    setBusy(true);
    try {
      queryClient.setQueryData(['capabilities', 'builtin'], await operation());
    } catch (cause) {
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };

  return (
    <div className="grid gap-10" data-setting-id="capabilities">
      <SectionHeader title="内置能力" />
      {!window.dela ? (
        <p className="text-sm text-ink-3">内置能力配置仅在桌面端可用。</p>
      ) : (
        <>
          {capabilities === undefined && !list.error ? (
            <SettingsGroup>
              <p className="flex items-center gap-2 py-3.5 text-xs text-ink-3" role="status">
                <Spinner />
                正在读取能力清单…
              </p>
            </SettingsGroup>
          ) : null}
          {capabilities && (
            <div className="grid gap-10">
              {groupByDomain(capabilities).map((group) => {
                const toggleable = group.items.filter((item) => !item.lockedReason);
                const enabledCount = toggleable.filter((item) => item.enabled).length;
                const allEnabled = enabledCount === toggleable.length && toggleable.length > 0;
                // 常驻原因整组只说明一次；锁定行不再渲染假开关。
                const lockedReason = group.items.find((item) => item.lockedReason)?.lockedReason;
                return (
                  <SettingsGroup
                    action={
                      <div className="flex items-center gap-1">
                        {group.id === 'web' && (
                          <Tooltip content="配置搜索服务">
                            <Button
                              aria-label="配置搜索服务"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setSearchOpen(true)}
                            >
                              <SlidersHorizontal className="size-4" strokeWidth={1.8} />
                            </Button>
                          </Tooltip>
                        )}
                        {group.id === 'document' && (
                          <Tooltip content="配置 MinerU Token">
                            <Button
                              aria-label="配置 MinerU Token"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setDocumentOpen(true)}
                            >
                              <SlidersHorizontal className="size-4" strokeWidth={1.8} />
                            </Button>
                          </Tooltip>
                        )}
                        {toggleable.length > 1 && (
                          <Switch
                            checked={allEnabled}
                            disabled={busy}
                            indeterminate={!allEnabled && enabledCount > 0}
                            aria-label={`${group.label}：${allEnabled ? '全部关闭' : '全部开启'}`}
                            onCheckedChange={(next) =>
                              void run(() =>
                                capabilitiesClient.setBuiltinDomain({
                                  domain: group.id,
                                  enabled: next,
                                }),
                              )
                            }
                          />
                        )}
                      </div>
                    }
                    description={
                      lockedReason ? (
                        <span className="flex items-center gap-1.5">
                          <Lock aria-hidden="true" className="size-3 shrink-0" />
                          常驻能力 · {lockedReason}
                        </span>
                      ) : undefined
                    }
                    key={group.id}
                    settingId={`capabilities-${group.id}`}
                    title={group.label}
                  >
                    {group.items.map((capability) => (
                      <div
                        className="flex items-start justify-between gap-4 border-b py-3 last:border-0"
                        data-setting-id={`capability-${capability.name}`}
                        key={capability.name}
                      >
                        <div className="grid min-w-0 gap-0.5">
                          <div className="flex min-w-0 items-baseline gap-2">
                            <span className="truncate text-sm font-medium">{capability.label}</span>
                            <span className="truncate font-mono text-xs text-ink-3">
                              {capability.name}
                            </span>
                          </div>
                          <span className="line-clamp-2 text-xs leading-relaxed text-ink-3">
                            {capability.description}
                          </span>
                        </div>
                        {capability.lockedReason ? (
                          <span className="flex shrink-0 items-center gap-1 rounded-full bg-fill px-2 py-1 text-xs text-ink-3">
                            <Lock aria-hidden="true" className="size-3" />
                            常驻
                          </span>
                        ) : (
                          <Switch
                            checked={capability.enabled}
                            disabled={busy}
                            aria-label={capability.label}
                            onCheckedChange={(next) =>
                              // 没有 Token 时开启读取文档没有意义，直接引导去配置。
                              next && capability.name === 'read_document' && !hasDocumentToken
                                ? setDocumentOpen(true)
                                : void run(() =>
                                    capabilitiesClient.setBuiltinCapability({
                                      name: capability.name,
                                      enabled: next,
                                    }),
                                  )
                            }
                          />
                        )}
                      </div>
                    ))}
                    {group.id === 'subagent' &&
                      group.items.some((item) => item.name === 'task' && item.enabled) && (
                        <SubagentLimit />
                      )}
                  </SettingsGroup>
                );
              })}
            </div>
          )}
          {list.error && <ErrorText>{errorMessage(list.error)}</ErrorText>}
          {searchOpen && <SearchConfigDialog onClose={() => setSearchOpen(false)} />}
          {documentOpen && (
            <DocumentTokenDialog
              onClose={() => setDocumentOpen(false)}
              onSaved={(next) => queryClient.setQueryData(['capabilities', 'builtin'], next)}
            />
          )}
        </>
      )}
    </div>
  );
}
