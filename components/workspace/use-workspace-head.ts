"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** The artist's one choice, for every project and every stage in this browser. */
export const WORKSPACE_HEAD_STORAGE = "zb-workspace-header";
/** A little over the height change's own length (app/globals.css, `zb-ws-head` and the hero slot's 300 ms). */
export const WORKSPACE_HEAD_MOTION_MS = 320;

export interface WorkspaceHead {
  /** The project header and the reel are folded into one slim bar. */
  readonly collapsed: boolean;
  /** False until this browser's choice is read; until then the page is the server's, expanded. */
  readonly ready: boolean;
  /** The height is changing now: the hero is opening, or closing and still drawn (inert) above the bar. */
  readonly moving: boolean;
  /** The artist has folded or opened it during this visit, so the change is animated; a restore never is. */
  readonly pressed: boolean;
  readonly set: (collapsed: boolean) => void;
}

/**
 * THE PROJECT HEADER, FOLDED OR NOT (owner, 2026-11-22: "we should be able to collapse this section anytime yeah?
 * gives back more real estate if needed"). One choice per viewer, kept in this browser under one key, so it is the same
 * on every stage and every project and survives a reload. Storage can be missing or refuse (a private window, blocked
 * site data): the header then starts expanded and the choice lasts this visit. A reduced-motion viewer gets the change
 * at once; anyone else gets it over the hero's own transition, during which `moving` keeps the leaving hero drawn.
 */
export function useWorkspaceHead(): WorkspaceHead {
  const [collapsed, setCollapsed] = useState(false);
  const [ready, setReady] = useState(false);
  const [moving, setMoving] = useState(false);
  const [pressed, setPressed] = useState(false);
  const current = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* Before paint on a client mount; after a server render the no-flash script in app/layout.tsx has already hidden the
     hero for a folded viewer, so the read only swaps in the bar. */
  useLayoutEffect(() => {
    let stored = false;
    try { stored = window.localStorage.getItem(WORKSPACE_HEAD_STORAGE) === "collapsed"; } catch { /* expanded */ }
    current.current = stored;
    setCollapsed(stored);
    setReady(true);
    return () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  }, []);
  const set = useCallback((next: boolean) => {
    if (current.current === next) return;
    current.current = next;
    setCollapsed(next);
    setPressed(true);
    try { window.localStorage.setItem(WORKSPACE_HEAD_STORAGE, next ? "collapsed" : "expanded"); } catch { /* this visit only */ }
    try { if (typeof document !== "undefined") document.documentElement.dataset.zbWsHead = next ? "collapsed" : "expanded"; } catch { /* no document */ }
    let still = false;
    try { still = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { /* animated */ }
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (still) { setMoving(false); return; }
    setMoving(true);
    timer.current = setTimeout(() => { timer.current = null; setMoving(false); }, WORKSPACE_HEAD_MOTION_MS);
  }, []);
  return { collapsed, ready, moving, pressed, set };
}
