import type { Readable } from 'node:stream';
import JSZip from 'jszip';
import { fromBufferPromise } from 'yauzl';

async function consumeWorkbookEntry(
  stream: Readable,
  size: number,
  remaining: number,
  collect: boolean,
): Promise<Buffer> {
  if (!Number.isSafeInteger(size) || size < 0 || size > remaining) {
    stream.destroy();
    throw new Error('Workbook entry exceeds its byte budget');
  }

  const content = collect ? Buffer.allocUnsafe(size) : null;
  let offset = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    if (chunk.length > size - offset) {
      stream.destroy();
      throw new Error('Workbook entry exceeds its declared size');
    }
    if (content !== null) {
      chunk.copy(content, offset);
    }
    offset += chunk.length;
  }
  if (offset !== size) throw new Error('Workbook entry ended before its declared size');
  return content ?? Buffer.alloc(0);
}

export async function readWorkbookEntry(stream: Readable, size: number, remaining: number): Promise<Buffer> {
  return consumeWorkbookEntry(stream, size, remaining, true);
}

async function scanWorkbookZip(
  bytes: Buffer,
  maxEntries: number,
  maxBytes: number,
  collect: boolean,
  onFile?: (name: string, content: Buffer) => void,
): Promise<void> {
  const input = await fromBufferPromise(bytes, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true });
  try {
    if (input.entryCount > maxEntries) throw new Error('Workbook has too many ZIP entries');

    const names = new Set<string>();
    let remaining = maxBytes;
    for await (const entry of input.eachEntry()) {
      const name = entry.fileName;
      const directory = name.endsWith('/');
      const path = directory ? name.slice(0, -1) : name;
      if (names.has(path) || path.split('/').some((part) => !part || part === '.' || part === '..' || part.includes('\0'))) {
        throw new Error('Workbook has an invalid or duplicate ZIP entry name');
      }
      names.add(path);
      if (entry.uncompressedSize > remaining || (directory && entry.uncompressedSize !== 0)) {
        throw new Error('Workbook entry exceeds its byte budget');
      }

      const stream = await input.openReadStreamPromise(entry);
      const content = await consumeWorkbookEntry(stream, entry.uncompressedSize, remaining, collect && !directory);
      remaining -= entry.uncompressedSize;
      if (collect && !directory && onFile) {
        onFile(name, content);
      }
    }
  } finally {
    input.close();
  }
}

/**
 * Validates every ZIP entry's path, count, and actual inflated byte count against `maxBytes`
 * without retaining uncompressed entry buffers or building an intermediate JSZip archive in memory.
 */
export async function validateWorkbookZip(bytes: Buffer, maxEntries: number, maxBytes: number): Promise<void> {
  await scanWorkbookZip(bytes, maxEntries, maxBytes, false);
}

export async function normalizeWorkbookZip(bytes: Buffer, maxEntries: number, maxBytes: number): Promise<ArrayBuffer> {
  const output = new JSZip();
  await scanWorkbookZip(bytes, maxEntries, maxBytes, true, (name, content) => {
    output.file(name, content, { createFolders: false });
  });
  // ExcelJS only sees the exact bytes counted above, without re-inflating the supplied archive.
  return output.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
}
