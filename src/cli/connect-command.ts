import { createInterface } from 'node:readline/promises';
import type { Command } from 'commander';
import type { ServerCommand } from '../connect/config-edit.js';
import {
  applyChange, currentEnvironment, listTools, planChange, selectTools, serverCommand,
  type ConnectAction, type ConnectPlan,
} from '../connect/connect.js';
import { globalConfigDir } from '../config/paths.js';
import { userStorage } from '../observability/storage.js';

export function registerConnectCommands(program: Command): void {
  for (const [action, description] of [
    ['connect', 'Let your AI tools share handoffs and history. Shows every change before making it.'],
    ['disconnect', 'Remove Aladeen from your AI tools.'],
  ] as const) {
    program.command(`${action} [tools...]`).description(`${description} Tools: codex, omp, claude-code, claude-desktop, or claude for both.`)
      .option('-y, --yes', 'Make the changes without asking.')
      .action(async (tools: string[], opts: { yes?: boolean }) => {
        try { await run(action, tools, opts.yes === true); } catch (error) {
          console.error(error instanceof Error ? error.message : String(error));
          process.exitCode = 1;
        }
      });
  }
}

function commandLine(server: ServerCommand): string {
  return [server.command, ...server.args].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(' ');
}

function describe(plan: ConnectPlan): string {
  const lines = [plan.tool.label, `  File: ${plan.tool.file}`];
  if (plan.change === 'none') lines.push('  No change needed.');
  if (plan.change === 'blocked') lines.push(`  Skipped: ${plan.problem}`);
  if (plan.change === 'add') lines.push('  Add one "aladeen" entry.');
  if (plan.change === 'update') lines.push('  Update the "aladeen" entry.', `  It runs now: ${plan.current ? commandLine(plan.current) : 'unknown'}`);
  if (plan.change === 'remove') lines.push('  Remove the "aladeen" entry.');
  return lines.join('\n');
}

async function confirm(question: string): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await prompt.question(question)).trim()); } finally { prompt.close(); }
}

async function run(action: ConnectAction, names: string[], yes: boolean): Promise<void> {
  const selected = selectTools(names);
  const targets = listTools(currentEnvironment()).filter((tool) => (selected.length ? selected.includes(tool.name) : tool.installed));
  const missing = targets.filter((tool) => !tool.installed);
  if (missing.length) throw new Error(`Not found on this computer: ${missing.map((tool) => tool.label).join(', ')}.`);
  if (!targets.length) { console.log('No supported tools found. Aladeen can connect Codex, OMP, Claude Code and Claude Desktop.'); return; }

  const server = action === 'connect' ? serverCommand() : undefined;
  const plans = await Promise.all(targets.map((tool) => planChange(tool, action, server)));
  console.log(plans.map(describe).join('\n\n'));
  if (plans.some((plan) => plan.change === 'blocked')) process.exitCode = 1;
  const changes = plans.filter((plan) => plan.change !== 'none' && plan.change !== 'blocked');
  if (!changes.length) { console.log('\nNothing to change.'); return; }

  if (server) {
    console.log(`\nEach tool will start: ${commandLine(server)}`);
    console.log(`When a tool starts, this also updates your session history in ${globalConfigDir()}.`);
    console.log('Aladeen uploads nothing. What a tool reads from it goes to that tool\'s AI provider, like the rest of your chat.');
  }
  console.log('Everything else in these files stays as it is.');
  if (!yes) {
    if (!process.stdin.isTTY) { console.log('\nNothing changed. Add --yes to make these changes.'); return; }
    if (!await confirm('\nMake these changes? [y/N] ')) { console.log('Nothing changed.'); return; }
  }

  console.log('');
  for (const plan of changes) {
    try {
      await applyChange(plan);
      console.log(`${action === 'connect' ? 'Connected' : 'Disconnected'}: ${plan.tool.label}`);
    } catch (error) {
      console.error(`Failed: ${plan.tool.label}. ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
  console.log('Restart these tools to finish.');
  if (action === 'connect') {
    if (!(await userStorage().listSessionIds()).length) console.log('Then run `aladeen sync` once to import your existing sessions.');
    console.log('To undo: aladeen disconnect');
  }
}
