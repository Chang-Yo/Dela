import { useSyncExternalStore } from 'react';

export function rootFontSize(): number {
  const size = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) ? size : 16;
}

const listeners = new Set<() => void>();
let currentSize = 16;
let observer: MutationObserver | null = null;

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    currentSize = rootFontSize();
    observer = new MutationObserver(() => {
      const next = rootFontSize();
      if (next === currentSize) return;
      currentSize = next;
      for (const notify of listeners) notify();
    });
    observer.observe(document.documentElement, { attributeFilter: ['style'] });
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}

function snapshot() {
  if (listeners.size === 0) currentSize = rootFontSize();
  return currentSize;
}

/** 沙箱 iframe 是独立文档，rem 不继承外层根字号：全局共享单一观察器同步根字号。 */
export function useRootFontSize(): number {
  return useSyncExternalStore(subscribe, snapshot, () => 16);
}
