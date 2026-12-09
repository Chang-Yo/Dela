import { classPeriods, type TimetableLesson } from '../contract';

export function lessonOccurrences(
  lessons: readonly TimetableLesson[],
  semesterStart: string | null,
  startAt: string,
  endAt: string,
) {
  const warnings: string[] = [];
  const items: {
    source: 'course';
    lessonId: number;
    title: string;
    startAt: string;
    endAt: string;
    location: string | null;
  }[] = [];
  if (!semesterStart)
    return {
      items,
      warnings: ['Missing term start date.'],
    };
  const date = new Date(`${semesterStart}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== semesterStart)
    return { items, warnings: ['Invalid term start date.'] };
  const day = 86400000;
  const monday = date.getTime() - ((date.getUTCDay() + 6) % 7) * day - 8 * 3600000;
  const rangeStart = Date.parse(startAt),
    rangeEnd = Date.parse(endAt);
  for (const lesson of lessons) {
    const start = classPeriods[lesson.startPeriod - 1]?.[0];
    const end = classPeriods[lesson.endPeriod - 1]?.[1];
    if (
      !lesson.weekNumbers.length ||
      start === undefined ||
      end === undefined ||
      end <= start ||
      lesson.weekday < 1 ||
      lesson.weekday > 7
    ) {
      warnings.push(`${lesson.courseName}: Omitted due to invalid weeks or periods.`);
      continue;
    }
    for (const week of lesson.weekNumbers) {
      const base = monday + ((week - 1) * 7 + lesson.weekday - 1) * day;
      const begin = base + start * 60000,
        finish = base + end * 60000;
      if (finish > rangeStart && begin < rangeEnd)
        items.push({
          source: 'course',
          lessonId: lesson.id,
          title: lesson.courseName,
          startAt: new Date(begin).toISOString(),
          endAt: new Date(finish).toISOString(),
          location: lesson.classroom,
        });
    }
  }
  return { items, warnings };
}
