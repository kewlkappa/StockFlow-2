// Full-resolution photo inspector with pinch-to-zoom, drag-to-pan, swipe navigation
// across garment boundaries, and optional side-by-side edited cover comparison.

import {
  effectiveRole,
  effectivePhotoSku,
  effectiveGarmentSku,
  findGarmentContaining,
  isBagPhoto,
  isExcludedFromListing,
} from './model.js';
import { resolveCoverAssignments } from './grouping.js';

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function formatCaptureTime(ms) {
  if (!Number.isFinite(ms)) return 'No capture time';
  try {
    return new Date(ms).toLocaleString('en-GB', {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function openPhotoLightbox({
  batch,
  assetStore,
  startPhotoId = null,
  startCoverIndex = null,
  compareWithCover = false,
  onAction = null, // ({ type, photoId }) => void
  onClose = () => {},
}) {
  const isCoverGallery = startCoverIndex !== null && startPhotoId === null;
  const sequence = isCoverGallery
    ? batch.coverSlots.map((slot, idx) => ({ kind: 'cover', slot, index: idx }))
    : batch.photoOrder.map((id, idx) => ({ kind: 'original', photo: batch.originalsById[id], index: idx })).filter(e => e.photo);

  if (!sequence.length) return null;

  let currentIdx = isCoverGallery
    ? Math.max(0, Math.min(sequence.length - 1, startCoverIndex))
    : Math.max(0, sequence.findIndex(e => e.photo.id === startPhotoId));

  let comparing = Boolean(compareWithCover && !isCoverGallery);

  const dialog = document.createElement('dialog');
  dialog.className = 'sf-lightbox';
  dialog.setAttribute('aria-label', 'Full resolution photo viewer');
  dialog.innerHTML = `
    <header class="sf-lb-head">
      <button type="button" class="sf-lb-btn" data-lb-close aria-label="Close viewer">Done</button>
      <div class="sf-lb-title">
        <strong data-lb-heading></strong>
        <small data-lb-sub></small>
      </div>
      <div class="sf-lb-head-actions">
        <button type="button" class="sf-lb-btn" data-lb-compare hidden>Compare cover</button>
        <button type="button" class="sf-lb-btn" data-lb-zoom>2×</button>
      </div>
    </header>
    <div class="sf-lb-stage" data-lb-stage></div>
    <footer class="sf-lb-foot">
      <div class="sf-lb-nav">
        <button type="button" class="sf-lb-btn" data-lb-prev aria-label="Previous photo">‹ Prev</button>
        <span class="sf-lb-counter" data-lb-counter></span>
        <button type="button" class="sf-lb-btn" data-lb-next aria-label="Next photo">Next ›</button>
      </div>
      <div class="sf-lb-actions" data-lb-actions></div>
    </footer>
  `;

  const el = sel => dialog.querySelector(sel);
  const stage = el('[data-lb-stage]');
  const activeUrls = new Set();
  const paneControllers = [];

  function updateZoomLabel() {
    el('[data-lb-zoom]').textContent = paneControllers.some(p => p.zoomed()) ? 'Fit' : '2×';
  }

  function releaseStage() {
    for (const ctrl of paneControllers) ctrl.destroy();
    paneControllers.length = 0;
    updateZoomLabel();
    for (const url of activeUrls) URL.revokeObjectURL(url);
    activeUrls.clear();
    stage.replaceChildren();
  }

  function makeZoomPane({ assetKey, alt, caption, onSwipe }) {
    const wrap = document.createElement('div');
    wrap.className = 'sf-lb-pane';
    const viewport = document.createElement('div');
    viewport.className = 'sf-lb-viewport';
    const img = document.createElement('img');
    img.alt = alt || '';
    img.draggable = false;
    viewport.append(img);
    wrap.append(viewport);
    if (caption) {
      const cap = document.createElement('div');
      cap.className = 'sf-lb-caption';
      cap.textContent = caption;
      wrap.append(cap);
    }

    let scale = 1, tx = 0, ty = 0;
    let dragStart = null, pinchStart = 0, pinchScale = 1, loaded = false;

    const fit = () => {
      if (!loaded || !img.naturalWidth || !viewport.clientWidth || !viewport.clientHeight) return;
      const baseScale = Math.min(viewport.clientWidth / img.naturalWidth, viewport.clientHeight / img.naturalHeight);
      const w = img.naturalWidth * baseScale * scale;
      const h = img.naturalHeight * baseScale * scale;
      const maxX = Math.max(0, (w - viewport.clientWidth) / 2);
      const maxY = Math.max(0, (h - viewport.clientHeight) / 2);
      tx = Math.max(-maxX, Math.min(maxX, tx));
      ty = Math.max(-maxY, Math.min(maxY, ty));
      img.style.width = `${w}px`;
      img.style.height = `${h}px`;
      img.style.transform = `translate(-50%, -50%) translate(${tx}px, ${ty}px)`;
      updateZoomLabel();
    };

    const setScale = (next) => {
      scale = Math.max(1, Math.min(6, next));
      if (scale <= 1.01) { scale = 1; tx = 0; ty = 0; }
      fit();
    };

    const span = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    viewport.addEventListener('dblclick', () => setScale(scale > 1.05 ? 1 : 2));

    // Mouse drag when zoomed
    let pointerDown = null;
    viewport.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch' || scale <= 1.05) return;
      pointerDown = { x: e.clientX, y: e.clientY, ox: tx, oy: ty };
      viewport.setPointerCapture?.(e.pointerId);
    });
    viewport.addEventListener('pointermove', e => {
      if (!pointerDown) return;
      tx = pointerDown.ox + (e.clientX - pointerDown.x);
      ty = pointerDown.oy + (e.clientY - pointerDown.y);
      fit();
    });
    viewport.addEventListener('pointerup', () => { pointerDown = null; });
    viewport.addEventListener('pointercancel', () => { pointerDown = null; });

    // Touch pinch, pan, and horizontal swipe when at 1x
    viewport.addEventListener('touchstart', e => {
      if (e.touches.length === 1) {
        dragStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, ox: tx, oy: ty };
        pinchStart = 0;
      } else if (e.touches.length === 2) {
        pinchStart = span(e.touches);
        pinchScale = scale;
        dragStart = null;
      }
    }, { passive: true });

    viewport.addEventListener('touchmove', e => {
      if (e.touches.length === 2 && pinchStart > 0) {
        e.preventDefault();
        setScale(pinchScale * (span(e.touches) / pinchStart));
      } else if (e.touches.length === 1 && dragStart && scale > 1.05) {
        e.preventDefault();
        tx = dragStart.ox + (e.touches[0].clientX - dragStart.x);
        ty = dragStart.oy + (e.touches[0].clientY - dragStart.y);
        fit();
      }
    }, { passive: false });

    viewport.addEventListener('touchend', e => {
      if (dragStart && scale <= 1.05 && e.touches.length === 0 && e.changedTouches.length === 1) {
        const dx = e.changedTouches[0].clientX - dragStart.x;
        const dy = e.changedTouches[0].clientY - dragStart.y;
        if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.8) {
          onSwipe?.(dx < 0 ? 1 : -1);
        }
      }
      dragStart = null;
      pinchStart = 0;
    }, { passive: true });

    viewport.addEventListener('touchcancel', () => { dragStart = null; pinchStart = 0; });
    const ro = new ResizeObserver(fit);
    ro.observe(viewport);

    const missing = () => {
      viewport.innerHTML = '<div class="sf-lb-missing">Full photo unavailable</div>';
    };
    const file = assetKey ? assetStore.file(assetKey) : null;
    if (file) {
      const url = URL.createObjectURL(file);
      activeUrls.add(url);
      img.onload = () => { loaded = true; fit(); };
      img.onerror = () => {
        const fallback = assetStore.thumbSrc(assetKey);
        if (fallback && img.src !== fallback) img.src = fallback;
        else missing();
      };
      img.src = url;
    } else {
      const fallback = assetKey ? assetStore.thumbSrc(assetKey) : '';
      if (fallback) {
        img.onload = () => { loaded = true; fit(); };
        img.onerror = missing;
        img.src = fallback;
      } else {
        viewport.innerHTML = '<div class="sf-lb-missing">Full photo unavailable</div>';
      }
    }

    return {
      el: wrap,
      zoomed: () => scale > 1.05,
      setScale,
      destroy() { img.onload = img.onerror = null; ro.disconnect(); img.removeAttribute('src'); },
    };
  }

  function step(delta) {
    if (sequence.length < 2) return;
    currentIdx = (currentIdx + delta + sequence.length) % sequence.length;
    render();
  }

  function render() {
    releaseStage();
    const entry = sequence[currentIdx];
    const compareBtn = el('[data-lb-compare]');
    const actionsHost = el('[data-lb-actions]');
    actionsHost.replaceChildren();

    el('[data-lb-prev]').disabled = sequence.length < 2;
    el('[data-lb-next]').disabled = sequence.length < 2;
    el('[data-lb-counter]').textContent = `${currentIdx + 1} of ${sequence.length}`;

    if (entry.kind === 'cover') {
      compareBtn.hidden = true;
      const pair = resolveCoverAssignments(batch).bySlotId.get(entry.slot.id);
      const g = pair?.garment;
      const sku = g ? effectiveGarmentSku(batch, g) : '';
      el('[data-lb-heading]').textContent = `Cover ${entry.index + 1}${g ? ` → Pair ${pair.index + 1}${pair.fallback ? ' (original)' : ''}` : ' (Unassigned)'}`;
      el('[data-lb-sub]').textContent = [entry.slot.filename, sku ? `SKU ${sku}` : ''].filter(Boolean).join(' · ');
      stage.classList.remove('is-compare');
      const pane = makeZoomPane({ assetKey: entry.slot.assetKey, alt: `Cover ${entry.index + 1}`, onSwipe: step });
      paneControllers.push(pane);
      stage.append(pane.el);
      return;
    }

    const photo = entry.photo;
    const loc = findGarmentContaining(batch, photo.id);
    const garment = loc?.garment || null;
    const garmentNum = loc ? loc.garmentIndex + 1 : 0;
    const sku = garment ? effectiveGarmentSku(batch, garment) : '';
    const role = effectiveRole(photo);
    const bagSku = effectivePhotoSku(photo);
    const covers = resolveCoverAssignments(batch);
    const assignedCover = garment ? covers.byGarmentId.get(garment.id)?.slot : null;

    el('[data-lb-heading]').textContent = garmentNum
      ? `Pair ${garmentNum}${sku ? ` · SKU ${sku}` : ''} · Photo #${currentIdx + 1}`
      : `Photo #${currentIdx + 1}`;
    el('[data-lb-sub]').textContent = [
      role === 'bag' ? `Bag sticker${bagSku ? ' ' + bagSku : ''}` : role,
      isExcludedFromListing(photo) ? 'Excluded from listing' : 'Included in listing',
      formatCaptureTime(photo.metadata?.captureTime),
      photo.filename,
    ].filter(Boolean).join(' · ');

    compareBtn.hidden = !assignedCover;
    compareBtn.textContent = comparing ? 'Single view' : 'Compare cover';
    compareBtn.setAttribute('aria-pressed', String(comparing && Boolean(assignedCover)));

    if (comparing && assignedCover) {
      stage.classList.add('is-compare');
      const coverPane = makeZoomPane({
        assetKey: assignedCover.assetKey,
        alt: 'Edited cover',
        caption: `Edited cover (${assignedCover.filename})`,
        onSwipe: step,
      });
      const origPane = makeZoomPane({
        assetKey: photo.assetKey,
        alt: photo.filename,
        caption: `Original #${currentIdx + 1} (${role})`,
        onSwipe: step,
      });
      paneControllers.push(coverPane, origPane);
      stage.append(coverPane.el, origPane.el);
    } else {
      stage.classList.remove('is-compare');
      const pane = makeZoomPane({ assetKey: photo.assetKey, alt: photo.filename, onSwipe: step });
      paneControllers.push(pane);
      stage.append(pane.el);
    }

    if (onAction && garment) {
      const addAction = (label, type, primary = false) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = primary ? 'sf-lb-btn primary' : 'sf-lb-btn';
        b.textContent = label;
        b.onclick = () => {
          onAction({ type, photoId: photo.id });
          render();
        };
        actionsHost.append(b);
      };
      if (loc.photoIndexInGarment > 0) {
        addAction('Start new pair here', 'split');
      }
      addAction(isBagPhoto(photo) ? 'Mark as garment photo' : 'Mark as bag', 'toggle-bag');
      if (!isBagPhoto(photo)) {
        addAction(isExcludedFromListing(photo) ? 'Include in listing' : 'Exclude photo', 'toggle-exclude');
      }
    }
  }

  el('[data-lb-close]').onclick = () => dialog.close();
  el('[data-lb-prev]').onclick = () => step(-1);
  el('[data-lb-next]').onclick = () => step(1);
  el('[data-lb-compare]').onclick = () => { comparing = !comparing; render(); };
  el('[data-lb-zoom]').onclick = () => {
    const scale = paneControllers.some(p => p.zoomed()) ? 1 : 2;
    paneControllers.forEach(p => p.setScale(scale));
  };

  const onKeyDown = e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  };
  dialog.addEventListener('keydown', onKeyDown);

  dialog.addEventListener('close', () => {
    dialog.removeEventListener('keydown', onKeyDown);
    releaseStage();
    dialog.remove();
    onClose();
  });

  document.body.append(dialog);
  dialog.showModal();
  render();
  return dialog;
}
