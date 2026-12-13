"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { LabChainView } from "@/lib/lab/lab-chain-contract";
import type { LabUpscalePlan } from "@/lib/lab/lab-upscale-server";
import { LabSourcePicker, type LabSourceChoice } from "@/components/rnd/lab/source-picker";
import { LabChainShelf } from "@/components/rnd/lab/chain-shelf";
import { SECTION_LABEL, SectionLabel } from "@/components/ui/primitives";

/**
 * UPSCALE: the owner's "no thinking" tool. "Here is a complete video or a
 * shot, upscale it, no thinking ... I DO NOT CARE ABOUT SPEED, I CARE ABOUT
 * QUALITY."
 *
 * One well (drop a clip or a picture, or pick a shot's clip, an export or a
 * Lab result), 2x or 4K, and ONE big button. There is no prompt field and no
 * Director. The engine sits in a closed disclosure: Master only by default
 * (CPU: a lanczos resample and a 10-bit master, audio copied bit for bit), the
 * LTX x2 detail pass where this machine runs it (its window ceiling measured
 * from one watched first window on the Spark, 2026-09-26), and the engines
 * not installed yet, each with exactly what it is missing and nothing to
 * press.
 *
 * The plan is asked for whenever a choice changes (POST
 * /api/lab/upscale/plan, a read), shown in full, and its digest goes back with
 * Improve, so what runs is what was shown. The result lands beside the source
 * as a new file; a shot's clip becomes a candidate on the shot.
 *
 * IN STEPS, FOR A FIRST VISIT (2026-11-15): one sentence on what the tool does,
 * then the clip or picture, then the size, with the engine under "Advanced".
 * The plan is the "what will happen" box, led by one plain line (this size in,
 * that size out, where it runs). Improve lights only when the plan is ready, and
 * the line above it always says why it is not: nothing chosen yet, the source
 * still being read, or the plan's own refusal in its own words.
 */

type Engine = "master" | "ltx-pixel-x2";
type Target = "2x" | "4k";

const TARGET_WORDS: Readonly<Record<Target, { label: string; hint: string }>> = Object.freeze({
  "2x": { label: "2x", hint: "twice the width and height" },
  "4k": { label: "4K", hint: "3840 × 2160, or 2160 × 3840 for a tall clip" },
});

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

/** One numbered step of the form, as Ladders draws them. */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="flex items-center gap-2 text-meta font-semibold text-fg">
        <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/50 text-2xs text-accent">{n}</span>
        {title}
      </p>
      <div className="min-w-0 space-y-1.5 pl-7">{children}</div>
    </div>
  );
}

export function LabUpscaleTab({
  sourceHandoff,
  onSourceHandoffConsumed,
}: {
  sourceHandoff?: LabSourceChoice | null;
  onSourceHandoffConsumed?: () => void;
}) {
  const [source, setSource] = useState<LabSourceChoice | null>(null);
  const [target, setTarget] = useState<Target>("4k");
  const [engine, setEngine] = useState<Engine>("master");
  const [firstWindowOnly, setFirstWindowOnly] = useState(true);
  const [plan, setPlan] = useState<LabUpscalePlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chains, setChains] = useState<LabChainView[]>([]);
  const [started, setStarted] = useState<string | null>(null);

  useEffect(() => {
    if (!sourceHandoff) return;
    setSource(sourceHandoff);
    onSourceHandoffConsumed?.();
  }, [sourceHandoff, onSourceHandoffConsumed]);

  const loadChains = async () => {
    try {
      const response = await fetch("/api/lab/upscale", { cache: "no-store" });
      if (!response.ok) return;
      setChains(((await response.json()) as { chains: LabChainView[] }).chains);
    } catch {
      /* the next poll tries again */
    }
  };

  const running = chains.some((chain) => chain.status === "running");
  useEffect(() => {
    void loadChains();
    if (!running) return;
    const timer = setInterval(() => void loadChains(), 5_000);
    return () => clearInterval(timer);
  }, [running]);

  const request = source ? { source: source.descriptor, target, engine, firstWindowOnly: engine === "ltx-pixel-x2" && firstWindowOnly } : null;

  useEffect(() => {
    if (!request) {
      setPlan(null);
      setPlanError(null);
      return;
    }
    let cancelled = false;
    setPlanning(true);
    fetch("/api/lab/upscale/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response));
        const body = (await response.json()) as { plan: LabUpscalePlan };
        if (!cancelled) { setPlan(body.plan); setPlanError(null); }
      })
      .catch((cause) => { if (!cancelled) { setPlan(null); setPlanError(cause instanceof Error ? cause.message : String(cause)); } })
      .finally(() => { if (!cancelled) setPlanning(false); });
    return () => { cancelled = true; };
  }, [source?.descriptor ? JSON.stringify(source.descriptor) : null, target, engine, firstWindowOnly]);

  const improve = async () => {
    if (!request || !plan?.planSha256) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/lab/upscale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...request, planSha256: plan.planSha256 }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { chain: LabChainView };
      setChains((current) => [body.chain, ...current.filter((chain) => chain.chainId !== body.chain.chainId)]);
      setStarted(body.chain.chainId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  };

  const ltx = plan?.engines.find((entry) => entry.id === "ltx-pixel-x2") ?? null;
  /* Why Improve is not lit, always said beside it: nothing chosen, the source still being read, or the plan's own refusal. */
  const refusal = planError ?? plan?.refusal ?? null;
  const why = submitting ? null
    : !source ? "Choose a clip or a picture first (step 1)."
      : planning || (!plan && !planError) ? "Reading the source…"
        : refusal ?? (plan?.planSha256 ? null : "This plan cannot start.");
  const outSize = plan ? (plan.firstWindowOnly && plan.model ? plan.model.outputSize : plan.geometry?.output ?? plan.model?.outputSize ?? null) : null;
  return (
    <div className="space-y-3">
      <p className="max-w-4xl text-meta leading-relaxed text-fg/90">
        Make a bigger copy of a clip or a picture. It is written as a new file beside the original, which is never changed.
        <span className="text-muted"> Start by choosing what to upscale; a clip in Runs can be sent here with its Upscale this button.</span>
      </p>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
        <section className="min-w-0 space-y-4 rounded-lg border border-line bg-panel/60 p-3">
          <Step n={1} title="The clip or picture">
            <LabSourcePicker accept="video-or-image" value={source} onChange={setSource} idPrefix="lab-upscale-source" />
          </Step>

          <Step n={2} title="How big">
            <div className="grid grid-cols-2 gap-2">
              {(["2x", "4k"] as const).map((option) => (
                <button key={option} type="button" aria-pressed={target === option} onClick={() => setTarget(option)} className={cn("focusable rounded-lg border px-3 py-2.5 text-left", target === option ? "border-accent/70 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>
                  <span className="block text-sm font-semibold">{TARGET_WORDS[option].label}</span>
                  <span className="block text-2xs font-normal text-muted">{TARGET_WORDS[option].hint}</span>
                </button>
              ))}
            </div>
          </Step>

          <details className="rounded border border-line/70 bg-bg/40">
            <summary className="cursor-pointer px-2 py-1.5 text-meta text-muted">
              Advanced · engine: <span className="text-fg">{engine === "master" ? "Master only" : "LTX detail x2"}</span>
            </summary>
            <div className="space-y-2 px-2 pb-2">
              {(plan?.engines ?? []).length === 0 && <p className="text-2xs text-muted">The engines this machine offers are listed once a clip or a picture is chosen. Master only needs no GPU.</p>}
              {(plan?.engines ?? []).map((entry) => (
                <label key={entry.id} className={cn("flex gap-2 rounded border px-2 py-1.5 text-meta", entry.available ? "border-line" : "border-line/40 opacity-60")}>
                  <input type="radio" name="lab-upscale-engine" value={entry.id} checked={engine === entry.id} disabled={!entry.available} onChange={() => setEngine(entry.id)} className="mt-0.5" />
                  <span className="space-y-0.5">
                    <span className="block font-semibold text-fg">{entry.label}{entry.unmeasured ? " · unmeasured" : ""}</span>
                    <span className="block leading-relaxed text-muted">{entry.note}</span>
                    {entry.refusal && <span className="block text-warm">{entry.refusal}</span>}
                  </span>
                </label>
              ))}
              {engine === "ltx-pixel-x2" && ltx?.available && (
                <label className="flex items-start gap-2 text-meta text-fg/90">
                  <input type="checkbox" checked={firstWindowOnly} onChange={(event) => setFirstWindowOnly(event.target.checked)} className="mt-0.5" />
                  <span>First window only: the one watched window that measures what fits. Its output is the result; nothing is joined or mastered.</span>
                </label>
              )}
              <div className="space-y-1 border-t border-line/60 pt-2 text-2xs leading-relaxed text-muted">
                <p className="font-semibold uppercase tracking-wider">Not installed yet</p>
                {(plan?.unavailable ?? []).map((entry) => (
                  <div key={entry.id}>
                    <p className="text-fg/80">{entry.label}</p>
                    <ul className="list-disc pl-4">
                      {entry.missing.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </details>

          {plan && !plan.refusal && (
            <div data-upscale-plan="" className="space-y-1 rounded border border-line/70 bg-bg/40 p-2 text-meta leading-relaxed text-fg/90">
              <p className={SECTION_LABEL}>What will happen</p>
              <p className="text-fg">
                {`This ${plan.source.facts.width}x${plan.source.facts.height} ${plan.source.mediaKind === "video" ? "clip" : "picture"} becomes ${outSize ? `${outSize.width}x${outSize.height}` : "a larger copy"}${plan.engine === "master" ? ", on the CPU." : plan.firstWindowOnly ? ": its first window only, on the GPU." : ", one window at a time on the GPU, then mastered."}`}
              </p>
              <div className="space-y-1 text-2xs text-muted">
                <p>
                  {plan.source.facts.width}x{plan.source.facts.height}
                  {plan.source.facts.frames ? ` · ${plan.source.facts.frames} frames` : ""}
                  {plan.source.facts.fps ? ` · ${plan.source.facts.fps} fps` : ""}
                  {plan.source.mediaKind === "video" ? ` · ${plan.source.facts.audioCodec ? `${plan.source.facts.audioCodec} audio` : "no audio"}` : ""}
                </p>
                {plan.geometry && <p>{plan.geometry.note}</p>}
                {plan.model && (
                  <>
                    <p>
                      Read at {plan.model.readAt}px, out at {plan.model.outputSize.width}x{plan.model.outputSize.height} ·
                      {" "}{plan.model.windows.length} window{plan.model.windows.length === 1 ? "" : "s"} of up to {plan.model.windowFrames} frames ·
                      {" "}largest {plan.model.largestWindowPositions.toLocaleString("en-US")} of {plan.model.ceiling.positions.toLocaleString("en-US")} latent positions
                      {" "}<span className={plan.model.ceiling.status === "unmeasured" ? "text-warm" : "text-good"}>({plan.model.ceiling.status})</span>
                    </p>
                    <p>Words the upscaler binds: {plan.model.prompt.from} · {plan.model.prompt.bytes} bytes</p>
                    {plan.model.prompt.text && <pre className="max-h-20 overflow-auto whitespace-pre-wrap break-words rounded border border-line/60 bg-bg/70 p-1.5 font-mono text-2xs">{plan.model.prompt.text}</pre>}
                  </>
                )}
                {plan.master && <p>{plan.master.container === "png" ? "A lossless PNG." : `Master: ${plan.master.encoder ?? "no 10-bit encoder"}, ${plan.master.container}. ${plan.master.note}`}</p>}
                <p className="break-all">Written beside the source, never over it: {plan.outputFolder}</p>
              </div>
            </div>
          )}

          {why && <p id="lab-upscale-why" className={cn("text-meta", refusal && source && !planning ? "text-warm" : "text-muted")}>{why}</p>}
          {error && <p className="text-meta text-danger">{error}</p>}
          <button type="button" onClick={() => void improve()} disabled={!plan?.planSha256 || submitting || planning} aria-describedby={why ? "lab-upscale-why" : undefined} className="focusable inline-flex h-12 w-full items-center justify-center rounded-lg bg-accent text-base font-semibold text-bg hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-50">
            {submitting ? "Starting…" : "Improve"}
          </button>
          <p className="text-2xs leading-relaxed text-muted">
            The master runs on the CPU; the LTX pass runs one window at a time in the one GPU queue, behind any production work. A new file every time; the source is re-hashed at the end to prove it was not touched.
          </p>
        </section>

        <section className="min-w-0 space-y-2">
          <SectionLabel as="h3">Upscales</SectionLabel>
          <LabChainShelf
            chains={chains}
            follow={started}
            onChanged={(next) => setChains((current) => current.map((entry) => entry.chainId === next.chainId ? next : entry))}
            empty={
              <div className="rounded-lg border border-dashed border-line bg-panel/40 px-4 py-6 text-center">
                <p className="text-xs font-semibold text-fg/90">Nothing upscaled yet.</p>
                <p className="mx-auto mt-1 max-w-md text-meta leading-relaxed text-muted">Choose a clip or a picture, pick 2x or 4K and press Improve. Each upscale appears here while it works, then with a before-and-after wipe to judge it at full size; earlier upscales wait as tiles underneath.</p>
              </div>
            }
          />
        </section>
      </div>
    </div>
  );
}
