import { describe, expect, it } from 'vitest';
import {
  getJsonServer, getTomlServer, removeJsonServer, removeTomlServer, setJsonServer, setTomlServer,
} from './config-edit.js';

const SERVER = { command: 'C:\\Program Files\\node.exe', args: ['C:\\tools\\cli.js', '--sync'] };
const NAME = 'aladeen';

describe('JSON settings', () => {
  const existing = [
    ['two-space indent', '{\n  "id": 12345678901234567890,\n  "mcpServers": {\n    "other": {\n      "url": "https://a.example/}{\\"",\n      "n": 1.0\n    }\n  },\n  "last": [1, {"x": "]"}]\n}\n'],
    ['tabs and CRLF', '{\r\n\t"mcpServers": {\r\n\t\t"other": { "command": "x" }\r\n\t}\r\n}'],
    ['a single line', '{"mcpServers":{"other":{"command":"x"}},"z":true}'],
    ['a byte order mark', '\uFEFF{\n  "mcpServers": {\n    "other": {}\n  }\n}'],
    ['our name nested elsewhere', '{\n  "projects": { "p": { "mcpServers": { "aladeen": { "command": "mine" } } } },\n  "mcpServers": {\n    "other": {}\n  }\n}'],
  ];
  it.each(existing)('adds and removes one entry without changing any other byte: %s', (_name, before) => {
    const after = setJsonServer(before, NAME, SERVER);
    expect(getJsonServer(after, NAME)).toEqual(SERVER);
    expect(getJsonServer(after, 'other')).toEqual(getJsonServer(before, 'other'));
    expect(removeJsonServer(after, NAME)).toBe(before);
  });

  it('keeps numbers that JSON.parse would round', () => {
    expect(setJsonServer(existing[0][1], NAME, SERVER)).toContain('12345678901234567890');
  });

  it.each(['', '{}', '{\n  "theme": "dark"\n}\n', '{\n  "mcpServers": {}\n}'])('creates the section when needed: %j', (before) => {
    const after = setJsonServer(before, NAME, SERVER);
    expect(getJsonServer(after, NAME)).toEqual(SERVER);
    if (before.includes('theme')) expect(JSON.parse(after).theme).toBe('dark');
  });

  it('updates the entry in place and keeps settings the user added to it', () => {
    const before = '{\n  "mcpServers": {\n    "aladeen": { "command": "old", "args": [], "enabled": false },\n    "other": {}\n  }\n}';
    const after = setJsonServer(before, NAME, SERVER);
    expect(getJsonServer(after, NAME)).toEqual({ ...SERVER, enabled: false });
    expect(Object.keys(JSON.parse(after).mcpServers)).toEqual(['aladeen', 'other']);
  });

  it('removes the first of several entries', () => {
    const before = '{\n  "mcpServers": {\n    "aladeen": {},\n    "other": {}\n  }\n}';
    expect(removeJsonServer(before, NAME)).toBe('{\n  "mcpServers": {\n    "other": {}\n  }\n}');
  });

  it.each(['{ "a": 1, }', '// note\n{}', '[]', '{"mcpServers": []}', '{"mcpServers": {"aladeen": "x"}}'])('refuses what it cannot edit safely: %s', (text) => {
    expect(() => setJsonServer(text, NAME, SERVER)).toThrow();
  });
});

describe('TOML settings', () => {
  const BASE = '# my settings\nmodel = "x"\n\n[mcp_servers.other]\ncommand = "npx"\nargs = [\n  "a", # note ]\n  "b",\n]\n\n[mcp_servers.other.env]\nKEY = "v"\n';

  it.each([BASE, BASE.replaceAll('\n', '\r\n'), ''])('adds and removes one table without changing any other byte', (before) => {
    const after = setTomlServer(before, NAME, SERVER);
    expect(after.startsWith(before)).toBe(true);
    expect(getTomlServer(after, NAME)).toEqual(SERVER);
    expect(getTomlServer(after, 'other')).toEqual(before ? { command: 'npx', args: ['a', 'b'] } : undefined);
    expect(removeTomlServer(after, NAME)).toBe(before);
  });

  it('adds a table after a file with no final newline', () => {
    expect(setTomlServer('model = "x"', NAME, SERVER)).toMatch(/^model = "x"\n\n\[mcp_servers\.aladeen\]\n/);
  });

  it('updates command and args but keeps other settings, sub-tables and neighbours', () => {
    const before = '[mcp_servers."aladeen"] # mine\nenabled = false\ncommand = \'C:\\old\'\nargs = [\n  "x",\n]\nstartup_timeout_sec = 20\n\n[mcp_servers.aladeen.tools.save_handoff]\napproval_mode = "approve"\n\n# about next\n[next]\na = 1\n';
    const after = setTomlServer(before, NAME, SERVER);
    expect(getTomlServer(before, NAME)).toEqual({ command: 'C:\\old', args: ['x'] });
    expect(getTomlServer(after, NAME)).toEqual(SERVER);
    for (const kept of ['# mine', 'enabled = false', 'startup_timeout_sec = 20', 'approval_mode = "approve"', '# about next\n[next]\na = 1\n']) expect(after).toContain(kept);
    expect(after).not.toContain('old');
    expect(after).not.toContain('"x"');
    expect(removeTomlServer(after, NAME)).toBe('# about next\n[next]\na = 1\n');
  });

  it('ignores look-alike text inside multi-line strings', () => {
    const before = 'instructions = """\n[mcp_servers.aladeen]\ncommand = "fake"\n"""\nother = \'\'\'\nmcp_servers = 1\n\'\'\'\n';
    expect(getTomlServer(before, NAME)).toBeUndefined();
    expect(setTomlServer(before, NAME, SERVER).startsWith(before)).toBe(true);
    expect(removeTomlServer(before, NAME)).toBe(before);
  });

  it.each(['mcp_servers = { other = { command = "x" } }\n', 'mcp_servers.aladeen.command = "x"\n', '[mcp_servers]\naladeen = { command = "x" }\n'])('refuses inline forms a new table would clash with: %s', (text) => {
    expect(() => setTomlServer(text, NAME, SERVER)).toThrow(/clash/);
  });
});
