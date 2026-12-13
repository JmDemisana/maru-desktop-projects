import {
  renderBoard,
  renderNextPair,
  renderNuisanceTray,
  PALETTE,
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
  planning_ahead: { short: "Planning Ahead", color: "#4c8dff" },
  gtr_foundation: { short: "GTR Foundation", color: "#ec445a" },
  transitions: { short: "Transitions", color: "#f2be2e" },
  key_puyos: { short: "Key Puyos", color: "#a274ff" },
  stalling: { short: "Stalling & Pokes", color: "#2bc279" },
  counter_vs_accept: { short: "Counter vs Accept", color: "#ff8c38" },
};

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
  { key: "soft_drop", label: "Soft Drop (Recommended in PPT)" },
  { key: "rotate_ccw", label: "Rotate Counterclockwise (Left)" },
  { key: "rotate_cw", label: "Rotate Clockwise (Right)" },
  { key: "hard_drop", label: "Hard Drop (Toggleable)" },
  { key: "preview_chain", label: "Simulate Live Chain Preview" },
  { key: "undo_move", label: "Rewind Previous Move" },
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

  // Active Arena Mode: "practice" | "drill" | "mistake" | "sparring"
  arenaMode: "practice",
  activeDrill: null,
  activeMistake: null,
  coachGoal: "balanced_gtr",

  // Board & Match State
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

  // Opponent / VS Sparring state
  opponentBoard: new Array(84).fill(0),
  opponentQueue: [],
  opponentIncoming: 0,
  opponentDiagnosis: null,
  opponentIntent: "Observing board...",
  aiStyle: "harasser",
  aiTurnTimerMs: 0,
  sparringPaused: false,

  // Visual / Coach helpers
  hintGhost: null,
  lastReview: null,
  lastTacticalAnalysis: null,
  animatingChain: false,
  previewMode: false,
  flashSet: null,
  history: [], // Ring buffer of up to 14 snapshots for undo & 2-moves-earlier Mistake Capture!

  // Keybind listener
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
  arenaModeBadge: document.getElementById("arena-mode-badge"),
  playerNuisanceTray: document.getElementById("player-nuisance-tray"),
  playerCanvas: document.getElementById("player-canvas"),
  next1Canvas: document.getElementById("next1-canvas"),
  next2Canvas: document.getElementById("next2-canvas"),
  playerChainCallout: document.getElementById("player-chain-callout"),
  boardStatusBanner: document.getElementById("board-status-banner"),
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
  controller.active = viewId === "arena" && !app.animatingChain && !app.previewMode && !app.sparringPaused && dom.boardStatusBanner.classList.contains("hidden");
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
  dom.overallMasteryVal.textContent = `${avg}%`;

  const openMistakes = (app.profile.personal_mistakes || []).filter((m) => !m.resolved).length;
  dom.mistakeCountPill.textContent = String(openMistakes);
  dom.mistakeCountPill.classList.toggle("zero", openMistakes === 0);

  dom.statDrillsDone.textContent = `${(app.profile.completed_drills || []).length} / ${app.drills.length}`;
  dom.statMovesCoached.textContent = String(app.profile.total_moves_coached || 0);
  dom.statBestChain.textContent = `${app.profile.best_chain_ever || 0} ch`;
  dom.statOpenMistakes.textContent = String(openMistakes);

  // Sync overlay checkboxes
  dom.chkGtrOverlay.checked = kb.show_gtr_overlay;
  dom.chkKeyBadges.checked = kb.show_key_badges;
  dom.chkColorblind.checked = kb.colorblind_shapes;

  renderKeyStrip();
}

function renderKeyStrip() {
  const kb = app.profile?.keybinds;
  if (!kb) return;
  const hdText = kb.hard_drop_enabled
    ? `<span><kbd>${prettyKey(kb.hard_drop)}</kbd> Hard Drop (ON)</span>`
    : `<span style="opacity:0.65;"><kbd>${prettyKey(kb.hard_drop)}</kbd> Hard Drop OFF (PPT Default)</span>`;
  dom.arenaKeyStrip.innerHTML = `
    <span><kbd>${prettyKey(kb.move_left)}</kbd>/<kbd>${prettyKey(kb.move_right)}</kbd> Move</span>
    <span><kbd>${prettyKey(kb.soft_drop)}</kbd> Soft Drop</span>
    <span><kbd>${prettyKey(kb.rotate_ccw)}</kbd>/<kbd>${prettyKey(kb.rotate_cw)}</kbd> Rotate (2x = 180 Flip)</span>
    ${hdText}
    <span><kbd>${prettyKey(kb.preview_chain)}</kbd> Preview</span>
    <span><kbd>${prettyKey(kb.undo_move)}</kbd> Rewind</span>
  `;
}

function renderHub() {
  if (!app.profile) return;
  const recTrack = app.tracks.find((t) => t.key === app.recommendedSkill) || app.tracks[0];
  const openForRec = (app.profile.personal_mistakes || []).filter(
    (m) => !m.resolved && m.skill_key === app.recommendedSkill
  ).length;

  if (recTrack) {
    dom.hubRecTitle.textContent = `Focus Next: ${recTrack.title}`;
    dom.hubRecDesc.textContent =
      openForRec > 0
        ? `You have ${openForRec} open personal mistake${openForRec > 1 ? "s" : ""} in ${recTrack.title}. Drill this track or fix them in the Mistake Lab to level up fast!`
        : `${recTrack.subtitle}. Puyo Sensei picked this track because it is currently your highest leverage skill to improve.`;
  }

  dom.hubSkillGrid.innerHTML = "";
  for (const track of app.tracks) {
    const metric = app.profile.skills[track.key] || { mastery: 20, drills_completed: 0, mistakes: 0 };
    const trackDrills = app.drills.filter((d) => d.skill_key === track.key);
    const doneCount = trackDrills.filter((d) => app.profile.completed_drills.includes(d.id)).length;
    const isRec = track.key === app.recommendedSkill;

    const card = document.createElement("div");
    card.className = `skill-card${isRec ? " recommended" : ""}`;
    card.innerHTML = `
      ${isRec ? `<span class="rec-chip">RECOMMENDED NEXT</span>` : ""}
      <div class="skill-card-head">
        <h3>${track.title}</h3>
        <span class="skill-pct">${Math.round(metric.mastery)}%</span>
      </div>
      <div class="muted">${track.subtitle}</div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${Math.round(metric.mastery)}%;background:${SKILL_META[track.key]?.color || "#4c8dff"}"></div>
      </div>
      <div class="skill-meta-row">
        <span>Drills: ${doneCount} / ${trackDrills.length}</span>
        <span>Mistakes logged: ${metric.mistakes}</span>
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
  dom.currTrackList.innerHTML = "";
  for (const track of app.tracks) {
    const metric = app.profile.skills[track.key] || { mastery: 20 };
    const trackDrills = app.drills.filter((d) => d.skill_key === track.key);
    const done = trackDrills.filter((d) => app.profile.completed_drills.includes(d.id)).length;

    const btn = document.createElement("button");
    btn.className = `track-btn${track.key === app.selectedTrackKey ? " active" : ""}`;
    btn.innerHTML = `
      <div class="tb-title">${track.title}</div>
      <div class="tb-meta">${Math.round(metric.mastery)}% mastery · ${done}/${trackDrills.length} drills</div>
    `;
    btn.addEventListener("click", () => {
      app.selectedTrackKey = track.key;
      renderCurriculum();
    });
    dom.currTrackList.appendChild(btn);
  }

  const activeTrack = app.tracks.find((t) => t.key === app.selectedTrackKey) || app.tracks[0];
  if (!activeTrack) return;

  const metric = app.profile.skills[activeTrack.key] || { mastery: 20 };
  dom.currTrackEyebrow.textContent =
    activeTrack.key === app.recommendedSkill ? "RECOMMENDED SKILL TRACK" : "SKILL TRACK";
  dom.currTrackTitle.textContent = activeTrack.title;
  dom.currTrackSub.textContent = activeTrack.subtitle;
  dom.currTrackMastery.textContent = `${Math.round(metric.mastery)}%`;

  dom.currConceptList.innerHTML = "";
  for (const pt of activeTrack.concept_points) {
    const li = document.createElement("li");
    li.textContent = pt;
    dom.currConceptList.appendChild(li);
  }

  const drills = app.drills.filter((d) => d.skill_key === activeTrack.key);
  dom.currDrillCards.innerHTML = "";
  for (const drill of drills) {
    const isDone = app.profile.completed_drills.includes(drill.id);
    const card = document.createElement("div");
    card.className = `drill-card${isDone ? " done" : ""}`;
    const diffStars = "★".repeat(drill.difficulty) + "☆".repeat(3 - drill.difficulty);
    card.innerHTML = `
      <div class="drill-badges">
        <span class="diff-badge">${diffStars} · ${drill.moves_required} move${drill.moves_required > 1 ? "s" : ""}</span>
        ${isDone ? `<span class="done-badge">MASTERED</span>` : ""}
      </div>
      <h4>${drill.title}</h4>
      <p>${drill.objective}</p>
      <button class="btn btn-primary btn-sm">Start Drill</button>
    `;
    card.querySelector("button").addEventListener("click", () => startDrill(drill));
    dom.currDrillCards.appendChild(card);
  }
}

function renderMistakeLab() {
  if (!app.profile) return;
  const list = app.profile.personal_mistakes || [];
  dom.mistakeLabGrid.innerHTML = "";

  if (list.length === 0) {
    dom.mistakeLabGrid.innerHTML = `
      <div class="empty-state">
        <h3>No Personal Mistakes Captured Yet!</h3>
        <p>Play a round of <strong>Live Practice</strong> or <strong>VS Sparring</strong>. Whenever the lookahead coach catches a real blunder (like burying your GTR trigger or ignoring Next 2), it automatically saves the board 2 moves earlier right here!</p>
      </div>
    `;
    return;
  }

  for (const pm of list) {
    const card = document.createElement("div");
    card.className = `mistake-card${pm.resolved ? " resolved" : ""}`;
    const skillLabel = SKILL_META[pm.skill_key]?.short || pm.skill_key;
    card.innerHTML = `
      <div class="drill-badges">
        <span class="mistake-tag">${pm.tag_label}</span>
        ${pm.resolved ? `<span class="done-badge">FIXED</span>` : `<span class="diff-badge">${skillLabel}</span>`}
      </div>
      <p>${pm.summary}</p>
      <button class="btn btn-sm ${pm.resolved ? "btn-secondary" : "btn-primary"}">
        ${pm.resolved ? "Replay Again" : "Replay & Fix This Blunder"}
      </button>
    `;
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
  controller.active = app.currentView === "arena" && !app.animatingChain && !app.previewMode && !app.sparringPaused;
}

function showBanner(type, title, desc, buttons) {
  controller.active = false;
  controller.clearInput();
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

  dom.reviewGradePill.textContent = "READY";
  dom.reviewGradePill.className = "grade-pill neutral";
  dom.reviewTagsRow.innerHTML = "";
  dom.reviewFeedback.textContent = "Drop your next pair to get live lookahead coaching.";
  dom.reviewActions.classList.add("hidden");
  dom.coachHintBox.classList.add("hidden");
}

async function refreshDiagnosis() {
  try {
    app.diagnosis = await invoke("diagnose_board_state", {
      boardCells: app.board,
      elapsedSecs: app.elapsedSecs,
    });
    if (app.arenaMode === "sparring" || (app.activeDrill && app.activeDrill.opponent_cells.some((c) => c !== 0))) {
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
  dom.telePotential.textContent = `${pot} ch`;
  if (diag?.best_trigger) {
    const pal = PALETTE[diag.best_trigger.color];
    dom.teleTrigger.textContent = `${pal?.name || "?"} C${diag.best_trigger.col + 1}`;
  } else {
    dom.teleTrigger.textContent = "None";
  }
  dom.teleGtr.textContent = `${diag?.gtr?.core_matches || 0} / 7`;
  dom.teleScore.textContent = String(app.score);
  dom.teleChigiri.textContent = String(app.totalChigiri);
  const tp = app.elapsedSecs < 96 ? 70 : Math.max(4, Math.round(70 * Math.pow(0.75, Math.floor((app.elapsedSecs - 96) / 16) + 1)));
  dom.teleMargin.textContent = `${tp} pt`;

  renderNuisanceTray(dom.playerNuisanceTray, app.incomingGarbage);
  renderNuisanceTray(dom.oppNuisanceTray, app.opponentIncoming);

  if (diag) {
    const dl = diag.danger_level;
    dom.diagDangerPill.textContent = dl >= 2 ? "DANGER" : dl === 1 ? "CAUTION" : "SAFE";
    dom.diagDangerPill.className = `danger-pill ${dl >= 2 ? "danger" : dl === 1 ? "caution" : "safe"}`;
    dom.diagTipsList.innerHTML = "";
    for (const tip of diag.live_tips || []) {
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
    dom.oppThreatText.textContent = `Threat: ${oppPot} ch (${oppNuis} nuisance)`;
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

  dom.arenaModeBadge.textContent = "LIVE COACH PRACTICE";
  dom.coachCardEyebrow.textContent = "LIVE LOOKAHEAD COACH";
  dom.coachTitle.textContent = "Free Practice with Real Time Analysis";
  dom.coachObjective.textContent =
    "Build GTR, transitions, and tails using Next 1 & Next 2. Every move is graded 3 pairs deep, and mistakes are automatically captured into your Mistake Lab!";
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
  app.opponentIntent = drill.incoming_garbage > 0
    ? `Sending ${drill.incoming_garbage} nuisance (${(drill.incoming_garbage / 6).toFixed(1)} rows)!`
    : "Opponent board reference";

  dom.arenaModeBadge.textContent = `DRILL · ${SKILL_META[drill.skill_key]?.short?.toUpperCase() || "TRAINING"}`;
  dom.oppTitleBadge.textContent = "OPPONENT BOARD";
  dom.coachCardEyebrow.textContent = `INTERACTIVE DRILL (${drill.moves_required} MOVE${drill.moves_required > 1 ? "S" : ""})`;
  dom.coachTitle.textContent = drill.title;
  dom.coachObjective.textContent = drill.objective;
  dom.coachWhyBox.textContent = `Why it matters: ${drill.why_it_matters}`;
  dom.coachWhyBox.classList.remove("hidden");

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

  dom.arenaModeBadge.textContent = "MISTAKE LAB REPLAY";
  dom.coachCardEyebrow.textContent = `FIX YOUR BLUNDER · ${pm.tag_label.toUpperCase()}`;
  dom.coachTitle.textContent = `Beat Your Old Line (${SKILL_META[pm.skill_key]?.short || pm.skill_key})`;
  dom.coachObjective.textContent = `Rewound to the exact position before your blunder. Play a clean Good or Brilliant move here to mark this mistake resolved!`;
  dom.coachWhyBox.textContent = `Original note: ${pm.summary}`;
  dom.coachWhyBox.classList.remove("hidden");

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
  app.opponentIntent = "Opening cleanly...";
  controller.spawn(app.queue[0]);

  dom.arenaModeBadge.textContent = "VS AI SPARRING";
  dom.oppTitleBadge.textContent = `AI · ${app.aiStyle.replace("_", " ").toUpperCase()}`;
  dom.coachCardEyebrow.textContent = "LIVE VS TACTICS COACH";
  dom.coachTitle.textContent = "Real Match Counter vs Accept Training";
  dom.coachObjective.textContent =
    "Play live against the sparring AI! Hit 'Analyze Counter' anytime garbage appears to freeze both boards and compare Accept, Stall, Extend, and Fire Main!";
  dom.coachWhyBox.classList.add("hidden");
  dom.btnPauseMatch.textContent = "Pause";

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
  controller.spawn(app.queue[0]);
  await refreshDiagnosis();
}

function showCallout(text) {
  dom.playerChainCallout.textContent = text;
  dom.playerChainCallout.classList.add("show");
  setTimeout(() => dom.playerChainCallout.classList.remove("show"), 950);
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
    showCallout(`${st.step} CHAIN!`);
    await sleep(230);
    app.flashSet = null;
    app.board = [...st.board_after];
    await sleep(140);
  }

  app.animatingChain = false;
  controller.active = app.currentView === "arena" && dom.boardStatusBanner.classList.contains("hidden") && !app.sparringPaused;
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

  // Animate chain pop steps smoothly!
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
  app.allClearPending = stepRes.chain.all_clear ? true : (stepRes.chain.chains > 0 ? false : app.allClearPending);

  if (stepRes.chain.all_clear) {
    showCallout("ALL CLEAR! +2100");
  } else if (stepRes.chain.chains >= 2) {
    showCallout(`${stepRes.chain.chains} CHAIN · +${stepRes.chain.nuisance}`);
  }

  // Advance queue
  app.queue.shift();
  if ((app.arenaMode === "practice" || app.arenaMode === "sparring") && app.queue.length < 10) {
    app.queue.push(...generatePptQueue(32));
  }

  // Handle garbage offset / drop in VS Sparring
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
      // Opponent garbage lands on non-firing turn!
      try {
        const [afterG, dropped, gTopped] = await invoke("drop_nuisance_on_board", {
          boardCells: app.board,
          count: app.incomingGarbage,
          seed: Date.now(),
        });
        app.board = afterG;
        app.incomingGarbage = Math.max(0, app.incomingGarbage - dropped);
        toppedOut = toppedOut || gTopped;
        sound.garbageDrop();
      } catch (e) {
        console.warn("Garbage drop failed:", e);
      }
    }
  }

  // Run Live Lookahead Coach Review (Practice, Mistake Lab, and VS Sparring)
  if (app.arenaMode === "practice" || app.arenaMode === "mistake" || app.arenaMode === "sparring") {
    // Grab snapshot from 2 moves earlier if available so Mistake Lab gives genuine planning context!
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
        captureQueue: captureSnap ? captureSnap.queue : [pair, ...(next1 ? [next1] : []), ...(next2 ? [next2] : [])],
        incomingGarbage: incomingBefore,
        nowMs: Date.now(),
      });
      app.lastReview = reviewResp.review;
      app.profile = reviewResp.profile;
      app.recommendedSkill = reviewResp.recommended_skill;
      renderReviewCard(reviewResp.review);
      updateTopbarAndStats();

      // If in Mistake Lab and player played Good or Brilliant, mark mistake FIXED!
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
          "Blunder Fixed!",
          `Clean ${reviewResp.review.grade.toUpperCase()} placement! Your Mistake Lab entry is resolved and your mastery jumped +8%.`,
          [
            { label: "Back to Mistake Lab", cls: "btn-primary", onClick: () => { renderMistakeLab(); showView("mistakes"); } },
            { label: "Continue Playing", cls: "btn-secondary", onClick: () => hideBanner() },
          ]
        );
      }
    } catch (e) {
      console.warn("Move review failed:", e);
    }
  }

  // Check Drill Progress if in Curated Drill mode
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

      dom.reviewGradePill.textContent = chk.passed ? "CLEARED" : chk.failed ? "RETRY" : "IN PROGRESS";
      dom.reviewGradePill.className = `grade-pill ${chk.passed ? "good" : chk.failed ? "blunder" : "brilliant"}`;
      dom.reviewTagsRow.innerHTML = "";
      dom.reviewFeedback.textContent = chk.detail ? `${chk.message} ${chk.detail}` : chk.message;

      if (chk.passed) {
        sound.passDrill();
        const nextDrill = findNextDrill(app.activeDrill.id);
        const btns = [
          ...(nextDrill ? [{ label: `Next: ${nextDrill.title}`, cls: "btn-primary", onClick: () => startDrill(nextDrill) }] : []),
          { label: "Replay Drill", cls: "btn-secondary", onClick: () => startDrill(app.activeDrill) },
          { label: "Curriculum", cls: "btn-ghost", onClick: () => { renderCurriculum(); showView("curriculum"); } },
        ];
        showBanner("pass", chk.message, chk.detail, btns);
      } else if (chk.failed) {
        sound.blunder();
        showBanner("fail", chk.message, chk.detail, [
          { label: "Try Again", cls: "btn-primary", onClick: () => startDrill(app.activeDrill) },
          {
            label: "Show Ideal Hint",
            cls: "btn-warn",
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
    showBanner(
      "fail",
      app.arenaMode === "sparring" ? "You Topped Out!" : "Board Topped Out",
      "Column 3 Row 12 filled up! Remember you can rewind 2 moves to inspect what happened or restart cleanly.",
      [
        { label: "Rewind 2 Moves", cls: "btn-accent", onClick: () => rewindMoves(2) },
        { label: "Restart", cls: "btn-primary", onClick: () => restartCurrentArena() },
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
  const gradeLabel = review.grade.toUpperCase();
  dom.reviewGradePill.textContent = gradeLabel;
  dom.reviewGradePill.className = `grade-pill ${review.grade}`;

  dom.reviewTagsRow.innerHTML = "";
  for (const tag of review.mistake_tags || []) {
    const span = document.createElement("span");
    span.className = "mistake-tag";
    span.textContent = tag.replace(/_/g, " ");
    dom.reviewTagsRow.appendChild(span);
  }

  dom.reviewFeedback.textContent = review.feedback;
  const showActions = review.grade === "inaccuracy" || review.grade === "mistake" || review.grade === "blunder";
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
  if (app.arenaMode === "drill" && app.activeDrill) {
    dom.coachHintBox.textContent = `Hint: ${app.activeDrill.hint}`;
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
      dom.coachHintBox.textContent = `Lookahead Hint: ${recs[0].reason}`;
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
    showCallout("No live trigger yet!");
    return;
  }
  app.previewMode = true;
  controller.active = false;
  const savedBoard = [...app.board];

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
      showCallout(`PREVIEW: ${st.step} CHAIN!`);
      await sleep(320);
      app.flashSet = null;
      app.board = [...st.board_after];
      await sleep(180);
    }
    if (res.chains > 0) {
      showCallout(`${res.chains} CH · ${res.nuisance} NUISANCE`);
      await sleep(450);
    }
  } catch (e) {
    console.warn("Preview failed:", e);
  }

  app.board = savedBoard;
  app.flashSet = null;
  app.previewMode = false;
  controller.active = app.currentView === "arena" && dom.boardStatusBanner.classList.contains("hidden") && !app.sparringPaused;
}

async function openTacticsAnalyzer() {
  const pair = activePair();
  if (!pair) return;

  const prevPaused = app.sparringPaused;
  app.sparringPaused = true;
  controller.active = false;
  dom.tacticsModal.classList.remove("hidden");
  dom.tacticsHeadline.textContent = "Simulating Counter vs Accept Branches...";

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
      <span class="tactics-chip">Incoming: <strong>${analysis.incoming_garbage}</strong> (${analysis.incoming_rows.toFixed(1)} rows)</span>
      <span class="tactics-chip">Your Ready Chain: <strong>${analysis.player_main_chains} ch</strong> (${analysis.player_main_nuisance} nuis)</span>
      <span class="tactics-chip">Opponent Threat: <strong>${analysis.opponent_remaining_chains} ch</strong></span>
    `;

    dom.tacticsBranches.innerHTML = "";
    for (const br of analysis.branches) {
      const isBest = br.action === analysis.recommended_action;
      const div = document.createElement("div");
      div.className = `branch-card${isBest ? " best" : ""}${!br.available ? " unavailable" : ""}`;
      div.innerHTML = `
        <div class="branch-head">
          <span>${br.label}</span>
          <span>${isBest ? "RECOMMENDED" : br.available ? (br.survives ? "VIABLE" : "LETHAL") : "N/A"}</span>
        </div>
        <div class="branch-nums">
          <span>Sent: <strong>${br.net_garbage_sent}</strong></span>
          <span>Taken: <strong>${br.net_garbage_received}</strong></span>
          <span>Leftover Main: <strong>${br.remaining_main_chains} ch</strong></span>
        </div>
        <div class="branch-summary">${br.summary}</div>
      `;
      dom.tacticsBranches.appendChild(div);
    }
  } catch (e) {
    dom.tacticsHeadline.textContent = "Unable to simulate tactics";
    dom.tacticsExplanation.textContent = String(e);
  }

  dom.tacticsCloseBtn.onclick = () => {
    dom.tacticsModal.classList.add("hidden");
    app.sparringPaused = prevPaused;
    controller.active = app.currentView === "arena" && !app.sparringPaused && dom.boardStatusBanner.classList.contains("hidden");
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
    dom.btnPauseMatch.textContent = "Pause";
    controller.active = app.currentView === "arena" && dom.boardStatusBanner.classList.contains("hidden");
  };
}

async function stepOpponentAi() {
  if (app.arenaMode !== "sparring" || app.sparringPaused || !dom.boardStatusBanner.classList.contains("hidden")) {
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
        "You Beat the Sparring AI!",
        `Clean win against ${app.aiStyle.replace("_", " ")}! Ready for a harder AI personality or another set?`,
        [
          { label: "Play Again", cls: "btn-primary", onClick: () => startSparring() },
          { label: "Coach Hub", cls: "btn-secondary", onClick: () => { renderHub(); showView("hub"); } },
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
      // Gentle gravity in drills so players can actually think ahead! Faster in VS Sparring.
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
        isOpponent: true,
      });
    }
  }

  requestAnimationFrame(mainLoop);
}

function wireEvents() {
  // Navigation Tabs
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

  // Hub Quick Buttons
  document.getElementById("hub-start-rec-btn").addEventListener("click", () => {
    const recDrills = app.drills.filter((d) => d.skill_key === app.recommendedSkill);
    const nextUnfinished =
      recDrills.find((d) => !app.profile.completed_drills.includes(d.id)) || recDrills[0];
    if (nextUnfinished) startDrill(nextUnfinished);
  });
  document.getElementById("hub-start-practice-btn").addEventListener("click", () => startPractice());
  document.getElementById("hub-start-sparring-btn").addEventListener("click", () => startSparring());
  document.getElementById("mistakes-go-practice").addEventListener("click", () => startPractice());

  // Quick Hard Drop toggle in top bar
  dom.quickHardDropBtn.addEventListener("click", () => {
    if (!app.profile) return;
    app.profile.keybinds.hard_drop_enabled = !app.profile.keybinds.hard_drop_enabled;
    persistKeybinds();
  });

  // Arena Controls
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
    dom.oppTitleBadge.textContent = `AI · ${app.aiStyle.replace("_", " ").toUpperCase()}`;
  });

  dom.btnPauseMatch.addEventListener("click", () => {
    app.sparringPaused = !app.sparringPaused;
    dom.btnPauseMatch.textContent = app.sparringPaused ? "Resume" : "Pause";
    controller.active = !app.sparringPaused && dom.boardStatusBanner.classList.contains("hidden");
  });

  // Overlay Quick Checkboxes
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

  // Settings Controls & Presets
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

  // Global Keyboard Events
  window.addEventListener("keydown", (e) => {
    // Keybind capture mode in Settings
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
  updateTopbarAndStats();
  renderHub();
  renderCurriculum();
  renderSettings();
  requestAnimationFrame(mainLoop);
}

init();
