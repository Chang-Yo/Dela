export function countAsciiAndNonAscii(text: string): { ascii: number; nonAscii: number } {
  let ascii = 0;
  let nonAscii = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++;
    else nonAscii++;
  }
  return { ascii, nonAscii };
}

export function estimateTextTokens(text: string): number {
  const { ascii, nonAscii } = countAsciiAndNonAscii(text);
  return Math.ceil(ascii / 4) + nonAscii;
}

export const estimateJsonTextTokens = (text: string) =>
  estimateTextTokens(JSON.stringify(text).slice(1, -1));

export function sliceTextTokens(
  text: string,
  budget: number,
  side: 'head' | 'tail',
  estimate = estimateTextTokens,
): string {
  if (budget <= 0) return '';
  const limit = budget * 4;
  if (text.length <= limit && estimate(text) <= budget) return text;
  const chars = Array.from(side === 'head' ? text.slice(0, limit) : text.slice(-limit));
  const slice = (count: number) =>
    (side === 'head' ? chars.slice(0, count) : chars.slice(chars.length - count)).join('');
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (estimate(slice(mid)) > budget) high = mid - 1;
    else low = mid;
  }
  return slice(low);
}

export function shortenJsonText(text: string, budget: number, estimate = estimateJsonTextTokens) {
  if (estimate(text) <= budget) return text;
  const gap = '\n…\n';
  const available = budget - estimate(gap);
  if (available < 0) return sliceTextTokens(text, budget, 'tail', estimate);
  const head = sliceTextTokens(text, Math.floor(available / 2), 'head', estimate);
  const tail = sliceTextTokens(text, available - estimate(head), 'tail', estimate);
  return head + gap + tail;
}

export function estimateSchemaTokens(tool: {
  name: string;
  description: string;
  parameters: unknown;
}): number {
  return estimateTextTokens(
    JSON.stringify({ name: tool.name, description: tool.description, schema: tool.parameters }),
  );
}

export function estimateCatalogTokens(text: string): number {
  const { ascii, nonAscii } = countAsciiAndNonAscii(text);
  return Math.ceil(ascii / 3) + nonAscii;
}

export function normalizeSkillKey(name: string): string {
  return name
    .normalize('NFKC')
    .trim()
    .replace(/^[\s/]+/, '')
    .toLocaleLowerCase('en-US')
    .normalize('NFKC');
}

export function collapseSingleLine(text: string, maxChars = 120): string {
  const line = text
    .trim()
    .split(/[\r\n]/, 1)[0]!
    .trimEnd()
    .replace(/\s+/g, ' ');
  const chars = Array.from(line);
  if (chars.length <= maxChars) return line;
  return maxChars > 0 ? chars.slice(0, maxChars - 1).join('') + '…' : '';
}
