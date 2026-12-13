import {
  renderBoard,
  renderMiniBoard,
  renderNextPair,
  renderNuisanceTray,
  renderMascotSvg,
  ParticleSystem,
  PALETTE,
  COLS,
} from "./renderer.js";
import { generatePptQueue, PptPieceController } from "./puyo-input.js";
import { sound } from "./audio.js";

const invoke = (cmd, args = {}) => {
  if (window.__TAURI__?.core?.invoke) {
    return window.__TAURI__.core.invoke(cmd, args);
  }
  return Promise.reject(new Error("Tauri backend unavailable"));
};

const SKILL_META = {
  planning_ahead: { short: "Planning Ahead", icon: "🔭", color: "#45a2ff" },
  gtr_foundation: { short: "GTR Foundation", icon: "🏰", color: "#ff5778" },
  transitions: { short: "Corner Turns", icon: "🌈", color: "#ffd23f" },
  key_puyos: { short: "Key Puyos", icon: "🔑", color: "#b47cff" },
  stalling: { short: "Quick Stalls", icon: "⚡", color: "#2cd488" },
  counter_vs_accept: { short: "Counter vs Eat", icon: "🛡️", color: "#ff9442" },
};

function dojoRank(avgPct) {
  if (avgPct >= 88) return "Tsu Legend";
  if (avgPct >= 72) return "Midgame Ace";
  if (avgPct >= 56) return "Key Master";
  if (avgPct >= 40) return "GTR Stylist";
  if (avgPct >= 26) return "Chain Spark";
  return "Puyo Sprout";
}

const KEY_PRESETS = {
  arrows: {
    preset: "arrows",
    move_left: "ArrowLeft",
    move_right: "ArrowRight",
    soft_drop: "ArrowDown",
    hard_drop: "Space",
    rotate_ccw: "KeyZ",
    rotate_cw: "KeyX",
    preview_chain: "Tab",
    undo_move: "KeyU",
  },
  asd: {
    preset: "asd",
    move_left: "KeyA",
    move_right: "KeyD",
    soft_drop: "KeyS",
    hard_drop: "Space",
    rotate_ccw: "KeyJ",
    rotate_cw: "KeyK",
    preview_chain: "Tab",
    undo_move: "KeyU",
  },
};

const KEYBIND_FIELDS = [
  { key: "move_left", label: "Move Left" },
  { key: "move_right", label: "Move Right" },
  { key: "soft_drop", label: "Soft Drop (Classic Puyo Feel)" },
  { key: "rotate_ccw", label: "Spin Left (CCW)" },
  { key: "rotate_cw", label: "Spin Right (CW)" },
  { key: "hard_drop", label: "Hard Drop (Optional Toggle)" },
  { key: "preview_chain", label: "Test Pop Chain Preview" },
  { key: "undo_move", label: "Undo / Rewind Move" },
];

function prettyKey(code) {
  if (!code) return "?";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  const map = {
    ArrowLeft: "← Left",
    ArrowRight: "→ Right",
    ArrowDown: "↓ Down",
    ArrowUp: "↑ Up",
    Space: "Space",
    Tab: "Tab",
    ShiftLeft: "L-Shift",
    ShiftRight: "R-Shift",
    ControlLeft: "L-Ctrl",
  };
  return map[code] || code;
}

const app = {
  profile: null,
  recommendedSkill: "planning_ahead",
  tracks: [],
  drills: [],
  selectedTrackKey: "planning_ahead",
  currentView: "hub",

  arenaMode: "practice",
  activeDrill: null,
  activeMistake: null,
  coachGoal: "balanced_gtr",

  board: new Array(84).fill(0),
  queue: [],
  diagnosis: null,
  score: 0,
  totalChigiri: 0,
  totalChainsFired: 0,
  maxSingleChain: 0,
  totalNuisanceFired: 0,
  totalGarbageCleared: 0,
  movesPlayed: 0,
  allClearPending: false,
  incomingGarbage: 0,
  elapsedSecs: 0,
  matchTimerMs: 0,

  opponentBoard: new Array(84).fill(0),
  opponentQueue: [],
  opponentIncoming: 0,
  opponentDiagnosis: null,
  opponentIntent: "Watching your stack...",
  aiStyle: "harasser",
  aiTurnTimerMs: 0,
  sparringPaused: false,

  hintGhost: null,
  lastReview: null,
  lastTacticalAnalysis: null,
  animatingChain: false,
  previewMode: false,
  flashSet: null,
  history: [],

  // Arcade juice state
  particles: new ParticleSystem(),
  lastBounceMs: 0,
  mascotMood: "happy",

  listeningKeyField: null,
  lastFrameMs: performance.now(),
};

const dom = {
  navTabs: document.querySelectorAll(".nav-tab"),
  views: document.querySelectorAll(".view"),
  mistakeCountPill: document.getElementById("mistake-count-pill"),
  overallMasteryVal: document.getElementById("overall-mastery-val"),
  quickHardDropBtn: document.getElementById("quick-harddrop-toggle"),
  quickHardDropLabel: document.getElementById("quick-harddrop-label"),

  // Hub
  hubMascotStage: document.getElementById("hub-mascot-stage"),
  hubRankRibbon: document.getElementById("hub-rank-ribbon"),
  hubRecTitle: document.getElementById("hub-rec-title"),
  hubRecDesc: document.getElementById("hub-rec-desc"),
  hubSkillGrid: document.getElementById("hub-skill-grid"),
  statDrillsDone: document.getElementById("stat-drills-done"),
  statMovesCoached: document.getElementById("stat-moves-coached"),
  statBestChain: document.getElementById("stat-best-chain"),
  statOpenMistakes: document.getElementById("stat-open-mistakes"),

  // Curriculum
  currTrackList: document.getElementById("curriculum-track-list"),
  currTrackEyebrow: document.getElementById("curr-track-eyebrow"),
  currTrackTitle: document.getElementById("curr-track-title"),
  currTrackSub: document.getElementById("curr-track-sub"),
  currTrackMastery: document.getElementById("curr-track-mastery"),
  currConceptList: document.getElementById("curr-concept-list"),
  currDrillCards: document.getElementById("curr-drill-cards"),

  // Arena
  arenaGrid: document.getElementById("arena-grid"),
  playfieldFrame: document.getElementById("playfield-frame"),
  arenaModeBadge: document.getElementById("arena-mode-badge"),
  playerNuisanceTray: document.getElementById("player-nuisance-tray"),
  playerCanvas: document.getElementById("player-canvas"),
  next1Canvas: document.getElementById("next1-canvas"),
  next2Canvas: document.getElementById("next2-canvas"),
  playerChainCallout: document.getElementById("player-chain-callout"),
  boardStatusBanner: document.getElementById("board-status-banner"),
  bannerMascot: document.getElementById("banner-mascot"),
  bannerTitle: document.getElementById("banner-title"),
  bannerDesc: document.getElementById("banner-desc"),
  bannerActions: document.getElementById("banner-actions"),
  arenaKeyStrip: document.getElementById("arena-key-strip"),

  telePotential: document.getElementById("tele-potential"),
  teleTrigger: document.getElementById("tele-trigger"),
  teleGtr: document.getElementById("tele-gtr"),
  teleScore: document.getElementById("tele-score"),
  teleChigiri: document.getElementById("tele-chigiri"),
  teleMargin: document.getElementById("tele-margin"),

  btnHint: document.getElementById("btn-hint"),
  btnPreviewChain: document.getElementById("btn-preview-chain"),
  btnUndo: document.getElementById("btn-undo"),
  btnAnalyzeTactics: document.getElementById("btn-analyze-tactics"),
  btnRestart: document.getElementById("btn-restart"),

  // Opponent
  opponentColumn: document.getElementById("opponent-column"),
  oppTitleBadge: document.getElementById("opp-title-badge"),
  oppNuisanceTray: document.getElementById("opp-nuisance-tray"),
  opponentCanvas: document.getElementById("opponent-canvas"),
  oppIntentText: document.getElementById("opp-intent-text"),
  oppThreatText: document.getElementById("opp-threat-text"),
  sparringControls: document.getElementById("sparring-controls"),
  aiStyleSelect: document.getElementById("ai-style-select"),
  btnPauseMatch: document.getElementById("btn-pause-match"),

  // Coach Panel
  arenaMascotAvatar: document.getElementById("arena-mascot-avatar"),
  coachCardEyebrow: document.getElementById("coach-card-eyebrow"),
  practiceGoalSelect: document.getElementById("practice-goal-select"),
  coachTitle: document.getElementById("coach-title"),
  coachObjective: document.getElementById("coach-objective"),
  coachWhyBox: document.getElementById("coach-why-box"),
  coachHintBox: document.getElementById("coach-hint-box"),
  reviewGradePill: document.getElementById("review-grade-pill"),
  reviewTagsRow: document.getElementById("review-tags-row"),
  reviewFeedback: document.getElementById("review-feedback"),
  reviewActions: document.getElementById("review-actions"),
  btnShowBetter: document.getElementById("btn-show-better"),
  btnRewind2: document.getElementById("btn-rewind-2"),
  diagDangerPill: document.getElementById("diag-danger-pill"),
  diagTipsList: document.getElementById("diag-tips-list"),
  chkGtrOverlay: document.getElementById("chk-gtr-overlay"),
  chkKeyBadges: document.getElementById("chk-key-badges"),
  chkColorblind: document.getElementById("chk-colorblind"),

  // Mistake Lab
  mistakeLabGrid: document.getElementById("mistake-lab-grid"),

  // Settings
  keybindList: document.getElementById("keybind-list"),
  setHardDrop: document.getElementById("set-hard-drop"),
  setDas: document.getElementById("set-das"),
  valDas: document.getElementById("val-das"),
  setArr: document.getElementById("set-arr"),
  valArr: document.getElementById("val-arr"),
  setColorblind: document.getElementById("set-colorblind"),
  setSound: document.getElementById("set-sound"),

  // Tactics Modal
  tacticsModal: document.getElementById("tactics-modal"),
  tacticsHeadline: document.getElementById("tactics-headline"),
  tacticsSummaryBar: document.getElementById("tactics-summary-bar"),
  tacticsExplanation: document.getElementById("tactics-explanation"),
  tacticsBranches: document.getElementById("tactics-branches"),
  tacticsCloseBtn: document.getElementById("tactics-close-btn"),
  tacticsApplyGhostBtn: document.getElementById("tactics-apply-ghost-btn"),
};

const controller = new PptPieceController(
  () => app.board,
  () => app.profile?.keybinds || KEY_PRESETS.arrows,
  (placement) => handlePieceLocked(placement)
);

function setMascotMood(mood) {
  app.mascotMood = mood;
  if (dom.arenaMascotAvatar) {
    dom.arenaMascotAvatar.innerHTML = renderMascotSvg(mood, 56);
  }
}

function activePair() {
  return app.queue[0] || null;
}

function showView(viewId) {
  app.currentView = viewId;
  for (const v of dom.views) {
    v.classList.toggle("active", v.id === `view-${viewId}`);
  }
  for (const tab of dom.navTabs) {
    const t = tab.dataset.view;
    const match =
      (viewId === "arena" && (t === "arena" && app.arenaMode !== "sparring")) ||
      (viewId === "arena" && t === "sparring" && app.arenaMode === "sparring") ||
      t === viewId;
    tab.classList.toggle("active", match);
  }
  controller.active =
    viewId === "arena" &&
    !app.animatingChain &&
    !app.previewMode &&
    !app.sparringPaused &&
    dom.boardStatusBanner.classList.contains("hidden");
  if (viewId !== "arena") {
    controller.clearInput();
  }
}

function updateTopbarAndStats() {
  if (!app.profile) return;
  const kb = app.profile.keybinds;
  sound.enabled = kb.sound_enabled;

  dom.quickHardDropLabel.textContent = kb.hard_drop_enabled ? "ON" : "OFF";
  dom.quickHardDropBtn.classList.toggle("on", kb.hard_drop_enabled);

  const skillEntries = Object.values(app.profile.skills || {});
  const avg = skillEntries.length
    ? Math.round(skillEntries.reduce((s, x) => s + x.mastery, 0) / skillEntries.length)
    : 20;
  const rank = dojoRank(avg);
  dom.overallMasteryVal.textContent = rank;
  if (dom.hubRankRibbon) {
    dom.hubRankRibbon.textContent = `${rank} · ${avg}%`;
  }

  const openMistakes = (app.profile.personal_mistakes || []).filter((m) => !m.resolved).length;
  dom.mistakeCountPill.textContent = String(openMistakes);
  dom.mistakeCountPill.classList.toggle("zero", openMistakes === 0);

  dom.statDrillsDone.textContent = `${(app.profile.completed_drills || []).length} / ${app.drills.length}`;
  dom.statMovesCoached.textContent = String(app.profile.total_moves_coached || 0);
  dom.statBestChain.textContent = `${app.profile.best_chain_ever || 0} ch`;
  dom.statOpenMistakes.textContent = String(openMistakes);

  dom.chkGtrOverlay.checked = kb.show_gtr_overlay;
  dom.chkKeyBadges.checked = kb.show_key_badges;
  dom.chkColorblind.checked = kb.colorblind_shapes;

  renderKeyStrip();
}

function renderKeyStrip() {
  const kb = app.profile?.keybinds;
  if (!kb) return;
  const hdText = kb.hard_drop_enabled
    ? `<span><kbd>${prettyKey(kb.hard_drop)}</kbd> Hard Drop</span>`
    : `<span style="opacity:0.6;"><kbd>${prettyKey(kb.hard_drop)}</kbd> Hard Drop OFF</span>`;
  dom.arenaKeyStrip.innerHTML = `
    <span><kbd>${prettyKey(kb.move_left)}</kbd>/<kbd>${prettyKey(kb.move_right)}</kbd> Move</span>
    <span><kbd>${prettyKey(kb.soft_drop)}</kbd> Soft Drop</span>
    <span><kbd>${prettyKey(kb.rotate_ccw)}</kbd>/<kbd>${prettyKey(kb.rotate_cw)}</kbd> Spin (2x Flip!)</span>
    ${hdText}
    <span><kbd>${prettyKey(kb.preview_chain)}</kbd> Test Pop</span>
    <span><kbd>${prettyKey(kb.undo_move)}</kbd> Undo</span>
  `;
}

function renderHub() {
  if (!app.profile) return;
  dom.hubMascotStage.innerHTML = renderMascotSvg("sparkle", 104);

  const recTrack = app.tracks.find((t) => t.key === app.recommendedSkill) || app.tracks[0];
  const openForRec = (app.profile.personal_mistakes || []).filter(
    (m) => !m.resolved && m.skill_key === app.recommendedSkill
  ).length;

  if (recTrack) {
    const meta = SKILL_META[recTrack.key] || { icon: "✨", short: recTrack.title };
    dom.hubRecTitle.textContent = `${meta.icon} Up Next: ${meta.short}!`;
    dom.hubRecDesc.textContent =
      openForRec > 0
        ? `Hey! You've got ${openForRec} fun rematch${openForRec > 1 ? "es" : ""} waiting in ${meta.short}. Want to jump in and nail it this time?`
        : `${recTrack.subtitle}! Ready for a quick bite-sized puzzle or a chill Free Play run?`;
  }

  dom.hubSkillGrid.innerHTML = "";
  for (const track of app.tracks) {
    const meta = SKILL_META[track.key] || { short: track.title, icon: "⭐", color: "#45a2ff" };
    const metric = app.profile.skills[track.key] || { mastery: 20, mistakes: 0 };
    const trackDrills = app.drills.filter((d) => d.skill_key === track.key);
    const doneCount = trackDrills.filter((d) => app.profile.completed_drills.includes(d.id)).length;
    const isRec = track.key === app.recommendedSkill;
    const stars = "★".repeat(doneCount) + "☆".repeat(Math.max(0, trackDrills.length - doneCount));

    const card = document.createElement("div");
    card.className = `skill-card${isRec ? " recommended" : ""}`;
    card.style.setProperty("--world-color", meta.color);
    card.innerHTML = `
      <div class="skill-card-top">
        <div class="world-icon" style="border-color:${meta.color}">${meta.icon}</div>
        <div class="world-stars">${stars}</div>
      </div>
      ${isRec ? `<span class="rec-chip">★ PLAY NEXT</span>` : ""}
      <h3>${meta.short}</h3>
      <div class="muted">${track.subtitle}</div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${Math.round(metric.mastery)}%;background:${meta.color}"></div>
      </div>
      <div class="skill-meta-row">
        <span>${doneCount} / ${trackDrills.length} cleared</span>
        <span>${Math.round(metric.mastery)}% skill</span>
      </div>
    `;
    card.addEventListener("click", () => {
      app.selectedTrackKey = track.key;
      renderCurriculum();
      showView("curriculum");
    });
    dom.hubSkillGrid.appendChild(card);
  }
}

function renderCurriculum() {
  if (!app.profile) return;
  const cb = app.profile.keybinds?.colorblind_shapes || false;

  dom.currTrackList.innerHTML = "";
  for (const track of app.tracks) {
    const meta = SKILL_META[track.key] || { short: track.title, icon: "⭐" };
    const trackDrills = app.drills.filter((d) => d.skill_key === track.key);
    const done = trackDrills.filter((d) => app.profile.completed_drills.includes(d.id)).length;
    const stars = "★".repeat(done) + "☆".repeat(Math.max(0, trackDrills.length - done));

    const btn = document.createElement("button");
    btn.className = `track-btn${track.key === app.selectedTrackKey ? " active" : ""}`;
    btn.innerHTML = `
      <span class="tb-icon">${meta.icon}</span>
      <div>
        <div class="tb-title">${meta.short}</div>
        <div class="tb-meta">${stars} · ${done}/${trackDrills.length} cleared</div>
      </div>
    `;
    btn.addEventListener("click", () => {
      app.selectedTrackKey = track.key;
      renderCurriculum();
    });
    dom.currTrackList.appendChild(btn);
  }

  const activeTrack = app.tracks.find((t) => t.key === app.selectedTrackKey) || app.tracks[0];
  if (!activeTrack) return;

  const meta = SKILL_META[activeTrack.key] || { short: activeTrack.title, icon: "⭐" };
  const drills = app.drills.filter((d) => d.skill_key === activeTrack.key);
  const doneCount = drills.filter((d) => app.profile.completed_drills.includes(d.id)).length;

  dom.currTrackEyebrow.textContent =
    activeTrack.key === app.recommendedSkill ? "★ RECOMMENDED WORLD" : "DOJO WORLD";
  dom.currTrackTitle.textContent = `${meta.icon} ${activeTrack.title}`;
  dom.currTrackSub.textContent = activeTrack.subtitle;
  dom.currTrackMastery.textContent = `${doneCount} / ${drills.length} ★`;

  dom.currConceptList.innerHTML = "";
  for (const pt of activeTrack.concept_points) {
    const li = document.createElement("li");
    li.textContent = pt;
    dom.currConceptList.appendChild(li);
  }

  dom.currDrillCards.innerHTML = "";
  for (const drill of drills) {
    const isDone = app.profile.completed_drills.includes(drill.id);
    const card = document.createElement("div");
    card.className = `drill-card${isDone ? " done" : ""}`;
    const diffStars = "★".repeat(drill.difficulty) + "☆".repeat(3 - drill.difficulty);

    card.innerHTML = `
      <div class="drill-badges">
        <span class="diff-badge">${diffStars} · ${drill.moves_required} move${drill.moves_required > 1 ? "s" : ""}</span>
        ${isDone ? `<span class="done-badge">★ CLEARED</span>` : ""}
      </div>
      <div class="drill-card-body">
        <canvas class="mini-board-canvas" width="72" height="108"></canvas>
        <div>
          <h4>${drill.title}</h4>
          <p>${drill.objective}</p>
        </div>
      </div>
      <button class="btn btn-primary btn-sm">▶ Play Challenge</button>
    `;
    renderMiniBoard(card.querySelector("canvas"), drill.board_cells, cb);
    card.querySelector("button").addEventListener("click", () => startDrill(drill));
    dom.currDrillCards.appendChild(card);
  }
}

function renderMistakeLab() {
  if (!app.profile) return;
  const cb = app.profile.keybinds?.colorblind_shapes || false;
  const list = app.profile.personal_mistakes || [];
  dom.mistakeLabGrid.innerHTML = "";

  if (list.length === 0) {
    dom.mistakeLabGrid.innerHTML = `
      <div class="empty-state">
        <div style="margin-bottom:10px;">${renderMascotSvg("happy", 82)}</div>
        <h3>Clean Slate So Far!</h3>
        <p>Play some <strong>Free Play</strong> or <strong>VS Battle</strong>! Anytime a sneaky misdrop happens, I will save the board 2 moves earlier right here for a fun rematch!</p>
      </div>
    `;
    return;
  }

  for (const pm of list) {
    const card = document.createElement("div");
    card.className = `mistake-card${pm.resolved ? " resolved" : ""}`;
    const meta = SKILL_META[pm.skill_key] || { short: pm.skill_key, icon: "💡" };
    card.innerHTML = `
      <div class="drill-badges">
        <span class="mistake-tag">${pm.tag_label}</span>
        ${pm.resolved ? `<span class="done-badge">★ FIXED!</span>` : `<span class="diff-badge">${meta.icon} ${meta.short}</span>`}
      </div>
      <div class="drill-card-body">
        <canvas class="mini-board-canvas" width="72" height="108"></canvas>
        <p>${pm.summary}</p>
      </div>
      <button class="btn btn-sm ${pm.resolved ? "btn-secondary" : "btn-gold"}">
        ${pm.resolved ? "↻ Replay Again" : "⚡ Rematch & Beat It!"}
      </button>
    `;
    renderMiniBoard(card.querySelector("canvas"), pm.board_cells, cb);
    card.querySelector("button").addEventListener("click", () => startMistakeReplay(pm));
    dom.mistakeLabGrid.appendChild(card);
  }
}

function renderSettings() {
  if (!app.profile) return;
  const kb = app.profile.keybinds;

  dom.setHardDrop.checked = kb.hard_drop_enabled;
  dom.setDas.value = String(kb.das_ms);
  dom.valDas.textContent = `${kb.das_ms} ms`;
  dom.setArr.value = String(kb.arr_ms);
  dom.valArr.textContent = `${kb.arr_ms} ms`;
  dom.setColorblind.checked = kb.colorblind_shapes;
  dom.setSound.checked = kb.sound_enabled;

  document.getElementById("preset-arrows-btn").className =
    `btn ${kb.preset === "arrows" ? "btn-primary" : "btn-secondary"}`;
  document.getElementById("preset-asd-btn").className =
    `btn ${kb.preset === "asd" ? "btn-primary" : "btn-secondary"}`;

  dom.keybindList.innerHTML = "";
  for (const field of KEYBIND_FIELDS) {
    const row = document.createElement("div");
    row.className = "keybind-row";
    const isListening = app.listeningKeyField === field.key;
    row.innerHTML = `
      <span>${field.label}</span>
      <button class="keybind-btn${isListening ? " listening" : ""}">
        ${isListening ? "Press any key..." : prettyKey(kb[field.key])}
      </button>
    `;
    row.querySelector("button").addEventListener("click", () => {
      app.listeningKeyField = isListening ? null : field.key;
      renderSettings();
    });
    dom.keybindList.appendChild(row);
  }
}

async function persistKeybinds() {
  if (!app.profile) return;
  try {
    app.profile = await invoke("save_keybinds", { keybinds: app.profile.keybinds });
  } catch (e) {
    console.warn("Could not save keybinds:", e);
  }
  updateTopbarAndStats();
  renderSettings();
}

function hideBanner() {
  dom.boardStatusBanner.classList.add("hidden");
  controller.active =
    app.currentView === "arena" &&
    !app.animatingChain &&
    !app.previewMode &&
    !app.sparringPaused;
}

function showBanner(type, title, desc, buttons) {
  controller.active = false;
  controller.clearInput();
  dom.bannerMascot.innerHTML = renderMascotSvg(type === "pass" ? "cheer" : "sweat", 80);
  dom.bannerTitle.textContent = title;
  dom.bannerTitle.className = `banner-title ${type}`;
  dom.bannerDesc.textContent = desc;
  dom.bannerActions.innerHTML = "";
  for (const b of buttons) {
    const el = document.createElement("button");
    el.className = `btn btn-sm ${b.cls || "btn-primary"}`;
    el.textContent = b.label;
    el.addEventListener("click", b.onClick);
    dom.bannerActions.appendChild(el);
  }
  dom.boardStatusBanner.classList.remove("hidden");
}

function resetCommonArenaCounters() {
  app.score = 0;
  app.totalChigiri = 0;
  app.totalChainsFired = 0;
  app.maxSingleChain = 0;
  app.totalNuisanceFired = 0;
  app.totalGarbageCleared = 0;
  app.movesPlayed = 0;
  app.allClearPending = false;
  app.elapsedSecs = 0;
  app.matchTimerMs = 0;
  app.hintGhost = null;
  app.lastReview = null;
  app.animatingChain = false;
  app.previewMode = false;
  app.flashSet = null;
  app.history = [];
  app.sparringPaused = false;
  hideBanner();

  setMascotMood("happy");
  dom.reviewGradePill.textContent = "READY!";
  dom.reviewGradePill.className = "grade-pill neutral";
  dom.reviewTagsRow.innerHTML = "";
  dom.reviewFeedback.textContent = "Drop your first pair whenever you're ready! Keep an eye on NEXT and THEN!";
  dom.reviewActions.classList.add("hidden");
  dom.coachHintBox.classList.add("hidden");
}

async function refreshDiagnosis() {
  try {
    app.diagnosis = await invoke("diagnose_board_state", {
      boardCells: app.board,
      elapsedSecs: app.elapsedSecs,
    });
    if (
      app.arenaMode === "sparring" ||
      (app.activeDrill && app.activeDrill.opponent_cells.some((c) => c !== 0))
    ) {
      app.opponentDiagnosis = await invoke("diagnose_board_state", {
        boardCells: app.opponentBoard,
        elapsedSecs: app.elapsedSecs,
      });
    } else {
      app.opponentDiagnosis = null;
    }
  } catch (e) {
    console.warn("Diagnosis failed:", e);
  }
  updateArenaTelemetry();
}

function updateArenaTelemetry() {
  const diag = app.diagnosis;
  const pot = diag?.best_trigger?.chains || 0;
  dom.telePotential.textContent = pot > 0 ? `${pot} ch!` : "0 ch";
  if (diag?.best_trigger) {
    const pal = PALETTE[diag.best_trigger.color];
    dom.teleTrigger.textContent = `${pal?.name || "?"} C${diag.best_trigger.col + 1}`;
  } else {
    dom.teleTrigger.textContent = "Open";
  }
  dom.teleGtr.textContent = `${diag?.gtr?.core_matches || 0} / 7`;
  dom.teleScore.textContent = String(app.score);
  dom.teleChigiri.textContent = String(app.totalChigiri);
  const tp =
    app.elapsedSecs < 96
      ? 70
      : Math.max(4, Math.round(70 * Math.pow(0.75, Math.floor((app.elapsedSecs - 96) / 16) + 1)));
  dom.teleMargin.textContent = `${tp} pt`;

  // Playful rim glow on board when a big chain is armed or when Col 3 is high!
  const dl = diag?.danger_level || 0;
  dom.playfieldFrame.classList.toggle("danger-glow", dl >= 2);
  dom.playfieldFrame.classList.toggle("chain-armed", dl < 2 && pot >= 4);

  renderNuisanceTray(dom.playerNuisanceTray, app.incomingGarbage);
  renderNuisanceTray(dom.oppNuisanceTray, app.opponentIncoming);

  if (diag) {
    dom.diagDangerPill.textContent = dl >= 2 ? "WATCH OUT!" : dl === 1 ? "CAREFUL" : "CHILL";
    dom.diagDangerPill.className = `danger-pill ${dl >= 2 ? "danger" : dl === 1 ? "caution" : "safe"}`;
    dom.diagTipsList.innerHTML = "";
    for (const tip of (diag.live_tips || []).slice(0, 3)) {
      const div = document.createElement("div");
      div.className = "diag-item";
      div.textContent = tip;
      dom.diagTipsList.appendChild(div);
    }
  }

  if (app.opponentDiagnosis) {
    const oppPot = app.opponentDiagnosis.best_trigger?.chains || 0;
    const oppNuis = app.opponentDiagnosis.best_trigger?.nuisance || 0;
    dom.oppIntentText.textContent = app.opponentIntent;
    dom.oppThreatText.textContent = `Ready: ${oppPot} ch (${oppNuis} garbage)`;
  }

  const cb = app.profile?.keybinds?.colorblind_shapes || false;
  renderNextPair(dom.next1Canvas, app.queue[1], cb);
  renderNextPair(dom.next2Canvas, app.queue[2], cb);
}

function configureArenaLayout({ showOpponent, showSparringControls, showTacticsBtn, showGoalPicker }) {
  dom.opponentColumn.classList.toggle("hidden", !showOpponent);
  dom.arenaGrid.classList.toggle("with-opponent", showOpponent);
  dom.sparringControls.classList.toggle("hidden", !showSparringControls);
  dom.btnAnalyzeTactics.classList.toggle("hidden", !showTacticsBtn);
  dom.practiceGoalSelect.classList.toggle("hidden", !showGoalPicker);
}

async function startPractice() {
  app.arenaMode = "practice";
  app.activeDrill = null;
  app.activeMistake = null;
  resetCommonArenaCounters();

  app.board = new Array(84).fill(0);
  app.opponentBoard = new Array(84).fill(0);
  app.incomingGarbage = 0;
  app.opponentIncoming = 0;
  app.queue = generatePptQueue(96);
  controller.spawn(app.queue[0]);

  dom.arenaModeBadge.textContent = "✨ FREE PLAY DOJO";
  dom.coachCardEyebrow.textContent = "CHILL SANDBOX";
  dom.coachTitle.textContent = "Stack, Chain & Have Fun!";
  dom.coachObjective.textContent =
    "Build GTR, corner turns, and tails at your own pace. Hit Tab anytime to watch your chain pop in slow motion!";
  dom.coachWhyBox.classList.add("hidden");

  configureArenaLayout({
    showOpponent: false,
    showSparringControls: false,
    showTacticsBtn: false,
    showGoalPicker: true,
  });

  showView("arena");
  await refreshDiagnosis();
}

async function startDrill(drill) {
  app.arenaMode = "drill";
  app.activeDrill = drill;
  app.activeMistake = null;
  app.coachGoal = drill.goal;
  resetCommonArenaCounters();

  app.board = [...drill.board_cells];
  app.opponentBoard = [...drill.opponent_cells];
  app.incomingGarbage = drill.incoming_garbage || 0;
  app.opponentIncoming = 0;
  app.queue = drill.queue.map((p) => ({ axis: p.axis, child: p.child }));
  controller.spawn(app.queue[0]);

  const hasOpp = drill.opponent_cells.some((c) => c !== 0) || drill.incoming_garbage > 0;
  app.opponentIntent =
    drill.incoming_garbage > 0
      ? `Incoming ${drill.incoming_garbage} garbage (${(drill.incoming_garbage / 6).toFixed(1)} rows)!`
      : "Rival's board";

  const meta = SKILL_META[drill.skill_key] || { short: "Lesson", icon: "★" };
  dom.arenaModeBadge.textContent = `${meta.icon} ${meta.short.toUpperCase()}`;
  dom.oppTitleBadge.textContent = "RIVAL BOARD";
  dom.coachCardEyebrow.textContent = `PUZZLE MISSION (${drill.moves_required} MOVE${drill.moves_required > 1 ? "S" : ""})`;
  dom.coachTitle.textContent = drill.title;
  dom.coachObjective.textContent = drill.objective;
  dom.coachWhyBox.textContent = `💡 Pro Secret: ${drill.why_it_matters}`;
  dom.coachWhyBox.classList.remove("hidden");
  dom.reviewFeedback.textContent = `Let's solve "${drill.title}"! Take your time and peek at Show Hint anytime!`;
  setMascotMood("thinking");

  configureArenaLayout({
    showOpponent: hasOpp,
    showSparringControls: false,
    showTacticsBtn: drill.incoming_garbage > 0,
    showGoalPicker: false,
  });

  showView("arena");
  await refreshDiagnosis();
}

async function startMistakeReplay(pm) {
  app.arenaMode = "mistake";
  app.activeDrill = null;
  app.activeMistake = pm;
  app.coachGoal = "balanced_gtr";
  resetCommonArenaCounters();

  app.board = [...pm.board_cells];
  app.opponentBoard = new Array(84).fill(0);
  app.incomingGarbage = pm.incoming_garbage || 0;
  app.opponentIncoming = 0;
  app.queue = [...pm.queue.map((p) => ({ axis: p.axis, child: p.child })), ...generatePptQueue(12)];
  controller.spawn(app.queue[0]);

  dom.arenaModeBadge.textContent = "💡 REMATCH LAB";
  dom.coachCardEyebrow.textContent = `TIME REWIND · ${pm.tag_label.toUpperCase()}`;
  dom.coachTitle.textContent = "Beat Your Old Move!";
  dom.coachObjective.textContent =
    "We jumped back 2 moves before that earlier oopsie! Land a clean Good or Brilliant placement here to clear this rematch!";
  dom.coachWhyBox.textContent = `What happened last time: ${pm.summary}`;
  dom.coachWhyBox.classList.remove("hidden");
  setMascotMood("thinking");

  configureArenaLayout({
    showOpponent: false,
    showSparringControls: false,
    showTacticsBtn: pm.incoming_garbage > 0,
    showGoalPicker: false,
  });

  showView("arena");
  await refreshDiagnosis();
}

async function startSparring() {
  app.arenaMode = "sparring";
  app.activeDrill = null;
  app.activeMistake = null;
  app.coachGoal = "balanced_gtr";
  resetCommonArenaCounters();

  const sharedBag = generatePptQueue(120);
  app.board = new Array(84).fill(0);
  app.opponentBoard = new Array(84).fill(0);
  app.queue = sharedBag.map((p) => ({ ...p }));
  app.opponentQueue = sharedBag.map((p) => ({ ...p }));
  app.incomingGarbage = 0;
  app.opponentIncoming = 0;
  app.aiTurnTimerMs = 0;
  app.opponentIntent = "Stacking up...";
  controller.spawn(app.queue[0]);

  dom.arenaModeBadge.textContent = "⚔ VS BATTLE";
  dom.oppTitleBadge.textContent = `RIVAL · ${app.aiStyle.replace("_", " ").toUpperCase()}`;
  dom.coachCardEyebrow.textContent = "LIVE MATCH BUDDY";
  dom.coachTitle.textContent = "Battle & Learn Midgame Timing!";
  dom.coachObjective.textContent =
    "Play live against your rival! Whenever garbage appears, smash 'Counter or Eat?' to freeze time and test all 4 choices!";
  dom.coachWhyBox.classList.add("hidden");
  dom.btnPauseMatch.textContent = "⏸ Pause";
  setMascotMood("sparkle");

  configureArenaLayout({
    showOpponent: true,
    showSparringControls: true,
    showTacticsBtn: true,
    showGoalPicker: true,
  });

  showView("arena");
  await refreshDiagnosis();
}

function pushSnapshot() {
  app.history.push({
    board: [...app.board],
    queue: app.queue.map((p) => ({ ...p })),
    score: app.score,
    totalChigiri: app.totalChigiri,
    totalChainsFired: app.totalChainsFired,
    maxSingleChain: app.maxSingleChain,
    totalNuisanceFired: app.totalNuisanceFired,
    totalGarbageCleared: app.totalGarbageCleared,
    movesPlayed: app.movesPlayed,
    incomingGarbage: app.incomingGarbage,
  });
  if (app.history.length > 14) app.history.shift();
}

async function rewindMoves(steps = 1) {
  if (app.animatingChain || app.history.length === 0) return;
  let snap = null;
  for (let i = 0; i < steps && app.history.length > 0; i++) {
    snap = app.history.pop();
  }
  if (!snap) return;
  hideBanner();
  app.board = [...snap.board];
  app.queue = snap.queue.map((p) => ({ ...p }));
  app.score = snap.score;
  app.totalChigiri = snap.totalChigiri;
  app.totalChainsFired = snap.totalChainsFired;
  app.maxSingleChain = snap.maxSingleChain;
  app.totalNuisanceFired = snap.totalNuisanceFired;
  app.totalGarbageCleared = snap.totalGarbageCleared;
  app.movesPlayed = snap.movesPlayed;
  app.incomingGarbage = snap.incomingGarbage;
  app.hintGhost = null;
  setMascotMood("happy");
  controller.spawn(app.queue[0]);
  await refreshDiagnosis();
}

function showCallout(text) {
  dom.playerChainCallout.textContent = text;
  dom.playerChainCallout.classList.add("show");
  setTimeout(() => dom.playerChainCallout.classList.remove("show"), 950);
}

function spawnParticlesForCleared(cells) {
  const S = dom.playerCanvas.width / COLS;
  for (const [x, y, color] of cells) {
    const cx = x * S + S * 0.5;
    const cy = (12 - y) * S + S * 0.5;
    app.particles.spawnBurst(cx, cy, color, 9);
  }
}

async function animateChainSteps(steps) {
  if (!steps || steps.length === 0) return;
  app.animatingChain = true;
  controller.active = false;

  for (const st of steps) {
    const fset = new Set();
    for (const [x, y] of st.cleared_cells) fset.add(`${x},${y}`);
    for (const [x, y] of st.cleared_garbage) fset.add(`${x},${y}`);
    app.flashSet = fset;
    sound.chainPop(st.step);
    if (st.step >= 3) setMascotMood("cheer");
    showCallout(st.step >= 4 ? `✨ ${st.step} CHAIN!! ✨` : `${st.step} CHAIN!`);
    await sleep(220);
    spawnParticlesForCleared(st.cleared_cells);
    app.flashSet = null;
    app.board = [...st.board_after];
    app.lastBounceMs = performance.now();
    await sleep(145);
  }

  app.animatingChain = false;
  controller.active =
    app.currentView === "arena" &&
    dom.boardStatusBanner.classList.contains("hidden") &&
    !app.sparringPaused;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function handlePieceLocked(placement) {
  const pair = app.queue[0];
  if (!pair) return;

  const boardBefore = [...app.board];
  const next1 = app.queue[1] || null;
  const next2 = app.queue[2] || null;
  const incomingBefore = app.incomingGarbage;

  pushSnapshot();
  app.hintGhost = null;
  app.lastBounceMs = performance.now();
  app.animatingChain = true;
  controller.active = false;

  let stepRes;
  try {
    stepRes = await invoke("apply_move_and_diagnose", {
      boardCells: boardBefore,
      pair,
      placement,
      elapsedSecs: app.elapsedSecs,
      allClearPending: app.allClearPending,
    });
  } catch (err) {
    console.error("Illegal move or engine error:", err);
    app.animatingChain = false;
    controller.spawn(pair);
    controller.active = true;
    return;
  }

  if (stepRes.chain.steps.length > 0) {
    await animateChainSteps(stepRes.chain.steps);
  }

  app.board = stepRes.board_after;
  app.diagnosis = stepRes.diagnosis;
  app.score += stepRes.chain.total_score;
  app.totalChigiri += stepRes.chigiri;
  app.totalChainsFired += stepRes.chain.chains;
  app.maxSingleChain = Math.max(app.maxSingleChain, stepRes.chain.chains);
  app.totalNuisanceFired += stepRes.chain.nuisance;
  app.totalGarbageCleared += stepRes.chain.total_cleared_garbage;
  app.movesPlayed += 1;
  app.allClearPending = stepRes.chain.all_clear
    ? true
    : stepRes.chain.chains > 0
      ? false
      : app.allClearPending;

  if (stepRes.chain.all_clear) {
    showCallout("🌟 ALL CLEAR! +2100");
    setMascotMood("cheer");
  } else if (stepRes.chain.chains >= 2) {
    showCallout(`${stepRes.chain.chains} CHAIN · +${stepRes.chain.nuisance}`);
  }

  app.queue.shift();
  if ((app.arenaMode === "practice" || app.arenaMode === "sparring") && app.queue.length < 10) {
    app.queue.push(...generatePptQueue(32));
  }

  let toppedOut = stepRes.topped_out;
  if (app.arenaMode === "sparring") {
    if (stepRes.chain.nuisance > 0) {
      if (app.incomingGarbage >= stepRes.chain.nuisance) {
        app.incomingGarbage -= stepRes.chain.nuisance;
      } else {
        const surplus = stepRes.chain.nuisance - app.incomingGarbage;
        app.incomingGarbage = 0;
        app.opponentIncoming += surplus;
      }
    } else if (app.incomingGarbage > 0 && !toppedOut) {
      try {
        const [afterG, dropped, gTopped] = await invoke("drop_nuisance_on_board", {
          boardCells: app.board,
          count: app.incomingGarbage,
          seed: Date.now(),
        });
        app.board = afterG;
        app.incomingGarbage = Math.max(0, app.incomingGarbage - dropped);
        toppedOut = toppedOut || gTopped;
        app.lastBounceMs = performance.now();
        sound.garbageDrop();
      } catch (e) {
        console.warn("Garbage drop failed:", e);
      }
    }
  }

  if (app.arenaMode === "practice" || app.arenaMode === "mistake" || app.arenaMode === "sparring") {
    const captureSnap = app.history.length >= 2 ? app.history[app.history.length - 2] : null;
    try {
      const reviewResp = await invoke("review_move_and_update_profile", {
        boardBefore,
        active: pair,
        playerPlacement: placement,
        next1,
        next2,
        goal: app.coachGoal,
        elapsedSecs: app.elapsedSecs,
        chainsFired: stepRes.chain.chains,
        captureBoard: captureSnap ? captureSnap.board : boardBefore,
        captureQueue: captureSnap
          ? captureSnap.queue
          : [pair, ...(next1 ? [next1] : []), ...(next2 ? [next2] : [])],
        incomingGarbage: incomingBefore,
        nowMs: Date.now(),
      });
      app.lastReview = reviewResp.review;
      app.profile = reviewResp.profile;
      app.recommendedSkill = reviewResp.recommended_skill;
      renderReviewCard(reviewResp.review);
      updateTopbarAndStats();

      if (
        app.arenaMode === "mistake" &&
        app.activeMistake &&
        (reviewResp.review.grade === "brilliant" || reviewResp.review.grade === "good")
      ) {
        const [newProf, newRec] = await invoke("resolve_personal_mistake", {
          mistakeId: app.activeMistake.id,
        });
        app.profile = newProf;
        app.recommendedSkill = newRec;
        updateTopbarAndStats();
        sound.passDrill();
        showBanner(
          "pass",
          "Rematch Crushed!! ✨",
          `That ${reviewResp.review.grade.toUpperCase()} drop completely beat your old line!`,
          [
            {
              label: "Back to Rematch Lab",
              cls: "btn-primary",
              onClick: () => {
                renderMistakeLab();
                showView("mistakes");
              },
            },
            { label: "Keep Stacking!", cls: "btn-mint", onClick: () => hideBanner() },
          ]
        );
      }
    } catch (e) {
      console.warn("Move review failed:", e);
    }
  }

  if (app.arenaMode === "drill" && app.activeDrill) {
    try {
      const [chk, newProf, newRec] = await invoke("check_drill", {
        drillId: app.activeDrill.id,
        skillKey: app.activeDrill.skill_key,
        boardAfter: app.board,
        movesPlayed: app.movesPlayed,
        totalChainsFired: app.totalChainsFired,
        maxSingleChain: app.maxSingleChain,
        totalNuisanceFired: app.totalNuisanceFired,
        totalGarbageCleared: app.totalGarbageCleared,
        totalChigiri: app.totalChigiri,
      });
      app.profile = newProf;
      app.recommendedSkill = newRec;
      updateTopbarAndStats();

      dom.reviewGradePill.textContent = chk.passed ? "★ CLEAR!" : chk.failed ? "OOPS!" : "NICE!";
      dom.reviewGradePill.className = `grade-pill ${chk.passed ? "good" : chk.failed ? "blunder" : "brilliant"}`;
      dom.reviewTagsRow.innerHTML = "";
      dom.reviewFeedback.textContent = chk.detail ? `${chk.message} ${chk.detail}` : chk.message;
      setMascotMood(chk.passed ? "cheer" : chk.failed ? "sweat" : "sparkle");

      if (chk.passed) {
        sound.passDrill();
        const nextDrill = findNextDrill(app.activeDrill.id);
        const btns = [
          ...(nextDrill
            ? [{ label: `▶ Next: ${nextDrill.title}`, cls: "btn-mint", onClick: () => startDrill(nextDrill) }]
            : []),
          { label: "↻ Replay", cls: "btn-secondary", onClick: () => startDrill(app.activeDrill) },
          {
            label: "Lessons",
            cls: "btn-ghost",
            onClick: () => {
              renderCurriculum();
              showView("curriculum");
            },
          },
        ];
        showBanner("pass", `★ ${chk.message}`, chk.detail, btns);
      } else if (chk.failed) {
        sound.blunder();
        showBanner("fail", chk.message, chk.detail, [
          { label: "↻ Try Again!", cls: "btn-primary", onClick: () => startDrill(app.activeDrill) },
          {
            label: "💡 Show Hint",
            cls: "btn-gold",
            onClick: () => {
              startDrill(app.activeDrill).then(() => showDrillHint());
            },
          },
        ]);
      }
    } catch (e) {
      console.warn("Drill check failed:", e);
    }
  } else if (toppedOut) {
    sound.blunder();
    setMascotMood("sweat");
    showBanner(
      "fail",
      app.arenaMode === "sparring" ? "Rival Took That Round!" : "Whoops, Topped Out!",
      "Column 3 hit the X! Jump back 2 moves to try a different escape or start fresh!",
      [
        { label: "↩ Rewind 2 Moves", cls: "btn-gold", onClick: () => rewindMoves(2) },
        { label: "↻ Fresh Board", cls: "btn-primary", onClick: () => restartCurrentArena() },
      ]
    );
  }

  app.animatingChain = false;
  if (dom.boardStatusBanner.classList.contains("hidden") && app.queue.length > 0) {
    controller.spawn(app.queue[0]);
    controller.active = app.currentView === "arena" && !app.sparringPaused;
  }
  await refreshDiagnosis();
}

function renderReviewCard(review) {
  const friendlyGrade = {
    brilliant: "✨ BRILLIANT!",
    good: "★ NICE DROP!",
    inaccuracy: "HMM...",
    mistake: "OOPSIE!",
    blunder: "WHOA!",
  };
  dom.reviewGradePill.textContent = friendlyGrade[review.grade] || review.grade.toUpperCase();
  dom.reviewGradePill.className = `grade-pill ${review.grade}`;

  if (review.grade === "brilliant") setMascotMood("cheer");
  else if (review.grade === "good") setMascotMood("sparkle");
  else if (review.grade === "inaccuracy") setMascotMood("thinking");
  else setMascotMood("sweat");

  dom.reviewTagsRow.innerHTML = "";
  for (const tag of review.mistake_tags || []) {
    const span = document.createElement("span");
    span.className = "mistake-tag";
    span.textContent = tag.replace(/_/g, " ");
    dom.reviewTagsRow.appendChild(span);
  }

  dom.reviewFeedback.textContent = review.feedback;
  const showActions =
    review.grade === "inaccuracy" || review.grade === "mistake" || review.grade === "blunder";
  dom.reviewActions.classList.toggle("hidden", !showActions);

  if (review.grade === "mistake" || review.grade === "blunder") {
    sound.blunder();
  }
}

function findNextDrill(currentId) {
  const idx = app.drills.findIndex((d) => d.id === currentId);
  if (idx >= 0 && idx + 1 < app.drills.length) {
    return app.drills[idx + 1];
  }
  return null;
}

async function showDrillHint() {
  setMascotMood("sparkle");
  if (app.arenaMode === "drill" && app.activeDrill) {
    dom.coachHintBox.textContent = `💡 Coach Hint: ${app.activeDrill.hint}`;
    dom.coachHintBox.classList.remove("hidden");
    const ideal = app.activeDrill.ideal_moves[app.movesPlayed];
    if (ideal) {
      app.hintGhost = ideal;
      return;
    }
  }
  const pair = activePair();
  if (!pair) return;
  try {
    const recs = await invoke("get_move_hint", {
      boardCells: app.board,
      active: pair,
      next1: app.queue[1] || null,
      next2: app.queue[2] || null,
      goal: app.coachGoal,
      elapsedSecs: app.elapsedSecs,
    });
    if (recs && recs.length > 0) {
      app.hintGhost = recs[0].placement;
      dom.coachHintBox.textContent = `💡 Try This: ${recs[0].reason}`;
      dom.coachHintBox.classList.remove("hidden");
    }
  } catch (e) {
    console.warn("Hint lookup failed:", e);
  }
}

async function previewLiveChain() {
  if (app.animatingChain || app.previewMode) return;
  const bt = app.diagnosis?.best_trigger;
  if (!bt) {
    showCallout("No fire spot yet!");
    return;
  }
  app.previewMode = true;
  controller.active = false;
  const savedBoard = [...app.board];
  setMascotMood("sparkle");

  try {
    const res = await invoke("preview_chain_trigger", {
      boardCells: savedBoard,
      col: bt.col,
      color: bt.color,
      elapsedSecs: app.elapsedSecs,
    });
    for (const st of res.steps) {
      const fset = new Set();
      for (const [x, y] of st.cleared_cells) fset.add(`${x},${y}`);
      app.flashSet = fset;
      sound.chainPop(st.step);
      showCallout(`✨ TEST: ${st.step} CHAIN!`);
      await sleep(310);
      spawnParticlesForCleared(st.cleared_cells);
      app.flashSet = null;
      app.board = [...st.board_after];
      app.lastBounceMs = performance.now();
      await sleep(170);
    }
    if (res.chains > 0) {
      showCallout(`${res.chains} CH · +${res.nuisance} GARBAGE!`);
      await sleep(460);
    }
  } catch (e) {
    console.warn("Preview failed:", e);
  }

  app.board = savedBoard;
  app.flashSet = null;
  app.previewMode = false;
  controller.active =
    app.currentView === "arena" &&
    dom.boardStatusBanner.classList.contains("hidden") &&
    !app.sparringPaused;
}

async function openTacticsAnalyzer() {
  const pair = activePair();
  if (!pair) return;

  const prevPaused = app.sparringPaused;
  app.sparringPaused = true;
  controller.active = false;
  dom.tacticsModal.classList.remove("hidden");
  dom.tacticsHeadline.textContent = "Freezing Time... Checking Your 4 Choices!";

  try {
    const analysis = await invoke("analyze_tactical_decision", {
      playerBoard: app.board,
      opponentBoard: app.opponentBoard,
      incomingGarbage: app.incomingGarbage,
      active: pair,
      next1: app.queue[1] || null,
      elapsedSecs: app.elapsedSecs,
    });
    app.lastTacticalAnalysis = analysis;

    dom.tacticsHeadline.textContent = analysis.headline;
    dom.tacticsExplanation.textContent = analysis.explanation;
    dom.tacticsSummaryBar.innerHTML = `
      <span class="tactics-chip">☁ Incoming: <strong>${analysis.incoming_garbage}</strong> (${analysis.incoming_rows.toFixed(1)} rows)</span>
      <span class="tactics-chip">🔥 Your Chain: <strong>${analysis.player_main_chains} ch</strong> (${analysis.player_main_nuisance} garbage)</span>
      <span class="tactics-chip">⚔ Rival Ready: <strong>${analysis.opponent_remaining_chains} ch</strong></span>
    `;

    dom.tacticsBranches.innerHTML = "";
    for (const br of analysis.branches) {
      const isBest = br.action === analysis.recommended_action;
      const div = document.createElement("div");
      div.className = `branch-card${isBest ? " best" : ""}${!br.available ? " unavailable" : ""}`;
      div.innerHTML = `
        <div class="branch-head">
          <span>${br.label}</span>
          <span>${isBest ? "★ BEST MOVE" : br.available ? (br.survives ? "SAFE" : "KO!") : "N/A"}</span>
        </div>
        <div class="branch-nums">
          <span>Sent: <strong>${br.net_garbage_sent}</strong></span>
          <span>Eat: <strong>${br.net_garbage_received}</strong></span>
          <span>Chain Left: <strong>${br.remaining_main_chains} ch</strong></span>
        </div>
        <div class="branch-summary">${br.summary}</div>
      `;
      dom.tacticsBranches.appendChild(div);
    }
  } catch (e) {
    dom.tacticsHeadline.textContent = "Couldn't check tactics";
    dom.tacticsExplanation.textContent = String(e);
  }

  dom.tacticsCloseBtn.onclick = () => {
    dom.tacticsModal.classList.add("hidden");
    app.sparringPaused = prevPaused;
    controller.active =
      app.currentView === "arena" &&
      !app.sparringPaused &&
      dom.boardStatusBanner.classList.contains("hidden");
  };

  dom.tacticsApplyGhostBtn.onclick = () => {
    const bestBranch = app.lastTacticalAnalysis?.branches?.find(
      (b) => b.action === app.lastTacticalAnalysis.recommended_action
    );
    if (bestBranch?.recommended_placement) {
      app.hintGhost = bestBranch.recommended_placement;
    }
    dom.tacticsModal.classList.add("hidden");
    app.sparringPaused = false;
    dom.btnPauseMatch.textContent = "⏸ Pause";
    controller.active = app.currentView === "arena" && dom.boardStatusBanner.classList.contains("hidden");
  };
}

async function stepOpponentAi() {
  if (
    app.arenaMode !== "sparring" ||
    app.sparringPaused ||
    !dom.boardStatusBanner.classList.contains("hidden")
  ) {
    return;
  }
  const pair = app.opponentQueue[0];
  if (!pair) return;

  try {
    const decision = await invoke("get_ai_move", {
      aiBoard: app.opponentBoard,
      active: pair,
      next1: app.opponentQueue[1] || null,
      incomingGarbage: app.opponentIncoming,
      style: app.aiStyle,
      elapsedSecs: app.elapsedSecs,
    });

    app.opponentIntent = decision.intent;

    const stepRes = await invoke("apply_move_and_diagnose", {
      boardCells: app.opponentBoard,
      pair,
      placement: decision.placement,
      elapsedSecs: app.elapsedSecs,
      allClearPending: false,
    });

    app.opponentBoard = stepRes.board_after;
    app.opponentDiagnosis = stepRes.diagnosis;
    app.opponentQueue.shift();
    if (app.opponentQueue.length < 10) {
      app.opponentQueue.push(...generatePptQueue(32));
    }

    let oppTopped = stepRes.topped_out;
    if (stepRes.chain.nuisance > 0) {
      if (app.opponentIncoming >= stepRes.chain.nuisance) {
        app.opponentIncoming -= stepRes.chain.nuisance;
      } else {
        const sent = stepRes.chain.nuisance - app.opponentIncoming;
        app.opponentIncoming = 0;
        app.incomingGarbage += sent;
      }
    } else if (app.opponentIncoming > 0 && !oppTopped) {
      const [afterG, dropped, gTopped] = await invoke("drop_nuisance_on_board", {
        boardCells: app.opponentBoard,
        count: app.opponentIncoming,
        seed: Date.now() + 7,
      });
      app.opponentBoard = afterG;
      app.opponentIncoming = Math.max(0, app.opponentIncoming - dropped);
      oppTopped = oppTopped || gTopped;
    }

    if (oppTopped) {
      sound.passDrill();
      showBanner(
        "pass",
        "Victory!! ✨",
        `Awesome win against ${app.aiStyle.replace("_", " ")}! Want a rematch or a tougher rival?`,
        [
          { label: "⚔ Play Again!", cls: "btn-mint", onClick: () => startSparring() },
          {
            label: "Home Dojo",
            cls: "btn-secondary",
            onClick: () => {
              renderHub();
              showView("hub");
            },
          },
        ]
      );
    }

    updateArenaTelemetry();
  } catch (e) {
    console.warn("AI step failed:", e);
  }
}

function restartCurrentArena() {
  if (app.arenaMode === "drill" && app.activeDrill) {
    startDrill(app.activeDrill);
  } else if (app.arenaMode === "mistake" && app.activeMistake) {
    startMistakeReplay(app.activeMistake);
  } else if (app.arenaMode === "sparring") {
    startSparring();
  } else {
    startPractice();
  }
}

function mainLoop(nowMs) {
  const dt = Math.min(50, nowMs - app.lastFrameMs);
  app.lastFrameMs = nowMs;

  if (app.currentView === "arena") {
    const isPlaying =
      !app.animatingChain &&
      !app.previewMode &&
      !app.sparringPaused &&
      dom.boardStatusBanner.classList.contains("hidden");

    if (isPlaying) {
      const grav = app.arenaMode === "sparring" ? 1.55 : app.arenaMode === "drill" ? 0.25 : 0.95;
      controller.update(dt, grav);

      app.matchTimerMs += dt;
      if (app.matchTimerMs >= 1000) {
        app.matchTimerMs -= 1000;
        app.elapsedSecs += 1;
      }

      if (app.arenaMode === "sparring") {
        const aiInterval =
          app.aiStyle === "beginner" ? 2700 : app.aiStyle === "harasser" ? 2000 : 1750;
        app.aiTurnTimerMs += dt;
        if (app.aiTurnTimerMs >= aiInterval) {
          app.aiTurnTimerMs = 0;
          stepOpponentAi();
        }
      }
    }

    const kb = app.profile?.keybinds;
    renderBoard(dom.playerCanvas, {
      cells: app.board,
      activePiece: controller.piece,
      activePair: activePair(),
      diagnosis: app.diagnosis,
      hintGhost: app.hintGhost,
      flashSet: app.flashSet,
      animatingChain: app.animatingChain,
      previewMode: app.previewMode,
      showGtrOverlay: kb?.show_gtr_overlay ?? true,
      showKeyBadges: kb?.show_key_badges ?? true,
      colorblind: kb?.colorblind_shapes ?? false,
      nowMs,
      dtMs: dt,
      lastBounceMs: app.lastBounceMs,
      particles: app.particles,
      isOpponent: false,
    });

    if (!dom.opponentColumn.classList.contains("hidden")) {
      renderBoard(dom.opponentCanvas, {
        cells: app.opponentBoard,
        activePiece: null,
        diagnosis: app.opponentDiagnosis,
        showGtrOverlay: false,
        showKeyBadges: false,
        colorblind: kb?.colorblind_shapes ?? false,
        nowMs,
        dtMs: dt,
        isOpponent: true,
      });
    }
  }

  requestAnimationFrame(mainLoop);
}

function wireEvents() {
  for (const tab of dom.navTabs) {
    tab.addEventListener("click", () => {
      const target = tab.dataset.view;
      if (target === "hub") {
        renderHub();
        showView("hub");
      } else if (target === "curriculum") {
        renderCurriculum();
        showView("curriculum");
      } else if (target === "arena") {
        startPractice();
      } else if (target === "sparring") {
        startSparring();
      } else if (target === "mistakes") {
        renderMistakeLab();
        showView("mistakes");
      } else if (target === "settings") {
        renderSettings();
        showView("settings");
      }
    });
  }

  document.getElementById("hub-start-rec-btn").addEventListener("click", () => {
    const recDrills = app.drills.filter((d) => d.skill_key === app.recommendedSkill);
    const nextUnfinished =
      recDrills.find((d) => !app.profile.completed_drills.includes(d.id)) || recDrills[0];
    if (nextUnfinished) startDrill(nextUnfinished);
  });
  document.getElementById("hub-start-practice-btn").addEventListener("click", () => startPractice());
  document.getElementById("hub-start-sparring-btn").addEventListener("click", () => startSparring());
  document.getElementById("mistakes-go-practice").addEventListener("click", () => startPractice());

  dom.quickHardDropBtn.addEventListener("click", () => {
    if (!app.profile) return;
    app.profile.keybinds.hard_drop_enabled = !app.profile.keybinds.hard_drop_enabled;
    persistKeybinds();
  });

  dom.btnHint.addEventListener("click", () => showDrillHint());
  dom.btnPreviewChain.addEventListener("click", () => previewLiveChain());
  dom.btnUndo.addEventListener("click", () => rewindMoves(1));
  dom.btnAnalyzeTactics.addEventListener("click", () => openTacticsAnalyzer());
  dom.btnRestart.addEventListener("click", () => restartCurrentArena());

  dom.btnShowBetter.addEventListener("click", () => {
    if (app.lastReview?.best_suggestion?.placement) {
      rewindMoves(1).then(() => {
        app.hintGhost = app.lastReview.best_suggestion.placement;
      });
    }
  });
  dom.btnRewind2.addEventListener("click", () => rewindMoves(2));

  dom.practiceGoalSelect.addEventListener("change", (e) => {
    app.coachGoal = e.target.value;
  });

  dom.aiStyleSelect.addEventListener("change", (e) => {
    app.aiStyle = e.target.value;
    dom.oppTitleBadge.textContent = `RIVAL · ${app.aiStyle.replace("_", " ").toUpperCase()}`;
  });

  dom.btnPauseMatch.addEventListener("click", () => {
    app.sparringPaused = !app.sparringPaused;
    dom.btnPauseMatch.textContent = app.sparringPaused ? "▶ Resume" : "⏸ Pause";
    controller.active = !app.sparringPaused && dom.boardStatusBanner.classList.contains("hidden");
  });

  dom.chkGtrOverlay.addEventListener("change", (e) => {
    app.profile.keybinds.show_gtr_overlay = e.target.checked;
    persistKeybinds();
  });
  dom.chkKeyBadges.addEventListener("change", (e) => {
    app.profile.keybinds.show_key_badges = e.target.checked;
    persistKeybinds();
  });
  dom.chkColorblind.addEventListener("change", (e) => {
    app.profile.keybinds.colorblind_shapes = e.target.checked;
    persistKeybinds();
    updateArenaTelemetry();
  });

  document.getElementById("preset-arrows-btn").addEventListener("click", () => {
    Object.assign(app.profile.keybinds, KEY_PRESETS.arrows);
    app.listeningKeyField = null;
    persistKeybinds();
  });
  document.getElementById("preset-asd-btn").addEventListener("click", () => {
    Object.assign(app.profile.keybinds, KEY_PRESETS.asd);
    app.listeningKeyField = null;
    persistKeybinds();
  });
  dom.setHardDrop.addEventListener("change", (e) => {
    app.profile.keybinds.hard_drop_enabled = e.target.checked;
    persistKeybinds();
  });
  dom.setDas.addEventListener("input", (e) => {
    app.profile.keybinds.das_ms = Number(e.target.value);
    dom.valDas.textContent = `${app.profile.keybinds.das_ms} ms`;
  });
  dom.setDas.addEventListener("change", () => persistKeybinds());
  dom.setArr.addEventListener("input", (e) => {
    app.profile.keybinds.arr_ms = Number(e.target.value);
    dom.valArr.textContent = `${app.profile.keybinds.arr_ms} ms`;
  });
  dom.setArr.addEventListener("change", () => persistKeybinds());
  dom.setColorblind.addEventListener("change", (e) => {
    app.profile.keybinds.colorblind_shapes = e.target.checked;
    persistKeybinds();
  });
  dom.setSound.addEventListener("change", (e) => {
    app.profile.keybinds.sound_enabled = e.target.checked;
    persistKeybinds();
  });

  document.getElementById("btn-reset-profile").addEventListener("click", async () => {
    const [newProf, newRec] = await invoke("reset_skill_profile");
    app.profile = newProf;
    app.recommendedSkill = newRec;
    updateTopbarAndStats();
    renderHub();
    renderMistakeLab();
  });

  window.addEventListener("keydown", (e) => {
    if (app.listeningKeyField && app.currentView === "settings") {
      e.preventDefault();
      if (e.code !== "Escape") {
        app.profile.keybinds[app.listeningKeyField] = e.code;
        app.profile.keybinds.preset = "custom";
        persistKeybinds();
      }
      app.listeningKeyField = null;
      renderSettings();
      return;
    }

    if (app.currentView !== "arena") return;
    if (e.target && (e.target.tagName === "SELECT" || e.target.tagName === "INPUT")) return;

    const kb = app.profile?.keybinds;
    if (!kb) return;

    if (e.code === kb.preview_chain) {
      e.preventDefault();
      previewLiveChain();
      return;
    }
    if (e.code === kb.undo_move) {
      e.preventDefault();
      rewindMoves(1);
      return;
    }
    if (controller.handleKeyDown(e.code, performance.now())) {
      e.preventDefault();
    }
  });

  window.addEventListener("keyup", (e) => {
    controller.handleKeyUp(e.code);
  });

  window.addEventListener("blur", () => {
    controller.clearInput();
  });
}

async function init() {
  wireEvents();
  try {
    const boot = await invoke("get_bootstrap");
    app.profile = boot.profile;
    app.recommendedSkill = boot.recommended_skill;
    app.tracks = boot.tracks;
    app.drills = boot.drills;
    app.selectedTrackKey = boot.recommended_skill;
  } catch (err) {
    console.error("Bootstrap error:", err);
  }
  setMascotMood("happy");
  updateTopbarAndStats();
  renderHub();
  renderCurriculum();
  renderSettings();
  requestAnimationFrame(mainLoop);
}

init();
