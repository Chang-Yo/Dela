import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BackupError, present } from './backup.ts';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const usage = `用法　pnpm inspect:upgrade "<导出备份的解压副本目录>"
仅支持 Dela 导出的备份，所选目录应含「应用数据/dela.db」。请勿指定正在使用的数据目录。
只统计数据归属和数量。null 表示备份中缺少对应的表、字段、目录或配置文件。
projectShortcuts 表示旧项目快捷方式，pendingReferences 表示仍待恢复的引用。
canvasCacheRecords 是缓存索引数，canvasCacheFiles 是备份里旧课件目录下的普通文件数。
inline 表示含明文凭据字段的服务数，references 表示保存了凭据引用的服务数。
盘点不会迁移、解密或检查文件正文是否完整。`;

export function openBackup(path: string) {
  if (!present(path, 'file')) throw new BackupError('备份中没有 dela.db，请检查导出的副本。');
  if (['-wal', '-journal'].some((suffix) => present(path + suffix, 'file')))
    throw new BackupError('副本仍有数据库日志，请重新导出完整备份。保留原日志。');

  // WAL 模式的库即使用只读连接也可能创建旁文件。只打开静态快照。
  const db = new DatabaseSync(pathToFileURL(path).href + '?mode=ro&immutable=1', {
    readOnly: true,
  });
  try {
    const userVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (userVersion < 6 || userVersion > 18)
      throw new BackupError('未识别的数据库版本，请保留原备份。');

    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map((row) => row.name),
    );
    if (!tables.has('sessions') || !tables.has('workspace_settings'))
      throw new BackupError('未找到 Dela 会话表或设置表，请检查备份。');
    const modular = userVersion === 18;
    if (
      modular &&
      (!tables.has('schema_migrations') ||
        db
          .prepare(
            "SELECT COUNT(DISTINCT module) AS n FROM schema_migrations WHERE module IN ('app','core') AND name='baseline'",
          )
          .get()?.n !== 2)
    )
      throw new BackupError('数据库缺少宿主或内核的迁移起点，请检查备份。');

    return { db, tables, userVersion, modular };
  } catch (error) {
    db.close();
    throw error;
  }
}

function inspectDatabase(path: string) {
  const { db, tables, userVersion, modular } = openBackup(path);
  try {
    const hasColumn = db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?');
    const count = (table: string, column?: string, where = '') => {
      if (!tables.has(table) || (column && !hasColumn.get(table, column))) return null;
      return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get()?.n);
    };
    const settings = (where: string) => count('workspace_settings', 'key', where);
    const legacySearch = settings("WHERE key = 'web-search-api'");
    return {
      database: {
        userVersion,
        format: modular ? 'modular' : 'legacy',
        migrationRecords: count('schema_migrations'),
        legacyWebSearch: legacySearch === null ? null : legacySearch > 0,
      },
      core: {
        sessions: count('sessions'),
        workspaceEntries: count('workspace_entries'),
        projectShortcuts: count('workspace_entries', 'kind', "WHERE kind='source'"),
        pendingReferences: count('workspace_legacy_references'),
        failedReferences: count('workspace_legacy_references', 'error', "WHERE error <> ''"),
      },
      extensions: {
        todo: count('todo_items'),
        notifications: count('notifications'),
        automationTasks: count('automation_tasks'),
        automationRuns: count('automation_runs'),
      },
      campus: {
        canvasSources: count('canvas_sources'),
        canvasFiles: count(
          'canvas_sources',
          'id',
          "WHERE id GLOB 'canvas-file:*' OR id GLOB 'file:*'",
        ),
        canvasCacheRecords: settings("WHERE key GLOB 'canvas-file:*'"),
        lessons: count('timetable_lessons'),
        topics: count('shuiyuan_topics'),
        mail: count('mail_messages'),
        drafts: settings("WHERE key LIKE 'mail-draft:%'"),
        preparedMail: settings("WHERE key LIKE 'mail-prepared:%' OR key LIKE 'email-draft:%'"),
      },
    };
  } finally {
    db.close();
  }
}

// 缓存索引记的是原机绝对路径。只在导出副本的两种旧课件目录内计数，不跟随链接。
function canvasCacheFiles(workspace: string) {
  const directories = ['courses', '课程资料']
    .map((name) => join(workspace, name))
    .filter((dir) => present(dir, 'directory'));
  if (!directories.length) return null;
  let count = 0;
  for (const dir of directories) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) directories.push(join(dir, entry.name));
      else if (
        entry.isFile() &&
        !entry.name.endsWith('.part') &&
        !['.DS_Store', 'Thumbs.db', 'desktop.ini'].includes(entry.name)
      )
        count++;
    }
  }
  return count;
}

function topicSnapshots(data: string) {
  const root = join(data, 'shuiyuan-snapshots');
  if (!present(root, 'directory')) return null;
  const counts = { snapshots: 0, drafts: 0, keyPresent: present(join(root, 'key.bin'), 'file') };
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[1-9]\d*(?:\.partial)?$/.test(entry.name)) continue;
    const dir = join(root, entry.name);
    if (entry.name.endsWith('.partial')) {
      if (present(join(dir, 'posts.ndjson'), 'file')) counts.drafts++;
    } else if (present(join(dir, 'index.json'), 'file')) counts.snapshots++;
  }
  return counts;
}

function record(value: unknown = {}): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value))
    throw new BackupError('配置结构无法识别，请核对备份中的配置。');
  return value as Record<string, unknown>;
}

function services(section: unknown, fields: string[]) {
  const entries = Object.values(record(section)).map(record);
  return {
    total: entries.length,
    inline: entries.filter((entry) =>
      fields.some((field) => {
        const value = entry[field];
        return typeof value === 'string'
          ? !!value
          : !!value && Object.keys(record(value)).length > 0;
      }),
    ).length,
    references: entries.filter((entry) => typeof entry.delaSecret === 'string').length,
  };
}

function inspect(root: string) {
  const data = join(root, '应用数据');
  const path = join(data, 'dela.db');
  if (!present(root, 'directory') || !present(data, 'directory') || !present(path, 'file'))
    throw new BackupError(usage);

  const inventory = inspectDatabase(path);
  const workspace = join(root, '工作目录');
  const hasWorkspace = present(workspace, 'directory');
  const hasDrafts = present(join(data, 'mail-drafts'), 'directory');
  const campus = {
    ...inventory.campus,
    canvasCacheFiles: hasWorkspace ? canvasCacheFiles(workspace) : null,
    topicSnapshots: topicSnapshots(data),
  };
  const directory = join(root, '配置');
  function config(name: string) {
    const file = join(directory, name);
    if (!present(directory, 'directory') || !present(file, 'file')) return null;
    return record(JSON.parse(readFileSync(file, 'utf8').trim() || '{}'));
  }
  const general = config('config.json');
  const mcp = config('mcp.json');
  const settings = {
    providers: general && services(general.providers, ['apiKey']),
    webSearch: general && services(record(general.webSearch).services, ['apiKey', 'headers']),
    mcpServers: mcp && services(mcp.mcpServers, ['env', 'headers']),
  };
  const files = readdirSync(data, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const protectedFiles = files.filter(
    (name) =>
      name.endsWith('.secret') ||
      /^(llm-providers|mcp-servers|mineru-token|campus-session|canvas-token|shuiyuan-key|mail-credentials)\.bin$/.test(
        name,
      ),
  );
  const notes = [];
  if (inventory.core.sessions && !hasWorkspace)
    notes.push('有会话记录但缺少工作目录，请核对会话文件是否已备份。');
  if (inventory.core.projectShortcuts || inventory.core.pendingReferences)
    notes.push('有旧项目快捷方式或待恢复引用。升级前请在旧版中将关联资料另存为普通文件。');
  if (campus.canvasCacheRecords && campus.canvasCacheRecords > (campus.canvasCacheFiles ?? 0))
    notes.push('备份中的本地课件少于缓存索引记录，请在原设备上核对并另行导出所需课件。');
  if (campus.topics && !campus.topicSnapshots)
    notes.push('有水源话题记录，但本次备份没有快照目录。请先核对旧版导出的项目文件。');
  if (
    campus.topicSnapshots &&
    !campus.topicSnapshots.keyPresent &&
    (campus.topicSnapshots.snapshots || campus.topicSnapshots.drafts)
  )
    notes.push('检测到旧水源快照或草稿，但缺少快照密钥，请保留原机数据。');
  if (campus.drafts && !hasDrafts)
    notes.push('有草稿记录但缺少草稿目录，请核对草稿正文是否已备份。');
  if (inventory.database.legacyWebSearch)
    notes.push('旧数据库仍有联网搜索配置，请妥善保管备份并在升级时核对密钥。');
  if (Object.values(settings).some((service) => service?.inline))
    notes.push('配置含明文密钥、请求头或环境变量，请妥善保管备份并在升级后重新保存相应服务。');
  if (protectedFiles.length || Object.values(settings).some((service) => service?.references))
    notes.push('检测到本机凭据或引用。更换设备后需重新登录或填写密钥。');
  return {
    ...inventory,
    campus,
    folders: {
      workspace: hasWorkspace,
      mailDrafts: hasDrafts,
      skills: present(join(root, '技能'), 'directory'),
      documentHighlights:
        hasWorkspace && present(join(workspace, 'document-highlights'), 'directory'),
      apps:
        present(join(data, 'apps'), 'directory') &&
        present(join(data, 'apps', 'apps.json'), 'file'),
      appData: present(join(data, 'app-data'), 'directory'),
    },
    settings,
    credentials: {
      sealed: protectedFiles.filter((name) => name.endsWith('.bin')).length,
      keyring: protectedFiles.filter((name) => name.endsWith('.secret')).length,
    },
    notes,
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !args[0] || args[0].startsWith('-')) {
    console.log(usage);
    if (args.length !== 1 || args[0] !== '--help') process.exitCode = 1;
  } else {
    try {
      console.log(JSON.stringify(inspect(args[0]), null, 2));
    } catch (error) {
      console.error(
        error instanceof BackupError
          ? error.message
          : '无法读取备份，请核对数据库、配置和读取权限。',
      );
      process.exitCode = 1;
    }
  }
}
