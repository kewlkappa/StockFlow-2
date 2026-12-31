// Reliable IndexedDB persistence, asset storage, AI scan cache, and
// bounded thumbnail/object-URL lifecycle management for StockFlow Bulk Listing.

const DB_NAME = 'stockflow_bulk_work_v1';
const DB_VERSION = 1;
const STORE_NAME = 'rows';

export const V2_PREFIX = 'bulk-batch-v2:';
export const LEGACY_ROLL_PREFIX = 'roll-session:';
export const LEGACY_PHOTO_PREFIX = 'photo-roll:';
export const LEGACY_DONE_PREFIX = 'bulk-legacy-done:';
export const SCAN_CACHE_PREFIX = 'bulk-scan-cache:';

let dbPromise = null;

export function openBulkWorkDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
      req.onsuccess = () => {
        const db = req.result;
        // Safari/iPadOS closes idle IDB connections when backgrounded; reset cache cleanly
        db.onclose = () => { dbPromise = null; };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
    });
  }
  return dbPromise;
}

async function withDbRetry(operation) {
  try {
    return await operation(await openBulkWorkDB());
  } catch (err) {
    if (err?.name === 'InvalidStateError') {
      dbPromise = null;
      return await operation(await openBulkWorkDB());
    }
    throw err;
  }
}

export async function readRows(keys, chunkSize = 32) {
  const unique = [...new Set(keys.filter(Boolean))];
  if (!unique.length) return new Map();
  const out = new Map();
  for (let offset = 0; offset < unique.length; offset += chunkSize) {
    const slice = unique.slice(offset, offset + chunkSize);
    await withDbRetry(db => new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('IndexedDB read aborted'));
      tx.onerror = () => reject(tx.error || new Error('IndexedDB read failed'));
      for (const key of slice) {
        const req = store.get(key);
        req.onsuccess = () => {
          if (req.result !== undefined) out.set(key, req.result);
        };
      }
    }));
  }
  return out;
}

export async function writeRows(mutator) {
  return withDbRetry(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    tx.oncomplete = () => resolve(true);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
    mutator(store);
  }));
}

export async function listKeysWithPrefix(prefix) {
  return withDbRetry(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'));
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error || new Error('Could not list saved sessions'));
  }));
}

export async function markLegacyBatchCompleted(legacyKey) {
  if (!legacyKey) return;
  try {
    await writeRows(store => store.put({ completedAt: Date.now() }, LEGACY_DONE_PREFIX + legacyKey));
  } catch {}
}

export async function listSavedBatchEntries(bundleId = undefined) {
  const [v2Keys, legacyRollKeys, legacyPhotoKeys, doneLegacyKeys] = await Promise.all([
    listKeysWithPrefix(V2_PREFIX).catch(() => []),
    listKeysWithPrefix(LEGACY_ROLL_PREFIX).catch(() => []),
    listKeysWithPrefix(LEGACY_PHOTO_PREFIX).catch(() => []),
    listKeysWithPrefix(LEGACY_DONE_PREFIX).catch(() => []),
  ]);

  const completedLegacy = new Set(doneLegacyKeys.map(k => k.slice(LEGACY_DONE_PREFIX.length)));
  const allKeys = [...v2Keys, ...legacyRollKeys, ...legacyPhotoKeys];
  if (!allKeys.length) return [];
  const rows = await readRows(allKeys);

  const migratedLegacyKeys = new Set();
  for (const key of v2Keys) {
    const state = rows.get(key);
    if (state?.migratedFrom) migratedLegacyKeys.add(state.migratedFrom);
  }

  const entries = [];
  for (const key of v2Keys) {
    const state = rows.get(key);
    if (!state || state.schemaVersion !== 2) continue;
    const origCount = state.photoOrder?.length || Object.keys(state.originalsById || {}).length || 0;
    const coverCount = state.coverSlots?.filter(slot => slot.status !== 'empty').length || 0;
    if (!origCount && !state.coverSlots?.length) continue;
    entries.push({
      key,
      kind: 'v2',
      bundleId: state.bundleId || null,
      updatedAt: Number(state.updatedAt || state.createdAt || 0),
      createdAt: Number(state.createdAt || 0),
      originalCount: origCount,
      coverCount,
      garmentCount: state.garments?.length || 0,
      migratedFrom: state.migratedFrom || null,
      matchesBundle: bundleId === undefined || (state.bundleId || null) === (bundleId || null),
    });
  }

  for (const key of [...legacyRollKeys, ...legacyPhotoKeys]) {
    if (migratedLegacyKeys.has(key) || completedLegacy.has(key)) continue;
    const state = rows.get(key);
    if (!state || (!state.originals?.length && !state.covers?.length && !state.loose?.length)) continue;
    let parsedBundleId = null;
    let timestamp = 0;
    if (key.startsWith(LEGACY_ROLL_PREFIX)) {
      const rest = key.slice(LEGACY_ROLL_PREFIX.length);
      const colonIdx = rest.lastIndexOf(':');
      if (colonIdx > 0) {
        try { parsedBundleId = JSON.parse(rest.slice(0, colonIdx)); } catch {}
        timestamp = Number(rest.slice(colonIdx + 1).split('-')[0]) || 0;
      }
    }
    const origCount = (state.originals?.length || 0) + (state.loose?.length || 0);
    const coverCount = state.covers?.length || 0;
    entries.push({
      key,
      kind: key.startsWith(LEGACY_ROLL_PREFIX) ? 'legacy-roll' : 'legacy-photo-roll',
      bundleId: parsedBundleId,
      updatedAt: timestamp,
      createdAt: timestamp,
      originalCount: origCount,
      coverCount,
      garmentCount: state.groups?.length || 0,
      matchesBundle: bundleId === undefined || (parsedBundleId || null) === (bundleId || null),
    });
  }

  // Sort matching bundle first, then newest first
  entries.sort((a, b) => Number(b.matchesBundle) - Number(a.matchesBundle) || b.updatedAt - a.updatedAt);
  return entries;
}

// Compute SHA-256 fingerprint of a File/Blob
export async function computeFileFingerprint(blob) {
  if (!blob) return null;
  try {
    const buffer = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

// Create a small, crisp JPEG thumbnail data URL (<= 48KB, max 280px) without holding large canvases in memory.
export async function createThumbnailDataUrl(file, maxDim = 280) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 1;
    const h = img.naturalHeight || 1;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    try {
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, tw, th);
      const src = canvas.toDataURL('image/jpeg', 0.78);
      if (!src || !src.startsWith('data:image/')) throw new Error('Thumbnail encoding failed');
      return { src, width: w, height: h };
    } finally {
      canvas.width = canvas.height = 0;
    }
  } finally {
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

// AI scan result cache keyed by SHA-256 file fingerprint so edits/reopens never re-spend AI credits.
export async function readScanCache(fingerprints) {
  const valid = [...new Set(fingerprints.filter(Boolean))];
  if (!valid.length) return new Map();
  try {
    const rows = await readRows(valid.map(h => SCAN_CACHE_PREFIX + h));
    const out = new Map();
    for (const h of valid) {
      const val = rows.get(SCAN_CACHE_PREFIX + h);
      if (val && val.version === 2) out.set(h, val);
    }
    return out;
  } catch {
    return new Map();
  }
}

export async function writeScanCache(entries) {
  if (!entries.length) return;
  try {
    await writeRows(store => {
      for (const { fingerprint, role, sku, isPatch, rotation, highResRetried } of entries) {
        if (!fingerprint) continue;
        store.put({
          version: 2,
          role,
          sku: sku || '',
          isPatch: Boolean(isPatch),
          rotation: rotation || 0,
          highResRetried: Boolean(highResRetried),
          savedAt: Date.now(),
        }, SCAN_CACHE_PREFIX + fingerprint);
      }
    });
  } catch {
    // Non-fatal: scan results are still stored directly on the batch state.
  }
}

/**
 * Coordinates durable, serialized writes for a single bulk batch session.
 * Never reports "Saved" until IndexedDB tx.oncomplete actually resolves.
 * Chunks multi-MB asset puts for Safari/iPad stability and protects Undo-reachable assets
 * from premature deletion (avoiding WebKit IDB-backed File invalidation on Delete + Undo).
 */
export function createBatchPersistence(batch, assetStore, onStatus = () => {}, { getProtectedAssetKeys = () => new Set() } = {}) {
  let writeQueue = Promise.resolve();
  let revision = 0;
  let storedAssetKeys = new Set();
  let discarded = false;

  function markPersistedAssets(keys) {
    storedAssetKeys = new Set(keys);
  }

  function collectActiveAssetKeys() {
    const keys = new Set();
    for (const p of Object.values(batch.originalsById)) {
      if (p.assetKey && !p.importError) keys.add(p.assetKey);
    }
    for (const c of batch.coverSlots) {
      if (c.assetKey && c.status === 'ready') keys.add(c.assetKey);
    }
    return keys;
  }

  function save({ preserveForeignAssets = false } = {}) {
    if (discarded) return writeQueue;
    const version = ++revision;
    const activeKeys = collectActiveAssetKeys();
    const protectedKeys = getProtectedAssetKeys();
    const hasContent = batch.photoOrder.length > 0 || batch.coverSlots.length > 0;
    const snapshot = structuredClone(batch);
    onStatus('saving', 'Saving on this device…');

    writeQueue = writeQueue.then(async () => {
      if (discarded) return false;
      const toPut = [];
      for (const key of activeKeys) {
        if (!storedAssetKeys.has(key)) {
          const asset = assetStore.get(key);
          if (asset?.file) toPut.push([key, { file: asset.file, src: asset.src || '' }]);
        }
      }
      const toDelete = [];
      if (!preserveForeignAssets && !batch.migratedFrom) {
        for (const oldKey of storedAssetKeys) {
          if (!activeKeys.has(oldKey) && !protectedKeys.has(oldKey)) toDelete.push(oldKey);
        }
      }
      // Write new asset blobs in bounded chunks of 6 per transaction so Safari IPC stays responsive
      const ASSET_PUT_CHUNK = 6;
      for (let i = 0; i < toPut.length; i += ASSET_PUT_CHUNK) {
        const chunk = toPut.slice(i, i + ASSET_PUT_CHUNK);
        await writeRows(store => {
          for (const [key, val] of chunk) store.put(val, key);
        });
        for (const [key] of chunk) storedAssetKeys.add(key);
      }
      await writeRows(store => {
        for (const key of toDelete) store.delete(key);
        if (hasContent) store.put(snapshot, batch.id);
        else store.delete(batch.id);
      });
      for (const key of toDelete) storedAssetKeys.delete(key);
      if (version === revision) {
        onStatus(hasContent ? 'saved' : 'empty', hasContent ? 'Saved on this device' : '');
      }
      return true;
    }).catch(error => {
      if (version === revision) {
        onStatus('error', 'Could not save. Keep this tab open and check device storage.');
      }
      console.error('StockFlow bulk batch save failed:', error);
      return false;
    });
    return writeQueue;
  }

  async function discard({ deleteLegacySource = false, markLegacyDone = false } = {}) {
    discarded = true;
    onStatus('saving', 'Removing batch…');
    try {
      await writeQueue.catch(() => {});
      const keysToDelete = [];
      // Only delete assets that are NOT owned by an untouched legacy session unless explicitly discarding both
      for (const key of storedAssetKeys) {
        if (!key.startsWith('roll-file:') || deleteLegacySource) {
          keysToDelete.push(key);
        }
      }
      await writeRows(store => {
        store.delete(batch.id);
        if (deleteLegacySource && batch.migratedFrom) store.delete(batch.migratedFrom);
        else if (markLegacyDone && batch.migratedFrom) store.put({ completedAt: Date.now() }, LEGACY_DONE_PREFIX + batch.migratedFrom);
        for (const key of keysToDelete) store.delete(key);
      });
      storedAssetKeys.clear();
      onStatus('empty', '');
      return true;
    } catch {
      discarded = false;
      onStatus('error', 'Could not discard batch. Check browser storage.');
      return false;
    }
  }

  function flush() {
    return writeQueue;
  }

  return { save, discard, flush, markPersistedAssets };
}

/**
 * In-memory asset map with lazy thumbnail & bounded full-res object URL cleanup.
 */
export function createAssetStore() {
  const assets = new Map(); // assetKey -> { file: File|Blob, src: string }
  const activeUrls = new Set();

  return {
    set(key, asset) {
      if (key && asset) assets.set(key, asset);
    },
    get(key) {
      return assets.get(key) || null;
    },
    has(key) {
      return assets.has(key);
    },
    thumbSrc(key) {
      return assets.get(key)?.src || '';
    },
    file(key) {
      return assets.get(key)?.file || null;
    },
    createObjectUrl(key) {
      const f = assets.get(key)?.file;
      if (!f) return '';
      const url = URL.createObjectURL(f);
      activeUrls.add(url);
      return url;
    },
    revokeObjectUrl(url) {
      if (!url) return;
      if (activeUrls.has(url)) {
        URL.revokeObjectURL(url);
        activeUrls.delete(url);
      }
    },
    releaseAllUrls() {
      for (const url of activeUrls) URL.revokeObjectURL(url);
      activeUrls.clear();
    },
    keys() {
      return [...assets.keys()];
    },
  };
}
