import "server-only";
import { createHash } from "node:crypto";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readDirectorMessages, readDirectorMotionDraftRequest } from "@/lib/projects/director";
import { getProjectReadOnly, setStoryboardBoardApproval, updateStoryboardPanel } from "@/lib/projects/store";
import { storyboardBoardContentSha256, storyboardFindingsSnapshotSha256 } from "@/lib/projects/board-approval";
import { previewStoryboardBuild, buildProjectFromStoryboardBoard } from "@/lib/projects/storyboard-build-server";
import { storyboardBoardSketchEngine, storyboardPanelHoldSeconds, type StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import { validateStoryboardPanelInput } from "@/lib/projects/storyboard-panel-contract";
import { admitStoryboardPanelSketch, projectStoryboardPanelSketch, storyboardPanelCurrentSourceSha256 } from "@/lib/projects/storyboard-panel-workflow-package-server";
import { createWorkflowPackageJobAdmitting, getJob } from "@/lib/projects/gpu-job-store";
import { previewPlanningArtistEdit, savePlanningArtistEdit } from "@/lib/projects/planning/planning-route-server";
import { readCurrentFilmShotProjection } from "@/lib/projects/planning/film-board-projection-server";
import { currentPlanningInputShas } from "@/lib/projects/planning/sources-server";
import type { FilmShotProposalV1 } from "@/lib/projects/planning/film-shot-proposal";
import { PlanningError, getPlanningArtifact, currentAcceptedPlanningArtifact } from "@/lib/projects/planning/artifact-store";
import type { Project } from "@/lib/projects/types";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticBasisHolds } from "./semantic-basis";
import type { DirectorBoardProductionBinding, DirectorBoardProductionCommand, DirectorBoardProductionReview, DirectorBoardPictureEditBinding, DirectorBoardPictureEditReview } from "./board-production-types";

export type { DirectorBoardProductionBinding, DirectorBoardProductionCommand, DirectorBoardProductionReview, DirectorBoardPictureEditBinding, DirectorBoardPictureEditReview } from "./board-production-types";
const OWNERS = { project: getProjectReadOnly, messages: readDirectorMessages, request: readDirectorMotionDraftRequest,
  preview: previewStoryboardBuild, approve: setStoryboardBoardApproval, build: buildProjectFromStoryboardBoard, updatePanel: updateStoryboardPanel,
  source: storyboardPanelCurrentSourceSha256, sketch: admitStoryboardPanelSketch, projection: projectStoryboardPanelSketch,
  createAdmitting: createWorkflowPackageJobAdmitting, job: getJob, artifact: getPlanningArtifact, accepted: currentAcceptedPlanningArtifact, inputs: currentPlanningInputShas, filmProjection: readCurrentFilmShotProjection, previewEdit: previewPlanningArtistEdit, saveEdit: savePlanningArtistEdit };
export type DirectorBoardProductionDependencies = typeof OWNERS;
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === "string" && !!value && value.length <= 300;
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function refuse(message: string): never { throw new PlanningError(message, 409); }
function digest(value: unknown) { return stableJsonSha256(JSON.parse(JSON.stringify(value))); }
export function directorBoardProductionPanelSha(panel: StoryboardPanelV1): string { return digest(panel); }
export function parseDirectorBoardProductionBinding(value: unknown): DirectorBoardProductionBinding | null {
  return object(value) && Object.keys(value).sort().join() === "contentSha256,findingsSha256,messageId"
    && id(value.messageId) && hash(value.contentSha256) && hash(value.findingsSha256) ? value as unknown as DirectorBoardProductionBinding : null;
}
export function parseDirectorBoardPictureEditBinding(value: unknown): DirectorBoardPictureEditBinding | null {
  return object(value) && Object.keys(value).sort().join() === "messageId,previewSha256" && id(value.messageId) && hash(value.previewSha256) ? value as unknown as DirectorBoardPictureEditBinding : null;
}
export function directorBoardPictureEditReviewFromMessages(messages: readonly unknown[], binding?: DirectorBoardPictureEditBinding): DirectorBoardPictureEditReview | null {
  const message = messages.filter(object).filter(row => row.role === "assistant" && (!binding || row.id === binding.messageId)
    && object(row.conversation) && object(row.conversation.boardPictureEditReview)).at(-1);
  const packet = message ? (message.conversation as Record<string, unknown>).boardPictureEditReview : null;
  if (!object(packet) || packet.schema !== "director-board-picture-edit-v1" || packet.messageId !== message!.id || !hash(packet.previewSha256)
    || binding && packet.previewSha256 !== binding.previewSha256) return null;
  const { previewSha256, ...content } = packet;
  return digest(content) === previewSha256 ? packet as unknown as DirectorBoardPictureEditReview : null;
}
export function parseDirectorBoardProductionCommand(value: unknown): DirectorBoardProductionCommand | null {
  if (!object(value) || typeof value.kind !== "string" || !isDirectorBoardProductionCommand({ kind: value.kind })) return null;
  if (value.kind === "accept-board-picture-edit") {
    const binding = parseDirectorBoardPictureEditBinding(value.binding);
    if (Object.keys(value).sort().join() !== "binding,kind" || !binding) throw new PlanningError("Accept the exact displayed picture-change preview.", 400);
    return { kind: value.kind, binding };
  }
  const fields = value.kind === "review-board-production" ? ["kind"] : value.kind === "approve-build-board-production" ? ["kind", "binding"]
    : value.kind === "authorize-board-panel-sketch" ? ["kind", "binding", "panelId", "sourceSha256", "maxNewRuns"] : ["kind", "binding", "panelId", "panelSha256", "words"];
  const optional = value.kind === "edit-board-panel-words" ? ["frame", "omitPropPhrase"] : [];
  if (fields.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !fields.includes(key) && !optional.includes(key)) || value.kind !== "review-board-production" && !parseDirectorBoardProductionBinding(value.binding)
    || "panelId" in value && !id(value.panelId) || value.kind === "authorize-board-panel-sketch" && (!hash(value.sourceSha256) || value.maxNewRuns !== 1)
    || value.kind === "edit-board-panel-words" && (!hash(value.panelSha256) || typeof value.words !== "string"))
    throw new PlanningError("Name the exact displayed Board or panel and its bounded action.", 400);
  if (value.kind === "edit-board-panel-words") {
    const invalid = validateStoryboardPanelInput({ sketchPrompt: value.words }, { require: false });
    if (value.frame !== undefined && value.frame !== "wide" || value.omitPropPhrase !== undefined && (typeof value.omitPropPhrase !== "string" || !value.omitPropPhrase.trim() || value.omitPropPhrase.length > 300)) throw new PlanningError("Only the explicitly requested wide framing or exact recorded prop omission is supported.", 400);
    if (invalid || !(value.words as string).trim() || value.words !== (value.words as string).trim()) throw new PlanningError(invalid ?? "Quote the exact picture words without surrounding whitespace.", 400);
  }
  return value as unknown as DirectorBoardProductionCommand;
}
export function isDirectorBoardProductionCommand(value: { readonly kind: string }): value is DirectorBoardProductionCommand {
  return ["review-board-production", "approve-build-board-production", "authorize-board-panel-sketch", "edit-board-panel-words", "accept-board-picture-edit"].includes(value.kind);
}
export function directorBoardProductionReviewFromMessages(messages: readonly unknown[], binding?: DirectorBoardProductionBinding): DirectorBoardProductionReview | null {
  const found = messages.filter(object).filter(row => row.role === "assistant" && (!binding || row.id === binding.messageId)
    && object(row.conversation) && object(row.conversation.boardProductionReview)).at(-1);
  const review = found ? (found.conversation as Record<string, unknown>).boardProductionReview : null;
  return object(review) && review.schema === "director-board-production-v1" && review.messageId === found!.id ? review as unknown as DirectorBoardProductionReview : null;
}
const reviewBinding = (review: DirectorBoardProductionReview): DirectorBoardProductionBinding => ({ messageId: review.messageId, contentSha256: review.contentSha256, findingsSha256: review.findingsSha256 });
export function typedDirectorBoardProductionCommand(text: string, review?: DirectorBoardProductionReview | null, pictureEdit?: DirectorBoardPictureEditReview | null): DirectorBoardProductionCommand | null {
  const clean = directorConversationEntry(text).text.trim().replace(/[.!]+$/, "");
  if (/^(?:please\s+)?(?:show|review)(?: me)?\s+(?:(?:the|our|current)\s+)*(?:storyboard|board)(?:\s+so I can review its (?:four|4) panels before we build the Shots or draw images)?$/i.test(clean)) return { kind: "review-board-production" };
  if (/^(?:please\s+)?(?:accept|approve)\s+(?:this|the)\s+exact\s+picture\s+change$/i.test(clean)) {
    if (!pictureEdit) refuse("Review the exact picture-change preview before accepting its Film Shot version.");
    return { kind: "accept-board-picture-edit", binding: { messageId: pictureEdit.messageId, previewSha256: pictureEdit.previewSha256 } };
  }
  const edit = /^(?:please\s+)?(?:replace|set)\s+panel\s*#?\s*(\d+)(?:['’]s)?\s+picture\s+words\s+(?:with|to)\s+(?:these\s+)?exact\s+words\s*:\s*([“"])([\s\S]*)$/i.exec(clean);
  if (edit) {
    const closing = edit[2] === "“" ? "”" : '"', at = edit[3].lastIndexOf(closing);
    if (at < 0) refuse("Quote one complete exact replacement for this panel's picture words.");
    let suffix = edit[3].slice(at + 1).trim().replace(/^[.!]\s*/, "");
    const frame = /(?:^|[.!]\s*)Set wide framing[.!]?/i.exec(suffix);
    if (frame) suffix = suffix.replace(frame[0], "").trim();
    const omit = /^(?:Omit the ([^.!?]+) detail)[.!]?$/i.exec(suffix);
    if (omit) suffix = "";
    if (!/^[.!\s]*$/.test(suffix)) refuse("After the exact quote, only explicit wide framing or omission of one exact recorded prop phrase is supported.");
    if (!review) refuse("Show the current Board in this conversation before editing its exact picture words.");
    const panel = review.panels.find(row => row.number === Number(edit[1]));
    if (!panel) refuse("Name one panel in the displayed current Board.");
    return parseDirectorBoardProductionCommand({ kind: "edit-board-panel-words", binding: reviewBinding(review), panelId: panel.panelId, panelSha256: panel.panelSha256, words: edit[3].slice(0, at), ...(frame ? { frame: "wide" } : {}), ...(omit ? { omitPropPhrase: omit[1] } : {}) });
  }
  if (/\?|\b(?:do not|don['’]t|never|not yet|maybe|perhaps|unless|if|when|once|should I|might)\b/i.test(clean)) return null;
  if (/^(?:please\s+)?(?:I approve|approve)\s+(?:this|the)\s+(?:exact\s+|reviewed\s+)?(?:storyboard|board)\s+and build (?:its|the)\s+(?:(?:four|4)\s+)?Shots$/i.test(clean)) {
    if (!review) refuse("Show the current Board before approving its exact content and findings.");
    if (/\b(?:four|4)\s+Shots\b/i.test(clean) && review.panels.length !== 4) refuse("The displayed Board does not contain four panels. No different Shot count was approved.");
    return { kind: "approve-build-board-production", binding: reviewBinding(review) };
  }
  const sketch = /^(?:please\s+)?(?:authorize|draw|sketch)(?: exactly)?(?: one| 1)?\s+(?:sketch\s+(?:for\s+)?)?(?:panel\s*#?\s*(\d+)|(?:the\s+)?next panel)(?:\s*[,—-]\s*(?:one|1)\s+(?:new\s+)?image(?: only)?)?$/i.exec(clean);
  if (sketch) {
    if (!review) refuse("Show the current Board before authorizing one exact panel sketch.");
    const panel = sketch[1] ? review.panels.find(row => row.number === Number(sketch[1])) : review.panels.find(row => !row.current);
    if (!panel?.sourceSha256) refuse("This review has no eligible pending panel at that position.");
    return { kind: "authorize-board-panel-sketch", binding: reviewBinding(review), panelId: panel.panelId, sourceSha256: panel.sourceSha256, maxNewRuns: 1 };
  }
  if (/^(?:please\s+)?(?:replace|set|change|revise)\b[^.!?]*\bpanel\b[^.!?]*\bpicture\s+words\b/i.test(clean)) refuse("Provide the exact quoted picture words for one displayed panel; no creative rewrite was inferred.");
  return null;
}
export function directorBoardProductionRunId(projectId: string, requestId: string): string {
  const bytes = createHash("sha256").update(JSON.stringify(["director-board-production-v1", projectId, requestId])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString("hex"); return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
export async function readDirectorBoardProductionReview(project: Project, messageId: string, overrides: Partial<DirectorBoardProductionDependencies> = {}): Promise<DirectorBoardProductionReview> {
  const deps = { ...OWNERS, ...overrides }, board = project.storyboardBoard;
  if (!board) refuse("The accepted Film Shots have not produced a Board yet; finish that existing planning gate first.");
  const preview = await deps.preview(project.id), ready = preview.outcome === "ready" ? preview : null;
  const built = new Set(ready?.builtPanelIds ?? project.shots.flatMap(shot => shot.storyboardPanelId ? [shot.storyboardPanelId] : []));
  const engine = storyboardBoardSketchEngine(board), panels = await Promise.all([...board.panels].sort((a,b) => a.order - b.order).map(async panel => {
    const sourceSha256 = await deps.source(project, board, panel), projection = await deps.projection(project.id, panel.id);
    const runId = panel.art?.runId ?? projection?.runId ?? null, jobId = projection?.runId ?? runId, job = jobId ? deps.job(jobId) : null;
    return { panelId: panel.id, number: panel.order + 1, sceneNumber: panel.sceneNumber, label: panel.beat, panelSha256: directorBoardProductionPanelSha(panel),
      instruction: panel.sketchPrompt, motion: panel.motion ?? "", seconds: storyboardPanelHoldSeconds(panel), seed: panel.seed, engine, sourceSha256,
      image: panel.art?.ref ?? null, runId, current: !!panel.art && !!sourceSha256 && panel.art.sourceSha256 === sourceSha256, built: built.has(panel.id),
      phase: projection?.phase ?? "idle", error: projection?.error ?? null,
      job: job ? { id: job.id, status: job.status, createdAt: job.createdAt, startedAt: job.startedAt, finishedAt: job.finishedAt } : null };
  }));
  const findings = ready?.findings ?? [];
  return { schema: "director-board-production-v1", messageId, projectId: project.id, boardId: board.id, contentSha256: storyboardBoardContentSha256(project)!,
    findingsSha256: storyboardFindingsSnapshotSha256(findings), findings, approved: ready?.approved ?? false,
    buildError: ready ? null : preview.outcome === "invalid-film-plan" ? preview.message : "The current Board cannot yet be built.", panels };
}

/** All writes remain with the existing Board, panel and GPU admission owners. */
export async function executeDirectorBoardProductionCommand(input: { projectId: string; requestId: string; userMessageId: string; assistantMessageId: string; command: DirectorBoardProductionCommand; recovering?: boolean }, overrides: Partial<DirectorBoardProductionDependencies> = {}) {
  const deps = { ...OWNERS, ...overrides }, command = parseDirectorBoardProductionCommand(input.command);
  if (!command || !input.requestId) refuse("This action needs its stable recorded conversation request.");
  const messages = await deps.messages(input.projectId, 1000), turn = messages.find(row => row.id === input.userMessageId && row.role === "user");
  const pictureEdit = command.kind === "accept-board-picture-edit" ? directorBoardPictureEditReviewFromMessages(messages, command.binding) : null;
  const review = "binding" in command && command.kind !== "accept-board-picture-edit" ? directorBoardProductionReviewFromMessages(messages, command.binding) : null;
  /* The artist's typed words, or the semantic basis recorded on this same request (r14): it replaces only the re-parse. */
  const semantic = await directorSemanticBasisHolds({ projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId, command });
  const actual = turn && !semantic ? typedDirectorBoardProductionCommand(turn.text, review, pictureEdit) : null;
  if (!turn || !semantic && (!actual || digest(actual) !== digest(command))) refuse("This action differs from the actual recorded filmmaker request and displayed Board.");
  const project = await deps.project(input.projectId); if (!project) throw new PlanningError("Project not found.", 404);
  if (command.kind === "review-board-production") {
    const boardProductionReview = await readDirectorBoardProductionReview(project, input.assistantMessageId, deps);
    return { boardProductionReview, text: `Current storyboard: ${boardProductionReview.panels.length} panels, ${project.shots.length} production Shots. Review the exact picture words, source identities and findings below before approval, a quoted correction or one-image sketch authorization. No Board approval, Shot build or image generation occurred.` };
  }
  const request = deps.request(project.id, input.requestId), raw = request?.input as unknown as Record<string, unknown> | undefined;
  if (command.kind === "accept-board-picture-edit") {
    const frozen = parseDirectorBoardPictureEditBinding(raw?.boardPictureEdit), closed = parseDirectorBoardProductionCommand(raw?.command);
    if (!pictureEdit || pictureEdit.projectId !== project.id || raw?.text !== turn!.text || !(frozen && digest(frozen) === digest(command.binding) || closed && digest(closed) === digest(command))) refuse("This request did not freeze the displayed exact picture-change preview.");
    if (!input.recovering && storyboardBoardContentSha256(project) !== pictureEdit.board.contentSha256) refuse("The Board changed after this picture preview. Review its current exact source before accepting.");
    const actor = directorConversationEntry(turn!.text).actor;
    const result = await deps.saveEdit(project.id, "film-shots", { baseArtifactId: pictureEdit.expectedBase.id, key: pictureEdit.key, content: pictureEdit.content },
      { expectedBase: pictureEdit.expectedBase, operation: { requestId: input.requestId, userMessageId: turn!.id, actor, previewSha256: pictureEdit.previewSha256 } });
    const fresh = await deps.project(project.id);
    const boardProductionReview = fresh ? await readDirectorBoardProductionReview(fresh, input.assistantMessageId, deps) : undefined;
    const projectionMessage = result.body.projection.status === "failed" ? `Board projection failed: ${result.body.projection.error}. Stop before building or generation.`
      : result.body.projection.status === "none" ? "This owned historical edit was already recorded. The newer current Board was preserved without reprojection; review it before another decision."
      : "Its existing projection owner updated the Board. Review this current Board before approving its build or any image Run.";
    return { result, boardProductionReview, text: `${actor === "agent" ? "Simulated filmmaker decision; owner personal visual review remains separate. " : ""}Saved the exact reviewed picture change as accepted, locked Film Shots version ${result.body.artifact.version} through the existing manual edit authority. The earlier artifact and all media history remain preserved. ${projectionMessage} No image or motion was generated.` };
  }
  const frozen = parseDirectorBoardProductionBinding(raw?.boardProduction), closed = parseDirectorBoardProductionCommand(raw?.command);
  if (!review || review.projectId !== project.id || digest(reviewBinding(review)) !== digest(command.binding) || raw?.text !== turn!.text
    || !(frozen && digest(frozen) === digest(command.binding) || closed && digest(closed) === digest(command))) refuse("This request did not freeze the exact displayed Board review. Nothing was approved, edited or generated.");
  if (project.storyboardBoard?.id !== review.boardId || storyboardBoardContentSha256(project) !== review.contentSha256) refuse("The Board changed after its displayed review. Show the current Board before another action.");
  const actor = directorConversationEntry(turn!.text).actor, decision = actor === "agent" ? "Simulated filmmaker decision; owner personal visual review remains separate. " : "";
  if (command.kind === "edit-board-panel-words") {
    const panel = project.storyboardBoard.panels.find(row => row.id === command.panelId), displayed = review.panels.find(row => row.panelId === command.panelId);
    if (!panel || !displayed || displayed.panelSha256 !== command.panelSha256 || directorBoardProductionPanelSha(panel) !== command.panelSha256) refuse("The exact panel changed after review; no picture words were saved.");
    const invalid = validateStoryboardPanelInput({ sketchPrompt: command.words }, { require: false }); if (invalid) throw new PlanningError(invalid, 400);
    if (panel.film) {
      const base = deps.artifact(panel.film.artifactId);
      if (!base || base.projectId !== project.id || base.kind !== "film.shots" || base.status !== "accepted" || deps.accepted(project.id, base.kind, base.key)?.id !== base.id) refuse("The panel no longer names the current exact accepted Film Shots version.");
      const record = deps.filmProjection(project, base, await deps.inputs(project)), content = base.content as unknown as FilmShotProposalV1;
      const sourceShot = content.plan.shots.find(row => row.id === panel.film!.shotId), original = content.preview.shots.find(row => row.shotId === panel.film!.shotId);
      if (!sourceShot || !original) refuse("The accepted Film proposal does not contain this exact panel's source shot.");
      let omittedProp: { id: string; phrase: string } | undefined;
      if (command.omitPropPhrase) {
        const matches = record.material.props.props.filter(prop => prop.phrase.toLowerCase() === command.omitPropPhrase!.trim().toLowerCase() && sourceShot.visual.props.includes(prop.id));
        if (matches.length !== 1) refuse("Name one exact recorded prop phrase present in this Shot; no prop identity was guessed.");
        omittedProp = { id: matches[0].id, phrase: matches[0].phrase };
      }
      const visual = { ...sourceShot.visual, words: command.words, ...(command.frame ? { frame: { kind: "open" as const, distance: "wide" as const } } : {}), ...(omittedProp ? { props: sourceShot.visual.props.filter(prop => prop !== omittedProp!.id) } : {}) };
      const submitted = { ...content, plan: { ...content.plan, shots: content.plan.shots.map(row => row.id === sourceShot.id ? { ...row, visual } : row) } };
      const prepared = await deps.previewEdit(project.id, "film-shots", { baseArtifactId: base.id, key: base.key, content: submitted });
      const candidate = prepared.body.content as unknown as FilmShotProposalV1, changed = candidate.preview.shots.find(row => row.shotId === sourceShot.id);
      if (!changed || candidate.plan.shots.find(row => row.id === sourceShot.id)?.visual.words !== command.words || changed.seed !== original.seed) refuse("The prepared preview did not preserve the exact requested words and recorded seed.");
      const fields = { words: sourceShot.visual.words, sketchPrompt: original.sketchPrompt, stillInstruction: original.stillInstruction, motionInstruction: original.motionInstruction };
      const proposed = { words: command.words, sketchPrompt: changed.sketchPrompt, stillInstruction: changed.stillInstruction, motionInstruction: changed.motionInstruction };
      const packet = { schema: "director-board-picture-edit-v1" as const, messageId: input.assistantMessageId, projectId: project.id, board: reviewBinding(review), panelId: panel.id, panelNumber: displayed.number,
        panelSha256: command.panelSha256, shotId: sourceShot.id, key: base.key, expectedBase: { id: base.id, contentSha: base.contentSha, inputsSha: base.inputsSha }, content: prepared.body.content, original: fields, proposed,
        ...(command.frame ? { frame: command.frame } : {}), ...(omittedProp ? { omittedProp } : {}) };
      const boardPictureEditReview: DirectorBoardPictureEditReview = { ...packet, previewSha256: digest(packet) };
      return { boardPictureEditReview, text: `Panel ${displayed.number}'s exact picture change is prepared for review through the existing Film Shot editor. Compare the original and proposed compiled sketch, still and motion words. Nothing is saved, accepted, built or generated. If these exact changes are right, say “Accept this exact picture change”; that creates an accepted, locked Film Shots version and projects it through the existing owner, preserving earlier history.` };
    }
    if (command.frame || command.omitPropPhrase) refuse("Structured framing and prop edits require an exact accepted Film Shot proposal.");
    const saved = await deps.updatePanel(project.id, panel.id, { sketchPrompt: command.words }, { precondition: current => directorBoardProductionPanelSha(current) === command.panelSha256 ? null : "The reviewed panel changed before its exact word edit." });
    if (!saved) refuse("The reviewed panel disappeared before saving.");
    return { panel: saved, text: `${decision}Saved only panel ${displayed.number}'s exact quoted picture words through the existing panel owner. Its identity, seed, timing, motion, original accepted planning artifacts and image history are preserved. Show the current Board and review its changed source before approval or generation.` };
  }
  if (command.kind === "approve-build-board-production") {
    const preview = await deps.preview(project.id);
    if (preview.outcome !== "ready" || storyboardFindingsSnapshotSha256(preview.findings) !== review.findingsSha256) refuse("The current build prerequisites or findings differ from the displayed review. No approval was recorded.");
    if (!preview.approved) await deps.approve(project.id, true, { by: "artist", expectedContentSha256: review.contentSha256, expectedFindingsSha256: review.findingsSha256,
      decisionSource: { actor, requestId: input.requestId, userMessageId: turn!.id } });
    const fresh = await deps.project(project.id); if (!fresh || storyboardBoardContentSha256(fresh) !== review.contentSha256) refuse("The Board changed before building; existing Shots are preserved.");
    const result = await deps.build(project.id);
    if (result.outcome !== "built" && result.outcome !== "already-built") refuse("message" in result ? result.message : `The existing Board builder refused: ${result.outcome}.`);
    return { result, text: `${decision}${result.outcome === "built" ? `Built ${result.shots.length} production Shots from this exact reviewed Board.` : "This exact Board already has its production Shots; none were duplicated."} No image or motion Run was created. Next, show the current Board and authorize one exact pending sketch.` };
  }
  const panel = project.storyboardBoard.panels.find(row => row.id === command.panelId), displayed = review.panels.find(row => row.panelId === command.panelId);
  if (!panel || !displayed || displayed.sourceSha256 !== command.sourceSha256 || await deps.source(project, project.storyboardBoard, panel) !== command.sourceSha256) refuse("The exact panel source changed after review; no image Run was created.");
  if (displayed.engine === "reference") refuse("This reference-sketch lane cannot bind the conversational reserved Run. Its engine is preserved; no fallback or image generation occurred.");
  const runId = directorBoardProductionRunId(project.id, input.requestId), existing = deps.job(runId);
  if (existing) {
    const resource = object(existing.payload.resource) ? existing.payload.resource : null;
    if (existing.projectId !== project.id || existing.resourceType !== "storyboard-panel" || existing.resourceId !== panel.id || resource?.sourceSha256 !== command.sourceSha256) refuse("This request's reserved Run belongs to another source; it cannot be reused.");
    const fresh = await deps.project(project.id);
    const boardProductionReview = fresh ? await readDirectorBoardProductionReview(fresh, input.assistantMessageId, deps) : undefined;
    return { runId, replayed: true, boardProductionReview, projection: await deps.projection(project.id, panel.id), text: `This exact one-image request already owns Run ${runId} (${existing.status}). No new image, variant or replacement retry was authorized.` };
  }
  if (input.recovering) refuse("This pending request has no committed Run. Recovery cannot infer another generation authorization.");
  for (const current of project.storyboardBoard.panels) {
    const projection = await deps.projection(project.id, current.id);
    if (projection?.phase === "queued" || projection?.phase === "rendering") refuse("A Board sketch is already queued or running. Inspect its terminal result before authorizing another panel.");
    if (current.id === panel.id && projection?.phase === "failed") refuse("This panel's previous Run failed. It is preserved for review; this operation supplies no replacement retry.");
  }
  if (panel.art?.sourceSha256 === command.sourceSha256) refuse("This panel already has a current sketch. No extra variant was authorized.");
  /* A Film panel drawn over its place's picture names its Run-owned input by the Run id, so it is handed the reserved one (issue #255). */
  const projection = await deps.sketch({ projectId: project.id, panelId: panel.id }, { newRunId: () => runId, createAdmitting(args) {
    const resource = object(args.payload.resource) ? args.payload.resource : null;
    if (args.id && args.id !== runId || args.projectId !== project.id || args.resourceId !== panel.id || resource?.sourceSha256 !== command.sourceSha256) refuse("The compiled sketch differs from the exact authorized panel. No Run was created.");
    return deps.createAdmitting({ ...args, id: runId });
  } });
  const fresh = await deps.project(project.id);
  const boardProductionReview = fresh ? await readDirectorBoardProductionReview(fresh, input.assistantMessageId, deps) : undefined;
  return { runId, projection, boardProductionReview, text: `${decision}Authorized exactly one sketch image for panel ${displayed.number}, Run ${runId}. The existing governed worker and guardian own execution. One new image unit is committed; no variants or replacement retries. Inspect the result before another panel. This does not approve a production still or motion.` };
}
