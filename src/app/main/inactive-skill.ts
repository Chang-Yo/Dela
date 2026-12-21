import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// v3.0.0 至 v3.5.1 随桌面安装的原版技能。指纹包含目录名、空字节和统一换行后的原文。
const originals = new Set([
  'fde170b4be0bca7e5ee022e3f99b88053d8f5d8d26393903a8f74f040017d7e7',
  'fb9888818fed8332389fa4872d485242b17c13aa149f6a5d57e5880eca291457',
  'ab5215b8f06ff2f4601e5467b52df4eddaec859d30814eade4674d54068295d1',
  'fd4bd2bbc79a7f6425911b5bbb9aabedb148b0d6577a43779d93eee214e1d6a3',
  '7afd839627285f2a9544a2335089cfe0d954a7a5b156534230cce30856514193',
  '686368d85e2d94cb372d53b0266eb928593da4e6c141a0768a7c28ad3dae0b7a',
  '21ba23ed2125480bf3fe52cda016aa87752144488ec599c19751961d8e0eb265',
  '50fbdfe2cd90f1df5f9a8ad10ceb096dd1985ba19eac17d43836862dfbc2fc3c',
  '1a61b9c1f9ac7b203ce5813d640f8e30403f150c7acef9f975825d44e78454b0',
  'e836617b49cbb661dd753b2dfc4dc1257c968f2e3d0f82121d511042d02bdba2',
  'c4959d64fb880fc8444acccf2c31c8e24253cc26b5b31b678b7e831fc20c9fff',
  '7cd29f96b42d8cf6d877b02cc66d91912c86038e4e0c80b9d9bd02d96b660c62',
  'c642c054ee6fb9bd4ae2e88beaa74cc4e7227aceb51129cc52f58170dc30f309',
  '72e8becab69236db09372e84333bcde08c907b2823f03de78aa90f7e9cb7297c',
  '3a1745d4861939ed9f8f3e6ee47ce60a99f5e47bd447a9afae783ad49ed9bfb7',
  '217433cde3fa722d2d07dc46e74774b970729cb43cd42081ed7891a989832ce7',
  '830717eee4a3cc5b96a915d68bc9cf299ea60e91c6d55c69eed3bb45e8104bf5',
  'ad1af8cc62a2c5d11b5e493487ab9e576be8364617d351f9dccf5d829d01cd22',
  '0cbcf35a675956759171fee20ff297060ebcbf0f1585363d5720d22ffe96588e',
  '44b43cac891c8adb49db0c722b67aa58822766a4c328a043efc58883e8b20c4e',
  '787b04669f78c3f3eb5d93db5c1de3cc75139689990e583b7ffd58b9671a5f7d',
  '3b943d5707494b74c7d11a0f3c3055d3776b80bfa0e68ab352f8e8d59106035d',
]);

export function inactiveSkill(path: string, home: string, enabledExtensions: readonly string[]) {
  const parts = relative(join(home, '.dela', 'skills'), path).split(sep);
  const name = parts[0];
  if (
    !name ||
    name === '..' ||
    parts.length !== 2 ||
    parts[1] !== 'SKILL.md' ||
    enabledExtensions.includes(name)
  )
    return false;
  try {
    const text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
    const fingerprint = createHash('sha256')
      .update(name + '\0' + text)
      .digest('hex');
    return originals.has(fingerprint);
  } catch {
    return false;
  }
}
