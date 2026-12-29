import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Scrubber } from '../scrubber.js';
import { ChatgptIngester } from './chatgpt.js';

function conversation(id: string) {
  return { id, title: 'Sample', current_node: 'reply', mapping: {
    root: { parent: null, message: { author: { role: 'user' }, create_time: 1, content: { content_type: 'text', parts: ['new request', { image: true }] } } },
    old: { parent: 'root', message: { author: { role: 'assistant' }, create_time: 2, content: { content_type: 'text', parts: ['old reply'] } } },
    hidden: { parent: 'root', message: { author: { role: 'assistant' }, create_time: 3, content: { content_type: 'text', parts: ['hidden'] }, metadata: { is_visually_hidden_from_conversation: true } } },
    reply: { parent: 'hidden', message: { author: { role: 'assistant' }, create_time: 4, content: { content_type: 'code', text: 'new reply' }, metadata: { model_slug: 'gpt-example' } } },
  } };
}
function zip(name: string, content: string, encrypted = false, zip64 = false): Buffer {
  const filename = Buffer.from(name);
  const plain = Buffer.from(content);
  const compressed = deflateRawSync(plain);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(encrypted ? 1 : 0, 6); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(plain.length, 22); local.writeUInt16LE(filename.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(encrypted ? 1 : 0, 8); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(zip64 ? 0xffffffff : compressed.length, 20); central.writeUInt32LE(zip64 ? 0xffffffff : plain.length, 24); central.writeUInt16LE(filename.length, 28);
  const extra = zip64 ? Buffer.alloc(20) : Buffer.alloc(0);
  if (zip64) {
    extra.writeUInt16LE(1); extra.writeUInt16LE(16, 2);
    extra.writeBigUInt64LE(BigInt(plain.length), 4); extra.writeBigUInt64LE(BigInt(compressed.length), 12);
    central.writeUInt16LE(extra.length, 30);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + filename.length + extra.length, 12); end.writeUInt32LE(local.length + filename.length + compressed.length, 16);
  return Buffer.concat([local, filename, compressed, central, filename, extra, end]);
}
function zipMany(files: Array<{ name: string; content: string }>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let localOffset = 0;
  for (const file of files) {
    const single = zip(file.name, file.content);
    const end = single.length - 22;
    const directoryOffset = single.readUInt32LE(end + 16);
    const local = single.subarray(0, directoryOffset);
    const entry = Buffer.from(single.subarray(directoryOffset, end));
    entry.writeUInt32LE(localOffset, 42);
    locals.push(local);
    central.push(entry);
    localOffset += local.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.reduce((sum, entry) => sum + entry.length, 0), 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...locals, ...central, end]);
}
const importer = () => new ChatgptIngester({ scrubber: new Scrubber({ homeDir: '/invented-home' }) });
describe('ChatgptIngester', () => {
  it('imports a deflated zip and follows only the active branch', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'chatgpt-test-'));
    try {
      const path = join(dir, 'export.zip');
      await writeFile(path, zip('nested/conversations.json', JSON.stringify([conversation('sample')])));
      const [item] = await importer().readExport(path);
      const { trace } = importer().ingestConversation(item, path);
      expect(trace.events.map(event => 'text' in event ? event.text : '')).toEqual(['new request\n[attachment]', 'new reply']);
      expect(trace.client?.model).toBe('gpt-example');
      expect(trace.outcome).toBe('completed');
      expect(trace.ingesterExtras?.chatgpt).toMatchObject({ skippedMessages: 1 });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('merges split files and skips malformed conversations', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'chatgpt-test-'));
    try {
      await writeFile(join(dir, 'conversations-000.json'), JSON.stringify([conversation('one'), {}]));
      await writeFile(join(dir, 'conversations-001.json'), JSON.stringify([conversation('two')]));
      await writeFile(join(dir, 'conversations-other.json'), JSON.stringify([conversation('ignored')]));
      expect((await importer().readExport(dir)).map(c => c.id)).toEqual(['one', 'two']);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('guards parent cycles', () => {
    const c = conversation('cycle');
    const cyclic = { ...c, mapping: { ...c.mapping, root: { ...c.mapping.root, parent: 'reply' } } };
    const result = importer().ingestConversation(cyclic, 'conversations.json');
    expect(result.warnings).toContain('Conversation parent cycle detected');
    expect(result.trace.events).toHaveLength(2);
  });
  it('reads ZIP64 entry sizes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'chatgpt-test-'));
    try {
      const path = join(dir, 'export.zip');
      await writeFile(path, zip('conversations.json', JSON.stringify([conversation('zip64')]), false, true));
      expect((await importer().readExport(path))[0].id).toBe('zip64');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('enforces aggregate ZIP limits before inflating files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'chatgpt-test-'));
    try {
      const path = join(dir, 'export.zip');
      const data = zipMany([{ name: 'conversations.json', content: '[]' }, { name: 'conversations-1.json', content: '[]' }]);
      await writeFile(path, data);
      await expect(new ChatgptIngester({ zipLimits: { inflatedBytes: 3 } }).readExport(path)).rejects.toThrow(/total inflated size limit/i);
      await expect(new ChatgptIngester({ zipLimits: { conversationFiles: 1 } }).readExport(path)).rejects.toThrow(/conversation file limit/i);
      await expect(new ChatgptIngester({ zipLimits: { entries: 1 } }).readExport(path)).rejects.toThrow(/directory entry limit/i);
      await expect(new ChatgptIngester({ zipLimits: { archiveBytes: data.length - 1 } }).readExport(path)).rejects.toThrow(/archive size limit/i);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('reports a truncated directory without exposing file contents', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'chatgpt-test-'));
    try {
      const path = join(dir, 'export.zip');
      const data = zip('conversations.json', '[]');
      data.writeUInt32LE(data.length - 25, data.length - 22 + 16);
      await writeFile(path, data);
      await expect(importer().readExport(path)).rejects.toThrow('Damaged ZIP file');
      await writeFile(path, zip('conversations.json', 'private sample contents'));
      await expect(importer().readExport(path)).rejects.toThrow('Invalid ChatGPT conversations JSON');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('rejects encrypted entries', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'chatgpt-test-'));
    try {
      const path = join(dir, 'export.zip');
      await writeFile(path, zip('conversations.json', '[]', true));
      await expect(importer().readExport(path)).rejects.toThrow(/encrypted/i);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
