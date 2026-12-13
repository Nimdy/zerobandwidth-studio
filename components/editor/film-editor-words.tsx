"use client";

import { useEffect, useState } from "react";
import { Button, SectionLabel, Select, Spinner, Textarea } from "@/components/ui/primitives";
import { RenderCostChip } from "@/components/production/render-cost-chip";
import { patchShot, previewPlanningArtistEdit, renderAllShots, savePlanningArtistEdit } from "@/lib/api-client";
import { editAiMotionWords, editNewTakeRequests } from "@/lib/projects/edit-ai-operations";
import {
  FILM_EDITOR_FRAMINGS, FILM_EDITOR_MOVES, filmEditorFramingOf, filmEditorShotsWith, filmEditorShotVisual,
  type FilmEditorFraming, type FilmEditorMove, type FilmEditorShot,
} from "@/lib/projects/film-editor-model";
import { parseStillDirection, type StillDirection, type StillDirectionDraft } from "@/lib/projects/artist-still-direction";
import type { Project, Shot } from "@/lib/projects/types";
import { cn, randomSeed } from "@/lib/utils";

/** A planning version as the Director's snapshot carries it: the accepted shot list of a part of the story. */
export interface FilmEditorShotList { readonly id: string; readonly key: string; readonly content: unknown }

async function json<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
  return body as T;
}

/** The first eight hex of the SHA-256 of the exact words, as the browser computes it; null until it has. */
function useShortSha(text: string): string | null {
  const [sha, setSha] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSha(null);
    const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
    if (!subtle) return;
    void subtle.digest("SHA-256", new TextEncoder().encode(text)).then((digest) => {
      if (live) setSha(Array.from(new Uint8Array(digest)).slice(0, 4).map((byte) => byte.toString(16).padStart(2, "0")).join(""));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [text]);
  return sha;
}

/**
 * FRAMING AND THE CAMERA'S MOVE, AS THE PLAN HOLDS THEM. The four sizes a Film shot list records, and its two directed
 * moves with the furniture the move ends on. A change is never live: it is a draft of the shot list, recomposed by the
 * planning route on Review (writing nothing), then accepted as the artist's version of that shot list; every earlier
 * version is kept. A shot the plan does not hold shows what its own record says and why it cannot change here.
 */
export function FilmEditorPlanShot({ project, shot, list, editable, planReading = false, onAccepted }: {
  project: Project;
  shot: FilmEditorShot;
  /** The accepted shot list that holds this shot, when the film has an editable plan. */
  list: FilmEditorShotList | null;
  editable: boolean;
  /** The plan has not been read yet: say so rather than that the film has none. */
  planReading?: boolean;
  onAccepted: () => Promise<void> | void;
}) {
  const visual = list && shot.planShotId ? filmEditorShotVisual(list.content, shot.planShotId) : null;
  const framing = visual ? filmEditorFramingOf(visual.frame) : null;
  const move = visual?.move === "push-in" || visual?.move === "pull-back" ? visual.move as FilmEditorMove : null;
  const [draft, setDraft] = useState<{ readonly framing?: FilmEditorFraming; readonly move?: FilmEditorMove } | null>(null);
  const [review, setReview] = useState<{ readonly content: unknown; readonly baseArtifactId: string } | null>(null);
  const [busy, setBusy] = useState<"review" | "accept" | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDraft(null); setReview(null); setError(null); }, [shot.key, list?.id]);
  const can = editable && !!visual && !!list;
  const shownFraming = draft?.framing ?? framing, shownMove = draft?.move ?? move;
  const changed = !!draft && ((draft.framing && draft.framing !== framing) || (draft.move && draft.move !== move));
  function change(next: { framing?: FilmEditorFraming; move?: FilmEditorMove }) {
    const merged = { ...draft, ...next };
    setDraft((merged.framing ?? framing) === framing && (merged.move ?? move) === move ? null : merged);
    setReview(null); setError(null);
  }
  async function doReview() {
    if (!list || !shot.planShotId || !draft) return;
    const content = filmEditorShotsWith(list.content, shot.planShotId, draft);
    if (!content) return;
    setBusy("review"); setError(null);
    try { const answer = await previewPlanningArtistEdit(project.id, "film-shots", { key: list.key, baseArtifactId: list.id, content }); setReview({ content: answer.content, baseArtifactId: answer.baseArtifactId }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The plan refused the change."); }
    finally { setBusy(null); }
  }
  async function accept() {
    if (!list || !review) return;
    setBusy("accept"); setError(null);
    try { await savePlanningArtistEdit(project.id, "film-shots", { key: list.key, content: review.content, baseArtifactId: review.baseArtifactId }); setDraft(null); setReview(null); await onAccepted(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The change was not accepted."); }
    finally { setBusy(null); }
  }
  const recomposed = review && shot.planShotId ? previewShot(review.content, shot.planShotId) : null;
  const before = list && shot.planShotId ? previewShot(list.content, shot.planShotId) : null;
  const why = planReading ? "Reading the plan…" : !editable ? "This film has no plan to change: its framing is in the shot's own words." : !visual ? "The plan's shot list does not hold this shot yet." : null;
  return <>
    <section className="zb-fe-ins-sec mt-3.5 pt-3.5" aria-label="Framing">
      <SectionLabel as="h3" className="mb-2">Framing{visual && !framing && <span className="ml-1.5 font-semibold normal-case tracking-normal text-muted">· the plan: {String(visual.frame.kind)} frame</span>}</SectionLabel>
      <div role="radiogroup" aria-label="Framing" className="zb-fe-seg flex w-full gap-0.5 rounded-lg p-0.5">
        {FILM_EDITOR_FRAMINGS.map((row) => <button key={row.size} type="button" role="radio" aria-checked={shownFraming === row.size} disabled={!can} title={row.words}
          className="zb-fe-seg-btn focusable h-7 flex-1 rounded-md px-1 text-xs font-semibold" onClick={() => change({ framing: row.size })}>{row.label}</button>)}
      </div>
      <p className="mt-1.5 text-meta leading-relaxed text-muted">Waist up or wider keeps the floor in front of her, so she stands in the place.</p>
    </section>
    <section className="zb-fe-ins-sec mt-3.5 pt-3.5" aria-label="Camera move">
      <SectionLabel as="h3" className="mb-2">Camera move <span className="ml-1 font-semibold normal-case tracking-normal text-muted">prompt-guided</span></SectionLabel>
      <Select aria-label="Camera move" size="sm" disabled={!can} value={shownMove ?? ""} onChange={(event) => change({ move: event.target.value as FilmEditorMove })} className="rounded-lg">
        {!shownMove && <option value="">{visual ? "Not a directed move" : project.shots.find((row) => row.id === shot.shot?.id)?.cameraMove || "No move planned"}</option>}
        {FILM_EDITOR_MOVES.map((row) => <option key={row.move} value={row.move}>{row.label}</option>)}
      </Select>
      <p className="mt-1.5 text-meta leading-relaxed text-muted">
        Prompt-guided. The direction is obeyed and the distance is not, so the move ends on something the shot shows{visual?.destination ? <>: here, <span className="text-fg">{visual.destination}</span></> : "."}
      </p>
    </section>
    {why && <p className="mt-2 text-meta text-muted">{why}</p>}
    {changed && <div data-film-plan-draft="" className="zb-fe-draft mt-3 space-y-2 rounded-xl px-3 py-2.5 text-meta">
      <p className="font-semibold text-warm">A plan change, not applied. The plan's accepted version is what renders.</p>
      {recomposed && <div className="space-y-1 text-fg/85">
        <p className="text-muted">The still's words, recomposed:</p>
        <p className="zb-fe-bound rounded-md px-2 py-1.5 font-mono text-2xs">{recomposed.stillInstruction}</p>
        {before && before.motionInstruction !== recomposed.motionInstruction && <><p className="text-muted">The clip's words, recomposed:</p><p className="zb-fe-bound rounded-md px-2 py-1.5 font-mono text-2xs">{recomposed.motionInstruction}</p></>}
      </div>}
      <div className="flex flex-wrap gap-1.5">
        {!review ? <Button size="xs" variant="subtle" disabled={busy !== null} onClick={() => void doReview()}>{busy === "review" ? <Spinner /> : null}Review the plan change</Button>
          : <Button size="xs" variant="primary" disabled={busy !== null} onClick={() => void accept()}>{busy === "accept" ? <Spinner /> : null}Accept the plan change · no GPU</Button>}
        <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => { setDraft(null); setReview(null); }}>Discard</Button>
      </div>
      <p className="text-muted">Accepting writes a new version of this part's shot list and draws nothing; the sketch reads “redraw” and the still and clip are marked out of date.</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>}
  </>;
}

function previewShot(content: unknown, planShotId: string): { readonly stillInstruction: string; readonly motionInstruction: string } | null {
  const shots = (content as { preview?: { shots?: unknown } } | null)?.preview?.shots;
  const row = Array.isArray(shots) ? shots.find((entry) => (entry as { shotId?: unknown })?.shotId === planShotId) as { stillInstruction?: unknown; motionInstruction?: unknown } | undefined : undefined;
  return row && typeof row.stillInstruction === "string" && typeof row.motionInstruction === "string" ? { stillInstruction: row.stillInstruction, motionInstruction: row.motionInstruction } : null;
}

type WordsKind = "still" | "motion";
type StillPreview = { readonly expected: string; readonly draft: StillDirectionDraft; readonly direction: Omit<StillDirection, "acceptedAt">; readonly previewSha256: string };

/**
 * THE BOUND INSTRUCTION: the exact words the renderer receives, for the still (its accepted still direction) or the clip
 * (its motion words), with their hash, and nothing added at queue time. Editing them is a draft until Bind: a still's
 * words through its still direction's own preview and accept, a clip's through the shot's settings. Binding marks the
 * picture made from the earlier words out of date and offers it again, its cost shown before the press.
 */
export function FilmEditorBoundWords({ project, shot, onProjectUpdated }: { project: Project; shot: Shot; onProjectUpdated: (project: Project) => void }) {
  const direction = parseStillDirection(shot.stillDirection);
  const [kind, setKind] = useState<WordsKind>(shot.keyframe ? "motion" : "still");
  useEffect(() => { setKind(shot.keyframe ? "motion" : "still"); }, [shot.id, !!shot.keyframe]);
  const bound = kind === "still" ? direction?.exactInstruction ?? null : editAiMotionWords(shot);
  const [words, setWords] = useState(bound ?? "");
  const [preview, setPreview] = useState<StillPreview | null>(null);
  const [busy, setBusy] = useState<"preview" | "bind" | "render" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offer, setOffer] = useState<WordsKind | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => { setWords(bound ?? ""); setPreview(null); setError(null); }, [shot.id, kind, bound]);
  const sha = useShortSha(bound ?? "");
  const drafting = words !== (bound ?? "") && words.trim().length > 0;
  const base = `/api/projects/${encodeURIComponent(project.id)}/shots/${encodeURIComponent(shot.id)}`;
  const rendering = shot.status === "queued" || shot.status === "rendering";

  async function previewStill() {
    setBusy("preview"); setError(null);
    try {
      const projection = await json<{ draft: StillDirectionDraft | null; expected: string; reason?: string | null }>(await fetch(`${base}/still-direction`, { cache: "no-store" }));
      if (!projection.draft) throw new Error(projection.reason ?? "This shot's pictures could not be read for a still.");
      const answer = await json<{ preview: StillPreview }>(await fetch(`${base}/still-direction`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expected: projection.expected, draft: { ...projection.draft, exactInstruction: words } }) }));
      setPreview(answer.preview);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The words could not be previewed."); }
    finally { setBusy(null); }
  }
  async function bind() {
    setBusy("bind"); setError(null);
    try {
      if (kind === "still") {
        if (!preview) return;
        const accepted = await json<{ project: Project; accepted: StillDirection }>(await fetch(`${base}/still-direction`, { method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected: preview.expected, draft: preview.draft, previewSha256: preview.previewSha256 }) }));
        onProjectUpdated(accepted.project);
        setPreview(null);
        setOffer(shot.keyframe ? "still" : null);
      } else {
        const result = await patchShot(project.id, shot.id, { motionPrompt: words });
        if (result.project) onProjectUpdated(result.project);
        setOffer(shot.clip ? "motion" : null);
      }
      setDone(kind === "still" ? "Bound. The still's words are these exact words." : "Bound. The clip's words are these exact words.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The words were not bound."); }
    finally { setBusy(null); }
  }
  async function render(which: WordsKind) {
    setBusy("render"); setError(null);
    try {
      if (which === "still") {
        const revision = parseStillDirection(project.shots.find((row) => row.id === shot.id)?.stillDirection)?.revision;
        if (!revision) throw new Error("This shot has no accepted words to draw from.");
        const result = await json<{ shot: Shot }>(await fetch(`${base}/keyframe/render/artist`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedDirectionRevision: revision }) }));
        onProjectUpdated({ ...project, shots: project.shots.map((row) => row.id === result.shot.id ? result.shot : row) });
      } else {
        for (const request of editNewTakeRequests(shot.id, randomSeed())) {
          if (request.kind === "patch-shot") { const result = await patchShot(project.id, request.shotId, request.body as Parameters<typeof patchShot>[2]); if (result.project) onProjectUpdated(result.project); }
          else { const result = await renderAllShots(project.id, request.phase, request.shotIds); if (result.project) onProjectUpdated(result.project); if (result.refused.length) throw new Error(result.refused.map((row) => row.reason).join(" ")); }
        }
      }
      setOffer(null); setDone(which === "still" ? "Queued: a new still, as a new take; the one it replaces stays in the shot's takes." : "Queued: a new clip, as a new take; the one it replaces stays in the shot's takes.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Nothing was queued."); }
    finally { setBusy(null); }
  }
  return <section className="zb-fe-ins-sec mt-3.5 pt-3.5" aria-label="Bound instruction" data-film-bound={kind}>
    <div className="mb-2 flex items-center justify-between gap-2">
      <SectionLabel as="h3">Bound instruction</SectionLabel>
      <span className="font-mono text-meta text-muted" data-film-bound-hash="">{bound ? `sha256 ${sha ?? "…"}` : "not bound yet"}</span>
    </div>
    <div role="radiogroup" aria-label="Which words" className="zb-fe-seg mb-2 flex w-full gap-0.5 rounded-lg p-0.5">
      <button type="button" role="radio" aria-checked={kind === "still"} className="zb-fe-seg-btn focusable h-6 flex-1 rounded-md text-xs font-semibold" onClick={() => setKind("still")}>The still&apos;s words</button>
      <button type="button" role="radio" aria-checked={kind === "motion"} className="zb-fe-seg-btn focusable h-6 flex-1 rounded-md text-xs font-semibold" onClick={() => setKind("motion")}>The clip&apos;s words</button>
    </div>
    <p data-film-bound-words="" className="zb-fe-bound max-h-40 overflow-y-auto rounded-lg px-3 py-2.5 font-mono text-xs leading-relaxed text-fg">{bound ?? "No words are bound for the still yet. The still step binds them before the first still is drawn."}</p>
    <p className="mt-1.5 text-meta leading-relaxed text-muted">The renderer receives exactly these words. Nothing is added at queue time: no place, weather or enhancer text.</p>
    <label className="mt-3 block text-2xs font-semibold uppercase tracking-wider text-muted">Your words
      <Textarea aria-label={kind === "still" ? "The still's words, a draft" : "The clip's words, a draft"} rows={3} value={words} onChange={(event) => { setWords(event.target.value); setPreview(null); setDone(null); }}
        className="mt-1.5 font-sans text-[13px] normal-case tracking-normal" /></label>
    {drafting && <div data-film-words-draft="" className="zb-fe-draft mt-3 space-y-2 rounded-xl px-3 py-2.5 text-meta">
      <p className="font-semibold text-warm">Not bound yet. The bound instruction above is what renders.</p>
      {kind === "still" && preview && <p className="text-fg/85">The still direction previewed these exact words with the shot&apos;s pictures; Bind accepts that preview.</p>}
      <div className="flex flex-wrap gap-1.5">
        {kind === "still" && !preview ? <Button size="xs" variant="subtle" disabled={busy !== null || rendering} onClick={() => void previewStill()}>{busy === "preview" ? <Spinner /> : null}Preview with its pictures</Button>
          : <Button size="xs" variant="primary" disabled={busy !== null || rendering} title={rendering ? "Wait for the render to finish." : undefined} onClick={() => void bind()}>{busy === "bind" ? <Spinner /> : null}Bind these words</Button>}
        <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => { setWords(bound ?? ""); setPreview(null); }}>Discard</Button>
      </div>
    </div>}
    {offer && <div data-film-rerender={offer} className={cn("zb-fe-stale mt-3 space-y-2 rounded-xl px-3 py-2.5 text-meta")}>
      <p className="font-semibold text-warm">{offer === "still" ? "The still is out of date: it was drawn from the earlier words." : "The clip is out of date: it was made from the earlier words."}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant="subtle" disabled={busy !== null || rendering} onClick={() => void render(offer)}>{busy === "render" ? <Spinner /> : null}{offer === "still" ? "Draw the still again" : "Animate it again"}</Button>
        <RenderCostChip medium={offer === "still" ? "still" : "clip"} lengthSeconds={offer === "motion" ? shot.durationSeconds : null} />
      </div>
      <p className="text-muted">A new take: the one it replaces stays in the shot&apos;s takes.</p>
    </div>}
    {done && !offer && <p role="status" className="mt-2 text-meta text-good">{done}</p>}
    {error && <p role="alert" className="mt-2 text-meta text-danger">{error}</p>}
  </section>;
}
