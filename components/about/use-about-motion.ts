"use client";

import { useSyncExternalStore } from "react";

/**
 * WHETHER THE ABOUT PAGE MAY MOVE ON ITS OWN. True when the viewer asked for less motion, and on the server and in the
 * pass that hydrates it, so no take autoplays and no number rolls before the browser has said. The page's CSS motion
 * stops under the same query (app/globals.css, zb-about); this is for what CSS cannot stop: a playing video, a counter.
 */
const QUERY = "(prefers-reduced-motion: reduce)";

const subscribe = (notify: () => void) => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(QUERY);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const reducedNow = () => typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia(QUERY).matches;

export function useAboutReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, reducedNow, () => true);
}
