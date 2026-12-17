import { useState } from 'react';
import type { LayoutNode } from '../../../modules/workspace/contract';
import { Resizable } from '../../../ui/resizable';
import { useRootFontSize } from '../../../ui/hooks/root-font-size';
import { cn } from '../../../ui/lib/cn';
import { useWorkbenchLayout } from './layout-store';
import { TabGroup } from './TabGroup';

// 单组宽度下限 240，避免正文被挤成窄条。
const GROUP_MIN_WIDTH = 240;

interface SplitNodeProps {
  node: LayoutNode;
  path: number[];
  onNewChat: () => void;
}

export function SplitNodeView({ node, path, onNewChat }: SplitNodeProps) {
  const setRatio = useWorkbenchLayout((s) => s.setRatio);
  const [dimension, setDimension] = useState(0);
  const fontSize = useRootFontSize();
  const vertical = node.type === 'split' && node.orientation === 'vertical';

  const observeSize = (element: HTMLDivElement) => {
    const update = () => {
      const rect = element.getBoundingClientRect();
      setDimension(vertical ? rect.width : rect.height);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  };

  if (node.type === 'group') return <TabGroup group={node} onNewChat={onNewChat} />;
  // 11rem 为两级工具栏、状态栏、编辑器留白和约两行正文留出空间。
  const minimum = Math.min(vertical ? GROUP_MIN_WIDTH : 11 * fontSize, Math.max(1, dimension / 2));
  const maximum = Math.max(minimum, dimension - minimum);
  const value = Math.min(maximum, Math.max(minimum, dimension * node.ratio));
  const ratio = dimension > 0 ? value / dimension : node.ratio;

  return (
    <div
      ref={observeSize}
      className={cn(
        'flex min-h-0 min-w-0 flex-1 overflow-hidden',
        vertical ? 'flex-row' : 'flex-col',
      )}
    >
      <div
        className="flex min-h-0 min-w-0 flex-col overflow-hidden"
        style={{ flex: `${ratio} 1 0%` }}
      >
        <SplitNodeView node={node.children[0]!} path={[...path, 0]} onNewChat={onNewChat} />
      </div>
      <Resizable
        label="调整分屏比例"
        orientation={node.orientation}
        value={value}
        min={minimum}
        max={maximum}
        defaultValue={dimension / 2}
        onValueChange={(next) => {
          if (dimension > 0) setRatio(path, next / dimension);
        }}
        className="border-line/60"
      />
      {node.children.slice(1).map((child, index) => (
        <div
          key={child.type === 'group' ? child.id : `split-${path.join('.')}-${index + 1}`}
          className="flex min-h-0 min-w-0 flex-col overflow-hidden"
          style={{ flex: `${(1 - ratio) / (node.children.length - 1)} 1 0%` }}
        >
          <SplitNodeView node={child} path={[...path, index + 1]} onNewChat={onNewChat} />
        </div>
      ))}
    </div>
  );
}
