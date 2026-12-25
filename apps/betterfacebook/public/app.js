(() => {
  const tauriCore = window.__TAURI__?.core;
  const boundInvoke = typeof tauriCore?.invoke === 'function' ? tauriCore.invoke.bind(tauriCore) : null;
  const invoke = (...args) => (boundInvoke ? boundInvoke(...args) : window.__TAURI__?.core?.invoke?.(...args));

  const routeButtons = document.querySelectorAll('.tab-btn[data-route]');
  const columnButtons = document.querySelectorAll('#cols-control .ios-seg-btn');
  const preferenceBoxes = document.querySelectorAll('input[type="checkbox"][data-cfg]');
  const autoplayBox = document.getElementById('chk-autoplay');
  const logoutBtn = document.getElementById('btn-logout');
  const repairBtn = document.getElementById('btn-repair-e2ee');
  const rotatorBtn = document.getElementById('btn-install-rotator');
  const rotatorSub = document.getElementById('rotator-row-sub');
  const postBtn = document.getElementById('btn-post');
  const postError = document.getElementById('post-error');
  const accountsDrawer = document.getElementById('accounts-drawer');
  const errorOverlay = document.getElementById('content-error');
  const errorTitleEl = document.getElementById('content-error-title');
  const errorMsgEl = document.getElementById('content-error-msg');
  const profileMeta = new Map();

  function isSafeAvatarUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return false;
    try {
      const u = new URL(raw.trim());
      if (u.protocol !== 'https:') return false;
      const h = u.hostname.toLowerCase();
      return (
        h === 'fbcdn.net' ||
        h.endsWith('.fbcdn.net') ||
        h === 'fbsbx.com' ||
        h.endsWith('.fbsbx.com') ||
        h === 'facebook.com' ||
        h.endsWith('.facebook.com')
      );
    } catch {
      return false;
    }
  }

  window.__shellSetContentLoading = (isLoading) => {
    document.getElementById('sidebar').inert = isLoading;
    document.getElementById('content-loading').hidden = !isLoading;
  };

  window.__shellSetError = (payload) => {
    const visible = !!payload?.visible;
    if (!visible) {
      errorOverlay.hidden = true;
      return;
    }
    errorTitleEl.textContent = payload.title || 'No internet connection';
    errorMsgEl.textContent =
      payload.message || 'Check your Wi-Fi or network connection, then try again.';
    errorOverlay.hidden = false;
  };

  // Auto-retry cleanly when Windows network connectivity comes back while error screen is open.
  window.addEventListener('online', () => {
    if (!errorOverlay.hidden) {
      invoke('retry_fb_load')?.catch(() => {});
    }
  });

  // Suppress browser right-click context menu on sidebar & Menu UI (keep native Proofing/Edit in inputs)
  document.addEventListener('contextmenu', (e) => {
    const target = e.target?.nodeType === 3 ? e.target.parentElement : e.target;
    if (!target?.closest?.('input, textarea')) e.preventDefault();
  });

  let cfg = Object.assign(
    {
      activeAccountId: 'account-1',
      accounts: [{ id: 'account-1', name: 'Personal' }],
      feedColumns: 1,
      blockAds: true,
      hideSuggested: true,
      hideReels: true,
      hideStories: false,
      hideFriendRequestNotifs: true,
      blockAutoplay: true,
      closeToTray: true,
      sidebarCollapsed: false,
    },
    window.__BF_INITIAL_SETTINGS__ || {}
  );

  let menuOpen = false;
  let currentRouteKey = 'home';
  let isAuth = false;
  let isCompactRail = !!cfg.sidebarCollapsed;
  let logoutTimer = null;
  let repairTimer = null;
  let rotatorTimer = null;
  let armedRotatorInfo = null;
  let accountsDirty = true;
  let accountActionPending = false;
  let pendingPreferences = {};
  let savingPreferences = null;
  let preferencesSave = null;
  let updateInfo = null;
  let updateBusy = false;
  let updateCheckSilent = false;
  let activeInstallChannel = '';
  const drawerTimers = new Set();
  const appVersion = typeof window.__BF_APP_VERSION__ === 'string' ? window.__BF_APP_VERSION__ : '';

  const BAD_PROFILE_NAME_RE =
    /^(?:active(?:\s+now|\s+\d+\s*[mhd]\s+ago)?|online|offline|away|busy|verified|home|friends|menu|browse|inbox|chats|groups|marketplace|notifications|video|watch|feeds|memories|saved|events|reels|profile|your profile|account|meta ai|\d+\+?)$/i;

  function isValidProfileName(name) {
    const t = typeof name === 'string' ? name.trim() : '';
    return t.length >= 2 && t.length <= 48 && !BAD_PROFILE_NAME_RE.test(t);
  }

  function loadCachedProfileMeta(accountId) {
    if (!profileMeta.has(accountId)) {
      let meta = {};
      let dirty = false;
      try {
        const stored = JSON.parse(localStorage.getItem('bf_meta_' + accountId));
        if (stored && isSafeAvatarUrl(stored.avatarUrl)) {
          meta.avatarUrl = stored.avatarUrl.trim();
        } else if (stored && stored.avatarUrl) {
          dirty = true;
        }
        if (stored && typeof stored.userName === 'string') {
          if (stored.nameV >= 2 && isValidProfileName(stored.userName)) {
            meta.userName = stored.userName.trim();
            meta.nameV = stored.nameV;
          } else {
            dirty = true;
          }
        }
      } catch {}
      profileMeta.set(accountId, meta);
      if (dirty) {
        try {
          localStorage.setItem('bf_meta_' + accountId, JSON.stringify(meta));
        } catch {}
      }
    }
    return profileMeta.get(accountId);
  }

  function saveCachedProfileMeta(accountId, patch) {
    const cleanPatch = { ...patch };
    if ('avatarUrl' in cleanPatch) {
      if (isSafeAvatarUrl(cleanPatch.avatarUrl)) cleanPatch.avatarUrl = cleanPatch.avatarUrl.trim();
      else delete cleanPatch.avatarUrl;
    }
    if ('userName' in cleanPatch) {
      if (isValidProfileName(cleanPatch.userName)) {
        cleanPatch.userName = cleanPatch.userName.trim();
        cleanPatch.nameV = 2;
      } else {
        delete cleanPatch.userName;
      }
    }
    if (!Object.keys(cleanPatch).length) return false;
    const meta = loadCachedProfileMeta(accountId);
    if (Object.entries(cleanPatch).every(([key, value]) => meta[key] === value)) return false;
    Object.assign(meta, cleanPatch);
    try {
      localStorage.setItem('bf_meta_' + accountId, JSON.stringify(meta));
    } catch {}
    return true;
  }

  function clearCachedProfileMeta(accountId) {
    if (!accountId) return;
    profileMeta.delete(accountId);
    try {
      localStorage.removeItem('bf_meta_' + accountId);
    } catch {}
  }

  window.__shellApplySettings = (next) => {
    if (!next) return;
    next = { ...cfg, ...next };
    const accountsChanged =
      next.activeAccountId !== cfg.activeAccountId ||
      next.accounts.length !== cfg.accounts.length ||
      next.accounts.some(
        (account, index) =>
          account.id !== cfg.accounts[index].id || account.name !== cfg.accounts[index].name
      );
    cfg = next;
    renderPreferences();
    if (accountsChanged) {
      renderProfileAvatars();
      invalidateAccountsDrawer();
    }
  };
  if (!window.__BF_INITIAL_SETTINGS__) {
    invoke('get_settings')?.then(window.__shellApplySettings).catch(() => {});
  }

  window.__shellSyncState = ({
    accountId,
    routeKey,
    isLight,
    isAuth: authFlag,
    unreadMsgs,
    unreadNotifs,
    avatarUrl,
    userName,
  }) => {
    if (typeof isLight === 'boolean') {
      document.documentElement.classList.toggle('light', isLight);
      if (!authFlag) {
        try {
          localStorage.setItem('bf_theme_light', isLight ? '1' : '0');
        } catch {}
      }
    }
    const authChanged = typeof authFlag === 'boolean' && authFlag !== isAuth;
    if (authChanged) {
      isAuth = authFlag;
      document.body.classList.toggle('auth-mode', isAuth);
    }

    // Ignore outgoing account stats during account switches so Account A can never overwrite Account B.
    const sameAccount = !accountId || accountId === cfg.activeAccountId;
    let profileChanged = false;
    if (!isAuth && sameAccount && (avatarUrl || userName)) {
      const patch = {};
      if (isSafeAvatarUrl(avatarUrl)) patch.avatarUrl = avatarUrl.trim();
      if (userName && isValidProfileName(userName)) {
        const cleanName = userName.trim();
        patch.userName = cleanName;
        const activeAcc = (cfg.accounts || []).find((a) => a.id === cfg.activeAccountId);
        if (activeAcc && activeAcc.name !== cleanName && !accountActionPending) {
          invoke('rename_account', { accountId: activeAcc.id, name: cleanName })?.catch(() => {});
        }
      }
      profileChanged = saveCachedProfileMeta(cfg.activeAccountId, patch);
    }
    if (authChanged || profileChanged) renderProfileAvatars();
    if (profileChanged) invalidateAccountsDrawer();

    if (typeof unreadMsgs === 'number') setBadge('badge-msgs', unreadMsgs, 'Messenger');
    if (typeof unreadNotifs === 'number') setBadge('badge-notifs', unreadNotifs, 'Notifications');

    if (routeKey !== undefined && currentRouteKey !== routeKey) {
      currentRouteKey = routeKey;
      if (!menuOpen) syncActiveTab();
    }
  };

  window.__shellSetCompact = (compact, isNarrow) => {
    isCompactRail = !!compact;
    document.documentElement.classList.toggle('compact-rail', isCompactRail);
    const toggleBtn = document.getElementById('btn-toggle-rail');
    if (toggleBtn) {
      const tip = isCompactRail ? 'Expand Sidebar (Ctrl+B)' : 'Collapse Sidebar (Ctrl+B)';
      toggleBtn.title = tip;
      toggleBtn.setAttribute('aria-label', isCompactRail ? 'Expand Sidebar' : 'Collapse Sidebar');
    }
    const label = document.getElementById('toggle-rail-label');
    if (label) label.textContent = isCompactRail ? 'Expand' : 'Collapse';
    const compactSub = document.getElementById('compact-sidebar-sub');
    if (compactSub) {
      compactSub.textContent = isNarrow
        ? 'Auto-collapsed on narrow windows (toggle or press Ctrl+B to expand)'
        : 'Keep the left navigation rail collapsed to icons (Ctrl+B)';
    }
  };

  window.__shellUpdateProgress = (pct) => {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    if (activeInstallChannel === 'rotator') {
      rotatorSub.textContent = `Downloading testing build… ${clamped}%`;
    } else {
      renderUpdateState(`Downloading update… ${clamped}%`);
    }
  };

  window.__shellOpenSettings = (notify = true) => {
    if (notify) setMenuOpen(true);
    else reflectMenuOpen(true);
    document.getElementById('prefs-accordion').classList.add('expanded');
    document.getElementById('btn-prefs-toggle').setAttribute('aria-expanded', 'true');
  };

  window.__shellOpenSearch = (notify = true) => {
    if (notify) setMenuOpen(true);
    else reflectMenuOpen(true);
    const input = document.getElementById('menu-search-input');
    if (input) {
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    }
  };

  window.__shellOpenUpdates = (notify = true) => {
    window.__shellOpenSettings(notify);
    runUpdateCheck(false);
  };

  window.__shellOverlayOpened = () => {
    if (!menuOpen) reflectMenuOpen(true);
  };

  window.__shellOpenAccountSwitcher = () => {
    isAuth = true;
    document.body.classList.add('auth-mode');
    reflectMenuOpen(true);
    accountsDrawer.classList.add('open');
    document.getElementById('btn-toggle-accounts').setAttribute('aria-expanded', 'true');
    document.getElementById('sheet-heading').textContent = 'Switch Account';
    renderProfileAvatars();
    renderAccountsDrawer();
  };

  window.__shellOverlayClosed = () => {
    reflectMenuOpen(false);
  };

  function setBadge(id, count, baseLabel) {
    const el = document.getElementById(id);
    if (!el) return;
    const label = count > 0 ? (count > 99 ? '99+' : String(count)) : '';
    if (el.textContent !== label) el.textContent = label;
    el.classList.toggle('visible', !!label);
    const btn = el.closest('.tab-btn');
    if (btn && baseLabel) {
      btn.setAttribute('aria-label', count > 0 ? `${baseLabel}, ${count} unread` : baseLabel);
    }
  }

  function resetLogoutConfirmation() {
    clearTimeout(logoutTimer);
    logoutTimer = null;
    logoutBtn.classList.remove('armed');
    logoutBtn.textContent = 'Log Out';
  }

  function resetRepairConfirmation() {
    clearTimeout(repairTimer);
    repairTimer = null;
    repairBtn.classList.remove('armed');
    repairBtn.textContent = 'Repair';
  }

  function resetRotatorConfirmation() {
    clearTimeout(rotatorTimer);
    rotatorTimer = null;
    armedRotatorInfo = null;
    rotatorBtn.classList.remove('armed');
    rotatorBtn.textContent = 'Install Latest Rotator (Testing)';
    if (!updateBusy) {
      rotatorSub.textContent = 'Testing builds from main with early fixes';
    }
  }

  function clearDrawerTimers() {
    for (const id of drawerTimers) clearTimeout(id);
    drawerTimers.clear();
  }

  function reflectMenuOpen(open) {
    menuOpen = open;
    resetLogoutConfirmation();
    resetRepairConfirmation();
    resetRotatorConfirmation();
    if (!open) {
      clearDrawerTimers();
      document.getElementById('sheet-heading').textContent = 'Menu';
      showMenuError('');
    }
    renderMenuState();
    if (open) {
      renderAccountsDrawer();
      const closeBtn = document.getElementById('btn-close-menu');
      requestAnimationFrame(() => closeBtn?.focus?.());
    }
  }

  function setMenuOpen(open) {
    reflectMenuOpen(open);
    invoke('set_overlay_open', { open })?.catch(() => {});
  }

  function renderMenuState() {
    document.getElementById('menu-pane').classList.toggle('open', menuOpen);
    const menuBtn = document.getElementById('btn-menu');
    menuBtn.classList.toggle('active', menuOpen);
    menuBtn.setAttribute('aria-expanded', String(menuOpen));
    syncActiveTab();
  }

  function syncActiveTab() {
    routeButtons.forEach((btn) => {
      const match = !menuOpen && btn.getAttribute('data-route') === currentRouteKey;
      btn.classList.toggle('active', match);
      if (match) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
  }

  function showMenuError(message) {
    const error = document.getElementById('menu-error');
    error.hidden = !message;
    error.textContent = message;
  }

  function persist(patch) {
    showMenuError('');
    Object.assign(pendingPreferences, patch);
    renderPreferences();
    preferencesSave ??= flushPreferences();
  }

  async function flushPreferences() {
    while (Object.keys(pendingPreferences).length) {
      savingPreferences = pendingPreferences;
      pendingPreferences = {};
      try {
        // Merge only changed keys against latest cfg so concurrent toggle_sidebar_collapse is preserved.
        const next = await invoke('save_settings', { settings: { ...cfg, ...savingPreferences } });
        if (next) {
          window.__shellApplySettings(next);
        } else {
          showMenuError('Could not save preferences.');
        }
      } catch {
        showMenuError('Could not save preferences.');
      } finally {
        savingPreferences = null;
        renderPreferences();
      }
    }
    preferencesSave = null;
  }

  async function runAccountAction(command, args, errorMessage) {
    if (accountActionPending) return false;
    accountActionPending = true;
    showMenuError('');
    try {
      await preferencesSave;
      const request = invoke(command, args);
      if (!request) {
        showMenuError(errorMessage);
        return false;
      }
      const next = await request;
      if (next) window.__shellApplySettings(next);
      return true;
    } catch (err) {
      showMenuError(typeof err === 'string' && err.trim() ? err : errorMessage);
      return false;
    } finally {
      accountActionPending = false;
    }
  }

  function applyAvatarElement(wrapEl, imgEl, initialEl, photoUrl, fallbackText) {
    initialEl.textContent = (fallbackText.trim()[0] || 'P').toUpperCase();
    if (photoUrl && isSafeAvatarUrl(photoUrl)) {
      imgEl.onload = () => wrapEl.classList.add('has-photo');
      imgEl.onerror = () => wrapEl.classList.remove('has-photo');
      if (imgEl.getAttribute('src') !== photoUrl) {
        wrapEl.classList.remove('has-photo');
        imgEl.src = photoUrl;
      } else if (imgEl.complete && imgEl.naturalWidth > 0) {
        wrapEl.classList.add('has-photo');
      }
    } else {
      wrapEl.classList.remove('has-photo');
      imgEl.removeAttribute('src');
    }
  }

  function renderProfileAvatars() {
    const activeAcc =
      (cfg.accounts || []).find((a) => a.id === cfg.activeAccountId) ||
      (cfg.accounts || [])[0] || { id: 'account-1', name: 'Personal' };

    const slotLabel = activeAcc.name === 'Account 1' ? 'Personal' : activeAcc.name;
    const meta = loadCachedProfileMeta(activeAcc.id);
    const realName = meta.userName || slotLabel;

    document.getElementById('menu-acc-name').textContent = isAuth ? slotLabel : realName;
    document.getElementById('menu-acc-sub').textContent = isAuth
      ? 'Not signed in yet'
      : 'View your profile';

    document.getElementById('nav-menu-label').textContent = realName || 'Menu';

    applyAvatarElement(
      document.getElementById('nav-avatar-wrap'),
      document.getElementById('nav-avatar-img'),
      document.getElementById('nav-avatar-initial'),
      meta.avatarUrl,
      realName
    );
    applyAvatarElement(
      document.getElementById('menu-avatar-wrap'),
      document.getElementById('menu-avatar-img'),
      document.getElementById('menu-avatar-initial'),
      isAuth ? null : meta.avatarUrl,
      realName
    );
  }

  function renderPreferences() {
    const preferences = { ...cfg, ...savingPreferences, ...pendingPreferences };
    const cols = Number(preferences.feedColumns) || 1;
    columnButtons.forEach((b) => {
      const active = Number(b.getAttribute('data-cols')) === cols;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });

    preferenceBoxes.forEach((box) => {
      box.checked = !!preferences[box.getAttribute('data-cfg')];
    });
    autoplayBox.checked = !preferences.blockAutoplay;
  }

  function invalidateAccountsDrawer() {
    accountsDirty = true;
    renderAccountsDrawer();
  }

  function renderAccountsDrawer() {
    if (!accountsDirty || !menuOpen || !accountsDrawer.classList.contains('open')) return;
    accountsDirty = false;
    clearDrawerTimers();
    const list = document.getElementById('accounts-list');
    list.replaceChildren();

    (cfg.accounts || []).forEach((acc) => {
      const isCurrent = acc.id === cfg.activeAccountId;
      const slotLabel = acc.name === 'Account 1' ? 'Personal' : acc.name;
      const accMeta = loadCachedProfileMeta(acc.id);
      const shownTitle = accMeta.userName || slotLabel;

      const row = document.createElement('div');
      row.className = 'acc-row' + (isCurrent ? ' current' : '');

      const left = document.createElement('div');
      left.className = 'acc-row-left';

      const av = document.createElement('span');
      av.className = 'acc-avatar-sm';
      if (accMeta.avatarUrl && isSafeAvatarUrl(accMeta.avatarUrl)) {
        const im = document.createElement('img');
        im.alt = '';
        im.decoding = 'async';
        im.src = accMeta.avatarUrl;
        im.onerror = () => {
          av.textContent = (shownTitle.trim()[0] || 'P').toUpperCase();
        };
        av.appendChild(im);
      } else {
        av.textContent = (shownTitle.trim()[0] || 'P').toUpperCase();
      }

      const nameEl = document.createElement('strong');
      nameEl.className = 'acc-name';
      nameEl.textContent = shownTitle;

      left.append(av, nameEl);

      const actions = document.createElement('div');
      actions.className = 'acc-actions';

      if (!isCurrent) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'pill-action primary';
        sw.textContent = 'Switch';
        sw.onclick = () =>
          runAccountAction('switch_account', { accountId: acc.id }, 'Could not switch accounts.');
        actions.appendChild(sw);
      }

      if ((cfg.accounts || []).length > 1) {
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'pill-action danger';
        rm.textContent = 'Remove';
        let removeTimer = null;
        rm.onclick = async () => {
          if (accountActionPending) return;
          if (removeTimer === null) {
            rm.textContent = 'Confirm';
            rm.classList.add('armed');
            removeTimer = setTimeout(() => {
              drawerTimers.delete(removeTimer);
              removeTimer = null;
              rm.textContent = 'Remove';
              rm.classList.remove('armed');
            }, 4000);
            drawerTimers.add(removeTimer);
            return;
          }
          clearTimeout(removeTimer);
          drawerTimers.delete(removeTimer);
          removeTimer = null;
          rm.classList.remove('armed');
          const ok = await runAccountAction(
            'remove_account',
            { accountId: acc.id },
            'Could not remove the account.'
          );
          if (ok) clearCachedProfileMeta(acc.id);
        };
        actions.appendChild(rm);
      }

      row.append(left, actions);
      list.appendChild(row);
    });
  }

  function navigate(url, routeKey = '') {
    currentRouteKey = routeKey;
    if (menuOpen) reflectMenuOpen(false);
    else syncActiveTab();
    invoke('navigate_fb', { url })?.catch(() => {});
  }

  function toggleAccountsDrawer() {
    const opened = accountsDrawer.classList.toggle('open');
    document.getElementById('btn-toggle-accounts').setAttribute('aria-expanded', String(opened));
    if (opened) {
      renderAccountsDrawer();
    } else {
      clearDrawerTimers();
      accountsDirty = true;
    }
  }

  routeButtons.forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.url, btn.dataset.route));
  });

  document.querySelectorAll('.shortcut-tile[data-jump]').forEach((tile) => {
    tile.addEventListener('click', () => navigate(tile.dataset.jump, tile.dataset.route));
  });

  document.getElementById('go-my-profile').onclick = () => {
    if (isAuth) {
      toggleAccountsDrawer();
    } else {
      navigate('https://www.facebook.com/me/', 'profile');
    }
  };

  document.getElementById('btn-error-retry').onclick = () => {
    invoke('retry_fb_load')?.catch(() => {});
  };
  document.getElementById('btn-error-home').onclick = () => {
    navigate('https://www.facebook.com/', 'home');
  };

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(n / 1024))} KB`;
  }

  function formatVersionLabel(ver) {
    const s = String(ver || '').trim();
    if (!s) return '';
    if (/^(?:Release|Rotator)\b/i.test(s)) return s;
    if (/^\d+$/.test(s)) return `Release ${s}`;
    const rot = s.match(/^(\d+)-rotator\.(\d+)$/i);
    if (rot) return `Rotator ${rot[1]}-${rot[2]}`;
    return s.startsWith('v') || s.startsWith('V') ? s : `v${s}`;
  }

  function renderUpdateState(statusOverride = null) {
    const dot = document.getElementById('menu-update-dot');
    const card = document.getElementById('update-card');
    const cardTitle = document.getElementById('update-card-title');
    const cardSub = document.getElementById('update-card-sub');
    const installBtn = document.getElementById('btn-update-install');
    const rowSub = document.getElementById('update-row-sub');
    const checkBtn = document.getElementById('btn-check-updates');
    const curLabel = formatVersionLabel(updateInfo?.currentLabel || updateInfo?.currentVersion || appVersion);
    const latestLabel = formatVersionLabel(updateInfo?.latestLabel || updateInfo?.latestVersion);
    const verLabel = curLabel ? `BetterFacebook ${curLabel}` : 'BetterFacebook';
    const hasUpdate = !!updateInfo?.hasUpdate;

    dot.classList.toggle('visible', hasUpdate);
    card.hidden = !hasUpdate;
    installBtn.disabled = updateBusy;
    checkBtn.disabled = updateBusy;
    rotatorBtn.disabled = updateBusy;

    if (hasUpdate) {
      const sizeStr = formatBytes(updateInfo.exeSize);
      cardTitle.textContent = `BetterFacebook ${latestLabel} Available`;
      cardSub.textContent = sizeStr
        ? `Current: ${curLabel} · Installer: ${sizeStr}`
        : `Current: ${curLabel}`;
      installBtn.textContent = updateBusy && activeInstallChannel === 'stable' ? 'Installing…' : 'Install Update';
      checkBtn.className = 'pill-action primary';
      checkBtn.textContent = updateBusy && activeInstallChannel === 'stable' ? 'Installing…' : 'Install';
      rowSub.textContent = statusOverride || `${latestLabel} ready to install (currently ${curLabel})`;
    } else {
      checkBtn.className = 'pill-action';
      checkBtn.textContent = updateBusy && !activeInstallChannel ? 'Checking…' : 'Check';
      if (statusOverride) {
        rowSub.textContent = statusOverride;
      } else if (updateInfo) {
        rowSub.textContent = `Up to date (${curLabel})`;
      } else {
        rowSub.textContent = `${verLabel} · Check for stable releases`;
      }
    }
  }

  async function runUpdateCheck(silent = false) {
    if (updateBusy) {
      if (!silent && updateCheckSilent) {
        updateCheckSilent = false;
        renderUpdateState('Checking for updates…');
      }
      return;
    }
    updateBusy = true;
    updateCheckSilent = silent;
    activeInstallChannel = '';
    if (!silent) renderUpdateState('Checking for updates…');
    try {
      const req = invoke('check_for_updates');
      if (!req) throw new Error('App bridge unavailable');
      const res = await req;
      if (res) {
        updateInfo = res;
        updateBusy = false;
        updateCheckSilent = false;
        renderUpdateState();
      } else {
        updateBusy = false;
        const wasSilent = updateCheckSilent;
        updateCheckSilent = false;
        if (!wasSilent) renderUpdateState('Could not check for updates.');
      }
    } catch (err) {
      updateBusy = false;
      const wasSilent = updateCheckSilent;
      updateCheckSilent = false;
      if (!wasSilent) {
        const msg = typeof err === 'string' && err.trim() ? err : 'Could not check for updates.';
        renderUpdateState(msg);
      }
    }
  }

  async function runInstallUpdate() {
    if (updateBusy || !updateInfo?.hasUpdate) return;
    updateBusy = true;
    activeInstallChannel = 'stable';
    showMenuError('');
    renderUpdateState('Downloading and verifying SHA-256 checksum…');
    try {
      const req = invoke('install_update');
      if (!req) throw new Error('App bridge unavailable');
      const status = await req;
      if (status === 'opened_browser') {
        updateBusy = false;
        activeInstallChannel = '';
        renderUpdateState('Opened release page in browser.');
      } else {
        renderUpdateState('Installing update and restarting…');
      }
    } catch (err) {
      updateBusy = false;
      activeInstallChannel = '';
      const msg = typeof err === 'string' && err.trim() ? err : 'Could not install update.';
      showMenuError(msg);
      renderUpdateState(msg);
    }
  }

  async function handleRotatorClick() {
    if (updateBusy) return;
    showMenuError('');

    // Step 2: Confirmed — download and install latest rotator build directly.
    if (armedRotatorInfo) {
      const target = armedRotatorInfo;
      clearTimeout(rotatorTimer);
      rotatorTimer = null;
      armedRotatorInfo = null;
      rotatorBtn.classList.remove('armed');
      updateBusy = true;
      activeInstallChannel = 'rotator';
      renderUpdateState();
      rotatorBtn.textContent = 'Installing…';
      rotatorSub.textContent = `Downloading ${formatVersionLabel(target.latestLabel || target.latestVersion)}…`;
      try {
        const req = invoke('install_rotator_update');
        if (!req) throw new Error('App bridge unavailable');
        const status = await req;
        if (status === 'opened_browser') {
          updateBusy = false;
          activeInstallChannel = '';
          renderUpdateState();
          rotatorBtn.textContent = 'Install Latest Rotator (Testing)';
          rotatorSub.textContent = 'Opened rotator release page in browser.';
        } else {
          rotatorSub.textContent = 'Installing testing build and restarting…';
        }
      } catch (err) {
        updateBusy = false;
        activeInstallChannel = '';
        renderUpdateState();
        rotatorBtn.textContent = 'Install Latest Rotator (Testing)';
        const msg = typeof err === 'string' && err.trim() ? err : 'Could not install testing build.';
        showMenuError(msg);
        rotatorSub.textContent = msg;
      }
      return;
    }

    // Step 1: Check latest rotator metadata and arm confirmation.
    updateBusy = true;
    activeInstallChannel = 'rotator';
    renderUpdateState();
    rotatorBtn.textContent = 'Checking…';
    rotatorSub.textContent = 'Checking latest testing rotator…';
    try {
      const req = invoke('check_for_rotator_update');
      if (!req) throw new Error('App bridge unavailable');
      const res = await req;
      updateBusy = false;
      activeInstallChannel = '';
      renderUpdateState();
      if (!res || !res.latestVersion) {
        rotatorBtn.textContent = 'Install Latest Rotator (Testing)';
        rotatorSub.textContent = 'No testing rotator build found right now.';
        return;
      }
      armedRotatorInfo = res;
      const rotLabel = formatVersionLabel(res.latestLabel || res.latestVersion);
      const sizeStr = formatBytes(res.exeSize);
      rotatorBtn.classList.add('armed');
      rotatorBtn.textContent = `Install ${rotLabel}`;
      rotatorSub.textContent = sizeStr
        ? `Click again to install ${rotLabel} (${sizeStr}, SHA-256 verified)`
        : `Click again to install ${rotLabel} (SHA-256 verified)`;
      clearTimeout(rotatorTimer);
      rotatorTimer = setTimeout(resetRotatorConfirmation, 8000);
    } catch (err) {
      updateBusy = false;
      activeInstallChannel = '';
      renderUpdateState();
      rotatorBtn.textContent = 'Install Latest Rotator (Testing)';
      const msg = typeof err === 'string' && err.trim() ? err : 'Could not reach rotator build right now.';
      rotatorSub.textContent = msg;
    }
  }

  function submitSearch(inputEl) {
    const q = (inputEl?.value || '').trim();
    if (!q) return;
    navigate(`https://www.facebook.com/search/top/?q=${encodeURIComponent(q)}`);
  }

  document.getElementById('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitSearch(document.getElementById('search-input'));
  });

  document.getElementById('menu-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitSearch(document.getElementById('menu-search-input'));
  });

  document.getElementById('btn-compact-search').onclick = () => {
    if (isAuth) return;
    invoke('set_overlay_open', { open: true, section: 'search' })?.catch(() => {});
  };

  document.getElementById('btn-toggle-rail').onclick = () => {
    invoke('toggle_sidebar_collapse')?.catch(() => {});
  };

  document.getElementById('btn-check-updates').onclick = () => {
    if (updateInfo?.hasUpdate) runInstallUpdate();
    else runUpdateCheck(false);
  };

  document.getElementById('btn-update-install').onclick = () => {
    runInstallUpdate();
  };

  document.getElementById('btn-update-notes').onclick = () => {
    const url =
      updateInfo?.releaseUrl ||
      'https://github.com/JmDemisana/maru-desktop-projects/releases/tag/betterfacebook-latest';
    invoke('open_external_url', { url })?.catch(() => {});
  };

  rotatorBtn.onclick = handleRotatorClick;

  postBtn.onclick = async () => {
    if (isAuth || postBtn.disabled) return;
    postBtn.disabled = true;
    postError.hidden = true;
    postError.textContent = '';
    try {
      const request = invoke('open_post_composer');
      if (!request) throw new Error('App bridge unavailable');
      await request;
    } catch (err) {
      const msg =
        typeof err === 'string' && err.trim()
          ? err
          : 'Could not open the post composer. Try again from Home.';
      if (isCompactRail) {
        setMenuOpen(true);
        showMenuError(msg);
      } else {
        postError.hidden = false;
        postError.textContent = msg;
      }
    } finally {
      postBtn.disabled = false;
    }
  };

  document.getElementById('btn-menu').onclick = () => setMenuOpen(!menuOpen);
  document.getElementById('btn-close-menu').onclick = () => setMenuOpen(false);
  document.getElementById('btn-toggle-accounts').onclick = toggleAccountsDrawer;

  document.getElementById('btn-prefs-toggle').onclick = () => {
    const expanded = document.getElementById('prefs-accordion').classList.toggle('expanded');
    document.getElementById('btn-prefs-toggle').setAttribute('aria-expanded', String(expanded));
  };

  columnButtons.forEach((btn) => {
    btn.onclick = () => {
      persist({ feedColumns: Number(btn.getAttribute('data-cols')) || 1 });
    };
  });

  preferenceBoxes.forEach((box) => {
    box.onchange = () => {
      persist({ [box.getAttribute('data-cfg')]: box.checked });
    };
  });

  autoplayBox.onchange = (e) => {
    persist({ blockAutoplay: !e.target.checked });
  };

  document.getElementById('btn-add-account').onclick = () => {
    runAccountAction('add_account', { name: '' }, 'Could not add an account.');
  };

  repairBtn.onclick = async () => {
    if (accountActionPending) return;
    if (repairTimer === null) {
      repairBtn.classList.add('armed');
      repairBtn.textContent = 'Confirm Repair';
      repairTimer = setTimeout(resetRepairConfirmation, 5000);
      return;
    }
    resetRepairConfirmation();
    repairBtn.disabled = true;
    try {
      await runAccountAction('repair_messenger_e2ee', undefined, 'Could not repair encrypted chats.');
    } finally {
      repairBtn.disabled = false;
    }
  };

  logoutBtn.onclick = async () => {
    if (accountActionPending) return;
    if (logoutTimer === null) {
      logoutBtn.classList.add('armed');
      logoutBtn.textContent = 'Confirm Log Out';
      logoutTimer = setTimeout(resetLogoutConfirmation, 4000);
      return;
    }
    resetLogoutConfirmation();
    const targetAccId = cfg.activeAccountId;
    const ok = await runAccountAction('logout_current_fb', undefined, 'Could not log out.');
    if (ok) {
      clearCachedProfileMeta(targetAccId);
      renderProfileAvatars();
    }
  };

  document.addEventListener('keydown', (e) => {
    const inInput = !!e.target?.closest?.('input, textarea');
    if ((e.ctrlKey || e.metaKey) && e.key === ',' && !e.repeat) {
      e.preventDefault();
      if (menuOpen) setMenuOpen(false);
      else window.__shellOpenSettings();
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'b' &&
      !e.repeat &&
      !inInput
    ) {
      e.preventDefault();
      invoke('toggle_sidebar_collapse')?.catch(() => {});
    }
    if (e.key === 'F11' && !e.repeat) {
      e.preventDefault();
      invoke('toggle_main_fullscreen')?.catch(() => {});
    }
    if (e.key === 'F5') {
      e.preventDefault();
      invoke('fb_history_action', { action: 'reload' })?.catch(() => {});
    }
    if (e.key === 'Escape' && menuOpen) setMenuOpen(false);
    if (!inInput && e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      invoke('fb_history_action', { action: 'back' })?.catch(() => {});
    }
    if (!inInput && e.altKey && e.key === 'ArrowRight') {
      e.preventDefault();
      invoke('fb_history_action', { action: 'forward' })?.catch(() => {});
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      invoke('fb_history_action', { action: 'reload' })?.catch(() => {});
    }
  });

  window.__shellSetCompact(isCompactRail, false);
  renderProfileAvatars();
  renderPreferences();
  renderMenuState();
  renderUpdateState();
  setTimeout(() => runUpdateCheck(true), 6000);
  // Re-check for stable releases every 6 hours during long background tray sessions.
  setInterval(() => runUpdateCheck(true), 6 * 60 * 60 * 1000);
})();
