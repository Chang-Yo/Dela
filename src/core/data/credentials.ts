import { Entry } from '@napi-rs/keyring';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { localUserData } from './local';
import { hostPorts } from '../ports';

const masterKeys = new Map<string, string>();
const credentialCache = new Map<string, { mtimeMs: number; size: number; value: string }>();

function profileKey(): string {
  return createHash('sha256').update(resolve(localUserData())).digest('hex');
}

function keyEntry(profile = profileKey()): Entry {
  return new Entry(`io.dela.${profile}`, 'credentials-key');
}

function readMasterKey(): string | null {
  const profile = profileKey();
  const cached = masterKeys.get(profile);
  if (cached) return cached;
  const key = keyEntry(profile).getPassword();
  if (key) masterKeys.set(profile, key);
  return key;
}

const credentialPath = (name: string) => join(localUserData(), `${name}.secret`);

export function hasCredential(name: string): boolean {
  return existsSync(credentialPath(name));
}

export function readCredential(name: string): string | null {
  const path = credentialPath(name);
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) {
    credentialCache.delete(path);
    return null;
  }
  const cached = credentialCache.get(path);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.value;
  const key = readMasterKey();
  if (!key) throw new Error('系统钥匙串中缺少凭据密钥，请重新配置账号');
  const data = readFileSync(path);
  if (data[0] !== 1) throw new Error('凭据文件版本不受支持');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(key, 'base64'),
    data.subarray(1, 13),
  );
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(data.subarray(13, 29));
  const value = Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]).toString(
    'utf8',
  );
  credentialCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, value });
  return value;
}

export function writeCredential(name: string, value: string): void {
  const profile = profileKey();
  let key = readMasterKey();
  if (!key) {
    key = randomBytes(32).toString('base64');
    keyEntry(profile).setPassword(key);
    masterKeys.set(profile, key);
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  cipher.setAAD(Buffer.from(name));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const path = credentialPath(name);
  const temporary = `${path}.${randomUUID()}.tmp`;
  mkdirSync(localUserData(), { recursive: true });
  try {
    writeFileSync(
      temporary,
      Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), encrypted]),
      { mode: 0o600 },
    );
    renameSync(temporary, path);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat) credentialCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, value });
    else credentialCache.delete(path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function removeCredential(name: string): void {
  const path = credentialPath(name);
  credentialCache.delete(path);
  rmSync(path, { force: true });
}

export function migrateCredential(name: string): void {
  const path = join(localUserData(), `${name}.bin`);
  if (!existsSync(path)) return;
  if (readCredential(name) === null) {
    const previous = hostPorts().secrets.read(name);
    if (previous === null) return;
    writeCredential(name, previous);
    if (readCredential(name) !== previous) throw new Error('凭据迁移校验失败，旧文件已保留');
  }
  renameSync(path, `${path}.migrated-${Date.now()}`);
}
