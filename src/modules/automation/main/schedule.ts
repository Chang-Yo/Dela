import type { Trigger } from '../contract';

export function nextOccurrence(trigger: Trigger, after: number): number | null {
  if (trigger.kind === 'notification') return null;
  if (trigger.kind === 'interval') return after + trigger.minutes * 60_000;

  const date = new Date(after);
  for (;;) {
    date.setHours(Math.floor(trigger.minuteOfDay / 60), trigger.minuteOfDay % 60, 0, 0);
    const day = date.getDay() || 7;
    const matches =
      trigger.kind === 'daily' ||
      (trigger.kind === 'weekdays' ? day <= 5 : trigger.days.includes(day));
    if (matches && date.getTime() > after) return date.getTime();
    date.setDate(date.getDate() + 1);
  }
}
