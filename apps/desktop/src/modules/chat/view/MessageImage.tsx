import { Thumbnail } from '@kynthos/ui/Thumbnail';
import { Button } from '@kynthos/ui/Button';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import type { ChatImage } from '@dela-agent/platform/protocol/agent';
import { imageMimeOf } from '@dela-agent/platform/protocol/files';
import { openLightbox } from '@dela-internal/components/lightbox';
import { agentClient, chatClient } from './client';

async function readOriginalImageDataUrl(image: ChatImage): Promise<string> {
  const data = await chatClient.readOriginalImageBase64(image.id);
  return `data:${imageMimeOf(image.name) ?? 'image/png'};base64,${data}`;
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
  const { data: url } = useQuery({
    queryKey: ['chat', 'media', image.id],
    queryFn: () => agentClient['read-media-preview']({ id: image.id }),
    staleTime: Infinity,
  });
  const label = `图 ${number}`;
  return (
    <div className="group relative grid shrink-0">
      <Thumbnail
        src={url ?? undefined}
        title={image.name}
        label={`${label} · ${image.name}`}
        onClick={() => openLightbox(() => readOriginalImageDataUrl(image), image.name)}
        className="*:enabled:cursor-zoom-in"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-0 left-0 rounded-tr-control rounded-bl-control bg-surface px-1 text-xs text-ink"
      >
        {label}
      </span>
      {onRemove && (
        <Button
          size="icon-2xs"
          variant="outline"
          aria-label={`移除${label}`}
          onClick={onRemove}
          className="absolute -right-1.5 -top-1.5 size-4 rounded-full text-ink-3 opacity-0 transition-opacity duration-fast hover:text-ink group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <X className="size-2.5" strokeWidth={2.2} />
        </Button>
      )}
    </div>
  );
}
