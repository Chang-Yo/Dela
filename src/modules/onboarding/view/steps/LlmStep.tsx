import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleX, Eye, EyeOff, ListPlus, PlugZap } from 'lucide-react';
import { DesktopOnlyNotice } from '../../../../ui/desktop-only-notice';
import { SelectItem } from '../../../../ui/select';
import { StepButton, StepSelect, type StepButtonState } from '../step-controls';
import { StepGuide } from '../step-guide';
import { StepModelImportDialog } from './step-model-import';
import { capModels } from './model-import';
import type { LlmCatalogProvider, LlmVerifyResult } from '../../../../core/protocol/llm';
import { ErrorText } from '../../../../ui/error-text';
import { Spinner } from '../../../../ui/spinner';
import { Button } from '../../../../ui/button';
import { Tooltip } from '../../../../ui/tooltip';
import { Collapsible } from '../../../../ui/collapsible';
import { Input } from '../../../../ui/input';
import { llmClient } from '../../../chat/view';
import { errorMessage } from '../../../../core/protocol/contract';

const CUSTOM = 'custom';

export function LlmStep({ onDone }: { onDone: () => void }) {
  const [vendorChoice, setVendorChoice] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyResult, setVerifyResult] = useState<LlmVerifyResult | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [state, setState] = useState<StepButtonState>('idle');
  const [error, setError] = useState<string | null>(null);

  const catalogQuery = useQuery({
    queryKey: ['llm', 'catalog'],
    queryFn: () => llmClient.catalog(),
    enabled: Boolean(window.dela),
    retry: false,
  });
  const catalog: LlmCatalogProvider[] | null =
    catalogQuery.data ?? (catalogQuery.isError ? [] : null);

  if (!window.dela) {
    return (
      <DesktopOnlyNotice
        description="模型服务的凭据不会暴露给浏览器。"
        title="模型服务仅在 Dela 桌面端可用"
      />
    );
  }

  const vendorId =
    vendorChoice ?? (catalog?.some(({ id }) => id === 'deepseek') ? 'deepseek' : CUSTOM);
  const vendor = catalog?.find(({ id }) => id === vendorId);
  const custom = catalog !== null && !vendor;
  const options = vendor ? vendor.models.map(({ id }) => id) : models;
  const selected = options.includes(model) ? model : (options[0] ?? '');

  const detected = verifyResult?.ok ? (verifyResult.models ?? []) : [];

  const chooseVendor = (id: string) => {
    setVendorChoice(id);
    setName('');
    setModels([]);
    setModel('');
    setVerifyResult(null);
    setImportOpen(false);
    setImportNotice(null);
  };

  /** 内置厂商直接检测所选模型；自定义服务只验证连通性，哪些模型进配置由用户在弹层里勾选。 */
  const verify = async () => {
    if (!window.dela || verifyBusy || (vendor ? !selected : !baseUrl.trim())) return;
    setVerifyBusy(true);
    setVerifyResult(null);
    setImportNotice(null);
    const check = async () => {
      setVerifyResult(
        vendor
          ? await llmClient.verifyModel({
              piProvider: vendor.id,
              apiKey: apiKey || undefined,
              model: selected,
            })
          : await llmClient.verify({ baseUrl: baseUrl.trim(), apiKey: apiKey || undefined }),
      );
    };
    try {
      await check();
    } catch (cause) {
      setVerifyResult({ ok: false, message: errorMessage(cause) });
    }
    setVerifyBusy(false);
  };

  const importModels = (picked: string[]) => {
    const { models: next, notice } = capModels(picked);
    setModels(next);
    setModel(next.includes(selected) ? selected : (next[0] ?? ''));
    setImportNotice(notice);
    setImportOpen(false);
  };

  const save = async () => {
    if (state === 'success') return onDone();
    if (state === 'busy' || !window.dela || !selected) return;
    setState('busy');
    setError(null);
    // 引导里选的模型排到列表首位：还没有会话可以沿用时，新会话取第一个可用提供商的首个模型。
    const provider = vendor
      ? {
          name: vendor.name,
          apiKey: apiKey || undefined,
          models: [selected],
          piProvider: vendor.id,
        }
      : {
          name: name.trim(),
          baseUrl: baseUrl.trim(),
          apiKey: apiKey || undefined,
          models: [selected, ...models.filter((item) => item !== selected)],
          piProvider: null,
        };
    try {
      await llmClient.save(provider);
      setState('success');
    } catch (cause) {
      setError(errorMessage(cause));
      setState('idle');
    }
  };

  return (
    <form
      className="grid gap-7"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <header className="grid gap-2">
        <h2 className="text-2xl font-semibold tracking-tight">配置模型服务</h2>
        <p className="text-sm leading-relaxed text-ink-3">
          选择内置服务商，或自定义 OpenAI 兼容端点，密钥仅保存在本机。
        </p>
      </header>
      <StepGuide
        steps={[
          {
            title: '选择服务商',
            content: (
              <div className="grid">
                <StepSelect
                  disabled={catalog === null}
                  // 目录到达时重挂载：同一实例里值与选项同时出现，表单内的原生 select 会把值清空。
                  key={catalog === null ? 'loading' : 'ready'}
                  label="服务商"
                  onValueChange={chooseVendor}
                  placeholder="正在读取服务商目录…"
                  value={catalog === null ? undefined : vendorId}
                >
                  {catalog?.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={CUSTOM}>自定义（OpenAI 兼容）</SelectItem>
                </StepSelect>
                <Collapsible open={custom}>
                  <div className="grid gap-4 pt-4">
                    <label className="grid gap-2">
                      <span className="text-sm font-medium text-ink-2">名称</span>
                      <Input
                        size="lg"
                        autoComplete="off"
                        onChange={(event) => setName(event.target.value)}
                        placeholder="给这个服务起个名字"
                        required
                        value={name}
                      />
                    </label>
                    <label className="grid gap-2">
                      <span className="text-sm font-medium text-ink-2">API 地址</span>
                      <Input
                        size="lg"
                        autoComplete="off"
                        onChange={(event) => setBaseUrl(event.target.value)}
                        placeholder="https://api.example.com/v1"
                        required
                        value={baseUrl}
                      />
                    </label>
                  </div>
                </Collapsible>
              </div>
            ),
          },
          {
            title: '填写密钥并检测',
            content: (
              <div className="grid gap-2.5">
                <div className="relative">
                  <Input
                    size="lg"
                    aria-label="API Key"
                    autoComplete="off"
                    className="pr-16"
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="sk-…"
                    required
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                  />
                  <div className="absolute inset-y-0 right-0.5 flex items-center gap-1">
                    <Tooltip content="检测连接">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="检测连接"
                        className="hover:text-ink-2 disabled:cursor-not-allowed"
                        disabled={verifyBusy || (vendor ? !selected : !baseUrl.trim())}
                        onClick={() => void verify()}
                      >
                        {verifyBusy ? <Spinner /> : <PlugZap aria-hidden="true" />}
                      </Button>
                    </Tooltip>
                    <Tooltip content={showKey ? '隐藏 API Key' : '显示 API Key'}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                        className="hover:text-ink-2"
                        onClick={() => setShowKey((value) => !value)}
                      >
                        {showKey ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                      </Button>
                    </Tooltip>
                  </div>
                </div>
                {(verifyResult || importNotice) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {verifyResult && (
                      <p
                        className={`flex min-w-0 flex-1 items-start gap-1.5 text-xs leading-5 ${
                          verifyResult.ok ? 'text-success' : 'text-danger'
                        }`}
                        role="status"
                      >
                        {verifyResult.ok ? (
                          <CircleCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <CircleX className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span className="min-w-0 break-words">{verifyResult.message}</span>
                      </p>
                    )}
                    {detected.length > 0 && (
                      <Button onClick={() => setImportOpen(true)} variant="outline">
                        <ListPlus aria-hidden="true" />
                        导入模型（{detected.length}）
                      </Button>
                    )}
                  </div>
                )}
                {importNotice && (
                  <p className="text-xs text-ink-3" role="status">
                    {importNotice}
                  </p>
                )}
              </div>
            ),
          },
          {
            title: '选择模型',
            content: (
              <div className="grid gap-4">
                <StepSelect
                  disabled={options.length === 0}
                  // 空模型列表（自定义未检测）与就绪态间切换时重挂载，避免受控值 undefined 化。
                  key={options.length === 0 ? 'empty' : 'ready'}
                  label="模型"
                  onValueChange={(value) => {
                    setModel(value);
                    if (vendor) setVerifyResult(null);
                  }}
                  placeholder="先检测连接，导入可用模型"
                  value={selected === '' ? undefined : selected}
                >
                  {vendor
                    ? vendor.models.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
                        </SelectItem>
                      ))
                    : models.map((item) => (
                        <SelectItem key={item} value={item}>
                          {item}
                        </SelectItem>
                      ))}
                </StepSelect>
                {custom && models.length === 0 && (
                  <span className="text-xs text-ink-3">
                    自定义服务没有预设模型，检测后从列表导入。
                  </span>
                )}
                {error && <ErrorText size="sm">{error}</ErrorText>}
                <StepButton
                  busyLabel="保存中…"
                  disabled={options.length === 0}
                  idleLabel="保存并继续"
                  state={state}
                  successLabel="已保存，下一步"
                />
              </div>
            ),
          },
        ]}
      />
      <StepModelImportDialog
        onConfirm={importModels}
        onOpenChange={setImportOpen}
        open={importOpen}
        options={detected}
        preselected={models}
      />
    </form>
  );
}
