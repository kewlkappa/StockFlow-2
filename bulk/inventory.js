// Wholesale bundle inventory allocation with strict financial and SKU safeguards.
// Never duplicates inventory, never steals from unrelated bundles, preserves £0 costs,
// and never forces photo grouping to match inventory count.

import { effectiveGarmentSku, normalizeSkuNumber, getGarmentListingPhotos, isBagPhoto, isScreenshotPhoto } from './model.js';

/**
 * Allocates inventory records for every garment in `batch.garments`.
 *
 * Returns a Map<garmentId, Allocation>:
 *   {
 *     status: 'matched-sku' | 'auto-bundle' | 'linked' | 'new-stock' | 'needs-choice' | 'conflict' | 'pending',
 *     item: InventoryItem | null,
 *     reason: string,
 *     isNewStock: boolean,
 *     hasPriorWork: boolean,
 *   }
 */
export function allocateBatchInventory(batch, host) {
  const {
    inventory = [],
    wholesaleBundles = [],
    orders = [],
    drafts = [],
    bundleId = batch.bundleId || null,
    isEligibleItem,
    getStockSku,
    getWholesalePieces,
    hasPriorWork = () => false,
    isQueuedForEbay = () => false,
  } = host;

  const activeBundle = bundleId
    ? wholesaleBundles.find(b => b.id === bundleId && b.status === 'Arrived' && !b.deletedAt) || null
    : null;

  const eligible = item => {
    if (!item) return false;
    if (activeBundle && item.wholesaleBundleId !== activeBundle.id) return false;
    return isEligibleItem(item);
  };

  const results = new Map();
  const reservedItemIds = new Set();

  // Active SKU ownership check matching StockFlow's validatedBagSku rules:
  // Any non-Sold, non-Returned, non-Archived inventory item already holding this SKU is a real collision.
  const isActiveSkuHolder = item => {
    if (!item || item.deletedAt || item.archivedAt) return false;
    const status = String(item.status || '').toLowerCase();
    return status !== 'sold' && status !== 'returned' && status !== 'archived' && status !== 'refunded';
  };
  const bundleNameById = new Map(wholesaleBundles.map(b => [b.id, b.name]));

  // An unconfirmed split, duplicate sticker or bag-only group must never
  // compete for a real piece, even when restoring an older sticky assignment.
  const skuCounts = new Map();
  for (const g of batch.garments) {
    const n = normalizeSkuNumber(effectiveGarmentSku(batch, g));
    skuCounts.set(n, (skuCounts.get(n) || 0) + 1);
  }

  // Pass 1: Honour explicit user choices (`linked`, `new`) and exact SKU matches first.
  for (const garment of batch.garments) {
    const skuStr = effectiveGarmentSku(batch, garment);
    const skuNum = normalizeSkuNumber(skuStr);
    const link = garment.stockLink || { mode: 'auto', itemId: null, autoPieceId: null };

    if (!skuNum || skuCounts.get(skuNum) !== 1 ||
        !getGarmentListingPhotos(batch, garment).some(p => !p.importError && !isBagPhoto(p) && !isScreenshotPhoto(p))) {
      results.set(garment.id, { status: 'pending', item: null, reason: 'Check the photos and SKU first.' });
      continue;
    }

    if (host.reservedDispatchSkus?.has(skuNum)) {
      results.set(garment.id, {
        status: 'conflict', item: null, checkSticker: true,
        reason: `SKU ${skuStr} is awaiting dispatch. Check the bag sticker.`,
      });
      continue;
    }

    // Explicit "create new standalone stock"
    if (link.mode === 'new') {
      if (skuNum > 0) {
        const existingOwner = inventory.find(i => getStockSku(i) === skuNum && isActiveSkuHolder(i));
        if (existingOwner) {
          results.set(garment.id, {
            status: 'conflict',
            item: null,
            reason: `SKU ${skuStr} already belongs to "${existingOwner.name}" (${existingOwner.status || 'In stock'}). Link it or change the SKU.`,
            isNewStock: false,
            hasPriorWork: false,
          });
          continue;
        }
      }
      results.set(garment.id, {
        status: 'new-stock',
        item: null,
        reason: 'New standalone stock item (cost left blank)',
        isNewStock: true,
        hasPriorWork: false,
      });
      continue;
    }

    // Explicit linked inventory item
    if (link.mode === 'linked' && link.itemId) {
      const linked = inventory.find(i => i.id === link.itemId && isEligibleItem(i));
      if (linked && !reservedItemIds.has(linked.id)) {
        const linkedSku = getStockSku(linked);
        const collidingOther = skuNum > 0
          ? inventory.find(i => i.id !== linked.id && getStockSku(i) === skuNum && isActiveSkuHolder(i))
          : null;
        if (collidingOther) {
          results.set(garment.id, {
            status: 'conflict',
            item: null,
            reason: `SKU ${skuStr} is already used by "${collidingOther.name}" (${collidingOther.status || 'Active'}).`,
            isNewStock: false,
            hasPriorWork: false,
          });
          continue;
        }
        if (!linkedSku || !skuNum || linkedSku === skuNum) {
          reservedItemIds.add(linked.id);
          results.set(garment.id, {
            status: 'linked',
            item: linked,
            reason: linked.name,
            isNewStock: false,
            hasPriorWork: Boolean(hasPriorWork(linked)),
          });
          continue;
        }
      }
      // A stale, conflicting or already reserved explicit choice must never
      // silently change to another piece on restore.
      results.set(garment.id, {
        status: 'conflict', item: null,
        reason: 'The selected piece is unavailable or has a different SKU. Choose stock again.',
      });
      continue;
    }

    // Confirmed SKU on the inventory record itself (distinct from temporary pendingBagSku / device workSku)
    const confirmedSkuOf = item => {
      const n = Number(item?.skuNumber || item?.sku);
      return Number.isSafeInteger(n) && n > 0 ? n : 0;
    };

    // Automatic exact SKU match (and active/listed/other-bundle SKU conflict detection!)
    if (skuNum > 0) {
      const allActiveOwners = inventory.filter(i => getStockSku(i) === skuNum && isActiveSkuHolder(i));
      const blockingOwners = allActiveOwners.filter(i =>
        !isEligibleItem(i) || (activeBundle && i.wholesaleBundleId !== activeBundle.id));
      const eligibleMatches = allActiveOwners.filter(i =>
        isEligibleItem(i) && !reservedItemIds.has(i.id) && (!activeBundle || i.wholesaleBundleId === activeBundle.id));

      if (blockingOwners.length === 0 && eligibleMatches.length >= 1) {
        // Prefer an item with a confirmed item.sku over one with only a temporary pendingBagSku/workSku.
        const match = eligibleMatches.find(i => confirmedSkuOf(i) === skuNum) || eligibleMatches[0];
        reservedItemIds.add(match.id);
        results.set(garment.id, {
          status: 'matched-sku',
          item: match,
          reason: `Matched SKU ${skuStr}`,
          isNewStock: false,
          hasPriorWork: Boolean(hasPriorWork(match)),
        });
        continue;
      }
      if (blockingOwners.length > 0) {
        const owner = blockingOwners[0];
        if (isEligibleItem(owner) && activeBundle && owner.wholesaleBundleId !== activeBundle.id) {
          const otherBundle = owner.wholesaleBundleId ? bundleNameById.get(owner.wholesaleBundleId) : null;
          results.set(garment.id, {
            status: 'conflict',
            item: null,
            reason: `SKU ${skuStr} belongs to "${owner.name}"${otherBundle ? ` in ${otherBundle}` : ' (outside this bundle)'}. Change the SKU or link it explicitly.`,
            isNewStock: false,
            hasPriorWork: false,
          });
          continue;
        }
        const statusText = owner.listedOn?.ebay || owner.listedOn?.vinted || owner.status === 'Listed'
          ? 'already listed'
          : (owner.status || 'in use');
        results.set(garment.id, {
          status: 'conflict',
          item: null,
          reason: `SKU ${skuStr} is already used by "${owner.name}" (${statusText}). Check the bag sticker.`,
          isNewStock: false,
          hasPriorWork: false,
        });
        continue;
      }
      if (allActiveOwners.length > 0) {
        const owner = allActiveOwners[0];
        results.set(garment.id, {
          status: 'conflict',
          item: null,
          reason: `SKU ${skuStr} is already assigned to "${owner.name}". Check the bag sticker.`,
          isNewStock: false,
          hasPriorWork: false,
        });
        continue;
      }
    }
  }

  // Pass 2: Automatically allocate ALL eligible unlisted pieces from the active wholesale bundle.
  // Leftovers from previous unfinished attempts (saved photos, unpublished drafts, device work,
  // product details, temporary pendingBagSku, or an unlisted stale SKU) never lock out an unlisted
  // piece — clean blank pieces are preferred first, then unfinished pieces are reused automatically.
  const hasSavedDraftOrPhotos = item => Boolean(
    item.listingDraftId
    || drafts.some(d => d.inventoryItemId === item.id && d.status !== 'Published')
    || item.photoIds?.length
    || hasPriorWork(item)
  );
  const confirmedSkuOf = item => {
    const n = Number(item?.skuNumber || item?.sku);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  };

  let blankPool = [];
  let unequalBundleCosts = false;
  const pieceStates = [];
  if (activeBundle) {
    // Include unavailable pieces in the explanation even when the listing
    // host filters them out (e.g. a damaged delivery or missing record).
    const pieces = getWholesalePieces(activeBundle);
    const listed = new Set(pieces.map(i => i.id));
    const byId = new Map(inventory.map(i => [i.id, i]));
    const ids = new Set([...(activeBundle.itemIds || []), ...listed]);
    const tieredCandidates = [];
    for (const id of ids) {
      const item = byId.get(id);
      let reason = '';
      let reviewable = false;
      if (!item || item.wholesaleBundleId !== activeBundle.id) reason = 'Missing bundle record';
      else if (item.deletedAt || item.archivedAt) reason = 'Removed or archived';
      else if (['Missing', 'Damaged'].includes(item.deliveryCheck)) reason = item.deliveryCheck;
      else if (item.status !== 'In stock') reason = item.status || 'Check status';
      else if (item.listedOn?.vinted || item.listedOn?.ebay || item.marketplaceListed || item.ebayListingId) reason = 'Already listed';
      else if (isQueuedForEbay(id)) reason = 'Queued for eBay';
      else if (orders.some(o => o.itemId === id)) reason = 'Linked to an order';
      else if (!listed.has(id) || !eligible(item)) reason = 'Unavailable for listing';
      else {
        // Eligible unlisted piece in this bundle — always automatically available when costs match.
        let note = '';
        let tier = 0;
        const confirmedSku = confirmedSkuOf(item);
        const tempSku = Number(item.pendingBagSku) || getStockSku(item) || 0;
        if (confirmedSku > 0) {
          note = 'Unfinished SKU ' + (item.sku || confirmedSku);
          tier = 3;
        } else if (tempSku > 0) {
          note = 'Unfinished SKU ' + (item.pendingBagSku || tempSku);
          tier = 2;
        } else if (item.listingDraftId || drafts.some(d => d.inventoryItemId === id && d.status !== 'Published')) {
          note = 'Unfinished draft';
          tier = 1;
        } else if (item.photoIds?.length) {
          note = 'Unfinished saved photos';
          tier = 1;
        } else if (hasPriorWork(item)) {
          note = 'Unfinished device work';
          tier = 1;
        } else if (item.brand || item.size || item.flaws) {
          note = 'Unfinished product details';
          tier = 1;
        }
        if (!reservedItemIds.has(id)) {
          tieredCandidates.push({ item, tier, order: tieredCandidates.length });
        }
        reviewable = Boolean(note);
        reason = note;
      }
      pieceStates.push({ id, item, reason, reviewable });
    }

    // Prefer completely clean blank pieces first, then reuse unfinished-attempt pieces.
    tieredCandidates.sort((a, b) => (a.tier - b.tier) || (a.order - b.order));
    const candidates = tieredCandidates.map(c => c.item);

    // Interchangeable check: purchase costs differ by at most 1p (exact penny split remainder).
    // Preserves genuine £0 purchase costs vs unknown (null/'') costs — never mixes £0 with unknown!
    // Does not block on targetPrice differences left behind by previous unfinished drafts.
    const sameShare = (field) => {
      const vals = candidates.map(i => {
        const v = i[field];
        if (v === null || v === undefined || v === '') return null;
        const n = Math.round(Number(v) * 100);
        return Number.isSafeInteger(n) ? n : NaN;
      });
      if (vals.every(v => v === null)) return true;
      if (vals.some(v => v === null || Number.isNaN(v))) return false;
      return Math.max(...vals) - Math.min(...vals) <= 1;
    };

    if (candidates.length > 0 && sameShare('buyCost')) {
      blankPool = candidates;
    } else if (candidates.length > 0) {
      unequalBundleCosts = true;
    }
  }

  const availablePool = new Map(blankPool.map(i => [i.id, i]));
  const unallocated = batch.garments.filter(g => !results.has(g.id));

  // Sticky pass: keep each garment's previously auto-assigned piece if still available
  for (const garment of unallocated) {
    const stickyId = garment.stockLink?.autoPieceId;
    if (stickyId && availablePool.has(stickyId)) {
      const piece = availablePool.get(stickyId);
      availablePool.delete(stickyId);
      reservedItemIds.add(piece.id);
      results.set(garment.id, {
        status: 'auto-bundle',
        item: piece,
        suggestedAutoPieceId: piece.id,
        reason: `${activeBundle.name} · auto-allocated`,
        isNewStock: false,
        hasPriorWork: hasSavedDraftOrPhotos(piece),
      });
    }
  }

  // Fresh allocation for remaining unallocated garments (pure — no render-time state mutation)
  for (const garment of unallocated) {
    if (results.has(garment.id)) continue;
    if (availablePool.size > 0) {
      const piece = availablePool.values().next().value;
      availablePool.delete(piece.id);
      reservedItemIds.add(piece.id);
      results.set(garment.id, {
        status: 'auto-bundle',
        item: piece,
        suggestedAutoPieceId: piece.id,
        reason: `${activeBundle.name} · auto-allocated`,
        isNewStock: false,
        hasPriorWork: hasSavedDraftOrPhotos(piece),
      });
    } else {
      results.set(garment.id, {
        status: 'needs-choice',
        item: null,
        reason: activeBundle
          ? (unequalBundleCosts
            ? `Pieces in "${activeBundle.name}" have different purchase costs — choose which piece goes to each pair.`
            : 'No free unlisted pieces left in this bundle. Review bundle stock or create new stock.')
          : 'Select a wholesale bundle, link existing stock, or add as a new stock item.',
        isNewStock: false,
        hasPriorWork: false,
      });
    }
  }

  const assigned = new Map();
  const outstanding = [];
  batch.garments.forEach((garment, index) => {
    const allocation = results.get(garment.id);
    const pair = { garment, number: index + 1, sku: effectiveGarmentSku(batch, garment) };
    if (allocation?.item) assigned.set(allocation.item.id, pair);
    if (allocation?.status === 'needs-choice') outstanding.push(pair);
  });
  for (const state of pieceStates) {
    state.pair = assigned.get(state.id);
    if (!state.reason) state.reason = unequalBundleCosts ? 'Choose by purchase cost' : 'Available';
  }
  const review = pieceStates.filter(s => !s.pair && s.reviewable);
  const proposals = !unequalBundleCosts && review.length <= outstanding.length
    ? review.map((state, i) => ({ item: state.item, reason: state.reason, ...outstanding[i] })) : [];
  return { allocations: results, reservedItemIds, activeBundle, remainingBlankCount: availablePool.size,
    pieceStates, proposals, outstanding };
}

export function getCandidateStockForGarment(batch, garment, host, reservedItemIds) {
  const { inventory = [], wholesaleBundles = [], isEligibleItem, getStockSku } = host;
  const bundleNameById = new Map(wholesaleBundles.map(b => [b.id, b.name]));
  const skuNum = normalizeSkuNumber(effectiveGarmentSku(batch, garment));
  const currentId = garment.stockLink?.itemId || null;

  const isActiveSkuHolder = item => {
    if (!item || item.deletedAt || item.archivedAt) return false;
    const status = String(item.status || '').toLowerCase();
    return status !== 'sold' && status !== 'returned' && status !== 'archived' && status !== 'refunded';
  };

  const activeOwners = skuNum > 0
    ? inventory.filter(i => getStockSku(i) === skuNum && isActiveSkuHolder(i))
    : [];
  const exactOwners = activeOwners.filter(i => isEligibleItem(i));

  if (activeOwners.length > 0) {
    return {
      exactOwners,
      candidates: exactOwners.filter(i => !reservedItemIds.has(i.id) || i.id === currentId),
      bundleNameById,
      canCreateNew: false,
    };
  }

  const candidates = inventory.filter(i => {
    if (!isEligibleItem(i)) return false;
    if (reservedItemIds.has(i.id) && i.id !== currentId) return false;
    const itemSku = getStockSku(i);
    if (itemSku && skuNum && itemSku !== skuNum) return false;
    return true;
  });

  // Sort active bundle pieces first
  if (batch.bundleId) {
    candidates.sort((a, b) => Number(b.wholesaleBundleId === batch.bundleId) - Number(a.wholesaleBundleId === batch.bundleId));
  }

  return {
    exactOwners: [],
    candidates,
    bundleNameById,
    canCreateNew: skuNum > 0,
  };
}
