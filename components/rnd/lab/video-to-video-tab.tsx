"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { LAB_MODES } from "@/lib/lab/lab-modes";
import { randomLabSeed, sha256HexOfText, utf8ByteLength } from "@/lib/lab/lab-view";
import { labEvenLatent, labLatentPositions, labWindowing } from "@/lib/lab/lab-windows";
import { clipEffectSizeNote, clipEffectSizeOption, clipEffectTimeText } from "@/lib/projects/clip-effect-windows";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabChainView } from "@/lib/lab/lab-chain-contract";
import type { LabV2vPlan } from "@/lib/lab/lab-v2v-server";
import { LabSourcePicker } from "@/components/rnd/lab/source-picker";
import { useLabSharedSource, type LabSharedSource, type LabSourceChoice } from "@/components/rnd/lab/use-lab-source";
import { LabChainTile } from "@/components/rnd/lab/chain-shelf";
import { useLabChainSelection } from "@/components/rnd/lab/use-lab-chain-selection";
import { LabChainCard } from "@/components/rnd/lab/chain-card";
import { LAB_STAGE_MEDIA_HEIGHT, LabTakesRail, LabWorkbench } from "@/components/rnd/lab/lab-workbench";
import { useRolledSeed } from "@/components/rnd/lab/use-rolled-seed";
import { LabAdvancedArea } from "@/components/rnd/lab/slot-control";
import { SECTION_LABEL, SectionLabel, Select } from "@/components/ui/primitives";
import { EmptyState, SectionTabs, WorkbenchPanel } from "@/components/ui/workbench";
import { LabRetakePanel } from "@/components/rnd/lab/retake-panel";
import { LabExtendPanel } from "@/components/rnd/lab/extend-panel";

/**
 * VIDEO → VIDEO: here is a video, make a video.
 *
 * Any clip — an upload, a Lab result, a shot's clip, an export — through one
 * of the seven installed IC-LoRA effects, as the production graph (House) or
 * its CRF-12 save. The instruction box is bound VERBATIM: the effect's trained
 * word is shown beside it as a hint to type and is never inserted, so the
 * words each window's Run binds are exactly these bytes (the count and SHA-256
 * under the box are the ones its receipt will record).
 *
 * Before Render, the pre-render line (POST /api/lab/v2v/plan, a read) says how
 * many frames, how many windows and how many latent positions each takes
 * against the measured ceiling. A clip with no audio is accepted: a silent
 * track is derived for the graph, and the result stays silent.
 *
 * A NEW USER'S PAGE FIRST (owner, 2026-11-15), as on Image → Video: one sentence of what it makes, three numbered steps
 * (the clip, the effect, the words), and the technical choices (the save, the generation size, the effect's strength,
 * the seed, the encoder) in one Advanced area, closed until opened and remembered in this browser. Its controls stay
 * mounted while it is closed, so what they hold is what Render sends, and its summary says what that is.
 *
 * RETAKE A STRETCH (2026-11-20): the tool's second pane, beside "Apply an effect", when this machine offers the Lab's
 * retake mode: one stretch of a clip's pictures, sound or both regenerated from the words, the rest held
 * (components/rnd/lab/retake-panel.tsx). A clip handed over for a retake opens that pane.
 *
 * EXTEND A CLIP (2026-11-20): the third pane, when this machine offers the Lab's extend mode: new seconds of pictures
 * and sound after a clip's last frame, the clip itself first (components/rnd/lab/extend-panel.tsx). A clip handed over
 * to extend opens that pane.
 *
 * ONE CLIP ACROSS THE THREE PANES (owner, 2026-12-10: "users have to scroll to select new videos"). Each pane is the Lab
 * workbench (lab-workbench.tsx: draft, stage, rail), and the clip chosen in one is the clip of the others when they are
 * next opened: the effect takes any clip, Retake and Extend an upload or a Lab take, and a pane that cannot take the
 * one chosen keeps its own and says why. A clip handed over to a pane still opens that pane with it. Panes stay
 * mounted once opened, so switching never loses a draft.
 */

/* Where the Advanced area's open state is kept, in this browser only. */
const ADVANCED_STORAGE_KEY = "zb.rnd.lab.v2v.advanced";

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

/** One numbered step of the form, as Image → Video and Ladders number theirs. */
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

/** The effect a v2v engine id belongs to: its House id without the CRF-12 suffix. */
function effectOf(engineId: string): string {
  return engineId.replace(/-crf12$/, "");
}

type V2vPane = "effect" | "retake" | "extend";

export function LabVideoToVideoTab({
  offer,
  promptHandoff,
  onPromptHandoffConsumed,
  sourceHandoff,
  onSourceHandoffConsumed,
  retakeOffer,
  offers = [],
  retakeHandoff = null,
  onRetakeHandoffConsumed,
  extendOffer,
  extendHandoff = null,
  onExtendHandoffConsumed,
  onOpenRun,
  onCompare,
  onLadder,
  onBrowse,
}: {
  offer: LabModeOffer;
  promptHandoff?: string | null;
  onPromptHandoffConsumed?: () => void;
  sourceHandoff?: LabSourceChoice | null;
  onSourceHandoffConsumed?: () => void;
  /** The Lab's retake mode as this machine offers it; absent, the tool has only its effects. */
  retakeOffer?: LabModeOffer;
  offers?: readonly LabModeOffer[];
  /** A clip handed over to retake a stretch of: opens the Retake pane with it in step 1. */
  retakeHandoff?: LabSourceChoice | null;
  onRetakeHandoffConsumed?: () => void;
  /** The Lab's extend mode as this machine offers it; absent, the tool has no Extend pane. */
  extendOffer?: LabModeOffer;
  /** A clip handed over to extend: opens the Extend pane with it in step 1. */
  extendHandoff?: LabSourceChoice | null;
  onExtendHandoffConsumed?: () => void;
  onOpenRun?: (runId: string) => void;
  onCompare?: (a: string, b: string) => void;
  onLadder?: (runId: string) => void;
  onBrowse?: (q: string) => void;
}) {
  const [pane, setPane] = useState<V2vPane>("effect");
  const [visited, setVisited] = useState<ReadonlySet<V2vPane>>(() => new Set<V2vPane>(["effect"]));
  useEffect(() => { setVisited((current) => current.has(pane) ? current : new Set([...current, pane])); }, [pane]);
  /* The clip last chosen in any pane, and by which: the others take it when they are next shown (useLabSharedSource). */
  const [shared, setShared] = useState<LabSharedSource | null>(null);
  const share = (from: V2vPane) => (choice: LabSourceChoice) => setShared((current) => ({ choice, from, n: (current?.n ?? 0) + 1 }));
  useEffect(() => {
    if (retakeHandoff && retakeOffer) setPane("retake");
  }, [retakeHandoff, retakeOffer]);
  useEffect(() => {
    if (extendHandoff && extendOffer) setPane("extend");
  }, [extendHandoff, extendOffer]);
  const definitions = LAB_MODES.v2v.engines;
  const offered = offer.engines.filter((engine) => engine.offeredHere);
  const effects = [...new Set(definitions.map((engine) => effectOf(engine.id)))];
  const [source, setSource] = useState<LabSourceChoice | null>(null);
  const [shareNote, clearShareNote] = useLabSharedSource({
    shared, active: pane === "effect", self: "effect", current: source,
    /* An effect takes any clip the other panes can hold. */
    accepts: () => true, apply: setSource, refusal: () => "",
  });
  const chooseSource = (choice: LabSourceChoice | null) => {
    setSource(choice);
    clearShareNote();
    if (choice) share("effect")(choice);
  };
  const [effect, setEffect] = useState<string>(effects.find((id) => offered.some((engine) => engine.id === id)) ?? effects[0] ?? "");
  const [save, setSave] = useState<"house" | "crf12">("house");
  const [prompt, setPrompt] = useState("");
  const [promptSha, setPromptSha] = useState<string | null>(null);
  const [shortSide, setShortSide] = useState<number | null>(null);
  const [strength, setStrength] = useState(1);
  /* Rolled per mount, and null until hydrated: the server's roll is never printed (use-rolled-seed.ts). */
  const [seed, setSeed] = useRolledSeed(() => randomLabSeed());
  const [plan, setPlan] = useState<LabV2vPlan | null>(null);
  /* The request the shown plan answers, so Render names the plan's size only while that plan is the form's own. */
  const [planned, setPlanned] = useState<string | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chains, setChains] = useState<LabChainView[]>([]);
  const [started, setStarted] = useState<string | null>(null);
  const { openId: openChain, choose: chooseChain, now: chainNow } = useLabChainSelection(chains, started);
  const [firstWindowOnly, setFirstWindowOnly] = useState(true);
  /* Closed on the server's paint and for a new user; then as this browser last left it. */
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useEffect(() => { setAdvancedOpen(readAdvancedOpen()); }, []);
  const toggleAdvanced = () => {
    const next = !advancedOpen;
    setAdvancedOpen(next);
    rememberAdvancedOpen(next);
  };

  const engineId = save === "crf12" ? `${effect}-crf12` : effect;
  const definition = definitions.find((engine) => engine.id === engineId) ?? null;
  const engineOffer = offer.engines.find((engine) => engine.id === engineId) ?? null;
  const sizes = definition?.slotChoices?.shortSide ?? [];
  /* The artist's size, or null: the plan then starts at the clip's own, or the closest this machine can hold (clipEffectDefaultSize). */
  const chosenSize = shortSide !== null && sizes.includes(shortSide) ? shortSide : null;

  useEffect(() => {
    if (!promptHandoff) return;
    setPrompt(promptHandoff);
    onPromptHandoffConsumed?.();
  }, [promptHandoff, onPromptHandoffConsumed]);

  useEffect(() => {
    if (!sourceHandoff) return;
    chooseSource(sourceHandoff);
    onSourceHandoffConsumed?.();
  }, [sourceHandoff, onSourceHandoffConsumed]);

  useEffect(() => {
    let cancelled = false;
    void sha256HexOfText(prompt).then((digest) => { if (!cancelled) setPromptSha(digest); });
    return () => { cancelled = true; };
  }, [prompt]);

  const loadChains = async () => {
    try {
      const response = await fetch("/api/lab/v2v", { cache: "no-store" });
      if (!response.ok) return;
      setChains(((await response.json()) as { chains: LabChainView[] }).chains);
    } catch {
      /* the next poll tries again */
    }
  };

  const running = chains.some((chain) => chain.status === "running");
  useEffect(() => {
    void loadChains();
    if (!running) return;
    const timer = setInterval(() => void loadChains(), 5_000);
    return () => clearInterval(timer);
  }, [running]);

  /* While the ceiling is unmeasured only its one watched window runs (lib/lab/lab-windows.ts); the box is offered, and sent, only then. */
  const unmeasured = LAB_MODES.v2v.latentCeiling?.status === "unmeasured";
  const request = source && sizes.length > 0 && seed !== null
    ? { source: source.descriptor, engineId, prompt, shortSide: chosenSize, loraStrength: strength, seed, ...(unmeasured ? { firstWindowOnly } : {}) }
    : null;

  useEffect(() => {
    if (!request) {
      setPlan(null);
      setPlanError(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch("/api/lab/v2v/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) })
        .then(async (response) => {
          if (!response.ok) throw new Error(await readError(response));
          const body = (await response.json()) as { plan: LabV2vPlan };
          if (!cancelled) { setPlan(body.plan); setPlanned(JSON.stringify(request)); setPlanError(null); }
        })
        .catch((cause) => { if (!cancelled) { setPlan(null); setPlanError(cause instanceof Error ? cause.message : String(cause)); } });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [request ? JSON.stringify(request) : null]);

  const current = plan && request && planned === JSON.stringify(request) ? plan : null;
  const plannedSize = current?.slotValues?.shortSide ?? null;
  const size = chosenSize ?? plannedSize;
  const sizeNote = current?.outputSize && !current.refusal ? clipEffectSizeNote(current.source.facts, current.outputSize) : null;
  /* What each size costs this clip: the passes the plan would cut it into, or null where it cannot run. */
  const ceiling = LAB_MODES.v2v.latentCeiling;
  const clipFacts = current && current.source.facts.frames !== null ? { width: current.source.facts.width, height: current.source.facts.height, frames: current.source.facts.frames } : null;
  const passesAt = (value: number): readonly number[] | null => {
    if (!clipFacts || !ceiling || (definition?.evenLatent && !labEvenLatent(clipFacts, value))) return null;
    const cut = labWindowing(clipFacts, value, ceiling);
    return cut.refusal || !cut.plan ? null : cut.plan.map((entry) => labLatentPositions({ ...clipFacts, frames: entry.frames }, value));
  };
  const planTime = current && clipFacts && plannedSize !== null && current.windows.length > 0
    ? clipEffectTimeText(current.windows.map((entry) => labLatentPositions({ ...clipFacts, frames: entry.frames }, plannedSize))) : null;
  const clipOwnSize = current?.defaultShortSide ?? null;

  const render = async () => {
    if (!request || !plan?.planSha256) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/lab/v2v", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...request, shortSide: size, planSha256: plan.planSha256 }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { chain: LabChainView };
      setChains((current) => [body.chain, ...current.filter((chain) => chain.chainId !== body.chain.chainId)]);
      setStarted(body.chain.chainId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  };

  const refusal = !source ? "Choose a clip first." : !engineOffer?.offeredHere ? (engineOffer?.refusal ?? "This effect does not run on this machine.") : planError ?? plan?.refusal ?? null;
  /* While the form is not ready the line under Render names the next step; a real refusal is said in its own words. */
  const nextStep = !source ? "choose the clip in step 1: drop one in, pick a shot's clip or an export, or a Lab take." : !refusal && !plan?.planSha256 ? "checking the plan for this clip…" : null;
  const effectLabel = definitions.find((engine) => engine.id === effect)?.label ?? effect;
  const advancedSummary = (
    <>
      Save, generation size, effect strength, seed and the encoder. Now:{" "}
      <span className="text-fg/80">{save === "crf12" ? "CRF 12 save" : "House save"}</span>
      {" · "}<span className={size === null ? undefined : "font-mono"}>{size === null ? "the clip's own size" : `${size}px`}</span>
      {" · "}<span className="font-mono">{`strength ${strength}`}</span>
      {" · "}<span className="font-mono">{seed === null ? "a seed rolled once the page has loaded" : `seed ${seed}`}</span>
    </>
  );
  const renderBar = (
    <div className="space-y-2">
      {refusal && source && <p className="text-meta text-warm">{refusal}</p>}
      {error && <p className="text-meta text-danger">{error}</p>}
      <button type="button" onClick={() => void render()} disabled={!plan?.planSha256 || submitting} title={refusal ?? nextStep ?? undefined} aria-describedby="lab-v2v-render-plan" className="focusable inline-flex h-10 w-full items-center justify-center rounded-md bg-accent text-sm font-semibold text-bg hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-50">
        {submitting ? "Starting…" : "Render"}
      </button>
      <p id="lab-v2v-render-plan" className="text-2xs leading-relaxed text-muted">
        {nextStep ? <><span className="font-semibold text-accent">Next:</span> {nextStep}</> : null}
        {nextStep ? " " : ""}Each window is its own Run in the one GPU queue, behind any production work, with a recipe read from its receipt. The result is written beside the source with the source&apos;s own audio copied in; the source is never changed.
      </p>
    </div>
  );
  const opened = openChain ? chains.find((chain) => chain.chainId === openChain) ?? null : null;
  const changed = (next: LabChainView) => setChains((current) => current.map((entry) => entry.chainId === next.chainId ? next : entry));
  /* Draft, stage and rail (lab-workbench.tsx): the open job's card with its wipe on the stage, every job as a rail tile. */
  const effectPane = (
    <LabWorkbench id="v2v" draft={(
      <WorkbenchPanel id="lab-v2v-draft" title="Current Draft" stickyFooter footer={renderBar}
        meta={<span className="min-w-0 truncate text-2xs text-muted">{source ? "what Render will send" : "empty: start with a clip"}</span>}>
        <div className="space-y-4">
          <p data-lab-intro className="text-meta leading-relaxed text-fg/90">Makes a new version of a clip you already have, through one effect such as Deblur, Colorize or Day to night: choose the clip, pick the effect, then press Render.</p>

          <div className="space-y-1.5">
            <Step n={1}><SectionLabel>The clip</SectionLabel></Step>
            <LabSourcePicker accept="video" value={source} onChange={chooseSource} idPrefix="lab-v2v-source" />
            {shareNote && <p data-lab-share-note className="text-2xs leading-relaxed text-muted">{shareNote}</p>}
          </div>

          <div className="space-y-1">
            <Step n={2}><label htmlFor="lab-v2v-effect" className={SECTION_LABEL}>The effect</label></Step>
            <Select id="lab-v2v-effect" value={effect} onChange={(event) => { setEffect(event.target.value); setShortSide(null); }}>
              {effects.map((id) => {
                const house = definitions.find((engine) => engine.id === id)!;
                return <option key={id} value={id}>{house.label}</option>;
              })}
            </Select>
            {definition && <p className="text-meta leading-relaxed text-muted">{definition.convention}</p>}
            {!engineOffer?.offeredHere && <p className="text-meta text-warm">{engineOffer?.refusal ?? "Not on this machine."}</p>}
          </div>

          <div className="space-y-1">
            <Step n={3}>
              <label htmlFor="lab-v2v-prompt" className={SECTION_LABEL}>What the effect should do</label>
              <span className="text-2xs text-muted">sent exactly as typed, nothing added</span>
            </Step>
            <textarea id="lab-v2v-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={5} placeholder="Exactly the words the effect should read." className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 text-sm leading-relaxed text-fg placeholder:text-muted/50" />
            <p className="break-all font-mono text-2xs text-muted">{utf8ByteLength(prompt)} bytes · sha256 {promptSha ? promptSha.slice(0, 16) : "…"}</p>
            {definition?.triggerHint && (
              <p className="text-2xs leading-relaxed text-muted/90">
                Trained word: <span className="font-mono text-fg/80">{definition.triggerHint}</span>. Type it yourself if you want it; the Lab never inserts it.
              </p>
            )}
          </div>

          <LabAdvancedArea id="lab-v2v-advanced" open={advancedOpen} onToggle={toggleAdvanced} summary={advancedSummary}>
            <div className="space-y-1">
              <label htmlFor="lab-v2v-save" className={SECTION_LABEL}>Save</label>
              <Select id="lab-v2v-save" value={save} onChange={(event) => setSave(event.target.value === "crf12" ? "crf12" : "house")}>
                <option value="house">House (as production)</option>
                <option value="crf12">CRF 12 (unmeasured)</option>
              </Select>
              <p className="text-2xs leading-relaxed text-muted">House saves the clip exactly as a shot&apos;s effect does; CRF 12 is the same graph saved at higher quality, not yet measured here. <span className="font-mono">{engineOffer?.packages[1]?.packageId ?? engineId}</span></p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label htmlFor="lab-v2v-size" className={SECTION_LABEL}>Size</label>
                <Select id="lab-v2v-size" value={chosenSize ?? ""} onChange={(event) => setShortSide(event.target.value === "" ? null : Number(event.target.value))} inline>
                  <option value="">{clipOwnSize === null ? "Match the clip" : `Match the clip (${clipOwnSize}px)`}</option>
                  {sizes.map((value) => <option key={value} value={value} disabled={clipFacts !== null && passesAt(value) === null}>{clipEffectSizeOption(clipFacts, value, passesAt(value))}</option>)}
                </Select>
              </div>
              <div className="space-y-1">
                <label htmlFor="lab-v2v-strength" className={SECTION_LABEL}>Strength</label>
                <input id="lab-v2v-strength" type="number" min={0.5} max={1.5} step={0.05} value={strength} onChange={(event) => setStrength(Number(event.target.value))} className="focusable w-20 rounded-md border border-line bg-panel-2 px-2 py-1 text-sm text-fg" />
              </div>
              <div className="space-y-1">
                <label htmlFor="lab-v2v-seed" className={SECTION_LABEL}>Seed</label>
                <div className="flex items-center gap-1">
                  <input id="lab-v2v-seed" type="number" min={0} max={2147483647} value={seed ?? ""} onChange={(event) => setSeed(Math.max(0, Math.floor(Number(event.target.value) || 0)))} className="focusable w-32 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-sm text-fg" />
                  <button type="button" onClick={() => setSeed(randomLabSeed())} className="focusable rounded border border-line px-2 py-1 text-meta text-muted hover:text-fg">Roll</button>
                </div>
              </div>
            </div>
            <p className="text-2xs leading-relaxed text-muted">Size is the short side the effect generates at, and the size the result comes back at. It starts at the clip&apos;s own, or the closest the effect offers that this machine can hold; <span className="font-mono">shortSide</span>. Strength is how hard the effect pushes, 1 as trained; <span className="font-mono">loraStrength</span>. Every window binds the one seed.</p>
            {definition && <p className="text-2xs leading-relaxed text-muted/90">The encoder: {definition.encoderDisclosure}</p>}
            {unmeasured && (
              <label className="flex items-start gap-2 text-meta text-fg/90">
                <input id="lab-v2v-first-window" type="checkbox" checked={firstWindowOnly} onChange={(event) => setFirstWindowOnly(event.target.checked)} className="mt-0.5" />
                <span>First window only. The window ceiling is not measured yet, so only the clip&apos;s first window runs, as the one watched measurement; a whole clip is refused until it is measured.</span>
              </label>
            )}
          </LabAdvancedArea>

          {plan && !plan.refusal && (
            <p data-lab-render-plan="ready" className="rounded border border-line/70 bg-bg/40 p-2 text-meta leading-relaxed text-fg/90">
              {plan.firstWindowOnly ? `Render remakes only the first ${plan.windows[0]?.frames ?? 0} of ${plan.source.facts.frames} frames at ${plan.source.facts.width}x${plan.source.facts.height}` : `Render remakes ${plan.source.facts.frames} frames at ${plan.source.facts.width}x${plan.source.facts.height}`}
              {plan.outputSize ? `, generated at ${plan.outputSize.width}x${plan.outputSize.height}` : ""}{`, through ${effectLabel}: `}
              {plan.windows.length === 1 ? "one window, one Run" : `${plan.windows.length} windows of ${plan.windowFrames} frames, crossfaded, one Run each`}.
              <span className="block font-mono text-2xs text-muted">largest window {plan.largestWindowPositions.toLocaleString("en-US")} of {plan.ceiling.positions.toLocaleString("en-US")} latent positions{" "}
                <span className={cn(plan.ceiling.status === "measured" ? "text-good" : "text-warm")}>({plan.ceiling.status})</span></span>
              {sizeNote && (
                <span data-clip-effect-size-note="" className={cn("block", sizeNote.softer && "text-warm")}>{sizeNote.text}{planTime ? ` It takes ${planTime} once it starts; a larger size takes longer.` : ""}
                  {sizeNote.softer && chosenSize !== null && clipOwnSize !== null && clipOwnSize > chosenSize && (
                    <>{" "}<button type="button" onClick={() => setShortSide(null)} className="focusable rounded underline underline-offset-2 hover:text-fg">Use {clipOwnSize}px</button></>
                  )}
                </span>
              )}
              {plan.silentSource && <span className="block text-warm">No audio in this clip: a silent track is derived for the graph (video by stream copy); the result stays silent.</span>}
            </p>
          )}
        </div>
      </WorkbenchPanel>
    )} stage={opened ? (
      <div data-chain-open={opened.chainId} className="space-y-1 xl:flex xl:flex-col xl:space-y-0">
        <LabChainCard chain={opened} onChanged={changed} fitHeight={LAB_STAGE_MEDIA_HEIGHT} />
      </div>
    ) : (
      <EmptyState media title="Your new clip appears here">
        Choose a clip, pick an effect and press Render on the left. Long clips are remade in overlapping windows, each its own Run; when the last one finishes, the finished clip opens here with a before-and-after wipe, and earlier results wait as tiles in the rail beside it. Runs lists them too.
      </EmptyState>
    )} rail={(
      <LabTakesRail
        id="lab-v2v-rail"
        title="Video → Video results"
        items={chains.map((chain) => ({ key: chain.chainId, status: chain.status, words: `${chain.label} ${chain.sourceLabel} ${chain.chainId}`, tile: <LabChainTile chain={chain} selected={chain.chainId === openChain} now={chainNow} onSelect={chooseChain} /> }))}
        selected={openChain}
        onSelect={chooseChain}
        empty="Your effects line up here, newest first. Choose one to open it on the stage."
      />
    )} />
  );
  if (!retakeOffer && !extendOffer) return effectPane;
  const panes: { id: V2vPane; label: string }[] = [{ id: "effect", label: "Apply an effect" }];
  if (retakeOffer) panes.push({ id: "retake", label: "Retake a stretch" });
  if (extendOffer) panes.push({ id: "extend", label: "Extend a clip" });
  /*
   * Every pane visited stays mounted, the others hidden, so a draft half written in one is there on coming back; a pane
   * is first mounted when it is first opened, so opening the tool reads only the pane it shows.
   */
  const mounted = (id: V2vPane) => id === pane || visited.has(id);
  return (
    <SectionTabs label="Video → Video" idPrefix="lab-v2v-pane" tabs={panes} value={pane} onChange={setPane}>
      <div data-lab-v2v-pane="effect" hidden={pane !== "effect"}>{effectPane}</div>
      {retakeOffer && mounted("retake") && (
        <div data-lab-v2v-pane="retake" hidden={pane !== "retake"}>
          <LabRetakePanel offer={retakeOffer} offers={offers} sourceHandoff={retakeHandoff} onSourceHandoffConsumed={onRetakeHandoffConsumed} active={pane === "retake"} sharedSource={shared} onSourceChosen={share("retake")} onOpenRun={onOpenRun} onCompare={onCompare} onLadder={onLadder} onBrowse={onBrowse} />
        </div>
      )}
      {extendOffer && mounted("extend") && (
        <div data-lab-v2v-pane="extend" hidden={pane !== "extend"}>
          <LabExtendPanel offer={extendOffer} offers={offers} sourceHandoff={extendHandoff} onSourceHandoffConsumed={onExtendHandoffConsumed} active={pane === "extend"} sharedSource={shared} onSourceChosen={share("extend")} onOpenRun={onOpenRun} onCompare={onCompare} onLadder={onLadder} onBrowse={onBrowse} />
        </div>
      )}
    </SectionTabs>
  );
}
