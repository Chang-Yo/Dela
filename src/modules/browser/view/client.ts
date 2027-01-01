import type { MouseEvent } from 'react';
import { createClient, subscribe, type EventPayload } from '../../../core/protocol/contract';
import { browserContract } from '../contract';

const bridge = typeof window === 'undefined' ? undefined : window.dela?.bridge;

export const browserClient = createClient(browserContract, bridge);

export function openExternalLink(event: MouseEvent<HTMLAnchorElement>) {
  if (!window.dela) return;
  event.preventDefault();
  void browserClient.openExternal(event.currentTarget.href);
}

export function onBrowserEvent<K extends keyof (typeof browserContract)['events'] & string>(
  name: K,
  listener: (payload: EventPayload<typeof browserContract, K>) => void,
): () => void {
  return subscribe(browserContract, bridge, name, listener);
}

export const searchEngineQuery = {
  queryKey: ['browser', 'searchEngine'],
  queryFn: () => browserClient.searchEngine(),
  enabled: Boolean(bridge),
};
