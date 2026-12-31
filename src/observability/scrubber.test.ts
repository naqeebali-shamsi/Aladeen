import { describe, expect, it } from 'vitest';
import { Scrubber } from './scrubber.js';

describe('Scrubber', () => {
  it('redacts known secret patterns', () => {
    const s = new Scrubber({ homeDir: '/home/test' });
    // FIXTURE: fabricated secret-SHAPED values assembled at runtime so no literal token
    // ever exists in source. This defeats gitleaks / GitGuardian shape matchers (they scan
    // literal file bytes) while still exercising every SECRET_PATTERNS regex in scrubber.ts.
    // These are NOT live credentials — nothing to rotate. gitleaks:allow
    const cases = [
      'sk-ant-' + 'api03-' + 'a'.repeat(40),                 // anthropic-key
      'sk-' + 'b'.repeat(40),                                // openai-key
      'ghp_' + 'c'.repeat(36),                               // github-pat
      'github_pat_' + 'd'.repeat(30),                        // github-pat-classic
      'AKIA' + 'E'.repeat(16),                               // aws-key
      ['eyJ' + 'a'.repeat(8), 'eyJ' + 'b'.repeat(8), 'c'.repeat(20)].join('.'), // jwt
      '-----BEGIN RSA PRIVATE KEY-----\n' + 'f'.repeat(40) + '\n-----END RSA PRIVATE KEY-----', // private-key-block
    ];
    for (const value of cases) {
      const { text } = s.scrubMessage(`token=${value} end`);
      expect(text).not.toContain(value);
      expect(text).toContain('[REDACTED:secret]');
    }
  });

  it('redacts additional credential formats', () => {
    const s = new Scrubber({ homeDir: '' });
    const values = [
      'AIza' + 'a'.repeat(35),
      'GOCSPX-' + 'b'.repeat(28),
      ...'abprs'.split('').map((kind) => 'xox' + kind + '-' + 'c'.repeat(24)),
      'xapp-' + 'd'.repeat(24),
      'hooks.' + 'slack.com/services/' + 'T'.repeat(10) + '/' + 'B'.repeat(10) + '/' + 'e'.repeat(24),
      ...['sk', 'rk'].flatMap((kind) => ['live', 'test'].map((mode) => kind + '_' + mode + '_' + 'f'.repeat(24))),
      'npm_' + 'g'.repeat(36),
      'glpat-' + 'h'.repeat(20),
      'hf_' + 'i'.repeat(34),
      ...['SK', 'AC'].map((prefix) => prefix + 'a'.repeat(32)),
      'SG.' + 'j'.repeat(22) + '.' + 'k'.repeat(43),
      'ASIA' + 'A'.repeat(16),
      '123456789:' + 'm'.repeat(35),
      'sb_' + 'secret_' + 'n'.repeat(22) + '_' + 'p'.repeat(8),
      'sbp_' + 'a'.repeat(40),
      'sk_' + 'a'.repeat(48),
      'npg_' + 'q'.repeat(12),
      'whsec_' + 'r'.repeat(32),
      'AQ.' + 'A' + 's'.repeat(45),
      'ya29.' + 't'.repeat(40),
      're_' + 'u'.repeat(8) + '_' + 'v'.repeat(24),
      'gsk_' + 'w'.repeat(52),
    ];
    for (const value of values) {
      expect(s.scrubMessage(value).text, value.slice(0, 4)).toBe('[REDACTED:secret]');
      for (const escape of ['n', 'r', 't']) {
        expect(s.scrubMessage('line\\' + escape + value).text, value.slice(0, 4)).toBe('line\\' + escape + '[REDACTED:secret]');
      }
    }
    expect(s.manifest().passes.find((pass) => pass.reason === 'secret')?.version).toBe('6');
  });

  it('keeps public keys and ordinary names that only resemble secrets', () => {
    const s = new Scrubber({ homeDir: '' });
    for (const input of [
      'sb_publishable_' + 'n'.repeat(31), 'sb_secret_key', 'task-' + 'a'.repeat(40), 're_render_component',
      'xsk_' + 'a'.repeat(48), 'npg_version', 'whsec_placeholder', 'https://example.test/assets/ask-' + 'b'.repeat(40),
    ]) expect(s.scrubMessage(input).text, input).toBe(input);
  });

  it('redacts URL credentials, authorization and assignment values without losing context', () => {
    const s = new Scrubber({ homeDir: '' });
    const value = 'ab12-' + 'q'.repeat(20);
    expect(s.scrubMessage('https://alice:' + value + '@example.test/path').text)
      .toBe('https://[REDACTED:secret]@example.test/path');
    for (const scheme of ['Bearer', 'Basic']) {
      expect(s.scrubMessage('Authorization: ' + scheme + ' ' + value).text)
        .toBe('Authorization: ' + scheme + ' [REDACTED:secret]');
    }
    for (const key of ['api_key', 'apikey', 'secret', 'token', 'password', 'passwd', 'client_secret', 'private_key', 'access_key']) {
      expect(s.scrubMessage(`${key} = "${value}"`).text).toBe(`${key} = "[REDACTED:secret]"`);
      expect(s.scrubMessage(`${key}: ${value}`).text).toBe(`${key}: [REDACTED:secret]`);
    }
    const escaped = '{\\"api_key\\":\\"' + value + '\\"}';
    expect(s.scrubMessage(escaped).text).toBe('{\\"api_key\\":\\"[REDACTED:secret]\\"}');
  });

  it('redacts passphrases without treating prose and other identifiers as secrets', () => {
    const s = new Scrubber({ homeDir: '' });
    for (const key of ['password', 'db_passwd', 'passphrase', 'user_pwd', 'client_secret']) {
      for (const value of ['correct horse battery staple', 'blue-river-stone']) {
        expect(s.scrubMessage(`${key} = "${value}"`).text).toBe(`${key} = "[REDACTED:secret]"`);
        expect(s.scrubMessage(`('${key}', '${value}')`).text).toBe(`('${key}', '[REDACTED:secret]')`);
      }
    }
    for (const input of ['the password is required', 'password: string', 'password = "<password>"',
      'password = "your-password"', 'token = "blue-river-stone"', 'key = "correct horse battery staple"']) {
      expect(s.scrubMessage(input).text).toBe(input);
    }
  });

  it('handles hostile scheme-like text and many Windows home paths promptly', () => {
    const s = new Scrubber({ homeDir: 'C:\\Users\\Example' });
    const input = 'a.b.c.'.repeat(166_667);
    const start = performance.now();
    expect(s.scrubMessage(input).text).toBe(input);
    expect(s.scrubMessage('C:\\Users\\Example\\work '.repeat(5000)).text).toBe('~\\work '.repeat(5000));
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('keeps placeholders and code intact', () => {
    const s = new Scrubber({ homeDir: '' });
    for (const input of [
      'api_key = process.env.API_KEY',
      'token = ${TOKEN_VALUE}',
      'token = "<YOUR_TOKEN>"',
      'secret = "xxxxxxxxxxxxxxxx"',
      'password = "your-password-here"',
      'token = getToken()',
      'password: string',
      'token = longVariableName',
    ]) expect(s.scrubMessage(input).text, input).toBe(input);
  });

  it('distinguishes environment secrets, identifiers and token counters', () => {
    const s = new Scrubber({ homeDir: '' });
    const longValue = 'abcdef' + '0123456789abcd';
    const shortPassword = 'pass' + '1234';
    for (const input of [`API_KEY=${longValue}`, `token = ${longValue}`, `PASSWORD=${shortPassword}`, `DB_PASSWORD="${shortPassword}"`]) {
      expect(s.scrubMessage(input).text).toContain('[REDACTED:secret]');
    }
    for (const input of [
      'API_KEY=your-api-key', 'API_KEY=${API_KEY}', 'API_KEY=getToken()',
      'token = getToken()', 'password: string', 'const token = refreshTokenValue',
      'token = value123', `password = ${shortPassword}`,
      'input_tokens=1234567890123456', 'max_token=1234567890123456',
      'token_count=1234567890123456', 'tokenizer=1234567890123456',
      `tokens=${longValue}`, `output_tokens=${longValue}`,
    ]) expect(s.scrubMessage(input).text, input).toBe(input);
    expect(s.scrubArgs({ tokens: longValue, output_tokens: longValue, max_token: '123', token_count: '123', access_token: longValue, SERVICE_KEY: longValue }))
      .toEqual({ tokens: longValue, output_tokens: longValue, max_token: '123', token_count: '123', access_token: '[REDACTED:secret]', SERVICE_KEY: '[REDACTED:secret]' });
  });

  it('redacts quoted pairs and uppercase environment credentials', () => {
    const s = new Scrubber({ homeDir: '' });
    const value = 'abc' + '123'.repeat(8);
    const marker = '[REDACTED:secret]';
    for (const suffix of ['KEY', 'SECRET', 'TOKEN', 'PASS', 'PWD', 'PASSWORD', 'CREDENTIALS', 'DSN']) {
      const name = ['SERVICE', suffix].join('_');
      expect(s.scrubMessage(`${name}      = '${value}'`).text).toBe(`${name}      = '${marker}'`);
      expect(s.scrubMessage(`define('${name}', '${value}')`).text).toBe(`define('${name}', '${marker}')`);
    }
    for (const count of [1, 2, 3]) {
      const slash = '\\'.repeat(count);
      const input = `${slash}"SERVICE_SECRET${slash}": ${slash}"${value}${slash}"`;
      expect(s.scrubMessage(input).text).toBe(`${slash}"SERVICE_SECRET${slash}": ${slash}"${marker}${slash}"`);
      const pair = `${slash}'SERVICE_TOKEN${slash}', ${slash}'${value}${slash}'`;
      expect(s.scrubMessage(pair).text).toBe(`${slash}'SERVICE_TOKEN${slash}', ${slash}'${marker}${slash}'`);
    }
    expect(s.scrubMessage(`SECRET = '${value}   '`).text).toBe(`SECRET = '${marker}   '`);
    const hex = 'a1'.repeat(36);
    expect(s.scrubMessage(`\\nSOME_SECRET=${hex}`).text).toBe(`\\nSOME_SECRET=${marker}`);
  });

  it('redacts curl credentials, sensitive query parameters and access codes', () => {
    const s = new Scrubber({ homeDir: '' });
    const value = 'abc' + '123'.repeat(8);
    for (const option of ['--user', '-u']) {
      expect(s.scrubMessage(`curl ${option} 'mail@host:${value}' https://example.test`).text)
        .toBe(`curl ${option} 'mail@host:[REDACTED:secret]' https://example.test`);
    }
    for (const key of ['otpToken', 'client_secret', 'apiKey', 'signature', 'password']) {
      expect(s.scrubMessage(`https://example.test/?${key}=${value}&page=1`).text)
        .toBe(`https://example.test/?${key}=[REDACTED:secret]&page=1`);
    }
    expect(s.scrubMessage(`Access code: ${value}`).text).toBe('Access code: [REDACTED:secret]');
  });

  it('redacts JWTs with unusual segment lengths and preserves non-secrets', () => {
    const s = new Scrubber({ homeDir: '' });
    const jwt = ['eyJ' + 'a'.repeat(118), 'b'.repeat(121), 'c'.repeat(43)].join('.');
    expect(s.scrubMessage(jwt).text).toBe('[REDACTED:secret]');
    expect(s.scrubMessage(jwt.slice(0, jwt.lastIndexOf('.') + 1)).text).toBe('[REDACTED:secret]');
    for (const input of [
      'key: \'someIdentifierName\'', '<Item key=\'item-1\' />',
      'sha256: ' + 'a1'.repeat(32),
      'client_id=someIdentifierName', 'file_name=someIdentifierName',
      '(\'SERVICE_KEY\', \'OTHER_ENVIRONMENT_KEY\')', 'SERVICE_KEY=os.getenv("SERVICE_KEY")',
      'const SERVICE_KEY = "some-file-name"', '`?token=` in documentation',
      'token: SomeIdentifierName)',
    ]) expect(s.scrubMessage(input).text).toBe(input);
  });

  it('scrubs nested objects and arrays including secret-named fields', () => {
    const s = new Scrubber({ homeDir: '/fake/home' });
    const secret = 'AIza' + 'z'.repeat(35);
    expect(s.scrubArgs({
      items: [{ access_token: 'short', nested: ['visit /fake/home/project', secret, { password: 'hidden' }] }],
      count: 4,
    })).toEqual({
      items: [{ access_token: '[REDACTED:secret]', nested: ['visit ~/project', '[REDACTED:secret]', { password: '[REDACTED:secret]' }] }],
      count: 4,
    });
  });

  it('handles a megabyte of ordinary text', () => {
    const input = 'a'.repeat(1_000_000);
    expect(new Scrubber({ homeDir: '' }).scrubMessage(input).text).toBe(input);
  });

  it('replaces the home directory in paths', () => {
    const s = new Scrubber({ homeDir: '/home/test' });
    const { text } = s.scrubMessage('opened /home/test/projects/foo/bar.ts');
    expect(text).toBe('opened ~/projects/foo/bar.ts');
  });

  it('handles win32 home paths with backslashes', () => {
    const s = new Scrubber({ homeDir: 'C:\\Users\\naqee' });
    const { text } = s.scrubMessage('wrote C:\\Users\\naqee\\projects\\foo.ts');
    expect(text).toBe('wrote ~\\projects\\foo.ts');
  });

  it('does not scrub POSIX case variants or prefix-sibling paths into the same identity', () => {
    const s = new Scrubber({ homeDir: '/home/Alice' });
    expect(s.scrubPath('/home/Alice/repo')).toBe('~/repo');
    expect(s.scrubPath('/home/alice/repo')).toBe('/home/alice/repo');
    expect(s.scrubPath('/home/Alice-other/repo')).toBe('/home/Alice-other/repo');
    expect(s.scrubPath('/home/Alice.bak/repo')).toBe('/home/Alice.bak/repo');
    expect(s.scrubPath('/mnt/home/Alice/repo')).toBe('/mnt/home/Alice/repo');
    expect(s.scrubMessage('open /home/Alice-other/repo, then /home/Alice/repo').text)
      .toBe('open /home/Alice-other/repo, then ~/repo');
  });

  it('supports Windows home variants at a directory boundary', () => {
    const s = new Scrubber({ homeDir: 'C:\\Users\\Alice' });
    expect(s.scrubPath('c:/users/ALICE/repo')).toBe('~/repo');
    expect(s.scrubPath('C:\\USERS\\alice\\repo')).toBe('~\\repo');
    expect(s.scrubPath('C:/Users/Alice-other/repo')).toBe('C:/Users/Alice-other/repo');
    expect(s.scrubMessage('home "C:/Users/Alice", project c:/users/alice/repo').text)
      .toBe('home "~", project ~/repo');
    expect(s.manifest().passes.find((pass) => pass.reason === 'path-home')?.version).toBe('2');
  });

  it('finds an env secret behind a harmless label and survives crafted chains', () => {
    const s = new Scrubber();
    const secret = '9f'.repeat(36);
    expect(s.scrubMessage(`Label: SOME_EDGE_SECRET=${secret}`).text).toBe('Label: SOME_EDGE_SECRET=[REDACTED:secret]');
    expect(s.scrubMessage('a='.repeat(100_000)).text).toHaveLength(200_000);
  });

  it('redacts a private key whose end was cut off', () => {
    const key = ['-----BEGIN RSA ', 'PRIVATE KEY-----'].join('') + '\n' + 'Ab1+'.repeat(40);
    expect(new Scrubber().scrubOutput(`key:\n${key}`).text).not.toContain('Ab1+');
    expect(new Scrubber().scrubOutput(key.replaceAll('\n', '\\\\r\\\\n')).text).not.toContain('Ab1+');
  });

  it('truncates shell output past the cap and emits a marker', () => {
    const s = new Scrubber({ maxOutputChars: 50 });
    const big = 'x'.repeat(200);
    const { text, appliedPasses } = s.scrubOutput(big);
    expect(text.length).toBeLessThan(big.length);
    expect(text).toContain('[REDACTED:shell-output');
    expect(appliedPasses.find((p) => p.reason === 'shell-output')?.count).toBe(1);
  });

  it('preserves non-string values in scrubArgs', () => {
    const s = new Scrubber();
    const out = s.scrubArgs({ count: 5, flag: true, path: '/home/foo', list: [1, 2] });
    expect(out['count']).toBe(5);
    expect(out['flag']).toBe(true);
    expect(out['list']).toEqual([1, 2]);
  });

  it('manifest declares applied scrubber passes with versions', () => {
    const s = new Scrubber();
    const manifest = s.manifest();
    const reasons = manifest.passes.map((p) => p.reason);
    expect(reasons).toContain('secret');
    expect(reasons).toContain('path-home');
    expect(reasons).toContain('shell-output');
    for (const p of manifest.passes) {
      expect(p.version).toMatch(/^\d+$/);
    }
  });
});
