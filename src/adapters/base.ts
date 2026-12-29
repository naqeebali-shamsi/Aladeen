import type { IProviderAdapter, PreflightResult, SessionOptions, SessionEvent, AdapterCapabilities } from './types.js';
import type { IPty } from 'node-pty';
import { PtyRuntime } from '../runtime/pty.js';

export abstract class BaseProviderAdapter implements IProviderAdapter {
  abstract id: string;
  abstract name: string;
  protected pty: IPty | null = null;
  protected eventEmitter: ((event: SessionEvent) => void) | null = null;

  abstract preflight(): Promise<PreflightResult>;
  abstract startSession(options: SessionOptions): Promise<{
    pty: IPty;
    emitter: (event: SessionEvent) => void;
  }>;

  protected async startPtySession(
    command: string,
    args: string[],
    options: SessionOptions,
  ): Promise<{ pty: IPty; emitter: (event: SessionEvent) => void }> {
    this.eventEmitter = () => {};
    const ptyProcess = PtyRuntime.spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
    });
    const transformer = PtyRuntime.createEventTransformer(this.eventEmitter);
    ptyProcess.onData((data: string) => transformer.onData(data));
    ptyProcess.onExit(({ exitCode }: { exitCode: number }) => transformer.onExit(exitCode));
    this.pty = ptyProcess.pty;
    return { pty: this.pty, emitter: this.eventEmitter };
  }

  async sendInput(text: string): Promise<void> {
    if (!this.pty) {
      throw new Error(`Session not started for provider: ${this.id}`);
    }
    this.pty.write(text + '\r');
  }

  async interrupt(): Promise<void> {
    if (!this.pty) return;
    this.pty.write('\x03');
  }

  async stop(): Promise<void> {
    if (this.pty) {
      this.pty.kill();
      this.pty = null;
    }
  }

  abstract health(): Promise<{
    status: 'healthy' | 'unhealthy' | 'unknown';
    latencyMs?: number;
    error?: string;
  }>;

  abstract capabilities(): AdapterCapabilities;

  protected emit(event: SessionEvent) {
    this.eventEmitter?.(event);
  }
}
