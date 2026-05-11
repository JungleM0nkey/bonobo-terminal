import { useCallback, useEffect, useRef } from "react";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useConversationStore } from "../../stores/conversationStore.js";

const FAVICON_SELECTOR = 'link[rel="icon"]';
const NOTIFY_TITLE_PREFIX = "● Response ready — ";

// Renders the existing favicon with a red dot overlay at the bottom-right.
// Cached so we only do the canvas composite once per session.
let badgedFaviconHref: string | null = null;
let badgePromise: Promise<string | null> | null = null;

function loadBadgedFavicon(originalHref: string): Promise<string | null> {
  if (badgedFaviconHref) return Promise.resolve(badgedFaviconHref);
  if (badgePromise) return badgePromise;
  badgePromise = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const size = 32;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        // Clear cache so a future call can retry instead of returning null forever.
        badgePromise = null;
        return resolve(null);
      }
      ctx.drawImage(img, 0, 0, size, size);
      const r = 7;
      const cx = size - r - 1;
      const cy = size - r - 1;
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.5)";
      ctx.lineWidth = 1;
      ctx.stroke();
      try {
        badgedFaviconHref = canvas.toDataURL("image/png");
        resolve(badgedFaviconHref);
      } catch {
        badgePromise = null;
        resolve(null);
      }
    };
    img.onerror = () => {
      badgePromise = null;
      resolve(null);
    };
    img.src = originalHref;
  });
  return badgePromise;
}

/**
 * Tab-title + favicon notification when a chat response finishes while the
 * window is unfocused. Subscribes to `messageCompleteSeq` from the UI store
 * (bumped by streamCallbacks `onDone`) and clears on focus/visibility.
 *
 * Mounted once at the app shell (BootstrapEffects).
 */
interface NotificationState {
  active: boolean;
  baseTitle: string | null;
  baseFavicon: string | null;
}

export function useResponseNotification(): void {
  const seq = useUIStore((s) => s.messageCompleteSeq);
  const enabled = useSettingsStore((s) => s.notifyOnResponse);
  const stateRef = useRef<NotificationState>({
    active: false,
    baseTitle: null,
    baseFavicon: null,
  });
  // Track the previous seq so we fire on CHANGES, not on any non-zero value.
  // Prevents refiring when `enabled` toggles back on after a prior response.
  const prevSeqRef = useRef(seq);

  const restore = useCallback(() => {
    const s = stateRef.current;
    if (!s.active) return;
    if (s.baseTitle !== null) document.title = s.baseTitle;
    const linkEl = document.querySelector<HTMLLinkElement>(FAVICON_SELECTOR);
    if (linkEl && s.baseFavicon) linkEl.href = s.baseFavicon;
    stateRef.current = { active: false, baseTitle: null, baseFavicon: null };
  }, []);

  // Fire when `seq` changes (not when it's merely non-zero) and the window
  // is unfocused. Idempotent if a notification is already active.
  useEffect(() => {
    if (seq === prevSeqRef.current) return;
    prevSeqRef.current = seq;
    if (!enabled) return;
    if (typeof document === "undefined") return;
    if (document.hasFocus() && document.visibilityState === "visible") return;
    if (stateRef.current.active) return;

    const linkEl = document.querySelector<HTMLLinkElement>(FAVICON_SELECTOR);
    const baseTitle = document.title;
    const baseFavicon = linkEl?.href ?? null;
    stateRef.current = { active: true, baseTitle, baseFavicon };

    // Prefer the active conversation's title so the user knows WHICH chat
    // finished — falling back to whatever was in document.title.
    const convState = useConversationStore.getState();
    const activeConv = convState.activeConversationId
      ? convState.conversations.get(convState.activeConversationId)
      : undefined;
    document.title = NOTIFY_TITLE_PREFIX + (activeConv?.title?.trim() || baseTitle);

    if (linkEl && baseFavicon) {
      void loadBadgedFavicon(baseFavicon).then((href) => {
        if (href && stateRef.current.active && linkEl.isConnected) {
          linkEl.href = href;
        }
      });
    }
  }, [seq, enabled]);

  // Clear when the user returns to the window.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === "visible" && document.hasFocus()) restore();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      // Defensive HMR restore so a hot-replaced module doesn't leave the tab
      // stuck with a prefixed title.
      restore();
    };
  }, [restore]);

  // Clear if the user disables the toggle mid-notification.
  useEffect(() => {
    if (!enabled) restore();
  }, [enabled, restore]);
}
