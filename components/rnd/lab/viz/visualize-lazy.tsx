"use client";

import { useEffect, useState, type ComponentType } from "react";
import type { LabVisualizeProps } from "@/components/rnd/lab/viz/visualize-root";

/**
 * THE VISUALIZE TAB, LOADED WHEN IT IS OPENED.
 *
 * The tab and its renderers are a chunk of their own (about 34 KB gzipped,
 * the WebGL2 and Canvas2D stages a further split inside it), fetched the
 * first time the tab is chosen, so the rest of the Lab never carries them.
 * A plain dynamic import: the bundler splits it and nothing else is needed.
 *
 * ONE SENTENCE FOR A FIRST VISIT (2026-11-15): while no take is open in the
 * one-take view, the tab says what it shows and how a take gets here, above
 * whatever is still loading. With a take open it says nothing, so the held
 * stage keeps every row it is fitted to.
 */
export function LabVisualizeTabLazy(props: LabVisualizeProps) {
  const [Tab, setTab] = useState<ComponentType<LabVisualizeProps> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    import("@/components/rnd/lab/viz/visualize-root").then(
      (module) => { if (alive) setTab(() => module.LabVisualize); },
      (cause) => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)); },
    );
    return () => { alive = false; };
  }, []);
  const intro = (props.mode ?? "take") === "take" && !props.initialRunId ? (
    <p data-visualize-intro="" className="max-w-4xl text-meta leading-relaxed text-fg/90">
      Visualize shows how one finished clip was made, step by step, read from its own record and its pixels; it changes nothing.
      <span className="text-muted"> Pick a take below, or open one in Runs and press Open in Visualize. The whole film and the machine are the other two views.</span>
    </p>
  ) : null;
  const body = error
    ? <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-4 text-meta text-danger">Visualize could not load: {error}</p>
    : !Tab
      ? <p className="rounded-lg border border-line bg-panel/40 px-3 py-6 text-center text-meta text-muted">Loading Visualize…</p>
      : <Tab {...props} />;
  if (!intro) return body;
  return (
    <div className="space-y-2">
      {intro}
      {body}
    </div>
  );
}
