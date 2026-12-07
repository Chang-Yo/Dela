import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';

export function useMessageScroll(anchorKey: string, streaming: boolean, visible = true) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followBottom = useRef(false);
  const lineHeight = useRef(0);
  const lastScrollTop = useRef(0);
  const anchoredKey = useRef<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const onScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    if (!lineHeight.current) {
      const style = getComputedStyle(element);
      lineHeight.current = parseFloat(style.lineHeight) || parseFloat(style.fontSize);
    }
    const bottom =
      element.scrollHeight - element.scrollTop - element.clientHeight <= lineHeight.current;
    setAtBottom(bottom);
    if (bottom) followBottom.current = true;
    else if (element.scrollTop < lastScrollTop.current) followBottom.current = false;
    lastScrollTop.current = element.scrollTop;
  };
  const syncScroll = useEffectEvent(onScroll);
  useLayoutEffect(() => {
    if (!visible) return;
    const viewport = scrollRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    if (anchoredKey.current !== anchorKey) {
      anchoredKey.current = anchorKey;
      followBottom.current = streaming;
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'instant' });
    }
    const resize = () => {
      lineHeight.current = 0;
      if (followBottom.current) viewport.scrollTop = viewport.scrollHeight;
      syncScroll();
    };
    resize();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    observer.observe(content);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [anchorKey, streaming, visible]);
  return {
    scrollRef,
    contentRef,
    atBottom,
    onScroll,
    pauseFollowing: () => {
      followBottom.current = false;
    },
    scrollToBottom: () => {
      followBottom.current = true;
      const element = scrollRef.current;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      element?.scrollTo({ top: element.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
    },
  };
}
