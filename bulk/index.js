// Entry bridge connecting StockFlow's main app (`index.html`) to the rebuilt modular `bulk/` workspace.

import { launchBulkListingScreen, mountBulkWorkspace } from './editor.js';
import {
  effectiveGarmentSku,
  effectiveRole,
  getGarmentListingPhotos,
  getGarmentPhotos,
  isBagPhoto,
  isExcludedFromListing,
} from './model.js';

/**
 * Prepares the apply payload expected by `openBulkListingModal`'s listing-generation,
 * eBay approval, and Vinted batch workflow.
 */
export function buildApplyGroups({ batch, assetStore, allocations, coverAssignments }) {
  const groups = [];
  const items = [];
  const usedStock = new Set();

  for (let i = 0; i < batch.garments.length; i++) {
    const garment = batch.garments[i];
    const alloc = allocations.get(garment.id);
    if ((!alloc?.item && !alloc?.isNewStock) || (alloc.item && usedStock.has(alloc.item.id))) {
      throw new Error(`Check stock for Pair ${i + 1} before continuing.`);
    }
    if (alloc.item) usedStock.add(alloc.item.id);
    const sku = effectiveGarmentSku(batch, garment);
    const allPhotos = getGarmentPhotos(batch, garment);
    const listingPhotos = getGarmentListingPhotos(batch, garment);
    const coverInfo = coverAssignments.get(garment.id);

    const coverFile = coverInfo?.slot?.assetKey ? assetStore.file(coverInfo.slot.assetKey) : null;
    const listingFiles = listingPhotos
      .map(p => ({ photo: p, file: assetStore.file(p.assetKey) }))
      .filter(entry => Boolean(entry.file));

    if (!listingFiles.length) {
      throw new Error(`Pair ${i + 1}${sku ? ' (SKU ' + sku + ')' : ''} has no readable listing photos.`);
    }

    let originalFrontFile = null;
    let finalFiles;
    if (coverFile) {
      const frontIdx = listingFiles.findIndex(e => effectiveRole(e.photo) === 'front');
      if (frontIdx >= 0) {
        // Replace the original front shot with the edited cover at position 0,
        // preserving the original front via originalFrontFile for AI measurement/evidence context.
        originalFrontFile = listingFiles[frontIdx].file;
        const remaining = listingFiles.filter((_, idx) => idx !== frontIdx).map(e => e.file);
        finalFiles = [coverFile, ...remaining];
      } else {
        // No front photo exists — prepend the cover instead of deleting a back/measurement/detail photo!
        finalFiles = [coverFile, ...listingFiles.map(e => e.file)];
      }
    } else {
      finalFiles = listingFiles.map(e => e.file);
    }

    if (finalFiles.length > 20) {
      throw new Error(`Pair ${i + 1}${sku ? ' (SKU ' + sku + ')' : ''} has ${finalFiles.length} listing photos (maximum 20).`);
    }

    const item = alloc?.item || {
      id: garment.id,
      name: `Item ${sku || i + 1}`,
      sku: '',
      pendingBagSku: sku,
      status: 'In stock',
      buyCost: null,
      targetPrice: null,
      purchaseDate: '',
      photoIds: [],
      marketplaceListed: false,
      __newStock: Boolean(alloc?.isNewStock),
    };

    items.push(item);
    groups.push({
      garmentId: garment.id,
      position: i,
      sku,
      files: finalFiles,
      originalFrontFile,
      hasCover: Boolean(coverFile),
      isNewStock: Boolean(alloc?.isNewStock),
      totalPhotoCount: allPhotos.length,
      excludedCount: allPhotos.filter(p => isBagPhoto(p) || isExcludedFromListing(p)).length,
    });
  }

  return { groups, items };
}

export async function launchBulkListing(host, bundle = null) {
  return launchBulkListingScreen(host, bundle);
}

export async function openBulkPhotoBatch(options) {
  return mountBulkWorkspace(options);
}
