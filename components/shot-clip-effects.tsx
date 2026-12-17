"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, PANEL_2, Select, Spinner, Textarea, TextInput } from "@/components/ui/primitives";
import {
  changeShotClipEffect,
  fetchClipEffectsOnThisMachine,
  fetchShotClipEffects,
  runShotClipEffect,
  viewUrl,
} from "@/lib/api-client";
import {
  CLIP_EFFECTS,
  CLIP_EFFECT_DEFAULT_STRENGTH,
  CLIP_EFFECT_DRAFT_BLANK,
  CLIP_EFFECT_MAX_STRENGTH,
  CLIP_EFFECT_MIN_STRENGTH,
  clipEffect,
  isClipEffectId,
  type ClipEffectId,
} from "@/lib/projects/clip-effects";
import { clipEffectResultSize, clipEffectSizeNote, clipEffectSizeOption, clipEffectTimeText, shotClipEffectDefaultSize, shotClipEffectPasses } from "@/lib/projects/clip-effect-windows";
import type { ShotClipEffectsProjection } from "@/lib/projects/shot-clip-effect-workflow-package-server";
import type { Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/* One question per page: a machine without effects answers empty once and every shot card stays silent. */
let machineEffects: Promise<readonly ClipEffectId[]> | null = null;
function effectsOnThisMachine(): Promise<readonly ClipEffectId[]> {
  machineEffects ??= fetchClipEffectsOnThisMachine().catch(() => {
    machineEffects = null;
    return [];
  });
  return machineEffects;
}

/**
 * CREATIVE LAB, on a Shot with a clip (2026-09-14, DGX Spark only). Choose an
 * effect, read and edit its instruction (drafted from the model card's trained
 * convention and the shot's own words), pick a size and strength, and run it.
 * The result appears here beside the clip; the clip changes only when "Use as
 * the shot's clip" is pressed, and the replaced clip moves into past takes.
 */
export function ShotClipEffects({
  projectId,
  shot,
  disabled,
  onShotUpdated,
}: {
  projectId: string;
  shot: Shot;
  disabled: boolean;
  onShotUpdated: (shot: Shot) => void;
}) {
  const [effects, setEffects] = useState<readonly ClipEffectId[] | null>(null);
  const [open, setOpen] = useState(false);
  const [projection, setProjection] = useState<ShotClipEffectsProjection | null>(null);
  const [effectId, setEffectId] = useState<ClipEffectId | null>(null);
  const [instruction, setInstruction] = useState("");
  /* Null until the artist picks one: the size then follows the clip's own (clipEffectDefaultSize). */
  const [chosenSize, setChosenSize] = useState<number | null>(null);
  const [strength, setStrength] = useState(String(CLIP_EFFECT_DEFAULT_STRENGTH));
  const [seed, setSeed] = useState(String(shot.seed ?? 42));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void effectsOnThisMachine().then((list) => { if (!cancelled) setEffects(list); });
    return () => { cancelled = true; };
  }, []);

  const refresh = useCallback(async () => {
    try {
      setProjection(await fetchShotClipEffects(projectId, shot.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The effect results could not be read.");
    }
  }, [projectId, shot.id]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh, shot.clip?.filename]);

  /* While an effect is queued or running, the worker settles it; this only reads. */
  useEffect(() => {
    if (!open || !projection?.running) return;
    const timer = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(timer);
  }, [open, projection?.running, refresh]);

  if (!effects || effects.length === 0 || !shot.clip) return null;

  const offered = CLIP_EFFECTS.filter((entry) => effects.includes(entry.id));
  const effect = clipEffect(effectId);
  const clipSize = projection?.clipSize ?? null;
  const shortSide = chosenSize ?? (effect ? shotClipEffectDefaultSize(effect, clipSize) : null);
  const passes = effect && clipSize && shortSide !== null ? shotClipEffectPasses(effect, clipSize, shortSide) : null;
  const sizeNote = clipSize && shortSide !== null ? clipEffectSizeNote(clipSize, clipEffectResultSize(clipSize, shortSide)) : null;

  function choose(next: ClipEffectId) {
    const entry = clipEffect(next);
    if (!entry) return;
    setEffectId(next);
    setChosenSize(null);
    setInstruction(entry.draft(projection?.scene ?? ""));
  }

  async function act(what: string, work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The effect could not be changed.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  const strengthValue = Number(strength);
  const seedValue = Number(seed);
  const blank = instruction.includes(CLIP_EFFECT_DRAFT_BLANK);
  const valid = Boolean(effect)
    && shortSide !== null
    && instruction.trim().length > 0
    && !blank
    && Number.isFinite(strengthValue) && strengthValue >= CLIP_EFFECT_MIN_STRENGTH && strengthValue <= CLIP_EFFECT_MAX_STRENGTH
    && Number.isSafeInteger(seedValue) && seedValue >= 0;
  const locked = disabled || busy !== null || Boolean(projection?.running);

  return (
    <section aria-label="Creative Lab clip effects" className={cn(PANEL_2, "space-y-2 px-3 py-2")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="focusable flex w-full items-center justify-between text-left text-2xs font-semibold uppercase tracking-wider text-muted hover:text-fg"
      >
        <span>Creative Lab · clip effects</span>
        <span>{open ? "hide" : "show"}</span>
      </button>
      {open && (
        <div className="space-y-2">
          <p className="text-meta text-muted">
            An effect regenerates this clip with the clip itself as its guide, so what is in it and how it moves stay. A clip longer than one pass can hold at the chosen size is made in overlapping windows, one queued Run at a time, then joined. The result appears below; the clip changes only when you use it, and the clip it replaces moves into past takes.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-meta">
              <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Effect</span>
              <Select aria-label="Clip effect" disabled={locked} value={effectId ?? ""}
                onChange={(event) => { const next = event.target.value; if (isClipEffectId(next)) choose(next); }}>
                <option value="" disabled>Choose an effect</option>
                {offered.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
              </Select>
              {effect && <span className="block text-muted">{effect.hint}</span>}
            </label>
            {effect && (
              <label className="space-y-1 text-meta">
                <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Generation size (shorter side)</span>
                <Select aria-label="Effect generation size" disabled={locked} value={String(shortSide ?? "")}
                  onChange={(event) => { const next = Number(event.target.value); if (effect.sizes.includes(next)) setChosenSize(next); }}>
                  {effect.sizes.map((size) => {
                    const passes = clipSize ? shotClipEffectPasses(effect, clipSize, size) : null;
                    return <option key={size} value={size} disabled={clipSize !== null && !passes}>{clipEffectSizeOption(clipSize, size, passes)}</option>;
                  })}
                </Select>
                {sizeNote && <span data-clip-effect-size-note="" className={cn("block", sizeNote.softer ? "text-warm" : "text-fg/80")}>{sizeNote.text}{passes ? ` It takes ${clipEffectTimeText(passes)} once it starts; a larger size takes longer.` : ""}</span>}
                <span className="block text-muted">{effect.sizeHint}</span>
              </label>
            )}
          </div>
          {effect && (
            <>
              <label className="block space-y-1 text-meta">
                <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Instruction (sent exactly as written)</span>
                <Textarea aria-label="Effect instruction" rows={5} disabled={locked} value={instruction}
                  onChange={(event) => setInstruction(event.target.value)} />
                {blank && <span className="block text-warm">Replace {CLIP_EFFECT_DRAFT_BLANK}: only you can say what belongs there.</span>}
              </label>
              <div className="flex flex-wrap items-end gap-3">
                <label className="space-y-1 text-meta">
                  <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Strength</span>
                  <TextInput aria-label="Effect strength" type="number" step="0.05" min={CLIP_EFFECT_MIN_STRENGTH} max={CLIP_EFFECT_MAX_STRENGTH}
                    className="w-24" disabled={locked} value={strength} onChange={(event) => setStrength(event.target.value)} />
                </label>
                <label className="space-y-1 text-meta">
                  <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Seed</span>
                  <TextInput aria-label="Effect seed" type="number" min={0} step={1} className="w-32" disabled={locked} value={seed}
                    onChange={(event) => setSeed(event.target.value)} />
                </label>
                <Button size="sm" variant="subtle" disabled={locked} onClick={() => setInstruction(effect.draft(projection?.scene ?? ""))}
                  title="Replace the instruction with the model card's convention filled from the shot's words">
                  Draft again from the shot
                </Button>
                <Button size="sm" disabled={locked || !valid}
                  onClick={() => void act("run", async () => {
                    setProjection(await runShotClipEffect(projectId, shot.id, {
                      effectId: effect.id,
                      instruction,
                      seed: seedValue,
                      shortSide: shortSide!,
                      loraStrength: strengthValue,
                    }));
                  })}>
                  {busy === "run" ? <Spinner /> : null} Run {effect.label}
                </Button>
              </div>
            </>
          )}
          {projection && projection.candidates.length > 0 && (
            <ul className="space-y-2">
              {projection.candidates.map((candidate) => (
                <li key={candidate.id} className="space-y-1 rounded border border-line px-2 py-2 text-meta">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-fg">{candidate.effectLabel}</span>
                    <span className="text-muted">
                      {candidate.state === "completed" ? "finished" : candidate.state}
                      {candidate.shortSide ? ` · ${candidate.shortSide}px` : ""}
                      {candidate.loraStrength !== null ? ` · strength ${candidate.loraStrength}` : ""}
                      {" · "}{new Date(candidate.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                    {candidate.windows && (
                      <span className="text-muted">
                        {candidate.windows.current === null
                          ? `${candidate.windows.count} windows joined`
                          : `window ${candidate.windows.current} of ${candidate.windows.count} · ${candidate.windows.completed} done`}
                      </span>
                    )}
                    {candidate.inUse && <span className="rounded-full border border-accent/50 px-2 text-accent">the shot&apos;s clip</span>}
                    {!candidate.fromCurrentClip && !candidate.inUse && <span className="text-muted">made from an earlier clip</span>}
                  </div>
                  {candidate.video && (
                    <video src={viewUrl(candidate.video)} controls preload="metadata" className="max-h-56 w-full rounded bg-black" />
                  )}
                  {candidate.error && <p className="text-danger">{candidate.error}</p>}
                  <details>
                    <summary className="cursor-pointer text-muted">Instruction</summary>
                    <p className="whitespace-pre-wrap text-muted">{candidate.instruction}</p>
                  </details>
                  <div className="flex flex-wrap gap-2">
                    {candidate.state === "completed" && !candidate.inUse && (
                      <Button size="sm" disabled={disabled || busy !== null}
                        onClick={() => void act(`use:${candidate.id}`, async () => {
                          const result = await changeShotClipEffect(projectId, shot.id, candidate.id, "use");
                          setProjection(result);
                          if (result.shot) onShotUpdated(result.shot);
                        })}>
                        {busy === `use:${candidate.id}` ? <Spinner /> : null} Use as the shot&apos;s clip
                      </Button>
                    )}
                    {candidate.windows?.stalled && (
                      <Button size="sm" disabled={disabled || busy !== null}
                        title="Nothing is driving this effect after a restart; carry on with the next window."
                        onClick={() => void act(`resume:${candidate.id}`, async () => {
                          setProjection(await changeShotClipEffect(projectId, shot.id, candidate.id, "resume"));
                        })}>
                        {busy === `resume:${candidate.id}` ? <Spinner /> : null} Resume
                      </Button>
                    )}
                    {(candidate.state === "queued" || candidate.state === "rendering") && (
                      <Button size="sm" variant="subtle" disabled={busy !== null}
                        onClick={() => void act(`stop:${candidate.id}`, async () => {
                          setProjection(await changeShotClipEffect(projectId, shot.id, candidate.id, "stop"));
                        })}>
                        {busy === `stop:${candidate.id}` ? <Spinner /> : null} Stop
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert" className="text-meta text-danger">{error}</p>}
        </div>
      )}
    </section>
  );
}
