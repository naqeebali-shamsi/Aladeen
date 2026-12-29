import { describe, expect, it } from 'vitest';
import { buildWindowsTaskXml } from './windows-task.js';

describe('Windows task XML', () => {
  it('creates a hidden least-privilege idle-gated task that runs daemon once', () => {
    const xml = buildWindowsTaskXml({
      repoRoot: 'N:/Aladeen',
      window: '02:00-06:00',
      startTime: '02:00',
      minIdleMinutes: 30,
      minIntervalHours: 22,
      waitTimeoutHours: 3,
      cliPath: 'N:/Aladeen/dist/cli.js',
      nodePath: 'C:/Program Files/nodejs/node.exe',
    });

    expect(xml).toContain('<RunOnlyIfIdle>true</RunOnlyIfIdle>');
    expect(xml).toContain('<Hidden>true</Hidden>');
    expect(xml).toContain('<Duration>PT30M</Duration>');
    expect(xml).toContain('<WaitTimeout>PT3H</WaitTimeout>');
    expect(xml).toContain('daemon once');
    expect(xml).toContain('--window &quot;02:00-06:00&quot;');
    expect(xml).toContain('--min-interval-hours 22');
    expect(xml).toContain('--quiet');
  });
});
