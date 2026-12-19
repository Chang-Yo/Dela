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
  return name.trim().replace(/^\/+/, '').normalize('NFKC').toLocaleLowerCase('en-US');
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
