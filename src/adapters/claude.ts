import { BaseProviderAdapter } from './base.js';
import type { PreflightResult, SessionOptions, AdapterCapabilities } from './types.js';
import { resolveBinary } from '../engine/binary-resolver.js';
import { runCliPreflight } from './preflight.js';

export class ClaudeAdapter extends BaseProviderAdapter {
  id = 'claude';
  name = 'Claude Code';

  async preflight(): Promise<PreflightResult> {
    return runCliPreflight({
      providerName: this.name,
      binary: 'claude',
      versionArgs: ['--version'],
      authEnvVars: ['ANTHROPIC_API_KEY'],
      installHint: 'Install Claude Code and ensure the `claude` command is on PATH.',
      authHint: 'Set ANTHROPIC_API_KEY or complete Claude Code interactive login before starting a session.',
    });
  }

  async startSession(options: SessionOptions) {
    return this.startPtySession(resolveBinary('claude'), [], options);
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
    };
  }
}
