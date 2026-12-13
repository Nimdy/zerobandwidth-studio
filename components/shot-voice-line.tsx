"use client";

import { useEffect, useMemo, useState } from "react";
import type { Project, Shot, Voice } from "@/lib/projects/types";
import { clearShotVoiceLine, listVoices, setShotVoiceLine, speakVoiceLine, viewUrl } from "@/lib/api-client";
import { Button, Select, Spinner } from "@/components/ui/primitives";
import { shotClipSpeaksLine, VOICE_LINE_DEFAULT_OFFSET_SECONDS } from "@/lib/projects/voice-line";

/**
 * THE SHOT'S LINE (2026-09-29, MEASURED_REFERENCE §8ck).
 *
 * Picks a line from a cast member's Voice Library, or speaks a new one in a
 * voice designed for them, and puts it on this shot. The clip then renders on
 * the audio-to-video lane against the line instead of the song, and the export
 * plays the line over the song. Measured: the voice drives the mouth, silence
 * closes it, and quoting the line in the words adds nothing, so this panel adds
 * nothing to the words. It says who talks only through the words the artist
 * writes: in a two-shot, "the woman on the right talks" made her talk and him
 * listen.
 */
export function ShotVoiceLine({
  project,
  shot,
  disabled,
  onUpdated,
}: {
  project: Project;
  shot: Shot;
  disabled?: boolean;
  onUpdated: (shot: Shot, project: Project) => void;
}) {
  const speakers = useMemo(() => {
    const descriptors = project.castDescriptors ?? {};
    const ids = (shot.castMemberIds?.length ? shot.castMemberIds : Object.keys(descriptors)).filter((id) => descriptors[id]);
    return ids.map((id) => ({ id, name: descriptors[id].name }));
  }, [project.castDescriptors, shot.castMemberIds]);
  const [speakerId, setSpeakerId] = useState<string>(() => speakers[0]?.id ?? "");
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [bound, setBound] = useState<Voice | null>(null);
  const [voiceId, setVoiceId] = useState<string>("");
  const [recipeFrom, setRecipeFrom] = useState<string>("");
  const [text, setText] = useState("");
  const [offset, setOffset] = useState<number>(shot.voiceLine?.offsetSeconds ?? VOICE_LINE_DEFAULT_OFFSET_SECONDS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!speakerId && speakers.length > 0) setSpeakerId(speakers[0].id);
  }, [speakerId, speakers]);

  useEffect(() => {
    if (!speakerId) return;
    let live = true;
    setVoices(null);
    listVoices(speakerId)
      .then((list) => { if (live) setVoices(list); })
      .catch((e) => { if (live) { setVoices([]); setError(e instanceof Error ? e.message : "Could not read the Voice Library."); } });
    return () => { live = false; };
  }, [speakerId]);

  /* The bound line is read from the whole library: its speaker may not be the one selected. */
  useEffect(() => {
    const id = shot.voiceLine?.voiceId;
    if (!id) { setBound(null); return; }
    let live = true;
    listVoices()
      .then((all) => { if (live) setBound(all.find((voice) => voice.id === id) ?? null); })
      .catch(() => { if (live) setBound(null); });
    return () => { live = false; };
  }, [shot.voiceLine?.voiceId]);

  const designed = (voices ?? []).filter((voice) => voice.recipe);

  async function useLine(id: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await setShotVoiceLine(project.id, shot.id, { voiceId: id, offsetSeconds: offset });
      onUpdated(result.shot, result.project);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The line could not be set.");
    } finally {
      setBusy(false);
    }
  }

  async function speakAndUse() {
    const recipeVoice = designed.find((voice) => voice.id === recipeFrom);
    if (!recipeVoice?.recipe || !text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const voice = await speakVoiceLine({ characterId: speakerId, text: text.trim(), recipe: recipeVoice.recipe });
      setVoices((list) => [voice, ...(list ?? [])]);
      setText("");
      const result = await setShotVoiceLine(project.id, shot.id, { voiceId: voice.id, offsetSeconds: offset });
      onUpdated(result.shot, result.project);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The line could not be spoken.");
    } finally {
      setBusy(false);
    }
  }

  async function removeLine() {
    setBusy(true);
    setError(null);
    try {
      const result = await clearShotVoiceLine(project.id, shot.id);
      onUpdated(result.shot, result.project);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The line could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  const locked = disabled || busy;
  const staleClip = !!shot.voiceLine && !!shot.clip && !shotClipSpeaksLine(shot);

  return (
    <div className="space-y-1.5 rounded border border-line/50 bg-black/20 p-2" data-testid="shot-voice-line">
      <div className="flex items-center gap-2">
        <span className="text-2xs uppercase tracking-wider text-muted">Line</span>
        {busy && <Spinner />}
      </div>
      <p className="text-2xs text-muted">
        The shot speaks a line from the Voice Library. Its clip renders on audio to video (DGX Spark) against the line
        instead of the song, and the film plays the line over the song. Say who talks in the motion words: in a two-shot only the person named there talks, and only in a voice that fits them.
      </p>
      {shot.voiceLine && (
        <div className="space-y-1">
          <p className="text-meta">
            Speaks{" "}
            <span className="text-fg">{bound ? `“${bound.text ?? bound.label}”` : "a line that is no longer in the Voice Library"}</span>
            {bound ? ` · ${bound.durationSec.toFixed(2)} s` : ""} · from {shot.voiceLine.offsetSeconds.toFixed(2)} s
          </p>
          {bound && <audio controls preload="none" src={viewUrl(bound.audio)} className="h-8 w-full" />}
          {staleClip && <p className="text-meta text-warm">This clip was made before this line. Render the clip again to hear it spoken.</p>}
          <Button size="sm" variant="ghost" disabled={locked} onClick={() => void removeLine()}>
            Take the line off
          </Button>
        </div>
      )}
      {speakers.length === 0 ? (
        <p className="text-meta text-muted">Cast someone in this shot to give it a line.</p>
      ) : (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={speakerId} size="xs" inline className="w-40" disabled={locked} onChange={(e) => setSpeakerId(e.target.value)}>
              {speakers.map((speaker) => (
                <option key={speaker.id} value={speaker.id}>{speaker.name}</option>
              ))}
            </Select>
            <label className="flex items-center gap-1 text-meta text-muted">
              starts at
              <input
                type="number"
                min={0}
                step={0.05}
                value={offset}
                disabled={locked}
                onChange={(e) => setOffset(Math.max(0, Number(e.target.value) || 0))}
                className="focusable w-16 rounded border border-line/60 bg-transparent px-1 text-meta"
              />
              s
            </label>
          </div>
          {voices === null ? (
            <Spinner />
          ) : voices.length === 0 ? (
            <p className="text-meta text-muted">No lines yet. Design a voice for them in the Canvas Studio (Voice Library), then speak a line here.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Select value={voiceId} size="xs" inline className="w-64" disabled={locked} onChange={(e) => setVoiceId(e.target.value)}>
                <option value="">Choose a line…</option>
                {voices.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {(voice.text ?? voice.label).slice(0, 60)} · {voice.durationSec.toFixed(1)} s
                  </option>
                ))}
              </Select>
              <Button size="sm" variant="subtle" disabled={locked || !voiceId} onClick={() => void useLine(voiceId)}>
                Use this line
              </Button>
            </div>
          )}
          {designed.length > 0 && (
            <div className="space-y-1">
              <textarea
                value={text}
                disabled={locked}
                onChange={(e) => setText(e.target.value)}
                rows={2}
                placeholder="A new line, in their words"
                className="focusable w-full rounded border border-line/60 bg-transparent p-1 text-meta"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Select value={recipeFrom} size="xs" inline className="w-56" disabled={locked} onChange={(e) => setRecipeFrom(e.target.value)}>
                  <option value="">In the voice of…</option>
                  {designed.map((voice) => (
                    <option key={voice.id} value={voice.id}>{voice.label}</option>
                  ))}
                </Select>
                <Button size="sm" variant="subtle" disabled={locked || !text.trim() || !recipeFrom} onClick={() => void speakAndUse()}>
                  Speak it and use it
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-meta text-danger">{error}</p>}
    </div>
  );
}
