import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// macOS links its temp folder and Windows may shorten its name. Tests that are
// about such aliases create their own.
process.env.TMPDIR = process.env.TEMP = process.env.TMP = realpathSync.native(tmpdir());

// Commands fall back to the per-user store, so without this the suite would
// read the developer's real sessions.
const home = mkdtempSync(path.join(tmpdir(), 'aladeen-test-home-'));
process.env.ALADEEN_HOME = home;
afterAll(() => rmSync(home, { recursive: true, force: true }));
