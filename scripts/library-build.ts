import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { BuildOptions, Plugin } from 'vite';

// Vite 的 license 清单只收集被打包的 JS。Kynthos 的 JS 由宿主提供，CSS 随包分发。
export function kynthosLicense(): Plugin {
  let licensePath: string;
  return {
    name: 'dela-kynthos-license',
    apply: 'build',
    configResolved({ root }) {
      const resolve = createRequire(join(root, 'package.json')).resolve;
      licensePath = join(dirname(resolve('@kynthos/ui/package.json')), 'LICENSE');
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'kynthos-ui.LICENSE.txt',
        source: readFileSync(licensePath, 'utf8'),
      });
    },
  };
}

export function libraryBuild(manifest: {
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
}): BuildOptions {
  const external = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });
  return {
    license: { fileName: 'licenses.txt' },
    lib: { entry: 'src/browser.ts', formats: ['es'], fileName: 'index', cssFileName: 'style' },
    rolldownOptions: {
      external: (id) =>
        external.some((pkg) => id === pkg || id.startsWith(pkg + '/')) && !id.endsWith('.css'),
    },
  };
}
