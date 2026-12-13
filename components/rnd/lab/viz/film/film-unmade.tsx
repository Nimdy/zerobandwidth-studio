"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { fetchFilmUnmade, fetchFilmUnmadeCall, type FilmUnmadeCallWords } from "@/lib/lab/viz/film-client";
import { UNMADE_FIELD_JOIN, unmadeKb, type UnmadeFate, type UnmadeItem, type UnmadeLink, type UnmadeNode, type UnmadeSize, type UnmadeView } from "@/lib/film/unmade-model";
import { findFilmPhrase } from "@/lib/film/thread-spans";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { SpanText } from "@/components/rnd/lab/viz/film/film-thread";

/**
 * THE UNMADE, ON THE PAGE (Visualize v2, row 4): what the Director wrote for
 * this film and did not make, grown from the records that made it. At the top
 * a canopy (a depiction) puts every brain call where it ended in the night,
 * its height its recorded size, a cut call frayed at the top; under it each
 * stage of the plan opens into its passes and calls, each branch saying what
 * became of it (refused, cut off, not kept, not chosen, replaced, never
 * accepted, dropped, not held) and how it is linked (named by record, sha
 * match, exact text, by position, not found), its badge coloured by whether
 * the link holds (a "sha differs" is the danger tone, never a match's). A shot
 * on the film shows its unmade siblings, each saying it hangs there by
 * position only, their words set against the made words with The Thread's
 * spans.
 *
 * Only reads: one GET for the tree, and one GET per call a person expands to
 * read its reasoning or its answer (the reasoning's words are never in the
 * tree). Nothing in it has a max height or scrolls itself.
 */

const FATE: Readonly<Record<UnmadeFate, { readonly label: string; readonly token: string }>> = Object.freeze({
  made: { label: "made", token: "--color-good" },
  "not-chosen": { label: "not chosen", token: "--color-brand-violet" },
  replaced: { label: "replaced", token: "--color-line-strong" },
  "never-accepted": { label: "never accepted", token: "--color-line-strong" },
  "not-kept": { label: "not kept", token: "--color-muted" },
  refused: { label: "refused", token: "--color-danger" },
  cut: { label: "cut off", token: "--color-warm" },
  error: { label: "no answer", token: "--color-danger" },
  dropped: { label: "dropped", token: "--color-brand-magenta" },
  beside: { label: "beside the plan", token: "--color-brand-chrome" },
  unheld: { label: "not held", token: "--color-line-strong" },
});

const LINK_TOKEN: Readonly<Record<UnmadeLink["how"], string>> = Object.freeze({
  sha: "--color-good",
  "exact-text": "--color-accent",
  record: "--color-muted",
  position: "--color-accent-soft",
  none: "--color-warm",
});

/** A link's colour: by whether it holds first (broken is danger, missing warm), and only then by how it was found. */
export function unmadeLinkToken(link: UnmadeLink): string {
  if (link.state === "broken") return "--color-danger";
  if (link.state === "missing") return "--color-warm";
  return LINK_TOKEN[link.how];
}

function tint(token: string, percent: number): string {
  return `color-mix(in srgb, var(${token}) ${percent}%, transparent)`;
}

function Badge({ token, children, kind, state }: { token: string; children: React.ReactNode; kind: string; state?: string }) {
  return (
    <span
      data-badge={kind}
      data-link-state={state}
      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-1.5 py-px font-mono text-3xs uppercase leading-4 tracking-wider"
      style={{ color: `var(${token})`, borderColor: tint(token, 50), background: tint(token, 10) }}
    >
      {children}
    </span>
  );
}

function FateBadge({ fate }: { fate: UnmadeFate }) {
  return <Badge kind="fate" token={FATE[fate].token}>{fate === "cut" ? "≋ " : fate === "refused" ? "✕ " : ""}{FATE[fate].label}</Badge>;
}

function LinkBadge({ link }: { link: UnmadeLink }) {
  return <Badge kind={`link-${link.how}`} state={link.state} token={unmadeLinkToken(link)}>{link.state === "broken" ? "✕ " : link.how === "sha" && link.state === "linked" ? "✓ " : ""}{link.label}</Badge>;
}

/** A size, as the records have it: bytes of recorded words, tokens as the brain reported them, the call's own time. */
function SizeLine({ size }: { size: UnmadeSize | null }) {
  if (!size) return null;
  const parts: string[] = [];
  if (size.answerBytes) parts.push(`answer ${unmadeKb(size.answerBytes)}`);
  if (size.reasoningBytes) parts.push(`reasoning ${unmadeKb(size.reasoningBytes)}${size.reasoningTokens ? ` · ${size.reasoningTokens.toLocaleString("en-US")} tokens` : ""}`);
  if (size.ms !== null) parts.push(`${(size.ms / 1000).toFixed(size.ms >= 10_000 ? 0 : 1)} s`);
  if (!parts.length) return null;
  return <p className="font-mono text-3xs text-muted" title="UTF-8 bytes of the recorded text; tokens as the brain reported them (reasoning only); the call's recorded milliseconds">{parts.join(" · ")}</p>;
}

/** The size as a bar: answer and reasoning, one scale for the whole tree (drawn). */
function SizeBar({ size, max }: { size: UnmadeSize | null; max: number }) {
  if (!size || max <= 0) return null;
  const answer = size.answerBytes ?? 0;
  const reasoning = size.reasoningBytes ?? 0;
  if (answer + reasoning === 0) return null;
  return (
    <div aria-hidden className="flex h-1.5 w-full max-w-[18rem] overflow-hidden rounded-full bg-line/40">
      <span style={{ width: `${(100 * reasoning) / max}%`, background: tint("--color-brand-violet", 70) }} />
      <span style={{ width: `${(100 * answer) / max}%`, background: tint("--color-accent", 80) }} />
    </div>
  );
}

/** One unmade unit; `link`, when given, says how it hangs where it is shown (a sibling of a shot), else its own link (an option under its pass). */
function ItemCard({ item, path, link }: { item: UnmadeItem; path?: string; link?: UnmadeLink }) {
  const shown = link ?? item.link;
  return (
    <li data-unmade-item={item.id} data-fate={item.fate} className="min-w-0 space-y-1 rounded-md border px-2 py-1.5" style={{ borderColor: tint(FATE[item.fate].token, 40), borderStyle: item.fate === "made" ? "solid" : "dashed" }}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-2xs font-semibold text-fg [overflow-wrap:anywhere]">{item.title}</span>
        <FateBadge fate={item.fate} />
        {shown && <LinkBadge link={shown} />}
      </div>
      {shown && <p className={cn("text-3xs [overflow-wrap:anywhere]", shown.state === "broken" ? "text-danger" : shown.state === "missing" ? "text-warm" : "text-muted")}>{shown.claim}</p>}
      {path && <p className="text-3xs text-muted [overflow-wrap:anywhere]">{path}</p>}
      {item.spans ? <SpanText text={item.spans} wording="unmade" /> : item.texts.length > 0 && item.unit !== "drop" ? (
        <p className="rounded-md border border-line bg-bg/60 p-2 text-meta leading-relaxed text-fg/90 [overflow-wrap:anywhere]">{item.texts.join(UNMADE_FIELD_JOIN)}</p>
      ) : null}
      {item.note && <p className="text-2xs text-muted [overflow-wrap:anywhere]">{item.note}</p>}
    </li>
  );
}

const TAIL = 1_500;

/** One call's recorded words, fetched only when asked: its reasoning (thinking text) or its answer. */
function CallWords({ projectId, node }: { projectId: string; node: UnmadeNode }) {
  const [part, setPart] = useState<"reasoning" | "answer" | null>(null);
  const [words, setWords] = useState<FilmUnmadeCallWords | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    if (!part || !node.callId) return;
    setWords(null);
    setError(null);
    setWhole(false);
    const controller = new AbortController();
    fetchFilmUnmadeCall(projectId, node.callId, part, controller.signal).then(setWords, (cause) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [projectId, node.callId, part]);
  if (!node.callId) return null;
  const hasAnswer = (node.size?.answerBytes ?? 0) > 0;
  if (!node.hasReasoning && !hasAnswer) return null;
  const text = words?.text ?? null;
  const cutTail = node.fate === "cut" && part === "reasoning";
  const shown = text === null ? null : whole || text.length <= TAIL ? text : cutTail ? text.slice(-TAIL) : text.slice(0, TAIL);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-1">
        {node.hasReasoning && (
          <button type="button" aria-pressed={part === "reasoning"} onClick={() => setPart((current) => (current === "reasoning" ? null : "reasoning"))} className="focusable rounded-md border border-brand-violet/50 bg-brand-violet/10 px-2 py-0.5 text-2xs text-fg hover:bg-brand-violet/20">
            {part === "reasoning" ? "Hide its reasoning" : `Read its reasoning · ${unmadeKb(node.size?.reasoningBytes ?? null)}`}
          </button>
        )}
        {hasAnswer && (
          <button type="button" aria-pressed={part === "answer"} onClick={() => setPart((current) => (current === "answer" ? null : "answer"))} className="focusable rounded-md border border-line px-2 py-0.5 text-2xs text-muted hover:text-fg">
            {part === "answer" ? "Hide its answer" : `Read its answer · ${unmadeKb(node.size?.answerBytes ?? null)}`}
          </button>
        )}
      </div>
      {part && (
        <div className="space-y-1">
          {part === "reasoning" && <p className="text-3xs text-muted">Thinking text: the model&apos;s own reasoning as the room pass recorded it. Read here on expand only; it is never part of any export.</p>}
          {error && <p className="text-2xs text-danger">{error}</p>}
          {!words && !error && <p className="text-2xs text-muted">Reading the call&apos;s record…</p>}
          {words && text === null && <p className="text-2xs text-muted">The call recorded no {part}.</p>}
          {shown !== null && text !== null && (
            <>
              {shown.length < text.length && <p className="text-3xs text-muted">{cutTail ? `Where it stopped: its last ${TAIL.toLocaleString("en-US")} characters of ${text.length.toLocaleString("en-US")}.` : `Its first ${TAIL.toLocaleString("en-US")} characters of ${text.length.toLocaleString("en-US")}.`}</p>}
              <div data-call-words={part} className="whitespace-pre-wrap rounded-md border border-line bg-bg/60 p-2 font-mono text-3xs leading-relaxed text-fg/85 [overflow-wrap:anywhere]">
                {cutTail && shown.length < text.length ? "…" : ""}{shown}{!cutTail && shown.length < text.length ? "…" : ""}
                {cutTail && <span aria-label="cut here" className="font-semibold text-warm"> ≋ cut</span>}
              </div>
              {text.length > TAIL && (
                <button type="button" onClick={() => setWhole((current) => !current)} className="focusable rounded-md border border-line px-2 py-0.5 text-2xs text-muted hover:text-fg">
                  {whole ? "Show less" : `Show all ${text.length.toLocaleString("en-US")} characters`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function NodeCard({ node, projectId, max }: { node: UnmadeNode; projectId: string; max: number }) {
  const token = FATE[node.fate].token;
  const unmade = node.fate !== "made" && node.fate !== "beside";
  return (
    <li
      data-unmade-node={node.id}
      data-fate={node.fate}
      style={{ ["--unmade-depth" as string]: String(Math.max(0, node.depth - 1)), borderLeftColor: tint(token, 70), borderLeftStyle: unmade ? "dashed" : "solid" }}
      className="ml-[calc(min(var(--unmade-depth),3)*0.5rem)] min-w-0 space-y-1.5 border-l-2 py-1.5 pl-2.5 sm:ml-[calc(min(var(--unmade-depth),5)*0.875rem)]"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-meta font-semibold text-fg [overflow-wrap:anywhere]">{node.title}</span>
        <FateBadge fate={node.fate} />
        <LinkBadge link={node.link} />
        <ProvenanceTag kind={node.provenance} detail={node.provenance === "room" ? "room_passes: the call as the pass recorded it when it finished" : node.provenance === "plan" ? "planning_artifacts, every version" : "the project's record"} />
      </div>
      <p className={cn("text-2xs [overflow-wrap:anywhere]", node.link.state === "broken" ? "text-danger" : node.link.state === "missing" ? "text-warm" : "text-fg/75")}>{node.link.claim}</p>
      {node.claim && <p className="text-2xs text-fg/90 [overflow-wrap:anywhere]">{node.claim}</p>}
      {node.refusal && <blockquote data-refusal className="rounded-md border-l-2 border-danger/70 bg-danger/5 px-2 py-1 font-mono text-2xs text-fg/90 [overflow-wrap:anywhere]">{node.refusal}</blockquote>}
      {node.repair && (
        <div data-repair className="space-y-0.5 text-2xs">
          <p className="text-muted">Asked to correct: <span className="font-mono text-fg/85">{node.repair.asked}</span></p>
          {node.repair.changes.length ? (
            <ul className="space-y-0.5">
              {node.repair.changes.map((change) => (
                <li key={change.path} className="font-mono text-3xs [overflow-wrap:anywhere]">
                  <span className="text-muted">{change.path}</span> <span className="text-danger line-through decoration-danger/60">{change.before}</span> → <span className="text-good">{change.after}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-fg/85">{node.repair.outcome}</p>
        </div>
      )}
      {node.kind === "call" && <SizeBar size={node.size} max={max} />}
      <SizeLine size={node.size} />
      {node.facts.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-3xs">
          {node.facts.map((fact) => (
            <div key={`${fact.label}:${fact.value}`} className="contents">
              <dt className="text-muted">{fact.label}</dt>
              <dd className="break-all font-mono text-fg/80">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {node.items.length > 0 && <ul className="grid min-w-0 gap-1.5 lg:grid-cols-2">{node.items.map((item) => <ItemCard key={item.id} item={item} />)}</ul>}
      <CallWords projectId={projectId} node={node} />
    </li>
  );
}

/* ------------------------------------------------------------- canopy -- */

const CANOPY = { width: 1000, height: 230, left: 36, right: 16, top: 18, base: 184 } as const;

/**
 * THE CANOPY (a depiction): every call where it ended in the night, its
 * height its recorded answer and reasoning, linear; a cut call frayed at the
 * top; a call that ended with no answer a stub below the line. Under the line,
 * the stretch of time each stage's calls ran through.
 */
function Canopy({ view }: { view: UnmadeView }) {
  const calls = view.canopy.calls;
  const max = Math.max(1, ...calls.map((call) => call.bytes));
  const span = Math.max(1, view.canopy.spanMs);
  const x = (at: number) => CANOPY.left + (at / span) * (CANOPY.width - CANOPY.left - CANOPY.right);
  const h = (bytes: number) => (bytes / max) * (CANOPY.base - CANOPY.top);
  const start = view.canopy.start ? Date.parse(view.canopy.start) : null;
  const stages = view.canopy.stages.map((stage, index) => {
    const own = calls.filter((call) => call.stage === stage.id);
    return own.length ? { ...stage, index, from: Math.min(...own.map((call) => call.at)), to: Math.max(...own.map((call) => call.at)) } : null;
  }).filter((stage): stage is NonNullable<typeof stage> => stage !== null);
  const ticks: { at: number; label: string }[] = [];
  if (start !== null) {
    const hour = 3_600_000;
    for (let t = Math.ceil(start / hour) * hour; t <= start + span; t += hour) ticks.push({ at: t - start, label: `${new Date(t).toISOString().slice(11, 16)} UTC` });
  }
  const title = (call: (typeof calls)[number]) => {
    const node = view.nodes.find((entry) => entry.id === call.nodeId);
    const stage = view.canopy.stages.find((entry) => entry.id === call.stage);
    return `${stage?.label ?? ""} · ${node?.title ?? ""} · ${FATE[call.fate].label} · ${unmadeKb(call.bytes)}`;
  };
  return (
    <figure className="space-y-1">
      <svg data-unmade-canopy viewBox={`0 0 ${CANOPY.width} ${CANOPY.height}`} role="img" aria-label={`The canopy: ${calls.length} brain calls placed where each ended, their heights their recorded sizes`} className="block h-auto w-full">
        <line x1={CANOPY.left} x2={CANOPY.width - CANOPY.right} y1={CANOPY.base} y2={CANOPY.base} stroke="var(--color-line-strong)" strokeWidth={1.5} />
        {ticks.map((tick) => (
          <g key={tick.at}>
            <line x1={x(tick.at)} x2={x(tick.at)} y1={CANOPY.base} y2={CANOPY.base + 22} stroke="var(--color-line)" strokeWidth={1} />
            <text x={x(tick.at) + 3} y={CANOPY.base + 36} fontSize={13} fill="var(--color-muted)" className="hidden sm:inline">{tick.label}</text>
          </g>
        ))}
        {stages.map((stage) => (
          <rect key={stage.id} x={x(stage.from) - 2} y={CANOPY.base + 5 + (stage.index % 3) * 5} width={Math.max(4, x(stage.to) - x(stage.from) + 4)} height={4} rx={2} fill={tint(stage.id === "beside" ? "--color-brand-chrome" : "--color-accent-soft", 70)}>
            <title>{stage.label}</title>
          </rect>
        ))}
        {calls.map((call) => {
          const token = FATE[call.fate].token;
          const cx = x(call.at);
          if (call.bytes === 0) {
            return <circle key={call.nodeId} data-fate={call.fate} cx={cx} cy={CANOPY.base} r={3.5} fill="none" stroke={`var(${token})`} strokeWidth={1.5}><title>{title(call)}</title></circle>;
          }
          const top = CANOPY.base - h(call.bytes);
          return (
            <g key={call.nodeId} data-fate={call.fate}>
              <line x1={cx} x2={cx} y1={CANOPY.base} y2={top} stroke={`var(${token})`} strokeWidth={call.fate === "made" ? 3.5 : 2.5} strokeDasharray={call.fate === "made" || call.fate === "beside" ? undefined : call.fate === "cut" ? undefined : "5 3"} strokeLinecap="round" />
              {call.fate === "cut" && <polyline points={`${cx - 5},${top + 2} ${cx - 2},${top - 6} ${cx + 1},${top + 1} ${cx + 4},${top - 7} ${cx + 6},${top}`} fill="none" stroke={`var(${token})`} strokeWidth={1.8} strokeLinejoin="round" />}
              {call.fate === "refused" && <circle cx={cx} cy={top} r={3.2} fill={`var(${token})`} />}
              <title>{title(call)}</title>
            </g>
          );
        })}
      </svg>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-3xs text-muted">
        <ProvenanceTag kind="depiction" detail="drawn from the recorded sizes and end times; the shape is a picture, not a measurement" />
        <span>
          Each stroke is one brain call, placed where it ended (its pass&apos;s end less the recorded time of the calls after it)
          {start !== null ? `, from ${new Date(start).toISOString().slice(11, 16)} to ${new Date(start + span).toISOString().slice(11, 16)} UTC (${Math.floor(span / 3_600_000)} h ${Math.round((span % 3_600_000) / 60_000)} min)` : ""}
          ; its height is its recorded answer and reasoning, linear, the tallest {unmadeKb(max)}. A frayed top is a call cut off; a ring on the line, a call that ended with no answer.
        </span>
        {(["made", "not-kept", "refused", "cut", "error", "replaced", "never-accepted", "beside", "unheld"] as const).map((fate) => (
          <span key={fate} className="inline-flex items-center gap-1">
            <span aria-hidden className={cn("inline-block", fate === "error" ? "h-2 w-2 rounded-full border-[1.5px]" : "h-2.5 w-1 rounded-sm")} style={fate === "error" ? { borderColor: `var(${FATE[fate].token})` } : { background: `var(${FATE[fate].token})` }} />
            {FATE[fate].label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------ the tree -- */

function pathOf(view: UnmadeView, nodeId: string): string {
  const byId = new Map(view.nodes.map((node) => [node.id, node]));
  const parts: string[] = [];
  let at = byId.get(nodeId) ?? null;
  while (at && at.kind !== "film") {
    parts.unshift(at.title);
    at = at.parent ? byId.get(at.parent) ?? null : null;
  }
  return parts.join(" › ");
}

/** A stage and everything under it. */
function StageBlock({ view, stage, projectId, max, open }: { view: UnmadeView; stage: UnmadeNode; projectId: string; max: number; open: boolean }) {
  const below = useMemo(() => {
    const ids = new Set([stage.id]);
    const out: UnmadeNode[] = [];
    for (const node of view.nodes) {
      if (node.parent && ids.has(node.parent)) {
        ids.add(node.id);
        out.push(node);
      }
    }
    return out;
  }, [view, stage.id]);
  const calls = below.filter((node) => node.kind === "call");
  const tally = (fate: UnmadeFate) => calls.filter((node) => node.fate === fate).length;
  const unmadeItems = [...stage.items, ...below.flatMap((node) => node.items)].filter((item) => item.fate !== "made" && item.fate !== "beside").length;
  const parts = [
    `${calls.length} call${calls.length === 1 ? "" : "s"}`,
    tally("refused") ? `${tally("refused")} refused` : "",
    tally("cut") ? `${tally("cut")} cut off` : "",
    tally("not-kept") ? `${tally("not-kept")} not kept` : "",
    tally("error") ? `${tally("error")} no answer` : "",
    unmadeItems ? `${unmadeItems} unmade` : "",
  ].filter(Boolean);
  return (
    <details data-unmade-stage={stage.id} open={open || undefined} className="rounded-md border border-line bg-bg/40">
      <summary className="focusable flex cursor-pointer flex-wrap items-center gap-1.5 px-2 py-1.5">
        <span className="text-meta font-semibold text-fg [overflow-wrap:anywhere]">{stage.title}</span>
        <FateBadge fate={stage.fate} />
        <span className="font-mono text-3xs text-muted">{parts.join(" · ")}</span>
      </summary>
      <ol className="min-w-0 space-y-1 px-2 pb-2">
        <NodeCard node={stage} projectId={projectId} max={max} />
        {below.map((node) => <NodeCard key={node.id} node={node} projectId={projectId} max={max} />)}
      </ol>
    </details>
  );
}

/** A shot on the film and its unmade siblings: the same slot, and its section, wherever else they were written. */
function Siblings({ view, shotId }: { view: UnmadeView; shotId: string }) {
  const entry = view.siblings.find((candidate) => candidate.shotId === shotId) ?? null;
  const byId = new Map(view.nodes.map((node) => [node.id, node]));
  if (!entry) return null;
  const items = entry.siblings.flatMap((ref) => {
    const item = byId.get(ref.nodeId)?.items.find((candidate) => candidate.id === ref.itemId);
    return item ? [{ item, path: pathOf(view, ref.nodeId), link: ref.link }] : [];
  });
  const made = entry.made;
  return (
    <section aria-label="Its unmade siblings" data-unmade-siblings={shotId} className="space-y-1.5 rounded-md border border-accent/40 bg-accent/5 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <h4 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Shot {entry.index + 1} · {entry.label}: its unmade siblings</h4>
        <ProvenanceTag kind="plan" detail="the made slot's words, from the plan row the shot's panel names" />
        <ProvenanceTag kind="room" detail="each sibling as its room pass call or planning version wrote it" />
      </div>
      {made ? (
        /* The made words and their own link, together: the badge is about these words and this shot's panel, not about the siblings below. */
        <div data-made-words className="space-y-1 rounded-md border bg-bg/60 p-2" style={{ borderColor: tint(unmadeLinkToken(made.link), 40) }}>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-3xs uppercase text-good">The made words</span>
            <LinkBadge link={made.link} />
          </div>
          <p className={cn("text-2xs [overflow-wrap:anywhere]", made.link.state === "broken" ? "text-danger" : "text-fg/75")}>{made.link.claim}</p>
          <p className="text-meta leading-relaxed text-fg/90 [overflow-wrap:anywhere]">{made.texts.join(UNMADE_FIELD_JOIN)}</p>
        </div>
      ) : <p className="text-2xs text-warm">Not found: this shot&apos;s panel names no Director plan row, so it has no plan slot to set siblings against.</p>}
      {items.length > 0 && <p className="text-2xs text-fg/80">Each sibling below hangs here by position only: the same slot number (or section index) in another answer or version. Answers can number their slots differently, so a sibling may be another beat; nothing links it to this shot by hash or by its words.</p>}
      {items.length ? (
        <ul className="grid min-w-0 gap-1.5 lg:grid-cols-2">{items.map(({ item, path, link }) => <ItemCard key={item.id} item={item} path={path} link={link} />)}</ul>
      ) : made ? <p className="text-2xs text-muted">Nothing else was written for this slot or its section: every answer that wrote it wrote these words.</p> : null}
      {items.length > 0 && <p className="text-3xs text-muted">Underlined: runs of three words or more the made words hold, word for word. Nothing here says a sibling was a better or a worse one.</p>}
    </section>
  );
}

function wordMatch(item: UnmadeItem, query: string): boolean {
  return [item.title, ...item.texts, item.note ?? ""].some((text) => findFilmPhrase(text, query, "caseless") >= 0);
}

export interface FilmUnmadePanelProps {
  readonly projectId: string;
  /** The shot the Unmade opens on (the shot on screen, or the one a thread was pulled on). */
  readonly focusShotId: string | null;
  readonly onClose: () => void;
}

export function FilmUnmadePanel({ projectId, focusShotId, onClose }: FilmUnmadePanelProps) {
  const [view, setView] = useState<UnmadeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const sectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setView(null);
    setError(null);
    const controller = new AbortController();
    fetchFilmUnmade(projectId, controller.signal).then(setView, (cause) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [projectId]);

  useEffect(() => {
    sectionRef.current?.scrollIntoView?.({ block: "start" });
  }, [focusShotId]);

  const max = useMemo(() => Math.max(1, ...(view?.nodes ?? []).filter((node) => node.kind === "call").map((node) => (node.size?.answerBytes ?? 0) + (node.size?.reasoningBytes ?? 0))), [view]);
  const stages = view?.nodes.filter((node) => node.kind === "stage") ?? [];
  const focusStage = view && focusShotId ? view.siblings.find((entry) => entry.shotId === focusShotId)?.stageId ?? null : null;
  const trimmed = query.trim();
  const found = view && trimmed.length >= 3
    ? view.nodes.flatMap((node) => node.items.filter((item) => item.fate !== "made" && wordMatch(item, trimmed)).map((item) => ({ item, path: pathOf(view, node.id) })))
    : [];
  /* And where the same words are on the film: the made slots' words of the shots that carry them. */
  const onFilm = view && trimmed.length >= 3
    ? view.siblings.filter((entry) => entry.made?.texts.some((text) => findFilmPhrase(text, trimmed, "caseless") >= 0)).map((entry) => entry.index + 1)
    : [];
  const counts = view?.counts;
  return (
    <section ref={sectionRef} aria-label="The unmade" className="min-w-0 scroll-mt-(--sticky-top) space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The unmade</h3>
        <ProvenanceTag kind="room" detail="room_passes: every brain call, its answer, its size and how it stopped" />
        <ProvenanceTag kind="plan" detail="planning_artifacts: every version of every planning record" />
        <ProvenanceTag kind="project" detail="the shots' panels and the board's treatment card and directions" />
        <button type="button" onClick={onClose} className="focusable ml-auto rounded-md border border-line px-2 py-0.5 text-2xs text-muted hover:text-fg">Close the unmade</button>
      </div>
      {error && <p className="text-meta text-danger">{error}</p>}
      {!view && !error && <p className="text-meta text-muted">Reading every pass the Director made for this film…</p>}
      {view && counts && (
        <>
          <p data-unmade-summary className="text-meta text-fg/90">
            The Director made {counts.calls} brain calls for this film; {counts.answers} came back with an answer. {counts.cut} were cut off: {unmadeKb(counts.cutReasoningBytes)} of reasoning ({counts.cutReasoningTokens.toLocaleString("en-US")} tokens as reported) that never became an answer. {counts.refused} answers were refused by their stage and {counts.repairs} repairs were asked for; {counts.notKept} answers were read and not kept; {counts.errors} calls ended with no answer at all. {counts.notChosen} options were written and not chosen, {counts.replaced} planning record versions replaced, {counts.neverAccepted} never accepted, and {counts.dropped} items dropped by the passes that read them.
            {counts.writersReplaced + counts.writersUnheld > 0 ? ` In the writers' room, apart from those: ${counts.writersReplaced} treatment card${counts.writersReplaced === 1 ? "" : "s"} replaced by a later pass's (the board holds that pass's logline, verbatim), and ${counts.writersUnheld} pass${counts.writersUnheld === 1 ? "" : "es"} whose result the project does not hold.` : ""}
          </p>
          <ul className="space-y-0.5 text-2xs text-muted">
            {view.notes.map((note) => <li key={note}>{note}</li>)}
            <li>A dashed line is a branch that did not reach the film; it is drawn, never skipped.</li>
          </ul>
          <Canopy view={view} />
          {focusShotId && <Siblings view={view} shotId={focusShotId} />}
          <label className="flex max-w-md flex-col gap-1 text-2xs text-muted">
            Find words in what was not made (the answers&apos; own words, never the reasoning)
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="diagonal" className="focusable rounded-md border border-line bg-bg px-2 py-1 text-meta text-fg" />
          </label>
          {trimmed.length >= 3 && (
            <div data-unmade-found className="space-y-1">
              <p className="text-2xs text-fg/85">
                {found.length ? `${found.length} unmade branch${found.length === 1 ? "" : "es"} hold “${trimmed}” (whole words, any case).` : `No unmade branch holds “${trimmed}” (whole words, any case).`}
                {" "}{onFilm.length ? `On the film, the made words of shot${onFilm.length === 1 ? "" : "s"} ${onFilm.join(", ")} hold it.` : "No shot's made words on the film hold it."}
              </p>
              {found.length > 0 && <ul className="grid min-w-0 gap-1.5 lg:grid-cols-2">{found.map(({ item, path }) => <ItemCard key={item.id} item={item} path={path} />)}</ul>}
            </div>
          )}
          <div aria-label="The tree, from the film out" className="min-w-0 space-y-1.5">
            {stages.map((stage) => <StageBlock key={stage.id} view={view} stage={stage} projectId={projectId} max={max} open={stage.id === focusStage} />)}
          </div>
        </>
      )}
    </section>
  );
}
