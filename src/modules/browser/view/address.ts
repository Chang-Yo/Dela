import { searchEngines, type SearchEngine } from '../contract';

const localHost = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:]+\])(?::\d+)?(?:[/?#]|$)/i;
const domain = /^(?:[\p{L}\d-]+\.)+(?:\p{L}{2,}|xn--[\da-z-]+)(?::\d+)?(?:[/?#]|$)/iu;

/** 地址栏同时是搜索框：像网址的直接打开，其余交给所选搜索引擎。 */
export function addressToUrl(input: string, engine: SearchEngine): string {
  const text = input.trim();
  if (!/\s/.test(text)) {
    const candidate = /^https?:\/\//i.test(text)
      ? text
      : localHost.test(text)
        ? `http://${text}`
        : domain.test(text)
          ? `https://${text}`
          : null;
    if (candidate && URL.canParse(candidate)) return new URL(candidate).href;
  }
  return searchEngines[engine].url + encodeURIComponent(text);
}
