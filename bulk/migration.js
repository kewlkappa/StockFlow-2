// Safe, non-destructive recovery and migration of saved StockFlow batches,
// including legacy `roll-session:*` and `photo-roll:*` IndexedDB sessions.

import {
  createBatchState,
  createCoverSlot,
  createGarment,
  createOriginalPhoto,
  addPhotoTrace,
  reconcileBatchInvariants,
  cleanSkuInput,
} from './model.js';
import { computeChronologicalOrder, extractCameraNumber, detectLikelyScreenshot } from './ordering.js';
import { buildAutomaticGarments } from './grouping.js';
import { readRows, LEGACY_ROLL_PREFIX, V2_PREFIX } from './storage.js';

/**
 * Pure conversion from a legacy `roll-session:*` / `photo-roll:*` state object
 * + its loaded asset map into a clean v2 BatchState.
 * NEVER mutates or deletes the legacy IndexedDB row.
 */
export function migrateLegacyRollState(legacyKey, legacyState, loadedAssetsMap, { bundleId = null } = {}) {
  let resolvedBundleId = bundleId;
  let createdAt = Date.now();

  if (legacyKey.startsWith(LEGACY_ROLL_PREFIX)) {
    const rest = legacyKey.slice(LEGACY_ROLL_PREFIX.length);
    const colon = rest.lastIndexOf(':');
    if (colon > 0) {
      if (resolvedBundleId === null) {
        try { resolvedBundleId = JSON.parse(rest.slice(0, colon)); } catch {}
      }
      const ts = Number(rest.slice(colon + 1).split('-')[0]);
      if (Number.isFinite(ts) && ts > 0) createdAt = ts;
    }
  }

  const batch = createBatchState({
    bundleId: resolvedBundleId,
    createdAt,
    migratedFrom: legacyKey,
  });

  const legacyOriginals = Array.isArray(legacyState?.originals) ? legacyState.originals : [];
  const legacyLoose = Array.isArray(legacyState?.loose) ? legacyState.loose : [];
  const legacyCovers = Array.isArray(legacyState?.covers) ? legacyState.covers : [];

  let missingOriginalCount = 0;
  let missingCoverCount = 0;

  // Recover EVERY original photo — including any previously "set aside" in legacy `loose`!
  const allLegacyOriginals = [...legacyOriginals, ...legacyLoose];
  const refToPhotoId = new WeakMap();
  const seenIds = new Set();

  allLegacyOriginals.forEach((p, idx) => {
    const asset = loadedAssetsMap.get(p.key);
    const filename = asset?.file?.name || p.file?.name || `photo-${idx + 1}.jpg`;
    const mimeType = asset?.file?.type || '';
    const size = asset?.file?.size || 0;
    const captureTime = Number.isFinite(p.time) ? p.time : null;
    const cameraNumber = extractCameraNumber(filename);
    const isMissingAsset = !asset?.file;
    if (isMissingAsset) missingOriginalCount++;

    const isLegacyBag = Boolean((p.end && !p.noBag) || p.stickerCopy || p.view === 'bag');
    const roleFromLegacy = ['front', 'back', 'detail', 'measurement', 'bag', 'other', 'screenshot'].includes(p.view)
      ? p.view
      : (isLegacyBag ? 'bag' : null);

    const isManualRole = Boolean(p.manualSku && isLegacyBag);
    // Avoid colliding IDs if a legacy session contained duplicate p.key or missing p.key
    const desiredId = p.key && !seenIds.has(p.key) ? p.key : undefined;
    const photo = createOriginalPhoto({
      id: desiredId,
      assetKey: p.key,
      filename,
      mimeType,
      size,
      importIndex: idx,
      importBatchId: 'legacy-migrated',
      fingerprint: p.hash || null,
      metadata: {
        captureTime,
        captureSource: captureTime !== null ? 'exif-original' : 'none',
        cameraNumber,
        isLikelyScreenshot: detectLikelyScreenshot(filename, mimeType, captureTime !== null, cameraNumber),
      },
      ai: {
        role: roleFromLegacy,
        sku: isLegacyBag && p.sku ? cleanSkuInput(p.sku) : '',
        isPatch: Boolean(p.patch),
        rotation: [0, 90, -90, 180].includes(p.rotation) ? p.rotation : 0,
        scannedHash: roleFromLegacy ? (p.hash || 'legacy') : null,
        sameFront: Boolean(p.sameFront),
      },
      manual: {
        role: isManualRole ? 'bag' : null,
        sku: p.manualSku && !p.noBag && p.sku ? cleanSkuInput(p.sku) : null,
        excluded: p.skip ? true : (p.includeDetail ? false : null),
      },
      importError: isMissingAsset ? 'Photo file missing from saved browser storage' : null,
    });

    seenIds.add(photo.id);
    addPhotoTrace(photo, 'migrate', `Recovered from legacy session${legacyLoose.includes(p) ? ' (previously set aside)' : ''}`);
    batch.originalsById[photo.id] = photo;
    batch.photoOrder.push(photo.id);
    refToPhotoId.set(p, photo.id);
  });

  // Recover covers in exact saved order without reordering or dropping
  const coverKeyToSlotId = new Map();
  legacyCovers.forEach((c, idx) => {
    const asset = loadedAssetsMap.get(c.key);
    const isMissing = !asset?.file;
    if (isMissing) missingCoverCount++;
    const slotId = c.key && !coverKeyToSlotId.has(c.key) ? c.key : undefined;
    const slot = createCoverSlot({
      id: slotId,
      assetKey: isMissing ? null : c.key,
      filename: asset?.file?.name || `Cover ${idx + 1}`,
      importIndex: idx,
      fingerprint: c.hash || null,
      status: isMissing ? 'failed' : 'ready',
      error: isMissing ? 'Cover file missing from saved browser storage' : null,
    });
    batch.coverSlots.push(slot);
    if (c.key && !coverKeyToSlotId.has(c.key)) coverKeyToSlotId.set(c.key, slot.id);
  });

  // Reconstruct garment boundaries from legacy `end` markers on `originals`
  if (legacyOriginals.some(p => p.end)) {
    const legacyGroups = Array.isArray(legacyState?.groups) ? legacyState.groups : [];
    const garments = [];
    let currentIds = [];
    for (const p of legacyOriginals) {
      const pid = refToPhotoId.get(p);
      if (pid) currentIds.push(pid);
      if (p.end && currentIds.length) {
        const gIdx = garments.length;
        const legacyGroup = legacyGroups[gIdx];
        let coverMode = 'positional';
        let coverOverrideId = null;
        if (legacyGroup && Object.hasOwn(legacyGroup, 'cover')) {
          if (legacyGroup.cover === null) {
            coverMode = 'original';
          } else if (Number.isInteger(legacyGroup.cover) && legacyGroup.cover !== gIdx && batch.coverSlots[legacyGroup.cover]) {
            coverMode = 'override';
            coverOverrideId = batch.coverSlots[legacyGroup.cover].id;
          } else if (typeof legacyGroup.cover === 'string' && coverKeyToSlotId.has(legacyGroup.cover)) {
            const targetId = coverKeyToSlotId.get(legacyGroup.cover);
            if (batch.coverSlots[gIdx]?.id !== targetId) {
              coverMode = 'override';
              coverOverrideId = targetId;
            }
          }
        }
        const g = createGarment({
          photoIds: currentIds,
          manualSku: (p.noBag || p.manualSku) && p.sku ? cleanSkuInput(p.sku) : null,
          coverMode,
          coverOverrideId,
          stockLink: p.newStock
            ? { mode: 'new', itemId: null, autoPieceId: null }
            : p.linkId
              ? { mode: 'linked', itemId: p.linkId, autoPieceId: p.bundlePiece || null }
              : { mode: 'auto', itemId: null, autoPieceId: p.bundlePiece || null },
          manualBoundary: Boolean(p.manualSku || p.noBag),
        });
        garments.push(g);
        currentIds = [];
      }
    }
    if (currentIds.length) {
      garments.push(createGarment({ photoIds: currentIds }));
    }
    // Put any recovered loose stickers into visible garment groups at the end so nothing is hidden!
    for (const p of legacyLoose) {
      const pid = refToPhotoId.get(p);
      if (pid) {
        garments.push(createGarment({
          photoIds: [pid],
          manualSku: p.sku ? cleanSkuInput(p.sku) : null,
        }));
      }
    }
    batch.garments = garments;
    batch.manualStructureDirty = true;
  } else if (batch.photoOrder.length) {
    buildAutomaticGarments(batch);
  }

  // Check if legacy `byOrder` bug left originals out of chronological order!
  const allPhotos = Object.values(batch.originalsById);
  const chrono = computeChronologicalOrder(allPhotos);
  const savedOrderMatchesChrono = chrono.orderedIds.length === batch.photoOrder.length
    && chrono.orderedIds.every((id, i) => id === batch.photoOrder[i]);

  if (legacyState?.order === 'picked' && !savedOrderMatchesChrono && chrono.confidence !== 'uncertain') {
    batch.orderMode = 'received';
    batch.orderSummary = 'Saved order · capture order differs';
    batch.orderConfidence = chrono.confidence;
    batch.warnings.push({
      code: 'legacy-order-mismatch',
      message: `This recovered batch was saved in selection order, which differs from the photos' capture timestamps (${chrono.summary}). You can re-sort by capture time in one tap without re-uploading.`,
      action: 'sort-capture',
    });
  } else {
    batch.orderMode = legacyState?.order === 'auto' ? 'capture' : legacyState?.order === 'manual' ? 'custom' : 'received';
    batch.orderSummary = legacyState?.orderText || chrono.summary;
    batch.orderConfidence = chrono.confidence;
  }

  if (legacyLoose.length > 0) {
    batch.warnings.push({
      code: 'recovered-loose',
      message: `Recovered ${legacyLoose.length} previously set-aside bag sticker${legacyLoose.length === 1 ? '' : 's'} into the timeline so nothing is hidden.`,
    });
  }
  if (missingOriginalCount > 0 || missingCoverCount > 0) {
    batch.warnings.push({
      code: 'missing-assets',
      message: `${missingOriginalCount ? missingOriginalCount + ' original photo(s)' : ''}${missingOriginalCount && missingCoverCount ? ' and ' : ''}${missingCoverCount ? missingCoverCount + ' cover(s)' : ''} were not stored on this device. You can add just the missing photos without re-uploading the whole batch.`,
    });
  }

  reconcileBatchInvariants(batch);
  return {
    batch,
    missingOriginalCount,
    missingCoverCount,
    chronologyDiffers: !savedOrderMatchesChrono && chrono.confidence !== 'uncertain',
  };
}

/**
 * Loads either a v2 batch or safely migrates a legacy batch from IndexedDB.
 */
export async function loadSavedBatch(sessionKey, assetStore, { bundleId = null } = {}) {
  const sessionMap = await readRows([sessionKey]);
  const raw = sessionMap.get(sessionKey);
  if (!raw) throw new Error('Saved batch not found on this device.');

  if (sessionKey.startsWith(V2_PREFIX) && raw.schemaVersion === 2) {
    const batch = structuredClone(raw);
    const assetKeys = [
      ...Object.values(batch.originalsById || {}).map(p => p.assetKey).filter(Boolean),
      ...(batch.coverSlots || []).map(c => c.assetKey).filter(Boolean),
    ];
    const assetsMap = await readRows(assetKeys);
    const loadedKeys = [];
    for (const [k, v] of assetsMap.entries()) {
      assetStore.set(k, v);
      loadedKeys.push(k);
    }
    // Check if any referenced asset disappeared from browser storage
    let missingOrig = 0;
    let missingCov = 0;
    for (const p of Object.values(batch.originalsById || {})) {
      if (!p.importError && (!p.assetKey || !assetsMap.has(p.assetKey))) {
        p.importError = 'Photo missing from device storage';
        missingOrig++;
      }
    }
    for (const c of batch.coverSlots || []) {
      if (c.status === 'ready' && (!c.assetKey || !assetsMap.has(c.assetKey))) {
        c.status = 'failed';
        c.error = 'Cover missing from device storage';
        missingCov++;
      }
    }
    if (missingOrig || missingCov) {
      batch.warnings = batch.warnings || [];
      batch.warnings.push({
        code: 'missing-assets',
        message: `${missingOrig ? missingOrig + ' original(s)' : ''}${missingOrig && missingCov ? ' and ' : ''}${missingCov ? missingCov + ' cover(s)' : ''} could not be read from device storage. Replace or re-add only those files.`,
      });
    }
    reconcileBatchInvariants(batch);
    return { batch, loadedAssetKeys: loadedKeys, migrated: false };
  }

  // Legacy session recovery (non-destructive!)
  const legacyKeys = [
    ...(raw.originals || []).map(p => p.key),
    ...(raw.loose || []).map(p => p.key),
    ...(raw.covers || []).map(c => c.key),
  ].filter(Boolean);
  const assetsMap = await readRows(legacyKeys);
  const loadedKeys = [];
  for (const [k, v] of assetsMap.entries()) {
    assetStore.set(k, v);
    loadedKeys.push(k);
  }
  const { batch } = migrateLegacyRollState(sessionKey, raw, assetsMap, { bundleId });
  return { batch, loadedAssetKeys: loadedKeys, migrated: true };
}
