// Garment boundary detection, deterministic positional cover assignment,
// and truthful batch issue analysis. Never forces garment count to match
// cover count or inventory count.

import {
  MAX_LISTING_PHOTOS,
  createGarment,
  effectiveRole,
  effectivePhotoSku,
  effectiveGarmentSku,
  getGarmentPhotos,
  getGarmentBagPhotos,
  getGarmentListingPhotos,
  hasGarmentSkuConflict,
  isBagPhoto,
  isExcludedFromListing,
  isScreenshotPhoto,
  isValidSkuDigits,
  normalizeSkuNumber,
  reconcileBatchInvariants,
} from './model.js';

import { captureRuns, orderSingleCameraRun } from './ordering.js';

function isListingCandidate(p) {
  return !isBagPhoto(p) && !isScreenshotPhoto(p) && !p.importError;
}

// Pass 1 within a single camera run: find bag-sticker split boundaries.
function detectBagSplitsInRun(photos) {
  const splitAfter = new Set();

  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    if (!isBagPhoto(p)) continue;

    // Look ahead for consecutive bag photos
    let endOfBagRun = i;
    while (endOfBagRun + 1 < photos.length && isBagPhoto(photos[endOfBagRun + 1])) {
      endOfBagRun++;
    }

    // Check if an AI-inferred SKU-less bag (e.g. jeans folded in clear bag before stickering)
    // sits 1-3 photos before the real bag sticker of the SAME garment with no new front between them.
    if (endOfBagRun === i && p.manual?.role !== 'bag' && !effectivePhotoSku(p)) {
      let realBagAhead = false;
      for (let j = i + 1; j < photos.length && j <= i + 3; j++) {
        if (effectiveRole(photos[j]) === 'front') break;
        if (isBagPhoto(photos[j]) && effectivePhotoSku(photos[j])) {
          realBagAhead = true;
          break;
        }
      }
      if (realBagAhead) continue;
    }

    // Coalesce a duplicate bag sticker of the EXACT SAME SKU separated by 1-3 non-front photos
    // (e.g. Bag 0145 -> blurry retake -> Bag 0145) so it doesn't create a duplicate 22nd pair.
    const initialRun = photos.slice(i, endOfBagRun + 1);
    const initialNums = new Set(initialRun.map(b => normalizeSkuNumber(effectivePhotoSku(b))).filter(n => n > 0));
    if (initialNums.size === 1) {
      const targetSku = [...initialNums][0];
      let scan = endOfBagRun + 1;
      let steps = 0;
      while (scan < photos.length && steps < 3) {
        const q = photos[scan];
        if (effectiveRole(q) === 'front') break;
        if (isBagPhoto(q)) {
          const qSku = normalizeSkuNumber(effectivePhotoSku(q));
          if (qSku === targetSku || qSku === 0) {
            endOfBagRun = scan;
            steps = 0;
            scan++;
            continue;
          }
          break;
        }
        scan++;
        steps++;
      }
    }

    if (endOfBagRun === i) {
      splitAfter.add(i);
    } else {
      const run = photos.slice(i, endOfBagRun + 1);
      const distinctNums = new Set(run.map(b => normalizeSkuNumber(effectivePhotoSku(b))).filter(n => n > 0));
      if (distinctNums.size <= 1) {
        // Duplicate photo(s) of the same bag sticker -> all stay together closing this garment
        splitAfter.add(endOfBagRun);
      } else {
        // Distinct bag SKUs adjacent to each other -> keep every bag visible at its own boundary
        // so the user immediately sees "Two bag stickers together" right in the timeline!
        for (let k = i; k <= endOfBagRun; k++) {
          if (isBagPhoto(photos[k])) splitAfter.add(k);
        }
      }
      i = endOfBagRun;
    }
  }

  return splitAfter;
}

// Compute listing-photo counts for all bag-closed segments across a run (for batch median sizing).
function collectBagSegmentSizes(photos, splitAfter) {
  const sizes = [];
  let start = 0;
  for (let i = 0; i < photos.length; i++) {
    if (splitAfter.has(i)) {
      const slice = photos.slice(start, i + 1);
      if (slice.some(isBagPhoto)) {
        const count = slice.filter(isListingCandidate).length;
        if (count > 0) sizes.push(count);
      }
      start = i + 1;
    }
  }
  return sizes;
}

function medianOf(nums) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Pass 2 within a single camera run: split genuinely combined garments when a bag photo was forgotten,
// without falsely splitting a single 10-14 photo garment because of a misclassified view.
function detectMissingBagSplitsInRun(photos, splitAfter, medianSize) {
  const minHalf = medianSize >= 6 ? Math.max(3, Math.floor(medianSize * 0.55)) : 3;
  const minCombined = medianSize >= 6 ? Math.ceil(medianSize * 1.55) : 6;

  // Walk each Pass-1 segment independently
  let segStart = 0;
  for (let end = 0; end < photos.length; end++) {
    if (!splitAfter.has(end) && end !== photos.length - 1) continue;
    const segEnd = end;

    let hasFront = false;
    let hasBack = false;
    let hasDetail = false;
    let leftListing = 0;

    for (let i = segStart; i <= segEnd; i++) {
      const p = photos[i];
      const role = effectiveRole(p);

      if (role === 'front') {
        if (hasFront && hasBack && hasDetail && !p.ai?.sameFront && !splitAfter.has(i)) {
          let nextBack = false;
          let nextDetail = false;
          let rightListing = 0;
          let remainingListing = 0;
          let hitNextFront = false;
          for (let j = i; j <= segEnd; j++) {
            const q = photos[j];
            const qRole = effectiveRole(q);
            if (isListingCandidate(q)) remainingListing++;
            if (j > i && !hitNextFront) {
              if (qRole === 'front') {
                hitNextFront = true;
              } else {
                if (qRole === 'back') nextBack = true;
                if (qRole === 'detail' || qRole === 'measurement') nextDetail = true;
              }
            }
            if (!hitNextFront && isListingCandidate(q)) rightListing++;
            if (isBagPhoto(q)) break;
          }

          const combined = leftListing + remainingListing;
          if (nextBack && nextDetail && leftListing >= minHalf && rightListing >= minHalf && combined >= minCombined) {
            splitAfter.add(i - 1);
            hasFront = true;
            hasBack = false;
            hasDetail = false;
            leftListing = isListingCandidate(p) ? 1 : 0;
            continue;
          }
        }
        hasFront = true;
      } else if (role === 'back') {
        hasBack = true;
      } else if (role === 'detail' || role === 'measurement') {
        hasDetail = true;
      }

      if (isListingCandidate(p)) leftListing++;
    }

    segStart = segEnd + 1;
  }
}

function materializeRunGarments(photos, splitAfter) {
  const garments = [];
  let start = 0;
  for (let i = 0; i < photos.length; i++) {
    if (splitAfter.has(i) || i === photos.length - 1) {
      const slice = photos.slice(start, i + 1);
      const onlyScreenshots = slice.every(p => isScreenshotPhoto(p) && !isBagPhoto(p));
      if (onlyScreenshots && garments.length > 0) {
        // Attach trailing unrelated screenshot(s) to the preceding garment (auto-excluded)
        // instead of creating a phantom empty garment that would shift covers.
        garments[garments.length - 1].photoIds.push(...slice.map(p => p.id));
      } else {
        garments.push(createGarment({ photoIds: slice.map(p => p.id) }));
      }
      start = i + 1;
    }
  }
  return garments;
}

// Garment completion timestamp (bag photo captureTime preferred, else latest dated non-screenshot photo).
// When two phones shoot simultaneously and grab sequential stickers as each garment is bagged,
// bag/completion time matches both the physical timeline and the sequential SKU order.
function garmentCompletionTime(batch, garment) {
  const photos = getGarmentPhotos(batch, garment);
  const bagTimes = photos
    .filter(p => isBagPhoto(p) && Number.isFinite(p.metadata?.captureTime))
    .map(p => p.metadata.captureTime);
  if (bagTimes.length) return Math.max(...bagTimes);

  const nonScreenTimes = photos
    .filter(p => !isScreenshotPhoto(p) && Number.isFinite(p.metadata?.captureTime))
    .map(p => p.metadata.captureTime);
  if (nonScreenTimes.length) return Math.max(...nonScreenTimes);

  const anyTimes = photos
    .filter(p => Number.isFinite(p.metadata?.captureTime))
    .map(p => p.metadata.captureTime);
  return anyTimes.length ? Math.max(...anyTimes) : null;
}

// Compute the clean ascending SKU backbone of a run (ignoring an isolated misread/duplicate outlier).
function ascendingSkuBackbone(skus) {
  if (skus.length < 2) return skus;
  // Longest strictly increasing subsequence (small N <= 200, simple O(N^2) DP)
  const dp = skus.map(() => 1);
  const prev = skus.map(() => -1);
  let bestEnd = 0;
  for (let i = 1; i < skus.length; i++) {
    for (let j = 0; j < i; j++) {
      if (skus[j] < skus[i] && dp[j] + 1 > dp[i]) {
        dp[i] = dp[j] + 1;
        prev[i] = j;
      }
    }
    if (dp[i] > dp[bestEnd]) bestEnd = i;
  }
  const out = [];
  for (let k = bestEnd; k >= 0; k = prev[k]) out.push(skus[k]);
  return out.reverse();
}

function shouldMergeRunsBySkuRoll(batch, runGarments) {
  const runSkuLists = runGarments.map(list =>
    list.map(g => normalizeSkuNumber(effectiveGarmentSku(batch, g))).filter(n => n > 0));
  const populated = runSkuLists.filter(list => list.length > 0);
  if (populated.length < 2) return false;

  // Each run with 2+ SKUs must be predominantly ascending (>= 75% of SKUs in its ascending backbone),
  // so 1 duplicate or misread sticker (e.g. "1 to fix") never disables alignment for the other 20 pairs!
  const backbones = [];
  for (const list of populated) {
    if (list.length === 1) {
      backbones.push(list);
      continue;
    }
    const lis = ascendingSkuBackbone(list);
    if (lis.length / list.length < 0.75) return false;
    backbones.push(lis);
  }

  // Merge by SKU roll ONLY when SKU ranges genuinely overlap across phones
  // (definitive proof both phones pulled from the same sequential roll simultaneously,
  // making the merge immune to phone clock drift without ever reordering unrelated sequential uploads).
  for (let i = 0; i < backbones.length; i++) {
    for (let j = i + 1; j < backbones.length; j++) {
      const minA = backbones[i][0], maxA = backbones[i].at(-1);
      const minB = backbones[j][0], maxB = backbones[j].at(-1);
      if (Math.min(maxA, maxB) > Math.max(minA, minB)) return true;
    }
  }
  return false;
}

// Even if two phones landed in a single camera run (e.g. iPad Safari stripped EXIF Model AND phone clocks
// differed by an hour so timestamps didn't overlap), their concatenated garments form 2+ substantial
// ascending SKU sub-runs with heavily overlapping SKU ranges (e.g. 132..150 followed by 135..152).
// Never triggers on single-phone reversed shoots (202, 201) or single skipped SKUs (144, 146).
function splitOverlappingAscendingSkuRuns(batch, garments) {
  if (garments.length < 6) return null;
  const subRuns = [];
  let current = [];
  let lastValidSku = 0;

  for (const g of garments) {
    const sku = normalizeSkuNumber(effectiveGarmentSku(batch, g));
    if (sku > 0 && lastValidSku > 0 && sku < lastValidSku) {
      // Only start a new phone sub-run if the drop is followed by an ascending sequence (not a 1-item typo)
      subRuns.push(current);
      current = [g];
      lastValidSku = sku;
    } else {
      current.push(g);
      if (sku > 0) lastValidSku = sku;
    }
  }
  if (current.length) subRuns.push(current);

  const substantial = subRuns.filter(run =>
    run.filter(g => normalizeSkuNumber(effectiveGarmentSku(batch, g)) > 0).length >= 3);
  if (substantial.length < 2) return null;

  // Verify genuine multi-item SKU range overlap between at least two substantial ascending sub-runs
  let hasRealOverlap = false;
  for (let i = 0; i < substantial.length && !hasRealOverlap; i++) {
    const skusA = substantial[i].map(g => normalizeSkuNumber(effectiveGarmentSku(batch, g))).filter(n => n > 0);
    const minA = skusA[0], maxA = skusA.at(-1);
    for (let j = i + 1; j < substantial.length; j++) {
      const skusB = substantial[j].map(g => normalizeSkuNumber(effectiveGarmentSku(batch, g))).filter(n => n > 0);
      const minB = skusB[0], maxB = skusB.at(-1);
      const lo = Math.max(minA, minB);
      const hi = Math.min(maxA, maxB);
      if (hi > lo) {
        const inA = skusA.filter(n => n >= lo && n <= hi).length;
        const inB = skusB.filter(n => n >= lo && n <= hi).length;
        if (inA >= 2 && inB >= 2) {
          hasRealOverlap = true;
          break;
        }
      }
    }
  }
  return hasRealOverlap ? subRuns : null;
}

// Stable k-way merge of completed whole garments across concurrent camera runs.
// Preserves each phone's internal garment sequence while aligning whole pairs across phones
// in chronological shoot order so positional covers match Cover 1 -> Pair 1, Cover 2 -> Pair 2, etc.
function mergeConcurrentRunGarments(batch, runGarments, { forceSkuRoll = false } = {}) {
  const nonEmpty = runGarments.filter(list => list.length > 0);
  if (nonEmpty.length < 2) return nonEmpty.flat();

  const useSkuRoll = forceSkuRoll || shouldMergeRunsBySkuRoll(batch, nonEmpty);

  // Build sortable keys for each run while preserving internal run order.
  const keyedRuns = nonEmpty.map((list, runIdx) => {
    const rawTimes = list.map(g => garmentCompletionTime(batch, g));
    const rawSkus = list.map(g => normalizeSkuNumber(effectiveGarmentSku(batch, g)));

    // Keep SKU keys clean within each run: if an isolated misread/duplicate drops below its
    // neighbors, treat it like a missing key so it interpolates right beside its neighbors.
    const cleanedSkus = [...rawSkus];
    if (useSkuRoll) {
      const positive = rawSkus.filter(n => n > 0);
      const backboneSet = new Set(ascendingSkuBackbone(positive));
      for (let i = 0; i < cleanedSkus.length; i++) {
        if (cleanedSkus[i] > 0 && !backboneSet.has(cleanedSkus[i])) cleanedSkus[i] = 0;
      }
    }

    // Interpolate missing keys within each run so an unbagged/undated garment stays beside its neighbors.
    const interp = (values, fallbackStep) => values.map((v, idx) => {
      if (v !== null && v > 0) return v;
      let prev = null, next = null;
      for (let j = idx - 1; j >= 0; j--) if (values[j] !== null && values[j] > 0) { prev = values[j]; break; }
      for (let j = idx + 1; j < values.length; j++) if (values[j] !== null && values[j] > 0) { next = values[j]; break; }
      if (prev !== null && next !== null) return (prev + next) / 2;
      if (prev !== null) return prev + fallbackStep;
      if (next !== null) return next - fallbackStep;
      return null;
    });

    const skuKeys = interp(cleanedSkus, 0.5);
    const timeKeys = interp(rawTimes, 1);
    return list.map((garment, idx) => ({
      garment,
      runIdx,
      hasDirectSku: cleanedSkus[idx] > 0,
      skuKey: skuKeys[idx],
      timeKey: timeKeys[idx],
    }));
  });

  const datedRunCount = keyedRuns.filter(run => run.some(item => item.timeKey !== null)).length;
  if (!useSkuRoll && datedRunCount < 2) {
    return nonEmpty.flat();
  }

  const cursors = keyedRuns.map(() => 0);
  const total = keyedRuns.reduce((sum, run) => sum + run.length, 0);
  const merged = [];

  for (let step = 0; step < total; step++) {
    let bestRun = -1;
    let bestItem = null;
    for (let r = 0; r < keyedRuns.length; r++) {
      if (cursors[r] >= keyedRuns[r].length) continue;
      const cand = keyedRuns[r][cursors[r]];
      if (!bestItem) {
        bestRun = r;
        bestItem = cand;
        continue;
      }
      let candEarlier = false;
      if (useSkuRoll && cand.skuKey !== null && bestItem.skuKey !== null && cand.skuKey !== bestItem.skuKey) {
        candEarlier = cand.skuKey < bestItem.skuKey;
      } else if (cand.timeKey !== null && bestItem.timeKey !== null && cand.timeKey !== bestItem.timeKey) {
        candEarlier = cand.timeKey < bestItem.timeKey;
      }
      if (candEarlier) {
        bestRun = r;
        bestItem = cand;
      }
    }
    merged.push(bestItem.garment);
    cursors[bestRun]++;
  }

  return merged;
}

/**
 * Automatically groups ordered original photos into GarmentGroups based on:
 * - Independent per-phone / per-upload streams (so two phones shooting simultaneously never mix photos)
 * - Bag sticker photos (each closes the garment immediately before it)
 * - Consecutive or closely repeated duplicate bag stickers of the SAME SKU (kept together on the same garment)
 * - Consecutive bag stickers of DIFFERENT SKUs (kept visible & never dropped/hidden — flagged as issue!)
 * - Missing-bag boundaries (new distinct front followed by a complete next garment, guarded by batch median sizing)
 * - Retakes (single repeated front or near-identical front stays in the same garment)
 * - Screenshots (never start/end a garment on their own; auto-excluded from listing)
 * - Automatic chronological/shoot ordering of completed whole garments across simultaneous phones
 */
export function buildAutomaticGarments(batch, startIndex = 0) {
  // An appended upload after manual edits starts at a garment boundary. Never reclassify the prefix.
  const photos = batch.photoOrder.slice(startIndex).map(id => batch.originalsById[id]).filter(Boolean);
  if (!photos.length && startIndex) return batch.garments;
  if (!photos.length) {
    batch.garments = [];
    return [];
  }

  let garments = [];
  let reorderedAcrossRuns = false;

  if (['capture', 'camera'].includes(batch.orderMode) && !startIndex) {
    const rawRuns = captureRuns(photos);
    const orderedRuns = rawRuns.map(run => {
      if (batch.orderMode === 'capture') {
        const res = orderSingleCameraRun(run);
        return res.orderedIds.map(id => batch.originalsById[id]).filter(Boolean);
      }
      // 'camera' mode keeps batch.photoOrder order within each run
      const orderPos = new Map(batch.photoOrder.map((id, i) => [id, i]));
      return [...run].sort((a, b) => (orderPos.get(a.id) ?? 0) - (orderPos.get(b.id) ?? 0));
    });

    const pass1Splits = orderedRuns.map(detectBagSplitsInRun);
    const allBagSizes = orderedRuns.flatMap((run, idx) => collectBagSegmentSizes(run, pass1Splits[idx]));
    const medianSize = allBagSizes.length >= 4 ? medianOf(allBagSizes) : 0;

    const runGarments = orderedRuns.map((run, idx) => {
      detectMissingBagSplitsInRun(run, pass1Splits[idx], medianSize);
      return materializeRunGarments(run, pass1Splits[idx]);
    });

    if (orderedRuns.length >= 2) {
      garments = mergeConcurrentRunGarments(batch, runGarments);
      reorderedAcrossRuns = true;
    } else {
      const single = runGarments[0] || [];
      const splitRuns = splitOverlappingAscendingSkuRuns(batch, single);
      if (splitRuns) {
        garments = mergeConcurrentRunGarments(batch, splitRuns, { forceSkuRoll: true });
        reorderedAcrossRuns = true;
      } else {
        garments = single;
      }
    }
  } else {
    // Upload/received/reversed/custom order, or suffix append: respect current photoOrder strictly,
    // only breaking across importBatchId transitions.
    const subRuns = [];
    for (const p of photos) {
      const last = subRuns.at(-1);
      if (!last || last[0].importBatchId !== p.importBatchId) subRuns.push([p]);
      else last.push(p);
    }
    const pass1Splits = subRuns.map(detectBagSplitsInRun);
    const allBagSizes = subRuns.flatMap((run, idx) => collectBagSegmentSizes(run, pass1Splits[idx]));
    const medianSize = allBagSizes.length >= 4 ? medianOf(allBagSizes) : 0;
    garments = subRuns.flatMap((run, idx) => {
      detectMissingBagSplitsInRun(run, pass1Splits[idx], medianSize);
      return materializeRunGarments(run, pass1Splits[idx]);
    });
  }

  // Preserve stable garment IDs / manual SKUs / stock links / cover modes where the first photo matches
  const priorByFirstPhoto = new Map(batch.garments.map(g => [g.photoIds[0], g]));
  for (const g of garments) {
    const prev = priorByFirstPhoto.get(g.photoIds[0]);
    if (prev) {
      g.id = prev.id;
      if (prev.manualSku) g.manualSku = prev.manualSku;
      if (prev.coverMode !== 'positional') {
        g.coverMode = prev.coverMode;
        g.coverOverrideId = prev.coverMode === 'override' ? prev.coverOverrideId : null;
      }
      if (prev.stockLink) g.stockLink = { ...prev.stockLink };
    }
  }

  if (startIndex) {
    const prefixIds = new Set(batch.photoOrder.slice(0, startIndex));
    const prefix = batch.garments.filter(g => prefixIds.has(g.photoIds[0]));
    batch.garments = [...prefix, ...garments];
    batch.manualStructureDirty = true;
  } else {
    batch.garments = garments;
    if (reorderedAcrossRuns) {
      batch.photoOrder = garments.flatMap(g => g.photoIds);
    }
    batch.manualStructureDirty = false;
  }
  reconcileBatchInvariants(batch);
  return batch.garments;
}

/**
 * Deterministic positional cover assignment.
 * Garment 1 -> Cover 1, Garment 2 -> Cover 2, ..., Garment N -> Cover N.
 * Zero AI, zero sorting, zero silent shifts.
 */
export function resolveCoverAssignments(batch) {
  const slotById = new Map(batch.coverSlots.map((slot, index) => [slot.id, { slot, index }]));
  const result = new Map(); // garmentId -> { slot, slotIndex, mode, isOriginalFallback }
  const usedSlotIds = new Set();

  // First honor explicit overrides — enforce uniqueness so two garments never share the same cover slot
  for (const garment of batch.garments) {
    if (garment.coverMode === 'original') {
      result.set(garment.id, { slot: null, slotIndex: -1, mode: 'original', isOriginalFallback: true });
    } else if (garment.coverMode === 'override' && garment.coverOverrideId && slotById.has(garment.coverOverrideId)) {
      const { slot, index } = slotById.get(garment.coverOverrideId);
      if (usedSlotIds.has(slot.id)) {
        result.set(garment.id, {
          slot: null,
          rawSlot: null,
          slotIndex: -1,
          mode: 'override',
          isOriginalFallback: true,
          displacedByOverride: true,
        });
        continue;
      }
      usedSlotIds.add(slot.id);
      result.set(garment.id, {
        slot: slot.status === 'ready' ? slot : null,
        rawSlot: slot,
        slotIndex: index,
        mode: 'override',
        isOriginalFallback: slot.status !== 'ready',
      });
    }
  }

  // Positional assignment: garment at index i receives coverSlots[i]
  batch.garments.forEach((garment, i) => {
    if (result.has(garment.id)) return;
    const slot = batch.coverSlots[i] || null;
    if (!slot || slot.status === 'empty') {
      result.set(garment.id, {
        slot: null,
        rawSlot: slot,
        slotIndex: slot ? i : -1,
        mode: 'positional',
        isOriginalFallback: true,
      });
      return;
    }
    if (usedSlotIds.has(slot.id)) {
      result.set(garment.id, {
        slot: null,
        rawSlot: null,
        slotIndex: -1,
        mode: 'positional',
        isOriginalFallback: true,
        displacedByOverride: true,
      });
      return;
    }
    usedSlotIds.add(slot.id);
    result.set(garment.id, {
      slot: slot.status === 'ready' ? slot : null,
      rawSlot: slot,
      slotIndex: i,
      mode: 'positional',
      isOriginalFallback: slot.status !== 'ready',
    });
  });

  const extraCovers = batch.coverSlots
    .map((slot, index) => ({ slot, index }))
    .filter(({ slot }) => !usedSlotIds.has(slot.id) && slot.status !== 'empty');

  const bySlotId = new Map();
  batch.garments.forEach((garment, index) => {
    const info = result.get(garment.id);
    if (info.rawSlot) bySlotId.set(info.rawSlot.id, { garment, index, fallback: info.isOriginalFallback });
  });
  return { byGarmentId: result, bySlotId, extraCovers };
}

/**
 * Analyzes the batch for genuine, actionable issues without inventing problems
 * or forcing counts to match.
 */
export function analyzeBatchIssues(batch, stockAllocations = null) {
  const issues = [];
  const byGarmentId = new Map();
  const addIssue = (issue) => {
    issues.push(issue);
    if (issue.garmentId) {
      if (!byGarmentId.has(issue.garmentId)) byGarmentId.set(issue.garmentId, []);
      byGarmentId.get(issue.garmentId).push(issue);
    }
  };

  // Track SKU duplicates across garments
  const skuOwners = new Map();
  batch.garments.forEach((g, idx) => {
    const sku = effectiveGarmentSku(batch, g);
    const num = normalizeSkuNumber(sku);
    if (num > 0) {
      if (!skuOwners.has(num)) skuOwners.set(num, []);
      skuOwners.get(num).push({ garment: g, index: idx, sku });
    }
  });

  const coverResolution = resolveCoverAssignments(batch);
  const fewerPairsThanCovers = batch.coverSlots.length > 0 && batch.garments.length < batch.coverSlots.length;

  batch.garments.forEach((g, idx) => {
    const photos = getGarmentPhotos(batch, g);
    const bags = getGarmentBagPhotos(batch, g);
    const listing = getGarmentListingPhotos(batch, g);
    const nonBagNonScreen = photos.filter(p => !isBagPhoto(p) && !isScreenshotPhoto(p) && !p.importError);
    const sku = effectiveGarmentSku(batch, g);
    const skuNum = normalizeSkuNumber(sku);

    // 1. Bag-only garment (e.g. two distinct bag stickers ended up consecutive!)
    if (bags.length > 0 && nonBagNonScreen.length === 0) {
      const prevGarment = idx > 0 ? batch.garments[idx - 1] : null;
      const prevSku = prevGarment ? effectiveGarmentSku(batch, prevGarment) : '';
      const thisSku = effectivePhotoSku(bags[0]);
      addIssue({
        type: 'bag-only',
        severity: 'error',
        blocking: true,
        garmentId: g.id,
        garmentIndex: idx,
        title: prevSku && thisSku
          ? `Bag ${thisSku} has no garment photos before it (right after ${prevSku})`
          : `Bag sticker has no garment photos`,
        hint: 'Check photo order, move the garment photos here, or unmark if this is a garment detail.',
      });
    } else if (listing.length === 0) {
      addIssue({
        type: 'no-listing-photos',
        severity: 'error',
        blocking: true,
        garmentId: g.id,
        garmentIndex: idx,
        title: `Pair ${idx + 1} has no included listing photos`,
        hint: 'Include at least one garment photo or merge/remove this empty group.',
      });
    }

    // 2. Conflicting bag SKUs inside one merged garment
    if (hasGarmentSkuConflict(batch, g)) {
      addIssue({
        type: 'sku-conflict',
        severity: 'error',
        blocking: true,
        garmentId: g.id,
        garmentIndex: idx,
        title: `Pair ${idx + 1} has two different bag stickers`,
        hint: 'Choose the right SKU or split this pair.',
      });
    } else if (!sku) {
      // 3. Missing SKU
      addIssue({
        type: 'missing-sku',
        severity: 'error',
        blocking: true,
        garmentId: g.id,
        garmentIndex: idx,
        title: `Pair ${idx + 1} needs a SKU`,
        hint: bags.length ? 'Sticker could not be read — type the SKU.' : 'No bag sticker photo — type the SKU.',
      });
    } else if (!isValidSkuDigits(sku)) {
      addIssue({
        type: 'invalid-sku',
        severity: 'error',
        blocking: true,
        garmentId: g.id,
        garmentIndex: idx,
        title: `Pair ${idx + 1} SKU must be a positive number`,
        hint: 'Enter digits only (leading zeroes are preserved).',
      });
    } else if ((skuOwners.get(skuNum)?.length || 0) > 1) {
      // 4. Duplicate SKU across two garments
      const others = skuOwners.get(skuNum).filter(o => o.garment.id !== g.id).map(o => `Pair ${o.index + 1}`);
      addIssue({
        type: 'duplicate-sku',
        severity: 'error',
        blocking: true,
        garmentId: g.id,
        garmentIndex: idx,
        title: `Duplicate SKU ${sku} (also on ${others.join(', ')})`,
        hint: 'Check both bag stickers and update the wrong number.',
      });
    }

    // 5. Over 20 listing photos (eBay/Vinted limit) — account for prepended cover when no front exists
    const coverInfo = coverResolution.byGarmentId.get(g.id);
    const hasFrontShot = listing.some(p => effectiveRole(p) === 'front');
    const finalPhotoCount = listing.length + (coverInfo?.slot && !hasFrontShot ? 1 : 0);
    if (finalPhotoCount > MAX_LISTING_PHOTOS) {
      addIssue({
        type: 'over-limit',
        severity: 'warning',
        blocking: true,
        garmentId: g.id,
        garmentIndex: idx,
        title: `Pair ${idx + 1} has ${finalPhotoCount} listing photos (max ${MAX_LISTING_PHOTOS})`,
        hint: `Exclude ${finalPhotoCount - MAX_LISTING_PHOTOS} shots or split if this is two pairs.`,
      });
    }

    // 5b. Displaced cover warning (another pair manually claimed this pair's cover)
    if (coverInfo?.displacedByOverride) {
      addIssue({
        type: 'displaced-cover',
        severity: 'warning',
        blocking: false,
        garmentId: g.id,
        garmentIndex: idx,
        title: `Pair ${idx + 1} lost its cover to another pair's override`,
        hint: 'Choose a cover for this pair or restore auto-matching in the Covers tab.',
      });
    }

    // 6. Helpful non-blocking hint: multiple distinct fronts (either when covers > pairs,
    // or when separated by a back shot or 3+ detail/measurement photos even without covers).
    const fronts = listing.filter(p => effectiveRole(p) === 'front' && !p.ai?.sameFront);
    let separatedFronts = false;
    if (fronts.length >= 2) {
      const firstIdx = listing.indexOf(fronts[0]);
      const secondIdx = listing.indexOf(fronts[1]);
      const between = listing.slice(firstIdx + 1, secondIdx);
      const hasBackBetween = between.some(p => effectiveRole(p) === 'back');
      const detailCount = between.filter(p => {
        const r = effectiveRole(p);
        return r === 'detail' || r === 'measurement';
      }).length;
      separatedFronts = hasBackBetween || detailCount >= 3;
    }
    if (fronts.length >= 2 && (fewerPairsThanCovers || separatedFronts)) {
      addIssue({
        type: 'possible-combined',
        severity: 'hint',
        blocking: false,
        garmentId: g.id,
        garmentIndex: idx,
        secondFrontPhotoId: fronts[1].id,
        title: `Pair ${idx + 1} has ${fronts.length} full front photos`,
        hint: 'Might contain two pairs — tap the second front to split if needed.',
      });
    }

    // 7. Stock allocation check (when allocations are provided)
    if (stockAllocations) {
      const alloc = stockAllocations.get(g.id);
      if (alloc?.status === 'needs-choice') {
        addIssue({
          type: 'unlinked-stock',
          severity: 'warning',
          blocking: true,
          garmentId: g.id,
          garmentIndex: idx,
          title: `Pair ${idx + 1} needs stock assignment`,
          hint: alloc.reason || 'Choose an existing stock item or create a new standalone item.',
        });
      } else if (alloc?.status === 'conflict') {
        addIssue({
          type: 'stock-conflict',
          checkSticker: Boolean(alloc.checkSticker),
          severity: 'error',
          blocking: true,
          garmentId: g.id,
          garmentIndex: idx,
          title: alloc.reason || `SKU ${sku} conflicts with existing inventory`,
          hint: 'Check the SKU number or link the matching stock item.',
        });
      }
    }
  });

  // 8. Failed cover slots
  batch.coverSlots.forEach((slot, idx) => {
    if (slot.status === 'failed') {
      addIssue({
        type: 'failed-cover',
        severity: 'warning',
        blocking: false,
        coverIndex: idx,
        title: `Cover ${idx + 1} could not be read (${slot.filename})`,
        hint: 'Replace this cover slot or remove it — later covers stayed in their original positions.',
      });
    }
  });

  // 9. Cover count vs garment count (informational — NEVER forces splitting!)
  const readyCovers = batch.coverSlots.filter(s => s.status !== 'empty').length;
  const countMismatch = batch.coverSlots.length > 0 && batch.garments.length !== batch.coverSlots.length;
  if (countMismatch) {
    const diff = batch.coverSlots.length - batch.garments.length;
    const fallbackCount = [...coverResolution.byGarmentId.values()].filter(c => c.isOriginalFallback).length;
    addIssue({
      type: 'cover-count-mismatch',
      severity: 'info',
      blocking: false,
      title: diff > 0
        ? `${batch.garments.length} pairs · ${readyCovers} covers (${diff} extra ${diff === 1 ? 'slot' : 'slots'})`
        : `${batch.garments.length} pairs · ${readyCovers} covers (${fallbackCount} ${fallbackCount === 1 ? 'pair' : 'pairs'} will use originals)`,
      hint: diff > 0
        ? 'Review unused slots in Covers before continuing.'
        : 'Add missing covers or insert a blank slot in the Covers tab to keep positions aligned.',
    });
  }

  const blockingIssues = issues.filter(i => i.blocking);
  return {
    issues,
    blockingIssues,
    byGarmentId,
    readyCount: readyCovers,
    canContinue: batch.garments.length > 0 && blockingIssues.length === 0,
  };
}
