import * as Viewer from '@ramka/react/lightbox';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useRef, useState } from 'react';
import { create } from 'zustand';
import { Button } from './button';
import { Tooltip } from './tooltip';

type ImageRequest = {
  src?: string;
  alt: string;
  failed?: boolean;
  opener: HTMLElement | null;
};

const useLightboxStore = create<{ image: ImageRequest | null }>(() => ({ image: null }));

function openLightbox(source: string | (() => Promise<string>), alt = '') {
  const image: ImageRequest = {
    alt,
    src: typeof source === 'string' ? source : undefined,
    opener: document.activeElement instanceof HTMLElement ? document.activeElement : null,
  };
  useLightboxStore.setState({ image });
  if (typeof source === 'function') {
    const settle = (result: Partial<ImageRequest>) => {
      if (useLightboxStore.getState().image === image)
        useLightboxStore.setState({ image: { ...image, ...result } });
    };
    void source().then(
      (src) => settle({ src }),
      () => settle({ failed: true }),
    );
  }
}

function closeLightbox() {
  const opener = useLightboxStore.getState().image?.opener;
  useLightboxStore.setState({ image: null });
  if (opener?.isConnected) opener.focus({ preventScroll: true });
}

function Notice({ children }: { children: string }) {
  return (
    <p role="status" className="floating-panel rounded-card bg-surface p-3 text-ink">
      {children}
    </p>
  );
}

function ImageSurface({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const zoomed = useRef(false);
  if (failed) return <Notice>图片加载失败</Notice>;
  return (
    <Viewer.Item aria-label={alt || '图片'} index={0} itemId="image" className="size-full">
      <Viewer.Zoom
        scrollToZoom
        onZoomChange={(zoom) => {
          zoomed.current = zoom > 1;
        }}
        onClick={(event) => {
          if (!zoomed.current && event.target instanceof Element && !event.target.closest('img'))
            closeLightbox();
        }}
      >
        <img
          alt={alt}
          src={src}
          draggable={false}
          onError={() => setFailed(true)}
          className="max-h-full max-w-full rounded-card object-contain shadow-overlay"
        />
      </Viewer.Zoom>
    </Viewer.Item>
  );
}

function Lightbox() {
  const image = useLightboxStore((state) => state.image);
  const opener = image?.opener;
  const inDialog = opener?.closest('[role="dialog"]');
  function onOpenChange(open: boolean) {
    if (!open) closeLightbox();
  }
  const content = (
    <Viewer.Content
      aria-label="图片查看"
      data-slot="lightbox"
      pullToClose={false}
      className="fixed inset-0 grid place-items-center overflow-hidden p-6 outline-none"
    >
      {inDialog && <Dialog.Title className="sr-only">图片查看</Dialog.Title>}
      {image &&
        (image.src ? (
          <ImageSurface key={image.src} src={image.src} alt={image.alt} />
        ) : (
          <Notice>{image.failed ? '原图读取失败' : '正在读取原图…'}</Notice>
        ))}
      <div className="floating-panel absolute top-3 right-3 flex gap-1 rounded-card bg-surface/90 p-1 shadow-overlay backdrop-blur-md dark:bg-field/90">
        <Tooltip content="缩小">
          <Viewer.ZoomOut
            render={
              <Button
                className="text-ink-2 hover:text-ink"
                size="icon-md"
                variant="ghost"
                aria-label="缩小"
              />
            }
          >
            <ZoomOut />
          </Viewer.ZoomOut>
        </Tooltip>
        <Tooltip content="放大">
          <Viewer.ZoomIn
            render={
              <Button
                className="text-ink-2 hover:text-ink"
                size="icon-md"
                variant="ghost"
                aria-label="放大"
              />
            }
          >
            <ZoomIn />
          </Viewer.ZoomIn>
        </Tooltip>
        <Tooltip content="关闭图片">
          <Viewer.Close
            render={
              <Button
                className="text-ink-2 hover:text-ink"
                size="icon-md"
                variant="ghost"
                aria-label="关闭图片"
              />
            }
          >
            <X />
          </Viewer.Close>
        </Tooltip>
      </div>
    </Viewer.Content>
  );
  // 从弹窗打开时，让 Radix 把鼠标、焦点和 Esc 交给最上层的图片查看器。
  return (
    <Viewer.Root open={image !== null} onOpenChange={onOpenChange} viewTransition={false}>
      <Viewer.Portal className="relative z-overlay">
        <Viewer.Backdrop className="fixed inset-0 bg-media/80" />
        {inDialog ? (
          <Dialog.Root open onOpenChange={onOpenChange}>
            <Dialog.Content
              asChild
              aria-describedby={undefined}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                opener?.focus({ preventScroll: true });
              }}
            >
              {content}
            </Dialog.Content>
          </Dialog.Root>
        ) : (
          content
        )}
      </Viewer.Portal>
    </Viewer.Root>
  );
}

export { Lightbox, openLightbox };
