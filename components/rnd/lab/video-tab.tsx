"use client";
import { OFFERED_EARLY_FACE_OBSERVATION_POLICY, OFFERED_EARLY_FACE_STOP_POLICY } from "@/lib/lab/lab-early-face-policy";

import type { LabAdapterHandoff } from "@/lib/lab/lab-adapter-picker";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { attentionStage2CallbackMax } from "@/lib/lab/lab-attention-slots";
import { LAB_MAX_SEEDS_PER_REQUEST, labLtxFrameCount, resolveLabSlotValues, type LabSlotValue } from "@/lib/lab/lab-modes";
import {
  LAB_MAX_RUNGS,
  LAB_VIDEO_LANES,
  LAB_VIDEO_PRESETS,
  labVideoRoute,
  labVideoShapeMismatch,
  labVideoSizeBudget,
  labVideoSizeForPicture,
  type LabMasterEncode,
  type LabVideoLane,
  type LabVideoMode,
  type LabVideoPrecision,
  type LabVideoPreset,
} from "@/lib/lab/lab-video-presets";
import { isLabTerminal, randomLabSeed, sha256HexOfText, utf8ByteLength } from "@/lib/lab/lab-view";
import { adapterLoraName, adapterTriggerRefusal, type AdapterRecord } from "@/lib/adapters/adapter-registry";
import { LAB_ADAPTER_PICKER_URL, checkLabAdapterHandoff, labAdapterBaseName, labAdapterCheckpoint, labAdapterOptionLabel, labChosenAdapterStatus, labFinalizedLabel, labHandoffLane, labInsertTriggerAt, labStrayTriggers, labTestCheckpointLabel, labWhoOffer } from "@/lib/lab/lab-adapter-picker";
import { DEV_LTX_ESTIMATED_WEIGHTS_GIB } from "@/lib/lab/comfy-runtime-policy";
import type { LabModeOffer, LabOfferedSlot } from "@/lib/lab/lab-package-bindings";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { LabInputView } from "@/components/rnd/lab/run-card";
import type { LabSourceChoice } from "@/components/rnd/lab/source-picker";
import { LabPictureWell } from "@/components/rnd/lab/picture-well";
import { LabAdvancedArea, LabSlotControl, labSlotValueLabel } from "@/components/rnd/lab/slot-control";
import { LabVideoResult } from "@/components/rnd/lab/video-result";
import { LabRunInspector } from "@/components/rnd/lab/run-inspector";
import { LabRunRailTile, LabTakesRail, LabWorkbench, labRunRailItem, useLabNow, useLabRailTab } from "@/components/rnd/lab/lab-workbench";
import type { LabRunIntent } from "@/components/rnd/lab/change-one-thing";
import { useRolledSeed } from "@/components/rnd/lab/use-rolled-seed";
import { SECTION_LABEL, SectionLabel, Segmented, Select } from "@/components/ui/primitives";
import { EmptyState, HelpTip, Notice, WorkbenchPanel } from "@/components/ui/workbench";
import { labDraftFromRunIntent, type LabDraftFromRun } from "@/lib/lab/lab-draft-recipe";
import { labStoredPictureView } from "@/lib/lab/lab-input-view-client";
import { SurpriseShotButton, SurpriseShotNotice, useSurpriseShot } from "@/components/rnd/lab/surprise-shot";

/**
 * THE VIDEO WORKBENCH: Image → Video (the page the owner lands on) and
 * Text → Video.
 *
 * Owner, 2026-09-26: "here is an image, make a video, see what happens ... OH
 * I LIKE THAT, how do we reproduce that". So the page is: drop a picture (or
 * pick a Lab still or a shot's keyframe), type, Render; the clip plays on the
 * page when it is done, the recipe read from its receipt beside it, and
 * Reproduce and Change one thing under it.
 *
 * What you type is what the prompt slot receives, byte for byte, with the
 * byte count and SHA-256 the receipt will record; no character, place, style
 * or Director is added. The engine is three plain choices (lane, precision,
 * preset) that `lib/lab/lab-video-presets.ts` turns into one engine of the
 * mode registry; every lever shown is a Declared Slot of the package that will
 * run, with that package's own House literal beside it, so a dead knob cannot
 * appear. Render admits one Run per seed through the ordinary guarded worker,
 * behind any production work; a refusal is shown in the server's own words.
 *
 * WHO'S IN IT (2026-09-28, #181 Phase 3): a registered adapter (a LoRA
 * trained here, lib/adapters/) and its strength, chosen per Run. Choosing one
 * routes the take to the two-stage lane's adapter fork, and the preview names
 * the adapter by its SHA-256. Its trigger is never added: while the words lack
 * it, Render is refused, and a button puts it at the cursor of the prompt box
 * for the artist, who can move or delete it like any other word.
 *
 * THREE REGIONS (owner, 2026-11-11, the workstation overhaul): the Current Draft on the left, held in view with its
 * Render bar always on screen; the Selected Run in the middle, the take dominant, read from its own receipt; and its
 * Executed Recipe beside it (run-inspector.tsx), collapsible. The three are labelled apart on purpose: a historical
 * Run is never shown as if the draft had made it, and editing the draft never changes what the Run shows. "Load into
 * Draft" puts a Run's closed intent back in the form (lib/lab/lab-draft-recipe.ts, exact or refused), asks before it
 * replaces a draft the artist has touched, offers Undo, and renders nothing.
 *
 * A NEW USER'S PAGE FIRST (owner, 2026-11-15: "brand new users are able to easily do everything and it's helpful, and
 * the advanced users ... can get laser focus and drill down"). The Current Draft opens with one sentence of what the
 * tool makes and numbered steps: the picture, the words, Who's in it, the length and shape. Everything technical (the
 * engine, the levers, the exact size and frame rate, the seeds, the negative, the early-face measurements and the
 * exact request) is in one Advanced area under them, closed until opened and remembered per tool in this browser; its
 * controls stay mounted while it is closed, so what they hold is still what Render sends, and its summary says what
 * that is. Under Render, a line says what pressing it does, or the next step while the draft is not ready yet; a time
 * is given only when this tool has measured one (its last finished take on the same package).
 */

/* Where the Advanced area's open state is kept, per tool, in this browser only. */
const ADVANCED_STORAGE_KEY = (mode: LabVideoMode) => `zb.rnd.lab.${mode}.advanced`;

function readAdvancedOpen(mode: LabVideoMode): boolean {
  try {
    return globalThis.localStorage?.getItem(ADVANCED_STORAGE_KEY(mode)) === "1";
  } catch {
    return false;
  }
}

function rememberAdvancedOpen(mode: LabVideoMode, open: boolean): void {
  try {
    globalThis.localStorage?.setItem(ADVANCED_STORAGE_KEY(mode), open ? "1" : "0");
  } catch {
    /* only a convenience: a private window starts closed */
  }
}

/* The draft is not ready yet, rather than refused: said as the next step under Render, not as a refusal. */
const NEEDS_PICTURE = "Add a start picture: image to video starts from it.";
const NEEDS_WORDS = "Type what should happen: the Lab binds exactly what you type.";

/** One numbered step of the Current Draft, as Ladders numbers its own. */
function StepNumber({ n }: { n: number }) {
  return <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/50 text-2xs text-accent">{n}</span>;
}

/** A measured wall time, said roughly: seconds under a minute and a half, whole minutes after. */
function tookWords(seconds: number): string {
  return seconds < 90 ? `${Math.round(seconds)} s` : `about ${Math.round(seconds / 60)} min`;
}

/** What the form held before a Run's recipe was loaded into it, so Undo puts it back exactly. */
interface LabDraftSnapshot {
  readonly packageId: string | null;
  readonly lane: LabVideoLane;
  readonly precision: LabVideoPrecision;
  readonly preset: LabVideoPreset;
  readonly start: LabInputView | null;
  readonly end: LabInputView | null;
  readonly prompt: string;
  readonly negative: string;
  readonly width: number;
  readonly height: number;
  readonly sizeTouched: boolean;
  readonly durationSeconds: number;
  readonly fps: number;
  readonly knobs: Record<string, LabSlotValue>;
  readonly selection: Record<string, LabSlotValue>;
  readonly knobsOpen: boolean;
  readonly seeds: number[] | null;
  readonly adapterSha: string | null;
  readonly adapterStrength: number;
  readonly preparedRecipe: LabAdapterHandoff["recipe"];
  readonly handoffRefusal: string | null;
  readonly earlyFace: boolean;
  readonly earlyFaceStop: boolean;
}

/** The one lane with a first-and-last graph (an end picture handed over lands here). */
const TWO_STAGE_LANE = LAB_VIDEO_LANES.find((entry) => entry.id === "two-stage")!;

const PROMPT_STORAGE_KEY = (mode: LabVideoMode) => `zb.rnd.lab.${mode}.prompt`;
/* Who's in it is kept beside the words (owner, 2026-11-14): words written for an adapter came back after a reload with Nobody chosen. */
const ADAPTER_STORAGE_KEY = (mode: LabVideoMode) => `zb.rnd.lab.${mode}.adapter`;

interface SizePreset { readonly label: string; readonly width: number; readonly height: number }

const TWO_STAGE_SIZES: readonly SizePreset[] = [
  { label: "16:9 · 1920×1088", width: 1920, height: 1088 },
  { label: "9:16 · 1088×1920", width: 1088, height: 1920 },
  { label: "1:1 · 1408×1408", width: 1408, height: 1408 },
  { label: "2.39:1 · 1920×832", width: 1920, height: 832 },
  { label: "16:9 · 1280×704", width: 1280, height: 704 },
];
const NATIVE_SIZES: readonly SizePreset[] = [
  { label: "16:9 · 960×544", width: 960, height: 544 },
  { label: "9:16 · 544×960", width: 544, height: 960 },
  { label: "1:1 · 736×736", width: 736, height: 736 },
];

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

/** The prompt box grows with its words (owner, 2026-11-14: scrolling inside the draft is bad): about 46 characters a line at its width, 5 to 16 lines. */
function promptRows(prompt: string): number {
  const lines = prompt.split("\n").reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 46)), 0);
  return Math.min(16, Math.max(5, lines + 1));
}

function readDraft(mode: LabVideoMode): string {
  try {
    return globalThis.localStorage?.getItem(PROMPT_STORAGE_KEY(mode)) ?? "";
  } catch {
    return "";
  }
}

function saveDraft(mode: LabVideoMode, prompt: string): void {
  try {
    globalThis.localStorage?.setItem(PROMPT_STORAGE_KEY(mode), prompt);
  } catch {
    /* an unsaved draft is only a convenience */
  }
}

/** The remembered Who's in it, by SHA-256 and strength; anything else stored there is ignored. */
function readAdapterDraft(mode: LabVideoMode): { readonly sha256: string; readonly strength: number } | null {
  try {
    const raw = globalThis.localStorage?.getItem(ADAPTER_STORAGE_KEY(mode));
    if (!raw) return null;
    const value = JSON.parse(raw) as { sha256?: unknown; strength?: unknown } | null;
    if (typeof value?.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) return null;
    if (typeof value.strength !== "number" || !Number.isFinite(value.strength) || value.strength < 0 || value.strength > 2) return null;
    return { sha256: value.sha256, strength: value.strength };
  } catch {
    return null;
  }
}

function saveAdapterDraft(mode: LabVideoMode, sha256: string | null, strength: number): void {
  try {
    if (sha256 === null) globalThis.localStorage?.removeItem(ADAPTER_STORAGE_KEY(mode));
    else globalThis.localStorage?.setItem(ADAPTER_STORAGE_KEY(mode), JSON.stringify({ sha256, strength }));
  } catch {
    /* only a convenience, like the words */
  }
}

export function LabVideoTab({
  mode,
  offer,
  offers,
  masterEncode = "codec-default",
  handoff = [],
  onHandoffConsumed,
  promptHandoff = null,
  onPromptHandoffConsumed,
  seedHandoff = null,
  onSeedHandoffConsumed,
  adapterHandoff = null,
  onAdapterHandoffConsumed,
  onOpenRun,
  onCompare,
  onLadder,
  onBrowse,
  onSendClip,
}: {
  mode: LabVideoMode;
  offer: LabModeOffer;
  offers: readonly LabModeOffer[];
  /** What production's clip lanes save with on this server; House follows it. */
  masterEncode?: LabMasterEncode;
  /** [start, end?]: a second entry is the end picture (first and last frame); null there clears an end left from an earlier draft. */
  handoff?: readonly (LabInputView | null)[];
  onHandoffConsumed?: () => void;
  /** The Prompt tab's answer, put in this box for the artist to read and edit; never rendered from there. */
  promptHandoff?: string | null;
  onPromptHandoffConsumed?: () => void;
  /** A seed handed over with words (Train's Before column: its cell's seed), put in the Seed box as one seed; never rendered from there. */
  seedHandoff?: number | null;
  onSeedHandoffConsumed?: () => void;
  adapterHandoff?: LabAdapterHandoff | null;
  onAdapterHandoffConsumed?: () => void;
  onOpenRun: (runId: string) => void;
  onCompare: (a: string, b: string) => void;
  /** Hands a finished take to Ladders as the base of a new ladder. */
  onLadder?: (runId: string) => void;
  /** Opens Runs searching for this ("All N … takes →"). */
  onBrowse?: (q: string) => void;
  /** A finished clip handed to Video → Video as its clip ("Use in Video → Video"); no request: that tool resolves it by its bytes. */
  onSendClip?: (choice: LabSourceChoice) => void;
}) {
  const [lane, setLane] = useState<LabVideoLane>("two-stage");
  const [precision, setPrecision] = useState<LabVideoPrecision>("int8");
  const [preset, setPreset] = useState<LabVideoPreset>("house");
  const [start, setStart] = useState<LabInputView | null>(null);
  const [end, setEnd] = useState<LabInputView | null>(null);
  const [prompt, setPrompt] = useState("");
  const [promptSha, setPromptSha] = useState<string | null>(null);
  const [negative, setNegative] = useState("");
  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1088);
  const [sizeTouched, setSizeTouched] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(5);
  const [fps, setFps] = useState(24);
  const [knobs, setKnobs] = useState<Record<string, LabSlotValue>>({});
  const [selection, setSelection] = useState<Record<string, LabSlotValue>>({});
  const [knobsOpen, setKnobsOpen] = useState(false);
  /* The Advanced area: closed on the server's paint and for a new user; then as this browser last left it, per tool. */
  const [advancedOpen, setAdvancedOpen] = useState(false);
  /* Rolled per mount, and null until hydrated: the server's roll is never printed (use-rolled-seed.ts). */
  const [seeds, setSeeds] = useRolledSeed<number[]>(() => [randomLabSeed()]);
  const seedCount = seeds?.length ?? 1;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<LabRunListing[]>([]);
  /* How many takes this tool has made in all: the strip shows the newest 12 and links to the rest. */
  const [resultsTotal, setResultsTotal] = useState<number | null>(null);
  const [session, setSession] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  /* Who's in it: the registry's offer (null until read), the chosen adapter by SHA-256, its strength, and where the prompt's cursor is. */
  const [adapters, setAdapters] = useState<AdapterRecord[] | null>(null);
  const [adapterSha, setAdapterSha] = useState<string | null>(null);
  const [adapterStrength, setAdapterStrength] = useState(1);
  const [handoffRefusal, setHandoffRefusal] = useState<string | null>(null);
  const appliedAdapterHandoff = useRef<LabAdapterHandoff | null>(null);
  const [preparedRecipe, setPreparedRecipe] = useState<LabAdapterHandoff["recipe"]>(undefined);
  const caret = useRef<{ start: number; end: number } | null>(null);
  /* The prompt box itself: at Insert its own selection is read, which a blur keeps. */
  const promptBox = useRef<HTMLTextAreaElement | null>(null);

  const laneDefinition = LAB_VIDEO_LANES.find((entry) => entry.id === lane)!;
  const pictures = mode === "t2v" ? 0 : start ? (end ? 2 : 1) : 0;
  const choice = { mode, lane, precision, preset, inputCount: mode === "t2v" ? 0 : Math.max(1, pictures), masterEncode, adapter: adapterSha !== null };
  const routed = labVideoRoute(choice);
  const route = "refusal" in routed ? null : routed;
  const engine = route ? offer.engines.find((entry) => entry.id === route.engineId) ?? null : null;
  const target = route && engine ? engine.packages[route.inputCount] ?? null : null;
  /* A loaded recipe (or its Undo) sets these for the package it moves the form to: that move must not clear them. */
  const keepOnPackage = useRef<string | null>(null);
  useEffect(() => { if (keepOnPackage.current === (target?.packageId ?? null)) { keepOnPackage.current = null; return; } setSelection({}); }, [target?.packageId]);
  const slots: readonly LabOfferedSlot[] = target?.slots ?? [];
  const selectionSlots = slots.filter((slot) => slot.rule.group === "selection");
  const knobSlots = slots.filter((slot) => slot.rule.group === "knob");
  const geometryIds = new Set(slots.filter((slot) => slot.rule.group === "geometry").map((slot) => slot.id));
  const widthRule = slots.find((slot) => slot.id === "width")?.rule;
  const quantum = widthRule && (widthRule.valueKind === "number" || widthRule.valueKind === "integer") ? widthRule.multipleOf ?? 64 : 64;
  const house = Object.fromEntries(knobSlots.map((slot) => [slot.id, slot.house])) as Record<string, LabSlotValue>;
  const presetValues = route?.presetValues ?? {};
  const knobValues: Record<string, LabSlotValue> = {
    ...house,
    ...Object.fromEntries(Object.entries(presetValues).filter(([id]) => Object.hasOwn(house, id))),
    ...(route?.editable ? Object.fromEntries(Object.entries(knobs).filter(([id]) => Object.hasOwn(house, id))) : {}),
  };
  const geometry: Record<string, LabSlotValue> = Object.fromEntries(
    Object.entries({ width, height, durationSeconds, fps }).filter(([id]) => geometryIds.has(id)),
  );
  const subjectIds = new Set(slots.filter((slot) => slot.rule.group === "subject").map((slot) => slot.id));
  const subject: Record<string, LabSlotValue> = adapterSha
    ? Object.fromEntries(Object.entries({ adapter: adapterLoraName(adapterSha), adapterStrength }).filter(([id]) => subjectIds.has(id)))
    : {};
  const slotValues = { ...geometry, ...knobValues, ...subject, ...Object.fromEntries(Object.entries(selection).filter(([id]) => selectionSlots.some(slot => slot.id === id))) };
  const chosenAdapter = adapterSha ? adapters?.find((entry) => entry.sha256 === adapterSha) ?? null : null;
  const triggerRefusal = chosenAdapter ? adapterTriggerRefusal(prompt, chosenAdapter) : null;
  /* A trained subject's trigger in the words with Nobody chosen: said beside Render, never chosen for the artist. */
  const strayTriggers = adapterSha === null && adapters ? labStrayTriggers(prompt, adapters) : [];
  /* Who's in it by name: finalized picks listed, every untested checkpoint behind one switch under its training run. */
  const who = labWhoOffer(adapters ?? []);
  const [showTestCheckpoints, setShowTestCheckpoints] = useState(false);
  const testCheckpointCount = who.testing.reduce((total, group) => total + group.adapters.length, 0);
  const chosenHidden = chosenAdapter !== null && chosenAdapter.state !== "available" && !showTestCheckpoints;
  /* Surprise me (Text → Video): an invented shot lands in the box like typed words; Undo puts the old words back. */
  const surprise = useSurpriseShot({ adapter: chosenAdapter, durationSeconds, prompt, apply: (next) => { setPrompt(next); saveDraft(mode, next); } });
  const checked = target
    ? resolveLabSlotValues(offer.mode, slotValues, { declaredSlotIds: slots.map((slot) => slot.id), engineId: route?.engineId, houseValues: house, prompt })
    : null;
  /*
   * WHAT THE NEGATIVE BOX DOES, read from the values Render will send: on the
   * dev (guided) engine the stage-1 guider runs real CFG, so the negative is
   * live whenever either stage-1 scale is above 1; everywhere else every
   * guider runs CFG 1 and it cancels (§8ar).
   */
  const stageOneGuided = engine?.negativeGuidance === "stage-1-cfg";
  const videoCfg = Number(knobValues.stage1VideoCfg);
  const audioCfg = Number(knobValues.stage1AudioCfg);
  const negativeLive = stageOneGuided && (videoCfg > 1 || audioCfg > 1);
  const devPresets = engine?.presetFamily === "dev";

  /* The remembered words and Who's in it come back together; a handoff below (Train, Prompt) still wins. */
  const adapterRemembered = useRef(false);
  useEffect(() => {
    const draft = readDraft(mode);
    if (draft) setPrompt(draft);
    const who = readAdapterDraft(mode);
    if (who) { setAdapterSha(who.sha256); setAdapterStrength(who.strength); }
    adapterRemembered.current = true;
  }, [mode]);
  useEffect(() => {
    if (adapterRemembered.current) saveAdapterDraft(mode, adapterSha, adapterStrength);
  }, [mode, adapterSha, adapterStrength]);
  /* Read before the handoffs below run, so a handed-over recipe that opens the area is not closed again by the memory. */
  useEffect(() => { setAdvancedOpen(readAdvancedOpen(mode)); }, [mode]);
  /* Only the artist's own press is remembered; a loaded recipe opening the area is not. */
  const toggleAdvanced = () => {
    const next = !advancedOpen;
    setAdvancedOpen(next);
    rememberAdvancedOpen(mode, next);
  };

  /* The Prompt tab's answer lands in the box (after the remembered draft, so it wins), for the artist to edit before Render. */
  useEffect(() => {
    if (promptHandoff === null) return;
    setPrompt(promptHandoff);
    saveDraft(mode, promptHandoff);
    onPromptHandoffConsumed?.();
  }, [promptHandoff, onPromptHandoffConsumed, mode]);

  /* A handed seed replaces the rolled one (one seed, so the take is found again by its receipt's seed); the artist still presses Render. */
  useEffect(() => {
    if (seedHandoff === null) return;
    setSeeds([seedHandoff]);
    onSeedHandoffConsumed?.();
  }, [seedHandoff, onSeedHandoffConsumed, setSeeds]);

  useEffect(() => {
    let cancelled = false;
    void sha256HexOfText(prompt).then((digest) => { if (!cancelled) setPromptSha(digest); });
    return () => { cancelled = true; };
  }, [prompt]);

  /* The adapters a new Run may name, read once from the registry; a failed read offers none. */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(LAB_ADAPTER_PICKER_URL, { cache: "no-store" });
        const body = response.ok ? (await response.json()) as { adapters?: AdapterRecord[] } : null;
        if (!cancelled) setAdapters(Array.isArray(body?.adapters) ? body.adapters : []);
      } catch {
        if (!cancelled) setAdapters([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /* Apply a complete prepared recipe atomically; no prior control is silently retained. */
  useEffect(() => {
    if (!adapterHandoff) { appliedAdapterHandoff.current = null; return; }
    if (mode !== "t2v" || appliedAdapterHandoff.current === adapterHandoff) return;
    appliedAdapterHandoff.current = adapterHandoff;
    const invalid = checkLabAdapterHandoff(adapterHandoff, offer);
    setHandoffRefusal(invalid);
    if (!invalid) {
      setAdapterSha(adapterHandoff.adapterSha256);
      setAdapterStrength(adapterHandoff.adapterStrength);
      setLane(labHandoffLane(adapterHandoff)); setPrecision("int8");
      const recipe = adapterHandoff.recipe;
      setPreparedRecipe(recipe);
      if (recipe) {
        const values = recipe.slotValues;
        setPreset("custom"); setKnobsOpen(true); setAdvancedOpen(true);
        setPrompt(recipe.prompt); saveDraft(mode, recipe.prompt);
        setNegative(recipe.negativePrompt ?? ""); setSeeds([recipe.seed]);
        setWidth(values.width as number); setHeight(values.height as number);
        setDurationSeconds(values.durationSeconds as number); setFps(values.fps as number);
        setSizeTouched(true); setKnobs({...values});
      } else {
        setPreset("house");
      }
    }
    onAdapterHandoffConsumed?.();
  }, [adapterHandoff, mode, offer, onAdapterHandoffConsumed, setSeeds]);

  /*
   * A picture handed over from the Image tab or Runs becomes the start picture. A second entry is the end picture
   * (Train's turn-to-face starter: her back, then her full body, so the face she turns to is her own) and puts the draft
   * on the one lane with a first-and-last graph, at INT8 as the adapter handoff does; null there clears a stale end.
   */
  useEffect(() => {
    if (mode !== "i2v" || handoff.length === 0) return;
    const [nextStart, nextEnd] = handoff;
    if (nextStart) setStart(nextStart);
    if (handoff.length > 1) {
      setEnd(nextEnd ?? null);
      if (nextEnd) {
        setLane("two-stage"); setPrecision("int8");
        setPreset((current) => (TWO_STAGE_LANE.presetIds.includes(current) ? current : "house"));
      }
    }
    onHandoffConsumed?.();
  }, [handoff, onHandoffConsumed, mode]);

  /* The size follows the start picture's shape until the artist sets one. */
  useEffect(() => {
    if (!start?.width || !start.height || sizeTouched) return;
    const matched = labVideoSizeForPicture({ width: start.width, height: start.height }, labVideoSizeBudget(quantum));
    setWidth(matched.width);
    setHeight(matched.height);
  }, [start, quantum, sizeTouched]);

  const loadResults = async () => {
    try {
      const response = await fetch(`/api/lab/runs?mode=${mode}&limit=12&count=1`, { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as { runs: LabRunListing[]; total?: number };
      const runs = body.runs;
      setResults(runs);
      setResultsTotal(body.total ?? null);
      setFocus((current) => current ?? runs[0]?.runId ?? null);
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
  }, [pending, mode]);

  const admitted = (runIds: readonly string[]) => {
    setSession((current) => [...runIds, ...current]);
    if (runIds[0]) setFocus(runIds[0]);
    void loadResults();
  };

  const chooseLane = (next: LabVideoLane) => {
    setLane(next);
    const nextLane = LAB_VIDEO_LANES.find((entry) => entry.id === next)!;
    if (next !== "observed" && !nextLane.bf16) setPrecision("int8");
    if (next !== "observed" && nextLane.maxInputs < 2) setEnd(null);
    /*
     * Entering the dev lane lands on its first vendor preset: House there is
     * the DISTILLED production lane (the control), so keeping House would
     * render the lane the artist just left. Otherwise a preset the next lane
     * does not offer resets to House.
     */
    const vendorLane = nextLane.presetIds.includes("dev-comfy");
    if (vendorLane && next !== lane) setPreset("dev-comfy");
    else if (!nextLane.presetIds.includes(preset)) setPreset("house");
    const native = next === "native" || next === "cinemagraph";
    const grid = native ? 32 : 64;
    if (!sizeTouched || width % grid !== 0 || height % grid !== 0) {
      if (start?.width && start.height) {
        const matched = labVideoSizeForPicture({ width: start.width, height: start.height }, labVideoSizeBudget(grid));
        setWidth(matched.width);
        setHeight(matched.height);
      } else {
        setWidth(native ? 960 : 1920);
        setHeight(native ? 544 : 1088);
      }
      setSizeTouched(false);
    }
  };

  const choosePreset = (next: LabVideoPreset) => {
    if (next === "custom" && preset !== "custom") {
      /* Custom starts where House or Max left the levers. */
      setKnobs({ ...house, ...presetValues });
      setKnobsOpen(true);
    }
    setPreset(next);
  };

  const setSize = (nextWidth: number, nextHeight: number) => {
    setWidth(nextWidth);
    setHeight(nextHeight);
    setSizeTouched(true);
  };

  const request = target && checked && "values" in checked && seeds ? {
    mode: offer.mode,
    packageId: target.packageId,
    expectedRevision: target.revisionId,
    prompt,
    negativePrompt: target.hasNegativeSlot && negative.length > 0 ? negative : null,
    inputs: [start?.sha256, end?.sha256].filter((sha): sha is string => typeof sha === "string").slice(0, route?.inputCount ?? 0),
    slotValues: checked.values,
    seeds,
  } : null;

  const preparationRefusal = preparedRecipe && (target?.packageId !== preparedRecipe.packageId || target?.revisionId !== preparedRecipe.expectedRevision) ? "The prepared Train recipe no longer matches the selected package and revision. Return to Train to prepare it again." : null;
  const refusal = handoffRefusal ?? preparationRefusal ?? ("refusal" in routed ? routed.refusal
    : mode === "i2v" && !start ? NEEDS_PICTURE
      : !engine || !target ? "This engine has no graph for these pictures."
        : !engine.offeredHere ? engine.refusal ?? `${engine.label} does not run on this machine.`
          : checked && "refusal" in checked ? checked.refusal
            : prompt.trim().length === 0 ? NEEDS_WORDS
              : adapterSha && !chosenAdapter ? "The chosen adapter is no longer offered by the registry; choose again."
                : triggerRefusal);

  const render = async () => {
    if (!request || refusal) return;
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
      admitted(body.runs.map((run) => run.runId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  };

  /* The artist's own click puts the trigger where their cursor was; nothing inserts it on its own. */
  const insertTrigger = () => {
    if (!chosenAdapter) return;
    const box = promptBox.current;
    const at = box && box.value === prompt && typeof box.selectionStart === "number"
      ? { start: box.selectionStart, end: box.selectionEnd ?? box.selectionStart }
      : caret.current ?? { start: prompt.length, end: prompt.length };
    const next = labInsertTriggerAt(prompt, chosenAdapter.trigger, at);
    setPrompt(next.prompt);
    saveDraft(mode, next.prompt);
    caret.current = { start: next.caret, end: next.caret };
  };
  const trackCaret = (target: { selectionStart?: number | null; selectionEnd?: number | null }) => {
    if (typeof target.selectionStart === "number") caret.current = { start: target.selectionStart, end: target.selectionEnd ?? target.selectionStart };
  };

  /*
   * THE SELECTED RUN AND ITS INSPECTOR. `focusRun` is the Selected Run's latest read (the result pane reports each
   * one), which the inspector uses for the Run's state and measurements. Which rail tab shows (Takes or Recipe) is remembered in
   * this browser only.
   */
  const [focusRun, setFocusRun] = useState<LabRunListing | null>(null);
  const [railTab, setRailTab] = useLabRailTab();
  const now = useLabNow(results);

  /*
   * LOAD INTO DRAFT. A draft counts as touched when it holds anything the artist put there; replacing it then waits
   * for a confirmation, and every load keeps what it replaced for Undo. Nothing here sends a request but the read of
   * a stored picture by its digest.
   */
  const [pendingLoad, setPendingLoad] = useState<LabDraftFromRun | null>(null);
  const [loadNotice, setLoadNotice] = useState<{ readonly tone: "good" | "warning" | "refusal"; readonly text: string; readonly undo: LabDraftSnapshot | null } | null>(null);
  const draftTouched = prompt.trim().length > 0 || negative.length > 0 || start !== null || end !== null || adapterSha !== null || preset === "custom" || sizeTouched || Object.keys(selection).length > 0;
  const snapshotDraft = (): LabDraftSnapshot => ({
    packageId: target?.packageId ?? null, lane, precision, preset, start, end, prompt, negative, width, height, sizeTouched, durationSeconds, fps,
    knobs, selection, knobsOpen, seeds, adapterSha, adapterStrength, preparedRecipe, handoffRefusal, // Early face measurements are no longer offered (InsightFace removed, 2026-12-06): a draft never carries them.
    earlyFace: false, earlyFaceStop: false,
  });
  const restoreDraft = (draft: LabDraftSnapshot) => {
    keepOnPackage.current = draft.packageId !== (target?.packageId ?? null) ? draft.packageId : null;
    setLane(draft.lane); setPrecision(draft.precision); setPreset(draft.preset);
    setStart(draft.start); setEnd(draft.end);
    setPrompt(draft.prompt); saveDraft(mode, draft.prompt); setNegative(draft.negative);
    setWidth(draft.width); setHeight(draft.height); setSizeTouched(draft.sizeTouched); setDurationSeconds(draft.durationSeconds); setFps(draft.fps);
    setKnobs(draft.knobs); setSelection(draft.selection); setKnobsOpen(draft.knobsOpen);
    if (draft.seeds) setSeeds(draft.seeds);
    setAdapterSha(draft.adapterSha); setAdapterStrength(draft.adapterStrength);
    setPreparedRecipe(draft.preparedRecipe); setHandoffRefusal(draft.handoffRefusal);
    setLoadNotice({ tone: "good", text: "Your previous draft is back. Nothing was rendered.", undo: null });
  };
  const applyLoad = (draft: LabDraftFromRun) => {
    const before = snapshotDraft();
    keepOnPackage.current = draft.packageId !== (target?.packageId ?? null) ? draft.packageId : null;
    setLane(draft.lane); setPrecision(draft.precision); setPreset(draft.preset);
    setAdapterSha(draft.adapterSha256); setAdapterStrength(draft.adapterStrength);
    setPrompt(draft.prompt); saveDraft(mode, draft.prompt); setNegative(draft.negative);
    setSeeds([draft.seed]);
    setWidth(draft.width); setHeight(draft.height); setSizeTouched(true); setDurationSeconds(draft.durationSeconds); setFps(draft.fps);
    setKnobs({ ...draft.knobs }); setKnobsOpen(Object.keys(draft.knobs).length > 0);
    /* A recipe off the defaults opens Advanced, so what was loaded there is in view (the artist's memory is untouched). */
    if (draft.lane !== "two-stage" || draft.precision !== "int8" || draft.preset !== "house" || Object.keys(draft.knobs).length > 0 || draft.negative.length > 0) setAdvancedOpen(true);
    setSelection({ ...draft.selection });
    setPreparedRecipe(undefined); setHandoffRefusal(null); setError(null);
    setPendingLoad(null);
    const loaded = `Loaded Run ${draft.runId.slice(0, 8)}'s recipe into the Current Draft. Nothing was rendered: Render makes a new Run from it.`;
    const notes = draft.notes.join(" ");
    setLoadNotice({ tone: notes ? "warning" : "good", text: notes ? `${loaded} ${notes}` : loaded, undo: before });
    if (mode !== "i2v") return;
    /* The pictures, by the digests the Run sent: kept when already in the wells, otherwise found in the input store. */
    const [startSha, endSha] = draft.inputs;
    const keepStart = start?.sha256 === startSha ? start : null;
    const keepEnd = endSha && end?.sha256 === endSha ? end : null;
    setStart(keepStart); setEnd(keepEnd);
    void (async () => {
      const [foundStart, foundEnd] = await Promise.all([
        startSha && !keepStart ? labStoredPictureView(startSha) : Promise.resolve(keepStart),
        endSha && !keepEnd ? labStoredPictureView(endSha) : Promise.resolve(keepEnd),
      ]);
      if (foundStart) setStart(foundStart);
      if (foundEnd) setEnd(foundEnd);
      const missing = [startSha && !foundStart ? `start picture (sha256 ${startSha.slice(0, 12)})` : null, endSha && !foundEnd ? `end picture (sha256 ${endSha.slice(0, 12)})` : null].filter(Boolean);
      if (missing.length > 0) setLoadNotice((current) => current && { ...current, tone: "warning", text: `${current.text} Its ${missing.join(" and ")} is no longer in the Lab's input store, so that well is empty.` });
    })();
  };
  const requestLoad = (runId: string, intent: LabRunIntent) => {
    const draft = labDraftFromRunIntent(runId, intent, { mode, offer, masterEncode, policies: { observe: OFFERED_EARLY_FACE_OBSERVATION_POLICY, stop: OFFERED_EARLY_FACE_STOP_POLICY } });
    if ("refusal" in draft) { setPendingLoad(null); setLoadNotice({ tone: "refusal", text: draft.refusal, undo: null }); return; }
    if (draftTouched) { setPendingLoad(draft); setLoadNotice(null); return; }
    applyLoad(draft);
  };

  const mismatch = start?.width && start.height ? labVideoShapeMismatch({ width: start.width, height: start.height }, { width, height }) : 0;
  const frames = labLtxFrameCount(durationSeconds, fps);
  const presetDefinition = LAB_VIDEO_PRESETS.find((entry) => entry.id === preset)!;
  const sizes = quantum === 32 ? NATIVE_SIZES : TWO_STAGE_SIZES;

  /*
   * WHAT RENDER WILL DO, said under it. While the draft simply is not ready (no picture, no words) the line names the
   * next step instead of a refusal; any other refusal stays a notice in its own words. The engine is the one the lane,
   * precision and preset resolve to, by its offer's label and package id. A time is said only when this tool has
   * measured one: its newest finished take on the same package, from start to finish on the card.
   */
  const nextStep = refusal === NEEDS_PICTURE
    ? "add a start picture in step 1: drop or paste one, or pick a Lab still, a shot keyframe, a saved frame or a character."
    : refusal === NEEDS_WORDS
      ? mode === "i2v" ? "say what should happen, in step 2." : "describe the shot in step 1, or press ✦ Surprise me for one."
      : null;
  const measured = target ? results.find((run) => run.packageId === target.packageId && run.status === "succeeded" && run.startedAt && run.finishedAt) ?? null : null;
  const measuredSeconds = measured ? (Date.parse(measured.finishedAt!) - Date.parse(measured.startedAt!)) / 1000 : null;
  const engineWords = engine ? `${engine.label}${laneDefinition.presets ? ` · ${presetDefinition.label}` : ""}${chosenAdapter ? `, with ${chosenAdapter.subject}'s adapter` : ""}` : laneDefinition.label;
  const seedWords = seeds ? (seeds.length === 1 ? `seed ${seeds[0]}` : `seed ${seeds[0]} and ${seeds.length - 1} more`) : "a seed rolled once the page has loaded";
  const shapeWords = [geometryIds.has("durationSeconds") ? `${durationSeconds} s` : null, geometryIds.has("width") && geometryIds.has("height") ? `${width}×${height}` : null].filter(Boolean).join(" at ");
  const renderPlan = nextStep ? (
    <><span className="font-semibold text-accent">Next:</span> {nextStep}</>
  ) : refusal ? (
    "Render stays off until what the notice above names is settled. Nothing is sent."
  ) : target ? (
    <>
      Render makes {seedCount === 1 ? "one take" : `${seedCount} takes, one per seed`}{shapeWords ? `, ${shapeWords},` : ""} on {engineWords}, {seedWords}. It waits behind any production work in the one GPU queue
      {measuredSeconds !== null && Number.isFinite(measuredSeconds) && measuredSeconds > 0 ? `; your last take on this engine took ${tookWords(measuredSeconds)} once it started` : ""}.
      {" "}<span className="break-all font-mono text-muted/80">{target.packageId}</span>
    </>
  ) : null;

  /* What the closed Advanced area holds now, so its values are never out of sight. */
  const leversMoved = route?.editable ? knobSlots.filter((slot) => knobValues[slot.id] !== slot.house).length : 0;
  const advancedSummary = (
    <>
      Engine, levers, exact size and frame rate, seeds, negative and the exact request. Now:{" "}
      <span className="text-fg/80">{engineWords}</span>
      {geometryIds.has("width") ? <> · <span className="font-mono">{`${width}×${height} at ${fps} fps`}</span></> : null}
      {" · "}<span className="font-mono">{seedWords}</span>
      {leversMoved > 0 ? ` · ${leversMoved} lever${leversMoved === 1 ? "" : "s"} off House` : ""}
      {negative.length > 0 ? " · a negative is typed" : ""}
    </>
  );

  const renderBar = (
    <div className="space-y-2">
      {refusal && !nextStep && <Notice tone="refusal" announce="polite">{refusal}</Notice>}
      {strayTriggers.map((stray) => (
        <Notice key={stray.trigger} tone="warning" announce="polite" title={`No adapter: “${stray.trigger}” is only a word`}>
          <span className="block text-fg/90">&ldquo;{stray.trigger}&rdquo; is {stray.subject}&apos;s trigger, but Who&apos;s in it is Nobody, so no adapter loads and the model draws a stranger.</span>
          <span className="mt-1.5 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setAdapterSha(stray.suggested.sha256)} className="focusable rounded-md border border-warm/60 px-2.5 py-1 text-meta font-semibold text-warm hover:bg-warm/10">Use {stray.subject}&apos;s adapter</button>
            <span className="text-2xs text-muted">{stray.suggested.state === "available"
              ? `the one finalized in Train → Use${stray.offered > 1 ? `; ${stray.offered - 1} other checkpoint${stray.offered === 2 ? "" : "s"} answer to it` : ""}`
              : `${labAdapterCheckpoint(stray.suggested) ?? stray.suggested.sha256.slice(0, 12)}: nothing is finalized for ${stray.subject} yet, so this is the most trained and newest of ${stray.offered} test checkpoints`}</span>
          </span>
        </Notice>
      ))}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void render()} disabled={!request || refusal !== null || submitting} title={refusal ?? undefined} aria-describedby={`lab-${mode}-render-plan`} className="focusable inline-flex h-11 w-full items-center justify-center rounded-md bg-accent text-sm font-semibold text-bg hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-50">
            {submitting ? "Admitting…" : `Render ${seedCount === 1 ? "" : `${seedCount} seeds`}`.trim()}
        </button>
        <HelpTip label="Render">Each seed is its own Run in the one GPU queue, behind any production work. Quality over speed: every Lab load starts from a clean card. Render sends the Current Draft as it stands; nothing else is added.</HelpTip>
      </div>
      {renderPlan && <p id={`lab-${mode}-render-plan`} data-lab-render-plan={nextStep ? "next" : refusal ? "refused" : "ready"} className="text-2xs leading-relaxed text-muted">{renderPlan}</p>}
    </div>
  );

  return (
    /* Draft, stage and takes rail (lab-workbench.tsx). The Current Draft grows with the page (owner, 2026-11-14: scrolling inside it was bad); only its Render bar is held above the radio bar. */
    <LabWorkbench id={mode} draft={(
      <WorkbenchPanel id={`lab-${mode}-draft`} title="Current Draft" stickyFooter footer={renderBar}
        meta={<span className="min-w-0 truncate text-2xs text-muted">{draftTouched ? "what Render will send" : mode === "i2v" ? "empty: start with a picture" : "empty: start with the words"}</span>}>
        <div className="space-y-4">
          <p data-lab-intro className="text-meta leading-relaxed text-fg/90">
            {mode === "i2v"
              ? "Makes a short video that starts from your picture: add the picture, say what should happen, then press Render."
              : "Makes a short video from your words alone: describe the shot (or press ✦ Surprise me for one), then press Render."}
          </p>
          {pendingLoad && (
            <Notice tone="warning" announce="polite" title={`Replace the Current Draft with Run ${pendingLoad.runId.slice(0, 8)}'s recipe?`}>
              <span className="block text-fg/90">Your words, pictures and settings here are replaced; Undo brings them back. Nothing is rendered.</span>
              <span className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => applyLoad(pendingLoad)} className="focusable rounded-md border border-warm/60 px-2.5 py-1 text-meta font-semibold text-warm hover:bg-warm/10">Replace draft</button>
                <button type="button" onClick={() => setPendingLoad(null)} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg">Keep my draft</button>
              </span>
            </Notice>
          )}
          {loadNotice && (
            <Notice tone={loadNotice.tone} announce="polite">
              <span>{loadNotice.text}</span>
              <span className="mt-1.5 flex flex-wrap gap-2">
                {loadNotice.undo && <button type="button" onClick={() => restoreDraft(loadNotice.undo!)} className="focusable rounded-md border border-line px-2 py-0.5 text-meta font-semibold text-fg hover:border-line-strong">Undo</button>}
                <button type="button" onClick={() => setLoadNotice(null)} className="focusable rounded-md px-1.5 py-0.5 text-meta text-muted hover:text-fg">Dismiss</button>
              </span>
            </Notice>
          )}
          {mode === "i2v" && (
            <div className="space-y-2">
              <LabPictureWell step={1} label="Start picture" hint="the video opens on it, and its shape sets the video's" value={start} onChange={(input) => { setStart(input); if (!input) setEnd(null); setSizeTouched(false); }} large />
              {start && laneDefinition.maxInputs > 1 && (
                <LabPictureWell label="End picture · optional" hint="add one and the video lands on it (first and last frame)" value={end} onChange={setEnd} />
              )}
            </div>
          )}

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StepNumber n={mode === "i2v" ? 2 : 1} />
              <label htmlFor={`lab-${mode}-prompt`} className={SECTION_LABEL}>
                {mode === "i2v" ? "What should happen" : "The shot, in your words"}
              </label>
              <span className="text-2xs text-muted">sent exactly as typed</span>
              {engine && <HelpTip label="the encoder">The encoder: {engine.encoderDisclosure}</HelpTip>}
              {mode === "t2v" && <SurpriseShotButton surprise={surprise} />}
            </div>
            <textarea ref={promptBox} id={`lab-${mode}-prompt`} value={prompt} onChange={(event) => { setPrompt(event.target.value); saveDraft(mode, event.target.value); trackCaret(event.target); }} onSelect={(event) => trackCaret(event.target as HTMLTextAreaElement)} rows={promptRows(prompt)} placeholder={mode === "i2v" ? "What moves, and how. The picture already shows who and where. Nothing is added to these words." : "The whole shot: who or what is in it, where, the light, and what moves. Nothing is added to these words."} className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 text-sm leading-relaxed text-fg placeholder:text-muted/50" />
            <p className="break-all font-mono text-2xs text-muted">{utf8ByteLength(prompt)} bytes · sha256 {promptSha ? promptSha.slice(0, 16) : "…"}</p>
            {mode === "t2v" && <SurpriseShotNotice surprise={surprise} prompt={prompt} />}
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StepNumber n={mode === "i2v" ? 3 : 2} />
              <SectionLabel>Who&apos;s in it</SectionLabel>
              <span className="text-2xs text-muted">optional: a character trained in Train</span>
              <HelpTip label="Who's in it">An adapter is a small file trained on one character. Their trigger word in your words calls them up, and only while their adapter is chosen here. Every training run saves a checkpoint every so many steps and each one is kept for testing; the one you mark available in Train → Use is that character&apos;s entry here, by name. The rest stay under Show test checkpoints.</HelpTip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select aria-label="Who's in it" value={adapterSha ?? ""} onChange={(event) => setAdapterSha(event.target.value || null)} size="sm" className="min-w-0 flex-1">
                <option value="">Nobody · no adapter</option>
                {/* A loaded Run's adapter the registry no longer offers is named, not shown as Nobody; Render refuses it below. */}
                {adapterSha && adapters !== null && !chosenAdapter && <option value={adapterSha}>{adapterSha.slice(0, 12)} · not offered by the registry now</option>}
                {who.finalized.map((entry) => (
                  <option key={entry.sha256} value={entry.sha256}>{labFinalizedLabel(entry, who.finalized)}</option>
                ))}
                {/* The chosen test checkpoint stays named while the switch is off: the list never shows Nobody for a choice. */}
                {chosenHidden && <option value={chosenAdapter.sha256}>{labAdapterOptionLabel(chosenAdapter)}</option>}
                {showTestCheckpoints && who.testing.map((group) => (
                  <optgroup key={group.key} label={group.label}>
                    {group.adapters.map((entry) => <option key={entry.sha256} value={entry.sha256}>{labTestCheckpointLabel(entry)}</option>)}
                  </optgroup>
                ))}
              </Select>
              {adapterSha && (
                <label className="flex items-center gap-1 text-meta text-muted">
                  strength
                  <input aria-label="Adapter strength" type="number" min={0} max={2} step={0.05} value={adapterStrength} onChange={(event) => setAdapterStrength(Number(event.target.value))} className="focusable w-20 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-xs text-fg" />
                </label>
              )}
            </div>
            {!showTestCheckpoints && who.unfinalized.map((entry) => (
              <p key={entry.subject} className="text-2xs leading-relaxed text-muted">{entry.subject} has no finalized adapter yet: {entry.checkpoints} test checkpoint{entry.checkpoints === 1 ? "" : "s"} from {entry.runs} training run{entry.runs === 1 ? "" : "s"}. Mark the one you judge best available in Train → Use and it appears here by name.</p>
            ))}
            {testCheckpointCount > 0 && (
              <button type="button" onClick={() => setShowTestCheckpoints((open) => !open)} className="focusable text-meta text-accent hover:underline">{showTestCheckpoints ? "Hide test checkpoints" : `Show test checkpoints (${testCheckpointCount})`}</button>
            )}
            {adapters !== null && adapters.length === 0 && (
              <p className="text-2xs leading-relaxed text-muted">No adapter is registered yet, so the model draws whoever your words describe. Train a character in the Train tab: each checkpoint it saves is registered and listed here. <span className="font-mono">POST /api/adapters/import</span> registers a LoRA and checks that ComfyUI would load every key.</p>
            )}
            {chosenAdapter && triggerRefusal && (
              <div className="flex flex-wrap items-center gap-2 rounded border border-warm/50 bg-bg/40 px-2 py-1">
                <p className="min-w-0 flex-1 text-2xs leading-relaxed text-warm">Your words do not contain &ldquo;{chosenAdapter.trigger}&rdquo; as a word of its own, so Render is refused. The Lab never adds it.</p>
                <button type="button" onClick={insertTrigger} className="focusable shrink-0 rounded border border-line px-2 py-0.5 text-meta text-fg hover:border-line-strong">Insert &ldquo;{chosenAdapter.trigger}&rdquo; at the cursor</button>
              </div>
            )}
            {chosenAdapter && <p className={cn("text-2xs leading-relaxed", chosenAdapter.state === "available" ? "text-fg/85" : "text-warm")}>{labChosenAdapterStatus(chosenAdapter, adapters ?? [])}</p>}
            {chosenAdapter && (
              <p className="text-2xs leading-relaxed text-muted">{chosenAdapter.subject}&apos;s adapter, trained on {labAdapterBaseName(chosenAdapter.baseSha256)}, {chosenAdapter.header.ranks.length ? `rank ${chosenAdapter.header.ranks.join("/")}, ` : ""}{chosenAdapter.licence === "ltx-2.x-community" ? "LTX-2.x Community License" : chosenAdapter.licence}. The selected checkpoint and strength apply to both stages of the two-stage Lab fork. Review the finished take and its receipt before choosing it for a project.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <StepNumber n={mode === "i2v" ? 4 : 3} />
              <SectionLabel>Length and shape</SectionLabel>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label="Length in seconds" type="number" step={0.5} min={1} max={20} value={durationSeconds} onChange={(event) => setDurationSeconds(Number(event.target.value))} className="focusable w-20 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
              <span className="text-meta text-muted">seconds</span>
              <span className="font-mono text-2xs text-muted">{frames} frames at {fps} fps</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {sizes.map((size) => (
                <button key={size.label} type="button" onClick={() => setSize(size.width, size.height)} className={cn("focusable rounded border px-2 py-0.5 text-meta", width === size.width && height === size.height ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>
                  {size.label}
                </button>
              ))}
            </div>
            {mode === "i2v" && start && !sizeTouched && mismatch <= 0.01 && <p className="text-2xs leading-relaxed text-muted">The shape follows your picture: <span className="font-mono">{width}×{height}</span>.</p>}
            {mismatch > 0.01 && (
              <p className="text-2xs leading-relaxed text-warm">
                The model centre-crops your picture to {width}×{height} ({Math.round(mismatch * 100)}% off its shape).{" "}
                <button type="button" onClick={() => setSizeTouched(false)} className="focusable text-accent hover:underline">Match the picture</button>
              </p>
            )}
            {durationSeconds > 16.04 && <p className="text-2xs text-warm">Past 16.04 s nothing has been measured on this lane; 20 s is the model's own ceiling.</p>}
          </div>

          <LabAdvancedArea id={`lab-${mode}-advanced`} open={advancedOpen} onToggle={toggleAdvanced} summary={advancedSummary}>
            <div className="space-y-2">
              <SectionLabel>Engine</SectionLabel>
              <p className="text-2xs leading-relaxed text-muted">Which model and graph make the take. House runs production&apos;s own settings untouched, the control every other take is judged against; Custom opens every lever on the Lab&apos;s copy of the graph.</p>
              <Select aria-label="Lane" value={lane} onChange={(event) => chooseLane(event.target.value as LabVideoLane)}>
                {LAB_VIDEO_LANES.filter((entry) => mode === "i2v" || entry.t2v).map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.label} · {entry.blurb}</option>
                ))}
              </Select>
              {laneDefinition.presets && (
                <div className="flex flex-wrap items-center gap-2">
                  {laneDefinition.bf16 && <Segmented label="Precision" value={precision} onChange={setPrecision} options={[{ id: "int8", label: "INT8" }, { id: "bf16", label: "BF16" }]} />}
                  <Segmented label="Preset" value={preset} onChange={choosePreset} options={laneDefinition.presetIds.map((id) => ({ id, label: LAB_VIDEO_PRESETS.find((entry) => entry.id === id)!.label }))} />
                </div>
              )}
              {/* With an adapter, House and Max run the adapter fork, not production: the route's note says what they are. */}
              {laneDefinition.presets && !(adapterSha && preset !== "custom") && <p className="text-2xs leading-relaxed text-muted">{presetDefinition.blurb}</p>}
              {preset === "max" && laneDefinition.presets && LAB_MAX_RUNGS.length > 0 && (
                <ul className="space-y-0.5 text-2xs text-muted">
                  {LAB_MAX_RUNGS.map((rung) => <li key={rung.slotId}>Max rung · {rung.slotId} = {String(rung.value)}: {rung.evidence}</li>)}
                </ul>
              )}
              {precision === "bf16" && <p className="text-2xs leading-relaxed text-warm">BF16 needs ComfyUI under d0 (under --gpu-only it OOM-killed ComfyUI on 2026-09-14 and twice on 2026-09-26). On the Spark the guardian restarts ComfyUI into d0 for this Run and back to studio afterwards; nothing falls back to INT8. If it cannot, its refusal is shown here verbatim.</p>}
              {devPresets && <p className="text-2xs leading-relaxed text-warm">Dev (guided) needs ComfyUI under d0 until one dev Run is measured under studio (estimated ~{DEV_LTX_ESTIMATED_WEIGHTS_GIB} GiB of weights, the INT8 original beside a LoRA-patched copy, under d0 as well; d0 is the only policy that has held a set that size). On the Spark the guardian restarts ComfyUI into d0 for this Run and back to studio afterwards; nothing falls back to the distilled lane. If it cannot, its refusal is shown here verbatim. Unmeasured: stage 1 runs its guided steps (20 at the vendor values, two model passes each) where the distilled lane runs 8 unguided ones.</p>}
              {route?.note && <p className="text-2xs leading-relaxed text-muted">{route.note}</p>}
              {engine && target && <p className="font-mono text-2xs text-muted/90">{target.packageId}</p>}
            </div>

            <div className="space-y-1">
              <SectionLabel>Exact size and frame rate</SectionLabel>
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label="Width" type="number" step={quantum} min={256} max={1920} value={width} onChange={(event) => setSize(Number(event.target.value), height)} className="focusable w-24 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
                <span className="text-muted">×</span>
                <input aria-label="Height" type="number" step={quantum} min={256} max={1920} value={height} onChange={(event) => setSize(width, Number(event.target.value))} className="focusable w-24 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
                <span className="text-meta text-muted">px at</span>
                <input aria-label="Frame rate" type="number" step={1} min={8} max={60} value={fps} onChange={(event) => setFps(Number(event.target.value))} className="focusable w-16 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
                <span className="text-meta text-muted">fps</span>
              </div>
              <p className="text-2xs leading-relaxed text-muted">Sides on this lane&apos;s grid of <span className="font-mono">{quantum}</span> px; the length&apos;s frame count follows the frame rate (<span className="font-mono">{frames}</span> frames now).</p>
            </div>

            {selectionSlots.length > 0 && (
              <section className="min-w-0 space-y-2 rounded-md border border-accent/30 bg-panel-2/40 p-2" aria-label="Sparse attention selection">
                <p className="text-meta text-fg">Explicit attention selection · all seven fields required</p>
                <p className="text-2xs text-muted">Choose exact UTF-16 prompt spans and up to eight sparse rows per stage. Nothing selects a trigger, head or face region for you. Missing tokenizer/grid witnesses or the 64 MiB capture bound leave the measurement unresolved; sampling continues. This research package has no execution-parity qualification.</p>
                {selectionSlots.map(slot => {
                  let rule = slot.rule;
                  if (slot.id === "attentionStage2Callback" && rule.valueKind === "integer") {
                    try { rule = {...rule, max: attentionStage2CallbackMax(knobValues.stage2Ladder)}; } catch { /* The resolver names the invalid ladder. */ }
                  }
                  return <LabSlotControl key={slot.id} rule={rule} value={selection[slot.id] ?? ""} house={slot.house} idPrefix={`lab-${mode}-selection`} onChange={value => setSelection(current => ({...current, [slot.id]:value}))} />;
                })}
              </section>
            )}
            {knobSlots.length > 0 && (
              <div className="rounded border border-line/70 bg-bg/40">
                <button type="button" aria-expanded={knobsOpen} onClick={() => setKnobsOpen((open) => !open)} className="focusable flex w-full items-center justify-between px-2 py-1 text-left text-meta text-muted hover:text-fg">
                  <span>Levers · the {knobSlots.length} settings this engine&apos;s package declares{route?.editable ? "" : ` · ${presetDefinition.label.replace(" · unmeasured", "")} values, read only`}</span>
                  <span>{knobsOpen ? "hide" : "show"}</span>
                </button>
                {knobsOpen && (
                  <div className="space-y-2 px-2 pb-2">
                    {route?.editable ? (
                      <>
                        {knobSlots.map((slot) => (
                          <LabSlotControl key={slot.id} rule={slot.rule} value={knobValues[slot.id]} house={slot.house} idPrefix={`lab-${mode}-knob`} onChange={(value) => setKnobs((current) => ({ ...knobValues, ...current, [slot.id]: value }))} />
                        ))}
                        <button type="button" onClick={() => setKnobs({ ...house })} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">Reset every lever to {devPresets ? "this package's own values (Vendor Comfy)" : "House"}</button>
                      </>
                    ) : (
                      <>
                        <ul className="space-y-0.5 text-meta">
                          {knobSlots.map((slot) => (
                            <li key={slot.id} className="flex justify-between gap-2">
                              <span className="text-fg/85">{slot.rule.label}</span>
                              <span className={cn("text-right font-mono text-2xs", knobValues[slot.id] !== slot.house ? "text-accent" : "text-muted")}>{labSlotValueLabel(slot.rule, knobValues[slot.id])}</span>
                            </li>
                          ))}
                        </ul>
                        {laneDefinition.presets && (
                          <button type="button" onClick={() => choosePreset("custom")} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">Open these levers (Custom)</button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {target?.hasNegativeSlot && (
              <details open={negativeLive} className={cn("rounded border bg-bg/40", negativeLive ? "border-warm/50" : "border-line/70")}>
                <summary className={cn("cursor-pointer px-2 py-1 text-meta", negativeLive ? "text-warm" : "text-muted")}>
                  {negativeLive
                    ? `Negative · LIVE in stage 1 at CFG ${videoCfg}/${audioCfg}; stage 2 runs CFG 1`
                    : stageOneGuided ? "Negative · inert: stage-1 CFG is 1" : "Negative · bound, but inert at CFG 1 (§8ar)"}
                  {negative.length > 0 ? " · has text" : ""}
                </summary>
                <div className="space-y-1 px-2 pb-2">
                  <textarea aria-label="Negative prompt" value={negative} onChange={(event) => setNegative(event.target.value)} rows={2} className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2 py-1 text-xs text-fg" />
                  {negativeLive ? (
                    <p className="text-2xs leading-relaxed text-muted">LTXVDualCFGGuider runs stage 1 at CFG {videoCfg} on video and {audioCfg} on audio, so these words steer stage 1 away from them (empty is the plain unconditional prompt). Stage 2 runs CFG 1, where the negative cancels. Bound exactly as typed; nothing is added. Unmeasured on the Spark.</p>
                  ) : stageOneGuided ? (
                    <p className="text-2xs leading-relaxed text-muted">Both stage-1 scales are 1, so the dev guider falls back to plain CFG 1 and the negative branch cancels. Raise a stage-1 CFG and it becomes live.</p>
                  ) : (
                    <p className="text-2xs leading-relaxed text-muted">Both LTX guiders run CFG 1, where the negative branch cancels exactly: filling it was measured pixel-identical to leaving it empty. It is bound as typed, for the record only. Say what you want instead.</p>
                  )}
                  {stageOneGuided && engine?.negativeHint && <p className="text-2xs leading-relaxed text-muted/80">{engine.negativeHint}</p>}
                </div>
              </details>
            )}

            <div className="space-y-1">
              <SectionLabel>Seeds</SectionLabel>
              <p className="text-2xs leading-relaxed text-muted">The seed is the take&apos;s random starting point: another seed gives the same words a different take. Several seeds make one take each, one Run per seed.</p>
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label="Seed" type="number" min={0} max={2147483647} value={seeds?.[0] ?? ""} onChange={(event) => setSeeds((current) => [Math.max(0, Math.floor(Number(event.target.value) || 0)), ...current.slice(1)])} className="focusable w-36 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-sm text-fg" />
                <button type="button" onClick={() => setSeeds((current) => [randomLabSeed(), ...current.slice(1)])} className="focusable rounded border border-line px-2 py-1 text-meta text-muted hover:text-fg">Roll</button>
                <Select aria-label="Seeds to render" value={seedCount} onChange={(event) => setSeeds((current) => [current[0], ...Array.from({ length: Number(event.target.value) - 1 }, () => randomLabSeed())])} size="xs" inline>
                  {[1, 2, 4, LAB_MAX_SEEDS_PER_REQUEST].map((count) => (
                    <option key={count} value={count}>× {count} seed{count === 1 ? "" : "s"}</option>
                  ))}
                </Select>
              </div>
              <p className="text-2xs text-muted">This is the stage-1 seed. Stage 2 has its own ({knobValues.stage2Seed !== undefined ? `now ${knobValues.stage2Seed}` : "fixed in this package's graph"}); the recipe card reads both back.</p>
            </div>

            <details className="rounded border border-line/70 bg-bg/40">
              <summary className="cursor-pointer px-2 py-1 text-meta text-muted">The exact request Render sends <span className="font-mono text-2xs">· Preview submission (JSON)</span></summary>
              {request && chosenAdapter && (
                <p className="px-2 pb-1 font-mono text-2xs text-fg/90">Adapter: {chosenAdapter.subject} · sha256 {chosenAdapter.sha256.slice(0, 12)} · strength {String(request.slotValues.adapterStrength ?? adapterStrength)} · trigger &ldquo;{chosenAdapter.trigger}&rdquo; · {request.packageId}</p>
              )}
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all px-2 pb-2 font-mono text-2xs text-fg/80">
                {request ? JSON.stringify(request, null, 2) : refusal}
              </pre>
            </details>
          </LabAdvancedArea>

        </div>
      </WorkbenchPanel>
    )} stage={focus ? (
          <LabVideoResult runId={focus} offers={offers} onAdmitted={admitted} onCompare={onCompare} onOpenRun={onOpenRun} onLadder={onLadder} onLoadRecipe={requestLoad} onDetail={setFocusRun} onUseAsClip={onSendClip} useAsClipLabel="Use in Video → Video" />
        ) : (
          <EmptyState media title="Your take plays here">
            <ol data-lab-first-steps className="mx-auto max-w-sm space-y-0.5 text-left">
              {(mode === "i2v" ? [
                "Add a start picture: drop or paste one, or pick a Lab still, a shot keyframe, a saved frame or a character.",
                "Say what should happen, in your own words. They are sent exactly as you type them.",
                "Press Render. The take joins the GPU queue and plays here when it is done.",
              ] : [
                "Describe the shot in your own words, or press ✦ Surprise me for one to start from.",
                "Optionally choose Who's in it: a character trained in the Train tab.",
                "Press Render. The take joins the GPU queue and plays here when it is done.",
              ]).map((step, index) => <li key={step}><span className="font-semibold text-fg/90">{index + 1}.</span> {step}</li>)}
            </ol>
            <p className="mt-2">Under a finished take: Reproduce makes it again, Change one thing moves one setting, Ladder from this take tries several values side by side, and a saved frame can go to a shot. The Executed Recipe, the rail&apos;s second tab, is read from the Run&apos;s receipt, so its seeds and settings are the ones that really ran.</p>
          </EmptyState>
        )} rail={(
      <LabTakesRail
        id={`lab-${mode}-rail`}
        title={`Your latest ${offer.label} takes`}
        items={results.map((run) => labRunRailItem(run, <LabRunRailTile run={run} selected={run.runId === focus} now={now} onSelect={setFocus} />))}
        selected={focus}
        onSelect={setFocus}
        total={resultsTotal}
        onBrowseAll={onBrowse ? () => onBrowse(`mode:${mode}`) : undefined}
        browseLabel={`All${resultsTotal !== null ? ` ${resultsTotal.toLocaleString("en-US")}` : ""} ${offer.label} takes →`}
        empty={`Your ${offer.label} takes line up here, newest first. Choose one to play it on the stage.`}
        recipe={focus ? <LabRunInspector runId={focus} run={focusRun?.runId === focus ? focusRun : null} open held={false} onOpenChange={(open) => { if (!open) setRailTab("takes"); }} /> : null}
        tab={railTab}
        onTabChange={setRailTab}
      />
    )} />
  );
}
