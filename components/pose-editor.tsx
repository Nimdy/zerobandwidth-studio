"use client";
import { useEffect, useRef, useState } from "react";
import { chipClass, CONTROL_SURFACE, PANEL_2, Toggle } from "@/components/ui/primitives";
import { editCharacter } from "@/lib/api-client";
import { VIEW_DIMS } from "@/lib/projects/character-config";
import {
  DEFAULT_POSE_PRESET,
  POSE_DENOISE_DEFAULT,
  POSE_DENOISE_MAX,
  POSE_DENOISE_MIN,
  POSE_JOINTS,
  POSE_PRESETS,
  adaptPoseToView,
  bonesForView,
  clonePose,
  getPosePreset,
  movePoseJoint,
  poseForView,
  type Pose,
  type PoseJointId,
  type PosePresetId,
} from "@/lib/projects/pose-presets";
import type { Character, CharacterPose, CharacterView } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * Pose wireframe editor: a capsule-limbed mannequin the user drags into a pose
 * (forward kinematics — bones rotate, never stretch), exported as the black/gray
 * reusable planning image. No current Character Studio generation lane consumes
 * this metadata; pure pose math lives in lib/projects/pose-presets.
 */

// Mannequin palettes. "control" (ControlNet input): light figure on black — the
// standard control-image convention; appearance never bleeds because ControlNet
// only reads structure. "guidance" (plain img2img): NEUTRAL mid-gray field with
// a low-contrast figure — a black void + light-gray capsules at img2img denoise
// bleeds into the output as plastic skin on a dark set (the "NPC look").
export type PoseImageStyle = "control" | "guidance";
const PALETTES: Record<PoseImageStyle, { bg: string; limb: string; joint: string }> = {
  control: { bg: "#000000", limb: "#b9b9be", joint: "#87878d" },
  guidance: { bg: "#808080", limb: "#a3a3a8", joint: "#8f8f94" },
};
const HANDLE_COLOR = "#00d5ff";

/** Capsule limbs: joint pair + width (fraction of figure height). */
const LIMBS: { a: PoseJointId; b: PoseJointId; w: number }[] = [
  { a: "hips", b: "neck", w: 0.115 }, // torso slab
  { a: "lHip", b: "rHip", w: 0.085 }, // pelvis
  { a: "lShoulder", b: "rShoulder", w: 0.06 },
  { a: "lShoulder", b: "lElbow", w: 0.048 },
  { a: "lElbow", b: "lWrist", w: 0.042 },
  { a: "rShoulder", b: "rElbow", w: 0.048 },
  { a: "rElbow", b: "rWrist", w: 0.042 },
  { a: "lHip", b: "lKnee", w: 0.066 },
  { a: "lKnee", b: "lAnkle", w: 0.056 },
  { a: "rHip", b: "rKnee", w: 0.066 },
  { a: "rKnee", b: "rAnkle", w: 0.056 },
];

/** Joints a view actually shows (headshot crops to shoulders-up). */
function jointsForView(view: CharacterView): Set<PoseJointId> {
  const set = new Set<PoseJointId>();
  for (const b of bonesForView(view)) {
    set.add(b.parent);
    set.add(b.child);
  }
  return set;
}

/**
 * Normalized pose space is a SQUARE mapped with uniform scale = image height,
 * x centered — so limbs keep their proportions on any target aspect.
 */
function toPx(p: [number, number], w: number, h: number): [number, number] {
  return [w / 2 + (p[0] - 0.5) * h, p[1] * h];
}
function toNorm(px: number, py: number, w: number, h: number): [number, number] {
  return [0.5 + (px - w / 2) / h, py / h];
}

/** Paint the mannequin (no editor chrome — this is what gets exported). */
function drawMannequin(
  ctx: CanvasRenderingContext2D,
  pose: Pose,
  w: number,
  h: number,
  view: CharacterView,
  style: PoseImageStyle = "control",
) {
  const palette = PALETTES[style];
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, w, h);
  const shown = jointsForView(view);
  // Bone lengths are drag-invariant, so the neck→head distance measures how
  // much a view adaptation scaled the figure (headshot ×3.2) — limb widths and
  // the head follow it to stay proportional.
  const headLen = Math.hypot(pose.head[0] - pose.neck[0], pose.head[1] - pose.neck[1]);
  const k = Math.max(0.2, headLen / 0.085);
  ctx.strokeStyle = palette.limb;
  ctx.lineCap = "round";
  for (const limb of LIMBS) {
    if (!shown.has(limb.a) || !shown.has(limb.b)) continue;
    const [ax, ay] = toPx(pose[limb.a], w, h);
    const [bx, by] = toPx(pose[limb.b], w, h);
    ctx.lineWidth = limb.w * k * h;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }
  // Neck + head ellipse, oriented along the neck→head bone.
  const [nx, ny] = toPx(pose.neck, w, h);
  const [hx, hy] = toPx(pose.head, w, h);
  ctx.lineWidth = 0.034 * k * h;
  ctx.beginPath();
  ctx.moveTo(nx, ny);
  ctx.lineTo((nx + hx) / 2, (ny + hy) / 2);
  ctx.stroke();
  const angle = Math.atan2(hx - nx, -(hy - ny)); // 0 = upright
  ctx.fillStyle = palette.limb;
  ctx.beginPath();
  ctx.ellipse(
    hx + (hx - nx) * 0.3,
    hy + (hy - ny) * 0.3,
    headLen * 0.55 * h,
    headLen * 0.74 * h,
    angle,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  // Subtle joint dots — they help the model find articulation points.
  ctx.fillStyle = palette.joint;
  for (const j of POSE_JOINTS) {
    if (!shown.has(j) || j === "head") continue;
    const [x, y] = toPx(pose[j], w, h);
    ctx.beginPath();
    ctx.arc(x, y, 0.011 * k * h, 0, Math.PI * 2);
    ctx.fill();
  }
}

const HIT_RADIUS = 16; // px — generous for touch

/**
 * One view's pose canvas: drag joints (FK — a joint rotates its subtree around
 * its parent; the hips translate the figure), preset chips, undo, reset.
 */
export function PoseEditor({
  pose,
  view,
  onChange,
  onCommit,
  readOnly = false,
  width = 216,
}: {
  pose: Pose;
  view: CharacterView;
  /** Live updates during a drag (local state). */
  onChange: (pose: Pose) => void;
  /** Settled updates (drag end / preset / undo) — the persist point. */
  onCommit: (pose: Pose) => void;
  readOnly?: boolean;
  width?: number;
}) {
  const dims = VIEW_DIMS[view];
  const height = Math.round((width * dims.height) / dims.width);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragging = useRef<PoseJointId | null>(null);
  const undoStack = useRef<Pose[]>([]);
  const poseRef = useRef(pose);
  poseRef.current = pose;
  const [hover, setHover] = useState<PoseJointId | null>(null);
  const [preset, setPreset] = useState<PosePresetId>(DEFAULT_POSE_PRESET);
  const [canUndo, setCanUndo] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    drawMannequin(ctx, pose, width, height, view);
    if (readOnly) return;
    // Editor chrome: drag handles on top of the exported look.
    const shown = jointsForView(view);
    for (const j of POSE_JOINTS) {
      if (!shown.has(j)) continue;
      const [x, y] = toPx(pose[j], width, height);
      const active = j === (dragging.current ?? hover);
      ctx.beginPath();
      ctx.arc(x, y, active ? 6 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = active ? HANDLE_COLOR : "rgba(0,213,255,0.55)";
      ctx.fill();
      if (j === "hips") {
        // Ring the root so "this one moves the whole figure" is discoverable.
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(0,213,255,0.5)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }, [pose, view, hover, readOnly, width, height]);

  function hitTest(clientX: number, clientY: number): PoseJointId | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * width;
    const py = ((clientY - rect.top) / rect.height) * height;
    const shown = jointsForView(view);
    let best: PoseJointId | null = null;
    let bestD = HIT_RADIUS;
    for (const j of POSE_JOINTS) {
      if (!shown.has(j)) continue;
      const [x, y] = toPx(poseRef.current[j], width, height);
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    return best;
  }

  function pointerNorm(clientX: number, clientY: number): [number, number] {
    const rect = canvasRef.current!.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * width;
    const py = ((clientY - rect.top) / rect.height) * height;
    return toNorm(px, py, width, height);
  }

  function pushUndo() {
    undoStack.current = [...undoStack.current.slice(-19), clonePose(poseRef.current)];
    setCanUndo(true);
  }

  function undo() {
    const prev = undoStack.current.pop();
    setCanUndo(undoStack.current.length > 0);
    if (!prev) return;
    onChange(prev);
    onCommit(prev);
  }

  function applyPreset(id: PosePresetId) {
    pushUndo();
    setPreset(id);
    const next = adaptPoseToView(getPosePreset(id).pose, view);
    onChange(next);
    onCommit(next);
  }

  return (
    <div className="space-y-1.5">
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        className={`touch-none rounded-lg border border-line ${readOnly ? "opacity-80" : "cursor-grab"}`}
        style={{ width, height, background: "#000" }}
        onPointerDown={(e) => {
          if (readOnly) return;
          const j = hitTest(e.clientX, e.clientY);
          if (!j) return;
          pushUndo();
          dragging.current = j;
          setHover(j);
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (readOnly) return;
          if (dragging.current) {
            onChange(movePoseJoint(poseRef.current, dragging.current, pointerNorm(e.clientX, e.clientY)));
          } else {
            setHover(hitTest(e.clientX, e.clientY));
          }
        }}
        onPointerUp={() => {
          if (!dragging.current) return;
          dragging.current = null;
          onCommit(poseRef.current);
        }}
        onPointerCancel={() => {
          if (!dragging.current) return;
          dragging.current = null;
          onCommit(poseRef.current);
        }}
        onPointerLeave={() => {
          if (dragging.current) {
            dragging.current = null;
            onCommit(poseRef.current);
          }
          setHover(null);
        }}
      />
      {!readOnly && (
        <>
          <div className="flex flex-wrap gap-1">
            {POSE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                aria-pressed={preset === p.id}
                className={chipClass(preset === p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-meta text-muted">
            <button
              type="button"
              onClick={undo}
              disabled={!canUndo}
              className={cn(CONTROL_SURFACE, "focusable px-2.5 py-1 hover:border-accent hover:text-fg disabled:opacity-40")}
            >
              ↩ Undo
            </button>
            <button
              type="button"
              onClick={() => applyPreset(preset)}
              className={cn(CONTROL_SURFACE, "focusable px-2.5 py-1 hover:border-accent hover:text-fg")}
            >
              ⟲ Reset to preset
            </button>
            <span className="ml-auto text-2xs text-muted/80">drag joints · hips move all</span>
          </div>
        </>
      )}
    </div>
  );
}

// ── Studio panel ──────────────────────────────────────────────────────────────

const VIEW_TABS: CharacterView[] = ["front", "side", "back", "headshot"];
const TAB_LABEL: Record<CharacterView, string> = {
  front: "Front",
  body: "Full Body",
  side: "Side",
  back: "Back",
  headshot: "Headshot",
};

/** First-open defaults: A-pose, front drives every view, medium-strong pose. */
function defaultCharacterPose(): CharacterPose {
  return {
    enabled: true,
    samePoseAllViews: true,
    denoise: POSE_DENOISE_DEFAULT,
    views: { front: clonePose(getPosePreset(DEFAULT_POSE_PRESET).pose) },
  };
}

/**
 * Collapsible "🦴 Pose" panel for a character card: per-view pose editors, a
 * same-pose-all-views toggle, and a planned strength slider. Edits persist onto
 * the character record as planning metadata; they do not prove that a future
 * Recipe will reproduce the blocking.
 */
export function CharacterPosePanel({
  character,
  onChange,
  disabled,
  generationEnabled = false,
}: {
  character: Character;
  onChange: (c: Character) => void;
  disabled?: boolean;
  generationEnabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pose, setPose] = useState<CharacterPose>(() => character.pose ?? defaultCharacterPose());
  const [view, setView] = useState<CharacterView>("front");
  const [error, setError] = useState<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poseState = useRef(pose);
  poseState.current = pose;

  // Flush any pending save on unmount so a quick collapse doesn't drop edits.
  useEffect(
    () => () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        void persist(poseState.current);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  async function persist(next: CharacterPose) {
    saveTimer.current = null;
    try {
      onChange(await editCharacter(character.id, { pose: next }));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save pose.");
    }
  }

  /** defer=true batches rapid changes (slider); otherwise save at once. */
  function update(next: CharacterPose, defer = false) {
    setPose(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (defer) {
      saveTimer.current = setTimeout(() => void persist(next), 500);
    } else {
      void persist(next);
    }
  }

  // The joints shown for the active tab (same-pose mode adapts the front pose).
  const activeJoints = poseForView(pose, view);
  const lockedTab = pose.samePoseAllViews && view !== "front";
  const strength =
    (POSE_DENOISE_MAX - pose.denoise) / (POSE_DENOISE_MAX - POSE_DENOISE_MIN);

  function setJoints(joints: Pose, commit: boolean) {
    const target: CharacterView = pose.samePoseAllViews ? "front" : view;
    const next: CharacterPose = { ...pose, views: { ...pose.views, [target]: joints } };
    if (commit) update(next);
    else setPose(next);
  }

  return (
    <div className="mt-3 border-t border-line pt-2">
      <div className="flex items-center gap-2">
        <span className="text-meta font-semibold uppercase tracking-wider text-muted">
          🦴 Pose plan {pose.enabled && character.pose && <span className="text-accent">· included</span>}
        </span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="focusable ml-auto rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-meta font-medium text-accent hover:bg-accent/20"
        >
          {open ? "Hide" : "Pose editor"}
        </button>
      </div>

      {open && (
        <div className={cn(PANEL_2, "mt-2 space-y-2 p-2")}>
          <div className="space-y-2">
            <Toggle
              checked={pose.enabled}
              onChange={(v) => update({ ...pose, enabled: v })}
              label="Include this pose in a future qualified Recipe"
              disabled={disabled}
            />
            <Toggle
              checked={pose.samePoseAllViews}
              onChange={(v) => update({ ...pose, samePoseAllViews: v })}
              label="Same pose all views"
              disabled={disabled}
            />
          </div>

          {/* View tabs */}
          <div className="inline-flex overflow-hidden rounded-md border border-line text-meta">
            {VIEW_TABS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={
                  view === v
                    ? "bg-accent px-2.5 py-1 text-bg"
                    : "px-2.5 py-1 text-muted hover:text-fg"
                }
              >
                {TAB_LABEL[v]}
              </button>
            ))}
          </div>

          <PoseEditor
            pose={activeJoints}
            view={view}
            readOnly={disabled || lockedTab}
            onChange={(p) => setJoints(p, false)}
            onCommit={(p) => setJoints(p, true)}
          />
          {lockedTab && (
            <p className="text-2xs text-muted">
              Adapted automatically from the front pose. Turn off “same pose all
              views” to pose this angle separately.
            </p>
          )}

          {/* Pose strength = inverted img2img denoise (lower keeps more structure). */}
          <div>
            <label className="flex items-center justify-between text-meta text-muted">
              <span>Planned pose strength</span>
              <span className="text-fg">
                {Math.round(strength * 100)}% · stored {pose.denoise.toFixed(2)}
              </span>
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={strength}
              disabled={disabled}
              onChange={(e) =>
                update(
                  {
                    ...pose,
                    denoise:
                      Math.round(
                        (POSE_DENOISE_MAX -
                          Number(e.target.value) * (POSE_DENOISE_MAX - POSE_DENOISE_MIN)) *
                          100,
                      ) / 100,
                  },
                  true,
                )
              }
              className="w-full"
            />
          </div>

          <p className="rounded-md border border-warm/40 bg-warm/10 px-2.5 py-1.5 text-meta leading-relaxed text-warm">
            {generationEnabled
              ? "Pose metadata is available to a qualified Recipe; output blocking still requires receipt-backed review."
              : "Planning only. No current generation lane consumes this pose; saved joints and strength do not guide character references or clips."}
          </p>

          {error && (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-2 py-1.5 text-2xs text-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
