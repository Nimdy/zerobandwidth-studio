"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Heading } from "@/components/ui/primitives";
import {
  RND_FINDINGS,
  findingTally,
  type Finding,
  type FindingArea,
  type FindingVerdict,
} from "@/lib/rnd/findings";

/**
 * THE R&D REGISTER.
 *
 * Reads as a lab notebook rather than a dashboard, because that is what it is.
 * Three choices worth keeping:
 *
 * 1. THE CLAIM IS THE HEADLINE. Not a title, not a topic — the sentence itself,
 *    in the artist's language, so the page can be skimmed for what is true
 *    rather than for what was tested.
 *
 * 2. INVALID AND SUPERSEDED ARE NOT HIDDEN. They get the same card and a louder
 *    rail. A register that quietly drops its mistakes teaches nobody, and the
 *    four invalid runs on 2026-09-20 were the most instructive rows of the day.
 *
 * 3. "CASHED IN" IS A HEADLINE NUMBER. A proven finding that never became a
 *    control is a finding nobody is using. Counting them is the point of the
 *    register, so the backlog cannot hide inside the total.
 */

/** A canonical Run id (UUID v4), the only kind of evidence cell that has a receipt page. */
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const VERDICT_RAIL: Record<FindingVerdict, string> = {
  proven: "border-l-good",
  refuted: "border-l-danger",
  inconclusive: "border-l-warm",
  invalid: "border-l-danger",
  superseded: "border-l-muted",
};

const VERDICT_TEXT: Record<FindingVerdict, string> = {
  proven: "text-good",
  refuted: "text-danger",
  inconclusive: "text-warm",
  invalid: "text-danger",
  superseded: "text-muted",
};

const VERDICT_LABEL: Record<FindingVerdict, string> = {
  proven: "proven",
  refuted: "refuted",
  inconclusive: "inconclusive",
  invalid: "invalid test",
  superseded: "superseded",
};

const AREAS: readonly FindingArea[] = [
  "camera",
  "framing",
  "identity",
  "language",
  "effects",
  "graph",
  "process",
];

const VERDICTS: readonly FindingVerdict[] = [
  "proven",
  "inconclusive",
  "invalid",
  "superseded",
  "refuted",
];

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "rounded-md border px-2 py-1 text-meta transition-colors",
        active
          ? "border-accent/60 bg-accent/10 text-accent"
          : "border-line/80 bg-bg/60 text-muted hover:border-line hover:text-fg",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-3 py-1">
      <span className="pt-0.5 text-2xs uppercase tracking-wider text-muted">{label}</span>
      <span className="min-w-0 text-xs leading-relaxed text-fg/90">{value}</span>
    </div>
  );
}

function FindingCard({ finding, all }: { finding: Finding; all: readonly Finding[] }) {
  const [open, setOpen] = useState(false);
  const replacement = finding.supersededBy
    ? all.find((f) => f.id === finding.supersededBy)
    : undefined;
  return (
    <article
      className={[
        "border-l-2 bg-panel/60 transition-colors",
        VERDICT_RAIL[finding.verdict],
        finding.verdict === "superseded" ? "opacity-75" : "",
      ].join(" ")}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-panel-2/40"
      >
        <span className="min-w-0 flex-1">
          <span
            className={[
              "block text-sm leading-snug text-fg",
              finding.verdict === "superseded" ? "line-through decoration-muted/60" : "",
            ].join(" ")}
          >
            {finding.claim}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
            <span className={`uppercase tracking-wider ${VERDICT_TEXT[finding.verdict]}`}>
              {VERDICT_LABEL[finding.verdict]}
            </span>
            <span aria-hidden>·</span>
            <span>{finding.area}</span>
            <span aria-hidden>·</span>
            <span className="font-mono">{finding.on}</span>
            <span aria-hidden>·</span>
            <span>
              {finding.evidence.cells.length} cell
              {finding.evidence.cells.length === 1 ? "" : "s"}
            </span>
            {finding.evidence.judgedBy === "instrument-only" && (
              <>
                <span aria-hidden>·</span>
                <span className="text-warm">no one looked</span>
              </>
            )}
            {finding.verdict === "proven" && !finding.becameControl && (
              <>
                <span aria-hidden>·</span>
                <span className="text-warm">not cashed in</span>
              </>
            )}
          </span>
        </span>
        <span className="shrink-0 pt-0.5 text-2xs text-muted">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <div className="border-t border-line/60 px-3 py-2.5">
          <Row label="Question" value={finding.question} />
          <Row label="Varied" value={finding.evidence.varied} />
          <Row label="Held" value={finding.evidence.held} />
          {finding.evidence.measured && <Row label="Measured" value={finding.evidence.measured} />}
          <Row
            label="Cells"
            value={
              <span className="flex flex-wrap gap-1">
                {finding.evidence.cells.map((c) =>
                  /*
                   * A cell that IS a Run id opens that Run's Generation Receipt,
                   * so a finding's evidence is one click from the bytes that made
                   * it. Every other cell stays a label: a shot name is not a Run.
                   */
                  RUN_ID.test(c) ? (
                    <Link
                      key={c}
                      href={`/runs/${c}`}
                      className="focusable rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-2xs text-accent hover:underline"
                    >
                      {c.slice(0, 8)}
                    </Link>
                  ) : (
                    <span
                      key={c}
                      className="rounded border border-line/70 bg-bg/70 px-1.5 py-0.5 font-mono text-2xs text-muted"
                    >
                      {c}
                    </span>
                  ),
                )}
              </span>
            }
          />
          <Row
            label="Judged by"
            value={
              <>
                {finding.evidence.judgedBy === "artist"
                  ? "the artist, on the render"
                  : finding.evidence.judgedBy === "looked"
                    ? "looked at, not inferred from a number"
                    : "an instrument only — nobody opened the picture"}
                {finding.evidence.instrument && (
                  <span className="ml-1 text-muted">
                    · {finding.evidence.instrument.name} (
                    <span
                      className={
                        finding.evidence.instrument.validated ? "text-good" : "text-warm"
                      }
                    >
                      {finding.evidence.instrument.validated
                        ? "validated against known answers"
                        : "NOT validated"}
                    </span>
                    )
                  </span>
                )}
              </>
            }
          />
          {finding.invalidBecause && (
            <Row
              label="Invalid"
              value={<span className="text-danger">{finding.invalidBecause}</span>}
            />
          )}
          {replacement && (
            <Row
              label="Replaced by"
              value={
                <span>
                  <span className="text-fg">{replacement.claim}</span>
                </span>
              }
            />
          )}
          {finding.caveat && <Row label="Caveat" value={finding.caveat} />}
          {finding.becameControl ? (
            <Row
              label="Became"
              value={<span className="text-good">{finding.becameControl}</span>}
            />
          ) : finding.verdict === "proven" ? (
            <Row
              label="Became"
              value={
                <span className="text-warm">
                  Nothing yet. A proven finding nobody is using.
                </span>
              }
            />
          ) : null}
          {finding.reference && (
            <Row
              label="Record"
              value={<span className="font-mono text-meta text-muted">{finding.reference}</span>}
            />
          )}
        </div>
      )}
    </article>
  );
}

export function RndRegister() {
  const [area, setArea] = useState<FindingArea | "all">("all");
  const [verdict, setVerdict] = useState<FindingVerdict | "all">("all");
  const [q, setQ] = useState("");

  const tally = useMemo(() => findingTally(RND_FINDINGS), []);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return RND_FINDINGS.filter((f) => {
      if (area !== "all" && f.area !== area) return false;
      if (verdict !== "all" && f.verdict !== verdict) return false;
      if (!needle) return true;
      return [f.claim, f.question, f.evidence.varied, f.evidence.measured ?? "", f.becameControl ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [area, verdict, q]);

  return (
    <div className="w-full space-y-5 pb-2">
      <header className="space-y-3">
        <div>
          <Heading as="h2">R&amp;D register</Heading>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            What this rig has learned about its models, and what each lesson became. Not a
            benchmark and not a prompt registry — those answer which version shipped and what it
            cost. This answers <span className="text-fg">what the model actually does, how we
            know, and which control it turned into.</span> Nothing enters that has not been
            rendered and looked at.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-6">
          {[
            { k: "findings", v: tally.total, tone: "text-fg" },
            { k: "proven", v: tally.proven, tone: "text-good" },
            { k: "became a control", v: tally.cashedIn, tone: "text-good" },
            { k: "not cashed in", v: tally.uncashed, tone: "text-warm" },
            { k: "invalid tests", v: tally.invalid, tone: "text-danger" },
            { k: "superseded", v: tally.superseded, tone: "text-muted" },
          ].map((s) => (
            <div key={s.k} className="bg-panel/80 px-3 py-2">
              <div className={`text-xl leading-none ${s.tone}`}>{s.v}</div>
              <div className="mt-1 text-2xs uppercase tracking-wider text-muted">{s.k}</div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Chip active={verdict === "all"} onClick={() => setVerdict("all")}>
            all verdicts
          </Chip>
          {VERDICTS.map((v) => (
            <Chip key={v} active={verdict === v} onClick={() => setVerdict(v)}>
              {VERDICT_LABEL[v]}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip active={area === "all"} onClick={() => setArea("all")}>
            all areas
          </Chip>
          {AREAS.map((a) => (
            <Chip key={a} active={area === a} onClick={() => setArea(a)}>
              {a}
            </Chip>
          ))}
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="search claims, measurements…"
            className="ml-auto w-56 rounded-md border border-line/80 bg-bg/70 px-2 py-1 text-xs text-fg placeholder:text-muted focus:border-accent/60 focus:outline-none"
          />
        </div>
      </header>

      <div className="space-y-1.5 2xl:columns-2 2xl:gap-3 [&>*]:break-inside-avoid">
        {shown.map((f) => (
          <FindingCard key={f.id} finding={f} all={RND_FINDINGS} />
        ))}
        {shown.length === 0 && (
          <p className="rounded-lg border border-line bg-panel/60 px-3 py-6 text-center text-xs text-muted">
            No finding matches that filter.
          </p>
        )}
      </div>

      <footer className="border-t border-line pt-3 text-meta leading-relaxed text-muted">
        A row marked <span className="text-danger">invalid test</span> could not answer its own
        question — the design was wrong, and knowing why is worth more than its output. A row
        marked <span className="text-muted">superseded</span> was believed and later overturned;
        it stays visible because the next person to read a confident sentence deserves to know it
        has been wrong before.
      </footer>
    </div>
  );
}
