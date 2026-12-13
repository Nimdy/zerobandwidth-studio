"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { OVERLAY } from "@/components/ui/primitives";

/**
 * Theme switcher: ZeroBandwidth (default, logo-derived) ↔ Midnight Ocean (the
 * original palette), plus a custom background color that overrides --color-bg
 * on top of either theme. Persists to localStorage; the root layout's boot
 * script applies both before first paint so there's no theme flash.
 */

const THEMES = [
  {
    id: "zerobandwidth",
    label: "ZeroBandwidth",
    hint: "Indigo night · cyan + violet signal (default)",
    swatch: ["#050821", "#22ccff", "#c05cff"],
  },
  {
    id: "midnight",
    label: "Midnight Ocean",
    hint: "The original deep-navy cockpit",
    swatch: ["#020617", "#00c8ff", "#d85cff"],
  },
] as const;

type ThemeId = (typeof THEMES)[number]["id"];

function applyTheme(theme: ThemeId, customBg: string | null) {
  const root = document.documentElement;
  if (theme === "zerobandwidth") delete root.dataset.theme;
  else root.dataset.theme = theme;
  if (customBg) root.style.setProperty("--color-bg", customBg);
  else root.style.removeProperty("--color-bg");
}

export function ThemeSwitcher() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeId>("zerobandwidth");
  const [customBg, setCustomBg] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Adopt whatever the boot script applied.
  useEffect(() => {
    try {
      const t = localStorage.getItem("zb-theme");
      if (t === "midnight") setTheme("midnight");
      const bg = localStorage.getItem("zb-custom-bg");
      if (bg) setCustomBg(bg);
    } catch {
      /* private mode */
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function pickTheme(id: ThemeId) {
    setTheme(id);
    applyTheme(id, customBg);
    try {
      localStorage.setItem("zb-theme", id);
    } catch {}
  }

  function pickBg(color: string | null) {
    setCustomBg(color);
    applyTheme(theme, color);
    try {
      if (color) localStorage.setItem("zb-custom-bg", color);
      else localStorage.removeItem("zb-custom-bg");
    } catch {}
  }

  /* The header's theme orb: the chosen theme's own colours (and a custom ground, when one is set) as a small planet. */
  const swatch = THEMES.find((t) => t.id === theme)?.swatch ?? THEMES[0].swatch;
  const orb = `conic-gradient(from 210deg, ${swatch[1]}, ${swatch[2]}, ${customBg ?? swatch[0]} 70%, ${swatch[1]})`;

  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title="Theme"
        aria-label="Theme"
        aria-expanded={open}
        className="zb-hdr-chip focusable grid size-9 place-items-center rounded-full"
      >
        <span aria-hidden="true" className="size-5 rounded-full shadow-[0_0_14px_-3px_var(--color-accent)] ring-1 ring-inset ring-white/25" style={{ background: orb }} />
      </button>
      {open && (
        <div className={cn(OVERLAY, "zb-hdr-pop absolute right-0 top-full z-40 mt-2.5 w-64 max-w-[calc(100vw-2rem)] space-y-2 p-2.5 text-xs")}>
          <div className="px-0.5 text-2xs font-semibold uppercase tracking-[0.3em] text-accent">Theme</div>
          {THEMES.map((t) => (
            <button
              key={t.id}
              onClick={() => pickTheme(t.id)}
              className={cn(
                "focusable flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors duration-150 motion-reduce:transition-none",
                theme === t.id
                  ? "border-accent/60 bg-accent/10"
                  : "border-line hover:border-line-strong",
              )}
            >
              <span className="flex shrink-0 overflow-hidden rounded-full border border-line">
                {t.swatch.map((c) => (
                  <span key={c} className="size-3" style={{ background: c }} />
                ))}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-fg">{t.label}</span>
                <span className="block truncate text-2xs text-muted">{t.hint}</span>
              </span>
              {theme === t.id && <span className="text-accent">✓</span>}
            </button>
          ))}

          <div className="border-t border-line pt-2">
            <div className="mb-1.5 px-0.5 text-2xs font-semibold uppercase tracking-[0.3em] text-muted">
              Background color
            </div>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={customBg ?? (theme === "midnight" ? "#020617" : "#050821")}
                onChange={(e) => pickBg(e.target.value)}
                title="Pick a custom console background"
                className="focusable h-8 w-12 cursor-pointer rounded border border-line bg-transparent"
              />
              <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted">
                {customBg ?? "theme default"}
              </span>
              {customBg && (
                <button
                  onClick={() => pickBg(null)}
                  className="focusable rounded border border-line px-1.5 py-0.5 text-2xs text-muted hover:text-fg"
                >
                  reset
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
