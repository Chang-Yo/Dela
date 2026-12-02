import type { Schema } from '../../../core/ports';

export const shsmuJwcSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS shsmu_jwc_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
  ],
};
