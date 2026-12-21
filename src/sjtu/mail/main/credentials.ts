import {
  readCredential,
  writeCredential,
  removeCredential,
  migrateCredential,
} from '@dela/platform/data/credentials';

export interface MailCredential {
  address: string;
  password: string;
}

export function saveMailCredentials(credential: MailCredential): void {
  writeCredential('mail-credentials', JSON.stringify(credential));
}

export function loadMailCredentials(): MailCredential | null {
  const payload = readCredential('mail-credentials');
  if (payload === null) return null;
  const parsed = JSON.parse(payload) as Partial<MailCredential>;
  if (typeof parsed.address !== 'string' || typeof parsed.password !== 'string') {
    return null;
  }
  return { address: parsed.address, password: parsed.password };
}

export function clearMailCredentials(): void {
  removeCredential('mail-credentials');
}

export function migrateMailCredentials(): void {
  migrateCredential('mail-credentials');
}
