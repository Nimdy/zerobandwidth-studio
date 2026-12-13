"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button, CONTROL_SURFACE, PANEL_1, PANEL_2, PanelTitle, Select, Spinner } from "@/components/ui/primitives";
import { EditSequenceInspector } from "@/components/editor/edit-sequence-inspector";
import { EditSequenceTimeline } from "@/components/editor/edit-sequence-timeline";
import { EditSequencePreview } from "@/components/editor/edit-sequence-preview";
import { sourceInstance, type EditTrimView } from "@/components/editor/edit-sequence-timeline";
import { EditSequenceUpdates } from "@/components/editor/edit-sequence-updates";
import { EditReviewFix } from "@/components/editor/edit-review-fix";
import { EditAddSound } from "@/components/editor/edit-add-sound";
import { editAddSoundCommands, type EditSoundRole } from "@/lib/projects/edit-add-sound";
import { EditAiOperations, type EditAiOperationAsk } from "@/components/editor/edit-ai-operations";
import { EditTitleInspector, EditTitlesMenu } from "@/components/editor/edit-sequence-titles";
import { EditSequenceMixer } from "@/components/editor/edit-sequence-mixer";
import { EditSequenceBeats } from "@/components/editor/edit-sequence-beats";
import { CutExportMenu } from "@/components/export-panel";
import { editSequenceAspect } from "@/lib/projects/edit-export";
import type { EditSkim } from "@/components/editor/edit-sequence-preview";
import { useSourceThumbnails } from "@/components/editor/use-source-thumbnails";
import { editBeatFrames } from "@/lib/projects/edit-beats";
import { EDIT_TITLE_PLAIN, editLookPalette, editTitleTrackId } from "@/lib/projects/edit-titles";
import { projectBeatTimes } from "@/lib/projects/project-song";
import { directorConversationRequestId as editSequenceId, useDirectorConversation } from "@/components/director/use-director-conversation";
import { applyEditSequenceCommand, planEditSequence, type EditSequence, type EditSequenceCommand, type EditInstance } from "@/lib/projects/edit-sequence";
import { editSequenceExportVerdict, editSequenceExportVerdictWords as exportVerdictWords, editSequenceFilmCompletion, editSequenceFilmCompletionWords, type EditSequenceExportVerdictInput,
  type EditSequenceFilmCompletionInput, type EditSequenceReading, type EditSequencePostInput, type EditSourceImport } from "@/lib/projects/edit-sequence-state";
import { editCutRibbons, editSpineTrackId, type EditSceneOf } from "@/lib/projects/edit-sequence-updates";
import { shortcutFor, shortcutTyping, type ShortcutAction } from "@/lib/projects/workspace-shortcuts";
import { filmPlanPreview } from "@/lib/director/film-plan-preview";
import { directorUsesFilmPlanning } from "@/lib/director/program";
import { filmTimeline } from "@/lib/projects/film-timeline";
import { cutInstanceOfShot } from "@/lib/projects/take-compare";
import { viewUrl } from "@/lib/api-client";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumberLabel, shotNumbers } from "@/lib/projects/shot-number";
import type { DirectorEditSequenceContext } from "@/lib/director/edit-sequence-types";
import { cn } from "@/lib/utils";

type WithoutPrecondition<T> = T extends unknown ? Omit<T, "expected" | "requestId"> : never;
/** The route's body: an edit command, or the artist's verdict on a master or decision about the film, which that route alone records. */
type EditRequest = EditSequencePostInput | EditSequenceExportVerdictInput | EditSequenceFilmCompletionInput;
type EditAction = WithoutPrecondition<EditRequest>;
/** P6: the source bin's name for an imported sound, and the track choice that adds A4 · SFX to a cut made before it. */
const SFX_LABEL = "Sound · ";
const NEW_SFX_TRACK = "a4:new";
/* THE PICTURE'S SHARE OF THE CUT'S HEIGHT (editor acceptance U5, 2026-11-27). The monitor and timeline rows split what the
   workspace leaves by this share, above floors in app/globals.css small enough that the split applies at the workspace's
   own minimum height. Before, the floors were 250 px + 272 px against about 500 px left on Edit at 1314×969, 1440×900 and
   1920×1080, so both rows sat at their floors, the share never applied and the Program picture opened 149 px tall (264×149
   in a 1530 px wide box). At 0.70 it opens at 40% of the workspace's height; the timeline's lanes scroll. 0.62 was the old
   default and was saved with every view preference whether or not the artist moved the separator, so it reads as unset. */
const MONITOR_SHARE = { initial: 0.7, min: 0.3, max: 0.8, legacyDefault: 0.62 } as const;
const clampMonitorShare = (value: number) => Math.max(MONITOR_SHARE.min, Math.min(MONITOR_SHARE.max, value));
/** A sound's name without the source bin's "Sound · " prefix. */
function soundName(label: string): string { return label.startsWith(SFX_LABEL) ? label.slice(SFX_LABEL.length) : label; }
function sfxTrackChoice(sequence: Pick<EditSequence, "tracks">): string { return sequence.tracks.some(track => track.id === "a4" && track.kind === "audio") ? "a4" : NEW_SFX_TRACK; }
/** Minutes and seconds, for a player an artist reads ("2:59"), not a timecode. */
function clockOf(frames: number, fps: number): string { const seconds = Math.floor(frames / Math.max(1, fps)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; }

export interface SequenceEditorCompanionActions {
  preview: () => void;
  undo: (entryId: string) => Promise<void>;
  entryId: string | null;
  canUndo: boolean;
  busy: boolean;
}

/** What Editor mode asks of the mounted cut (P9): its playhead, for match frame, and P7's New take popover, for G. */
export interface EditCutHandle {
  /** The playhead's frame now. */
  readonly frame: () => number;
  /** Open the New take popover on this shot's clip in the cut (the selected one when it is this shot's); false when the cut has none. */
  readonly newTake: (shotId: string) => boolean;
}

export function EditSequenceEditor({ project, onProjectUpdated, onContextReader, reviewTarget, directorCompanion, directorCollapsed, onCompanionActions, layer = false, aside, onSelectShot, keyboard = true, onCutHandle, guided }: {
  project: Project; onProjectUpdated: (project: Project) => void;
  /** THE DIRECTOR'S EDIT STEP (owner, 2026-12-07: "the UX is bad for new users... director and advanced tab are the same
      render"): one press makes the cut, and over the cut three steps say what to do: watch it, change a shot, export it.
      Advanced and Editor mode keep every control. `keep` is the take-keeping line the workspace owns. */
  guided?: { readonly keep?: ReactNode; readonly onOpenMotion?: (shotId?: string) => void; readonly onOpenEditor?: () => void };
  onContextReader?: (reader: (() => DirectorEditSequenceContext | null) | null) => void;
  reviewTarget?: { id: number; context: DirectorEditSequenceContext | null } | null;
  directorCompanion?: ReactNode;
  directorCollapsed?: boolean;
  onCompanionActions?: (actions: SequenceEditorCompanionActions | null) => void;
  /** Editor mode (spec §6.3): the cut fills the full-screen layer, with `aside` (the take stack) beside its monitor. */
  layer?: boolean;
  aside?: ReactNode;
  /** The selected clip's shot, so the workspace and the take stack follow the cut's selection. */
  onSelectShot?: (shotId: string) => void;
  /** Answer the cut's keys from the shortcut registry while mounted (spec §5.1). */
  keyboard?: boolean;
  /** Editor mode's hold on the mounted cut: its playhead and its New take popover (P9). */
  onCutHandle?: (handle: EditCutHandle | null) => void;
}) {
  const [reading, setReading] = useState<EditSequenceReading | null>(null);
  const latest = useRef(reading); latest.current = reading;
  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const generation = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<EditRequest | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [linkedEdits, setLinkedEdits] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sourceSelection, setSourceSelection] = useState("");
  const [range, setRange] = useState({ inFrame: "0", outFrame: "0" });
  const [trackId, setTrackId] = useState("");
  const [audioTrackId, setAudioTrackId] = useState("");
  const [includeAudio, setIncludeAudio] = useState(false);
  const [name, setName] = useState("First cut");
  const [versionName, setVersionName] = useState("");
  const [draftCommands, setDraftCommands] = useState<EditSequenceCommand[] | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [selectionPart, setSelectionPart] = useState<"clip" | "transition">("clip");
  const [monitorShare, setMonitorShare] = useState<number>(MONITOR_SHARE.initial);
  /* P5: the sequence's own In and Out marks, the trim monitor while a drag lasts, and J's reverse shuttle. */
  const [marks, setMarks] = useState<{ in: number | null; out: number | null }>({ in: null, out: null });
  const [trimView, setTrimView] = useState<EditTrimView | null>(null);
  const [reverse, setReverse] = useState(false);
  /* P6: the shuttle's speed (J or L again: 1×, 2×, 4×), the monitor's proxies, audio scrub, the trim loop, the skim and a selected title. */
  const [shuttleRate, setShuttleRate] = useState(1);
  const [proxy, setProxy] = useState(true);
  const [scrubAudio, setScrubAudio] = useState(false);
  const [trimLoop, setTrimLoop] = useState(true);
  const [skim, setSkim] = useState<EditSkim | null>(null);
  const [selectedTitleId, setSelectedTitleId] = useState<string | null>(null);
  const [sfx, setSfx] = useState<{ busy: boolean; message: string | null; error: boolean }>({ busy: false, message: null, error: false });
  const [notice, setNotice] = useState<string | null>(null);
  /* P7: the AI operation whose popover is open (a bridge on a cut, a clip's new take, the whole cut at quality). */
  const [aiAsk, setAiAsk] = useState<EditAiOperationAsk | null>(null);
  const aiAsks = useRef(0);
  const askAi = useCallback((op: EditAiOperationAsk["op"], instanceId: string | null) => setAiAsk({ op, instanceId, at: ++aiAsks.current }), []);
  /* EDITOR MODE'S HOLD ON THE CUT (P9): F reads the playhead; G opens New take… on the shot's clip in the saved cut. */
  useEffect(() => {
    if (!onCutHandle) return;
    onCutHandle({
      frame: () => view.current.frame,
      newTake: (shotId) => {
        const saved = latest.current?.sequence, plan = latest.current?.plan;
        if (!saved || !plan) return false;
        const chosen = saved.instances.find(row => row.id === view.current.selectedId);
        const own = chosen && chosen.trackId === editSpineTrackId(saved) && saved.sources.find(row => row.id === chosen.sourceId)?.shotId === shotId ? chosen.id : cutInstanceOfShot(saved, plan, shotId);
        if (!own) return false;
        askAi("new-take", own);
        return true;
      },
    });
    return () => onCutHandle(null);
  }, [onCutHandle, askAi]);
  const transportToggle = useRef<(() => void) | null>(null);
  const registerTransport = useCallback((toggle: (() => void) | null) => { transportToggle.current = toggle; }, []);
  const layoutReady = useRef(false);
  const resize = useRef<{ pointer: number; y: number; share: number } | null>(null);
  const previewTransport = useRef<(() => void) | null>(null);
  const registerPreview = useCallback((transport: (() => void) | null) => { previewTransport.current = transport; }, []);
  const element = useRef<HTMLElement | null>(null);
  const reviewedTarget = useRef<number | null>(null);
  const view = useRef({ reading, current, loading, busy, frame, selectedId, sourceSelection });
  view.current = { reading, current, loading, busy, frame, selectedId, sourceSelection };
  useEffect(() => {
    try {
      const value = JSON.parse(localStorage.getItem(`zb-sequence-view:${project.id}`) ?? "null");
      if (value) {
        if (typeof value.inspectorOpen === "boolean") setInspectorOpen(value.inspectorOpen);
        if (typeof value.sourcesOpen === "boolean") setSourcesOpen(value.sourcesOpen);
        if (typeof value.linkedEdits === "boolean") setLinkedEdits(value.linkedEdits);
        if (Number.isFinite(value.monitorShare)) setMonitorShare(value.monitorShare === MONITOR_SHARE.legacyDefault ? MONITOR_SHARE.initial : clampMonitorShare(value.monitorShare));
        if (Number.isSafeInteger(value.frame) && value.frame >= 0) setFrame(value.frame);
        if (typeof value.selectedId === "string") setSelectedId(value.selectedId);
        if (typeof value.sourceSelection === "string") setSourceSelection(value.sourceSelection);
        if (typeof value.proxy === "boolean") setProxy(value.proxy);
        if (typeof value.scrubAudio === "boolean") setScrubAudio(value.scrubAudio);
        if (typeof value.trimLoop === "boolean") setTrimLoop(value.trimLoop);
      }
    } catch { /* View preferences are optional; the server remains the edit owner. */ }
    layoutReady.current = true;
  }, [project.id]);
  useEffect(() => {
    if (!layoutReady.current || playing) return;
    try { localStorage.setItem(`zb-sequence-view:${project.id}`, JSON.stringify({ inspectorOpen, sourcesOpen, linkedEdits, monitorShare, frame, selectedId, sourceSelection, proxy, scrubAudio, trimLoop })); } catch { /* Storage may be unavailable. */ }
  }, [project.id, inspectorOpen, sourcesOpen, linkedEdits, monitorShare, frame, playing, selectedId, sourceSelection, proxy, scrubAudio, trimLoop]);
  useEffect(() => {
    if (typeof window === "undefined" || !element.current) return;
    const measure = () => {
      if (element.current) element.current.style.setProperty("--sequence-top", `${element.current.getBoundingClientRect().top + window.scrollY}px`);
    };
    measure(); window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const workspace = element.current.closest("main"); if (workspace) observer?.observe(workspace);
    return () => { window.removeEventListener("resize", measure); observer?.disconnect(); };
  }, []);
  const readContext = useCallback((): DirectorEditSequenceContext | null => {
    const value = view.current, sequence = value.reading?.sequence, editor = value.reading?.editor;
    if (!value.current || value.loading || value.busy || inFlight.current || !sequence || !editor) return null;
    setPlaying(false);
    return { version: 1, sequenceId: sequence.id, revision: editor.revision, entryId: editor.cursor, expected: value.reading!.expected,
      frame: value.frame, selectedInstanceId: sequence.instances.some(row => row.id === value.selectedId) ? value.selectedId : null,
      sourceSelection: sequence.sources.some(row => `source:${row.id}` === value.sourceSelection)
        || value.reading!.sources.some(row => `bin:${row.key}` === value.sourceSelection) ? value.sourceSelection : null };
  }, []);
  useEffect(() => { onContextReader?.(readContext); return () => onContextReader?.(null); }, [onContextReader, readContext]);
  const endpoint = `/api/projects/${project.id}/edit-sequence`;
  const read = useCallback(async (): Promise<EditSequenceReading | null> => {
    if (inFlight.current) return null;
    const turn = ++generation.current; setLoading(true); setError(null); setPlaying(false);
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "The sequence could not be read.");
      /* latest is set at once, so a press that reads and then posts (Add sound) sends this revision's precondition. */
      if (generation.current === turn) { latest.current = body; setReading(body); setCurrent(true); return body; }
    } catch (failure) {
      if (generation.current === turn) { setCurrent(false); setError(failure instanceof Error ? failure.message : "The sequence could not be read."); }
    } finally { if (generation.current === turn) setLoading(false); }
    return null;
  }, [endpoint]);
  useEffect(() => { void read(); return () => { generation.current++; }; }, [read]);
  useEffect(() => {
    if (project.editor && reading?.editor && project.editor.revision !== reading.editor.revision && !inFlight.current) void read();
  }, [project.editor?.revision, read]);
  /*
   * A shot's take changed (a retake or an extension used, a take chosen in its stack, a new take landed): the cut's
   * sources are read again, so "Newer take" offers it at once (owner, 2026-12-08, after "Use as the shot's take" on a
   * retake: "i selected a shot but it dint update"). The cut itself still changes only through that review.
   */
  const takes = project.shots.map(shot => `${shot.id}:${shot.clipRunId ?? ""}:${shot.clip?.filename ?? ""}`).join("|");
  const readTakes = useRef(takes);
  useEffect(() => {
    if (readTakes.current === takes) return;
    readTakes.current = takes;
    if (!inFlight.current) void read();
  }, [takes, read]);

  async function post(action: EditAction, retry?: EditRequest): Promise<EditSequenceReading | null> {
    if (!latest.current || !current || inFlight.current) return null;
    const body = retry ?? { ...action, expected: latest.current.expected, requestId: editSequenceId() } as EditRequest;
    const turn = ++generation.current;
    inFlight.current = true; setBusy(true); setError(null); setPlaying(false);
    let retryable = true;
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        retryable = response.status >= 500;
        if (response.status === 409 && generation.current === turn) setCurrent(false);
        throw new Error(result.error ?? "The sequence operation was refused.");
      }
      if (generation.current !== turn) return null;
      latest.current = result; setReading(result); setCurrent(true); setPending(null); setDraftCommands(null);
      if (result.project) onProjectUpdated(result.project);
      return result;
    } catch (failure) {
      if (generation.current === turn) { setPending(retryable ? body : null); setError(failure instanceof Error ? failure.message : "The sequence request did not finish. Its exact request is retained for retry."); }
      return null;
    } finally { if (generation.current === turn) { inFlight.current = false; setBusy(false); } }
  }
  const canonical = reading?.sequence ?? null;
  useEffect(() => {
    if (!reviewTarget || reviewedTarget.current === reviewTarget.id || !current || !reading?.editor || !canonical) return;
    const target = reviewTarget.context;
    if (target && (target.expected !== reading.expected || target.entryId !== reading.editor.cursor || target.revision !== reading.editor.revision || target.sequenceId !== canonical.id)) return;
    reviewedTarget.current = reviewTarget.id;
    setPlaying(false);
    if (target) { setFrame(target.frame); setSelectedId(target.selectedInstanceId); setSourceSelection(target.sourceSelection ?? ""); }
    element.current?.querySelector<HTMLInputElement>('[aria-label="Sequence playhead frame"]')?.focus();
  }, [reviewTarget, current, reading, canonical]);
  useEffect(() => { if (canonical) setName(canonical.name); }, [canonical?.id, canonical?.name]);
  const preview = useMemo(() => {
    if (!canonical) return { sequence: null, plan: null, error: null };
    try {
      const sequence = (draftCommands ?? []).reduce((value, command) => applyEditSequenceCommand(value, command), canonical);
      return { sequence, plan: planEditSequence(sequence), error: null };
    } catch (failure) {
      return { sequence: canonical, plan: reading?.plan ?? planEditSequence(canonical), error: failure instanceof Error ? failure.message : "This edit is not valid." };
    }
  }, [canonical, reading?.plan, draftCommands]);
  async function commands(values: EditSequenceCommand[], label: string, imports?: readonly EditSourceImport[]): Promise<boolean> {
    if (!canonical) return false;
    try {
      /* A take this edit imports is probed by the server first, so its exact frames are checked there; every other edit is
         checked here before it is sent. */
      if (!imports?.length) values.reduce((value, command) => applyEditSequenceCommand(value, command), canonical);
      setError(null); setNotice(null);
      return !!await post({ action: "commands", label, commands: values, ...(imports?.length ? { imports: [...imports] } : {}) });
    } catch (failure) { setError(failure instanceof Error ? failure.message : "This edit could not be applied."); return false; }
  }
  const imported = canonical?.sources.find(row => `source:${row.id}` === sourceSelection) ?? null;
  const candidate = reading?.sources.find(row => `bin:${row.key}` === sourceSelection) ?? null;
  const source = imported ?? candidate;
  useEffect(() => {
    setRange({ inFrame: "0", outFrame: String(imported?.frameCount ?? 0) }); setIncludeAudio(false);
  }, [imported?.id]);
  useEffect(() => {
    if (!canonical || !imported) return;
    const tracks = canonical.tracks.filter(row => row.kind === imported.kind || row.kind === "audio" && imported.hasAudio).sort((a, b) => a.order - b.order);
    if (!tracks.some(row => row.id === trackId) && !(trackId === NEW_SFX_TRACK && imported.kind === "audio")) setTrackId(imported.kind === "audio" && imported.label.startsWith(SFX_LABEL) ? sfxTrackChoice(canonical) : tracks[0]?.id ?? "");
    if (!canonical.tracks.some(row => row.id === audioTrackId && row.kind === "audio")) setAudioTrackId(canonical.tracks.find(row => row.kind === "audio")?.id ?? "");
  }, [canonical, imported, trackId, audioTrackId]);
  useEffect(() => {
    if (canonical && selectedId && !canonical.instances.some(row => row.id === selectedId)) setSelectedId(null);
    if (reading?.plan && frame >= reading.plan.durationFrames) setFrame(Math.max(0, reading.plan.durationFrames - 1));
  }, [canonical, selectedId, reading?.plan, frame]);

  async function importSource() {
    if (!candidate) return;
    const result = await post({ action: "import-source", sourceKey: candidate.key });
    if (result?.importedSourceId) setSourceSelection(`source:${result.importedSourceId}`);
  }
  async function insertSource() {
    if (!canonical || !imported || !trackId) return;
    /* A cut started before A4 existed adds it in the same edit as the first sound placed on it (P6). */
    const addSfx = trackId === NEW_SFX_TRACK, target = addSfx ? "a4" : trackId;
    const id = editSequenceId(), link = includeAudio && imported.kind === "video" && imported.hasAudio && canonical.tracks.find(row => row.id === target)?.kind === "video" ? editSequenceId() : null;
    const instance: EditInstance = { id, sourceId: imported.id, trackId: target, startFrame: frame, inFrame: Number(range.inFrame), outFrame: Number(range.outFrame),
      holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...(link ? { linkedId: link } : {}) };
    const values: EditSequenceCommand[] = [...(addSfx ? [{ kind: "add-track" as const, track: { id: "a4", kind: "audio" as const, label: "A4 · SFX",
      order: Math.max(0, ...canonical.tracks.filter(row => row.kind === "audio").map(row => row.order + 1)), muted: false, solo: false, locked: false, gain: 1 } }] : []), { kind: "insert", instance }];
    if (link) values.push({ kind: "insert", instance: { ...instance, id: editSequenceId(), trackId: audioTrackId } });
    if (await commands(values, link ? "Insert linked picture and sound" : "Insert source instance")) setSelectedId(id);
  }
  /**
   * INSERT (,) AND OVERWRITE (.) (spec §4.1): the chosen source's In–Out on the spine at the sequence's In mark, else at the
   * playhead. Insert opens room and what follows moves on, cutting through a clip it lands inside (with its sound); overwrite
   * replaces what lies under it and moves nothing.
   */
  async function placeSource(mode: "insert" | "overwrite") {
    const spine = canonical ? editSpineTrackId(canonical) : null;
    if (!canonical || !spine) return;
    if (!imported || imported.kind !== "video") { setNotice(`Choose an imported picture in Sources first, then press ${mode === "insert" ? "," : "."} to ${mode} it.`); setSourcesOpen(true); return; }
    const at = marks.in ?? frame, id = editSequenceId();
    const sound = includeAudio && imported.hasAudio ? canonical.tracks.find(row => row.id === audioTrackId && row.kind === "audio") : undefined;
    const link = sound ? editSequenceId() : undefined;
    const picture = sourceInstance(id, imported.id, spine, at, Number(range.inFrame), Number(range.outFrame), link);
    const instances = sound ? [picture, { ...picture, id: editSequenceId(), trackId: sound.id }] : [picture];
    if (await commands([{ kind: "place", mode, instances, splitIds: [editSequenceId(), editSequenceId(), editSequenceId(), editSequenceId()] }], mode === "insert" ? "Insert" : "Overwrite")) setSelectedId(id);
  }
  /* The selected clip's shot leads the workspace (and Editor mode's take stack). */
  const selectedShotId = canonical?.sources.find(row => row.id === canonical.instances.find(instance => instance.id === selectedId)?.sourceId)?.shotId ?? null;
  useEffect(() => { if (selectedShotId) onSelectShot?.(selectedShotId); }, [selectedShotId, onSelectShot]);
  /* THE SCENES THE CUT PLAYS (spec §4.1): the Director's scenes on a Film (read only there), else each shot's scene number. */
  const film = directorUsesFilmPlanning(project);
  const conversation = useDirectorConversation(project.id, film && !!canonical);
  const ribbons = useMemo(() => {
    if (!canonical || !preview.plan) return [];
    const timeline = film ? filmTimeline({ preview: filmPlanPreview({ artifacts: conversation.snapshot?.state?.artifacts }), panels: project.storyboardBoard?.panels ?? [], shots: project.shots, sequence: canonical }) : null;
    const scenes = new Map<string, EditSceneOf>();
    for (const ribbon of timeline?.ribbons ?? []) for (const slot of ribbon.slots) if (slot.shot)
      scenes.set(slot.shot.id, { key: ribbon.id ?? `scene:${ribbon.number}`, number: ribbon.number, title: ribbon.title ?? `Scene ${ribbon.number}`, color: ribbon.index });
    const numbered = [...new Set(project.shots.map(shot => shot.sceneNumber ?? 0))].sort((a, b) => a - b);
    return editCutRibbons(preview.sequence ?? canonical, preview.plan, shotId => {
      const known = scenes.get(shotId);
      if (known) return known;
      const shot = project.shots.find(row => row.id === shotId);
      return shot && shot.sceneNumber ? { key: `scene:${shot.sceneNumber}`, number: shot.sceneNumber, title: `Scene ${shot.sceneNumber}`, color: numbered.indexOf(shot.sceneNumber) } : null;
    });
  }, [canonical, preview.plan, preview.sequence, film, conversation.snapshot, project.shots, project.storyboardBoard?.panels]);
  /* P6: the accepted look's palette for titles (plain white and black without one), and the song's beats as output frames. */
  const lookPalette = useMemo(() => editLookPalette(conversation.snapshot?.state?.artifacts), [conversation.snapshot]);
  const palette = lookPalette.length ? lookPalette : EDIT_TITLE_PLAIN;
  const beatSeconds = useMemo(() => projectBeatTimes(project), [project.song, project.voiceover, project.targetDurationSeconds]);
  const beatFrames = useMemo(() => canonical ? editBeatFrames(beatSeconds, canonical.fps) : [], [beatSeconds, canonical?.fps]);
  const selectedTitle = preview.sequence?.titles?.find(row => row.id === selectedTitleId) ?? null;
  const selectTitle = useCallback((id: string) => { setSelectedTitleId(id); setSelectedId(null); }, []);
  useEffect(() => { if (selectedTitleId && canonical && !canonical.titles?.some(row => row.id === selectedTitleId)) setSelectedTitleId(null); }, [canonical, selectedTitleId]);
  /* A stopped transport forgets its shuttle speed. */
  useEffect(() => { if (!playing && !reverse) setShuttleRate(1); }, [playing, reverse]);
  /*
   * A SOUND FOR A4 (P6, spec §4.5): the file's exact bytes go to the server, stored under their SHA-256 and listed in the
   * source bin; the cut is re-read so the bin and its compare-and-swap identity are current, and the new entry is chosen.
   */
  async function importSound(file: File) {
    if (sfx.busy) return;
    setSfx({ busy: true, message: `Importing ${file.name}…`, error: false });
    try {
      const form = new FormData(); form.append("audio", file);
      const response = await fetch(`/api/projects/${project.id}/edit-sequence/audio`, { method: "POST", body: form });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "The sound could not be imported.");
      onProjectUpdated(body.project);
      const fresh = await read();
      const entry = fresh?.sources.find(row => row.kind === "audio" && row.ref.filename === body.sound.ref.filename && row.ref.subfolder === body.sound.ref.subfolder);
      if (entry) setSourceSelection(`bin:${entry.key}`);
      setSfx({ busy: false, message: `${body.sound.name}: ${body.existed ? "already imported" : "imported"} · SHA-256 ${String(body.sound.sha256).slice(0, 12)}. Import it into the sequence, then insert it on A4.`, error: false });
    } catch (failure) { setSfx({ busy: false, message: failure instanceof Error ? failure.message : "The sound could not be imported.", error: true }); }
  }
  /*
   * ADD SOUND (owner, 2026-12-08): a ZB Radio track or the artist's own file (music, a speech, a voice recording, an effect)
   * goes into this cut, never onto the project's song. Three steps, each through its owner: the bytes are stored under their
   * SHA-256 (the sound route), the sound is imported into the sequence so its samples are counted, and then one undoable
   * edit places it on its role's track (`editAddSoundCommands`). A sound already in the sequence is placed again, not
   * imported twice.
   */
  async function addSound(input: { readonly role: EditSoundRole; readonly atFrame: number; readonly file?: File; readonly radio?: string }): Promise<string> {
    const form = new FormData();
    if (input.file) form.append("audio", input.file);
    const response = input.file
      ? await fetch(`/api/projects/${project.id}/edit-sequence/audio`, { method: "POST", body: form })
      : await fetch(`/api/projects/${project.id}/edit-sequence/audio`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ radio: input.radio }) });
    const stored = await response.json();
    if (!response.ok) throw new Error(stored.error ?? "The sound could not be imported.");
    onProjectUpdated(stored.project);
    const fresh = await read();
    if (!fresh?.sequence) throw new Error("The cut could not be read again; nothing was placed.");
    const same = (row: { readonly kind: string; readonly sha256: string }) => row.kind === "audio" && row.sha256 === stored.sound.sha256;
    let sequence = fresh.sequence, source = sequence.sources.find(same);
    if (!source) {
      const candidate = fresh.sources.find(row => row.kind === "audio" && row.ref.filename === stored.sound.ref.filename && row.ref.subfolder === stored.sound.ref.subfolder);
      if (!candidate) throw new Error("The sound was stored but is not in the cut's sources; reload and add it from Sources.");
      const imported = await post({ action: "import-source", sourceKey: candidate.key });
      source = imported?.sequence?.sources.find(row => row.id === imported.importedSourceId);
      if (!imported?.sequence || !source) throw new Error("The sound could not be brought into the cut.");
      sequence = imported.sequence;
    }
    const placed = editAddSoundCommands(sequence, source, { role: input.role, atFrame: input.atFrame, instanceId: editSequenceId() });
    placed.commands.reduce((value, command) => applyEditSequenceCommand(value, command), sequence);
    const done = await post({ action: "commands", label: `Add ${soundName(source.label)} on ${placed.trackLabel}`, commands: placed.commands });
    if (!done) throw new Error("The sound is in the cut's sources, but placing it was refused; see the message above.");
    return placed.words;
  }
  /* J'S REVERSE SHUTTLE: the playhead runs back at the cut's own rate (J again: 2×, 4×) until K, Space or the start. The
     monitor draws each frame from pictures decoded around the playhead where WebCodecs can (P6), so it plays, not stalls. */
  useEffect(() => {
    if (!reverse || !canonical) return;
    const fps = canonical.fps * shuttleRate, began = performance.now(), from = view.current.frame;
    let raf = 0;
    const tick = () => {
      const next = Math.max(0, from - Math.floor((performance.now() - began) / 1000 * fps));
      setFrame(next);
      if (next <= 0) { setReverse(false); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reverse, canonical?.fps, shuttleRate]);
  /* THE CUT'S KEYS (spec §5.1), from the one table: playback, marks, insert and overwrite, undo and redo. The timeline
     answers its own (tools, snap, link, zoom, split, lift); the workspace answers the stages and Editor mode. */
  const keyActions = useRef<Partial<Record<ShortcutAction, () => void>>>({});
  const heldK = useRef(false);
  keyActions.current = (() => {
    const plan = preview.plan, fps = canonical?.fps ?? 24, end = Math.max(0, (plan?.durationFrames ?? 1) - 1);
    const seek = (value: number) => { setReverse(false); setPlaying(false); setShuttleRate(1); setFrame(Math.max(0, Math.min(end, value))); };
    /* J, K and L (spec §5.1): L plays, L again doubles to 4×; J runs backwards, J again doubles; K stops; K held with J or L steps a frame. */
    const faster = (value: number) => Math.min(4, value * 2);
    const cutsAt = () => [...new Set((plan?.tracks ?? []).filter(row => row.track.kind === "video").flatMap(row => row.entries.flatMap(entry => [entry.startFrame, entry.endFrame])))].sort((a, b) => a - b);
    const underPlayhead = () => plan?.tracks.find(row => row.track.id === (canonical ? editSpineTrackId(canonical) : null))?.entries.find(entry => frame >= entry.startFrame && frame < entry.endFrame);
    return {
      play: () => { setReverse(false); setShuttleRate(1); transportToggle.current?.(); },
      "shuttle-stop": () => { setReverse(false); setPlaying(false); setShuttleRate(1); },
      "shuttle-forward": () => {
        if (heldK.current) { seek(frame + 1); return; }
        if (playing && !reverse) { setShuttleRate(faster); return; }
        setReverse(false); setShuttleRate(1); if (!playing) transportToggle.current?.();
      },
      "shuttle-back": () => {
        if (heldK.current) { seek(frame - 1); return; }
        setPlaying(false);
        if (reverse) setShuttleRate(faster); else { setShuttleRate(1); setReverse(true); }
      },
      "frame-back": () => seek(frame - 1),
      "frame-forward": () => seek(frame + 1),
      "second-back": () => seek(frame - fps),
      "second-forward": () => seek(frame + fps),
      "cut-previous": () => { const at = cutsAt().filter(value => value < frame).at(-1); if (at !== undefined) seek(at); },
      "cut-next": () => { const at = cutsAt().find(value => value > frame && value <= end); if (at !== undefined) seek(at); },
      "mark-in": () => setMarks(value => ({ ...value, in: frame })),
      "mark-out": () => setMarks(value => ({ ...value, out: frame + 1 })),
      "mark-clip": () => { const entry = underPlayhead(); if (entry) setMarks({ in: entry.startFrame, out: entry.endFrame }); },
      "marks-clear": () => setMarks({ in: null, out: null }),
      insert: () => { if (!disabled) void placeSource("insert"); },
      overwrite: () => { if (!disabled) void placeSource("overwrite"); },
      undo: () => { if (!disabled && canUndo) void post({ action: "undo" }); },
      redo: () => { if (!disabled && reading?.editor?.redoIds.length) void post({ action: "redo" }); },
    };
  })();
  useEffect(() => {
    if (!keyboard || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    function onKey(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && !event.metaKey && !event.ctrlKey) heldK.current = true;
      if (event.defaultPrevented || shortcutTyping(event.target)) return;
      const hit = shortcutFor(event, ["cut"]), run = hit ? keyActions.current[hit.action] : undefined;
      if (!run) return;
      event.preventDefault(); run();
    }
    function onKeyUp(event: KeyboardEvent) { if (event.key.toLowerCase() === "k") heldK.current = false; }
    window.addEventListener("keydown", onKey); window.addEventListener("keyup", onKeyUp);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKeyUp); };
  }, [keyboard]);
  const disabled = busy || loading || !current;
  const canUndo = !!reading?.editor?.history.find(row => row.id === reading.editor?.cursor)?.parentId;
  const previewInEditor = useCallback(() => {
    element.current?.querySelector<HTMLElement>('[aria-label="Sequence program picture"]')?.scrollIntoView({ block: "nearest" });
    previewTransport.current?.();
  }, []);
  const undoFromCompanion = useCallback(async (entryId: string) => {
    if (!entryId || latest.current?.editor?.cursor !== entryId || inFlight.current || !view.current.current || view.current.loading) return;
    await post({ action: "undo" });
  }, [endpoint, current]);
  useEffect(() => {
    onCompanionActions?.({ preview: previewInEditor, undo: undoFromCompanion, entryId: reading?.editor?.cursor ?? null, canUndo: canUndo && !disabled, busy: disabled });
    return () => onCompanionActions?.(null);
  }, [onCompanionActions, previewInEditor, undoFromCompanion, reading?.editor?.cursor, canUndo, disabled]);
  const thumbnails = useSourceThumbnails(canonical?.sources ?? [], project.id);
  const currentExport = reading?.editor ? [...reading.editor.exports].reverse().find(row => row.entryId === reading.editor?.cursor) : undefined;
  /* The film's own decision (owner decision D): which master the artist marked as the finished film, while it stands. */
  const finishedFilm = editSequenceFilmCompletion(reading?.editor);
  const withClips = project.shots.filter(shot => shot.clip), withoutClips = [...project.shots].sort((a, b) => a.index - b.index).filter(shot => !shot.clip);
  /* "07": a Shot's number as every surface shows it (`shotNumber`), never its stored order key. */
  const shotNumbering = shotNumbers(project.shots), shotTag = (shot: Shot) => shotNumberLabel(shotNumbering.get(shot.id) ?? shot.index);
  /* The Director's player reads the picture spine: one strip cell per clip on it, in film order, and the shot under the playhead. */
  const spineEntries = preview.sequence && preview.plan ? [...(preview.plan.tracks.find(row => row.track.id === editSpineTrackId(preview.sequence!))?.entries ?? [])].sort((a, b) => a.startFrame - b.startFrame) : [];
  const entryAt = spineEntries.find(entry => frame >= entry.startFrame && frame < entry.endFrame) ?? spineEntries[spineEntries.length - 1];
  const shotAt = entryAt?.source.shotId ? project.shots.find(shot => shot.id === entryAt.source.shotId) : undefined;
  return <section ref={element} aria-label="Sequence editor" data-sequence-revision={reading?.editor?.revision ?? undefined} data-inspector-open={inspectorOpen} data-director-collapsed={directorCollapsed} data-editor-layer={layer ? "" : undefined}
    className={cn(PANEL_1, canonical ? guided ? "sequence-guided" : "sequence-workspace" : "min-w-0 space-y-3 p-3", layer && "zb-ed-fill", layer && !canonical && "zb-ed-empty-layer")}
    style={{ "--monitor-share": `${monitorShare * 100}fr`, "--timeline-share": `${(1 - monitorShare) * 100}fr` } as CSSProperties}>
    <div className="sequence-toolbar flex min-w-0 flex-wrap items-center gap-2">
      {guided && canonical ? <div className="mr-auto min-w-0"><PanelTitle as="h2" className="truncate">Your film</PanelTitle>
        <span className="text-xs text-muted">{canonical.name}{preview.plan ? ` · ${clockOf(preview.plan.durationFrames, canonical.fps)} · ${spineEntries.length} shot${spineEntries.length === 1 ? "" : "s"}` : ""}{busy ? " · Saving…" : ""}</span></div>
      : <div className="mr-auto min-w-0"><PanelTitle as="h2" className="truncate" title={canonical?.name}>{canonical?.name ?? "The cut"}</PanelTitle>
        <span className="text-2xs text-muted">{reading?.editor ? `Revision ${reading.editor.revision}` : "Not started: your edit of the film, separate from its original takes"}{canonical && preview.plan ? ` · ${(preview.plan.durationFrames / canonical.fps).toFixed(3)}s · ${canonical.fps} fps · ${editSequenceAspect(canonical) ?? `${canonical.width}×${canonical.height}`}` : ""}{busy ? " · Saving…" : ""}</span></div>}
      {canonical && preview.plan && reading && <EditSequenceUpdates project={project} sequence={canonical} plan={reading.plan ?? preview.plan} candidates={reading.sources} busy={disabled}
        onCommands={commands} onImport={async key => !!await post({ action: "import-source", sourceKey: key })} />}
      {notice && <p role="status" className="max-w-md truncate text-2xs text-warm" title={notice}>{notice}</p>}
      {canonical && !guided && <>
        <Button size="sm" variant="ghost" selected={sourcesOpen} aria-expanded={sourcesOpen} aria-controls="sequence-source-bin" onClick={() => setSourcesOpen(value => !value)}>Sources</Button>
        <Button size="sm" variant="ghost" selected={inspectorOpen} aria-expanded={inspectorOpen} onClick={() => setInspectorOpen(value => !value)}>Inspector</Button>
        <EditAddSound frame={frame} fps={canonical.fps} busy={disabled} onAdd={addSound} />
        <span className="mx-1 h-5 border-l border-line" aria-hidden />
        <Button size="sm" variant="ghost" className="zb-aiop-trigger" aria-haspopup="dialog" aria-expanded={aiAsk?.op === "quality"} disabled={!preview.plan?.durationFrames}
          title="Every pick the cut plays, re-rendered at master size as a new take: the whole budget is shown before the one press" onClick={() => askAi("quality", null)}>Render at quality ▸</Button>
        <span draggable role="button" tabIndex={0} aria-label="Bridge: drag onto a cut of the picture track" data-aiop-chip="bridge" className="zb-aiop-chip focusable inline-flex h-8 cursor-grab items-center gap-1 rounded-full px-2.5 text-2xs font-semibold"
          title="Drag onto a cut of the picture track (or press the ⟿ on a cut): a new take that lands on the next shot's still"
          onDragStart={event => { event.dataTransfer.setData("application/x-zb-aiop", "bridge"); event.dataTransfer.effectAllowed = "copy"; }}
          onClick={() => setNotice("Drop Bridge on a cut of the picture track, or press the ⟿ on a cut: its popover says first whether the join will be continuous.")}
          onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); const selected = canonical?.instances.find(row => row.id === selectedId); if (selected) askAi("bridge", selected.id); else setNotice("Select the clip before a cut, then press Enter on Bridge."); } }}><span aria-hidden>⟿</span>Bridge</span>
        <span className="mx-1 h-5 border-l border-line" aria-hidden />
        <Button size="sm" title="Undo last saved edit" disabled={disabled || !canUndo} onClick={() => void post({ action: "undo" })}>Undo edit</Button>
        <Button size="sm" disabled={disabled || !reading?.editor?.redoIds.length} onClick={() => void post({ action: "redo" })}>Redo edit</Button>
        {/* P8: the cut's five outputs (preview, master, interchange, aspect, archive) in one panel; the master press inside
            it is the same `export` action this button used to send. The master's verdict press names the master on
            screen (P0 #7). */}
        {reading?.editor && reading.plan && <CutExportMenu projectId={project.id} sequence={canonical} durationFrames={reading.plan.durationFrames} editor={reading.editor}
          busy={disabled} masterBusy={busy && pending?.action === "export"}
          onMaster={() => post({ action: "export" })} onAspectVersion={(aspect, name) => post({ action: "aspect-version", aspect, name })}
          onVerdict={(record, verdict, note) => post({ action: "export-verdict", exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256, verdict, ...(note ? { note } : {}) })}
          onFilmCompletion={(record, decision, note) => post({ action: "film-completion", exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256, decision, ...(note ? { note } : {}) })} />}
      </>}
      {!guided && <Button size="xs" variant="ghost" aria-label="Refresh sequence" title="Refresh the saved sequence" disabled={busy || loading} onClick={() => void read()}>{loading ? <Spinner /> : "↻"}</Button>}
    </div>
    {error && <div role="alert" className="space-y-2 text-xs text-danger"><p>{error}</p>
      {!current && <p>Reload the current sequence before another edit. Your inspector draft remains available for review.</p>}
      {pending && <Button size="xs" disabled={busy || !current} onClick={() => void post(pending, pending)}>Retry exact sequence request</Button>}
    </div>}
    {!canonical ? <div className={cn("min-w-0", !!aside && "grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start")}>
    {aside && <div className="zb-ed-aside-start min-h-0 min-w-0">{aside}</div>}
    <div data-cut-empty="" className={cn(PANEL_2, "zb-ed-start space-y-4 p-5 text-xs")}>
      {/* NO CUT YET (spec §5.2 "Empty"): the plan's shots in order, each with its picture, and the two ways to begin. Starting
          from the plan freezes each shot's selected take; nothing is rendered and no shot changes. */}
      <div className="flex min-w-0 flex-wrap items-end gap-x-6 gap-y-2">
        {guided ? <div className="min-w-0 space-y-1"><PanelTitle as="h3" className="text-base">Make your cut</PanelTitle>
          <p className="max-w-2xl text-sm text-fg/85">Every shot in order, its clips overlapping where one shot runs into the next, ready to watch. Nothing is rendered and nothing you made changes.</p></div>
        : <div className="min-w-0 space-y-1"><PanelTitle as="h3" className="text-base">Start the cut</PanelTitle>
          <p className="max-w-2xl text-muted">The cut is your edit of the film: every shot in order, ready to trim, move and fade. Each clip's own sound starts muted until you keep it; spoken lines always play. A new take never changes the cut unless you put it in.</p></div>}
        <p className="font-mono text-2xs text-muted">{withClips.length} of {project.shots.length} shot{project.shots.length === 1 ? "" : "s"} with a clip</p>
      </div>
      {/* What the cut will be: the plan's shots end to end, each as long as it is planned, with its still (or sketch). */}
      {project.shots.length > 0 && <ol aria-label="The plan's shots, in order" className="zb-ft-strip flex min-w-0 gap-1 overflow-x-auto pb-1">
        {[...project.shots].sort((a, b) => a.index - b.index).map(shot => {
          const sketch = shot.storyboardPanelId ? project.storyboardBoard?.panels.find(panel => panel.id === shot.storyboardPanelId)?.art?.ref ?? null : null, picture = shot.keyframe ?? sketch;
          return <li key={shot.id} data-start-shot={shot.clip ? "clip" : "none"} title={`${shotTag(shot)} ${shot.label} · ${shot.durationSeconds.toFixed(1)} s · ${shot.clip ? "has a clip" : shot.keyframe ? "a still, no clip yet" : "no still yet"}`}
            style={{ flexGrow: Math.max(1, shot.durationSeconds), flexBasis: 0 }} className={cn("zb-ed-start-shot relative h-24 min-w-24 overflow-hidden rounded-md bg-black", !shot.clip && "opacity-70")}>
            {picture && <img src={viewUrl(picture, { width: 320 })} alt="" className={cn("absolute inset-0 h-full w-full object-cover", !shot.keyframe && "opacity-60 grayscale")} />}
            <span className="absolute left-1 top-1 rounded bg-black/75 px-1 font-mono text-3xs font-bold text-fg">{shotTag(shot)}</span>
            <span className={cn("absolute right-1 top-1 rounded bg-black/75 px-1 text-3xs", shot.clip ? "text-brand-magenta" : "text-muted")}>{shot.clip ? "● clip" : shot.keyframe ? "still" : sketch ? "sketch" : "—"}</span>
            <span className="absolute inset-x-1 bottom-1 truncate rounded bg-black/70 px-1 text-3xs text-fg">{shot.label}</span>
          </li>;
        })}
      </ol>}
      {guided ? <div data-edit-guided-start="" className="space-y-3">
        <div className="flex flex-wrap items-center gap-3"><Button variant="primary" disabled={disabled || !project.shots.length || withoutClips.length > 0}
          title={withoutClips.length ? `Every shot needs a clip first: ${withoutClips.slice(0, 4).map(shot => shot.label).join(", ")}${withoutClips.length > 4 ? "…" : ""}` : undefined}
          onClick={() => void post({ action: "create", name: name.trim() || "First cut", from: "current-cut" })}>{busy ? <Spinner /> : null} Make my cut</Button>
          {withoutClips.length > 0 && project.shots.length > 0 && <span className="text-xs text-warm">{withoutClips.length === 1 ? "One shot has" : `${withoutClips.length} shots have`} no clip yet ({withoutClips.slice(0, 3).map(shotTag).join(", ")}{withoutClips.length > 3 ? "…" : ""}): make {withoutClips.length === 1 ? "its clip" : "their clips"} on Motion first.</span>}
          {withoutClips.length > 0 && guided.onOpenMotion && <Button size="sm" onClick={() => guided.onOpenMotion?.()}>Open Motion</Button>}</div>
        {guided.keep}
      </div> : <>
      <label className="block space-y-1">Sequence name<input aria-label="New sequence name" className={cn(CONTROL_SURFACE, "block w-full max-w-sm p-2")} value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="primary" disabled={disabled || !name.trim() || !project.shots.length || withoutClips.length > 0}
        title={withoutClips.length ? `Every shot needs a clip first: ${withoutClips.slice(0, 4).map(shot => shot.label).join(", ")}${withoutClips.length > 4 ? "…" : ""}` : "Each shot's selected take, end to end, its sound on A1 muted until you keep it; spoken lines play"}
        onClick={() => void post({ action: "create", name: name.trim(), from: "current-cut" })}>Start the cut from the plan</Button>
        <Button size="sm" disabled={disabled || !name.trim()} onClick={() => void post({ action: "create", name: name.trim(), from: "empty" })}>Start empty sequence</Button>
        {withoutClips.length > 0 && project.shots.length > 0 && <span className="text-2xs text-warm">{withoutClips.length} shot{withoutClips.length === 1 ? " has" : "s have"} no clip yet ({withoutClips.slice(0, 3).map(shotTag).join(", ")}{withoutClips.length > 3 ? "…" : ""}); start empty, or make {withoutClips.length === 1 ? "its clip" : "their clips"} on Motion first.</span>}</div>
      <p className="text-2xs text-muted">Starting it changes nothing you already made, and uses no GPU.</p></>}
    </div></div> : preview.sequence && preview.plan && guided ? <div data-edit-player="" className="flex min-h-0 min-w-0 flex-1 gap-3"><div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {/* THE DIRECTOR'S EDIT (owner, 2026-12-07: the editor's monitors, tracks and tools "still look bad" for a new artist):
          the film big, Play, its shots in order, and the presses that finish it. Trimming is Editor mode, the same cut. */}
      <div className="min-h-0 flex-1">
        <EditSequencePreview plain sequence={preview.sequence} plan={preview.plan} frame={frame} playing={playing} source={null} onFrame={value => { setReverse(false); setFrame(value); }} onPlaying={setPlaying}
          onPreviewReady={registerPreview} onTransportReady={registerTransport} onMarkIn={() => undefined} onMarkOut={() => undefined} projectId={project.id} proxy={proxy} />
      </div>
      <ol aria-label="Your film's shots" className="zb-ft-strip flex min-w-0 shrink-0 gap-1 overflow-x-auto pb-1">
        {spineEntries.map(entry => {
          const shot = entry.source.shotId ? project.shots.find(row => row.id === entry.source.shotId) : undefined, here = entry === entryAt;
          const picture = thumbnails[entry.source.sha256]?.[0] ?? (shot?.keyframe ? viewUrl(shot.keyframe, { width: 320 }) : undefined);
          return <li key={entry.instance.id} style={{ flexGrow: Math.max(1, entry.endFrame - entry.startFrame), flexBasis: 0 }} className="min-w-20">
            <button type="button" data-player-shot={entry.instance.id} aria-current={here ? "true" : undefined} title={shot ? `Shot ${shotNumbering.get(shot.id) ?? shot.index} · ${shot.label}` : entry.source.label}
              onClick={() => { setPlaying(false); setReverse(false); setFrame(entry.startFrame); setSelectedId(entry.instance.id); }}
              className={cn("focusable relative block h-16 w-full overflow-hidden rounded-md bg-black ring-2 transition", here ? "ring-accent" : "ring-transparent opacity-75 hover:opacity-100")}>
              {picture && <img src={picture} alt="" className="absolute inset-0 h-full w-full object-cover" />}
              <span className="absolute left-1 top-1 rounded bg-black/75 px-1 font-mono text-3xs font-bold text-fg">{shot ? shotTag(shot) : "·"}</span>
            </button></li>;
        })}
      </ol>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
        <div data-player-change="" className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 truncate text-muted">{shotAt ? <>Playing shot {shotNumbering.get(shotAt.id) ?? shotAt.index} <span className="text-fg">{shotAt.label}</span></> : "Pick a shot above"}</span>
          {guided.onOpenEditor && <Button size="sm" title="The same cut full screen, with its tracks: trim, move, fade, titles and sound" onClick={guided.onOpenEditor}>Open in Editor mode</Button>}
        </div>
        <div data-player-export="" className="flex flex-wrap items-center gap-2 text-sm">
          {currentExport ? <><a className="focusable font-semibold text-accent" target="_blank" rel="noreferrer" href={viewUrl(currentExport.ref)}>▶ Play your exported film</a>
            {reading?.editor && reading.plan && <CutExportMenu projectId={project.id} sequence={canonical} durationFrames={reading.plan.durationFrames} editor={reading.editor}
              busy={disabled} masterBusy={busy && pending?.action === "export"} onMaster={() => post({ action: "export" })} onAspectVersion={(aspect, name) => post({ action: "aspect-version", aspect, name })}
              onVerdict={(record, verdict, note) => post({ action: "export-verdict", exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256, verdict, ...(note ? { note } : {}) })}
              onFilmCompletion={(record, decision, note) => post({ action: "film-completion", exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256, decision, ...(note ? { note } : {}) })} />}</>
            : reading?.editor && reading.plan && <><span className="text-xs text-muted">One video file of the whole film</span>
              <Button variant="primary" disabled={disabled} onClick={() => void post({ action: "export" })}>{busy && pending?.action === "export" ? <Spinner /> : null} Export my film</Button></>}
        </div>
      </div>
      {preview.error && <p role="alert" className="text-xs text-danger">{preview.error}</p>}
    </div>
      {shotAt && <EditReviewFix key={shotAt.id} project={project} shot={shotAt} disabled={disabled} onProjectUpdated={onProjectUpdated} onOpenMotion={guided.onOpenMotion} onOpenEditor={guided.onOpenEditor} />}
      {directorCompanion && <div className="sequence-companion">{directorCompanion}</div>}</div> : preview.sequence && preview.plan && <>
      <div className={cn("sequence-upper", !inspectorOpen && "sequence-upper-no-inspector")}>
        {aside && <div className="zb-ed-aside min-h-0 min-w-0">{aside}</div>}
        {/* SOURCES TAKE THEIR OWN COLUMN (owner, 2026-11-22: "when sources is toggled it overlaps the left side renders"):
            open, the bin sits beside the monitor as the inspector does on the right, and the monitor shrinks; it was drawn
            over Program's left edge and its transport. */}
        <aside id="sequence-source-bin" hidden={!sourcesOpen} aria-label="Sequence source bin" className={cn(PANEL_2, "sequence-source-bin space-y-3 p-3 text-xs")}>
          <div className="flex items-center justify-between"><PanelTitle>Sources</PanelTitle><Button size="xs" variant="ghost" aria-label="Close sources" onClick={() => setSourcesOpen(false)}>✕</Button></div>
          <div className="space-y-1">
            {canonical.sources.map(row => <Button key={row.id} size="sm" variant="chip" selected={sourceSelection === `source:${row.id}`} className="h-auto w-full justify-start overflow-hidden py-1 text-left" title={row.label} onClick={() => setSourceSelection(`source:${row.id}`)}>
              {thumbnails[row.sha256]?.[0] && <img src={thumbnails[row.sha256][0]} alt="" className="h-9 w-16 shrink-0 rounded object-cover" />}<span className="line-clamp-2">{row.kind === "video" ? "▣" : "♫"} {row.label}</span></Button>)}
          </div>
          <details><summary className="focusable cursor-pointer text-muted">Other takes and project audio</summary><div className="mt-2 space-y-1">
            {reading?.sources.map(row => <Button key={row.key} size="xs" variant="ghost" selected={sourceSelection === `bin:${row.key}`} className="w-full justify-start truncate" title={`${row.label} · ${row.takeRunId ?? "uploaded / legacy"}`} onClick={() => setSourceSelection(`bin:${row.key}`)}>{row.label}</Button>)}
          </div></details>
          <div className="space-y-1 border-t border-line pt-2" data-sfx-import="">
            <label className={cn(CONTROL_SURFACE, "zb-aud-file focusable flex cursor-pointer items-center justify-center gap-1.5 px-2 py-1.5 text-2xs font-medium", (sfx.busy || busy) && "pointer-events-none opacity-60")}>
              <span aria-hidden>♫</span>{sfx.busy ? "Importing…" : "Import a sound (A4 · SFX)"}
              <input aria-label="Import a sound file for the cut" type="file" accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a" className="sr-only" disabled={sfx.busy || busy}
                onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importSound(file); }} /></label>
            {sfx.message && <p role={sfx.error ? "alert" : "status"} className={cn("text-2xs", sfx.error ? "text-danger" : "text-muted")}>{sfx.message}</p>}
            {!sfx.message && <p className="text-2xs text-muted">Stored byte for byte under its SHA-256; nothing is converted.</p>}
          </div>
          {candidate && <><details><summary className="focusable cursor-pointer text-2xs text-muted">Source details</summary><p className="break-all text-2xs text-muted">{candidate.ref.filename}<br />Run {candidate.takeRunId ?? "uploaded / legacy"}</p></details>
            <Button size="xs" disabled={disabled} onClick={() => void importSource()}>Import exact source</Button></>}
          {imported && <div className="space-y-2 border-t border-line pt-2">
            <div className="grid grid-cols-2 gap-1">{([['inFrame', 'Source In'], ['outFrame', 'Source Out']] as const).map(([key, label]) => <label key={key} className="text-2xs">{label}<input aria-label={`${label} for insertion`} type="number" min={0} step={1} value={range[key]} className={cn(CONTROL_SURFACE, "mt-1 w-full p-1")}
              onChange={event => setRange(value => ({ ...value, [key]: event.target.value }))} /></label>)}</div>
            <Select aria-label="Insert source on track" value={trackId} disabled={disabled} onChange={event => setTrackId(event.target.value)}>{canonical.tracks.filter(row => row.kind === imported.kind || row.kind === "audio" && imported.hasAudio).map(row => <option key={row.id} value={row.id}>{row.label}{imported.kind === "video" && row.kind === "audio" ? " (sound only)" : ""}{row.locked ? " · locked" : ""}</option>)}
              {imported.kind === "audio" && sfxTrackChoice(canonical) === NEW_SFX_TRACK && <option value={NEW_SFX_TRACK}>A4 · SFX (adds the track)</option>}</Select>
            {imported.kind === "video" && imported.hasAudio && canonical.tracks.find(row => row.id === trackId)?.kind === "video" && <><label className="flex items-center gap-1 text-2xs"><input aria-label="Include source audio" type="checkbox" checked={includeAudio} onChange={event => setIncludeAudio(event.target.checked)} />Include source audio</label>
              {includeAudio && <Select aria-label="Insert linked sound on track" value={audioTrackId} onChange={event => setAudioTrackId(event.target.value)}>{canonical.tracks.filter(row => row.kind === "audio").map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</Select>}</>}
            <Button size="sm" variant="primary" disabled={disabled || canonical.tracks.find(row => row.id === trackId)?.locked || includeAudio && canonical.tracks.find(row => row.id === trackId)?.kind === "video" && canonical.tracks.find(row => row.id === audioTrackId)?.locked} onClick={() => void insertSource()}>Insert at playhead</Button>
            <p className="text-2xs text-muted">{imported.kind === "audio" ? "In/Out are source samples." : "In/Out are source frames."} Each insertion is independent.</p>
            {imported.kind === "video" && <div className="grid grid-cols-2 gap-1 border-t border-line pt-2" data-spine-edits="">
              <Button size="xs" disabled={disabled} title="Insert on the picture track at the In mark or the playhead; what follows moves on (,)" onClick={() => void placeSource("insert")}>Insert <kbd className="font-mono text-3xs text-muted">,</kbd></Button>
              <Button size="xs" disabled={disabled} title="Overwrite the picture track at the In mark or the playhead; nothing moves (.)" onClick={() => void placeSource("overwrite")}>Overwrite <kbd className="font-mono text-3xs text-muted">.</kbd></Button>
            </div>}
          </div>}
        </aside>
        <div className="zb-ed-monitor relative min-h-0 min-w-0">
        <EditSequencePreview sequence={preview.sequence} plan={preview.plan} frame={frame} playing={playing} source={source} onFrame={value => { setReverse(false); setFrame(value); }} onPlaying={setPlaying}
          sourcePoster={imported ? thumbnails[imported.sha256]?.[0] : undefined} onPreviewReady={registerPreview} onTransportReady={registerTransport} trim={trimView}
          onMarkIn={value => setRange(current => ({ ...current, inFrame: String(value) }))} onMarkOut={value => setRange(current => ({ ...current, outFrame: String(value) }))}
          projectId={project.id} proxy={proxy} onProxy={setProxy} rate={shuttleRate} reverse={reverse} scrubAudio={scrubAudio} skim={skim} trimLoop={trimLoop} />
        </div>
        {inspectorOpen && (selectedTitle ? <EditTitleInspector sequence={preview.sequence} plan={preview.plan} title={selectedTitle} busy={disabled} palette={palette} onCommands={commands} onClose={() => setSelectedTitleId(null)} />
          : <EditSequenceInspector sequence={preview.sequence} selectedId={selectedId} selectionPart={selectionPart} frame={frame} busy={disabled} linkedEdits={linkedEdits}
          candidates={reading?.sources ?? []} shots={project.shots} onCommands={commands} onAiOperation={askAi} />)}
        {directorCompanion && <div className="sequence-companion">{directorCompanion}</div>}
      </div>
      <div role="separator" aria-label="Resize monitor and timeline" aria-orientation="horizontal" aria-valuemin={Math.round(MONITOR_SHARE.min * 100)} aria-valuemax={Math.round(MONITOR_SHARE.max * 100)} aria-valuenow={Math.round(monitorShare * 100)} tabIndex={0}
        className="sequence-row-resize focusable" title="Drag to give more room to the picture or timeline"
        onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); resize.current = { pointer: event.pointerId, y: event.clientY, share: monitorShare }; }}
        onPointerMove={event => { const drag = resize.current; if (drag?.pointer === event.pointerId) setMonitorShare(clampMonitorShare(drag.share + (event.clientY - drag.y) / Math.max(300, element.current?.clientHeight ?? 600))); }}
        onPointerUp={event => { resize.current = null; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
        onPointerCancel={() => { resize.current = null; }}
        onDoubleClick={() => setMonitorShare(MONITOR_SHARE.initial)} onKeyDown={event => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); setMonitorShare(value => clampMonitorShare(value + (event.key === "ArrowUp" ? -0.05 : 0.05))); } }}><span /></div>
        <EditSequenceTimeline sequence={preview.sequence} plan={preview.plan} frame={frame} selectedId={selectedId} busy={disabled} beatGrid={project.song?.beatGrid}
          thumbnails={thumbnails} linkedEdits={linkedEdits} onLinkedEdits={setLinkedEdits} onFrame={value => { setReverse(false); setPlaying(false); setFrame(value); }}
          ribbons={ribbons} marks={marks} keyboard={keyboard} onTrim={setTrimView} onBridgeCut={outgoingId => askAi("bridge", outgoingId)}
          onSelect={(id, part = "clip") => { setSelectedId(id); setSelectionPart(part); setSelectedTitleId(null); }} onPreview={setDraftCommands} onCommands={commands}
          projectId={project.id} beats={beatFrames} onSkim={setSkim} selectedTitleId={selectedTitleId} onSelectTitle={selectTitle}
          toolbarExtra={<div className="zb-aud-presses flex items-center gap-0.5" data-p6-presses="">
            <EditTitlesMenu sequence={preview.sequence} plan={preview.plan} frame={frame} busy={disabled || !editTitleTrackId(preview.sequence)} palette={palette} paletteSource={lookPalette.length ? "look" : "plain"}
              shots={project.shots} onCommands={commands} onSelectTitle={selectTitle} />
            <EditSequenceBeats project={project} sequence={preview.sequence} beats={beatSeconds} busy={disabled} onCommands={commands} onProjectUpdated={onProjectUpdated} />
            <EditSequenceMixer sequence={preview.sequence} busy={disabled} scrubAudio={scrubAudio} onScrubAudio={setScrubAudio} onCommands={commands} />
            <label className="flex items-center gap-1 px-1 text-2xs" title="While a trim is dragged, the two-up monitor loops one second either side of the edit"><input aria-label="Loop the trim monitor" type="checkbox" checked={trimLoop} onChange={event => setTrimLoop(event.target.checked)} />Trim loop</label>
          </div>} />
      <div className="sequence-footer flex items-center gap-3 text-2xs text-muted">
      <details className="sequence-history"><summary className="focusable cursor-pointer">History, named versions and exports</summary>
        <div className={cn(PANEL_2, "sequence-history-content grid gap-3 p-4 text-xs lg:grid-cols-3")}>
          <div className={cn(PANEL_2, "space-y-2 p-3")}><PanelTitle>History</PanelTitle>
            <input aria-label="Sequence name" className={cn(CONTROL_SURFACE, "w-full p-2")} value={name} onChange={event => setName(event.target.value)} />
            <Button size="xs" disabled={disabled || !name.trim() || name === canonical.name} onClick={() => void commands([{ kind: "rename", name: name.trim() }], "Rename sequence")}>Rename sequence</Button>
            <ol className="max-h-48 space-y-1 overflow-y-auto">{reading?.editor?.history.map(row => <li key={row.id} aria-current={row.id === reading.editor?.cursor ? "step" : undefined}>
            {row.id === reading.editor?.cursor ? "● " : ""}{row.label} · {new Date(row.createdAt).toLocaleString()}</li>)}</ol></div>
          <div className={cn(PANEL_2, "space-y-2 p-3")}><PanelTitle>Named versions</PanelTitle>
            <input aria-label="Save sequence version name" placeholder="Version name" className={cn(CONTROL_SURFACE, "w-full p-2")} value={versionName} onChange={event => setVersionName(event.target.value)} />
            <Button size="xs" disabled={disabled || !versionName.trim()} onClick={() => void post({ action: "save-version", name: versionName.trim() })}>Save named version</Button>
            {reading?.editor?.versions.map(row => <div key={row.id} className="flex items-center justify-between gap-2"><span>{row.name}</span><Button size="xs" disabled={disabled} onClick={() => void post({ action: "restore-version", versionId: row.id })}>Restore {row.name}</Button></div>)}
          </div>
          <div className={cn(PANEL_2, "space-y-2 p-3")}><PanelTitle>Sequence exports</PanelTitle>
            {reading?.editor?.exports.length ? reading.editor.exports.map(row => <div key={row.id} className="space-y-1"><a className="focusable text-accent" href={viewUrl(row.ref)} target="_blank" rel="noreferrer">Play export · {new Date(row.createdAt).toLocaleString()}</a>
              <p data-export-verdict-words={row.id} className="text-2xs text-fg">{exportVerdictWords(editSequenceExportVerdict(reading.editor, row))}</p>
              {editSequenceFilmCompletionWords(finishedFilm, row) && <p data-film-complete-words={row.id} className={cn("text-2xs", finishedFilm.complete ? "text-good" : "text-warm")}>{editSequenceFilmCompletionWords(finishedFilm, row)}</p>}
              <p className="break-all text-2xs text-muted">History {row.entryId}<br />SHA-256 {row.sha256}</p></div>) : <p className="text-muted">Export this sequence version to create an immutable master.</p>}
          </div>
        </div>
      </details>
      {preview.error ? <p role="alert" className="truncate text-danger">{preview.error}</p> : <span className="ml-auto truncate">{currentExport ? <a className="focusable text-accent" target="_blank" rel="noreferrer" href={viewUrl(currentExport.ref)}>Play saved export</a> : "Edits saved · export when ready"} · <span data-export-verdict-words="footer">{exportVerdictWords(currentExport ? editSequenceExportVerdict(reading?.editor, currentExport) : null)}</span>
        {finishedFilm.complete && <> · <span data-film-complete-words="footer" className="text-good">{finishedFilm.master?.id === currentExport?.id ? "✓ The finished film" : "✓ Film complete with another master"}</span></>}</span>}
      </div>
      {/* The AI operations' popovers read the SAVED cut, never a draft: what they render is what the cut holds. */}
      {reading?.plan && <EditAiOperations project={project} sequence={canonical} plan={reading.plan} ask={aiAsk} busy={disabled}
        onClose={() => setAiAsk(null)} onCommands={commands} onProjectUpdated={onProjectUpdated} />}
    </>}
  </section>;
}
