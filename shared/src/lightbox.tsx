import * as Viewer from '@ramka/react/lightbox';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@kynthos/ui/Dialog';
import { useRef, useState } from 'react';
import { create } from 'zustand';
import { Button } from '@kynthos/ui/Button';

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
  useLightboxStore.setState({ image: null });
}

function Notice({ children }: { children: string }) {
  return (
    <p role="status" className="rounded-card bg-surface p-3 text-ink">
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
  if (!image) return null;
  function onOpenChange(open: boolean) {
    if (!open) closeLightbox();
  }
  const content = (
    <Viewer.Content
      role="group"
      aria-label="原图与缩放控制"
      aria-modal={undefined}
      data-slot="lightbox"
      pullToClose={false}
      className="fixed inset-0 grid place-items-center overflow-hidden p-6 outline-none"
    >
      {image.src ? (
        <ImageSurface key={image.src} src={image.src} alt={image.alt} />
      ) : (
        <Notice>{image.failed ? '原图读取失败' : '正在读取原图…'}</Notice>
      )}
      <div className="absolute top-3 right-3 flex gap-1 rounded-card border border-line bg-surface/90 p-1 shadow-overlay backdrop-blur-md dark:bg-field/90">
        <Viewer.ZoomOut
          render={
            <Button
              className="text-ink-2 hover:text-ink"
              size="icon-md"
              variant="ghost"
              aria-label="缩小"
              title="缩小"
            />
          }
        >
          <ZoomOut />
        </Viewer.ZoomOut>
        <Viewer.ZoomIn
          render={
            <Button
              className="text-ink-2 hover:text-ink"
              size="icon-md"
              variant="ghost"
              aria-label="放大"
              title="放大"
            />
          }
        >
          <ZoomIn />
        </Viewer.ZoomIn>
        <Viewer.Close
          render={
            <Button
              className="text-ink-2 hover:text-ink"
              size="icon-md"
              variant="ghost"
              aria-label="关闭图片"
              title="关闭图片"
            />
          }
        >
          <X />
        </Viewer.Close>
      </div>
    </Viewer.Content>
  );
  // 弹层和焦点由 Kynthos 管理，Ramka 负责原图平移、滚轮及手势缩放。
  return (
    <Viewer.Root open onOpenChange={onOpenChange} viewTransition={false}>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent
          hasCloseButton={false}
          aria-describedby={undefined}
          className="fixed inset-0 h-full max-w-none overflow-hidden rounded-none border-0 bg-media/80 p-0 shadow-none"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!useLightboxStore.getState().image && image.opener?.isConnected)
              image.opener.focus({ preventScroll: true });
          }}
        >
          <DialogTitle className="sr-only">图片查看</DialogTitle>
          {content}
        </DialogContent>
      </Dialog>
    </Viewer.Root>
  );
}

export { Lightbox, openLightbox };
