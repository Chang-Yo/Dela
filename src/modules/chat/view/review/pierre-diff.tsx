// @pierre/diffs 的薄封装：明暗跟随应用根元素的 .dark，映射设计系统 token，支持统一/分栏与上下文展开。
import { useSyncExternalStore, type CSSProperties } from 'react';
import { parseDiffFromFile } from '@pierre/diffs';
import { File, FileDiff, PatchDiff, Virtualizer } from '@pierre/diffs/react';
import { ToolCard } from '../../../../ui/agent/tool-card';
import { ReviewFileIcon } from './view-utils';

export type DiffViewStyle = 'unified' | 'split';

const tokenStyle = {
  '--diffs-font-family': 'var(--font-mono)',
  '--diffs-header-font-family': 'var(--font-sans)',
  '--diffs-font-size': 'var(--text-xs)',
  '--diffs-line-height': 'calc(var(--spacing) * 5)',
  '--diffs-addition-color-override': 'var(--success)',
  '--diffs-deletion-color-override': 'var(--danger)',
  '--diffs-bg-addition-override': 'var(--success-tint)',
  '--diffs-bg-deletion-override': 'var(--danger-tint)',
  '--diffs-bg-addition-emphasis-override': 'color-mix(in srgb, var(--success) 28%, transparent)',
  '--diffs-bg-deletion-emphasis-override': 'color-mix(in srgb, var(--danger) 28%, transparent)',
  '--diffs-fg-number-override': 'var(--ink-3)',
} as CSSProperties;

const reviewTokenStyle = {
  '--diffs-font-family': 'var(--font-mono)',
  '--diffs-header-font-family': 'var(--font-sans)',
  '--diffs-font-size': 'var(--text-sm)',
  '--diffs-line-height': 'calc(var(--spacing) * 6)',
  '--diffs-bg': 'transparent',
  '--diffs-light-bg': 'transparent',
  '--diffs-dark-bg': 'transparent',
  '--diffs-bg-context-override': 'transparent',
  '--diffs-bg-context-gutter-override': 'transparent',
  '--diffs-bg-buffer-override': 'var(--hover-strong)',
  '--diffs-bg-separator-override': 'var(--hover-strong)',
  '--diffs-gap-style': '2px solid transparent',
  '--diffs-addition-color-override': 'var(--success)',
  '--diffs-deletion-color-override': 'var(--danger)',
  '--diffs-bg-addition-emphasis-override': 'color-mix(in srgb, var(--success) 28%, transparent)',
  '--diffs-bg-deletion-emphasis-override': 'color-mix(in srgb, var(--danger) 28%, transparent)',
  '--diffs-fg-number-override': 'var(--ink-3)',
} as CSSProperties;

const reviewUnsafeCSS =
  "[data-diff-type='split'] [data-additions] [data-gutter] { border-left: 1px solid var(--line); } [data-expand-line] { color: var(--surface); }";

const baseOptions = {
  diffStyle: 'unified',
  diffIndicators: 'bars',
  hunkSeparators: 'line-info',
  lineDiffType: 'word',
  disableFileHeader: true,
  theme: { light: 'github-light', dark: 'github-dark' },
} as const;

function subscribeRootClass(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

function useAppThemeType() {
  return useSyncExternalStore(subscribeRootClass, () =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  );
}

const normalizeEol = (text: string) => text.replaceAll('\r\n', '\n');
// edit 的文本片段多半不带结尾换行，补齐后末行不会被判成改动。
const withFinalNewline = (text: string) => (text && !text.endsWith('\n') ? `${text}\n` : text);

export function PatchDiffView({
  patch,
  diffStyle = 'unified',
}: {
  patch: string;
  diffStyle?: DiffViewStyle;
}) {
  const themeType = useAppThemeType();
  return (
    <PatchDiff
      options={{
        ...baseOptions,
        diffStyle,
        overflow: 'wrap',
        themeType,
        unsafeCSS: reviewUnsafeCSS,
      }}
      patch={patch}
      style={reviewTokenStyle}
    />
  );
}

/** 审阅用 diff：拥有完整前后文本时用 FileDiff 以支持点击「+N more lines」展开上下文，否则回退 PatchDiff。 */
export function ReviewDiffView({
  path,
  oldPath,
  before,
  after,
  patch,
  diffStyle = 'unified',
}: {
  path: string;
  oldPath?: string;
  before: string | null;
  after: string | null;
  patch: string | null;
  diffStyle?: DiffViewStyle;
}) {
  const themeType = useAppThemeType();
  const hasFullText = before !== null || after !== null;
  if (hasFullText) {
    const oldText = normalizeEol(before ?? '');
    const newText = normalizeEol(after ?? '');
    if (oldText !== newText) {
      const fileDiff = parseDiffFromFile(
        { name: oldPath ?? path, contents: withFinalNewline(oldText) },
        { name: path, contents: withFinalNewline(newText) },
      );
      if (fileDiff.hunks.length > 0) {
        return (
          <FileDiff
            fileDiff={fileDiff}
            options={{
              ...baseOptions,
              diffStyle,
              overflow: 'wrap',
              themeType,
              unsafeCSS: reviewUnsafeCSS,
            }}
            style={reviewTokenStyle}
          />
        );
      }
    }
  }
  if (patch) return <PatchDiffView diffStyle={diffStyle} patch={patch} />;
  return null;
}

/** 大 diff 的滚动容器：Pierre 只渲染视口附近的行，滚动由它自己的容器承担。 */
export function DiffScroller({ children }: { children: React.ReactNode }) {
  return <Virtualizer className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</Virtualizer>;
}

/** 工具卡片里的 read/write：与 edit 同一套 Shiki 主题，按文件名识别语言，复制的是原文。
 * Pierre 的 File 不能指定起始行号，从中间读起时在标题旁注明。 */
export function CodeFileCard({
  path,
  content,
  failed,
  startLine,
}: {
  path: string;
  content: string;
  failed: boolean;
  startLine?: number;
}) {
  const themeType = useAppThemeType();
  return (
    <ToolCard
      bodyClassName="max-h-80 overflow-y-auto"
      copyText={content}
      failed={failed}
      icon={<ReviewFileIcon className="size-3.5" path={path} />}
      meta={startLine && `第 ${startLine} 行起`}
      title={path}
      titleIsPath
    >
      <File
        className="bg-surface"
        file={{ name: path, contents: withFinalNewline(content) }}
        options={{ disableFileHeader: true, overflow: 'wrap', theme: baseOptions.theme, themeType }}
        style={tokenStyle}
      />
    </ToolCard>
  );
}

export function EditDiffCard({
  path,
  oldText,
  newText,
  failed,
}: {
  path: string;
  oldText: string;
  newText: string;
  failed: boolean;
}) {
  const themeType = useAppThemeType();
  const fileDiff = parseDiffFromFile(
    { name: path, contents: withFinalNewline(oldText) },
    { name: path, contents: withFinalNewline(newText) },
  );
  const added = fileDiff.hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0);
  const deleted = fileDiff.hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0);
  return (
    <ToolCard
      bodyClassName="max-h-80 overflow-y-auto"
      failed={failed}
      icon={<ReviewFileIcon className="size-3.5" path={path} />}
      stats={{ added, deleted }}
      title={path}
      titleIsPath
    >
      <FileDiff
        className="bg-surface"
        fileDiff={fileDiff}
        options={{ ...baseOptions, overflow: 'wrap', themeType }}
        style={tokenStyle}
      />
    </ToolCard>
  );
}
