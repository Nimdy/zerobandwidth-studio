"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  LAB_RETAKE_DEFAULT_MODE,
  LAB_RETAKE_MIN_SECTION_SECONDS,
  LAB_RETAKE_MODES,
  LAB_RETAKE_SAMPLERS,
  LAB_RETAKE_STEPS,
  labRetakeMode,
  labRetakePlanWords,
  labRetakeRunRequest,
  labRetakeSecondsWords,
  planLabRetake,
  type LabRetakeModeId,
} from "@/lib/lab/lab-retake";
import type { LabRetakePlanRead } from "@/lib/lab/lab-retake-server";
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
import { SECTION_LABEL, SectionLabel, Segmented, Select, buttonClass } from "@/components/ui/primitives";
import { EmptyState, HelpTip, Notice, WorkbenchPanel } from "@/components/ui/workbench";

/**
 * RETAKE A STRETCH (2026-11-20, the R&D Lab's half of Lightricks' Retake): one
 * stretch of a clip you already have, its pictures, its sound or both,
 * regenerated from your words; the rest of the clip is held as it was.
 *
 * The clip is an upload or a Lab take, put in the Lab's input store by its
 * SHA-256 (a take through the existing "use as input" copy, POST /api/lab/inputs
 * { fromRunId }), which is all the Run carries. The plan route (POST
 * /api/lab/retake/plan, a read) counts the clip's frames and rate from the file
 * and gives the latent boundaries; the two handles sit only on those, because
 * LTX regenerates pictures eight frames at a time and the mask node rounds a
 * stretch in to them (lib/lab/lab-retake.ts). The plan line under the range is
 * `planLabRetake`, the same function the Lab's door asks, so what it says is
 * what is admitted and what the mask marks.
 *
 * Render is the ordinary POST /api/lab/runs with mode "retake": the closed Lab
 * intent built by `labRetakeRunRequest`, the words as typed, the stretch and the
 * mode as slot values the receipt records. The take plays in the Selected Run
 * with its Executed Recipe beside it, as on Image → Video, and Load into Draft
 * puts a retake's recipe back in this form. Lab only: the editor's Range Retake
 * is wired later, on the owner's word.
 */

const ADVANCED_STORAGE_KEY = "zb.rnd.lab.retake.advanced";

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

const NEEDS_CLIP = "Choose the clip: a retake regenerates a stretch of a clip you already have.";
const NEEDS_WORDS = "Type what should happen in the stretch: the Lab binds exactly what you type.";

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

/** The handles' first placement: a stretch of at least 2 s starting a quarter of the way in, or as near as the clip allows. */
function defaultStretch(boundaries: readonly number[]): { start: number; end: number } {
  const last = boundaries.length - 1;
  if (last < 1) return { start: 0, end: Math.max(0, last) };
  const duration = boundaries[last];
  let start = Math.max(0, boundaries.findIndex((at) => at >= duration / 4));
  let end = boundaries.findIndex((at) => at >= boundaries[start] + LAB_RETAKE_MIN_SECTION_SECONDS);
  if (end < 0) {
    end = last;
    while (start > 0 && boundaries[end] - boundaries[start] < LAB_RETAKE_MIN_SECTION_SECONDS) start -= 1;
  }
  return { start, end: Math.max(start + 1, end) };
}

/** The draft as it stood, for Undo after a recipe is loaded into it. */
interface RetakeDraft {
  readonly source: LabSourceChoice | null;
  readonly clipSha: string | null;
  readonly startSeconds: number | null;
  readonly endSeconds: number | null;
  readonly mode: LabRetakeModeId;
  readonly prompt: string;
  readonly sampler: string | null;
  readonly saveCrf: number | null;
  readonly bitDepth: number | null;
  readonly seed: number | null;
}

export function LabRetakePanel({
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
  const [read, setRead] = useState<LabRetakePlanRead | null>(null);
  const [clipReadError, setClipReadError] = useState<string | null>(null);
  /* The stretch as seconds; the handles move between the clip's latent boundaries. A loaded recipe sets these exactly. */
  const [startSeconds, setStartSeconds] = useState<number | null>(null);
  const [endSeconds, setEndSeconds] = useState<number | null>(null);
  const [mode, setMode] = useState<LabRetakeModeId>(LAB_RETAKE_DEFAULT_MODE);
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
  /* A loaded recipe's stretch survives the clip's read; a newly chosen clip starts from the default stretch. */
  const keepStretch = useRef(false);

  const samplerValue = sampler ?? String(houseOf("sampler") ?? LAB_RETAKE_SAMPLERS[0].id);
  const saveCrfValue = saveCrf ?? Number(houseOf("saveCrf") ?? 23);
  const bitDepthValue = bitDepth ?? Number(houseOf("bitDepth") ?? 8);

  /* The artist's choice of clip (the well, a handoff, "Use as the clip"): this draft's, and the other panes'. */
  const choose = (choice: LabSourceChoice | null) => {
    keepStretch.current = false;
    setSource(choice);
    clearShareNote();
    if (choice) onSourceChosen?.(choice);
  };
  const [shareNote, clearShareNote] = useLabSharedSource({
    shared: sharedSource, active, self: "retake", current: source,
    accepts: (choice) => choice.descriptor.kind === "upload" || choice.descriptor.kind === "lab-run",
    apply: (choice) => { keepStretch.current = false; setSource(choice); },
    refusal: (choice) => `The clip chosen in another pane is ${labSourceKindWords(choice)}; a retake takes an uploaded clip or a Lab take, so this draft keeps its own.`,
  });

  /* A clip handed over from Runs lands in step 1, for the artist to place the stretch. */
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
   * path, checked there against its receipt. A shot's clip or an export is not offered here (the editor's Range
   * Retake will reach those); nothing else is read.
   */
  useEffect(() => {
    let cancelled = false;
    setSourceError(null);
    if (!source) { setClipSha(null); return; }
    const descriptor = source.descriptor;
    if (descriptor.kind === "upload") { setClipSha(descriptor.sha256); return; }
    if (descriptor.kind !== "lab-run") {
      setClipSha(null);
      setSourceError("A retake takes an uploaded clip or a Lab take.");
      return;
    }
    setResolving(true);
    void (async () => {
      try {
        const response = await fetch("/api/lab/inputs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromRunId: descriptor.runId }) });
        if (!response.ok) throw new Error(await readError(response));
        const body = (await response.json()) as { input: { sha256: string; mediaKind: string } };
        if (body.input.mediaKind !== "video") throw new Error("That take is a picture; a retake takes a clip.");
        if (!cancelled) setClipSha(body.input.sha256);
      } catch (cause) {
        if (!cancelled) { setClipSha(null); setSourceError(cause instanceof Error ? cause.message : String(cause)); }
      } finally {
        if (!cancelled) setResolving(false);
      }
    })();
    return () => { cancelled = true; };
  }, [source]);

  /* What the clip is, counted from its file, and where the handles may sit. */
  useEffect(() => {
    let cancelled = false;
    setRead(null);
    setClipReadError(null);
    if (!clipSha) return;
    void (async () => {
      try {
        const response = await fetch("/api/lab/retake/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ inputSha256: clipSha }) });
        if (!response.ok) throw new Error(await readError(response));
        const next = (await response.json()) as LabRetakePlanRead;
        if (cancelled) return;
        setRead(next);
        if (keepStretch.current) { keepStretch.current = false; return; }
        const placed = defaultStretch(next.boundaries);
        setStartSeconds(next.boundaries[placed.start] ?? null);
        setEndSeconds(next.boundaries[placed.end] ?? null);
      } catch (cause) {
        if (!cancelled) setClipReadError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => { cancelled = true; };
  }, [clipSha]);

  const loadResults = async () => {
    try {
      const response = await fetch("/api/lab/runs?mode=retake&limit=12&count=1", { cache: "no-store" });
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

  const boundaries = read?.boundaries ?? [];
  const indexOf = (seconds: number | null) => (seconds === null ? -1 : boundaries.findIndex((at) => Math.abs(at - seconds) < 1e-9));
  const startIndex = indexOf(startSeconds);
  const endIndex = indexOf(endSeconds);
  const facts = read ? { width: read.clip.width, height: read.clip.height, frames: read.clip.frames, fps: read.clip.fps, hasAudio: read.clip.hasAudio } : null;
  const planned = facts && read && !read.clipRefusal ? planLabRetake(facts, { startSeconds, endSeconds, mode }, read.ceiling.positions) : null;
  const plan = planned && "plan" in planned ? planned.plan : null;

  const moveStart = (index: number) => {
    const at = boundaries[index];
    if (at === undefined) return;
    setStartSeconds(at);
    if (endIndex <= index) setEndSeconds(boundaries[Math.min(boundaries.length - 1, index + 1)] ?? null);
  };
  const moveEnd = (index: number) => {
    const at = boundaries[index];
    if (at === undefined) return;
    setEndSeconds(at);
    if (startIndex >= index) setStartSeconds(boundaries[Math.max(0, index - 1)] ?? null);
  };

  const request = target && clipSha && plan && seed !== null && startSeconds !== null && endSeconds !== null
    ? labRetakeRunRequest({
      packageId: target.packageId, revisionId: target.revisionId, prompt, inputSha256: clipSha,
      startSeconds, endSeconds, mode, sampler: samplerValue, saveCrf: saveCrfValue, bitDepth: bitDepthValue, seed,
    })
    : null;

  const refusal = !engine || !target ? "This machine offers no retake graph."
    : !engine.offeredHere ? engine.refusal ?? `${engine.label} does not run on this machine.`
      : !source ? NEEDS_CLIP
        : sourceError ?? clipReadError ?? read?.clipRefusal
          ?? (planned && "refusal" in planned ? planned.refusal : null)
          ?? (prompt.trim().length === 0 ? NEEDS_WORDS : null);
  const reading = !refusal && (resolving || !read);
  const nextStep = refusal === NEEDS_CLIP
    ? "choose the clip in step 1: drop one in, or pick a finished Lab take."
    : refusal === NEEDS_WORDS ? "say what should happen in the stretch, in step 4." : null;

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
   * LOAD INTO DRAFT: a retake's closed intent back in the form, by the clip's digest, asking before it replaces a
   * draft the artist has touched, with Undo. Nothing is rendered.
   */
  const [pendingLoad, setPendingLoad] = useState<{ runId: string; intent: LabRunIntent } | null>(null);
  const [loadNotice, setLoadNotice] = useState<{ readonly tone: "good" | "refusal"; readonly text: string; readonly undo: RetakeDraft | null } | null>(null);
  const draftTouched = source !== null || prompt.trim().length > 0 || sampler !== null || saveCrf !== null || bitDepth !== null || mode !== LAB_RETAKE_DEFAULT_MODE;
  const snapshot = (): RetakeDraft => ({ source, clipSha, startSeconds, endSeconds, mode, prompt, sampler, saveCrf, bitDepth, seed });
  const storedChoice = (sha256: string): LabSourceChoice => ({ descriptor: { kind: "upload", sha256 }, label: `stored clip · ${sha256.slice(0, 8)}`, mediaKind: "video", preview: null });
  const applyDraft = (draft: RetakeDraft) => {
    keepStretch.current = draft.clipSha !== clipSha;
    setSource(draft.source); setStartSeconds(draft.startSeconds); setEndSeconds(draft.endSeconds); setMode(draft.mode);
    setPrompt(draft.prompt); setSampler(draft.sampler); setSaveCrf(draft.saveCrf); setBitDepth(draft.bitDepth);
    if (draft.seed !== null) setSeed(draft.seed);
  };
  const applyLoad = (runId: string, intent: LabRunIntent) => {
    const before = snapshot();
    const values = intent.slotValues;
    const loadedMode = labRetakeMode(values.retakeMode)?.id ?? LAB_RETAKE_DEFAULT_MODE;
    applyDraft({
      source: storedChoice(intent.inputs[0]!),
      clipSha: intent.inputs[0]!,
      startSeconds: typeof values.startSeconds === "number" ? values.startSeconds : null,
      endSeconds: typeof values.endSeconds === "number" ? values.endSeconds : null,
      mode: loadedMode,
      prompt: intent.prompt,
      sampler: typeof values.sampler === "string" ? values.sampler : null,
      saveCrf: typeof values.saveCrf === "number" ? values.saveCrf : null,
      bitDepth: typeof values.bitDepth === "number" ? values.bitDepth : null,
      seed: intent.seed,
    });
    setPendingLoad(null);
    setError(null);
    setLoadNotice({ tone: "good", text: `Loaded Run ${runId.slice(0, 8)}'s recipe into the Current Draft: its clip, stretch, mode, words, seed and levers. Nothing was rendered: Render makes a new Run from it.`, undo: before });
  };
  const requestLoad = (runId: string, intent: LabRunIntent) => {
    if (intent.mode !== "retake" || intent.inputs.length !== 1) {
      setPendingLoad(null);
      setLoadNotice({ tone: "refusal", text: `Run ${runId.slice(0, 8)} is not a retake, so its recipe cannot be loaded here; open it in its own tool.`, undo: null });
      return;
    }
    if (draftTouched) { setPendingLoad({ runId, intent }); setLoadNotice(null); return; }
    applyLoad(runId, intent);
  };

  /* Play only the stretch, on the source, so the artist hears and sees what will be replaced. */
  const preview = useRef<HTMLVideoElement | null>(null);
  const [playingStretch, setPlayingStretch] = useState(false);
  const playStretch = () => {
    const video = preview.current;
    if (!video || startSeconds === null) return;
    video.currentTime = startSeconds;
    setPlayingStretch(true);
    void video.play().catch(() => setPlayingStretch(false));
  };
  const onTimeUpdate = () => {
    const video = preview.current;
    if (!video || !playingStretch || endSeconds === null) return;
    if (video.currentTime >= endSeconds) { video.pause(); setPlayingStretch(false); }
  };

  const measured = target ? results.find((run) => run.packageId === target.packageId && run.status === "succeeded" && run.startedAt && run.finishedAt) ?? null : null;
  const measuredSeconds = measured ? (Date.parse(measured.finishedAt!) - Date.parse(measured.startedAt!)) / 1000 : null;
  const cost = plan ? `one ${LAB_RETAKE_STEPS}-step pass, ${plan.clip.positions.toLocaleString("en-US")} positions` : null;
  const modeEntry = labRetakeMode(mode) ?? LAB_RETAKE_MODES[0];
  const duration = read?.clip.seconds ?? 0;
  const percent = (seconds: number | null) => (seconds === null || duration <= 0 ? 0 : Math.min(100, Math.max(0, (seconds / duration) * 100)));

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
        <button type="button" onClick={() => void render()} disabled={!request || refusal !== null || reading || submitting} title={refusal ?? undefined} aria-describedby="lab-retake-render-plan" className="focusable inline-flex h-11 w-full flex-col items-center justify-center rounded-md bg-accent text-sm font-semibold text-bg hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-50">
          <span>{submitting ? "Admitting…" : "Render the retake"}</span>
          {cost && !submitting && <span data-lab-retake-cost className="text-2xs font-normal opacity-80">{`GPU: ${cost}`}</span>}
        </button>
        <HelpTip label="Render the retake">One Run in the one GPU queue, behind any production work: the whole clip is encoded, the stretch is masked, and one {LAB_RETAKE_STEPS}-step distilled pass runs at the clip&apos;s own size. Nothing else is added.</HelpTip>
      </div>
      <p id="lab-retake-render-plan" data-lab-render-plan={nextStep ? "next" : refusal ? "refused" : reading ? "reading" : "ready"} className="text-2xs leading-relaxed text-muted">
        {nextStep ? <><span className="font-semibold text-accent">Next:</span> {nextStep}</>
          : refusal ? "Render stays off until what the notice above names is settled. Nothing is sent."
            : reading ? "Reading the clip…"
              : <>Render makes one take on {engine?.label ?? "the retake graph"}, seed {seed ?? "…"}{measuredSeconds !== null && Number.isFinite(measuredSeconds) && measuredSeconds > 0 ? `; your last retake took ${tookWords(measuredSeconds)} once it started` : ""}. <span className="break-all font-mono text-muted/80">{target?.packageId}</span></>}
      </p>
    </div>
  );

  return (
    <LabWorkbench id="retake" draft={(
      <WorkbenchPanel id="lab-retake-draft" title="Current Draft" stickyFooter footer={renderBar}
        meta={<span className="min-w-0 truncate text-2xs text-muted">{draftTouched ? "what Render will send" : "empty: start with a clip"}</span>}>
        <div className="space-y-4">
          <p data-lab-intro className="text-meta leading-relaxed text-fg/90">Regenerates one stretch of a clip you already have, its pictures, its sound or both, from your words. The rest of the clip is held as it was.</p>

          {pendingLoad && (
            <Notice tone="warning" announce="polite" title="Replace your draft?">
              <span className="block">Loading Run {pendingLoad.runId.slice(0, 8)}&apos;s recipe replaces the clip, stretch, words and levers in this draft.</span>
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
            <LabSourcePicker accept="video" projectSources={false} value={source} onChange={choose} idPrefix="lab-retake-source" />
            {shareNote && <p data-lab-share-note className="text-2xs leading-relaxed text-muted">{shareNote}</p>}
            {resolving && <p className="text-meta text-muted">Copying the take into the Lab&apos;s input store by its SHA-256…</p>}
            {read && (
              <p data-lab-retake-clip className="font-mono text-2xs text-muted">
                {`${read.clip.width}×${read.clip.height} · ${read.clip.frames} frames · ${Number(read.clip.fps.toFixed(3))} fps · ${labRetakeSecondsWords(read.clip.seconds)} · ${read.clip.hasAudio ? `sound (${read.clip.audioCodec})` : "no sound"} · sha256 ${read.clip.sha256.slice(0, 12)}`}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Step n={2}><SectionLabel>The stretch</SectionLabel><span className="text-2xs text-muted">at least {LAB_RETAKE_MIN_SECTION_SECONDS} s; the handles sit on LTX&apos;s 8-frame boundaries</span></Step>
            {read && !read.clipRefusal && boundaries.length > 1 ? (
              <div className="space-y-2">
                <figure className="overflow-hidden rounded-lg border border-line bg-bg/70">
                  <video ref={preview} src={labMediaUrl(read.clip.ref)} onTimeUpdate={onTimeUpdate} onPause={() => setPlayingStretch(false)} controls playsInline preload="metadata" className="aspect-video w-full bg-black object-contain" />
                </figure>
                <div aria-hidden className="relative h-6 overflow-hidden rounded border border-line bg-bg/60">
                  <div className="absolute inset-y-0 rounded-sm border-x-2 border-accent bg-accent/25" style={{ left: `${percent(startSeconds)}%`, width: `${Math.max(0, percent(endSeconds) - percent(startSeconds))}%` }} />
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="space-y-0.5">
                    <span className={SECTION_LABEL}>Starts at</span>
                    <input type="range" aria-label="Stretch starts" min={0} max={boundaries.length - 2} step={1} value={Math.max(0, startIndex)} onChange={(event) => moveStart(Number(event.target.value))} className="focusable w-full accent-[var(--color-accent)]" />
                    <span data-lab-retake-start className="block font-mono text-2xs text-fg/90">{startSeconds === null ? "…" : labRetakeSecondsWords(startSeconds)}{plan?.video ? ` · frame ${plan.video.firstFrame}` : ""}</span>
                  </label>
                  <label className="space-y-0.5">
                    <span className={SECTION_LABEL}>Ends at</span>
                    <input type="range" aria-label="Stretch ends" min={1} max={boundaries.length - 1} step={1} value={Math.max(1, endIndex)} onChange={(event) => moveEnd(Number(event.target.value))} className="focusable w-full accent-[var(--color-accent)]" />
                    <span data-lab-retake-end className="block font-mono text-2xs text-fg/90">{endSeconds === null ? "…" : labRetakeSecondsWords(endSeconds)}{plan?.video ? ` · up to frame ${plan.video.lastFrame}` : ""}</span>
                  </label>
                </div>
                <button type="button" onClick={playStretch} disabled={startSeconds === null} className={buttonClass("subtle", "xs")}>{playingStretch ? "Playing the stretch…" : "Play the stretch"}</button>
              </div>
            ) : (
              <p className="text-meta text-muted">{source ? (read?.clipRefusal ? "This clip cannot be retaken; the notice under Render says why." : "Reading the clip…") : "Choose the clip first; its length and frames are read from the file."}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Step n={3}><SectionLabel>What is retaken</SectionLabel></Step>
            <Segmented label="What is retaken" value={mode} onChange={setMode} options={LAB_RETAKE_MODES.map((entry) => ({ id: entry.id, label: entry.label }))} />
            <p className="text-2xs leading-relaxed text-muted">Retakes {modeEntry.words}.{read && !read.clip.hasAudio && modeEntry.audio ? " This clip has no sound: the graph reads silence of its length, so the retake writes sound into the stretch and leaves silence around it." : ""}</p>
          </div>

          <div className="space-y-1">
            <Step n={4}>
              <label htmlFor="lab-retake-prompt" className={SECTION_LABEL}>What happens in the stretch</label>
              <span className="text-2xs text-muted">sent exactly as typed, nothing added</span>
            </Step>
            <textarea id="lab-retake-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={5} placeholder="Exactly the words the model should read for the stretch." className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 text-sm leading-relaxed text-fg placeholder:text-muted/50" />
            <p className="break-all font-mono text-2xs text-muted">{utf8ByteLength(prompt)} bytes · sha256 {promptSha ? promptSha.slice(0, 16) : "…"}</p>
          </div>

          {plan && (
            <p data-lab-retake-plan className="rounded border border-line/70 bg-bg/40 p-2 text-meta leading-relaxed text-fg/90">
              {labRetakePlanWords(plan)}
              <span className="block font-mono text-2xs text-muted">{plan.clip.positions.toLocaleString("en-US")} of {read!.ceiling.positions.toLocaleString("en-US")} latent positions{" "}
                <span className={cn(read!.ceiling.status === "measured" ? "text-good" : "text-warm")}>({read!.ceiling.status})</span></span>
            </p>
          )}

          <LabAdvancedArea id="lab-retake-advanced" open={advancedOpen} onToggle={toggleAdvanced} summary={advancedSummary}>
            <div className="space-y-1">
              <label htmlFor="lab-retake-sampler" className={SECTION_LABEL}>Sampler</label>
              <Select id="lab-retake-sampler" value={samplerValue} onChange={(event) => setSampler(event.target.value)}>
                {LAB_RETAKE_SAMPLERS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
              </Select>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label htmlFor="lab-retake-crf" className={SECTION_LABEL}>Save CRF</label>
                <input id="lab-retake-crf" type="number" min={1} max={51} step={1} value={saveCrfValue} onChange={(event) => setSaveCrf(Math.round(Number(event.target.value) || 0))} className="focusable w-20 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
              </div>
              <div className="space-y-1">
                <label htmlFor="lab-retake-depth" className={SECTION_LABEL}>Bit depth</label>
                <Select id="lab-retake-depth" value={String(bitDepthValue)} onChange={(event) => setBitDepth(Number(event.target.value))} inline>
                  <option value="8">8-bit (plays in the browser)</option>
                  <option value="10">10-bit (most browsers will not play it)</option>
                </Select>
              </div>
              <div className="space-y-1">
                <label htmlFor="lab-retake-seed" className={SECTION_LABEL}>Seed</label>
                <div className="flex items-center gap-1">
                  <input id="lab-retake-seed" type="number" min={0} max={2147483647} value={seed ?? ""} onChange={(event) => setSeed(Math.max(0, Math.floor(Number(event.target.value) || 0)))} className="focusable w-32 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-sm text-fg" />
                  <button type="button" onClick={() => setSeed(randomLabSeed())} className="focusable rounded border border-line px-2 py-1 text-meta text-muted hover:text-fg">Roll</button>
                </div>
              </div>
            </div>
            {engine && <p className="text-2xs leading-relaxed text-muted/90">The encoder: {engine.encoderDisclosure}</p>}
            {request && <pre data-lab-retake-request className="max-h-48 overflow-auto rounded border border-line/60 bg-bg/50 p-2 font-mono text-3xs text-muted">{JSON.stringify(request, null, 2)}</pre>}
          </LabAdvancedArea>
        </div>
      </WorkbenchPanel>
    )} stage={focus ? (
      <LabVideoResult runId={focus} offers={offers} onAdmitted={admitted} onCompare={onCompare} onOpenRun={onOpenRun} onLadder={onLadder} onLoadRecipe={requestLoad} onDetail={setFocusRun} onUseAsClip={choose} />
    ) : (
      <EmptyState media title="Your retake plays here">
        <ol data-lab-first-steps className="mx-auto max-w-sm space-y-0.5 text-left">
          {[
            "Choose the clip: drop one in, or pick a finished Lab take.",
            "Place the stretch to regenerate, at least 2 s, and choose the pictures, the sound or both.",
            "Say what happens in the stretch, then press Render. The take plays here when it is done.",
          ].map((step, index) => <li key={step}><span className="font-semibold text-fg/90">{index + 1}.</span> {step}</li>)}
        </ol>
      </EmptyState>
    )} rail={(
      <LabTakesRail
        id="lab-retake-rail"
        title="Your latest retakes"
        items={results.map((run) => labRunRailItem(run, <LabRunRailTile run={run} selected={run.runId === focus} now={now} onSelect={setFocus} />))}
        selected={focus}
        onSelect={setFocus}
        total={resultsTotal}
        onBrowseAll={onBrowse ? () => onBrowse("mode:retake") : undefined}
        browseLabel={`All${resultsTotal !== null ? ` ${resultsTotal.toLocaleString("en-US")}` : ""} retakes →`}
        empty="Your retakes line up here, newest first. Choose one to play it on the stage."
        recipe={focus ? <LabRunInspector runId={focus} run={focusRun?.runId === focus ? focusRun : null} open held={false} onOpenChange={(open) => { if (!open) setRailTab("takes"); }} /> : null}
        tab={railTab}
        onTabChange={setRailTab}
      />
    )} />
  );
}
