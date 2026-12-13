"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import {
  LAB_CHARACTER_PRESET,
  LAB_CHARACTER_PRESET_START_TEXT,
  LAB_CHARACTER_PRESET_STUDY_TEXT,
} from "@/lib/lab/lab-character-preset";
import type { LabInputView } from "@/components/rnd/lab/run-card";
import { LabPictureWell } from "@/components/rnd/lab/picture-well";
import { SECTION_LABEL } from "@/components/ui/primitives";

/**
 * PUT A CHARACTER IN (2026-09-27): the study's recipe as a preset in the
 * Image tab. Image 1 is a plate (a Lab input: a saved frame of an LTX take,
 * a Lab still, a shot's keyframe or an upload), image 2 a character's ADOPTED
 * headshot or front picture, which the character library hands to the Lab
 * (`GET /api/characters/adopted-pictures`, then `POST
 * /api/characters/[id]/lab-input { view }`, which copies the bytes into the
 * Lab's input store after checking them against their recorded SHA-256; the
 * Lab itself never reads the library).
 *
 * The words are starting words in a box the artist edits. "Put these in the
 * form" only fills the Image tab's own engine, pictures, size, seeds and
 * prompt box, where they are read before anything renders; the ordinary
 * Render sends the box's bytes and nothing else. No name, description or
 * look of the character is written anywhere: the picture carries them.
 */

export interface LabCharacterPresetChoice {
  readonly plate: LabInputView;
  readonly reference: LabInputView;
  readonly prompt: string;
}

interface CharacterOffer {
  readonly characterId: string;
  readonly name: string;
  readonly view: "headshot" | "front";
  readonly authority: "identity-source" | "reviewed-adoption";
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string };
  readonly sha256: string;
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

export function LabCharacterPreset({
  engineOffered,
  onApply,
}: {
  /** False where klein base does not run (it is DGX Spark only). */
  engineOffered: boolean;
  onApply: (choice: LabCharacterPresetChoice) => void;
}) {
  const [plate, setPlate] = useState<LabInputView | null>(null);
  const [offers, setOffers] = useState<readonly CharacterOffer[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [reference, setReference] = useState<LabInputView | null>(null);
  const [text, setText] = useState(LAB_CHARACTER_PRESET_START_TEXT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  const readOffers = async () => {
    setError(null);
    try {
      const response = await fetch("/api/characters/adopted-pictures", { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      setOffers(((await response.json()) as { characters: CharacterOffer[] }).characters);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const choose = async (offer: CharacterOffer) => {
    setBusy(true);
    setError(null);
    setApplied(false);
    try {
      const response = await fetch(`/api/characters/${encodeURIComponent(offer.characterId)}/lab-input`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ view: offer.view }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setReference(((await response.json()) as { input: LabInputView }).input);
      setChosen(`${offer.characterId}:${offer.view}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const refusal = !engineOffered
    ? "FLUX.2 klein base does not run on this machine, so the preset cannot fill the form here."
    : !plate ? "Choose the plate: image 1, the world the character goes into."
      : !reference ? "Choose the character: image 2, their adopted picture."
        : text.trim().length === 0 ? "Write the words: the Lab binds exactly what the box holds." : null;

  return (
    <div className="space-y-3">
      <p className="text-2xs leading-relaxed text-muted">
        The study&apos;s recipe: LTX draws the world, klein edits the character into a frame of it. FLUX.2 klein base 4B at the house settings (20 steps, CFG 5), its two-picture graph <span className="font-mono">{LAB_CHARACTER_PRESET.packageId}</span>, {LAB_CHARACTER_PRESET.width} × {LAB_CHARACTER_PRESET.height}, {LAB_CHARACTER_PRESET.seeds} seeds: what the study ran, not the model card&apos;s settings.
      </p>

      <LabPictureWell label="Image 1 · the plate" hint="a saved frame of an LTX take is what the study used" value={plate} onChange={(input) => { setPlate(input); setApplied(false); }} />

      <div className="space-y-1">
        <p className={SECTION_LABEL}>Image 2 · the character</p>
        {offers === null ? (
          <button type="button" onClick={() => void readOffers()} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">
            Show the characters
          </button>
        ) : offers.length === 0 ? (
          <p className="text-2xs text-muted">No character has an adopted headshot or front picture yet. Bind one in the character studio.</p>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {offers.map((offer) => {
              const key = `${offer.characterId}:${offer.view}`;
              return (
                <button key={key} type="button" title={`${offer.name} · ${offer.view}`} aria-pressed={chosen === key} onClick={() => void choose(offer)} disabled={busy} className={cn("focusable overflow-hidden rounded border text-left disabled:opacity-50", chosen === key ? "border-accent" : "border-line hover:border-accent/60")}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={labMediaUrl(offer.ref, 320)} alt={`${offer.name}, adopted ${offer.view}`} className="aspect-square w-full bg-bg object-cover" />
                  <span className="block truncate px-1 py-0.5 text-3xs text-muted">{offer.name} · {offer.view}</span>
                </button>
              );
            })}
          </div>
        )}
        {reference && (
          <p className="font-mono text-3xs text-muted">image 2 · sha256 {reference.sha256.slice(0, 12)} (the adopted picture, checked against its recorded digest)</p>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor="lab-character-preset-words" className={SECTION_LABEL}>Starting words · yours to edit</label>
        <textarea id="lab-character-preset-words" value={text} onChange={(event) => { setText(event.target.value); setApplied(false); }} rows={4} className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 text-sm leading-relaxed text-fg" />
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => { setText(LAB_CHARACTER_PRESET_STUDY_TEXT); setApplied(false); }} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">
            Start from the study&apos;s exact words
          </button>
          <button type="button" onClick={() => { setText(LAB_CHARACTER_PRESET_START_TEXT); setApplied(false); }} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">
            Start from the plain form
          </button>
        </div>
        <p className="text-3xs leading-relaxed text-muted/90">
          Say who in image 1 is replaced and what in it stays, in your words. Naming the pictures (&ldquo;the man in image 1&rdquo;, &ldquo;the woman from image 2&rdquo;) put her in on 4 of 4 seeds in the study, against 1 of 4 for words that named no picture; that was one matrix frame, and the plain form is unmeasured. Describe nothing the character&apos;s picture already shows. klein&apos;s edits brightened and saturated the kept background on 8 of 8 seeds, so pick the darkest take.
        </p>
      </div>

      {refusal && <p className="text-meta text-warm">{refusal}</p>}
      {error && <p className="text-meta text-danger">{error}</p>}
      <button
        type="button"
        onClick={() => { if (plate && reference) { onApply({ plate, reference, prompt: text }); setApplied(true); } }}
        disabled={refusal !== null}
        className="focusable inline-flex h-9 w-full items-center justify-center rounded-md border border-accent/60 bg-accent/10 text-sm font-semibold text-accent hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Put these in the form
      </button>
      {applied && (
        <p className="text-2xs leading-relaxed text-good">
          In the form below: the engine, image 1 and image 2 in that order, {LAB_CHARACTER_PRESET.width} × {LAB_CHARACTER_PRESET.height}, {LAB_CHARACTER_PRESET.seeds} seeds and these words in the prompt box. Read them there; Render sends exactly the box.
        </p>
      )}
    </div>
  );
}
