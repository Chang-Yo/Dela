import { expect, it } from 'vitest';
import { nextOccurrence } from '../main/schedule';

it('advances past the current slot and skips unselected days', () => {
  const friday = new Date(2026, 10, 27, 9, 7).getTime();
  const monday = new Date(2026, 10, 30, 9, 7).getTime();
  expect(nextOccurrence({ kind: 'weekdays', minuteOfDay: 547 }, friday)).toBe(monday);
  expect(nextOccurrence({ kind: 'weekly', days: [1, 5], minuteOfDay: 547 }, friday)).toBe(monday);
  expect(nextOccurrence({ kind: 'daily', minuteOfDay: 547 }, friday)).toBe(
    new Date(2026, 10, 28, 9, 7).getTime(),
  );
  expect(nextOccurrence({ kind: 'interval', minutes: 2 }, friday)).toBe(friday + 120_000);
});
