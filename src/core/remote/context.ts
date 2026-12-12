import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { helperSession } from './helper';
import { writeRemoteFile } from './operations';
import type { RemoteTarget } from './transport';

const REPO_SKILL_DIR = '.agents/skills';

/** 本地技能目录里的文件（相对目录）：软链接不跟随，避免把仓库外的东西一起带走。 */
function skillFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

/** 把本地技能目录上传到远端项目的 .agents/skills/<名字>/；目标已存在且 overwrite=false 时抛「远端已存在：…」，由调用方先问用户。 */
export async function uploadSkillToRemote(input: {
  target: RemoteTarget;
  skillDir: string;
  name: string;
  remoteDir: string;
  overwrite: boolean;
}): Promise<{ path: string; files: number }> {
  const destination = `${input.remoteDir}/${REPO_SKILL_DIR}/${input.name}`;
  if (!input.overwrite && (await helperSession(input.target).stat([destination]))[0]?.exists)
    throw new Error(`远端已存在：${destination}`);

  const files = skillFiles(input.skillDir);
  for (const file of files) {
    await writeRemoteFile(
      input.target,
      `${destination}/${file.replace(/\\/g, '/')}`,
      readFileSync(join(input.skillDir, file)),
    );
  }
  return { path: destination, files: files.length };
}
