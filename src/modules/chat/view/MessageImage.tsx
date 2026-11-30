import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import type { ChatImage } from '../../../core/protocol/agent';
import { Button } from '../../../ui/button';
import { openLightbox } from '../../../ui/lightbox';
import { agentClient } from './client';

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
    <div className="relative shrink-0">
      <button
        type="button"
        disabled={!url}
        title={image.name}
        aria-label={`${label} · ${image.name}`}
        onClick={() => url && openLightbox(url, image.name)}
        className="relative grid size-16 place-items-center overflow-hidden rounded-control border border-line bg-inset enabled:cursor-zoom-in"
      >
        {url && <img alt="" className="size-full object-cover" src={url} />}
        <span className="absolute bottom-0 left-0 rounded-tr-control bg-surface px-1 text-xs text-ink">
          {label}
        </span>
      </button>
      {onRemove && (
        <Button
          variant="secondary"
          size="icon-xs"
          className="absolute right-0 top-0"
          aria-label={`移除${label}`}
          onClick={onRemove}
        >
          <X />
        </Button>
      )}
    </div>
  );
}
