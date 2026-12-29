import type { Schema } from '../../../core/ports';

export const canvasSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS canvas_courses (
      id INTEGER PRIMARY KEY,
      data TEXT NOT NULL,
      items TEXT NOT NULL DEFAULT '[]'
    )`,
    `CREATE TABLE IF NOT EXISTS canvas_sources (id TEXT PRIMARY KEY, course_id INTEGER NOT NULL, data TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS idx_canvas_sources_course ON canvas_sources(course_id)`,
    `CREATE INDEX IF NOT EXISTS idx_canvas_sources_file_title ON canvas_sources(json_extract(data, '$.title')) WHERE json_extract(data, '$.kind')='file'`,
  ],
  migrations: {
    '20261229-canvas-indexes': (db) => {
      db.exec('CREATE INDEX IF NOT EXISTS idx_canvas_sources_course ON canvas_sources(course_id)');
      db.exec(
        `CREATE INDEX IF NOT EXISTS idx_canvas_sources_file_title ON canvas_sources(json_extract(data, '$.title')) WHERE json_extract(data, '$.kind')='file'`,
      );
    },
  },
};
