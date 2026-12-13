import {
  renderBoard,
  renderMiniBoard,
  renderNextPair,
  renderNuisanceTray,
  renderMascotSvg,
  ParticleSystem,
  GameBackdropRenderer,
  PALETTE,
  COLS,
} from "./renderer.js";
import { generatePptQueue, PptPieceController } from "./puyo-input.js";
import { STAGE_LESSONS, renderLessonFrame } from "./lessons.js";
import { sound } from "./audio.js";

const invoke = (cmd, args = {}) => {
  if (window.__TAURI__?.core?.invoke) {
    return window.__TAURI__.core.invoke(cmd, args);
  }
  return Promise.reject(new Error("Tauri backend unavailable"));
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

const FEEL_PRESETS = {
  ppt: { feel_preset: "ppt", das_ms: 133, arr_ms: 20, label: "PPT (Faster)" },
  champions: { feel_preset: "champions", das_ms: 167, arr_ms: 33, label: "Champions / Tsu" },
};

const KEYBIND_FIELDS = [
  { key: "move_left", label: "Move Left" },
  { key: "move_right", label: "Move Right" },
  { key: "soft_drop", label: "Soft Drop (Classic PPT)" },
  { key: "rotate_ccw", label: "Spin Left (CCW)" },
  { key: "rotate_cw", label: "Spin Right (CW)" },
  { key: "hard_drop", label: "Hard Drop (Toggleable)" },
  { key: "preview_chain", label: "Test Chain Pop" },
  { key: "undo_move", label: "Undo / Rewind" },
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
  liveStages: [],
  selectedStageIdx: 1, // Default spotlight on Stage 2 (GTR) or first unfinished!
  currentScreen: "title", // "title" | "stages" | "arena"
  returnScreen: "title",

  // Active Mode: "stage" | "freeplay" | "vs" | "mistake"
  arenaMode: "stage",
  activeStage: null,
  activeMistake: null,
  coachGoal: "balanced_gtr",
  autoGhost: false, // ZERO shadowing by default so you genuinely learn & decide yourself!
  stageAlreadyCelebrated: false,
  seenLessons: new Set(),
  lessonStageId: null,
  lessonSlideIdx: 0,
  lessonFrameIdx: 0,
  lessonFrameTimerMs: 0,

  // Board & Live RNG State
  board: new Array(84).fill(0),
  queue: [],
  diagnosis: null,
  liveGuidance: null,
  score: 0,
  totalChigiri: 0,
  totalChainsFired: 0,
  maxSingleChain: 0,
  maxStallCleared: 0,
  tacticalWins: 0,
  movesPlayed: 0,
  allClearPending: false,
  incomingGarbage: 0,
  elapsedSecs: 0,
  matchTimerMs: 0,

  // Rival / VS state
  opponentBoard: new Array(84).fill(0),
  opponentQueue: [],
  opponentIncoming: 0,
  opponentDiagnosis: null,
  opponentIntent: "Stacking up...",
  aiStyle: "harasser",
  aiTurnTimerMs: 0,
  sparringPaused: false,

  // Visual / Juice state
  hintGhost: null,
  lastReview: null,
  lastTacticalAnalysis: null,
  animatingChain: false,
  previewMode: false,
  flashSet: null,
  history: [],
  particles: new ParticleSystem(),
  backdrop: null,
  lastBounceMs: 0,
  mascotMood: "happy",
  listeningKeyField: null,
  lastFrameMs: performance.now(),
};

const dom = {
  bgCanvas: document.getElementById("bg-game-canvas"),
  screens: document.querySelectorAll(".screen"),

  // Title
  titleMascot: document.getElementById("title-mascot"),
  titleRankBadge: document.getElementById("title-rank-badge"),
  titleRematchSub: document.getElementById("title-rematch-sub"),
  titlePresetSub: document.getElementById("title-preset-sub"),

  // Stage Select Adventure Map
  stagesRankChip: document.getElementById("stages-rank-chip"),
  liveStagesGrid: document.getElementById("live-stages-grid"),
  siStageNum: document.getElementById("si-stage-num"),
  siStatusPill: document.getElementById("si-status-pill"),
  siPreviewCanvas: document.getElementById("si-preview-canvas"),
  siTitle: document.getElementById("si-title"),
  siSubtitle: document.getElementById("si-subtitle"),
  siRngChip: document.getElementById("si-rng-chip"),
  siGoal: document.getElementById("si-goal"),
  siPlayBtn: document.getElementById("si-play-btn"),
  siLessonBtn: document.getElementById("si-lesson-btn"),

  // Arena HUD
  arenaModeBadge: document.getElementById("arena-mode-badge"),
  hudProgressLabel: document.getElementById("hud-progress-label"),
  hudProgressPct: document.getElementById("hud-progress-pct"),
  hudProgressFill: document.getElementById("hud-progress-fill"),
  toggleAutoGhost: document.getElementById("toggle-auto-ghost"),
  lblAutoGhost: document.getElementById("lbl-auto-ghost"),
  toggleGtrGuide: document.getElementById("toggle-gtr-guide"),
  toggleHardDrop: document.getElementById("toggle-hard-drop"),
  lblHardDrop: document.getElementById("lbl-hard-drop"),

  // Player Cabinet
  playfieldFrame: document.getElementById("playfield-frame"),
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
  teleScore: document.getElementById("tele-score"),

  btnHint: document.getElementById("btn-hint"),
  btnPreviewChain: document.getElementById("btn-preview-chain"),
  btnUndo: document.getElementById("btn-undo"),
  btnAnalyzeTactics: document.getElementById("btn-analyze-tactics"),
  btnRestart: document.getElementById("btn-restart"),

  // Rival Cabinet
  opponentColumn: document.getElementById("opponent-column"),
  oppTitleBadge: document.getElementById("opp-title-badge"),
  oppNuisanceTray: document.getElementById("opp-nuisance-tray"),
  opponentCanvas: document.getElementById("opponent-canvas"),
  oppIntentText: document.getElementById("opp-intent-text"),
  oppThreatText: document.getElementById("opp-threat-text"),
  sparringControls: document.getElementById("sparring-controls"),
  aiStyleSelect: document.getElementById("ai-style-select"),
  btnPauseMatch: document.getElementById("btn-pause-match"),

  // Live Coach HUD
  liveActionBadge: document.getElementById("live-action-badge"),
  arenaMascotAvatar: document.getElementById("arena-mascot-avatar"),
  liveCoachLine: document.getElementById("live-coach-line"),
  reviewGradePill: document.getElementById("review-grade-pill"),
  reviewTagsRow: document.getElementById("review-tags-row"),
  reviewFeedback: document.getElementById("review-feedback"),
  reviewActions: document.getElementById("review-actions"),
  btnShowBetter: document.getElementById("btn-show-better"),
  btnRewind2: document.getElementById("btn-rewind-2"),
  coachCardEyebrow: document.getElementById("coach-card-eyebrow"),
  practiceGoalSelect: document.getElementById("practice-goal-select"),
  coachObjective: document.getElementById("coach-objective"),
  liveChecklist: document.getElementById("live-checklist"),

  // Lesson Chalkboard Modal
  btnOpenLesson: document.getElementById("btn-open-lesson"),
  modalLesson: document.getElementById("modal-lesson"),
  lessonSlidePill: document.getElementById("lesson-slide-pill"),
  lessonTitle: document.getElementById("lesson-title"),
  lessonCanvas: document.getElementById("lesson-canvas"),
  lessonFrameCaption: document.getElementById("lesson-frame-caption"),
  lessonSlideHeading: document.getElementById("lesson-slide-heading"),
  lessonSlideSub: document.getElementById("lesson-slide-sub"),
  lessonBullets: document.getElementById("lesson-bullets"),
  lessonDots: document.getElementById("lesson-dots"),
  lessonPrevBtn: document.getElementById("lesson-prev-btn"),
  lessonNextBtn: document.getElementById("lesson-next-btn"),
  lessonPlayBtn: document.getElementById("lesson-play-btn"),
  lessonSkipBtn: document.getElementById("lesson-skip-btn"),

  // Modals
  modalControls: document.getElementById("modal-controls"),
  modalRematch: document.getElementById("modal-rematch"),
  mistakeLabGrid: document.getElementById("mistake-lab-grid"),
  keybindList: document.getElementById("keybind-list"),
  setHardDrop: document.getElementById("set-hard-drop"),
  valFeelLabel: document.getElementById("val-feel-label"),
  feelPptBtn: document.getElementById("feel-ppt-btn"),
  feelChampionsBtn: document.getElementById("feel-champions-btn"),
  setDas: document.getElementById("set-das"),
  valDas: document.getElementById("val-das"),
  setArr: document.getElementById("set-arr"),
  valArr: document.getElementById("val-arr"),
  setColorblind: document.getElementById("set-colorblind"),
  setKeyBadges: document.getElementById("set-key-badges"),
  setSound: document.getElementById("set-sound"),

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

function isAnyModalOpen() {
  return (
    !dom.modalLesson.classList.contains("hidden") ||
    !dom.modalControls.classList.contains("hidden") ||
    !dom.modalRematch.classList.contains("hidden") ||
    !dom.tacticsModal.classList.contains("hidden")
  );
}

function openLessonModal(stageId) {
  const key = STAGE_LESSONS[stageId] ? stageId : "live_gtr_builder";
  app.lessonStageId = key;
  app.lessonSlideIdx = 0;
  app.lessonFrameIdx = 0;
  app.lessonFrameTimerMs = 0;
  app.seenLessons.add(key);
  renderLessonSlide();
  dom.modalLesson.classList.remove("hidden");
  controller.clearInput();
  syncControllerActive();
}

function closeLessonModal() {
  dom.modalLesson.classList.add("hidden");
  syncControllerActive();
}

function renderLessonSlide() {
  const lesson = STAGE_LESSONS[app.lessonStageId];
  if (!lesson) return;
  const total = lesson.slides.length;
  const slide = lesson.slides[app.lessonSlideIdx];
  if (!slide) return;

  app.lessonFrameIdx = 0;
  app.lessonFrameTimerMs = 0;

  dom.lessonSlidePill.textContent = `CONCEPT BRIEFING · ${app.lessonSlideIdx + 1} / ${total}`;
  dom.lessonTitle.textContent = lesson.title;
  dom.lessonSlideHeading.textContent = slide.heading;
  dom.lessonSlideSub.textContent = slide.caption;

  dom.lessonBullets.innerHTML = "";
  for (const b of slide.bullets) {
    const li = document.createElement("li");
    li.textContent = b;
    dom.lessonBullets.appendChild(li);
  }

  dom.lessonDots.innerHTML = "";
  for (let i = 0; i < total; i++) {
    const d = document.createElement("span");
    d.className = `lesson-dot${i === app.lessonSlideIdx ? " active" : ""}`;
    dom.lessonDots.appendChild(d);
  }

  dom.lessonPrevBtn.classList.toggle("hidden", app.lessonSlideIdx === 0);
  const isLast = app.lessonSlideIdx === total - 1;
  dom.lessonNextBtn.classList.toggle("hidden", isLast);
  dom.lessonPlayBtn.classList.toggle("hidden", !isLast);

  const f = slide.frames[0];
  if (f) {
    dom.lessonFrameCaption.textContent = f.label;
    renderLessonFrame(dom.lessonCanvas, f, performance.now(), app.profile?.keybinds?.colorblind_shapes || false);
  }
}

function syncControllerActive() {
  controller.active =
    app.currentScreen === "arena" &&
    !app.animatingChain &&
    !app.previewMode &&
    !app.sparringPaused &&
    !isAnyModalOpen() &&
    dom.boardStatusBanner.classList.contains("hidden");
}

function showScreen(screenName) {
  app.currentScreen = screenName;
  for (const s of dom.screens) {
    s.classList.toggle("active", s.id === `screen-${screenName}`);
  }
  if (screenName !== "arena") {
    controller.clearInput();
  }
  syncControllerActive();
}

function setMascotMood(mood) {
  app.mascotMood = mood;
  dom.arenaMascotAvatar.innerHTML = renderMascotSvg(mood, 60);
}

function triggerCabinetShake() {
  dom.playfieldFrame.classList.remove("shake");
  void dom.playfieldFrame.offsetWidth;
  dom.playfieldFrame.classList.add("shake");
}

function activePair() {
  return app.queue[0] || null;
}

function updateProfileDisplays() {
  if (!app.profile) return;
  const kb = app.profile.keybinds;
  sound.enabled = kb.sound_enabled;

  const skillEntries = Object.values(app.profile.skills || {});
  const avg = skillEntries.length
    ? Math.round(skillEntries.reduce((s, x) => s + x.mastery, 0) / skillEntries.length)
    : 20;
  const rank = dojoRank(avg);
  const clearedStages = app.liveStages.filter((st) =>
    (app.profile.completed_drills || []).includes(st.id)
  ).length;
  const openMistakes = (app.profile.personal_mistakes || []).filter((m) => !m.resolved).length;

  dom.titleMascot.innerHTML = renderMascotSvg("sparkle", 110);
  dom.titleRankBadge.textContent = `★ ${rank} · ${clearedStages}/${app.liveStages.length} Stages Cleared`;
  dom.stagesRankChip.textContent = `★ ${rank}`;
  dom.titleRematchSub.textContent = openMistakes > 0 ? `${openMistakes} waiting!` : "All clean";
  const keyLabel =
    kb.preset === "asd" ? "ASD Keys" : kb.preset === "arrows" ? "Arrow Keys" : "Custom";
  const feelShort =
    kb.feel_preset === "champions" ? "Champions" : kb.feel_preset === "custom" ? "Custom DAS" : "PPT";
  dom.titlePresetSub.textContent = `${keyLabel} · ${feelShort}`;

  dom.lblAutoGhost.textContent = app.autoGhost ? "ON" : "OFF";
  dom.toggleAutoGhost.classList.toggle("active", app.autoGhost);
  dom.toggleGtrGuide.classList.toggle("active", kb.show_gtr_overlay);
  dom.lblHardDrop.textContent = kb.hard_drop_enabled ? "ON" : "OFF";
  dom.toggleHardDrop.classList.toggle("active", kb.hard_drop_enabled);

  renderKeyStrip();
}

function renderKeyStrip() {
  const kb = app.profile?.keybinds;
  if (!kb) return;
  const hd = kb.hard_drop_enabled
    ? `<span><kbd>${prettyKey(kb.hard_drop)}</kbd> Hard Drop</span>`
    : `<span style="opacity:0.72;"><kbd>${prettyKey(kb.hard_drop)}</kbd> Hard Drop OFF</span>`;
  dom.arenaKeyStrip.innerHTML = `
    <span><kbd>${prettyKey(kb.move_left)}</kbd>/<kbd>${prettyKey(kb.move_right)}</kbd> Move</span>
    <span><kbd>${prettyKey(kb.soft_drop)}</kbd> Drop</span>
    <span><kbd>${prettyKey(kb.rotate_ccw)}</kbd>/<kbd>${prettyKey(kb.rotate_cw)}</kbd> Spin</span>
    ${hd}
    <span><kbd>Esc</kbd> Controls</span>
  `;
}

// Coordinates (%) along the winding SVG Adventure Trail (Nodes 1..4 top L->R, Nodes 5..8 bottom R->L!)
const MAP_NODE_POSITIONS = [
  { left: 14, top: 27 }, // Stage 1
  { left: 37, top: 27 }, // Stage 2
  { left: 61, top: 27 }, // Stage 3
  { left: 85, top: 27 }, // Stage 4
  { left: 83, top: 73 }, // Stage 5 (loops neatly around the right!)
  { left: 60, top: 73 }, // Stage 6
  { left: 37, top: 73 }, // Stage 7
  { left: 14, top: 73 }, // Stage 8
];

function renderStageSelect() {
  if (!app.profile || app.liveStages.length === 0) return;

  // Ensure selectedStageIdx is in range
  if (app.selectedStageIdx < 0 || app.selectedStageIdx >= app.liveStages.length) {
    const firstUnfinished = app.liveStages.findIndex(
      (s) => !(app.profile.completed_drills || []).includes(s.id)
    );
    app.selectedStageIdx = firstUnfinished >= 0 ? firstUnfinished : 0;
  }

  dom.liveStagesGrid.innerHTML = "";
  app.liveStages.forEach((st, idx) => {
    const pos = MAP_NODE_POSITIONS[idx] || { left: 50, top: 50 };
    const cleared = (app.profile.completed_drills || []).includes(st.id);
    const selected = idx === app.selectedStageIdx;
    const isLightColor = st.accent === "#ffd426";

    const node = document.createElement("button");
    node.className = `map-node${selected ? " selected" : ""}${cleared ? " cleared" : ""}`;
    node.style.left = `${pos.left}%`;
    node.style.top = `${pos.top}%`;
    node.style.setProperty("--node-color", st.accent);

    node.innerHTML = `
      ${selected ? `<div class="node-mascot-pin">${renderMascotSvg("sparkle", 48)}</div>` : ""}
      <div class="node-puyo-disc${isLightColor ? " dark-ink" : ""}">
        <span class="node-num">${String(st.number).padStart(2, "0")}</span>
        ${cleared ? `<span class="node-star-stamp">★</span>` : ""}
      </div>
      <span class="node-label">${st.title}</span>
    `;

    node.addEventListener("click", () => {
      if (app.selectedStageIdx === idx) {
        startLiveStage(st);
      } else {
        app.selectedStageIdx = idx;
        sound.move();
        renderStageSelect();
      }
    });
    node.addEventListener("dblclick", () => startLiveStage(st));
    dom.liveStagesGrid.appendChild(node);
  });

  renderStageInspector();
}

function renderStageInspector() {
  const st = app.liveStages[app.selectedStageIdx];
  if (!st || !app.profile) return;
  const cleared = (app.profile.completed_drills || []).includes(st.id);

  dom.siStageNum.textContent = `STAGE ${st.number} OF ${app.liveStages.length}`;
  dom.siStatusPill.textContent = cleared ? "★ CLEARED" : "READY TO PLAY";
  dom.siStatusPill.className = `si-status-pill${cleared ? " done" : ""}`;
  dom.siTitle.textContent = st.title;
  dom.siSubtitle.textContent = st.subtitle;
  dom.siRngChip.textContent = st.rng_note;
  dom.siGoal.textContent = st.goal_text;

  // Draw crisp iconic Puyo diagram of this exact stage's signature pattern!
  const lesson = STAGE_LESSONS[st.id];
  const pickSlide =
    st.id === "live_gtr_builder"
      ? lesson?.slides?.[1]
      : st.id === "live_key_puyo" || st.id === "live_tail_extension"
        ? lesson?.slides?.[1]
        : lesson?.slides?.[0];
  const sampleFrame = pickSlide?.frames?.[pickSlide.frames.length - 1];
  if (sampleFrame) {
    renderLessonFrame(
      dom.siPreviewCanvas,
      sampleFrame,
      performance.now(),
      app.profile?.keybinds?.colorblind_shapes || false
    );
  }
}

function renderRematchModal() {
  if (!app.profile) return;
  const cb = app.profile.keybinds?.colorblind_shapes || false;
  const list = app.profile.personal_mistakes || [];
  dom.mistakeLabGrid.innerHTML = "";

  if (list.length === 0) {
    dom.mistakeLabGrid.innerHTML = `
      <div class="empty-state">
        <div style="margin-bottom:8px;">${renderMascotSvg("happy", 76)}</div>
        <h3>No Rematches Yet!</h3>
        <p>Play any Dojo Stage, Free Play, or VS Battle! Whenever a misdrop slips past you, I automatically save the board 2 moves earlier right here!</p>
      </div>
    `;
    return;
  }

  for (const pm of list.slice(0, 9)) {
    const card = document.createElement("div");
    card.className = `mistake-card${pm.resolved ? " resolved" : ""}`;
    card.innerHTML = `
      <div class="grade-strip-head">
        <span class="mistake-tag">${pm.tag_label}</span>
        ${pm.resolved ? `<span class="sp-badge done">★ FIXED</span>` : ""}
      </div>
      <div class="mistake-card-body">
        <canvas class="mini-board-canvas" width="66" height="99"></canvas>
        <p>${pm.summary}</p>
      </div>
      <button class="mini-puyo-btn ${pm.resolved ? "mp-white" : "mp-yellow"}">
        ${pm.resolved ? "↻ Replay" : "⚡ Rematch Now!"}
      </button>
    `;
    renderMiniBoard(card.querySelector("canvas"), pm.board_cells, cb);
    card.querySelector("button").addEventListener("click", () => {
      dom.modalRematch.classList.add("hidden");
      startMistakeReplay(pm);
    });
    dom.mistakeLabGrid.appendChild(card);
  }
}

function renderControlsModal() {
  if (!app.profile) return;
  const kb = app.profile.keybinds;

  dom.setHardDrop.checked = kb.hard_drop_enabled;
  const feel = kb.feel_preset || "ppt";
  dom.valFeelLabel.textContent =
    feel === "champions" ? "Champions / Tsu" : feel === "custom" ? "Custom" : "PPT (Faster)";
  dom.feelPptBtn.className = `mini-puyo-btn xs ${feel === "ppt" ? "mp-blue" : "mp-white"}`;
  dom.feelChampionsBtn.className = `mini-puyo-btn xs ${feel === "champions" ? "mp-blue" : "mp-white"}`;
  dom.setDas.value = String(kb.das_ms);
  dom.valDas.textContent = `${kb.das_ms} ms`;
  dom.setArr.value = String(kb.arr_ms);
  dom.valArr.textContent = `${kb.arr_ms} ms`;
  dom.setColorblind.checked = kb.colorblind_shapes;
  dom.setKeyBadges.checked = kb.show_key_badges;
  dom.setSound.checked = kb.sound_enabled;

  document.getElementById("preset-arrows-btn").className =
    `mini-puyo-btn ${kb.preset === "arrows" ? "mp-blue" : "mp-white"}`;
  document.getElementById("preset-asd-btn").className =
    `mini-puyo-btn ${kb.preset === "asd" ? "mp-blue" : "mp-white"}`;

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
      renderControlsModal();
    });
    dom.keybindList.appendChild(row);
  }
}

async function persistKeybinds() {
  if (!app.profile) return;
  try {
    app.profile = await invoke("save_keybinds", { keybinds: app.profile.keybinds });
  } catch (e) {
    console.warn("Save keybinds failed:", e);
  }
  updateProfileDisplays();
  renderControlsModal();
}

function hideBanner() {
  dom.boardStatusBanner.classList.add("hidden");
  syncControllerActive();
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
    el.className = `mini-puyo-btn ${b.cls || "mp-blue"}`;
    el.textContent = b.label;
    el.addEventListener("click", b.onClick);
    dom.bannerActions.appendChild(el);
  }
  dom.boardStatusBanner.classList.remove("hidden");
}

function resetArenaState() {
  app.score = 0;
  app.totalChigiri = 0;
  app.totalChainsFired = 0;
  app.maxSingleChain = 0;
  app.maxStallCleared = 0;
  app.tacticalWins = 0;
  app.movesPlayed = 0;
  app.allClearPending = false;
  app.elapsedSecs = 0;
  app.matchTimerMs = 0;
  app.hintGhost = null;
  app.liveGuidance = null;
  app.lastReview = null;
  app.animatingChain = false;
  app.previewMode = false;
  app.flashSet = null;
  app.history = [];
  app.sparringPaused = false;
  app.stageAlreadyCelebrated = false;
  hideBanner();

  dom.reviewGradePill.textContent = "READY";
  dom.reviewGradePill.className = "grade-pill neutral";
  dom.reviewTagsRow.innerHTML = "";
  dom.reviewFeedback.textContent = "Drop your next pair to get live coaching feedback.";
  dom.reviewActions.classList.add("hidden");
}

function configureCabinets({ showRival, showSparringControls, showTacticsBtn, showGoalPicker }) {
  dom.opponentColumn.classList.toggle("hidden", !showRival);
  dom.sparringControls.classList.toggle("hidden", !showSparringControls);
  dom.btnAnalyzeTactics.classList.toggle("hidden", !showTacticsBtn);
  dom.practiceGoalSelect.classList.toggle("hidden", !showGoalPicker);
}

/**
 * Starts one of the 6 100% Live Random-RNG Dojo Stages!
 */
async function startLiveStage(stageInfo) {
  app.arenaMode = "stage";
  app.activeStage = stageInfo;
  app.activeMistake = null;
  app.returnScreen = "stages";
  resetArenaState();

  const seed = Date.now() ^ Math.floor(Math.random() * 999999);
  const setup = await invoke("start_live_stage", { stageId: stageInfo.id, seed });
  app.coachGoal = setup.goal;
  app.board = [...setup.board_cells];
  app.opponentBoard = [...setup.opponent_cells];
  app.incomingGarbage = setup.incoming_garbage;
  app.opponentIncoming = 0;

  const sharedBag = generatePptQueue(120);
  app.queue = sharedBag.map((p) => ({ ...p }));
  app.opponentQueue = sharedBag.map((p) => ({ ...p }));
  app.aiTurnTimerMs = 0;
  app.opponentIntent = stageInfo.has_rival ? "Prepping a poke..." : "";

  controller.spawn(app.queue[0]);

  dom.arenaModeBadge.textContent = `STAGE ${stageInfo.number} · ${stageInfo.title.toUpperCase()}`;
  dom.coachCardEyebrow.textContent = `STAGE ${stageInfo.number} SETUP`;
  dom.coachObjective.textContent = stageInfo.goal_text;
  dom.oppTitleBadge.textContent = "RIVAL";
  dom.btnPauseMatch.textContent = "⏸ Pause";

  configureCabinets({
    showRival: stageInfo.has_rival,
    showSparringControls: stageInfo.has_rival,
    showTacticsBtn: stageInfo.has_rival,
    showGoalPicker: false,
  });

  showScreen("arena");
  await refreshDiagnosisAndGuidance();
  if (!app.seenLessons.has(stageInfo.id)) {
    openLessonModal(stageInfo.id);
  }
}

async function startFreePlay() {
  app.arenaMode = "freeplay";
  app.activeStage = null;
  app.activeMistake = null;
  app.returnScreen = "title";
  resetArenaState();

  app.board = new Array(84).fill(0);
  app.opponentBoard = new Array(84).fill(0);
  app.incomingGarbage = 0;
  app.opponentIncoming = 0;
  app.queue = generatePptQueue(120);
  controller.spawn(app.queue[0]);

  dom.arenaModeBadge.textContent = "✨ ENDLESS FREE PLAY";
  dom.coachCardEyebrow.textContent = "LIVE COACH FOCUS";
  dom.coachObjective.textContent =
    "Practice GTR, transitions, keys, and tails at your own pace.";

  configureCabinets({
    showRival: false,
    showSparringControls: false,
    showTacticsBtn: false,
    showGoalPicker: true,
  });

  showScreen("arena");
  await refreshDiagnosisAndGuidance();
}

async function startVsBattle() {
  app.arenaMode = "vs";
  app.activeStage = null;
  app.activeMistake = null;
  app.returnScreen = "title";
  app.coachGoal = "balanced_gtr";
  resetArenaState();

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

  dom.arenaModeBadge.textContent = "⚔ VS RIVAL BATTLE";
  dom.oppTitleBadge.textContent = `RIVAL · ${app.aiStyle.replace("_", " ").toUpperCase()}`;
  dom.coachCardEyebrow.textContent = "LIVE BATTLE FOCUS";
  dom.coachObjective.textContent =
    "Battle the CPU and tap Counter? anytime garbage appears to compare all 4 responses.";
  dom.btnPauseMatch.textContent = "⏸ Pause";

  configureCabinets({
    showRival: true,
    showSparringControls: true,
    showTacticsBtn: true,
    showGoalPicker: true,
  });

  showScreen("arena");
  await refreshDiagnosisAndGuidance();
}

async function startMistakeReplay(pm) {
  app.arenaMode = "mistake";
  app.activeStage = null;
  app.activeMistake = pm;
  app.returnScreen = "title";
  app.coachGoal = "balanced_gtr";
  resetArenaState();

  app.board = [...pm.board_cells];
  app.opponentBoard = new Array(84).fill(0);
  app.incomingGarbage = pm.incoming_garbage || 0;
  app.opponentIncoming = 0;
  app.queue = [...pm.queue.map((p) => ({ axis: p.axis, child: p.child })), ...generatePptQueue(24)];
  controller.spawn(app.queue[0]);

  dom.arenaModeBadge.textContent = "💡 REMATCH LAB";
  dom.coachCardEyebrow.textContent = `REMATCH · ${pm.tag_label.toUpperCase()}`;
  dom.coachObjective.textContent = `Rewound 2 moves before your earlier slip! Land a clean Good or Brilliant drop here to beat your old line!`;

  configureCabinets({
    showRival: false,
    showSparringControls: false,
    showTacticsBtn: pm.incoming_garbage > 0,
    showGoalPicker: false,
  });

  showScreen("arena");
  await refreshDiagnosisAndGuidance();
}

/**
 * Runs BOTH board diagnosis AND real-time pre-drop random-RNG coaching for the newly spawned piece!
 */
async function refreshDiagnosisAndGuidance() {
  const pair = activePair();
  try {
    app.diagnosis = await invoke("diagnose_board_state", {
      boardCells: app.board,
      elapsedSecs: app.elapsedSecs,
    });
    if (!dom.opponentColumn.classList.contains("hidden")) {
      app.opponentDiagnosis = await invoke("diagnose_board_state", {
        boardCells: app.opponentBoard,
        elapsedSecs: app.elapsedSecs,
      });
    } else {
      app.opponentDiagnosis = null;
    }

    if (pair) {
      const stageId = app.activeStage ? app.activeStage.id : "freeplay";
      app.liveGuidance = await invoke("get_live_turn_guidance", {
        boardCells: app.board,
        opponentCells: app.opponentBoard,
        active: pair,
        next1: app.queue[1] || null,
        next2: app.queue[2] || null,
        stageId,
        goal: app.coachGoal,
        incomingGarbage: app.incomingGarbage,
        movesPlayed: app.movesPlayed,
        totalChigiri: app.totalChigiri,
        maxStallCleared: app.maxStallCleared,
        tacticalWins: app.tacticalWins,
        maxChainFired: app.maxSingleChain,
        elapsedSecs: app.elapsedSecs,
      });

      applyLiveGuidanceUI(app.liveGuidance);
    }
  } catch (e) {
    console.warn("Diagnosis/Guidance failed:", e);
  }
  updateArenaHUD();
}

async function applyLiveGuidanceUI(g) {
  if (!g) return;
  dom.liveActionBadge.textContent = g.action_badge;
  dom.liveActionBadge.className = `action-sticker tone-${g.badge_tone}`;
  dom.liveCoachLine.textContent = g.coach_line;
  setMascotMood(g.mood || "happy");

  dom.hudProgressLabel.textContent = g.stage_progress_label;
  dom.hudProgressPct.textContent = `${g.stage_progress_pct}%`;
  dom.hudProgressFill.style.width = `${g.stage_progress_pct}%`;

  // Render live 3-step conceptual setup checklist!
  if (dom.liveChecklist && Array.isArray(g.checklist)) {
    dom.liveChecklist.innerHTML = "";
    for (const step of g.checklist) {
      const row = document.createElement("div");
      row.className = `check-step${step.done ? " done" : step.active ? " active" : ""}`;
      const mark = step.done ? "✓" : step.active ? "▶" : "○";
      row.innerHTML = `<span class="check-box-icon">${mark}</span><span>${step.label}</span>`;
      dom.liveChecklist.appendChild(row);
    }
  }

  // Only draw ghost when player explicitly enables training wheels (OFF by default!)
  if (app.autoGhost && g.recommended_placement) {
    app.hintGhost = g.recommended_placement;
  } else {
    app.hintGhost = null;
  }

  // Celebrate Live RNG Stage Clear!
  if (app.arenaMode === "stage" && app.activeStage && g.stage_cleared && !app.stageAlreadyCelebrated) {
    app.stageAlreadyCelebrated = true;
    sound.passDrill();
    triggerCabinetShake();
    try {
      const [newProf, newRec] = await invoke("mark_live_stage_cleared", {
        stageId: app.activeStage.id,
        skillKey: app.activeStage.skill_key,
      });
      app.profile = newProf;
      app.recommendedSkill = newRec;
      updateProfileDisplays();
    } catch (e) {
      console.warn("Mark stage cleared failed:", e);
    }

    const nextStage = app.liveStages.find((s) => s.number === app.activeStage.number + 1);
    showBanner("pass", `★ STAGE ${app.activeStage.number} CLEAR!`, g.clear_message, [
      ...(nextStage
        ? [{ label: `▶ Stage ${nextStage.number}: ${nextStage.title}`, cls: "mp-green", onClick: () => startLiveStage(nextStage) }]
        : []),
      { label: "Keep Playing This Board", cls: "mp-blue", onClick: () => hideBanner() },
      { label: "↻ Replay Stage", cls: "mp-yellow", onClick: () => startLiveStage(app.activeStage) },
    ]);
  }
}

function updateArenaHUD() {
  const diag = app.diagnosis;
  const pot = diag?.best_trigger?.chains || 0;
  dom.telePotential.textContent = pot > 0 ? `${pot}ch` : "0";
  if (diag?.best_trigger) {
    const pal = PALETTE[diag.best_trigger.color];
    dom.teleTrigger.textContent = `${pal?.name?.[0] || "?"} C${diag.best_trigger.col + 1}`;
  } else {
    dom.teleTrigger.textContent = "--";
  }
  dom.teleScore.textContent = String(app.score);

  const dl = diag?.danger_level || 0;
  dom.playfieldFrame.classList.toggle("danger-glow", dl >= 2);
  dom.playfieldFrame.classList.toggle("chain-armed", dl < 2 && pot >= 4);

  renderNuisanceTray(dom.playerNuisanceTray, app.incomingGarbage);
  renderNuisanceTray(dom.oppNuisanceTray, app.opponentIncoming);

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

function pushSnapshot() {
  app.history.push({
    board: [...app.board],
    queue: app.queue.map((p) => ({ ...p })),
    score: app.score,
    totalChigiri: app.totalChigiri,
    totalChainsFired: app.totalChainsFired,
    maxSingleChain: app.maxSingleChain,
    maxStallCleared: app.maxStallCleared,
    tacticalWins: app.tacticalWins,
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
  app.maxStallCleared = snap.maxStallCleared;
  app.tacticalWins = snap.tacticalWins;
  app.movesPlayed = snap.movesPlayed;
  app.incomingGarbage = snap.incomingGarbage;
  app.hintGhost = null;
  controller.spawn(app.queue[0]);
  await refreshDiagnosisAndGuidance();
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function animateChainSteps(steps) {
  if (!steps || steps.length === 0) return;
  app.animatingChain = true;
  syncControllerActive();

  for (const st of steps) {
    const fset = new Set();
    for (const [x, y] of st.cleared_cells) fset.add(`${x},${y}`);
    for (const [x, y] of st.cleared_garbage) fset.add(`${x},${y}`);
    app.flashSet = fset;
    sound.chainPop(st.step);
    if (st.step >= 3) {
      setMascotMood("cheer");
      triggerCabinetShake();
    }
    showCallout(st.step >= 4 ? `✨ ${st.step} CHAIN!! ✨` : `${st.step} CHAIN!`);
    await sleep(220);
    spawnParticlesForCleared(st.cleared_cells);
    app.flashSet = null;
    app.board = [...st.board_after];
    app.lastBounceMs = performance.now();
    await sleep(140);
  }

  app.animatingChain = false;
  syncControllerActive();
}

async function handlePieceLocked(placement) {
  const pair = app.queue[0];
  if (!pair) return;

  const boardBefore = [...app.board];
  const next1 = app.queue[1] || null;
  const next2 = app.queue[2] || null;
  const incomingBefore = app.incomingGarbage;
  const prevGuidance = app.liveGuidance;

  pushSnapshot();
  app.hintGhost = null;
  app.lastBounceMs = performance.now();
  app.animatingChain = true;
  syncControllerActive();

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
    console.error("Placement error:", err);
    app.animatingChain = false;
    controller.spawn(pair);
    syncControllerActive();
    return;
  }

  if (stepRes.chain.steps.length > 0) {
    await animateChainSteps(stepRes.chain.steps);
  }

  app.board = stepRes.board_after;
  app.diagnosis = stepRes.diagnosis;
  app.score += stepRes.chain.total_score;
  if (stepRes.chigiri > 0) {
    app.totalChigiri += 1;
    if (app.activeStage?.id === "live_plan_ahead" && stepRes.chain.chains === 0) {
      showCallout("CLIFF SPLIT! Try vertical or even cols");
    }
  }
  app.totalChainsFired += stepRes.chain.chains;
  app.maxSingleChain = Math.max(app.maxSingleChain, stepRes.chain.chains);
  app.movesPlayed += 1;
  app.allClearPending = stepRes.chain.all_clear
    ? true
    : stepRes.chain.chains > 0
      ? false
      : app.allClearPending;

  // Track clean side stall for Stage 5!
  const remPot = stepRes.diagnosis?.best_trigger?.chains || 0;
  if (stepRes.chain.chains >= 2 && stepRes.chain.chains <= 3 && remPot >= 3) {
    app.maxStallCleared = Math.max(app.maxStallCleared, stepRes.chain.chains);
  }

  if (stepRes.chain.all_clear) {
    showCallout("🌟 ALL CLEAR! +2100");
    triggerCabinetShake();
  } else if (stepRes.chain.chains >= 2) {
    showCallout(`${stepRes.chain.chains} CHAIN · +${stepRes.chain.nuisance}`);
  }

  // Advance random RNG queue (replenish endlessly!)
  app.queue.shift();
  if (app.queue.length < 14) {
    app.queue.push(...generatePptQueue(48));
  }

  // Garbage exchange in VS Battle & Stage 6!
  let toppedOut = stepRes.topped_out;
  const isRivalMode =
    app.arenaMode === "vs" || (app.arenaMode === "stage" && app.activeStage?.has_rival);

  if (isRivalMode) {
    if (stepRes.chain.nuisance > 0) {
      if (app.incomingGarbage >= stepRes.chain.nuisance) {
        app.incomingGarbage -= stepRes.chain.nuisance;
      } else {
        const surplus = stepRes.chain.nuisance - app.incomingGarbage;
        app.incomingGarbage = 0;
        app.opponentIncoming += surplus;
      }
      // Credit smart counter or stall decision!
      if (incomingBefore >= 5 && !toppedOut) {
        app.tacticalWins += 1;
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
        triggerCabinetShake();
        sound.garbageDrop();

        // Credit smart Uke (accepting small garbage cleanly when Coach recommended eating it!)
        if (!toppedOut && incomingBefore <= 12 && prevGuidance?.action_badge?.includes("EAT")) {
          app.tacticalWins += 1;
        }
      } catch (e) {
        console.warn("Garbage drop failed:", e);
      }
    }
  }

  // Live Lookahead Move Review & Auto Mistake Capture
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
    renderReviewStrip(reviewResp.review);
    updateProfileDisplays();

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
      updateProfileDisplays();
      sound.passDrill();
      showBanner(
        "pass",
        "Rematch Crushed!! ✨",
        `Clean ${reviewResp.review.grade.toUpperCase()} move! You beat your old line!`,
        [
          { label: "Keep Playing", cls: "mp-green", onClick: () => hideBanner() },
          { label: "Back to Title", cls: "mp-white", onClick: () => showScreen("title") },
        ]
      );
    }
  } catch (e) {
    console.warn("Move review failed:", e);
  }

  if (toppedOut) {
    sound.blunder();
    setMascotMood("sweat");
    showBanner(
      "fail",
      isRivalMode ? "Rival Took That Round!" : "Column 3 Topped Out!",
      "No sweat! Rewind 2 moves to try a different escape, or restart cleanly.",
      [
        { label: "↩ Rewind 2 Moves", cls: "mp-yellow", onClick: () => rewindMoves(2) },
        { label: "↻ Restart", cls: "mp-blue", onClick: () => restartCurrentArena() },
      ]
    );
  }

  app.animatingChain = false;
  if (dom.boardStatusBanner.classList.contains("hidden") && app.queue.length > 0) {
    controller.spawn(app.queue[0]);
    syncControllerActive();
  }
  await refreshDiagnosisAndGuidance();
}

function renderReviewStrip(review) {
  const map = {
    brilliant: "✨ BRILLIANT",
    good: "★ NICE",
    inaccuracy: "OKAY",
    mistake: "OOPSIE",
    blunder: "WHOA!",
  };
  dom.reviewGradePill.textContent = map[review.grade] || review.grade.toUpperCase();
  dom.reviewGradePill.className = `grade-pill ${review.grade}`;

  const tagNames = {
    buried_trigger: "Buried Trigger",
    ignored_next_queue: "Better Lookahead",
    choked_col3: "Col 3 Blocked",
    broken_gtr_conflict: "Sock Color Leak",
    premature_pop: "Early Pop",
    missed_key_bridge: "Missed Key Puyo",
    excessive_chigiri: "Cliff Split",
    top_out_risk: "Danger Col 3",
    overcommitted_counter: "Saved Main?",
    failed_to_counter: "Counter Timing",
  };
  dom.reviewTagsRow.innerHTML = "";
  for (const tag of review.mistake_tags || []) {
    const span = document.createElement("span");
    span.className = "mistake-tag";
    span.textContent = tagNames[tag] || tag.replace(/_/g, " ");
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

async function previewLiveChain() {
  if (app.animatingChain || app.previewMode) return;
  const bt = app.diagnosis?.best_trigger;
  if (!bt) {
    showCallout("No trigger ready yet!");
    return;
  }
  app.previewMode = true;
  syncControllerActive();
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
      await sleep(300);
      spawnParticlesForCleared(st.cleared_cells);
      app.flashSet = null;
      app.board = [...st.board_after];
      app.lastBounceMs = performance.now();
      await sleep(165);
    }
    if (res.chains > 0) {
      showCallout(`${res.chains} CH · +${res.nuisance} GARBAGE!`);
      await sleep(450);
    }
  } catch (e) {
    console.warn("Preview failed:", e);
  }

  app.board = savedBoard;
  app.flashSet = null;
  app.previewMode = false;
  syncControllerActive();
}

async function openTacticsAnalyzer() {
  const pair = activePair();
  if (!pair) return;

  const prevPaused = app.sparringPaused;
  app.sparringPaused = true;
  syncControllerActive();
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
          <span>Left: <strong>${br.remaining_main_chains} ch</strong></span>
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
    syncControllerActive();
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
    syncControllerActive();
  };
}

async function stepOpponentAi() {
  const isRivalMode =
    app.arenaMode === "vs" || (app.arenaMode === "stage" && app.activeStage?.has_rival);
  if (
    !isRivalMode ||
    app.sparringPaused ||
    isAnyModalOpen() ||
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
    if (app.opponentQueue.length < 14) {
      app.opponentQueue.push(...generatePptQueue(48));
    }

    let oppTopped = stepRes.topped_out;
    let garbageArrivedForPlayer = false;
    if (stepRes.chain.nuisance > 0) {
      if (app.opponentIncoming >= stepRes.chain.nuisance) {
        app.opponentIncoming -= stepRes.chain.nuisance;
      } else {
        const sent = stepRes.chain.nuisance - app.opponentIncoming;
        app.opponentIncoming = 0;
        app.incomingGarbage += sent;
        garbageArrivedForPlayer = true;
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
      if (app.arenaMode === "stage" && app.activeStage && !app.stageAlreadyCelebrated) {
        app.stageAlreadyCelebrated = true;
        const [newProf, newRec] = await invoke("mark_live_stage_cleared", {
          stageId: app.activeStage.id,
          skillKey: app.activeStage.skill_key,
        });
        app.profile = newProf;
        app.recommendedSkill = newRec;
        updateProfileDisplays();
      }
      showBanner("pass", "RIVAL KO!! ✨", "Awesome win! Ready for another round?", [
        { label: "⚔ Play Again", cls: "mp-green", onClick: () => restartCurrentArena() },
        { label: "Stage Select", cls: "mp-white", onClick: () => { renderStageSelect(); showScreen("stages"); } },
      ]);
    } else if (garbageArrivedForPlayer) {
      // Immediately update live Counter vs Eat guidance the instant rival sends garbage!
      await refreshDiagnosisAndGuidance();
    } else {
      updateArenaHUD();
    }
  } catch (e) {
    console.warn("AI step failed:", e);
  }
}

function restartCurrentArena() {
  if (app.arenaMode === "stage" && app.activeStage) {
    startLiveStage(app.activeStage);
  } else if (app.arenaMode === "mistake" && app.activeMistake) {
    startMistakeReplay(app.activeMistake);
  } else if (app.arenaMode === "vs") {
    startVsBattle();
  } else {
    startFreePlay();
  }
}

function mainLoop(nowMs) {
  const dt = Math.min(50, nowMs - app.lastFrameMs);
  app.lastFrameMs = nowMs;

  if (app.backdrop) {
    app.backdrop.render(nowMs, dt, app.currentScreen === "title");
  }

  // Animate Visual Lesson Chalkboard smoothly when open!
  if (!dom.modalLesson.classList.contains("hidden") && app.lessonStageId) {
    const lesson = STAGE_LESSONS[app.lessonStageId];
    const slide = lesson?.slides?.[app.lessonSlideIdx];
    if (slide && slide.frames.length > 0) {
      const curFrame = slide.frames[app.lessonFrameIdx % slide.frames.length];
      app.lessonFrameTimerMs += dt;
      if (slide.frames.length > 1 && app.lessonFrameTimerMs >= (curFrame.duration || 1400)) {
        app.lessonFrameTimerMs = 0;
        app.lessonFrameIdx = (app.lessonFrameIdx + 1) % slide.frames.length;
        const nextF = slide.frames[app.lessonFrameIdx];
        dom.lessonFrameCaption.textContent = nextF.label;
      }
      renderLessonFrame(
        dom.lessonCanvas,
        slide.frames[app.lessonFrameIdx % slide.frames.length],
        nowMs,
        app.profile?.keybinds?.colorblind_shapes || false
      );
    }
  }

  if (app.currentScreen === "arena") {
    const isPlaying =
      !app.animatingChain &&
      !app.previewMode &&
      !app.sparringPaused &&
      !isAnyModalOpen() &&
      dom.boardStatusBanner.classList.contains("hidden");

    if (isPlaying) {
      const isRivalMode =
        app.arenaMode === "vs" || (app.arenaMode === "stage" && app.activeStage?.has_rival);
      // Gentle comfortable gravity during coaching stages, crisp PPT tempo in VS Battle!
      const grav = isRivalMode ? 1.45 : app.arenaMode === "stage" ? 0.52 : 0.95;
      controller.update(dt, grav);

      app.matchTimerMs += dt;
      if (app.matchTimerMs >= 1000) {
        app.matchTimerMs -= 1000;
        app.elapsedSecs += 1;
      }

      if (isRivalMode) {
        const aiInterval =
          app.aiStyle === "beginner" ? 2800 : app.aiStyle === "harasser" ? 2100 : 1800;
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
      throwToSide: Boolean(app.liveGuidance?.throw_to_side),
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

function openControlsModal() {
  renderControlsModal();
  dom.modalControls.classList.remove("hidden");
  syncControllerActive();
}

function closeControlsModal() {
  app.listeningKeyField = null;
  dom.modalControls.classList.add("hidden");
  syncControllerActive();
}

function wireEvents() {
  window.addEventListener("resize", () => {
    if (app.backdrop) app.backdrop.resize();
  });

  // Title Menu
  document.getElementById("menu-stages-btn").addEventListener("click", () => {
    renderStageSelect();
    showScreen("stages");
  });
  document.getElementById("menu-freeplay-btn").addEventListener("click", () => startFreePlay());
  document.getElementById("menu-vs-btn").addEventListener("click", () => startVsBattle());
  document.getElementById("menu-rematch-btn").addEventListener("click", () => {
    renderRematchModal();
    dom.modalRematch.classList.remove("hidden");
  });
  document.getElementById("menu-controls-btn").addEventListener("click", () => openControlsModal());

  // Stage Select HUD & Inspector Actions
  document.getElementById("stages-back-btn").addEventListener("click", () => {
    updateProfileDisplays();
    showScreen("title");
  });
  document.getElementById("stages-controls-btn").addEventListener("click", () => openControlsModal());
  dom.siPlayBtn.addEventListener("click", () => {
    const st = app.liveStages[app.selectedStageIdx];
    if (st) startLiveStage(st);
  });
  dom.siLessonBtn.addEventListener("click", () => {
    const st = app.liveStages[app.selectedStageIdx];
    if (st) openLessonModal(st.id);
  });

  // Arena HUD
  document.getElementById("arena-back-btn").addEventListener("click", () => {
    if (app.returnScreen === "stages") {
      renderStageSelect();
      showScreen("stages");
    } else {
      updateProfileDisplays();
      showScreen("title");
    }
  });
  document.getElementById("arena-controls-btn").addEventListener("click", () => openControlsModal());

  dom.btnOpenLesson.addEventListener("click", () => {
    const targetId = app.activeStage
      ? app.activeStage.id
      : app.coachGoal === "transition"
        ? "live_transition"
        : app.coachGoal === "key_puyo"
          ? "live_key_puyo"
          : app.coachGoal === "stall_harass"
            ? "live_stalling"
            : app.arenaMode === "vs"
              ? "live_counter_vs_accept"
              : "live_gtr_builder";
    openLessonModal(targetId);
  });
  dom.lessonPrevBtn.addEventListener("click", () => {
    if (app.lessonSlideIdx > 0) {
      app.lessonSlideIdx -= 1;
      renderLessonSlide();
    }
  });
  dom.lessonNextBtn.addEventListener("click", () => {
    const lesson = STAGE_LESSONS[app.lessonStageId];
    if (lesson && app.lessonSlideIdx + 1 < lesson.slides.length) {
      app.lessonSlideIdx += 1;
      renderLessonSlide();
    }
  });
  dom.lessonPlayBtn.addEventListener("click", () => {
    const targetId = app.lessonStageId;
    closeLessonModal();
    if (app.currentScreen === "stages" && targetId) {
      const st = app.liveStages.find((s) => s.id === targetId);
      if (st) startLiveStage(st);
    }
  });
  dom.lessonSkipBtn.addEventListener("click", () => closeLessonModal());

  dom.toggleAutoGhost.addEventListener("click", () => {
    app.autoGhost = !app.autoGhost;
    app.hintGhost = app.autoGhost ? app.liveGuidance?.recommended_placement || null : null;
    updateProfileDisplays();
  });
  dom.toggleGtrGuide.addEventListener("click", () => {
    app.profile.keybinds.show_gtr_overlay = !app.profile.keybinds.show_gtr_overlay;
    persistKeybinds();
  });
  dom.toggleHardDrop.addEventListener("click", () => {
    app.profile.keybinds.hard_drop_enabled = !app.profile.keybinds.hard_drop_enabled;
    persistKeybinds();
  });

  // Cabinet Side Pod Actions
  dom.btnHint.addEventListener("click", () => {
    if (app.liveGuidance?.recommended_placement) {
      app.hintGhost = app.liveGuidance.recommended_placement;
      setMascotMood("sparkle");
    }
  });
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
    refreshDiagnosisAndGuidance();
  });

  dom.aiStyleSelect.addEventListener("change", (e) => {
    app.aiStyle = e.target.value;
    dom.oppTitleBadge.textContent = `RIVAL · ${app.aiStyle.replace("_", " ").toUpperCase()}`;
  });

  dom.btnPauseMatch.addEventListener("click", () => {
    app.sparringPaused = !app.sparringPaused;
    dom.btnPauseMatch.textContent = app.sparringPaused ? "▶ Resume" : "⏸ Pause";
    syncControllerActive();
  });

  // Modals
  document.getElementById("controls-close-btn").addEventListener("click", () => closeControlsModal());
  document.getElementById("rematch-close-btn").addEventListener("click", () => {
    dom.modalRematch.classList.add("hidden");
    syncControllerActive();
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
  dom.feelPptBtn.addEventListener("click", () => {
    app.profile.keybinds.feel_preset = FEEL_PRESETS.ppt.feel_preset;
    app.profile.keybinds.das_ms = FEEL_PRESETS.ppt.das_ms;
    app.profile.keybinds.arr_ms = FEEL_PRESETS.ppt.arr_ms;
    persistKeybinds();
  });
  dom.feelChampionsBtn.addEventListener("click", () => {
    app.profile.keybinds.feel_preset = FEEL_PRESETS.champions.feel_preset;
    app.profile.keybinds.das_ms = FEEL_PRESETS.champions.das_ms;
    app.profile.keybinds.arr_ms = FEEL_PRESETS.champions.arr_ms;
    persistKeybinds();
  });
  dom.setDas.addEventListener("input", (e) => {
    app.profile.keybinds.das_ms = Number(e.target.value);
    app.profile.keybinds.feel_preset = "custom";
    dom.valDas.textContent = `${app.profile.keybinds.das_ms} ms`;
    dom.valFeelLabel.textContent = "Custom";
  });
  dom.setDas.addEventListener("change", () => persistKeybinds());
  dom.setArr.addEventListener("input", (e) => {
    app.profile.keybinds.arr_ms = Number(e.target.value);
    app.profile.keybinds.feel_preset = "custom";
    dom.valArr.textContent = `${app.profile.keybinds.arr_ms} ms`;
    dom.valFeelLabel.textContent = "Custom";
  });
  dom.setArr.addEventListener("change", () => persistKeybinds());
  dom.setColorblind.addEventListener("change", (e) => {
    app.profile.keybinds.colorblind_shapes = e.target.checked;
    persistKeybinds();
    updateArenaHUD();
  });
  dom.setKeyBadges.addEventListener("change", (e) => {
    app.profile.keybinds.show_key_badges = e.target.checked;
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
    updateProfileDisplays();
    renderStageSelect();
    renderRematchModal();
  });

  // Global Keyboard Events
  window.addEventListener("keydown", (e) => {
    if (app.listeningKeyField && !dom.modalControls.classList.contains("hidden")) {
      e.preventDefault();
      if (e.code !== "Escape") {
        app.profile.keybinds[app.listeningKeyField] = e.code;
        app.profile.keybinds.preset = "custom";
        persistKeybinds();
      }
      app.listeningKeyField = null;
      renderControlsModal();
      return;
    }

    if (e.code === "Escape") {
      if (!dom.modalLesson.classList.contains("hidden")) {
        closeLessonModal();
      } else if (!dom.modalControls.classList.contains("hidden")) {
        closeControlsModal();
      } else if (!dom.modalRematch.classList.contains("hidden")) {
        dom.modalRematch.classList.add("hidden");
        syncControllerActive();
      } else if (!dom.tacticsModal.classList.contains("hidden")) {
        dom.tacticsCloseBtn.click();
      } else if (app.currentScreen === "arena") {
        openControlsModal();
      }
      return;
    }

    if (app.currentScreen === "stages" && !isAnyModalOpen()) {
      if (e.code === "ArrowRight" || e.code === "KeyD") {
        e.preventDefault();
        app.selectedStageIdx = (app.selectedStageIdx + 1) % app.liveStages.length;
        sound.move();
        renderStageSelect();
        return;
      }
      if (e.code === "ArrowLeft" || e.code === "KeyA") {
        e.preventDefault();
        app.selectedStageIdx = (app.selectedStageIdx + app.liveStages.length - 1) % app.liveStages.length;
        sound.move();
        renderStageSelect();
        return;
      }
      if (e.code === "Enter" || e.code === "Space") {
        e.preventDefault();
        const st = app.liveStages[app.selectedStageIdx];
        if (st) startLiveStage(st);
        return;
      }
    }

    if (app.currentScreen !== "arena" || isAnyModalOpen()) return;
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
  app.backdrop = new GameBackdropRenderer(dom.bgCanvas);
  wireEvents();
  try {
    const boot = await invoke("get_bootstrap");
    app.profile = boot.profile;
    app.recommendedSkill = boot.recommended_skill;
    app.liveStages = boot.live_stages || [];
  } catch (err) {
    console.error("Bootstrap error:", err);
  }
  setMascotMood("happy");
  const firstUnfinished = app.liveStages.findIndex(
    (s) => !(app.profile?.completed_drills || []).includes(s.id)
  );
  app.selectedStageIdx = firstUnfinished >= 0 ? firstUnfinished : 0;
  updateProfileDisplays();
  renderStageSelect();
  requestAnimationFrame(mainLoop);
}

init();
