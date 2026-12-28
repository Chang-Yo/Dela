import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ImagePlus } from 'lucide-react';
import {
  editorFontSizeMax,
  editorFontSizeMin,
  fontSizeMax,
  fontSizeMin,
  wallpaperMaxLength,
  wallpaperPresets,
  zoomLevels,
  type IconPreference,
  type ThemePreference,
  type Wallpaper,
  type ZoomPreference,
} from '../contract';
import { cn } from '../../../ui/lib/cn';
import { Input } from '../../../ui/input';
import { Stepper } from '../../../ui/stepper';
import blackLogo from '../../../../assets/Dela_black_bg.svg';
import whiteLogo from '../../../../assets/Dela_white_bg.svg';
import { SectionHeader } from './SectionHeader';
import { SettingRow } from './SettingRow';
import { SettingsGroup } from './SettingsGroup';
import { settingsClient, useFontPreferences, useWallpaper } from './client';
import { showToast } from '../../../ui/toast';
import { errorMessage } from '../../../core/protocol/contract';
import { Tooltip } from '../../../ui/tooltip';

const themes: Array<{ id: ThemePreference; label: string }> = [
  { id: 'light', label: '浅色' },
  { id: 'system', label: '跟随系统' },
  { id: 'dark', label: '深色' },
];

const icons: Array<{ id: IconPreference; label: string; src: string }> = [
  { id: 'white', label: '白底', src: whiteLogo },
  { id: 'black', label: '黑底', src: blackLogo },
];

const zoomLabel = (zoom: ZoomPreference) => `${Math.round(zoom * 100)}%`;

function AppearanceChoice({
  children,
  label,
  selected,
  ...props
}: ComponentProps<'button'> & { label: string; selected: boolean }) {
  return (
    <button
      aria-pressed={selected}
      className={cn(
        'relative grid min-w-0 content-start gap-2 rounded-card border p-2 transition-colors',
        selected ? 'border-ink' : 'border-line hover:border-line-strong',
      )}
      type="button"
      {...props}
    >
      {children}
      {selected && (
        <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-ink text-surface">
          <Check className="size-2.5" strokeWidth={2.5} />
        </span>
      )}
      <span className={cn('text-center text-xs', selected ? 'font-medium text-ink' : 'text-ink-3')}>
        {label}
      </span>
    </button>
  );
}

/** 主题卡片缩略图：靠 `theme-light` / `dark` 把卡片单独切到对应主题；「跟随系统」左右各半。 */
function ThemePreview({ mode }: { mode: ThemePreference }) {
  const bars = (
    <>
      <span className="h-2 w-[70%] rounded-full bg-ink" />
      <span className="h-2 w-[46%] rounded-full bg-accent" />
      <span className="h-2 w-[58%] rounded-full bg-ink-3" />
    </>
  );
  if (mode === 'system') {
    return (
      <div className="grid grid-cols-2 overflow-hidden rounded-control shadow-hairline">
        <div className="theme-light grid content-center gap-2 bg-surface px-3 py-4">{bars}</div>
        <div className="dark grid content-center gap-2 bg-surface px-3 py-4">{bars}</div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        'grid content-center gap-2 rounded-control bg-surface px-3 py-4 shadow-hairline',
        mode === 'dark' ? 'dark' : 'theme-light',
      )}
    >
      {bars}
    </div>
  );
}

function useOptionSave() {
  const [busy, setBusy] = useState(false);
  const save = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await operation();
    } catch (cause) {
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };
  return { busy, save };
}

const wallpaperLabels = {
  plain: '纯色',
  dawn: '晨曦',
  tide: '潮汐',
  grove: '林间',
  dusk: '暮色',
};
const wallpaperTypes = ['image/jpeg', 'image/png', 'image/webp'];

async function prepareWallpaper(file: File) {
  if (!wallpaperTypes.includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片。');
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('无法读取图片，请换一张重试。');
  });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理壁纸。');
    for (const edge of [2560, 1920, 1280]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL('image/webp', 0.88);
      if (src.length <= wallpaperMaxLength) return { src };
    }
    throw new Error('图片过大，请裁剪后重试。');
  } finally {
    bitmap.close();
  }
}

function WallpaperPicker() {
  const wallpaper = useWallpaper();
  const queryClient = useQueryClient();
  const custom = typeof wallpaper !== 'string';
  const customKey = ['settings', 'customWallpaper'];
  const { data: previous, isLoading } = useQuery({
    queryKey: customKey,
    queryFn: () => settingsClient.customWallpaper(),
    enabled: Boolean(window.dela) && !custom,
    networkMode: 'always',
    staleTime: Infinity,
  });
  const image = custom ? wallpaper : previous;
  const picker = useRef<HTMLInputElement>(null);
  const { busy, save } = useOptionSave();
  const select = (value: Wallpaper | File) => {
    if (value === wallpaper) return;
    void save(async () => {
      const next = value instanceof File ? await prepareWallpaper(value) : value;
      if (window.dela) await settingsClient.setWallpaper(next);
      const latest = typeof next === 'string' ? wallpaper : next;
      if (typeof latest !== 'string') queryClient.setQueryData(customKey, latest);
      queryClient.setQueryData(['settings', 'wallpaper'], next);
    });
  };
  return (
    <div className="@container grid gap-3 border-b border-line py-3.5" data-setting-id="wallpaper">
      <h3 className="text-sm font-medium text-ink">壁纸</h3>
      <div
        aria-label="壁纸"
        aria-busy={busy}
        className="grid grid-cols-3 gap-2 @xl:grid-cols-6"
        role="group"
      >
        {wallpaperPresets.map((id) => (
          <AppearanceChoice
            key={id}
            disabled={busy}
            label={wallpaperLabels[id]}
            onClick={() => select(id)}
            selected={wallpaper === id}
          >
            <span
              className="wallpaper-preview h-14 rounded-control bg-page shadow-hairline"
              data-wallpaper={id}
            />
          </AppearanceChoice>
        ))}
        <AppearanceChoice
          disabled={busy || isLoading}
          label={busy ? '导入中…' : custom ? '更换图片' : '自定义'}
          onClick={() => (image && !custom ? select(image) : picker.current?.click())}
          selected={custom}
          title={image && !custom ? '使用上次的自定义壁纸' : '选择本地 JPG、PNG 或 WebP 图片'}
        >
          {image ? (
            <img
              alt=""
              className="h-14 w-full rounded-control object-cover shadow-hairline"
              src={image.src}
            />
          ) : (
            <span className="grid h-14 place-items-center rounded-control border border-dashed border-line-strong text-ink-2">
              <ImagePlus className="size-5" />
            </span>
          )}
        </AppearanceChoice>
        <Input
          hidden
          className="hidden"
          type="file"
          ref={picker}
          accept={wallpaperTypes.join(',')}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) select(file);
          }}
        />
      </div>
    </div>
  );
}

function useFontInput(name: 'contentFont' | 'codeFont', family: string) {
  const queryClient = useQueryClient();
  const { busy, save } = useOptionSave();
  const [draft, setDraft] = useState<string | null>(null);
  const setFamily =
    name === 'contentFont' ? settingsClient.setContentFont : settingsClient.setCodeFont;
  return {
    autoComplete: 'off',
    className: 'w-48',
    disabled: busy,
    maxLength: 128,
    onBlur: () => {
      const next = draft?.trim();
      setDraft(null);
      if (next === undefined || next === family) return;
      void save(async () => {
        queryClient.setQueryData(['settings', name], window.dela ? await setFamily(next) : next);
      });
    },
    onChange: (event) => setDraft(event.target.value),
    onKeyDown: (event) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') event.currentTarget.blur();
      if (event.key === 'Escape') {
        event.preventDefault();
        setDraft(null);
      }
    },
    placeholder: '系统默认',
    spellCheck: false,
    value: draft ?? family,
  } satisfies ComponentProps<typeof Input>;
}

export function AppearanceSection({
  fontSize,
  footer,
  onFontSizeChange,
  onThemeChange,
  onZoomChange,
  theme,
  zoom,
}: {
  fontSize: number;
  footer?: ReactNode;
  onFontSizeChange: (size: number) => Promise<void>;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  onZoomChange: (zoom: ZoomPreference) => Promise<void>;
  theme: ThemePreference;
  zoom: ZoomPreference;
}) {
  const queryClient = useQueryClient();
  const icon =
    useQuery({
      queryKey: ['settings', 'icon'],
      queryFn: () => settingsClient.icon(),
      enabled: Boolean(window.dela),
    }).data ?? 'white';
  const themeSave = useOptionSave();
  const iconSave = useOptionSave();
  const zoomSave = useOptionSave();
  const fontSave = useOptionSave();
  const editorSizeSave = useOptionSave();
  const { contentFont, codeFont, editorFontSize } = useFontPreferences();
  const contentInput = useFontInput('contentFont', contentFont);
  const codeInput = useFontInput('codeFont', codeFont);

  const selectTheme = (next: ThemePreference) => {
    if (next === theme || themeSave.busy) return;
    void themeSave.save(() => onThemeChange(next));
  };

  // 浏览器预览没有 preload，只维护选择态；桌面端经主进程持久化。
  const selectIcon = (next: IconPreference) => {
    if (next === icon || iconSave.busy) return;
    void iconSave.save(async () => {
      queryClient.setQueryData(
        ['settings', 'icon'],
        window.dela ? await settingsClient.setIcon(next) : next,
      );
    });
  };

  const selectZoom = (next: ZoomPreference) => {
    if (next === zoom || zoomSave.busy) return;
    void zoomSave.save(() => onZoomChange(next));
  };

  const selectFontSize = (next: number) => {
    if (next === fontSize || fontSave.busy) return;
    void fontSave.save(() => onFontSizeChange(next));
  };

  const selectEditorSize = (next: number) => {
    if (next === editorFontSize) return;
    void editorSizeSave.save(async () => {
      queryClient.setQueryData(
        ['settings', 'editorFontSize'],
        window.dela ? await settingsClient.setEditorFontSize(next) : next,
      );
    });
  };

  return (
    <div className="grid gap-10">
      <SectionHeader title="外观" />
      <SettingsGroup>
        <div className="grid gap-3 border-b border-line py-3.5" data-setting-id="theme">
          <h3 className="text-sm font-medium text-ink">主题</h3>
          <div aria-label="主题" className="grid grid-cols-3 gap-2" role="group">
            {themes.map(({ id, label }) => (
              <AppearanceChoice
                disabled={themeSave.busy}
                key={id}
                label={label}
                onClick={() => selectTheme(id)}
                selected={theme === id}
              >
                <ThemePreview mode={id} />
              </AppearanceChoice>
            ))}
          </div>
        </div>
        <WallpaperPicker />
        <SettingRow settingId="zoom" title="页面缩放">
          <Stepper
            canDecrease={zoom > zoomLevels[0]}
            canIncrease={zoom < zoomLevels.at(-1)!}
            display={zoomLabel(zoom)}
            label="页面缩放"
            onStep={(delta) => {
              const next = zoomLevels[zoomLevels.indexOf(zoom) + delta];
              if (next) selectZoom(next);
            }}
          />
        </SettingRow>
        <SettingRow settingId="font-size" title="界面字号">
          <Stepper
            canDecrease={fontSize > fontSizeMin}
            canIncrease={fontSize < fontSizeMax}
            display={`${fontSize}px`}
            input={{
              min: fontSizeMin,
              max: fontSizeMax,
              unit: 'px',
              value: fontSize,
              onValueChange: selectFontSize,
            }}
            label="界面字号"
            onStep={(delta) => selectFontSize(fontSize + delta)}
          />
        </SettingRow>
        <SettingRow description="重启应用后生效。" settingId="icon" title="应用图标">
          <div aria-label="应用图标" className="flex flex-wrap items-center gap-2" role="group">
            {icons.map(({ id, label, src }) => (
              <Tooltip content={label} key={id}>
                <button
                  aria-label={label}
                  aria-pressed={icon === id}
                  className={cn(
                    'relative rounded-card border border-line p-2 transition-colors',
                    icon === id ? 'border-ink bg-hover' : 'border-line hover:bg-hover',
                  )}
                  disabled={iconSave.busy}
                  onClick={() => selectIcon(id)}
                  type="button"
                >
                  <img alt="" className="size-12 rounded-control border border-line" src={src} />
                  {icon === id ? (
                    <span className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-ink text-surface">
                      <Check className="size-2.5" strokeWidth={2.5} />
                    </span>
                  ) : null}
                </button>
              </Tooltip>
            ))}
          </div>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="字体与编辑器" description="输入本机字体名，留空恢复默认。">
        <SettingRow description="用于模型回复的正文。" settingId="content-font" title="回复字体">
          <Input aria-label="回复字体" {...contentInput} />
        </SettingRow>
        <SettingRow description="编辑器、代码块和终端共用。" settingId="code-font" title="代码字体">
          <Input aria-label="代码字体" {...codeInput} />
        </SettingRow>
        <SettingRow settingId="editor-font-size" title="编辑器字号">
          <Stepper
            canDecrease={editorFontSize > editorFontSizeMin}
            canIncrease={editorFontSize < editorFontSizeMax}
            display={`${editorFontSize}px`}
            input={{
              min: editorFontSizeMin,
              max: editorFontSizeMax,
              unit: 'px',
              value: editorFontSize,
              onValueChange: selectEditorSize,
            }}
            label="编辑器字号"
            onStep={(delta) => selectEditorSize(editorFontSize + delta)}
          />
        </SettingRow>
        <div className="settings-font-preview my-3.5 grid min-w-0 gap-2 rounded-control bg-surface px-3 py-2 text-ink">
          <p
            aria-label="回复预览"
            className="text-sm leading-7"
            style={{
              fontFamily: contentInput.value.trim()
                ? `${JSON.stringify(contentInput.value.trim())}, var(--font-sans)`
                : 'var(--font-sans)',
            }}
          >
            变量 score 的值是 100。
          </p>
          <code
            aria-label="编辑器预览"
            className="block overflow-x-auto font-mono whitespace-nowrap"
            style={{
              fontFamily: codeInput.value.trim()
                ? `${JSON.stringify(codeInput.value.trim())}, var(--font-mono)`
                : undefined,
              fontSize: editorFontSize,
            }}
          >
            <span style={{ color: 'var(--syntax-keyword)' }}>const</span> score ={' '}
            <span style={{ color: 'var(--syntax-constant)' }}>100</span>
          </code>
        </div>
      </SettingsGroup>
      {footer && <SettingsGroup>{footer}</SettingsGroup>}
    </div>
  );
}
