import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// Commands fall back to the per-user store, so without this the suite would
// read the developer's real sessions.
const home = mkdtempSync(path.join(tmpdir(), 'aladeen-test-home-'));
process.env.ALADEEN_HOME = home;
afterAll(() => rmSync(home, { recursive: true, force: true }));
