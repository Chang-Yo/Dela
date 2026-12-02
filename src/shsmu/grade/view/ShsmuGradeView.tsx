import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { GraduationCap, LogIn, RefreshCw } from 'lucide-react';
import type { Navigate } from '../../../app/module';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { Alert } from '../../../ui/alert';
import { Button } from '../../../ui/button';
import { ConnectCard } from '../../../ui/connect-card';
import { DesktopOnlyNotice } from '../../../ui/desktop-only-notice';
import { EmptyState } from '../../../ui/empty-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import { showToast } from '../../../ui/toast';
import { shsmuGradeContract } from '../contract';

const client = createClient(shsmuGradeContract, window.dela?.bridge);

function formatSyncTime(value: string | null) {
  if (!value) return '尚未同步';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '尚未同步';
  return `更新于 ${date.toLocaleString('zh-CN', { hour12: false })}`;
}

export function ShsmuGradeView(_props: { navigate: Navigate }) {
  if (!window.dela) {
    return (
      <DesktopOnlyNotice
        description="成绩只在桌面端的独立登录会话里读取，浏览器不会拿到交医登录态。"
        title="交医成绩仅在 Dela 桌面端可用"
      />
    );
  }
  return <DesktopShsmuGradeView />;
}

function semesterLabel(semester: string) {
  return semester === '1' ? '秋季学期' : '春季学期';
}

function DesktopShsmuGradeView() {
  const queryClient = useQueryClient();
  const [requested, setRequested] = useState<{ schoolYear: string; semester: '1' | '2' }>();
  const [busy, setBusy] = useState(false);

  const reportQuery = useQuery({
    queryKey: ['shsmu-grade', requested?.schoolYear, requested?.semester],
    queryFn: () => client.report(requested),
    placeholderData: keepPreviousData,
  });
  const report = reportQuery.data;

  const reload = () => queryClient.invalidateQueries({ queryKey: ['shsmu-grade'] });

  const connectAndSync = async () => {
    setBusy(true);
    try {
      const connected = await client.connect();
      if (!connected.ok) {
        showToast({
          variant: 'error',
          title: '登录失败',
          description: connected.error ?? '未完成登录',
        });
        return;
      }
      await reload();
    } catch (error) {
      showToast({ variant: 'error', title: '登录失败', description: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const sync = async () => {
    setBusy(true);
    try {
      const result = await client.sync(requested);
      if (!result.ok) {
        if (result.reason === 'auth') {
          await connectAndSync();
          return;
        }
        showToast({
          variant: 'error',
          title: '同步成绩失败',
          description: result.error ?? '同步失败',
        });
        return;
      }
      await reload();
    } catch (error) {
      showToast({ variant: 'error', title: '同步成绩失败', description: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  if (!report) {
    return (
      <div className="grid h-full place-items-center text-sm text-ink-3">
        {reportQuery.error ? errorMessage(reportQuery.error) : '正在读取交医成绩…'}
      </div>
    );
  }

  const years = report.years.length > 0 ? report.years : [report.schoolYear];
  const synced = Boolean(report.syncedAt);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <header className="border-b border-line bg-surface/95 px-4 py-2 backdrop-blur max-md:px-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-1 min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight">交医成绩</h1>
            <p className="text-xs text-ink-3">
              {report.schoolYear} 学年 · {semesterLabel(report.semester)} · {report.items.length}{' '}
              门课程
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button
              aria-label="同步成绩"
              disabled={busy}
              onClick={() => void sync()}
              size="icon-sm"
              title={formatSyncTime(report.syncedAt)}
              variant="ghost"
            >
              <RefreshCw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </Button>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Select
            onValueChange={(value) => {
              const [schoolYear, semester] = value.split('|') as [string, '1' | '2'];
              setRequested({ schoolYear, semester });
            }}
            value={`${report.schoolYear}|${report.semester}`}
          >
            <SelectTrigger aria-label="学期">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.flatMap((schoolYear) =>
                (['1', '2'] as const).map((semester) => (
                  <SelectItem key={`${schoolYear}|${semester}`} value={`${schoolYear}|${semester}`}>
                    {schoolYear} 学年 {semesterLabel(semester)}
                  </SelectItem>
                )),
              )}
            </SelectContent>
          </Select>
          {report.gpa ? <span className="text-xs text-ink-2">{report.gpa}</span> : null}
          <span className="text-xs text-ink-3">{formatSyncTime(report.syncedAt)}</span>
        </div>
      </header>

      {reportQuery.error ? (
        <Alert className="mx-4 mt-3" role="alert">
          {errorMessage(reportQuery.error)}
        </Alert>
      ) : null}

      {!synced ? (
        <div className="flex min-h-0 flex-1 overflow-y-auto p-6">
          <ConnectCard
            className="m-auto"
            description="登录交医教学信息系统后读取该学期成绩单，登录在独立窗口完成。"
            icon={GraduationCap}
            title="连接交医教学信息系统"
          >
            <Button disabled={busy} onClick={() => void connectAndSync()}>
              <LogIn className="size-4" />
              {busy ? '等待登录…' : '登录并同步'}
            </Button>
          </ConnectCard>
        </div>
      ) : report.items.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <EmptyState
            description="这个学期还没有已发布的成绩，或教务系统尚未录入。"
            icon={GraduationCap}
            title="该学期暂无成绩"
            action={
              <Button disabled={busy} onClick={() => void sync()} size="sm" variant="secondary">
                <RefreshCw className="size-4" />
                重新同步
              </Button>
            }
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full table-fixed border-collapse text-sm">
            <thead className="sticky top-0 bg-surface/95 text-xs text-ink-3 backdrop-blur">
              <tr className="border-b border-line">
                <th className="px-4 py-2 text-left font-medium">课程</th>
                <th className="w-20 px-2 py-2 text-right font-medium">学分</th>
                <th className="w-20 px-2 py-2 text-right font-medium">分数</th>
                <th className="w-24 px-2 py-2 text-left font-medium">评级</th>
                <th className="w-28 px-4 py-2 text-left font-medium">考核</th>
              </tr>
            </thead>
            <tbody>
              {report.items.map((item) => (
                <tr className="border-b border-line/60" key={item.id}>
                  <td className="truncate px-4 py-2" title={item.courseName}>
                    {item.courseName}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-ink-2">
                    {item.credit ?? '—'}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums font-medium">
                    {item.score ?? '—'}
                  </td>
                  <td className="truncate px-2 py-2 text-ink-2">{item.grade ?? '—'}</td>
                  <td className="truncate px-4 py-2 text-xs text-ink-3">
                    {item.examSituation ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
