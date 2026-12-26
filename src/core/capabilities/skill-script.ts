import { z } from 'zod';
import { setGlobalProxyFromEnv } from 'node:http';
import { text } from 'node:stream/consumers';
import type { Operation } from './domain-tools';
import { closeScriptDatabase } from '../data/local';
import { proxyEnvironmentKey } from '../ports';

export async function runSkillScript(commands: Record<string, Operation>): Promise<void> {
  try {
    // 只有随包脚本走此入口。Node 启动时已经选好代理，单纯删除环境变量不会取消它。
    if (process.env.NODE_USE_ENV_PROXY === '1') {
      setGlobalProxyFromEnv({ ...process.env, no_proxy: '*' });
      for (const key of Object.keys(process.env)) {
        if (proxyEnvironmentKey.test(key)) delete process.env[key];
      }
    }
    const [name = 'help', json = '{}'] = process.argv.slice(2);
    if (name === 'help' || name === '--help') {
      console.log(
        JSON.stringify(
          Object.entries(commands).map(([name, command]) => ({
            name,
            description: command.description,
            parameters: z.toJSONSchema(command.schema, { io: 'input' }),
          })),
        ),
      );
      return;
    }
    const command = commands[name];
    if (!command) throw new Error(`Unknown operation: ${name}. Run help for available operations.`);
    const result = await command.execute(
      JSON.parse(json === '-' ? await text(process.stdin) : json),
    );
    console.log(JSON.stringify({ ok: true, result }));
  } catch (error) {
    console.error(
      JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : 'Script failed.',
      }),
    );
    process.exitCode = 1;
  } finally {
    closeScriptDatabase();
  }
}
