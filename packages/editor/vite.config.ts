// 独立调试只开放固定样例，文件名与路径均不从请求取值。构建只输出编辑器库。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readLocalText, textRevision, writeLocalText } from '@dela-agent/platform/data/text';
import { TEXT_FILE_MAX_BYTES } from '@dela-agent/platform/protocol/files';
import manifest from './package.json' with { type: 'json' };

const external = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });
export default defineConfig({
  server: { host: '127.0.0.1', cors: false },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'dela-editor-sample',
      configureServer(server) {
        const dir = join(import.meta.dirname, '.tools');
        const file = join(dir, 'notes.md');
        mkdirSync(dir, { recursive: true });
        if (!existsSync(file))
          writeFileSync(
            file,
            '# 实验笔记\n\n## 观察结果\n\n在这里记录实验数据，修改会自动保存到本地。\n\n- [ ] 复核测量数据\n- [ ] 整理实验结论\n',
            { flag: 'wx' },
          );
        server.middlewares.use('/__dela_note', async (req, res) => {
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          try {
            if (req.method === 'GET') {
              const content = readLocalText(file, 'markdown');
              if (content.kind !== 'text') throw new Error('样例超出大小限制或不是文本');
              res.end(
                JSON.stringify({
                  title: 'notes.md',
                  format: 'markdown',
                  text: content.text,
                  revision: textRevision(content.text),
                }),
              );
              return;
            }
            const revision = req.headers['x-dela-revision'];
            if (
              req.method !== 'POST' ||
              req.headers['sec-fetch-site'] !== 'same-origin' ||
              typeof revision !== 'string'
            ) {
              res.statusCode = 403;
              res.end('只允许在本地编辑器保存样例');
              return;
            }
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of req) {
              size += chunk.length;
              if (size > TEXT_FILE_MAX_BYTES) throw new Error('样例超出大小限制');
              chunks.push(chunk);
            }
            res.end(writeLocalText(file, Buffer.concat(chunks).toString('utf8'), revision));
          } catch (error) {
            res.statusCode = 409;
            res.end(error instanceof Error ? error.message : '操作失败');
          }
        });
      },
    },
  ],
  build: {
    license: { fileName: 'licenses.txt' },
    lib: { entry: 'src/browser.ts', formats: ['es'], fileName: 'index', cssFileName: 'style' },
    rolldownOptions: {
      external: (id) =>
        external.some((pkg) => id === pkg || id.startsWith(pkg + '/')) && !id.endsWith('.css'),
    },
  },
});
