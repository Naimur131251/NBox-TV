import { createHash, createHmac } from "crypto";
import type { Category, Channel, ChannelsResponse } from "./types";
import {
  BROWSER_INCOMPATIBLE_URL_HASHES,
  VERIFIED_URL_HASHES,
} from "./verified";

/**
 * Channel catalogue, built server-side from publicly available iptv-org
 * playlists, plus a small curated list of major Bangladeshi/Indian
 * channels that have no public HLS stream — those play through their
 * OFFICIAL YouTube live embed. No paid/premium or pirated sources.
 * Playlists are fetched at most every 6 hours (Next fetch cache + in-memory).
 */

const BASE = "https://iptv-org.github.io/iptv";

interface Source {
  url: string;
  /** null = categorize each channel by its M3U group-title genre
   *  (used for the India/Hindi playlists: a set-top box has no
   *  "Indian" tab, Indian channels sit in News/Movies/Music/…). */
  category: Category | null;
  /** India/Hindi playlist source — kept in full within genre caps */
  india?: boolean;
  /** lower = wins when the same channel appears in several playlists */
  priority: number;
}

/**
 * Map an M3U group-title to a set-top-box genre category.
 * First group token wins ("Movies;News" -> Movies,
 * "Animation;Kids" -> Kids). Religious/culture/lifestyle/general
 * viewing goes to Entertainment; factual (documentary/education/
 * travel/science) goes to International; business/weather/
 * legislative are news. Empty/undefined -> Entertainment.
 */
function genreFromGroup(group: string): Category {
  const token = (group.split(";")[0] || "").trim().toLowerCase();
  switch (token) {
    case "news":
    case "business":
    case "weather":
    case "legislative":
      return "News";
    case "sports":
      return "Sports";
    case "movies":
    case "classic":
      return "Movies";
    case "music":
      return "Music";
    case "kids":
    case "animation":
    case "family":
      return "Kids";
    case "documentary":
    case "education":
    case "travel":
    case "science":
    case "cooking":
    case "outdoor":
    case "relax":
      return "International";
    default:
      // entertainment, series, comedy, religious, culture, lifestyle,
      // general, undefined, "" and anything unknown
      return "Entertainment";
  }
}

const SOURCES: Source[] = [
  // Bangla first — every Bangladeshi / Bengali channel we can get.
  { url: `${BASE}/countries/bd.m3u`, category: "Bangla", priority: 0 },
  { url: `${BASE}/languages/ben.m3u`, category: "Bangla", priority: 1 },
  // India + Hindi — full playlists, but NO "Indian" tab (a set-top
  // box has none): each channel is filed under its genre category
  // from its group-title, like a real set-top box lineup.
  { url: `${BASE}/countries/in.m3u`, category: null, priority: 2, india: true },
  {
    url: `${BASE}/languages/hin.m3u`,
    category: null,
    priority: 3,
    india: true,
  },
  // Global categories — this is what makes it feel like a set-top box.
  { url: `${BASE}/categories/news.m3u`, category: "News", priority: 4 },
  { url: `${BASE}/categories/sports.m3u`, category: "Sports", priority: 5 },
  { url: `${BASE}/categories/movies.m3u`, category: "Movies", priority: 6 },
  { url: `${BASE}/categories/music.m3u`, category: "Music", priority: 7 },
  { url: `${BASE}/categories/kids.m3u`, category: "Kids", priority: 8 },
  {
    url: `${BASE}/categories/entertainment.m3u`,
    category: "Entertainment",
    priority: 9,
  },
  {
    url: `${BASE}/categories/series.m3u`,
    category: "Entertainment",
    priority: 10,
  },
  {
    url: `${BASE}/categories/comedy.m3u`,
    category: "Entertainment",
    priority: 11,
  },
  {
    url: `${BASE}/categories/documentary.m3u`,
    category: "International",
    priority: 12,
  },
  {
    url: `${BASE}/categories/general.m3u`,
    category: "International",
    priority: 13,
  },
];

// Set-top-box number ranges, sized with headroom for each category
// (Indian channels are distributed into the genre categories, so
// News/Entertainment are the big ones now).
const NUMBER_BASE: Record<Category, number> = {
  Bangla: 101,
  News: 301,
  Sports: 901,
  Movies: 1201,
  Music: 1601,
  Kids: 1901,
  Entertainment: 2101,
  International: 2901,
};

const CATEGORY_ORDER: Category[] = [
  "Bangla",
  "News",
  "Sports",
  "Movies",
  "Music",
  "Kids",
  "Entertainment",
  "International",
];

const NSFW = /\b(xxx|adult|erotic|porn|playboy|hustler|18\+)\b/i;

// The player is HLS-only (hls.js / Safari native HLS). DASH (.mpd)
// and plain video-file streams can never play here, so they are
// dropped from the catalogue instead of always showing an error.
// If the same channel also has an HLS listing, dedupe keeps that one.
const NON_HLS = /\.(mpd|flv|mp4|mkv|avi|mov|f4m)(\?|#|$)/i;

interface RawChannel {
  name: string;
  logo: string | null;
  group: string;
  country: string | null;
  quality: string | null;
  qualityScore: number;
  streamUrl: string;
  category: Category;
  priority: number;
  streamType: "hls" | "youtube";
  youtubeChannelId: string | null;
  /** Listed in the India/Hindi playlists (kept in full within caps) */
  fromIndia: boolean;
  /** Alternate stream URLs for the same channel (filled during dedupe) */
  alternates: string[];
}

function parseQuality(name: string): { quality: string | null; score: number } {
  const m = name.match(/\((\d{3,4})p\)|\b(\d{3,4})p\b/i);
  if (m) {
    const h = parseInt(m[1] || m[2], 10);
    return { quality: `${h}p`, score: h };
  }
  if (/\b(4k|uhd)\b/i.test(name)) return { quality: "4K", score: 2160 };
  if (/\bfhd\b/i.test(name)) return { quality: "1080p", score: 1080 };
  if (/\bhd\b/i.test(name)) return { quality: "HD", score: 720 };
  if (/\bsd\b/i.test(name)) return { quality: "SD", score: 360 };
  return { quality: null, score: 480 }; // unknown: assume mid
}

function cleanName(name: string): string {
  return name
    .replace(/\s*\(\d{3,4}p\)\s*/gi, " ")
    .replace(/\s*\[[A-Z]{2}\]\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeName(name: string): string {
  return cleanName(name)
    .toLowerCase()
    .replace(/\b(hd|sd|fhd|uhd|4k|tv|channel|live)\b/g, " ")
    .replace(/[^a-z0-9\u0980-\u09FF]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function attr(line: string, key: string): string | null {
  const m = line.match(new RegExp(`${key}="([^"]*)"`));
  return m && m[1] ? m[1] : null;
}

function parseM3u(text: string, source: Source): RawChannel[] {
  const out: RawChannel[] = [];
  const lines = text.split(/\r?\n/);
  let pending: Omit<RawChannel, "streamUrl" | "alternates"> | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith("#EXTINF")) {
      // Channel name starts after the first comma OUTSIDE quoted
      // attribute values — http-user-agent="... Chrome/..., ..." style
      // attributes contain commas that must not split the name.
      let comma = -1;
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '"') inQuotes = !inQuotes;
        else if (line[i] === "," && !inQuotes) {
          comma = i;
          break;
        }
      }
      const name = comma >= 0 ? line.slice(comma + 1).trim() : "";
      const group = attr(line, "group-title") || "";
      const tvgId = attr(line, "tvg-id") || "";
      const countryMatch =
        name.match(/\[([A-Z]{2})\]\s*$/) || tvgId.match(/\.([a-z]{2})$/i);
      const { quality, score } = parseQuality(name);
      pending = {
        name: cleanName(name),
        logo: attr(line, "tvg-logo"),
        group,
        country: countryMatch ? countryMatch[1].toUpperCase() : null,
        quality,
        qualityScore: score,
        category: source.category ?? genreFromGroup(group),
        priority: source.priority,
        streamType: "hls",
        youtubeChannelId: null,
        fromIndia: !!source.india,
      };
    } else if (line && !line.startsWith("#") && pending) {
      const url = line;
      const p = pending;
      pending = null;
      if (!/^https?:\/\//i.test(url)) continue;
      if (NON_HLS.test(url)) continue;
      if (!p.name) continue;
      if (NSFW.test(p.name) || NSFW.test(p.group)) continue;
      out.push({ ...p, streamUrl: url, alternates: [] });
    } else if (line.startsWith("#EXTINF") === false && line.startsWith("#")) {
      // other tags (EXTVLCOPT etc.) — keep pending, some playlists add
      // option lines between EXTINF and the URL.
      continue;
    }
  }
  return out;
}

/** Higher is better: quality first, then HTTPS, then has-logo, then priority. */
function rank(c: RawChannel): number {
  return (
    c.qualityScore * 10 +
    (c.streamUrl.startsWith("https://") ? 500 : 0) +
    (c.logo ? 50 : 0) -
    c.priority
  );
}

async function fetchSource(source: Source): Promise<RawChannel[]> {
  try {
    const res = await fetch(source.url, {
      next: { revalidate: 21600 }, // 6 hours
      signal: AbortSignal.timeout(30000),
      headers: {
        "user-agent": "NBoxTV/0.1 (+https://iptv-org.github.io/iptv/)",
      },
    });
    if (!res.ok) return [];
    const text = await res.text();
    // Return everything: caps are applied AFTER dedupe (see
    // CATEGORY_CAP), otherwise duplicate listings that could serve
    // as alternate streams are thrown away before we ever see them.
    return parseM3u(text, source);
  } catch {
    return [];
  }
}

// ---- signed proxy URLs -------------------------------------------------
// The proxy only serves URLs that are in the catalogue, or sub-resource
// URLs (segments/keys/sub-playlists) signed by the server while rewriting
// a catalogue playlist. Set STREAM_PROXY_SECRET in production (Vercel env)
// so signatures cannot be forged from the public source code.
function proxySecret(): string {
  return process.env.STREAM_PROXY_SECRET || "nbox-tv-dev-secret-change-me";
}

export function signUrl(url: string): string {
  return createHmac("sha256", proxySecret())
    .update(url)
    .digest("hex")
    .slice(0, 32);
}

export function proxyUrlFor(url: string): string {
  const u = Buffer.from(url, "utf8").toString("base64url");
  return `/api/stream?u=${u}&s=${signUrl(url)}`;
}

export function verifySigned(url: string, sig: string | null): boolean {
  return !!sig && sig === signUrl(url);
}

// ---- curated official YouTube-live channels ----------------------------
// Major Bangladeshi/Indian channels with no public HLS stream in
// iptv-org. Each entry was verified on 2026-12-14: the YouTube channel
// ID was read from the channel's own page (externalId), officiality
// checked against the broadcaster's website links / channel description,
// and live streaming confirmed (live at check time, or a /streams
// history). News channels here are usually live 24/7; entertainment
// ones may only be live during programmes/bulletins — the embed then
// shows YouTube's offline message. No pirated restreams, ever.
interface CuratedChannel {
  name: string;
  category: Category;
  country: string;
  youtubeChannelId: string;
}

const CURATED_YOUTUBE: CuratedChannel[] = [
  // Bangladesh
  {
    name: "Asian TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UClVZ6GRSWj2oEUQQCW_xdaw",
  },
  {
    name: "ATN News",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCKlhfq1ILoAFav7iw5iCnfA",
  },
  {
    name: "Bangla TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCgsp7WfVvh94TiDoPagPkrg",
  },
  {
    name: "Bijoy TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCaXcMdJaXNGlPMC1xlNWFdw",
  },
  {
    name: "BTV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UClzwimpLoZu9us9MwalLbtA",
  },
  {
    name: "Channel 24",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCHLqIOMPk20w-6cFgkA90jw",
  },
  {
    name: "Channel i",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCAz6rveBalVnE6qTmfQnvyQ",
  },
  {
    name: "Deepto TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UC-xwwLWkh1Ypt90iJ7BvBew",
  },
  {
    name: "Desh TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UC-tkrbl3LLAxUvtTXmL7w0g",
  },
  {
    name: "Ekattor TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCtqvtAVmad5zywaziN6CbfA",
  },
  {
    name: "Gaan Bangla",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCQE1lrNtxcz0Na4F0afHrPw",
  },
  {
    name: "Global Television",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCqle5cwtPckB2N8sSQoynwg",
  },
  {
    name: "Independent TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCATUkaOHwO9EP_W87zCiPbA",
  },
  {
    name: "Jamuna TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCN6sm8iHiPd0cnoUardDAnw",
  },
  {
    name: "Mohona TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UC9b_MnX3HN9ABYT89QqYMTw",
  },
  {
    name: "Nagorik TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCig6MgICx3g8p3IHZM45oEA",
  },
  {
    name: "News24",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCPREnbhKQP-hsVfsfKP-mCw",
  },
  {
    name: "SA TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCl13d2BTcnn_wQmlpWV_Ctw",
  },
  {
    name: "Somoy TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCxHoBXkY88Tb8z1Ssj6CWsQ",
  },
  // Added 2026-12-14 (Update 2): these channels' playlist HLS streams
  // were verified dead (404) in a reachability audit, so they now play
  // via their official YouTube live. NTV: live video embedded on
  // ntvbd.com/live-tv, channel "NTV Live", live at check time.
  // BanglaVision Live: linked as "24/7 YouTube LIVE TV" in BanglaVision's
  // own video descriptions (not live at the moment of checking).
  // Green TV (@greentelevisionnews, linked from greenbd.tv descriptions)
  // and T Sports (@TSportsbd) were live at check time; both are
  // bulletin/match-time live, not 24/7. Names match the playlist
  // listings exactly so dedupe replaces the dead HLS entries.
  {
    name: "Bangla Vision",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCAIEufoszs1J38-pKECORRg",
  },
  {
    name: "Green TV",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UCF6ow6hHAHL2yTAVqR_sbow",
  },
  {
    name: "NTV (Bangladesh)",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UC0V3IJCnr6ZNjB9t_GLhFFA",
  },
  {
    name: "T Sports",
    category: "Bangla",
    country: "BD",
    youtubeChannelId: "UC2t9imwIR7xlDfma3CmRKJQ",
  },
  // India (well-known channels missing from the public playlists;
  // premium pay channels without a legal free stream are NOT added)
  {
    name: "Republic TV",
    category: "News",
    country: "IN",
    youtubeChannelId: "UCwqusr8YDwM-3mEYTDeJHzw",
  },
  {
    name: "Times Now",
    category: "News",
    country: "IN",
    youtubeChannelId: "UC6RJ7-PaXg6TIH2BzZfTV7w",
  },
  {
    name: "TV9 Bharatvarsh",
    category: "News",
    country: "IN",
    youtubeChannelId: "UCOutOIcn_oho8pyVN3Ng-Pg",
  },
  {
    name: "WION",
    category: "News",
    country: "IN",
    youtubeChannelId: "UC_gUM8rL-Lrg6O3adPW9K1g",
  },
  {
    name: "Zee News",
    category: "News",
    country: "IN",
    youtubeChannelId: "UCIvaYmXn910QMdemBG3v1pQ",
  },
];

function curatedRaw(): RawChannel[] {
  return CURATED_YOUTUBE.map((c) => ({
    name: c.name,
    logo: null, // letter fallback in the UI
    group: "",
    country: c.country,
    quality: null,
    // Curated official channels win over playlist duplicates.
    qualityScore: 100000,
    streamUrl: `https://www.youtube.com/channel/${c.youtubeChannelId}/live`,
    category: c.category,
    priority: -1,
    streamType: "youtube" as const,
    youtubeChannelId: c.youtubeChannelId,
    fromIndia: c.country === "IN",
    alternates: [],
  }));
}

/**
 * Primary-category priority when the same channel is listed under
 * several categories: Bangla first (Bangladeshi/Bengali channels
 * stay in Bangla), then specific genres (News/Sports/Movies/Music/
 * Kids), then Entertainment, then International. So an Indian
 * channel listed as both Movies and Entertainment lands in Movies.
 */
function categoryRank(c: Category): number {
  if (c === "Bangla") return 0;
  if (c === "Entertainment") return 2;
  if (c === "International") return 3;
  return 1;
}

// ---- catalogue ----------------------------------------------------------
let cache: { data: ChannelsResponse; urls: Set<string>; at: number } | null =
  null;
const CACHE_MS = 6 * 60 * 60 * 1000;

export async function getCatalogue(): Promise<{
  data: ChannelsResponse;
  urls: Set<string>;
}> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;

  const perSource = await Promise.all(SOURCES.map(fetchSource));
  const all = [...perSource.flat(), ...curatedRaw()];

  // 1) same stream URL once (keep best-ranked / highest-priority category)
  const byUrl = new Map<string, RawChannel>();
  for (const c of all) {
    const prev = byUrl.get(c.streamUrl);
    if (!prev) {
      byUrl.set(c.streamUrl, c);
    } else {
      const winner = rank(c) > rank(prev) ? c : prev;
      const loser = winner === c ? prev : c;
      if (categoryRank(loser.category) < categoryRank(winner.category)) {
        winner.category = loser.category;
      }
      byUrl.set(c.streamUrl, winner);
    }
  }

  // 2) same channel name once — the highest-quality variant is the
  //    primary stream, and up to 2 more distinct stream URLs are kept
  //    as alternates so the player can fall back when one is dead
  //    (free streams die often; duplicates used to be thrown away).
  //    Category priority: Bangla first, then specific genres.
  const variantsByName = new Map<string, RawChannel[]>();
  for (const c of byUrl.values()) {
    const key = normalizeName(c.name);
    if (!key) continue;
    const list = variantsByName.get(key);
    if (list) list.push(c);
    else variantsByName.set(key, [c]);
  }
  const byName = new Map<string, RawChannel>();
  for (const [key, variants] of variantsByName) {
    const sorted = [...variants].sort((a, b) => rank(b) - rank(a));
    const winner = sorted[0];
    const bestCategory = [...variants].sort(
      (a, b) => categoryRank(a.category) - categoryRank(b.category),
    )[0].category;
    winner.category = bestCategory;
    // DD Sports is listed in the Bengali playlist, but on a set-top
    // box it belongs with Sports, not Bangla entertainment.
    if (key === "dd sports") winner.category = "Sports";
    winner.fromIndia = variants.some((v) => v.fromIndia);
    if (!winner.logo) {
      winner.logo = sorted.find((v) => v.logo)?.logo ?? null;
    }
    if (winner.streamType === "hls") {
      const seen = new Set([winner.streamUrl]);
      winner.alternates = [];
      for (const v of sorted.slice(1)) {
        if (winner.alternates.length >= 2) break;
        if (v.streamType !== "hls" || seen.has(v.streamUrl)) continue;
        seen.add(v.streamUrl);
        winner.alternates.push(v.streamUrl);
      }
    }
    byName.set(key, winner);
  }

  // 2b) verified-working filter (Coder: "shudhu chole emon channel
  //     rakho" — keep only channels that actually play). An HLS
  //     channel is listed only if at least one of its stream URLs
  //     passed the full audit snapshot in verified.ts (playlist +
  //     variant + segment fetched OK; Bangla uncertain/BD-only
  //     streams also kept — see verified.ts for the rule). Dead,
  //     geo-blocked-elsewhere and not-yet-audited channels are not
  //     listed. Verified URLs move to the front so the player tries
  //     a known-working stream first. Curated YouTube always kept.
  const urlHash = (url: string) =>
    createHash("sha256").update(url).digest("hex").slice(0, 16);
  // Browser-incompatible streams (fetch OK, MSE/HLS.js cannot
  // play — e.g. Music India's interlaced PAL H.264) are never
  // listed, even if a re-audit snapshot re-adds their hash.
  const isVerified = (url: string) => {
    const hash = urlHash(url);
    return (
      VERIFIED_URL_HASHES.has(hash) &&
      !BROWSER_INCOMPATIBLE_URL_HASHES.has(hash)
    );
  };
  for (const [key, c] of byName) {
    if (c.streamType !== "hls") continue;
    const urls = [c.streamUrl, ...c.alternates].filter(isVerified);
    if (urls.length === 0) {
      byName.delete(key);
      continue;
    }
    c.streamUrl = urls[0];
    c.alternates = urls.slice(1);
  }

  // 3) group by category, keep the best-quality slice of the big
  //    genre categories (Bangla is kept in full), sort A–Z, assign
  //    set-top-box numbers. Caps are sized so the ~780 Indian
  //    channels distributed into genres are not silently dropped:
  //    each cap covers the old genre slice plus the Indian share.
  const CATEGORY_CAP: Partial<Record<Category, number>> = {
    News: 520,
    Sports: 205,
    Movies: 300,
    Music: 260,
    Kids: 160,
    Entertainment: 760,
    International: 360,
  };
  const channels: Channel[] = [];
  const counts: Record<string, number> = {};
  let lastNumber = 0;
  for (const category of CATEGORY_ORDER) {
    const cap = CATEGORY_CAP[category];
    const pool = [...byName.values()]
      .filter((c) => c.category === category)
      .sort((a, b) => rank(b) - rank(a));
    // Indian-playlist channels are kept in full first (they used to
    // have their own tab); remaining cap space goes to the
    // best-quality global channels, so the total stays ~2,674.
    const list = [
      ...pool.filter((c) => c.fromIndia),
      ...pool.filter((c) => !c.fromIndia),
    ]
      .slice(0, cap ?? Number.MAX_SAFE_INTEGER)
      .sort((a, b) => a.name.localeCompare(b.name));
    counts[category] = list.length;
    // Guard: never reuse a number even if a category outgrows its range.
    const base = Math.max(NUMBER_BASE[category], lastNumber + 1);
    list.forEach((c, i) => {
      lastNumber = base + i;
      channels.push({
        id: `${category.toLowerCase()}-${i + 1}`,
        number: base + i,
        name: c.name,
        logo: c.logo,
        category,
        country: c.country,
        quality: c.quality,
        streamUrl: c.streamUrl,
        proxyUrl:
          c.streamType === "youtube" ? c.streamUrl : proxyUrlFor(c.streamUrl),
        streamUrls:
          c.streamType === "youtube"
            ? [c.streamUrl]
            : [c.streamUrl, ...c.alternates],
        proxyUrls:
          c.streamType === "youtube"
            ? [c.streamUrl]
            : [c.streamUrl, ...c.alternates].map(proxyUrlFor),
        streamType: c.streamType,
        youtubeChannelId: c.youtubeChannelId,
      });
    });
  }

  const data: ChannelsResponse = {
    channels,
    counts,
    total: channels.length,
    generatedAt: new Date().toISOString(),
  };
  cache = {
    data,
    urls: new Set(
      channels
        .filter((c) => c.streamType === "hls")
        .flatMap((c) => c.streamUrls),
    ),
    at: Date.now(),
  };
  return cache;
}
