#!/usr/bin/env node
import { cp, lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { appId, manifest } from '@dela-agent/sdk/manifest';
const template = new URL('../template/', import.meta.url);
const project = JSON.parse(await readFile(new URL('package.template.json', template), 'utf8'));

const usage = 'npx @dela-agent/create-app@latest my-notes [--id your-name.my-notes] [--name 速记]';
async function create() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      id: { type: 'string' },
      name: { type: 'string' },
    },
  });
  if (values.help || !positionals.length) {
    console.log(usage);
    return;
  }
  const [directory] = positionals;
  if (positionals.length !== 1 || !directory?.trim()) throw new Error(usage);
  const dest = resolve(directory);
  const slug = basename(dest)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const proposed = values.id ?? 'local.' + slug;
  if (!appId.safeParse(proposed).success)
    throw new Error('请用 --id 指定由小写字母开头的两段式应用标识，例如 my-lab.notes');
  const name = (values.name ?? basename(dest)).trim();
  const skill = proposed.replaceAll('.', '-').replace(/-+/g, '-').replace(/-+$/, '');
  const app = manifest.parse({
    id: proposed,
    name,
    version: project.version,
    apiVersion: 1,
    runtime: { location: 'local', entry: 'dist/server.cjs' },
    contributes: {
      views: [{ id: 'main', title: name, entry: 'dist/view/index.html' }],
      primaryNavigation: { view: 'main', defaultVisible: false },
      skills: ['skills/' + skill],
      mcpServers: [{ id: 'notes', managed: true }],
    },
    permissions: [],
  });
  const stat = await lstat(dest).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink() || (await readdir(dest)).length))
    throw new Error('请选择一个新目录或空目录，现有文件会保留。');
  if (!stat) await mkdir(dest, { recursive: true });
  const options = { recursive: true, force: false, errorOnExist: true };
  const save = (file: string, data: string) => writeFile(join(dest, file), data, { flag: 'wx' });
  for (const item of ['src', 'tsconfig.json'])
    await cp(new URL(item, template), join(dest, item), options);
  // 同时安装几个示例时，技能名不同，才不会覆盖另一个项目的说明。
  const folder = 'skills/' + skill;
  await mkdir(join(dest, folder), { recursive: true });
  const guide = await readFile(new URL('skills/notes/SKILL.md', template), 'utf8');
  await save(folder + '/SKILL.md', guide.replace('name: notes', 'name: ' + skill));
  const readme = await readFile(new URL('README.md', template), 'utf8');
  await save('README.md', readme.replaceAll('skills/notes', folder));
  await save('package.json', JSON.stringify({ name: app.id, ...project }, null, 2) + '\n');
  await save('dela.app.json', JSON.stringify(app, null, 2) + '\n');
  await save('.gitignore', 'node_modules/\ndist/\nartifacts/\n.dela-dev/\n.env*\n*.pem\n*.key\n');
  console.log('应用已生成', dest);
  console.log(
    '在新目录执行 npm install 和 npm run pack。查看 src/api.ts 了解页面和后端的可用能力。',
  );
}
create().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
