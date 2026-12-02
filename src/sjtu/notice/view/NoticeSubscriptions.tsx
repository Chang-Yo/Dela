import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Rss, Trash2 } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { CredentialRow } from '../../../modules/settings/view';
import { Button } from '../../../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../../ui/dialog';
import { ErrorText } from '../../../ui/error-text';
import { Field } from '../../../ui/field';
import { Input } from '../../../ui/input';
import { showToast } from '../../../ui/toast';
import type { NoticeFeed } from '../contract';
import { noticeClient, useNoticeFeeds } from './use-notice';

export function NoticeSubscriptions() {
  const [managing, setManaging] = useState(false);
  const feeds = useNoticeFeeds().data ?? [];
  return (
    <>
      <CredentialRow
        connected={feeds.length > 0}
        icon={Rss}
        name="院系通知订阅"
        settingId="notice"
        status={feeds.length > 0 ? `${feeds.length} 个来源` : '未订阅'}
      >
        <Button
          className="shrink-0"
          onClick={() => setManaging(true)}
          size="sm"
          variant="secondary"
        >
          管理
        </Button>
      </CredentialRow>
      {managing && <ManageDialog onClose={() => setManaging(false)} />}
    </>
  );
}

function ManageDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const feeds = useNoticeFeeds().data ?? [];
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const refresh = () => void client.invalidateQueries({ queryKey: ['notice', 'feeds'] });
  const add = useMutation({
    mutationFn: (value: string) => noticeClient.add(value),
    onSuccess: () => {
      setUrl('');
      setError('');
      refresh();
      showToast({ variant: 'success', title: '已添加通知来源' });
    },
    onError: (reason) => setError(errorMessage(reason)),
  });
  const remove = useMutation({
    mutationFn: (id: number) => noticeClient.remove(id),
    onSuccess: refresh,
    onError: (reason) =>
      showToast({ variant: 'error', title: '移除失败', description: errorMessage(reason) }),
  });
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !add.isPending) onClose();
      }}
    >
      <DialogContent>
        <DialogTitle>院系通知订阅</DialogTitle>
        <DialogDescription>
          粘贴院系或部处“通知公告”列表页的网址，Dela 会定期抓取新公告并汇入通知中心。
        </DialogDescription>
        <form action={() => add.mutate(url)} className="mt-4">
          <Field label="列表页网址">
            <div className="flex gap-2">
              <Input
                autoFocus
                disabled={add.isPending}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError('');
                }}
                placeholder="https://jwc.sjtu.edu.cn/index/mxxsdtz.htm"
                value={url}
              />
              <Button type="submit" disabled={add.isPending || url.trim().length === 0}>
                {add.isPending ? '验证中…' : '添加'}
              </Button>
            </div>
          </Field>
          {error && <ErrorText size="sm">{error}</ErrorText>}
        </form>
        <ul className="mt-5 flex flex-col gap-1">
          {feeds.length === 0 ? (
            <li className="py-6 text-center text-sm text-ink-3">还没有订阅任何通知来源。</li>
          ) : (
            feeds.map((feed) => (
              <FeedRow
                key={feed.id}
                feed={feed}
                onRemove={() => remove.mutate(feed.id)}
                removing={remove.isPending}
              />
            ))
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function FeedRow({
  feed,
  onRemove,
  removing,
}: {
  feed: NoticeFeed;
  onRemove: () => void;
  removing: boolean;
}) {
  return (
    <li className="flex items-center gap-2 rounded-control px-2 py-1.5 hover:bg-hover">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{feed.title}</span>
        <span className="block truncate text-xs text-ink-3">{new URL(feed.url).hostname}</span>
      </span>
      <Button
        aria-label={`移除“${feed.title}”`}
        disabled={removing}
        onClick={onRemove}
        size="icon-sm"
        title="移除"
        variant="ghost"
      >
        <Trash2 className="size-4" />
      </Button>
    </li>
  );
}
