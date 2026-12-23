(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  const state = {
    library: { games: [], settings: { steamPath: "", localeEmulatorPath: "", steamgriddbApiKey: "", vnFolders: [], customGameFolders: [] } },
    selectedId: null,
    filter: "all",
    search: "",
    view: "detail", // "detail" | "grid"
    runningIds: new Set(),
    metaSource: "steam",
    metaTargetGameId: null,
    draftVnFolders: [],
    draftCustomFolders: [],
  };

  const els = {
    totalCountBadge: document.getElementById("totalCountBadge"),
    viewDetailBtn: document.getElementById("viewDetailBtn"),
    viewGridBtn: document.getElementById("viewGridBtn"),
    scanBtn: document.getElementById("scanBtn"),
    addGameBtn: document.getElementById("addGameBtn"),
    settingsBtn: document.getElementById("settingsBtn"),
    searchInput: document.getElementById("searchInput"),
    filterPills: document.getElementById("filterPills"),
    gameList: document.getElementById("gameList"),
    detailView: document.getElementById("detailView"),
    gridView: document.getElementById("gridView"),
    metadataModal: document.getElementById("metadataModal"),
    metaModalSub: document.getElementById("metaModalSub"),
    metaSrcSteam: document.getElementById("metaSrcSteam"),
    metaSrcVndb: document.getElementById("metaSrcVndb"),
    metaSearchInput: document.getElementById("metaSearchInput"),
    metaSearchBtn: document.getElementById("metaSearchBtn"),
    metaResults: document.getElementById("metaResults"),
    gameModal: document.getElementById("gameModal"),
    gameModalTitle: document.getElementById("gameModalTitle"),
    gameForm: document.getElementById("gameForm"),
    editGameId: document.getElementById("editGameId"),
    fieldTitle: document.getElementById("fieldTitle"),
    fieldPlatform: document.getElementById("fieldPlatform"),
    fieldSteamAppId: document.getElementById("fieldSteamAppId"),
    fieldTarget: document.getElementById("fieldTarget"),
    fieldWorkDir: document.getElementById("fieldWorkDir"),
    fieldArgs: document.getElementById("fieldArgs"),
    fieldLocaleEmulator: document.getElementById("fieldLocaleEmulator"),
    fieldCoverUrl: document.getElementById("fieldCoverUrl"),
    fieldHeroUrl: document.getElementById("fieldHeroUrl"),
    browseExeBtn: document.getElementById("browseExeBtn"),
    browseWorkDirBtn: document.getElementById("browseWorkDirBtn"),
    settingsModal: document.getElementById("settingsModal"),
    settingsForm: document.getElementById("settingsForm"),
    setSteamPath: document.getElementById("setSteamPath"),
    setLePath: document.getElementById("setLePath"),
    browseSteamBtn: document.getElementById("browseSteamBtn"),
    browseLeBtn: document.getElementById("browseLeBtn"),
    vnFoldersList: document.getElementById("vnFoldersList"),
    customFoldersList: document.getElementById("customFoldersList"),
    addVnFolderBtn: document.getElementById("addVnFolderBtn"),
    addCustomFolderBtn: document.getElementById("addCustomFolderBtn"),
    lightboxModal: document.getElementById("lightboxModal"),
    lightboxImg: document.getElementById("lightboxImg"),
    toastContainer: document.getElementById("toastContainer"),
  };

  function toast(msg, isError = false) {
    const el = document.createElement("div");
    el.className = `toast${isError ? " error" : ""}`;
    el.textContent = msg;
    els.toastContainer.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function platformLabel(p) {
    switch (p) {
      case "steam": return "Steam";
      case "exe": return "Standalone EXE";
      case "vn": return "Visual Novel";
      case "epic": return "Epic Games";
      case "gog": return "GOG";
      case "itch": return "itch.io";
      default: return "Game";
    }
  }

  function formatPlaytime(secs) {
    if (!secs || secs < 60) return "Under 1 min";
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins} min`;
    const hours = (secs / 3600).toFixed(1);
    return `${hours} hrs`;
  }

  function formatLastPlayed(ts) {
    if (!ts) return "Never";
    const d = new Date(ts * 1000);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function getFilteredGames() {
    const q = state.search.trim().toLowerCase();
    return state.library.games.filter((g) => {
      if (state.filter === "favorites" && !g.favorite) return false;
      if (state.filter === "steam" && g.platform !== "steam") return false;
      if (state.filter === "exe" && g.platform !== "exe") return false;
      if (state.filter === "vn" && g.platform !== "vn") return false;
      if (state.filter === "other" && !["epic", "gog", "itch"].includes(g.platform)) return false;
      if (q && !g.title.toLowerCase().includes(q) && !(g.developer || "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }

  function renderAll() {
    els.totalCountBadge.textContent = `${state.library.games.length} ${state.library.games.length === 1 ? "game" : "games"}`;
    const filtered = getFilteredGames();
    if (!state.selectedId && filtered.length > 0) {
      state.selectedId = filtered[0].id;
    } else if (state.selectedId && !state.library.games.some((g) => g.id === state.selectedId)) {
      state.selectedId = filtered[0]?.id ?? null;
    }

    renderSidebar(filtered);
    if (state.view === "detail") {
      els.detailView.classList.remove("hidden");
      els.gridView.classList.add("hidden");
      renderDetail();
    } else {
      els.detailView.classList.add("hidden");
      els.gridView.classList.remove("hidden");
      renderGrid(filtered);
    }
  }

  function renderSidebar(games) {
    if (games.length === 0) {
      els.gameList.innerHTML = `<div class="empty-hint">No matching games.<br/>Click <strong>Scan PC</strong> or <strong>+ Add Game</strong>.</div>`;
      return;
    }
    els.gameList.innerHTML = games
      .map((g) => {
        const active = g.id === state.selectedId ? " active" : "";
        const thumb = g.coverUrl || g.headerUrl || "";
        const isRunning = state.runningIds.has(g.id);
        return `
          <div class="game-row${active}" data-id="${esc(g.id)}">
            ${thumb ? `<img class="game-row-thumb" src="${esc(thumb)}" loading="lazy" onerror="this.style.visibility='hidden'" />` : `<div class="game-row-thumb"></div>`}
            <div class="game-row-info">
              <div class="game-row-title">${esc(g.title)}</div>
              <div class="game-row-sub">
                <span>${esc(platformLabel(g.platform))}</span>
                ${isRunning ? `<span style="color:#66c0f4;font-weight:700;">Running</span>` : ""}
              </div>
            </div>
            ${g.favorite ? `<span class="star-mini">&#9733;</span>` : ""}
          </div>
        `;
      })
      .join("");

    els.gameList.querySelectorAll(".game-row").forEach((row) => {
      row.addEventListener("click", () => {
        state.selectedId = row.dataset.id;
        state.view = "detail";
        syncViewButtons();
        renderAll();
      });
    });
  }

  function renderDetail() {
    const game = state.library.games.find((g) => g.id === state.selectedId);
    if (!game) {
      els.detailView.innerHTML = `
        <div class="empty-stage">
          <h2>Welcome to Nanami Play</h2>
          <p>Scan your installed Steam, Epic, GOG, itch.io, and Visual Novel folders, or add any standalone EXE and pull real Steam or VNDB artwork and descriptions.</p>
          <div style="display:flex;gap:10px;margin-top:6px;">
            <button class="btn btn-play" id="emptyScanBtn">Scan PC Library</button>
            <button class="btn btn-glass" id="emptyAddBtn">+ Add Game Manually</button>
          </div>
        </div>
      `;
      document.getElementById("emptyScanBtn")?.addEventListener("click", runFullScan);
      document.getElementById("emptyAddBtn")?.addEventListener("click", () => openGameModal(null));
      return;
    }

    const heroSrc = game.heroUrl || game.headerUrl || game.coverUrl || "";
    const isRunning = state.runningIds.has(game.id);
    const badgeClass = game.platform === "vn" ? " vn" : game.platform === "exe" ? " exe" : "";

    els.detailView.innerHTML = `
      <div class="hero-banner">
        ${heroSrc ? `<img class="hero-img" src="${esc(heroSrc)}" onerror="this.style.display='none'" />` : ""}
        <div class="hero-gradient"></div>
        <div class="hero-overlay">
          ${
            game.logoUrl
              ? `<img class="hero-logo" src="${esc(game.logoUrl)}" alt="${esc(game.title)}" onerror="this.outerHTML='<h1 class=hero-title-fallback>${esc(game.title)}</h1>'" />`
              : `<h1 class="hero-title-fallback">${esc(game.title)}</h1>`
          }
        </div>
      </div>

      <div class="action-bar glass">
        <div class="action-left">
          <button class="btn btn-play play-cta${isRunning ? " running" : ""}" id="playNowBtn">
            ${isRunning ? "Running" : "&#9654; Play"}
          </button>
          <div class="stat-block">
            <span class="stat-label">Last Played</span>
            <span class="stat-value">${esc(formatLastPlayed(game.lastPlayed))}</span>
          </div>
          <div class="stat-block">
            <span class="stat-label">Play Time</span>
            <span class="stat-value">${esc(formatPlaytime(game.playtimeSeconds))}</span>
          </div>
          <span class="platform-badge${badgeClass}">
            ${esc(platformLabel(game.platform))}${game.useLocaleEmulator ? " + LE" : ""}
          </span>
        </div>

        <div class="action-right">
          <button class="btn btn-glass" id="favBtn" title="Toggle Favorite">
            ${game.favorite ? "&#9733; Favorited" : "&#9734; Favorite"}
          </button>
          <button class="btn btn-accent" id="pullMetaBtn" title="Pull Steam Store or VNDB description and artwork">
            Pull Steam / VNDB Info
          </button>
          <button class="btn btn-glass" id="editBtn">Edit</button>
          <button class="btn btn-glass" id="folderBtn">Folder</button>
          <button class="btn btn-danger" id="deleteBtn">Remove</button>
        </div>
      </div>

      <div class="detail-content">
        <div class="stack-col">
          <div class="card glass">
            <h3>About This Game</h3>
            <p class="desc-text">${
              game.description
                ? esc(game.description)
                : `No description loaded yet. Click "Pull Steam / VNDB Info" above to fetch official artwork, tags, and store details!`
            }</p>
          </div>

          ${
            game.screenshots && game.screenshots.length > 0
              ? `
            <div class="card glass">
              <h3>Screenshots</h3>
              <div class="screenshots-strip">
                ${game.screenshots.map((u) => `<img class="shot-thumb" src="${esc(u)}" loading="lazy" data-shot="${esc(u)}" />`).join("")}
              </div>
            </div>
          `
              : ""
          }

          <div class="card glass">
            <h3>Personal Notes</h3>
            <textarea class="input-glass notes-area" id="notesInput" placeholder="Write route notes, mod load order, or launch tips...">${esc(game.notes || "")}</textarea>
            <div style="display:flex;justify-content:flex-end;margin-top:8px;">
              <button class="btn btn-glass btn-sm" id="saveNotesBtn">Save Notes</button>
            </div>
          </div>
        </div>

        <div class="stack-col">
          <div class="card glass">
            <h3>Game Details</h3>
            <div class="meta-kv">
              <div class="kv-row"><span class="kv-k">Developer</span><span class="kv-v">${esc(game.developer || "Unknown")}</span></div>
              <div class="kv-row"><span class="kv-k">Publisher</span><span class="kv-v">${esc(game.publisher || "Unknown")}</span></div>
              <div class="kv-row"><span class="kv-k">Release Date</span><span class="kv-v">${esc(game.releaseDate || "Unknown")}</span></div>
              <div class="kv-row"><span class="kv-k">Launch Source</span><span class="kv-v">${esc(platformLabel(game.platform))}</span></div>
              ${game.steamAppid ? `<div class="kv-row"><span class="kv-k">Steam AppID</span><span class="kv-v">${esc(game.steamAppid)}</span></div>` : ""}
              ${game.vndbId ? `<div class="kv-row"><span class="kv-k">VNDB ID</span><span class="kv-v">${esc(game.vndbId)}</span></div>` : ""}
              <div class="kv-row"><span class="kv-k">Target</span><span class="kv-v" style="font-size:11px;color:#9fb3c8;">${esc(game.launchTarget)}</span></div>
            </div>
            ${
              game.genres && game.genres.length > 0
                ? `<div class="genre-chips">${game.genres.map((t) => `<span class="chip">${esc(t)}</span>`).join("")}</div>`
                : ""
            }
            ${
              game.steamAppid && !game.description
                ? `<div style="margin-top:14px;"><button class="btn btn-glass btn-sm" id="quickRefreshSteamBtn" style="width:100%;">Fetch Full Steam Details</button></div>`
                : ""
            }
          </div>
        </div>
      </div>
    `;

    document.getElementById("playNowBtn")?.addEventListener("click", () => launchGame(game));
    document.getElementById("favBtn")?.addEventListener("click", () => toggleFavorite(game.id));
    document.getElementById("pullMetaBtn")?.addEventListener("click", () => openMetadataModal(game));
    document.getElementById("editBtn")?.addEventListener("click", () => openGameModal(game));
    document.getElementById("folderBtn")?.addEventListener("click", () => openFolder(game.id));
    document.getElementById("deleteBtn")?.addEventListener("click", () => deleteGame(game));
    document.getElementById("saveNotesBtn")?.addEventListener("click", async () => {
      const notes = document.getElementById("notesInput").value;
      const updated = { ...game, notes };
      try {
        state.library = await invoke("add_or_update_game", { game: updated });
        toast("Notes saved");
      } catch (e) {
        toast(String(e), true);
      }
    });
    document.getElementById("quickRefreshSteamBtn")?.addEventListener("click", async () => {
      try {
        toast("Fetching Steam details...");
        state.library = await invoke("apply_steam_metadata", { gameId: game.id, appid: game.steamAppid });
        renderAll();
        toast("Steam info loaded!");
      } catch (e) {
        toast(String(e), true);
      }
    });

    els.detailView.querySelectorAll(".shot-thumb").forEach((img) => {
      img.addEventListener("click", () => {
        els.lightboxImg.src = img.dataset.shot;
        els.lightboxModal.classList.remove("hidden");
      });
    });
  }

  function renderGrid(games) {
    if (games.length === 0) {
      els.gridView.innerHTML = `<div class="empty-stage" style="grid-column:1/-1;"><h2>No games yet</h2><p>Click Scan PC or Add Game to populate your shelf.</p></div>`;
      return;
    }
    els.gridView.innerHTML = games
      .map((g) => {
        const art = g.coverUrl || g.headerUrl || "";
        return `
          <div class="cover-card" data-id="${esc(g.id)}">
            ${art ? `<img src="${esc(art)}" loading="lazy" onerror="this.style.display='none'" />` : ""}
            <div class="cover-footer">
              <div class="cover-title">${esc(g.title)}</div>
              <div class="cover-plat">${esc(platformLabel(g.platform))}</div>
            </div>
          </div>
        `;
      })
      .join("");

    els.gridView.querySelectorAll(".cover-card").forEach((card) => {
      card.addEventListener("click", () => {
        state.selectedId = card.dataset.id;
        state.view = "detail";
        syncViewButtons();
        renderAll();
      });
    });
  }

  function syncViewButtons() {
    els.viewDetailBtn.classList.toggle("active", state.view === "detail");
    els.viewGridBtn.classList.toggle("active", state.view === "grid");
  }

  async function launchGame(game) {
    try {
      const msg = await invoke("launch_game", { gameId: game.id });
      if (game.platform !== "steam" && game.platform !== "epic") {
        state.runningIds.add(game.id);
      }
      state.library = await invoke("get_library");
      renderAll();
      toast(`${game.title}: ${msg}`);
    } catch (e) {
      toast(String(e), true);
    }
  }

  async function toggleFavorite(gameId) {
    try {
      state.library = await invoke("toggle_favorite", { gameId });
      renderAll();
    } catch (e) {
      toast(String(e), true);
    }
  }

  async function openFolder(gameId) {
    try {
      await invoke("open_game_folder", { gameId });
    } catch (e) {
      toast(String(e), true);
    }
  }

  async function deleteGame(game) {
    if (!confirm(`Remove "${game.title}" from Nanami Play? (Your actual game files are untouched.)`)) return;
    try {
      state.library = await invoke("delete_game", { gameId: game.id });
      renderAll();
      toast(`Removed ${game.title}`);
    } catch (e) {
      toast(String(e), true);
    }
  }

  async function runFullScan() {
    els.scanBtn.disabled = true;
    els.scanBtn.textContent = "Scanning...";
    try {
      const [lib, report] = await invoke("scan_installed_platforms");
      state.library = lib;
      renderAll();
      toast(
        `Scan complete: +${report.added} new (Steam ${report.steamFound}, Epic ${report.epicFound}, GOG ${report.gogFound}, itch ${report.itchFound}, VN ${report.vnFound}, EXE ${report.customFound})`
      );
    } catch (e) {
      toast(String(e), true);
    } finally {
      els.scanBtn.disabled = false;
      els.scanBtn.textContent = "Scan PC";
    }
  }

  // Metadata Matcher Modal
  function openMetadataModal(game) {
    state.metaTargetGameId = game.id;
    state.metaSource = game.platform === "vn" ? "vndb" : "steam";
    syncMetaSourceButtons();
    els.metaModalSub.textContent = `Pulling artwork & info for "${game.title}"`;
    els.metaSearchInput.value = game.title;
    els.metadataModal.classList.remove("hidden");
    runMetadataSearch();
  }

  function syncMetaSourceButtons() {
    els.metaSrcSteam.classList.toggle("active", state.metaSource === "steam");
    els.metaSrcVndb.classList.toggle("active", state.metaSource === "vndb");
  }

  async function runMetadataSearch() {
    const q = els.metaSearchInput.value.trim();
    if (!q) return;
    els.metaResults.innerHTML = `<div class="empty-hint">Searching ${state.metaSource === "vndb" ? "VNDB" : "Steam Store"}...</div>`;
    try {
      const items = await invoke("search_metadata", { source: state.metaSource, query: q });
      if (!items.length) {
        els.metaResults.innerHTML = `<div class="empty-hint">No matches found. Try shortening the title or switching between Steam Store and VNDB!</div>`;
        return;
      }
      els.metaResults.innerHTML = items
        .map(
          (it) => `
          <div class="meta-item">
            <img src="${esc(it.thumbnailUrl)}" onerror="this.style.visibility='hidden'" />
            <div class="meta-item-info">
              <div class="meta-item-title">${esc(it.title)}</div>
              <div class="meta-item-sub">${esc(it.subtitle)}</div>
            </div>
            <button class="btn btn-play btn-sm apply-meta-btn" data-src="${esc(it.source)}" data-ext="${esc(it.externalId)}">
              Apply
            </button>
          </div>
        `
        )
        .join("");

      els.metaResults.querySelectorAll(".apply-meta-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          btn.textContent = "Applying...";
          try {
            if (btn.dataset.src === "vndb") {
              state.library = await invoke("apply_vndb_metadata", {
                gameId: state.metaTargetGameId,
                vndbId: btn.dataset.ext,
              });
            } else {
              state.library = await invoke("apply_steam_metadata", {
                gameId: state.metaTargetGameId,
                appid: Number(btn.dataset.ext),
              });
            }
            els.metadataModal.classList.add("hidden");
            renderAll();
            toast("Artwork and store info applied!");
          } catch (e) {
            toast(String(e), true);
            btn.disabled = false;
            btn.textContent = "Apply";
          }
        });
      });
    } catch (e) {
      els.metaResults.innerHTML = `<div class="empty-hint">${esc(String(e))}</div>`;
    }
  }

  // Add / Edit Game Modal
  function openGameModal(game) {
    els.gameModalTitle.textContent = game ? `Edit ${game.title}` : "Add Game";
    els.editGameId.value = game ? game.id : "";
    els.fieldTitle.value = game ? game.title : "";
    els.fieldPlatform.value = game ? game.platform : "exe";
    els.fieldSteamAppId.value = game && game.steamAppid ? String(game.steamAppid) : "";
    els.fieldTarget.value = game ? game.launchTarget : "";
    els.fieldWorkDir.value = game ? game.workingDir || game.installDir || "" : "";
    els.fieldArgs.value = game ? game.launchArgs || "" : "";
    els.fieldLocaleEmulator.checked = Boolean(game && game.useLocaleEmulator);
    els.fieldCoverUrl.value = game ? game.coverUrl || "" : "";
    els.fieldHeroUrl.value = game ? game.heroUrl || "" : "";
    els.gameModal.classList.remove("hidden");
  }

  // Settings Modal
  function openSettingsModal() {
    const s = state.library.settings;
    els.setSteamPath.value = s.steamPath || "";
    els.setLePath.value = s.localeEmulatorPath || "";
    state.draftVnFolders = [...(s.vnFolders || [])];
    state.draftCustomFolders = [...(s.customGameFolders || [])];
    renderFolderLists();
    els.settingsModal.classList.remove("hidden");
  }

  function renderFolderLists() {
    const renderList = (container, arr, onRemove) => {
      if (!arr.length) {
        container.innerHTML = `<div style="font-size:12px;color:#6c8299;">None configured</div>`;
        return;
      }
      container.innerHTML = arr
        .map(
          (p, i) => `
          <div class="folder-chip">
            <span>${esc(p)}</span>
            <button type="button" class="btn btn-glass btn-sm" data-idx="${i}">&times;</button>
          </div>
        `
        )
        .join("");
      container.querySelectorAll("button").forEach((b) => {
        b.addEventListener("click", () => {
          onRemove(Number(b.dataset.idx));
          renderFolderLists();
        });
      });
    };
    renderList(els.vnFoldersList, state.draftVnFolders, (i) => state.draftVnFolders.splice(i, 1));
    renderList(els.customFoldersList, state.draftCustomFolders, (i) => state.draftCustomFolders.splice(i, 1));
  }

  // Wire up events
  els.viewDetailBtn.addEventListener("click", () => {
    state.view = "detail";
    syncViewButtons();
    renderAll();
  });
  els.viewGridBtn.addEventListener("click", () => {
    state.view = "grid";
    syncViewButtons();
    renderAll();
  });
  els.scanBtn.addEventListener("click", runFullScan);
  els.addGameBtn.addEventListener("click", () => openGameModal(null));
  els.settingsBtn.addEventListener("click", openSettingsModal);

  els.searchInput.addEventListener("input", () => {
    state.search = els.searchInput.value;
    renderAll();
  });

  els.filterPills.querySelectorAll(".pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.filter = pill.dataset.filter;
      els.filterPills.querySelectorAll(".pill").forEach((p) => p.classList.toggle("active", p === pill));
      renderAll();
    });
  });

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.close)?.classList.add("hidden");
    });
  });

  els.metaSrcSteam.addEventListener("click", () => {
    state.metaSource = "steam";
    syncMetaSourceButtons();
    runMetadataSearch();
  });
  els.metaSrcVndb.addEventListener("click", () => {
    state.metaSource = "vndb";
    syncMetaSourceButtons();
    runMetadataSearch();
  });
  els.metaSearchBtn.addEventListener("click", runMetadataSearch);
  els.metaSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runMetadataSearch();
    }
  });

  els.browseExeBtn.addEventListener("click", async () => {
    const file = await invoke("pick_exe_file");
    if (file) {
      els.fieldTarget.value = file;
      if (!els.fieldTitle.value.trim()) {
        const parts = file.split(/[\\/]/);
        const name = (parts[parts.length - 1] || "").replace(/\.[^.]+$/, "");
        els.fieldTitle.value = name;
      }
    }
  });

  els.browseWorkDirBtn.addEventListener("click", async () => {
    const dir = await invoke("pick_folder");
    if (dir) els.fieldWorkDir.value = dir;
  });

  els.browseSteamBtn.addEventListener("click", async () => {
    const dir = await invoke("pick_folder");
    if (dir) els.setSteamPath.value = dir;
  });

  els.browseLeBtn.addEventListener("click", async () => {
    const file = await invoke("pick_exe_file");
    if (file) els.setLePath.value = file;
  });

  els.addVnFolderBtn.addEventListener("click", async () => {
    const dir = await invoke("pick_folder");
    if (dir && !state.draftVnFolders.includes(dir)) {
      state.draftVnFolders.push(dir);
      renderFolderLists();
    }
  });

  els.addCustomFolderBtn.addEventListener("click", async () => {
    const dir = await invoke("pick_folder");
    if (dir && !state.draftCustomFolders.includes(dir)) {
      state.draftCustomFolders.push(dir);
      renderFolderLists();
    }
  });

  els.gameForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const existing = state.library.games.find((g) => g.id === els.editGameId.value);
    const appidVal = els.fieldSteamAppId.value.trim();
    const payload = {
      id: existing ? existing.id : "",
      title: els.fieldTitle.value.trim(),
      platform: els.fieldPlatform.value,
      launchTarget: els.fieldTarget.value.trim(),
      installDir: els.fieldWorkDir.value.trim() || (existing?.installDir ?? ""),
      workingDir: els.fieldWorkDir.value.trim(),
      launchArgs: els.fieldArgs.value.trim(),
      useLocaleEmulator: els.fieldLocaleEmulator.checked,
      steamAppid: appidVal ? Number(appidVal) : null,
      vndbId: existing?.vndbId ?? null,
      description: existing?.description ?? "",
      developer: existing?.developer ?? "",
      publisher: existing?.publisher ?? "",
      releaseDate: existing?.releaseDate ?? "",
      genres: existing?.genres ?? [],
      coverUrl: els.fieldCoverUrl.value.trim(),
      heroUrl: els.fieldHeroUrl.value.trim(),
      logoUrl: existing?.logoUrl ?? "",
      headerUrl: existing?.headerUrl ?? "",
      screenshots: existing?.screenshots ?? [],
      playtimeSeconds: existing?.playtimeSeconds ?? 0,
      lastPlayed: existing?.lastPlayed ?? null,
      favorite: existing?.favorite ?? false,
      collections: existing?.collections ?? [],
      notes: existing?.notes ?? "",
      installed: true,
    };
    try {
      state.library = await invoke("add_or_update_game", { game: payload });
      const saved = state.library.games.find((g) => g.title === payload.title && g.launchTarget === payload.launchTarget);
      if (saved) state.selectedId = saved.id;
      els.gameModal.classList.add("hidden");
      renderAll();
      toast(existing ? "Game updated" : "Game added! Click 'Pull Steam / VNDB Info' to fetch artwork.");
    } catch (err) {
      toast(String(err), true);
    }
  });

  els.settingsForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const settings = {
      steamPath: els.setSteamPath.value.trim(),
      localeEmulatorPath: els.setLePath.value.trim(),
      steamgriddbApiKey: state.library.settings.steamgriddbApiKey || "",
      vnFolders: state.draftVnFolders,
      customGameFolders: state.draftCustomFolders,
    };
    try {
      state.library = await invoke("save_settings", { settings });
      els.settingsModal.classList.add("hidden");
      toast("Settings saved! Click Scan PC to refresh.");
    } catch (err) {
      toast(String(err), true);
    }
  });

  // Live playtime update when a launched game exits
  listen("game-session-ended", async (event) => {
    const payload = event.payload;
    state.runningIds.delete(payload.gameId);
    state.library = await invoke("get_library");
    renderAll();
    if (payload.addedSeconds >= 60) {
      toast(`Session ended (+${formatPlaytime(payload.addedSeconds)})`);
    }
  });

  // Boot
  (async () => {
    try {
      state.library = await invoke("get_library");
      renderAll();
    } catch (e) {
      toast(`Failed to load library: ${e}`, true);
    }
  })();
})();
