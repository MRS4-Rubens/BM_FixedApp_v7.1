import { beforeEach, describe, expect, it, vi } from 'vitest';

const storageState = vi.hoisted(() => ({
  getFileBuffer: vi.fn<(key: string) => Promise<Buffer>>(),
}));

vi.mock('@/lib/storage/idrive', () => ({
  getFileBuffer: storageState.getFileBuffer,
  deleteFileFromStorage: vi.fn(),
  uploadFileToStorage: vi.fn(),
}));

vi.mock('@/lib/actions/_shared/logger', () => ({
  logError: vi.fn(),
}));

import { clearLogoCacheForTests, loadLogoDataUri } from '@/lib/storage/logo';

describe('SPA-M4: loadLogoDataUri 8 MB LRU cache', () => {
  beforeEach(() => {
    clearLogoCacheForTests();
    storageState.getFileBuffer.mockReset();
  });

  it('caches logo Data URIs by immutable key and avoids repeated storage downloads', async () => {
    storageState.getFileBuffer.mockResolvedValue(Buffer.from('fake-png-bytes'));

    const first = await loadLogoDataUri('logos/biz-1/logo-abc.png');
    const second = await loadLogoDataUri('logos/biz-1/logo-abc.png');

    expect(first).toBe(`data:image/png;base64,${Buffer.from('fake-png-bytes').toString('base64')}`);
    expect(second).toBe(first);
    expect(storageState.getFileBuffer).toHaveBeenCalledTimes(1);
  });

  it('evicts the least recently used entry when exceeding the 8 MB character cap', async () => {
    // 2.5 MB raw -> ~3.33 MB base64 Data URI per entry; 2 entries (~6.67 MB) fit in 8 MB, 3rd (~10 MB) evicts LRU
    const chunkA = Buffer.alloc(2.5 * 1024 * 1024, 1);
    const chunkB = Buffer.alloc(2.5 * 1024 * 1024, 2);
    const chunkC = Buffer.alloc(2.5 * 1024 * 1024, 3);

    storageState.getFileBuffer
      .mockResolvedValueOnce(chunkA)
      .mockResolvedValueOnce(chunkB)
      .mockResolvedValueOnce(chunkC)
      .mockResolvedValueOnce(chunkB);

    await loadLogoDataUri('logos/a.png');
    await loadLogoDataUri('logos/b.png');
    // Touch 'a' so 'b' becomes least recently used
    await loadLogoDataUri('logos/a.png');
    // Inserting 'c' evicts 'b' (not 'a')
    await loadLogoDataUri('logos/c.png');

    expect(storageState.getFileBuffer).toHaveBeenCalledTimes(3);

    // 'a' should still be a cache hit
    await loadLogoDataUri('logos/a.png');
    expect(storageState.getFileBuffer).toHaveBeenCalledTimes(3);

    // 'b' was evicted, so it re-fetches
    await loadLogoDataUri('logos/b.png');
    expect(storageState.getFileBuffer).toHaveBeenCalledTimes(4);
  });

  it('returns null without caching for unsupported key extensions or storage errors', async () => {
    const badExt = await loadLogoDataUri('logos/bad.txt');
    expect(badExt).toBeNull();
    expect(storageState.getFileBuffer).not.toHaveBeenCalled();

    storageState.getFileBuffer.mockRejectedValueOnce(new Error('S3 timeout'));
    const failed = await loadLogoDataUri('logos/missing.png');
    expect(failed).toBeNull();
  });
});
