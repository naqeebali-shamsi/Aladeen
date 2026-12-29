/**
 * CompletionDetector — Detects when a CLI agent has finished its task.
 *
 * Strategy hierarchy (best to worst):
 *   1. Headless mode: process exit IS the completion signal (preferred)
 *   2. Streaming JSON: parse real-time events for turn.completed / result
 *   3. PTY quiescence: fallback for CLIs without headless support
 *
 * Each CLI adapter should declare which strategy it supports via
 * AdapterCapabilities.headlessMode.
 */

import { type ChildProcess } from 'child_process';
import crossSpawn from 'cross-spawn';
import { resolveBinary } from './binary-resolver.js';

// ─── Types ───────────────────────────────────────────────────────────────────


/** CLI-specific configuration for headless execution. */
export interface HeadlessConfig {
  /** The CLI binary name (e.g., 'claude', 'codex', 'gemini') */
  binary: string;
  /** Build the argument list for a headless invocation */
  buildArgs(prompt: string, options: HeadlessOptions): string[];
  /** Parse the process stdout into a structured result */
  parseOutput(stdout: string, exitCode: number): HeadlessResult;
}

export interface HeadlessOptions {
  cwd: string;
  env?: Record<string, string>;
  /** Tool whitelist (maps to --allowedTools, --full-auto, etc.) */
  allowedTools?: string[];
  /** Additional system prompt to append */
  systemPrompt?: string;
  /** Resume a previous session by ID */
  resumeSessionId?: string;
  /** Timeout in ms (enforced by CompletionDetector, not the CLI) */
  timeoutMs?: number;
  /** Request JSON output format */
  outputFormat?: 'text' | 'json' | 'stream-json';
}

export interface HeadlessResult {
  /** Whether the agent completed successfully */
  success: boolean;
  /** The agent's text response */
  response: string;
  /** Session ID for potential resume */
  sessionId?: string;
  /** Token usage if available */
  usage?: { inputTokens?: number; outputTokens?: number };
  /** Raw exit code */
  exitCode: number;
  /** Error message if failed */
  error?: string;
  /** Full structured output (parsed JSON) */
  raw?: unknown;
}


// ─── CLI Configurations ──────────────────────────────────────────────────────

export const CLAUDE_CONFIG: HeadlessConfig = {
  binary: 'claude',

  buildArgs(prompt: string, options: HeadlessOptions): string[] {
    const args = ['-p', prompt];

    const format = options.outputFormat ?? 'json';
    args.push('--output-format', format);

    if (options.allowedTools?.length) {
      args.push('--allowedTools', options.allowedTools.join(','));
    }

    if (options.systemPrompt) {
      args.push('--append-system-prompt', options.systemPrompt);
    }

    if (options.resumeSessionId) {
      args.push('--resume', options.resumeSessionId);
    }

    return args;
  },

  parseOutput(stdout: string, exitCode: number): HeadlessResult {
    if (exitCode !== 0) {
      return {
        success: false,
        response: '',
        exitCode,
        error: `Claude exited with code ${exitCode}: ${stdout.slice(0, 500)}`,
      };
    }

    // Try parsing as JSON (--output-format json)
    try {
      const parsed = JSON.parse(stdout);
      return {
        success: true,
        response: parsed.result ?? parsed.structured_output ?? stdout,
        sessionId: parsed.session_id,
        usage: parsed.usage
          ? { inputTokens: parsed.usage.input_tokens, outputTokens: parsed.usage.output_tokens }
          : undefined,
        exitCode,
        raw: parsed,
      };
    } catch {
      // Plain text output
      return { success: true, response: stdout.trim(), exitCode };
    }
  },

};

export const CODEX_CONFIG: HeadlessConfig = {
  binary: 'codex',

  buildArgs(prompt: string, options: HeadlessOptions): string[] {
    const args = ['exec'];

    if (options.outputFormat === 'json' || options.outputFormat === 'stream-json') {
      args.push('--json');
    }

    if (options.allowedTools?.length) {
      // Codex uses --full-auto for allowing edits; tool-level granularity isn't exposed the same way
      args.push('--full-auto');
    }

    if (options.resumeSessionId) {
      args.push('resume', options.resumeSessionId);
    }

    // Prompt goes last
    args.push(prompt);

    return args;
  },

  parseOutput(stdout: string, exitCode: number): HeadlessResult {
    if (exitCode !== 0) {
      return {
        success: false,
        response: '',
        exitCode,
        error: `Codex exited with code ${exitCode}: ${stdout.slice(0, 500)}`,
      };
    }

    // Codex --json emits JSON Lines; find the last item.completed or turn.completed
    const lines = stdout.trim().split('\n');
    let response = '';
    let usage: HeadlessResult['usage'];

    for (const line of lines) {
      try {
        const event = JSON.parse(line);
        if (event.type === 'item.completed' && event.item?.text) {
          response = event.item.text;
        }
        if (event.type === 'turn.completed' && event.usage) {
          usage = {
            inputTokens: event.usage.input_tokens,
            outputTokens: event.usage.output_tokens,
          };
        }
      } catch {
        // Non-JSON line (progress text to stderr leaked to stdout); ignore
      }
    }

    // If no JSON parsed, the whole stdout is the plain text response
    if (!response) {
      response = stdout.trim();
    }

    return { success: true, response, usage, exitCode };
  },

};

export const GEMINI_CONFIG: HeadlessConfig = {
  binary: 'gemini',

  buildArgs(prompt: string, options: HeadlessOptions): string[] {
    const args: string[] = [];

    const format = options.outputFormat ?? 'json';
    if (format === 'json') {
      args.push('--output-format', 'json');
    } else if (format === 'stream-json') {
      args.push('--output-format', 'streaming-json');
    }

    if (options.allowedTools?.length) {
      // Gemini uses --yolo for unattended execution
      args.push('--yolo');
    }

    // Prompt as positional argument (triggers headless mode)
    args.push(prompt);

    return args;
  },

  parseOutput(stdout: string, exitCode: number): HeadlessResult {
    // Gemini exit codes: 0=success, 1=general error, 42=input error, 53=turn limit
    if (exitCode !== 0) {
      const errorType =
        exitCode === 42 ? 'input error' :
        exitCode === 53 ? 'turn limit exceeded' :
        'general error';
      return {
        success: false,
        response: '',
        exitCode,
        error: `Gemini ${errorType} (exit ${exitCode}): ${stdout.slice(0, 500)}`,
      };
    }

    try {
      const parsed = JSON.parse(stdout);
      return {
        success: true,
        response: parsed.response ?? stdout,
        usage: parsed.stats
          ? { inputTokens: parsed.stats.input_tokens, outputTokens: parsed.stats.output_tokens }
          : undefined,
        exitCode,
        raw: parsed,
      };
    } catch {
      return { success: true, response: stdout.trim(), exitCode };
    }
  },

};

/**
 * SST opencode adapter — universal agentic CLI that handles its own tool loop
 * (Read/Write/Edit/Bash + MCP) and supports any provider via `provider/model`
 * format (anthropic, openai, ollama, openrouter, etc).
 *
 * Picks model from env var `OPENCODE_MODEL` (e.g. `ollama/qwen2.5-coder:14b`)
 * or falls back to a sensible Anthropic default. Always passes
 * `--dangerously-skip-permissions` so the agent runs unattended.
 *
 * Surfaced by the Audex dogfood: this is the path to multi-provider support
 * (especially local-first via Ollama) without building an in-process agent.
 */
export const OPENCODE_CONFIG: HeadlessConfig = {
  binary: 'opencode',
  buildArgs(prompt: string, _options: HeadlessOptions): string[] {
    const model = process.env['OPENCODE_MODEL'] ?? 'anthropic/claude-sonnet-4-5';
    // `run` takes the prompt as a positional message; --dangerously-skip-permissions
    // is required for unattended file writes (matches the same flag we already
    // use implicitly via Claude's --allowedTools).
    return ['run', prompt, '--model', model, '--dangerously-skip-permissions'];
  },
  parseOutput(stdout: string, exitCode: number): HeadlessResult {
    if (exitCode !== 0) {
      return {
        success: false,
        response: '',
        exitCode,
        error: `opencode exited with code ${exitCode}: ${stdout.slice(0, 500)}`,
      };
    }
    // opencode's default output mixes a progress banner with the model's text.
    // The requiresFileChanges gate in AgenticExecutor is the real success
    // gate; we just preserve the response text so logs/postrun show what the
    // agent said. ANSI escape sequences are common — the consumer can strip if needed.
    return { success: true, response: stdout.trim(), exitCode };
  },
};

export const LOCAL_OLLAMA_CONFIG: HeadlessConfig = {
  binary: 'ollama',
  buildArgs(prompt: string, _options: HeadlessOptions): string[] {
    // NOTE: uses default model alias "qwen2.5-coder:14b" unless overridden by OLLAMA_MODEL.
    const model = process.env['OLLAMA_MODEL'] ?? 'qwen2.5-coder:14b';
    return ['run', model, prompt];
  },
  parseOutput(stdout: string, exitCode: number): HeadlessResult {
    if (exitCode !== 0) {
      return {
        success: false,
        response: '',
        exitCode,
        error: `Ollama exited with code ${exitCode}: ${stdout.slice(0, 500)}`,
      };
    }
    return { success: true, response: stdout.trim(), exitCode };
  },
};

export const LOCAL_LLAMA_CPP_CONFIG: HeadlessConfig = {
  binary: 'llama-cli',
  buildArgs(prompt: string, _options: HeadlessOptions): string[] {
    return ['-p', prompt];
  },
  parseOutput(stdout: string, exitCode: number): HeadlessResult {
    if (exitCode !== 0) {
      return {
        success: false,
        response: '',
        exitCode,
        error: `llama-cli exited with code ${exitCode}: ${stdout.slice(0, 500)}`,
      };
    }
    return { success: true, response: stdout.trim(), exitCode };
  },
};

/** Registry mapping adapter IDs to their headless configs. */
export const HEADLESS_CONFIGS: Record<string, HeadlessConfig> = {
  claude: CLAUDE_CONFIG,
  codex: CODEX_CONFIG,
  gemini: GEMINI_CONFIG,
  opencode: OPENCODE_CONFIG,
  'local-ollama': LOCAL_OLLAMA_CONFIG,
  'local-llama-cpp': LOCAL_LLAMA_CPP_CONFIG,
};

// ─── CompletionDetector ──────────────────────────────────────────────────────

/**
 * Executes a CLI agent in headless mode and detects completion via process exit.
 *
 * This is the primary strategy for agentic node execution. The process exit
 * is the completion signal — no PTY parsing, no prompt detection, no quiescence
 * heuristics needed.
 *
 * For interactive TUI use, the existing PTY-based adapters remain unchanged.
 */
export class CompletionDetector {
  private activeProcess: ChildProcess | null = null;
  private abortController: AbortController | null = null;

  /**
   * Execute a prompt via headless CLI and wait for completion.
   * Returns when the process exits (success or failure).
   */
  async execute(
    adapterId: string,
    prompt: string,
    options: HeadlessOptions,
  ): Promise<HeadlessResult> {
    const config = HEADLESS_CONFIGS[adapterId];
    if (!config) {
      return {
        success: false,
        response: '',
        exitCode: -1,
        error: `No headless config for adapter: "${adapterId}". Supported: ${Object.keys(HEADLESS_CONFIGS).join(', ')}`,
      };
    }

    const args = config.buildArgs(prompt, options);
    this.abortController = new AbortController();

    return new Promise<HeadlessResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      let proc: ChildProcess;
      try {
        proc = crossSpawn(resolveBinary(config.binary), args, {
          cwd: options.cwd,
          env: options.env ? { ...process.env, ...options.env } : process.env,
          signal: this.abortController!.signal,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        // spawn can throw synchronously (Node 20.12+ rejects .cmd/.bat
        // without shell:true via CVE-2024-27980 patch — cross-spawn handles
        // this, but the catch is defense-in-depth so any spawn-time failure
        // surfaces as a HeadlessResult instead of corrupting the run state).
        resolve({
          success: false,
          response: '',
          exitCode: -1,
          error: `Failed to spawn ${config.binary}: ${err instanceof Error ? err.message : String(err)}`,
        });
        return;
      }

      this.activeProcess = proc;

      // Timeout enforcement
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      if (options.timeoutMs) {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          proc.kill('SIGTERM');
          // Give it 5s to clean up, then force kill
          setTimeout(() => {
            if (!proc.killed) proc.kill('SIGKILL');
          }, 5000);
        }, options.timeoutMs);
      }

      proc.stdout!.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        stdout += text;

      });

      proc.stderr!.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      proc.on('close', (code: number | null) => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        this.activeProcess = null;

        const exitCode = code ?? 1;

        if (timedOut) {
          resolve({
            success: false,
            response: stdout,
            exitCode,
            error: `Timed out after ${options.timeoutMs}ms. Partial output: ${stdout.slice(0, 500)}`,
          });
          return;
        }

        const result = config.parseOutput(stdout, exitCode);

        // Append stderr info if there's an error
        if (!result.success && stderr) {
          result.error = `${result.error ?? ''}\nstderr: ${stderr.slice(0, 500)}`.trim();
        }

        resolve(result);
      });

      proc.on('error', (err: Error) => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        this.activeProcess = null;

        // AbortError means we cancelled intentionally
        if (err.name === 'AbortError') {
          resolve({
            success: false,
            response: '',
            exitCode: -1,
            error: 'Execution was cancelled',
          });
          return;
        }

        resolve({
          success: false,
          response: '',
          exitCode: -1,
          error: `Failed to spawn ${config.binary}: ${err.message}`,
        });
      });
    });
  }

  /**
   * Cancel the currently running process.
   */
  cancel(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  /**
   * Check if a process is currently running.
   */
  isRunning(): boolean {
    return this.activeProcess !== null && !this.activeProcess.killed;
  }
}

