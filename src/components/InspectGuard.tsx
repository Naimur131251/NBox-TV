"use client";

import { useEffect } from "react";

/**
 * Inspect deterrent: blocks the casual ways people open DevTools /
 * view-source on the site — right-click menu, F12, and the common
 * DevTools shortcuts (Ctrl+Shift+I/J/C, Cmd+Option+I/J/C,
 * Ctrl+U, Cmd+Option+U). Silently prevents them, no popups.
 *
 * Everything else is untouched: typing in search, the keyboard
 * remote shortcuts, Guide/Menu/Remote and playback all work as
 * before. Note this is a deterrent, not real security — DevTools
 * can still be opened from the browser menu. The real protection
 * is that no secrets live in the client code.
 */
export default function InspectGuard() {
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      // e.code fallback: with Option held on a Mac, e.key can be a
      // dead/composed character, but e.code still says KeyI etc.
      const code = e.code;

      const isF12 = e.key === "F12" || code === "F12";
      const isDevToolsCombo =
        ((e.ctrlKey && e.shiftKey) || (e.metaKey && e.altKey)) &&
        (key === "i" ||
          key === "j" ||
          key === "c" ||
          code === "KeyI" ||
          code === "KeyJ" ||
          code === "KeyC");
      const isViewSource =
        (e.ctrlKey && !e.shiftKey && (key === "u" || code === "KeyU")) ||
        (e.metaKey && e.altKey && (key === "u" || code === "KeyU"));

      if (isF12 || isDevToolsCombo || isViewSource) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  return null;
}
