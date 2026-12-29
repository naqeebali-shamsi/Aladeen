import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runMaintenance, type MaintenanceDeps, type MaintenanceOptions, type MaintenanceResult } from './maintenance.js';
const execFileAsync = promisify(execFile);

export interface DaemonState {
  lastRunAt?: string;
  lastResult?: MaintenanceResult;
}

export interface IdleDecision {
  ok: boolean;
  reason: 'ready' | 'outside-window' | 'recently-ran' | 'not-idle' | 'idle-unknown';
}

export interface IdleCheck {
  now: Date;
  window: string;
  minIdleMinutes: number;
  minIntervalHours: number;
  lastRunAt?: string;
  idleSeconds: number | null;
  allowUnknownIdle?: boolean;
}

export interface OnceOptions extends MaintenanceOptions {
  window?: string;
  minIdleMinutes?: number;
  minIntervalHours?: number;
  stateFile?: string;
  wait?: boolean;
  checkIntervalMs?: number;
  allowUnknownIdle?: boolean;
  idleSeconds?: () => Promise<number | null>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

export async function runDaemonOnce(opts: OnceOptions, deps: MaintenanceDeps = {}): Promise<{ ran: boolean; decision: IdleDecision; result?: MaintenanceResult }> {
  const stateFile = opts.stateFile ?? defaultStateFile(opts.repoRoot);
  const state = await readDaemonState(stateFile);
  const idle = opts.idleSeconds ?? getSystemIdleSeconds;
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const window = opts.window ?? '01:00-05:00';
  const minIdleMinutes = opts.minIdleMinutes ?? 20;
  const minIntervalHours = opts.minIntervalHours ?? 20;
  const nowFn = opts.now ?? (() => new Date());
  const checkIntervalMs = opts.checkIntervalMs ?? 5 * 60_000;

  while (true) {
    const now = nowFn();
    const decision = shouldRunNow({
      now,
      window,
      minIdleMinutes,
      minIntervalHours,
      lastRunAt: state.lastRunAt,
      idleSeconds: await idle(),
      allowUnknownIdle: opts.allowUnknownIdle,
    });
    if (decision.ok) {
      const result = await runMaintenance(opts, { ...deps, now: deps.now ?? nowFn });
      await writeDaemonState(stateFile, { lastRunAt: result.finishedAt, lastResult: result });
      return { ran: true, decision, result };
    }
    if (!opts.wait || decision.reason === 'recently-ran') {
      return { ran: false, decision };
    }
    if (decision.reason === 'outside-window' && !willEnterWindowToday(now, window)) {
      return { ran: false, decision };
    }
    await sleep(checkIntervalMs);
  }
}

export function shouldRunNow(input: IdleCheck): IdleDecision {
  if (!isWithinWindow(input.now, input.window)) return { ok: false, reason: 'outside-window' };
  if (input.lastRunAt) {
    const last = Date.parse(input.lastRunAt);
    const ageHours = Number.isFinite(last) ? (input.now.getTime() - last) / 3_600_000 : Infinity;
    if (ageHours < input.minIntervalHours) return { ok: false, reason: 'recently-ran' };
  }
  if (input.idleSeconds == null) {
    return input.allowUnknownIdle ? { ok: true, reason: 'ready' } : { ok: false, reason: 'idle-unknown' };
  }
  if (input.idleSeconds < input.minIdleMinutes * 60) return { ok: false, reason: 'not-idle' };
  return { ok: true, reason: 'ready' };
}

export function isWithinWindow(now: Date, window: string): boolean {
  const [start, end] = parseWindow(window);
  const minute = now.getHours() * 60 + now.getMinutes();
  return start <= end
    ? minute >= start && minute < end
    : minute >= start || minute < end;
}

export function willEnterWindowToday(now: Date, window: string): boolean {
  const [start, end] = parseWindow(window);
  const minute = now.getHours() * 60 + now.getMinutes();
  if (start <= end) return minute < end;
  return minute < end || minute < start;
}

export async function getSystemIdleSeconds(): Promise<number | null> {
  if (process.platform !== 'win32') return null;
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class AladeenIdle {
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  public static uint IdleMs() {
    LASTINPUTINFO lii = new LASTINPUTINFO();
    lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref lii)) return 0;
    return ((uint)Environment.TickCount - lii.dwTime);
  }
}
"@
[AladeenIdle]::IdleMs()
`;
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', script], { timeout: 10_000 });
    const ms = Number(stdout.trim());
    return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : null;
  } catch {
    return null;
  }
}

export function defaultStateFile(repoRoot: string): string {
  return path.join(repoRoot, '.aladeen', 'daemon', 'state.json');
}

export async function readDaemonState(filePath: string): Promise<DaemonState> {
  try {
    return JSON.parse(await readFile(filePath, 'utf-8')) as DaemonState;
  } catch {
    return {};
  }
}

export async function writeDaemonState(filePath: string, state: DaemonState): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(state, null, 2), 'utf-8');
}

function parseWindow(window: string): [number, number] {
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(window);
  if (!m) throw new Error(`Invalid daemon window "${window}"; expected HH:MM-HH:MM`);
  const start = toMinute(Number(m[1]), Number(m[2]));
  const end = toMinute(Number(m[3]), Number(m[4]));
  return [start, end];
}

function toMinute(hour: number, minute: number): number {
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) throw new Error('Invalid daemon time window');
  return hour * 60 + minute;
}
