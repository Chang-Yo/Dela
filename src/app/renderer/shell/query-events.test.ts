import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { connectQueryEvents } from './query-events';

it('空推送使正在显示的无参数查询重读，完整快照直接覆盖查询', async () => {
  const client = new QueryClient();
  const queryKey = ['library', 'files'];
  const queryFn = vi.fn(async () => ['新版']);
  client.setQueryData(queryKey, ['旧版']);
  const observer = new QueryObserver(client, { queryKey, queryFn, staleTime: 30_000 });
  const stop = observer.subscribe(() => {});
  let publish!: (payload: unknown) => void;
  connectQueryEvents(client, ['library:files'], {
    queryEvents: ['library:files'],
    invoke: vi.fn(),
    subscribe: (_, listener) => {
      publish = listener;
      return () => {};
    },
  });

  try {
    publish(undefined);
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(['新版']));
    publish(['快照']);
    expect(observer.getCurrentResult().data).toEqual(['快照']);
    expect(queryFn).toHaveBeenCalledOnce();
  } finally {
    stop();
    client.clear();
  }
});
