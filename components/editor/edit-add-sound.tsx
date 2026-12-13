"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Select, Spinner, overlaySurface } from "@/components/ui/primitives";
import { EDIT_SOUND_ROLES, type EditSoundRole } from "@/lib/projects/edit-add-sound";
import { cn } from "@/lib/utils";

type RadioTrack = { readonly file: string; readonly title: string };
/** Minutes and seconds, as the artist reads the playhead. */
const clock = (frames: number, fps: number) => { const seconds = Math.floor(frames / Math.max(1, fps)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; };

/**
 * ADD SOUND (owner, 2026-12-08: "somebody could use a speech instead or a voice recording or whatever"): what the sound is
 * (Music, Voice, Effect: the track it goes on), where it comes from (a ZB Radio track, or any file the artist has), and
 * where it starts (the film's start or the playhead). One press stores it, brings it into the cut and places it as one
 * undoable edit; the project's song is never set, so a Film stays a Film. No GPU.
 */
export function EditAddSound({ frame, fps, busy, onAdd }: {
  frame: number;
  fps: number;
  busy: boolean;
  onAdd: (input: { readonly role: EditSoundRole; readonly atFrame: number; readonly file?: File; readonly radio?: string }) => Promise<string>;
}) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<EditSoundRole>("music");
  const [from, setFrom] = useState<"radio" | "file">("radio");
  const [tracks, setTracks] = useState<readonly RadioTrack[] | null>(null);
  const [radio, setRadio] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [at, setAt] = useState<"start" | "playhead">("start");
  const [pressing, setPressing] = useState(false);
  const [note, setNote] = useState<{ readonly tone: "good" | "danger"; readonly text: string } | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!open || tracks) return;
    let live = true;
    void fetch("/api/radio", { cache: "no-store" }).then((response) => response.json())
      .then((body: { tracks?: RadioTrack[] }) => { if (live) setTracks(body.tracks ?? []); })
      .catch(() => { if (live) setTracks([]); });
    return () => { live = false; };
  }, [open, tracks]);
  /* A voice or an effect usually lands at a moment; music usually starts with the film. */
  useEffect(() => { setAt(role === "music" ? "start" : "playhead"); }, [role]);
  const chosen = EDIT_SOUND_ROLES.find((row) => row.id === role)!;
  const ready = from === "radio" ? !!radio : !!file;

  async function add() {
    if (!ready || pressing) return;
    setPressing(true); setNote(null);
    try {
      const words = await onAdd({ role, atFrame: at === "start" ? 0 : frame, ...(from === "radio" ? { radio } : { file: file! }) });
      setNote({ tone: "good", text: words });
      setFile(null);
    } catch (cause) { setNote({ tone: "danger", text: cause instanceof Error ? cause.message : "The sound was not added." }); }
    finally { setPressing(false); }
  }

  return <div className="relative">
    <Button size="sm" variant="ghost" aria-haspopup="dialog" aria-expanded={open} title="Music, a speech, a voice recording or an effect, into this cut" onClick={() => setOpen((value) => !value)}>♫ Add sound ▸</Button>
    {open && <section role="dialog" aria-label="Add sound to the cut" data-add-sound="" className={cn(overlaySurface(), "absolute right-0 top-full z-40 mt-2 w-[min(380px,90vw)] space-y-3 p-3 text-xs")}>
      <div className="flex items-center justify-between"><p className="text-sm font-semibold text-fg">Add sound to the cut</p>
        <Button size="xs" variant="ghost" aria-label="Close Add sound" onClick={() => setOpen(false)}>✕</Button></div>
      <div className="space-y-1"><p className="text-muted">What is it?</p>
        <div className="flex gap-1">{EDIT_SOUND_ROLES.map((row) => <Button key={row.id} size="xs" variant="chip" selected={role === row.id} onClick={() => setRole(row.id)}>{row.label}</Button>)}</div>
        <p className="text-2xs text-muted">{`${chosen.words} It goes on ${chosen.trackLabel}.`}</p></div>
      <div className="space-y-1"><p className="text-muted">From</p>
        <div className="flex gap-1">
          <Button size="xs" variant="chip" selected={from === "radio"} onClick={() => setFrom("radio")}>ZB Radio</Button>
          <Button size="xs" variant="chip" selected={from === "file"} onClick={() => setFrom("file")}>A file of mine</Button>
        </div>
        {from === "radio" ? <Select aria-label="A track from ZB Radio" value={radio} disabled={!tracks?.length} onChange={(event) => setRadio(event.target.value)}>
          <option value="">{tracks === null ? "Loading ZB Radio…" : tracks.length ? `Choose a track (${tracks.length})…` : "ZB Radio is empty"}</option>
          {(tracks ?? []).map((track) => <option key={track.file} value={track.file}>{track.title}</option>)}</Select>
          : <div className="flex items-center gap-2">
            <Button size="xs" onClick={() => input.current?.click()}>{file ? "Choose another file" : "Choose a sound file"}</Button>
            <span className="min-w-0 truncate text-2xs text-muted" title={file?.name}>{file?.name ?? "mp3, wav, flac, ogg or m4a: a song, a speech, a recording"}</span>
            <input ref={input} aria-label="A sound file of mine" type="file" accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a" className="sr-only"
              onChange={(event) => { setFile(event.target.files?.[0] ?? null); event.target.value = ""; }} />
          </div>}
      </div>
      <div className="space-y-1"><p className="text-muted">Starts</p>
        <div className="flex gap-1">
          <Button size="xs" variant="chip" selected={at === "start"} onClick={() => setAt("start")}>With the film</Button>
          <Button size="xs" variant="chip" selected={at === "playhead"} onClick={() => setAt("playhead")}>{`At the playhead · ${clock(frame, fps)}`}</Button>
        </div></div>
      <Button size="sm" variant="primary" disabled={busy || pressing || !ready} onClick={() => void add()}>{pressing ? <Spinner /> : null}{`Add to ${chosen.trackLabel}`}</Button>
      <p className="text-2xs text-muted">One edit you can undo. The file is kept byte for byte; your project&apos;s song is not changed. No GPU.</p>
      {note && <p role={note.tone === "danger" ? "alert" : "status"} className={cn("text-2xs", note.tone === "good" ? "text-good" : "text-danger")}>{note.text}</p>}
    </section>}
  </div>;
}
