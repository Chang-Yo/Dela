import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { builtinSkillsDirectory } from '@dela/harness/skills';

// 仅识别旧版发布的两个文件。目录里有用户资料或脚本改过时，保留原位置。
const generated = new Set([
  '4de69f64c23b607e146df4b6df245a7b575116c384e03e454d92a269d7208f35',
  '1fa55e7e23da9165697d0ca5da9ada18ac27ccf2550fa742de3ab2660bf034ff',
  'b9087611a573a434b24b8bfa22cca07961e42a504b8796a8f65e964d4980f018',
]);
function hash(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 1024 * 1024) return '';
  return createHash('sha256')
    .update(readFileSync(path, 'utf8').replaceAll('\r\n', '\n'))
    .digest('hex');
}

export function retireClassroomScript() {
  const dir = builtinSkillsDirectory();
  const path = join(dir, 'classroom');
  const scripts = join(path, 'scripts');
  if (
    !lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ||
    hash(join(path, 'SKILL.md')) !==
      'e0607c5d8999eab0ffb9714e100384d441ba4075b7868a2bc38f4754301e09bf'
  )
    return [];
  if (
    !lstatSync(scripts, { throwIfNoEntry: false })?.isDirectory() ||
    !generated.has(hash(join(scripts, 'run.cjs'))) ||
    readdirSync(path).length !== 2 ||
    readdirSync(scripts).length !== 1
  )
    return [
      '课堂视频旧技能中有无法确认来源的文件，已原样保留。请检查 ~/.dela/skills/classroom，旧脚本可能仍能访问校园凭据。',
    ];
  const archive = join(dirname(dir), 'retired-skills');
  mkdirSync(archive, { recursive: true, mode: 0o700 });
  renameSync(path, join(archive, 'classroom-' + randomUUID()));
  return [];
}
