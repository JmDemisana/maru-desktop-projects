(() => {
  // Disable ONLY Facebook's `sw?s=push` Service Worker across frames in embedded WebView2:
  // when active, it intercepts `/static_resources/webworker/init_script/?worker_type=MODULE`
  // (`$__swbundle__MAWMainV4WebWorkerBundle`) and deadlocks Messenger's E2EE Module WebWorker
  // bootstrap with 10s timeouts on subsequent launches. Leave `window.caches` (`media_storage_v2_*`)
  // and non-push workers completely untouched.
  try {
    if (/(?:^|\.)(?:facebook|messenger)\.com$/i.test(location.hostname)) {
      const isFbPushSwUrl = (rawUrl) => {
        try {
          const u = new URL(String(rawUrl || ''), location.href);
          if (!/(?:^|\.)(?:facebook|messenger)\.com$/i.test(u.hostname)) return false;
          if (!/^\/sw(?:\.js)?$/i.test(u.pathname)) return false;
          const s = u.searchParams.get('s');
          return !s || s.toLowerCase() === 'push';
        } catch {
          return /^\/sw(?:\.js)?(?:\?.*s=push)?$/i.test(String(rawUrl || ''));
        }
      };
      if (typeof ServiceWorkerContainer !== 'undefined' && ServiceWorkerContainer.prototype) {
        const origProtoRegister = ServiceWorkerContainer.prototype.register;
        const guardedRegister = function (scriptURL, options) {
          if (isFbPushSwUrl(scriptURL)) {
            return Promise.reject(new DOMException('Facebook push ServiceWorker disabled in desktop client', 'SecurityError'));
          }
          return origProtoRegister.call(this, scriptURL, options);
        };
        guardedRegister.__bfSwGuarded = true;
        try {
          Object.defineProperty(ServiceWorkerContainer.prototype, 'register', {
            value: guardedRegister,
            writable: true,
            configurable: true,
          });
        } catch {
          ServiceWorkerContainer.prototype.register = guardedRegister;
        }
      }
      if ('serviceWorker' in navigator && navigator.serviceWorker) {
        navigator.serviceWorker
          .getRegistrations?.()
          ?.then((regs) => {
            for (const reg of regs) {
              const scriptUrl = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
              if (scriptUrl && isFbPushSwUrl(scriptUrl)) {
                reg.unregister().catch(() => {});
              }
            }
          })
          .catch(() => {});
      }
    }
  } catch {}

  if (window !== window.top) return;
  if (
    location.protocol !== 'https:' ||
    !/^(?:www\.|web\.)?facebook\.com$|^(?:www\.)?messenger\.com$/i.test(location.hostname)
  ) {
    return;
  }
  if (window.__betterFacebookBooted) return;
  window.__betterFacebookBooted = true;

  // Request persistent storage so Chromium's QuotaManager never evicts Messenger's E2EE
  // IndexedDB databases (`messenger_web_ebdb_v1_*`, `messenger_web_signal_v3_*`) under disk pressure.
  try {
    navigator.storage?.persisted?.()?.then((already) => {
      if (!already) navigator.storage?.persist?.()?.catch?.(() => {});
    })?.catch?.(() => {});
  } catch {}

  const MESSENGER_THREAD_SELECTOR =
    'a[href*="/messages/e2ee/t/"], a[href*="/messages/t/"], a[href*="/messages/archived/t/"], a[href*="/messages/requests/t/"], a[href*="/messages/filtered/t/"], a[href^="/e2ee/t/"], a[href^="/t/"]';

  function openStartupMessengerThread() {
    const requested = window.__BF_STARTUP_MESSENGER_THREAD__;
    delete window.__BF_STARTUP_MESSENGER_THREAD__;
    if (!requested || !requested.url) return;

    let target;
    try {
      target = new URL(requested.url);
    } catch {
      return;
    }
    if (target.origin !== location.origin) return;
    if (location.hash === '#__bf_native_messenger_thread' &&
        normPath(target.pathname) === normPath(location.pathname) && target.search === location.search) {
      history.replaceState(history.state, '', target.href);
      return;
    }
    if (normPath(location.pathname) !== '/messages' && !isMessengerHost(location.hostname)) return;
    const startupMarker = '__bf_opened_startup_messenger_thread';
    try {
      if (sessionStorage.getItem(startupMarker) === requested.id) return;
      sessionStorage.setItem(startupMarker, requested.id);
    } catch {
      return;
    }

    const deadline = Date.now() + 14000;
    const matches = url => url.origin === target.origin &&
      normPath(url.pathname) === normPath(target.pathname) &&
      url.search === target.search && url.hash === target.hash;
    let userClickedAway = false;
    const onUserClick = (ev) => {
      if (ev.isTrusted && ev.target?.closest?.('a[href]')) userClickedAway = true;
    };
    window.addEventListener('click', onUserClick, true);
    const cleanup = () => window.removeEventListener('click', onUserClick, true);
    let linkReadyAt = 0;
    let inboxPopulatedAt = 0;
    function openNativeFallback() {
      cleanup();
      const fallback = new URL(target);
      fallback.hash = '__bf_native_messenger_thread';
      location.replace(fallback.href);
    }
    function followThreadLink() {
      let curUrl;
      try {
        curUrl = new URL(location.href);
      } catch {
        cleanup();
        return;
      }
      if (matches(curUrl) || userClickedAway || (!isMessengerPath(curUrl.pathname) && !isMessengerHost(curUrl.hostname))) {
        cleanup();
        return;
      }
      if (Date.now() >= deadline) {
        openNativeFallback();
        return;
      }
      const visibleThreadLinks = document.readyState !== 'loading'
        ? [...document.querySelectorAll(MESSENGER_THREAD_SELECTOR)].filter(
            anchor => anchor.getClientRects().length && ['', '_self'].includes(anchor.target)
          )
        : [];
      const link = visibleThreadLinks.find(anchor => {
        try {
          return matches(new URL(anchor.href, location.href));
        } catch {
          return false;
        }
      });
      if (!link) {
        linkReadyAt = 0;
        if (visibleThreadLinks.length >= 5) {
          if (!inboxPopulatedAt) inboxPopulatedAt = Date.now();
          else if (Date.now() - inboxPopulatedAt >= 3200) {
            openNativeFallback();
            return;
          }
        }
      } else {
        inboxPopulatedAt = 0;
        if (!linkReadyAt) {
          linkReadyAt = Date.now() + (document.readyState === 'complete' ? 2400 : 3200);
        }
      }
      const ready = link && Date.now() >= linkReadyAt;
      if (ready) {
        const blockUnhydratedLink = event => {
          if (event.composedPath().includes(link)) event.preventDefault();
        };
        window.addEventListener('click', blockUnhydratedLink);
        try {
          link.click();
        } finally {
          window.removeEventListener('click', blockUnhydratedLink);
        }
      }
      try {
        if (!matches(new URL(location.href))) setTimeout(followThreadLink, ready ? 800 : 250);
        else cleanup();
      } catch {
        cleanup();
      }
    }
    setTimeout(followThreadLink, 250);
  }

  openStartupMessengerThread();

  // Capture Tauri invoke reference once at script initialization so later page scripts cannot hook it.
  const tauriCore = window.__TAURI__?.core;
  const boundInvoke = typeof tauriCore?.invoke === 'function' ? tauriCore.invoke.bind(tauriCore) : null;
  const invoke = (...args) => (boundInvoke ? boundInvoke(...args) : window.__TAURI__?.core?.invoke?.(...args));

  const DEFAULT_SETTINGS = {
    preferredFbOrigin: 'https://www.facebook.com',
    feedColumns: 1,
    blockAds: true,
    hideSuggested: true,
    hideReels: true,
    hideStories: false,
    hideFriendRequestNotifs: true,
    blockAutoplay: true,
    sidebarCollapsed: false,
  };

  const initialInjectedSettings = window.__BF_INITIAL_SETTINGS__ || {};
  try { delete window.__BF_INITIAL_SETTINGS__; } catch {}
  let cfg = Object.assign({}, DEFAULT_SETTINGS, initialInjectedSettings);
  let blockedCount = 0;
  let booted = false;
  let receivedSettings = false;

  const FRIEND_REQ_TYPE_RE = /^(?:friend|friend_request|friendship_request|friend_add|friending_request|jewel_friend_request|friend_confirmed|friend_accepted|friend_request_accepted)$/i;
  const FRIEND_REQ_HREF_RE = /\/friends\/requests(?:[/?#]|$)|[?&]notif_t=(?:friend|friend_request|friendship_request|friend_add|friending_request|jewel_friend_request|friend_confirmed|friend_accepted|friend_request_accepted)\b/i;
  const FRIEND_REQ_TEXT_RE = /(?:\bsent you (?:a )?friend requests?\b|\b(?:accepted|approved|confirmed|responded to) (?:your|[^.!?]{1,60}['’]s) friend request\b|\byou(?:'re|’re| are) now friends with\b|\byou and [^.!?]{1,80} are now friends\b|\byou have (?:\d+|a new|an?) (?:pending )?friend requests?\b|\b(?:\d+\s+)?new friend requests?\b|\bfriend request from\b|\bpending friend requests?\b|\bview friend requests?\b|\bwants? to be your friend\b|\badded you as a friend\b|\bnagpadala(?:\s+sa\s+iyo)?\s+ng\s+friend request\b|\b(?:tinanggap|kinumpirma)\b[^.!?]{0,60}\bfriend request\b|\bmay\s+(?:bagong\s+)?friend request\s+ka\b)/i;
  const COMMENT_OR_POST_CONTEXT_RE = /\b(?:commented on|replied to|mentioned you|tagged you|shared (?:a|your)|reacted to|posted in|wrote on|nagkomento|sumagot|binanggit ka|nag-post|ibinahagi)\b/i;

  // ── 0. Native WebView2 Notification Integration (Facebook & Messenger) ────
  function isFriendRequestAlertText(text, url = '') {
    if (!cfg.hideFriendRequestNotifs) return false;
    if (url && FRIEND_REQ_HREF_RE.test(url)) return true;
    const norm = String(text || '').replace(/[\u200B-\u200F\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
    if (!norm) return false;
    const match = FRIEND_REQ_TEXT_RE.exec(norm);
    if (!match) return false;
    const prefix = norm.slice(0, match.index);
    return !/["“”]/.test(prefix) && !COMMENT_OR_POST_CONTEXT_RE.test(prefix);
  }

  let requestedNativeNotifPerm = false;
  try {
    const NativeNotification = window.Notification;
    if (typeof NativeNotification === 'function') {
      const BetterFbNotification = function Notification(title, options) {
        const opts = options && typeof options === 'object' ? options : undefined;
        const body = opts?.body ?? '';
        const dataUrl =
          (typeof opts?.data === 'string' && /^https?:|^\//.test(opts.data) && opts.data) ||
          opts?.data?.url ||
          opts?.data?.href ||
          opts?.data?.uri ||
          '';
        if (isFriendRequestAlertText(`${title ?? ''} ${body}`, dataUrl)) {
          const stub = new EventTarget();
          stub.title = String(title ?? '');
          stub.body = String(body ?? '');
          stub.tag = String(opts?.tag ?? '');
          stub.data = opts?.data ?? null;
          stub.onclick = null;
          stub.onclose = null;
          stub.onerror = null;
          stub.onshow = null;
          stub.close = () => {};
          return stub;
        }
        const instance = opts ? new NativeNotification(title, opts) : new NativeNotification(title);
        try {
          instance.addEventListener('click', () => {
            invoke('focus_main_window')?.catch(() => {});
          });
        } catch {}
        return instance;
      };
      BetterFbNotification.prototype = NativeNotification.prototype;
      Object.defineProperty(BetterFbNotification, 'permission', {
        get: () => NativeNotification.permission,
        configurable: true,
      });
      if ('maxActions' in NativeNotification) {
        Object.defineProperty(BetterFbNotification, 'maxActions', {
          get: () => NativeNotification.maxActions,
          configurable: true,
        });
      }
      BetterFbNotification.requestPermission = (...args) =>
        NativeNotification.requestPermission.apply(NativeNotification, args);
      Object.defineProperty(window, 'Notification', {
        value: BetterFbNotification,
        writable: true,
        configurable: true,
      });
    }
  } catch {}

  function getMasonryPreloadPx(cols = Number(cfg.feedColumns) || 1) {
    const c = Math.min(3, Math.max(1, Number(cols) || 1));
    if (c <= 1) return 320;
    return c === 2 ? 1400 : 2200;
  }

  function getSentinelPreloadPx(cols = Number(cfg.feedColumns) || 1) {
    const c = Math.min(3, Math.max(1, Number(cols) || 1));
    if (c <= 1) return 400;
    return c === 2 ? 2200 : 3400;
  }

  function buildBoostedRootMargin(rawMargin, cols) {
    const targetBottom = getSentinelPreloadPx(cols);
    if (typeof rawMargin !== 'string' || !rawMargin.trim()) {
      return `0px 0px ${targetBottom}px 0px`;
    }
    const parts = rawMargin.trim().split(/\s+/);
    const top = parts[0] || '0px';
    const right = parts[1] ?? top;
    const bottom = parts[2] ?? top;
    const left = parts[3] ?? right;
    const m = bottom.match(/^(-?\d+(?:\.\d+)?)px$/i);
    const curPx = m ? parseFloat(m[1]) : 0;
    if (Number.isFinite(curPx) && curPx >= targetBottom) return rawMargin;
    return `${top} ${right} ${targetBottom}px ${left}`;
  }

  function canPromoteObserverMargin(rawMargin, cols) {
    if (typeof rawMargin !== 'string' || !rawMargin.trim()) return true;
    const parts = rawMargin.trim().split(/\s+/);
    const bottom = parts[2] ?? parts[0] ?? '0px';
    const m = bottom.match(/^(-?\d+(?:\.\d+)?)px$/i);
    if (!m) return false;
    const px = parseFloat(m[1]);
    return px >= -20 && px < getSentinelPreloadPx(cols);
  }

  // Zero-reflow DOM-only tail sentinel detector safe to call inside IntersectionObserver.observe().
  function isFeedTailSentinel(target) {
    if (!target || target.nodeType !== 1 || !isHomeFeedPage()) return false;
    if (
      target.closest(
        '[role="article"], [data-bf-stories-box], [data-bf-full-span], [role="navigation"], [role="complementary"], [role="dialog"], video'
      )
    ) {
      return false;
    }
    const hasLoadingMarker =
      target.matches('[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]') ||
      !!target.querySelector('[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]');
    if (!watchedFeedEl) {
      const main = getVisibleMain();
      return !!(main && main.contains(target) && hasLoadingMarker);
    }
    if (watchedFeedEl.contains(target)) {
      let unit = target;
      while (unit && unit.parentElement !== watchedFeedEl) unit = unit.parentElement;
      if (
        unit &&
        unit.parentElement === watchedFeedEl &&
        unit.querySelector('[data-ad-rendering-role="profile_name"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]')
      ) {
        return false;
      }
      return hasLoadingMarker || (unit && unit.childElementCount <= 2 && (unit.textContent || '').trim().length < 12);
    }
    const main = watchedFeedEl.closest('[role="main"]');
    if (main && main.contains(target)) {
      if (hasLoadingMarker) return true;
      // Only treat sibling sentinels that appear AFTER watchedFeedEl in document order.
      if (watchedFeedEl.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) {
        return target.childElementCount <= 2 && (target.textContent || '').trim().length < 24;
      }
    }
    return false;
  }

  const sentinelReconcilers = new Set();
  function reconcileFeedSentinels() {
    for (const ref of Array.from(sentinelReconcilers)) {
      const fn = typeof WeakRef !== 'undefined' && ref instanceof WeakRef ? ref.deref() : ref;
      if (!fn) {
        sentinelReconcilers.delete(ref);
        continue;
      }
      try { fn(); } catch {}
    }
  }

  // Keep nearby Home Masonry posts from unmounting while scrolling (eliminating voids/jumps)
  // within a bounded ±3200px sliding window so RAM never grows unbounded on 7.6 GB machines,
  // and give ONLY the Home feed tail sentinel 2x / 3x lookahead in multi-column Masonry.
  const IO_KEEP_WINDOW_PX = 3200;
  try {
    const NativeIO = window.IntersectionObserver;
    if (typeof NativeIO === 'function') {
      const mountedFeedTargets = new WeakSet();
      window.IntersectionObserver = function BetterFbIntersectionObserver(callback, options) {
        if (typeof callback !== 'function' || isMessengerPath(location.pathname) || isMessengerHost(location.hostname)) {
          return new NativeIO(callback, options);
        }
        const isViewportObserver =
          !options?.root || options.root === document || options.root === document.documentElement;

        let nativeObserver = null;
        let sentinelObserver = null;
        const wrappedCallback = function (entries, observer) {
          const reportedObserver =
            sentinelObserver && observer === sentinelObserver && nativeObserver ? nativeObserver : observer;
          const cols = Math.min(3, Math.max(1, Number(cfg.feedColumns) || 1));
          if (!booted || !watchedFeedEl || !isViewportObserver || !isHomeFeedPage() || cols <= 1) {
            return callback.call(reportedObserver, entries, reportedObserver);
          }
          const filtered = [];
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const target = entry.target;
            if (
              target &&
              target.nodeType === 1 &&
              watchedFeedEl.contains(target) &&
              target.tagName !== 'VIDEO' &&
              !target.closest('[data-bf-stories-box], [data-bf-full-span], video') &&
              !target.querySelector('video')
            ) {
              let unit = target;
              while (unit && unit.parentElement !== watchedFeedEl) {
                unit = unit.parentElement;
              }
              const isFeedUnit =
                unit &&
                unit.parentElement === watchedFeedEl &&
                !unit.hasAttribute('data-bf-stories-box') &&
                !unit.hasAttribute('data-bf-full-span');
              if (isFeedUnit) {
                const isRealPost = !!unit.querySelector(
                  '[data-ad-rendering-role="profile_name"], [role="article"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]'
                );
                if (entry.isIntersecting) {
                  if (
                    isRealPost ||
                    !target.querySelector('[role="progressbar"], [data-visualcompletion="loading-state"]')
                  ) {
                    mountedFeedTargets.add(target);
                  }
                  filtered.push(entry);
                  continue;
                }
                const topDist = Math.abs(entry.boundingClientRect?.top ?? 0);
                if (isRealPost && mountedFeedTargets.has(target) && topDist <= IO_KEEP_WINDOW_PX) {
                  // Keep nearby cards mounted; let Comet reclaim far-away cards beyond ±3200px.
                  continue;
                }
              }
            }
            filtered.push(entry);
          }
          if (filtered.length > 0) {
            return callback.call(reportedObserver, filtered, reportedObserver);
          }
        };

        nativeObserver = new NativeIO(wrappedCallback, options);
        if (isViewportObserver && canPromoteObserverMargin(options?.rootMargin, 3)) {
          let sentinelCols = 0;
          const nativeTargets = new Set();
          const sentinelTargets = new Set();
          const nativeObserve = nativeObserver.observe;
          const nativeUnobserve = nativeObserver.unobserve;
          const nativeDisconnect = nativeObserver.disconnect;
          const nativeTakeRecords = nativeObserver.takeRecords;

          const ensureSentinelObserver = (cols) => {
            if (!sentinelObserver || sentinelCols !== cols) {
              const prevTargets = Array.from(sentinelTargets);
              sentinelObserver?.disconnect();
              sentinelCols = cols;
              const sentinelOpts = Object.assign({}, options || {}, {
                rootMargin: buildBoostedRootMargin(options?.rootMargin, cols),
              });
              sentinelObserver = new NativeIO(wrappedCallback, sentinelOpts);
              for (const t of prevTargets) {
                if (t.isConnected) sentinelObserver.observe(t);
                else sentinelTargets.delete(t);
              }
            }
          };

          const reconcile = () => {
            const cols = Math.min(3, Math.max(1, Number(cfg.feedColumns) || 1));
            const onHome = isHomeFeedPage();
            for (const t of Array.from(nativeTargets)) {
              if (!t.isConnected) {
                nativeTargets.delete(t);
                continue;
              }
              if (cols > 1 && onHome && isFeedTailSentinel(t)) {
                nativeUnobserve.call(nativeObserver, t);
                nativeTargets.delete(t);
                ensureSentinelObserver(cols);
                sentinelTargets.add(t);
                sentinelObserver.observe(t);
              }
            }
            for (const t of Array.from(sentinelTargets)) {
              if (!t.isConnected) {
                sentinelTargets.delete(t);
                continue;
              }
              if (cols <= 1 || !onHome) {
                sentinelObserver?.unobserve(t);
                sentinelTargets.delete(t);
                nativeTargets.add(t);
                nativeObserve.call(nativeObserver, t);
              } else if (sentinelCols !== cols) {
                ensureSentinelObserver(cols);
              }
            }
            if (nativeTargets.size === 0 && sentinelTargets.size === 0) {
              sentinelReconcilers.delete(reconcileRef);
            }
          };
          const reconcileRef = typeof WeakRef !== 'undefined' ? new WeakRef(reconcile) : reconcile;
          // Anchor `reconcile` to the observer instance so it lives only as long as the observer does.
          nativeObserver.__bfReconcile = reconcile;

          nativeObserver.observe = function (target) {
            if (!target || target.nodeType !== 1) return nativeObserve.call(this, target);
            const onHome = isHomeFeedPage();
            const cols = Math.min(3, Math.max(1, Number(cfg.feedColumns) || 1));
            if (cols > 1 && onHome && isFeedTailSentinel(target)) {
              nativeTargets.delete(target);
              ensureSentinelObserver(cols);
              sentinelTargets.add(target);
              sentinelReconcilers.add(reconcileRef);
              return sentinelObserver.observe(target);
            }
            sentinelTargets.delete(target);
            if (onHome) {
              if (nativeTargets.size > 48) {
                for (const t of nativeTargets) {
                  if (!t.isConnected) nativeTargets.delete(t);
                }
              }
              nativeTargets.add(target);
              sentinelReconcilers.add(reconcileRef);
            }
            return nativeObserve.call(this, target);
          };

          nativeObserver.unobserve = function (target) {
            nativeTargets.delete(target);
            if (sentinelTargets.delete(target)) {
              sentinelObserver?.unobserve(target);
            }
            if (nativeTargets.size === 0 && sentinelTargets.size === 0) {
              sentinelReconcilers.delete(reconcileRef);
            }
            return nativeUnobserve.call(this, target);
          };

          nativeObserver.disconnect = function () {
            nativeTargets.clear();
            sentinelTargets.clear();
            sentinelReconcilers.delete(reconcileRef);
            sentinelObserver?.disconnect();
            return nativeDisconnect.call(this);
          };

          nativeObserver.takeRecords = function () {
            const a = nativeTakeRecords.call(this) || [];
            const b = sentinelObserver ? sentinelObserver.takeRecords() : [];
            return b.length ? a.concat(b) : a;
          };
        }
        return nativeObserver;
      };
      window.IntersectionObserver.prototype = NativeIO.prototype;
    }
  } catch {}

  invoke('get_fb_settings')
    ?.then((loaded) => {
      if (!receivedSettings) window.__bfApplySettings(loaded);
    })
    .catch(() => {});

  window.__bfApplySettings = (next) => {
    if (!next || typeof next !== 'object') return;
    receivedSettings = true;
    const previous = cfg;
    cfg = Object.assign({}, DEFAULT_SETTINGS, next);
    if (!booted) return;

    const filterChanged = cfg.blockAds !== previous.blockAds || cfg.hideSuggested !== previous.hideSuggested ||
      cfg.hideReels !== previous.hideReels || cfg.hideStories !== previous.hideStories;
    const notifFilterChanged = cfg.hideFriendRequestNotifs !== previous.hideFriendRequestNotifs;
    const columnsChanged = cfg.feedColumns !== previous.feedColumns;
    if (cfg.blockAutoplay !== previous.blockAutoplay) {
      const updateVideo = cfg.blockAutoplay ? limitVideoPreload : restoreVideoPreload;
      document.querySelectorAll('video').forEach(updateVideo);
    }
    if (filterChanged || notifFilterChanged || columnsChanged) {
      syncDataAttributes();
      if (filterChanged && (cfg.blockAds || cfg.hideReels || cfg.hideSuggested)) {
        document.querySelectorAll('[data-bf-hidden]').forEach(countHiddenUnit);
      }
      if (notifFilterChanged) {
        if (cfg.hideFriendRequestNotifs) scheduleScan();
        else detachNotifObserver();
      }
      if (filterChanged || columnsChanged) {
        if (columnsChanged) reconcileFeedSentinels();
        scheduleMasonryLayout(columnsChanged);
      }
    }
    if (isAuthScreen()) syncAuthPersonalization();
  };

  window.__bfOnSuspend = () => {
    const onMessenger = isMessengerPage();
    document.querySelectorAll('video, audio').forEach((m) => {
      try {
        // Never mute or pause live WebRTC call streams or Messenger voice notes/ringtones on minimize.
        if (m.srcObject) return;
        if (onMessenger && m.tagName === 'AUDIO') return;
        m.pause();
      } catch {}
    });
  };

  function isFacebookWebHost(host) {
    return /^(?:www\.|web\.)?facebook\.com$/i.test(String(host || ''));
  }

  function isMessengerHost(host) {
    return /^(?:www\.)?messenger\.com$/i.test(String(host || ''));
  }

  function isMessengerPath(pathname) {
    const p = normPath(pathname);
    return p === '/messages' || p.startsWith('/messages/');
  }

  function getPinnedFbHost() {
    const raw = String(cfg.preferredFbOrigin || '').trim().toLowerCase();
    if (raw === 'https://web.facebook.com' || raw === 'web.facebook.com') {
      return 'web.facebook.com';
    }
    if (raw === 'https://www.facebook.com' || raw === 'www.facebook.com') {
      return 'www.facebook.com';
    }
    return isFacebookWebHost(location.hostname) ? location.hostname : 'www.facebook.com';
  }

  function normalizeFbUrl(targetUrl) {
    let parsed;
    try {
      parsed = new URL(targetUrl, location.origin);
    } catch {
      return null;
    }
    if (isFacebookWebHost(parsed.hostname)) {
      parsed.hostname = getPinnedFbHost();
    }
    return parsed;
  }

  function openCleanMessengerUrl(targetHref) {
    const normalized = normalizeFbUrl(targetHref);
    const dest = normalized ? normalized.href : targetHref;
    const req = invoke('open_messenger_route', { url: dest });
    if (req && typeof req.catch === 'function') {
      req.catch(() => location.assign(dest));
    } else {
      location.assign(dest);
    }
  }

  function normPath(pathname) {
    return (pathname || '/').replace(/\/+$/, '') || '/';
  }

  let navigationId = 0;
  window.__bfSpaNavigate = (targetUrl) => {
    const requestId = ++navigationId;
    const parsed = normalizeFbUrl(targetUrl);
    if (!parsed) return;

    const before = location.href;
    const targetPath = normPath(parsed.pathname);
    if (
      parsed.origin === location.origin &&
      targetPath === normPath(location.pathname) &&
      parsed.search === location.search &&
      parsed.hash === location.hash
    ) {
      if (isHomeFeedPage()) {
        window.scrollTo({ top: 0, behavior: 'instant' });
        location.reload();
      }
      return;
    }

    // Always perform a clean document load when entering Messenger from another Facebook tab
    // so Messenger's E2EE WebWorker initializes cleanly instead of reusing a Home-tab worker,
    // and when entering /friends so Facebook's left Friends sidebar hydrates reliably.
    const enteringMessenger =
      isMessengerPath(targetPath) && !isMessengerPath(location.pathname);
    const enteringFriends =
      isFriendsSectionPath(targetPath) && !isFriendsSectionPath(location.pathname);
    if (enteringMessenger) {
      openCleanMessengerUrl(parsed.href);
      return;
    }
    if (enteringFriends) {
      location.assign(parsed.href);
      return;
    }

    if (parsed.origin === location.origin && !parsed.hash) {
      const links = document.querySelectorAll(
        '[data-bf-masthead="1"] a[href], div[role="banner"] a[href], [role="navigation"] a[href]'
      );
      for (const link of links) {
        const rawHref = link.getAttribute('href');
        if (!rawHref || rawHref === '#' || link.hasAttribute('aria-haspopup') || link.target === '_blank') continue;
        const linkUrl = normalizeFbUrl(link.href || rawHref);
        if (!linkUrl || linkUrl.origin !== location.origin) continue;
        if (normPath(linkUrl.pathname) !== targetPath) continue;
        if (parsed.search ? linkUrl.search !== parsed.search : linkUrl.search) continue;
        link.click();
        // The link may have rendered before Facebook attached its navigation handler.
        setTimeout(() => {
          if (requestId === navigationId && location.href === before) location.assign(parsed.href);
        }, 420);
        return;
      }
    }
    location.assign(parsed.href);
  };

  // ── 1. Passive GraphQL Ad Sniffer (Home Feed text responses only) ──────────
  const knownSponsoredIds = new Set();

  try {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__bfIsGraphql = String(url || '').includes('/api/graphql');
      return origOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.send = function (...args) {
      if (this.__bfIsGraphql && cfg.blockAds && isHomeFeedPage()) {
        this.addEventListener('load', function () {
          try {
            if (!cfg.blockAds || !isHomeFeedPage()) return;
            if (this.responseType && this.responseType !== 'text') return;
            const txt = this.responseText;
            if (!txt || (!txt.includes('"SPONSORED"') && !txt.includes('"sponsored_data":{'))) {
              return;
            }
            for (const line of txt.split('\n')) {
              if (!line.includes('"SPONSORED"') && !line.includes('"sponsored_data":{')) continue;
              collectSponsoredIds(line);
            }
          } catch {}
        }, { once: true });
      }
      return origSend.apply(this, args);
    };
  } catch {}

  function hasNonEmptySponsoredData(sd) {
    if (!sd || typeof sd !== 'object' || Array.isArray(sd)) return false;
    for (const k in sd) {
      if (Object.prototype.hasOwnProperty.call(sd, k)) return true;
    }
    return false;
  }

  function collectSponsoredIds(line) {
    let data;
    try {
      data = JSON.parse(line.replace(/^\s*for\s*\(;;\);/, ''));
    } catch {
      return;
    }

    const pending = [data];
    while (pending.length > 0) {
      const node = pending.pop();
      if (!node || typeof node !== 'object') continue;
      if (
        node.category === 'SPONSORED' ||
        hasNonEmptySponsoredData(node.sponsored_data) ||
        node.is_sponsored === true
      ) {
        for (const value of [node.post_id, node.story?.post_id, node.ad_id, node.sponsored_data?.ad_id]) {
          if (typeof value !== 'string' || !/^\d{10,}$/.test(value) || knownSponsoredIds.has(value)) continue;
          knownSponsoredIds.add(value);
          if (knownSponsoredIds.size > 2048) knownSponsoredIds.delete(knownSponsoredIds.values().next().value);
          sponsoredIdsDirty = true;
        }
      }
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const child = node[i];
          if (child && typeof child === 'object') pending.push(child);
        }
      } else {
        for (const key in node) {
          if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
          const child = node[key];
          if (child && typeof child === 'object') pending.push(child);
        }
      }
    }
    if (sponsoredIdsDirty && !document.hidden) scheduleScan();
  }

  // ── 2. External Link & Redirect-Shim Router ────────────────────────────────
  const TRACKING_PARAMS_SET = new Set([
    'fbclid', 'mibextid', 'utm_source', 'utm_medium',
    'utm_campaign', 'utm_term', 'utm_content', 'hrc', '__tn__',
  ]);

  function isRedirectShimUrl(parsed) {
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (
      host === 'l.facebook.com' ||
      host === 'lm.facebook.com' ||
      host === 'l.messenger.com' ||
      host === 'lm.messenger.com'
    ) {
      return true;
    }
    // Never unwrap `/flx/warn`: that is Meta's unsafe/phishing link warning interstitial.
    return (
      (host === 'facebook.com' ||
        host.endsWith('.facebook.com') ||
        host === 'messenger.com' ||
        host.endsWith('.messenger.com')) &&
      path === '/l.php'
    );
  }

  function unwrapFacebookUrl(rawHref) {
    let parsed;
    try {
      parsed = new URL(rawHref, location.href);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

    for (let hop = 0; hop < 3; hop++) {
      if (!isRedirectShimUrl(parsed)) break;
      const target = parsed.searchParams.get('u') || parsed.searchParams.get('href');
      if (!target) break;
      try {
        parsed = new URL(target);
      } catch {
        return null;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    }

    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_PARAMS_SET.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed;
  }

  function isInternalFacebookHost(hostname) {
    const h = hostname.toLowerCase();
    if (
      h === 'l.facebook.com' ||
      h === 'lm.facebook.com' ||
      h === 'l.messenger.com' ||
      h === 'lm.messenger.com'
    ) {
      return false;
    }
    return (
      h === 'facebook.com' ||
      h.endsWith('.facebook.com') ||
      h === 'messenger.com' ||
      h.endsWith('.messenger.com') ||
      h === 'fbcdn.net' ||
      h.endsWith('.fbcdn.net') ||
      h === 'facebook.net' ||
      h.endsWith('.facebook.net') ||
      h === 'fb.com' ||
      h.endsWith('.fb.com') ||
      h === 'meta.com' ||
      h.endsWith('.meta.com') ||
      h === 'fbsbx.com' ||
      h.endsWith('.fbsbx.com')
    );
  }

  function isFriendsSectionPath(pathname) {
    return /^\/friends(?:\/|$)/i.test(pathname || '');
  }

  function handleAnchorEvent(event) {
    if (event.defaultPrevented) return;
    if (event.type === 'auxclick' && event.button !== 1) return;
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const anchor = target.closest('a[href]');
    if (!anchor || anchor.hasAttribute('download')) return;
    const rawHref = anchor.getAttribute('href');
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;

    const candidateHref = anchor.href || rawHref;
    const resolved = unwrapFacebookUrl(candidateHref);
    if (!resolved) {
      // Block redirect shims that tried to unwrap into a non-HTTP(S) scheme (e.g. javascript:/file:).
      try {
        const rawUrl = new URL(candidateHref, location.href);
        if (isRedirectShimUrl(rawUrl)) {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
        }
      } catch {}
      return;
    }
    if (!isInternalFacebookHost(resolved.hostname)) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      invoke('open_external_url', { url: resolved.href })?.catch(() => {});
      return;
    }
    // Intercept plain clicks on internal Facebook links to preserve origin pinning and clean loads.
    if (
      event.type === 'click' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.altKey &&
      isFacebookWebHost(resolved.hostname)
    ) {
      if (isMessengerPath(resolved.pathname) && !isMessengerPath(location.pathname) && !isAuthScreen()) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        openCleanMessengerUrl(resolved.href);
        return;
      }
      if (isFriendsSectionPath(resolved.pathname) && !isFriendsSectionPath(location.pathname)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const targetUrl = normalizeFbUrl(resolved.href);
        location.assign((targetUrl || resolved).href);
        return;
      }
      const pinnedHost = getPinnedFbHost();
      const isAuthPath = /^\/(?:login|logout|checkpoint|recover|two_step_verification|two_factor|authentication|reg|r\.php|confirmemail|oauth|dialog\/oauth|privacy\/consent)(?:\/|$|\.)/i.test(
        resolved.pathname
      );
      if (!isAuthPath && resolved.hostname.toLowerCase() !== pinnedHost.toLowerCase()) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const targetUrl = normalizeFbUrl(resolved.href);
        location.assign((targetUrl || resolved).href);
      }
    }
  }

  document.addEventListener('click', handleAnchorEvent, true);
  document.addEventListener('auxclick', handleAnchorEvent, true);

  const nativeWindowOpen = window.open;
  window.open = function (url, targetName, features, ...rest) {
    const rawStr = url instanceof URL ? url.href : typeof url === 'string' ? url.trim() : '';
    const isSizedPopup = typeof features === 'string' && /\b(?:width|height)\s*=/i.test(features);
    if (rawStr && !rawStr.startsWith('about:') && !rawStr.startsWith('blob:') && !isSizedPopup) {
      const resolved = unwrapFacebookUrl(rawStr);
      if (resolved && !isInternalFacebookHost(resolved.hostname)) {
        invoke('open_external_url', { url: resolved.href })?.catch(() => {});
        return null;
      }
    }
    return nativeWindowOpen.call(this, url, targetName, features, ...rest);
  };

  // Keyboard & Mouse Back/Forward/Escape/Fullscreen Navigation
  document.addEventListener(
    'keydown',
    (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ',' && !e.repeat) {
        e.preventDefault();
        invoke('set_overlay_open', { open: true, section: 'settings' })?.catch(() => {});
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b' && !e.repeat && !isEditableTarget(e.target)) {
        e.preventDefault();
        invoke('toggle_sidebar_collapse')?.catch(() => {});
        return;
      }
      if (e.key === 'F11' && !e.repeat) {
        e.preventDefault();
        invoke('toggle_main_fullscreen')?.catch(() => {});
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        history.back();
        return;
      }
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        history.forward();
        return;
      }
      if (e.key === 'Escape') {
        closeContextMenu();
        if (isStoriesViewer() && !isEditableTarget(e.target)) {
          closeImmersiveViewer();
        }
      }
    },
    true
  );

  window.addEventListener('mouseup', (e) => {
    if (e.button === 3) {
      e.preventDefault();
      if (isImmersiveViewer()) closeImmersiveViewer();
      else history.back();
    } else if (e.button === 4) {
      e.preventDefault();
      history.forward();
    }
  });

  // ── 3. Clean Native Context Menu (Suppresses Browser Context Menu) ─────────
  let ctxMenuEl = null;

  function getEditableElement(el) {
    const node = el && el.nodeType === 3 ? el.parentElement : el;
    if (!node || typeof node.closest !== 'function') return null;
    const input = node.closest('input, textarea, [contenteditable], [role="textbox"]');
    if (input) {
      if (input.tagName === 'INPUT') {
        const t = (input.getAttribute('type') || 'text').toLowerCase();
        if (['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'image'].includes(t)) {
          return null;
        }
      }
      if (input.getAttribute('contenteditable') === 'false' && !input.isContentEditable) {
        return null;
      }
      return input;
    }
    return node.isContentEditable ? node : null;
  }

  function isEditableTarget(el) {
    return !!getEditableElement(el);
  }

  function ensureEditableProofing(editable) {
    if (!editable || editable.nodeType !== 1) return;
    if (editable.tagName === 'INPUT') {
      const t = (editable.getAttribute('type') || 'text').toLowerCase();
      if (['password', 'email', 'url', 'tel', 'number'].includes(t)) return;
      const ac = (editable.getAttribute('autocomplete') || '').toLowerCase();
      if (ac.includes('one-time-code') || ac.includes('password')) return;
    }
    if (editable.spellcheck === false || editable.getAttribute('spellcheck') === 'false') {
      editable.spellcheck = true;
      editable.setAttribute('spellcheck', 'true');
    }
  }

  // Enable Proofing/Spellcheck as soon as an editable field receives focus (not just on right-click).
  document.addEventListener(
    'focusin',
    (e) => {
      const editable = getEditableElement(e.target);
      if (editable) ensureEditableProofing(editable);
    },
    true
  );

  function copyTextWithFallback(text, toastLabel = '') {
    const done = () => {
      if (toastLabel) showComposerStatus(toastLabel);
    };
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
        document.body?.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        done();
      } catch {}
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  function copyImageToClipboard(img, src) {
    const getPngBlob = async () => {
      const fetchBlob = async () => {
        if (src.startsWith('data:')) {
          const res = await fetch(src);
          if (res.ok) return await res.blob();
        }
        try {
          const res = await fetch(src);
          if (res.ok) return await res.blob();
        } catch {}
        try {
          const res = await fetch(src, { credentials: 'include' });
          if (res.ok) return await res.blob();
        } catch {}
        // Cross-origin Meta CDN fallback through Rust (eliminates CORS / tainted canvas failures).
        if (src.startsWith('https://')) {
          const dataUrl = await invoke('fetch_image_data_url', { url: src });
          if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
            const res = await fetch(dataUrl);
            if (res.ok) return await res.blob();
          }
        }
        throw new Error('Image fetch failed');
      };
      const decodeViaImage = async (blob) => {
        const objUrl = URL.createObjectURL(blob);
        try {
          const decoded = await new Promise((resolve, reject) => {
            const tmp = new Image();
            tmp.onload = () => resolve(tmp);
            tmp.onerror = reject;
            tmp.src = objUrl;
          });
          const canvas = document.createElement('canvas');
          canvas.width = decoded.naturalWidth || decoded.width || 1;
          canvas.height = decoded.naturalHeight || decoded.height || 1;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas 2D context unavailable');
          ctx.drawImage(decoded, 0, 0);
          return canvas;
        } finally {
          URL.revokeObjectURL(objUrl);
        }
      };
      const toPng = async (blob) => {
        if (blob.type === 'image/png') return blob;
        let canvas = null;
        if (typeof createImageBitmap === 'function' && blob.type !== 'image/svg+xml') {
          try {
            const bitmap = await createImageBitmap(blob);
            try {
              canvas = document.createElement('canvas');
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
              const ctx = canvas.getContext('2d');
              if (!ctx) throw new Error('Canvas 2D context unavailable');
              ctx.drawImage(bitmap, 0, 0);
            } finally {
              bitmap.close?.();
            }
          } catch {
            canvas = null;
          }
        }
        if (!canvas) {
          canvas = await decodeViaImage(blob);
        }
        return await new Promise((resolve, reject) => {
          canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('PNG encode failed'))), 'image/png');
        });
      };

      try {
        return await toPng(await fetchBlob());
      } catch {
        if (img && img.tagName === 'IMG' && img.complete && img.naturalWidth > 0) {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas 2D context unavailable');
          ctx.drawImage(img, 0, 0);
          return await new Promise((resolve, reject) => {
            canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('Canvas encode failed'))), 'image/png');
          });
        }
        throw new Error('Could not read image');
      }
    };

    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error('Clipboard image API unavailable');
      }
      // Pass a Promise<Blob> synchronously inside the click handler so user activation never expires.
      navigator.clipboard
        .write([new ClipboardItem({ 'image/png': getPngBlob() })])
        .then(() => showComposerStatus('Copied image to clipboard'))
        .catch(() => showComposerStatus('Could not copy image to clipboard'));
    } catch {
      showComposerStatus('Could not copy image to clipboard');
    }
  }

  function closeContextMenu() {
    if (ctxMenuEl) {
      ctxMenuEl.remove();
      ctxMenuEl = null;
    }
  }

  function openNativeContextMenu(x, y, items) {
    closeContextMenu();
    if (!items.length) return;

    const menu = document.createElement('div');
    menu.id = 'bf-ctx-menu';
    menu.setAttribute('role', 'menu');

    items.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      btn.textContent = item.label;
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const fn = item.action;
        closeContextMenu();
        fn();
      };
      menu.appendChild(btn);
    });

    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const clampedX = Math.min(x, window.innerWidth - rect.width - 8);
    const clampedY = Math.min(y, window.innerHeight - rect.height - 8);
    menu.style.left = `${Math.max(8, clampedX)}px`;
    menu.style.top = `${Math.max(8, clampedY)}px`;
    ctxMenuEl = menu;
  }

  document.addEventListener(
    'contextmenu',
    (e) => {
      // Allow native Windows 11 Proofing / Spelling / Cut / Copy / Paste inside editable text boxes
      const editable = getEditableElement(e.target);
      if (editable) {
        ensureEditableProofing(editable);
        closeContextMenu();
        return;
      }

      e.preventDefault();
      const target = e.target && e.target.nodeType === 3 ? e.target.parentElement : e.target;
      if (!target || typeof target.closest !== 'function') {
        closeContextMenu();
        return;
      }

      const items = [];
      const selectedText = (window.getSelection?.()?.toString() || '').trim();
      if (selectedText) {
        items.push({
          label: 'Copy',
          action: () => copyTextWithFallback(selectedText),
        });
      }

      const anchor = target.closest('a[href]');
      if (anchor) {
        const rawHref = anchor.getAttribute('href') || '';
        if (rawHref && !rawHref.startsWith('#') && !rawHref.startsWith('javascript:')) {
          const clean = unwrapFacebookUrl(anchor.href || rawHref);
          if (clean) {
            items.push({
              label: 'Open in Browser',
              action: () => invoke('open_external_url', { url: clean.href })?.catch(() => {}),
            });
            items.push({
              label: 'Copy Link',
              action: () => copyTextWithFallback(clean.href, 'Copied link to clipboard'),
            });
          }
        }
      }

      function inferMediaExt(mime, fallbackExt) {
        const m = String(mime || '').toLowerCase();
        if (m === 'image/png') return 'png';
        if (m === 'image/webp') return 'webp';
        if (m === 'image/gif') return 'gif';
        if (m === 'image/avif') return 'avif';
        if (m === 'image/jpeg' || m === 'image/jpg') return 'jpg';
        if (m === 'video/mp4') return 'mp4';
        if (m === 'video/webm') return 'webm';
        return fallbackExt;
      }

      function triggerMediaDownload(src, fallbackName, isVideo = false) {
        const explicitSeg = (() => {
          try {
            const u = new URL(src, location.href);
            const seg = u.pathname.split('/').filter(Boolean).pop() || '';
            if (seg && /\.[a-z0-9]{2,5}$/i.test(seg)) return decodeURIComponent(seg);
          } catch {}
          return '';
        })();
        const saveBlob = (blob) => {
          const fallbackExt = isVideo ? 'mp4' : 'jpg';
          const basePrefix = isVideo ? 'facebook-video' : 'facebook-photo';
          const fileName = explicitSeg || `${basePrefix}.${inferMediaExt(blob.type, fallbackExt)}`;
          const objUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = objUrl;
          a.download = fileName;
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(objUrl), 30000);
        };
        fetch(src)
          .then((res) => (res.ok ? res.blob() : Promise.reject(new Error('fetch failed'))))
          .catch(() =>
            fetch(src, { credentials: 'include' }).then((res) =>
              res.ok ? res.blob() : Promise.reject(new Error('cred fetch failed'))
            )
          )
          .then(saveBlob)
          .catch(async () => {
            if (src.startsWith('blob:')) {
              showComposerStatus(
                isVideo ? 'Streaming video cannot be saved directly' : 'Could not save media'
              );
              return;
            }
            if (src.startsWith('https://')) {
              try {
                const saved = await invoke('save_media_url', {
                  url: src,
                  suggestedName: explicitSeg || fallbackName,
                });
                if (saved) {
                  showComposerStatus(`Downloaded ${saved} to Downloads`);
                  return;
                }
              } catch {}
            }
            showComposerStatus('Could not save media');
          });
      }

      const hitContainsPointer = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      };
      const findPointerImg = (root) => {
        if (!root) return null;
        if (root.tagName === 'IMG' && hitContainsPointer(root)) return root;
        for (const candidate of root.querySelectorAll('img')) {
          if ((candidate.currentSrc || candidate.src) && hitContainsPointer(candidate)) {
            return candidate;
          }
        }
        return null;
      };
      let img =
        (target.tagName === 'IMG' ? target : null) ||
        findPointerImg(target) ||
        findPointerImg(
          target.closest?.('[data-visualcompletion="media-vc-image"], a[href*="/photo"], [role="img"], picture, [role="presentation"], [role="button"]')
        );
      const svgImg =
        !img &&
        (target.tagName?.toLowerCase() === 'image'
          ? target
          : (() => {
              const cand = target.closest?.('svg')?.querySelector?.('image');
              return cand && hitContainsPointer(cand) ? cand : null;
            })());
      let bgImgSrc = '';
      if (!img && !svgImg) {
        let cur = target;
        for (let up = 0; up < 3 && cur && cur !== document.body; up++, cur = cur.parentElement) {
          try {
            const bg = getComputedStyle(cur).backgroundImage || '';
            const m = bg.match(/^url\(["']?(https?:\/\/[^"')]+|data:image\/[^"')]+)["']?\)$/i);
            if (m && hitContainsPointer(cur)) {
              bgImgSrc = m[1];
              break;
            }
          } catch {}
        }
      }
      const imgSrc = img
        ? img.currentSrc || img.src || ''
        : svgImg?.getAttribute('href') || svgImg?.getAttribute('xlink:href') || bgImgSrc;
      if (imgSrc && (imgSrc.startsWith('http') || imgSrc.startsWith('blob:') || imgSrc.startsWith('data:image/'))) {
        items.push({
          label: 'Copy Image',
          action: () => copyImageToClipboard(img, imgSrc),
        });
        items.push({
          label: 'Save Photo',
          action: () => triggerMediaDownload(imgSrc, 'facebook-photo.jpg', false),
        });
        if (imgSrc.startsWith('http')) {
          items.push({
            label: 'Open Photo in Browser',
            action: () => invoke('open_external_url', { url: imgSrc })?.catch(() => {}),
          });
          items.push({
            label: 'Copy Photo Link',
            action: () => copyTextWithFallback(imgSrc, 'Copied photo link to clipboard'),
          });
        }
      }

      const findPointerVideo = (root) => {
        if (!root) return null;
        if (root.tagName === 'VIDEO' && hitContainsPointer(root)) return root;
        for (const candidate of root.querySelectorAll('video')) {
          if (hitContainsPointer(candidate)) return candidate;
        }
        return null;
      };
      const vid =
        (target.tagName === 'VIDEO' ? target : null) ||
        findPointerVideo(target) ||
        findPointerVideo(
          target.closest?.('[data-visualcompletion="media-vc-image"], [role="presentation"]')?.parentElement
        );
      if (vid && !vid.srcObject) {
        const vSrc = vid.currentSrc || vid.getAttribute('src') || '';
        if (vSrc && vSrc.startsWith('http')) {
          items.push({
            label: 'Save Video',
            action: () => triggerMediaDownload(vSrc, 'facebook-video.mp4', true),
          });
        }
      }

      openNativeContextMenu(e.clientX, e.clientY, items);
    },
    true
  );

  document.addEventListener('mousedown', (e) => {
    if (ctxMenuEl && !ctxMenuEl.contains(e.target)) closeContextMenu();
  });
  window.addEventListener('scroll', () => {
    if (ctxMenuEl) closeContextMenu();
  }, { capture: true, passive: true });
  window.addEventListener('blur', closeContextMenu);

  // ── 4. Video Autoplay & Preload Blocker ────────────────────────────────────
  let lastUserGestureAt = 0;
  let lastClickedArea = null;
  const playingVideos = new Set();
  const limitedVideos = new WeakMap();

  function recordGesture(e) {
    if (!e.isTrusted) return;
    if (window.scrollY >= 20 && !lastModalOpen) {
      lastPreModalScrollY = window.scrollY;
    }
    const t = e.target;
    if (e.type === 'keydown') {
      if (isEditableTarget(t) || t === document.body || t === document.documentElement) return;
    }
    if (!t || typeof t.closest !== 'function') return;
    const feedItem = t.closest('[data-bf-feed-item]');
    if (feedItem && feedItem._bfCol != null) {
      // Lock post's column on interaction ("See more", comments) so cards never shift sideways
      feedItem._bfLockedCol = feedItem._bfCol;
      feedItem._bfLockedCols = feedItem._bfColCount;
    }
    // Only whitelist video autoplay when interacting directly with the video or its player container,
    // never when scrolling with Spacebar or clicking Like/Comment/See more on a card.
    const directVideo = t.tagName === 'VIDEO' ? t : null;
    const playerBox = directVideo || t.closest('[data-video-id], [aria-label*="video" i], [aria-label*="Play" i], [aria-label*="Unmute" i], [aria-label*="Mute" i]');
    const clickedNearVideo = directVideo || (playerBox && playerBox !== document.body && playerBox !== document.documentElement && playerBox.querySelector?.('video'));
    if (directVideo || clickedNearVideo) {
      lastUserGestureAt = Date.now();
      lastClickedArea = directVideo || playerBox;
      const vid = directVideo || playerBox.querySelector?.('video');
      if (vid) vid.dataset.bfAllowed = '1';
    }
  }

  document.addEventListener('pointerdown', recordGesture, true);
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === ' ' || e.key === 'Enter') recordGesture(e);
    },
    true
  );

  function limitVideoPreload(video) {
    if (video.dataset.bfAllowed === '1') return;
    if (!limitedVideos.has(video)) {
      limitedVideos.set(video, [video.getAttribute('preload'), video.getAttribute('autoplay')]);
    }
    if (video.preload !== 'none') video.preload = 'none';
    if (video.autoplay) video.autoplay = false;
  }

  function restoreVideoPreload(video) {
    const saved = limitedVideos.get(video);
    if (!saved) return;
    const [preload, autoplay] = saved;
    if (video.preload === 'none') {
      if (preload === null) video.removeAttribute('preload');
      else video.setAttribute('preload', preload);
    }
    if (autoplay !== null && !video.autoplay) video.setAttribute('autoplay', autoplay);
    limitedVideos.delete(video);
  }

  function shouldBlockVideo(video) {
    if (
      !cfg.blockAutoplay ||
      video.srcObject ||
      isStoriesViewer() ||
      isMessengerPage() ||
      location.pathname.startsWith('/reel/') ||
      location.pathname.includes('/videos/') ||
      (location.pathname.startsWith('/watch') && new URLSearchParams(location.search).has('v')) ||
      video.dataset.bfAllowed === '1' ||
      video.closest('[role="dialog"]')
    ) {
      return false;
    }
    const recentGesture = Date.now() - lastUserGestureAt < 1600;
    if (recentGesture && lastClickedArea && (lastClickedArea === video || lastClickedArea.contains(video))) {
      video.dataset.bfAllowed = '1';
      return false;
    }
    return true;
  }

  const nativeMediaPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    if (this.tagName === 'VIDEO' && shouldBlockVideo(this)) {
      limitVideoPreload(this);
      return Promise.reject(new DOMException('Autoplay blocked by BetterFacebook', 'NotAllowedError'));
    }
    return nativeMediaPlay.apply(this, args);
  };

  document.addEventListener('play', (event) => {
    const video = event.target;
    if (video.tagName !== 'VIDEO') return;
    if (watchedFeedEl?.contains(video) && shouldBlockVideo(video)) {
      limitVideoPreload(video);
      video.pause();
    } else {
      playingVideos.add(video);
    }
  }, true);
  document.addEventListener('pause', (event) => playingVideos.delete(event.target), true);
  document.addEventListener('ended', (event) => playingVideos.delete(event.target), true);

  // ── 5. Route, Auth, Story Viewer & Edge-to-Edge Detection ──────────────────
  function isAuthScreen() {
    const p = location.pathname;
    if (
      /^\/(?:login|checkpoint|recover|two_step_verification|two_factor|authentication|reg|r\.php|confirmemail)(?:\/|$|\.)/i.test(
        p
      )
    ) {
      return true;
    }
    if (
      document.getElementById('login_form') ||
      document.querySelector('input[name="pass"], form[action*="/login"]')
    ) {
      const hasLoggedInBanner = !!document.querySelector(
        'div[role="banner"] a[href*="/messages"], div[role="banner"] a[href*="/notifications"], div[role="banner"] [aria-label*="Notifications" i], div[role="banner"] [aria-label*="Messenger" i], div[role="banner"] [aria-label*="Your profile" i], div[role="banner"] [aria-label*="Account" i]'
      );
      if (!hasLoggedInBanner) return true;
    }
    return false;
  }

  function isMessengerPage(auth = isAuthScreen()) {
    return !auth && (isMessengerHost(location.hostname) || isMessengerPath(location.pathname));
  }

  function isStoriesViewer() {
    const p = location.pathname;
    return (p === '/stories' || p.startsWith('/stories/')) && !isAuthScreen();
  }

  function isImmersiveViewer() {
    if (isAuthScreen()) return false;
    const p = location.pathname;
    return (
      p === '/stories' ||
      p.startsWith('/stories/') ||
      p === '/photo' ||
      p === '/photo/' ||
      p === '/photo.php' ||
      /\/photos\/[^/]+\/\d+/.test(p)
    );
  }

  function isHomeFeedPage(auth) {
    const p = location.pathname;
    return (
      isFacebookWebHost(location.hostname) &&
      (p === '/' || p === '' || p === '/home.php') &&
      !(auth ?? isAuthScreen())
    );
  }

  function isNotificationsPage(auth) {
    const p = location.pathname;
    return (
      isFacebookWebHost(location.hostname) &&
      p.startsWith('/notifications') &&
      !(auth ?? isAuthScreen())
    );
  }

  function currentRouteKey(auth = isAuthScreen()) {
    if (auth) return 'auth';
    const p = location.pathname;
    if (isMessengerHost(location.hostname) || isMessengerPath(p)) return 'messenger';
    if (p.startsWith('/notifications')) return 'notifications';
    if (p.startsWith('/friends')) return 'friends';
    if (p.startsWith('/watch') || p.startsWith('/videos') || /^\/reels?(?:\/|$)/.test(p)) return 'video';
    if (p.startsWith('/groups')) return 'groups';
    if (p.startsWith('/marketplace')) return 'marketplace';
    if (p.startsWith('/saved')) return 'saved';
    if (p === '/me' || p === '/me/' || p.startsWith('/profile')) return 'profile';
    if (p === '/' || p === '' || p === '/home.php') return 'home';
    return '';
  }

  function buildCloseSvg(size) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M18 6 6 18M6 6l12 12');
    svg.appendChild(path);
    return svg;
  }

  function closeImmersiveViewer() {
    const beforeHref = location.href;
    const closeCandidates = document.querySelectorAll(
      '[role="dialog"] [aria-label="Close"], a[aria-label="Close"], [role="button"][aria-label="Close"], div[role="banner"] [aria-label="Close"]'
    );
    for (const btn of closeCandidates) {
      if (btn.id === 'bf-viewer-close' || btn.closest('[data-bf-masthead="1"]')) continue;
      if (btn.getClientRects().length === 0) continue;
      try {
        btn.click();
        break;
      } catch {}
    }
    setTimeout(() => {
      if (location.href === beforeHref && isImmersiveViewer()) {
        if (history.length > 1) {
          history.back();
        } else {
          window.__bfSpaNavigate(`${location.origin}/`);
        }
      }
    }, 160);
  }

  function syncViewerCloseOverlay() {
    const active = isImmersiveViewer();
    let btn = document.getElementById('bf-viewer-close');
    if (!active) {
      if (btn) btn.remove();
      return;
    }
    if (!btn && document.body) {
      btn = document.createElement('button');
      btn.id = 'bf-viewer-close';
      btn.type = 'button';
      btn.title = 'Close (Esc)';
      btn.setAttribute('aria-label', 'Close');
      btn.appendChild(buildCloseSvg(20));
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeImmersiveViewer();
      };
      document.body.appendChild(btn);
    }
  }

  let lastPreModalScrollY = 0;
  let lastModalOpen = false;

  function isBlockingVisibleDialog(dlg) {
    if (!dlg || dlg.nodeType !== 1 || !dlg.isConnected) return false;
    if (
      dlg.hasAttribute('hidden') ||
      dlg.getAttribute('aria-hidden') === 'true' ||
      dlg.hasAttribute('data-bf-chat-dock') ||
      dlg.hasAttribute('data-bf-toast-notif') ||
      dlg.closest('[aria-hidden="true"], [hidden], [data-bf-masthead="1"], [data-bf-chat-dock="1"], [data-bf-toast-notif="1"]')
    ) {
      return false;
    }
    const label = (dlg.getAttribute('aria-label') || '').trim();
    if (/^(?:Messenger|Chats|New notification|New message)$/i.test(label) && dlg.getAttribute('aria-modal') !== 'true') {
      return false;
    }
    const r = dlg.getBoundingClientRect();
    if (r.width < 48 || r.height < 48) return false;
    try {
      const cs = getComputedStyle(dlg);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) {
        return false;
      }
    } catch {
      return false;
    }
    if (dlg.getAttribute('aria-modal') === 'true' || dlg.getAttribute('role') === 'alertdialog') {
      return true;
    }
    // Non-modal role="dialog" popovers (hovercards, emoji pickers, dropdowns) should only freeze
    // scroll/Masonry if Comet actually aria-hid the main background or the dialog is a large sheet.
    const main = getVisibleMain();
    if (main && main.closest('[aria-hidden="true"]')) return true;
    return r.width >= 380 && r.height >= 260;
  }

  function hasVisibleModal() {
    for (const dlg of document.querySelectorAll(MODAL)) {
      if (isBlockingVisibleDialog(dlg)) return true;
    }
    return false;
  }

  function preserveBackgroundScrollOnModalOpen() {
    if (lastPreModalScrollY < 20 || window.scrollY > 20) return;
    const ancs = document.querySelectorAll('[data-bf-main-anc="1"]');
    if (!ancs.length) return;
    const vh = window.innerHeight || 720;
    let candidate = null;
    for (const el of ancs) {
      if (el.scrollTop > 10) return;
      let cs;
      try {
        cs = getComputedStyle(el);
      } catch {
        continue;
      }
      if (cs.position === 'fixed') return;
      const topVal = parseFloat(cs.top);
      const marginTopVal = parseFloat(cs.marginTop);
      if ((Number.isFinite(topVal) && topVal < -10) || (Number.isFinite(marginTopVal) && marginTopVal < -10)) {
        return;
      }
      // `overflow-y: clip` ignores programmatic scrollTop writes in Chromium; only target scrollable modes.
      if (
        (cs.overflowY === 'hidden' || cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
        el.clientHeight > 0 &&
        el.clientHeight <= vh + 32 &&
        el.scrollHeight > el.clientHeight + 40
      ) {
        candidate = el;
      }
    }
    if (candidate) {
      candidate.scrollTop = lastPreModalScrollY;
    }
  }

  function syncModalState(auth = isAuthScreen()) {
    const open = !auth && hasVisibleModal();
    const flag = open ? '1' : '0';
    if (document.documentElement?.getAttribute('data-bf-modal') !== flag) {
      document.documentElement?.setAttribute('data-bf-modal', flag);
    }
    if (open && !lastModalOpen) {
      lastModalOpen = true;
      preserveBackgroundScrollOnModalOpen();
      requestAnimationFrame(() => {
        if (lastModalOpen) preserveBackgroundScrollOnModalOpen();
      });
      setTimeout(() => {
        if (lastModalOpen) preserveBackgroundScrollOnModalOpen();
      }, 60);
    } else if (!open && lastModalOpen) {
      lastModalOpen = false;
      const savedY = lastPreModalScrollY;
      requestAnimationFrame(() => {
        if (!lastModalOpen && savedY >= 20 && window.scrollY < 20) {
          window.scrollTo({ top: savedY, behavior: 'instant' });
        }
        if (watchedFeedEl) scheduleMasonryLayout(false);
      });
    }
    return open;
  }

  function detectIsLightTheme(auth = isAuthScreen()) {
    const html = document.documentElement;
    const htmlCls = html?.className || '';
    if (htmlCls.includes('__fb-light-mode')) return true;
    if (htmlCls.includes('__fb-dark-mode')) return false;
    if (document.querySelector('[id^="mount_"] .__fb-light-mode')) return true;
    if (document.querySelector('[id^="mount_"] .__fb-dark-mode')) return false;
    if (auth && document.body) {
      try {
        const bg = getComputedStyle(document.body).backgroundColor || '';
        const m = bg.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
        if (m) {
          const lum = 0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3];
          return lum > 150;
        }
      } catch {}
    }
    return false;
  }

  function syncDataAttributes(auth = isAuthScreen()) {
    const root = document.documentElement;
    if (!root) return;
    const cols = Math.min(3, Math.max(1, Number(cfg.feedColumns) || 1));

    root.setAttribute('data-bf-shell', auth ? '0' : '1');
    root.setAttribute('data-bf-auth', auth ? '1' : '0');
    root.setAttribute('data-bf-home', isHomeFeedPage(auth) ? '1' : '0');
    root.setAttribute('data-bf-notifs', isNotificationsPage(auth) ? '1' : '0');
    root.setAttribute('data-bf-messenger', isMessengerPage(auth) ? '1' : '0');
    root.setAttribute(
      'data-bf-viewer',
      !auth && (isImmersiveViewer() || /^\/reels?(?:\/|$)/.test(location.pathname)) ? '1' : '0'
    );
    root.setAttribute('data-bf-modal', !auth && hasVisibleModal() ? '1' : '0');
    root.setAttribute('data-bf-light', detectIsLightTheme(auth) ? '1' : '0');
    root.setAttribute('data-bf-cols', String(cols));
    root.setAttribute('data-bf-ads', cfg.blockAds ? '1' : '0');
    root.setAttribute('data-bf-suggested', cfg.hideSuggested ? '1' : '0');
    root.setAttribute('data-bf-reels', cfg.hideReels ? '1' : '0');
    root.setAttribute('data-bf-stories', cfg.hideStories ? '1' : '0');
    root.setAttribute('data-bf-hide-friend-notifs', cfg.hideFriendRequestNotifs ? '1' : '0');
  }

  function injectStyles() {
    if (document.getElementById('bf-content-style')) return;
    const style = document.createElement('style');
    style.id = 'bf-content-style';
    style.textContent = `
      /* Prevent nested html/body scrollbars: overflow-x: clip keeps body non-scrollable so only html scrolls */
      html[data-bf-shell="1"],
      html[data-bf-shell="1"] body {
        overflow-x: clip !important;
      }
      html[data-bf-shell="1"]:not([data-bf-messenger="1"]):not([data-bf-viewer="1"]):not([data-bf-modal="1"]) [data-bf-main-anc="1"]:not([aria-hidden="true"]):not([aria-hidden="true"] *):not([style*="top: -"]):not([style*="top:-"]):not([style*="margin-top: -"]):not([style*="margin-top:-"]),
      html[data-bf-home="1"]:not([data-bf-modal="1"]) :is([role="main"], [data-bf-feed-anc="1"], [data-bf-feed-list="1"]):not([aria-hidden="true"]):not([aria-hidden="true"] *) {
        overflow-x: clip !important;
        overflow-y: visible !important;
        max-height: none !important;
      }
      html[data-bf-home="1"] [role="main"],
      html[data-bf-home="1"] [data-bf-feed-anc="1"],
      html[data-bf-home="1"] [data-bf-feed-list="1"],
      html[data-bf-home="1"] [data-bf-feed-list="1"][data-bf-masonry="1"] > * {
        min-width: 0 !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
      }

      html::-webkit-scrollbar,
      html[data-bf-messenger="1"] *::-webkit-scrollbar,
      html[data-bf-shell="1"] [role="dialog"] *::-webkit-scrollbar,
      html[data-bf-shell="1"] [aria-modal="true"] *::-webkit-scrollbar {
        width: 6px;
        height: 0px;
      }
      html::-webkit-scrollbar:horizontal,
      html[data-bf-messenger="1"] *::-webkit-scrollbar:horizontal,
      html[data-bf-shell="1"] [role="dialog"] *::-webkit-scrollbar:horizontal,
      html[data-bf-shell="1"] [aria-modal="true"] *::-webkit-scrollbar:horizontal {
        height: 0px !important;
        display: none !important;
      }
      html::-webkit-scrollbar-track,
      html[data-bf-messenger="1"] *::-webkit-scrollbar-track,
      html[data-bf-shell="1"] [role="dialog"] *::-webkit-scrollbar-track,
      html[data-bf-shell="1"] [aria-modal="true"] *::-webkit-scrollbar-track {
        background: transparent;
      }
      html::-webkit-scrollbar-thumb,
      html[data-bf-messenger="1"] *::-webkit-scrollbar-thumb,
      html[data-bf-shell="1"] [role="dialog"] *::-webkit-scrollbar-thumb,
      html[data-bf-shell="1"] [aria-modal="true"] *::-webkit-scrollbar-thumb {
        background: rgba(140, 146, 158, 0.34);
        border-radius: 99px;
      }
      html::-webkit-scrollbar-thumb:hover,
      html[data-bf-messenger="1"] *::-webkit-scrollbar-thumb:hover,
      html[data-bf-shell="1"] [role="dialog"] *::-webkit-scrollbar-thumb:hover,
      html[data-bf-shell="1"] [aria-modal="true"] *::-webkit-scrollbar-thumb:hover {
        background: rgba(140, 146, 158, 0.58);
      }

      html:not([data-bf-messenger="1"]) body *:not([role="dialog"] *):not([aria-modal="true"] *) {
        scrollbar-width: none !important;
      }
      html:not([data-bf-messenger="1"]) body *:not([role="dialog"] *):not([aria-modal="true"] *)::-webkit-scrollbar {
        width: 0px !important;
        height: 0px !important;
        display: none !important;
      }

      html[data-bf-messenger="1"],
      html[data-bf-messenger="1"] body {
        overflow: hidden !important;
        scrollbar-width: none !important;
      }
      html[data-bf-messenger="1"] [role="main"],
      html[data-bf-messenger="1"] [role="navigation"],
      html[data-bf-messenger="1"] [role="grid"],
      html[data-bf-messenger="1"] [role="list"],
      html[data-bf-shell="1"] [role="dialog"],
      html[data-bf-shell="1"] [aria-modal="true"] {
        overscroll-behavior: contain;
      }
      html[data-bf-viewer="1"],
      html[data-bf-viewer="1"] body {
        scrollbar-width: none !important;
      }
      html[data-bf-messenger="1"]::-webkit-scrollbar,
      html[data-bf-viewer="1"]::-webkit-scrollbar {
        width: 0px !important;
        height: 0px !important;
        display: none !important;
      }

      /* Force --header-height: 0px across Facebook mount/theme roots so every page fills 100vh */
      html[data-bf-shell="1"],
      html[data-bf-shell="1"] body,
      html[data-bf-shell="1"] [id^="mount_"],
      html[data-bf-shell="1"] [data-bf-header-root="1"],
      html[data-bf-shell="1"] [role="main"],
      html[data-bf-shell="1"] [role="navigation"],
      html[data-bf-shell="1"] .__fb-dark-mode,
      html[data-bf-shell="1"] .__fb-light-mode {
        --header-height: 0px !important;
      }

      /* Keep Facebook's global top web navbar offscreen so SPA links & badge counters remain live,
         while never hiding Messenger's inline E2EE PIN / Secure Storage restore banners */
      html[data-bf-shell="1"] [data-bf-masthead="1"] {
        position: fixed !important;
        top: -220px !important;
        height: 0px !important;
        overflow: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }

      /* Clean Home layout: hide duplicate web left bookmarks and right promos */
      html[data-bf-home="1"] [role="navigation"]:not([role="dialog"] [role="navigation"]):not([aria-modal="true"] [role="navigation"]),
      html[data-bf-home="1"] [role="complementary"],
      html[data-bf-home="1"] [data-pagelet="RightRail"] {
        display: none !important;
      }

      /* Messenger stays on Messenger: hide floating chat dock, New Message FAB, chat heads, and mini chat popups elsewhere */
      html[data-bf-shell="1"]:not([data-bf-messenger="1"]) [data-pagelet^="MWChat"],
      html[data-bf-shell="1"]:not([data-bf-messenger="1"]) [data-pagelet*="ChatTab"],
      html[data-bf-shell="1"]:not([data-bf-messenger="1"]) [data-pagelet*="ChatDock"],
      html[data-bf-shell="1"]:not([data-bf-messenger="1"]) [data-bf-chat-dock="1"] {
        display: none !important;
      }

      /* Hide Facebook's in-page bottom-left notification popup cards; routed to Windows notifications instead */
      html[data-bf-shell="1"] [aria-label="New notification" i],
      html[data-bf-shell="1"] [data-bf-toast-notif="1"] {
        display: none !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }

      /* Ad & Clutter Hiding */
      html[data-bf-ads="1"] [data-bf-hidden="ad"] { display: none !important; }
      html[data-bf-suggested="1"] [data-bf-hidden="suggested"] { display: none !important; }
      html[data-bf-reels="1"] [data-bf-hidden="reels"] { display: none !important; }
      html[data-bf-notifs="1"][data-bf-hide-friend-notifs="1"] [data-bf-hidden="friend-request-notif"],
      html[data-bf-hide-friend-notifs="1"] [role="dialog"] [data-bf-hidden="friend-request-notif"] {
        display: none !important;
      }
      html[data-bf-shell="1"]:not([data-bf-notifs="1"]) [data-bf-docked-notifs="1"] { display: none !important; }

      html[data-bf-ads="1"] [aria-label="Sponsored"],
      html[data-bf-ads="1"] [aria-label="May Sponsor"],
      html[data-bf-ads="1"] a[href*="/ads/about"],
      html[data-bf-ads="1"] [data-ad-rendering-role="sponsored_content"],
      html[data-bf-home="1"][data-bf-ads="1"] [data-pagelet="RightRail"] {
        display: none !important;
      }

      html[data-bf-home="1"][data-bf-reels="1"] [aria-label="Reels"][role="region"],
      html[data-bf-home="1"][data-bf-reels="1"] [aria-label="Reels and short videos"] {
        display: none !important;
      }

      html[data-bf-home="1"][data-bf-stories="1"] [aria-label="Stories"][role="region"],
      html[data-bf-home="1"][data-bf-stories="1"] [data-pagelet="Stories"],
      html[data-bf-home="1"][data-bf-stories="1"] [data-bf-stories-box="1"] {
        display: none !important;
      }

      html[data-bf-home="1"] [data-bf-inline-composer] {
        display: none !important;
      }

      #bf-composer-status {
        position: fixed;
        z-index: 2147483647;
        bottom: 18px;
        right: 18px;
        max-width: min(360px, calc(100vw - 36px));
        padding: 11px 14px;
        border-radius: 10px;
        background: #242526;
        color: #e4e6eb;
        border: 1px solid rgba(255, 255, 255, 0.1);
        font: 500 14px 'Segoe UI Historic', 'Segoe UI', Helvetica, Arial, sans-serif;
        line-height: 1.35;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
        animation: bf-toast-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      html[data-bf-e2ee-open="1"] #bf-composer-status {
        bottom: 72px;
      }
      html.__fb-light-mode #bf-composer-status,
      html[data-bf-light="1"] #bf-composer-status {
        background: #ffffff;
        color: #050505;
        border-color: rgba(0, 0, 0, 0.1);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);
      }
      @keyframes bf-toast-in {
        from { opacity: 0; transform: translateY(10px) scale(0.97); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes bf-card-in {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      #bf-ctx-menu {
        position: fixed;
        z-index: 2147483647;
        background: #242526;
        color: #e4e6eb;
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 10px;
        padding: 4px;
        min-width: 180px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
        font-family: 'Segoe UI Historic', 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 14px;
        user-select: none;
        animation: bf-menu-in 140ms cubic-bezier(0.22, 1, 0.36, 1) both;
        transform-origin: top left;
      }
      html.__fb-light-mode #bf-ctx-menu,
      html[data-bf-light="1"] #bf-ctx-menu {
        background: #ffffff;
        color: #050505;
        border-color: rgba(0, 0, 0, 0.1);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);
      }
      #bf-ctx-menu button {
        display: flex;
        align-items: center;
        width: 100%;
        border: none;
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 14px;
        font-weight: 500;
        padding: 8px 11px;
        border-radius: 6px;
        cursor: pointer;
        text-align: left;
        transition: background 140ms ease, transform 120ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      #bf-ctx-menu button:hover {
        background: rgba(255, 255, 255, 0.08);
      }
      html.__fb-light-mode #bf-ctx-menu button:hover,
      html[data-bf-light="1"] #bf-ctx-menu button:hover {
        background: #f2f2f2;
      }
      #bf-ctx-menu button:active {
        transform: scale(0.985);
      }
      #bf-ctx-menu button:focus-visible {
        outline: 2px solid #0866ff;
        outline-offset: -2px;
      }
      #bf-viewer-close {
        position: fixed;
        top: 14px;
        left: 16px;
        z-index: 2147483646;
        width: 40px;
        height: 40px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(24, 25, 26, 0.86);
        color: #e4e6eb;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
        transition: background 140ms ease, transform 120ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      #bf-viewer-close:hover {
        background: #3a3b3c;
      }
      #bf-viewer-close:active {
        transform: scale(0.94);
      }
      #bf-viewer-close:focus-visible {
        outline: 2px solid #0866ff;
        outline-offset: 2px;
      }
      @keyframes bf-menu-in {
        from { opacity: 0; transform: scale(0.96); }
        to { opacity: 1; transform: scale(1); }
      }

      html[data-bf-home="1"] [data-bf-stories-box="1"] {
        width: 100% !important;
        max-width: min(var(--bf-feed-span, 100%), 100%) !important;
        margin-inline: auto !important;
        overflow: hidden !important;
        border-radius: 10px !important;
        box-sizing: border-box !important;
      }

      html[data-bf-home="1"] [data-bf-stories-box="1"]:not([data-bf-full-span]) {
        margin-top: 12px !important;
        margin-bottom: 16px !important;
      }

      html[data-bf-home="1"][data-bf-stories="1"] [data-bf-feed-list="1"][data-bf-masonry="1"] {
        margin-top: 12px !important;
      }

      html[data-bf-home="1"] [data-bf-stories-width="1"] {
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        box-sizing: border-box !important;
      }

      html[data-bf-messenger="1"] [data-bf-edge-frame="1"] {
        --header-height: 0px !important;
        margin: 0 !important;
        border-radius: 0 !important;
      }
      html[data-bf-messenger="1"] [data-bf-edge-structure="1"] {
        padding: 0 !important;
        gap: 0 !important;
      }
      html[data-bf-messenger="1"] [data-bf-edge-divider="1"] {
        border-left: 1px solid rgba(255, 255, 255, 0.08) !important;
      }
      html[data-bf-messenger="1"].__fb-light-mode [data-bf-edge-divider="1"] {
        border-left-color: #e4e6eb !important;
      }

      /* Keep Messenger image/video preview lightboxes clear of the top Download & action buttons */
      html[data-bf-shell="1"] [data-bf-media-viewer="1"],
      html[data-bf-shell="1"] [data-bf-media-viewer="1"] *,
      html[data-bf-shell="1"] [data-bf-media-viewer="1"] .__fb-dark-mode,
      html[data-bf-shell="1"] [data-bf-media-viewer="1"] .__fb-light-mode {
        --header-height: 56px !important;
      }
      html[data-bf-shell="1"] [data-bf-media-controls="1"] {
        z-index: 20 !important;
        pointer-events: auto !important;
      }
      html[data-bf-shell="1"] [data-bf-media-stage="1"] {
        max-height: calc(100vh - 148px) !important;
        max-width: calc(100vw - clamp(48px, 8vw, 120px)) !important;
        object-fit: contain !important;
      }

      /* Snap floating Group/Profile sub-headers to top: 0 and keep sticky side columns cleanly below them */
      html[data-bf-shell="1"]:not([data-bf-home="1"]):not([data-bf-messenger="1"]) [data-bf-sticky-bar="1"] {
        --header-height: 0px !important;
        top: 0px !important;
        inset-block-start: 0px !important;
        margin-top: 0px !important;
      }
      html[data-bf-shell="1"]:not([data-bf-home="1"]):not([data-bf-messenger="1"]) [data-bf-sticky-top="1"] {
        --header-height: 0px !important;
        top: var(--bf-sticky-top, 16px) !important;
        inset-block-start: var(--bf-sticky-top, 16px) !important;
        transition: top 160ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      html[data-bf-shell="1"]:not([data-bf-home="1"]):not([data-bf-messenger="1"]) [data-bf-sticky-unpad="1"] {
        padding-top: 0px !important;
      }
      html[data-bf-shell="1"]:not([data-bf-home="1"]):not([data-bf-messenger="1"]) [data-bf-sticky-unmargin="1"] {
        margin-top: 0px !important;
      }
      html[data-bf-shell="1"]:not([data-bf-home="1"]):not([data-bf-messenger="1"]) [data-bf-sticky-unshift="1"] {
        transform: none !important;
      }
      html[data-bf-shell="1"]:not([data-bf-home="1"]):not([data-bf-messenger="1"]) [data-bf-sticky-spacer="1"] {
        height: 0px !important;
        min-height: 0px !important;
        padding-top: 0px !important;
        margin-top: 0px !important;
      }
      html[data-bf-shell="1"]:not([data-bf-home="1"]):not([data-bf-messenger="1"]) [data-bf-sticky-pull="1"] {
        transform: translateY(var(--bf-sticky-pull, 0px)) !important;
      }

      #bf-e2ee-helper {
        position: fixed;
        bottom: 18px;
        right: 18px;
        z-index: 2147483644;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        max-width: calc(100vw - 36px);
        padding: 10px 12px;
        border-radius: 10px;
        background: #242526;
        color: #e4e6eb;
        border: 1px solid rgba(255, 255, 255, 0.1);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
        font-family: 'Segoe UI Historic', 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 13px;
        font-weight: 500;
        animation: bf-toast-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      html.__fb-light-mode #bf-e2ee-helper,
      html[data-bf-light="1"] #bf-e2ee-helper {
        background: #ffffff;
        color: #050505;
        border-color: rgba(0, 0, 0, 0.1);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);
      }
      #bf-e2ee-helper button.bf-e2ee-repair {
        border: none;
        border-radius: 8px;
        height: 30px;
        padding: 0 12px;
        background: #0866ff;
        color: #ffffff;
        font-family: inherit;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        transition: background 140ms ease, transform 120ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      #bf-e2ee-helper button.bf-e2ee-repair:hover { background: #1b74ff; }
      html.__fb-light-mode #bf-e2ee-helper button.bf-e2ee-repair:hover { background: #075ce5; }
      #bf-e2ee-helper button.bf-e2ee-repair.bf-e2ee-secondary {
        background: #3a3b3c;
        color: #e4e6eb;
      }
      #bf-e2ee-helper button.bf-e2ee-repair.bf-e2ee-secondary:hover { background: #4e4f50; }
      html.__fb-light-mode #bf-e2ee-helper button.bf-e2ee-repair.bf-e2ee-secondary {
        background: #e4e6eb;
        color: #050505;
      }
      html.__fb-light-mode #bf-e2ee-helper button.bf-e2ee-repair.bf-e2ee-secondary:hover { background: #d8dadf; }
      #bf-e2ee-helper button.bf-e2ee-repair.bf-e2ee-secondary.armed,
      html.__fb-light-mode #bf-e2ee-helper button.bf-e2ee-repair.bf-e2ee-secondary.armed {
        background: #f02849;
        color: #ffffff;
      }
      #bf-e2ee-helper button.bf-e2ee-repair:active { transform: scale(0.96); }
      #bf-e2ee-helper button.bf-e2ee-repair:disabled { opacity: 0.6; cursor: progress; transform: none; }
      #bf-e2ee-helper button.bf-e2ee-repair:focus-visible,
      #bf-e2ee-helper button.bf-e2ee-dismiss:focus-visible {
        outline: 2px solid #0866ff;
        outline-offset: 2px;
      }
      #bf-e2ee-helper button.bf-e2ee-dismiss {
        border: none;
        width: 28px;
        height: 28px;
        border-radius: 50%;
        background: transparent;
        color: inherit;
        opacity: 0.72;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
        transition: background 140ms ease, opacity 140ms ease;
      }
      #bf-e2ee-helper button.bf-e2ee-dismiss:hover {
        opacity: 1;
        background: rgba(255, 255, 255, 0.08);
      }
      html.__fb-light-mode #bf-e2ee-helper button.bf-e2ee-dismiss:hover {
        background: #f2f2f2;
      }

      /* ── Multi-Column Masonry Feed (2 & 3 Columns) on Home ── */
      html[data-bf-home="1"][data-bf-cols="2"] [role="main"],
      html[data-bf-home="1"][data-bf-cols="3"] [role="main"],
      html[data-bf-home="1"][data-bf-cols="2"] [data-bf-feed-anc="1"],
      html[data-bf-home="1"][data-bf-cols="3"] [data-bf-feed-anc="1"] {
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
      }

      /* Keep other feed controls centered at their native width. */
      html[data-bf-home="1"][data-bf-cols="2"] [data-bf-top-bar="1"]:not([data-bf-stories-box]),
      html[data-bf-home="1"][data-bf-cols="3"] [data-bf-top-bar="1"]:not([data-bf-stories-box]) {
        width: 100% !important;
        max-width: 680px !important;
        margin-left: auto !important;
        margin-right: auto !important;
      }

      html[data-bf-home="1"] [data-bf-feed-list="1"][data-bf-masonry="1"] {
        position: relative !important;
        display: block !important;
        width: 100% !important;
        max-width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        box-sizing: border-box !important;
      }

      html[data-bf-home="1"] [data-bf-feed-list="1"][data-bf-masonry="1"] > * {
        box-sizing: border-box !important;
        margin: 0 !important;
        animation: bf-card-in 160ms ease-out both;
      }
      @media (prefers-reduced-motion: reduce) {
        #bf-composer-status,
        #bf-ctx-menu,
        #bf-ctx-menu button,
        #bf-viewer-close,
        #bf-e2ee-helper,
        #bf-e2ee-helper button,
        #bf-auth-switch,
        html[data-bf-home="1"] [data-bf-feed-list="1"][data-bf-masonry="1"] > * {
          animation: none !important;
          transition: none !important;
        }
      }

      /* Notifications Page (Widen Card & Flatten Nested Scroll) */
      html[data-bf-notifs="1"] [data-bf-notif-card="1"] {
        width: 100% !important;
        max-width: min(880px, calc(100% - 32px)) !important;
        margin-inline: auto !important;
        height: auto !important;
        max-height: none !important;
        overflow-y: visible !important;
        overflow-x: clip !important;
      }
      html[data-bf-notifs="1"] [data-bf-notif-scroll="1"] {
        height: auto !important;
        max-height: none !important;
        overflow-y: visible !important;
        overflow-x: clip !important;
      }

      /* Keep the account control independent of Facebook's sign-in layout. */
      #bf-auth-switch {
        position: fixed;
        top: 18px;
        right: 20px;
        z-index: 2147483645;
        box-sizing: border-box;
        max-width: calc(100vw - 40px);
        height: 36px;
        padding: 0 15px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: #242526;
        color: #e4e6eb;
        font-family: 'Segoe UI Historic', 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.34);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        transition: background 140ms ease, transform 120ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      #bf-auth-switch:hover {
        background: #3a3b3c;
      }
      html.__fb-light-mode #bf-auth-switch,
      html[data-bf-light="1"] #bf-auth-switch {
        background: #ffffff;
        color: #050505;
        border-color: rgba(0, 0, 0, 0.12);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);
      }
      html.__fb-light-mode #bf-auth-switch:hover,
      html[data-bf-light="1"] #bf-auth-switch:hover {
        background: #f2f2f2;
      }
      #bf-auth-switch:active {
        transform: scale(0.97);
      }
      #bf-auth-switch:focus-visible {
        outline: 2px solid #0866ff;
        outline-offset: 2px;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // ── 6. Edge-to-Edge Layout Engine, Masthead Scope & E2EE Stuck Helper ──────
  const MODAL = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';

  function syncMastheadBanner(auth = isAuthScreen()) {
    const banners = document.querySelectorAll('div[role="banner"]');
    for (const banner of banners) {
      const insideContent =
        auth || !!banner.closest(`[role="main"], ${MODAL}, [role="complementary"]`);
      const isGlobalMasthead =
        !insideContent &&
        !!banner.querySelector(
          '[role="navigation"], input[type="search"], a[aria-label="Facebook" i], [aria-label*="Notifications" i], [aria-label*="Account" i], [aria-label*="Your profile" i]'
        );
      if (isGlobalMasthead) {
        if (banner.getAttribute('data-bf-masthead') !== '1') {
          banner.setAttribute('data-bf-masthead', '1');
        }
      } else if (banner.hasAttribute('data-bf-masthead')) {
        banner.removeAttribute('data-bf-masthead');
      }
    }
  }

  let e2eeStuckSince = 0;
  let e2eeHelperDismissedPath = '';
  let e2eeHelperMode = '';
  let lastE2eePath = '';
  let repairArmTimerGlobal = 0;
  let messengerReconnectSince = 0;
  let lastOnlineAt = 0;
  let lastWakeAt = 0;
  let lastHeartbeatAt = Date.now();
  let lastDiagSentAt = 0;
  let stuckDiagLoggedPath = '';
  let stuck60DiagLoggedPath = '';
  const messengerErrorRing = [];

  function redactDiagText(raw) {
    return String(raw || '')
      .replace(/\/(?:messages\/)?(?:(?:e2ee|archived|requests|filtered)\/)?t\/[^/?#\s]+/gi, '/messages/t/<ID>')
      .replace(/(?<!\d)\d{8,}(?!\d)/g, '<NUM>')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
  }

  function recordMessengerError(kind, detail) {
    if (!isMessengerPath(location.pathname) && !isMessengerHost(location.hostname)) return;
    const msg = `${kind}:${redactDiagText(detail)}`;
    messengerErrorRing.push(msg);
    if (messengerErrorRing.length > 12) messengerErrorRing.shift();
  }

  window.addEventListener('error', (ev) => {
    recordMessengerError('err', ev?.message || ev?.error?.message || ev?.filename || 'unknown');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev?.reason;
    recordMessengerError('rej', (r && (r.message || r.name)) || String(r || 'unknown'));
  });

  async function reportMessengerDiagnostic(reason, extra = {}) {
    const now = Date.now();
    if (now - lastDiagSentAt < 15000) return;
    lastDiagSentAt = now;
    try {
      const idbNames = (await indexedDB.databases?.().catch(() => []))
        ?.map((d) => redactDiagText(d?.name || ''))
        .filter(Boolean)
        .slice(0, 10) || [];
      const cacheKeys = (await window.caches?.keys?.().catch(() => []))
        ?.map((k) => redactDiagText(k))
        .slice(0, 8) || [];
      const swCount = (await navigator.serviceWorker?.getRegistrations?.().catch(() => []))?.length ?? -1;
      const summary = JSON.stringify({
        reason,
        origin: location.origin,
        path: redactDiagText(location.pathname),
        online: navigator.onLine,
        hidden: document.hidden,
        vis: document.visibilityState,
        idb: idbNames,
        caches: cacheKeys,
        sw: swCount,
        ...extra,
        errs: messengerErrorRing.slice(-5),
      });
      invoke('log_messenger_diag', { entry: summary })?.catch(() => {});
    } catch {}
  }

  const MESSENGER_DISCONNECTED_RE =
    /\b(?:waiting for network|no internet connection|unable to connect|trying to reconnect|you(?:'re|’re| are) offline)\b/i;
  const MESSENGER_ERROR_RE =
    /\b(?:messages couldn['’]t be loaded|unable to load messages|couldn['’]t load (?:messages|chat|conversation)|something went wrong)\b/i;

  window.addEventListener('offline', () => {
    if (isMessengerPage()) syncE2eeStuckHelper(false);
  });
  window.addEventListener('online', () => {
    lastOnlineAt = Date.now();
    messengerReconnectSince = 0;
    if (isMessengerPage()) {
      e2eeHelperDismissedPath = '';
      if (e2eeHelperMode === 'offline') removeE2eeHelper();
      syncE2eeStuckHelper(false);
    }
  });

  function removeE2eeHelper() {
    clearTimeout(repairArmTimerGlobal);
    repairArmTimerGlobal = 0;
    document.getElementById('bf-e2ee-helper')?.remove();
    document.documentElement?.removeAttribute('data-bf-e2ee-open');
    e2eeHelperMode = '';
  }

  function renderE2eeHelper(mode, _curPath, messageText, primaryLabel) {
    const existing = document.getElementById('bf-e2ee-helper');
    if (existing && e2eeHelperMode === mode) return;
    removeE2eeHelper();
    if (!document.body) return;

    e2eeHelperMode = mode;
    document.documentElement?.setAttribute('data-bf-e2ee-open', '1');
    const box = document.createElement('div');
    box.id = 'bf-e2ee-helper';
    box.setAttribute('role', 'status');

    const label = document.createElement('span');
    label.textContent = messageText;
    box.append(label);

    if (mode !== 'offline') {
      const reloadBtn = document.createElement('button');
      reloadBtn.type = 'button';
      reloadBtn.className = 'bf-e2ee-repair';
      reloadBtn.textContent = primaryLabel || 'Reload';
      reloadBtn.onclick = () => {
        reloadBtn.disabled = true;
        reloadBtn.textContent = mode === 'network' ? 'Reconnecting…' : 'Reloading…';
        const req = invoke('restart_messenger_session', {
          url: location.href,
          fullRepair: false,
        });
        if (req && typeof req.catch === 'function') {
          req.catch(() => location.reload());
        } else {
          location.reload();
        }
      };

      let repairArmed = false;
      const repairBtn = document.createElement('button');
      repairBtn.type = 'button';
      repairBtn.className = 'bf-e2ee-repair bf-e2ee-secondary';
      repairBtn.textContent = 'Repair Messenger';
      repairBtn.onclick = () => {
        if (!repairArmed) {
          repairArmed = true;
          repairBtn.classList.add('armed');
          repairBtn.textContent = 'Confirm Repair';
          clearTimeout(repairArmTimerGlobal);
          repairArmTimerGlobal = setTimeout(() => {
            repairArmTimerGlobal = 0;
            repairArmed = false;
            repairBtn.classList.remove('armed');
            repairBtn.textContent = 'Repair Messenger';
          }, 5000);
          return;
        }
        clearTimeout(repairArmTimerGlobal);
        repairArmTimerGlobal = 0;
        repairArmed = false;
        repairBtn.classList.remove('armed');
        repairBtn.disabled = true;
        repairBtn.textContent = 'Repairing…';
        const req = invoke('restart_messenger_session', { url: location.href, fullRepair: true });
        if (req && typeof req.catch === 'function') {
          req.catch(() => {
            const fallback = invoke('repair_messenger_e2ee');
            if (fallback && typeof fallback.catch === 'function') {
              fallback.catch(() => {
                repairBtn.disabled = false;
                repairBtn.textContent = 'Repair Messenger';
              });
            } else {
              repairBtn.disabled = false;
              repairBtn.textContent = 'Repair Messenger';
            }
          });
        } else {
          repairBtn.disabled = false;
          repairBtn.textContent = 'Repair Messenger';
        }
      };

      box.append(reloadBtn, repairBtn);
    }

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'bf-e2ee-dismiss';
    dismissBtn.title = 'Dismiss';
    dismissBtn.setAttribute('aria-label', 'Dismiss');
    dismissBtn.appendChild(buildCloseSvg(15));
    dismissBtn.onclick = () => {
      e2eeHelperDismissedPath = location.pathname;
      removeE2eeHelper();
    };

    box.append(dismissBtn);
    document.body.appendChild(box);
  }

  function hasMessengerStatusText(regex) {
    for (const el of document.querySelectorAll('[role="alert"], [role="status"], [role="banner"]')) {
      if (
        el.id === 'bf-e2ee-helper' ||
        el.id === 'bf-composer-status' ||
        el.closest('[data-bf-masthead="1"], [aria-hidden="true"]')
      ) {
        continue;
      }
      if (el.getClientRects().length === 0) continue;
      const txt = (el.textContent || '').trim();
      if (txt.length > 0 && txt.length < 240 && regex.test(txt)) return true;
    }
    return false;
  }

  function hasTopMainStatusText(main, regex) {
    if (!main) return false;
    try {
      const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
      let checked = 0;
      let node;
      while ((node = walker.nextNode()) && checked < 40) {
        const txt = (node.nodeValue || '').trim();
        if (!txt) continue;
        checked++;
        if (txt.length > 180) continue;
        const parent = node.parentElement;
        if (
          !parent ||
          parent.getClientRects().length === 0 ||
          parent.closest(
            '[aria-hidden="true"], [hidden], [role="textbox"], [contenteditable="true"], [role="grid"], [role="log"], [data-scope="messages_table"]'
          )
        ) {
          continue;
        }
        if (regex.test(txt)) return true;
      }
    } catch {}
    return false;
  }

  function hasMinimalMainText(main, minChars = 40) {
    if (!main) return true;
    try {
      const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
      let total = 0;
      let checked = 0;
      let node;
      while ((node = walker.nextNode()) && checked < 60) {
        const len = (node.nodeValue || '').trim().length;
        if (!len) continue;
        checked++;
        total += len;
        if (total >= minChars) return false;
      }
      return total < minChars;
    } catch {
      return false;
    }
  }

  function getContentNavigation() {
    for (const nav of document.querySelectorAll('[role="navigation"]')) {
      if (nav.closest(`[data-bf-masthead="1"], div[role="banner"], ${MODAL}, [aria-hidden="true"]`)) {
        continue;
      }
      if (nav.getClientRects().length > 0) return nav;
    }
    return null;
  }

  function hasActiveMessengerCall() {
    for (const v of document.querySelectorAll('video')) {
      if (v.srcObject) return true;
    }
    return !!document.querySelector('[aria-label*="End call" i], [aria-label*="Leave call" i], [aria-label*="Cancel call" i]');
  }

  function syncE2eeStuckHelper(auth = isAuthScreen()) {
    if (!isMessengerPage(auth)) {
      e2eeStuckSince = 0;
      messengerReconnectSince = 0;
      e2eeHelperDismissedPath = '';
      lastE2eePath = '';
      removeE2eeHelper();
      return;
    }

    const curPath = location.pathname;
    if (curPath !== lastE2eePath) {
      lastE2eePath = curPath;
      e2eeStuckSince = 0;
      messengerReconnectSince = 0;
      if (e2eeHelperMode && e2eeHelperMode !== 'offline') {
        removeE2eeHelper();
      }
    }
    if (e2eeHelperDismissedPath && e2eeHelperDismissedPath === curPath) {
      removeE2eeHelper();
      return;
    }

    // 1. Offline detection: never suggest Repair while internet is down.
    if (navigator.onLine === false) {
      e2eeStuckSince = 0;
      messengerReconnectSince = 0;
      renderE2eeHelper('offline', curPath, 'You’re offline. Messenger will reconnect when internet returns.');
      return;
    } else if (e2eeHelperMode === 'offline') {
      removeE2eeHelper();
    }

    const now = Date.now();
    const main = getVisibleMain();
    const nav = getContentNavigation();
    const onE2eePath = curPath.includes('/messages/e2ee') || curPath.includes('/e2ee/t/');
    const onThreadPath = /(?:\/messages)?\/(?:(?:e2ee|archived|requests|filtered)\/)?t\/[^/]+/i.test(curPath);

    // 2. Network reconnect / sleep-wake stuck detection (never false-trigger during active voice/video calls).
    const disconnectedBanner =
      !hasActiveMessengerCall() &&
      (hasMessengerStatusText(MESSENGER_DISCONNECTED_RE) ||
        hasTopMainStatusText(main, MESSENGER_DISCONNECTED_RE));
    if (disconnectedBanner) {
      e2eeStuckSince = 0;
      if (!messengerReconnectSince) messengerReconnectSince = now;
      const recentRecovery = now - lastOnlineAt < 25000 || now - lastWakeAt < 25000;
      const waitMs = recentRecovery ? 12000 : 20000;
      if (now - messengerReconnectSince >= waitMs) {
        void reportMessengerDiagnostic('network_banner', { waitMs });
        renderE2eeHelper('network', curPath, 'Messenger is having trouble reconnecting.', 'Reconnect');
      }
      return;
    } else {
      messengerReconnectSince = 0;
      if (e2eeHelperMode === 'network') removeE2eeHelper();
    }

    // 3. Explicit Messenger load/sync error banner inside main pane.
    const hasExplicitError =
      hasMessengerStatusText(MESSENGER_ERROR_RE) || hasTopMainStatusText(main, MESSENGER_ERROR_RE);
    if (hasExplicitError) {
      if (!e2eeStuckSince) {
        e2eeStuckSince = now;
        return;
      }
      if (now - e2eeStuckSince >= 6000) {
        void reportMessengerDiagnostic('explicit_error');
        renderE2eeHelper('error', curPath, 'Messenger couldn’t finish loading this chat.', 'Reload');
      }
      return;
    } else if (e2eeHelperMode === 'error') {
      removeE2eeHelper();
    }

    const dialogs = Array.from(document.querySelectorAll(MODAL)).filter((el) => isBlockingVisibleDialog(el));
    const hasReadyDialog = dialogs.some((d) => {
      if (d.querySelector('input, textarea, img, video, [aria-label*="Download" i], [aria-label="Close" i]')) {
        return true;
      }
      const txtLen = (d.textContent || '').trim().length;
      const hasDlgLoader = !!d.querySelector(
        '[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]'
      );
      return txtLen > 24 && !hasDlgLoader;
    });
    const hasStuckDialog = dialogs.length > 0 && !hasReadyDialog;
    // Inline PIN / Secure Storage restore form inside [role="main"] is interactive, never "stuck".
    const hasInlinePinPrompt = !!main?.querySelector(
      'input[type="password"], input[autocomplete*="one-time-code" i], input[inputmode="numeric"]'
    );
    const hasLoader = !!main?.querySelector(
      '[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]'
    );
    const hasSidebarLoader =
      !!nav?.querySelector('[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]') &&
      !nav?.querySelector(MESSENGER_THREAD_SELECTOR);
    const hasMessages = !!main?.querySelector(
      '[data-scope="messages_table"], [aria-label*="Messages in conversation" i] [role="row"], [aria-label*="Messages in conversation" i] [dir="auto"], [role="grid"] [role="row"], [role="log"] [role="listitem"], [aria-label^="React with " i], [data-testid*="message" i]'
    );
    const hasComposer = !!main?.querySelector('[role="textbox"][contenteditable="true"]');
    const hasBlankThreadPane =
      onThreadPath && !hasMessages && !hasComposer && !hasReadyDialog && !hasInlinePinPrompt && hasMinimalMainText(main, 40);
    const hasIdleEmptyPane =
      !onE2eePath &&
      !onThreadPath &&
      !hasStuckDialog &&
      !hasSidebarLoader &&
      !hasMessages &&
      !hasComposer &&
      hasTopMainStatusText(main, /no chats selected/i);

    if (
      hasReadyDialog ||
      hasInlinePinPrompt ||
      hasIdleEmptyPane ||
      ((hasMessages || hasComposer) && !hasStuckDialog && !hasSidebarLoader) ||
      (!hasLoader && !hasStuckDialog && !hasSidebarLoader && !hasBlankThreadPane) ||
      (!onE2eePath && !onThreadPath && !main && !hasStuckDialog && !hasSidebarLoader)
    ) {
      e2eeStuckSince = 0;
      removeE2eeHelper();
      return;
    }

    if (!e2eeStuckSince) {
      e2eeStuckSince = now;
      return;
    }
    if (now - e2eeStuckSince >= 20000 && stuckDiagLoggedPath !== curPath) {
      stuckDiagLoggedPath = curPath;
      void reportMessengerDiagnostic('stuck_20s', {
        loader: hasLoader,
        sidebarLoader: hasSidebarLoader,
        stuckDlg: hasStuckDialog,
        blankPane: hasBlankThreadPane,
        composer: hasComposer,
      });
    }
    // Give Meta's E2EE WebWorker enough time (60s) to finish cold decryption.
    if (now - e2eeStuckSince < 60000) return;

    if (stuck60DiagLoggedPath !== curPath) {
      stuck60DiagLoggedPath = curPath;
      void reportMessengerDiagnostic('stuck_60s', {
        loader: hasLoader,
        sidebarLoader: hasSidebarLoader,
        stuckDlg: hasStuckDialog,
        blankPane: hasBlankThreadPane,
        composer: hasComposer,
      });
    }
    renderE2eeHelper('e2ee', curPath, 'Encrypted chat taking unusually long?', 'Reload');
  }

  function isScrollableOrTallContainer(el, rect, vh) {
    if (rect.height > vh + 24) return true;
    if (el.scrollHeight > el.clientHeight + 24) return true;
    try {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') return true;
    } catch {}
    return false;
  }

  let lastEdgeLayoutSig = '';
  let lastEdgeLayoutFrames = [];

  function enforceEdgeToEdgeLayout(auth, force = false) {
    if (auth) return;

    // Always force --header-height: 0px directly on ancestors of visible [role="main"] & content [role="navigation"]
    const mainEl = getVisibleMain();
    const navEl = getContentNavigation();
    const targets = [document.documentElement, document.body, mainEl, navEl];
    for (const start of targets) {
      let cur = start;
      let guard = 0;
      while (cur && cur.nodeType === 1 && guard++ < 14) {
        if (!cur.hasAttribute('data-bf-header-root')) cur.setAttribute('data-bf-header-root', '1');
        cur = cur.parentElement;
      }
    }

    const mainAncs = new Set();
    if (mainEl && !isMessengerPage(auth)) {
      let cur = mainEl.parentElement;
      let guard = 0;
      while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement && guard++ < 14) {
        if (!cur.matches(`${MODAL}, [role="navigation"]`)) {
          mainAncs.add(cur);
        }
        cur = cur.parentElement;
      }
    }
    document.querySelectorAll('[data-bf-main-anc]').forEach((el) => {
      if (!mainAncs.has(el)) el.removeAttribute('data-bf-main-anc');
    });
    for (const el of mainAncs) {
      if (!el.hasAttribute('data-bf-main-anc')) el.setAttribute('data-bf-main-anc', '1');
    }

    if (!isMessengerPage(auth)) {
      lastEdgeLayoutSig = '';
      lastEdgeLayoutFrames = [];
      document
        .querySelectorAll('[data-bf-edge-frame], [data-bf-edge-structure], [data-bf-edge-divider]')
        .forEach((el) => {
          el.removeAttribute('data-bf-edge-frame');
          el.removeAttribute('data-bf-edge-structure');
          el.removeAttribute('data-bf-edge-divider');
        });
      return;
    }

    // Messenger Edge-to-Edge: strip floating island margins/radius on outer full-height split panes
    // while strictly skipping scrollable containers, fixed/absolute overlays, and media lightboxes.
    const vh = window.innerHeight;
    if (vh < 200) return;

    const splitCount = mainEl?.parentElement?.childElementCount ?? 0;
    const edgeSig = `${window.innerWidth}x${vh}|${location.pathname}|${splitCount}`;
    if (
      !force &&
      edgeSig === lastEdgeLayoutSig &&
      lastEdgeLayoutFrames.length > 0 &&
      lastEdgeLayoutFrames.every((el) => el.isConnected && el.hasAttribute('data-bf-edge-frame'))
    ) {
      return;
    }

    const root = document.querySelector('[id^="mount_"]') || document.body;
    if (!root) return;

    const isMediaViewerOverlay = (node) =>
      node.hasAttribute('data-bf-media-viewer') ||
      !!node.querySelector(
        '[aria-label*="Zoom in" i], [aria-label*="Zoom out" i], [aria-label*="Previous photo" i], [aria-label*="Next photo" i]'
      );

    const queue = [{ el: root, depth: 0 }];
    const frames = new Set();
    const structures = new Set();
    const dividers = new Set();
    for (let index = 0; index < queue.length; index++) {
      const { el, depth } = queue[index];
      if (depth > 8 || !el || el.nodeType !== 1) continue;
      if (
        el.getAttribute('role') === 'banner' ||
        el.hasAttribute('data-bf-masthead') ||
        el.matches(MODAL) ||
        el.closest(MODAL) ||
        el.hasAttribute('data-bf-media-viewer')
      ) {
        continue;
      }
      if (el !== root) {
        try {
          const pos = getComputedStyle(el).position;
          if (pos === 'fixed' || pos === 'absolute') continue;
        } catch {}
        if (mainEl && !el.contains(mainEl) && el !== mainEl && (!navEl || (!el.contains(navEl) && el !== navEl))) {
          continue;
        }
        if (isMediaViewerOverlay(el) && (!mainEl || !el.contains(mainEl))) continue;
      }

      const rect = el.getBoundingClientRect();
      if (depth > 0 && isScrollableOrTallContainer(el, rect, vh)) continue;

      if (rect.height >= vh * 0.72 && rect.top <= 68 && rect.width >= 200) {
        frames.add(el);

        // Check if this element is purely a structural frame around full-height panes
        const visChildren = [];
        for (const ch of el.children) {
          if (
            ch.getAttribute('role') === 'banner' ||
            ch.hasAttribute('data-bf-masthead') ||
            ch.matches(MODAL) ||
            ch.querySelector(MODAL) ||
            isMediaViewerOverlay(ch)
          ) {
            continue;
          }
          try {
            const cpos = getComputedStyle(ch).position;
            if (cpos === 'fixed' || cpos === 'absolute') continue;
          } catch {}
          const cr = ch.getBoundingClientRect();
          if (cr.height > 20 && cr.width > 20) visChildren.push({ ch, cr });
        }

        if (visChildren.length > 0 && visChildren.every((v) => v.cr.height >= vh * 0.68)) {
          structures.add(el);

          if (visChildren.length >= 2) {
            // Add crisp 1px split-pane dividers between side-by-side Messenger columns
            visChildren.sort((a, b) => a.cr.left - b.cr.left);
            for (let i = 1; i < visChildren.length; i++) {
              if (visChildren[i].cr.left >= visChildren[i - 1].cr.right - 24) {
                dividers.add(visChildren[i].ch);
              }
            }
          }
        }

        for (const ch of el.children) {
          if (ch.tagName === 'DIV') queue.push({ el: ch, depth: depth + 1 });
        }
      } else if (depth < 5) {
        for (const ch of el.children) {
          if (ch.tagName === 'DIV') queue.push({ el: ch, depth: depth + 1 });
        }
      }
    }

    for (const [attr, elements] of [
      ['data-bf-edge-frame', frames],
      ['data-bf-edge-structure', structures],
      ['data-bf-edge-divider', dividers],
    ]) {
      root.querySelectorAll(`[${attr}]`).forEach((el) => {
        if (!elements.has(el)) el.removeAttribute(attr);
      });
      for (const el of elements) {
        if (!el.hasAttribute(attr)) el.setAttribute(attr, '1');
      }
    }
    lastEdgeLayoutSig = edgeSig;
    lastEdgeLayoutFrames = Array.from(frames);
  }

  let hasTaggedMediaViewer = false;

  function clearMessengerMediaViewerTags() {
    if (!hasTaggedMediaViewer) return;
    hasTaggedMediaViewer = false;
    document
      .querySelectorAll('[data-bf-media-viewer], [data-bf-media-controls], [data-bf-media-stage]')
      .forEach((el) => {
        el.removeAttribute('data-bf-media-viewer');
        el.removeAttribute('data-bf-media-controls');
        el.removeAttribute('data-bf-media-stage');
      });
  }

  function syncMessengerMediaViewer(auth = isAuthScreen()) {
    const onMessengerMedia =
      !auth && (isMessengerPage(auth) || location.pathname.startsWith('/messenger_media'));
    if (!onMessengerMedia) {
      clearMessengerMediaViewerTags();
      return;
    }

    const candidates = Array.from(document.querySelectorAll(MODAL)).filter(
      (el) => el.getClientRects().length > 0
    );
    if (location.pathname.startsWith('/messenger_media')) {
      const main = document.querySelector('[role="main"]');
      if (main && !candidates.includes(main)) candidates.push(main);
    }
    if (!candidates.length) {
      // Fast exit during normal chatting: never scan attachment "Download" buttons or force reflows
      // unless a lightbox zoom control is actually mounted in the DOM.
      const zoomProbe = document.querySelector('[aria-label*="Zoom in" i], [aria-label*="Zoom out" i]');
      if (!zoomProbe) {
        clearMessengerMediaViewerTags();
        return;
      }
      const vw = window.innerWidth || 0;
      const vh = window.innerHeight || 0;
      for (const btn of document.querySelectorAll('[aria-label*="Zoom in" i], [aria-label*="Zoom out" i]')) {
        if (btn.closest('[role="main"], [data-bf-masthead="1"]')) continue;
        const br = btn.getBoundingClientRect();
        if (br.width <= 0 || br.height <= 0 || br.top >= 110) continue;
        let cur = btn.parentElement;
        let overlay = null;
        for (let up = 0; up < 12 && cur && cur !== document.body; up++, cur = cur.parentElement) {
          if (cur.querySelector('[role="main"]')) break;
          const r = cur.getBoundingClientRect();
          if (r.width >= vw * 0.7 && r.height >= vh * 0.8) overlay = cur;
        }
        if (overlay && !candidates.includes(overlay)) candidates.push(overlay);
      }
      if (!candidates.length) {
        clearMessengerMediaViewerTags();
        return;
      }
    }

    const viewers = new Set();
    const controls = new Set();
    const stages = new Set();

    for (const root of candidates) {
      // Never tag active WebRTC voice/video call dialogs as a photo lightbox.
      let isCallModal = false;
      for (const v of root.querySelectorAll('video')) {
        if (v.srcObject) {
          isCallModal = true;
          break;
        }
      }
      if (isCallModal) continue;

      const mediaBtns = Array.from(
        root.querySelectorAll(
          '[aria-label*="Download" i], [aria-label*="Zoom in" i], [aria-label*="Zoom out" i], [aria-label*="Forward" i], [aria-label*="Rotate" i]'
        )
      ).filter((btn) => {
        const r = btn.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.top < 110;
      });
      if (!mediaBtns.length && !location.pathname.startsWith('/messenger_media')) continue;
      const closeBtns = Array.from(root.querySelectorAll('[aria-label="Close" i]')).filter((btn) => {
        const r = btn.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.top < 110;
      });
      const actionBtns = mediaBtns.concat(closeBtns);

      let heroMedia = null;
      let bestArea = 0;
      for (const m of root.querySelectorAll('img, video')) {
        if (m.tagName === 'IMG' && !(m.currentSrc || m.src)) continue;
        if (m.closest('[role="list"], [role="listbox"]')) continue;
        const r = m.getBoundingClientRect();
        if (r.width < 160 || r.height < 120) continue;
        if (m.closest('button, [role="button"]') && (r.width < 240 || r.height < 180)) continue;
        const area = r.width * r.height;
        if (area > bestArea) {
          bestArea = area;
          heroMedia = m;
        }
      }
      if (!heroMedia) continue;

      viewers.add(root);
      stages.add(heroMedia);

      for (const btn of actionBtns) {
        let bar = btn;
        for (let up = 0; up < 6 && bar.parentElement && bar.parentElement !== root; up++) {
          const parent = bar.parentElement;
          if (parent.contains(heroMedia)) break;
          bar = parent;
        }
        controls.add(bar);
      }
    }

    const anyTagged = viewers.size > 0 || controls.size > 0 || stages.size > 0;
    if (!anyTagged && !hasTaggedMediaViewer) return;
    hasTaggedMediaViewer = anyTagged;

    for (const [attr, set] of [
      ['data-bf-media-viewer', viewers],
      ['data-bf-media-controls', controls],
      ['data-bf-media-stage', stages],
    ]) {
      document.querySelectorAll(`[${attr}]`).forEach((el) => {
        if (!set.has(el)) el.removeAttribute(attr);
      });
      for (const el of set) {
        if (!el.hasAttribute(attr)) el.setAttribute(attr, '1');
      }
    }
  }

  const trackedStickyCols = new Set();
  const trackedStickyBars = new Set();
  const trackedStickyHelpers = new Set();
  let stickyStyleObserver = null;
  let stickyRaf = 0;
  let stickyLastDiscoverAt = 0;

  function clearStickyHelperAttrs() {
    for (const el of trackedStickyHelpers) {
      el.removeAttribute('data-bf-sticky-unpad');
      el.removeAttribute('data-bf-sticky-unmargin');
      el.removeAttribute('data-bf-sticky-unshift');
      el.removeAttribute('data-bf-sticky-spacer');
      el.removeAttribute('data-bf-sticky-pull');
      el.style.removeProperty('--bf-sticky-pull');
      el._bfStickyPullPx = 0;
    }
    trackedStickyHelpers.clear();
  }

  function clearStickyColumnTracking() {
    if (stickyRaf) {
      cancelAnimationFrame(stickyRaf);
      stickyRaf = 0;
    }
    stickyStyleObserver?.disconnect();
    stickyStyleObserver = null;
    for (const el of trackedStickyCols) {
      el.removeAttribute('data-bf-sticky-top');
      el.style.removeProperty('--bf-sticky-top');
      el._bfLastRawKey = undefined;
      el._bfLastDesiredTop = undefined;
    }
    for (const bar of trackedStickyBars) {
      bar.removeAttribute('data-bf-sticky-bar');
    }
    clearStickyHelperAttrs();
    trackedStickyCols.clear();
    trackedStickyBars.clear();
  }

  function isNonCanvasOpaqueBg(bg) {
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return false;
    const norm = bg.replace(/\s+/g, '');
    if (norm === 'rgb(24,25,26)' || norm === 'rgb(240,242,245)') return false;
    return true;
  }

  function isVisibleOpaqueSubHeaderBar(bar) {
    if (!bar?.isConnected) return false;
    if (bar.getAttribute('aria-hidden') === 'true') return false;
    const r = bar.getBoundingClientRect();
    if (r.height < 36 || r.height > 96 || r.width < 320 || r.top < -8 || r.top > 90) return false;
    if ((bar.textContent || '').trim().length === 0) return false;
    if (!bar.querySelector('a, button, [role="button"], [role="tab"]')) return false;
    try {
      const cs = getComputedStyle(bar);
      if (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        cs.pointerEvents === 'none' ||
        parseFloat(cs.opacity) <= 0.1
      ) {
        return false;
      }
      if (isNonCanvasOpaqueBg(cs.backgroundColor)) return true;
      for (const ch of bar.children) {
        const cbg = getComputedStyle(ch).backgroundColor || '';
        if (isNonCanvasOpaqueBg(cbg)) return true;
      }
    } catch {}
    return false;
  }

  function parseTranslateY(transform) {
    if (!transform || transform === 'none') return 0;
    const m2d = transform.match(/^matrix\(([^)]+)\)$/);
    if (m2d) {
      const parts = m2d[1].split(',').map((n) => parseFloat(n.trim()));
      return parts.length === 6 && Number.isFinite(parts[5]) ? parts[5] : 0;
    }
    const m3d = transform.match(/^matrix3d\(([^)]+)\)$/);
    if (m3d) {
      const parts = m3d[1].split(',').map((n) => parseFloat(n.trim()));
      return parts.length === 16 && Number.isFinite(parts[13]) ? parts[13] : 0;
    }
    return 0;
  }

  function isProfileOrGroupRoute() {
    const p = location.pathname;
    if (isHomeFeedPage() || isMessengerPage() || isNotificationsPage()) return false;
    if (/^\/(?:friends|watch|videos|marketplace|saved|events|memories|search|settings|reel|reels)(?:\/|$)/i.test(p)) {
      return false;
    }
    return true;
  }

  function clampStuckProfileSideCards(desiredTop, mainRect, mainEl) {
    if (!mainEl || !isProfileOrGroupRoute()) {
      clearStickyHelperAttrs();
      return;
    }
    const mainW = mainRect ? mainRect.width : window.innerWidth;
    const mainLeft = mainRect ? mainRect.left : 0;
    const nextHelpers = new Map();
    const nextPulls = new Map();
    const markHelper = (node, attr) => {
      let set = nextHelpers.get(node);
      if (!set) {
        set = new Set();
        nextHelpers.set(node, set);
      }
      set.add(attr);
    };

    // Scan only headings inside [role="main"] (never every span[dir="auto"] across the document).
    for (const h of mainEl.querySelectorAll('h2, h3')) {
      const txt = (h.textContent || '').trim();
      if (!/^(?:Personal details|Intro|About)$/i.test(txt)) continue;
      if (h.closest(`[role="navigation"], ${MODAL}, [data-bf-masthead="1"], [data-bf-chat-dock="1"]`)) continue;
      const hr = h.getBoundingClientRect();
      if (hr.width <= 0 || hr.height <= 0 || hr.top < -24 || hr.top > 300) continue;

      // Pick the smallest enclosing card box around the heading (never walk up to the full-height left column)
      let card = null;
      let cur = h.parentElement;
      for (let up = 0; up < 8 && cur && cur !== document.body; up++, cur = cur.parentElement) {
        const cr = cur.getBoundingClientRect();
        if (cr.width >= 200 && cr.width <= Math.min(620, mainW * 0.65) && cr.height >= 56 && cr.height <= 900) {
          card = cur;
          break;
        }
      }
      if (!card) continue;

      // Account for any pull we already applied to an ancestor so we measure the natural top without flicker
      let existingPull = 0;
      for (let p = card; p && p !== document.body; p = p.parentElement) {
        if (p._bfStickyPullPx) existingPull += p._bfStickyPullPx;
      }
      const cardRect = card.getBoundingClientRect();
      const naturalCardTop = cardRect.top + existingPull;
      if (naturalCardTop <= desiredTop + 18 || naturalCardTop > 260) continue;

      // Find the 2-column row and verify the adjacent Posts column has scrolled higher than this side card
      let row = null;
      let sideCol = null;
      let siblingScrolledPast = false;
      let walk = card;
      for (let up = 0; up < 24 && walk && walk.parentElement && walk.parentElement !== document.body; up++, walk = walk.parentElement) {
        const parent = walk.parentElement;
        const wr = walk.getBoundingClientRect();
        const pr = parent.getBoundingClientRect();
        if (pr.width >= wr.width + 220 && wr.width <= Math.min(640, mainW * 0.65)) {
          row = parent;
          sideCol = walk;
          for (const sib of parent.children) {
            if (sib === walk || sib.contains(card)) continue;
            const sr = sib.getBoundingClientRect();
            if (sr.width >= 240 && sr.top < Math.min(24, naturalCardTop - 24)) {
              siblingScrolledPast = true;
              break;
            }
          }
          break;
        }
      }
      if (!siblingScrolledPast || !sideCol) continue;

      // Walk up inside this side column from the card to sideCol to catch sticky/fixed/padding/margin/spacer offsets
      let pullTarget = null;
      for (let anc = card; anc && anc !== row && anc !== document.body; anc = anc.parentElement) {
        const ar = anc.getBoundingClientRect();
        if (ar.width > Math.max(cardRect.width + 180, mainW * 0.74)) break;
        if (ar.left < mainLeft - 24) break;
        const naturalAncTop = ar.top + (anc._bfStickyPullPx || 0);
        if (naturalAncTop >= naturalCardTop - 28 && naturalAncTop <= naturalCardTop + 12) {
          pullTarget = anc;
        }
        let cs;
        try {
          cs = getComputedStyle(anc);
        } catch {
          continue;
        }
        if (cs.position === 'sticky' || cs.position === 'fixed') {
          trackedStickyCols.add(anc);
          const hadTop = anc.hasAttribute('data-bf-sticky-top');
          if (hadTop) anc.removeAttribute('data-bf-sticky-top');
          const nativeTop = parseFloat(getComputedStyle(anc).top);
          if (
            (Number.isFinite(nativeTop) && nativeTop > desiredTop + 4 && nativeTop <= 320) ||
            naturalAncTop > desiredTop + 18
          ) {
            anc.style.setProperty('--bf-sticky-top', `${desiredTop}px`);
            anc.setAttribute('data-bf-sticky-top', '1');
            anc._bfLastDesiredTop = desiredTop;
          }
        }
        const padTop = parseFloat(cs.paddingTop);
        if (Number.isFinite(padTop) && padTop > 32 && padTop <= 240) {
          markHelper(anc, 'data-bf-sticky-unpad');
        }
        const marTop = parseFloat(cs.marginTop);
        if (Number.isFinite(marTop) && marTop > 32 && marTop <= 240) {
          markHelper(anc, 'data-bf-sticky-unmargin');
        }
        if (!anc._bfStickyPullPx) {
          const ty = parseTranslateY(cs.transform);
          if (ty > 32 && ty <= 240) {
            markHelper(anc, 'data-bf-sticky-unshift');
          }
        }
        const prevSib = anc.previousElementSibling;
        if (
          prevSib &&
          prevSib.tagName === 'DIV' &&
          !prevSib.querySelector('img, svg, video, a, button') &&
          (prevSib.textContent || '').trim().length === 0
        ) {
          const pr = prevSib.getBoundingClientRect();
          if (pr.height >= 36 && pr.height <= 240 && pr.top >= -20 && pr.bottom <= naturalCardTop + 8) {
            markHelper(prevSib, 'data-bf-sticky-spacer');
          }
        }
        if (anc === sideCol) break;
      }

      // Apply direct CSS helper attrs now and re-check if the card STILL hangs below desiredTop
      for (const [el, attrs] of nextHelpers) {
        for (const a of attrs) {
          if (!el.hasAttribute(a)) el.setAttribute(a, '1');
        }
      }
      const afterRect = card.getBoundingClientRect();
      const afterNaturalTop = afterRect.top + existingPull;
      if (afterNaturalTop > desiredTop + 18 && afterNaturalTop <= 260 && pullTarget) {
        const pullPx = Math.min(220, Math.round(afterNaturalTop - desiredTop));
        if (pullPx > 16) {
          nextPulls.set(pullTarget, pullPx);
          markHelper(pullTarget, 'data-bf-sticky-pull');
        }
      }
    }

    for (const prev of Array.from(trackedStickyHelpers)) {
      const attrs = nextHelpers.get(prev);
      for (const a of ['data-bf-sticky-unpad', 'data-bf-sticky-unmargin', 'data-bf-sticky-unshift', 'data-bf-sticky-spacer']) {
        if (!attrs?.has(a) && prev.hasAttribute(a)) prev.removeAttribute(a);
      }
      if (!nextPulls.has(prev)) {
        if (prev.hasAttribute('data-bf-sticky-pull')) prev.removeAttribute('data-bf-sticky-pull');
        prev.style.removeProperty('--bf-sticky-pull');
        prev._bfStickyPullPx = 0;
      }
      if ((!attrs || !attrs.size) && !nextPulls.has(prev)) trackedStickyHelpers.delete(prev);
    }
    for (const [el, attrs] of nextHelpers) {
      for (const a of attrs) {
        if (!el.hasAttribute(a)) el.setAttribute(a, '1');
      }
      trackedStickyHelpers.add(el);
    }
    for (const [el, pullPx] of nextPulls) {
      if (el._bfStickyPullPx !== pullPx) {
        el.style.setProperty('--bf-sticky-pull', `-${pullPx}px`);
        el._bfStickyPullPx = pullPx;
      }
      if (!el.hasAttribute('data-bf-sticky-pull')) el.setAttribute('data-bf-sticky-pull', '1');
      trackedStickyHelpers.add(el);
    }
  }

  let applyingStickyOffsets = false;

  function applyStickyColumnOffsets() {
    stickyRaf = 0;
    if (document.hidden || applyingStickyOffsets) return;
    if (isHomeFeedPage() || isMessengerPage() || isAuthScreen()) return;
    if (!trackedStickyCols.size && !trackedStickyBars.size && !isProfileOrGroupRoute()) return;

    applyingStickyOffsets = true;
    try {
      let desiredTop = 16;
      for (const bar of Array.from(trackedStickyBars)) {
        if (!bar.isConnected) {
          trackedStickyBars.delete(bar);
          continue;
        }
        if (isVisibleOpaqueSubHeaderBar(bar)) {
          const rBefore = bar.getBoundingClientRect();
          if (rBefore.top > 4 && rBefore.top <= 90 && !bar.hasAttribute('data-bf-sticky-bar')) {
            bar.setAttribute('data-bf-sticky-bar', '1');
          }
          const r = bar.getBoundingClientRect();
          if (r.top >= -8 && r.top <= 24) {
            desiredTop = Math.max(desiredTop, Math.round(r.bottom) + 16);
          }
        } else if (bar.hasAttribute('data-bf-sticky-bar')) {
          bar.removeAttribute('data-bf-sticky-bar');
        }
      }

      for (const el of Array.from(trackedStickyCols)) {
        if (!el.isConnected) {
          trackedStickyCols.delete(el);
          continue;
        }
        const curRect = el.getBoundingClientRect();
        const rawKey = `${el.getAttribute('style') || ''}|${typeof el.className === 'string' ? el.className : ''}`;
        const visiblyOffset = !el.hasAttribute('data-bf-sticky-top') && curRect.top > desiredTop + 8 && curRect.top <= 260;
        if (!visiblyOffset && rawKey === el._bfLastRawKey && desiredTop === el._bfLastDesiredTop) continue;

        const hadAttr = el.hasAttribute('data-bf-sticky-top');
        if (hadAttr) el.removeAttribute('data-bf-sticky-top');
        let nativeTop = NaN;
        try {
          const cs = getComputedStyle(el);
          if (cs.position === 'sticky' || cs.position === 'fixed') {
            nativeTop = parseFloat(cs.top);
            if (!Number.isFinite(nativeTop)) nativeTop = parseFloat(cs.insetBlockStart);
          }
        } catch {}
        el._bfLastDesiredTop = desiredTop;

        if (Number.isFinite(nativeTop) && nativeTop > desiredTop + 4 && nativeTop <= 320) {
          el.style.setProperty('--bf-sticky-top', `${desiredTop}px`);
          el.setAttribute('data-bf-sticky-top', '1');
        } else {
          el.style.removeProperty('--bf-sticky-top');
        }
        el._bfLastRawKey = `${el.getAttribute('style') || ''}|${typeof el.className === 'string' ? el.className : ''}`;
      }

      const main = getVisibleMain();
      clampStuckProfileSideCards(desiredTop, main ? main.getBoundingClientRect() : null, main);
    } finally {
      applyingStickyOffsets = false;
    }
  }

  function scheduleStickyColumnSync() {
    if (stickyRaf || document.hidden || applyingStickyOffsets) return;
    if (!trackedStickyCols.size && !trackedStickyBars.size && !isProfileOrGroupRoute()) return;
    stickyRaf = requestAnimationFrame(applyStickyColumnOffsets);
  }

  function getVisibleMain() {
    let best = null;
    let bestArea = 0;
    for (const el of document.querySelectorAll('[role="main"]')) {
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.width >= 200 && r.height >= 100 && area > bestArea) {
        bestArea = area;
        best = el;
      }
    }
    return best || document.querySelector('[role="main"]');
  }

  function syncStickyColumnOffsets(auth = isAuthScreen()) {
    const main = getVisibleMain();
    if (auth || !main || isHomeFeedPage(auth) || isMessengerPage(auth) || !isProfileOrGroupRoute()) {
      clearStickyColumnTracking();
      return;
    }

    const mainRect = main.getBoundingClientRect();
    if (mainRect.width < 420) {
      clearStickyColumnTracking();
      return;
    }

    // Shallow BFS limited to layout column wrappers (depth <= 7) instead of scanning all 10k DOM nodes.
    const nextCols = new Set();
    const nextBars = new Set();
    const queue = [{ el: main, depth: 0 }];
    let visited = 0;
    for (let qi = 0; qi < queue.length && visited < 260; qi++) {
      const { el, depth } = queue[qi];
      if (!el || el.nodeType !== 1) continue;
      if (
        el.matches(`${MODAL}, [role="navigation"], [role="article"], [data-bf-masthead="1"], [data-bf-chat-dock="1"], [data-bf-toast-notif="1"]`)
      ) {
        continue;
      }
      if (typeof el.id === 'string' && el.id.startsWith('bf-')) continue;
      visited++;
      if (depth > 0 && (el.tagName === 'DIV' || el.tagName === 'ASIDE' || el.tagName === 'SECTION')) {
        let pos = '';
        try {
          pos = getComputedStyle(el).position;
        } catch {}
        if (pos === 'sticky' || pos === 'fixed') {
          const r = el.getBoundingClientRect();
          if (
            r.left >= mainRect.left - 24 &&
            r.width >= mainRect.width * 0.6 &&
            r.height >= 36 &&
            r.height <= 96 &&
            r.top >= -8 &&
            r.top <= 90
          ) {
            nextBars.add(el);
          } else if (
            r.left >= mainRect.left - 24 &&
            r.width >= 180 &&
            r.width < mainRect.width * 0.78 &&
            ((pos === 'sticky' && (r.height >= 40 || el.scrollHeight >= 40)) ||
              (pos === 'fixed' && r.height >= 160))
          ) {
            nextCols.add(el);
          }
        }
      }
      if (depth < 7) {
        for (const ch of el.children) {
          if (ch.tagName === 'DIV' || ch.tagName === 'ASIDE' || ch.tagName === 'SECTION') {
            queue.push({ el: ch, depth: depth + 1 });
          }
        }
      }
    }

    for (const prev of Array.from(trackedStickyCols)) {
      if (!nextCols.has(prev)) {
        prev.removeAttribute('data-bf-sticky-top');
        prev.style.removeProperty('--bf-sticky-top');
        prev._bfLastRawKey = undefined;
        prev._bfLastDesiredTop = undefined;
        trackedStickyCols.delete(prev);
      }
    }

    for (const prevBar of Array.from(trackedStickyBars)) {
      if (!nextBars.has(prevBar)) {
        prevBar.removeAttribute('data-bf-sticky-bar');
        trackedStickyBars.delete(prevBar);
      }
    }
    for (const b of nextBars) trackedStickyBars.add(b);

    let addedCol = false;
    for (const col of nextCols) {
      if (!trackedStickyCols.has(col)) {
        trackedStickyCols.add(col);
        addedCol = true;
      }
    }

    if (!trackedStickyCols.size && !trackedStickyBars.size) {
      stickyStyleObserver?.disconnect();
      stickyStyleObserver = null;
      applyStickyColumnOffsets();
      return;
    }

    if (addedCol || !stickyStyleObserver) {
      stickyStyleObserver?.disconnect();
      stickyStyleObserver = new MutationObserver(scheduleStickyColumnSync);
      for (const col of trackedStickyCols) {
        stickyStyleObserver.observe(col, { attributes: true, attributeFilter: ['style', 'class'] });
      }
    }
    applyStickyColumnOffsets();
  }

  // ── 6b. Hide Non-Messenger Chats & Route In-Page Notification Cards to Windows ──
  let lastProfileMessageClickAt = 0;
  document.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || isMessengerPage() || isAuthScreen()) return;
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const btn = target.closest('button, [role="button"], a');
      if (!btn || !btn.closest('[role="main"]')) return;
      const label = (btn.getAttribute('aria-label') || btn.textContent || '').trim();
      if (/^(?:Message|Send message|Mensahe|Magpadala ng mensahe)$/i.test(label)) {
        lastProfileMessageClickAt = Date.now();
      }
    },
    true
  );

  let hasChatDockTags = false;

  function syncNonMessengerChats(auth = isAuthScreen()) {
    if (auth || isMessengerPage(auth)) {
      if (hasChatDockTags) {
        hasChatDockTags = false;
        document.querySelectorAll('[data-bf-chat-dock]').forEach((el) => el.removeAttribute('data-bf-chat-dock'));
      }
      return;
    }

    const vw = window.innerWidth || 1200;
    const chatContainers = new Set();
    const anchors = document.querySelectorAll(
      '[aria-label="New message" i], [aria-label="Close chat" i], [aria-label="Minimize chat" i], [aria-label="Open in Messenger" i], [aria-label="Close all chats" i], [aria-label="Chat options" i], [data-pagelet^="MWChat"], [role="dialog"][aria-label="Messenger" i], [role="dialog"][aria-label="Chats" i]'
    );

    for (const anchor of anchors) {
      if (anchor.closest('[role="main"], [data-bf-masthead="1"], [data-bf-media-viewer="1"]')) continue;
      if (typeof anchor.id === 'string' && anchor.id.startsWith('bf-')) continue;

      // If user intentionally clicked a profile's "Message" button, open the real Messenger thread instead of a mini chat popup
      if (Date.now() - lastProfileMessageClickAt < 5000) {
        const openLink =
          anchor.matches('a[href*="/messages/"]')
            ? anchor
            : anchor.closest('[role="dialog"], [data-pagelet^="MWChat"], div')?.querySelector('a[href*="/messages/"]');
        if (openLink) {
          const href = openLink.getAttribute('href');
          if (href && /\/messages\//i.test(href)) {
            lastProfileMessageClickAt = 0;
            const resolved = normalizeFbUrl(openLink.href || href);
            if (resolved) {
              openCleanMessengerUrl(resolved.href);
              return;
            }
          }
        }
      }

      let box = anchor;
      let cur = anchor.parentElement;
      for (let up = 0; up < 10 && cur && cur !== document.body; up++, cur = cur.parentElement) {
        if (
          cur.id?.startsWith('mount_') ||
          cur.matches('[role="main"], [role="navigation"], [data-bf-masthead="1"]') ||
          cur.querySelector('[role="main"], [data-bf-masthead="1"]')
        ) {
          break;
        }
        const r = cur.getBoundingClientRect();
        if (r.width > vw * 0.85 && r.height > window.innerHeight * 0.85) break;
        let pos = '';
        try {
          pos = getComputedStyle(cur).position;
        } catch {}
        if (
          pos === 'fixed' ||
          cur.matches('[role="dialog"], [data-pagelet^="MWChat"], [data-pagelet*="ChatTab"], [data-pagelet*="ChatDock"]')
        ) {
          box = cur;
        }
      }
      chatContainers.add(box);
    }

    // Only hide standalone Contacts / Group Chats right rails on non-Home pages (never wiping Group About/Rules sidebars).
    for (const comp of document.querySelectorAll('[role="complementary"]')) {
      if (comp.closest('[role="main"], [data-bf-masthead="1"]')) continue;
      const txt = (comp.textContent || '').trim();
      if (
        /\b(?:Contacts|Group chats|Group conversations)\b/i.test(txt) &&
        !/\b(?:Recent media|About|Group rules|Members|Admin|Activity)\b/i.test(txt)
      ) {
        chatContainers.add(comp);
      }
    }

    document.querySelectorAll('[data-bf-chat-dock]').forEach((el) => {
      if (!chatContainers.has(el)) el.removeAttribute('data-bf-chat-dock');
    });
    for (const el of chatContainers) {
      if (!el.hasAttribute('data-bf-chat-dock')) el.setAttribute('data-bf-chat-dock', '1');
    }
    hasChatDockTags = chatContainers.size > 0;
  }

  function ensureNativeNotificationPermission(auth = isAuthScreen()) {
    if (auth || requestedNativeNotifPerm) return;
    requestedNativeNotifPerm = true;
    try {
      if (typeof window.Notification === 'function' && window.Notification.permission === 'default') {
        window.Notification.requestPermission?.()?.catch?.(() => {});
      }
    } catch {}
  }

  function syncWebNotificationToasts(auth = isAuthScreen()) {
    if (auth) return;
    const onMessenger = isMessengerPage(auth);
    const vh = window.innerHeight || 720;
    const candidates = new Set();

    const selector = onMessenger
      ? '[aria-label*="New notification" i], [role="alert"], [role="status"], [role="dialog"]'
      : '[aria-label*="New notification" i], [aria-label*="New message" i], [role="alert"], [role="status"], [role="dialog"]';
    for (const el of document.querySelectorAll(selector)) {
      if (el.matches('button, [role="button"], a')) continue;
      if (el.closest('[role="main"], [role="navigation"], [data-bf-masthead="1"], [data-bf-media-viewer="1"], #bf-composer-status, #bf-e2ee-helper')) {
        continue;
      }
      candidates.add(el);
    }

    // Only check shallow top-level toast portals outside [role="main"] (never scan all 10k DOM nodes in Messenger).
    const mountRoot = document.querySelector('[id^="mount_"]');
    const portalHosts = [document.body, mountRoot].filter(Boolean);
    for (const host of portalHosts) {
      for (const child of host.children) {
        if (
          child.nodeType !== 1 ||
          child.tagName === 'SCRIPT' ||
          child.tagName === 'STYLE' ||
          child.tagName === 'LINK' ||
          child.childElementCount > 40 ||
          child.matches('[role="main"], [role="navigation"], [data-bf-masthead="1"], #bf-composer-status, #bf-e2ee-helper')
        ) {
          continue;
        }
        if (child.querySelector('[role="main"], [role="navigation"]')) continue;
        const text = (child.textContent || '').trim();
        if (text.length > 0 && text.length < 360 && /\bNew notification\b|\bNew message\b/i.test(text)) {
          candidates.add(child);
        }
      }
    }

    // Un-tag any element previously marked as a toast if it later hydrated interactive inputs or modal dialog.
    for (const prev of document.querySelectorAll('[data-bf-toast-notif="1"]')) {
      if (prev.getAttribute('aria-modal') === 'true' || prev.querySelector('input, textarea, [contenteditable="true"], video')) {
        prev.removeAttribute('data-bf-toast-notif');
      }
    }

    for (const el of candidates) {
      if (!el?.isConnected) continue;
      if (typeof el.id === 'string' && el.id.startsWith('bf-')) continue;
      if (el.matches('button, [role="button"], a')) continue;
      if (el.getAttribute('aria-modal') === 'true') continue;
      if (el.closest('[role="main"], [role="navigation"], [data-bf-masthead="1"], [data-bf-media-viewer="1"], #bf-composer-status, #bf-e2ee-helper')) {
        continue;
      }
      if (el.querySelector('[role="main"], input, textarea, [contenteditable="true"], video')) continue;
      if (isNotificationsDialog(el)) continue;

      const txt = (el.textContent || '').trim();
      if (onMessenger && (MESSENGER_DISCONNECTED_RE.test(txt) || MESSENGER_ERROR_RE.test(txt) || /\b(?:pin|encrypted|end-to-end|restore|secure storage)\b/i.test(txt))) {
        continue;
      }

      const aria = el.getAttribute('aria-label') || '';
      const explicitLabel = onMessenger
        ? /new notification/i.test(aria)
        : /new notification|new message/i.test(aria);
      const r = el.getBoundingClientRect();
      if (!explicitLabel && !el.hasAttribute('data-bf-toast-notif')) {
        if (r.width < 180 || r.width > 480 || r.height < 44 || r.height > 260) continue;
        if (r.left > 180 || r.bottom < vh - 220) continue;
      }

      const hasNotifHeader = /\bNew notification\b|\bNew message\b/i.test(txt);
      const hasNotifLink = !!el.querySelector(
        'a[href*="notif_id="], a[href*="notif_t="], a[href*="/notifications"], a[href*="/messages/"]'
      );
      const hasAvatar = !!el.querySelector('img, svg image');
      const hasClose = !!el.querySelector('[aria-label*="Close" i], [aria-label*="Dismiss" i]');

      if (!explicitLabel && !hasNotifHeader && !(hasNotifLink && hasAvatar && hasClose)) continue;

      let card = el;
      let cur = el.parentElement;
      for (let up = 0; up < 5 && cur && cur !== document.body; up++, cur = cur.parentElement) {
        if (cur.id?.startsWith('mount_') || cur.querySelector('[role="main"], [data-bf-masthead="1"]')) break;
        const cr = cur.getBoundingClientRect();
        if (cr.width > 500 || cr.height > 300) break;
        let isFixed = false;
        try {
          isFixed = getComputedStyle(cur).position === 'fixed';
        } catch {}
        if (cur.children.length === 1 || isFixed) {
          card = cur;
        }
      }

      if (!card.hasAttribute('data-bf-toast-notif')) {
        card.setAttribute('data-bf-toast-notif', '1');
      }
    }
  }

  // ── 7. Account Switcher on Signed-out Pages ────────────────────────────────
  function syncAuthPersonalization(auth = isAuthScreen()) {
    let switchBtn = document.getElementById('bf-auth-switch');

    if (!auth) {
      if (switchBtn) switchBtn.remove();
      return;
    }

    const rawName = String(cfg.activeAccountName || '').trim();
    const slotName = !rawName || rawName === 'Account 1' ? 'Personal' : rawName;

    if (!switchBtn && document.body) {
      switchBtn = document.createElement('button');
      switchBtn.id = 'bf-auth-switch';
      switchBtn.type = 'button';
      switchBtn.onclick = () => invoke('set_overlay_open', { open: true })?.catch(() => {});
      document.body.appendChild(switchBtn);
    }
    if (switchBtn && switchBtn.textContent !== `${slotName} · Switch Account`) {
      switchBtn.textContent = `${slotName} · Switch Account`;
    }
  }

  // ── 8. True Gap-Filling Masonry Engine for 2 & 3 Columns ───────────────────
  let watchedFeedEl = null;
  let feedListObserver = null;
  let masonryRaf = 0;
  let observedMasonryItems = new WeakSet();
  let backfillCount = 0;
  let backfillLastAt = 0;
  let backfillLastRenderedPosts = 0;
  let backfillColumnBottom = 0;
  let backfillLastUserScrollY = 0;
  let backfillTimer = 0;
  const MASONRY_SIDE_PADDING = 16;
  let lastObservedFeedW = 0;
  const feedWidthObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          syncStoryWidth();
          const w = watchedFeedEl?.clientWidth || 0;
          if (w && w !== lastObservedFeedW) {
            lastObservedFeedW = w;
            scheduleMasonryLayout(false);
          }
        })
      : null;

  const itemResizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => scheduleMasonryLayout(false))
      : null;

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    scheduleMasonryLayout(false);
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeTimer = 0;
      if (document.hidden) return;
      const auth = isAuthScreen();
      try {
        syncStoryWidth();
        scheduleMasonryLayout(false);
        enforceEdgeToEdgeLayout(auth, true);
        syncMessengerMediaViewer(auth);
        syncDockedNotifsRail(auth);
        syncWideScreenLayout(auth);
        syncStickyColumnOffsets(auth);
      } catch {}
    }, 120);
  });

  window.addEventListener(
    'scroll',
    () => {
      if (window.scrollY >= 20) {
        lastPreModalScrollY = window.scrollY;
      } else if (
        !lastModalOpen &&
        !hasVisibleModal() &&
        !getVisibleMain()?.closest('[aria-hidden="true"]')
      ) {
        lastPreModalScrollY = window.scrollY;
      }
      if (lastModalOpen || hasVisibleModal()) return;
      if (watchedFeedEl?.hasAttribute('data-bf-masonry') && isHomeFeedPage()) {
        if (Math.abs(window.scrollY - backfillLastUserScrollY) > 180) {
          backfillLastUserScrollY = window.scrollY;
          backfillCount = 0;
        }
        const effCols = watchedFeedEl._bfLastEffCols || Math.min(3, Math.max(1, Number(cfg.feedColumns) || 1));
        if (watchedFeedEl.getBoundingClientRect().top + backfillColumnBottom < window.innerHeight + getMasonryPreloadPx(effCols)) {
          scheduleFeedBackfill();
        }
      } else if (!isHomeFeedPage() && !isMessengerPage() && !isAuthScreen()) {
        scheduleStickyColumnSync();
      }
    },
    { capture: true, passive: true }
  );

  document.addEventListener(
    'load',
    (e) => {
      const t = e.target;
      if (watchedFeedEl && (t?.tagName === 'IMG' || t?.tagName === 'VIDEO') && watchedFeedEl.contains(t)) {
        scheduleMasonryLayout(false);
      }
    },
    true
  );

  function stopObservingMasonry() {
    itemResizeObserver?.disconnect();
    observedMasonryItems = new WeakSet();
  }

  function teardownMasonry(feedEl) {
    if (masonryRaf) {
      cancelAnimationFrame(masonryRaf);
      masonryRaf = 0;
    }
    if (!feedEl?.hasAttribute('data-bf-masonry')) return;
    stopObservingMasonry();
    clearTimeout(backfillTimer);
    backfillTimer = 0;
    backfillCount = 0;
    backfillLastRenderedPosts = 0;
    feedEl.removeAttribute('data-bf-masonry');
    feedEl.removeAttribute('data-bf-masonry-ready');
    feedEl.style.removeProperty('height');
    feedEl._bfTotalH = 0;
    feedEl._bfLastEffCols = 0;
    for (const ch of feedEl.children) {
      clearMasonryItem(ch);
    }
    syncStoryWidth();
  }

  function clearMasonryItem(ch) {
    if (!ch._bfMasonryStyled) return;
    ch._bfMasonryStyled = false;
    ch._bfW = 0;
    ch._bfX = null;
    ch._bfY = null;
    ch._bfCol = null;
    ch._bfLockedCol = null;
    ch._bfLockedCols = null;
    ch.style.removeProperty('position');
    ch.style.removeProperty('top');
    ch.style.removeProperty('left');
    ch.style.removeProperty('width');
    ch.style.removeProperty('max-width');
    ch.style.removeProperty('transform');
  }

  function isUnitHiddenBySettings(el) {
    const h = el.getAttribute('data-bf-hidden');
    if (h === 'ad' && cfg.blockAds) return true;
    if (h === 'suggested' && cfg.hideSuggested) return true;
    if (h === 'reels' && cfg.hideReels) return true;
    if (el.hasAttribute('data-bf-stories-box') && cfg.hideStories) return true;
    return el.hasAttribute('data-bf-inline-composer');
  }

  function isPureSkeletonUnit(ch, h) {
    if (h < 12) return true;
    if ((ch.textContent || '').trim().length >= 18) return false;
    return !!ch.querySelector(
      '[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]'
    );
  }

  function syncStoryWidth() {
    const width = watchedFeedEl?.clientWidth || 0;
    if (!width) return;
    const padding = watchedFeedEl.hasAttribute('data-bf-masonry') ? MASONRY_SIDE_PADDING * 2 : 0;
    const span = `${width - padding}px`;
    const style = document.documentElement.style;
    if (style.getPropertyValue('--bf-feed-span') !== span) style.setProperty('--bf-feed-span', span);
  }

  function scheduleMasonryLayout(resetLocks) {
    if (!watchedFeedEl) return;
    if (Number(cfg.feedColumns) <= 1) {
      teardownMasonry(watchedFeedEl);
      return;
    }
    if (resetLocks) {
      for (const ch of watchedFeedEl.children) {
        ch._bfLockedCol = null;
        ch._bfLockedCols = null;
      }
    }
    if (document.hidden || masonryRaf) return;
    masonryRaf = requestAnimationFrame(() => {
      masonryRaf = 0;
      layoutMasonryFeed();
    });
  }

  function scheduleFeedBackfill() {
    const effCols = Math.min(3, Math.max(1, Number(cfg.feedColumns) || 1));
    const maxBackfills = effCols * 3;
    if (effCols <= 1 || backfillCount >= maxBackfills || backfillTimer) return;
    const backoffMs = Math.min(2600, 220 * Math.pow(1.6, Math.min(backfillCount, 5)));
    const elapsed = Date.now() - backfillLastAt;
    backfillTimer = setTimeout(() => {
      backfillTimer = 0;
      const feedEl = watchedFeedEl;
      const activeCols = feedEl?._bfLastEffCols || effCols;
      const preloadAheadPx = getMasonryPreloadPx(activeCols);
      if (
        !feedEl?.isConnected || document.hidden || !isHomeFeedPage() ||
        !feedEl.hasAttribute('data-bf-masonry') ||
        lastModalOpen || hasVisibleModal() || feedEl.closest('[aria-hidden="true"]') ||
        feedEl.getBoundingClientRect().top + backfillColumnBottom >= window.innerHeight + preloadAheadPx
      ) return;

      backfillLastAt = Date.now();
      backfillCount++;
      reconcileFeedSentinels();
      window.dispatchEvent(new Event('scroll'));
      scheduleFeedBackfill();
    }, Math.max(80, Math.round(backoffMs - elapsed)));
  }

  function layoutMasonryFeed() {
    const feedEl = watchedFeedEl;
    if (!feedEl?.isConnected || document.hidden) return;
    if (lastModalOpen || hasVisibleModal() || feedEl.closest('[aria-hidden="true"]')) return;

    const wantCols = Math.min(3, Math.max(1, Number(cfg.feedColumns) || 1));
    if (!isHomeFeedPage() || wantCols <= 1) {
      teardownMasonry(feedEl);
      window.__bfFinishLoading?.(true);
      return;
    }

    const containerW = feedEl.clientWidth || feedEl.parentElement?.clientWidth || 0;
    if (containerW < 880) {
      teardownMasonry(feedEl);
      window.__bfFinishLoading?.(true);
      return;
    }

    const effCols = wantCols === 3 ? (containerW < 1300 ? 2 : 3) : 2;
    if (feedEl._bfLastEffCols && feedEl._bfLastEffCols !== effCols) {
      for (const ch of feedEl.children) {
        ch._bfLockedCol = null;
        ch._bfLockedCols = null;
      }
    }
    feedEl._bfLastEffCols = effCols;

    const PAD_X = MASONRY_SIDE_PADDING;
    const GAP = 16;
    const innerW = containerW - PAD_X * 2;
    const colWidth = Math.floor((innerW - GAP * (effCols - 1)) / effCols);

    if (feedEl.getAttribute('data-bf-masonry') !== '1') {
      feedEl.setAttribute('data-bf-masonry', '1');
      syncStoryWidth();
    }

    const activeItems = [];
    const children = feedEl.children;

    // Pass 1: Synchronously classify new cards before first paint, hide filtered items, and set column widths
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (ch.nodeType !== 1) continue;
      const needsClassification = pendingPosts.delete(ch) || !hydratingUnits.has(ch);
      if (ch.dataset.bfChecked !== 'done' && needsClassification) {
        processPostUnit(ch);
      }
      if (isUnitHiddenBySettings(ch)) {
        if (observedMasonryItems.delete(ch)) itemResizeObserver?.unobserve(ch);
        clearMasonryItem(ch);
        continue;
      }

      if (itemResizeObserver && !observedMasonryItems.has(ch)) {
        observedMasonryItems.add(ch);
        itemResizeObserver.observe(ch);
      }

      const isStoryTray = ch.hasAttribute('data-bf-stories-box');
      const isFullSpan = isStoryTray || ch.hasAttribute('data-bf-full-span');
      let targetW = colWidth;
      if (isFullSpan) targetW = isStoryTray ? innerW : Math.min(680, innerW);

      if (!ch._bfMasonryStyled) {
        ch._bfMasonryStyled = true;
        ch.style.setProperty('position', 'absolute', 'important');
        ch.style.setProperty('top', '0px', 'important');
        ch.style.setProperty('left', '0px', 'important');
      }
      if (ch._bfW !== targetW) {
        ch._bfW = targetW;
        ch.style.setProperty('width', `${targetW}px`, 'important');
        ch.style.setProperty('max-width', `${targetW}px`, 'important');
      }

      activeItems.push({ ch, isFullSpan });
    }

    // Pass 2: Single batched DOM height read (zero layout thrashing)
    const heights = new Array(activeItems.length);
    const skeletons = new Array(activeItems.length);
    const feedTopRect = feedEl.getBoundingClientRect().top;
    const feedDocTop = feedTopRect + window.scrollY;
    const extStories = !cfg.hideStories
      ? document.querySelector('[data-bf-stories-box="1"]:not([data-bf-full-span])')
      : null;
    const topPad = extStories && extStories.offsetHeight > 20 ? 0 : 12;

    for (let i = 0; i < activeItems.length; i++) {
      heights[i] = activeItems[i].ch.offsetHeight;
    }

    // Record synchronous scroll anchor before updating transform positions
    let scrollAnchor = null;
    let prevAnchorY = 0;
    if (window.scrollY > 32) {
      const targetDocY = window.scrollY + 72;
      let bestDist = Infinity;
      for (let i = 0; i < activeItems.length; i++) {
        const { ch, isFullSpan } = activeItems[i];
        const h = heights[i];
        if (isFullSpan || ch._bfY == null || h < 12) continue;
        const itemTop = feedDocTop + ch._bfY;
        if (itemTop + h < window.scrollY || itemTop > window.scrollY + window.innerHeight) continue;
        skeletons[i] = isPureSkeletonUnit(ch, h);
        if (skeletons[i]) continue;
        if (lastClickedArea && (lastClickedArea === ch || ch.contains(lastClickedArea))) {
          scrollAnchor = ch;
          prevAnchorY = ch._bfY;
          break;
        }
        const dist = Math.abs(itemTop - targetDocY);
        if (dist < bestDist) {
          bestDist = dist;
          scrollAnchor = ch;
          prevAnchorY = ch._bfY;
        }
      }
    }

    // Pass 3: Shortest-column waterfall placement + batched translate3d writes
    const colHeights = new Array(effCols).fill(topPad);
    let renderedPosts = 0;

    for (let i = 0; i < activeItems.length; i++) {
      const { ch, isFullSpan } = activeItems[i];
      const h = heights[i];

      if (isFullSpan) {
        const y = Math.round(Math.max(...colHeights));
        const x = Math.round((containerW - ch._bfW) / 2);
        if (ch._bfX !== x || ch._bfY !== y) {
          ch._bfX = x;
          ch._bfY = y;
          ch.style.setProperty('transform', `translate3d(${x}px, ${y}px, 0)`, 'important');
        }
        const nextY = h >= 16 ? y + h + GAP : y;
        colHeights.fill(nextY);
        continue;
      }

      // Find current shortest column to fill vertical gaps dynamically
      let shortestCol = 0;
      for (let c = 1; c < effCols; c++) {
        if (colHeights[c] < colHeights[shortestCol]) shortestCol = c;
      }

      if (h < 12) {
        const x = PAD_X + shortestCol * (colWidth + GAP);
        const y = Math.round(colHeights[shortestCol]);
        if (ch._bfX !== x || ch._bfY !== y) {
          ch._bfX = x;
          ch._bfY = y;
          ch.style.setProperty('transform', `translate3d(${x}px, ${y}px, 0)`, 'important');
        }
        continue;
      }

      const isSkeleton = skeletons[i] ?? isPureSkeletonUnit(ch, h);
      let col = shortestCol;
      if (!isSkeleton) {
        if (ch._bfLockedCol != null && ch._bfLockedCols === effCols && ch._bfLockedCol < effCols) {
          col = ch._bfLockedCol;
        } else if (h >= 40) {
          ch._bfLockedCol = col;
          ch._bfLockedCols = effCols;
        }
        if (h >= 40) renderedPosts++;
      }

      ch._bfCol = col;
      ch._bfColCount = effCols;

      const x = PAD_X + col * (colWidth + GAP);
      const y = Math.round(colHeights[col]);

      if (ch._bfX !== x || ch._bfY !== y) {
        ch._bfX = x;
        ch._bfY = y;
        ch.style.setProperty('transform', `translate3d(${x}px, ${y}px, 0)`, 'important');
      }

      // Always advance column height by the full measured height so cards never overlap.
      colHeights[col] = y + h + GAP;
    }

    const totalH = Math.max(240, Math.ceil(Math.max(...colHeights)));
    if (feedEl._bfTotalH !== totalH) {
      feedEl._bfTotalH = totalH;
      feedEl.style.setProperty('height', `${totalH}px`, 'important');
    }

    if ((renderedPosts > 0 || children.length > 0) && !feedEl.hasAttribute('data-bf-masonry-ready')) {
      feedEl.setAttribute('data-bf-masonry-ready', '1');
    }
    window.__bfFinishLoading?.();

    if (scrollAnchor && scrollAnchor._bfY != null) {
      const drift = scrollAnchor._bfY - prevAnchorY;
      if (drift !== 0 && Math.abs(drift) < 3000) {
        window.scrollBy({ left: 0, top: drift, behavior: 'instant' });
      }
    }

    // Recheck short columns even when the first nudge produces no DOM update.
    // Skeleton and hidden-card churn should not restart the retry limit.
    backfillColumnBottom = Math.min(...colHeights);
    if (renderedPosts > backfillLastRenderedPosts) {
      backfillCount = 0;
    }
    backfillLastRenderedPosts = renderedPosts;
    if (backfillColumnBottom + feedTopRect < window.innerHeight + getMasonryPreloadPx(effCols)) {
      scheduleFeedBackfill();
    }
  }

  // ── 9. Feed controls and post-only container discovery ───────────────────
  const STORIES_TRAY = '[data-pagelet="Stories"], [aria-label="Stories" i][role="region"]';
  const CREATE_STORY = 'a[href*="/stories/create"], [aria-label^="Create story" i]';
  const STORY_LINK = 'a[href*="/stories/"]:not([href*="/stories/create"])';
  const COMPOSER_CARD = '[data-pagelet^="FeedComposer"], [data-pagelet="Composer"]';
  const POST_ITEM =
    '[role="article"], [data-pagelet^="FeedUnit"], [data-ad-rendering-role="profile_name"]';
  const POST_CONTENT = `${POST_ITEM}, [role="feed"]`;
  const FEED_POST_WRAPPER = '[role="article"], [data-pagelet^="FeedUnit"], div[aria-posinset]';
  const FEED_DISCOVERY_EXCLUSION =
    '[role="dialog"], [role="navigation"], [role="complementary"], [aria-label="Stories"], ul, a[href*="/stories/"], a[href*="/reel/"]';
  const COMPOSER_TRIGGER_LABEL = /^(?:what(?:['’]s| is) on your mind\b|(?:create|write) (?:a )?post[.!?]?$|ano(?:'ng| ang) nasa isip mo\b|gumawa ng post\b)/i;
  const POST_INTENT = '#bf-open-post';
  const COMPOSER_WAIT_MS = 7500;

  function storyAnchor(unit) {
    if (unit.matches(STORIES_TRAY)) return unit;
    return unit.querySelector(STORIES_TRAY) || unit.querySelector(CREATE_STORY);
  }

  function tagStories(unit) {
    if (unit.matches(POST_CONTENT) || unit.querySelector(POST_CONTENT)) return false;
    const anchor = storyAnchor(unit);
    if (!anchor) return false;

    // Start inside the carousel only where multiple cards share a viewport.
    // Individual story cards keep their native widths and aspect ratios.
    const create = anchor.matches(CREATE_STORY) ? anchor : anchor.querySelector(CREATE_STORY);
    let viewport = anchor.matches(STORIES_TRAY) ? anchor : unit;
    for (let el = create?.parentElement; el && el !== unit; el = el.parentElement) {
      if (el.matches('[role="list"]') || el.querySelector(STORY_LINK)) {
        viewport = el;
        break;
      }
    }
    for (let el = viewport; el !== unit; el = el.parentElement) {
      if (!el.hasAttribute('data-bf-stories-width')) el.setAttribute('data-bf-stories-width', '1');
    }
    if (!unit.hasAttribute('data-bf-stories-box')) unit.setAttribute('data-bf-stories-box', '1');
    return true;
  }

  function findComposerTrigger(scope) {
    if (!scope) return null;
    for (const button of scope.querySelectorAll('button, [role="button"]')) {
      if (button.matches(':disabled, [aria-disabled="true"]') ||
          button.closest(`${MODAL}, ${POST_ITEM}, [role="complementary"]`)) {
        continue;
      }
      const label = (button.getAttribute('aria-label') || '').trim();
      const text = (button.textContent || '').trim();
      if (!COMPOSER_TRIGGER_LABEL.test(label) && !COMPOSER_TRIGGER_LABEL.test(text)) continue;
      if (button.getClientRects().length > 0 || button.closest('[data-bf-inline-composer]')) return button;
    }
    return null;
  }

  function findInlineComposer(main, feedEl) {
    if (!main) return null;
    const namedCard = main.querySelector(COMPOSER_CARD);
    if (namedCard && findComposerTrigger(namedCard)) return namedCard;
    if (!feedEl) return null;

    const candidates = Array.from(feedEl.children).slice(0, 3);
    for (let branch = feedEl; branch && branch !== main; branch = branch.parentElement) {
      for (let sibling = branch.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        candidates.push(sibling);
      }
    }
    for (const candidate of candidates) {
      if (candidate.matches(POST_CONTENT)) continue;
      const trigger = findComposerTrigger(candidate);
      if (!trigger) continue;
      let card = trigger;
      for (let el = trigger.parentElement; el && candidate.contains(el); el = el.parentElement) {
        if (storyAnchor(el) || el.querySelector(POST_CONTENT)) break;
        card = el;
      }
      if (card !== trigger) return card;
    }
    return null;
  }

  let inlineComposer = null;
  let showInlineComposer = false;
  let composerDeadline = 0;
  let composerTimer = 0;
  let priorDialogs = null;

  function syncInlineComposer(main, feedEl) {
    const card = findInlineComposer(main, feedEl);
    if (card !== inlineComposer) {
      inlineComposer?.removeAttribute('data-bf-inline-composer');
      inlineComposer = card;
    }
    if (card?.hasAttribute('data-bf-inline-composer') === showInlineComposer) {
      card.toggleAttribute('data-bf-inline-composer', !showInlineComposer);
      scheduleMasonryLayout(false);
    }
  }

  let composerStatusTimer = 0;
  function showComposerStatus(text) {
    const status = document.getElementById('bf-composer-status') || document.createElement('div');
    status.id = 'bf-composer-status';
    status.setAttribute('role', 'status');
    status.textContent = text;
    if (!status.isConnected && document.body) document.body.appendChild(status);
    clearTimeout(composerStatusTimer);
    composerStatusTimer = setTimeout(() => {
      composerStatusTimer = 0;
      status.remove();
    }, 5000);
  }
  window.__bfShowToast = showComposerStatus;

  function clearComposerRequest() {
    clearTimeout(composerTimer);
    composerTimer = 0;
    composerDeadline = 0;
    priorDialogs = null;
  }

  function openNativeComposer() {
    composerTimer = 0;
    if (!isHomeFeedPage()) {
      clearComposerRequest();
      return;
    }

    const dialogs = Array.from(document.querySelectorAll(MODAL)).filter((el) => el.getClientRects().length > 0);
    if (dialogs.some((dialog) => {
      const text = dialog.getAttribute('aria-label') || dialog.querySelector('h1, h2, [role="heading"]')?.textContent || '';
      return /^create (?:a )?post$/i.test(text.trim()) || (priorDialogs && !priorDialogs.includes(dialog));
    })) {
      clearComposerRequest();
      showInlineComposer = false;
      inlineComposer?.setAttribute('data-bf-inline-composer', '');
      scheduleMasonryLayout(false);
      return;
    }
    if (Date.now() >= composerDeadline) {
      clearComposerRequest();
      showInlineComposer = true;
      inlineComposer?.removeAttribute('data-bf-inline-composer');
      scheduleMasonryLayout(false);
      if (inlineComposer) {
        inlineComposer.scrollIntoView({ block: 'nearest' });
        showComposerStatus('Use the Facebook composer above the feed to create your post.');
      } else {
        showComposerStatus('Facebook’s post composer is unavailable. Try Post again after the feed loads.');
      }
      return;
    }
    if (!priorDialogs && dialogs.length === 0) {
      const main = getVisibleMain();
      const trigger = findComposerTrigger(inlineComposer) || findComposerTrigger(main);
      if (trigger) {
        if (window.scrollY > 0) lastPreModalScrollY = window.scrollY;
        priorDialogs = dialogs;
        trigger.click();
      }
    }
    composerTimer = setTimeout(openNativeComposer, 250);
  }

  window.__bfOpenPostComposer = () => {
    if (composerDeadline) return;
    if (isAuthScreen()) {
      showComposerStatus('Sign in to Facebook to create a post.');
      return;
    }
    if (!isHomeFeedPage()) {
      const origin = `https://${getPinnedFbHost()}`;
      window.location.assign(`${origin}/${POST_INTENT}`);
      return;
    }
    composerDeadline = Date.now() + COMPOSER_WAIT_MS;
    openNativeComposer();
  };

  function isStoriesOrComposerNode(el) {
    if (!el || el.nodeType !== 1) return false;
    if (storyAnchor(el) || el.matches(COMPOSER_CARD) || el.querySelector(COMPOSER_CARD)) {
      return true;
    }
    const txt = (el.textContent || '').slice(0, 220);
    if (txt.includes('Create story') || /What['’]s on your mind|Ano(?:'ng| ang) nasa isip mo/i.test(txt)) {
      if (el.querySelectorAll('[data-ad-rendering-role="profile_name"]').length === 0) {
        return true;
      }
    }
    return false;
  }

  function isReelsTrayNode(el) {
    if (!el || el.nodeType !== 1) return false;
    // Never hide a friend's organic post that happens to share a single Reel.
    if (el.querySelector('[data-ad-rendering-role="profile_name"], [role="article"]')) {
      return false;
    }
    const reelIds = new Set();
    for (const a of el.querySelectorAll('a[href*="/reel/"]')) {
      const m = (a.getAttribute('href') || '').match(/\/reel\/(\d+)/i);
      if (m) reelIds.add(m[1]);
    }
    if (reelIds.size >= 2) return true;

    const headings = el.querySelectorAll('h2, h3, span[dir="auto"]');
    for (let i = 0; i < headings.length && i < 12; i++) {
      const t = (headings[i].textContent || '').trim();
      if ((t === 'Reels' || t === 'Reels and short videos') && reelIds.size >= 1) {
        return true;
      }
    }
    return false;
  }

  function lowestCommonAncestor(nodes, stopBoundary) {
    if (nodes.length < 2) return null;
    const chain = [];
    let cur = nodes[0];
    while (cur && cur !== stopBoundary && cur !== document.body) {
      chain.push(cur);
      cur = cur.parentElement;
    }
    if (stopBoundary) chain.push(stopBoundary);

    for (const candidate of chain) {
      if (nodes.every((n) => candidate !== n && candidate.contains(n))) {
        return candidate;
      }
    }
    return null;
  }

  function locateFeedListContainer(main) {
    if (!main) return null;

    const explicit = main.querySelector('[role="feed"]');
    if (explicit && explicit.children.length >= 1) return explicit;

    const headings = main.querySelectorAll('h3');
    for (const h3 of headings) {
      const label = (h3.textContent || '').trim();
      if (/feed posts|news feed|mga post|^posts$/i.test(label) && !/stories|reels/i.test(label)) {
        let cur = h3;
        for (let up = 0; up < 3 && cur && cur !== main; up++, cur = cur.parentElement) {
          const next = cur.nextElementSibling;
          if (
            next &&
            next.tagName === 'DIV' &&
            (next.children.length >= 2 ||
              !!next.querySelector(`${POST_ITEM}, [role="progressbar"], [data-visualcompletion="loading-state"]`))
          ) {
            return next;
          }
        }
      }
    }

    const distinct = [];
    // A post author, message, and nested shared article may all be separate markers in one card.
    // Compare their outer post wrappers so a cold feed cannot be mistaken for that card's interior.
    for (const selectors of [
      `${FEED_POST_WRAPPER}, [data-ad-rendering-role="profile_name"]`,
      'h4, [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]',
    ]) {
      for (const marker of main.querySelectorAll(selectors)) {
        if (marker.closest(FEED_DISCOVERY_EXCLUSION)) continue;
        let candidate = marker;
        for (let parent = marker.parentElement; parent && parent !== main; parent = parent.parentElement) {
          if (parent.matches(FEED_POST_WRAPPER)) candidate = parent;
        }
        if (distinct.some((prev) => prev.contains(candidate) || candidate.contains(prev))) continue;
        if (isStoriesOrComposerNode(candidate)) continue;
        distinct.push(candidate);
        if (distinct.length >= 5) break;
      }
      if (distinct.length) break;
    }

    const lca = lowestCommonAncestor(distinct, main);
    if (lca && lca.children.length >= 2 && !lca.closest(FEED_POST_WRAPPER) && !lca.hasAttribute('data-ad-rendering-role')) {
      return lca;
    }

    let cur = distinct[0];
    while (cur && cur.parentElement && cur.parentElement !== main && cur.parentElement !== document.body) {
      const parent = cur.parentElement;
      if (
        parent.tagName === 'DIV' &&
        !parent.hasAttribute('data-ad-rendering-role') &&
        !parent.matches(POST_ITEM) &&
        !parent.closest(FEED_POST_WRAPPER) &&
        !isStoriesOrComposerNode(parent)
      ) {
        const prev = cur.previousElementSibling;
        const parentPrev = parent.previousElementSibling;
        const hasFeedHeaderBefore =
          (prev && (prev.tagName === 'H3' || !!prev.querySelector?.('h3') || isStoriesOrComposerNode(prev))) ||
          (parentPrev && (parentPrev.tagName === 'H3' || !!parentPrev.querySelector?.('h3') || isStoriesOrComposerNode(parentPrev)));
        const hasFeedSibling = Array.from(parent.children).some(
          (sib) =>
            sib !== cur &&
            (isStoriesOrComposerNode(sib) ||
              sib.matches(POST_ITEM) ||
              !!sib.querySelector('[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]') ||
              (sib.tagName === 'DIV' && sib.children.length === 0 && !(sib.textContent || '').trim()))
        );
        if (hasFeedHeaderBefore || hasFeedSibling) {
          return parent;
        }
      }
      cur = parent;
    }

    return null;
  }

  function tagFeedAndTopBars(feedEl, main) {
    if (!main) return;

    if (feedEl.getAttribute('data-bf-feed-list') !== '1') {
      document
        .querySelectorAll('[data-bf-feed-list], [data-bf-feed-anc], [data-bf-top-bar]')
        .forEach((el) => {
          el.removeAttribute('data-bf-feed-list');
          el.removeAttribute('data-bf-feed-anc');
          el.removeAttribute('data-bf-top-bar');
        });
      feedEl.setAttribute('data-bf-feed-list', '1');
    }

    let child = feedEl;
    let parent = feedEl.parentElement;
    let guard = 0;
    while (parent && parent !== document.body && guard++ < 18) {
      if (!parent.hasAttribute('data-bf-feed-anc')) parent.setAttribute('data-bf-feed-anc', '1');
      for (const sib of parent.children) {
        if (sib !== child) {
          if (!sib.hasAttribute('data-bf-top-bar')) sib.setAttribute('data-bf-top-bar', '1');
          tagStories(sib);
        }
      }
      if (parent === main) break;
      child = parent;
      parent = parent.parentElement;
    }
  }

  function checkRelayPropObject(obj, allowReelsUnit = false) {
    if (!obj || typeof obj !== 'object') return null;

    if (
      hasNonEmptySponsoredData(obj.sponsored_data) ||
      obj.is_sponsored === true ||
      obj.category === 'SPONSORED' ||
      (typeof obj.ad_id === 'string' && obj.ad_id.length > 0) ||
      (typeof obj.adid === 'string' && obj.adid.length > 0)
    ) {
      return 'ad';
    }

    if (typeof obj.post_id === 'string' && knownSponsoredIds.has(obj.post_id)) {
      return 'ad';
    }

    const tn = typeof obj.__typename === 'string' ? obj.__typename : '';
    if (tn) {
      if (/Sponsored|AdStory|AdsFeedUnit/i.test(tn)) return 'ad';
      if (allowReelsUnit && /(?:Reels|ShortFormVideo).*(?:FeedUnit|Tray|Unit)$/i.test(tn)) return 'reels';
      if (/PeopleYouMayKnow|PYMK|GroupsYouShouldJoin|QuickPromotion|Netego/i.test(tn)) {
        return 'suggested';
      }
    }

    if (
      obj.category === 'ENGAGEMENT' ||
      obj.category === 'NETEGO' ||
      obj.category === 'QP' ||
      obj.category === 'ORGANIC_UNCONNECTED'
    ) {
      return 'suggested';
    }
    return null;
  }

  function inspectReactPropsDeep(unit) {
    const hasPostAuthor = !!unit.querySelector('[data-ad-rendering-role="profile_name"], [role="article"]');
    const sampleNodes = [unit];
    const descendants = unit.querySelectorAll('div, span, a, h4');
    for (let i = 0; i < descendants.length && i < 22; i++) {
      sampleNodes.push(descendants[i]);
    }

    const seenFibers = new Set();
    for (let nIdx = 0; nIdx < sampleNodes.length; nIdx++) {
      const domNode = sampleNodes[nIdx];
      const allowReelsUnit = !hasPostAuthor && nIdx <= 2;
      const keys = Object.keys(domNode);
      for (let kIdx = 0; kIdx < keys.length; kIdx++) {
        const key = keys[kIdx];
        if (key.startsWith('__reactProps$')) {
          const props = domNode[key];
          if (props && typeof props === 'object') {
            const hit =
              checkRelayPropObject(props, allowReelsUnit) ||
              checkRelayPropObject(props.story, false) ||
              checkRelayPropObject(props.node, allowReelsUnit) ||
              checkRelayPropObject(props.feedEdge, allowReelsUnit) ||
              checkRelayPropObject(props.edge, allowReelsUnit) ||
              checkRelayPropObject(props.feedUnit, allowReelsUnit) ||
              checkRelayPropObject(props.unit, allowReelsUnit) ||
              checkRelayPropObject(props.data, allowReelsUnit);
            if (hit) return hit;
          }
        } else if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
          let fib = domNode[key];
          for (let up = 0; up < 12 && fib; up++, fib = fib.return) {
            if (seenFibers.has(fib)) break;
            seenFibers.add(fib);
            const p = fib.memoizedProps;
            if (p && typeof p === 'object') {
              const hit =
                checkRelayPropObject(p, allowReelsUnit) ||
                checkRelayPropObject(p.story, false) ||
                checkRelayPropObject(p.node, allowReelsUnit) ||
                checkRelayPropObject(p.feedEdge, allowReelsUnit) ||
                checkRelayPropObject(p.edge, allowReelsUnit) ||
                checkRelayPropObject(p.feedUnit, allowReelsUnit) ||
                checkRelayPropObject(p.unit, allowReelsUnit) ||
                checkRelayPropObject(p.data, allowReelsUnit);
              if (hit) return hit;
            }
          }
        }
      }
    }
    return null;
  }

  function extractHeaderTextBeforeMessage(unit) {
    const msgNode = unit.querySelector('[data-ad-rendering-role="story_message"], [data-ad-comet-preview="message"]');
    if (!msgNode) return (unit.textContent || '').slice(0, 320);
    let out = '';
    try {
      const walker = document.createTreeWalker(unit, NodeFilter.SHOW_TEXT);
      let node;
      let steps = 0;
      while ((node = walker.nextNode()) && steps++ < 40) {
        if (msgNode.contains(node)) break;
        if (msgNode.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) break;
        const t = (node.nodeValue || '').trim();
        if (t) {
          out += (out ? ' ' : '') + t;
          if (out.length >= 280) break;
        }
      }
    } catch {}
    return out;
  }

  function inspectDomAdSignals(unit, onHome) {
    // Never treat `[data-ad-rendering-role^="cta"]` alone as an ad: organic Events, Fundraisers,
    // Marketplace shares, and Page posts also use `cta_button`.
    if (
      unit.querySelector(
        '[data-ad-rendering-role="sponsored_content"], [aria-label="Sponsored"], [aria-label="May Sponsor"], a[href*="/ads/about"], a[href*="ad_id="], a[href*="/ads/preferences"]'
      )
    ) {
      return 'ad';
    }

    if (isReelsTrayNode(unit)) return 'reels';

    if (hasSponsoredLink(unit)) return 'ad';

    const msgNode = unit.querySelector('[data-ad-rendering-role="story_message"], [data-ad-comet-preview="message"]');

    const labelled = unit.querySelectorAll('[aria-labelledby], use');
    for (let i = 0; i < labelled.length && i < 16; i++) {
      const el = labelled[i];
      if (msgNode?.contains(el)) continue;
      if (el.tagName === 'use' || el.tagName === 'USE') {
        const ref = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
        if (ref.startsWith('#')) {
          const targetTxt = (document.getElementById(ref.slice(1))?.textContent || '').trim();
          if (/^(Sponsored|May Sponsor)$/i.test(targetTxt)) return 'ad';
        }
      } else {
        const ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/);
        for (const id of ids) {
          if (!id) continue;
          const targetTxt = (document.getElementById(id)?.textContent || '').trim();
          if (/^(Sponsored|May Sponsor)$/i.test(targetTxt)) return 'ad';
        }
      }
    }

    const headerLinks = unit.querySelectorAll('a[role="link"], span[dir="auto"]');
    for (let i = 0; i < headerLinks.length && i < 28; i++) {
      const el = headerLinks[i];
      if (msgNode?.contains(el) || el.getAttribute('aria-hidden') === 'true') continue;
      const clean = (el.textContent || '').replace(/[\u200B-\u200F\uFEFF]/g, '').trim();
      if (clean === 'Sponsored' || clean === 'May Sponsor' || clean === 'Paid partnership') {
        return 'ad';
      }
    }

    const headText = extractHeaderTextBeforeMessage(unit);
    if (!headText || headText.length < 10) return null;
    if (/\bPaid partnership\b/i.test(headText)) return 'ad';

    if (onHome) {
      if (
        /\b(?:suggested for you|mungkahi para sa iyo|people you may know|mga taong baka kilala mo|groups you might like|pages you might like)\b/i.test(
          headText
        ) ||
        unit.querySelector('[aria-label*="People you may know" i], [aria-label*="Groups you might like" i]')
      ) {
        return 'suggested';
      }

      // Facebook often renders unfollowed Suggested Pages / Groups using `· Follow` or `· Join`
      // inside `profileHeaders[0]`. Skip `Follow` on posts inside Groups the user already joined.
      const profileHeaders = unit.querySelectorAll('[data-ad-rendering-role="profile_name"]');
      if (profileHeaders.length > 0) {
        const header = profileHeaders[0];
        const isGroupPost = !!header.querySelector('a[href*="/groups/"]');
        const headerTxt = (header.textContent || '').replace(/[\u200B-\u200F\uFEFF]/g, '').trim();
        if (/[·•]\s*(?:Join|Sumali)\s*$/i.test(headerTxt)) {
          return 'suggested';
        }
        if (!isGroupPost && /[·•]\s*(?:Follow|Subaybayan)\s*$/i.test(headerTxt)) {
          return 'suggested';
        }
        const headerActions = header.querySelectorAll('[role="button"], a[role="link"], span');
        for (let i = 0; i < headerActions.length && i < 12; i++) {
          const actionTxt = (headerActions[i].textContent || '').replace(/[\u200B-\u200F\uFEFF]/g, '').trim();
          if (/^(?:Join|Sumali)$/i.test(actionTxt)) {
            return 'suggested';
          }
          if (!isGroupPost && /^(?:Follow|Subaybayan)$/i.test(actionTxt)) {
            return 'suggested';
          }
        }
      }
    }
    return null;
  }

  function hasSponsoredLink(unit) {
    if (knownSponsoredIds.size === 0) return false;
    const anchors = unit.querySelectorAll('a[href]');
    for (let i = 0; i < anchors.length && i < 24; i++) {
      const ids = (anchors[i].getAttribute('href') || '').match(/\d{10,}/g);
      if (ids?.some((id) => knownSponsoredIds.has(id))) return true;
    }
    return false;
  }

  const countedUnits = new WeakSet();
  const hydratingUnits = new Map();

  function countHiddenUnit(unit) {
    if (countedUnits.has(unit) || !isUnitHiddenBySettings(unit)) return;
    const type = unit.getAttribute('data-bf-hidden');
    if (!type) return;
    countedUnits.add(unit);
    blockedCount++;
    queueStats();
  }

  function markHiddenUnit(unit, type) {
    unit.setAttribute('data-bf-hidden', type);
    unit.dataset.bfChecked = 'done';
    finishHydratingUnit(unit);
    countHiddenUnit(unit);
  }

  function finishHydratingUnit(unit) {
    const watch = hydratingUnits.get(unit);
    if (!watch) return;
    watch.observer.disconnect();
    clearTimeout(watch.timer);
    hydratingUnits.delete(unit);
  }

  function processPostUnit(unit) {
    if (unit.dataset.bfChecked === 'done') return;

    if (isStoriesOrComposerNode(unit)) {
      unit.setAttribute('data-bf-full-span', '1');
      tagStories(unit);
      unit.dataset.bfChecked = 'done';
      finishHydratingUnit(unit);
      return;
    }

    unit.setAttribute('data-bf-feed-item', '1');

    if (cfg.blockAutoplay) {
      unit.querySelectorAll('video').forEach(limitVideoPreload);
    }

    const textLen = (unit.textContent || '').trim().length;
    const verdict =
      inspectDomAdSignals(unit, true) || (textLen >= 12 ? inspectReactPropsDeep(unit) : null);
    if (verdict) {
      markHiddenUnit(unit, verdict);
      return;
    }

    if (!unit._bfFirstSeenAt) unit._bfFirstSeenAt = Date.now();
    const hasHeader = !!unit.querySelector('[data-ad-rendering-role="profile_name"], [role="article"]');
    const ageMs = Date.now() - unit._bfFirstSeenAt;
    if (hasHeader && textLen > 45 && ageMs >= 900) {
      unit.dataset.bfChecked = 'done';
      finishHydratingUnit(unit);
    } else if (!hydratingUnits.has(unit)) {
      const observer = new MutationObserver(() => queuePostUnit(unit));
      observer.observe(unit, { childList: true, subtree: true, characterData: true });
      const delayMs = hasHeader && textLen > 45 ? 1100 : 12000;
      const timer = setTimeout(() => {
        if (document.hidden) {
          finishHydratingUnit(unit);
          rescanFeedOnShow = true;
          return;
        }
        const lateVerdict = inspectDomAdSignals(unit, true) || inspectReactPropsDeep(unit);
        if (lateVerdict) {
          markHiddenUnit(unit, lateVerdict);
          scheduleMasonryLayout(false);
          return;
        }
        unit.dataset.bfChecked = 'done';
        finishHydratingUnit(unit);
      }, delayMs);
      hydratingUnits.set(unit, { observer, timer });
    }
  }

  function sweepStandaloneReelsAndAds(main) {
    if (!main) return;

    const reelLinks = main.querySelectorAll('a[href*="/reel/"]:not([data-bf-reel-seen])');
    reelLinks.forEach((a) => {
      if (watchedFeedEl?.contains(a)) return;
      let box = a.parentElement;
      let depth = 0;
      while (box && box !== main && depth++ < 14) {
        if (box.getAttribute('data-bf-top-bar') === '1') {
          if (!box.hasAttribute('data-bf-hidden') && isReelsTrayNode(box)) {
            markHiddenUnit(box, 'reels');
          }
          a.dataset.bfReelSeen = '1';
          break;
        }
        box = box.parentElement;
      }
    });

    main
      .querySelectorAll('[data-ad-rendering-role="sponsored_content"]:not([data-bf-cta-seen])')
      .forEach((node) => {
        if (watchedFeedEl?.contains(node)) return;
        const outer =
          node.closest('[data-bf-feed-list="1"] > *, div[data-virtualized], div[aria-posinset]') ||
          node.closest('[role="article"]');
        if (!outer) return;
        node.dataset.bfCtaSeen = '1';
        if (!outer.hasAttribute('data-bf-hidden')) markHiddenUnit(outer, 'ad');
      });
  }

  // ── 10. Live Profile Avatar, Name & Unread Badge Scraper ───────────────────
  let cachedAvatarUrl = null;
  let cachedUserName = null;
  let triedScriptNameScrape = false;

  function parseBadgeNumber(banner, selector) {
    if (!banner) return 0;
    const nodes = banner.querySelectorAll(selector);
    for (const el of nodes) {
      const label = el.getAttribute('aria-label') || '';
      const m = label.match(/(\d+)\s+unread/i);
      if (m) return parseInt(m[1], 10) || 0;
      const spans = el.querySelectorAll('span');
      for (const s of spans) {
        const t = (s.textContent || '').trim();
        if (/^\d{1,3}\+?$/.test(t)) return parseInt(t, 10) || 0;
      }
    }
    return 0;
  }

  const BAD_SCRAPED_NAME_RE =
    /^(?:active(?:\s+now|\s+\d+\s*[mhd]\s+ago)?|online|offline|away|busy|verified|home|friends|menu|browse|inbox|chats|groups|marketplace|notifications|video|watch|feeds|memories|saved|events|reels|profile|your profile|account|meta ai|\d+\+?)$/i;
  const NON_PROFILE_PATH_RE =
    /^\/(?:messages|memories|groups|friends|watch|videos|marketplace|saved|events|notifications|feeds|pages|bookmarks|gaming|reels|reel|stories|photo|photos|search|settings|help|privacy|ads|business)(?:\/|$)/i;

  function isValidScrapedName(text) {
    const t = String(text || '').replace(/[\u200B-\u200F\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
    return t.length >= 2 && t.length <= 48 && !BAD_SCRAPED_NAME_RE.test(t);
  }

  function extractCurrentUserInitialName() {
    try {
      const cuid = typeof window.require === 'function' ? window.require('CurrentUserInitialData') : null;
      if (cuid && typeof cuid.NAME === 'string' && isValidScrapedName(cuid.NAME)) {
        return cuid.NAME.trim();
      }
    } catch {}
    if (triedScriptNameScrape) return null;
    triedScriptNameScrape = true;
    for (const s of document.querySelectorAll('script[type="application/json"]')) {
      const txt = s.textContent;
      if (!txt || !txt.includes('"CurrentUserInitialData"')) continue;
      const m = txt.match(/"CurrentUserInitialData"\s*,\s*\[\]\s*,\s*\{[^}]*?"NAME"\s*:\s*"((?:\\.|[^"\\])+)"/);
      if (m) {
        try {
          const decoded = JSON.parse(`"${m[1]}"`);
          if (isValidScrapedName(decoded)) return decoded.trim();
        } catch {}
      }
    }
    return null;
  }

  function extractProfileNameFromAnchor(anchor) {
    if (!anchor || anchor.closest('[data-bf-masthead="1"], [role="banner"], [role="main"]')) return null;
    try {
      const u = new URL(anchor.href, location.href);
      if (u.pathname === '/' || NON_PROFILE_PATH_RE.test(u.pathname)) return null;
    } catch {
      return null;
    }
    for (const s of anchor.querySelectorAll('span[dir="auto"], span')) {
      if (s.querySelector('span')) continue;
      if (s.getAttribute('aria-hidden') === 'true') continue;
      const t = (s.textContent || '').replace(/[\u200B-\u200F\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
      if (isValidScrapedName(t)) return t;
    }
    return null;
  }

  function scrapeUserAndBadges(auth) {
    if (auth) {
      cachedAvatarUrl = null;
      cachedUserName = null;
      triedScriptNameScrape = false;
      return { unreadMsgs: 0, unreadNotifs: 0, avatarUrl: null, userName: null };
    }

    const banner =
      document.querySelector('[data-bf-masthead="1"]') ||
      Array.from(document.querySelectorAll('div[role="banner"]')).find(
        (el) => !el.closest(`[role="main"], ${MODAL}, [role="complementary"]`)
      );
    if (banner) {
      const profBtn = banner.querySelector(
        '[aria-label="Your profile" i], [aria-label*="Account Controls" i], [aria-label*="Account" i]'
      );
      if (profBtn) {
        const svgImg = profBtn.querySelector('image');
        const htmlImg = profBtn.querySelector('img[src]');
        const src =
          svgImg?.getAttribute('xlink:href') ||
          svgImg?.getAttribute('href') ||
          htmlImg?.getAttribute('src');
        if (src && src.startsWith('http')) cachedAvatarUrl = src;
      }
    }

    if (!cachedUserName) {
      cachedUserName = extractCurrentUserInitialName();
      if (!cachedUserName && isHomeFeedPage(auth)) {
        const spans = document.querySelectorAll('[role="main"] span');
        for (let i = 0; i < spans.length && i < 30; i++) {
          const m = (spans[i].textContent || '').match(/What['’]s on your mind,\s*([^?]+)\?/i);
          if (m && m[1] && isValidScrapedName(m[1])) {
            cachedUserName = m[1].trim();
            break;
          }
        }
      }
      if (!cachedUserName && isHomeFeedPage(auth)) {
        for (const anchor of document.querySelectorAll('[role="navigation"] ul li:first-child a')) {
          const found = extractProfileNameFromAnchor(anchor);
          if (found) {
            cachedUserName = found;
            break;
          }
        }
      }
    }

    return {
      unreadMsgs: parseBadgeNumber(banner, '[aria-label*="Messenger" i]'),
      unreadNotifs: parseBadgeNumber(banner, '[aria-label*="Notifications" i]'),
      avatarUrl: cachedAvatarUrl,
      userName: cachedUserName,
    };
  }

  const pendingPosts = new Set();
  let postTimer = 0;
  let rescanFeedOnShow = false;
  let sponsoredIdsDirty = false;

  function queuePostUnit(unit) {
    if (document.hidden) {
      rescanFeedOnShow = true;
      return;
    }
    pendingPosts.add(unit);
    if (!postTimer) postTimer = setTimeout(flushPostUnits, 100);
  }

  function flushPostUnits() {
    postTimer = 0;
    if (document.hidden || !watchedFeedEl?.isConnected || !pendingPosts.size) return;
    for (const unit of pendingPosts) {
      if (unit.parentElement === watchedFeedEl) processPostUnit(unit);
    }
    pendingPosts.clear();
    scheduleMasonryLayout(false);
  }

  function detachFeed() {
    if (!watchedFeedEl) return;
    backfillLastAt = 0;
    feedWidthObserver?.unobserve(watchedFeedEl);
    feedListObserver?.disconnect();
    feedListObserver = null;
    teardownMasonry(watchedFeedEl);
    for (const unit of hydratingUnits.keys()) finishHydratingUnit(unit);
    clearTimeout(postTimer);
    postTimer = 0;
    pendingPosts.clear();
    watchedFeedEl = null;
    reconcileFeedSentinels();
    document.documentElement.style.removeProperty('--bf-feed-span');
    rescanFeedOnShow = false;
  }

  function observeFeed(feedEl) {
    watchedFeedEl = feedEl;
    reconcileFeedSentinels();
    syncStoryWidth();
    feedWidthObserver?.observe(feedEl);
    feedListObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const removed of mutation.removedNodes) {
          if (removed.nodeType !== 1 || removed.parentElement === feedEl) continue;
          pendingPosts.delete(removed);
          finishHydratingUnit(removed);
          if (observedMasonryItems.delete(removed)) itemResizeObserver?.unobserve(removed);
          clearMasonryItem(removed);
        }
        for (const added of mutation.addedNodes) {
          if (added.nodeType === 1 && added.parentElement === feedEl) queuePostUnit(added);
        }
      }
      scheduleMasonryLayout(false);
    });
    feedListObserver.observe(feedEl, { childList: true });
    for (const unit of feedEl.children) queuePostUnit(unit);
  }

  // ── 10b. Friend Request Notification Filter (/notifications) ────────────────
  let watchedNotifRoot = null;
  let notifObserver = null;
  let notifSweepTimer = 0;

  const NOTIF_LIST_CHROME_RE = /^(?:new|earlier|today|yesterday|this week|notifications|all|unread|see all|see previous notifications|mark all as read|notification settings|friend requests?)$/i;
  const NOTIF_CONFIRM_BTN_RE = /^(?:confirm|kumpirmahin)$/i;
  const NOTIF_DELETE_BTN_RE = /^(?:delete|remove|i-delete|alisin)$/i;
  const NOTIF_ROW_ACTION_RE = /^(?:confirm|delete|remove|kumpirmahin|i-delete|alisin|more options|action options|notification actions)$/i;

  function isNotificationsDialog(el) {
    if (!el || el.nodeType !== 1 || !el.matches('[role="dialog"]')) return false;
    if (/notifications/i.test(el.getAttribute('aria-label') || '')) return true;
    return isNotificationsInboxPanel(el);
  }

  function clearFriendRequestNotifTags(keepDialogs = true) {
    document.querySelectorAll('[data-bf-hidden="friend-request-notif"]').forEach((el) => {
      if (keepDialogs && isNotificationsDialog(el.closest('[role="dialog"]'))) return;
      el.removeAttribute('data-bf-hidden');
      delete el.dataset.bfNotifSig;
    });
  }

  function detachNotifObserver() {
    clearTimeout(notifSweepTimer);
    notifSweepTimer = 0;
    notifObserver?.disconnect();
    notifObserver = null;
    watchedNotifRoot = null;
    clearFriendRequestNotifTags(cfg.hideFriendRequestNotifs);
  }

  function scheduleNotifSweep() {
    if (document.hidden || !cfg.hideFriendRequestNotifs || notifSweepTimer) return;
    notifSweepTimer = setTimeout(() => {
      notifSweepTimer = 0;
      if (!document.hidden && cfg.hideFriendRequestNotifs) {
        sweepFriendRequestNotifications();
      }
    }, 90);
  }

  function getNotificationScopeRoots(auth = isAuthScreen()) {
    if (auth) return [];
    const roots = [];
    if (isNotificationsPage(auth)) {
      const visibleMain = getVisibleMain();
      if (visibleMain) roots.push(visibleMain);
      for (const m of document.querySelectorAll('[role="main"]')) {
        if (!roots.includes(m)) roots.push(m);
      }
    }
    for (const dlg of document.querySelectorAll('[role="dialog"]')) {
      if (isNotificationsDialog(dlg) && !roots.includes(dlg)) roots.push(dlg);
    }
    return roots;
  }

  function normalizeNotifText(raw) {
    return String(raw || '').replace(/[\u200B-\u200F\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  }

  function hasCardVisualAndText(el) {
    if (!el || el.nodeType !== 1) return false;
    if (normalizeNotifText(el.textContent).length < 18) return false;
    return !!el.querySelector('img, svg image, svg:not(button svg):not([role="button"] svg)');
  }

  function isNotifListBoundary(parent, child) {
    if (!parent || parent.nodeType !== 1) return true;
    if (parent.matches('[role="main"], [role="list"], [role="grid"], [role="feed"], [role="dialog"], [role="tablist"]')) {
      return true;
    }
    if (parent.querySelector('h1, h2, [role="tablist"]')) return true;

    let cardChildren = 0;
    for (const sib of parent.children) {
      if (hasCardVisualAndText(sib)) {
        if (++cardChildren >= 2) return true;
        continue;
      }
      if (sib === child) continue;
      if (
        sib.matches('h3, h4') ||
        sib.querySelector('[role="progressbar"], [data-visualcompletion="loading-state"], [aria-busy="true"]')
      ) {
        return true;
      }
      const txt = normalizeNotifText(sib.textContent);
      if (txt.length > 0 && txt.length <= 44 && NOTIF_LIST_CHROME_RE.test(txt)) {
        return true;
      }
    }
    return false;
  }

  function parentAddsRowActions(parent, cur) {
    for (const btn of parent.querySelectorAll('button, [role="button"]')) {
      if (cur.contains(btn)) continue;
      const txt = normalizeNotifText(btn.getAttribute('aria-label') || btn.textContent);
      if (NOTIF_ROW_ACTION_RE.test(txt)) return true;
    }
    return false;
  }

  function resolveNotificationRow(start, root) {
    if (!start || !root?.contains(start)) return null;
    const ariaRow = start.closest('[role="listitem"], [role="row"]');
    if (
      ariaRow &&
      root.contains(ariaRow) &&
      !ariaRow.querySelector('h1, h2, [role="tablist"], [role="listitem"], [role="row"]')
    ) {
      return ariaRow;
    }

    let cur = start;
    while (cur && cur.parentElement && cur.parentElement !== root) {
      const parent = cur.parentElement;
      if (isNotifListBoundary(parent, cur)) break;
      if (hasCardVisualAndText(cur)) {
        // Walk up to 3 levels to include sibling Confirm / Delete / More Options button containers.
        let wrapper = cur;
        for (let up = 0; up < 3 && wrapper.parentElement && wrapper.parentElement !== root; up++) {
          const p = wrapper.parentElement;
          if (isNotifListBoundary(p, wrapper)) break;
          if (parentAddsRowActions(p, wrapper)) {
            wrapper = p;
          } else {
            break;
          }
        }
        cur = wrapper;
        break;
      }
      cur = parent;
    }
    return hasCardVisualAndText(cur) ? cur : null;
  }

  function checkNotifRelayObj(obj) {
    if (!obj || typeof obj !== 'object') return false;
    const nt = String(obj.notif_type || obj.notification_type || obj.notif_t || '').trim();
    if (FRIEND_REQ_TYPE_RE.test(nt)) return true;
    if (
      typeof obj.tracking === 'string' &&
      /"(?:notif_type|notif_t)"\s*:\s*"(?:friend|friend_request|friendship_request|friend_add|friending_request|jewel_friend_request|friend_confirmed|friend_accepted|friend_request_accepted)"/i.test(obj.tracking)
    ) {
      return true;
    }
    const url = obj.url || obj.notif_url;
    if (typeof url === 'string' && FRIEND_REQ_HREF_RE.test(url)) return true;
    return false;
  }

  function checkNotifProps(p) {
    if (!p || typeof p !== 'object') return false;
    return (
      checkNotifRelayObj(p) ||
      checkNotifRelayObj(p.node) ||
      checkNotifRelayObj(p.notif) ||
      checkNotifRelayObj(p.notification) ||
      checkNotifRelayObj(p.story) ||
      checkNotifRelayObj(p.edge) ||
      checkNotifRelayObj(p.data)
    );
  }

  function hasFriendRequestRelayProp(row) {
    const sampleNodes = [row];
    const descendants = row.querySelectorAll('div, span, a');
    for (let i = 0; i < descendants.length && i < 20; i++) {
      sampleNodes.push(descendants[i]);
    }
    const seenFibers = new Set();
    for (const domNode of sampleNodes) {
      const keys = Object.keys(domNode);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (key.startsWith('__reactProps$')) {
          if (checkNotifProps(domNode[key])) return true;
        } else if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
          let fib = domNode[key];
          for (let up = 0; up < 10 && fib; up++, fib = fib.return) {
            if (seenFibers.has(fib)) break;
            seenFibers.add(fib);
            if (checkNotifProps(fib.memoizedProps)) return true;
          }
        }
      }
    }
    return false;
  }

  function isFriendRequestNotificationRow(row) {
    if (row.querySelector('h1, [role="tablist"]')) return false;
    let hasConfirm = false;
    let hasDelete = false;
    for (const btn of row.querySelectorAll('button, [role="button"]')) {
      const label = normalizeNotifText(btn.textContent || btn.getAttribute('aria-label'));
      if (NOTIF_CONFIRM_BTN_RE.test(label)) hasConfirm = true;
      else if (NOTIF_DELETE_BTN_RE.test(label)) hasDelete = true;
    }

    // Require non-Group/Event/Tag/Page context on Confirm + Delete so admin join requests & tag reviews aren't hidden.
    const text = normalizeNotifText(row.textContent);
    if (
      hasConfirm &&
      hasDelete &&
      text.length < 420 &&
      !row.querySelector('a[href*="/groups/"], a[href*="/events/"]') &&
      !/\b(?:group|join request|tagged you|timeline|review|event|page|admin|moderator)\b/i.test(text)
    ) {
      return true;
    }

    for (const a of row.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href') || '';
      if (FRIEND_REQ_HREF_RE.test(href)) return true;
    }

    if (hasFriendRequestRelayProp(row)) return true;

    const match = FRIEND_REQ_TEXT_RE.exec(text);
    if (match) {
      const prefix = text.slice(0, match.index);
      if (!/["“”]/.test(prefix) && !COMMENT_OR_POST_CONTEXT_RE.test(prefix)) {
        return true;
      }
    }
    return false;
  }

  const OTHER_NOTIF_HEADING_RE = /^(?:new|earlier|today|yesterday|this week|notifications|all|unread|bago|mas maaga)$/i;

  function hasOtherNotifSectionHeading(box, ignoreNode) {
    for (const el of box.querySelectorAll('h1, h2, h3, h4, [role="heading"], span[dir="auto"]')) {
      if (el === ignoreNode || ignoreNode.contains(el)) continue;
      if (el.childElementCount > 0) continue;
      const t = normalizeNotifText(el.textContent);
      if (t.length > 0 && t.length <= 24 && OTHER_NOTIF_HEADING_RE.test(t)) {
        return true;
      }
    }
    return false;
  }

  function hideFriendRequestsSubSection(root) {
    for (const h of root.querySelectorAll('h2, h3, h4, [role="heading"], span[dir="auto"]')) {
      const hTxt = normalizeNotifText(h.textContent).toLowerCase();
      if (hTxt !== 'friend requests' && hTxt !== 'mga friend request') continue;
      if (h.closest('[data-bf-hidden="friend-request-notif"], [role="navigation"]')) continue;
      let bestBox = null;
      let box = h.parentElement;
      for (let up = 0; up < 10 && box && box !== root; up++, box = box.parentElement) {
        if (box.querySelector('h1, [role="tablist"], [role="navigation"]')) break;
        if (hasOtherNotifSectionHeading(box, h)) break;
        const hasSeeAll =
          !!box.querySelector('a[href*="/friends"]') ||
          Array.from(box.querySelectorAll('a, button, [role="button"], [role="link"]')).some(
            (el) => /^(?:see all|tingnan lahat)$/i.test(normalizeNotifText(el.textContent))
          );
        const hasConfirmBtn = Array.from(box.querySelectorAll('button, [role="button"]')).some((b) =>
          NOTIF_CONFIRM_BTN_RE.test(normalizeNotifText(b.textContent || b.getAttribute('aria-label')))
        );
        // Stop climbing if this container already mixes in non-friend-request notification rows.
        const childRows = box.querySelectorAll('[role="listitem"], [role="row"]');
        let hasRegularNotif = false;
        for (const cr of childRows) {
          if (normalizeNotifText(cr.textContent).length >= 15 && !isFriendRequestNotificationRow(cr)) {
            hasRegularNotif = true;
            break;
          }
        }
        if (hasRegularNotif) break;
        if (hasSeeAll || hasConfirmBtn) {
          bestBox = box;
        }
      }
      if (bestBox) {
        bestBox.setAttribute('data-bf-hidden', 'friend-request-notif');
      }
    }
  }

  function sweepFriendRequestNotifications(roots = getNotificationScopeRoots()) {
    if (!cfg.hideFriendRequestNotifs || !roots.length) return;
    const rows = new Set();
    for (const root of roots) {
      const isNotifDialog = isNotificationsDialog(root);
      if (!isNotifDialog && !isNotificationsPage()) continue;
      hideFriendRequestsSubSection(root);
      for (const el of root.querySelectorAll('[role="listitem"], [role="row"], [role="gridcell"], a[href], button, [role="button"]')) {
        if (el.closest('h1, h2, [role="tablist"], [role="navigation"], [data-bf-hidden="friend-request-notif"]')) continue;
        if (el.matches('button, [role="button"]')) {
          const t = normalizeNotifText(el.textContent || el.getAttribute('aria-label'));
          if (!NOTIF_CONFIRM_BTN_RE.test(t) && !NOTIF_DELETE_BTN_RE.test(t)) continue;
        }
        const row = resolveNotificationRow(el, root);
        if (row && !row.closest('[role="navigation"]')) rows.add(row);
      }
    }

    for (const row of rows) {
      if (row.closest('[data-bf-hidden="friend-request-notif"]')) continue;
      const norm = normalizeNotifText(row.textContent);
      if (norm.length < 15) continue;
      const sig = `${norm.slice(0, 160)}|${row.querySelectorAll('button, [role="button"]').length}|${row.querySelectorAll('a[href]').length}`;
      if (row.dataset.bfNotifSig === sig) continue;
      row.dataset.bfNotifSig = sig;
      if (isFriendRequestNotificationRow(row)) {
        row.setAttribute('data-bf-hidden', 'friend-request-notif');
      } else if (row.getAttribute('data-bf-hidden') === 'friend-request-notif') {
        row.removeAttribute('data-bf-hidden');
      }
    }
  }

  function syncNotificationFilter(auth = isAuthScreen()) {
    if (!cfg.hideFriendRequestNotifs) {
      detachNotifObserver();
      return;
    }
    const roots = getNotificationScopeRoots(auth);
    if (!roots.length) {
      detachNotifObserver();
      return;
    }
    const primaryRoot = roots[0];
    if (watchedNotifRoot !== primaryRoot || roots.length > 1) {
      notifObserver?.disconnect();
      watchedNotifRoot = primaryRoot;
      notifObserver = new MutationObserver(scheduleNotifSweep);
      for (const r of roots) {
        notifObserver.observe(r, { childList: true, subtree: true });
      }
    }
    sweepFriendRequestNotifications(roots);
  }

  let hasDockedNotifsTag = false;

  function clearDockedNotifsTag() {
    if (!hasDockedNotifsTag) return;
    hasDockedNotifsTag = false;
    document.querySelectorAll('[data-bf-docked-notifs]').forEach((el) => {
      el.removeAttribute('data-bf-docked-notifs');
    });
  }

  function isNotificationsInboxPanel(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest('[data-bf-masthead="1"], div[role="banner"]')) return false;
    if (el.matches('[role="main"]') || el.querySelector('[role="main"], video, [data-bf-masthead="1"]')) {
      return false;
    }
    let hasTitle = false;
    for (const h of el.querySelectorAll('h1, h2, h3, [role="heading"]')) {
      if (normalizeNotifText(h.textContent) === 'Notifications') {
        hasTitle = true;
        break;
      }
    }
    if (!hasTitle) return false;
    let hasAll = false;
    let hasUnread = false;
    for (const tab of el.querySelectorAll('[role="tab"], [role="button"], button, a')) {
      const t = normalizeNotifText(tab.textContent);
      if (t === 'All') hasAll = true;
      else if (t === 'Unread') hasUnread = true;
    }
    return hasAll && hasUnread;
  }

  function syncDockedNotifsRail(auth = isAuthScreen()) {
    if (auth || isNotificationsPage(auth) || isMessengerPage(auth)) {
      clearDockedNotifsTag();
      return;
    }
    const vw = window.innerWidth || 0;
    if (vw < 400) return;

    const foundPanels = new Set();
    for (const heading of document.querySelectorAll('h1, h2, h3, [role="heading"]')) {
      if (normalizeNotifText(heading.textContent) !== 'Notifications') continue;
      if (heading.closest('[data-bf-masthead="1"], div[role="banner"]')) continue;

      let panel = null;
      let cur = heading.parentElement;
      let guard = 0;
      while (cur && cur !== document.body && guard++ < 14) {
        if (cur.matches('[role="main"]') || cur.querySelector('[role="main"], video, [data-bf-masthead="1"]')) {
          break;
        }
        const rect = cur.getBoundingClientRect();
        if (rect.width > 500) break;
        if (isNotificationsInboxPanel(cur)) {
          if (
            cur.hasAttribute('data-bf-docked-notifs') ||
            (rect.width >= 240 &&
              rect.width <= 480 &&
              rect.height >= 260 &&
              rect.right >= vw - 48 &&
              rect.left >= vw * 0.42)
          ) {
            panel = cur;
          }
        }
        cur = cur.parentElement;
      }

      if (panel) foundPanels.add(panel);
    }

    document.querySelectorAll('[data-bf-docked-notifs]').forEach((el) => {
      if (!foundPanels.has(el)) el.removeAttribute('data-bf-docked-notifs');
    });
    for (const panel of foundPanels) {
      if (!panel.hasAttribute('data-bf-docked-notifs')) {
        panel.setAttribute('data-bf-docked-notifs', '1');
      }
    }
    hasDockedNotifsTag = foundPanels.size > 0;
  }

  function clearNotifLayoutTags() {
    document
      .querySelectorAll('[data-bf-notif-card], [data-bf-notif-scroll]')
      .forEach((el) => {
        el.removeAttribute('data-bf-notif-card');
        el.removeAttribute('data-bf-notif-scroll');
      });
  }

  function syncWideScreenLayout(auth = isAuthScreen()) {
    const vw = window.innerWidth || 0;
    const main = getVisibleMain();
    if (auth || !main || vw < 320 || !isNotificationsPage(auth)) {
      clearNotifLayoutTags();
      return;
    }

    const cards = new Set();
    const scrollers = new Set();
    for (const h of main.querySelectorAll('h1, h2, h3, [role="heading"]')) {
      if (normalizeNotifText(h.textContent) !== 'Notifications') continue;
      let cur = h.parentElement;
      let guard = 0;
      while (cur && cur !== main && guard++ < 10) {
        const r = cur.getBoundingClientRect();
        if (r.width >= 300 && r.width <= 960) {
          cards.add(cur);
        }
        cur = cur.parentElement;
      }
      break;
    }
    for (const el of main.querySelectorAll('div')) {
      if (el.matches(`${MODAL}, [role="menu"], [role="listbox"], [role="tablist"]`) || el.closest(`${MODAL}, [role="menu"], [role="listbox"]`)) {
        continue;
      }
      try {
        const cs = getComputedStyle(el);
        if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') {
          scrollers.add(el);
        }
      } catch {}
    }
    document.querySelectorAll('[data-bf-notif-card]').forEach((el) => {
      if (!cards.has(el)) el.removeAttribute('data-bf-notif-card');
    });
    document.querySelectorAll('[data-bf-notif-scroll]').forEach((el) => {
      if (!scrollers.has(el)) el.removeAttribute('data-bf-notif-scroll');
    });
    for (const el of cards) {
      if (!el.hasAttribute('data-bf-notif-card')) el.setAttribute('data-bf-notif-card', '1');
    }
    for (const el of scrollers) {
      if (!el.hasAttribute('data-bf-notif-scroll')) el.setAttribute('data-bf-notif-scroll', '1');
    }
  }

  let scanTimer = 0;
  let lastUrl = '';
  let lastAuth = null;
  let modalWatchObserver = null;
  const structureObserver = new MutationObserver((mutations) => {
    const onMsg = isMessengerPage(lastAuth ?? isAuthScreen());
    let shouldScan = false;
    for (const mutation of mutations) {
      if (mutation.type === 'attributes') {
        syncModalState(lastAuth ?? isAuthScreen());
        continue;
      }
      for (const node of [...mutation.addedNodes, ...mutation.removedNodes]) {
        if (node.nodeType !== 1 || (typeof node.id === 'string' && node.id.startsWith('bf-'))) continue;
        // On Messenger, ignore transient mouseover tooltip portals so pointer movement never triggers refresh cascades.
        if (
          onMsg &&
          (node.getAttribute?.('role') === 'tooltip' ||
            (node.childElementCount <= 3 && !!node.querySelector?.('[role="tooltip"]')))
        ) {
          continue;
        }
        syncModalState(lastAuth ?? isAuthScreen());
        shouldScan = true;
        break;
      }
      if (shouldScan) break;
    }
    if (shouldScan) scheduleScan();
  });

  function scheduleScan() {
    if (!booted || document.hidden || scanTimer) return;
    const delay =
      isHomeFeedPage() && !watchedFeedEl ? (Number(cfg.feedColumns) > 1 ? 16 : 60) : 180;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      refreshPage();
    }, delay);
  }

  function refreshPage() {
    if (document.hidden) return;
    const auth = isAuthScreen();
    const prevUrl = lastUrl;
    const routeChanged = location.href !== lastUrl || auth !== lastAuth;
    lastAuth = auth;
    lastUrl = location.href;

    // Fallback when Facebook uses JS pushState (instead of an <a> click) to enter /messages* or /friends*.
    if (prevUrl && routeChanged && !auth && isMessengerPath(location.pathname)) {
      let prevPath = '';
      try { prevPath = new URL(prevUrl).pathname; } catch {}
      if (!isMessengerPath(prevPath)) {
        const key = '__bf_msg_reopen';
        let recent = false;
        try {
          const last = JSON.parse(sessionStorage.getItem(key) || 'null');
          recent = !!(last && last.href === location.href && Date.now() - last.at < 6000);
          if (!recent) sessionStorage.setItem(key, JSON.stringify({ href: location.href, at: Date.now() }));
        } catch {}
        if (!recent) {
          openCleanMessengerUrl(location.href);
          return;
        }
      }
    }
    if (prevUrl && routeChanged && !auth && isFriendsSectionPath(location.pathname)) {
      let prevPath = '';
      try { prevPath = new URL(prevUrl).pathname; } catch {}
      if (!isFriendsSectionPath(prevPath)) {
        const key = '__bf_fr_reload';
        let recent = false;
        try {
          const last = JSON.parse(sessionStorage.getItem(key) || 'null');
          recent = !!(last && last.href === location.href && Date.now() - last.at < 5000);
          if (!recent) sessionStorage.setItem(key, JSON.stringify({ href: location.href, at: Date.now() }));
        } catch {}
        if (!recent) {
          location.reload();
          return;
        }
      }
    }
    injectStyles();
    if (routeChanged || !document.documentElement.hasAttribute('data-bf-shell')) syncDataAttributes(auth);
    syncModalState(auth);
    syncMastheadBanner(auth);
    syncViewerCloseOverlay();
    syncAuthPersonalization(auth);
    syncMessengerMediaViewer(auth);
    enforceEdgeToEdgeLayout(auth, routeChanged);
    syncE2eeStuckHelper(auth);

    const main = getVisibleMain();
    const home = isHomeFeedPage(auth);
    if (!home || !main?.contains(watchedFeedEl)) detachFeed();
    if (home) {
      let feedEl = watchedFeedEl || locateFeedListContainer(main);
      if (watchedFeedEl && !watchedFeedEl.querySelector(POST_ITEM) && main?.querySelectorAll(POST_ITEM).length >= 2) {
        detachFeed();
        feedEl = locateFeedListContainer(main);
      }
      syncInlineComposer(main, feedEl);
      if (feedEl) {
        tagFeedAndTopBars(feedEl, main);
        if (!watchedFeedEl) observeFeed(feedEl);
        if (rescanFeedOnShow) {
          rescanFeedOnShow = false;
          for (const unit of feedEl.children) queuePostUnit(unit);
        }
        if (sponsoredIdsDirty) {
          sponsoredIdsDirty = false;
          for (const unit of feedEl.children) {
            if (!unit.hasAttribute('data-bf-hidden') && hasSponsoredLink(unit)) markHiddenUnit(unit, 'ad');
          }
        }
        if (pendingPosts.size && !postTimer) postTimer = setTimeout(flushPostUnits, 100);
        scheduleMasonryLayout(false);
      }
      sweepStandaloneReelsAndAds(main);
    } else {
      inlineComposer?.removeAttribute('data-bf-inline-composer');
      inlineComposer = null;
      showInlineComposer = false;
      clearComposerRequest();
    }
    try {
      ensureNativeNotificationPermission(auth);
      syncNonMessengerChats(auth);
      syncWebNotificationToasts(auth);
      syncNotificationFilter(auth);
      syncDockedNotifsRail(auth);
      syncWideScreenLayout(auth);
      if (routeChanged || !trackedStickyCols.size) {
        syncStickyColumnOffsets(auth);
      }
    } catch {}

    // Track structural replacements + Comet modal portals & aria-hidden changes synchronously (0ms modal lock).
    structureObserver.disconnect();
    const mountRoot = document.querySelector('[id^="mount_"]');
    if (home && !watchedFeedEl) {
      const watchRoot = main || mountRoot || document.body;
      if (watchRoot) structureObserver.observe(watchRoot, { childList: true, subtree: true });
    } else if (isMessengerPage(auth)) {
      if (mountRoot) structureObserver.observe(mountRoot, { childList: true });
      if (document.body && document.body !== mountRoot) {
        structureObserver.observe(document.body, { childList: true });
      }
    } else {
      const observed = new Set();
      let ancestor = watchedFeedEl?.parentElement || main || mountRoot || document.body;
      while (ancestor && ancestor !== document.documentElement) {
        if (!observed.has(ancestor)) {
          observed.add(ancestor);
          structureObserver.observe(ancestor, { childList: true });
        }
        ancestor = ancestor.parentElement;
      }
      if (mountRoot && !observed.has(mountRoot)) {
        structureObserver.observe(mountRoot, { childList: true });
      }
      if (document.body && !observed.has(document.body)) {
        structureObserver.observe(document.body, { childList: true });
      }
    }

    // Dedicated lightweight aria-hidden watcher on [data-bf-main-anc] & [role="main"] for 0ms modal detection.
    modalWatchObserver?.disconnect();
    if (!auth && !isMessengerPage(auth)) {
      modalWatchObserver = new MutationObserver(() => syncModalState(lastAuth ?? isAuthScreen()));
      if (main) modalWatchObserver.observe(main, { attributes: true, attributeFilter: ['aria-hidden'] });
      for (const anc of document.querySelectorAll('[data-bf-main-anc="1"]')) {
        modalWatchObserver.observe(anc, { attributes: true, attributeFilter: ['aria-hidden'] });
      }
    }

    if (routeChanged) pushRouteAndStats(auth);
    window.__bfFinishLoading?.();
  }

  let statsTimer = 0;
  let lastReportedStats = '';
  let lastReportAt = 0;

  function queueStats() {
    if (document.hidden || statsTimer) return;
    statsTimer = setTimeout(() => {
      statsTimer = 0;
      if (!document.hidden) pushRouteAndStats();
    }, 180);
  }

  function pushRouteAndStats(auth = isAuthScreen(), force = false) {
    const isLight = detectIsLightTheme(auth);
    document.documentElement?.setAttribute('data-bf-light', isLight ? '1' : '0');
    const payload = {
      adsBlocked: blockedCount,
      routeKey: currentRouteKey(auth),
      isLight,
      isAuth: auth,
      ...scrapeUserAndBadges(auth),
    };
    const signature = JSON.stringify(payload);
    const now = Date.now();
    if (!force && signature === lastReportedStats && now - lastReportAt < 15000) return;
    const report = invoke('report_stats', payload);
    if (!report) return;
    lastReportedStats = signature;
    lastReportAt = now;
    report.catch(() => {
      if (signature === lastReportedStats) lastReportedStats = '';
    });
  }

  // ── 11. Calm Periodic Lifecycle ────────────────────────────────────────────
  let tick = 0;

  function heartbeat() {
    const now = Date.now();
    if (now - lastHeartbeatAt > 60000) {
      // Laptop sleep/hibernate resume detected: arm Messenger reconnect watchdog.
      lastWakeAt = now;
      messengerReconnectSince = 0;
    }
    lastHeartbeatAt = now;
    if (document.hidden) return;
    if (
      location.href !== lastUrl ||
      (isHomeFeedPage(lastAuth) && !watchedFeedEl?.isConnected) ||
      (isNotificationsPage(lastAuth) &&
        cfg.hideFriendRequestNotifs &&
        (!watchedNotifRoot?.isConnected || watchedNotifRoot !== getVisibleMain()))
    ) {
      scheduleScan();
    }
    const curAuth = lastAuth ?? isAuthScreen();
    const onMessenger = !curAuth && isMessengerPage(curAuth);
    const nextTick = ++tick;
    const isSlowTick = nextTick % 3 === 0;
    try {
      if (!onMessenger) {
        syncNonMessengerChats(curAuth);
        syncWebNotificationToasts(curAuth);
      } else if (isSlowTick) {
        syncWebNotificationToasts(curAuth);
      }
    } catch {}
    syncModalState(curAuth);
    if (isSlowTick) {
      syncMessengerMediaViewer(curAuth);
    }
    if (isSlowTick || (!onMessenger && e2eeHelperMode)) {
      syncE2eeStuckHelper(curAuth);
    }
    if (isSlowTick) {
      try {
        if (!onMessenger) {
          syncDockedNotifsRail(curAuth);
          if (!curAuth && cfg.hideFriendRequestNotifs && isNotificationsPage(curAuth)) {
            syncNotificationFilter(curAuth);
          }
          if (
            !curAuth &&
            !isHomeFeedPage(curAuth) &&
            isProfileOrGroupRoute() &&
            Array.from(trackedStickyCols).some((c) => !c.isConnected)
          ) {
            syncStickyColumnOffsets(curAuth);
          }
        }
      } catch {}
      const auth = isAuthScreen();
      if (auth !== lastAuth || !document.getElementById('bf-content-style')) scheduleScan();
      else if (lastUrl === location.href) pushRouteAndStats(auth, nextTick === 3);
    }
    if (lastClickedArea && Date.now() - lastUserGestureAt >= 1600) lastClickedArea = null;
    for (const video of playingVideos) {
      if (video.paused || !video.isConnected) {
        playingVideos.delete(video);
        continue;
      }
      if (watchedFeedEl?.contains(video) && document.pictureInPictureElement !== video) {
        const rect = video.getBoundingClientRect();
        if (rect.bottom < -700 || rect.top > window.innerHeight + 700) video.pause();
      }
    }
  }

  // Inject CSS & initial data attributes as soon as <html> exists so slow loads never flash raw Facebook chrome.
  function earlyStyleInit() {
    if (!document.documentElement) return false;
    injectStyles();
    syncDataAttributes();
    return true;
  }
  if (!earlyStyleInit()) {
    const earlyObs = new MutationObserver(() => {
      if (earlyStyleInit()) earlyObs.disconnect();
    });
    earlyObs.observe(document, { childList: true });
  }

  function boot() {
    booted = true;
    refreshPage();
    if (location.hash === POST_INTENT) {
      const target = new URL(location.href);
      target.hash = '';
      history.replaceState(history.state, '', target.href);
      if (isHomeFeedPage()) window.__bfOpenPostComposer();
    }
    // Instant Dark/Light theme sync when user toggles Facebook appearance.
    if (document.documentElement) {
      const themeObs = new MutationObserver(() => {
        const auth = lastAuth ?? isAuthScreen();
        const isLight = detectIsLightTheme(auth);
        document.documentElement.setAttribute('data-bf-light', isLight ? '1' : '0');
        pushRouteAndStats(auth, true);
      });
      themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    }
    window.navigation?.addEventListener('currententrychange', scheduleScan);
    window.addEventListener('popstate', scheduleScan);
    window.addEventListener('hashchange', scheduleScan);
    document.addEventListener('visibilitychange', scheduleScan);
    setInterval(heartbeat, 750);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
