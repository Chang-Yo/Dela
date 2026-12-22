import { useState } from 'react';

/** 持久化的面板宽度：拖动中只改本地值，拖动结束或键盘调整时才调用 commit。 */
export function useResizableWidth(stored: number, commit: (width: number) => void) {
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);
  return {
    width: dragWidth ?? stored,
    resizing,
    onValueChange: (width: number) => (resizing ? setDragWidth(width) : commit(width)),
    onResizingChange: (next: boolean) => {
      setResizing(next);
      if (!next && dragWidth !== null) {
        commit(dragWidth);
        setDragWidth(null);
      }
    },
  };
}
