"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Heart,
  Home,
  Loader2,
  Maximize,
  Pause,
  Play,
  Radio,
  Search,
  Tv,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import Player from "./Player";
import {
  CATEGORIES,
  CATEGORY_LABEL,
  type Category,
  type Channel,
  type ChannelsResponse,
} from "@/lib/types";

const PAGE_SIZE = 120;
const OFFLINE_KEY = "nbox-offline-channels";
const FAVORITES_KEY = "nbox-favorites";
const RECENT_KEY = "nbox-recent";
const RECENT_MAX = 20;

/** Favorite/recent identity: name+category survive catalogue re-numbering */
const channelKey = (c: Channel) => `${c.name}|${c.category}`;

function loadStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function saveStringArray(key: string, value: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

type View = Category | "All" | "Favorites" | "Recent";
const OFFLINE_TTL_MS = 6 * 60 * 60 * 1000; // marks expire after ~6 hours

/** Channels that failed every fallback on THIS device, name -> timestamp */
function loadOffline(): Record<string, number> {
  try {
    const raw = localStorage.getItem(OFFLINE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const now = Date.now();
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([, at]) => typeof at === "number" && now - at < OFFLINE_TTL_MS
      )
    );
  } catch {
    return {};
  }
}

function ChannelLogo({ channel }: { channel: Channel }) {
  const [failed, setFailed] = useState(false);
  if (!channel.logo || failed) {
    return (
      <span className="flex h-10 w-14 shrink-0 items-center justify-center rounded-lg bg-white/10 text-base font-bold text-red-400">
        {channel.name.charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    // Logos come from hundreds of public hosts; plain img with fallback.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={channel.logo}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-10 w-14 shrink-0 rounded-lg bg-white/5 object-contain p-1"
    />
  );
}

export default function TvApp() {
  const [data, setData] = useState<ChannelsResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [category, setCategory] = useState<View>("All");
  const [search, setSearch] = useState("");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(true);
  const [overlay, setOverlay] = useState<Channel | null>(null);
  const [typed, setTyped] = useState("");
  const [typedError, setTypedError] = useState(false);
  const [clock, setClock] = useState("");
  const [offline, setOffline] = useState<Record<string, number>>({});
  const [onlyWorking, setOnlyWorking] = useState(false);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [previousId, setPreviousId] = useState<string | null>(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [volumeOverlay, setVolumeOverlay] = useState(false);
  const [playPauseNonce, setPlayPauseNonce] = useState(0);
  const [fullscreenNonce, setFullscreenNonce] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const typedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overlayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstSelect = useRef(true);

  const load = useCallback(() => {
    setLoadError(false);
    fetch("/api/channels")
      .then((r) => {
        if (!r.ok) throw new Error("bad response");
        return r.json() as Promise<ChannelsResponse>;
      })
      .then((json) => {
        setData(json);
        const savedId = localStorage.getItem("nbox-last-channel");
        // Always start at full volume; a saved low slider value made
        // channels sound quieter after refresh.
        setVolume(1);
        const restored = json.channels.find((c) => c.id === savedId);
        setCurrentId((restored || json.channels[0])?.id ?? null);
        const savedPrev = localStorage.getItem("nbox-previous-channel");
        if (savedPrev && json.channels.some((c) => c.id === savedPrev)) {
          setPreviousId(savedPrev);
        }
      })
      .catch(() => setLoadError(true));
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    setOffline(loadOffline());
    setFavorites(loadStringArray(FAVORITES_KEY));
    setRecent(loadStringArray(RECENT_KEY).slice(0, RECENT_MAX));
  }, []);

  const markFailed = useCallback((name: string) => {
    setOffline((prev) => {
      const next = { ...prev, [name]: Date.now() };
      try {
        localStorage.setItem(OFFLINE_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  const markPlaying = useCallback((name: string) => {
    setOffline((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      try {
        localStorage.setItem(OFFLINE_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const tick = () =>
      setClock(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Dhaka",
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        }).format(new Date())
      );
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, []);

  const channels = useMemo(() => data?.channels ?? [], [data]);
  const current = useMemo(
    () => channels.find((c) => c.id === currentId) ?? channels[0] ?? null,
    [channels, currentId]
  );

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const favoriteChannels = useMemo(
    () => channels.filter((c) => favoriteSet.has(channelKey(c))),
    [channels, favoriteSet]
  );
  const recentChannels = useMemo(() => {
    const byKey = new Map(channels.map((c) => [channelKey(c), c]));
    return recent
      .map((k) => byKey.get(k))
      .filter((c): c is Channel => !!c);
  }, [channels, recent]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base =
      category === "Favorites"
        ? favoriteChannels
        : category === "Recent"
          ? recentChannels
          : channels;
    return base.filter((c) => {
      if (
        category !== "All" &&
        category !== "Favorites" &&
        category !== "Recent" &&
        c.category !== category
      )
        return false;
      if (onlyWorking && offline[c.name] && c.streamType !== "youtube") return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        String(c.number).includes(q) ||
        c.category.toLowerCase().includes(q)
      );
    });
  }, [channels, favoriteChannels, recentChannels, category, search, onlyWorking, offline]);

  useEffect(() => setVisible(PAGE_SIZE), [category, search, onlyWorking]);

  // Infinite scroll: load the next batch automatically as the user
  // scrolls, so every channel in the category/search is reachable.
  const hasMore = visible < filtered.length;
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible((v) => v + PAGE_SIZE);
        }
      },
      { rootMargin: "600px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, visible, filtered.length]);

  const select = useCallback(
    (channel: Channel, scroll = false) => {
      setCurrentId((prevId) => {
        if (prevId && prevId !== channel.id) {
          setPreviousId(prevId);
          localStorage.setItem("nbox-previous-channel", prevId);
        }
        return channel.id;
      });
      localStorage.setItem("nbox-last-channel", channel.id);
      // Recent: most recent first, no duplicates, last 20
      setRecent((prev) => {
        const key = channelKey(channel);
        const next = [key, ...prev.filter((k) => k !== key)].slice(0, RECENT_MAX);
        saveStringArray(RECENT_KEY, next);
        return next;
      });
      if (firstSelect.current) {
        firstSelect.current = false;
      } else {
        setOverlay(channel);
        if (overlayTimer.current) clearTimeout(overlayTimer.current);
        overlayTimer.current = setTimeout(() => setOverlay(null), 2400);
      }
      if (scroll) {
        document
          .getElementById(`ch-${channel.id}`)
          ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    },
    []
  );

  const step = useCallback(
    (dir: 1 | -1) => {
      if (!current || channels.length === 0) return;
      const idx = channels.findIndex((c) => c.id === current.id);
      const next = channels[(idx + dir + channels.length) % channels.length];
      select(next, true);
    },
    [channels, current, select]
  );

  const jumpToTyped = useCallback(
    (digits: string) => {
      const num = parseInt(digits, 10);
      const found = channels.find((c) => c.number === num);
      if (found) {
        select(found, true);
        setTyped("");
      } else {
        setTypedError(true);
        setTimeout(() => {
          setTyped("");
          setTypedError(false);
        }, 1200);
      }
    },
    [channels, select]
  );


  const toggleFavorite = useCallback((channel: Channel) => {
    setFavorites((prev) => {
      const key = channelKey(channel);
      const next = prev.includes(key)
        ? prev.filter((k) => k !== key)
        : [key, ...prev];
      saveStringArray(FAVORITES_KEY, next);
      return next;
    });
  }, []);

  const previousChannel = useMemo(
    () => channels.find((c) => c.id === previousId) ?? null,
    [channels, previousId]
  );
  const canBack = !!previousChannel && previousChannel.id !== current?.id;

  const goBack = useCallback(() => {
    if (previousChannel && previousChannel.id !== current?.id) {
      select(previousChannel, true);
    }
  }, [previousChannel, current, select]);

  const showVolumeOverlay = useCallback(() => {
    setVolumeOverlay(true);
    if (volumeTimer.current) clearTimeout(volumeTimer.current);
    volumeTimer.current = setTimeout(() => setVolumeOverlay(false), 1400);
  }, []);

  const changeVolume = useCallback(
    (v: number) => {
      const clamped = Math.min(1, Math.max(0, Math.round(v * 100) / 100));
      setVolume(clamped);
      localStorage.setItem("nbox-volume", String(clamped));
      if (clamped > 0) setMuted(false);
      showVolumeOverlay();
    },
    [showVolumeOverlay]
  );

  const adjustVolume = useCallback(
    (delta: number) => {
      changeVolume((muted ? 0 : volume) + delta);
    },
    [changeVolume, muted, volume]
  );

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      // Unmuting always goes to full volume (Coder wants it loud)
      if (m) setVolume(1);
      return !m;
    });
    showVolumeOverlay();
  }, [showVolumeOverlay]);

  const handleMutedChange = useCallback(
    (m: boolean) => {
      // Unmute (muted -> sound) goes to full volume. But slider changes
      // also call this with m=false while already unmuted — those must
      // NOT reset the volume the user just set.
      if (!m && muted) setVolume(1);
      setMuted(m);
      showVolumeOverlay();
    },
    [showVolumeOverlay, muted]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      setTyped((prev) => {
        const next = (prev + digit).slice(0, 4);
        setTypedError(false);
        if (typedTimer.current) clearTimeout(typedTimer.current);
        typedTimer.current = setTimeout(() => jumpToTyped(next), 1600);
        return next;
      });
    },
    [jumpToTyped]
  );

  const requestFullscreen = useCallback(() => {
    setRemoteOpen(false);
    // Let the remote overlay close before entering fullscreen
    setTimeout(() => setFullscreenNonce((n) => n + 1), 50);
  }, []);

  // Remote-style keyboard control
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT";
      if (typing) {
        if (e.key === "Escape") target.blur();
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        handleDigit(e.key);
      } else if (e.key === "Enter" && typed) {
        if (typedTimer.current) clearTimeout(typedTimer.current);
        jumpToTyped(typed);
      } else if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "+") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowDown" || e.key === "PageDown" || e.key === "-") {
        e.preventDefault();
        step(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        adjustVolume(0.1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        adjustVolume(-0.1);
      } else if (e.key.toLowerCase() === "m") {
        toggleMute();
      } else if (e.key.toLowerCase() === "f") {
        requestFullscreen();
      } else if (e.key.toLowerCase() === "b" || e.key === "Backspace") {
        e.preventDefault();
        goBack();
      } else if (e.key === "Escape") {
        setRemoteOpen(false);
        setTyped("");
        setTypedError(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [typed, jumpToTyped, step, handleDigit, adjustVolume, toggleMute, requestFullscreen, goBack]);

  const onVolumeChange = changeVolume;

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-950 px-6 text-center text-white">
        <Tv className="h-12 w-12 text-red-500" />
        <p className="text-lg font-semibold">চ্যানেলের তালিকা আনা যাচ্ছে না</p>
        <p className="text-sm text-zinc-400">ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।</p>
        <button
          onClick={load}
          className="rounded-full bg-red-600 px-6 py-2.5 text-sm font-semibold hover:bg-red-500"
        >
          আবার চেষ্টা
        </button>
      </div>
    );
  }

  if (!data || !current) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-950 text-white">
        <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-red-600">
          <Tv className="h-9 w-9" />
        </span>
        <p className="text-xl font-bold">
          N<span className="text-red-500">Box</span> TV
        </p>
        <p className="flex items-center gap-2 text-sm text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" /> সব চ্যানেল সাজানো হচ্ছে…
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-white">
      {/* header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center gap-3 px-4 py-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-600">
            <Tv className="h-6 w-6" />
          </span>
          <div className="leading-tight">
            <p className="text-lg font-extrabold tracking-tight">
              N<span className="text-red-500">Box</span> TV
            </p>
            <p className="text-[11px] text-zinc-400">
              {data.total}টি চ্যানেল · বাংলা + Indian + আন্তর্জাতিক
            </p>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden items-center gap-1.5 rounded-full bg-red-600/15 px-3 py-1 text-xs font-semibold text-red-400 sm:flex">
              <Radio className="h-3.5 w-3.5" /> LIVE
            </span>
            <span className="text-sm font-medium text-zinc-300">{clock}</span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-0 pb-24 lg:px-4 lg:pb-10">
        {/* category tabs + search */}
        <div className="flex flex-col gap-3 px-4 py-3 lg:px-0">
          <div className="flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {(
              [
                CATEGORIES[0],
                { key: "Favorites" as View, label: "প্রিয়" },
                { key: "Recent" as View, label: "সাম্প্রতিক" },
                ...CATEGORIES.slice(1),
              ] as { key: View; label: string }[]
            ).map((cat) => {
              const count =
                cat.key === "All"
                  ? data.total
                  : cat.key === "Favorites"
                    ? favoriteChannels.length
                    : cat.key === "Recent"
                      ? recentChannels.length
                      : data.counts[cat.key] || 0;
              const active = category === cat.key;
              return (
                <button
                  key={cat.key}
                  onClick={() => setCategory(cat.key)}
                  className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition ${
                    active
                      ? "bg-red-600 text-white"
                      : "bg-white/5 text-zinc-300 hover:bg-white/10"
                  }`}
                >
                  {cat.label}
                  <span
                    className={`ml-1.5 text-xs ${active ? "text-white/80" : "text-zinc-500"}`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
          <label className="relative block w-full max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="চ্যানেল খুঁজুন — নাম বা নম্বর লিখুন…"
              className="w-full rounded-full border border-white/10 bg-white/5 py-2.5 pl-10 pr-4 text-sm outline-none placeholder:text-zinc-500 focus:border-red-500"
            />
          </label>
          <button
            onClick={() => setOnlyWorking((v) => !v)}
            aria-pressed={onlyWorking}
            className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium transition ${
              onlyWorking
                ? "bg-emerald-600 text-white"
                : "bg-white/5 text-zinc-300 hover:bg-white/10"
            }`}
            title="যে চ্যানেলগুলো এই ডিভাইসে চলেনি, সেগুলো লুকিয়ে রাখুন"
          >
            <span
              className={`h-2 w-2 rounded-full ${onlyWorking ? "bg-white" : "bg-zinc-500"}`}
            />
            শুধু চলছে এমন চ্যানেল
          </button>
          <button
            onClick={() => setRemoteOpen(true)}
            className="flex shrink-0 items-center gap-2 rounded-full bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-500"
            title="Set-top box রিমোট"
          >
            <Tv className="h-4 w-4" /> রিমোট
          </button>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
          {/* player column */}
          <section className="lg:sticky lg:top-[132px] lg:self-start">
            <div className="relative">
              <Player
                channel={current}
                volume={volume}
                muted={muted}
                onVolumeChange={onVolumeChange}
                onMutedChange={handleMutedChange}
                onNext={() => step(1)}
                onPrev={() => step(-1)}
                isFavorite={favoriteSet.has(channelKey(current))}
                onToggleFavorite={() => toggleFavorite(current)}
                canBack={canBack}
                onBack={goBack}
                onOpenRemote={() => setRemoteOpen(true)}
                playPauseNonce={playPauseNonce}
                fullscreenNonce={fullscreenNonce}
                onChannelFailed={markFailed}
                onChannelPlaying={markPlaying}
              />
              {/* set-top-box channel-change overlay */}
              {overlay && (
                <div className="pointer-events-none absolute left-4 top-4 rounded-2xl bg-black/70 px-5 py-3 backdrop-blur">
                  <p className="text-4xl font-extrabold leading-none text-white">
                    {overlay.number}
                  </p>
                  <p className="mt-1 text-sm font-medium text-zinc-200">
                    {overlay.name}
                  </p>
                </div>
              )}
              {/* volume overlay */}
              {volumeOverlay && (
                <div className="pointer-events-none absolute bottom-20 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full bg-black/75 px-5 py-2.5 backdrop-blur">
                  {muted || volume === 0 ? (
                    <VolumeX className="h-5 w-5 text-red-400" />
                  ) : (
                    <Volume2 className="h-5 w-5 text-white" />
                  )}
                  <span className="h-1.5 w-28 overflow-hidden rounded-full bg-white/20">
                    <span
                      className="block h-full rounded-full bg-red-500 transition-all"
                      style={{ width: `${muted ? 0 : Math.round(volume * 100)}%` }}
                    />
                  </span>
                  <span className="text-sm font-bold">
                    {muted ? 0 : Math.round(volume * 100)}%
                  </span>
                </div>
              )}
              {/* typed number overlay */}
              {typed && (
                <div
                  className={`pointer-events-none absolute right-4 top-14 rounded-2xl px-5 py-3 backdrop-blur ${
                    typedError ? "bg-red-900/80" : "bg-black/70"
                  }`}
                >
                  <p className="text-4xl font-extrabold leading-none">{typed}</p>
                  {typedError && (
                    <p className="mt-1 text-xs text-red-200">এই নম্বরে চ্যানেল নেই</p>
                  )}
                </div>
              )}
            </div>
            <div className="px-4 pt-3 lg:px-0">
              <h1 className="text-xl font-bold">
                <span className="mr-2 rounded-md bg-red-600 px-2 py-0.5 text-sm font-bold align-middle">
                  {current.number}
                </span>
                {current.name}
              </h1>
              <p className="mt-1 text-sm text-zinc-400">
                {CATEGORY_LABEL[current.category]}
                {current.country ? ` · ${current.country}` : ""}
                {current.streamType === "youtube"
                  ? " · অফিসিয়াল YouTube Live"
                  : `${current.quality ? ` · ${current.quality}` : ""} · Quality “Best” মানে এই চ্যানেলের সবচেয়ে ভালো resolution`}
              </p>
              <p className="mt-2 hidden text-xs text-zinc-500 lg:block">
                Remote-এর মতো: ↑ ↓ চ্যানেল, ← → শব্দ, নম্বর টিপে সরাসরি
                চ্যানেল, M শব্দ বন্ধ/চালু, F পুরো পর্দা, B আগের চ্যানেল
              </p>
            </div>
          </section>

          {/* channel list */}
          <section className="px-4 lg:max-h-[calc(100vh-150px)] lg:overflow-y-auto lg:px-0 lg:pr-1">
            <p className="pb-2 text-xs text-zinc-500">
              {Math.min(visible, filtered.length)} / {filtered.length}টি
              চ্যানেল দেখানো হচ্ছে
              {hasMore ? " · নিচে স্ক্রল করলেই আরও আসবে" : ""}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
              {filtered.slice(0, visible).map((channel) => {
                const active = channel.id === current.id;
                const isOffline = !!offline[channel.name] && !active && channel.streamType !== "youtube";
                const isFav = favoriteSet.has(channelKey(channel));
                return (
                  <div
                    key={channel.id}
                    id={`ch-${channel.id}`}
                    className={`flex items-center gap-1 rounded-xl border p-2.5 transition [content-visibility:auto] [contain-intrinsic-size:auto_64px] ${
                      active
                        ? "border-red-500 bg-red-600/15"
                        : "border-white/5 bg-white/[0.03] hover:bg-white/[0.07]"
                    } ${isOffline ? "opacity-50" : ""}`}
                  >
                    <button
                      onClick={() => select(channel)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                    <span
                      className={`w-11 shrink-0 text-center text-sm font-extrabold ${
                        active ? "text-red-400" : "text-zinc-400"
                      }`}
                    >
                      {channel.number}
                    </span>
                    <ChannelLogo channel={channel} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">
                        {channel.name}
                      </span>
                      <span className="block truncate text-xs text-zinc-500">
                        {CATEGORY_LABEL[channel.category]}
                        {channel.country ? ` · ${channel.country}` : ""}
                      </span>
                    </span>
                    {isOffline && (
                      <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300">
                        চলছে না
                      </span>
                    )}
                    {channel.streamType === "youtube" ? (
                      <span className="shrink-0 rounded bg-red-600/20 px-1.5 py-0.5 text-[11px] font-semibold text-red-300">
                        YouTube
                      </span>
                    ) : (
                      channel.quality && (
                        <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold text-zinc-300">
                          {channel.quality}
                        </span>
                      )
                    )}
                    {active && (
                      <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-500" />
                    )}
                    </button>
                    <button
                      onClick={() => toggleFavorite(channel)}
                      aria-label={isFav ? `${channel.name} প্রিয় থেকে সরান` : `${channel.name} প্রিয়তে যোগ করুন`}
                      aria-pressed={isFav}
                      title={isFav ? "প্রিয় থেকে সরান" : "প্রিয়তে যোগ করুন"}
                      className={`shrink-0 rounded-full p-2 transition hover:bg-white/10 ${isFav ? "text-red-500" : "text-zinc-500 hover:text-red-400"}`}
                    >
                      <Heart className="h-[18px] w-[18px]" fill={isFav ? "currentColor" : "none"} />
                    </button>
                  </div>
                );
              })}
            </div>
            {filtered.length === 0 && (
              <div className="py-10 text-center text-sm text-zinc-500">
                {category === "Favorites" && !search ? (
                  <>
                    <Heart className="mx-auto mb-3 h-8 w-8 text-zinc-600" />
                    <p className="font-medium text-zinc-400">এখনো কোনো প্রিয় চ্যানেল নেই</p>
                    <p className="mt-1">
                      যেকোনো চ্যানেলের পাশের ♥ button-এ চাপ দিলেই সেটা এখানে
                      জমা হবে, পরে এক চাপেই খুঁজে পাবেন।
                    </p>
                  </>
                ) : category === "Recent" && !search ? (
                  <>
                    <Clock className="mx-auto mb-3 h-8 w-8 text-zinc-600" />
                    <p className="font-medium text-zinc-400">এখনো কিছু দেখা হয়নি</p>
                    <p className="mt-1">
                      চ্যানেল দেখা শুরু করলেই শেষ দেখা ২০টা চ্যানেল এখানে
                      নিজে থেকে জমা হবে।
                    </p>
                  </>
                ) : (
                  <p>কোনো চ্যানেল পাওয়া যায়নি। অন্য নাম লিখে দেখুন।</p>
                )}
              </div>
            )}
            {hasMore && (
              <div
                ref={sentinelRef}
                className="flex items-center justify-center gap-2 py-5 text-sm text-zinc-500"
              >
                <Loader2 className="h-4 w-4 animate-spin" /> আরও চ্যানেল
                আসছে…
              </div>
            )}
          </section>
        </div>

        <footer className="px-4 pt-8 text-center text-xs leading-relaxed text-zinc-600 lg:px-0">
          চ্যানেলগুলো publicly available free stream (iptv-org) আর বড়
          বাংলা/Indian চ্যানেলের অফিসিয়াল YouTube Live থেকে আসে — কোনো
          paid/premium চ্যানেল এখানে নেই। কোনো stream বন্ধ থাকলে, এলাকাভেদে
          না চললে, বা YouTube চ্যানেলটি ওই মুহূর্তে live না থাকলে সেটি আমাদের
          হাতে নেই; resolution নির্ভর করে প্রতিটি চ্যানেলের নিজের source-এর ওপর।
        </footer>
      </main>
      {/* mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-zinc-950/95 backdrop-blur lg:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5">
          {[
            { label: "সব", icon: Home, active: category === "All", action: () => setCategory("All") },
            { label: "প্রিয়", icon: Heart, active: category === "Favorites", action: () => setCategory("Favorites") },
            { label: "সাম্প্রতিক", icon: Clock, active: category === "Recent", action: () => setCategory("Recent") },
            {
              label: "খুঁজুন",
              icon: Search,
              active: false,
              action: () => {
                searchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                setTimeout(() => searchRef.current?.focus(), 350);
              },
            },
            { label: "রিমোট", icon: Tv, active: remoteOpen, action: () => setRemoteOpen(true) },
          ].map((item) => (
            <button
              key={item.label}
              onClick={item.action}
              aria-pressed={item.active}
              className={`flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium ${
                item.active ? "text-red-500" : "text-zinc-400"
              }`}
            >
              <item.icon className="h-5 w-5" fill={item.label === "প্রিয়" && item.active ? "currentColor" : "none"} />
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      {/* on-screen set-top-box remote */}
      {remoteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
          onClick={() => setRemoteOpen(false)}
          role="dialog"
          aria-label="রিমোট"
        >
          <div
            className="max-h-[92vh] w-full max-w-[320px] overflow-y-auto rounded-[2rem] border border-white/10 bg-zinc-900 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <p className="flex items-center gap-2 font-bold">
                <Tv className="h-5 w-5 text-red-500" /> রিমোট
              </p>
              <button
                onClick={() => setRemoteOpen(false)}
                aria-label="রিমোট বন্ধ করুন"
                className="rounded-full bg-white/10 p-2 hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 rounded-2xl bg-black/50 px-4 py-3 text-center">
              <p className="text-2xl font-extrabold leading-none">
                {typed || current.number}
              </p>
              <p className="mt-1 truncate text-xs text-zinc-400">
                {typed ? "নম্বর লিখছেন… যান চাপুন বা একটু অপেক্ষা করুন" : current.name}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                <button
                  key={d}
                  onClick={() => handleDigit(d)}
                  className="rounded-2xl bg-white/[0.07] py-3 text-lg font-bold hover:bg-white/15 active:bg-red-600"
                >
                  {d}
                </button>
              ))}
              <button
                onClick={goBack}
                disabled={!canBack}
                className="flex flex-col items-center justify-center rounded-2xl bg-white/[0.07] py-2 text-xs font-semibold hover:bg-white/15 disabled:opacity-30"
                title="আগের চ্যানেলে ফিরুন"
              >
                <Undo2 className="h-5 w-5" /> ফিরুন
              </button>
              <button
                onClick={() => handleDigit("0")}
                className="rounded-2xl bg-white/[0.07] py-3 text-lg font-bold hover:bg-white/15 active:bg-red-600"
              >
                0
              </button>
              <button
                onClick={() => {
                  if (typed) {
                    if (typedTimer.current) clearTimeout(typedTimer.current);
                    jumpToTyped(typed);
                  }
                }}
                disabled={!typed}
                className="rounded-2xl bg-red-600 py-3 text-sm font-bold hover:bg-red-500 disabled:opacity-30"
              >
                যান
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-2xl bg-white/[0.05] p-2">
                <p className="pb-1 text-center text-[11px] font-semibold text-zinc-400">চ্যানেল</p>
                <div className="flex gap-2">
                  <button onClick={() => step(-1)} aria-label="আগের চ্যানেল (CH -)" className="flex flex-1 items-center justify-center rounded-xl bg-white/10 py-2.5 hover:bg-white/20">
                    <ChevronDown className="h-5 w-5" />
                  </button>
                  <button onClick={() => step(1)} aria-label="পরের চ্যানেল (CH +)" className="flex flex-1 items-center justify-center rounded-xl bg-white/10 py-2.5 hover:bg-white/20">
                    <ChevronUp className="h-5 w-5" />
                  </button>
                </div>
              </div>
              <div className="rounded-2xl bg-white/[0.05] p-2">
                <p className="pb-1 text-center text-[11px] font-semibold text-zinc-400">
                  শব্দ {muted ? "বন্ধ" : `${Math.round(volume * 100)}%`}
                </p>
                <div className="flex gap-2">
                  <button onClick={() => adjustVolume(-0.1)} aria-label="শব্দ কমান (VOL -)" className="flex flex-1 items-center justify-center rounded-xl bg-white/10 py-2.5 hover:bg-white/20">
                    <ChevronDown className="h-5 w-5" />
                  </button>
                  <button onClick={() => adjustVolume(0.1)} aria-label="শব্দ বাড়ান (VOL +)" className="flex flex-1 items-center justify-center rounded-xl bg-white/10 py-2.5 hover:bg-white/20">
                    <ChevronUp className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-4 gap-2">
              <button
                onClick={toggleMute}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15"
              >
                {muted ? <VolumeX className="h-5 w-5 text-red-400" /> : <Volume2 className="h-5 w-5" />}
                {muted ? "শব্দ চালু" : "শব্দ বন্ধ"}
              </button>
              <button
                onClick={() => toggleFavorite(current)}
                aria-pressed={favoriteSet.has(channelKey(current))}
                className={`flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15 ${favoriteSet.has(channelKey(current)) ? "text-red-500" : ""}`}
              >
                <Heart className="h-5 w-5" fill={favoriteSet.has(channelKey(current)) ? "currentColor" : "none"} />
                প্রিয়
              </button>
              <button
                onClick={() => setPlayPauseNonce((n) => n + 1)}
                disabled={current.streamType === "youtube"}
                title={current.streamType === "youtube" ? "YouTube চ্যানেলে player-এর ভেতর থেকেই বন্ধ/চালু করুন" : "বন্ধ / চালু"}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15 disabled:opacity-30"
              >
                <span className="flex"><Play className="h-5 w-5" /><Pause className="h-5 w-5" /></span>
                বন্ধ/চালু
              </button>
              <button
                onClick={requestFullscreen}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15"
              >
                <Maximize className="h-5 w-5" />
                পুরো পর্দা
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
