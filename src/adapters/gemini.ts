import { BaseProviderAdapter } from './base.js';
import type { PreflightResult, SessionOptions, AdapterCapabilities } from './types.js';
import { resolveBinary } from '../engine/binary-resolver.js';
import { runCliPreflight } from './preflight.js';

export class GeminiAdapter extends BaseProviderAdapter {
  id = 'gemini';
  name = 'Gemini CLI';

  async preflight(): Promise<PreflightResult> {
    return runCliPreflight({
      providerName: this.name,
      binary: 'gemini',
      versionArgs: ['--version'],
      authEnvVars: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS'],
      installHint: 'Install Gemini CLI and ensure the `gemini` command is on PATH.',
      authHint: 'Set GEMINI_API_KEY, GOOGLE_API_KEY, or GOOGLE_APPLICATION_CREDENTIALS, or complete Gemini CLI login before starting a session.',
    });
  }

  async startSession(options: SessionOptions) {
    return this.startPtySession(resolveBinary('gemini'), ['chat'], options);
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
