import { CircleArrowUp } from 'lucide-react';
import { useUpdateState, updateView } from './update';
import { Button } from '../../../ui/button';
import { Tooltip } from '../../../ui/tooltip';

export function UpdateBadge({ onOpen }: { onOpen: () => void }) {
  const pending = useUpdateState(({ snapshot }) => snapshot && updateView(snapshot).pending);
  if (!pending) return null;

  return (
    <Tooltip content="软件更新">
      <Button
        variant="ghost"
        size="icon-sm"
        className="[-webkit-app-region:no-drag] ml-2 text-success hover:text-success"
        aria-label="软件更新"
        onClick={onOpen}
      >
        <CircleArrowUp strokeWidth={1.8} />
      </Button>
    </Tooltip>
  );
}
