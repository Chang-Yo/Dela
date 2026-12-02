import type { Schema } from '../../../core/ports';

export const shsmuTimetableSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS shsmu_timetable_sync (
      school_year TEXT NOT NULL,
      semester TEXT NOT NULL,
      last_synced_at TEXT NOT NULL,
      PRIMARY KEY (school_year, semester)
    )`,
    `CREATE TABLE IF NOT EXISTS shsmu_timetable_start (
      school_year TEXT NOT NULL,
      semester TEXT NOT NULL,
      semester_start TEXT NOT NULL,
      PRIMARY KEY (school_year, semester)
    )`,
    `CREATE TABLE IF NOT EXISTS shsmu_timetable_lessons (
      id TEXT PRIMARY KEY,
      school_year TEXT NOT NULL,
      semester TEXT NOT NULL,
      class_date TEXT NOT NULL,
      course_name TEXT NOT NULL,
      topic TEXT,
      content TEXT,
      teacher TEXT,
      start_time TEXT,
      end_time TEXT,
      links TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_shsmu_timetable_lessons_term_date ON shsmu_timetable_lessons(school_year, semester, class_date)`,
  ],
};
