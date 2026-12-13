"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { optionTone } from "@/components/ui/primitives";
import type { FilmArrivalShotView } from "@/lib/film/arrival-model";
import { arrivedShare, referenceTrails, type PlaneTrail } from "@/lib/lab/viz/arrival-paint";
import { parseColour } from "@/lib/lab/viz/film-score";
import { fetchFilmArrivalMap, fetchFilmArrivalShot, filmArrivalEditUrl, type FilmArrivalSamples } from "@/lib/lab/viz/film-client";
import { ArrivalMapCanvas, ARRIVAL_RAMP_CSS } from "@/components/rnd/lab/viz/film/arrival-map-canvas";
import { ArrivalPlane } from "@/components/rnd/lab/viz/film/arrival-plane";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";

/**
 * ONE SET PIECE, OPENED: the opening still, the edit (where landing and
 * opening differ, which is where the Director's event lives) and the landing
 * still in a row; the bridge playing beside its arrival map, which paints
 * itself as the clip plays (each pixel at the frame it arrived, in the colour
 * of when); and the blend plane with the owner's four known answers. Every
 * number carries where it came from, and the limits are said where the
 * numbers are: the clip's last frame is not the landing still, a map is only
 * worth reading above its floor, the seed is the receipt's, and a moving
 * camera refuses.
 */

type Pair = "stills" | "ends";

function short(sha: string | null | undefined): string {
  return sha ? sha.slice(0, 12) : "not recorded";
}

function token(name: string, fallback: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch {
    return fallback;
  }
}

/** |landing - opening| as the instrument measured it (8-bit, 480 lines): dim below the event threshold, warm above. */
function EditCanvas({ url, tau, label }: { url: string; tau: number; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (typeof Image === "undefined") return;
    const image = new Image();
    let alive = true;
    image.onload = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d", { willReadFrequently: true });
      if (!alive || !canvas || !ctx) return;
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const low = parseColour(token("--color-bg", "#050821")) ?? [5, 8, 33];
      const dim = parseColour(token("--color-panel-2", "#121a44")) ?? [18, 26, 68];
      const warm = parseColour(token("--color-warm", "#e8c47f")) ?? [232, 196, 127];
      const high = parseColour(token("--color-fg", "#f5f7ff")) ?? [245, 247, 255];
      const data = pixels.data;
      for (let index = 0; index < data.length; index += 4) {
        const value = data[index];
        const [from, to, share] = value < tau ? [low, dim, value / tau] : [warm, high, (value - tau) / Math.max(1, 255 - tau)];
        for (let channel = 0; channel < 3; channel += 1) data[index + channel] = Math.round(from[channel] * (1 - share) + to[channel] * share);
        data[index + 3] = 255;
      }
      ctx.putImageData(pixels, 0, 0);
      setSize({ width: canvas.width, height: canvas.height });
    };
    image.src = url;
    return () => { alive = false; };
  }, [url, tau]);
  return <canvas ref={canvasRef} role="img" aria-label={label} className="block w-full bg-bg" style={size ? { aspectRatio: `${size.width} / ${size.height}` } : { aspectRatio: "16 / 9" }} />;
}

function Figure({ title, children, tags, note }: { title: string; children: React.ReactNode; tags: React.ReactNode; note: React.ReactNode }) {
  return (
    <figure className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-1">
        <figcaption className="text-2xs font-semibold uppercase tracking-[0.12em] text-muted">{title}</figcaption>
        {tags}
      </div>
      <div className="overflow-hidden rounded border border-line bg-black">{children}</div>
      <p className="text-2xs leading-snug text-muted">{note}</p>
    </figure>
  );
}

function PairSwitch({ label, value, onChange, options }: { label: string; value: Pair; onChange: (pair: Pair) => void; options: readonly { id: Pair; label: string }[] }) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={(event) => {
        const index = options.findIndex((option) => option.id === value);
        const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? Math.min(options.length - 1, index + 1) : event.key === "ArrowLeft" || event.key === "ArrowUp" ? Math.max(0, index - 1) : -1;
        if (next < 0) return;
        event.preventDefault();
        onChange(options[next].id);
      }}
      className="flex w-max max-w-full flex-wrap gap-0.5 rounded-md border border-line bg-panel/60 p-0.5"
    >
      {options.map((option) => (
        <button key={option.id} type="button" role="radio" aria-checked={value === option.id} tabIndex={value === option.id ? 0 : -1} onClick={() => onChange(option.id)} className={cn("focusable rounded px-2 py-0.5 text-2xs font-semibold", optionTone(value === option.id))}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function FilmArrivalPanel({ projectId, shotId, onClose }: { projectId: string; shotId: string; onClose: () => void }) {
  const [shot, setShot] = useState<FilmArrivalShotView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mapPair, setMapPair] = useState<Pair>("stills");
  const [planePair, setPlanePair] = useState<Pair>("ends");
  const [maps, setMaps] = useState<Partial<Record<Pair, FilmArrivalSamples>>>({});
  const [mapError, setMapError] = useState<string | null>(null);
  const [frame, setFrame] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setShot(null);
    setError(null);
    setMaps({});
    setFrame(null);
    const controller = new AbortController();
    fetchFilmArrivalShot(projectId, shotId, controller.signal).then(setShot, (cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => controller.abort();
  }, [projectId, shotId]);

  const m = shot?.measurement ?? null;
  const frames = m?.clip.frames ?? 0;
  const fps = m?.clip.fps || 24;
  const last = Math.max(0, frames - 1);
  const shown = frame ?? last;

  useEffect(() => {
    setMapError(null);
    if (!m || m.state !== "measured" || maps[mapPair]) return;
    const controller = new AbortController();
    fetchFilmArrivalMap(projectId, shotId, mapPair, false, controller.signal).then(
      (map) => setMaps((current) => ({ ...current, [mapPair]: map })),
      (cause) => { if (!controller.signal.aborted) setMapError(cause instanceof Error ? cause.message : String(cause)); },
    );
    return () => controller.abort();
  }, [projectId, shotId, m?.state, mapPair, maps]);

  /* The map follows the clip, frame by frame, while it plays. */
  useEffect(() => {
    const video = videoRef.current;
    if (!playing || !video) return;
    let handle = 0;
    const tick = () => {
      const next = Math.min(last, Math.max(0, Math.floor(video.currentTime * fps + 1e-3)));
      setFrame((current) => (current === next ? current : next));
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, fps, last]);

  const arrive = () => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = 0;
    setFrame(0);
    void video.play().catch(() => setPlaying(false));
  };
  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => setPlaying(false));
    else video.pause();
  };
  const scrub = (next: number) => {
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.currentTime = (next + 0.5) / fps;
    }
    setFrame(next);
  };

  if (error) return <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-meta text-danger">{error}</p>;
  if (!shot) return <p className="rounded-lg border border-line bg-panel/40 px-3 py-4 text-meta text-muted">Reading the set piece…</p>;

  const piece = shot.piece;
  const graph = shot.bridge.graph;
  const landingGuide = graph?.guides.find((guide) => guide.stage === 1)?.images.find((image) => image.latentIndex !== null && image.latentIndex < 0) ?? null;
  const map = maps[mapPair] ?? null;
  const pairMeasure = m ? m[mapPair] : null;
  const share = map ? arrivedShare(map.samples, shown) : null;
  const references = referenceTrails(shot.references, planePair);
  const known = (kind: "dissolve" | "continuous") => shot.references.find((reference) => reference.kind === kind);
  const trails: PlaneTrail[] = [...references, ...(m ? [{ id: "subject", label: `${piece.index + 1} · ${piece.label}`, trail: m[planePair].trail, role: "subject" as const, refused: m.state === "refused" }] : [])];
  const lineage = shot.landing?.lineage ?? null;
  const floor = m?.stills.floor ?? null;
  const camera = m?.camera ?? null;
  const tau = m?.analysis.maskTau ?? 40;

  return (
    <section aria-label={`Set piece ${piece.index + 1}, opened`} className="space-y-3 rounded-lg border border-accent/40 bg-panel/60 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-[12px] font-semibold text-fg">{piece.index + 1} · {piece.label}{piece.landing ? <span className="font-normal text-muted"> → lands on {piece.landing.index + 1} · {piece.landing.label}</span> : null}</h3>
          <p className="flex flex-wrap items-center gap-1.5 font-mono text-2xs text-muted">
            <span>Run {shot.bridge.runId.slice(0, 8)} · {shot.bridge.packageId ?? "package not recorded"} · {frames ? `${frames} frames, ${(frames / fps).toFixed(2)} s` : "not measured"}</span>
            <ProvenanceTag kind="receipt" detail="the package the Run's receipt says executed, and the output it recorded" />
          </p>
        </div>
        <button type="button" onClick={onClose} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">Close</button>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <Figure
          title="Opening still"
          tags={<ProvenanceTag kind="receipt" detail={`its sha is the Run's input artifact: ${shot.opening.shaSource}`} />}
          note={<>The exact start frame the bridge loaded · sha {short(shot.opening.sha256)}</>}
        >
          <img src={shot.opening.url} alt={`Opening still of ${piece.label}`} className="block w-full" />
        </Figure>
        <Figure
          title="The edit"
          tags={<ProvenanceTag kind="measurement" detail={`arrival_map.py: |landing - opening| per pixel at 480 lines after a ${m?.analysis.blurSigma ?? 2} px blur; warm is at least ${tau}, the event`} />}
          note={m ? <>Where landing and opening differ by at least {tau} (of 441): {(m.stills.eventShare * 100).toFixed(0)}% of the frame. This is where the event lives.</> : "Measured with the map."}
        >
          {m?.files.edit ? <EditCanvas url={filmArrivalEditUrl(projectId, shotId)} tau={tau} label={`The edit between the opening and the landing of ${piece.label}`} /> : <div className="flex aspect-video items-center justify-center text-2xs text-muted">{m?.state === "refused" ? "no map: the camera moved" : "not measured"}</div>}
        </Figure>
        <Figure
          title={lineage?.matchesOpening ? "Landing still · EDIT" : "Landing still"}
          tags={<ProvenanceTag kind="project" detail="the next shot in the cut; its still direction's first input names what it was made from" />}
          note={
            <>
              {lineage?.matchesOpening
                ? <>An edit of the opening: its still direction ({lineage.kind}) names the opening&apos;s bytes, {short(lineage.sourceSha256)}. </>
                : lineage ? <>Its still direction ({lineage.kind ?? "unnamed"}) names {short(lineage.sourceSha256)}, not the opening: drawn separately. </> : <>No still direction on the next shot. </>}
              End frame sha {short(shot.landing?.sha256)}{shot.landing?.sameAsEndFrame === false ? " · the next shot's keyframe has changed since the bridge rendered" : shot.landing?.sameAsEndFrame ? " · still the next shot's keyframe" : ""}.
            </>
          }
        >
          {shot.landing ? <img src={shot.landing.url} alt={`Landing still of ${piece.label}`} className="block w-full" /> : <div className="aspect-video" />}
        </Figure>
      </div>

      <div className="grid gap-2 lg:grid-cols-2">
        <Figure title="The bridge" tags={<ProvenanceTag kind="receipt" detail="the clip whose sha the receipt recorded, played from its media route" />} note={<>Seed {shot.bridge.seed.stage1 ?? "not recorded"} (stage 1) and {shot.bridge.seed.stage2 ?? "not recorded"} (stage 2), output counter _{shot.bridge.outputCounter ?? "?"}_ : read off the receipt&apos;s executed graph and output file, because the QA gate re-rolls seeds.</>}>
          <video
            ref={videoRef}
            src={shot.bridge.url}
            muted
            playsInline
            preload="auto"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => { setPlaying(false); setFrame(last); }}
            aria-label={`The bridge clip of ${piece.label}, muted`}
            className="block aspect-video w-full bg-black object-contain"
          />
        </Figure>
        <Figure
          title={mapPair === "stills" ? "Arrival map · against the stills" : "Arrival map · against its own first and last frames"}
          tags={<ProvenanceTag kind="measurement" detail="arrival_map.py: each pixel of the edit coloured by the frame it got halfway to its landing colour and stayed (a median over three frames), a 16-bit PNG bound to the output sha" />}
          note={
            <>
              <span className="mr-1 inline-block h-2 w-16 rounded-sm align-middle" style={{ background: ARRIVAL_RAMP_CSS }} aria-hidden="true" />
              frame 0 to {last}; grey outside the edit, dim not yet, hatched never.
              {map && share !== null ? ` Frame ${shown}: ${(share * 100).toFixed(0)}% of the edit has arrived.` : ""}
              {pairMeasure?.neverShare ? ` ${(pairMeasure.neverShare * 100).toFixed(1)}% never arrived.` : ""}
            </>
          }
        >
          {map ? <ArrivalMapCanvas map={map} frame={shown} label={`Arrival map of ${piece.label} at frame ${shown}`} className="block w-full" /> : <div className="flex aspect-video items-center justify-center px-3 text-center text-2xs text-muted">{m?.state === "refused" ? `Refused: ${m.refusal}` : mapError ?? (m ? "reading the map…" : piece.reason ?? "not measured")}</div>}
        </Figure>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={arrive} disabled={!m} className="focusable rounded-md border border-brand-magenta/70 bg-brand-magenta/15 px-3 py-1 text-meta font-semibold text-fg disabled:opacity-50">Arrive</button>
        <button type="button" onClick={toggle} aria-pressed={playing} className="focusable rounded-md border border-line px-2.5 py-1 text-meta font-semibold text-fg hover:border-line-strong">{playing ? "Pause" : "Play"}</button>
        <label className="flex min-w-[12rem] flex-1 items-center gap-2 text-2xs text-muted">
          <span className="font-mono">frame {shown}</span>
          <input type="range" min={0} max={last} step={1} value={shown} onChange={(event) => scrub(Number(event.target.value))} aria-label="Frame of the bridge" className="w-full accent-[var(--color-accent)]" />
        </label>
        <PairSwitch label="Map against" value={mapPair} onChange={setMapPair} options={[{ id: "stills", label: "the stills (the edit)" }, { id: "ends", label: "its own first and last frames" }]} />
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,24rem)]">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="text-2xs font-semibold uppercase tracking-[0.12em] text-muted">Blend plane</h4>
            <ProvenanceTag kind="measurement" detail="each frame's least-squares mix of the two ends over the edit's pixels (across) and what is left, relative to the edit (up)" />
            <ProvenanceTag kind="receipt" detail="the four known answers, read from their own Runs' receipts (scratch project 2a2a0755)" />
            <PairSwitch label="Plane against" value={planePair} onChange={setPlanePair} options={[{ id: "ends", label: "its own ends" }, { id: "stills", label: "the stills" }]} />
          </div>
          <ArrivalPlane trails={trails} pair={planePair} frame={m ? shown : null} cutJump={m?.analysis.cutJump ?? 0.5} />
          <p className="text-2xs text-muted">
            {m?.cut ? `A cut at frame ${m.cut.frame}: the mix stepped ${m.cut.step.toFixed(2)} in one frame. ` : "No cut: no one-frame step of the mix reached 0.5. "}
            {m?.ends.shape?.arc !== null && m?.ends.shape?.arc !== undefined ? `Its arc against its own ends is ${m.ends.shape.arc.toFixed(2)}` : ""}
            {known("dissolve")?.arc.ends !== null && known("continuous")?.arc.ends !== null && known("dissolve") && known("continuous")
              ? `; the owner's dissolve read ${known("dissolve")!.arc.ends!.toFixed(2)} and his continuous transformation ${known("continuous")!.arc.ends!.toFixed(2)}. `
              : ". The known answers are not measured on this host. "}
            The arc is a size, not a verdict: a change of colour is a per-pixel mix and can sit as low as a dissolve. The plot says what the pixels did; you judge the set piece.
          </p>
        </div>
        <dl className="space-y-1.5 text-2xs">
          <div>
            <dt className="font-semibold text-fg/90">The last frame is not the landing still</dt>
            <dd className="text-muted">
              {landingGuide && graph?.landingSlab
                ? `The landing is written into latent frame ${graph.landingSlab.latentFrame} (frames ${graph.landingSlab.firstFrame}-${graph.landingSlab.lastFrame}) at strength ${landingGuide.strength ?? "?"}, and the graph keeps frames ${graph.kept ? `${graph.kept.start}-${graph.kept.start + graph.kept.length - 1}` : "all"}: ${graph.landingSlab.delivered ? "the guided frames are in the clip" : "the frame guided to the landing is not in the clip"}. `
                : "The executed graph's guides could not be read. "}
              {m ? `Its last frame sits ${m.distances.lastFrameToLanding.toFixed(1)} from the landing still (${m.distances.lastFrameToLandingInEvent.toFixed(1)} inside the edit, where the edit itself is ${m.distances.landingToOpeningInEvent.toFixed(1)}), its first frame ${m.distances.firstFrameToOpening.toFixed(1)} from the opening: mean RGB distance per pixel at 480 lines.` : ""}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-fg/90">The floor</dt>
            <dd className="text-muted">
              {floor?.share === null || floor === null
                ? floor ? `No floor to read: ${floor.rule}.` : "Measured with the map."
                : `${(floor.share * 100).toFixed(1)}% of the pixels outside the edit "arrived" by the same rule (${floor.rule}). Water and flicker do that; read the map only well above it.`}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-fg/90">The camera</dt>
            <dd className={cn(camera?.moved ? "text-danger" : "text-muted")}>
              {camera
                ? `${camera.moved ? "Moved: the map is refused." : "Held."} ${camera.maxShiftPx} px of drift and ${(camera.maxScaleChange * 100).toFixed(1)}% of scale at most (limits ${camera.limits.shiftPx} px and ${(camera.limits.scale * 100).toFixed(0)}%), read ${camera.region}${camera.cutFrames.length ? `; frame pairs ${camera.cutFrames.join(", ")} read as cuts and were skipped` : ""}.`
                : "Measured with the map."}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-fg/90">The instrument</dt>
            <dd className="text-muted">
              {m ? `arrival_map.py ${short(m.instrumentSourceSha256)}${shot.instrumentCurrent === false ? " (an earlier version than this build's; a new pass does not re-measure a Run)" : ""}, measured ${m.recordedAt.slice(0, 16).replace("T", " ")}; the event is |landing - opening| of at least ${tau} after a ${m.analysis.blurSigma} px blur, at ${m.analysis.width} x ${m.analysis.height}.` : piece.reason ?? "Not measured: the film's CPU pass (POST .../film/soundtrack { action: \"measure\" }) measures its bridges too."}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
