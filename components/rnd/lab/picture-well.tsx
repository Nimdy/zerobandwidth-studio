"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl, labRunPosterUrl } from "@/lib/lab/lab-view";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { LabInputView } from "@/components/rnd/lab/run-card";
import { SectionLabel } from "@/components/ui/primitives";
import { LabTakePicker } from "@/components/rnd/lab/take-browser/take-picker";

/**
 * ONE PICTURE WELL: drop a file on it, paste one, choose one, or pick a Lab
 * still, a shot's keyframe or a saved frame. Every route ends the same way:
 * the picture is in the Lab's content-addressed input store (`POST
 * /api/lab/inputs`) and the well holds its SHA-256, which is all a Lab request
 * ever carries. A saved frame ("Use this frame" on a take) is already in the
 * store, so picking one sends nothing: the listing (`GET /api/lab/inputs`)
 * names each by the Run and frame it was decoded from.
 *
 * Picking a shot keyframe copies the PICTURE and nothing else: not the shot's
 * words, cast, place or look (the Lab binds only what the artist types). The
 * project is read, never written.
 *
 * "a Lab still" shows the newest 24 and says how many there are; "Browse all
 * stills…" opens the take picker locked to finished stills, so any still the
 * Lab ever made can be the picture (2026-09-28). Either way the pick is the
 * same `POST /api/lab/inputs { fromRunId }`. Both read the one lock below, so
 * "newest 24 of N" and the picker's count agree: a succeeded image Run with no
 * output file (18 on the sandbox) is in neither, since it has no picture to use.
 */

const STILLS_LOCK = "mode:image is:succeeded is:image";

interface SavedFrameEntry {
  readonly input: LabInputView & { readonly byteLength: number | null };
  readonly origin: { readonly runId: string; readonly frame: number; readonly ptsSeconds: number | null };
  readonly onDisk: boolean;
}

interface ShotKeyframeSource {
  readonly projectId: string;
  readonly name: string;
  readonly shots: readonly { readonly shotId: string; readonly label: string; readonly keyframe: { readonly filename: string; readonly subfolder: string; readonly type: string } }[];
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}


/** One of a character's own pictures, as GET /api/characters/adopted-pictures lists it (2026-09-29: every view, uploads included). */
interface CharacterPicture {
  readonly characterId: string;
  readonly name: string;
  readonly view: string;
  readonly lookId?: string;
  readonly lookName?: string;
  readonly authority: "identity-source" | "reviewed-adoption" | "upload";
  readonly ref: { readonly filename: string; readonly subfolder?: string; readonly type?: string };
  readonly sha256: string;
}

const CHARACTER_PICTURE_WORDS: Readonly<Record<CharacterPicture["authority"], string>> = Object.freeze({
  "identity-source": "identity source",
  "reviewed-adoption": "reviewed",
  upload: "upload",
});

export function LabPictureWell({
  label,
  hint,
  value,
  onChange,
  large = false,
  step,
}: {
  label: string;
  hint: string;
  value: LabInputView | null;
  onChange: (input: LabInputView | null) => void;
  large?: boolean;
  /** The form's step number, drawn before the label as the form numbers its other steps (2026-11-15). */
  step?: number;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [picker, setPicker] = useState<"stills" | "shots" | "frames" | "characters" | null>(null);
  const [characterPictures, setCharacterPictures] = useState<CharacterPicture[] | null>(null);
  const [stills, setStills] = useState<LabRunListing[] | null>(null);
  const [stillsTotal, setStillsTotal] = useState<number | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [shots, setShots] = useState<ShotKeyframeSource[] | null>(null);
  const [frames, setFrames] = useState<SavedFrameEntry[] | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const store = async (work: () => Promise<Response>) => {
    setBusy(true);
    setError(null);
    try {
      const response = await work();
      if (!response.ok) throw new Error(await readError(response));
      const { input } = (await response.json()) as { input: LabInputView };
      onChange(input);
      setPicker(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const upload = (file: File | undefined | null) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setError("Drop a PNG, JPEG or WebP picture.");
      return;
    }
    const form = new FormData();
    form.append("file", file);
    return store(() => fetch("/api/lab/inputs", { method: "POST", body: form }));
  };

  const json = (body: unknown) => store(() => fetch("/api/lab/inputs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));

  const openPicker = async (kind: "stills" | "shots" | "frames" | "characters") => {
    if (picker === kind) { setPicker(null); return; }
    setPicker(kind);
    setError(null);
    try {
      if (kind === "stills") {
        const response = await fetch(`/api/lab/runs?lock=${encodeURIComponent(STILLS_LOCK)}&limit=24&count=1`, { cache: "no-store" });
        if (!response.ok) throw new Error(await readError(response));
        const body = (await response.json()) as { runs: LabRunListing[]; total?: number };
        setStills(body.runs);
        setStillsTotal(body.total ?? null);
      } else if (kind === "characters") {
        // The library hands its pictures over from its own routes; the Lab never reads it (tests/lab-purity.test.mjs).
        const response = await fetch("/api/characters/adopted-pictures", { cache: "no-store" });
        if (!response.ok) throw new Error(await readError(response));
        setCharacterPictures(((await response.json()) as { characters: CharacterPicture[] }).characters);
      } else if (kind === "frames") {
        const response = await fetch("/api/lab/inputs?kind=take-frame&limit=48", { cache: "no-store" });
        if (!response.ok) throw new Error(await readError(response));
        setFrames(((await response.json()) as { inputs: SavedFrameEntry[] }).inputs);
      } else {
        const response = await fetch("/api/lab/sources/keyframes", { cache: "no-store" });
        if (!response.ok) throw new Error(await readError(response));
        setShots(((await response.json()) as { projects: ShotKeyframeSource[] }).projects);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <div className="min-w-0 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          {step !== undefined && <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/50 text-2xs text-accent">{step}</span>}
          <SectionLabel>{label}</SectionLabel>
        </span>
        {value && (
          <button type="button" onClick={() => onChange(null)} className="focusable text-2xs text-danger hover:underline">
            Remove
          </button>
        )}
      </div>
      <div
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); void upload(event.dataTransfer?.files?.[0]); }}
        onPaste={(event) => { const file = event.clipboardData?.files?.[0]; if (file) { event.preventDefault(); void upload(file); } }}
        className={cn(
          "relative overflow-hidden rounded-lg border bg-bg/60",
          over ? "border-accent" : value ? "border-line" : "border-dashed border-line",
          large ? "min-h-40" : "min-h-24",
        )}
      >
        {value ? (
          <figure className="flex h-full flex-col">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={labMediaUrl(value.ref, 640)} alt={label} className={cn("w-full bg-bg object-contain", large ? "max-h-72" : "max-h-40")} />
            <figcaption className="flex flex-wrap gap-x-2 px-2 py-1 font-mono text-2xs text-muted">
              <span>sha256 {value.sha256.slice(0, 12)}</span>
              {value.width && value.height ? <span>{value.width}×{value.height}</span> : null}
            </figcaption>
          </figure>
        ) : (
          <label className={cn("flex h-full cursor-pointer flex-col items-center justify-center gap-1 px-3 py-6 text-center", busy && "opacity-60")}>
            <span className="text-xs font-semibold text-fg">{busy ? "Storing…" : "Drop a picture here, paste one, or click to choose a file"}</span>
            <span className="text-2xs text-muted">{hint}</span>
            {!busy && <span className="text-3xs text-muted/80">PNG, JPEG or WebP · or pick one you already have below</span>}
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={(event) => void upload(event.target.files?.[0])} />
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1 text-2xs">
        <span className="text-muted">{value ? "or replace it with:" : "or pick:"}</span>
        <button type="button" aria-pressed={picker === "stills"} onClick={() => void openPicker("stills")} className={cn("focusable rounded border px-1.5 py-0.5", picker === "stills" ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>
          a Lab still
        </button>
        <button type="button" aria-pressed={picker === "shots"} onClick={() => void openPicker("shots")} className={cn("focusable rounded border px-1.5 py-0.5", picker === "shots" ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>
          a shot keyframe
        </button>
        <button type="button" aria-pressed={picker === "frames"} onClick={() => void openPicker("frames")} className={cn("focusable rounded border px-1.5 py-0.5", picker === "frames" ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>
          a saved frame
        </button>
        <button type="button" aria-pressed={picker === "characters"} onClick={() => void openPicker("characters")} className={cn("focusable rounded border px-1.5 py-0.5", picker === "characters" ? "border-accent/60 text-accent" : "border-line text-muted hover:text-fg")}>
          a character
        </button>
      </div>
      {picker === "characters" && (
        <div className="max-h-64 space-y-2 overflow-y-auto rounded border border-line/70 bg-bg/40 p-1.5">
          {characterPictures === null ? <p className="text-2xs text-muted">Reading the characters' pictures…</p>
            : characterPictures.length === 0 ? <p className="text-2xs text-muted">No character has a picture of their own yet: upload one in the Canvas Studio.</p>
              : [...new Set(characterPictures.map((picture) => picture.characterId))].map((characterId) => {
                const pictures = characterPictures.filter((picture) => picture.characterId === characterId);
                return (
                  <div key={characterId} className="space-y-1">
                    <p className="truncate text-2xs font-semibold text-fg/80">{pictures[0].name}</p>
                    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                      {pictures.map((picture) => (
                        <button key={`${characterId}:${picture.view}:${picture.lookId ?? ""}`} type="button" onClick={() => void store(() => fetch(`/api/characters/${encodeURIComponent(characterId)}/lab-input`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ view: picture.view, ...(picture.lookId ? { lookId: picture.lookId } : {}), expectedSha256: picture.sha256 }) }))} disabled={busy} title={`${CHARACTER_PICTURE_WORDS[picture.authority]} · sha256 ${picture.sha256}`} className="focusable overflow-hidden rounded border border-line text-left hover:border-accent/60 disabled:opacity-50">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={labMediaUrl({ filename: picture.ref.filename, subfolder: picture.ref.subfolder ?? "", type: picture.ref.type === "input" ? "input" : "output" }, 320)} alt={`${picture.name} · ${picture.view === "look" ? `look ${picture.lookName ?? ""}` : picture.view}`} className="aspect-[3/4] w-full bg-bg object-contain" />
                          <span className="block truncate px-1 py-0.5 text-3xs text-muted">{`${picture.view === "look" ? `look · ${picture.lookName ?? ""}` : picture.view} · ${CHARACTER_PICTURE_WORDS[picture.authority]}`}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
          <p className="text-3xs text-muted/80">Only the picture comes over, copied by its exact bytes: not the character's name, words or look. The library is not changed.</p>
        </div>
      )}
      {picker === "stills" && (
        <div className="max-h-56 overflow-y-auto rounded border border-line/70 bg-bg/40 p-1.5">
          <div className="mb-1 flex items-center justify-between gap-2 text-2xs text-muted">
            <span>{stills === null ? "" : `newest ${Math.min(24, stills.length)}${stillsTotal !== null ? ` of ${stillsTotal}` : ""}`}</span>
            <button type="button" onClick={() => setBrowsing(true)} className="focusable rounded border border-line px-1.5 py-0.5 text-muted hover:text-fg">Browse all stills…</button>
          </div>
          {stills === null ? <p className="text-2xs text-muted">Reading the Lab's stills…</p>
            : stills.filter((run) => run.output?.mediaKind === "image").length === 0 ? <p className="text-2xs text-muted">No finished Lab still yet. The Image tab makes them.</p>
              : (
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                  {stills.filter((run) => run.output?.mediaKind === "image").map((run) => (
                    <button key={run.runId} type="button" onClick={() => void json({ fromRunId: run.runId })} disabled={busy} title={run.prompt} className="focusable overflow-hidden rounded border border-line hover:border-accent/60 disabled:opacity-50">
                      {/* From disk (the poster route), so the well's stills show while ComfyUI is stopped. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={labRunPosterUrl(run.runId, 320)} alt={`Lab still ${run.runId.slice(0, 8)}`} className="aspect-square w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
        </div>
      )}
      {picker === "shots" && (
        <div className="max-h-64 space-y-2 overflow-y-auto rounded border border-line/70 bg-bg/40 p-1.5">
          {shots === null ? <p className="text-2xs text-muted">Reading the projects…</p>
            : shots.length === 0 ? <p className="text-2xs text-muted">No shot has a keyframe yet.</p>
              : shots.map((project) => (
                <div key={project.projectId} className="space-y-1">
                  <p className="truncate text-2xs font-semibold text-fg/80">{project.name}</p>
                  <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                    {project.shots.map((shot) => (
                      <button key={shot.shotId} type="button" onClick={() => void json({ fromShot: { projectId: project.projectId, shotId: shot.shotId } })} disabled={busy} title={shot.label} className="focusable overflow-hidden rounded border border-line text-left hover:border-accent/60 disabled:opacity-50">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={labMediaUrl(shot.keyframe, 320)} alt={shot.label} className="aspect-video w-full object-cover" />
                        <span className="block truncate px-1 py-0.5 text-3xs text-muted">{shot.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
          <p className="text-3xs text-muted/80">Only the picture comes over: not the shot's words, cast, place or look. The project is not changed.</p>
        </div>
      )}
      {picker === "frames" && (
        <div className="max-h-56 overflow-y-auto rounded border border-line/70 bg-bg/40 p-1.5">
          {frames === null ? <p className="text-2xs text-muted">Reading the saved frames…</p>
            : frames.length === 0 ? <p className="text-2xs text-muted">No frame saved yet. Open a take and use Save frame under it.</p>
              : (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {frames.map((entry) => (
                    <button key={`${entry.input.sha256}:${entry.origin.runId}:${entry.origin.frame}`} type="button" onClick={() => { onChange({ sha256: entry.input.sha256, ref: entry.input.ref, width: entry.input.width, height: entry.input.height }); setPicker(null); }} disabled={busy || !entry.onDisk} title={`sha256 ${entry.input.sha256}`} className="focusable overflow-hidden rounded border border-line text-left hover:border-accent/60 disabled:opacity-50">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={labMediaUrl(entry.input.ref, 320)} alt={`Frame ${entry.origin.frame} of Run ${entry.origin.runId.slice(0, 8)}`} className="aspect-video w-full bg-bg object-cover" />
                      <span className="block truncate px-1 py-0.5 font-mono text-3xs text-muted">
                        {entry.onDisk ? `Run ${entry.origin.runId.slice(0, 8)} · frame ${entry.origin.frame}` : "file gone from the store"}
                      </span>
                    </button>
                  ))}
                </div>
              )}
        </div>
      )}
      {error && <p className="text-2xs text-danger">{error}</p>}
      <LabTakePicker
        open={browsing}
        pickerId="picture-well-stills"
        title={`Choose a still for ${label.toLowerCase()}`}
        lock={STILLS_LOCK}
        lockLabel="finished stills"
        max={1}
        onPick={(rows) => { if (rows[0]) void json({ fromRunId: rows[0].runId }); }}
        onClose={() => setBrowsing(false)}
      />
    </div>
  );
}
