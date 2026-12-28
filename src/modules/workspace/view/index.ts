// 标签与工作台不在这里，仍在外壳（renderer/workbench）。
export { fileIconUrl } from './file-icons';
export {
  Explorer,
  explorerFileDragType,
  type ExplorerCommand,
  type ExplorerItem,
  type ExplorerPending,
} from './explorer';
export { onWorkspaceEvent, workspaceClient } from './client';
export { useWorkspaceStore } from './store';

export function localPathsOf(files: File[]): string[] {
  return files.map((file) => window.dela?.pathForFile(file) ?? '').filter(Boolean);
}

/** 同名文件只显示足够区分它们的最短一段目录。 */
export function distinguishingFolder(path: string, otherPaths: string[]) {
  if (!otherPaths.length) return '';
  const parts = path.split(/[\\/]/).slice(0, -1);
  const others = otherPaths.map((other) => other.split(/[\\/]/).slice(0, -1));
  for (let count = 1; count < parts.length; count++) {
    const suffix = parts.slice(-count).join('/');
    if (!others.some((other) => other.slice(-count).join('/') === suffix)) return suffix;
  }
  return parts.join('/');
}
