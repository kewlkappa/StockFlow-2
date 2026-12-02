import { describe, expect, it } from 'vitest';
import {
  decodeBackupDataUrl,
  deletePhotos,
  getPhoto,
  listPhotoIds,
  savePhoto,
  validateImageBytes,
} from '@/lib/photoDb';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2sAAAAASUVORK5CYII=';

describe('photoDb.ts — IndexedDB & magic-byte validation', () => {
  it('persists, reads, lists, and deletes blobs in stockflow_listing_images_v1', async () => {
    const decoded = decodeBackupDataUrl(TINY_PNG);
    expect(decoded).not.toBeNull();
    await savePhoto('photo_test_01', {
      blob: decoded!.blob,
      name: 'cover.png',
      type: 'image/png',
      addedAt: '2026-12-02',
    });

    const loaded = await getPhoto('photo_test_01');
    expect(loaded?.name).toBe('cover.png');
    expect(await listPhotoIds()).toContain('photo_test_01');

    await deletePhotos(['photo_test_01']);
    expect(await getPhoto('photo_test_01')).toBeNull();
  });

  it('rejects spoofed MIME types that do not match image magic bytes', () => {
    const fakeJpeg = new Uint8Array([0x3c, 0x73, 0x63, 0x72, 0x69, 0x70, 0x74, 0x3e]); // <script>
    expect(validateImageBytes(fakeJpeg, 'image/jpeg')).toBe(false);
    expect(validateImageBytes(fakeJpeg, 'image/png')).toBe(false);
    expect(validateImageBytes(fakeJpeg, 'image/webp')).toBe(false);
  });
});
