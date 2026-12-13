"use client";
import { useEffect, useState } from "react";
import { Portal } from "@/components/ui/portal";
import { Badge, Button, Panel, PanelTitle, Spinner } from "@/components/ui/primitives";
import {
  cancelVariations,
  getRenderStatusRaw,
  pickShotKeyframe,
  renderVariations,
  viewUrl,
} from "@/lib/api-client";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";

interface Variant {
  promptId: string;
  seed: number;
  phase: "queued" | "rendering" | "completed" | "failed" | "unknown";
  output: ComfyRef | null;
}

/**
 * Keyframe variations, ARMED not auto-fired: pick how many takes (1-4), see
 * the cost, then Start — a mis-click costs nothing. Cancel (or ✕/backdrop)
 * dequeues whatever hasn't finished.
 */
export function VariationsModal({
  project,
  shot,
  onPicked,
  onClose,
}: {
  project: Project;
  shot: Shot;
  onPicked: (shot: Shot) => void;
  onClose: () => void;
}) {
  const [count, setCount] = useState(4);
  const [started, setStarted] = useState(false);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  async function start() {
    setStarted(true);
    setError(null);
    try {
      const { variations } = await renderVariations(project.id, shot.id, count);
      setVariants(variations.map((v) => ({ ...v, phase: "queued", output: null })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start variations.");
      setStarted(false);
    }
  }

  /** Leaving the modal cancels anything still queued/rendering. */
  function leave() {
    const pending = variants
      .filter((v) => v.phase !== "completed" && v.phase !== "failed")
      .map((v) => v.promptId);
    if (pending.length) void cancelVariations(pending);
    onClose();
  }

  // Poll each pending variant.
  const pendingKey = variants
    .filter((v) => v.phase !== "completed" && v.phase !== "failed")
    .map((v) => v.promptId)
    .join("|");
  useEffect(() => {
    if (!pendingKey) return;
    let alive = true;
    const iv = setInterval(async () => {
      const pend = variants.filter((v) => v.phase !== "completed" && v.phase !== "failed");
      for (const v of pend) {
        try {
          const st = await getRenderStatusRaw(v.promptId);
          if (!alive) return;
          setVariants((vs) =>
            vs.map((x) =>
              x.promptId === v.promptId
                ? {
                    ...x,
                    phase: st.phase === "candidate-ready" ? "unknown" : st.phase,
                    output: st.output ?? x.output,
                  }
                : x,
            ),
          );
        } catch {
          /* keep polling */
        }
      }
    }, 2500);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [pendingKey, variants]);

  async function pick(v: Variant) {
    if (!v.output) return;
    setPicking(v.promptId);
    try {
      // Trusted render-state transition: the server sets keyframe + seed and
      // resets to keyframe_ready (the old clip no longer matches the new still).
      const updated = await pickShotKeyframe(project.id, shot.id, v.output, v.seed);
      onPicked(updated);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to pick variation.");
      setPicking(null);
    }
  }

  const doneCount = variants.filter((v) => v.phase === "completed").length;
  const pendingCount = variants.filter(
    (v) => v.phase !== "completed" && v.phase !== "failed",
  ).length;

  return (
    <Portal><div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={leave}>
      {/* Card doesn't forward onClick — wrap it so inside-clicks don't hit the backdrop. */}
      <div className="w-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
      <Panel className="w-full p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <PanelTitle as="h3">Keyframe variations · {shot.label}</PanelTitle>
            {started && (
              <Badge tone="accent">
                {doneCount}/{variants.length || count} ready
              </Badge>
            )}
          </div>
          <button className="text-muted hover:text-fg" onClick={leave}>✕</button>
        </div>

        {!started ? (
          <div className="space-y-3">
            <p className="text-meta text-muted">
              Takes on the same prompt with different seeds. Click one afterwards to
              lock it as this shot's keyframe. Nothing renders until you hit Start.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-meta uppercase tracking-wider text-muted">Takes</span>
              {[1, 2, 3, 4].map((n) => (
                <Button
                  key={n}
                  variant="chip"
                  size="sm"
                  selected={count === n}
                  onClick={() => setCount(n)}
                  className="w-9 font-mono"
                >
                  {n}
                </Button>
              ))}
              <span className="text-meta text-muted">≈ {count * 15}s on a warm model</span>
              <div className="ml-auto flex items-center gap-2">
                <Button variant="primary" size="sm" onClick={start}>
                  ✨ Generate {count} take{count === 1 ? "" : "s"}
                </Button>
                <Button variant="ghost" size="sm" onClick={onClose}>
                  Cancel
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <p className="mb-3 text-meta text-muted">
              Click a finished take to lock it as this shot's keyframe.
            </p>
            {error && (
              <p className="mb-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(variants.length ? variants : Array.from({ length: count })).map((v, i) => {
                const variant = v as Variant | undefined;
                return (
                  <button
                    key={variant?.promptId ?? i}
                    type="button"
                    onClick={() => variant && pick(variant)}
                    disabled={!variant?.output || !!picking}
                    className="group relative aspect-[3/4] overflow-hidden rounded-lg border border-line bg-black/40 hover:border-accent disabled:cursor-default"
                  >
                    {variant?.output ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img data-zoom src={viewUrl(variant.output)} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="grid h-full place-items-center text-meta text-muted">
                        {variant?.phase === "failed" ? "failed" : <Spinner />}
                      </div>
                    )}
                    {variant?.output && (
                      <div className="absolute inset-0 hidden items-center justify-center bg-black/50 group-hover:flex">
                        <span className="rounded-md bg-accent px-2 py-1 text-meta font-medium text-bg">
                          {picking === variant.promptId ? "…" : "Use this"}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
            {pendingCount > 0 && (
              <div className="mt-3 flex justify-end">
                <Button variant="danger" size="sm" onClick={leave}>
                  ■ Cancel remaining ({pendingCount})
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>
      </div>
    </div></Portal>
  );
}
