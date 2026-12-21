import { z } from 'zod';
import { text } from 'node:stream/consumers';
import type { Operation } from './domain-tools';
import { closeScriptDatabase } from '@dela-agent/platform/data/local';

export async function runSkillScript(commands: Record<string, Operation>): Promise<void> {
  try {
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
