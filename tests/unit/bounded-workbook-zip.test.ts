import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { fromBufferPromise, ZipFile } from 'yauzl';
import { describe, expect, it, vi } from 'vitest';
import { normalizeWorkbookZip, readWorkbookEntry } from '@/lib/import/bounded-workbook-zip';
import { inspectZip, MAX_ZIP_UNCOMPRESSED_BYTES, readImportFile } from '@/lib/import/read-file';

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

  it('rejects an expanded stream overrun before handing the workbook to ExcelJS', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Customers');
    sheet.addRows([['Name'], ['Dummy customer']]);
    const original = Buffer.from(await workbook.xlsx.writeBuffer());

    // Simulate a reader returning too many bytes, using ordinary chunks and a valid workbook.
    const openEntry = vi.spyOn(ZipFile.prototype, 'openReadStreamPromise').mockImplementationOnce(async (entry) =>
      Readable.from([Buffer.alloc(entry.uncompressedSize), Buffer.from('a')]),
    );
    const excelReader = vi.spyOn(ExcelJS.Workbook.prototype, 'xlsx', 'get');
    const result = await readImportFile({ fileName: 'customers.xlsx', base64: original.toString('base64') });

    expect(openEntry).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ ok: false, code: 'UNSAFE_FILE' });
    expect(excelReader).not.toHaveBeenCalled();
  });

  it('rejects damaged compressed data after ZIP preflight and before ExcelJS', async () => {
    const archive = new JSZip();
    archive.file('dummy.xml', '<customer>Dummy customer</customer>');
    const bytes = await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const zip = await fromBufferPromise(bytes, { lazyEntries: true });
    try {
      for await (const entry of zip.eachEntry()) {
        const { fileDataStart } = await zip.readLocalFileHeaderPromise(entry, { minimal: true });
        // A reserved DEFLATE block type fails immediately, without producing expanded data.
        bytes[fileDataStart] = 0xff;
      }
    } finally {
      zip.close();
    }

    expect(inspectZip(bytes)).toMatchObject({ entries: 1 });
    await expect(normalizeWorkbookZip(bytes, 1, MAX_ZIP_UNCOMPRESSED_BYTES)).rejects.toMatchObject({ code: 'Z_DATA_ERROR' });

    const excelReader = vi.spyOn(ExcelJS.Workbook.prototype, 'xlsx', 'get');
    await expect(readImportFile({ fileName: 'damaged.xlsx', base64: bytes.toString('base64') }))
      .resolves.toMatchObject({ ok: false, code: 'UNSAFE_FILE' });
    expect(excelReader).not.toHaveBeenCalled();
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
