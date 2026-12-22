import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fontSizeDefault,
  fontSizeMax,
  fontSizeMin,
  type ThemePreference,
  type ZoomPreference,
} from '../../modules/settings/contract';
import { settingsClient, useFontPreferences } from '../../modules/settings/view';

const themeStorageKey = 'dela.theme';
const fontSizeStorageKey = 'dela.font-size';
function clampFontSize(value: number): number {
  return Math.min(fontSizeMax, Math.max(fontSizeMin, Math.round(value)));
}

function initialTheme(): ThemePreference {
  const theme = localStorage.getItem(themeStorageKey);
  return theme === 'light' || theme === 'dark' ? theme : 'system';
}

function applyThemeClass(theme: ThemePreference): void {
  const dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.kynthosTheme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
}

function initialFontSize(): number {
  const stored = Number(localStorage.getItem(fontSizeStorageKey));
  if (Number.isFinite(stored) && stored > 0) return clampFontSize(stored);
  return fontSizeDefault;
}

if (typeof window !== 'undefined') applyThemeClass(initialTheme());

export function useAppearance() {
  const queryClient = useQueryClient();
  const { contentFont, codeFont, editorFontSize } = useFontPreferences();
  const enabled = Boolean(window.dela);
  const theme =
    useQuery({ queryKey: ['settings', 'theme'], queryFn: () => settingsClient.theme(), enabled })
      .data ?? initialTheme();
  const zoom =
    useQuery({ queryKey: ['settings', 'zoom'], queryFn: () => settingsClient.zoom(), enabled })
      .data ?? 1;
  const fontSize =
    useQuery({
      queryKey: ['settings', 'fontSize'],
      queryFn: () => settingsClient.fontSize(),
      enabled,
    }).data ?? initialFontSize();

  // 跟随系统时同时更新 Kynthos 主题和依赖根元素 class 的文档预览。
  useEffect(() => {
    applyThemeClass(theme);
    localStorage.setItem(themeStorageKey, theme);
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => applyThemeClass(theme);
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  // 浏览器预览没有主进程缩放，用 CSS zoom 降级；桌面端由主进程 setZoomFactor 生效。
  useEffect(() => {
    document.documentElement.style.fontSize = `${fontSize}px`;
    document.documentElement.style.setProperty(
      '--font-content',
      contentFont ? `${JSON.stringify(contentFont)}, var(--font-sans)` : '',
    );
    document.documentElement.style.setProperty(
      '--code-font',
      codeFont ? JSON.stringify(codeFont) : '',
    );
    document.documentElement.style.setProperty('--editor-font-size', `${editorFontSize}px`);
    localStorage.setItem(fontSizeStorageKey, String(fontSize));
    if (!window.dela) document.documentElement.style.zoom = String(zoom);
  }, [fontSize, zoom, contentFont, codeFont, editorFontSize]);

  // 浏览器预览没有主进程，直接写缓存；桌面端以主进程回写的规范值为准。
  const changeTheme = async (next: ThemePreference) => {
    queryClient.setQueryData(
      ['settings', 'theme'],
      window.dela ? await settingsClient.setTheme(next) : next,
    );
  };

  const changeZoom = async (next: ZoomPreference) => {
    queryClient.setQueryData(
      ['settings', 'zoom'],
      window.dela ? await settingsClient.setZoom(next) : next,
    );
  };

  const changeFontSize = async (next: number) => {
    queryClient.setQueryData(
      ['settings', 'fontSize'],
      window.dela ? await settingsClient.setFontSize(next) : clampFontSize(next),
    );
  };

  return { theme, zoom, fontSize, changeTheme, changeZoom, changeFontSize };
}
