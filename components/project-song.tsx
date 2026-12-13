"use client";
import { useEffect, useState } from "react";
import { Badge, Button, buttonClass, Select, Spinner } from "@/components/ui/primitives";
import {
  attachProjectSongFromRadio,
  attachProjectSongUpload,
  detachProjectSong,
  listRadioTracks,
  setProjectSongAmbienceGain,
  type ProjectAudioSlot,
  type RadioTrack,
} from "@/lib/api-client";
import { AMBIENCE_UNDER_SONG_LEVELS, projectSongAmbienceGain } from "@/lib/projects/project-song";
import { formatClock } from "@/lib/utils";
import type { Project } from "@/lib/projects/types";

/**
 * THE PROJECT SONG CONTROL: attach one track, see it, detach it.
 *
 * One component, mounted twice -- on the board's animatic (pre-render, where
 * the cut is judged) and on the timeline's transport (post-render, where the
 * master is assembled) -- so the two surfaces cannot disagree about what the
 * song is. Two ways in: pick a track off the local radio shelf, or upload a
 * file. Both land in the same place and are measured the same way; see
 * `lib/projects/project-song.ts`.
 *
 * Nothing here analyses the audio. The owner's rule (2026-09-01) for the
 * music-video work is "what LTX 2.5 does natively, plus ffmpeg", and a song
 * lane needs neither BPM nor sections nor stems to do its job: be the clock
 * the board is cut to, and the audio the master carries.
 */
/** The nearest offered level for a stored gain, so an old or hand-set value still selects something. */
function levelId(gain: number): string {
  let best: (typeof AMBIENCE_UNDER_SONG_LEVELS)[number] = AMBIENCE_UNDER_SONG_LEVELS[0];
  for (const level of AMBIENCE_UNDER_SONG_LEVELS) {
    if (Math.abs(level.gain - gain) < Math.abs(best.gain - gain)) best = level;
  }
  return best.id;
}

export function ProjectSong({
  project,
  onChanged,
  slot = "song",
  variant = "inline",
  emptyWords,
}: {
  project: Project;
  onChanged: (project: Project) => void;
  /**
   * Which slot this control edits. The voiceover is the same measured-file
   * record on a second slot, mixed OVER the bed at export; it has no radio
   * shelf (a narration is never on the playlist) and no level under it.
   */
  slot?: ProjectAudioSlot;
  /**
   * "inline" is one wrapped line (the board's animatic, the timeline). "row" is the Brief step's layout: what is
   * attached, or a sentence saying nothing is, on its own line, with the actions on the line under it.
   */
  variant?: "inline" | "row";
  /** The row layout's sentence when nothing is attached (a Film's "No music, and it is optional"); defaults per slot. */
  emptyWords?: string;
}) {
  const song = project[slot] ?? null;
  const isSong = slot === "song";
  const [tracks, setTracks] = useState<RadioTrack[] | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* The shelf is listed only while there is something to pick. */
  useEffect(() => {
    if (song || !isSong) return;
    let alive = true;
    listRadioTracks()
      .then((list) => { if (alive) setTracks(list); })
      .catch(() => { if (alive) setTracks([]); });
    return () => { alive = false; };
  }, [song, isSong]);

  async function run(action: () => Promise<Project>) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await action());
      setPick("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change the song.");
    } finally {
      setBusy(false);
    }
  }

  const row = variant === "row";
  if (song) {
    const what = <>
        {!row && <span className="text-accent" aria-hidden>{isSong ? "♪" : "🎙"}</span>}
        <span className={row ? "min-w-0 max-w-full truncate text-sm font-medium text-fg" : "max-w-[18rem] truncate font-medium text-fg"} title={song.name}>{song.name}</span>
        <Badge tone="muted">{formatClock(song.durationSeconds)}</Badge>
        <span className="text-muted">{song.source === "radio" ? "from the radio shelf" : isSong ? "uploaded" : "voiceover, uploaded"}</span>
      </>;
    const controls = <>
        {isSong && <label className="flex items-center gap-1 text-muted">
          <span>clip audio</span>
          <Select
            aria-label="How loud a kept clip's own audio sits under the song"
            value={levelId(projectSongAmbienceGain(song))}
            disabled={busy}
            onChange={(event) => {
              const level = AMBIENCE_UNDER_SONG_LEVELS.find((l) => l.id === event.target.value);
              if (level) void run(() => setProjectSongAmbienceGain(project.id, level.gain));
            }}
            size="sm" inline
            title="Applies to shots that keep their clip's audio; the song ducks it"
          >
            {AMBIENCE_UNDER_SONG_LEVELS.map((level) => (
              <option key={level.id} value={level.id}>{level.label}</option>
            ))}
          </Select>
        </label>}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          title={isSong ? "Detach the song from this project" : "Detach the voiceover from this project"}
          onClick={() => void run(() => detachProjectSong(project.id, slot))}
        >
          {busy ? <Spinner /> : "Detach"}
        </Button>
        {error && <span className="text-danger">{error}</span>}
      </>;
    return row
      ? <div className="space-y-2 text-meta"><div className="flex min-w-0 flex-wrap items-center gap-2">{what}</div><div className="flex flex-wrap items-center gap-2">{controls}</div></div>
      : <div className="flex flex-wrap items-center gap-2 text-meta">{what}{controls}</div>;
  }

  const shelfEmpty = tracks !== null && tracks.length === 0;
  const picked = tracks?.find((track) => track.file === pick) ?? null;
  const status = row
    ? <p className="text-sm text-muted">{emptyWords ?? (isSong ? "No song yet. Pick one from the radio shelf or upload your own." : "No voiceover yet. Upload a narration if the film has one.")}</p>
    : <span className="text-muted">{isSong ? "No song yet." : "No voiceover yet."}</span>;
  const actions = <>
      {isSong && <Select
        aria-label="Pick a track from the radio shelf"
        value={pick}
        disabled={busy || tracks === null || shelfEmpty}
        onChange={(event) => setPick(event.target.value)}
        size="sm" inline className="max-w-[16rem]"
      >
        <option value="">
          {tracks === null
            ? "Loading the radio shelf…"
            : shelfEmpty
              ? "The radio shelf is empty"
              : `Pick from the radio shelf (${tracks.length})…`}
        </option>
        {tracks?.map((track) => (
          <option key={track.file} value={track.file}>{track.title}</option>
        ))}
      </Select>}
      {/* Shown once a track is picked, named after it: a greyed "Use this track" read as broken (owner, 2026-11-16). */}
      {isSong && picked && <Button
        size="sm"
        variant="primary"
        disabled={busy}
        title="Copy this shelf track under the project and measure it"
        onClick={() => void run(() => attachProjectSongFromRadio(project.id, picked.file))}
      >
        {`Use “${picked.title}”`}
      </Button>}
      <label className={buttonClass("subtle", "sm", "cursor-pointer")}>
        {isSong ? "Upload a track" : "Upload a narration"}
        <input
          type="file"
          accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a"
          className="hidden"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void run(() => attachProjectSongUpload(project.id, file, slot));
          }}
        />
      </label>
      {busy && <Spinner />}
      {error && <span className="text-danger">{error}</span>}
    </>;
  return row
    ? <div className="space-y-2 text-meta">{status}<div className="flex flex-wrap items-center gap-2">{actions}</div></div>
    : <div className="flex flex-wrap items-center gap-2 text-meta">{status}{actions}</div>;
}
