(() => {
  const root = document.documentElement;
  if (root.dataset.paperflowReady === 'true') return;
  root.dataset.paperflowReady = 'true';

  const THEME_KEY = 'stockflow-paperflow-dark';
  const THEME_COLORS = { paper: '#ffffff', dark: '#211f1e' };
  const PRIMARY_TABS = new Set(['dashboard', 'inventory', 'sales', 'listings']);

  const ICONS = {
    moon:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z"/></svg>',
    sun:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.25"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    dashboard:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>',
    inventory:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m4 7 8-4 8 4-8 4-8-4Z"/><path d="M4 7v10l8 4 8-4V7M12 11v10"/></svg>',
    sales:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 19V5M4 19h16"/><path d="m7 15 4-4 3 2 5-6M15 7h4v4"/></svg>',
    listings:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 17.5 17.5 4l2.5 2.5L6.5 20H4v-2.5Z"/><path d="m14.5 7 2.5 2.5M4 20l5-1"/></svg>',
    more:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  };

  // 1. Theme persistence and toggle (#paperflow-theme-button)
  const actions = document.querySelector('.top-actions');
  const toggle = document.getElementById('paperflow-theme-button') || document.createElement('button');
  toggle.id = 'paperflow-theme-button';
  toggle.type = 'button';
  toggle.setAttribute('aria-label', 'Dark mode');

  function applyTheme(dark) {
    root.dataset.stockflowTheme = dark ? 'dark' : 'paper';
    toggle.setAttribute('aria-pressed', String(dark));
    toggle.title = dark ? 'Switch to paper mode' : 'Switch to dark mode';
    toggle.innerHTML = dark ? ICONS.sun : ICONS.moon;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', dark ? THEME_COLORS.dark : THEME_COLORS.paper);
  }

  let savedDark = false;
  try {
    savedDark = localStorage.getItem(THEME_KEY) === 'true';
  } catch {}
  applyTheme(savedDark);

  if (actions && !toggle.isConnected) {
    actions.append(toggle);
  }

  // 6. Non-blocking Atelier toast system
  const toastStack = document.createElement('div');
  toastStack.className = 'pf-toast-stack';
  toastStack.setAttribute('role', 'status');
  toastStack.setAttribute('aria-live', 'polite');
  toastStack.setAttribute('aria-atomic', 'false');
  document.body.append(toastStack);

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const activeToasts = new Map();

  function removeToastEntry(key, immediate = false) {
    const entry = activeToasts.get(key);
    if (!entry) return;
    clearTimeout(entry.dismissTimer);
    clearTimeout(entry.removeTimer);

    const finish = () => {
      entry.el.remove();
      if (activeToasts.get(key) === entry) {
        activeToasts.delete(key);
      }
    };

    if (immediate || reducedMotionQuery.matches) {
      finish();
      return;
    }

    entry.el.classList.remove('show');
    entry.el.classList.add('pf-toast-leaving');
    entry.el.dataset.leaving = 'true';
    entry.removeTimer = setTimeout(finish, 190);
  }

  function showToast(message, options = {}) {
    const text = String(message ?? '').trim();
    if (!text) return null;

    const { id = null, duration = 2400, tone = null } = options || {};
    const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 2400;
    const key = id != null && String(id) !== '' ? `id:${id}` : Symbol('pf-toast');

    if (activeToasts.has(key)) {
      const existing = activeToasts.get(key);
      clearTimeout(existing.dismissTimer);
      clearTimeout(existing.removeTimer);
      existing.el.textContent = text;
      if (tone) existing.el.dataset.tone = String(tone);
      else delete existing.el.dataset.tone;
      existing.el.classList.remove('pf-toast-leaving', 'leaving');
      delete existing.el.dataset.leaving;
      existing.el.classList.add('show');
      existing.dismissTimer = setTimeout(() => removeToastEntry(key), safeDuration);
      return existing.el;
    }

    while (activeToasts.size >= 3) {
      const oldestKey = activeToasts.keys().next().value;
      removeToastEntry(oldestKey, true);
    }

    const el = document.createElement('div');
    el.className = 'pf-toast';
    if (id != null && String(id) !== '') {
      el.dataset.pfToastId = String(id);
    }
    if (tone) {
      el.dataset.tone = String(tone);
    }
    el.textContent = text;
    toastStack.append(el);

    const entry = {
      el,
      dismissTimer: setTimeout(() => removeToastEntry(key), safeDuration),
      removeTimer: null,
    };
    activeToasts.set(key, entry);

    if (reducedMotionQuery.matches) {
      el.classList.add('show');
    } else {
      requestAnimationFrame(() => {
        if (activeToasts.get(key) === entry) {
          el.classList.add('show');
        }
      });
    }

    return el;
  }

  window.addEventListener('stockflow:toast', (event) => {
    const detail = event?.detail;
    if (typeof detail === 'string') {
      showToast(detail);
    } else if (detail && typeof detail === 'object') {
      showToast(detail.message, { id: detail.id, duration: detail.duration, tone: detail.tone });
    }
  });

  toggle.addEventListener('click', () => {
    const dark = root.dataset.stockflowTheme !== 'dark';
    applyTheme(dark);
    try {
      localStorage.setItem(THEME_KEY, String(dark));
    } catch {}
    requestAnimationFrame(() => window.syncBottomNavIndicator?.());
    showToast(dark ? 'Dark mode enabled' : 'Paper mode enabled', { id: 'theme' });
  });

  // 2. Keep bottom navigation indicator synced once PaperFlow theme styles load
  requestAnimationFrame(() => window.syncBottomNavIndicator?.());

  // 3. Cmd/Ctrl+K global search shortcut hint
  const openGlobalSearch = document.getElementById('openGlobalSearch');
  const globalSearch = document.getElementById('globalSearch');
  if (openGlobalSearch && !openGlobalSearch.querySelector('.pf-kbd-hint, .pf-search-kbd')) {
    const isApple = /Mac|iPhone|iPad|iPod/i.test(
      navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || ''
    );
    const kbd = document.createElement('kbd');
    kbd.className = 'pf-kbd-hint';
    kbd.setAttribute('aria-hidden', 'true');
    kbd.textContent = isApple ? '⌘K' : 'Ctrl K';
    openGlobalSearch.append(kbd);
  }

  // 4. Keyboard shortcuts: Cmd/Ctrl+K search + universal Escape dismissal
  function hasOpenPopover() {
    return Boolean(
      document.querySelector(
        '.custom-select-menu:not([hidden]), .date-calendar:not([hidden]), .month-picker-popover'
      )
    );
  }

  let popoverWasOpenOnEscape = false;
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        popoverWasOpenOnEscape = hasOpenPopover();
      }
    },
    true
  );

  document.addEventListener('keydown', (e) => {
    if (
      !e.defaultPrevented &&
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      !e.isComposing &&
      e.key.toLowerCase() === 'k'
    ) {
      if (!globalSearch && !openGlobalSearch) return;
      e.preventDefault();
      if (globalSearch?.open) {
        globalSearch.close();
      } else {
        openGlobalSearch?.click();
      }
      return;
    }

    if (e.key !== 'Escape') return;
    const hadPopover = popoverWasOpenOnEscape;
    popoverWasOpenOnEscape = false;

    if (e.defaultPrevented || e.isComposing) return;
    if (document.querySelector('dialog[open]')) return;
    if (hadPopover || hasOpenPopover()) return;

    const modalBackdrop = document.getElementById('modalback');
    if (modalBackdrop && modalBackdrop.classList.contains('show')) {
      if (modalBackdrop.querySelector('#bundleListingSession')) return;
      const closeModalBtn = document.getElementById('closeModal');
      if (closeModalBtn) {
        e.preventDefault();
        closeModalBtn.click();
      }
    }
  });
})();
