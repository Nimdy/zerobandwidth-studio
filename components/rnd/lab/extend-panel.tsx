"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  LAB_EXTEND_MIN_SECONDS,
  LAB_EXTEND_SAMPLERS,
  LAB_EXTEND_STEPS,
  labExtendFrames,
  labExtendLargestContext,
  labExtendPlanWords,
  labExtendRunRequest,
  planLabExtend,
} from "@/lib/lab/lab-extend";
import { labRetakeSecondsWords } from "@/lib/lab/lab-retake";
import type { LabExtendPlanRead } from "@/lib/lab/lab-extend-server";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabRunListing } from "@/lib/lab/lab-store";
import { isLabTerminal, labMediaUrl, randomLabSeed, sha256HexOfText, utf8ByteLength } from "@/lib/lab/lab-view";
import { LabSourcePicker } from "@/components/rnd/lab/source-picker";
import { labSourceKindWords, useLabSharedSource, type LabSharedSource, type LabSourceChoice } from "@/components/rnd/lab/use-lab-source";
import { LabAdvancedArea } from "@/components/rnd/lab/slot-control";
import { LabVideoResult } from "@/components/rnd/lab/video-result";
import { LabRunInspector } from "@/components/rnd/lab/run-inspector";
import { LabRunRailTile, LabTakesRail, LabWorkbench, labRunRailItem, useLabNow, useLabRailTab } from "@/components/rnd/lab/lab-workbench";
import type { LabRunIntent } from "@/components/rnd/lab/change-one-thing";
import { useRolledSeed } from "@/components/rnd/lab/use-rolled-seed";
import { SECTION_LABEL, SectionLabel, Select, buttonClass } from "@/components/ui/primitives";
import { EmptyState, HelpTip, Notice, WorkbenchPanel } from "@/components/ui/workbench";

/**
 * EXTEND A CLIP (2026-11-20, the R&D Lab's half of Lightricks' Extend): new
 * seconds of pictures and sound after a clip's last frame, continuing it; the
 * clip itself comes first in the file, as it was.
 *
 * The clip is an upload or a Lab take, put in the Lab's input store by its
 * SHA-256 (a take through the existing "use as input" copy, POST /api/lab/inputs
 * { fromRunId }), which is all the Run carries. The plan route (POST
 * /api/lab/extend/plan, a read) counts the clip's frames and rate from the file
 * and gives the places the two handles may sit: the seconds added in
 * multiples of 8 frames, the context read in 8n+1 frames, because that is how
 * LTX's latent grid falls (lib/lab/lab-extend.ts). The context starts at "as
 * much as fits", the hosted API's own default, and follows the seconds added
 * until the artist moves it; it is always sent as a value. The plan line under
 * the handles is `planLabExtend`, the same function the Lab's door asks, so
 * what it says is what is admitted and what the graph computes.
 *
 * Render is the ordinary POST /api/lab/runs with mode "extend": the closed Lab
 * intent built by `labExtendRunRequest`, the words as typed, the two choices
 * as slot values the receipt records. The take plays in the Selected Run with
 * its Executed Recipe beside it, as on Retake, and Load into Draft puts an
 * extension's recipe back in this form. Lab only: the editor's Extend is wired
 * later, on the owner's word.
 */

const ADVANCED_STORAGE_KEY = "zb.rnd.lab.extend.advanced";

function readAdvancedOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(ADVANCED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberAdvancedOpen(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(ADVANCED_STORAGE_KEY, open ? "1" : "0");
  } catch {
    /* only a convenience: a private window starts closed */
  }
}

const NEEDS_CLIP = "Choose the clip: Extend carries a clip you already have on past its last frame.";
const NEEDS_WORDS = "Type what should happen in the new seconds: the Lab binds exactly what you type.";
/** Where the seconds-added handle starts: the hosted API's own example asks for 5 s. */
const STARTING_SECONDS = 5;

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/50 text-2xs text-accent">{n}</span>
      {children}
    </div>
  );
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

function tookWords(seconds: number): string {
  return seconds < 90 ? `${Math.round(seconds)} s` : `about ${Math.round(seconds / 60)} min`;
}

/** The draft as it stood, for Undo after a recipe is loaded into it. */
interface ExtendDraft {
  readonly source: LabSourceChoice | null;
  readonly clipSha: string | null;
  readonly extendSeconds: number | null;
  readonly contextSeconds: number | null;
  readonly contextAuto: boolean;
  readonly prompt: string;
  readonly sampler: string | null;
  readonly saveCrf: number | null;
  readonly bitDepth: number | null;
  readonly seed: number | null;
}

export function LabExtendPanel({
  offer,
  offers,
  sourceHandoff = null,
  onSourceHandoffConsumed,
  onOpenRun,
  onCompare,
  onLadder,
  onBrowse,
  active = true,
  sharedSource = null,
  onSourceChosen,
}: {
  offer: LabModeOffer;
  offers: readonly LabModeOffer[];
  /** A clip handed over (a Lab take from Runs): put in step 1; never rendered from there. */
  sourceHandoff?: LabSourceChoice | null;
  onSourceHandoffConsumed?: () => void;
  onOpenRun?: (runId: string) => void;
  onCompare?: (a: string, b: string) => void;
  onLadder?: (runId: string) => void;
  onBrowse?: (q: string) => void;
  /** This pane is the one on screen (Video → Video keeps all three mounted, so a draft survives a switch). */
  active?: boolean;
  /** The clip last chosen in any Video → Video pane; taken when this pane is on screen. */
  sharedSource?: LabSharedSource | null;
  /** A clip the artist chose here, for the other panes. */
  onSourceChosen?: (choice: LabSourceChoice) => void;
}) {
  const engine = offer.engines[0] ?? null;
  const target = engine?.packages[1] ?? null;
  const houseOf = (id: string) => target?.slots.find((slot) => slot.id === id)?.house ?? null;

  const [source, setSource] = useState<LabSourceChoice | null>(null);
  const [clipSha, setClipSha] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [read, setRead] = useState<LabExtendPlanRead | null>(null);
  const [clipReadError, setClipReadError] = useState<string | null>(null);
  /* The two choices as seconds, on the grid the plan read gives. A loaded recipe sets these exactly. */
  const [extendSeconds, setExtendSeconds] = useState<number | null>(null);
  const [contextSeconds, setContextSeconds] = useState<number | null>(null);
  /* The context follows the seconds added ("as much as fits") until the artist moves it. */
  const [contextAuto, setContextAuto] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [promptSha, setPromptSha] = useState<string | null>(null);
  const [sampler, setSampler] = useState<string | null>(null);
  const [saveCrf, setSaveCrf] = useState<number | null>(null);
  const [bitDepth, setBitDepth] = useState<number | null>(null);
  const [seed, setSeed] = useRolledSeed(() => randomLabSeed());
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useEffect(() => { setAdvancedOpen(readAdvancedOpen()); }, []);
  const toggleAdvanced = () => {
    const next = !advancedOpen;
    setAdvancedOpen(next);
    rememberAdvancedOpen(next);
  };
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<LabRunListing[]>([]);
  const [resultsTotal, setResultsTotal] = useState<number | null>(null);
  const [session, setSession] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [focusRun, setFocusRun] = useState<LabRunListing | null>(null);
  const [railTab, setRailTab] = useLabRailTab();
  const now = useLabNow(results);
  /* A loaded recipe's choices survive the clip's read; a newly chosen clip starts from the defaults. */
  const keepChoices = useRef(false);

  const samplerValue = sampler ?? String(houseOf("sampler") ?? LAB_EXTEND_SAMPLERS[0].id);
  const saveCrfValue = saveCrf ?? Number(houseOf("saveCrf") ?? 23);
  const bitDepthValue = bitDepth ?? Number(houseOf("bitDepth") ?? 8);

  /* The artist's choice of clip (the well, a handoff, "Use as the clip"): this draft's, and the other panes'. */
  const choose = (choice: LabSourceChoice | null) => {
    keepChoices.current = false;
    setSource(choice);
    clearShareNote();
    if (choice) onSourceChosen?.(choice);
  };
  const [shareNote, clearShareNote] = useLabSharedSource({
    shared: sharedSource, active, self: "extend", current: source,
    accepts: (choice) => choice.descriptor.kind === "upload" || choice.descriptor.kind === "lab-run",
    apply: (choice) => { keepChoices.current = false; setSource(choice); },
    refusal: (choice) => `The clip chosen in another pane is ${labSourceKindWords(choice)}; Extend takes an uploaded clip or a Lab take, so this draft keeps its own.`,
  });

  /* A clip handed over from Runs lands in step 1, for the artist to choose how much to add. */
  useEffect(() => {
    if (!sourceHandoff) return;
    choose(sourceHandoff);
    onSourceHandoffConsumed?.();
  }, [sourceHandoff, onSourceHandoffConsumed]);

  useEffect(() => {
    let cancelled = false;
    void sha256HexOfText(prompt).then((digest) => { if (!cancelled) setPromptSha(digest); });
    return () => { cancelled = true; };
  }, [prompt]);

  /*
   * THE CLIP, BY ITS DIGEST. An upload is already in the store; a Lab take is copied in through the "use as input"
   * path, checked there against its receipt. A shot's clip or an export is not offered here (the editor's Extend will
   * reach those); nothing else is read.
   */
  useEffect(() => {
    let cancelled = false;
    setSourceError(null);
    if (!source) { setClipSha(null); return; }
    const descriptor = source.descriptor;
    if (descriptor.kind === "upload") { setClipSha(descriptor.sha256); return; }
    if (descriptor.kind !== "lab-run") {
      setClipSha(null);
      setSourceError("Extend takes an uploaded clip or a Lab take.");
      return;
    }
    setResolving(true);
    void (async () => {
      try {
        const response = await fetch("/api/lab/inputs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromRunId: descriptor.runId }) });
        if (!response.ok) throw new Error(await readError(response));
        const body = (await response.json()) as { input: { sha256: string; mediaKind: string } };
        if (body.input.mediaKind !== "video") throw new Error("That take is a picture; Extend takes a clip.");
        if (!cancelled) setClipSha(body.input.sha256);
      } catch (cause) {
        if (!cancelled) { setClipSha(null); setSourceError(cause instanceof Error ? cause.message : String(cause)); }
      } finally {
        if (!cancelled) setResolving(false);
      }
    })();
    return () => { cancelled = true; };
  }, [source]);

  const facts = read ? { width: read.clip.width, height: read.clip.height, frames: read.clip.frames, fps: read.clip.fps, hasAudio: read.clip.hasAudio } : null;
  const extensions = read?.grid.extensions ?? [];
  const contexts = read?.grid.contexts ?? [];

  /* What the clip is, counted from its file, and where the handles may sit. */
  useEffect(() => {
    let cancelled = false;
    setRead(null);
    setClipReadError(null);
    if (!clipSha) return;
    void (async () => {
      try {
        const response = await fetch("/api/lab/extend/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ inputSha256: clipSha }) });
        if (!response.ok) throw new Error(await readError(response));
        const next = (await response.json()) as LabExtendPlanRead;
        if (cancelled) return;
        setRead(next);
        if (keepChoices.current) { keepChoices.current = false; return; }
        const starting = [...next.grid.extensions].reverse().find((stop) => stop.seconds <= STARTING_SECONDS + 1e-9) ?? next.grid.extensions[0] ?? null;
        setExtendSeconds(starting?.seconds ?? null);
        setContextAuto(true);
      } catch (cause) {
        if (!cancelled) setClipReadError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => { cancelled = true; };
  }, [clipSha]);

  /* "As much as fits": the longest context the plan admits beside the seconds added, until the artist moves it. */
  useEffect(() => {
    if (!contextAuto || !facts || !read || read.clipRefusal || extendSeconds === null) return;
    const largest = labExtendLargestContext(facts, labExtendFrames(extendSeconds, facts.fps).frames, read.ceiling.positions);
    setContextSeconds(largest?.seconds ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextAuto, extendSeconds, read]);

  const loadResults = async () => {
    try {
      const response = await fetch("/api/lab/runs?mode=extend&limit=12&count=1", { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as { runs: LabRunListing[]; total?: number };
      setResults(body.runs);
      setResultsTotal(body.total ?? null);
      setFocus((current) => current ?? body.runs[0]?.runId ?? null);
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
  const admitted = (runIds: readonly string[]) => {
    setSession((current) => [...runIds, ...current]);
    if (runIds[0]) setFocus(runIds[0]);
    void loadResults();
  };

  const indexOf = (stops: readonly { seconds: number }[], seconds: number | null) => (seconds === null ? -1 : stops.findIndex((stop) => Math.abs(stop.seconds - seconds) < 1e-9));
  const extendIndex = indexOf(extensions, extendSeconds);
  const contextIndex = indexOf(contexts, contextSeconds);
  const planned = facts && read && !read.clipRefusal ? planLabExtend(facts, { contextSeconds, extendSeconds }, read.ceiling.positions) : null;
  const plan = planned && "plan" in planned ? planned.plan : null;

  const request = target && clipSha && plan && seed !== null && contextSeconds !== null && extendSeconds !== null
    ? labExtendRunRequest({
      packageId: target.packageId, revisionId: target.revisionId, prompt, inputSha256: clipSha,
      contextSeconds, extendSeconds, sampler: samplerValue, saveCrf: saveCrfValue, bitDepth: bitDepthValue, seed,
    })
    : null;

  const noContext = facts && read && !read.clipRefusal && extendSeconds !== null && contextSeconds === null
    ? "No context fits beside this many new seconds on this clip; add less."
    : null;
  const refusal = !engine || !target ? "This machine offers no extend graph."
    : !engine.offeredHere ? engine.refusal ?? `${engine.label} does not run on this machine.`
      : !source ? NEEDS_CLIP
        : sourceError ?? clipReadError ?? read?.clipRefusal ?? noContext
          ?? (planned && "refusal" in planned ? planned.refusal : null)
          ?? (prompt.trim().length === 0 ? NEEDS_WORDS : null);
  const reading = !refusal && (resolving || !read);
  const nextStep = refusal === NEEDS_CLIP
    ? "choose the clip in step 1: drop one in, or pick a finished Lab take."
    : refusal === NEEDS_WORDS ? "say what should happen in the new seconds, in step 3." : null;

  const render = async () => {
    if (!request || refusal || reading) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/lab/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { runs: { runId: string }[] };
      admitted(body.runs.map((run) => run.runId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  };

  /*
   * LOAD INTO DRAFT: an extension's closed intent back in the form, by the clip's digest, asking before it replaces a
   * draft the artist has touched, with Undo. Nothing is rendered.
   */
  const [pendingLoad, setPendingLoad] = useState<{ runId: string; intent: LabRunIntent } | null>(null);
  const [loadNotice, setLoadNotice] = useState<{ readonly tone: "good" | "refusal"; readonly text: string; readonly undo: ExtendDraft | null } | null>(null);
  const draftTouched = source !== null || prompt.trim().length > 0 || sampler !== null || saveCrf !== null || bitDepth !== null;
  const snapshot = (): ExtendDraft => ({ source, clipSha, extendSeconds, contextSeconds, contextAuto, prompt, sampler, saveCrf, bitDepth, seed });
  const storedChoice = (sha256: string): LabSourceChoice => ({ descriptor: { kind: "upload", sha256 }, label: `stored clip · ${sha256.slice(0, 8)}`, mediaKind: "video", preview: null });
  const applyDraft = (draft: ExtendDraft) => {
    keepChoices.current = draft.clipSha !== clipSha;
    setSource(draft.source); setExtendSeconds(draft.extendSeconds); setContextSeconds(draft.contextSeconds); setContextAuto(draft.contextAuto);
    setPrompt(draft.prompt); setSampler(draft.sampler); setSaveCrf(draft.saveCrf); setBitDepth(draft.bitDepth);
    if (draft.seed !== null) setSeed(draft.seed);
  };
  const applyLoad = (runId: string, intent: LabRunIntent) => {
    const before = snapshot();
    const values = intent.slotValues;
    applyDraft({
      source: storedChoice(intent.inputs[0]!),
      clipSha: intent.inputs[0]!,
      extendSeconds: typeof values.extendSeconds === "number" ? values.extendSeconds : null,
      contextSeconds: typeof values.contextSeconds === "number" ? values.contextSeconds : null,
      contextAuto: false,
      prompt: intent.prompt,
      sampler: typeof values.sampler === "string" ? values.sampler : null,
      saveCrf: typeof values.saveCrf === "number" ? values.saveCrf : null,
      bitDepth: typeof values.bitDepth === "number" ? values.bitDepth : null,
      seed: intent.seed,
    });
    setPendingLoad(null);
    setError(null);
    setLoadNotice({ tone: "good", text: `Loaded Run ${runId.slice(0, 8)}'s recipe into the Current Draft: its clip, the seconds added, the context read, words, seed and levers. Nothing was rendered: Render makes a new Run from it.`, undo: before });
  };
  const requestLoad = (runId: string, intent: LabRunIntent) => {
    if (intent.mode !== "extend" || intent.inputs.length !== 1) {
      setPendingLoad(null);
      setLoadNotice({ tone: "refusal", text: `Run ${runId.slice(0, 8)} is not an extension, so its recipe cannot be loaded here; open it in its own tool.`, undo: null });
      return;
    }
    if (draftTouched) { setPendingLoad({ runId, intent }); setLoadNotice(null); return; }
    applyLoad(runId, intent);
  };

  /* Play only the context, on the source, so the artist sees and hears what the new seconds will continue from. */
  const preview = useRef<HTMLVideoElement | null>(null);
  const [playingContext, setPlayingContext] = useState(false);
  const playContext = () => {
    const video = preview.current;
    if (!video || !read || contextSeconds === null) return;
    video.currentTime = Math.max(0, read.clip.seconds - contextSeconds);
    setPlayingContext(true);
    void video.play().catch(() => setPlayingContext(false));
  };

  const measured = target ? results.find((run) => run.packageId === target.packageId && run.status === "succeeded" && run.startedAt && run.finishedAt) ?? null : null;
  const measuredSeconds = measured ? (Date.parse(measured.finishedAt!) - Date.parse(measured.startedAt!)) / 1000 : null;
  const cost = plan ? `one ${LAB_EXTEND_STEPS}-step pass, ${plan.window.positions.toLocaleString("en-US")} positions` : null;
  /* The bar is the file to come: the clip, its context at its end, then the new seconds. */
  const clipSeconds = read?.clip.seconds ?? 0;
  const outputSeconds = clipSeconds + (extendSeconds ?? 0);
  const percent = (seconds: number) => (outputSeconds <= 0 ? 0 : Math.min(100, Math.max(0, (seconds / outputSeconds) * 100)));
  const frameWords = (seconds: number | null) => (seconds === null || !facts ? "" : ` · ${labExtendFrames(seconds, facts.fps).frames} frames`);

  const advancedSummary = (
    <>
      Sampler, save, bit depth, seed and the encoder. Now:{" "}
      <span className="font-mono">{samplerValue}</span>
      {" · "}<span className="font-mono">{`CRF ${saveCrfValue}`}</span>
      {" · "}<span className="font-mono">{`${bitDepthValue}-bit`}</span>
      {" · "}<span className="font-mono">{seed === null ? "a seed rolled once the page has loaded" : `seed ${seed}`}</span>
    </>
  );

  const renderBar = (
    <div className="space-y-2">
      {refusal && !nextStep && <Notice tone="refusal" announce="polite">{refusal}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void render()} disabled={!request || refusal !== null || reading || submitting} title={refusal ?? undefined} aria-describedby="lab-extend-render-plan" className="focusable inline-flex h-11 w-full flex-col items-center justify-center rounded-md bg-accent text-sm font-semibold text-bg hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-50">
          <span>{submitting ? "Admitting…" : "Render the extension"}</span>
          {cost && !submitting && <span data-lab-extend-cost className="text-2xs font-normal opacity-80">{`GPU: ${cost}`}</span>}
        </button>
        <HelpTip label="Render the extension">One Run in the one GPU queue, behind any production work: the clip&apos;s last seconds are encoded and held, and one {LAB_EXTEND_STEPS}-step distilled pass makes the new seconds at the clip&apos;s own size. Nothing else is added.</HelpTip>
      </div>
      <p id="lab-extend-render-plan" data-lab-render-plan={nextStep ? "next" : refusal ? "refused" : reading ? "reading" : "ready"} className="text-2xs leading-relaxed text-muted">
        {nextStep ? <><span className="font-semibold text-accent">Next:</span> {nextStep}</>
          : refusal ? "Render stays off until what the notice above names is settled. Nothing is sent."
            : reading ? "Reading the clip…"
              : <>Render makes one take on {engine?.label ?? "the extend graph"}, seed {seed ?? "…"}{measuredSeconds !== null && Number.isFinite(measuredSeconds) && measuredSeconds > 0 ? `; your last extension took ${tookWords(measuredSeconds)} once it started` : ""}. <span className="break-all font-mono text-muted/80">{target?.packageId}</span></>}
      </p>
    </div>
  );

  return (
    <LabWorkbench id="extend" draft={(
      <WorkbenchPanel id="lab-extend-draft" title="Current Draft" stickyFooter footer={renderBar}
        meta={<span className="min-w-0 truncate text-2xs text-muted">{draftTouched ? "what Render will send" : "empty: start with a clip"}</span>}>
        <div className="space-y-4">
          <p data-lab-intro className="text-meta leading-relaxed text-fg/90">Carries a clip you already have on past its last frame: new seconds of pictures and sound that continue it, from your words. The clip itself comes first, as it was.</p>

          {pendingLoad && (
            <Notice tone="warning" announce="polite" title="Replace your draft?">
              <span className="block">Loading Run {pendingLoad.runId.slice(0, 8)}&apos;s recipe replaces the clip, the seconds added, the context, words and levers in this draft.</span>
              <span className="mt-1.5 flex flex-wrap gap-2">
                <button type="button" onClick={() => applyLoad(pendingLoad.runId, pendingLoad.intent)} className={buttonClass("subtle", "xs")}>Replace my draft</button>
                <button type="button" onClick={() => setPendingLoad(null)} className={buttonClass("subtle", "xs")}>Keep my draft</button>
              </span>
            </Notice>
          )}
          {loadNotice && (
            <Notice tone={loadNotice.tone === "good" ? "good" : "refusal"} announce="polite">
              <span className="block">{loadNotice.text}</span>
              {loadNotice.undo && (
                <button type="button" onClick={() => { applyDraft(loadNotice.undo!); setLoadNotice({ tone: "good", text: "Your previous draft is back. Nothing was rendered.", undo: null }); }} className={cn(buttonClass("subtle", "xs"), "mt-1.5")}>Undo</button>
              )}
            </Notice>
          )}

          <div className="space-y-1.5">
            <Step n={1}><SectionLabel>The clip</SectionLabel></Step>
            <LabSourcePicker accept="video" projectSources={false} value={source} onChange={choose} idPrefix="lab-extend-source" />
            {shareNote && <p data-lab-share-note className="text-2xs leading-relaxed text-muted">{shareNote}</p>}
            {resolving && <p className="text-meta text-muted">Copying the take into the Lab&apos;s input store by its SHA-256…</p>}
            {read && (
              <p data-lab-extend-clip className="font-mono text-2xs text-muted">
                {`${read.clip.width}×${read.clip.height} · ${read.clip.frames} frames · ${Number(read.clip.fps.toFixed(3))} fps · ${labRetakeSecondsWords(read.clip.seconds)} · ${read.clip.hasAudio ? `sound (${read.clip.audioCodec})` : "no sound"} · sha256 ${read.clip.sha256.slice(0, 12)}`}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Step n={2}><SectionLabel>How much to add, and how much to read</SectionLabel><span className="text-2xs text-muted">LTX adds eight frames at a time</span></Step>
            {read && !read.clipRefusal && extensions.length > 0 && contexts.length > 0 ? (
              <div className="space-y-2">
                <figure className="overflow-hidden rounded-lg border border-line bg-bg/70">
                  <video ref={preview} src={labMediaUrl(read.clip.ref)} onPause={() => setPlayingContext(false)} onEnded={() => setPlayingContext(false)} controls playsInline preload="metadata" className="aspect-video w-full bg-black object-contain" />
                </figure>
                <div aria-hidden data-lab-extend-bar className="relative h-6 overflow-hidden rounded border border-line bg-bg/60">
                  <div className="absolute inset-y-0 left-0 bg-panel-2" style={{ width: `${percent(clipSeconds)}%` }} />
                  {contextSeconds !== null && (
                    <div className="absolute inset-y-0 rounded-sm border-x-2 border-accent bg-accent/25" style={{ left: `${percent(clipSeconds - contextSeconds)}%`, width: `${percent(contextSeconds)}%` }} />
                  )}
                  <div className="absolute inset-y-0 border-l-2 border-good bg-good/25" style={{ left: `${percent(clipSeconds)}%`, width: `${Math.max(0, 100 - percent(clipSeconds))}%` }} />
                </div>
                <p className="text-2xs text-muted"><span className="text-fg/90">The clip</span>, its <span className="text-accent">context</span> read and held, then the <span className="text-good">new seconds</span>.</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="space-y-0.5">
                    <span className={SECTION_LABEL}>Seconds added</span>
                    <input type="range" aria-label="Seconds added" min={0} max={extensions.length - 1} step={1} value={Math.max(0, extendIndex)} onChange={(event) => setExtendSeconds(extensions[Number(event.target.value)]?.seconds ?? null)} className="focusable w-full accent-[var(--color-accent)]" />
                    <span data-lab-extend-added className="block font-mono text-2xs text-fg/90">{extendSeconds === null ? "…" : `+${labRetakeSecondsWords(extendSeconds)}${frameWords(extendSeconds)}`}</span>
                  </label>
                  <label className="space-y-0.5">
                    <span className={SECTION_LABEL}>Context read</span>
                    <input type="range" aria-label="Context read" min={0} max={contexts.length - 1} step={1} value={Math.max(0, contextIndex)} onChange={(event) => { setContextAuto(false); setContextSeconds(contexts[Number(event.target.value)]?.seconds ?? null); }} className="focusable w-full accent-[var(--color-accent)]" />
                    <span data-lab-extend-context className="block font-mono text-2xs text-fg/90">{contextSeconds === null ? "none fits" : `${labRetakeSecondsWords(contextSeconds)}${frameWords(contextSeconds)}${plan ? ` · from frame ${plan.context.firstFrame}` : ""}`}{contextAuto ? " · as much as fits" : ""}</span>
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={playContext} disabled={contextSeconds === null} className={buttonClass("subtle", "xs")}>{playingContext ? "Playing the context…" : "Play the context"}</button>
                  {!contextAuto && <button type="button" onClick={() => setContextAuto(true)} title="Read the longest context that fits beside the seconds added, the hosted Extend API's own default" className={buttonClass("subtle", "xs")}>As much as fits</button>}
                </div>
                <p className="text-2xs leading-relaxed text-muted">At least {LAB_EXTEND_MIN_SECONDS} s added and at most 20 s; the context is 8n+1 frames, at least 17 and at most 20 s; the two together at most 505 frames and 20 s, as Lightricks&apos; own Extend and the model allow.{read.clip.hasAudio ? "" : " This clip has no sound: the context is read as silence, and the new seconds get whatever sound the model makes after it."}</p>
              </div>
            ) : (
              <p className="text-meta text-muted">{source ? (read?.clipRefusal ? "This clip cannot be extended; the notice under Render says why." : "Reading the clip…") : "Choose the clip first; its length and frames are read from the file."}</p>
            )}
          </div>

          <div className="space-y-1">
            <Step n={3}>
              <label htmlFor="lab-extend-prompt" className={SECTION_LABEL}>What happens in the new seconds</label>
              <span className="text-2xs text-muted">sent exactly as typed, nothing added</span>
            </Step>
            <textarea id="lab-extend-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={5} placeholder="Exactly the words the model should read for the new seconds." className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 text-sm leading-relaxed text-fg placeholder:text-muted/50" />
            <p className="break-all font-mono text-2xs text-muted">{utf8ByteLength(prompt)} bytes · sha256 {promptSha ? promptSha.slice(0, 16) : "…"}</p>
          </div>

          {plan && (
            <p data-lab-extend-plan className="rounded border border-line/70 bg-bg/40 p-2 text-meta leading-relaxed text-fg/90">
              {labExtendPlanWords(plan)}
              <span className="block font-mono text-2xs text-muted">{plan.window.positions.toLocaleString("en-US")} of {read!.ceiling.positions.toLocaleString("en-US")} latent positions{" "}
                <span className={cn(read!.ceiling.status === "measured" ? "text-good" : "text-warm")}>({read!.ceiling.status})</span></span>
            </p>
          )}

          <LabAdvancedArea id="lab-extend-advanced" open={advancedOpen} onToggle={toggleAdvanced} summary={advancedSummary}>
            <div className="space-y-1">
              <label htmlFor="lab-extend-sampler" className={SECTION_LABEL}>Sampler</label>
              <Select id="lab-extend-sampler" value={samplerValue} onChange={(event) => setSampler(event.target.value)}>
                {LAB_EXTEND_SAMPLERS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
              </Select>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label htmlFor="lab-extend-crf" className={SECTION_LABEL}>Save CRF</label>
                <input id="lab-extend-crf" type="number" min={1} max={51} step={1} value={saveCrfValue} onChange={(event) => setSaveCrf(Math.round(Number(event.target.value) || 0))} className="focusable w-20 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
              </div>
              <div className="space-y-1">
                <label htmlFor="lab-extend-depth" className={SECTION_LABEL}>Bit depth</label>
                <Select id="lab-extend-depth" value={String(bitDepthValue)} onChange={(event) => setBitDepth(Number(event.target.value))} inline>
                  <option value="8">8-bit (plays in the browser)</option>
                  <option value="10">10-bit (most browsers will not play it)</option>
                </Select>
              </div>
              <div className="space-y-1">
                <label htmlFor="lab-extend-seed" className={SECTION_LABEL}>Seed</label>
                <div className="flex items-center gap-1">
                  <input id="lab-extend-seed" type="number" min={0} max={2147483647} value={seed ?? ""} onChange={(event) => setSeed(Math.max(0, Math.floor(Number(event.target.value) || 0)))} className="focusable w-32 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-sm text-fg" />
                  <button type="button" onClick={() => setSeed(randomLabSeed())} className="focusable rounded border border-line px-2 py-1 text-meta text-muted hover:text-fg">Roll</button>
                </div>
              </div>
            </div>
            {engine && <p className="text-2xs leading-relaxed text-muted/90">The encoder: {engine.encoderDisclosure}</p>}
            {request && <pre data-lab-extend-request className="max-h-48 overflow-auto rounded border border-line/60 bg-bg/50 p-2 font-mono text-3xs text-muted">{JSON.stringify(request, null, 2)}</pre>}
          </LabAdvancedArea>
        </div>
      </WorkbenchPanel>
    )} stage={focus ? (
      <LabVideoResult runId={focus} offers={offers} onAdmitted={admitted} onCompare={onCompare} onOpenRun={onOpenRun} onLadder={onLadder} onLoadRecipe={requestLoad} onDetail={setFocusRun} onUseAsClip={choose} />
    ) : (
      <EmptyState media title="Your extension plays here">
        <ol data-lab-first-steps className="mx-auto max-w-sm space-y-0.5 text-left">
          {[
            "Choose the clip: drop one in, or pick a finished Lab take.",
            "Choose how many seconds to add, and how much of the clip's end to read.",
            "Say what happens in the new seconds, then press Render. The clip and its new seconds play here when it is done.",
          ].map((step, index) => <li key={step}><span className="font-semibold text-fg/90">{index + 1}.</span> {step}</li>)}
        </ol>
      </EmptyState>
    )} rail={(
      <LabTakesRail
        id="lab-extend-rail"
        title="Your latest extensions"
        items={results.map((run) => labRunRailItem(run, <LabRunRailTile run={run} selected={run.runId === focus} now={now} onSelect={setFocus} />))}
        selected={focus}
        onSelect={setFocus}
        total={resultsTotal}
        onBrowseAll={onBrowse ? () => onBrowse("mode:extend") : undefined}
        browseLabel={`All${resultsTotal !== null ? ` ${resultsTotal.toLocaleString("en-US")}` : ""} extensions →`}
        empty="Your extensions line up here, newest first. Choose one to play it on the stage."
        recipe={focus ? <LabRunInspector runId={focus} run={focusRun?.runId === focus ? focusRun : null} open held={false} onOpenChange={(open) => { if (!open) setRailTab("takes"); }} /> : null}
        tab={railTab}
        onTabChange={setRailTab}
      />
    )} />
  );
}
