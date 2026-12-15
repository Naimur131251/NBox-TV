"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import {
  Heart,
  Info,
  LayoutGrid,
  ListVideo,
  Loader2,
  Menu,
  MonitorPlay,
  PictureInPicture2,
  Play,
  Power,
  RotateCcw,
  SkipBack,
  SkipForward,
  Tv,
  Undo2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Channel } from "@/lib/types";
import { useLang } from "@/lib/i18n";

export type QualityMode = "best" | "auto" | number; // number = height, e.g. 720
export type AspectMode = "fit" | "fill" | "stretch";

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
  /** Full TV: aspect ratio, standby, quality lifted to TvApp (menu) */
  aspect?: AspectMode;
  standby?: boolean;
  quality?: QualityMode;
  onQualityChange?: (q: QualityMode) => void;
  onLevelsChange?: (levels: number[]) => void;
  onResolutionChange?: (r: string | null) => void;
  onInfo?: () => void;
  onGuide?: () => void;
  onMenu?: () => void;
  onPower?: () => void;
  onOpenList?: () => void;
  onToggleFullscreen?: () => void;
  /** Keep controls visible (menu/guide/list/remote overlay open) */
  controlsPinned?: boolean;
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
  aspect = "fit",
  standby = false,
  quality = "best",
  onQualityChange,
  onLevelsChange,
  onResolutionChange,
  onInfo,
  onGuide,
  onMenu,
  onPower,
  onOpenList,
  onToggleFullscreen,
  controlsPinned = false,
  onChannelFailed,
  onChannelPlaying,
}: Props) {
  const { lang, t } = useLang();
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const stallRef = useRef(0);
  const qualityRef = useRef<QualityMode>("best");
  const mutedRef = useRef(muted);
  const volumeRef = useRef(volume);
  const controlsHoverRef = useRef(false);
  const controlsPinnedRef = useRef(controlsPinned);
  const youtubeRef = useRef<HTMLIFrameElement>(null);

  const [status, setStatus] = useState<"loading" | "playing" | "error">(
    "loading",
  );
  const [youtubeStatusKey, setYoutubeStatusKey] = useState<string | null>(null);
  const [playBlocked, setPlayBlocked] = useState(false);
  const [levels, setLevels] = useState<number[]>([]); // available heights
  const [resolution, setResolution] = useState<string | null>(null);
  // Last resolution reported to the parent. Tracked in a ref so the
  // parent callback never runs inside a state updater (updaters run
  // during render — calling the parent's setState there is the React
  // "Cannot update a component while rendering" error).
  const resolutionRef = useRef<string | null>(null);
  const [autoFallback, setAutoFallback] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [attempt, setAttempt] = useState({ i: 1, total: 1 });
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isYouTube =
    channel.streamType === "youtube" && !!channel.youtubeChannelId;

  useEffect(() => {
    qualityRef.current = quality;
  }, [quality]);

  useEffect(() => {
    mutedRef.current = muted;
    volumeRef.current = volume;
    controlsPinnedRef.current = controlsPinned;
  }, [muted, volume, controlsPinned]);

  const applyQuality = useCallback((mode: QualityMode) => {
    const hls = hlsRef.current;
    if (!hls || hls.levels.length === 0) return;
    if (mode === "auto") {
      if (hls.currentLevel !== -1) hls.currentLevel = -1;
      return;
    }
    const targetHeight =
      mode === "best"
        ? Math.max(...hls.levels.map((l) => l.height || 0))
        : mode;
    // Exact height first (highest bitrate wins); otherwise the
    // closest level at or below the target, else the lowest level.
    let bestIdx = -1;
    let bestBitrate = -1;
    hls.levels.forEach((l, i) => {
      if ((l.height || 0) === targetHeight && l.bitrate > bestBitrate) {
        bestBitrate = l.bitrate;
        bestIdx = i;
      }
    });
    if (bestIdx < 0) {
      const sorted = hls.levels
        .map((l, i) => ({ h: l.height || 0, i }))
        .sort((a, b) => a.h - b.h);
      bestIdx =
        [...sorted].reverse().find((l) => l.h <= targetHeight)?.i ??
        sorted[0].i;
    }
    // currentLevel flushes the buffer so the new quality shows as
    // soon as possible instead of after the old buffer plays out.
    if (hls.currentLevel !== bestIdx) {
      hls.nextLevel = bestIdx;
      hls.currentLevel = bestIdx;
    }
  }, []);

  // Quality can be changed from the Menu (TvApp) as well as the
  // player's own dropdown — apply every change to the live stream.
  useEffect(() => {
    applyQuality(quality);
  }, [quality, applyQuality]);

  useEffect(() => {
    if (standby) {
      const v = videoRef.current;
      if (v) v.pause();
      return;
    }
    if (isYouTube) {
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    setStatus("loading");
    setLevels([]);
    setResolution(null);
    resolutionRef.current = null;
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

    let playRetries = 0;
    let playRetryTimer: ReturnType<typeof setTimeout> | null = null;
    const tryPlay = () => {
      if (destroyed || settled) return;
      // Muted autoplay is allowed by browsers; make sure the element
      // really is muted before asking (React's muted attribute alone
      // is not always applied to the DOM property).
      video.muted = mutedRef.current;
      video
        .play()
        .then(() => setPlayBlocked(false))
        .catch(() => {
          if (destroyed || settled) return;
          if (!video.muted) {
            // Sound autoplay blocked: fall back to muted autoplay.
            video.muted = true;
            mutedRef.current = true;
            onMutedChange(true);
            video.play().catch(() => schedulePlayRetry());
          } else {
            schedulePlayRetry();
          }
        });
    };
    const schedulePlayRetry = () => {
      // A rejected play() often just means "not enough data yet" —
      // retry on a timer (and on canplay below) before showing the
      // tap-to-play button, which is only a genuine browser block.
      if (destroyed || settled) return;
      if (playRetries >= 6) {
        setPlayBlocked(true);
        return;
      }
      playRetries += 1;
      if (playRetryTimer) clearTimeout(playRetryTimer);
      playRetryTimer = setTimeout(tryPlay, 600 * playRetries);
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

    // Weak-but-alive streams (e.g. Music India: separate audio
    // rendition, ~140 kbps) need more patience than dead ones.
    // First attempt gets 15s; every sign of progress (manifest
    // parsed, fragment loaded) extends the deadline, capped at
    // 40s total per attempt so a hanging stream still fails over.
    let attemptStartedAt = 0;
    const armAttemptTimer = (ms: number) => {
      if (attemptTimer) clearTimeout(attemptTimer);
      const remainingCap = 40000 - (Date.now() - attemptStartedAt);
      attemptTimer = setTimeout(
        fail,
        Math.max(1000, Math.min(ms, remainingCap)),
      );
    };

    function load(url: string, isProxy: boolean) {
      if (destroyed) return;
      void isProxy; // fallback route is internal; no user-facing label
      attemptStartedAt = Date.now();
      armAttemptTimer(15000);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (!isSafariNative && Hls.isSupported()) {
        const hls = new Hls({
          capLevelToPlayerSize: false, // never shrink quality to fit the box
          abrEwmaDefaultEstimate: 8000000, // start high, best resolution first
          maxBufferLength: 60,
          backBufferLength: 30,
          liveSyncDurationCount: 4,
          lowLatencyMode: false,
          // Tolerate slow/weak origins instead of giving up:
          // longer loading timeouts and more retries per fragment.
          manifestLoadingTimeOut: 20000,
          manifestLoadingMaxRetry: 3,
          levelLoadingTimeOut: 20000,
          levelLoadingMaxRetry: 4,
          fragLoadingTimeOut: 30000,
          fragLoadingMaxRetry: 6,
          fragLoadingRetryDelay: 1000,
        });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video as HTMLVideoElement);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!settled) armAttemptTimer(15000); // progress: more time
          const heights = [
            ...new Set(hls.levels.map((l) => l.height).filter((h) => h > 0)),
          ].sort((a, b) => b - a);
          setLevels(heights);
          onLevelsChange?.(heights);
          applyQuality(qualityRef.current);
          tryPlay();
        });
        hls.on(Hls.Events.FRAG_LOADED, () => {
          if (!settled) armAttemptTimer(12000); // data flowing
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, () => {
          // Badge always shows the video element's real size
          // (videoWidth×videoHeight, updated on resize/playing
          // below) so it never disagrees with what is on screen;
          // playlist level sizes can differ from the decoded size.
          const v = videoRef.current;
          if (v && v.videoWidth > 0) {
            const r = `${v.videoWidth}×${v.videoHeight}`;
            if (resolutionRef.current !== r) {
              resolutionRef.current = r;
              setResolution(r);
              onResolutionChange?.(r);
            }
          }
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
            stallRef.current += 1;
            // Best quality keeps stalling on this connection: fall to Auto.
            if (qualityRef.current === "best" && stallRef.current >= 4) {
              onQualityChange?.("auto");
              setAutoFallback(true);
              hls.currentLevel = -1;
            }
            return;
          }
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
            mediaRecovered = true;
            hls.recoverMediaError();
            return;
          }
          fail();
        });
      } else if (
        videoRef.current?.canPlayType("application/vnd.apple.mpegurl")
      ) {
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
    const onCanPlay = () => {
      if (!settled) tryPlay();
    };
    video.addEventListener("error", onVideoError);
    video.addEventListener("playing", onPlayingNow);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("loadedmetadata", onCanPlay);

    load(attempts[0].url, attempts[0].proxy);

    return () => {
      destroyed = true;
      if (attemptTimer) clearTimeout(attemptTimer);
      if (playRetryTimer) clearTimeout(playRetryTimer);
      video.removeEventListener("error", onVideoError);
      video.removeEventListener("playing", onPlayingNow);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("loadedmetadata", onCanPlay);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute("src");
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel.id, retryNonce, standby]);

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
        const r = `${video.videoWidth}×${video.videoHeight}`;
        if (resolutionRef.current !== r) {
          resolutionRef.current = r;
          setResolution(r);
          onResolutionChange?.(r);
        }
      }
    };
    const onPlaying = () => {
      setStatus("playing");
      setPlayBlocked(false);
      update();
    };
    const onWaiting = () => {
      if (status !== "error") setStatus((s) => (s === "error" ? s : "loading"));
    };
    video.addEventListener("playing", onPlaying);
    video.addEventListener("resize", update);
    video.addEventListener("loadedmetadata", update);
    video.addEventListener("timeupdate", update);
    video.addEventListener("waiting", onWaiting);
    return () => {
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("resize", update);
      video.removeEventListener("loadedmetadata", update);
      video.removeEventListener("timeupdate", update);
      video.removeEventListener("waiting", onWaiting);
    };
  }, [status, onResolutionChange]);

  // Live TV cannot be paused. This only starts playback when the
  // browser blocked autoplay.
  const startPlay = () => {
    const video = videoRef.current;
    if (!video) return;
    setPlayBlocked(false);
    video
      .play()
      .catch(() => {
        video.muted = true;
        mutedRef.current = true;
        onMutedChange(true);
        return video.play();
      })
      .catch(() => setPlayBlocked(true));
  };

  const toggleFullscreen = () => {
    if (onToggleFullscreen) {
      onToggleFullscreen();
      return;
    }
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen().catch(() => {});
  };

  // Auto-hiding controls, like a real TV: fade out after ~5s idle
  // while playing; any mouse/touch/key activity brings them back.
  // They never hide while the pointer is on the control bar or an
  // overlay (menu/guide/list/remote) is open.
  const pokeControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!controlsHoverRef.current && !controlsPinnedRef.current) {
        setControlsVisible(false);
      }
    }, 5000);
  }, []);
  useEffect(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!controlsHoverRef.current && !controlsPinnedRef.current) {
        setControlsVisible(false);
      }
    }, 5000);
    const onKey = () => pokeControls();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [pokeControls, channel.id]);
  const showControls =
    controlsVisible ||
    controlsPinned ||
    status !== "playing" ||
    playBlocked ||
    standby;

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

  const handleQualitySelect = (value: string) => {
    const mode: QualityMode =
      value === "best" || value === "auto" ? value : parseInt(value, 10);
    onQualityChange?.(mode);
    setAutoFallback(false);
    stallRef.current = 0;
    applyQuality(mode);
  };

  const youtubeSessionKey = `${channel.id}-${retryNonce}-${standby}`;

  // The embed URL is fixed per channel session and always starts
  // muted (autoplay-safe); sound is restored through the IFrame API
  // commands below instead of reloading the iframe, which used to
  // flash a black screen on every unmute.
  const youtubeSrc = useMemo(() => {
    if (!isYouTube) return "";
    const origin =
      typeof window !== "undefined"
        ? `&origin=${encodeURIComponent(window.location.origin)}`
        : "";
    return `https://www.youtube.com/embed/live_stream?channel=${channel.youtubeChannelId}&autoplay=1&mute=1&controls=0&disablekb=1&rel=0&modestbranding=1&fs=0&iv_load_policy=3&playsinline=1&vq=hd1080&enablejsapi=1${origin}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isYouTube, channel.youtubeChannelId, retryNonce, standby]);

  const youtubeCommand = useCallback((func: string, args: unknown[] = []) => {
    youtubeRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func, args }),
      "https://www.youtube.com",
    );
  }, []);

  // Mute/volume for YouTube channels without reloading the embed.
  useEffect(() => {
    if (!isYouTube || standby) return;
    youtubeCommand(muted ? "mute" : "unMute");
    youtubeCommand("setVolume", [Math.round(volume * 100)]);
  }, [isYouTube, standby, muted, volume, youtubeCommand]);

  // YouTube embed state reports (enablejsapi): playerState 1 =
  // playing. The loading spinner stays until the player really
  // reports playing, so there is no plain black gap; a long
  // fallback reveals the embed anyway (e.g. an offline-live slate)
  // if it never reports.
  useEffect(() => {
    if (!isYouTube || standby) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== "https://www.youtube.com") return;
      try {
        const data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
        const state =
          data?.event === "infoDelivery"
            ? data?.info?.playerState
            : data?.event === "onStateChange"
              ? data?.info
              : undefined;
        if (data?.event === "onReady") {
          youtubeCommand("playVideo");
          youtubeCommand(mutedRef.current ? "mute" : "unMute");
          youtubeCommand("setVolume", [Math.round(volumeRef.current * 100)]);
        }
        if (state === 1) {
          youtubeCommand(mutedRef.current ? "mute" : "unMute");
          youtubeCommand("setVolume", [Math.round(volumeRef.current * 100)]);
          setYoutubeStatusKey(youtubeSessionKey);
          setStatus("playing");
          setPlayBlocked(false);
          onChannelPlaying?.(channel.name);
        }
      } catch {
        /* not a YouTube player message */
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    isYouTube,
    standby,
    youtubeSessionKey,
    channel.name,
    onChannelPlaying,
    youtubeCommand,
  ]);

  useEffect(() => {
    if (!isYouTube || standby) return;
    if (youtubeStatusKey === youtubeSessionKey) return;
    const ask = () => {
      youtubeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: "listening", id: channel.id }),
        "https://www.youtube.com",
      );
      youtubeCommand("playVideo");
    };
    ask();
    const id = setInterval(ask, 700);
    const fallback = setTimeout(() => {
      setYoutubeStatusKey(youtubeSessionKey);
      setStatus((prev) => (prev === "error" ? prev : "playing"));
      setPlayBlocked(false);
    }, 9000);
    return () => {
      clearInterval(id);
      clearTimeout(fallback);
    };
  }, [
    isYouTube,
    standby,
    youtubeStatusKey,
    youtubeSessionKey,
    channel.id,
    youtubeCommand,
  ]);

  const displayStatus = standby
    ? "loading"
    : isYouTube && youtubeStatusKey !== youtubeSessionKey
      ? "loading"
      : status;

  return (
    <div
      ref={wrapRef}
      onMouseMove={pokeControls}
      onTouchStart={pokeControls}
      onDoubleClick={toggleFullscreen}
      className={`absolute inset-0 overflow-hidden bg-black ${showControls ? "" : "cursor-none"}`}
    >
      {isYouTube && !standby ? (
        <iframe
          ref={youtubeRef}
          key={`${channel.id}-${retryNonce}`}
          src={youtubeSrc}
          title={`${channel.name} — YouTube Live`}
          tabIndex={-1}
          className={`pointer-events-none absolute ${
            aspect === "fill"
              ? "left-1/2 top-1/2 h-[56.25vw] min-h-full w-[177.78vh] min-w-full -translate-x-1/2 -translate-y-1/2"
              : "inset-0 h-full w-full"
          }`}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => {
            youtubeRef.current?.contentWindow?.postMessage(
              JSON.stringify({ event: "listening", id: channel.id }),
              "https://www.youtube.com",
            );
          }}
          onError={() => {
            setYoutubeStatusKey(youtubeSessionKey);
            setStatus("error");
          }}
        />
      ) : (
        <video
          ref={videoRef}
          className={`h-full w-full ${
            aspect === "fill"
              ? "object-cover"
              : aspect === "stretch"
                ? "object-fill"
                : "object-contain"
          }`}
          playsInline
          autoPlay
          muted={muted}
        />
      )}

      {/* YouTube click-shield: transparent layer over the embed so
          mouse/touch can never reach YouTube's own pause/rewind/
          share overlay — live TV has no pause. Sits right after the
          iframe in DOM order, so badges, loading/error, unmute pill
          and site controls (all later) stay above it. Click shows
          the info banner; double-click fullscreen and mouse-move
          control-poking bubble up to the wrap handlers. */}
      {isYouTube && !standby && (
        <div aria-hidden="true" onClick={onInfo} className="absolute inset-0" />
      )}

      {/* resolution badge */}
      <div
        className={`absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-white transition-opacity duration-300 lg:hidden ${showControls ? "opacity-100" : "pointer-events-none opacity-0"}`}
      >
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
        {t("LIVE")}
      </div>
      <div
        className={`absolute right-2.5 top-2.5 flex items-center gap-2 transition-opacity duration-300 lg:right-3 lg:top-3 ${showControls ? "opacity-100" : "pointer-events-none opacity-0"}`}
      >
        <span className="rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 backdrop-blur lg:px-2.5 lg:text-xs">
          {isYouTube
            ? t("YouTube Live")
            : resolution || channel.quality || t("LIVE")}
        </span>
      </div>

      {/* loading */}
      {displayStatus === "loading" && !playBlocked && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/40">
          <Loader2 className="h-10 w-10 animate-spin text-red-500" />
          <p className="text-sm text-white/90">
            {channel.number} · {channel.name} {t("is loading…")}
          </p>
          {attempt.total > 1 && attempt.i > 1 && (
            <p className="text-xs text-white/60">{t("Retrying…")}</p>
          )}
        </div>
      )}

      {/* autoplay blocked */}
      {playBlocked && !isYouTube && displayStatus !== "error" && (
        <button
          onClick={startPlay}
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60"
          aria-label={t("Play")}
        >
          <span className="flex h-20 w-20 items-center justify-center rounded-full bg-red-600 shadow-lg shadow-red-900/50">
            <Play className="ml-1 h-10 w-10 text-white" fill="currentColor" />
          </span>
          <span className="text-sm font-medium text-white">
            {t("Click to watch")}
          </span>
        </button>
      )}

      {/* error */}
      {displayStatus === "error" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-zinc-950/90 px-6 text-center">
          <p className="text-lg font-semibold text-white">
            {t("This channel is not available right now")}
          </p>
          <p className="max-w-sm text-sm text-zinc-400">
            {isYouTube
              ? lang === "bn"
                ? `${channel.name}-এর ইউটিউব সরাসরি সম্প্রচার এখন চালু নাও থাকতে পারে — অনেক চ্যানেল শুধু অনুষ্ঠান বা খবরের সময় সরাসরি হয়। আবার চেষ্টা করুন, না হলে পরের চ্যানেলে যান।`
                : `${channel.name}'s YouTube live may not be on right now — many channels only go live during programmes or news bulletins. Try again, or go to the next channel.`
              : lang === "bn"
                ? `${channel.name}-এর সম্প্রচার এখন বন্ধ থাকতে পারে, অথবা আপনার এলাকা থেকে দেখা যাচ্ছে না। আবার চেষ্টা করুন, না হলে পরের চ্যানেলে যান।`
                : `${channel.name}'s stream may be down, or it may not be available in your area. Try again, or go to the next channel.`}
          </p>
          <div className="flex gap-3">
            <button
              onClick={() => setRetryNonce((n) => n + 1)}
              className="flex min-h-11 items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-500 lg:min-h-0"
            >
              <RotateCcw className="h-4 w-4" /> {t("Retry")}
            </button>
            <button
              onClick={onNext}
              className="flex min-h-11 items-center gap-2 rounded-full bg-white/10 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/20 lg:min-h-0"
            >
              {t("Next channel")} <SkipForward className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* unmute pill */}
      {muted && displayStatus === "playing" && (
        <button
          onClick={() => onMutedChange(false)}
          className="absolute bottom-16 left-1/2 flex min-h-11 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg hover:bg-red-500 lg:bottom-20 lg:min-h-0 lg:py-2"
        >
          <VolumeX className="h-4 w-4" /> {t("Turn sound on")}
        </button>
      )}

      {/* controls */}
      <div
        onMouseEnter={() => {
          controlsHoverRef.current = true;
          pokeControls();
        }}
        onMouseLeave={() => {
          controlsHoverRef.current = false;
          pokeControls();
        }}
        className={`absolute inset-x-0 bottom-0 flex items-center gap-0.5 overflow-x-auto bg-linear-to-t from-black/90 via-black/50 to-transparent px-1.5 pb-1.5 pt-8 transition-opacity duration-300 [-ms-overflow-style:none] scrollbar-none [&::-webkit-scrollbar]:hidden sm:gap-2 sm:px-4 lg:gap-1 lg:px-3 lg:pb-2.5 lg:pt-10 ${showControls ? "opacity-100" : "pointer-events-none opacity-0"}`}
      >
        <button
          onClick={onPrev}
          className="shrink-0 rounded-full p-2.5 text-white hover:bg-white/15 lg:p-2"
          aria-label={t("Previous channel")}
          title={t("Previous channel")}
        >
          <SkipBack className="h-5 w-5" />
        </button>
        {/* Live TV: no pause button, like a set-top box */}
        <button
          onClick={onNext}
          className="shrink-0 rounded-full p-2.5 text-white hover:bg-white/15 lg:p-2"
          aria-label={t("Next channel")}
          title={t("Next channel")}
        >
          <SkipForward className="h-5 w-5" />
        </button>

        <button
          onClick={() => onMutedChange(!muted)}
          className="shrink-0 rounded-full p-2.5 text-white hover:bg-white/15 lg:p-2"
          aria-label={muted ? t("Unmute") : t("Mute")}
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
            aria-label={t("Volume")}
          />
        )}

        <button
          onClick={onInfo}
          className="min-w-0 flex-1 px-1 text-left lg:min-w-22.5 lg:px-2"
          title={t("Channel info (I)")}
        >
          <p className="truncate text-sm font-semibold text-white">
            <span className="mr-2 rounded bg-red-600 px-1.5 py-0.5 text-xs font-bold">
              {channel.number}
            </span>
            {channel.name}
          </p>
          {autoFallback && (
            <p className="truncate text-[11px] text-amber-300">
              {t("Slow network — quality switched to Auto")}
            </p>
          )}
        </button>

        {!isYouTube && (
          <select
            value={String(quality)}
            onChange={(e) => handleQualitySelect(e.target.value)}
            className="max-w-19 shrink-0 rounded-full bg-white/10 px-1.5 py-2 text-xs font-semibold text-white outline-none lg:max-w-none lg:px-2 lg:py-1.5 lg:font-medium [&>option]:text-black"
            aria-label={t("Quality")}
            title={t("Quality — Best means the highest resolution")}
          >
            <option value="best">{t("Best")}</option>
            <option value="auto">{t("Auto")}</option>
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
            aria-label={t("Picture in picture")}
            title={t("Picture in picture (PiP)")}
          >
            <PictureInPicture2 className="h-5 w-5" />
          </button>
        )}
        <button
          onClick={onBack}
          disabled={!canBack}
          className="hidden rounded-full p-2 text-white hover:bg-white/15 disabled:opacity-30 sm:block"
          aria-label={t("Back to previous channel")}
          title={t("Back to previous channel (Back)")}
        >
          <Undo2 className="h-5 w-5" />
        </button>
        <button
          onClick={onToggleFavorite}
          className={`hidden rounded-full p-2 hover:bg-white/15 sm:block ${isFavorite ? "text-red-500" : "text-white"}`}
          aria-label={
            isFavorite ? t("Remove from favorites") : t("Add to favorites")
          }
          aria-pressed={!!isFavorite}
          title={
            isFavorite ? t("Remove from favorites") : t("Add to favorites")
          }
        >
          <Heart
            className="h-5 w-5"
            fill={isFavorite ? "currentColor" : "none"}
          />
        </button>
        <button
          onClick={onOpenRemote}
          className="hidden shrink-0 rounded-full p-2.5 text-white hover:bg-white/15 lg:block lg:p-2"
          aria-label={t("Open remote")}
          title={t("Remote")}
        >
          <Tv className="h-5 w-5" />
        </button>
        <button
          onClick={onOpenList}
          className="hidden shrink-0 rounded-full p-2.5 text-white hover:bg-white/15 lg:block lg:p-2"
          aria-label={t("Channel list (OK)")}
          title={t("Channel list (Enter/OK)")}
        >
          <ListVideo className="h-5 w-5" />
        </button>
        <button
          onClick={onGuide}
          className="flex shrink-0 items-center gap-1 rounded-full p-2.5 text-xs font-bold text-white hover:bg-white/15 lg:px-2.5 lg:py-2"
          aria-label={t("TV Guide (G)")}
          title={t("TV Guide (G)")}
        >
          <LayoutGrid className="h-5 w-5" />
          <span className="hidden xl:inline">{t("GUIDE")}</span>
        </button>
        <button
          onClick={onInfo}
          className="hidden rounded-full p-2 text-white hover:bg-white/15 sm:block"
          aria-label={t("Channel info (I)")}
          title={t("Channel info (I)")}
        >
          <Info className="h-5 w-5" />
        </button>
        <button
          onClick={onMenu}
          className="flex shrink-0 items-center gap-1 rounded-full p-2.5 text-xs font-bold text-white hover:bg-white/15 lg:px-2.5 lg:py-2"
          aria-label={t("Menu")}
          title={t("Menu — quality, screen, sleep timer")}
        >
          <Menu className="h-5 w-5" />
          <span className="hidden xl:inline">{t("MENU")}</span>
        </button>
        <button
          onClick={toggleFullscreen}
          className="flex shrink-0 items-center gap-1 rounded-full bg-red-600 p-2.5 text-xs font-bold text-white hover:bg-red-500 lg:px-2.5 lg:py-2"
          aria-label={t("TV Mode — fullscreen")}
          title={t("TV Mode — fullscreen (F)")}
        >
          <MonitorPlay className="h-5 w-5" />
          <span className="hidden xl:inline">TV</span>
        </button>
        <button
          onClick={onPower}
          className="hidden shrink-0 rounded-full p-2.5 text-red-400 hover:bg-white/15 lg:block lg:p-2"
          aria-label={t("Power off (P)")}
          title={t("Power off (P)")}
        >
          <Power className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
