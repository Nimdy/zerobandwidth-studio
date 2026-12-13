"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Badge, Button, Panel, PANEL_2, PanelTitle, Spinner } from "@/components/ui/primitives";
import {
  buildCanvasValidationSuite,
  fetchProjects,
  getCanvasValidationPreflight,
} from "@/lib/api-client";
import type {
  CanvasValidationBuildResponse,
  CanvasValidationPreflight,
  CanvasValidationAnimationReadiness,
  CanvasValidationReadiness,
} from "@/lib/projects/canvas-validation-blueprint";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

const READINESS_TONE = {
  ready: "good",
  "planning-only": "warm",
  blocked: "danger",
} as const;

function shortId(value: string): string {
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

function readinessLabel(value: CanvasValidationReadiness): string {
  if (value === "planning-only") return "Keyframe planning only";
  return value === "ready" ? "Keyframe ready" : "Keyframe blocked";
}

function animationReadinessLabel(value: CanvasValidationAnimationReadiness): string {
  if (value === "after-keyframe") return "Animation after keyframe";
  if (value === "planning-only") return "Animation planning only";
  return "Animation blocked";
}

export function CanvasValidationBuilder({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const [preflight, setPreflight] = useState<CanvasValidationPreflight | null>(null);
  const [loading, setLoading] = useState(false);
  const [building, setBuilding] = useState(false);
  const [buildResult, setBuildResult] = useState<CanvasValidationBuildResponse | null>(null);
  const [existingProjects, setExistingProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function loadPreview() {
    setLoading(true);
    setError(null);
    try {
      const [nextPreflight, projects] = await Promise.all([
        getCanvasValidationPreflight(project.id),
        fetchProjects(),
      ]);
      setPreflight(nextPreflight);
      setExistingProjects(
        projects.filter(
          (candidate) => candidate.validationSuite?.sourceProjectId === project.id,
        ),
      );
      setBuildResult(null);
    } catch (cause) {
      setPreflight(null);
      setExistingProjects([]);
      setError(cause instanceof Error ? cause.message : "Could not preview the validation suite.");
    } finally {
      setLoading(false);
    }
  }

  async function handleBuild() {
    if (!preflight?.applyAllowed) return;
    setBuilding(true);
    setError(null);
    try {
      const result = await buildCanvasValidationSuite(
        project.id,
        preflight.blueprintSha256,
      );
      setBuildResult(result);
      setExistingProjects(result.projects);
    } catch (cause) {
      setBuildResult(null);
      setError(cause instanceof Error ? cause.message : "Could not build the validation suite.");
    } finally {
      setBuilding(false);
    }
  }

  const assetNames = useMemo(() => {
    const names = new Map<string, string>();
    const assets = preflight?.assets;
    if (assets?.character) names.set(assets.character.id, assets.character.name);
    if (assets?.look) names.set(assets.look.id, assets.look.name);
    for (const item of assets?.items ?? []) names.set(item.id, item.name);
    for (const location of assets?.locations ?? []) names.set(location.id, location.name);
    return names;
  }, [preflight]);

  const suiteProjects = buildResult?.projects ?? existingProjects;

  function bindingLabel(id: string | null, empty: string): string {
    if (!id) return empty;
    return `${assetNames.get(id) ?? "Unresolved"} · ${shortId(id)}`;
  }

  return (
    <Panel tone="selected" className="p-4">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="focusable flex w-full items-center justify-between gap-3 text-left"
      >
        <span>
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-accent">◇</span>
            <span className="text-sm font-semibold tracking-wide">
              AI Director · Canvas Validation Builder
            </span>
            <Badge tone="muted">Manual test tool</Badge>
            <Badge tone="good">Configuration only</Badge>
            <Badge tone="muted">No GPU</Badge>
          </span>
          <span className="mt-1 block text-xs text-muted">
            Manually preview and build the Core 8 Canvas test matrix. Nothing runs when a project loads.
          </span>
        </span>
        <span className="text-xs text-muted">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="subtle" onClick={loadPreview} disabled={loading}>
              {loading ? <Spinner /> : "↻"} {preflight ? "Refresh exact preview" : "Preview exact suite"}
            </Button>
            {preflight && (
              <>
                <Badge tone="accent">{preflight.summary.projects} projects</Badge>
                <Badge tone="neutral">{preflight.summary.scenes} scenes</Badge>
                <Badge tone="neutral">{preflight.summary.shots} Shots</Badge>
                <Badge tone="good">{preflight.summary.ready} keyframe ready</Badge>
                <Badge tone="warm">{preflight.summary.planningOnly} planning only</Badge>
                {preflight.summary.blocked > 0 && (
                  <Badge tone="danger">{preflight.summary.blocked} blocked</Badge>
                )}
              </>
            )}
          </div>

          {error && (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          {preflight && (
            <>
              <div className={cn(PANEL_2, "p-3")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-fg">Source project stays unchanged</div>
                    <div className="mt-0.5 text-meta text-muted">
                      {preflight.sourceProject.name} · {shortId(preflight.sourceProject.id)}
                    </div>
                  </div>
                  <code className="text-2xs text-muted" title={preflight.blueprintSha256}>
                    Blueprint {shortId(preflight.blueprintSha256)}
                  </code>
                </div>
              </div>

              <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                <AssetFact
                  title="Character Source"
                  name={preflight.assets.character?.name ?? "Missing"}
                  id={preflight.assets.character?.id ?? null}
                  evidence={preflight.assets.character?.sourceArtifact.artifactId ?? null}
                />
                <AssetFact
                  title="Reviewed Look"
                  name={preflight.assets.look?.name ?? "Missing"}
                  id={preflight.assets.look?.id ?? null}
                  evidence={preflight.assets.look?.provenance.artifactSha256 ?? null}
                />
                <AssetFact
                  title="Canvas Items"
                  name={preflight.assets.items.map((asset) => asset.name).join(" + ") || "Missing"}
                  id={preflight.assets.items.map((asset) => shortId(asset.id)).join(" · ") || null}
                  evidence={preflight.assets.items.map((asset) => shortId(asset.imageRunId)).join(" · ") || null}
                />
                <AssetFact
                  title="Locations"
                  name={preflight.assets.locations.map((asset) => asset.name).join(" → ") || "Missing"}
                  id={preflight.assets.locations.map((asset) => shortId(asset.id)).join(" · ") || null}
                  evidence={preflight.assets.locations.map((asset) => shortId(asset.imageRunId)).join(" · ") || null}
                />
              </div>

              {preflight.issues.length > 0 && (
                <div className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                  {preflight.issues.map((issue) => (
                    <div key={issue.code}>{issue.message}</div>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                {preflight.batches.map((batch) => (
                  <section key={batch.batchId} className={cn(PANEL_2, "p-3")}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <PanelTitle as="h3">{batch.name}</PanelTitle>
                        <p className="mt-0.5 text-meta text-muted">{batch.purpose}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Badge tone="accent">{batch.keyframeEngine}</Badge>
                        <Badge tone="muted">{batch.projectConfig.width}×{batch.projectConfig.height}</Badge>
                        <Badge tone="muted">seed {batch.projectConfig.fixedSeed} fixed</Badge>
                        <Badge tone="muted">{batch.projectConfig.motionEngine} motion</Badge>
                      </div>
                    </div>

                    <div className="mt-3 space-y-2">
                      {batch.scenes.map((scene) => {
                        const shot = scene.shots[0];
                        return (
                          <div key={shot.testId} className={cn(PANEL_2, "px-3 py-2.5")}>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-meta text-accent">{shot.testId}</span>
                              <span className="text-xs font-medium text-fg">{shot.label}</span>
                              <Badge tone="muted">Scene {scene.sceneNumber}</Badge>
                              <Badge tone={READINESS_TONE[shot.readiness]}>
                                {readinessLabel(shot.readiness)}
                              </Badge>
                              <Badge
                                tone={shot.animationReadiness === "after-keyframe"
                                  ? "accent"
                                  : READINESS_TONE[shot.animationReadiness]}
                              >
                                {animationReadinessLabel(shot.animationReadiness)}
                              </Badge>
                              <span className="ml-auto font-mono text-2xs text-muted">{shot.lane}</span>
                            </div>
                            <p className="mt-1.5 text-meta leading-relaxed text-muted">{shot.objective}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5 text-2xs">
                              <BindingChip label="Character" value={bindingLabel(shot.bindings.characterId, "none")} />
                              <BindingChip label="Look" value={bindingLabel(shot.bindings.lookId, "none")} />
                            </div>
                            {shot.blockers.length > 0 && (
                              <div className="mt-2 border-l-2 border-warm/50 pl-2 text-2xs leading-relaxed text-muted">
                                {shot.blockers.map((blocker) => (
                                  <div key={blocker.code}>
                                    <span className="font-medium text-warm">{blocker.code}:</span> {blocker.message}
                                  </div>
                                ))}
                              </div>
                            )}
                            {shot.animationBlockers.length > 0 && (
                              <div className="mt-2 border-l-2 border-danger/50 pl-2 text-2xs leading-relaxed text-muted">
                                {shot.animationBlockers.map((blocker) => (
                                  <div key={blocker.code}>
                                    <span className="font-medium text-danger">{blocker.code}:</span> {blocker.message}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
                <p className="max-w-3xl text-meta leading-relaxed text-muted">
                  {suiteProjects.length > 0
                    ? "This validation suite is already configured. Nothing to add manually; open a batch below and work directly with its Shots."
                    : "Auto-build will create only this exact configuration. It will not queue keyframes or animation; planning-only cases stay blocked from execution."}
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleBuild}
                  disabled={!preflight.applyAllowed || building || suiteProjects.length > 0}
                >
                  {building ? <Spinner /> : "◇"}{" "}
                  {suiteProjects.length > 0
                    ? "Validation suite already built"
                    : `Auto-build ${preflight.summary.projects} projects · ${preflight.summary.shots} Shots`}
                </Button>
              </div>

              {suiteProjects.length > 0 && (
                <div className="rounded-lg border border-good/40 bg-good/10 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="good">Already built</Badge>
                    <span className="text-xs font-medium text-fg">
                      Nothing to add manually. Open a configured batch:
                    </span>
                    {buildResult && (
                      <>
                        <Badge tone="muted">{buildResult.audit.jobsCreated} render jobs</Badge>
                        <Badge tone="good">
                          {buildResult.audit.readbackVerified ? "Readback verified" : "Readback failed"}
                        </Badge>
                      </>
                    )}
                  </div>
                  <div className="mt-3 grid gap-2 md:grid-cols-3">
                    {suiteProjects.map((built) => (
                      <Link
                        key={built.id}
                        href={`/projects/${built.id}`}
                        className={cn(PANEL_2, "focusable px-3 py-2 text-xs text-fg hover:border-accent/50")}
                      >
                        <span className="block font-medium">{built.name}</span>
                        <span className="mt-0.5 block text-2xs text-muted">
                          {built.shots.length} Shot{built.shots.length === 1 ? "" : "s"} · open project →
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  );
}

function AssetFact({
  title,
  name,
  id,
  evidence,
}: {
  title: string;
  name: string;
  id: string | null;
  evidence: string | null;
}) {
  return (
    <div className={cn(PANEL_2, "p-3")}>
      <div className="text-2xs font-medium uppercase tracking-wider text-muted">{title}</div>
      <div className="mt-1 text-xs font-medium text-fg">{name}</div>
      <div className="mt-1 font-mono text-3xs text-muted" title={id ?? undefined}>
        id {id ? shortId(id) : "unresolved"}
      </div>
      <div className="font-mono text-3xs text-muted" title={evidence ?? undefined}>
        evidence {evidence ? shortId(evidence) : "unresolved"}
      </div>
    </div>
  );
}

function BindingChip({ label, value }: { label: string; value: string }) {
  return (
    <span className={cn(PANEL_2, "px-2 py-1 text-muted")}>
      <span className="text-fg">{label}:</span> {value}
    </span>
  );
}
