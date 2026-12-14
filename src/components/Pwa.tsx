"use client";

/**
 * Phase 3 (PWA): service-worker registration (production only),
 * install prompt UI, iOS install hint, and an in-app
 * "new version" notice. No browser dialogs anywhere.
 */
import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, Share, X } from "lucide-react";
import { useLang } from "@/lib/i18n";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "nbox-pwa-install-dismissed";
const DISMISS_DAYS = 14;

function recentlyDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return at > 0 && Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    nav.standalone === true
  );
}

function isIos(): boolean {
  if (typeof window === "undefined") return false;
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

export default function Pwa() {
  const { lang, t } = useLang();
  const [installEvent, setInstallEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const [dismissed, setDismissed] = useState(true); // until checked

  // Service worker: production only, so local dev never serves stale code.
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    let cancelled = false;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        registration.addEventListener("updatefound", () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            // A new version finished installing while an old one controls
            // the page -> offer a refresh (in-app notice, no dialogs).
            if (
              worker.state === "installed" &&
              navigator.serviceWorker.controller &&
              !cancelled
            ) {
              setUpdateReady(true);
            }
          });
        });
      })
      .catch(() => {
        /* PWA is optional; the site works without it */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Defer the browser-state check so the effect doesn't synchronously
    // update React state during its setup.
    const initializeTimer = window.setTimeout(() => {
      if (isStandalone() || recentlyDismissed()) return;
      setDismissed(false);
      if (isIos()) setShowIosHint(true);
    }, 0);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
      setShowIosHint(false);
    };
    const onInstalled = () => {
      setInstallEvent(null);
      setShowIosHint(false);
      setDismissed(true);
    };
    const onInstallRequest = () => {
      setDismissed(false);
      if (isIos() && !isStandalone()) setShowIosHint(true);
    };
    window.addEventListener("nbox-install-request", onInstallRequest);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.clearTimeout(initializeTimer);
      window.removeEventListener("nbox-install-request", onInstallRequest);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* storage unavailable */
    }
  }, []);

  const install = useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    setInstallEvent(null);
    if (choice.outcome === "dismissed") dismiss();
  }, [installEvent, dismiss]);

  if (updateReady) {
    return (
      <div className="fixed bottom-20 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/95 px-4 py-3 shadow-2xl backdrop-blur lg:bottom-6">
        <RefreshCw className="h-5 w-5 shrink-0 text-red-500" />
        <p className="flex-1 text-sm text-white">
          {t("A new version of NBox TV is available")}
        </p>
        <button
          onClick={() => window.location.reload()}
          className="shrink-0 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-500"
        >
          {t("Refresh")}
        </button>
        <button
          onClick={() => setUpdateReady(false)}
          aria-label={t("Close")}
          className="shrink-0 rounded-full p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  if (dismissed || (!installEvent && !showIosHint)) return null;

  return (
    <div className="fixed bottom-20 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/95 px-4 py-3 shadow-2xl backdrop-blur lg:bottom-6">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/icons/icon-192.png"
        alt="NBox TV"
        className="h-11 w-11 shrink-0 rounded-xl"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white">
          {t("Install the NBox TV app")}
        </p>
        <p className="text-xs text-zinc-400">
          {showIosHint ? (
            <>
              {lang === "bn" ? (
                <>
                  Safari-র{" "}
                  <Share className="inline h-3.5 w-3.5 align-[-2px]" /> Share
                  button চাপুন, তারপর &ldquo;Add to Home Screen&rdquo; বেছে
                  নিন
                </>
              ) : (
                <>
                  Tap Safari&apos;s{" "}
                  <Share className="inline h-3.5 w-3.5 align-[-2px]" /> Share
                  button, then choose &ldquo;Add to Home Screen&rdquo;
                </>
              )}
            </>
          ) : (
            t("Watch TV straight from your home screen, no browser needed")
          )}
        </p>
      </div>
      {installEvent && (
        <button
          onClick={install}
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-500"
        >
          <Download className="h-4 w-4" /> {t("Install")}
        </button>
      )}
      <button
        onClick={dismiss}
        aria-label={t("Close")}
        className="shrink-0 rounded-full p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
