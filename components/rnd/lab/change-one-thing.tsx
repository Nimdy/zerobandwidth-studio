"use client";

import { useState } from "react";
import { parseEarlyFaceObservationPolicy, type EarlyFaceObservationPolicy } from "@/lib/lab/lab-early-face-policy";
import { randomLabSeed } from "@/lib/lab/lab-view";
import { labForkOfProductionPackage } from "@/lib/lab/lab-video-presets";
import type { LabSlotValue } from "@/lib/lab/lab-modes";
import type { LabOfferedSlot } from "@/lib/lab/lab-package-bindings";
import { LabSlotControl, labSlotValueLabel } from "@/components/rnd/lab/slot-control";
import { SECTION_LABEL, Select } from "@/components/ui/primitives";

/**
 * "CHANGE ONE THING": the Run again with exactly one knob moved, recorded as
 * variant-of it and labelled with that knob.
 *
 * The knobs offered are the Run's own: its seed, its prompt, and the Declared
 * Slots its package lets the artist set (read from the offer for that exact
 * package, so a lever another package owns is not on the list). Everything
 * else is sent back as the Run's stored closed intent says, byte for byte, and
 * the server admits the variant only when exactly the named knob differs.
 *
 * A House take runs the production package, which has no stage-2 lever, save
 * CRF or bit depth; those are Declared Slots of the Lab fork only. Changing
 * the package AND a lever is two things, so this cannot move a House take
 * onto the fork; it says where the levers are instead (a take made with the
 * Custom preset left unchanged is the fork at House values).
 */

export interface LabRunIntent {
  readonly earlyFaceObservation?: EarlyFaceObservationPolicy;
  readonly mode: string;
  readonly packageId: string;
  readonly expectedRevision: string;
  readonly prompt: string;
  readonly negativePrompt: string | null;
  readonly inputs: readonly string[];
  readonly slotValues: Readonly<Record<string, LabSlotValue>>;
  readonly seed: number;
}

/**
 * THE REQUEST "CHANGE ONE THING" SENDS, and the only place it is built: the
 * Run's stored closed intent back byte for byte with exactly the named knob
 * moved, recorded as variant-of the Run. The Image tab's style and scene
 * recomposition submits through this with the prompt knob, and a re-rolled
 * base with the seed knob, so a take drawn from its form carries the same
 * lineage edge as one made here.
 */
export function labChangeOneThingRequest(
  runId: string,
  intent: LabRunIntent,
  knob: string,
  moved: { readonly seed?: number; readonly prompt?: string; readonly slot?: { readonly id: string; readonly value: LabSlotValue } },
) {
  return {
    ...(Object.hasOwn(intent, "earlyFaceObservation") ? { earlyFaceObservation: parseEarlyFaceObservationPolicy(intent.earlyFaceObservation) } : {}),
    mode: intent.mode,
    packageId: intent.packageId,
    expectedRevision: intent.expectedRevision,
    prompt: knob === "prompt" && moved.prompt !== undefined ? moved.prompt : intent.prompt,
    negativePrompt: intent.negativePrompt,
    inputs: intent.inputs,
    slotValues: moved.slot && knob === `slot:${moved.slot.id}` ? { ...intent.slotValues, [moved.slot.id]: moved.slot.value } : intent.slotValues,
    seeds: [knob === "seed" && moved.seed !== undefined ? moved.seed : intent.seed],
    parentRunId: runId,
    variedKnob: knob,
  };
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

export function LabChangeOneThing({
  runId,
  intent,
  slots,
  onAdmitted,
}: {
  runId: string;
  intent: LabRunIntent;
  slots: readonly LabOfferedSlot[];
  onAdmitted: (runIds: readonly string[]) => void;
}) {
  /* Who is in the take (an adapter) is chosen on the Render form, where its trigger is checked; its strength is a knob here. */
  const settable = slots.filter((slot) => Object.hasOwn(intent.slotValues, slot.id) && slot.rule.valueKind !== "adapter");
  const [knob, setKnob] = useState<string>("seed");
  const [seed, setSeed] = useState<number>(() => randomLabSeed());
  const [prompt, setPrompt] = useState<string>(intent.prompt);
  const [slotValue, setSlotValue] = useState<LabSlotValue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fork = labForkOfProductionPackage(intent.packageId);
  const slot = knob.startsWith("slot:") ? settable.find((entry) => `slot:${entry.id}` === knob) ?? null : null;
  const current = slot ? intent.slotValues[slot.id] : null;
  const next = slot ? slotValue ?? current : null;

  const choose = (value: string) => {
    setKnob(value);
    setSlotValue(null);
    setError(null);
  };

  const unchanged = knob === "seed" ? seed === intent.seed
    : knob === "prompt" ? prompt === intent.prompt
      : next === current;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/lab/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(labChangeOneThingRequest(runId, intent, knob, {
          seed,
          prompt,
          slot: slot && next !== null ? { id: slot.id, value: next } : undefined,
        })),
      });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { runs: { runId: string }[] };
      onAdmitted(body.runs.map((entry) => entry.runId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-2 rounded-lg border border-line bg-bg/40 p-2.5">
      <div className="space-y-1">
        <label htmlFor={`lab-change-${runId}`} className={SECTION_LABEL}>Change one thing</label>
        <p className="text-2xs leading-relaxed text-muted">Choose what to change. The new take keeps everything else exactly as this one had it, so any difference you see comes from that one change.</p>
        <Select id={`lab-change-${runId}`} value={knob} onChange={(event) => choose(event.target.value)} size="sm">
          <option value="seed">Seed: a different random start (now {intent.seed})</option>
          <option value="prompt">The words (prompt)</option>
          {settable.map((entry) => (
            <option key={entry.id} value={`slot:${entry.id}`}>
              {entry.rule.label} (now {labSlotValueLabel(entry.rule, intent.slotValues[entry.id])})
            </option>
          ))}
        </Select>
      </div>
      {fork && (
        <p className="text-2xs leading-relaxed text-warm">
          This take ran {intent.packageId}, production&apos;s package, which has no stage-2 lever (re-noise ladder, seed, sampler, hold), save CRF or bit depth: those are the Lab fork&apos;s ({fork}). To try one, render the same picture and words with the Custom preset left unchanged (the fork at House values), then change one thing from that take. The owner&apos;s quality ladder starts from such a take too.
        </p>
      )}
      {knob === "seed" && (
        <div className="flex items-center gap-2">
          <input aria-label="New seed" type="number" min={0} max={2147483647} value={seed} onChange={(event) => setSeed(Math.max(0, Math.floor(Number(event.target.value) || 0)))} className="focusable w-36 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-xs text-fg" />
          <button type="button" onClick={() => setSeed(randomLabSeed())} className="focusable rounded border border-line px-2 py-1 text-meta text-muted hover:text-fg">Roll</button>
        </div>
      )}
      {knob === "prompt" && (
        <textarea aria-label="New prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={4} className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2 py-1.5 text-xs leading-relaxed text-fg" />
      )}
      {slot && next !== null && (
        <LabSlotControl rule={slot.rule} value={next} house={slot.house} idPrefix={`lab-change-${runId}`} onChange={setSlotValue} />
      )}
      {error && <p className="text-2xs leading-relaxed text-danger">{error}</p>}
      <button type="button" onClick={() => void submit()} disabled={busy || unchanged} className="focusable inline-flex h-8 w-full items-center justify-center rounded-md border border-accent/50 bg-accent/10 text-xs font-semibold text-accent hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-50">
        {busy ? "Admitting…" : unchanged ? "Nothing changed yet" : "Render with this one change"}
      </button>
      <p className="text-2xs leading-relaxed text-muted">
        Everything else is sent back exactly as this Run recorded it; the server refuses the variant unless exactly this one thing differs.
      </p>
    </section>
  );
}
