import type { Schema } from '../../../core/ports';

export const shsmuGradeSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS shsmu_grade_rows (
      id TEXT PRIMARY KEY,
      school_year TEXT NOT NULL,
      semester TEXT NOT NULL,
      course_name TEXT NOT NULL,
      score REAL,
      grade TEXT,
      credit REAL,
      exam_situation TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_shsmu_grade_rows_term ON shsmu_grade_rows(school_year, semester)`,
    `CREATE TABLE IF NOT EXISTS shsmu_grade_meta (
      school_year TEXT NOT NULL,
      semester TEXT NOT NULL,
      years TEXT NOT NULL,
      gpa TEXT,
      fetched_at TEXT NOT NULL,
      PRIMARY KEY (school_year, semester)
    )`,
  ],
};
