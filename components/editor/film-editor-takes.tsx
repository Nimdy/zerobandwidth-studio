"use client";

import { useState, type CSSProperties } from "react";
import { Button, PanelTitle, SectionLabel, Spinner, overlaySurface } from "@/components/ui/primitives";
import { Portal } from "@/components/ui/portal";
import { ShotTakeStack } from "@/components/production/take-stack";
import { RenderCostChip } from "@/components/production/render-cost-chip";
import { ShotExtendTake } from "@/components/shot-extend-take";
import { ShotRetakeTake } from "@/components/shot-retake-take";
import { FilmMultishotTake } from "@/components/editor/film-multishot-take";
import { FE_ICON } from "@/components/editor/film-editor-parts";
import type { FilmEditorTimelineView } from "@/components/editor/film-editor-timeline";
import { patchShot, renderAllShots, viewUrl } from "@/lib/api-client";
import { EDIT_UPSCALE_LIMIT, editAiMotionWords, editNewTakeRequests, type EditAiOperationId } from "@/lib/projects/edit-ai-operations";
import type { FilmEditorModel, FilmEditorShot } from "@/lib/projects/film-editor-model";
import type { Project, Shot } from "@/lib/projects/types";
import { cn, randomSeed } from "@/lib/utils";

type Anchor = { readonly left: number; readonly top: number; readonly bottom: number };

/** P7's popovers start from the shot's clip in the cut: the instance of the shot there, or why there is none. */
export interface FilmEditorAi {
  /** The shot's clip instance in the cut, or the reason P7's popovers cannot open on it. */
  readonly instanceOf: (shotId: string) => { readonly instanceId: string } | { readonly refusal: string };
  readonly open: (op: EditAiOperationId, instanceId: string | null) => void;
  /** The film has a cut, so the whole-cut operations can open. */
  readonly hasCut: boolean;
}

/** Where a non-modal popover floats: over its anchor when there is room, else under it, never past the window. */
function placement(anchor: Anchor, width: number, size?: { readonly width: number; readonly height: number } | null): CSSProperties {
  const view = size ?? (typeof window !== "undefined" && window.innerWidth ? { width: window.innerWidth, height: window.innerHeight || 1080 } : { width: 1920, height: 1080 });
  const left = Math.max(16, Math.min(anchor.left, view.width - width - 16));
  return anchor.top > view.height * 0.45 ? { left, bottom: view.height - anchor.top + 10, maxHeight: Math.max(240, anchor.top - 26) } : { left, top: anchor.bottom + 10, maxHeight: Math.max(240, view.height - anchor.bottom - 26) };
}

/**
 * A SLOT'S TAKE STACK, NON-MODAL (spec §3; the prototype's popover): P4's take stack of the shot (every still or clip it
 * has had, read from its Runs, with Use this take and Stop where they apply), and what more the GPU can make of it, each a
 * new labelled take behind its own press with its cost: New take, Bridge, Speed, Upscale ×2 and the cut at quality open
 * P7's popovers on the shot's clip in the cut; with no cut, New take is the shot's own admission, and the rest say why.
 * "Retake a stretch" redraws one stretch of the take, pictures only, and "Make this shot longer" carries it on past its
 * last frame (both DGX Spark). The
 * timeline keeps playing under it.
 */
export function FilmEditorTakePopover({ project, shot, row, anchor, ai, onClose, onShotUpdated, onProjectUpdated, inPlace = false, view = null }: {
  project: Project;
  shot: Shot;
  row: FilmEditorShot;
  anchor: Anchor;
  ai: FilmEditorAi;
  onClose: () => void;
  onShotUpdated: (shot: Shot) => void;
  onProjectUpdated: (project: Project) => void;
  /** Rendered where it stands (inside the popped-out monitor's window) rather than portalled to this page's body. */
  inPlace?: boolean;
  /** The size of the window it floats in, when that is not this page's (the pop-out). */
  view?: { readonly width: number; readonly height: number } | null;
}) {
  const [pressing, setPressing] = useState(false);
  const [note, setNote] = useState<{ readonly tone: "good" | "danger"; readonly text: string } | null>(null);
  const lens = shot.clip || row.takes?.kind === "clip" ? "motion" : "still";
  const at = ai.instanceOf(shot.id);
  const viaCut = "instanceId" in at ? at.instanceId : null;
  const rendering = shot.status === "queued" || shot.status === "rendering";
  const direct = !shot.keyframe ? `${row.label} has no still to animate yet: its still is drawn on Still, with its words bound first.` : rendering ? `${row.label} is on the GPU or in line now; ask for another take when it lands.` : null;
  async function newTake() {
    if (pressing || direct) return;
    setPressing(true); setNote(null);
    try {
      for (const request of editNewTakeRequests(shot.id, randomSeed())) {
        if (request.kind === "patch-shot") { const result = await patchShot(project.id, request.shotId, request.body as Parameters<typeof patchShot>[2]); if (result.project) onProjectUpdated(result.project); }
        else { const result = await renderAllShots(project.id, request.phase, request.shotIds); if (result.project) onProjectUpdated(result.project); if (result.refused.length) throw new Error(result.refused.map((entry) => entry.reason).join(" ")); }
      }
      setNote({ tone: "good", text: `Queued: a new take of ${row.label}. The take it would replace stays in the stack; nothing changes until you pick one.` });
    } catch (cause) { setNote({ tone: "danger", text: cause instanceof Error ? cause.message : "Nothing was queued." }); }
    finally { setPressing(false); }
  }
  const ops: readonly { readonly op: EditAiOperationId; readonly name: string; readonly what: string }[] = [
    { op: "bridge", name: "Bridge to the next shot", what: "A take that starts on this shot and lands on the next shot's still: both pictures are used. Same scene only." },
    { op: "slow-motion", name: "Speed", what: "This take again at a slower speed, as a new take on the speed lane." },
    { op: "effects", name: "Upscale ×2 and clip effects", what: EDIT_UPSCALE_LIMIT },
    { op: "quality", name: "Re-render at quality", what: "Every pick in the cut at master size, each a new take; the whole budget is shown before the one press." },
  ];
  const stack = <section role="dialog" aria-label={`Take stack · ${row.label}`} data-film-takes={row.number} data-film-editor=""
    onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }} style={placement(anchor, 420, view)}
    className={cn(overlaySurface(), "zb-fe zb-fe-pop fixed z-[80] w-[min(420px,calc(100vw-32px))] space-y-3 overflow-y-auto p-3.5 text-xs")}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><SectionLabel as="p" className="zb-fe-eyebrow text-accent">Take stack</SectionLabel>
        <PanelTitle as="h3" className="mt-1 truncate text-[15px]">{`${row.label} · ${row.title || shot.label}`}</PanelTitle>
        <p className="mt-0.5 text-meta text-muted">{row.takes ? `${row.takes.total} ${row.takes.kind === "clip" ? "clip" : "still"} take${row.takes.total === 1 ? "" : "s"}, read from the Runs. Choosing one previews it; Use this take is the press.` : "Reading this shot's takes…"}</p></div>
      <Button size="xs" variant="ghost" aria-label="Close the take stack" onClick={onClose}>{FE_ICON.close}</Button>
    </div>
    <ShotTakeStack key={`${shot.id}:${lens}`} project={project} shot={shot} lens={lens} onShotUpdated={onShotUpdated} className="zb-ed-takes" />
    <div className="zb-fe-ins-sec space-y-1.5 pt-3">
      <div className="flex items-center justify-between gap-2"><SectionLabel as="h4">Make more · each a new take</SectionLabel><span className="zb-fe-cc zb-fe-cc-host rounded px-1.5 py-0.5 font-mono text-3xs font-semibold uppercase">DGX Spark</span></div>
      <div className="zb-fe-op space-y-1.5 rounded-[11px] px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><p className="text-[12.5px] font-semibold text-fg">{shot.clip ? "New take" : "Animate the still"}</p>
            <p className="text-meta text-muted">{viaCut ? "Opens the new-take popover on the shot's clip in the cut: the exact words it binds, its seed and its cost, before its press." : direct ?? `The whole shot again with a fresh seed, on its own lane, binding exactly: “${editAiMotionWords(shot).slice(0, 140)}${editAiMotionWords(shot).length > 140 ? "…" : ""}”`}</p></div>
          {!viaCut && <RenderCostChip medium="clip" lengthSeconds={shot.durationSeconds} className="shrink-0" />}
        </div>
        {viaCut ? <Button size="xs" variant="subtle" onClick={() => ai.open("new-take", viaCut)}>New take… ▸</Button>
          : <Button size="xs" variant="subtle" disabled={!!direct || pressing} title={direct ?? undefined} onClick={() => void newTake()}>{pressing ? <Spinner /> : null}{shot.clip ? "Queue a new take" : "Animate the still"} · GPU</Button>}
      </div>
      {ops.map((op) => <div key={op.op} data-film-op={op.op} className={cn("zb-fe-op flex items-start justify-between gap-2 rounded-[11px] px-3 py-2.5", !viaCut && "opacity-75")}>
        <div className="min-w-0"><p className="text-[12.5px] font-semibold text-fg">{op.name}</p><p className="text-meta text-muted">{viaCut ? op.what : "refusal" in at ? at.refusal : op.what}</p></div>
        <Button size="xs" variant="ghost" className="shrink-0 whitespace-nowrap" disabled={op.op === "quality" ? !ai.hasCut : !viaCut} title={viaCut ? "Opens its popover: what it does, its cost and its press" : "refusal" in at ? at.refusal : undefined}
          onClick={() => ai.open(op.op, op.op === "quality" ? null : viaCut)}>Open ▸</Button>
      </div>)}
      {shot.clip && <ShotRetakeTake projectId={project.id} shot={shot} number={row.number} disabled={rendering} onShotUpdated={onShotUpdated} className="zb-fe-op rounded-[11px]" />}
      {shot.clip && <ShotExtendTake projectId={project.id} shot={shot} disabled={rendering} onShotUpdated={onShotUpdated} className="zb-fe-op rounded-[11px]" />}
      <FilmMultishotTake projectId={project.id} shots={project.shots} shot={shot} disabled={rendering} onShotUpdated={onShotUpdated} className="zb-fe-op rounded-[11px]" />
    </div>
    {note && <p role="status" className={cn("text-meta", note.tone === "good" ? "text-good" : "text-danger")}>{note.text}</p>}
  </section>;
  return inPlace ? stack : <Portal>{stack}</Portal>;
}

/** Why the cut before slot `index` takes no bridge, or null when it does. */
export function filmEditorJoinRefusal(model: FilmEditorModel, ai: FilmEditorAi, index: number): string | null {
  const outgoing = model.shots[index - 1], incoming = model.shots[index];
  if (!outgoing || !incoming) return "There is no cut here.";
  if (outgoing.scene !== incoming.scene) return `A bridge joins two shots of one scene; ${outgoing.label} and ${incoming.label} are in different scenes.`;
  if (!outgoing.shot?.clip) return `A bridge starts from ${outgoing.label}'s clip, and it has none yet.`;
  if (!incoming.shot?.keyframe) return `A bridge lands on ${incoming.label}'s still, and it has none yet.`;
  const via = ai.instanceOf(outgoing.shot.id);
  return "refusal" in via ? via.refusal : null;
}

/**
 * THE BRIDGE KNOB ON EACH CUT (the prototype's): a knob on every cut, bright on hover; a press opens its card.
 */
export function FilmEditorJoins({ model, view, ai, open, onOpen }: {
  model: FilmEditorModel;
  view: FilmEditorTimelineView;
  ai: FilmEditorAi;
  /** The cut whose card is open (its index in the film), or null. */
  open: number | null;
  onOpen: (index: number | null, anchor: Anchor | null) => void;
}) {
  return <>{model.shots.slice(1).map((incoming, at) => {
    const outgoing = model.shots[at], index = at + 1, why = filmEditorJoinRefusal(model, ai, index), card = open === index;
    return <div key={incoming.key} className="pointer-events-none absolute top-0 z-[44] h-0 w-0" style={{ left: view.px(incoming.startSeconds) }}>
      <button type="button" data-film-join={index} aria-label={why ? `Bridge unavailable: ${why}` : `Bridge ${outgoing.label} into ${incoming.label}`} aria-expanded={card}
        title={why ?? `Bridge ${outgoing.label} → ${incoming.label} · GPU`}
        className={cn("zb-fe-knob focusable pointer-events-auto absolute -left-3 -top-3 grid size-6 place-items-center rounded-full", why && "zb-fe-knob-off", !card && "opacity-0 hover:opacity-100 focus-visible:opacity-100")}
        onClick={(event) => { const rect = event?.currentTarget?.getBoundingClientRect?.(); onOpen(card ? null : index, rect ? { left: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom } : null); }}>{FE_ICON.bridge}</button>
    </div>;
  })}</>;
}

/**
 * THE BRIDGE'S CARD, over the timeline: both boundary pictures (the outgoing shot's, the incoming's still) and the cost,
 * and the press that opens P7's bridge popover on the outgoing clip in the cut; across scenes, where a side has only a
 * sketch, or with no cut, it says why there is no bridge and offers nothing.
 */
export function FilmEditorBridgeCard({ model, ai, index, anchor, onClose }: { model: FilmEditorModel; ai: FilmEditorAi; index: number; anchor: Anchor | null; onClose: () => void }) {
  const outgoing = model.shots[index - 1], incoming = model.shots[index];
  if (!outgoing || !incoming) return null;
  const why = filmEditorJoinRefusal(model, ai, index);
  const view = typeof window !== "undefined" && window.innerWidth ? { width: window.innerWidth, height: window.innerHeight || 1080 } : { width: 1920, height: 1080 };
  const at = anchor ?? { left: view.width / 2, top: view.height * 0.8, bottom: view.height * 0.8 };
  return <Portal><div role="tooltip" data-film-bridge-card={index} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}
    style={{ left: Math.max(16, Math.min(view.width - 278, at.left - 131)), bottom: view.height - at.top + 10 }}
    className={cn(overlaySurface(), "zb-fe zb-fe-pop fixed z-[80] w-[262px] space-y-2 rounded-xl p-2.5 text-meta")}>
    <div className="flex items-center gap-1.5">
      {[outgoing, incoming].map((side, nth) => { const ref = nth === 0 ? side.picture.ref : side.shot?.keyframe ?? side.picture.ref;
        return <span key={side.key} className={cn("zb-fe-bf relative block aspect-video flex-1 overflow-hidden rounded-[5px]", why && "zb-fe-bf-off")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {ref ? <img src={viewUrl(ref, { width: 320 })} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
          <em className="zb-fe-num absolute bottom-[3px] left-[3px] rounded-[3px] px-[3px] py-0.5 font-mono text-[8.5px] font-bold not-italic">{`${side.label} ${nth === 0 ? "last" : "first"}`}</em>
        </span>; })}
    </div>
    <p className={cn("text-[12.5px] font-semibold", why ? "text-muted" : "text-fg")}>{why ? "No bridge here" : `Bridge ${outgoing.label} → ${incoming.label}`}</p>
    <p className="text-muted">{why ?? `It starts on ${outgoing.label}'s clip and lands on ${incoming.label}'s still; it lands as a new take of ${outgoing.label}.`}</p>
    <div className="flex flex-wrap items-center gap-1.5">
      <RenderCostChip medium="clip" lengthSeconds={outgoing.seconds} unmeasuredLane="the bridge lane" />
      {!why && <Button size="xs" variant="subtle" onClick={() => { const via = outgoing.shot ? ai.instanceOf(outgoing.shot.id) : null; if (via && "instanceId" in via) ai.open("bridge", via.instanceId); onClose(); }}>Open the bridge ▸</Button>}
      <Button size="xs" variant="ghost" aria-label="Close the bridge card" onClick={onClose}>{FE_ICON.close}</Button>
    </div>
  </div></Portal>;
}
