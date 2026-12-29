import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

// Shared JSONL parser. Tolerates corrupt lines silently — callers can
// surface a count via warnings if useful. Returns line numbers (1-based)
// so SourceRef entries on emitted events can point back to the byte range.

export interface RawLine {
  raw: Record<string, unknown>;
  lineNumber: number;
}

export async function readJsonlFile(filePath: string, opts: { maxLineChars?: number } = {}): Promise<RawLine[]> {
  const out: RawLine[] = [];
  const input = createReadStream(filePath, { encoding: 'utf-8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  input.on('error', (error) => lines.emit('error', error));
  let lineNumber = 0;
  for await (const line of lines) {
    lineNumber++;
    if (line.length > (opts.maxLineChars ?? 4_000_000)) continue;
    const parsed = parseJsonl(line);
    if (parsed.length) out.push({ raw: parsed[0].raw, lineNumber });
  }
  return out;
}

export function parseJsonl(text: string): RawLine[] {
  const out: RawLine[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') {
        out.push({ raw: parsed as Record<string, unknown>, lineNumber: i + 1 });
      }
    } catch {
      // Tolerate corrupt lines — every ingester treats this as "skip and
      // continue" rather than "abort the whole file."
    }
  }
  return out;
}
