import { isDeepStrictEqual } from 'node:util';

// These files belong to other tools and hold settings we must not disturb, so
// both editors change only the bytes of one server entry instead of
// re-serializing the document.

export interface ServerCommand { command: string; args: string[] }
type JsonObject = Record<string, unknown>;

export class ConfigEditError extends Error {}

const SERVERS = 'mcpServers';

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ── JSON ────────────────────────────────────────────────────────────────

interface Member { key: string; start: number; valueStart: number; end: number }
interface ObjectSpan { open: number; close: number; members: Member[] }

function parseRoot(text: string): JsonObject {
  let root: unknown;
  try { root = JSON.parse(text); } catch { throw new ConfigEditError('The file is not valid JSON.'); }
  if (!isObject(root)) throw new ConfigEditError('The file does not contain a JSON object.');
  if (root[SERVERS] !== undefined && !isObject(root[SERVERS])) throw new ConfigEditError(`"${SERVERS}" is not an object.`);
  return root;
}

function skipSpace(text: string, at: number): number {
  while (/\s/.test(text[at] ?? '')) at++;
  return at;
}

function skipString(text: string, at: number): number {
  for (at++; text[at] !== '"'; at++) if (text[at] === '\\') at++;
  return at + 1;
}

function skipValue(text: string, at: number): number {
  if (text[at] === '"') return skipString(text, at);
  if (text[at] !== '{' && text[at] !== '[') {
    while (at < text.length && !/[\s,\]}]/.test(text[at])) at++;
    return at;
  }
  let depth = 0;
  while (at < text.length) {
    const char = text[at];
    if (char === '"') { at = skipString(text, at); continue; }
    if (char === '{' || char === '[') depth++;
    if (char === '}' || char === ']') depth--;
    at++;
    if (depth === 0) break;
  }
  return at;
}

/** Locates an object's members. The text has already passed JSON.parse. */
function readObject(text: string, open: number): ObjectSpan {
  const members: Member[] = [];
  let at = skipSpace(text, open + 1);
  while (text[at] !== '}') {
    const start = at;
    at = skipString(text, at);
    const key: unknown = JSON.parse(text.slice(start, at));
    const valueStart = skipSpace(text, skipSpace(text, at) + 1);
    const end = skipValue(text, valueStart);
    members.push({ key: String(key), start, valueStart, end });
    at = skipSpace(text, end);
    if (text[at] === ',') at = skipSpace(text, at + 1);
  }
  return { open, close: at, members };
}

function find(object: ObjectSpan, key: string): Member | undefined {
  return object.members.findLast((member) => member.key === key);
}

/** The whitespace before `at` when it starts its line, or null inside a line. */
function lineIndent(text: string, at: number): string | null {
  const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
  return text.lastIndexOf('\n', at - 1) >= 0 && /^[ \t]*$/.test(line) ? line : null;
}

function render(text: string, value: unknown, indent: string | null): string {
  if (indent === null) return JSON.stringify(value);
  const root = readObject(text, text.indexOf('{'));
  const unit = (root.members[0] && lineIndent(text, root.members[0].start)) || '  ';
  return JSON.stringify(value, null, unit).split('\n').join(eol(text) + indent);
}

function eol(text: string): string { return text.includes('\r\n') ? '\r\n' : '\n'; }

function insertMember(text: string, object: ObjectSpan, key: string, value: unknown): string {
  const last = object.members.at(-1);
  if (last) {
    const indent = lineIndent(text, object.members[0].start);
    const lead = indent === null ? ', ' : `,${eol(text)}${indent}`;
    return `${text.slice(0, last.end)}${lead}${JSON.stringify(key)}: ${render(text, value, indent)}${text.slice(last.end)}`;
  }
  const lineStart = text.lastIndexOf('\n', object.open) + 1;
  const parent = /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? '';
  const indent = `${parent}${parent || '  '}`;
  return `${text.slice(0, object.open + 1)}${eol(text)}${indent}${JSON.stringify(key)}: ${render(text, value, indent)}${eol(text)}${parent}${text.slice(object.close)}`;
}

function removeMember(text: string, object: ObjectSpan, member: Member): string {
  const index = object.members.indexOf(member);
  if (object.members.length === 1) return `${text.slice(0, object.open + 1)}${text.slice(object.close)}`;
  const [from, to] = index > 0
    ? [object.members[index - 1].end, member.end]
    : [member.start, object.members[1].start];
  return text.slice(0, from) + text.slice(to);
}

function locate(text: string): { root: ObjectSpan; servers?: ObjectSpan } {
  const root = readObject(text, text.indexOf('{'));
  const member = find(root, SERVERS);
  return { root, servers: member && readObject(text, member.valueStart) };
}

function verify(text: string, expected: JsonObject): string {
  let actual: unknown;
  try { actual = JSON.parse(text); } catch { actual = undefined; }
  if (!isDeepStrictEqual(actual, expected)) throw new ConfigEditError('The file could not be edited safely, so it was left alone.');
  return text;
}

function splitBom(source: string): [string, string] {
  return source.startsWith('\uFEFF') ? ['\uFEFF', source.slice(1)] : ['', source];
}

export function getJsonServer(source: string, name: string): JsonObject | undefined {
  const [, text] = splitBom(source);
  if (!text.trim()) return undefined;
  const servers = parseRoot(text)[SERVERS];
  if (!isObject(servers) || servers[name] === undefined) return undefined;
  const entry = servers[name];
  if (!isObject(entry)) throw new ConfigEditError(`"${name}" is not an object.`);
  return entry;
}

/** Adds the entry, or updates its fields while keeping any the user added. */
export function setJsonServer(source: string, name: string, entry: JsonObject): string {
  const [bom, text] = splitBom(source);
  if (!text.trim()) return `${JSON.stringify({ [SERVERS]: { [name]: entry } }, null, 2)}\n`;
  const expected = parseRoot(text);
  const servers = isObject(expected[SERVERS]) ? expected[SERVERS] : {};
  const merged = { ...getJsonServer(text, name), ...entry };
  expected[SERVERS] = { ...servers, [name]: merged };
  const spans = locate(text);
  const existing = spans.servers && find(spans.servers, name);
  let next: string;
  if (existing) next = `${text.slice(0, existing.valueStart)}${render(text, merged, lineIndent(text, existing.start))}${text.slice(existing.end)}`;
  else if (spans.servers) next = insertMember(text, spans.servers, name, merged);
  else next = insertMember(text, spans.root, SERVERS, { [name]: merged });
  return bom + verify(next, expected);
}

export function removeJsonServer(source: string, name: string): string {
  const [bom, text] = splitBom(source);
  if (!getJsonServer(text, name)) return source;
  const expected = parseRoot(text);
  expected[SERVERS] = Object.fromEntries(Object.entries(expected[SERVERS] ?? {}).filter(([key]) => key !== name));
  const { servers } = locate(text);
  const member = servers && find(servers, name);
  if (!servers || !member) return source;
  return bom + verify(removeMember(text, servers, member), expected);
}

// ── TOML (Codex) ────────────────────────────────────────────────────────

interface TomlLine { start: number; end: number; text: string; header?: string[] }

function keyParts(source: string): string[] {
  return [...source.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'|([\w-]+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/** Splits into lines, blanking those inside multi-line strings so they never look like settings. */
function tomlLines(text: string): TomlLine[] {
  const lines: TomlLine[] = [];
  let open: '"""' | "'''" | null = null;
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf('\n', start);
    const end = newline < 0 ? text.length : newline + 1;
    const raw = text.slice(start, end);
    const startedInside = open !== null;
    for (let at = 0; at < raw.length;) {
      if (open) {
        if (open === '"""' && raw[at] === '\\') { at += 2; continue; }
        if (raw.startsWith(open, at)) { at += 3; open = null; } else at++;
      } else if (raw[at] === '#') break;
      else if (raw.startsWith('"""', at) || raw.startsWith("'''", at)) { open = raw[at] === '"' ? '"""' : "'''"; at += 3; }
      else if (raw[at] === '"') { for (at++; at < raw.length && raw[at] !== '"'; at++) if (raw[at] === '\\') at++; at++; }
      else if (raw[at] === "'") { const close = raw.indexOf("'", at + 1); at = close < 0 ? raw.length : close + 1; }
      else at++;
    }
    const line: TomlLine = { start, end, text: startedInside ? '' : raw };
    const header = /^\s*\[\[?((?:\s*(?:"(?:\\.|[^"\\])*"|'[^']*'|[\w-]+)\s*\.?)+)\]\]?\s*(?:#.*)?$/.exec(line.text.trimEnd());
    if (header) line.header = keyParts(header[1]);
    lines.push(line);
    start = end;
  }
  return lines;
}

interface TomlTable { path: string[]; lines: TomlLine[] }

function tomlTables(text: string, name: string): TomlTable[] {
  const tables: TomlTable[] = [{ path: [], lines: [] }];
  for (const line of tomlLines(text)) {
    if (line.header) tables.push({ path: line.header, lines: [] });
    const table = tables[tables.length - 1];
    table.lines.push(line);
    const key = line.header ? [] : keyParts(/^\s*([^=#]+?)\s*=/.exec(line.text)?.[1] ?? '');
    const full = [...table.path, ...key];
    const inline = key.length > 0 && full[0] === 'mcp_servers' && (full.length === 1 || (full[1] === name && table.path.length < 2));
    if (inline) throw new ConfigEditError(`"${name}" would clash with how mcp_servers is written in this file.`);
  }
  return tables;
}

function ownTables(text: string, name: string): TomlTable[] {
  return tomlTables(text, name).filter((table) => table.path[0] === 'mcp_servers' && table.path[1] === name);
}

/** Lines belonging to the table, without the blank or comment lines that lead into the next one. */
function body(table: TomlTable): TomlLine[] {
  const last = table.lines.findLastIndex((line) => line.text.trim() !== '' && !line.text.trim().startsWith('#'));
  return table.lines.slice(0, last + 1);
}

function setting(table: TomlTable, key: string): { lines: TomlLine[]; values: string[] } | undefined {
  const from = table.lines.findIndex((line) => new RegExp(`^\\s*"?${key}"?\\s*=`).test(line.text));
  if (from < 0) return undefined;
  const lines: TomlLine[] = [];
  const values: string[] = [];
  let depth = 0;
  for (const line of table.lines.slice(from)) {
    const source = lines.length ? line.text : line.text.slice(line.text.indexOf('=') + 1);
    lines.push(line);
    for (const token of source.matchAll(/"(?:\\.|[^"\\])*"|'[^']*'|#.*|[[\]]/g)) {
      if (token[0].startsWith('#')) break;
      if (token[0] === '[') depth++;
      else if (token[0] === ']') depth--;
      else values.push(token[0][0] === "'" ? token[0].slice(1, -1) : unquote(token[0]));
    }
    if (depth <= 0) break;
  }
  return { lines, values };
}

function unquote(token: string): string {
  try { return String(JSON.parse(token)); } catch { return token.slice(1, -1); }
}

function tomlSettings(server: ServerCommand, newline: string): string {
  // JSON string escapes are a subset of TOML basic-string escapes.
  return `command = ${JSON.stringify(server.command)}${newline}args = [${server.args.map((arg) => JSON.stringify(arg)).join(', ')}]${newline}`;
}

export function getTomlServer(text: string, name: string): ServerCommand | undefined {
  const tables = ownTables(text, name);
  if (!tables.length) return undefined;
  const main = tables.find((table) => table.path.length === 2);
  return { command: (main && setting(main, 'command')?.values[0]) ?? '', args: (main && setting(main, 'args')?.values) ?? [] };
}

export function setTomlServer(text: string, name: string, server: ServerCommand): string {
  const newline = eol(text);
  const main = ownTables(text, name).find((table) => table.path.length === 2);
  if (!main) {
    const lead = !text.trim() ? '' : `${text}${text.endsWith('\n') ? '' : newline}${newline}`;
    return `${lead}[mcp_servers.${name}]${newline}${tomlSettings(server, newline)}`;
  }
  const replaced = new Set([...(setting(main, 'command')?.lines ?? []), ...(setting(main, 'args')?.lines ?? [])]);
  const [header, ...rest] = main.lines;
  const head = header.text.endsWith('\n') ? header.text : header.text + newline;
  const tail = main.lines[main.lines.length - 1].end;
  return text.slice(0, header.start) + head + tomlSettings(server, newline)
    + rest.filter((line) => !replaced.has(line)).map((line) => text.slice(line.start, line.end)).join('') + text.slice(tail);
}

export function removeTomlServer(text: string, name: string): string {
  let next = text;
  for (const table of ownTables(text, name).reverse()) {
    const lines = body(table);
    let from = lines[0].start;
    let to = lines[lines.length - 1].end;
    if (from === 0) to += /^(?:\r?\n)*/.exec(next.slice(to))?.[0].length ?? 0;
    const blank = /(\r?\n)\r?\n$/.exec(next.slice(0, from));
    if (blank && (to >= next.length || /^\r?\n/.test(next.slice(to)))) from -= blank[1].length;
    next = next.slice(0, from) + next.slice(to);
  }
  return next;
}
