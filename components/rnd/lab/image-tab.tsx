"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { LAB_MAX_SEEDS_PER_REQUEST, LAB_MODES, resolveLabSlotValues } from "@/lib/lab/lab-modes";
import { isLabTerminal, labMediaUrl, randomLabSeed, sha256HexOfText, utf8ByteLength } from "@/lib/lab/lab-view";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabRunListing } from "@/lib/lab/lab-store";
import { LAB_RUN_CARD_ROWS, LabRunCard, type LabInputView } from "@/components/rnd/lab/run-card";
import { labChangeOneThingRequest, type LabRunIntent } from "@/components/rnd/lab/change-one-thing";
import { LAB_PLAYGROUND_RECIPE, LabStyleScene, labChangedStyleLines, type LabStyleComposition } from "@/components/rnd/lab/style-scene";
import { LabCharacterPreset, type LabCharacterPresetChoice } from "@/components/rnd/lab/character-preset";
import { useRolledSeed } from "@/components/rnd/lab/use-rolled-seed";
import { LAB_CHARACTER_PRESET } from "@/lib/lab/lab-character-preset";
import { SuggestStillButtons, SuggestStillNotice, useSuggestStill } from "@/components/rnd/lab/suggest-still";
import { AlignedCards, SECTION_LABEL, SectionLabel, Select, buttonClass } from "@/components/ui/primitives";
import { EmptyState } from "@/components/ui/workbench";

/**
 * THE IMAGE TAB: text to image, or an edit of one to three pictures.
 *
 * What you type is what the prompt slot receives, byte for byte: no trim, no
 * character, no place, no style, no Director. The byte count and SHA-256
 * shown under the box are the ones the receipt will record. What the model's
 * own text encoder wraps around your words is shown beside the engine, read
 * from ComfyUI's tokenizer, because "pure" must not overclaim.
 *
 * Pictures are uploaded once into the Lab's content-addressed store and sent
 * by digest, in order: 0 pictures is text to image, 1 to 3 is a klein edit.
 * Render admits one Run per seed through the ordinary guarded worker; the
 * results below are read back from the ledger, and a refusal is shown in the
 * server's own words.
 *
 * STYLE × SCENE (components/rnd/lab/style-scene.tsx) writes the Style
 * Playground's four lines into the box, in the browser: the server still
 * receives only the box's bytes. "Start from a style" is a fresh Run, and on
 * Z-Image Turbo it prefills the Playground's recipe (seed 77001, 1344 × 768),
 * so Render redraws the proof as a receipted Lab Run -- said only while the box
 * holds the start's own words, which are the proof's. Once a base Run is
 * chosen under "Render as" (rendering a Style × scene composition as it was
 * written chooses itself; typed or pasted words never do), Render sends that
 * Run's intent through Change one thing with ONE knob moved: the prompt when
 * the box differs from the base's words, or the seed when it is rolled. The
 * engine, the pictures and the size are the base's, and the server admits the
 * take as variant-of it only when that knob is the one thing that differs.
 *
 * PUT A CHARACTER IN (components/rnd/lab/character-preset.tsx, 2026-09-27)
 * fills this form for the study's recipe: klein base's two-picture graph, the
 * plate and the character's adopted picture in that order, 1920 × 1088, four
 * seeds and the preset's starting words in the prompt box. It fills the form
 * and nothing else; the artist reads the box and presses Render as always.
 *
 * IN PLAIN WORDS, AS THREE STEPS (owner, 2026-11-15: "brand new users must be
 * able to easily do everything ... and the advanced users ... can get laser
 * focus and drill down"). One sentence says what the tab does and what to do
 * first; the form reads 1 the pictures to change (optional, with what image 1,
 * 2 and 3 are for), 2 the words (with ✦ Suggest, components/rnd/lab/
 * suggest-still.tsx, whose suggestion reaches the box only on "Use these
 * words"), 3 the size and how many. Render names what it will make and lights
 * only when the form is ready; otherwise the reason stands beside it. "Render
 * as", the encoder's chat template and the exact submission are kept, under
 * Advanced. Digests and package ids stay in muted mono.
 */

/** What each picture is for, in order: the one that is changed, then what is brought into it. */
const PICTURE_ROLES = ["the scene to change", "who or what to bring in", "another to bring in"] as const;

/** One numbered step of the form, as Ladders reads (components/rnd/lab/ladders-tab.tsx). */
function ImageStep({ n, title, hint, children }: { n: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="flex items-center gap-2 text-meta font-semibold text-fg">
        <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/50 text-2xs text-accent">{n}</span>
        {title}
      </p>
      {hint && <p className="pl-7 text-2xs leading-relaxed text-muted">{hint}</p>}
      <div className="min-w-0 space-y-1.5 pl-7">{children}</div>
    </div>
  );
}

/** "about 40 s" / "about 3 min" from a take's own start and finish, or null when either is missing. */
function renderTime(run: LabRunListing | undefined): string | null {
  if (!run?.startedAt || !run.finishedAt) return null;
  const seconds = (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds < 90 ? `about ${Math.max(1, Math.round(seconds))} s` : `about ${Math.round(seconds / 60)} min`;
}

const SIZE_PRESETS = [
  { label: "16:9", width: 1344, height: 768 },
  { label: "1:1", width: 1024, height: 1024 },
  { label: "9:16", width: 768, height: 1344 },
  { label: "2.39:1", width: 1536, height: 640 },
] as const;

const PREFERRED_ENGINE = "flux2-klein-base";

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

export function LabImageTab({
  offer,
  handoff,
  onHandoffConsumed,
  promptHandoff = null,
  onPromptHandoffConsumed,
  onOpenRun,
  onSendToVideo,
  onBrowse,
}: {
  offer: LabModeOffer;
  handoff: readonly LabInputView[];
  onHandoffConsumed: () => void;
  /** Words from the Prompt tab, put in the box for the artist to edit; never rendered by themselves. */
  promptHandoff?: string | null;
  onPromptHandoffConsumed?: () => void;
  onOpenRun: (runId: string) => void;
  /** Hands a finished still to Image → Video as its start picture. */
  onSendToVideo?: (input: LabInputView) => void;
  /** Opens Runs searching for this ("All N image takes →"). */
  onBrowse?: (q: string) => void;
}) {
  const offered = offer.engines.filter((engine) => engine.offeredHere);
  const elsewhere = offer.engines.filter((engine) => !engine.offeredHere);
  const [engineId, setEngineId] = useState<string>(
    (offered.find((engine) => engine.id === PREFERRED_ENGINE) ?? offered[0])?.id ?? "",
  );
  const [inputs, setInputs] = useState<LabInputView[]>([]);
  const [prompt, setPrompt] = useState("");
  const [promptSha, setPromptSha] = useState<string | null>(null);
  const [width, setWidth] = useState(1344);
  const [height, setHeight] = useState(768);
  /* Rolled per mount, and null until hydrated: the server's roll is never printed (use-rolled-seed.ts). */
  const [seeds, setSeeds] = useRolledSeed<number[]>(() => [randomLabSeed()]);
  const seedCount = seeds?.length ?? 1;
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<LabRunListing[]>([]);
  /* How many stills the Image tab has made in all: the strip shows the newest 12 and links to the rest. */
  const [resultsTotal, setResultsTotal] = useState<number | null>(null);
  const [session, setSession] = useState<string[]>([]);
  /* The Run the next Render varies (one knob: the words or the seed), with its stored intent; null is a fresh Run. */
  const [base, setBase] = useState<{ runId: string; intent: LabRunIntent } | null>(null);
  const [composed, setComposed] = useState<LabStyleComposition | null>(null);
  /* The Playground's recipe from "Start from a style" (with the start's words), waiting because the engine is not Z-Image Turbo. */
  const [pendingRecipe, setPendingRecipe] = useState<LabStyleComposition["recipe"]>(null);
  const [recipeApplied, setRecipeApplied] = useState<LabStyleComposition["recipe"]>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const engine = offered.find((entry) => entry.id === engineId) ?? null;
  const maxInputs = engine ? engine.packages.length - 1 : 0;
  const target = engine?.packages[inputs.length] ?? null;
  const slots = resolveLabSlotValues("image", { width, height });

  /* A picture handed over from Runs lands in the next free well. */
  useEffect(() => {
    if (handoff.length === 0) return;
    setInputs((current) => [...current, ...handoff.filter((entry) => !current.some((existing) => existing.sha256 === entry.sha256))].slice(0, 3));
    onHandoffConsumed();
  }, [handoff, onHandoffConsumed]);

  useEffect(() => {
    if (promptHandoff === null) return;
    setPrompt(promptHandoff);
    onPromptHandoffConsumed?.();
  }, [promptHandoff, onPromptHandoffConsumed]);

  useEffect(() => {
    let cancelled = false;
    void sha256HexOfText(prompt).then((digest) => { if (!cancelled) setPromptSha(digest); });
    return () => { cancelled = true; };
  }, [prompt]);

  const loadResults = async () => {
    try {
      const response = await fetch("/api/lab/runs?mode=image&limit=12&count=1", { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as { runs: LabRunListing[]; total?: number };
      setResults(body.runs);
      setResultsTotal(body.total ?? null);
    } catch {
      /* the next poll tries again */
    }
  };

  const pending = results.some((run) => !isLabTerminal(run.status)) || session.some((id) => !results.some((run) => run.runId === id));
  useEffect(() => {
    void loadResults();
    if (!pending) return;
    const timer = setInterval(() => void loadResults(), 4_000);
    return () => clearInterval(timer);
  }, [pending]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/lab/inputs", { method: "POST", body: form });
      if (!response.ok) throw new Error(await readError(response));
      const { input } = (await response.json()) as { input: LabInputView };
      setInputs((current) => (current.some((entry) => entry.sha256 === input.sha256) ? current : [...current, input].slice(0, 3)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const setSeedCount = (count: number) => {
    setSeeds((current) => [current[0], ...Array.from({ length: count - 1 }, () => randomLabSeed())]);
  };

  /* Varying a base moves exactly one knob: the words, or the seed. Both, or neither, is refused below. */
  const promptMoved = base !== null && prompt !== base.intent.prompt;
  const seedMoved = base !== null && seeds !== null && seeds[0] !== base.intent.seed;
  const knob = promptMoved === seedMoved ? null : promptMoved ? "prompt" : "seed";
  const request = base
    ? knob && seeds ? labChangeOneThingRequest(base.runId, base.intent, knob, { prompt, seed: seeds[0] }) : null
    : engine && target && "values" in slots && seeds ? {
      mode: "image" as const,
      packageId: target.packageId,
      expectedRevision: target.revisionId,
      prompt,
      inputs: inputs.map((input) => input.sha256),
      slotValues: slots.values,
      seeds,
    } : null;

  const baseLabel = base ? base.runId.slice(0, 8) : "";
  const noWords = "Write what you want in step 2, or press ✦ Suggest: the Lab sends exactly the words in the box.";
  /* An engine on this machine that can take the pictures given, named when the chosen one cannot. */
  const engineForPictures = !target ? offered.find((entry) => entry.packages[inputs.length]) ?? null : null;
  /* An engine on this machine that changes pictures, named when the chosen one draws from words only. */
  const editEngine = offered.find((entry) => entry.packages[1]) ?? null;
  const refusal = base
    ? prompt.trim().length === 0
      ? noWords
      : !promptMoved && !seedMoved
        ? `Nothing changed yet: the box holds Run ${baseLabel}'s own words at its own seed. Change a line or roll the seed, or choose a fresh picture.`
        : promptMoved && seedMoved
          ? `Two things changed from Run ${baseLabel}: the words and the seed. Change one thing: put seed ${base.intent.seed} back, or choose a fresh picture.`
          : null
    : !engine
      ? "No image engine runs on this machine."
      : !target
        ? `${engine.label} has no graph for ${inputs.length} picture${inputs.length === 1 ? "" : "s"}${maxInputs === 0 ? "; it draws from words only" : ""}. ${engineForPictures ? `Choose ${engineForPictures.label} in step 1, or remove a picture.` : "Remove a picture."}`
        : "refusal" in slots
          ? slots.refusal
          : prompt.trim().length === 0
            ? noWords
            : null;
  const ready = request !== null && refusal === null && !submitting;
  /* What Render makes, and how long one took here: the newest finished take of the same graph, by its own clock. */
  const renderPackage = base ? base.intent.packageId : target?.packageId ?? null;
  const takeTime = renderTime(results.find((run) => run.packageId === renderPackage && run.status === "succeeded" && run.startedAt && run.finishedAt));
  const makes = base
    ? `Render makes 1 picture: a variant of Run ${baseLabel} with one thing changed${knob ? ` (the ${knob === "prompt" ? "words" : "seed"})` : ""}`
    : `Render makes ${seedCount} picture${seedCount === 1 ? "" : "s"}, one per seed, in the one GPU queue behind any production work`;
  const costLine = `${makes}${takeTime ? `: ${takeTime} each, judging by your last take on this engine` : ""}. ${seedCount === 1 || base ? "It lands" : "They land"} on the right as ${seedCount === 1 || base ? "it finishes" : "they finish"}.`;
  /* What the suggestion reads: the pictures Render would send, in order (a varied Run's own while one is chosen). */
  const suggest = useSuggestStill({ pictures: base ? base.intent.inputs : inputs.map((input) => input.sha256), prompt, apply: setPrompt });
  const pictureCount = base ? base.intent.inputs.length : inputs.length;
  const changedLines = base && promptMoved ? labChangedStyleLines(base.intent.prompt, prompt) : null;
  const playgroundEngine = offered.find((entry) => entry.id === LAB_PLAYGROUND_RECIPE.engineId) ?? null;
  /* The recipe note speaks only while the form still holds the recipe; any hand change retires it. */
  const recipeHolds = recipeApplied !== null && engineId === recipeApplied.engineId && seeds?.[0] === recipeApplied.seed
    && width === recipeApplied.width && height === recipeApplied.height && inputs.length === 0;
  /* "Redraws the proof" is true only of the start's own words when they are the proof's: a later scene, look or edit is a new picture. */
  const redrawsProof = recipeApplied !== null && recipeApplied.matchesProof && prompt === recipeApplied.prompt;

  /** Read a Run's stored intent and make it the base the next Render varies; null renders a fresh Run. */
  const chooseBase = async (runId: string | null) => {
    setError(null);
    if (!runId) {
      setBase(null);
      return;
    }
    try {
      const response = await fetch(`/api/lab/runs/${runId}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      const { intent } = (await response.json()) as { intent: LabRunIntent | null };
      if (!intent) throw new Error("This Run's intent could not be read, so it cannot be varied.");
      setBase({ runId, intent });
      /* The seed field shows what a variant sends: the base's own, until it is rolled. */
      setSeeds([intent.seed]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const applyRecipe = (recipe: NonNullable<LabStyleComposition["recipe"]>) => {
    setEngineId(recipe.engineId);
    setSeeds((current) => [recipe.seed, ...current.slice(1)]);
    setWidth(recipe.width);
    setHeight(recipe.height);
    setPendingRecipe(null);
    setRecipeApplied(recipe);
  };

  /* Style × scene writes the box; "Start from a style" is a fresh Run with the Playground's recipe. */
  const compose = (composition: LabStyleComposition) => {
    setPrompt(composition.prompt);
    setComposed(composition);
    if (composition.kind !== "start") return;
    setBase(null);
    setRecipeApplied(null);
    setPendingRecipe(null);
    if (composition.recipe && engineId === composition.recipe.engineId) applyRecipe(composition.recipe);
    else setPendingRecipe(composition.recipe);
  };

  const render = async () => {
    if (!request) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/lab/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { runs: { runId: string }[] };
      setSession((current) => [...body.runs.map((run) => run.runId), ...current]);
      await loadResults();
      /*
       * A Style × scene composition rendered as it was written becomes the
       * base, so the next recomposition is recorded as variant-of it. Words
       * typed or pasted by hand never choose a base: Roll and Render keep
       * drawing them as fresh Runs, as they always did.
       */
      if (!base && composed !== null && request.prompt === composed.prompt && body.runs[0]) await chooseBase(body.runs[0].runId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  };

  /* The preset fills the form, as a fresh Run; the box then holds the words Render will send. */
  const presetEngine = offered.find((entry) => entry.id === LAB_CHARACTER_PRESET.engineId) ?? null;
  const presetOffered = presetEngine?.packages[2]?.packageId === LAB_CHARACTER_PRESET.packageId;
  const applyCharacterPreset = (choice: LabCharacterPresetChoice) => {
    setBase(null);
    setComposed(null);
    setRecipeApplied(null);
    setPendingRecipe(null);
    setEngineId(LAB_CHARACTER_PRESET.engineId);
    setInputs([choice.plate, choice.reference]);
    setWidth(LAB_CHARACTER_PRESET.width);
    setHeight(LAB_CHARACTER_PRESET.height);
    setSeeds(Array.from({ length: LAB_CHARACTER_PRESET.seeds }, () => randomLabSeed()));
    setPrompt(choice.prompt);
    setError(null);
  };

  const admitted = (runIds: readonly string[]) => {
    setSession((current) => [...runIds, ...current]);
    void loadResults();
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <section className="min-w-0 space-y-3 rounded-lg border border-line bg-panel/60 p-3">
        <div className="space-y-0.5">
          <SectionLabel as="h2">New picture</SectionLabel>
          <p className="text-meta leading-relaxed text-fg/90">Make a picture from your words, or add a picture and say how to change it. Start by writing what you want in step 2, or press ✦ Suggest for an idea, then press Render.</p>
        </div>

        <details className="rounded-md border border-accent/30 bg-accent/5">
          <summary className="cursor-pointer px-2.5 py-1.5 text-meta font-semibold text-fg">Put a character in</summary>
          <div className="border-t border-accent/20 px-2.5 pb-2.5 pt-2">
            <LabCharacterPreset engineOffered={presetOffered} onApply={applyCharacterPreset} />
          </div>
        </details>
        {base && (
          <div className="space-y-1.5 rounded border border-accent/40 bg-accent/5 px-2 py-1.5">
            <p className="text-meta leading-relaxed text-fg/90">
              Varying Run <span className="font-mono">{baseLabel}</span>: {base.intent.packageId}, {String(base.intent.slotValues.width ?? "?")} × {String(base.intent.slotValues.height ?? "?")}, seed {base.intent.seed}, {base.intent.inputs.length} picture{base.intent.inputs.length === 1 ? "" : "s"}. One thing moves (Change one thing): change the words, or roll the seed to draw the same words again. Everything else is that Run&apos;s, so the engine, pictures and size below wait, and several seeds at once need a fresh picture.
            </p>
            <button type="button" onClick={() => void chooseBase(null)} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">Make a fresh picture instead</button>
          </div>
        )}

        <fieldset disabled={base !== null} className="m-0 min-w-0 border-0 p-0 disabled:opacity-50">
          <ImageStep
            n={1}
            title="Pictures to change · optional"
            hint={maxInputs === 0
              ? `${engine?.label ?? "This engine"} draws from your words only. ${editEngine ? `To change a picture, choose ${editEngine.label}.` : "No engine on this machine changes pictures."}`
              : "With none, the engine draws a new picture from your words. Add one to change it."}
          >
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="lab-image-engine" className="text-2xs text-muted">Engine</label>
              <Select id="lab-image-engine" value={engineId} onChange={(event) => setEngineId(event.target.value)}>
                {offered.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.label}</option>
                ))}
              </Select>
            </div>
            {engine && <p className="text-2xs text-muted">{engine.note}</p>}
            {elsewhere.length > 0 && (
              <p className="text-2xs text-muted/80">Not on this machine: {elsewhere.map((entry) => entry.label).join(", ")}.</p>
            )}
            {(maxInputs > 0 || inputs.length > 0) && (
              <>
                <div className="flex flex-wrap gap-2">
                  {inputs.map((input, index) => (
                    <figure key={input.sha256} className="relative w-24 overflow-hidden rounded border border-line bg-bg/70">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={labMediaUrl(input.ref, 320)} alt={`Image ${index + 1}, ${PICTURE_ROLES[index]}`} className="aspect-square w-full object-cover" />
                      <figcaption className="px-1 py-0.5 text-3xs">
                        <span className="flex items-center justify-between font-semibold text-fg">
                          Image {index + 1}
                          <button type="button" onClick={() => setInputs((current) => current.filter((entry) => entry.sha256 !== input.sha256))} aria-label={`Remove image ${index + 1}`} className="focusable text-danger">×</button>
                        </span>
                        <span className="block leading-tight text-muted">{PICTURE_ROLES[index]}</span>
                        <span className="block font-mono text-muted/80">{input.sha256.slice(0, 8)}</span>
                      </figcaption>
                    </figure>
                  ))}
                  {inputs.length < 3 && (
                    <label className={cn("flex h-24 w-24 cursor-pointer flex-col items-center justify-center gap-0.5 rounded border border-dashed border-line px-1 text-center text-2xs text-muted hover:border-line-strong hover:text-fg", uploading && "opacity-50")}>
                      {uploading ? "Storing…" : <><span className="font-semibold">Add image {inputs.length + 1}</span><span className="text-3xs leading-tight">{PICTURE_ROLES[inputs.length]}</span></>}
                      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploading} onChange={(event) => void upload(event.target.files?.[0])} />
                    </label>
                  )}
                </div>
                <p className="text-2xs leading-relaxed text-muted">
                  <span className="text-fg/90">Image 1</span> is the picture that gets changed: the scene everything happens in. <span className="text-fg/90">Image 2</span> (and <span className="text-fg/90">image 3</span>) is who or what you bring into it: a person, an animal, an object. In step 2, call them by number.
                </p>
              </>
            )}
          </ImageStep>
        </fieldset>

        <ImageStep
          n={2}
          title={pictureCount === 0 ? "Describe the picture" : pictureCount === 1 ? "Say what changes in image 1" : pictureCount === 2 ? "Say how image 2 goes into image 1" : "Say how images 2 and 3 go into image 1"}
          hint={pictureCount === 0
            ? "Who or what is in it and what they are doing, where, the light, and the look (a photograph, an oil painting…). Say what is there, never what is not."
            : pictureCount === 1
              ? <>For example: &ldquo;Make it a snowy evening, lit by the shop windows. Everything else in image 1 stays as it is.&rdquo;</>
              : <>For example: &ldquo;Put the woman from image 2 into image 1, standing on the floor by the window, lit by the same light as image 1. Everything else in image 1 stays as it is.&rdquo; Describe nothing the pictures already show.</>}
        >
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="lab-image-prompt" className={SECTION_LABEL}>Your words · sent exactly as typed</label>
            <SuggestStillButtons suggest={suggest} hasWords={prompt.trim().length > 0} />
          </div>
          <textarea id="lab-image-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={6} placeholder={pictureCount === 0 ? "What the picture shows, in your words." : "What to do with the pictures, naming them image 1, image 2…"} className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 text-sm leading-relaxed text-fg placeholder:text-muted/50" />
          <p className="break-all font-mono text-2xs text-muted">
            {utf8ByteLength(prompt)} bytes · sha256 {promptSha ? promptSha.slice(0, 16) : "…"}
          </p>
          <SuggestStillNotice suggest={suggest} prompt={prompt} />
          {composed && (
            <p className="text-2xs leading-relaxed text-muted">
              From the Style Playground: {composed.origin}{prompt === composed.prompt ? "" : " You have edited it since; the box is what is sent."}
            </p>
          )}
          {!base && recipeApplied && recipeHolds && (
            <p className="text-2xs leading-relaxed text-good">
              Z-Image Turbo, seed {recipeApplied.seed}, {recipeApplied.width} × {recipeApplied.height}: the Playground&apos;s own recipe{redrawsProof ? ", so Render redraws the proof as a receipted Lab Run." : ". The words are not the proof's, so this is a new picture in its look."}
            </p>
          )}
          {!base && pendingRecipe && (
            <div className="space-y-1 rounded border border-warm/40 px-2 py-1.5 text-2xs leading-relaxed text-warm">
              <p>
                The Playground draws with Z-Image Turbo at seed {pendingRecipe.seed}, {pendingRecipe.width} × {pendingRecipe.height}{engineId === pendingRecipe.engineId ? "" : `; ${engine?.label ?? "this engine"} will draw these words its own way`}.
              </p>
              {playgroundEngine ? (
                <button type="button" onClick={() => applyRecipe(pendingRecipe)} className="focusable rounded border border-warm/50 px-2 py-0.5 text-meta hover:text-fg">Use the Playground&apos;s recipe</button>
              ) : (
                <p>Z-Image Turbo does not run on this machine, so the proof cannot be redrawn here.</p>
              )}
            </div>
          )}
          {base && promptMoved && (
            <p className="text-2xs leading-relaxed text-accent">
              Changed from Run {baseLabel}: {changedLines === null ? "the words" : changedLines.length > 0 ? changedLines.join(", ") : "spacing only"}.
            </p>
          )}
          {base && seedMoved && (
            <p className="text-2xs leading-relaxed text-accent">
              Changed from Run {baseLabel}: the seed, {base.intent.seed} → {seeds?.[0]}.
            </p>
          )}
          <LabStyleScene prompt={prompt} onCompose={compose} />
        </ImageStep>

        <ImageStep n={3} title="Size and how many" hint="A seed is the dice roll: the same words at the same seed draw the same picture again, and each extra seed is another take of the same words.">
          <fieldset disabled={base !== null} className="m-0 min-w-0 space-y-1 border-0 p-0 disabled:opacity-50">
            <div className="flex flex-wrap gap-1">
              {SIZE_PRESETS.map((preset) => (
                <button key={preset.label} type="button" onClick={() => { setWidth(preset.width); setHeight(preset.height); }} className={cn("focusable rounded border px-2 py-0.5 text-meta", width === preset.width && height === preset.height ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input aria-label="Width" type="number" step={16} min={256} max={2048} value={width} onChange={(event) => setWidth(Number(event.target.value))} className="focusable w-24 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
              <span className="text-muted">×</span>
              <input aria-label="Height" type="number" step={16} min={256} max={2048} value={height} onChange={(event) => setHeight(Number(event.target.value))} className="focusable w-24 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
              <span className="text-2xs text-muted">pixels</span>
            </div>
          </fieldset>
          {/* The seed stays live while varying: a rolled seed is the one knob a variant then moves. */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2xs text-muted">Seed</span>
            <input aria-label="Seed" type="number" min={0} max={2147483647} value={seeds?.[0] ?? ""} onChange={(event) => setSeeds((current) => [Math.max(0, Math.floor(Number(event.target.value) || 0)), ...current.slice(1)])} className="focusable w-36 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-sm text-fg" />
            <button type="button" onClick={() => setSeeds((current) => [randomLabSeed(), ...current.slice(1)])} className="focusable rounded border border-line px-2 py-1 text-meta text-muted hover:text-fg">Roll</button>
            <Select aria-label="Seeds to render" value={seedCount} onChange={(event) => setSeedCount(Number(event.target.value))} disabled={base !== null} size="xs" inline>
              {[1, 2, 4, LAB_MAX_SEEDS_PER_REQUEST].map((count) => (
                <option key={count} value={count}>× {count} seed{count === 1 ? "" : "s"}</option>
              ))}
            </Select>
          </div>
        </ImageStep>

        <details className="rounded border border-line/70 bg-bg/40">
          <summary className="cursor-pointer px-2 py-1 text-meta text-muted">Advanced · render as a variant, the encoder, the exact submission</summary>
          <div className="space-y-2.5 border-t border-line/60 px-2 pb-2 pt-2">
            <div className="space-y-1">
              <label htmlFor="lab-image-render-as" className={SECTION_LABEL}>Render as</label>
              <Select id="lab-image-render-as" value={base?.runId ?? ""} onChange={(event) => void chooseBase(event.target.value || null)} size="xs">
                <option value="">a fresh Run (the engine, size and seed above)</option>
                {base && !results.some((run) => run.runId === base.runId) && (
                  <option value={base.runId}>a variant of {baseLabel} · seed {base.intent.seed} (the words or the seed)</option>
                )}
                {results.map((run) => (
                  <option key={run.runId} value={run.runId}>a variant of {run.runId.slice(0, 8)} · seed {run.seed} · {run.status} (the words or the seed)</option>
                ))}
              </Select>
              <p className="text-2xs leading-relaxed text-muted">A variant keeps one of your takes exactly and changes one thing, the words or the seed, so whatever differs between them, that change did it.</p>
            </div>
            {engine && <p className="text-2xs leading-relaxed text-muted/90">The encoder: {engine.encoderDisclosure}</p>}
            <details className="rounded border border-line/70 bg-bg/40">
              <summary className="cursor-pointer px-2 py-1 text-meta text-muted">Preview submission</summary>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all px-2 pb-2 font-mono text-2xs text-fg/80">
                {request ? JSON.stringify(request, null, 2) : refusal}
              </pre>
            </details>
          </div>
        </details>

        <div className="space-y-1.5 border-t border-line/60 pt-2.5">
          <p data-image-cost="" className={cn("text-meta leading-relaxed", ready ? "text-fg/90" : "text-muted")}>{costLine}</p>
          {refusal && <p className="text-meta text-warm">{`Not ready: ${refusal}`}</p>}
          {error && <p className="text-meta text-danger">{error}</p>}
          <button type="button" onClick={() => void render()} disabled={!ready} className={buttonClass(ready ? "primary" : "subtle", "md", cn("w-full font-semibold", !ready && "text-muted"))}>
            {submitting ? "Admitting…" : base ? `Render as a variant${knob ? ` (${knob})` : ""}` : `Render ${seedCount === 1 ? "" : `${seedCount} seeds`}`.trim()}
          </button>
          <p className="text-2xs leading-relaxed text-muted">
            Each seed is its own Run with its receipt. {LAB_MODES.image.label} results carry a recipe read from that receipt.
          </p>
        </div>
      </section>

      <section className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <SectionLabel as="h3">Latest image runs</SectionLabel>
          {onBrowse && <button type="button" onClick={() => onBrowse("mode:image")} className="focusable text-meta text-accent hover:underline">All{resultsTotal !== null ? ` ${resultsTotal.toLocaleString("en-US")}` : ""} image takes →</button>}
        </div>
        {results.length === 0 ? (
          <EmptyState title="Nothing rendered yet">Write what you want in step 2 on the left (or press ✦ Suggest), add a picture in step 1 if you want to change one, and press Render. Each take lands here with the recipe read from its receipt.</EmptyState>
        ) : (
          /* A run card lays its rows on its grid's subgrid (LAB_RUN_CARD_ROWS), so it must sit in AlignedCards, as
             in Runs: in a plain grid its prompt and actions were drawn over its picture (seen 2026-09-27). */
          <AlignedCards rows={LAB_RUN_CARD_ROWS.length} from="sm" wrap className="gap-x-2 sm:grid-cols-2 2xl:grid-cols-3">
            {results.map((run) => (
              <LabRunCard
                key={run.runId}
                run={run}
                selected={session.includes(run.runId)}
                onSelect={onOpenRun}
                onChanged={() => void loadResults()}
                onAdmitted={admitted}
                onUseAsInput={(input) => setInputs((current) => (current.some((entry) => entry.sha256 === input.sha256) ? current : [...current, input].slice(0, 3)))}
                onSendToVideo={onSendToVideo}
              />
            ))}
          </AlignedCards>
        )}
      </section>
    </div>
  );
}
