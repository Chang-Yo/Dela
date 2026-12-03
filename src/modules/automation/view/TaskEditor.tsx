import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { NoticeKind } from '../../../app/module';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { llmModelSettings } from '../../../core/protocol/llm-models';
import { ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { ModelOptions, llmClient } from '../../chat/view';
import { SettingRow } from '../../settings/view';
import { useNotificationState } from '../../notifications/view';
import { useWorkspaceStore } from '../../workspace/view';
import { Button } from '../../../ui/button';
import { Card } from '../../../ui/card';
import { ErrorText } from '../../../ui/error-text';
import { Input } from '../../../ui/input';
import { TimePicker } from '../../../ui/time-picker';
import { Switch } from '../../../ui/switch';
import { Checkbox } from '../../../ui/checkbox';
import { Textarea } from '../../../ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogClose,
  DialogFooter,
} from '../../../ui/dialog';
import { automationContract, type AutomationTask, type Trigger } from '../contract';

export const automationClient = createClient(
  automationContract,
  typeof window === 'undefined' ? undefined : window.dela?.bridge,
);
export const repeatLabels = {
  interval: '间隔',
  daily: '每日',
  weekdays: '工作日',
  weekly: '每周',
  notification: '新通知',
} as const;
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
function Choice({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: [string, string][];
  change: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder="选择">{options.find(([id]) => id === value)?.[1]}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {options.map(([id, text]) => (
          <SelectItem key={id} value={id}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function toggle<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}
export function TaskEditor({
  task,
  kinds,
  close,
  saved,
}: {
  task?: AutomationTask;
  kinds: Record<string, NoticeKind>;
  close: () => void;
  saved: (id: string) => void;
}) {
  const noticeState = useNotificationState();
  const [name, setName] = useState(task?.name ?? '');
  const [prompt, setPrompt] = useState(task?.prompt ?? '');
  const [trigger, setTrigger] = useState<Trigger>(
    task?.trigger ?? { kind: 'daily', minuteOfDay: 540 },
  );
  const [unit, setUnit] = useState(
    task?.trigger.kind === 'interval' && task.trigger.minutes % 60 === 0 ? 'hours' : 'minutes',
  );
  const providers =
    useQuery({ queryKey: ['llm', 'list'], queryFn: () => llmClient.list() }).data?.filter(
      (item) => item.enabled,
    ) ?? [];
  const [modelOpen, setModelOpen] = useState(false);
  const [selection, setSelection] = useState(
    task ? { providerId: task.providerId, model: task.model } : null,
  );
  const provider = selection
    ? providers.find((item) => item.id === selection.providerId)
    : providers.find((item) => item.models.length);
  const model = selection?.model ?? provider?.models[0];
  const selected =
    provider && model && provider.models.includes(model) ? { provider, model } : null;
  const settings = selected ? llmModelSettings(selected.provider, selected.model) : null;
  const [effort, setEffort] = useState<string | null>(task?.effort ?? null);
  const [notify, setNotify] = useState(task?.notify ?? false);
  const [push, setPush] = useState(task?.push ?? false);
  const [isolated, setIsolated] = useState(task?.isolated ?? true);
  const [projectId, setProjectId] = useState(task?.projectId ?? null);
  const entries = useWorkspaceStore((state) => state.workspace.entries);
  const projects = entries.filter((entry) => entry.kind === 'project');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (!selected) return;
    setBusy(true);
    try {
      const state = await automationClient.save({
        id: task?.id,
        settings: {
          name,
          prompt,
          trigger,
          providerId: selected.provider.id,
          model: selected.model,
          effort: effort ?? settings?.effort ?? null,
          notify,
          push,
          isolated,
          projectId,
        },
      });
      saved(task?.id ?? state.tasks[0]!.id);
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent size="lg" scroll aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{task ? '编辑任务' : '新建任务'}</DialogTitle>
          <DialogClose />
        </DialogHeader>
        <form
          className="mt-4 grid gap-4 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Input
            required
            placeholder="任务名称"
            aria-label="任务名称"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Textarea
            required
            placeholder="任务指令"
            aria-label="任务指令"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <Card className="overflow-hidden py-0" variant="inset">
            <SettingRow settingId="automation-trigger" title="触发方式">
              <Choice
                label="触发方式"
                value={trigger.kind}
                options={Object.entries(repeatLabels)}
                change={(kind) => {
                  if (kind === 'interval') setTrigger({ kind, minutes: unit === 'hours' ? 60 : 2 });
                  if (kind === 'notification') setTrigger({ kind, sources: [] });
                  if (kind === 'weekly') setTrigger({ kind, days: [1], minuteOfDay: 540 });
                  if (kind === 'daily' || kind === 'weekdays')
                    setTrigger({ kind, minuteOfDay: 540 });
                }}
              />
            </SettingRow>
            {trigger.kind === 'interval' && (
              <SettingRow settingId="automation-interval" title="间隔">
                <div className="flex items-center gap-1">
                  <Input
                    className="w-16 text-right"
                    type="number"
                    required
                    min={1}
                    aria-label="间隔"
                    value={trigger.minutes / (unit === 'hours' ? 60 : 1) || ''}
                    onChange={(e) =>
                      setTrigger({
                        ...trigger,
                        minutes: Number(e.target.value) * (unit === 'hours' ? 60 : 1),
                      })
                    }
                  />
                  <Choice
                    label="单位"
                    value={unit}
                    options={[
                      ['minutes', '分钟'],
                      ['hours', '小时'],
                    ]}
                    change={(value) => {
                      setTrigger({
                        ...trigger,
                        minutes:
                          Math.max(1, Math.round(trigger.minutes / (unit === 'hours' ? 60 : 1))) *
                          (value === 'hours' ? 60 : 1),
                      });
                      setUnit(value);
                    }}
                  />
                </div>
              </SettingRow>
            )}
            {trigger.kind === 'weekly' && (
              <div className="flex flex-wrap gap-x-3 gap-y-2 border-b border-line py-3 last:border-0">
                {weekdays.map((day, i) => (
                  <label key={day} className="flex items-center gap-1">
                    <Checkbox
                      checked={trigger.days.includes(i + 1)}
                      onCheckedChange={() =>
                        setTrigger({ ...trigger, days: toggle(trigger.days, i + 1) })
                      }
                    />
                    {day}
                  </label>
                ))}
              </div>
            )}
            {'minuteOfDay' in trigger && (
              <SettingRow settingId="automation-time" title="时间">
                <TimePicker
                  aria-label="时间"
                  value={new Date(2000, 0, 1, 0, trigger.minuteOfDay)}
                  onValueChange={(date) =>
                    setTrigger({
                      ...trigger,
                      minuteOfDay: date.getHours() * 60 + date.getMinutes(),
                    })
                  }
                />
              </SettingRow>
            )}
            {trigger.kind === 'notification' && (
              <div className="flex flex-wrap gap-x-3 gap-y-2 border-b border-line py-3 last:border-0">
                {noticeState.data &&
                  !Object.keys(kinds).some((id) => noticeState.data?.sourceEnabled[id]) && (
                    <p className="text-xs leading-relaxed text-ink-3">
                      请先在「设置 › 通知」开启消息来源。
                    </p>
                  )}
                {Object.entries(kinds)
                  .filter(
                    ([id]) => noticeState.data?.sourceEnabled[id] || trigger.sources.includes(id),
                  )
                  .map(([id, kind]) => (
                    <label key={id} className="flex items-center gap-2">
                      <Checkbox
                        checked={trigger.sources.includes(id)}
                        onCheckedChange={() =>
                          setTrigger({ ...trigger, sources: toggle(trigger.sources, id) })
                        }
                      />
                      {kind.label}
                      {noticeState.data?.sourceEnabled[id] === false && (
                        <span className="text-xs text-ink-3">来源已关闭</span>
                      )}
                    </label>
                  ))}
              </div>
            )}
          </Card>
          <Card className="overflow-hidden py-0" variant="inset">
            <SettingRow settingId="automation-model" title="模型">
              <Popover open={modelOpen} onOpenChange={setModelOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label="模型"
                    className="min-w-0 max-w-full"
                  >
                    <span className="truncate">{selected?.model ?? '选择模型'}</span>
                    <ChevronDown className="size-3" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80">
                  {providers.length ? (
                    <ModelOptions
                      providers={providers}
                      providerId={selected?.provider.id ?? null}
                      model={selected?.model ?? ''}
                      onModelSelect={(nextProvider, nextModel) => {
                        setSelection({ providerId: nextProvider.id, model: nextModel });
                        setEffort(null);
                        setModelOpen(false);
                      }}
                    />
                  ) : (
                    <p className="px-2 py-3 text-xs text-ink-3">暂无可用模型</p>
                  )}
                </PopoverContent>
              </Popover>
            </SettingRow>
            <SettingRow settingId="automation-effort" title="思考强度">
              <Choice
                label="思考强度"
                value={effort ?? settings?.effort ?? 'default'}
                options={
                  settings?.effortLevels.length
                    ? settings.effortLevels.map((level) => [level, level])
                    : [['default', '默认强度']]
                }
                change={(value) => setEffort(value === 'default' ? null : value)}
              />
            </SettingRow>
          </Card>
          <Card className="overflow-hidden py-0" variant="inset">
            <SettingRow settingId="automation-project" title="工作目录">
              <Select
                value={projectId ?? 'none'}
                onValueChange={(id) => setProjectId(id === 'none' ? null : id)}
              >
                <SelectTrigger aria-label="工作目录">
                  <SelectValue>
                    {projectId === null
                      ? '无'
                      : (projects.find((item) => item.id === projectId)?.name ?? '项目不可用')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectItem value="none">无</SelectItem>
                  {projects.map((item) => (
                    <SelectItem key={item.id} value={item.id} title={item.path ?? item.name}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
            <SettingRow settingId="automation-isolated" title="每次运行都创建新会话">
              <Switch
                aria-label="每次运行都创建新会话"
                checked={isolated}
                onCheckedChange={setIsolated}
              />
            </SettingRow>
            <SettingRow settingId="automation-notify" title="发送到消息中心">
              <Switch aria-label="发送到消息中心" checked={notify} onCheckedChange={setNotify} />
            </SettingRow>
            <SettingRow settingId="automation-push" title="桌面推送">
              <Switch aria-label="桌面推送" checked={push} onCheckedChange={setPush} />
            </SettingRow>
          </Card>
          {error && <ErrorText size="sm">{error}</ErrorText>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={close}>
              取消
            </Button>
            <Button
              disabled={
                busy ||
                !selected ||
                !prompt.trim() ||
                !name.trim() ||
                (trigger.kind === 'notification' && !trigger.sources.length) ||
                (trigger.kind === 'weekly' && !trigger.days.length)
              }
              type="submit"
            >
              {task ? '保存' : '创建'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
