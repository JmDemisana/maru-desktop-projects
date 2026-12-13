// Nanami Anime Desktop: AniList GraphQL, Split Lists, Social, Profiles, ANI.ZIP + Kitsu, Torrentio/Nyaa, OpenSubtitles, AniSkip

const invoke = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);

export const ANILIST_API = "https://graphql.anilist.co";
export const ANILIST_CLIENT_ID = "52524";
export const ANILIST_REDIRECT_URI = "https://maruchan.pages.dev/anilist-integration";

export async function exchangeAniListCode(code) {
  const endpoints = [
    "https://maruchan.pages.dev/api/anilist-token",
    "https://maru-api-wine.vercel.app/api/anilist-token",
  ];
  let lastErr = null;
  for (const url of endpoints) {
    try {
      const res = await proxyFetchRaw(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          code,
          redirectUri: ANILIST_REDIRECT_URI,
          clientId: ANILIST_CLIENT_ID,
        }),
        timeoutMs: 18000,
      });
      const data = JSON.parse(res.body || "{}");
      if (res.ok && data.access_token) return data.access_token;
      lastErr = new Error(data.error_description || data.message || data.error || `HTTP ${res.status}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("AniList token exchange failed.");
}
export const TORRENTIO = "https://torrentio.strem.fun";
export const ANIZIP = "https://api.ani.zip/mappings";
export const ANISKIP = "https://api.aniskip.com/v2/skip-times";
export const OPENSUBS = ["https://opensubtitles-v3.strem.io", "https://opensubtitles.strem.io"];

const ANIME_TRACKERS = [
  "http://sukebei.tracker.wf:8888/announce",
  "http://nyaa.tracker.wf:7777/announce",
  "http://anidex.moe:6969/announce",
  "http://tracker.anirena.com:80/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://explodie.org:6969/announce",
  "http://t.nyaatracker.com:80/announce",
];

const mappingCache = new Map();
const detailCache = new Map();
const dubCastCache = new Map(); // id -> { dub: boolean, ts: number }
const knownDubIds = new Set();
const inFlightAniList = new Map(); // dedupe identical concurrent GraphQL requests

const DISK_CACHE_PREFIX = "nami_al_cache_v1:";
function readDiskCache(key) {
  try {
    const raw = localStorage.getItem(DISK_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
function writeDiskCache(key, data) {
  try {
    const payload = JSON.stringify({ ts: Date.now(), data });
    localStorage.setItem(DISK_CACHE_PREFIX + key, payload);
  } catch {
    // Evict oldest cache entries if localStorage quota is tight
    try {
      const entries = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(DISK_CACHE_PREFIX)) {
          const obj = readDiskCache(k.slice(DISK_CACHE_PREFIX.length));
          entries.push({ k, ts: obj?.ts || 0 });
        }
      }
      entries.sort((a, b) => a.ts - b.ts);
      for (const e of entries.slice(0, Math.max(4, Math.ceil(entries.length / 3)))) {
        localStorage.removeItem(e.k);
      }
      localStorage.setItem(DISK_CACHE_PREFIX + key, JSON.stringify({ ts: Date.now(), data }));
    } catch {}
  }
}
export function invalidateUserListsDiskCache(userId) {
  if (!userId) return;
  try { localStorage.removeItem(`${DISK_CACHE_PREFIX}lists:${userId}`); } catch {}
}

export function invalidateDetailDiskCache(mediaId) {
  if (!mediaId) return;
  try {
    localStorage.removeItem(`${DISK_CACHE_PREFIX}detail:${mediaId}:auth`);
    localStorage.removeItem(`${DISK_CACHE_PREFIX}detail:${mediaId}:anon`);
  } catch {}
}

function applyKnownDubsToList(items = []) {
  for (const a of items || []) {
    if (a && isKnownDub(a.id)) a.hasEnglishDub = true;
  }
  return items;
}

const DUB_POS_TTL_MS = 30 * 24 * 3600 * 1000;
const DUB_NEG_TTL_MS = 7 * 24 * 3600 * 1000;
let aniListRateLimitUntil = 0;
let aniListRemaining = 30;
let onDubResolvedCb = null;
let onDubPersistCb = null;

export function setDubUpdateHandlers({ onResolved, onPersist } = {}) {
  onDubResolvedCb = onResolved || null;
  onDubPersistCb = onPersist || null;
}

export function hydrateKnownDubIds(ids = [], cacheObj = null) {
  const now = Date.now();
  if (cacheObj && typeof cacheObj === "object") {
    for (const [k, v] of Object.entries(cacheObj)) {
      const id = Number(k);
      if (!id || !v) continue;
      const dub = !!v.dub;
      const ts = Number(v.ts || 0);
      const ttl = dub ? DUB_POS_TTL_MS : DUB_NEG_TTL_MS;
      if (now - ts < ttl) {
        dubCastCache.set(id, { dub, ts });
        if (dub) knownDubIds.add(id);
      }
    }
  }
  for (const id of ids || []) {
    const n = Number(id);
    if (n > 0) {
      knownDubIds.add(n);
      dubCastCache.set(n, { dub: true, ts: now });
    }
  }
}

export function exportDubCacheObject() {
  const out = {};
  for (const [id, entry] of dubCastCache.entries()) {
    out[id] = entry;
  }
  return out;
}

export function recordKnownDub(id) {
  const n = Number(id);
  if (n > 0) {
    knownDubIds.add(n);
    dubCastCache.set(n, { dub: true, ts: Date.now() });
    if (onDubPersistCb) onDubPersistCb(exportDubCacheObject());
  }
  return Array.from(knownDubIds);
}

export function isKnownDub(id) {
  const n = Number(id);
  return knownDubIds.has(n) || dubCastCache.get(n)?.dub === true;
}

const dubQueue = [];
const dubQueuedSet = new Set();
let dubWorkerActive = false;
let dubWorkerToken = null;

export function queueDubHydration(items = [], token = null) {
  if (token) dubWorkerToken = token;
  let added = 0;
  for (const item of items || []) {
    if (added >= 40) break; // Cap queued dub lookups so background work stays whisper-quiet
    const id = Number(typeof item === "number" ? item : item?.id || 0);
    if (!id || dubCastCache.has(id) || knownDubIds.has(id) || dubQueuedSet.has(id)) continue;
    dubQueuedSet.add(id);
    dubQueue.push(id);
    added++;
  }
  if (added > 0 && !dubWorkerActive) runDubHydrationWorker();
}

async function runDubHydrationWorker() {
  if (dubWorkerActive) return;
  dubWorkerActive = true;
  try {
    // Wait briefly so foreground navigation/startup requests finish first
    await new Promise((r) => setTimeout(r, 4500));
    while (dubQueue.length > 0) {
      const now = Date.now();
      if (now < aniListRateLimitUntil) {
        await new Promise((r) => setTimeout(r, Math.min(65000, aniListRateLimitUntil - now + 2000)));
        continue;
      }
      if (aniListRemaining < 18) {
        // Reserve 18/30 requests strictly for user clicks & browsing
        await new Promise((r) => setTimeout(r, 20000));
        aniListRemaining = Math.max(aniListRemaining, 22);
        continue;
      }
      const chunk = dubQueue.splice(0, 20);
      chunk.forEach((id) => dubQueuedSet.delete(id));
      const todo = chunk.filter((id) => !dubCastCache.has(id) && !knownDubIds.has(id));
      if (!todo.length) continue;
      try {
        const body = todo
          .map((id, idx) => `m${idx}: Media(id: ${id}, type: ANIME) { id characters(perPage: 10, sort: [ROLE, RELEVANCE, ID]) { edges { voiceActors(language: ENGLISH) { id } } } }`)
          .join("\n");
        const data = await aniListQuery(`query { ${body} }`, {}, dubWorkerToken);
        const ts = Date.now();
        const newlyDubbed = [];
        for (const m of Object.values(data || {})) {
          const id = Number(m?.id || 0);
          if (!id) continue;
          const found = (m.characters?.edges || []).some((e) => Array.isArray(e.voiceActors) && e.voiceActors.length > 0);
          dubCastCache.set(id, { dub: found, ts });
          if (found) {
            knownDubIds.add(id);
            newlyDubbed.push(id);
          }
        }
        if (onDubPersistCb) onDubPersistCb(exportDubCacheObject());
        if (newlyDubbed.length && onDubResolvedCb) onDubResolvedCb(newlyDubbed);
      } catch (e) {
        if (e?.kind === "rate_limit") {
          for (const id of todo) {
            if (!dubQueuedSet.has(id)) { dubQueuedSet.add(id); dubQueue.push(id); }
          }
        }
      }
      await new Promise((r) => setTimeout(r, 8000));
    }
  } finally {
    dubWorkerActive = false;
  }
}

export class AniListError extends Error {
  constructor(message, kind = "network", retryAfterSec = 0) {
    super(message);
    this.kind = kind;
    this.retryAfterSec = retryAfterSec;
  }
}

export async function proxyFetchRaw(url, options = {}) {
  return invoke("http_fetch", {
    req: {
      url,
      method: options.method || "GET",
      headers: options.headers || {},
      body: options.body || null,
      timeoutMs: options.timeoutMs || 18000,
    },
  });
}

export async function proxyFetch(url, options = {}) {
  const res = await proxyFetchRaw(url, options);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.body;
}

export async function proxyJson(url, options = {}) {
  return JSON.parse(await proxyFetch(url, options));
}

export async function aniListQuery(query, variables = {}, token = null) {
  const isMutation = /^\s*mutation\b/i.test(query);
  const dedupeKey = !isMutation ? `${token ? "1" : "0"}:${query}:${JSON.stringify(variables || {})}` : null;
  if (dedupeKey && inFlightAniList.has(dedupeKey)) {
    return inFlightAniList.get(dedupeKey);
  }
  const run = (async () => {
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await proxyFetchRaw(ANILIST_API, {
        method: "POST",
        headers,
        body: JSON.stringify({ query, variables }),
        timeoutMs: 20000,
      });
    } catch (e) {
      throw new AniListError("Could not reach AniList right now. Check your internet connection.", "network", 0);
    }
    const remHdr = res.headers?.["x-ratelimit-remaining"] || res.headers?.["X-RateLimit-Remaining"];
    if (remHdr != null && !Number.isNaN(parseInt(remHdr, 10))) {
      aniListRemaining = parseInt(remHdr, 10);
    }
    if (res.status === 429) {
      const retryHdr = res.headers?.["retry-after"] || res.headers?.["Retry-After"];
      const sec = Math.max(10, Math.min(120, parseInt(retryHdr || "60", 10) || 60));
      aniListRateLimitUntil = Date.now() + sec * 1000;
      aniListRemaining = 0;
      throw new AniListError(`AniList is busy right now. Trying again in ${sec}s…`, "rate_limit", sec);
    }
    if (res.status >= 500) {
      throw new AniListError("AniList is temporarily unavailable. Try again shortly.", "server", 0);
    }
    if (!res.ok) {
      throw new AniListError("Couldn't reach AniList right now. Please try again.", "network", 0);
    }
    const parsed = JSON.parse(res.body);
    if (parsed.errors?.length) {
      const msg = parsed.errors[0].message || "Couldn't load data from AniList.";
      if (/too many requests/i.test(msg)) {
        aniListRateLimitUntil = Date.now() + 60000;
        aniListRemaining = 0;
        throw new AniListError("AniList is busy right now. Please try again shortly.", "rate_limit", 60);
      }
      throw new AniListError(msg, "graphql", 0);
    }
    return parsed.data;
  })();
  if (dedupeKey) {
    inFlightAniList.set(dedupeKey, run);
    run.finally(() => inFlightAniList.delete(dedupeKey));
  }
  return run;
}

function stripHtml(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

export function formatSeasonLabel(season, year) {
  if (!season && !year) return "";
  const s = season ? season[0].toUpperCase() + season.slice(1).toLowerCase() : "";
  return [s, year].filter(Boolean).join(" ");
}

export function deriveAnimeAdvisory(anime) {
  const genres = (anime?.genres || []).map((g) => g.toLowerCase());
  const tags = (anime?.tags || []).filter((t) => !t.isMediaSpoiler && (t.rank || 0) >= 45);
  const tagNames = tags.map((t) => String(t.name || "").toLowerCase());
  const warnings = [];
  if (anime?.isAdult || genres.includes("hentai")) {
    return { badge: "18+", level: "mature", summary: "Explicit Adult Content" };
  }
  if (genres.includes("ecchi") || tagNames.some((t) => t.includes("nudity") || t.includes("ecchi"))) warnings.push("Suggestive Themes");
  if (tagNames.some((t) => t.includes("gore") || t.includes("torture"))) warnings.push("Graphic Violence");
  else if (genres.includes("action") || genres.includes("horror") || tagNames.some((t) => t.includes("violence"))) warnings.push("Violence");
  if (genres.includes("psychological") || genres.includes("thriller") || genres.includes("horror")) warnings.push("Intense Themes");
  if (tagNames.some((t) => t.includes("drugs") || t.includes("alcohol") || t.includes("smoking"))) warnings.push("Substance Use");
  if (tagNames.some((t) => t.includes("gore")) || genres.includes("ecchi") || genres.includes("horror")) {
    return { badge: "16+", level: "teen16", summary: warnings.slice(0, 3).join(", ") || "Mature Themes" };
  }
  if (genres.includes("action") || genres.includes("drama") || genres.includes("thriller") || genres.includes("supernatural")) {
    return { badge: "14+", level: "teen", summary: warnings.slice(0, 3).join(", ") || "Action & Dramatic Themes" };
  }
  return { badge: "PG", level: "pg", summary: warnings.slice(0, 2).join(", ") || "General Anime Audience" };
}

export function normalizeAnime(m) {
  if (!m || !m.id) return null;
  if (m.type && m.type !== "ANIME") return null;
  if (m.format === "MANGA" || m.format === "NOVEL" || m.format === "ONE_SHOT") return null;
  const engVas = (m.characters?.edges || []).some((e) => Array.isArray(e.voiceActors) && e.voiceActors.length > 0);
  const explicitDubLink = (m.externalLinks || []).some((l) => {
    const s = String(l?.site || "");
    const u = String(l?.url || "");
    return (/english/i.test(s) && /dub/i.test(s)) || (/english/i.test(u) && /dub/i.test(u)) || /english-dub|dubbed/i.test(u);
  });
  if (engVas || explicitDubLink) {
    knownDubIds.add(Number(m.id));
    dubCastCache.set(Number(m.id), { dub: true, ts: Date.now() });
  } else if (m.characters && Array.isArray(m.characters.edges) && !dubCastCache.has(Number(m.id))) {
    dubCastCache.set(Number(m.id), { dub: false, ts: Date.now() });
  }
  const hasEnglishDub = engVas || explicitDubLink || knownDubIds.has(Number(m.id)) || dubCastCache.get(Number(m.id))?.dub === true;
  return {
    id: m.id,
    idMal: m.idMal || null,
    title: m.title?.english || m.title?.romaji || m.title?.native || `Anime #${m.id}`,
    romaji: m.title?.romaji || "",
    native: m.title?.native || "",
    poster: m.coverImage?.extraLarge || m.coverImage?.large || null,
    banner: m.bannerImage || m.coverImage?.extraLarge || null,
    overview: stripHtml(m.description),
    episodesCount: m.episodes || (m.nextAiringEpisode?.episode ? m.nextAiringEpisode.episode - 1 : 0),
    nextAiring: m.nextAiringEpisode || null,
    format: m.format || "TV",
    status: m.status || "",
    duration: m.duration || null,
    season: m.season || "",
    seasonYear: m.seasonYear || m.startDate?.year || "",
    startDateNum: (m.startDate?.year || 0) * 10000 + (m.startDate?.month || 0) * 100 + (m.startDate?.day || 0),
    score: m.averageScore ? (m.averageScore / 10).toFixed(1) : null,
    averageScore: m.averageScore || 0,
    popularity: m.popularity || 0,
    genres: m.genres || [],
    tags: m.tags || [],
    isAdult: !!m.isAdult,
    hasEnglishDub,
    studios: (m.studios?.nodes || []).map((s) => s.name),
    mediaListEntry: m.mediaListEntry || null,
  };
}

const CARD_FIELDS_NO_DUB = `
  id idMal type format status episodes duration season seasonYear averageScore popularity genres isAdult
  bannerImage startDate { year month day }
  title { romaji english native }
  coverImage { extraLarge large }
  description(asHtml: false)
  nextAiringEpisode { episode airingAt }
  studios(isMain: true) { nodes { name } }
`;

const CARD_FIELDS = CARD_FIELDS_NO_DUB;

export async function hydrateDubCast(items = [], token = null) {
  if (!items.length) return items;
  queueDubHydration(items, token);
  return items.map((a) => {
    if (isKnownDub(a.id)) return a.hasEnglishDub ? a : { ...a, hasEnglishDub: true };
    return a;
  });
}

export function buildHomeShelfSpecs(filter) {
  switch (filter) {
    case "TV Series":
      return [
        { key: "tv_trend", label: "Trending TV Series", format: "TV", sort: "TRENDING_DESC" },
        { key: "tv_air", label: "Airing TV Simulcasts", format: "TV", status: "RELEASING", sort: "POPULARITY_DESC" },
        { key: "tv_top", label: "Top Rated TV Series", format: "TV", sort: "SCORE_DESC" },
        { key: "tv_pop", label: "All-Time Popular TV", format: "TV", sort: "POPULARITY_DESC" },
      ];
    case "Movies":
      return [
        { key: "mv_top", label: "Acclaimed Anime Movies", format: "MOVIE", sort: "SCORE_DESC" },
        { key: "mv_pop", label: "Most Popular Movies", format: "MOVIE", sort: "POPULARITY_DESC" },
        { key: "mv_trend", label: "Trending Anime Films", format: "MOVIE", sort: "TRENDING_DESC" },
        { key: "mv_rom", label: "Romance & Drama Films", format: "MOVIE", genre: "Romance", sort: "SCORE_DESC" },
      ];
    case "Simulcasts":
      return [
        { key: "sim_pop", label: "Popular Simulcasts", status: "RELEASING", sort: "POPULARITY_DESC" },
        { key: "sim_trend", label: "Trending This Season", status: "RELEASING", sort: "TRENDING_DESC" },
        { key: "sim_top", label: "Highest Rated Airing", status: "RELEASING", sort: "SCORE_DESC" },
        { key: "sim_up", label: "Upcoming & Anticipated", status: "NOT_YET_RELEASED", sort: "POPULARITY_DESC" },
      ];
    case "Top Rated":
      return [
        { key: "tr_all", label: "Top Rated All-Time", sort: "SCORE_DESC" },
        { key: "tr_tv", label: "Top Rated TV Series", format: "TV", sort: "SCORE_DESC" },
        { key: "tr_mv", label: "Top Rated Movies", format: "MOVIE", sort: "SCORE_DESC" },
        { key: "tr_fav", label: "Most Favorited", sort: "FAVOURITES_DESC" },
      ];
    case "Music & Idols":
      return [
        { key: "mu_pop", label: "Music Anime Hits", genre: "Music", sort: "POPULARITY_DESC" },
        { key: "mu_idol", label: "Idol & Stage Spotlight", tag: "Idol", sort: "POPULARITY_DESC" },
        { key: "mu_top", label: "Top Rated Music Anime", genre: "Music", sort: "SCORE_DESC" },
        { key: "mu_band", label: "Bands & Live Performance", tag: "Band", sort: "SCORE_DESC" },
      ];
    case "Slice of Life":
      return [
        { key: "sol_pop", label: "Slice of Life Favorites", genre: "Slice of Life", sort: "POPULARITY_DESC" },
        { key: "sol_cgdct", label: "Cute Girls Doing Cute Things", tag: "Cute Girls Doing Cute Things", sort: "SCORE_DESC" },
        { key: "sol_iya", label: "Iyashikei & Cozy", tag: "Iyashikei", sort: "SCORE_DESC" },
        { key: "sol_top", label: "Top Rated Slice of Life", genre: "Slice of Life", sort: "SCORE_DESC" },
      ];
    case "Action":
    case "Romance":
    case "Fantasy":
    case "Comedy":
    case "Sci-Fi":
      return [
        { key: "g_trend", label: `Trending ${filter}`, genre: filter, sort: "TRENDING_DESC" },
        { key: "g_pop", label: `Popular ${filter}`, genre: filter, sort: "POPULARITY_DESC" },
        { key: "g_top", label: `Top Rated ${filter}`, genre: filter, sort: "SCORE_DESC" },
        { key: "g_air", label: `Airing ${filter}`, genre: filter, status: "RELEASING", sort: "POPULARITY_DESC" },
      ];
    default: // All
      return [
        { key: "trending", label: "Trending Now", sort: "TRENDING_DESC" },
        { key: "simulcasts", label: "Airing Simulcasts", status: "RELEASING", sort: "POPULARITY_DESC" },
        { key: "top", label: "Top Rated All-Time", sort: "SCORE_DESC" },
        { key: "popular", label: "All-Time Fan Favorites", sort: "POPULARITY_DESC" },
        { key: "movies", label: "Acclaimed Anime Movies", format: "MOVIE", sort: "SCORE_DESC" },
        { key: "action", label: "Action & Shounen", genre: "Action", sort: "POPULARITY_DESC" },
        { key: "romance", label: "Romance & CGDCT", genre: "Romance", sort: "SCORE_DESC" },
        { key: "sol", label: "Slice of Life & Cozy", genre: "Slice of Life", sort: "SCORE_DESC" },
        { key: "fantasy", label: "Fantasy & Adventure", genre: "Fantasy", sort: "POPULARITY_DESC" },
        { key: "comedy", label: "Comedy Hits", genre: "Comedy", sort: "SCORE_DESC" },
        { key: "scifi", label: "Sci-Fi & Psychological", genre: "Sci-Fi", sort: "SCORE_DESC" },
        { key: "music", label: "Music & Idols", genre: "Music", sort: "POPULARITY_DESC" },
        { key: "upcoming", label: "Upcoming & Anticipated", status: "NOT_YET_RELEASED", sort: "POPULARITY_DESC" },
      ];
  }
}

function buildMediaFilterArgs(spec, allowAdult = false) {
  const args = ["type: ANIME"];
  if (!allowAdult) args.push("isAdult: false");
  if (spec.sort) args.push(`sort: ${spec.sort}`);
  if (spec.format) args.push(`format: ${spec.format}`);
  if (spec.status) args.push(`status: ${spec.status}`);
  if (spec.genre) args.push(`genre: ${JSON.stringify(spec.genre)}`);
  if (spec.tag) args.push(`tag: ${JSON.stringify(spec.tag)}`);
  return args.join(", ");
}

export async function fetchCuratedHomeShelves(filter = "All", allowAdult = false, token = null, forceRefresh = false) {
  const cacheKey = `home:${filter}:${allowAdult ? 1 : 0}`;
  const disk = readDiskCache(cacheKey);
  const HOME_FRESH_MS = 60 * 60 * 1000; // 1 hour fresh across restarts
  const HOME_STALE_MS = 24 * 60 * 60 * 1000; // 24 hours stale fallback on 429/offline
  if (!forceRefresh && disk?.data && Date.now() - disk.ts < HOME_FRESH_MS) {
    for (const s of disk.data) applyKnownDubsToList(s.items);
    queueDubHydration(disk.data.flatMap((s) => s.items.slice(0, 8)), token);
    return disk.data;
  }
  const specs = buildHomeShelfSpecs(filter);
  const out = [];
  try {
    // Batch 7 aliases per GraphQL query (only 2 requests for the entire Home dashboard!)
    for (let i = 0; i < specs.length; i += 7) {
      const chunk = specs.slice(i, i + 7);
      const body = chunk.map((s) => `${s.key}: Page(page: 1, perPage: 24) { media(${buildMediaFilterArgs(s, allowAdult)}) { ${CARD_FIELDS} } }`).join("\n");
      const data = await aniListQuery(`query { ${body} }`, {}, token);
      for (const s of chunk) {
        const items = (data[s.key]?.media || []).map(normalizeAnime).filter(Boolean);
        out.push({ ...s, items });
      }
    }
    writeDiskCache(cacheKey, out);
    queueDubHydration(out.flatMap((s) => s.items.slice(0, 8)), token);
    return out;
  } catch (e) {
    if (disk?.data && Date.now() - disk.ts < HOME_STALE_MS) {
      for (const s of disk.data) applyKnownDubsToList(s.items);
      return disk.data;
    }
    throw e;
  }
}

export async function fetchBrowsePage(spec, page = 1, allowAdult = false, token = null) {
  const cacheKey = page === 1 ? `browse:${JSON.stringify(spec)}:${allowAdult ? 1 : 0}` : null;
  const disk = cacheKey ? readDiskCache(cacheKey) : null;
  if (disk?.data && Date.now() - disk.ts < 60 * 60 * 1000) {
    applyKnownDubsToList(disk.data.items);
    queueDubHydration(disk.data.items.slice(0, 20), token);
    return disk.data;
  }
  try {
    const q = `query($page: Int) { Page(page: $page, perPage: 24) { pageInfo { hasNextPage } media(${buildMediaFilterArgs(spec, allowAdult)}) { ${CARD_FIELDS} } } }`;
    const data = await aniListQuery(q, { page }, token);
    const items = await hydrateDubCast((data.Page?.media || []).map(normalizeAnime).filter(Boolean), token);
    const result = {
      hasNextPage: !!data.Page?.pageInfo?.hasNextPage,
      items,
    };
    if (cacheKey) writeDiskCache(cacheKey, result);
    return result;
  } catch (e) {
    if (disk?.data) { applyKnownDubsToList(disk.data.items); return disk.data; }
    throw e;
  }
}

export async function fetchRecommendationsForSeeds(seedIds = [], allowAdult = false, token = null) {
  // Exact 1:1 port of Android AniListClient.getRecommendations(mediaIds) + 6-hour persistent disk cache!
  const cleanIds = [...new Set(seedIds.map((x) => Number(x)).filter((x) => x > 0))].slice(0, 20);
  if (!cleanIds.length) return [];
  const cacheKey = `recs:${cleanIds.slice(0, 8).join(",")}:${allowAdult ? 1 : 0}`;
  const disk = readDiskCache(cacheKey);
  if (disk?.data && Date.now() - disk.ts < 6 * 60 * 60 * 1000) {
    applyKnownDubsToList(disk.data);
    queueDubHydration(disk.data.slice(0, 20), token);
    return disk.data;
  }
  try {
    const q = `query($ids: [Int]) {
      Page(page: 1, perPage: 50) {
        media(id_in: $ids, type: ANIME) {
          id
          recommendations(perPage: 10, sort: [RATING_DESC]) {
            nodes {
              mediaRecommendation { ${CARD_FIELDS_NO_DUB} }
            }
          }
        }
      }
    }`;
    const data = await aniListQuery(q, { ids: cleanIds }, token);
    const seedSet = new Set(cleanIds);
    const seen = new Set(cleanIds);
    const out = [];
    for (const m of data?.Page?.media || []) {
      for (const node of m?.recommendations?.nodes || []) {
        const rec = node?.mediaRecommendation;
        const a = normalizeAnime(rec);
        if (!a || seedSet.has(a.id) || seen.has(a.id)) continue;
        if (!allowAdult && a.isAdult) continue;
        seen.add(a.id);
        out.push(a);
      }
    }
    const finalItems = await hydrateDubCast(out.slice(0, 60), token);
    writeDiskCache(cacheKey, finalItems);
    return finalItems;
  } catch (e) {
    if (disk?.data) { applyKnownDubsToList(disk.data); return disk.data; }
    throw e;
  }
}

export async function fetchSimulcastCalendar(token = null) {
  const cacheKey = "browse:calendar";
  const disk = readDiskCache(cacheKey);
  if (disk?.data && Date.now() - disk.ts < 30 * 60 * 1000) {
    applyKnownDubsToList(disk.data);
    return disk.data;
  }
  try {
    const now = Math.floor(Date.now() / 1000);
    const q = `query($now: Int) {
      Page(page: 1, perPage: 30) {
        airingSchedules(airingAt_greater: $now, sort: TIME) {
          episode airingAt
          media { ${CARD_FIELDS} }
        }
      }
    }`;
    const data = await aniListQuery(q, { now }, token);
    const seen = new Set();
    const list = [];
    for (const row of data.Page?.airingSchedules || []) {
      if (!row.media || row.media.isAdult || seen.has(row.media.id)) continue;
      seen.add(row.media.id);
      const a = normalizeAnime(row.media);
      if (a) { a.nextAiring = { episode: row.episode, airingAt: row.airingAt }; list.push(a); }
    }
    const finalItems = await hydrateDubCast(list, token);
    writeDiskCache(cacheKey, finalItems);
    return finalItems;
  } catch (e) {
    if (disk?.data) { applyKnownDubsToList(disk.data); return disk.data; }
    throw e;
  }
}

export async function searchAniList(search, { allowAdult = false, token = null } = {}) {
  const adultArg = allowAdult ? "" : ", isAdult: false";
  const q = `query($search: String) {
    Page(page: 1, perPage: 36) {
      media(type: ANIME, search: $search, sort: [SEARCH_MATCH, POPULARITY_DESC]${adultArg}) { ${CARD_FIELDS} }
    }
  }`;
  const data = await aniListQuery(q, { search }, token);
  return hydrateDubCast((data.Page?.media || []).map(normalizeAnime).filter(Boolean), token);
}

export async function browseHentaiSuggestions(token = null) {
  const q = `query {
    Page(page: 1, perPage: 30) {
      media(type: ANIME, isAdult: true, sort: POPULARITY_DESC) { ${CARD_FIELDS} }
    }
  }`;
  const data = await aniListQuery(q, {}, token);
  return (data.Page?.media || []).map(normalizeAnime).filter(Boolean);
}

export async function searchAniListUsers(search, token = null) {
  const q = `query($search: String) {
    Page(page: 1, perPage: 25) {
      users(search: $search) {
        id name avatar { large medium } bannerImage
        isFollowing isFollower
        statistics { anime { count episodesWatched minutesWatched meanScore } }
      }
    }
  }`;
  const data = await aniListQuery(q, { search }, token);
  return data.Page?.users || [];
}

export async function fetchAnimeDetails(id, token = null) {
  const key = `${id}:${token ? "auth" : "anon"}`;
  if (detailCache.has(key)) return detailCache.get(key);
  const diskKey = `detail:${key}`;
  const disk = readDiskCache(diskKey);
  if (disk?.data && Date.now() - disk.ts < 6 * 60 * 60 * 1000) {
    if (isKnownDub(disk.data.id)) disk.data.hasEnglishDub = true;
    detailCache.set(key, disk.data);
    return disk.data;
  }
  try {
    const q = `query($id: Int!) {
      Media(id: $id, type: ANIME) {
        ${CARD_FIELDS}
        tags { name rank isMediaSpoiler isAdult }
        externalLinks { site url }
        ${token ? "mediaListEntry { id status progress score }" : ""}
        relations {
          edges {
            relationType
            node { id idMal type format status episodes season seasonYear averageScore genres isAdult title { romaji english native } coverImage { extraLarge large } bannerImage }
          }
        }
        recommendations(page: 1, perPage: 16, sort: RATING_DESC) {
          nodes { mediaRecommendation { ${CARD_FIELDS} } }
        }
        cast: characters(page: 1, perPage: 20, sort: [ROLE, RELEVANCE]) {
          edges {
            role
            node { id name { full } image { large medium } }
            voiceActors(sort: LANGUAGE) { id name { full } languageV2 image { medium } }
          }
        }
      }
    }`;
    const data = await aniListQuery(q, { id: Number(id) }, token);
    const m = data.Media;
    const anime = normalizeAnime(m);
    if (anime) {
      anime.tags = m.tags || [];
      anime.externalLinks = m.externalLinks || [];
      anime.relations = (m.relations?.edges || [])
        .filter((e) => e.node?.type === "ANIME")
        .map((e) => ({ relationType: e.relationType, anime: normalizeAnime(e.node) }))
        .filter((x) => x.anime);
      anime.recommendations = await hydrateDubCast(
        (m.recommendations?.nodes || [])
          .map((n) => normalizeAnime(n.mediaRecommendation))
          .filter(Boolean),
        token
      );
      anime.characters = (m.cast?.edges || []).map((e) => ({
        id: e.node?.id,
        role: e.role,
        name: e.node?.name?.full || "Character",
        image: e.node?.image?.large || e.node?.image?.medium || null,
        vaJa: (e.voiceActors || []).find((v) => /japanese/i.test(v.languageV2 || "")) || null,
        vaEn: (e.voiceActors || []).find((v) => /english/i.test(v.languageV2 || "")) || null,
      }));
      anime.hasEnglishDub = anime.hasEnglishDub || anime.characters.some((c) => !!c.vaEn);
      if (anime.hasEnglishDub) recordKnownDub(anime.id);
      else {
        dubCastCache.set(Number(anime.id), { dub: false, ts: Date.now() });
        if (onDubPersistCb) onDubPersistCb(exportDubCacheObject());
      }
      anime.friendsWatching = [];
      try {
        const followingClause = token ? ", isFollowing: true" : "";
        const fq = `query($mediaId: Int!) {
          Page(page: 1, perPage: 15) {
            activities(mediaId: $mediaId${followingClause}, type_in: [ANIME_LIST], sort: ID_DESC) {
              ... on ListActivity {
                status progress
                user { id name avatar { medium } }
              }
            }
          }
        }`;
        const fData = await aniListQuery(fq, { mediaId: Number(id) }, token);
        const seen = new Set();
        for (const act of fData.Page?.activities || []) {
          if (!act?.user?.id || seen.has(act.user.id)) continue;
          seen.add(act.user.id);
          anime.friendsWatching.push({
            status: act.status || "watched",
            progress: act.progress || "",
            user: act.user,
          });
        }
      } catch {}
      detailCache.set(key, anime);
      writeDiskCache(diskKey, anime);
    }
    return anime;
  } catch (e) {
    if (disk?.data) {
      detailCache.set(key, disk.data);
      return disk.data;
    }
    throw e;
  }
}

export async function fetchStaffWorks(staffId, token = null) {
  const q = `query($id: Int) {
    Staff(id: $id) {
      id name { full } image { large medium } languageV2
      characterMedia(page: 1, perPage: 30, sort: POPULARITY_DESC) {
        edges {
          characterRole
          characters { name { full } image { medium } }
          node { ${CARD_FIELDS} }
        }
      }
    }
  }`;
  const data = await aniListQuery(q, { id: staffId }, token);
  const st = data.Staff;
  if (!st) return null;
  return {
    id: st.id,
    name: st.name?.full || "Voice Actor",
    image: st.image?.large || st.image?.medium || null,
    language: st.languageV2 || "",
    works: (st.characterMedia?.edges || []).map((e) => ({
      role: e.characterRole,
      character: e.characters?.[0]?.name?.full || "",
      anime: normalizeAnime(e.node),
    })).filter((w) => w.anime),
  };
}

export async function fetchAniListViewer(token) {
  const q = `query {
    Viewer {
      id name avatar { large medium } bannerImage
      mediaListOptions { scoreFormat }
      options { displayAdultContent }
    }
  }`;
  const data = await aniListQuery(q, {}, token);
  return data.Viewer;
}

export async function fetchUserAnimeLists(userId, token, forceRefresh = false) {
  const cacheKey = `lists:${userId}`;
  const disk = readDiskCache(cacheKey);
  if (!forceRefresh && disk?.data && Date.now() - disk.ts < 20 * 60 * 1000) {
    for (const b of disk.data) applyKnownDubsToList(b.items);
    const watching = disk.data.filter((b) => b.status === "CURRENT" || b.status === "REPEATING").flatMap((b) => b.items);
    queueDubHydration(watching.slice(0, 25), token);
    return disk.data;
  }
  try {
    const q = `query($userId: Int) {
      MediaListCollection(userId: $userId, type: ANIME, sort: UPDATED_TIME_DESC) {
        lists {
          name status isCustomList isSplitCompletedList
          entries {
            id status progress score updatedAt createdAt
            media { ${CARD_FIELDS_NO_DUB} }
          }
        }
      }
    }`;
    const data = await aniListQuery(q, { userId }, token);
    // Preserve ALL AniList lists including Rewatching, Split Completed Lists (Completed TV, Movie, OVA...), and Custom Lists!
    const buckets = [];
    for (const list of data.MediaListCollection?.lists || []) {
      const items = [];
      for (const entry of list.entries || []) {
        const anime = normalizeAnime(entry.media);
        if (!anime) continue;
        anime.mediaListEntry = {
          id: entry.id,
          status: entry.status,
          progress: entry.progress || 0,
          score: entry.score || 0,
          updatedAt: entry.updatedAt || 0,
          createdAt: entry.createdAt || 0,
        };
        items.push(anime);
      }
      buckets.push({
        id: list.name || list.status || "List",
        name: list.name || list.status || "List",
        status: list.status || null,
        isCustomList: !!list.isCustomList,
        isSplitCompletedList: !!list.isSplitCompletedList,
        items,
      });
    }
    writeDiskCache(cacheKey, buckets);
    const watching = buckets.filter((b) => b.status === "CURRENT" || b.status === "REPEATING").flatMap((b) => b.items);
    queueDubHydration(watching.slice(0, 25), token);
    return buckets;
  } catch (e) {
    if (disk?.data) {
      for (const b of disk.data) applyKnownDubsToList(b.items);
      return disk.data;
    }
    throw e;
  }
}

export async function saveAniListEntry(mediaId, { status, progress, score }, token) {
  const q = `mutation($mediaId: Int, $status: MediaListStatus, $progress: Int, $score: Float) {
    SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, score: $score) {
      id status progress score
    }
  }`;
  const vars = { mediaId };
  if (status != null) vars.status = status;
  if (progress != null) vars.progress = progress;
  if (score != null) vars.score = score;
  const data = await aniListQuery(q, vars, token);
  detailCache.clear();
  invalidateDetailDiskCache(mediaId);
  return data.SaveMediaListEntry;
}

export async function deleteAniListEntry(entryId, token, mediaId = null) {
  const q = `mutation($id: Int) { DeleteMediaListEntry(id: $id) { deleted } }`;
  const data = await aniListQuery(q, { id: entryId }, token);
  detailCache.clear();
  if (mediaId) invalidateDetailDiskCache(mediaId);
  return data.DeleteMediaListEntry;
}

// ============================================================================
// AniList Social Feed, Replies, User Profiles & Catbox Photo/GIF Upload
// ============================================================================
export async function fetchSocialActivities({ followingOnly = false, typeFilter = "ALL", page = 1, allowAdult = false, token = null } = {}) {
  const typeIn = typeFilter === "POSTS" ? "[TEXT]" : typeFilter === "WATCH" ? "[ANIME_LIST]" : "[TEXT, ANIME_LIST]";
  const q = `query($page: Int, $isFollowing: Boolean) {
    Page(page: $page, perPage: 25) {
      pageInfo { hasNextPage }
      activities(type_in: ${typeIn}, isFollowing: $isFollowing, sort: ID_DESC) {
        ... on TextActivity {
          id type text createdAt likeCount replyCount isLiked
          user { id name avatar { medium } }
        }
        ... on ListActivity {
          id type status progress createdAt likeCount replyCount isLiked
          user { id name avatar { medium } }
          media { ${CARD_FIELDS} }
        }
      }
    }
  }`;
  const data = await aniListQuery(q, { page, isFollowing: followingOnly && !!token ? true : undefined }, token);
  const items = (data.Page?.activities || [])
    .filter(Boolean)
    .filter((a) => allowAdult || !a.media?.isAdult);
  return { hasNextPage: !!data.Page?.pageInfo?.hasNextPage, items };
}

export async function fetchActivityReplies(activityId, token = null) {
  const q = `query($id: Int) {
    Page(page: 1, perPage: 30) {
      activityReplies(activityId: $id) {
        id text createdAt likeCount isLiked
        user { id name avatar { medium } }
      }
    }
  }`;
  const data = await aniListQuery(q, { id: activityId }, token);
  return data.Page?.activityReplies || [];
}

export async function postTextActivity(text, token) {
  const q = `mutation($text: String) { SaveTextActivity(text: $text) { id text createdAt } }`;
  return aniListQuery(q, { text }, token);
}

export async function postActivityReply(activityId, text, token) {
  const q = `mutation($activityId: Int, $text: String) { SaveActivityReply(activityId: $activityId, text: $text) { id text createdAt likeCount isLiked user { id name avatar { medium } } } }`;
  return aniListQuery(q, { activityId, text }, token);
}

export async function deleteActivity(id, token) {
  const q = `mutation($id: Int) { DeleteActivity(id: $id) { deleted } }`;
  return aniListQuery(q, { id }, token);
}

export async function toggleActivityLike(id, token) {
  const q = `mutation($id: Int) { ToggleLikeV2(id: $id, type: ACTIVITY) { ... on TextActivity { id isLiked likeCount } ... on ListActivity { id isLiked likeCount } } }`;
  return aniListQuery(q, { id }, token);
}

export async function toggleReplyLike(id, token) {
  const q = `mutation($id: Int) { ToggleLikeV2(id: $id, type: ACTIVITY_REPLY) { ... on ActivityReply { id isLiked likeCount } } }`;
  return aniListQuery(q, { id }, token);
}

export async function fetchUserProfile(userIdOrName, token = null) {
  const isNum = typeof userIdOrName === "number" || /^\d+$/.test(String(userIdOrName));
  const q = isNum
    ? `query($id: Int) { User(id: $id) { id name about(asHtml: false) avatar { large medium } bannerImage isFollowing isFollower statistics { anime { count episodesWatched minutesWatched meanScore } } } }`
    : `query($name: String) { User(name: $name) { id name about(asHtml: false) avatar { large medium } bannerImage isFollowing isFollower statistics { anime { count episodesWatched minutesWatched meanScore } } } }`;
  const data = await aniListQuery(q, isNum ? { id: Number(userIdOrName) } : { name: String(userIdOrName) }, token);
  return data.User || null;
}

export async function fetchUserFollowList(userId, isFollowers = false, page = 1, token = null) {
  const field = isFollowers ? "followers" : "following";
  // Strictly non-null Int! per AniList GraphQL schema!
  const q = `query($userId: Int!, $page: Int) {
    Page(page: $page, perPage: 50) {
      pageInfo { hasNextPage }
      ${field}(userId: $userId) { id name avatar { medium } isFollowing isFollower }
    }
  }`;
  const data = await aniListQuery(q, { userId: Number(userId), page }, token);
  return { hasNextPage: !!data.Page?.pageInfo?.hasNextPage, users: data.Page?.[field] || [] };
}

export async function toggleFollowUser(userId, token) {
  const q = `mutation($userId: Int) { ToggleFollow(userId: $userId) { id isFollowing isFollower } }`;
  const data = await aniListQuery(q, { userId: Number(userId) }, token);
  return data.ToggleFollow;
}

export async function uploadImageToCatbox(file) {
  const base64Data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });
  return invoke("http_upload_catbox", {
    fileName: file.name || "upload.png",
    mimeType: file.type || "application/octet-stream",
    base64Data,
  });
}

// ============================================================================
// Episode Metadata (Strictly Released-Only Episodes Matching Android!)
// ============================================================================
export function latestReleasedEpisode(anime) {
  if (!anime) return null;
  if (String(anime.status || "").toUpperCase() === "NOT_YET_RELEASED") return 0;
  if (String(anime.status || "").toUpperCase() === "FINISHED") {
    return anime.episodesCount > 0 ? anime.episodesCount : null;
  }
  if (anime.nextAiring?.episode > 0) return anime.nextAiring.episode - 1;
  return null;
}

function extractExplicitSeasonFromTitle(...titles) {
  for (const raw of titles) {
    const t = String(raw || "");
    const m = /\b(?:season|s)\s*0*(\d{1,2})\b/i.exec(t)
      || /\b(\d{1,2})(?:nd|rd|th)\s+season\b/i.exec(t)
      || /\bpart\s*0*(\d{1,2})\b/i.exec(t);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n >= 2 && n <= 20) return n;
    }
  }
  return null;
}

async function resolveKitsuIdByTitle(titles) {
  for (const raw of titles.filter(Boolean).slice(0, 2)) {
    try {
      const doc = await proxyJson(`https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(raw)}&page[limit]=3`, { timeoutMs: 6000 });
      const first = doc?.data?.[0];
      if (first?.id) return String(first.id);
    } catch {}
  }
  return null;
}

export async function fetchAnimeMappingAndEpisodes(anime) {
  const maxReleased = latestReleasedEpisode(anime);
  const cacheKey = `${anime.id}:${maxReleased ?? "all"}`;
  if (mappingCache.has(cacheKey)) return mappingCache.get(cacheKey);
  const inferredSeason = extractExplicitSeasonFromTitle(anime.title, anime.romaji) || 1;
  let mapping = { kitsuId: null, imdbId: null, malId: anime.idMal || null, seasonNumber: inferredSeason, episodes: [] };
  if (maxReleased === 0) {
    mappingCache.set(cacheKey, mapping);
    return mapping;
  }
  const nowMs = Date.now();
  try {
    const doc = await proxyJson(`${ANIZIP}?anilist_id=${anime.id}`, { timeoutMs: 10000 });
    const ids = doc.mappings || {};
    mapping.kitsuId = ids.kitsu_id || null;
    mapping.imdbId = ids.imdb_id || null;
    mapping.malId = ids.mal_id || anime.idMal || null;
    const rawEps = doc.episodes || {};
    const list = [];
    for (const [key, ep] of Object.entries(rawEps)) {
      const num = parseInt(key, 10);
      if (!Number.isFinite(num) || num <= 0) continue;
      if (maxReleased != null && num > maxReleased) continue;
      const airRaw = ep.airDateUtc || ep.airdate || ep.airDate || null;
      if (airRaw) {
        const airMs = Date.parse(airRaw);
        if (Number.isFinite(airMs) && airMs > nowMs) continue;
      }
      const hasExplicitSeason = ep.seasonNumber != null && Number.isFinite(Number(ep.seasonNumber));
      const epSeason = hasExplicitSeason ? Number(ep.seasonNumber) : inferredSeason;
      if (hasExplicitSeason && num === 1) mapping.seasonNumber = epSeason;
      list.push({
        number: num,
        seasonNumber: epSeason,
        hasExplicitSeason,
        tvdbEpisodeNumber: parseInt(ep.episodeNumber || num, 10) || num,
        absoluteEpisodeNumber: parseInt(ep.absoluteEpisodeNumber || "0", 10) || null,
        title: ep.title?.en || ep.title?.["x-jat"] || `Episode ${num}`,
        overview: ep.overview || ep.summary || "",
        thumbnail: ep.image || anime.banner || anime.poster || null,
        airdate: airRaw,
        runtime: ep.length || ep.runtime || anime.duration || null,
      });
    }
    list.sort((a, b) => a.number - b.number);
    mapping.episodes = list;
  } catch {}

  if (!mapping.kitsuId && !anime.isAdult) {
    mapping.kitsuId = await resolveKitsuIdByTitle([anime.romaji, anime.title]);
  }

  if (!mapping.episodes.length) {
    const fallbackCount = maxReleased != null
      ? maxReleased
      : Math.max(1, anime.episodesCount || (anime.format === "MOVIE" || anime.format === "MUSIC" ? 1 : 12));
    mapping.episodes = Array.from({ length: Math.max(0, fallbackCount) }, (_, i) => ({
      number: i + 1,
      seasonNumber: mapping.seasonNumber || 1,
      hasExplicitSeason: false,
      tvdbEpisodeNumber: i + 1,
      absoluteEpisodeNumber: null,
      title: anime.format === "MOVIE" || anime.format === "MUSIC" ? anime.title : `Episode ${i + 1}`,
      overview: "",
      thumbnail: anime.banner || anime.poster || null,
      runtime: anime.duration || null,
    }));
  }

  mappingCache.set(cacheKey, mapping);
  return mapping;
}

// ============================================================================
// Stream Sources (1:1 Android CrunchyrollStreamEngine.kt + FallbackStreamResolvers.kt)
// ============================================================================
const DUAL_AUDIO_RE = /(?:\bdual[ ._\-]?audio\b|\bdualaudio\b|\[dual]|\(dual\)|\.dual\.|\bmulti[ ._\-]?audio\b|\b2audio\b|\b(?:ja|jpn|jap)\s*[+/\-]\s*(?:en|eng)\b|\b(?:en|eng)\s*[+/\-]\s*(?:ja|jpn|jap)\b)/i;
const ENGLISH_DUB_RE = /(?:\b(?:eng|english|en)[ ._\-]?dub(?:bed)?\b|\bdub(?:bed)?[ ._\-]?(?:eng|english)\b|\[dub]|\(dub\)|\[yameii]|\bdubbed\b|\bdub\b)/i;
const FOREIGN_ONLY_DUB_RE = /(?:\banidub\b|\bdublado\b|\bsubtitulado\b|\bsubfrench\b|\b(?:rus|russian|ukr|ukrainian|ger|german|ita|italian|spa|spanish|latino|castellano|por|portuguese|pt[._\-]?br|fra|french|vf|vostfr|hin|hindi|tam|tamil|tel|telugu|ara|arabic|pol|polish|tur|turkish)\b)/i;
const EXPLICIT_ENGLISH_RE = /(?:\beng\b|\benglish\b|🇺🇸)/i;
const EXPLICIT_SEASON_EP_RE = /(?:\bs0*(\d{1,2})\s*e0*(\d{1,3})\b|\bseason\s*0*(\d{1,2})(?!\s*[-~]\s*(?:s?0*\d))\s*(?:\/|[-_:]|\be|ep\.?\s*)\s*0*(\d{1,3})\b)/i;

export function detectAudioType(raw) {
  const lower = String(raw || "").toLowerCase();
  const hasForeign = FOREIGN_ONLY_DUB_RE.test(lower);
  const hasEng = EXPLICIT_ENGLISH_RE.test(lower);
  if (DUAL_AUDIO_RE.test(lower)) {
    if (!hasForeign || hasEng || lower.includes("dual audio") || lower.includes("dual-audio")) {
      return "DUAL_AUDIO";
    }
  }
  if (ENGLISH_DUB_RE.test(lower)) {
    if (!hasForeign || hasEng) return "DUB";
  }
  return "SUB";
}

export function streamQuality(s) {
  const lower = `${s.name || ""} ${s.title || ""} ${s.behaviorHints?.filename || ""}`.toLowerCase();
  if (lower.includes("2160p") || lower.includes("4k")) return "4K";
  if (lower.includes("1080p")) return "1080p";
  if (lower.includes("720p")) return "720p";
  if (lower.includes("480p")) return "480p";
  return "1080p";
}

export function streamSeeds(s) {
  if (typeof s._seeds === "number") return s._seeds;
  const m = /(?:👤|seeders|seeds|peers)\s*:?\s*([\d,]+)|([\d,]+)\s*(?:seed|👤|peers)/i.exec(s.title || "");
  if (!m) return null;
  const num = parseInt(String(m[1] || m[2]).replace(/,/g, ""), 10);
  return Number.isFinite(num) ? num : null;
}

export function streamIsDub(s) {
  const t = detectAudioType(`${s.name || ""} ${s.title || ""} ${s.behaviorHints?.filename || ""}`);
  return t === "DUB" || t === "DUAL_AUDIO";
}

export function streamAudioLabel(s) {
  const t = detectAudioType(`${s.name || ""} ${s.title || ""} ${s.behaviorHints?.filename || ""}`);
  if (t === "DUAL_AUDIO") return "Japanese / English";
  if (t === "DUB") return "English Dub";
  return "Subtitled";
}

export function streamMagnet(s) {
  if (s.magnet) return s.magnet;
  if (!s.infoHash || !/^[a-f0-9]{40}$/i.test(s.infoHash)) return null;
  const extraTr = (s.sources || [])
    .map((t) => String(t || "").trim())
    .map((t) => (t.startsWith("tracker:") ? t.slice("tracker:".length) : t))
    .filter((t) => /^(?:udp|https?):\/\//i.test(t));
  const trackers = [...new Set([...extraTr, ...ANIME_TRACKERS])];
  return `magnet:?xt=urn:btih:${s.infoHash.toLowerCase()}${trackers.map((t) => `&tr=${encodeURIComponent(t)}`).join("")}`;
}

function isMismatchedSeasonFile(fileLine, expectedSeason, expectedAbsoluteEp) {
  if (expectedSeason <= 1 || !fileLine) return false;
  const m = EXPLICIT_SEASON_EP_RE.exec(fileLine);
  if (!m) return false;
  const fileSeason = parseInt(m[1] || m[3], 10);
  const fileEp = parseInt(m[2] || m[4], 10);
  if (!Number.isFinite(fileSeason) || !Number.isFinite(fileEp)) return false;
  if (fileSeason === expectedSeason) return false;
  if (fileSeason === 1 && expectedAbsoluteEp != null && fileEp === expectedAbsoluteEp) return false;
  return true;
}

function scoreAnimeStream(rawText, audioType, quality, seeders, preferredAudio, preferredQuality, priorityBonus = 0, isDirect = false) {
  let score = priorityBonus + (isDirect ? 80 : 0);
  const lower = String(rawText || "").toLowerCase();

  // 1. Seeder health (exact Android CrunchyrollStreamEngine tiers)
  if (seeders == null) score -= 100;
  else if (seeders >= 100) score += 450;
  else if (seeders >= 50) score += 380;
  else if (seeders >= 20) score += 310;
  else if (seeders >= 10) score += 240;
  else if (seeders >= 5) score += 160;
  else if (seeders >= 2) score += 80;
  else if (seeders === 1) score += 20;
  else score -= 400;
  score += Math.floor(Math.min(300, Math.max(0, seeders || 0)) / 3);

  // 2. Single-episode torrents prebuffer much faster than mega-batches
  const isMegaBatch = lower.includes("[batch]") || lower.includes("0001-") || lower.includes("season 01 -");
  score += isMegaBatch ? -180 : 140;

  // 3. Audio preference matching
  if (preferredAudio === "DUB") {
    score += audioType === "DUAL_AUDIO" ? 380 : audioType === "DUB" ? 350 : -150;
  } else {
    score += audioType === "SUB" ? 320 : audioType === "DUAL_AUDIO" ? 300 : audioType === "DUB" ? -180 : 100;
  }

  // 4. Resolution matching
  if (quality.toLowerCase() === preferredQuality.toLowerCase()) score += 240;
  else if (quality === "1080p") score += 200;
  else if (quality === "720p") score += 150;
  else if (quality === "4K") score += 60;

  // 5. Trusted fast-playback release groups
  if (lower.includes("subsplease") || lower.includes("erai-raws") || lower.includes("horriblesubs")) score += 220;
  else if (lower.includes("judas") || lower.includes("ember") || lower.includes("dkb") || lower.includes("asw") || lower.includes("toonshub")) score += 160;

  // 6. Penalize Dolby Vision / huge remuxes
  if (lower.includes(" dv ") || lower.includes(".dv.") || lower.includes("dolby vision") || lower.includes("remux")) score -= 350;

  return score;
}

function cleanQueryTitle(t) {
  return String(t || "").replace(/[:!?()[\]{}]/g, " ").replace(/\s+/g, " ").trim();
}

function slugifyTitle(t) {
  return String(t || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildAdultSlugCandidates(anime) {
  const rawList = [anime?.romaji, anime?.title].filter(Boolean);
  const out = [];
  const push = (s) => {
    const clean = slugifyTitle(s);
    if (clean.length >= 2 && !out.includes(clean)) out.push(clean);
  };
  for (const raw of rawList) {
    push(raw);
    const stripped = String(raw)
      .replace(/\s*[:\-–]\s*(?:the animation|ova|ona|episode\s*\d+).*$/i, "")
      .replace(/\s*\((?:ova|ona|tv|uncensored|censored|\d{4})\)\s*/gi, " ")
      .trim();
    if (stripped !== raw) push(stripped);
    const noSubtitle = String(raw).split(/[:\-–]/)[0]?.trim();
    if (noSubtitle && noSubtitle.length >= 3) push(noSubtitle);
  }
  return out.slice(0, 5);
}

async function resolveHstreamFallback(anime, epNum) {
  const slugs = buildAdultSlugCandidates(anime);
  if (!slugs.length) return [];
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    Referer: "https://hstream.moe/",
  };

  for (const slug of slugs) {
    const pageUrl = `https://hstream.moe/hentai/${slug}-${epNum}`;
    try {
      const resp = await proxyFetchRaw(pageUrl, { headers, timeoutMs: 9000 });
      if (!resp.ok || !resp.body) continue;
      const html = resp.body;
      const epId = /id=["']e_id["'][^>]*value=["'](\d+)["']/i.exec(html)?.[1]
        || /value=["'](\d+)["'][^>]*id=["']e_id["']/i.exec(html)?.[1]
        || /episode_id["']?\s*[:=]\s*["']?(\d+)/i.exec(html)?.[1];
      const csrf = /<meta[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)["']/i.exec(html)?.[1]
        || /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']csrf-token["']/i.exec(html)?.[1]
        || "";
      if (!epId) continue;

      const setCookies = resp.headers?.["set-cookie"] || resp.headers?.["Set-Cookie"] || "";
      const cookiePairs = String(setCookies)
        .split(/,(?=\s*[A-Za-z0-9_-]+=)/)
        .map((c) => c.split(";")[0]?.trim())
        .filter(Boolean);
      const xsrf = cookiePairs.find((c) => /^XSRF-TOKEN=/i.test(c))?.split("=")[1] || "";

      const apiHeaders = {
        ...headers,
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Origin: "https://hstream.moe",
        Referer: pageUrl,
      };
      if (csrf) apiHeaders["X-CSRF-TOKEN"] = csrf;
      if (xsrf) apiHeaders["X-XSRF-TOKEN"] = decodeURIComponent(xsrf);
      if (cookiePairs.length) apiHeaders.Cookie = cookiePairs.join("; ");

      const apiResp = await proxyFetchRaw("https://hstream.moe/player/api", {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify({ episode_id: String(epId) }),
        timeoutMs: 9000,
      });
      if (!apiResp.ok || !apiResp.body) continue;
      const data = JSON.parse(apiResp.body);
      const streamUrlPath = String(data.stream_url || "").replace(/^\/+/, "");
      const domains = [
        ...(Array.isArray(data.stream_domains) ? data.stream_domains : []),
        ...(Array.isArray(data.asia_stream_domains) ? data.asia_stream_domains : []),
      ]
        .map((d) => String(d || "").replace(/\/+$/, ""))
        .filter((d) => d.startsWith("https://"));
      if (!streamUrlPath || !domains.length) continue;

      const base = `${domains[0]}/${streamUrlPath}`;
      const engSubAss = `${base}/eng.ass`;
      const engSubVtt = `${base}/eng.vtt`;
      const subs = [
        { lang: "en", url: engSubAss, label: "English (ASS)" },
        { lang: "en", url: engSubVtt, label: "English (VTT)" },
      ];
      const candidates = [];
      if (data.resolution === "4k" || data.resolution === "2160p") {
        candidates.push({ url: `${base}/2160/manifest.mpd`, q: "4K", prio: 290 });
      }
      candidates.push(
        { url: `${base}/1080/manifest.mpd`, q: "1080p", prio: 280 },
        { url: `${base}/720/manifest.mpd`, q: "720p", prio: 260 },
        { url: `${base}/x264.720p.mp4`, q: "720p", prio: 270 }
      );

      const streams = [];
      for (const c of candidates) {
        try {
          const probe = await proxyFetchRaw(c.url, {
            method: "HEAD",
            headers: { Referer: "https://hstream.moe/" },
            timeoutMs: 5000,
          });
          if (!probe.ok && probe.status !== 405) continue;
        } catch {
          continue;
        }
        streams.push({
          name: `Direct ${c.q}`,
          title: `${anime.title} · Episode ${epNum} (${c.q} Direct)`,
          url: c.url,
          subtitles: subs,
          _seeds: 120,
          _priority: c.prio,
        });
      }
      if (streams.length) return streams;
    } catch {}
  }
  return [];
}

async function resolveHentaiMamaFallback(anime, epNum) {
  const slugs = buildAdultSlugCandidates(anime);
  if (!slugs.length) return [];
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Referer: "https://hentaimama.io/",
  };

  for (const slug of slugs) {
    const epUrl = `https://hentaimama.io/episodes/${slug}-episode-${epNum}/`;
    try {
      const resp = await proxyFetchRaw(epUrl, { headers, timeoutMs: 9000 });
      if (!resp.ok || !resp.body) continue;
      const html = resp.body;
      const streams = [];
      const addMedia = (mediaUrl, label = "Direct 720p") => {
        if (!mediaUrl || !/^https?:\/\//i.test(mediaUrl)) return;
        if (streams.some((s) => s.url === mediaUrl)) return;
        streams.push({
          name: label,
          title: `${anime.title} · Episode ${epNum} (${label})`,
          url: mediaUrl,
          _seeds: 90,
          _priority: 220,
        });
      };

      for (const m of html.matchAll(/(https?:\/\/[^"'\\\s<>]+\.(?:mp4|m3u8)(?:\?[^"'\\\s<>]*)?)/gi)) {
        addMedia(m[1], m[1].includes("1080") ? "Direct 1080p" : "Direct 720p");
      }

      const ajaxMatch = /action["']?\s*:\s*["']get_player_contents["'][\s\S]{0,160}?a["']?\s*:\s*["']([^"']+)["']/i.exec(html);
      if (!streams.length && ajaxMatch?.[1]) {
        const ajaxRes = await proxyFetchRaw("https://hentaimama.io/wp-admin/admin-ajax.php", {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: epUrl,
          },
          body: `action=get_player_contents&a=${encodeURIComponent(ajaxMatch[1])}`,
          timeoutMs: 8000,
        });
        if (ajaxRes.ok && ajaxRes.body) {
          const decoded = ajaxRes.body.replace(/\\\//g, "/");
          for (const m of decoded.matchAll(/(https?:\/\/[^"'\\\s<>]+\.(?:mp4|m3u8)(?:\?[^"'\\\s<>]*)?)/gi)) {
            addMedia(m[1], m[1].includes("1080") ? "Direct 1080p" : "Direct 720p");
          }
          const iframeSrc = /src=["'](https?:\/\/[^"']+)["']/i.exec(decoded)?.[1];
          if (!streams.length && iframeSrc) {
            const ifr = await proxyFetchRaw(iframeSrc, { headers: { ...headers, Referer: epUrl }, timeoutMs: 8000 }).catch(() => null);
            if (ifr?.ok && ifr.body) {
              for (const m of ifr.body.matchAll(/(https?:\/\/[^"'\\\s<>]+\.(?:mp4|m3u8)(?:\?[^"'\\\s<>]*)?)/gi)) {
                addMedia(m[1], m[1].includes("1080") ? "Direct 1080p" : "Direct 720p");
              }
            }
          }
        }
      }
      if (streams.length) return streams;
    } catch {}
  }
  return [];
}

function titleMatchesAdultResult(torrentTitle, anime, epNum) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const hay = ` ${norm(torrentTitle)} `;
  const candidates = [anime?.romaji, anime?.title].filter(Boolean);
  let titleOk = false;
  for (const c of candidates) {
    const toks = norm(c).split(" ").filter((w) => w.length >= 3 && !["the", "and", "ova", "ona", "animation"].includes(w));
    if (!toks.length) continue;
    const hits = toks.filter((w) => hay.includes(` ${w} `)).length;
    if (hits >= Math.max(1, Math.ceil(toks.length * 0.5))) {
      titleOk = true;
      break;
    }
  }
  if (!titleOk) return false;
  if (anime?.format === "MOVIE" || anime?.format === "MUSIC") return true;
  const epRe = new RegExp(`(?:^|[^0-9])0*${epNum}(?:$|[^0-9])`);
  const isBatch = /\b(?:batch|complete|1\s*-\s*\d+|01\s*-\s*\d+|all episodes)\b/i.test(torrentTitle);
  return epRe.test(torrentTitle) || isBatch;
}

async function searchNyaaFallback(anime, epNum) {
  const isMovie = anime.format === "MOVIE" || anime.format === "MUSIC";
  const isAdultAnime = Boolean(anime.isAdult || (anime.genres || []).some((g) => /hentai/i.test(g)));
  const isEcchi = (anime.genres || []).some((g) => /ecchi/i.test(g));
  const titles = [...new Set([anime.romaji, anime.title].map(cleanQueryTitle).filter((s) => s.length >= 2))];
  if (!titles.length) return [];
  const epPad = String(epNum).padStart(2, "0");
  const queries = isMovie
    ? titles.slice(0, 2)
    : [`${titles[0]} ${epPad}`, `${titles[0]} ${epNum}`, ...(titles[1] ? [`${titles[1]} ${epPad}`] : []), ...(isAdultAnime ? [titles[0]] : [])];
  const hosts = (isAdultAnime || isEcchi)
    ? ["https://sukebei.nyaa.si", "https://nyaa.si", "https://nyaa.land"]
    : ["https://nyaa.si", "https://nyaa.land"];

  const out = [];
  for (const host of hosts) {
    // CRITICAL: On nyaa.si, 1_1 is AMV! Anime English-translated is 1_2. On sukebei, 1_1 is Art - Anime.
    const useCat = host.includes("sukebei") ? "1_1" : (anime.format === "MUSIC" ? "0_0" : "1_2");
    for (const q of queries) {
      try {
        const xml = await proxyFetch(`${host}/?page=rss&q=${encodeURIComponent(q)}&c=${useCat}&f=0`, { timeoutMs: 9000 });
        const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
        for (const m of items.slice(0, 25)) {
          const block = m[1];
          const title = (/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i.exec(block)?.[1] || "").trim();
          const hash = (/<nyaa:infoHash>([a-f0-9]{40})<\/nyaa:infoHash>/i.exec(block)?.[1] || "").toLowerCase();
          const seeds = parseInt(/<nyaa:seeders>(\d+)<\/nyaa:seeders>/i.exec(block)?.[1] || "0", 10);
          const size = (/<nyaa:size>([^<]+)<\/nyaa:size>/i.exec(block)?.[1] || "").trim();
          if (!hash || seeds <= 0) continue;
          if (/\b(?:flac|mp3|ost|soundtrack|manga|vol\.?\s*\d|cbz|epub|pdf|doujin|cg\s*set|game)\b/i.test(title)) continue;
          if (isAdultAnime && !titleMatchesAdultResult(title, anime, epNum)) continue;
          out.push({
            name: host.includes("sukebei") ? "Adult Archive" : "Archive",
            title: `${title}\n👤 ${seeds} 💾 ${size}`,
            infoHash: hash,
            fileIdx: null,
            _seeds: seeds,
            _priority: 0,
          });
        }
        if (out.length) return out;
      } catch {}
    }
  }
  return out;
}

export async function findAnimeSources(anime, mapping, epNum, preferDub = false, preferredQuality = "1080p") {
  const isMovie = anime.format === "MOVIE";
  const isAdultAnime = Boolean(anime.isAdult || (anime.genres || []).some((g) => /hentai/i.test(g)));
  const isEcchi = (anime.genres || []).some((g) => /ecchi/i.test(g));
  const isMusic = anime.format === "MUSIC";
  const epMeta = (mapping.episodes || []).find((e) => e.number === epNum);
  const expectedSeason = (epMeta?.hasExplicitSeason ? epMeta.seasonNumber : null)
    || (mapping.seasonNumber > 1 ? mapping.seasonNumber : null)
    || epMeta?.seasonNumber
    || 1;
  const expectedAbsolute = epMeta?.absoluteEpisodeNumber || null;

  const lookups = [];
  if (isMovie) {
    if (mapping.kitsuId) lookups.push({ type: "movie", id: `kitsu:${mapping.kitsuId}`, priority: 200 });
    if (mapping.imdbId) lookups.push({ type: "movie", id: mapping.imdbId, priority: 0 });
  } else {
    if (mapping.kitsuId) lookups.push({ type: "series", id: `kitsu:${mapping.kitsuId}:${epNum}`, priority: 200 });
    if (mapping.imdbId) {
      const tvdbEp = epMeta?.tvdbEpisodeNumber || epNum;
      lookups.push({ type: "series", id: `${mapping.imdbId}:${expectedSeason}:${tvdbEp}`, priority: 0 });
      if (expectedAbsolute && (expectedSeason !== 1 || expectedAbsolute !== tvdbEp)) {
        lookups.push({ type: "series", id: `${mapping.imdbId}:1:${expectedAbsolute}`, priority: -300 });
      }
    }
  }

  const adultDirectPromise = isAdultAnime
    ? Promise.all([
        resolveHstreamFallback(anime, epNum).catch(() => []),
        resolveHentaiMamaFallback(anime, epNum).catch(() => []),
      ]).then((res) => res.flat())
    : Promise.resolve([]);

  const fetched = await Promise.all(
    lookups.map(async (lk) => {
      try {
        const doc = await proxyJson(`${TORRENTIO}/stream/${lk.type}/${lk.id}.json`, { timeoutMs: 10000 });
        return (doc.streams || []).map((s) => ({ ...s, _priority: lk.priority }));
      } catch {
        return [];
      }
    })
  );

  let all = [
    ...(await adultDirectPromise),
    ...fetched
      .flat()
      .filter((s) => streamMagnet(s) || (s.url && s.url.startsWith("https://")))
      .filter((s) => {
        if (isMovie) return true;
        const fileLine = s.behaviorHints?.filename || String(s.title || "").split("\n")[0] || "";
        return !isMismatchedSeasonFile(fileLine, expectedSeason, expectedAbsolute);
      }),
  ];

  const needsFallback = !all.length || all.every((s) => !s.url && (streamSeeds(s) ?? 0) === 0);
  if (needsFallback || !lookups.length || isAdultAnime || isEcchi || isMusic) {
    const nyaa = await searchNyaaFallback(anime, epNum);
    all = [...all, ...nyaa];
  }

  const prefAudio = preferDub ? "DUB" : "SUB";
  const prefQ = /2160p|4k/i.test(preferredQuality) ? "4K" : preferredQuality;
  const bestByKey = new Map();

  for (const s of all) {
    const combined = `${s.name || ""} ${s.title || ""} ${s.behaviorHints?.filename || ""}`;
    const audioType = detectAudioType(combined);
    const quality = streamQuality(s);
    const seeds = streamSeeds(s);
    const isDirect = Boolean(s.url && s.url.startsWith("https://"));
    const score = scoreAnimeStream(combined, audioType, quality, seeds, prefAudio, prefQ, s._priority || 0, isDirect);
    const k = isDirect ? `url:${s.url}` : `bt:${(s.infoHash || "").toLowerCase()}:${s.fileIdx ?? -1}`;
    const prev = bestByKey.get(k);
    if (!prev || score > prev.score) bestByKey.set(k, { s, score });
  }

  return [...bestByKey.values()]
    .sort((a, b) => b.score - a.score)
    .map((x) => x.s);
}

export async function findAnimeSubtitles(anime, mapping, epNum) {
  if (!mapping?.imdbId) return [];
  const isMovie = anime.format === "MOVIE";
  const epMeta = (mapping.episodes || []).find((e) => e.number === epNum);
  const expectedSeason = (epMeta?.hasExplicitSeason ? epMeta.seasonNumber : null)
    || (mapping.seasonNumber > 1 ? mapping.seasonNumber : null)
    || epMeta?.seasonNumber
    || 1;
  const tvdbEp = epMeta?.tvdbEpisodeNumber || epNum;
  const id = isMovie ? mapping.imdbId : `${mapping.imdbId}:${expectedSeason}:${tvdbEp}`;
  for (const base of OPENSUBS) {
    try {
      const doc = await proxyJson(`${base}/subtitles/${isMovie ? "movie" : "series"}/${id}.json`, { timeoutMs: 7000 });
      const subs = (doc.subtitles || []).filter((s) => s.url && s.url.startsWith("https://"));
      if (subs.length) return subs.slice(0, 16);
    } catch {}
  }
  return [];
}

export async function findAniSkipSegments(malId, epNum) {
  if (!malId) return [];
  try {
    const doc = await proxyJson(`${ANISKIP}/${malId}/${epNum}?types[]=op&types[]=ed&episodeLength=0`, { timeoutMs: 5000 });
    if (!doc.found || !Array.isArray(doc.results)) return [];
    return doc.results.map((r) => ({
      type: r.skipType,
      action: r.skipType === "op" ? "Skip OP" : "Skip ED",
      start: r.interval.startTime,
      end: r.interval.endTime,
    }));
  } catch {
    return [];
  }
}

export async function runAnimeDiagnostics(onStep) {
  const checks = [
    ["AniList Account & Catalog", () => aniListQuery("query { Page(page:1,perPage:1){ media(type:ANIME,sort:TRENDING_DESC){ id } } }")],
    ["Episode Info", () => proxyJson(`${ANIZIP}?anilist_id=154587`, { timeoutMs: 8000 })],
    ["Primary Streaming", () => proxyJson(`${TORRENTIO}/stream/series/kitsu:46474:1.json`, { timeoutMs: 10000 })],
    ["Backup Streaming", () => proxyFetch("https://nyaa.si/?page=rss&q=frieren&c=1_2&f=0", { timeoutMs: 8000 })],
    ["Opening Skip Timers", () => proxyJson(`${ANISKIP}/52991/1?types[]=op&episodeLength=0`, { timeoutMs: 6000 })],
  ];
  const results = [];
  for (let i = 0; i < checks.length; i++) {
    const [name, fn] = checks[i];
    const t0 = performance.now();
    onStep?.(i, checks.length, `Checking ${name}…`);
    try {
      await fn();
      results.push({ name, ok: true, ms: Math.round(performance.now() - t0), detail: "Connected" });
    } catch {
      results.push({ name, ok: false, ms: Math.round(performance.now() - t0), detail: "Unavailable" });
    }
  }
  onStep?.(checks.length, checks.length, "All checks finished");
  return results;
}

// ============================================================================
// Dub Release Schedule (RockinChaos/AniSchedule, 20m TTL) + Remote Notice
// ============================================================================
const DUB_FEED_URL = "https://raw.githubusercontent.com/RockinChaos/AniSchedule/master/raw/dub-episode-feed.json";
const DUB_SCHED_URL = "https://raw.githubusercontent.com/RockinChaos/AniSchedule/master/raw/dub-schedule.json";
let dubScheduleMem = null;
let dubScheduleInFlight = null;

function normDubTitle(t) {
  return String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function parseEpochSec(val) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val > 1e12 ? Math.floor(val / 1000) : Math.floor(val);
  }
  if (typeof val === "string" && val.trim()) {
    const n = Number(val);
    if (Number.isFinite(n) && n > 1e8) return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
    const ms = Date.parse(val);
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return null;
}

export async function fetchDubSchedule(force = false) {
  const TTL = 20 * 60 * 1000;
  if (!force && dubScheduleMem && Date.now() - dubScheduleMem.ts < TTL) return dubScheduleMem.data;
  const disk = !force ? readDiskCache("dub_schedule_v1") : null;
  if (disk?.data && Date.now() - disk.ts < TTL) {
    dubScheduleMem = { ts: disk.ts, data: disk.data };
    return disk.data;
  }
  if (dubScheduleInFlight) return dubScheduleInFlight;

  dubScheduleInFlight = (async () => {
    const [feed, sched] = await Promise.all([
      proxyJson(DUB_FEED_URL, { timeoutMs: 8000 }).catch(() => null),
      proxyJson(DUB_SCHED_URL, { timeoutMs: 8000 }).catch(() => null),
    ]);
    const rawItems = [
      ...(Array.isArray(feed) ? feed : (feed?.episodes || feed?.data || [])),
      ...(Array.isArray(sched) ? sched : (sched?.schedule || sched?.data || [])),
    ].filter(Boolean);

    const parsed = [];
    for (const row of rawItems) {
      const anilistId = Number(row.anilistId || row.anilist_id || row.media?.id || row.id || 0) || null;
      const malId = Number(row.malId || row.mal_id || row.idMal || row.media?.idMal || 0) || null;
      const ep = Number(row.episode || row.episodeNumber || row.ep || 0) || null;
      const airingAt = parseEpochSec(row.airingAt || row.airDate || row.episodeDate || row.date || row.timestamp || row.time);
      const titles = [row.title, row.englishTitle, row.romajiTitle, row.name, row.media?.title?.english, row.media?.title?.romaji]
        .filter((s) => typeof s === "string" && s.trim().length >= 2);
      if (!anilistId && !malId && !titles.length) continue;
      parsed.push({ anilistId, malId, ep, airingAt, normTitles: titles.map(normDubTitle) });
    }
    const now = Date.now();
    dubScheduleMem = { ts: now, data: parsed };
    if (parsed.length) writeDiskCache("dub_schedule_v1", parsed);
    return parsed;
  })().finally(() => { dubScheduleInFlight = null; });

  return dubScheduleInFlight;
}

export function getDubScheduleInfo(anime, scheduleEntries = null) {
  const list = scheduleEntries || dubScheduleMem?.data || [];
  if (!anime || !list.length) return null;
  const alId = Number(anime.id || 0);
  const malId = Number(anime.idMal || 0);
  const targetTitles = [anime.title, anime.romaji].filter(Boolean).map(normDubTitle);

  const matches = list.filter((row) => {
    if (alId && row.anilistId && row.anilistId === alId) return true;
    if (malId && row.malId && row.malId === malId) return true;
    if (targetTitles.length && row.normTitles?.length) {
      return row.normTitles.some((nt) => targetTitles.includes(nt));
    }
    return false;
  });
  if (!matches.length) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  let nextDubEpisode = null;
  let nextDubAiringAt = null;
  let latestDubbedEpisode = 0;

  for (const m of matches) {
    if (m.airingAt && m.airingAt > nowSec) {
      if (nextDubAiringAt == null || m.airingAt < nextDubAiringAt) {
        nextDubAiringAt = m.airingAt;
        nextDubEpisode = m.ep || null;
      }
    } else if (m.ep && m.ep > latestDubbedEpisode) {
      latestDubbedEpisode = m.ep;
    }
  }
  if (!latestDubbedEpisode && nextDubEpisode && nextDubEpisode > 1) {
    latestDubbedEpisode = nextDubEpisode - 1;
  }
  return {
    hasSchedule: true,
    nextDubEpisode,
    nextDubAiringAt,
    latestDubbedEpisode: latestDubbedEpisode || null,
  };
}

export function compareSemver(a, b) {
  const parse = (v) => {
    const clean = String(v || "0.0.0").trim().replace(/^v/i, "").split("+")[0];
    const [core, pre] = clean.split("-", 2);
    const [maj = 0, min = 0, pat = 0] = core.split(".").map((n) => parseInt(n, 10) || 0);
    const preNum = pre ? (parseInt((pre.match(/(\d+)$/) || [])[1] || "0", 10) || 0) : 0;
    return [maj, min, pat, pre ? 0 : 1, preNum];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < pa.length; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export async function fetchRemoteNotice(appId, currentVersion) {
  const urls = [
    "https://maruchan.pages.dev/apps/remote-notice.json",
    "https://raw.githubusercontent.com/JmDemisana/Maru-Cloudflare/main/public/apps/remote-notice.json",
  ];
  let doc = null;
  for (const url of urls) {
    try {
      const res = await proxyFetchRaw(`${url}?t=${Math.floor(Date.now() / 60000)}`, { timeoutMs: 7000 });
      if (!res.ok || !res.body) continue;
      const parsed = JSON.parse(res.body);
      if (parsed && typeof parsed === "object") { doc = parsed; break; }
    } catch {}
  }
  if (!doc) return null;
  const list = Array.isArray(doc.notices) ? doc.notices : (doc.id ? [doc] : []);
  const nowMs = Date.now();
  const matching = list.filter((n) => {
    if (!n || !n.id || n.active === false) return false;
    const apps = Array.isArray(n.apps) ? n.apps : (n.app ? [n.app] : ["all"]);
    if (!apps.includes("all") && !apps.includes(appId)) return false;
    if (n.startsAt && Date.parse(n.startsAt) > nowMs) return false;
    if (n.expiresAt && Date.parse(n.expiresAt) < nowMs) return false;
    if (n.minVersion && compareSemver(currentVersion, n.minVersion) < 0) return false;
    if (n.maxVersion && compareSemver(currentVersion, n.maxVersion) > 0) return false;
    return true;
  });
  if (!matching.length) return null;
  const rank = { force_update: 3, soft_update: 2, announcement: 1 };
  matching.sort((a, b) => (rank[b.type] || 0) - (rank[a.type] || 0));
  return matching[0];
}
