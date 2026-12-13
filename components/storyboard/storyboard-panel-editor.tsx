"use client";

import { useEffect, useRef, useState } from "react";
import { Button, CONTROL_SURFACE, Field, Heading, OVERLAY, PANEL_2, Select, Spinner, Textarea, TextInput } from "@/components/ui/primitives";
import { Portal } from "@/components/ui/portal";
import { applyAdvisories, COMPOSITION_RULES, SUBJECT_MOTION_RULES } from "@/lib/projects/prompt-advisories";
import { cameraMoveMeasuredNote } from "@/lib/rnd/camera-examples";
import { StoryboardArrowOverlay } from "@/components/storyboard/storyboard-arrow-overlay";
import { describeStoryboardPanelSketch, fetchStoryboardPanelSketch, renderStoryboardPanel, updateStoryboardPanel, viewUrl } from "@/lib/api-client";
import { FILM_SKETCH_PLAN_LINE, type FilmPanelSketchDescription } from "@/lib/projects/film-board-sketch";
import {
  clampNormalised,
  STORYBOARD_MIN_ARROW_LENGTH,
  storyboardArrowGeometry,
} from "@/lib/projects/storyboard-arrow-geometry";
import {
  composeStoryboardSketchPrompt,
  STORYBOARD_CAMERA_MOVES,
  STORYBOARD_MAX_ARROW_NOTE_CHARS,
  STORYBOARD_MAX_BEAT_CHARS,
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
  STORYBOARD_MAX_MOTION_CHARS,
  STORYBOARD_MAX_SUBJECT_ARROWS,
  STORYBOARD_PANEL_HEIGHT,
  STORYBOARD_PANEL_WIDTH,
  storyboardCameraMove,
  clampStoryboardHold,
  STORYBOARD_SHOT_SIZES,
  STORYBOARD_SUBJECT_PLACEMENTS,
  STORYBOARD_SUBJECT_POSTURES,
  storyboardSubjectPostureIdentityCost,
  storyboardPanelHoldSeconds,
  STORYBOARD_MIN_HOLD_SECONDS,
  type StoryboardBoardV1,
  type StoryboardCameraMoveId,
  type StoryboardSketchFidelity,
  type StoryboardSketchFigures,
  type StoryboardSketchMedium,
  type StoryboardShotSize,
  type StoryboardSubjectPlacement,
  type StoryboardSubjectPosture,
  type StoryboardPanelV1,
  type StoryboardSubjectArrowV1,
} from "@/lib/projects/storyboard-board-types";
import type { StoryboardStyleContractV1 } from "@/lib/projects/storyboard-style-contract";
import {
  storyboardPanelMotionCaption,
  storyboardPanelMotionDisplay,
  storyboardPlannedMoveWords,
} from "@/lib/projects/planning/director-motion";
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import { cn } from "@/lib/utils";

/**
 * Edit one panel: its beat, its camera move, its sketch prompt, and the red
 * subject arrows drawn on its frame.
 *
 * BLUE ARROWS ARE NOT EDITABLE HERE, on purpose. They are derived from the
 * camera move, which is what keeps the move authoritative and stops a caption
 * disagreeing with its own drawing. Red arrows are the free-placed half,
 * because no enum expresses "the scrolls rise on the left".
 */
/**
 * THE MEASURED ADVISORIES, ON THE BOX WHERE THE WORDS ARE ACTUALLY TYPED.
 *
 * The board had none. The linter shipped on the shot card and the still-direction
 * editor, and this panel — the surface a producer boards a whole film in — was
 * never wired, so every rule in `prompt-advisories.ts` was invisible at exactly
 * the moment it could help. That is the same argument the module's own header
 * makes for existing at all: a rule in a file protects nobody while they type.
 *
 * Advisory only, never a blocker, and each finding quotes the text it matched —
 * `negation` in particular fires on innocent English by design. The artist owns
 * the words (AGENTS.md).
 */
function PanelAdvisories({ text, rules }: { text: string; rules: Parameters<typeof applyAdvisories>[1] }) {
  const found = applyAdvisories(text, rules);
  if (found.length === 0) return null;
  return (
    <div className="mt-1 space-y-1">
      {found.map((advisory) => (
        <p key={advisory.code} className="rounded-md border border-warm/40 bg-warm/5 px-2 py-1.5 text-2xs leading-relaxed text-warm">
          <span className="font-semibold">&ldquo;{advisory.match}&rdquo;</span> — {advisory.message}
        </p>
      ))}
    </div>
  );
}

export function StoryboardPanelEditor({
  projectId,
  panel,
  nextPanel,
  styleContract,
  sketchFidelity,
  sketchMedium,
  sketchFigures = "people",
  sceneSetting,
  nobody = false,
  motionNames = [],
  handEditedPanelIds = [],
  onClose,
  onBoardChanged,
  onPanelSettled,
}: {
  projectId: string;
  panel: StoryboardPanelV1;
  /**
   * The panel this one's shot lands on (`storyboardNextPanel`, given the
   * project's shots), or null. Required: whether a planned bridge lands
   * depends on it, and without it the editor would show a push on a shot the
   * build bridges.
   */
  nextPanel: StoryboardPanelV1 | null;
  /** The names the build keeps out of clip text, so a Director panel shows the move its clip is written with. */
  motionNames?: readonly string[];
  /** Planned panels whose words a person edited, by the server's hash: they move by their own fields. */
  handEditedPanelIds?: readonly string[];
  /*
   * The board's shared style, passed down so the disclosure below composes the
   * SAME string the lane submits. Without it the panel would show a prompt that
   * is not what renders -- which is precisely the caption AGENTS.md records as
   * having been false once already.
   */
  styleContract: StoryboardStyleContractV1 | null;
  /** The board's own fidelity, so the disclosure below is the real prompt. */
  sketchFidelity: StoryboardSketchFidelity;
  /*
   * THE BOARD'S MEDIUM, for exactly the same reason as the fidelity above, and
   * missed when that one was fixed.
   *
   * `filmLook` reaches the sketch on any medium that is not graphite, so on a
   * colour board the disclosure composed WITHOUT this showed the graphite
   * clause and silently dropped the palette sentence that IS submitted and IS
   * inside the hashed source token -- beside a caption promising the exact
   * prompt. The sibling bake-off threads it; this component did not. Two
   * copies of one rule (AGENTS.md 8a).
   */
  sketchMedium: StoryboardSketchMedium;
  /** How figures are drawn (#165), so the disclosure composes the exact hashed prompt. */
  sketchFigures?: StoryboardSketchFigures;
  /** The band's setting, so the disclosure composes the exact hashed prompt. */
  sceneSetting: string;
  /** The piece declares no people: the preview composes the place's framing, as the render will. */
  nobody?: boolean;
  onClose: () => void;
  onBoardChanged: (board: StoryboardBoardV1) => void;
  /** One settled panel, so the board can show its new art without a refetch. */
  onPanelSettled: (panel: StoryboardPanelV1) => void;
}) {
  const [beat, setBeat] = useState(panel.beat);
  const [sketchPrompt, setSketchPrompt] = useState(panel.sketchPrompt);
  const [motion, setMotion] = useState(panel.motion ?? "");
  const [camera, setCamera] = useState<StoryboardCameraMoveId>(panel.camera);
  const [sceneNumber, setSceneNumber] = useState(panel.sceneNumber);
  const [holdSeconds, setHoldSeconds] = useState(storyboardPanelHoldSeconds(panel));
  const [shotSize, setShotSize] = useState(panel.shotSize ?? "unset");
  const [subjectPlacement, setSubjectPlacement] = useState(panel.subjectPlacement ?? "unset");
  const [subjectPosture, setSubjectPosture] = useState(panel.subjectPosture ?? "unset");
  const [castExcluded, setCastExcluded] = useState(panel.castExcluded === true);
  const [subjectArrows, setSubjectArrows] = useState<StoryboardSubjectArrowV1[]>(
    [...panel.subjectArrows],
  );
  const [busy, setBusy] = useState(false);
  const [sketching, setSketching] = useState(false);
  const [sketchPhase, setSketchPhase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<StoryboardSubjectArrowV1 | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);

  /*
   * WHO WRITES THIS PANEL'S CLIP. A Director panel keeps camera "static" and
   * plans its travel in its plan, and the build composes the clip's words
   * from the plan while the sketch words are the Director's -- so the camera
   * select, the motion line and the red arrows here do not reach the clip's
   * words. The select then shows the planned move and cannot be changed,
   * rather than opening at "static" and promising a clip instruction it does
   * not add (2026-09-25). Editing the sketch words makes the panel the
   * artist's on save, and then the panel's own fields write the clip again,
   * so the select opens up.
   *
   * A red arrow is not inert here, though: the KEYFRAME composer still reads
   * `panel.subjectArrows` on a planned panel, so a lone arrow on a panel with
   * someone in it places them where it starts (see the copy under the frame).
   *
   * COMPARED AS THE STORE WILL STORE IT. `updateStoryboardPanel` trims the
   * words, so a trailing space saves as the Director's words exactly, no edit
   * is recorded, and the plan keeps the clip. Compared untrimmed, that space
   * unlocked the select and saved a camera no clip reads (review 2026-09-25).
   * The composer trims what it writes, so a stored panel's words carry no
   * edge whitespace to trim.
   */
  const planned = storyboardPanelMotionDisplay(panel, { names: motionNames, handEditedPanelIds, next: nextPanel ?? null });
  const planOwnsClip = planned.source === "plan" && sketchPrompt.trim() === panel.sketchPrompt;
  const shownCamera = planOwnsClip ? planned.camera : camera;
  /* Never write a camera the clip will not read: while the plan owns the clip, the stored field stays as it is. */
  const cameraToSave = planOwnsClip ? panel.camera : camera;
  const plannedMoveLabel = storyboardPlannedMoveWords(planned);
  const move = storyboardCameraMove(shownCamera);
  const rendering = panel.artRunId !== null;

  /*
   * A FILM PANEL'S SKETCH IS COMPOSED ON THE SERVER (issue #255): over its place's picture from the plan, or from its
   * words with the board's drawing medium, never the style's film treatment. The disclosure below shows those exact
   * words, read from the server for the SAVED panel; until they arrive it composes the words form locally, which is
   * what a Film panel draws when its place has no picture. Those words, and the plan line under them, are what the NEXT
   * draw binds. Beside the drawn sketch it says the planned size the drawn sketch does not show, as the server read that
   * sketch (`drawn.sizeLine`), exactly as the Board's own sketch view does (`FilmPanelSketch`).
   */
  const filmPanel = panel.film !== undefined;
  const [filmSketch, setFilmSketch] = useState<FilmPanelSketchDescription | null>(null);
  /* The sketch the description was read beside: its drawn sketch's planned size is said only beside that sketch (#255). */
  const [filmSketchReadFor, setFilmSketchReadFor] = useState<string | null | undefined>(undefined);
  const sketchRunId = panel.art?.runId ?? null;
  useEffect(() => {
    if (!filmPanel) return;
    let live = true;
    void describeStoryboardPanelSketch(projectId, panel.id)
      .then((described) => { if (live) { setFilmSketch(described); setFilmSketchReadFor(sketchRunId); } })
      .catch(() => { /* the local composition stands */ });
    return () => { live = false; };
  }, [filmPanel, projectId, panel.id, panel.updatedAt, sketchRunId]);
  const filmSizeLine = panel.art && filmSketchReadFor === sketchRunId ? filmSketch?.drawn?.sizeLine ?? null : null;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  /**
   * Pointer position as a NORMALISED point in the panel's own frame.
   *
   * Clamped, because a pointer capture keeps delivering events after the
   * pointer leaves the element and the server refuses anything outside 0..1.
   * Clamping here means a drag that runs off the edge lands on the edge instead
   * of being refused.
   */
  function pointFrom(event: React.PointerEvent): { x: number; y: number } {
    const box = frameRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return { x: 0, y: 0 };
    return {
      x: clampNormalised((event.clientX - box.left) / box.width),
      y: clampNormalised((event.clientY - box.top) / box.height),
    };
  }

  function beginArrow(event: React.PointerEvent<HTMLDivElement>) {
    if (busy || subjectArrows.length >= STORYBOARD_MAX_SUBJECT_ARROWS) return;
    const from = pointFrom(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraft({ id: "__draft", from, to: from, note: "" });
  }

  function extendArrow(event: React.PointerEvent<HTMLDivElement>) {
    if (!draft) return;
    setDraft({ ...draft, to: pointFrom(event) });
  }

  function endArrow(event: React.PointerEvent<HTMLDivElement>) {
    if (!draft) return;
    const finished = { ...draft, to: pointFrom(event) };
    setDraft(null);
    /*
     * A CLICK IS NOT A GESTURE. The server refuses a zero-length arrow because
     * it would draw nothing, so without this a producer who merely clicks the
     * frame would collect a 400 they never asked for. The threshold is measured
     * in the same viewBox units the arrow is drawn in.
     */
    const geometry = storyboardArrowGeometry(finished);
    if (!geometry || geometry.length < STORYBOARD_MIN_ARROW_LENGTH) return;
    /*
     * The id only has to be unique WITHIN this panel -- the server checks that
     * and nothing else. `crypto.randomUUID` is not available on an insecure
     * origin, and this app is reached over plain http on the LAN, so a counter
     * against the existing ids is the portable choice.
     */
    setSubjectArrows((current) => [
      ...current,
      { ...finished, id: `arrow-${Date.now().toString(36)}-${current.length}` },
    ]);
  }

  /**
   * Admit a sketch Run and follow it to settlement.
   *
   * Sends nothing: every input comes from the SAVED panel. So an unsaved edit
   * would render the old text, which is why this refuses while the draft is
   * dirty rather than silently rendering something the producer is not looking
   * at.
   */
  async function sketch() {
    setSketching(true);
    setError(null);
    try {
      let projection = await renderStoryboardPanel(projectId, panel.id);
      setSketchPhase(projection.phase);
      // The durable Run outlives this dialog; polling only follows it.
      while (projection.phase === "queued" || projection.phase === "rendering") {
        await new Promise((resolve) => setTimeout(resolve, 2_500));
        projection = await fetchStoryboardPanelSketch(projectId, panel.id);
        setSketchPhase(projection.phase);
      }
      if (projection.error) setError(projection.error);
      onPanelSettled(projection.panel);
    } catch (caught) {
      // The server's own words. A producer with hand-queued ComfyUI work gets a
      // queue-safety message they need to read, not "render failed".
      setError(caught instanceof Error ? caught.message : "The sketch Run did not start.");
    } finally {
      setSketching(false);
      setSketchPhase(null);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await updateStoryboardPanel(projectId, panel.id, {
        beat,
        sketchPrompt,
        motion,
        camera: cameraToSave,
        sceneNumber,
        holdSeconds,
        shotSize,
        subjectPlacement,
        subjectPosture,
        subjectArrows,
        castExcluded,
      });
      if (result.board) onBoardChanged(result.board);
      onClose();
    } catch (caught) {
      // The server's own words: a refusal here names the Run that owns the
      // panel, or the rule that was broken, and the producer must read it.
      setError(caught instanceof Error ? caught.message : "That did not save.");
    } finally {
      setBusy(false);
    }
  }

  /*
    A sketch renders the SAVED panel, so offering it on a dirty draft would
    render text the producer is not looking at. Cheaper to refuse than to
    explain afterwards.
  */
  const dirty =
    beat !== panel.beat
    || sketchPrompt !== panel.sketchPrompt
    || motion !== (panel.motion ?? "")
    || cameraToSave !== panel.camera
    || sceneNumber !== panel.sceneNumber
    || holdSeconds !== storyboardPanelHoldSeconds(panel)
    || shotSize !== (panel.shotSize ?? "unset")
    || subjectPlacement !== (panel.subjectPlacement ?? "unset")
    || subjectPosture !== (panel.subjectPosture ?? "unset")
    || JSON.stringify(subjectArrows) !== JSON.stringify(panel.subjectArrows);

  const previewPanel = { ...panel, order: panel.order, beat, camera };
  const previewCaption = storyboardPanelMotionCaption(
    previewPanel,
    planOwnsClip ? planned : { camera, target: null },
  );

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-3 sm:p-5"
        role="presentation"
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="storyboard-panel-editor-title"
          className={cn(OVERLAY, "max-h-[calc(100vh-1.5rem)] w-full max-w-4xl overflow-y-auto")}
        >
          <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <Heading id="storyboard-panel-editor-title" as="h2">
                {previewCaption}
              </Heading>
              <p className="mt-1 text-meta text-muted">
                Edits stay on the board until you build or refresh Shots to carry these settings across.
              </p>
            </div>
            <button
              type="button"
              title="Close the panel editor"
              onClick={onClose}
              disabled={busy}
              className="focusable rounded px-2 py-1 text-muted hover:text-fg disabled:opacity-50"
            >
              &times;
            </button>
          </header>

          <div className="grid gap-4 p-4 lg:grid-cols-2">
            <div className="space-y-2">
              <div
                ref={frameRef}
                onPointerDown={beginArrow}
                onPointerMove={extendArrow}
                onPointerUp={endArrow}
                className={cn(PANEL_2, "relative w-full touch-none select-none overflow-hidden")}
                style={{ aspectRatio: `${STORYBOARD_PANEL_WIDTH} / ${STORYBOARD_PANEL_HEIGHT}` }}
              >
                {panel.art ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={viewUrl(panel.art.ref)}
                    alt={previewCaption}
                    className="h-full w-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <span className="grid h-full place-items-center text-meta text-muted">
                    no sketch yet
                  </span>
                )}
                <StoryboardArrowOverlay
                  camera={shownCamera}
                  subjectArrows={[
                    ...(planOwnsClip ? planned.plannedMark : []),
                    ...subjectArrows,
                    ...(draft ? [draft] : []),
                  ]}
                  selectedArrowId={draft ? "__draft" : null}
                />
              </div>
              {/* A drawn Film sketch's planned size, which a sketch over the place's picture does not draw (#255). */}
              {filmSizeLine && <p data-film-sketch-size="" className="text-2xs leading-relaxed text-fg/80">{filmSizeLine}</p>}
              <p className="text-2xs leading-relaxed text-muted">
                Drag on the frame to draw a red subject arrow: something inside the shot moves
                while the camera may be still. Blue arrows are the camera and are drawn from the
                move, so they cannot be dragged.
              </p>
              {planOwnsClip && (
                <p className="text-2xs leading-relaxed text-muted">
                  {planned.plannedMark.length > 0
                    ? "The short two-way red mark is the movement the Director planned; its words are under Motion. "
                    : ""}
                  While these are the Director&rsquo;s words, arrows you draw here do not change the
                  clip&rsquo;s words. A red arrow still reaches the keyframe when it is the only one
                  and someone is in the panel: the keyframe words place them where it starts, turned
                  the way it points.
                </p>
              )}

              {subjectArrows.length > 0 && (
                <div className="space-y-1">
                  {subjectArrows.map((arrow, index) => (
                    <div key={arrow.id} className="flex items-center gap-2">
                      <span className="w-5 shrink-0 text-center text-2xs text-danger">
                        {index + 1}
                      </span>
                      <TextInput
                        aria-label={`Subject arrow ${index + 1} note`}
                        placeholder="what moves"
                        value={arrow.note}
                        maxLength={STORYBOARD_MAX_ARROW_NOTE_CHARS}
                        onChange={(event) =>
                          setSubjectArrows((current) =>
                            current.map((entry) =>
                              entry.id === arrow.id ? { ...entry, note: event.target.value } : entry,
                            ),
                          )
                        }
                      />
                      <button
                        type="button"
                        title={`Remove subject arrow ${index + 1}`}
                        onClick={() =>
                          setSubjectArrows((current) => current.filter((entry) => entry.id !== arrow.id))
                        }
                        className="focusable shrink-0 rounded border border-danger/40 bg-danger/10 px-2 py-1 text-2xs text-danger hover:bg-danger/20"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <p className="text-2xs text-muted">
                    Notes are caption only. They never reach a prompt.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-3">
              <Field label="Beat" hint="The left half of the caption." htmlFor="storyboard-beat">
                <TextInput
                  id="storyboard-beat"
                  value={beat}
                  maxLength={STORYBOARD_MAX_BEAT_CHARS}
                  onChange={(event) => setBeat(event.target.value)}
                />
              </Field>

              {/*
                NOBODY IN THIS PANEL -- the route the framing advisory names.
                A wide establishing shot is often the right picture: the figure
                is 46 pixels, its identity cannot be read at all, and
                conditioning it spends the ~24 GiB Qwen lane on a face nobody
                can resolve. This keeps the shot and drops the cost.
                One bit rather than a cast list, because cast already has six
                writers and a seventh implementation of "who inherits from whom"
                is the drift this project keeps paying for.
              */}
              <label className={cn(CONTROL_SURFACE, "flex cursor-pointer items-start gap-2.5 px-3 py-2.5")}>
                <input
                  type="checkbox"
                  checked={castExcluded}
                  onChange={(event) => setCastExcluded(event.target.checked)}
                  className="mt-0.5"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-fg">Nobody is cast in this panel</span>
                  <span className="mt-0.5 block text-2xs leading-snug text-muted">
                    Overrides the scene&rsquo;s cast and any name in the words. The figure still
                    renders from what the panel says; it just is not conditioned on anyone, which
                    is the right trade when the face is too small to read. Changes the built shot,
                    not the sketch.
                  </span>
                </span>
              </label>

              <Field
                label="Scene"
                /*
                 * "Grouping only; it changes nothing about the sketch" was
                 * literally true and materially misleading. Cast is the scene
                 * band UNION names in the panel's words, keyed off this
                 * number, and cast reaches the KEYFRAME rather than the sketch
                 * -- so the sentence was accurate about the one lane it named
                 * and silent about the one that matters. It is also the field
                 * the framing advisory now points at, so it has to say what it
                 * carries.
                 */
                hint="Groups this panel on the board, the way a Shot groups under a scene. It also decides who is in it: a scene's cast applies to every panel in that scene."
                htmlFor="storyboard-scene"
              >
                <TextInput
                  id="storyboard-scene"
                  type="number"
                  min={1}
                  value={sceneNumber}
                  onChange={(event) => {
                    // The server refuses anything below 1, so a half-typed
                    // value is clamped here rather than collected as a 400.
                    const next = Number.parseInt(event.target.value, 10);
                    setSceneNumber(Number.isFinite(next) && next >= 1 ? next : 1);
                  }}
                />
              </Field>

              <Field
                label="Hold"
                hint="How long this panel is held in the animatic, and the take length of the shot it becomes. Re-timing costs no re-render: it changes nothing on the sketch."
                htmlFor="storyboard-hold"
              >
                <TextInput
                  id="storyboard-hold"
                  type="number"
                  min={STORYBOARD_MIN_HOLD_SECONDS}
                  max={LTX25_MEASURED_SAFE_SECONDS}
                  step={0.25}
                  value={holdSeconds}
                  onChange={(event) => {
                    /*
                     * Clamped to the MEASURED take ceiling here rather than
                     * collected as a 400 later. 16.04s is the longest take
                     * rendered on this rig; a board timed around anything
                     * longer would be refused at admission, after every other
                     * panel had been timed to fit around it.
                     */
                    const next = Number.parseFloat(event.target.value);
                    if (!Number.isFinite(next)) return;
                    setHoldSeconds(clampStoryboardHold(next));
                  }}
                />
              </Field>

              <Field
                label="Shot size"
                hint="How big the subject is in frame. The sketch and the keyframe are told the SAME thing, which is what lets the board predict the shot."
                htmlFor="storyboard-shot-size"
              >
                <Select
                  id="storyboard-shot-size"
                  value={shotSize}
                  onChange={(event) => setShotSize(event.target.value as StoryboardShotSize)}
                >
                  {STORYBOARD_SHOT_SIZES.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </Select>
              </Field>

              <Field
                label="Where in frame"
                hint="Places the subject. Deliberately a short list of whole pictures, not a staging box: a prompt that put one person at a controller and another at a mic made the lane draw the equipment operator and the person as separate figures."
                htmlFor="storyboard-subject-placement"
              >
                <Select
                  id="storyboard-subject-placement"
                  value={subjectPlacement}
                  onChange={(event) =>
                    setSubjectPlacement(event.target.value as StoryboardSubjectPlacement)}
                >
                  {STORYBOARD_SUBJECT_PLACEMENTS.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </Select>
              </Field>

              <Field
                label="What the face is doing"
                hint="The one thing that still differed once framing agreed. Told to both lanes, like the other two."
                htmlFor="storyboard-subject-posture"
              >
                <Select
                  id="storyboard-subject-posture"
                  value={subjectPosture}
                  onChange={(event) =>
                    setSubjectPosture(event.target.value as StoryboardSubjectPosture)}
                >
                  {STORYBOARD_SUBJECT_POSTURES.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </Select>
                {/*
                  WHAT THIS POSE COSTS AN IDENTITY READING, said where the choice
                  is made rather than discovered in a score afterwards. Never a
                  refusal: every one of these is a legitimate shot, and the point
                  is that a low number afterwards is expected rather than alarming.
                */}
                {storyboardSubjectPostureIdentityCost(subjectPosture) && (
                  <p className="mt-1 text-2xs leading-relaxed text-warm">
                    {storyboardSubjectPostureIdentityCost(subjectPosture)}
                  </p>
                )}
              </Field>

              <Field
                label="Camera move"
                hint={planOwnsClip
                  ? `Planned by the Director: ${plannedMoveLabel ?? "no camera move, because the plan names nowhere for the view to travel"}. The clip's words are written from the plan while the sketch words are the Director's, so the camera move, motion line and arrows here do not reach them; a lone red arrow reaches only the keyframe. Change the sketch words to make this panel yours.`
                  : "Draws the blue arrows and sets the camera caption. Adds the camera instruction to the clip prompt when you build or refresh Shots."}
                htmlFor="storyboard-camera"
              >
                <Select
                  id="storyboard-camera"
                  value={shownCamera}
                  disabled={planOwnsClip}
                  onChange={(event) => setCamera(event.target.value as StoryboardCameraMoveId)}
                >
                  {STORYBOARD_CAMERA_MOVES.map((spec) => (
                    <option key={spec.id} value={spec.id}>
                      {spec.label}
                    </option>
                  ))}
                </Select>
                {/*
                  WHAT THIS MOVE ACTUALLY DID WHEN IT WAS RENDERED, said where
                  the choice is made rather than discovered in the clip.

                  Same argument as the posture note above it. Every live camera
                  phrase was rendered on 2026-09-20 from two different openings
                  with everything else held, and nine of eleven arrived as the
                  same pull-back regardless of what they asked for — a sideways
                  track that retreats, a tilt that pulls back, "almost
                  imperceptibly" landing at 0.42x. Shown only for the options
                  that failed: a note on every entry is a note nobody reads.

                  Never a refusal. The request is legitimate; the model is what
                  does not honour it.
                */}
                {/*
                  Not on a planned move: the plan's sentence is its own
                  wording, not the registry phrase these notes measured.
                */}
                {!planOwnsClip && cameraMoveMeasuredNote(camera) && (
                  <p className="mt-1 text-2xs leading-relaxed text-warm">
                    {cameraMoveMeasuredNote(camera)}
                  </p>
                )}
                {/*
                  THE WORDS GO, AND THE PLANNED MOVE WITH THEM. Once the
                  artist's words are saved the build stops reading the plan,
                  so the move the board showed is no longer the clip's.
                */}
                {planned.source === "plan" && !planOwnsClip && (
                  <p className="mt-1 text-2xs leading-relaxed text-warm">
                    {`Once you save these words the panel is yours: its clip is written from your words and the camera move, motion line and arrows here, and the Director's planned ${plannedMoveLabel ?? "motion"} no longer applies.`}
                  </p>
                )}
              </Field>

              <p className="text-2xs leading-relaxed text-muted">
                {planOwnsClip && move.layer === "none"
                  ? "Draws no blue arrows: the plan gives the view nowhere to travel, so the clip has no camera sentence."
                  : move.layer === "camera"
                    ? `Draws ${move.arrows.length} blue camera arrow${move.arrows.length === 1 ? "" : "s"}.`
                    : move.layer === "subject"
                      ? "Draws no blue arrows: the camera holds. The red arrows carry the motion here."
                      : "Draws no arrows. A locked-off frame is a real state, not an absence."}
              </p>

              <Field
                label="Sketch prompt"
                hint="Your words for the still. What actually gets submitted is shown below."
                htmlFor="storyboard-sketch-prompt"
              >
                <Textarea
                  id="storyboard-sketch-prompt"
                  rows={5}
                  value={sketchPrompt}
                  maxLength={STORYBOARD_MAX_SKETCH_PROMPT_CHARS}
                  onChange={(event) => setSketchPrompt(event.target.value)}
                />
                <PanelAdvisories text={sketchPrompt} rules={COMPOSITION_RULES} />
              </Field>

              {/*
                THE MOTION LINE (#110): the sheet's "animation motion" column.
                Not part of the sketch, which is a still, so editing it never
                marks the sketch stale; Build folds it into the clip text after
                the visual action, with character names removed.
              */}
              <Field
                label="Motion"
                hint={planOwnsClip
                  ? "What moves during the hold. While the sketch words are the Director's, the clip's words come from the Director's plan (shown below), and a line typed here does not reach the clip."
                  : "What moves during the hold, in your words. Leave the camera out; the arrow carries it. Build folds this into the clip text, names removed."}
                htmlFor="storyboard-motion"
              >
                <Textarea
                  id="storyboard-motion"
                  rows={2}
                  value={motion}
                  maxLength={STORYBOARD_MAX_MOTION_CHARS}
                  placeholder="Her body gathers, stretches and dissolves"
                  onChange={(event) => setMotion(event.target.value)}
                />
                <PanelAdvisories text={motion} rules={SUBJECT_MOTION_RULES} />
                {/* The clip's words as the build composes them from the plan: what the arrows above are drawn from. */}
                {planOwnsClip && (
                  <div className={cn(PANEL_2, "mt-1 px-3 py-2")}>
                    <div className="text-2xs font-semibold uppercase tracking-wider text-muted">
                      The clip&rsquo;s words, from the Director&rsquo;s plan
                    </div>
                    <p className="mt-1 text-2xs leading-relaxed text-muted">
                      {planned.clipText || "The plan has no words for this clip."}
                    </p>
                  </div>
                )}
              </Field>

              {/*
                THE COMPOSITION IS DISCLOSED, in full, verbatim.
                AGENTS.md records that telling a producer their box was "the only
                text the lane submits" was FALSE and had to be corrected once
                already. Their words survive byte-for-byte as a prefix; the
                board's shared style and then the style clause follow; all three
                are visible here.
              */}
              <div className={cn(PANEL_2, "px-3 py-2")}>
                <div className="text-2xs font-semibold uppercase tracking-wider text-muted">
                  Submitted to the sketch lane{filmSketch?.form === "place" ? ", with the place's picture as Image 1" : ""}
                </div>
                <p className="mt-1 whitespace-pre-line text-2xs leading-relaxed text-muted">
                  {filmSketch && sketchPrompt === panel.sketchPrompt
                    ? filmSketch.instruction
                    : composeStoryboardSketchPrompt(sketchPrompt, styleContract, sketchFidelity, { shotSize, subjectPlacement, subjectPosture }, sketchMedium, sceneSetting, nobody, sketchFigures, !filmPanel)}
                </p>
                {filmSketch?.form === "place" && <p className="mt-1 text-2xs text-muted">{FILM_SKETCH_PLAN_LINE}</p>}
              </div>

              {rendering && (
                <p className="rounded-md border border-warm/40 bg-warm/10 px-3 py-2 text-2xs leading-relaxed text-warm">
                  This panel is being sketched right now, so it cannot be edited until that
                  finishes.
                </p>
              )}

              {error && (
                <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-meta text-danger">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" disabled={busy || sketching} onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  title={dirty
                    ? "Save the panel first: a sketch renders the saved text, not the draft"
                    : "Render this panel's sketch"}
                  disabled={busy || sketching || rendering || dirty}
                  onClick={() => void sketch()}
                >
                  {sketching ? <Spinner /> : null}{" "}
                  {sketching
                    ? (sketchPhase === "rendering" ? "Sketching" : "Waiting for the GPU")
                    : panel.art ? "Sketch again" : "Sketch this panel"}
                </Button>
                <Button
                  className="ml-auto"
                  variant="primary"
                  disabled={busy || rendering || beat.trim().length === 0 || sketchPrompt.trim().length === 0}
                  onClick={() => void save()}
                >
                  {busy ? <Spinner /> : null} Save panel
                </Button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </Portal>
  );
}
