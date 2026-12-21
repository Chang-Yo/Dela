import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { hostPorts, type Schema, type SqlDatabase } from '@dela-agent/platform/ports';

const createSkillUsage = `CREATE TABLE IF NOT EXISTS skill_usage (
  skill_key TEXT PRIMARY KEY,
  use_count INTEGER NOT NULL DEFAULT 0,
  last_used_at_ms INTEGER NOT NULL DEFAULT 0,
  first_seen_at_ms INTEGER NOT NULL
)`;

// 会话索引：完整记录在 file 指向的 Pi JSONL 里；cwd 为 NULL 时按项目目录解析。
// parent_id 非空的是子 Agent 会话：不进会话列表与搜索，随父会话归档、删除。
export const coreSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      cwd TEXT,
      file TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '新对话',
      message_count INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      provider_id TEXT,
      model TEXT,
      effort TEXT,
      parent_id TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_sessions_visibility ON sessions(project_id, archived, pinned, updated_at DESC)`,
    createSkillUsage,
  ],
  migrations: {
    // core 不指向模块的表：项目移除或降为文件夹时，由 workspace 处理名下会话。
    '20261121-drop-project-fk': (db) => {
      db.exec(`CREATE TABLE sessions_next (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        cwd TEXT,
        file TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '新对话',
        message_count INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        provider_id TEXT,
        model TEXT,
        effort TEXT,
        parent_id TEXT
      )`);
      const columns =
        'id, project_id, cwd, file, title, message_count, archived, pinned, created_at, updated_at, provider_id, model, effort, parent_id';
      db.exec(`INSERT INTO sessions_next (${columns}) SELECT ${columns} FROM sessions`);
      db.exec('DROP TABLE sessions');
      db.exec('ALTER TABLE sessions_next RENAME TO sessions');
      db.exec(
        'CREATE INDEX idx_sessions_visibility ON sessions(project_id, archived, pinned, updated_at DESC)',
      );
    },
    // 文档读取改用 MinerU：删掉旧的 Python 组件与 skill；read_document 等用户配置 Token 后再开。
    '20261123-mineru-document': (db) => {
      const { userData, home } = hostPorts().paths;
      rmSync(join(userData(), 'components', 'document-reading'), { recursive: true, force: true });
      rmSync(join(home(), '.dela', 'skills', 'document-reading'), { recursive: true, force: true });
      db.exec(
        `UPDATE workspace_settings SET value=json_insert(value, '$[#]', 'read_document') WHERE key='tools-disabled'`,
      );
      db.exec(
        `UPDATE workspace_settings SET value=(SELECT json_group_array(value) FROM json_each(workspace_settings.value) WHERE value != 'document-reading') WHERE key='skills-disabled'`,
      );
    },
    '20261219-skill-usage': (db) => {
      db.exec(createSkillUsage);
    },
  },
};

// 远程请求回执独立登记，不会把这张表装进桌面数据库。
export const remoteSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS remote_requests (
    request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, digest TEXT NOT NULL,
    run_id TEXT, status TEXT NOT NULL
  )`,
    'CREATE INDEX IF NOT EXISTS remote_session ON remote_requests(session_id)',
  ],
};

/** 宿主自己的表：各方共用的设置键值，同一个键只归一方（scripts/lint-tables.ts）。 */
const hostSchema: Schema = {
  tables: [
    `CREATE TABLE IF NOT EXISTS workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ],
  migrations: {
    '20261121-rename-storage-directory': (db) => {
      db.exec("UPDATE workspace_settings SET key='storage-directory' WHERE key='directory'");
    },
  },
};

/** 18 起表结构由 schema_migrations 记账；更早的库先经 migrations/ 的旧版过渡。 */
export const SCHEMA_VERSION = 18;

/** 表示这一方的表已按当时的结构建好，此前的迁移不再执行。 */
const baseline = 'baseline';

type Owner = Schema & { owner: string };

export function initializeDatabase(db: SqlDatabase, modules: { id: string; schema?: Schema }[]) {
  db.exec('PRAGMA journal_mode = WAL');
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as {
    user_version: number;
  };
  if (version !== 0 && version !== SCHEMA_VERSION)
    throw new Error('数据库格式不受支持，请使用当前版本创建的数据目录');
  const owners: Owner[] = [
    { owner: 'app', ...hostSchema },
    { owner: 'core', ...coreSchema },
    ...modules.flatMap((module) => (module.schema ? [{ owner: module.id, ...module.schema }] : [])),
  ];
  // 建表不依赖模块顺序、迁移重建表不触发级联，都要先关掉。
  db.exec('PRAGMA foreign_keys = OFF');
  db.transaction(() => {
    applySchemas(db, owners);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  })();
  db.exec('PRAGMA foreign_keys = ON');
}

/** 新出现的一方直接建当前结构并跳过已有迁移；其余按日期、同日按 id 补跑迁移。 */
function applySchemas(db: SqlDatabase, owners: Owner[]): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    module TEXT NOT NULL,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    PRIMARY KEY (module, name)
  )`);
  const applied = db.prepare('SELECT module, name FROM schema_migrations').all() as {
    module: string;
    name: string;
  }[];
  const record = db.prepare(
    'INSERT INTO schema_migrations (module, name, applied_at) VALUES (?, ?, ?)',
  );
  const now = new Date().toISOString();
  const pending: { owner: string; name: string; run: (db: SqlDatabase) => void }[] = [];
  for (const schema of owners) {
    const migrations = Object.entries(schema.migrations ?? {});
    const done = applied.filter((row) => row.module === schema.owner).map((row) => row.name);
    if (done.length === 0) {
      for (const statement of schema.tables) db.exec(statement);
      for (const name of [baseline, ...migrations.map(([name]) => name)])
        record.run(schema.owner, name, now);
      continue;
    }
    if (done.some((name) => name !== baseline && !migrations.some(([known]) => known === name)))
      throw new Error('数据库由更新版本的 Dela 创建，请升级到最新版本');
    for (const [name, run] of migrations)
      if (!done.includes(name)) pending.push({ owner: schema.owner, name, run });
  }
  const order = (step: { owner: string; name: string }) =>
    `${step.name.slice(0, 8)} ${step.owner} ${step.name}`;
  pending.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  for (const step of pending) {
    step.run(db);
    record.run(step.owner, step.name, now);
  }
}
