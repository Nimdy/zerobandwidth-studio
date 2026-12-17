"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, CONTROL_SURFACE, overlaySurface, PanelTitle, SectionLabel, Select, Spinner, Textarea, TextInput, WELL } from "@/components/ui/primitives";
import { RenderCostChip } from "@/components/production/render-cost-chip";
import { ShotExtendTake } from "@/components/shot-extend-take";
import { changeShotClipEffect, fetchClipEffectsOnThisMachine, fetchShotClipEffects, fetchStoryboardBoard, patchShot, renderAllShots, runShotClipEffect, viewUrl } from "@/lib/api-client";
import { LTX_PACKAGE_LABELS } from "@/lib/comfy/ltx-package-selection";
import { CLIP_EFFECT_DEFAULT_STRENGTH, CLIP_EFFECT_DRAFT_BLANK, CLIP_EFFECT_MAX_STRENGTH, CLIP_EFFECT_MIN_STRENGTH, clipEffect, isClipEffectId, type ClipEffectId } from "@/lib/projects/clip-effects";
import { clipEffectResultSize, clipEffectSizeNote, clipEffectSizeOption, clipEffectTimeText, shotClipEffectDefaultSize, shotClipEffectPasses } from "@/lib/projects/clip-effect-windows";
import {
  EDIT_AI_UNAVAILABLE, EDIT_UPSCALE_LIMIT, editAiIncoming, editBridgeReading, editEffectsReading, editHoldCommands, editLandingAdvisories, editLandingDraft,
  editLandingFormNote, editNewTakeReading, editNewTakeRequests, editQualityPlan, editQualityRequests, editSlowMotionReading, editShotNumber,
  type EditAiContext, type EditAiLane, type EditAiOperationId, type EditAiRequest,
} from "@/lib/projects/edit-ai-operations";
import { editJoinLimits, editTransitionCommands } from "@/lib/projects/edit-sequence-updates";
import type { EditSequence, EditSequencePlan } from "@/lib/projects/edit-sequence";
import type { ShotClipEffectsProjection } from "@/lib/projects/shot-clip-effect-workflow-package-server";
import type { ShotEdit } from "@/lib/projects/contracts";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import type { PromptAdvisory } from "@/lib/projects/prompt-advisories";
import type { EditCommandsOwner } from "@/components/editor/edit-sequence-inspector";
import { cn, randomSeed } from "@/lib/utils";
import { readHostProfile } from "@/lib/system/host-profile-client";

/** What the cut asked for: an operation, on a spine clip (null for the whole cut), stamped so a second ask reopens fresh. */
export interface EditAiOperationAsk { readonly op: EditAiOperationId; readonly instanceId: string | null; readonly at: number }

const TITLES: Readonly<Record<EditAiOperationId, (shot: string) => string>> = {
  bridge: (shot) => `Bridge ${shot} into the next shot`,
  land: (shot) => `Land ${shot} on a picture`,
  "slow-motion": (shot) => `Slow motion · ${shot}`,
  effects: (shot) => `Clip effects · ${shot}`,
  "new-take": (shot) => `A new take of ${shot}`,
  quality: () => "Render the cut at quality",
};

type Outcome = { readonly tone: "good" | "warm" | "danger"; readonly text: string } | null;

/**
 * THE AI OPERATIONS' POPOVERS (spec §4.4, P7). Each gesture on the cut opens one: the bridge on a cut, Land on…, slow
 * motion, the clip effects, a new or longer take or the take itself made longer (beside Range Retake, listed as not in the product), and the
 * whole cut at master size. Each shows what it will do before anything is pressed: the pictures, the words it binds
 * exactly (nothing is added), the lane and machine, the cost from this machine's measured times, and the reason when it
 * is not offered. One labelled press sends the exact requests the reading names to their existing owners; every result
 * is a new take of its shot, and reaches the cut only through the reviewed "Newer take" batch.
 */
export function EditAiOperations({ project, sequence, plan, ask, busy, onClose, onCommands, onProjectUpdated }: {
  project: Project; sequence: EditSequence; plan: EditSequencePlan;
  ask: EditAiOperationAsk | null;
  /** The cut is saving: a free edit waits for it. */
  busy: boolean;
  onClose: () => void;
  onCommands: EditCommandsOwner;
  onProjectUpdated: (project: Project) => void;
}) {
  const [host, setHost] = useState<string | null | undefined>(undefined);
  const [edited, setEdited] = useState<readonly string[] | undefined>(undefined);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    void readHostProfile().then((value) => { if (live) setHost(value); });
    void fetchStoryboardBoard(project.id).then((value) => { if (live) setEdited(value.handEditedPanelIds); }).catch(() => { if (live) setEdited([]); });
    return () => { live = false; };
  }, [ask?.at, project.id]);
  if (!ask) return null;
  const read = host !== undefined && edited !== undefined;
  const context: EditAiContext = { project, sequence, plan, hostProfileId: read ? host : undefined, handEditedPanelIds: edited ?? [] };
  const spine = ask.instanceId ? plan.tracks.flatMap((row) => row.entries).find((entry) => entry.instance.id === ask.instanceId) : null;
  const shot = spine?.source.shotId ? project.shots.find((row) => row.id === spine.source.shotId) ?? null : null;
  const name = shot ? editShotNumber(shot, project.shots) : "this clip";
  const shared = { context, project, onProjectUpdated, onCommands, busy };
  return <section role="dialog" aria-label={TITLES[ask.op](name)} data-aiop={ask.op}
    className={cn(overlaySurface(), "zb-aiop fixed right-4 top-20 z-50 flex max-h-[calc(100dvh-6rem)] w-[min(36rem,calc(100vw-2rem))] flex-col overflow-hidden")}>
    <header className="zb-aiop-head flex items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div className="min-w-0"><SectionLabel as="p" className="zb-aiop-kicker">{ask.op === "quality" ? "The whole cut · GPU" : "AI operation · a new take"}</SectionLabel>
        <PanelTitle as="h2" className="mt-0.5 truncate text-base">{TITLES[ask.op](shot ? `${name} · ${shot.label}` : name)}</PanelTitle></div>
      <Button size="xs" variant="ghost" aria-label="Close the AI operation" onClick={onClose}>✕</Button>
    </header>
    <div key={ask.at} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-xs">
      {!read && <p className="flex items-center gap-2 text-muted"><Spinner /> Reading which machine this is and the board's plan…</p>}
      {(ask.op === "bridge" || ask.op === "land") && ask.instanceId && <BridgeBody {...shared} instanceId={ask.instanceId} mode={ask.op} ready={read} />}
      {ask.op === "slow-motion" && ask.instanceId && <SlowMotionBody {...shared} instanceId={ask.instanceId} ready={read} />}
      {ask.op === "effects" && ask.instanceId && <EffectsBody {...shared} instanceId={ask.instanceId} />}
      {ask.op === "new-take" && ask.instanceId && <NewTakeBody {...shared} instanceId={ask.instanceId} ready={read} />}
      {ask.op === "quality" && <QualityBody {...shared} ready={read} />}
    </div>
    <footer className="zb-aiop-foot border-t border-line px-4 py-2 text-2xs text-muted">Every result is a new take of its shot. The cut changes only when you apply it under “Newer take”; the take it replaces stays in the shot’s stack.</footer>
  </section>;
}

interface BodyProps {
  context: EditAiContext; project: Project; busy: boolean;
  onProjectUpdated: (project: Project) => void; onCommands: EditCommandsOwner;
}

/**
 * ONE PRESS, ITS REQUESTS IN ORDER: a shot's settings first (each one's earlier values kept), then one admission. Where the
 * admission refuses a shot, or anything fails, the settings this press wrote are put back, so a refused press leaves the
 * shot as it was; the reason is shown in the owner's words.
 */
function usePress(project: Project, onProjectUpdated: (project: Project) => void) {
  const [pressing, setPressing] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const inFlight = useRef(false);
  async function restore(projectId: string, applied: readonly { shotId: string; previous: Record<string, unknown> }[]) {
    for (const row of [...applied].reverse()) {
      try { const result = await patchShot(projectId, row.shotId, row.previous as ShotEdit); if (result.project) onProjectUpdated(result.project); } catch { /* said in the outcome */ }
    }
  }
  async function send(id: string, requests: readonly EditAiRequest[], queued: string): Promise<boolean> {
    if (inFlight.current || !requests.length) return false;
    inFlight.current = true; setPressing(id); setOutcome(null);
    const applied: { shotId: string; previous: Record<string, unknown> }[] = [];
    try {
      for (const request of requests) {
        if (request.kind === "patch-shot") {
          const before = project.shots.find((shot) => shot.id === request.shotId) as unknown as Record<string, unknown> | undefined;
          const previous = Object.fromEntries(Object.keys(request.body).map((key) => [key, before?.[key] ?? null]));
          const result = await patchShot(project.id, request.shotId, request.body as ShotEdit);
          applied.push({ shotId: request.shotId, previous });
          if (result.project) onProjectUpdated(result.project);
          continue;
        }
        const result = await renderAllShots(project.id, request.phase, request.shotIds);
        if (result.project) onProjectUpdated(result.project);
        const refused = new Set(result.refused.map((row) => row.shotId));
        const back = applied.filter((row) => refused.has(row.shotId));
        if (back.length) await restore(project.id, back);
        if (result.refused.length) {
          setOutcome({ tone: result.admitted.length ? "warm" : "danger",
            text: `${result.admitted.length ? `Queued ${result.admitted.map((row) => row.label).join(", ")}. ` : ""}Not queued: ${result.refused.map((row) => `${row.label}: ${row.reason}`).join(" ")}${back.length ? " Their settings are back to what they were." : ""}` });
          return result.admitted.length > 0;
        }
      }
      setOutcome({ tone: "good", text: queued });
      return true;
    } catch (cause) {
      await restore(project.id, applied);
      setOutcome({ tone: "danger", text: `${cause instanceof Error ? cause.message : "The press did not finish."}${applied.length ? " Nothing was queued, and the shot's settings are back to what they were." : " Nothing was queued."}` });
      return false;
    } finally { inFlight.current = false; setPressing(null); }
  }
  return { pressing, outcome, setOutcome, send };
}

const QUEUED = (shot: string) => `Queued. ${shot}'s new take lands on top of its stack (◌ while it renders). When it lands it is the shot's take, and the cut offers it under “Newer take”.`;

function OutcomeLine({ outcome }: { outcome: Outcome }) {
  if (!outcome) return null;
  return <p role={outcome.tone === "danger" ? "alert" : "status"} data-aiop-outcome={outcome.tone}
    className={cn("text-xs", outcome.tone === "good" ? "text-good" : outcome.tone === "warm" ? "text-warm" : "text-danger")}>{outcome.text}</p>;
}

function Picture({ refValue, label, tone }: { refValue: ComfyRef | null | undefined; label: string; tone?: "accent" | "magenta" }) {
  return <figure className="min-w-0 flex-1 space-y-1">
    <span className={cn("zb-aiop-frame relative block aspect-video overflow-hidden rounded-md bg-black", tone === "magenta" && "zb-aiop-frame-end")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {refValue ? <img src={viewUrl(refValue, { width: 480 })} alt="" className="absolute inset-0 h-full w-full object-cover" />
        : <span className="absolute inset-0 grid place-items-center text-3xs uppercase tracking-wider text-muted">no still</span>}
    </span>
    <figcaption className="truncate text-2xs text-muted">{label}</figcaption>
  </figure>;
}

/** The words a take binds, exactly as the shot holds them: read-only here, edited on the shot. */
function BoundWords({ words, advisories = [], label = "The words it binds, exactly" }: { words: string; advisories?: readonly PromptAdvisory[]; label?: string }) {
  return <div className="space-y-1.5">
    <SectionLabel as="p">{label}</SectionLabel>
    <p data-aiop-words="" className={cn(WELL, "max-h-28 overflow-y-auto whitespace-pre-wrap px-2.5 py-2 font-mono text-2xs leading-relaxed text-fg")}>{words || "(no words)"}</p>
    <p className="text-2xs text-muted">Bound verbatim; nothing is added at queue time. Change them on the shot (Motion).</p>
    {advisories.map((advisory) => <p key={advisory.code} className="text-2xs text-warm">⚠ {advisory.match ? `“${advisory.match}”: ` : ""}{advisory.message}</p>)}
  </div>;
}

const laneName = (id: string) => (LTX_PACKAGE_LABELS as Readonly<Record<string, string>>)[id] ?? id;
function LaneLine({ lane, shot, project, label }: { lane: EditAiLane | null; shot: Shot; project: Pick<Project, "shots">; label: string }) {
  if (!lane || lane.refusal) return null;
  return <p data-aiop-lane={lane.already ? "already" : "pin"} className="text-2xs text-muted">{lane.already
    ? `${editShotNumber(shot, project.shots)} already renders on ${label} (${laneName(lane.current)}).`
    : `${editShotNumber(shot, project.shots)} renders on ${laneName(lane.current)} now. This press sets its lane to ${label} first; it stays set, and the shot's Motion settings show it.`}</p>;
}

/** The press's row: its cost beside it, always. Each operation's press is its own button, so each is classified on its own. */
function PressRow({ cost, children }: { cost: ReactNode; children: ReactNode }) {
  return <div className="zb-aiop-press flex flex-wrap items-center justify-end gap-2 pt-1">{cost}{children}</div>;
}

/* ─────────────────────────────── the bridge and Land on… ─────────────────────────────── */

const CONTINUITY_WORDS = { "landing-edit": "Continuous · an edit of the opening", "same-view": "Continuous · the same view reframed", "cut-or-dissolve": "Will cut or dissolve" } as const;

function BridgeBody({ context, project, onProjectUpdated, onCommands, busy, instanceId, mode, ready }: BodyProps & { instanceId: string; mode: "bridge" | "land"; ready: boolean }) {
  const reading = editBridgeReading(context, instanceId, mode);
  const { pressing, outcome, send } = usePress(project, onProjectUpdated);
  const { from, to, continuity } = reading;
  const incoming = mode === "bridge" ? editAiIncoming(context, instanceId) : null;
  const limits = incoming ? editJoinLimits(context.plan, incoming.instance.id) : null;
  const [dissolve, setDissolve] = useState(() => String(Math.min(12, limits?.maxDissolveFrames || 12)));
  const frames = Number(dissolve);
  const bridgeOn = from && to ? `a bridge take of ${editShotNumber(from, project.shots)} · lands on ${editShotNumber(to, project.shots)}` : "a bridge take";
  return <div className="space-y-4" data-aiop-bridge={continuity?.kind ?? "refused"}>
    {mode === "land" && <p className="text-muted">The only control here that sets HOW FAR the view travels: the take ends exactly on a picture, so the picture is the amount. The direction stays in the words. The lane takes one landing picture, the still of the next shot in this scene; to land elsewhere, make that still the framing you want.</p>}
    {from && <div className="flex items-stretch gap-2">
      <Picture refValue={from.keyframe} label={`Opens on ${editShotNumber(from, project.shots)} · ${from.label}`} />
      <span aria-hidden className={cn("self-center text-lg", continuity && continuity.kind !== "cut-or-dissolve" ? "zb-aiop-arrow" : "text-muted")}>{continuity && continuity.kind !== "cut-or-dissolve" ? "⟿" : "│"}</span>
      {/* What the take would land on; where the cut plays another shot (another scene, another order), that shot, said as a cut. */}
      {mode === "bridge" && reading.incoming && reading.incoming.id !== to?.id
        ? <Picture refValue={reading.incoming.keyframe} label={`After the cut: ${editShotNumber(reading.incoming, project.shots)} · ${reading.incoming.label} · no bridge`} />
        : <Picture refValue={to?.keyframe} label={to ? `Lands on ${editShotNumber(to, project.shots)} · ${to.label}` : "Nothing to land on"} tone="magenta" />}
    </div>}
    {reading.refusal && <p role="note" data-aiop-refusal="" className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-2 text-warm">{reading.refusal}</p>}
    {continuity && <div className="space-y-1">
      <span data-aiop-continuity={continuity.kind} className={cn("zb-aiop-badge inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-semibold", continuity.kind === "cut-or-dissolve" ? "zb-aiop-badge-warm" : "zb-aiop-badge-good")}>
        <span aria-hidden className="size-1.5 rounded-full bg-current" />{CONTINUITY_WORDS[continuity.kind]}</span>
      <p className="text-fg/85">{continuity.words}</p>
    </div>}
    {reading.adopted && <p className="text-2xs text-warm">{reading.adopted}</p>}
    {reading.notes.map((note) => <p key={note} className="text-2xs text-warm">{note}</p>)}
    {from && to && !reading.refusal && continuity?.kind !== "cut-or-dissolve" && <>
      <BoundWords words={reading.words} advisories={reading.advisories} />
      <LaneLine lane={reading.lane} shot={from} project={project} label="the bridge lane" />
      <PressRow cost={<RenderCostChip medium="clip" lengthSeconds={reading.lengthSeconds} />}>
        <Button size="sm" variant="primary" disabled={!ready || pressing !== null || !reading.requests.length} onClick={() => void send("bridge", reading.requests, QUEUED(editShotNumber(from, project.shots)))}>{pressing === "bridge" ? <Spinner /> : null}{`Make ${bridgeOn}`}</Button>
      </PressRow>
    </>}
    {continuity?.kind === "cut-or-dissolve" && from && to && <div className="space-y-3" data-aiop-instead="">
      <SectionLabel as="p">Instead</SectionLabel>
      {mode === "bridge" && incoming && limits && <div className={cn(WELL, "space-y-2 p-2.5")}>
        <p className="font-medium text-fg">A dissolve into {editShotNumber(to, project.shots)} · no GPU</p>
        {limits.maxDissolveFrames > 0 ? <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-2xs text-muted">Frames<input aria-label="Dissolve frames instead of a bridge" type="number" min={1} max={limits.maxDissolveFrames} step={1} value={dissolve}
            className={cn(CONTROL_SURFACE, "w-16 p-1 text-xs text-fg")} onChange={(event) => setDissolve(event.target.value)} /> of up to {limits.maxDissolveFrames}</label>
          <Button size="sm" disabled={busy || !Number.isSafeInteger(frames) || frames < 1 || frames > limits.maxDissolveFrames}
            onClick={() => void onCommands(editTransitionCommands(context.plan, incoming.instance.id, "dissolve", frames, true), `Dissolve ${frames} f`)}>Dissolve {Number.isSafeInteger(frames) ? frames : "…"} f into {editShotNumber(to, project.shots)}</Button>
        </div> : <p className="text-2xs text-muted">No dissolve fits here: {editShotNumber(to, project.shots)} has no footage before its In to blend from.</p>}
      </div>}
      {reading.landingEdit && (reading.landingEdit.offered
        ? <LandingEdit project={project} from={from} to={to} onProjectUpdated={onProjectUpdated} ready={ready} />
        : <p className="text-2xs text-muted">{reading.landingEdit.refusal}</p>)}
    </div>}
    <OutcomeLine outcome={outcome} />
  </div>;
}

/**
 * MAKE THE NEXT STILL AN EDIT OF THIS ONE, through the still direction's own preview and acceptance and the shot's
 * own admission. The instruction is the artist's words, verbatim; the preview shows them and the picture they edit, and
 * the press accepts exactly that preview and draws the still.
 */
function LandingEdit({ project, from, to, onProjectUpdated, ready }: { project: Project; from: Shot; to: Shot; onProjectUpdated: (project: Project) => void; ready: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<{ readonly expected: string; readonly previewSha256: string; readonly exactInstruction: string; readonly opening: ComfyRef | null } | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { pressing, outcome, send } = usePress(project, onProjectUpdated);
  const route = `/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(to.id)}/still-direction`;
  const advisories = editLandingAdvisories(text), form = editLandingFormNote(text);
  async function previewIt() {
    setReading(true); setError(null); setPreview(null);
    try {
      const current = await fetch(route, { cache: "no-store" });
      const state = await current.json() as { expected?: string; options?: { landing?: { shotId: string } }; error?: string };
      if (!current.ok || !state.expected) throw new Error(state.error ?? "The still direction could not be read.");
      if (state.options?.landing?.shotId !== from.id) throw new Error(`${editShotNumber(to, project.shots)} has no landing to edit from ${editShotNumber(from, project.shots)} right now: the shot before it in its scene needs a still a Run drew.`);
      const response = await fetch(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expected: state.expected, draft: editLandingDraft(text) }) });
      const body = await response.json() as { preview?: { expected: string; previewSha256: string; direction: { exactInstruction: string; inputs: readonly { ref: ComfyRef }[] } }; error?: string };
      if (!response.ok || !body.preview) throw new Error(body.error ?? "The preview was refused.");
      setPreview({ expected: body.preview.expected, previewSha256: body.preview.previewSha256, exactInstruction: body.preview.direction.exactInstruction, opening: body.preview.direction.inputs[0]?.ref ?? null });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The preview was refused."); }
    finally { setReading(false); }
  }
  async function acceptAndDraw() {
    if (!preview) return;
    setError(null);
    try {
      const response = await fetch(route, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expected: preview.expected, draft: editLandingDraft(text), previewSha256: preview.previewSha256 }) });
      const body = await response.json() as { project?: Project; error?: string };
      if (!response.ok) throw new Error(body.error ?? "The direction was not accepted.");
      if (body.project) onProjectUpdated(body.project);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The direction was not accepted."); return; }
    await send("landing", [{ kind: "render", phase: "keyframes", shotIds: [to.id] }],
      `Accepted, and ${editShotNumber(to, project.shots)}'s still is queued as an edit of ${editShotNumber(from, project.shots)}'s. When it lands the bridge here reads as continuous; ${editShotNumber(to, project.shots)}'s earlier still stays in its stack.`);
    setPreview(null);
  }
  if (!open) return <div className={cn(WELL, "space-y-1.5 p-2.5")}>
    <p className="font-medium text-fg">Make {editShotNumber(to, project.shots)}’s still an edit of {editShotNumber(from, project.shots)}’s · GPU · 1 still</p>
    <p className="text-2xs text-muted">Then the bridge changes only what the edit changes and transforms in place. You write the change; the preview shows the exact words and the picture they edit before anything is drawn.</p>
    <Button size="sm" onClick={() => setOpen(true)}>Write the change…</Button>
  </div>;
  return <div className={cn(WELL, "space-y-2.5 p-2.5")} data-aiop-landing="">
    <p className="font-medium text-fg">{editShotNumber(to, project.shots)}’s still, as an edit of {editShotNumber(from, project.shots)}’s</p>
    <label className="block space-y-1"><span className="text-2xs text-muted">The instruction (bound exactly as written)</span>
      <Textarea aria-label="Landing still instruction" rows={4} value={text} placeholder="The lamp on the console is now lit, its glass glowing amber. The console, the chair and the window stay exactly as they are."
        onChange={(event) => { setText(event.target.value); setPreview(null); }} /></label>
    {form && <p className="text-2xs text-warm">{form}</p>}
    {advisories.map((advisory) => <p key={advisory.code} className="text-2xs text-warm">⚠ {advisory.match ? `“${advisory.match}”: ` : ""}{advisory.message}</p>)}
    <p className="text-2xs text-muted">No camera words: both ends are one composition. A person as the thing that changes is unmeasured.</p>
    {!preview ? <div className="flex justify-end"><Button size="sm" disabled={!ready || reading || !text.trim()} onClick={() => void previewIt()}>{reading ? <Spinner /> : null}Preview the exact instruction</Button></div>
      : <div className="space-y-2" data-aiop-landing-preview="">
        <div className="flex items-start gap-2">
          <div className="w-32 shrink-0"><Picture refValue={preview.opening} label={`edits ${editShotNumber(from, project.shots)}'s still`} /></div>
          <p data-aiop-words="" className={cn(WELL, "min-w-0 flex-1 whitespace-pre-wrap px-2.5 py-2 font-mono text-2xs leading-relaxed text-fg")}>{preview.exactInstruction}</p>
        </div>
        <PressRow cost={<RenderCostChip medium="still" />}>
          <Button size="sm" variant="primary" disabled={pressing !== null} onClick={() => void acceptAndDraw()}>{pressing === "landing" ? <Spinner /> : null}{`Accept and draw ${editShotNumber(to, project.shots)}'s still`}</Button>
        </PressRow>
      </div>}
    {error && <p role="alert" className="text-2xs text-danger">{error}</p>}
    <OutcomeLine outcome={outcome} />
  </div>;
}

/* ─────────────────────────────── slow motion ─────────────────────────────── */

function SlowMotionBody({ context, project, onProjectUpdated, instanceId, ready }: BodyProps & { instanceId: string; ready: boolean }) {
  const reading = editSlowMotionReading(context, instanceId);
  const { pressing, outcome, send } = usePress(project, onProjectUpdated);
  const shot = reading.shot;
  return <div className="space-y-4" data-aiop-slow="">
    <p className="text-muted">Smooth slow motion as a new take: the action renders as though filmed faster while the take keeps its length and plays at normal speed. The cut’s Speed control repeats frames instead, with no GPU.</p>
    {shot && <div className="flex items-start gap-3"><div className="w-48 shrink-0"><Picture refValue={shot.keyframe} label={`Opens on ${editShotNumber(shot, project.shots)}'s still`} /></div>
      <p className="min-w-0 text-2xs text-fg/85" data-aiop-speed="">{reading.speedWords}</p></div>}
    {reading.refusal && <p role="note" data-aiop-refusal="" className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-2 text-warm">{reading.refusal}</p>}
    {reading.warnings.map((warning) => <p key={warning} className="text-2xs text-warm">⚠ {warning}</p>)}
    {reading.notes.map((note) => <p key={note} className="text-2xs text-warm">{note}</p>)}
    {shot && !reading.refusal && <>
      <BoundWords words={reading.words} />
      <LaneLine lane={reading.lane} shot={shot} project={project} label="the slow-motion lane" />
      <PressRow cost={<RenderCostChip medium="clip" lengthSeconds={reading.lengthSeconds} />}>
        <Button size="sm" variant="primary" disabled={!ready || pressing !== null || !reading.requests.length} onClick={() => void send("slow", reading.requests, QUEUED(editShotNumber(shot, project.shots)))}>{pressing === "slow" ? <Spinner /> : null}{`Make a slow-motion take of ${editShotNumber(shot, project.shots)}`}</Button>
      </PressRow>
    </>}
    <OutcomeLine outcome={outcome} />
  </div>;
}

/* ─────────────────────────────── clip effects ─────────────────────────────── */

let machineEffects: Promise<readonly ClipEffectId[]> | null = null;
function effectsOnThisMachine(): Promise<readonly ClipEffectId[]> {
  machineEffects ??= fetchClipEffectsOnThisMachine().catch(() => { machineEffects = null; return []; });
  return machineEffects;
}

function EffectsBody({ context, project, onProjectUpdated, instanceId }: BodyProps & { instanceId: string }) {
  const [here, setHere] = useState<readonly ClipEffectId[] | undefined>(undefined);
  const [projection, setProjection] = useState<ShotClipEffectsProjection | null>(null);
  const [effectId, setEffectId] = useState<ClipEffectId | null>(null);
  const [instruction, setInstruction] = useState("");
  /* Null until the artist picks one: the size then follows the take's own (clipEffectDefaultSize). */
  const [chosenSize, setChosenSize] = useState<number | null>(null);
  const [strength, setStrength] = useState(String(CLIP_EFFECT_DEFAULT_STRENGTH));
  const reading = editEffectsReading(context, instanceId, here);
  const shot = reading.shot;
  const [seed, setSeed] = useState(String(shot?.seed ?? 42));
  const [pressing, setPressing] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  useEffect(() => {
    let live = true;
    void effectsOnThisMachine().then((list) => { if (live) setHere(list); });
    if (shot) void fetchShotClipEffects(project.id, shot.id).then((value) => { if (live) setProjection(value); }).catch(() => {});
    return () => { live = false; };
  }, [project.id, shot?.id]);
  const effect = clipEffect(effectId);
  const clipSize = projection?.clipSize ?? null;
  const shortSide = chosenSize ?? (effect ? shotClipEffectDefaultSize(effect, clipSize) : null);
  const passes = effect && clipSize && shortSide !== null ? shotClipEffectPasses(effect, clipSize, shortSide) : null;
  const sizeNote = clipSize && shortSide !== null ? clipEffectSizeNote(clipSize, clipEffectResultSize(clipSize, shortSide)) : null;
  const blank = instruction.includes(CLIP_EFFECT_DRAFT_BLANK);
  const strengthValue = Number(strength), seedValue = Number(seed);
  const valid = !!effect && shortSide !== null && instruction.trim().length > 0 && !blank
    && Number.isFinite(strengthValue) && strengthValue >= CLIP_EFFECT_MIN_STRENGTH && strengthValue <= CLIP_EFFECT_MAX_STRENGTH && Number.isSafeInteger(seedValue) && seedValue >= 0;
  async function act(id: string, work: () => Promise<string>) {
    if (pressing) return;
    setPressing(id); setOutcome(null);
    try { setOutcome({ tone: "good", text: await work() }); }
    catch (cause) { setOutcome({ tone: "danger", text: cause instanceof Error ? cause.message : "The effect was refused." }); }
    finally { setPressing(null); }
  }
  function choose(next: ClipEffectId) {
    const entry = clipEffect(next);
    if (!entry) return;
    setEffectId(next); setChosenSize(null); setInstruction(entry.draft(reading.scene));
  }
  return <div className="space-y-4" data-aiop-effects="">
    <p className="text-muted">An effect regenerates the shot’s take with the take itself as its guide, so what is in it and how it moves stay while one quality changes. The result is a candidate beside the shot: it becomes the shot’s take only when you use it.</p>
    {reading.refusal && <p role="note" data-aiop-refusal="" className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-2 text-warm">{reading.refusal}</p>}
    {reading.notes.map((note) => <p key={note} className="text-2xs text-warm">{note}</p>)}
    {shot && !reading.refusal && <>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1"><span className="text-2xs text-muted">Effect</span>
          <Select aria-label="Clip effect for this take" value={effectId ?? ""} onChange={(event) => { if (isClipEffectId(event.target.value)) choose(event.target.value); }}>
            <option value="" disabled>Choose an effect</option>
            {reading.offered.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </Select></label>
        {effect && <label className="space-y-1"><span className="text-2xs text-muted">Size (shorter side)</span>
          <Select aria-label="Clip effect size for this take" value={String(shortSide ?? "")} onChange={(event) => { const next = Number(event.target.value); if (effect.sizes.includes(next)) setChosenSize(next); }}>
            {effect.sizes.map((size) => {
                    const passes = clipSize ? shotClipEffectPasses(effect, clipSize, size) : null;
                    return <option key={size} value={size} disabled={clipSize !== null && !passes}>{clipEffectSizeOption(clipSize, size, passes)}</option>;
                  })}
          </Select></label>}
      </div>
      {effect && <>
        {sizeNote && <p data-clip-effect-size-note="" className={cn("text-2xs", sizeNote.softer ? "text-warm" : "text-fg/80")}>{sizeNote.text}{passes ? ` It takes ${clipEffectTimeText(passes)} once it starts; a larger size takes longer.` : ""}</p>}
        <p className="text-2xs text-muted">{effect.hint} {effect.sizeHint}</p>
        {effect.id === "pixel-upscaler-x2" && <p data-aiop-upscale-limit="" className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-2 text-warm">{EDIT_UPSCALE_LIMIT}</p>}
        <label className="block space-y-1"><span className="text-2xs text-muted">Instruction (sent exactly as written; drafted from the model card and the shot’s words)</span>
          <Textarea aria-label="Clip effect instruction for this take" rows={5} value={instruction} onChange={(event) => setInstruction(event.target.value)} /></label>
        {blank && <p className="text-2xs text-warm">Replace {CLIP_EFFECT_DRAFT_BLANK}: only you can say what belongs there.</p>}
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1"><span className="text-2xs text-muted">Strength</span>
            <TextInput aria-label="Clip effect strength for this take" type="number" step="0.05" min={CLIP_EFFECT_MIN_STRENGTH} max={CLIP_EFFECT_MAX_STRENGTH} className="w-24" value={strength} onChange={(event) => setStrength(event.target.value)} /></label>
          <label className="space-y-1"><span className="text-2xs text-muted">Seed</span>
            <TextInput aria-label="Clip effect seed for this take" type="number" min={0} step={1} className="w-32" value={seed} onChange={(event) => setSeed(event.target.value)} /></label>
        </div>
        <PressRow cost={<RenderCostChip medium="clip" lengthSeconds={reading.lengthSeconds} unmeasuredLane="a clip effect" />}>
          <Button size="sm" variant="primary" disabled={!valid || pressing !== null || !!projection?.running} title={projection?.running ? "An effect is already queued or rendering for this shot." : undefined}
            onClick={() => void act("run", async () => {
              setProjection(await runShotClipEffect(project.id, shot.id, { effectId: effect.id, instruction, seed: seedValue, shortSide: shortSide!, loraStrength: strengthValue }));
              return `Queued ${effect.label}. The result appears below as a candidate; use it to make it ${editShotNumber(shot, project.shots)}'s take.`;
            })}>{pressing === "run" ? <Spinner /> : null}{`Run ${effect.label} on ${editShotNumber(shot, project.shots)}'s take`}</Button>
        </PressRow>
      </>}
      {projection && projection.candidates.length > 0 && <div className="space-y-1.5" data-aiop-candidates="">
        <SectionLabel as="p">{editShotNumber(shot, project.shots)}’s effect results</SectionLabel>
        <ul className="space-y-1.5">{projection.candidates.slice(0, 6).map((candidate) => <li key={candidate.id} className={cn(WELL, "flex flex-wrap items-center gap-2 px-2.5 py-1.5")}>
          <span className="font-medium text-fg">{candidate.effectLabel}</span>
          <span className="text-2xs text-muted">{candidate.state === "completed" ? "finished" : candidate.state}{candidate.shortSide ? ` · ${candidate.shortSide}px` : ""}{candidate.inUse ? " · the shot's take" : ""}{!candidate.fromCurrentClip && !candidate.inUse ? " · made from an earlier take" : ""}</span>
          {candidate.state === "completed" && !candidate.inUse && <Button size="xs" className="ml-auto" disabled={pressing !== null}
            onClick={() => void act(`use:${candidate.id}`, async () => {
              const result = await changeShotClipEffect(project.id, shot.id, candidate.id, "use");
              setProjection(result);
              if (result.shot) onProjectUpdated({ ...project, shots: project.shots.map((row) => row.id === result.shot!.id ? result.shot! : row) });
              return `${candidate.effectLabel} is ${editShotNumber(shot, project.shots)}'s take now. The cut offers it under “Newer take”; nothing in the cut changed.`;
            })}>{pressing === `use:${candidate.id}` ? <Spinner /> : null}{`Use as ${editShotNumber(shot, project.shots)}’s take`}</Button>}
        </li>)}</ul>
      </div>}
    </>}
    <OutcomeLine outcome={outcome} />
  </div>;
}

/* ─────────────────────────────── a new take, a longer one, a hold ─────────────────────────────── */

function NewTakeBody({ context, project, onProjectUpdated, onCommands, busy, instanceId, ready }: BodyProps & { instanceId: string; ready: boolean }) {
  const reading = editNewTakeReading(context, instanceId);
  const { pressing, outcome, send } = usePress(project, onProjectUpdated);
  const shot = reading.shot;
  const [seed] = useState(() => randomSeed());
  const [seconds, setSeconds] = useState(() => String(Math.min(reading.longest, Number(((shot?.durationSeconds ?? 4) + 2).toFixed(2)))));
  const [hold, setHold] = useState("1");
  const [holdError, setHoldError] = useState<string | null>(null);
  const longer = Number(seconds), holdFrames = Math.round(Number(hold) * context.sequence.fps);
  const longerValid = !!shot && Number.isFinite(longer) && longer > shot.durationSeconds && longer <= reading.longest;
  return <div className="space-y-4" data-aiop-newtake="">
    <div className="space-y-1.5" data-aiop-unavailable="">
      {EDIT_AI_UNAVAILABLE.map((row) => <div key={row.id} data-aiop-unavailable-op={row.id} className={cn(WELL, "space-y-0.5 px-2.5 py-2")}>
        <p className="flex flex-wrap items-center gap-2"><span className="font-medium text-fg">{row.label}</span><span className="zb-aiop-badge zb-aiop-badge-muted rounded-full px-2 py-0.5 text-3xs font-semibold uppercase tracking-wider">not in the product</span></p>
        <p className="text-2xs text-muted">{row.why} Instead: {row.instead}.</p>
      </div>)}
    </div>
    {reading.refusal && <p role="note" data-aiop-refusal="" className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-2 text-warm">{reading.refusal}</p>}
    {reading.notes.map((note) => <p key={note} className="text-2xs text-warm">{note}</p>)}
    {shot && !reading.refusal && <>
      <BoundWords words={reading.words} />
      <div className={cn(WELL, "space-y-1.5 p-2.5")} data-aiop-alternative="new-take">
        <p className="font-medium text-fg">A new take of the whole shot</p>
        <p className="text-2xs text-muted">The same still, words and lane with a new seed, {seed}: a different take. The shot’s seed becomes {seed}.</p>
        <PressRow cost={<RenderCostChip medium="clip" lengthSeconds={shot.durationSeconds} />}>
          <Button size="sm" variant="primary" disabled={!ready || pressing !== null} onClick={() => void send("new", editNewTakeRequests(shot.id, seed), QUEUED(editShotNumber(shot, project.shots)))}>{pressing === "new" ? <Spinner /> : null}{`New take of ${editShotNumber(shot, project.shots)} · seed ${seed}`}</Button>
        </PressRow>
      </div>
      <div className={cn(WELL, "space-y-1.5 p-2.5")} data-aiop-alternative="longer">
        <p className="font-medium text-fg">A new longer take</p>
        {reading.longerRefusal ? <p className="text-2xs text-muted">{reading.longerRefusal}</p> : <>
          <label className="flex flex-wrap items-center gap-2 text-2xs text-muted">Length
            <input aria-label="Longer take seconds" type="number" min={shot.durationSeconds} max={reading.longest} step={0.5} value={seconds} className={cn(CONTROL_SURFACE, "w-20 p-1 text-xs text-fg")} onChange={(event) => setSeconds(event.target.value)} />
            s · now {shot.durationSeconds.toFixed(2)} s · up to {reading.longest} s, the longest take LTX 2.5 makes</label>
          <p className="text-2xs text-muted">The shot’s length becomes {longerValid ? longer : "…"} s and its seed {seed}. Its words describe the whole take: a longer one may need more to happen.</p>
          <PressRow cost={<RenderCostChip medium="clip" lengthSeconds={longerValid ? longer : null} />}>
            <Button size="sm" variant="primary" disabled={!ready || pressing !== null || !longerValid} onClick={() => void send("longer", editNewTakeRequests(shot.id, seed, longer), QUEUED(editShotNumber(shot, project.shots)))}>{pressing === "longer" ? <Spinner /> : null}{`New ${longerValid ? longer.toFixed(1) : "…"} s take of ${editShotNumber(shot, project.shots)}`}</Button>
          </PressRow>
        </>}
      </div>
    </>}
    {shot?.clip && !reading.refusal && <ShotExtendTake projectId={project.id} shot={shot} disabled={busy}
      onShotUpdated={(next) => onProjectUpdated({ ...project, shots: project.shots.map((row) => row.id === next.id ? next : row) })} />}
    <div className={cn(WELL, "space-y-1.5 p-2.5")} data-aiop-alternative="hold">
      <p className="font-medium text-fg">Hold the last frame · free, no GPU</p>
      <p className="text-2xs text-muted">The picture holds its last frame; what follows on the picture track moves on with its sound. Its own sound stops at Out.</p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <label className="mr-auto flex items-center gap-1.5 text-2xs text-muted">Hold<input aria-label="Hold the last frame seconds" type="number" min={0.04} step={0.25} value={hold} className={cn(CONTROL_SURFACE, "w-16 p-1 text-xs text-fg")} onChange={(event) => setHold(event.target.value)} />s · {Number.isSafeInteger(holdFrames) && holdFrames > 0 ? `${holdFrames} f` : "…"}</label>
        <Button size="sm" disabled={busy || !Number.isSafeInteger(holdFrames) || holdFrames <= 0} onClick={() => {
          setHoldError(null);
          try { void onCommands(editHoldCommands(context.sequence, instanceId, holdFrames), "Hold the last frame"); }
          catch (cause) { setHoldError(cause instanceof Error ? cause.message : "The hold does not fit here."); }
        }}>Hold the last frame {Number.isFinite(Number(hold)) ? Number(hold) : "…"} s</Button>
      </div>
      {holdError && <p role="alert" className="text-2xs text-danger">{holdError}</p>}
    </div>
    <OutcomeLine outcome={outcome} />
  </div>;
}

/* ─────────────────────────────── the whole cut at master size ─────────────────────────────── */

function QualityBody({ context, project, onProjectUpdated, ready }: BodyProps & { ready: boolean }) {
  const plan = editQualityPlan(context);
  const { pressing, outcome, send } = usePress(project, onProjectUpdated);
  const [skip, setSkip] = useState<readonly string[]>([]);
  const chosen = plan.offered.filter((id) => !skip.includes(id));
  const seconds = plan.rows.filter((row) => chosen.includes(row.shot.id)).reduce((sum, row) => sum + row.shot.durationSeconds, 0);
  const requests = editQualityRequests(plan, chosen);
  return <div className="space-y-4" data-aiop-quality="">
    <p className="text-muted">Every pick the cut plays, re-rendered at {plan.master} as a new take of its shot, through the render budgets the shots already use. A pick already set to master size is left out: the same seed and settings would draw the same take.</p>
    <ul className="space-y-1.5" aria-label="The cut's picks">
      {plan.rows.map((row) => <li key={row.shot.id} data-aiop-pick={row.atMaster ? "master" : row.refusal ? "refused" : "offered"} className={cn(WELL, "flex items-start gap-2 px-2.5 py-1.5")}>
        {!row.atMaster && !row.refusal ? <input type="checkbox" className="mt-0.5" aria-label={`Render ${editShotNumber(row.shot, project.shots)} at master size`} checked={!skip.includes(row.shot.id)}
          onChange={() => setSkip((list) => list.includes(row.shot.id) ? list.filter((id) => id !== row.shot.id) : [...list, row.shot.id])} /> : <span aria-hidden className="mt-0.5 w-3.5 text-center text-muted">{row.atMaster ? "✓" : "—"}</span>}
        <span className="min-w-0"><span className="font-medium text-fg">{editShotNumber(row.shot, project.shots)} {row.shot.label}</span>
          <span className="block text-2xs text-muted">{row.atMaster ? `already at master size · ${row.now}` : `now ${row.now} → master size${row.laneChange ? `; its lane ${row.laneChange}` : ""}`} · {row.shot.durationSeconds.toFixed(1)} s</span>
          {row.refusal && <span className="block text-2xs text-warm">{row.refusal}</span>}
          {!row.atMaster && row.notes.map((note) => <span key={note} className="block text-2xs text-warm">{note}</span>)}</span>
      </li>)}
    </ul>
    {plan.offered.length === 0 ? <p className="text-muted" data-aiop-quality-none="">{plan.rows.length ? "Every pick the cut plays is already set to master size, or cannot render now (said above). Nothing to render." : "The cut plays no shot's take on its picture track."}</p>
      : <>
        <p className="text-2xs text-muted">Each chosen shot’s render size is set to master size first (and stays set); then one admission queues them all, in the cut’s order.</p>
        <PressRow cost={<span className="flex flex-wrap items-center gap-2"><span className="text-2xs text-muted">{seconds.toFixed(1)} s of picture in all</span><RenderCostChip medium="clip" count={Math.max(1, chosen.length)} /></span>}>
          <Button size="sm" variant="primary" disabled={!ready || pressing !== null || !requests.length}
            onClick={() => void send("quality", requests, `Queued ${chosen.length} new take${chosen.length === 1 ? "" : "s"} at master size, in the cut's order. Each lands on top of its shot's stack, and the cut offers them under “Newer take”.`)}>{pressing === "quality" ? <Spinner /> : null}{`Render ${chosen.length} pick${chosen.length === 1 ? "" : "s"} at master size`}</Button>
        </PressRow>
      </>}
    <OutcomeLine outcome={outcome} />
  </div>;
}
