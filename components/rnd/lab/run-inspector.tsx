"use client";

import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { LabRunListing } from "@/lib/lab/lab-store";
import { LabEarlyFaceObservations } from "@/components/rnd/lab/early-face-observations";
import { LabRecipeFactList, labRecipeSource, labRecipeValue, useLabRecipe } from "@/components/rnd/lab/recipe-card";
import { Fact, SectionLabel, WELL } from "@/components/ui/primitives";
import { LoadingLine, Notice, RunState, SectionTabs, WorkbenchPanel } from "@/components/ui/workbench";

/**
 * THE EXECUTED RECIPE: the selected Run's evidence, beside it (owner, 2026-11-11: "summary first ... executed prompt
 * separated from the draft prompt ... preserve all receipt and provenance access; collapsible").
 *
 * Everything here is read from the Run's receipt (`GET /api/lab/recipe/[runId]`, the recipe card's own read) and its
 * ledger row, never from the form, so it does not change while the Current Draft is edited. Four sections:
 *   Overview   its state, package and revision, seeds, timing, memory policy and output
 *   Recipe     the executed prompt byte for byte, the Declared Slots bound and every noise seed
 *   Execution  the executed graph's nodes: weights, sampling, conditioning, output, other
 *   Evidence   input and output digests, early face measurements, the receipt and the whole recipe as JSON
 * Collapsed, it is one button; the choice is remembered in this browser only (a convenience, inside try/catch).
 */

type Section = "overview" | "recipe" | "execution" | "evidence";
const SECTIONS: readonly { readonly id: Section; readonly label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "recipe", label: "Recipe" },
  { id: "execution", label: "Execution" },
  { id: "evidence", label: "Evidence" },
];

const OPEN_KEY = "zb.rnd.lab.inspector";

export function readLabInspectorOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

export function rememberLabInspectorOpen(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    /* only the convenience is lost */
  }
}

function when(iso: string | null): string {
  if (!iso) return "not recorded";
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/**
 * `run` is the selected Run's latest ledger read (its state moves while it renders, and the recipe is read again when
 * it does); null while the Selected Run is still being read.
 */
export function LabRunInspector({ runId, run, open, onOpenChange, held = "2xl" }: {
  runId: string;
  run: LabRunListing | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Held in view beside the take (the default), or not where its column already scrolls (the workbench rail). */
  held?: boolean | "2xl";
}) {
  const [section, setSection] = useState<Section>("overview");
  const [copied, setCopied] = useState(false);
  const { recipe, error } = useLabRecipe(runId, run?.status);

  if (!open) {
    return (
      <aside aria-label="Executed Recipe" data-workbench-panel="lab-inspector" className="min-w-0">
        <button type="button" aria-expanded={false} aria-controls="lab-inspector" onClick={() => onOpenChange(true)} className="focusable flex w-full items-center justify-center gap-2 rounded-lg border border-line bg-panel/60 px-3 py-2 text-meta font-semibold text-muted hover:border-line-strong hover:text-fg 2xl:h-40 2xl:w-9 2xl:px-0 2xl:[writing-mode:vertical-rl]">
          Executed Recipe <span aria-hidden>‹</span>
        </button>
      </aside>
    );
  }

  const copy = async () => {
    if (!recipe) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(recipe, null, 2));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const slotLine = recipe ? recipe.bindings.filter((binding) => binding.slot !== "prompt" && binding.slot !== "negativePrompt") : [];
  const negative = recipe?.bindings.find((binding) => binding.slot === "negativePrompt");
  return (
    <WorkbenchPanel
      as="aside"
      id="lab-inspector"
      held={held}
      title="Executed Recipe"
      meta={<span className="font-mono text-2xs text-muted">Run {runId.slice(0, 8)}</span>}
      actions={<button type="button" aria-expanded aria-controls="lab-inspector" onClick={() => onOpenChange(false)} className="focusable rounded px-1.5 py-0.5 text-meta text-muted hover:text-fg">Hide <span aria-hidden>›</span></button>}
    >
      {error ? (
        <Notice tone="error" announce="none" title="The receipt could not be read">{error}</Notice>
      ) : !recipe ? (
        <LoadingLine>Reading the receipt…</LoadingLine>
      ) : (
        <SectionTabs label="Executed Recipe sections" idPrefix={`lab-inspector-${runId.slice(0, 8)}`} tabs={SECTIONS} value={section} onChange={setSection}>
          <p className="mb-2 text-2xs text-muted">Read from this Run&apos;s {labRecipeSource(recipe)}; editing the Current Draft never changes it.</p>
          {section === "overview" && (
            <div className="space-y-3">
              <dl className="space-y-1 text-meta">
                <div className="flex items-center justify-between gap-3"><dt className="text-muted">state</dt><dd>{run ? <RunState status={run.status} /> : recipe.status ?? "unknown"}</dd></div>
                <Fact label="package" value={recipe.packageId ?? "unknown"} mono wrap />
                <Fact label="revision" value={recipe.revisionId ?? "unknown"} mono wrap />
                <Fact label="seeds" value={recipe.seeds.map((seed) => `${seed.classType}.${seed.field}=${labRecipeValue(seed.value)}`).join("  ") || "none"} mono wrap />
                <Fact label="admitted" value={when(recipe.createdAt)} />
                <Fact label="started" value={when(recipe.startedAt)} />
                <Fact label="finished" value={when(recipe.finishedAt)} />
                <Fact label="wall time" value={recipe.wallSeconds != null ? `${Math.round(recipe.wallSeconds)} s` : "not recorded"} />
                <Fact label="memory policy" value={recipe.memoryPolicy ? `${labRecipeValue(recipe.memoryPolicy.id)} · ${labRecipeValue(recipe.memoryPolicy.argv)}` : "not recorded (read only on the Spark)"} mono wrap />
                {run?.relation && <Fact label="lineage" value={`${run.relation === "retry-of" ? "reproduces" : `varies ${run.variedKnob ?? "one knob"} of`} ${run.parentRunId?.slice(0, 8) ?? "?"}`} />}
                {run?.output && <Fact label="output" value={`${run.output.mediaKind} · sha256 ${run.output.sha256.slice(0, 16)}… · ${(run.output.byteLength / 1_048_576).toFixed(1)} MB`} mono wrap />}
              </dl>
              {recipe.lastError && <Notice tone="error" announce="none" title="The Run's own error">{recipe.lastError}</Notice>}
            </div>
          )}
          {section === "recipe" && (
            <div className="space-y-3">
              <div>
                <SectionLabel as="h3">Executed prompt · what the prompt slot received, byte for byte</SectionLabel>
                <pre className={cn(WELL, "mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words p-2 font-mono text-meta text-fg")}>{recipe.prompt ?? ""}</pre>
              </div>
              {negative && (
                <div>
                  <SectionLabel as="h3">Negative slot received</SectionLabel>
                  <pre className={cn(WELL, "mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words p-2 font-mono text-meta text-fg/90")}>{labRecipeValue(negative.value) || "(empty)"}</pre>
                </div>
              )}
              <div>
                <SectionLabel as="h3">Declared slots bound · {slotLine.length}</SectionLabel>
                <dl className="mt-1 space-y-0.5 text-meta">
                  {slotLine.map((binding) => <Fact key={binding.slot} label={binding.slot} value={labRecipeValue(binding.value)} mono wrap />)}
                </dl>
              </div>
            </div>
          )}
          {section === "execution" && (
            <div className="space-y-3">
              <LabRecipeFactList title="Weights loaded" facts={recipe.weights} />
              <LabRecipeFactList title="Sampling" facts={recipe.sampling} />
              <LabRecipeFactList title="Conditioning" facts={recipe.conditioning} />
              <LabRecipeFactList title="Output" facts={recipe.output} />
              <LabRecipeFactList title="Other nodes" facts={recipe.other} />
            </div>
          )}
          {section === "evidence" && (
            <div className="space-y-3 text-2xs">
              <div>
                <SectionLabel as="h3">Inputs</SectionLabel>
                {recipe.inputs.length === 0 ? <p className="text-muted">none</p> : recipe.inputs.map((input) => <p key={input.sha256} className="break-all font-mono text-fg/80">{input.role}: {input.sha256}</p>)}
              </div>
              <div>
                <SectionLabel as="h3">Output</SectionLabel>
                {recipe.outputs.length === 0 ? <p className="text-muted">none yet</p> : recipe.outputs.map((output) => <p key={output.sha256} className="break-all font-mono text-fg/80">{output.mediaKind}: {output.sha256}</p>)}
              </div>
              {run && <LabEarlyFaceObservations run={run} />}
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/runs/${runId}`} className="focusable text-meta text-accent hover:underline">Generation Receipt →</Link>
                <button type="button" onClick={() => void copy()} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">{copied ? "Copied" : "Copy recipe JSON"}</button>
              </div>
              <details className={cn(WELL, "px-2 py-1")}>
                <summary className="cursor-pointer text-meta text-muted">The whole recipe as JSON</summary>
                <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap break-all font-mono text-2xs text-fg/80">{JSON.stringify(recipe, null, 2)}</pre>
              </details>
            </div>
          )}
        </SectionTabs>
      )}
    </WorkbenchPanel>
  );
}
