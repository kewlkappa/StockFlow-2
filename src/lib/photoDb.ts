import { MAX_PHOTO_BYTES } from '@/lib/schemas';

const PHOTO_DB_NAME = 'stockflow_listing_images_v1';
const PHOTO_STORE_NAME = 'images';

export interface StoredPhotoRecord {
  blob: Blob;
  name: string;
  type: string;
  addedAt: string;
}

export function validateImageBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return false;
  if (mimeType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return bytes.length >= 8 && sig.every((b, idx) => bytes[idx] === b);
  }
  if (mimeType === 'image/webp') {
    if (bytes.length < 12) return false;
    const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
    const webp = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    return riff === 'RIFF' && webp === 'WEBP';
  }
  return false;
}

function openPhotoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PHOTO_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(PHOTO_STORE_NAME)) {
        req.result.createObjectStore(PHOTO_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open photo database.'));
  });
}

export async function savePhoto(id: string, record: StoredPhotoRecord): Promise<void> {
  const db = await openPhotoDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
      tx.objectStore(PHOTO_STORE_NAME).put(record, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Could not save photo.'));
    });
  } finally {
    db.close();
  }
}

export async function getPhoto(id: string): Promise<StoredPhotoRecord | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openPhotoDb();
  try {
    return await new Promise<StoredPhotoRecord | null>((resolve, reject) => {
      const tx = db.transaction(PHOTO_STORE_NAME, 'readonly');
      const req = tx.objectStore(PHOTO_STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredPhotoRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Could not read photo.'));
    });
  } finally {
    db.close();
  }
}

export async function deletePhotos(ids: string[]): Promise<void> {
  if (!ids.length || typeof indexedDB === 'undefined') return;
  const db = await openPhotoDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
      const store = tx.objectStore(PHOTO_STORE_NAME);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Could not delete photos.'));
    });
  } finally {
    db.close();
  }
}

export async function listPhotoIds(): Promise<string[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openPhotoDb();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(PHOTO_STORE_NAME, 'readonly');
      const req = tx.objectStore(PHOTO_STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
      req.onerror = () => reject(req.error ?? new Error('Could not list photo IDs.'));
    });
  } finally {
    db.close();
  }
}

export function decodeBackupDataUrl(
  dataUrl: string,
): { blob: Blob; type: string; bytes: Uint8Array } | null {
  const match =
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match || !match[1] || !match[2] || match[2].length % 4 !== 0) return null;
  const mimeType = match[1];
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (!validateImageBytes(bytes, mimeType)) return null;
  return {
    blob: new Blob([bytes], { type: mimeType }),
    type: mimeType,
    bytes,
  };
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not encode image.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Compresses an uploaded product photo into a <= 720 KB JPEG/WebP blob
 * so the first photo can always be saved as an Inventory cover thumbnail.
 */
export async function compressImageFile(file: File, maxDimension = 1280): Promise<Blob> {
  if (file.size <= MAX_PHOTO_BYTES && ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (validateImageBytes(bytes, file.type)) {
      return new Blob([bytes], { type: file.type });
    }
  }
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    for (const quality of [0.84, 0.72, 0.58]) {
      const blob = await new Promise<Blob | null>((res) =>
        canvas.toBlob((b) => res(b), 'image/jpeg', quality),
      );
      if (blob && blob.size <= MAX_PHOTO_BYTES) return blob;
    }
    return file;
  } catch {
    return file;
  }
}
