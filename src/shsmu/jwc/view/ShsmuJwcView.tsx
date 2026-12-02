import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, GraduationCap, RefreshCw } from 'lucide-react';
import type { Navigate } from '../../../app/module';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/button';
import { HtmlFrame } from '../../../ui/html-frame';
import { Spinner } from '../../../ui/spinner';
import { showToast } from '../../../ui/toast';
import { cn } from '../../../ui/lib/cn';
import { shsmuJwcContract } from '../contract';

const client = createClient(shsmuJwcContract, window.dela?.bridge);

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).format(new Date(value));
}

export function ShsmuJwcView({
  target,
  navigate,
}: {
  target: { url?: string };
  navigate: Navigate;
}) {
  if (!window.dela)
    return (
      <div className="grid h-full place-items-center p-6 text-center text-sm text-ink-3">
        交医教务通知仅在 Dela 桌面端阅读。
      </div>
    );
  return target.url ? (
    <ShsmuJwcNoticeView navigate={navigate} url={target.url} />
  ) : (
    <ShsmuJwcListView navigate={navigate} />
  );
}

function ShsmuJwcListView({ navigate }: { navigate: Navigate }) {
  const [manual, setManual] = useState(false);
  const query = useQuery({
    queryKey: ['shsmu-jwc', 'list'],
    queryFn: () => client.list(),
  });

  const refresh = async () => {
    setManual(true);
    try {
      await client.list({ refresh: true });
      await query.refetch();
    } catch (error) {
      showToast({ variant: 'error', title: '刷新通知失败', description: errorMessage(error) });
    } finally {
      setManual(false);
    }
  };

  return (
    <div className="mx-auto h-full w-full max-w-4xl overflow-y-auto px-6 py-6 max-md:px-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">交医教务通知</h1>
          <p className="mt-1 text-sm text-ink-3">上海交通大学医学院教务处 · 教务公告</p>
        </div>
        <Button
          aria-label="刷新通知"
          disabled={manual}
          onClick={() => void refresh()}
          size="icon-sm"
          variant="ghost"
        >
          <RefreshCw className={cn('size-4', manual && 'animate-spin')} />
        </Button>
      </header>
      {query.error ? (
        <div className="mt-6 text-sm text-danger">
          <p>{errorMessage(query.error)}</p>
          <Button className="mt-3" onClick={() => void query.refetch()} variant="outline">
            重试
          </Button>
        </div>
      ) : !query.data ? (
        <p className="mt-6 flex items-center gap-2 text-sm text-ink-3" role="status">
          <Spinner />
          正在读取通知…
        </p>
      ) : (
        <ul className="-mx-3 mt-4">
          {query.data.map((notice) => (
            <li key={notice.id}>
              <button
                className="group flex w-full items-start gap-3 rounded-control px-3 py-3 text-left outline-none transition-colors hover:bg-fill/50 focus-visible:outline-2 focus-visible:outline-accent"
                onClick={() => navigate({ page: 'shsmu-jwc', url: notice.url })}
                type="button"
              >
                <span className="mt-0.5 w-20 shrink-0 text-xs tabular-nums text-ink-3 max-sm:w-16">
                  {formatDate(notice.publishedAt)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-relaxed group-hover:underline group-hover:underline-offset-2">
                    {notice.title}
                  </span>
                  {notice.summary ? (
                    <span className="mt-1 line-clamp-2 block text-xs leading-relaxed text-ink-3">
                      {notice.summary}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ShsmuJwcNoticeView({ url, navigate }: { url: string; navigate: Navigate }) {
  const query = useQuery({
    queryKey: ['shsmu-jwc', 'notice', url],
    queryFn: () => client.notice({ url }),
  });
  const notice = query.data;
  return (
    <div className="mx-auto h-full w-full max-w-4xl overflow-y-auto px-6 py-6 max-md:px-4">
      <header>
        <div className="mb-3 flex items-center justify-between gap-3">
          <Button onClick={() => navigate({ page: 'shsmu-jwc' })} size="sm" variant="ghost">
            <ArrowLeft className="size-4" />
            返回通知
          </Button>
          {notice ? (
            <Button onClick={() => window.open(notice.url)} size="sm" variant="ghost">
              <ExternalLink className="size-4" />
              查看原文
            </Button>
          ) : null}
        </div>
        <h1 className="break-words text-xl font-semibold">{notice?.title ?? '正在读取…'}</h1>
        {notice ? (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-3">
            <GraduationCap className="size-3.5" />
            <span>交医教务处</span>
            <span aria-hidden="true">·</span>
            <span>{formatDate(notice.publishedAt)}</span>
          </p>
        ) : null}
      </header>
      {query.error ? (
        <div className="py-6 text-sm text-danger" role="alert">
          <p>{errorMessage(query.error)}</p>
          <Button className="mt-3" onClick={() => void query.refetch()} variant="outline">
            重试
          </Button>
        </div>
      ) : !notice ? (
        <p className="flex items-center gap-2 py-6 text-sm text-ink-3" role="status">
          <Spinner />
          正在读取通知…
        </p>
      ) : (
        <HtmlFrame
          baseUrl={notice.url}
          className="mt-5 overflow-hidden rounded-card bg-paper"
          html={notice.html}
          title="交医教务处通知正文"
        />
      )}
    </div>
  );
}
