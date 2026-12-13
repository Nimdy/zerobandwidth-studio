"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/overlay";
import { Icon, type IconName } from "@/components/ui/icon";

const CMDK_EVENT = "cockpit:command-palette";

interface Command {
  id: string;
  label: string;
  section: string;
  icon: IconName;
  keywords?: string;
  run: () => void;
}

/**
 * Header button that opens the palette (for mouse users / discoverability). A glass chip in the header's language:
 * the search glass, "Search" where the header has room, and the shortcut.
 */
export function CommandPaletteTrigger() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(CMDK_EVENT))}
      title="Command palette (⌘K)"
      aria-label="Open command palette"
      className="zb-hdr-chip focusable flex h-9 items-center gap-2 rounded-full px-2.5 text-muted hover:text-fg sm:px-3 2xl:min-w-40"
    >
      <Icon name="search" size={14} />
      <span className="hidden text-xs 2xl:inline">Search</span>
      <kbd className="ml-auto hidden rounded px-1.5 py-0.5 font-sans text-2xs tracking-wide text-muted ring-1 ring-inset ring-line sm:inline">⌘K</kbd>
    </button>
  );
}

/**
 * Global command palette (⌘K / Ctrl-K). One keystroke to jump anywhere or fire a
 * global action, from any page — mounted once in the root layout. Reuses the
 * `Modal` primitive (Portal / Esc / focus-trap / scroll-lock) and the icon set.
 * Navigation-first; the registry is a plain array, so new commands are a one-line
 * add (page-scoped actions can register later via a context if we want them).
 */
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  // ⌘K / Ctrl-K toggles the palette from anywhere; the header trigger dispatches
  // a custom event so it doesn't need a shared store to reach this state.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    const onEvent = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(CMDK_EVENT, onEvent);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(CMDK_EVENT, onEvent);
    };
  }, []);

  const close = useCallback(() => setOpen(false), []);

  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => {
      close();
      router.push(href);
    };
    return [
      /*
       * KEPT IN STEP WITH nav-links.tsx, 2026-08-23.
       *
       * This list had drifted in both directions at once. It omitted /studio --
       * the FIRST nav item and the surface the rebuild is happening on -- along
       * with /system and /guide, so the palette could not reach the newest pages
       * at all. And it offered "Characters" and "Locations" as though they were
       * destinations: both are bare redirect() stubs into Canvas
       * (app/characters/page.tsx, app/locations/page.tsx), so choosing one cost a
       * 307 and landed somewhere with a different name.
       *
       * They now point at the Canvas tab directly and say so. The old /characters
       * and /locations URLs still redirect for anything already linking them --
       * that is what those stubs are for -- but nothing in the app should be
       * routing a producer through a redirect to reach a tab.
       */
      { id: "nav-projects", label: "Projects", section: "Go to", icon: "film", run: go("/projects") },
      { id: "nav-signal", label: "Signal Lab", section: "Go to", icon: "music", keywords: "music generate track", run: go("/signal") },
      { id: "nav-canvas", label: "Canvas Studio", section: "Go to", icon: "layers", keywords: "assets characters items", run: go("/canvas") },
      { id: "nav-characters", label: "Canvas · Characters", section: "Go to", icon: "user", keywords: "cast people", run: go("/canvas?tab=characters") },
      { id: "nav-locations", label: "Canvas · Locations", section: "Go to", icon: "pin", keywords: "places settings", run: go("/canvas?tab=locations") },
      { id: "nav-styles", label: "Styles", section: "Go to", icon: "grid", keywords: "style playground library look tags cyberpunk cartoon render proof", run: go("/styles") },
      { id: "nav-templates", label: "Templates", section: "Go to", icon: "grid", keywords: "workflows comfy", run: go("/templates") },
      { id: "nav-models", label: "Models", section: "Go to", icon: "box", keywords: "weights loras", run: go("/models") },
      { id: "nav-rnd", label: "R&D Lab", section: "Go to", icon: "award", keywords: "experiment lab image video text upscale engines findings register notebook evidence what works", run: go("/rnd") },
      { id: "nav-forensics", label: "R&D · Forensics Lab", section: "Go to", icon: "activity", keywords: "case evidence metadata provenance container forensic receipt analysis", run: go("/rnd/forensics") },
      { id: "nav-riemann", label: "R&D · Riemann Lab", section: "Go to", icon: "activity", keywords: "riemann zeta research discover experiments exports", run: go("/rnd/riemann") },
      { id: "nav-rnd-runs", label: "R&D Lab · Runs", section: "Go to", icon: "award", keywords: "lab gallery recipe reproduce star", run: go("/rnd?tab=runs") },
      { id: "nav-runs", label: "Generation receipts", section: "Go to", icon: "list", keywords: "runs generation receipt glass box evidence run history", run: go("/runs") },
      { id: "nav-telemetry", label: "Telemetry", section: "Go to", icon: "activity", keywords: "metrics forensics anomalies", run: go("/telemetry") },
      { id: "nav-logs", label: "Logs", section: "Go to", icon: "list", keywords: "activity trace errors", run: go("/logs") },
      { id: "nav-director-brain", label: "Director Brain", section: "Go to", icon: "search", keywords: "director turns trace glass box replay route checks evidence", run: go("/director") },
      { id: "nav-system", label: "System", section: "Go to", icon: "refresh", keywords: "hardware services restart vram gpu", run: go("/system") },
      /* The studio guide and its sibling the API reference (2026-11-22), in the nav's order. */
      { id: "nav-docs", label: "Docs · Studio guide", section: "Go to", icon: "clapperboard", keywords: "help guide manual how to stages brief look references board still motion edit export editor mode keys shortcuts lab", run: go("/docs") },
      { id: "nav-api", label: "API reference", section: "Go to", icon: "command", keywords: "api routes endpoints http json developer docs", run: go("/docs/api") },
      { id: "nav-about", label: "About", section: "Go to", icon: "user", keywords: "thanks credits ltx comfyui licence license github website zerobandwidth", run: go("/about") },
      {
        id: "act-comfy",
        label: "Open ComfyUI",
        section: "Actions",
        icon: "external",
        keywords: "render server 8188",
        run: () => {
          close();
          window.open("http://127.0.0.1:8188", "_blank", "noopener");
        },
      },
    ];
  }, [router, close]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return commands;
    return commands.filter((c) =>
      `${c.label} ${c.section} ${c.keywords ?? ""}`.toLowerCase().includes(s),
    );
  }, [q, commands]);

  // Reset selection when the query or open-state changes; clamp to range.
  useEffect(() => setActive(0), [q, open]);

  // Keep the highlighted row in view as you arrow through a long list.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      filtered[active]?.run();
    }
  }

  return (
    <Modal open={open} onClose={close} className="max-w-xl overflow-hidden p-0" labelledBy="cmdk-input">
      <div className="flex items-center gap-2 border-b border-line px-3">
        <Icon name="search" className="shrink-0 text-muted" />
        <input
          id="cmdk-input"
          data-autofocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Jump to a page or run a command…"
          className="w-full bg-transparent py-3 text-sm text-fg outline-none placeholder:text-muted"
          autoComplete="off"
          spellCheck={false}
        />
        <kbd className="shrink-0 rounded border border-line px-1.5 py-0.5 text-2xs text-muted">esc</kbd>
      </div>
      <ul ref={listRef} className="max-h-80 overflow-y-auto p-1.5">
        {filtered.map((c, i) => {
          const first = i === 0 || filtered[i - 1].section !== c.section;
          return (
            <li key={c.id} data-idx={i}>
              {first && (
                <div className="px-2 pb-1 pt-2 text-2xs font-medium uppercase tracking-wider text-muted">
                  {c.section}
                </div>
              )}
              <button
                type="button"
                onClick={c.run}
                onMouseMove={() => setActive(i)}
                className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
                  i === active ? "bg-accent/15 text-fg" : "text-muted"
                }`}
              >
                <Icon name={c.icon} className={i === active ? "text-accent" : "text-muted"} />
                <span className="flex-1 truncate text-fg">{c.label}</span>
                {i === active && <Icon name="enter" size={13} className="text-muted" />}
              </button>
            </li>
          );
        })}
        {filtered.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-muted">No commands match “{q}”.</li>
        )}
      </ul>
    </Modal>
  );
}
