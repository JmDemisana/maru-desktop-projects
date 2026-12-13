// Nanami Movies Desktop: Cinemeta, Torrentio, OpenSubtitles, IntroDB, SIMKL PKCE, and 2-in-1 Multi-Episode Engine

const invoke = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);

export const CINEMETA = "https://v3-cinemeta.strem.io";
export const TORRENTIO = "https://torrentio.strem.fun";
export const ANIZIP = "https://api.ani.zip/mappings";
export const OPENSUBS = ["https://opensubtitles-v3.strem.io", "https://opensubtitles.strem.io"];
export const INTRODB = "https://api.introdb.app/segments";
export const SIMKL_CLIENT_ID = "ac2e17ef7382fa9f3113b74345d22eadb36de496d3f2b5b52ebd1d030abce6fe";
export const SIMKL_REDIRECT_URI = "https://maruchan.pages.dev/simkl-integration";

const DEFAULT_TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://explodie.org:6969/announce",
  "http://nyaa.tracker.wf:7777/announce",
];

const metaCache = new Map();
const animeIdCache = new Map();

function decodeHtml(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function upgradeMetahubUrl(url, size) {
  if (!url) return null;
  return String(url).replace(/(images\.metahub\.space\/(?:poster|background)\/)(?:small|medium)\//i, `$1${size}/`);
}

export function isMatureTitle(title) {
  if (!title) return false;
  if (title.explicitlyAdult) return true;
  const cert = String(title.certification || "").trim().toUpperCase();
  return ["R", "NC-17", "TV-MA", "X", "18+", "ADULT"].includes(cert);
}

export function deriveMovieAdvisory(title) {
  const cert = String(title?.certification || "").trim().toUpperCase();
  const genres = (title?.genres || []).map((g) => g.toLowerCase());
  const genreSet = new Set(genres);
  const badge = cert
    || (title?.explicitlyAdult ? "18+"
      : (genreSet.has("horror") || genreSet.has("crime")) ? "16+"
        : (genreSet.has("family") || genreSet.has("kids")) ? "PG"
          : "13+");
  const warnings = [];
  if (genreSet.has("horror")) warnings.push("Frightening Scenes");
  if (genreSet.has("crime") || genreSet.has("war") || genreSet.has("thriller")) warnings.push("Violence");
  else if (genreSet.has("action")) warnings.push("Action Violence");
  if (genreSet.has("mystery") || genreSet.has("thriller")) warnings.push("Intense Themes");
  if (genreSet.has("romance") && isMatureTitle(title)) warnings.push("Mature Themes");
  if (isMatureTitle(title) && !warnings.length) warnings.push("Mature Themes, Language");
  const isMature = isMatureTitle(title) || ["18+", "R", "NC-17", "TV-MA"].includes(badge);
  const uniqueWarnings = [...new Set(warnings)].slice(0, 3);
  return {
    badge,
    level: isMature ? "mature" : "standard",
    isMature,
    warnings: uniqueWarnings,
    summary: uniqueWarnings.join(", "),
  };
}

export function languageName(code) {
  const map = {
    eng: "English", en: "English", jpn: "Japanese", ja: "Japanese",
    spa: "Spanish", es: "Spanish", fra: "French", fre: "French", fr: "French",
    deu: "German", ger: "German", de: "German", ita: "Italian", it: "Italian",
    por: "Portuguese", pt: "Portuguese", pob: "Portuguese (BR)",
    kor: "Korean", ko: "Korean", zho: "Chinese", chi: "Chinese", zh: "Chinese",
    fil: "Filipino", tgl: "Tagalog", tl: "Tagalog", rus: "Russian", ru: "Russian",
    ara: "Arabic", ar: "Arabic", hin: "Hindi", hi: "Hindi", ind: "Indonesian", id: "Indonesian",
    tha: "Thai", th: "Thai", vie: "Vietnamese", vi: "Vietnamese",
    nld: "Dutch", dut: "Dutch", pol: "Polish", tur: "Turkish", ukr: "Ukrainian",
  };
  const key = String(code || "").trim().toLowerCase().split(/[-_]/)[0];
  return map[key] || (code ? String(code).toUpperCase() : "Unknown");
}

export async function isAnimeImdbId(imdbId) {
  if (!imdbId) return false;
  if (animeIdCache.has(imdbId)) return animeIdCache.get(imdbId);
  try {
    const doc = await proxyJson(`${ANIZIP}?imdb_id=${encodeURIComponent(imdbId)}`, { timeoutMs: 4500 });
    const isAni = Boolean(doc?.mappings?.anilist_id || doc?.mappings?.mal_id);
    animeIdCache.set(imdbId, isAni);
    return isAni;
  } catch {
    return false;
  }
}

export async function filterOutAnimeTitles(items, concurrency = 6) {
  if (!Array.isArray(items) || !items.length) return [];
  const keep = new Array(items.length).fill(true);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor++;
      const item = items[i];
      if (!item?.imdbId) continue;
      if (await isAnimeImdbId(item.imdbId)) keep[i] = false;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return items.filter((_, i) => keep[i]);
}

export async function proxyJson(url, options = {}) {
  const res = await invoke("http_fetch", {
    req: {
      url,
      method: options.method || "GET",
      headers: options.headers || {},
      body: options.body || null,
      timeoutMs: options.timeoutMs || 18000,
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return JSON.parse(res.body);
}

function normalizeTitle(kind, raw, includeEpisodes = false) {
  if (!raw || !raw.id || !/^tt\d+$/.test(raw.id)) return null;
  const ratingVal = parseFloat(raw.imdbRating);
  const episodes = includeEpisodes && Array.isArray(raw.videos)
    ? raw.videos
        .filter((v) => typeof v.season === "number" && typeof v.episode === "number" && v.episode > 0)
        .map((v) => {
          const epRating = parseFloat(v.imdbRating || v.rating);
          return {
            id: v.id || `${raw.id}:${v.season}:${v.episode}`,
            title: decodeHtml(v.name || v.title || `Episode ${v.episode}`),
            season: v.season,
            episode: v.episode,
            thumbnail: v.thumbnail || null,
            overview: decodeHtml(v.overview || v.description || ""),
            releasedAt: v.released || null,
            rating: Number.isFinite(epRating) && epRating > 0 ? epRating : null,
            available: !v.released || new Date(v.released).getTime() <= Date.now(),
          };
        })
        .sort((a, b) => (a.season - b.season) || (a.episode - b.episode))
    : [];

  const trailers = Array.isArray(raw.trailers) ? raw.trailers : [];
  const trailerStreams = Array.isArray(raw.trailerStreams) ? raw.trailerStreams : [];
  const trailerId = trailers.find((t) => t?.source)?.source || trailerStreams.find((t) => t?.ytId)?.ytId || null;
  const writers = Array.isArray(raw.writer) ? raw.writer : (Array.isArray(raw.writers) ? raw.writers : []);
  const country = String(raw.country || "").trim();
  const genres = Array.isArray(raw.genres) ? raw.genres : (Array.isArray(raw.genre) ? raw.genre : []);
  const cert = raw.certification || null;
  const explicitlyAdult = Boolean(raw.adult) || /^(NC-17|X|18\+|ADULT)$/i.test(String(cert || ""));

  return {
    kind,
    imdbId: raw.id,
    refKey: `${kind}:${raw.id}`,
    title: decodeHtml(raw.name || raw.id),
    poster: upgradeMetahubUrl(raw.poster, "medium"),
    backdrop: upgradeMetahubUrl(raw.background, "large"),
    logo: raw.logo || null,
    year: raw.releaseInfo ? String(raw.releaseInfo).slice(0, 9) : (raw.year ? String(raw.year) : ""),
    runtime: raw.runtime || "",
    overview: decodeHtml(raw.description || ""),
    genres,
    cast: Array.isArray(raw.cast) ? raw.cast : [],
    directors: Array.isArray(raw.director) ? raw.director : [],
    writers,
    country,
    trailerId,
    releasedAt: raw.released || null,
    explicitlyAdult,
    rating: Number.isFinite(ratingVal) && ratingVal > 0 ? ratingVal : null,
    certification: cert,
    status: raw.status || null,
    episodes,
  };
}

export async function fetchCatalog(kind, feed = "top", genre = null, skip = 0) {
  const addonType = kind === "SERIES" ? "series" : "movie";
  const extras = [];
  if (genre) extras.push(`genre=${encodeURIComponent(genre)}`);
  if (skip > 0) extras.push(`skip=${skip}`);
  const path = extras.length
    ? `${CINEMETA}/catalog/${addonType}/${feed}/${extras.join("&")}.json`
    : `${CINEMETA}/catalog/${addonType}/${feed}.json`;
  const data = await proxyJson(path);
  return (data.metas || [])
    .map((m) => normalizeTitle(kind, m, false))
    .filter(Boolean);
}

export async function fetchDetails(kind, imdbId) {
  const cacheKey = `${kind}:${imdbId}`;
  if (metaCache.has(cacheKey)) return metaCache.get(cacheKey);
  const addonType = kind === "SERIES" ? "series" : "movie";
  const data = await proxyJson(`${CINEMETA}/meta/${addonType}/${imdbId}.json`);
  const parsed = normalizeTitle(kind, data.meta, true);
  if (parsed) metaCache.set(cacheKey, parsed);
  return parsed;
}

export async function searchCatalog(query) {
  const term = query.trim();
  if (!term) return [];
  const [movies, series] = await Promise.all([
    proxyJson(`${CINEMETA}/catalog/movie/top/search=${encodeURIComponent(term)}.json`).catch(() => ({ metas: [] })),
    proxyJson(`${CINEMETA}/catalog/series/top/search=${encodeURIComponent(term)}.json`).catch(() => ({ metas: [] })),
  ]);
  const out = [];
  for (const m of (movies.metas || []).slice(0, 24)) {
    const t = normalizeTitle("MOVIE", m, false);
    if (t) out.push(t);
  }
  for (const s of (series.metas || []).slice(0, 24)) {
    const t = normalizeTitle("SERIES", s, false);
    if (t) out.push(t);
  }
  return out;
}

// ============================================================================
// Multi-Episode 2-in-1 / 3-in-1 Detection Engine (1:1 Parity with Android!)
// ============================================================================
const VIDEO_EXT_RE = /\.(mkv|mp4|webm|m4v|avi|ts|mov)$/i;
const META_LINE_RE = /^[👤💾⚙️🇬🇧🇷🇺🇺🇦🇪🇸🇫🇷🇩🇪🇮🇹🇯🇵🇨🇳🇰🇷🇵🇹🇵🇱🇹🇷]/;
const EXTRA_FOLDER_RE = /(?:^|[/\\])(?:featurettes?|extras?|bonus|specials?|deleted[ ._-]?scenes?|shorts?|samples?|trailers?)(?:[/\\]|$)/i;
const SAMPLE_FILE_RE = /(?:^|[ ._\-/\\])sample(?:[ ._-]|\.(?:mkv|mp4|avi|webm)$)/i;
const SEASON_EP_RANGE_RE = /(?:^|[^a-z0-9])s0*(\d{1,3})[ ._-]*e0*(\d{1,3})\s*(?:[-–+&]|to)\s*(?:e0*)?(\d{1,3})(?!\d)/i;
const SEASON_EP_CHAINED_RE = /(?:^|[^a-z0-9])s0*(\d{1,3})((?:[ ._-]*e0*\d{1,3}){2,4})(?!\d)/i;
const SINGLE_EP_TOK_RE = /e0*(\d{1,3})/gi;
const CROSS_EP_RANGE_RE = /(?:^|[^a-z0-9])0*(\d{1,3})x0*(\d{1,3})\s*(?:[-–+&]|x)\s*(?:0*(\d{1,3})x)?0*(\d{1,3})(?!\d)/i;
const SEG_LETTERS_RE = /(?:^|[^a-z0-9])s0*(\d{1,3})[ ._-]*e0*(\d{1,3})([a-d]{2,4})(?![a-z0-9])/i;
const RELEASE_CUTOFF_RE = /(?:\s*\(\s*(?:2160p|1080p|720p|480p|360p|4k|web|hdtv|bluray|bdrip|dvdrip|dsnp|amzn|nf|hulu|x264|x265|hevc|av1).*|\s*\[.*|\b(?:2160p|1080p|720p|480p|360p|4k|web[- .]?dl|webrip|hdtv|bluray|bdrip|dvdrip|dsnp|amzn|x264|x265|h[ .]?264|h[ .]?265|hevc|aac\s*2\.?0|ddp\s*5\.?1|eac3|ac3|10bit|opus|rus|eng)\b.*)/i;
const SEG_SPLIT_RE = /\s*(?:&|\+|\/|\s-\s|\s–\s)\s*/;
const SINGLE_SLOT_EP_RE = /(?:^|[^a-z0-9])s0*(\d{1,3})[ ._-]*e0*(\d{1,3})(?!\d|\s*(?:[-–+&]|to)\s*(?:e0*)?\d|[ ._-]*e0*\d)/i;

export function normalizeEpKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function compactTitleKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

export function extractStreamFullPath(stream) {
  if (stream?.behaviorHints?.filename) return stream.behaviorHints.filename.trim();
  const lines = String(stream?.title || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !META_LINE_RE.test(l));
  return lines.find((l) => VIDEO_EXT_RE.test(l)) || lines[1] || lines[0] || "";
}

export function extractStreamFilename(stream) {
  const full = extractStreamFullPath(stream);
  return full ? full.split(/[/\\]/).pop().trim() : "";
}

export function isBonusExtraStream(stream, episode) {
  if (!episode || episode.season <= 0) return false;
  const full = extractStreamFullPath(stream);
  if (!full) return false;
  if (EXTRA_FOLDER_RE.test(full)) return true;
  const base = full.split(/[/\\]/).pop();
  return SAMPLE_FILE_RE.test(base);
}

function extractSegmentLabel(fileName, afterIndex) {
  if (afterIndex >= fileName.length) return null;
  let tail = fileName
    .slice(afterIndex)
    .replace(VIDEO_EXT_RE, "")
    .replace(RELEASE_CUTOFF_RE, "")
    .trim()
    .replace(/^[-–_.\s]+|[-–_.\s]+$/g, "");
  if (!tail) return null;
  if (!tail.includes(" ") && tail.includes(".")) tail = tail.replace(/\./g, " ");
  tail = tail.replace(/\s{2,}/g, " ").trim();
  return tail.length >= 3 && /[a-z]/i.test(tail) ? tail : null;
}

function matchSeasonEpisodeByTitle(segText, sameSeason, used) {
  const normSeg = normalizeEpKey(segText);
  const compSeg = compactTitleKey(segText);
  if (normSeg.length < 3 || compSeg.length < 3) return null;
  const cands = sameSeason.filter((e) => !used.has(e.episode));
  const exact = cands.find((e) => normalizeEpKey(e.title) === normSeg || compactTitleKey(e.title) === compSeg);
  if (exact) return exact;
  if (compSeg.length >= 5) {
    return cands.find((e) => {
      const nt = normalizeEpKey(e.title);
      const ct = compactTitleKey(e.title);
      return (nt.length >= 5 && (nt.includes(normSeg) || normSeg.includes(nt)))
        || (ct.length >= 5 && (ct.includes(compSeg) || compSeg.includes(ct)));
    }) || null;
  }
  return null;
}

function buildParts(fileEps, segmentLabel, sameSeason) {
  const byNum = new Map(sameSeason.map((e) => [e.episode, e]));
  const pieces = segmentLabel ? segmentLabel.split(SEG_SPLIT_RE).map((s) => s.trim()).filter(Boolean) : [];
  if (pieces.length === fileEps.length) {
    const used = new Set();
    return pieces.map((piece, idx) => {
      const matched = matchSeasonEpisodeByTitle(piece, sameSeason, used);
      const epNum = matched ? matched.episode : fileEps[idx];
      used.add(epNum);
      return { partNumber: idx + 1, episodeNumber: epNum, title: matched?.title || piece };
    });
  }
  return fileEps.map((epNum, idx) => {
    const meta = byNum.get(epNum);
    const metaTitle = meta && meta.title && meta.title.toLowerCase() !== `episode ${epNum}` ? meta.title : null;
    return { partNumber: idx + 1, episodeNumber: epNum, title: metaTitle };
  });
}

export function formatCoverageTitle(cov, setNumber = null) {
  if (!cov) return "";
  const prefix = setNumber != null
    ? `Set ${setNumber}`
    : cov.parts.length === 1
      ? `S${cov.season}:E${cov.parts[0].episodeNumber}`
      : `${cov.parts.length}-in-1`;
  if (cov.parts.length === 1) {
    const p = cov.parts[0];
    const t = p.title && p.title.toLowerCase() !== `episode ${p.episodeNumber}` ? p.title : null;
    return t ? `${prefix} · ${t}` : prefix;
  }
  const named = cov.parts
    .map((p) => (p.title && p.title.toLowerCase() !== `episode ${p.episodeNumber}` ? p.title : null))
    .filter(Boolean);
  if (named.length >= 2) return `${prefix} · ${named.join(" & ")}`;
  if (cov.segmentLabel) return `${prefix} · ${cov.segmentLabel}`;
  if (setNumber != null) return `${prefix} (${cov.episodes.map((n) => `E${n}`).join(", ")})`;
  return cov.badgeLabel;
}

function wrapCoverage(season, fileEpisodes, parts, segmentLabel) {
  const episodes = [...new Set(parts.map((p) => p.episodeNumber))];
  const isMultiEpisode = parts.length >= 2;
  const isRemapped = isMultiEpisode || (parts.length === 1 && fileEpisodes[0] !== parts[0].episodeNumber);
  const firstEpisode = Math.min(...fileEpisodes);
  const lastEpisode = Math.max(...fileEpisodes);
  const rangeLabel = fileEpisodes.length === 1
    ? `S${season}:E${firstEpisode}`
    : `S${season}:E${firstEpisode}-E${lastEpisode}`;
  const badgeLabel = `${parts.length}-in-1 · ${rangeLabel}`;
  const cardEpisodesBadge = episodes.length >= 2
    ? `${episodes.length}-in-1 · ${episodes.map((n) => `E${n}`).join(" + ")}`
    : rangeLabel;
  const base = {
    season,
    fileEpisodes,
    parts,
    segmentLabel,
    isMultiEpisode,
    isRemapped,
    episodes,
    firstEpisode,
    lastEpisode,
    rangeLabel,
    badgeLabel,
    cardEpisodesBadge,
  };
  base.combinedTitleLabel = formatCoverageTitle(base, null);
  return base;
}

export function detectMultiEpisodeCoverage(stream, episode, seasonEpisodes = []) {
  if (!stream || !episode || episode.season <= 0) return null;
  const cleanFile = extractStreamFilename(stream);
  if (!cleanFile) return null;
  const sameSeason = seasonEpisodes.filter((e) => e.season === episode.season).sort((a, b) => a.episode - b.episode);

  let m = SEASON_EP_RANGE_RE.exec(cleanFile);
  if (m) {
    const s = parseInt(m[1], 10), a = parseInt(m[2], 10), b = parseInt(m[3], 10);
    if (s === episode.season && b > a && b - a <= 3 && episode.episode >= a && episode.episode <= b) {
      const fileEps = Array.from({ length: b - a + 1 }, (_, i) => a + i);
      const label = extractSegmentLabel(cleanFile, m.index + m[0].length);
      return wrapCoverage(s, fileEps, buildParts(fileEps, label, sameSeason), label);
    }
  }

  m = SEASON_EP_CHAINED_RE.exec(cleanFile);
  if (m) {
    const s = parseInt(m[1], 10);
    const nums = [...new Set([...m[2].matchAll(SINGLE_EP_TOK_RE)].map((x) => parseInt(x[1], 10)))].sort((x, y) => x - y);
    if (s === episode.season && nums.length >= 2 && nums.length <= 4) {
      const a = nums[0], b = nums[nums.length - 1];
      if (b > a && b - a <= 3 && episode.episode >= a && episode.episode <= b) {
        const fileEps = Array.from({ length: b - a + 1 }, (_, i) => a + i);
        const label = extractSegmentLabel(cleanFile, m.index + m[0].length);
        return wrapCoverage(s, fileEps, buildParts(fileEps, label, sameSeason), label);
      }
    }
  }

  m = CROSS_EP_RANGE_RE.exec(cleanFile);
  if (m) {
    const s = parseInt(m[1], 10), a = parseInt(m[2], 10), s2 = m[3] ? parseInt(m[3], 10) : s, b = parseInt(m[4], 10);
    if (s === episode.season && s2 === s && b > a && b - a <= 3 && episode.episode >= a && episode.episode <= b) {
      const fileEps = Array.from({ length: b - a + 1 }, (_, i) => a + i);
      const label = extractSegmentLabel(cleanFile, m.index + m[0].length);
      return wrapCoverage(s, fileEps, buildParts(fileEps, label, sameSeason), label);
    }
  }

  if (sameSeason.length >= 2) {
    const normFile = normalizeEpKey(cleanFile.replace(VIDEO_EXT_RE, ""));
    if (normFile.length >= 8) {
      const hits = [];
      for (const ep of sameSeason) {
        const nt = normalizeEpKey(ep.title);
        if (nt.length < 5 || nt.startsWith("episode ")) continue;
        const pos = normFile.indexOf(nt);
        if (pos >= 0) hits.push({ ep, pos, len: nt.length });
      }
      hits.sort((a, b) => a.pos - b.pos);
      const filtered = hits.filter((h) => !hits.some((o) => o.ep.episode !== h.ep.episode && o.pos <= h.pos && o.pos + o.len >= h.pos + h.len)).map((h) => h.ep);
      if (filtered.length >= 2 && filtered.length <= 4 && filtered.some((e) => e.episode === episode.episode)) {
        const sortedNums = filtered.map((e) => e.episode).sort((a, b) => a - b);
        const fileEps = sortedNums[sortedNums.length - 1] - sortedNums[0] <= 3
          ? Array.from({ length: sortedNums[sortedNums.length - 1] - sortedNums[0] + 1 }, (_, i) => sortedNums[0] + i)
          : Array.from({ length: filtered.length }, (_, i) => episode.episode + i);
        const parts = filtered.map((ep, idx) => ({ partNumber: idx + 1, episodeNumber: ep.episode, title: ep.title }));
        return wrapCoverage(episode.season, fileEps, parts, filtered.map((e) => e.title).join(" & "));
      }
    }
  }

  m = SEG_LETTERS_RE.exec(cleanFile);
  if (m) {
    const s = parseInt(m[1], 10), base = parseInt(m[2], 10), letters = m[3].toLowerCase();
    if (s === episode.season && base === 1 && episode.episode === 1 && letters === "abcd".slice(0, letters.length)) {
      const fileEps = Array.from({ length: letters.length }, (_, i) => 1 + i);
      const label = extractSegmentLabel(cleanFile, m.index + m[0].length);
      return wrapCoverage(s, fileEps, buildParts(fileEps, label, sameSeason), label);
    }
  }
  return null;
}

export function resolveNextEpisode(episodes, current, coverage, cachedGroups = []) {
  if (!current) return null;
  const avail = episodes.filter((e) => e.available && (e.season > 0 || current.season === 0));
  if (cachedGroups && cachedGroups.length) {
    let gIdx = cachedGroups.findIndex((g) => g.playEpisode.id === current.id);
    if (gIdx < 0) {
      gIdx = cachedGroups.findIndex((g) => g.coverage && g.coverage.season === current.season && g.coverage.fileEpisodes.includes(current.episode));
    }
    if (gIdx >= 0) {
      if (cachedGroups[gIdx + 1]) return cachedGroups[gIdx + 1].playEpisode;
      return avail.find((c) => c.season > current.season) || null;
    }
  }
  const idx = avail.findIndex((e) => e.id === current.id);
  if (idx < 0) return null;
  if (!coverage || !coverage.isMultiEpisode || coverage.season !== current.season) return avail[idx + 1] || null;
  const fset = new Set(coverage.fileEpisodes);
  return avail.slice(idx + 1).find((c) => c.season !== current.season || (c.episode > coverage.lastEpisode && !fset.has(c.episode))) || null;
}

export function resolvePrevEpisode(episodes, current, coverage, cachedGroups = []) {
  if (!current) return null;
  const avail = episodes.filter((e) => e.available && (e.season > 0 || current.season === 0));
  if (cachedGroups && cachedGroups.length) {
    let gIdx = cachedGroups.findIndex((g) => g.playEpisode.id === current.id);
    if (gIdx < 0) {
      gIdx = cachedGroups.findIndex((g) => g.coverage && g.coverage.season === current.season && g.coverage.fileEpisodes.includes(current.episode));
    }
    if (gIdx >= 0) {
      if (cachedGroups[gIdx - 1]) return cachedGroups[gIdx - 1].playEpisode;
      const prevSeason = avail.filter((c) => c.season < current.season);
      return prevSeason.length ? prevSeason[prevSeason.length - 1] : null;
    }
  }
  const idx = avail.findIndex((e) => e.id === current.id);
  if (idx <= 0) return null;
  if (!coverage || !coverage.isMultiEpisode || coverage.season !== current.season) return avail[idx - 1] || null;
  const fset = new Set(coverage.fileEpisodes);
  const before = avail.slice(0, idx);
  for (let i = before.length - 1; i >= 0; i--) {
    const c = before[i];
    if (c.season !== current.season || (c.episode < coverage.firstEpisode && !fset.has(c.episode))) return c;
  }
  return null;
}

export function detectSingleSlotRemap(sources, episode, seasonEpisodes = []) {
  if (!sources || !sources.length || !episode || episode.season <= 0 || !seasonEpisodes.length) return null;
  const sameSeason = seasonEpisodes.filter((e) => e.season === episode.season).sort((a, b) => a.episode - b.episode);
  for (const src of sources.slice(0, 12)) {
    const fileName = extractStreamFilename(src);
    if (!fileName) continue;
    if (detectMultiEpisodeCoverage(src, episode, sameSeason)) continue;
    const m = SINGLE_SLOT_EP_RE.exec(fileName);
    if (!m) continue;
    const s = parseInt(m[1], 10), epNum = parseInt(m[2], 10);
    if (s !== episode.season || epNum !== episode.episode) continue;
    const label = extractSegmentLabel(fileName, m.index + m[0].length);
    if (!label) continue;
    const matched = matchSeasonEpisodeByTitle(label, sameSeason, new Set());
    if (!matched) continue;
    return wrapCoverage(s, [epNum], [{ partNumber: 1, episodeNumber: matched.episode, title: matched.title }], matched.title);
  }
  return null;
}

export function detectBestMultiEpisodeCoverage(sources, episode, seasonEpisodes = []) {
  if (!sources || !sources.length) return null;
  const topCov = detectMultiEpisodeCoverage(sources[0], episode, seasonEpisodes);
  if (!topCov) return null;
  if (topCov.segmentLabel) return topCov;
  for (const alt of sources.slice(1, 13)) {
    const altCov = detectMultiEpisodeCoverage(alt, episode, seasonEpisodes);
    if (altCov && altCov.segmentLabel && altCov.fileEpisodes.join(",") === topCov.fileEpisodes.join(",")) {
      return altCov;
    }
  }
  return topCov;
}

export function buildEpisodeCardGroups(seasonEpisodes, anchorCoverages = new Map()) {
  const sorted = [...seasonEpisodes].sort((a, b) => a.episode - b.episode);
  if (!sorted.length) return [];
  if (!anchorCoverages || anchorCoverages.size === 0) {
    return sorted.map((ep) => ({ id: ep.id, playEpisode: ep, episodes: [ep], coverage: null, isCombined: false }));
  }
  const byNum = new Map(sorted.map((e) => [e.episode, e]));
  const used = new Set();
  const slotted = [];
  const seenFileKeys = new Set();
  const ordered = [...anchorCoverages.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);

  for (const cov of ordered) {
    if (!cov) continue;
    const fk = cov.fileEpisodes.join(",");
    if (seenFileKeys.has(fk)) continue;
    seenFileKeys.add(fk);
    const anchorEp = cov.fileEpisodes.map((n) => byNum.get(n)).find(Boolean);
    if (!anchorEp) continue;
    const eps = cov.episodes.map((n) => byNum.get(n)).filter((e) => e && !used.has(e.episode));
    if (cov.isMultiEpisode && eps.length >= 2) {
      eps.forEach((e) => used.add(e.episode));
      slotted.push({
        slot: cov.firstEpisode,
        group: {
          id: eps.map((e) => e.id).join("+"),
          playEpisode: anchorEp,
          episodes: eps,
          coverage: cov,
          isCombined: true,
        },
      });
    } else if (!cov.isMultiEpisode && eps.length === 1) {
      eps.forEach((e) => used.add(e.episode));
      slotted.push({
        slot: cov.firstEpisode,
        group: {
          id: eps[0].id,
          playEpisode: anchorEp,
          episodes: eps,
          coverage: cov,
          isCombined: false,
        },
      });
    }
  }
  for (const ep of sorted) {
    if (!used.has(ep.episode)) {
      used.add(ep.episode);
      slotted.push({
        slot: ep.episode,
        group: { id: ep.id, playEpisode: ep, episodes: [ep], coverage: null, isCombined: false },
      });
    }
  }
  return slotted.sort((a, b) => a.slot - b.slot).map((x) => x.group);
}

const SEASON_CACHE_STORAGE = "nanami_movies_season_sets_v2";
const SEASON_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const seasonPairingCache = new Map();
const seasonPairingEpCounts = new Map();

(function hydrateSeasonPairingCache() {
  try {
    const raw = localStorage.getItem(SEASON_CACHE_STORAGE);
    if (!raw) return;
    const data = JSON.parse(raw);
    const now = Date.now();
    for (const [key, entry] of Object.entries(data || {})) {
      if (!entry || !entry.ts || now - entry.ts > SEASON_CACHE_TTL_MS || !Array.isArray(entry.items)) continue;
      const map = new Map();
      for (const it of entry.items) {
        if (!it || !it.s || !Array.isArray(it.f) || !Array.isArray(it.p)) continue;
        const cov = wrapCoverage(it.s, it.f, it.p, it.l || null);
        map.set(cov.firstEpisode, cov);
      }
      seasonPairingCache.set(key, map);
      if (entry.epCount) seasonPairingEpCounts.set(key, entry.epCount);
    }
  } catch {}
})();

function persistSeasonPairingCache(key, epCount, map) {
  try {
    const raw = localStorage.getItem(SEASON_CACHE_STORAGE);
    const data = raw ? JSON.parse(raw) : {};
    const items = [...map.values()].sort((a, b) => a.firstEpisode - b.firstEpisode).map((c) => ({
      s: c.season,
      f: c.fileEpisodes,
      p: c.parts,
      l: c.segmentLabel || null,
    }));
    data[key] = { ts: Date.now(), epCount, items };
    localStorage.setItem(SEASON_CACHE_STORAGE, JSON.stringify(data));
  } catch {}
}

export function getCachedSeasonCoverages(imdbId, season) {
  return seasonPairingCache.get(`${imdbId}:${season}`) || null;
}

export function getCachedSeasonGroups(imdbId, season, seasonEpisodes = []) {
  const map = seasonPairingCache.get(`${imdbId}:${season}`);
  if (!map || !seasonEpisodes.length) return [];
  if (![...map.values()].some((c) => c.isMultiEpisode)) return [];
  return buildEpisodeCardGroups(seasonEpisodes, map);
}

export function getCachedCoverageForFile(imdbId, season, fileEpisodes) {
  const map = seasonPairingCache.get(`${imdbId}:${season}`);
  if (!map) return null;
  const fk = fileEpisodes.join(",");
  for (const cov of map.values()) {
    if (cov.fileEpisodes.join(",") === fk) return cov;
  }
  return map.get(fileEpisodes[0]) || null;
}

export function getCachedCoverageForAnchor(imdbId, season, anchorEp) {
  const map = seasonPairingCache.get(`${imdbId}:${season}`);
  if (!map) return null;
  if (map.has(anchorEp)) return map.get(anchorEp);
  for (const cov of map.values()) {
    if (cov.fileEpisodes.includes(anchorEp)) return cov;
  }
  return null;
}

export function getSetNumberForAnchor(imdbId, season, anchorEp, seasonEpisodes = []) {
  const map = seasonPairingCache.get(`${imdbId}:${season}`);
  if (!map || ![...map.values()].some((c) => c.isMultiEpisode)) return null;
  if (seasonEpisodes.length) {
    const groups = buildEpisodeCardGroups(seasonEpisodes, map);
    const idx = groups.findIndex((g) => g.playEpisode.episode === anchorEp || (g.coverage && g.coverage.fileEpisodes.includes(anchorEp)));
    if (idx >= 0) return idx + 1;
  }
  const ordered = [...map.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const idx = ordered.findIndex((c) => c.firstEpisode === anchorEp || c.fileEpisodes.includes(anchorEp));
  return idx >= 0 ? idx + 1 : null;
}

export async function resolveSeasonEpisodeGroups(title, season, seasonEpisodes, preferredQuality, downloads, onUpdate) {
  const sorted = seasonEpisodes.filter((e) => e.season === season).sort((a, b) => a.episode - b.episode);
  if (sorted.length < 2 || season <= 0) {
    const plain = buildEpisodeCardGroups(sorted, new Map());
    onUpdate?.(plain);
    return plain;
  }
  const cacheKey = `${title.imdbId}:${season}`;
  const offline = new Map();
  const byNum = new Map(sorted.map((e) => [e.episode, e]));
  for (const d of (downloads || [])) {
    if (d.seriesId === title.imdbId && d.season === season && Array.isArray(d.coveredEpisodes) && d.coveredEpisodes.length >= 1) {
      const covered = [...new Set(d.coveredEpisodes)];
      if (covered.length < 2 && covered[0] === d.episode && !d.segmentLabel) continue;
      const parts = covered.map((num, idx) => ({
        partNumber: idx + 1,
        episodeNumber: num,
        title: byNum.get(num)?.title || (covered.length === 1 ? d.segmentLabel : null) || null,
      }));
      const start = d.episode || Math.min(...covered);
      const fileEps = Array.from({ length: covered.length }, (_, i) => start + i);
      offline.set(start, wrapCoverage(season, fileEps, parts, d.segmentLabel || null));
    }
  }

  const cachedCount = seasonPairingEpCounts.get(cacheKey);
  if (seasonPairingCache.has(cacheKey) && (!cachedCount || cachedCount === sorted.length)) {
    const merged = new Map([...offline, ...seasonPairingCache.get(cacheKey)]);
    const groups = buildEpisodeCardGroups(sorted, merged);
    onUpdate?.(groups);
    return groups;
  }

  const working = new Map(offline);
  if (working.size > 0) onUpdate?.(buildEpisodeCardGroups(sorted, working));

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const probe = async (ep, allowSingle) => {
    let failed = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const srcs = await findSources(title, ep, preferredQuality);
        const multi = detectBestMultiEpisodeCoverage(srcs, ep, sorted);
        if (multi) return { cov: multi, failed: false };
        if (allowSingle) {
          const single = detectSingleSlotRemap(srcs, ep, sorted);
          if (single) return { cov: single, failed: false };
        }
        return { cov: null, failed: false };
      } catch {
        failed = true;
        if (attempt === 0) await sleep(650);
      }
    }
    return { cov: null, failed };
  };

  const firstAvail = sorted.find((e) => e.available) || sorted[0];
  const res1 = await probe(firstAvail, false);
  const cov1 = res1.cov;
  if (!cov1 || !cov1.isMultiEpisode) {
    if (!res1.failed && working.size === 0) {
      seasonPairingCache.set(cacheKey, new Map());
      seasonPairingEpCounts.set(cacheKey, sorted.length);
      persistSeasonPairingCache(cacheKey, sorted.length, new Map());
    }
    const groups = buildEpisodeCardGroups(sorted, working);
    onUpdate?.(groups);
    return groups;
  }

  working.set(cov1.firstEpisode, cov1);
  let anyFailed = false;

  const step = Math.max(2, Math.min(3, cov1.fileEpisodes.length));
  const maxEp = Math.max(...sorted.map((e) => e.episode));
  const probed = new Set([firstAvail.episode]);
  const anchors = [];
  for (let c = cov1.lastEpisode + 1; c <= maxEp; c += step) {
    const ep = byNum.get(c);
    if (ep && ep.available) anchors.push(ep);
  }

  const mergeCov = (cov) => {
    if (!cov) return;
    const prev = working.get(cov.firstEpisode);
    if (!prev || (!prev.isMultiEpisode && cov.isMultiEpisode) || (!prev.segmentLabel && cov.segmentLabel)) {
      working.set(cov.firstEpisode, cov);
    }
  };

  for (let i = 0; i < anchors.length; i += 2) {
    const wave = anchors.slice(i, i + 2);
    const res = await Promise.all(wave.map(async (a) => [a.episode, await probe(a, true)]));
    for (const [epNum, out] of res) {
      probed.add(epNum);
      if (out.failed) anyFailed = true;
      mergeCov(out.cov);
    }
    await sleep(90);
  }

  const coveredSlots = new Set([...working.values()].flatMap((c) => c.fileEpisodes));
  const gaps = sorted.filter((e) => e.available && !coveredSlots.has(e.episode) && !probed.has(e.episode));
  for (let i = 0; i < gaps.length; i += 2) {
    const wave = gaps.slice(i, i + 2);
    const res = await Promise.all(wave.map(async (a) => [a.episode, await probe(a, true)]));
    for (const [, out] of res) {
      if (out.failed) anyFailed = true;
      mergeCov(out.cov);
    }
    await sleep(90);
  }

  if (!anyFailed) {
    const snap = new Map(working);
    seasonPairingCache.set(cacheKey, snap);
    seasonPairingEpCounts.set(cacheKey, sorted.length);
    persistSeasonPairingCache(cacheKey, sorted.length, snap);
  }
  const finalGroups = buildEpisodeCardGroups(sorted, working);
  onUpdate?.(finalGroups);
  return finalGroups;
}

// ============================================================================
// Torrentio Sources, Ranking, Magnet, Subtitles & IntroDB
// ============================================================================
export function streamQuality(s) {
  const m = /\b(2160p|1080p|720p|480p|360p|4K)\b/i.exec(`${s.name || ""} ${s.title || ""}`);
  if (!m) return null;
  const q = m[1].toLowerCase();
  return q === "2160p" || q === "4k" ? "4K" : q;
}

export function streamSeeds(s) {
  const m = /(?:👤\s*|\bseeders?\s*[:=]?\s*)(\d[\d,]*)/i.exec(s.title || "");
  return m ? parseInt(m[1].replace(/,/g, ""), 10) : null;
}

export function streamSizeMb(s) {
  const m = /(?:💾\s*)?(\d+(?:\.\d+)?)\s*(GB|GiB|MB|MiB)/i.exec(`${s.title || ""} ${s.name || ""}`);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[2].toUpperCase().startsWith("G") ? n * 1024 : n;
}

export function streamMagnet(s) {
  if (!s.infoHash || !/^[a-f0-9]{40}$/i.test(s.infoHash)) return null;
  const extraTr = (s.sources || [])
    .map((t) => String(t || "").trim())
    .map((t) => (t.startsWith("tracker:") ? t.slice("tracker:".length) : t))
    .filter((t) => /^(?:udp|https?):\/\//i.test(t));
  const trackers = [...new Set([...extraTr, ...DEFAULT_TRACKERS])];
  return `magnet:?xt=urn:btih:${s.infoHash.toLowerCase()}${trackers.map((t) => `&tr=${encodeURIComponent(t)}`).join("")}`;
}

export function streamDedupKey(s) {
  if (s.infoHash && /^[a-f0-9]{40}$/i.test(s.infoHash)) {
    return `bt:${s.infoHash.toLowerCase()}:${s.fileIdx ?? -1}`;
  }
  return s.url ? `url:${s.url}` : null;
}

export function streamDetailSummary(s, index, episode, seasonEpisodes) {
  const tags = [];
  if (index === 0) tags.push("Recommended");
  const cov = detectMultiEpisodeCoverage(s, episode, seasonEpisodes);
  if (cov && cov.isMultiEpisode) tags.push(cov.badgeLabel);
  if (s.url && s.url.startsWith("https://")) tags.push("Direct stream");
  const mb = streamSizeMb(s);
  if (mb) tags.push(mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
  const raw = `${s.name || ""} ${s.title || ""}`;
  if (/\batmos\b/i.test(raw)) tags.push("Dolby Atmos");
  else if (/\b(?:ddp?5\.?1|5\.1|eac3|ac3|dts)\b/i.test(raw)) tags.push("Surround 5.1");
  if (/\b(?:dovi|dolby[ .]?vision|\bdv\b)\b/i.test(raw)) tags.push("Dolby Vision");
  else if (/\bhdr10\+?\b|\bhdr\b/i.test(raw)) tags.push("HDR");
  if (/\b(?:multi[- .]?audio|dual[- .]?audio)\b/i.test(raw)) tags.push("Multi-Audio");
  return tags.join(" • ") || "Video source";
}

export async function findSources(title, episode, preferredQuality = "1080p") {
  const addonType = title.kind === "SERIES" ? "series" : "movie";
  const id = episode ? `${title.imdbId}:${episode.season}:${episode.episode}` : title.imdbId;
  const data = await proxyJson(`${TORRENTIO}/stream/${addonType}/${id}.json`);
  const raw = (data.streams || []).filter((s) => (s.url && s.url.startsWith("https://")) || streamMagnet(s));
  const seen = new Set();
  const dedup = [];
  for (const s of raw) {
    const k = `${s.url || ""}|${s.infoHash || ""}|${s.fileIdx ?? -1}`;
    if (!seen.has(k)) { seen.add(k); dedup.push(s); }
  }
  const pref = /2160p|4k/i.test(preferredQuality) ? "4K" : preferredQuality.toLowerCase();
  const maxMb = episode ? 4200 : 12500;
  return dedup
    .map((s) => {
      const seeds = streamSeeds(s);
      const direct = Boolean(s.url && s.url.startsWith("https://"));
      const q = streamQuality(s);
      const matchPref = q && q.toLowerCase() === pref.toLowerCase();
      const hd = q === "1080p" || q === "720p";
      const mb = streamSizeMb(s);
      const remux = /\b(?:remux|bdremux)\b/i.test(`${s.name || ""} ${s.title || ""}`) || (mb && mb > maxMb && pref !== "4K");
      const bonus = isBonusExtraStream(s, episode);
      let grp = 8;
      if (bonus) grp = 9;
      else if (direct && matchPref) grp = 0;
      else if (direct) grp = 1;
      else if (seeds > 0 && matchPref && !remux) grp = 2;
      else if (seeds > 0 && hd && !remux) grp = 3;
      else if (seeds > 0 && matchPref) grp = 4;
      else if (seeds > 0 && hd) grp = 5;
      else if (seeds > 0) grp = 6;
      else if (seeds == null) grp = 7;
      return { s, grp, seeds: seeds || 0 };
    })
    .sort((a, b) => a.grp - b.grp || b.seeds - a.seeds)
    .map((x) => x.s);
}

export async function findSubtitles(title, episode) {
  const addonType = title.kind === "SERIES" ? "series" : "movie";
  const id = episode ? `${title.imdbId}:${episode.season}:${episode.episode}` : title.imdbId;
  for (const base of OPENSUBS) {
    try {
      const data = await proxyJson(`${base}/subtitles/${addonType}/${id}.json`, { timeoutMs: 8000 });
      const subs = (data.subtitles || []).filter((s) => s.url && s.url.startsWith("https://"));
      if (subs.length) return subs.slice(0, 20);
    } catch {}
  }
  return [];
}

export async function findIntroSegments(title, episode) {
  if (title.kind === "SERIES" && (!episode || episode.season < 1)) return [];
  const params = new URLSearchParams({ imdb_id: title.imdbId });
  if (!episode) params.set("is_movie", "true");
  else { params.set("season", String(episode.season)); params.set("episode", String(episode.episode)); }
  try {
    const doc = await proxyJson(`${INTRODB}?${params.toString()}`, { timeoutMs: 6000 });
    const out = [];
    for (const [field, action] of [["intro", "Skip Intro"], ["recap", "Skip Recap"], ["outro", "Skip Credits"]]) {
      const m = doc[field];
      if (!m || m.confidence < 0.8) continue;
      const start = (m.start_ms || 0) / 1000;
      const end = (m.end_ms || 0) / 1000;
      if (end - start >= 2) out.push({ type: field, action, start, end });
    }
    return out;
  } catch {
    return [];
  }
}

// ============================================================================
// SIMKL Sync Helpers (PKCE OAuth + Device PIN Fallback + History/Watchlist Sync)
// ============================================================================
function base64UrlEncode(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createSimklPkcePair() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64UrlEncode(bytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
}

export async function simklExchangePkceCode(code, codeVerifier) {
  const endpoints = [
    "https://maruchan.pages.dev/api/simkl-token",
    "https://maru-api-wine.vercel.app/api/simkl-token",
  ];
  let lastErr = null;
  for (const url of endpoints) {
    try {
      const data = await proxyJson(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          code,
          codeVerifier,
          redirectUri: SIMKL_REDIRECT_URI,
          clientId: SIMKL_CLIENT_ID,
        }),
        timeoutMs: 18000,
      });
      if (data?.access_token) return data;
      lastErr = new Error(data?.error_description || data?.message || data?.error || "SIMKL token exchange failed");
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("SIMKL token exchange failed.");
}

export async function simklStartPin() {
  return proxyJson(`https://api.simkl.com/oauth/pin?client_id=${SIMKL_CLIENT_ID}`);
}

export async function simklPollPin(userCode) {
  return proxyJson(`https://api.simkl.com/oauth/pin/${encodeURIComponent(userCode)}?client_id=${SIMKL_CLIENT_ID}`);
}

export async function simklProfile(token) {
  return proxyJson("https://api.simkl.com/users/settings", {
    headers: { Authorization: `Bearer ${token}`, "simkl-api-key": SIMKL_CLIENT_ID },
  });
}

export async function simklMarkWatched(token, imdbId, isSeries, season, episode) {
  const body = isSeries
    ? { shows: [{ ids: { imdb: imdbId }, seasons: [{ number: season, episodes: [{ number: episode }] }] }] }
    : { movies: [{ ids: { imdb: imdbId } }] };
  return proxyJson("https://api.simkl.com/sync/history", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "simkl-api-key": SIMKL_CLIENT_ID,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

export async function simklAddWatchlist(token, imdbId, isSeries, status = "plantowatch") {
  const body = isSeries
    ? { shows: [{ to: status, ids: { imdb: imdbId } }] }
    : { movies: [{ to: status, ids: { imdb: imdbId } }] };
  return proxyJson("https://api.simkl.com/sync/add-to-list", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "simkl-api-key": SIMKL_CLIENT_ID,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

export async function simklRemoveFromList(token, imdbId, isSeries) {
  const body = isSeries
    ? { shows: [{ ids: { imdb: imdbId } }] }
    : { movies: [{ ids: { imdb: imdbId } }] };
  return proxyJson("https://api.simkl.com/sync/history/remove", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "simkl-api-key": SIMKL_CLIENT_ID,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

export async function simklRemoveWatched(token, imdbId, isSeries, season, episode) {
  const body = isSeries
    ? { shows: [{ ids: { imdb: imdbId }, seasons: [{ number: season, episodes: [{ number: episode }] }] }] }
    : { movies: [{ ids: { imdb: imdbId } }] };
  return proxyJson("https://api.simkl.com/sync/history/remove", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "simkl-api-key": SIMKL_CLIENT_ID,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

export async function simklRateTitle(token, imdbId, isSeries, rating) {
  const endpoint = rating > 0 ? "https://api.simkl.com/sync/ratings" : "https://api.simkl.com/sync/ratings/remove";
  const item = rating > 0 ? { rating, ids: { imdb: imdbId } } : { ids: { imdb: imdbId } };
  const body = isSeries ? { shows: [item] } : { movies: [item] };
  return proxyJson(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "simkl-api-key": SIMKL_CLIENT_ID,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

export async function simklFetchLibrarySnapshot(token) {
  const data = await proxyJson("https://api.simkl.com/sync/all-items/?extended=full", {
    headers: { Authorization: `Bearer ${token}`, "simkl-api-key": SIMKL_CLIENT_ID },
    timeoutMs: 25000,
  });
  const saved = {};
  const ratings = {};
  const completed = [];
  const ingest = (items, kind) => {
    for (const row of items || []) {
      const meta = kind === "SERIES" ? row.show : row.movie;
      const imdbId = meta?.ids?.imdb;
      if (!imdbId || !/^tt\d+$/.test(imdbId)) continue;
      const refKey = `${kind}:${imdbId}`;
      const poster = meta.poster ? `https://simkl.in/posters/${meta.poster}_m.jpg` : null;
      const titleObj = {
        kind,
        imdbId,
        refKey,
        title: meta.title || imdbId,
        poster,
        backdrop: null,
        year: meta.year ? String(meta.year) : "",
        genres: [],
        rating: null,
      };
      if (row.status) {
        saved[refKey] = {
          title: titleObj,
          status: row.status === "watching" || row.status === "plantowatch" || row.status === "completed" || row.status === "hold" || row.status === "dropped" ? row.status : "plantowatch",
          updatedAt: row.last_watched_at ? new Date(row.last_watched_at).getTime() : Date.now(),
        };
      }
      if (row.user_rating && row.user_rating >= 1 && row.user_rating <= 10) {
        ratings[refKey] = row.user_rating;
      }
      if (kind === "MOVIE" && row.status === "completed") {
        completed.push({ refKey, kind, imdbId, season: null, episode: null, title: titleObj.title, poster });
      }
      if (kind === "SERIES" && Array.isArray(row.seasons)) {
        for (const s of row.seasons) {
          for (const e of s.episodes || []) {
            if (typeof s.number === "number" && typeof e.number === "number") {
              completed.push({ refKey, kind, imdbId, season: s.number, episode: e.number, title: titleObj.title, poster });
            }
          }
        }
      }
    }
  };
  ingest(data.movies, "MOVIE");
  ingest(data.shows, "SERIES");
  return { saved, ratings, completed };
}

export async function runMovieDiagnostics(onStep) {
  const checks = [
    ["Catalog", () => proxyJson(`${CINEMETA}/catalog/movie/top.json`, { timeoutMs: 8000 })],
    ["Episode Info", () => proxyJson(`${ANIZIP}?imdb_id=tt0944947`, { timeoutMs: 8000 })],
    ["Streaming", () => proxyJson(`${TORRENTIO}/stream/movie/tt0133093.json`, { timeoutMs: 10000 })],
    ["Subtitles", () => proxyJson(`${OPENSUBS[0]}/subtitles/movie/tt0133093.json`, { timeoutMs: 8000 })],
    ["Intro Skip Timers", () => proxyJson(`${INTRODB}?imdb_id=tt0944947&season=1&episode=1`, { timeoutMs: 7000 })],
    ["SIMKL Account Sync", () => proxyJson(`https://api.simkl.com/movies/trending/?client_id=${SIMKL_CLIENT_ID}`, { timeoutMs: 8000 })],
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
  onStep?.(checks.length, checks.length, "Connection check complete");
  return results;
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
      const res = await invoke("http_fetch", {
        req: { url: `${url}?t=${Math.floor(Date.now() / 60000)}`, method: "GET", headers: {}, body: null, timeoutMs: 7000 },
      });
      if (!res?.ok || !res.body) continue;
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
