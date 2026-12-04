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
      classroom TEXT,
      links TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_shsmu_timetable_lessons_term_date ON shsmu_timetable_lessons(school_year, semester, class_date)`,
  ],
  migrations: {
    // 早期版本只存了日期，换用带真实时间的课表接口后补上教室列。
    '20261202-add-lesson-classroom': (db) => {
      db.exec('ALTER TABLE shsmu_timetable_lessons ADD COLUMN classroom TEXT');
    },
  },
};
