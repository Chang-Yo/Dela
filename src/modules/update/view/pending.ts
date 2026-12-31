export const lastSeenKey = 'dela.release-notes.last-seen';

export const replayReleaseNotes =
  import.meta.env.DEV && import.meta.env.VITE_REPLAY_RELEASE_NOTES === '1';

export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return (left[i] ?? 0) - (right[i] ?? 0);
  return 0;
}

export function markReleaseNotesSeen(current: string) {
  if (!replayReleaseNotes) localStorage.setItem(lastSeenKey, current);
}

/** 仅在版本升级时触发更新弹窗 chunk 的按需加载；首次安装只记版本不弹。 */
export function hasPendingReleaseNotes(current: string): boolean {
  if (replayReleaseNotes) return true;
  const lastSeen = localStorage.getItem(lastSeenKey);
  if (lastSeen !== null && compareVersions(lastSeen, current) >= 0) return false;
  if (lastSeen === null) {
    markReleaseNotesSeen(current);
    return false;
  }
  return true;
}
