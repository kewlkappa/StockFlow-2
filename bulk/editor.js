// Complete Visual Bulk Listing Workspace for StockFlow.
// One authoritative BatchState drives Timeline, Overview, Covers, Lightbox,
// Issue Detection, Inventory Allocation, and Listing Handoff.

import {
  MAX_LISTING_PHOTOS,
  addPhotoTrace,
  cleanSkuInput,
  createBatchState,
  createCoverSlot,
  createGarment,
  createId,
  createOriginalPhoto,
  createUndoManager,
  effectiveGarmentSku,
  effectivePhotoSku,
  effectiveRole,
  findGarmentContaining,
  getGarmentBagPhotos,
  getGarmentDistinctBagSkus,
  getGarmentListingPhotos,
  getGarmentPhotos,
  insertBlankCoverSlot,
  insertPhotosAfter,
  isBagPhoto,
  isExcludedFromListing,
  isScreenshotPhoto,
  mergeGarments,
  moveCoverSlot,
  movePhotosToGarment,
  pairsInSkuOrder,
  touchBatch,
  reconcileBatchInvariants,
  removeCoverSlot,
  removeOriginalPhoto,
  replaceCoverSlot,
  replaceOriginalPhoto,
  setGarmentCoverChoice,
  setGarmentCoverConfirmed,
  setGarmentSku,
  setPhotoBagSku,
  setPhotoExcluded,
  setPhotoManualRole,
  splitGarmentAtPhoto,
  swapCoverSlots,
} from './model.js';
import { applyOrderMode, computeChronologicalOrder, extractCameraModel, extractPhotoMetadata } from './ordering.js';
import { analyzeBatchIssues, buildAutomaticGarments, resolveCoverAssignments } from './grouping.js';
import {
  computeFileFingerprint,
  createAssetStore,
  createBatchPersistence,
  createThumbnailDataUrl,
  listSavedBatchEntries,
} from './storage.js';
import { loadSavedBatch } from './migration.js';
import { allocateBatchInventory, getCandidateStockForGarment } from './inventory.js';
import { detectFrontRetakes, scanOriginalPhotos } from './scanner.js';
import { aiCheckAndMatchCovers } from './cover-matcher.js';
import { openPhotoLightbox } from './lightbox.js';

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function formatDateShort(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return 'Saved batch';
  try {
    return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  } catch {
    return 'Saved batch';
  }
}

function formatCaptureShort(ms) {
  if (!Number.isFinite(ms)) return 'No timestamp';
  try {
    return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function openSheet(title) {
  const dialog = document.createElement('dialog');
  dialog.className = 'bk-sheet';
  dialog.innerHTML = `<div class="bk-sheet-head"><strong>${esc(title)}</strong><button type="button" data-sheet-close>Close</button></div><div class="bk-sheet-body"></div>`;
  dialog.querySelector('[data-sheet-close]').onclick = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, body: dialog.querySelector('.bk-sheet-body') };
}

/**
 * Launch Screen: start a new photo batch (covers or originals first),
 * pick an optional wholesale bundle, or resume any saved/legacy batch.
 */
export async function launchBulkListingScreen(host, bundle = null) {
  const bundles = (host.getWholesaleBundles?.() || []).filter(b => b.status === 'Arrived' && !b.deletedAt);
  let selectedBundleId = bundle?.id || null;

  const iconPhoto = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m4 16 5-5 5 5 3-3 4 4"/><circle cx="15" cy="9" r="1.2"/></svg>';
  const iconCover = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h5"/></svg>';

  host.showModal(bundle ? `Bulk listing — ${bundle.name}` : 'Bulk listing', `
    <section id="batchLaunch">
      <div class="bk-launch-hero">
        <h2>New photo batch</h2>
        <p id="pairHelp">Select originals (even from two phones shooting together) and covers in pair order. Review groups and assign covers manually after import.</p>
      </div>
      ${bundles.length ? `
        <div class="bk-bundle-picker">
          <label for="bkBundleSelect">Wholesale bundle</label>
          <select id="bkBundleSelect">
            <option value="">General stock / match by SKU</option>
            ${bundles.map(b => `<option value="${esc(b.id)}" ${b.id === selectedBundleId ? 'selected' : ''}>${esc(b.name)} (${host.getWholesalePieces(b).filter(i => host.isEligibleItem(i)).length} awaiting listing)</option>`).join('')}
          </select>
        </div>` : ''}
      <div class="bk-upload-grid">
        <label class="bk-upload-card">
          <span class="bk-upload-icon">${iconCover}</span>
          <strong id="rollCoverCount">Edited covers</strong>
          <span>Select in garment order (Cover 1 → Pair 1). Optional — you can also add originals first.</span>
          <input aria-label="Edited covers" id="rollCovers" type="file" multiple accept="image/*">
        </label>
        <label class="bk-upload-card">
          <span class="bk-upload-icon">${iconPhoto}</span>
          <strong id="rollOriginalCount">Original photos</strong>
          <span>Include the bag sticker after each pair. Capture times are sorted within each shoot.</span>
          <input aria-label="Original photos" id="rollOriginals" type="file" multiple accept="image/*">
        </label>
      </div>
      <div class="bk-saved-section" id="savedBatchesWrap" hidden>
        <h3>Resume saved batch</h3>
        <div class="bk-saved-list" id="savedBatches"></div>
      </div>
      <div class="bk-launch-footer">
        <button type="button" id="batchStock" class="batch-stock">Choose existing stock manually</button>
      </div>
    </section>
  `);

  const panel = document.getElementById('batchLaunch');
  if (!panel) return;

  const bundleSelect = panel.querySelector('#bkBundleSelect');
  if (bundleSelect) {
    bundleSelect.onchange = () => {
      selectedBundleId = bundleSelect.value || null;
    };
  }

  const stockBtn = panel.querySelector('#batchStock');
  const activeBundleObj = () => selectedBundleId ? bundles.find(b => b.id === selectedBundleId) || bundle : null;
  stockBtn.hidden = !host.hasAnyStockNeedingListing(bundle);
  stockBtn.onclick = () => host.openManualStockSelection(activeBundleObj());

  const startBatch = (options) => {
    if (!panel.isConnected || panel.inert) return;
    panel.inert = true;
    const chosenBundle = options.bundleId !== undefined
      ? (bundles.find(b => b.id === options.bundleId) || null)
      : activeBundleObj();
    host.openPhotoBatchWorkspace({ ...options, bundle: chosenBundle, bundleId: chosenBundle?.id || null }).catch(err => {
      console.error('Could not open bulk workspace:', err);
      panel.inert = false;
      alert('Could not open the batch. Please try again.');
    });
  };

  panel.querySelector('#rollCovers').onchange = e => {
    const files = [...(e.target.files || [])];
    if (files.length) startBatch({ initialFiles: files, initialEdited: true });
  };
  panel.querySelector('#rollOriginals').onchange = e => {
    const files = [...(e.target.files || [])];
    if (files.length) startBatch({ initialFiles: files, initialEdited: false });
  };

  // Load saved & recoverable legacy batches
  const savedWrap = panel.querySelector('#savedBatchesWrap');
  const savedList = panel.querySelector('#savedBatches');
  try {
    const entries = await listSavedBatchEntries(bundle ? bundle.id : undefined);
    if (!panel.isConnected) return;
    if (entries.length) {
      savedWrap.hidden = false;
      for (const entry of entries) {
        const bName = entry.bundleId ? bundles.find(b => b.id === entry.bundleId)?.name : '';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bk-resume-btn batch-resume';
        btn.dataset.resumeKey = entry.key;
        const isLegacy = entry.kind !== 'v2';
        btn.innerHTML = `
          <div>
            <strong>Resume ${esc(formatDateShort(entry.updatedAt))} · ${entry.originalCount} originals · ${entry.coverCount} covers</strong>
            <small>${[bName || 'General stock', entry.garmentCount ? `${entry.garmentCount} pairs` : '', isLegacy ? 'Recoverable earlier batch' : ''].filter(Boolean).join(' · ')}</small>
          </div>
          ${isLegacy ? '<span class="bk-resume-badge">Recover</span>' : '<span aria-hidden="true" style="font-size:20px;color:var(--bk-muted)">›</span>'}
        `;
        btn.onclick = () => startBatch({ sessionKey: entry.key, bundleId: entry.bundleId });
        savedList.append(btn);
      }
    }
  } catch {
    savedWrap.hidden = false;
    savedList.innerHTML = '<p style="font-size:13px;color:var(--bk-muted);margin:0">Saved batches unavailable. Check browser storage.</p>';
  }
}

/**
 * Main Visual Photo Batch Editor Workspace.
 */
export async function mountBulkWorkspace({
  host,
  bundle = null,
  sessionKey = null,
  initialFiles = null,
  initialEdited = false,
  onBackToLaunch,
  onApplyBatch, // async ({ batch, assetStore, allocations, coverAssignments, mode: 'draft' | 'ebay' }) => boolean
}) {
  const assetStore = createAssetStore();
  const undo = createUndoManager();
  let batch = createBatchState({ bundleId: bundle?.id || null });

  // UI view state (derived views never diverge from `batch`)
  let activeTab = 'timeline'; // 'timeline' | 'overview' | 'covers'
  let selectedPhotoId = null;
  let multiSelectMode = false;
  const multiSelectedIds = new Set();
  let overflowOpen = false;
  let scanning = false;
  let checkingCovers = false;
  let importing = false;
  let applying = false;
  let showConfirmedCovers = false;
  let coverCheckError = '';
  let suppressNextCoverZoom = false;
  let scanBanner = null; // { phase, done, total, message }
  let scanError = '';
  let saveState = { status: 'empty', text: '' };
  let lastIssueKey = null;
  let sessionToken = 0;

  host.showModal(bundle ? `Photo batch — ${bundle.name}` : 'Photo batch', `
    <section id="bulkWorkspace" data-tab="timeline">
      <div class="bk-toolbar" role="toolbar" aria-label="Batch controls">
        <div class="bk-segmented" role="tablist" aria-label="Workspace view">
          <button type="button" role="tab" data-tab-btn="timeline" aria-selected="true">Timeline</button>
          <button type="button" role="tab" data-tab-btn="overview" aria-selected="false">Overview</button>
          <button type="button" role="tab" data-tab-btn="covers" aria-selected="false">Covers</button>
        </div>
        <div class="bk-toolbar-stats" id="bkStats"></div>
        <div class="bk-uploads">
          <label class="bk-file-btn">+ Add originals<input type="file" id="bkAddOriginals" multiple accept="image/*"></label>
          <label class="bk-file-btn">+ Add covers<input type="file" id="bkAddCovers" multiple accept="image/*"></label>
        </div>
        <div class="bk-toolbar-actions">
          <button type="button" class="bk-issue-pill" id="bkIssuePill" hidden></button>
          <button type="button" class="bk-tool-btn" id="bkOrderBtn" title="Change original photo order">Capture order ▾</button>
          <button type="button" class="bk-tool-btn" id="bkSelectBtn" aria-pressed="false">Select</button>
          <button type="button" class="bk-tool-btn" id="bkUndoBtn" disabled aria-label="Undo">Undo</button>
          <button type="button" class="bk-tool-btn" id="bkRedoBtn" disabled aria-label="Redo">Redo</button>
          <button type="button" class="bk-tool-btn" id="bkMoreBtn" aria-expanded="false" aria-label="More batch options">⋯</button>
        </div>
      </div>

      <div class="bk-overflow-menu" id="bkOverflow" hidden>
        <button type="button" id="bkBundleStock">Bundle stock…</button>
        <button type="button" id="bkPickBundle">Wholesale bundle…</button>
        <button type="button" id="bkRescanBtn">Rescan with AI</button>
        <button type="button" id="bkRebuildBtn">Rebuild auto groups</button>
        <button type="button" id="bkResetGroupsBtn">Reset to 1 group</button>
        <button type="button" id="bkSaveCloseBtn">Save &amp; close</button>
        <button type="button" id="bkNewBatchBtn">Switch batch</button>
        <button type="button" id="bkDiscardBtn" class="is-danger">Discard batch</button>
      </div>

      <div class="bk-progress-strip" id="bkProgress" hidden role="status">
        <span id="bkProgressText"></span>
        <progress id="bkProgressBar" value="0" max="100"></progress>
      </div>

      <div class="bk-toast" id="bkToast" role="status" hidden>Cover positions changed <button type="button" id="bkUndoShift">Undo</button></div>
      <div class="bk-banners" id="bkBanners"></div>

      <div class="bk-main">
        <div class="bk-scroll" id="bkCanvas"></div>
        <aside class="bk-inspector" id="bkInspector" hidden aria-label="Selected photo actions"></aside>
      </div>

      <div class="bk-multi-bar" id="bkMultiBar" hidden>
        <strong id="bkMultiCount">0 selected</strong>
        <div class="bk-multi-actions">
          <button type="button" class="bk-tool-btn" id="bkMultiRange">Select range</button>
          <button type="button" class="bk-tool-btn primary" id="bkMultiMove">Move to…</button>
          <button type="button" class="bk-tool-btn" id="bkMultiExclude">Exclude</button>
          <button type="button" class="bk-tool-btn" id="bkMultiInclude">Include</button>
          <button type="button" class="bk-tool-btn" id="bkMultiCancel">Done</button>
        </div>
      </div>

      <footer class="bk-footer">
        <div class="bk-footer-meta">
          <div id="bkSaveStatus" role="status"></div>
          <div id="bkFooterSummary"></div>
        </div>
        <div class="bk-footer-actions" id="bkFooterActions"></div>
      </footer>

      <input type="file" id="bkHiddenInsertInput" multiple accept="image/*" hidden>
      <input type="file" id="bkHiddenReplaceOrigInput" accept="image/*" hidden>
      <input type="file" id="bkHiddenReplaceCoverInput" accept="image/*" hidden>
    </section>
  `);

  const root = document.getElementById('bulkWorkspace');
  const isActive = () => Boolean(root && root.isConnected && document.getElementById('modalback')?.classList.contains('show'));
  const el = id => root.querySelector('#' + id);

  let persistence = createBatchPersistence(batch, assetStore, (status, text) => {
    saveState = { status, text };
    renderSaveStatus();
  }, { getProtectedAssetKeys: () => undo.getReferencedAssetKeys() });

  // Allow StockFlow modal close guard to know whether there is unsaved/in-flight work
  root.hasSelection = () => Boolean(importing || scanning || checkingCovers || applying || saveState.status === 'saving' || saveState.status === 'error');

  const dragListenerAbort = new AbortController();

  function cleanup() {
    sessionToken++;
    clearTimeout(toastTimer);
    dragListenerAbort.abort();
    document.querySelectorAll('.bk-drag-ghost').forEach(node => node.remove());
    assetStore.releaseAllUrls();
  }
  host.registerCleanup?.(cleanup);

  function renderSaveStatus() {
    if (!isActive()) return;
    const node = el('bkSaveStatus');
    if (!node) return;
    if (!saveState.text) {
      node.innerHTML = '';
      return;
    }
    const dotClass = saveState.status === 'saving' ? 'is-saving' : saveState.status === 'error' ? 'is-error' : '';
    node.innerHTML = `<span class="bk-save-dot ${dotClass}" aria-hidden="true"></span>${esc(saveState.text)}`;
  }

  let toastTimer;
  const coverOwners = () => {
    const { bySlotId } = resolveCoverAssignments(batch);
    return batch.coverSlots.map(slot => bySlotId.get(slot.id)?.garment.id);
  };

  function commitMutation(label, mutator, { skipUndo = false, saveNow = true } = {}) {
    el('bkToast').hidden = true;
    const before = coverOwners();
    const count = batch.garments.length;
    const firstPhotos = batch.garments.map(g => g.photoIds[0]);
    if (!skipUndo) undo.record(batch, label);
    const version = batch.editVersion;
    mutator();
    if (batch.editVersion === version) batch.editVersion++;
    if ((count !== batch.garments.length || batch.garments.some((g, i) => g.photoIds[0] !== firstPhotos[i])) && coverOwners().some((owner, i) => owner !== before[i])) {
      clearTimeout(toastTimer);
      el('bkToast').hidden = false;
      toastTimer = setTimeout(() => { el('bkToast').hidden = true; }, 6500);
    }
    if (saveNow) persistence.save();
    render();
  }

  // ==================== FILE IMPORT ====================

  async function readImage(file, original = true) {
    const [thumbnail, hash, metadata] = await Promise.allSettled([
      createThumbnailDataUrl(file),
      computeFileFingerprint(file),
      original ? extractPhotoMetadata(file) : {},
    ]);
    const thumb = thumbnail.value;
    const meta = metadata.value || {};
    if (thumb) Object.assign(meta, { width: thumb.width, height: thumb.height });
    return { thumb, meta, fingerprint: hash.value || null };
  }

  async function importOriginalFiles(files, { insertAfterId = null, targetGarmentId = null } = {}) {
    if (!files?.length || !isActive()) return;
    if (importing) { alert('Photos are still being added. Please wait until that finishes.'); return; }
    if (scanning || applying) { alert('Wait for the current scan or handoff to finish before adding originals.'); return; }
    const token = ++sessionToken;
    el('bkToast').hidden = true;
    const inserting = Boolean(insertAfterId || targetGarmentId);
    const start = batch.photoOrder.length;
    const preserveManualPrefix = start > 0 && (batch.manualStructureDirty || batch.orderMode !== 'capture');
    // Only deduplicate follow-up uploads. Initial selections and all cover slots retain multiplicity.
    const seen = new Set(Object.values(batch.originalsById)
      .filter(p => !p.importError && p.fingerprint).map(p => p.fingerprint));
    let skipped = 0;
    importing = true;
    scanError = '';
    const batchId = createId('imp-');
    const baseImportIndex = Object.values(batch.originalsById).reduce((m, p) => Math.max(m, p.importIndex + 1), 0);
    const created = [];
    let failedCount = 0;

    render();
    try {
      for (let i = 0; i < files.length; i++) {
        if (!isActive() || token !== sessionToken) return;
        const file = files[i];
        scanBanner = {
          phase: 'import',
          done: i,
          total: files.length,
          message: `Importing original ${i + 1} of ${files.length}…`,
        };
        renderProgress();

        const photoId = createId('orig-');
        const assetKey = `bulk-asset:${photoId}`;
        const { thumb, meta, fingerprint } = await readImage(file);
        if (!isActive() || token !== sessionToken) return;
        if (start && fingerprint && seen.has(fingerprint)) {
          skipped++;
          continue;
        }
        if (fingerprint) seen.add(fingerprint);
        if (thumb) assetStore.set(assetKey, { file, src: thumb.src });
        else failedCount++;
        const photo = createOriginalPhoto({
          id: photoId, assetKey, filename: file.name, mimeType: file.type, size: file.size,
          importIndex: baseImportIndex + i, importBatchId: batchId, fingerprint, metadata: meta,
          importError: thumb ? null : 'Could not read image file. Tap to replace or remove.',
        });
        addPhotoTrace(photo, thumb ? 'import' : 'import-error', thumb
          ? `Picked #${baseImportIndex + i + 1}${meta.captureTime ? ' · EXIF time' : ' · no EXIF'}`
          : 'Image decode failed');
        if (!created.length && start) undo.record(batch, 'Add originals');
        created.push(photo);

        // Checkpoint the entire new region, including earlier chunks of this upload.
        if (!inserting && i + 1 < files.length && created.length % 24 === 0) {
          await checkpoint();
          if (isActive()) render();
        }
      }

      if (!isActive() || token !== sessionToken) return;
      if (skipped) {
        batch.warnings.push({ code: batchId, message: `Skipped ${skipped} duplicate original photo${skipped === 1 ? '' : 's'}.` });
      }
      if (!created.length) return;
      if (failedCount > 0) {
        batch.warnings.push({
          code: 'import-failed-' + Date.now(),
          message: `${failedCount} original photo${failedCount === 1 ? '' : 's'} could not be decoded and ${failedCount === 1 ? 'was' : 'were'} kept as visible placeholders so you can replace them.`,
        });
      }
      await checkpoint();
    } finally {
      importing = false;
      scanBanner = null;
      if (isActive()) render();
    }

    async function checkpoint() {
      if (inserting) {
        insertPhotosAfter(batch, insertAfterId, created, targetGarmentId);
      } else {
        for (const photo of created) batch.originalsById[photo.id] = photo;
        if (!preserveManualPrefix) {
          applyOrderMode(batch, 'capture');
          delete batch.pendingAppend;
          buildAutomaticGarments(batch, 0);
        } else {
          const ids = batch.orderMode === 'received'
            ? created.map(p => p.id)
            : computeChronologicalOrder(created).orderedIds;
          batch.photoOrder.splice(start, batch.photoOrder.length - start, ...ids);
          batch.orderSummary = 'Originals appended in separate uploads';
          batch.pendingAppend = { start, version: batch.editVersion + 1 };
          buildAutomaticGarments(batch, start);
        }
        batch.editVersion++;
        batch.updatedAt = Date.now();
      }
      await persistence.save();
    }

    if (isActive() && token === sessionToken) {
      let targetPhotoIds = null;
      if (inserting || start > 0) {
        const createdSet = new Set(created.map(p => p.id));
        targetPhotoIds = batch.photoOrder.filter(id => createdSet.has(id));
      }
      render();
    }
  }

  async function importCoverFiles(files, { replaceIndex = null } = {}) {
    if (!files?.length || !isActive()) return;
    if (importing || applying) { alert('Please wait for the current operation to finish.'); return; }
    if (scanning) { alert('Wait for the original photo scan to finish before adding covers.'); return; }
    importing = true;
    const baseIdx = batch.coverSlots.length;
    const newSlots = [];
    let failedCount = 0;

    render();
    try {
      for (let i = 0; i < files.length; i++) {
        if (!isActive()) return;
        const file = files[i];
        scanBanner = {
          phase: 'import-covers',
          done: i,
          total: files.length,
          message: `Adding cover ${i + 1} of ${files.length}…`,
        };
        renderProgress();
        const slotId = createId('cov-');
        const assetKey = `bulk-asset:${slotId}`;
        const { thumb, fingerprint } = await readImage(file, false);
        if (thumb) {
          assetStore.set(assetKey, { file, src: thumb.src });
          newSlots.push(createCoverSlot({
            id: slotId,
            assetKey,
            filename: file.name,
            importIndex: replaceIndex !== null ? replaceIndex : baseIdx + i,
            fingerprint,
            status: 'ready',
          }));
        } else {
          failedCount++;
          // CRITICAL: Never drop a failed cover! Preserve its exact position so subsequent covers NEVER shift.
          newSlots.push(createCoverSlot({
            id: slotId,
            assetKey: null,
            filename: file.name,
            importIndex: replaceIndex !== null ? replaceIndex : baseIdx + i,
            fingerprint,
            status: 'failed',
            error: 'Could not read cover image. Export as JPEG and tap Replace.',
          }));
        }
      }

      if (!isActive()) return;
      if (replaceIndex !== null && newSlots[0]) {
        commitMutation(`Replace Cover ${replaceIndex + 1}`, () => {
          replaceCoverSlot(batch, replaceIndex, newSlots[0]);
        });
      } else if (newSlots.length) {
        commitMutation(`Add ${newSlots.length} cover${newSlots.length === 1 ? '' : 's'}`, () => {
          batch.coverSlots.push(...newSlots);
          batch.editVersion++;
          batch.updatedAt = Date.now();
        });
      }
      if (failedCount > 0) {
        batch.warnings.push({
          code: 'cover-failed-' + Date.now(),
          message: `${failedCount} cover${failedCount === 1 ? '' : 's'} could not be read. Position kept intact so later covers did not shift — replace ${failedCount === 1 ? 'it' : 'them'} in the Covers tab.`,
        });
        render();
      }
    } finally {
      importing = false;
      scanBanner = null;
      if (isActive()) render();
    }
  }

  // ==================== AI SCANNING (ORIGINALS ONLY) ====================

  async function runScan({ forceRescan = false, targetPhotoIds = null } = {}) {
    if (scanning || importing || !batch.photoOrder.length || !isActive()) return;
    const token = ++sessionToken;
    const startEditVersion = batch.editVersion;
    const start = batch.pendingAppend?.version === startEditVersion ? batch.pendingAppend.start : 0;
    if (start && !forceRescan) targetPhotoIds = batch.photoOrder.slice(start);
    const regroup = () => {
      if ((start || !batch.manualStructureDirty) && batch.editVersion === startEditVersion) {
        buildAutomaticGarments(batch, start);
      }
    };
    scanning = true;
    scanBanner = { phase: 'scan', done: 0, total: batch.photoOrder.length, message: 'Checking saved scans…' };
    scanError = '';
    render();

    try {
      const outcome = await scanOriginalPhotos(batch, assetStore, {
        prepareImageWithLimit: host.prepareImageWithLimit,
        readFunctionJson: host.readFunctionJson,
        isActive: () => isActive() && token === sessionToken,
        forceRescan,
        targetPhotoIds,
        onProgress: info => {
          scanBanner = info;
          renderProgress();
        },
        onChunkSaved: async () => {
          regroup();
          await persistence.save();
          if (isActive()) render();
        },
      });

      if (!isActive() || token !== sessionToken || outcome.cancelled) return;

      if (outcome.failed) {
        scanError = outcome.error;
      }

      regroup();
      if (!outcome.failed) delete batch.pendingAppend;
      await persistence.save();
    } finally {
      scanning = false;
      scanBanner = null;
      if (isActive()) render();
    }
  }

  // ==================== HELPER ACTIONS ====================

  function currentAllocations() {
    const result = allocateBatchInventory(batch, host.getInventoryHost(batch.bundleId));
    // Make automatic piece choices sticky (outside render, without counting as a user edit).
    for (const garment of batch.garments) {
      const a = result.allocations?.get?.(garment.id);
      if (garment.stockLink?.mode === 'auto' && !scanning && !importing) {
        garment.stockLink.autoPieceId = a?.suggestedAutoPieceId || null;
      }
    }
    return result;
  }

  function orderPairsBySku() {
    const sorted = pairsInSkuOrder(batch);
    if (!sorted || scanning || importing || applying) return;
    const sequence = sorted.map(g => effectiveGarmentSku(batch, g) || '—').join(' · ');
    if (!confirm(`Move whole pairs into this SKU order?\n${sequence}\n\nCovers stay in place. Only continue if this matches the order of your covers.`)) return;
    commitMutation('Order pairs by SKU', () => {
      batch.garments = sorted;
      batch.photoOrder = sorted.flatMap(g => g.photoIds);
      batch.orderMode = 'custom';
      batch.orderSummary = 'Pairs in SKU order';
      touchBatch(batch);
    });
    if (batch.coverSlots.length) { activeTab = 'covers'; render(); }
  }

  async function backfillCameraModels() {
    const missing = Object.values(batch.originalsById).filter(p =>
      p && !p.importError && p.assetKey && !p.metadata?.cameraModel && !p.metadata?.deviceChecked);
    if (!missing.length) return false;
    let found = false;
    for (const p of missing) {
      const file = assetStore.file(p.assetKey);
      if (!file) continue;
      const model = await extractCameraModel(file);
      if (model) {
        p.metadata.cameraModel = model;
        found = true;
      }
      p.metadata.deviceChecked = true;
    }
    return found;
  }

  function openOrderSheet() {
    const { dialog, body } = openSheet('Original photo order');
    const modes = [
      { id: 'capture', title: 'Capture order', desc: 'Sort each phone chronologically and align pairs across simultaneous phones.' },
      { id: 'received', title: 'Upload order', desc: 'Exact order supplied by the browser file picker.' },
      { id: 'reversed', title: 'Reverse current order', desc: 'Flip the sequence of original photos end-to-end.' },
    ];
    const numbered = Object.values(batch.originalsById).map(p => p.metadata?.cameraNumber);
    if (numbered.every(Number.isFinite) && new Set(numbered).size === numbered.length) {
      modes.push({ id: 'camera', title: 'Camera file numbers', desc: 'For mixed shoots with separate IMG number ranges. Ignores capture times.' });
    }
    body.innerHTML = `<p style="font-size:13px;color:var(--pf-muted);margin:0 0 12px">Changing photo order rebuilds groups and may change manual splits. Covers stay in place. Use Undo to restore your previous groups.</p><div class="bk-sheet-list"></div>`;
    const list = body.querySelector('.bk-sheet-list');
    if (pairsInSkuOrder(batch)?.some((g, i) => g !== batch.garments[i])) {
      const order = document.createElement('button');
      order.type = 'button';
      order.textContent = 'Order whole pairs by SKU';
      order.onclick = () => { dialog.close(); orderPairsBySku(); };
      list.append(order);
    }
    for (const m of modes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `<div><strong>${esc(m.title)}</strong><div style="font-size:12px;color:var(--pf-muted)">${esc(m.desc)}</div></div>${batch.orderMode === m.id ? '<span style="color:var(--pf-accent);font-weight:700">Active</span>' : ''}`;
      btn.onclick = async () => {
        dialog.close();
        if (m.id === 'capture') await backfillCameraModels();
        if (!isActive()) return;
        commitMutation(`Sort originals: ${m.title}`, () => {
          applyOrderMode(batch, m.id);
          buildAutomaticGarments(batch);
          // Dismiss legacy-order warning if present
          batch.warnings = (batch.warnings || []).filter(w => w.code !== 'legacy-order-mismatch');
        });
      };
      list.append(btn);
    }
  }

  function openMoveSheet(photoIds) {
    const count = photoIds.length;
    const { dialog, body } = openSheet(`Move ${count} photo${count === 1 ? '' : 's'} to…`);
    const list = document.createElement('div');
    list.className = 'bk-sheet-list';

    const addOption = (label, sub, targetId, position = 'before-bags') => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `<div><strong>${esc(label)}</strong>${sub ? `<div style="font-size:12px;color:var(--pf-muted)">${esc(sub)}</div>` : ''}</div><span>›</span>`;
      btn.onclick = () => {
        dialog.close();
        commitMutation(`Move ${count} photo${count === 1 ? '' : 's'}`, () => {
          movePhotosToGarment(batch, photoIds, targetId, position);
        });
        multiSelectedIds.clear();
        multiSelectMode = false;
        selectedPhotoId = null;
        render();
      };
      list.append(btn);
    };

    addOption('+ Start new pair at the beginning', 'Creates Pair 1 with these photos', '__NEW_AT_START__');
    batch.garments.forEach((g, idx) => {
      const sku = effectiveGarmentSku(batch, g);
      const photosCount = g.photoIds.length;
      addOption(
        `Pair ${idx + 1}${sku ? ` · SKU ${sku}` : ' · No SKU'}`,
        `${photosCount} photo${photosCount === 1 ? '' : 's'} · inserts before bag sticker`,
        g.id,
        'before-bags'
      );
      addOption(
        `+ New pair right after Pair ${idx + 1}`,
        'Places these photos as a separate garment here',
        `__NEW_AFTER__:${g.id}`
      );
    });
    body.append(list);
  }

  function openBundleStock() {
    const { pieceStates, proposals, outstanding, activeBundle } = currentAllocations();
    if (!activeBundle) return;
    const { dialog, body } = openSheet(`Bundle stock · ${activeBundle.name}`);
    const cost = item => item?.buyCost == null || item.buyCost === '' ? 'Cost unknown' : host.money(item.buyCost);
    const linked = pieceStates.filter(s => s.pair);
    const review = pieceStates.filter(s => !s.pair && s.reviewable);
    const other = pieceStates.filter(s => !s.pair && !s.reviewable);
    const summary = document.createElement('p');
    summary.textContent = `${linked.length} of ${pieceStates.length} pieces linked · ${outstanding.length} ${outstanding.length === 1 ? 'pair needs' : 'pairs need'} stock`;
    body.append(summary);

    function showPieces(title, states) {
      if (!states.length) return;
      const list = document.createElement('div');
      list.className = 'bk-sheet-list bk-stock-section';
      const heading = document.createElement('strong');
      heading.textContent = title;
      list.append(heading);
      for (const state of states) {
        const { item, pair, reason } = state;
        const row = document.createElement('div');
        const detail = pair ? `Pair ${pair.number} · SKU ${pair.sku}` : reason;
        row.textContent = `${item?.name || 'Piece ' + (pieceStates.indexOf(state) + 1)} · ${cost(item)} · ${detail}`;
        list.append(row);
      }
      body.append(list);
    }

    showPieces('Unlinked pieces to check', other);
    if (review.length && outstanding.length) {
      const invHost = host.getInventoryHost(batch.bundleId);
      const panel = document.createElement('div');
      panel.className = 'bk-sheet-list bk-stock-section';
      const note = document.createElement('div');
      note.textContent = 'These pieces have no SKU. Suggestions follow pair order. Check each link before continuing. Saved work will only be replaced with your confirmation.';
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'primary';
      const remaining = document.createElement('div');
      remaining.setAttribute('aria-live', 'polite');
      panel.append(note, remaining);
      const choices = [];
      const refresh = () => {
        const selected = new Set(choices.map(c => c.select.value).filter(Boolean));
        link.disabled = selected.size === 0;
        link.textContent = selected.size === 1 ? 'Link 1 existing piece' : `Link ${selected.size} existing pieces`;
        const unmatched = outstanding.filter(p => !selected.has(p.garment.id));
        remaining.textContent = unmatched.length ? 'Still needs stock after linking — ' +
          unmatched.map(p => `Pair ${p.number} · SKU ${p.sku}`).join(', ') : '';
        remaining.hidden = !unmatched.length;
        for (const { select, label, item, reason, target } of choices) {
          const pair = outstanding.find(p => p.garment.id === select.value);
          label.textContent = `${item.name} · ${cost(item)} · ${reason}` +
            (pair ? ` → Pair ${pair.number} · SKU ${pair.sku}` : '');
          const first = pair && getGarmentListingPhotos(batch, pair.garment)[0];
          const src = first?.assetKey && assetStore.thumbSrc(first.assetKey);
          target.hidden = !src;
          if (src) target.src = src;
        }
      };
      for (const { item, reason } of review) {
        const row = document.createElement('div');
        row.className = 'bk-stock-link';
        const label = document.createElement('strong');
        const select = document.createElement('select');
        select.dataset.customSelect = 'native';
        select.setAttribute('aria-label', `Pair for ${item.name}`);
        select.add(new Option('Leave unlinked', ''));
        for (const { garment, number, sku } of outstanding) {
          select.add(new Option(`Pair ${number} · SKU ${sku}`, garment.id));
        }
        select.value = proposals.find(p => p.item === item)?.garment.id || '';
        const target = document.createElement('img');
        target.alt = 'New pair';
        const work = invHost.getDeviceWork?.(item.id);
        row.append(label);
        if (work?.photoCount || work?.hasDraft) {
          const info = document.createElement('span');
          info.textContent = `${work.photoCount} saved ${work.photoCount === 1 ? 'photo' : 'photos'}${work.hasDraft ? ' · Draft' : ''}`;
          row.append(info);
          if (work.firstPhoto) {
            const saved = document.createElement('img');
            saved.alt = 'Saved photo';
            saved.hidden = true;
            row.append(saved);
            createThumbnailDataUrl(work.firstPhoto, 120).then(({ src }) => {
              if (dialog.open) { saved.src = src; saved.hidden = false; }
            }).catch(() => { info.textContent += ' · Photo unavailable'; });
          }
        }
        row.append(select, target);
        const choice = { select, label, item, reason, target, previous: select.value };
        choices.push(choice);
        select.onchange = () => {
          const otherChoice = select.value && choices.find(c => c !== choice && c.select.value === select.value);
          if (otherChoice) {
            otherChoice.select.value = choice.previous;
            otherChoice.previous = choice.previous;
          }
          choice.previous = select.value;
          refresh();
        };
        panel.append(row);
      }
      panel.append(link);
      refresh();
      link.onclick = () => {
        const fresh = currentAllocations();
        const picked = choices.filter(c => c.select.value);
        const links = [];
        for (const { item, reason, select } of picked) {
          const pair = outstanding.find(p => p.garment.id === select.value);
          if (!pair || fresh.activeBundle?.id !== activeBundle.id ||
              !fresh.pieceStates.some(s => s.item === item && s.reviewable && !s.pair && s.reason === reason) ||
              !fresh.outstanding.some(p => p.garment === pair.garment && p.sku === pair.sku) ||
              links.some(l => l.garment === pair.garment)) {
            dialog.close();
            render();
            alert('Stock changed. Review the available pieces again.');
            return;
          }
          links.push({ item, garment: pair.garment });
        }
        if (!links.length) return;
        dialog.close();
        commitMutation('Link reviewed bundle pieces', () => {
          for (const { garment, item } of links) {
            garment.stockLink = { mode: 'linked', itemId: item.id, autoPieceId: null };
          }
        });
        if (links.length < outstanding.length) openBundleStock();
      };
      body.append(panel);
    } else {
      showPieces('Pieces with saved work or details', review);
    }
    const list = document.createElement('div');
    list.className = 'bk-sheet-list';
    for (const { garment, number, sku } of outstanding) {
      const choose = document.createElement('button');
      choose.type = 'button';
      choose.textContent = `Choose for Pair ${number} · SKU ${sku}`;
      choose.onclick = () => { dialog.close(); openStockLinkSheet(garment.id); };
      list.append(choose);
    }
    body.append(list);
    showPieces('Already linked', linked);
  }

  function openStockLinkSheet(garmentId) {
    const garment = batch.garments.find(g => g.id === garmentId);
    if (!garment) return;
    const gIdx = batch.garments.indexOf(garment);
    const sku = effectiveGarmentSku(batch, garment);
    const invHost = host.getInventoryHost(batch.bundleId);
    const { reservedItemIds, allocations } = allocateBatchInventory(batch, invHost);
    const currentAlloc = allocations.get(garment.id);
    if (currentAlloc?.checkSticker) {
      jumpToIssue({ type: 'stock-conflict', garmentId, checkSticker: true });
      return;
    }
    if (currentAlloc?.item) reservedItemIds.delete(currentAlloc.item.id);
    const { exactOwners, candidates, canCreateNew } = getCandidateStockForGarment(batch, garment, invHost, reservedItemIds);

    const { dialog, body } = openSheet(`Stock for Pair ${gIdx + 1}${sku ? ` · SKU ${sku}` : ''}`);
    if (exactOwners.length) {
      body.insertAdjacentHTML('beforeend', '<p style="font-size:13px;color:var(--pf-muted);margin:0 0 10px">This SKU already belongs to an existing stock record.</p>');
    }
    const list = document.createElement('div');
    list.className = 'bk-sheet-list';

    if (garment.stockLink?.mode !== 'auto') {
      const autoBtn = document.createElement('button');
      autoBtn.type = 'button';
      autoBtn.innerHTML = '<div><strong>Automatic allocation</strong><div style="font-size:12px;color:var(--pf-muted)">Match by SKU or use a blank bundle piece</div></div>';
      autoBtn.onclick = () => {
        dialog.close();
        commitMutation('Reset stock link to automatic', () => {
          garment.stockLink = { mode: 'auto', itemId: null, autoPieceId: garment.stockLink?.autoPieceId || null };
        });
      };
      list.append(autoBtn);
    }

    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Search stock by name or SKU';
    search.setAttribute('aria-label', search.placeholder);
    const rows = [];
    const empty = document.createElement('p');
    empty.textContent = 'No matching stock';
    search.oninput = () => {
      const query = search.value.trim().toLowerCase();
      for (const { btn, text } of rows) btn.hidden = !text.includes(query);
      empty.hidden = rows.some(row => !row.btn.hidden);
    };
    body.append(search, empty);
    for (const item of candidates) {
      const costText = item.buyCost === null || item.buyCost === undefined || item.buyCost === '' ? 'Cost unknown' : host.money(item.buyCost);
      const itemSku = invHost.getStockSku(item);
      const isCurrent = currentAlloc?.item?.id === item.id;
      const btn = document.createElement('button');
      rows.push({ btn, text: [item.name, itemSku, item.sku].join(' ').toLowerCase() });
      btn.type = 'button';
      btn.innerHTML = `<div><strong>${esc(item.name)}</strong><div style="font-size:12px;color:var(--pf-muted)">${[itemSku ? 'SKU ' + itemSku : '', costText, invHost.hasPriorWork(item) ? 'Has saved work' : ''].filter(Boolean).join(' · ')}</div></div>${isCurrent ? '<span style="color:var(--pf-accent);font-weight:700">Selected</span>' : ''}`;
      btn.onclick = () => {
        dialog.close();
        commitMutation(`Link stock ${item.name}`, () => {
          garment.stockLink = { mode: 'linked', itemId: item.id, autoPieceId: null };
        });
      };
      list.append(btn);
    }

    search.oninput();
    if (canCreateNew) {
      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.innerHTML = '<div><strong>+ Create new standalone stock item</strong><div style="font-size:12px;color:var(--pf-muted)">Purchase cost stays blank. Wholesale bundle totals stay unchanged.</div></div>';
      newBtn.onclick = () => {
        dialog.close();
        commitMutation('Set garment to create new stock', () => {
          garment.stockLink = { mode: 'new', itemId: null, autoPieceId: null };
        });
      };
      list.append(newBtn);
    }
    body.append(list);
  }

  function openGarmentCoverSheet(garmentId) {
    const garment = batch.garments.find(g => g.id === garmentId);
    if (!garment) return;
    const gIdx = batch.garments.indexOf(garment);
    const { byGarmentId } = resolveCoverAssignments(batch);
    const current = byGarmentId.get(garment.id);

    const { dialog, body } = openSheet(`Cover for Pair ${gIdx + 1}`);
    const list = document.createElement('div');
    list.className = 'bk-sheet-list';

    const addChoice = (label, sub, thumbSrc, onClick, active = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `<div style="display:flex;align-items:center;gap:10px">${thumbSrc ? `<img src="${thumbSrc}" alt="" style="width:40px;height:52px;object-fit:cover;border-radius:6px">` : ''}<div><strong>${esc(label)}</strong>${sub ? `<div style="font-size:12px;color:var(--pf-muted)">${esc(sub)}</div>` : ''}</div></div>${active ? '<span style="color:var(--pf-accent);font-weight:700">Active</span>' : ''}`;
      btn.onclick = () => { dialog.close(); onClick(); };
      list.append(btn);
    };

    addChoice(
      `Positional cover (Cover ${gIdx + 1})`,
      batch.coverSlots[gIdx] ? batch.coverSlots[gIdx].filename : 'No cover at this position',
      batch.coverSlots[gIdx]?.assetKey ? assetStore.thumbSrc(batch.coverSlots[gIdx].assetKey) : '',
      () => commitMutation('Use positional cover', () => setGarmentCoverChoice(batch, garment.id, { mode: 'positional' })),
      garment.coverMode === 'positional'
    );

    const firstListing = getGarmentListingPhotos(batch, garment)[0];
    addChoice(
      'Use original front photo',
      'Keeps subsequent covers in their positions',
      firstListing?.assetKey ? assetStore.thumbSrc(firstListing.assetKey) : '',
      () => commitMutation('Use original front instead of cover', () => setGarmentCoverChoice(batch, garment.id, { mode: 'original' })),
      garment.coverMode === 'original'
    );

    if (batch.coverSlots.length && gIdx <= batch.coverSlots.length) {
      addChoice(
        `Insert blank cover slot at position ${gIdx + 1}`,
        'No cover for this pair — shifts Cover ' + (gIdx + 1) + ' onward down by 1',
        '',
        () => commitMutation('Insert blank cover slot', () => insertBlankCoverSlot(batch, gIdx))
      );
    }

    batch.coverSlots.forEach((slot, sIdx) => {
      if (slot.status !== 'ready') return;
      const thumb = assetStore.thumbSrc(slot.assetKey);
      addChoice(
        `Cover ${sIdx + 1}`,
        slot.filename + (sIdx === gIdx ? ' · Current position' : gIdx >= batch.coverSlots.length ? ` · Assign to Pair ${gIdx + 1}` : ` · Swap with position ${gIdx + 1}`),
        thumb,
        () => {
          if (gIdx < batch.coverSlots.length) {
            commitMutation(`Swap Cover ${gIdx + 1} and Cover ${sIdx + 1}`, () => {
              garment.coverMode = 'positional';
              garment.coverOverrideId = null;
              swapCoverSlots(batch, gIdx, sIdx);
            });
          } else {
            commitMutation(`Assign Cover ${sIdx + 1} to Pair ${gIdx + 1}`, () => {
              setGarmentCoverChoice(batch, garment.id, { mode: 'override', coverSlotId: slot.id });
            });
          }
        },
        current?.slot?.id === slot.id
      );
    });

    body.append(list);
  }

  async function runAiCoverCheck() {
    if (checkingCovers || scanning || importing || applying || !isActive()) return;
    const token = ++sessionToken;
    checkingCovers = true;
    coverCheckError = '';
    scanBanner = { phase: 'ai-cover-check', done: 0, total: 1, message: 'Preparing unconfirmed covers for AI check…' };
    render();

    try {
      const outcome = await aiCheckAndMatchCovers(batch, assetStore, {
        readFunctionJson: host.readFunctionJson,
        isActive: () => isActive() && token === sessionToken,
        onProgress: info => {
          scanBanner = info;
          renderProgress();
        },
      });
      if (!isActive() || token !== sessionToken || outcome.cancelled) return;
      if (outcome.error) coverCheckError = outcome.error;

      // Apply Phase 1 verdicts to unconfirmed pairs
      for (const [gId, verdict] of outcome.verdictsByGarmentId.entries()) {
        const g = batch.garments.find(item => item.id === gId);
        if (g && !g.coverConfirmed) {
          g.aiCoverCheck = { verdict: verdict.verdict, reason: verdict.reason, slotId: verdict.slotId };
        }
      }

      // Apply Phase 3-verified 1-to-1 cover swaps in a single Undo-able edit,
      // keeping all confirmed covers locked and never dropping or duplicating any cover.
      const moves = outcome.reassignments.filter(r =>
        Number.isInteger(r.fromSlotIndex) &&
        Number.isInteger(r.toSlotIndex) &&
        r.fromSlotIndex !== r.toSlotIndex &&
        r.fromSlotIndex >= 0 && r.toSlotIndex >= 0 &&
        r.fromSlotIndex < batch.coverSlots.length && r.toSlotIndex < batch.coverSlots.length);

      if (moves.length > 0) {
        commitMutation('AI match covers', () => {
          const prevSlots = [...batch.coverSlots];
          const placedFrom = new Set();
          const filledTo = new Set();
          const nextSlots = [...prevSlots];

          for (const r of moves) {
            if (placedFrom.has(r.fromSlotIndex) || filledTo.has(r.toSlotIndex)) continue;
            nextSlots[r.toSlotIndex] = prevSlots[r.fromSlotIndex];
            placedFrom.add(r.fromSlotIndex);
            filledTo.add(r.toSlotIndex);
          }

          // Place displaced covers (from filledTo that weren't placed elsewhere) into vacated fromSlotIndices
          const displaced = [...filledTo].filter(idx => !placedFrom.has(idx)).map(idx => prevSlots[idx]);
          const vacated = [...placedFrom].filter(idx => !filledTo.has(idx));
          for (let i = 0; i < Math.min(displaced.length, vacated.length); i++) {
            nextSlots[vacated[i]] = displaced[i];
          }

          batch.coverSlots = nextSlots;

          // Stamp verified AI matches on moved pairs; clear stale verdicts on displaced slots;
          // keep honest Phase 1 mismatch/uncertain badges on unmoved pairs.
          const movedByGarment = new Map(moves.map(r => [r.garmentId, r]));
          for (const g of batch.garments) {
            if (g.coverConfirmed) continue;
            const hit = movedByGarment.get(g.id);
            if (hit) {
              g.aiCoverCheck = {
                verdict: 'matched',
                reason: hit.reason || 'AI verified match',
                slotId: hit.slotId,
                score: hit.score,
              };
            } else {
              const curIdx = batch.garments.indexOf(g);
              const curSlot = batch.coverSlots[curIdx];
              const rejected = curSlot ? outcome.rejectedChecks?.get(`${g.id}:${curSlot.id}`) : null;
              if (rejected) {
                g.aiCoverCheck = rejected;
              } else if (g.aiCoverCheck && (!curSlot || curSlot.id !== g.aiCoverCheck.slotId)) {
                g.aiCoverCheck = null;
              }
            }
          }
          touchBatch(batch, false);
        });
      } else {
        // Persist Phase 1 verdicts as-is — never turn a mismatch/uncertain into a false match.
        await persistence.save();
      }
    } finally {
      checkingCovers = false;
      scanBanner = null;
      if (isActive()) render();
    }
  }

  function openSwapCoverSheet(fromIdx) {
    const targetGarment = batch.garments[fromIdx];
    const targetSku = targetGarment ? effectiveGarmentSku(batch, targetGarment) : '';
    const title = targetGarment
      ? `Pick cover for Pair ${fromIdx + 1}${targetSku ? ' · SKU ' + targetSku : ''}`
      : `Swap Cover ${fromIdx + 1} with…`;
    const { dialog, body } = openSheet(title);

    // Show the pair's original rear photo at the top so the user can visually compare side-by-side!
    if (targetGarment) {
      const origPhotos = getGarmentListingPhotos(batch, targetGarment);
      const refOrig = origPhotos.find(p => effectiveRole(p) === 'back') || origPhotos[0] || null;
      const origSrc = refOrig?.assetKey ? assetStore.thumbSrc(refOrig.assetKey) : '';
      if (origSrc) {
        const refBar = document.createElement('div');
        refBar.className = 'bk-pick-ref';
        refBar.innerHTML = `
          <img src="${origSrc}" alt="Pair ${fromIdx + 1}">
          <div>
            <strong>Pair ${fromIdx + 1}${targetSku ? ' · SKU ' + esc(targetSku) : ''}</strong>
            <span>Tap the matching cover below to swap it into this pair. Confirmed covers are hidden.</span>
          </div>
        `;
        body.append(refBar);
      }
    }

    let includeConfirmed = false;
    const grid = document.createElement('div');
    grid.className = 'bk-pick-cover-grid';
    const toggleWrap = document.createElement('div');
    toggleWrap.style.cssText = 'margin-top:12px;display:flex;justify-content:center';

    const renderPicker = () => {
      grid.replaceChildren();
      toggleWrap.replaceChildren();
      let hiddenConfirmed = 0;

      batch.coverSlots.forEach((slot, idx) => {
        if (idx === fromIdx) return;
        const g = batch.garments[idx];
        if (g?.coverConfirmed && !includeConfirmed) {
          hiddenConfirmed++;
          return;
        }
        const sku = g ? effectiveGarmentSku(batch, g) : '';
        const thumb = slot.assetKey ? assetStore.thumbSrc(slot.assetKey) : '';
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `bk-pick-cover-tile${g?.coverConfirmed ? ' is-confirmed' : ''}`;
        card.dataset.pickCoverIdx = String(idx);
        card.innerHTML = `
          ${thumb
            ? `<img src="${thumb}" alt="Cover ${idx + 1}">`
            : `<div class="bk-tile-error">${esc(slot.status === 'empty' ? 'Blank slot' : 'Failed')}</div>`}
          <span class="bk-pick-cover-label">Cover ${idx + 1}${g ? ` · P${idx + 1}${sku ? ' (' + esc(sku) + ')' : ''}` : ' · Extra'}</span>
        `;
        card.onclick = () => {
          dialog.close();
          commitMutation(`Swap Cover ${fromIdx + 1} & Cover ${idx + 1}`, () => swapCoverSlots(batch, fromIdx, idx));
        };
        grid.append(card);
      });

      if (!grid.children.length) {
        grid.innerHTML = '<p style="font-size:13px;color:var(--bk-muted);margin:8px 0">No other unconfirmed covers left.</p>';
      }
      if (hiddenConfirmed > 0 || includeConfirmed) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bk-tool-btn';
        btn.textContent = includeConfirmed ? 'Hide confirmed covers' : `Show ${hiddenConfirmed} confirmed cover${hiddenConfirmed === 1 ? '' : 's'}`;
        btn.onclick = () => { includeConfirmed = !includeConfirmed; renderPicker(); };
        toggleWrap.append(btn);
      }
    };

    renderPicker();
    body.append(grid, toggleWrap);
  }

  function openBundlePickerSheet() {
    const bundles = (host.getWholesaleBundles?.() || []).filter(b => b.status === 'Arrived' && !b.deletedAt);
    const { dialog, body } = openSheet('Wholesale bundle for this batch');
    const list = document.createElement('div');
    list.className = 'bk-sheet-list';

    const addRow = (id, title, sub) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `<div><strong>${esc(title)}</strong><div style="font-size:12px;color:var(--pf-muted)">${esc(sub)}</div></div>${(batch.bundleId || null) === id ? '<span style="color:var(--pf-accent);font-weight:700">Selected</span>' : ''}`;
      btn.onclick = () => {
        dialog.close();
        commitMutation('Change wholesale bundle', () => {
          batch.bundleId = id;
          for (const g of batch.garments) {
            if (g.stockLink?.mode === 'auto') g.stockLink.autoPieceId = null;
          }
        });
      };
      list.append(btn);
    };

    addRow(null, 'General stock / match by SKU', 'Do not auto-allocate from a specific wholesale bundle');
    for (const b of bundles) {
      const eligibleCount = host.getWholesalePieces(b).filter(i => host.isEligibleItem(i)).length;
      addRow(b.id, b.name, `${eligibleCount} pieces awaiting listing`);
    }
    body.append(list);
  }

  function autoTrimGarmentTo20(garmentId) {
    const garment = batch.garments.find(g => g.id === garmentId);
    if (!garment) return;
    const listing = getGarmentListingPhotos(batch, garment);
    const cover = resolveCoverAssignments(batch).byGarmentId.get(garmentId)?.slot;
    const extra = cover && !listing.some(p => effectiveRole(p) === 'front') ? 1 : 0;
    const excess = listing.length + extra - MAX_LISTING_PHOTOS;
    if (excess <= 0) return;
    // Protect first photo, first front, first back, and measurement/patch shots
    const protectedIds = new Set([
      listing[0]?.id,
      listing.find(p => effectiveRole(p) === 'front')?.id,
      listing.find(p => effectiveRole(p) === 'back')?.id,
      ...listing.filter(p => effectiveRole(p) === 'measurement' || p.ai?.isPatch).map(p => p.id),
    ].filter(Boolean));
    const candidates = listing.filter(p => !protectedIds.has(p.id));
    // Prefer trimming sameFront retakes first, then middle detail duplicates
    candidates.sort((a, b) => Number(Boolean(b.ai?.sameFront)) - Number(Boolean(a.ai?.sameFront)));
    const toExclude = candidates.slice(0, excess).map(p => p.id);
    if (toExclude.length < excess) {
      alert('Too many protected photos to trim automatically. Choose which photos to exclude or split the pair.');
      return;
    }
    if (toExclude.length) {
      commitMutation(`Trim Pair to ${MAX_LISTING_PHOTOS} photos`, () => {
        setPhotoExcluded(batch, toExclude, true);
      });
    }
  }

  function openLightboxForPhoto(photoId, compareWithCover = false) {
    const scrollEl = el('bkCanvas');
    const savedScroll = scrollEl?.scrollTop || 0;
    openPhotoLightbox({
      batch,
      assetStore,
      startPhotoId: photoId,
      compareWithCover,
      onAction: ({ type, photoId: targetId }) => {
        const photo = batch.originalsById[targetId];
        if (!photo) return;
        if (type === 'split') {
          commitMutation('Start new pair', () => splitGarmentAtPhoto(batch, targetId));
        } else if (type === 'toggle-bag') {
          commitMutation(isBagPhoto(photo) ? 'Mark as garment photo' : 'Mark as bag', () => {
            setPhotoManualRole(batch, targetId, isBagPhoto(photo) ? 'detail' : 'bag');
          });
        } else if (type === 'toggle-exclude') {
          commitMutation(isExcludedFromListing(photo) ? 'Include photo' : 'Exclude photo', () => {
            setPhotoExcluded(batch, targetId, !isExcludedFromListing(photo));
          });
        }
      },
      onClose: () => {
        if (window.innerWidth < 680) {
          selectedPhotoId = null;
          renderInspector();
        }
        if (scrollEl) scrollEl.scrollTop = savedScroll;
      },
    });
  }

  function reviewNext(issues) {
    const targets = new Map();
    for (const issue of issues) {
      const key = issue.garmentId || issue.type + (issue.coverIndex ?? '');
      if (!targets.has(key)) targets.set(key, issue);
    }
    const keys = [...targets.keys()];
    lastIssueKey = keys[(keys.indexOf(lastIssueKey) + 1) % keys.length];
    selectedPhotoId = null;
    jumpToIssue(targets.get(lastIssueKey));
  }

  function jumpToIssue(issue) {
    if (!issue) return;
    if (issue.type === 'failed-cover' || issue.type === 'cover-count-mismatch') {
      activeTab = 'covers';
      render();
      if (issue.coverIndex != null) {
        el('bkCanvas').querySelector(`[data-cover-index="${issue.coverIndex}"]`)?.scrollIntoView({ block: 'center' });
      }
      return;
    }
    if (issue.garmentId) {
      activeTab = 'timeline';
      if (issue.secondFrontPhotoId) selectedPhotoId = issue.secondFrontPhotoId;
      render();
      const target = el('bkCanvas').querySelector(`[data-garment-id="${CSS.escape(issue.garmentId)}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (issue.checkSticker || issue.type === 'missing-sku' || issue.type === 'duplicate-sku' || issue.type === 'invalid-sku') {
        setTimeout(() => target?.querySelector('[data-sku-input]')?.focus(), 120);
      }
    }
  }

  async function continueToListings(mode) {
    if (applying || importing || scanning) return;
    const { allocations } = currentAllocations();
    const analysis = analyzeBatchIssues(batch, allocations);

    if (analysis.blockingIssues.length > 0) {
      const onlyUnlinked = analysis.blockingIssues.every(i => i.type === 'unlinked-stock');
      if (onlyUnlinked) {
        openStockLinkSheet(analysis.blockingIssues[0].garmentId);
        return;
      }
      jumpToIssue(analysis.blockingIssues[0]);
      return;
    }

    const covers = resolveCoverAssignments(batch);
    const failed = batch.coverSlots.filter(slot => slot.status === 'failed').length;
    const blanks = batch.coverSlots.filter(s => s.status === 'empty').length;
    const displaced = batch.garments.flatMap((g, i) =>
      covers.byGarmentId.get(g.id)?.displacedByOverride ? [i + 1] : []);
    if (batch.coverSlots.length !== batch.garments.length || failed || blanks || displaced.length) {
      const message = [
        `${batch.garments.length} pairs and ${batch.coverSlots.length} cover slots.`,
        blanks && `${blanks} blank cover slot(s) will use originals.`,
        failed && `${failed} ${failed === 1 ? 'cover' : 'covers'} could not be read.`,
        displaced.length && `Manual cover choices displaced ${displaced.length === 1 ? 'pair' : 'pairs'} ${displaced.join(', ')}.`,
        'Pairs without usable covers will use originals. Unassigned covers will be skipped.',
        'Continue to listings? Nothing will be published yet.',
      ].filter(Boolean).join('\n');
      if (!confirm(message)) return;
    }

    applying = true;
    render();
    try {
      await persistence.flush();
      if (!isActive()) return;
      const ok = await onApplyBatch({
        batch,
        assetStore,
        allocations,
        coverAssignments: covers.byGarmentId,
        mode, // 'draft' | 'ebay'
      });
      if (ok === true) {
        await persistence.discard({ deleteLegacySource: false, markLegacyDone: Boolean(batch.migratedFrom) });
      }
    } catch (error) {
      alert(error?.message || 'Could not continue to listings.');
    } finally {
      applying = false;
      if (isActive()) render();
    }
  }

  // ==================== RENDERING ====================

  function renderProgress() {
    if (!isActive()) return;
    const strip = el('bkProgress');
    if (!scanBanner && !scanning && !importing) {
      strip.hidden = true;
      return;
    }
    strip.hidden = false;
    el('bkProgressText').textContent = scanBanner?.message || 'Working…';
    const bar = el('bkProgressBar');
    bar.max = Math.max(1, scanBanner?.total || 1);
    bar.value = Math.min(bar.max, scanBanner?.done || 0);
  }

  function renderBanners(analysis, stock) {
    const hostEl = el('bkBanners');
    hostEl.replaceChildren();

    const addBanner = (text, kind = '', buttons = []) => {
      const div = document.createElement('div');
      div.className = `bk-banner ${kind}`;
      div.innerHTML = `<span>${esc(text)}</span>`;
      if (buttons.length) {
        const actions = document.createElement('div');
        actions.className = 'bk-banner-actions';
        for (const { label, primary, onClick } of buttons) {
          const b = document.createElement('button');
          b.type = 'button';
          if (primary) b.className = 'primary';
          b.textContent = label;
          b.onclick = onClick;
          actions.append(b);
        }
        div.append(actions);
      }
      hostEl.append(div);
    };

    if (scanError) {
      addBanner(`AI scan paused: ${scanError} You can organise everything manually right now.`, 'is-warning', [
        { label: 'Retry AI scan', primary: true, onClick: () => runScan({ forceRescan: false }) },
        { label: 'Dismiss', onClick: () => { scanError = ''; render(); } },
      ]);
    }

    if (!scanning && !importing && stock.activeBundle && stock.outstanding.length) {
      const linked = stock.pieceStates.filter(s => s.pair).length;
      const review = stock.pieceStates.filter(s => s.reviewable && !s.pair).length;
      const other = stock.pieceStates.length - linked - review;
      addBanner(`${linked} of ${stock.pieceStates.length} bundle pieces linked` +
        (review ? ` · ${review} with saved work or details` : '') +
        (other ? ` · ${other} more to check` : ''), 'is-warning', [
        { label: 'Review bundle stock', primary: true, onClick: openBundleStock },
      ]);
    }

    if (!scanning && !importing && batch.orderMode === 'capture' && batch.orderSummary?.includes('separate camera')) {
      addBanner(batch.orderSummary + '. Check the order of whole pairs before matching covers.', 'is-info', [
        { label: 'Check order', onClick: openOrderSheet },
      ]);
    }
    // Show uncertainty notice only when capture order truly couldn't be determined automatically
    if (batch.photoOrder.length > 1 && batch.orderMode === 'capture' && batch.orderConfidence === 'uncertain') {
      addBanner('Capture timestamps were unavailable on these photos. Showing upload order — check sequence or switch order.', 'is-info', [
        { label: 'Change order', onClick: openOrderSheet },
      ]);
    }

    // Batch recovery / import warnings
    for (const warning of batch.warnings || []) {
      const btns = [];
      if (warning.action === 'sort-capture') {
        btns.push({
          label: 'Re-sort by capture time',
          primary: true,
          onClick: () => {
            commitMutation('Re-sort recovered batch by capture time', () => {
              applyOrderMode(batch, 'capture');
              buildAutomaticGarments(batch);
              batch.warnings = batch.warnings.filter(w => w !== warning);
            });
          },
        });
      }
      btns.push({
        label: 'Dismiss',
        onClick: () => {
          batch.warnings = batch.warnings.filter(w => w !== warning);
          persistence.save();
          render();
        },
      });
      addBanner(warning.message, 'is-warning', btns);
    }

    // Cover count mismatch info (never blocks or forces grouping!)
    const mismatch = analysis.issues.find(i => i.type === 'cover-count-mismatch');
    if (mismatch) {
      addBanner(`${mismatch.title}. ${mismatch.hint}`, 'is-info', [
        { label: 'Check covers', onClick: () => { activeTab = 'covers'; render(); } },
      ]);
    }
  }

  function renderTimeline(canvas, allocations, covers, analysis) {
    if (!batch.photoOrder.length) {
      canvas.innerHTML = `
        <div class="bk-launch-hero" style="text-align:center;padding:42px 16px">
          <h2>${batch.coverSlots.length ? `${batch.coverSlots.filter(s => s.status === 'ready').length} covers ready in order` : 'Add your photos'}</h2>
          <p style="margin-inline:auto">${batch.coverSlots.length ? 'Now add the original garment photos (including bag stickers). Originals will be sorted by capture time automatically.' : 'Upload original garment photos and edited covers to begin.'}</p>
          <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:16px">
            <label class="bk-file-btn primary" style="padding:12px 20px;border-radius:12px;font-weight:700;background:var(--bk-action-bg);color:var(--bk-action-ink);border-color:transparent">Add original photos<input type="file" data-empty-add-orig multiple accept="image/*"></label>
            ${!batch.coverSlots.length ? '<label class="bk-file-btn" style="padding:12px 20px;border-radius:12px;font-weight:700">Add edited covers<input type="file" data-empty-add-cov multiple accept="image/*"></label>' : ''}
          </div>
        </div>`;
      canvas.querySelector('[data-empty-add-orig]')?.addEventListener('change', e => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (files.length) importOriginalFiles(files);
      });
      canvas.querySelector('[data-empty-add-cov]')?.addEventListener('change', e => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (files.length) importCoverFiles(files);
      });
      return;
    }

    const timeline = document.createElement('div');
    timeline.className = 'bk-timeline';
    let globalPhotoNum = 0;

    batch.garments.forEach((garment, gIdx) => {
      const photos = getGarmentPhotos(batch, garment);
      const listingCount = getGarmentListingPhotos(batch, garment).length;
      const bagPhotos = getGarmentBagPhotos(batch, garment);
      const sku = effectiveGarmentSku(batch, garment);
      const gIssues = analysis.byGarmentId.get(garment.id) || [];
      const hasBlocking = gIssues.some(i => i.blocking);
      const hasHint = !hasBlocking && gIssues.length > 0;
      const coverInfo = covers.byGarmentId.get(garment.id);
      const alloc = allocations.get(garment.id);

      const section = document.createElement('section');
      section.className = `bk-garment${hasBlocking ? ' has-issue' : hasHint ? ' has-hint' : ''}`;
      section.dataset.garmentId = garment.id;
      section.dataset.garmentIndex = String(gIdx);

      // Cover chip
      let coverHtml = '';
      if (coverInfo?.slot) {
        const src = assetStore.thumbSrc(coverInfo.slot.assetKey);
        coverHtml = `<button type="button" class="bk-cover-chip" data-garment-cover="${esc(garment.id)}" aria-label="Cover ${coverInfo.slotIndex + 1} for Pair ${gIdx + 1}"><img src="${src}" alt="Cover ${coverInfo.slotIndex + 1}"><span>Cov ${coverInfo.slotIndex + 1}</span></button>`;
      } else if (batch.coverSlots.length > 0) {
        coverHtml = `<button type="button" class="bk-cover-chip is-empty" data-garment-cover="${esc(garment.id)}" aria-label="Choose cover for Pair ${gIdx + 1}">Orig</button>`;
      }

      const stockLabel = alloc?.checkSticker ? 'Check SKU' : alloc?.status === 'pending' ? 'Check photos and SKU' : alloc?.item
        ? `${alloc.item.name}${alloc.item.buyCost != null && alloc.item.buyCost !== '' ? ' · ' + host.money(alloc.item.buyCost) : ''}`
        : alloc?.isNewStock
          ? 'New stock item'
          : 'Link stock';

      const skuMissing = !sku || gIssues.some(i => ['missing-sku', 'duplicate-sku', 'invalid-sku', 'sku-conflict'].includes(i.type));

      const issueBarsHtml = gIssues.map(issue => {
        let extraBtns = '';
        if (issue.type === 'bag-only') {
          const id = esc(bagPhotos[0].id);
          extraBtns = `<button type="button" class="bk-mini-btn" data-move-bag="${id}">Move sticker…</button>
            <button type="button" class="bk-mini-btn" data-unmark-bag="${id}">Mark as garment photo</button>
            <button type="button" class="bk-mini-btn" data-add-to-garment="${esc(garment.id)}">Add photos</button>`;
        } else if (issue.type === 'missing-sku' && !bagPhotos.length && batch.garments[gIdx + 1]) {
          const nextSku = effectiveGarmentSku(batch, batch.garments[gIdx + 1]);
          if (nextSku) extraBtns = `<button type="button" class="bk-mini-btn" data-merge-prev="${gIdx + 1}">Merge with next · SKU ${esc(nextSku)}</button>`;
        } else if (issue.type === 'sku-conflict') {
          const skus = getGarmentDistinctBagSkus(batch, garment);
          extraBtns = skus.map(s => `<button type="button" class="bk-mini-btn" data-pick-conflict-sku="${esc(garment.id)}" data-sku-val="${esc(s)}">Use ${esc(s)}</button>`).join('');
        } else if (issue.type === 'over-limit') {
          extraBtns = `<button type="button" class="bk-mini-btn" data-trim-garment="${esc(garment.id)}">Trim to 20</button>`;
        } else if (issue.type === 'possible-combined' && issue.secondFrontPhotoId) {
          extraBtns = `<button type="button" class="bk-mini-btn" data-split-photo="${esc(issue.secondFrontPhotoId)}">Split at 2nd front</button>`;
        } else if (issue.type === 'unlinked-stock' || issue.type === 'stock-conflict') {
          extraBtns = `<button type="button" class="bk-mini-btn" data-garment-stock="${esc(garment.id)}">${alloc?.checkSticker ? 'Check SKU' : 'Choose stock'}</button>`;
        }
        return `<div class="bk-garment-issue-bar${issue.blocking ? '' : ' is-hint'}">
          <span><strong>${esc(issue.title)}</strong>${issue.hint ? ' · ' + esc(issue.hint) : ''}</span>
          ${extraBtns ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${extraBtns}</div>` : ''}
        </div>`;
      }).join('');

      const tilesHtml = photos.map(photo => {
        globalPhotoNum++;
        const role = effectiveRole(photo);
        const bag = isBagPhoto(photo);
        const screen = isScreenshotPhoto(photo);
        const excluded = isExcludedFromListing(photo);
        const pSku = effectivePhotoSku(photo);
        const isSel = selectedPhotoId === photo.id;
        const isMulti = multiSelectedIds.has(photo.id);
        const thumb = photo.assetKey ? assetStore.thumbSrc(photo.assetKey) : '';

        let badgeText = '';
        let badgeCls = '';
        if (photo.importError) { badgeText = 'Missing'; badgeCls = 'is-excluded'; }
        else if (bag) { badgeText = pSku ? `Bag ${pSku}` : 'Bag ?'; badgeCls = 'is-bag'; }
        else if (screen) { badgeText = 'Screenshot'; badgeCls = 'is-excluded'; }
        else if (excluded) { badgeText = 'Excluded'; badgeCls = 'is-excluded'; }
        else if (role === 'front') { badgeText = 'Front'; badgeCls = 'is-front'; }
        else if (role === 'back') { badgeText = 'Back'; }
        else if (role === 'measurement') { badgeText = 'Measure'; }

        return `<button type="button" class="bk-tile${bag ? ' is-bag' : ''}${excluded && !bag ? ' is-excluded' : ''}${isSel ? ' is-selected' : ''}${isMulti ? ' is-multi-checked' : ''}" data-photo-id="${esc(photo.id)}" data-global-num="${globalPhotoNum}" aria-label="Photo ${globalPhotoNum} ${esc(photo.filename)} ${esc(badgeText)}" aria-pressed="${multiSelectMode ? isMulti : isSel}">
          ${thumb ? `<img src="${thumb}" alt="${esc(photo.filename)}" loading="lazy" decoding="async">` : `<div class="bk-tile-error">${esc(photo.importError || photo.filename)}</div>`}
          <span class="bk-tile-num">${globalPhotoNum}</span>
          ${multiSelectMode ? `<span class="bk-tile-check">${isMulti ? '✓' : ''}</span>` : ''}
          ${badgeText ? `<span class="bk-tile-badge ${badgeCls}">${esc(badgeText)}</span>` : ''}
        </button>`;
      }).join('');

      section.innerHTML = `
        <header class="bk-garment-head">
          ${coverHtml}
          <div class="bk-garment-ident">
            <div class="bk-garment-title-row">
              <span class="bk-garment-num">Pair ${gIdx + 1}</span>
              <label class="bk-sku-inline${skuMissing ? ' is-missing' : ''}">
                <span>SKU</span>
                <input type="text" inputmode="numeric" autocomplete="off" placeholder="Enter" value="${esc(sku)}" data-sku-input="${esc(garment.id)}" aria-label="SKU for Pair ${gIdx + 1}">
              </label>
            </div>
            <div class="bk-garment-meta">${listingCount} listing ${listingCount === 1 ? 'photo' : 'photos'}${bagPhotos.length ? ` · ${bagPhotos.length} bag` : ''}${photos.length - listingCount - bagPhotos.length > 0 ? ` · ${photos.length - listingCount - bagPhotos.length} excluded` : ''}</div>
          </div>
          <div class="bk-garment-actions">
            <button type="button" class="bk-mini-btn" data-garment-stock="${esc(garment.id)}">${esc(stockLabel)}</button>
            ${gIdx > 0 ? `<button type="button" class="bk-mini-btn" data-merge-prev="${gIdx}" title="Combine with Pair ${gIdx}">Merge ↑</button>` : ''}
            <button type="button" class="bk-mini-btn" data-add-to-garment="${esc(garment.id)}" title="Insert photo into Pair ${gIdx + 1}">+ Photo</button>
          </div>
        </header>
        ${issueBarsHtml}
        <div class="bk-photo-grid">${tilesHtml}</div>
      `;

      timeline.append(section);
    });

    canvas.replaceChildren(timeline);
  }

  function renderOverview(canvas, allocations, covers, analysis) {
    if (!batch.garments.length) {
      renderTimeline(canvas, allocations, covers, analysis);
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'bk-overview-grid';

    batch.garments.forEach((garment, gIdx) => {
      const photos = getGarmentPhotos(batch, garment);
      const listing = getGarmentListingPhotos(batch, garment);
      const sku = effectiveGarmentSku(batch, garment);
      const coverInfo = covers.byGarmentId.get(garment.id);
      const alloc = allocations.get(garment.id);
      const gIssues = analysis.byGarmentId.get(garment.id) || [];
      const hasBlocking = gIssues.some(i => i.blocking);

      const primaryOrig = listing.find(p => effectiveRole(p) === 'back')
        || listing.find(p => effectiveRole(p) === 'front')
        || listing[0]
        || photos[0];
      const coverThumb = coverInfo?.slot?.assetKey ? assetStore.thumbSrc(coverInfo.slot.assetKey) : '';
      const origThumb = primaryOrig?.assetKey ? assetStore.thumbSrc(primaryOrig.assetKey) : '';

      const card = document.createElement('article');
      card.className = `bk-overview-card${hasBlocking ? ' has-issue' : ''}`;
      card.dataset.garmentId = garment.id;

      const stockLabel = alloc?.checkSticker ? 'Check SKU' : alloc?.status === 'pending' ? 'Check photos and SKU' : alloc?.item
        ? `${alloc.item.name}${alloc.item.buyCost != null && alloc.item.buyCost !== '' ? ' · ' + host.money(alloc.item.buyCost) : ''}`
        : alloc?.isNewStock ? 'New stock item' : 'Link stock';

      card.innerHTML = `
        <div class="bk-overview-top">
          <div class="bk-overview-thumbs">
            ${coverThumb
              ? `<button type="button" class="bk-overview-thumb" data-compare-garment="${esc(garment.id)}" aria-label="Compare Cover ${coverInfo.slotIndex + 1}"><img src="${coverThumb}" alt="Cover ${coverInfo.slotIndex + 1}"><span>Cover ${coverInfo.slotIndex + 1}</span></button>`
              : `<button type="button" class="bk-overview-thumb" data-garment-cover="${esc(garment.id)}" aria-label="Choose cover"><div class="bk-tile-error" style="color:var(--bk-muted)">Original</div><span>No cover</span></button>`}
            ${origThumb
              ? `<button type="button" class="bk-overview-thumb" data-inspect-photo="${esc(primaryOrig.id)}" aria-label="Inspect original photo"><img src="${origThumb}" alt="Original"><span>Original</span></button>`
              : ''}
          </div>
          <div class="bk-overview-info">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong style="font-size:15px">Pair ${gIdx + 1}</strong>
              <label class="bk-sku-inline${!sku ? ' is-missing' : ''}">
                <span>SKU</span>
                <input type="text" inputmode="numeric" autocomplete="off" placeholder="Enter" value="${esc(sku)}" data-sku-input="${esc(garment.id)}" aria-label="SKU for Pair ${gIdx + 1}">
              </label>
            </div>
            <div style="font-size:12.5px;color:var(--bk-muted)">${listing.length} listing photos · ${photos.length} total</div>
            ${gIssues.length ? `<div style="font-size:12px;color:${hasBlocking ? 'var(--bk-danger)' : 'var(--bk-warning)'};font-weight:600">${esc(gIssues[0].title)}</div>` : ''}
          </div>
        </div>
        <div class="bk-overview-foot">
          <button type="button" class="bk-mini-btn" data-garment-stock="${esc(garment.id)}">${esc(stockLabel)}</button>
          <div style="display:flex;gap:6px">
            <button type="button" class="bk-mini-btn" data-garment-cover="${esc(garment.id)}">Cover</button>
            <button type="button" class="bk-mini-btn" data-open-timeline="${esc(garment.id)}">Photos (${photos.length})</button>
          </div>
        </div>
      `;
      grid.append(card);
    });

    canvas.replaceChildren(grid);
  }

  function renderCoversView(canvas, covers) {
    const confirmedCount = batch.garments.filter(g => g.coverConfirmed).length;
    const totalPairs = batch.garments.length;
    const unconfirmedReadyCount = batch.garments.filter(g => {
      if (g.coverConfirmed) return false;
      const info = covers.byGarmentId.get(g.id);
      return Boolean(info?.slot && info.slot.status === 'ready');
    }).length;
    const aiMatchedUnconfirmed = batch.garments.filter(g => {
      if (g.coverConfirmed) return false;
      const info = covers.byGarmentId.get(g.id);
      return Boolean(
        info?.slot &&
        g.aiCoverCheck?.slotId === info.slot.id &&
        (g.aiCoverCheck.verdict === 'match' || g.aiCoverCheck.verdict === 'matched')
      );
    });

    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="bk-covers-head">
        <div>
          <strong style="font-size:16px">Edited cover sequence (${batch.coverSlots.length} slots)</strong>
          <div style="font-size:13px;color:var(--bk-muted)">Drag a cover onto another pair to swap, tap Pick cover, or confirm matching pairs to hide them.</div>
        </div>
        <div class="bk-covers-head-actions">
          <button type="button" class="bk-tool-btn primary" id="bkAiCoverCheckBtn" ${checkingCovers || scanning || importing || applying || unconfirmedReadyCount === 0 ? 'disabled' : ''}>${checkingCovers ? 'Checking covers…' : '✦ AI check & match'}</button>
          <button type="button" class="bk-tool-btn" data-covers-blank>+ Insert blank slot</button>
        </div>
      </div>
    `;

    wrap.querySelector('#bkAiCoverCheckBtn').onclick = () => runAiCoverCheck();

    if (aiMatchedUnconfirmed.length > 0) {
      const confirmAllBtn = document.createElement('button');
      confirmAllBtn.type = 'button';
      confirmAllBtn.className = 'bk-tool-btn bk-confirm-all-btn';
      confirmAllBtn.id = 'bkConfirmAiMatchesBtn';
      confirmAllBtn.textContent = `✓ Confirm ${aiMatchedUnconfirmed.length} AI match${aiMatchedUnconfirmed.length === 1 ? '' : 'es'}`;
      confirmAllBtn.onclick = () => {
        commitMutation(`Confirm ${aiMatchedUnconfirmed.length} AI cover matches`, () => {
          for (const g of aiMatchedUnconfirmed) g.coverConfirmed = true;
          touchBatch(batch, false);
        });
      };
      wrap.querySelector('[data-covers-blank]').before(confirmAllBtn);
    }

    if (batch.coverSlots.length >= 2) {
      const revBtn = document.createElement('button');
      revBtn.type = 'button';
      revBtn.className = 'bk-tool-btn';
      revBtn.textContent = 'Reverse covers';
      revBtn.onclick = () => {
        commitMutation('Reverse cover order', () => {
          batch.coverSlots.reverse();
          for (const g of batch.garments) { g.coverConfirmed = false; g.aiCoverCheck = null; }
          touchBatch(batch);
        });
      };
      wrap.querySelector('[data-covers-blank]').before(revBtn);
    }
    if (pairsInSkuOrder(batch)?.some((g, i) => g !== batch.garments[i])) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bk-tool-btn';
      btn.textContent = 'Order pairs by SKU';
      btn.onclick = orderPairsBySku;
      wrap.querySelector('[data-covers-blank]').before(btn);
    }
    wrap.querySelector('[data-covers-blank]').onclick = () => {
      commitMutation('Insert blank cover slot', () => insertBlankCoverSlot(batch, batch.coverSlots.length));
    };

    if (coverCheckError) {
      const errBar = document.createElement('div');
      errBar.className = 'bk-banner is-warning';
      errBar.style.marginBottom = '12px';
      errBar.innerHTML = `<div class="bk-banner-copy"><strong>AI cover check paused</strong><span>${esc(coverCheckError)}</span></div>`;
      wrap.append(errBar);
    }

    if (confirmedCount > 0) {
      const tray = document.createElement('div');
      tray.className = 'bk-confirmed-tray';
      tray.innerHTML = `
        <div class="bk-confirmed-tray-copy">
          <strong>✓ ${confirmedCount} of ${totalPairs} covers confirmed</strong>
          <span>${showConfirmedCovers ? 'Showing confirmed pairs below.' : 'Hidden from matching view so you only see remaining covers.'}</span>
        </div>
        <button type="button" class="bk-tool-btn" data-toggle-confirmed-covers>${showConfirmedCovers ? 'Hide confirmed' : `Show confirmed (${confirmedCount})`}</button>
      `;
      tray.querySelector('[data-toggle-confirmed-covers]').onclick = () => {
        showConfirmedCovers = !showConfirmedCovers;
        render();
      };
      wrap.append(tray);
    }

    if (!batch.coverSlots.length) {
      wrap.insertAdjacentHTML('beforeend', '<p style="font-size:14px;color:var(--bk-muted);padding:24px 0">No edited covers uploaded yet. Listings will use each pair\'s original front photo unless you add covers above.</p>');
      canvas.replaceChildren(wrap);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'bk-covers-grid';

    let renderedCount = 0;
    batch.coverSlots.forEach((slot, idx) => {
      const pair = covers.bySlotId.get(slot.id);
      const garment = pair?.garment;
      const isConfirmed = Boolean(garment?.coverConfirmed);
      if (isConfirmed && !showConfirmedCovers) return;
      renderedCount++;

      const sku = garment ? effectiveGarmentSku(batch, garment) : '';
      const origPhotos = garment ? getGarmentListingPhotos(batch, garment) : [];
      const refOrig = origPhotos.find(p => effectiveRole(p) === 'back') || origPhotos[0] || null;
      const coverSrc = slot.assetKey ? assetStore.thumbSrc(slot.assetKey) : '';
      const origSrc = refOrig?.assetKey ? assetStore.thumbSrc(refOrig.assetKey) : '';
      const aiCheck = garment?.aiCoverCheck && garment.aiCoverCheck.slotId === slot.id ? garment.aiCoverCheck : null;

      let aiBadgeHtml = '';
      if (aiCheck) {
        const isGood = aiCheck.verdict === 'match' || aiCheck.verdict === 'matched';
        const isBad = aiCheck.verdict === 'mismatch';
        const cls = isGood ? 'is-match' : isBad ? 'is-mismatch' : 'is-uncertain';
        const label = aiCheck.verdict === 'matched' ? '✓ AI matched' : isGood ? '✓ AI match' : isBad ? '✕ AI mismatch' : '? AI check';
        aiBadgeHtml = `<div class="bk-ai-cover-badge ${cls}"><strong>${label}</strong>${aiCheck.reason ? `<span>${esc(aiCheck.reason)}</span>` : ''}</div>`;
      }

      const card = document.createElement('article');
      card.className = `bk-cover-card${slot.status === 'failed' ? ' is-failed' : slot.status === 'empty' ? ' is-empty' : ''}${isConfirmed ? ' is-confirmed' : ''}`;
      card.dataset.coverIndex = String(idx);
      if (garment) card.dataset.coverGarmentId = garment.id;

      card.innerHTML = `
        <div class="bk-cover-card-head">
          <strong style="font-size:14px">${slot.status === 'empty' ? 'Blank slot' : 'Cover'} ${idx + 1}</strong>
          <span style="font-size:12px;color:var(--bk-muted)">${garment ? `→ Pair ${pair.index + 1}${pair.fallback ? ' (original)' : ''}${sku ? ' · ' + esc(sku) : ''}` : 'Extra cover'}</span>
        </div>
        ${aiBadgeHtml}
        <div class="bk-cover-pair-preview">
          <button type="button" class="bk-cover-drag-handle" data-cover-zoom="${idx}" ${!isConfirmed && batch.coverSlots.length >= 2 ? `data-cover-drag="${idx}"` : ''} aria-label="View or drag Cover ${idx + 1}">
            ${coverSrc
              ? `<img src="${coverSrc}" alt="Cover ${idx + 1}" loading="lazy" draggable="false"><span>${!isConfirmed && batch.coverSlots.length >= 2 ? '⠿ ' : ''}Cover ${idx + 1}</span>`
              : `<div class="bk-tile-error">${esc(slot.status === 'empty' ? 'Blank slot (uses original)' : slot.error || 'Failed to read')}</div>`}
          </button>
          <button type="button" ${refOrig ? `data-inspect-photo="${esc(refOrig.id)}"` : 'disabled'} aria-label="View paired original">
            ${origSrc
              ? `<img src="${origSrc}" alt="Pair ${pair.index + 1}" loading="lazy" draggable="false"><span>Pair ${pair.index + 1}</span>`
              : `<div class="bk-tile-error" style="color:var(--bk-muted)">${garment ? 'No photo' : 'No pair'}</div>`}
          </button>
        </div>
        <div style="font-size:11.5px;color:var(--bk-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(slot.filename)}">${esc(slot.filename || 'Blank slot')}</div>
        ${garment && slot.status === 'ready' ? `
          <div class="bk-cover-primary-row">
            ${isConfirmed
              ? `<button type="button" class="bk-cover-unconfirm-btn" data-cover-unconfirm="${esc(garment.id)}">✓ Confirmed · Undo</button>`
              : `<button type="button" class="bk-cover-confirm-btn" data-cover-confirm="${esc(garment.id)}">✓ Confirm match</button>`}
            <button type="button" class="bk-cover-pick-btn" data-cover-swap="${idx}" ${batch.coverSlots.length < 2 ? 'disabled' : ''}>Pick cover</button>
          </div>
        ` : ''}
        <div class="bk-cover-controls">
          <button type="button" data-cover-left="${idx}" ${idx === 0 ? 'disabled' : ''} aria-label="Move Cover ${idx + 1} earlier">←</button>
          <button type="button" data-cover-right="${idx}" ${idx === batch.coverSlots.length - 1 ? 'disabled' : ''} aria-label="Move Cover ${idx + 1} later">→</button>
          ${!(garment && slot.status === 'ready') ? `<button type="button" data-cover-swap="${idx}" ${batch.coverSlots.length < 2 ? 'disabled' : ''}>Swap</button>` : ''}
          <button type="button" data-cover-replace="${idx}">Replace</button>
          <button type="button" data-cover-blank-before="${idx}" title="Insert blank slot before Cover ${idx + 1}">+ Blank</button>
          <button type="button" data-cover-remove="${idx}" aria-label="Remove Cover ${idx + 1}">Remove</button>
        </div>
      `;
      grid.append(card);
    });

    if (renderedCount === 0 && confirmedCount > 0) {
      const done = document.createElement('div');
      done.className = 'bk-covers-all-done';
      done.innerHTML = `
        <strong>All ${confirmedCount} covers confirmed</strong>
        <span>Every pair is visually verified and ready for listing.</span>
      `;
      wrap.append(done);
    } else {
      wrap.append(grid);
    }
    canvas.replaceChildren(wrap);
  }

  function renderInspector() {
    const panel = el('bkInspector');
    if (multiSelectMode || activeTab !== 'timeline' || !selectedPhotoId || !batch.originalsById[selectedPhotoId]) {
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }

    const photo = batch.originalsById[selectedPhotoId];
    const loc = findGarmentContaining(batch, photo.id);
    if (!loc) {
      panel.hidden = true;
      return;
    }

    const { garmentIndex, photoIndexInGarment, garment } = loc;
    const globalPos = batch.photoOrder.indexOf(photo.id) + 1;
    const role = effectiveRole(photo);
    const bag = isBagPhoto(photo);
    const excluded = isExcludedFromListing(photo);
    const thumb = photo.assetKey ? assetStore.thumbSrc(photo.assetKey) : '';
    const pSku = effectivePhotoSku(photo);

    panel.hidden = false;
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div>
          <strong style="font-size:15px">Photo #${globalPos} · Pair ${garmentIndex + 1}</strong>
          <div style="font-size:12px;color:var(--bk-muted)">${esc(photo.filename)} · ${esc(formatCaptureShort(photo.metadata?.captureTime))}</div>
        </div>
        <button type="button" class="bk-mini-btn" data-insp-close aria-label="Close photo actions">✕</button>
      </div>
      <button type="button" class="bk-inspector-preview" data-insp-zoom aria-label="Inspect full resolution">
        ${thumb ? `<img src="${thumb}" alt="${esc(photo.filename)}">` : `<div class="bk-tile-error">${esc(photo.importError || 'No preview')}</div>`}
      </button>
      ${bag ? `
        <div style="display:flex;gap:6px;align-items:center">
          <label class="bk-sku-inline" style="flex:1">
            <span>Bag SKU</span>
            <input type="text" inputmode="numeric" autocomplete="off" value="${esc(pSku)}" data-insp-bag-sku placeholder="Digits">
          </label>
          <button type="button" class="bk-mini-btn primary" data-insp-save-bag-sku>Save</button>
        </div>` : ''}
      <div class="bk-inspector-actions">
        <button type="button" class="primary" data-insp-zoom>Inspect full size</button>
        ${photoIndexInGarment > 0 ? '<button type="button" data-insp-split>Start new pair here</button>' : ''}
        <button type="button" data-insp-toggle-bag>${bag ? 'Mark as garment photo' : 'Mark as bag sticker'}</button>
        ${!bag ? `<button type="button" data-insp-toggle-exclude>${excluded ? 'Include in listing' : 'Exclude from listing'}</button>` : ''}
        ${!bag ? `<button type="button" data-insp-measurement aria-pressed="${role === 'measurement'}">${role === 'measurement' ? 'Mark as detail' : 'Mark as measurement'}</button>` : ''}
        <button type="button" data-insp-move>Move photo to another pair…</button>
        <button type="button" data-insp-insert>Insert photo after this…</button>
        <button type="button" data-insp-replace>Replace this photo…</button>
        <button type="button" data-insp-remove style="color:var(--bk-danger)">Remove from batch</button>
      </div>
      <div style="font-size:11.5px;color:var(--bk-muted)">Role: ${esc(role)}${photo.manual?.role ? ' (manual)' : photo.ai?.role ? ' (AI)' : ''} · ${excluded ? 'Excluded from listing' : 'Included in listing'}</div>
    `;

    panel.querySelector('[data-insp-close]').onclick = () => { selectedPhotoId = null; render(); };
    panel.querySelectorAll('[data-insp-zoom]').forEach(node => {
      node.onclick = () => openLightboxForPhoto(photo.id, false);
    });
    panel.querySelector('[data-insp-split]')?.addEventListener('click', () => {
      commitMutation('Start new pair', () => splitGarmentAtPhoto(batch, photo.id));
      if (window.innerWidth < 680) { selectedPhotoId = null; renderInspector(); }
    });
    panel.querySelector('[data-insp-toggle-bag]').onclick = () => {
      commitMutation(bag ? 'Mark as garment photo' : 'Mark as bag sticker', () => {
        setPhotoManualRole(batch, photo.id, bag ? 'detail' : 'bag');
      });
      if (window.innerWidth < 680) { selectedPhotoId = null; renderInspector(); }
    };
    const saveBagSkuBtn = panel.querySelector('[data-insp-save-bag-sku]');
    if (saveBagSkuBtn) {
      const skuField = panel.querySelector('[data-insp-bag-sku]');
      const saveBagSku = () => {
        const val = cleanSkuInput(skuField.value);
        commitMutation('Update bag SKU', () => setPhotoBagSku(batch, photo.id, val));
      };
      saveBagSkuBtn.onclick = saveBagSku;
      skuField.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); saveBagSku(); } };
    }
    panel.querySelector('[data-insp-toggle-exclude]')?.addEventListener('click', () => {
      commitMutation(excluded ? 'Include photo' : 'Exclude photo', () => {
        setPhotoExcluded(batch, photo.id, !excluded);
      });
      if (window.innerWidth < 680) { selectedPhotoId = null; renderInspector(); }
    });
    panel.querySelector('[data-insp-measurement]')?.addEventListener('click', () => {
      const next = role === 'measurement' ? 'detail' : 'measurement';
      commitMutation('Mark as ' + next, () => setPhotoManualRole(batch, photo.id, next));
    });
    panel.querySelector('[data-insp-move]').onclick = () => openMoveSheet([photo.id]);
    panel.querySelector('[data-insp-insert]').onclick = () => {
      const input = el('bkHiddenInsertInput');
      input.onchange = e => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (files.length) importOriginalFiles(files, { insertAfterId: photo.id });
      };
      input.click();
    };
    panel.querySelector('[data-insp-replace]').onclick = () => {
      const input = el('bkHiddenReplaceOrigInput');
      input.onchange = async e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
          const { thumb, meta, fingerprint } = await readImage(file);
          if (!thumb) throw new Error('Image decode failed');
          const newId = createId('orig-');
          const assetKey = `bulk-asset:${newId}`;
          assetStore.set(assetKey, { file, src: thumb.src });
          const replacement = createOriginalPhoto({
            id: newId,
            assetKey,
            filename: file.name,
            mimeType: file.type,
            size: file.size,
            fingerprint,
            metadata: { ...meta, width: thumb.width, height: thumb.height },
          });
          commitMutation('Replace photo', () => {
            replaceOriginalPhoto(batch, photo.id, replacement);
            selectedPhotoId = replacement.id;
          });
        } catch {
          alert('Could not read the replacement image. Previous photo kept.');
        }
      };
      input.click();
    };
    panel.querySelector('[data-insp-remove]').onclick = () => {
      commitMutation('Remove photo', () => {
        removeOriginalPhoto(batch, photo.id);
        selectedPhotoId = null;
      });
    };
  }

  function render() {
    if (!isActive()) return;
    const scrollEl = el('bkCanvas');
    const prevScroll = scrollEl.scrollTop;

    const stock = currentAllocations();
    const { allocations, activeBundle } = stock;
    const covers = resolveCoverAssignments(batch);
    const analysis = analyzeBatchIssues(batch, allocations);

    root.dataset.tab = activeTab;
    for (const node of root.querySelectorAll('.bk-main, .bk-toolbar, .bk-overflow-menu, .bk-multi-bar, .bk-banners')) {
      node.inert = importing || applying;
    }
    root.querySelectorAll('[data-tab-btn]').forEach(btn => {
      btn.setAttribute('aria-selected', String(btn.dataset.tabBtn === activeTab));
    });

    // Stats pill
    const totalOrig = batch.photoOrder.length;
    const totalPairs = batch.garments.length;
    const totalCovers = batch.coverSlots.filter(slot => slot.status !== 'empty').length;
    const blanks = batch.coverSlots.length - totalCovers;
    el('bkStats').textContent = [
      `${totalPairs} ${totalPairs === 1 ? 'pair' : 'pairs'}`,
      `${totalOrig} ${totalOrig === 1 ? 'photo' : 'photos'}`,
      `${totalCovers} ${totalCovers === 1 ? 'cover' : 'covers'}`,
      blanks ? `${blanks} blank ${blanks === 1 ? 'slot' : 'slots'}` : '',
      activeBundle ? activeBundle.name : '',
    ].filter(Boolean).join(' · ');

    // Issue pill
    const pill = el('bkIssuePill');
    if (totalPairs === 0) {
      pill.hidden = true;
    } else if (analysis.blockingIssues.length > 0) {
      pill.hidden = false;
      pill.className = 'bk-issue-pill is-error';
      pill.textContent = `${analysis.blockingIssues.length} to fix`;
      pill.onclick = () => reviewNext(analysis.blockingIssues);
    } else if (analysis.issues.length > 0) {
      pill.hidden = false;
      pill.className = 'bk-issue-pill';
      pill.textContent = `${analysis.issues.length} note${analysis.issues.length === 1 ? '' : 's'}`;
      pill.onclick = () => reviewNext(analysis.issues);
    } else {
      pill.hidden = false;
      pill.className = 'bk-issue-pill is-ok';
      pill.textContent = 'Ready';
      pill.onclick = null;
    }

    // Order button label
    const orderLabels = { camera: 'Camera numbers ▾', capture: 'Capture order ▾', received: 'Upload order ▾', reversed: 'Reversed ▾', custom: 'Custom order ▾' };
    el('bkOrderBtn').textContent = orderLabels[batch.orderMode] || 'Photo order ▾';
    el('bkOrderBtn').disabled = scanning || applying || importing;
    el('bkOrderBtn').hidden = totalOrig < 2;

    // Multi-select button
    el('bkSelectBtn').hidden = activeTab !== 'timeline' || totalOrig === 0;
    el('bkSelectBtn').setAttribute('aria-pressed', String(multiSelectMode));
    el('bkSelectBtn').textContent = multiSelectMode ? 'Cancel select' : 'Select';

    // Undo / Redo
    el('bkUndoBtn').disabled = !undo.canUndo() || importing || applying;
    el('bkRedoBtn').disabled = !undo.canRedo() || importing || applying;
    el('bkUndoBtn').title = undo.canUndo() ? `Undo: ${undo.undoLabel()}` : 'Undo';
    el('bkRedoBtn').title = undo.canRedo() ? `Redo: ${undo.redoLabel()}` : 'Redo';

    el('bkOverflow').hidden = !overflowOpen;
    el('bkMoreBtn').setAttribute('aria-expanded', String(overflowOpen));

    // Multi-select bar
    const multiBar = el('bkMultiBar');
    multiBar.hidden = !multiSelectMode;
    if (multiSelectMode) {
      const n = multiSelectedIds.size;
      el('bkMultiCount').textContent = `${n} photo${n === 1 ? '' : 's'} selected`;
      el('bkMultiMove').disabled = n === 0;
      el('bkMultiExclude').disabled = n === 0;
      el('bkMultiInclude').disabled = n === 0;
      el('bkMultiRange').disabled = n < 2;
    }

    renderProgress();
    el('bkBundleStock').hidden = !activeBundle;
    el('bkBundleStock').disabled = scanning || applying || importing;
    renderBanners(analysis, stock);

    if (activeTab === 'timeline') renderTimeline(scrollEl, allocations, covers, analysis);
    else if (activeTab === 'overview') renderOverview(scrollEl, allocations, covers, analysis);
    else renderCoversView(scrollEl, covers);

    renderInspector();
    renderSaveStatus();

    // Footer readiness & primary CTA
    el('bkFooterSummary').textContent = !totalPairs
      ? 'Add photos to get started'
      : analysis.blockingIssues.length
        ? `${analysis.blockingIssues.length} item${analysis.blockingIssues.length === 1 ? '' : 's'} need attention before listing`
        : `${totalPairs} ${totalPairs === 1 ? 'pair' : 'pairs'} ready · Nothing posted yet`;

    const footerActions = el('bkFooterActions');
    footerActions.replaceChildren();
    const busy = importing || scanning || checkingCovers || applying;

    if (totalPairs > 0) {
      if (analysis.blockingIssues.length > 0) {
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'primary';
        nextBtn.disabled = busy;
        nextBtn.textContent = `Review ${analysis.blockingIssues.length} issue${analysis.blockingIssues.length === 1 ? '' : 's'}`;
        nextBtn.onclick = () => reviewNext(analysis.blockingIssues);
        const unlinked = batch.garments.filter(g => allocations.get(g.id)?.status === 'needs-choice');
        const eligible = unlinked.filter(g => !(analysis.byGarmentId.get(g.id) || [])
          .some(issue => issue.blocking && issue.type !== 'unlinked-stock'));
        if (!stock.pieceStates.some(s => !s.pair) && eligible.length && eligible.length === unlinked.length) {
          const create = document.createElement('button');
          create.type = 'button';
          create.disabled = busy;
          create.id = 'bkNewStockAll';
          create.textContent = 'Create new stock for all unlinked';
          create.onclick = () => {
            if (!confirm(`Create ${eligible.length} standalone stock item(s) when you continue? Costs will stay blank and wholesale totals will stay unchanged.`)) return;
            commitMutation('Create new stock for all unlinked', () => {
              for (const g of eligible) g.stockLink = { mode: 'new', itemId: null, autoPieceId: null };
            });
          };
          footerActions.append(create);
        }
        footerActions.append(nextBtn);
      } else {
        const canEbay = host.hasEbayListingDefaults();
        const draftsBtn = document.createElement('button');
        draftsBtn.type = 'button';
        draftsBtn.id = 'bkCreateDrafts';
        draftsBtn.disabled = busy;
        draftsBtn.className = canEbay ? '' : 'primary';
        draftsBtn.textContent = canEbay ? 'Drafts only' : 'Create drafts';
        draftsBtn.onclick = () => continueToListings('draft');
        footerActions.append(draftsBtn);

        if (canEbay) {
          const postBtn = document.createElement('button');
          postBtn.type = 'button';
          postBtn.id = 'bkPostEbay';
          postBtn.className = 'primary';
          postBtn.disabled = busy;
          postBtn.textContent = `Continue to listings (${totalPairs})`;
          postBtn.onclick = () => continueToListings('ebay');
          footerActions.append(postBtn);
        }
      }
    }

    // Preserve scroll position smoothly
    scrollEl.scrollTop = prevScroll;
  }

  // ==================== EVENT WIRING ====================

  root.querySelectorAll('[data-tab-btn]').forEach(btn => {
    btn.onclick = () => {
      activeTab = btn.dataset.tabBtn;
      if (activeTab !== 'timeline') {
        selectedPhotoId = null;
        multiSelectMode = false;
        multiSelectedIds.clear();
      }
      render();
    };
  });

  el('bkOrderBtn').onclick = openOrderSheet;
  el('bkSelectBtn').onclick = () => {
    multiSelectMode = !multiSelectMode;
    multiSelectedIds.clear();
    selectedPhotoId = null;
    render();
  };
  el('bkUndoShift').onclick = () => el('bkUndoBtn').click();
  el('bkUndoBtn').onclick = () => {
    el('bkToast').hidden = true;
    if (undo.undo(batch) !== null) {
      persistence.save();
      render();
    }
  };
  el('bkRedoBtn').onclick = () => {
    if (undo.redo(batch) !== null) {
      persistence.save();
      render();
    }
  };
  el('bkMoreBtn').onclick = () => {
    overflowOpen = !overflowOpen;
    render();
  };

  // Multi-select bar actions
  el('bkMultiCancel').onclick = () => { multiSelectMode = false; multiSelectedIds.clear(); render(); };
  el('bkMultiRange').onclick = () => {
    const indices = [...multiSelectedIds].map(id => batch.photoOrder.indexOf(id)).filter(i => i >= 0);
    if (indices.length < 2) return;
    const min = Math.min(...indices);
    const max = Math.max(...indices);
    for (let i = min; i <= max; i++) multiSelectedIds.add(batch.photoOrder[i]);
    render();
  };
  el('bkMultiMove').onclick = () => {
    if (multiSelectedIds.size) openMoveSheet([...multiSelectedIds]);
  };
  el('bkMultiExclude').onclick = () => {
    if (!multiSelectedIds.size) return;
    commitMutation(`Exclude ${multiSelectedIds.size} photos`, () => setPhotoExcluded(batch, [...multiSelectedIds], true));
    multiSelectedIds.clear();
    multiSelectMode = false;
    render();
  };
  el('bkMultiInclude').onclick = () => {
    if (!multiSelectedIds.size) return;
    commitMutation(`Include ${multiSelectedIds.size} photos`, () => setPhotoExcluded(batch, [...multiSelectedIds], false));
    multiSelectedIds.clear();
    multiSelectMode = false;
    render();
  };

  // Overflow menu actions
  el('bkAddOriginals').onchange = e => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    overflowOpen = false;
    if (files.length) importOriginalFiles(files);
  };
  el('bkAddCovers').onchange = e => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    overflowOpen = false;
    if (files.length) importCoverFiles(files);
  };
  el('bkPickBundle').onclick = () => { overflowOpen = false; openBundlePickerSheet(); };
  el('bkBundleStock').onclick = () => {
    overflowOpen = false;
    render();
    openBundleStock();
  };
  el('bkRescanBtn').onclick = () => {
    overflowOpen = false;
    if (!batch.photoOrder.length) return;
    if (!confirm('Rescan all original photos with AI? Your manual role and SKU edits will stay protected.')) return;
    runScan({ forceRescan: true });
  };
  el('bkRebuildBtn').onclick = async () => {
    overflowOpen = false;
    if (!batch.photoOrder.length) return;
    if (batch.orderMode === 'capture') await backfillCameraModels();
    if (!isActive()) return;
    commitMutation('Rebuild automatic garment groups', () => {
      if (batch.orderMode === 'capture') applyOrderMode(batch, 'capture');
      buildAutomaticGarments(batch);
    });
  };
  el('bkResetGroupsBtn').onclick = () => {
    overflowOpen = false;
    if (!batch.photoOrder.length) return;
    commitMutation('Reset grouping to 1 group', () => {
      batch.garments = [createGarment({ photoIds: [...batch.photoOrder], manualBoundary: true })];
      batch.manualStructureDirty = true;
      reconcileBatchInvariants(batch);
    });
  };
  el('bkSaveCloseBtn').onclick = async () => {
    overflowOpen = false;
    await persistence.save();
    if (isActive() && saveState.status !== 'error') {
      root.hasSelection = () => false;
      host.closeModal();
    }
  };
  el('bkNewBatchBtn').onclick = async () => {
    overflowOpen = false;
    const saved = await persistence.save();
    if (saved === false || saveState.status === 'error') {
      alert('Your changes could not be saved on this device, so the batch was not closed. Try again.');
      render();
      return;
    }
    if (isActive()) {
      cleanup();
      onBackToLaunch();
    }
  };
  el('bkDiscardBtn').onclick = async () => {
    overflowOpen = false;
    const total = batch.photoOrder.length + batch.coverSlots.length;
    if (!confirm(`Discard this working batch of ${total} photos? Your inventory records will not be changed.`)) return;
    const ok = await persistence.discard({ deleteLegacySource: Boolean(batch.migratedFrom) });
    if (ok && isActive()) {
      root.hasSelection = () => false;
      cleanup();
      onBackToLaunch();
    }
  };

  // Delegated canvas interactions (Timeline, Overview, Covers)
  const canvas = el('bkCanvas');

  canvas.addEventListener('change', e => {
    const skuInput = e.target.closest('[data-sku-input]');
    if (skuInput) {
      const gId = skuInput.dataset.skuInput;
      commitMutation('Edit SKU', () => setGarmentSku(batch, gId, skuInput.value));
    }
  });

  canvas.addEventListener('keydown', e => {
    const skuInput = e.target.closest('[data-sku-input]');
    if (skuInput && e.key === 'Enter') {
      e.preventDefault();
      skuInput.blur();
    }
  });

  canvas.addEventListener('click', e => {
    if (e.target.closest('[data-sku-input]')) return;
    const btn = e.target.closest('button');
    if (!btn) return;

    // Photo tile tap
    if (btn.dataset.photoId) {
      const pid = btn.dataset.photoId;
      if (multiSelectMode) {
        if (multiSelectedIds.has(pid)) multiSelectedIds.delete(pid);
        else multiSelectedIds.add(pid);
        render();
      } else {
        selectedPhotoId = selectedPhotoId === pid ? null : pid;
        render();
      }
      return;
    }

    if (btn.dataset.moveBag) { openMoveSheet([btn.dataset.moveBag]); return; }
    if (btn.dataset.unmarkBag) {
      commitMutation('Unmark bag', () => setPhotoManualRole(batch, btn.dataset.unmarkBag, 'detail'));
      return;
    }
    if (btn.dataset.mergePrev) {
      const idx = Number(btn.dataset.mergePrev);
      commitMutation(`Merge Pair ${idx} & Pair ${idx + 1}`, () => mergeGarments(batch, idx - 1, idx));
      return;
    }

    if (btn.dataset.addToGarment) {
      const gId = btn.dataset.addToGarment;
      const input = el('bkHiddenInsertInput');
      input.onchange = ev => {
        const files = [...(ev.target.files || [])];
        ev.target.value = '';
        if (files.length) importOriginalFiles(files, { targetGarmentId: gId });
      };
      input.click();
      return;
    }

    if (btn.dataset.garmentStock) { openStockLinkSheet(btn.dataset.garmentStock); return; }
    if (btn.dataset.garmentCover) { openGarmentCoverSheet(btn.dataset.garmentCover); return; }
    if (btn.dataset.trimGarment) { autoTrimGarmentTo20(btn.dataset.trimGarment); return; }
    if (btn.dataset.splitPhoto) {
      commitMutation('Split pair at front photo', () => splitGarmentAtPhoto(batch, btn.dataset.splitPhoto));
      return;
    }
    if (btn.dataset.pickConflictSku) {
      commitMutation('Resolve SKU conflict', () => setGarmentSku(batch, btn.dataset.pickConflictSku, btn.dataset.skuVal));
      return;
    }
    if (btn.dataset.openTimeline) {
      const gId = btn.dataset.openTimeline;
      activeTab = 'timeline';
      render();
      el('bkCanvas').querySelector(`[data-garment-id="${CSS.escape(gId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (btn.dataset.compareGarment) {
      const g = batch.garments.find(x => x.id === btn.dataset.compareGarment);
      const listing = g ? getGarmentListingPhotos(batch, g) : [];
      const ref = listing.find(p => effectiveRole(p) === 'back') || listing[0] || (g ? batch.originalsById[g.photoIds[0]] : null);
      if (ref) openLightboxForPhoto(ref.id, true);
      return;
    }
    if (btn.dataset.inspectPhoto) {
      openLightboxForPhoto(btn.dataset.inspectPhoto, false);
      return;
    }

    // Covers view actions
    if (btn.dataset.coverConfirm !== undefined) {
      const gId = btn.dataset.coverConfirm;
      commitMutation('Confirm cover match', () => setGarmentCoverConfirmed(batch, gId, true));
      return;
    }
    if (btn.dataset.coverUnconfirm !== undefined) {
      const gId = btn.dataset.coverUnconfirm;
      commitMutation('Unconfirm cover match', () => setGarmentCoverConfirmed(batch, gId, false));
      return;
    }
    if (btn.dataset.coverZoom !== undefined) {
      if (suppressNextCoverZoom) { suppressNextCoverZoom = false; return; }
      openPhotoLightbox({ batch, assetStore, startCoverIndex: Number(btn.dataset.coverZoom) });
      return;
    }
    if (btn.dataset.coverLeft !== undefined) {
      const idx = Number(btn.dataset.coverLeft);
      commitMutation(`Move Cover ${idx + 1} left`, () => moveCoverSlot(batch, idx, idx - 1));
      return;
    }
    if (btn.dataset.coverRight !== undefined) {
      const idx = Number(btn.dataset.coverRight);
      commitMutation(`Move Cover ${idx + 1} right`, () => moveCoverSlot(batch, idx, idx + 1));
      return;
    }
    if (btn.dataset.coverSwap !== undefined) {
      openSwapCoverSheet(Number(btn.dataset.coverSwap));
      return;
    }
    if (btn.dataset.coverBlankBefore !== undefined) {
      const idx = Number(btn.dataset.coverBlankBefore);
      commitMutation(`Insert blank slot before Cover ${idx + 1}`, () => insertBlankCoverSlot(batch, idx));
      return;
    }
    if (btn.dataset.coverRemove !== undefined) {
      const idx = Number(btn.dataset.coverRemove);
      commitMutation(`Remove Cover ${idx + 1}`, () => removeCoverSlot(batch, idx));
      return;
    }
    if (btn.dataset.coverReplace !== undefined) {
      const idx = Number(btn.dataset.coverReplace);
      const input = el('bkHiddenReplaceCoverInput');
      input.onchange = ev => {
        const files = [...(ev.target.files || [])];
        ev.target.value = '';
        if (files.length) importCoverFiles([files[0]], { replaceIndex: idx });
      };
      input.click();
    }
  });

  // Touch + mouse Pointer-Event drag-and-match on Covers tab (works reliably on iPad Safari!)
  let coverDrag = null;
  canvas.addEventListener('pointerdown', e => {
    if (activeTab !== 'covers' || checkingCovers || importing || scanning || applying) return;
    if (e.button !== undefined && e.button !== 0) return;
    const handle = e.target.closest('[data-cover-drag]');
    if (!handle) return;
    const fromIdx = Number(handle.dataset.coverDrag);
    if (!Number.isInteger(fromIdx) || fromIdx < 0 || fromIdx >= batch.coverSlots.length) return;
    const img = handle.querySelector('img');
    coverDrag = {
      pointerId: e.pointerId,
      fromIdx,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      src: img?.src || '',
      ghost: null,
      hoverIdx: -1,
      handle,
    };
  });

  const clearCoverDrag = () => {
    if (!coverDrag) return;
    coverDrag.ghost?.remove();
    canvas.querySelectorAll('.bk-cover-card.is-dragging, .bk-cover-card.is-drop-target').forEach(node => {
      node.classList.remove('is-dragging', 'is-drop-target');
    });
    coverDrag = null;
  };

  window.addEventListener('pointermove', e => {
    if (!coverDrag || e.pointerId !== coverDrag.pointerId) return;
    const dx = e.clientX - coverDrag.startX;
    const dy = e.clientY - coverDrag.startY;
    if (!coverDrag.active) {
      if (Math.hypot(dx, dy) < 10) return;
      coverDrag.active = true;
      suppressNextCoverZoom = true;
      try { coverDrag.handle.setPointerCapture?.(e.pointerId); } catch {}
      const originCard = canvas.querySelector(`.bk-cover-card[data-cover-index="${coverDrag.fromIdx}"]`);
      originCard?.classList.add('is-dragging');
      const ghost = document.createElement('div');
      ghost.className = 'bk-drag-ghost';
      ghost.innerHTML = coverDrag.src
        ? `<img src="${coverDrag.src}" alt=""><span>Cover ${coverDrag.fromIdx + 1}</span>`
        : `<span>Cover ${coverDrag.fromIdx + 1}</span>`;
      document.body.append(ghost);
      coverDrag.ghost = ghost;
    }
    e.preventDefault();
    if (coverDrag.ghost) {
      coverDrag.ghost.style.transform = `translate3d(${e.clientX - 44}px, ${e.clientY - 56}px, 0)`;
    }
    // Auto-scroll the covers canvas when dragging near top/bottom edge
    const rect = canvas.getBoundingClientRect();
    if (e.clientY < rect.top + 56) canvas.scrollTop -= 14;
    else if (e.clientY > rect.bottom - 56) canvas.scrollTop += 14;

    const hitEl = document.elementFromPoint(e.clientX, e.clientY);
    const targetCard = hitEl?.closest?.('.bk-cover-card[data-cover-index]');
    const nextIdx = targetCard && !targetCard.classList.contains('is-confirmed')
      ? Number(targetCard.dataset.coverIndex)
      : -1;
    if (nextIdx !== coverDrag.hoverIdx) {
      canvas.querySelectorAll('.bk-cover-card.is-drop-target').forEach(node => node.classList.remove('is-drop-target'));
      if (nextIdx >= 0 && nextIdx !== coverDrag.fromIdx) {
        targetCard.classList.add('is-drop-target');
        coverDrag.hoverIdx = nextIdx;
      } else {
        coverDrag.hoverIdx = -1;
      }
    }
  }, { passive: false, signal: dragListenerAbort.signal });

  window.addEventListener('pointerup', e => {
    if (!coverDrag || e.pointerId !== coverDrag.pointerId) return;
    const { active, fromIdx, hoverIdx } = coverDrag;
    clearCoverDrag();
    if (active) {
      setTimeout(() => { suppressNextCoverZoom = false; }, 120);
      if (hoverIdx >= 0 && hoverIdx !== fromIdx && hoverIdx < batch.coverSlots.length) {
        commitMutation(`Swap Cover ${fromIdx + 1} & Cover ${hoverIdx + 1}`, () => swapCoverSlots(batch, fromIdx, hoverIdx));
      }
    }
  }, { signal: dragListenerAbort.signal });

  window.addEventListener('pointercancel', e => {
    if (!coverDrag || e.pointerId !== coverDrag.pointerId) return;
    clearCoverDrag();
    suppressNextCoverZoom = false;
  }, { signal: dragListenerAbort.signal });

  // ==================== INITIALIZATION (RESTORE OR FRESH IMPORT) ====================

  if (sessionKey) {
    scanBanner = { phase: 'restore', done: 0, total: 1, message: 'Restoring saved batch from this device…' };
    render();
    try {
      const restored = await loadSavedBatch(sessionKey, assetStore, { bundleId: bundle?.id || null });
      if (!isActive()) return;
      batch = restored.batch;
      persistence = createBatchPersistence(batch, assetStore, (status, text) => {
        saveState = { status, text };
        renderSaveStatus();
      }, { getProtectedAssetKeys: () => undo.getReferencedAssetKeys() });
      persistence.markPersistedAssets(restored.loadedAssetKeys);
      saveState = { status: 'saved', text: restored.migrated ? 'Recovered on this device' : 'Restored on this device' };
      if (restored.migrated) {
        // Save the new v2 copy non-destructively (legacy row remains untouched!)
        await persistence.save({ preserveForeignAssets: true });
      }
      
    } catch (error) {
      scanError = error?.message || 'Could not restore saved batch.';
    } finally {
      scanBanner = null;
      if (isActive()) render();
    }
    // Resume an interrupted AI scan (cached results are reused, only missing photos are sent).
    const unscanned = batch.photoOrder.some(id => {
      const p = batch.originalsById[id];
      return p && !p.importError && !p.ai?.role;
    });
    
  } else {
    render();
    if (initialFiles?.length) {
      if (initialEdited) await importCoverFiles(initialFiles);
      else await importOriginalFiles(initialFiles);
    }
  }
}
