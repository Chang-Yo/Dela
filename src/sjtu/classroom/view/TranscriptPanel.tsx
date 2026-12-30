import { useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { FileOutput, Play, RotateCcw } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { showToast } from '../../../ui/toast';
import type { ClassroomVideo, TranscriptSegment, VideoCourse } from '../contract';
import { Button } from '../../../ui/button';
import { EmptyState } from '../../../ui/empty-state';
import { SearchInput } from '../../../ui/search-input';
import { cn } from '../../../ui/lib/cn';
import { formatTime, lectureFileName, lectureTitle } from './player-format';
import { useClassroom } from './store';
import { classroomClient, useSelection, useTranscript } from './use-classroom';
import { Spinner } from '../../../ui/spinner';
import { Tooltip } from '../../../ui/tooltip';

function findActiveSegmentIndex(segments: TranscriptSegment[], seconds: number): number {
  const ms = seconds * 1000;
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const segment = segments[mid]!;
    if (ms < segment.startMs) hi = mid - 1;
    else if (ms >= segment.endMs) lo = mid + 1;
    else return mid;
  }
  return -1;
}

export function TranscriptPanel() {
  const { course, video } = useSelection();
  if (!course || !video) return <EmptyState title="请先在节次中选择一场录像" />;
  return <TranscriptReader key={video.id} course={course} video={video} />;
}

function TranscriptReader({ course, video }: { course: VideoCourse; video: ClassroomVideo }) {
  const result = useTranscript(video);
  const transcript = result.data;
  const loading = !transcript && result.isFetching;
  const error = result.error ? errorMessage(result.error) : '';
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const seekTo = useClassroom((state) => state.seekTo);
  const scrollerRef = useRef<HTMLDivElement>(null);

  const keyword = query.trim();
  const needle = keyword.toLocaleLowerCase();
  const segments = needle
    ? (transcript?.segments.filter((segment) =>
        segment.text.toLocaleLowerCase().includes(needle),
      ) ?? [])
    : (transcript?.segments ?? []);
  // 只订阅当前命中的分段索引，把 4Hz 播放进度降到换段时才重渲染。
  const activeIndex = useClassroom((state) => findActiveSegmentIndex(segments, state.playbackTime));
  const exportText = async () => {
    setExporting(true);
    try {
      const { saved } = await classroomClient.exportTranscript({
        videoId: video.id,
        title: lectureFileName(course.name, video),
        audited: video.audited,
        portal: video.portal,
      });
      if (saved) showToast({ variant: 'success', title: '文稿已导出' });
    } catch (cause) {
      showToast({ variant: 'error', title: '导出失败', description: errorMessage(cause) });
    }
    setExporting(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 pb-2">
        <p className="mb-2 truncate text-xs text-ink-3">{lectureTitle(video)}</p>
        <div className="flex items-center gap-1">
          <SearchInput
            aria-label="搜索语音文稿"
            className="flex-1"
            placeholder="搜索文稿"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Tooltip content="导出完整文稿">
            <span className="inline-flex">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="导出完整文稿"
                disabled={loading || !transcript || exporting}
                onClick={() => void exportText()}
              >
                {exporting ? <Spinner /> : <FileOutput />}
              </Button>
            </span>
          </Tooltip>
        </div>
      </div>
      <div
        ref={scrollerRef}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-3"
        aria-label="语音文稿"
        aria-busy={loading}
      >
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-ink-3">
            <Spinner />
            正在加载文稿…
          </div>
        ) : !transcript ? (
          <div className="px-1 py-4 text-xs text-ink-3">
            <p>{error || '该录像暂无语音文稿'}</p>
            <Button
              className="mt-2"
              size="sm"
              variant="ghost"
              onClick={() => void result.refetch()}
            >
              <RotateCcw className="size-3.5" />
              重试
            </Button>
          </div>
        ) : (
          <>
            <p className="px-1 pb-2 text-xs text-ink-3">
              语音识别生成，仅供参考{keyword ? ` · ${segments.length} 段匹配` : ''}
            </p>
            {segments.length === 0 ? (
              <EmptyState title="没有匹配的内容" />
            ) : (
              <TranscriptList
                activeIndex={activeIndex}
                keyword={keyword}
                scrollerRef={scrollerRef}
                segments={segments}
                onSeek={(seconds) => seekTo(video.id, seconds)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function TranscriptList({
  segments,
  activeIndex,
  keyword,
  scrollerRef,
  onSeek,
}: {
  segments: TranscriptSegment[];
  activeIndex: number;
  keyword: string;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  onSeek: (seconds: number) => void;
}) {
  'use no memo';
  const virtualized = segments.length > 60;
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: segments.length,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => 84,
    overscan: 6,
    enabled: virtualized,
  });

  if (!virtualized) {
    return (
      <>
        {segments.map((segment, index) => (
          <SegmentRow
            key={`${segment.startMs}-${index}`}
            active={index === activeIndex}
            keyword={keyword}
            onSeek={onSeek}
            segment={segment}
          />
        ))}
      </>
    );
  }

  return (
    <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((row) => {
        const segment = segments[row.index]!;
        return (
          <div
            key={`${segment.startMs}-${row.index}`}
            ref={virtualizer.measureElement}
            data-index={row.index}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${row.start}px)` }}
          >
            <SegmentRow
              active={row.index === activeIndex}
              keyword={keyword}
              onSeek={onSeek}
              segment={segment}
            />
          </div>
        );
      })}
    </div>
  );
}

function SegmentRow({
  segment,
  active,
  keyword,
  onSeek,
}: {
  segment: TranscriptSegment;
  active: boolean;
  keyword: string;
  onSeek: (seconds: number) => void;
}) {
  return (
    <div
      className={cn(
        'mb-1 rounded-control px-2 py-2 text-sm leading-relaxed text-ink-2',
        active && 'bg-selected text-ink',
      )}
    >
      <button
        type="button"
        className="mb-1 inline-flex items-center gap-1 rounded-chip px-1 py-0.5 text-xs tabular-nums text-ink-3 hover:bg-hover-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        aria-label={`跳转到 ${formatTime(segment.startMs / 1000)}`}
        onClick={() => onSeek(segment.startMs / 1000)}
      >
        <Play aria-hidden className="size-3" />
        {formatTime(segment.startMs / 1000)}
      </button>
      <p className="whitespace-pre-wrap break-words">
        <Highlight text={segment.text} query={keyword} />
      </p>
    </div>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.split(new RegExp(`(${escaped})`, 'gi')).map((part, index) =>
    index % 2 ? (
      <mark key={index} className="rounded-chip bg-accent-tint text-ink">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
