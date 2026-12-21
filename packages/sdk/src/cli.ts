#!/usr/bin/env node
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { buffer } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { ZipFile } from 'yazl';
import { fileName, validateFiles } from './manifest.js';
import { maxBytes, maxFiles, signature, signaturePath, verifyFiles } from './signing.js';

const {
  positionals: [command],
  values,
} = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    license: { type: 'string' },
    key: { type: 'string' },
    out: { type: 'string' },
    executable: { type: 'string' },
    app: { type: 'string' },
  },
});
const usage =
  'dela-app build [--license FILE] | check | pack [--out DIR] [--key PATH] | dev --executable PATH [--app DIR]';
if (command === 'help' || values.help || !command) {
  console.log(usage);
  process.exit(0);
}
if (!['build', 'check', 'pack', 'dev'].includes(command)) throw new Error(usage);
if (command === 'build') {
  const { buildApp } = await import('./build.js');
  await buildApp(values.license);
}
const files = new Map<string, Buffer>();
let total = 0;
async function collect(path: string) {
  fileName.parse(path);
  const stat = await lstat(path);
  if (stat.isDirectory()) {
    for (const entry of (await readdir(path)).sort()) await collect(path + '/' + entry);
    return;
  }
  if (!stat.isFile() || /\.(?:pem|key|p12|pfx|map|env|db|sqlite)$/i.test(path))
    throw new Error('不能打包 ' + path);
  total += stat.size;
  if (files.size >= maxFiles - 1 || total > maxBytes - 1024) throw new Error('应用包过大');
  files.set(path, await readFile(path));
}
await collect('dela.app.json');
for (const dir of ['dist', 'assets', 'skills']) if (existsSync(dir)) await collect(dir);
const app = validateFiles(files);
console.log(app.id, app.version, files.size, 'files');
if (command === 'check' || command === 'build') process.exit(0);
const dir = join(homedir(), '.dela-dev', 'keys');
const path = values.key ?? join(dir, app.id + '.pem');
if (!values.key && !existsSync(path)) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { privateKey } = generateKeyPairSync('ed25519');
  await writeFile(path, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    mode: 0o600,
    flag: 'wx',
  });
  console.log('已生成本地签名密钥，请妥善备份。', path);
}
const proof = signature(files, createPrivateKey(await readFile(path)));
console.log('发布密钥指纹', verifyFiles(files, proof).publisher);
const zip = new ZipFile();
const options = { mtime: new Date('2000-01-01T00:00:00Z') };
for (const [name, value] of files) zip.addBuffer(value, name, options);
zip.addBuffer(proof, signaturePath, options);
const data = buffer(zip.outputStream);
zip.end();
const output = resolve(values.out ?? 'artifacts');
await mkdir(output, { recursive: true });
const dest = join(output, app.id + '-' + app.version + '.delaapp');
await writeFile(dest, await data);
console.log(dest);
if (command === 'dev') {
  if (!values.executable) throw new Error('请使用 --executable 指定 Dela 可执行文件');
  const child = spawn(
    resolve(values.executable),
    [...(values.app ? [resolve(values.app)] : []), '--install-app=' + dest],
    { stdio: 'inherit', env: { ...process.env, DELA_USER_DATA: resolve('.dela-dev/profile') } },
  );
  child.on('exit', (status) => {
    process.exitCode = status ?? 1;
  });
}
