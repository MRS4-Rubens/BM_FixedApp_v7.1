import type { Readable } from 'node:stream';
import JSZip from 'jszip';
import { fromBufferPromise } from 'yauzl';

export async function readWorkbookEntry(stream: Readable, size: number, remaining: number): Promise<Buffer> {
  if (!Number.isSafeInteger(size) || size < 0 || size > remaining) {
    stream.destroy();
    throw new Error('Workbook entry exceeds its byte budget');
  }

  const content = Buffer.allocUnsafe(size);
  let offset = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    if (chunk.length > size - offset) throw new Error('Workbook entry exceeds its declared size');
    chunk.copy(content, offset);
    offset += chunk.length;
  }
  if (offset !== size) throw new Error('Workbook entry ended before its declared size');
  return content;
}

export async function normalizeWorkbookZip(bytes: Buffer, maxEntries: number, maxBytes: number): Promise<ArrayBuffer> {
  const input = await fromBufferPromise(bytes, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true });
  try {
    if (input.entryCount > maxEntries) throw new Error('Workbook has too many ZIP entries');

    const output = new JSZip();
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
      const content = await readWorkbookEntry(stream, entry.uncompressedSize, remaining);
      remaining -= content.length;
      if (!directory) output.file(name, content, { createFolders: false });
    }

    // ExcelJS only sees the exact bytes counted above, without re-inflating the supplied archive.
    return await output.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
  } finally {
    input.close();
  }
}
