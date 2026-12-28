import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Bug, History, ImagePlus, Lightbulb, MessageSquareText, RefreshCw, X } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';
import { Collapsible, CollapsibleChevron } from '../../../ui/collapsible';
import { EmptyState } from '../../../ui/empty-state';
import { ErrorText } from '../../../ui/error-text';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { InfoTip } from '../../../ui/info-tip';
import { Input } from '../../../ui/input';
import { openLightbox } from '../../../ui/lightbox';
import { SegmentedControl } from '../../../ui/segmented-control';
import { Textarea } from '../../../ui/textarea';
import { showToast } from '../../../ui/toast';
import {
  feedbackTypes,
  screenshotMaxLength,
  type FeedbackInput,
  type FeedbackItem,
} from '../contract';
import { settingsClient } from './client';

const typeLabels = { bug: '故障', suggestion: '建议', other: '其他' };
const statusLabels = { pending: '待处理', processing: '处理中', resolved: '已处理' };
const statusTones = { pending: 'neutral', processing: 'accent', resolved: 'success' } as const;
const historyKey = ['settings', 'feedbackHistory'];
const interval = 15 * 60 * 1000;

async function refresh(client: QueryClient, includeResolved: boolean) {
  const updates = await settingsClient.refreshFeedback(includeResolved);
  const [first] = updates;
  if (first) {
    const replies = updates.filter((item) => item.newReply).length;
    const resolved = updates.every((item) => item.status === 'resolved');
    const processing = updates.every((item) => item.status === 'processing');
    const subject = updates.length === 1 ? `反馈 #${first.id}` : `${updates.length} 条反馈`;
    const status = resolved ? '已处理' : processing ? '处理中' : '有更新';
    showToast({
      variant: resolved ? 'success' : 'neutral',
      title: `${subject} ${status}`,
      description: replies
        ? updates.length === 1
          ? '开发者有新回复'
          : `${replies} 条反馈有新回复`
        : undefined,
    });
  }
  await client.invalidateQueries({ queryKey: historyKey });
  return updates;
}

export function useFeedbackUpdates() {
  const client = useQueryClient();
  useQuery({
    queryKey: ['settings', 'feedbackUpdates'],
    queryFn: () => refresh(client, false),
    enabled: Boolean(window.dela),
    staleTime: interval,
    refetchOnWindowFocus: true,
    refetchInterval: interval,
  });
}

function hasUnreadReply(item: FeedbackItem) {
  return Boolean(item.reply) && item.replyUpdatedAt > item.replyReadAt;
}

function Screenshots({
  images,
  onRemove,
}: {
  images: string[];
  onRemove?: (index: number) => void;
}) {
  if (!images.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((image, index) => (
        <div className="relative" key={index}>
          <Button
            variant="outline"
            className="size-16 overflow-hidden p-0"
            aria-label={`预览截图 ${index + 1}`}
            onClick={() => openLightbox(image, `截图 ${index + 1}`)}
          >
            <img className="size-full object-contain" src={image} alt={`截图 ${index + 1}`} />
          </Button>
          {onRemove && (
            <Button
              className="absolute top-0 right-0"
              size="icon-2xs"
              aria-label={`移除截图 ${index + 1}`}
              onClick={() => onRemove(index)}
            >
              <X />
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

function FeedbackImages({ id }: { id: number }) {
  const images = useQuery({
    queryKey: ['settings', 'feedbackImages', id],
    queryFn: () => settingsClient.feedbackImages(id),
    networkMode: 'always',
    gcTime: 0,
  });
  if (images.isError) return <ErrorText>截图读取失败</ErrorText>;
  return images.data && <Screenshots images={images.data} />;
}

function FeedbackRecord({ item }: { item: FeedbackItem }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const unread = hasUnreadReply(item);
  const markRead = useMutation({
    mutationFn: () =>
      settingsClient.readFeedbackReply({ id: item.id, replyUpdatedAt: item.replyUpdatedAt }),
    networkMode: 'always',
    onSuccess: () => client.invalidateQueries({ queryKey: historyKey }),
    onError: () => showToast({ variant: 'error', title: '未能保存已读状态' }),
  });
  return (
    <article className="min-w-0 overflow-hidden rounded-card border border-line text-sm">
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-3 text-left transition-colors duration-base hover:bg-hover focus-visible:-outline-offset-2"
        onClick={() => {
          setOpen(!open);
          if (unread) markRead.mutate();
        }}
      >
        <span className="shrink-0 font-medium tabular-nums">#{item.id}</span>
        <time
          className="mr-auto truncate text-xs tabular-nums text-ink-3"
          title={new Date(item.createdAt).toLocaleString()}
        >
          {new Date(item.createdAt).toLocaleDateString()}
        </time>
        {item.reply && (
          <span
            className="relative text-ink-3"
            role="img"
            aria-label={unread ? '未读回复' : '已回复'}
          >
            <MessageSquareText className="size-3.5" />
            {unread && (
              <span className="absolute -right-1 -top-1 size-2 rounded-full bg-accent ring-2 ring-surface" />
            )}
          </span>
        )}
        <Badge size="2xs" tone={statusTones[item.status]}>
          {statusLabels[item.status]}
        </Badge>
        <CollapsibleChevron className="size-4 text-ink-3" open={open} />
      </button>
      <Collapsible open={open}>
        <div className="grid min-w-0 gap-2 px-3 pb-3">
          <span className="text-xs text-ink-3">{typeLabels[item.type]}反馈</span>
          <p className="wrap-anywhere whitespace-pre-wrap leading-relaxed">{item.content}</p>
          <FeedbackImages id={item.id} />
        </div>
        {item.reply && (
          <div className="grid min-w-0 gap-2 border-t border-line bg-inset p-3">
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
              <span className="font-medium text-ink-2">开发者回复</span>
              <time className="text-ink-3">{new Date(item.replyUpdatedAt).toLocaleString()}</time>
            </div>
            <p className="wrap-anywhere whitespace-pre-wrap leading-relaxed">{item.reply}</p>
          </div>
        )}
      </Collapsible>
    </article>
  );
}

async function screenshot(file: File) {
  if (
    !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  )
    throw new Error('支持 10 MB 以内的 PNG、JPEG、WebP 和 GIF。');
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('图片读取失败。');
  });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理截图。');
    // 只从像素生成新文件。透明区域铺白，避免透明截图转成 JPEG 后出现黑底。
    for (const edge of [1600, 1280, 1024, 800, 640]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.83);
      if (url.length <= screenshotMaxLength) return url;
    }
    throw new Error('截图过大，请裁剪。');
  } finally {
    bitmap.close();
  }
}

export function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [history, setHistory] = useState(false);
  const records = useQuery({
    queryKey: historyKey,
    queryFn: () => settingsClient.feedbackHistory(),
    networkMode: 'always',
    enabled: Boolean(window.dela),
  });
  const update = useMutation({
    mutationFn: () => refresh(client, true),
    networkMode: 'always',
  });
  const [type, setType] = useState<FeedbackInput['type']>('bug');
  const [content, setContent] = useState('');
  const [contact, setContact] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const submit = useMutation({
    mutationFn: (input: FeedbackInput) => settingsClient.submitFeedback(input),
    networkMode: 'always',
    gcTime: 0,
    onSuccess: (id) => {
      showToast({ variant: 'success', title: `反馈 #${id} 已提交` });
      void client.invalidateQueries({ queryKey: historyKey });
      onClose();
    },
  });
  const addImages = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async (files: File[]) => {
      if (images.length + files.length > 5) throw new Error('最多 5 张截图。');
      const urls = [];
      for (const file of files) urls.push(await screenshot(file));
      return urls;
    },
    onSuccess: (urls) => setImages((current) => current.concat(urls)),
  });
  const busy = submit.isPending || addImages.isPending;
  const draft = { type, content: content.trim(), contact: contact.trim(), images };
  // 仅重试同一份内容时复用回执，避免响应丢失后重复提交。
  const last = submit.variables;
  const retry =
    last?.type === type &&
    last.content === draft.content &&
    last.contact === draft.contact &&
    last.images.length === images.length &&
    last.images.every((image, i) => image === images[i]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        size="lg"
        scroll
        className={history ? 'flex h-120 flex-col overflow-hidden' : undefined}
        aria-describedby={undefined}
        onPaste={(event) => {
          if (history || !event.clipboardData.files.length) return;
          event.preventDefault();
          if (!busy) addImages.mutate(Array.from(event.clipboardData.files));
        }}
      >
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{history ? '反馈记录' : '反馈建议'}</DialogTitle>
            {!history && (
              <InfoTip label="提交说明" side="bottom" align="start">
                附带 Dela 版本和系统类型。截图在本机和服务器保留 60 天，请遮挡隐私信息。
              </InfoTip>
            )}
          </div>
          <div className="flex items-center gap-2">
            {history && (
              <>
                <Tooltip content="刷新反馈记录">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="刷新反馈记录"
                    disabled={update.isPending}
                    onClick={() => update.mutate()}
                  >
                    <RefreshCw className={update.isPending ? 'animate-spin' : undefined} />
                  </Button>
                </Tooltip>
                <Button variant="ghost" size="sm" onClick={() => setHistory(false)}>
                  <MessageSquareText />
                  写反馈
                </Button>
              </>
            )}
            <DialogClose disabled={busy} />
          </div>
        </DialogHeader>
        {history ? (
          <div className="mt-5 grid min-h-0 flex-1 auto-rows-max content-start gap-2.5 overflow-y-auto">
            {update.isError && <ErrorText>刷新失败</ErrorText>}
            {records.isError && <ErrorText>记录读取失败</ErrorText>}
            {records.data?.length === 0 && (
              <EmptyState
                action={
                  <Button onClick={() => setHistory(false)} size="sm" variant="outline">
                    去提交反馈
                  </Button>
                }
                description="提交的问题或建议会记录在这里，方便查看处理进度。"
                icon={History}
                title="暂无反馈"
              />
            )}
            {records.data?.map((item) => (
              <FeedbackRecord key={item.id} item={item} />
            ))}
          </div>
        ) : (
          <form
            className="mt-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && draft.content)
                submit.mutate(retry ? last : { ...draft, receipt: crypto.randomUUID() });
            }}
          >
            <fieldset className="grid min-w-0 gap-4 text-sm" disabled={busy}>
              <SegmentedControl<FeedbackInput['type']>
                aria-label="反馈类型"
                options={feedbackTypes}
                labels={typeLabels}
                icons={{ bug: Bug, suggestion: Lightbulb, other: MessageSquareText }}
                value={type}
                onValueChange={setType}
              />
              <label className="grid gap-2">
                <span className="flex items-center justify-between font-medium">
                  反馈内容
                  <span className="text-xs font-normal tabular-nums text-ink-3">
                    {content.length} / 2000
                  </span>
                </span>
                <Textarea
                  required
                  maxLength={2000}
                  rows={5}
                  className="resize-y"
                  value={content}
                  placeholder="可直接粘贴截图"
                  onChange={(event) => setContent(event.target.value)}
                />
              </label>
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={images.length >= 5}
                    onClick={() => picker.current?.click()}
                  >
                    <ImagePlus />
                    {addImages.isPending ? '添加中…' : '添加截图'}
                  </Button>
                  <Input
                    hidden
                    type="file"
                    className="hidden"
                    ref={picker}
                    multiple
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      if (files.length) addImages.mutate(files);
                      event.target.value = '';
                    }}
                  />
                </div>
                {addImages.isError && <ErrorText>{errorMessage(addImages.error)}</ErrorText>}
                <Screenshots
                  images={images}
                  onRemove={(index) => setImages(images.filter((_, i) => i !== index))}
                />
              </div>
              <label className="grid gap-2">
                <span className="font-medium">
                  联系方式<span className="text-xs font-normal text-ink-3">（选填）</span>
                </span>
                <Input
                  maxLength={100}
                  value={contact}
                  onChange={(event) => setContact(event.target.value)}
                />
              </label>
            </fieldset>
            {retry && submit.isError && (
              <ErrorText className="mt-3">{errorMessage(submit.error)}</ErrorText>
            )}
            <DialogFooter className="items-center">
              <Button
                variant="ghost"
                size="sm"
                className="mr-auto"
                disabled={busy}
                onClick={() => setHistory(true)}
              >
                <History />
                反馈记录
                {records.data?.some(hasUnreadReply) && (
                  <span
                    className="size-2 rounded-full bg-accent"
                    role="img"
                    aria-label="有未读回复"
                  />
                )}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={onClose}>
                取消
              </Button>
              <Button type="submit" disabled={!draft.content || busy}>
                {submit.isPending ? '提交中…' : '提交'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
