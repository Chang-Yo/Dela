import { useQuery } from '@tanstack/react-query';
import { createClient } from '../../../core/protocol/contract';
import { editorFontSizeDefault, settingsContract } from '../contract';

// 快捷键与外观的 store 在模块加载时创建，node 环境的测试也会加载到这里。
const bridge = typeof window === 'undefined' ? undefined : window.dela?.bridge;

export const settingsClient = createClient(settingsContract, bridge);

export function useWallpaper() {
  return (
    useQuery({
      queryKey: ['settings', 'wallpaper'],
      queryFn: () => settingsClient.wallpaper(),
      enabled: Boolean(bridge),
      networkMode: 'always',
      staleTime: Infinity,
    }).data ?? 'plain'
  );
}

export function useFontPreferences() {
  const enabled = Boolean(bridge);
  const contentFont =
    useQuery({
      queryKey: ['settings', 'contentFont'],
      queryFn: () => settingsClient.contentFont(),
      enabled,
    }).data ?? '';
  const codeFont =
    useQuery({
      queryKey: ['settings', 'codeFont'],
      queryFn: () => settingsClient.codeFont(),
      enabled,
    }).data ?? '';
  const editorFontSize =
    useQuery({
      queryKey: ['settings', 'editorFontSize'],
      queryFn: () => settingsClient.editorFontSize(),
      enabled,
    }).data ?? editorFontSizeDefault;
  return { contentFont, codeFont, editorFontSize };
}
