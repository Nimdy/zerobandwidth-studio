"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { ACCENT_WASH, Button, Select, TextInput } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import { LabTakePicker } from "@/components/rnd/lab/take-browser/take-picker";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";
import { LAB_POSTER_CELL_COUNT, labPosterCellFrame } from "@/lib/lab/lab-poster-cells";
import { useLabPoster } from "@/components/rnd/lab/take-browser/use-lab-poster";
import { Notice } from "@/components/ui/workbench";
import { useCaptionWriter } from "@/components/rnd/lab/train/use-caption-writer";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import type { LabRunListing } from "@/lib/lab/lab-store";
import {
  captionCarriesTrigger,
  isCharacterViewItem,
  TRAINING_ANGLES,
  TRAINING_FRAMINGS,
  TRAINING_LIGHT_TAGS_MAX,
  TRAINING_REASON_MAX,
  TRAINING_WHY_MAX,
  type TrainingItemKind,
  type TrainingItemTags,
  type TrainingItemView,
  type TrainingRole,
  type TrainingSetSummary,
  type TrainingSetView,
} from "@/lib/training/training-contract";
import {
  ANGLE_LABELS,
  FRAMING_LABELS,
  coverageBoard,
  coverageGaps,
  itemAdvisories,
  itemMatches,
  readinessFacts,
  type CoverageBoard,
  type CoverageFilter,
} from "@/lib/training/training-coverage";
import type { TrainingSetAuditEnvelope } from "@/lib/training/training-set-audit";
import { TRAINING_RECIPES } from "@/lib/training/training-recipes";
import { AuditItemFacts, AuditSummary, trainingAuditImageUrl } from "@/components/rnd/lab/train/set-audit-view";
import { trainKeyAction } from "@/lib/training/train-keys";
import { JSON_HEADERS, NO_STORE, answer, errorText, useTrainingSetAudit, type Character, type TrainingRunSummary } from "@/components/rnd/lab/train/use-train-data";
import { CaptionEditor } from "@/components/rnd/lab/train/caption-editor";
import { Chip, LintedCaption, TrainCard } from "@/components/rnd/lab/train/train-ui";
import { useWindowFit } from "@/components/rnd/lab/train/use-window-fit";
import { castFormWhy, subjectWords, type SubjectWords } from "@/lib/training/training-subject";
import { TRAINING_SET_TARGET } from "@/lib/training/training-next-step";
import type { TrainWordsHandoff } from "@/components/rnd/lab/train/train-tab";
import { StarterPack } from "@/components/rnd/lab/train/starter-pack";
import { FillSet } from "@/components/rnd/lab/train/fill-set";
import { starterPackQuery } from "@/lib/training/training-starter-pack";
import type { TrainingFillEntry } from "@/lib/training/training-fill-plan";
import { CastFormRow } from "@/components/cast-form-row";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabMasterEncode } from "@/lib/lab/lab-video-presets";
import { growGuideSteps, type GrowGuideStep } from "@/lib/training/training-grow-guide";
import { TriggerCheck } from "@/components/rnd/lab/train/trigger-check";
import { ChangeTrigger } from "@/components/rnd/lab/train/change-trigger";

/**
 * SET (Training Studio §5.3): her training set from your Lab takes. The
 * coverage board (counts, each axis naming its source) and the item
 * inspector on the left; the contact sheet on the right, every tile with its
 * role, the why you typed, the EXACT caption bytes with the lint underlined,
 * its advisories (never gates) and where it came from. For a person, above
 * them, what the set needs (each line with its source) and whether it trains
 * on their own Canvas headshot.
 *
 * Adding is from the take picker: pick takes, pick their frames by picture,
 * and read the captions the caption writer fills in from each picture (or
 * write your own; a box you typed in is never written over), then one POST
 * per picture, in order, stopping at the first refusal and showing it word
 * for word. Each
 * edit is one PATCH through its Save button. The k, h, d, e, i and n keys
 * only set the inspector's draft or move its focus: the write is still Save.
 *
 * Choosing a tile brings its inspector into view: from stage-fit up the held
 * left column scrolls to it; below stage-fit it opens as a sheet over the
 * bottom of the screen (above the radio bar) with its own Close, so the
 * caption box is never somewhere off the screen.
 */

/** From stage-fit up (app/globals.css) the inspector is held in the left column; below it, a bottom sheet. */
const STAGE_FIT = "(width >= 80rem) and (height >= 43rem)";

/** The light tags as the box holds them: split on commas only when the draft is saved, so a comma can be typed. */
export function parseLightTags(text: string): string[] {
  return [...new Set(text.split(",").map((entry) => entry.trim()).filter(Boolean))].slice(0, TRAINING_LIGHT_TAGS_MAX);
}

const ROLE_LABEL: Readonly<Record<TrainingRole, string>> = Object.freeze({ train: "train", "held-out": "held out", dropped: "dropped" });
const ROLE_TONE: Readonly<Record<TrainingRole, "good" | "warm" | "danger">> = Object.freeze({ train: "good", "held-out": "warm", dropped: "danger" });

function Thumb({ item, className }: { item: TrainingItemView; className?: string }) {
  if (item.source.ref && item.kind !== "take-clip") {
    /* eslint-disable-next-line @next/next/no-img-element -- the bytes the item is bound to, served by the ComfyUI view route */
    return <img src={labMediaUrl(item.source.ref, 320)} alt={`Item ${item.position}`} className={cn("h-full w-full object-contain", className)} />;
  }
  if (item.kind === "character-view") return null;
  return <LabTakePoster runId={item.source.runId} mode="i2v" alt={`Item ${item.position}, a clip`} className={className} />;
}

const AUTHORITY_WORDS: Readonly<Record<"identity-source" | "reviewed-adoption" | "upload", string>> = Object.freeze({
  "identity-source": "identity source",
  "reviewed-adoption": "reviewed adoption",
  upload: "your upload",
});
const VIEW_WORDS: Readonly<Record<string, string>> = Object.freeze({ headshot: "Headshot", front: "Front", body: "Full Body", side: "Side", back: "Back", look: "Look" });

/** "Back", or "Look · Neon streetwear" for a look. */
function pictureWords(view: string, lookName?: string | null): string {
  return view === "look" ? `Look · ${lookName || "untitled"}` : VIEW_WORDS[view] ?? view;
}

/**
 * WHAT A PERSON'S SET NEEDS (2026-11-13, owner-approved guidance from earlier sets and measurements). Words only:
 * nothing here looks at a picture, changes the set or gates Start. Each line names its source when pointed at, as
 * the Brief's "What it cannot do" does. A faceless subject (a being of light) is not shown it: its headshot as a
 * reference drew human legs (MEASURED_REFERENCE §8cg) and it has no eyes to keep open.
 */
function setNeedsLines(words: SubjectWords): readonly { readonly key: string; readonly line: string; readonly source: string }[] {
  return [
    {
      key: "headshot",
      line: `${words.Possessive} approved headshot, as a picture to train on.`,
      source: "the pre-wipe audit (2026-10-11, old repo docs/LTX_2_5_CREATIVE_LAB_AUDIT_20261011.md): Bandwidth's first set had no headshot, and its front-facing frames had soft, unequal eyelids; the corrective set (2026-10-12, run ad18a57b), her approved headshot first, was accepted by the owner (MEASURED_REFERENCE §8cn)",
    },
    {
      key: "eyes",
      line: "Calm, open-eyed, front-facing close-ups. Closed or squinting eyes can be learned too.",
      source: "the owner's drops of 2026-10-11 (\"eye is wrong\", \"bad eye\") and the audit's (both eyes shut: cannot anchor the eyes); MEASURED_REFERENCE §8cn: the 2026-11-13 set's 8 close-ups had 6 with the eyes closed, squinting, half-lidded or looking aside, and its takes blinked and drooped where October's open-eyed set held the eyes open (one pair of seeds; the link is an inference)",
    },
    {
      key: "framing",
      line: "Mostly chest-up and waist-up pictures, not mostly full figures: a full figure's face is too small to teach the eyes.",
      source: "MEASURED_REFERENCE §8c (a full-body face, 98 px tall at 1920×1088, scored as a stranger) and the pre-wipe audit (small full-body faces kept for the body and outfit, not the eyes); MEASURED_REFERENCE §8cn: the accepted 2026-10-12 set was the headshot, then chest-up, waist-up and full-length pictures and a back view; the 2026-11-13 set was 16 full figures of 30 (her face 82–109 px at the training bucket), with no waist-up picture and no headshot",
    },
    {
      key: "softer",
      line: "Frames cut from video takes are softer than the pictures they came from.",
      source: "MEASURED_REFERENCE §8l (2026-09-19): a clip's faces carry about half the sharpness (Laplacian variance) of the still it started from, from its first frame",
    },
    {
      key: "trigger",
      line: "A trigger whose pieces are not words: LTX reads \"hband\" as h · band, and the band showed up as headbands.",
      source: "LTX's own tokenizer (lib/qa/trigger_tokens.py, 2026-11-15) splits hband into h + band; LTX_2_5_REFERENCE \"the headband again\": the band appeared with the adapter and without it",
    },
  ];
}

/**
 * The list, and on its headshot line whether the set trains on the subject's own Canvas headshot: a character-view
 * item of this character's "headshot" view in the train role. That is a comparison of the set's own records (the
 * character id and the view each item was added as), never of pictures. `headshot` is null when there is no set yet
 * or the character has no headshot on record.
 */
function SetNeeds({ name, words, headshot }: { name: string; words: SubjectWords; headshot: "in" | "missing" | null }) {
  return (
    <TrainCard title={`What ${name}'s set needs`} tag="code" tagDetail="this build's words, from earlier sets and measurements; each line's source is shown when you point at it" data-train-set-needs="">
      <ul className="list-disc space-y-0.5 pl-4">
        {setNeedsLines(words).map((entry) => (
          <li key={entry.key} title={`Source: ${entry.source}`} className="text-meta leading-relaxed text-fg/90">
            {entry.line}
            {entry.key === "headshot" && headshot === "in" && <span className="ml-1.5 text-good">✓ in this set</span>}
            {entry.key === "headshot" && headshot === "missing" && <span data-train-headshot-missing="" className="ml-1.5 text-warm">{`Not among this set's training pictures yet: Add ${words.possessive} Canvas pictures… offers it.`}</span>}
          </li>
        ))}
      </ul>
    </TrainCard>
  );
}

/**
 * THE GAPS LINE, HONESTLY (owner, 2026-11-15: "coverage is missing data"). `coverageGaps` names a missing angle or
 * framing only on an axis the artist has tagged, so an untagged set used to read "Gaps: none", which was false
 * comfort. With no angle or framing tag the board cannot say what is missing, and says so; with some, the pictures
 * it did not count are named. A world past its share is a fact either way (its lineage needs no tag).
 */
export function coverageGapsLine(board: CoverageBoard, gaps: readonly string[]): { readonly state: "unknown" | "gaps" | "none"; readonly line: string } {
  const tagged = (counts: Readonly<Record<string, number>>) => Object.values(counts).some((count) => count > 0);
  const kept = board.kinds.stills + board.kinds.clips;
  if (kept === 0) return { state: "unknown", line: "Gaps: no pictures yet." };
  if (!tagged(board.angle.counts) && !tagged(board.framing.counts)) {
    return { state: "unknown", line: `Gaps: not known. No picture has an angle or framing tag, so this board cannot say what is missing; look at the pictures themselves.${gaps.length ? ` It can see: ${gaps.join(" · ")}.` : ""}` };
  }
  const uncounted = [board.angle.untagged ? `${board.angle.untagged} without an angle` : null, board.framing.untagged ? `${board.framing.untagged} without a framing` : null].filter(Boolean);
  const note = uncounted.length ? ` (not counted: ${uncounted.join(", ")})` : "";
  return gaps.length ? { state: "gaps", line: `Gaps: ${gaps.join(" · ")}${note}.` } : { state: "none", line: `Gaps: none among the tagged pictures${note}.` };
}

function provenanceLine(item: TrainingItemView): string {
  if (item.kind === "character-view") return `Canvas ${pictureWords(item.source.view, item.source.lookName)} · ${AUTHORITY_WORDS[item.source.authority]} · copied ${item.source.inputSha256.slice(0, 8)}…`;
  const chain = item.lineage?.chain ?? [];
  if (!chain.length) return `${item.source.runId.slice(0, 8)}${typeof item.source.frame === "number" ? ` frame ${item.source.frame}` : ""} · lineage not read`;
  return chain.map((link, index) => {
    const klein = /klein/i.test(link.packageId) ? " (klein)" : "";
    const tail = index === chain.length - 1 && typeof item.source.frame === "number" ? ` frame ${item.source.frame}` : "";
    return `${link.mode} ${link.runId.slice(0, 8)}${klein}${tail}`;
  }).join(" → ");
}

interface Draft {
  caption: string;
  role: TrainingRole;
  droppedReason: string;
  why: string;
  tags: TrainingItemTags;
  /** The light box's own text, exactly as typed (commas and all); parsed into tags at Save. */
  lightText: string;
}

function draftOf(item: TrainingItemView): Draft {
  return { caption: item.caption, role: item.role, droppedReason: item.droppedReason ?? "", why: item.why ?? "", tags: item.tags, lightText: (item.tags.light ?? []).join(", ") };
}

/** The tags Save sends: the draft's, with the light box's text read into words (none: no light key). */
function tagsToSave(draft: Draft): TrainingItemTags {
  const { light: _light, ...rest } = draft.tags;
  void _light;
  const light = parseLightTags(draft.lightText);
  return light.length ? { ...rest, light } : rest;
}

export function SetStop({ subject, sets, setId, onChooseSet, set, setReadError, runs, onReload, onCreated, onOpenTool, videoOffer = null, masterEncode = "codec-default", onCharacterChanged }: {
  subject: Character;
  sets: readonly TrainingSetSummary[];
  setId: string | null;
  onChooseSet: (setId: string) => void;
  set: TrainingSetView | null;
  setReadError: string | null;
  runs: readonly TrainingRunSummary[];
  onReload: () => Promise<void>;
  onCreated: (setId: string) => Promise<void>;
  onOpenTool: (tab: "t2v" | "i2v" | "image", handoff?: TrainWordsHandoff) => void;
  /** Image → Video's offer on this machine, for the starter pack's requests; null where it is not offered. */
  videoOffer?: LabModeOffer | null;
  masterEncode?: LabMasterEncode;
  /** The characters are read again after this step records a character's form and pronoun. */
  onCharacterChanged?: () => Promise<void> | void;
}) {
  const [filter, setFilter] = useState<CoverageFilter | null>(null);
  /* "Add from takes" opened on a query (the starter pack's own takes), or on the picker's last one. */
  const [pickQuery, setPickQuery] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState<readonly LabTakeRow[]>([]);
  const [addPlan, setAddPlan] = useState<ReadonlyMap<string, TrainingFillEntry> | null>(null);
  const [bulk, setBulk] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [dropReason, setDropReason] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newTrigger, setNewTrigger] = useState("");

  const activeSetId = useRef(set?.setId ?? null);
  activeSetId.current = set?.setId ?? null;
  const auditRead = useTrainingSetAudit(set?.setId ?? null);
  const [auditRecipeId, setAuditRecipeId] = useState("ltx25-subject-stills-v2");
  const [trainerView, setTrainerView] = useState(false);
  const audit = auditRead.audit;
  const auditCurrent = !!set && !!audit && audit.setDigest === set.digest && audit.recipeId === auditRecipeId && audit.recipeDigest === auditRead.currentRecipeDigest;
  const auditItems = useMemo(() => new Map(audit?.items.map((item) => [item.itemId, item]) ?? []), [audit]);
  const auditedItem = (item: TrainingItemView) => {
    const measured = auditCurrent ? auditItems.get(item.itemId) : null;
    return measured?.bytesSha256 === item.bytesSha256 ? measured : null;
  };

  const items = useMemo(() => set?.items ?? [], [set]);
  const focused = items.find((item) => item.itemId === focus) ?? null;
  useEffect(() => { setDraft(focused ? draftOf(focused) : null); }, [focused]);
  /*
   * A tile chosen: its inspector comes into view. From stage-fit up only the held left column scrolls (to put
   * the inspector at its top), never the page; below stage-fit the inspector is a bottom sheet, always in view.
   */
  const inspector = useRef<HTMLElement | null>(null);
  /* Once the chosen item's draft is drawn (the inspector is then its full height), not on every keystroke. */
  const inspecting = focused && draft ? focused.itemId : null;
  useEffect(() => {
    if (!inspecting) return;
    const node = inspector.current;
    const column = node?.parentElement ?? null;
    const view = globalThis.window;
    if (!node || !column || !view?.matchMedia?.(STAGE_FIT).matches) return;
    column.scrollTop += node.getBoundingClientRect().top - column.getBoundingClientRect().top;
  }, [inspecting]);
  const words = subjectWords(subject.castForm?.pronoun);
  const board = useMemo(() => coverageBoard(items), [items]);
  const gaps = useMemo(() => coverageGaps(board), [board]);
  const coverage = coverageGapsLine(board, gaps);
  const judgingRoots = useMemo(() => {
    const roots = new Set<string>();
    for (const cell of set?.brief?.judging ?? []) if (cell.source.startsWith("from-take:")) roots.add(cell.source.slice("from-take:".length));
    for (const id of set?.brief?.beforeReelRunIds ?? []) roots.add(id);
    return roots;
  }, [set?.brief]);
  const embodiment = subject.castForm?.embodiment ?? null;
  const castForm = subject.castForm?.form ?? null;
  /* What a person's set needs, with whether it trains on their own Canvas headshot (by the items' records). */
  const headshot = !set || !subject.views?.headshot ? null
    : items.some((item) => item.role === "train" && isCharacterViewItem(item) && item.source.characterId === subject.id && item.source.view === "headshot") ? "in" : "missing";
  const needs = embodiment === "light-being" ? null : <SetNeeds name={subject.name} words={words} headshot={headshot} />;
  const advisories = useMemo(() => new Map(items.map((item) => [item.itemId, itemAdvisories(item, { items, trigger: set?.trigger ?? "", embodiment, judgingRoots })])), [items, set?.trigger, embodiment, judgingRoots]);
  const openAdvisories = [...advisories.values()].reduce((sum, list) => sum + list.filter((entry) => entry.kind !== "hands").length, 0);
  const newest = runs.find((entry) => entry.run.setId === set?.setId) ?? null;
  const facts = set ? readinessFacts(items, set.trigger, newest?.run.recipe.steps ?? 1000) : null;
  const changedSinceRun = newest && set && newest.run.setDigest !== set.digest ? newest : null;
  const locked = runs.some((entry) => ["queued", "running", "stopping"].includes(entry.status));
  const shown = items.filter((item) => itemMatches(item, filter));
  /* The two columns fit the window: the board and the inspector held on the left, the contact sheet scrolling on the right. */
  const fit = useWindowFit<HTMLDivElement>(set?.setId ?? null);

  const act = async (what: string, action: () => Promise<unknown>) => {
    setPending(what);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(null);
    }
  };
  const inspectTrainerView = () => set && act("audit", async () => {
    try {
      const value = await answer<TrainingSetAuditEnvelope>(fetch(`/api/training/sets/${set.setId}/audit`, {
        method: "POST", headers: JSON_HEADERS,
        body: JSON.stringify({ expectedSetDigest: set.digest, recipeId: auditRecipeId }),
      }));
      if (activeSetId.current !== set.setId) return;
      if (auditRead.replace(value)) setTrainerView(true);
    } catch (cause) {
      if (activeSetId.current === set.setId) throw cause;
    }
  });
  const save = () => focused && draft && set && act("save", async () => {
    await answer(fetch(`/api/training/sets/${set.setId}/items/${focused.itemId}`, {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify({ caption: draft.caption, role: draft.role, droppedReason: draft.role === "dropped" ? draft.droppedReason : null, why: draft.why.trim() ? draft.why : null, tags: tagsToSave(draft) }),
    }));
    await onReload();
  });
  /*
   * DROP THE SELECTED (owner, 2026-09-29: "I cannot remove them"). He ticked
   * four pictures and the only thing a selection could do was Replace in
   * captions; dropping one meant opening it and finding the role chips. Drop
   * and Put back work on the selection, one PATCH per item in the set's order,
   * stopping at the first refusal with its words. Nothing is deleted: a
   * dropped item keeps its bytes, its caption and the reason given, and trains
   * on nothing until it is put back.
   */
  const selectedItems = items.filter((item) => selected.includes(item.itemId));
  const toDrop = selectedItems.filter((item) => item.role !== "dropped");
  const toRestore = selectedItems.filter((item) => item.role === "dropped");
  const setRoles = (what: string, targets: readonly TrainingItemView[], body: Record<string, unknown>, verb: string) => set && act(what, async () => {
    let done = 0;
    for (const item of targets) {
      try {
        await answer(fetch(`/api/training/sets/${set.setId}/items/${item.itemId}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) }));
        done += 1;
      } catch (cause) {
        await onReload();
        throw new Error(`${done} ${verb}; item ${item.position} was refused: ${errorText(cause)}`);
      }
    }
    setSelected([]);
    setDropping(false);
    setDropReason("");
    await onReload();
  });
  const dropSelected = () => setRoles("drop", toDrop, { role: "dropped", droppedReason: dropReason }, "dropped");
  const restoreSelected = () => setRoles("restore", toRestore, { role: "train" }, "put back");
  const create = () => act("create", async () => {
    const body = await answer<{ set: TrainingSetView }>(fetch("/api/training/sets", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ subjectId: subject.id, trigger: newTrigger }) }));
    setNewTrigger("");
    await onCreated(body.set.setId);
  });

  /* The Set's keys: draft changes and focus only; the write is Save. */
  const onKey = useCallback((event: KeyboardEvent) => {
    const action = trainKeyAction({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target: event.target instanceof HTMLElement ? { tagName: event.target.tagName, role: event.target.getAttribute("role"), isContentEditable: event.target.isContentEditable } : null }, "set");
    if (!action || !focused) return;
    if (action.kind === "role") {
      event.preventDefault();
      setDraft((current) => current && ({ ...current, role: action.role }));
    } else if (action.kind === "caption" || action.kind === "insert-trigger") {
      event.preventDefault();
      document.getElementById("train-item-caption")?.focus();
    } else if (action.kind === "why") {
      event.preventDefault();
      document.getElementById("train-item-why")?.focus();
    }
  }, [focused]);
  useEffect(() => {
    const page = globalThis.window;
    if (!page?.addEventListener) return;
    page.addEventListener("keydown", onKey);
    return () => page.removeEventListener("keydown", onKey);
  }, [onKey]);

  /*
   * Owner, 2026-11-12: "you don't have enough images of her, would you like to generate some now?" and then "a full pack
   * that covers these ... and would work for any char". The pack is offered under the target, and before a set exists.
   */
  const pack = (withSet: boolean) => (
    <StarterPack subject={subject} words={words} embodiment={embodiment} offer={videoOffer} masterEncode={masterEncode} onReview={withSet ? (query) => { setPickQuery(query); setPicking(true); } : null} />
  );
  /* What the subject is and how it is spoken of, recorded where it is missing: every sentence on this step reads it. */
  const castRow = !subject.castForm ? (
    <div data-train-cast-form className="space-y-1 rounded-lg border border-warm/40 bg-warm/5 px-3 py-2">
      <p className="text-meta font-semibold text-fg">{`What ${subject.name} is isn't recorded yet, so these pages say "they".`}</p>
      <p className="max-w-5xl text-meta leading-relaxed text-muted">{castFormWhy(subject.name, set?.trigger)}</p>
      <ul><CastFormRow character={subject} recorded={null} onSaved={async () => { await onCharacterChanged?.(); }} /></ul>
    </div>
  ) : null;

  if (!set) {
    return (
      <div className="space-y-3">
        {castRow}
        {setReadError && <p role="alert" className="text-meta text-danger">{setReadError}</p>}
        <TrainCard title={`${subject.name}'s set`} tag="training">
          <p className="max-w-3xl text-meta leading-relaxed text-fg">Nothing trains on a picture you haven&apos;t seen. Grow the set in the Lab: a world in Text → Video, Put a character in (name the world&apos;s light), Image → Video, then add the takes here with your own words.</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <TextInput aria-label="Trigger for a new set" value={newTrigger} onChange={(event) => setNewTrigger(event.target.value)} placeholder="the trigger, e.g. bndw" className="h-8 w-44 py-1 text-xs" />
            <Button size="sm" variant="primary" disabled={!newTrigger || pending !== null} onClick={() => void create()}>Make the set</Button>
            <Button size="sm" variant="ghost" onClick={() => onOpenTool("t2v")}>Grow in the Lab →</Button>
          </div>
          <div className="mt-1.5 max-w-3xl"><TriggerCheck trigger={newTrigger} subjectName={subject.name} onPick={setNewTrigger} /></div>
          {error && <p role="alert" className="mt-1.5 text-meta text-danger">{error}</p>}
        </TrainCard>
        {needs}
        {pack(false)}
      </div>
    );
  }

  const cell = (axis: CoverageFilter["axis"], value: string, count: number, label: string, title?: string) => {
    const on = filter?.axis === axis && filter.value === value;
    return (
      <button key={`${axis}:${value}`} type="button" aria-pressed={on} title={title ?? `Show only ${label}`} onClick={() => setFilter(on ? null : ({ axis, value } as CoverageFilter))}
        className={cn("focusable min-w-0 rounded border px-1.5 py-0.5 text-left text-meta tabular-nums", on ? cn("border-accent/60", ACCENT_WASH) : count ? "border-line text-fg hover:border-line-strong" : "border-dashed border-line text-muted")}
      >
        <span className="block truncate text-2xs text-muted">{label}</span>
        {count}
      </button>
    );
  };

  return (
    <div className="space-y-2">
      {castRow}
      {/* One plain line; every count and the digest stay in its title. */}
      <p className="min-w-0 truncate text-meta text-fg/90" title={facts ? `Facts only, from the set's records: ${facts.kept} kept: ${facts.train} train, ${facts.heldOut} held out (${facts.stills} stills · ${facts.clips} clips) · ${facts.worlds} world${facts.worlds === 1 ? "" : "s"} · ${openAdvisories} advisor${openAdvisories === 1 ? "y" : "ies"} open · ${facts.carried} LTX-carried, ${facts.drawn} LTX-drawn${facts.canvas ? `, ${facts.canvas} Canvas` : ""} · trigger in ${facts.trainWithTrigger}/${facts.train} train captions${facts.seenEach !== null ? ` · each train item seen ≈${Math.round(facts.seenEach)}× in ${facts.steps.toLocaleString("en-US")} steps (arithmetic: ${facts.steps.toLocaleString("en-US")} ÷ ${facts.train})` : ""} · digest ${set.digest}` : undefined}>
        {facts && `${facts.kept} picture${facts.kept === 1 ? "" : "s"} kept · ${facts.train} to train on · ${facts.heldOut} held out · ${facts.train ? `trigger in ${facts.trainWithTrigger} of ${facts.train} captions` : `aim for ${TRAINING_SET_TARGET.low}–${TRAINING_SET_TARGET.high}`}${openAdvisories ? ` · ${openAdvisories} advisor${openAdvisories === 1 ? "y" : "ies"} to review` : ""}`}
      </p>
      <TriggerCheck trigger={set.trigger} compact />
      <ChangeTrigger set={set} runsOnSet={runs.filter((entry) => entry.run.setId === set.setId).length} subjectName={subject.name} onChanged={async (next) => { if (next.setId === set.setId) await onReload(); else await onCreated(next.setId); }} />
      {changedSinceRun && <p className="text-meta text-warm">{`Run v${runs.length - runs.indexOf(changedSinceRun)} trained digest ${changedSinceRun.run.setDigest.slice(0, 8)}…; the set has changed since (now ${set.digest.slice(0, 8)}…). That run keeps its frozen snapshot.`}</p>}
      {locked && <p className="text-meta text-muted">A run is training: edits change the set&apos;s digest, and the running one keeps its frozen snapshot.</p>}
      {sets.length > 1 && (
        <label className="flex items-center gap-1.5 text-meta text-muted">
          set
          <Select size="sm" inline className="min-w-0" aria-label="Training set" value={setId ?? ""} onChange={(event) => onChooseSet(event.target.value)}>
            {sets.map((entry) => <option key={entry.setId} value={entry.setId}>{`${entry.name} · ${entry.counts.train} train · ${entry.digest.slice(0, 8)}`}</option>)}
          </Select>
        </label>
      )}

      <div ref={fit.ref} style={fit.style} className="grid min-w-0 gap-3 xl:grid-cols-[minmax(22rem,0.9fr)_minmax(0,1.5fr)] stage-fit:h-(--train-fit-h)">
        <div className="min-w-0 space-y-3 stage-fit:h-full stage-fit:min-h-0 stage-fit:overflow-y-auto stage-fit:pr-1">
          {needs}
          {facts && facts.kept === 0 ? (
            /* An empty set has nothing to inspect or cover: say what the set is for and what goes in it, instead of empty grids. */
            <TrainCard title={`Start ${subject.name}'s training set`} tag="training" tagDetail="what the trainer reads; nothing is added for you">
              <div className="space-y-1.5 text-meta leading-relaxed">
                <p className="text-fg">{`The LoRA learns ${subject.name} only from the pictures in this set. Aim for ${TRAINING_SET_TARGET.low}–${TRAINING_SET_TARGET.high} varied pictures; the steps on the right show where they come from.`}</p>
                <ul className="list-disc space-y-0.5 pl-4 text-muted">
                  <li>{`Vary what should change: places, light, framing, angles. Whatever is the same in every picture becomes part of ${words.object}.`}</li>
                  <li>{`Each picture gets a caption with ${set?.trigger ?? "the trigger"} and what varies (the place, the light, the framing, what ${words.subject} ${words.subject === "they" ? "wear" : "wears"}), never ${words.possessive} face, hair or body.`}</li>
                  <li>Hold a few pictures out: they are kept for comparison and never trained on.</li>
                </ul>
                <p className="text-muted">The trainer view, coverage and each picture&apos;s details appear here once pictures are added.</p>
              </div>
            </TrainCard>
          ) : (<>
          <TrainCard title="Trainer view" tag={audit ? "measurement" : undefined} tagDetail="CPU inspection of the bound image bytes after the trainer's resize and crop">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Select size="sm" aria-label="Inspection recipe" value={auditRecipeId} onChange={(event) => setAuditRecipeId(event.target.value)}>
                  {TRAINING_RECIPES.filter((recipe) => recipe.id.endsWith("-v2") || recipe.id === "ltx25-subject-smoke-30").map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.label}</option>)}
                </Select>
                <Button size="xs" variant="subtle" disabled={pending !== null || items.length === 0} onClick={() => void inspectTrainerView()}>{pending === "audit" ? "Inspecting…" : "Inspect trainer view"}</Button>
              </div>
              {auditRead.loading && <p className="text-meta text-muted">Reading the last inspection…</p>}
              {auditRead.error && <p role="alert" className="text-meta text-warm">{auditRead.error}</p>}
              {audit ? <AuditSummary audit={audit} current={auditCurrent} /> : <p className="text-meta text-muted">Not inspected. The CPU inspection shows the pixels each still will train on and measures detected faces. It never blocks Start.</p>}
              {auditCurrent && <label className="flex items-center gap-1.5 text-meta text-fg"><input type="checkbox" aria-label="Show trainer views" checked={trainerView} onChange={(event) => setTrainerView(event.target.checked)} />Show trainer views in the contact sheet</label>}
            </div>
          </TrainCard>

          <TrainCard title="Coverage · your own overview" tag="training" tagDetail="the set's own records: your tags, each item's lineage, its kind" data-train-coverage="">
            {/* Owner, 2026-11-15: "coverage is missing data ... isn't this information important for training". It is not read by the trainer: nothing in the compile reads an item's tags. */}
            <p className="text-meta leading-relaxed text-fg/90">{`These tags are for you, to see what the set covers; the trainer never reads them. It learns from each picture and its caption, so say the angle, framing and light in the caption.`}</p>
            <p data-train-gaps={coverage.state} className={cn("mt-1 text-meta", coverage.state === "gaps" ? "text-warm" : "text-fg/90")}>{coverage.line}</p>
            <details className="mt-1.5">
              <summary className="focusable cursor-pointer text-meta text-muted hover:text-fg">The board: angle, framing, world, light, kind, made by · click a cell to filter</summary>
              <div className="mt-1.5 space-y-2">
                <div>
                  <p className="text-2xs uppercase tracking-wider text-muted">{`angle · your tags${board.angle.proposed ? ` (${board.angle.proposed} proposed, unconfirmed)` : ""} · ${board.angle.untagged} untagged`}</p>
                  <div className="mt-0.5 grid grid-cols-6 gap-1">{TRAINING_ANGLES.map((value) => cell("angle", value, board.angle.counts[value], ANGLE_LABELS[value]))}</div>
                </div>
                <div>
                  <p className="text-2xs uppercase tracking-wider text-muted">{`framing · your tags · ${board.framing.untagged} untagged`}</p>
                  <div className="mt-0.5 grid grid-cols-6 gap-1">{TRAINING_FRAMINGS.map((value) => cell("framing", value, board.framing.counts[value], FRAMING_LABELS[value]))}</div>
                </div>
                <div>
                  <p className="text-2xs uppercase tracking-wider text-muted">world · the take each picture started from</p>
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {board.worlds.length ? board.worlds.map((world) => cell("world", world.key, world.count, `${world.label}${world.flagged ? ` ⚠ ${Math.round(world.share * 100)}%` : ""}`, world.rootRunId ? `root ${world.rootRunId}` : "lineage not read")) : <span className="text-meta text-muted">no items yet</span>}
                  </div>
                  {/* Owner, 2026-11-15: 33 pictures of one grey studio showed as 11 worlds, because a world is a lineage root. */}
                  <p className="mt-0.5 text-2xs leading-relaxed text-muted">A world here is the Text → Video take a picture started from, not how the place looks: several takes of one room count as several worlds, so this can show more worlds than there are places. A world label names one; it does not merge them.</p>
                </div>
                <div>
                  <p className="text-2xs uppercase tracking-wider text-muted">light · your tags</p>
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {board.light.length ? board.light.map((entry) => cell("light", entry.tag, entry.count, entry.tag)) : <span className="text-meta text-muted">none tagged</span>}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <p className="text-2xs uppercase tracking-wider text-muted">kind</p>
                    <div className="mt-0.5 grid grid-cols-2 gap-1">{cell("kind", "still", board.kinds.stills, "stills (x1)")}{cell("kind", "clip", board.kinds.clips, "clips")}</div>
                  </div>
                  <div>
                    <p className="text-2xs uppercase tracking-wider text-muted">made by (lineage)</p>
                    <div className="mt-0.5 grid grid-cols-3 gap-1">{cell("made-by", "ltx-carried", board.madeBy.carried, "LTX-carried", "LTX moved a picture something else made (a klein edit, an upload)")}{cell("made-by", "ltx-drawn", board.madeBy.drawn, "LTX-drawn", "LTX drew the world from words, nothing edited in")}{cell("made-by", "canvas", board.madeBy.canvas, "Canvas", "her own Canvas pictures: your uploads, her identity source, reviewed adoptions")}</div>
                  </div>
                </div>
                <p className="text-2xs leading-relaxed text-muted">Step 1 · Plan&apos;s Suggest scenes with AI reads the world labels, light and framing tags, to suggest places the set does not show yet.</p>
              </div>
            </details>
          </TrainCard>

          <TrainCard
            ref={inspector}
            title={focused ? `Item ${focused.position}` : "Item"}
            tag="training"
            tagDetail="the item's bound bytes, its words, and its lineage as derived when it was added"
            data-train-inspector={focused ? "open" : "empty"}
            right={focused && <Button size="xs" variant="ghost" className="stage-fit:hidden" onClick={() => setFocus(null)}>Close</Button>}
            className={cn(focused
              ? "fixed inset-x-2 bottom-[calc(var(--transport-h)_+_0.5rem)] z-30 max-h-[70dvh] overflow-y-auto bg-panel! shadow-2xl stage-fit:static stage-fit:z-auto stage-fit:max-h-none stage-fit:overflow-visible stage-fit:bg-panel/60! stage-fit:shadow-none"
              : "hidden stage-fit:block")}
          >
            {!focused || !draft ? (
              <p className="text-meta text-muted">Choose a tile to see it large, its lineage and its words. k train · h hold out · d drop · e caption · n why; Save writes.</p>
            ) : (
              <div className="space-y-2">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                  <div className="aspect-video overflow-hidden rounded-md bg-bg ring-1 ring-inset ring-line"><Thumb item={focused} className="object-contain" /></div>
                  <div className="min-w-0 space-y-1 text-meta">
                    <p className="text-muted">{`${focused.kind === "take-clip" ? `clip · ${focused.source.frames ?? "?"} frames` : focused.kind === "take-frame" ? `frame ${focused.source.frame}` : focused.kind === "character-view" ? `Canvas ${pictureWords(focused.source.view, focused.source.lookName)} (${AUTHORITY_WORDS[focused.source.authority]})` : "picture"} · ${focused.source.width ?? "?"}×${focused.source.height ?? "?"} · ${focused.bytesSha256.slice(0, 10)}…`}</p>
                    <ol className="space-y-0.5">
                      {(focused.lineage?.chain ?? []).map((link) => (
                        <li key={link.runId} className="truncate text-fg/90" title={`${link.packageId} · seed ${link.seed ?? "?"} (receipt)`}>{`${link.mode} ${link.runId.slice(0, 8)}${/klein/i.test(link.packageId) ? " (klein)" : ""} · seed ${link.seed ?? "?"}${typeof link.frameToNext === "number" ? ` → frame ${link.frameToNext}` : ""}`}</li>
                      ))}
                    </ol>
                    <p className="text-muted">{focused.kind === "character-view" ? "Her own Canvas picture, copied into the Lab's store: not drawn by LTX, so the adapter learns its look and its plain ground too unless the caption names the ground." : focused.lineage ? (focused.lineage.madeBy === "ltx-carried" ? "LTX-carried: part of it was painted by something else (klein, an upload)" : focused.lineage.madeBy === "ltx-drawn" ? "LTX-drawn: from words, nothing edited in" : "lineage could not be read to its root") : "no lineage recorded"}</p>
                    {advisories.get(focused.itemId)?.map((entry) => <p key={entry.kind} className="text-warm">{`⚠ ${entry.words}`}</p>)}
                  </div>
                </div>
                {auditedItem(focused) && <div className="space-y-1 rounded-md border border-line px-2 py-1.5">
                  <AuditItemFacts item={auditedItem(focused)!} detailed />
                  {auditedItem(focused)!.artifact && auditRead.auditSha256 && <a className="text-meta text-accent underline" href={trainingAuditImageUrl(set.setId, auditRead.auditSha256, focused.itemId)} target="_blank" rel="noreferrer">Open trainer pixels at original size</a>}
                </div>}
                <CaptionEditor id="train-item-caption" value={draft.caption} onChange={(caption) => setDraft({ ...draft, caption })} trigger={set.trigger} castForm={castForm} takePrompt={focused.kind === "character-view" ? null : focused.source.takePrompt ?? null} />
                <div className="flex flex-wrap items-center gap-1.5">
                  {(["train", "held-out", "dropped"] as const).map((role) => (
                    <Button key={role} size="xs" variant="chip" selected={draft.role === role} onClick={() => setDraft({ ...draft, role })}>{ROLE_LABEL[role]}</Button>
                  ))}
                  {draft.role === "dropped" && <TextInput aria-label="Why it is dropped" placeholder="why it is dropped" value={draft.droppedReason} onChange={(event) => setDraft({ ...draft, droppedReason: event.target.value })} className="h-7 w-48 py-0.5 text-xs" />}
                </div>
                <TextInput id="train-item-why" aria-label="Why it is in" maxLength={TRAINING_WHY_MAX} placeholder="why it is in (a new angle, the light, the motion…)" value={draft.why} onChange={(event) => setDraft({ ...draft, why: event.target.value })} className="h-8 py-1 text-xs" />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-full text-2xs text-muted">Tags, for your overview only: the trainer reads the caption, never these.</span>
                  <Select size="sm" inline aria-label="Angle" value={draft.tags.angle?.value ?? ""} onChange={(event) => setDraft({ ...draft, tags: { ...draft.tags, angle: event.target.value ? { value: event.target.value as (typeof TRAINING_ANGLES)[number], by: "owner" } : undefined } })}>
                    <option value="">angle…</option>
                    {TRAINING_ANGLES.map((value) => <option key={value} value={value}>{ANGLE_LABELS[value]}</option>)}
                  </Select>
                  <Select size="sm" inline aria-label="Framing" value={draft.tags.framing?.value ?? ""} onChange={(event) => setDraft({ ...draft, tags: { ...draft.tags, framing: event.target.value ? { value: event.target.value as (typeof TRAINING_FRAMINGS)[number], by: "owner" } : undefined } })}>
                    <option value="">framing…</option>
                    {TRAINING_FRAMINGS.map((value) => <option key={value} value={value}>{FRAMING_LABELS[value]}</option>)}
                  </Select>
                  <TextInput aria-label="Light tags" placeholder="light: night, neon…" value={draft.lightText} onChange={(event) => setDraft({ ...draft, lightText: event.target.value })} className="h-8 w-40 py-1 text-xs" />
                  <TextInput aria-label="World label" placeholder="world label" value={draft.tags.worldLabel ?? ""} onChange={(event) => setDraft({ ...draft, tags: { ...draft.tags, worldLabel: event.target.value || undefined } })} className="h-8 w-32 py-1 text-xs" />
                </div>
                {/* Save stays in view while the fields scroll: at the foot of the phone's sheet, or of the held column. */}
                <div className="sticky bottom-0 z-10 -mx-2.5 flex items-center gap-2 bg-panel px-2.5 py-1">
                  <Button size="sm" variant="primary" disabled={pending !== null} onClick={() => void save()}>Save</Button>
                  <span className="text-meta text-muted">One PATCH: a caption or role change moves the set&apos;s digest; why and tags do not.</span>
                </div>
              </div>
            )}
          </TrainCard>
          </>)}
        </div>

        <div className="min-w-0 space-y-2 stage-fit:h-full stage-fit:min-h-0 stage-fit:overflow-y-auto stage-fit:pr-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Button size="sm" variant="primary" onClick={() => setPicking(true)}>Add from takes…</Button>
            <Button size="sm" variant="subtle" onClick={() => setCanvasOpen(true)}>{`Add ${words.possessive} Canvas pictures…`}</Button>
            <Button size="sm" variant="ghost" onClick={() => onOpenTool("t2v")}>Grow in the Lab →</Button>
            {filter && <Chip tone="accent">{`filter: ${filter.axis} = ${filter.axis === "world" ? board.worlds.find((world) => world.key === filter.value)?.label ?? filter.value : filter.value}`}</Chip>}
            {filter && <Button size="xs" variant="ghost" onClick={() => setFilter(null)}>Clear the filter</Button>}
            <span className="ml-auto text-meta text-muted">{selected.length ? `${selected.length} selected` : `${shown.length} of ${items.length}`}</span>
            {toDrop.length > 0 && <Button size="xs" variant="danger" disabled={pending !== null} onClick={() => setDropping(true)}>{`Drop ${toDrop.length}…`}</Button>}
            {toRestore.length > 0 && <Button size="xs" variant="subtle" disabled={pending !== null} onClick={() => void restoreSelected()}>{`Put ${toRestore.length} back into training`}</Button>}
            {selected.length > 0 && <Button size="xs" variant="subtle" onClick={() => setBulk(true)}>Replace in captions…</Button>}
            {selected.length > 0 && <Button size="xs" variant="ghost" onClick={() => { setSelected([]); setDropping(false); }}>Clear the selection</Button>}
          </div>
          {dropping && toDrop.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-md border border-danger/40 bg-danger/5 px-2 py-1.5">
              <span className="text-meta text-fg">{`Drop ${toDrop.length} from training: nothing is deleted, and each keeps your reason.`}</span>
              <TextInput aria-label="Why they are dropped" placeholder="why (e.g. test generations, not her)" maxLength={TRAINING_REASON_MAX} value={dropReason} onChange={(event) => setDropReason(event.target.value)} className="h-7 w-64 py-0.5 text-xs" />
              <Button size="xs" variant="danger" disabled={!dropReason.trim() || pending !== null} onClick={() => void dropSelected()}>{`Drop ${toDrop.length} from training`}</Button>
              <Button size="xs" variant="ghost" onClick={() => setDropping(false)}>Cancel</Button>
            </div>
          )}
          {facts && facts.train < TRAINING_SET_TARGET.low && (
            <div data-train-starter className="space-y-1.5">
              <p className="text-sm font-semibold text-fg">{`Not enough pictures of ${subject.name} yet: ${facts.train} to train on, of the usual ${TRAINING_SET_TARGET.low}–${TRAINING_SET_TARGET.high}. Generate some now?`}</p>
              <FillSet
                subjectId={subject.id}
                words={words}
                items={items}
                onFill={(rows, plan) => { setAddPlan(plan); setAdding(rows); }}
                onPickYourself={() => { setPickQuery(starterPackQuery(subject.id)); setPicking(true); }}
              />
              {pack(true)}
            </div>
          )}
          <GrowGuide
            steps={growGuideSteps(embodiment, words, subject.name)}
            possessive={words.possessive}
            open={items.length < 10}
            onAction={(step) => {
              if (step.action === "canvas") setCanvasOpen(true);
              else if (step.action === "takes") setPicking(true);
              else if (step.action === "t2v") onOpenTool("t2v");
              else onOpenTool(step.action, step.words ? { prompt: step.words } : undefined);
            }}
          />
          {items.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line px-3 py-6 text-meta text-muted">Nothing trains on a picture you haven&apos;t seen. Grow {words.possessive} set in the Lab: a world in Text → Video, Put a character in (name the world&apos;s light), Image → Video, then Add from takes.</p>
          ) : (
            <ul className="grid min-w-0 grid-cols-2 gap-2 md:grid-cols-3 2xl:grid-cols-4">
              {shown.map((item) => {
                const itemAdvice = advisories.get(item.itemId) ?? [];
                const isSelected = selected.includes(item.itemId);
                const measured = auditedItem(item);
                const trainerImage = trainerView && measured?.artifact && auditRead.auditSha256 ? trainingAuditImageUrl(set.setId, auditRead.auditSha256, item.itemId) : null;

                return (
                  <li key={item.itemId} data-train-item={item.itemId} className={cn("min-w-0 rounded-md border bg-bg/40 p-1.5", focus === item.itemId ? "border-accent/60" : "border-line")}>
                    <button type="button" onClick={() => setFocus(item.itemId)} className="focusable block w-full text-left" aria-label={`Open item ${item.position}`}>
                      <span className={cn("relative block overflow-hidden rounded bg-bg ring-1 ring-inset ring-line", !trainerImage && "aspect-video")} style={trainerImage && measured?.artifact ? { aspectRatio: `${measured.artifact.width}/${measured.artifact.height}` } : undefined}>
                        {trainerImage ? /* eslint-disable-next-line @next/next/no-img-element -- immutable trainer pixels */ <img src={trainerImage} alt={`Item ${item.position}, trainer view`} loading="lazy" className="h-full w-full object-contain" /> : <Thumb item={item} />}
                        <span className="absolute left-1 top-1 rounded bg-bg/80 px-1 text-2xs text-fg">{item.kind === "take-clip" ? "▶ clip" : "still"}</span>
                      </span>
                    </button>
                    <div className="mt-1 flex min-w-0 items-center gap-1">
                      <Chip tone={ROLE_TONE[item.role]} title={item.droppedReason ?? undefined}>{ROLE_LABEL[item.role]}</Chip>
                      {item.why && <span className="min-w-0 truncate text-2xs text-muted" title={item.why}>{`why: ${item.why}`}</span>}
                      <label className="ml-auto flex shrink-0 items-center gap-1 text-2xs text-muted">
                        <input type="checkbox" checked={isSelected} onChange={() => setSelected((current) => (isSelected ? current.filter((id) => id !== item.itemId) : [...current, item.itemId]))} aria-label={`Select item ${item.position}`} />
                      </label>
                    </div>
                    {measured && <AuditItemFacts item={measured} />}
                    <p className="mt-0.5 line-clamp-2 text-meta text-fg/90" title={item.caption}><LintedCaption caption={item.caption || "—"} lint={item.lint} /></p>
                    {itemAdvice.filter((entry) => entry.kind !== "hands").map((entry) => <p key={entry.kind} className="truncate text-2xs text-warm" title={entry.words}>{`⚠ ${entry.words}`}</p>)}
                    <p className="truncate text-2xs text-muted" title={provenanceLine(item)}>{provenanceLine(item)}</p>
                  </li>
                );
              })}
            </ul>
          )}
          {embodiment === "human" && items.length > 0 && <p className="text-meta text-muted">{`⚠ check the hands on every item: hands are the hardest thing drawn, and whatever is in every picture becomes ${words.object}.`}</p>}
          {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-meta text-danger">{error}</p>}
        </div>
      </div>

      {picking && (
        <LabTakePicker
          open
          pickerId="train-set-add"
          title={`Add takes to ${subject.name}'s set (up to 100)`}
          lock="is:succeeded"
          lockLabel="finished takes"
          initialQuery={pickQuery ?? undefined}
          max={100}
          onPick={(rows) => setAdding(rows)}
          onClose={() => { setPicking(false); setPickQuery(null); }}
        />
      )}
      <AddSheet rows={adding} plan={addPlan} set={set} castForm={castForm} onClose={() => { setAdding([]); setAddPlan(null); }} onAdded={onReload} />
      {canvasOpen && <CanvasSheet set={set} items={items} castForm={castForm} possessive={words.possessive} onClose={() => setCanvasOpen(false)} onAdded={onReload} />}
      <BulkReplace open={bulk} items={items.filter((item) => selected.includes(item.itemId))} setId={set.setId} onClose={() => setBulk(false)} onDone={async () => { setSelected([]); await onReload(); }} />
    </div>
  );
}

/** A cell of a take's poster sprite, cropped to the picture's own shape (a portrait take is padded into each 16:9 cell). */
function SpriteCell({ runId, cell, aspect, alt }: { runId: string; cell: number; aspect: number | null; alt: string }) {
  const poster = useLabPoster(runId, 320, true);
  if (poster.state !== "ready" || !poster.src) return <span aria-hidden className="block h-full w-full bg-panel-2 motion-safe:animate-pulse" />;
  const factor = aspect && aspect < 16 / 9 ? (16 / 9) / aspect : 1;
  const offset = cell * factor + (factor - 1) / 2;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- one cell of the take's own poster sprite
    <img src={poster.src} alt={alt} draggable={false} className="absolute top-0 h-full max-w-none select-none" style={{ width: `${poster.cells * factor * 100}%`, left: `-${offset * 100}%` }} />
  );
}

interface AddTake {
  readonly row: LabTakeRow;
  /** The clip's frame count and rate and shape, read from GET /api/lab/runs/[id]/frames; null until read (or for a picture). */
  facts: { readonly frames: number; readonly fps: number; readonly width: number; readonly height: number } | null;
  readError: string | null;
}

interface AddPiece {
  readonly key: string;
  readonly runId: string;
  readonly kind: TrainingItemKind;
  /** For a frame: the poster cell it is (0..8); the frame index is read from it once the clip's length is known. */
  readonly cell: number | null;
  caption: string;
  /** Who put the words now in the box: the caption writer, or you (typing); null while empty and untouched. */
  by: "writer" | "you" | null;
  /** The writer has answered for this piece (or you typed first): it is not asked again unless you ask. */
  asked: boolean;
  writerError: string | null;
  role: "train" | "held-out";
  state: "waiting" | "added" | "refused";
  message: string | null;
}

/** The middle of the take: frame 0 of an i2v take is only the picture it started from, which the set may hold already. */
const MIDDLE_CELL = 4;
/** The order a clip's starting frame is chosen in when the middle is already in the set: either side of it, the ends last. */
const DEFAULT_CELL_ORDER = [4, 2, 6, 3, 5, 1, 7, 8, 0];

/** Pieces in the sheet's order: by take as picked, then by frame, the whole clip last. */
function sortPieces(list: AddPiece[], rows: readonly LabTakeRow[]): AddPiece[] {
  const order = (piece: AddPiece) => [rows.findIndex((row) => row.runId === piece.runId), piece.kind === "take-clip" ? 99 : piece.cell ?? 0];
  return list.sort((a, b) => { const [ta, ca] = order(a); const [tb, cb] = order(b); return ta - tb || ca - cb; });
}

/** The set's item already holding this take's frame, clip or picture (its position), or undefined. */
function heldPosition(items: readonly TrainingItemView[], runId: string, kind: TrainingItemKind, frame: number | null): number | undefined {
  return items.find((item) => !isCharacterViewItem(item) && item.kind === kind && item.source.runId === runId && (kind !== "take-frame" || item.source.frame === frame))?.position;
}

function newPiece(runId: string, kind: TrainingItemKind, cell: number | null): AddPiece {
  return { key: `${runId}:${kind}:${cell ?? ""}`, runId, kind, cell, caption: "", by: null, asked: false, writerError: null, role: "train", state: "waiting", message: null };
}

/**
 * ADD TAKES (rebuilt 2026-11-12; owner on the old sheet, a frame number and an empty box per take:
 * "this will be way to hard for users... we need to make this easy... AI suggest auto populate or
 * the user can do it manually").
 *
 *  - FRAMES ARE PICKED BY PICTURE: each clip shows its nine poster frames and starts with the middle
 *    one chosen (frame 0 of an i2v take is only its start picture). Click frames to add or remove
 *    them, each its own picture in the set; "the whole clip" adds the clip itself for a clip recipe.
 *  - CAPTIONS ARE WRITTEN FOR YOU: the caption writer (use-caption-writer.ts) looks at each picture,
 *    one at a time, and fills its box. Every box stays yours: typing makes it yours and the writer
 *    never writes over it; "Write it again" asks once more; "Stop" leaves the rest to you.
 *  - Add is offered once every train caption names the trigger; then one POST per picture, in order,
 *    stopping at the first refusal and showing it as the server said it.
 *  - WHAT THE SET HOLDS ALREADY is shown and never picked again (owner, the same day, back for more
 *    frames of the takes they had just added): a frame, clip or picture already an item says "in set"
 *    and cannot be picked, and a clip whose middle frame is in the set starts on the next free one.
 *    The same bytes twice are refused by the route, and that refusal would stop every add after it.
 */
function AddSheet({ rows, plan = null, set, castForm, onClose, onAdded }: {
  rows: readonly LabTakeRow[];
  /** Fill the set (lib/training/training-fill-plan.ts): each take's frames to start picked, and how many to keep to test. */
  plan?: ReadonlyMap<string, TrainingFillEntry> | null;
  set: TrainingSetView;
  castForm: string | null;
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const [takes, setTakes] = useState<AddTake[]>([]);
  const [pieces, setPieces] = useState<AddPiece[]>([]);
  const [pending, setPending] = useState(false);
  const itemsRef = useRef(set.items);
  itemsRef.current = set.items;
  useEffect(() => {
    setTakes(rows.map((row) => ({ row, facts: null, readError: null })));
    /* A planned take starts on its planned frames, the last few ticked "test only"; any other clip on its middle frame. */
    const planned = (runId: string, cells: readonly number[], holdOut: number) => cells.map((cell, index) => ({ ...newPiece(runId, "take-frame", cell), role: index >= cells.length - holdOut ? "held-out" as const : "train" as const }));
    setPieces(rows.flatMap((row) => {
      const entry = plan?.get(row.runId);
      if (row.output?.mediaKind === "video") return entry ? planned(row.runId, entry.prefer.slice(0, entry.count), entry.holdOut) : [newPiece(row.runId, "take-frame", MIDDLE_CELL)];
      return heldPosition(itemsRef.current, row.runId, "take-still", null) === undefined ? [newPiece(row.runId, "take-still", null)] : [];
    }));
    let live = true;
    /* Once a clip's length is known its cells are frames: a starting frame the set already holds moves to the next free one. */
    const settleStart = (runId: string, frames: number) => setPieces((current) => {
      const held = (cell: number) => heldPosition(itemsRef.current, runId, "take-frame", labPosterCellFrame(cell, frames)) !== undefined;
      const entry = plan?.get(runId);
      if (entry) {
        /* The planned frames the set does not hold yet; the pieces the artist has touched stay as they are. */
        const touched = (piece: AddPiece) => piece.runId !== runId || piece.kind !== "take-frame" || piece.state !== "waiting" || piece.asked || piece.by !== null;
        const kept = current.filter(touched);
        const free = entry.prefer.filter((cell) => !held(cell) && !kept.some((piece) => piece.runId === runId && piece.cell === cell)).slice(0, entry.count);
        return sortPieces([...kept, ...planned(runId, free, Math.min(entry.holdOut, free.length))], rows);
      }
      const kept = current.filter((piece) => !(piece.runId === runId && piece.kind === "take-frame" && piece.state === "waiting" && !piece.asked && piece.by === null && piece.cell !== null && held(piece.cell)));
      if (kept.length === current.length || kept.some((piece) => piece.runId === runId)) return kept.length === current.length ? current : kept;
      const cell = DEFAULT_CELL_ORDER.find((candidate) => !held(candidate));
      return cell === undefined ? kept : sortPieces([...kept, newPiece(runId, "take-frame", cell)], rows);
    });
    for (const row of rows) {
      if (row.output?.mediaKind !== "video") continue;
      answer<{ facts: { frames: number; fps: number; width: number; height: number } }>(fetch(`/api/lab/runs/${row.runId}/frames`, NO_STORE))
        .then((body) => {
          if (!live) return;
          setTakes((current) => current.map((take) => (take.row.runId === row.runId ? { ...take, facts: body.facts } : take)));
          settleStart(row.runId, body.facts.frames);
        })
        .catch((cause) => { if (live) setTakes((current) => current.map((take) => (take.row.runId === row.runId ? { ...take, readError: errorText(cause) } : take))); });
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the plan arrives with its rows
  }, [rows]);
  const factsOf = (runId: string) => takes.find((take) => take.row.runId === runId)?.facts ?? null;
  const frameOf = (piece: AddPiece): number | null => {
    const facts = factsOf(piece.runId);
    return piece.kind === "take-frame" && piece.cell !== null && facts ? labPosterCellFrame(piece.cell, facts.frames) : null;
  };
  const update = (key: string, next: Partial<AddPiece>) => setPieces((current) => current.map((piece) => (piece.key === key ? { ...piece, ...next } : piece)));
  const toggle = (runId: string, kind: TrainingItemKind, cell: number | null) => setPieces((current) => {
    const key = `${runId}:${kind}:${cell ?? ""}`;
    const held = current.find((piece) => piece.key === key);
    if (held) return held.state === "added" ? current : current.filter((piece) => piece.key !== key);
    return sortPieces([...current, newPiece(runId, kind, cell)], rows);
  });

  const bodyOf = (piece: AddPiece): Record<string, unknown> | null => {
    if (piece.kind !== "take-frame") return { kind: piece.kind, runId: piece.runId };
    const frame = frameOf(piece);
    return frame === null ? null : { kind: "take-frame", runId: piece.runId, frame };
  };
  const writer = useCaptionWriter(
    set.setId,
    pieces.filter((piece) => piece.state !== "added" && !piece.asked && piece.by === null && !piece.caption).map((piece) => ({ key: piece.key, body: bodyOf(piece) })),
    (key, result) => setPieces((current) => current.map((piece) => {
      if (piece.key !== key) return piece;
      if ("error" in result) return { ...piece, asked: true, writerError: result.error };
      /* Typed in while the writer was looking: the artist's words stand. */
      return piece.by === null && !piece.caption ? { ...piece, asked: true, caption: result.caption, by: "writer", writerError: null } : { ...piece, asked: true };
    })),
  );
  const writeAgain = (key: string) => { update(key, { caption: "", by: null, asked: false, writerError: null }); writer.start(); };
  /* Each opening of the sheet starts with the writer on, even after "Stop" or a writer that was down last time. */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per set of picked takes
  useEffect(() => { if (rows.length) writer.start(); }, [rows]);

  const waiting = pieces.filter((piece) => piece.state !== "added");
  const unnamed = waiting.filter((piece) => piece.role === "train" && !captionCarriesTrigger(piece.caption, set.trigger));
  const unread = waiting.filter((piece) => piece.kind === "take-frame" && frameOf(piece) === null);
  const writing = waiting.filter((piece) => !piece.asked && piece.by === null && !piece.caption);
  const written = waiting.filter((piece) => piece.by === "writer").length;
  const add = async () => {
    setPending(true);
    try {
      for (const piece of pieces) {
        if (piece.state === "added") continue;
        const frame = frameOf(piece);
        try {
          await answer(fetch(`/api/training/sets/${set.setId}/items`, {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify({ kind: piece.kind, runId: piece.runId, ...(piece.kind === "take-frame" ? { frame } : {}), caption: piece.caption, role: piece.role }),
          }));
          update(piece.key, { state: "added", message: null });
        } catch (cause) {
          update(piece.key, { state: "refused", message: errorText(cause) });
          break;
        }
      }
      await onAdded();
    } finally {
      setPending(false);
    }
  };
  const pieceLabel = (piece: AddPiece, number: number) => {
    if (piece.kind === "take-clip") return { words: "The whole clip", aria: `take ${number} · the clip` };
    if (piece.kind === "take-still") return { words: "The picture", aria: `take ${number}` };
    const facts = factsOf(piece.runId);
    const frame = frameOf(piece);
    const at = facts && frame !== null && facts.fps > 0 ? ` · ${(frame / facts.fps).toFixed(1)} s` : "";
    return { words: frame === null ? `Frame ${(piece.cell ?? 0) + 1} of 9` : `Frame ${frame + 1} of ${facts?.frames}${at}`, aria: `take ${number} · frame ${(piece.cell ?? 0) + 1} of 9` };
  };

  return (
    <Modal open={rows.length > 0} onClose={onClose} labelledBy="train-add-title" className="max-w-5xl!">
      <div className="flex max-h-[88vh] flex-col gap-2.5 p-3">
        <div>
          <h2 id="train-add-title" className="text-sm font-semibold text-fg">{`Add ${rows.length} take${rows.length === 1 ? "" : "s"} to ${set.subjectName}'s set`}</h2>
          <p className="mt-0.5 text-meta text-muted">{plan
            ? `Filling ${set.subjectName}'s set: the frames it does not have yet are picked, each with its caption written from it, and ${[...plan.values()].reduce((sum, entry) => sum + entry.holdOut, 0)} ticked "test only". Look at every one: untick any that is not ${set.subjectName}, click other frames to swap, then Add.`
            : `Each clip starts with its middle frame picked. Click its frames to add more or take one away: every frame you pick becomes a picture in the set.`}</p>
        </div>
        {writer.down ? (
          <Notice tone="warning" title="The caption writer is not running here">
            {`Write each caption yourself, with ${set.trigger} where ${set.subjectName} is. ${writer.down}`}
            <div className="mt-1.5"><Button size="xs" variant="subtle" onClick={writer.start}>Try the writer again</Button></div>
          </Notice>
        ) : writer.on && writing.length > 0 ? (
          <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-accent/30 bg-accent/5 px-2.5 py-1.5 text-meta text-fg">
            <span className="motion-safe:animate-pulse">✨</span>
            <span>{`Writing captions from the pictures · ${written} of ${written + writing.length}`}</span>
            <span className="text-muted">{`Each names ${set.trigger}, what the picture shows and what ${set.subjectName} wears, never the face or hair.`}</span>
            <Button size="xs" variant="ghost" className="ml-auto" onClick={writer.stop}>Stop, I&apos;ll write them</Button>
          </div>
        ) : !writer.on && writing.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-line px-2.5 py-1.5 text-meta text-muted">
            <span>{`${writing.length} caption${writing.length === 1 ? " is" : "s are"} yours to write, with ${set.trigger} where ${set.subjectName} is.`}</span>
            <Button size="xs" variant="subtle" className="ml-auto" onClick={writer.start}>✨ Write the empty ones for me</Button>
          </div>
        ) : written > 0 ? (
          <p role="status" className="rounded-md border border-good/30 bg-good/5 px-2.5 py-1.5 text-meta text-fg">{`✨ ${written} caption${written === 1 ? "" : "s"} written from ${written === 1 ? "its picture" : "their pictures"}. Read each one and change anything that is wrong: they are yours now.`}</p>
        ) : null}
        <ol className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1">
          {takes.map((take, takeIndex) => {
            const number = takeIndex + 1;
            const runId = take.row.runId;
            const video = take.row.output?.mediaKind === "video";
            const aspect = take.facts && take.facts.height > 0 ? take.facts.width / take.facts.height : null;
            const mine = pieces.filter((piece) => piece.runId === runId);
            const has = (kind: TrainingItemKind, cell: number | null) => mine.some((piece) => piece.kind === kind && piece.cell === cell);
            const clipHeld = has("take-clip", null) ? undefined : heldPosition(set.items, runId, "take-clip", null);
            const stillHeld = video ? undefined : heldPosition(set.items, runId, "take-still", null);
            return (
              <li key={runId} className="space-y-2 rounded-lg border border-line bg-panel/40 p-2.5">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="shrink-0 text-meta font-semibold text-fg">{`Take ${number}`}</span>
                  <span className="min-w-0 truncate text-meta text-muted" title={take.row.promptPreview}>{take.row.promptPreview}</span>
                  <span className="ml-auto shrink-0 text-2xs tabular-nums text-muted">{video ? (take.facts ? `${take.facts.frames} frames · ${(take.facts.frames / Math.max(1, take.facts.fps)).toFixed(1)} s` : take.readError ? "" : "reading…") : "a picture"}</span>
                </div>
                {take.readError && <p role="alert" className="text-meta text-danger">{take.readError}</p>}
                {video && (
                  <>
                    <div role="group" aria-label={`Frames of take ${number}`} className="flex gap-1">
                      {Array.from({ length: LAB_POSTER_CELL_COUNT }, (_, cell) => {
                        const picked = has("take-frame", cell);
                        const inSet = picked || !take.facts ? undefined : heldPosition(set.items, runId, "take-frame", labPosterCellFrame(cell, take.facts.frames));
                        return (
                          <button
                            key={cell}
                            type="button"
                            aria-pressed={picked}
                            aria-label={`Frame ${cell + 1} of 9 of take ${number}`}
                            disabled={inSet !== undefined}
                            title={inSet !== undefined ? `Already item ${inSet} of the set` : undefined}
                            onClick={() => toggle(runId, "take-frame", cell)}
                            className={cn("focusable relative min-w-0 flex-1 overflow-hidden rounded bg-bg ring-1 ring-inset transition", picked ? "ring-2 ring-accent" : inSet !== undefined ? "cursor-default opacity-40 ring-good/50" : "opacity-60 ring-line hover:opacity-100")}
                            style={{ aspectRatio: aspect ? String(Math.max(aspect, 0.5)) : "16 / 9" }}
                          >
                            <SpriteCell runId={runId} cell={cell} aspect={aspect} alt="" />
                            {picked && <span className="absolute right-0.5 top-0.5 rounded-full bg-accent px-1 text-2xs font-semibold leading-4 text-bg">✓</span>}
                            {inSet !== undefined && <span className="absolute inset-x-0 bottom-0 bg-bg/80 py-px text-center text-2xs text-good">in set</span>}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-2xs text-muted">
                      <span>Start · · · End</span>
                      <Button size="xs" variant="chip" selected={has("take-clip", null)} aria-pressed={has("take-clip", null)} disabled={clipHeld !== undefined} onClick={() => toggle(runId, "take-clip", null)} title={clipHeld !== undefined ? `Already item ${clipHeld} of the set` : "The clip itself, for a recipe that trains on clips (In motion, Full takes); a stills recipe refuses it"}>{clipHeld !== undefined ? "the whole clip · in set" : "＋ the whole clip"}</Button>
                    </div>
                  </>
                )}
                {mine.length === 0 && <p className="text-meta text-muted">{stillHeld !== undefined ? `Already in the set (item ${stillHeld}).` : "Nothing from this take: click a frame to add it."}</p>}
                <ol className="space-y-2">
                  {mine.map((piece) => {
                    const label = pieceLabel(piece, number);
                    return (
                      <li key={piece.key} className={cn("grid gap-2 rounded-md border p-2 sm:grid-cols-[6rem_minmax(0,1fr)]", piece.state === "refused" ? "border-danger/50" : piece.state === "added" ? "border-good/40" : "border-line/70")}>
                        <div className="relative overflow-hidden rounded bg-bg ring-1 ring-inset ring-line" style={{ aspectRatio: aspect ? String(Math.max(aspect, 0.5)) : "16 / 9" }}>
                          {piece.kind === "take-still"
                            ? <LabTakePoster runId={runId} mode={take.row.mode} alt={`take ${number}`} />
                            : <SpriteCell runId={runId} cell={piece.cell ?? MIDDLE_CELL} aspect={aspect} alt={label.words} />}
                          {piece.kind === "take-clip" && <span className="absolute inset-0 flex items-center justify-center text-lg text-fg/80">▶</span>}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-meta">
                            <span className="font-medium text-fg">{label.words}</span>
                            {writer.busy === piece.key && <Chip tone="accent">✨ writing…</Chip>}
                            {piece.by === "writer" && <Chip tone="accent" title="Written by the caption writer from this picture. Read it; any change makes it yours.">✨ written for you</Chip>}
                            {piece.by === "you" && <Chip>yours</Chip>}
                            {piece.state === "added" && <Chip tone="good">added</Chip>}
                            {piece.state !== "added" && (
                              <span className="ml-auto flex items-center gap-2">
                                {(piece.by !== null || piece.writerError) && <Button size="xs" variant="ghost" aria-label={`Write the caption for ${label.aria} again`} disabled={writer.busy === piece.key} onClick={() => writeAgain(piece.key)}>✨ Write it again</Button>}
                                <label className="flex items-center gap-1 text-2xs text-muted" title="Kept out of training and used to test it instead">
                                  <input type="checkbox" checked={piece.role === "held-out"} onChange={() => update(piece.key, { role: piece.role === "held-out" ? "train" : "held-out" })} aria-label={`Hold out ${label.aria}`} />
                                  test only
                                </label>
                              </span>
                            )}
                          </div>
                          {piece.state !== "added" && (
                            <CaptionEditor
                              compact
                              id={`train-add-caption-${piece.key}`}
                              label={`Caption for ${label.aria}`}
                              value={piece.caption}
                              onChange={(caption) => update(piece.key, { caption, by: "you", asked: true })}
                              trigger={set.trigger}
                              castForm={castForm}
                              takePrompt={null}
                              placeholder={writer.busy === piece.key ? "The caption writer is looking at this picture…" : `${set.trigger} … what ${set.subjectName} is doing, which way ${set.subjectName} faces, how much is in frame, the place and the light.`}
                            />
                          )}
                          {piece.writerError && <p className="text-meta text-warm">{`The writer could not caption this one: ${piece.writerError}`}</p>}
                          {piece.message && <p role="alert" className="text-meta text-danger">{piece.message}</p>}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {unnamed.length > 0 && <span className="mr-auto text-meta text-warm">{writing.length > 0 && writer.on && !writer.down ? `${unnamed.length} caption${unnamed.length === 1 ? " is" : "s are"} still being written` : `${unnamed.length} caption${unnamed.length === 1 ? " does" : "s do"} not name ${set.trigger} yet`}</span>}
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
          <Button size="sm" variant="primary" disabled={pending || waiting.length === 0 || unnamed.length > 0 || unread.length > 0} onClick={() => void add()}>{`Add ${waiting.length} to ${set.subjectName}'s set`}</Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * HOW TO GROW HER SET (owner 2026-09-29: "how do I grow her set... or do we do the r&d image area... idk").
 * The steps are lib/training/training-grow-guide.ts's, each with its source and whom it was measured on;
 * a step's button only opens a sheet or a tab with starting words the artist reads and changes there.
 */
function GrowGuide({ steps, possessive, open, onAction }: { steps: readonly GrowGuideStep[]; possessive: string; open: boolean; onAction: (step: GrowGuideStep) => void }) {
  return (
    <details open={open} className="rounded-lg border border-line bg-panel/40 p-2">
      <summary className="focusable cursor-pointer text-meta font-semibold text-fg">{`How to grow ${possessive} set`}</summary>
      <ol className="mt-2 space-y-2">
        {steps.map((step) => (
          <li key={step.title} className="rounded-md border border-line/70 bg-bg/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-meta font-semibold text-fg">{step.title}</p>
              <Button size="xs" variant="subtle" onClick={() => onAction(step)}>{step.actionLabel}</Button>
            </div>
            <p className="mt-1 text-meta leading-relaxed text-fg/90">{step.body}</p>
            {step.words && <p className="mt-1 rounded bg-bg/60 px-2 py-1 font-mono text-2xs text-fg/80">{step.words}</p>}
            <p className="mt-1 text-2xs text-muted">{step.source}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

interface CanvasOffer {
  readonly characterId: string;
  readonly view: string;
  readonly lookId?: string;
  readonly lookName?: string;
  readonly authority: "identity-source" | "reviewed-adoption" | "upload";
  readonly ref: { readonly filename: string; readonly subfolder?: string; readonly type?: string };
  readonly sha256: string;
}

interface CanvasEntry {
  readonly offer: CanvasOffer;
  picked: boolean;
  caption: string;
  /** As in Add takes: who wrote the words in the box, and whether the caption writer has answered. */
  by: "writer" | "you" | null;
  asked: boolean;
  writerError: string | null;
  role: "train" | "held-out";
  state: "waiting" | "added" | "refused";
  message: string | null;
}

/**
 * HER CANVAS PICTURES (2026-09-29, owner: "how do I grow her set"). The set's subject's own pictures
 * (GET /api/characters/adopted-pictures, read only when this sheet opens), each saying why it is hers:
 * her identity source, a reviewed adoption, or her upload. A picked one is POSTed as a character-view
 * item with the SHA-256 shown here, so a picture replaced since is refused, never bound unseen; one
 * request per picture, in order, stopping at the first refusal. A picked picture's caption is
 * written by the caption writer from the picture (2026-11-12), as in Add takes, and stays the
 * artist's to change; a box typed in is never written over.
 */
function CanvasSheet({ set, items, castForm, possessive, onClose, onAdded }: { set: TrainingSetView; items: readonly TrainingItemView[]; castForm: string | null; possessive: string; onClose: () => void; onAdded: () => Promise<void> }) {
  const [entries, setEntries] = useState<CanvasEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let live = true;
    answer<{ characters: CanvasOffer[] }>(fetch("/api/characters/adopted-pictures", NO_STORE))
      .then((body) => {
        if (!live) return;
        setEntries(body.characters.filter((offer) => offer.characterId === set.subjectId).map((offer) => ({ offer, picked: false, caption: "", by: null, asked: false, writerError: null, role: "train", state: "waiting", message: null })));
      })
      .catch((cause) => { if (live) setLoadError(errorText(cause)); });
    return () => { live = false; };
  }, [set.subjectId]);
  const held = new Map(items.map((item) => [item.bytesSha256, item.position]));
  const update = (index: number, next: Partial<CanvasEntry>) => setEntries((current) => current && current.map((entry, at) => (at === index ? { ...entry, ...next } : entry)));
  const picked = (entries ?? []).filter((entry) => entry.picked && entry.state !== "added");
  const keyOf = (offer: CanvasOffer) => `${offer.view}:${offer.lookId ?? ""}:${offer.sha256}`;
  const writer = useCaptionWriter(
    set.setId,
    picked.filter((entry) => !entry.asked && entry.by === null && !entry.caption).map((entry) => ({ key: keyOf(entry.offer), body: { kind: "character-view", view: entry.offer.view, ...(entry.offer.lookId ? { lookId: entry.offer.lookId } : {}), expectedSha256: entry.offer.sha256 } })),
    (key, result) => setEntries((current) => current && current.map((entry) => {
      if (keyOf(entry.offer) !== key) return entry;
      if ("error" in result) return { ...entry, asked: true, writerError: result.error };
      return entry.by === null && !entry.caption ? { ...entry, asked: true, caption: result.caption, by: "writer", writerError: null } : { ...entry, asked: true };
    })),
  );
  const unnamed = picked.filter((entry) => entry.role === "train" && !captionCarriesTrigger(entry.caption, set.trigger));
  const add = async () => {
    if (!entries) return;
    setPending(true);
    try {
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (!entry.picked || entry.state === "added") continue;
        try {
          await answer(fetch(`/api/training/sets/${set.setId}/items`, {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify({ kind: "character-view", view: entry.offer.view, ...(entry.offer.lookId ? { lookId: entry.offer.lookId } : {}), expectedSha256: entry.offer.sha256, caption: entry.caption, role: entry.role }),
          }));
          update(index, { state: "added", message: null });
        } catch (cause) {
          update(index, { state: "refused", message: errorText(cause) });
          break;
        }
      }
      await onAdded();
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open onClose={onClose} labelledBy="train-canvas-title" className="max-w-4xl!">
      <div className="flex max-h-[86vh] flex-col gap-2 p-3">
        <h2 id="train-canvas-title" className="text-sm font-semibold text-fg">{`Add ${possessive} Canvas pictures to ${set.subjectName}'s set`}</h2>
        <p className="text-meta text-muted">{`Your own pictures of ${set.subjectName} from the Canvas Studio, each copied into the Lab's store by its exact bytes. Tick one and the caption writer fills its caption from the picture, ground and all, with ${set.trigger} where ${set.subjectName} is: read it and change anything that is wrong.`}</p>
        {writer.down && <Notice tone="warning" title="The caption writer is not running here">{`Write each caption yourself, with ${set.trigger} where ${set.subjectName} is. ${writer.down}`}</Notice>}
        {loadError && <p role="alert" className="text-meta text-danger">{loadError}</p>}
        {!entries && !loadError && <p className="text-meta text-muted">Reading the pictures…</p>}
        {entries && entries.length === 0 && <p className="text-meta text-muted">{`${set.subjectName} has no picture of ${possessive} own on the Canvas yet: upload one to a view in the Canvas Studio.`}</p>}
        <ol className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {(entries ?? []).map((entry, index) => {
            const already = held.get(entry.offer.sha256);
            return (
              <li key={`${entry.offer.view}:${entry.offer.lookId ?? ""}:${entry.offer.sha256}`} className={cn("grid gap-2 rounded-md border p-2 md:grid-cols-[8rem_minmax(0,1fr)]", entry.state === "refused" ? "border-danger/50" : entry.state === "added" ? "border-good/40" : "border-line")}>
                <div className="space-y-1">
                  {/* eslint-disable-next-line @next/next/no-img-element -- the Canvas file the copy will be made from */}
                  <img src={labMediaUrl({ filename: entry.offer.ref.filename, subfolder: entry.offer.ref.subfolder ?? "", type: entry.offer.ref.type === "input" ? "input" : "output" }, 320)} alt={`${set.subjectName} · ${pictureWords(entry.offer.view, entry.offer.lookName)}`} className="aspect-[3/4] w-full rounded bg-bg object-contain ring-1 ring-inset ring-line" />
                  <p className="truncate text-2xs text-muted">{`${pictureWords(entry.offer.view, entry.offer.lookName)} · ${AUTHORITY_WORDS[entry.offer.authority]} · ${entry.offer.sha256.slice(0, 8)}…`}</p>
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="flex items-center gap-1 text-meta text-fg">
                      <input type="checkbox" aria-label={`Add the ${pictureWords(entry.offer.view, entry.offer.lookName)}`} checked={entry.picked} disabled={entry.state === "added" || already !== undefined} onChange={() => update(index, { picked: !entry.picked })} />
                      {already !== undefined ? `already item ${already}` : "add it"}
                    </label>
                    {(["train", "held-out"] as const).map((role) => <Button key={role} size="xs" variant="chip" selected={entry.role === role} disabled={entry.state === "added" || !entry.picked} onClick={() => update(index, { role })}>{ROLE_LABEL[role]}</Button>)}
                    {entry.state === "added" && <span className="text-meta text-good">added</span>}
                    {writer.busy === keyOf(entry.offer) && <Chip tone="accent">✨ writing…</Chip>}
                    {entry.picked && entry.by === "writer" && entry.state !== "added" && <Chip tone="accent">✨ written for you</Chip>}
                    {entry.picked && entry.state !== "added" && (entry.by !== null || entry.writerError) && <Button size="xs" variant="ghost" className="ml-auto" aria-label={`Write the caption for the ${pictureWords(entry.offer.view, entry.offer.lookName)} again`} disabled={writer.busy === keyOf(entry.offer)} onClick={() => { update(index, { caption: "", by: null, asked: false, writerError: null }); writer.start(); }}>✨ Write it again</Button>}
                  </div>
                  {entry.picked && entry.state !== "added" && (
                    <CaptionEditor compact id={`train-canvas-caption-${index}`} label={`Caption for the ${pictureWords(entry.offer.view, entry.offer.lookName)}`} value={entry.caption} onChange={(caption) => update(index, { caption, by: "you", asked: true })} trigger={set.trigger} castForm={castForm} takePrompt={null} placeholder={writer.busy === keyOf(entry.offer) ? "The caption writer is looking at this picture…" : undefined} />
                  )}
                  {entry.writerError && <p className="text-meta text-warm">{`The writer could not caption this one: ${entry.writerError}`}</p>}
                  {entry.message && <p role="alert" className="text-meta text-danger">{entry.message}</p>}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
          {unnamed.length > 0 && <span className="mr-auto text-meta text-warm">{writer.busy ? "The caption writer is still writing" : `${unnamed.length} caption${unnamed.length === 1 ? " does" : "s do"} not name ${set.trigger} yet`}</span>}
          <Button size="sm" variant="primary" disabled={pending || picked.length === 0 || unnamed.length > 0} onClick={() => void add()}>{`Add ${picked.length} to ${set.subjectName}'s set`}</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Find and replace in the selected captions: every item's diff first, then one PATCH per item, in order, stopping at the first refusal. */
function BulkReplace({ open, items, setId, onClose, onDone }: { open: boolean; items: readonly TrainingItemView[]; setId: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const changes = items.map((item) => ({ item, next: find ? item.caption.split(find).join(replace) : item.caption })).filter((entry) => entry.next !== entry.item.caption);
  const apply = async () => {
    setPending(true);
    setResult(null);
    let done = 0;
    try {
      for (const change of changes) {
        try {
          await answer(fetch(`/api/training/sets/${setId}/items/${change.item.itemId}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ caption: change.next }) }));
          done += 1;
        } catch (cause) {
          setResult(`${done} changed; item ${change.item.position} was refused: ${errorText(cause)}`);
          return;
        }
      }
      setResult(`${done} changed.`);
      await onDone();
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} labelledBy="train-bulk-title" className="max-w-3xl!">
      <div className="flex max-h-[80vh] flex-col gap-2 p-3">
        <h2 id="train-bulk-title" className="text-sm font-semibold text-fg">{`Replace in ${items.length} caption${items.length === 1 ? "" : "s"}`}</h2>
        <div className="flex flex-wrap gap-2">
          <TextInput aria-label="Find in captions" placeholder="find (exactly)" value={find} onChange={(event) => setFind(event.target.value)} className="h-8 w-56 py-1 text-xs" />
          <TextInput aria-label="Replace with" placeholder="replace with" value={replace} onChange={(event) => setReplace(event.target.value)} className="h-8 w-56 py-1 text-xs" />
        </div>
        <ol className="min-h-0 flex-1 space-y-1.5 overflow-y-auto text-meta">
          {changes.map((change) => (
            <li key={change.item.itemId} className="rounded border border-line p-1.5">
              <p className="text-muted">{`item ${change.item.position}`}</p>
              <p className="break-words text-danger/90 line-through">{change.item.caption}</p>
              <p className="break-words text-good">{change.next}</p>
            </li>
          ))}
          {find && changes.length === 0 && <li className="text-muted">No selected caption holds these characters.</li>}
        </ol>
        {result && <p className="text-meta text-fg">{result}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
          <Button size="sm" variant="primary" disabled={pending || changes.length === 0} onClick={() => void apply()}>{`Apply to ${changes.length}`}</Button>
        </div>
      </div>
    </Modal>
  );
}
