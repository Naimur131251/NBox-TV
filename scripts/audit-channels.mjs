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
 */
import { createHash } from "crypto";
import { writeFileSync } from "fs";

const CATALOGUE = process.argv[2] || "https://nbox-tv.vercel.app/api/channels";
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
const counts = { working: 0, dead: 0, uncertain: 0 };
let idx = 0;
async function worker() {
  while (idx < jobs.length) {
    const job = jobs[idx++];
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
writeFileSync(
  new URL("../src/lib/verified.ts", import.meta.url),
  lines.join("\n") + "\n",
);
console.log("Wrote src/lib/verified.ts");
