/** document:{entryId}（文件）或 document:source:{sourceId}（模块资料）。 */
export type DocumentTarget = { entryId: string } | { sourceId: string };

export function parseDocumentTabId(tabId: string): DocumentTarget | null {
  if (!tabId.startsWith('document:')) return null;
  const payload = tabId.slice('document:'.length);
  if (payload.startsWith('source:')) {
    const sourceId = payload.slice('source:'.length);
    return sourceId ? { sourceId } : null;
  }
  return payload ? { entryId: payload } : null;
}
