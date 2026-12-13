"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { Modal } from "@/components/ui/overlay";
import { Heading, buttonClass } from "@/components/ui/primitives";
import { LabTransportBar, useLabTransport } from "@/components/rnd/lab/lab-transport";
import { labRunPlayableUrl } from "@/lib/lab/lab-view";
import { labVerdictLabel, type LabVerdictId, type LabVerdictRecord } from "@/lib/lab/lab-verdicts";
import type { JudgeCompareSide } from "@/lib/training/training-judge";

/**
 * JUDGE'S COMPARE, WHERE THE JUDGING IS (2026-11-15, owner: "there was too much pivoting for the compare LoRA off and
 * full... it takes the user to another area... and then the user has to find its way back... we need to improve that
 * with a modal"). Judge's "Compare LoRA off and Full" used to switch the Lab to the Compare tab, and the artist had to
 * find Train, the run and the save point again. Now the two takes open over Judge, in the Lab's one modal:
 *
 *  - A and B side by side, each labelled by its strength above its frame (never on the picture: the corners are where
 *    extra figures hide), playing together on the Lab's one transport (A is the clock); Fit or 1:1, the same crop in
 *    both, high in the frame where a face is, to check the likeness at full size;
 *  - the question Judge asks of this pair, the receipts' word on whether only the strength differs, and the verdict in
 *    the pair's own names ("Full better", not "B better") with a note;
 *  - Save verdict writes the one Lab verdict (POST /api/lab/verdicts, A then B, as Compare writes it), closes, and Judge
 *    reads its receipts again, so the row says what was said;
 *  - "More in Compare" still opens the full tool (wipe, flicker, crops, up to four takes) for whoever wants it.
 *
 * Space or K plays and pauses, , and . step a frame, F switches Fit and 1:1, Esc closes; the note box keeps its keys.
 */

export function JudgeCompare({ open, a, b, question = null, controlled = null, fps = null, onClose, onSaved, onOpenInCompare }: {
  readonly open: boolean;
  readonly a: JudgeCompareSide | null;
  readonly b: JudgeCompareSide | null;
  /** What Judge asks of this pair ("Does it look like Bandwidth?"), when it is one of the suggested comparisons. */
  readonly question?: string | null;
  /** The receipts' word on the pair ("Exactly one graph setting differs."), when the evaluation has read it. */
  readonly controlled?: string | null;
  /** The takes' frame rate when the recipe binds it, so a step is one of their frames. */
  readonly fps?: number | null;
  readonly onClose: () => void;
  /** A verdict was saved: Judge reads its receipts again. */
  readonly onSaved: () => void;
  /** The full Compare tool, with these two takes as A and B. */
  readonly onOpenInCompare?: (runIds: readonly string[]) => void;
}) {
  const [verdict, setVerdict] = useState<LabVerdictId | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [earlier, setEarlier] = useState<readonly LabVerdictRecord[]>([]);
  const [oneToOne, setOneToOne] = useState(false);
  const playerA = useRef<HTMLVideoElement | null>(null);
  const playerB = useRef<HTMLVideoElement | null>(null);
  const transport = useLabTransport([playerA, playerB], fps && fps > 0 ? { frameSeconds: 1 / fps } : {});
  const pair = a && b ? `${a.runId}:${b.runId}` : "";

  /* A new pair starts with nothing chosen, and the verdicts already given on exactly these two takes. */
  useEffect(() => {
    setVerdict(null);
    setNote("");
    setError(null);
    setEarlier([]);
    if (!open || !a || !b) return;
    const controller = new AbortController();
    fetch(`/api/lab/verdicts?a=${a.runId}&b=${b.runId}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => (response.ok ? ((await response.json()) as { verdicts?: LabVerdictRecord[] }).verdicts ?? [] : []))
      .then((verdicts) => { if (!controller.signal.aborted) setEarlier(verdicts); })
      .catch(() => { /* earlier verdicts are a courtesy; Judge's own row still says the newest */ });
    return () => controller.abort();
  }, [open, pair]);

  if (!a || !b) return null;
  const sides = [a, b] as const;
  const choices: readonly { readonly id: LabVerdictId; readonly label: string }[] = [
    { id: "a-better", label: `${a.name} better` },
    { id: "b-better", label: `${b.name} better` },
    { id: "same", label: "About the same" },
    { id: "both-bad", label: "Both bad" },
  ];
  /* An earlier verdict in the pair's names, whichever way round it was given. */
  const said = (record: LabVerdictRecord): string => {
    const nameOf = (runId: string) => sides.find((side) => side.runId === runId)?.name ?? runId.slice(0, 8);
    if (record.verdict === "a-better") return `${nameOf(record.runA)} better`;
    if (record.verdict === "b-better") return `${nameOf(record.runB)} better`;
    return labVerdictLabel(record);
  };

  const save = async () => {
    if (!verdict || saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/lab/verdicts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ a: a.runId, b: b.runId, verdict, note }) });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(typeof body?.error === "string" ? body.error : `The verdict answered ${response.status}.`);
      }
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  const key = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.ctrlKey || event.metaKey || event.altKey || ["TEXTAREA", "INPUT", "SELECT"].includes(target.tagName)) return;
    const k = event.key;
    if ((k === " " && target.tagName !== "BUTTON") || k === "k" || k === "K") transport.toggle();
    else if (k === ",") transport.step(-1);
    else if (k === ".") transport.step(1);
    else if (k === "f" || k === "F") setOneToOne((value) => !value);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  /* 1:1: one video pixel per screen point, the same crop in both, high in the frame where a face is. */
  const fit: CSSProperties | undefined = oneToOne ? { objectFit: "none", objectPosition: "50% 30%" } : undefined;

  return (
    <Modal open={open} onClose={onClose} labelledBy="judge-compare-title" className="max-w-none! w-[min(96vw,1700px)]">
      <div data-judge-compare-modal={pair} tabIndex={-1} data-autofocus onKeyDown={key} className="grid gap-4 p-4 outline-none lg:h-[86vh] lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-h-0 min-w-0 flex-col gap-2">
          <div className="grid min-h-0 flex-1 grid-cols-1 content-center gap-2 md:grid-cols-2">
            {sides.map((side, index) => (
              <figure key={side.runId} data-judge-compare-pane={index ? "B" : "A"} className="m-0 flex min-h-0 min-w-0 flex-col gap-1">
                <figcaption className="flex min-w-0 items-baseline gap-2 text-meta">
                  <span className="font-bold text-fg">{index ? "B" : "A"}</span>
                  <span className="font-semibold text-fg">{side.name}</span>
                  <span className="text-2xs tabular-nums text-muted">{`strength ${side.strength}`}</span>
                  <a className="ml-auto text-2xs text-accent hover:underline" href={`/runs/${side.runId}`} target="_blank" rel="noreferrer">{`Receipt ${side.runId.slice(0, 8)} ↗`}</a>
                </figcaption>
                <div className={cn("relative aspect-video min-h-0 overflow-hidden rounded-lg border border-line bg-black", !oneToOne && "flex items-center justify-center")}>
                  <video
                    ref={index ? playerB : playerA}
                    src={labRunPlayableUrl(side.runId)}
                    muted
                    loop
                    playsInline
                    preload="auto"
                    {...transport.events}
                    className={cn("absolute inset-0 h-full w-full", !oneToOne && "object-contain")}
                    style={fit}
                  />
                </div>
              </figure>
            ))}
          </div>
          <div className="shrink-0 rounded-md border border-line bg-panel px-3 py-1.5">
            <LabTransportBar transport={transport} scrubLabel="Scrub both takes" note="both pause on the same moment · K play · , . a frame · F fit / 1:1" />
          </div>
        </div>

        <aside className="flex min-h-0 min-w-0 flex-col gap-3 lg:overflow-y-auto">
          <div>
            <div className="text-2xs uppercase tracking-[0.14em] text-muted">Judge · step 4</div>
            <Heading as="h3" id="judge-compare-title">{`${a.name} and ${b.name}`}</Heading>
          </div>
          {question && <p className="text-meta leading-relaxed text-fg/90">{question}</p>}
          {controlled && <p data-judge-compare-controlled className="rounded border border-accent/40 bg-accent/5 px-2 py-1.5 text-2xs leading-relaxed text-fg/85">{controlled}</p>}
          <p className="text-2xs leading-relaxed text-muted">Play them together, then press 1:1 to see the faces at full size. Check the hands and the edges of the frame too, where extra figures hide.</p>

          <section data-judge-compare-verdict className="space-y-2 rounded-lg border border-line bg-panel/60 px-3 py-2.5">
            <p className="text-meta font-semibold text-fg">Which is better?</p>
            <div className="flex flex-wrap gap-1.5">
              {choices.map((choice) => (
                <button key={choice.id} type="button" aria-pressed={verdict === choice.id} onClick={() => setVerdict(choice.id)} className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold", verdict === choice.id ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>{choice.label}</button>
              ))}
            </div>
            <textarea aria-label="What you saw" value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="what you saw (the face, the hands, the edges of the frame)…" className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2 py-1.5 text-xs text-fg placeholder:text-muted" />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void save()} disabled={!verdict || saving} className={buttonClass("primary", "sm")}>{saving ? "Saving…" : "Save verdict"}</button>
              <span className="text-2xs text-muted">{verdict ? "Saved with both takes; you land back on Judge." : "Choose one to save it."}</span>
            </div>
            {error && <p role="alert" className="text-meta text-danger">{error}</p>}
            {earlier.length > 0 && (
              <ul data-judge-compare-earlier className="space-y-0.5 border-t border-line/60 pt-1.5 text-2xs text-muted">
                {earlier.map((record) => (
                  <li key={record.verdictId} className="break-words"><span className="font-semibold text-fg/85">{`You said: ${said(record)}`}</span>{record.note ? ` · ${record.note}` : ""}{` · ${new Date(record.createdAt).toLocaleString()}`}</li>
                ))}
              </ul>
            )}
          </section>

          <div className="mt-auto grid gap-2">
            <button type="button" aria-pressed={oneToOne} onClick={() => setOneToOne((value) => !value)} className={buttonClass("subtle", "sm")}>{oneToOne ? "1:1 · full size (F)" : "Fit to the window (F)"}</button>
            {onOpenInCompare && (
              <button type="button" onClick={() => onOpenInCompare([a.runId, b.runId])} title="Opens the Compare tab with these two takes: wipe, flicker, crops at every edge, up to four takes" className={buttonClass("ghost", "sm")}>More in Compare (wipe, flicker, 4 takes) →</button>
            )}
            <button type="button" onClick={onClose} className={buttonClass("ghost", "sm")}>Back to Judge</button>
          </div>
        </aside>
      </div>
    </Modal>
  );
}
