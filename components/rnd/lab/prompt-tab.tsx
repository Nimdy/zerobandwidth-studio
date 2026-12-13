"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl, randomLabSeed, utf8ByteLength } from "@/lib/lab/lab-view";
import {
  LAB_DESCRIBE_CLIP_FRAMES_DEFAULT,
  LAB_PROMPT_PRESETS,
  LAB_TEXT_ENGINE_LABELS,
  LAB_TEXT_TASKS,
  type LabPromptPreset,
  type LabTextEngine,
  type LabTextTask,
} from "@/lib/lab/prompt-presets";
import type { LabTextRunRecord } from "@/lib/lab/lab-text-store";
import { uploadLabInput, type LabStoredInput } from "@/lib/lab/lab-upload-client";
import { SECTION_LABEL, SectionLabel, Select } from "@/components/ui/primitives";
import { useRolledSeed } from "@/components/rnd/lab/use-rolled-seed";

/**
 * PROMPT: prompt to prompt, picture to prompt, clip to prompt. "How do we
 * reproduce that?" for pictures that came from somewhere else.
 *
 * The model's whole instruction is on the page, editable, and recorded with
 * its SHA-256, the sampling parameters, the seed, the input and the answer
 * (`lab_text_runs`). The answer ONLY FILLS A BOX: "Use in Image", "Use in
 * Image → Video", "Use in Text → Video" and "Use in Video → Video" put it in
 * that tab's prompt box, where the artist reads it, edits it and presses
 * Render. (Video → Video's box is an effect's instruction, its trained word;
 * a description of a picture or a clip is rendered from the other three.)
 * Nothing is bound to a render from here, and
 * the brains run on the CPU: no GPU job is made.
 *
 * The 35B planner answers only while it is loaded; the guardian releases it
 * for every still and clip, so the tab says so and uses the 4B instead of
 * waiting or starting it.
 *
 * IN STEPS, FOR A FIRST VISIT (2026-11-15): one sentence on what the tab does,
 * then what to do, what to give it and what kind of words, with the exact
 * instruction, the engine and the sampling under "Advanced" (still all on the
 * page, and the summary says when the instruction was edited). The button
 * lights only when the request is complete, and the line above it always says
 * what is missing. The empty answer and history say what will appear there.
 */

interface PromptState {
  readonly presets: readonly LabPromptPreset[];
  readonly health: Readonly<Record<LabTextEngine, boolean>>;
  readonly runs: readonly LabTextRunRecord[];
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

export type LabPromptDestination = "image" | "i2v" | "t2v" | "video";

/**
 * A record's words as the tab shows them. A failed record leads with why it failed; a Word test reading that stopped
 * short also keeps what the reader had written (`LabPromptError.partial`), shown after it and never handed on.
 */
function recordText(run: LabTextRunRecord): string {
  if (run.status !== "failed") return run.output ?? "";
  return [run.error, run.output ? `What it had written before it stopped:\n${run.output}` : null].filter(Boolean).join("\n\n");
}

const DESTINATION_LABEL: Readonly<Record<LabPromptDestination, string>> = Object.freeze({
  image: "Image",
  i2v: "Image → Video",
  t2v: "Text → Video",
  video: "Video → Video",
});

export function LabPromptTab({
  onUseInImage,
  onUseInImageToVideo,
  onUseInTextToVideo,
  onUseInVideo,
}: {
  onUseInImage: (text: string) => void;
  /** Image → Video's box: what should happen, over the start picture. */
  onUseInImageToVideo?: (text: string) => void;
  /** Text → Video's box: the whole shot in words. */
  onUseInTextToVideo?: (text: string) => void;
  /** Video → Video's box, which holds an effect's instruction. */
  onUseInVideo: (text: string) => void;
}) {
  const [state, setState] = useState<PromptState | null>(null);
  const [task, setTask] = useState<LabTextTask>("describe-image");
  const [presetId, setPresetId] = useState<string>(LAB_PROMPT_PRESETS.find((preset) => preset.task === "describe-image")!.id);
  const [instruction, setInstruction] = useState<string>(LAB_PROMPT_PRESETS.find((preset) => preset.task === "describe-image")!.instruction);
  const [engine, setEngine] = useState<LabTextEngine>("vlm");
  const [text, setText] = useState("");
  const [input, setInput] = useState<LabStoredInput | null>(null);
  const [frames, setFrames] = useState(LAB_DESCRIBE_CLIP_FRAMES_DEFAULT);
  const [temperature, setTemperature] = useState(0.2);
  const [maxTokens, setMaxTokens] = useState(500);
  /* Rolled per mount, and null until hydrated: the server's roll is never printed (use-rolled-seed.ts). */
  const [seed, setSeed] = useRolledSeed(() => randomLabSeed());
  const [uploading, setUploading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<LabTextRunRecord | null>(null);
  const [handed, setHanded] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const load = async () => {
    try {
      const response = await fetch("/api/lab/prompt", { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      setState((await response.json()) as PromptState);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  useEffect(() => { void load(); }, []);

  const presets = (state?.presets ?? LAB_PROMPT_PRESETS).filter((preset) => preset.task === task);
  const preset = presets.find((entry) => entry.id === presetId) ?? presets[0] ?? null;
  const taskDefinition = LAB_TEXT_TASKS.find((entry) => entry.id === task)!;
  const edited = preset ? instruction !== preset.instruction : false;

  const applyPreset = (next: LabPromptPreset) => {
    setPresetId(next.id);
    setInstruction(next.instruction);
    setTemperature(next.temperature);
    setMaxTokens(next.maxTokens);
  };

  const chooseTask = (next: LabTextTask) => {
    setTask(next);
    setInput(null);
    setAnswer(null);
    const first = (state?.presets ?? LAB_PROMPT_PRESETS).find((entry) => entry.task === next);
    if (first) applyPreset(first);
    const engines = LAB_TEXT_TASKS.find((entry) => entry.id === next)!.engines;
    /* The planner is used only while it is loaded; otherwise the 4B, visibly. */
    setEngine(engines.includes("planner") && state?.health.planner ? "planner" : engines[0]);
  };

  const store = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const stored = await uploadLabInput(file);
      const want = task === "describe-clip" ? "video" : "image";
      if (stored.mediaKind !== want) throw new Error(`This task describes a ${want === "video" ? "clip" : "picture"}.`);
      setInput(stored);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const body = preset && seed !== null ? {
    task,
    presetId: preset.id,
    presetVersion: preset.version,
    instruction,
    engine,
    input: task === "rewrite"
      ? { kind: "text", text }
      : task === "describe-image"
        ? { kind: "image", sha256: input?.sha256 ?? "" }
        : { kind: "clip", sha256: input?.sha256 ?? "", frames },
    temperature,
    maxTokens,
    seed,
  } : null;
  /* What step 2 still needs is an instruction, not a fault: it is said in the muted tone, a refusal in the warm one. */
  const inputMissing = task === "rewrite" ? text.trim().length === 0 : !input;
  const refusal = !preset ? "No instruction for this task."
    : task === "rewrite" && text.trim().length === 0 ? "Type the words to rewrite (step 2)."
      : task !== "rewrite" && !input ? `Add the ${task === "describe-clip" ? "clip" : "picture"} to describe (step 2).`
        : instruction.trim().length === 0 ? "The instruction is empty: put the preset back under Advanced."
          : state && !state.health[engine] ? `${LAB_TEXT_ENGINE_LABELS[engine]} is not answering right now${taskDefinition.engines.some((other) => other !== engine && state.health[other]) ? "; choose another engine under Advanced" : ""}.`
            : null;

  const run = async () => {
    if (!body || refusal) return;
    setRunning(true);
    setError(null);
    setHanded(null);
    try {
      const response = await fetch("/api/lab/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = (await response.json().catch(() => null)) as { run?: LabTextRunRecord; error?: string } | null;
      if (payload?.run) setAnswer(payload.run);
      if (!response.ok) throw new Error(payload?.error ?? `The request answered ${response.status}.`);
      void load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRunning(false);
    }
  };

  const destinations: readonly [LabPromptDestination, ((text: string) => void) | undefined][] = [
    ["image", onUseInImage],
    ["i2v", onUseInImageToVideo],
    ["t2v", onUseInTextToVideo],
    ["video", onUseInVideo],
  ];
  const hand = (where: LabPromptDestination) => {
    if (answer?.status !== "succeeded" || !answer.output) return;
    destinations.find(([id]) => id === where)?.[1]?.(answer.output);
    setHanded(where);
  };

  return (
    <div className="space-y-3">
      <p className="max-w-4xl text-meta leading-relaxed text-fg/90">
        Turn a picture or a clip into words that could make it again, or tidy words you wrote.
        <span className="text-muted"> The answer only fills another tool&apos;s prompt box, for you to read and edit there; nothing is rendered from here, and it runs on the CPU, so the GPU queue is not touched.</span>
      </p>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
        <section className="min-w-0 space-y-4 rounded-lg border border-line bg-panel/60 p-3">
          <Step n={1} title="What to do">
            <div role="radiogroup" aria-label="What to do" className="grid grid-cols-3 gap-1">
              {LAB_TEXT_TASKS.map((entry) => (
                <button key={entry.id} type="button" role="radio" aria-checked={task === entry.id} onClick={() => chooseTask(entry.id)} className={cn("focusable rounded-md border px-2 py-1.5 text-meta font-semibold", task === entry.id ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>
                  {entry.label}
                </button>
              ))}
            </div>
          </Step>

          <Step n={2} title={task === "rewrite" ? "Your words" : task === "describe-clip" ? "The clip" : "The picture"}>
            {task === "rewrite" ? (
              <div className="space-y-1">
                <label htmlFor="lab-prompt-text" className="sr-only">Your words</label>
                <textarea id="lab-prompt-text" value={text} onChange={(event) => setText(event.target.value)} rows={5} placeholder="Type or paste the words to rewrite" className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 text-sm text-fg placeholder:text-muted" />
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  {input && (task === "describe-clip" ? (
                    <video src={labMediaUrl(input.ref)} muted playsInline preload="metadata" className="h-24 rounded border border-line bg-black" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={labMediaUrl(input.ref, 320)} alt="The picture to describe" className="h-24 rounded border border-line object-contain" />
                  ))}
                  <label className={cn("flex h-24 w-32 cursor-pointer flex-col items-center justify-center rounded border border-dashed border-line text-center text-2xs text-muted hover:border-line-strong hover:text-fg", uploading && "opacity-50")}>
                    {uploading ? "Storing…" : input ? "Replace" : task === "describe-clip" ? "Add a clip" : "Add a picture"}
                    <input ref={fileInput} type="file" accept={task === "describe-clip" ? "video/mp4,video/quicktime,video/x-matroska,video/webm,video/x-m4v,.mkv,.m4v" : "image/png,image/jpeg,image/webp"} className="sr-only" disabled={uploading} onChange={(event) => void store(event.target.files?.[0])} />
                  </label>
                </div>
                {task === "describe-clip" && (
                  <label className="flex items-center gap-2 text-meta text-muted">
                    Frames sampled
                    <Select aria-label="Frames sampled from the clip" value={frames} onChange={(event) => setFrames(Number(event.target.value))} size="xs" inline>
                      {[3, 4, 6, 8, 12].map((count) => <option key={count} value={count}>{count}</option>)}
                    </Select>
                  </label>
                )}
              </div>
            )}
          </Step>

          <Step n={3} title="What kind of words">
            <label htmlFor="lab-prompt-preset" className="sr-only">Instruction</label>
            <Select id="lab-prompt-preset" value={preset?.id ?? ""} onChange={(event) => { const next = presets.find((entry) => entry.id === event.target.value); if (next) applyPreset(next); }} size="sm">
              {presets.map((entry) => <option key={entry.id} value={entry.id}>{entry.label} · v{entry.version}</option>)}
            </Select>
            {preset && <p className="text-2xs text-muted">{preset.note}</p>}
          </Step>

          <details className="rounded border border-line/70 bg-bg/40">
            <summary className="cursor-pointer px-2 py-1.5 text-meta text-muted">
              <span>Advanced · the engine, sampling and the exact instruction</span>{edited && <span className="text-warm"> (edited)</span>}
            </summary>
            <div className="space-y-3 px-2 pb-2">
              <div className="space-y-1">
                <p className={SECTION_LABEL}>The instruction the model receives</p>
                <textarea aria-label="The instruction the model receives" value={instruction} onChange={(event) => setInstruction(event.target.value)} rows={6} className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 font-mono text-meta leading-relaxed text-fg" />
                <div className="flex items-center gap-2 text-2xs text-muted">
                  <span>{utf8ByteLength(instruction)} bytes{edited ? " · edited" : ` · preset v${preset?.version ?? "?"}, as written`}</span>
                  {edited && preset && (
                    <button type="button" onClick={() => setInstruction(preset.instruction)} className="focusable rounded border border-line px-1.5 py-0.5 hover:text-fg">Back to the preset</button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <label htmlFor="lab-prompt-engine" className={SECTION_LABEL}>Engine</label>
                  <Select id="lab-prompt-engine" value={engine} onChange={(event) => setEngine(event.target.value as LabTextEngine)} size="xs" inline>
                    {taskDefinition.engines.map((entry) => (
                      <option key={entry} value={entry} disabled={state ? !state.health[entry] : false}>
                        {LAB_TEXT_ENGINE_LABELS[entry]}{state && !state.health[entry] ? (entry === "planner" ? " · not loaded (released for renders)" : " · not answering") : ""}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="lab-prompt-temperature" className={SECTION_LABEL}>Temperature</label>
                  <input id="lab-prompt-temperature" type="number" min={0} max={2} step={0.05} value={temperature} onChange={(event) => setTemperature(Number(event.target.value))} className="focusable w-20 rounded-md border border-line bg-panel-2 px-2 py-1 text-meta text-fg" />
                </div>
                <div className="space-y-1">
                  <label htmlFor="lab-prompt-max" className={SECTION_LABEL}>Max tokens</label>
                  <input id="lab-prompt-max" type="number" min={16} max={2000} step={50} value={maxTokens} onChange={(event) => setMaxTokens(Math.floor(Number(event.target.value) || 0))} className="focusable w-24 rounded-md border border-line bg-panel-2 px-2 py-1 text-meta text-fg" />
                </div>
                <div className="space-y-1">
                  <label htmlFor="lab-prompt-seed" className={SECTION_LABEL}>Seed</label>
                  <div className="flex items-center gap-1">
                    <input id="lab-prompt-seed" type="number" min={0} max={2147483647} value={seed ?? ""} onChange={(event) => setSeed(Math.max(0, Math.floor(Number(event.target.value) || 0)))} className="focusable w-28 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-meta text-fg" />
                    <button type="button" onClick={() => setSeed(randomLabSeed())} className="focusable rounded border border-line px-2 py-1 text-meta text-muted hover:text-fg">Roll</button>
                  </div>
                </div>
              </div>
            </div>
          </details>

          {refusal && <p id="lab-prompt-why" className={cn("text-meta", inputMissing ? "text-muted" : "text-warm")}>{refusal}</p>}
          {error && <p className="text-meta text-danger">{error}</p>}
          <button type="button" onClick={() => void run()} disabled={refusal !== null || running || body === null} aria-describedby={refusal ? "lab-prompt-why" : undefined} className="focusable inline-flex h-10 w-full items-center justify-center rounded-md bg-accent text-sm font-semibold text-bg hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-50">
            {running ? "Asking… (CPU, can take minutes)" : task === "rewrite" ? "Rewrite" : "Describe"}
          </button>
          <p className="text-2xs leading-relaxed text-muted">CPU only: no GPU job is made. The answer fills a box you edit; nothing is rendered from here.</p>
        </section>

        <section className="min-w-0 space-y-3">
          <div className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
            <SectionLabel as="h3">Answer</SectionLabel>
            {answer ? (
              <>
                <textarea aria-label="The model's answer (read only)" readOnly value={recordText(answer)} rows={8} className={cn("w-full resize-y rounded-md border border-line bg-bg/70 px-2.5 py-2 text-sm leading-relaxed", answer.status === "failed" ? "text-danger" : "text-fg")} />
                <p className="break-all font-mono text-2xs text-muted">
                  {answer.model ?? answer.engineRole} · {answer.presetId} v{answer.presetVersion} · instruction sha256 {answer.instructionSha256.slice(0, 16)} · seed {String(answer.params.seed)}{answer.durationMs != null ? ` · ${Math.round(answer.durationMs / 1000)} s` : ""}
                </p>
                {answer.status === "succeeded" && (
                  <div className="flex flex-wrap items-center gap-2">
                    {destinations.filter(([, use]) => use).map(([id]) => (
                      <button key={id} type="button" onClick={() => hand(id)} className="focusable rounded-md border border-line bg-panel-2 px-3 py-1 text-meta font-semibold text-fg hover:border-line-strong">Use in {DESTINATION_LABEL[id]}</button>
                    ))}
                    {handed && <span className="text-meta text-muted">In the {DESTINATION_LABEL[handed as LabPromptDestination]} box, for you to edit. Nothing was rendered.</span>}
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-1">
                <p className="text-xs text-muted">Nothing asked yet.</p>
                <p className="text-meta leading-relaxed text-muted">The answer appears here. Then one press puts it into Image, Image → Video, Text → Video or Video → Video&apos;s prompt box, where you read it, change what you like and render.</p>
              </div>
            )}
          </div>
          <div className="space-y-1">
            <SectionLabel as="h3">Recorded answers</SectionLabel>
            {(state?.runs ?? []).length === 0 ? (
              <p className="text-xs text-muted">None yet. Every answer is kept here with the instruction and settings that made it; press one to see it again.</p>
            ) : (
              <ul className="space-y-1">
                {state!.runs.map((entry) => (
                  <li key={entry.textRunId}>
                    <button type="button" onClick={() => setAnswer(entry)} className="focusable w-full rounded border border-line bg-panel/60 px-2 py-1 text-left text-meta hover:border-line-strong">
                      <span className={cn("mr-2 uppercase tracking-wider", entry.status === "failed" ? "text-danger" : "text-good")}>{entry.task}</span>
                      <span className="text-fg/90">{recordText(entry).slice(0, 120)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/** One numbered step of the form, as Ladders draws them. */
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="flex items-center gap-2 text-meta font-semibold text-fg">
        <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/50 text-2xs text-accent">{n}</span>
        {title}
      </p>
      <div className="min-w-0 space-y-1.5 pl-7">{children}</div>
    </div>
  );
}
