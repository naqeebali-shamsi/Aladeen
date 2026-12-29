import os from 'node:os';
import type { Scrubbing } from './session-trace.js';

// Scrubbing strips secrets/home paths from text and truncates shell output
// before it enters a SessionTrace.
// Versioned so re-ingesting source artifacts with a newer scrubber produces
// strictly better traces. Inline markers look like [REDACTED:<reason>] for
// trivial grep + replay.

export const SCRUBBER_VERSIONS = {
  secret: '5',
  'path-home': '2',
  'env-value': '1',
  pii: '1',
  'file-content': '1',
  'shell-output': '1',
} as const;

// High-confidence secret patterns. False negatives are acceptable here (a
// stronger pass can be added later and re-run); false positives are not, so
// we keep patterns conservative.
const SECRET_PATTERNS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'openai-key', re: /\bsk-[A-Za-z0-9_-]{32,}\b/g },
  { name: 'github-pat', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { name: 'github-pat-classic', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { name: 'aws-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'google-api', re: /\bAIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g },
  { name: 'google-oauth', re: /\bGOCSPX-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g },
  { name: 'slack-token', re: /\b(?:xox[abprs]-|xapp-)[A-Za-z0-9-]{10,}\b/g },
  { name: 'slack-webhook', re: /\bhooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g },
  { name: 'stripe', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b/g },
  { name: 'npm', re: /\bnpm_[A-Za-z0-9]{20,}\b/g },
  { name: 'gitlab', re: /\bglpat-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g },
  { name: 'huggingface', re: /\bhf_[A-Za-z0-9]{20,}\b/g },
  { name: 'twilio', re: /\b(?:SK|AC)[a-fA-F0-9]{32}\b/g },
  { name: 'sendgrid', re: /\bSG\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { name: 'telegram', re: /\b[0-9]{8,12}:[A-Za-z0-9_-]{35}\b/g },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{5,2048}\.[A-Za-z0-9_-]{8,2048}\.(?:[A-Za-z0-9_-]{8,2048})?(?![A-Za-z0-9_-])/g },
  { name: 'private-key-block', re: /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z ]{0,40}PRIVATE KEY-----/g },
  // Tools often cut long output, leaving a key without its END line.
  { name: 'private-key-cut-off', re: /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----(?:\\{1,4}[nr]|[\sA-Za-z0-9+/=]){20,}/g },
];

const SECRET_NAME = /api_?key|secret|token|password|passwd|passphrase|pwd|private_?key|access_?key|(?:^|_)(?:pass|credentials|dsn)$/i;
const PASSPHRASE_NAME = /password|passwd|passphrase|pwd|secret/i;
const ENV_SECRET_NAME = /(?:^|_)(?:KEY|SECRET|TOKEN|PASS|PWD|PASSWORD|CREDENTIALS|DSN)$/;
const ASSIGNMENT = /(?:\\n|(?<![\w.-]))([A-Za-z_][\w.-]{0,127})(?:\\{0,3}["'])?([ \t]{0,128}[:=][ \t]{0,128})(?:\\{0,3}"([^"\r\n\\]{1,4096}?)[ \t]{0,128}\\{0,3}"|\\{0,3}'([^'\r\n\\]{1,4096}?)[ \t]{0,128}\\{0,3}'|([^\s"'`\\,;}\]]{1,4096}))/g;
const QUOTED_PAIR = /\\{0,3}(["'])([A-Za-z_][\w.-]{0,127})\\{0,3}\1([ \t]{0,128},[ \t]{0,128})\\{0,3}(["'])([^\r\n"'\\]{1,4096}?)[ \t]{0,128}\\{0,3}\4/g;
const URL_CREDENTIALS = /(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]{0,19}:\/\/)([^\s/:@]+:[^\s/@]+)@/g;
const URL_QUERY_SECRET = /([?&])([A-Za-z_][\w.-]{0,127})=([^&#\s"'`\\]{1,4096})/g;
const CURL_USER = /(\s(?:--user|-u)(?:[ \t]+|=)\\{0,3}["']?)([^:\s"'\\]{1,512}:)([^\s"'\\]{1,4096})/g;
const ACCESS_CODE = /(\baccess[ \t]{1,16}code[ \t]{0,128}:[ \t]{0,128})([^\s"',;]{1,4096})/gi;
const AUTHORIZATION = /(\bauthorization\s*:\s*(?:bearer|basic)\s+)[^\s"',;]+/gi;

function isPlaceholder(value: string, bare: boolean, envAssignment: boolean): boolean {
  return /^(?:process\.env\.|import\.meta\.env\.|\$\{|<|\[REDACTED:|your[-_]|x+$)/i.test(value)
    || (bare && (/^[\w$.]+\(/.test(value) || /^[A-Za-z_$][\w$]*[),]$/.test(value)
      || (!envAssignment && /^[A-Za-z_$][\w$]*$/.test(value) && (!/\d/.test(value) || value.length < 16))));
}

function isTokenCounter(key: string, value: string): boolean {
  return /tokens$/i.test(key)
    || (/(?:tokenizer|token_count|max_tokens?)$/i.test(key) && /^\d+(?:\.\d+)?$/.test(value));
}

export interface ScrubberOptions {
  // Override home directory for testing. Defaults to os.homedir().
  homeDir?: string;
  // Cap on tool/shell output length per scrubbed string. Default 2000.
  maxOutputChars?: number;
  preserveOutput?: boolean;
}

export interface ScrubResult {
  text: string;
  appliedPasses: Array<{ reason: keyof typeof SCRUBBER_VERSIONS; count: number }>;
}

export class Scrubber {
  private readonly homeDir: string;
  private readonly homePattern: RegExp | undefined;
  private readonly windowsHome: boolean;
  private readonly maxOutputChars: number;
  private readonly preserveOutput: boolean;

  constructor(opts: ScrubberOptions = {}) {
    this.homeDir = opts.homeDir ?? os.homedir();
    this.windowsHome = /^[A-Za-z]:[\\/]/.test(this.homeDir) || /^(?:\\\\|\/\/)/.test(this.homeDir);
    const escaped = [...this.homeDir].map(char =>
      this.windowsHome && (char === '/' || char === '\\') ? '[\\\\/]' : char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    ).join('');
    this.homePattern = escaped ? new RegExp(escaped, this.windowsHome ? 'gi' : 'g') : undefined;
    this.maxOutputChars = opts.maxOutputChars ?? 2000;
    this.preserveOutput = opts.preserveOutput ?? false;
  }

  // Scrub a message string (user input, agent reply, error message).
  scrubMessage(input: string): ScrubResult {
    return this.run(input, { truncate: false });
  }

  // Scrub shell/tool output. Same passes plus length cap.
  scrubOutput(input: string): ScrubResult {
    return this.run(input, { truncate: true });
  }

  // Scrub a path: strip home dir, leave the rest intact (paths are
  // high-signal for replay and rarely contain secrets).
  scrubPath(input: string): string {
    return this.replaceHome(input, true);
  }

  // Scrub strings in nested tool-call arguments without changing other values.
  scrubArgs(args: Record<string, unknown>): Record<string, unknown> {
    const scrubValue = (value: unknown, key?: string): unknown => {
      if (typeof value === 'string') {
        return key && (SECRET_NAME.test(key) || ENV_SECRET_NAME.test(key)) && !isTokenCounter(key, value)
          ? '[REDACTED:secret]' : this.run(value, { truncate: false }).text;
      }
      if (Array.isArray(value)) return value.map((item: unknown) => scrubValue(item));
      if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubValue(v, k)]));
      }
      return value;
    };
    return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, scrubValue(value, key)]));
  }

  // Declarative summary of which passes the scrubber would apply. Stored in
  // SessionTrace.scrubbing so consumers know what was attempted.
  manifest(): Scrubbing {
    return {
      passes: [
        { reason: 'secret', version: SCRUBBER_VERSIONS.secret },
        { reason: 'path-home', version: SCRUBBER_VERSIONS['path-home'] },
        { reason: 'shell-output', version: SCRUBBER_VERSIONS['shell-output'] },
      ],
    };
  }

  private run(input: string, opts: { truncate: boolean }): ScrubResult {
    const counts: Record<keyof typeof SCRUBBER_VERSIONS, number> = {
      secret: 0,
      'path-home': 0,
      'env-value': 0,
      pii: 0,
      'file-content': 0,
      'shell-output': 0,
    };

    let text = input;

    for (const { re } of SECRET_PATTERNS) {
      text = text.replace(re, () => {
        counts.secret += 1;
        return '[REDACTED:secret]';
      });
    }

    text = text.replace(URL_CREDENTIALS, (_match, scheme: string) => {
      counts.secret += 1;
      return `${scheme}[REDACTED:secret]@`;
    });
    text = text.replace(AUTHORIZATION, (_match, prefix: string) => {
      counts.secret += 1;
      return `${prefix}[REDACTED:secret]`;
    });
    text = text.replace(URL_QUERY_SECRET, (match: string, prefix: string, key: string, value: string) => {
      if (!/token|secret|key|signature|password/i.test(key) || isPlaceholder(value, false, false)) return match;
      counts.secret += 1;
      return `${prefix}${key}=[REDACTED:secret]`;
    });
    text = text.replace(CURL_USER, (match: string, prefix: string, user: string, value: string) => {
      if (isPlaceholder(value, false, false)) return match;
      counts.secret += 1;
      return `${prefix}${user}[REDACTED:secret]`;
    });
    text = text.replace(ACCESS_CODE, (match: string, prefix: string, value: string) => {
      if (isPlaceholder(value, false, false)) return match;
      counts.secret += 1;
      return `${prefix}[REDACTED:secret]`;
    });
    text = text.replace(QUOTED_PAIR, (match: string, _quote: string, key: string, _separator: string,
      _valueQuote: string, value: string) => {
      if (!(SECRET_NAME.test(key) || ENV_SECRET_NAME.test(key)) || isTokenCounter(key, value)
        || /^[A-Z_][A-Z0-9_]*$/.test(value) || (!PASSPHRASE_NAME.test(key) && (/\s/.test(value) || /^[a-z]+(?:[-_][a-z]+)+$/.test(value)))
        || isPlaceholder(value, true, false)) return match;
      counts.secret += 1;
      const start = match.lastIndexOf(value);
      return match.slice(0, start) + '[REDACTED:secret]' + match.slice(start + value.length);
    });
    const scrubAssignments = (input: string, depth: number): string => input.replace(ASSIGNMENT, (match: string, key: string, separator: string,
      double: string | undefined, single: string | undefined, bare: string | undefined) => {
      const value = double ?? single ?? bare;
      const envAssignment = /^[A-Z_][A-Z0-9_]*$/.test(key) && separator.trim() === '=';
      if (!(SECRET_NAME.test(key) || (envAssignment && ENV_SECRET_NAME.test(key))) || value === undefined || isTokenCounter(key, value)
        || value.length < (envAssignment ? 8 : 12)
        || (!PASSPHRASE_NAME.test(key) && (/\s/.test(value) || /^[a-z]+(?:[-_][a-z]+)+$/.test(value)))
        || isPlaceholder(value, bare !== undefined, envAssignment)) {
        // `Label: API_SECRET=...` matches as Label's value; look inside it.
        return bare !== undefined && depth < 4 && /[:=]/.test(bare)
          ? match.slice(0, match.length - bare.length) + scrubAssignments(bare, depth + 1) : match;
      }
      counts.secret += 1;
      const start = match.lastIndexOf(value);
      return match.slice(0, start) + '[REDACTED:secret]' + match.slice(start + value.length);
    });
    text = scrubAssignments(text, 0);

    const beforeHome = text;
    text = this.replaceHome(text);
    if (text !== beforeHome) counts['path-home'] += 1;

    if (opts.truncate && !this.preserveOutput && text.length > this.maxOutputChars) {
      const dropped = text.length - this.maxOutputChars;
      text = text.slice(0, this.maxOutputChars) + `\n[REDACTED:shell-output truncated ${dropped} chars]`;
      counts['shell-output'] += 1;
    }

    const appliedPasses = (Object.entries(counts) as Array<[keyof typeof SCRUBBER_VERSIONS, number]>)
      .filter(([, n]) => n > 0)
      .map(([reason, count]) => ({ reason, count }));

    return { text, appliedPasses };
  }

  private replaceHome(input: string, pathOnly = false): string {
    if (!this.homePattern) return input;
    return input.replace(this.homePattern, (match: string, offset: number) => {
      if (pathOnly && offset !== 0) return match;
      const next = input[offset + match.length];
      const boundary = next === undefined || next === '/' || (this.windowsHome && next === '\\')
        || /[\\/]$/.test(this.homeDir) || (!pathOnly && /[\s"'`,;:!?()[\]{}]/.test(next));
      return boundary ? '~' : match;
    });
  }
}
