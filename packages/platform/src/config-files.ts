// ~/.dela 下的 JSON 配置：用户和 magpie 等工具可以直接编辑，所以 Dela 每次都读最新内容，只改自己要改的那一项。
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostPorts } from './ports';

export type ConfigFileName = 'config.json' | 'mcp.json';
export type JsonObject = Record<string, unknown>;

const configFileNames: ConfigFileName[] = ['config.json', 'mcp.json'];

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function configDirectory(): string {
  return join(hostPorts().paths.home(), '.dela');
}

export function configFilePath(name: ConfigFileName): string {
  return join(configDirectory(), name);
}

export class ConfigFileError extends Error {
  constructor(path: string, cause?: unknown) {
    super(`${path} 不是有效的 JSON，请修正后重试；修正前 Dela 不会改写这个文件`, { cause });
    this.name = 'ConfigFileError';
  }
}

/** 写坏的文件直接报错而不当作空配置：否则下一次保存会把用户的内容整个覆盖掉。 */
export function readConfigFile(name: ConfigFileName): JsonObject {
  const path = configFilePath(name);
  if (!existsSync(path)) return {};
  const text = readFileSync(path, 'utf8');
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new ConfigFileError(path, cause);
  }
  if (!isJsonObject(parsed)) throw new ConfigFileError(path);
  return parsed;
}

/** 整份替换写入，外部工具不会读到写了一半的文件。 */
export function updateConfigFile(name: ConfigFileName, update: (config: JsonObject) => void): void {
  const config = readConfigFile(name);
  update(config);
  const path = configFilePath(name);
  mkdirSync(configDirectory(), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

export function sectionOf(config: JsonObject, key: string): JsonObject {
  const section = config[key];
  if (isJsonObject(section)) return section;
  const created: JsonObject = {};
  config[key] = created;
  return created;
}

type ServiceSection = 'providers' | 'webSearch' | 'mcpServers';

// 配置可由第三方编辑。移动引用或改动目标地址、可执行程序，均不能取出原服务的凭据。
function credentialId(section: ServiceSection, id: string, entry: JsonObject) {
  if (typeof entry.delaSecret !== 'string') return;
  const destination =
    section === 'providers'
      ? [entry.vendor, entry.baseUrl]
      : section === 'mcpServers'
        ? [entry.type, entry.url, entry.command, entry.args]
        : [entry.provider, entry.url];
  return (
    'config-' +
    createHash('sha256')
      .update(JSON.stringify([section, id, destination, entry.delaSecret]))
      .digest('hex')
  );
}

export function readServiceEntry(section: ServiceSection, id: string, value: unknown) {
  if (!isJsonObject(value)) return value;
  const key = credentialId(section, id, value);
  if (!key) return value;
  // 换机或钥匙串不可用时，仅停用受影响的服务，保留设置供用户重新录入。
  try {
    const secret = hostPorts().configSecrets?.read(key);
    if (!secret) return;
    const fields: unknown = JSON.parse(secret);
    if (isJsonObject(fields)) return { ...value, ...fields };
  } catch {
    return;
  }
}

/** 只处理本次保存的条目。新凭据读回成功后才替换配置，替换成功后再清理旧凭据。 */
export function updateServices(
  section: ServiceSection,
  update: (entries: JsonObject, container: JsonObject) => void,
) {
  const store = hostPorts().configSecrets;
  const added: string[] = [];
  const removed: string[] = [];
  try {
    updateConfigFile(section === 'mcpServers' ? 'mcp.json' : 'config.json', (config) => {
      const container = sectionOf(config, section);
      const entries = section === 'webSearch' ? sectionOf(container, 'services') : container;
      const previous = new Map(Object.entries(entries));
      update(entries, container);
      if (!store) return;
      for (const [id, old] of previous) {
        if (entries[id] === old || !isJsonObject(old)) continue;
        const key = credentialId(section, id, old);
        if (key) removed.push(key);
      }
      for (const [id, value] of Object.entries(entries)) {
        if (value === previous.get(id) || !isJsonObject(value)) continue;
        const entry = { ...value };
        entries[id] = entry;
        const secret: JsonObject = {};
        delete entry.delaSecret;
        for (const field of section === 'mcpServers'
          ? ['env', 'headers']
          : section === 'providers'
            ? ['apiKey']
            : ['apiKey', 'headers']) {
          const value = entry[field];
          if (!value || (isJsonObject(value) && Object.keys(value).length === 0)) continue;
          secret[field] = value;
          delete entry[field];
        }
        if (!Object.keys(secret).length) continue;
        entry.delaSecret = randomUUID();
        const key = credentialId(section, id, entry)!;
        added.push(key);
        const text = JSON.stringify(secret);
        store.write(key, text);
        if (store.read(key) !== text) throw new Error('保存密钥后无法读回，原配置已保留');
      }
    });
  } catch (error) {
    for (const key of added) store?.remove(key);
    throw error;
  }
  for (const key of removed) store?.remove(key);
}

/** 新条目的键用可读的短名字，重名时加 -2、-3；按分区里的全部键判重，写错被跳过的项也不会被顶掉。 */
export function uniqueKey(section: JsonObject, base: string): string {
  if (!(base in section)) return base;
  for (let suffix = 2; ; suffix++)
    if (!(`${base}-${suffix}` in section)) return `${base}-${suffix}`;
}

/** 文件是整份替换的，所以监听目录而不是文件；一次保存会触发好几个事件，合并成一次通知。 */
export function watchConfigFiles(onChange: (name: ConfigFileName) => void): () => void {
  const directory = configDirectory();
  mkdirSync(directory, { recursive: true });
  const timers = new Map<ConfigFileName, ReturnType<typeof setTimeout>>();
  const watcher = watch(directory, (_event, filename) => {
    const name = configFileNames.find((candidate) => candidate === filename);
    if (!name) return;
    clearTimeout(timers.get(name));
    timers.set(
      name,
      setTimeout(() => onChange(name), 200),
    );
  });
  // 目录被删时 watcher 会报错；不处理会让主进程崩溃，删掉的目录在下次保存时重建。
  watcher.on('error', () => watcher.close());
  return () => {
    for (const timer of timers.values()) clearTimeout(timer);
    watcher.close();
  };
}
