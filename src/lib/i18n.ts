"use client";

/**
 * Bangla / English language toggle. Default is Bangla ("bn") on first
 * visit; the user's choice is saved in localStorage and shared by
 * TvApp, Player and Pwa through a small custom event, so no layout or
 * component structure had to change to add it.
 *
 * UI strings are written in English in the components and passed
 * through t(); when the language is Bangla, t() returns the Bangla
 * translation from the dictionary below.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";

export type Lang = "bn" | "en";

const LANG_KEY = "nbox-lang";
const LANG_EVENT = "nbox-lang-change";

/** English UI string -> Bangla translation */
const BN: Record<string, string> = {
  // categories / tabs
  All: "সব চ্যানেল",
  Favorites: "প্রিয়",
  Recent: "সাম্প্রতিক",
  Bangla: "বাংলা",
  News: "খবর",
  Sports: "খেলাধুলা",
  Movies: "সিনেমা",
  Music: "গান",
  Kids: "শিশু",
  Entertainment: "বিনোদন",
  International: "আন্তর্জাতিক",
  Search: "খুঁজুন",
  Remote: "রিমোট",
  channels: "চ্যানেল",
  LIVE: "সরাসরি",
  "YouTube Live": "ইউটিউব সরাসরি",
  proxy: "প্রক্সি",
  "Bangla + International": "বাংলা + আন্তর্জাতিক",

  // header / search / tabs row
  "Search channels — type a name or number…":
    "চ্যানেল খুঁজুন — নাম বা নম্বর লিখুন…",
  "Working channels only": "শুধু চলছে এমন চ্যানেল",
  "Hide channels that did not play on this device":
    "এই যন্ত্রে যেগুলো চলেনি সেগুলো লুকান",
  GUIDE: "গাইড",
  "TV Guide": "টিভি গাইড",
  "TV Guide (G)": "টিভি গাইড (G)",
  "TV Mode": "টিভি মোড",
  "TV Mode — fullscreen": "টিভি মোড — পুরো পর্দা",
  "TV Mode — fullscreen (F)": "টিভি মোড — পুরো পর্দা (F)",
  "Set-top box remote": "সেট-টপ বক্স রিমোট",

  // loading / error / empty states
  "Could not load the channel list": "চ্যানেলের তালিকা আনা যাচ্ছে না",
  "Check your internet connection and try again.":
    "ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।",
  Retry: "আবার চেষ্টা",
  "Loading all channels…": "সব চ্যানেল লোড হচ্ছে…",
  "No channel on this number": "এই নম্বরে কোনো চ্যানেল নেই",
  "No channels in this list": "এই তালিকায় কোনো চ্যানেল নেই",
  "Show more channels": "আরও চ্যানেল দেখান",
  left: "বাকি",
  "No favorite channels yet": "এখনো কোনো প্রিয় চ্যানেল নেই",
  "Tap the ♥ button on any channel and it will be saved here for one-tap access later.":
    "যেকোনো চ্যানেলের ♥ বোতাম চাপলেই এখানে জমা হয়ে থাকবে, পরে এক চাপেই দেখতে পারবেন।",
  "Nothing watched yet": "এখনো কিছু দেখা হয়নি",
  "Start watching and your last 20 channels will appear here automatically.":
    "দেখা শুরু করলেই শেষ ২০টা চ্যানেল এখানে নিজে নিজে আসবে।",
  "No channels found. Try another name.":
    "কোনো চ্যানেল পাওয়া যায়নি। অন্য নাম দিয়ে চেষ্টা করুন।",
  "Loading more channels…": "আরও চ্যানেল লোড হচ্ছে…",
  Showing: "দেখানো হচ্ছে",
  "scroll down for more": "নিচে নামলেই আরও আসবে",
  "Not working": "চলছে না",
  "Remove from favorites": "প্রিয় থেকে সরান",
  "Add to favorites": "প্রিয়তে যোগ করুন",
  "Remove {name} from favorites": "{name} প্রিয় থেকে সরান",
  "Add {name} to favorites": "{name} প্রিয়তে যোগ করুন",

  // guide / quick list
  "↑↓←→ select · Enter watch · Esc close":
    "↑↓←→ বাছুন · Enter দেখুন · Esc বন্ধ",
  "↑↓ select · Enter watch · Esc close": "↑↓ বাছুন · Enter দেখুন · Esc বন্ধ",
  "Close guide": "গাইড বন্ধ করুন",
  "Search in guide…": "গাইডে খুঁজুন…",
  "Channel list": "চ্যানেল তালিকা",
  "Channel list (OK)": "চ্যানেল তালিকা (OK)",
  "Channel list (Enter/OK)": "চ্যানেল তালিকা (Enter/OK)",
  "Close list": "তালিকা বন্ধ করুন",
  List: "তালিকা",

  // menu
  Menu: "মেনু",
  MENU: "মেনু",
  "Close menu": "মেনু বন্ধ করুন",
  "Menu — quality, screen, sleep timer": "মেনু — মান, পর্দা, ঘুমের টাইমার",
  "Quality — Best means the highest resolution":
    "মান — সেরা মানেই সবচেয়ে ভালো রেজোলিউশন",
  Best: "সেরা",
  Auto: "অটো",
  Quality: "মান",
  "YouTube sets the quality on YouTube channels (HD requested)":
    "ইউটিউব চ্যানেলের মান ইউটিউবই ঠিক করে (HD চাওয়া হয়েছে)",
  "Screen (Aspect)": "পর্দার আকার",
  Fit: "মানানসই",
  Fill: "ভরাট",
  Stretch: "টানা",
  "Sleep Timer": "ঘুমের টাইমার",
  Off: "বন্ধ",
  On: "চালু",
  min: "মিনিট",
  "Turns off at": "বন্ধ হবে",
  "App Install": "অ্যাপ বসান",
  "Power off": "বন্ধ করুন",
  "Power off (P)": "বন্ধ করুন (P)",
  Power: "পাওয়ার",
  "Turn TV on": "টিভি চালু করুন",
  "Click, or press any key, to turn on":
    "চালু করতে চাপ দিন, বা যেকোনো বোতাম চাপুন",

  // player info / footer
  "Official YouTube Live": "অফিসিয়াল ইউটিউব সরাসরি",
  "Quality “Best” means this channel’s highest resolution":
    "‘সেরা’ মান মানেই এই চ্যানেলের সবচেয়ে ভালো রেজোলিউশন",
  "Like a remote: ↑ ↓ channel, ← → volume, Enter channel list, G Guide, I info, type a number to jump, M mute, F TV Mode, B previous channel, P power":
    "রিমোটের মতো: ↑ ↓ চ্যানেল, ← → শব্দ, Enter চ্যানেল তালিকা, G গাইড, I তথ্য, নম্বর লিখে সরাসরি যান, M শব্দ বন্ধ/চালু, F টিভি মোড, B আগের চ্যানেল, P পাওয়ার",
  "Channels come from publicly available free streams (iptv-org) and the official YouTube Live of major channels — there are no paid/premium channels here. A stream may be down, blocked in your area, or a YouTube channel may not be live at that moment; resolution depends on each channel’s own source.":
    "চ্যানেলগুলো আসে সবার জন্য খোলা বিনামূল্যের সম্প্রচার (iptv-org) আর বড় চ্যানেলগুলোর অফিসিয়াল ইউটিউব সরাসরি সম্প্রচার থেকে — এখানে কোনো টাকা দিয়ে দেখার চ্যানেল নেই। কোনো সম্প্রচার বন্ধ থাকতে পারে, আপনার এলাকায় বন্ধ থাকতে পারে, বা ইউটিউব চ্যানেল ওই মুহূর্তে সরাসরি নাও থাকতে পারে; রেজোলিউশন নির্ভর করে প্রতিটা চ্যানেলের নিজের উৎসের উপর।",

  // remote
  Back: "ফিরুন",
  Go: "যান",
  Channel: "চ্যানেল",
  Volume: "শব্দ",
  Muted: "বন্ধ",
  Unmute: "শব্দ চালু",
  Mute: "শব্দ বন্ধ",
  Favorite: "প্রিয়",
  "Live TV": "সরাসরি টিভি",
  Fullscreen: "পুরো পর্দা",
  "Typing a number… press Go or wait a moment":
    "নম্বর লিখছেন… যান চাপুন বা একটু অপেক্ষা করুন",
  "Back to previous channel": "আগের চ্যানেলে ফিরুন",
  "Back to previous channel (Back)": "আগের চ্যানেলে ফিরুন (Back)",
  "Previous channel": "আগের চ্যানেল",
  "Next channel": "পরের চ্যানেল",
  "Previous channel (CH -)": "আগের চ্যানেল (CH -)",
  "Next channel (CH +)": "পরের চ্যানেল (CH +)",
  "Volume down (VOL -)": "শব্দ কমান (VOL -)",
  "Volume up (VOL +)": "শব্দ বাড়ান (VOL +)",
  "Remote Power off": "রিমোট বন্ধ করুন",
  "Open remote": "রিমোট খুলুন",

  // player
  "is loading…": "লোড হচ্ছে…",
  "Opening channel…": "চ্যানেল খোলা হচ্ছে…",
  attempt: "চেষ্টা",
  "Click to watch": "দেখতে চাপ দিন",
  Play: "চালু করুন",
  "This channel is not available right now": "এই চ্যানেলটি এখন চলছে না",
  "Turn sound on": "শব্দ চালু করুন",
  "Slow network — quality switched to Auto":
    "নেট ধীর বলে মান নিজে নিজে ঠিক হওয়ার অবস্থায় দেওয়া হয়েছে",
  "Channel info (I)": "চ্যানেলের তথ্য (I)",
  "Picture in picture": "ছোট জানালায় দেখুন",
  "Picture in picture (PiP)": "ছোট জানালায় দেখুন",

  // PWA install / update
  "A new version of NBox TV is available": "NBox TV-র নতুন সংস্করণ এসেছে",
  Refresh: "নতুন করে লোড করুন",
  "Install the NBox TV app": "NBox TV অ্যাপ বসান",
  "Watch TV straight from your home screen, no browser needed":
    "ব্রাউজার ছাড়াই হোম স্ক্রিন থেকে সরাসরি টিভি দেখুন",
  Install: "বসান",
  Close: "বন্ধ করুন",
};

export function translate(lang: Lang, en: string): string {
  if (lang === "en") return en;
  return BN[en] ?? en;
}

function readSavedLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === "en" ? "en" : "bn";
  } catch {
    return "bn";
  }
}

/**
 * Current language + translator. Default Bangla; the saved choice is
 * applied after mount (SSR/first paint is Bangla, matching default).
 */
function subscribeLang(onChange: () => void) {
  window.addEventListener(LANG_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(LANG_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useLang() {
  // Server/first paint is Bangla (the default); the saved choice is
  // read from localStorage as an external store after hydration.
  const lang = useSyncExternalStore<Lang>(
    subscribeLang,
    readSavedLang,
    () => "bn",
  );

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title =
      lang === "bn"
        ? "NBox TV — বাংলা + আন্তর্জাতিক লাইভ টিভি"
        : "NBox TV — Bangla + International Live TV";
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      /* storage unavailable */
    }
    window.dispatchEvent(new Event(LANG_EVENT));
  }, []);

  const t = useCallback(
    (en: string, vars?: Record<string, string>) => {
      let out = translate(lang, en);
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          out = out.replace(`{${k}}`, v);
        }
      }
      return out;
    },
    [lang],
  );

  return { lang, setLang, t };
}
