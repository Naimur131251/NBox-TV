import { NextRequest, NextResponse } from "next/server";
import { getCatalogue, proxyUrlFor, verifySigned } from "@/lib/channels";

/**
 * Guarded HLS proxy. It only serves:
 *  - URLs that are in the server-side channel catalogue, or
 *  - sub-resource URLs (segments, keys, sub-playlists) that this server
 *    signed while rewriting a catalogue playlist.
 * It is never an open proxy. It exists so HTTP streams and CORS-blocked
 * streams can still play on an HTTPS page.
 */
export async function GET(req: NextRequest) {
  const u = req.nextUrl.searchParams.get("u");
  const s = req.nextUrl.searchParams.get("s");
  if (!u) return new NextResponse("Missing url", { status: 400 });

  let target: string;
  try {
    target = Buffer.from(u, "base64url").toString("utf8");
    new URL(target);
  } catch {
    return new NextResponse("Bad url", { status: 400 });
  }
  if (!/^https?:\/\//i.test(target)) {
    return new NextResponse("Bad url", { status: 400 });
  }

  if (!verifySigned(target, s)) {
    const { urls } = await getCatalogue();
    if (!urls.has(target)) {
      return new NextResponse("Not in catalogue", { status: 403 });
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        accept: "*/*",
        ...(req.headers.get("range")
          ? { range: req.headers.get("range") as string }
          : {}),
      },
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    return new NextResponse("Upstream unreachable", { status: 502 });
  }

  const contentType = upstream.headers.get("content-type") || "";
  const isPlaylist =
    contentType.includes("mpegurl") ||
    contentType.includes("m3u") ||
    /\.m3u8?(\?|$)/i.test(target);

  if (isPlaylist && upstream.ok) {
    const text = await upstream.text();
    if (text.includes("#EXTM3U")) {
      const base = upstream.url || target;
      const rewritten = text
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith("#")) {
            // Rewrite URI="..." attributes (keys, alternate renditions).
            return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
              try {
                return `URI="${proxyUrlFor(new URL(uri, base).toString())}"`;
              } catch {
                return _m;
              }
            });
          }
          try {
            return proxyUrlFor(new URL(trimmed, base).toString());
          } catch {
            return line;
          }
        })
        .join("\n");
      return new NextResponse(rewritten, {
        status: 200,
        headers: {
          "content-type": "application/vnd.apple.mpegurl",
          "cache-control": "no-store",
        },
      });
    }
  }

  // Segments / keys / anything else: stream through untouched.
  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": contentType || "application/octet-stream",
      "cache-control": "no-store",
      ...(upstream.headers.get("content-length")
        ? { "content-length": upstream.headers.get("content-length") as string }
        : {}),
      ...(upstream.headers.get("content-range")
        ? { "content-range": upstream.headers.get("content-range") as string }
        : {}),
    },
  });
}
