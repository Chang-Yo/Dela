// 只搜本机已有的数据：每个来源自己写查询，这里按注册顺序分组汇总。
import { SEARCH_LIMIT, type SearchGroup, type SearchHit, type SearchIcon } from '../contract';

export interface SearchProvider {
  id: string;
  label: string;
  icon: SearchIcon;
  search(query: string, limit: number): SearchHit[] | Promise<SearchHit[]>;
}

const providers = new Set<SearchProvider>();
export function registerSearchProvider(provider: SearchProvider, signal?: AbortSignal): void {
  providers.add(provider);
  signal?.addEventListener('abort', () => providers.delete(provider), { once: true });
}
export async function querySearch(query: string): Promise<SearchGroup[]> {
  const groups = await Promise.all(
    [...providers].map(async (provider) => {
      const { id, label, icon, search } = provider;
      const hits = await search(query, SEARCH_LIMIT);
      return providers.has(provider) && hits.length
        ? [{ id, label, icon, truncated: hits.length >= SEARCH_LIMIT, hits }]
        : [];
    }),
  );
  return groups.flat();
}

/** SQLite LIKE 的字面量匹配：转义通配符，配合 `ESCAPE '!'` 使用。 */
export function likePattern(query: string): string {
  return `%${query.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_')}%`;
}
