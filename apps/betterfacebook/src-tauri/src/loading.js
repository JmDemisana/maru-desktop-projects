(() => {
  if (
    window !== window.top ||
    location.protocol !== 'https:' ||
    !/^(?:www\.|web\.)?facebook\.com$|^(?:www\.)?messenger\.com$/i.test(location.hostname)
  ) {
    return;
  }

  if (document.getElementById('bf-startup-cover')) return;

  const style = document.createElement('style');
  style.id = 'bf-startup-cover-style';
  style.textContent = `
    #bf-startup-cover {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      display: grid;
      place-items: center;
      background: #18191a;
      color: #e4e6eb;
      font: 600 17px 'Segoe UI Historic', 'Segoe UI', Helvetica, Arial, sans-serif;
      transition: opacity 160ms ease-out;
    }
    @media (prefers-color-scheme: light) {
      #bf-startup-cover { background: #f0f2f5; color: #050505; }
    }
    html.__fb-dark-mode #bf-startup-cover { background: #18191a; color: #e4e6eb; }
    html.__fb-light-mode #bf-startup-cover { background: #f0f2f5; color: #050505; }
    @media (prefers-reduced-motion: no-preference) {
      #bf-startup-cover span { animation: bf-startup-pulse 1.1s ease-in-out infinite alternate; }
      @keyframes bf-startup-pulse { from { opacity: 0.55; } to { opacity: 1; } }
    }
  `;
  const cover = document.createElement('div');
  cover.id = 'bf-startup-cover';
  cover.setAttribute('role', 'status');
  const label = document.createElement('span');
  label.textContent = 'Working on it…';
  cover.append(label);

  function mount() {
    const root = document.documentElement;
    if (!root) return false;
    (document.head || root).appendChild(style);
    (document.body || root).appendChild(cover);
    return true;
  }

  const rootObserver = new MutationObserver(() => {
    if (mount()) rootObserver.disconnect();
  });
  if (!mount()) rootObserver.observe(document, { childList: true });

  let finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    rootObserver.disconnect();
    delete window.__bfFinishLoading;
    cover.style.pointerEvents = 'none';
    cover.style.opacity = '0';
    setTimeout(() => {
      cover.remove();
      style.remove();
    }, 170);
  }

  // Let Facebook load normally if the main enhancement script fails to initialize.
  const timeout = setTimeout(finish, 4500);
  window.__bfFinishLoading = (force = false) => {
    if (force) {
      finish();
      return;
    }
    const root = document.documentElement;
    if (!root?.hasAttribute('data-bf-shell') || !document.getElementById('bf-content-style')) {
      return;
    }
    const isFbWebHost = /^(?:www\.|web\.)?facebook\.com$/i.test(location.hostname);
    const isHome =
      isFbWebHost &&
      (location.pathname === '/' || location.pathname === '' || location.pathname === '/home.php') &&
      root.getAttribute('data-bf-auth') !== '1';
    const wantMultiCol =
      Number(root.getAttribute('data-bf-cols') || window.__BF_INITIAL_SETTINGS__?.feedColumns || 1) > 1;
    if (isHome && wantMultiCol && window.innerWidth >= 880) {
      if (!document.querySelector('[data-bf-feed-list="1"][data-bf-masonry-ready="1"]')) {
        return;
      }
    }
    finish();
  };
})();
