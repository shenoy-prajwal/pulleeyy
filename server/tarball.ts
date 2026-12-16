import { Readable } from 'node:stream';
import zlib from 'node:zlib';

export interface TarEntry {
  /** Path inside the archive with its first component (GitHub's "owner-repo-sha/") removed. */
  path: string;
  size: number;
}

export interface TarHandlers {
  /** Return true to receive the entry's bytes in onFile. */
  want(entry: TarEntry): boolean;
  onFile(entry: TarEntry, data: Buffer): void;
  onProgress?(compressedBytes: number, entries: number): void;
}

function cstr(buf: Buffer, start: number, len: number): string {
  const end = buf.indexOf(0, start);
  return buf.toString('utf8', start, end >= 0 && end < start + len ? end : start + len);
}

function octal(buf: Buffer, start: number, len: number): number {
  if (buf[start] & 0x80) {
    // base-256 encoding for large sizes
    let n = 0;
    for (let i = start + 1; i < start + len; i++) n = n * 256 + buf[i];
    return n;
  }
  const s = cstr(buf, start, len).trim();
  return s ? parseInt(s, 8) : 0;
}

function paxPath(data: Buffer): string | null {
  let i = 0;
  let found: string | null = null;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp < 0) break;
    const len = parseInt(data.toString('utf8', i, sp), 10);
    if (!len) break;
    const rec = data.toString('utf8', sp + 1, i + len - 1);
    const eq = rec.indexOf('=');
    if (eq > 0 && rec.slice(0, eq) === 'path') found = rec.slice(eq + 1);
    i += len;
  }
  return found;
}

const stripTop = (p: string) => {
  const i = p.indexOf('/');
  return i >= 0 ? p.slice(i + 1) : '';
};

/** Streams a .tar.gz, calling handlers for regular files; keeps only the bytes asked for. */
export async function readTarGz(body: ReadableStream<Uint8Array>, h: TarHandlers): Promise<void> {
  let compressed = 0;
  let entries = 0;
  let lastReport = 0;
  const source = Readable.fromWeb(body as never);
  source.on('data', (c: Buffer) => {
    compressed += c.length;
    if (h.onProgress && compressed - lastReport > 1 << 20) {
      lastReport = compressed;
      h.onProgress(compressed, entries);
    }
  });
  const gunzip = source.pipe(zlib.createGunzip());

  let buf: Buffer = Buffer.alloc(0);
  // Current entry state
  let remaining = 0; // data bytes left in the current entry
  let pad = 0; // padding after data
  let collect: Buffer[] | null = null;
  let kind: 'file' | 'pax' | 'longname' | 'skip' = 'skip';
  let current: TarEntry | null = null;
  let longName: string | null = null;
  let done = false;

  const finishEntry = () => {
    const data = collect ? Buffer.concat(collect) : null;
    if (kind === 'pax' && data) longName = paxPath(data) ?? longName;
    else if (kind === 'longname' && data) longName = cstr(data, 0, data.length);
    else if (kind === 'file' && current && data) h.onFile(current, data);
    collect = null;
    current = null;
  };

  for await (const chunk of gunzip as AsyncIterable<Buffer>) {
    if (done) continue;
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    let off = 0;
    while (true) {
      if (remaining > 0) {
        const take = Math.min(remaining, buf.length - off);
        if (take <= 0) break;
        if (collect) collect.push(buf.subarray(off, off + take));
        off += take;
        remaining -= take;
        if (remaining > 0) break;
        finishEntry();
      }
      if (pad > 0) {
        const take = Math.min(pad, buf.length - off);
        off += take;
        pad -= take;
        if (pad > 0) break;
      }
      if (buf.length - off < 512) break;
      const header = buf.subarray(off, off + 512);
      off += 512;
      if (header.every((b) => b === 0)) {
        done = true;
        break;
      }
      const size = octal(header, 124, 12);
      const type = String.fromCharCode(header[156] || 0x30);
      const magic = header.toString('utf8', 257, 262);
      const prefix = magic === 'ustar' ? cstr(header, 345, 155) : '';
      const rawName = cstr(header, 0, 100);
      const fullName = longName ?? (prefix ? `${prefix}/${rawName}` : rawName);
      remaining = size;
      pad = (512 - (size % 512)) % 512;
      collect = null;
      if (type === 'x') {
        kind = 'pax';
        collect = [];
      } else if (type === 'L') {
        kind = 'longname';
        collect = [];
      } else if (type === '0' || type === '\0' || type === '7') {
        longName = null;
        entries++;
        const path = stripTop(fullName);
        current = { path, size };
        if (path && h.want(current)) {
          kind = 'file';
          collect = [];
        } else {
          kind = 'skip';
        }
      } else {
        // directories, links, global pax headers
        if (type !== 'g') longName = null;
        kind = 'skip';
      }
      if (remaining === 0) finishEntry();
    }
    buf = off < buf.length ? buf.subarray(off) : Buffer.alloc(0);
  }
  h.onProgress?.(compressed, entries);
}
