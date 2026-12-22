import { FileText, MessageSquare } from 'lucide-react';
import { fileIconUrl } from '../../workspace/view';

export function ReferenceIcon({
  title,
  session,
  className,
}: {
  title: string;
  session: boolean;
  className: string;
}) {
  const url = session ? null : fileIconUrl(title);
  const Icon = session ? MessageSquare : FileText;
  return url ? (
    <img alt="" draggable={false} src={url} className={className} />
  ) : (
    <Icon aria-hidden className={className} />
  );
}
