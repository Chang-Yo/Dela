import { Fragment, type ReactElement } from 'react';
import { Folder, FolderOpen, Server } from 'lucide-react';
import type { RemoteConnection } from '../../../modules/remotes/contract';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../../../ui/hover-card';
import { remoteDestination } from './remote-connections';

export function ProjectHoverCard({
  project,
  connection,
  side = 'right',
  children,
}: {
  project?: WorkspaceEntry;
  connection?: RemoteConnection;
  side?: 'right' | 'bottom';
  children: ReactElement;
}) {
  if (!project) return children;
  const Icon = project.remoteId ? Server : Folder;
  const host = remoteDestination(connection);
  return (
    <HoverCard openDelay={350} closeDelay={150}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent
        align="start"
        side={side}
        sideOffset={side === 'right' ? 28 : 8}
        className="max-h-(--radix-hover-card-content-available-height) w-72 max-w-(--radix-hover-card-content-available-width) min-w-0 p-2.5 wrap-anywhere"
      >
        <div className="flex items-start gap-2">
          <Icon className="mt-0.5 size-4 shrink-0 text-ink-3" />
          <div className="grid gap-0.5">
            <span className="text-sm font-medium">{project.name}</span>
            {host && <span className="text-ink-2">{host}</span>}
          </div>
        </div>
        {project.path && (
          <div className="flex items-start gap-2 border-t border-line pt-1.5 text-ink-2">
            <FolderOpen className="size-4 shrink-0 text-ink-3" />
            <span className="whitespace-pre-wrap">
              {project.path.split(/(?<=[\\/])/).map((part, index) => (
                <Fragment key={index}>
                  {part}
                  <wbr />
                </Fragment>
              ))}
            </span>
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
