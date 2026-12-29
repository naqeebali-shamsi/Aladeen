import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const FRESH_MS = 60_000;

/**
 * Brings the store up to date in a separate process, so parsing large logs
 * never blocks the server. Resolves when it ends; failures are not fatal.
 */
export async function startBackgroundSync(opts: { cliFile: string; dataDir: string; now?: () => number }): Promise<void> {
  const last = await stat(path.join(opts.dataDir, 'ingested', 'sync-state.json')).then((info) => info.mtimeMs, () => 0);
  if ((opts.now ?? Date.now)() - last < FRESH_MS) return;
  // Detached: closing the tool must not cut a first import short.
  const child = spawn(process.execPath, [opts.cliFile, 'sync', '--quiet'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  await once(child, 'exit').catch(() => undefined);
}
