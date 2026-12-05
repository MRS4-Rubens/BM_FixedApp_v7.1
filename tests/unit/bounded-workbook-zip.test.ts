import { Readable } from 'node:stream';
import JSZip from 'jszip';
import { fromBufferPromise } from 'yauzl';
import { describe, expect, it } from 'vitest';
import { normalizeWorkbookZip, readWorkbookEntry } from '@/lib/import/bounded-workbook-zip';

describe('workbook expanded byte limit', () => {
  it('accepts an entry that consumes the remaining budget exactly', async () => {
    const stream = Readable.from([Buffer.from('ab'), Buffer.from('cd')]);
    await expect(readWorkbookEntry(stream, 4, 4)).resolves.toEqual(Buffer.from('abcd'));
  });

  it('stops an expanding stream when actual bytes exceed the declared size', async () => {
    const stream = Readable.from([Buffer.from('ab'), Buffer.from('cd')]);
    await expect(readWorkbookEntry(stream, 3, 3)).rejects.toThrow('exceeds its declared size');
    expect(stream.destroyed).toBe(true);
  });

  it('rejects a truncated entry without passing a partial buffer to the workbook parser', async () => {
    const stream = Readable.from([Buffer.from('ab')]);
    await expect(readWorkbookEntry(stream, 3, 3)).rejects.toThrow('ended before its declared size');
  });

  it('shares the budget across entries and returns their verified bytes as stored ZIP entries', async () => {
    const archive = new JSZip();
    archive.file('first.xml', 'abc');
    archive.file('second.xml', 'def');
    const input = await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });

    await expect(normalizeWorkbookZip(input, 2, 5)).rejects.toThrow('byte budget');
    const normalized = await normalizeWorkbookZip(input, 2, 6);
    const zip = await fromBufferPromise(Buffer.from(normalized), { lazyEntries: true });
    try {
      const entries: string[] = [];
      for await (const entry of zip.eachEntry()) {
        expect(entry.compressionMethod).toBe(0);
        entries.push(entry.fileName);
      }
      expect(entries).toEqual(['first.xml', 'second.xml']);
    } finally {
      zip.close();
    }
    const contents = await JSZip.loadAsync(normalized);
    await expect(contents.file('first.xml')?.async('string')).resolves.toBe('abc');
    await expect(contents.file('second.xml')?.async('string')).resolves.toBe('def');
  });
});
