import {
  fetchCatalog,
  fetchDetails,
  searchCatalog,
  findSources,
  findSubtitles,
  findIntroSegments,
  detectMultiEpisodeCoverage,
  detectSingleSlotRemap,
  detectBestMultiEpisodeCoverage,
  formatCoverageTitle,
  buildEpisodeCardGroups,
  getCachedSeasonCoverages,
  getCachedSeasonGroups,
  getCachedCoverageForFile,
  getCachedCoverageForAnchor,
  getSetNumberForAnchor,
  resolveSeasonEpisodeGroups,
  resolveNextEpisode,
  resolvePrevEpisode,
  streamQuality,
  streamMagnet,
  streamDedupKey,
  streamDetailSummary,
  isMatureTitle,
  deriveMovieAdvisory,
  languageName,
  filterOutAnimeTitles,
  compareSemver,
  fetchRemoteNotice,
  SIMKL_CLIENT_ID,
  SIMKL_REDIRECT_URI,
  createSimklPkcePair,
  simklExchangePkceCode,
  simklStartPin,
  simklPollPin,
  simklProfile,
  simklMarkWatched,
  simklRemoveWatched,
  simklAddWatchlist,
  simklRemoveFromList,
  simklRateTitle,
  simklFetchLibrarySnapshot,
  runMovieDiagnostics,
} from "./api.js";

const invoke = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);
const listen = (ev, cb) => window.__TAURI__.event.listen(ev, cb);
const emit = (ev, payload) => window.__TAURI__.event.emit(ev, payload);

const HOME_FILTERS = [
  "All", "Movies", "TV Shows", "Cartoons", "Action", "Comedy",
  "Sci-Fi", "Thriller", "Horror", "Drama", "Crime", "Romance", "Family",
];

const SEARCH_EXPLORE_CHIPS = [
  "For You", "Trending Now", "New Releases", "Top Rated", "Movies", "TV Shows",
  "Cartoons", "Action", "Sci-Fi", "Comedy", "Thriller", "Horror", "Romance", "Family",
];

const LIST_TABS = [
  { id: "downloads", label: "Downloads" },
  { id: "watching", label: "Watching" },
  { id: "plantowatch", label: "Plan to Watch" },
  { id: "completed", label: "Completed" },
  { id: "hold", label: "On Hold" },
  { id: "dropped", label: "Dropped" },
];

const SORT_OPTIONS = [
  { id: "recent_added", label: "Recently Added" },
  { id: "recent_released", label: "Newest Release" },
  { id: "rating_released", label: "Rating, Then Released" },
  { id: "rating_added", label: "Rating, Then Added" },
  { id: "rating_alpha", label: "Rating, Then A-Z" },
  { id: "alpha", label: "Alphabetical (A-Z)" },
];

const SUB_SIZES = [
  { label: "Small", scale: 0.8 },
  { label: "Normal", scale: 1.0 },
  { label: "Large", scale: 1.25 },
  { label: "XL", scale: 1.45 },
];

const APP_WHATS_NEW = {
  headline: "What's New in Nanami Movies",
  items: [
    "Earbud, Bluetooth & Windows media keys now control Play/Pause, Next/Previous, and Now Playing via native Windows SMTC.",
    "Resilient Offline Downloads: Pause, Resume, Retry, or Cancel downloads anytime, with automatic resume when your connection returns.",
    "Slow-Buffering Helper: offers a one-click Download Instead bar below controls (never overlapping the video) and switches smoothly to Play Offline Copy.",
    "Added +85s quick skip across Theater, Fullscreen HUD, and Picture-in-Picture, plus 0.5x playback speed.",
    "Improved Cartoons filtering, accurate TV watched badges, fixed Explore All pagination, live What's New & optional testing Rotator updates.",
  ],
};

const state = {
  tab: "home",
  detailStack: [],
  homeFilter: "All",
  homeCache: new Map(),
  heroIndex: 0,
  heroTimer: null,
  listSubTab: "downloads",
  listKindFilter: "ALL",
  listSort: "recent_added",
  searchQuery: "",
  searchKindFilter: "ALL",
  searchExploreChip: "For You",
  searchExploreCache: new Map(),
  searchResults: [],
  searching: false,
  searchError: false,

  saved: {},       // refKey -> { title, status, updatedAt }
  ratings: {},     // refKey -> 1..10
  progress: {},    // progressKey or slotResumeKey -> { ... }
  vaultMeta: {},   // imdbId -> full MovieTitle snapshot for offline Title Page
  sourceMemory: {},// seriesImdbId -> { infoHash, quality, groupTag }
  lastSeenVersion: null,
  dismissedNotices: [],
  settings: {
    preferredQuality: "1080p",
    defaultSpeed: 1.0,
    completionPct: 90,
    reportProgress: true,
    rememberPosition: true,
    autoplay: true,
    autoSkipIntro: false,
    persistentProgress: true,
    subScale: 1.0,
    subBlackFill: true,
    videoFit: "fit",
    hideMature: false,
    doNotTrackMature: false,
  },
  simklAccounts: [], // [{ id, token, username, avatar }]
  activeSimklId: null,
  simklSyncing: false,
  downloads: [],
  appVersion: "1.0.0",

  player: {
    active: false,
    minimized: false,
    fullscreen: false,
    drawerOpen: true,
    drawerOverviewExpanded: false,
    showRemaining: false,
    title: null,
    episode: null,
    drawerSeason: null,
    offlinePath: null,
    sources: [],
    selectedSource: null,
    sourceIdx: 0,
    attemptedIndices: new Set(),
    torrentId: null,
    coverage: null,
    segments: [],
    extSubs: [],
    activeExtSubUrl: null,
    nextCountdown: null,
    nextTimer: null,
    advisoryTimer: null,
    fsHideTimer: null,
    loadingText: "",
    loadingSub: "",
    prebufferPct: 0,
    errorText: null,
    mpv: {
      ready: false, position: 0, duration: 0, buffered: 0, paused: false,
      buffering: false, eof: false, volume: 100, muted: false, speed: 1.0,
      audioTracks: [], subTracks: [],
    },
    statsInterval: null,
    scrubbing: false,
    upNextDismissed: false,
    lastContextKey: "",
    lastSegKey: "",
    lastSmtcMetaKey: "",
    lastSmtcStateKey: "",
    hadIntroWakeKey: "",
    lastBufferStartAt: 0,
    slowBuffer: {
      since: 0,
      shown: false,
      dismissed: false,
      downloading: false,
      downloadKey: null,
      offlinePath: null,
      speedBps: 0,
      peers: 0,
      reason: "",
    },
  },
};

const $ = (id) => document.getElementById(id);

const ICONS = {
  play: `<path d="M8 5v14l11-7z"/>`,
  pause: `<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>`,
  add: `<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>`,
  check: `<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>`,
  checkCircle: `<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>`,
  info: `<path d="M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/>`,
  download: `<path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>`,
  downloadDone: `<path d="M5 18h14v2H5v-2zm4.6-2.7L5 10.7l2-1.9 2.6 2.6L17 4l2 2-9.4 9.3z"/>`,
  downloadForOffline: `<path d="M12 2C6.49 2 2 6.49 2 12s4.49 10 10 10 10-4.49 10-10S17.51 2 12 2zm-1 8V6h2v4h3l-4 4-4-4h3zm6 7H7v-2h10v2z"/>`,
  star: `<path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/>`,
  starOutline: `<path d="M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z"/>`,
  trailer: `<path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14.01H4V5.99h16v12.02zM9.5 16.5l7-4.5-7-4.5v9z"/>`,
  shuffle: `<path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/>`,
  sort: `<path d="M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2z"/>`,
  chevronLeft: `<path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/>`,
  chevronRight: `<path d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/>`,
  arrowBack: `<path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/>`,
  arrowDropDown: `<path d="M7 10l5 5 5-5z"/>`,
  close: `<path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>`,
  refresh: `<path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/>`,
  personOutline: `<path d="M12 5.9a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2m0 9c2.97 0 6.1 1.46 6.1 2.1v1.1H5.9V17c0-.64 3.13-2.1 6.1-2.1M12 4C9.79 4 8 5.79 8 8s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm0 9c-2.67 0-8 1.34-8 4v3h16v-3c0-2.66-5.33-4-8-4z"/>`,
  accountCircle: `<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 4c1.93 0 3.5 1.57 3.5 3.5S13.93 13 12 13s-3.5-1.57-3.5-3.5S10.07 6 12 6zm0 14c-2.03 0-4.43-.82-6.14-2.88a9.947 9.947 0 0 1 12.28 0C16.43 19.18 14.03 20 12 20z"/>`,
  playCircleOutline: `<path d="m10 16.5 6-4.5-6-4.5v9zM12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/>`,
  trackChanges: `<path d="M19.07 4.93 17.66 6.34C19.1 7.79 20 9.79 20 12c0 4.42-3.58 8-8 8s-8-3.58-8-8c0-4.08 3.05-7.44 7-7.93v2.02C8.16 6.57 6 9.03 6 12c0 3.31 2.69 6 6 6s6-2.69 6-6c0-1.66-.67-3.16-1.76-4.24l-1.41 1.41C15.55 9.9 16 10.9 16 12c0 2.21-1.79 4-4 4s-4-1.79-4-4c0-1.86 1.28-3.41 3-3.86v2.14c-.6.35-1 .98-1 1.72 0 1.1.9 2 2 2s2-.9 2-2c0-.74-.4-1.38-1-1.72V2h-1C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10c0-2.76-1.12-5.26-2.93-7.07z"/>`,
  visibilityOff: `<path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46A11.804 11.804 0 0 0 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78 3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/>`,
  deleteOutline: `<path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5-1-1h-5l-1 1H5v2h14V4z"/>`,
  logout: `<path d="m17 7-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z"/>`,
  search: `<path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>`,
  skipNext: `<path d="m6 18 8.5-6L6 6v12zM16 6v12h2V6h-2z"/>`,
  graphicEq: `<path d="M7 18h2V6H7v12zm4 4h2V2h-2v20zm-8-8h2v-4H3v4zm12 4h2V6h-2v12zm4-8v4h2v-4h-2z"/>`,
  volumeUp: `<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>`,
  volumeOff: `<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/>`,
  fullscreen: `<path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/>`,
  fullscreenExit: `<path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"/>`,
  pip: `<path d="M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z"/>`,
  cut: `<path d="M9.64 7.64c.23-.5.36-1.05.36-1.64 0-2.21-1.79-4-4-4S2 3.79 2 6s1.79 4 4 4c.59 0 1.14-.13 1.64-.36L10 12l-2.36 2.36C7.14 14.13 6.59 14 6 14c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4c0-.59-.13-1.14-.36-1.64L12 14l7 7h3v-1L9.64 7.64zM6 8c-1.1 0-2-.89-2-2s.9-2 2-2 2 .89 2 2-.9 2-2 2zm0 12c-1.1 0-2-.89-2-2s.9-2 2-2 2 .89 2 2-.9 2-2 2zm6-7.5c-.28 0-.5-.22-.5-.5s.22-.5.5-.5.5.22.5.5-.22.5-.5.5zM19 3l-6 6 2 2 7-7V3h-3z"/>`,
};

function svgIcon(name, size = 18, cls = "") {
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" width="${size}" height="${size}">${ICONS[name] || ""}</svg>`;
}

function renderSwitch(id, checked) {
  return `<label class="nami-switch"><input id="${id}" type="checkbox" ${checked ? "checked" : ""} /><span class="nami-switch-track"></span></label>`;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtTime(sec) {
  const t = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function toast(msg) {
  const root = $("toast-root");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function activeSimkl() {
  if (!state.activeSimklId) return null;
  return state.simklAccounts.find((a) => a.id === state.activeSimklId) || null;
}

function progressKey(refKey, season, episode) {
  return `${refKey}/${season ?? "movie"}/${episode ?? "movie"}`;
}

function slotResumeKey(refKey, season, episode) {
  return `slot/${refKey}/${season ?? "movie"}/${episode ?? "movie"}`;
}

function getResumeSeconds(refKey, episode) {
  if (!state.settings.rememberPosition) return 0;
  if (episode) {
    const slot = state.progress[slotResumeKey(refKey, episode.season, episode.episode)];
    if (slot && !slot.completed && slot.position >= 5) return slot.position;
  }
  const prev = state.progress[progressKey(refKey, episode?.season, episode?.episode)];
  return prev && !prev.completed && prev.position >= 5 ? prev.position : 0;
}

function visibleTitles(list) {
  if (!state.settings.hideMature) return list || [];
  return (list || []).filter((t) => !isMatureTitle(t));
}

function isTitleWatched(refKey) {
  if (!refKey) return false;
  if (state.saved[refKey]?.status === "completed") return true;
  if (refKey.startsWith("MOVIE:")) {
    return !!state.progress[progressKey(refKey, null, null)]?.completed;
  }
  const imdbId = refKey.split(":")[1];
  const meta = imdbId ? state.vaultMeta[imdbId] : null;
  const regEps = (meta?.episodes || []).filter((e) => e.season > 0 && e.available);
  if (regEps.length > 0) {
    return regEps.every((e) => !!state.progress[progressKey(refKey, e.season, e.episode)]?.completed);
  }
  return false;
}

function findDownloadForEpisode(imdbId, season, episode) {
  if (!imdbId) return null;
  if (season == null || episode == null) {
    return state.downloads.find((d) => d.key === `${imdbId}_movie`) || null;
  }
  const exactKey = `${imdbId}_s${season}_e${episode}`;
  return state.downloads.find((d) =>
    d.key === exactKey ||
    (d.seriesId === imdbId && d.season === season && Array.isArray(d.coveredEpisodes) && d.coveredEpisodes.includes(episode))
  ) || null;
}

function isDownloadActive(d) {
  return d && (d.state === "DOWNLOADING" || d.state === "QUEUED" || d.state === "WAITING_FOR_NETWORK");
}

function isDownloadWatched(d) {
  const refKey = `${d.kind || "SERIES"}:${d.seriesId}`;
  if (d.season == null || d.episode == null) {
    return isTitleWatched(refKey);
  }
  if (Array.isArray(d.coveredEpisodes) && d.coveredEpisodes.length) {
    return d.coveredEpisodes.every((num) => !!state.progress[progressKey(refKey, d.season, num)]?.completed);
  }
  return !!state.progress[progressKey(refKey, d.season, d.episode)]?.completed;
}

function getContinueWatchingEntries(filter = "All") {
  const seen = new Set();
  return Object.values(state.progress)
    .filter((p) => p.duration > 0 && p.position >= 5 && !p.completed)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .filter((p) => {
      if (seen.has(p.refKey)) return false;
      seen.add(p.refKey);
      if (state.settings.hideMature && p.mature) return false;
      if (filter === "Movies") return p.kind === "MOVIE";
      if (filter === "TV Shows") return p.kind === "SERIES";
      if (filter !== "All" && Array.isArray(p.genres) && p.genres.length) {
        if (filter === "Cartoons") return p.genres.some((g) => /animation/i.test(g));
        return p.genres.some((g) => g.toLowerCase() === filter.toLowerCase());
      }
      return true;
    })
    .slice(0, 14);
}

async function saveStore(key, value) {
  try { await invoke("store_set", { key, value }); } catch (e) { console.warn("store_set failed", e); }
}

let lastDownloadsRenderSig = "";

function downloadsSignature(list) {
  return (list || [])
    .map((d) => `${d.key}:${d.state}:${Math.round((d.progress?.bytes || 0) / 524288)}:${d.message || ""}`)
    .join("|");
}

function applyDownloadsSnapshot(list) {
  state.downloads = Array.isArray(list) ? list : [];
  const active = state.downloads.filter((d) => isDownloadActive(d)).length;
  const badge = $("rail-dl-badge");
  if (active > 0) {
    badge.textContent = String(active);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }

  // Check if a slow-buffering promoted download finished
  const p = state.player;
  if (p.active && p.slowBuffer?.downloadKey) {
    const match = state.downloads.find((d) => d.key === p.slowBuffer.downloadKey);
    if (match?.state === "COMPLETE" && match.filePath && !p.slowBuffer.offlinePath) {
      p.slowBuffer.offlinePath = match.filePath;
      p.slowBuffer.downloading = false;
      p.offlinePath = match.filePath;
      p.slowBuffer.shown = true;
      p.slowBuffer.dismissed = false;
      renderSlowBufferBar();
      if (p.fullscreen && p.fsHudVisible) emitFsHudState();
      toast("Offline copy ready! Click 'Play Offline Copy' anytime.");
    } else if (match && match.state === "FAILED") {
      p.slowBuffer.downloading = false;
      renderSlowBufferBar();
    } else if (match && p.slowBuffer.downloading) {
      renderSlowBufferBar();
    }
  }

  syncVisibleDetailDownloads();

  const sig = downloadsSignature(state.downloads);
  if (state.tab === "list" && state.listSubTab === "downloads" && state.detailStack.length === 0) {
    if (sig !== lastDownloadsRenderSig) {
      lastDownloadsRenderSig = sig;
      const host = document.querySelector("#downloads-view-host");
      if (host) renderDownloads(host);
      else renderCurrentView();
    }
  } else {
    lastDownloadsRenderSig = sig;
  }
}

function syncVisibleDetailDownloads() {
  if (state.detailStack.length === 0) return;
  const top = state.detailStack[state.detailStack.length - 1];
  if (top?.type !== "title" || !top.full) return;
  const title = top.full;
  if (title.kind === "MOVIE") {
    const btn = document.querySelector("#det-dl-movie-btn");
    if (!btn) return;
    const dl = findDownloadForEpisode(title.imdbId, null, null);
    const done = dl?.state === "COMPLETE";
    btn.classList.toggle("done", done);
    btn.innerHTML = !dl ? `${svgIcon("download", 20)}<span>Download</span>`
      : done ? `${svgIcon("downloadDone", 20)}<span>Downloaded${dl.progress?.total ? ` (${fmtBytes(dl.progress.total)})` : ""}</span>`
        : dl.state === "PAUSED" ? `${svgIcon("play", 18)}<span>Paused • Resume</span>`
          : dl.state === "WAITING_FOR_NETWORK" ? `${svgIcon("refresh", 18)}<span>Waiting for network…</span>`
            : dl.state === "FAILED" ? `${svgIcon("refresh", 20)}<span>Retry Download</span>`
              : `${svgIcon("close", 18)}<span>${esc(dl.message || "Downloading…")}</span>`;
    return;
  }
  document.querySelectorAll(".episode-card[data-season][data-ep]").forEach((card) => {
    const season = Number(card.dataset.season);
    const ep = Number(card.dataset.ep);
    const dl = findDownloadForEpisode(title.imdbId, season, ep);
    const pill = card.querySelector(".ep-dl-pill");
    if (!pill) return;
    const done = dl?.state === "COMPLETE";
    pill.classList.toggle("done", done);
    pill.innerHTML = done ? `${svgIcon("downloadDone", 14)}<span>Remove</span>`
      : dl?.state === "PAUSED" ? `${svgIcon("play", 14)}<span>Resume</span>`
        : dl?.state === "WAITING_FOR_NETWORK" ? `${svgIcon("refresh", 14)}<span>Waiting</span>`
          : isDownloadActive(dl) ? `${svgIcon("close", 14)}<span>Cancel</span>`
            : dl?.state === "FAILED" ? `${svgIcon("refresh", 14)}<span>Retry</span>`
              : `${svgIcon("download", 14)}<span>Download</span>`;
    let statusEl = card.querySelector(".ep-dl-live-status");
    let barEl = card.querySelector(".ep-dl-bar");
    if (dl && dl.state !== "COMPLETE" && dl.state !== "CANCELLED") {
      const txt = dl.message || dl.state;
      if (!statusEl) {
        statusEl = document.createElement("div");
        statusEl.className = "ep-meta-line ep-dl-live-status";
        card.querySelector(".ep-info-col")?.appendChild(statusEl);
      }
      statusEl.style.color = dl.state === "FAILED" ? "var(--error)" : dl.state === "WAITING_FOR_NETWORK" ? "var(--gold)" : "var(--accent)";
      statusEl.textContent = txt;
      const pct = dl.progress?.total > 0 ? Math.min(100, Math.round((dl.progress.bytes / dl.progress.total) * 100)) : 0;
      if (isDownloadActive(dl) || dl.state === "PAUSED") {
        if (!barEl) {
          barEl = document.createElement("div");
          barEl.className = "ep-dl-bar";
          barEl.innerHTML = `<div style="width:${pct}%"></div>`;
          card.querySelector(".ep-info-col")?.appendChild(barEl);
        } else {
          const fill = barEl.firstElementChild;
          if (fill) fill.style.width = `${pct}%`;
        }
      } else if (barEl) {
        barEl.remove();
      }
    } else {
      if (statusEl) statusEl.remove();
      if (barEl) barEl.remove();
    }
  });
}

async function refreshDownloads() {
  try {
    const list = await invoke("vault_list_downloads");
    applyDownloadsSnapshot(list);
  } catch {}
}

// ============================================================================
// Native Windows SMTC (Earbud / Media Key / Lock Screen Now Playing)
// ============================================================================
function syncSmtcMetadata(force = false) {
  const p = state.player;
  if (!p.active || !p.title) return;
  const seasonEps = p.episode ? (p.title.episodes || []).filter((e) => e.season === p.episode.season) : [];
  const setNum = p.episode ? getSetNumberForAnchor(p.title.imdbId, p.episode.season, p.episode.episode, seasonEps) : null;
  let sub = p.title.year ? String(p.title.year).slice(0, 4) : "Movie";
  if (p.coverage && p.coverage.isRemapped) sub = formatCoverageTitle(p.coverage, setNum);
  else if (p.episode && setNum != null) sub = `Set ${setNum} · ${p.episode.title}`;
  else if (p.episode) sub = `S${p.episode.season}:E${p.episode.episode} · ${p.episode.title}`;
  const cachedGroups = p.episode ? getCachedSeasonGroups(p.title.imdbId, p.episode.season, seasonEps) : [];
  const hasPrev = !!resolvePrevEpisode(p.title.episodes || [], p.episode, p.coverage, cachedGroups);
  const hasNext = !!resolveNextEpisode(p.title.episodes || [], p.episode, p.coverage, cachedGroups);
  const key = `${p.title.title}|${sub}|${p.title.poster || ""}|${hasPrev}|${hasNext}`;
  if (!force && key === p.lastSmtcMetaKey) return;
  p.lastSmtcMetaKey = key;
  invoke("smtc_update_metadata", {
    title: p.title.title || "Nanami Movies",
    subtitle: sub,
    artworkUrl: p.title.poster || p.title.backdrop || null,
    hasNext,
    hasPrev,
  }).catch(() => {});
}

function syncSmtcPlayback(snap, force = false) {
  const p = state.player;
  if (!p.active) return;
  const status = !snap.ready ? "paused" : (snap.paused ? "paused" : "playing");
  if (!force && status === p.lastSmtcStateKey) return;
  p.lastSmtcStateKey = status;
  invoke("smtc_update_playback", { status }).catch(() => {});
}

function clearSmtc() {
  state.player.lastSmtcMetaKey = "";
  state.player.lastSmtcStateKey = "";
  invoke("smtc_clear").catch(() => {});
}

// ============================================================================
// Native libmpv HWND Synchronization
// ============================================================================
let lastRectKey = "";
async function syncMpvRect(force = false) {
  const p = state.player;
  if (p.pip) return;
  const modalOpen = !$("modal-root").classList.contains("hidden");
  const sheetOpen = !$("player-sheet-root").classList.contains("hidden");
  const dropOpen = !$("account-dropdown").classList.contains("hidden");
  if (!p.active || modalOpen || dropOpen) {
    if (lastRectKey !== "hidden" || force) {
      lastRectKey = "hidden";
      await invoke("mpv_set_rect", { rect: { x: 0, y: 0, width: 0, height: 0, visible: false } }).catch(() => {});
    }
    return;
  }
  const slot = p.minimized ? $("mini-video-slot") : $("video-slot");
  const statusShowing = !p.minimized && !$("video-status-layer").classList.contains("hidden");
  if (!slot || statusShowing) {
    if (lastRectKey !== "hidden" || force) {
      lastRectKey = "hidden";
      await invoke("mpv_set_rect", { rect: { x: 0, y: 0, width: 0, height: 0, visible: false } }).catch(() => {});
    }
    return;
  }
  const r = slot.getBoundingClientRect();
  let effWidth = r.width;
  if (sheetOpen && !p.minimized) {
    const sheetEl = document.querySelector("#player-sheet-root .player-sheet");
    const sheetW = sheetEl ? (sheetEl.offsetWidth || 360) : 360;
    const maxRight = Math.max(r.left, window.innerWidth - sheetW);
    effWidth = Math.max(0, Math.min(r.right, maxRight) - r.left);
  }
  const dpr = window.devicePixelRatio || 1;
  const rect = {
    x: Math.round(r.left * dpr),
    y: Math.round(r.top * dpr),
    width: Math.round(effWidth * dpr),
    height: Math.round(r.height * dpr),
    visible: effWidth > 10 && r.height > 10,
  };
  const key = `${rect.x},${rect.y},${rect.width},${rect.height},${rect.visible}`;
  if (key !== lastRectKey || force) {
    lastRectKey = key;
    await invoke("mpv_set_rect", { rect }).catch(() => {});
  }
}

// ============================================================================
// Navigation Rail, TopAppBar & Multi-Account SIMKL Dropdown (1:1 Android Parity)
// ============================================================================
function updateRailUI() {
  const inVideoFs = state.player.active && !state.player.minimized && state.player.fullscreen;
  const rail = $("left-rail");
  rail.classList.toggle("hidden", inVideoFs);
  const inDetailOrVideo = state.detailStack.length > 0 || (state.player.active && !state.player.minimized);
  rail.classList.toggle("phone-focus", inDetailOrVideo);
  $("btn-phone-pip")?.classList.toggle("hidden", !(state.player.active && state.player.mpv?.ready));
  document.querySelectorAll(".rail-item[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === state.tab);
  });

  const acc = activeSimkl();
  const hasSaved = state.simklAccounts.length > 0;
  const showAccChip = hasSaved || state.tab === "home";
  $("account-menu-wrap").classList.toggle("hidden", !showAccChip);
  const chip = $("btn-account-chip");
  chip.classList.toggle("connected", !!acc);
  const avSlot = $("account-avatar-slot");
  if (acc?.avatar) {
    avSlot.innerHTML = `<img src="${esc(acc.avatar)}" alt="" />`;
  } else {
    avSlot.innerHTML = svgIcon("personOutline", hasSaved ? 18 : 16);
  }
  $("account-chip-label").textContent = acc ? acc.username : (hasSaved ? "Guest" : "Sign In");
  $("account-chev").classList.toggle("hidden", state.simklAccounts.length <= 1);
}

function updateTopbar() {
  const showChrome = state.detailStack.length === 0 && !(state.player.active && !state.player.minimized);
  $("topbar").classList.toggle("hidden", !showChrome);
  if (!showChrome) return;
  $("brand-lockup").classList.toggle("hidden", state.tab !== "home");
  const pageTitle = $("page-title");
  if (state.tab !== "home") {
    const names = { list: "My List", search: "Search", settings: "Account" };
    pageTitle.textContent = names[state.tab] || "";
    pageTitle.classList.remove("hidden");
  } else {
    pageTitle.classList.add("hidden");
  }
}

function toggleAccountDropdown(force) {
  const dd = $("account-dropdown");
  if (state.simklAccounts.length === 0 && force !== false) {
    startSimklPinAuth();
    return;
  }
  const open = typeof force === "boolean" ? force : dd.classList.contains("hidden");
  if (!open) { dd.classList.add("hidden"); syncMpvRect(true); return; }
  const active = activeSimkl();
  dd.innerHTML = `
    ${state.simklAccounts.map((acc) => `
      <button class="acc-drop-item ${acc.id === active?.id ? "active" : ""}" data-switch-acc="${esc(acc.id)}">
        <span>${esc(acc.username)}${acc.id === active?.id ? " (Active)" : ""}</span>
      </button>
    `).join("")}
    <div class="acc-drop-div"></div>
    <button class="acc-drop-item" data-acc-act="add" style="color:var(--accent);font-weight:700"><span>+ Add SIMKL Account</span></button>
    ${active ? `<button class="acc-drop-item" data-acc-act="guest" style="color:var(--muted)"><span>Switch to Guest Mode</span></button>` : ""}
  `;
  dd.classList.remove("hidden");
  dd.querySelectorAll("[data-switch-acc]").forEach((b) => b.addEventListener("click", async () => {
    state.activeSimklId = b.dataset.switchAcc;
    await saveStore("activeSimklId", state.activeSimklId);
    toggleAccountDropdown(false);
    updateRailUI();
    syncSimklLibrary(true);
  }));
  dd.querySelectorAll("[data-acc-act]").forEach((b) => b.addEventListener("click", async () => {
    const act = b.dataset.accAct;
    toggleAccountDropdown(false);
    if (act === "add") startSimklPinAuth();
    else if (act === "guest") {
      state.activeSimklId = null;
      await saveStore("activeSimklId", null);
      updateRailUI();
      renderCurrentView();
      toast("Switched to Local Guest Mode.");
    }
  }));
  syncMpvRect(true);
}

async function syncSimklLibrary(showToast = false) {
  const acc = activeSimkl();
  if (!acc || state.simklSyncing) return;
  state.simklSyncing = true;
  try {
    const snap = await simklFetchLibrarySnapshot(acc.token);
    for (const [k, v] of Object.entries(snap.saved)) {
      if (!state.saved[k] || (v.updatedAt || 0) >= (state.saved[k].updatedAt || 0)) {
        state.saved[k] = { ...v, title: state.saved[k]?.title?.overview ? state.saved[k].title : v.title };
      }
    }
    for (const [k, r] of Object.entries(snap.ratings)) {
      if (!state.ratings[k]) state.ratings[k] = r;
    }
    for (const c of snap.completed) {
      const pk = progressKey(c.refKey, c.season, c.episode);
      if (!state.progress[pk]?.completed) {
        state.progress[pk] = {
          refKey: c.refKey, kind: c.kind, imdbId: c.imdbId,
          season: c.season, episode: c.episode,
          position: 1, duration: 1, completed: true, updatedAt: Date.now(),
          title: c.title, poster: c.poster,
        };
      }
    }
    await Promise.all([
      saveStore("saved", state.saved),
      saveStore("ratings", state.ratings),
      saveStore("progress", state.progress),
    ]);
    if (showToast) toast(`Synced SIMKL (@${acc.username})`);
    renderCurrentView();
  } catch (e) {
    if (showToast) toast(`SIMKL sync failed: ${e.message}`);
  } finally {
    state.simklSyncing = false;
  }
}

// ============================================================================
// Card & Shelf Builders (Exact Android Visual Parity!)
// ============================================================================
function createPosterCard(title, opts = {}) {
  const card = document.createElement("div");
  card.className = `poster-card ${opts.rankNumber ? "has-rank" : ""}`;
  const userRating = state.ratings[title.refKey] || 0;
  let subText;
  if (opts.subtitleOverride != null) {
    subText = opts.subtitleOverride;
  } else {
    const parts = [title.kind === "SERIES" ? "Series" : "Movie"];
    if (userRating > 0) parts.push(`★ ${userRating}/10`);
    else if (title.rating) parts.push(`★ ${title.rating.toFixed(1)}`);
    if (title.year) parts.push(String(title.year).slice(0, 4));
    subText = parts.join(" • ");
  }

  const watchedBadge = opts.watched ? `<div class="poster-badge-check" title="Watched">${svgIcon("check", 13)}</div>` : "";
  const trashBtn = opts.onBulkDelete ? `<button class="poster-hover-trash" title="Delete all downloads">${svgIcon("deleteOutline", 15)}</button>` : "";
  const rankEl = opts.rankNumber ? `<div class="poster-rank-num">${opts.rankNumber}</div>` : "";

  card.innerHTML = `
    <div class="poster-thumb-wrap">
      ${rankEl}
      <div class="poster-thumb">
        ${title.poster || title.backdrop ? `<img src="${esc(title.poster || title.backdrop)}" loading="lazy" alt="" />` : ""}
        ${watchedBadge}
        ${trashBtn}
      </div>
    </div>
    <div class="poster-name">${esc(title.title)}</div>
    <div class="poster-sub ${userRating > 0 && opts.subtitleOverride == null ? "rated" : ""}">${esc(subText)}</div>
  `;

  if (opts.onBulkDelete) {
    card.querySelector(".poster-hover-trash").addEventListener("click", (e) => {
      e.stopPropagation();
      opts.onBulkDelete();
    });
    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      opts.onBulkDelete();
    });
  }
  card.addEventListener("click", () => {
    if (opts.onClick) opts.onClick(title);
    else openTitleDetail(title);
  });
  return card;
}

function createContinueCard(r) {
  const card = document.createElement("div");
  card.className = "cw-card";
  const pct = r.duration > 0 ? Math.max(4, Math.min(100, Math.round((r.position / r.duration) * 100))) : 0;
  const remMin = Math.max(0, Math.floor((r.duration - r.position) / 60));
  const cwSet = r.season != null && r.episode != null ? getSetNumberForAnchor(r.imdbId, r.season, r.episode) : null;
  const badge = r.season != null && r.episode != null
    ? (cwSet != null ? `S${r.season} · Set ${cwSet}` : `S${r.season}:E${r.episode}`)
    : null;
  const art = r.backdrop || r.poster || "";
  card.innerHTML = `
    <div class="cw-thumb">
      ${art ? `<img src="${esc(art)}" loading="lazy" alt="" />` : ""}
      <div class="cw-grad"></div>
      ${badge ? `<div class="cw-badge">${esc(badge)}</div>` : ""}
    </div>
    <div class="cw-progress"><div style="width:${pct}%"></div></div>
    <div class="cw-footer">
      <div class="cw-name">${esc(r.title)}</div>
      <div class="cw-rem">${remMin > 0 ? `${remMin}m remaining` : "Resume"}</div>
    </div>
  `;
  card.addEventListener("click", () => {
    openTitleDetail({
      kind: r.kind, imdbId: r.imdbId, refKey: r.refKey,
      title: r.title, poster: r.poster, backdrop: r.backdrop,
    });
  });
  return card;
}

function createShelf(heading, items, onExplore = null, opts = {}) {
  const filtered = visibleTitles(items);
  if (!filtered.length) return null;
  const sec = document.createElement("section");
  sec.className = "shelf";
  sec.innerHTML = `
    <div class="shelf-header">
      <div class="shelf-title-wrap">
        ${opts.top10 ? `<span class="top10-pill">TOP 10</span>` : ""}
        <h2 class="shelf-title">${esc(heading)}</h2>
      </div>
      ${onExplore ? `<button class="shelf-link"><span>Explore All</span>${svgIcon("chevronRight", 16)}</button>` : ""}
    </div>
    <div class="shelf-wrap">
      <button class="shelf-arrow left" aria-label="Scroll left">${svgIcon("chevronLeft", 22)}</button>
      <div class="shelf-row"></div>
      <button class="shelf-arrow right" aria-label="Scroll right">${svgIcon("chevronRight", 22)}</button>
    </div>
  `;
  const row = sec.querySelector(".shelf-row");
  filtered.forEach((item, idx) => {
    row.appendChild(createPosterCard(item, {
      watched: isTitleWatched(item.refKey),
      rankNumber: opts.top10 ? idx + 1 : null,
    }));
  });
  sec.querySelector(".shelf-arrow.left").addEventListener("click", () => row.scrollBy({ left: -660, behavior: "smooth" }));
  sec.querySelector(".shelf-arrow.right").addEventListener("click", () => row.scrollBy({ left: 660, behavior: "smooth" }));
  if (onExplore) sec.querySelector(".shelf-link").addEventListener("click", onExplore);
  return sec;
}

// ============================================================================
// Home Screen (5-Item Hero Carousel, Continue Watching, Recommended, TOP 10, Curated Shelves)
// ============================================================================
function shelfSpecsForFilter(filter) {
  const yr = String(new Date().getFullYear());
  if (filter === "Movies") {
    return [
      { label: "Trending Movies", kind: "MOVIE", feed: "top", genre: null },
      { label: "New Movie Releases", kind: "MOVIE", feed: "year", genre: yr },
      { label: "Critically Acclaimed", kind: "MOVIE", feed: "imdbRating", genre: null },
      { label: "Action Blockbusters", kind: "MOVIE", feed: "top", genre: "Action" },
      { label: "Comedy Hits", kind: "MOVIE", feed: "top", genre: "Comedy" },
      { label: "Sci-Fi Cinema", kind: "MOVIE", feed: "top", genre: "Sci-Fi" },
      { label: "Thrillers & Suspense", kind: "MOVIE", feed: "top", genre: "Thriller" },
      { label: "Horror Nights", kind: "MOVIE", feed: "top", genre: "Horror" },
      { label: "Drama Essentials", kind: "MOVIE", feed: "top", genre: "Drama" },
      { label: "Crime & Mystery", kind: "MOVIE", feed: "top", genre: "Crime" },
      { label: "Romance", kind: "MOVIE", feed: "top", genre: "Romance" },
      { label: "Animated Films", kind: "MOVIE", feed: "top", genre: "Animation" },
    ];
  }
  if (filter === "TV Shows") {
    return [
      { label: "Trending TV Shows", kind: "SERIES", feed: "top", genre: null },
      { label: "New TV Series", kind: "SERIES", feed: "year", genre: yr },
      { label: "Top-Rated TV", kind: "SERIES", feed: "imdbRating", genre: null },
      { label: "Crime & Mystery Series", kind: "SERIES", feed: "top", genre: "Crime" },
      { label: "Action & Adventure Series", kind: "SERIES", feed: "top", genre: "Action" },
      { label: "Comedy Series", kind: "SERIES", feed: "top", genre: "Comedy" },
      { label: "Sci-Fi & Fantasy Series", kind: "SERIES", feed: "top", genre: "Sci-Fi" },
      { label: "Drama Series", kind: "SERIES", feed: "top", genre: "Drama" },
      { label: "Thriller Series", kind: "SERIES", feed: "top", genre: "Thriller" },
      { label: "Cartoons & Animated Series", kind: "SERIES", feed: "top", genre: "Animation" },
      { label: "Family Favorites", kind: "SERIES", feed: "top", genre: "Family" },
    ];
  }
  if (filter === "Cartoons") {
    return [
      { label: "Popular Cartoons", kind: "SERIES", feed: "top", genre: "Animation" },
      { label: "Animated Films", kind: "MOVIE", feed: "top", genre: "Animation" },
      { label: "Top-Rated Cartoons", kind: "SERIES", feed: "imdbRating", genre: "Animation" },
      { label: "Top-Rated Animated Movies", kind: "MOVIE", feed: "imdbRating", genre: "Animation" },
      { label: "Family Series", kind: "SERIES", feed: "top", genre: "Family" },
      { label: "Family Movies", kind: "MOVIE", feed: "top", genre: "Family" },
      { label: "Comedy Cartoons", kind: "SERIES", feed: "top", genre: "Comedy" },
    ];
  }
  if (filter !== "All") {
    return [
      { label: `${filter} Movies`, kind: "MOVIE", feed: "top", genre: filter },
      { label: `${filter} TV Shows`, kind: "SERIES", feed: "top", genre: filter },
      { label: `Top-Rated ${filter} Movies`, kind: "MOVIE", feed: "imdbRating", genre: filter },
      { label: `Top-Rated ${filter} Series`, kind: "SERIES", feed: "imdbRating", genre: filter },
    ];
  }
  return [
    { label: "Trending Movies", kind: "MOVIE", feed: "top", genre: null },
    { label: "Trending TV Shows", kind: "SERIES", feed: "top", genre: null },
    { label: "New Movie Releases", kind: "MOVIE", feed: "year", genre: yr },
    { label: "New TV Series", kind: "SERIES", feed: "year", genre: yr },
    { label: "Cartoons & Animation", kind: "SERIES", feed: "top", genre: "Animation" },
    { label: "Animated Films", kind: "MOVIE", feed: "top", genre: "Animation" },
    { label: "Action & Adventure", kind: "MOVIE", feed: "top", genre: "Action" },
    { label: "Comedy Hits", kind: "MOVIE", feed: "top", genre: "Comedy" },
    { label: "Sci-Fi Worlds", kind: "MOVIE", feed: "top", genre: "Sci-Fi" },
    { label: "Crime & Thriller Series", kind: "SERIES", feed: "top", genre: "Crime" },
    { label: "Drama Essentials", kind: "MOVIE", feed: "top", genre: "Drama" },
    { label: "Horror Nights", kind: "MOVIE", feed: "top", genre: "Horror" },
    { label: "Critically Acclaimed Movies", kind: "MOVIE", feed: "imdbRating", genre: null },
    { label: "Top-Rated TV Series", kind: "SERIES", feed: "imdbRating", genre: null },
  ];
}

async function loadHomeData(filter, forceRefresh = false) {
  if (!forceRefresh && state.homeCache.has(filter)) return state.homeCache.get(filter);
  const specs = shelfSpecsForFilter(filter);
  const shelves = [];
  for (let i = 0; i < specs.length; i += 4) {
    const chunk = specs.slice(i, i + 4);
    const results = await Promise.all(chunk.map(async (s) => {
      let items = await fetchCatalog(s.kind, s.feed, s.genre, 0).catch(() => []);
      if (s.genre === "Animation" && items.length) {
        items = await filterOutAnimeTitles(items.slice(0, 36));
      }
      return { ...s, items };
    }));
    shelves.push(...results);
  }
  const pool = shelves.flatMap((s) => s.items);
  const seen = new Set();
  const spotlight = [];
  for (const t of pool) {
    if (seen.has(t.refKey) || !t.backdrop) continue;
    seen.add(t.refKey);
    spotlight.push(t);
    if (spotlight.length >= 5) break;
  }
  // Hydrate spotlight items so ClearLogo & cert appear immediately!
  const hydratedSpot = await Promise.all(spotlight.map((s) => fetchDetails(s.kind, s.imdbId).catch(() => s)));
  const top10 = [];
  const seen10 = new Set();
  let top10Source = shelves[0]?.items || pool;
  if (filter === "All" && shelves[0]?.items?.length && shelves[1]?.items?.length) {
    const interleaved = [];
    const maxLen = Math.max(shelves[0].items.length, shelves[1].items.length);
    for (let i = 0; i < maxLen && interleaved.length < 24; i++) {
      if (shelves[0].items[i]) interleaved.push(shelves[0].items[i]);
      if (shelves[1].items[i]) interleaved.push(shelves[1].items[i]);
    }
    top10Source = interleaved;
  }
  for (const t of top10Source) {
    if (seen10.has(t.refKey)) continue;
    seen10.add(t.refKey);
    top10.push(t);
    if (top10.length >= 10) break;
  }
  const data = { spotlight: hydratedSpot.filter(Boolean), top10, shelves };
  if (pool.length > 0) state.homeCache.set(filter, data);
  return data;
}

function clearHeroTimer() {
  if (state.heroTimer) { clearInterval(state.heroTimer); state.heroTimer = null; }
}

async function renderHome(container, forceRefresh = false) {
  clearHeroTimer();
  container.innerHTML = "";
  const bar = document.createElement("div");
  bar.className = "chip-bar sticky-chip-bar";
  for (const f of HOME_FILTERS) {
    const b = document.createElement("button");
    b.className = `chip ${state.homeFilter === f ? "active" : ""}`;
    b.textContent = f;
    b.addEventListener("click", () => {
      state.homeFilter = f;
      state.heroIndex = 0;
      renderHome(container);
    });
    bar.appendChild(b);
  }
  const surpriseBtn = document.createElement("button");
  surpriseBtn.className = "chip";
  surpriseBtn.innerHTML = `${svgIcon("shuffle", 14)}<span>Surprise Me</span>`;
  bar.appendChild(surpriseBtn);
  container.appendChild(bar);

  const body = document.createElement("div");
  body.innerHTML = `
    <div class="shimmer shimmer-hero"></div>
    <div class="shimmer-row">${Array.from({ length: 8 }, () => `<div class="shimmer shimmer-poster"></div>`).join("")}</div>
    <div class="shimmer-row">${Array.from({ length: 8 }, () => `<div class="shimmer shimmer-poster"></div>`).join("")}</div>
  `;
  container.appendChild(body);

  const data = await loadHomeData(state.homeFilter, forceRefresh);
  if (state.tab !== "home" || state.detailStack.length > 0) return;

  const allPool = visibleTitles(data.shelves.flatMap((s) => s.items));
  surpriseBtn.addEventListener("click", () => {
    if (!allPool.length) return;
    const pick = allPool[Math.floor(Math.random() * allPool.length)];
    openTitleDetail(pick);
  });

  body.innerHTML = "";
  if (!allPool.length) {
    body.innerHTML = `
      <div class="empty-state">
        <h3>Couldn't Reach Catalog</h3>
        <div>Check your internet connection or view your saved offline downloads in My List.</div>
        <div style="display:flex;gap:8px;margin-top:6px">
          <button id="home-retry-btn" class="btn-primary btn-sm">Try Again</button>
          <button id="home-dls-btn" class="btn-ghost btn-sm">Open Downloads</button>
        </div>
      </div>
    `;
    body.querySelector("#home-retry-btn")?.addEventListener("click", () => renderHome(container, true));
    body.querySelector("#home-dls-btn")?.addEventListener("click", () => {
      state.tab = "list";
      state.listSubTab = "downloads";
      renderCurrentView();
    });
    return;
  }

  // 1. 5-Item Full-Bleed Hero Billboard Carousel (Seamless pure black + dots centered BELOW!)
  const spotItems = visibleTitles(data.spotlight);
  if (spotItems.length) {
    const heroSec = document.createElement("section");
    heroSec.className = "hero-section";
    const renderHeroSlide = () => {
      const idx = ((state.heroIndex % spotItems.length) + spotItems.length) % spotItems.length;
      state.heroIndex = idx;
      const h = spotItems[idx];
      const isSaved = !!state.saved[h.refKey];
      const matchPct = h.rating ? Math.min(99, Math.max(78, Math.round(h.rating * 10))) : 78;
      const titleMark = h.logo
        ? `<img class="hero-logo-img" src="${esc(h.logo)}" alt="${esc(h.title)}" data-fallback-title="${esc(h.title)}" />`
        : `<h1 class="hero-title">${esc(h.title)}</h1>`;

      const metaPieces = [
        `<span class="hero-match">${matchPct}% Match</span>`,
        ...(h.year ? [`<span>${esc(String(h.year).slice(0, 4))}</span>`] : []),
        ...(h.certification ? [`<span>${esc(h.certification)}</span>`] : []),
        ...(h.genres?.length ? [`<span>${esc(h.genres.slice(0, 2).join(" • "))}</span>`] : []),
      ];

      heroSec.innerHTML = `
        <div class="hero-carousel" id="hero-banner-click">
          <img class="hero-bg" src="${esc(h.backdrop || h.poster || "")}" alt="" />
          <div class="hero-gradient"></div>
          ${spotItems.length > 1 ? `<button class="hero-nav-btn prev" id="hero-prev" aria-label="Previous">${svgIcon("chevronLeft", 22)}</button><button class="hero-nav-btn next" id="hero-next" aria-label="Next">${svgIcon("chevronRight", 22)}</button>` : ""}
          <div class="hero-content">
            ${titleMark}
            <div class="hero-meta">${metaPieces.join(`<span class="hero-sep">•</span>`)}</div>
            <p class="hero-overview">${esc(h.overview)}</p>
            <div class="hero-actions">
              <button class="btn-white" id="hero-play-btn">${svgIcon("play", 20)}<span>PLAY</span></button>
              <button class="btn-hero-ghost" id="hero-list-btn">${svgIcon(isSaved ? "check" : "add", 18)}<span>MY LIST</span></button>
              <button class="btn-hero-ghost btn-square-40" id="hero-info-btn" title="More Info">${svgIcon("info", 20)}</button>
            </div>
          </div>
        </div>
        ${spotItems.length > 1 ? `
          <div class="hero-dots-below">
            ${spotItems.map((_, di) => `<button class="hero-dot ${di === idx ? "active" : ""}" data-hdot="${di}" aria-label="Slide ${di + 1}"></button>`).join("")}
          </div>
        ` : ""}
      `;
      heroSec.querySelector(".hero-logo-img")?.addEventListener("error", (ev) => {
        const img = ev.currentTarget;
        const h1 = document.createElement("h1");
        h1.className = "hero-title";
        h1.textContent = img.dataset.fallbackTitle || h.title;
        img.replaceWith(h1);
      });
      heroSec.querySelector("#hero-banner-click").addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        openTitleDetail(h);
      });
      heroSec.querySelector("#hero-play-btn").addEventListener("click", async (e) => {
        e.stopPropagation();
        const full = h.episodes?.length ? h : await fetchDetails(h.kind, h.imdbId).catch(() => h);
        const ep = pickSmartPlayEpisode(full);
        startPlayback(full, ep);
      });
      heroSec.querySelector("#hero-list-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        toggleSaveTitle(h);
        renderHeroSlide();
      });
      heroSec.querySelector("#hero-info-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        openTitleDetail(h);
      });
      heroSec.querySelector("#hero-prev")?.addEventListener("click", (e) => { e.stopPropagation(); state.heroIndex--; renderHeroSlide(); });
      heroSec.querySelector("#hero-next")?.addEventListener("click", (e) => { e.stopPropagation(); state.heroIndex++; renderHeroSlide(); });
      heroSec.querySelectorAll("[data-hdot]").forEach((d) => d.addEventListener("click", () => {
        state.heroIndex = parseInt(d.dataset.hdot, 10);
        renderHeroSlide();
      }));
    };
    renderHeroSlide();
    if (spotItems.length > 1) {
      state.heroTimer = setInterval(() => {
        if (state.tab !== "home" || state.detailStack.length > 0 || state.player.active) return;
        state.heroIndex++;
        renderHeroSlide();
      }, 7500);
    }
    body.appendChild(heroSec);
  }

  // 2. 16:9 Landscape Continue Watching Lane
  const recent = getContinueWatchingEntries(state.homeFilter);
  if (recent.length) {
    const sec = document.createElement("section");
    sec.className = "shelf";
    sec.innerHTML = `<div class="shelf-header"><h2 class="shelf-title">Continue Watching</h2></div><div class="shelf-wrap"><button class="shelf-arrow left">${svgIcon("chevronLeft", 22)}</button><div class="shelf-row"></div><button class="shelf-arrow right">${svgIcon("chevronRight", 22)}</button></div>`;
    const row = sec.querySelector(".shelf-row");
    for (const r of recent) row.appendChild(createContinueCard(r));
    sec.querySelector(".shelf-arrow.left").addEventListener("click", () => row.scrollBy({ left: -660, behavior: "smooth" }));
    sec.querySelector(".shelf-arrow.right").addEventListener("click", () => row.scrollBy({ left: 660, behavior: "smooth" }));
    body.appendChild(sec);
  }

  // 2b. Personalized "Recommended For You" Lane (on All tab, seeded from top 2 genres!)
  if (state.homeFilter === "All") {
    const seedGenres = [];
    for (const s of Object.values(state.saved)) {
      for (const g of s.title?.genres || []) seedGenres.push(g);
    }
    for (const p of Object.values(state.progress)) {
      for (const g of p.genres || []) seedGenres.push(g);
    }
    const counts = new Map();
    for (const g of seedGenres) counts.set(g, (counts.get(g) || 0) + 1);
    const topGenres = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map((e) => e[0]);
    if (topGenres.length) {
      const recPlaceholder = document.createElement("div");
      body.appendChild(recPlaceholder);
      Promise.all(
        topGenres.flatMap((g) => [
          fetchCatalog("MOVIE", "top", g, 0).catch(() => []),
          fetchCatalog("SERIES", "top", g, 0).catch(() => []),
        ])
      ).then((lists) => {
        if (state.tab !== "home" || state.detailStack.length > 0 || state.homeFilter !== "All") return;
        const seenR = new Set();
        const recs = lists.flat().filter((t) => {
          if (seenR.has(t.refKey) || isTitleWatched(t.refKey)) return false;
          seenR.add(t.refKey);
          return true;
        }).slice(0, 24);
        const sh = createShelf("Recommended For You", recs);
        if (sh) recPlaceholder.replaceWith(sh);
      });
    }
  }

  // 3. Netflix TOP 10 Shelf with Oversized Outlined Rank Numbers
  const top10Label = state.homeFilter === "Movies" ? "Movies Today"
    : state.homeFilter === "TV Shows" ? "TV Shows Today"
      : state.homeFilter === "All" ? "Trending Today"
        : `${state.homeFilter} Today`;
  if (data.top10.length >= 5) {
    const top10El = createShelf(top10Label, data.top10, null, { top10: true });
    if (top10El) body.appendChild(top10El);
  }

  // 4. All Curated Shelves with Paginated Explore All
  for (const shelf of data.shelves) {
    const el = createShelf(shelf.label, shelf.items.slice(0, 30), () => openExploreCollection(shelf));
    if (el) body.appendChild(el);
  }
}

function pickSmartPlayEpisode(full) {
  if (!full || full.kind !== "SERIES") return null;
  const titleResume = Object.values(state.progress)
    .filter((p) => p.refKey === full.refKey && p.duration > 0 && p.position >= 5 && !p.completed)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (titleResume) {
    const match = full.episodes?.find((e) => e.season === titleResume.season && e.episode === titleResume.episode);
    if (match) return match;
  }
  return full.episodes?.find((e) => e.season > 0 && e.available && !state.progress[progressKey(full.refKey, e.season, e.episode)]?.completed)
    || full.episodes?.find((e) => e.season > 0 && e.available)
    || full.episodes?.[0]
    || null;
}

function openExploreCollection(shelf) {
  clearHeroTimer();
  state.detailStack.push({
    type: "collection",
    title: shelf.label,
    shelf: { ...shelf, items: [...(shelf.items || [])], skip: shelf.items?.length || 0, exhausted: false },
  });
  renderCurrentView();
}

function openTitleDetail(title) {
  clearHeroTimer();
  state.detailStack.push({
    type: "title",
    title: title.title,
    preview: title,
    chosenSeason: null,
    activeTab: title.kind === "SERIES" ? "episodes" : "related",
    expandedOverview: false,
  });
  renderCurrentView();
}

// ============================================================================
// Title Details & Collection Screen (Exact 1:1 Android MoviesDetails Layout!)
// ============================================================================
async function renderDetail(container, entry) {
  if (entry.type === "collection") {
    container.innerHTML = `
      <div class="subpage-header">
        <button id="col-back-btn" class="floating-back-btn" title="Back (Alt+Left)">${svgIcon("arrowBack", 20)}</button>
        <span class="page-title">${esc(entry.title)}</span>
      </div>
      <div class="poster-grid" id="col-grid"></div>
      <div id="col-footer" style="text-align:center;padding:8px 0 28px"></div>
    `;
    container.querySelector("#col-back-btn").addEventListener("click", navigateBack);
    const grid = container.querySelector("#col-grid");
    const footer = container.querySelector("#col-footer");
    const renderItems = () => {
      grid.innerHTML = "";
      for (const item of visibleTitles(entry.shelf.items)) {
        grid.appendChild(createPosterCard(item, { watched: isTitleWatched(item.refKey) }));
      }
      footer.innerHTML = entry.shelf.exhausted
        ? `<span style="color:var(--muted);font-size:12.5px">End of catalog</span>`
        : `<button id="col-load-more" class="btn-ghost">Load More</button>`;
      footer.querySelector("#col-load-more")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "Loading…";
        try {
          const nextSkip = entry.shelf.skip;
          let more = await fetchCatalog(entry.shelf.kind, entry.shelf.feed, entry.shelf.genre, nextSkip);
          const rawLen = more.length;
          if (entry.shelf.genre === "Animation" && more.length) {
            more = await filterOutAnimeTitles(more);
          }
          const seen = new Set(entry.shelf.items.map((x) => x.refKey));
          const fresh = more.filter((x) => !seen.has(x.refKey));
          if (!rawLen || !fresh.length) entry.shelf.exhausted = true;
          else {
            entry.shelf.items.push(...fresh);
            entry.shelf.skip = nextSkip + Math.max(rawLen, 50);
          }
        } catch {
          toast("Couldn't load more titles.");
        }
        renderItems();
      });
    };
    renderItems();
    return;
  }

  container.innerHTML = `<div class="shimmer shimmer-hero"></div>`;
  let title = entry.full;
  if (!title) {
    title = await fetchDetails(entry.preview.kind, entry.preview.imdbId)
      .catch(() => state.vaultMeta[entry.preview.imdbId] || entry.preview);
    entry.full = title;
    if (title?.imdbId && (title.overview || title.episodes?.length)) {
      state.vaultMeta[title.imdbId] = title;
      saveStore("vaultMeta", state.vaultMeta);
    }
  }
  if (state.detailStack[state.detailStack.length - 1] !== entry) return;

  const savedEntry = state.saved[title.refKey];
  const userRating = state.ratings[title.refKey] || 0;
  const advisory = deriveMovieAdvisory(title);
  const seasons = [...new Set((title.episodes || []).map((e) => e.season))].sort((a, b) => a - b);
  const titleResume = Object.values(state.progress)
    .filter((p) => p.refKey === title.refKey && p.duration > 0 && p.position >= 5 && !p.completed)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null;
  const activeSeason = entry.chosenSeason ?? (titleResume?.season ?? seasons.find((s) => s > 0) ?? seasons[0] ?? 1);
  const seasonEps = (title.episodes || []).filter((e) => e.season === activeSeason);
  let heroPlayTarget = title.kind === "SERIES"
    ? (titleResume ? title.episodes.find((e) => e.season === titleResume.season && e.episode === titleResume.episode) : null)
      || title.episodes.find((e) => e.season > 0 && e.available && !state.progress[progressKey(title.refKey, e.season, e.episode)]?.completed)
      || seasonEps[0]
      || null
    : null;

  const movieDl = title.kind === "MOVIE" ? findDownloadForEpisode(title.imdbId, null, null) : null;
  const movieDlDone = movieDl?.state === "COMPLETE";
  const movieDlHtml = !movieDl ? `${svgIcon("download", 20)}<span>Download</span>`
    : movieDlDone ? `${svgIcon("downloadDone", 20)}<span>Downloaded${movieDl.progress?.total ? ` (${fmtBytes(movieDl.progress.total)})` : ""}</span>`
      : movieDl.state === "PAUSED" ? `${svgIcon("play", 18)}<span>Paused • Resume</span>`
        : movieDl.state === "WAITING_FOR_NETWORK" ? `${svgIcon("refresh", 18)}<span>Waiting for network…</span>`
          : movieDl.state === "FAILED" ? `${svgIcon("refresh", 20)}<span>Retry Download</span>`
            : `${svgIcon("close", 18)}<span>${esc(movieDl.message || "Downloading…")}</span>`;

  const resumeFrac = titleResume && titleResume.duration > 0 ? Math.min(100, Math.round((titleResume.position / titleResume.duration) * 100)) : 0;
  const resumeRemMin = titleResume ? Math.max(0, Math.floor((titleResume.duration - titleResume.position) / 60)) : 0;
  const regularSeasons = seasons.filter((s) => s > 0).length;
  const sublineParts = [
    title.rating ? `★ ${title.rating.toFixed(1)}` : null,
    title.year ? String(title.year).slice(0, 4) : null,
    regularSeasons > 0 ? `${regularSeasons} ${regularSeasons === 1 ? "Season" : "Seasons"}` : title.runtime,
    "English",
  ].filter(Boolean);

  const isSeriesWithEps = title.kind === "SERIES" && seasons.length > 0;

  container.classList.add("detail-locked");
  const ambientArt = title.backdrop || title.poster || "";
  container.innerHTML = `
  <div class="detail-screen view-fade">
    ${ambientArt ? `<div class="detail-ambient" style="background-image:url('${esc(ambientArt)}')"></div>` : ""}
    <div class="detail-hero">
      <button id="det-back-btn" class="floating-back-btn" title="Back">${svgIcon("arrowBack", 20)}</button>
      <img class="detail-hero-bg" src="${esc(title.backdrop || title.poster || "")}" alt="" />
      <div class="detail-hero-grad"></div>
      <div class="detail-hero-row">
        ${title.poster ? `<img class="detail-poster" src="${esc(title.poster)}" alt="" />` : ""}
        <div class="detail-hero-meta">
          <h1 class="detail-title">${esc(title.title)}</h1>
          <div class="detail-subline">${esc(sublineParts.join("  •  "))}</div>
          <div class="advisory-row">
            <span class="advisory-badge ${advisory.isMature ? "mature" : ""}">${esc(advisory.badge)}</span>
            ${advisory.summary ? `<span>${esc(advisory.summary)}</span>` : ""}
          </div>
        </div>
      </div>
    </div>

    <div class="detail-split">
      <!-- LEFT COLUMN: Pinned Mobile Action Stack + Overview + Cast & Details -->
      <div class="detail-left-col">
        <div class="detail-below-hero">
          <div class="detail-cta-stack">
            <button id="det-play-btn" class="btn-white detail-play-btn">
              ${svgIcon("play", 24)}<span>${heroPlayTarget ? `${titleResume ? "Resume" : "Play"} S${heroPlayTarget.season}:E${heroPlayTarget.episode}` : (titleResume ? "Resume" : "Play")}</span>
            </button>
            ${title.kind === "MOVIE"
              ? `<button id="det-dl-movie-btn" class="btn-elevated detail-dl-btn ${movieDlDone ? "done" : ""}">${movieDlHtml}</button>`
              : `<button id="det-dl-unwatched-btn" class="btn-elevated detail-dl-btn">${svgIcon("download", 20)}<span>Download Unwatched</span></button>`}
          </div>

          ${titleResume ? `
            <div class="detail-resume-bar">
              <div class="detail-resume-track"><div class="detail-resume-fill" style="width:${resumeFrac}%"></div></div>
              <span class="detail-resume-text">${resumeRemMin > 0 ? `${resumeRemMin}m remaining` : "In progress"}</span>
            </div>
          ` : ""}

          <p class="detail-overview" id="det-overview">${esc(title.overview || "")}</p>

          <div class="detail-icon-actions">
            <div class="detail-action-wrap">
              <button id="det-list-btn" class="nx-action-icon ${savedEntry ? "active-red" : ""}">
                ${svgIcon(savedEntry ? "check" : "add", 23)}
                <span>${savedEntry ? esc(LIST_TABS.find((t) => t.id === savedEntry.status)?.label || "My List") : "My List"}</span>
              </button>
              <div id="det-status-menu" class="sort-menu hidden"></div>
            </div>
            <button id="det-rate-btn" class="nx-action-icon ${userRating > 0 ? "active-gold" : ""}">
              ${svgIcon(userRating > 0 ? "star" : "starOutline", 23)}
              <span>${userRating > 0 ? `Rated ${userRating}/10` : "Rate"}</span>
            </button>
            ${title.trailerId ? `
              <button id="det-trailer-btn" class="nx-action-icon">
                ${svgIcon("trailer", 23)}
                <span>Trailer</span>
              </button>
            ` : ""}
          </div>
        </div>

        <div class="cast-details-card">
          ${title.cast?.length ? `<div><div class="cast-field-label">Cast</div><div class="cast-field-val">${esc(title.cast.join(", "))}</div></div>` : ""}
          ${title.directors?.length ? `<div><div class="cast-field-label">Director</div><div class="cast-field-val">${esc(title.directors.join(", "))}</div></div>` : ""}
          ${title.writers?.length ? `<div><div class="cast-field-label">Writers</div><div class="cast-field-val">${esc(title.writers.join(", "))}</div></div>` : ""}
          ${title.genres?.length ? `<div><div class="cast-field-label">Genres</div><div class="cast-field-val">${esc(title.genres.join(", "))}</div></div>` : ""}
          ${title.status ? `<div><div class="cast-field-label">Status</div><div class="cast-field-val">${esc(title.status)}</div></div>` : ""}
          <div><div class="cast-field-label">Maturity Rating</div><div class="cast-field-val">${esc(advisory.badge)}${advisory.summary ? ` • ${esc(advisory.summary)}` : ""}</div></div>
        </div>
      </div>

      <!-- RIGHT COLUMN: Independent Scrolling Episodes / Sets (or More Like This for Movies) -->
      <div class="detail-right-col">
        ${isSeriesWithEps ? `<div class="nx-tabs-top" style="padding:0;flex-shrink:0" id="det-tabs"></div>` : `<h3 class="detail-right-title">More Like This</h3>`}
        <div id="detail-body" class="detail-right-scroll"></div>
      </div>
    </div>
  </div>
  `;

  container.querySelector("#det-back-btn").addEventListener("click", navigateBack);
  const detPlayBtn = container.querySelector("#det-play-btn");
  detPlayBtn.addEventListener("click", () => startPlayback(title, heroPlayTarget));

  // Open clean centered status picker modal so it never clips inside left-column scroll!
  container.querySelector("#det-list-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    openStatusPickerModal(title, () => renderDetail(container, entry));
  });
  container.querySelector("#det-rate-btn").addEventListener("click", () => openRateModal(title, () => renderDetail(container, entry)));
  container.querySelector("#det-trailer-btn")?.addEventListener("click", () => {
    invoke("open_external_url", { url: `https://www.youtube.com/watch?v=${encodeURIComponent(title.trailerId)}` }).catch(() => {});
  });
  container.querySelector("#det-dl-movie-btn")?.addEventListener("click", () => {
    const curDl = findDownloadForEpisode(title.imdbId, null, null);
    if (curDl?.state === "COMPLETE") {
      confirmDeleteSingleDownload(curDl, () => renderDetail(container, entry));
    } else if (curDl?.state === "PAUSED" || curDl?.state === "WAITING_FOR_NETWORK") {
      invoke("vault_resume_download", { key: curDl.key }).then(() => { refreshDownloads(); renderDetail(container, entry); }).catch(() => queueEpisodeDownload(title, null));
    } else if (curDl?.state === "FAILED") {
      invoke("vault_resume_download", { key: curDl.key }).then(() => { refreshDownloads(); renderDetail(container, entry); }).catch(() => queueEpisodeDownload(title, null));
    } else if (isDownloadActive(curDl)) {
      invoke("vault_cancel_download", { key: curDl.key }).then(() => { refreshDownloads(); renderDetail(container, entry); });
    } else {
      queueEpisodeDownload(title, null);
    }
  });

  // Tabs (Episodes/Sets | More Like This | Cast & Details) with Netflix TOP RED BAR!
  let currentGroups = buildEpisodeCardGroups(seasonEps, getCachedSeasonCoverages(title.imdbId, activeSeason) || new Map());
  const tabsEl = container.querySelector("#det-tabs");
  const body = container.querySelector("#detail-body");
  const detDlUnwatched = container.querySelector("#det-dl-unwatched-btn");

  const renderTabsBar = () => {
    const inSetSeason = currentGroups.some((g) => g.isCombined);
    const tabs = [];
    if (isSeriesWithEps) {
      tabs.push({ id: "episodes", label: `${inSetSeason ? "Sets" : "Episodes"} (${currentGroups.length})` });
    }
    tabs.push({ id: "related", label: "More Like This" });
    if (!tabs.some((t) => t.id === entry.activeTab)) entry.activeTab = tabs[0].id;
    if (!tabsEl) return;
    tabsEl.innerHTML = tabs.map((t) => `<button class="nx-tab-top ${entry.activeTab === t.id ? "active" : ""}" data-dtab="${t.id}">${esc(t.label)}</button>`).join("");
    tabsEl.querySelectorAll("[data-dtab]").forEach((b) => b.addEventListener("click", () => {
      entry.activeTab = b.dataset.dtab;
      renderTabsBar();
      renderTabBody();
    }));
  };

  const getAllUnwatchedGroups = (groups) => groups.filter((g) => {
    const allW = g.episodes.every((e) => state.progress[progressKey(title.refKey, e.season, e.episode)]?.completed);
    return (g.episodes.some((e) => e.available) || g.playEpisode.available) && !allW;
  });

  const getDownloadableAnchors = (groups) => getAllUnwatchedGroups(groups).filter((g) => {
    const dl = findDownloadForEpisode(title.imdbId, g.playEpisode.season, g.playEpisode.episode);
    return !(dl && (dl.state === "COMPLETE" || isDownloadActive(dl) || dl.state === "PAUSED"));
  }).map((g) => g.playEpisode);

  const syncUnwatchedBtn = () => {
    if (!detDlUnwatched) return;
    const allUnw = getAllUnwatchedGroups(currentGroups);
    if (!allUnw.length) {
      detDlUnwatched.classList.add("hidden");
      return;
    }
    detDlUnwatched.classList.remove("hidden");
    const avail = getDownloadableAnchors(currentGroups);
    const activeCnt = allUnw.filter((g) => {
      const dl = findDownloadForEpisode(title.imdbId, g.playEpisode.season, g.playEpisode.episode);
      return isDownloadActive(dl) || dl?.state === "PAUSED";
    }).length;
    const allDone = !avail.length && activeCnt === 0;
    detDlUnwatched.classList.toggle("done", allDone);
    if (!avail.length && activeCnt > 0) detDlUnwatched.innerHTML = `${svgIcon("download", 20)}<span>Downloading Unwatched (${activeCnt} active)…</span>`;
    else if (avail.length && activeCnt > 0) detDlUnwatched.innerHTML = `${svgIcon("download", 20)}<span>Download Unwatched (${avail.length} left • ${activeCnt} active)</span>`;
    else if (avail.length) detDlUnwatched.innerHTML = `${svgIcon("download", 20)}<span>Download Unwatched (${avail.length})</span>`;
    else detDlUnwatched.innerHTML = `${svgIcon("downloadDone", 20)}<span>All Unwatched Downloaded (${allUnw.length})</span>`;
  };

  detDlUnwatched?.addEventListener("click", () => {
    const avail = getDownloadableAnchors(currentGroups);
    if (!avail.length) { toast("All unwatched items in this season are already downloaded!"); return; }
    const isSets = currentGroups.some((g) => g.isCombined);
    openDownloadUnwatchedDialog(avail, isSets, async (count) => {
      const pick = avail.slice(0, count);
      toast(`Queueing ${pick.length} ${isSets ? "set" : "episode"}(s)…`);
      for (const ep of pick) await queueEpisodeDownload(title, ep, true);
      await refreshDownloads();
      syncUnwatchedBtn();
      if (entry.activeTab === "episodes") renderTabBody();
    });
  });

  const renderTabBody = async () => {
    body.innerHTML = "";
    body.classList.remove("fade-swap");
    void body.offsetWidth;
    body.classList.add("fade-swap");
    if (entry.activeTab === "related") {
      body.innerHTML = `<div class="shimmer-row">${Array.from({ length: 6 }, () => `<div class="shimmer shimmer-poster"></div>`).join("")}</div>`;
      const g = title.genres?.[0] || null;
      const rel = entry.related || await fetchCatalog(title.kind, "top", g, 0)
        .then((list) => list.filter((x) => x.refKey !== title.refKey).slice(0, 24))
        .catch(() => []);
      entry.related = rel;
      if (entry.activeTab !== "related") return;
      body.innerHTML = "";
      if (!rel.length) { body.innerHTML = `<div class="empty-state"><div>No related titles found.</div></div>`; return; }
      const grid = document.createElement("div");
      grid.className = "poster-grid";
      grid.style.padding = "0";
      for (const item of visibleTitles(rel)) grid.appendChild(createPosterCard(item, { watched: isTitleWatched(item.refKey) }));
      body.appendChild(grid);
      return;
    }

    if (entry.activeTab === "cast") {
      body.innerHTML = `
        <div class="cast-details-card">
          ${title.cast?.length ? `<div><div class="cast-field-label">Cast</div><div class="cast-field-val">${esc(title.cast.join(", "))}</div></div>` : ""}
          ${title.directors?.length ? `<div><div class="cast-field-label">Director</div><div class="cast-field-val">${esc(title.directors.join(", "))}</div></div>` : ""}
          ${title.writers?.length ? `<div><div class="cast-field-label">Writers</div><div class="cast-field-val">${esc(title.writers.join(", "))}</div></div>` : ""}
          ${title.genres?.length ? `<div><div class="cast-field-label">Genres</div><div class="cast-field-val">${esc(title.genres.join(", "))}</div></div>` : ""}
          ${title.status ? `<div><div class="cast-field-label">Status</div><div class="cast-field-val">${esc(title.status)}</div></div>` : ""}
          <div><div class="cast-field-label">Maturity Rating</div><div class="cast-field-val">${esc(advisory.badge)}${advisory.summary ? ` • ${esc(advisory.summary)}` : ""}</div></div>
        </div>
      `;
      return;
    }

    // Episodes / Sets Tab
    if (seasons.length > 1) {
      const toolbar = document.createElement("div");
      toolbar.className = "season-toolbar";
      for (const s of seasons) {
        const b = document.createElement("button");
        b.className = `chip ${s === activeSeason ? "active" : ""}`;
        b.textContent = s === 0 ? "Specials" : `Season ${s}`;
        b.addEventListener("click", () => {
          entry.chosenSeason = s;
          renderDetail(container, entry);
        });
        toolbar.appendChild(b);
      }
      body.appendChild(toolbar);
    }

    const listEl = document.createElement("div");
    listEl.className = "episode-list";
    const renderEpisodeCards = (groups) => {
      currentGroups = groups;
      renderTabsBar();
      syncUnwatchedBtn();
      const inSetSeason = groups.some((g) => g.isCombined);
      if (inSetSeason && groups.length) {
        let targetIdx = -1;
        if (titleResume && titleResume.season === activeSeason) {
          targetIdx = groups.findIndex((g) => g.playEpisode.episode === titleResume.episode);
          if (targetIdx < 0) targetIdx = groups.findIndex((g) => g.episodes.some((e) => e.episode === titleResume.episode));
        }
        if (targetIdx < 0) {
          targetIdx = groups.findIndex((g) => (g.episodes.some((e) => e.available) || g.playEpisode.available) && !g.episodes.every((e) => state.progress[progressKey(title.refKey, e.season, e.episode)]?.completed));
        }
        if (targetIdx < 0) targetIdx = 0;
        heroPlayTarget = groups[targetIdx].playEpisode;
        const isResuming = !!(titleResume && titleResume.season === activeSeason && heroPlayTarget.episode === titleResume.episode);
        detPlayBtn.innerHTML = `${svgIcon("play", 24)}<span>${isResuming ? "Resume" : "Play"} Set ${targetIdx + 1}</span>`;
      }

      listEl.innerHTML = "";
      groups.forEach((group, groupIdx) => {
        const setNum = groupIdx + 1;
        const anchor = group.playEpisode;
        const eps = group.episodes;
        const isCombined = eps.length >= 2;
        const singleEp = eps[0] || anchor;
        const allWatched = eps.every((e) => !!state.progress[progressKey(title.refKey, e.season, e.episode)]?.completed);
        const slotProg = state.progress[slotResumeKey(title.refKey, anchor.season, anchor.episode)]
          || (!allWatched ? state.progress[progressKey(title.refKey, anchor.season, anchor.episode)] : null);
        const epResumePct = slotProg && !slotProg.completed && slotProg.duration > 0 && slotProg.position >= 5
          ? Math.min(100, Math.round((slotProg.position / slotProg.duration) * 100))
          : 0;
        const dl = findDownloadForEpisode(title.imdbId, anchor.season, anchor.episode);
        const card = document.createElement("div");
        card.className = "episode-card";
        card.dataset.season = String(anchor.season);
        card.dataset.ep = String(anchor.episode);
        card.title = allWatched ? "Right-click to mark unwatched" : "Right-click to mark watched";

        const dlDone = dl?.state === "COMPLETE";
        const canPlay = eps.some((e) => e.available) || anchor.available || dlDone;
        const canDownload = !dlDone && (eps.some((e) => e.available) || anchor.available);
        const showDlPill = dlDone || (dl && dl.state !== "CANCELLED") || canDownload;
        if (!canPlay) {
          card.style.opacity = "0.58";
          card.style.cursor = "default";
          card.title = singleEp.releasedAt ? `Airs ${String(singleEp.releasedAt).slice(0, 10)}` : "Not yet released";
        }
        const dlBtnHtml = dlDone ? `${svgIcon("downloadDone", 14)}<span>Remove</span>`
          : dl?.state === "PAUSED" ? `${svgIcon("play", 14)}<span>Resume</span>`
            : dl?.state === "WAITING_FOR_NETWORK" ? `${svgIcon("refresh", 14)}<span>Waiting</span>`
              : isDownloadActive(dl) ? `${svgIcon("close", 14)}<span>Cancel</span>`
                : dl?.state === "FAILED" ? `${svgIcon("refresh", 14)}<span>Retry</span>`
                  : `${svgIcon("download", 14)}<span>Download</span>`;

        const thumbsHtml = eps.map((ep, idx) => `
          <div class="ep-thumb">
            <img src="${esc(ep.thumbnail || title.backdrop || title.poster || "")}" loading="lazy" alt="" />
            ${isCombined ? `<span class="ep-num-tag">E${ep.episode}</span>` : ""}
            ${idx === 0 && allWatched ? `<div class="poster-badge-check" style="width:19px;height:19px;top:4px;right:4px">${svgIcon("check", 12)}</div>` : ""}
            ${idx === eps.length - 1 && !allWatched && epResumePct > 0 ? `<div class="ep-thumb-prog"><div style="width:${epResumePct}%"></div></div>` : ""}
          </div>
        `).join("");

        const metaParts = [];
        if (singleEp.rating) metaParts.push(`★ ${singleEp.rating.toFixed(1)}`);
        if (!singleEp.available && singleEp.releasedAt) metaParts.push(`Airs ${String(singleEp.releasedAt).slice(0, 10)}`);
        if (dlDone && dl.progress?.total) metaParts.push(fmtBytes(dl.progress.total));
        const isOnlyFileSize = dlDone && dl.progress?.total && !singleEp.rating && singleEp.available;
        const dlStatus = dl && dl.state !== "COMPLETE" && dl.state !== "CANCELLED"
          ? (dl.message || dl.state)
          : null;
        const dlPct = dl?.progress?.total > 0 ? Math.min(100, Math.round((dl.progress.bytes / dl.progress.total) * 100)) : 0;

        const textsHtml = (isCombined
          ? `<div class="ep-combo-header">Set ${setNum} (${eps.map((e) => `E${e.episode}`).join(", ")})</div>` +
            eps.map((ep, idx) => `
              ${idx > 0 ? `<div class="ep-combo-divider"></div>` : ""}
              <div class="ep-title">${ep.episode}. ${esc(ep.title)}</div>
              <div class="ep-desc">${esc(ep.overview || "")}</div>
            `).join("")
          : `${inSetSeason ? `<div class="ep-combo-header">Set ${setNum} (E${singleEp.episode})</div>` : ""}
             <div class="ep-title">${singleEp.episode}. ${esc(singleEp.title)}</div>
             <div class="ep-desc">${esc(singleEp.overview || "")}</div>`)
          + (dlStatus ? `<div class="ep-meta-line ep-dl-live-status" style="color:${dl.state === "FAILED" ? "var(--error)" : dl.state === "WAITING_FOR_NETWORK" ? "var(--gold)" : "var(--accent)"}">${esc(dlStatus)}</div>` : (metaParts.length ? `<div class="ep-meta-line ${isOnlyFileSize ? "green" : ""}">${esc(metaParts.join(" • "))}</div>` : ""))
          + (dl && (isDownloadActive(dl) || dl.state === "PAUSED") ? `<div class="ep-dl-bar"><div style="width:${dlPct}%"></div></div>` : "");

        card.innerHTML = `
          <div class="ep-thumb-col">
            ${thumbsHtml}
            ${showDlPill ? `<button class="ep-dl-pill ${dlDone ? "done" : ""}">${dlBtnHtml}</button>` : ""}
          </div>
          <div class="ep-info-col">${textsHtml}</div>
        `;
        if (canPlay) {
          card.addEventListener("click", () => startPlayback(title, anchor));
          card.addEventListener("contextmenu", async (e) => {
            e.preventDefault();
            for (const ep of eps) await toggleEpisodeWatched(title, ep, !allWatched);
            delete state.progress[slotResumeKey(title.refKey, anchor.season, anchor.episode)];
            await saveStore("progress", state.progress);
            toast(allWatched ? (inSetSeason ? `Marked Set ${setNum} unwatched` : `Marked E${singleEp.episode} unwatched`) : (inSetSeason ? `Marked Set ${setNum} watched` : `Marked E${singleEp.episode} watched`));
            renderEpisodeCards(currentGroups);
          });
        }
        card.querySelector(".ep-dl-pill")?.addEventListener("click", (e) => {
          e.stopPropagation();
          const curDl = findDownloadForEpisode(title.imdbId, anchor.season, anchor.episode);
          if (curDl?.state === "COMPLETE") {
            confirmDeleteSingleDownload(curDl, () => renderEpisodeCards(currentGroups));
          } else if (curDl?.state === "PAUSED" || curDl?.state === "WAITING_FOR_NETWORK" || curDl?.state === "FAILED") {
            invoke("vault_resume_download", { key: curDl.key }).then(async () => { await refreshDownloads(); renderEpisodeCards(currentGroups); }).catch(() => queueEpisodeDownload(title, anchor));
          } else if (isDownloadActive(curDl)) {
            invoke("vault_cancel_download", { key: curDl.key }).then(async () => { await refreshDownloads(); renderEpisodeCards(currentGroups); });
          } else {
            queueEpisodeDownload(title, anchor);
          }
        });
        listEl.appendChild(card);
      });
    };
    renderEpisodeCards(currentGroups);
    body.appendChild(listEl);

    if (title.kind === "SERIES" && seasonEps.length >= 2) {
      resolveSeasonEpisodeGroups(title, activeSeason, seasonEps, state.settings.preferredQuality, state.downloads, (updated) => {
        if (state.detailStack[state.detailStack.length - 1] !== entry) return;
        if ((entry.chosenSeason ?? activeSeason) !== activeSeason) return;
        currentGroups = updated;
        if (entry.activeTab === "episodes") renderEpisodeCards(updated);
        else { renderTabsBar(); syncUnwatchedBtn(); }
      });
    }
  };

  renderTabsBar();
  syncUnwatchedBtn();
  renderTabBody();
}

function openRateModal(title, onDone) {
  let score = state.ratings[title.refKey] || 8;
  openModal({
    title: `Rate ${title.title}`,
    html: `
      <div style="font-size:18px;font-weight:800;color:var(--gold)" id="rate-val">★ ${score} / 10</div>
      <input id="rate-slider" class="full-slider" type="range" min="1" max="10" value="${score}" />
    `,
    actions: [
      ...(state.ratings[title.refKey] ? [{
        label: "Clear Rating",
        cls: "btn-danger",
        onClick: async () => {
          delete state.ratings[title.refKey];
          await saveStore("ratings", state.ratings);
          const acc = activeSimkl();
          if (acc) simklRateTitle(acc.token, title.imdbId, title.kind === "SERIES", 0).catch(() => {});
          closeModal();
          onDone();
        },
      }] : []),
      { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
      {
        label: "Save Rating",
        cls: "btn-primary",
        onClick: async () => {
          state.ratings[title.refKey] = score;
          await saveStore("ratings", state.ratings);
          const acc = activeSimkl();
          if (acc) simklRateTitle(acc.token, title.imdbId, title.kind === "SERIES", score).catch(() => {});
          closeModal();
          toast(`Rated ${title.title} ${score}/10`);
          onDone();
        },
      },
    ],
    onMount(root) {
      const sl = root.querySelector("#rate-slider");
      sl.addEventListener("input", () => {
        score = parseInt(sl.value, 10);
        root.querySelector("#rate-val").textContent = `★ ${score} / 10`;
      });
    },
  });
}

function openDownloadUnwatchedDialog(avail, isSets, onEnqueue) {
  const unitP = isSets ? "sets" : "episodes";
  let count = Math.min(avail.length, 5);
  openModal({
    title: isSets ? "Download Sets" : "Download Episodes",
    html: `
      <div style="font-size:13px;color:var(--muted);margin-bottom:10px">${avail.length} unwatched ${unitP} ready to download</div>
      <div style="display:flex;align-items:center;justify-content:center;gap:14px;padding:10px 0">
        <button id="dl-step-minus" class="deck-circle" style="width:38px;height:38px;font-size:18px;font-weight:800">−</button>
        <div id="dl-step-val" style="font-size:22px;font-weight:900;min-width:68px;text-align:center;color:#fff">${count}</div>
        <button id="dl-step-plus" class="deck-circle" style="width:38px;height:38px;font-size:18px;font-weight:800">+</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px">
        ${[1, 3, 5, 10].filter((n) => n < avail.length).map((n) => `<button class="chip" data-dl-q="${n}">Next ${n}</button>`).join("")}
        <button class="chip active" data-dl-q="${avail.length}">All (${avail.length})</button>
      </div>
    `,
    actions: [
      { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
      {
        label: `Download ${count}`,
        cls: "btn-primary",
        onClick: () => { closeModal(); onEnqueue(count); },
      },
    ],
    onMount(root) {
      const valEl = root.querySelector("#dl-step-val");
      const dlBtn = root.querySelector('[data-act="1"]');
      const setCount = (n) => {
        count = Math.max(1, Math.min(avail.length, n));
        valEl.textContent = String(count);
        if (dlBtn) dlBtn.textContent = `Download ${count}`;
      };
      root.querySelector("#dl-step-minus").addEventListener("click", () => setCount(count - 1));
      root.querySelector("#dl-step-plus").addEventListener("click", () => setCount(count + 1));
      root.querySelectorAll("[data-dl-q]").forEach((b) => b.addEventListener("click", () => setCount(parseInt(b.dataset.dlQ, 10))));
    },
  });
}

function confirmDeleteSingleDownload(dl, onDone) {
  const label = dl.season != null && dl.episode != null ? `${dl.title} • S${dl.season}:E${dl.episode}` : dl.title;
  openModal({
    title: "Delete Download?",
    html: `<p style="margin:0;color:var(--muted);font-size:13.5px">Remove saved file for <b>${esc(label)}</b>${dl.progress?.total ? ` (${fmtBytes(dl.progress.total)})` : ""}?</p>`,
    actions: [
      { label: "Keep", cls: "btn-ghost", onClick: closeModal },
      {
        label: "Remove",
        cls: "btn-danger",
        onClick: async () => {
          closeModal();
          await invoke("vault_delete_download", { key: dl.key }).catch(() => {});
          await refreshDownloads();
          toast("Removed download.");
          onDone?.();
        },
      },
    ],
  });
}

// ============================================================================
// My List (Android Parity: Underline Tabs with Downloads First, 6 Sorts, Kind Filter, Random)
// ============================================================================
function collectListItems(subTab) {
  const map = new Map();
  for (const row of Object.values(state.saved)) {
    if (row.status === subTab && row.title) map.set(row.title.refKey, row);
  }
  if (subTab === "watching") {
    for (const r of getContinueWatchingEntries("All")) {
      if (!map.has(r.refKey)) {
        map.set(r.refKey, {
          title: { kind: r.kind, imdbId: r.imdbId, refKey: r.refKey, title: r.title, poster: r.poster, backdrop: r.backdrop, genres: r.genres || [] },
          status: "watching",
          updatedAt: r.updatedAt || 0,
        });
      }
    }
  } else if (subTab === "completed") {
    for (const p of Object.values(state.progress)) {
      if (p.completed && !map.has(p.refKey) && (p.kind === "MOVIE" || isTitleWatched(p.refKey))) {
        map.set(p.refKey, {
          title: { kind: p.kind, imdbId: p.imdbId, refKey: p.refKey, title: p.title, poster: p.poster, backdrop: p.backdrop, genres: p.genres || [] },
          status: "completed",
          updatedAt: p.updatedAt || 0,
        });
      }
    }
  }
  let rows = [...map.values()].filter((r) => !state.settings.hideMature || !isMatureTitle(r.title));
  if (state.listKindFilter !== "ALL") rows = rows.filter((r) => r.title.kind === state.listKindFilter);

  const ratingOf = (r) => state.ratings[r.title.refKey] || r.title.rating || 0;
  const yearOf = (r) => parseInt(String(r.title.year || "0").slice(0, 4), 10) || 0;
  rows.sort((a, b) => {
    switch (state.listSort) {
      case "recent_released": return yearOf(b) - yearOf(a) || (b.updatedAt || 0) - (a.updatedAt || 0);
      case "rating_released": return ratingOf(b) - ratingOf(a) || yearOf(b) - yearOf(a);
      case "rating_added": return ratingOf(b) - ratingOf(a) || (b.updatedAt || 0) - (a.updatedAt || 0);
      case "rating_alpha": return ratingOf(b) - ratingOf(a) || a.title.title.localeCompare(b.title.title);
      case "alpha": return a.title.title.localeCompare(b.title.title);
      default: return (b.updatedAt || 0) - (a.updatedAt || 0);
    }
  });
  return rows;
}

function renderMyList(container) {
  container.innerHTML = "";
  const stickyHead = document.createElement("div");
  stickyHead.className = "sticky-header-stack";
  const tabsBar = document.createElement("div");
  tabsBar.className = "nx-tabs";
  for (const t of LIST_TABS) {
    const cnt = t.id === "downloads"
      ? state.downloads.length
      : collectListItems(t.id).length;
    const b = document.createElement("button");
    b.className = `nx-tab ${state.listSubTab === t.id ? "active" : ""}`;
    b.textContent = cnt > 0 ? `${t.label} (${cnt})` : t.label;
    b.addEventListener("click", () => { state.listSubTab = t.id; renderMyList(container); });
    tabsBar.appendChild(b);
  }
  stickyHead.appendChild(tabsBar);
  container.appendChild(stickyHead);

  if (state.listSubTab === "downloads") {
    const host = document.createElement("div");
    host.id = "downloads-view-host";
    renderDownloads(host);
    container.appendChild(host);
    return;
  }

  if (!activeSimkl()) {
    const banner = document.createElement("div");
    banner.className = "list-guest-strip";
    banner.innerHTML = `<span>Managing lists on this device. Connect SIMKL anytime for cloud sync.</span><button class="text-link-red" id="btn-banner-simkl">Connect</button>`;
    banner.querySelector("#btn-banner-simkl").addEventListener("click", startSimklPinAuth);
    container.appendChild(banner);
  }

  const rows = collectListItems(state.listSubTab);
  const activeSort = SORT_OPTIONS.find((o) => o.id === state.listSort) || SORT_OPTIONS[0];
  const toolbar = document.createElement("div");
  toolbar.className = "list-toolbar";
  toolbar.innerHTML = `
    <div class="sort-wrap">
      <button id="list-sort-btn" class="sort-pill">
        <span class="sort-ic">${svgIcon("sort", 15)}</span>
        <span>${esc(activeSort.label)}</span>
        ${svgIcon("arrowDropDown", 16)}
      </button>
      <div id="list-sort-menu" class="sort-menu hidden">
        ${SORT_OPTIONS.map((o) => `
          <button class="sort-menu-item ${state.listSort === o.id ? "active" : ""}" data-sort-id="${o.id}">
            <span>${esc(o.label)}</span>${state.listSort === o.id ? svgIcon("check", 16) : ""}
          </button>
        `).join("")}
      </div>
    </div>
    ${[["ALL", "All"], ["MOVIE", "Movies"], ["SERIES", "TV Shows"]].map(([k, lbl]) => `
      <button class="chip ${state.listKindFilter === k ? "active" : ""}" data-lkind="${k}">${lbl}</button>
    `).join("")}
    ${rows.length ? `<button id="list-random-btn" class="chip">${svgIcon("shuffle", 14)}<span>Random</span></button>` : ""}
  `;
  const sortMenu = toolbar.querySelector("#list-sort-menu");
  toolbar.querySelector("#list-sort-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    sortMenu.classList.toggle("hidden");
  });
  sortMenu.querySelectorAll("[data-sort-id]").forEach((b) => b.addEventListener("click", () => {
    state.listSort = b.dataset.sortId;
    sortMenu.classList.add("hidden");
    renderMyList(container);
  }));
  toolbar.querySelectorAll("[data-lkind]").forEach((b) => b.addEventListener("click", () => {
    state.listKindFilter = b.dataset.lkind;
    renderMyList(container);
  }));
  toolbar.querySelector("#list-random-btn")?.addEventListener("click", () => {
    openTitleDetail(rows[Math.floor(Math.random() * rows.length)].title);
  });
  stickyHead.appendChild(toolbar);

  if (!rows.length) {
    const emptyMsgs = {
      watching: "Titles you're currently watching will appear here.",
      plantowatch: "Add movies or TV shows to Plan to Watch from any title page.",
      completed: "Finished movies and shows will show up here.",
      hold: "No titles on hold yet.",
      dropped: "No dropped titles.",
    };
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.innerHTML = `<div>${esc(emptyMsgs[state.listSubTab] || "Nothing here yet.")}</div>`;
    container.appendChild(empty);
    return;
  }
  const grid = document.createElement("div");
  grid.className = "poster-grid";
  for (const row of rows) {
    const showWatched = state.listSubTab !== "completed" && isTitleWatched(row.title.refKey);
    grid.appendChild(createPosterCard(row.title, { watched: showWatched }));
  }
  container.appendChild(grid);
}

// ============================================================================
// Downloads Tab (Watched Indicators, Offline Title Pages, Bulk Delete)
// ============================================================================
function renderDownloads(container) {
  container.innerHTML = "";
  const dls = state.downloads;
  if (!dls.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div style="color:var(--accent)">${svgIcon("downloadForOffline", 46)}</div>
        <h3>No Downloads Yet</h3>
        <div>Download movies or episodes from any title page to watch completely offline.</div>
        <button id="dl-empty-folder" class="btn-ghost btn-sm" style="margin-top:4px">Open Downloads Folder</button>
      </div>
    `;
    container.querySelector("#dl-empty-folder")?.addEventListener("click", () => invoke("vault_open_folder").catch(() => {}));
    return;
  }

  const completedDls = dls.filter((d) => d.state === "COMPLETE");
  const queueDls = dls.filter((d) => d.state !== "COMPLETE" && d.state !== "CANCELLED");
  const totalBytes = completedDls.reduce((sum, d) => sum + (d.progress?.total || 0), 0);

  const header = document.createElement("div");
  header.style.cssText = "padding: 12px 20px 0; display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; font-size: 12px; color: var(--muted);";
  header.innerHTML = `
    <span>${completedDls.length} saved • ${fmtBytes(totalBytes) || "0 MB"}${queueDls.length ? ` • ${queueDls.length} in queue` : ""} • Right-click any cover to remove a title</span>
    <button id="dl-open-folder" class="btn-ghost btn-sm">Open Folder</button>
  `;
  header.querySelector("#dl-open-folder").addEventListener("click", () => invoke("vault_open_folder").catch(() => {}));
  container.appendChild(header);

  if (queueDls.length) {
    const hasResumable = queueDls.some((d) => d.state === "PAUSED" || d.state === "WAITING_FOR_NETWORK" || d.state === "FAILED");
    const qSec = document.createElement("section");
    qSec.className = "dl-queue-section";
    qSec.innerHTML = `
      <div class="dl-queue-head">
        <div class="dl-queue-title">Active &amp; Queued Downloads (${queueDls.length})</div>
        ${hasResumable ? `<button id="dl-resume-all" class="btn-ghost btn-sm">Resume All</button>` : ""}
      </div>
      <div class="dl-queue-list"></div>
    `;
    qSec.querySelector("#dl-resume-all")?.addEventListener("click", async () => {
      await invoke("vault_resume_all_downloads").catch(() => {});
      toast("Resuming queued downloads…");
      refreshDownloads();
    });
    const qList = qSec.querySelector(".dl-queue-list");
    for (const d of queueDls) {
      const pct = d.progress?.total > 0 ? Math.min(100, Math.round((d.progress.bytes / d.progress.total) * 100)) : 0;
      const badgeCls = d.state === "WAITING_FOR_NETWORK" ? "waiting" : d.state === "PAUSED" ? "paused" : d.state === "FAILED" ? "failed" : "";
      const badgeTxt = d.state === "WAITING_FOR_NETWORK" ? "Waiting for network" : d.state === "PAUSED" ? "Paused" : d.state === "FAILED" ? "Failed" : d.state === "QUEUED" ? "Queued" : "Downloading";
      const epTag = d.season != null && d.episode != null ? ` • S${d.season}:E${d.episode}` : "";
      const card = document.createElement("div");
      card.className = "dl-queue-card";
      card.innerHTML = `
        <div class="dl-queue-info">
          <div class="dl-queue-name">${esc(d.title)}${esc(epTag)}</div>
          <div class="dl-queue-meta">
            <span class="dl-state-badge ${badgeCls}">${badgeTxt}</span>
            <span>${esc(d.message || "")}</span>
          </div>
          ${d.state !== "FAILED" ? `<div class="ep-dl-bar"><div style="width:${pct}%"></div></div>` : ""}
        </div>
        <div class="dl-queue-actions">
          ${d.state === "DOWNLOADING" || d.state === "QUEUED"
            ? `<button class="dl-mini-btn" data-q-pause="${esc(d.key)}">Pause</button>`
            : `<button class="dl-mini-btn accent" data-q-resume="${esc(d.key)}">${d.state === "FAILED" ? "Retry" : "Resume"}</button>`}
          <button class="dl-mini-btn danger" data-q-cancel="${esc(d.key)}">Cancel</button>
        </div>
      `;
      card.querySelector("[data-q-pause]")?.addEventListener("click", async () => {
        await invoke("vault_pause_download", { key: d.key }).catch(() => {});
        refreshDownloads();
      });
      card.querySelector("[data-q-resume]")?.addEventListener("click", async () => {
        await invoke("vault_resume_download", { key: d.key }).catch(() => {});
        refreshDownloads();
      });
      card.querySelector("[data-q-cancel]")?.addEventListener("click", async () => {
        await invoke("vault_cancel_download", { key: d.key }).catch(() => {});
        refreshDownloads();
      });
      qList.appendChild(card);
    }
    container.appendChild(qSec);
  }

  const bySeries = new Map();
  for (const d of dls) {
    if (!bySeries.has(d.seriesId)) bySeries.set(d.seriesId, []);
    bySeries.get(d.seriesId).push(d);
  }

  const grid = document.createElement("div");
  grid.className = "poster-grid";
  for (const [seriesId, group] of bySeries.entries()) {
    const first = group[0];
    const readyList = group.filter((d) => d.state === "COMPLETE");
    const ready = readyList.length;
    const active = group.filter((d) => isDownloadActive(d)).length;
    const paused = group.filter((d) => d.state === "PAUSED").length;
    const watchedCnt = readyList.filter(isDownloadWatched).length;
    const allWatched = ready > 0 && watchedCnt >= ready && active === 0 && paused === 0;
    const bytes = readyList.reduce((s, d) => s + (d.progress?.total || 0), 0);
    const isSingleMovie = group.length === 1 && first.kind === "MOVIE";
    const sub = isSingleMovie && active > 0 ? (first.message || "Downloading…")
      : isSingleMovie && first.state === "PAUSED" ? "Paused"
        : isSingleMovie && first.state === "FAILED" ? "Download failed"
          : isSingleMovie ? (fmtBytes(bytes) || "Ready offline")
            : active > 0 ? `${ready} Saved • ${active} Downloading`
              : paused > 0 ? `${ready} Saved • ${paused} Paused`
                : ready === 0 ? "Download needs attention"
                  : !allWatched && watchedCnt > 0 ? `${ready} Saved • ${watchedCnt}/${ready} Watched`
                    : `${ready} ${ready === 1 ? "Episode" : "Episodes"} Saved`;
    const cachedFull = state.vaultMeta[seriesId];
    const cardTitle = cachedFull || {
      kind: first.kind || "SERIES",
      imdbId: seriesId,
      refKey: `${first.kind || "SERIES"}:${seriesId}`,
      title: first.title,
      poster: first.poster,
    };
    grid.appendChild(createPosterCard(cardTitle, {
      watched: allWatched,
      subtitleOverride: sub,
      onClick: () => openTitleDetail(cardTitle),
      onBulkDelete: () => confirmBulkDeleteSeries(seriesId, first.title, group),
    }));
  }
  container.appendChild(grid);
}

function confirmBulkDeleteSeries(seriesId, titleName, group) {
  const bytes = group.filter((d) => d.state === "COMPLETE").reduce((s, d) => s + (d.progress?.total || 0), 0);
  const sizeNote = bytes ? ` (${fmtBytes(bytes)})` : "";
  openModal({
    title: group.length > 1 ? "Delete Series Downloads?" : "Delete Download?",
    html: `<p style="margin:0;color:var(--muted);font-size:13.5px;line-height:1.5">Remove all <b>${group.length}</b> saved ${group.length === 1 ? "download" : "downloads"} for <b>${esc(titleName)}</b>${sizeNote}? Any active downloads for this title will also be canceled.</p>`,
    actions: [
      { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
      {
        label: group.length > 1 ? `Delete All (${group.length})` : "Delete",
        cls: "btn-danger",
        onClick: async () => {
          closeModal();
          const n = await invoke("vault_delete_series_downloads", { seriesId }).catch(() => 0);
          await refreshDownloads();
          toast(`Removed ${n} download(s) for ${titleName}`);
        },
      },
    ],
  });
}

// ============================================================================
// Search & Unified Explore Hub (Exact Android In-Page Search + Personalized For You!)
// ============================================================================
let searchDebounceTimer = null;

function getSeedGenres() {
  const counts = new Map();
  for (const s of Object.values(state.saved)) {
    for (const g of s.title?.genres || []) counts.set(g, (counts.get(g) || 0) + 1);
  }
  for (const p of Object.values(state.progress)) {
    for (const g of p.genres || []) counts.set(g, (counts.get(g) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
}

async function loadSearchExplore(chip) {
  const seed = chip === "For You" ? getSeedGenres()[0] || null : null;
  const cacheKey = `${chip}:${seed || ""}`;
  if (state.searchExploreCache.has(cacheKey)) return state.searchExploreCache.get(cacheKey);
  const yr = String(new Date().getFullYear());
  let items = [];
  if (chip === "For You" && seed) {
    const [m, s] = await Promise.all([fetchCatalog("MOVIE", "top", seed).catch(() => []), fetchCatalog("SERIES", "top", seed).catch(() => [])]);
    items = [...m.slice(0, 18), ...s.slice(0, 18)];
  } else if (chip === "For You" || chip === "Trending Now") {
    const [m, s] = await Promise.all([fetchCatalog("MOVIE", "top").catch(() => []), fetchCatalog("SERIES", "top").catch(() => [])]);
    items = [...m.slice(0, 18), ...s.slice(0, 18)];
  } else if (chip === "New Releases") {
    const [m, s] = await Promise.all([fetchCatalog("MOVIE", "year", yr).catch(() => []), fetchCatalog("SERIES", "year", yr).catch(() => [])]);
    items = [...m.slice(0, 18), ...s.slice(0, 18)];
  } else if (chip === "Top Rated") {
    const [m, s] = await Promise.all([fetchCatalog("MOVIE", "imdbRating").catch(() => []), fetchCatalog("SERIES", "imdbRating").catch(() => [])]);
    items = [...m.slice(0, 18), ...s.slice(0, 18)];
  } else if (chip === "Movies") {
    items = await fetchCatalog("MOVIE", "top").catch(() => []);
  } else if (chip === "TV Shows") {
    items = await fetchCatalog("SERIES", "top").catch(() => []);
  } else if (chip === "Cartoons") {
    const [s, m] = await Promise.all([fetchCatalog("SERIES", "top", "Animation").catch(() => []), fetchCatalog("MOVIE", "top", "Animation").catch(() => [])]);
    const [cleanS, cleanM] = await Promise.all([filterOutAnimeTitles(s.slice(0, 28)), filterOutAnimeTitles(m.slice(0, 20))]);
    items = [...cleanS.slice(0, 20), ...cleanM.slice(0, 14)];
  } else {
    const [m, s] = await Promise.all([fetchCatalog("MOVIE", "top", chip).catch(() => []), fetchCatalog("SERIES", "top", chip).catch(() => [])]);
    items = [...m.slice(0, 18), ...s.slice(0, 18)];
  }
  if (items.length > 0) state.searchExploreCache.set(cacheKey, items);
  return items;
}

function renderSearch(container, focusInput = false) {
  container.innerHTML = `
    <div class="search-page-wrap">
      <div class="sticky-header-stack">
        <div class="inpage-search-wrap">
          <div class="inpage-search-box">
            <span class="inpage-search-ic">${svgIcon("search", 20)}</span>
            <input id="inpage-search-input" type="text" placeholder="Search movies, TV shows &amp; cartoons…" autocomplete="off" value="${esc(state.searchQuery)}" />
            <button id="inpage-search-clear" class="inpage-search-clear ${state.searchQuery ? "" : "hidden"}" title="Clear">${svgIcon("close", 18)}</button>
          </div>
        </div>
        <div id="search-chip-bar-slot"></div>
      </div>
      <div id="search-results-host"></div>
    </div>
  `;

  const inp = container.querySelector("#inpage-search-input");
  const clearBtn = container.querySelector("#inpage-search-clear");
  const chipSlot = container.querySelector("#search-chip-bar-slot");
  const host = container.querySelector("#search-results-host");

  const renderBody = async () => {
    host.innerHTML = "";
    chipSlot.innerHTML = "";
    const q = state.searchQuery.trim();
    if (q.length >= 2) {
      const bar = document.createElement("div");
      bar.className = "chip-bar";
      for (const [k, lbl] of [["ALL", "All"], ["MOVIE", "Movies"], ["SERIES", "TV Shows"]]) {
        const b = document.createElement("button");
        b.className = `chip ${state.searchKindFilter === k ? "active" : ""}`;
        b.textContent = lbl;
        b.addEventListener("click", () => { state.searchKindFilter = k; renderBody(); });
        bar.appendChild(b);
      }
      chipSlot.appendChild(bar);

      if (state.searching) {
        host.innerHTML += `<div style="display:flex;justify-content:center;padding:48px 0"><div class="spinner"></div></div>`;
        return;
      }

      const filtered = visibleTitles(state.searchResults).filter((t) => state.searchKindFilter === "ALL" || t.kind === state.searchKindFilter);
      if (state.searchError) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.innerHTML = `<h3>Couldn't Reach Catalog</h3><div>Check your internet connection and try again.</div><button id="search-retry-btn" class="btn-primary btn-sm" style="margin-top:6px">Try Again</button>`;
        empty.querySelector("#search-retry-btn").addEventListener("click", async () => {
          state.searching = true;
          state.searchError = false;
          renderBody();
          try {
            state.searchResults = await searchCatalog(q);
          } catch {
            state.searchResults = [];
            state.searchError = true;
          }
          state.searching = false;
          if (state.tab === "search" && state.detailStack.length === 0) renderBody();
        });
        host.appendChild(empty);
        return;
      }
      if (!filtered.length) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.innerHTML = `<h3>No Matches Found</h3><div>No movies or TV shows matched “${esc(q)}”.</div>`;
        host.appendChild(empty);
        return;
      }
      const grid = document.createElement("div");
      grid.className = "poster-grid";
      for (const item of filtered) grid.appendChild(createPosterCard(item, { watched: isTitleWatched(item.refKey) }));
      host.appendChild(grid);
      return;
    }

    // Explore Hub
    const bar = document.createElement("div");
    bar.className = "chip-bar";
    for (const c of SEARCH_EXPLORE_CHIPS) {
      const b = document.createElement("button");
      b.className = `chip ${state.searchExploreChip === c ? "active" : ""}`;
      b.textContent = c;
      b.addEventListener("click", () => { state.searchExploreChip = c; renderBody(); });
      bar.appendChild(b);
    }
    chipSlot.appendChild(bar);

    const acc = activeSimkl();
    const hasSeeds = getSeedGenres().length > 0;
    const heading = document.createElement("div");
    heading.className = "search-explore-heading";
    heading.textContent = state.searchExploreChip === "For You"
      ? (acc ? `For You, @${acc.username}` : hasSeeds ? "Recommended From Your List" : "Top Picks")
      : state.searchExploreChip;
    host.appendChild(heading);

    const grid = document.createElement("div");
    grid.className = "poster-grid";
    grid.innerHTML = Array.from({ length: 12 }, () => `<div class="shimmer shimmer-poster" style="width:100%"></div>`).join("");
    host.appendChild(grid);

    const items = await loadSearchExplore(state.searchExploreChip);
    if (state.tab !== "search" || state.searchQuery.trim().length >= 2 || state.detailStack.length > 0) return;
    grid.innerHTML = "";
    const vis = visibleTitles(items);
    if (!vis.length) {
      grid.remove();
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = `<h3>Couldn't Reach Catalog</h3><div>Check your connection to browse ${esc(state.searchExploreChip)}.</div><button id="explore-retry-btn" class="btn-primary btn-sm" style="margin-top:6px">Try Again</button>`;
      empty.querySelector("#explore-retry-btn").addEventListener("click", () => renderBody());
      host.appendChild(empty);
      return;
    }
    for (const item of vis) grid.appendChild(createPosterCard(item, { watched: isTitleWatched(item.refKey) }));
  };

  inp.addEventListener("input", () => {
    state.searchQuery = inp.value;
    clearBtn.classList.toggle("hidden", !inp.value);
    clearTimeout(searchDebounceTimer);
    const q = state.searchQuery.trim();
    if (q.length < 2) {
      state.searching = false;
      state.searchError = false;
      state.searchResults = [];
      renderBody();
      return;
    }
    searchDebounceTimer = setTimeout(async () => {
      state.searching = true;
      state.searchError = false;
      renderBody();
      try {
        state.searchResults = await searchCatalog(q);
      } catch {
        state.searchResults = [];
        state.searchError = true;
      }
      state.searching = false;
      if (state.tab === "search" && state.detailStack.length === 0) renderBody();
    }, 360);
  });

  clearBtn.addEventListener("click", () => {
    inp.value = "";
    state.searchQuery = "";
    state.searchResults = [];
    state.searching = false;
    state.searchError = false;
    clearBtn.classList.add("hidden");
    renderBody();
    inp.focus();
  });

  renderBody();
  if (focusInput) { inp.focus(); inp.select(); }
}

// ============================================================================
// Account & Settings (Exact 1:1 Android MoviesSettings.kt #17171C Cards + Switches!)
// ============================================================================
function renderSettings(container) {
  const s = state.settings;
  const acc = activeSimkl();
  const dlDone = state.downloads.filter((d) => d.state === "COMPLETE");
  const dlBytes = dlDone.reduce((sum, d) => sum + (d.progress?.total || 0), 0);

  container.innerHTML = `
    <div class="settings-wrap">
      <!-- 1. SIMKL Accounts -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic">${svgIcon("accountCircle", 20)}</span>
          <h3 class="section-head-title">SIMKL Accounts</h3>
        </div>

        <div class="account-hero-row">
          <div class="account-avatar-lg">
            ${acc?.avatar ? `<img src="${esc(acc.avatar)}" alt="" />` : svgIcon("accountCircle", 36)}
          </div>
          <div style="flex:1;min-width:0">
            <div class="account-hero-name">${acc ? esc(acc.username) : "Local Guest Mode"}</div>
            <div class="account-hero-status ${acc ? "ok" : ""}">
              ${acc ? "My List &amp; watch history synced with SIMKL" : "Lists &amp; history are saved on this device"}
            </div>
          </div>
          ${acc ? `<button id="btn-simkl-sync" class="btn-ghost btn-sm">${svgIcon("refresh", 16)}<span>Sync</span></button>` : ""}
        </div>

        ${state.simklAccounts.length ? `
          <div class="card-divider"></div>
          <div class="saved-acc-kicker">${state.simklAccounts.length > 1 ? "Switch Account" : "Saved Account"}</div>
          <div class="modal-list">
            ${state.simklAccounts.map((a) => `
              <div class="saved-acc-row ${a.id === acc?.id ? "active" : ""}" data-set-acc="${esc(a.id)}">
                <div class="saved-acc-left">
                  <div class="saved-acc-avatar">
                    ${a.avatar ? `<img src="${esc(a.avatar)}" alt="" />` : svgIcon("accountCircle", 24)}
                  </div>
                  <div style="min-width:0">
                    <div style="display:flex;align-items:center;gap:8px">
                      <span style="font-size:14px;font-weight:700;color:#fff">${esc(a.username)}</span>
                      ${a.id === acc?.id ? `<span class="active-pill-red">ACTIVE</span>` : ""}
                    </div>
                    <div style="font-size:11px;color:var(--muted)">${a.id === acc?.id ? "Active account" : "Click to switch"}</div>
                  </div>
                </div>
                <button class="icon-muted-btn" data-rem-acc="${esc(a.id)}" title="Remove account">${svgIcon("deleteOutline", 20)}</button>
              </div>
            `).join("")}
          </div>
        ` : ""}

        <div class="card-divider"></div>
        <div class="btn-row-equal">
          <button id="btn-simkl-add" class="btn-primary">${svgIcon("add", 18)}<span>${state.simklAccounts.length ? "Add Account" : "Connect SIMKL"}</span></button>
        </div>
        ${acc ? `<button id="btn-set-guest" class="btn-ghost btn-full">Switch to Local Guest Mode</button>` : ""}
      </div>

      <!-- 2. Streaming & Playback -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic">${svgIcon("playCircleOutline", 20)}</span>
          <h3 class="section-head-title">Streaming &amp; Playback</h3>
        </div>

        <div class="choice-block">
          <div class="choice-label"><span>Preferred Quality</span></div>
          <div class="choice-grid">
            ${["720p", "1080p", "4K"].map((q) => `<button class="choice-tile ${s.preferredQuality === q ? "active" : ""}" data-qual="${q}">${q}</button>`).join("")}
          </div>
        </div>

        <div class="card-divider"></div>
        <div class="choice-block">
          <div class="choice-label"><span>Default Playback Speed</span></div>
          <div class="choice-grid">
            ${[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((sp) => `<button class="choice-tile ${Math.abs((s.defaultSpeed || 1) - sp) < 0.05 ? "active" : ""}" data-spd="${sp}">${sp}×</button>`).join("")}
          </div>
        </div>

        <div class="card-divider"></div>
        <div class="choice-block">
          <div class="choice-label"><span>Subtitle Size</span></div>
          <div class="choice-grid">
            ${SUB_SIZES.map((sz) => `<button class="choice-tile ${Math.abs((s.subScale || 1) - sz.scale) < 0.05 ? "active" : ""}" data-subsz="${sz.scale}">${sz.label}</button>`).join("")}
          </div>
        </div>

        <div class="card-divider"></div>
        <div class="setting-row">
          <div><div class="setting-label">Black Fill Behind Subtitles</div><div class="setting-sub">Crisp dark box for high readability.</div></div>
          ${renderSwitch("set-subbg", s.subBlackFill)}
        </div>
        <div class="setting-row">
          <div><div class="setting-label">Autoplay Next Episode</div><div class="setting-sub">8-second Up Next countdown at the end of an episode.</div></div>
          ${renderSwitch("set-autoplay", s.autoplay)}
        </div>
        <div class="setting-row">
          <div><div class="setting-label">Auto-Skip Intros</div><div class="setting-sub">Jumps past verified title openings automatically.</div></div>
          ${renderSwitch("set-autoskip", s.autoSkipIntro)}
        </div>
        <div class="setting-row">
          <div><div class="setting-label">Persistent Bottom Progress Bar</div><div class="setting-sub">Shows a slim crimson progress line in fullscreen when controls hide.</div></div>
          ${renderSwitch("set-persist-prog", s.persistentProgress)}
        </div>
      </div>

      <!-- 3. Watch Tracking -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic">${svgIcon("trackChanges", 20)}</span>
          <h3 class="section-head-title">Watch Tracking</h3>
        </div>

        <div class="setting-row">
          <div><div class="setting-label">Mark Watched &amp; Sync Progress</div><div class="setting-sub">Record completed episodes locally and to SIMKL.</div></div>
          ${renderSwitch("set-report", s.reportProgress)}
        </div>

        <div class="card-divider"></div>
        <div class="choice-block" id="comp-threshold-block" style="${s.reportProgress ? "" : "opacity:0.45"}">
          <div class="choice-label">
            <span>Track watched at percentage</span>
            <span id="set-comp-val" style="color:var(--accent);font-weight:800;font-size:13px">${s.completionPct}%</span>
          </div>
          <input id="set-comp-slider" class="full-slider" type="range" min="10" max="100" step="5" value="${s.completionPct}" ${s.reportProgress ? "" : "disabled"} />
          <div class="choice-grid">
            ${[50, 75, 80, 90, 95].map((p) => `<button class="choice-tile ${s.completionPct === p ? "active" : ""}" data-comp="${p}" ${s.reportProgress ? "" : "disabled"}>${p}%</button>`).join("")}
          </div>
        </div>

        <div class="card-divider"></div>
        <div class="setting-row">
          <div><div class="setting-label">Remember Playback Position</div><div class="setting-sub">Resume movies and sets where you left off.</div></div>
          ${renderSwitch("set-remember", s.rememberPosition)}
        </div>
      </div>

      <!-- 4. Content & Safety -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic">${svgIcon("visibilityOff", 20)}</span>
          <h3 class="section-head-title">Content &amp; Safety</h3>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">Hide Mature Titles (R / TV-MA / 18+)</div><div class="setting-sub">Filters adult-rated titles from Home, Search, and My List.</div></div>
          ${renderSwitch("set-hide-mature", s.hideMature)}
        </div>
        <div class="setting-row">
          <div><div class="setting-label">Do Not Track Mature Titles</div><div class="setting-sub">Skip local history and SIMKL sync for mature titles.</div></div>
          ${renderSwitch("set-dnt-mature", s.doNotTrackMature)}
        </div>
      </div>

      <!-- 5. Downloads & About -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic green">${svgIcon("downloadDone", 20)}</span>
          <h3 class="section-head-title">Downloads &amp; About</h3>
        </div>
        <div class="setting-row">
          <div>
            <div style="font-size:13.5px;font-weight:700;color:var(--green)">${dlDone.length} Offline ${dlDone.length === 1 ? "Video" : "Videos"} Saved • ${fmtBytes(dlBytes) || "0 MB"}</div>
            <div class="setting-sub">Nanami Movies v${esc(state.appVersion)}</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button id="btn-open-folder" class="btn-ghost btn-sm">Open Folder</button>
            <button id="btn-open-dls" class="btn-ghost btn-sm">Open Downloads</button>
          </div>
        </div>

        <div class="card-divider"></div>
        <div id="update-status-text" class="setting-sub">Updates download and install automatically.</div>
        <div id="update-prog-wrap" class="update-progress-wrap hidden">
          <div class="update-progress-track"><div id="update-prog-fill" class="update-progress-fill"></div></div>
          <div id="update-prog-lbl" class="setting-sub">Downloading update…</div>
        </div>
        <div class="btn-row-equal">
          <button id="btn-check-update" class="btn-ghost">Check for Updates</button>
          <button id="btn-run-diag" class="btn-ghost">Check Connection</button>
          <button id="btn-whats-new" class="btn-ghost">What's New</button>
        </div>
        <button id="btn-install-rotator" class="btn-rotator-subtle">Install Latest Rotator (Testing)</button>
        <div id="diag-status" class="setting-sub hidden"></div>
        <div id="diag-results" class="modal-list hidden"></div>
        <button id="btn-copy-diag" class="btn-primary btn-full hidden">Copy Connection Report</button>
      </div>
    </div>
  `;

  container.querySelector("#btn-simkl-add").addEventListener("click", startSimklPinAuth);
  container.querySelector("#btn-simkl-sync")?.addEventListener("click", () => syncSimklLibrary(true));
  container.querySelectorAll("[data-set-acc]").forEach((row) => row.addEventListener("click", async (e) => {
    if (e.target.closest("[data-rem-acc]")) return;
    if (state.activeSimklId === row.dataset.setAcc) return;
    state.activeSimklId = row.dataset.setAcc;
    await saveStore("activeSimklId", state.activeSimklId);
    updateRailUI();
    renderSettings(container);
    syncSimklLibrary(true);
  }));
  container.querySelector("#btn-set-guest")?.addEventListener("click", async () => {
    state.activeSimklId = null;
    await saveStore("activeSimklId", null);
    updateRailUI();
    renderSettings(container);
    toast("Switched to Local Guest Mode.");
  });
  container.querySelectorAll("[data-rem-acc]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const id = b.dataset.remAcc;
    const victim = state.simklAccounts.find((a) => a.id === id);
    openModal({
      title: "Remove SIMKL Account?",
      html: `<p style="margin:0;color:var(--muted);font-size:13.5px;line-height:1.5">Sign out and remove <b>${esc(victim?.username || "this account")}</b> from Nanami Movies? Your local downloads and history stay on this device.</p>`,
      actions: [
        { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
        {
          label: "Remove",
          cls: "btn-danger",
          onClick: async () => {
            closeModal();
            state.simklAccounts = state.simklAccounts.filter((a) => a.id !== id);
            if (state.activeSimklId === id) state.activeSimklId = state.simklAccounts[0]?.id || null;
            await saveStore("simklAccounts", state.simklAccounts);
            await saveStore("activeSimklId", state.activeSimklId);
            updateRailUI();
            renderSettings(container);
            toast("Removed SIMKL account.");
          },
        },
      ],
    });
  }));

  container.querySelectorAll("[data-qual]").forEach((b) => b.addEventListener("click", () => {
    state.settings.preferredQuality = b.dataset.qual; saveStore("settings", state.settings); renderSettings(container);
  }));
  container.querySelectorAll("[data-spd]").forEach((b) => b.addEventListener("click", () => {
    state.settings.defaultSpeed = parseFloat(b.dataset.spd); saveStore("settings", state.settings); renderSettings(container);
  }));
  container.querySelectorAll("[data-subsz]").forEach((b) => b.addEventListener("click", () => {
    state.settings.subScale = parseFloat(b.dataset.subsz); saveStore("settings", state.settings);
    invoke("mpv_set_sub_style", { scale: state.settings.subScale, blackFill: state.settings.subBlackFill }).catch(() => {});
    renderSettings(container);
  }));
  container.querySelector("#set-subbg").addEventListener("change", (e) => {
    state.settings.subBlackFill = e.target.checked; saveStore("settings", state.settings);
    invoke("mpv_set_sub_style", { scale: state.settings.subScale, blackFill: state.settings.subBlackFill }).catch(() => {});
  });
  container.querySelector("#set-autoplay").addEventListener("change", (e) => { state.settings.autoplay = e.target.checked; saveStore("settings", state.settings); });
  container.querySelector("#set-autoskip").addEventListener("change", (e) => { state.settings.autoSkipIntro = e.target.checked; saveStore("settings", state.settings); });
  container.querySelector("#set-persist-prog").addEventListener("change", (e) => {
    state.settings.persistentProgress = e.target.checked;
    saveStore("settings", state.settings);
    updateWatchOverlayUI();
  });
  container.querySelector("#set-report").addEventListener("change", (e) => {
    state.settings.reportProgress = e.target.checked;
    saveStore("settings", state.settings);
    renderSettings(container);
  });
  container.querySelector("#set-remember").addEventListener("change", (e) => { state.settings.rememberPosition = e.target.checked; saveStore("settings", state.settings); });
  container.querySelector("#set-hide-mature").addEventListener("change", (e) => { state.settings.hideMature = e.target.checked; saveStore("settings", state.settings); });
  container.querySelector("#set-dnt-mature").addEventListener("change", (e) => { state.settings.doNotTrackMature = e.target.checked; saveStore("settings", state.settings); });
  const compSlider = container.querySelector("#set-comp-slider");
  compSlider.addEventListener("input", (e) => {
    state.settings.completionPct = parseInt(e.target.value, 10);
    container.querySelector("#set-comp-val").textContent = `${state.settings.completionPct}%`;
  });
  compSlider.addEventListener("change", () => {
    saveStore("settings", state.settings);
    renderSettings(container);
  });
  container.querySelectorAll("[data-comp]").forEach((b) => b.addEventListener("click", () => {
    state.settings.completionPct = parseInt(b.dataset.comp, 10);
    saveStore("settings", state.settings);
    renderSettings(container);
  }));
  container.querySelector("#btn-open-folder").addEventListener("click", () => invoke("vault_open_folder").catch(() => {}));
  container.querySelector("#btn-open-dls").addEventListener("click", () => {
    state.tab = "list";
    state.listSubTab = "downloads";
    state.detailStack = [];
    renderCurrentView();
  });
  container.querySelector("#btn-whats-new").addEventListener("click", () => openWhatsNewModal(true));

  let lastDiagText = "";
  container.querySelector("#btn-run-diag").addEventListener("click", async () => {
    const st = container.querySelector("#diag-status");
    const listEl = container.querySelector("#diag-results");
    const copyBtn = container.querySelector("#btn-copy-diag");
    st.classList.remove("hidden");
    listEl.classList.remove("hidden");
    listEl.innerHTML = `<div class="diag-row">Checking connection…</div>`;
    const results = await runMovieDiagnostics((i, total, msg) => { st.textContent = `${msg} (${i}/${total})`; });
    st.textContent = "Connection check complete.";
    listEl.innerHTML = results.map((r) => `
      <div class="diag-row">
        <span>${esc(r.name)}</span>
        <span style="color:${r.ok ? "var(--green)" : "var(--error)"};font-weight:700">${r.ok ? "Connected" : "Unavailable"}</span>
      </div>
    `).join("");
    lastDiagText = [
      `Nanami Movies v${state.appVersion} Connection Report (${new Date().toISOString()})`,
      `SIMKL: ${activeSimkl() ? "Connected" : "Guest"}`,
      `Saved Downloads: ${dlDone.length} items (${fmtBytes(dlBytes) || "0 MB"})`,
      ...results.map((r) => `- ${r.name}: ${r.ok ? "Connected" : "Unavailable"}`),
    ].join("\n");
    copyBtn.classList.remove("hidden");
  });
  container.querySelector("#btn-copy-diag").addEventListener("click", () => {
    if (!lastDiagText) return;
    navigator.clipboard?.writeText(lastDiagText).then(() => toast("Copied connection report."));
  });

  const runInstallerWithProgress = async (res, statusEl) => {
    const progWrap = container.querySelector("#update-prog-wrap");
    const progFill = container.querySelector("#update-prog-fill");
    const progLbl = container.querySelector("#update-prog-lbl");
    progWrap?.classList.remove("hidden");
    let unlisten = null;
    try {
      unlisten = await listen("updater:progress", (ev) => {
        const pct = Math.max(0, Math.min(100, Number(ev.payload?.percent || 0)));
        if (progFill) progFill.style.width = `${pct}%`;
        if (progLbl) progLbl.textContent = ev.payload?.status || `Downloading… ${pct}%`;
      });
      await invoke("install_app_update", {
        expectedSha256: res.sha256 || "",
        downloadUrl: res.downloadUrl || null,
        assetName: res.assetName || null,
      });
    } catch (e) {
      if (statusEl) statusEl.textContent = "Update couldn't be installed. Try again later.";
      toast(typeof e === "string" ? e : "Update couldn't be installed. Try again later.");
    } finally {
      if (unlisten) { try { unlisten(); } catch {} }
    }
  };

  container.querySelector("#btn-check-update").addEventListener("click", async () => {
    const lbl = container.querySelector("#update-status-text");
    lbl.textContent = "Checking for updates…";
    try {
      const res = await invoke("check_app_update");
      if (res.hasUpdate) {
        lbl.innerHTML = `Update available: <b>v${esc(res.latestVersion)}</b>!`;
        openModal({
          title: `Update to v${res.latestVersion}?`,
          html: `<p style="margin:0;color:var(--muted);font-size:13.5px">A new version is ready to download and install (${fmtBytes(res.exeSize)}).</p>`,
          actions: [
            { label: "Later", cls: "btn-ghost", onClick: closeModal },
            {
              label: "Install Now",
              cls: "btn-primary",
              onClick: async () => {
                closeModal();
                toast("Downloading update…");
                await runInstallerWithProgress(res, lbl);
              },
            },
          ],
        });
      } else {
        lbl.textContent = `You're up to date (v${res.currentVersion}).`;
      }
    } catch {
      lbl.textContent = "Couldn't check for updates right now.";
    }
  });

  container.querySelector("#btn-install-rotator").addEventListener("click", async () => {
    const lbl = container.querySelector("#update-status-text");
    lbl.textContent = "Checking latest testing rotator…";
    try {
      const res = await invoke("check_rotator_update");
      lbl.textContent = `Rotator build ready: ${res.latestVersion}`;
      openModal({
        title: "Install Testing Rotator Build?",
        html: `
          <div class="whats-new-badge" style="margin-bottom:8px">PRE-RELEASE TESTING</div>
          <p style="margin:0;color:var(--muted);font-size:13px;line-height:1.5">
            Rotator builds contain unfinished fixes and features for testing.
            Install <b>${esc(res.latestVersion)}</b> (${fmtBytes(res.exeSize) || "installer"})?
          </p>
        `,
        actions: [
          { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
          {
            label: "Install Rotator",
            cls: "btn-primary",
            onClick: async () => {
              closeModal();
              toast("Downloading rotator build…");
              await runInstallerWithProgress(res, lbl);
            },
          },
        ],
      });
    } catch {
      lbl.textContent = "Couldn't reach rotator build right now.";
      toast("Couldn't find a testing rotator build.");
    }
  });
}

function openWhatsNewModal(manual = false) {
  openModal({
    title: APP_WHATS_NEW.headline,
    html: `
      <div class="whats-new-badge">v${esc(state.appVersion)}</div>
      <ul class="whats-new-list">
        ${APP_WHATS_NEW.items.map((item) => `<li>${esc(item)}</li>`).join("")}
      </ul>
    `,
    actions: [{ label: manual ? "Close" : "Got It", cls: "btn-primary", onClick: closeModal }],
  });
}

function openRemoteNoticeModal(notice) {
  const isForce = notice.type === "force_update";
  const actions = [];
  if (!isForce) {
    actions.push({
      label: "Dismiss",
      cls: "btn-ghost",
      onClick: async () => {
        if (notice.dismissible !== false && !state.dismissedNotices.includes(notice.id)) {
          state.dismissedNotices.push(notice.id);
          await saveStore("dismissedNotices", state.dismissedNotices);
        }
        closeModal();
      },
    });
  }
  if (notice.actionUrl || notice.type === "force_update" || notice.type === "soft_update") {
    actions.push({
      label: notice.actionLabel || (isForce ? "Update Now" : "Open"),
      cls: "btn-primary",
      onClick: async () => {
        if (notice.actionUrl) {
          invoke("open_external_url", { url: notice.actionUrl }).catch(() => {});
          if (!isForce) closeModal();
        } else {
          toast("Checking for update…");
          try {
            const res = await invoke("check_app_update");
            if (res.hasUpdate || res.downloadUrl) {
              await invoke("install_app_update", {
                expectedSha256: res.sha256 || "",
                downloadUrl: res.downloadUrl || null,
                assetName: res.assetName || null,
              });
            } else {
              toast("No update package found yet.");
            }
          } catch {
            toast("Couldn't download update right now.");
          }
        }
      },
    });
  } else if (!actions.length) {
    actions.push({ label: "OK", cls: "btn-primary", onClick: closeModal });
  }
  openModal({
    title: notice.title || (isForce ? "Update Required" : "Announcement"),
    html: `<p style="margin:0;color:#DDE0EA;font-size:13.5px;line-height:1.55;white-space:pre-line">${esc(notice.message || "")}</p>`,
    actions,
    dismissible: !isForce,
  });
}

async function runStartupNotices() {
  const notice = await fetchRemoteNotice("movies-desktop", state.appVersion).catch(() => null);
  if (notice && notice.type === "force_update") {
    openRemoteNoticeModal(notice);
    return;
  }
  if (state.lastSeenVersion !== state.appVersion) {
    state.lastSeenVersion = state.appVersion;
    await saveStore("lastSeenVersion", state.appVersion);
    openWhatsNewModal(false);
    return;
  }
  if (notice && !state.dismissedNotices.includes(notice.id)) {
    openRemoteNoticeModal(notice);
  }
}

async function completeSimklToken(accessToken) {
  const prof = await simklProfile(accessToken).catch(() => null);
  const username = prof?.user?.name || "SIMKL";
  const id = String(prof?.account?.id || username);
  const avatar = prof?.user?.avatar || null;
  const entry = { id, token: accessToken, username, avatar };
  state.simklAccounts = [...state.simklAccounts.filter((a) => a.id !== id), entry];
  state.activeSimklId = id;
  await saveStore("simklAccounts", state.simklAccounts);
  await saveStore("activeSimklId", id);
  closeModal();
  updateRailUI();
  updateTopbar();
  toast(`Connected to SIMKL as @${username}!`);
  await syncSimklLibrary(false);
  renderCurrentView();
}

async function runLegacySimklPinFlow() {
  try {
    const pin = await simklStartPin();
    let cancelled = false;
    openModal({
      title: "Connect SIMKL with PIN",
      html: `
        <p style="margin:0;color:var(--muted);font-size:13.5px">Open <b>${esc(pin.verification_url)}</b> and enter this code:</p>
        <div style="font-size:28px;font-weight:900;letter-spacing:4px;text-align:center;padding:14px;background:#181822;border-radius:8px;border:1px solid var(--accent)">${esc(pin.user_code)}</div>
        <div id="simkl-pin-status" style="font-size:12px;color:var(--muted);text-align:center">Waiting for authorization…</div>
      `,
      actions: [
        { label: "Open Browser", cls: "btn-primary", onClick: () => invoke("open_external_url", { url: pin.verification_url }) },
        { label: "Cancel", cls: "btn-ghost", onClick: () => { cancelled = true; closeModal(); } },
      ],
    });
    invoke("open_external_url", { url: pin.verification_url }).catch(() => {});
    const interval = Math.max(4, pin.interval || 5) * 1000;
    const expires = Date.now() + (pin.expires_in || 300) * 1000;
    while (!cancelled && Date.now() < expires) {
      await new Promise((r) => setTimeout(r, interval));
      if (cancelled) break;
      const poll = await simklPollPin(pin.user_code).catch(() => null);
      if (poll && poll.result === "OK" && poll.access_token) {
        await completeSimklToken(poll.access_token);
        return;
      }
    }
  } catch (e) {
    toast(`SIMKL sign-in error: ${e.message}`);
  }
}

function startSimklPinAuth(clearCookies = false) {
  const freshCookies = Boolean(clearCookies || state.simklAccounts.length > 0);
  const randomNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

  const startOAuth = async (inApp) => {
    try {
      const { verifier, challenge } = await createSimklPkcePair();
      const nonce = randomNonce();
      const authorizeUrlTemplate =
        `https://simkl.com/oauth2/authorize?client_id=${encodeURIComponent(SIMKL_CLIENT_ID)}` +
        `&redirect_uri=${encodeURIComponent(SIMKL_REDIRECT_URI)}` +
        `&response_type=code&scope=${encodeURIComponent("media:read media:write")}` +
        `&state=desktop_{PORT}_${nonce}` +
        `&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`;

      openModal({
        title: inApp ? "Sign in to SIMKL" : "Waiting for Browser Sign-In",
        html: `
          <div style="display:flex;flex-direction:column;align-items:center;gap:12px;padding:12px 0;text-align:center">
            <div class="spinner"></div>
            <div style="font-size:13.5px;color:#fff;font-weight:700">${inApp ? "Complete sign-in in the SIMKL window…" : "Approve Nanami Movies in your browser…"}</div>
            <div style="font-size:12px;color:var(--muted);line-height:1.5">${inApp ? "The sign-in window will close automatically once approved." : "Your browser will hand off right back to Nanami Movies automatically."}</div>
          </div>
        `,
        actions: [
          {
            label: "Cancel",
            cls: "btn-ghost",
            onClick: () => {
              invoke("oauth_cancel_flow").catch(() => {});
              closeModal();
            },
          },
        ],
      });

      const res = await invoke("oauth_loopback_flow", {
        authorizeUrlTemplate,
        path: "/oauth-callback",
        preferredPort: null,
        inApp,
        clearCookies: freshCookies,
        popupTitle: "Sign in to SIMKL",
      });
      if (res?.cancelled) {
        closeModal();
        return;
      }
      if (res?.error) throw new Error(res.error);
      if (!res?.code || !String(res.state || "").endsWith(`_${nonce}`)) {
        throw new Error("Sign-in couldn't be verified. Please try again.");
      }
      const tokenData = await simklExchangePkceCode(res.code, verifier);
      await completeSimklToken(tokenData.access_token);
    } catch (e) {
      closeModal();
      const msg = String(e?.message || e || "");
      if (!/cancel/i.test(msg)) toast(`Couldn't sign in to SIMKL: ${msg}`);
    }
  };

  openModal({
    title: "Connect SIMKL Account",
    html: `
      <p style="margin:0 0 12px;color:var(--muted);font-size:13px;line-height:1.5">
        Sync your movies, TV shows, watch history, and ratings automatically.
      </p>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button id="sk-btn-inapp" class="btn-primary btn-full">${svgIcon("accountCircle", 18)}<span>Sign In In-App</span></button>
        <button id="sk-btn-browser" class="btn-ghost btn-full" style="border-color:var(--accent)">${svgIcon("playCircleOutline", 18)}<span>Continue in Browser</span></button>
      </div>
      <div style="margin-top:12px;text-align:center">
        <button id="sk-pin-fallback" class="text-link-red" style="color:var(--muted);font-size:11.5px;font-weight:600">Sign in with a code instead</button>
      </div>
    `,
    actions: [{ label: "Cancel", cls: "btn-ghost", onClick: closeModal }],
    onMount(root) {
      root.querySelector("#sk-btn-inapp").addEventListener("click", () => startOAuth(true));
      root.querySelector("#sk-btn-browser").addEventListener("click", () => startOAuth(false));
      root.querySelector("#sk-pin-fallback").addEventListener("click", () => runLegacySimklPinFlow());
    },
  });
}

// ============================================================================
// Library & Downloads Helpers
// ============================================================================
function toggleSaveTitle(title, status = "plantowatch") {
  if (state.settings.doNotTrackMature && isMatureTitle(title)) return;
  const acc = activeSimkl();
  if (state.saved[title.refKey]) {
    delete state.saved[title.refKey];
    toast(`Removed ${title.title} from My List`);
    if (acc) simklRemoveFromList(acc.token, title.imdbId, title.kind === "SERIES").catch(() => {});
  } else {
    state.saved[title.refKey] = { title, status, updatedAt: Date.now() };
    toast(`Added ${title.title} to My List`);
    if (acc) simklAddWatchlist(acc.token, title.imdbId, title.kind === "SERIES", status).catch(() => {});
  }
  saveStore("saved", state.saved);
}

function openStatusPickerModal(title, onDone) {
  const cur = state.saved[title.refKey]?.status || null;
  const statusChoices = LIST_TABS.filter((t) => t.id !== "downloads");
  openModal({
    title: `My List · ${title.title}`,
    html: `<div class="modal-list">${statusChoices.map((t) => `
      <button class="modal-option ${cur === t.id ? "selected" : ""}" data-status="${t.id}">
        <span>${t.label}</span><span>${cur === t.id ? "✓" : ""}</span>
      </button>`).join("")}
      ${cur ? `<button class="modal-option" data-status="__remove__" style="color:#ff8086"><span>Remove from My List</span><span>✕</span></button>` : ""}
    </div>`,
    onMount(root) {
      root.querySelectorAll(".modal-option").forEach((btn) => {
        btn.addEventListener("click", () => {
          const st = btn.dataset.status;
          const acc = activeSimkl();
          if (st === "__remove__") {
            delete state.saved[title.refKey];
            if (acc) simklRemoveFromList(acc.token, title.imdbId, title.kind === "SERIES").catch(() => {});
          } else {
            state.saved[title.refKey] = { title, status: st, updatedAt: Date.now() };
            if (acc) simklAddWatchlist(acc.token, title.imdbId, title.kind === "SERIES", st).catch(() => {});
          }
          saveStore("saved", state.saved);
          closeModal();
          onDone();
        });
      });
    },
  });
}

async function toggleEpisodeWatched(title, ep, watched) {
  if (state.settings.doNotTrackMature && isMatureTitle(title)) return;
  const pk = progressKey(title.refKey, ep.season, ep.episode);
  const acc = activeSimkl();
  if (watched) {
    state.progress[pk] = {
      refKey: title.refKey, kind: title.kind, imdbId: title.imdbId,
      season: ep.season, episode: ep.episode,
      position: 1, duration: 1, completed: true, updatedAt: Date.now(),
      title: title.title, poster: title.poster, backdrop: title.backdrop, genres: title.genres || [],
      mature: isMatureTitle(title),
    };
    if (acc) simklMarkWatched(acc.token, title.imdbId, true, ep.season, ep.episode).catch(() => {});
  } else {
    delete state.progress[pk];
    if (acc) simklRemoveWatched(acc.token, title.imdbId, true, ep.season, ep.episode).catch(() => {});
  }
  await saveStore("progress", state.progress);
}

async function queueEpisodeDownload(title, ep, silent = false) {
  try {
    state.vaultMeta[title.imdbId] = title;
    saveStore("vaultMeta", state.vaultMeta);
    const sources = await findSources(title, ep, state.settings.preferredQuality);
    if (!sources.length) { if (!silent) toast("No downloadable sources found."); return; }
    const best = sources[0];
    const seasonEps = ep ? (title.episodes || []).filter((e) => e.season === ep.season) : [];
    const cov = ep
      ? (detectBestMultiEpisodeCoverage(sources, ep, seasonEps)
        || detectSingleSlotRemap(sources, ep, seasonEps)
        || getCachedCoverageForAnchor(title.imdbId, ep.season, ep.episode))
      : null;
    const key = ep ? `${title.imdbId}_s${ep.season}_e${ep.episode}` : `${title.imdbId}_movie`;
    const item = {
      key,
      seriesId: title.imdbId,
      title: title.title,
      kind: title.kind,
      poster: title.poster,
      season: ep ? ep.season : null,
      episode: ep ? ep.episode : null,
      episodeTitle: ep ? ep.title : null,
      state: "QUEUED",
      message: "Starting…",
      filePath: null,
      progress: null,
      coveredEpisodes: cov?.isRemapped ? cov.episodes : [],
      segmentLabel: cov?.segmentLabel || null,
      sourceKey: streamDedupKey(best),
      requestedAt: Date.now(),
      metadata: {},
    };
    await invoke("vault_start_download", {
      item,
      magnetUri: streamMagnet(best),
      directUrl: best.url && best.url.startsWith("https://") ? best.url : null,
      fileIdx: best.fileIdx ?? null,
      filenameHint: best.behaviorHints?.filename || null,
    });
    if (!silent) {
      const setNum = ep ? getSetNumberForAnchor(title.imdbId, ep.season, ep.episode, seasonEps) : null;
      toast(`Downloading ${ep ? (setNum != null ? `Set ${setNum}` : `S${ep.season}:E${ep.episode}`) : title.title}`);
    }
    refreshDownloads();
  } catch (e) {
    if (!silent) toast(`Download failed: ${e}`);
  }
}

// ============================================================================
// Playback Engine (Native libmpv + librqbit + Auto-Fallback + Source Memory + 4s Advisory)
// ============================================================================
function pickPreferredSourceIndex(title, sources) {
  const mem = state.sourceMemory[title.imdbId];
  if (!mem || !sources.length) return 0;
  if (mem.infoHash) {
    const byPack = sources.findIndex((s) => s.infoHash && s.infoHash.toLowerCase() === mem.infoHash);
    if (byPack >= 0) return byPack;
  }
  if (mem.quality) {
    const byQ = sources.findIndex((s) => streamQuality(s) === mem.quality);
    if (byQ >= 0) return byQ;
  }
  return 0;
}

function showOpeningAdvisory(title) {
  const p = state.player;
  if (p.advisoryTimer) clearTimeout(p.advisoryTimer);
  const adv = deriveMovieAdvisory(title);
  const strip = $("watch-advisory-strip");
  strip.innerHTML = `
    <div class="adv-rated">RATED ${esc(adv.badge)}</div>
    ${adv.summary ? `<div class="adv-warn">${esc(adv.summary)}</div>` : ""}
  `;
  strip.classList.remove("hidden");
  syncMpvRect(true);
  p.advisoryTimer = setTimeout(() => {
    strip.classList.add("hidden");
    syncMpvRect(true);
  }, 4200);
}

function fmtSpeed(bps) {
  if (!bps || bps <= 0) return "";
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

function resetSlowBufferState() {
  state.player.lastBufferStartAt = 0;
  state.player.slowBuffer = {
    since: 0,
    shown: false,
    dismissed: false,
    downloading: false,
    downloadKey: null,
    offlinePath: null,
    speedBps: 0,
    peers: 0,
    reason: "",
  };
  renderSlowBufferBar();
}

function getSlowBufferMessage() {
  const p = state.player;
  const sb = p.slowBuffer;
  if (!p.active || !sb || !sb.shown || sb.dismissed) return null;
  if (sb.offlinePath) return "Offline copy is ready for smooth playback.";
  if (sb.downloading) {
    const dl = state.downloads.find((d) => d.key === sb.downloadKey);
    const pct = dl?.progress?.total > 0 ? Math.min(99, Math.round((dl.progress.bytes / dl.progress.total) * 100)) : 0;
    return pct > 0 ? `Downloading offline copy… ${pct}%` : "Downloading offline copy in background…";
  }
  const showSpeed = sb.speedBps > 0 && sb.speedBps < 1024 * 1024;
  return showSpeed
    ? `Buffering slowly (${fmtSpeed(sb.speedBps)}). Download for smooth playback?`
    : "Taking a while to buffer. Download instead for smooth playback?";
}

function evaluateSlowBuffering(isStalled, speedBps = 0, peers = 0) {
  const p = state.player;
  const sb = p.slowBuffer;
  if (!p.active || p.offlinePath || p.errorText || sb.offlinePath) return;
  if (speedBps > 0) sb.speedBps = speedBps;
  if (peers >= 0) sb.peers = peers;
  if (!isStalled) {
    sb.since = 0;
    if (sb.shown && !sb.downloading && !sb.offlinePath) {
      sb.shown = false;
      renderSlowBufferBar();
      if (p.fullscreen && p.fsHudVisible) emitFsHudState();
    }
    return;
  }
  const now = Date.now();
  if (!sb.since) sb.since = now;
  if (sb.dismissed || sb.shown) return;
  const elapsed = now - sb.since;
  const threshold = sb.speedBps >= 1024 * 1024 ? 28000 : (sb.speedBps > 0 && sb.speedBps < 320 * 1024 ? 11000 : 16000);
  if (elapsed >= threshold) {
    sb.shown = true;
    renderSlowBufferBar();
    if (p.fullscreen) pulseFullscreenDeck();
  }
}

function renderSlowBufferBar() {
  const bar = $("slow-buffer-bar");
  if (!bar) return;
  const p = state.player;
  const sb = p.slowBuffer;
  const msg = getSlowBufferMessage();
  if (!msg || !p.active || p.minimized || p.fullscreen) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.toggle("ready", !!sb.offlinePath);
  const actLabel = sb.offlinePath ? "Play Offline Copy" : (sb.downloading ? "Downloading…" : "Download Instead");
  const actCls = sb.offlinePath ? "btn-green btn-sm" : "btn-primary btn-sm";
  bar.innerHTML = `
    <span class="slow-buffer-msg">${esc(msg)}</span>
    <div class="slow-buffer-actions">
      <button id="slow-bar-dl" class="${actCls}" ${sb.downloading && !sb.offlinePath ? "disabled" : ""}>${esc(actLabel)}</button>
      ${!sb.offlinePath ? `<button id="slow-bar-src" class="btn-ghost btn-sm">Switch Source</button>` : ""}
      <button id="slow-bar-close" class="icon-muted-btn" style="width:28px;height:28px" title="Dismiss">${svgIcon("close", 16)}</button>
    </div>
  `;
  bar.classList.remove("hidden");
  bar.querySelector("#slow-bar-dl")?.addEventListener("click", () => {
    if (sb.offlinePath) switchToSlowOfflineCopy();
    else promoteActiveStreamToDownload();
  });
  bar.querySelector("#slow-bar-src")?.addEventListener("click", () => openPlayerSheet("sources"));
  bar.querySelector("#slow-bar-close")?.addEventListener("click", () => {
    sb.dismissed = true;
    bar.classList.add("hidden");
    if (p.fullscreen && p.fsHudVisible) emitFsHudState();
  });
}

async function promoteActiveStreamToDownload() {
  const p = state.player;
  const sb = p.slowBuffer;
  if (!p.active || !p.title || sb.downloading) return;
  const src = p.selectedSource || p.sources[p.sourceIdx];
  if (!src) { toast("No active stream to download."); return; }
  const ep = p.episode;
  const key = ep ? `${p.title.imdbId}_s${ep.season}_e${ep.episode}` : `${p.title.imdbId}_movie`;
  state.vaultMeta[p.title.imdbId] = p.title;
  saveStore("vaultMeta", state.vaultMeta);
  const item = {
    key,
    seriesId: p.title.imdbId,
    title: p.title.title,
    kind: p.title.kind,
    poster: p.title.poster,
    season: ep ? ep.season : null,
    episode: ep ? ep.episode : null,
    episodeTitle: ep ? ep.title : null,
    state: "QUEUED",
    message: "Saving offline copy…",
    filePath: null,
    progress: null,
    coveredEpisodes: p.coverage?.isRemapped ? p.coverage.episodes : [],
    segmentLabel: p.coverage?.segmentLabel || null,
    sourceKey: streamDedupKey(src),
    requestedAt: Date.now(),
    metadata: {},
  };
  sb.downloading = true;
  sb.downloadKey = key;
  sb.shown = true;
  sb.dismissed = false;
  renderSlowBufferBar();
  if (p.fullscreen && p.fsHudVisible) emitFsHudState();
  try {
    if (p.torrentId != null) {
      await invoke("vault_promote_stream_download", { item });
    } else {
      await invoke("vault_start_download", {
        item,
        magnetUri: streamMagnet(src),
        directUrl: src.url && src.url.startsWith("https://") ? src.url : null,
        fileIdx: src.fileIdx ?? null,
        filenameHint: src.behaviorHints?.filename || null,
      });
    }
    toast("Downloading offline copy in background!");
    refreshDownloads();
  } catch (e) {
    sb.downloading = false;
    renderSlowBufferBar();
    toast(`Couldn't start download: ${e}`);
  }
}

async function switchToSlowOfflineCopy() {
  const p = state.player;
  const offlinePath = p.slowBuffer?.offlinePath || p.offlinePath;
  if (!p.active || !offlinePath) return;
  const resumePos = Math.max(0, p.mpv.position || 0);
  flushProgressNow();
  if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }
  await invoke("torrent_stop_stream").catch(() => {});
  p.torrentId = null;
  p.selectedSource = null;
  p.offlinePath = offlinePath;
  resetSlowBufferState();
  await invoke("mpv_load", { url: offlinePath, startSeconds: resumePos }).catch(() => {});
  await invoke("mpv_set_speed", { speed: p.mpv.speed || state.settings.defaultSpeed || 1.0 }).catch(() => {});
  toast("Switched to saved offline copy!");
  if (p.fullscreen && p.fsHudVisible) emitFsHudState();
}

async function startPlayback(title, episode = null) {
  const p = state.player;
  flushProgressNow();
  closePlayerSheet();
  const sid = (p.sessionId = (p.sessionId || 0) + 1);
  clearNextCountdown();
  if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }
  if (p.advisoryTimer) { clearTimeout(p.advisoryTimer); p.advisoryTimer = null; }
  $("watch-advisory-strip").classList.add("hidden");
  if (p.clip?.exporting) invoke("mpv_cancel_clip").catch(() => {});
  closeClipStudio();
  if (p.pip) await togglePip(false);
  await invoke("mpv_stop").catch(() => {});
  await invoke("torrent_stop_stream").catch(() => {});
  if (p.sessionId !== sid) return;

  if (title.kind === "SERIES" && (!title.episodes || !title.episodes.length)) {
    title = await fetchDetails(title.kind, title.imdbId).catch(() => state.vaultMeta[title.imdbId] || title);
    if (p.sessionId !== sid) return;
  }

  p.active = true;
  p.minimized = false;
  p.title = title;
  p.episode = episode;
  p.drawerSeason = episode?.season ?? null;
  p.sources = [];
  p.selectedSource = null;
  p.sourceIdx = 0;
  p.attemptedIndices = new Set();
  p.torrentId = null;
  p.coverage = null;
  p.segments = [];
  p.extSubs = [];
  p.activeExtSubUrl = null;
  p.errorText = null;
  p.upNextDismissed = false;
  p.lastContextKey = "";
  p.lastSegKey = "";
  p.hadIntroWakeKey = "";
  p.loadingText = "Finding fastest video source…";
  p.loadingSub = "";
  p.prebufferPct = 0;
  p.mpv = { ...p.mpv, ready: false, position: 0, duration: 0, buffered: 0, eof: false, paused: false, buffering: false, speed: state.settings.defaultSpeed || 1.0 };
  $("seekbar-segments").innerHTML = "";
  resetSlowBufferState();

  updateWatchOverlayUI();
  renderWatchDrawer();
  syncSmtcMetadata(true);

  // Fetch skip segments & external subtitles for BOTH offline and online playback!
  findIntroSegments(title, episode).then((segs) => {
    if (state.player.sessionId === sid && state.player.title?.imdbId === title.imdbId && state.player.episode?.id === episode?.id) {
      p.segments = segs;
      renderSeekbarSegments();
    }
  }).catch(() => {});
  findSubtitles(title, episode).then((subs) => {
    if (state.player.sessionId === sid && state.player.title?.imdbId === title.imdbId && state.player.episode?.id === episode?.id) {
      p.extSubs = subs;
    }
  }).catch(() => {});

  const dlKey = episode ? `${title.imdbId}_s${episode.season}_e${episode.episode}` : `${title.imdbId}_movie`;
  const offline = await invoke("vault_get_completed", {
    key: dlKey, seriesId: title.imdbId,
    season: episode ? episode.season : null,
    episode: episode ? episode.episode : null,
  }).catch(() => null);
  if (p.sessionId !== sid || !p.active) return;

  if (offline && offline.filePath) {
    p.offlinePath = offline.filePath;
    if (episode) {
      const seasonEps = (title.episodes || []).filter((e) => e.season === episode.season);
      if (offline.coveredEpisodes && offline.coveredEpisodes.length >= 2) {
        const fakeStream = { title: `S${String(episode.season).padStart(2, "0")}E${String(episode.episode).padStart(2, "0")}-E${String(episode.episode + offline.coveredEpisodes.length - 1).padStart(2, "0")}${offline.segmentLabel ? ` - ${offline.segmentLabel}` : ""}.mkv` };
        p.coverage = detectMultiEpisodeCoverage(fakeStream, episode, seasonEps);
      } else {
        p.coverage = getCachedCoverageForAnchor(title.imdbId, episode.season, episode.episode);
      }
    }
    p.loadingText = "Opening saved offline file…";
    updateWatchOverlayUI();
    renderWatchDrawer();
    syncSmtcMetadata(true);
    await loadIntoMpv(offline.filePath, sid);
    return;
  }

  p.offlinePath = null;

  try {
    const sources = await findSources(title, episode, state.settings.preferredQuality);
    if (p.sessionId !== sid || !p.active || p.title?.imdbId !== title.imdbId || p.episode?.id !== episode?.id) return;
    p.sources = sources;
    if (!sources.length) {
      p.errorText = "No playable video sources found for this title.";
      updateWatchOverlayUI();
      return;
    }
    const startIdx = pickPreferredSourceIndex(title, sources);
    await openSourceAtIndex(startIdx);
  } catch (e) {
    p.errorText = e.message || "Could not reach video sources.";
    updateWatchOverlayUI();
  }
}

async function openSourceAtIndex(idx, userPicked = false) {
  const p = state.player;
  const sid = p.sessionId || 0;
  const src = p.sources[idx];
  if (!src || !p.active) return;
  p.sourceIdx = idx;
  p.selectedSource = src;
  p.attemptedIndices.add(idx);
  p.errorText = null;
  p.prebufferPct = 5;
  resetSlowBufferState();
  p.lastBufferStartAt = Date.now();
  if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }

  if (userPicked && p.title) {
    state.sourceMemory[p.title.imdbId] = {
      infoHash: src.infoHash ? src.infoHash.toLowerCase() : null,
      quality: streamQuality(src) || null,
    };
    saveStore("sourceMemory", state.sourceMemory);
  }

  const seasonEps = p.episode ? (p.title.episodes || []).filter((e) => e.season === p.episode.season) : [];
  let cov = p.episode ? detectMultiEpisodeCoverage(src, p.episode, seasonEps) : null;
  if (!cov && p.episode) {
    cov = detectSingleSlotRemap(p.sources, p.episode, seasonEps)
      || getCachedCoverageForAnchor(p.title.imdbId, p.episode.season, p.episode.episode);
    if (cov && !cov.isRemapped) cov = null;
  } else if (cov && !cov.segmentLabel && p.episode) {
    cov = getCachedCoverageForFile(p.title.imdbId, p.episode.season, cov.fileEpisodes)
      || detectBestMultiEpisodeCoverage(p.sources, p.episode, seasonEps)
      || cov;
  }
  p.coverage = cov;
  renderWatchDrawer();
  syncSmtcMetadata(true);

  try {
    if (src.url && src.url.startsWith("https://")) {
      p.loadingText = "Starting playback…";
      p.loadingSub = "";
      updateWatchOverlayUI();
      await loadIntoMpv(src.url, sid);
    } else {
      const magnet = streamMagnet(src);
      if (!magnet) throw new Error("This source isn't available right now.");
      p.loadingText = `Connecting to Source ${idx + 1} of ${p.sources.length}…`;
      p.loadingSub = "";
      updateWatchOverlayUI();
      const info = await invoke("torrent_start_stream", {
        magnetUri: magnet,
        fileIdx: src.fileIdx ?? null,
        filenameHint: src.behaviorHints?.filename || null,
        season: p.episode ? p.episode.season : null,
        episode: p.episode ? p.episode.episode : null,
      });
      if (p.sessionId !== sid || p.selectedSource !== src || !p.active) {
        if (!p.active) invoke("torrent_stop_stream").catch(() => {});
        return;
      }
      p.torrentId = info.torrentId;
      p.loadingText = "Preparing playback…";
      p.loadingSub = "";
      updateWatchOverlayUI();
      p.statsInterval = setInterval(async () => {
        if (p.sessionId !== sid || !p.active || p.torrentId == null) return;
        const st = await invoke("torrent_stream_stats", { torrentId: p.torrentId }).catch(() => null);
        if (!st || p.sessionId !== sid || !p.active) return;
        const speedBps = Math.max(0, Math.round((st.downloadSpeedMbps || 0) * 1024 * 1024));
        const peers = Number(st.peers || 0);
        if (!p.mpv.ready) {
          p.prebufferPct = Math.min(99, Math.round(st.percent || 0));
          p.loadingText = p.prebufferPct > 0 ? `Buffering… (${p.prebufferPct}%)` : "Preparing playback…";
          const subParts = [];
          if (speedBps > 0) subParts.push(fmtSpeed(speedBps));
          if (peers > 0) subParts.push(`${peers} ${peers === 1 ? "peer" : "peers"}`);
          p.loadingSub = subParts.join(" · ");
          $("video-status-text").textContent = p.loadingText;
          $("video-status-sub").textContent = p.loadingSub;
          $("video-prebuffer-wrap").classList.remove("hidden");
          $("video-prebuffer-fill").style.width = `${p.prebufferPct}%`;
          evaluateSlowBuffering(true, speedBps, peers);
        } else {
          evaluateSlowBuffering(Boolean(p.mpv.buffering && !p.mpv.paused), speedBps, peers);
        }
      }, 1000);
      await loadIntoMpv(info.streamUrl, sid);
    }
  } catch {
    if (p.sessionId !== sid || !p.active) return;
    // Auto-fallback up to 4 sources!
    if (p.attemptedIndices.size < 4) {
      const nextIdx = p.sources.findIndex((_, i) => !p.attemptedIndices.has(i));
      if (nextIdx >= 0) {
        p.loadingText = "Trying another source…";
        p.loadingSub = "";
        updateWatchOverlayUI();
        setTimeout(() => { if (p.active && p.sessionId === sid) openSourceAtIndex(nextIdx); }, 650);
        return;
      }
    }
    p.errorText = "Couldn't start playback. Try switching sources.";
    updateWatchOverlayUI();
  }
}

async function loadIntoMpv(urlOrPath, sid = state.player.sessionId) {
  const p = state.player;
  if (!p.active || p.sessionId !== sid) return;
  const resumeSec = getResumeSeconds(p.title.refKey, p.episode);
  await invoke("mpv_load", { url: urlOrPath, startSeconds: resumeSec });
  if (!p.active || p.sessionId !== sid) {
    invoke("mpv_stop").catch(() => {});
    return;
  }
  await invoke("mpv_set_speed", { speed: state.settings.defaultSpeed || 1.0 }).catch(() => {});
  await invoke("mpv_set_sub_style", { scale: state.settings.subScale, blackFill: state.settings.subBlackFill }).catch(() => {});
  await invoke("mpv_set_video_fit", { mode: state.settings.videoFit }).catch(() => {});
  await syncMpvRect(true);
}

async function closePlayer() {
  const p = state.player;
  flushProgressNow();
  p.sessionId = (p.sessionId || 0) + 1;
  if (p.clip?.exporting) invoke("mpv_cancel_clip").catch(() => {});
  closeClipStudio();
  clearNextCountdown();
  if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }
  if (p.advisoryTimer) { clearTimeout(p.advisoryTimer); p.advisoryTimer = null; }
  if (p.fsHideTimer) { clearTimeout(p.fsHideTimer); p.fsHideTimer = null; }
  p.active = false;
  p.minimized = false;
  resetSlowBufferState();
  clearSmtc();
  if (p.pip) {
    p.pip = false;
    setPipHudVisible(false);
    await invoke("mpv_set_pip", { enabled: false, title: null }).catch(() => {});
  }
  if (p.fullscreen) {
    p.fullscreen = false;
    setFsHudVisible(false);
    invoke("mpv_set_fullscreen_flag", { fullscreen: false }).catch(() => {});
  }
  await invoke("mpv_stop").catch(() => {});
  await invoke("torrent_stop_stream").catch(() => {});
  updateWatchOverlayUI();
  syncMpvRect(true);
}

async function minimizePlayer(mini) {
  const p = state.player;
  if (!p.active) return;
  flushProgressNow();
  if (mini && p.clip?.exporting) {
    toast("Wait for clip export to finish first.");
    return;
  }
  if (mini && p.clip) closeClipStudio();
  if (!mini && p.pip) await togglePip(false);
  if (mini && p.fullscreen) await toggleFullscreen(false);
  p.minimized = mini;
  updateWatchOverlayUI();
  requestAnimationFrame(() => syncMpvRect(true));
}

async function togglePip(force) {
  const p = state.player;
  if (!p.active && force !== false) return;
  const next = typeof force === "boolean" ? force : !p.pip;
  if (next === !!p.pip) return;
  if (next && p.clip?.exporting) {
    toast("Wait for clip export to finish first.");
    return;
  }
  if (next && p.clip) closeClipStudio();
  if (next && !p.mpv?.ready) {
    toast("Wait for the video to finish loading first.");
    return;
  }
  const pipTitle = p.title
    ? (p.episode ? `${p.title.title} · S${p.episode.season}:E${p.episode.episode}` : p.title.title)
    : "Nanami Movies";
  try {
    await invoke("mpv_set_pip", { enabled: next, title: pipTitle });
  } catch (e) {
    toast(typeof e === "string" ? e : "Could not toggle Picture-in-Picture.");
    return;
  }
  if (next && p.fullscreen) {
    p.fullscreen = false;
    setFsHudVisible(false);
    invoke("mpv_set_fullscreen_flag", { fullscreen: false }).catch(() => {});
  }
  p.pip = next;
  if (!next) {
    p.minimized = false;
    setPipHudVisible(false);
  }
  updateWatchOverlayUI();
  if (!next) {
    setTimeout(() => syncMpvRect(true), 80);
    setTimeout(() => syncMpvRect(true), 280);
  } else {
    emitPipHudState();
  }
}

function buildPipHudPayload() {
  const p = state.player;
  const s = p.mpv || {};
  const title = p.title
    ? (p.episode ? `${p.title.title} · S${p.episode.season}:E${p.episode.episode}` : p.title.title)
    : "Nanami Movies";
  return {
    title,
    position: s.position || 0,
    duration: s.duration || 0,
    buffered: s.buffered || 0,
    paused: !!s.paused,
    buffering: !!s.buffering,
    volume: s.volume ?? 100,
    muted: !!s.muted,
  };
}

function emitPipHudState() {
  if (!state.player.active || !state.player.pip) return;
  emit("pip:state", buildPipHudPayload()).catch(() => {});
}

function setPipHudVisible(visible) {
  const p = state.player;
  const show = Boolean(visible && p.active && p.pip);
  p.pipHudVisible = show;
  invoke("pip_hud_set_visible", { visible: show }).catch(() => {});
  if (show) emitPipHudState();
}

function buildFsHudPayload() {
  const p = state.player;
  const s = p.mpv || {};
  const seasonEps = p.episode ? (p.title?.episodes || []).filter((e) => e.season === p.episode.season) : [];
  const cachedGroups = p.episode ? getCachedSeasonGroups(p.title.imdbId, p.episode.season, seasonEps) : [];
  const nextEp = resolveNextEpisode(p.title?.episodes || [], p.episode, p.coverage, cachedGroups);
  const prevEp = resolvePrevEpisode(p.title?.episodes || [], p.episode, p.coverage, cachedGroups);
  const setNum = p.episode ? getSetNumberForAnchor(p.title.imdbId, p.episode.season, p.episode.episode, seasonEps) : null;
  let sub = p.title?.year ? String(p.title.year).slice(0, 4) : "";
  if (p.coverage && p.coverage.isRemapped) sub = formatCoverageTitle(p.coverage, setNum);
  else if (p.episode && setNum != null) sub = `Set ${setNum} · ${p.episode.title}`;
  else if (p.episode) sub = `S${p.episode.season}:E${p.episode.episode} · ${p.episode.title}`;

  const seg = (p.segments || []).find((x) => (s.position || 0) >= x.start && (s.position || 0) < x.end);
  const activeSkipLabel = seg ? String(seg.action || "Skip Intro") : null;
  const upNextLabel = (p.nextCountdown != null && nextEp) ? `Play Next (${p.nextCountdown}s)` : null;
  return {
    title: p.title?.title || "",
    subtitle: sub,
    position: s.position || 0,
    duration: s.duration || 0,
    buffered: s.buffered || 0,
    paused: !!s.paused,
    buffering: !!s.buffering,
    ready: !!s.ready,
    volume: s.volume ?? 100,
    muted: !!s.muted,
    hasPrev: !!prevEp,
    hasNext: !!nextEp,
    segments: p.segments || [],
    activeSkipLabel,
    upNextLabel,
    slowBufferMsg: getSlowBufferMessage(),
    slowDownloading: !!p.slowBuffer?.downloading,
    slowOfflineReady: !!p.slowBuffer?.offlinePath,
  };
}

function emitFsHudState() {
  if (!state.player.active || !state.player.fullscreen) return;
  emit("fs:state", buildFsHudPayload()).catch(() => {});
}

function setFsHudVisible(visible) {
  const p = state.player;
  const modalOrSheet = !$("modal-root").classList.contains("hidden") || !$("player-sheet-root").classList.contains("hidden");
  const show = Boolean(visible && p.active && p.fullscreen && !p.minimized && !p.pip && !modalOrSheet);
  p.fsHudVisible = show;
  invoke("fs_hud_set_visible", { visible: show }).catch(() => {});
  $("fullscreen-thin-progress")?.classList.toggle("hidden", !(state.settings.persistentProgress && p.fullscreen && !show && !p.minimized && !p.pip));
  if (show) emitFsHudState();
}

function pulseFullscreenDeck() {
  const p = state.player;
  if (!p.fullscreen) return;
  setFsHudVisible(true);
  if (p.fsHideTimer) { clearTimeout(p.fsHideTimer); p.fsHideTimer = null; }
  // Never auto-hide fullscreen controls while loading or paused so user can always exit!
  if (p.fullscreen && p.mpv?.ready && !p.mpv.paused) {
    p.fsHideTimer = setTimeout(() => {
      if (state.player.fullscreen && state.player.mpv?.ready && !state.player.mpv.paused) {
        setFsHudVisible(false);
      }
    }, 3500);
  }
}

async function toggleFullscreen(force) {
  const p = state.player;
  const next = typeof force === "boolean" ? force : !p.fullscreen;
  if (next && p.clip) return;
  p.fullscreen = next;
  invoke("mpv_set_fullscreen_flag", { fullscreen: next }).catch(() => {});
  if (!next) {
    if (p.fsHideTimer) { clearTimeout(p.fsHideTimer); p.fsHideTimer = null; }
    setFsHudVisible(false);
  }
  updateWatchOverlayUI();
  setTimeout(() => {
    syncMpvRect(true);
    if (next) pulseFullscreenDeck();
  }, 50);
}

function clearNextCountdown() {
  const p = state.player;
  if (p.nextTimer) { clearInterval(p.nextTimer); p.nextTimer = null; }
  p.nextCountdown = null;
}

function clampSegmentEnd(seg, dur) {
  if (!seg) return 0;
  if (seg.type === "outro" && dur > 5) {
    return Math.min(seg.end, Math.max(seg.start + 1, dur - 2));
  }
  return seg.end;
}

function handleMpvStateUpdate(snap) {
  const p = state.player;
  if (!p.active) return;
  const wasReady = p.mpv.ready;
  const wasPaused = p.mpv.paused;
  p.mpv = snap;

  if (snap.error && !p.errorText) {
    if (!p.offlinePath && p.attemptedIndices.size < 4) {
      const nextIdx = p.sources.findIndex((_, i) => !p.attemptedIndices.has(i));
      if (nextIdx >= 0) {
        p.loadingText = "Source failed, trying another…";
        p.loadingSub = "";
        updateWatchOverlayUI();
        const sid = p.sessionId;
        setTimeout(() => { if (p.active && p.sessionId === sid) openSourceAtIndex(nextIdx); }, 550);
        return;
      }
    }
    p.errorText = typeof snap.error === "string" ? snap.error : "Playback error. Try another source.";
    updateWatchOverlayUI();
    return;
  }

  if (snap.ready && !wasReady) {
    p.loadingText = "";
    p.errorText = null;
    evaluateSlowBuffering(false);
    updateWatchOverlayUI();
    showOpeningAdvisory(p.title);
    renderSeekbarSegments();
    syncSmtcMetadata(true);
    syncMpvRect(true);
    if (p.fullscreen) pulseFullscreenDeck();
  }
  if (snap.paused && !wasPaused && snap.ready) {
    flushProgressNow();
  }

  if (!p.scrubbing) {
    const timeCombined = $("time-combined");
    if (timeCombined) {
      const rightTime = p.showRemaining && snap.duration > 0
        ? `-${fmtTime(Math.max(0, snap.duration - snap.position))}`
        : fmtTime(snap.duration);
      timeCombined.textContent = `${fmtTime(snap.position)} / ${rightTime}`;
    }
    const pct = snap.duration > 0 ? Math.min(100, (snap.position / snap.duration) * 100) : 0;
    const bufPct = snap.duration > 0 ? Math.min(100, (snap.buffered / snap.duration) * 100) : 0;
    $("seekbar-progress").style.width = `${pct}%`;
    $("seekbar-buffered").style.width = `${bufPct}%`;
    $("seekbar-thumb").style.left = `${pct}%`;
    $("mini-progress-bar").style.width = `${pct}%`;
    $("fullscreen-thin-buf").style.width = `${bufPct}%`;
    $("fullscreen-thin-fill").style.width = `${pct}%`;
  }

  const playSvg = snap.paused ? ICONS.play : ICONS.pause;
  const theaterBuf = Boolean(snap.ready && snap.buffering && !snap.paused);
  $("player-play-spinner")?.classList.toggle("hidden", !theaterBuf);
  $("ic-play-pause").classList.toggle("hidden", theaterBuf);
  $("ic-play-pause").innerHTML = playSvg;
  $("mini-play-icon").innerHTML = playSvg;
  const miniBuf = !snap.ready || !!snap.buffering;
  $("mini-buf-spinner").classList.toggle("hidden", !miniBuf);
  $("mini-play-icon").classList.toggle("hidden", miniBuf);
  $("ic-volume").innerHTML = snap.muted || snap.volume <= 0 ? ICONS.volumeOff : ICONS.volumeUp;

  if (snap.ready && p.torrentId == null) {
    evaluateSlowBuffering(Boolean(snap.buffering && !snap.paused), 0, 0);
  }
  if (snap.duration > 0 && p.segments.length) renderSeekbarSegments();
  syncSmtcPlayback(snap);

  // Reset _skipped if user seeks back before an intro segment
  for (const s of p.segments || []) {
    if (s._skipped && snap.position < Math.max(0, s.start - 2)) s._skipped = false;
  }

  // Wake fullscreen HUD once when entering a skippable segment
  const activeSeg = (p.segments || []).find((s) => snap.position >= s.start && snap.position < s.end);
  if (activeSeg && p.fullscreen) {
    const segWakeKey = `${Math.round(activeSeg.start)}-${Math.round(activeSeg.end)}`;
    if (p.hadIntroWakeKey !== segWakeKey) {
      p.hadIntroWakeKey = segWakeKey;
      pulseFullscreenDeck();
    }
  } else if (!activeSeg) {
    p.hadIntroWakeKey = "";
  }

  updateContextBanner();
  if (p.clip) updateClipStudioPlayhead(snap);
  if (p.fullscreen && p.fsHudVisible) emitFsHudState();
  if (p.pip && p.pipHudVisible) emitPipHudState();

  if (state.settings.autoSkipIntro && !snap.paused && p.segments.length) {
    const intro = p.segments.find((s) => s.type === "intro" && snap.position >= s.start && snap.position < s.end - 1);
    if (intro && !intro._skipped) {
      intro._skipped = true;
      invoke("mpv_seek", { seconds: clampSegmentEnd(intro, snap.duration) }).catch(() => {});
    }
  }

  if (snap.ready && snap.duration > 5 && snap.position > 1) {
    recordPlaybackProgress(snap.position, snap.duration);
  }

  if (snap.eof && state.settings.autoplay && p.nextCountdown == null && !p.upNextDismissed) {
    const seasonEps = p.episode ? (p.title?.episodes || []).filter((e) => e.season === p.episode.season) : [];
    const cachedGroups = p.episode ? getCachedSeasonGroups(p.title.imdbId, p.episode.season, seasonEps) : [];
    const nextEp = resolveNextEpisode(p.title?.episodes || [], p.episode, p.coverage, cachedGroups);
    if (nextEp) {
      p.nextCountdown = 8;
      updateContextBanner();
      if (p.fullscreen) pulseFullscreenDeck();
      p.nextTimer = setInterval(() => {
        if (!p.active || p.nextCountdown == null) { clearNextCountdown(); return; }
        p.nextCountdown--;
        if (p.nextCountdown <= 0) {
          clearNextCountdown();
          startPlayback(p.title, nextEp);
        } else {
          updateContextBanner();
          if (p.fullscreen && p.fsHudVisible) emitFsHudState();
        }
      }, 1000);
    }
  }
}

let lastProgressPersistAt = 0;
function flushProgressNow() {
  const p = state.player;
  if (!p.active || !p.title || !p.mpv?.ready) return;
  if (p.mpv.duration > 5 && p.mpv.position > 1) {
    recordPlaybackProgress(p.mpv.position, p.mpv.duration, true);
  }
}

function recordPlaybackProgress(posSec, durSec, force = false) {
  const p = state.player;
  if (state.settings.doNotTrackMature && isMatureTitle(p.title)) return;
  if (!state.settings.reportProgress && !state.settings.rememberPosition) return;
  const now = Date.now();
  const completed = posSec >= durSec * (state.settings.completionPct / 100);
  if (!force && !completed && now - lastProgressPersistAt < 4000) return;
  lastProgressPersistAt = now;

  const acc = activeSimkl();
  const pk = progressKey(p.title.refKey, p.episode?.season, p.episode?.episode);
  const coveredList = p.coverage && p.coverage.isRemapped && p.episode ? p.coverage.episodes : [];
  const metaExtra = {
    title: p.title.title,
    poster: p.title.poster,
    backdrop: p.title.backdrop,
    genres: p.title.genres || [],
    mature: isMatureTitle(p.title),
  };

  if (!coveredList.length) {
    const prev = state.progress[pk];
    const wasCompleted = !!prev?.completed;
    state.progress[pk] = {
      refKey: p.title.refKey, kind: p.title.kind, imdbId: p.title.imdbId,
      season: p.episode?.season ?? null, episode: p.episode?.episode ?? null,
      position: posSec, duration: durSec,
      completed: state.settings.reportProgress ? (wasCompleted || completed) : wasCompleted,
      updatedAt: now, ...metaExtra,
    };
    if (state.settings.reportProgress && completed && !wasCompleted && acc) {
      simklMarkWatched(acc.token, p.title.imdbId, p.title.kind === "SERIES", p.episode?.season, p.episode?.episode).catch(() => {});
    }
  } else if (!completed) {
    if (state.settings.rememberPosition) {
      const sk = slotResumeKey(p.title.refKey, p.episode.season, p.episode.episode);
      state.progress[sk] = {
        refKey: p.title.refKey, kind: p.title.kind, imdbId: p.title.imdbId,
        season: p.episode.season, episode: p.episode.episode,
        position: posSec, duration: durSec, completed: false, updatedAt: now, ...metaExtra,
      };
      if (state.progress[pk] && !state.progress[pk].completed) delete state.progress[pk];
    }
  } else {
    if (state.settings.reportProgress) {
      for (const epNum of coveredList) {
        const k2 = progressKey(p.title.refKey, p.episode.season, epNum);
        if (!state.progress[k2]?.completed) {
          state.progress[k2] = {
            refKey: p.title.refKey, kind: p.title.kind, imdbId: p.title.imdbId,
            season: p.episode.season, episode: epNum,
            position: 1, duration: 1, completed: true, updatedAt: now, ...metaExtra,
          };
          if (acc) simklMarkWatched(acc.token, p.title.imdbId, true, p.episode.season, epNum).catch(() => {});
        }
      }
    }
    delete state.progress[slotResumeKey(p.title.refKey, p.episode.season, p.episode.episode)];
    if (state.progress[pk] && !state.progress[pk].completed) delete state.progress[pk];
  }
  saveStore("progress", state.progress);
}

function updateWatchOverlayUI() {
  const p = state.player;
  if (p.errorText && p.fullscreen) {
    p.fullscreen = false;
    if (p.fsHideTimer) { clearTimeout(p.fsHideTimer); p.fsHideTimer = null; }
    setFsHudVisible(false);
    invoke("mpv_set_fullscreen_flag", { fullscreen: false }).catch(() => {});
  }
  $("fullscreen-thin-progress")?.classList.toggle("hidden", !(state.settings.persistentProgress && p.fullscreen && !p.fsHudVisible && !p.minimized && !p.pip));
  $("watch-overlay").classList.toggle("hidden", !p.active || p.minimized);
  $("watch-overlay").classList.toggle("fullscreen-mode", !!p.fullscreen);
  $("left-rail").classList.toggle("hidden", p.active && p.fullscreen && !p.minimized);
  $("ic-fullscreen").innerHTML = p.fullscreen ? ICONS.fullscreenExit : ICONS.fullscreen;
  $("btn-player-pip")?.classList.toggle("active", !!p.pip);
  updateRailUI();
  updateTopbar();
  $("miniplayer").classList.toggle("hidden", !p.active || !p.minimized);
  $("app").classList.toggle("has-miniplayer", p.active && p.minimized);
  $("watch-drawer").classList.toggle("collapsed", !p.drawerOpen || p.fullscreen);

  const statusLayer = $("video-status-layer");
  const showStatus = p.active && !p.minimized && (!!p.pip || !p.mpv.ready || !!p.errorText);
  statusLayer.classList.toggle("hidden", !showStatus);
  $("btn-video-exit-fs")?.classList.toggle("hidden", !(showStatus && p.fullscreen && !p.pip));
  if (showStatus && p.fullscreen && !p.pip && !p.errorText) {
    pulseFullscreenDeck();
  }
  if (showStatus) {
    if (p.pip && !p.errorText) {
      $("video-status-text").textContent = "Playing in Picture-in-Picture";
      $("video-status-sub").textContent = "Double-click the floating video or close its window to bring it back here.";
      $("video-spinner").classList.add("hidden");
      $("video-error-icon").classList.add("hidden");
      $("video-prebuffer-wrap").classList.add("hidden");
      $("video-error-actions").classList.add("hidden");
    } else {
      $("video-status-text").textContent = p.errorText || p.loadingText || "Buffering…";
      $("video-status-sub").textContent = p.errorText ? "Try another source or retry." : (p.loadingSub || "");
      $("video-spinner").classList.toggle("hidden", !!p.errorText);
      $("video-error-icon").classList.toggle("hidden", !p.errorText);
      $("video-prebuffer-wrap").classList.toggle("hidden", !!p.errorText || p.prebufferPct <= 0);
      $("video-error-actions").classList.toggle("hidden", !p.errorText);
    }
  }

  const seasonEps = p.episode ? (p.title?.episodes || []).filter((e) => e.season === p.episode.season) : [];
  const cachedGroups = p.episode ? getCachedSeasonGroups(p.title.imdbId, p.episode.season, seasonEps) : [];
  const nextEp = resolveNextEpisode(p.title?.episodes || [], p.episode, p.coverage, cachedGroups);
  const prevEp = resolvePrevEpisode(p.title?.episodes || [], p.episode, p.coverage, cachedGroups);
  $("btn-player-next").classList.toggle("hidden", !nextEp);
  $("btn-player-prev").classList.toggle("hidden", !prevEp);

  updateWatchTitlesAndParts();
  renderSlowBufferBar();
  requestAnimationFrame(() => syncMpvRect(true));
}

function updateWatchTitlesAndParts() {
  const p = state.player;
  if (!p.title) return;
  $("mini-title").textContent = p.title.title;

  const seasonEps = p.episode ? (p.title.episodes || []).filter((e) => e.season === p.episode.season) : [];
  const setNum = p.episode ? getSetNumberForAnchor(p.title.imdbId, p.episode.season, p.episode.episode, seasonEps) : null;
  let sub = p.title.year || "Movie";
  if (p.coverage && p.coverage.isRemapped) {
    sub = formatCoverageTitle(p.coverage, setNum);
  } else if (p.episode && setNum != null) {
    sub = `Set ${setNum} · ${p.episode.title}`;
  } else if (p.episode) {
    sub = `S${p.episode.season}:E${p.episode.episode} · ${p.episode.title}`;
  }
  $("mini-subtitle").textContent = sub;
}

function updateContextBanner() {
  const p = state.player;
  const banner = $("player-context-banner");
  if (!p.active || p.minimized) {
    if (p.lastContextKey !== "") { p.lastContextKey = ""; banner.classList.add("hidden"); }
    return;
  }

  const seasonEps = p.episode ? (p.title?.episodes || []).filter((e) => e.season === p.episode.season) : [];
  const cachedGroups = p.episode ? getCachedSeasonGroups(p.title.imdbId, p.episode.season, seasonEps) : [];
  const nextEp = resolveNextEpisode(p.title?.episodes || [], p.episode, p.coverage, cachedGroups);
  if (p.nextCountdown != null && nextEp) {
    const key = `upnext:${nextEp.id}:${p.nextCountdown}`;
    if (p.lastContextKey === key) return;
    p.lastContextKey = key;
    const nextCov = getCachedCoverageForAnchor(p.title.imdbId, nextEp.season, nextEp.episode);
    const nextSet = getSetNumberForAnchor(p.title.imdbId, nextEp.season, nextEp.episode, seasonEps);
    const nextText = nextCov && nextCov.isRemapped
      ? formatCoverageTitle(nextCov, nextSet)
      : nextSet != null ? `Set ${nextSet} · ${nextEp.title}` : `S${nextEp.season}:E${nextEp.episode} · ${nextEp.title}`;
    banner.classList.remove("hidden");
    banner.innerHTML = `
      <div class="upnext-card">
        <div style="min-width:0">
          <div class="upnext-title">Up Next • ${esc(nextText)}</div>
          <div class="upnext-sub">Starting in ${p.nextCountdown}s</div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          <button class="btn-white btn-sm" id="ctx-play-next">Play Now</button>
          <button class="icon-muted-btn" id="ctx-cancel-next" title="Cancel">${svgIcon("close", 18)}</button>
        </div>
      </div>
    `;
    banner.querySelector("#ctx-play-next").addEventListener("click", () => { clearNextCountdown(); startPlayback(p.title, nextEp); });
    banner.querySelector("#ctx-cancel-next").addEventListener("click", () => {
      p.upNextDismissed = true;
      clearNextCountdown();
      p.lastContextKey = "";
      updateContextBanner();
      if (p.fullscreen && p.fsHudVisible) emitFsHudState();
    });
    return;
  }

  const activeSeg = p.segments.find((s) => p.mpv.position >= s.start && p.mpv.position < s.end);
  if (activeSeg) {
    const key = `seg:${Math.round(activeSeg.start)}-${Math.round(activeSeg.end)}:${activeSeg.action || ""}`;
    if (p.lastContextKey === key) return;
    p.lastContextKey = key;
    banner.classList.remove("hidden");
    banner.innerHTML = `
      <button class="skip-white-btn" id="ctx-skip-seg">
        ${svgIcon("skipNext", 18)}
        <span>${esc(String(activeSeg.action || "SKIP INTRO").toUpperCase())}</span>
      </button>
    `;
    banner.querySelector("#ctx-skip-seg").addEventListener("click", () => {
      invoke("mpv_seek", { seconds: clampSegmentEnd(activeSeg, p.mpv.duration) }).catch(() => {});
    });
    return;
  }
  if (p.lastContextKey !== "") {
    p.lastContextKey = "";
    banner.classList.add("hidden");
  }
}

function renderSeekbarSegments() {
  const p = state.player;
  const dur = p.mpv.duration || 0;
  const key = dur > 0 && p.segments.length
    ? `${Math.round(dur)}:${p.segments.map((s) => `${Math.round(s.start)}-${Math.round(s.end)}`).join(",")}`
    : "";
  if (key === p.lastSegKey) return;
  p.lastSegKey = key;
  const host = $("seekbar-segments");
  host.innerHTML = "";
  if (!dur || !p.segments.length) return;
  for (const s of p.segments) {
    const d = document.createElement("div");
    d.className = "seekbar-seg-mark";
    d.style.left = `${(s.start / dur) * 100}%`;
    d.style.width = `${Math.max(0.5, ((s.end - s.start) / dur) * 100)}%`;
    host.appendChild(d);
  }
}

function renderWatchDrawer() {
  const p = state.player;
  const host = $("watch-drawer-content");
  if (!p.title) { host.innerHTML = ""; return; }
  host.innerHTML = "";

  const isSaved = !!state.saved[p.title.refKey];
  const metaLine = [
    p.title.rating ? `★ ${p.title.rating.toFixed(1)}` : null,
    p.title.year ? String(p.title.year).slice(0, 4) : null,
    p.title.runtime,
    p.title.certification,
  ].filter(Boolean).join(" • ");

  const seasonEpsNow = p.episode ? (p.title.episodes || []).filter((e) => e.season === p.episode.season) : [];
  const setNumNow = p.episode ? getSetNumberForAnchor(p.title.imdbId, p.episode.season, p.episode.episode, seasonEpsNow) : null;
  let epSub = "";
  if (p.coverage && p.coverage.isRemapped) epSub = formatCoverageTitle(p.coverage, setNumNow);
  else if (p.episode && setNumNow != null) epSub = `Set ${setNumNow} · ${p.episode.title}`;
  else if (p.episode) epSub = `S${p.episode.season}:E${p.episode.episode} · ${p.episode.title}`;

  const header = document.createElement("div");
  header.style.cssText = "display:flex;flex-direction:column;gap:10px";
  header.innerHTML = `
    <div>
      <div style="font-size:16.5px;font-weight:800;color:#fff;line-height:1.25">${esc(p.title.title)}</div>
      ${epSub ? `<div style="font-size:13px;font-weight:700;color:var(--accent);margin-top:4px">${esc(epSub)}</div>` : ""}
      ${metaLine ? `<div style="font-size:12px;color:var(--muted);margin-top:4px">${esc(metaLine)}</div>` : ""}
    </div>
    <div class="drawer-quiet-row">
      <button id="drawer-mylist-btn" class="drawer-quiet-pill ${isSaved ? "active" : ""}">
        ${svgIcon(isSaved ? "check" : "add", 15)}<span>My List</span>
      </button>
      <button id="drawer-details-btn" class="drawer-quiet-pill">
        ${svgIcon("info", 15)}<span>Details</span>
      </button>
    </div>
    ${p.title.overview ? `
      <div class="drawer-overview-card">
        ${p.title.genres?.length ? `<div class="drawer-genre-row">${p.title.genres.slice(0, 5).map((g) => `<span class="drawer-genre-tag">${esc(g)}</span>`).join("")}</div>` : ""}
        <div style="font-size:12.5px;color:#D5D7E0;line-height:1.52">${esc(p.title.overview)}</div>
        ${p.title.cast?.length ? `<div style="font-size:11.5px;color:var(--muted)">Starring: ${esc(p.title.cast.slice(0, 4).join(", "))}</div>` : ""}
        ${p.title.directors?.length ? `<div style="font-size:11.5px;color:var(--muted)">Director: ${esc(p.title.directors.slice(0, 2).join(", "))}</div>` : ""}
      </div>
    ` : ""}
  `;
  header.querySelector("#drawer-mylist-btn").addEventListener("click", () => { toggleSaveTitle(p.title); renderWatchDrawer(); });
  header.querySelector("#drawer-details-btn").addEventListener("click", () => { minimizePlayer(true); openTitleDetail(p.title); });
  host.appendChild(header);

  if (p.title.kind === "SERIES" && p.title.episodes?.length) {
    const allSeasons = [...new Set(p.title.episodes.filter((e) => e.available).map((e) => e.season))].sort((a, b) => a - b);
    const season = p.drawerSeason ?? p.episode?.season ?? allSeasons.find((s) => s > 0) ?? allSeasons[0] ?? 1;
    p.drawerSeason = season;

    if (allSeasons.length > 1) {
      const sp = document.createElement("div");
      sp.style.cssText = "display:flex;gap:6px;overflow-x:auto;padding-bottom:2px";
      for (const s of allSeasons) {
        const b = document.createElement("button");
        b.className = `chip ${s === season ? "active" : ""}`;
        b.style.padding = "5px 12px";
        b.textContent = s === 0 ? "Specials" : `Season ${s}`;
        b.addEventListener("click", () => { p.drawerSeason = s; renderWatchDrawer(); });
        sp.appendChild(b);
      }
      host.appendChild(sp);
    }

    const eps = p.title.episodes.filter((e) => e.season === season && e.available);
    const cachedRaw = getCachedSeasonCoverages(p.title.imdbId, season);
    if (!cachedRaw && eps.length >= 2) {
      const probeTitle = p.title;
      const probeSeason = season;
      resolveSeasonEpisodeGroups(probeTitle, probeSeason, eps, state.settings.preferredQuality, state.downloads, () => {
        if (state.player.active && state.player.title?.imdbId === probeTitle.imdbId && state.player.drawerSeason === probeSeason) {
          renderWatchDrawer();
          updateWatchTitlesAndParts();
        }
      });
    }
    const cached = cachedRaw || new Map();
    const groups = buildEpisodeCardGroups(eps, cached);
    const inSetSeason = groups.some((g) => g.isCombined);

    const heading = document.createElement("div");
    heading.className = "drawer-ep-heading";
    heading.textContent = `${inSetSeason ? "Sets" : "Episodes"} (${groups.length})`;
    host.appendChild(heading);

    let nowRow = null;
    groups.forEach((group, groupIdx) => {
      const setNum = groupIdx + 1;
      const cardEps = group.episodes;
      const isCombined = cardEps.length >= 2;
      const isNow = p.episode && (
        group.playEpisode.id === p.episode.id ||
        (p.coverage?.isRemapped && group.coverage?.fileEpisodes?.join(",") === p.coverage.fileEpisodes.join(","))
      );
      const isSavedOffline = findDownloadForEpisode(p.title.imdbId, group.playEpisode.season, group.playEpisode.episode)?.state === "COMPLETE";
      const isWatched = cardEps.every((e) => !!state.progress[progressKey(p.title.refKey, e.season, e.episode)]?.completed);
      const row = document.createElement("div");
      row.className = `drawer-ep ${isNow ? "now" : ""}`;
      if (isNow) nowRow = row;
      if (isCombined) {
        row.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div class="ep-combo-header">Set ${setNum} (${cardEps.map((e) => `E${e.episode}`).join(", ")})</div>
            ${isNow ? `<span class="drawer-eq-icon">${svgIcon("graphicEq", 18)}</span>` : ""}
          </div>
          ${cardEps.map((ep, idx) => `
            ${idx > 0 ? `<div class="ep-combo-divider"></div>` : ""}
            <div class="drawer-ep-top">
              <div class="drawer-ep-thumb">
                <img src="${esc(ep.thumbnail || p.title.backdrop || p.title.poster || "")}" loading="lazy" alt="" />
                <span class="ep-num-tag">E${ep.episode}</span>
                ${idx === 0 && isWatched ? `<span class="drawer-watched-badge">✓</span>` : ""}
                ${idx === 0 && isNow ? `<span class="drawer-ep-badge">NOW</span>` : ""}
                ${idx === 0 && isSavedOffline ? `<span class="drawer-dl-badge">SAVED</span>` : ""}
              </div>
              <div style="flex:1;min-width:0">
                <div style="font-size:13px;font-weight:700;line-height:1.35;color:${isNow ? "var(--accent)" : "#fff"}">${ep.episode}. ${esc(ep.title)}</div>
              </div>
            </div>
            ${ep.overview ? `<div class="drawer-ep-desc">${esc(ep.overview)}</div>` : ""}
          `).join("")}
        `;
      } else {
        const ep = cardEps[0];
        row.innerHTML = `
          <div class="drawer-ep-top">
            <div class="drawer-ep-thumb">
              <img src="${esc(ep.thumbnail || p.title.backdrop || p.title.poster || "")}" loading="lazy" alt="" />
              ${isWatched ? `<span class="drawer-watched-badge">✓</span>` : ""}
              ${isNow ? `<span class="drawer-ep-badge">NOW</span>` : ""}
              ${isSavedOffline ? `<span class="drawer-dl-badge">SAVED</span>` : ""}
            </div>
            <div style="flex:1;min-width:0">
              ${inSetSeason ? `<div class="ep-combo-header">Set ${setNum} (E${ep.episode})</div>` : ""}
              <div style="font-size:13px;font-weight:700;line-height:1.35;color:${isNow ? "var(--accent)" : "#fff"}">${ep.episode}. ${esc(ep.title)}</div>
            </div>
            ${isNow ? `<span class="drawer-eq-icon">${svgIcon("graphicEq", 18)}</span>` : ""}
          </div>
          ${ep.overview ? `<div class="drawer-ep-desc">${esc(ep.overview)}</div>` : ""}
        `;
      }
      row.addEventListener("click", () => { if (!isNow) startPlayback(p.title, group.playEpisode); });
      host.appendChild(row);
    });
    if (nowRow) {
      requestAnimationFrame(() => nowRow.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    }
  }
}

// ============================================================================
// Unified Right-Side Slide-In Playback Settings Sheet (Matches Android!) + Modals
// ============================================================================
function openModal({ title, html, actions = [], onMount = null, dismissible = true }) {
  if (state.player.fullscreen) setFsHudVisible(false);
  const root = $("modal-root");
  root.classList.remove("hidden");
  root.dataset.locked = dismissible ? "0" : "1";
  root.innerHTML = `
    <div class="modal-card">
      <h3 class="modal-title">${esc(title)}</h3>
      <div class="modal-body">${html}</div>
      ${actions.length ? `<div class="modal-actions">${actions.map((a, i) => `<button class="${a.cls || "btn-ghost"}" data-act="${i}">${esc(a.label)}</button>`).join("")}</div>` : ""}
    </div>
  `;
  actions.forEach((a, i) => root.querySelector(`[data-act="${i}"]`)?.addEventListener("click", a.onClick));
  root.onclick = (e) => { if (dismissible && e.target === root) closeModal(); };
  if (onMount) onMount(root);
  syncMpvRect(true);
}

function closeModal() {
  const root = $("modal-root");
  root.dataset.locked = "0";
  root.classList.add("hidden");
  root.innerHTML = "";
  syncMpvRect(true);
  if (state.player.active && state.player.fullscreen) pulseFullscreenDeck();
}

function closeClipStudio() {
  const p = state.player;
  if (!p.clip) return;
  if (p.clip.unlisten) { try { p.clip.unlisten(); } catch {} }
  p.clip = null;
  $("watch-overlay")?.classList.remove("clip-mode");
  const dock = $("clip-studio-dock");
  if (dock) { dock.classList.add("hidden"); dock.innerHTML = ""; }
  requestAnimationFrame(() => syncMpvRect(true));
}

function updateClipStudioPlayhead(snap) {
  const c = state.player.clip;
  if (!c || !c.dur) return;
  const pos = Math.max(0, Math.min(c.dur, snap.position || 0));
  const ph = document.querySelector("#clip-studio-dock .clip-playhead");
  if (ph) ph.style.left = `${(pos / c.dur) * 100}%`;
  if (c.previewing && !snap.paused && pos >= c.endSec - 0.15) {
    invoke("mpv_seek", { seconds: c.startSec }).catch(() => {});
  }
  if (c.previewing && snap.paused && Date.now() - (c.previewToggledAt || 0) > 600) {
    c.previewing = false;
    renderClipStudioDock();
  }
}

function toggleClipStudioPreview() {
  const c = state.player.clip;
  if (!c || c.exporting) return;
  c.previewing = !c.previewing;
  c.previewToggledAt = Date.now();
  if (c.previewing) {
    invoke("mpv_seek", { seconds: c.startSec }).catch(() => {});
    invoke("mpv_set_pause", { paused: false }).catch(() => {});
  } else {
    invoke("mpv_set_pause", { paused: true }).catch(() => {});
  }
  renderClipStudioDock();
}

function openClipStudioModal() {
  const p = state.player;
  if (!p.active || !p.mpv.ready) {
    toast("Wait for the video to start playing before clipping.");
    return;
  }
  if (p.clip) { if (!p.clip.exporting) closeClipStudio(); return; }
  if (p.fullscreen) toggleFullscreen(false);
  if (p.minimized) minimizePlayer(false);
  if (p.pip) togglePip(false);

  const dur = Math.max(1, p.mpv.duration || 0);
  const nowPos = Math.max(0, Math.min(dur, p.mpv.position || 0));
  const startSec = Math.max(0, Math.floor(nowPos - 10));
  const endSec = Math.min(dur, Math.max(startSec + 5, Math.ceil(nowPos + 5)));
  const hasSubs = ((p.mpv.subTracks || []).length > 0) || !!p.activeExtSubUrl;
  const burnSubs = (p.mpv.subTracks || []).some((t) => t.selected) || !!p.activeExtSubUrl;

  p.clip = {
    startSec, endSec, dur,
    hasSubs, burnSubs,
    collapsed: false,
    previewing: false,
    previewToggledAt: 0,
    exporting: false,
    progressPct: 0,
    progressLabel: "Preparing clip…",
    savedPath: null,
    errorText: null,
    unlisten: null,
  };
  invoke("mpv_set_pause", { paused: true }).catch(() => {});
  $("watch-overlay").classList.add("clip-mode");
  $("clip-studio-dock").classList.remove("hidden");
  renderClipStudioDock();
  requestAnimationFrame(() => syncMpvRect(true));
}

function renderClipStudioDock() {
  const p = state.player;
  const c = p.clip;
  const dock = $("clip-studio-dock");
  if (!c || !dock) return;

  const dur = Math.max(1, c.dur);
  const len = Math.max(1, Math.round(c.endSec - c.startSec));
  const sPct = (c.startSec / dur) * 100;
  const ePct = (c.endSec / dur) * 100;
  const posPct = Math.max(0, Math.min(100, ((p.mpv.position || c.startSec) / dur) * 100));
  const baseName = p.title
    ? `${p.title.title}${p.episode ? ` S${p.episode.season}E${p.episode.episode}` : ""}`
    : "Nanami Movies Clip";

  const segMarksHtml = (p.segments || []).map((seg) => {
    const l = Math.max(0, Math.min(100, (seg.start / dur) * 100));
    const w = Math.max(0.5, Math.min(100 - l, ((seg.end - seg.start) / dur) * 100));
    return `<div class="clip-seg-mark" style="left:${l}%;width:${w}%"></div>`;
  }).join("");

  const presets = [5, 10, 15, 30, 60].filter((sec) => sec <= dur || sec === 5);

  dock.innerHTML = `
    <div class="clip-dock-head">
      <div class="clip-dock-left">
        <span style="color:var(--accent);display:inline-flex">${svgIcon("cut", 16)}</span>
        ${!c.collapsed ? `<span class="clip-dock-title">Save Snippet</span>` : ""}
        <span id="clip-range-text" class="clip-dock-times">${fmtTime(c.startSec)} → ${fmtTime(c.endSec)}</span>
        <span id="clip-dur-badge" class="clip-dur-pill">${len}s</span>
      </div>
      <div class="clip-dock-right">
        ${c.collapsed && !c.exporting && !c.savedPath ? `
          <button id="clip-mini-prev" class="clip-head-btn icon-only" title="${c.previewing ? "Pause Loop" : "Preview Clip"}">${svgIcon(c.previewing ? "pause" : "play", 15)}</button>
          <button id="clip-mini-save" class="clip-head-btn icon-only accent" title="Save MP4">${svgIcon("download", 15)}</button>
        ` : ""}
        <button id="clip-toggle-collapse" class="clip-head-btn">${c.collapsed ? "Expand" : "Hide Controls"}</button>
        <button id="clip-close-btn" class="clip-head-btn">${svgIcon("close", 14)}<span>Close</span></button>
      </div>
    </div>

    <div id="clip-range-bar" class="clip-range-bar">
      <div class="clip-range-segs">${segMarksHtml}</div>
      <div id="clip-out-l" class="clip-range-outside left" style="width:${sPct}%"></div>
      <div id="clip-out-r" class="clip-range-outside right" style="width:${100 - ePct}%"></div>
      <div id="clip-win" class="clip-range-window" style="left:${sPct}%;width:${Math.max(0.5, ePct - sPct)}%"></div>
      <div id="clip-h-start" class="clip-handle start" style="left:${sPct}%" title="Drag Start"></div>
      <div id="clip-h-end" class="clip-handle end" style="left:${ePct}%" title="Drag End"></div>
      <div class="clip-playhead" style="left:${posPct}%"></div>
    </div>

    ${!c.collapsed ? `
      <div class="clip-tools-row">
        <button id="clip-set-start" class="clip-chip accent">Set Start</button>
        <button id="clip-set-end" class="clip-chip accent">Set End</button>
        <div class="clip-nudge-pair">
          <button class="clip-nudge-btn" data-cs="-1">-1s</button>
          <span>Start</span>
          <button class="clip-nudge-btn" data-cs="1">+1s</button>
        </div>
        <div class="clip-nudge-pair">
          <button class="clip-nudge-btn" data-ce="-1">-1s</button>
          <span>End</span>
          <button class="clip-nudge-btn" data-ce="1">+1s</button>
        </div>
        ${presets.map((sec) => `<button class="clip-chip ${Math.abs(len - sec) <= 0.5 ? "accent" : ""}" data-cp="${sec}">${sec}s</button>`).join("")}
        <button class="clip-chip ${c.startSec <= 0.5 && c.endSec >= dur - 0.5 ? "accent" : ""}" id="clip-full-btn">Full</button>
        ${c.hasSubs ? `<button id="clip-subs-btn" class="clip-chip ${c.burnSubs ? "teal" : ""}">${c.burnSubs ? "Subs: On" : "Subs: Off"}</button>` : ""}
      </div>
    ` : ""}

    ${c.exporting ? `
      <div style="display:flex;flex-direction:column;gap:8px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--muted)">
          <span id="clip-prog-label" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.progressLabel)}</span>
          <div style="display:flex;align-items:center;gap:10px;flex-shrink:0">
            <span id="clip-prog-pct" style="font-variant-numeric:tabular-nums;font-weight:700;color:#fff">${c.progressPct}%</span>
            <button id="clip-cancel-btn" class="clip-head-btn" style="border-color:rgba(229,9,20,0.5);color:#FF8B80">Cancel Export</button>
          </div>
        </div>
        <div class="clip-progress-track"><div id="clip-prog-fill" class="clip-progress-fill" style="width:${c.progressPct}%"></div></div>
      </div>
    ` : c.savedPath ? `
      <div class="clip-saved-bar">
        <span style="color:#6CE58C;display:inline-flex">${svgIcon("checkCircle", 20)}</span>
        <div style="flex:1;min-width:0">
          <div style="font-size:12.5px;font-weight:800;color:#6CE58C">Saved MP4 to Videos/Nanami Clips!</div>
          <div style="font-size:11px;color:#BFC4D0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.savedPath)}</div>
        </div>
        <button id="clip-open-folder" class="btn-ghost btn-sm">Open Folder</button>
        <button id="clip-reset-btn" class="btn-primary btn-sm">Clip Another</button>
      </div>
    ` : !c.collapsed ? `
      <div class="clip-actions-row">
        <button id="clip-preview-btn" class="btn-ghost">${svgIcon(c.previewing ? "pause" : "play", 17)}<span>${c.previewing ? "Pause Loop" : "Preview Clip"}</span></button>
        <button id="clip-save-btn" class="btn-primary">${svgIcon("download", 17)}<span>Save MP4</span></button>
      </div>
    ` : ""}
  `;

  let lastSeekAt = 0;
  const liveSeek = (sec, force = false) => {
    const now = Date.now();
    if (!force && now - lastSeekAt < 65) return;
    lastSeekAt = now;
    invoke("mpv_seek", { seconds: sec }).catch(() => {});
  };

  const applyRange = (ns, ne, seekTarget, rerender = true) => {
    c.startSec = Math.max(0, Math.min(dur - 1, ns));
    c.endSec = Math.max(c.startSec + 1, Math.min(dur, ne));
    c.savedPath = null;
    if (seekTarget != null) liveSeek(seekTarget, rerender);
    if (rerender) renderClipStudioDock();
    else {
      const sp = (c.startSec / dur) * 100;
      const ep = (c.endSec / dur) * 100;
      const rTxt = dock.querySelector("#clip-range-text");
      const dBdg = dock.querySelector("#clip-dur-badge");
      if (rTxt) rTxt.textContent = `${fmtTime(c.startSec)} → ${fmtTime(c.endSec)}`;
      if (dBdg) dBdg.textContent = `${Math.max(1, Math.round(c.endSec - c.startSec))}s`;
      dock.querySelector("#clip-out-l").style.width = `${sp}%`;
      dock.querySelector("#clip-out-r").style.width = `${100 - ep}%`;
      dock.querySelector("#clip-win").style.left = `${sp}%`;
      dock.querySelector("#clip-win").style.width = `${Math.max(0.5, ep - sp)}%`;
      dock.querySelector("#clip-h-start").style.left = `${sp}%`;
      dock.querySelector("#clip-h-end").style.left = `${ep}%`;
    }
  };

  const togglePreview = toggleClipStudioPreview;

  const startExport = async () => {
    if (c.exporting) return;
    c.exporting = true;
    c.previewing = false;
    c.savedPath = null;
    c.progressPct = 2;
    c.progressLabel = "Preparing clip…";
    invoke("mpv_set_pause", { paused: true }).catch(() => {});
    renderClipStudioDock();
    try {
      c.unlisten = await listen("mpv:clip-progress", (ev) => {
        if (!state.player.clip) return;
        c.progressPct = Math.max(0, Math.min(100, Number(ev.payload?.percent || 0)));
        c.progressLabel = ev.payload?.status || "Saving clip…";
        const lbl = dock.querySelector("#clip-prog-label");
        const pEl = dock.querySelector("#clip-prog-pct");
        const fEl = dock.querySelector("#clip-prog-fill");
        if (lbl) lbl.textContent = c.progressLabel;
        if (pEl) pEl.textContent = `${c.progressPct}%`;
        if (fEl) fEl.style.width = `${c.progressPct}%`;
      });
      c.savedPath = await invoke("mpv_export_clip", {
        startSec: c.startSec,
        endSec: c.endSec,
        burnSubtitles: c.burnSubs,
        outputName: baseName,
      });
      toast("Clip saved to Videos/Nanami Clips!");
    } catch (e) {
      toast(typeof e === "string" ? e : (e?.message || "Could not export clip."));
    } finally {
      if (c.unlisten) { try { c.unlisten(); } catch {} c.unlisten = null; }
      c.exporting = false;
      if (state.player.clip === c) renderClipStudioDock();
    }
  };

  dock.querySelector("#clip-close-btn")?.addEventListener("click", () => { if (!c.exporting) closeClipStudio(); });
  dock.querySelector("#clip-cancel-btn")?.addEventListener("click", () => {
    if (!c.exporting) return;
    c.progressLabel = "Cancelling export…";
    const lbl = dock.querySelector("#clip-prog-label");
    if (lbl) lbl.textContent = c.progressLabel;
    invoke("mpv_cancel_clip").catch(() => {});
  });
  dock.querySelector("#clip-toggle-collapse")?.addEventListener("click", () => { c.collapsed = !c.collapsed; renderClipStudioDock(); requestAnimationFrame(() => syncMpvRect(true)); });
  dock.querySelector("#clip-mini-prev")?.addEventListener("click", togglePreview);
  dock.querySelector("#clip-mini-save")?.addEventListener("click", startExport);
  dock.querySelector("#clip-preview-btn")?.addEventListener("click", togglePreview);
  dock.querySelector("#clip-save-btn")?.addEventListener("click", startExport);
  dock.querySelector("#clip-open-folder")?.addEventListener("click", () => { if (c.savedPath) invoke("open_file_location", { path: c.savedPath }).catch(() => {}); });
  dock.querySelector("#clip-reset-btn")?.addEventListener("click", () => { c.savedPath = null; renderClipStudioDock(); });
  dock.querySelector("#clip-set-start")?.addEventListener("click", () => {
    const pos = p.mpv.position || 0;
    applyRange(pos, Math.max(pos + 1, c.endSec), pos, true);
  });
  dock.querySelector("#clip-set-end")?.addEventListener("click", () => {
    const pos = p.mpv.position || 0;
    applyRange(Math.min(c.startSec, Math.max(0, pos - 1)), Math.max(1, pos), pos, true);
  });
  dock.querySelectorAll("[data-cs]").forEach((b) => b.addEventListener("click", () => {
    const ns = c.startSec + Number(b.dataset.cs);
    applyRange(ns, Math.max(ns + 1, c.endSec), Math.max(0, ns), true);
  }));
  dock.querySelectorAll("[data-ce]").forEach((b) => b.addEventListener("click", () => {
    const ne = c.endSec + Number(b.dataset.ce);
    applyRange(Math.min(c.startSec, Math.max(0, ne - 1)), ne, Math.min(dur, ne), true);
  }));
  dock.querySelectorAll("[data-cp]").forEach((b) => b.addEventListener("click", () => {
    const sec = Number(b.dataset.cp);
    const ne = Math.min(dur, Math.max(sec, c.endSec));
    const ns = Math.max(0, ne - sec);
    applyRange(ns, ne, ns, true);
  }));
  dock.querySelector("#clip-full-btn")?.addEventListener("click", () => applyRange(0, dur, 0, true));
  dock.querySelector("#clip-subs-btn")?.addEventListener("click", () => { c.burnSubs = !c.burnSubs; renderClipStudioDock(); });

  const bar = dock.querySelector("#clip-range-bar");
  const secFromEvt = (ev) => {
    const r = bar.getBoundingClientRect();
    return Math.max(0, Math.min(dur, ((ev.clientX - r.left) / Math.max(1, r.width)) * dur));
  };
  bar?.addEventListener("mousedown", (e) => {
    if (c.exporting) return;
    e.stopPropagation();
    const target = e.target;
    let mode = "seek";
    if (target.id === "clip-h-start") mode = "start";
    else if (target.id === "clip-h-end") mode = "end";
    else if (target.id === "clip-win") mode = "window";

    if (mode === "seek") {
      const s = secFromEvt(e);
      liveSeek(s, true);
      return;
    }
    const initSec = secFromEvt(e);
    const origStart = c.startSec;
    const origEnd = c.endSec;
    const origSpan = origEnd - origStart;
    if (c.previewing) { c.previewing = false; invoke("mpv_set_pause", { paused: true }).catch(() => {}); }

    const onMove = (ev) => {
      const cur = secFromEvt(ev);
      if (mode === "start") {
        const ns = Math.max(0, Math.min(origEnd - 1, cur));
        applyRange(ns, origEnd, ns, false);
      } else if (mode === "end") {
        const ne = Math.max(origStart + 1, Math.min(dur, cur));
        applyRange(origStart, ne, ne, false);
      } else if (mode === "window") {
        const delta = cur - initSec;
        const ns = Math.max(0, Math.min(dur - origSpan, origStart + delta));
        applyRange(ns, ns + origSpan, ns, false);
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      renderClipStudioDock();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  requestAnimationFrame(() => syncMpvRect(true));
}

function closePlayerSheet() {
  const root = $("player-sheet-root");
  root.classList.add("hidden");
  root.innerHTML = "";
  syncMpvRect(true);
  if (state.player.active && state.player.fullscreen) pulseFullscreenDeck();
}

function openPlayerSheet(focusSection = null) {
  if (state.player.fullscreen) setFsHudVisible(false);
  const p = state.player;
  const s = state.settings;
  const root = $("player-sheet-root");
  const alreadyOpen = !root.classList.contains("hidden");
  const prevScroll = alreadyOpen ? (root.querySelector("#ps-body")?.scrollTop || 0) : 0;
  const audioTracks = p.mpv.audioTracks || [];
  const embeddedSubs = p.mpv.subTracks || [];
  const extSubs = p.extSubs || [];
  const seasonEps = p.episode ? (p.title?.episodes || []).filter((e) => e.season === p.episode.season) : [];

  root.classList.remove("hidden");
  root.innerHTML = `
    <div class="player-sheet" style="${alreadyOpen ? "animation:none" : ""}">
      <div class="player-sheet-header">
        <h3 class="player-sheet-title">Playback Settings</h3>
        <button id="ps-close-btn" class="icon-muted-btn" title="Close">${svgIcon("close", 20)}</button>
      </div>
      <div class="player-sheet-body" id="ps-body">
        <!-- Speed -->
        <div class="sheet-section" id="ps-sec-speed">
          <div class="sheet-sec-label">Playback Speed</div>
          <div class="choice-grid">
            ${[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((sp) => `<button class="choice-tile ${Math.abs((p.mpv.speed || s.defaultSpeed || 1) - sp) < 0.05 ? "active" : ""}" data-ps-spd="${sp}">${sp}×</button>`).join("")}
          </div>
        </div>

        <!-- Video Fit -->
        <div class="sheet-section" id="ps-sec-fit">
          <div class="sheet-sec-label">Video Fit</div>
          <div class="choice-grid">
            ${[["fit", "Fit"], ["crop", "Zoom"], ["stretch", "Stretch"]].map(([m, lbl]) => `<button class="choice-tile ${s.videoFit === m ? "active" : ""}" data-ps-fit="${m}">${lbl}</button>`).join("")}
          </div>
        </div>

        <!-- Behavior Toggles -->
        <div class="sheet-section" id="ps-sec-opts">
          <div class="sheet-sec-label">Playback Options</div>
          <div class="setting-row"><span class="setting-label">Autoplay Next Episode</span>${renderSwitch("ps-auto", s.autoplay)}</div>
          <div class="setting-row"><span class="setting-label">Auto-Skip Intros</span>${renderSwitch("ps-skip", s.autoSkipIntro)}</div>
          <div class="setting-row"><span class="setting-label">Persistent Bottom Progress Bar</span>${renderSwitch("ps-prog", s.persistentProgress)}</div>
        </div>

        <div class="card-divider"></div>

        <!-- Audio Tracks -->
        <div class="sheet-section" id="ps-sec-audio">
          <div class="sheet-sec-label">Audio Tracks</div>
          <div class="modal-list">
            ${audioTracks.length ? audioTracks.map((t) => `
              <button class="modal-option ${t.selected ? "selected" : ""}" data-ps-aid="${t.id}">
                <span>${esc([t.title, languageName(t.lang)].filter(Boolean).join(" · ") || `Track ${t.id}`)}</span>
                <span>${t.selected ? svgIcon("check", 16) : ""}</span>
              </button>
            `).join("") : `<div style="color:var(--muted);font-size:12.5px">Audio tracks appear once playback starts.</div>`}
          </div>
        </div>

        <div class="card-divider"></div>

        <!-- Subtitles & Appearance -->
        <div class="sheet-section" id="ps-sec-subs">
          <div class="sheet-sec-label">Subtitles &amp; Style</div>
          <div class="choice-grid">
            ${SUB_SIZES.map((sz) => `<button class="choice-tile ${Math.abs((s.subScale || 1) - sz.scale) < 0.05 ? "active" : ""}" data-ps-subsz="${sz.scale}">${sz.label}</button>`).join("")}
          </div>
          <div class="setting-row"><span class="setting-label">Black Fill Behind Subtitles</span>${renderSwitch("ps-subbg", s.subBlackFill)}</div>
          <div class="modal-list">
            <button class="modal-option ${embeddedSubs.every((t) => !t.selected) && !p.activeExtSubUrl ? "selected" : ""}" data-ps-sid="0">
              <span>Off</span><span>${embeddedSubs.every((t) => !t.selected) && !p.activeExtSubUrl ? svgIcon("check", 16) : ""}</span>
            </button>
            ${embeddedSubs.map((t) => `
              <button class="modal-option ${t.selected ? "selected" : ""}" data-ps-sid="${t.id}">
                <span>${esc([t.title, languageName(t.lang)].filter(Boolean).join(" · ") || `Subtitle ${t.id}`)}</span>
                <span>${t.selected ? svgIcon("check", 16) : ""}</span>
              </button>
            `).join("")}
            ${extSubs.length ? `<div style="font-size:11px;color:var(--accent);font-weight:800;margin-top:6px">More Subtitles</div>` : ""}
            ${extSubs.slice(0, 14).map((sub, i) => `
              <button class="modal-option ${p.activeExtSubUrl === sub.url ? "selected" : ""}" data-ps-ext="${i}">
                <span>${esc(languageName(sub.lang))} #${i + 1}</span>
                <span>${p.activeExtSubUrl === sub.url ? svgIcon("check", 16) : svgIcon("add", 16)}</span>
              </button>
            `).join("")}
          </div>
        </div>

        <div class="card-divider"></div>

        <!-- Video Sources -->
        <div class="sheet-section" id="ps-sec-sources">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <span class="sheet-sec-label">Video Sources</span>
            <button id="ps-refresh-src" class="text-link-red" style="padding:0">Refresh</button>
          </div>
          <div class="modal-list">
            ${p.offlinePath ? `<button class="modal-option ${!p.selectedSource ? "selected" : ""}" id="ps-src-offline"><div><div style="font-weight:700">Saved on Device</div><div style="font-size:11.5px;color:var(--green)">Ready offline</div></div><span>${!p.selectedSource ? svgIcon("check", 16) : ""}</span></button>` : ""}
            ${p.sources.length ? p.sources.slice(0, 14).map((src, i) => {
              const q = streamQuality(src);
              const label = q ? `Source ${i + 1} • ${q}` : `Source ${i + 1}`;
              const detail = streamDetailSummary(src, i, p.episode, seasonEps);
              return `<button class="modal-option ${i === p.sourceIdx && p.selectedSource ? "selected" : ""}" data-ps-src="${i}">
                <div><div style="font-weight:700">${esc(label)}</div><div style="font-size:11.5px;color:var(--muted)">${esc(detail)}</div></div>
                <span>${i === p.sourceIdx && p.selectedSource ? svgIcon("check", 16) : ""}</span>
              </button>`;
            }).join("") : `<div style="color:var(--muted);font-size:12.5px">No online sources loaded yet.</div>`}
          </div>
        </div>
      </div>
    </div>
  `;

  root.onclick = (e) => { if (e.target === root) closePlayerSheet(); };
  root.querySelector("#ps-close-btn").addEventListener("click", closePlayerSheet);
  root.querySelectorAll("[data-ps-spd]").forEach((b) => b.addEventListener("click", () => {
    const val = parseFloat(b.dataset.psSpd);
    s.defaultSpeed = val; saveStore("settings", s);
    p.mpv.speed = val;
    invoke("mpv_set_speed", { speed: val }).catch(() => {});
    openPlayerSheet("speed");
  }));
  root.querySelectorAll("[data-ps-fit]").forEach((b) => b.addEventListener("click", () => {
    s.videoFit = b.dataset.psFit; saveStore("settings", s);
    invoke("mpv_set_video_fit", { mode: s.videoFit }).catch(() => {});
    openPlayerSheet("fit");
  }));
  root.querySelector("#ps-auto").addEventListener("change", (e) => { s.autoplay = e.target.checked; saveStore("settings", s); });
  root.querySelector("#ps-skip").addEventListener("change", (e) => { s.autoSkipIntro = e.target.checked; saveStore("settings", s); });
  root.querySelector("#ps-prog").addEventListener("change", (e) => { s.persistentProgress = e.target.checked; saveStore("settings", s); updateWatchOverlayUI(); });
  root.querySelectorAll("[data-ps-aid]").forEach((b) => b.addEventListener("click", () => {
    const id = parseInt(b.dataset.psAid, 10);
    for (const t of p.mpv.audioTracks || []) t.selected = (t.id === id);
    invoke("mpv_set_audio_track", { id }).catch(() => {});
    closePlayerSheet();
  }));
  root.querySelectorAll("[data-ps-subsz]").forEach((b) => b.addEventListener("click", () => {
    s.subScale = parseFloat(b.dataset.psSubsz); saveStore("settings", s);
    invoke("mpv_set_sub_style", { scale: s.subScale, blackFill: s.subBlackFill }).catch(() => {});
    openPlayerSheet("subs");
  }));
  root.querySelector("#ps-subbg").addEventListener("change", (e) => {
    s.subBlackFill = e.target.checked; saveStore("settings", s);
    invoke("mpv_set_sub_style", { scale: s.subScale, blackFill: s.subBlackFill }).catch(() => {});
  });
  root.querySelectorAll("[data-ps-sid]").forEach((b) => b.addEventListener("click", () => {
    const id = parseInt(b.dataset.psSid, 10);
    p.activeExtSubUrl = null;
    for (const t of p.mpv.subTracks || []) t.selected = (id > 0 && t.id === id);
    invoke("mpv_set_sub_track", { id }).catch(() => {});
    closePlayerSheet();
  }));
  root.querySelectorAll("[data-ps-ext]").forEach((b) => b.addEventListener("click", () => {
    const sub = extSubs[parseInt(b.dataset.psExt, 10)];
    if (sub?.url) {
      p.activeExtSubUrl = sub.url;
      invoke("mpv_add_external_sub", { url: sub.url }).catch(() => {});
    }
    closePlayerSheet();
  }));
  root.querySelector("#ps-src-offline")?.addEventListener("click", async () => {
    closePlayerSheet();
    if (p.offlinePath) {
      if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }
      await invoke("torrent_stop_stream").catch(() => {});
      p.torrentId = null;
      p.selectedSource = null;
      resetSlowBufferState();
      loadIntoMpv(p.offlinePath);
    }
  });
  root.querySelectorAll("[data-ps-src]").forEach((b) => b.addEventListener("click", () => {
    const i = parseInt(b.dataset.psSrc, 10);
    closePlayerSheet();
    openSourceAtIndex(i, true);
  }));
  root.querySelector("#ps-refresh-src")?.addEventListener("click", async () => {
    if (!p.title) return;
    toast("Refreshing sources…");
    p.sources = await findSources(p.title, p.episode, s.preferredQuality).catch(() => p.sources);
    openPlayerSheet("sources");
  });

  if (alreadyOpen) {
    const bodyEl = root.querySelector("#ps-body");
    if (bodyEl) bodyEl.scrollTop = prevScroll;
  } else if (focusSection) {
    requestAnimationFrame(() => root.querySelector(`#ps-sec-${focusSection}`)?.scrollIntoView({ behavior: "instant", block: "start" }));
  }
  syncMpvRect(true);
  requestAnimationFrame(() => syncMpvRect(true));
}

// ============================================================================
// Routing, Events & Keyboard Shortcuts
// ============================================================================
function renderCurrentView(opts = {}) {
  updateRailUI();
  updateTopbar();
  const container = $("view-container");
  container.classList.remove("detail-locked", "view-fade");
  void container.offsetWidth;
  container.classList.add("view-fade");
  if (state.detailStack.length > 0) {
    renderDetail(container, state.detailStack[state.detailStack.length - 1]);
    return;
  }
  if (state.tab === "home") renderHome(container);
  else if (state.tab === "list") renderMyList(container);
  else if (state.tab === "search") renderSearch(container, !!opts.focusSearch);
  else if (state.tab === "settings") renderSettings(container);
}

function navigateBack() {
  if (state.detailStack.length > 0) {
    state.detailStack.pop();
    renderCurrentView();
  }
}

function handlePhoneBack() {
  if (!$("account-dropdown").classList.contains("hidden")) { toggleAccountDropdown(false); return; }
  const openSort = document.querySelector(".sort-menu:not(.hidden)");
  if (openSort) { openSort.classList.add("hidden"); return; }
  if (!$("player-sheet-root").classList.contains("hidden")) { closePlayerSheet(); return; }
  const modal = $("modal-root");
  if (!modal.classList.contains("hidden")) { if (modal.dataset.locked !== "1") closeModal(); return; }
  if (state.player.clip) { if (!state.player.clip.exporting) closeClipStudio(); return; }
  if (state.player.active && state.player.pip) { togglePip(false); return; }
  if (state.player.active && state.player.fullscreen) { toggleFullscreen(false); return; }
  if (state.player.active && !state.player.minimized) { minimizePlayer(true); return; }
  if (state.detailStack.length > 0) { navigateBack(); return; }
  if (state.player.active && state.player.minimized) { closePlayer(); return; }
  if (state.tab !== "home") { state.tab = "home"; renderCurrentView(); }
}

function installAndroidInertiaScroll() {
  window.addEventListener("contextmenu", (e) => e.preventDefault());
  window.addEventListener("dragstart", (e) => e.preventDefault());
  // Block Edge/WebView2 browser shortcuts (Ctrl+F find bar, F3, Ctrl+P, F5, etc.)
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (
      ((e.ctrlKey || e.metaKey) && ["f", "g", "p", "r", "s", "u", "j"].includes(k)) ||
      ["f3", "f5", "f7", "f12"].includes(k)
    ) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  let activeElX = null;
  let activeElY = null;
  let dragging = false;
  let moved = false;
  let dragAxis = null; // "x" | "y"
  let startX = 0, startY = 0, lastX = 0, lastY = 0, lastT = 0;
  let vx = 0, vy = 0;
  let flingRaf = 0;
  let suppressClickUntil = 0;

  const stopFling = () => { if (flingRaf) { cancelAnimationFrame(flingRaf); flingRaf = 0; } };

  const findScrollable = (startNode, axis) => {
    let el = startNode && startNode.nodeType === 1 ? startNode : startNode?.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      const st = getComputedStyle(el);
      if (axis === "y" && /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2) return el;
      if (axis === "x" && /(auto|scroll)/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 2) return el;
      el = el.parentElement;
    }
    return null;
  };

  window.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("input, textarea, select, option, .seekbar-track, .clip-range-bar, .volume-slider, .full-slider, [contenteditable='true']")) return;
    stopFling();
    activeElY = findScrollable(e.target, "y");
    activeElX = findScrollable(e.target, "x");
    if (!activeElY && !activeElX) return;
    dragging = true;
    moved = false;
    dragAxis = null;
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    lastT = performance.now();
    vx = 0;
    vy = 0;
  });

  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const totalDx = e.clientX - startX;
    const totalDy = e.clientY - startY;
    if (!moved && Math.hypot(totalDx, totalDy) < 6) return;
    if (!moved) {
      moved = true;
      if (activeElX && Math.abs(totalDx) >= Math.abs(totalDy) * 0.9) dragAxis = "x";
      else if (activeElY) dragAxis = "y";
      else dragAxis = "x";
      lastX = e.clientX;
      lastY = e.clientY;
      lastT = performance.now();
      return;
    }
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    const now = performance.now();
    const dt = Math.max(4, now - lastT);
    if (dragAxis === "x" && activeElX) {
      activeElX.scrollLeft -= dx;
      vx = vx * 0.4 + (-dx / dt) * 16 * 0.6;
    } else if (dragAxis === "y" && activeElY) {
      activeElY.scrollTop -= dy;
      vy = vy * 0.4 + (-dy / dt) * 16 * 0.6;
    }
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = now;
  }, { passive: true });

  const finishDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (!moved) return;
    suppressClickUntil = performance.now() + 260;
    const elX = activeElX;
    const elY = activeElY;
    const axis = dragAxis;
    if (performance.now() - lastT > 110) { vx = 0; vy = 0; }
    const step = (ts) => {
      const dt = Math.min(34, Math.max(4, ts - lastFrame));
      lastFrame = ts;
      const scale = dt / 16.667;
      const decay = Math.pow(0.93, scale);
      let keep = false;
      if (axis === "x" && elX && Math.abs(vx) > 0.35) {
        elX.scrollLeft += vx * scale;
        vx *= decay;
        keep = true;
      } else if (axis === "y" && elY && Math.abs(vy) > 0.35) {
        elY.scrollTop += vy * scale;
        vy *= decay;
        keep = true;
      }
      if (keep) flingRaf = requestAnimationFrame(step);
      else flingRaf = 0;
    };
    let lastFrame = performance.now();
    if ((axis === "x" && Math.abs(vx) > 0.6) || (axis === "y" && Math.abs(vy) > 0.6)) {
      flingRaf = requestAnimationFrame(step);
    }
  };
  window.addEventListener("mouseup", finishDrag);
  window.addEventListener("mouseleave", finishDrag);
  window.addEventListener("blur", () => { dragging = false; stopFling(); });

  window.addEventListener("click", (e) => {
    if (performance.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // Smooth dt-normalized Android-style momentum wheel inertia with boundary pass-through
  const wheelVelY = new WeakMap();
  const wheelRafY = new WeakMap();
  const wheelTsY = new WeakMap();
  const wheelVelX = new WeakMap();
  const wheelRafX = new WeakMap();
  const wheelTsX = new WeakMap();
  const normDelta = (val, mode, pageSize) => (mode === 1 ? val * 36 : mode === 2 ? val * pageSize : val);
  const findScrollableForDelta = (startNode, axis, delta) => {
    let el = startNode && startNode.nodeType === 1 ? startNode : startNode?.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      const st = getComputedStyle(el);
      if (axis === "y" && /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2) {
        const atTop = el.scrollTop <= 0 && delta < 0;
        const atBot = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && delta > 0;
        if (!atTop && !atBot) return el;
      }
      if (axis === "x" && /(auto|scroll)/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 2) {
        const atLeft = el.scrollLeft <= 0 && delta < 0;
        const atRight = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && delta > 0;
        if (!atLeft && !atRight) return el;
      }
      el = el.parentElement;
    }
    return null;
  };
  window.addEventListener("wheel", (e) => {
    if (e.ctrlKey) return;
    const wantHoriz = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (wantHoriz) {
      const raw = normDelta(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY, e.deltaMode, 400);
      const scX = findScrollableForDelta(e.target, "x", raw);
      if (!scX) return;
      e.preventDefault();
      stopFling();
      const cur = (wheelVelX.get(scX) || 0) + raw * 0.42;
      wheelVelX.set(scX, Math.max(-110, Math.min(110, cur)));
      if (!wheelRafX.get(scX)) {
        wheelTsX.set(scX, performance.now());
        const tick = (ts) => {
          const dt = Math.min(34, Math.max(4, ts - (wheelTsX.get(scX) || ts)));
          wheelTsX.set(scX, ts);
          const scale = dt / 16.667;
          const v = wheelVelX.get(scX) || 0;
          if (Math.abs(v) < 0.35) { wheelVelX.set(scX, 0); wheelRafX.delete(scX); return; }
          scX.scrollLeft += v * scale;
          wheelVelX.set(scX, v * Math.pow(0.87, scale));
          wheelRafX.set(scX, requestAnimationFrame(tick));
        };
        wheelRafX.set(scX, requestAnimationFrame(tick));
      }
      return;
    }
    const rawY = normDelta(e.deltaY, e.deltaMode, window.innerHeight * 0.8);
    const sc = findScrollableForDelta(e.target, "y", rawY);
    if (!sc) return;
    e.preventDefault();
    stopFling();
    const cur = (wheelVelY.get(sc) || 0) + rawY * 0.34;
    wheelVelY.set(sc, Math.max(-95, Math.min(95, cur)));
    if (!wheelRafY.get(sc)) {
      wheelTsY.set(sc, performance.now());
      const tick = (ts) => {
        const dt = Math.min(34, Math.max(4, ts - (wheelTsY.get(sc) || ts)));
        wheelTsY.set(sc, ts);
        const scale = dt / 16.667;
        const v = wheelVelY.get(sc) || 0;
        if (Math.abs(v) < 0.35) { wheelVelY.set(sc, 0); wheelRafY.delete(sc); return; }
        sc.scrollTop += v * scale;
        wheelVelY.set(sc, v * Math.pow(0.86, scale));
        wheelRafY.set(sc, requestAnimationFrame(tick));
      };
      wheelRafY.set(sc, requestAnimationFrame(tick));
    }
  }, { passive: false });
}

async function init() {
  const [savedStore, version] = await Promise.all([
    invoke("store_get_all").catch(() => ({})),
    invoke("get_app_version").catch(() => "1.0.0"),
  ]);
  state.appVersion = version;
  if (savedStore.saved) state.saved = savedStore.saved;
  if (savedStore.ratings) state.ratings = savedStore.ratings;
  if (savedStore.progress) state.progress = savedStore.progress;
  if (savedStore.vaultMeta) state.vaultMeta = savedStore.vaultMeta;
  if (savedStore.sourceMemory) state.sourceMemory = savedStore.sourceMemory;
  if (savedStore.lastSeenVersion) state.lastSeenVersion = savedStore.lastSeenVersion;
  if (Array.isArray(savedStore.dismissedNotices)) state.dismissedNotices = savedStore.dismissedNotices;
  if (savedStore.settings) state.settings = { ...state.settings, ...savedStore.settings };
  if (Array.isArray(savedStore.simklAccounts)) state.simklAccounts = savedStore.simklAccounts;
  else if (savedStore.simkl?.token) {
    const leg = { id: savedStore.simkl.username || "simkl", token: savedStore.simkl.token, username: savedStore.simkl.username || "SIMKL" };
    state.simklAccounts = [leg];
    state.activeSimklId = leg.id;
  }
  if (savedStore.activeSimklId !== undefined) state.activeSimklId = savedStore.activeSimklId;

  await listen("vault:downloads-updated", (ev) => applyDownloadsSnapshot(ev.payload));
  await refreshDownloads();
  setInterval(refreshDownloads, 30000);
  if (activeSimkl()) syncSimklLibrary(false);
  window.addEventListener("beforeunload", () => flushProgressNow());

  // Left NavigationRail (Exact 4 Android Tabs!)
  $("btn-rail-logo").addEventListener("click", () => {
    state.tab = "home";
    state.detailStack = [];
    if (state.player.active && !state.player.minimized) minimizePlayer(true);
    renderCurrentView();
  });
  document.querySelectorAll(".rail-item[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tab = btn.dataset.tab;
      state.detailStack = [];
      if (state.player.active && !state.player.minimized) minimizePlayer(true);
      renderCurrentView();
    });
  });
  $("btn-phone-back")?.addEventListener("click", handlePhoneBack);
  window.addEventListener("mouseup", (e) => { if (e.button === 3) { e.preventDefault(); handlePhoneBack(); } });
  $("btn-phone-pip")?.addEventListener("click", () => { if (state.player.active) togglePip(true); });
  $("btn-phone-exit")?.addEventListener("click", () => invoke("app_exit").catch(() => {}));
  const stepSysVol = (delta) => {
    invoke("system_volume_step", { delta }).then((pct) => {
      if (typeof pct === "number") toast(`Volume ${pct}%`);
    }).catch(() => {});
  };
  $("btn-sys-vol-up")?.addEventListener("click", () => stepSysVol(1));
  $("btn-sys-vol-down")?.addEventListener("click", () => stepSysVol(-1));
  installAndroidInertiaScroll();

  $("brand-lockup").addEventListener("click", () => { state.tab = "home"; state.detailStack = []; renderCurrentView(); });
  $("btn-account-chip").addEventListener("click", (e) => { e.stopPropagation(); toggleAccountDropdown(); });
  document.addEventListener("click", (e) => {
    if (!$("account-dropdown").classList.contains("hidden") && !e.target.closest(".account-menu-wrap")) {
      toggleAccountDropdown(false);
    }
    document.querySelectorAll(".sort-menu:not(.hidden)").forEach((m) => {
      if (!e.target.closest(".sort-wrap") && !e.target.closest(".detail-action-wrap")) m.classList.add("hidden");
    });
  });

  // Player controls
  $("btn-player-minimize").addEventListener("click", () => minimizePlayer(true));
  $("btn-player-close").addEventListener("click", closePlayer);
  $("btn-player-play").addEventListener("click", () => invoke("mpv_toggle_pause").catch(() => {}));
  $("btn-player-rw").addEventListener("click", () => invoke("mpv_seek_relative", { deltaSeconds: -10 }).catch(() => {}));
  $("btn-player-ff").addEventListener("click", () => invoke("mpv_seek_relative", { deltaSeconds: 10 }).catch(() => {}));
  const jumpAdjacent = (dir) => {
    const p = state.player;
    const seasonEps = p.episode ? (p.title?.episodes || []).filter((e) => e.season === p.episode.season) : [];
    const cachedGroups = p.episode ? getCachedSeasonGroups(p.title.imdbId, p.episode.season, seasonEps) : [];
    const target = dir > 0
      ? resolveNextEpisode(p.title?.episodes || [], p.episode, p.coverage, cachedGroups)
      : resolvePrevEpisode(p.title?.episodes || [], p.episode, p.coverage, cachedGroups);
    if (target) startPlayback(p.title, target);
  };
  $("btn-player-next").addEventListener("click", () => jumpAdjacent(1));
  $("btn-player-prev").addEventListener("click", () => jumpAdjacent(-1));
  $("btn-player-mute").addEventListener("click", () => invoke("mpv_set_mute", { muted: !state.player.mpv.muted }).catch(() => {}));
  $("volume-slider").addEventListener("input", (e) => invoke("mpv_set_volume", { volume: Number(e.target.value) }).catch(() => {}));
  const skipOr85 = () => {
    const p = state.player;
    const seg = (p.segments || []).find((x) => p.mpv.position >= x.start && p.mpv.position < x.end);
    if (seg) invoke("mpv_seek", { seconds: clampSegmentEnd(seg, p.mpv.duration) }).catch(() => {});
    else invoke("mpv_seek_relative", { deltaSeconds: 85 }).catch(() => {});
  };
  $("btn-player-skip85")?.addEventListener("click", () => invoke("mpv_seek_relative", { deltaSeconds: 85 }).catch(() => {}));
  $("btn-player-opts").addEventListener("click", () => openPlayerSheet("speed"));
  const speeds = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
  const stepSpeed = (delta) => {
    const cur = state.player.mpv.speed || 1.0;
    const idx = Math.max(0, speeds.findIndex((s) => Math.abs(s - cur) < 0.05));
    const next = speeds[(idx + delta + speeds.length) % speeds.length];
    state.settings.defaultSpeed = next;
    saveStore("settings", state.settings);
    state.player.mpv.speed = next;
    invoke("mpv_set_speed", { speed: next }).catch(() => {});
    toast(`Speed ${next}×`);
  };
  $("btn-player-drawer").addEventListener("click", () => {
    state.player.drawerOpen = !state.player.drawerOpen;
    updateWatchOverlayUI();
    setTimeout(() => syncMpvRect(true), 30);
  });
  $("btn-player-clip").addEventListener("click", () => openClipStudioModal());
  $("btn-player-pip").addEventListener("click", () => togglePip());
  $("btn-player-fullscreen").addEventListener("click", () => { if (state.player.pip) togglePip(false).then(() => toggleFullscreen(true)); else toggleFullscreen(); });
  $("btn-video-retry").addEventListener("click", () => {
    if (state.player.sources.length) openSourceAtIndex(state.player.sourceIdx);
    else if (state.player.title) startPlayback(state.player.title, state.player.episode);
  });
  $("btn-video-pick-source").addEventListener("click", () => openPlayerSheet("sources"));
  $("btn-video-exit-fs")?.addEventListener("click", () => toggleFullscreen(false));
  $("video-status-layer")?.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    if (state.player.fullscreen) toggleFullscreen(false);
  });
  $("time-combined").addEventListener("click", () => {
    state.player.showRemaining = !state.player.showRemaining;
    const s = state.player.mpv;
    const rightTime = state.player.showRemaining && s.duration > 0
      ? `-${fmtTime(Math.max(0, s.duration - s.position))}`
      : fmtTime(s.duration);
    $("time-combined").textContent = `${fmtTime(s.position)} / ${rightTime}`;
  });

  // Seekbar interaction + local preview scrub on drag + clamped hover bubble
  const track = $("seekbar-track");
  const preview = $("seekbar-preview");
  const fracFromEvent = (e) => {
    const r = track.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
  };
  const applyLocalScrubUI = (frac) => {
    const dur = state.player.mpv.duration || 0;
    const sec = frac * dur;
    $("seekbar-progress").style.width = `${frac * 100}%`;
    $("seekbar-thumb").style.left = `${frac * 100}%`;
    preview.textContent = fmtTime(sec);
    preview.style.left = `${Math.max(4, Math.min(96, frac * 100))}%`;
    const tc = $("time-combined");
    if (tc) {
      const rightTime = state.player.showRemaining && dur > 0 ? `-${fmtTime(Math.max(0, dur - sec))}` : fmtTime(dur);
      tc.textContent = `${fmtTime(sec)} / ${rightTime}`;
    }
  };
  track.addEventListener("mousemove", (e) => {
    if (!state.player.mpv.duration) return;
    const frac = fracFromEvent(e);
    preview.textContent = fmtTime(frac * state.player.mpv.duration);
    preview.style.left = `${Math.max(4, Math.min(96, frac * 100))}%`;
    preview.classList.remove("hidden");
  });
  track.addEventListener("mouseleave", () => { if (!state.player.scrubbing) preview.classList.add("hidden"); });
  track.addEventListener("mousedown", (e) => {
    const dur = state.player.mpv.duration || 0;
    if (!dur) return;
    state.player.scrubbing = true;
    track.classList.add("scrubbing");
    preview.classList.remove("hidden");
    let lastFrac = fracFromEvent(e);
    applyLocalScrubUI(lastFrac);
    const onMove = (ev) => {
      lastFrac = fracFromEvent(ev);
      applyLocalScrubUI(lastFrac);
    };
    const onUp = (ev) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      state.player.scrubbing = false;
      track.classList.remove("scrubbing");
      preview.classList.add("hidden");
      const finalFrac = fracFromEvent(ev);
      invoke("mpv_seek", { seconds: finalFrac * dur }).catch(() => {});
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  $("watch-overlay").addEventListener("mousemove", () => { if (state.player.fullscreen) pulseFullscreenDeck(); });

  $("mini-expand-area").addEventListener("click", () => minimizePlayer(false));
  $("mini-play-btn").addEventListener("click", () => invoke("mpv_toggle_pause").catch(() => {}));
  $("mini-close-btn").addEventListener("click", closePlayer);

  const handleMediaAction = (act) => {
    if (!state.player.active) return;
    if (act === "play-pause" || act === "toggle-pause") {
      if (state.player.clip) toggleClipStudioPreview();
      else invoke("mpv_toggle_pause").catch(() => {});
      if (state.player.fullscreen) pulseFullscreenDeck();
      return;
    }
    if (act === "play") { invoke("mpv_set_pause", { paused: false }).catch(() => {}); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "pause") { invoke("mpv_set_pause", { paused: true }).catch(() => {}); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "stop") { closePlayer(); return; }
    if (act === "next") { clearNextCountdown(); jumpAdjacent(1); return; }
    if (act === "prev") { jumpAdjacent(-1); return; }
    if (act === "seek-back") { invoke("mpv_seek_relative", { deltaSeconds: -10 }).catch(() => {}); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "seek-fwd") { invoke("mpv_seek_relative", { deltaSeconds: 10 }).catch(() => {}); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "skip") { skipOr85(); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "back") { handlePhoneBack(); return; }
  };

  let videoClickTimer = null;
  await listen("mpv:state", (ev) => handleMpvStateUpdate(ev.payload));
  await listen("mpv:media-key", (ev) => handleMediaAction(ev.payload));
  await listen("mpv:video-click", () => {
    if (!$("player-sheet-root").classList.contains("hidden")) {
      closePlayerSheet();
      return;
    }
    if (videoClickTimer) { clearTimeout(videoClickTimer); videoClickTimer = null; }
    videoClickTimer = setTimeout(() => {
      videoClickTimer = null;
      if (state.player.clip) { toggleClipStudioPreview(); return; }
      if (state.player.pip) {
        invoke("mpv_toggle_pause").catch(() => {});
      } else if (state.player.minimized) minimizePlayer(false);
      else {
        invoke("mpv_toggle_pause").catch(() => {});
        if (state.player.fullscreen) pulseFullscreenDeck();
      }
    }, 220);
  });
  await listen("mpv:video-dblclick", () => {
    if (videoClickTimer) { clearTimeout(videoClickTimer); videoClickTimer = null; }
    if (state.player.clip) return;
    if (state.player.pip) togglePip(false);
    else if (!state.player.minimized) toggleFullscreen();
  });
  await listen("mpv:pip-closed", () => { if (state.player.pip) togglePip(false); });
  await listen("mpv:video-wheel", (ev) => {
    const delta = Number(ev.payload || 0);
    const next = Math.max(0, Math.min(150, (state.player.mpv.volume || 100) + delta));
    $("volume-slider").value = String(Math.round(next));
    invoke("mpv_set_volume", { volume: next }).catch(() => {});
  });
  await listen("mpv:video-mousemove", () => {
    if (state.player.fullscreen) pulseFullscreenDeck();
  });
  await listen("mpv:pip-hover", () => {
    if (state.player.active && state.player.pip) setPipHudVisible(true);
  });
  await listen("mpv:pip-leave", () => {
    if (state.player.active && state.player.pip) setPipHudVisible(false);
  });
  await listen("mpv:video-key", (ev) => {
    const act = ev.payload;
    if (!state.player.active) return;
    if (act === "escape" || act === "back") { handlePhoneBack(); return; }
    if (state.player.clip) {
      if (act === "toggle-pause") toggleClipStudioPreview();
      return;
    }
    if (act === "toggle-pause") { invoke("mpv_toggle_pause").catch(() => {}); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "toggle-fs") { if (state.player.pip) togglePip(false); else if (!state.player.minimized) toggleFullscreen(); return; }
    if (act === "seek-back") { invoke("mpv_seek_relative", { deltaSeconds: -10 }).catch(() => {}); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "seek-fwd") { invoke("mpv_seek_relative", { deltaSeconds: 10 }).catch(() => {}); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "vol-up") { const v = Math.min(150, (state.player.mpv.volume || 100) + 5); $("volume-slider").value = String(Math.round(v)); invoke("mpv_set_volume", { volume: v }).catch(() => {}); return; }
    if (act === "vol-down") { const v = Math.max(0, (state.player.mpv.volume || 100) - 5); $("volume-slider").value = String(Math.round(v)); invoke("mpv_set_volume", { volume: v }).catch(() => {}); return; }
    if (act === "mute") { invoke("mpv_set_mute", { muted: !state.player.mpv.muted }).catch(() => {}); return; }
    if (act === "skip") { skipOr85(); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "subs") { openPlayerSheet("subs"); return; }
    if (act === "next") { clearNextCountdown(); jumpAdjacent(1); return; }
    if (act === "prev") { jumpAdjacent(-1); return; }
    if (act === "speed-up") { stepSpeed(1); return; }
    if (act === "speed-down") { stepSpeed(-1); return; }
    if (typeof act === "string" && act.startsWith("seek-pct:") && state.player.mpv.duration > 0) {
      const n = parseInt(act.slice(9), 10);
      if (n >= 0 && n <= 9) invoke("mpv_seek", { seconds: (n / 10) * state.player.mpv.duration }).catch(() => {});
    }
  });
  await listen("pip:action", (ev) => {
    const { type, value } = ev.payload || {};
    if (!state.player.active) return;
    if (type === "hud-ready") { emitPipHudState(); return; }
    if (type === "hide-hud") { setPipHudVisible(false); return; }
    if (type === "toggle-pause") { invoke("mpv_toggle_pause").catch(() => {}); return; }
    if (type === "media-play") { invoke("mpv_set_pause", { paused: false }).catch(() => {}); return; }
    if (type === "media-pause") { invoke("mpv_set_pause", { paused: true }).catch(() => {}); return; }
    if (type === "next") { clearNextCountdown(); jumpAdjacent(1); return; }
    if (type === "prev") { jumpAdjacent(-1); return; }
    if (type === "seek" && typeof value === "number") { invoke("mpv_seek", { seconds: value }).catch(() => {}); return; }
    if (type === "seek-rel" && typeof value === "number") { invoke("mpv_seek_relative", { deltaSeconds: value }).catch(() => {}); return; }
    if (type === "seek-pct" && typeof value === "number" && state.player.mpv.duration > 0) { invoke("mpv_seek", { seconds: value * state.player.mpv.duration }).catch(() => {}); return; }
    if (type === "mute") { invoke("mpv_set_mute", { muted: !state.player.mpv.muted }).catch(() => {}); return; }
    if (type === "volume-delta" && typeof value === "number") {
      const next = Math.max(0, Math.min(150, (state.player.mpv.volume || 100) + value));
      $("volume-slider").value = String(Math.round(next));
      invoke("mpv_set_volume", { volume: next }).catch(() => {});
      return;
    }
    if (type === "restore-app") { togglePip(false); return; }
    if (type === "close-video") { closePlayer(); return; }
  });
  await listen("fs:action", (ev) => {
    const { type, value } = ev.payload || {};
    if (!state.player.active) return;
    if (type === "hud-ready") { emitFsHudState(); return; }
    if (type === "keep-alive") { if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (type === "hide-hud") { if (state.player.mpv?.ready) setFsHudVisible(false); return; }
    if (type === "toggle-pause") { invoke("mpv_toggle_pause").catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "media-play") { invoke("mpv_set_pause", { paused: false }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "media-pause") { invoke("mpv_set_pause", { paused: true }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "seek" && typeof value === "number") { invoke("mpv_seek", { seconds: value }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "seek-rel" && typeof value === "number") { invoke("mpv_seek_relative", { deltaSeconds: value }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "seek-pct" && typeof value === "number" && state.player.mpv.duration > 0) { invoke("mpv_seek", { seconds: value * state.player.mpv.duration }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "prev") { jumpAdjacent(-1); return; }
    if (type === "next") { clearNextCountdown(); jumpAdjacent(1); return; }
    if (type === "mute") { invoke("mpv_set_mute", { muted: !state.player.mpv.muted }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "volume" && typeof value === "number") { $("volume-slider").value = String(Math.round(value)); invoke("mpv_set_volume", { volume: value }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "volume-delta" && typeof value === "number") {
      const next = Math.max(0, Math.min(150, (state.player.mpv.volume || 100) + value));
      $("volume-slider").value = String(Math.round(next));
      invoke("mpv_set_volume", { volume: next }).catch(() => {});
      pulseFullscreenDeck();
      return;
    }
    if (type === "speed-delta" && typeof value === "number") { stepSpeed(value); pulseFullscreenDeck(); return; }
    if (type === "skip-seg") {
      const seg = (state.player.segments || []).find((x) => state.player.mpv.position >= x.start && state.player.mpv.position < x.end);
      if (seg) invoke("mpv_seek", { seconds: clampSegmentEnd(seg, state.player.mpv.duration) }).catch(() => {});
      return;
    }
    if (type === "skip-or-85") { skipOr85(); pulseFullscreenDeck(); return; }
    if (type === "subs") { openPlayerSheet("subs"); return; }
    if (type === "download-instead") { promoteActiveStreamToDownload(); return; }
    if (type === "play-offline") { switchToSlowOfflineCopy(); return; }
    if (type === "pick-source") { openPlayerSheet("sources"); return; }
    if (type === "dismiss-slow") {
      state.player.slowBuffer.dismissed = true;
      renderSlowBufferBar();
      emitFsHudState();
      return;
    }
    if (type === "exit-fs") { toggleFullscreen(false); return; }
    if (type === "exit-app") { invoke("app_exit").catch(() => {}); return; }
    if (type === "sys-vol" && typeof value === "number") {
      invoke("system_volume_step", { delta: value }).then((pct) => {
        if (typeof pct === "number") emit("fs:sys-vol", pct).catch(() => {});
      }).catch(() => {});
      pulseFullscreenDeck();
      return;
    }
    if (type === "pip") { togglePip(true); return; }
    if (type === "settings") { openPlayerSheet("speed"); return; }
    if (type === "clip") { openClipStudioModal(); return; }
  });

  const ro = new ResizeObserver(() => syncMpvRect());
  ro.observe($("video-slot"));
  ro.observe($("mini-video-slot"));
  window.addEventListener("resize", () => syncMpvRect(true));

  window.addEventListener("keydown", (e) => {
    // Hardware media keys work everywhere (even in miniplayer or search inputs!)
    if (e.key === "MediaPlayPause") { e.preventDefault(); handleMediaAction("play-pause"); return; }
    if (e.key === "MediaPlay") { e.preventDefault(); handleMediaAction("play"); return; }
    if (e.key === "MediaPause") { e.preventDefault(); handleMediaAction("pause"); return; }
    if (e.key === "MediaStop") { e.preventDefault(); handleMediaAction("stop"); return; }
    if (e.key === "MediaTrackNext") { e.preventDefault(); handleMediaAction("next"); return; }
    if (e.key === "MediaTrackPrevious") { e.preventDefault(); handleMediaAction("prev"); return; }

    const inInput = document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
    const modalOpen = !$("modal-root").classList.contains("hidden");
    const clipOpen = Boolean(state.player.clip);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      if (clipOpen || modalOpen) return;
      e.preventDefault();
      state.tab = "search";
      state.detailStack = [];
      if (state.player.active && !state.player.minimized) minimizePlayer(true);
      renderCurrentView({ focusSearch: true });
      return;
    }
    if (e.altKey && e.key === "ArrowLeft") {
      if (clipOpen || modalOpen) return;
      e.preventDefault();
      navigateBack();
      return;
    }
    if (inInput) return;
    if (e.key === "Escape") {
      handlePhoneBack();
      return;
    }
    if (modalOpen) return;
    if (!state.player.active || state.player.minimized) return;
    const k = e.key.toLowerCase();
    if (clipOpen) {
      if (e.key === " " || k === "k") { e.preventDefault(); toggleClipStudioPreview(); }
      return;
    }
    if (e.key === " " || k === "k") { e.preventDefault(); invoke("mpv_toggle_pause").catch(() => {}); if (state.player.fullscreen) pulseFullscreenDeck(); }
    else if (e.key === "ArrowLeft" || k === "j") { e.preventDefault(); invoke("mpv_seek_relative", { deltaSeconds: -10 }).catch(() => {}); }
    else if (e.key === "ArrowRight" || k === "l") { e.preventDefault(); invoke("mpv_seek_relative", { deltaSeconds: 10 }).catch(() => {}); }
    else if (e.key === "ArrowUp") { e.preventDefault(); const v = Math.min(150, (state.player.mpv.volume || 100) + 5); $("volume-slider").value = String(Math.round(v)); invoke("mpv_set_volume", { volume: v }).catch(() => {}); }
    else if (e.key === "ArrowDown") { e.preventDefault(); const v = Math.max(0, (state.player.mpv.volume || 100) - 5); $("volume-slider").value = String(Math.round(v)); invoke("mpv_set_volume", { volume: v }).catch(() => {}); }
    else if (k === "m") { invoke("mpv_set_mute", { muted: !state.player.mpv.muted }).catch(() => {}); }
    else if (k === "f") { toggleFullscreen(); }
    else if (k === "n") { clearNextCountdown(); jumpAdjacent(1); }
    else if (k === "p") { jumpAdjacent(-1); }
    else if (k === "s") { skipOr85(); if (state.player.fullscreen) pulseFullscreenDeck(); }
    else if (k === "c") { openPlayerSheet("subs"); }
    else if (e.key === "]") { stepSpeed(1); }
    else if (e.key === "[") { stepSpeed(-1); }
    else if (e.key >= "0" && e.key <= "9" && state.player.mpv.duration > 0) {
      invoke("mpv_seek", { seconds: (parseInt(e.key, 10) / 10) * state.player.mpv.duration }).catch(() => {});
    }
  });

  renderCurrentView();
  runStartupNotices();
}

init();
