import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import type { ChatImage } from '../../../core/protocol/agent';
import { imageMimeOf } from '../../../core/protocol/files';
import { openLightbox } from '../../../ui/lightbox';
import { agentClient, chatClient } from './client';

async function readOriginalImageDataUrl(image: ChatImage): Promise<string> {
  const data = await chatClient.readOriginalImageBase64(image.id);
  return `data:${imageMimeOf(image.name) ?? 'image/png'};base64,${data}`;
}

// 图片按编号保存在会话媒体目录。标签只记录编号和显示名，恢复布局时再读取原图。
const imagePrefix = 'chat-image:';
function sourceImage(sourceId: string): ChatImage {
  const [, id, ...name] = sourceId.split(':');
  return { id: id ?? '', name: name.join(':') };
}

export const chatImageSource = {
  prefix: imagePrefix,
  key: ({ id, name }: ChatImage) => `source:${imagePrefix}${id}:${name.slice(-255)}`,
  title: (sourceId: string) => sourceImage(sourceId).name,
  async read(sourceId: string) {
    const image = sourceImage(sourceId);
    return {
      title: image.name,
      format: 'image' as const,
      previewUrl: await readOriginalImageDataUrl(image),
    };
  },
};

export function useImagePreview(id: string) {
  return useQuery({
    queryKey: ['chat', 'media', id],
    queryFn: () => agentClient['read-media-preview']({ id }),
    staleTime: Infinity,
  }).data;
}

export function MessageImage({
  image,
  number,
  onRemove,
}: {
  image: ChatImage;
  number: number;
  onRemove?: () => void;
}) {
  const url = useImagePreview(image.id);
  const label = `图 ${number}`;
  return (
    <div className="group relative shrink-0">
      <button
        type="button"
        title={image.name}
        aria-label={`${label} · ${image.name}`}
        onClick={() => openLightbox(() => readOriginalImageDataUrl(image), image.name)}
        className="relative grid size-16 place-items-center overflow-hidden rounded-control border border-line bg-inset enabled:cursor-zoom-in"
      >
        {url && <img alt="" className="size-full object-cover" src={url} />}
        <span className="absolute bottom-0 left-0 rounded-tr-control bg-surface px-1 text-xs text-ink">
          {label}
        </span>
      </button>
      {onRemove && (
        <button
          type="button"
          aria-label={`移除${label}`}
          onClick={onRemove}
          className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full border border-line bg-surface text-ink-3 opacity-0 transition-opacity duration-fast hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <X className="size-2.5" strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
}
