#!/usr/bin/env node
/**
 * Re-audit every catalogue channel and rewrite src/lib/verified.ts.
 *
 * Usage:  node scripts/audit-channels.mjs [catalogueUrl]
 * Default catalogue: https://nbox-tv.vercel.app/api/channels
 * (point it at http://localhost:3000/api/channels to audit a local
 * build — but note the local catalogue is already filtered by the
 * old snapshot, so audit the LIVE/unfiltered catalogue to discover
 * channels that started working again.)
 *
 * Each HLS stream URL is tested: master playlist -> highest variant
 * -> media segment (range request). WORKING = all OK. DEAD =
 * 404/410/5xx/DNS/connection closed/non-HLS/segment 404.
 * UNCERTAIN = timeout/401/403 (may be geo-blocked). Kept in the
 * snapshot: WORKING URLs + Bangla-category UNCERTAIN URLs
 * (Bangladesh-only streams that likely play for the BD audience).
 * Takes ~15-25 min for ~2,700 URLs at concurrency 60.
 *
 * Segment-OK is not always playable: interlaced/corrupt H.264
 * can fetch fine yet black-screen in browser MSE/HLS.js, and
 * HEVC variants do not play in most browsers. DENYLIST below
 * holds known browser-incompatible URLs (with reasons) that
 * must never be re-added; HEVC-only masters are auto-classed
 * "incompatible". When a listed channel black-screens in a
 * real browser despite passing here, add its URL to DENYLIST
 * (and to BROWSER_INCOMPATIBLE_URL_HASHES in verified.ts via
 * a re-audit run, which regenerates that export from DENYLIST).
 */
import { createHash } from "crypto";
import { writeFileSync } from "fs";

const CATALOGUE = process.argv[2] || "https://nbox-tv.vercel.app/api/channels";
// Known browser-incompatible streams: fetch audit passes but
// MSE/HLS.js cannot play them. Never re-add, whatever the
// fetch result. Key = exact stream URL, value = reason.
const DENYLIST = new Map([
  [
    "https://fta.ektv.in/live/158/master.m3u8",
    "Music India: interlaced PAL H.264 (720x576 top-first), " +
      "separate AAC rendition, huge start timestamps, " +
      "reference-frame errors; black screen in browser " +
      "2026-12-15 despite segments fetching OK. No alternate " +
      "in iptv-org, no official 24/7 YouTube live.",
  ],
]);

const UA = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
};

async function fetchText(url, range = false) {
  const res = await fetch(url, {
    headers: range ? { ...UA, range: "bytes=0-4095" } : UA,
    signal: AbortSignal.timeout(10000),
    redirect: "follow",
  });
  const body = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    text: body.toString("utf8", 0, 300000),
    bytes: body.length,
  };
}
const httpClass = (c) =>
  c === 401 || c === 403 ? "uncertain" : c >= 400 ? "dead" : "uncertain";

async function testSegments(base, lines) {
  const segs = lines.filter((l) => l && !l.startsWith("#"));
  if (!segs.length) return "dead";
  try {
    const r = await fetchText(
      new URL(segs[segs.length - 1], base).toString(),
      true,
    );
    if (r.status >= 400) return httpClass(r.status);
    return r.bytes > 0 ? "working" : "dead";
  } catch (e) {
    return e.name === "TimeoutError" ? "uncertain" : "dead";
  }
}
async function testPlaylist(url) {
  try {
    const r = await fetchText(url);
    if (r.status >= 400) return httpClass(r.status);
    if (!r.text.includes("#EXTM3U")) return "dead";
    return testSegments(
      url,
      r.text.split(/\r?\n/).map((l) => l.trim()),
    );
  } catch (e) {
    return e.name === "TimeoutError" ? "uncertain" : "dead";
  }
}
async function testUrl(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetchText(url);
      if (r.status >= 400) {
        if (r.status >= 500 && attempt === 0) continue;
        return httpClass(r.status);
      }
      if (!r.text.includes("#EXTM3U")) return "dead";
      const lines = r.text.split(/\r?\n/).map((l) => l.trim());
      // Lightweight compatibility check: a master whose every
      // variant is HEVC (hvc1/hev1) will not play in most
      // browsers' MSE, however well segments fetch.
      const codecLines = lines.filter((l) => l.startsWith("#EXT-X-STREAM-INF"));
      if (
        codecLines.length &&
        codecLines.every((l) => /CODECS="[^"]*(hvc1|hev1)/i.test(l))
      ) {
        return "incompatible";
      }
      const variants = [];
      lines.forEach((l, i) => {
        if (l.startsWith("#EXT-X-STREAM-INF")) {
          const bw = Number((l.match(/BANDWIDTH=(\d+)/) || [])[1] || 0);
          const next = lines.slice(i + 1).find((x) => x && !x.startsWith("#"));
          if (next) variants.push([bw, new URL(next, url).toString()]);
        }
      });
      if (variants.length) {
        variants.sort((a, b) => b[0] - a[0]);
        const tries = [variants[0], variants[variants.length - 1]];
        let sawUncertain = false;
        for (const [, v] of tries) {
          const s = await testPlaylist(v);
          if (s === "working") return "working";
          if (s === "uncertain") sawUncertain = true;
        }
        return sawUncertain ? "uncertain" : "dead";
      }
      return testSegments(url, lines);
    } catch (e) {
      if (e.name === "TimeoutError") {
        if (attempt === 0) continue;
        return "uncertain";
      }
      if (attempt === 0) continue;
      return "dead";
    }
  }
  return "uncertain";
}

const catalogue = await (await fetch(CATALOGUE)).json();
const jobs = [];
for (const c of catalogue.channels) {
  if (c.streamType !== "hls") continue;
  for (const url of c.streamUrls) jobs.push({ category: c.category, url });
}
console.log(
  `Auditing ${jobs.length} stream URLs from ${catalogue.total} channels…`,
);
const keep = new Set();
const counts = { working: 0, dead: 0, uncertain: 0, incompatible: 0 };
let idx = 0;
async function worker() {
  while (idx < jobs.length) {
    const job = jobs[idx++];
    if (DENYLIST.has(job.url)) {
      counts.incompatible++;
      continue;
    }
    const status = await testUrl(job.url);
    counts[status]++;
    if (
      status === "working" ||
      (job.category === "Bangla" && status === "uncertain")
    ) {
      keep.add(job.url);
    }
    if (idx % 500 === 0) console.log(`${idx}/${jobs.length}`, counts);
  }
}
await Promise.all(Array.from({ length: 60 }, worker));
console.log("Done:", counts, "kept URLs:", keep.size);

const hashes = [...keep]
  .map((u) => createHash("sha256").update(u).digest("hex").slice(0, 16))
  .sort();
const date = new Date().toISOString().slice(0, 10);
const lines = [
  "/**",
  ` * Verified-working stream snapshot — generated ${date} by`,
  " * scripts/audit-channels.mjs (master playlist -> variant ->",
  " * segment fetched for every catalogue stream URL).",
  " * Rule: an HLS channel is listed only if at least one stream",
  " * URL is in this snapshot (WORKING, or Bangla-category",
  " * UNCERTAIN/BD-only). Curated YouTube channels always kept.",
  " * URLs stored as SHA-256 hashes (first 16 hex chars).",
  " * Re-audit periodically: node scripts/audit-channels.mjs",
  " * Segment-OK is not always playable (interlaced/corrupt",
  " * H.264, HEVC): BROWSER_INCOMPATIBLE_URL_HASHES below are",
  " * never listed; source of truth is DENYLIST in",
  " * scripts/audit-channels.mjs (reasons live there).",
  " */",
  `export const VERIFIED_AT = "${date}";`,
  "export const VERIFIED_URL_HASHES: ReadonlySet<string> = new Set([",
];
for (let i = 0; i < hashes.length; i += 6) {
  lines.push(
    "  " +
      hashes
        .slice(i, i + 6)
        .map((h) => `"${h}"`)
        .join(", ") +
      ",",
  );
}
lines.push("]);");
const denyHashes = [...DENYLIST.keys()]
  .map((u) => createHash("sha256").update(u).digest("hex").slice(0, 16))
  .sort();
lines.push(
  "",
  "/**",
  " * Browser-incompatible stream URLs (SHA-256, first 16 hex",
  " * chars): fetch-audit passes but MSE/HLS.js cannot play",
  " * them. Generated from DENYLIST in scripts/audit-channels.mjs",
  " * — add new finds there, then re-run the audit.",
  " */",
  "export const BROWSER_INCOMPATIBLE_URL_HASHES: ReadonlySet<string> =",
  "  new Set([",
  ...denyHashes.map((h) => `    "${h}",`),
  "  ]);",
);
writeFileSync(
  new URL("../src/lib/verified.ts", import.meta.url),
  lines.join("\n") + "\n",
);
console.log("Wrote src/lib/verified.ts");
