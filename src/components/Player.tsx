"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import {
  Heart,
  Loader2,
  Maximize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Tv,
  Undo2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Channel } from "@/lib/types";

type QualityMode = "best" | "auto" | number; // number = height, e.g. 720

interface Props {
  channel: Channel;
  volume: number;
  muted: boolean;
  onVolumeChange: (v: number) => void;
  onMutedChange: (m: boolean) => void;
  onNext: () => void;
  onPrev: () => void;
  /** Phase 2: favorite / back / remote */
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  canBack?: boolean;
  onBack?: () => void;
  onOpenRemote?: () => void;
  /** Increment to trigger play/pause or fullscreen from the remote */
  playPauseNonce?: number;
  fullscreenNonce?: number;
  /** All stream fallbacks failed for this channel (by name) */
  onChannelFailed?: (name: string) => void;
  /** This channel is actually playing (by name) */
  onChannelPlaying?: (name: string) => void;
}

export default function Player({
  channel,
  volume,
  muted,
  onVolumeChange,
  onMutedChange,
  onNext,
  onPrev,
  isFavorite,
  onToggleFavorite,
  canBack,
  onBack,
  onOpenRemote,
  playPauseNonce = 0,
  fullscreenNonce = 0,
  onChannelFailed,
  onChannelPlaying,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const stallRef = useRef(0);
  const qualityRef = useRef<QualityMode>("best");

  const [status, setStatus] = useState<"loading" | "playing" | "error">("loading");
  const [playing, setPlaying] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);
  const [levels, setLevels] = useState<number[]>([]); // available heights
  const [quality, setQuality] = useState<QualityMode>("best");
  const [resolution, setResolution] = useState<string | null>(null);
  const [viaProxy, setViaProxy] = useState(false);
  const [autoFallback, setAutoFallback] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [attempt, setAttempt] = useState({ i: 1, total: 1 });
  const isYouTube = channel.streamType === "youtube" && !!channel.youtubeChannelId;

  qualityRef.current = quality;

  const applyQuality = useCallback((mode: QualityMode) => {
    const hls = hlsRef.current;
    if (!hls || hls.levels.length === 0) return;
    if (mode === "auto") {
      hls.currentLevel = -1;
      return;
    }
    const targetHeight =
      mode === "best"
        ? Math.max(...hls.levels.map((l) => l.height || 0))
        : mode;
    let bestIdx = -1;
    let bestBitrate = -1;
    hls.levels.forEach((l, i) => {
      if ((l.height || 0) === targetHeight && l.bitrate > bestBitrate) {
        bestBitrate = l.bitrate;
        bestIdx = i;
      }
    });
    if (bestIdx >= 0) hls.currentLevel = bestIdx;
  }, []);

  useEffect(() => {
    if (isYouTube) {
      setStatus("loading");
      setPlayBlocked(false);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    setStatus("loading");
    setLevels([]);
    setResolution(null);
    setAutoFallback(false);
    setPlayBlocked(false);
    stallRef.current = 0;

    const isHttpsPage = window.location.protocol === "https:";
    let destroyed = false;
    let mediaRecovered = false;
    let settled = false; // true once video is actually playing

    // Fallback chain: direct primary -> proxy primary -> direct
    // alternate -> proxy alternate -> ... (up to 3 stream URLs).
    // Free streams die often; one dead URL must not kill the channel.
    const streamUrls = channel.streamUrls?.length
      ? channel.streamUrls
      : [channel.streamUrl];
    const proxyUrls = channel.proxyUrls?.length
      ? channel.proxyUrls
      : [channel.proxyUrl];
    const attempts: { url: string; proxy: boolean }[] = [];
    streamUrls.forEach((u, i) => {
      // Browsers block http:// streams on https:// pages (mixed
      // content), so those go straight to the proxy attempt.
      if (!(isHttpsPage && u.startsWith("http://"))) {
        attempts.push({ url: u, proxy: false });
      }
      if (proxyUrls[i]) attempts.push({ url: proxyUrls[i], proxy: true });
    });
    let attemptIdx = 0;
    let attemptTimer: ReturnType<typeof setTimeout> | null = null;
    setAttempt({ i: 1, total: attempts.length });

    const tryPlay = () => {
      video.play().catch(() => {
        if (!video.muted) {
          video.muted = true;
          onMutedChange(true);
          video.play().catch(() => setPlayBlocked(true));
        } else {
          setPlayBlocked(true);
        }
      });
    };

    const fail = () => {
      if (destroyed || settled) return;
      if (attemptTimer) clearTimeout(attemptTimer);
      if (attemptIdx < attempts.length - 1) {
        attemptIdx += 1;
        mediaRecovered = false;
        setAttempt({ i: attemptIdx + 1, total: attempts.length });
        load(attempts[attemptIdx].url, attempts[attemptIdx].proxy);
      } else {
        setStatus("error");
        onChannelFailed?.(channel.name);
      }
    };

    const isSafariNative =
      video.canPlayType("application/vnd.apple.mpegurl") !== "" &&
      /Safari/.test(navigator.userAgent) &&
      !/Chrome|Chromium|Edg/.test(navigator.userAgent);

    function load(url: string, isProxy: boolean) {
      if (destroyed) return;
      setViaProxy(isProxy);
      // Dead/hanging streams must not spin forever: if nothing is
      // actually playing within 15s, move to the next attempt.
      if (attemptTimer) clearTimeout(attemptTimer);
      attemptTimer = setTimeout(fail, 15000);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (!isSafariNative && Hls.isSupported()) {
        const hls = new Hls({
          capLevelToPlayerSize: false, // never shrink quality to fit the box
          abrEwmaDefaultEstimate: 8000000, // start high, best resolution first
          maxBufferLength: 30,
          liveSyncDurationCount: 3,
        });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video as HTMLVideoElement);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          const heights = [
            ...new Set(hls.levels.map((l) => l.height).filter((h) => h > 0)),
          ].sort((a, b) => b - a);
          setLevels(heights);
          applyQuality(qualityRef.current);
          tryPlay();
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
            stallRef.current += 1;
            // Best quality keeps stalling on this connection: fall to Auto.
            if (qualityRef.current === "best" && stallRef.current >= 4) {
              setQuality("auto");
              setAutoFallback(true);
              hls.currentLevel = -1;
            }
            return;
          }
          if (!data.fatal) return;
          if (
            data.type === Hls.ErrorTypes.MEDIA_ERROR &&
            !mediaRecovered
          ) {
            mediaRecovered = true;
            hls.recoverMediaError();
            return;
          }
          fail();
        });
      } else if (videoRef.current?.canPlayType("application/vnd.apple.mpegurl")) {
        videoRef.current.src = url;
        tryPlay();
      } else {
        fail();
      }
    }

    const onVideoError = () => {
      if (isSafariNative) fail();
    };
    const onPlayingNow = () => {
      settled = true;
      if (attemptTimer) clearTimeout(attemptTimer);
      onChannelPlaying?.(channel.name);
    };
    video.addEventListener("error", onVideoError);
    video.addEventListener("playing", onPlayingNow);

    load(attempts[0].url, attempts[0].proxy);

    return () => {
      destroyed = true;
      if (attemptTimer) clearTimeout(attemptTimer);
      video.removeEventListener("error", onVideoError);
      video.removeEventListener("playing", onPlayingNow);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute("src");
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel.id, retryNonce]);

  // volume / mute sync
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = muted;
  }, [volume, muted]);

  // live resolution badge
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const update = () => {
      if (video.videoWidth > 0) {
        setResolution(`${video.videoWidth}×${video.videoHeight}`);
      }
    };
    const onPlaying = () => {
      setStatus("playing");
      setPlaying(true);
      setPlayBlocked(false);
      update();
    };
    const onPause = () => setPlaying(false);
    const onWaiting = () => {
      if (status !== "error") setStatus((s) => (s === "error" ? s : "loading"));
    };
    video.addEventListener("playing", onPlaying);
    video.addEventListener("pause", onPause);
    video.addEventListener("resize", update);
    video.addEventListener("loadedmetadata", update);
    video.addEventListener("waiting", onWaiting);
    return () => {
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("resize", update);
      video.removeEventListener("loadedmetadata", update);
      video.removeEventListener("waiting", onWaiting);
    };
  }, [status]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      setPlayBlocked(false);
      video.play().catch(() => setPlayBlocked(true));
    } else {
      video.pause();
    }
  };

  const toggleFullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen().catch(() => {});
  };

  // Remote panel signals (nonce 0 = initial render, ignore)
  useEffect(() => {
    if (playPauseNonce > 0 && !isYouTube) togglePlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playPauseNonce]);

  useEffect(() => {
    if (fullscreenNonce > 0) toggleFullscreen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreenNonce]);

  const togglePip = async () => {
    const video = videoRef.current as
      | (HTMLVideoElement & {
          requestPictureInPicture?: () => Promise<void>;
        })
      | null;
    if (!video?.requestPictureInPicture) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      /* PiP not available for this stream */
    }
  };

  const onQualityChange = (value: string) => {
    const mode: QualityMode =
      value === "best" || value === "auto" ? value : parseInt(value, 10);
    setQuality(mode);
    setAutoFallback(false);
    stallRef.current = 0;
    applyQuality(mode);
  };

  return (
    <div
      ref={wrapRef}
      className="relative aspect-video w-full overflow-hidden bg-black lg:rounded-2xl"
    >
      {isYouTube ? (
        <iframe
          key={`${channel.id}-${retryNonce}-${muted ? "muted" : "sound"}`}
          src={`https://www.youtube.com/embed/live_stream?channel=${channel.youtubeChannelId}&autoplay=1&mute=${muted ? 1 : 0}&rel=0`}
          title={`${channel.name} — YouTube Live`}
          className="h-full w-full"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => {
            setStatus("playing");
            setPlaying(true);
            onChannelPlaying?.(channel.name);
          }}
          onError={() => setStatus("error")}
        />
      ) : (
        <video
          ref={videoRef}
          className="h-full w-full"
          playsInline
          autoPlay
          muted={muted}
          onClick={togglePlay}
        />
      )}

      {/* resolution badge */}
      <div className="absolute right-3 top-3 flex items-center gap-2">
        {viaProxy && (
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/80 backdrop-blur">
            proxy
          </span>
        )}
        <span className="rounded-full bg-black/60 px-2.5 py-0.5 text-xs font-semibold text-emerald-300 backdrop-blur">
          {isYouTube ? "YouTube Live" : resolution || channel.quality || "LIVE"}
        </span>
      </div>

      {/* loading */}
      {status === "loading" && !playBlocked && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/40">
          <Loader2 className="h-10 w-10 animate-spin text-red-500" />
          <p className="text-sm text-white/90">
            {channel.number} · {channel.name} চালু হচ্ছে…
          </p>
          {attempt.total > 1 && attempt.i > 1 && (
            <p className="text-xs text-white/60">
              চ্যানেল খোলা হচ্ছে… (চেষ্টা {attempt.i}/{attempt.total})
            </p>
          )}
        </div>
      )}

      {/* autoplay blocked */}
      {playBlocked && status !== "error" && (
        <button
          onClick={togglePlay}
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60"
          aria-label="চালু করুন"
        >
          <span className="flex h-20 w-20 items-center justify-center rounded-full bg-red-600 shadow-lg shadow-red-900/50">
            <Play className="ml-1 h-10 w-10 text-white" fill="currentColor" />
          </span>
          <span className="text-sm font-medium text-white">দেখতে ক্লিক করুন</span>
        </button>
      )}

      {/* error */}
      {status === "error" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-zinc-950/90 px-6 text-center">
          <p className="text-lg font-semibold text-white">
            এই চ্যানেলটি এখন চলছে না
          </p>
          <p className="max-w-sm text-sm text-zinc-400">
            {isYouTube
              ? `${channel.name}-এর YouTube live এখন চালু নাও থাকতে পারে — অনেক চ্যানেল শুধু অনুষ্ঠান/সংবাদের সময় live হয়। আবার চেষ্টা করুন, না হলে পরের চ্যানেলে যান।`
              : `${channel.name}-এর stream এখন বন্ধ থাকতে পারে, অথবা আপনার এলাকা থেকে দেখা যাচ্ছে না। আবার চেষ্টা করুন, না হলে পরের চ্যানেলে যান।`}
          </p>
          <div className="flex gap-3">
            <button
              onClick={() => setRetryNonce((n) => n + 1)}
              className="flex items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-500"
            >
              <RotateCcw className="h-4 w-4" /> আবার চেষ্টা
            </button>
            <button
              onClick={onNext}
              className="flex items-center gap-2 rounded-full bg-white/10 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/20"
            >
              পরের চ্যানেল <SkipForward className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* unmute pill */}
      {muted && status === "playing" && (
        <button
          onClick={() => {
            onVolumeChange(1);
            onMutedChange(false);
          }}
          className="absolute bottom-20 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-lg hover:bg-red-500"
        >
          <VolumeX className="h-4 w-4" /> শব্দ চালু করুন
        </button>
      )}

      {/* controls */}
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-3 pb-2.5 pt-10 sm:gap-2 sm:px-4">
        <button
          onClick={onPrev}
          className="rounded-full p-2 text-white hover:bg-white/15"
          aria-label="আগের চ্যানেল"
          title="আগের চ্যানেল"
        >
          <SkipBack className="h-5 w-5" />
        </button>
        {!isYouTube && (
        <button
          onClick={togglePlay}
          className="rounded-full p-2 text-white hover:bg-white/15"
          aria-label={playing ? "বন্ধ করুন" : "চালু করুন"}
        >
          {playing ? (
            <Pause className="h-5 w-5" fill="currentColor" />
          ) : (
            <Play className="h-5 w-5" fill="currentColor" />
          )}
        </button>
        )}
        <button
          onClick={onNext}
          className="rounded-full p-2 text-white hover:bg-white/15"
          aria-label="পরের চ্যানেল"
          title="পরের চ্যানেল"
        >
          <SkipForward className="h-5 w-5" />
        </button>

        <button
          onClick={() => onMutedChange(!muted)}
          className="rounded-full p-2 text-white hover:bg-white/15"
          aria-label={muted ? "শব্দ চালু" : "শব্দ বন্ধ"}
        >
          {muted || volume === 0 ? (
            <VolumeX className="h-5 w-5" />
          ) : (
            <Volume2 className="h-5 w-5" />
          )}
        </button>
        {!isYouTube && (
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={muted ? 0 : volume}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            onVolumeChange(v);
            if (v > 0 && muted) onMutedChange(false);
          }}
          className="hidden w-20 accent-red-500 sm:block"
          aria-label="শব্দের পরিমাণ"
        />
        )}

        <div className="min-w-0 flex-1 px-2">
          <p className="truncate text-sm font-semibold text-white">
            <span className="mr-2 rounded bg-red-600 px-1.5 py-0.5 text-xs font-bold">
              {channel.number}
            </span>
            {channel.name}
          </p>
          {autoFallback && (
            <p className="truncate text-[11px] text-amber-300">
              নেট ধীর বলে quality Auto করা হয়েছে
            </p>
          )}
        </div>

        {!isYouTube && (
        <select
          value={String(quality)}
          onChange={(e) => onQualityChange(e.target.value)}
          className="rounded-full bg-white/10 px-2 py-1.5 text-xs font-medium text-white outline-none [&>option]:text-black"
          aria-label="Quality"
          title="Quality — Best মানে সবচেয়ে ভালো resolution"
        >
          <option value="best">Best</option>
          <option value="auto">Auto</option>
          {levels.map((h) => (
            <option key={h} value={h}>
              {h}p
            </option>
          ))}
        </select>
        )}
        {!isYouTube && (
        <button
          onClick={togglePip}
          className="hidden rounded-full p-2 text-white hover:bg-white/15 sm:block"
          aria-label="ছোট জানালায় দেখুন"
          title="ছোট জানালায় দেখুন (PiP)"
        >
          <PictureInPicture2 className="h-5 w-5" />
        </button>
        )}
        <button
          onClick={onBack}
          disabled={!canBack}
          className="rounded-full p-2 text-white hover:bg-white/15 disabled:opacity-30"
          aria-label="আগের চ্যানেলে ফিরুন"
          title="আগের চ্যানেলে ফিরুন (Back)"
        >
          <Undo2 className="h-5 w-5" />
        </button>
        <button
          onClick={onToggleFavorite}
          className={`rounded-full p-2 hover:bg-white/15 ${isFavorite ? "text-red-500" : "text-white"}`}
          aria-label={isFavorite ? "প্রিয় থেকে সরান" : "প্রিয়তে যোগ করুন"}
          aria-pressed={!!isFavorite}
          title={isFavorite ? "প্রিয় থেকে সরান" : "প্রিয়তে যোগ করুন"}
        >
          <Heart className="h-5 w-5" fill={isFavorite ? "currentColor" : "none"} />
        </button>
        <button
          onClick={onOpenRemote}
          className="rounded-full p-2 text-white hover:bg-white/15"
          aria-label="রিমোট খুলুন"
          title="রিমোট"
        >
          <Tv className="h-5 w-5" />
        </button>
        <button
          onClick={toggleFullscreen}
          className="rounded-full p-2 text-white hover:bg-white/15"
          aria-label="পুরো পর্দা"
          title="পুরো পর্দা"
        >
          <Maximize className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
