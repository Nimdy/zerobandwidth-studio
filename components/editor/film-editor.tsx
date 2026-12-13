"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button, PanelTitle } from "@/components/ui/primitives";
import { useDirectorConversation } from "@/components/director/use-director-conversation";
import { filmPlanPictures } from "@/components/director/film-plan-board";
import { useAnimaticPlayback } from "@/components/storyboard/use-animatic-playback";
import { useFilmPlanDraft } from "@/components/timeline/film-plan-draft";
import { useShotOrderProposal } from "@/components/timeline/shot-order";
import { FilmEditorOutline } from "@/components/editor/film-editor-outline";
import { FilmEditorMonitor, FilmEditorTransport, type FilmEditorShuttle } from "@/components/editor/film-editor-monitor";
import { FILM_EDITOR_GLASS } from "@/components/editor/film-editor-parts";
import { FilmEditorInspector } from "@/components/editor/film-editor-inspector";
import { FilmEditorExport } from "@/components/editor/film-editor-export";
import { FilmEditorTimeline, type FilmEditorClipSound, type FilmEditorTimelineSong } from "@/components/editor/film-editor-timeline";
import { FilmEditorCutMusic } from "@/components/editor/film-editor-cut-music";
import { FilmEditorPopoutPortal } from "@/components/editor/film-editor-popout-portal";
import { useFilmEditorPopout } from "@/components/editor/use-film-editor-popout";
import { FilmEditorProposalBar, filmEditorPendingOps, useFilmEditorGestures, type FilmEditorPending } from "@/components/editor/film-editor-proposal";
import { useFilmEditorLive } from "@/components/editor/film-editor-live";
import { FilmEditorBridgeCard, FilmEditorJoins, FilmEditorTakePopover, type FilmEditorAi } from "@/components/editor/film-editor-takes";
import { EditAiOperations, type EditAiOperationAsk } from "@/components/editor/edit-ai-operations";
import { useCutPost } from "@/components/editor/use-cut-post";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import { cutInstanceOfShot } from "@/lib/projects/take-compare";
import type { CompareCommand, CompareNewTake } from "@/components/editor/take-compare";
import { fetchProject, stopShotRender, viewUrl } from "@/lib/api-client";
import { filmPlanPreview, filmPlanShotBounds } from "@/lib/director/film-plan-preview";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { editClipLines, editClipSoundBatch, editClipSounds, editShotSoundAudition } from "@/lib/projects/edit-sequence-updates";
import { filmDraftKeyAt, filmPlanPreviewWithDraft } from "@/lib/projects/film-plan-draft";
import { filmEditorLensView, filmTimeline, type FilmEditorView, type FilmTimelineLens } from "@/lib/projects/film-timeline";
import { filmEditorCutSounds, filmEditorTrackSwitchCommands, filmEditorTrackSwitches, filmEditorCuts, filmEditorGpuWords, filmEditorModel, filmEditorMonitorSound, filmEditorOrderRequest, filmEditorShotAt, filmEditorSplit, type FilmEditorModel, type FilmEditorRequest, type FilmEditorShot } from "@/lib/projects/film-editor-model";
import { projectAudioBed, projectBeatTimes } from "@/lib/projects/project-song";
import { shortcutFor, shortcutTyping } from "@/lib/projects/workspace-shortcuts";
import type { Character, Location, Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/** The lenses Editor mode answers 4–7 with (the existing layer's), the header's stage chips. */
export const FILM_EDITOR_LENSES: readonly { readonly id: FilmTimelineLens; readonly key: string; readonly label: string }[] = [
  { id: "board", key: "4", label: "Board" }, { id: "still", key: "5", label: "Still" }, { id: "motion", key: "6", label: "Motion" }, { id: "edit", key: "7", label: "Edit" },
];

/** What the inspector's take section and the Strip view are given: the slot, its shot and the film's lens. */
export interface FilmEditorSlotContext {
  readonly project: Project;
  readonly lens: FilmTimelineLens;
  /** Which takes the take section compares: the lens when it is Still or Motion, else the shot's furthest. */
  readonly compareLens: "still" | "motion";
  /** A key's ask of Compare (`[` `]` step the take in front, C cycles the view), handed back once done. */
  readonly command: CompareCommand | null;
  readonly onCommandDone: (at: number) => void;
  /** G's popover for the shot (P7's New take…, on its clip in the cut), or why it does not apply. */
  readonly newTake: CompareNewTake;
  readonly model: FilmEditorModel;
  readonly selected: FilmEditorShot | null;
  readonly onSelectShot: (shotId: string) => void;
  /** Shows the lens itself at this stage (a pick in the film lanes follows it to its lens, owner 2026-11-22). */
  readonly onOpenLens: (lens: FilmTimelineLens) => void;
  readonly onShotUpdated: (shot: Shot) => void;
  readonly onProjectUpdated: (project: Project) => void;
}

/**
 * CLEAN SLOTS FOR THE SIBLING'S PARTS (the coordinator merges them, then hosts them here): `takeSection` renders in the
 * inspector's Takes section (Compare, Receipts, Pick for the shot / Use in the cut); `lanes` is the film lanes' Strip
 * view (Board, Still, Clip and Cut), offered by a Strip | Tracks switch in the timeline's toolbar only when it is given.
 */
export interface FilmEditorSlots {
  readonly takeSection?: (context: FilmEditorSlotContext & { readonly shot: Shot }) => ReactNode;
  readonly lanes?: (context: FilmEditorSlotContext) => ReactNode;
}

/**
 * The step a lens chip stands for, as far as the film has come: done, next, or not yet. A Film's sketches are the plan,
 * drawn and optional, and its stills are drafted from the place's picture, never from a sketch (Completion Matrix P0 #2,
 * #255's fallback; `FILM_STILL_FRAMING_LINE`). So Board is done once every planned shot is built, and Still is next as
 * soon as a built shot waits for its still, whether or not anything was sketched.
 */
export function filmEditorLensStatus(lens: FilmTimelineLens, model: FilmEditorModel, hasCut: boolean): "done" | "next" | "motion" | null {
  const total = model.shots.length, stills = model.shots.filter((shot) => shot.shot?.keyframe).length, clips = model.shots.filter((shot) => shot.shot?.clip).length;
  const built = model.shots.filter((shot) => shot.shot).length;
  if (lens === "board") return total > 0 && built === total ? "done" : "next";
  if (lens === "still") return total > 0 && stills === total ? "done" : built > 0 ? "next" : null;
  if (lens === "motion") return total > 0 && clips === total ? "done" : stills > 0 ? "motion" : null;
  return hasCut ? "done" : clips > 0 ? "next" : null;
}

/**
 * EDITOR MODE'S MAIN VIEW: THE WHOLE FILM (owner, 2026-11-19, of the approved prototype: "the proof of concept had alot
 * more in the editor"). At every stage, sketch, still and clip side by side: the header (the film, the lens, the GPU
 * as the ledger reads it, Dock | Editor and Export), the Cut panel (scenes and shots, with what each has reached and
 * what is out of date), the monitor (the selected slot's best picture, the whole film playing as an animatic that
 * upgrades itself shot by shot), the shot inspector, and the timeline. The lens view (the shot's takes in Compare, its
 * board, or the cut's own editor at Edit once a cut exists) and the film's lanes stay one press away: "Lens", a stage
 * chip, or a pick in the lanes.
 *
 * It reads; the presses that write are each an existing owner's, said beside the press: a plan draft accepted through
 * the plan's gate (P2), a Shot order proposal accepted in its card (P3), a still's words through its still direction's
 * preview and accept, a render through the shot's own admission with its cost shown first.
 */
export function FilmEditor({ project, characters = [], locations = [], lens, view: heldView, shot, onLens, onClose, onSelectShot, onShotUpdated, onProjectUpdated, onOpenHelp, lensView, startCut, slots = {} }: {
  project: Project;
  characters?: readonly Character[];
  locations?: readonly Location[];
  lens: FilmTimelineLens;
  /** What is shown, the whole film or the lens, when the host holds it (the workspace does, in the address); else held here. */
  view?: FilmEditorView;
  /** The workspace's selected shot: its slot opens selected, and choosing a built slot chooses its shot. */
  shot: Shot | null;
  /** Chooses the lens and, when given, what is shown with it. */
  onLens: (lens: FilmTimelineLens, view?: FilmEditorView) => void;
  /** Dock: closes the layer, back to the same stage and shot. */
  onClose: () => void;
  onSelectShot: (shotId: string) => void;
  onShotUpdated: (shot: Shot) => void;
  onProjectUpdated: (project: Project) => void;
  onOpenHelp: () => void;
  /** The lens view (P9): Compare at Still and Motion, the board at Board, the cut or what it waits for at Edit. Shown by "Lens". */
  lensView?: ReactNode;
  /** Start the cut (P9), in the bar while the film has none. */
  startCut?: ReactNode;
  slots?: FilmEditorSlots;
}) {
  const conversation = useDirectorConversation(project.id);
  const state = conversation.snapshot?.state;
  const story = state?.story?.adoptedProposal?.content;
  const preview = filmPlanPreview({ artifacts: state?.artifacts, placeNames: story?.locations.map((place) => place.name),
    castNames: Object.fromEntries((story?.characters ?? []).flatMap((person) => person.libraryId ? [[person.libraryId, person.name]] : [])) });
  const pictures = filmPlanPictures({ story, locations, characters });
  const board = project.storyboardBoard ?? null;
  const live = useFilmEditorLive(project);
  const draft = useFilmPlanDraft({ projectId: project.id, artifacts: state?.artifacts, panels: board?.panels ?? [], shots: project.shots,
    onAccepted: async () => { await conversation.refresh(); onProjectUpdated(await fetchProject(project.id)); } });
  const order = useShotOrderProposal({ projectId: project.id, onProjectChanged: onProjectUpdated, loadPending: false });
  const drafting = !!preview && draft.ops.length > 0 && !!draft.before && !!draft.after;
  const shownPreview = drafting ? filmPlanPreviewWithDraft(preview!, draft.before!, draft.after!, draft.ops) : preview;
  const sequence = currentEditSequence(project.editor);
  const reading = { panels: board?.panels ?? [], sequence, activeWork: live.activeWork, staleSketchPanelIds: live.staleSketchPanelIds, staleStillShotIds: live.staleStillShotIds, runs: live.runs, renders: live.renders };
  const accepted = filmTimeline({ preview, panels: board?.panels ?? [], shots: project.shots, staleSketchPanelIds: live.staleSketchPanelIds, sequence });
  /* WHAT A GESTURE CHANGES: an editable plan takes a draft (P2); a film of built Shots with no plan takes a proposal (P3). */
  const editable = draft.foundation.editable && accepted?.source === "plan" && preview?.status === "accepted";
  const [pending, setPending] = useState<FilmEditorPending | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const baseModel = filmEditorModel({ projectId: project.id, timeline: accepted, shots: project.shots, ...reading });
  const baseOrder = baseModel.shots.flatMap((row) => row.shot ? [row.shot.id] : []);
  /* A pending Shot order is shown as the film it would make: the Shots in that order, each held for its length. */
  const pendingShots = !editable && pending?.order ? project.shots.map((row) => ({ ...row, index: (pending.order!.indexOf(row.id) + 1) || row.index + 1000 })) : null;
  const timeline = pendingShots ? null : drafting ? filmTimeline({ preview: shownPreview, panels: board?.panels ?? [], shots: project.shots, staleSketchPanelIds: live.staleSketchPanelIds, sequence }) : accepted;
  const model = pendingShots ? filmEditorModel({ projectId: project.id, timeline: null, shots: pendingShots, ...reading }) : drafting ? filmEditorModel({ projectId: project.id, timeline, shots: project.shots, ...reading }) : baseModel;
  const fps = timeline?.fps ?? project.fps ?? 24;
  const total = model.totalSeconds;

  /* The bed is the clock (the animatic's rule): the song, else the voiceover; with a song the voiceover plays along. */
  const bed = projectAudioBed(project);
  const audioSrc = bed ? viewUrl(bed.track.ref) : null;
  const voice = bed?.slot === "song" ? project.voiceover ?? null : null;
  const voiceSrc = voice ? viewUrl(voice.ref) : null;
  const player = useAnimaticPlayback({ total, audioSrc, voiceSrc });

  /* J, K and L (spec §5.1): back or forward, faster each press; K stops. Forward at 1× is the animatic's own clock (the
     song plays along); any other rate is a frame clock of its own, silent. */
  const [rate, setRate] = useState(0);
  const playing = player.playing || rate !== 0;
  const clockRef = useRef(player.clock);
  clockRef.current = player.clock;
  const seek = player.seek;
  useEffect(() => {
    if (rate === 0 || rate === 1) return;
    let handle = 0, last = typeof performance !== "undefined" ? performance.now() : Date.now();
    const frame = () => {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now(), dt = Math.min(0.5, (now - last) / 1000);
      last = now;
      const next = clockRef.current + dt * rate;
      if (next <= 0 || next >= total) { seek(Math.max(0, Math.min(total, next))); setRate(0); return; }
      seek(next);
      handle = typeof requestAnimationFrame === "function" ? requestAnimationFrame(frame) : Number(setTimeout(frame, 16));
    };
    handle = typeof requestAnimationFrame === "function" ? requestAnimationFrame(frame) : Number(setTimeout(frame, 16));
    return () => { if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(handle); else clearTimeout(handle); };
  }, [rate, total, seek]);
  useEffect(() => { if (!player.playing && rate === 1) setRate(0); }, [player.playing, rate]);
  const shuttle: FilmEditorShuttle = {
    rate,
    stop: () => { setRate(0); player.setPlaying(false); },
    forward: () => { const next = rate > 0 ? Math.min(8, rate * 2) : 1; if (next === 1) { if (player.clock >= total - 0.01) player.seek(0); player.setPlaying(true); } else player.setPlaying(false); setRate(next); },
    back: () => { player.setPlaying(false); setRate(rate < 0 ? Math.max(-8, rate * 2) : -1); },
    toggle: () => { if (playing) { setRate(0); player.setPlaying(false); } else { if (player.clock >= total - 0.01) player.seek(0); setRate(1); player.setPlaying(true); } },
  };

  /* The selected slot: the one chosen here (a placeholder too), else the workspace's shot, else the first. A shot chosen
     since somewhere else (the film lanes, the lens, match frame) wins over an older choice here, so coming back to the
     whole film shows the shot that was picked last. */
  const [chosen, setChosen] = useState<{ readonly key: string; readonly shotIds: readonly (string | null)[] } | null>(null);
  const fromShot = shot ? model.shots.find((row) => row.shot?.id === shot.id) ?? null : null;
  const chosenRow = chosen && chosen.shotIds.includes(shot?.id ?? null) ? model.shots.find((row) => row.key === chosen.key) ?? null : null;
  const selected = chosenRow ?? fromShot ?? model.shots[0] ?? null;
  const at = filmEditorShotAt(model.shots, player.clock);
  const onScreen = playing ? model.shots[at] ?? selected : (selected && player.clock >= selected.startSeconds && player.clock < selected.startSeconds + selected.seconds ? selected : model.shots[at] ?? selected);
  const shotRef = useRef(shot?.id ?? null);
  shotRef.current = shot?.id ?? null;
  const choose = useCallback((row: FilmEditorShot) => {
    /* The workspace's shot as it is now, and as this choice makes it: either still means this choice stands. */
    setChosen({ key: row.key, shotIds: [shotRef.current, row.shot?.id ?? shotRef.current] });
    if (!(clockRef.current >= row.startSeconds && clockRef.current < row.startSeconds + row.seconds)) seek(row.startSeconds);
    if (row.shot) onSelectShot(row.shot.id);
  }, [seek, onSelectShot]);
  /* Opened on a shot (the stage's), the playhead starts at it, so the monitor shows the shot the inspector names. */
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !fromShot) return;
    opened.current = true;
    if (!(clockRef.current >= fromShot.startSeconds && clockRef.current < fromShot.startSeconds + fromShot.seconds)) seek(fromShot.startSeconds);
  }, [fromShot, seek]);

  const [marks, setMarks] = useState<{ readonly in: number | null; readonly out: number | null }>({ in: null, out: null });
  const [guides, setGuides] = useState(false);
  const hasCut = !!sequence;
  /* WHAT IS SHOWN FOLLOWS WHAT IS PICKED (owner, 2026-11-22: "it doesn't auto toggle"): a stage chip opens its lens (Edit
     returns to the whole film), a pick in the film lanes opens the lens of its row, and Whole film | Lens still switches
     by hand. Each press says both to the host, which keeps them in the address. */
  const [ownView, setOwnView] = useState<FilmEditorView>("film");
  const shownView: FilmEditorView = lensView ? heldView ?? ownView : "film";
  const show = (next: FilmTimelineLens, nextView: FilmEditorView) => { setOwnView(nextView); onLens(next, nextView); };

  const seekFrame = (frames: number) => { shuttle.stop(); player.seek(Math.round(player.clock * fps + frames) / fps); };
  const jumpCut = (direction: -1 | 1) => {
    shuttle.stop();
    const cuts = filmEditorCuts(model);
    const target = direction > 0 ? cuts.find((cutAt) => cutAt > player.clock + 1e-3) : [...cuts].reverse().find((cutAt) => cutAt < player.clock - 1e-3);
    if (target !== undefined) player.seek(target);
  };
  const mark = (which: "in" | "out") => setMarks((current) => {
    const next = { ...current, [which]: Math.round(player.clock * fps) / fps };
    return next.in !== null && next.out !== null && next.out < next.in ? { in: next.out, out: next.in } : next;
  });
  const transport = { start: () => { shuttle.stop(); player.seek(0); }, end: () => { shuttle.stop(); player.seek(total); }, previous: () => jumpCut(-1), next: () => jumpCut(1),
    back: () => seekFrame(-1), forward: () => seekFrame(1), markIn: () => mark("in"), markOut: () => mark("out"), clearMarks: () => setMarks({ in: null, out: null }) };

  /* THE KEYS (spec §5.1), read from the one table: the cut's rows act on the film while this view is on screen. No key
     queues GPU work, and none acts while the artist is typing. */
  /* The same keys in the popped-out monitor's window: its keydowns are handed to this handler. */
  const keyHandler = useRef<((event: KeyboardEvent) => void) | null>(null);
  const popout = useFilmEditorPopout({ title: `${project.name} · monitor`, onKey: (event) => keyHandler.current?.(event) });
  const keys = useRef({ shuttle, transport, view: shownView, seek, blade: null as (() => void) | null, draft, layer: {} as Partial<Record<string, () => void>> });
  keys.current = { shuttle, transport, view: shownView, seek, blade: null, draft, layer: {} };
  useEffect(() => {
    if (typeof window === "undefined") return;
    function onKey(event: KeyboardEvent) {
      if (keys.current.view !== "film" || shortcutTyping(event.target)) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("[role='dialog']:not([data-film-editor])")) return;
      /* Editor mode's own keys for the take section: [ ] step Compare's take in front, C its view, G New take…, F match frame. */
      const layerHit = shortcutFor(event, ["layer"]), layerRun = layerHit ? keys.current.layer[layerHit.action] : undefined;
      if (layerRun) { event.preventDefault(); layerRun(); return; }
      const hit = shortcutFor(event, ["cut"]);
      if (!hit) return;
      const { shuttle: s, transport: t, seek: to } = keys.current;
      const act: Partial<Record<typeof hit.action, () => void>> = {
        play: s.toggle, "shuttle-back": s.back, "shuttle-stop": s.stop, "shuttle-forward": s.forward,
        "frame-back": t.back, "frame-forward": t.forward, "second-back": () => { s.stop(); to(clockRef.current - 1); }, "second-forward": () => { s.stop(); to(clockRef.current + 1); },
        "cut-previous": t.previous, "cut-next": t.next, "mark-in": t.markIn, "mark-out": t.markOut, "marks-clear": t.clearMarks,
        ...(keys.current.blade ? { "tool-blade": keys.current.blade } : {}),
        ...(keys.current.draft.ops.length || keys.current.draft.undone.length ? { undo: keys.current.draft.undo, redo: keys.current.draft.redo } : {}),
      };
      const run = act[hit.action];
      if (!run) return;
      if (hit.action === "play" && target?.closest?.("button, a, summary, input, select") && !target.closest("[data-film-editor-keys]")) return;
      event.preventDefault();
      run();
    }
    keyHandler.current = onKey;
    const host = window;
    host.addEventListener("keydown", onKey);
    return () => host.removeEventListener("keydown", onKey);
  }, []);

  const gpuWords = filmEditorGpuWords(model, { progress: live.progress, elapsedSeconds: live.runningSince ? (live.now - live.runningSince.at) / 1000 : null, machineQueued: live.machineQueued });
  const busy = !!model.running || (live.machineQueued ?? 0) > 0;
  const proposing = drafting || !!pending || (!!order.view && order.view.proposal.decision === null);
  const keyOf = (row: FilmEditorShot) => row.placeholder?.draft?.key ?? (draft.before && row.placeholder ? filmDraftKeyAt(draft.before, row.placeholder.sceneId, row.placeholder.slot) : null);
  function request(next: FilmEditorRequest, line: string, after?: readonly string[]) {
    setNote(null);
    if (next.kind === "refused") { setNote(next.reason); return; }
    if (next.kind === "draft") { draft.add(next.ops); return; }
    setPending((current) => ({ order: after ?? current?.order ?? null, extra: [...(current?.extra ?? []), ...next.ops.filter((op) => op.op !== "move" && op.op !== "order")], lines: [...(current?.lines ?? []), line] }));
  }
  /* The blade at the playhead: a proposed split of the shot under it, never a cut made here. */
  const blade = () => {
    const row = model.shots[filmEditorShotAt(model.shots, player.clock)];
    if (!row) return;
    const offset = player.clock - row.startSeconds;
    request(filmEditorSplit({ structure: editable ? draft.after ?? draft.before : null, key: editable ? keyOf(row) : null, shotId: row.shot?.id ?? null, seconds: row.seconds, offset, fps }),
      `Blade: shot ${row.label}${row.title ? ` “${row.title}”` : ""} split at +${offset.toFixed(1)} s into two shots`);
  };
  const canPropose = editable || baseOrder.length > 0;
  const gestures = useFilmEditorGestures({ model, fps, editable, structure: editable ? draft.after ?? draft.before : null, keyOf, bounds: filmPlanShotBounds(fps),
    beatSeconds: null, onRequest: request, onNote: setNote, onSelect: choose, onSeekScene: (index) => { shuttle.stop(); seek(model.scenes[index]?.startSeconds ?? 0); } });
  async function proposeOrder() {
    const ops = filmEditorPendingOps(baseOrder, pending);
    if (!ops.length) {
      /* Moves that cancel out send nothing: say why, rather than a Review that does nothing. */
      const refusal = pending?.order ? filmEditorOrderRequest(baseOrder, pending.order) : null;
      setNote(refusal?.kind === "refused" ? refusal.reason : "Nothing to propose: the film is as it was.");
      return;
    }
    if (await order.propose(ops, "artist")) setPending(null);
  }
  const shownNote = note ?? draft.note ?? draft.error;
  /* P7'S POPOVERS ON THE SHOT'S CLIP IN THE CUT (New take, Bridge, Speed, Upscale ×2, the cut at quality): each shows its
     words, its lane and its cost before its own press, and every result is a new take. They need a cut to start from. */
  const cutPlan = (() => { try { return sequence ? planEditSequence(sequence) : null; } catch { return null; } })();
  /* A song added in the cut (not the project's song) is drawn on A2 and plays with the film; a project song stays the bed. */
  const cutMusic = bed?.slot === "song" ? [] : filmEditorCutSounds(cutPlan);
  const [aiAsk, setAiAsk] = useState<EditAiOperationAsk | null>(null);
  const aiStamp = useRef(0);
  const cutPost = useCutPost(project.id, onProjectUpdated);
  /* KEEP OR MUTE EACH CLIP'S SOUND (step 3 of the clip-audio plan): the cut's own `update` of its A1 item's gain, built
     from the cut as it is saved when the press lands, one history entry each; Undo here is the cut's own undo, offered
     only while the cut's history still stands on that entry, so it never undoes an edit made after it. */
  const clipSounds = sequence ? editClipSounds(sequence) : null;
  const [soundEdit, setSoundEdit] = useState<{ readonly entryId: string; readonly words: string; readonly undone: boolean } | null>(null);
  async function changeSound(shotIds: readonly string[] | null, keep: boolean, words: string) {
    setNote(null);
    const answer = await cutPost.send((reading) => {
      const batch = reading.sequence ? editClipSoundBatch(reading.sequence, shotIds, keep) : { refusal: "The film has no cut yet: start the cut first." };
      return "refusal" in batch ? batch : { action: "commands", label: words, commands: batch.commands };
    });
    if (!answer.ok) { setNote(answer.error); return; }
    const entryId = answer.reading.editor?.cursor;
    setSoundEdit(entryId ? { entryId, words, undone: false } : null);
  }
  async function undoSound() {
    const edit = soundEdit;
    if (!edit) return;
    const answer = await cutPost.send((reading) => edit.undone
      ? reading.editor?.redoIds[0] === edit.entryId ? { action: "redo" } : { refusal: `The cut has changed since “${edit.words}” was undone; redo it on the Edit lens.` }
      : reading.editor?.cursor === edit.entryId ? { action: "undo" } : { refusal: `The cut has changed since “${edit.words}”; undo it on the Edit lens, where its history is.` });
    if (!answer.ok) { setNote(answer.error); setSoundEdit(null); return; }
    setSoundEdit({ ...edit, undone: !edit.undone });
  }
  const soundLast = soundEdit && project.editor && (soundEdit.undone ? project.editor.redoIds[0] === soundEdit.entryId : project.editor.cursor === soundEdit.entryId)
    ? { words: soundEdit.words, undone: soundEdit.undone } : null;
  const clipSound: FilmEditorClipSound = {
    sounds: clipSounds, lines: sequence ? editClipLines(sequence) : null, busy: cutPost.busy, last: soundLast, onUndo: () => void undoSound(),
    onToggle: (row, sound) => { const keep = sound.state !== "kept"; void changeSound([sound.shotId], keep, `${keep ? "Keep" : "Mute"} shot ${row.label}'s sound`); },
    onAll: (keep) => void changeSound(null, keep, `${keep ? "Keep" : "Mute"} every clip's sound`),
    audition: (shotId) => sequence ? editShotSoundAudition(sequence, shotId) : null,
    tracks: filmEditorTrackSwitches(sequence),
    onTrack: (lane, on) => void changeTrack(lane, on),
  };
  /* A LANE'S WHOLE TRACK ON OR OFF: the cut's own track mute, read from the cut as it is saved when the press lands. */
  async function changeTrack(lane: "clip" | "music", on: boolean) {
    setNote(null);
    const name = lane === "music" ? "the music" : "the clips' sound";
    const words = `${on ? "Turn on" : "Mute"} ${name}`;
    const answer = await cutPost.send((reading) => {
      const now = filmEditorTrackSwitches(reading.sequence ?? null)[lane];
      return now ? { action: "commands", label: words, commands: filmEditorTrackSwitchCommands(now, on) } : { refusal: `The cut has no track for ${name}.` };
    });
    if (!answer.ok) { setNote(answer.error); return; }
    const entryId = answer.reading.editor?.cursor;
    setSoundEdit(entryId ? { entryId, words, undone: false } : null);
  }
  /* The monitor plays the on-screen clip's sound at the cut's level for it (owner decision A.3), and says when that is another take's. */
  const monitorSound = filmEditorMonitorSound({ sequence, shot: onScreen?.shot ?? null, bed: !!audioSrc, sourceSeconds: onScreen ? Math.max(0, player.clock - onScreen.startSeconds) : 0 });
  const ai: FilmEditorAi = {
    hasCut: !!(sequence && cutPlan),
    instanceOf: (shotId) => {
      if (!sequence || !cutPlan) return { refusal: "These start from the shot's clip in the cut, and the film has no cut yet: start the cut from this bar first." };
      const instanceId = cutInstanceOfShot(sequence, cutPlan, shotId);
      return instanceId ? { instanceId } : { refusal: "The cut does not play this shot, so there is no clip of it there to start from." };
    },
    open: (op, instanceId) => { setAiWhere(takesFor?.where === "popout" && popout.target ? "popout" : null); setAiAsk({ op, instanceId, at: ++aiStamp.current }); },
  };
  const [takesFor, setTakesFor] = useState<{ readonly key: string; readonly anchor: { readonly left: number; readonly top: number; readonly bottom: number }; readonly where?: "popout" } | null>(null);
  /* Where the last AI operation card was asked from: the popped-out monitor shows its own, the Editor its own. */
  const [aiWhere, setAiWhere] = useState<"popout" | null>(null);
  const [bridgeOpen, setBridgeOpen] = useState<{ readonly index: number; readonly anchor: { readonly left: number; readonly top: number; readonly bottom: number } | null } | null>(null);
  const [command, setCommand] = useState<CompareCommand | null>(null);
  const compareStamp = useRef(0);
  const selectedShot = selected?.shot ? project.shots.find((row) => row.id === selected.shot!.id) ?? null : null;
  const compareLens: "still" | "motion" = lens === "still" || lens === "motion" ? lens : selectedShot?.clip ? "motion" : "still";
  const newTakeFor = (shotId: string | null): CompareNewTake => {
    if (!shotId) return { refusal: "Choose a shot first." };
    const via = ai.instanceOf(shotId);
    return "instanceId" in via ? { open: () => ai.open("new-take", via.instanceId) } : { refusal: `${via.refusal} With no cut, a new clip is queued from the shot's take stack on the timeline, its cost shown first.` };
  };
  const takesRow = takesFor ? model.shots.find((row) => row.key === takesFor.key) ?? null : null;
  const ask = (action: "take-previous" | "take-next" | "compare") => () => { if (!selectedShot) { setNote("Choose a shot first: its takes are in the inspector."); return; } setCommand({ action, at: ++compareStamp.current }); };
  keys.current.layer = {
    "take-previous": ask("take-previous"), "take-next": ask("take-next"), compare: ask("compare"),
    "new-take": () => {
      if (!selected?.shot) { setNote("Choose a built shot first."); return; }
      const via = ai.instanceOf(selected.shot.id);
      if ("instanceId" in via) ai.open("new-take", via.instanceId);
      else setTakesFor({ key: selected.key, anchor: { left: typeof window !== "undefined" && window.innerWidth ? window.innerWidth / 2 - 210 : 760, top: 640, bottom: 660 } });
    },
    "match-frame": () => setNote(sequence ? "Match frame reads the cut's playhead: open Lens at Edit, where the cut is." : "Match frame reads the cut's playhead, and there is no cut yet."),
  };
  const context: FilmEditorSlotContext = { project, lens, model, selected, onSelectShot, onOpenLens: (next) => show(next, "lens"), onShotUpdated, onProjectUpdated, compareLens, command,
    onCommandDone: (at) => setCommand((current) => current?.at === at ? null : current), newTake: newTakeFor(selectedShot?.id ?? null) };
  const takesShot = takesRow?.shot ? project.shots.find((row) => row.id === takesRow.shot!.id) ?? null : null;
  async function cancel(row: FilmEditorShot) {
    if (!row.shot) return;
    try {
      const answer = await stopShotRender(project.id, row.shot.id);
      setNote(answer.stopped ? `Stopped ${row.label}. The takes it had are kept.` : answer.stopRequested ? `Stop asked for ${row.label}: the worker ends it and frees the shot; earlier takes are untouched.` : answer.reason ?? `Nothing was running for ${row.label}.`);
    } catch (cause) { setNote(cause instanceof Error ? cause.message : "The render could not be stopped."); }
  }
  const median = (model.running?.job?.stage === "clip" ? model.measured?.clip : model.measured?.still)?.seconds ?? null;
  const timeLeft = median !== null && live.runningSince ? Math.max(0, median - (live.now - live.runningSince.at) / 1000) : null;
  keys.current.blade = canPropose ? blade : null;

  /* A1: the song (the bed when it is the song) and its beats, typed or measured; a voiceover is not music. */
  const beats = projectBeatTimes(project);
  const songTrack = bed?.slot === "song" ? bed.track : null;
  const song: FilmEditorTimelineSong | null = songTrack ? { name: songTrack.name, seconds: songTrack.durationSeconds, beats,
    basis: !beats.length ? null : songTrack.measuredBeats ? "measured" : "typed", bpm: songTrack.beatGrid?.bpm ?? null } : null;
  const [density, setDensity] = useState<"tracks" | "strip">("tracks");
  const lanes = slots.lanes ? slots.lanes(context) : null;
  const strip = density === "strip" && lanes ? lanes : undefined;
  const densityToggle = slots.lanes ? <div role="group" aria-label="Timeline density" className="zb-fe-seg flex shrink-0 gap-0.5 rounded-lg p-0.5">
    <button type="button" aria-pressed={density === "strip"} className="zb-fe-seg-btn focusable h-6 rounded-md px-2.5 text-xs font-semibold" onClick={() => setDensity("strip")}>Strip</button>
    <button type="button" aria-pressed={density === "tracks"} className="zb-fe-seg-btn focusable h-6 rounded-md px-2.5 text-xs font-semibold" onClick={() => setDensity("tracks")}>Tracks</button>
  </div> : null;

  /* The monitor, its transport and the AI operation cards are drawn once, in the Editor or in the popped-out window. */
  const monitor = <FilmEditorMonitor model={model} shot={onScreen} clock={player.clock} fps={fps} playing={playing} rate={rate} guides={guides} proposed={proposing} pictures={pictures}
    volume={monitorSound.volume} soundNote={monitorSound.note} />;
  const transportBar = (extra: ReactNode) => <FilmEditorTransport clock={player.clock} total={total} fps={fps} playing={playing} shuttle={shuttle} transport={transport} marks={marks} guides={guides}
    onGuides={() => setGuides((value) => !value)} blade={canPropose ? blade : null} extra={extra} />;
  const popOutButton = <Button size="sm" variant="ghost" data-film-popout-open="" title="Pop the monitor out into its own window: move it to another screen, resize it or make it full screen, and keep working here" onClick={popout.open}>Pop out</Button>;
  const aiOperations = sequence && cutPlan ? <EditAiOperations project={project} sequence={sequence} plan={cutPlan} ask={aiAsk} busy={cutPost.busy} onClose={() => setAiAsk(null)} onProjectUpdated={onProjectUpdated}
    onCommands={async (commands, label, imports) => (await cutPost.send(() => ({ action: "commands", label, commands, ...(imports?.length ? { imports: [...imports] } : {}) }))).ok} /> : null;
  return <div data-film-editor="" data-film-editor-view={shownView} data-gpu={busy ? "busy" : "idle"} className="zb-fe flex h-full min-h-0 flex-col">
    <header className="zb-fe-hdr flex min-h-14 shrink-0 items-center gap-3 px-4 py-2">
      <div className="flex min-w-0 shrink-0 items-baseline gap-3">
        <span className="zb-ed-eyebrow shrink-0 text-2xs font-semibold uppercase tracking-[0.3em] text-accent">Editor</span>
        <PanelTitle as="h2" className="max-w-xs truncate text-sm" title={project.name}>{project.name}</PanelTitle>
      </div>
      <nav aria-label="Lens" className="zb-fe-reel flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-1">
        {FILM_EDITOR_LENSES.map((row) => { const status = filmEditorLensStatus(row.id, model, hasCut), opens = filmEditorLensView(row.id);
          return <button key={row.id} type="button" aria-current={lens === row.id ? "step" : undefined} data-film-lens={row.id}
            title={opens === "lens" ? `${row.label} (${row.key}): open the ${row.label} lens for the chosen shot` : `${row.label} (${row.key}): back to the whole film and its cut`}
            className="zb-fe-reel-chip focusable flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 text-xs font-medium" onClick={() => show(row.id, opens)}>
            <span aria-hidden className={cn("zb-fe-dot size-1.5 shrink-0 rounded-full", status && `zb-fe-dot-${status}`)} /><kbd aria-hidden className="font-mono text-3xs opacity-60">{row.key}</kbd>{row.label}</button>; })}
      </nav>
      <p role="status" data-film-gpu={busy ? "busy" : "idle"} title="Read from the GPU ledger: one job at a time through the worker. Times are this machine's medians, said as about."
        className="zb-fe-gpu flex h-9 min-w-0 max-w-[22rem] shrink items-center gap-2 rounded-lg px-3 text-xs">
        <span aria-hidden className="zb-fe-halo relative size-2 shrink-0"><i className="absolute inset-0 rounded-full" /><b className="absolute inset-0 rounded-full" /></span>
        <span className="shrink-0 font-semibold text-fg">GPU</span><span className="min-w-0 truncate text-muted" data-film-gpu-words="">{gpuWords}</span>
      </p>
      {lensView && <div role="group" aria-label="What the editor shows" className="zb-fe-seg flex shrink-0 gap-0.5 rounded-lg p-0.5">
        <button type="button" aria-pressed={shownView === "film"} title="The whole film: the Cut panel, the monitor, the inspector and the timeline" className="zb-fe-seg-btn focusable h-7 rounded-md px-3 text-xs font-semibold" onClick={() => show(lens, "film")}>Whole film</button>
        <button type="button" aria-pressed={shownView === "lens"} title={hasCut ? "The lens: the shot's takes in Compare, its board, or the cut at Edit" : "The lens: the shot's takes in Compare, its board, or the film before the cut at Edit"} className="zb-fe-seg-btn focusable h-7 rounded-md px-3 text-xs font-semibold" onClick={() => show(lens, "lens")}>Lens</button>
      </div>}
      {startCut}
      <div role="group" aria-label="Where the film is shown" className="zb-fe-seg flex shrink-0 gap-0.5 rounded-lg p-0.5">
        <button type="button" aria-pressed={false} title="Close Editor mode (Esc): back to the same stage, shot and playhead, with the film docked under it" className="zb-fe-seg-btn focusable h-7 rounded-md px-3 text-xs font-semibold" onClick={onClose}>Dock</button>
        {/* Where the film is now: a lit label, not a press (it was a button that did nothing, 2026-11-22). Dock is the press. */}
        <span aria-current="true" data-on="" title="The film is in Editor mode, full screen. Dock returns it to the stage." className="zb-fe-seg-btn inline-flex h-7 items-center rounded-md px-3 text-xs font-semibold">Editor</span>
      </div>
      <FilmEditorExport project={project} hasCut={hasCut} model={model} onProjectUpdated={onProjectUpdated} onOpenCut={() => show("edit", "lens")} />
      <Button size="xs" variant="ghost" aria-label="Keyboard shortcuts" title="Every key (?)" onClick={onOpenHelp}>?</Button>
    </header>
    <div aria-hidden className="zb-fe-signal relative h-[3px] shrink-0" />
    {shownView === "lens" ? <div className="min-h-0 flex-1 px-3 pb-3 pt-2">{lensView}</div>
      : <main className="zb-fe-work grid min-h-0 flex-1 gap-3 px-4 pb-4 pt-3" style={{ "--fe-fps": fps } as CSSProperties}>
        <FilmEditorOutline project={project} model={model} selected={selected} proposed={proposing} onChoose={choose} />
        <section aria-label="Preview" className="zb-fe-stage flex min-h-0 min-w-0 flex-col gap-2.5">
          {popout.target
            ? <div data-film-popped="" className="zb-fe-monitor-wrap grid min-h-0 flex-1 place-items-center">
              <div className={cn(FILM_EDITOR_GLASS, "flex max-w-sm flex-col items-center gap-3 rounded-2xl px-6 py-5 text-center")}>
                <p className="text-sm font-semibold">The monitor is in its own window</p>
                <p className="text-meta text-muted">Move it to another screen, resize it or make it full screen there. It follows this timeline, and its takes and new takes are the same as here.</p>
                <div className="flex gap-2">
                  <Button size="sm" variant="subtle" data-film-popout-show="" onClick={popout.focus}>Show it</Button>
                  <Button size="sm" variant="ghost" data-film-popout-back="" onClick={popout.close}>Bring it back</Button>
                </div>
              </div>
            </div>
            : <>{monitor}{transportBar(popOutButton)}</>}
          {popout.refusal && <p role="status" data-film-popout-refusal="" className="text-meta text-danger">{popout.refusal}</p>}
          {audioSrc && <audio ref={player.audioRef} src={audioSrc} preload="auto" className="hidden" />}
          {voiceSrc && <audio ref={player.voiceRef} src={voiceSrc} preload="auto" className="hidden" />}
          {cutMusic.length > 0 && <FilmEditorCutMusic plan={cutPlan} sounds={cutMusic} clock={player.clock} playing={player.playing} />}
        </section>
        <FilmEditorInspector project={project} model={model} selected={selected} characters={characters} context={context} slots={slots} editable={editable} planReading={!conversation.snapshot && !conversation.error}
          shotList={selected?.unitId ? (state?.artifacts ?? []).filter((row) => row.kind === "film.shots" && row.status === "accepted" && row.key === selected.unitId).map((row) => ({ id: row.id, key: row.key, content: row.content }))[0] ?? null : null}
          onPlanAccepted={async () => { await conversation.refresh(); onProjectUpdated(await fetchProject(project.id)); }} onProjectUpdated={onProjectUpdated} />
        <FilmEditorTimeline model={model} projectId={project.id} bed={bed?.slot ?? null} clipSound={clipSound} fps={fps} clock={player.clock} progress={live.progress && live.progress.max > 0 ? live.progress.value / live.progress.max : null}
          selectedKey={selected?.key ?? null} marks={marks} song={song} cutMusic={cutMusic} sequence={sequence} onChoose={choose} onSeek={(seconds) => { shuttle.stop(); seek(Math.min(total, seconds)); }}
          onOpenHelp={onOpenHelp} toolbar={densityToggle} lanesView={strip} gestures={canPropose ? gestures : undefined} timeLeft={timeLeft}
          openTakes={takesFor?.key ?? null} onTakes={(row, anchor) => { if (row.shot) setTakesFor(takesFor?.key === row.key ? null : { key: row.key, anchor }); else setNote(`${row.label} is planned and not built yet: its takes begin once it is built on Board.`); }}
          onCancel={(row) => void cancel(row)} joins={(view) => <FilmEditorJoins model={model} view={view} ai={ai} open={bridgeOpen?.index ?? null} onOpen={(index, anchor) => setBridgeOpen(index === null ? null : { index, anchor })} />}
          overlay={<FilmEditorProposalBar project={project} mode={editable ? "plan" : "shots"} draft={draft} order={order} pending={pending} baseOrder={baseOrder} base={baseModel} proposed={model}
            note={shownNote} onClearNote={() => { setNote(null); draft.clearNote(); }} onRefusePending={() => setPending(null)} onAcceptPending={() => void proposeOrder()} />} />
      </main>}
    {shownView === "film" && takesRow && takesShot && takesFor && takesFor.where !== "popout" && <FilmEditorTakePopover project={project} shot={takesShot} row={takesRow} anchor={takesFor.anchor} ai={ai}
      onClose={() => setTakesFor(null)} onShotUpdated={onShotUpdated} onProjectUpdated={onProjectUpdated} />}
    {shownView === "film" && bridgeOpen && <FilmEditorBridgeCard model={model} ai={ai} index={bridgeOpen.index} anchor={bridgeOpen.anchor} onClose={() => setBridgeOpen(null)} />}
    {shownView === "film" && aiWhere !== "popout" && aiOperations}
    {/* THE POPPED-OUT MONITOR: the same monitor, transport, take stack and AI operation cards, in their own window. */}
    {popout.target && <FilmEditorPopoutPortal target={popout.target}>
      <div data-film-popout-window="" className="flex h-full min-h-0 flex-col gap-2.5 p-3">
        <header className="flex shrink-0 items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold">{`${project.name} · ${onScreen ? `${onScreen.label} · ${onScreen.title || "Untitled shot"}` : "no shot yet"}`}</p>
          <Button size="sm" variant="subtle" data-film-popout-takes="" disabled={!onScreen?.shot}
            title={onScreen?.shot ? `Shot ${onScreen.label}'s takes, and what more the GPU can make of it: New take, Retake a stretch, Make it longer, Bridge, Upscale` : "The shot on screen is not built yet, so it has no takes"}
            onClick={(event) => {
              if (!onScreen?.shot) return;
              const box = event.currentTarget.getBoundingClientRect();
              setTakesFor(takesFor?.key === onScreen.key && takesFor.where === "popout" ? null : { key: onScreen.key, anchor: { left: box.left, top: box.top, bottom: box.bottom }, where: "popout" });
            }}>Takes and new takes</Button>
        </header>
        {monitor}
        {transportBar(<Button size="sm" variant="ghost" data-film-popout-back="" title="Close this window and put the monitor back in the Editor" onClick={popout.close}>Bring back</Button>)}
        {takesRow && takesShot && takesFor?.where === "popout" && <FilmEditorTakePopover project={project} shot={takesShot} row={takesRow} anchor={takesFor.anchor} ai={ai} inPlace view={popout.view}
          onClose={() => setTakesFor(null)} onShotUpdated={onShotUpdated} onProjectUpdated={onProjectUpdated} />}
        {aiWhere === "popout" && aiOperations}
      </div>
    </FilmEditorPopoutPortal>}
  </div>;
}
