/**
 * Poseable 2D skeleton ("wireframe") for deliberate pose control. The user
 * positions a mannequin, its render guides character view generation, and the
 * SAME normalized joints persist on the character record — so multi-view refs
 * share an exact pose instead of whatever the sampler improvises.
 *
 * Pure + client-safe (no canvas here — drawing lives in components/pose-editor).
 *
 * Coordinate convention: joints live in a normalized SQUARE [0,1]² (y down).
 * Renderers map it with uniform scale = image height, x centered — so forward
 * kinematics preserves bone lengths in this space AND on screen regardless of
 * the target aspect. Presets are authored as bone ANGLES and compiled through
 * FK at module load, which makes the fixed-bone-length invariant true by
 * construction (the tests verify it anyway).
 */
import type { CharacterPose, CharacterView, PoseJointMap } from "./types";

// ── Skeleton model ────────────────────────────────────────────────────────────

export const POSE_JOINTS = [
  "head",
  "neck",
  "lShoulder",
  "rShoulder",
  "lElbow",
  "rElbow",
  "lWrist",
  "rWrist",
  "hips",
  "lHip",
  "rHip",
  "lKnee",
  "rKnee",
  "lAnkle",
  "rAnkle",
] as const;

export type PoseJointId = (typeof POSE_JOINTS)[number];

/** Normalized joint positions, y down. `l*` = viewer-left in the front view. */
export type Pose = Record<PoseJointId, [number, number]>;

export interface PoseBone {
  parent: PoseJointId;
  child: PoseJointId;
  /** Fixed length in normalized square units — drags rotate, never stretch. */
  length: number;
}

/**
 * Bone graph in FK order (every parent appears as a child before its children,
 * rooted at `hips`). Lengths are rough adult proportions sized so a standing
 * figure fills ~80% of frame height with headroom for raised arms.
 */
export const POSE_BONES: PoseBone[] = [
  { parent: "hips", child: "neck", length: 0.255 },
  { parent: "neck", child: "head", length: 0.085 },
  { parent: "neck", child: "lShoulder", length: 0.078 },
  { parent: "neck", child: "rShoulder", length: 0.078 },
  { parent: "lShoulder", child: "lElbow", length: 0.12 },
  { parent: "lElbow", child: "lWrist", length: 0.11 },
  { parent: "rShoulder", child: "rElbow", length: 0.12 },
  { parent: "rElbow", child: "rWrist", length: 0.11 },
  { parent: "hips", child: "lHip", length: 0.055 },
  { parent: "hips", child: "rHip", length: 0.055 },
  { parent: "lHip", child: "lKnee", length: 0.19 },
  { parent: "lKnee", child: "lAnkle", length: 0.185 },
  { parent: "rHip", child: "rKnee", length: 0.19 },
  { parent: "rKnee", child: "rAnkle", length: 0.185 },
];

/** The root joint — dragging it translates the whole figure. */
export const POSE_ROOT: PoseJointId = "hips";

const PARENT_OF: Partial<Record<PoseJointId, PoseJointId>> = {};
for (const b of POSE_BONES) PARENT_OF[b.child] = b.parent;

/** Every joint in the subtree rooted at `joint` (excluding the joint itself). */
export function poseDescendants(joint: PoseJointId): PoseJointId[] {
  const out: PoseJointId[] = [];
  const walk = (j: PoseJointId) => {
    for (const b of POSE_BONES) {
      if (b.parent !== j) continue;
      out.push(b.child);
      walk(b.child);
    }
  };
  walk(joint);
  return out;
}

export function clonePose(pose: Pose): Pose {
  const out = {} as Pose;
  for (const j of POSE_JOINTS) out[j] = [pose[j][0], pose[j][1]];
  return out;
}

// ── Forward kinematics ────────────────────────────────────────────────────────

/**
 * Bone angles in degrees, keyed by the bone's CHILD joint: 0 = straight down
 * (+y), 90 = viewer-right (+x), 180 = up, -90 = viewer-left. Presets are
 * authored in this space and compiled to coordinates.
 */
type BoneAngles = Partial<Record<PoseJointId, number>>;

function dir(deg: number): [number, number] {
  const r = (deg * Math.PI) / 180;
  return [Math.sin(r), Math.cos(r)];
}

/** Compile a hips position + per-child-joint bone angles into joint coords. */
function buildPose(hips: [number, number], angles: BoneAngles): Pose {
  const pose = { hips: [hips[0], hips[1]] } as Pose;
  for (const b of POSE_BONES) {
    const [px, py] = pose[b.parent];
    const [dx, dy] = dir(angles[b.child] ?? 0);
    pose[b.child] = [px + dx * b.length, py + dy * b.length];
  }
  return pose;
}

/**
 * Move one joint of a pose (the drag primitive). Root drag translates the whole
 * figure rigidly; any other joint rotates its bone around the parent — and its
 * whole subtree with it — so bone lengths never change. Returns a new pose.
 */
export function movePoseJoint(
  pose: Pose,
  joint: PoseJointId,
  target: [number, number],
): Pose {
  const next = clonePose(pose);
  if (joint === POSE_ROOT) {
    // Clamp the translation (not the joints) so the figure stays rigid AND
    // roughly in frame: the root itself must remain inside [0,1].
    const dx = Math.min(1, Math.max(0, target[0])) - pose[POSE_ROOT][0];
    const dy = Math.min(1, Math.max(0, target[1])) - pose[POSE_ROOT][1];
    for (const j of POSE_JOINTS) {
      next[j] = [pose[j][0] + dx, pose[j][1] + dy];
    }
    return next;
  }
  const parent = PARENT_OF[joint];
  if (!parent) return next;
  const [px, py] = pose[parent];
  const old: [number, number] = [pose[joint][0] - px, pose[joint][1] - py];
  const want: [number, number] = [target[0] - px, target[1] - py];
  // Degenerate drag (pointer on the parent): no defined angle, keep the pose.
  if (Math.hypot(want[0], want[1]) < 1e-4) return next;
  const delta = Math.atan2(want[1], want[0]) - Math.atan2(old[1], old[0]);
  const cos = Math.cos(delta);
  const sin = Math.sin(delta);
  for (const j of [joint, ...poseDescendants(joint)]) {
    const rx = pose[j][0] - px;
    const ry = pose[j][1] - py;
    next[j] = [px + rx * cos - ry * sin, py + rx * sin + ry * cos];
  }
  return next;
}

// ── Presets ───────────────────────────────────────────────────────────────────

export type PosePresetId =
  | "t-pose"
  | "a-pose"
  | "singing-mic"
  | "dance-arms-up"
  | "dance-lunge"
  | "sitting"
  | "walking"
  | "arms-crossed"
  | "hero-stance";

export interface PosePreset {
  id: PosePresetId;
  label: string;
  /**
   * Qwen-friendly text description of the pose. Grounded/identity renders
   * (Qwen-Image-Edit) FOLLOW a described pose but IGNORE a pose figure fed as a
   * second image (measured 2026-07-09), so on that path the pose is driven by this
   * text. `poseToText` maps a custom-dragged pose to its nearest preset's wording.
   */
  prompt: string;
  /** Front-view joints (use adaptPoseToView for the other angles). */
  pose: Pose;
}

/** Neutral standing trunk shared by most presets (arms/legs vary per pose). */
const STAND: BoneAngles = {
  neck: 180,
  head: 180,
  lShoulder: -83,
  rShoulder: 83,
  lHip: -35,
  rHip: 35,
  lKnee: -2,
  rKnee: 2,
  lAnkle: 0,
  rAnkle: 0,
};

const HIPS_STAND: [number, number] = [0.5, 0.545];

/** Authored as angles, compiled to coordinates once at module load. */
export const POSE_PRESETS: PosePreset[] = [
  {
    id: "t-pose",
    label: "T-pose",
    prompt:
      "standing straight in a symmetric T-pose, both arms extended fully straight out horizontally to the sides at shoulder height, feet together, facing forward",
    pose: buildPose(HIPS_STAND, {
      ...STAND,
      lElbow: -90, lWrist: -90, rElbow: 90, rWrist: 90,
    }),
  },
  {
    id: "a-pose",
    label: "A-pose",
    prompt:
      "standing naturally in a relaxed A-pose, both arms angled slightly out and down away from the body, hands open, feet shoulder-width apart",
    pose: buildPose(HIPS_STAND, {
      ...STAND,
      lElbow: -20, lWrist: -15, rElbow: 20, rWrist: 15,
    }),
  },
  {
    id: "singing-mic",
    label: "Singing at mic",
    prompt:
      "singing into a handheld microphone held up close to the mouth with one hand, the other arm loose at the side, weight on one leg",
    // Right arm raised, wrist tucked in by the mouth (holding the mic);
    // left arm loose, slight stance.
    pose: buildPose(HIPS_STAND, {
      ...STAND,
      head: 176, neck: 178,
      rElbow: 135, rWrist: -83,
      lElbow: -25, lWrist: -10,
      lKnee: -4, rKnee: 4,
    }),
  },
  {
    id: "dance-arms-up",
    label: "Dance · arms up",
    prompt:
      "dancing energetically with both arms raised high overhead, body caught mid-motion, weight shifted, dynamic and lively",
    pose: buildPose([0.5, 0.56], {
      ...STAND,
      lElbow: -160, lWrist: -170, rElbow: 160, rWrist: 170,
      lHip: -40, rHip: 40, lKnee: -12, rKnee: 12, lAnkle: -5, rAnkle: 5,
    }),
  },
  {
    id: "dance-lunge",
    label: "Dance · lunge",
    prompt:
      "dancing in a dynamic side lunge, weight low over one bent leg with the other leg extended out to the side, both arms thrown wide, mid-motion",
    // Weight over the bent right leg, left leg extended out; arms thrown wide.
    pose: buildPose([0.53, 0.585], {
      ...STAND,
      neck: 174, head: 172,
      lElbow: -125, lWrist: -100, rElbow: 40, rWrist: 65,
      lHip: -55, rHip: 30,
      lKnee: -45, lAnkle: -55,
      rKnee: 20, rAnkle: -12,
    }),
  },
  {
    id: "sitting",
    label: "Sitting",
    prompt:
      "sitting down facing the camera, knees apart, hands resting toward the knees, relaxed",
    // Front-facing seat: hips low, knees splayed out, hands resting toward them.
    pose: buildPose([0.5, 0.63], {
      ...STAND,
      neck: 177, head: 177,
      lElbow: -30, lWrist: -50, rElbow: 30, rWrist: 50,
      lHip: -55, rHip: 55,
      lKnee: -45, lAnkle: -6, rKnee: 45, rAnkle: 6,
    }),
  },
  {
    id: "walking",
    label: "Walking",
    prompt:
      "walking toward the camera mid-stride, one foot forward, natural opposite arm swing, in motion",
    // Mid-stride toward camera: opposite arm/leg swing, one heel kicking back.
    pose: buildPose([0.5, 0.55], {
      ...STAND,
      lElbow: -8, lWrist: -35, rElbow: 28, rWrist: 8,
      lKnee: -14, lAnkle: 12, rKnee: 16, rAnkle: 2,
    }),
  },
  {
    id: "arms-crossed",
    label: "Arms crossed",
    prompt:
      "standing with both arms crossed over the chest, confident and composed, facing forward",
    pose: buildPose(HIPS_STAND, {
      ...STAND,
      lElbow: -35, lWrist: 80, rElbow: 35, rWrist: -80,
    }),
  },
  {
    id: "hero-stance",
    label: "Hero stance",
    prompt:
      "standing in a confident hero stance, feet planted wide apart, both fists on the hips, chin up",
    // Wide legs, fists planted on the hips, chin up.
    pose: buildPose([0.5, 0.535], {
      ...STAND,
      lElbow: -45, lWrist: 55, rElbow: 45, rWrist: -55,
      lHip: -48, rHip: 48, lKnee: -14, rKnee: 14, lAnkle: -4, rAnkle: 4,
    }),
  },
];

export const DEFAULT_POSE_PRESET: PosePresetId = "a-pose";

export function getPosePreset(id: PosePresetId): PosePreset {
  return POSE_PRESETS.find((p) => p.id === id) ?? POSE_PRESETS[1];
}

/** Sum of squared joint distances between two front-space poses (lower = closer). */
function poseDistance(a: PoseJointMap, b: Pose): number {
  let d = 0;
  for (const j of POSE_JOINTS) {
    const pa = a[j];
    const pb = b[j];
    if (!pa || !pb) continue;
    d += (pa[0] - pb[0]) ** 2 + (pa[1] - pb[1]) ** 2;
  }
  return d;
}

/**
 * The text description for a pose — its NEAREST preset's wording. Grounded/identity
 * renders (Qwen-Image-Edit) follow a DESCRIBED pose but ignore a pose figure fed as
 * an image, so a posed grounded character is driven by this text. An unedited preset
 * matches itself exactly; a custom-dragged pose maps to the closest preset.
 */
export function poseToText(pose: PoseJointMap): string {
  let best = POSE_PRESETS[0];
  let bestD = Infinity;
  for (const p of POSE_PRESETS) {
    const d = poseDistance(pose, p.pose);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best.prompt;
}

// ── View adaptation ───────────────────────────────────────────────────────────

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Adapt a FRONT-view pose to another reference angle:
 * - side: x collapses toward the spine line (a profile silhouette), arms keep
 *   a little offset so they still read, head nudges toward the facing side.
 * - back: mirrored around the hips (the figure faces away, so left/right swap).
 * - headshot: shoulders-up crop — scaled up around the neck so the head fills
 *   the frame; below-frame joints clamp to the bottom edge (not drawn there).
 * Output is always clamped to [0,1] so adapted poses stay valid/persistable.
 */
export function adaptPoseToView(pose: Pose, view: CharacterView): Pose {
  const out = clonePose(pose);
  if (view === "front") return out;
  if (view === "back") {
    const cx = pose.hips[0];
    for (const j of POSE_JOINTS) out[j] = [clamp01(2 * cx - pose[j][0]), pose[j][1]];
    return out;
  }
  if (view === "side") {
    const cx = pose.hips[0];
    const ARM: Set<PoseJointId> = new Set(["lShoulder", "rShoulder", "lElbow", "rElbow", "lWrist", "rWrist"]);
    for (const j of POSE_JOINTS) {
      // Arms keep more offset than trunk/legs so the silhouette isn't a stick.
      const k = ARM.has(j) ? 0.45 : 0.25;
      const facing = j === "head" ? 0.035 : 0; // profile: head leads the body line
      out[j] = [clamp01(cx + (pose[j][0] - cx) * k + facing), pose[j][1]];
    }
    return out;
  }
  // headshot: scale ×3.2 around the neck, then place the neck low in frame so
  // head + shoulders fill it. Everything below just pins to the bottom edge.
  const scale = 3.2;
  const [nx, ny] = pose.neck;
  const anchor: [number, number] = [0.5, 0.68];
  for (const j of POSE_JOINTS) {
    out[j] = [
      clamp01(anchor[0] + (pose[j][0] - nx) * scale),
      clamp01(anchor[1] + (pose[j][1] - ny) * scale),
    ];
  }
  return out;
}

/** Bones that make sense to DRAW for a view (headshot crops to shoulders-up). */
export function bonesForView(view: CharacterView): PoseBone[] {
  if (view !== "headshot") return POSE_BONES;
  const keep = new Set<PoseJointId>(["head", "neck", "lShoulder", "rShoulder", "lElbow", "rElbow"]);
  return POSE_BONES.filter((b) => keep.has(b.child));
}

// ── Persistence / validation ──────────────────────────────────────────────────

/**
 * Drag rotations can swing limb ENDS slightly past the frame even though the
 * pointer stays inside it, so persisted coords get a little slack beyond [0,1].
 */
const COORD_MIN = -0.5;
const COORD_MAX = 1.5;

/** Parse an untrusted value (API body / stored JSON) into a Pose, or null. */
export function decodePose(value: unknown): Pose | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as Record<string, unknown>;
  const out = {} as Pose;
  for (const j of POSE_JOINTS) {
    const v = rec[j];
    if (!Array.isArray(v) || v.length !== 2) return null;
    const x = Number(v[0]);
    const y = Number(v[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < COORD_MIN || x > COORD_MAX || y < COORD_MIN || y > COORD_MAX) return null;
    out[j] = [x, y];
  }
  return out;
}

/** JSON round-trip helpers (poses persist inside the character record). */
export function encodePose(pose: Pose): string {
  return JSON.stringify(pose);
}
export function parsePose(json: string): Pose | null {
  try {
    return decodePose(JSON.parse(json));
  } catch {
    return null;
  }
}

// ── Pose-guidance settings (denoise ↔ strength) ───────────────────────────────

/**
 * Structural guidance runs the mannequin through plain img2img: LOWER denoise
 * keeps more of the mannequin's structure, so "pose strength" is the INVERSE of
 * denoise. Field-tested on Z-Image Turbo: at ≤0.8 the mannequin's APPEARANCE
 * bleeds through (plastic skin, glossy bodysuit, black-void background — the
 * "NPC look"), not just its structure. So guidance mode stays a light
 * compositional hint (0.85–0.96, default 0.9) — hard pose LOCKING is the
 * ControlNet path's job, which separates structure from appearance entirely.
 */
export const POSE_DENOISE_MIN = 0.85;
export const POSE_DENOISE_MAX = 0.96;
export const POSE_DENOISE_DEFAULT = 0.9;

export function clampPoseDenoise(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return POSE_DENOISE_DEFAULT;
  return Math.min(POSE_DENOISE_MAX, Math.max(POSE_DENOISE_MIN, value));
}

/**
 * Parse an untrusted pose-settings payload (PATCH body) into a CharacterPose,
 * or null when it's malformed. Every view's joints must decode; unknown views
 * are dropped so the stored record can't grow arbitrary keys.
 */
export function decodeCharacterPose(value: unknown): CharacterPose | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as {
    enabled?: unknown;
    samePoseAllViews?: unknown;
    denoise?: unknown;
    views?: unknown;
  };
  if (typeof raw.enabled !== "boolean" || typeof raw.samePoseAllViews !== "boolean") return null;
  if (!raw.views || typeof raw.views !== "object") return null;
  const views: CharacterPose["views"] = {};
  for (const view of ["front", "side", "back", "headshot"] as CharacterView[]) {
    const v = (raw.views as Record<string, unknown>)[view];
    if (v === undefined) continue;
    const pose = decodePose(v);
    if (!pose) return null;
    views[view] = pose;
  }
  return {
    enabled: raw.enabled,
    samePoseAllViews: raw.samePoseAllViews,
    denoise: clampPoseDenoise(typeof raw.denoise === "number" ? raw.denoise : undefined),
    views,
  };
}

/**
 * Resolve the joints to use for one view from a character's persisted pose
 * settings. samePoseAllViews adapts the FRONT pose per view; otherwise each
 * view keeps its own joints. Falls back to the default preset (adapted) so a
 * view always has a valid pose even on old/partial records.
 */
export function poseForView(
  settings:
    | { samePoseAllViews?: boolean; views?: Partial<Record<CharacterView, unknown>> }
    | null
    | undefined,
  view: CharacterView,
): Pose {
  const fallback = () => adaptPoseToView(getPosePreset(DEFAULT_POSE_PRESET).pose, view);
  if (!settings) return fallback();
  if (settings.samePoseAllViews) {
    const front = decodePose(settings.views?.front);
    return front ? adaptPoseToView(front, view) : fallback();
  }
  return decodePose(settings.views?.[view]) ?? fallback();
}
