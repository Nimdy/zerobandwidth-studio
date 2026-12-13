"use client";

import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { WordRisk, WordRiskFrame, WordRiskKind, WordRiskReport, WordRiskSeverity, WordRiskSource } from "@/lib/projects/word-risks";
import type { WordPiecesAnswer } from "@/lib/projects/word-pieces";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { SECTION_LABEL, SectionLabel, Segmented, Select, buttonClass } from "@/components/ui/primitives";
import { LabTakePicker } from "@/components/rnd/lab/take-browser/take-picker";
import { WordPiecesPanel, type CheckedPieces } from "@/components/rnd/lab/word-pieces-panel";

/**
 * WORDS (issue #241): which of these words do the models draw? Tier 1, the Word check.
 *
 * The artist pastes a still's or a clip's words, or opens a Lab take's own, and every word or phrase an EXISTING
 * measured check flags is highlighted in place, with the check's code, why it gets drawn and where that was measured.
 * POST /api/word-check runs the checks (lib/projects/word-risks.ts): nothing here decides what is risky, and a check
 * that needs what the words alone do not carry (the still's planned frame, what the place's picture shows and lacks)
 * runs only when the artist says it, and otherwise says that it did not run.
 *
 * The same click asks POST /api/word-check/tokens how the real tokenizer of the words' encoder splits each word
 * (issue #276, part 1; components/rnd/lab/word-pieces-panel.tsx): only the words and their kind are sent, and a
 * tokenizer that cannot be read never holds up the checks' marks.
 *
 * A read: nothing is stored, queued or rendered, and the words in the box are never changed.
 */

type Kind = WordRiskKind;

const KIND_OPTIONS: readonly { readonly id: Kind; readonly label: string }[] = Object.freeze([
  { id: "still", label: "A still's words" },
  { id: "motion", label: "A clip's words" },
]);

const FRAME_OPTIONS: readonly { readonly id: "" | WordRiskFrame; readonly label: string }[] = Object.freeze([
  { id: "", label: "not said" },
  { id: "wide", label: "wide" },
  { id: "medium", label: "medium (waist up)" },
  { id: "close", label: "close (shoulders up)" },
]);

/** How hard the Director holds each check, in words; a prompt advisory never blocks. */
export const WORD_SEVERITY_WORDS: Readonly<Record<WordRiskSeverity, string>> = Object.freeze({
  block: "the Director refuses it",
  gate: "the Director holds it",
  report: "the Director notes it",
  advice: "advice",
});

const SEVERITY_RANK: Readonly<Record<WordRiskSeverity, number>> = Object.freeze({ block: 3, gate: 2, advice: 1, report: 0 });

const SEVERITY_TONE: Readonly<Record<WordRiskSeverity, string>> = Object.freeze({
  block: "bg-danger/20 ring-1 ring-inset ring-danger/50",
  gate: "bg-warm/20 ring-1 ring-inset ring-warm/50",
  advice: "bg-accent/15 ring-1 ring-inset ring-accent/40",
  report: "bg-line/50",
});

const SEVERITY_CHIP: Readonly<Record<WordRiskSeverity, string>> = Object.freeze({
  block: "border-danger/50 text-danger",
  gate: "border-warm/50 text-warm",
  advice: "border-accent/50 text-accent",
  report: "border-line text-muted",
});

export const WORD_SOURCE_LABEL: Readonly<Record<WordRiskSource, string>> = Object.freeze({
  "planning-findings": "planning checks",
  "board-lint": "board word rules",
  "film-shot-render-checks": "shot list checks",
  "film-continuity": "continuity checks",
  "film-compose": "Film clip rules",
  "prompt-advisories": "prompt advisories",
});

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

function worst(risks: readonly Pick<WordRisk, "severity">[]): WordRiskSeverity {
  return risks.reduce<WordRiskSeverity>((current, risk) => (SEVERITY_RANK[risk.severity] > SEVERITY_RANK[current] ? risk.severity : current), "report");
}

/** The checked words cut where any span starts or ends, each piece with the spans over it. */
export function wordCheckPieces(text: string, spans: readonly WordRisk[]): { readonly start: number; readonly end: number; readonly risks: readonly WordRisk[] }[] {
  const cuts = [...new Set([0, text.length, ...spans.flatMap((span) => [span.start, span.end])])]
    .filter((cut) => cut >= 0 && cut <= text.length)
    .sort((a, b) => a - b);
  const pieces: { start: number; end: number; risks: WordRisk[] }[] = [];
  for (let index = 0; index + 1 < cuts.length; index += 1) {
    const start = cuts[index];
    const end = cuts[index + 1];
    if (end <= start) continue;
    pieces.push({ start, end, risks: spans.filter((span) => span.start <= start && span.end >= end) });
  }
  return pieces;
}

/** The flagged places, one per stretch of words, each with every check that flags it. */
export function wordCheckGroups(spans: readonly WordRisk[]): { readonly start: number; readonly end: number; readonly text: string; readonly risks: readonly WordRisk[] }[] {
  const groups = new Map<string, { start: number; end: number; text: string; risks: WordRisk[] }>();
  for (const span of spans) {
    const key = `${span.start}:${span.end}`;
    const group = groups.get(key) ?? { start: span.start, end: span.end, text: span.text, risks: [] };
    group.risks.push(span);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.start - b.start || b.end - a.end);
}

function splitNames(value: string): string[] {
  return value.split(/[,;\n]/).map((name) => name.trim()).filter(Boolean);
}

function Step({ n, title, hint, children }: { n: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="flex items-center gap-2 text-meta font-semibold text-fg">
        <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/50 text-2xs text-accent">{n}</span>
        {title}
      </p>
      {hint && <p className="pl-7 text-2xs leading-relaxed text-muted">{hint}</p>}
      <div className="min-w-0 space-y-1.5 pl-7">{children}</div>
    </div>
  );
}

export function LabWordsTab() {
  const [kind, setKind] = useState<Kind>("still");
  const [text, setText] = useState("");
  const [take, setTake] = useState<{ readonly runId: string; readonly mode: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [frame, setFrame] = useState<"" | WordRiskFrame>("");
  const [shows, setShows] = useState("");
  const [lacks, setLacks] = useState("");
  const [someone, setSomeone] = useState(false);
  const [outdoors, setOutdoors] = useState(false);
  const [report, setReport] = useState<{ readonly text: string; readonly report: WordRiskReport } | null>(null);
  const [busy, setBusy] = useState<"check" | "take" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pieces, setPieces] = useState<CheckedPieces | null>(null);
  const [piecesBusy, setPiecesBusy] = useState(false);
  const [piecesError, setPiecesError] = useState<string | null>(null);
  /* Each ask of the tokenizer is numbered; only the latest may draw. A kept reading answers at once, so an older, slower
     read can land after a newer one, and a read can land after the words' kind changed. */
  const piecesAsk = useRef(0);
  const clearPieces = () => { piecesAsk.current += 1; setPieces(null); setPiecesError(null); setPiecesBusy(false); };

  const openTake = async (rows: readonly LabTakeRow[]) => {
    const row = rows[0];
    setPicking(false);
    if (!row) return;
    setBusy("take");
    setMessage(null);
    try {
      const response = await fetch(`/api/lab/runs/${row.runId}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { intent?: { prompt?: unknown; mode?: unknown } | null };
      const prompt = typeof body.intent?.prompt === "string" ? body.intent.prompt : null;
      if (prompt === null || !prompt.trim()) throw new Error("That take carries no words to check.");
      const mode = typeof body.intent?.mode === "string" ? body.intent.mode : row.mode;
      setText(prompt);
      setKind(mode === "image" ? "still" : "motion");
      setTake({ runId: row.runId, mode });
      setReport(null);
      clearPieces();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const missing = !text.trim() ? "Paste a still's or a clip's words, or open a take's." : null;
  const check = async () => {
    if (missing) { setMessage(missing); return; }
    setBusy("check");
    setMessage(null);
    const showsList = splitNames(shows);
    const lacksList = splitNames(lacks);
    const body = {
      text,
      kind,
      ...(kind === "still" && frame ? { frame } : {}),
      ...(showsList.length || lacksList.length || someone || outdoors ? { place: { shows: showsList, lacks: lacksList, someoneInFrame: someone, ...(outdoors ? { setting: "exterior" } : {}) } } : {}),
    };
    /* The tokenizer's reading: only the words and their kind, in parallel, so a slow or missing tokenizer never holds up the marks. */
    const asked = { text, kind };
    clearPieces();
    const ask = piecesAsk.current;
    setPiecesBusy(true);
    const reading = (async () => {
      try {
        const response = await fetch("/api/word-check/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(asked) });
        if (!response.ok) throw new Error(await readError(response));
        const answer = (await response.json()) as WordPiecesAnswer;
        if (ask === piecesAsk.current) setPieces({ ...asked, answer });
      } catch (cause) {
        if (ask === piecesAsk.current) setPiecesError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (ask === piecesAsk.current) setPiecesBusy(false);
      }
    })();
    try {
      const response = await fetch("/api/word-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await readError(response));
      setReport({ text, report: (await response.json()) as WordRiskReport });
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
    await reading;
  };

  const groups = report ? wordCheckGroups(report.report.spans) : [];
  const stale = report !== null && (report.text !== text || report.report.kind !== kind);

  return (
    <div className="space-y-3">
      <p className="max-w-4xl text-meta leading-relaxed text-fg/90">
        Which of your words will the model draw as something you did not ask for? A tripod, a second person for &quot;her reflection&quot;, a cut-out for &quot;a figure&quot;.
        <span className="text-muted"> Every word the studio&apos;s measured checks already flag is marked where it stands, with why and where it was measured. It only reads: nothing is rendered, and your words are not changed. To measure words nothing has flagged yet, run a Word test on a finished take: Ladders, &ldquo;Which of its words get drawn?&rdquo;.</span>
      </p>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
        <section data-word-check-form="" className="min-w-0 space-y-4 rounded-lg border border-line bg-panel/60 p-3">
          <SectionLabel as="h2">Word check</SectionLabel>
          <Step n={1} title="Whose words" hint="A still's words are read by the still checks and the composition advisories; a clip's by the motion ones.">
            <Segmented label="Whose words" value={kind} options={KIND_OPTIONS} onChange={(next) => { setKind(next); setReport(null); clearPieces(); }} />
          </Step>

          <Step n={2} title="The words">
            <label htmlFor="lab-words-text" className="sr-only">The words to check</label>
            <textarea id="lab-words-text" value={text} onChange={(event) => setText(event.target.value)} rows={7} placeholder="Paste the words exactly as they go to the model" className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2.5 py-2 text-sm leading-relaxed text-fg placeholder:text-muted" />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setPicking(true)} disabled={busy !== null} className={buttonClass("subtle", "xs")}>{busy === "take" ? "Reading the take…" : "Open a take's words…"}</button>
              {take && <span className="truncate font-mono text-2xs text-muted">{`from take ${take.runId.slice(0, 8)} (${take.mode})`}</span>}
            </div>
            <LabTakePicker open={picking} pickerId="word-check" title="Open a take's words" lock="is:take" lockLabel="takes" onPick={(rows) => void openTake(rows)} onClose={() => setPicking(false)} />
          </Step>

          <details className="rounded border border-line/70 bg-bg/40">
            <summary className="cursor-pointer px-2 py-1.5 text-meta text-muted">Tell it about the shot (optional) · runs four more checks</summary>
            <div className="space-y-2.5 px-2 pb-2">
              <label className="block space-y-0.5">
                <span className={SECTION_LABEL}>The still&apos;s planned frame</span>
                <Select aria-label="The still's planned frame" value={frame} onChange={(event) => setFrame(event.target.value as "" | WordRiskFrame)} disabled={kind !== "still"} size="xs" inline>
                  {FRAME_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </Select>
                <span className="block text-2xs text-muted">Medium or close runs CONT-FRAME-BODY: words about the feet or the shoes draw the whole person.</span>
              </label>
              <label className="block space-y-0.5">
                <span className={SECTION_LABEL}>What the place&apos;s picture shows</span>
                <input aria-label="What the place's picture shows" value={shows} onChange={(event) => setShows(event.target.value)} placeholder="e.g. stone bridge, wooden bench" className="focusable w-full rounded-md border border-line bg-panel-2 px-2 py-1 text-meta text-fg placeholder:text-muted" />
              </label>
              <label className="block space-y-0.5">
                <span className={SECTION_LABEL}>What the place&apos;s picture lacks</span>
                <input aria-label="What the place's picture lacks" value={lacks} onChange={(event) => setLacks(event.target.value)} placeholder="e.g. mossy boulders, exposed roots" className="focusable w-full rounded-md border border-line bg-panel-2 px-2 py-1 text-meta text-fg placeholder:text-muted" />
                <span className="block text-2xs text-muted">Separate names with commas. What it lacks runs CONT-UNSEEN; what it shows, with someone in the picture, runs PLACE-DESCRIBED.</span>
              </label>
              <label className="flex items-center gap-2 text-meta text-fg/90">
                <input type="checkbox" checked={someone} onChange={(event) => setSomeone(event.target.checked)} className="accent-[var(--color-accent)]" />
                Someone is in this picture
              </label>
              <label className="block space-y-0.5">
                <span className="flex items-center gap-2 text-meta text-fg/90">
                  <input type="checkbox" checked={outdoors} onChange={(event) => setOutdoors(event.target.checked)} className="accent-[var(--color-accent)]" />
                  This place is outdoors
                </span>
                <span className="block text-2xs text-muted">Runs INSIDE-OUT: a still of an outdoor place is an edit of its outdoor picture, so words that put the shot indoors invent a room, and a fire it does not show is drawn on the ground.</span>
              </label>
            </div>
          </details>

          {message && <p className="text-meta text-danger">{message}</p>}
          <button type="button" onClick={() => void check()} disabled={busy !== null || missing !== null} className="focusable inline-flex h-10 w-full items-center justify-center rounded-md bg-accent text-sm font-semibold text-bg hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-50">
            {busy === "check" ? "Checking…" : "Check the words"}
          </button>
          <p className="text-2xs leading-relaxed text-muted">{missing ?? "A read: no GPU, no model, nothing stored. Only what an existing check flags is marked; a word nobody has measured is not."}</p>
        </section>

        <section data-word-check-result="" className="min-w-0 space-y-3 rounded-lg border border-line bg-panel/60 p-3">
          <SectionLabel as="h2">What the checks flag</SectionLabel>
          {!report ? (
            <p className="text-meta text-muted">The words appear here with each flagged word marked, and below them, what each check says about it.</p>
          ) : (
            <>
              {stale && <p className="text-meta text-warm">The words or their kind changed since this check; check again to mark the new ones.</p>}
              <p data-word-check-text="" className="whitespace-pre-wrap break-words rounded-md border border-line bg-bg/60 px-2.5 py-2 text-sm leading-relaxed text-fg">
                {wordCheckPieces(report.text, report.report.spans).map((piece) => piece.risks.length === 0
                  ? <span key={piece.start}>{report.text.slice(piece.start, piece.end)}</span>
                  : (
                    <mark key={piece.start} data-word-risk={piece.risks.map((risk) => risk.code).join(" ")} title={[...new Set(piece.risks.map((risk) => risk.code))].join(", ")} className={cn("rounded-sm px-0.5 text-fg", SEVERITY_TONE[worst(piece.risks)])}>
                      {report.text.slice(piece.start, piece.end)}
                    </mark>
                  ))}
              </p>
              <p className="text-meta text-fg/90">
                {groups.length === 0
                  ? (report.report.notRun.length
                    ? `No check that ran flags these words. ${report.report.notRun.length} ${report.report.notRun.length === 1 ? "check did" : "checks did"} not run; see below.`
                    : "No check flags any of these words.")
                  : `${groups.length} ${groups.length === 1 ? "place is" : "places are"} flagged, by ${new Set(report.report.spans.map((span) => span.code)).size} ${new Set(report.report.spans.map((span) => span.code)).size === 1 ? "check" : "checks"}.`}
              </p>
              <ol className="space-y-2">
                {groups.map((group) => (
                  <li key={`${group.start}:${group.end}`} data-word-risk-group={group.text} className="space-y-1 rounded-md border border-line/70 bg-bg/40 px-2.5 py-2">
                    <p className="text-meta font-semibold text-fg">&ldquo;{group.text}&rdquo;</p>
                    <ul className="space-y-1.5">
                      {group.risks.map((risk) => (
                        <li key={risk.code} className="space-y-0.5">
                          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="font-mono text-2xs font-semibold text-fg">{risk.code}</span>
                            <span className={cn("rounded border px-1 text-3xs font-semibold uppercase tracking-wider", SEVERITY_CHIP[risk.severity])}>{WORD_SEVERITY_WORDS[risk.severity]}</span>
                            <span className="text-2xs text-muted">{WORD_SOURCE_LABEL[risk.source]}</span>
                          </p>
                          <p className="text-meta leading-relaxed text-fg/90">{risk.reason}</p>
                          <p className="text-2xs leading-relaxed text-muted">{risk.measuredRef ? `Measured: ${risk.measuredRef}` : "The check records no measurement."}</p>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
              {report.report.unplaced.length > 0 && (
                <div className="space-y-1 rounded-md border border-warm/40 bg-warm/5 px-2.5 py-2">
                  <p className="text-meta font-semibold text-fg">Flagged, but not found where it stands</p>
                  <ul className="space-y-1">
                    {report.report.unplaced.map((risk, index) => (
                      <li key={`${risk.code}:${index}`} className="text-meta text-fg/90"><span className="font-mono text-2xs font-semibold">{risk.code}</span> &ldquo;{risk.match}&rdquo; · {risk.reason}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div data-word-check-coverage="" className="space-y-0.5 text-2xs leading-relaxed text-muted">
                <p className={SECTION_LABEL}>Which checks read these words</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {report.report.ran.map((line) => <li key={line}>{line}</li>)}
                </ul>
                <p className={SECTION_LABEL}>Not run</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {report.report.notRun.map((entry) => <li key={entry.code}><span className="font-mono">{entry.code}</span>: {entry.why}</li>)}
                </ul>
              </div>
            </>
          )}
        </section>
      </div>
      <WordPiecesPanel checked={pieces} busy={piecesBusy} error={piecesError} text={text} kind={kind} />
    </div>
  );
}
