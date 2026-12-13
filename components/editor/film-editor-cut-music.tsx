"use client";

import { useEffect, useRef } from "react";
import { viewUrl } from "@/lib/api-client";
import type { EditSequencePlan } from "@/lib/projects/edit-sequence";
import { filmEditorCutSoundsAt, type FilmEditorCutSound } from "@/lib/projects/film-editor-model";

/** Further apart than this, a playing sound is moved to where the cut has it; closer, it plays on (no stutter). */
const RESYNC_SECONDS = 0.3;

/**
 * THE CUT'S OWN SOUNDS PLAY IN THE EDITOR (owner, 2026-12-09). A song added in the cut plays under the film's clock as the
 * cut's sampler has it at that moment: where in the sound, and how loud after its fades, its track's level, mute, solo and
 * ducking. A silent one loads nothing. Only at 1× forward, as the song bed plays; the shuttle's other rates are silent.
 */
export function FilmEditorCutMusic({ plan, sounds, clock, playing }: {
  readonly plan: EditSequencePlan | null;
  readonly sounds: readonly FilmEditorCutSound[];
  readonly clock: number;
  readonly playing: boolean;
}) {
  const audible = sounds.filter((sound) => !sound.silent);
  const elements = useRef(new Map<string, HTMLAudioElement>());
  const ids = new Set(audible.map((sound) => sound.id));
  const layers = playing ? filmEditorCutSoundsAt(plan, ids, clock) : [];
  const key = layers.map((layer) => `${layer.id}:${layer.gain.toFixed(3)}:${Math.round(layer.sourceSeconds / RESYNC_SECONDS)}`).join("|");
  useEffect(() => {
    const now = new Map(layers.map((layer) => [layer.id, layer]));
    for (const [id, audio] of elements.current) {
      const layer = now.get(id);
      if (!layer) { if (!audio.paused) audio.pause(); continue; }
      audio.volume = Math.max(0, Math.min(1, layer.gain));
      if (Math.abs(audio.currentTime - layer.sourceSeconds) > RESYNC_SECONDS) audio.currentTime = layer.sourceSeconds;
      if (audio.paused) void audio.play().catch(() => undefined);
    }
    // `layers` is read through `key`, which changes whenever what should be heard does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, playing]);
  useEffect(() => () => { for (const audio of elements.current.values()) audio.pause(); }, []);
  return <>{audible.map((sound) => <audio key={sound.id} data-film-cut-sound-player={sound.id} src={viewUrl(sound.ref)} preload="metadata" className="hidden"
    ref={(element) => { if (element) elements.current.set(sound.id, element); else elements.current.delete(sound.id); }} />)}</>;
}
