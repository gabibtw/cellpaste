/** Reads one file of the archive as text. Undefined if it is not there. */
export type ReadPart = (path: string) => Promise<string | undefined>;

export class TooLargeError extends Error {}

/** More than this in a single part is no spreadsheet a browser could show. */
const MAX_BYTES = 400_000_000;

const GZIP_HEADER = new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);

/** Opens a zip archive with what the platform offers. Undefined if the bytes are not a zip archive. */
export function openZip(bytes: Uint8Array<ArrayBuffer>): ReadPart | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return undefined;

  const parts = new Map<string, { method: number; size: number; start: number; checks: Uint8Array<ArrayBuffer>; encrypted: boolean }>();
  let count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (at === 0xffffffff || count === 0xffff) {
    // Zip64: the locator in front of the end record points to the real one.
    const record = Number(view.getBigUint64(end - 12, true));
    count = Number(view.getBigUint64(record + 32, true));
    at = Number(view.getBigUint64(record + 48, true));
  }
  for (; count > 0; count--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Broken zip directory');
    const name = at + 46;
    const extra = name + view.getUint16(at + 28, true);
    const next = extra + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    let size = view.getUint32(at + 20, true);
    let start = view.getUint32(at + 42, true);
    let fullSize = view.getUint32(at + 24, true);
    // Sizes that did not fit, or that a cautious writer moved, are in the zip64 field.
    for (let field = extra; field < extra + view.getUint16(at + 30, true); field += 4 + view.getUint16(field + 2, true)) {
      if (view.getUint16(field, true) !== 1) continue;
      let value = field + 4;
      if (fullSize === 0xffffffff) {
        fullSize = Number(view.getBigUint64(value, true));
        value += 8;
      }
      if (size === 0xffffffff) {
        size = Number(view.getBigUint64(value, true));
        value += 8;
      }
      if (start === 0xffffffff) start = Number(view.getBigUint64(value, true));
    }
    const checks = bytes.slice(at + 16, at + 24); // the checksum, then room for the size
    new DataView(checks.buffer).setUint32(4, fullSize % 2 ** 32, true);
    parts.set(key(new TextDecoder().decode(bytes.subarray(name, extra))), {
      method: view.getUint16(at + 10, true),
      size,
      start,
      checks,
      encrypted: (view.getUint16(at + 8, true) & 1) === 1,
    });
    at = next;
  }

  return async (path) => {
    const part = parts.get(key(path));
    if (!part) return undefined;
    if (part.encrypted || (part.method !== 0 && part.method !== 8)) throw new Error(`Cannot unpack ${path}`);
    const start = part.start + 30 + view.getUint16(part.start + 26, true) + view.getUint16(part.start + 28, true);
    const content = bytes.subarray(start, start + part.size);
    if (part.method === 0) return readText(new Blob([content]).stream());
    // Unpacked as a gzip file, because then the browser compares the checksum and the size.
    return readText(new Blob([GZIP_HEADER, content, part.checks]).stream().pipeThrough(new DecompressionStream('gzip')));
  };
}

/** A tiny file can unpack to gigabytes, so this counts instead of trusting the size in the archive. */
async function readText(stream: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<string> {
  const decoder = new TextDecoder();
  const reader = stream.getReader();
  const chunks: string[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > MAX_BYTES) {
      await reader.cancel();
      throw new TooLargeError('The unpacked file is too large');
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  return chunks.join('') + decoder.decode();
}

function key(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\//, '').toLowerCase();
}
