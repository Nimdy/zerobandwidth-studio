import "server-only";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import type { SceneBuilderScope } from "./scene-builder";
import type { SceneBuilderReferenceRole } from "./scene-builder-studio-types";
import type {
  SceneBuilderStudioSceneV1,
  SceneBuilderStyleConceptV1,
} from "./scene-builder-studio-types";
import type { SceneBuilderShotSlot } from "./scene-builder-studio";
import type { SceneBuilderSourceArtAnalysis } from "./scene-builder-studio";

const VLM_URL = process.env.COCKPIT_VLM_URL ?? "http://127.0.0.1:8091";
export const SCENE_BUILDER_VLM_MODEL = process.env.COCKPIT_SCENE_VLM_MODEL ?? "Qwen3-VL-8B";
const TIMEOUT_MS = 180_000;
const ART_DIRECTION_SYNTHESIS_TIMEOUT_MS = 360_000;
const SHOT_PLANNING_SCENE_TIMEOUT_MS = 10 * 60_000;
const SHOT_PLANNING_SLOT_BATCH_SIZE = 4;
const MIN_AVAILABLE_GB = Number(process.env.COCKPIT_SCENE_VLM_MIN_AVAILABLE_GB ?? 18);

export interface SceneBuilderVlmHostMemory {
  ok: boolean;
  availableGb: number | null;
  minAvailableGb: number;
  message?: string;
}

function memAvailableGb(): number | null {
  try {
    const raw = readFileSync("/proc/meminfo", "utf8");
    const match = raw.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
    if (!match) return null;
    return Number(match[1]) / 1024 / 1024;
  } catch {
    return null;
  }
}

export function sceneBuilderVlmHostMemory(): SceneBuilderVlmHostMemory {
  const availableGb = memAvailableGb();
  if (!Number.isFinite(MIN_AVAILABLE_GB) || MIN_AVAILABLE_GB <= 0) {
    return { ok: true, availableGb, minAvailableGb: 0 };
  }
  if (availableGb == null) return { ok: true, availableGb, minAvailableGb: MIN_AVAILABLE_GB };
  if (availableGb >= MIN_AVAILABLE_GB) {
    return { ok: true, availableGb, minAvailableGb: MIN_AVAILABLE_GB };
  }
  return {
    ok: false,
    availableGb,
    minAvailableGb: MIN_AVAILABLE_GB,
    message: `Scene Builder VLM analysis needs at least ${MIN_AVAILABLE_GB.toFixed(1)} GiB host RAM available; only ${availableGb.toFixed(1)} GiB is available. Stop RAM-heavy local services or lower COCKPIT_SCENE_VLM_MIN_AVAILABLE_GB when deliberately testing.`,
  };
}

function assertSceneBuilderVlmHostMemory(): void {
  const memory = sceneBuilderVlmHostMemory();
  if (!memory.ok) {
    throw new SceneBuilderVisionError("unavailable", memory.message ?? "Scene Builder VLM host RAM gate failed.");
  }
}

function chunkShotSlots<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

/** Cheap readiness probe used before a producer opens a durable analysis Run. */
export async function sceneBuilderVisionAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${VLM_URL}/health`, {
      signal: AbortSignal.timeout(1_500),
      cache: "no-store",
    });
    return response.ok;
  } catch {
    return false;
  }
}

export class SceneBuilderVisionError extends Error {
  readonly code: "invalid-image" | "unavailable" | "timeout" | "cancelled" | "http-error" | "invalid-response";

  constructor(
    code: "invalid-image" | "unavailable" | "timeout" | "cancelled" | "http-error" | "invalid-response",
    message: string,
  ) {
    super(message);
    this.name = "SceneBuilderVisionError";
    this.code = code;
  }
}

export interface SceneBuilderInspection {
  source: { width: number; height: number; byteLength: number };
  output: { width: number; height: number; byteLength: number; mediaType: "image/png" };
}

async function inspectionCopy(image: Buffer): Promise<{ bytes: Buffer; facts: SceneBuilderInspection }> {
  try {
    const source = await sharp(image, { failOn: "error", limitInputPixels: 80_000_000 }).metadata();
    if (!source.width || !source.height) throw new Error("missing dimensions");
    const { data, info } = await sharp(image, { failOn: "error", limitInputPixels: 80_000_000 })
      .rotate()
      .resize({
        width: 1536,
        height: 2048,
        fit: "inside",
        withoutEnlargement: true,
        kernel: sharp.kernel.lanczos3,
      })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });
    return {
      bytes: data,
      facts: {
        source: { width: source.width, height: source.height, byteLength: image.byteLength },
        output: { width: info.width, height: info.height, byteLength: data.byteLength, mediaType: "image/png" },
      },
    };
  } catch {
    throw new SceneBuilderVisionError(
      "invalid-image",
      "The storyboard image could not be decoded for bounded vision inspection.",
    );
  }
}

function systemPrompt(scope: SceneBuilderScope): string {
  const timing = scope.kind === "scene"
    ? `This image replaces Scene ${scope.sceneNumber}. Extract one Scene description. Do not invent timing; the application will preserve ${scope.start}–${scope.end} seconds.`
    : "Extract every explicitly shown Scene in chronological order. Transcribe visible start/end timing exactly; do not invent missing times.";
  return `You are a storyboard document analyst. Read the uploaded storyboard, shot board, contact sheet, or Scene reference image as PLANNING ONLY. Never claim to render or generate media. ${timing}

Return ONLY one JSON object with this schema:
{"concept":"","visualStyle":"","motifs":[""],"scenes":[{"sceneNumber":1,"start":"0:00","end":"0:10","title":"","description":"","camera":"","mood":"","color":"","confidence":0.0}]}

Rules:
- A Scene is a named story section; Shot splitting happens later.
- description states only visible story/action/setting facts needed to plan keyframes.
- camera, mood, and color are concise planning notes, not executable controls.
- confidence is 0 to 1 for each Scene.
- Ignore app chrome and decorative labels that are not part of the storyboard.
- If this is one Scene reference, return exactly one Scene.
- No markdown, prose, explanation, or fields outside the schema.`;
}

export async function inspectSceneBuilderImage(
  image: Buffer,
  scope: SceneBuilderScope,
): Promise<{ raw: string; inspection: SceneBuilderInspection }> {
  const inspection = await inspectionCopy(image);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const health = await fetch(`${VLM_URL}/health`, { signal: AbortSignal.timeout(1500) });
    if (!health.ok) throw new SceneBuilderVisionError("unavailable", "The local vision model is offline.");
    assertSceneBuilderVlmHostMemory();
    const dataUrl = `data:image/png;base64,${inspection.bytes.toString("base64")}`;
    const response = await fetch(`${VLM_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: systemPrompt(scope) },
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: dataUrl } },
              { type: "text", text: "Analyze this planning image and return the declared JSON only." },
            ],
          },
        ],
        temperature: 0,
        max_tokens: 3800,
      }),
      signal: timeout,
    });
    if (!response.ok) {
      throw new SceneBuilderVisionError("http-error", `The vision model returned HTTP ${response.status}.`);
    }
    const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = body.choices?.[0]?.message?.content?.trim() ?? "";
    if (!raw) {
      throw new SceneBuilderVisionError("invalid-response", "The vision model returned no Scene analysis.");
    }
    return { raw, inspection: inspection.facts };
  } catch (error) {
    if (error instanceof SceneBuilderVisionError) throw error;
    if (timeout.aborted) {
      throw new SceneBuilderVisionError("timeout", "Storyboard analysis did not finish within three minutes.");
    }
    throw new SceneBuilderVisionError(
      "unavailable",
      "The local vision model is unavailable. Start the CPU VLM, then retry analysis.",
    );
  }
}

export interface SceneBuilderReferenceVisionInput {
  bytes: Buffer;
  originalName: string;
  declaredRole: SceneBuilderReferenceRole;
}

async function localVisionCompletion(input: {
  system: string;
  content: Array<Record<string, unknown>>;
  maxTokens: number;
  emptyMessage: string;
  timeoutMessage: string;
  signal?: AbortSignal;
}): Promise<string> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  try {
    const health = await fetch(`${VLM_URL}/health`, { signal: AbortSignal.timeout(1500) });
    if (!health.ok) throw new SceneBuilderVisionError("unavailable", "The local vision model is offline.");
    assertSceneBuilderVlmHostMemory();
    const response = await fetch(`${VLM_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.content },
        ],
        temperature: 0,
        max_tokens: input.maxTokens,
      }),
      signal,
    });
    if (!response.ok) {
      throw new SceneBuilderVisionError("http-error", `The vision model returned HTTP ${response.status}.`);
    }
    const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = body.choices?.[0]?.message?.content?.trim() ?? "";
    if (!raw) throw new SceneBuilderVisionError("invalid-response", input.emptyMessage);
    return raw;
  } catch (error) {
    if (error instanceof SceneBuilderVisionError) throw error;
    if (input.signal?.aborted) {
      throw new SceneBuilderVisionError("cancelled", "Reference Pack analysis was cancelled.");
    }
    if (timeout.aborted) throw new SceneBuilderVisionError("timeout", input.timeoutMessage);
    throw new SceneBuilderVisionError(
      "unavailable",
      "The local vision model is unavailable. Start the CPU VLM, then retry analysis.",
    );
  }
}

function sourceArtPrompt(source: Pick<SceneBuilderReferenceVisionInput, "originalName" | "declaredRole">): string {
  return `You inspect ONE producer-declared planning image for observable art direction only. Producer role: ${source.declaredRole}. File label: ${source.originalName}.

Analyze the actual artwork inside frames and panels. Extract the repeated visual grammar: rendering technique, line/edge construction, texture, material behavior, palette hierarchy, contrast, bloom, visual density, figure construction, environment construction, and recurring motifs. On a multi-panel board, prefer traits repeated across panels over one-off story content or a single accent color. Describe how subjects are drawn, not who they are or what narrative action they perform.

Documentation layout, typography, captions, logos, swatches, borders, diagrams, timestamps, and app chrome are evidence context, not render style. A literal waveform, interface panel, planet, floor, costume, sunset, or other depicted story element is not a global style rule unless it visibly recurs as part of the visual grammar. Do not extract Scenes, Shots, timing, characters, objects, or project narrative in this phase. Separate visible observation from inference. Add an exclusion only when repeated artwork clearly establishes the incompatible rendering treatment to avoid.

Return only one populated JSON object. Required top-level keys:
- suggestedRole: one of series-style-bible, project-storyboard, scene-board, visual-style-reference, other-planning-evidence
- summary: a concise non-empty description of what this source contributes
- confidence: number from 0 through 1
- artDirection: an object with non-empty renderingMedium, palette array, lighting, composition, scale, materials array, characterLanguage, environmentLanguage, motionLanguage, motifs array, temporalEvolution, exclusions array, and evidence array
- every evidence item has region, observation, and confidence; cite only something actually visible in this image

Populate every required field with specific observed language. Never return empty-string placeholders. No markdown, commentary, Scenes, style concepts, or fields outside this contract.`;
}

function timingPrompt(scope: SceneBuilderScope): string {
  const authority = scope.kind === "scene"
    ? `This image is the timing/story authority for existing Scene ${scope.sceneNumber}. Return exactly one Scene. Omit start and end because the application preserves ${scope.start}–${scope.end} seconds.`
    : "This image is the one timing/story authority for the project. Transcribe every explicitly timed Scene in chronological order. Never infer or evenly divide missing timing.";
  return `You perform timing and story OCR on ONE producer-declared storyboard. ${authority}

This phase does not analyze visual style and does not create Shots. A Scene is a named story section, not a panel or camera cut.

Return only one populated JSON object with one top-level key, scenes. Each scene item must contain sceneNumber, start, end, title, description, camera, mood, color, and confidence. For the single-Scene case omit start/end. Preserve visible clock text exactly. description includes only visible story, action, subject, and setting facts. Use an empty string only for optional camera, mood, or color when unreadable. No markdown, commentary, art direction, style concepts, or extra fields.`;
}

function imageContent(full: { bytes: Buffer }, label: string): Array<Record<string, unknown>> {
  return [
    { type: "text", text: `${label} full image.` },
    { type: "image_url", image_url: { url: `data:image/png;base64,${full.bytes.toString("base64")}` } },
    { type: "text", text: "Return only the requested JSON object." },
  ];
}

/** Phase 1: inspect one source and bind its visual evidence before pack synthesis. */
export async function inspectSceneBuilderSourceArt(
  source: SceneBuilderReferenceVisionInput,
  options: { signal?: AbortSignal } = {},
): Promise<{ raw: string; inspection: SceneBuilderInspection }> {
  const full = await inspectionCopy(source.bytes);
  if (options.signal?.aborted) {
    throw new SceneBuilderVisionError("cancelled", "Reference Pack analysis was cancelled.");
  }
  const raw = await localVisionCompletion({
    system: sourceArtPrompt(source),
    // One bounded full image preserves the board while respecting the local
    // model's minimum visual-token cost and three-minute phase budget.
    content: imageContent(full, "Planning source"),
    maxTokens: 1_600,
    emptyMessage: "The vision model returned no source art analysis.",
    timeoutMessage: `Art analysis for ${source.originalName} did not finish within three minutes.`,
    signal: options.signal,
  });
  return { raw, inspection: full.facts };
}

/** Phase 2: read Scenes only from the single producer-declared timing authority. */
export async function inspectSceneBuilderTimingSource(
  source: SceneBuilderReferenceVisionInput,
  scope: SceneBuilderScope,
  options: { signal?: AbortSignal } = {},
): Promise<{ raw: string; inspection: SceneBuilderInspection }> {
  const full = await inspectionCopy(source.bytes);
  if (options.signal?.aborted) {
    throw new SceneBuilderVisionError("cancelled", "Reference Pack analysis was cancelled.");
  }
  const raw = await localVisionCompletion({
    system: timingPrompt(scope),
    content: imageContent(full, "Timing authority"),
    maxTokens: 5_500,
    emptyMessage: "The vision model returned no storyboard timing analysis.",
    timeoutMessage: `Timing analysis for ${source.originalName} did not finish within three minutes.`,
    signal: options.signal,
  });
  return { raw, inspection: full.facts };
}

async function localTextCompletion(
  system: string,
  user: string,
  options: {
    maxTokens?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    emptyMessage?: string;
    timeoutMessage?: string;
    cancelledMessage?: string;
  } = {},
): Promise<string> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  try {
    const health = await fetch(`${VLM_URL}/health`, { signal: AbortSignal.timeout(1500) });
    if (!health.ok) throw new SceneBuilderVisionError("unavailable", "The local vision model is offline.");
    assertSceneBuilderVlmHostMemory();
    const response = await fetch(`${VLM_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: 0,
        max_tokens: options.maxTokens ?? 8_000,
      }),
      signal,
    });
    if (!response.ok) {
      throw new SceneBuilderVisionError("http-error", `The vision model returned HTTP ${response.status}.`);
    }
    const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = body.choices?.[0]?.message?.content?.trim() ?? "";
    if (!raw) throw new SceneBuilderVisionError("invalid-response", options.emptyMessage ?? "The vision model returned no Shot plan.");
    return raw;
  } catch (error) {
    if (error instanceof SceneBuilderVisionError) throw error;
    if (options.signal?.aborted) {
      throw new SceneBuilderVisionError("cancelled", options.cancelledMessage ?? "The local VLM request was cancelled.");
    }
    if (timeout.aborted) throw new SceneBuilderVisionError("timeout", options.timeoutMessage ?? "The local VLM request did not finish before its timeout.");
    throw new SceneBuilderVisionError("unavailable", "The local vision model is unavailable. Start the CPU VLM, then retry planning.");
  }
}

/** Phase 3: synthesize normalized source analyses without another image/OCR task. */
export async function synthesizeSceneBuilderArtDirection(input: {
  sourceAnalyses: SceneBuilderSourceArtAnalysis[];
  signal?: AbortSignal;
}): Promise<string> {
  const system = `You are a professional art director consolidating already-normalized visual evidence. You have no image access in this phase. Do not invent Scenes, Shots, timing, characters, objects, or locations that are absent from the supplied analyses.

Authority rules:
- visual-style-reference and series-style-bible sources own global rendering grammar
- project-storyboard and scene-board sources own story/timing elsewhere and may support style only where their visual evidence agrees with the style authorities
- other-planning-evidence is supporting evidence only
- resolve conflicts by authority and repeated evidence; do not average incompatible media, palettes, materials, lighting, or composition into a generic hybrid
- keep story subjects and one-off depicted objects out of the global style contract

Return only one populated JSON object with these keys:
- concept: a concise overall visual premise
- artDirection: consolidated renderingMedium, palette array, lighting, composition, scale, materials array, characterLanguage, environmentLanguage, motionLanguage, motifs array, temporalEvolution, and exclusions array
- styleConcepts: 3 through 6 concepts

Each style concept requires id, title, description, palette, lighting, composition, materials, motifs, characterTreatment, environmentTreatment, variationFromFaithful, and styleContract. The first concept is a strict faithful synthesis of the highest-authority repeated visual grammar. Each later concept varies only one or two observed axes while preserving the same rendering medium, line/edge construction, material behavior, palette hierarchy, contrast, and visual density; it may not introduce a new medium or unrelated aesthetic. Every styleContract must be positive, subject-neutral, renderable visual language that starts with those invariant construction traits before composition or motifs. It must not contain source names, labels, captions, typography, logos, watermark language, narrative actions, or negative phrases such as no, without, avoid, or exclude. Populate all required values; never return an empty template. No markdown, evidence rewrites, Scenes, timing, or extra fields.`;
  const user = JSON.stringify({
    normalizedSourceAnalyses: input.sourceAnalyses.map((analysis) => ({
      sourceIndex: analysis.sourceIndex,
      declaredRole: analysis.source.declaredRole,
      suggestedRole: analysis.source.suggestedRole,
      summary: analysis.source.summary,
      confidence: analysis.source.confidence,
      artDirection: analysis.artDirection,
    })),
  });
  return localTextCompletion(system, user, {
    maxTokens: 4_800,
    timeoutMs: ART_DIRECTION_SYNTHESIS_TIMEOUT_MS,
    signal: input.signal,
    emptyMessage: "The text synthesizer returned no art-direction concepts.",
    timeoutMessage: "Art-direction synthesis did not finish within six minutes.",
  });
}

/** Plan semantics one Scene at a time while server-owned slots keep exact timing. */
export async function planSceneBuilderShotSemantics(input: {
  scenes: SceneBuilderStudioSceneV1[];
  slots: SceneBuilderShotSlot[];
  style: SceneBuilderStyleConceptV1;
  signal?: AbortSignal;
  onProgress?: (progress: {
    phase: "planning-scene" | "scene-completed";
    scene: SceneBuilderStudioSceneV1;
    completedScenes: number;
    totalScenes: number;
    plannedShots: number;
  }) => void | Promise<void>;
}): Promise<string> {
  const allShots: unknown[] = [];
  const plannedScenes = input.scenes
    .map((scene) => ({ scene, slots: input.slots.filter((slot) => slot.sceneId === scene.id) }))
    .filter(({ slots }) => slots.length > 0);
  for (const [index, { scene, slots }] of plannedScenes.entries()) {
    await input.onProgress?.({
      phase: "planning-scene",
      scene,
      completedScenes: index,
      totalScenes: plannedScenes.length,
      plannedShots: allShots.length,
    });
    const slotGroups = chunkShotSlots(slots, SHOT_PLANNING_SLOT_BATCH_SIZE);
    for (const [groupIndex, slotGroup] of slotGroups.entries()) {
      const system = `You are planning one bounded group of cinematic Shots inside one approved Scene. The application owns every slot id and exact time; do not add, remove, reorder, merge, or retime slots. Return exactly ${slotGroup.length} Shot${slotGroup.length === 1 ? "" : "s"}, one for each exactSlots entry, using each slotId exactly once. Each slot is one sovereign LTX take with one continuous camera setup, not a miniature edit. Progress from establishment through development to transition/payoff across the full Scene while respecting this bounded group.

Production continuity is mandatory:
- transitionIntent declares the editorial boundary before this Shot: "scene-start" for the first Shot in a Scene, "direct-continuation" when the opening frame must inherit the previous visible result, "match-cut" when motif/color/composition carries across but framing may change, or "hard-cut" when the story continues after an intentional cut/reset.
- continuityIn states what the Shot inherits from the prior Shot or Scene opening. For the first Shot in a Scene, inherit the Scene premise; for every later Shot, inherit the previous Shot's continuityOut/endState.
- openingState states only the exact visible first frame that should be rendered as the keyframe. It must make the inherited continuity visible without describing motion.
- endState states the exact visible final composition reached by the end of this take.
- continuityOut states what the next Shot must inherit. It must be a direct consequence of this Shot's endState, not a fresh unrelated setup.
- If a prior shot collapses, darkens, forms a line, opens a doorway, changes distance, or creates/removes a subject/object, the next Shot must explicitly start from that result.
- Do not force every boundary to be continuous: movie/music-video cuts are valid, but they must be declared as match-cut or hard-cut and preserve story logic.

For each slot, separate the two generation stages:
- visual: a detailed opening-frame still composition. Declare subjects, spatial relationships, framing, visible materials, lighting, and the exact initial state. Do not describe change over time here.
- motionBeats: an array with one to three non-empty strings. Each string is one ordered, concrete visible change inside the continuous take. These are microbeats, never cuts or new camera setups.
- camera: one complete sentence stating how the camera moves and what view that movement produces, or exactly "Handheld camera, small constant drift, never leaving the subject." when the camera should stay on the subject. Do NOT write that the camera is static, still, locked off or holds its framing: measured across twenty-two clips, that wording holds five times in twelve and otherwise drifts up to 50% in either direction, while the handheld sentence measured 0.97x.
- endState: the exact visible final composition reached by the end of the take.
- audio: the intended audible event, or exactly "silence".
- atmosphere: one complete sentence describing a visible temporal environmental change, or exactly "source-owned" when the opening frame should remain authoritative.

Action is a short editorial summary for human review. Mood remains planning metadata. The server compiles openingState + visual into the keyframe prompt and motionBeats/camera/endState/audio/atmosphere into a separate LTX motion prompt. Do not repeat the approved style contract in motion fields. Do not include labels, captions, typography, logos, exclusions, negative "no ..." phrases, model settings, generation commands, cuts, montages, angle changes, or timecodes.

Return ONLY JSON:
{"shots":[{"slotId":"","label":"","purpose":"establish|develop|reveal|reaction|transition|payoff","transitionIntent":"scene-start|direct-continuation|match-cut|hard-cut","continuityIn":"","openingState":"","visual":"","action":"","motionBeats":[""],"framing":"","camera":"","mood":"","endState":"","continuityOut":"","audio":"silence","atmosphere":"source-owned","featuresCharacter":false}]}`;
      const plannedShotsInScene = allShots.filter((shot) =>
        shot && typeof shot === "object" && !Array.isArray(shot) && slotGroup.some((slot) => slot.sceneId === scene.id) && slots.some((slot) => slot.id === (shot as Record<string, unknown>).slotId),
      );
      const user = JSON.stringify({
        scene: {
          id: scene.id,
          sceneNumber: scene.sceneNumber,
          title: scene.title,
          description: scene.description,
          planningCamera: scene.camera,
          planningMood: scene.mood,
          color: scene.color,
        },
        approvedStyle: {
          title: input.style.title,
          description: input.style.description,
          styleContract: input.style.styleContract,
        },
        slotGroup: {
          index: groupIndex + 1,
          total: slotGroups.length,
          expectedShotCount: slotGroup.length,
        },
        fullSceneSlots: slots,
        alreadyPlannedShotsInThisScene: plannedShotsInScene,
        exactSlots: slotGroup,
      });
      const raw = await localTextCompletion(system, user, {
        timeoutMs: SHOT_PLANNING_SCENE_TIMEOUT_MS,
        signal: input.signal,
        timeoutMessage: `Shot planning for Scene ${scene.sceneNumber}, group ${groupIndex + 1} did not checkpoint within ten minutes.`,
        cancelledMessage: "Scene Builder Shot planning was cancelled.",
      });
      const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
      const candidate = fenced ?? raw.match(/\{[\s\S]*\}/)?.[0] ?? "";
      let parsed: unknown;
      try {
        parsed = JSON.parse(candidate) as unknown;
      } catch {
        throw new SceneBuilderVisionError("invalid-response", `The Shot planner returned malformed JSON for Scene ${scene.sceneNumber}, group ${groupIndex + 1}.`);
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray((parsed as Record<string, unknown>).shots)) {
        throw new SceneBuilderVisionError("invalid-response", `The Shot planner returned no Shots for Scene ${scene.sceneNumber}, group ${groupIndex + 1}.`);
      }
      const shots = (parsed as Record<string, unknown>).shots as unknown[];
      if (shots.length !== slotGroup.length) {
        throw new SceneBuilderVisionError("invalid-response", `The Shot planner returned ${shots.length} Shot${shots.length === 1 ? "" : "s"} for Scene ${scene.sceneNumber}, group ${groupIndex + 1}; expected ${slotGroup.length}.`);
      }
      allShots.push(...shots);
      await input.onProgress?.({
        phase: "planning-scene",
        scene,
        completedScenes: index,
        totalScenes: plannedScenes.length,
        plannedShots: allShots.length,
      });
    }
    await input.onProgress?.({
      phase: "scene-completed",
      scene,
      completedScenes: index + 1,
      totalScenes: plannedScenes.length,
      plannedShots: allShots.length,
    });
  }
  return JSON.stringify({ shots: allShots });
}
