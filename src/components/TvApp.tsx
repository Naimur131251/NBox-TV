"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Heart,
  Home,
  LayoutGrid,
  ListVideo,
  Loader2,
  Maximize,
  Menu,
  MonitorPlay,
  Moon,
  Power,
  Radio,
  Search,
  Tv,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import Player, { type AspectMode, type QualityMode } from "./Player";
import { useLang } from "@/lib/i18n";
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

/**
 * Last/previous channel persistence, TV-style: first-ever entry plays
 * Somoy TV; whatever channel was playing when the user leaves is the
 * channel that plays on the next entry.
 *
 * Saved as stable identity (name + category JSON), NOT channel.id —
 * ids are `${category}-${index}` and shift whenever the catalogue
 * order/count changes between visits, which would restore the wrong
 * channel. Legacy keys (plain id) are still read once for migration.
 */
const LAST_CHANNEL_KEY = "nbox-last-channel-v2";
const PREVIOUS_CHANNEL_KEY = "nbox-previous-channel-v2";
const LEGACY_LAST_CHANNEL_KEY = "nbox-last-channel";
const LEGACY_PREVIOUS_CHANNEL_KEY = "nbox-previous-channel";

function saveChannelRef(key: string, channel: Channel) {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ name: channel.name, category: channel.category }),
    );
  } catch {
    /* storage unavailable */
  }
}

/**
 * Resolve a saved channel reference against today's catalogue:
 * exact name+category first, then name only (category may have moved,
 * e.g. old "Indian" channels), then the legacy saved id.
 */
function resolveSavedChannel(
  channels: Channel[],
  key: string,
  legacyKey: string,
): Channel | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw) as {
        name?: unknown;
        category?: unknown;
      };
      if (typeof saved.name === "string" && saved.name) {
        const exact = channels.find(
          (c) => c.name === saved.name && c.category === saved.category,
        );
        if (exact) return exact;
        const byName = channels.find((c) => c.name === saved.name);
        if (byName) return byName;
      }
    }
    const legacyId = localStorage.getItem(legacyKey);
    if (legacyId) {
      const byLegacyId = channels.find((c) => c.id === legacyId);
      if (byLegacyId) return byLegacyId;
    }
  } catch {
    /* storage unavailable / corrupt value */
  }
  return null;
}

/**
 * A saved favorite/recent key matches a channel if the full key matches,
 * or just the name matches — so favorites saved under the old "Indian"
 * category still work now that those channels live in genre categories.
 */
const keyMatchesChannel = (key: string, c: Channel) =>
  key === channelKey(c) || key.slice(0, key.lastIndexOf("|")) === c.name;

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
        ([, at]) => typeof at === "number" && now - at < OFFLINE_TTL_MS,
      ),
    );
  } catch {
    return {};
  }
}

function ChannelLogo({ channel }: { channel: Channel }) {
  // State is keyed by logo URL so a reused tile never keeps the
  // previous channel's logo state.
  const [logoState, setLogoState] = useState<{
    logo: string | null;
    failed: boolean;
    loaded: boolean;
  }>({ logo: channel.logo, failed: false, loaded: false });
  const failed = logoState.logo === channel.logo && logoState.failed;
  const loaded = logoState.logo === channel.logo && logoState.loaded;
  const setFailed = (v: boolean) =>
    setLogoState({ logo: channel.logo, failed: v, loaded: false });
  const setLoaded = (v: boolean) =>
    setLogoState({ logo: channel.logo, failed: false, loaded: v });
  if (!channel.logo || failed) {
    return (
      <span className="flex h-10 w-14 shrink-0 items-center justify-center rounded-lg bg-white/10 text-base font-bold text-red-400">
        {channel.name.charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    // Letter tile shows until the logo really loads, so slow or
    // blank logo hosts never leave an empty box. Logos come from
    // hundreds of public hosts; plain img with fallback.
    <span className="relative flex h-10 w-14 shrink-0 items-center justify-center rounded-lg bg-white/10 text-base font-bold text-red-400">
      {!loaded && channel.name.charAt(0).toUpperCase()}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={channel.logo}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={(e) => {
          if (e.currentTarget.naturalWidth <= 1) setFailed(true);
          else setLoaded(true);
        }}
        onError={() => setFailed(true)}
        className={`absolute inset-0 h-full w-full rounded-lg bg-white/5 object-contain p-1 transition-opacity ${loaded ? "opacity-100" : "opacity-0"}`}
      />
    </span>
  );
}

/** Search ranking: exact name first, then name prefix, then number,
 *  then substring — so "NTV" finds NTV Bangladesh before FashionTV. */
function searchRank(c: Channel, q: string): number {
  const name = c.name.toLowerCase();
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (String(c.number) === q) return 2;
  if (name.includes(q)) return 3;
  if (String(c.number).includes(q)) return 4;
  return 5;
}

function matchesSearch(c: Channel, q: string): boolean {
  return (
    c.name.toLowerCase().includes(q) ||
    String(c.number).includes(q) ||
    c.category.toLowerCase().includes(q)
  );
}

export default function TvApp() {
  const { lang, setLang, t } = useLang();
  const [data, setData] = useState<ChannelsResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [category, setCategory] = useState<View>("All");
  const [search, setSearch] = useState("");
  const [pagination, setPagination] = useState({ key: "", count: PAGE_SIZE });
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(true);
  const [overlay, setOverlay] = useState<Channel | null>(null);
  const [typed, setTyped] = useState("");
  const [typedError, setTypedError] = useState(false);
  const [clock, setClock] = useState("");
  const [offline, setOffline] = useState<Record<string, number>>(() =>
    typeof window === "undefined" ? {} : loadOffline(),
  );
  const [onlyWorking, setOnlyWorking] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() =>
    typeof window === "undefined" ? [] : loadStringArray(FAVORITES_KEY),
  );
  const [recent, setRecent] = useState<string[]>(() =>
    typeof window === "undefined"
      ? []
      : loadStringArray(RECENT_KEY).slice(0, RECENT_MAX),
  );
  const [previousId, setPreviousId] = useState<string | null>(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [volumeOverlay, setVolumeOverlay] = useState(false);
  // Full TV state
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideView, setGuideView] = useState<View>("All");
  const [guideSearch, setGuideSearch] = useState("");
  const [guideVisible, setGuideVisible] = useState(PAGE_SIZE);
  const [guideFocus, setGuideFocus] = useState(0);
  const [listOpen, setListOpen] = useState(false);
  const [listFocus, setListFocus] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [standby, setStandby] = useState(false);
  const [aspect, setAspect] = useState<AspectMode>(() => {
    if (typeof window === "undefined") return "fit";
    const savedAspect = localStorage.getItem("nbox-aspect");
    return savedAspect === "fill" ||
      savedAspect === "stretch" ||
      savedAspect === "fit"
      ? savedAspect
      : "fit";
  });
  const [sleepMinutes, setSleepMinutes] = useState(() => {
    if (typeof window === "undefined") return 0;
    const savedSleep = Number(localStorage.getItem("nbox-sleep-minutes") || 0);
    return [0, 15, 30, 60].includes(savedSleep) ? savedSleep : 0;
  });
  const [sleepEndsAt, setSleepEndsAt] = useState<number | null>(() =>
    sleepMinutes ? Date.now() + sleepMinutes * 60 * 1000 : null,
  );
  const [quality, setQuality] = useState<QualityMode>("best");
  const [levels, setLevels] = useState<number[]>([]);
  const [liveResolution, setLiveResolution] = useState<string | null>(null);
  const tvWrapRef = useRef<HTMLDivElement>(null);
  const listTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listSectionRef = useRef<HTMLElement>(null);
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const typedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overlayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstSelect = useRef(true);
  const preMuteVolume = useRef(1);
  // The channel actually playing right now, for saving the previous
  // channel's stable identity when the user tunes away from it.
  const currentChannelRef = useRef<Channel | null>(null);

  const load = useCallback(() => {
    fetch("/api/channels")
      .then((r) => {
        if (!r.ok) throw new Error("bad response");
        return r.json() as Promise<ChannelsResponse>;
      })
      .then((json) => {
        setLoadError(false);
        setData(json);
        // Always start at full volume; a saved low slider value made
        // channels sound quieter after refresh.
        setVolume(1);
        // TV-style resume: the channel playing when the user left is
        // the channel that plays now (stable name+category identity,
        // legacy saved id migrated). Nothing saved yet (first-ever
        // entry): Somoy TV.
        const restored = resolveSavedChannel(
          json.channels,
          LAST_CHANNEL_KEY,
          LEGACY_LAST_CHANNEL_KEY,
        );
        const starter =
          json.channels.find((c) => c.name === "Somoy TV") ??
          json.channels.find((c) => c.name.startsWith("NTV")) ??
          json.channels[0];
        const initial = restored ?? starter ?? null;
        // Set once, after the catalogue is in — no flash of a wrong
        // channel before the restored one.
        setCurrentId(initial?.id ?? null);
        currentChannelRef.current = initial;
        if (initial) {
          // Persist immediately: first visit records Somoy TV as the
          // last channel, and a legacy-id restore migrates to the
          // stable identity.
          saveChannelRef(LAST_CHANNEL_KEY, initial);
          try {
            localStorage.setItem(LEGACY_LAST_CHANNEL_KEY, initial.id);
          } catch {
            /* storage unavailable */
          }
        }
        const previous = resolveSavedChannel(
          json.channels,
          PREVIOUS_CHANNEL_KEY,
          LEGACY_PREVIOUS_CHANNEL_KEY,
        );
        if (previous && previous.id !== initial?.id) {
          setPreviousId(previous.id);
          saveChannelRef(PREVIOUS_CHANNEL_KEY, previous);
        }
      })
      .catch(() => setLoadError(true));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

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
        new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-US", {
          timeZone: "Asia/Dhaka",
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        }).format(new Date()),
      );
    tick();
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, [lang]);

  const channels = useMemo(() => data?.channels ?? [], [data]);
  const current = useMemo(
    () => channels.find((c) => c.id === currentId) ?? channels[0] ?? null,
    [channels, currentId],
  );

  const isFavoriteChannel = useCallback(
    (c: Channel) => favorites.some((k) => keyMatchesChannel(k, c)),
    [favorites],
  );
  const favoriteChannels = useMemo(
    () => channels.filter((c) => isFavoriteChannel(c)),
    [channels, isFavoriteChannel],
  );
  const recentChannels = useMemo(() => {
    const byKey = new Map(channels.map((c) => [channelKey(c), c]));
    const byName = new Map(channels.map((c) => [c.name, c]));
    const seen = new Set<string>();
    return recent
      .map((k) => byKey.get(k) ?? byName.get(k.slice(0, k.lastIndexOf("|"))))
      .filter((c): c is Channel => {
        if (!c || seen.has(c.id)) return false;
        seen.add(c.id);
        return true;
      });
  }, [channels, recent]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Searching looks across ALL categories, whatever tab is active.
    if (q) {
      return channels
        .filter(
          (c) =>
            matchesSearch(c, q) &&
            !(onlyWorking && offline[c.name] && c.streamType !== "youtube"),
        )
        .sort(
          (a, b) => searchRank(a, q) - searchRank(b, q) || a.number - b.number,
        );
    }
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
      if (onlyWorking && offline[c.name] && c.streamType !== "youtube")
        return false;
      return true;
    });
  }, [
    channels,
    favoriteChannels,
    recentChannels,
    category,
    search,
    onlyWorking,
    offline,
  ]);

  const paginationKey = JSON.stringify([category, search, onlyWorking]);
  const visible =
    pagination.key === paginationKey ? pagination.count : PAGE_SIZE;

  // Infinite scroll: load the next batch automatically as the user
  // scrolls, so every channel in the category/search is reachable.
  const hasMore = visible < filtered.length;
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setPagination((prev) => ({
            key: paginationKey,
            count:
              (prev.key === paginationKey ? prev.count : PAGE_SIZE) + PAGE_SIZE,
          }));
        }
      },
      { rootMargin: "600px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, visible, filtered.length, paginationKey]);

  const select = useCallback((channel: Channel, scroll = false) => {
    // Every tune path (list, Guide, search, remote, CH +/-, number
    // jump, Back) goes through here, so the last/previous channel is
    // saved immediately on every change — leaving the app at any
    // moment resumes exactly this channel next time, TV-style.
    const prev = currentChannelRef.current;
    if (prev && prev.id !== channel.id) {
      setPreviousId(prev.id);
      saveChannelRef(PREVIOUS_CHANNEL_KEY, prev);
      try {
        localStorage.setItem(LEGACY_PREVIOUS_CHANNEL_KEY, prev.id);
      } catch {
        /* storage unavailable */
      }
    }
    currentChannelRef.current = channel;
    setCurrentId(channel.id);
    saveChannelRef(LAST_CHANNEL_KEY, channel);
    try {
      localStorage.setItem(LEGACY_LAST_CHANNEL_KEY, channel.id);
    } catch {
      /* storage unavailable */
    }
    // Quality always returns to Best on a new channel; stall
    // fallback to Auto (in Player) is per-channel only.
    setQuality("best");
    setLevels([]);
    setLiveResolution(null);
    // Recent: most recent first, no duplicates, last 20
    setRecent((prev) => {
      const key = channelKey(channel);
      const next = [key, ...prev.filter((k) => k !== key)].slice(0, RECENT_MAX);
      saveStringArray(RECENT_KEY, next);
      return next;
    });
    firstSelect.current = false;
    // Choosing a channel clears the search text in both boxes, so
    // the old query does not linger after picking a result.
    setSearch("");
    setGuideSearch("");
    setOverlay(channel);
    if (overlayTimer.current) clearTimeout(overlayTimer.current);
    overlayTimer.current = setTimeout(() => setOverlay(null), 4000);
    if (scroll) {
      document
        .getElementById(`ch-${channel.id}`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, []);

  const step = useCallback(
    (dir: 1 | -1) => {
      if (!current || channels.length === 0) return;
      const idx = channels.findIndex((c) => c.id === current.id);
      // CH +/- and "Next channel" skip channels already marked
      // offline on this device, so dead channels are not hit twice
      // in a row. If everything is marked, fall back to plain step.
      let next = channels[(idx + dir + channels.length) % channels.length];
      for (let hop = 1; hop <= channels.length; hop++) {
        const candidate =
          channels[(idx + dir * hop + channels.length * hop) % channels.length];
        if (
          candidate.id !== current.id &&
          (!offline[candidate.name] || candidate.streamType === "youtube")
        ) {
          next = candidate;
          break;
        }
      }
      select(next, true);
    },
    [channels, current, offline, select],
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
    [channels, select],
  );

  const toggleFavorite = useCallback((channel: Channel) => {
    setFavorites((prev) => {
      const key = channelKey(channel);
      const next = prev.some((k) => keyMatchesChannel(k, channel))
        ? prev.filter((k) => !keyMatchesChannel(k, channel))
        : [key, ...prev];
      saveStringArray(FAVORITES_KEY, next);
      return next;
    });
  }, []);

  const previousChannel = useMemo(
    () => channels.find((c) => c.id === previousId) ?? null,
    [channels, previousId],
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
      if (clamped > 0) preMuteVolume.current = clamped;
      localStorage.setItem("nbox-volume", String(clamped));
      if (clamped > 0) setMuted(false);
      showVolumeOverlay();
    },
    [showVolumeOverlay],
  );

  const adjustVolume = useCallback(
    (delta: number) => {
      // VOL + while muted brings sound back at the previous level.
      if (muted && delta > 0) {
        setMuted(false);
        changeVolume(preMuteVolume.current);
        return;
      }
      changeVolume((muted ? 0 : volume) + delta);
    },
    [changeVolume, muted, volume],
  );

  const toggleMute = useCallback(() => {
    if (muted) {
      // Unmute restores the level from before muting. It starts at
      // full volume on load, so a first unmute is still full.
      setVolume(preMuteVolume.current > 0 ? preMuteVolume.current : 1);
      setMuted(false);
    } else {
      if (volume > 0) preMuteVolume.current = volume;
      setMuted(true);
    }
    showVolumeOverlay();
  }, [showVolumeOverlay, muted, volume]);

  const handleMutedChange = useCallback(
    (m: boolean) => {
      if (m) {
        if (volume > 0) preMuteVolume.current = volume;
      } else if (muted) {
        // Unmute restores the previous level (full on first unmute,
        // since volume starts at 100%). Slider changes while already
        // unmuted must NOT reset the volume the user just set.
        setVolume(preMuteVolume.current > 0 ? preMuteVolume.current : 1);
      }
      setMuted(m);
      showVolumeOverlay();
    },
    [showVolumeOverlay, muted, volume],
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
    [jumpToTyped],
  );

  const toggleTvFullscreen = useCallback(() => {
    const el = tvWrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    el.requestFullscreen()
      .then(() => {
        // TV Mode: landscape on phones where allowed (iOS may refuse)
        const orient = screen.orientation as ScreenOrientation & {
          lock?: (o: string) => Promise<void>;
        };
        orient.lock?.("landscape").catch(() => {});
      })
      .catch(() => {});
  }, []);
  const requestFullscreen = useCallback(() => {
    setRemoteOpen(false);
    setMenuOpen(false);
    setTimeout(toggleTvFullscreen, 50);
  }, [toggleTvFullscreen]);

  const showBanner = useCallback(() => {
    if (!current) return;
    setOverlay(current);
    if (overlayTimer.current) clearTimeout(overlayTimer.current);
    overlayTimer.current = setTimeout(() => setOverlay(null), 4000);
  }, [current]);

  const powerOff = useCallback(() => {
    setGuideOpen(false);
    setListOpen(false);
    setMenuOpen(false);
    setRemoteOpen(false);
    setStandby(true);
  }, []);
  const wake = useCallback(() => setStandby(false), []);

  // Sleep timer: expiry -> standby, like a real TV
  useEffect(() => {
    if (!sleepMinutes) return;
    const id = setTimeout(() => setStandby(true), sleepMinutes * 60 * 1000);
    return () => clearTimeout(id);
  }, [sleepMinutes]);

  const chooseAspect = useCallback((a: AspectMode) => {
    setAspect(a);
    try {
      localStorage.setItem("nbox-aspect", a);
    } catch {
      /* ignore */
    }
  }, []);
  const chooseSleep = useCallback((m: number) => {
    setSleepMinutes(m);
    setSleepEndsAt(m ? Date.now() + m * 60 * 1000 : null);
    try {
      localStorage.setItem("nbox-sleep-minutes", String(m));
    } catch {
      /* ignore */
    }
  }, []);

  // TV Guide channels (per category, batched rendering)
  const guideChannels = useMemo(() => {
    const q = guideSearch.trim().toLowerCase();
    // Searching looks across ALL categories, whatever tab is active.
    if (q) {
      return channels
        .filter((c) => matchesSearch(c, q))
        .sort(
          (a, b) => searchRank(a, q) - searchRank(b, q) || a.number - b.number,
        );
    }
    const base =
      guideView === "Favorites"
        ? favoriteChannels
        : guideView === "Recent"
          ? recentChannels
          : channels;
    return base.filter((c) => {
      if (
        guideView !== "All" &&
        guideView !== "Favorites" &&
        guideView !== "Recent" &&
        c.category !== guideView
      )
        return false;
      return true;
    });
  }, [channels, favoriteChannels, recentChannels, guideView, guideSearch]);

  // One search text for both boxes (main + guide), always in sync.
  // Typing shows live results: on desktop the Guide opens filtered,
  // on mobile the list below filters as you type.
  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
    setGuideSearch(value);
    setGuideFocus(0);
    setGuideVisible(PAGE_SIZE);
    if (value.trim()) {
      setCategory("All");
      setGuideView("All");
      if (window.innerWidth >= 1024) {
        setListOpen(false);
        setMenuOpen(false);
        setRemoteOpen(false);
        setGuideOpen(true);
      }
    }
  }, []);

  const chooseCategory = useCallback((key: View) => {
    setCategory(key);
    setGuideView(key);
    setSearch("");
    setGuideSearch("");
    setGuideFocus(0);
    setGuideVisible(PAGE_SIZE);
  }, []);

  const openGuide = useCallback(() => {
    setGuideView(category);
    setSearch("");
    setGuideSearch("");
    setGuideVisible(PAGE_SIZE);
    setListOpen(false);
    setMenuOpen(false);
    setRemoteOpen(false);
    setGuideOpen(true);
  }, [category]);

  const focusGuide = useCallback(
    (index: number) => {
      const next = Math.max(0, Math.min(guideChannels.length - 1, index));
      setGuideFocus(next);
      if (next >= guideVisible) setGuideVisible(next + PAGE_SIZE);
    },
    [guideChannels.length, guideVisible],
  );

  // Quick OK list: channels of the current channel's category
  const listChannels = useMemo(
    () =>
      current ? channels.filter((c) => c.category === current.category) : [],
    [channels, current],
  );
  const pokeListTimer = useCallback(() => {
    if (listTimer.current) clearTimeout(listTimer.current);
    listTimer.current = setTimeout(() => setListOpen(false), 8000);
  }, []);
  const openList = useCallback(() => {
    if (!current) return;
    const idx = listChannels.findIndex((c) => c.id === current.id);
    setListFocus(idx >= 0 ? idx : 0);
    setGuideOpen(false);
    setMenuOpen(false);
    setRemoteOpen(false);
    setListOpen(true);
    pokeListTimer();
  }, [current, listChannels, pokeListTimer]);

  // Remote-style keyboard control (Full TV)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Standby: any key wakes the TV
      if (standby) {
        e.preventDefault();
        wake();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      const typing =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable;
      // A focused <select> (quality dropdown) keeps its native
      // arrow/Enter/Space behavior, but letter shortcuts (G, M, F…)
      // still work — case-insensitive, so Shift+G opens the Guide.
      if (
        target.tagName === "SELECT" &&
        [
          "ArrowUp",
          "ArrowDown",
          "ArrowLeft",
          "ArrowRight",
          "Enter",
          " ",
        ].includes(e.key)
      ) {
        return;
      }
      if (typing) {
        if (e.key === "Escape") {
          setGuideOpen(false);
          setListOpen(false);
          setMenuOpen(false);
          setRemoteOpen(false);
          target.blur();
        }
        return;
      }
      const key = e.key.toLowerCase();
      // TV Guide navigation
      if (guideOpen) {
        if (e.key === "Escape" || key === "g") setGuideOpen(false);
        else if (e.key === "ArrowRight") {
          e.preventDefault();
          focusGuide(guideFocus + 1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          focusGuide(guideFocus - 1);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          focusGuide(guideFocus + 3);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          focusGuide(guideFocus - 3);
        } else if (e.key === "Enter") {
          const ch = guideChannels[guideFocus];
          if (ch) {
            select(ch, true);
            setGuideOpen(false);
          }
        }
        return;
      }
      // Quick OK list navigation
      if (listOpen) {
        pokeListTimer();
        if (e.key === "Escape") setListOpen(false);
        else if (e.key === "ArrowDown") {
          e.preventDefault();
          setListFocus((f) => Math.min(listChannels.length - 1, f + 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setListFocus((f) => Math.max(0, f - 1));
        } else if (e.key === "Enter") {
          const ch = listChannels[listFocus];
          if (ch) {
            select(ch, true);
            setListOpen(false);
          }
        }
        return;
      }
      if (menuOpen && e.key === "Escape") {
        setMenuOpen(false);
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        handleDigit(e.key);
      } else if (e.key === "Enter" && typed) {
        if (typedTimer.current) clearTimeout(typedTimer.current);
        jumpToTyped(typed);
      } else if (e.key === "Enter") {
        openList(); // OK button
      } else if (e.key === " " || key === "k") {
        e.preventDefault(); // live TV: no pause, just show the banner
        showBanner();
      } else if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "+") {
        e.preventDefault();
        step(1);
      } else if (
        e.key === "ArrowDown" ||
        e.key === "PageDown" ||
        e.key === "-"
      ) {
        e.preventDefault();
        step(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        adjustVolume(0.1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        adjustVolume(-0.1);
      } else if (key === "m") {
        toggleMute();
      } else if (key === "f") {
        requestFullscreen();
      } else if (key === "g") {
        openGuide();
      } else if (key === "i") {
        showBanner();
      } else if (key === "p") {
        powerOff();
      } else if (key === "b" || e.key === "Backspace") {
        e.preventDefault();
        goBack();
      } else if (e.key === "Escape") {
        setRemoteOpen(false);
        setMenuOpen(false);
        setTyped("");
        setTypedError(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    standby,
    wake,
    guideOpen,
    guideChannels,
    guideFocus,
    focusGuide,
    listOpen,
    listChannels,
    listFocus,
    pokeListTimer,
    menuOpen,
    typed,
    jumpToTyped,
    step,
    handleDigit,
    adjustVolume,
    toggleMute,
    requestFullscreen,
    goBack,
    openGuide,
    openList,
    showBanner,
    powerOff,
    select,
  ]);

  // Keep guide/list focus visible + guide batch ahead of focus
  useEffect(() => {
    if (guideOpen) {
      document
        .getElementById(`guide-${guideFocus}`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [guideOpen, guideFocus, guideVisible]);
  useEffect(() => {
    if (listOpen)
      document
        .getElementById(`oklist-${listFocus}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [listOpen, listFocus]);

  const onVolumeChange = changeVolume;

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-950 px-6 text-center text-white">
        <Tv className="h-12 w-12 text-red-500" />
        <p className="text-lg font-semibold">
          {t("Could not load the channel list")}
        </p>
        <p className="text-sm text-zinc-400">
          {t("Check your internet connection and try again.")}
        </p>
        <button
          onClick={() => {
            setLoadError(false);
            load();
          }}
          className="rounded-full bg-red-600 px-6 py-2.5 text-sm font-semibold hover:bg-red-500"
        >
          {t("Retry")}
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
          <Loader2 className="h-4 w-4 animate-spin" />{" "}
          {t("Loading all channels…")}
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-white">
      {/* header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center gap-2.5 px-3 py-2 lg:gap-3 lg:px-4 lg:py-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-600 lg:h-10 lg:w-10">
            <Tv className="h-5 w-5 lg:h-6 lg:w-6" />
          </span>
          <div className="leading-tight">
            <p className="whitespace-nowrap text-base font-extrabold tracking-tight lg:text-lg">
              N<span className="text-red-500">Box</span> TV
            </p>
            <p className="hidden text-[11px] text-zinc-400 lg:block">
              {data.total} {t("channels")} · {t("Bangla + International")}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2 lg:gap-3">
            {/* language toggle: Bangla (default) / English */}
            <span className="flex shrink-0 items-center rounded-full bg-white/5 p-1 text-xs font-bold">
              <button
                onClick={() => setLang("bn")}
                aria-pressed={lang === "bn"}
                className={`rounded-full px-2.5 py-1 transition ${lang === "bn" ? "bg-red-600 text-white" : "text-zinc-400 hover:text-white"}`}
              >
                বাংলা
              </button>
              <button
                onClick={() => setLang("en")}
                aria-pressed={lang === "en"}
                className={`rounded-full px-2.5 py-1 transition ${lang === "en" ? "bg-red-600 text-white" : "text-zinc-400 hover:text-white"}`}
              >
                EN
              </button>
            </span>
            <span className="hidden items-center gap-1.5 rounded-full bg-red-600/15 px-3 py-1 text-xs font-semibold text-red-400 sm:flex">
              <Radio className="h-3.5 w-3.5" /> {t("LIVE")}
            </span>
            <span className="whitespace-nowrap text-xs font-semibold text-zinc-300 lg:text-sm lg:font-medium">
              {clock}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1920px] px-0 pb-24 lg:pb-6">
        {/* category tabs + search */}
        <div className="flex flex-col gap-2 px-3 pb-2 pt-2.5 lg:gap-3 lg:px-6 lg:py-3">
          <div className="-mx-3 flex snap-x gap-1.5 overflow-x-auto px-3 pb-0.5 [-ms-overflow-style:none] scrollbar-none [&::-webkit-scrollbar]:hidden lg:mx-0 lg:gap-2 lg:px-0 lg:pb-1">
            {(
              [
                CATEGORIES[0],
                { key: "Favorites" as View, label: "Favorites" },
                { key: "Recent" as View, label: "Recent" },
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
                  onClick={() => {
                    chooseCategory(cat.key);
                    if (window.innerWidth >= 1024) {
                      // Desktop: open the Guide on this category.
                      setListOpen(false);
                      setMenuOpen(false);
                      setRemoteOpen(false);
                      setGuideOpen(true);
                    } else {
                      // Mobile: the list below is the channel list —
                      // bring it into view, filtered to this category.
                      listSectionRef.current?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      });
                    }
                  }}
                  className={`shrink-0 snap-start whitespace-nowrap rounded-full px-3.5 py-2 text-[13px] font-bold outline-none transition focus-visible:ring-2 focus-visible:ring-red-400 lg:rounded-2xl lg:px-5 lg:py-2.5 lg:text-sm ${
                    active
                      ? "bg-red-600 text-white"
                      : "bg-white/5 text-zinc-300 hover:bg-white/10"
                  }`}
                >
                  {t(cat.label)}
                  <span
                    className={`ml-1.5 text-xs ${active ? "text-white/80" : "text-zinc-500"}`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 lg:flex-wrap lg:gap-3">
            <form
              className="relative block min-w-0 flex-1 lg:w-full lg:max-w-md lg:flex-none"
              onSubmit={(e) => {
                e.preventDefault();
                setCategory("All");
                setGuideView("All");
                setGuideSearch(search);
                setGuideFocus(0);
                setGuideVisible(PAGE_SIZE);
                setGuideOpen(true);
              }}
            >
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                ref={searchRef}
                value={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder={t("Search channels — type a name or number…")}
                className="w-full rounded-full border border-white/10 bg-white/5 py-2 pl-9 pr-3 text-base outline-none placeholder:text-zinc-500 focus:border-red-500 lg:py-2.5 lg:pl-10 lg:pr-4 lg:text-sm"
              />
            </form>
            <button
              onClick={() => setOnlyWorking((v) => !v)}
              aria-pressed={onlyWorking}
              aria-label={t("Working channels only")}
              className={`flex h-10 shrink-0 items-center gap-2 rounded-full px-3 text-sm font-medium transition lg:h-auto lg:px-4 lg:py-2.5 ${
                onlyWorking
                  ? "bg-emerald-600 text-white"
                  : "bg-white/5 text-zinc-300 hover:bg-white/10"
              }`}
              title={t("Hide channels that did not play on this device")}
            >
              <span
                className={`h-2 w-2 rounded-full ${onlyWorking ? "bg-white" : "bg-zinc-500"}`}
              />
              <span className="hidden sm:inline">
                {t("Working channels only")}
              </span>
            </button>
            <button
              onClick={openGuide}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white/5 px-3.5 text-[13px] font-bold text-zinc-200 transition hover:bg-white/10 lg:h-auto lg:gap-2 lg:px-4 lg:py-2.5 lg:text-sm lg:font-semibold"
              title={t("TV Guide (G)")}
            >
              <LayoutGrid className="h-4 w-4" /> {t("GUIDE")}
            </button>
            <button
              onClick={toggleTvFullscreen}
              className="hidden shrink-0 items-center gap-2 rounded-full bg-white/5 px-4 py-2.5 text-sm font-semibold text-zinc-200 transition hover:bg-white/10 lg:flex"
              title={t("TV Mode — fullscreen")}
            >
              <MonitorPlay className="h-4 w-4" /> {t("TV Mode")}
            </button>
            <button
              onClick={() => setRemoteOpen(true)}
              className="hidden shrink-0 items-center gap-2 rounded-full bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-500 lg:flex"
              title={t("Set-top box remote")}
            >
              <Tv className="h-4 w-4" /> {t("Remote")}
            </button>
          </div>
        </div>

        <div className="block">
          {/* player column */}
          <section className="sticky top-13.25 z-20 bg-zinc-950 shadow-[0_12px_24px_rgba(0,0,0,0.45)] lg:static lg:h-[calc(100dvh-264px)] lg:min-h-100 lg:bg-transparent lg:shadow-none">
            <div
              ref={tvWrapRef}
              className="relative aspect-video w-full overflow-hidden bg-black fullscreen:aspect-auto fullscreen:h-full lg:absolute lg:inset-0 lg:aspect-auto lg:h-full"
            >
              <Player
                channel={current}
                volume={volume}
                muted={muted}
                onVolumeChange={onVolumeChange}
                onMutedChange={handleMutedChange}
                onNext={() => step(1)}
                onPrev={() => step(-1)}
                isFavorite={isFavoriteChannel(current)}
                onToggleFavorite={() => toggleFavorite(current)}
                canBack={canBack}
                onBack={goBack}
                onOpenRemote={() => setRemoteOpen(true)}
                aspect={aspect}
                standby={standby}
                quality={quality}
                onQualityChange={setQuality}
                onLevelsChange={setLevels}
                onResolutionChange={setLiveResolution}
                onInfo={showBanner}
                onGuide={openGuide}
                onMenu={() => {
                  setGuideOpen(false);
                  setListOpen(false);
                  setMenuOpen(true);
                }}
                onPower={powerOff}
                onOpenList={openList}
                onToggleFullscreen={toggleTvFullscreen}
                controlsPinned={menuOpen || guideOpen || listOpen || remoteOpen}
                onChannelFailed={markFailed}
                onChannelPlaying={markPlaying}
              />
              {/* set-top-box channel info banner */}
              {overlay && !standby && (
                <div className="pointer-events-none absolute inset-x-2.5 bottom-14 z-30 flex items-center gap-3 rounded-2xl border border-white/10 bg-zinc-950/85 px-3 py-2 shadow-2xl backdrop-blur sm:inset-x-5 lg:inset-x-3 lg:bottom-16 lg:gap-4 lg:px-4 lg:py-3">
                  <p className="text-2xl font-extrabold leading-none text-white sm:text-5xl lg:text-4xl">
                    {overlay.number}
                  </p>
                  <ChannelLogo channel={overlay} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-bold text-white lg:text-lg">
                      {overlay.name}
                    </p>
                    <p className="truncate text-xs text-zinc-400">
                      {t(CATEGORY_LABEL[overlay.category])}
                      {overlay.country ? ` · ${overlay.country}` : ""}
                      {overlay.streamType === "youtube"
                        ? ` · ${t("YouTube Live")}`
                        : liveResolution
                          ? ` · ${liveResolution}`
                          : overlay.quality
                            ? ` · ${overlay.quality}`
                            : ""}
                    </p>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-red-600 px-3 py-1 text-xs font-bold text-white">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
                    {t("LIVE")}
                  </span>
                  <span className="hidden shrink-0 text-sm font-semibold text-zinc-300 sm:block">
                    {clock}
                  </span>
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
                      style={{
                        width: `${muted ? 0 : Math.round(volume * 100)}%`,
                      }}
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
                  <p className="text-4xl font-extrabold leading-none">
                    {typed}
                  </p>
                  {typedError && (
                    <p className="mt-1 text-xs text-red-200">
                      {t("No channel on this number")}
                    </p>
                  )}
                </div>
              )}

              {/* ===== TV GUIDE overlay ===== */}
              {guideOpen && (
                <div
                  className="fixed inset-0 z-50 flex flex-col bg-zinc-950/98 backdrop-blur lg:absolute lg:z-40 lg:bg-zinc-950/95"
                  role="dialog"
                  aria-label={t("TV Guide")}
                >
                  <div className="flex items-center gap-2.5 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6 lg:gap-3 lg:py-3">
                    <LayoutGrid className="h-6 w-6 text-red-500" />
                    <p className="text-lg font-extrabold">{t("TV Guide")}</p>
                    <span className="hidden text-xs text-zinc-400 sm:block">
                      {t("↑↓←→ select · Enter watch · Esc close")}
                    </span>
                    <span className="ml-auto text-sm font-semibold text-zinc-300">
                      {clock}
                    </span>
                    <button
                      onClick={() => setGuideOpen(false)}
                      aria-label={t("Close guide")}
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 lg:h-auto lg:w-auto lg:p-2"
                    >
                      <X className="h-5 w-5 lg:h-4 lg:w-4" />
                    </button>
                  </div>
                  <div className="flex gap-1.5 overflow-x-auto px-4 pb-2 sm:px-6 lg:gap-2 [-ms-overflow-style:none] scrollbar-none [&::-webkit-scrollbar]:hidden">
                    {(
                      [
                        CATEGORIES[0],
                        { key: "Favorites" as View, label: "Favorites" },
                        { key: "Recent" as View, label: "Recent" },
                        ...CATEGORIES.slice(1),
                      ] as { key: View; label: string }[]
                    ).map((cat) => (
                      <button
                        key={cat.key}
                        onClick={() => chooseCategory(cat.key)}
                        className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-red-400 ${guideView === cat.key ? "bg-red-600 text-white" : "bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                      >
                        {t(cat.label)}
                      </button>
                    ))}
                    <label className="relative ml-auto block shrink-0">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                      <input
                        value={guideSearch}
                        onChange={(e) => handleSearchChange(e.target.value)}
                        placeholder={t("Search in guide…")}
                        className="w-36 rounded-full border border-white/10 bg-white/5 py-2 pl-9 pr-3 text-base outline-none placeholder:text-zinc-500 focus:border-red-500 sm:w-48 lg:text-sm"
                      />
                    </label>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-4 lg:pb-4">
                    <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:gap-3 xl:grid-cols-4">
                      {guideChannels
                        .slice(0, guideVisible)
                        .map((channel, i) => {
                          const active = channel.id === current.id;
                          const focused = i === guideFocus;
                          return (
                            <button
                              key={channel.id}
                              id={`guide-${i}`}
                              onClick={() => {
                                select(channel, true);
                                setGuideOpen(false);
                              }}
                              onMouseEnter={() => focusGuide(i)}
                              className={`group relative overflow-hidden rounded-2xl border bg-white/4 p-3 text-left transition duration-150 [content-visibility:auto] [contain-intrinsic-size:auto_150px] ${focused ? "scale-[1.03] border-red-500 ring-2 ring-red-500" : "border-white/10"} ${active ? "bg-red-600/20" : ""}`}
                            >
                              <span className="absolute left-2 top-2 z-10 rounded-md bg-red-600 px-2 py-0.5 text-xs font-extrabold text-white">
                                {channel.number}
                              </span>
                              {active && (
                                <span className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold">
                                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                                  {t("LIVE")}
                                </span>
                              )}
                              <span className="flex h-20 items-center justify-center rounded-xl bg-black/40">
                                <ChannelLogo channel={channel} />
                              </span>
                              <span className="mt-2 block truncate text-sm font-bold">
                                {channel.name}
                              </span>
                              <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                                {t(CATEGORY_LABEL[channel.category])}
                                {channel.streamType === "youtube" ? (
                                  <span className="rounded bg-red-600/25 px-1.5 py-0.5 font-semibold text-red-300">
                                    YouTube
                                  </span>
                                ) : (
                                  channel.quality && (
                                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-semibold text-zinc-200">
                                      {channel.quality}
                                    </span>
                                  )
                                )}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                    {guideChannels.length === 0 && (
                      <p className="py-12 text-center text-sm text-zinc-500">
                        {t("No channels in this list")}
                      </p>
                    )}
                    {guideVisible < guideChannels.length && (
                      <button
                        onClick={() => setGuideVisible((v) => v + PAGE_SIZE)}
                        className="mx-auto mt-4 flex items-center gap-2 rounded-full bg-white/10 px-5 py-2.5 text-sm font-semibold hover:bg-white/20"
                      >
                        {t("Show more channels")} (
                        {guideChannels.length - guideVisible} {t("left")})
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* ===== QUICK OK LIST overlay ===== */}
              {listOpen && (
                <div
                  className="fixed inset-y-0 right-0 z-50 flex w-[88%] max-w-sm flex-col border-l border-white/10 bg-zinc-950/98 shadow-2xl backdrop-blur lg:absolute lg:z-40 lg:w-[86%] lg:bg-zinc-950/92"
                  role="dialog"
                  aria-label={t("Channel list")}
                >
                  <div className="flex items-center gap-2 px-4 py-3">
                    <ListVideo className="h-5 w-5 text-red-500" />
                    <p className="font-extrabold">
                      {t(CATEGORY_LABEL[current.category])} {t("channels")}
                    </p>
                    <span className="text-xs text-zinc-500">
                      {listChannels.length} {t("channels")}
                    </span>
                    <button
                      onClick={() => setListOpen(false)}
                      aria-label={t("Close list")}
                      className="ml-auto rounded-full bg-white/10 p-2 hover:bg-white/20"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div
                    className="min-h-0 flex-1 overflow-y-auto px-3 pb-3"
                    onMouseMove={pokeListTimer}
                  >
                    {listChannels.map((channel, i) => {
                      const active = channel.id === current.id;
                      const focused = i === listFocus;
                      return (
                        <button
                          key={channel.id}
                          id={`oklist-${i}`}
                          onClick={() => {
                            select(channel, true);
                            setListOpen(false);
                          }}
                          onMouseEnter={() => {
                            setListFocus(i);
                            pokeListTimer();
                          }}
                          className={`mb-1.5 flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition [content-visibility:auto] [contain-intrinsic-size:auto_64px] ${focused ? "scale-[1.02] border-red-500 bg-red-600/20 ring-1 ring-red-500" : "border-transparent bg-white/3"} ${active ? "bg-red-600/15" : ""}`}
                        >
                          <span
                            className={`w-11 shrink-0 text-center text-sm font-extrabold ${active || focused ? "text-red-400" : "text-zinc-400"}`}
                          >
                            {channel.number}
                          </span>
                          <ChannelLogo channel={channel} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold">
                              {channel.name}
                            </span>
                            <span className="block text-[11px] text-zinc-500">
                              {channel.streamType === "youtube"
                                ? t("YouTube Live")
                                : channel.quality || t("LIVE")}
                            </span>
                          </span>
                          {active && (
                            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-500" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <p className="px-4 py-2 text-center text-[11px] text-zinc-500">
                    {t("↑↓ select · Enter watch · Esc close")}
                  </p>
                </div>
              )}

              {/* ===== MENU / SETTINGS overlay ===== */}
              {menuOpen && (
                <div
                  className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center lg:absolute lg:z-40 lg:bg-black/50"
                  onClick={() => setMenuOpen(false)}
                  role="dialog"
                  aria-label={t("Menu")}
                >
                  <div
                    className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/10 bg-zinc-950/98 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur sm:rounded-3xl lg:max-h-[92%] lg:bg-zinc-950/95 lg:pb-5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="mb-4 flex items-center gap-2">
                      <Menu className="h-5 w-5 text-red-500" />
                      <p className="text-lg font-extrabold">{t("Menu")}</p>
                      <span className="ml-auto text-sm text-zinc-400">
                        {clock}
                      </span>
                      <button
                        onClick={() => setMenuOpen(false)}
                        aria-label={t("Close menu")}
                        className="rounded-full bg-white/10 p-2 hover:bg-white/20"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-zinc-500">
                      {t("Quality — Best means the highest resolution")}
                    </p>
                    <div className="mb-5 flex flex-wrap gap-2">
                      {(
                        [
                          ["best", "Best"],
                          ["auto", "Auto"],
                        ] as [string, string][]
                      )
                        .concat(levels.map((h) => [String(h), `${h}p`]))
                        .map(([value, label]) => (
                          <button
                            key={value}
                            disabled={current.streamType === "youtube"}
                            onClick={() =>
                              setQuality(
                                value === "best" || value === "auto"
                                  ? value
                                  : parseInt(value, 10),
                              )
                            }
                            className={`rounded-full px-4 py-2 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-red-400 disabled:opacity-30 ${String(quality) === value ? "bg-red-600 text-white" : "bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                          >
                            {t(label)}
                          </button>
                        ))}
                      {current.streamType === "youtube" && (
                        <span className="text-xs text-zinc-500">
                          {t(
                            "YouTube sets the quality on YouTube channels (HD requested)",
                          )}
                        </span>
                      )}
                    </div>
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-zinc-500">
                      {t("Screen (Aspect)")}
                    </p>
                    <div className="mb-5 flex gap-2">
                      {(
                        [
                          ["fit", "Fit"],
                          ["fill", "Fill"],
                          ["stretch", "Stretch"],
                        ] as [AspectMode, string][]
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          onClick={() => chooseAspect(value)}
                          className={`rounded-full px-4 py-2 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-red-400 ${aspect === value ? "bg-red-600 text-white" : "bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                        >
                          {t(label)}
                        </button>
                      ))}
                    </div>
                    <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-zinc-500">
                      <Moon className="h-3.5 w-3.5" /> {t("Sleep Timer")}
                    </p>
                    <div className="mb-5 flex flex-wrap gap-2">
                      {[0, 15, 30, 60].map((m) => (
                        <button
                          key={m}
                          onClick={() => chooseSleep(m)}
                          className={`rounded-full px-4 py-2 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-red-400 ${sleepMinutes === m ? "bg-red-600 text-white" : "bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                        >
                          {m === 0 ? t("Off") : `${m} ${t("min")}`}
                        </button>
                      ))}
                      {sleepEndsAt && (
                        <span className="self-center text-xs text-zinc-500">
                          {t("Turns off at")}{" "}
                          {new Intl.DateTimeFormat(
                            lang === "bn" ? "bn-BD" : "en-US",
                            {
                              timeZone: "Asia/Dhaka",
                              hour: "numeric",
                              minute: "2-digit",
                              hour12: true,
                            },
                          ).format(new Date(sleepEndsAt))}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => setOnlyWorking((v) => !v)}
                        aria-pressed={onlyWorking}
                        className={`rounded-2xl px-4 py-3 text-sm font-semibold ${onlyWorking ? "bg-emerald-600 text-white" : "bg-white/5 text-zinc-200 hover:bg-white/10"}`}
                      >
                        {t("Working channels only")}{" "}
                        {onlyWorking ? t("On") : t("Off")}
                      </button>
                      <button
                        onClick={() => {
                          setMenuOpen(false);
                          window.dispatchEvent(
                            new Event("nbox-install-request"),
                          );
                        }}
                        className="flex items-center justify-center gap-2 rounded-2xl bg-white/5 px-4 py-3 text-sm font-semibold text-zinc-200 hover:bg-white/10"
                      >
                        <Download className="h-4 w-4" /> {t("App Install")}
                      </button>
                      <button
                        onClick={requestFullscreen}
                        className="flex items-center justify-center gap-2 rounded-2xl bg-red-600 px-4 py-3 text-sm font-bold text-white hover:bg-red-500"
                      >
                        <MonitorPlay className="h-4 w-4" /> {t("TV Mode")}
                      </button>
                      <button
                        onClick={powerOff}
                        className="flex items-center justify-center gap-2 rounded-2xl bg-white/5 px-4 py-3 text-sm font-semibold text-red-400 hover:bg-white/10"
                      >
                        <Power className="h-4 w-4" /> {t("Power off")}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ===== STANDBY ===== */}
              {standby && (
                <button
                  onClick={wake}
                  className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black text-center lg:absolute"
                  aria-label={t("Turn TV on")}
                >
                  <p className="text-5xl font-extrabold tracking-tight text-zinc-200 lg:text-6xl">
                    {clock}
                  </p>
                  <p className="text-xl font-bold text-zinc-500">
                    N<span className="text-red-600">Box</span> TV
                  </p>
                  <p className="mt-4 flex items-center gap-2 text-sm text-zinc-500">
                    <Power className="h-4 w-4 text-red-500" />{" "}
                    {t("Click, or press any key, to turn on")}
                  </p>
                </button>
              )}
            </div>
            <div className="px-3 pb-2.5 pt-2 lg:px-6 lg:pb-0 lg:pt-3">
              <h1 className="truncate text-base font-bold lg:text-xl">
                <span className="mr-2 rounded-md bg-red-600 px-2 py-0.5 text-sm font-bold align-middle">
                  {current.number}
                </span>
                {current.name}
              </h1>
              <p className="mt-0.5 truncate text-xs text-zinc-400 lg:mt-1 lg:text-sm">
                {t(CATEGORY_LABEL[current.category])}
                {current.country ? ` · ${current.country}` : ""}
                {current.streamType === "youtube"
                  ? ` · ${t("Official YouTube Live")}`
                  : `${current.quality ? ` · ${current.quality}` : ""}`}
                <span className="hidden lg:inline">
                  {current.streamType !== "youtube" &&
                    ` · ${t("Quality “Best” means this channel’s highest resolution")}`}
                </span>
              </p>
              <p className="mt-2 hidden text-xs text-zinc-500 lg:block">
                {t(
                  "Like a remote: ↑ ↓ channel, ← → volume, Enter channel list, G Guide, I info, type a number to jump, M mute, F TV Mode, B previous channel, P power",
                )}
              </p>
            </div>
          </section>

          {/* channel list */}
          <section
            ref={listSectionRef}
            className="scroll-mt-77.5 px-3 pt-3 lg:hidden"
          >
            <p className="pb-2 text-[11px] font-medium text-zinc-500">
              {t("Showing")} {Math.min(visible, filtered.length)} /{" "}
              {filtered.length} {t("channels")}
              {hasMore ? ` · ${t("scroll down for more")}` : ""}
            </p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {filtered.slice(0, visible).map((channel) => {
                const active = channel.id === current.id;
                const isOffline =
                  !!offline[channel.name] &&
                  !active &&
                  channel.streamType !== "youtube";
                const isFav = isFavoriteChannel(channel);
                return (
                  <div
                    key={channel.id}
                    id={`ch-${channel.id}`}
                    className={`relative flex flex-col rounded-2xl border p-2.5 transition [content-visibility:auto] [contain-intrinsic-size:auto_138px] ${
                      active
                        ? "border-red-500 bg-red-600/15"
                        : "border-white/5 bg-white/3 hover:bg-white/[0.07]"
                    } ${isOffline ? "opacity-50" : ""}`}
                  >
                    <button
                      onClick={() => select(channel)}
                      className="flex min-w-0 flex-1 flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                    >
                      <span className="absolute left-2 top-2 z-10 rounded-md bg-red-600 px-2 py-0.5 text-xs font-extrabold text-white">
                        {channel.number}
                      </span>
                      <span className="flex h-16 w-full items-center justify-center rounded-xl bg-black/40">
                        <ChannelLogo channel={channel} />
                      </span>
                      <span className="min-w-0 flex-1 pt-2">
                        <span className="block truncate pr-7 text-[13px] font-bold">
                          {channel.name}
                        </span>
                        <span className="block truncate text-xs text-zinc-500">
                          {t(CATEGORY_LABEL[channel.category])}
                          {channel.country ? ` · ${channel.country}` : ""}
                        </span>
                      </span>
                      {isOffline && (
                        <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300">
                          {t("Not working")}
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
                      aria-label={
                        isFav
                          ? t("Remove {name} from favorites", {
                              name: channel.name,
                            })
                          : t("Add {name} to favorites", {
                              name: channel.name,
                            })
                      }
                      aria-pressed={isFav}
                      title={
                        isFav
                          ? t("Remove from favorites")
                          : t("Add to favorites")
                      }
                      className={`absolute bottom-1.5 right-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition hover:bg-white/10 ${isFav ? "text-red-500" : "text-zinc-500 hover:text-red-400"}`}
                    >
                      <Heart
                        className="h-4.5 w-4.5"
                        fill={isFav ? "currentColor" : "none"}
                      />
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
                    <p className="font-medium text-zinc-400">
                      {t("No favorite channels yet")}
                    </p>
                    <p className="mt-1">
                      {t(
                        "Tap the ♥ button on any channel and it will be saved here for one-tap access later.",
                      )}
                    </p>
                  </>
                ) : category === "Recent" && !search ? (
                  <>
                    <Clock className="mx-auto mb-3 h-8 w-8 text-zinc-600" />
                    <p className="font-medium text-zinc-400">
                      {t("Nothing watched yet")}
                    </p>
                    <p className="mt-1">
                      {t(
                        "Start watching and your last 20 channels will appear here automatically.",
                      )}
                    </p>
                  </>
                ) : (
                  <p>{t("No channels found. Try another name.")}</p>
                )}
              </div>
            )}
            {hasMore && (
              <div
                ref={sentinelRef}
                className="flex items-center justify-center gap-2 py-5 text-sm text-zinc-500"
              >
                <Loader2 className="h-4 w-4 animate-spin" />{" "}
                {t("Loading more channels…")}
              </div>
            )}
          </section>
        </div>

        <footer className="px-5 pt-6 text-center text-[11px] leading-relaxed text-zinc-600 lg:px-0 lg:pt-8 lg:text-xs">
          {t(
            "Channels come from publicly available free streams (iptv-org) and the official YouTube Live of major channels — there are no paid/premium channels here. A stream may be down, blocked in your area, or a YouTube channel may not be live at that moment; resolution depends on each channel’s own source.",
          )}
        </footer>
      </main>
      {/* mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-zinc-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5">
          {[
            {
              label: "All",
              icon: Home,
              active: category === "All",
            },
            {
              label: "Favorites",
              icon: Heart,
              active: category === "Favorites",
            },
            {
              label: "Recent",
              icon: Clock,
              active: category === "Recent",
            },
            {
              label: "Search",
              icon: Search,
              active: false,
            },
            {
              label: "Remote",
              icon: Tv,
              active: remoteOpen,
            },
          ].map((item) => (
            <button
              key={item.label}
              onClick={() => {
                switch (item.label) {
                  case "All":
                  case "Favorites":
                  case "Recent":
                    chooseCategory(item.label);
                    listSectionRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    });
                    break;
                  case "Search":
                    searchRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "center",
                    });
                    setTimeout(() => searchRef.current?.focus(), 350);
                    break;
                  case "Remote":
                    setRemoteOpen(true);
                    break;
                }
              }}
              aria-pressed={item.active}
              className={`flex min-h-14 flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-semibold ${
                item.active ? "text-red-500" : "text-zinc-400"
              }`}
            >
              <span
                className={`flex items-center justify-center rounded-full px-3.5 py-0.5 ${
                  item.active ? "bg-red-600/15" : ""
                }`}
              >
                <item.icon
                  className="h-5 w-5"
                  fill={
                    item.label === "Favorites" && item.active
                      ? "currentColor"
                      : "none"
                  }
                />
              </span>
              {t(item.label)}
            </button>
          ))}
        </div>
      </nav>

      {/* on-screen set-top-box remote */}
      {remoteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:items-center lg:pb-3"
          onClick={() => setRemoteOpen(false)}
          role="dialog"
          aria-label={t("Remote")}
        >
          <div
            className="max-h-[92vh] w-full max-w-[320px] overflow-y-auto rounded-4xl border border-white/10 bg-zinc-900 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <p className="flex items-center gap-2 font-bold">
                <Tv className="h-5 w-5 text-red-500" /> {t("Remote")}
              </p>
              <button
                onClick={() => setRemoteOpen(false)}
                aria-label={t("Remote Power off")}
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
                {typed
                  ? t("Typing a number… press Go or wait a moment")
                  : current.name}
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
                title={t("Back to previous channel")}
              >
                <Undo2 className="h-5 w-5" /> {t("Back")}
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
                {t("Go")}
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-2xl bg-white/5 p-2">
                <p className="pb-1 text-center text-[11px] font-semibold text-zinc-400">
                  {t("Channel")}
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => step(-1)}
                    aria-label={t("Previous channel (CH -)")}
                    className="flex flex-1 items-center justify-center rounded-xl bg-white/10 py-2.5 hover:bg-white/20"
                  >
                    <ChevronDown className="h-5 w-5" />
                  </button>
                  <button
                    onClick={() => step(1)}
                    aria-label={t("Next channel (CH +)")}
                    className="flex flex-1 items-center justify-center rounded-xl bg-white/10 py-2.5 hover:bg-white/20"
                  >
                    <ChevronUp className="h-5 w-5" />
                  </button>
                </div>
              </div>
              <div className="rounded-2xl bg-white/5 p-2">
                <p className="pb-1 text-center text-[11px] font-semibold text-zinc-400">
                  {t("Volume")}{" "}
                  {muted ? t("Muted") : `${Math.round(volume * 100)}%`}
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => adjustVolume(-0.1)}
                    aria-label={t("Volume down (VOL -)")}
                    className="flex flex-1 items-center justify-center rounded-xl bg-white/10 py-2.5 hover:bg-white/20"
                  >
                    <ChevronDown className="h-5 w-5" />
                  </button>
                  <button
                    onClick={() => adjustVolume(0.1)}
                    aria-label={t("Volume up (VOL +)")}
                    className="flex flex-1 items-center justify-center rounded-xl bg-white/10 py-2.5 hover:bg-white/20"
                  >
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
                {muted ? (
                  <VolumeX className="h-5 w-5 text-red-400" />
                ) : (
                  <Volume2 className="h-5 w-5" />
                )}
                {muted ? t("Unmute") : t("Mute")}
              </button>
              <button
                onClick={() => toggleFavorite(current)}
                aria-pressed={isFavoriteChannel(current)}
                className={`flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15 ${isFavoriteChannel(current) ? "text-red-500" : ""}`}
              >
                <Heart
                  className="h-5 w-5"
                  fill={isFavoriteChannel(current) ? "currentColor" : "none"}
                />
                {t("Favorite")}
              </button>
              <div className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold">
                <span className="flex items-center gap-1.5 text-red-500">
                  <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
                  {t("LIVE")}
                </span>
                {t("Live TV")}
              </div>
              <button
                onClick={requestFullscreen}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15"
              >
                <Maximize className="h-5 w-5" />
                {t("Fullscreen")}
              </button>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              <button
                onClick={openGuide}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15"
              >
                <LayoutGrid className="h-5 w-5" /> {t("GUIDE")}
              </button>
              <button
                onClick={openList}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15"
              >
                <ListVideo className="h-5 w-5" /> {t("List")}
              </button>
              <button
                onClick={() => {
                  setRemoteOpen(false);
                  setMenuOpen(true);
                }}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold hover:bg-white/15"
              >
                <Menu className="h-5 w-5" /> {t("MENU")}
              </button>
              <button
                onClick={powerOff}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white/[0.07] py-3 text-[11px] font-semibold text-red-400 hover:bg-white/15"
              >
                <Power className="h-5 w-5" /> {t("Power")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
