import { useSyncExternalStore } from 'react';
import { shuiyuanFrame } from './shuiyuan-html';
import { HtmlFrame } from '../../../ui/html-frame';
import { shuiyuanTopicFromUrl } from '../contract';

function resolveDark(): boolean {
  const root = document.documentElement;
  if (root.classList.contains('dark')) return true;
  if (root.classList.contains('light')) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

const themeListeners = new Set<() => void>();
let darkSnapshot = false;
let themeObserver: MutationObserver | null = null;
let themeMedia: MediaQueryList | null = null;

function notifyTheme() {
  const next = resolveDark();
  if (next === darkSnapshot) return;
  darkSnapshot = next;
  for (const listener of themeListeners) listener();
}

function subscribeTheme(listener: () => void) {
  if (themeListeners.size === 0) {
    darkSnapshot = resolveDark();
    themeObserver = new MutationObserver(notifyTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
    themeMedia.addEventListener('change', notifyTheme);
  }
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
    if (themeListeners.size === 0) {
      themeObserver?.disconnect();
      themeObserver = null;
      themeMedia?.removeEventListener('change', notifyTheme);
      themeMedia = null;
    }
  };
}

function getDarkSnapshot() {
  if (themeListeners.size === 0) darkSnapshot = resolveDark();
  return darkSnapshot;
}

/** 全局共享单一主题观察器：避免水源长帖每个楼层各自挂一套 MutationObserver。 */
function useIsDarkTheme(): boolean {
  return useSyncExternalStore(subscribeTheme, getDarkSnapshot, () => false);
}

export function ShuiyuanHtmlBody({
  html,
  title = '帖子正文',
  onOpenTopic,
  initialHeight = 48,
  onHeightChange,
}: {
  html: string;
  title?: string;
  onOpenTopic?: (topicId: number, postNumber?: number) => void;
  initialHeight?: number;
  onHeightChange?: (height: number) => void;
}) {
  const dark = useIsDarkTheme();
  const openLink = (url: string) => {
    const topic = shuiyuanTopicFromUrl(url);
    if (topic && onOpenTopic) onOpenTopic(topic.topicId, topic.postNumber);
    else window.open(url);
  };
  return (
    <HtmlFrame
      {...shuiyuanFrame(dark)}
      className="bg-transparent"
      html={html}
      initialHeight={initialHeight}
      onHeightChange={onHeightChange}
      onLink={openLink}
      title={title}
    />
  );
}
