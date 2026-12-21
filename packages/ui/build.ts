import { copyFile } from 'node:fs/promises';

for (const file of ['base.css', 'tokens.css']) await copyFile('src/' + file, 'dist/' + file);

await copyFile('../../LICENSES/beautiful-ui.txt', 'dist/beautiful-ui.txt');
