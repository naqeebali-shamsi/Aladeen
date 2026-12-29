#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { globalConfigDir } from '../config/paths.js';
import { startBackgroundSync } from '../observability/background-sync.js';
import { buildServer } from './server.js';

// Entry point for the aladeen-mcp bin: the MCP server on stdio, started by the
// host tool. `aladeen connect` registers it.
//
//   --sync          also bring the session store up to date in the background
//   --store <dir>   use this store instead of ~/.aladeen

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { sync: { type: 'boolean' }, store: { type: 'string' } } });
  if (values.store) process.env.ALADEEN_HOME = values.store;
  const sync = values.sync
    ? startBackgroundSync({ cliFile: fileURLToPath(new URL('../cli.js', import.meta.url)), dataDir: globalConfigDir() })
    : undefined;
  const server = buildServer({ repoRoot: process.cwd(), sync });
  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  // stdout carries the protocol, so problems go to stderr.
  process.stderr.write(`aladeen-mcp fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
