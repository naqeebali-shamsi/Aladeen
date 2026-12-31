import os from 'node:os';
import type { Scrubbing } from './session-trace.js';

// Scrubbing strips secrets/home paths from text and truncates shell output
// before it enters a SessionTrace.
// Versioned so re-ingesting source artifacts with a newer scrubber produces
// strictly better traces. Inline markers look like [REDACTED:<reason>] for
// trivial grep + replay.

export const SCRUBBER_VERSIONS = {
  secret: '6',
  'path-home': '2',
  'env-value': '1',
  pii: '1',
  'file-content': '1',
  'shell-output': '1',
} as const;

// High-confidence secret patterns. False negatives are acceptable here (a
// stronger pass can be added later and re-run); false positives are not, so
// we keep patterns conservative.
//
// START also accepts a key straight after an escaped line break ("\\nsk-..."),
// where the "n" would otherwise read as part of the key's own word.
const START = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\\[nrt]))`;
const END = String.raw`(?![A-Za-z0-9_-])`;
const key = (body: string): RegExp => new RegExp(START + body, 'g');

const SECRET_PATTERNS: readonly RegExp[] = [
  key(String.raw`sk-ant-[A-Za-z0-9_-]{20,}`), // Anthropic
  key(String.raw`sk-[A-Za-z0-9_-]{32,}`), // OpenAI, OpenRouter
  key(String.raw`gh[pousr]_[A-Za-z0-9]{20,}\b`),
  key(String.raw`github_pat_[A-Za-z0-9_]{20,}`),
  key(String.raw`(?:AKIA|ASIA)[0-9A-Z]{16}\b`), // AWS
  key(String.raw`AIza[A-Za-z0-9_-]{35}` + END), // Google API
  key(String.raw`AQ\.A[A-Za-z0-9_-]{40,}`), // Google API, newer format
  key(String.raw`GOCSPX-[A-Za-z0-9_-]{20,}`), // Google OAuth client
  key(String.raw`ya29\.[A-Za-z0-9_-]{30,}`), // Google OAuth access
  key(String.raw`(?:xox[abprs]-|xapp-)[A-Za-z0-9-]{10,}`), // Slack
  key(String.raw`hooks\.slack\.com/services/[A-Za-z0-9/_-]+`),
  key(String.raw`(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b`), // Stripe
  key(String.raw`whsec_[A-Za-z0-9+/=]{24,}`), // Stripe and Svix webhooks
  key(String.raw`sb_secret_[A-Za-z0-9_-]{20,}`), // Supabase; sb_publishable_ is public by design
  key(String.raw`sbp_[a-f0-9]{40}\b`), // Supabase account
  key(String.raw`npg_[A-Za-z0-9]{10,}\b`), // Neon
  key(String.raw`npm_[A-Za-z0-9]{20,}\b`),
  key(String.raw`glpat-[A-Za-z0-9_-]{20,}`), // GitLab
  key(String.raw`hf_[A-Za-z0-9]{20,}\b`), // Hugging Face
  key(String.raw`gsk_[A-Za-z0-9]{40,}\b`), // Groq
  key(String.raw`xai-[A-Za-z0-9]{60,}\b`),
  key(String.raw`pplx-[A-Za-z0-9]{40,}\b`), // Perplexity
  key(String.raw`r8_[A-Za-z0-9]{37}\b`), // Replicate
  key(String.raw`sk_[a-f0-9]{48}\b`), // ElevenLabs
  key(String.raw`re_[A-Za-z0-9]{6,12}_[A-Za-z0-9]{20,}\b`), // Resend
  key(String.raw`nfp_[A-Za-z0-9]{36,}\b`), // Netlify
  key(String.raw`do[opr]_v1_[a-f0-9]{64}\b`), // DigitalOcean
  key(String.raw`dckr_pat_[A-Za-z0-9_-]{20,}`), // Docker
  key(String.raw`pypi-AgE[A-Za-z0-9_-]{50,}`),
  key(String.raw`shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b`), // Shopify
  key(String.raw`lin_(?:api|oauth)_[A-Za-z0-9]{40,}\b`), // Linear
  key(String.raw`ntn_[A-Za-z0-9]{40,}\b`), // Notion
  key(String.raw`(?:SK|AC)[a-fA-F0-9]{32}\b`), // Twilio
  key(String.raw`SG\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}`), // SendGrid
  key(String.raw`[0-9]{8,12}:[A-Za-z0-9_-]{35}` + END), // Telegram
  key(String.raw`eyJ[A-Za-z0-9_-]{5,2048}\.[A-Za-z0-9_-]{8,2048}\.(?:[A-Za-z0-9_-]{8,2048})?` + END), // JWT
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z ]{0,40}PRIVATE KEY-----/g,
  // Tools often cut long output, leaving a key without its END line.
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----(?:\\{1,4}[nr]|[\sA-Za-z0-9+/=]){20,}/g,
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

    for (const re of SECRET_PATTERNS) {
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
