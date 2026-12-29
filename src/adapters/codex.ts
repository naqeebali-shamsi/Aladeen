import { BaseProviderAdapter } from './base.js';
import type { PreflightResult, SessionOptions, AdapterCapabilities } from './types.js';
import { resolveBinary } from '../engine/binary-resolver.js';
import { runCliPreflight } from './preflight.js';

export class CodexAdapter extends BaseProviderAdapter {
  id = 'codex';
  name = 'Codex CLI';

  async preflight(): Promise<PreflightResult> {
    return runCliPreflight({
      providerName: this.name,
      binary: 'codex',
      versionArgs: ['--version'],
      authEnvVars: ['OPENAI_API_KEY'],
      installHint: 'Install Codex CLI and ensure the `codex` command is on PATH.',
      authHint: 'Set OPENAI_API_KEY or complete Codex CLI sign-in before starting a session.',
    });
  }

  async startSession(options: SessionOptions) {
    return this.startPtySession(resolveBinary('codex'), [], options);
  }

  async health() {
    const result = await this.preflight();
    return result.success
      ? { status: 'healthy' as const }
      : { status: 'unhealthy' as const, error: result.message };
  }

  capabilities(): AdapterCapabilities {
    return {
      supportsTools: true,
      supportsStreaming: true,
      supportsWSL: true,
    };
  }
}
