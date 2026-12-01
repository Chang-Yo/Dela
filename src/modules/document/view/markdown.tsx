import 'katex/dist/katex.min.css';
import type { ComponentProps } from 'react';
import { code } from '@streamdown/code';
import { createMathPlugin } from '@streamdown/math';
import type { MermaidConfig } from '@streamdown/mermaid';
import { Streamdown, defaultTranslations, type DiagramPlugin } from 'streamdown';
import { mermaidConfig, renderMermaid } from './mermaid';

const mermaid: DiagramPlugin = {
  name: 'mermaid',
  type: 'diagram',
  language: 'mermaid',
  getMermaid: (config?: MermaidConfig) => ({
    initialize: () => {},
    render: (id, chart) => renderMermaid(id, chart, config),
  }),
};
const plugins = { code, math: createMathPlugin({ singleDollarTextMath: true }), mermaid };
const translations = {
  ...defaultTranslations,
  copyCode: '复制代码',
  copied: '已复制',
  viewFullscreen: '全屏查看',
  exitFullscreen: '退出全屏',
  zoomIn: '放大',
  zoomOut: '缩小',
  resetView: '重置视图',
};

export function Markdown({ mode = 'static', ...props }: ComponentProps<typeof Streamdown>) {
  return (
    <Streamdown
      mode={mode}
      plugins={plugins}
      controls={false}
      codeBlockMaxHeight={0}
      mermaid={{ config: mermaidConfig() }}
      translations={translations}
      skipHtml
      {...props}
    />
  );
}
