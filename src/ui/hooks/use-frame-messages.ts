import { useEffect, useEffectEvent, type RefObject } from 'react';

type Entry = {
  frame: RefObject<HTMLIFrameElement | null>;
  handler: (event: MessageEvent) => void;
};

const subscribers = new Set<Entry>();
let listening = false;

function dispatch(event: MessageEvent) {
  for (const entry of subscribers) {
    if (entry.frame.current?.contentWindow === event.source) {
      entry.handler(event);
      return;
    }
  }
}

export function useFrameMessages(
  frameRef: RefObject<HTMLIFrameElement | null>,
  onMessage: (event: MessageEvent) => void,
) {
  const handle = useEffectEvent(onMessage);
  useEffect(() => {
    const entry: Entry = { frame: frameRef, handler: (event) => handle(event) };
    if (!listening) {
      window.addEventListener('message', dispatch);
      listening = true;
    }
    subscribers.add(entry);
    return () => {
      subscribers.delete(entry);
      if (subscribers.size === 0 && listening) {
        window.removeEventListener('message', dispatch);
        listening = false;
      }
    };
  }, [frameRef]);
}
