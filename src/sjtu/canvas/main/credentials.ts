import {
  readCredential,
  writeCredential,
  removeCredential,
  migrateCredential,
} from '@dela/platform/data/credentials';

export function migrateCanvasToken(): void {
  migrateCredential('canvas-token');
}

export function saveCanvasToken(token: string): void {
  writeCredential('canvas-token', token);
}

export function loadCanvasToken(): string | null {
  return readCredential('canvas-token');
}

export function clearCanvasToken(): void {
  removeCredential('canvas-token');
}
