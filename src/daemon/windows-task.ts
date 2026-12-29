import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

export interface WindowsTaskOptions {
  repoRoot: string;
  taskName?: string;
  startTime?: string;
  window?: string;
  minIdleMinutes?: number;
  minIntervalHours?: number;
  waitTimeoutHours?: number;
  cliPath?: string;
  nodePath?: string;
  force?: boolean;
}

export async function installWindowsTask(opts: WindowsTaskOptions): Promise<{ taskName: string; stdout: string; stderr: string }> {
  if (process.platform !== 'win32') throw new Error('Windows Task Scheduler install is only available on Windows.');
  const taskName = opts.taskName ?? 'Aladeen Nightly Idle Maintenance';
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aladeen-task-'));
  const xmlPath = path.join(dir, 'task.xml');
  try {
    await writeFile(xmlPath, buildWindowsTaskXml(opts), 'utf-16le');
    const args = ['/Create', '/TN', taskName, '/XML', xmlPath];
    if (opts.force !== false) args.push('/F');
    const { stdout, stderr } = await execFileAsync('schtasks.exe', args, { timeout: 30_000 });
    return { taskName, stdout, stderr };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function buildWindowsTaskXml(opts: WindowsTaskOptions): string {
  const startTime = opts.startTime ?? (opts.window ?? '01:00-05:00').split('-')[0];
  const idleMinutes = opts.minIdleMinutes ?? 20;
  const waitHours = opts.waitTimeoutHours ?? 4;
  const cliPath = opts.cliPath ?? defaultCliPath();
  const nodePath = opts.nodePath ?? process.execPath;
  const args = [
    quoteArg(cliPath),
    'daemon',
    'once',
    '--repo-root', quoteArg(path.resolve(opts.repoRoot)),
    '--window', quoteArg(opts.window ?? `${startTime}-05:00`),
    '--min-idle-minutes', String(idleMinutes),
    '--min-interval-hours', String(opts.minIntervalHours ?? 20),
    '--wait',
    '--quiet',
  ].join(' ');

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Runs Aladeen maintenance only during the late-hour idle window.</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>${todayBoundary(startTime)}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>true</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>true</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfIdle>true</RunOnlyIfIdle>
    <IdleSettings>
      <Duration>PT${idleMinutes}M</Duration>
      <WaitTimeout>PT${waitHours}H</WaitTimeout>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <ExecutionTimeLimit>PT6H</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>${xml(nodePath)}</Command><Arguments>${xml(args)}</Arguments></Exec>
  </Actions>
</Task>
`;
}

export function defaultCliPath(): string {
  return fileURLToPath(new URL('../cli.js', import.meta.url));
}

function todayBoundary(hhmm: string): string {
  if (!/^\d{1,2}:\d{2}$/.test(hhmm)) throw new Error(`Invalid task start time "${hhmm}"; expected HH:MM`);
  const [h, m] = hhmm.split(':').map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) throw new Error(`Invalid task start time "${hhmm}"`);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
}

function quoteArg(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function xml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
