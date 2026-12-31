// Independent metadata extraction and chronological ordering for original photos.
// Edited covers NEVER pass through this module.

import { addPhotoTrace } from './model.js';

let exifrLoader = null;
async function loadExifr() {
  if (!exifrLoader) {
    exifrLoader = import('/shipping/vendor/exifr.js').catch(() => {
      exifrLoader = null;
      return null;
    });
  }
  return exifrLoader;
}

export function extractCameraNumber(filename) {
  const name = String(filename || '').trim();
  if (!name) return null;
  // iPhone / iPad camera: IMG_1234.HEIC, IMG_E1234.JPG, IMG-1234.jpeg
  const apple = /^IMG[_-]E?(\d{4,})\.[^.]+$/i.exec(name);
  if (apple) return Number(apple[1]);
  // Generic camera prefixes: DSC01234.JPG, DSC_1234.JPG, P1010234.JPG
  const dsc = /^(?:DSC[N]?|DCIM|DSCF|P\d{3})[_-]?(\d{4,})\.[^.]+$/i.exec(name);
  if (dsc) return Number(dsc[1]);
  // Pixel / Android timestamped camera filenames: PXL_20261221_123456789.jpg
  const pxl = /^PXL_(\d{8})_(\d{6,9})\b/i.exec(name);
  if (pxl) return Number(pxl[1] + pxl[2].slice(0, 6));
  return null;
}

export function detectLikelyScreenshot(filename, mimeType, hasCaptureTime, cameraNumber) {
  const name = String(filename || '').trim();
  if (/(?:^|[\s_-])screen[\s_-]?shot|^RPReplay/i.test(name)) return true;
  const isPng = /\.png$/i.test(name) || mimeType === 'image/png';
  // iOS/iPadOS saves screenshots as undated IMG_XXXX.PNG (whereas camera shots are HEIC/JPG)
  if (isPng && !hasCaptureTime && (/^IMG_\d+\.png$/i.test(name) || cameraNumber === null)) return true;
  return false;
}

function readDeviceIdentifier(meta) {
  const model = String(meta?.Model || meta?.HostComputer || '').trim();
  const serial = String(meta?.BodySerialNumber || '').trim();
  if (model && serial) return `${model}#${serial}`;
  return model || serial;
}

export async function extractCameraModel(file, { parseExif = null } = {}) {
  if (!file) return '';
  const filename = String(file?.name || '');
  const mimeType = String(file?.type || '');
  const canHaveExif = /\.(jpe?g|heic|heif|webp|png|tiff?)$/i.test(filename)
    || /^image\/(jpeg|heic|heif|webp|png|tiff)$/i.test(mimeType);
  if (!canHaveExif) return '';
  try {
    const parser = parseExif || (await loadExifr())?.parse;
    if (typeof parser !== 'function') return '';
    // 272 = Model, 316 = HostComputer, 42033 = BodySerialNumber
    // Intentionally excludes Software/LensModel which can vary within a single phone's shoot.
    const meta = await parser(file, { ifd0: { pick: [272, 316] }, exif: { pick: [42033] } });
    return readDeviceIdentifier(meta);
  } catch {
    return '';
  }
}

export async function extractPhotoMetadata(file, { parseExif = null } = {}) {
  const filename = String(file?.name || '');
  const mimeType = String(file?.type || '');
  const cameraNumber = extractCameraNumber(filename);
  let cameraModel = '';
  let captureTime = null;
  let captureSource = 'none';

  const canHaveExif = /\.(jpe?g|heic|heif|webp|png|tiff?)$/i.test(filename)
    || /^image\/(jpeg|heic|heif|webp|png|tiff)$/i.test(mimeType);

  if (canHaveExif && file) {
    try {
      const parser = parseExif || (await loadExifr())?.parse;
      if (typeof parser === 'function') {
        // 272 = Model, 316 = HostComputer, 42033 = BodySerialNumber,
        // 36867 = DateTimeOriginal, 37521 = SubSecTimeOriginal,
        // 36868 = CreateDate, 37522 = SubSecTimeDigitized
        const meta = await parser(file, {
          ifd0: { pick: [272, 316] },
          exif: { pick: [36867, 37521, 36868, 37522, 42033] },
        });
        cameraModel = readDeviceIdentifier(meta);
        const origMs = meta?.DateTimeOriginal instanceof Date ? meta.DateTimeOriginal.getTime() : NaN;
        const createMs = meta?.CreateDate instanceof Date ? meta.CreateDate.getTime() : NaN;
        if (Number.isFinite(origMs)) {
          const sub = meta.SubSecTimeOriginal ? Math.floor((Number('0.' + String(meta.SubSecTimeOriginal).replace(/\D/g, '')) || 0) * 1000) : 0;
          captureTime = origMs + sub;
          captureSource = 'exif-original';
        } else if (Number.isFinite(createMs)) {
          const sub = meta.SubSecTimeDigitized ? Math.floor((Number('0.' + String(meta.SubSecTimeDigitized).replace(/\D/g, '')) || 0) * 1000) : 0;
          captureTime = createMs + sub;
          captureSource = 'exif-create';
        }
      }
    } catch {
      // Unreadable or absent EXIF is normal for PNGs/screenshots/stripped conversions.
    }
  }

  return {
    captureTime,
    captureSource,
    cameraNumber,
    cameraModel,
    width: null,
    height: null,
    lastModified: Number.isFinite(file?.lastModified) ? file.lastModified : null,
    isLikelyScreenshot: detectLikelyScreenshot(filename, mimeType, Number.isFinite(captureTime), cameraNumber),
  };
}

// Compute rollover-adjusted camera number ranks so 9998 -> 9999 -> 0001 sorts cleanly
// without falsely inverting two separate sessions (e.g. 1001..1080 and 7500..7580).
export function buildCameraRanks(photos) {
  const numbered = photos.filter(p => Number.isFinite(p.metadata?.cameraNumber));
  const ranks = new Map();
  if (!numbered.length) return { ranks, uniqueCount: 0, hasRollover: false };

  const nums = numbered.map(p => p.metadata.cameraNumber);
  const uniqueCount = new Set(nums).size;
  const sorted = [...new Set(nums)].sort((a, b) => a - b);
  let reset = null;
  if (sorted.length >= 2 && sorted.at(-1) <= 9999 && sorted.at(-1) >= 9500 && sorted[0] <= 500) {
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] - sorted[i - 1] > 5000) {
        reset = sorted[i];
        break;
      }
    }
  }
  for (const p of numbered) {
    const n = p.metadata.cameraNumber;
    ranks.set(p.id, reset !== null && n < reset ? n + 10000 : n);
  }
  return { ranks, uniqueCount, hasRollover: reset !== null };
}

function groupPhotos(photos, keyOf) {
  const groups = new Map();
  for (const p of photos) {
    const key = keyOf(p);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  return groups;
}

// Rollover-aware distance between two camera file numbers (handles 9999 -> 0001).
function cameraNumberDistance(a, b) {
  const direct = Math.abs(a - b);
  if (a <= 9999 && b <= 9999) {
    const wrapped = 10000 - direct;
    return Math.min(direct, wrapped);
  }
  return direct;
}

function forwardCameraStep(from, to) {
  if (to >= from) return to - from;
  if (from <= 9999 && to <= 9999 && from >= 9500 && to <= 500) {
    return (10000 - from) + to;
  }
  return Infinity;
}

// Attach untagged photos (e.g. a screenshot or stripped-EXIF edit) to an existing camera run
// instead of creating a phantom extra run that would split a pair into 22 groups.
function assignUnassignedPhotos(upload, assignedMap, runs) {
  const runNumSamples = runs.map(run =>
    run.map(p => p.metadata?.cameraNumber).filter(Number.isFinite));

  for (let i = 0; i < upload.length; i++) {
    const p = upload[i];
    if (assignedMap.has(p.id)) continue;

    let chosenRun = -1;
    const num = p.metadata?.cameraNumber;
    if (Number.isFinite(num)) {
      let bestDist = 81;
      for (let r = 0; r < runs.length; r++) {
        for (const sample of runNumSamples[r]) {
          const d = cameraNumberDistance(num, sample);
          if (d < bestDist) {
            bestDist = d;
            chosenRun = r;
          }
        }
      }
    }
    if (chosenRun < 0) {
      for (let j = i - 1; j >= 0; j--) {
        if (assignedMap.has(upload[j].id)) {
          chosenRun = assignedMap.get(upload[j].id);
          break;
        }
      }
    }
    if (chosenRun < 0) {
      for (let j = i + 1; j < upload.length; j++) {
        if (assignedMap.has(upload[j].id)) {
          chosenRun = assignedMap.get(upload[j].id);
          break;
        }
      }
    }
    if (chosenRun < 0) chosenRun = 0;
    assignedMap.set(p.id, chosenRun);
    runs[chosenRun].push(p);
  }
}

// Detect two (or more) phones taking photos simultaneously even when they share
// the exact same cameraModel (e.g. two iPhone 15 Pros) or lack EXIF Model tags.
// Two concurrent phones produce disjoint, internally monotonic IMG_#### ranges
// whose capture timestamps overlap in time.
function splitConcurrentNumberStreams(upload) {
  const datedNumbered = upload.filter(p =>
    Number.isFinite(p.metadata?.captureTime) && Number.isFinite(p.metadata?.cameraNumber));
  if (datedNumbered.length < 6) return [upload];

  const byTime = [...datedNumbered].sort((a, b) =>
    (a.metadata.captureTime - b.metadata.captureTime) || (a.importIndex - b.importIndex));

  const streams = [];
  for (const p of byTime) {
    const n = p.metadata.cameraNumber;
    const t = p.metadata.captureTime;
    let bestIdx = -1;
    let bestScore = Infinity;

    for (let s = 0; s < streams.length; s++) {
      const st = streams[s];
      const fwd = forwardCameraStep(st.lastNum, n);
      if (fwd <= 80) {
        if (fwd < bestScore) {
          bestScore = fwd;
          bestIdx = s;
        }
      } else if (n < st.lastNum && (st.lastNum - n) <= 5 && (t - st.lastTime) <= 5000) {
        // Same-second burst or edited IMG_E#### arriving slightly out of subsecond order
        const score = (st.lastNum - n) + 0.5;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = s;
        }
      }
    }

    if (bestIdx >= 0) {
      const st = streams[bestIdx];
      st.photos.push(p);
      if (forwardCameraStep(st.lastNum, n) <= 80) st.lastNum = n;
      if (t > st.lastTime) st.lastTime = t;
      if (t < st.minTime) st.minTime = t;
      if (t > st.maxTime) st.maxTime = t;
    } else {
      streams.push({ lastNum: n, lastTime: t, minTime: t, maxTime: t, photos: [p] });
    }
  }

  const substantial = streams.filter(s => s.photos.length >= 3);
  if (substantial.length < 2) return [upload];

  // Require genuine time overlap between at least two streams so a single phone
  // with a gap between two days/sessions is never split unnecessarily.
  let hasOverlap = false;
  for (let i = 0; i < substantial.length && !hasOverlap; i++) {
    for (let j = i + 1; j < substantial.length; j++) {
      const a = substantial[i], b = substantial[j];
      if (Math.min(a.maxTime, b.maxTime) > Math.max(a.minTime, b.minTime)) {
        hasOverlap = true;
        break;
      }
    }
  }
  if (!hasOverlap) return [upload];

  // Preserve order of first appearance by importIndex
  substantial.sort((a, b) =>
    Math.min(...a.photos.map(p => p.importIndex)) - Math.min(...b.photos.map(p => p.importIndex)));

  const runs = substantial.map(s => [...s.photos]);
  const assigned = new Map();
  runs.forEach((run, r) => run.forEach(p => assigned.set(p.id, r)));
  assignUnassignedPhotos(upload, assigned, runs);
  return runs;
}

// Keep independently imported shoots and distinct simultaneous phones separate.
// Untagged photos (screenshots, stripped-EXIF edits) are folded into their matching
// camera run rather than forming a phantom extra run.
export function captureRuns(photos) {
  const uploads = groupPhotos([...photos].sort((a, b) => a.importIndex - b.importIndex), p => p.importBatchId);
  const runs = [];
  for (const upload of uploads.values()) {
    const models = [...new Set(upload.map(p => p.metadata?.cameraModel).filter(Boolean))];
    if (models.length >= 2) {
      const modelRuns = models.map(() => []);
      const modelIdx = new Map(models.map((m, i) => [m, i]));
      const assigned = new Map();
      for (const p of upload) {
        const m = p.metadata?.cameraModel;
        if (m && modelIdx.has(m)) {
          const idx = modelIdx.get(m);
          modelRuns[idx].push(p);
          assigned.set(p.id, idx);
        }
      }
      assignUnassignedPhotos(upload, assigned, modelRuns);
      for (const mr of modelRuns) {
        runs.push(...splitConcurrentNumberStreams(mr));
      }
    } else {
      runs.push(...splitConcurrentNumberStreams(upload));
    }
  }
  return runs;
}

export function computeChronologicalOrder(photos) {
  const runs = captureRuns(photos);
  if (runs.length < 2) return orderSingleCameraRun(photos);
  const results = runs.map(orderSingleCameraRun);
  const orderedIds = results.flatMap(r => r.orderedIds);
  const imported = [...photos].sort((a, b) => a.importIndex - b.importIndex);
  return {
    orderedIds,
    runCount: runs.length,
    summary: `${runs.length} simultaneous camera sequences`,
    confidence: results.every(r => r.confidence === 'high') ? 'high' : 'partial',
    changedFromImport: orderedIds.some((id, i) => id !== imported[i].id),
    undatedCount: results.reduce((sum, r) => sum + r.undatedCount, 0),
  };
}

export function orderSingleCameraRun(photos) {
  if (!photos.length) {
    return { orderedIds: [], confidence: 'high', summary: 'No originals', changedFromImport: false, undatedCount: 0 };
  }
  if (photos.length === 1) {
    return { orderedIds: [photos[0].id], confidence: 'high', summary: 'Single photo', changedFromImport: false, undatedCount: 0 };
  }

  const byImport = [...photos].sort((a, b) => a.importIndex - b.importIndex);
  const { ranks } = buildCameraRanks(byImport);
  const rankOf = p => ranks.has(p.id) ? ranks.get(p.id) : null;

  const dated = byImport.filter(p => Number.isFinite(p.metadata?.captureTime));
  const distinctTimes = new Set(dated.map(p => p.metadata.captureTime)).size;
  const datedRatio = dated.length / byImport.length;

  const numbered = byImport.filter(p => rankOf(p) !== null);
  const distinctNumbers = new Set(numbered.map(p => rankOf(p))).size;
  const numberedRatio = numbered.length / byImport.length;

  let ordered = null;
  let confidence = 'uncertain';
  let summary = 'Upload order · no capture timestamps';
  const undatedCount = byImport.length - dated.length;

  // Strategy 1: Majority (or at least 2 with distinct timestamps) have EXIF capture times.
  if (dated.length >= 2 && distinctTimes >= 2 && datedRatio >= 0.5) {
    const sortedDated = [...dated].sort((a, b) => {
      const timeDiff = a.metadata.captureTime - b.metadata.captureTime;
      if (timeDiff !== 0) return timeDiff;
      const ra = rankOf(a), rb = rankOf(b);
      if (ra !== null && rb !== null && ra !== rb) return ra - rb;
      return a.importIndex - b.importIndex;
    });

    // Place undated photos without breaking the chronological order of dated photos:
    // 1. If an undated photo has a camera number that fits cleanly with dated camera numbers, place by camera number.
    // 2. Otherwise anchor it immediately after the nearest preceding dated photo from import order.
    const datedIds = new Set(sortedDated.map(p => p.id));
    const undated = byImport.filter(p => !datedIds.has(p.id));
    ordered = [...sortedDated];

    // Check if dated photos' camera numbers are monotonically non-decreasing (so camera numbers are a valid interpolation axis)
    const datedWithNum = sortedDated.filter(p => rankOf(p) !== null);
    const numbersAgreeWithTime = datedWithNum.length >= 2
      && datedWithNum.every((p, i) => i === 0 || rankOf(p) >= rankOf(datedWithNum[i - 1]));

    const anchors = new Map(); // datedPhotoId | '__START__' -> Photo[]
    const cameraInterpolated = [];
    for (const u of undated) {
      const r = rankOf(u);
      if (numbersAgreeWithTime && r !== null) {
        cameraInterpolated.push(u);
        continue;
      }
      // Find nearest preceding dated photo in import order
      let anchorKey = '__START__';
      for (let i = byImport.indexOf(u) - 1; i >= 0; i--) {
        if (datedIds.has(byImport[i].id)) {
          anchorKey = byImport[i].id;
          break;
        }
      }
      if (!anchors.has(anchorKey)) anchors.set(anchorKey, []);
      anchors.get(anchorKey).push(u);
    }

    // Insert camera-interpolated undated photos by camera rank
    for (const u of cameraInterpolated.sort((a, b) => rankOf(a) - rankOf(b))) {
      const r = rankOf(u);
      let insertAt = ordered.length;
      for (let i = 0; i < ordered.length; i++) {
        const curRank = rankOf(ordered[i]);
        if (curRank !== null && curRank > r) {
          insertAt = i;
          break;
        }
      }
      ordered.splice(insertAt, 0, u);
    }

    // Insert remaining anchored undated photos
    if (anchors.size) {
      const finalSeq = [...(anchors.get('__START__') || [])];
      for (const p of ordered) {
        finalSeq.push(p);
        const tail = anchors.get(p.id);
        if (tail) finalSeq.push(...tail);
      }
      ordered = finalSeq;
    }

    confidence = undatedCount === 0 ? 'high' : 'partial';
    summary = undatedCount === 0
      ? 'Capture time order'
      : `Capture time order · ${undatedCount} without timestamp`;
  } else if (numbered.length >= 2 && (distinctNumbers / numbered.length) >= 0.9 && numberedRatio >= 0.7) {
    // Strategy 2: Reliable camera sequence numbers (e.g. EXIF stripped during iOS JPEG conversion).
    const sortedNumbered = [...numbered].sort((a, b) => (rankOf(a) - rankOf(b)) || (a.importIndex - b.importIndex));
    // Verify any partial timestamps don't contradict camera numbers
    const timed = sortedNumbered.filter(p => Number.isFinite(p.metadata?.captureTime));
    const timestampsConsistent = timed.length < 2 || timed.every((p, i) => i === 0 || p.metadata.captureTime >= timed[i - 1].metadata.captureTime);

    if (timestampsConsistent) {
      const numberedIds = new Set(sortedNumbered.map(p => p.id));
      const unnumbered = byImport.filter(p => !numberedIds.has(p.id));
      const anchors = new Map();
      for (const u of unnumbered) {
        let anchorKey = '__START__';
        for (let i = byImport.indexOf(u) - 1; i >= 0; i--) {
          if (numberedIds.has(byImport[i].id)) {
            anchorKey = byImport[i].id;
            break;
          }
        }
        if (!anchors.has(anchorKey)) anchors.set(anchorKey, []);
        anchors.get(anchorKey).push(u);
      }
      ordered = [...(anchors.get('__START__') || [])];
      for (const p of sortedNumbered) {
        ordered.push(p);
        const tail = anchors.get(p.id);
        if (tail) ordered.push(...tail);
      }
      confidence = unnumbered.length === 0 ? 'camera-number' : 'partial';
      summary = unnumbered.length === 0
        ? 'Camera filename order'
        : `Camera filename order · ${unnumbered.length} unnumbered`;
    }
  }

  if (!ordered) {
    ordered = byImport;
    confidence = 'uncertain';
    summary = 'Upload order · capture order unavailable';
  }

  const orderedIds = ordered.map(p => p.id);
  const importIds = byImport.map(p => p.id);
  const changedFromImport = orderedIds.some((id, idx) => id !== importIds[idx]);

  return { orderedIds, confidence, summary, changedFromImport, undatedCount };
}

export function applyOrderMode(batch, mode) {
  const photos = Object.values(batch.originalsById);
  if (!photos.length) {
    batch.orderMode = mode;
    batch.photoOrder = [];
    batch.orderSummary = '';
    return { changed: false };
  }

  const prevOrder = [...batch.photoOrder];
  let nextIds;
  let summary = '';
  let confidence = batch.orderConfidence;

  if (mode === 'capture') {
    const res = computeChronologicalOrder(photos);
    nextIds = res.orderedIds;
    summary = res.summary;
    confidence = res.confidence;
  } else if (mode === 'camera') {
    // Explicit recovery option for existing mixed uploads without device
    // metadata. Never use a global timestamp as a tie breaker here.
    nextIds = [];
    const runs = captureRuns(photos);
    for (const run of runs) {
      const { ranks } = buildCameraRanks(run);
      if (ranks.size !== run.length || new Set(ranks.values()).size !== run.length) return { changed: false };
      nextIds.push(...run.sort((a, b) => ranks.get(a.id) - ranks.get(b.id)).map(p => p.id));
    }
    summary = 'Camera file numbers';
    confidence = 'partial';
  } else if (mode === 'received') {
    nextIds = [...photos].sort((a, b) => a.importIndex - b.importIndex).map(p => p.id);
    summary = 'Upload order';
    confidence = 'high';
  } else if (mode === 'reversed') {
    nextIds = [...batch.photoOrder].reverse();
    summary = 'Reversed order';
    confidence = 'high';
  } else {
    return { changed: false };
  }

  const changed = nextIds.length !== prevOrder.length || nextIds.some((id, i) => id !== prevOrder[i]);
  batch.orderMode = mode;
  batch.photoOrder = nextIds;
  batch.orderSummary = summary;
  batch.orderConfidence = confidence;
  for (let i = 0; i < nextIds.length; i++) {
    const p = batch.originalsById[nextIds[i]];
    if (p) addPhotoTrace(p, 'sort', `${mode} → #${i + 1}`);
  }
  return { changed, summary, confidence };
}
