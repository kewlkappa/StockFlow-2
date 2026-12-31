// Authoritative data model, pure state transitions, and undo/redo history
// for StockFlow's rebuilt bulk listing workflow.

export const BATCH_SCHEMA_VERSION = 2;
export const MAX_LISTING_PHOTOS = 20;
export const MAX_UNDO_STEPS = 50;

export const VALID_ROLES = ['front', 'back', 'detail', 'measurement', 'bag', 'screenshot', 'other'];

export function createId(prefix = '') {
  const raw = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}${raw}` : raw;
}

export function cleanSkuInput(value) {
  return String(value ?? '').trim().replace(/^(?:sku\s*[:#]?\s*|#\s*)/i, '').trim();
}

export function isValidSkuDigits(value) {
  const cleaned = cleanSkuInput(value);
  if (!/^\d+$/.test(cleaned)) return false;
  const num = Number(cleaned);
  return Number.isSafeInteger(num) && num > 0 && num < Number.MAX_SAFE_INTEGER;
}

export function normalizeSkuNumber(value) {
  const cleaned = cleanSkuInput(value);
  if (!isValidSkuDigits(cleaned)) return 0;
  return Number(cleaned);
}

export function createBatchState({
  id = null,
  bundleId = null,
  createdAt = Date.now(),
  migratedFrom = null,
} = {}) {
  const sessionKey = id || `bulk-batch-v2:${JSON.stringify(bundleId || null)}:${createdAt}-${createId()}`;
  return {
    schemaVersion: BATCH_SCHEMA_VERSION,
    id: sessionKey,
    bundleId: bundleId || null,
    createdAt,
    updatedAt: createdAt,
    migratedFrom: migratedFrom || null,
    editVersion: 0,
    orderMode: 'capture', // 'capture' | 'received' | 'reversed' | 'custom'
    orderSummary: '',
    orderConfidence: 'high', // 'high' | 'partial' | 'camera-number' | 'uncertain'
    manualStructureDirty: false,
    originalsById: {}, // Record<photoId, OriginalPhoto>
    photoOrder: [], // string[] — authoritative ordered photo IDs
    garments: [], // GarmentGroup[] — partitions photoOrder cleanly
    coverSlots: [], // CoverSlot[] — strictly preserved supplied order
    warnings: [], // non-fatal import/recovery notices
  };
}

export function createOriginalPhoto({
  id = createId('orig-'),
  assetKey,
  filename = 'photo.jpg',
  mimeType = 'image/jpeg',
  size = 0,
  importIndex = 0,
  importBatchId = 'batch-1',
  fingerprint = null,
  metadata = {},
  ai = {},
  manual = {},
  importError = null,
  trace = [],
} = {}) {
  return {
    id,
    assetKey: assetKey || `bulk-asset:${id}`,
    filename: String(filename || 'photo.jpg'),
    mimeType: String(mimeType || ''),
    size: Number(size) || 0,
    importIndex,
    importBatchId,
    fingerprint: fingerprint || null,
    metadata: {
      captureTime: Number.isFinite(metadata.captureTime) ? metadata.captureTime : null,
      captureSource: metadata.captureSource || 'none',
      cameraModel: String(metadata.cameraModel || ''),
      cameraNumber: Number.isFinite(metadata.cameraNumber) ? metadata.cameraNumber : null,
      width: Number.isFinite(metadata.width) ? metadata.width : null,
      height: Number.isFinite(metadata.height) ? metadata.height : null,
      lastModified: Number.isFinite(metadata.lastModified) ? metadata.lastModified : null,
      isLikelyScreenshot: Boolean(metadata.isLikelyScreenshot),
    },
    ai: {
      role: VALID_ROLES.includes(ai.role) ? ai.role : null,
      sku: typeof ai.sku === 'string' ? cleanSkuInput(ai.sku) : '',
      isPatch: Boolean(ai.isPatch),
      rotation: [0, 90, -90, 180].includes(ai.rotation) ? ai.rotation : 0,
      scannedHash: ai.scannedHash || null,
      scannedAt: Number.isFinite(ai.scannedAt) ? ai.scannedAt : null,
      highResRetried: Boolean(ai.highResRetried),
      sameFront: Boolean(ai.sameFront),
    },
    manual: {
      role: VALID_ROLES.includes(manual.role) ? manual.role : null,
      sku: manual.sku !== undefined && manual.sku !== null ? cleanSkuInput(manual.sku) : null,
      excluded: typeof manual.excluded === 'boolean' ? manual.excluded : null,
    },
    importError: importError || null,
    trace: Array.isArray(trace) ? trace.slice(-24) : [],
  };
}

export function createCoverSlot({
  id = createId('cov-'),
  assetKey = null,
  filename = '',
  importIndex = 0,
  fingerprint = null,
  status = 'ready',
  error = null,
} = {}) {
  return {
    id,
    assetKey: status === 'ready' ? (assetKey || `bulk-asset:${id}`) : null,
    filename: String(filename || ''),
    importIndex,
    fingerprint: fingerprint || null,
    status, // 'ready' | 'failed' | 'empty'
    error: error || null,
  };
}

export function createGarment({
  id = createId('grm-'),
  photoIds = [],
  manualSku = null,
  coverMode = 'positional',
  coverOverrideId = null,
  coverConfirmed = false,
  aiCoverCheck = null,
  stockLink = null,
  keepTogether = false,
  manualBoundary = false,
} = {}) {
  return {
    id,
    photoIds: [...photoIds],
    manualSku: manualSku !== null && manualSku !== undefined ? cleanSkuInput(manualSku) : null,
    coverMode: ['positional', 'override', 'original'].includes(coverMode) ? coverMode : 'positional',
    coverOverrideId: coverOverrideId || null,
    coverConfirmed: Boolean(coverConfirmed),
    aiCoverCheck: aiCoverCheck ? { ...aiCoverCheck } : null,
    stockLink: {
      mode: ['auto', 'linked', 'new'].includes(stockLink?.mode) ? stockLink.mode : 'auto',
      itemId: stockLink?.itemId || null,
      autoPieceId: stockLink?.autoPieceId || null,
    },
    keepTogether: Boolean(keepTogether),
    manualBoundary: Boolean(manualBoundary),
  };
}

export function addPhotoTrace(photo, step, detail = '') {
  if (!photo) return;
  if (!Array.isArray(photo.trace)) photo.trace = [];
  photo.trace.push({ at: Date.now(), step, detail: String(detail || '').slice(0, 140) });
  if (photo.trace.length > 24) photo.trace.splice(0, photo.trace.length - 24);
}

// Single-source-of-truth photo selectors
export function effectiveRole(photo) {
  if (!photo) return 'other';
  if (photo.manual?.role) return photo.manual.role;
  if (photo.ai?.role) return photo.ai.role;
  if (photo.metadata?.isLikelyScreenshot) return 'screenshot';
  return 'other';
}

export function effectivePhotoSku(photo) {
  if (!photo) return '';
  if (photo.manual?.sku !== null && photo.manual?.sku !== undefined) return cleanSkuInput(photo.manual.sku);
  return cleanSkuInput(photo.ai?.sku || '');
}

export function isBagPhoto(photo) {
  return effectiveRole(photo) === 'bag';
}

export function isScreenshotPhoto(photo) {
  return effectiveRole(photo) === 'screenshot';
}

export function isExcludedFromListing(photo) {
  if (!photo) return true;
  if (typeof photo.manual?.excluded === 'boolean') return photo.manual.excluded;
  return Boolean(photo.importError) || isBagPhoto(photo) || isScreenshotPhoto(photo);
}

export function getGarmentPhotos(batch, garment) {
  return garment.photoIds.map(id => batch.originalsById[id]).filter(Boolean);
}

export function getGarmentBagPhotos(batch, garment) {
  return getGarmentPhotos(batch, garment).filter(isBagPhoto);
}

export function getGarmentListingPhotos(batch, garment) {
  return getGarmentPhotos(batch, garment).filter(photo => !isExcludedFromListing(photo));
}

export function getGarmentDistinctBagSkus(batch, garment) {
  const seen = new Map();
  for (const photo of getGarmentBagPhotos(batch, garment)) {
    const sku = effectivePhotoSku(photo);
    const num = normalizeSkuNumber(sku);
    if (num > 0 && !seen.has(num)) seen.set(num, sku);
  }
  return [...seen.values()];
}

export function effectiveGarmentSku(batch, garment) {
  if (!garment) return '';
  if (garment.manualSku !== null && garment.manualSku !== undefined) {
    return cleanSkuInput(garment.manualSku);
  }
  const bagSkus = getGarmentDistinctBagSkus(batch, garment);
  if (bagSkus.length === 1) return bagSkus[0];
  return '';
}

export function hasGarmentSkuConflict(batch, garment) {
  if (garment.manualSku !== null && garment.manualSku !== undefined && garment.manualSku !== '') return false;
  return getGarmentDistinctBagSkus(batch, garment).length > 1;
}

// Enforce the invariant: garments partition photoOrder cleanly with no missing or duplicate photo IDs.
export function reconcileBatchInvariants(batch) {
  const validIds = new Set(Object.keys(batch.originalsById));
  const seenOrder = new Set();
  batch.photoOrder = batch.photoOrder.filter(id => {
    if (!validIds.has(id) || seenOrder.has(id)) return false;
    seenOrder.add(id);
    return true;
  });
  for (const id of validIds) {
    if (!seenOrder.has(id)) {
      batch.photoOrder.push(id);
      seenOrder.add(id);
    }
  }

  const assigned = new Set();
  const cleanGarments = [];
  for (const garment of batch.garments) {
    const keptIds = [];
    for (const pid of garment.photoIds) {
      if (validIds.has(pid) && !assigned.has(pid)) {
        assigned.add(pid);
        keptIds.push(pid);
      }
    }
    if (keptIds.length) {
      garment.photoIds = keptIds;
      cleanGarments.push(garment);
    }
  }

  const unassigned = batch.photoOrder.filter(id => !assigned.has(id));
  if (unassigned.length) {
    cleanGarments.push(createGarment({ photoIds: unassigned }));
  }

  // Keep photoOrder synchronized with the concatenation of garment photoIds
  if (cleanGarments.length) {
    batch.garments = cleanGarments;
    batch.photoOrder = cleanGarments.flatMap(g => g.photoIds);
  } else {
    batch.garments = [];
  }

  // Clean dangling cover overrides
  const coverIds = new Set(batch.coverSlots.map(c => c.id));
  for (const garment of batch.garments) {
    if (garment.coverMode === 'override' && (!garment.coverOverrideId || !coverIds.has(garment.coverOverrideId))) {
      garment.coverMode = 'positional';
      garment.coverOverrideId = null;
    }
  }
  return batch;
}

export function findGarmentContaining(batch, photoId) {
  for (let gIdx = 0; gIdx < batch.garments.length; gIdx++) {
    const pIdx = batch.garments[gIdx].photoIds.indexOf(photoId);
    if (pIdx >= 0) return { garmentIndex: gIdx, photoIndexInGarment: pIdx, garment: batch.garments[gIdx] };
  }
  return null;
}

// Undo / Redo snapshot helpers
export function captureUndoSnapshot(batch) {
  const manuals = {};
  for (const [id, photo] of Object.entries(batch.originalsById)) {
    manuals[id] = {
      role: photo.manual.role,
      sku: photo.manual.sku,
      excluded: photo.manual.excluded,
    };
  }
  return structuredClone({
    bundleId: batch.bundleId ?? null,
    orderMode: batch.orderMode,
    orderSummary: batch.orderSummary,
    orderConfidence: batch.orderConfidence,
    manualStructureDirty: batch.manualStructureDirty,
    photoOrder: batch.photoOrder,
    garments: batch.garments,
    coverSlots: batch.coverSlots,
    originalsById: batch.originalsById,
    warnings: batch.warnings,
    manuals,
  });
}

export function restoreUndoSnapshot(batch, snapshot) {
  const prevOriginals = batch.originalsById || {};
  const copy = structuredClone(snapshot);
  batch.warnings = copy.warnings || [];
  batch.bundleId = copy.bundleId ?? null;
  batch.orderMode = copy.orderMode;
  batch.orderSummary = copy.orderSummary;
  batch.orderConfidence = copy.orderConfidence;
  batch.manualStructureDirty = copy.manualStructureDirty;
  batch.originalsById = copy.originalsById;
  batch.photoOrder = copy.photoOrder;
  batch.garments = copy.garments;
  batch.coverSlots = copy.coverSlots;
  for (const [id, photo] of Object.entries(batch.originalsById)) {
    // Preserve newer AI scan results so Undo only reverts user actions, never completed AI scans.
    const current = prevOriginals[id];
    if (current?.ai) {
      const currentTime = Number(current.ai.scannedAt) || 0;
      const restoredTime = Number(photo.ai?.scannedAt) || 0;
      if ((currentTime > restoredTime) || (current.ai.role && !photo.ai?.role)) {
        photo.ai = structuredClone(current.ai);
      }
    }
  }
  for (const [id, manual] of Object.entries(copy.manuals || {})) {
    if (batch.originalsById[id]) batch.originalsById[id].manual = manual;
  }
  batch.editVersion++;
  batch.updatedAt = Date.now();
  reconcileBatchInvariants(batch);
}

export function createUndoManager(maxSteps = MAX_UNDO_STEPS) {
  const undoStack = [];
  const redoStack = [];
  return {
    record(batch, label = '') {
      undoStack.push({ label, snapshot: captureUndoSnapshot(batch) });
      if (undoStack.length > maxSteps) undoStack.shift();
      redoStack.length = 0;
    },
    canUndo() { return undoStack.length > 0; },
    canRedo() { return redoStack.length > 0; },
    undoLabel() { return undoStack.at(-1)?.label || ''; },
    redoLabel() { return redoStack.at(-1)?.label || ''; },
    getReferencedAssetKeys() {
      const keys = new Set();
      for (const stack of [undoStack, redoStack]) {
        for (const entry of stack) {
          for (const p of Object.values(entry.snapshot.originalsById || {})) {
            if (p?.assetKey) keys.add(p.assetKey);
          }
          for (const slot of entry.snapshot.coverSlots || []) {
            if (slot?.assetKey) keys.add(slot.assetKey);
          }
        }
      }
      return keys;
    },
    undo(batch) {
      const entry = undoStack.pop();
      if (!entry) return null;
      redoStack.push({ label: entry.label, snapshot: captureUndoSnapshot(batch) });
      restoreUndoSnapshot(batch, entry.snapshot);
      return entry.label;
    },
    redo(batch) {
      const entry = redoStack.pop();
      if (!entry) return null;
      undoStack.push({ label: entry.label, snapshot: captureUndoSnapshot(batch) });
      restoreUndoSnapshot(batch, entry.snapshot);
      return entry.label;
    },
    clear() {
      undoStack.length = 0;
      redoStack.length = 0;
    },
  };
}

// Pure structural mutations (all preserve invariants and increment editVersion)
export function touchBatch(batch, markDirty = true) {
  batch.editVersion++;
  batch.updatedAt = Date.now();
  if (markDirty) batch.manualStructureDirty = true;
  reconcileBatchInvariants(batch);
}
const touch = touchBatch;

// Reorder whole groups only on request. Positional cover slots are never sorted.
// Tolerates a missing or duplicate SKU by anchoring missing-SKU pairs between their neighbors.
export function pairsInSkuOrder(batch) {
  const raw = batch.garments.map(g => normalizeSkuNumber(effectiveGarmentSku(batch, g)));
  const positiveCount = raw.filter(n => n > 0).length;
  if (positiveCount < 2) return null;
  const keys = raw.map((n, idx) => {
    if (n > 0) return n;
    let prev = null, next = null;
    for (let j = idx - 1; j >= 0; j--) if (raw[j] > 0) { prev = raw[j]; break; }
    for (let j = idx + 1; j < raw.length; j++) if (raw[j] > 0) { next = raw[j]; break; }
    if (prev !== null && next !== null) return (prev + next) / 2;
    if (prev !== null) return prev + 0.5;
    if (next !== null) return next - 0.5;
    return Number.MAX_SAFE_INTEGER;
  });
  return batch.garments
    .map((garment, i) => ({ garment, key: keys[i], index: i }))
    .sort((a, b) => (a.key - b.key) || (a.index - b.index))
    .map(entry => entry.garment);
}

export function splitGarmentAtPhoto(batch, photoId) {
  const loc = findGarmentContaining(batch, photoId);
  if (!loc || loc.photoIndexInGarment === 0) return null;
  const { garmentIndex, photoIndexInGarment, garment } = loc;
  const firstIds = garment.photoIds.slice(0, photoIndexInGarment);
  const secondIds = garment.photoIds.slice(photoIndexInGarment);

  const firstHasBag = firstIds.some(id => isBagPhoto(batch.originalsById[id]));
  const secondHasBag = secondIds.some(id => isBagPhoto(batch.originalsById[id]));
  const keepSkuOnFirst = Boolean(garment.manualSku) && firstHasBag && !secondHasBag;
  const keepSkuOnSecond = Boolean(garment.manualSku) && !keepSkuOnFirst;
  // Preserve explicit stockLink on whichever half owns the bag (or second half if bag is at end, or first half if neither has bag)
  const linkOnFirst = (firstHasBag && !secondHasBag) || (!firstHasBag && !secondHasBag && !keepSkuOnSecond);
  const linkOnSecond = !linkOnFirst;

  const first = createGarment({
    id: garment.id,
    photoIds: firstIds,
    manualSku: keepSkuOnFirst ? garment.manualSku : null,
    coverMode: garment.coverMode,
    coverOverrideId: garment.coverMode === 'override' ? garment.coverOverrideId : null,
    stockLink: linkOnFirst ? garment.stockLink : null,
    manualBoundary: true,
  });
  const second = createGarment({
    photoIds: secondIds,
    manualSku: keepSkuOnSecond ? garment.manualSku : null,
    stockLink: linkOnSecond ? garment.stockLink : null,
    manualBoundary: true,
  });
  batch.garments.splice(garmentIndex, 1, first, second);
  addPhotoTrace(batch.originalsById[photoId], 'split', `Started new pair at position ${garmentIndex + 2}`);
  touch(batch);
  return { first, second };
}

export function mergeGarments(batch, firstIndex, secondIndex = firstIndex + 1) {
  if (firstIndex < 0 || secondIndex >= batch.garments.length || secondIndex !== firstIndex + 1) return null;
  const first = batch.garments[firstIndex];
  const second = batch.garments[secondIndex];
  const skuA = effectiveGarmentSku(batch, first);
  const skuB = effectiveGarmentSku(batch, second);
  const numA = normalizeSkuNumber(skuA);
  const numB = normalizeSkuNumber(skuB);
  const sameSku = numA > 0 && numA === numB;
  const mergedManualSku = sameSku
    ? (first.manualSku || second.manualSku || null)
    : (first.manualSku && !second.manualSku && !numB)
      ? first.manualSku
      : (second.manualSku && !first.manualSku && !numA)
        ? second.manualSku
        : null;

  const mergedCoverMode = first.coverMode !== 'positional' ? first.coverMode : second.coverMode;
  const mergedCoverOverrideId = mergedCoverMode === 'override'
    ? (first.coverMode === 'override' ? first.coverOverrideId : second.coverOverrideId)
    : null;

  const merged = createGarment({
    id: first.id,
    photoIds: [...first.photoIds, ...second.photoIds],
    manualSku: mergedManualSku,
    coverMode: mergedCoverMode,
    coverOverrideId: mergedCoverOverrideId,
    stockLink: first.stockLink?.mode !== 'auto' ? first.stockLink : second.stockLink,
    keepTogether: true,
    manualBoundary: true,
  });
  batch.garments.splice(firstIndex, 2, merged);
  const firstSecondPhoto = batch.originalsById[second.photoIds[0]];
  if (firstSecondPhoto) addPhotoTrace(firstSecondPhoto, 'merge', `Merged into pair ${firstIndex + 1}`);
  touch(batch);
  return merged;
}

export function movePhotosToGarment(batch, photoIds, targetGarmentId, position = 'end') {
  const moveSet = new Set(photoIds);
  const orderedMove = batch.photoOrder.filter(id => moveSet.has(id));
  if (!orderedMove.length) return false;

  for (const g of batch.garments) {
    g.photoIds = g.photoIds.filter(id => !moveSet.has(id));
  }

  if (targetGarmentId === '__NEW_AT_START__') {
    batch.garments.unshift(createGarment({ photoIds: orderedMove, manualBoundary: true }));
  } else if (targetGarmentId === '__NEW_AT_END__') {
    batch.garments.push(createGarment({ photoIds: orderedMove, manualBoundary: true }));
  } else if (targetGarmentId?.startsWith('__NEW_AFTER__:')) {
    const afterId = targetGarmentId.slice('__NEW_AFTER__:'.length);
    const idx = batch.garments.findIndex(g => g.id === afterId);
    const insertAt = idx >= 0 ? idx + 1 : batch.garments.length;
    batch.garments.splice(insertAt, 0, createGarment({ photoIds: orderedMove, manualBoundary: true }));
  } else if (targetGarmentId?.startsWith('__NEW_BEFORE__:')) {
    const beforeId = targetGarmentId.slice('__NEW_BEFORE__:'.length);
    const idx = batch.garments.findIndex(g => g.id === beforeId);
    const insertAt = idx >= 0 ? idx : 0;
    batch.garments.splice(insertAt, 0, createGarment({ photoIds: orderedMove, manualBoundary: true }));
  } else {
    const target = batch.garments.find(g => g.id === targetGarmentId);
    if (!target) {
      batch.garments.push(createGarment({ photoIds: orderedMove, manualBoundary: true }));
    } else if (position === 'start') {
      target.photoIds.unshift(...orderedMove);
    } else if (position === 'before-bags') {
      const firstBagIdx = target.photoIds.findIndex(id => isBagPhoto(batch.originalsById[id]));
      if (firstBagIdx >= 0) target.photoIds.splice(firstBagIdx, 0, ...orderedMove);
      else target.photoIds.push(...orderedMove);
    } else if (typeof position === 'number' && Number.isInteger(position)) {
      const clamped = Math.max(0, Math.min(target.photoIds.length, position));
      target.photoIds.splice(clamped, 0, ...orderedMove);
    } else {
      target.photoIds.push(...orderedMove);
    }
  }

  batch.orderMode = 'custom';
  batch.orderSummary = 'Custom order';
  for (const id of orderedMove) addPhotoTrace(batch.originalsById[id], 'move', `Moved to ${targetGarmentId}`);
  touch(batch);
  return true;
}

export function setPhotoManualRole(batch, photoId, role, { sku = undefined, splitAfterIfBag = true } = {}) {
  const photo = batch.originalsById[photoId];
  if (!photo || (role !== null && !VALID_ROLES.includes(role))) return false;
  const oldBagSku = isBagPhoto(photo) ? effectivePhotoSku(photo) : '';
  photo.manual.role = role;
  if (sku !== undefined) photo.manual.sku = sku === null ? null : cleanSkuInput(sku);
  if (role === 'bag') {
    photo.manual.excluded = null; // bags auto-exclude
    addPhotoTrace(photo, 'role', `Marked as bag${photo.manual.sku ? ' · SKU ' + photo.manual.sku : ''}`);
    if (splitAfterIfBag) {
      const loc = findGarmentContaining(batch, photoId);
      if (loc) {
        // Advance past any consecutive bag photos to split cleanly before the next garment photo
        let nextIdx = loc.photoIndexInGarment + 1;
        while (nextIdx < loc.garment.photoIds.length && isBagPhoto(batch.originalsById[loc.garment.photoIds[nextIdx]])) {
          nextIdx++;
        }
        if (nextIdx < loc.garment.photoIds.length) {
          const nextPhoto = batch.originalsById[loc.garment.photoIds[nextIdx]];
          if (nextPhoto) {
            splitGarmentAtPhoto(batch, nextPhoto.id);
            return true;
          }
        }
      }
    }
  } else if (role === 'screenshot') {
    photo.manual.excluded = null;
    addPhotoTrace(photo, 'role', 'Marked as screenshot');
  } else {
    // Reclassifying a bag/screenshot as a garment photo restores it to listing automatically
    if (photo.manual.excluded === null) photo.manual.excluded = false;
    photo.manual.sku = null;
    if (oldBagSku) {
      const loc = findGarmentContaining(batch, photoId);
      if (loc && loc.garment.manualSku === oldBagSku) {
        loc.garment.manualSku = null;
      }
    }
    addPhotoTrace(photo, 'role', `Marked as ${role || 'garment photo'}`);
  }
  touch(batch);
  return true;
}

export function setPhotoExcluded(batch, photoIds, excluded) {
  const list = Array.isArray(photoIds) ? photoIds : [photoIds];
  let changed = false;
  for (const id of list) {
    const photo = batch.originalsById[id];
    if (!photo) continue;
    photo.manual.excluded = Boolean(excluded);
    addPhotoTrace(photo, excluded ? 'exclude' : 'include', excluded ? 'Excluded from listing' : 'Included in listing');
    changed = true;
  }
  if (changed) touch(batch, false);
  return changed;
}

export function setGarmentSku(batch, garmentId, skuValue) {
  const garment = batch.garments.find(g => g.id === garmentId);
  if (!garment) return false;
  const cleaned = cleanSkuInput(skuValue);
  const prevNum = normalizeSkuNumber(effectiveGarmentSku(batch, garment));
  const nextNum = normalizeSkuNumber(cleaned);
  garment.manualSku = cleaned;
  // Keep a single bag photo's manual SKU in sync so tile badge and header always agree
  const bags = getGarmentBagPhotos(batch, garment);
  if (bags.length === 1) {
    bags[0].manual.sku = cleaned;
  }
  if (prevNum !== nextNum && garment.stockLink?.mode === 'linked') {
    garment.stockLink = { mode: 'auto', itemId: null, autoPieceId: garment.stockLink.autoPieceId };
  }
  touch(batch, false);
  return true;
}

export function setPhotoBagSku(batch, photoId, skuValue) {
  const photo = batch.originalsById[photoId];
  if (!photo) return false;
  const cleaned = cleanSkuInput(skuValue);
  photo.manual.sku = cleaned;
  const loc = findGarmentContaining(batch, photoId);
  if (loc) {
    const bags = getGarmentBagPhotos(batch, loc.garment);
    const prevNum = normalizeSkuNumber(effectiveGarmentSku(batch, loc.garment));
    if (bags.length <= 1) {
      loc.garment.manualSku = cleaned;
    } else if (loc.garment.manualSku) {
      // Do not silently mask multi-bag conflicts unless all bags now agree
      const distinct = new Set(bags.map(b => normalizeSkuNumber(effectivePhotoSku(b))).filter(Boolean));
      loc.garment.manualSku = distinct.size <= 1 ? cleaned : null;
    }
    const nextNum = normalizeSkuNumber(effectiveGarmentSku(batch, loc.garment));
    if (prevNum !== nextNum && loc.garment.stockLink?.mode === 'linked') {
      loc.garment.stockLink = { mode: 'auto', itemId: null, autoPieceId: loc.garment.stockLink.autoPieceId };
    }
  }
  addPhotoTrace(photo, 'sku', cleaned ? `Bag SKU set to ${cleaned}` : 'Cleared bag SKU');
  touch(batch, false);
  return true;
}

export function insertPhotosAfter(batch, afterPhotoId, newPhotos, targetGarmentId = null) {
  if (!newPhotos.length) return false;
  for (const photo of newPhotos) {
    batch.originalsById[photo.id] = photo;
  }
  const newIds = newPhotos.map(p => p.id);
  if (afterPhotoId) {
    const loc = findGarmentContaining(batch, afterPhotoId);
    if (loc) {
      loc.garment.photoIds.splice(loc.photoIndexInGarment + 1, 0, ...newIds);
      touch(batch);
      return true;
    }
  }
  if (targetGarmentId) {
    const garment = batch.garments.find(g => g.id === targetGarmentId);
    if (garment) {
      const firstBag = garment.photoIds.findIndex(id => isBagPhoto(batch.originalsById[id]));
      if (firstBag >= 0) garment.photoIds.splice(firstBag, 0, ...newIds);
      else garment.photoIds.push(...newIds);
      touch(batch);
      return true;
    }
  }
  batch.garments.push(createGarment({ photoIds: newIds, manualBoundary: true }));
  touch(batch);
  return true;
}

export function replaceOriginalPhoto(batch, oldPhotoId, replacementPhoto) {
  const loc = findGarmentContaining(batch, oldPhotoId);
  if (!loc) return false;
  const old = batch.originalsById[oldPhotoId];
  const prevRole = effectiveRole(old);
  const prevSku = effectivePhotoSku(old);
  replacementPhoto.importIndex = old.importIndex;
  replacementPhoto.manual = { ...old.manual };
  // Never let replacing an AI-detected bag sticker or screenshot silently turn it into a live listing photo!
  if (!replacementPhoto.manual.role && (prevRole === 'bag' || prevRole === 'screenshot' || prevRole === 'front' || prevRole === 'back' || prevRole === 'measurement')) {
    replacementPhoto.manual.role = prevRole;
  }
  if (prevRole === 'bag' && !replacementPhoto.manual.sku && prevSku) {
    replacementPhoto.manual.sku = prevSku;
  }
  batch.originalsById[replacementPhoto.id] = replacementPhoto;
  delete batch.originalsById[oldPhotoId];
  loc.garment.photoIds.splice(loc.photoIndexInGarment, 1, replacementPhoto.id);
  addPhotoTrace(replacementPhoto, 'replace', `Replaced ${old.filename} (preserved ${prevRole})`);
  touch(batch, false);
  return true;
}

export function removeOriginalPhoto(batch, photoId) {
  const loc = findGarmentContaining(batch, photoId);
  if (!loc) return false;
  delete batch.originalsById[photoId];
  loc.garment.photoIds.splice(loc.photoIndexInGarment, 1);
  touch(batch);
  return true;
}

function snapshotGarmentCoverKeys(batch) {
  return new Map(batch.garments.map((g, i) => {
    if (g.coverMode === 'original') return [g.id, '__original__'];
    if (g.coverMode === 'override' && g.coverOverrideId) {
      const slot = batch.coverSlots.find(s => s.id === g.coverOverrideId);
      return [g.id, slot ? `${slot.id}:${slot.fingerprint || slot.filename}` : ''];
    }
    const slot = batch.coverSlots[i];
    return [g.id, slot ? `${slot.id}:${slot.fingerprint || slot.filename}` : ''];
  }));
}

function clearChangedCoverConfirmations(batch, prevKeys) {
  const nextKeys = snapshotGarmentCoverKeys(batch);
  for (const g of batch.garments) {
    if (prevKeys.get(g.id) !== nextKeys.get(g.id)) {
      g.coverConfirmed = false;
      g.aiCoverCheck = null;
    }
  }
}

export function setGarmentCoverConfirmed(batch, garmentId, confirmed) {
  const garment = batch.garments.find(g => g.id === garmentId);
  if (!garment) return false;
  garment.coverConfirmed = Boolean(confirmed);
  touch(batch, false);
  return true;
}

// Cover sequence operations — NEVER sorted by timestamp/filename/similarity!
export function swapCoverSlots(batch, indexA, indexB) {
  if (indexA < 0 || indexB < 0 || indexA >= batch.coverSlots.length || indexB >= batch.coverSlots.length || indexA === indexB) return false;
  const prev = snapshotGarmentCoverKeys(batch);
  [batch.coverSlots[indexA], batch.coverSlots[indexB]] = [batch.coverSlots[indexB], batch.coverSlots[indexA]];
  clearChangedCoverConfirmations(batch, prev);
  touch(batch, false);
  return true;
}

export function moveCoverSlot(batch, fromIndex, toIndex) {
  if (fromIndex < 0 || fromIndex >= batch.coverSlots.length) return false;
  const clamped = Math.max(0, Math.min(batch.coverSlots.length - 1, toIndex));
  if (fromIndex === clamped) return false;
  const prev = snapshotGarmentCoverKeys(batch);
  const [slot] = batch.coverSlots.splice(fromIndex, 1);
  batch.coverSlots.splice(clamped, 0, slot);
  clearChangedCoverConfirmations(batch, prev);
  touch(batch, false);
  return true;
}

export function insertBlankCoverSlot(batch, atIndex) {
  const clamped = Math.max(0, Math.min(batch.coverSlots.length, atIndex));
  const prev = snapshotGarmentCoverKeys(batch);
  batch.coverSlots.splice(clamped, 0, createCoverSlot({ status: 'empty', filename: 'Blank slot' }));
  clearChangedCoverConfirmations(batch, prev);
  touch(batch, false);
  return true;
}

export function removeCoverSlot(batch, index) {
  if (index < 0 || index >= batch.coverSlots.length) return false;
  const prev = snapshotGarmentCoverKeys(batch);
  batch.coverSlots.splice(index, 1);
  clearChangedCoverConfirmations(batch, prev);
  touch(batch, false);
  return true;
}

export function replaceCoverSlot(batch, index, newSlot) {
  if (index < 0 || index >= batch.coverSlots.length) return false;
  const prev = snapshotGarmentCoverKeys(batch);
  const existing = batch.coverSlots[index];
  newSlot.id = existing.id; // preserve stable slot ID for any explicit garment override
  newSlot.importIndex = existing.importIndex;
  batch.coverSlots[index] = newSlot;
  clearChangedCoverConfirmations(batch, prev);
  touch(batch, false);
  return true;
}

export function setGarmentCoverChoice(batch, garmentId, { mode, coverSlotId = null }) {
  const garment = batch.garments.find(g => g.id === garmentId);
  if (!garment) return false;
  const prev = snapshotGarmentCoverKeys(batch);
  garment.coverMode = mode;
  garment.coverOverrideId = mode === 'override' ? coverSlotId : null;
  clearChangedCoverConfirmations(batch, prev);
  touch(batch, false);
  return true;
}
