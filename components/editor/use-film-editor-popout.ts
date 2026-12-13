"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** The pop-out's window name: pressing Pop out again finds the same window instead of opening a second one. */
const POPOUT_NAME = "zb-film-monitor";
const POPOUT_FEATURES = "popup=yes,width=1280,height=800";

export interface FilmEditorPopout {
  /** The element in the popped-out window the monitor renders into; null while the monitor is in the Editor. */
  readonly target: HTMLElement | null;
  /** The popped-out window's inner size, for anything that places itself in it (the take stack). */
  readonly view: { readonly width: number; readonly height: number } | null;
  /** Why the window did not open (the browser blocked it), until the next press. */
  readonly refusal: string | null;
  readonly open: () => void;
  readonly close: () => void;
  readonly focus: () => void;
}

/**
 * THE MONITOR IN ITS OWN WINDOW (owner, 2026-12-09: "we also have no way of popping the video out to make it larger and
 * resizable ... put it on another screen and still work in the editor ... and do some of the other items as well,
 * retakes ... inside the popout"). An ordinary browser window, so it can be moved to another screen, resized, maximised
 * or made full screen there, that the Editor renders into from this same page: one React tree, so the playhead, the shot
 * on screen, a finished render and a new take reach it with nothing sent between windows, and its presses are the
 * Editor's own. It shares this page's origin (an empty window this page opened), so this page's stylesheets are copied
 * into it and its keys are handed to the Editor's own key handler.
 *
 * Closing either window docks the monitor back: the pop-out's own close, Bring it back, leaving Editor mode, or this
 * page going away.
 */
export function useFilmEditorPopout({ title, onKey }: { readonly title: string; readonly onKey?: (event: KeyboardEvent) => void }): FilmEditorPopout {
  const [popped, setPopped] = useState<{ readonly window: Window; readonly target: HTMLElement } | null>(null);
  const [view, setView] = useState<{ readonly width: number; readonly height: number } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  const titleRef = useRef(title);
  titleRef.current = title;

  const close = useCallback(() => {
    setPopped((current) => {
      if (current && !current.window.closed) current.window.close();
      return null;
    });
    setView(null);
  }, []);

  const open = useCallback(() => {
    setRefusal(null);
    if (popped && !popped.window.closed) { popped.window.focus(); return; }
    const host = typeof window !== "undefined" ? window : null;
    const opened = host?.open?.("", POPOUT_NAME, POPOUT_FEATURES) ?? null;
    if (!opened) { setRefusal("The browser blocked the pop-out window. Allow pop-ups for this site, then press Pop out again."); return; }
    const target = preparePopoutDocument(opened, titleRef.current);
    const size = () => setView({ width: opened.innerWidth || 1280, height: opened.innerHeight || 800 });
    opened.addEventListener("resize", size);
    opened.addEventListener("keydown", (event: KeyboardEvent) => keyRef.current?.(event));
    /* Its own close (or a reload there) docks the monitor back. */
    opened.addEventListener("pagehide", () => { setPopped(null); setView(null); });
    size();
    setPopped({ window: opened, target });
  }, [popped]);

  /* This page going away, or leaving Editor mode, closes the pop-out with it: nothing is left rendering nowhere. */
  useEffect(() => {
    if (!popped) return;
    const host = typeof window !== "undefined" ? window : null;
    const away = () => { if (!popped.window.closed) popped.window.close(); };
    host?.addEventListener?.("pagehide", away);
    return () => { host?.removeEventListener?.("pagehide", away); away(); };
  }, [popped]);

  useEffect(() => { if (popped && popped.window.document) popped.window.document.title = title; }, [popped, title]);

  return {
    target: popped?.target ?? null,
    view,
    refusal,
    open,
    close,
    focus: () => { if (popped && !popped.window.closed) popped.window.focus(); },
  };
}

/**
 * Makes the empty window look like this page: its stylesheets (linked ones by their absolute address, inline ones
 * copied), the page shell's classes and attributes (the theme lives there), and one element the monitor renders into,
 * carrying the Editor's own classes so its styles apply. Anything it finds there from an earlier pop-out is cleared.
 */
function preparePopoutDocument(popout: Window, title: string): HTMLElement {
  const doc = popout.document;
  const source = typeof document !== "undefined" ? document : null;
  doc.title = title;
  if (source) {
    for (const attribute of Array.from(source.documentElement.attributes)) doc.documentElement.setAttribute(attribute.name, attribute.value);
    doc.head.replaceChildren(...Array.from(source.querySelectorAll("link[rel='stylesheet'], style")).map((node) => {
      if (node instanceof HTMLLinkElement) {
        const link = doc.createElement("link");
        link.rel = "stylesheet";
        link.href = node.href;
        return link;
      }
      const style = doc.createElement("style");
      style.textContent = node.textContent;
      return style;
    }));
    doc.body.className = source.body.className;
  }
  doc.documentElement.style.height = "100%";
  doc.body.style.height = "100%";
  doc.body.style.margin = "0";
  const target = doc.createElement("div");
  target.setAttribute("data-film-editor", "");
  target.setAttribute("data-film-popout", "");
  target.className = "zb-fe flex h-full min-h-0 flex-col";
  doc.body.replaceChildren(target);
  return target;
}
