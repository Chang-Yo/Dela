import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LogIn,
  RefreshCw,
} from 'lucide-react';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import type { Navigate } from '../../../app/module';
import { Alert } from '../../../ui/alert';
import { Button } from '../../../ui/button';
import { ConnectCard } from '../../../ui/connect-card';
import { DesktopOnlyNotice } from '../../../ui/desktop-only-notice';
import { Dialog, DialogContent, DialogTitle } from '../../../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import { Spinner } from '../../../ui/spinner';
import { showToast } from '../../../ui/toast';
import { cn } from '../../../ui/lib/cn';
import { addDays, dateKey, formatMonthDay, mondayOf, weekdayName } from '../../../ui/lib/dates';
import type { ShsmuLesson, ShsmuTerm } from '../contract';
import { shsmuTimetableContract } from '../contract';

const client = createClient(shsmuTimetableContract, window.dela?.bridge);

function termLabel(term: ShsmuTerm): string {
  return `${term.schoolYear} ${term.semester === '1' ? '秋季学期' : '春季学期'}`;
}

function termKey(term: ShsmuTerm): string {
  return `${term.schoolYear}|${term.semester}`;
}

function termOptions(current: ShsmuTerm): ShsmuTerm[] {
  const start = Number(current.schoolYear.slice(0, 4));
  const options: ShsmuTerm[] = [current];
  let year = start;
  let semester = current.semester;
  while (options.length < 4) {
    if (semester === '1') {
      semester = '2';
      year -= 1;
    } else semester = '1';
    options.push({ schoolYear: `${year}-${year + 1}`, semester });
  }
  return options;
}

function formatSyncTime(value: string | null): string {
  if (!value) return '尚未同步';
  return `同步于 ${new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))}`;
}

export function ShsmuTimetableView(_props: { navigate: Navigate }) {
  if (!window.dela) {
    return (
      <DesktopOnlyNotice
        description="交医教学信息系统的登录会话和本地课表缓存不会暴露给浏览器。"
        title="交医课表仅在 Dela 桌面端可用"
      />
    );
  }
  return <DesktopShsmuTimetableView />;
}

function DesktopShsmuTimetableView() {
  const queryClient = useQueryClient();
  const [requested, setRequested] = useState<ShsmuTerm>();
  const [weekOffset, setWeekOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<ShsmuLesson | null>(null);

  const stateQuery = useQuery({
    queryKey: ['shsmu-timetable', 'state', requested?.schoolYear, requested?.semester],
    queryFn: () => client.state(requested),
  });
  const state = stateQuery.data;
  const lessonsQuery = useQuery({
    queryKey: ['shsmu-timetable', 'lessons', state?.schoolYear, state?.semester],
    queryFn: () => client.lessons(state),
    enabled: !!state,
    placeholderData: keepPreviousData,
  });

  const lessons = lessonsQuery.data ?? [];
  // 查看历史学期时从该学期第一条安排所在周开始，避免停在今天所在周看不到课。
  const anchor = requested && lessons[0] ? new Date(`${lessons[0].date}T00:00:00`) : new Date();
  const weekStart = addDays(mondayOf(anchor), weekOffset * 7);
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));

  const reload = () => queryClient.invalidateQueries({ queryKey: ['shsmu-timetable'] });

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
      const result = await client.sync(state);
      if (!result.ok) {
        showToast({
          variant: 'error',
          title: '同步课表失败',
          description: result.error ?? '同步失败',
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
    if (!state) return;
    setBusy(true);
    try {
      const result = await client.sync(state);
      if (!result.ok) {
        if (result.reason === 'auth') {
          await connectAndSync();
          return;
        }
        showToast({
          variant: 'error',
          title: '同步课表失败',
          description: result.error ?? '同步失败',
        });
        return;
      }
      await reload();
    } catch (error) {
      showToast({ variant: 'error', title: '同步课表失败', description: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  if (!state) {
    return (
      <div className="grid h-full place-items-center text-sm text-ink-3">
        {stateQuery.error ? errorMessage(stateQuery.error) : '正在读取交医课表…'}
      </div>
    );
  }

  const loadError = stateQuery.error ?? lessonsQuery.error;

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-surface">
      <header className="border-b border-line bg-surface/95 px-4 py-2 backdrop-blur max-md:px-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-1 min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight">
              {formatMonthDay(weekStart)} – {formatMonthDay(addDays(weekStart, 6))}
            </h1>
            <p className="text-xs text-ink-3">
              {termLabel(state)} · {state.count} 条课程安排
            </p>
          </div>
          <div className="flex items-center rounded-control border border-line bg-surface shadow-hairline">
            <Button
              aria-label="上一周"
              className="rounded-r-none"
              onClick={() => setWeekOffset((value) => value - 1)}
              size="icon-sm"
              variant="ghost"
            >
              <ChevronLeft />
            </Button>
            <Button
              className="rounded-none border-x"
              onClick={() => setWeekOffset(0)}
              size="sm"
              variant="ghost"
            >
              本周
            </Button>
            <Button
              aria-label="下一周"
              className="rounded-l-none"
              onClick={() => setWeekOffset((value) => value + 1)}
              size="icon-sm"
              variant="ghost"
            >
              <ChevronRight />
            </Button>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button
              aria-label="同步课表"
              disabled={busy}
              onClick={() => void sync()}
              size="icon-sm"
              title={formatSyncTime(state.lastSyncedAt)}
              variant="ghost"
            >
              <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
            </Button>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Select
            onValueChange={(value) => {
              const [schoolYear, semester] = value.split('|') as [string, '1' | '2'];
              setRequested({ schoolYear, semester });
              setWeekOffset(0);
            }}
            value={termKey(state)}
          >
            <SelectTrigger aria-label="学期">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {termOptions(state).map((option) => (
                <SelectItem key={termKey(option)} value={termKey(option)}>
                  {termLabel(option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs text-ink-3">{formatSyncTime(state.lastSyncedAt)}</span>
        </div>
      </header>

      {loadError ? (
        <Alert className="mx-4 mt-3" role="alert">
          {errorMessage(loadError)}
        </Alert>
      ) : null}

      {!state.lastSyncedAt ? (
        <div className="flex min-h-0 flex-1 overflow-y-auto p-6">
          <ConnectCard
            className="m-auto"
            description="登录交医教学信息系统后，读取按日期发布的课程、主题、教师与课程资料。登录在独立窗口完成。"
            icon={CalendarDays}
            title="连接交医教学信息系统"
          >
            <Button disabled={busy} onClick={() => void connectAndSync()}>
              <LogIn className="size-4" />
              {busy ? '等待登录…' : '登录并同步'}
            </Button>
          </ConnectCard>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="grid min-w-0 grid-cols-7 gap-px bg-line max-md:grid-cols-1">
            {days.map((day, index) => {
              const key = dateKey(day);
              const today = key === dateKey(new Date());
              const dayLessons = lessons.filter((lesson) => lesson.date === key);
              return (
                <section
                  key={key}
                  className={cn(
                    'min-h-40 min-w-0 bg-surface p-2',
                    today && 'bg-accent/5',
                    index > 4 && 'max-md:bg-fill/30',
                  )}
                >
                  <h2 className="mb-2 flex items-baseline justify-between gap-2 text-xs text-ink-3">
                    <span className={cn(today && 'font-semibold text-accent')}>
                      {weekdayName(day)}
                    </span>
                    <span>{key.slice(5).replace('-', '/')}</span>
                  </h2>
                  <div className="grid gap-1.5">
                    {dayLessons.map((lesson) => (
                      <button
                        key={lesson.id}
                        className="group w-full rounded-control border border-line bg-surface p-2 text-left shadow-hairline outline-none transition-colors hover:border-accent/40 hover:bg-fill/40 focus-visible:outline-2 focus-visible:outline-accent"
                        onClick={() => setDetail(lesson)}
                        type="button"
                      >
                        <p className="line-clamp-2 text-xs font-medium leading-snug">
                          {lesson.courseName}
                        </p>
                        {lesson.topic ? (
                          <p className="mt-1 line-clamp-2 text-xs text-ink-3">{lesson.topic}</p>
                        ) : null}
                        {lesson.startTime || lesson.teacher ? (
                          <p className="mt-1 flex flex-wrap gap-x-1 text-xs text-ink-3">
                            {lesson.startTime ? (
                              <span>
                                {lesson.startTime}
                                {lesson.endTime ? `–${lesson.endTime}` : ''}
                              </span>
                            ) : null}
                            {lesson.teacher ? <span>{lesson.teacher}</span> : null}
                          </p>
                        ) : null}
                      </button>
                    ))}
                    {dayLessons.length === 0 ? (
                      <p className="py-2 text-center text-xs text-ink-3/70">—</p>
                    ) : null}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent scroll size="md">
          {detail ? (
            <>
              <DialogTitle>{detail.courseName}</DialogTitle>
              <p className="mt-1 text-sm text-ink-3">
                {detail.date} · {weekdayName(new Date(`${detail.date}T00:00:00`))}
                {detail.startTime
                  ? ` ${detail.startTime}${detail.endTime ? `–${detail.endTime}` : ''}`
                  : ''}
                {detail.teacher ? ` · ${detail.teacher}` : ''}
              </p>
              {detail.topic ? <p className="mt-4 text-sm font-medium">{detail.topic}</p> : null}
              {detail.content ? (
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
                  {detail.content}
                </p>
              ) : null}
              {detail.links.length > 0 ? (
                <ul className="mt-4 grid gap-1 border-t border-line pt-3">
                  {detail.links.map((link) => (
                    <li key={link.url}>
                      <button
                        className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
                        onClick={() => window.open(link.url)}
                        type="button"
                      >
                        <ExternalLink className="size-3.5" />
                        {link.title}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {!detail.topic && !detail.content && detail.links.length === 0 ? (
                <p className="mt-4 flex items-center gap-2 text-sm text-ink-3">
                  <Spinner />
                  这条安排没有更多说明
                </p>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
