import { useEffect, useState } from 'react';
import { KeyRound, LogIn, MonitorPlay, RefreshCw } from 'lucide-react';
import { Button } from '../../../ui/button';
import { ConnectCard } from '../../../ui/connect-card';
import { DesktopOnlyNotice } from '../../../ui/desktop-only-notice';
import { EmptyState } from '../../../ui/empty-state';
import { PanelHeader } from '../../../ui/panel-header';
import { PanelToggle } from '../../../ui/panel-toggle';
import { Resizable, useResizableWidth } from '../../../ui/resizable';
import { useViewportWidth } from '../../../ui/hooks/use-viewport-width';
import { useMediaQuery } from '../../../ui/hooks/use-media-query';
import { overlayFade } from '../../../ui/lib/motion';
import { cn } from '../../../ui/lib/cn';
import { CourseList, CoursePicker } from './CourseList';
import { TranscriptPanel } from './TranscriptPanel';
import { SegmentedControl } from '../../../ui/segmented-control';
import { DownloadsPanel } from './DownloadsPanel';
import { Player } from './Player';
import { useClassroomPreferences } from './store';
import { useConnect, useCourses, useSelection } from './use-classroom';
import { Spinner } from '../../../ui/spinner';
import { Skeleton } from '../../../ui/skeleton';
import { Tooltip } from '../../../ui/tooltip';

export function ClassroomView() {
  if (!window.dela) {
    return (
      <DesktopOnlyNotice
        description="交大视频的校园会话与签名媒体地址只在主进程保存和使用，不会暴露给浏览器。"
        title="课堂视频仅在 Dela 桌面端可用"
      />
    );
  }
  return <DesktopClassroomView />;
}

const SIDEBAR_MIN_WIDTH = 240;
const SIDEBAR_MAX_WIDTH = 360;

function DesktopClassroomView() {
  const courses = useCourses();
  const connect = useConnect();
  // 没有数据时重读会回到 pending；失败过就停在登录卡，按钮显示读取进度。
  const phase = courses.data ? 'ready' : courses.errorUpdateCount > 0 ? 'connect' : 'loading';

  const { width, resizing, onValueChange, onResizingChange } = useResizableWidth(
    useClassroomPreferences((state) => state.sidebarWidth),
    (sidebarWidth) => useClassroomPreferences.setState({ sidebarWidth }),
  );
  const collapsed = useClassroomPreferences((state) => state.sidebarCollapsed);
  const [sidebarTab, setSidebarTab] = useState<'节次' | '语音'>('节次');
  const viewportWidth = useViewportWidth();
  const narrow = useMediaQuery('(max-width: 767px)');

  const toggleSidebar = () => useClassroomPreferences.setState({ sidebarCollapsed: !collapsed });

  useEffect(() => {
    if (!narrow || collapsed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented)
        useClassroomPreferences.setState({ sidebarCollapsed: true });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [narrow, collapsed]);

  const effectiveWidth = Math.min(width, Math.max(240, Math.round(viewportWidth * 0.3)));

  return (
    <div className="relative flex h-full min-h-0">
      {phase === 'loading' && (
        <div aria-label="正在连接交大视频" className="flex h-full min-h-0 flex-1" role="status">
          <div className="flex w-64 shrink-0 flex-col gap-3 border-r border-line p-3 max-md:hidden">
            <Skeleton className="h-6 w-24" />
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton className="h-10 w-full rounded-card" key={index} />
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="min-h-48 flex-1 rounded-card" />
            <Skeleton className="h-8 w-full rounded-control" />
          </div>
        </div>
      )}
      {phase === 'connect' && (
        <ClassroomConnect
          coursesLoading={courses.isFetching}
          connecting={connect.isPending}
          onConnect={() => connect.mutate()}
        />
      )}
      {phase === 'ready' && (
        <>
          {narrow && !collapsed && (
            <div
              aria-hidden="true"
              className={cn(overlayFade, 'absolute inset-0 z-scrim bg-scrim')}
              onMouseDown={toggleSidebar}
            />
          )}
          <aside
            aria-label="课程与录像"
            className={cn(
              'flex min-h-0 shrink-0 flex-col overflow-hidden bg-inset transition-[width] duration-base ease-out motion-reduce:transition-none',
              narrow
                ? cn(
                    'absolute inset-y-0 left-0 z-drawer max-w-[85vw] bg-surface shadow-overlay',
                    collapsed && 'hidden',
                  )
                : cn(resizing && 'transition-none', collapsed && 'w-0'),
            )}
            inert={collapsed}
            style={
              narrow
                ? { width: Math.min(width, Math.max(240, viewportWidth - 48)) }
                : collapsed
                  ? undefined
                  : { width: effectiveWidth }
            }
          >
            <div
              className={cn(
                'flex min-h-0 flex-1 flex-col transition-opacity duration-base motion-reduce:transition-none',
                !narrow && collapsed && 'pointer-events-none opacity-0',
              )}
              style={narrow ? undefined : collapsed ? undefined : { width: effectiveWidth }}
            >
              <PanelHeader variant="plain">
                <PanelToggle
                  collapsed={collapsed}
                  controlsId="classroom-courses"
                  label="课程列表"
                  onToggle={toggleSidebar}
                />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-2">
                  课堂视频
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Tooltip
                    content={connect.isPending ? '等待登录…' : '重新登录交大视频（更新会话）'}
                  >
                    <span className="inline-flex">
                      <Button
                        aria-label="重新登录交大视频"
                        className="hover:bg-hover-strong"
                        disabled={connect.isPending}
                        onClick={() => connect.mutate()}
                        size="icon-xs"
                        variant="ghost"
                      >
                        {connect.isPending ? <Spinner /> : <KeyRound className="size-4" />}
                      </Button>
                    </span>
                  </Tooltip>
                  <DownloadsPanel />
                  <Tooltip content="刷新">
                    <span className="inline-flex">
                      <Button
                        aria-label="刷新课程"
                        className="hover:bg-hover-strong"
                        disabled={courses.isFetching}
                        onClick={() => void courses.refetch()}
                        size="icon-xs"
                        variant="ghost"
                      >
                        <RefreshCw className={cn('size-4', courses.isFetching && 'animate-spin')} />
                      </Button>
                    </span>
                  </Tooltip>
                </div>
              </PanelHeader>
              <CoursePicker />
              <div className="px-3 pb-3">
                <SegmentedControl
                  options={['节次', '语音']}
                  value={sidebarTab}
                  onValueChange={setSidebarTab}
                  className="w-full"
                />
              </div>
              <div className="flex min-h-0 flex-1 flex-col" id="classroom-courses">
                {sidebarTab === '节次' ? (
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <CourseList />
                  </div>
                ) : (
                  <TranscriptPanel />
                )}
              </div>
            </div>
          </aside>
          {!narrow && !collapsed && (
            <Resizable
              label="调整课程列表宽度"
              max={SIDEBAR_MAX_WIDTH}
              min={SIDEBAR_MIN_WIDTH}
              onValueChange={onValueChange}
              onResizingChange={onResizingChange}
              value={width}
            />
          )}
          <PlayerSection collapsed={collapsed} onExpandSidebar={toggleSidebar} />
        </>
      )}
    </div>
  );
}

function PlayerSection({
  collapsed,
  onExpandSidebar,
}: {
  collapsed: boolean;
  onExpandSidebar: () => void;
}) {
  const { course, video } = useSelection();

  if (!course || !video) {
    return (
      <section className="relative grid min-w-0 flex-1 place-items-center">
        {collapsed && (
          <div className="absolute left-2 top-2">
            <PanelToggle collapsed label="课程列表" onToggle={onExpandSidebar} />
          </div>
        )}
        <EmptyState
          description="支持跳转、拖拽进度、音量与倍速，也可下载"
          icon={MonitorPlay}
          title="从左侧选择一场录像开始观看"
        />
      </section>
    );
  }
  // key 随场次变化：换场次重挂播放器，内部播放态全部重置。
  return (
    <section className="min-w-0 flex-1" key={video.id}>
      <Player
        collapsedSidebar={collapsed}
        course={course}
        onExpandSidebar={onExpandSidebar}
        video={video}
      />
    </section>
  );
}

function ClassroomConnect({
  connecting,
  coursesLoading,
  onConnect,
}: {
  connecting: boolean;
  coursesLoading: boolean;
  onConnect: () => void;
}) {
  // 登录窗口阶段与登录后的课程拉取都算进行中：按钮停在对应文案，不再退回「登录」。
  const busy = connecting || coursesLoading;

  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto p-6">
      <ConnectCard
        className="m-auto"
        description="登录后读取本学期课程与课堂录像。已连接 Canvas 时自动登录，否则在官方窗口完成，校园会话与课表共用。"
        icon={MonitorPlay}
        title="登录交大视频"
      >
        <Button disabled={busy} onClick={onConnect}>
          {busy ? <Spinner /> : <LogIn className="size-4" />}
          {connecting ? '等待登录…' : coursesLoading ? '正在获取视频列表…' : '登录'}
        </Button>
      </ConnectCard>
    </div>
  );
}
