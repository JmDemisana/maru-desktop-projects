import {
  ANILIST_CLIENT_ID,
  ANILIST_REDIRECT_URI,
  exchangeAniListCode,
  AniListError,
  fetchCuratedHomeShelves,
  fetchBrowsePage,
  fetchRecommendationsForSeeds,
  fetchSimulcastCalendar,
  searchAniList,
  browseHentaiSuggestions,
  searchAniListUsers,
  fetchAnimeDetails,
  fetchStaffWorks,
  fetchAniListViewer,
  fetchUserAnimeLists,
  saveAniListEntry,
  deleteAniListEntry,
  fetchSocialActivities,
  fetchActivityReplies,
  postTextActivity,
  postActivityReply,
  deleteActivity,
  toggleActivityLike,
  toggleReplyLike,
  fetchUserProfile,
  fetchUserFollowList,
  toggleFollowUser,
  uploadImageToCatbox,
  fetchAnimeMappingAndEpisodes,
  findAnimeSources,
  findAnimeSubtitles,
  findAniSkipSegments,
  deriveAnimeAdvisory,
  formatSeasonLabel,
  streamQuality,
  streamSeeds,
  streamIsDub,
  streamAudioLabel,
  streamMagnet,
  runAnimeDiagnostics,
  hydrateKnownDubIds,
  recordKnownDub,
  setDubUpdateHandlers,
  invalidateUserListsDiskCache,
  invalidateDetailDiskCache,
  fetchDubSchedule,
  getDubScheduleInfo,
  fetchRemoteNotice,
} from "./api.js";

const APP_WHATS_NEW = {
  version: "1.1.0",
  headline: "Desktop Parity & Media Engine Overhaul",
  notes: [
    "Added native Windows media controls (SMTC) so earbuds, headsets, and media keys always play, pause, and skip tracks.",
    "Upgraded downloads with a real Pause/Resume/Cancel queue, automatic resume when your internet reconnects, and live progress without screen flicker.",
    "Added slow-buffering detection with a clean below-controls Download Instead option that upgrades your active stream into an offline file.",
    "Added dual Sub and Dub release countdowns, undubbed episode prompts, and improved adult anime direct streaming fallbacks.",
    "Polished theater scrubbing, persistent progress bar, +85s skip controls, 0.5x speed, and smooth 60/144Hz scrolling.",
  ],
};

const invoke = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);
const listen = (ev, cb) => window.__TAURI__.event.listen(ev, cb);
const emit = (ev, payload) => window.__TAURI__.event.emit(ev, payload);

const HOME_FILTERS = [
  "All", "TV Series", "Movies", "Simulcasts", "Top Rated",
  "Action", "Romance", "Slice of Life", "Fantasy", "Comedy", "Sci-Fi", "Music & Idols",
];

const SEARCH_BROWSE_CHIPS = [
  { id: "for_you", label: "For You" },
  { id: "calendar", label: "Simulcast Calendar" },
  { id: "trending", label: "Trending Now", spec: { sort: "TRENDING_DESC" } },
  { id: "romance", label: "Romance & CGDCT", spec: { genre: "Romance", sort: "SCORE_DESC" } },
  { id: "music", label: "Music & Idols", spec: { genre: "Music", sort: "POPULARITY_DESC" } },
  { id: "sol", label: "Slice of Life", spec: { genre: "Slice of Life", sort: "SCORE_DESC" } },
  { id: "action", label: "Action & Shounen", spec: { genre: "Action", sort: "POPULARITY_DESC" } },
  { id: "scifi", label: "Sci-Fi & Cyberpunk", spec: { genre: "Sci-Fi", sort: "SCORE_DESC" } },
  { id: "fantasy", label: "Fantasy", spec: { genre: "Fantasy", sort: "POPULARITY_DESC" } },
  { id: "comedy", label: "Comedy", spec: { genre: "Comedy", sort: "SCORE_DESC" } },
];

const DEFAULT_LIST_TABS = [
  { id: "CURRENT", label: "Watching" },
  { id: "PLANNING", label: "Planning" },
  { id: "COMPLETED", label: "Completed" },
  { id: "PAUSED", label: "Paused" },
  { id: "DROPPED", label: "Dropped" },
];

const EDITOR_STATUSES = [
  { id: "CURRENT", label: "Watching" },
  { id: "PLANNING", label: "Planning" },
  { id: "COMPLETED", label: "Completed" },
  { id: "PAUSED", label: "Paused" },
  { id: "DROPPED", label: "Dropped" },
  { id: "REPEATING", label: "Rewatching" },
];

const SORT_OPTIONS = [
  { id: "recent_added", label: "Recently Added" },
  { id: "recent_released", label: "Recently Released" },
  { id: "rating_released", label: "Rating, Then Released" },
  { id: "rating_added", label: "Rating, Then Added" },
  { id: "rating_alpha", label: "Rating, Then A-Z" },
  { id: "alpha", label: "Alphabetical (A-Z)" },
];

const SUB_SIZES = [
  { label: "Small", scale: 0.8 },
  { label: "Normal", scale: 1.0 },
  { label: "Large", scale: 1.25 },
  { label: "XL", scale: 1.5 },
];

const state = {
  tab: "home",
  detailStack: [],
  homeFilter: "All",
  homeCache: new Map(), // filter -> { ts, shelves }
  heroIndex: 0,
  heroTimer: null,
  listSubTab: "__downloads__",
  listSort: "recent_added",
  socialScope: "following",
  socialType: "ALL",
  socialPage: 1,
  socialItems: [],
  socialHasMore: false,
  searchMode: "ANIME", // ANIME | USERS
  searchDubOnly: false,
  searchBrowseChip: "for_you",
  searchBrowseCache: new Map(),
  searchQuery: "",
  searchResults: [],
  searchUsers: [],
  searchError: null,
  searchRetryCountdown: 0,
  searchRetryTimer: null,
  searching: false,
  hentaiTapCount: 0,
  hentaiTapTs: 0,

  anilistAccounts: [], // [{ id, token, user }]
  activeAniListId: null,
  userLists: null, // array of { id, name, status, isCustomList, isSplitCompletedList, items }
  localSaved: {},  // id -> { anime, status, progress, score, updatedAt }
  progress: {},    // `${animeId}/e${epNum}` -> { animeId, epNum, position, duration, completed, updatedAt, anime }
  vaultMeta: {},   // `al${id}` -> { anime, mapping }
  sourceMemory: {},// `${id}:${dub}` -> { infoHash, quality }
  settings: {
    preferredQuality: "1080p",
    preferDub: false,
    autoFallbackSub: false,
    defaultSpeed: 1.0,
    reportProgress: true,
    rememberPosition: true,
    completionPct: 80,
    autoplay: true,
    autoSkipOp: false,
    persistentProgress: true,
    subScale: 1.0,
    subBlackFill: true,
    videoFit: "fit",
    confirmDeleteDownloads: true,
    hideNsfw: true,
    doNotTrackNsfw: false,
  },
  downloads: [],
  dubSchedule: [],
  lastSeenVersion: null,
  dismissedNotices: [],
  appVersion: "1.0.0",

  player: {
    active: false,
    minimized: false,
    fullscreen: false,
    drawerOpen: true,
    drawerOverviewExpanded: false,
    showRemaining: false,
    scrubbing: false,
    anime: null,
    mapping: null,
    episode: null,
    offlinePath: null,
    sources: [],
    selectedSource: null,
    sourceIdx: 0,
    attemptedIndices: new Set(),
    torrentId: null,
    segments: [],
    segmentsRenderedForDur: 0,
    lastActiveSegKey: null,
    extSubs: [],
    activeExtSubUrl: null,
    nextCountdown: null,
    nextTimer: null,
    upNextDismissed: false,
    advisoryTimer: null,
    fsHideTimer: null,
    loadingText: "",
    loadingSub: "",
    prebufferPct: 0,
    errorText: null,
    loadStartedAt: 0,
    stallStartedAt: 0,
    stallTimestamps: [],
    lastStreamStats: null,
    slowBufferActive: false,
    slowBufferDismissed: false,
    promotedDownloadKey: null,
    tempSubMode: false,
    lastContextKey: "",
    lastSmtcStatus: "",
    mpv: {
      ready: false, position: 0, duration: 0, buffered: 0, paused: false,
      buffering: false, eof: false, volume: 100, muted: false, speed: 1.0,
      audioTracks: [], subTracks: [],
    },
    statsInterval: null,
  },
};

const $ = (id) => document.getElementById(id);

const ICONS = {
  play: `<path d="M8 5v14l11-7z"/>`,
  pause: `<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>`,
  add: `<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>`,
  addCircleOutline: `<path d="M13 7h-2v4H7v2h4v4h2v-4h4v-2h-4V7zm-1-5C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/>`,
  check: `<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>`,
  checkCircle: `<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>`,
  bookmark: `<path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z"/>`,
  bookmarkBorder: `<path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2zm0 15-5-2.18L7 18V5h10v13z"/>`,
  download: `<path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>`,
  downloadDone: `<path d="M5 18h14v2H5v-2zm4.6-2.7L5 10.7l2-1.9 2.6 2.6L17 4l2 2-9.4 9.3z"/>`,
  cloudDownload: `<path d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/>`,
  star: `<path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/>`,
  shuffle: `<path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/>`,
  recordVoiceOver: `<path d="M9 13c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4zm7.76-9.64-1.68 1.69c.84 1.18.84 2.71 0 3.89l1.68 1.69c2.02-2.02 2.02-5.07 0-7.27zM20.07 2l-1.63 1.63c2.77 3.02 2.77 7.56 0 10.74L20.07 16c3.9-3.89 3.91-9.95 0-14z"/>`,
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
  visibility: `<path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/>`,
  visibilityOff: `<path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46A11.804 11.804 0 0 0 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78 3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/>`,
  deleteOutline: `<path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM8 9h8v10H8V9zm7.5-5-1-1h-5l-1 1H5v2h14V4z"/>`,
  search: `<path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>`,
  skipNext: `<path d="m6 18 8.5-6L6 6v12zM16 6v12h2V6h-2z"/>`,
  graphicEq: `<path d="M7 18h2V6H7v12zm4 4h2V2h-2v20zm-8-8h2v-4H3v4zm12 4h2V6h-2v12zm4-8v4h2v-4h-2z"/>`,
  heart: `<path d="m12 21.35-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>`,
  heartOutline: `<path d="M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"/>`,
  chatOutline: `<path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/>`,
  edit: `<path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>`,
  photo: `<path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"/>`,
  send: `<path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/>`,
  textFields: `<path d="M2.5 4v3h5v12h3V7h5V4h-13zm19 5h-9v3h3v7h3v-7h3V9z"/>`,
  videoLibrary: `<path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z"/>`,
  info: `<path d="M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/>`,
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

function renderSwitch(id, checked, disabled = false) {
  return `<label class="nami-switch"><input id="${id}" type="checkbox" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} /><span class="nami-switch-track"></span></label>`;
}

function getLibrarySeedIds() {
  // Exact 1:1 match with Android MainActivity.kt:520 (prioritize Watching list first, take 12!)
  const watchingIds = [];
  const fallbackIds = [];
  for (const b of state.userLists || []) {
    if (b.status === "CURRENT" || b.status === "REPEATING") {
      for (const a of b.items.slice(0, 12)) watchingIds.push(a.id);
    } else if (b.status === "COMPLETED" || b.status === "PLANNING") {
      for (const a of b.items.slice(0, 8)) fallbackIds.push(a.id);
    }
  }
  for (const x of Object.values(state.localSaved)) {
    if (!x?.anime?.id) continue;
    if (x.status === "CURRENT" || x.status === "REPEATING") watchingIds.push(x.anime.id);
    else fallbackIds.push(x.anime.id);
  }
  for (const p of Object.values(state.progress)) {
    if (p?.animeId) fallbackIds.push(p.animeId);
  }
  const primary = [...new Set(watchingIds.filter(Boolean))];
  if (primary.length) return primary.slice(0, 12);
  return [...new Set(fallbackIds.filter(Boolean))].slice(0, 12);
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

function fmtRelative(epochSec) {
  const diff = Math.max(1, Math.floor(Date.now() / 1000 - epochSec));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function fmtCountdown(airingAt) {
  const diff = Math.max(0, airingAt - Math.floor(Date.now() / 1000));
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function toast(msg) {
  const root = $("toast-root");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function activeAniList() {
  if (!state.activeAniListId) return null;
  return state.anilistAccounts.find((a) => String(a.id) === String(state.activeAniListId)) || null;
}

function activeToken() { return activeAniList()?.token || null; }
function activeUser() { return activeAniList()?.user || null; }
function canShowNsfw() {
  const u = activeUser();
  return Boolean(u?.options?.displayAdultContent && !state.settings.hideNsfw);
}

function progressKey(animeId, epNum) { return `${animeId}/e${epNum}`; }
async function saveStore(key, value) { try { await invoke("store_set", { key, value }); } catch {} }

function getAnimeListEntry(animeId) {
  if (Array.isArray(state.userLists)) {
    for (const bucket of state.userLists) {
      const hit = bucket.items.find((a) => a.id === animeId);
      if (hit?.mediaListEntry) return hit.mediaListEntry;
    }
  }
  const loc = state.localSaved[animeId];
  return loc ? { status: loc.status, progress: loc.progress || 0, score: loc.score || 0 } : null;
}

function isAnimeCompleted(animeId) {
  const entry = getAnimeListEntry(animeId);
  return entry?.status === "COMPLETED";
}

let dlUiDebounceTimer = null;
function applyDownloadsSnapshot(list, immediate = false) {
  if (!Array.isArray(list)) return;
  state.downloads = list;
  const active = list.filter((d) => ["DOWNLOADING", "QUEUED", "WAITING_FOR_NETWORK"].includes(d.state)).length;
  const badge = $("rail-dl-badge");
  if (badge) {
    if (active > 0) {
      badge.textContent = String(active);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }
  const updateVisibleViews = () => {
    dlUiDebounceTimer = null;
    if (state.tab === "list" && state.listSubTab === "__downloads__" && state.detailStack.length === 0) {
      const host = $("downloads-tab-host");
      if (host) {
        const sc = $("view-container");
        const prevTop = sc ? sc.scrollTop : 0;
        renderDownloads(host);
        if (sc) sc.scrollTop = prevTop;
      }
    }
    const topDetail = state.detailStack[state.detailStack.length - 1];
    if (topDetail?.type === "anime" && typeof topDetail._syncDownloadRows === "function") {
      topDetail._syncDownloadRows();
    }
    if (state.player.active) {
      updateSlowBufferUI();
      if (state.player.fullscreen && state.player.fsHudVisible) emitFsHudState();
    }
  };
  if (immediate) {
    if (dlUiDebounceTimer) clearTimeout(dlUiDebounceTimer);
    updateVisibleViews();
  } else if (!dlUiDebounceTimer) {
    dlUiDebounceTimer = setTimeout(updateVisibleViews, 260);
  }
}

async function refreshDownloads(immediate = false) {
  try {
    const list = await invoke("vault_list_downloads");
    applyDownloadsSnapshot(list, immediate);
  } catch {}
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
  const lbOpen = !$("lightbox-root").classList.contains("hidden");
  const dropOpen = !$("account-dropdown").classList.contains("hidden");
  if (!p.active || modalOpen || lbOpen || dropOpen) {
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
// Left NavigationRail, TopAppBar & Multi-Account AniList Switcher (1:1 Android)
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

  const acc = activeAniList();
  const hasSaved = state.anilistAccounts.length > 0;
  const showAccChip = hasSaved || state.tab === "home";
  $("account-menu-wrap").classList.toggle("hidden", !showAccChip);
  const chip = $("btn-account-chip");
  chip.classList.toggle("connected", !!acc);
  const avSlot = $("account-avatar-slot");
  if (acc?.user?.avatar?.medium) {
    avSlot.innerHTML = `<img src="${esc(acc.user.avatar.medium)}" alt="" />`;
  } else {
    avSlot.innerHTML = svgIcon("personOutline", hasSaved ? 18 : 16);
  }
  $("account-chip-label").textContent = acc?.user?.name || (hasSaved ? "Guest" : "Sign In");
  $("account-chev").classList.toggle("hidden", state.anilistAccounts.length <= 1);
}

function updateTopbar() {
  const showChrome = state.detailStack.length === 0 && !(state.player.active && !state.player.minimized);
  $("topbar").classList.toggle("hidden", !showChrome);
  if (!showChrome) return;
  $("brand-lockup").classList.toggle("hidden", state.tab !== "home");
  const pageTitle = $("page-title");
  if (state.tab !== "home") {
    const names = { list: "My Lists", search: "Search", social: "Social", settings: "Account" };
    pageTitle.textContent = names[state.tab] || "";
    pageTitle.classList.remove("hidden");
  } else {
    pageTitle.classList.add("hidden");
  }
}

function toggleAccountDropdown(force) {
  const dd = $("account-dropdown");
  if (state.anilistAccounts.length === 0 && force !== false) {
    openAniListAuthModal();
    return;
  }
  const open = typeof force === "boolean" ? force : dd.classList.contains("hidden");
  if (!open) { dd.classList.add("hidden"); syncMpvRect(true); return; }
  const active = activeAniList();
  dd.innerHTML = `
    ${state.anilistAccounts.map((acc) => `
      <button class="acc-drop-item ${String(acc.id) === String(active?.id) ? "active" : ""}" data-sw-al="${esc(acc.id)}">
        <span>@${esc(acc.user?.name || "AniList")}${String(acc.id) === String(active?.id) ? " (Active)" : ""}</span>
      </button>
    `).join("")}
    <div class="acc-drop-div"></div>
    <button class="acc-drop-item" data-al-act="add" style="color:var(--accent);font-weight:700"><span>+ Add AniList Account</span></button>
    ${active ? `<button class="acc-drop-item" data-al-act="guest" style="color:var(--muted)"><span>Switch to Guest Mode</span></button>` : ""}
  `;
  dd.classList.remove("hidden");
  dd.querySelectorAll("[data-sw-al]").forEach((b) => b.addEventListener("click", async () => {
    state.activeAniListId = b.dataset.swAl;
    state.userLists = null;
    await saveStore("activeAniListId", state.activeAniListId);
    toggleAccountDropdown(false);
    updateRailUI();
    ensureUserListsLoaded();
    renderCurrentView();
    toast(`Switched to @${activeUser()?.name || "AniList"}`);
  }));
  dd.querySelectorAll("[data-al-act]").forEach((b) => b.addEventListener("click", async () => {
    const act = b.dataset.alAct;
    toggleAccountDropdown(false);
    if (act === "add") openAniListAuthModal();
    else if (act === "guest") {
      state.activeAniListId = null;
      state.userLists = null;
      await saveStore("activeAniListId", null);
      updateRailUI();
      renderCurrentView();
      toast("Switched to Local Guest Mode.");
    }
  }));
  syncMpvRect(true);
}

let userListsInFlight = null;
async function ensureUserListsLoaded(force = false) {
  const acc = activeAniList();
  if (!acc?.token || !acc?.user?.id) return null;
  if (!force && Array.isArray(state.userLists)) return state.userLists;
  if (!force && userListsInFlight) return userListsInFlight;
  userListsInFlight = (async () => {
    try {
      state.userLists = await fetchUserAnimeLists(acc.user.id, acc.token, force);
      return state.userLists;
    } catch {
      return state.userLists;
    } finally {
      userListsInFlight = null;
    }
  })();
  return userListsInFlight;
}

// ============================================================================
// Clean Crunchyroll Poster Cards & Shelves (Exact Android MaruTheme.kt!)
// ============================================================================
function createAnimeCard(anime, opts = {}) {
  const card = document.createElement("div");
  card.className = "poster-card";

  const entry = anime.mediaListEntry || getAnimeListEntry(anime.id);
  const audioTag = anime.hasEnglishDub ? "Dub | Sub" : "Subtitled";
  const seasonTag = formatSeasonLabel(anime.season, anime.seasonYear);
  const userScore = entry?.score > 0
    ? (Number.isInteger(entry.score) ? `${entry.score}*` : `${Number(entry.score).toFixed(1)}*`)
    : null;
  const subText = opts.subtitleOverride != null
    ? opts.subtitleOverride
    : [audioTag, userScore, seasonTag].filter(Boolean).join(" | ");

  const isWatchingCard = opts.isWatching || opts.progressRatio > 0 || !!opts.nextLabel;
  const extProgBar = isWatchingCard
    ? `<div class="poster-ext-progress"><div style="width:${Math.min(100, Math.round((opts.progressRatio || 0) * 100))}%"></div></div>`
    : "";
  const watchedBadge = opts.watched ? `<div class="poster-badge-check" title="Watched">${svgIcon("check", 14)}</div>` : "";
  const nextPill = opts.nextLabel ? `<div class="poster-next-pill">${esc(opts.nextLabel)}</div>` : "";
  const cdPill = opts.countdownLabel ? `<div class="poster-countdown-pill">${esc(opts.countdownLabel)}</div>` : "";
  const trashBtn = opts.onBulkDelete ? `<button class="poster-hover-trash" title="Delete all downloads">${svgIcon("deleteOutline", 15)}</button>` : "";

  card.innerHTML = `
    <div class="poster-thumb">
      ${anime.poster ? `<img src="${esc(anime.poster)}" loading="lazy" alt="" />` : ""}
      ${isWatchingCard ? `<div class="poster-scrim"></div>` : ""}
      ${trashBtn}
      ${watchedBadge}
      ${nextPill}
      ${cdPill}
    </div>
    ${extProgBar}
    <div class="poster-name">${esc(anime.title)}</div>
    <div class="poster-sub ${anime.hasEnglishDub && opts.subtitleOverride == null ? "dub" : ""}" data-dub-id="${anime.id}">${esc(subText)}</div>
  `;

  if (opts.onBulkDelete) {
    card.querySelector(".poster-hover-trash").addEventListener("click", (e) => { e.stopPropagation(); opts.onBulkDelete(); });
    card.addEventListener("contextmenu", (e) => { e.preventDefault(); opts.onBulkDelete(); });
  }
  card.addEventListener("click", () => {
    if (opts.onClick) opts.onClick(anime);
    else openAnimeDetail(anime);
  });
  return card;
}

function createShelf(heading, items, onExplore = null, cardMapper = null) {
  const filtered = (items || []).filter((a) => canShowNsfw() || !a.isAdult);
  if (!filtered.length) return null;
  const sec = document.createElement("section");
  sec.className = "shelf";
  sec.innerHTML = `
    <div class="shelf-header">
      <h2 class="shelf-title">${esc(heading)}</h2>
      ${onExplore ? `<button class="shelf-link"><span>Explore All</span>${svgIcon("chevronRight", 16)}</button>` : ""}
    </div>
    <div class="shelf-wrap">
      <button class="shelf-arrow left" aria-label="Scroll left">${svgIcon("chevronLeft", 22)}</button>
      <div class="shelf-row"></div>
      <button class="shelf-arrow right" aria-label="Scroll right">${svgIcon("chevronRight", 22)}</button>
    </div>
  `;
  const row = sec.querySelector(".shelf-row");
  for (const a of filtered) {
    row.appendChild(cardMapper ? cardMapper(a) : createAnimeCard(a));
  }
  sec.querySelector(".shelf-arrow.left").addEventListener("click", () => row.scrollBy({ left: -660, behavior: "smooth" }));
  sec.querySelector(".shelf-arrow.right").addEventListener("click", () => row.scrollBy({ left: 660, behavior: "smooth" }));
  if (onExplore) sec.querySelector(".shelf-link").addEventListener("click", onExplore);
  return sec;
}

// ============================================================================
// Home Dashboard (Exact Android DashboardScreen: 18dp pills, Title-first Hero, Recs!)
// ============================================================================
function clearHeroTimer() {
  if (state.heroTimer) { clearInterval(state.heroTimer); state.heroTimer = null; }
}

function matchesHomeFilter(anime, filter) {
  if (filter === "All" || filter === "Top Rated") return true;
  if (filter === "TV Series") return anime.format === "TV" || anime.format === "TV_SHORT";
  if (filter === "Movies") return anime.format === "MOVIE";
  if (filter === "Simulcasts") return anime.status === "RELEASING";
  if (filter === "Music & Idols") return (anime.genres || []).includes("Music");
  return (anime.genres || []).some((g) => g.toLowerCase() === filter.toLowerCase());
}

async function renderHome(container, forceRefresh = false) {
  clearHeroTimer();
  container.innerHTML = "";
  const bar = document.createElement("div");
  bar.className = "chip-bar sticky-chip-bar";
  for (const f of HOME_FILTERS) {
    const b = document.createElement("button");
    b.className = `pill-chip ${state.homeFilter === f ? "active" : ""}`;
    b.textContent = f;
    b.addEventListener("click", () => { state.homeFilter = f; state.heroIndex = 0; renderHome(container); });
    bar.appendChild(b);
  }
  const surpriseBtn = document.createElement("button");
  surpriseBtn.className = "pill-chip";
  surpriseBtn.innerHTML = `<span style="color:var(--accent);display:inline-flex">${svgIcon("shuffle", 15)}</span><span>Surprise Me</span>`;
  bar.appendChild(surpriseBtn);
  container.appendChild(bar);

  const body = document.createElement("div");
  body.innerHTML = `
    <div class="shimmer shimmer-hero"></div>
    <div class="shimmer-row">${Array.from({ length: 8 }, () => `<div class="shimmer shimmer-poster"></div>`).join("")}</div>
    <div class="shimmer-row">${Array.from({ length: 8 }, () => `<div class="shimmer shimmer-poster"></div>`).join("")}</div>
  `;
  container.appendChild(body);

  let cached = state.homeCache.get(state.homeFilter);
  if (forceRefresh || !cached || Date.now() - cached.ts > 60 * 60 * 1000) {
    try {
      const shelves = await fetchCuratedHomeShelves(state.homeFilter, canShowNsfw(), activeToken(), forceRefresh);
      cached = { ts: Date.now(), shelves };
      state.homeCache.set(state.homeFilter, cached);
    } catch (e) {
      const retrySec = e instanceof AniListError && e.kind === "rate_limit" ? Math.max(5, e.retryAfterSec || 60) : 0;
      body.innerHTML = `<div class="empty-state"><h3>Couldn't reach AniList</h3><div id="home-err-msg">${esc(e.message)}</div><button id="home-retry" class="btn-primary btn-sm">Try Again</button></div>`;
      let cdTimer = null;
      const retryNow = () => { if (cdTimer) clearInterval(cdTimer); renderHome(container, true); };
      body.querySelector("#home-retry")?.addEventListener("click", retryNow);
      if (retrySec > 0) {
        let left = retrySec;
        cdTimer = setInterval(() => {
          if (state.tab !== "home" || state.detailStack.length > 0) { clearInterval(cdTimer); return; }
          left--;
          const msgEl = body.querySelector("#home-err-msg");
          if (left <= 0) { retryNow(); }
          else if (msgEl) { msgEl.textContent = `AniList is busy right now. Trying again in ${left}s…`; }
        }, 1000);
      }
      return;
    }
  }
  if (state.tab !== "home" || state.detailStack.length > 0) return;

  const shelves = cached.shelves;
  const allPool = shelves.flatMap((s) => s.items).filter((a) => canShowNsfw() || !a.isAdult);
  surpriseBtn.addEventListener("click", () => {
    if (!allPool.length) return;
    openAnimeDetail(allPool[Math.floor(Math.random() * allPool.length)]);
  });

  body.innerHTML = "";

  // 1. 5-Item Hero Spotlight Carousel (Exact Android order: Title -> Audio+Score -> Overview -> WATCH NOW + dots BELOW!)
  const seenSpot = new Set();
  const spotItems = [];
  for (const a of allPool) {
    if (seenSpot.has(a.id) || (!a.banner && !a.poster)) continue;
    seenSpot.add(a.id);
    spotItems.push(a);
    if (spotItems.length >= 5) break;
  }
  if (spotItems.length) {
    const heroSec = document.createElement("section");
    heroSec.className = "hero-section";
    const renderSlide = () => {
      const idx = ((state.heroIndex % spotItems.length) + spotItems.length) % spotItems.length;
      state.heroIndex = idx;
      const h = spotItems[idx];
      const metaText = `${h.hasEnglishDub ? "Dub | Sub" : "Subtitled"}${h.averageScore ? `  •  ★ ${h.averageScore}%` : ""}`;
      heroSec.innerHTML = `
        <div class="hero-carousel" id="hero-banner-click">
          <img class="hero-bg" src="${esc(h.banner || h.poster || "")}" alt="" />
          <div class="hero-gradient"></div>
          ${spotItems.length > 1 ? `<button class="hero-nav-btn prev" id="hero-prev" aria-label="Previous">${svgIcon("chevronLeft", 22)}</button><button class="hero-nav-btn next" id="hero-next" aria-label="Next">${svgIcon("chevronRight", 22)}</button>` : ""}
          <div class="hero-content">
            <h1 class="hero-title">${esc(h.title)}</h1>
            <div class="hero-meta-line ${h.hasEnglishDub ? "dub" : ""}">${esc(metaText)}</div>
            <p class="hero-overview">${esc(h.overview)}</p>
            <div class="hero-actions">
              <button class="btn-primary" id="hero-play-btn">${svgIcon("play", 20)}<span>WATCH NOW</span></button>
            </div>
          </div>
        </div>
        ${spotItems.length > 1 ? `
          <div class="hero-dots-below">
            ${spotItems.map((_, di) => `<button class="hero-dot ${di === idx ? "active" : ""}" data-hdot="${di}" aria-label="Slide ${di + 1}"></button>`).join("")}
          </div>
        ` : ""}
      `;
      heroSec.querySelector("#hero-banner-click").addEventListener("click", (e) => {
        if (e.target.closest("#hero-prev") || e.target.closest("#hero-next")) return;
        openAnimeDetail(h);
      });
      heroSec.querySelector("#hero-play-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        const entry = getAnimeListEntry(h.id);
        const epNum = Math.max(1, (entry?.progress || 0) + 1);
        startAnimePlayback(h, epNum);
      });
      heroSec.querySelector("#hero-prev")?.addEventListener("click", (e) => { e.stopPropagation(); state.heroIndex--; renderSlide(); });
      heroSec.querySelector("#hero-next")?.addEventListener("click", (e) => { e.stopPropagation(); state.heroIndex++; renderSlide(); });
      heroSec.querySelectorAll("[data-hdot]").forEach((d) => d.addEventListener("click", () => { state.heroIndex = parseInt(d.dataset.hdot, 10); renderSlide(); }));
    };
    renderSlide();
    if (spotItems.length > 1) {
      state.heroTimer = setInterval(() => {
        if (state.tab !== "home" || state.detailStack.length > 0 || state.player.active) return;
        state.heroIndex++;
        renderSlide();
      }, 7500);
    }
    body.appendChild(heroSec);
  }

  // 2. Continue Watching (filtered by active Home chip, external 3dp orange bar below poster!)
  const cwMap = new Map();
  for (const p of Object.values(state.progress).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))) {
    if (!p.anime || p.completed || p.position < 5 || p.duration <= 0) continue;
    if (!matchesHomeFilter(p.anime, state.homeFilter)) continue;
    if (!cwMap.has(p.anime.id)) {
      cwMap.set(p.anime.id, { anime: p.anime, ratio: p.position / p.duration, label: `NEXT E${p.epNum}`, sub: `${p.anime.hasEnglishDub ? "Dub | Sub" : "Subtitled"} • Ep ${p.epNum}${p.anime.episodesCount ? `/${p.anime.episodesCount}` : ""}` });
    }
  }
  const watchingBuckets = (state.userLists || []).filter((b) => b.status === "CURRENT" || b.status === "REPEATING");
  for (const b of watchingBuckets) {
    for (const a of b.items) {
      if (cwMap.has(a.id) || !matchesHomeFilter(a, state.homeFilter)) continue;
      const prog = a.mediaListEntry?.progress || 0;
      const nextEp = Math.max(1, prog + 1);
      const ratio = a.episodesCount > 0 ? Math.min(1, prog / a.episodesCount) : 0;
      cwMap.set(a.id, {
        anime: a, ratio,
        label: prog > 0 ? `NEXT E${nextEp}` : "START E1",
        sub: `${a.hasEnglishDub ? "Dub | Sub" : "Subtitled"}${prog > 0 ? ` • Ep ${prog}${a.episodesCount ? `/${a.episodesCount}` : ""}` : ""}`,
      });
    }
  }
  const cwEntries = [...cwMap.values()].slice(0, 14);
  if (cwEntries.length) {
    const cwShelf = createShelf("Continue Watching", cwEntries.map((x) => x.anime), null, (anime) => {
      const info = cwMap.get(anime.id);
      return createAnimeCard(anime, {
        isWatching: true,
        nextLabel: info.label,
        progressRatio: info.ratio,
        subtitleOverride: info.sub,
        onClick: () => openAnimeDetail(anime),
      });
    });
    if (cwShelf) body.appendChild(cwShelf);
  }

  // 2b. Personalized "Recommended For You" Lane (on All tab, seeded from user's library!)
  if (state.homeFilter === "All") {
    const recSlot = document.createElement("div");
    body.appendChild(recSlot);
    (async () => {
      if (activeToken() && !state.userLists) await ensureUserListsLoaded().catch(() => {});
      const seeds = getLibrarySeedIds();
      if (!seeds.length) return;
      const recs = await fetchRecommendationsForSeeds(seeds, canShowNsfw(), activeToken()).catch(() => []);
      if (state.tab !== "home" || state.detailStack.length > 0 || state.homeFilter !== "All") return;
      const sh = createShelf("Recommended For You", recs.slice(0, 24));
      if (sh) recSlot.replaceWith(sh);
    })();
  }

  // 3. Curated Shelves (with "X Out" on Airing Simulcasts, and Popular Dubs placed right after Simulcasts!)
  let dubInserted = false;
  for (const shelf of shelves) {
    const mapper = shelf.key === "simulcasts" || shelf.key === "sim_pop" || shelf.key === "tv_air"
      ? (a) => {
          const aired = a.nextAiring?.episode ? Math.max(0, a.nextAiring.episode - 1) : a.episodesCount;
          const sub = `${a.hasEnglishDub ? "Dub | Sub" : "Subtitled"}${aired > 0 ? ` • ${aired} Out` : ""}`;
          return createAnimeCard(a, { subtitleOverride: sub });
        }
      : null;
    const el = createShelf(shelf.label, shelf.items, () => openBrowseCollection(shelf.label, shelf), mapper);
    if (el) body.appendChild(el);
    if (state.homeFilter === "All" && shelf.key === "simulcasts" && !dubInserted) {
      dubInserted = true;
      const dubs = allPool.filter((a) => a.hasEnglishDub).slice(0, 20);
      if (dubs.length >= 4) {
        const dubShelf = createShelf("Popular Dubs & Dual Audio", dubs);
        if (dubShelf) body.appendChild(dubShelf);
      }
    }
  }
}

function openBrowseCollection(title, spec) {
  clearHeroTimer();
  state.detailStack.push({
    type: "collection",
    title,
    spec,
    items: [...(spec.items || [])],
    page: 1,
    hasNextPage: true,
  });
  renderCurrentView();
}

function openAnimeDetail(anime) {
  clearHeroTimer();
  state.detailStack.push({
    type: "anime",
    title: anime.title,
    preview: anime,
    activeTab: "episodes",
    epChunk: 0,
    expandedOverview: false,
  });
  renderCurrentView();
}

function openUserProfile(userIdOrName, displayTitle = "AniList Profile") {
  clearHeroTimer();
  state.detailStack.push({
    type: "user",
    title: displayTitle,
    userIdOrName,
    activeTab: "watchlist",
    listBucketIdx: 0,
  });
  renderCurrentView();
}

function openStaffFilmography(staffId, staffName) {
  clearHeroTimer();
  state.detailStack.push({
    type: "staff",
    title: staffName || "Voice Actor",
    staffId,
  });
  renderCurrentView();
}

// ============================================================================
// Detail Router (Anime Detail, Paginated Collection, User Profile, VA Filmography)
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
    const draw = () => {
      grid.innerHTML = "";
      for (const a of entry.items) grid.appendChild(createAnimeCard(a));
      footer.innerHTML = entry.hasNextPage
        ? `<button id="col-more" class="btn-ghost">Load More</button>`
        : `<span style="color:var(--muted);font-size:12.5px">End of catalog</span>`;
      footer.querySelector("#col-more")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true; btn.textContent = "Loading…";
        try {
          const res = await fetchBrowsePage(entry.spec, entry.page + 1, canShowNsfw(), activeToken());
          entry.page++;
          entry.hasNextPage = res.hasNextPage;
          const seen = new Set(entry.items.map((x) => x.id));
          entry.items.push(...res.items.filter((x) => !seen.has(x.id)));
        } catch (err) { toast(err.message); }
        draw();
      });
    };
    draw();
    return;
  }

  if (entry.type === "staff") {
    container.innerHTML = `<div class="subpage-header"><button id="st-back-btn" class="floating-back-btn">${svgIcon("arrowBack", 20)}</button><span class="page-title">${esc(entry.title)}</span></div><div class="empty-state"><div class="spinner"></div><div>Loading filmography…</div></div>`;
    container.querySelector("#st-back-btn").addEventListener("click", navigateBack);
    const staff = entry.staff || await fetchStaffWorks(entry.staffId, activeToken()).catch(() => null);
    entry.staff = staff;
    if (state.detailStack[state.detailStack.length - 1] !== entry) return;
    if (!staff) { container.innerHTML = `<div class="subpage-header"><button id="st-back-btn2" class="floating-back-btn">${svgIcon("arrowBack", 20)}</button></div><div class="empty-state"><h3>Couldn't load voice actor</h3></div>`; container.querySelector("#st-back-btn2").addEventListener("click", navigateBack); return; }
    container.innerHTML = `
      <div class="subpage-header">
        <button id="st-back-btn" class="floating-back-btn" title="Back (Alt+Left)">${svgIcon("arrowBack", 20)}</button>
        ${staff.image ? `<img src="${esc(staff.image)}" style="width:52px;height:52px;border-radius:50%;object-fit:cover;border:2px solid var(--accent)" />` : ""}
        <div>
          <h2 style="margin:0;font-size:20px;font-weight:800;color:#fff">${esc(staff.name)}</h2>
          <div style="color:var(--muted);font-size:12px">${esc(staff.language)} • ${staff.works.length} Anime Roles</div>
        </div>
      </div>
      <div class="poster-grid" id="va-grid"></div>
    `;
    container.querySelector("#st-back-btn").addEventListener("click", navigateBack);
    const grid = container.querySelector("#va-grid");
    for (const w of staff.works) {
      grid.appendChild(createAnimeCard(w.anime, {
        subtitleOverride: w.character ? `as ${w.character}` : undefined,
      }));
    }
    return;
  }

  if (entry.type === "user") {
    await renderUserProfileView(container, entry);
    return;
  }

  // Full Anime Detail Screen (Exact Android AnimeDetailScreen Layout!)
  container.innerHTML = `<div class="shimmer shimmer-hero"></div>`;
  const cachedVault = state.vaultMeta[`al${entry.preview.id}`];
  let anime = entry.full;
  if (!anime) {
    anime = await fetchAnimeDetails(entry.preview.id, activeToken()).catch(() => cachedVault?.anime || entry.preview);
    entry.full = anime;
  }
  const mapping = entry.mapping || await fetchAnimeMappingAndEpisodes(anime).catch(() => cachedVault?.mapping || { episodes: [] });
  entry.mapping = mapping;
  if (!state.dubSchedule.length) {
    fetchDubSchedule().then((sched) => {
      state.dubSchedule = sched || [];
      if (state.detailStack[state.detailStack.length - 1] === entry) {
        renderDetail(container, entry);
      }
    }).catch(() => {});
  }
  const dubInfo = getDubScheduleInfo(anime, state.dubSchedule);
  if (state.detailStack[state.detailStack.length - 1] !== entry) return;

  if (anime?.id && mapping?.episodes?.length) {
    state.vaultMeta[`al${anime.id}`] = { anime, mapping };
    saveStore("vaultMeta", state.vaultMeta);
  }

  const listEntry = anime.mediaListEntry || getAnimeListEntry(anime.id);
  const watchedUpTo = listEntry?.progress || 0;
  const releasedEps = mapping.episodes || [];
  const totalEps = releasedEps.length || anime.episodesCount || 1;
  const nextEpNum = releasedEps.length > 0 ? Math.min(releasedEps[releasedEps.length - 1].number, Math.max(1, watchedUpTo + 1)) : 1;
  const isMovieOrSingle = anime.format === "MOVIE" || anime.format === "MUSIC" || (releasedEps.length === 1 && anime.format !== "TV" && anime.status === "FINISHED");
  const isUnreleased = anime.status === "NOT_YET_RELEASED" || releasedEps.length === 0;
  const advisory = deriveAnimeAdvisory(anime);
  const primaryCta = isUnreleased ? "Not Released Yet"
    : isMovieOrSingle && anime.format === "MUSIC" ? (watchedUpTo > 0 ? "Watch Again" : "Play Music Video")
      : isMovieOrSingle && anime.format === "MOVIE" ? (watchedUpTo > 0 ? "Watch Movie Again" : "Play Movie")
        : isMovieOrSingle ? (watchedUpTo > 0 ? "Watch Again" : "Play Special")
          : watchedUpTo > 0 ? `Continue · E${nextEpNum}` : "Start Watching E1";

  const statusLabel = EDITOR_STATUSES.find((t) => t.id === listEntry?.status)?.label || null;
  const statusText = statusLabel
    ? [
        statusLabel,
        watchedUpTo > 0 ? `Ep ${watchedUpTo}${anime.episodesCount ? `/${anime.episodesCount}` : ""}` : null,
        listEntry.score > 0 ? `★ ${listEntry.score}` : null,
      ].filter(Boolean).join(" • ")
    : null;

  const metaParts = [
    anime.averageScore ? `★ ${anime.averageScore}%` : null,
    anime.episodesCount ? `${anime.episodesCount} Eps` : null,
    anime.format || null,
  ].filter(Boolean);

  const relatedSeasons = (anime.relations || []).filter((r) => ["PREQUEL", "SEQUEL", "SIDE_STORY", "PARENT", "ALTERNATIVE", "SPIN_OFF"].includes(r.relationType));
  const relShortTag = (rt) => rt === "PREQUEL" ? "PREV" : rt === "SEQUEL" ? "NEXT" : "SPECIAL";

  const dl1 = isMovieOrSingle ? state.downloads.find((d) => d.key === `al${anime.id}_e1`) : null;
  const dl1Done = dl1?.state === "COMPLETE";
  const badgeCls = advisory.badge === "18+" ? "mature" : advisory.badge === "16+" ? "teen16" : "";
  const allCharacters = anime.characters || [];
  const shownCharacters = entry.showAllCast ? allCharacters : allCharacters.slice(0, 6);
  const nowSec = Math.floor(Date.now() / 1000);
  const hasSubCountdown = Boolean(anime.nextAiring?.airingAt && anime.nextAiring.airingAt > nowSec);
  const hasDubCountdown = Boolean(dubInfo?.nextDubAiringAt && dubInfo.nextDubAiringAt > nowSec);
  const countdownStripHtml = (hasSubCountdown || hasDubCountdown) ? `
    <div class="countdown-strip">
      ${hasSubCountdown ? `
        <div class="countdown-pill">
          <span class="countdown-tag">SUB</span>
          <span>Ep ${anime.nextAiring.episode} in ${fmtCountdown(anime.nextAiring.airingAt)}</span>
        </div>
      ` : ""}
      ${hasDubCountdown ? `
        <div class="countdown-pill dub">
          <span class="countdown-tag">DUB</span>
          <span>${dubInfo.nextDubEpisode ? `Ep ${dubInfo.nextDubEpisode}` : "Next Dub"} in ${fmtCountdown(dubInfo.nextDubAiringAt)}</span>
        </div>
      ` : ""}
    </div>
  ` : "";

  container.classList.add("detail-locked");
  const ambientArt = anime.banner || anime.poster || "";
  container.innerHTML = `
    <div class="detail-screen view-fade">
      ${ambientArt ? `<div class="detail-ambient" style="background-image:url('${esc(ambientArt)}')"></div>` : ""}
      <div class="detail-hero">
        <button id="det-back-btn" class="floating-back-btn" title="Back (Alt+Left)">${svgIcon("arrowBack", 20)}</button>
        <img class="detail-hero-bg" src="${esc(anime.banner || anime.poster || "")}" alt="" />
        <div class="detail-hero-grad"></div>
        <div class="detail-hero-row">
          ${anime.poster ? `<img class="detail-poster" src="${esc(anime.poster)}" alt="" />` : ""}
          <div class="detail-hero-meta">
            <h1 class="detail-title">${esc(anime.title)}</h1>
            <div class="detail-subline">${esc(metaParts.join("  •  "))}</div>
            ${statusText ? `<div class="detail-status-line">${esc(statusText)}</div>` : ""}
          </div>
        </div>
      </div>

      <div class="detail-split">
        <!-- LEFT COLUMN: Mobile Action Stack + Overview + Cast (Pinned while Episodes scroll!) -->
        <div class="detail-left-col">
          <div class="detail-below-hero">
            <div class="detail-primary-row">
              <button id="det-play-btn" class="btn-primary detail-play-btn" ${isUnreleased ? "disabled" : ""}>
                ${svgIcon("play", 22)}<span>${esc(primaryCta)}</span>
              </button>
              ${isMovieOrSingle && !isUnreleased ? `
                <button id="det-dl-single" class="detail-dl-square ${dl1Done ? "done" : ""}" title="${dl1Done ? "Remove Download" : "Download"}">
                  ${svgIcon(dl1Done ? "downloadDone" : (dl1 && (dl1.state === "DOWNLOADING" || dl1.state === "QUEUED") ? "close" : "download"), 20)}
                </button>
              ` : ""}
              <button id="det-list-btn" class="detail-list-btn ${statusLabel ? "in-list" : ""}">
                ${svgIcon(statusLabel ? "bookmark" : "bookmarkBorder", 20)}
                <span>${esc(statusLabel || "My List")}</span>
              </button>
            </div>

            ${!isMovieOrSingle && !isUnreleased ? `
              <button id="det-dl-unwatched" class="detail-dl-bar">
                ${svgIcon("download", 18, "dl-ic")}
                <span id="det-dl-unw-txt">Download Unwatched</span>
                <span style="color:var(--muted);display:inline-flex">${svgIcon("arrowDropDown", 18)}</span>
              </button>
            ` : ""}

            ${anime.hasEnglishDub ? `
              <div class="audio-split-row">
                <button class="audio-split-btn ${!state.settings.preferDub ? "active" : ""}" id="det-sub-btn">Japanese (Sub)</button>
                <button class="audio-split-btn ${state.settings.preferDub ? "active" : ""}" id="det-dub-btn">English Dub</button>
              </div>
            ` : ""}
            ${countdownStripHtml}

            ${relatedSeasons.length ? `
              <div class="related-seasons-bar">
                ${relatedSeasons.slice(0, 8).map((r, ri) => `
                  <button class="rel-season-pill" data-rel-idx="${ri}">
                    <span class="rel-season-tag">${relShortTag(r.relationType)}</span>
                    <span>${esc(r.anime.title)}</span>
                  </button>
                `).join("")}
              </div>
            ` : ""}
          </div>

          ${anime.genres?.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${anime.genres.map((g) => `<span class="tag-chip">${esc(g)}</span>`).join("")}</div>` : ""}

          <div class="advisory-card">
            <div class="advisory-card-title">Content Advisory</div>
            <div class="advisory-row">
              <span class="advisory-badge ${badgeCls}">${esc(advisory.badge)}</span>
              ${advisory.summary ? `<span>${esc(advisory.summary)}</span>` : ""}
            </div>
          </div>

          <div>
            <h3 class="detail-section-title">Overview</h3>
            <div id="ov-syn-text" style="font-size:14px;line-height:21.5px;color:#DDE0EA">${esc(anime.overview || "No synopsis available.")}</div>
          </div>

          <div id="det-friends-host"></div>
          <div id="det-cast-host"></div>
        </div>

        <!-- RIGHT COLUMN: Only Episodes / More Like This scrolls independently! -->
        <div class="detail-right-col">
          ${!isMovieOrSingle ? `<div class="cr-tabs" style="padding:0;flex-shrink:0" id="det-tabs"></div>` : `<h3 class="detail-right-title" style="flex-shrink:0">More Like This</h3>`}
          <div id="detail-right-body" class="detail-right-scroll"></div>
        </div>
      </div>
    </div>
  `;

  container.querySelector("#det-back-btn").addEventListener("click", navigateBack);
  container.querySelector("#det-play-btn").addEventListener("click", () => { if (!isUnreleased) startAnimePlayback(anime, nextEpNum, mapping); });
  container.querySelector("#det-list-btn").addEventListener("click", () => openFullListEditorModal(anime, () => renderDetail(container, entry)));
  const detSubBtn = container.querySelector("#det-sub-btn");
  const detDubBtn = container.querySelector("#det-dub-btn");
  detSubBtn?.addEventListener("click", () => {
    state.settings.preferDub = false; saveStore("settings", state.settings);
    detSubBtn.classList.add("active"); detDubBtn?.classList.remove("active");
    drawRightBody();
  });
  detDubBtn?.addEventListener("click", () => {
    state.settings.preferDub = true; saveStore("settings", state.settings);
    detDubBtn.classList.add("active"); detSubBtn?.classList.remove("active");
    drawRightBody();
  });
  container.querySelectorAll("[data-rel-idx]").forEach((b) => b.addEventListener("click", () => {
    const r = relatedSeasons[parseInt(b.dataset.relIdx, 10)];
    if (r?.anime) openAnimeDetail(r.anime);
  }));

  // Render Friends Watching inside Left Column
  if (anime.friendsWatching?.length) {
    const fwHost = container.querySelector("#det-friends-host");
    fwHost.innerHTML = `<h3 class="detail-section-title">${activeToken() ? "Friends Watching" : "Recent Activity"}</h3><div id="fw-list"></div>`;
    const fl = fwHost.querySelector("#fw-list");
    for (const f of anime.friendsWatching) {
      const row = document.createElement("div");
      row.className = "friend-flat-row";
      const stLabel = [f.status ? f.status[0].toUpperCase() + f.status.slice(1) : "Watched", f.progress ? String(f.progress) : ""].filter(Boolean).join(" ");
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px">
          <img src="${esc(f.user?.avatar?.medium || "")}" style="width:36px;height:36px;border-radius:50%;object-fit:cover;background:var(--card)" />
          <div>
            <div style="font-size:13.5px;font-weight:700;color:#fff">${esc(f.user?.name || "User")}</div>
            <div style="font-size:12px;font-weight:600;color:var(--accent)">${esc(stLabel)}</div>
          </div>
        </div>
        <span style="color:var(--muted)">${svgIcon("chevronRight", 18)}</span>
      `;
      row.addEventListener("click", () => openUserProfile(f.user.id, f.user.name));
      fl.appendChild(row);
    }
  }

  // Render Cast inside Left Column
  if (allCharacters.length) {
    const castHost = container.querySelector("#det-cast-host");
    castHost.innerHTML = `<h3 class="detail-section-title">Cast (${allCharacters.length})</h3><div class="cast-list" id="det-cast-list"></div>`;
    const cl = castHost.querySelector("#det-cast-list");
    for (const c of shownCharacters) {
      const row = document.createElement("div");
      row.className = "cast-row-item";
      row.innerHTML = `
        <div class="cast-char-head">
          ${c.image ? `<img class="cast-char-pic" src="${esc(c.image)}" loading="lazy" alt="" />` : `<div class="cast-char-pic"></div>`}
          <div style="min-width:0">
            <div class="cast-char-name">${esc(c.name)}</div>
            <div class="cast-char-role">${esc(c.role || "")}</div>
          </div>
        </div>
        ${c.vaJa || c.vaEn ? `
          <div class="cast-va-pair">
            ${c.vaJa ? `
              <div class="cast-va-card" data-va-id="${c.vaJa.id}" data-va-name="${esc(c.vaJa.name?.full || "")}">
                ${c.vaJa.image?.medium ? `<img class="cast-va-pic" src="${esc(c.vaJa.image.medium)}" loading="lazy" alt="" />` : `<div class="cast-va-pic"></div>`}
                <div style="min-width:0">
                  <div class="cast-va-lang">JAPANESE</div>
                  <div class="cast-va-name">${esc(c.vaJa.name?.full || "")}</div>
                </div>
              </div>
            ` : ""}
            ${c.vaEn ? `
              <div class="cast-va-card" data-va-id="${c.vaEn.id}" data-va-name="${esc(c.vaEn.name?.full || "")}">
                ${c.vaEn.image?.medium ? `<img class="cast-va-pic" src="${esc(c.vaEn.image.medium)}" loading="lazy" alt="" />` : `<div class="cast-va-pic"></div>`}
                <div style="min-width:0">
                  <div class="cast-va-lang en">ENGLISH</div>
                  <div class="cast-va-name">${esc(c.vaEn.name?.full || "")}</div>
                </div>
              </div>
            ` : ""}
          </div>
        ` : ""}
      `;
      row.querySelectorAll("[data-va-id]").forEach((v) => v.addEventListener("click", () => {
        openStaffFilmography(parseInt(v.dataset.vaId, 10), v.dataset.vaName);
      }));
      cl.appendChild(row);
    }
    if (allCharacters.length > 6) {
      const moreBtn = document.createElement("button");
      moreBtn.className = "btn-ghost btn-full";
      moreBtn.style.marginTop = "10px";
      moreBtn.textContent = entry.showAllCast ? "Show Fewer Characters" : `Show All ${allCharacters.length} Characters`;
      moreBtn.addEventListener("click", () => { entry.showAllCast = !entry.showAllCast; renderDetail(container, entry); });
      castHost.appendChild(moreBtn);
    }
  }

  const getAllUnwatched = () => (mapping.episodes || []).filter((ep) => {
    const watched = ep.number <= watchedUpTo || !!state.progress[progressKey(anime.id, ep.number)]?.completed;
    return !watched;
  });
  const getUnwatchedDownloadable = () => getAllUnwatched().filter((ep) => {
    const k = `al${anime.id}_e${ep.number}`;
    const hasDl = state.downloads.some((d) => d.key === k && ["COMPLETE", "DOWNLOADING", "QUEUED", "PAUSED", "WAITING_FOR_NETWORK"].includes(d.state));
    return !hasDl;
  });
  const getActiveUnwatchedCount = () => getAllUnwatched().filter((ep) => {
    const k = `al${anime.id}_e${ep.number}`;
    return state.downloads.some((d) => d.key === k && ["DOWNLOADING", "QUEUED", "WAITING_FOR_NETWORK"].includes(d.state));
  }).length;

  const dlUnwBtn = container.querySelector("#det-dl-unwatched");
  const syncBulkDlButton = () => {
    if (!dlUnwBtn) return;
    const allUnw = getAllUnwatched();
    if (!allUnw.length) {
      dlUnwBtn.classList.add("hidden");
    } else {
      dlUnwBtn.classList.remove("hidden");
      const avail = getUnwatchedDownloadable();
      const activeCnt = getActiveUnwatchedCount();
      const allDone = !avail.length && activeCnt === 0;
      dlUnwBtn.classList.toggle("done", allDone);
      if (allDone) {
        dlUnwBtn.innerHTML = `${svgIcon("downloadDone", 18, "dl-ic")}<span>All Unwatched Downloaded (${allUnw.length})</span>`;
      } else if (!avail.length && activeCnt > 0) {
        dlUnwBtn.innerHTML = `${svgIcon("download", 18, "dl-ic")}<span>Downloading Unwatched (${activeCnt} active)…</span>`;
      } else if (activeCnt > 0) {
        dlUnwBtn.innerHTML = `${svgIcon("download", 18, "dl-ic")}<span>Download Unwatched (${avail.length} left • ${activeCnt} active)</span><span style="color:var(--muted);display:inline-flex">${svgIcon("arrowDropDown", 18)}</span>`;
      } else {
        dlUnwBtn.innerHTML = `${svgIcon("download", 18, "dl-ic")}<span>Download Unwatched (${avail.length})</span><span style="color:var(--muted);display:inline-flex">${svgIcon("arrowDropDown", 18)}</span>`;
      }
    }
  };
  if (dlUnwBtn) {
    syncBulkDlButton();
    dlUnwBtn.addEventListener("click", () => {
      const fresh = getUnwatchedDownloadable();
      if (!fresh.length) { toast("All unwatched episodes are already downloaded or queued."); return; }
      const undubbedCount = (state.settings.preferDub && dubInfo?.latestDubbedEpisode)
        ? fresh.filter((ep) => ep.number > dubInfo.latestDubbedEpisode).length
        : 0;
      openAnimeDownloadDialog(fresh, async (count, skipUndubbed) => {
        const pool = (skipUndubbed && dubInfo?.latestDubbedEpisode)
          ? fresh.filter((ep) => ep.number <= dubInfo.latestDubbedEpisode)
          : fresh;
        const pick = pool.slice(0, count);
        if (!pick.length) { toast("No dubbed episodes available to download yet."); return; }
        toast(`Queueing ${pick.length} episode(s)…`);
        for (const ep of pick) await queueAnimeDownload(anime, mapping, ep, true);
        await refreshDownloads(true);
      }, undubbedCount);
    });
  }
  const dlSingleBtn = container.querySelector("#det-dl-single");
  if (dlSingleBtn) {
    const ep1 = mapping.episodes[0] || { number: 1, title: anime.title };
    dlSingleBtn.addEventListener("click", () => {
      if (dl1Done) deleteSingleAnimeDownload(dl1, () => renderDetail(container, entry));
      else if (dl1 && (dl1.state === "DOWNLOADING" || dl1.state === "QUEUED")) {
        invoke("vault_delete_download", { key: dl1.key }).then(async () => { await refreshDownloads(); renderDetail(container, entry); });
      } else queueAnimeDownload(anime, mapping, ep1);
    });
  }

  // Right Column: Episodes (or More Like This)
  const rightTabsEl = container.querySelector("#det-tabs");
  const rightBody = container.querySelector("#detail-right-body");
  const moreLike = [
    ...(anime.relations || []).map((r) => r.anime),
    ...(anime.recommendations || []),
  ].filter((a, i, arr) => a && (canShowNsfw() || !a.isAdult) && arr.findIndex((x) => x.id === a.id) === i);

  if (entry.activeTab !== "episodes" && entry.activeTab !== "related") {
    entry.activeTab = isMovieOrSingle ? "related" : "episodes";
  }
  if (isMovieOrSingle) entry.activeTab = "related";

  const drawRightTabs = () => {
    if (!rightTabsEl) return;
    const tabs = [
      { id: "episodes", label: `Episodes (${(mapping.episodes || []).length})` },
      { id: "related", label: "More Like This" },
    ];
    rightTabsEl.innerHTML = tabs.map((t) => `<button class="cr-tab ${entry.activeTab === t.id ? "active" : ""}" data-atab="${t.id}">${esc(t.label)}</button>`).join("");
    rightTabsEl.querySelectorAll("[data-atab]").forEach((b) => b.addEventListener("click", () => {
      entry.activeTab = b.dataset.atab;
      drawRightTabs();
      drawRightBody();
    }));
  };

  const drawRightBody = () => {
    rightBody.innerHTML = "";
    rightBody.classList.remove("fade-swap");
    void rightBody.offsetWidth;
    rightBody.classList.add("fade-swap");
    if (entry.activeTab === "related") {
      if (!moreLike.length) {
        rightBody.innerHTML = `<div class="empty-state"><div>No related anime available yet.</div></div>`;
        return;
      }
      const grid = document.createElement("div");
      grid.className = "poster-grid";
      grid.style.padding = "4px 0 0";
      for (const a of moreLike) grid.appendChild(createAnimeCard(a));
      rightBody.appendChild(grid);
      return;
    }

    // Episodes List filling Right Column (Strictly Released Episodes Only!)
    const eps = mapping.episodes || [];
    if (!eps.length) {
      rightBody.innerHTML = `<div class="empty-state"><h3>No Released Episodes Yet</h3><div>Episodes will appear here as soon as they air.</div></div>`;
      return;
    }
    const CHUNK = 50;
    const numChunks = Math.ceil(eps.length / CHUNK);
    if (numChunks > 1) {
      const cbar = document.createElement("div");
      cbar.style.cssText = "display:flex;gap:8px;overflow-x:auto;margin-bottom:10px";
      for (let ci = 0; ci < numChunks; ci++) {
        const start = ci * CHUNK + 1;
        const end = Math.min(eps.length, (ci + 1) * CHUNK);
        const b = document.createElement("button");
        b.className = `tag-chip ${entry.epChunk === ci ? "active" : ""}`;
        b.textContent = `EP ${start}-${end}`;
        b.addEventListener("click", () => { entry.epChunk = ci; drawRightBody(); });
        cbar.appendChild(b);
      }
      rightBody.appendChild(cbar);
    }

    const slice = eps.slice(entry.epChunk * CHUNK, (entry.epChunk + 1) * CHUNK);
    const listEl = document.createElement("div");
    listEl.className = "episode-list";
    const epRowUpdaters = [];
    for (const ep of slice) {
      const prog = state.progress[progressKey(anime.id, ep.number)];
      const watched = !!prog?.completed || ep.number <= watchedUpTo;
      const dlKey = `al${anime.id}_e${ep.number}`;
      const isUndubbed = Boolean(state.settings.preferDub && dubInfo?.latestDubbedEpisode && ep.number > dubInfo.latestDubbedEpisode);
      const isNextDubEp = Boolean(isUndubbed && dubInfo?.nextDubEpisode === ep.number && dubInfo?.nextDubAiringAt > Math.floor(Date.now() / 1000));

      const row = document.createElement("div");
      row.className = "episode-row";
      row.title = watched ? "Right-click to mark unwatched" : "Right-click to mark watched";
      row.innerHTML = `
        <div class="ep-thumb-col">
          <div class="ep-thumb">
            <img src="${esc(ep.thumbnail || anime.banner || anime.poster || "")}" loading="lazy" alt="" />
            ${watched ? `<div class="ep-watched-dim"></div><div class="ep-watched-tl">${svgIcon("checkCircle", 18)}</div>` : ""}
            ${ep.runtime ? `<span class="ep-dur-tag">${ep.runtime}m</span>` : ""}
          </div>
          <button class="ep-dl-pill" data-dl-btn="1"></button>
        </div>
        <div class="ep-info-col">
          <div class="ep-badges-row">
            <span class="ep-kicker">S${mapping.seasonNumber || 1} E${ep.number}</span>
            ${isNextDubEp ? `<span class="ep-dub-eta-badge">Dub in ${fmtCountdown(dubInfo.nextDubAiringAt)}</span>` : (isUndubbed ? `<span class="ep-sub-only-badge">SUB ONLY</span>` : "")}
          </div>
          <div class="ep-title">${esc(ep.title)}</div>
          ${ep.overview ? `<div class="ep-desc">${esc(ep.overview)}</div>` : ""}
          <div data-dl-status="1"></div>
        </div>
      `;

      const dlBtn = row.querySelector("[data-dl-btn]");
      const statusHost = row.querySelector("[data-dl-status]");
      const syncEpDl = () => {
        const dl = state.downloads.find((d) => d.key === dlKey);
        const dlDone = dl?.state === "COMPLETE";
        const dlPct = dl?.progress?.total > 0 ? Math.min(100, Math.round((dl.progress.bytes / dl.progress.total) * 100)) : 0;
        dlBtn.classList.toggle("done", dlDone);
        if (dlDone) {
          dlBtn.innerHTML = `${svgIcon("downloadDone", 14)}<span>Remove</span>`;
          statusHost.innerHTML = dl.progress?.total ? `<div class="ep-status-line teal">${fmtBytes(dl.progress.total)} • Ready offline</div>` : `<div class="ep-status-line teal">Ready offline</div>`;
        } else if (dl?.state === "DOWNLOADING" || dl?.state === "QUEUED") {
          dlBtn.innerHTML = `${svgIcon("pause", 14)}<span>Pause</span>`;
          const spd = dl.progress?.speedBps > 0 ? `${fmtBytes(dl.progress.speedBps)}/s` : "";
          const peers = dl.progress?.peers > 0 ? `${dl.progress.peers} peers` : "";
          const line = dl.state === "QUEUED" ? "Queued…" : [dlPct > 0 ? `${dlPct}%` : "Downloading…", spd, peers].filter(Boolean).join(" · ");
          statusHost.innerHTML = `<div class="ep-status-line orange">${esc(line)}</div><div class="ep-dl-bar"><div style="width:${dlPct}%"></div></div>`;
        } else if (dl?.state === "PAUSED") {
          dlBtn.innerHTML = `${svgIcon("play", 14)}<span>Resume</span>`;
          statusHost.innerHTML = `<div class="ep-status-line">Paused (${dlPct}%)</div><div class="ep-dl-bar"><div style="width:${dlPct}%"></div></div>`;
        } else if (dl?.state === "WAITING_FOR_NETWORK") {
          dlBtn.innerHTML = `${svgIcon("refresh", 14)}<span>Retry</span>`;
          statusHost.innerHTML = `<div class="ep-status-line orange">Waiting for connection (${dlPct}%)…</div><div class="ep-dl-bar"><div style="width:${dlPct}%"></div></div>`;
        } else if (dl?.state === "FAILED") {
          dlBtn.innerHTML = `${svgIcon("refresh", 14)}<span>Retry</span>`;
          statusHost.innerHTML = `<div class="ep-status-line err">${esc(dl.message || "Download failed")}</div>`;
        } else {
          dlBtn.innerHTML = `${svgIcon("download", 14)}<span>Download</span>`;
          statusHost.innerHTML = "";
        }
      };
      syncEpDl();
      epRowUpdaters.push(syncEpDl);

      row.addEventListener("click", () => startAnimePlayback(anime, ep.number, mapping));
      row.addEventListener("contextmenu", async (e) => {
        e.preventDefault();
        await toggleEpisodeWatched(anime, ep.number, !watched);
        toast(watched ? `Marked Ep ${ep.number} unwatched` : `Marked Ep ${ep.number} watched`);
        renderDetail(container, entry);
      });
      dlBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const dl = state.downloads.find((d) => d.key === dlKey);
        if (dl?.state === "COMPLETE") {
          deleteSingleAnimeDownload(dl, () => syncEpDl());
        } else if (dl && (dl.state === "DOWNLOADING" || dl.state === "QUEUED")) {
          invoke("vault_pause_download", { key: dl.key }).then(() => refreshDownloads(true)).catch(() => {});
        } else if (dl && ["PAUSED", "WAITING_FOR_NETWORK", "FAILED"].includes(dl.state)) {
          invoke("vault_resume_download", { key: dl.key }).then((ok) => {
            if (!ok) queueAnimeDownload(anime, mapping, ep);
            else refreshDownloads(true);
          }).catch(() => queueAnimeDownload(anime, mapping, ep));
        } else {
          queueAnimeDownload(anime, mapping, ep);
        }
      });
      listEl.appendChild(row);
    }
    entry._syncDownloadRows = () => {
      syncBulkDlButton();
      for (const fn of epRowUpdaters) fn();
    };
    rightBody.appendChild(listEl);
  };

  drawRightTabs();
  drawRightBody();
}

function openFullListEditorModal(anime, onDone) {
  const entry = anime.mediaListEntry || getAnimeListEntry(anime.id) || {};
  let status = entry.status || "CURRENT";
  let progress = entry.progress || 0;
  let score = entry.score || 0;
  const maxEp = anime.episodesCount || 999;
  const fmt = activeUser()?.mediaListOptions?.scoreFormat || "POINT_10";
  const maxScore = fmt === "POINT_100" ? 100 : fmt === "POINT_5" ? 5 : fmt === "POINT_3" ? 3 : 10;
  const stepScore = fmt === "POINT_10_DECIMAL" ? 0.5 : 1;

  const ratingUi = fmt === "POINT_5"
    ? `<div style="display:flex;justify-content:center;gap:6px" id="ed-stars">${[1, 2, 3, 4, 5].map((n) => `<button class="star-pick-btn ${score >= n ? "lit" : ""}" data-star="${n}">${svgIcon("star", 36)}</button>`).join("")}</div>`
    : fmt === "POINT_3"
      ? `<div class="choice-grid" id="ed-faces">${[[1, "Bad"], [2, "Okay"], [3, "Great"]].map(([v, l]) => `<button class="choice-tile ${score === v ? "active" : ""}" data-face="${v}">${l}</button>`).join("")}</div>`
      : `<input id="ed-score-slider" class="full-slider" type="range" min="0" max="${maxScore}" step="${stepScore}" value="${score}" />`;

  openModal({
    title: `AniList · ${anime.title}`,
    html: `
      <div style="display:flex;flex-direction:column;gap:16px">
        <div>
          <div style="font-size:11.5px;font-weight:800;color:var(--muted);margin-bottom:8px;letter-spacing:0.5px">STATUS</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px" id="ed-status-bar">
            ${EDITOR_STATUSES.map((t) => `<button class="choice-tile ${status === t.id ? "active" : ""}" style="min-height:40px" data-edst="${t.id}">${t.label}</button>`).join("")}
          </div>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">Episode Progress</div><div class="setting-sub">Out of ${anime.episodesCount || "?"}</div></div>
          <div style="display:flex;align-items:center;gap:12px">
            <button id="ed-prog-dec" class="step-circle-btn">−</button>
            <b id="ed-prog-val" style="min-width:34px;text-align:center;font-size:17px">${progress}</b>
            <button id="ed-prog-inc" class="step-circle-btn">+</button>
          </div>
        </div>
        <div>
          <div class="setting-row" style="margin-bottom:6px;min-height:0">
            <span style="font-size:20px;font-weight:800;color:var(--gold)" id="ed-score-val">${score > 0 ? `★ ${score} / ${maxScore}` : "Unrated"}</span>
            <button id="ed-score-clear" class="text-link-orange">Clear</button>
          </div>
          ${ratingUi}
        </div>
      </div>
    `,
    actions: [
      ...(entry.id || state.localSaved[anime.id] ? [{
        label: "Remove From List",
        cls: "btn-danger",
        onClick: async () => {
          delete state.localSaved[anime.id];
          await saveStore("localSaved", state.localSaved);
          if (activeToken() && entry.id) {
            await deleteAniListEntry(entry.id, activeToken(), anime.id).catch(() => {});
            invalidateUserListsDiskCache(activeUser()?.id);
            invalidateDetailDiskCache(anime.id);
            state.userLists = null;
          }
          closeModal();
          toast("Removed from list.");
          onDone();
        },
      }] : []),
      { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
      {
        label: "Save",
        cls: "btn-primary",
        onClick: async () => {
          if (state.settings.doNotTrackNsfw && anime.isAdult) { toast("NSFW tracking is disabled."); closeModal(); return; }
          state.localSaved[anime.id] = { anime, status, progress, score, updatedAt: Date.now() };
          await saveStore("localSaved", state.localSaved);
          if (activeToken()) {
            await saveAniListEntry(anime.id, { status, progress, score }, activeToken()).catch((e) => toast(e.message));
            invalidateUserListsDiskCache(activeUser()?.id);
            invalidateDetailDiskCache(anime.id);
            state.userLists = null;
          }
          closeModal();
          toast("Saved to My Lists!");
          onDone();
        },
      },
    ],
    onMount(root) {
      const syncScoreLbl = () => {
        root.querySelector("#ed-score-val").textContent = score > 0 ? `★ ${score} / ${maxScore}` : "Unrated";
      };
      root.querySelectorAll("[data-edst]").forEach((b) => b.addEventListener("click", () => {
        status = b.dataset.edst;
        root.querySelectorAll("[data-edst]").forEach((x) => x.classList.toggle("active", x.dataset.edst === status));
      }));
      root.querySelector("#ed-prog-dec").addEventListener("click", () => { progress = Math.max(0, progress - 1); root.querySelector("#ed-prog-val").textContent = String(progress); });
      root.querySelector("#ed-prog-inc").addEventListener("click", () => { progress = Math.min(maxEp, progress + 1); root.querySelector("#ed-prog-val").textContent = String(progress); });
      const sl = root.querySelector("#ed-score-slider");
      sl?.addEventListener("input", () => { score = parseFloat(sl.value); syncScoreLbl(); });
      root.querySelectorAll("[data-star]").forEach((b) => b.addEventListener("click", () => {
        score = parseInt(b.dataset.star, 10);
        root.querySelectorAll("[data-star]").forEach((x) => x.classList.toggle("lit", parseInt(x.dataset.star, 10) <= score));
        syncScoreLbl();
      }));
      root.querySelectorAll("[data-face]").forEach((b) => b.addEventListener("click", () => {
        score = parseInt(b.dataset.face, 10);
        root.querySelectorAll("[data-face]").forEach((x) => x.classList.toggle("active", parseInt(x.dataset.face, 10) === score));
        syncScoreLbl();
      }));
      root.querySelector("#ed-score-clear").addEventListener("click", () => {
        score = 0;
        if (sl) sl.value = "0";
        root.querySelectorAll("[data-star]").forEach((x) => x.classList.remove("lit"));
        root.querySelectorAll("[data-face]").forEach((x) => x.classList.remove("active"));
        syncScoreLbl();
      });
    },
  });
}

function openAnimeDownloadDialog(avail, onEnqueue, undubbedCount = 0) {
  let skipUndubbed = undubbedCount > 0;
  const effCount = () => Math.max(0, skipUndubbed ? avail.length - undubbedCount : avail.length);
  let custom = Math.min(5, Math.max(1, effCount()));
  openModal({
    title: "Download Unwatched Episodes",
    html: `
      <div id="adl-summary" style="font-size:13px;color:var(--muted);margin-bottom:10px">${effCount()} unwatched episodes ready to download</div>
      ${undubbedCount > 0 ? `
        <div class="setting-row" style="margin-bottom:10px;padding:8px 10px;border-radius:8px;background:var(--card);border:1px solid var(--border)">
          <div>
            <div class="setting-label" style="font-size:12.5px">Skip undubbed episodes (${undubbedCount})</div>
            <div class="setting-sub">Only download episodes with an English dub available.</div>
          </div>
          ${renderSwitch("adl-skip-undub", skipUndubbed)}
        </div>
      ` : ""}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        ${avail.length > 5 ? `<button id="adl-5" class="btn-ghost btn-sm">Next 5 Episodes</button>` : ""}
        <button id="adl-all" class="btn-primary btn-sm">Download All (${effCount()})</button>
      </div>
      <div class="setting-row">
        <span class="setting-label">Custom count: <b id="adl-cnt">${custom}</b></span>
        <div style="display:flex;gap:6px">
          <button id="adl-dec" class="btn-ghost btn-sm">-</button>
          <button id="adl-inc" class="btn-ghost btn-sm">+</button>
          <button id="adl-go" class="btn-primary btn-sm">Download</button>
        </div>
      </div>
    `,
    actions: [{ label: "Cancel", cls: "btn-ghost", onClick: closeModal }],
    onMount(root) {
      const syncCounts = () => {
        const maxN = Math.max(1, effCount());
        custom = Math.max(1, Math.min(maxN, custom));
        root.querySelector("#adl-summary").textContent = `${effCount()} unwatched episodes ready to download`;
        root.querySelector("#adl-all").textContent = `Download All (${effCount()})`;
        root.querySelector("#adl-cnt").textContent = String(custom);
      };
      root.querySelector("#adl-skip-undub")?.addEventListener("change", (e) => {
        skipUndubbed = e.target.checked;
        syncCounts();
      });
      root.querySelector("#adl-5")?.addEventListener("click", () => { closeModal(); onEnqueue(5, skipUndubbed); });
      root.querySelector("#adl-all")?.addEventListener("click", () => { closeModal(); onEnqueue(effCount(), skipUndubbed); });
      root.querySelector("#adl-dec").addEventListener("click", () => { custom = Math.max(1, custom - 1); root.querySelector("#adl-cnt").textContent = String(custom); });
      root.querySelector("#adl-inc").addEventListener("click", () => { custom = Math.min(Math.max(1, effCount()), custom + 1); root.querySelector("#adl-cnt").textContent = String(custom); });
      root.querySelector("#adl-go").addEventListener("click", () => { closeModal(); onEnqueue(custom, skipUndubbed); });
    },
  });
}

function deleteSingleAnimeDownload(dl, onDone) {
  const exec = async () => {
    await invoke("vault_delete_download", { key: dl.key }).catch(() => {});
    await refreshDownloads();
    toast("Removed download.");
    onDone?.();
  };
  if (!state.settings.confirmDeleteDownloads) { exec(); return; }
  openModal({
    title: "Delete Download?",
    html: `<p style="margin:0;color:var(--muted);font-size:13.5px">Remove saved episode <b>${esc(dl.title)} · Ep ${dl.episode}</b>${dl.progress?.total ? ` (${fmtBytes(dl.progress.total)})` : ""}?</p>`,
    actions: [
      { label: "Keep", cls: "btn-ghost", onClick: closeModal },
      { label: "Remove", cls: "btn-danger", onClick: () => { closeModal(); exec(); } },
    ],
  });
}

// ============================================================================
// My Lists (Split Completed Lists Preserved + 6 Sort Modes + Random / Random Dub!)
// ============================================================================
function sortAnimeList(items) {
  const arr = [...items];
  const scoreOf = (a) => a.mediaListEntry?.score || a.averageScore / 10 || 0;
  const addedOf = (a) => a.mediaListEntry?.updatedAt || a.mediaListEntry?.createdAt || 0;
  const relOf = (a) => a.startDateNum || (Number(a.seasonYear) || 0) * 10000;
  arr.sort((a, b) => {
    switch (state.listSort) {
      case "recent_released": return relOf(b) - relOf(a) || addedOf(b) - addedOf(a);
      case "rating_released": return scoreOf(b) - scoreOf(a) || relOf(b) - relOf(a);
      case "rating_added": return scoreOf(b) - scoreOf(a) || addedOf(b) - addedOf(a);
      case "rating_alpha": return scoreOf(b) - scoreOf(a) || a.title.localeCompare(b.title);
      case "alpha": return a.title.localeCompare(b.title);
      default: return addedOf(b) - addedOf(a);
    }
  });
  return arr;
}

async function renderMyLists(container) {
  container.innerHTML = "";
  if (activeToken() && !state.userLists) {
    container.innerHTML = `<div class="empty-state"><div class="spinner"></div><div>Syncing your AniList lists…</div></div>`;
    await ensureUserListsLoaded();
    if (state.tab !== "list" || state.detailStack.length > 0) return;
  }

  // Build buckets: Downloads first (total episode count!) + AniList real buckets or local guest tabs
  const buckets = [
    { id: "__downloads__", name: "Downloads", count: state.downloads.length, items: [] },
  ];
  if (Array.isArray(state.userLists) && state.userLists.length) {
    for (const b of state.userLists) {
      buckets.push({ ...b, count: b.items.length });
    }
  } else {
    for (const t of DEFAULT_LIST_TABS) {
      const items = Object.values(state.localSaved).filter((x) => x.status === t.id).map((x) => ({
        ...x.anime,
        mediaListEntry: { status: x.status, progress: x.progress || 0, score: x.score || 0, updatedAt: x.updatedAt || 0 },
      }));
      buckets.push({ id: t.label, name: t.label, status: t.id, count: items.length, items });
    }
  }
  if (!buckets.some((b) => b.id === state.listSubTab)) state.listSubTab = "__downloads__";

  container.innerHTML = "";
  const stickyHead = document.createElement("div");
  stickyHead.className = "sticky-header-stack";
  const tabsBar = document.createElement("div");
  tabsBar.className = "cr-tabs";
  for (const b of buckets) {
    const btn = document.createElement("button");
    btn.className = `cr-tab ${state.listSubTab === b.id ? "active" : ""}`;
    btn.textContent = b.count > 0 ? `${b.name} (${b.count})` : b.name;
    btn.addEventListener("click", () => { state.listSubTab = b.id; renderMyLists(container); });
    tabsBar.appendChild(btn);
  }
  stickyHead.appendChild(tabsBar);
  container.appendChild(stickyHead);

  if (state.listSubTab === "__downloads__") {
    const host = document.createElement("div");
    host.id = "downloads-tab-host";
    renderDownloads(host);
    container.appendChild(host);
    return;
  }

  if (!activeToken()) {
    const banner = document.createElement("div");
    banner.className = "list-guest-strip";
    banner.innerHTML = `<span>Managing lists on this device. Connect AniList anytime for cloud sync.</span><button class="text-link-orange" id="btn-list-al">Connect</button>`;
    banner.querySelector("#btn-list-al").addEventListener("click", openAniListAuthModal);
    container.appendChild(banner);
  }

  const activeBucket = buckets.find((b) => b.id === state.listSubTab) || buckets[0];
  const sorted = sortAnimeList(activeBucket.items.filter((a) => canShowNsfw() || !a.isAdult));
  const activeSort = SORT_OPTIONS.find((o) => o.id === state.listSort) || SORT_OPTIONS[0];

  const toolbar = document.createElement("div");
  toolbar.className = "list-toolbar";
  toolbar.innerHTML = `
    <div class="sort-wrap">
      <button id="al-sort-btn" class="toolbar-btn">
        <span style="color:var(--accent);display:inline-flex">${svgIcon("sort", 16)}</span>
        <span>${esc(activeSort.label)}</span>
        <span style="color:var(--muted);display:inline-flex">${svgIcon("arrowDropDown", 16)}</span>
      </button>
      <div id="al-sort-menu" class="sort-menu hidden">
        ${SORT_OPTIONS.map((o) => `
          <button class="sort-menu-item ${state.listSort === o.id ? "active" : ""}" data-al-sort="${o.id}">
            <span>${esc(o.label)}</span>${state.listSort === o.id ? svgIcon("check", 16) : ""}
          </button>
        `).join("")}
      </div>
    </div>
    ${sorted.length ? `
      <button id="al-rand" class="toolbar-btn"><span style="color:var(--accent);display:inline-flex">${svgIcon("shuffle", 14)}</span><span>Random</span></button>
      <button id="al-rand-dub" class="toolbar-btn teal"><span style="display:inline-flex">${svgIcon("recordVoiceOver", 14)}</span><span>Random Dub</span></button>
    ` : ""}
  `;
  const sortMenu = toolbar.querySelector("#al-sort-menu");
  toolbar.querySelector("#al-sort-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    sortMenu.classList.toggle("hidden");
  });
  sortMenu.querySelectorAll("[data-al-sort]").forEach((b) => b.addEventListener("click", () => {
    state.listSort = b.dataset.alSort;
    sortMenu.classList.add("hidden");
    renderMyLists(container);
  }));
  toolbar.querySelector("#al-rand")?.addEventListener("click", () => openAnimeDetail(sorted[Math.floor(Math.random() * sorted.length)]));
  toolbar.querySelector("#al-rand-dub")?.addEventListener("click", () => {
    const dubs = sorted.filter((a) => a.hasEnglishDub);
    if (!dubs.length) { toast("No dubbed anime detected in this list."); return; }
    openAnimeDetail(dubs[Math.floor(Math.random() * dubs.length)]);
  });
  stickyHead.appendChild(toolbar);

  if (!sorted.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.innerHTML = `<div>Nothing in ${esc(activeBucket.name)} yet.</div>`;
    container.appendChild(empty);
    return;
  }

  const grid = document.createElement("div");
  grid.className = "poster-grid";
  for (const a of sorted) {
    grid.appendChild(createAnimeCard(a));
  }
  container.appendChild(grid);
}

// ============================================================================
// Downloads Tab (Teal Watched Indicators ONLY Here, Offline Series Pages, Bulk Delete)
// ============================================================================
function renderDownloads(container) {
  container.innerHTML = "";
  const dls = state.downloads;
  if (!dls.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div style="color:var(--accent)">${svgIcon("cloudDownload", 44)}</div>
        <h3>No Downloads Yet</h3>
        <div>Download episodes from any anime page to watch completely offline.</div>
      </div>
    `;
    return;
  }

  const completed = dls.filter((d) => d.state === "COMPLETE");
  const queueItems = dls.filter((d) => d.state !== "COMPLETE");
  const resumableCnt = queueItems.filter((d) => ["PAUSED", "WAITING_FOR_NETWORK", "FAILED"].includes(d.state)).length;
  const totalBytes = completed.reduce((s, d) => s + (d.progress?.total || 0), 0);

  const header = document.createElement("div");
  header.style.cssText = "padding: 12px 20px 0; font-size: 12px; color: var(--muted); display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;";
  header.innerHTML = `<span>${completed.length} saved · ${fmtBytes(totalBytes) || "0 MB"}${queueItems.length ? ` · ${queueItems.length} in queue` : ""}</span><span>Right-click any cover to delete a series</span>`;
  container.appendChild(header);

  if (queueItems.length) {
    const qSec = document.createElement("section");
    qSec.className = "dl-queue-section";
    qSec.innerHTML = `
      <div class="dl-queue-head">
        <span class="dl-queue-title">Active &amp; Queued (${queueItems.length})</span>
        ${resumableCnt > 0 ? `<button id="dl-resume-all" class="btn-primary btn-sm">Resume All (${resumableCnt})</button>` : ""}
      </div>
      <div class="dl-queue-list" id="dl-queue-list"></div>
    `;
    qSec.querySelector("#dl-resume-all")?.addEventListener("click", async () => {
      const n = await invoke("vault_resume_all_downloads").catch(() => 0);
      if (n > 0) toast(`Resumed ${n} download(s).`);
      refreshDownloads(true);
    });
    const listEl = qSec.querySelector("#dl-queue-list");
    for (const d of queueItems) {
      const pct = d.progress?.total > 0 ? Math.min(100, Math.round((d.progress.bytes / d.progress.total) * 100)) : 0;
      const spd = d.progress?.speedBps > 0 ? `${fmtBytes(d.progress.speedBps)}/s` : "";
      const peers = d.progress?.peers > 0 ? `${d.progress.peers} peers` : "";
      const badgeCls = d.state === "WAITING_FOR_NETWORK" ? "waiting" : d.state === "PAUSED" ? "paused" : d.state === "FAILED" ? "failed" : "";
      const stateLabel = d.state === "WAITING_FOR_NETWORK" ? "Waiting for Network" : d.state === "DOWNLOADING" ? `Downloading ${pct}%` : d.state;
      const metaBits = [
        d.progress?.total > 0 ? `${fmtBytes(d.progress.bytes)} / ${fmtBytes(d.progress.total)}` : null,
        d.state === "DOWNLOADING" ? spd : null,
        d.state === "DOWNLOADING" ? peers : null,
        d.state !== "DOWNLOADING" && d.message ? d.message : null,
      ].filter(Boolean).join(" · ");

      const canPause = ["DOWNLOADING", "QUEUED", "WAITING_FOR_NETWORK"].includes(d.state);
      const canResume = ["PAUSED", "WAITING_FOR_NETWORK", "FAILED", "CANCELLED"].includes(d.state);

      const card = document.createElement("div");
      card.className = "dl-queue-card";
      card.innerHTML = `
        <div class="dl-queue-info">
          <div class="dl-queue-name">${esc(d.title)}${d.episode ? ` · Episode ${d.episode}` : ""}</div>
          <div class="dl-queue-meta">
            <span class="dl-state-badge ${badgeCls}">${esc(stateLabel)}</span>
            ${metaBits ? `<span>${esc(metaBits)}</span>` : ""}
          </div>
          <div class="ep-dl-bar"><div style="width:${pct}%"></div></div>
        </div>
        <div class="dl-queue-actions">
          ${canPause ? `<button class="dl-mini-btn" data-q-pause="1">Pause</button>` : ""}
          ${canResume ? `<button class="dl-mini-btn accent" data-q-resume="1">${d.state === "FAILED" ? "Retry" : "Resume"}</button>` : ""}
          <button class="dl-mini-btn danger" data-q-cancel="1">Cancel</button>
        </div>
      `;
      card.querySelector("[data-q-pause]")?.addEventListener("click", () => {
        invoke("vault_pause_download", { key: d.key }).then(() => refreshDownloads(true)).catch(() => {});
      });
      card.querySelector("[data-q-resume]")?.addEventListener("click", () => {
        invoke("vault_resume_download", { key: d.key }).then(() => refreshDownloads(true)).catch(() => {});
      });
      card.querySelector("[data-q-cancel]")?.addEventListener("click", () => {
        invoke("vault_cancel_download", { key: d.key }).then(() => refreshDownloads(true)).catch(() => {});
      });
      listEl.appendChild(card);
    }
    container.appendChild(qSec);
  }

  if (!completed.length) return;

  const bySeries = new Map();
  for (const d of completed) {
    if (!bySeries.has(d.seriesId)) bySeries.set(d.seriesId, []);
    bySeries.get(d.seriesId).push(d);
  }
  const grid = document.createElement("div");
  grid.className = "poster-grid";
  for (const [seriesId, group] of bySeries.entries()) {
    const first = group[0];
    const animeId = parseInt(seriesId.replace(/^al/, ""), 10) || 0;
    const ready = group.length;
    const entry = getAnimeListEntry(animeId);
    const watchedCnt = group.filter((d) => (d.episode && entry?.progress >= d.episode) || !!state.progress[progressKey(animeId, d.episode)]?.completed).length;
    const allWatched = ready > 0 && watchedCnt >= ready;
    const sub = !allWatched && watchedCnt > 0
      ? `${ready} Saved • ${watchedCnt}/${ready} Watched`
      : `${ready} ${ready === 1 ? "Episode" : "Episodes"} Saved`;
    const cachedFull = state.vaultMeta[seriesId]?.anime;
    const cardAnime = cachedFull || { id: animeId, title: first.title, poster: first.poster, format: "TV" };
    grid.appendChild(createAnimeCard(cardAnime, {
      watched: allWatched,
      subtitleOverride: sub,
      onClick: () => openAnimeDetail(cardAnime),
      onBulkDelete: () => confirmBulkDeleteSeries(seriesId, first.title, group),
    }));
  }
  container.appendChild(grid);
}

function confirmBulkDeleteSeries(seriesId, titleName, group) {
  const bytes = group.filter((d) => d.state === "COMPLETE").reduce((s, d) => s + (d.progress?.total || 0), 0);
  openModal({
    title: group.length > 1 ? "Delete Series Downloads?" : "Delete Download?",
    html: `<p style="margin:0;color:var(--muted);font-size:13.5px;line-height:1.5">Remove all <b>${group.length}</b> saved ${group.length === 1 ? "episode" : "episodes"} for <b>${esc(titleName)}</b>${bytes ? ` (${fmtBytes(bytes)})` : ""}?</p>`,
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
// Full AniList Markdown Engine + Lightbox + Social Feed + User Profile Viewer
// ============================================================================
function openPhotoLightbox(url) {
  const lb = $("lightbox-root");
  lb.innerHTML = `<img src="${esc(url)}" alt="" />`;
  lb.classList.remove("hidden");
  lb.onclick = () => { lb.classList.add("hidden"); lb.innerHTML = ""; syncMpvRect(true); };
  syncMpvRect(true);
}

function renderAniListMarkdown(rawText) {
  let text = String(rawText || "");
  // Normalize basic HTML tags AniList accepts
  text = text.replace(/<center>([\s\S]*?)<\/center>/gi, "~~~$1~~~");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<img[^>]*src=["']([^"']+)["'][^>]*>/gi, "img($1)");
  text = text.replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)");

  // Protect code blocks first
  const codeBlocks = [];
  text = text.replace(/```([\s\S]*?)```/g, (_, code) => {
    const idx = codeBlocks.push(`<pre><code>${esc(code.trim())}</code></pre>`) - 1;
    return `@@CODEBLOCK_${idx}@@`;
  });

  let html = esc(text);

  // Centered blocks ~~~ ... ~~~
  html = html.replace(/~~~([\s\S]*?)~~~/g, '<div class="md-center">$1</div>');
  // Spoilers ~! ... !~
  html = html.replace(/~!([\s\S]*?)!~/g, `<div class="md-spoiler" onclick="this.classList.toggle('open')"><div class="md-spoiler-label">${svgIcon("visibilityOff", 15)}<span>Spoiler (Tap to reveal)</span></div><div class="md-spoiler-body">$1</div></div>`);
  // YouTube embeds (16:9 card with red play circle)
  html = html.replace(/youtube\((?:https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/))?([A-Za-z0-9_-]{6,})[^)]*\)/gi, (_, id) =>
    `<a class="md-yt-card" href="#" data-ext-url="https://www.youtube.com/watch?v=${id}"><img src="https://img.youtube.com/vi/${id}/hqdefault.jpg" alt="" /><span class="md-yt-play">${svgIcon("play", 26)}</span><span class="md-yt-pill">YouTube · Tap to watch</span></a>`
  );
  // Images img(), img220(), img50%(), ![alt](url)
  const makeImg = (url, size) => {
    const isGif = /\.gif(?:\?|$)/i.test(url);
    let style = "";
    if (size) {
      if (size.endsWith("%")) {
        const pct = Math.max(5, Math.min(100, parseInt(size, 10) || 100));
        style = `style="max-width:100%;width:${pct}%"`;
      } else {
        const px = Math.max(24, Math.min(800, parseInt(size, 10) || 400));
        style = `style="max-width:100%;width:${px}px"`;
      }
    }
    return `<span class="md-img-wrap">${isGif ? `<span class="md-gif-badge">GIF</span>` : ""}<img src="${url}" ${style} loading="lazy" data-lightbox="${url}" alt="" /></span>`;
  };
  html = html.replace(/img(\d+%?)?\((https?:\/\/[^)\s]+)\)/gi, (_, sz, url) => makeImg(url, sz));
  html = html.replace(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/gi, (_, url) => makeImg(url, null));
  // Links [label](url)
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="#" data-ext-url="$2">$1</a>');
  // Inline formatting
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  html = html.replace(/__([^_]+)__/g, "<b>$1</b>");
  html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>");
  // Headings, blockquotes, hr
  html = html.replace(/^#{1,5}\s+(.+)$/gm, '<div style="font-size:15.5px;font-weight:800;margin:6px 0 2px">$1</div>');
  html = html.replace(/^&gt;\s?(.+)$/gm, "<blockquote>$1</blockquote>");
  html = html.replace(/^---$/gm, '<hr style="border:none;border-top:1px solid var(--border);margin:8px 0" />');
  // @mentions
  html = html.replace(/(^|[\s(])@([A-Za-z0-9_]{2,25})/g, '$1<span class="md-mention" data-mention="$2">@$2</span>');
  html = html.replace(/\n/g, "<br/>");
  codeBlocks.forEach((blk, idx) => { html = html.replace(`@@CODEBLOCK_${idx}@@`, blk); });
  return html;
}

function wireMarkdownInteractions(root) {
  root.querySelectorAll("[data-lightbox]").forEach((img) => img.addEventListener("click", (e) => { e.stopPropagation(); openPhotoLightbox(img.dataset.lightbox); }));
  root.querySelectorAll("[data-ext-url]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); invoke("open_external_url", { url: a.dataset.extUrl }).catch(() => {}); }));
  root.querySelectorAll("[data-mention]").forEach((m) => m.addEventListener("click", (e) => { e.stopPropagation(); openUserProfile(m.dataset.mention, `@${m.dataset.mention}`); }));
}

function openCreatePostModal(onPosted) {
  let uploadedUrls = [];
  let showTools = false;
  let showYtBox = false;
  openModal({
    title: "Create AniList Post",
    html: `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;gap:10px">
        <div style="display:flex;align-items:center;gap:10px">
          ${activeUser()?.avatar?.medium ? `<img class="composer-av" src="${esc(activeUser().avatar.medium)}" alt="" />` : `<span class="account-avatar-slot">${svgIcon("personOutline", 26)}</span>`}
          <div><div style="font-size:13.5px;font-weight:800;color:#fff">${esc(activeUser()?.name || "AniList")}</div><div style="font-size:11px;color:var(--teal);font-weight:600">Public · AniList</div></div>
        </div>
        <div style="display:flex;gap:6px">
          <button id="cp-edit-tab" class="tag-chip active">Edit</button>
          <button id="cp-prev-tab" class="tag-chip">Preview</button>
        </div>
      </div>
      <textarea id="cp-textarea" class="modal-input" style="min-height:132px;resize:vertical" placeholder="What's on your mind? Supports AniList Markdown, ~!spoilers!~, img(url), and youtube(id)…"></textarea>
      <div id="cp-preview" class="activity-text hidden" style="min-height:132px;padding:10px;background:#0A0B0E;border:1px solid var(--border);border-radius:6px"></div>
      <div id="cp-uploads" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
        <label class="toolbar-btn" style="cursor:pointer"><span style="color:#45BD62;display:inline-flex">${svgIcon("photo", 16)}</span><span>Photo / GIF</span><input id="cp-file" type="file" accept="image/*" multiple style="display:none" /></label>
        <button id="cp-spoiler" class="toolbar-btn"><span style="color:var(--accent);display:inline-flex">${svgIcon("visibilityOff", 16)}</span><span>Spoiler</span></button>
        <button id="cp-yt" class="toolbar-btn"><span style="color:#F3425F;display:inline-flex">${svgIcon("play", 16)}</span><span>YouTube</span></button>
        <button id="cp-tools-btn" class="toolbar-btn"><span style="color:var(--teal);display:inline-flex">${svgIcon("textFields", 16)}</span><span>Markdown</span></button>
      </div>
      <div id="cp-yt-row" class="hidden" style="display:flex;gap:6px;margin-top:8px">
        <input id="cp-yt-input" class="modal-input" placeholder="Paste YouTube URL or Video ID…" />
        <button id="cp-yt-add" class="btn-primary btn-sm">Insert</button>
      </div>
      <div id="cp-md-tools" class="md-toolbar hidden" style="margin-top:8px">
        ${[["Bold", "**", "**"], ["Italic", "*", "*"], ["Strike", "~~", "~~"], ["Center", "~~~", "~~~"], ["Quote", "> ", ""], ["Heading", "### ", ""], ["Code", "`", "`"], ["Link", "[label](", ")"]].map(([lbl, a, b]) =>
          `<button class="md-tool-btn" data-wrap-a="${esc(a)}" data-wrap-b="${esc(b)}">${lbl}</button>`
        ).join("")}
      </div>
    `,
    actions: [
      { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
      {
        label: "Post to AniList",
        cls: "btn-primary",
        onClick: async () => {
          const ta = $("cp-textarea");
          const parts = [ta.value.trim(), ...uploadedUrls.map((u) => `img420(${u})`)].filter(Boolean);
          if (!parts.length) { toast("Write something or attach a photo first."); return; }
          try {
            await postTextActivity(parts.join("\n\n"), activeToken());
            closeModal();
            toast("Posted to AniList!");
            onPosted();
          } catch (e) { toast(`Post failed: ${e.message}`); }
        },
      },
    ],
    onMount(root) {
      const ta = root.querySelector("#cp-textarea");
      const pv = root.querySelector("#cp-preview");
      const wrapSelection = (a, b) => {
        const s = ta.selectionStart, e = ta.selectionEnd;
        const sel = ta.value.slice(s, e) || "text";
        ta.value = ta.value.slice(0, s) + a + sel + b + ta.value.slice(e);
        ta.focus();
      };
      root.querySelector("#cp-edit-tab").addEventListener("click", () => {
        root.querySelector("#cp-edit-tab").classList.add("active");
        root.querySelector("#cp-prev-tab").classList.remove("active");
        ta.classList.remove("hidden"); pv.classList.add("hidden");
      });
      root.querySelector("#cp-prev-tab").addEventListener("click", () => {
        root.querySelector("#cp-prev-tab").classList.add("active");
        root.querySelector("#cp-edit-tab").classList.remove("active");
        const combined = [ta.value.trim(), ...uploadedUrls.map((u) => `img420(${u})`)].filter(Boolean).join("\n\n");
        pv.innerHTML = renderAniListMarkdown(combined || "_Nothing to preview yet._");
        wireMarkdownInteractions(pv);
        ta.classList.add("hidden"); pv.classList.remove("hidden");
      });
      root.querySelector("#cp-spoiler").addEventListener("click", () => wrapSelection("~!", "!~"));
      root.querySelector("#cp-yt").addEventListener("click", () => {
        showYtBox = !showYtBox;
        const row = root.querySelector("#cp-yt-row");
        row.classList.toggle("hidden", !showYtBox);
        if (showYtBox) root.querySelector("#cp-yt-input").focus();
      });
      root.querySelector("#cp-yt-add").addEventListener("click", () => {
        const inp = root.querySelector("#cp-yt-input");
        const val = inp.value.trim();
        if (!val) return;
        ta.value += (ta.value ? "\n" : "") + `youtube(${val})`;
        inp.value = "";
        showYtBox = false;
        root.querySelector("#cp-yt-row").classList.add("hidden");
        ta.focus();
      });
      root.querySelector("#cp-tools-btn").addEventListener("click", () => {
        showTools = !showTools;
        root.querySelector("#cp-md-tools").classList.toggle("hidden", !showTools);
      });
      root.querySelectorAll("[data-wrap-a]").forEach((b) => b.addEventListener("click", () => wrapSelection(b.dataset.wrapA, b.dataset.wrapB)));
      root.querySelector("#cp-file").addEventListener("change", async (e) => {
        const files = [...(e.target.files || [])].slice(0, 4 - uploadedUrls.length);
        const box = root.querySelector("#cp-uploads");
        for (const f of files) {
          const chip = document.createElement("div");
          chip.className = "tag-chip";
          chip.textContent = `Uploading ${f.name}…`;
          box.appendChild(chip);
          try {
            const url = await uploadImageToCatbox(f);
            uploadedUrls.push(url);
            chip.innerHTML = `<img src="${esc(url)}" style="width:22px;height:22px;object-fit:cover;border-radius:3px" /><span>Uploaded</span><span style="display:inline-flex;color:var(--muted)">${svgIcon("close", 14)}</span>`;
            chip.onclick = () => { uploadedUrls = uploadedUrls.filter((u) => u !== url); chip.remove(); };
          } catch (err) {
            chip.textContent = `Failed: ${err.message}`;
          }
        }
      });
    },
  });
}

function createUserCardRow(u) {
  const row = document.createElement("div");
  row.className = "user-card-row";
  const isMutual = !!(u.isFollowing && u.isFollower);
  const count = u.statistics?.anime?.count;
  const mean = u.statistics?.anime?.meanScore;
  row.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1">
      ${u.avatar?.medium ? `<img class="user-card-avatar" src="${esc(u.avatar.medium)}" alt="" />` : `<div class="user-card-avatar" style="display:flex;align-items:center;justify-content:center;color:var(--accent)">${svgIcon("personOutline", 22)}</div>`}
      <div style="min-width:0;flex:1">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-weight:700;font-size:14px;color:#fff">${esc(u.name || "User")}</span>
          ${isMutual ? `<span class="mutual-badge">Mutual</span>` : ""}
        </div>
        ${(count != null || mean != null) ? `
          <div style="display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--muted);margin-top:2px">
            ${count != null ? `<span>${count} Anime</span>` : ""}
            ${mean ? `<span style="color:var(--gold);display:inline-flex;align-items:center;gap:3px">${svgIcon("star", 12)}<span>${mean}%</span></span>` : ""}
          </div>
        ` : ""}
      </div>
    </div>
    <span style="color:var(--accent);display:inline-flex">${svgIcon("chevronRight", 20)}</span>
  `;
  row.addEventListener("click", () => openUserProfile(u.id, u.name));
  return row;
}

async function renderSocial(container, append = false) {
  if (!append) {
    state.socialPage = 1;
    state.socialItems = [];
    if (!activeToken() && state.socialScope === "following") state.socialScope = "global";
    container.innerHTML = `<div class="social-wrap"><div class="empty-state"><div class="spinner"></div><div>Loading AniList Social…</div></div></div>`;
  }
  try {
    const res = await fetchSocialActivities({
      followingOnly: state.socialScope === "following" && !!activeToken(),
      typeFilter: state.socialType,
      page: state.socialPage,
      allowAdult: canShowNsfw(),
      token: activeToken(),
    });
    if (state.tab !== "social" || state.detailStack.length > 0) return;
    state.socialItems = append ? [...state.socialItems, ...res.items] : res.items;
    state.socialHasMore = res.hasNextPage;
  } catch (e) {
    container.innerHTML = `<div class="empty-state"><h3>Couldn't load AniList Social</h3><div>${esc(e.message)}</div><button id="soc-retry" class="btn-primary btn-sm">Try Again</button></div>`;
    container.querySelector("#soc-retry")?.addEventListener("click", () => renderSocial(container, false));
    return;
  }

  container.innerHTML = `<div class="social-wrap" id="social-wrap"></div>`;
  const wrap = container.querySelector("#social-wrap");

  // Android sub-header: subtitle left; Refresh icon, outlined PROFILE, solid orange POST right
  const subhead = document.createElement("div");
  subhead.className = "social-subhead";
  subhead.innerHTML = `
    <span style="font-size:12.5px;color:var(--muted)">${state.socialScope === "following" && activeToken() ? "Friends & following feed" : "Global AniList feed"}</span>
    <div style="display:flex;align-items:center;gap:8px">
      <button id="soc-refresh" class="icon-muted-btn" title="Refresh Feed">${svgIcon("refresh", 19)}</button>
      ${activeUser()?.id ? `<button id="soc-profile" class="social-sub-btn outline">${svgIcon("personOutline", 15)}<span>PROFILE</span></button>` : ""}
      ${activeToken() ? `<button id="soc-post" class="social-sub-btn solid">${svgIcon("edit", 14)}<span>POST</span></button>` : ""}
    </div>
  `;
  subhead.querySelector("#soc-refresh").addEventListener("click", () => renderSocial(container, false));
  subhead.querySelector("#soc-profile")?.addEventListener("click", () => openUserProfile(activeUser().id, activeUser().name));
  subhead.querySelector("#soc-post")?.addEventListener("click", () => openCreatePostModal(() => renderSocial(container, false)));
  // Filter pills (18dp PillChips: Orange Scope + Translucent Teal Type!)
  const bar = document.createElement("div");
  bar.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";
  bar.innerHTML = `
    ${activeToken() ? `<button class="pill-chip ${state.socialScope === "following" ? "active" : ""}" data-sc="following">Following</button>` : ""}
    <button class="pill-chip ${state.socialScope === "global" ? "active" : ""}" data-sc="global">Global</button>
    <span style="width:1px;height:18px;background:var(--border);margin:0 2px"></span>
    ${[["ALL", "All"], ["POSTS", "Posts"], ["WATCH", "Watch Activity"]].map(([t, l]) =>
      `<button class="pill-chip ${state.socialType === t ? "type-active" : "type-idle"}" data-st="${t}">${l}</button>`
    ).join("")}
  `;
  bar.querySelectorAll("[data-sc]").forEach((b) => b.addEventListener("click", () => { state.socialScope = b.dataset.sc; renderSocial(container, false); }));
  bar.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", () => { state.socialType = b.dataset.st; renderSocial(container, false); }));

  const stickySocial = document.createElement("div");
  stickySocial.className = "social-sticky-head";
  stickySocial.appendChild(subhead);
  stickySocial.appendChild(bar);
  wrap.appendChild(stickySocial);

  if (activeToken()) {
    const trig = document.createElement("div");
    trig.className = "composer-trigger";
    trig.innerHTML = `
      ${activeUser()?.avatar?.medium ? `<img class="composer-av" src="${esc(activeUser().avatar.medium)}" alt="" />` : `<div class="composer-av" style="display:flex;align-items:center;justify-content:center;color:var(--accent)">${svgIcon("personOutline", 18)}</div>`}
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:700;color:#fff">Write a status post…</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:2px">Supports spoilers, images, centered blocks &amp; live preview</div>
      </div>
      <span style="color:var(--accent);display:inline-flex">${svgIcon("addCircleOutline", 22)}</span>
    `;
    trig.addEventListener("click", () => openCreatePostModal(() => renderSocial(container, false)));
    wrap.appendChild(trig);
  }

  for (const act of state.socialItems) {
    const card = document.createElement("div");
    card.className = "activity-card";
    const isList = act.type === "ANIME_LIST";
    const isOwnText = !isList && activeUser()?.id && act.user?.id === activeUser().id;
    const watchSub = isList ? [act.status, act.progress].filter(Boolean).join(" ") : "";

    const bodyHtml = isList && act.media
      ? `<div class="watch-act-card" data-open-media="${act.media.id}">
           <img src="${esc(act.media.coverImage?.large || act.media.coverImage?.extraLarge || "")}" alt="" />
           <div style="flex:1;min-width:0">
             <div style="font-weight:700;font-size:13.5px;color:#fff">${esc(act.media.title?.english || act.media.title?.romaji || "")}</div>
             <div style="font-size:11.5px;color:var(--teal);margin-top:2px;font-weight:600">Sub / Dub · Open Series</div>
           </div>
           <span style="color:var(--accent);display:inline-flex">${svgIcon("playCircleOutline", 22)}</span>
         </div>`
      : `<div class="activity-text">${renderAniListMarkdown(act.text)}</div>`;

    card.innerHTML = `
      <div class="activity-head">
        <div class="activity-head-left">
          ${act.user?.avatar?.medium ? `<img class="activity-avatar" src="${esc(act.user.avatar.medium)}" alt="" data-open-user="1" />` : `<div class="activity-avatar" data-open-user="1" style="display:flex;align-items:center;justify-content:center;color:var(--accent)">${svgIcon("personOutline", 20)}</div>`}
          <div style="min-width:0">
            <div class="activity-user" data-open-user="1">${esc(act.user?.name || "User")}</div>
            ${watchSub ? `<div class="activity-watch-sub">${esc(watchSub)}</div>` : ""}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          <span class="activity-time">${fmtRelative(act.createdAt)}</span>
          ${isOwnText ? `<button class="icon-muted-btn" data-del="1" title="Delete post">${svgIcon("deleteOutline", 18)}</button>` : ""}
        </div>
      </div>
      ${bodyHtml}
      <div class="activity-footer">
        <button class="activity-action-btn ${act.isLiked ? "liked" : ""}" data-like="1">${svgIcon(act.isLiked ? "heart" : "heartOutline", 16)}<span>${act.likeCount || 0}</span></button>
        <button class="activity-action-btn" data-replies="1">${svgIcon("chatOutline", 16)}<span>${act.replyCount || 0}</span></button>
      </div>
      <div class="replies-box hidden" id="rep-${act.id}"></div>
    `;
    wireMarkdownInteractions(card);
    card.querySelectorAll("[data-open-user]").forEach((u) => u.addEventListener("click", () => { if (act.user?.id) openUserProfile(act.user.id, act.user.name); }));
    card.querySelector("[data-open-media]")?.addEventListener("click", () => {
      if (act.media?.id) openAnimeDetail({ id: act.media.id, title: act.media.title?.english || act.media.title?.romaji || `Anime #${act.media.id}`, poster: act.media.coverImage?.large, format: act.media.format || "TV" });
    });
    card.querySelector("[data-like]").addEventListener("click", async (e) => {
      if (!activeToken()) { toast("Connect AniList to like posts."); return; }
      const btn = e.currentTarget;
      try {
        const res = await toggleActivityLike(act.id, activeToken());
        const upd = res.ToggleLikeV2;
        btn.classList.toggle("liked", !!upd.isLiked);
        btn.innerHTML = `${svgIcon(upd.isLiked ? "heart" : "heartOutline", 16)}<span>${upd.likeCount || 0}</span>`;
      } catch {}
    });
    card.querySelector("[data-del]")?.addEventListener("click", () => {
      openModal({
        title: "Delete Post?",
        html: `<p style="margin:0;color:var(--muted);font-size:13.5px">Permanently delete this AniList status post?</p>`,
        actions: [
          { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
          { label: "Delete", cls: "btn-danger", onClick: async () => { closeModal(); await deleteActivity(act.id, activeToken()).catch(() => {}); renderSocial(container, false); } },
        ],
      });
    });
    card.querySelector("[data-replies]").addEventListener("click", async (ev) => {
      const repBtn = ev.currentTarget;
      const box = card.querySelector(`#rep-${act.id}`);
      if (!box.classList.contains("hidden")) {
        box.classList.add("hidden");
        repBtn.classList.remove("open");
        return;
      }
      repBtn.classList.add("open");
      box.classList.remove("hidden");
      box.innerHTML = `<div style="font-size:12px;color:var(--muted)">Loading replies…</div>`;
      const replies = await fetchActivityReplies(act.id, activeToken()).catch(() => []);
      const drawReplies = (list) => {
        box.innerHTML = "";
        for (const r of list) {
          const row = document.createElement("div");
          row.className = "reply-row";
          row.innerHTML = `
            <img class="reply-av" src="${esc(r.user?.avatar?.medium || "")}" alt="" />
            <div style="flex:1;min-width:0">
              <div style="display:flex;justify-content:space-between;gap:8px"><b style="color:#fff;cursor:pointer">${esc(r.user?.name || "User")}</b><span style="color:var(--muted);font-size:11px">${fmtRelative(r.createdAt)}</span></div>
              <div class="activity-text" style="font-size:12.5px;margin-top:2px">${renderAniListMarkdown(r.text)}</div>
              <button class="activity-action-btn ${r.isLiked ? "liked" : ""}" style="padding:2px 4px;margin-top:2px">${svgIcon(r.isLiked ? "heart" : "heartOutline", 14)}<span>${r.likeCount || 0}</span></button>
            </div>
          `;
          wireMarkdownInteractions(row);
          row.querySelector("b").addEventListener("click", () => openUserProfile(r.user.id, r.user.name));
          row.querySelector("img").addEventListener("click", () => openUserProfile(r.user.id, r.user.name));
          row.querySelector(".activity-action-btn").addEventListener("click", async (ev2) => {
            if (!activeToken()) return;
            const res = await toggleReplyLike(r.id, activeToken()).catch(() => null);
            if (res?.ToggleLikeV2) {
              ev2.currentTarget.classList.toggle("liked", !!res.ToggleLikeV2.isLiked);
              ev2.currentTarget.innerHTML = `${svgIcon(res.ToggleLikeV2.isLiked ? "heart" : "heartOutline", 14)}<span>${res.ToggleLikeV2.likeCount || 0}</span>`;
            }
          });
          box.appendChild(row);
        }
        if (activeToken()) {
          const form = document.createElement("div");
          form.style.cssText = "display:flex;gap:8px;margin-top:4px;align-items:center";
          form.innerHTML = `<input class="modal-input" placeholder="Write a reply…" /><button class="btn-primary btn-sm" title="Send Reply">${svgIcon("send", 16)}</button>`;
          const submitReply = async () => {
            const val = form.querySelector("input").value.trim();
            if (!val) return;
            const res = await postActivityReply(act.id, val, activeToken()).catch((e) => { toast(e.message); return null; });
            if (res?.SaveActivityReply) drawReplies([...list, res.SaveActivityReply]);
          };
          form.querySelector("button").addEventListener("click", submitReply);
          form.querySelector("input").addEventListener("keydown", (ke) => { if (ke.key === "Enter") submitReply(); });
          box.appendChild(form);
        }
      };
      drawReplies(replies);
    });
    wrap.appendChild(card);
  }

  if (state.socialHasMore) {
    const more = document.createElement("button");
    more.className = "btn-ghost";
    more.style.alignSelf = "center";
    more.textContent = "Load More";
    more.addEventListener("click", () => { state.socialPage++; renderSocial(container, true); });
    wrap.appendChild(more);
  }
}

async function renderUserProfileView(container, entry) {
  container.innerHTML = `<div class="empty-state"><div class="spinner"></div><div>Loading AniList profile…</div></div>`;
  const user = entry.user || await fetchUserProfile(entry.userIdOrName, activeToken()).catch(() => null);
  entry.user = user;
  if (state.detailStack[state.detailStack.length - 1] !== entry) return;
  if (!user) { container.innerHTML = `<div class="empty-state"><h3>User not found</h3></div>`; return; }

  const stats = user.statistics?.anime || {};
  const days = stats.minutesWatched ? (stats.minutesWatched / 1440).toFixed(1) : "0";
  const isSelf = activeUser()?.id === user.id;
  const isMutual = !!(user.isFollowing && user.isFollower);

  container.innerHTML = `
    <div class="detail-hero" style="min-height:208px">
      ${user.bannerImage ? `<img class="detail-hero-bg" src="${esc(user.bannerImage)}" alt="" />` : ""}
      <div class="detail-hero-grad"></div>
      <button id="up-back" class="floating-back-btn" title="Back">${svgIcon("arrowBack", 20)}</button>
      <div class="detail-hero-row" style="align-items:center;justify-content:space-between;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1">
          ${user.avatar?.large || user.avatar?.medium
            ? `<img src="${esc(user.avatar?.large || user.avatar?.medium)}" style="width:64px;height:64px;border-radius:50%;object-fit:cover;border:2px solid var(--accent);flex-shrink:0" alt="" />`
            : `<div style="width:64px;height:64px;border-radius:50%;background:var(--card);border:2px solid var(--accent);display:flex;align-items:center;justify-content:center;color:var(--accent);flex-shrink:0">${svgIcon("personOutline", 30)}</div>`}
          <div class="detail-hero-meta">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <h1 class="detail-title">${esc(user.name)}</h1>
              ${isMutual ? `<span class="mutual-badge">Mutual</span>` : ""}
            </div>
            <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:12px">
              <span style="color:var(--muted)"><b>${stats.count || 0}</b> Anime</span>
              <span style="color:var(--teal)"><b>${days}</b> Days</span>
              <span style="color:var(--gold);display:inline-flex;align-items:center;gap:3px">${svgIcon("star", 13)}<b>${stats.meanScore || 0}%</b></span>
            </div>
          </div>
        </div>
        ${!isSelf && activeToken() ? `
          <button id="up-follow-btn" class="${user.isFollowing ? "btn-ghost" : "btn-primary"} btn-sm" style="border-color:var(--accent)">${svgIcon(user.isFollowing ? "check" : "add", 15)}<span>${user.isFollowing ? "Following" : "Follow"}</span></button>
        ` : ""}
      </div>
    </div>
    <div class="profile-seg-tabs" id="up-tabs">
      <button class="profile-seg-btn ${entry.activeTab === "watchlist" ? "active" : ""}" data-upt="watchlist">Watchlist</button>
      <button class="profile-seg-btn ${entry.activeTab === "following" ? "active" : ""}" data-upt="following">Following</button>
      <button class="profile-seg-btn ${entry.activeTab === "followers" ? "active" : ""}" data-upt="followers">Followers</button>
    </div>
    <div class="detail-body" id="up-body"></div>
  `;

  container.querySelector("#up-back")?.addEventListener("click", navigateBack);
  container.querySelector("#up-follow-btn")?.addEventListener("click", async () => {
    const res = await toggleFollowUser(user.id, activeToken()).catch((e) => { toast(e.message); return null; });
    if (res) { user.isFollowing = res.isFollowing; user.isFollower = res.isFollower; renderUserProfileView(container, entry); }
  });
  container.querySelectorAll("[data-upt]").forEach((b) => b.addEventListener("click", () => { entry.activeTab = b.dataset.upt; renderUserProfileView(container, entry); }));

  const body = container.querySelector("#up-body");
  if (entry.activeTab === "watchlist") {
    body.innerHTML = `<div class="empty-state"><div class="spinner"></div><div>Loading watchlist…</div></div>`;
    const lists = entry.lists || await fetchUserAnimeLists(user.id, activeToken()).catch(() => []);
    entry.lists = lists;
    if (entry.activeTab !== "watchlist") return;
    if (!lists.length) { body.innerHTML = `<div class="empty-state"><div>No public anime lists.</div></div>`; return; }
    const idx = Math.min(entry.listBucketIdx || 0, lists.length - 1);
    body.innerHTML = `<div class="chip-bar profile-sub-sticky" id="up-lbar"></div><div class="poster-grid" style="padding:0" id="up-lgrid"></div>`;
    const lbar = body.querySelector("#up-lbar");
    lists.forEach((b, bi) => {
      const btn = document.createElement("button");
      btn.className = `tag-chip ${bi === idx ? "soft-active" : ""}`;
      btn.textContent = `${b.name} (${b.items.length})`;
      btn.addEventListener("click", () => { entry.listBucketIdx = bi; renderUserProfileView(container, entry); });
      lbar.appendChild(btn);
    });
    const lgrid = body.querySelector("#up-lgrid");
    for (const a of lists[idx].items) lgrid.appendChild(createAnimeCard(a));
  } else {
    const isFollowers = entry.activeTab === "followers";
    body.innerHTML = `<div class="empty-state"><div class="spinner"></div><div>Loading ${entry.activeTab}…</div></div>`;
    const res = await fetchUserFollowList(user.id, isFollowers, 1, activeToken()).catch(() => ({ users: [] }));
    if (entry.activeTab !== (isFollowers ? "followers" : "following")) return;
    if (!res.users.length) { body.innerHTML = `<div class="empty-state"><div>Nobody here yet.</div></div>`; return; }
    body.innerHTML = `<div class="user-list-col" style="padding:0" id="up-ugrid"></div>`;
    const ug = body.querySelector("#up-ugrid");
    for (const u of res.users) ug.appendChild(createUserCardRow(u));
  }
}

// ============================================================================
// Search + Dedicated In-Page Search Bar + Embedded Browse Hub + 3-Tap Hentai Pill
// ============================================================================
let inpageSearchTimer = null;

function startSearchRateLimitCountdown(sec) {
  if (state.searchRetryTimer) clearInterval(state.searchRetryTimer);
  state.searchRetryCountdown = sec;
  state.searchRetryTimer = setInterval(() => {
    state.searchRetryCountdown--;
    if (state.searchRetryCountdown <= 0) {
      clearInterval(state.searchRetryTimer);
      state.searchRetryTimer = null;
      if (state.tab === "search" && state.searchQuery.trim()) runLiveSearch();
    } else if (state.tab === "search") {
      const el = $("search-cd-text");
      if (el) el.textContent = `AniList API rate limits were triggered. Trying again in ${state.searchRetryCountdown}s…`;
    }
  }, 1000);
}

async function runLiveSearch() {
  const q = state.searchQuery.trim();
  const resHost = $("search-results-area");
  if (!q) {
    state.searchResults = [];
    state.searchUsers = [];
    state.searchError = null;
    if (resHost) renderSearchResultsArea(resHost);
    else renderCurrentView();
    return;
  }
  state.searching = true;
  state.searchError = null;
  if (resHost) renderSearchResultsArea(resHost);
  else renderCurrentView();
  try {
    if (state.searchMode === "USERS") {
      state.searchUsers = await searchAniListUsers(q, activeToken());
    } else {
      state.searchResults = await searchAniList(q, { allowAdult: canShowNsfw(), token: activeToken() });
    }
  } catch (e) {
    state.searchError = e;
    if (e instanceof AniListError && e.kind === "rate_limit" && e.retryAfterSec > 0) {
      startSearchRateLimitCountdown(e.retryAfterSec);
    }
  } finally {
    state.searching = false;
    if (state.tab === "search" && state.detailStack.length === 0) {
      const host = $("search-results-area");
      if (host) renderSearchResultsArea(host);
      else renderCurrentView();
    }
  }
}

function renderSearch(container, opts = {}) {
  container.innerHTML = "";
  const page = document.createElement("div");
  page.className = "search-page-wrap";
  page.innerHTML = `
    <div class="sticky-header-stack" id="search-sticky-head">
      <div class="inpage-search-wrap">
        <div class="inpage-search-box">
          <span class="inpage-search-ic">${svgIcon("search", 20)}</span>
          <input id="inpage-search-input" type="search" value="${esc(state.searchQuery)}" placeholder="${state.searchMode === "USERS" ? "Search AniList usernames…" : "Search anime titles…"}" autocomplete="off" />
          <button id="inpage-search-clear" class="inpage-search-clear ${state.searchQuery ? "" : "hidden"}" title="Clear">${svgIcon("close", 18)}</button>
        </div>
      </div>
      <div class="chip-bar" id="search-mode-bar">
        <button class="cr-chip ${state.searchMode === "ANIME" ? "active" : ""}" data-sm="ANIME">Anime</button>
        <button class="cr-chip ${state.searchMode === "USERS" ? "active" : ""}" data-sm="USERS">AniList Users</button>
        ${state.searchMode === "ANIME" ? `<button class="cr-chip ${state.searchDubOnly ? "teal-active" : ""}" id="s-dub-btn">Dubbed Only</button>` : ""}
      </div>
      <div id="search-browse-bar-slot"></div>
    </div>
    <div id="search-results-area"></div>
  `;
  container.appendChild(page);

  const inp = page.querySelector("#inpage-search-input");
  const clr = page.querySelector("#inpage-search-clear");
  const resArea = page.querySelector("#search-results-area");

  inp.addEventListener("input", () => {
    state.searchQuery = inp.value;
    clr.classList.toggle("hidden", !inp.value);
    clearTimeout(inpageSearchTimer);
    inpageSearchTimer = setTimeout(runLiveSearch, 400);
  });
  clr.addEventListener("click", () => {
    inp.value = "";
    state.searchQuery = "";
    state.searchResults = [];
    state.searchUsers = [];
    state.searchError = null;
    clr.classList.add("hidden");
    renderSearchResultsArea(resArea);
    inp.focus();
  });
  page.querySelectorAll("[data-sm]").forEach((b) => b.addEventListener("click", () => {
    state.searchMode = b.dataset.sm;
    renderSearch(container);
    if (state.searchQuery.trim()) runLiveSearch();
  }));
  page.querySelector("#s-dub-btn")?.addEventListener("click", () => {
    state.searchDubOnly = !state.searchDubOnly;
    page.querySelector("#s-dub-btn").classList.toggle("teal-active", state.searchDubOnly);
    renderSearchResultsArea(resArea);
  });

  if (opts.focusSearch) setTimeout(() => { inp.focus(); inp.select(); }, 20);
  renderSearchResultsArea(resArea);
}

async function renderSearchResultsArea(host) {
  host.innerHTML = "";
  if (state.searching) {
    host.innerHTML = `<div class="shimmer-row" style="flex-wrap:wrap">${Array.from({ length: 12 }, () => `<div class="shimmer shimmer-poster"></div>`).join("")}</div>`;
    return;
  }
  if (state.searchError) {
    const errBox = document.createElement("div");
    errBox.className = "empty-state";
    errBox.innerHTML = `
      <h3>Search Unavailable</h3>
      <div id="search-cd-text">${esc(state.searchError.message)}</div>
      <button id="s-retry" class="btn-primary btn-sm">Try Again</button>
    `;
    errBox.querySelector("#s-retry").addEventListener("click", runLiveSearch);
    host.appendChild(errBox);
    return;
  }

  // Empty Query -> Embedded Browse Hub
  const browseBarSlot = $("search-browse-bar-slot");
  if (browseBarSlot) browseBarSlot.innerHTML = "";
  if (!state.searchQuery.trim()) {
    if (state.searchMode === "USERS") {
      const em = document.createElement("div");
      em.className = "empty-state";
      em.innerHTML = `<div style="color:var(--accent)">${svgIcon("personOutline", 40)}</div><h3>Search AniList Users</h3><div>Type a username above to view profiles, watchlists, and mutuals.</div>`;
      host.appendChild(em);
      return;
    }

    const cbar = document.createElement("div");
    cbar.className = "chip-bar";
    cbar.style.paddingTop = "2px";
    for (const c of SEARCH_BROWSE_CHIPS) {
      const b = document.createElement("button");
      b.className = `cr-chip ${state.searchBrowseChip === c.id ? "active" : ""}`;
      b.textContent = c.label;
      b.addEventListener("click", () => { state.searchBrowseChip = c.id; renderSearchResultsArea(host); });
      cbar.appendChild(b);
    }
    // Discreet standard cr-chip for 3-tap Hentai confirmation (NO red warning styling!)
    if (canShowNsfw()) {
      const hb = document.createElement("button");
      hb.className = `cr-chip ${state.searchBrowseChip === "hentai" ? "active" : ""}`;
      hb.textContent = "Hentai";
      hb.addEventListener("click", () => {
        const now = Date.now();
        if (now - state.hentaiTapTs > 4500) state.hentaiTapCount = 0;
        state.hentaiTapCount++;
        state.hentaiTapTs = now;
        if (state.hentaiTapCount < 3) {
          toast("Press this pill three times in a row to confirm that you want to see NSFW Anime suggestions.");
          return;
        }
        state.hentaiTapCount = 0;
        state.searchBrowseChip = "hentai";
        renderSearchResultsArea(host);
      });
      cbar.appendChild(hb);
    }
    if (browseBarSlot) browseBarSlot.appendChild(cbar);
    else host.appendChild(cbar);

    if (state.searchBrowseChip === "for_you" && activeToken() && !state.userLists) {
      host.innerHTML = `<div class="shimmer-row" style="flex-wrap:wrap">${Array.from({ length: 12 }, () => `<div class="shimmer shimmer-poster"></div>`).join("")}</div>`;
      await ensureUserListsLoaded().catch(() => {});
      if (state.tab !== "search" || state.searchQuery.trim() || state.detailStack.length > 0) return;
      host.innerHTML = "";
    }

    const seeds = getLibrarySeedIds();
    const chipDef = SEARCH_BROWSE_CHIPS.find((c) => c.id === state.searchBrowseChip);
    const headingText = state.searchBrowseChip === "for_you"
      ? (activeUser()?.name ? `For You, ${activeUser().name}` : (seeds.length ? "Recommended From Your Watchlist" : "Popular & Trending Picks"))
      : (state.searchBrowseChip === "hentai" ? "NSFW Anime Suggestions" : (chipDef?.label || "Browse Anime"));
    const heading = document.createElement("div");
    heading.className = "search-browse-heading";
    heading.textContent = headingText;
    host.appendChild(heading);

    if (state.searchBrowseChip === "for_you" && !activeToken() && !seeds.length) {
      const guestCard = document.createElement("div");
      guestCard.style.cssText = "margin:8px 18px 2px;padding:12px 14px;border-radius:6px;background:var(--card);border:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:12px";
      guestCard.innerHTML = `<div style="font-size:12px;color:var(--muted)">Connect AniList or save shows to unlock personalized recommendations tailored to your watchlist.</div><button class="text-link-orange">Connect</button>`;
      guestCard.querySelector("button").addEventListener("click", openAniListAuthModal);
      host.appendChild(guestCard);
    }

    const grid = document.createElement("div");
    grid.className = "poster-grid";
    grid.innerHTML = Array.from({ length: 12 }, () => `<div class="shimmer shimmer-poster" style="width:100%"></div>`).join("");
    host.appendChild(grid);

    const cacheKey = `${state.searchBrowseChip}:${canShowNsfw()}:${state.searchBrowseChip === "for_you" ? seeds.slice(0, 8).join(",") : ""}`;
    let items = state.searchBrowseCache.get(cacheKey);
    if (!items) {
      try {
        if (state.searchBrowseChip === "calendar") items = await fetchSimulcastCalendar(activeToken());
        else if (state.searchBrowseChip === "hentai") items = await browseHentaiSuggestions(activeToken());
        else if (state.searchBrowseChip === "for_you") {
          items = seeds.length ? await fetchRecommendationsForSeeds(seeds, canShowNsfw(), activeToken()).catch(() => []) : [];
          if (!items.length) {
            const res = await fetchBrowsePage({ sort: "TRENDING_DESC" }, 1, canShowNsfw(), activeToken());
            items = res.items;
          }
        } else {
          const res = await fetchBrowsePage(chipDef?.spec || { sort: "POPULARITY_DESC" }, 1, canShowNsfw(), activeToken());
          items = res.items;
        }
        state.searchBrowseCache.set(cacheKey, items);
      } catch (e) {
        grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div>${esc(e.message)}</div></div>`;
        return;
      }
    }
    if (state.tab !== "search" || state.searchQuery.trim() || state.detailStack.length > 0) return;
    grid.innerHTML = "";
    const filtered = state.searchDubOnly ? items.filter((a) => a.hasEnglishDub) : items;
    for (const a of filtered) {
      const cd = state.searchBrowseChip === "calendar" && a.nextAiring
        ? `Ep ${a.nextAiring.episode} in ${fmtCountdown(a.nextAiring.airingAt)}`
        : null;
      grid.appendChild(createAnimeCard(a, { countdownLabel: cd }));
    }
    return;
  }

  if (state.searchMode === "USERS") {
    if (!state.searchUsers.length) {
      host.innerHTML = `<div class="empty-state"><h3>No Users Found</h3><div>No AniList user matched “${esc(state.searchQuery)}”.</div></div>`;
      return;
    }
    const list = document.createElement("div");
    list.className = "user-list-col";
    for (const u of state.searchUsers) list.appendChild(createUserCardRow(u));
    host.appendChild(list);
    return;
  }

  const filtered = state.searchDubOnly ? state.searchResults.filter((a) => a.hasEnglishDub) : state.searchResults;
  if (!filtered.length) {
    host.innerHTML = `<div class="empty-state"><h3>No Anime Found</h3><div>Nothing matched “${esc(state.searchQuery)}”.</div></div>`;
    return;
  }
  const grid = document.createElement("div");
  grid.className = "poster-grid";
  for (const a of filtered) grid.appendChild(createAnimeCard(a));
  host.appendChild(grid);
}

// ============================================================================
// Account & Settings (Exact Android SettingsScreen.kt 5-Card Layout, 720px max)
// ============================================================================
function renderSettings(container) {
  const prevScroll = $("view-container")?.scrollTop || 0;
  const s = state.settings;
  const acc = activeAniList();
  const dlDone = state.downloads.filter((d) => d.state === "COMPLETE");
  const dlBytes = dlDone.reduce((sum, d) => sum + (d.progress?.total || 0), 0);
  const canUnlockNsfw = Boolean(acc?.user?.options?.displayAdultContent);

  container.innerHTML = `
    <div class="settings-wrap">
      <!-- 1. AniList Accounts & Sync -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic">${svgIcon("accountCircle", 20)}</span>
          <h3 class="section-head-title">AniList Accounts &amp; Sync</h3>
        </div>
        <div class="account-hero-row">
          <div class="account-avatar-lg">
            ${acc?.user?.avatar?.medium ? `<img src="${esc(acc.user.avatar.medium)}" alt="" />` : svgIcon("personOutline", 28)}
          </div>
          <div style="min-width:0;flex:1">
            <div style="font-size:15.5px;font-weight:800;color:#fff">${acc ? esc(acc.user?.name || "AniList Account") : "Local Guest Mode"}</div>
            <div class="setting-sub">${acc ? "Connected · Syncing split lists, ratings, progress, and AniList Social." : "Sign in to AniList to sync lists, progress, and Social across devices."}</div>
          </div>
        </div>
        ${state.anilistAccounts.length ? `
          <div class="card-divider"></div>
          <div class="saved-acc-kicker">Saved Accounts</div>
          <div style="display:flex;flex-direction:column;gap:8px">
            ${state.anilistAccounts.map((a) => {
              const isAct = String(a.id) === String(acc?.id);
              return `
                <div class="saved-acc-row ${isAct ? "active" : ""}" data-use-al="${esc(a.id)}">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0">
                    <div class="saved-acc-avatar">${a.user?.avatar?.medium ? `<img src="${esc(a.user.avatar.medium)}" alt="" />` : svgIcon("personOutline", 18)}</div>
                    <div style="display:flex;align-items:center;gap:8px;min-width:0">
                      <span style="font-size:13.5px;font-weight:700;color:#fff">${esc(a.user?.name || "AniList")}</span>
                      ${isAct ? `<span class="active-pill-orange">ACTIVE</span>` : ""}
                    </div>
                  </div>
                  <button class="icon-muted-btn" data-del-al="${esc(a.id)}" title="Remove Account">${svgIcon("deleteOutline", 18)}</button>
                </div>
              `;
            }).join("")}
          </div>
        ` : ""}
        <button id="btn-al-add" class="btn-primary btn-full">${svgIcon("add", 17)}<span>Add AniList Account</span></button>
        ${acc ? `<button id="btn-al-guest" class="btn-ghost btn-full">Switch to Local Guest Mode</button>` : ""}
      </div>

      <!-- 2. NSFW Content -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic">${svgIcon("visibilityOff", 20)}</span>
          <h3 class="section-head-title">NSFW Content</h3>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Hide NSFW Content</div>
            <div class="setting-sub">${canUnlockNsfw ? "Adult 18+ content is enabled on your AniList account." : "Locked ON in Guest Mode or when AniList 18+ is disabled."}</div>
          </div>
          ${renderSwitch("set-hnsfw", !canUnlockNsfw || s.hideNsfw, !canUnlockNsfw)}
        </div>
        <div class="card-divider"></div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Do Not Track NSFW Anime</div>
            <div class="setting-sub">Never record local history or AniList progress for 18+ titles.</div>
          </div>
          ${renderSwitch("set-dntnsfw", s.doNotTrackNsfw)}
        </div>
      </div>

      <!-- 3. Streaming Preferences -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic">${svgIcon("playCircleOutline", 20)}</span>
          <h3 class="section-head-title">Streaming Preferences</h3>
        </div>
        <div class="choice-block">
          <div class="choice-label"><span>Preferred Quality</span></div>
          <div class="choice-grid">${["720p", "1080p", "4K"].map((q) => `<button class="choice-tile ${s.preferredQuality === q ? "active" : ""}" data-q="${q}">${q}</button>`).join("")}</div>
        </div>
        <div class="card-divider"></div>
        <div class="choice-block">
          <div class="choice-label"><span>Preferred Audio Language</span></div>
          <div class="choice-grid">
            <button class="choice-tile ${!s.preferDub ? "active" : ""}" data-dub="0">Japanese (Sub)</button>
            <button class="choice-tile ${s.preferDub ? "active" : ""}" data-dub="1">English Dub</button>
          </div>
        </div>
        <div class="card-divider"></div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Auto-Play Sub When Dub Isn't Out</div>
            <div class="setting-sub">Plays Japanese audio with English subtitles automatically when an episode is not dubbed yet.</div>
          </div>
          ${renderSwitch("set-autofallback", !!s.autoFallbackSub)}
        </div>
        <div class="card-divider"></div>
        <div class="choice-block">
          <div class="choice-label"><span>Default Playback Speed</span></div>
          <div class="choice-grid">${[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((sp) => `<button class="choice-tile ${Math.abs((s.defaultSpeed || 1) - sp) < 0.05 ? "active" : ""}" data-sp="${sp}">${sp}×</button>`).join("")}</div>
        </div>
        <div class="card-divider"></div>
        <div class="choice-block">
          <div class="choice-label"><span>Subtitle Size</span></div>
          <div class="choice-grid">${SUB_SIZES.map((sz) => `<button class="choice-tile ${Math.abs((s.subScale || 1) - sz.scale) < 0.05 ? "active" : ""}" data-ssz="${sz.scale}">${sz.label}</button>`).join("")}</div>
        </div>
        <div class="card-divider"></div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Black Fill Behind Subtitles</div>
            <div class="setting-sub">Improves readability over bright anime scenes.</div>
          </div>
          ${renderSwitch("set-subbg", s.subBlackFill)}
        </div>
      </div>

      <!-- 4. Playback & Tracking -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic">${svgIcon("trackChanges", 20)}</span>
          <h3 class="section-head-title">Playback &amp; Tracking</h3>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">Autoplay Next Episode</div></div>
          ${renderSwitch("set-autoplay", s.autoplay)}
        </div>
        <div class="card-divider"></div>
        <div class="setting-row">
          <div><div class="setting-label">Auto-Skip Openings</div></div>
          ${renderSwitch("set-autoskip", s.autoSkipOp)}
        </div>
        <div class="card-divider"></div>
        <div class="setting-row">
          <div><div class="setting-label">Persistent Bottom Progress Bar</div></div>
          ${renderSwitch("set-pprog", s.persistentProgress)}
        </div>
        <div class="card-divider"></div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Mark Watched Automatically</div>
            <div class="setting-sub">Saves watch history and syncs progress to AniList.</div>
          </div>
          ${renderSwitch("set-rep", s.reportProgress)}
        </div>
        <div class="card-divider"></div>
        <div class="choice-block" id="set-comp-block" style="opacity:${s.reportProgress ? "1" : "0.45"}">
          <div class="choice-label"><span>Track Watched at Percentage</span><span id="set-comp-lbl" style="color:var(--accent);font-weight:800">${s.completionPct}%</span></div>
          <input id="set-comp" class="full-slider" type="range" min="10" max="100" step="5" value="${s.completionPct}" ${s.reportProgress ? "" : "disabled"} />
          <div class="choice-grid">${[50, 75, 80, 90, 95].map((p) => `<button class="choice-tile ${s.completionPct === p ? "active" : ""}" data-cp="${p}" ${s.reportProgress ? "" : "disabled"}>${p}%</button>`).join("")}</div>
        </div>
        <div class="card-divider"></div>
        <div class="setting-row">
          <div><div class="setting-label">Remember Playback Position</div></div>
          ${renderSwitch("set-rem", s.rememberPosition)}
        </div>
      </div>

      <!-- 5. Downloads & About -->
      <div class="card-panel">
        <div class="section-head">
          <span class="section-head-ic teal">${svgIcon("cloudDownload", 20)}</span>
          <h3 class="section-head-title">Downloads &amp; About</h3>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Confirm Before Deleting Downloads</div>
            <div class="setting-sub" style="color:var(--teal);font-weight:600">${dlDone.length} offline episodes · ${fmtBytes(dlBytes) || "0 MB"} used</div>
          </div>
          ${renderSwitch("set-confdl", s.confirmDeleteDownloads)}
        </div>
        <div class="btn-row-equal">
          <button id="btn-open-dl" class="btn-ghost">${svgIcon("cloudDownload", 16)}<span>Open Downloads</span></button>
          <button id="btn-open-dl-folder" class="btn-ghost"><span>Open Folder</span></button>
        </div>
        <div class="card-divider"></div>
        <div>
          <div class="setting-label">Nanami Anime v${esc(state.appVersion)}</div>
          <div id="update-status-text" class="setting-sub">Updates download and install automatically.</div>
          <div id="diag-status" class="setting-sub" style="margin-top:4px"></div>
        </div>
        <div class="btn-row-equal">
          <button id="btn-check-update" class="btn-primary">Check for Updates</button>
          <button id="btn-run-diag" class="btn-ghost">Check Connection</button>
        </div>
        <button id="btn-whats-new" class="btn-ghost btn-full">What's New in This Update</button>
        <button id="btn-check-rotator" class="btn-rotator-subtle">Install Latest Rotator (Testing)</button>
        <div id="diag-results" class="modal-list hidden"></div>
        <button id="btn-copy-diag" class="btn-ghost btn-full hidden">Copy Connection Report</button>
      </div>
    </div>
  `;

  if ($("view-container")) $("view-container").scrollTop = prevScroll;

  container.querySelector("#btn-al-add").addEventListener("click", () => openAniListAuthModal(state.anilistAccounts.length > 0));
  container.querySelectorAll("[data-use-al]").forEach((row) => row.addEventListener("click", async (e) => {
    if (e.target.closest("[data-del-al]")) return;
    state.activeAniListId = row.dataset.useAl; state.userLists = null;
    await saveStore("activeAniListId", state.activeAniListId);
    updateRailUI(); updateTopbar(); ensureUserListsLoaded(); renderSettings(container);
  }));
  container.querySelector("#btn-al-guest")?.addEventListener("click", async () => {
    state.activeAniListId = null; state.userLists = null;
    await saveStore("activeAniListId", null);
    updateRailUI(); updateTopbar(); renderSettings(container);
  });
  container.querySelectorAll("[data-del-al]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const id = b.dataset.delAl;
    const victim = state.anilistAccounts.find((a) => String(a.id) === String(id));
    openModal({
      title: "Remove AniList Account?",
      html: `<p style="margin:0;color:var(--muted);font-size:13.5px">Disconnect <b>@${esc(victim?.user?.name || "AniList")}</b> from this device? Your lists on AniList will not be affected.</p>`,
      actions: [
        { label: "Cancel", cls: "btn-ghost", onClick: closeModal },
        {
          label: "Remove",
          cls: "btn-danger",
          onClick: async () => {
            closeModal();
            state.anilistAccounts = state.anilistAccounts.filter((a) => String(a.id) !== String(id));
            if (String(state.activeAniListId) === String(id)) state.activeAniListId = state.anilistAccounts[0]?.id || null;
            state.userLists = null;
            await saveStore("anilistAccounts", state.anilistAccounts);
            await saveStore("activeAniListId", state.activeAniListId);
            updateRailUI(); updateTopbar(); renderSettings(container);
            toast("Removed AniList account.");
          },
        },
      ],
    });
  }));
  container.querySelector("#btn-open-dl").addEventListener("click", () => {
    state.tab = "list";
    state.listSubTab = "__downloads__";
    state.detailStack = [];
    renderCurrentView();
  });
  container.querySelector("#btn-open-dl-folder").addEventListener("click", () => {
    invoke("vault_open_folder").catch((e) => toast(`Could not open folder: ${e}`));
  });

  container.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => {
    s.preferredQuality = b.dataset.q; saveStore("settings", s);
    container.querySelectorAll("[data-q]").forEach((x) => x.classList.toggle("active", x.dataset.q === s.preferredQuality));
  }));
  container.querySelectorAll("[data-dub]").forEach((b) => b.addEventListener("click", () => {
    s.preferDub = b.dataset.dub === "1"; saveStore("settings", s);
    container.querySelectorAll("[data-dub]").forEach((x) => x.classList.toggle("active", (x.dataset.dub === "1") === s.preferDub));
  }));
  container.querySelector("#set-autofallback").addEventListener("change", (e) => { s.autoFallbackSub = e.target.checked; saveStore("settings", s); });
  container.querySelectorAll("[data-sp]").forEach((b) => b.addEventListener("click", () => {
    s.defaultSpeed = parseFloat(b.dataset.sp); saveStore("settings", s);
    container.querySelectorAll("[data-sp]").forEach((x) => x.classList.toggle("active", Math.abs(parseFloat(x.dataset.sp) - s.defaultSpeed) < 0.05));
  }));
  container.querySelectorAll("[data-ssz]").forEach((b) => b.addEventListener("click", () => {
    s.subScale = parseFloat(b.dataset.ssz); saveStore("settings", s);
    invoke("mpv_set_sub_style", { scale: s.subScale, blackFill: s.subBlackFill }).catch(() => {});
    container.querySelectorAll("[data-ssz]").forEach((x) => x.classList.toggle("active", Math.abs(parseFloat(x.dataset.ssz) - s.subScale) < 0.05));
  }));
  container.querySelector("#set-subbg").addEventListener("change", (e) => { s.subBlackFill = e.target.checked; saveStore("settings", s); invoke("mpv_set_sub_style", { scale: s.subScale, blackFill: s.subBlackFill }).catch(() => {}); });
  container.querySelector("#set-autoplay").addEventListener("change", (e) => { s.autoplay = e.target.checked; saveStore("settings", s); });
  container.querySelector("#set-autoskip").addEventListener("change", (e) => { s.autoSkipOp = e.target.checked; saveStore("settings", s); });
  container.querySelector("#set-pprog").addEventListener("change", (e) => { s.persistentProgress = e.target.checked; saveStore("settings", s); updatePersistentProgressBar(); });
  container.querySelector("#set-rep").addEventListener("change", (e) => {
    s.reportProgress = e.target.checked; saveStore("settings", s);
    const blk = container.querySelector("#set-comp-block");
    if (blk) blk.style.opacity = s.reportProgress ? "1" : "0.45";
    const sl = container.querySelector("#set-comp");
    if (sl) sl.disabled = !s.reportProgress;
    container.querySelectorAll("[data-cp]").forEach((x) => { x.disabled = !s.reportProgress; });
  });
  container.querySelector("#set-rem").addEventListener("change", (e) => { s.rememberPosition = e.target.checked; saveStore("settings", s); });
  container.querySelector("#set-confdl").addEventListener("change", (e) => { s.confirmDeleteDownloads = e.target.checked; saveStore("settings", s); });
  container.querySelector("#set-hnsfw").addEventListener("change", (e) => {
    s.hideNsfw = e.target.checked;
    if (s.hideNsfw && state.searchBrowseChip === "hentai") state.searchBrowseChip = "for_you";
    saveStore("settings", s);
    state.homeCache.clear();
    state.searchBrowseCache.clear();
  });
  container.querySelector("#set-dntnsfw").addEventListener("change", (e) => { s.doNotTrackNsfw = e.target.checked; saveStore("settings", s); });

  let compDebounce = null;
  container.querySelector("#set-comp").addEventListener("input", (e) => {
    s.completionPct = parseInt(e.target.value, 10);
    container.querySelector("#set-comp-lbl").textContent = `${s.completionPct}%`;
    container.querySelectorAll("[data-cp]").forEach((x) => x.classList.toggle("active", parseInt(x.dataset.cp, 10) === s.completionPct));
    if (compDebounce) clearTimeout(compDebounce);
    compDebounce = setTimeout(() => saveStore("settings", s), 250);
  });
  container.querySelectorAll("[data-cp]").forEach((b) => b.addEventListener("click", () => {
    s.completionPct = parseInt(b.dataset.cp, 10); saveStore("settings", s);
    const sl = container.querySelector("#set-comp");
    if (sl) sl.value = String(s.completionPct);
    container.querySelector("#set-comp-lbl").textContent = `${s.completionPct}%`;
    container.querySelectorAll("[data-cp]").forEach((x) => x.classList.toggle("active", parseInt(x.dataset.cp, 10) === s.completionPct));
  }));

  let lastDiag = "";
  container.querySelector("#btn-run-diag").addEventListener("click", async () => {
    const st = container.querySelector("#diag-status");
    const box = container.querySelector("#diag-results");
    const cp = container.querySelector("#btn-copy-diag");
    box.classList.remove("hidden");
    box.innerHTML = `<div class="diag-row">Checking services…</div>`;
    const res = await runAnimeDiagnostics((i, tot, m) => { st.textContent = m; });
    st.textContent = "Connection check finished.";
    box.innerHTML = res.map((r) => `<div class="diag-row"><span>${esc(r.name)}</span><span style="color:${r.ok ? "var(--teal)" : "#FF8A80"};font-weight:700">${r.ok ? "Connected" : "Unavailable"}</span></div>`).join("");
    lastDiag = [`Nanami Anime v${state.appVersion} Connection Report (${new Date().toISOString()})`, `AniList: ${activeUser() ? "Connected" : "Guest"}`, `Downloads: ${dlDone.length} episodes (${fmtBytes(dlBytes) || "0 MB"})`, ...res.map((r) => `- ${r.name}: ${r.ok ? `Connected (${r.ms}ms)` : "Unavailable"}`)].join("\n");
    cp.classList.remove("hidden");
  });
  container.querySelector("#btn-copy-diag").addEventListener("click", () => { if (lastDiag) navigator.clipboard?.writeText(lastDiag).then(() => toast("Copied connection report!")); });

  container.querySelector("#btn-whats-new").addEventListener("click", () => openWhatsNewModal(false));

  container.querySelector("#btn-check-update").addEventListener("click", async () => {
    const lbl = container.querySelector("#update-status-text");
    lbl.textContent = "Checking for updates…";
    try {
      const res = await invoke("check_app_update");
      if (res.hasUpdate) {
        lbl.innerHTML = `Update available: <b>v${esc(res.latestVersion)}</b>!`;
        openUpdateInstallModal(res, false);
      } else lbl.textContent = `You're up to date (v${res.currentVersion}).`;
    } catch { lbl.textContent = "Couldn't check for updates right now."; }
  });

  container.querySelector("#btn-check-rotator").addEventListener("click", async () => {
    const lbl = container.querySelector("#update-status-text");
    lbl.textContent = "Checking latest testing rotator…";
    try {
      const res = await invoke("check_rotator_update");
      lbl.textContent = `Latest testing build: v${res.latestVersion}`;
      openUpdateInstallModal(res, true);
    } catch {
      lbl.textContent = "Couldn't reach the testing rotator channel right now.";
    }
  });
}

function openUpdateInstallModal(res, isRotator = false) {
  let installing = false;
  let unlistenProg = null;
  const notesHtml = Array.isArray(res.notes) && res.notes.length
    ? `<ul class="whats-new-list">${res.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`
    : "";
  openModal({
    title: isRotator ? `Install Rotator v${res.latestVersion}?` : `Update to v${res.latestVersion}?`,
    html: `
      ${isRotator ? `<div class="whats-new-badge" style="margin-bottom:8px">PRE-RELEASE TESTING BUILD</div>` : ""}
      <p style="margin:0;color:var(--muted);font-size:13.5px;line-height:1.5">
        ${isRotator
          ? `This is a rolling development build (${fmtBytes(res.exeSize) || "installer"}). It may contain experimental changes before stable release.`
          : `A verified update is ready to download and install (${fmtBytes(res.exeSize) || "installer"}).`}
      </p>
      ${notesHtml}
      <div id="upd-prog-wrap" class="update-progress-wrap hidden">
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted)">
          <span id="upd-prog-lbl">Downloading verified installer…</span>
          <b id="upd-prog-pct" style="color:#fff">0%</b>
        </div>
        <div class="update-progress-track"><div id="upd-prog-fill" class="update-progress-fill"></div></div>
      </div>
    `,
    actions: [
      { label: "Cancel", cls: "btn-ghost", onClick: () => { if (!installing) closeModal(); } },
      {
        label: isRotator ? "Install Rotator" : "Install Now",
        cls: "btn-primary",
        onClick: async () => {
          if (installing) return;
          installing = true;
          const wrap = $("upd-prog-wrap");
          if (wrap) wrap.classList.remove("hidden");
          unlistenProg = await listen("updater:progress", (ev) => {
            const pct = Math.max(0, Math.min(100, Number(ev.payload?.percent || 0)));
            const fill = $("upd-prog-fill");
            const pctEl = $("upd-prog-pct");
            const lblEl = $("upd-prog-lbl");
            if (fill) fill.style.width = `${pct}%`;
            if (pctEl) pctEl.textContent = `${pct}%`;
            if (lblEl) lblEl.textContent = pct >= 100 ? "Launching installer…" : "Downloading & verifying SHA-256…";
          });
          try {
            await invoke("install_app_update", {
              expectedSha256: res.sha256 || "",
              downloadUrl: res.downloadUrl || null,
              assetName: res.assetName || null,
            });
          } catch (e) {
            installing = false;
            if (unlistenProg) { try { unlistenProg(); } catch {} unlistenProg = null; }
            toast(`Update failed: ${e}`);
            closeModal();
          }
        },
      },
    ],
  });
}

function openWhatsNewModal(persistSeen = true) {
  const ver = state.appVersion || APP_WHATS_NEW.version;
  openModal({
    title: `What's New in Nanami Anime v${ver}`,
    html: `
      <div class="whats-new-badge">${esc(APP_WHATS_NEW.headline)}</div>
      <ul class="whats-new-list">
        ${APP_WHATS_NEW.notes.map((n) => `<li>${esc(n)}</li>`).join("")}
      </ul>
    `,
    actions: [
      {
        label: "Got It",
        cls: "btn-primary",
        onClick: () => {
          if (persistSeen) {
            state.lastSeenVersion = ver;
            saveStore("lastSeenVersion", ver);
          }
          closeModal();
        },
      },
    ],
  });
}

async function runStartupNotices() {
  const notice = await fetchRemoteNotice("anime-desktop", state.appVersion).catch(() => null);
  const dismissed = new Set(Array.isArray(state.dismissedNotices) ? state.dismissedNotices : []);
  const shouldShowWhatsNew = Boolean(state.appVersion && state.lastSeenVersion !== state.appVersion);

  const openNoticeModal = (n) => {
    const isForce = n.type === "force_update";
    const isSoftUpdate = n.type === "soft_update";
    const actions = [];
    if (!isForce) {
      actions.push({
        label: n.dismissLabel || "Dismiss",
        cls: "btn-ghost",
        onClick: () => {
          if (!dismissed.has(n.id)) {
            state.dismissedNotices = [...dismissed, n.id].slice(-40);
            saveStore("dismissedNotices", state.dismissedNotices);
          }
          closeModal();
          if (shouldShowWhatsNew && state.lastSeenVersion !== state.appVersion) openWhatsNewModal(true);
        },
      });
    }
    if (isForce || isSoftUpdate) {
      actions.push({
        label: n.ctaLabel || "Update Now",
        cls: "btn-primary",
        onClick: async () => {
          try {
            const meta = await invoke("check_app_update");
            if (meta?.sha256) {
              closeModal();
              openUpdateInstallModal(meta, false);
              return;
            }
          } catch {}
          if (n.ctaUrl) invoke("open_external_url", { url: n.ctaUrl }).catch(() => {});
          else toast("Could not fetch update package right now.");
        },
      });
    } else if (n.ctaUrl) {
      actions.push({
        label: n.ctaLabel || "Learn More",
        cls: "btn-primary",
        onClick: () => {
          invoke("open_external_url", { url: n.ctaUrl }).catch(() => {});
          if (!dismissed.has(n.id)) {
            state.dismissedNotices = [...dismissed, n.id].slice(-40);
            saveStore("dismissedNotices", state.dismissedNotices);
          }
          closeModal();
        },
      });
    }

    openModal({
      title: n.title || (isForce ? "Update Required" : "Announcement"),
      html: `
        ${isForce ? `<div class="whats-new-badge" style="margin-bottom:8px">REQUIRED UPDATE</div>` : ""}
        <div style="font-size:13.5px;color:#DDE0EA;line-height:1.55;white-space:pre-line">${esc(n.message || "")}</div>
      `,
      actions,
      blockBackdrop: isForce,
    });
  };

  if (notice && notice.type === "force_update") {
    openNoticeModal(notice);
    return;
  }
  if (shouldShowWhatsNew) {
    openWhatsNewModal(true);
    return;
  }
  if (notice && !dismissed.has(notice.id)) {
    openNoticeModal(notice);
  }
}

async function completeAniListToken(token) {
  const viewer = await fetchAniListViewer(token);
  const acc = { id: viewer.id, token, user: viewer };
  state.anilistAccounts = [...state.anilistAccounts.filter((a) => String(a.id) !== String(viewer.id)), acc];
  state.activeAniListId = viewer.id;
  state.userLists = null;
  await saveStore("anilistAccounts", state.anilistAccounts);
  await saveStore("activeAniListId", viewer.id);
  closeModal();
  updateRailUI();
  updateTopbar();
  await ensureUserListsLoaded(true);
  renderCurrentView();
  toast(`Connected to AniList as @${viewer.name}!`);
}

function openAniListAuthModal(clearCookies = false) {
  const freshCookies = Boolean(clearCookies || state.anilistAccounts.length > 0);
  const randomNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

  const startFlow = async (inApp) => {
    const nonce = randomNonce();
    const authorizeUrlTemplate =
      `https://anilist.co/api/v2/oauth/authorize?client_id=${ANILIST_CLIENT_ID}` +
      `&redirect_uri=${encodeURIComponent(ANILIST_REDIRECT_URI)}` +
      `&response_type=code&state=desktop_{PORT}_${nonce}`;

    openModal({
      title: inApp ? "Sign in to AniList" : "Waiting for Browser Sign-In",
      html: `
        <div style="display:flex;flex-direction:column;align-items:center;gap:12px;padding:12px 0;text-align:center">
          <div class="spinner"></div>
          <div style="font-size:13.5px;color:#fff;font-weight:700">${inApp ? "Complete sign-in in the AniList window…" : "Approve Nanami Anime in your browser…"}</div>
          <div style="font-size:12px;color:var(--muted);line-height:1.5">${inApp ? "The sign-in window will close automatically once approved." : "Your browser will hand off right back to Nanami Anime automatically."}</div>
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

    try {
      const res = await invoke("oauth_loopback_flow", {
        authorizeUrlTemplate,
        path: "/oauth-callback",
        preferredPort: null,
        inApp,
        clearCookies: freshCookies,
        popupTitle: "Sign in to AniList",
      });
      if (res?.cancelled) {
        closeModal();
        return;
      }
      if (res?.error) throw new Error(res.error);
      if (!res?.code || !String(res.state || "").endsWith(`_${nonce}`)) {
        throw new Error("Sign-in couldn't be verified. Please try again.");
      }
      const token = await exchangeAniListCode(res.code);
      await completeAniListToken(token);
    } catch (e) {
      closeModal();
      const msg = String(e?.message || e || "");
      if (!/cancel/i.test(msg)) toast(`AniList sign-in failed: ${msg}`);
    }
  };

  openModal({
    title: "Connect AniList Account",
    html: `
      <p style="margin:0 0 12px;color:var(--muted);font-size:13px;line-height:1.5">
        Sync your watchlists, episode progress, ratings, and AniList Social automatically.
      </p>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button id="al-btn-inapp" class="btn-primary btn-full">${svgIcon("accountCircle", 18)}<span>Sign In In-App</span></button>
        <button id="al-btn-browser" class="btn-teal btn-full">${svgIcon("playCircleOutline", 18)}<span>Continue in Browser</span></button>
      </div>
      <div style="margin-top:12px;text-align:center">
        <button id="al-manual-toggle" class="text-link-orange" style="color:var(--muted);font-size:11.5px;font-weight:600">Sign in with access token instead</button>
      </div>
      <div id="al-manual-box" class="hidden" style="margin-top:10px;display:flex;flex-direction:column;gap:8px">
        <input id="al-token-input" class="modal-input" type="password" placeholder="Paste AniList access token…" />
        <button id="al-manual-submit" class="btn-ghost btn-full">Connect with Token</button>
      </div>
    `,
    actions: [{ label: "Cancel", cls: "btn-ghost", onClick: closeModal }],
    onMount(root) {
      root.querySelector("#al-btn-inapp").addEventListener("click", () => startFlow(true));
      root.querySelector("#al-btn-browser").addEventListener("click", () => startFlow(false));
      root.querySelector("#al-manual-toggle").addEventListener("click", () => {
        root.querySelector("#al-manual-box").classList.toggle("hidden");
      });
      root.querySelector("#al-manual-submit").addEventListener("click", async () => {
        let raw = (root.querySelector("#al-token-input")?.value || "").trim();
        const m = /access_token=([^&]+)/.exec(raw);
        if (m) raw = decodeURIComponent(m[1]);
        if (!raw) { toast("Please paste your AniList token."); return; }
        try { await completeAniListToken(raw); } catch (e) { toast(`Invalid token: ${e.message}`); }
      });
    },
  });
}

async function toggleEpisodeWatched(anime, epNum, watched) {
  if (state.settings.doNotTrackNsfw && anime.isAdult) return;
  const pk = progressKey(anime.id, epNum);
  if (watched) {
    state.progress[pk] = { animeId: anime.id, epNum, position: 1, duration: 1, completed: true, updatedAt: Date.now(), anime: leanAnimeForProgress(anime) };
    if (activeToken()) {
      const status = anime.episodesCount && epNum >= anime.episodesCount ? "COMPLETED" : "CURRENT";
      saveAniListEntry(anime.id, { status, progress: epNum }, activeToken()).catch(() => {});
      invalidateUserListsDiskCache(activeUser()?.id);
      invalidateDetailDiskCache(anime.id);
      state.userLists = null;
    }
  } else {
    delete state.progress[pk];
  }
  await saveStore("progress", state.progress);
}

function leanAnimeForProgress(a) {
  if (!a) return null;
  return {
    id: a.id, idMal: a.idMal || null, title: a.title, romaji: a.romaji || "",
    poster: a.poster || null, banner: a.banner || null, format: a.format || "TV",
    status: a.status || "", episodesCount: a.episodesCount || 0,
    season: a.season || "", seasonYear: a.seasonYear || "",
    averageScore: a.averageScore || 0, genres: a.genres || [],
    isAdult: !!a.isAdult, hasEnglishDub: !!a.hasEnglishDub,
  };
}

async function queueAnimeDownload(anime, mapping, ep, silent = false) {
  try {
    state.vaultMeta[`al${anime.id}`] = { anime, mapping };
    saveStore("vaultMeta", state.vaultMeta);
    const sources = await findAnimeSources(anime, mapping, ep.number, state.settings.preferDub, state.settings.preferredQuality);
    if (!sources.length) { if (!silent) toast("No downloadable sources found."); return; }
    const best = sources[0];
    const item = {
      key: `al${anime.id}_e${ep.number}`,
      seriesId: `al${anime.id}`,
      title: anime.title,
      kind: "ANIME",
      poster: anime.poster,
      season: mapping.seasonNumber || 1,
      episode: ep.number,
      episodeTitle: ep.title,
      state: "QUEUED",
      message: "Starting…",
      filePath: null,
      progress: null,
      coveredEpisodes: [],
      segmentLabel: null,
      sourceKey: best.infoHash ? `bt:${best.infoHash.toLowerCase()}:${best.fileIdx ?? -1}` : null,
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
    if (!silent) toast(`Downloading Ep ${ep.number} of ${anime.title}`);
    refreshDownloads();
  } catch (e) { if (!silent) toast(`Download failed: ${e}`); }
}

// ============================================================================
// Windows SMTC + Slow-Buffering "Download Instead" + Playback Engine
// ============================================================================
function syncSmtcMetadata() {
  const p = state.player;
  if (!p.active || !p.anime) return;
  const sub = p.episode ? `Episode ${p.episode.number} · ${p.episode.title}` : (p.anime.format || "Nanami Anime");
  invoke("smtc_update_metadata", {
    title: p.anime.title || "Nanami Anime",
    subtitle: sub,
    artworkUrl: p.anime.poster || p.anime.banner || null,
    hasNext: !!getAdjacentEpisode(1),
    hasPrev: !!getAdjacentEpisode(-1),
  }).catch(() => {});
}

function syncSmtcPlayback(forceStatus = null) {
  const p = state.player;
  const status = forceStatus || (!p.active ? "closed" : (!p.mpv?.ready ? "changing" : (p.mpv.paused ? "paused" : "playing")));
  if (status === p.lastSmtcStatus) return;
  p.lastSmtcStatus = status;
  if (status === "closed") invoke("smtc_clear").catch(() => {});
  else invoke("smtc_update_playback", { status }).catch(() => {});
}

function getPromotedDownload() {
  const p = state.player;
  if (!p.anime || !p.episode) return null;
  const key = p.promotedDownloadKey || `al${p.anime.id}_e${p.episode.number}`;
  return state.downloads.find((d) => d.key === key) || null;
}

function computeSlowBufferMessage() {
  const p = state.player;
  if (!p.active || p.offlinePath || p.errorText || p.slowBufferDismissed) return null;
  const dl = getPromotedDownload();
  if (dl?.state === "COMPLETE" && dl.filePath) {
    return {
      msg: `Episode ${p.episode?.number || ""} finished downloading! Ready to play offline.`,
      offlineReady: true,
      downloading: false,
      filePath: dl.filePath,
    };
  }
  if (dl && ["DOWNLOADING", "QUEUED", "WAITING_FOR_NETWORK"].includes(dl.state)) {
    const pct = dl.progress?.total > 0 ? Math.min(100, Math.round((dl.progress.bytes / dl.progress.total) * 100)) : 0;
    const spd = dl.progress?.speedBps > 0 ? ` · ${fmtBytes(dl.progress.speedBps)}/s` : "";
    return {
      msg: dl.state === "WAITING_FOR_NETWORK"
        ? `Offline download paused (${pct}%) · Waiting for connection…`
        : `Downloading offline copy (${pct}%${spd})…`,
      offlineReady: false,
      downloading: true,
    };
  }
  if (!p.slowBufferActive) return null;
  const bps = p.lastStreamStats?.speedBps || (p.mpv?.cacheSpeedBps || 0);
  // Never display raw fast speed (>= 1 MB/s) in a slow-buffering message!
  const speedTag = bps > 0 && bps < 1024 * 1024 ? ` (${fmtBytes(bps)}/s)` : "";
  return {
    msg: `Taking a while to buffer${speedTag}. Download instead for smooth offline playback?`,
    offlineReady: false,
    downloading: false,
  };
}

function evaluateSlowBuffering() {
  const p = state.player;
  if (!p.active || p.offlinePath || p.errorText || p.slowBufferDismissed) return;
  const now = Date.now();
  const bps = p.lastStreamStats?.speedBps || (p.mpv?.cacheSpeedBps || 0);

  if (!p.mpv?.ready) {
    if (!p.loadStartedAt) p.loadStartedAt = now;
    const elapsed = now - p.loadStartedAt;
    const threshold = bps >= 1024 * 1024 ? 28000 : (bps > 0 && bps < 320 * 1024 ? 11000 : 16000);
    if (elapsed >= threshold && !p.slowBufferActive) {
      p.slowBufferActive = true;
      updateSlowBufferUI();
    }
    return;
  }

  if (p.mpv.buffering && !p.mpv.paused && !p.mpv.eof) {
    if (!p.stallStartedAt) {
      p.stallStartedAt = now;
      p.stallTimestamps = [...(p.stallTimestamps || []).filter((t) => now - t <= 75000), now];
    }
    if ((now - p.stallStartedAt >= 8000 || p.stallTimestamps.length >= 3) && !p.slowBufferActive) {
      p.slowBufferActive = true;
      updateSlowBufferUI();
      if (p.fullscreen) pulseFullscreenDeck();
    }
  } else {
    p.stallStartedAt = 0;
  }
}

async function triggerDownloadInstead() {
  const p = state.player;
  if (!p.active || !p.anime || !p.episode) return;
  const src = p.selectedSource || p.sources[0];
  if (!src) { toast("No downloadable source selected."); return; }
  const dlKey = `al${p.anime.id}_e${p.episode.number}`;
  p.promotedDownloadKey = dlKey;
  state.vaultMeta[`al${p.anime.id}`] = { anime: p.anime, mapping: p.mapping };
  saveStore("vaultMeta", state.vaultMeta);
  const item = {
    key: dlKey,
    seriesId: `al${p.anime.id}`,
    title: p.anime.title,
    kind: "ANIME",
    poster: p.anime.poster,
    season: p.mapping?.seasonNumber || 1,
    episode: p.episode.number,
    episodeTitle: p.episode.title,
    state: "QUEUED",
    message: "Starting offline download…",
    filePath: null,
    progress: null,
    coveredEpisodes: [],
    segmentLabel: null,
    sourceKey: src.infoHash ? `bt:${src.infoHash.toLowerCase()}:${src.fileIdx ?? -1}` : null,
    requestedAt: Date.now(),
    metadata: {},
    magnetUri: streamMagnet(src),
    directUrl: src.url && src.url.startsWith("https://") ? src.url : null,
    preferredFileIdx: src.fileIdx ?? null,
    filenameHint: src.behaviorHints?.filename || null,
  };
  try {
    await invoke("vault_promote_stream_download", { item });
    toast(`Downloading Ep ${p.episode.number} for offline playback!`);
    refreshDownloads(true);
    updateSlowBufferUI();
  } catch (e) {
    toast(`Could not start download: ${e}`);
  }
}

async function switchToPromotedOfflineCopy() {
  const p = state.player;
  const dl = getPromotedDownload();
  if (!dl?.filePath || !p.active) return;
  p.offlinePath = dl.filePath;
  p.selectedSource = null;
  p.slowBufferActive = false;
  p.slowBufferDismissed = true;
  if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }
  await invoke("torrent_stop_stream").catch(() => {});
  updateSlowBufferUI();
  toast("Switched to offline copy!");
  await loadIntoMpv(dl.filePath, p.sessionId);
}

let lastSlowBarKey = "";
function updateSlowBufferUI() {
  const bar = $("slow-buffer-bar");
  if (!bar) return;
  const p = state.player;
  const info = (!p.minimized && !p.fullscreen) ? computeSlowBufferMessage() : null;
  if (!info) {
    if (lastSlowBarKey !== "") {
      lastSlowBarKey = "";
      bar.classList.add("hidden");
      bar.innerHTML = "";
      syncMpvRect(true);
    }
    return;
  }
  const key = `${info.offlineReady ? "R" : info.downloading ? "D" : "S"}:${info.msg}`;
  if (key === lastSlowBarKey) return;
  lastSlowBarKey = key;
  bar.classList.toggle("ready", !!info.offlineReady);
  bar.classList.remove("hidden");
  bar.innerHTML = `
    <span class="slow-buffer-msg">${esc(info.msg)}</span>
    <div class="slow-buffer-actions">
      ${info.offlineReady
        ? `<button id="slow-btn-play-off" class="btn-teal btn-sm">Play Offline Copy</button>`
        : `<button id="slow-btn-dl" class="btn-primary btn-sm" ${info.downloading ? "disabled" : ""}>${info.downloading ? "Downloading…" : "Download Instead"}</button>
           <button id="slow-btn-src" class="btn-ghost btn-sm">Switch Source</button>`}
      <button id="slow-btn-close" class="icon-muted-btn" title="Dismiss">${svgIcon("close", 16)}</button>
    </div>
  `;
  bar.querySelector("#slow-btn-play-off")?.addEventListener("click", switchToPromotedOfflineCopy);
  bar.querySelector("#slow-btn-dl")?.addEventListener("click", triggerDownloadInstead);
  bar.querySelector("#slow-btn-src")?.addEventListener("click", () => openPlayerSheet("sources"));
  bar.querySelector("#slow-btn-close")?.addEventListener("click", () => {
    p.slowBufferDismissed = true;
    p.slowBufferActive = false;
    updateSlowBufferUI();
  });
  syncMpvRect(true);
}

function updatePersistentProgressBar() {
  const p = state.player;
  const el = $("fullscreen-thin-progress");
  if (!el) return;
  const show = Boolean(state.settings.persistentProgress && p.active && !p.minimized && !p.fullscreen && p.mpv?.ready);
  el.classList.toggle("hidden", !show);
}

function showOpeningAdvisory(anime) {
  const p = state.player;
  if (p.advisoryTimer) clearTimeout(p.advisoryTimer);
  const adv = deriveAnimeAdvisory(anime);
  const strip = $("watch-advisory-strip");
  strip.className = `watch-advisory-strip ${adv.level === "mature" ? "mature" : (adv.badge === "PG" || adv.badge === "G" ? "general" : "")}`;
  strip.innerHTML = `<div class="adv-rated">RATED ${esc(adv.badge)}</div><div class="adv-warn">${esc(adv.summary)}</div>`;
  strip.classList.remove("hidden");
  syncMpvRect(true);
  p.advisoryTimer = setTimeout(() => { strip.classList.add("hidden"); syncMpvRect(true); }, 3800);
}

async function startAnimePlayback(anime, epNum = 1, existingMapping = null, { forceSubFallback = false } = {}) {
  const p = state.player;
  if (p.active && p.mpv?.ready && p.mpv.duration > 5 && p.mpv.position > 1) {
    recordPlaybackProgress(p.mpv.position, p.mpv.duration, true);
  }
  const sid = (p.sessionId = (p.sessionId || 0) + 1);
  clearNextCountdown();
  if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }
  if (p.advisoryTimer) { clearTimeout(p.advisoryTimer); p.advisoryTimer = null; }
  $("watch-advisory-strip").classList.add("hidden");
  closePlayerSheet();
  if (p.clip?.exporting) invoke("mpv_cancel_clip").catch(() => {});
  closeClipStudio();
  if (p.pip) await togglePip(false);
  await invoke("mpv_stop").catch(() => {});
  await invoke("torrent_stop_stream").catch(() => {});
  if (p.sessionId !== sid) return;

  const mapping = existingMapping || await fetchAnimeMappingAndEpisodes(anime);
  if (p.sessionId !== sid) return;
  const ep = mapping.episodes.find((e) => e.number === epNum) || { number: epNum, title: `Episode ${epNum}` };

  p.active = true;
  p.minimized = false;
  p.drawerOverviewExpanded = false;
  p.scrubbing = false;
  p.anime = anime;
  p.mapping = mapping;
  p.episode = ep;
  p.sources = [];
  p.selectedSource = null;
  p.sourceIdx = 0;
  p.attemptedIndices = new Set();
  p.torrentId = null;
  p.segments = [];
  p.segmentsRenderedForDur = 0;
  p.lastActiveSegKey = null;
  p.extSubs = [];
  p.activeExtSubUrl = null;
  p.upNextDismissed = false;
  p.errorText = null;
  p.prebufferPct = 0;
  p.loadStartedAt = Date.now();
  p.stallStartedAt = 0;
  p.stallTimestamps = [];
  p.lastStreamStats = null;
  p.slowBufferActive = false;
  p.slowBufferDismissed = false;
  p.promotedDownloadKey = null;
  p.tempSubMode = !!forceSubFallback;
  p.lastContextKey = "";
  const wantDub = state.settings.preferDub && !forceSubFallback;
  p.loadingText = `Finding fastest ${wantDub ? "Dub" : "Sub"} source…`;
  p.loadingSub = "";
  p.mpv = { ...p.mpv, ready: false, position: 0, duration: 0, buffered: 0, eof: false, paused: false, buffering: true, speed: state.settings.defaultSpeed || 1.0 };

  lastSlowBarKey = "";
  $("slow-buffer-bar")?.classList.add("hidden");
  renderSeekbarSegments();
  updateWatchOverlayUI();
  renderWatchDrawer();
  syncSmtcMetadata();
  syncSmtcPlayback("changing");

  // Fetch AniSkip & OpenSubtitles for BOTH offline and online playback!
  findAniSkipSegments(mapping.malId || anime.idMal, ep.number).then((segs) => {
    if (state.player.sessionId === sid && state.player.anime?.id === anime.id && state.player.episode?.number === ep.number) {
      p.segments = segs;
      p.segmentsRenderedForDur = 0;
      renderSeekbarSegments();
    }
  });
  findAnimeSubtitles(anime, mapping, ep.number).then((subs) => {
    if (state.player.sessionId === sid && state.player.anime?.id === anime.id && state.player.episode?.number === ep.number) p.extSubs = subs;
  });

  const dlKey = `al${anime.id}_e${ep.number}`;
  const offline = await invoke("vault_get_completed", {
    key: dlKey, seriesId: `al${anime.id}`, season: mapping.seasonNumber || 1, episode: ep.number,
  }).catch(() => null);
  if (p.sessionId !== sid || !p.active) return;

  if (offline && offline.filePath) {
    p.offlinePath = offline.filePath;
    p.loadingText = "Opening saved offline episode…";
    updateWatchOverlayUI();
    await loadIntoMpv(offline.filePath, sid);
    return;
  }

  p.offlinePath = null;

  try {
    const sources = await findAnimeSources(anime, mapping, ep.number, wantDub, state.settings.preferredQuality);
    if (p.sessionId !== sid || !p.active || p.anime?.id !== anime.id || p.episode?.number !== ep.number) return;
    p.sources = sources;
    const hasDubSource = sources.some((s) => streamIsDub(s));
    if (hasDubSource) {
      anime.hasEnglishDub = true;
      saveStore("knownDubIds", recordKnownDub(anime.id));
    }
    if (!sources.length) {
      p.errorText = "No playable streams found for this episode right now.";
      updateWatchOverlayUI();
      return;
    }

    // Undubbed episode handling when user prefers English Dub!
    if (wantDub && !hasDubSource) {
      if (state.settings.autoFallbackSub) {
        p.tempSubMode = true;
        toast(`Episode ${ep.number} isn't dubbed yet. Playing Japanese (Sub).`);
      } else {
        const dubInfo = getDubScheduleInfo(anime, state.dubSchedule);
        const etaLine = (dubInfo?.nextDubEpisode === ep.number && dubInfo?.nextDubAiringAt > Math.floor(Date.now() / 1000))
          ? `<div style="margin-top:6px;color:var(--teal);font-weight:700;font-size:12.5px">Expected English Dub in ${fmtCountdown(dubInfo.nextDubAiringAt)}</div>`
          : "";
        p.loadingText = `Episode ${ep.number} isn't dubbed yet`;
        p.loadingSub = "Choose how you'd like to continue.";
        updateWatchOverlayUI();
        openModal({
          title: `Episode ${ep.number} Isn't Dubbed Yet`,
          html: `
            <p style="margin:0;color:var(--muted);font-size:13.5px;line-height:1.5">
              No English Dub source is available for <b>${esc(anime.title)} · Episode ${ep.number}</b> yet. Would you like to watch this episode in Japanese with English subtitles?
            </p>
            ${etaLine}
          `,
          actions: [
            {
              label: "Go Back",
              cls: "btn-ghost",
              onClick: () => { closeModal(); closePlayer(); },
            },
            {
              label: "Watch in Japanese (Sub)",
              cls: "btn-primary",
              onClick: () => {
                closeModal();
                if (state.player.sessionId !== sid || !state.player.active) return;
                p.tempSubMode = true;
                openSourceAtIndex(0);
              },
            },
          ],
          blockBackdrop: true,
        });
        return;
      }
    }

    const mem = state.sourceMemory[`${anime.id}:${wantDub && hasDubSource ? "dub" : "sub"}`];
    let startIdx = 0;
    if (mem?.infoHash) {
      const i = sources.findIndex((s) => s.infoHash && s.infoHash.toLowerCase() === mem.infoHash);
      if (i >= 0) startIdx = i;
    }
    await openSourceAtIndex(startIdx);
  } catch {
    p.errorText = "Couldn't load streams right now. Please try again.";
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
  p.loadStartedAt = Date.now();
  p.stallStartedAt = 0;
  p.stallTimestamps = [];
  p.lastStreamStats = null;
  p.slowBufferActive = false;
  p.slowBufferDismissed = false;
  updateSlowBufferUI();
  if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }

  if (userPicked && p.anime) {
    state.sourceMemory[`${p.anime.id}:${state.settings.preferDub && !p.tempSubMode ? "dub" : "sub"}`] = {
      infoHash: src.infoHash ? src.infoHash.toLowerCase() : null,
      quality: streamQuality(src) || null,
    };
    saveStore("sourceMemory", state.sourceMemory);
  }

  try {
    if (src.url && src.url.startsWith("https://")) {
      p.loadingText = `Starting Episode ${p.episode?.number || ""}…`;
      p.loadingSub = "";
      updateWatchOverlayUI();
      await loadIntoMpv(src.url, sid);
      if (Array.isArray(src.subtitles) && src.subtitles.length && p.sessionId === sid && p.active) {
        p.extSubs = [...src.subtitles, ...(p.extSubs || [])];
        invoke("mpv_add_external_sub", { url: src.subtitles[0].url }).catch(() => {});
      }
    } else {
      const magnet = streamMagnet(src);
      if (!magnet) throw new Error("This source isn't available right now.");
      p.loadingText = `Connecting to Source ${idx + 1}…`;
      p.loadingSub = "";
      updateWatchOverlayUI();
      const info = await invoke("torrent_start_stream", {
        magnetUri: magnet,
        fileIdx: src.fileIdx ?? null,
        filenameHint: src.behaviorHints?.filename || null,
        season: p.mapping?.seasonNumber || 1,
        episode: p.episode?.number || 1,
      });
      if (p.sessionId !== sid || p.selectedSource !== src || !p.active) {
        if (!p.active) invoke("torrent_stop_stream").catch(() => {});
        return;
      }
      p.torrentId = info.torrentId;
      p.loadingText = `Buffering Episode ${p.episode?.number || ""}`;
      p.loadingSub = "Finding peers…";
      updateWatchOverlayUI();
      p.statsInterval = setInterval(async () => {
        if (p.sessionId !== sid || !p.active || p.torrentId == null) return;
        const st = await invoke("torrent_stream_stats", { torrentId: p.torrentId }).catch(() => null);
        if (!st || p.sessionId !== sid || !p.active) return;
        const speedBps = Math.max(0, Math.round((st.downloadSpeedMbps || 0) * 1024 * 1024));
        p.lastStreamStats = { speedBps, peers: st.peers || 0, percent: st.percent || 0 };
        if (!p.mpv.ready) {
          p.prebufferPct = Math.min(99, Math.round(st.percent || 0));
          // Single clean speed display: line 1 = episode & %, line 2 = speed & peers ONCE!
          p.loadingText = p.prebufferPct > 0
            ? `Buffering Episode ${p.episode?.number || ""} (${p.prebufferPct}%)`
            : `Buffering Episode ${p.episode?.number || ""}…`;
          const subBits = [
            speedBps > 0 ? `${fmtBytes(speedBps)}/s` : null,
            st.peers > 0 ? `${st.peers} ${st.peers === 1 ? "peer" : "peers"}` : null,
          ].filter(Boolean);
          p.loadingSub = subBits.join(" · ") || "Connecting to peers…";
          $("video-status-text").textContent = p.loadingText;
          $("video-status-sub").textContent = p.loadingSub;
          $("video-prebuffer-wrap").classList.remove("hidden");
          $("video-prebuffer-fill").style.width = `${p.prebufferPct}%`;
        }
        evaluateSlowBuffering();
      }, 1000);
      await loadIntoMpv(info.streamUrl, sid);
    }
  } catch {
    if (p.sessionId !== sid || !p.active) return;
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
    p.errorText = "Couldn't start playback. Try another source or switch Sub/Dub.";
    updateWatchOverlayUI();
  }
}

async function loadIntoMpv(urlOrPath, sid = state.player.sessionId) {
  const p = state.player;
  if (!p.active || p.sessionId !== sid) return;
  const pk = progressKey(p.anime.id, p.episode.number);
  const prev = state.progress[pk];
  const resumeSec = state.settings.rememberPosition && prev && !prev.completed && prev.position >= 5 ? prev.position : 0;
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
  if (p.active && p.mpv?.ready && p.mpv.duration > 5 && p.mpv.position > 1) {
    recordPlaybackProgress(p.mpv.position, p.mpv.duration, true);
  }
  p.sessionId = (p.sessionId || 0) + 1;
  if (p.clip?.exporting) invoke("mpv_cancel_clip").catch(() => {});
  closeClipStudio();
  clearNextCountdown();
  if (p.statsInterval) { clearInterval(p.statsInterval); p.statsInterval = null; }
  if (p.advisoryTimer) { clearTimeout(p.advisoryTimer); p.advisoryTimer = null; }
  if (p.fsHideTimer) { clearTimeout(p.fsHideTimer); p.fsHideTimer = null; }
  p.active = false;
  p.minimized = false;
  p.slowBufferActive = false;
  p.slowBufferDismissed = false;
  lastSlowBarKey = "";
  $("slow-buffer-bar")?.classList.add("hidden");
  if (p.pip) { p.pip = false; setPipHudVisible(false); await invoke("mpv_set_pip", { enabled: false, title: null }).catch(() => {}); }
  if (p.fullscreen) { p.fullscreen = false; invoke("mpv_set_fullscreen_flag", { fullscreen: false }).catch(() => {}); setFsHudVisible(false); }
  syncSmtcPlayback("closed");
  await invoke("mpv_stop").catch(() => {});
  await invoke("torrent_stop_stream").catch(() => {});
  updatePersistentProgressBar();
  updateWatchOverlayUI();
  syncMpvRect(true);
}

async function minimizePlayer(mini) {
  const p = state.player;
  if (!p.active) return;
  if (mini && p.clip?.exporting) {
    toast("Wait for clip export to finish first.");
    return;
  }
  if (mini && p.clip) closeClipStudio();
  if (!mini && p.pip) await togglePip(false);
  if (mini && p.fullscreen) await toggleFullscreen(false);
  p.minimized = mini;
  updatePersistentProgressBar();
  updateSlowBufferUI();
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
  const pipTitle = p.anime
    ? (p.episode ? `${p.anime.title} · Episode ${p.episode.number}` : p.anime.title)
    : "Nanami Anime";
  try {
    await invoke("mpv_set_pip", { enabled: next, title: pipTitle });
  } catch (e) {
    toast(typeof e === "string" ? e : "Could not toggle Picture-in-Picture.");
    return;
  }
  if (next && p.fullscreen) {
    p.fullscreen = false;
    setFsHudVisible(false);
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
  const title = p.anime
    ? (p.episode ? `${p.anime.title} · Ep ${p.episode.number}` : p.anime.title)
    : "Nanami Anime";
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
  const nextEp = getAdjacentEpisode(1);
  const seg = (p.segments || []).find((x) => (s.position || 0) >= x.start && (s.position || 0) < x.end);
  const activeSkipLabel = seg
    ? (seg.type === "op" ? "Skip Intro" : seg.type === "ed" ? "Skip Ending" : "Skip")
    : null;
  const upNextLabel = (p.nextCountdown != null && nextEp) ? `Play E${nextEp.number} (${p.nextCountdown}s)` : null;
  const slowInfo = computeSlowBufferMessage();
  return {
    title: p.anime?.title || "",
    subtitle: p.episode ? `Episode ${p.episode.number} · ${p.episode.title}` : (p.anime?.format || ""),
    position: s.position || 0,
    duration: s.duration || 0,
    buffered: s.buffered || 0,
    paused: !!s.paused,
    buffering: !!s.buffering,
    ready: !!s.ready,
    volume: s.volume ?? 100,
    muted: !!s.muted,
    hasPrev: !!getAdjacentEpisode(-1),
    hasNext: !!nextEp,
    segments: p.segments || [],
    activeSkipLabel,
    upNextLabel,
    slowBufferMsg: slowInfo?.msg || null,
    slowOfflineReady: !!slowInfo?.offlineReady,
    slowDownloading: !!slowInfo?.downloading,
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
  updatePersistentProgressBar();
  updateSlowBufferUI();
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

function getAdjacentEpisode(delta) {
  const p = state.player;
  if (!p.mapping || !p.episode) return null;
  const idx = p.mapping.episodes.findIndex((e) => e.number === p.episode.number);
  return idx >= 0 ? (p.mapping.episodes[idx + delta] || null) : null;
}

function handleMpvStateUpdate(snap) {
  const p = state.player;
  if (!p.active) return;
  const wasReady = p.mpv.ready;
  const wasPaused = p.mpv.paused;
  p.mpv = snap;

  // Auto-failover if libmpv reports a playback error!
  if (snap.error && !p.errorText) {
    if (!p.offlinePath && p.attemptedIndices.size < 4) {
      const nextIdx = p.sources.findIndex((_, i) => !p.attemptedIndices.has(i));
      if (nextIdx >= 0) {
        p.loadingText = "Stream interrupted, switching source…";
        p.loadingSub = "";
        updateWatchOverlayUI();
        openSourceAtIndex(nextIdx);
        return;
      }
    }
    p.errorText = snap.error;
    updateWatchOverlayUI();
    return;
  }

  if (snap.ready && !wasReady) {
    p.loadingText = "";
    p.errorText = null;
    p.stallStartedAt = 0;
    if (!getPromotedDownload()) {
      p.slowBufferActive = false;
      updateSlowBufferUI();
    }
    updateWatchOverlayUI();
    updatePersistentProgressBar();
    showOpeningAdvisory(p.anime);
    // Auto-select preferred audio language on dual-audio MKVs (respecting tempSubMode!)
    const tracks = snap.audioTracks || [];
    const wantDubNow = state.settings.preferDub && !p.tempSubMode;
    if (tracks.length >= 2) {
      const want = wantDubNow ? /^en/i : /^(ja|jp)/i;
      const match = tracks.find((t) => want.test(t.lang || "") || want.test(t.title || ""));
      if (match && !match.selected) invoke("mpv_set_audio_track", { id: match.id }).catch(() => {});
    }
    if (p.tempSubMode) {
      const subs = snap.subTracks || [];
      const engSub = subs.find((t) => /^en/i.test(t.lang || "") || /eng/i.test(t.title || ""));
      if (engSub && !engSub.selected) invoke("mpv_set_sub_track", { id: engSub.id }).catch(() => {});
    }
    syncMpvRect(true);
    if (p.fullscreen) pulseFullscreenDeck();
  }

  if (snap.duration > 0 && p.segments.length && p.segmentsRenderedForDur !== Math.round(snap.duration)) {
    p.segmentsRenderedForDur = Math.round(snap.duration);
    renderSeekbarSegments();
  }

  syncSmtcPlayback();
  evaluateSlowBuffering();
  if (!snap.eof && p.upNextDismissed && snap.duration > 10 && snap.position < snap.duration - 5) {
    p.upNextDismissed = false;
  }

  if (!p.scrubbing) {
    const durText = p.showRemaining && snap.duration > 0
      ? `-${fmtTime(Math.max(0, snap.duration - snap.position))}`
      : fmtTime(snap.duration);
    $("time-combined").textContent = `${fmtTime(snap.position)} / ${durText}`;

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
  if ($("ic-play-pause").dataset.st !== String(!!snap.paused)) {
    $("ic-play-pause").dataset.st = String(!!snap.paused);
    $("ic-play-pause").innerHTML = playSvg;
    $("mini-play-icon").innerHTML = playSvg;
  }
  const showTheaterBuf = Boolean(snap.ready && snap.buffering && !snap.paused);
  $("player-play-spinner")?.classList.toggle("hidden", !showTheaterBuf);
  $("ic-play-pause")?.classList.toggle("hidden", showTheaterBuf);

  const isMiniBuf = !snap.ready || (!!snap.buffering && !snap.paused);
  $("mini-buf-spinner").classList.toggle("hidden", !isMiniBuf);
  $("mini-play-icon").classList.toggle("hidden", isMiniBuf);
  const mutedKey = String(Boolean(snap.muted || snap.volume === 0));
  if ($("ic-volume").dataset.st !== mutedKey) {
    $("ic-volume").dataset.st = mutedKey;
    $("ic-volume").innerHTML = (snap.muted || snap.volume === 0) ? ICONS.volumeOff : ICONS.volumeUp;
  }
  if (document.activeElement !== $("volume-slider")) {
    $("volume-slider").value = String(Math.round(snap.muted ? 0 : (snap.volume ?? 100)));
  }

  // Wake fullscreen HUD once when entering an AniSkip OP/ED segment
  const activeSeg = (p.segments || []).find((s) => snap.position >= s.start && snap.position < s.end);
  const segKey = activeSeg ? `${activeSeg.type}:${Math.round(activeSeg.start)}` : null;
  if (segKey && segKey !== p.lastActiveSegKey && p.fullscreen && !p.fsHudVisible) {
    pulseFullscreenDeck();
  }
  p.lastActiveSegKey = segKey;

  // Reset _skipped flag if user seeked back before a segment
  for (const seg of p.segments || []) {
    if (seg._skipped && snap.position < seg.start - 2) seg._skipped = false;
  }

  updateContextBanner();
  if (p.clip) updateClipStudioPlayhead(snap);
  if (p.fullscreen && p.fsHudVisible) emitFsHudState();
  if (p.pip && p.pipHudVisible) emitPipHudState();

  if (state.settings.autoSkipOp && !snap.paused && p.segments.length) {
    const op = p.segments.find((s) => s.type === "op" && snap.position >= s.start && snap.position < s.end - 1);
    if (op && !op._skipped) { op._skipped = true; invoke("mpv_seek", { seconds: op.end }).catch(() => {}); }
  }

  if (snap.ready && snap.duration > 5 && snap.position > 1) {
    const justPaused = snap.paused && !wasPaused;
    recordPlaybackProgress(snap.position, snap.duration, justPaused || snap.eof);
  }

  if (snap.eof && state.settings.autoplay && p.nextCountdown == null && !p.upNextDismissed) {
    const nextEp = getAdjacentEpisode(1);
    if (nextEp) {
      p.nextCountdown = 8;
      updateContextBanner();
      if (p.fullscreen) pulseFullscreenDeck();
      if (p.pip && p.pipHudVisible) emitPipHudState();
      p.nextTimer = setInterval(() => {
        if (!p.active || p.nextCountdown == null) { clearNextCountdown(); return; }
        p.nextCountdown--;
        if (p.nextCountdown <= 0) { clearNextCountdown(); startAnimePlayback(p.anime, nextEp.number, p.mapping); }
        else {
          updateContextBanner();
          if (p.fullscreen && p.fsHudVisible) emitFsHudState();
        }
      }, 1000);
    }
  }
}

let lastPersistAt = 0;
function recordPlaybackProgress(posSec, durSec, forceFlush = false) {
  const p = state.player;
  if (!p.anime || !p.episode) return;
  if (state.settings.doNotTrackNsfw && p.anime?.isAdult) return;
  if (!state.settings.reportProgress && !state.settings.rememberPosition) return;
  const now = Date.now();
  const pk = progressKey(p.anime.id, p.episode.number);
  const prev = state.progress[pk];
  const wasCompleted = !!prev?.completed;
  const completed = posSec >= durSec * (state.settings.completionPct / 100);
  const newlyCompleted = completed && !wasCompleted;
  if (!forceFlush && !newlyCompleted && now - lastPersistAt < 4000) return;
  lastPersistAt = now;

  state.progress[pk] = {
    animeId: p.anime.id, epNum: p.episode.number, position: posSec, duration: durSec,
    completed: state.settings.reportProgress ? (wasCompleted || completed) : wasCompleted,
    updatedAt: now, anime: leanAnimeForProgress(p.anime),
  };
  if (state.settings.reportProgress && newlyCompleted && activeToken()) {
    const status = p.anime.episodesCount && p.episode.number >= p.anime.episodesCount ? "COMPLETED" : "CURRENT";
    saveAniListEntry(p.anime.id, { status, progress: p.episode.number }, activeToken()).catch(() => {});
    invalidateUserListsDiskCache(activeUser()?.id);
    invalidateDetailDiskCache(p.anime.id);
    state.userLists = null;
  }
  saveStore("progress", state.progress);
}

function updateWatchOverlayUI() {
  const p = state.player;
  if (p.errorText && p.fullscreen) {
    p.fullscreen = false;
    if (p.fsHideTimer) { clearTimeout(p.fsHideTimer); p.fsHideTimer = null; }
    setFsHudVisible(false);
  }
  $("watch-overlay").classList.toggle("hidden", !p.active || p.minimized);
  $("watch-overlay").classList.toggle("fullscreen-mode", p.fullscreen);
  $("left-rail").classList.toggle("hidden", p.active && p.fullscreen && !p.minimized);
  $("miniplayer").classList.toggle("hidden", !p.active || !p.minimized);
  $("app").classList.toggle("has-miniplayer", p.active && p.minimized);
  $("watch-drawer").classList.toggle("collapsed", !p.drawerOpen || p.fullscreen);
  $("ic-fullscreen").innerHTML = p.fullscreen ? ICONS.fullscreenExit : ICONS.fullscreen;
  $("btn-player-pip")?.classList.toggle("active", !!p.pip);
  updateRailUI();
  updateTopbar();

  const showStatus = p.active && !p.minimized && (!!p.pip || !p.mpv.ready || !!p.errorText);
  $("video-status-layer").classList.toggle("hidden", !showStatus);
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
      $("video-status-sub").textContent = p.errorText ? "Try another source or switch Sub/Dub." : (p.loadingSub || "");
      $("video-spinner").classList.toggle("hidden", !!p.errorText);
      $("video-error-icon").classList.toggle("hidden", !p.errorText);
      $("video-prebuffer-wrap").classList.toggle("hidden", !!p.errorText || p.prebufferPct <= 0);
      $("video-error-actions").classList.toggle("hidden", !p.errorText);
    }
  }

  $("btn-player-next").classList.toggle("hidden", !getAdjacentEpisode(1));
  $("btn-player-prev").classList.toggle("hidden", !getAdjacentEpisode(-1));

  if (p.anime) {
    $("mini-title").textContent = p.anime.title;
    const sub = p.episode ? `Episode ${p.episode.number} · ${p.episode.title}` : p.anime.format;
    $("mini-subtitle").textContent = sub;
  }
  requestAnimationFrame(() => syncMpvRect(true));
}

function updateContextBanner() {
  const p = state.player;
  const banner = $("player-context-banner");
  if (!p.active || p.minimized) {
    if (p.lastContextKey !== "") {
      p.lastContextKey = "";
      banner.classList.add("hidden");
    }
    return;
  }

  const nextEp = getAdjacentEpisode(1);
  if (p.nextCountdown != null && nextEp) {
    const key = `upnext:${nextEp.number}`;
    if (p.lastContextKey !== key) {
      p.lastContextKey = key;
      banner.classList.remove("hidden");
      banner.innerHTML = `
        <div class="upnext-card">
          <div style="min-width:0">
            <div class="upnext-title">Up Next · Episode ${nextEp.number}</div>
            <div class="upnext-sub" id="ctx-next-sub">${esc(nextEp.title)} · Starting in ${p.nextCountdown}s</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
            <button class="btn-primary btn-sm" id="ctx-play-next">${svgIcon("play", 15)}<span>Play Now</span></button>
            <button class="icon-muted-btn" id="ctx-cancel-next" title="Dismiss">${svgIcon("close", 18)}</button>
          </div>
        </div>
      `;
      banner.querySelector("#ctx-play-next").addEventListener("click", () => { clearNextCountdown(); startAnimePlayback(p.anime, nextEp.number, p.mapping); });
      banner.querySelector("#ctx-cancel-next").addEventListener("click", () => { p.upNextDismissed = true; clearNextCountdown(); updateContextBanner(); });
    } else {
      const subEl = banner.querySelector("#ctx-next-sub");
      if (subEl) subEl.textContent = `${nextEp.title} · Starting in ${p.nextCountdown}s`;
    }
    return;
  }

  const seg = p.segments.find((s) => p.mpv.position >= s.start && p.mpv.position < s.end);
  if (seg) {
    const label = seg.type === "op" ? "SKIP INTRO" : seg.type === "ed" ? "SKIP ENDING" : String(seg.action || "SKIP").toUpperCase();
    const key = `seg:${seg.type}:${Math.round(seg.start)}:${Math.round(seg.end)}`;
    if (p.lastContextKey !== key) {
      p.lastContextKey = key;
      banner.classList.remove("hidden");
      banner.innerHTML = `<button class="skip-white-btn" id="ctx-skip-seg">${svgIcon("skipNext", 18)}<span>${esc(label)}</span></button>`;
      banner.querySelector("#ctx-skip-seg").addEventListener("click", () => invoke("mpv_seek", { seconds: seg.end }).catch(() => {}));
    }
    return;
  }

  if (p.lastContextKey !== "") {
    p.lastContextKey = "";
    banner.classList.add("hidden");
  }
}

function renderSeekbarSegments() {
  const p = state.player;
  const host = $("seekbar-segments");
  host.innerHTML = "";
  if (!p.mpv.duration || !p.segments.length) return;
  for (const s of p.segments) {
    const d = document.createElement("div");
    d.className = "seekbar-seg-mark";
    d.style.left = `${(s.start / p.mpv.duration) * 100}%`;
    d.style.width = `${Math.max(0.5, ((s.end - s.start) / p.mpv.duration) * 100)}%`;
    host.appendChild(d);
  }
}

function renderWatchDrawer() {
  const p = state.player;
  const host = $("watch-drawer-content");
  if (!p.anime) { host.innerHTML = ""; return; }
  const adv = deriveAnimeAdvisory(p.anime);
  const metaLine = [
    p.anime.averageScore ? `★ ${p.anime.averageScore}%` : null,
    p.anime.format,
    formatSeasonLabel(p.anime.season, p.anime.seasonYear),
    adv.badge,
  ].filter(Boolean).join(" · ");
  const entry = getAnimeListEntry(p.anime.id);
  const watchedUpTo = entry?.progress || 0;
  const hasOverview = Boolean(p.anime.overview);

  const epSub = p.episode ? `Episode ${p.episode.number} · ${p.episode.title}` : "";
  host.innerHTML = `
    <div>
      <div style="font-size:16.5px;font-weight:800;color:#fff;line-height:1.25">${esc(p.anime.title)}</div>
      ${epSub ? `<div style="font-size:13px;font-weight:700;color:var(--accent);margin-top:4px">${esc(epSub)}</div>` : ""}
      <div style="font-size:12px;color:var(--muted);margin-top:4px">${esc(metaLine)}</div>
    </div>
    <div class="drawer-quiet-row">
      <button id="dw-series-btn" class="drawer-quiet-pill">${svgIcon("info", 14)}<span>Series Page</span></button>
      <button id="dw-list-btn" class="drawer-quiet-pill ${entry?.status ? "active" : ""}">${svgIcon(entry?.status ? "bookmark" : "bookmarkBorder", 14)}<span>${entry?.status ? "In My List" : "My List"}</span></button>
    </div>
    ${(hasOverview || p.anime.genres?.length) ? `
      <div class="drawer-overview-card">
        ${p.anime.genres?.length ? `<div class="drawer-genre-row">${p.anime.genres.slice(0, 4).map((g) => `<span class="drawer-genre-tag">${esc(g)}</span>`).join("")}</div>` : ""}
        ${hasOverview ? `<div style="font-size:12.5px;color:#C7CBD6;line-height:1.52">${esc(p.anime.overview)}</div>` : ""}
      </div>
    ` : ""}
    <div class="drawer-ep-heading">Episodes (${p.mapping?.episodes?.length || 0})</div>
  `;
  host.querySelector("#dw-series-btn").addEventListener("click", () => { minimizePlayer(true); openAnimeDetail(p.anime); });
  host.querySelector("#dw-list-btn").addEventListener("click", () => openFullListEditorModal(p.anime, renderWatchDrawer));

  for (const ep of (p.mapping?.episodes || [])) {
    const isNow = p.episode?.number === ep.number;
    const isWatched = ep.number <= watchedUpTo || !!state.progress[progressKey(p.anime.id, ep.number)]?.completed;
    const isSaved = state.downloads.some((d) => d.key === `al${p.anime.id}_e${ep.number}` && d.state === "COMPLETE");
    const row = document.createElement("div");
    row.className = `drawer-ep ${isNow ? "now" : ""}`;
    const metaBits = [ep.runtime ? `${ep.runtime}m` : null, isSaved ? "Offline" : null, isWatched ? "Watched" : null].filter(Boolean).join(" · ");
    row.innerHTML = `
      <div class="drawer-ep-top">
        <div class="drawer-ep-thumb">
          <img src="${esc(ep.thumbnail || p.anime.banner || p.anime.poster || "")}" loading="lazy" alt="" />
          <span class="drawer-ep-num">E${ep.number}</span>
          ${isNow ? `<span class="drawer-ep-badge">NOW</span>` : ""}
          ${isSaved ? `<span class="drawer-dl-badge">DL</span>` : ""}
        </div>
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:700;line-height:1.35;color:${isNow ? "var(--accent)" : "#fff"}">${ep.number}. ${esc(ep.title)}</div>
          ${metaBits ? `<div style="font-size:11.5px;color:${isWatched || isSaved ? "var(--teal)" : "var(--muted)"};margin-top:3px;font-weight:${isWatched || isSaved ? "700" : "500"}">${esc(metaBits)}</div>` : ""}
        </div>
        ${isNow
          ? `<span style="color:var(--accent);display:inline-flex;flex-shrink:0">${svgIcon("graphicEq", 20)}</span>`
          : (isWatched ? `<span style="color:var(--teal);display:inline-flex;flex-shrink:0">${svgIcon("checkCircle", 18)}</span>` : "")}
      </div>
      ${ep.overview ? `<div class="drawer-ep-desc">${esc(ep.overview)}</div>` : ""}
    `;
    row.addEventListener("click", () => { if (!isNow) startAnimePlayback(p.anime, ep.number, p.mapping); });
    host.appendChild(row);
  }
  requestAnimationFrame(() => {
    host.querySelector(".drawer-ep.now")?.scrollIntoView({ block: "nearest" });
  });
}

// ============================================================================
// Unified Right-Side Slide-In Playback Settings Sheet + Modals
// ============================================================================
let activeModalBlocksBackdrop = false;
function openModal({ title, html, actions = [], onMount = null, blockBackdrop = false }) {
  if (state.player.fullscreen) setFsHudVisible(false);
  activeModalBlocksBackdrop = !!blockBackdrop;
  const root = $("modal-root");
  root.classList.remove("hidden");
  root.innerHTML = `
    <div class="modal-card">
      <h3 class="modal-title">${esc(title)}</h3>
      <div class="modal-body">${html}</div>
      ${actions.length ? `<div class="modal-actions">${actions.map((a, i) => `<button class="${a.cls || "btn-ghost"}" data-act="${i}">${esc(a.label)}</button>`).join("")}</div>` : ""}
    </div>
  `;
  actions.forEach((a, i) => root.querySelector(`[data-act="${i}"]`)?.addEventListener("click", a.onClick));
  root.onclick = (e) => { if (e.target === root && !activeModalBlocksBackdrop) closeModal(); };
  if (onMount) onMount(root);
  syncMpvRect(true);
}

function closeModal() {
  activeModalBlocksBackdrop = false;
  $("modal-root").classList.add("hidden");
  $("modal-root").innerHTML = "";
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
  const baseName = p.anime
    ? `${p.anime.title}${p.episode ? ` E${p.episode.number}` : ""}`
    : "Nanami Anime Clip";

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
            <button id="clip-cancel-btn" class="clip-head-btn" style="border-color:rgba(231,76,60,0.45);color:#FF8B80">Cancel Export</button>
          </div>
        </div>
        <div class="clip-progress-track"><div id="clip-prog-fill" class="clip-progress-fill" style="width:${c.progressPct}%"></div></div>
      </div>
    ` : c.savedPath ? `
      <div class="clip-saved-bar">
        <span style="color:var(--teal);display:inline-flex">${svgIcon("checkCircle", 20)}</span>
        <div style="flex:1;min-width:0">
          <div style="font-size:12.5px;font-weight:800;color:var(--teal)">Saved MP4 to Videos/Nanami Clips!</div>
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
  if (!root) return;
  root.classList.add("hidden");
  root.innerHTML = "";
  syncMpvRect(true);
  if (state.player.active && state.player.fullscreen) pulseFullscreenDeck();
}

function openPlayerSheet(focusSection = null) {
  if (state.player.fullscreen) setFsHudVisible(false);
  const root = $("player-sheet-root");
  const p = state.player;
  const s = state.settings;
  const audioTracks = p.mpv.audioTracks || [];
  const subTracks = p.mpv.subTracks || [];
  const extSubs = p.extSubs || [];
  const subOff = subTracks.every((t) => !t.selected) && !p.activeExtSubUrl;

  root.classList.remove("hidden");
  root.innerHTML = `
    <div class="player-sheet">
      <div class="player-sheet-header">
        <h3 class="player-sheet-title">Playback Settings</h3>
        <button id="ps-close" class="icon-muted-btn" title="Close">${svgIcon("close", 20)}</button>
      </div>
      <div class="player-sheet-body" id="ps-body">
        ${p.anime?.hasEnglishDub ? `
          <div class="sheet-section" id="ps-sec-lang">
            <div class="sheet-sec-label">Language</div>
            <div class="choice-grid">
              <button class="choice-tile ${!s.preferDub ? "active" : ""}" data-ps-dub="0">Japanese (Sub)</button>
              <button class="choice-tile ${s.preferDub ? "active" : ""}" data-ps-dub="1">English Dub</button>
            </div>
          </div>
        ` : ""}
        <div class="sheet-section" id="ps-sec-speed">
          <div class="sheet-sec-label">Playback Speed</div>
          <div class="choice-grid">${[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((sp) => `<button class="choice-tile ${Math.abs((p.mpv.speed || s.defaultSpeed || 1) - sp) < 0.05 ? "active" : ""}" data-ps-sp="${sp}">${sp}×</button>`).join("")}</div>
        </div>

        <div class="sheet-section" id="ps-sec-fit">
          <div class="sheet-sec-label">Video Fit</div>
          <div class="choice-grid">
            ${[["fit", "Fit"], ["crop", "Crop"], ["stretch", "Stretch"]].map(([id, lbl]) =>
              `<button class="choice-tile ${s.videoFit === id ? "soft-active" : ""}" data-ps-fit="${id}">${lbl}</button>`
            ).join("")}
          </div>
        </div>

        <div class="sheet-section" id="ps-sec-options">
          <div class="sheet-sec-label">Playback Options</div>
          <div class="setting-row"><span class="setting-label">Autoplay Next Episode</span>${renderSwitch("ps-auto", s.autoplay)}</div>
          <div class="setting-row"><span class="setting-label">Auto-Skip Openings</span>${renderSwitch("ps-skip", s.autoSkipOp)}</div>
          <div class="setting-row"><span class="setting-label">Persistent Bottom Progress Bar</span>${renderSwitch("ps-prog", s.persistentProgress)}</div>
        </div>

        <div class="sheet-section" id="ps-sec-audio">
          <div class="sheet-sec-label">Audio Tracks</div>
          <div class="modal-list">
            ${audioTracks.length ? audioTracks.map((t) => `
              <button class="modal-option ${t.selected ? "selected" : ""}" data-ps-aid="${t.id}">
                <span>${esc([t.title, t.lang?.toUpperCase()].filter(Boolean).join(" · ") || `Audio ${t.id}`)}</span>
                <span style="color:var(--accent);display:inline-flex">${t.selected ? svgIcon("check", 16) : ""}</span>
              </button>
            `).join("") : `<div style="color:var(--muted);font-size:12.5px">Audio tracks appear once playback starts.</div>`}
          </div>
        </div>

        <div class="sheet-section" id="ps-sec-subs">
          <div class="sheet-sec-label">Subtitles &amp; Appearance</div>
          <div class="choice-grid">${SUB_SIZES.map((sz) => `<button class="choice-tile ${Math.abs((s.subScale || 1) - sz.scale) < 0.05 ? "active" : ""}" data-ps-ssz="${sz.scale}">${sz.label}</button>`).join("")}</div>
          <div class="setting-row"><span class="setting-label">Black Fill Behind Subtitles</span>${renderSwitch("ps-subbg", s.subBlackFill)}</div>
          <div class="modal-list">
            <button class="modal-option ${subOff ? "selected" : ""}" data-ps-sid="0">
              <span>Off</span>
              <span style="color:var(--accent);display:inline-flex">${subOff ? svgIcon("check", 16) : ""}</span>
            </button>
            ${subTracks.map((t) => `
              <button class="modal-option ${t.selected ? "selected" : ""}" data-ps-sid="${t.id}">
                <span>${esc([t.title, t.lang?.toUpperCase()].filter(Boolean).join(" · ") || `Subtitle ${t.id}`)}</span>
                <span style="color:var(--accent);display:inline-flex">${t.selected ? svgIcon("check", 16) : ""}</span>
              </button>
            `).join("")}
            ${extSubs.length ? `<div class="sheet-sec-label" style="margin-top:6px">More Subtitles</div>` : ""}
            ${extSubs.slice(0, 12).map((sub, i) => `
              <button class="modal-option ${p.activeExtSubUrl === sub.url ? "selected" : ""}" data-ps-ext="${i}">
                <span>${esc((sub.lang || "EN").toUpperCase())} #${i + 1}</span>
                <span style="color:var(--accent);display:inline-flex">${p.activeExtSubUrl === sub.url ? svgIcon("check", 16) : svgIcon("add", 16)}</span>
              </button>
            `).join("")}
          </div>
        </div>

        <div class="sheet-section" id="ps-sec-sources">
          <div class="sheet-sec-label">Video Sources</div>
          <div class="modal-list">
            ${p.offlinePath ? `
              <button class="modal-option ${!p.selectedSource ? "selected" : ""}" id="ps-src-off">
                <div><div style="font-weight:700">Saved on Device</div><div style="font-size:11.5px;color:var(--teal)">Ready offline</div></div>
                <span style="color:var(--accent);display:inline-flex">${!p.selectedSource ? svgIcon("check", 16) : ""}</span>
              </button>
            ` : ""}
            ${p.sources.length ? p.sources.slice(0, 14).map((src, i) => {
              const q = streamQuality(src) || "HD";
              const dub = streamAudioLabel(src);
              const subTags = [i === 0 ? "Recommended" : null, dub].filter(Boolean).join(" · ");
              const sel = i === p.sourceIdx && p.selectedSource;
              return `
                <button class="modal-option ${sel ? "selected" : ""}" data-ps-src="${i}">
                  <div style="min-width:0"><div style="font-weight:700">Source ${i + 1} · ${esc(q)}</div><div style="font-size:11.5px;color:var(--muted)">${esc(subTags)}</div></div>
                  <span style="color:var(--accent);display:inline-flex;flex-shrink:0">${sel ? svgIcon("check", 16) : ""}</span>
                </button>
              `;
            }).join("") : `<div style="color:var(--muted);font-size:12.5px">No sources loaded yet.</div>`}
          </div>
        </div>
      </div>
    </div>
  `;

  root.onclick = (e) => { if (e.target === root) closePlayerSheet(); };
  root.querySelector("#ps-close").addEventListener("click", closePlayerSheet);

  root.querySelectorAll("[data-ps-dub]").forEach((b) => b.addEventListener("click", () => {
    const wantDub = b.dataset.psDub === "1";
    if (s.preferDub === wantDub) return;
    s.preferDub = wantDub;
    saveStore("settings", s);
    closePlayerSheet();
    if (p.anime && p.episode) startAnimePlayback(p.anime, p.episode.number, p.mapping);
  }));
  root.querySelectorAll("[data-ps-sp]").forEach((b) => b.addEventListener("click", () => {
    const sp = parseFloat(b.dataset.psSp);
    s.defaultSpeed = sp; saveStore("settings", s);
    p.mpv.speed = sp;
    invoke("mpv_set_speed", { speed: sp }).catch(() => {});
    root.querySelectorAll("[data-ps-sp]").forEach((x) => x.classList.toggle("active", Math.abs(parseFloat(x.dataset.psSp) - sp) < 0.05));
  }));
  root.querySelectorAll("[data-ps-fit]").forEach((b) => b.addEventListener("click", () => {
    s.videoFit = b.dataset.psFit; saveStore("settings", s);
    invoke("mpv_set_video_fit", { mode: s.videoFit }).catch(() => {});
    root.querySelectorAll("[data-ps-fit]").forEach((x) => x.classList.toggle("soft-active", x.dataset.psFit === s.videoFit));
  }));
  root.querySelector("#ps-auto").addEventListener("change", (e) => { s.autoplay = e.target.checked; saveStore("settings", s); });
  root.querySelector("#ps-skip").addEventListener("change", (e) => { s.autoSkipOp = e.target.checked; saveStore("settings", s); });
  root.querySelector("#ps-prog").addEventListener("change", (e) => { s.persistentProgress = e.target.checked; saveStore("settings", s); updatePersistentProgressBar(); });
  root.querySelectorAll("[data-ps-aid]").forEach((b) => b.addEventListener("click", () => {
    const id = parseInt(b.dataset.psAid, 10);
    for (const t of p.mpv.audioTracks || []) t.selected = (t.id === id);
    invoke("mpv_set_audio_track", { id }).catch(() => {});
    closePlayerSheet();
  }));
  root.querySelectorAll("[data-ps-ssz]").forEach((b) => b.addEventListener("click", () => {
    s.subScale = parseFloat(b.dataset.psSsz); saveStore("settings", s);
    invoke("mpv_set_sub_style", { scale: s.subScale, blackFill: s.subBlackFill }).catch(() => {});
    root.querySelectorAll("[data-ps-ssz]").forEach((x) => x.classList.toggle("active", Math.abs(parseFloat(x.dataset.psSsz) - s.subScale) < 0.05));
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
    if (sub?.url) { p.activeExtSubUrl = sub.url; invoke("mpv_add_external_sub", { url: sub.url }).catch(() => {}); }
    closePlayerSheet();
  }));
  root.querySelector("#ps-src-off")?.addEventListener("click", () => {
    closePlayerSheet();
    if (p.offlinePath) { p.selectedSource = null; loadIntoMpv(p.offlinePath); }
  });
  root.querySelectorAll("[data-ps-src]").forEach((b) => b.addEventListener("click", () => {
    closePlayerSheet();
    openSourceAtIndex(parseInt(b.dataset.psSrc, 10), true);
  }));

  if (focusSection) {
    const target = root.querySelector(`#ps-sec-${focusSection}`);
    if (target) setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "start" }), 20);
  }
  syncMpvRect(true);
  requestAnimationFrame(() => syncMpvRect(true));
}

// ============================================================================
// Routing & Initialization
// ============================================================================
function renderCurrentView(opts = {}) {
  updateRailUI();
  updateTopbar();
  const container = $("view-container");
  container.classList.remove("detail-locked", "view-fade");
  void container.offsetWidth;
  container.classList.add("view-fade");
  if (state.detailStack.length > 0) { renderDetail(container, state.detailStack[state.detailStack.length - 1]); return; }
  if (state.tab === "home") renderHome(container);
  else if (state.tab === "list") renderMyLists(container);
  else if (state.tab === "social") renderSocial(container, false);
  else if (state.tab === "search") renderSearch(container, opts);
  else if (state.tab === "settings") renderSettings(container);
}

function navigateBack() {
  if (state.detailStack.length > 0) { state.detailStack.pop(); renderCurrentView(); }
}

function handlePhoneBack() {
  if (!$("lightbox-root").classList.contains("hidden")) { $("lightbox-root").click(); return; }
  if (!$("account-dropdown").classList.contains("hidden")) { toggleAccountDropdown(false); return; }
  const openSort = document.querySelector(".sort-menu:not(.hidden)");
  if (openSort) { openSort.classList.add("hidden"); return; }
  if (!$("player-sheet-root").classList.contains("hidden")) { closePlayerSheet(); return; }
  if (!$("modal-root").classList.contains("hidden")) { if (!activeModalBlocksBackdrop) closeModal(); return; }
  if (state.player.clip) { if (!state.player.clip.exporting) closeClipStudio(); return; }
  if (state.player.active && state.player.pip) { togglePip(false); return; }
  if (state.player.active && state.player.fullscreen) { toggleFullscreen(false); return; }
  if (state.player.active && !state.player.minimized) { minimizePlayer(true); return; }
  if (state.detailStack.length > 0) { navigateBack(); return; }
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

  const findScrollable = (startNode, axis, delta = 0) => {
    let el = startNode && startNode.nodeType === 1 ? startNode : startNode?.parentElement;
    let fallback = null;
    while (el && el !== document.body && el !== document.documentElement) {
      const st = getComputedStyle(el);
      if (axis === "y" && /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2) {
        if (!fallback) fallback = el;
        const canUp = delta < 0 && el.scrollTop > 0;
        const canDown = delta > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
        if (delta === 0 || canUp || canDown) return el;
      }
      if (axis === "x" && /(auto|scroll)/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 2) {
        if (!fallback) fallback = el;
        const canLeft = delta < 0 && el.scrollLeft > 0;
        const canRight = delta > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
        if (delta === 0 || canLeft || canRight) return el;
      }
      el = el.parentElement;
    }
    return fallback;
  };

  window.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("input, textarea, select, option, .activity-text, .seekbar-track, .clip-range-bar, .volume-slider, .full-slider, [contenteditable='true']")) return;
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
      vx = vx * 0.4 + (-dx / dt) * 16.67 * 0.6;
    } else if (dragAxis === "y" && activeElY) {
      activeElY.scrollTop -= dy;
      vy = vy * 0.4 + (-dy / dt) * 16.67 * 0.6;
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
    let prevFrame = performance.now();
    const step = (now) => {
      const dt = Math.max(1, Math.min(48, now - prevFrame));
      prevFrame = now;
      const frameScale = dt / 16.67;
      const decay = Math.pow(0.93, frameScale);
      let keep = false;
      if (axis === "x" && elX && Math.abs(vx) > 0.35) {
        elX.scrollLeft += vx * frameScale;
        vx *= decay;
        keep = true;
      } else if (axis === "y" && elY && Math.abs(vy) > 0.35) {
        elY.scrollTop += vy * frameScale;
        vy *= decay;
        keep = true;
      }
      if (keep) flingRaf = requestAnimationFrame(step);
      else flingRaf = 0;
    };
    if ((axis === "x" && Math.abs(vx) > 0.6) || (axis === "y" && Math.abs(vy) > 0.6)) {
      flingRaf = requestAnimationFrame(step);
    }
  };
  window.addEventListener("mouseup", finishDrag);
  window.addEventListener("mouseleave", finishDrag);
  window.addEventListener("blur", () => { dragging = false; moved = false; stopFling(); });

  window.addEventListener("click", (e) => {
    if (performance.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // Smooth dt-normalized 60/144Hz momentum wheel inertia (vertical + horizontal shelves)
  const wheelVelY = new WeakMap();
  const wheelRafY = new WeakMap();
  const wheelTsY = new WeakMap();
  const wheelVelX = new WeakMap();
  const wheelRafX = new WeakMap();
  const wheelTsX = new WeakMap();
  const normWheelDelta = (raw, mode) => mode === 1 ? raw * 16 : mode === 2 ? raw * 600 : raw;

  window.addEventListener("wheel", (e) => {
    if (e.ctrlKey) return;
    const wantHoriz = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (wantHoriz) {
      const raw = normWheelDelta(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY, e.deltaMode);
      const scX = findScrollable(e.target, "x", raw);
      if (!scX) return;
      e.preventDefault();
      stopFling();
      const cur = (wheelVelX.get(scX) || 0) + raw * 0.42;
      wheelVelX.set(scX, Math.max(-110, Math.min(110, cur)));
      if (!wheelRafX.get(scX)) {
        wheelTsX.set(scX, performance.now());
        const tick = (now) => {
          const dt = Math.max(1, Math.min(48, now - (wheelTsX.get(scX) || now)));
          wheelTsX.set(scX, now);
          const scale = dt / 16.67;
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
    const rawY = normWheelDelta(e.deltaY, e.deltaMode);
    const sc = findScrollable(e.target, "y", rawY);
    if (!sc) return;
    e.preventDefault();
    stopFling();
    const cur = (wheelVelY.get(sc) || 0) + rawY * 0.34;
    wheelVelY.set(sc, Math.max(-95, Math.min(95, cur)));
    if (!wheelRafY.get(sc)) {
      wheelTsY.set(sc, performance.now());
      const tick = (now) => {
        const dt = Math.max(1, Math.min(48, now - (wheelTsY.get(sc) || now)));
        wheelTsY.set(sc, now);
        const scale = dt / 16.67;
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
  if (savedStore.localSaved) state.localSaved = savedStore.localSaved;
  if (savedStore.progress) state.progress = savedStore.progress;
  if (savedStore.vaultMeta) state.vaultMeta = savedStore.vaultMeta;
  if (savedStore.sourceMemory) state.sourceMemory = savedStore.sourceMemory;
  hydrateKnownDubIds(Array.isArray(savedStore.knownDubIds) ? savedStore.knownDubIds : [], savedStore.dubCastStore || null);
  setDubUpdateHandlers({
    onPersist: (cacheObj) => saveStore("dubCastStore", cacheObj),
    onResolved: (newlyDubbedIds) => {
      const idSet = new Set(newlyDubbedIds.map(Number));
      for (const cached of state.homeCache.values()) {
        for (const sh of cached.shelves || []) {
          for (const a of sh.items || []) if (idSet.has(Number(a.id))) a.hasEnglishDub = true;
        }
      }
      for (const b of state.userLists || []) {
        for (const a of b.items || []) if (idSet.has(Number(a.id))) a.hasEnglishDub = true;
      }
      for (const id of idSet) {
        document.querySelectorAll(`.poster-sub[data-dub-id="${id}"]`).forEach((el) => {
          if (el.textContent && el.textContent.includes("Subtitled")) {
            el.textContent = el.textContent.replace("Subtitled", "Dub | Sub");
            el.classList.add("dub");
          }
        });
      }
    },
  });
  if (savedStore.settings) state.settings = { ...state.settings, ...savedStore.settings };
  if (savedStore.lastSeenVersion) state.lastSeenVersion = savedStore.lastSeenVersion;
  if (Array.isArray(savedStore.dismissedNotices)) state.dismissedNotices = savedStore.dismissedNotices;
  if (Array.isArray(savedStore.anilistAccounts)) state.anilistAccounts = savedStore.anilistAccounts;
  else if (savedStore.anilist?.token && savedStore.anilist?.user) {
    state.anilistAccounts = [{ id: savedStore.anilist.user.id, token: savedStore.anilist.token, user: savedStore.anilist.user }];
    state.activeAniListId = savedStore.anilist.user.id;
  }
  if (savedStore.activeAniListId !== undefined) state.activeAniListId = savedStore.activeAniListId;

  await refreshDownloads(true);
  await listen("vault:downloads-updated", (ev) => applyDownloadsSnapshot(ev.payload, false));
  if (activeToken()) setTimeout(() => ensureUserListsLoaded(), 900);
  setTimeout(() => runStartupNotices(), 1100);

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
    if (!$("account-dropdown").classList.contains("hidden") && !e.target.closest(".account-menu-wrap")) toggleAccountDropdown(false);
    document.querySelectorAll(".sort-menu:not(.hidden)").forEach((m) => {
      if (!e.target.closest(".sort-wrap")) m.classList.add("hidden");
    });
  });

  // Player Controls
  $("btn-player-minimize").addEventListener("click", () => minimizePlayer(true));
  $("btn-player-close").addEventListener("click", closePlayer);
  $("btn-player-play").addEventListener("click", () => invoke("mpv_toggle_pause").catch(() => {}));
  $("btn-player-rw").addEventListener("click", () => invoke("mpv_seek_relative", { deltaSeconds: -10 }).catch(() => {}));
  $("btn-player-ff").addEventListener("click", () => invoke("mpv_seek_relative", { deltaSeconds: 10 }).catch(() => {}));
  $("btn-player-next").addEventListener("click", () => { const n = getAdjacentEpisode(1); if (n) startAnimePlayback(state.player.anime, n.number, state.player.mapping); });
  $("btn-player-prev").addEventListener("click", () => { const pr = getAdjacentEpisode(-1); if (pr) startAnimePlayback(state.player.anime, pr.number, state.player.mapping); });
  $("btn-player-mute").addEventListener("click", () => invoke("mpv_set_mute", { muted: !state.player.mpv.muted }).catch(() => {}));
  $("volume-slider").addEventListener("input", (e) => invoke("mpv_set_volume", { volume: Number(e.target.value) }).catch(() => {}));
  $("btn-player-skip85").addEventListener("click", () => invoke("mpv_seek_relative", { deltaSeconds: 85 }).catch(() => {}));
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
  const triggerSkipOr85 = () => {
    const seg = (state.player.segments || []).find((x) => state.player.mpv.position >= x.start && state.player.mpv.position < x.end);
    if (seg) invoke("mpv_seek", { seconds: seg.end }).catch(() => {});
    else invoke("mpv_seek_relative", { deltaSeconds: 85 }).catch(() => {});
  };
  const handleMediaKeyAction = (act) => {
    if (!state.player.active) return;
    if (act === "toggle") {
      if (state.player.clip) toggleClipStudioPreview();
      else invoke("mpv_toggle_pause").catch(() => {});
      if (state.player.fullscreen) pulseFullscreenDeck();
    } else if (act === "play") {
      invoke("mpv_set_pause", { paused: false }).catch(() => {});
    } else if (act === "pause") {
      invoke("mpv_set_pause", { paused: true }).catch(() => {});
    } else if (act === "stop") {
      closePlayer();
    } else if (act === "next") {
      clearNextCountdown();
      const n = getAdjacentEpisode(1);
      if (n) startAnimePlayback(state.player.anime, n.number, state.player.mapping);
    } else if (act === "prev") {
      const pr = getAdjacentEpisode(-1);
      if (pr) startAnimePlayback(state.player.anime, pr.number, state.player.mapping);
    } else if (act === "seek-fwd") {
      invoke("mpv_seek_relative", { deltaSeconds: 10 }).catch(() => {});
    } else if (act === "seek-back") {
      invoke("mpv_seek_relative", { deltaSeconds: -10 }).catch(() => {});
    }
  };
  $("btn-player-drawer").addEventListener("click", () => { state.player.drawerOpen = !state.player.drawerOpen; updateWatchOverlayUI(); setTimeout(() => syncMpvRect(true), 30); });
  $("btn-player-clip").addEventListener("click", () => openClipStudioModal());
  $("btn-player-pip").addEventListener("click", () => togglePip());
  $("btn-player-fullscreen").addEventListener("click", () => { if (state.player.pip) togglePip(false).then(() => toggleFullscreen(true)); else toggleFullscreen(); });
  $("btn-video-retry").addEventListener("click", () => {
    const p = state.player;
    if (p.sources.length) openSourceAtIndex(p.sourceIdx);
    else if (p.anime && p.episode) startAnimePlayback(p.anime, p.episode.number, p.mapping);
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
    const durText = state.player.showRemaining && s.duration > 0 ? `-${fmtTime(Math.max(0, s.duration - s.position))}` : fmtTime(s.duration);
    $("time-combined").textContent = `${fmtTime(s.position)} / ${durText}`;
  });

  const track = $("seekbar-track");
  const preview = $("seekbar-preview");
  const fracFromEvent = (e) => {
    const r = track.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
  };
  const paintLocalScrub = (frac) => {
    const dur = state.player.mpv.duration || 0;
    const pct = frac * 100;
    $("seekbar-progress").style.width = `${pct}%`;
    $("seekbar-thumb").style.left = `${pct}%`;
    preview.textContent = fmtTime(frac * dur);
    preview.style.left = `${Math.max(4, Math.min(96, pct))}%`;
    preview.classList.remove("hidden");
    const durText = state.player.showRemaining && dur > 0 ? `-${fmtTime(Math.max(0, dur - frac * dur))}` : fmtTime(dur);
    $("time-combined").textContent = `${fmtTime(frac * dur)} / ${durText}`;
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
    if (!state.player.mpv.duration) return;
    e.stopPropagation();
    state.player.scrubbing = true;
    track.classList.add("scrubbing");
    paintLocalScrub(fracFromEvent(e));
    const onMove = (ev) => paintLocalScrub(fracFromEvent(ev));
    const onUp = (ev) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      state.player.scrubbing = false;
      track.classList.remove("scrubbing");
      preview.classList.add("hidden");
      const targetSec = fracFromEvent(ev) * (state.player.mpv.duration || 0);
      invoke("mpv_seek", { seconds: targetSec }).catch(() => {});
      if (state.player.mpv.duration > 5) recordPlaybackProgress(targetSec, state.player.mpv.duration, true);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
  $("watch-overlay").addEventListener("mousemove", () => { if (state.player.fullscreen) pulseFullscreenDeck(); });

  $("mini-expand-area").addEventListener("click", () => minimizePlayer(false));
  $("mini-play-btn").addEventListener("click", () => invoke("mpv_toggle_pause").catch(() => {}));
  $("mini-close-btn").addEventListener("click", closePlayer);

  let videoClickTimer = null;
  await listen("mpv:state", (ev) => handleMpvStateUpdate(ev.payload));
  await listen("mpv:media-key", (ev) => handleMediaKeyAction(ev.payload));
  await listen("mpv:video-click", () => {
    if (!$("player-sheet-root").classList.contains("hidden")) {
      closePlayerSheet();
      return;
    }
    if (videoClickTimer) { clearTimeout(videoClickTimer); videoClickTimer = null; }
    videoClickTimer = setTimeout(() => {
      videoClickTimer = null;
      if (state.player.clip) { toggleClipStudioPreview(); return; }
      if (state.player.pip) invoke("mpv_toggle_pause").catch(() => {});
      else if (state.player.minimized) minimizePlayer(false);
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
    const next = Math.max(0, Math.min(150, (state.player.mpv.volume || 100) + Number(ev.payload || 0)));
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
    if (act === "escape") { handlePhoneBack(); return; }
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
    if (act === "skip") { triggerSkipOr85(); if (state.player.fullscreen) pulseFullscreenDeck(); return; }
    if (act === "toggle-subs") { openPlayerSheet("subs"); return; }
    if (act === "next-ep") { handleMediaKeyAction("next"); return; }
    if (act === "prev-ep") { handleMediaKeyAction("prev"); return; }
    if (act === "speed-up") { stepSpeed(1); return; }
    if (act === "speed-down") { stepSpeed(-1); return; }
    if (typeof act === "string" && act.startsWith("seek-pct-")) {
      const digit = parseInt(act.slice(9), 10);
      if (Number.isFinite(digit) && state.player.mpv.duration > 0) {
        invoke("mpv_seek", { seconds: (digit / 10) * state.player.mpv.duration }).catch(() => {});
        if (state.player.fullscreen) pulseFullscreenDeck();
      }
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
    if (type === "next") { handleMediaKeyAction("next"); return; }
    if (type === "prev") { handleMediaKeyAction("prev"); return; }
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
    if (type === "prev") { handleMediaKeyAction("prev"); return; }
    if (type === "next") { handleMediaKeyAction("next"); return; }
    if (type === "mute") { invoke("mpv_set_mute", { muted: !state.player.mpv.muted }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "volume" && typeof value === "number") { $("volume-slider").value = String(Math.round(value)); invoke("mpv_set_volume", { volume: value }).catch(() => {}); pulseFullscreenDeck(); return; }
    if (type === "volume-delta" && typeof value === "number") {
      const next = Math.max(0, Math.min(150, (state.player.mpv.volume || 100) + value));
      $("volume-slider").value = String(Math.round(next));
      invoke("mpv_set_volume", { volume: next }).catch(() => {});
      pulseFullscreenDeck();
      return;
    }
    if (type === "skip-seg") {
      const seg = (state.player.segments || []).find((x) => state.player.mpv.position >= x.start && state.player.mpv.position < x.end);
      if (seg) invoke("mpv_seek", { seconds: seg.end }).catch(() => {});
      return;
    }
    if (type === "skip-or-85") { triggerSkipOr85(); pulseFullscreenDeck(); return; }
    if (type === "subs") { openPlayerSheet("subs"); return; }
    if (type === "speed-delta" && typeof value === "number") { stepSpeed(value); pulseFullscreenDeck(); return; }
    if (type === "download-instead") { triggerDownloadInstead(); pulseFullscreenDeck(); return; }
    if (type === "play-offline") { switchToPromotedOfflineCopy(); return; }
    if (type === "pick-source") { openPlayerSheet("sources"); return; }
    if (type === "dismiss-slow") { state.player.slowBufferDismissed = true; state.player.slowBufferActive = false; emitFsHudState(); return; }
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
    // Hardware media keys ALWAYS work (even in miniplayer, inputs, or modals!)
    if (e.key === "MediaPlayPause") { e.preventDefault(); handleMediaKeyAction("toggle"); return; }
    if (e.key === "MediaPlay") { e.preventDefault(); handleMediaKeyAction("play"); return; }
    if (e.key === "MediaPause") { e.preventDefault(); handleMediaKeyAction("pause"); return; }
    if (e.key === "MediaStop") { e.preventDefault(); handleMediaKeyAction("stop"); return; }
    if (e.key === "MediaTrackNext") { e.preventDefault(); handleMediaKeyAction("next"); return; }
    if (e.key === "MediaTrackPrevious") { e.preventDefault(); handleMediaKeyAction("prev"); return; }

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
    else if (e.shiftKey && k === "n") { handleMediaKeyAction("next"); }
    else if (e.shiftKey && k === "p") { handleMediaKeyAction("prev"); }
    else if (k === "s") { triggerSkipOr85(); }
    else if (k === "c") { openPlayerSheet("subs"); }
    else if (e.key === "]") { stepSpeed(1); }
    else if (e.key === "[") { stepSpeed(-1); }
    else if (k >= "0" && k <= "9" && !e.ctrlKey && !e.altKey && state.player.mpv.duration > 0) {
      e.preventDefault();
      invoke("mpv_seek", { seconds: (Number(k) / 10) * state.player.mpv.duration }).catch(() => {});
    }
  });

  renderCurrentView();
}

init();
