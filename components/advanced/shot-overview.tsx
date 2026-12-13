"use client";

import { useMemo, useState } from "react";
import { Button, PANEL_1, PANEL_2, PanelTitle, Segmented, Spinner } from "@/components/ui/primitives";
import { ShotReadinessDot } from "@/components/shot-readiness-dot";
import { addShot, reorderScenes, viewUrl } from "@/lib/api-client";
import { parseStillDirection } from "@/lib/projects/artist-still-direction";
import { readinessCounts } from "@/lib/projects/shot-readiness";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import { cn } from "@/lib/utils";

/**
 * ADVANCED MODE'S SHOT OVERVIEW (#153): every Shot at once, grouped by scene,
 * with where each stands. It selects Shots for the stage editors and adds or
 * reorders them through the existing scoped routes; it authors no still or
 * motion words and starts no render.
 */
export function ShotOverview({
  project,
  selectedShotId,
  onSelect,
  onProjectUpdated,
  emptyNote = true,
}: {
  project: Project;
  selectedShotId: string | null;
  onSelect: (shotId: string) => void;
  onProjectUpdated: (project: Project) => void;
  /** False where the stage below already says why there are no shots (a film's Still and Motion), so it is said once. */
  emptyNote?: boolean;
}) {
  const shots = useMemo(() => [...project.shots].sort((a, b) => a.index - b.index), [project.shots]);
  const groups = useMemo(() => {
    const byScene = new Map<number, Shot[]>();
    for (const shot of shots) byScene.set(shot.sceneNumber ?? 0, [...(byScene.get(shot.sceneNumber ?? 0) ?? []), shot]);
    // Scenes in film order (the map keeps first appearance); ungrouped Shots last.
    return [...byScene.entries()].sort(([a], [b]) => Number(a === 0) - Number(b === 0));
  }, [shots]);
  const numbered = groups.map(([scene]) => scene).filter(scene => scene > 0);
  const hasScenes = numbered.length > 0;
  const [view, setView] = useState<"scene" | "shot">("scene");
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const counts = readinessCounts(project, shots);

  async function run(name: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(name); setError(null);
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : "That did not work."); }
    finally { setBusy(null); }
  }
  const add = (sceneNumber?: number) => run(sceneNumber == null ? "shot" : `scene-${sceneNumber}`, async () => {
    const created = await addShot(project.id, sceneNumber == null ? {} : { sceneNumber });
    onProjectUpdated({ ...project, shots: [...project.shots, created] });
    onSelect(created.id);
  });
  const addScene = () => run("new-scene", async () => {
    const next = shots.reduce((max, shot) => Math.max(max, shot.sceneNumber ?? 0), 0) + 1;
    const created = await addShot(project.id, { sceneNumber: next });
    onProjectUpdated({ ...project, shots: [...project.shots, created] });
    setView("scene"); onSelect(created.id);
  });
  const move = (scene: number, direction: -1 | 1) => run(`move-${scene}`, async () => {
    const order = [...numbered];
    const from = order.indexOf(scene);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    onProjectUpdated((await reorderScenes(project.id, order)).project);
  });

  return <section aria-label="Shot overview" className={cn(PANEL_1, "space-y-3 p-4")}>
    <div className="flex flex-wrap items-center gap-2">
      <PanelTitle as="h2">Shots</PanelTitle>
      <span className="text-xs text-muted">{counts.keyframed} with a still · {counts.rendered} moving · {counts.approved} kept of {counts.shots}{counts.blocked > 0 ? ` · ${counts.blocked} blocked` : ""}</span>
      {hasScenes && <Segmented semantics="pressed" label="Group shots" value={view} onChange={setView} className="ml-1" options={[{ id: "scene", label: "By scene" }, { id: "shot", label: "By shot" }]} />}
      <div className="ml-auto flex gap-2">
        <Button size="sm" disabled={!!busy} onClick={() => void addScene()}>{busy === "new-scene" ? <Spinner /> : null} Add scene</Button>
        <Button size="sm" disabled={!!busy} onClick={() => void add()}>{busy === "shot" ? <Spinner /> : null} Add shot</Button>
      </div>
    </div>
    {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
    {shots.length === 0 && emptyNote && <p className="text-sm text-muted">No shots yet. They come from the shot list once you approve it on Board, or add a scene or a shot here yourself.</p>}
    {/* DENSE (2026-09-27): one grid of fixed-width tiles for the whole film, each scene opening on its own slate
        tile, so a two-shot scene no longer holds a full row. The overview took ~2,700px on 43 Shots before the
        Still editor began; the scene's group is `display: contents`, so its slate and shots flow in the one grid. */}
    {view === "scene" && hasScenes ? <div className={OVERVIEW_GRID}>
      {groups.map(([scene, sceneShots]) => {
        const open = !collapsed.has(scene);
        const sceneCounts = readinessCounts(project, sceneShots);
        const position = numbered.indexOf(scene);
        return <div key={scene} role="group" aria-label={scene === 0 ? "Ungrouped" : `Scene ${scene}`} className="contents">
          <div className={cn(PANEL_2, "flex min-w-0 flex-col gap-1 p-2")}>
            <div className="flex min-w-0 items-center gap-1">
            <button type="button" aria-expanded={open} onClick={() => setCollapsed(current => { const next = new Set(current); if (next.has(scene)) next.delete(scene); else next.add(scene); return next; })}
              className="focusable flex min-w-0 items-center gap-1 whitespace-nowrap text-xs font-semibold hover:text-accent">
              <span aria-hidden className="text-xs text-muted">{open ? "▾" : "▸"}</span>{scene === 0 ? "Ungrouped" : `Scene ${scene}`}
            </button>
            {scene > 0 && numbered.length > 1 && <span className="ml-auto flex shrink-0">
              <button type="button" aria-label={`Move scene ${scene} earlier`} disabled={!!busy || position === 0} onClick={() => void move(scene, -1)} className="focusable rounded px-1 text-xs text-muted hover:text-accent disabled:opacity-25">▲</button>
              <button type="button" aria-label={`Move scene ${scene} later`} disabled={!!busy || position === numbered.length - 1} onClick={() => void move(scene, 1)} className="focusable rounded px-1 text-xs text-muted hover:text-accent disabled:opacity-25">▼</button>
            </span>}
            </div>
            <p className="text-meta text-muted">{sceneShots.length} {sceneShots.length === 1 ? "shot" : "shots"}</p>
            <p className="text-2xs leading-snug text-muted">{sceneCounts.keyframed} stills · {sceneCounts.rendered} moving · {sceneCounts.approved} kept{sceneCounts.blocked > 0 ? <span className="text-warm"> · {sceneCounts.blocked} blocked</span> : null}</p>
            {scene > 0 && <Button size="xs" variant="ghost" className="mt-auto self-start" aria-label={`Add shot to scene ${scene}`} disabled={!!busy} onClick={() => void add(scene)}>{busy === `scene-${scene}` ? <Spinner /> : null} + Add shot</Button>}
          </div>
          {open && <ShotTiles project={project} shots={sceneShots} selectedShotId={selectedShotId} onSelect={onSelect} />}
        </div>;
      })}
    </div> : shots.length > 0 && <div className={OVERVIEW_GRID}><ShotTiles project={project} shots={shots} selectedShotId={selectedShotId} onSelect={onSelect} /></div>}
  </section>;
}

/* Fixed-width tiles: a column holds a tile at 8rem or wider whatever the scene sizes are. */
const OVERVIEW_GRID = "grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2";

function ShotTiles({ project, shots, selectedShotId, onSelect }: { project: Project; shots: readonly Shot[]; selectedShotId: string | null; onSelect: (id: string) => void }) {
  return <>
    {shots.map(shot => {
      const direction = parseStillDirection(shot.stillDirection);
      const state = `${direction ? "still direction accepted" : "still direction not accepted"} · ${shot.clip ? "moving" : "no clip"}`;
      return <button key={shot.id} type="button" aria-pressed={shot.id === selectedShotId} onClick={() => onSelect(shot.id)}
        className={`focusable min-w-0 overflow-hidden rounded-lg border text-left text-meta ${shot.id === selectedShotId ? "border-accent ring-2 ring-accent/40" : "border-line hover:border-line-strong"}`}>
        {shot.keyframe
          ? <img src={viewUrl(shot.keyframe)} alt="" className="aspect-video w-full object-cover" />
          : <div className="flex aspect-video w-full items-center justify-center bg-black/40 text-2xs text-muted">no still yet</div>}
        <div className="space-y-0.5 px-1.5 py-1">
          <div className="flex min-w-0 items-center gap-1.5"><span className="text-muted">#{shotNumber(shot, project.shots)}</span><span className="truncate font-medium">{shot.label}</span><span className="ml-auto"><ShotReadinessDot project={project} shot={shot} withLabel={false} /></span></div>
          <div className="text-2xs leading-tight text-muted" title={state}>{direction ? "direction accepted" : "no direction"} · {shot.clip ? "moving" : "no clip"}</div>
        </div>
      </button>;
    })}
  </>;
}
