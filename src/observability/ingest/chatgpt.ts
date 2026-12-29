import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { z } from 'zod';
import { Scrubber } from '../scrubber.js';
import type { SessionEvent, SessionTrace } from '../session-trace.js';
import type { ProjectResolver } from '../project-identity.js';
import { dominantModel } from './_shared/labels.js';

const messageSchema = z.object({
  author: z.object({ role: z.string() }),
  create_time: z.number().nullish(),
  content: z.object({ content_type: z.string(), parts: z.array(z.unknown()).optional(), text: z.string().optional() }),
  metadata: z.object({ model_slug: z.string().nullish(), is_visually_hidden_from_conversation: z.boolean().optional() }).nullish(),
});
const nodeSchema = z.object({ id: z.string().optional(), parent: z.string().nullish(), children: z.array(z.string()).optional(), message: messageSchema.nullish() });
const conversationSchema = z.object({
  id: z.string().optional(), conversation_id: z.string().optional(), title: z.string().nullish(),
  create_time: z.number().nullish(), update_time: z.number().nullish(), current_node: z.string().nullish(),
  mapping: z.record(z.string(), nodeSchema),
}).refine(c => Boolean(c.id || c.conversation_id));
export type ChatgptConversation = z.infer<typeof conversationSchema>;
const filePattern = /^conversations(-\d+)?\.json$/;
const maxEntry = 1024 * 1024 * 1024;
interface ZipLimits {
  archiveBytes: number;
  entries: number;
  conversationFiles: number;
  inflatedBytes: number;
}
const defaultZipLimits: ZipLimits = {
  archiveBytes: 2 * 1024 * 1024 * 1024,
  entries: 100_000,
  conversationFiles: 200,
  inflatedBytes: 2 * 1024 * 1024 * 1024,
};

function safeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('ZIP size or offset is too large');
  return Number(value);
}

function* zipEntries(data: Buffer, limits: ZipLimits): Generator<Buffer> {
  const requireBytes = (offset: number, length: number): void => {
    if (offset < 0 || length < 0 || offset > data.length - length) throw new Error('Damaged ZIP file');
  };
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50 && i + 22 + data.readUInt16LE(i + 20) === data.length) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Damaged ZIP file');
  let count = data.readUInt16LE(eocd + 10);
  let offset = data.readUInt32LE(eocd + 16);
  if (count === 0xffff || offset === 0xffffffff || data.readUInt32LE(eocd + 12) === 0xffffffff) {
    const locator = eocd - 20;
    requireBytes(locator, 20);
    if (data.readUInt32LE(locator) !== 0x07064b50) throw new Error('Damaged ZIP file');
    const record = safeNumber(data.readBigUInt64LE(locator + 8));
    requireBytes(record, 56);
    if (data.readUInt32LE(record) !== 0x06064b50) throw new Error('Damaged ZIP file');
    count = safeNumber(data.readBigUInt64LE(record + 32));
    offset = safeNumber(data.readBigUInt64LE(record + 48));
  }
  if (count > limits.entries) throw new Error('ZIP directory entry limit exceeded');
  const entries: Array<{ name: string; local: number; compressed: number; size: number; method: number }> = [];
  let totalSize = 0;
  for (let i = 0; i < count; i++) {
    requireBytes(offset, 46);
    if (data.readUInt32LE(offset) !== 0x02014b50) throw new Error('Damaged ZIP file');
    const flags = data.readUInt16LE(offset + 8);
    const method = data.readUInt16LE(offset + 10);
    let compressed = data.readUInt32LE(offset + 20);
    let size = data.readUInt32LE(offset + 24);
    const nameLength = data.readUInt16LE(offset + 28);
    const extraLength = data.readUInt16LE(offset + 30);
    const commentLength = data.readUInt16LE(offset + 32);
    let local = data.readUInt32LE(offset + 42);
    requireBytes(offset + 46, nameLength + extraLength + commentLength);
    const name = data.toString('utf8', offset + 46, offset + 46 + nameLength);
    const extraEnd = offset + 46 + nameLength + extraLength;
    let extra = offset + 46 + nameLength;
    while (extra + 4 <= extraEnd) {
      const tag = data.readUInt16LE(extra);
      const length = data.readUInt16LE(extra + 2);
      let pos = extra + 4;
      if (pos + length > extraEnd) throw new Error('Damaged ZIP file');
      if (tag === 1) {
        const next = (): number => { if (pos + 8 > extra + 4 + length) throw new Error('Damaged ZIP file'); const n = safeNumber(data.readBigUInt64LE(pos)); pos += 8; return n; };
        if (size === 0xffffffff) size = next();
        if (compressed === 0xffffffff) compressed = next();
        if (local === 0xffffffff) local = next();
      }
      extra += 4 + length;
    }
    if (extra !== extraEnd) throw new Error('Damaged ZIP file');
    if (flags & 1) throw new Error('Encrypted ZIP entries are not supported');
    if (filePattern.test(basename(name.replace(/\\/g, '/')))) {
      if (size > maxEntry) throw new Error('ZIP entry exceeds 1 GB limit');
      totalSize += size;
      if (totalSize > limits.inflatedBytes) throw new Error('ZIP total inflated size limit exceeded');
      entries.push({ name, local, compressed, size, method });
      if (entries.length > limits.conversationFiles) throw new Error('ZIP conversation file limit exceeded');
    }
    offset = extraEnd + commentLength;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  let inflated = 0;
  for (const { local, compressed, size, method } of entries) {
    requireBytes(local, 30);
    if (data.readUInt32LE(local) !== 0x04034b50) throw new Error('Damaged ZIP file');
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    requireBytes(start, compressed);
    const bytes = data.subarray(start, start + compressed);
    let content: Buffer;
    if (method === 0) content = bytes;
    else if (method === 8) {
      try {
        content = inflateRawSync(bytes, { maxOutputLength: Math.min(maxEntry, limits.inflatedBytes - inflated, size) || 1 });
      } catch {
        throw new Error('Damaged ZIP file');
      }
    } else throw new Error(`Unsupported ZIP compression method: ${method}`);
    if (content.length !== size) throw new Error('Damaged ZIP file');
    inflated += content.length;
    if (inflated > limits.inflatedBytes) throw new Error('ZIP total inflated size limit exceeded');
    yield content;
  }
}

function timestamp(seconds: number | null | undefined): string | undefined {
  if (seconds == null || !Number.isFinite(seconds)) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export class ChatgptIngester {
  private readonly scrubber: Scrubber;
  private readonly zipLimits: ZipLimits;
  constructor(opts: { scrubber?: Scrubber; resolver?: ProjectResolver; zipLimits?: Partial<ZipLimits> } = {}) {
    this.scrubber = opts.scrubber ?? new Scrubber();
    this.zipLimits = { ...defaultZipLimits, ...opts.zipLimits };
  }

  async readExport(path: string): Promise<ChatgptConversation[]> {
    const info = await stat(path);
    const conversations: ChatgptConversation[] = [];
    let index = 0;
    const consume = (content: Buffer): void => {
      let parsed: unknown;
      try { parsed = JSON.parse(content.toString('utf8')); }
      catch { throw new Error('Invalid ChatGPT conversations JSON'); }
      if (!Array.isArray(parsed)) throw new Error('ChatGPT conversations file must contain an array');
      for (const item of parsed) {
        const result = conversationSchema.safeParse(item);
        if (result.success) conversations.push(result.data);
        else console.warn(`Skipping malformed conversation at index ${index}`);
        index++;
      }
    };
    if (info.isDirectory()) {
      const names = (await readdir(path)).filter(name => filePattern.test(name)).sort();
      for (const name of names) consume(await readFile(join(path, name)));
    } else if (path.toLowerCase().endsWith('.zip')) {
      if (info.size > this.zipLimits.archiveBytes) throw new Error('ZIP archive size limit exceeded');
      const data = await readFile(path);
      if (data.length > this.zipLimits.archiveBytes) throw new Error('ZIP archive size limit exceeded');
      for (const content of zipEntries(data, this.zipLimits)) consume(content);
    } else {
      if (!path.toLowerCase().endsWith('.json')) throw new Error('Expected a ChatGPT export .zip, folder or .json file');
      consume(await readFile(path));
    }
    return conversations;
  }

  ingestConversation(c: ChatgptConversation, sourceFile: string): { trace: SessionTrace; warnings: string[] } {
    const nodes = c.mapping;
    let current = c.current_node ?? undefined;
    if (!current) {
      const parents = new Set(Object.values(nodes).map(node => node.parent).filter((id): id is string => Boolean(id)));
      const leaves = Object.entries(nodes).filter(([id]) => !parents.has(id));
      leaves.sort((a, b) => (b[1].message?.create_time ?? -Infinity) - (a[1].message?.create_time ?? -Infinity));
      current = leaves[0]?.[0];
    }
    const branch: Array<z.infer<typeof nodeSchema>> = [];
    const seen = new Set<string>();
    const warnings: string[] = [];
    while (current && nodes[current]) {
      if (seen.has(current)) { warnings.push('Conversation parent cycle detected'); break; }
      seen.add(current);
      const node: z.infer<typeof nodeSchema> = nodes[current];
      branch.push(node);
      current = node.parent ?? undefined;
    }
    branch.reverse();
    const events: SessionEvent[] = [];
    let skipped = 0;
    const models: Array<string | undefined> = [];
    let lastUser = -1;
    let lastAssistant = -1;
    for (const node of branch) {
      const message = node.message;
      if (!message) continue;
      const role = message.author.role;
      if (message.metadata?.is_visually_hidden_from_conversation || (role !== 'user' && role !== 'assistant')) { skipped++; continue; }
      const content = message.content;
      const text = content.parts?.map(part => typeof part === 'string' ? part : '[attachment]').join('\n') ?? content.text;
      if (text === undefined) { skipped++; continue; }
      const source = { kind: 'chatgpt-export' as const, file: this.scrubber.scrubPath(sourceFile) };
      const base = { seq: events.length, timestamp: timestamp(message.create_time), source, text: this.scrubber.scrubMessage(text).text };
      if (role === 'user') { lastUser = events.length; events.push({ ...base, kind: 'user_message', origin: 'human' }); }
      else { const model = message.metadata?.model_slug ? this.scrubber.scrubMessage(message.metadata.model_slug).text : undefined; models.push(model); lastAssistant = events.length; events.push({ ...base, kind: 'agent_message', model }); }
    }
    const model = dominantModel(models);
    const trace: SessionTrace = {
      schemaVersion: '1', sessionId: `chatgpt:${c.id || c.conversation_id}`, agentCli: { name: 'chatgpt' },
      workspace: { cwdScrubbed: '(unknown)' }, client: { app: 'chatgpt', provider: 'openai', model, initiator: 'human' },
      startedAt: timestamp(c.create_time), endedAt: timestamp(c.update_time),
      outcome: lastUser >= 0 && lastAssistant > lastUser ? 'completed' : 'unknown', events,
      scrubbing: this.scrubber.manifest(), ingesterExtras: { chatgpt: { titleScrubbed: this.scrubber.scrubMessage(c.title ?? '').text, skippedMessages: skipped } },
    };
    return { trace, warnings };
  }
}
