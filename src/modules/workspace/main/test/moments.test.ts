import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { moments, createMoment } from '../moments';

let directory: string;
const projectId = '123e4567-e89b-42d3-a456-426614174000';
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dela-moments-'));
  provideTestHostPorts({
    projects: {
      find: () => ({ name: 'Project', path: directory }),
      local: () => [{ id: projectId, name: 'Project', path: directory }],
      remoteOf: () => null,
    },
  });
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

it('only creates notes explicitly, avoids overwriting, and reads renamed Markdown files from disk', async () => {
  expect(await moments({ projectId })).toMatchObject({ projectId, notes: [] });
  expect(existsSync(join(directory, 'Moments'))).toBe(false);
  const first = await createMoment(projectId);
  writeFileSync(first.id, 'Existing note');
  const second = await createMoment(projectId);
  expect([first.name, second.name]).toEqual(['Note.md', 'Note-1.md']);
  expect(readFileSync(first.id, 'utf8')).toBe('Existing note');
  expect(readFileSync(second.id, 'utf8')).toBe('');
  renameSync(first.id, join(directory, 'Moments', 'Renamed.md'));
  writeFileSync(join(directory, 'Moments', 'image.png'), 'image');
  mkdirSync(join(directory, 'Moments', 'folder.md'));
  expect((await moments({ projectId })).notes.map((file) => file.name)).toEqual([
    'Note-1.md',
    'Renamed.md',
  ]);
});

it('does not create a directory for a source without a project', async () => {
  expect(await moments({ entryId: 'source:canvas:file:1' })).toMatchObject({
    projectId: null,
    notes: [],
  });
  expect(existsSync(join(directory, 'Moments'))).toBe(false);
});
