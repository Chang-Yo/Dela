import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';

export function useMessageScroll(anchorKey: string, followInitially = true, visible = true) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [followBottom, setFollowBottom] = useState(followInitially);
  const [atBottom, setAtBottom] = useState(true);
  const followContent = useEffectEvent((viewport: HTMLDivElement) => {
    if (followBottom) viewport.scrollTop = viewport.scrollHeight;
  });
  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    viewport?.scrollTo({ top: viewport.scrollHeight, behavior: 'instant' });
  }, [anchorKey]);
  useLayoutEffect(() => {
    if (!visible) return;
    const viewport = scrollRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    let lineHeight = 0;
    let lastScrollTop = viewport.scrollTop;
    const onScroll = () => {
      if (!lineHeight) {
        const style = getComputedStyle(viewport);
        lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize);
      }
      const bottom =
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= lineHeight;
      setAtBottom(bottom);
      if (bottom) setFollowBottom(true);
      else if (viewport.scrollTop < lastScrollTop) setFollowBottom(false);
      lastScrollTop = viewport.scrollTop;
    };
    const resize = () => {
      lineHeight = 0;
      followContent(viewport);
      onScroll();
    };
    viewport.addEventListener('scroll', onScroll, { passive: true });
    followContent(viewport);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    observer.observe(content);
    observer.observe(viewport);
    return () => {
      viewport.removeEventListener('scroll', onScroll);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [visible]);
  return {
    scrollRef,
    contentRef,
    atBottom,
    pauseFollowing: () => setFollowBottom(false),
    scrollToBottom: () => {
      setFollowBottom(true);
      const element = scrollRef.current;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      element?.scrollTo({ top: element.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
    },
  };
}
