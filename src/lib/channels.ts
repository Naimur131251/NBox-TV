import { createHmac } from "crypto";
import type { Category, Channel, ChannelsResponse } from "./types";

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
  category: Category;
  /** lower = wins when the same channel appears in several playlists */
  priority: number;
  /** max channels taken from this playlist (best quality first) */
  cap: number;
}

const SOURCES: Source[] = [
  // Bangla first — every Bangladeshi / Bengali channel we can get.
  { url: `${BASE}/countries/bd.m3u`, category: "Bangla", priority: 0, cap: 500 },
  { url: `${BASE}/languages/ben.m3u`, category: "Bangla", priority: 1, cap: 500 },
  // Indian — full India playlist + Hindi, set-top-box style: Indian
  // channels live under the Indian tab, not scattered across genres.
  { url: `${BASE}/countries/in.m3u`, category: "Indian", priority: 2, cap: 2000 },
  { url: `${BASE}/languages/hin.m3u`, category: "Indian", priority: 3, cap: 1000 },
  // Global categories — this is what makes it feel like a set-top box.
  { url: `${BASE}/categories/news.m3u`, category: "News", priority: 4, cap: 240 },
  { url: `${BASE}/categories/sports.m3u`, category: "Sports", priority: 5, cap: 170 },
  { url: `${BASE}/categories/movies.m3u`, category: "Movies", priority: 6, cap: 240 },
  { url: `${BASE}/categories/music.m3u`, category: "Music", priority: 7, cap: 170 },
  { url: `${BASE}/categories/kids.m3u`, category: "Kids", priority: 8, cap: 130 },
  { url: `${BASE}/categories/entertainment.m3u`, category: "Entertainment", priority: 9, cap: 170 },
  { url: `${BASE}/categories/series.m3u`, category: "Entertainment", priority: 10, cap: 130 },
  { url: `${BASE}/categories/comedy.m3u`, category: "Entertainment", priority: 11, cap: 90 },
  { url: `${BASE}/categories/documentary.m3u`, category: "International", priority: 12, cap: 130 },
  { url: `${BASE}/categories/general.m3u`, category: "International", priority: 13, cap: 170 },
];

// Set-top-box number ranges, sized with headroom for each category.
// (Indian alone has ~780 channels, so the old 100-wide ranges collided.)
const NUMBER_BASE: Record<Category, number> = {
  Bangla: 101,
  News: 251,
  Sports: 501,
  Movies: 701,
  Music: 951,
  Kids: 1151,
  Entertainment: 1301,
  Indian: 1701,
  International: 2601,
};

const CATEGORY_ORDER: Category[] = [
  "Bangla",
  "News",
  "Sports",
  "Movies",
  "Music",
  "Kids",
  "Entertainment",
  "Indian",
  "International",
];

const NSFW = /\b(xxx|adult|erotic|porn|playboy|hustler|18\+)\b/i;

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
  let pending: Omit<RawChannel, "streamUrl"> | null = null;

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
        category: source.category,
        priority: source.priority,
        streamType: "hls",
        youtubeChannelId: null,
      };
    } else if (line && !line.startsWith("#") && pending) {
      const url = line;
      const p = pending;
      pending = null;
      if (!/^https?:\/\//i.test(url)) continue;
      if (!p.name) continue;
      if (NSFW.test(p.name) || NSFW.test(p.group)) continue;
      out.push({ ...p, streamUrl: url });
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
      headers: { "user-agent": "NBoxTV/0.1 (+https://iptv-org.github.io/iptv/)" },
    });
    if (!res.ok) return [];
    const text = await res.text();
    const all = parseM3u(text, source);
    // Keep the best-quality slice of big playlists so the UI stays fast.
    return all.sort((a, b) => rank(b) - rank(a)).slice(0, source.cap);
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
  return createHmac("sha256", proxySecret()).update(url).digest("hex").slice(0, 32);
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
  { name: "Asian TV", category: "Bangla", country: "BD", youtubeChannelId: "UClVZ6GRSWj2oEUQQCW_xdaw" },
  { name: "ATN News", category: "Bangla", country: "BD", youtubeChannelId: "UCKlhfq1ILoAFav7iw5iCnfA" },
  { name: "Bangla TV", category: "Bangla", country: "BD", youtubeChannelId: "UCgsp7WfVvh94TiDoPagPkrg" },
  { name: "Bijoy TV", category: "Bangla", country: "BD", youtubeChannelId: "UCaXcMdJaXNGlPMC1xlNWFdw" },
  { name: "BTV", category: "Bangla", country: "BD", youtubeChannelId: "UClzwimpLoZu9us9MwalLbtA" },
  { name: "Channel 24", category: "Bangla", country: "BD", youtubeChannelId: "UCHLqIOMPk20w-6cFgkA90jw" },
  { name: "Channel i", category: "Bangla", country: "BD", youtubeChannelId: "UCAz6rveBalVnE6qTmfQnvyQ" },
  { name: "Deepto TV", category: "Bangla", country: "BD", youtubeChannelId: "UC-xwwLWkh1Ypt90iJ7BvBew" },
  { name: "Desh TV", category: "Bangla", country: "BD", youtubeChannelId: "UC-tkrbl3LLAxUvtTXmL7w0g" },
  { name: "Ekattor TV", category: "Bangla", country: "BD", youtubeChannelId: "UCtqvtAVmad5zywaziN6CbfA" },
  { name: "Gaan Bangla", category: "Bangla", country: "BD", youtubeChannelId: "UCQE1lrNtxcz0Na4F0afHrPw" },
  { name: "Global Television", category: "Bangla", country: "BD", youtubeChannelId: "UCqle5cwtPckB2N8sSQoynwg" },
  { name: "Independent TV", category: "Bangla", country: "BD", youtubeChannelId: "UCATUkaOHwO9EP_W87zCiPbA" },
  { name: "Jamuna TV", category: "Bangla", country: "BD", youtubeChannelId: "UCN6sm8iHiPd0cnoUardDAnw" },
  { name: "Mohona TV", category: "Bangla", country: "BD", youtubeChannelId: "UC9b_MnX3HN9ABYT89QqYMTw" },
  { name: "Nagorik TV", category: "Bangla", country: "BD", youtubeChannelId: "UCig6MgICx3g8p3IHZM45oEA" },
  { name: "News24", category: "Bangla", country: "BD", youtubeChannelId: "UCPREnbhKQP-hsVfsfKP-mCw" },
  { name: "SA TV", category: "Bangla", country: "BD", youtubeChannelId: "UCl13d2BTcnn_wQmlpWV_Ctw" },
  { name: "Somoy TV", category: "Bangla", country: "BD", youtubeChannelId: "UCxHoBXkY88Tb8z1Ssj6CWsQ" },
  // India (well-known channels missing from the public playlists;
  // premium pay channels without a legal free stream are NOT added)
  { name: "Republic TV", category: "Indian", country: "IN", youtubeChannelId: "UCwqusr8YDwM-3mEYTDeJHzw" },
  { name: "Times Now", category: "Indian", country: "IN", youtubeChannelId: "UC6RJ7-PaXg6TIH2BzZfTV7w" },
  { name: "TV9 Bharatvarsh", category: "Indian", country: "IN", youtubeChannelId: "UCOutOIcn_oho8pyVN3Ng-Pg" },
  { name: "WION", category: "Indian", country: "IN", youtubeChannelId: "UC_gUM8rL-Lrg6O3adPW9K1g" },
  { name: "Zee News", category: "Indian", country: "IN", youtubeChannelId: "UCIvaYmXn910QMdemBG3v1pQ" },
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
  }));
}

/** Primary-category priority: Bangla first, then Indian, then genres. */
function categoryRank(c: Category): number {
  if (c === "Bangla") return 0;
  if (c === "Indian") return 1;
  return 2;
}

// ---- catalogue ----------------------------------------------------------
let cache: { data: ChannelsResponse; urls: Set<string>; at: number } | null = null;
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

  // 2) same channel name once — keep the highest-quality variant.
  //    Bangla priority: a Bangla listing always wins its category.
  const byName = new Map<string, RawChannel>();
  for (const c of byUrl.values()) {
    const key = normalizeName(c.name);
    if (!key) continue;
    const prev = byName.get(key);
    if (!prev) {
      byName.set(key, c);
      continue;
    }
    const winner = rank(c) > rank(prev) ? c : prev;
    const loser = winner === c ? prev : c;
    // If either listing is Bangla, the channel belongs to Bangla.
    if (loser.category === "Bangla" && winner.category !== "Bangla") {
      winner.category = "Bangla";
    }
    byName.set(key, winner);
  }

  // 3) group by category, sort A–Z, assign set-top-box numbers.
  const channels: Channel[] = [];
  const counts: Record<string, number> = {};
  let lastNumber = 0;
  for (const category of CATEGORY_ORDER) {
    const list = [...byName.values()]
      .filter((c) => c.category === category)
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
      channels.filter((c) => c.streamType === "hls").map((c) => c.streamUrl)
    ),
    at: Date.now(),
  };
  return cache;
}
