"use client";

import { useEffect, useState } from "react";
import type { LabRecipe, LabRecipeNodeFact } from "@/lib/lab/lab-recipe";
import { SectionLabel, SECTION_LABEL } from "@/components/ui/primitives";

/**
 * THE RECIPE CARD: what ran, read back from the Run's Generation Receipt.
 *
 * Not the form: the executed graph's literal inputs, every noise seed it
 * carried (including any the recipe does not bind), the weights files it
 * loaded, the exact prompt bytes the slot received, the input and output
 * digests, the wall time and the ComfyUI memory policy the guardian read at
 * load. `GET /api/lab/recipe/[runId]` computes it with `labRecipeFromReceipt`.
 */

/** A recipe literal as text: a string as itself, anything else as its JSON. */
export function labRecipeValue(entry: unknown): string {
  return typeof entry === "string" ? entry : JSON.stringify(entry);
}
const value = labRecipeValue;

/** One group of the executed graph's nodes (weights, sampling, conditioning, output, other), each with its literals. */
export function LabRecipeFactList({ title, facts }: { title: string; facts: readonly LabRecipeNodeFact[] }) {
  if (facts.length === 0) return null;
  return (
    <div>
      <SectionLabel as="h4">{title}</SectionLabel>
      <ul className="mt-1 space-y-0.5">
        {facts.map((fact) => (
          <li key={fact.nodeId} className="break-words text-meta leading-snug">
            <span className="font-mono text-2xs text-muted">{fact.nodeId}</span>{" "}
            <span className="text-fg/90">{fact.classType}</span>{" "}
            <span className="font-mono text-2xs text-fg/70">
              {Object.entries(fact.literals).map(([key, entry]) => `${key}=${value(entry)}`).join("  ")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FactList = LabRecipeFactList;

/**
 * A Run's recipe, read from its receipt (`GET /api/lab/recipe/[runId]`), shared by this card and the video
 * workbench's inspector (run-inspector.tsx). `refreshKey` re-reads it when it changes: a Run that finishes moves its
 * recipe from the compiled graph to the executed one.
 */
export function useLabRecipe(runId: string, refreshKey?: string): { readonly recipe: LabRecipe | null; readonly error: string | null } {
  const [recipe, setRecipe] = useState<LabRecipe | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRecipe(null);
    setError(null);
    fetch(`/api/lab/recipe/${runId}`, { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as { recipe?: LabRecipe; error?: string } | null;
        if (cancelled) return;
        if (!response.ok || !body?.recipe) setError(body?.error ?? `The recipe answered ${response.status}.`);
        else setRecipe(body.recipe);
      })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { cancelled = true; };
  }, [runId, refreshKey]);
  return { recipe, error };
}

/** Where a recipe was read from, said plainly. */
export function labRecipeSource(recipe: LabRecipe): string {
  return recipe.graphSource === "executed" ? "executed graph" : recipe.graphSource === "submitted" ? "compiled graph (not executed yet)" : "receipt";
}

/**
 * `refreshKey` re-reads the receipt when it changes: a Run that finishes moves
 * its recipe from the compiled graph to the executed one.
 */
export function LabRecipeCard({ runId, refreshKey }: { runId: string; refreshKey?: string }) {
  const { recipe, error } = useLabRecipe(runId, refreshKey);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!recipe) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(recipe, null, 2));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  if (error) return <p className="text-meta text-danger">{error}</p>;
  if (!recipe) return <p className="text-meta text-muted">Reading the receipt…</p>;
  return (
    <section className="space-y-3 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className={SECTION_LABEL}>
          Recipe · read from the {labRecipeSource(recipe)}
        </h3>
        <button type="button" onClick={() => void copy()} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">
          {copied ? "Copied" : "Copy recipe JSON"}
        </button>
      </div>
      <p className="text-meta leading-relaxed text-muted">Everything that made this take, read back from its receipt rather than from the form: the exact words, the seeds, every setting and the model files.</p>
      <dl className="grid gap-x-4 gap-y-1 text-meta sm:grid-cols-2">
        <div><dt className="inline text-muted">package </dt><dd className="inline break-all font-mono text-2xs text-fg">{recipe.revisionId ?? recipe.packageId ?? "unknown"}</dd></div>
        <div><dt className="inline text-muted">status </dt><dd className="inline text-fg">{recipe.status ?? "unknown"}{recipe.wallSeconds != null ? ` · ${Math.round(recipe.wallSeconds)} s` : ""}</dd></div>
        <div><dt className="inline text-muted">seeds </dt><dd className="inline font-mono text-2xs text-fg">{recipe.seeds.map((seed) => `${seed.classType}.${seed.field}=${value(seed.value)}`).join("  ") || "none"}</dd></div>
        <div>
          <dt className="inline text-muted">memory policy </dt>
          <dd className="inline font-mono text-2xs text-fg">
            {recipe.memoryPolicy ? `${value(recipe.memoryPolicy.id)} · ${value(recipe.memoryPolicy.argv)}` : "not recorded (read only on the Spark)"}
          </dd>
        </div>
      </dl>
      {recipe.lastError && <p className="text-meta text-danger">{recipe.lastError}</p>}
      <div>
        <SectionLabel as="h4">The prompt slot received, byte for byte</SectionLabel>
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-line/60 bg-bg/70 p-2 font-mono text-meta text-fg">{recipe.prompt ?? ""}</pre>
      </div>
      <div>
        <SectionLabel as="h4">Declared slots bound</SectionLabel>
        <p className="mt-1 break-words font-mono text-2xs leading-relaxed text-fg/80">
          {recipe.bindings.filter((binding) => binding.slot !== "prompt").map((binding) => `${binding.slot}=${value(binding.value)}`).join("  ")}
        </p>
      </div>
      <FactList title="Weights loaded" facts={recipe.weights} />
      <FactList title="Sampling" facts={recipe.sampling} />
      <FactList title="Conditioning" facts={recipe.conditioning} />
      <FactList title="Output" facts={recipe.output} />
      <FactList title="Other nodes" facts={recipe.other} />
      <div className="grid gap-2 text-2xs sm:grid-cols-2">
        <div>
          <h4 className="font-semibold uppercase tracking-wider text-muted">Inputs</h4>
          {recipe.inputs.length === 0 ? <p className="text-muted">none</p> : recipe.inputs.map((input) => (
            <p key={input.sha256} className="break-all font-mono text-fg/80">{input.role}: {input.sha256}</p>
          ))}
        </div>
        <div>
          <h4 className="font-semibold uppercase tracking-wider text-muted">Output</h4>
          {recipe.outputs.length === 0 ? <p className="text-muted">none yet</p> : recipe.outputs.map((output) => (
            <p key={output.sha256} className="break-all font-mono text-fg/80">{output.mediaKind}: {output.sha256}</p>
          ))}
        </div>
      </div>
    </section>
  );
}
