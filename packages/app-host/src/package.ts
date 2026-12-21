import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { fromBufferPromise } from 'yauzl';
import { fileName, validateFiles } from '@dela-agent/sdk/manifest';
import { maxBytes, maxFiles, signaturePath, verifyFiles } from '@dela-agent/sdk/signing';

function checked(files: Map<string, Buffer>) {
  const proof = files.get(signaturePath);
  if (!proof || proof.length > 1024) throw new Error('需要带有发布签名的应用包');
  files.delete(signaturePath);
  const identity = verifyFiles(files, proof);
  const app = validateFiles(files);
  return { ...identity, manifest: app, files, proof };
}

export type AppPackage = ReturnType<typeof checked>;

export async function inspectPackage(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > maxBytes + 2 * 1024 * 1024) throw new Error('应用包无效或过大');
  const zip = await fromBufferPromise(readFileSync(path), { strictFileNames: true });
  try {
    if (zip.entryCount > maxFiles) throw new Error('应用文件数量超出限制');
    const files = new Map<string, Buffer>();
    const paths = new Set<string>();
    let total = 0;
    for await (const entry of zip.eachEntry()) {
      const name = fileName.parse(entry.fileName);
      const type = (entry.externalFileAttributes >>> 16) & 0o170000;
      total += entry.uncompressedSize;
      if (
        total > maxBytes ||
        entry.isEncrypted() ||
        (type !== 0 && type !== 0o100000) ||
        paths.has(name.toLowerCase())
      )
        throw new Error('应用包文件重复或不受支持');
      paths.add(name.toLowerCase());
      files.set(name, await buffer(await zip.openReadStreamPromise(entry)));
    }
    return checked(files);
  } finally {
    zip.close();
  }
}

export function unpack(directory: string, pkg: AppPackage) {
  mkdirSync(directory, { mode: 0o700 });
  for (const [name, value] of [...pkg.files, [signaturePath, pkg.proof] as const]) {
    const path = join(directory, fileName.parse(name));
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, value, { flag: 'wx', mode: 0o600 });
  }
}

export function readInstalled(directory: string) {
  const files = new Map<string, Buffer>();
  let total = 0;
  function read(path: string) {
    const dir = join(directory, path);
    if (!lstatSync(dir).isDirectory()) throw new Error('安装目录无效');
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const name = fileName.parse(path + entry.name);
      if (entry.isDirectory()) read(name + '/');
      else {
        const file = join(directory, name);
        if (!entry.isFile() || files.size >= maxFiles || (total += lstatSync(file).size) > maxBytes)
          throw new Error('安装文件无效');
        files.set(name, readFileSync(file));
      }
    }
  }
  read('');
  return checked(files);
}
