"use client";

import type { LabAdapterHandoff } from "@/lib/lab/lab-adapter-picker";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { buttonClass, optionTone } from "@/components/ui/primitives";
import { Breadcrumbs, HelpTip, ToolNav } from "@/components/ui/workbench";
import {
  LAB_LAST_TAB_STORAGE_KEY,
  LAB_PAGE_BLURB,
  LAB_TAB_GROUPS,
  labTab,
  labTabFromQuery,
  labTabHref,
  type LabTabDefinition,
  type LabTabGroup,
  type LabTabId,
} from "@/lib/lab/lab-tabs";
import type { ModelFactCounts } from "@/lib/rnd/model-facts";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabMasterEncode } from "@/lib/lab/lab-video-presets";
import { LabQueueDrawer } from "@/components/rnd/lab/queue-drawer";
import { LabImageTab } from "@/components/rnd/lab/image-tab";
import { LabRunsTab } from "@/components/rnd/lab/runs-tab";
import type { LabInputView } from "@/components/rnd/lab/run-card";
import { LabEnginesTab } from "@/components/rnd/lab/engines-tab";
import { LabNotebookTab } from "@/components/rnd/lab/notebook-tab";
import { LabImageToVideoTab } from "@/components/rnd/lab/image-to-video-tab";
import { LabTextToVideoTab } from "@/components/rnd/lab/text-to-video-tab";
import { LabCompareTab } from "@/components/rnd/lab/compare-tab";
import { LabLaddersTab } from "@/components/rnd/lab/ladders-tab";
import { LabWordsTab } from "@/components/rnd/lab/words-tab";
import { LabTrainTab } from "@/components/rnd/lab/train/train-tab";
import { LabUpscaleTab } from "@/components/rnd/lab/upscale-tab";
import { LabVideoToVideoTab } from "@/components/rnd/lab/video-to-video-tab";
import { LabPromptTab } from "@/components/rnd/lab/prompt-tab";
import type { LabSourceChoice } from "@/components/rnd/lab/source-picker";
import { LabVisualizeTabLazy } from "@/components/rnd/lab/viz/visualize-lazy";
import { parseVisualizeLink, visualizeHref, type MachineView, type VisualizeLink, type VisualizeMode } from "@/lib/lab/viz/viz-link";
import { labRunsHref, parseRunsLink, type RunsLink } from "@/lib/lab/lab-take-url";
import { EMPTY_TRAIN_LINK, parseTrainLink, trainHref, type TrainLink } from "@/lib/training/train-link";
import { RND_WORKSPACES, type RndResearchWorkspace } from "@/lib/rnd/workspaces";

/**
 * THE R&D LAB, AS TABS (owner 2026-09-26: "the R&D lab needs a complete
 * overhaul, better UI/UX, we need more tabs").
 *
 * The tab lives in `?tab=` so any tab can be linked to, and the last one chosen
 * is remembered in this browser. Remembering is a convenience and nothing
 * more: storage can be blocked or empty (a private window, a thumbnail
 * capture), so every read and write is inside try/catch and the page renders
 * the same without it. A `?tab=` in the URL always wins over the memory.
 *
 * A tab whose build step has not landed renders what it WILL do and no
 * control, so nothing on this page is a button that reaches nothing.
 *
 * COMPARE KEEPS ONE ROW ABOVE ITS PICKERS (review, 2026-09-26: at 1440x900,
 * 425 of the 900 rows were not the stage, and each of four takes was 356x200).
 * On Compare the page crumb and the tab's blurb are not drawn, the queue is a
 * one-line chip in the tab row whose rows open over the page rather than
 * pushing it down, the host label stays only where the row has room for it,
 * and the Lab keeps no bottom padding of its own (the stage reserves the main
 * column's, which clears the radio bar). Every other tab is drawn as before.
 *
 * RUNS IS COMPACT TOO (2026-09-28): its take browser fits its stage to the
 * window as Compare does (rail, grid, inspector, each scrolling itself), so it
 * starts right under the tab row instead of 340 px down. Its search and open
 * take are `?q=` and `?take=` (lib/lab/lab-take-url.ts, never Visualize's
 * keys), held here so a hand-off, a strip's "All N →" (`browse`) or Back keeps
 * them.
 *
 * TRAIN IS COMPACT TOO (the Training Studio, 2026-09-28): its own subject row
 * and status line are held under the tab row, and its Run stop holds a stage
 * as Visualize does. Its address (`?subject=&stop=&run=&step=&cell=`,
 * lib/training/train-link.ts) is held here like the Runs browser's.
 *
 * ONE HEADER FOR EVERY TOOL (owner, 2026-11-11, the workstation overhaul). What Compare earned in 2026-09 every
 * tool now has: two short rows above the work instead of six (at 1920x1080 the work started 343 px down). The first
 * says where you are, "Tools / R&D / [Generation Lab | Forensics Lab] / Text → Video", with the tool's sentence and
 * the Lab's behind its "?" (contextual help, not a paragraph), the host, and the queue as one chip whose rows open
 * over the page. The second is the tools in their groups (lib/lab/lab-tabs.ts LAB_TAB_GROUPS): Create, Runs,
 * Analyze, Research, Tools, each a real link to its own address. Compact (Compare, Runs, Train) now means only that
 * the tool fits its own stage to the window, so the Lab keeps no bottom padding of its own there.
 *
 * A FIRST VISIT IS TOLD WHERE TO START (owner, 2026-11-15: "brand new users are able to easily do everything"). Each
 * tool's purpose, in plain words (LAB_TAB_PURPOSE), is shown under the tool row while its link is hovered or has
 * keyboard focus, and leads its "?" ahead of the tool's own sentence. A browser that has not dismissed it is shown the
 * "New here?" guide under the header: what each group is for and three places to start. "Got it" hides it and is
 * remembered per browser (LAB_GUIDE_STORAGE_KEY, inside try/catch like the last tab); the "New here?" chip in the
 * first row opens it again. It is read after mount, so the server's markup never depends on this browser's memory,
 * and it is not opened by itself over Compare, Runs or Train, whose stage is fitted to the window.
 */

export interface LabShellProps {
  readonly initialTab: LabTabId;
  /** True when `initialTab` came from the URL; the remembered tab is then ignored. */
  readonly fromQuery: boolean;
  readonly hostLabel: string;
  /** The hardware profile's id: on the DGX Spark a hint never asks for a hand restart of ComfyUI (2026-11-23). */
  readonly hostId?: string;
  readonly modelFactCounts: ModelFactCounts;
  /** What each Lab mode may offer on this machine, with the exact package revisions to send back. */
  readonly offers: readonly LabModeOffer[];
  /** What production's clip lanes save with on this server, so the video tools' House stays production. */
  readonly masterEncode?: LabMasterEncode;
  /** A Visualize deep link's take, partner and moment (`?run=`, `&partner=`, `&t=`). */
  readonly visualize?: VisualizeLink;
  /** The Runs browser's search and open take (`?q=`, `&take=`). */
  readonly runs?: RunsLink;
  /** The Train tab's subject, stop, run, step and cell (`?subject=&stop=&run=&step=&cell=`). */
  readonly train?: TrainLink;
  /** Switched-on research pages the R&D choice links after the siblings (the research seam's; none in a public installation). */
  readonly research?: readonly RndResearchWorkspace[];
}

/**
 * WHAT EACH TOOL IS FOR, in the words of someone who has never opened it. The tool's own sentence (`blurb` in
 * lib/lab/lab-tabs.ts) stays its exact, technical help behind the "?"; this is the line before it.
 */
export const LAB_TAB_PURPOSE: Readonly<Record<LabTabId, string>> = Object.freeze({
  i2v: "Animate a picture. Give it a start picture and say what should happen.",
  t2v: "Write a shot in words and get a clip. No picture needed.",
  v2v: "Run an effect over a clip you already have, such as deblur, colorize or day to night, retake one stretch of it, or extend it past its last frame.",
  image: "Make a picture from words, or edit one to three pictures you give it.",
  prompt: "Turn a picture or a clip into words, or tidy your own, for another tool's prompt box.",
  runs: "Everything you have made, each with the exact recipe that made it. Reuse, compare or upscale from here.",
  visualize: "Open one finished take to see how it was made, step by step. Changes nothing.",
  compare: "Play two to four takes side by side and say which is better.",
  train: "Teach the Lab a character from pictures and clips of them, then call them by a word in Text → Video.",
  ladders: "Remake one take with one thing changed a few ways, to see what that one change does.",
  words: "See which of your words the model is known to draw as something you did not ask for, and why.",
  notebook: "Findings from earlier experiments, and reference cards.",
  upscale: "Make a bigger copy of a clip or a picture, written as a new file beside it.",
  engines: "The models the Lab draws with, what each is good at and which tool uses it.",
});

/** Where a dismissed "New here?" guide is remembered, per browser. A convenience, never state. */
export const LAB_GUIDE_STORAGE_KEY = "zb.rnd.lab.guide";

/** True when this browser dismissed the guide; false when it has not, or its storage cannot be read (it is shown). */
function readGuideDismissed(): boolean {
  try {
    return globalThis.localStorage?.getItem(LAB_GUIDE_STORAGE_KEY) === "dismissed";
  } catch {
    return false;
  }
}

function rememberGuideDismissed(): void {
  try {
    globalThis.localStorage?.setItem(LAB_GUIDE_STORAGE_KEY, "dismissed");
  } catch {
    /* A blocked store only costs the memory: the guide is closed for this visit and shown again on the next. */
  }
}

/** The three places a first visit can start, in the order the guide names them. */
const GUIDE_STARTS: readonly { readonly tab: LabTabId; readonly verb: string; readonly before?: string }[] = Object.freeze([
  { tab: "image", verb: "Make a picture" },
  { tab: "i2v", verb: "Animate a picture", before: "then" },
  { tab: "t2v", verb: "Write a shot", before: "or" },
]);

function readRememberedTab(): LabTabId | null {
  try {
    return labTabFromQuery(globalThis.localStorage?.getItem(LAB_LAST_TAB_STORAGE_KEY));
  } catch {
    return null;
  }
}

function rememberTab(tab: LabTabId): void {
  try {
    globalThis.localStorage?.setItem(LAB_LAST_TAB_STORAGE_KEY, tab);
  } catch {
    /* A blocked store only costs the convenience; the URL still carries the tab. */
  }
}

export function LabShell({ initialTab, fromQuery, hostLabel, hostId, modelFactCounts, offers, masterEncode = "codec-default", visualize, runs, train, research = [] }: LabShellProps) {
  const router = useRouter();
  const [tab, setTab] = useState<LabTabId>(initialTab);
  /*
   * Hand-offs between tabs: a Run opened from a tool, a picture sent from Runs
   * to the Image wells or to Image → Video's start well, and a pair sent to
   * Compare.
   */
  /* The Runs browser's search and open take: `?q=` and `?take=`, kept across tabs. */
  const [runsQuery, setRunsQuery] = useState<string>(runs?.q ?? "");
  const [runsTake, setRunsTake] = useState<string | null>(runs?.take ?? null);
  /*
   * The Train tab's address (`?tab=train&subject=&stop=&run=&step=&cell=`). A step or a cell changes as the
   * artist flips the strip, so it is written with history.replaceState rather than a router navigation (which
   * would render the page on the server again for every column).
   */
  const [trainLink, setTrainLink] = useState<TrainLink>(train ?? EMPTY_TRAIN_LINK);
  const changeTrainLink = useCallback((next: TrainLink) => {
    setTrainLink(next);
    try {
      globalThis.window?.history.replaceState(globalThis.window.history.state, "", trainHref(next));
    } catch {
      /* The address is a convenience; the tab's state is the React state. */
    }
  }, []);
  const [handoff, setHandoff] = useState<LabInputView[]>([]);
  const consumeHandoff = useCallback(() => setHandoff([]), []);
  /* [start, end?]: a second entry is the end picture, and null there clears an end left from an earlier draft. */
  const [videoHandoff, setVideoHandoff] = useState<(LabInputView | null)[]>([]);
  const consumeVideoHandoff = useCallback(() => setVideoHandoff([]), []);
  const [compareRuns, setCompareRuns] = useState<readonly string[]>([]);
  const offerFor = (mode: LabModeOffer["mode"]) => offers.find((offer) => offer.mode === mode);
  const imageOffer = offerFor("image");
  const i2vOffer = offerFor("i2v");
  const t2vOffer = offerFor("t2v");
  const v2vOffer = offerFor("v2v");
  const retakeOffer = offerFor("retake");
  const extendOffer = offerFor("extend");
  /*
   * The Prompt tab's answer, put into another tab's box for the artist to edit
   * (never bound), and a Lab clip sent from Runs to Upscale or Video -> Video.
   */
  const [imagePrompt, setImagePrompt] = useState<string | null>(null);
  const [i2vPrompt, setI2vPrompt] = useState<string | null>(null);
  const [t2vPrompt, setT2vPrompt] = useState<string | null>(null);
  /* A seed handed to Text → Video with its words (Train's Before column): put in its Seed box, never rendered from there. */
  const [t2vSeed, setT2vSeed] = useState<number | null>(null);
  const [t2vAdapter, setT2vAdapter] = useState<LabAdapterHandoff | null>(null);
  const [videoPrompt, setVideoPrompt] = useState<string | null>(null);
  const [upscaleSource, setUpscaleSource] = useState<LabSourceChoice | null>(null);
  const [videoSource, setVideoSource] = useState<LabSourceChoice | null>(null);
  /* A Lab clip sent from Runs to retake a stretch of: opens Video → Video on its Retake pane. */
  const [retakeSource, setRetakeSource] = useState<LabSourceChoice | null>(null);
  /* A Lab clip sent from Runs to extend: opens Video → Video on its Extend pane. */
  const [extendSource, setExtendSource] = useState<LabSourceChoice | null>(null);
  const consumeImagePrompt = useCallback(() => setImagePrompt(null), []);
  const consumeI2vPrompt = useCallback(() => setI2vPrompt(null), []);
  const consumeT2vPrompt = useCallback(() => setT2vPrompt(null), []);
  const consumeT2vSeed = useCallback(() => setT2vSeed(null), []);
  const consumeT2vAdapter = useCallback(() => setT2vAdapter(null), []);
  const consumeVideoPrompt = useCallback(() => setVideoPrompt(null), []);
  const consumeUpscaleSource = useCallback(() => setUpscaleSource(null), []);
  const consumeVideoSource = useCallback(() => setVideoSource(null), []);
  const consumeRetakeSource = useCallback(() => setRetakeSource(null), []);
  const consumeExtendSource = useCallback(() => setExtendSource(null), []);

  /* The tab an address with no ?tab= shows: the one opened on arrival. */
  const arrivalTab = useRef<LabTabId>(initialTab);
  useEffect(() => {
    if (fromQuery) return;
    const remembered = readRememberedTab();
    if (remembered && remembered !== initialTab) {
      setTab(remembered);
      arrivalTab.current = remembered;
    }
    // Once, on arrival: a later tab choice is the artist's, not the memory's.
  }, []);

  /*
   * The "New here?" guide: null until this browser's memory is read after mount (the server cannot know it), then
   * whether it was dismissed. `guideAsked` is the chip pressed this visit, which opens it on any tool.
   */
  const [guideDismissed, setGuideDismissed] = useState<boolean | null>(null);
  const [guideAsked, setGuideAsked] = useState(false);
  useEffect(() => {
    setGuideDismissed(readGuideDismissed());
  }, []);
  const dismissGuide = () => {
    setGuideDismissed(true);
    setGuideAsked(false);
    rememberGuideDismissed();
  };

  /*
   * BACK AND FORWARD SHOW THE TAB THE ADDRESS NAMES (review, 2026-09-28). A strip's "All N … takes →" pushes a
   * history entry, and so do a search committed and a take opened on Runs; this shell's tab followed none of
   * them, so Back left Runs on screen under /rnd?tab=i2v, and a reload then jumped. On popstate the tab, and
   * the Runs search and open take, are read back from the address. (The browser, while Runs is mounted, reads
   * its own `q` and `take` too; both read the same address.)
   */
  useEffect(() => {
    const view = globalThis.window;
    if (!view?.addEventListener) return;
    const back = () => {
      const params = Object.fromEntries(new URLSearchParams(view.location.search));
      const next = labTabFromQuery(params.tab) ?? arrivalTab.current;
      setTab(next);
      if (next === "runs") {
        const link = parseRunsLink(params);
        setRunsQuery(link.q ?? "");
        setRunsTake(link.take);
      }
      if (next === "train") setTrainLink(parseTrainLink(params));
      if (next === "visualize") {
        const link = parseVisualizeLink(params);
        if (link.runId) setVisualizeRun(link.runId);
        setVisualizeMode(link.mode ?? "take");
        if (link.projectId) setVisualizeProject(link.projectId);
        if (link.mode === "machine") {
          setMachineView(link.machineView ?? "deaths");
          setPoolWindow(link.poolWindow ?? null);
        }
      }
    };
    view.addEventListener("popstate", back);
    return () => view.removeEventListener("popstate", back);
  }, []);

  /* The take Visualize opens: from its deep link, or handed over from Runs. */
  const [visualizeRun, setVisualizeRun] = useState<string | null>(visualize?.runId ?? null);
  /* Film mode (Visualize v2): the whole film on its song, from `?project=` or `?mode=film`; Machine mode from `?mode=machine`. */
  const [visualizeMode, setVisualizeMode] = useState<VisualizeMode>(visualize?.mode ?? "take");
  const [visualizeProject, setVisualizeProject] = useState<string | null>(visualize?.projectId ?? null);
  /* Machine mode's view (the deaths, or the Pool) and the Pool's window, from `&view=pool&window=`. */
  const [machineView, setMachineView] = useState<MachineView>(visualize?.machineView ?? "deaths");
  const [poolWindow, setPoolWindow] = useState<string | null>(visualize?.poolWindow ?? null);
  const visualizeHrefFor = (mode: VisualizeMode, machine: { view: MachineView; window: string | null } = { view: machineView, window: poolWindow }) => (mode === "film"
    ? visualizeHref({ mode: "film", projectId: visualizeProject })
    : mode === "machine"
      ? visualizeHref({ mode: "machine", machineView: machine.view, poolWindow: machine.window })
      : visualizeRun ? visualizeHref({ runId: visualizeRun }) : labTabHref("visualize"));
  const visualizeLinkNow = () => visualizeHrefFor(visualizeMode);
  const hrefOf = (next: LabTabId, runsLink = { q: runsQuery, take: runsTake }) => (next === "visualize" ? visualizeLinkNow() : next === "runs" ? labRunsHref(runsLink) : next === "train" ? trainHref(trainLink) : labTabHref(next));
  const choose = (next: LabTabId) => {
    setTab(next);
    rememberTab(next);
    router.replace(hrefOf(next), { scroll: false });
  };
  const openVisualize = (runId: string) => {
    setVisualizeRun(runId);
    setVisualizeMode("take");
    setTab("visualize");
    rememberTab("visualize");
    router.replace(visualizeHref({ runId }), { scroll: false });
  };
  const switchVisualizeMode = (mode: VisualizeMode) => {
    setVisualizeMode(mode);
    router.replace(visualizeHrefFor(mode), { scroll: false });
  };
  const switchMachine = (view: MachineView, window: string | null) => {
    setMachineView(view);
    setPoolWindow(window);
    router.replace(visualizeHrefFor("machine", { view, window }), { scroll: false });
  };
  const openFilm = (projectId: string) => {
    setVisualizeProject(projectId);
    setVisualizeMode("film");
    router.replace(visualizeHref({ mode: "film", projectId }), { scroll: false });
  };
  /*
   * "Open in Runs" opens the take in the whole Lab, not in whatever Runs last searched (review, 2026-09-28: a
   * Prism i2v take opened beside 2,483 klein stills under pkg:klein, and ‹ › silently did nothing). The browser
   * then finds it in its day and brings it into view.
   */
  const openRun = (runId: string) => {
    setRunsQuery("");
    setRunsTake(runId);
    setTab("runs");
    rememberTab("runs");
    router.replace(labRunsHref({ q: "", take: runId }), { scroll: false });
  };
  /* A strip's "All N … takes →": Runs, searching for exactly that, as a new history entry. */
  const browse = (q: string) => {
    setRunsQuery(q);
    setRunsTake(null);
    setTab("runs");
    rememberTab("runs");
    router.push(labRunsHref({ q }), { scroll: false });
  };
  const sendToVideo = (input: LabInputView) => { setVideoHandoff([input]); choose("i2v"); };
  /* A finished Image → Video or Text → Video take becomes Video → Video's clip (its stage's "Use in Video → Video"). */
  const sendClipToV2v = (choice: LabSourceChoice) => { setVideoSource(choice); choose("v2v"); };
  const compare = (a: string | null, b: string) => { setCompareRuns(a ? [a, b] : [b]); choose("compare"); };
  const compareMany = (runIds: readonly string[]) => { setCompareRuns(runIds.slice(0, 4)); choose("compare"); };
  /* Finished takes handed to Ladders as the bases of a new ladder (one from a result, up to four from Runs). */
  const [ladderBase, setLadderBase] = useState<readonly string[]>([]);
  const consumeLadderBase = useCallback(() => setLadderBase([]), []);
  const ladderMany = (runIds: readonly string[]) => { setLadderBase(runIds.slice(0, 4)); choose("ladders"); };
  const ladder = (runId: string) => ladderMany([runId]);

  const current = labTab(tab);
  /* Compare, Runs and Train fit their stage to the window (Train holds its subject row and status line under it). */
  const compact = tab === "compare" || tab === "runs" || tab === "train";
  /* Shown when asked for, or by itself to a browser that has not dismissed it, on a tool whose stage is not fitted. */
  const guideOpen = guideAsked || (guideDismissed === false && !compact);
  const tools = LAB_TAB_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    items: group.tabs.map((id) => {
      const entry = labTab(id);
      return { id, href: hrefOf(id), title: entry.blurb, description: `${entry.label}: ${LAB_TAB_PURPOSE[id]}`, label: <>{entry.label}{entry.status === "coming" && <span className="ml-1.5 text-3xs font-medium uppercase tracking-wider text-muted/70">soon</span>}</> };
    }),
  }));
  /* The R&D workspaces are siblings: the crumb at that level is the choice between them, drawn from the one shared list (lib/rnd/workspaces.ts). */
  const workspaces = (
    <span role="group" aria-label="R&D workspaces" className="inline-flex flex-wrap items-center gap-0.5 rounded-md border border-line bg-bg/50 p-0.5">
      {RND_WORKSPACES.map((workspace) => workspace.id === "generation"
        ? <span key={workspace.href} aria-current="true" className={cn("rounded px-2 py-0.5 text-meta font-semibold", optionTone(true))}>{workspace.label}</span>
        : <Link key={workspace.href} href={workspace.href} className={cn("focusable rounded px-2 py-0.5 text-meta font-semibold", optionTone(false))}>{workspace.label}</Link>)}
      {research.map((workspace) => <Link key={workspace.href} href={workspace.href} data-research=""
        className={cn("focusable rounded border border-dashed border-line px-2 py-0.5 text-meta font-semibold", optionTone(false))}>{workspace.label}</Link>)}
    </span>
  );

  return (
    /*
      No side padding of its own: the Lab's tools start at the app column's edge. Holding Visualize's stage (a column
      as tall as the header leaves down to --page-end), it ends at the main column's own padding: with its 2rem more
      under the grid, the held column was pushed up under the header at the scroll's end.
    */
    <div data-lab-shell={compact ? "compact" : undefined} className={cn("w-full min-w-0 space-y-3", compact ? "pb-0" : "pb-8 stage-fit:has-[[data-stage-column]]:pb-0")}>
      <header data-lab-header className="space-y-2">
        {/* The row is the queue chip's positioned parent: its rows open under the row, right-aligned, over the page. */}
        <div className="relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <Breadcrumbs className="min-w-0 flex-auto" items={[{ label: "Tools" }, { label: "R&D" }, { label: "Generation Lab", node: workspaces }, { label: current.label }]}>
            <HelpTip label={current.label}>
              <span className="block text-fg">{LAB_TAB_PURPOSE[tab]}</span>
              <span className="mt-1.5 block"><span className="font-semibold text-fg">{current.label}</span>: {current.blurb}.</span>
              <span className="mt-1.5 block text-muted">Generation Lab: {LAB_PAGE_BLURB}.</span>
            </HelpTip>
          </Breadcrumbs>
          <button type="button" aria-expanded={guideOpen} aria-controls={guideOpen ? "lab-guide" : undefined} onClick={() => (guideOpen ? dismissGuide() : setGuideAsked(true))} className={cn("focusable shrink-0 rounded-full border px-2.5 py-0.5 text-meta font-semibold transition-colors", guideOpen ? "border-accent/50 bg-accent/10 text-accent" : "border-line text-muted hover:border-line-strong hover:text-fg")}>New here?</button>
          <span className="hidden shrink-0 text-meta text-muted lg:inline">running on <span className="text-fg">{hostLabel}</span></span>
          <LabQueueDrawer compact />
        </div>
        <ToolNav label="Generation Lab tools" groups={tools} value={tab} onChange={choose} />
      </header>

      {guideOpen && <LabGuide onStart={choose} onDismiss={dismissGuide} />}

      <section aria-label={current.label} data-lab-tool={tab} className="min-w-0">
        {current.status === "coming" ? (
          <LabComingPanel tab={current} />
        ) : tab === "i2v" && i2vOffer ? (
          <LabImageToVideoTab
            offer={i2vOffer}
            offers={offers}
            masterEncode={masterEncode}
            handoff={videoHandoff}
            onHandoffConsumed={consumeVideoHandoff}
            promptHandoff={i2vPrompt}
            onPromptHandoffConsumed={consumeI2vPrompt}
            onOpenRun={openRun}
            onCompare={compare}
            onLadder={ladder}
            onBrowse={browse}
            onSendClip={sendClipToV2v}
          />
        ) : tab === "t2v" && t2vOffer ? (
          <LabTextToVideoTab offer={t2vOffer} offers={offers} masterEncode={masterEncode} promptHandoff={t2vPrompt} onPromptHandoffConsumed={consumeT2vPrompt} seedHandoff={t2vSeed} onSeedHandoffConsumed={consumeT2vSeed} adapterHandoff={t2vAdapter} onAdapterHandoffConsumed={consumeT2vAdapter} onOpenRun={openRun} onCompare={compare} onLadder={ladder} onBrowse={browse} onSendClip={sendClipToV2v} />
        ) : tab === "image" && imageOffer ? (
          <LabImageTab
            offer={imageOffer}
            handoff={handoff}
            onHandoffConsumed={consumeHandoff}
            promptHandoff={imagePrompt}
            onPromptHandoffConsumed={consumeImagePrompt}
            onOpenRun={openRun}
            onSendToVideo={sendToVideo}
            onBrowse={browse}
          />
        ) : tab === "v2v" && v2vOffer ? (
          <LabVideoToVideoTab
            offer={v2vOffer}
            promptHandoff={videoPrompt}
            onPromptHandoffConsumed={consumeVideoPrompt}
            sourceHandoff={videoSource}
            onSourceHandoffConsumed={consumeVideoSource}
            retakeOffer={retakeOffer}
            offers={offers}
            retakeHandoff={retakeSource}
            onRetakeHandoffConsumed={consumeRetakeSource}
            extendOffer={extendOffer}
            extendHandoff={extendSource}
            onExtendHandoffConsumed={consumeExtendSource}
            onOpenRun={openRun}
            onCompare={compare}
            onLadder={ladder}
            onBrowse={browse}
          />
        ) : tab === "upscale" ? (
          <LabUpscaleTab sourceHandoff={upscaleSource} onSourceHandoffConsumed={consumeUpscaleSource} />
        ) : tab === "prompt" ? (
          <LabPromptTab
            onUseInImage={(text) => { setImagePrompt(text); choose("image"); }}
            onUseInImageToVideo={(text) => { setI2vPrompt(text); choose("i2v"); }}
            onUseInTextToVideo={(text) => { setT2vPrompt(text); choose("t2v"); }}
            onUseInVideo={(text) => { setVideoPrompt(text); choose("v2v"); }}
          />
        ) : tab === "runs" ? (
          <LabRunsTab
            query={runsQuery}
            onQueryChange={(q) => setRunsQuery(q)}
            take={runsTake}
            onTakeChange={(runId) => setRunsTake(runId)}
            onUseAsInput={(input) => { setHandoff((current) => [...current, input]); choose("image"); }}
            onSendToVideo={sendToVideo}
            onCompare={compare}
            onCompareMany={compareMany}
            onLadderMany={ladderMany}
            onSendClip={(tool, choice) => {
              if (tool === "upscale") { setUpscaleSource(choice); choose("upscale"); } else if (tool === "retake") { setRetakeSource(choice); choose("v2v"); } else if (tool === "extend") { setExtendSource(choice); choose("v2v"); } else { setVideoSource(choice); choose("v2v"); }
            }}
            onVisualize={openVisualize}
          />
        ) : tab === "visualize" ? (
          <LabVisualizeTabLazy
            key={visualizeRun ?? "choose"}
            initialRunId={visualizeRun}
            initialMoment={visualizeRun && visualizeRun === visualize?.runId ? visualize.moment : null}
            initialPrism={visualizeRun && visualizeRun === visualize?.runId ? visualize.prism ?? null : null}
            partnerId={visualizeRun && visualizeRun === visualize?.runId ? visualize.partnerId : null}
            onRunChange={openVisualize}
            onOpenRun={openRun}
            mode={visualizeMode}
            projectId={visualizeProject}
            onModeChange={switchVisualizeMode}
            onProjectChange={openFilm}
            machineView={machineView}
            poolWindow={poolWindow}
            onMachineChange={switchMachine}
          />
        ) : tab === "compare" ? (
          <LabCompareTab initialRuns={compareRuns} onOpenRun={openRun} />
        ) : tab === "ladders" ? (
          <LabLaddersTab offers={offers} baseRunIds={ladderBase} onBaseConsumed={consumeLadderBase} onOpenRun={openRun} onCompare={compareMany} onBrowse={browse} sparkGuardian={hostId === "dgx-spark"} />
        ) : tab === "words" ? (
          <LabWordsTab />
        ) : tab === "train" ? (
          <LabTrainTab link={trainLink} onLinkChange={changeTrainLink} videoOffer={i2vOffer ?? null} takeOffer={t2vOffer ?? null} masterEncode={masterEncode} onOpenTool={(next, handoff) => { if (next === "compare" && handoff && "runIds" in handoff) { compareMany(handoff.runIds); return; } if (next === "t2v" && handoff) { if ("seed" in handoff) { setT2vPrompt(handoff.prompt); setT2vSeed(handoff.seed); } if ("adapterSha256" in handoff) setT2vAdapter(handoff); } else if (next === "i2v" && handoff && "prompt" in handoff) { setI2vPrompt(handoff.prompt); if ("picture" in handoff && handoff.picture) setVideoHandoff([handoff.picture, handoff.endPicture ?? null]); } else if (next === "image" && handoff && "prompt" in handoff) setImagePrompt(handoff.prompt); choose(next); }} />
        ) : tab === "engines" ? (
          <LabEnginesTab />
        ) : tab === "notebook" ? (
          <LabNotebookTab modelFactCounts={modelFactCounts} />
        ) : (
          <LabComingPanel tab={current} />
        )}
      </section>
    </div>
  );
}

/** What each group of tools is for, one clause each, in the tool row's order. */
const GUIDE_GROUPS: Readonly<Record<LabTabGroup["id"], string>> = Object.freeze({
  create: "makes something new. Prompt turns a picture or a clip into words; Video → Video changes a clip you have.",
  runs: "holds everything you made, each with the recipe that made it: open one to reuse it, compare it or upscale it.",
  analyze: "opens a finished take up (Visualize) or plays takes side by side (Compare).",
  research: "is for longer experiments: Train teaches the Lab a character, Ladders tries one change several ways, Words shows which of your words get drawn, Notebook keeps findings.",
  tools: "finish a take and read the machine: Upscale makes a bigger copy, Engines shows what is installed and what each is for.",
});

/**
 * "NEW HERE?": what each group is for and where to start, in a few lines, until this browser says "Got it". The three
 * starts are tool switches like the tool row's (no request); everything else is words.
 */
/*
 * One line (2026-12-10: the guide's full width of words pushed every tool's workbench down by a third of a small screen):
 * what the Lab is and the three places to start, with what each group is for one press away. Got it hides it all.
 */
function LabGuide({ onStart, onDismiss }: { onStart: (tab: LabTabId) => void; onDismiss: () => void }) {
  const [more, setMore] = useState(false);
  return (
    <section id="lab-guide" aria-label="New here?" data-lab-guide="" className="rounded-lg border border-accent/30 bg-accent/[0.04] px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="text-meta leading-relaxed text-fg/90">
            <span className="font-semibold text-fg">New here?</span> The Lab is for trying things out: what you give it goes in exactly as it is, and every result keeps its recipe. Start:
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {GUIDE_STARTS.map((start) => (
              <span key={start.tab} className="inline-flex items-center gap-1.5">
                {start.before && <span className="text-2xs text-muted">{start.before}</span>}
                <button type="button" onClick={() => onStart(start.tab)} className="focusable rounded-md border border-accent/40 bg-panel-2 px-2.5 py-1 text-meta font-semibold text-fg hover:border-accent/70 hover:bg-accent/10">
                  {start.verb} <span className="font-normal text-muted">in {labTab(start.tab).label}</span>
                </button>
              </span>
            ))}
          </div>
          <button type="button" aria-expanded={more} aria-controls="lab-guide-groups" onClick={() => setMore((open) => !open)} className="focusable rounded px-1.5 py-0.5 text-2xs text-accent hover:underline">
            {more ? "Less" : "What is each group for?"}
          </button>
          </div>
          <div id="lab-guide-groups" hidden={!more} className="space-y-1">
          <dl className="grid gap-x-5 gap-y-1 text-2xs leading-relaxed text-muted sm:grid-cols-2 2xl:grid-cols-3">
            {LAB_TAB_GROUPS.map((group) => (
              <div key={group.id}>
                <dt className="inline font-semibold text-fg/90">{group.label}</dt> <dd className="inline">{GUIDE_GROUPS[group.id]}</dd>
              </div>
            ))}
          </dl>
          <p className="text-2xs text-muted">Point at a tool in the row above, or move to it with Tab, to see what it is for; the ? beside a tool&apos;s name says more.</p>
          </div>
        </div>
        <button type="button" onClick={onDismiss} className={buttonClass("subtle", "xs")}>Got it</button>
      </div>
    </section>
  );
}

/**
 * What a tab will do, and nothing to press. Deliberately no disabled
 * look-alike controls either: a greyed-out Render button reads as "broken",
 * and it would still be a control the registry has to call DEAD.
 */
export function LabComingPanel({ tab }: { tab: LabTabDefinition }) {
  return (
    <section className="rounded-lg border border-dashed border-line bg-panel/40 px-4 py-6">
      <p className="text-2xs font-semibold uppercase tracking-[0.14em] text-warm">
        Coming in this build{tab.buildStep ? ` · step ${tab.buildStep}` : ""}
      </p>
      <h2 className="mt-1 text-sm font-semibold text-fg">{tab.label}</h2>
      <p className="mt-2 max-w-3xl text-xs leading-relaxed text-fg/85">
        {tab.willDo ?? tab.blurb}
      </p>
      <p className="mt-3 text-meta text-muted">
        Nothing here can be pressed yet, on purpose: a control that reaches nothing is how the old Bench lost two of its five axes.
      </p>
    </section>
  );
}
