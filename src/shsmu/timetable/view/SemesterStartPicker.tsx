import { useState } from 'react';
import { CalendarRange } from 'lucide-react';
import { errorMessage } from '../../../core/protocol/contract';
import { Calendar } from '../../../ui/calendar';
import { ErrorText } from '../../../ui/error-text';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover';
import { Spinner } from '../../../ui/spinner';
import { cn } from '../../../ui/lib/cn';
import { dateKey, formatMonthDay } from '../../../ui/lib/dates';
import { parseDateKey } from './timetable-format';

/** 保存后课表才按新的开学日期重算教学周。 */
export function SemesterStartPicker({
  value,
  onSave,
}: {
  value: string | null;
  onSave: (next: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = value;

  const save = async (next: string) => {
    setSaving(true);
    setError(null);
    try {
      await onSave(next);
      setOpen(false);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
      open={open}
    >
      <PopoverTrigger
        className={cn(
          'inline-flex items-center gap-1.5 rounded-control bg-fill px-2.5 text-xs font-medium text-ink outline-none transition-colors hover:bg-hover-strong focus-visible:ring-3 focus-visible:ring-accent-tint',
        )}
      >
        <CalendarRange className="size-3.5 text-ink-3" />
        {shown ? `开学 ${formatMonthDay(parseDateKey(shown))}` : '设置开学日期'}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <Calendar
          onValueChange={(date) => void save(dateKey(date))}
          value={shown ? parseDateKey(shown) : null}
        />
        {saving ? (
          <p className="flex items-center gap-2 px-1 pt-2 text-xs text-ink-3">
            <Spinner />
            保存中…
          </p>
        ) : null}
        {error ? <ErrorText className="px-1 pt-2">{error}</ErrorText> : null}
      </PopoverContent>
    </Popover>
  );
}
