import {
  CircleCheck,
  Cloud,
  CloudDownload,
  CloudUpload,
  Folder,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { defineView } from '../../../app/module';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { useWorkspaceStore } from '../../../modules/workspace/view';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { Card } from '../../../ui/card';
import {
  Dialog,
  DialogContent,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { DropdownMenuItem } from '../../../ui/dropdown-menu';
import { InfoTip } from '../../../ui/info-tip';
import { SettingRow } from '../../../modules/settings/view';
import { Switch } from '../../../ui/switch';
import { Tooltip } from '../../../ui/tooltip';
import { Spinner } from '../../../ui/spinner';
import { showToast } from '../../../ui/toast';
import {
  panContract,
  panExclusions,
  panSecretWarning,
  type PanResult,
  type PanUploadConfirmation,
} from '../contract';

const client = createClient(
  panContract,
  typeof window === 'undefined' ? undefined : window.dela?.bridge,
);

function usePanState() {
  return useQuery({
    queryKey: ['pan', 'state'],
    queryFn: () => client.state(),
    enabled: Boolean(window.dela),
  }).data;
}

async function operate(action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    showToast({ title: '云盘操作失败', description: errorMessage(error), variant: 'error' });
  } finally {
    await useWorkspaceStore.getState().refresh();
  }
}

function ProjectMenu({ projectId }: { projectId: string }) {
  const state = usePanState();
  return (
    <>
      <DropdownMenuItem
        disabled={!state || state.busy}
        onSelect={() => void operate(() => client.upload(projectId))}
      >
        <CloudUpload />
        上传到云盘
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!state || state.busy}
        onSelect={() => void operate(() => client.pull(projectId))}
      >
        <CloudDownload />
        拉取到本地
      </DropdownMenuItem>
    </>
  );
}

/** 云盘任务进行中换成转圈，让入口自己提示此刻正在上传或同步。 */
function ProjectMenuIcon() {
  const state = usePanState();
  // 入口是 icon-xs 的图标按钮，图标槽是 size-3.5，转圈得跟云朵一样大。
  return state?.busy ? <Spinner size="sm" /> : <Cloud strokeWidth={1.8} />;
}

function UploadDialog({ confirmation }: { confirmation: PanUploadConfirmation }) {
  const [submitting, setSubmitting] = useState(false);
  const submit = async (accept: boolean) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await client.confirmUpload({ confirmationId: confirmation.id, accept });
    } catch (error) {
      showToast({ title: '上传确认失败', description: errorMessage(error), variant: 'error' });
      setSubmitting(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void submit(false);
      }}
    >
      <DialogContent size="lg" scroll>
        <DialogHeader>
          <div className="flex items-center gap-2">
            <CloudUpload className="size-5 text-accent-ink" />
            <div className="flex items-center gap-1">
              <DialogTitle>上传到交大云盘</DialogTitle>
              <InfoTip label="上传范围">{panExclusions}</InfoTip>
            </div>
          </div>
          <DialogClose disabled={submitting} />
        </DialogHeader>
        <Card variant="inset" className="mt-4 flex items-start gap-3">
          <Folder className="mt-0.5 size-4 shrink-0 text-ink-3" />
          <div className="grid min-w-0 gap-0.5">
            <p className="wrap-anywhere text-sm font-medium">{confirmation.name}</p>
            <p className="wrap-anywhere text-xs text-ink-3">{confirmation.path}</p>
          </div>
        </Card>
        <DialogDescription className="mt-3">
          按文件修改时间上传较新的版本；云端项目有后续上传时，须先拉取。不自动删除文件。
          {panSecretWarning}
        </DialogDescription>
        <DialogFooter>
          <Button
            size="sm"
            variant="ghost"
            disabled={submitting}
            onClick={() => void submit(false)}
          >
            取消
          </Button>
          <Button size="sm" disabled={submitting} onClick={() => void submit(true)}>
            <CloudUpload />
            上传项目
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResultDialog({ result }: { result: PanResult }) {
  const dismiss = () =>
    void client.dismissResult().catch((error) => {
      showToast({ title: '关闭提示失败', description: errorMessage(error), variant: 'error' });
    });
  const counts = [
    { label: '上传文件', count: result.uploaded },
    { label: '下载文件', count: result.downloaded },
    { label: '导入项目', count: result.imported },
    { label: '跳过项', count: result.skipped },
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent size="lg" scroll>
        <DialogHeader>
          <div className="flex min-w-0 items-center gap-2">
            {result.cancelled ? (
              <X className="size-5 shrink-0 text-ink-3" />
            ) : result.issues.length ? (
              <TriangleAlert className="size-5 shrink-0 text-warning" />
            ) : (
              <CircleCheck className="size-5 shrink-0 text-success" />
            )}
            <DialogTitle>{result.cancelled ? '云盘任务已取消' : '云盘操作结果'}</DialogTitle>
          </div>
          <DialogClose />
        </DialogHeader>
        {result.cancelled && <DialogDescription>已完成的文件操作已保留。</DialogDescription>}
        <Card asChild variant="inset" className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <dl>
            {counts.map((item) => (
              <div key={item.label} className="grid gap-0.5">
                <dt className="text-xs text-ink-3">{item.label}</dt>
                <dd className="text-lg font-semibold tabular-nums">{item.count}</dd>
              </div>
            ))}
          </dl>
        </Card>
        {result.issues.length > 0 && (
          <section className="mt-4 grid gap-2">
            <h3 className="flex items-center gap-2 text-xs font-medium text-ink-2">
              处理记录
              <Badge tone="warning" size="2xs">
                {result.issues.length} 项待查看
              </Badge>
            </h3>
            <Card asChild className="max-h-64 divide-y divide-line overflow-y-auto">
              <ul>
                {result.issues.slice(0, 80).map((issue, index) => (
                  <li
                    key={index}
                    className="wrap-anywhere px-3 py-2 text-xs leading-relaxed text-ink-2"
                  >
                    {issue}
                  </li>
                ))}
              </ul>
            </Card>
            {result.issues.length > 80 && (
              <p className="text-xs text-ink-3">另有 {result.issues.length - 80} 项未显示。</p>
            )}
          </section>
        )}
        <DialogFooter>
          <Button size="sm" onClick={dismiss}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PanStorage() {
  const queryClient = useQueryClient();
  const enabled = useQuery({
    queryKey: ['pan', 'autoPull'],
    queryFn: () => client.autoPull(),
    enabled: Boolean(window.dela),
  }).data;
  const save = useMutation({
    mutationFn: client.setAutoPull,
    onSuccess: (next) => queryClient.setQueryData(['pan', 'autoPull'], next),
    onError: (error) =>
      showToast({ title: '保存失败', description: errorMessage(error), variant: 'error' }),
  });
  return (
    <SettingRow
      settingId="pan-auto-pull"
      title="启动时自动拉取云盘项目"
      description="默认开启。拉取云盘已登记项目，并导入本机缺少的项目。按文件修改时间同步，保留本地较新的文件，不自动删除。"
    >
      <Switch
        checked={enabled ?? true}
        disabled={enabled === undefined || save.isPending}
        aria-label="启动时自动拉取云盘项目"
        onCheckedChange={(next) => save.mutate(next)}
      />
    </SettingRow>
  );
}

function ProjectHeader() {
  const state = usePanState();
  const label = state?.busy ? `取消云盘任务：${state.message}` : '从云盘拉取全部项目';
  return (
    <>
      <Tooltip content={label}>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          onClick={() => void operate(() => (state?.busy ? client.cancel() : client.fetch()))}
        >
          {state?.busy ? <X strokeWidth={1.8} /> : <CloudDownload strokeWidth={1.8} />}
        </Button>
      </Tooltip>
      {state?.confirmation && (
        <UploadDialog key={state.confirmation.id} confirmation={state.confirmation} />
      )}
      {state?.result && <ResultDialog result={state.result} />}
    </>
  );
}

export const panView = defineView({
  pages: {},
  settings: { storage: PanStorage },
  start() {
    if (!window.dela) return;
    window.setTimeout(() => {
      void operate(async () => {
        const result = await client.autoFetch();
        if (result?.issues.length)
          showToast({
            title: '启动云盘拉取未完成',
            description: result.issues[0],
            variant: 'error',
          });
        else if (result && (result.downloaded || result.imported))
          showToast({
            title: '已拉取云盘项目',
            variant: 'success',
            description: `下载 ${result.downloaded} 个文件，导入 ${result.imported} 个项目`,
          });
      });
    }, 10_000);
  },
  projectMenu: ProjectMenu,
  projectMenuIcon: ProjectMenuIcon,
  projectHeader: ProjectHeader,
});
