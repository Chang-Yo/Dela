import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { currentSemester } from '../../campus/contract';
import { Button } from '../../../ui/button';
import { DesktopOnlyNotice } from '../../../ui/desktop-only-notice';
import { useNow } from '../../../ui/hooks/use-now';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import { SemesterStartPicker } from './SemesterStartPicker';
import { TimetableConnectCard } from './TimetableConnectCard';
import { connectAndSyncTimetable, timetableClient, useTimetableState } from './use-timetable';
import { WeekCalendar, type CalendarItemDetail } from './WeekCalendar';
import { EventDetailDialog } from './EventDetailDialog';
import {
  activeInWeek,
  formatSyncTime,
  semesterLabel,
  semesterOptions,
  weekForDate,
  weekStartFor,
} from './timetable-format';
import { addDays, formatMonthDay, mondayOf } from '../../../ui/lib/dates';
import { cn } from '../../../ui/lib/cn';
import { showToast } from '../../../ui/toast';
import { Alert } from '../../../ui/alert';
import { Tooltip } from '../../../ui/tooltip';

export function TimetableView() {
  if (!window.dela) {
    return (
      <DesktopOnlyNotice
        description="教学信息服务网的登录会话和本地课表缓存不会暴露给浏览器。"
        title="课表仅在 Dela 桌面端可用"
      />
    );
  }
  return <DesktopTimetableView />;
}

function DesktopTimetableView() {
  const queryClient = useQueryClient();
  const [requestedSemester, setRequestedSemester] = useState<string>();
  const stateQuery = useTimetableState(requestedSemester);
  const lessonsQuery = useQuery({
    queryKey: requestedSemester
      ? ['timetable', 'lessons', requestedSemester]
      : ['timetable', 'lessons'],
    queryFn: () => timetableClient.lessons(requestedSemester),
    placeholderData: keepPreviousData,
  });
  const state = stateQuery.data;
  const lessons = lessonsQuery.data ?? [];
  // 选中的教学周只在本学期有效：换学期后回到本周，同步或改开学日期不会把用户拉回本周。
  const [weekChoice, setWeekChoice] = useState<{ semester: string; week: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<CalendarItemDetail | null>(null);

  const now = new Date(useNow(60_000));
  const currentWeek = weekForDate(state?.semesterStart ?? null, now);
  const selectedWeek =
    weekChoice && weekChoice.semester === state?.semester
      ? weekChoice.week
      : currentWeek && currentWeek > 0
        ? currentWeek
        : 1;
  const selectWeek = (week: number) => {
    if (state) setWeekChoice({ semester: state.semester, week });
  };

  const semesterWeekStart = weekStartFor(state?.semesterStart ?? null, selectedWeek);
  const visibleWeekStart = semesterWeekStart ?? mondayOf(now);

  const foundWeeks = [...new Set(lessons.flatMap((lesson) => lesson.weekNumbers))].sort(
    (a, b) => a - b,
  );
  const weeks = foundWeeks.length
    ? foundWeeks
    : Array.from({ length: 18 }, (_, index) => index + 1);
  const weekLessons = lessons.filter((lesson) => activeInWeek(lesson, selectedWeek));
  const loadError = stateQuery.error ?? lessonsQuery.error;

  const reload = () => queryClient.invalidateQueries({ queryKey: ['timetable'] });

  const connectAndSync = async () => {
    setBusy(true);
    const connect = async () => {
      const failure = await connectAndSyncTimetable(state?.semester);
      if (failure) {
        showToast({ variant: 'error', title: '登录同步失败', description: failure });
        return;
      }
      await reload();
    };
    await connect().finally(() => setBusy(false));
  };

  const sync = async () => {
    setBusy(true);
    const syncTimetable = async () => {
      const result = await timetableClient.sync(state?.semester);
      if (!result.ok) {
        // 会话过期是唯一需要登录介入的同步失败：直接转入登录并同步流程。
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
      showToast({ variant: 'success', title: '课表已同步' });
    };
    await syncTimetable().finally(() => setBusy(false));
  };

  if (!state) {
    return (
      <div className="grid h-full place-items-center text-sm text-ink-3">
        {stateQuery.error ? errorMessage(stateQuery.error) : '正在读取课表…'}
      </div>
    );
  }
  const semester = state.semester;

  const weekEnd = addDays(visibleWeekStart, 6);
  const headerTitle = semesterWeekStart
    ? `${formatMonthDay(visibleWeekStart)} – ${formatMonthDay(weekEnd)}`
    : `第 ${selectedWeek} 教学周`;

  const step = (direction: -1 | 1) => {
    const index = weeks.indexOf(selectedWeek);
    if (index === -1) {
      const candidate =
        direction === 1
          ? weeks.find((week) => week > selectedWeek)
          : [...weeks].reverse().find((week) => week < selectedWeek);
      if (candidate !== undefined) selectWeek(candidate);
      return;
    }
    const target = weeks[index + direction];
    if (target !== undefined) selectWeek(target);
  };
  const canStepPrev = weeks.some((week) => week < selectedWeek);
  const canStepNext = weeks.some((week) => week > selectedWeek);

  const goToday = () => {
    const current = weekForDate(state.semesterStart, new Date());
    selectWeek(current && weeks.includes(current) ? current : (weeks[0] ?? 1));
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="sticky-bar border-b border-line px-4 py-2 max-md:px-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-1 min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight">{headerTitle}</h1>
            <p className="text-xs text-ink-3">{semesterLabel(semester)}</p>
          </div>
          <div className="flex items-center rounded-control border border-line bg-surface shadow-hairline">
            <Tooltip content="上一周">
              <span className="inline-flex">
                <Button
                  aria-label="上一周"
                  className="rounded-r-none"
                  disabled={!canStepPrev}
                  onClick={() => step(-1)}
                  size="icon-sm"
                  variant="ghost"
                >
                  <ChevronLeft />
                </Button>
              </span>
            </Tooltip>
            <Button className="rounded-none border-x" onClick={goToday} size="sm" variant="ghost">
              本周
            </Button>
            <Tooltip content="下一周">
              <span className="inline-flex">
                <Button
                  aria-label="下一周"
                  className="rounded-l-none"
                  disabled={!canStepNext}
                  onClick={() => step(1)}
                  size="icon-sm"
                  variant="ghost"
                >
                  <ChevronRight />
                </Button>
              </span>
            </Tooltip>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Tooltip content={formatSyncTime(state.lastSyncedAt)}>
              <span className="inline-flex">
                <Button
                  aria-label="同步课表"
                  disabled={busy}
                  onClick={() => void sync()}
                  size="icon-sm"
                  variant="ghost"
                >
                  <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
                </Button>
              </span>
            </Tooltip>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Select onValueChange={setRequestedSemester} value={semester}>
            <SelectTrigger aria-label="学期">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {semesterOptions(currentSemester(now), semester).map((option) => (
                <SelectItem key={option} value={option}>
                  {semesterLabel(option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select onValueChange={(value) => selectWeek(Number(value))} value={String(selectedWeek)}>
            <SelectTrigger aria-label="教学周">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {weeks.map((week) => (
                <SelectItem key={week} value={String(week)}>
                  第 {week} 周
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <SemesterStartPicker
            onSaved={() => queryClient.invalidateQueries({ queryKey: ['timetable', 'state'] })}
            semester={semester}
            semesterStart={state.semesterStart}
          />
        </div>
      </header>

      {loadError ? (
        <Alert className="mx-4 mt-3" role="alert">
          {errorMessage(loadError)}
        </Alert>
      ) : null}

      {!state.lastSyncedAt ? (
        <TimetableConnectCard semester={semester} />
      ) : (
        <WeekCalendar
          lessons={weekLessons}
          now={now}
          onOpen={setDetail}
          weekStart={semesterWeekStart}
        />
      )}

      {detail ? <EventDetailDialog detail={detail} onClose={() => setDetail(null)} /> : null}
    </div>
  );
}
