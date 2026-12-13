"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { isLabTerminal, labMediaUrl, labRunPlayableUrl } from "@/lib/lab/lab-view";
import type { LabRecipe } from "@/lib/lab/lab-recipe";
import type { LabRunListing } from "@/lib/lab/lab-store";
import {
  LAB_COMPARE_CROPS,
  LAB_COMPARE_LAYOUTS,
  LAB_COMPARE_SLOTS,
  labCompareAgainstA,
  labCompareBadge,
  labCompareColumns,
  labCompareFrameSeconds,
  labComparePackageShort,
  labCompareReceiptSeed,
  labCompareRecipeAspect,
  labCompareSelection,
  labCompareStageHeight,
  labCompareStageWatch,
  LAB_COMPARE_LABEL_REM,
  type LabCompareLayout,
} from "@/lib/lab/lab-compare-view";
import { LAB_VERDICTS, labVerdictLabel, type LabVerdictId, type LabVerdictRecord } from "@/lib/lab/lab-verdicts";
import { LabTransportBar, useLabTransport } from "@/components/rnd/lab/lab-transport";
import { SectionLabel, buttonClass } from "@/components/ui/primitives";
import { labTab, labTabHref } from "@/lib/lab/lab-tabs";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { LabTakePicker } from "@/components/rnd/lab/take-browser/take-picker";
import { LabTakeSlot } from "@/components/rnd/lab/take-browser/take-slot";

/**
 * COMPARE (lab plan step 7): judge two to four takes by eye, and know whether
 * the comparison is controlled.
 *
 *  - Up to four Runs play together: play, pause, one frame back or on, and
 *    one scrub bar move every take at once. A is the clock and every other
 *    take follows it within a frame, through the Lab's one transport
 *    (lab-transport.tsx, which the Upscale and Video → Video wipe uses too);
 *    a take shorter than A holds its last frame until A loops.
 *  - Side by side, a WIPE (A over B, with a draggable edge) or a FLICKER (A
 *    and B swap in place).
 *  - Fit, or 1:1: one video pixel per CSS pixel, cropped at the same place in
 *    every pane, with the frame's edges and corners one press away.
 *  - Each pane after A carries a badge read from BOTH receipts: a
 *    reproduction, controlled on one named knob, or not controlled (every
 *    difference listed for A and B). Seeds are the receipts' own.
 *  - A verdict on A and B (A better, B better, same, both bad, and a note) is
 *    stored once and read against both Runs; the server records what kind of
 *    comparison it was given under.
 *
 * The numbers here are about recipes, never about pictures: which take looks
 * better is the artist's eye, at full size, edges included.
 *
 * ONE STAGE THAT FITS THE WINDOW (owner, 2026-09-26: all four takes were not
 * in view at once, it took "scrolling too much", and "we have to be able to
 * show all four at the same time"). The pickers are one row; under them the
 * STAGE is as tall as the window less what is above it, measured where it
 * starts (`labCompareStageHeight`), with the transport as its last row, so
 * every chosen take and Play are in view together. Each pane is the largest
 * picture of the take's own shape that fits its cell, in two columns or four
 * across, whichever draws it larger (`labCompareColumns`), and is labelled
 * in a row ABOVE its frame (slot, the badge in its colour, package, the
 * receipt's seed), so no label covers a corner of any take while all four are
 * compared; on a narrow pane the seed and the package give way before the
 * badge, and on the narrowest the badge is a dot of its colour. The pane's
 * tooltip carries the full caption, and keyboard focus draws it over the foot
 * of a pane that is not enlarged. A pane pressed (or Enter) takes most of the
 * stage and the others become a strip beside it; pressed again, or Esc, and
 * every take is back. The same players stay mounted through that, so the
 * transport never loses them. The difference table, the verdict and each
 * take's full caption sit in a drawer beside the stage (below it under lg),
 * which scrolls on its own and never pushes the stage down. The stage keeps
 * its fitted height whenever the drawer stacks under it (review, 2026-09-26:
 * at 768-1023 px a flex basis of 0 collapsed every pane to 2x2 px), and it is
 * fitted again whenever anything above it changes height, not only when the
 * window is resized (`labCompareStageWatch`). On a phone the takes stack and
 * the transport sticks to the bottom of the view.
 *
 * WHAT A PANE PLAYS IS READ FOR THAT RUN (2026-09-26): a chosen Run is read
 * on its own from `GET /api/lab/runs/[id]`, so a take handed over from a
 * ladder or a result always plays; and it is read again every few seconds
 * until it is finished, so a take that was still queued when Compare opened
 * plays when it lands.
 *
 * EVERY TAKE CAN BE CHOSEN (2026-09-28). The four slots were `Select`s of the
 * newest 120 takes, so an older one could not be picked at all. Each slot now
 * opens the take picker (the Runs browser in a dialog: search, facets, every
 * take), and "Choose takes…" fills A to D in the order picked. With A chosen
 * the picker offers "Same words, pictures and engine as A" and "Same start
 * picture as A". The slot is a button the height of the Select it replaced, in
 * the same one-row header, so the fitted stage keeps its height.
 *
 * AN EMPTY COMPARE TEACHES (2026-11-15, owner: brand-new users must be able to do everything). With no take
 * chosen, the stage is one card: what Compare is for, a button that opens the picker for two to four takes, every
 * other way a take arrives here (Runs' selection, an open take's "Compare with parent", a result's "Compare with
 * the parent", a ladder row's "Compare with the take", each named as its button reads), and what A and the badges
 * mean. With one take it says to choose a second. Once two are chosen nothing is added above the stage, so the
 * fitted stage keeps every pixel it earned.
 */

/** What Compare is for, in one sentence: the first line of its empty stage. */
export const LAB_COMPARE_INTRO = "Compare plays up to four takes together, side by side, so you can judge by eye which is better and see whether only one thing changed between them.";

/** Every other way a take arrives in Compare, each named as its button reads. */
const COMPARE_WAYS_IN: readonly { readonly tab: "runs" | "i2v" | "ladders"; readonly where: string; readonly how: string }[] = [
  { tab: "runs", where: "", how: "tick two to four takes, then press Compare in the bar that appears; or open one take and press Compare with parent" },
  { tab: "i2v", where: " (or Text → Video)", how: "under a result, press Compare with the parent" },
  { tab: "ladders", where: "", how: "at the end of a ladder's row, press Compare with the take" },
];

const TONE = {
  "same-recipe": "border-good/50 bg-good/10 text-good",
  controlled: "border-accent/50 bg-accent/10 text-accent",
  "not-controlled": "border-danger/50 bg-danger/10 text-danger",
  unreadable: "border-line text-muted",
} as const;

/* The pane's own edge in its badge's colour, so the kind of comparison reads at a glance. */
const TONE_EDGE = {
  "same-recipe": "border-good/70",
  controlled: "border-accent/70",
  "not-controlled": "border-danger/70",
  unreadable: "border-line",
} as const;

/* The badge as a dot of its colour, on a pane too narrow for its words. */
const TONE_DOT = {
  "same-recipe": "@max-[8rem]:bg-good",
  controlled: "@max-[8rem]:bg-accent",
  "not-controlled": "@max-[8rem]:bg-danger",
  unreadable: "@max-[8rem]:bg-muted",
} as const;

/*
 * A take's label, in the row above its frame (never on the picture: a label
 * there covers a corner, and the corners and edges are where extra figures
 * hide, AGENTS.md). The box holding the row and the frame is a size container,
 * so on the narrowest panes the package and seed step out and the badge is a
 * dot of its colour (its words stay in its tooltip, the pane's and the drawer's).
 */
const PANE_LABEL = "flex h-4 min-w-0 items-center gap-1.5 text-2xs leading-none text-fg";
const LABEL_ROW = `${LAB_COMPARE_LABEL_REM}rem`;

async function readRecipe(runId: string): Promise<LabRecipe> {
  const response = await fetch(`/api/lab/recipe/${runId}`, { cache: "no-store" });
  const body = (await response.json().catch(() => null)) as { recipe?: LabRecipe; error?: string } | null;
  if (!response.ok || !body?.recipe) throw new Error(body?.error ?? `The recipe answered ${response.status}.`);
  return body.recipe;
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

export function LabCompareTab({
  initialRuns,
  onOpenRun,
}: {
  /** Up to four Run ids, A first (from a result's "Compare with the parent" or a ladder's grid). */
  initialRuns: readonly string[];
  onOpenRun: (runId: string) => void;
}) {
  /* Each chosen Run, read on its own, and the intent it was admitted with (its start picture, for the picker's quick chips). */
  const [details, setDetails] = useState<Record<string, LabRunListing>>({});
  /* Takes deleted permanently (their detail read's 410), by id, with the day: drawn as deleted, never read again. */
  const [deleted, setDeleted] = useState<Record<string, string>>({});
  const [intents, setIntents] = useState<Record<string, Readonly<Record<string, unknown>> | null>>({});
  /* Which slot the take picker is choosing for ("all": A to D in pick order), or none. */
  const [picking, setPicking] = useState<number | "all" | null>(null);
  const [chosen, setChosen] = useState<(string | null)[]>(() => labCompareSelection(initialRuns));
  const [recipes, setRecipes] = useState<Record<string, LabRecipe>>({});
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState<LabCompareLayout>("grid");
  const [oneToOne, setOneToOne] = useState(false);
  const [pan, setPan] = useState({ x: 50, y: 50 });
  const [wipe, setWipe] = useState(50);
  const [flickering, setFlickering] = useState(false);
  const [showingB, setShowingB] = useState(false);
  const [verdict, setVerdict] = useState<LabVerdictId | null>(null);
  const [note, setNote] = useState("");
  const [verdicts, setVerdicts] = useState<LabVerdictRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /* The stage: which pane is enlarged, whether the drawer is open, and the sizes the layout is fitted to. */
  const [focused, setFocused] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [shapes, setShapes] = useState<Record<string, number>>({});
  const [stageTop, setStageTop] = useState<number | null>(null);
  const [panesBox, setPanesBox] = useState<{ width: number; height: number } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const panesRef = useRef<HTMLDivElement | null>(null);
  const videos = [useRef<HTMLVideoElement | null>(null), useRef<HTMLVideoElement | null>(null), useRef<HTMLVideoElement | null>(null), useRef<HTMLVideoElement | null>(null)];
  const key = initialRuns.join(",");

  useEffect(() => { setChosen(labCompareSelection(initialRuns)); }, [key]);

  /*
   * Where the stage starts and how much room its panes have, measured in the
   * browser and again whenever anything that can move the stage changes size
   * (the header or the picker row wrapping, the queue opening, an error line,
   * the window resized) or the panes' own box does.
   */
  useEffect(() => {
    const stage = stageRef.current;
    const view = globalThis.window;
    if (!stage || !view) return;
    const measure = () => {
      const top = Math.round(stage.getBoundingClientRect().top + view.scrollY);
      setStageTop((current) => (current === top ? current : top));
      const panes = panesRef.current;
      if (!panes) return;
      const width = panes.clientWidth;
      const height = panes.clientHeight;
      setPanesBox((current) => (current && current.width === width && current.height === height ? current : { width, height }));
    };
    measure();
    view.addEventListener("resize", measure);
    const observer = typeof globalThis.ResizeObserver === "function" ? new globalThis.ResizeObserver(() => measure()) : null;
    if (observer) {
      for (const element of labCompareStageWatch<Element>(stage)) observer.observe(element);
      if (panesRef.current) observer.observe(panesRef.current);
    }
    return () => {
      view.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, []);

  const chosenKey = chosen.join(",");
  const chosenIds = [...new Set(chosen.filter((id): id is string => id !== null))];
  /* The chosen Runs' own states: one unfinished, and Compare keeps reading until it lands. A deleted take has landed for good. */
  const unfinished = chosenIds.filter((id) => !deleted[id] && !isLabTerminal(details[id]?.status ?? null));
  const unfinishedKey = unfinished.join(",");
  /*
   * Each chosen take is read on its own: one take deleted permanently (its 410) or unreadable never keeps the
   * others from being drawn (review, 2026-09-28: one purged ladder cell left every pane at "reading…").
   */
  const readChosen = async (ids: readonly string[], cancelled: () => boolean, rereadLanded: boolean) => {
    type Read =
      | { readonly id: string; readonly gone: string; readonly run?: undefined }
      | { readonly id: string; readonly gone?: undefined; readonly run: LabRunListing; readonly intent: Readonly<Record<string, unknown>> | null };
    const settled = await Promise.allSettled(ids.map(async (id): Promise<Read> => {
      const response = await fetch(`/api/lab/runs/${id}`, { cache: "no-store" });
      if (response.status === 410) {
        const body = (await response.json().catch(() => null)) as { code?: string; run?: { purgedAt?: string | null } } | null;
        if (body?.code === "deleted") return { id, gone: body.run?.purgedAt ?? "" };
      }
      if (!response.ok) throw new Error(`Run ${id.slice(0, 8)}: ${await readError(response)}`);
      const body = (await response.json()) as { run: LabRunListing; intent?: Readonly<Record<string, unknown>> | null };
      return { id, run: body.run, intent: body.intent ?? null };
    }));
    const entries: (readonly [string, LabRunListing, Readonly<Record<string, unknown>> | null])[] = [];
    const gone: (readonly [string, string])[] = [];
    for (const result of settled) {
      if (result.status !== "fulfilled") continue;
      const read = result.value;
      if (read.run) entries.push([read.id, read.run, read.intent] as const);
      else gone.push([read.id, read.gone] as const);
    }
    const failed = settled.flatMap((result) => (result.status === "rejected" ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : []));
    if (!cancelled()) {
      setDetails((current) => ({ ...current, ...Object.fromEntries(entries.map(([id, run]) => [id, run])) }));
      setIntents((current) => ({ ...current, ...Object.fromEntries(entries.map(([id, , intent]) => [id, intent])) }));
      if (gone.length) setDeleted((current) => ({ ...current, ...Object.fromEntries(gone) }));
    }
    if (failed.length) throw new Error(failed.join(" "));
    /* A take that has just finished gets its recipe read again: the executed graph is only in a finished receipt. */
    const landed = rereadLanded ? entries.filter(([, run]) => isLabTerminal(run.status)).map(([id]) => id) : [];
    if (landed.length > 0) {
      const recipesRead = await Promise.all(landed.map(async (id) => [id, await readRecipe(id)] as const));
      if (!cancelled()) setRecipes((current) => ({ ...current, ...Object.fromEntries(recipesRead) }));
    }
  };
  useEffect(() => {
    let cancelled = false;
    const ids = chosenIds;
    setError(null);
    Promise.all(ids.map(async (id) => [id, await readRecipe(id)] as const))
      .then((entries) => { if (!cancelled) setRecipes(Object.fromEntries(entries)); })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause)); });
    readChosen(ids, () => cancelled, false).catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { cancelled = true; };
  }, [chosenKey]);
  useEffect(() => {
    if (!unfinishedKey) return;
    let cancelled = false;
    const timer = setInterval(() => {
      void readChosen(unfinishedKey.split(","), () => cancelled, true).catch(() => { /* the next read tries again */ });
    }, 4_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [unfinishedKey]);

  const [a, b] = chosen;
  const loadVerdicts = async () => {
    if (!a || !b) { setVerdicts([]); return; }
    const response = await fetch(`/api/lab/verdicts?a=${a}&b=${b}`, { cache: "no-store" });
    if (response.ok) setVerdicts(((await response.json()) as { verdicts: LabVerdictRecord[] }).verdicts);
  };
  useEffect(() => {
    setVerdict(null);
    setNote("");
    setMessage(null);
    void loadVerdicts().catch(() => undefined);
  }, [a, b]);

  useEffect(() => {
    if (!flickering) return;
    const timer = setInterval(() => setShowingB((current) => !current), 500);
    return () => clearInterval(timer);
  }, [flickering]);

  const byId = (id: string | null) => (id ? details[id] ?? null : null);
  /* A pair with a take deleted permanently gets no verdict: the server refuses it (410), so the controls say why instead. */
  const deletedInPair = [a, b].filter((id): id is string => Boolean(id && deleted[id]));
  const against = labCompareAgainstA(chosen, recipes);
  const pairComparison = against[1];
  const frameSeconds = labCompareFrameSeconds(a ? recipes[a] : null);
  const anyVideo = chosen.some((id) => byId(id)?.output?.mediaKind === "video");
  const pairReady = Boolean(a && b);
  const sideBySide = layout === "grid" || !pairReady;
  const shown = chosen.map((id, index) => (id ? index : -1)).filter((index) => index >= 0);
  const panes = shown.length ? shown : [0, 1];
  /* Enlarging a pane is a side-by-side view of two or more takes; anything else shows every pane. */
  const canFocus = sideBySide && shown.length > 1;
  const focus = canFocus && focused !== null && shown.includes(focused) ? focused : null;

  /* A is the clock (the first take that is a clip); one frame is A's bound frame rate. */
  const transport = useLabTransport(videos, { frameSeconds });
  /* A pick fills the slot it was opened for and then the empty slots after it, in the order picked; "all" fills A to D. */
  const place = (target: number | "all", rows: readonly LabTakeRow[]) => {
    const ids = rows.map((row) => row.runId);
    if (target === "all") {
      setChosen(labCompareSelection(ids));
      return;
    }
    setChosen((current) => {
      const next = [...current];
      const queue = [...ids];
      for (let slot = target; slot < next.length && queue.length; slot += 1) {
        if (slot === target || next[slot] === null) next[slot] = queue.shift()!;
      }
      return next;
    });
  };
  const slotsFrom = (index: number) => 1 + chosen.slice(index + 1).filter((id) => id === null).length;
  const firstInput = (id: string | null) => {
    const inputs = id ? intents[id]?.inputs : null;
    return Array.isArray(inputs) && typeof inputs[0] === "string" ? inputs[0] : null;
  };
  const quickChips = a ? [
    { label: "Same words, pictures and engine as A", q: `same:${a.slice(0, 8)}` },
    ...(firstInput(a) ? [{ label: "Same start picture as A", q: `input:${firstInput(a)!.slice(0, 12)}` }] : []),
  ] : [];

  /* Esc puts every take back, wherever the keyboard is. */
  useEffect(() => {
    if (focus === null) return;
    const view = globalThis.window;
    if (!view) return;
    const back = (event: KeyboardEvent) => { if (event.key === "Escape") setFocused(null); };
    view.addEventListener("keydown", back);
    return () => view.removeEventListener("keydown", back);
  }, [focus]);

  const saveVerdict = async () => {
    if (!a || !b || !verdict) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/lab/verdicts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ a, b, verdict, note }),
      });
      if (!response.ok) throw new Error(await readError(response));
      setMessage("Saved against both Runs.");
      setVerdict(null);
      setNote("");
      await loadVerdicts();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  /* A take's shape: the player's own once it has loaded, the size its receipt binds before that, else 16:9. */
  const noteShape = (runId: string, width: number | undefined, height: number | undefined) => {
    if (!width || !height) return;
    const shape = width / height;
    setShapes((current) => (current[runId] === shape ? current : { ...current, [runId]: shape }));
  };
  const shapeOf = (index: number): number => {
    const id = chosen[index];
    return (id ? shapes[id] ?? labCompareRecipeAspect(recipes[id]) : null) ?? 16 / 9;
  };
  /* The receipt's seed only (a form's seed is not what rendered, MEASURED_REFERENCE §8bl); none is shown until the recipe is read. */
  const seedOf = (id: string): string | null => labCompareReceiptSeed(recipes[id]);
  const badgeOf = (index: number) => (against[index] ? labCompareBadge(against[index]!) : null);

  const fitStyle: CSSProperties | undefined = oneToOne ? { objectFit: "none", objectPosition: `${pan.x}% ${pan.y}%` } : undefined;
  const media = (index: number, className: string, style?: CSSProperties) => {
    const chosenId = chosen[index];
    /* A take deleted permanently is said first, whatever was read of it before it was deleted. */
    if (chosenId && deleted[chosenId] !== undefined) {
      return (
        <span data-compare-deleted={chosenId} className="px-2 text-center text-meta text-muted">
          {`Deleted permanently${deleted[chosenId] ? ` ${deleted[chosenId].slice(0, 10)}` : ""} · `}<Link href={`/runs/${chosenId}`} className="text-accent hover:underline">{`receipt at /runs/${chosenId.slice(0, 8)}`}</Link>
        </span>
      );
    }
    const run = byId(chosenId);
    if (run?.output?.mediaKind === "video") {
      const id = run.runId;
      return (
        <video
          ref={videos[index]}
          src={labRunPlayableUrl(id)}
          muted
          loop
          playsInline
          preload="auto"
          className={cn(className, !oneToOne && "object-contain")}
          style={{ ...fitStyle, ...style }}
          {...transport.events}
          onLoadedMetadata={(event) => {
            noteShape(id, event.currentTarget.videoWidth, event.currentTarget.videoHeight);
            transport.events.onLoadedMetadata(event);
          }}
        />
      );
    }
    if (run?.output?.mediaKind === "image") {
      const id = run.runId;
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={labMediaUrl(run.output.ref)} alt={`Run ${LAB_COMPARE_SLOTS[index]}`} onLoad={(event) => noteShape(id, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} className={cn(className, !oneToOne && "object-contain")} style={{ ...fitStyle, ...style }} />;
    }
    return <span className="px-2 text-center text-meta text-muted">{chosenId ? run?.status ?? "reading…" : `choose take ${LAB_COMPARE_SLOTS[index]}`}</span>;
  };

  /*
   * Fit: the box holding a take's label row and its frame is as wide as the
   * largest picture of the take's shape that fits its cell under that row, and
   * the frame is that picture. 1:1: the whole cell, cropped.
   */
  const paneBox = (index: number): CSSProperties => {
    if (oneToOne) return { width: "100%", height: "100%" };
    return { width: `min(100cqw, calc((100cqh - ${LABEL_ROW}) * ${shapeOf(index)}))` };
  };
  const frameShape = (index: number): CSSProperties | undefined => (oneToOne ? undefined : { aspectRatio: String(shapeOf(index)) });
  const frameSize = oneToOne ? "min-h-0 w-full flex-1" : "w-full";

  /*
   * Slot, the badge (in its colour), package and the receipt's seed, in the row
   * above the frame. The badge comes before the package and seed, and they give
   * way first (a shrink a thousand times the badge's), so a narrow pane keeps
   * the kind of comparison and loses the seed's last digits instead.
   */
  const paneLabel = (index: number, side: "left" | "right" = "left", half = false) => {
    const slot = LAB_COMPARE_SLOTS[index];
    const id = chosen[index];
    const run = byId(id);
    const badge = badgeOf(index);
    const seed = id ? seedOf(id) : null;
    return (
      <span data-pane-label={slot} className={cn(PANE_LABEL, side === "right" && "justify-end", half ? "max-w-[calc(50%-0.25rem)]" : "w-full")}>
        <span className="shrink-0 font-bold">{slot}</span>
        {id && (badge ? (
          <span title={badge.text} className={cn("min-w-0 truncate rounded border px-1 py-0.5 font-semibold @max-[8rem]:size-2.5 @max-[8rem]:shrink-0 @max-[8rem]:rounded-full @max-[8rem]:p-0", TONE[badge.tone], TONE_DOT[badge.tone])}>
            <span className="@max-[8rem]:sr-only">{badge.short}</span>
          </span>
        ) : index === 0 ? (
          <span className="min-w-0 truncate text-muted @max-[8rem]:hidden">reference</span>
        ) : null)}
        {id && (
          <span className="min-w-0 shrink-[1000] truncate font-mono text-fg/75 @max-[8rem]:hidden">
            {labComparePackageShort(run?.packageId ?? recipes[id]?.packageId)}{seed ? ` · seed ${seed}` : ""}
          </span>
        )}
      </span>
    );
  };

  /* The full caption in one line: the pane's tooltip on hover (over nothing), and the drawer's entry says the same. */
  const captionText = (index: number): string | undefined => {
    const id = chosen[index];
    if (!id) return undefined;
    const run = byId(id);
    const badge = badgeOf(index);
    const seed = seedOf(id);
    return [
      `${LAB_COMPARE_SLOTS[index]} · ${id.slice(0, 8)} · ${run?.packageId ?? recipes[id]?.packageId ?? "…"}${seed ? ` · seed ${seed}` : ""}`,
      badge?.text ?? (index === 0 ? "the reference" : null),
      run?.prompt,
    ].filter(Boolean).join("\n");
  };

  /*
   * The full caption over the foot of the frame while a pane that is NOT
   * enlarged has the keyboard's focus (and always in the drawer). An enlarged
   * pane keeps the focus it was enlarged with, and the caption would sit over
   * the bottom edge and corners of the one take being inspected, so it has none.
   */
  const paneCaption = (index: number) => {
    const id = chosen[index];
    if (!id) return null;
    const run = byId(id);
    const badge = badgeOf(index);
    const seed = seedOf(id);
    return (
      <span data-pane-caption={LAB_COMPARE_SLOTS[index]} className="pointer-events-none absolute inset-x-0 bottom-0 z-10 space-y-0.5 bg-linear-to-t from-black/90 via-black/70 to-transparent px-2 pb-1.5 pt-6 text-left text-2xs leading-snug text-fg opacity-0 transition-opacity group-focus-visible:opacity-100">
        <span className="block break-all font-mono text-fg/80">{id.slice(0, 8)} · {run?.packageId ?? recipes[id]?.packageId ?? "…"}{seed ? ` · seed ${seed}` : ""}</span>
        {badge && <span className="block">{badge.text}</span>}
        {run?.prompt && <span className="line-clamp-2 block break-words">{run.prompt}</span>}
      </span>
    );
  };

  const toggleFocus = (index: number) => setFocused((current) => (current === index ? null : index));
  const paneKey = (event: ReactKeyboardEvent<HTMLDivElement>, index: number) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleFocus(index);
    } else if (event.key === "Escape") {
      setFocused(null);
    }
  };

  const columns = labCompareColumns(panes.length, panesBox, shapeOf(panes[0]));
  const rows = Math.ceil(panes.length / columns);
  const gridVars = { "--lab-cols": columns, "--lab-rows": rows, "--lab-strip": Math.max(1, panes.length - 1) } as CSSProperties;
  const gridClass = focus !== null
    ? "grid-cols-[repeat(var(--lab-strip),minmax(0,1fr))] md:grid-cols-[minmax(0,1fr)_minmax(8rem,22%)] md:grid-rows-[repeat(var(--lab-strip),minmax(0,1fr))]"
    : cn("grid-cols-1 md:grid-cols-[repeat(var(--lab-cols),minmax(0,1fr))]", oneToOne ? "md:grid-rows-[repeat(var(--lab-rows),minmax(16rem,1fr))]" : "md:grid-rows-[repeat(var(--lab-rows),minmax(0,1fr))]");
  /* Fitted panes lean toward the middle of the stage, so the takes sit together rather than across a gutter. */
  const lean = (position: number): string | false => {
    if (focus !== null || oneToOne) return false;
    const column = position % columns;
    const row = Math.floor(position / columns);
    return cn(
      columns > 1 && column === 0 && "md:justify-end",
      columns > 1 && column === columns - 1 && "md:justify-start",
      rows > 1 && row === 0 && "md:items-end",
      rows > 1 && row === rows - 1 && "md:items-start",
    );
  };

  /*
   * One pane of the side-by-side view. Enlarging one only moves panes within
   * the same grid (a class, never a new parent), so every player stays
   * mounted and on the transport's clock.
   */
  const pane = (index: number, position: number) => {
    const slot = LAB_COMPARE_SLOTS[index];
    const pressable = canFocus && chosen[index] !== null;
    const enlarged = focus === index;
    const inStrip = focus !== null && !enlarged;
    const badge = badgeOf(index);
    return (
      <figure
        key={slot}
        data-compare-pane={slot}
        data-enlarged={enlarged ? "" : undefined}
        data-strip={inStrip ? "" : undefined}
        className={cn(
          "relative m-0 flex min-h-0 min-w-0 items-center justify-center [container-type:size] aspect-video md:aspect-auto",
          lean(position),
          enlarged && "order-first [grid-column:1/-1] md:order-none md:[grid-column:1] md:[grid-row:1/-1]",
          inStrip && "md:[grid-column:2]",
          oneToOne && !inStrip && "min-h-[16rem]",
        )}
      >
        <div data-pane-box className="@container flex min-h-0 min-w-0 flex-col gap-1" style={paneBox(index)}>
          {paneLabel(index)}
          <div
            data-pane-frame
            role={pressable ? "button" : undefined}
            tabIndex={pressable ? 0 : undefined}
            aria-pressed={pressable ? enlarged : undefined}
            aria-label={pressable ? (enlarged ? `Show every take again (${slot} is enlarged)` : `Enlarge ${slot}`) : undefined}
            title={captionText(index)}
            onClick={pressable ? () => toggleFocus(index) : undefined}
            onKeyDown={pressable ? (event) => paneKey(event, index) : undefined}
            className={cn("group relative flex items-center justify-center overflow-hidden rounded-md border bg-black", frameSize, badge ? TONE_EDGE[badge.tone] : "border-line", pressable && (enlarged ? "focusable cursor-zoom-out" : "focusable cursor-zoom-in"))}
            style={frameShape(index)}
          >
            {media(index, "absolute inset-0 h-full w-full")}
            {!enlarged && paneCaption(index)}
          </div>
        </div>
      </figure>
    );
  };

  /* Wipe and flicker: one frame in the same fitted stage, its labels in the row above it. */
  const pairFrame = (labels: ReactNode, children: ReactNode) => (
    <div className="flex min-h-0 min-w-0 items-center justify-center [container-type:size] aspect-video md:aspect-auto md:h-full">
      <div data-pane-box className="@container flex min-h-0 min-w-0 flex-col gap-1" style={paneBox(0)}>
        <div className="flex h-4 min-w-0 justify-between gap-2">{labels}</div>
        <div data-compare-pane="A+B" className={cn("group relative overflow-hidden rounded-md border border-line bg-black", frameSize)} style={frameShape(0)}>
          {children}
        </div>
      </div>
    </div>
  );

  const cropControls = oneToOne && (
    <div className="flex flex-wrap items-center gap-1.5">
      <SectionLabel as="span" title="one video pixel per screen point, the same crop in every pane; check the edges, where extra figures hide">1:1 crop</SectionLabel>
      {LAB_COMPARE_CROPS.map((crop) => (
        <button key={crop.id} type="button" aria-pressed={pan.x === crop.x && pan.y === crop.y} onClick={() => setPan({ x: crop.x, y: crop.y })} className={cn("focusable rounded border px-2 py-0.5 text-2xs", pan.x === crop.x && pan.y === crop.y ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>{crop.label}</button>
      ))}
      <input aria-label="Crop across" type="range" min={0} max={100} value={pan.x} onChange={(event) => setPan((current) => ({ ...current, x: Number(event.target.value) }))} className="w-28 accent-[var(--color-accent)]" />
      <input aria-label="Crop down" type="range" min={0} max={100} value={pan.y} onChange={(event) => setPan((current) => ({ ...current, y: Number(event.target.value) }))} className="w-28 accent-[var(--color-accent)]" />
      <span className="hidden text-2xs text-muted 2xl:inline">the same crop in every pane; check the edges, where extra figures hide</span>
    </div>
  );
  const pairControls = !sideBySide && (layout === "wipe" ? (
    <label className="flex min-w-[12rem] flex-1 items-center gap-2 text-2xs font-semibold text-muted">
      <span>A</span>
      <input aria-label="Wipe between A and B" type="range" min={0} max={100} value={wipe} onChange={(event) => setWipe(Number(event.target.value))} className="w-full accent-[var(--color-accent)]" />
      <span>B</span>
    </label>
  ) : (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" aria-pressed={flickering} onClick={() => setFlickering((value) => !value)} className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold", flickering ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>{flickering ? "Stop flicker" : "Flicker every half second"}</button>
      <button type="button" onClick={() => { setFlickering(false); setShowingB((value) => !value); }} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg">Show {showingB ? "A" : "B"}</button>
    </div>
  ));
  /* One take chosen: say what comes next. None chosen: the stage is the guide below instead of two empty panes. */
  const emptyHint = shown.length === 1 && (
    <p data-compare-next className="text-meta text-muted">Now choose a second take to set beside it: press an empty slot above, or Choose takes… to pick several at once.</p>
  );
  const emptyGuide = (
    <div data-compare-empty className="mx-auto flex h-full max-w-2xl flex-col justify-center gap-3 overflow-y-auto px-3 py-6 text-meta text-muted">
      <p data-lab-intro="compare" className="text-sm leading-relaxed text-fg">{LAB_COMPARE_INTRO}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setPicking("all")} className={buttonClass("primary", "sm")}>Choose two to four takes…</button>
        <span>from everything you have made; the first you pick is A.</span>
      </div>
      <div className="space-y-1">
        <p className="font-semibold text-fg/90">Or send takes here from another tool:</p>
        <ul className="list-disc space-y-0.5 pl-5">
          {COMPARE_WAYS_IN.map((way) => (
            <li key={way.tab}><a href={labTabHref(way.tab)} className="focusable font-semibold text-accent hover:underline">{labTab(way.tab).label}</a>{way.where}: {way.how}.</li>
          ))}
        </ul>
      </div>
      <p className="text-2xs leading-relaxed">
        A is the reference. Each other take is labelled from both recipes: <span className="text-good">reproduction</span> (the same recipe as A), <span className="text-accent">controlled</span> (exactly one setting differs, so any difference you see is that setting&apos;s) or <span className="text-danger">not controlled</span> (several things differ, so your verdict is a judgement, not a finding).
      </p>
    </div>
  );

  return (
    <div className="space-y-2">
      <section className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-panel/60 px-2 py-1.5">
        {LAB_COMPARE_SLOTS.map((slot, index) => {
          const id = chosen[index];
          const run = byId(id);
          return (
            <div key={slot} title={index === 0 ? "A: the reference every other take is compared with" : index >= 2 ? `${slot}: optional` : undefined} className="flex min-w-[9rem] flex-1 basis-[11rem] items-center gap-1">
              <SectionLabel as="span" className="shrink-0">{slot}{index === 0 ? " ref" : ""}</SectionLabel>
              <LabTakeSlot
                slot={slot}
                take={id ? { runId: id, mode: run?.mode ?? "", packageId: run?.packageId ?? recipes[id]?.packageId ?? "…", seed: seedOf(id), finished: run?.status === "succeeded" && Boolean(run.output) } : null}
                placeholder={index === 0 ? "choose the reference take…" : index >= 2 ? "optional…" : "choose a take…"}
                onOpen={() => setPicking(index)}
                className="flex-1"
              />
            </div>
          );
        })}
        <div className="flex max-w-full flex-wrap items-center gap-1">
          <button type="button" onClick={() => setPicking("all")} className={buttonClass("subtle", "xs")}>Choose takes…</button>
          <button type="button" onClick={() => setChosen((current) => [current[1], current[0], current[2], current[3]])} disabled={!a && !b} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg disabled:opacity-50">Swap A and B</button>
          {LAB_COMPARE_LAYOUTS.map((entry) => (
            <button key={entry.id} type="button" aria-pressed={layout === entry.id} title={entry.blurb} onClick={() => { setLayout(entry.id); setFlickering(false); }} disabled={entry.id !== "grid" && !pairReady} className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold disabled:opacity-50", layout === entry.id ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>{entry.label}</button>
          ))}
          <button type="button" aria-pressed={oneToOne} title={oneToOne ? "Every pixel at full size, the same crop in every pane; press to fit each take to its pane again" : "Each take fitted to its pane; press for every pixel at full size, to check faces, hands and the edges"} onClick={() => setOneToOne((value) => !value)} className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold", oneToOne ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>{oneToOne ? "1:1 (full size)" : "Fit"}</button>
          <button type="button" aria-expanded={drawerOpen} aria-controls="lab-compare-drawer" onClick={() => setDrawerOpen((open) => !open)} className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold", drawerOpen ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>Verdict and differences</button>
        </div>
      </section>
      {error && <p className="text-meta text-danger">{error}</p>}
      <LabTakePicker
        open={picking !== null}
        pickerId="compare"
        defaultQuery="is:succeeded"
        title={picking === "all" ? "Choose two to four takes to compare (A first)" : picking === null ? "Choose a take" : `Choose take ${LAB_COMPARE_SLOTS[picking]}${slotsFrom(picking) > 1 ? ` (and up to ${slotsFrom(picking) - 1} more after it)` : ""}`}
        max={(picking === "all" ? 4 : picking === null ? 1 : Math.min(4, slotsFrom(picking))) as 1 | 2 | 3 | 4}
        picked={picking === "all" ? [] : chosen.filter((id, slot): id is string => id !== null && slot !== picking)}
        quickChips={picking === "all" || picking === 0 ? [] : quickChips}
        onPick={(rows) => { if (picking !== null) place(picking, rows); }}
        onClose={() => setPicking(null)}
      />

      <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-start" style={{ "--lab-stage-h": labCompareStageHeight(stageTop) } as CSSProperties}>
        {/*
          * The stage takes the row's free width only beside the drawer (lg and
          * up). Stacked above it, flex-1's basis of 0 overrode the fitted height
          * and every pane collapsed to 2x2 px between 768 and 1023 px wide.
          */}
        <div ref={stageRef} data-compare-stage className="flex min-w-0 flex-none flex-col gap-2 rounded-lg border border-line bg-panel/40 p-2 md:h-[var(--lab-stage-h)] lg:flex-1">
          {(emptyHint || pairControls || cropControls) && (
            <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5">
              {emptyHint}
              {pairControls}
              {cropControls}
            </div>
          )}
          <div ref={panesRef} className={cn("relative min-h-0 flex-1", oneToOne ? "overflow-auto" : "md:overflow-hidden")}>
            {shown.length === 0 ? emptyGuide : sideBySide ? (
              <div data-compare-grid className={cn("grid gap-2", oneToOne ? "md:min-h-full" : "md:h-full", gridClass)} style={gridVars}>
                {panes.map((index, position) => pane(index, position))}
              </div>
            ) : layout === "wipe" ? pairFrame(
              <>
                {paneLabel(0, "left", true)}
                {paneLabel(1, "right", true)}
              </>,
              <>
                {media(1, "absolute inset-0 h-full w-full")}
                {media(0, "absolute inset-0 h-full w-full", { clipPath: `inset(0 ${100 - wipe}% 0 0)` })}
                <span aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-px bg-accent" style={{ left: `${wipe}%` }} />
              </>,
            ) : pairFrame(
              paneLabel(showingB ? 1 : 0),
              /* B then A, as in the wipe: the same two players, so a switch between wipe and flicker keeps them and their moment. */
              <>
                {media(1, cn("absolute inset-0 h-full w-full", !showingB && "opacity-0"))}
                {media(0, cn("absolute inset-0 h-full w-full", showingB && "opacity-0"))}
              </>,
            )}
          </div>
          {anyVideo && (
            <div data-compare-transport className="sticky bottom-11 z-20 shrink-0 rounded-md border border-line bg-panel/95 px-3 py-1.5 backdrop-blur">
              <LabTransportBar transport={transport} scrubLabel="Scrub every take" note="every take pauses on the same moment" />
            </div>
          )}
        </div>

        {drawerOpen && (
          <aside id="lab-compare-drawer" data-compare-drawer aria-label="Verdict and differences" className="min-w-0 space-y-3 lg:h-[var(--lab-stage-h)] lg:w-[22rem] lg:shrink-0 lg:overflow-y-auto xl:w-[24rem]">
            {pairComparison ? (
              <section className={cn("space-y-1 rounded-lg border px-3 py-2", TONE[pairComparison.verdict])}>
                <p className="text-sm font-semibold">A and B · {pairComparison.label}</p>
                <p className="break-all font-mono text-2xs text-fg/80">seeds A {pairComparison.seeds.a} · B {pairComparison.seeds.b}</p>
              </section>
            ) : (
              <p className="rounded-lg border border-dashed border-line px-3 py-2 text-meta text-muted">{pairReady ? "Reading both receipts…" : "Choose A and B: Compare reads both recipes and says whether only one thing differs between them."}</p>
            )}

            {pairReady && (
              <section className="space-y-2 rounded-lg border border-line bg-panel/60 px-3 py-2.5">
                <SectionLabel>Your verdict on A and B</SectionLabel>
                {deletedInPair.length > 0 && (
                  <p data-compare-verdict-deleted className="text-meta text-muted">{`${deletedInPair.map((id) => `${id === a ? "A" : "B"} (${id.slice(0, 8)})`).join(" and ")} ${deletedInPair.length === 1 ? "was" : "were"} deleted permanently; no verdict is given on a deleted take.`}</p>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {LAB_VERDICTS.map((entry) => (
                    <button key={entry.id} type="button" aria-pressed={verdict === entry.id} onClick={() => setVerdict(entry.id)} disabled={deletedInPair.length > 0} className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold disabled:opacity-50", verdict === entry.id ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>{entry.label}</button>
                  ))}
                </div>
                <textarea aria-label="What you saw" value={note} onChange={(event) => setNote(event.target.value)} disabled={deletedInPair.length > 0} rows={2} placeholder="what you saw (faces, hands, the edges of the frame)…" className="focusable w-full rounded-md border border-line bg-panel-2 px-2 py-1.5 text-xs text-fg placeholder:text-muted disabled:opacity-50" />
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => void saveVerdict()} disabled={!verdict || saving || deletedInPair.length > 0} className="focusable rounded-md border border-accent/50 bg-accent/10 px-3 py-1 text-meta font-semibold text-accent hover:bg-accent/20 disabled:opacity-50">{saving ? "Saving…" : "Save verdict"}</button>
                  {message && <span className="text-meta text-muted">{message}</span>}
                  {pairComparison && pairComparison.verdict === "not-controlled" && (
                    <span className="text-2xs text-danger">not controlled: this verdict is a judgement, not a finding</span>
                  )}
                </div>
                {verdicts.length > 0 && (
                  <ul className="space-y-0.5 text-meta text-fg/85">
                    {verdicts.map((record) => (
                      <li key={record.verdictId} className="break-words">
                        <span className="font-semibold">{record.runA === a ? labVerdictLabel(record) : `${labVerdictLabel(record)}, given with A and B the other way round`}</span>
                        {record.note && <span className="text-muted"> · {record.note}</span>}
                        <span className="text-2xs text-muted"> · {new Date(record.createdAt).toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {pairComparison && pairComparison.differences.length > 0 && (
              <section className="space-y-1">
                <SectionLabel>What differs between A and B</SectionLabel>
                <div className="overflow-x-auto rounded border border-line/60 bg-bg/60">
                  <table className="w-full text-left text-2xs">
                    <thead className="text-muted">
                      <tr><th className="px-2 py-1 font-semibold">what differs</th><th className="px-2 py-1 font-semibold">A</th><th className="px-2 py-1 font-semibold">B</th></tr>
                    </thead>
                    <tbody>
                      {pairComparison.differences.map((difference) => (
                        <tr key={difference.knob} className={cn("border-t border-line/40 align-top", !difference.counted && "text-muted")}>
                          <td className="px-2 py-1 font-mono text-fg/90">{difference.knob}{difference.counted ? "" : " (follows the size)"}</td>
                          <td className="max-w-[8rem] break-all px-2 py-1 font-mono">{difference.a}</td>
                          <td className="max-w-[8rem] break-all px-2 py-1 font-mono">{difference.b}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {shown.length > 0 && (
              <section className="space-y-1.5">
                <SectionLabel>The takes</SectionLabel>
                <ul className="space-y-2">
                  {shown.map((index) => {
                    const id = chosen[index]!;
                    const run = byId(id);
                    const badge = badgeOf(index);
                    const seed = seedOf(id);
                    return (
                      <li key={LAB_COMPARE_SLOTS[index]} className="space-y-0.5 rounded border border-line/60 bg-panel/40 px-2 py-1.5 text-2xs text-muted">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                          <span className="font-semibold text-fg">{LAB_COMPARE_SLOTS[index]}</span>
                          <button type="button" onClick={() => onOpenRun(id)} className="focusable font-mono text-accent hover:underline">{id.slice(0, 8)}</button>
                          <Link href={`/runs/${id}`} className="text-accent hover:underline">receipt</Link>
                          {badge ? <span className={cn("rounded border px-1.5 py-0.5 font-semibold", TONE[badge.tone])}>{badge.text}</span> : index === 0 && <span>the reference</span>}
                        </div>
                        <p className="break-all font-mono">{run?.packageId ?? recipes[id]?.packageId ?? "…"}{seed ? ` · seed ${seed}` : ""}{run ? ` · ${run.status}` : ""}{deleted[id] !== undefined ? " · deleted permanently" : ""}</p>
                        {run?.prompt && <p className="break-words text-fg/85">{run.prompt}</p>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
