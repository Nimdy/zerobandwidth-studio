"use client";
import { useMemo, useState } from "react";
import { Badge, Button, PANEL_1, PANEL_2, PanelTitle } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import { MotionPolishButton } from "@/components/enhance-button";
import { composeShotPrompt } from "@/lib/projects/prompt";
import { lintPrompt, engineFor, type Violation } from "@/lib/comfy/prompt-contracts";
import { resolveMotionEngine } from "@/lib/comfy/ltx-timing";
import { cn, formatClock } from "@/lib/utils";
import { CastStrip } from "@/components/cast/cast-strip";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";

const STAGE_LABEL: Record<Shot["stage"], string> = {
  idle: "not started",
  keyframe: "rendering keyframe",
  keyframe_ready: "keyframe ready",
  clip: "animating",
  done: "clip ready",
  failed: "failed",
};

/**
 * Drill-in panel for a single scene: everything about it + the model-contract
 * check so you can see what the model won't handle before re-rendering. This
 * scene is also the Director Chat's current @target.
 */
export function SceneDetail({
  project,
  shot,
  onEditInShots,
  onShotUpdated,
  onProjectUpdated,
}: {
  project: Project;
  shot: Shot;
  onEditInShots: (shotId: string) => void;
  onShotUpdated?: (shot: Shot) => void;
  /** Casting freezes descriptors on the PROJECT; without this the chip goes stale. */
  onProjectUpdated?: (project: Project) => void;
}) {
  const [sdShowEnhanced, setSdShowEnhanced] = useState(true);
  const composed = composeShotPrompt(project, shot);

  const isLtxMotion =
    shot.method === "motion" &&
    resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx";
  const exactLtxPrompt = shot.motionPrompt?.trim() ? shot.motionPrompt : shot.prompt;
  const visiblePrompt = isLtxMotion ? exactLtxPrompt : composed;
  // A "Lyric evidence" block stood here, showing the timed words that fell inside
  // the Shot's slot and labelling them "not submitted". Lyric transcription was
  // deleted with the project song lane on 2026-08-18, so there are no timed words.

  // Lint both stages this shot will run through; de-dupe by rule.
  const warnings = useMemo<Violation[]>(() => {
    const engine = resolveMotionEngine(shot.motionEngine, shot.durationSeconds);
    const checked = isLtxMotion
      ? lintPrompt(exactLtxPrompt, "ltx-motion").violations
      : [
          ...lintPrompt(composed, engineFor("keyframe", shot.method, engine)).violations,
          ...lintPrompt(composed, engineFor("clip", shot.method, engine)).violations,
        ];
    const seen = new Set<string>();
    return checked.filter((v) => {
      if (seen.has(v.ruleId)) return false;
      seen.add(v.ruleId);
      return true;
    });
  }, [composed, exactLtxPrompt, isLtxMotion, shot.durationSeconds, shot.method, shot.motionEngine]);

  const range =
    shot.audioStart != null && shot.audioEnd != null
      ? `${formatClock(shot.audioStart)}–${formatClock(shot.audioEnd)}`
      : `${shot.durationSeconds}s`;

  return (
    <div className={cn(PANEL_1, "p-4")}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-muted">#{shotNumber(shot, project.shots)}</span>
            <PanelTitle as="h3">{shot.label}</PanelTitle>
          </div>
          {shot.section && <p className="text-meta text-muted">{shot.section}</p>}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="subtle" size="sm" onClick={() => onEditInShots(shot.id)}>
            Edit in Shots
          </Button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        <Badge tone="neutral">{range}</Badge>
        <Badge tone="muted">{shot.energy}</Badge>
        {/*
          This read "lip-sync" in a warm badge, which looks like a mode a
          producer chose rather than a lane that no longer exists. WAN S2V was
          deleted in ab87ed5, templates and weights included, so a stored
          lipsync Shot is refused at admission -- the badge now says that.
        */}
        <Badge tone={shot.method === "lipsync" ? "danger" : "neutral"}>
          {shot.method === "lipsync" ? "deleted lane" : "motion"}
        </Badge>
        <Badge
          tone={
            shot.stage === "done"
              ? "good"
              : shot.stage === "failed"
                ? "danger"
                : "accent"
          }
        >
          {STAGE_LABEL[shot.stage]}
        </Badge>
      </div>

      {/* Cast — per-shot characters / location / items, editable right here in the
          Director inspector (no tab-hop). Replaces the old read-only '👤 lead' badge. */}
      <div className="mb-3">
        <CastStrip
              project={project}
              shot={shot}
              onShotChange={onShotUpdated}
              onProjectChange={onProjectUpdated}
            />
      </div>

      {/* Thumbnails */}
      <div className="mb-3 grid grid-cols-2 gap-2">
        <div>
          <div className="mb-1 text-2xs uppercase tracking-wider text-muted">Keyframe</div>
          {shot.keyframe ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img data-zoom
              src={viewUrl(shot.keyframe)}
              alt="keyframe"
              width={shot.width}
              height={shot.height}
              className="mx-auto block max-h-[280px] w-auto max-w-full rounded-md border border-line bg-black"
              style={{ aspectRatio: `auto ${shot.width} / ${shot.height}` }}
            />
          ) : (
            <div
              className="grid max-h-[280px] w-full place-items-center rounded-md border border-dashed border-line text-meta text-muted"
              style={{ aspectRatio: `${shot.width} / ${shot.height}` }}
            >
              none yet
            </div>
          )}
        </div>
        <div>
          <div className="mb-1 text-2xs uppercase tracking-wider text-muted">Clip</div>
          {shot.clip ? (
            <>
              <video
                src={viewUrl(
                  shot.enhancedClip && sdShowEnhanced ? shot.enhancedClip.ref : shot.clip,
                )}
                poster={shot.keyframe ? viewUrl(shot.keyframe) : undefined}
                controls
                className="mx-auto block max-h-[280px] w-auto max-w-full rounded-md border border-line bg-black"
                style={{ aspectRatio: `auto ${shot.width} / ${shot.height}` }}
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {shot.enhancedClip && (
                  <>
                    <Button variant="chip" size="xs" selected={!sdShowEnhanced} onClick={() => setSdShowEnhanced(false)}>
                      raw 24fps
                    </Button>
                    <Button variant="chip" size="xs" selected={sdShowEnhanced} onClick={() => setSdShowEnhanced(true)}>
                      ✨ motion polished {shot.enhancedClip.fps}fps
                    </Button>
                  </>
                )}
                <span className="ml-auto">
                  <MotionPolishButton
                    project={project}
                    shot={shot}
                    onUpdated={(s) => {
                      // A finished Motion Polish pass should play next.
                      if (s.enhancedClip) setSdShowEnhanced(true);
                      onShotUpdated?.(s);
                    }}
                  />
                </span>
              </div>
            </>
          ) : (
            <div
              className="grid max-h-[280px] w-full place-items-center rounded-md border border-dashed border-line text-meta text-muted"
              style={{ aspectRatio: `${shot.width} / ${shot.height}` }}
            >
              none yet
            </div>
          )}
        </div>
      </div>

      {/* LTX candidate takes — packaged V2V/continue lanes stay visible even while legacy effects are paused. */}

      {/* Contract check */}
      {warnings.length > 0 && (
        <div className="mb-3 space-y-1.5 rounded-md border border-warm/40 bg-warm/5 p-2.5">
          <div className="text-meta font-medium text-warm">
            ⚠ Model contract · {warnings.length} thing
            {warnings.length === 1 ? "" : "s"} to reconsider
          </div>
          {warnings.map((w) => (
            <p key={w.ruleId} className="text-meta leading-snug text-muted">
              <span className="text-fg">“{w.match}”</span>: {w.reason}
              {w.suggestion && <span className="text-muted/80"> {w.suggestion}</span>}
              {w.candidate && (
                <span className="mt-1 block break-words text-fg">
                  Candidate (not applied): {w.candidate}
                </span>
              )}
            </p>
          ))}
        </div>
      )}

      {/* Prompt */}
      <div>
        <div className="mb-1 text-2xs uppercase tracking-wider text-muted">
          Prompt{" "}
          {isLtxMotion
            ? "(exact LTX declared slot)"
            : shot.castMemberIds?.length ? "(cast woven in)" : null}
        </div>
        <p className={cn(PANEL_2, "max-h-40 overflow-y-auto whitespace-pre-wrap px-3 py-2 text-meta leading-relaxed text-muted")}>
          {visiblePrompt || "No prompt yet."}
        </p>
      </div>

      {shot.error && (
        <p className="mt-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-meta text-danger">
          {shot.error}
        </p>
      )}
    </div>
  );
}
