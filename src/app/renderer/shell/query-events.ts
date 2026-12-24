// 快照直接写入同名查询；没有快照或查询带参数时，按需重读。
import type { QueryClient } from '@tanstack/react-query';
import type { Bridge } from '../../../core/protocol/contract';

export function connectQueryEvents(
  client: QueryClient,
  channels: readonly string[],
  bridge: Bridge,
): void {
  for (const channel of channels) {
    const queryKey = channel.split(':');
    bridge.subscribe(channel, (payload) => {
      void client.cancelQueries({ queryKey, exact: true });
      if (payload !== undefined) client.setQueryData(queryKey, payload);
      void client.invalidateQueries({
        queryKey,
        predicate: (query) => payload === undefined || query.queryKey.length > 2,
      });
    });
  }
}
