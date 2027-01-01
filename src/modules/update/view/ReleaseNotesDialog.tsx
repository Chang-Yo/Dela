import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play } from 'lucide-react';
import { Button } from '../../../ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../../../ui/dialog';
import { useMediaQuery } from '../../../ui/hooks/use-media-query';
import { cn } from '../../../ui/lib/cn';
import { InfoTip } from '../../../ui/info-tip';
import { openExternalLink } from '../../browser/view';
import { highlights, readPendingReleaseNotes, type Highlight, type ReleaseNote } from './notes';
import { markReleaseNotesSeen } from './pending';

export function DemoMedia({ item, autoPlay = false }: { item: Highlight; autoPlay?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [playing, setPlaying] = useState(false);
  const mediaClass = 'absolute inset-0 size-full object-contain';
  if (!item.video) return <img className={mediaClass} src={item.image} alt={item.title} />;
  return (
    <>
      <video
        aria-label={item.title}
        autoPlay={autoPlay && !reducedMotion}
        className={mediaClass}
        loop={autoPlay}
        muted
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        playsInline
        poster={item.image}
        preload="none"
        ref={video}
        src={item.video}
      />
      <Button
        aria-label={`${playing ? '暂停' : '播放'}演示「${item.title}」`}
        className="group absolute inset-0 size-full hover:bg-transparent focus-visible:-outline-offset-2"
        onClick={() => {
          const player = video.current!;
          if (player.paused) void player.play();
          else player.pause();
        }}
        size="icon-sm"
        variant="ghost"
      >
        <span
          className={cn(
            'grid place-items-center rounded-full bg-surface/90 group-hover:bg-surface',
            autoPlay || playing
              ? 'absolute right-3 bottom-3 size-7 shadow-hairline'
              : 'size-11 text-ink shadow-raised',
          )}
        >
          {playing ? <Pause /> : <Play className={autoPlay ? undefined : 'size-5 fill-current'} />}
        </span>
      </Button>
    </>
  );
}

function DemoDescription({ item }: { item: Highlight }) {
  const { description, downloadUrl } = item;
  if (!downloadUrl) return description;
  return (
    <>
      {description}
      <span className="block">
        官网下载地址：
        <a
          className="rounded-chip text-accent-ink underline underline-offset-4"
          href={downloadUrl}
          onClick={openExternalLink}
          rel="noreferrer"
          target="_blank"
        >
          {new URL(downloadUrl).hostname}
        </a>
      </span>
    </>
  );
}

function ReleaseLog({
  notes,
  highlights,
  onSelect,
}: {
  notes: ReleaseNote[];
  highlights: Highlight[];
  onSelect: (page: number) => void;
}) {
  const latest = notes[0]!;
  const carousel = highlights.length > 0;
  const multipleVersions = notes.length > 1;
  return (
    <>
      <DialogTitle className={cn('shrink-0 pt-6 pr-12 pl-6', carousel && 'text-xl')}>
        {latest.date ? '已更新到 ' + latest.version : '更新预览'}
      </DialogTitle>
      <DialogDescription className="sr-only">本次更新的主要变化</DialogDescription>
      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6">
        {notes.map((note) => (
          <section className="grid shrink-0 gap-1.5" key={note.version}>
            {multipleVersions && note.date && (
              <h3 className="text-xs font-medium text-ink-3">
                {note.version} · {note.date}
              </h3>
            )}
            <ul className="grid list-disc gap-1.5 pl-4 text-sm leading-relaxed text-ink-2">
              {note.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
        {carousel && (
          <section className="mt-auto grid shrink-0 gap-2">
            <h3 className="text-sm font-medium">功能演示</h3>
            <div
              className={cn('grid gap-3', highlights.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}
            >
              {highlights.map((item, index) => (
                <button
                  className={cn(
                    'group grid min-w-0 content-start gap-2 rounded-card text-left text-xs text-ink-2 hover:text-ink',
                    multipleVersions && 'sm:flex sm:items-center',
                  )}
                  key={item.title}
                  onClick={() => onSelect(index + 1)}
                  type="button"
                >
                  <span
                    className={cn(
                      'overflow-hidden rounded-card border border-line bg-inset',
                      multipleVersions && 'sm:w-20 sm:shrink-0',
                    )}
                  >
                    <img
                      alt=""
                      className="aspect-video w-full object-cover transition-transform duration-slower motion-safe:group-hover:scale-105"
                      src={item.image}
                    />
                  </span>
                  {item.title}
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

export function ReleaseDemos() {
  const playing = useRef<HTMLVideoElement>(null);
  return (
    <div
      className="grid gap-8"
      onPlayCapture={({ target }) => {
        if (!(target instanceof HTMLVideoElement) || target === playing.current) return;
        playing.current?.pause();
        playing.current = target;
      }}
    >
      {highlights.map((item) => (
        <section className="grid min-w-0 gap-3" key={item.video ?? item.image}>
          <div className="flex items-center gap-1">
            <h2 className="text-base font-medium text-ink">{item.title}</h2>
            <InfoTip label={`${item.title}说明`} align="start" side="bottom">
              <DemoDescription item={item} />
            </InfoTip>
          </div>
          <div className="relative aspect-video w-full overflow-hidden rounded-card bg-inset shadow-hairline">
            <DemoMedia item={item} />
          </div>
        </section>
      ))}
    </div>
  );
}

// 按需加载期间 React 可能重新渲染，等弹窗进入页面后再记为已读。
function recordShownReleaseNotes(node: HTMLDivElement | null) {
  if (node && window.dela) markReleaseNotesSeen(window.dela.version);
}

export function ReleaseNotesDialog() {
  const [release] = useState(() => window.dela && readPendingReleaseNotes(window.dela.version));
  const [open, setOpen] = useState(true);
  const [{ page, direction }, setPage] = useState({ page: 0, direction: 0 });
  if (!release) return null;

  const { notes, highlights } = release;
  const highlight = highlights[page - 1];
  const carousel = highlights.length > 0;
  const last = page === highlights.length;
  const nextLabel = last ? (carousel ? '完成' : '知道了') : page ? '下一页' : '查看演示';
  const go = (next: number) => {
    if (next < 0 || next > highlights.length || next === page) return;
    setPage({ page: next, direction: next - page });
  };

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogContent
        ref={recordShownReleaseNotes}
        className={cn(
          'flex max-h-9/10 flex-col overflow-hidden p-0',
          carousel && 'h-139 max-sm:h-122',
        )}
        size={carousel ? 'xl' : 'md'}
        onKeyDown={(event) => {
          if (!carousel || event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            event.stopPropagation();
            go(page + (event.key === 'ArrowLeft' ? -1 : 1));
          }
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col" aria-live="polite">
          <div
            className={cn(
              'flex min-h-0 flex-1 flex-col motion-reduce:animate-none',
              direction > 0 && 'animate-step-in-next',
              direction < 0 && 'animate-step-in-prev',
            )}
            key={page}
          >
            {highlight ? (
              <>
                <div className="relative aspect-video min-h-0 w-full bg-inset">
                  <DemoMedia item={highlight} autoPlay />
                </div>
                <div className="shrink-0 px-6 pt-5">
                  <DialogTitle className="text-xl">{highlight.title}</DialogTitle>
                  <DialogDescription className="text-sm text-pretty text-ink-2">
                    <DemoDescription item={highlight} />
                  </DialogDescription>
                </div>
              </>
            ) : (
              <ReleaseLog notes={notes} highlights={highlights} onSelect={go} />
            )}
          </div>
        </div>
        <DialogClose className="absolute top-3 right-3 rounded-full bg-surface/90" />
        <div className="grid shrink-0 grid-cols-3 items-center gap-1 px-6 py-5 max-sm:px-4">
          {carousel && (
            <>
              <Button
                className="-ml-2 justify-self-start"
                variant="ghost"
                onClick={() => (page ? go(page - 1) : setOpen(false))}
              >
                {page > 0 && <ArrowLeft />}
                {page ? '上一页' : '知道了'}
              </Button>
              <div role="group" aria-label="选择更新页面" className="flex justify-center">
                {['更新日志', ...highlights.map((item) => item.title)].map((title, index) => (
                  <button
                    aria-current={index === page ? 'page' : undefined}
                    aria-label={title}
                    className="grid h-8 w-6 shrink-0 place-items-center rounded-control max-sm:w-5"
                    key={title}
                    onClick={() => go(index)}
                    type="button"
                  >
                    <span
                      className={cn(
                        'h-1.5 rounded-full transition-all duration-slower',
                        index === page ? 'w-5 bg-accent max-sm:w-4' : 'w-1.5 bg-line-strong',
                      )}
                    />
                  </button>
                ))}
              </div>
            </>
          )}
          <Button
            autoFocus
            className="col-start-3 justify-self-end"
            onClick={() => (last ? setOpen(false) : go(page + 1))}
          >
            {nextLabel}
            {!last && <ArrowRight className="max-sm:hidden" />}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
