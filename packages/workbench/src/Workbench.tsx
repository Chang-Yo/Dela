import { useStore } from 'zustand';
import { WorkbenchContext, type WorkbenchProps } from './host';
import { SplitNodeView } from './SplitNode';

export function Workbench(props: WorkbenchProps) {
  const ready = useStore(props.layout, (s) => s.ready);
  const root = useStore(props.layout, (s) => s.root);
  return (
    <WorkbenchContext.Provider value={props}>
      {ready && <SplitNodeView node={root} path={[]} />}
    </WorkbenchContext.Provider>
  );
}
