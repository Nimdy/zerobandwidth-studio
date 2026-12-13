"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { fetchFilmThread } from "@/lib/lab/viz/film-client";
import { shortSha, type FilmThreadCheckView, type FilmThreadLink, type FilmThreadNode, type FilmThreadProvenance, type FilmThreadText, type FilmThreadView } from "@/lib/film/thread-model";
import { findFilmPhrase } from "@/lib/film/thread-spans";
import type { LabProvenanceKind } from "@/lib/lab/viz/provenance";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";

/**
 * THE THREAD, ON THE PAGE (Visualize v2, row 5): the shot under the frame
 * followed backwards by hash, one card per hop down a spine, each card saying
 * what links it to the one above: sha match, exact phrase (or the same words
 * in another case), named by record, not found, or broken. A broken or missing
 * hop is drawn dashed, never left out. Thumbnails are the Runs' own outputs at
 * their own shape; the frame at the top is the clip's own, decoded here.
 *
 * Only reads (one GET), and nothing in it scrolls itself or has a max height,
 * so a wheel over it always scrolls the page (tests/film-mode.test.mjs).
 */

const STATE_TOKEN: Record<FilmThreadLink["state"], string> = {
  verified: "--color-good",
  named: "--color-muted",
  missing: "--color-warm",
  broken: "--color-danger",
};

const PROVENANCE: Record<FilmThreadProvenance, LabProvenanceKind> = { project: "project", receipt: "receipt", plan: "plan", code: "code" };

/** Which colour a span's record is drawn in: the artist's words, the song notes, the look, the designs, the place, the section, the shot's row, the composer. */
export function filmThreadSourceToken(sourceId: string | null): string | null {
  if (!sourceId) return null;
  if (sourceId.startsWith("words:")) return "--color-warm";
  if (sourceId.startsWith("code:")) return "--color-muted";
  if (sourceId.startsWith("plan:plan.shots")) return "--color-accent";
  if (sourceId.startsWith("plan:plan.sections")) return "--color-accent-soft";
  if (sourceId.startsWith("plan:design.place")) return "--color-brand-magenta";
  if (sourceId.startsWith("plan:look")) return "--color-brand-violet";
  if (sourceId.startsWith("plan:song.notes")) return "--color-brand-chrome";
  return "--color-line-strong";
}

function tint(token: string, percent: number): string {
  return `color-mix(in srgb, var(${token}) ${percent}%, transparent)`;
}

function LinkBadge({ link }: { link: FilmThreadLink }) {
  const token = STATE_TOKEN[link.state];
  return (
    <span
      data-link-kind={link.kind}
      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-1.5 py-px font-mono text-3xs uppercase leading-4 tracking-wider"
      style={{ color: `var(${token})`, borderColor: tint(token, 50), background: tint(token, 10) }}
    >
      {link.state === "verified" && link.kind === "sha" ? "✓ " : link.state === "broken" ? "✕ " : ""}
      {link.label}
    </span>
  );
}

function checkSign(check: FilmThreadCheckView): string {
  return check.state === "equal" ? "=" : check.state === "differs" ? "≠" : "?";
}

function Checks({ checks }: { checks: readonly FilmThreadCheckView[] }) {
  if (checks.length === 0) return null;
  return (
    <details className="text-2xs">
      <summary className="focusable cursor-pointer text-muted hover:text-fg">The checks ({checks.length})</summary>
      <ul className="mt-1 space-y-1">
        {checks.map((check, index) => (
          <li key={index} className={cn("rounded border px-1.5 py-1", check.state === "differs" ? "border-danger/50" : "border-line")}>
            <span className="text-muted">{check.role === "link" ? "link" : check.role === "bytes" ? "bytes" : "note"} · </span>
            <span className="text-fg/85">{check.what}</span>
            <span className="block break-all font-mono text-3xs text-muted">
              {check.left.from} {shortSha(check.left.sha256)} {checkSign(check)} {check.right.from} {shortSha(check.right.sha256)}
              {check.state === "absent" ? (check.role === "bytes" ? " (not on this host)" : " (not recorded)") : ""}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * A text as its spans, coloured by the record each run of words is found in.
 * The Thread reads it as where the words occur (`wording` "thread": the
 * nearest record upstream that holds them word for word, never a claim of
 * where they were copied from); The Unmade reads the same machinery the other
 * way, an unmade draft against what was made ("unmade": which runs of it the
 * made record holds word for word).
 */
export function SpanText({ text, wording = "thread" }: { text: FilmThreadText; wording?: "thread" | "unmade" }) {
  const unmade = wording === "unmade";
  const labels = new Map(text.sources.map((source) => [source.id, source.label]));
  const counts = new Map<string, number>();
  const firsts = new Map<string, number>();
  for (const span of text.spans) {
    if (span.from) counts.set(span.from, (counts.get(span.from) ?? 0) + 1);
    if (span.origin && span.origin !== span.from) firsts.set(span.origin, (firsts.get(span.origin) ?? 0) + 1);
  }
  const unfound = text.spans.filter((span) => span.match === "none").length;
  return (
    <div className="space-y-1">
      <p className="rounded-md border border-line bg-bg/60 p-2 text-meta leading-relaxed text-fg/90 [overflow-wrap:anywhere]">
        {text.spans.map((span, index) => {
          const token = filmThreadSourceToken(span.from);
          if (!token || span.match === "none") {
            return <span key={index} data-span-match="none" title={unmade ? "Not in the made record: no run of three or more of these words is there, word for word" : "Found in no stored record upstream (three words or more): composed by code this build does not carry, typed by hand, or from a record nobody stored"} className="underline decoration-dotted decoration-muted/60 underline-offset-2">{span.text}</span>;
          }
          const origin = span.origin && span.origin !== span.from ? `; its words first appear in ${labels.get(span.origin) ?? span.origin}` : "";
          const how = span.match === "exact" ? "exact phrase" : "same words, other case";
          return (
            <span key={index} data-span-match={span.match} data-span-from={span.from ?? ""} title={`${how} in ${labels.get(span.from!) ?? span.from}${origin}`} style={{ background: tint(token, 16), boxShadow: `inset 0 -2px 0 ${tint(token, span.match === "exact" ? 80 : 45)}` }}>
              {span.text}
            </span>
          );
        })}
      </p>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-2xs text-muted">
        {text.sources.map((source) => (
          <li key={source.id} className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-2 w-2 rounded-sm" style={{ background: `var(${filmThreadSourceToken(source.id)})` }} />
            {source.label}
            {counts.get(source.id) ? (unmade ? ` · runs held there word for word: ${counts.get(source.id)}` : ` · held word for word here (the nearest record upstream that holds it): ${counts.get(source.id)}`) : ""}
            {!unmade && firsts.get(source.id) ? ` · first appears here: ${firsts.get(source.id)}` : ""}
          </li>
        ))}
        {unfound > 0 && <li className="inline-flex items-center gap-1"><span aria-hidden className="inline-block h-0 w-3 border-b border-dotted border-muted" />{unmade ? "not in the made record" : "found nowhere upstream"} ({unfound})</li>}
      </ul>
    </div>
  );
}

/** The paragraph an idea first appears in, the found phrase marked where it sits. */
function Paragraph({ text, phrase }: { text: string; phrase: string | null }) {
  const at = phrase ? Math.max(findFilmPhrase(text, phrase, "exact"), findFilmPhrase(text, phrase, "caseless")) : -1;
  return (
    <p className="whitespace-pre-line rounded-md border border-line bg-bg/60 p-2 text-meta leading-relaxed text-fg/90 [overflow-wrap:anywhere]">
      {at < 0 || !phrase ? text : (
        <>
          {text.slice(0, at)}
          <mark className="rounded-sm bg-warm/25 px-0.5 text-fg">{text.slice(at, at + phrase.length)}</mark>
          {text.slice(at + phrase.length)}
        </>
      )}
    </p>
  );
}

/** The clip's own frame at a second into it, decoded by the browser from the clip's media route. */
function FrameGrab({ url, seconds, fps }: { url: string; seconds: number; fps: number }) {
  const [frame, setFrame] = useState<{ src: string; width: number; height: number; index: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (typeof document === "undefined") return;
    let cancelled = false;
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.playsInline = true;
    video.src = url;
    const grab = () => {
      const at = Math.max(0, Math.min(seconds, Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.5 / fps) : seconds));
      const done = () => {
        video.removeEventListener("seeked", done);
        if (cancelled || !video.videoWidth) return;
        const width = Math.min(480, video.videoWidth);
        const height = Math.round((width * video.videoHeight) / video.videoWidth);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        try {
          canvas.getContext("2d")?.drawImage(video, 0, 0, width, height);
          setFrame({ src: canvas.toDataURL("image/jpeg", 0.85), width: video.videoWidth, height: video.videoHeight, index: Math.floor(at * fps) });
        } catch {
          setFailed(true);
        }
      };
      video.addEventListener("seeked", done);
      video.currentTime = at;
    };
    video.addEventListener("loadedmetadata", grab, { once: true });
    video.addEventListener("error", () => { if (!cancelled) setFailed(true); }, { once: true });
    return () => { cancelled = true; video.removeAttribute("src"); video.load(); };
  }, [url, seconds, fps]);
  if (failed) return <p className="text-2xs text-muted">The clip could not be decoded here, so its frame is not shown.</p>;
  if (!frame) return <p className="text-2xs text-muted">Decoding the clip&apos;s frame…</p>;
  return (
    <figure className="max-w-[16rem]">
      <img src={frame.src} alt={`Frame ${frame.index} of the clip`} width={frame.width} height={frame.height} className="block h-auto w-full rounded border border-line" />
      <figcaption className="font-mono text-3xs text-muted">frame {frame.index} of the clip ({frame.width}×{frame.height}), decoded by your browser</figcaption>
    </figure>
  );
}

function Hop({ node, view, clipSeconds }: { node: FilmThreadNode; view: FilmThreadView; clipSeconds: number | null }) {
  const token = STATE_TOKEN[node.link.state];
  const dashed = node.link.state === "broken" || node.link.state === "missing";
  return (
    <li
      data-thread-hop={node.id}
      data-link-state={node.link.state}
      style={{ ["--thread-depth" as string]: String(node.depth), borderLeftColor: tint(token, 70), borderLeftStyle: dashed ? "dashed" : "solid" }}
      className="ml-[calc(min(var(--thread-depth),3)*0.5rem)] min-w-0 space-y-1.5 border-l-2 py-1.5 pl-2.5 sm:ml-[calc(min(var(--thread-depth),6)*0.875rem)]"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-meta font-semibold text-fg [overflow-wrap:anywhere]">{node.title}</span>
        <LinkBadge link={node.link} />
        <ProvenanceTag kind={PROVENANCE[node.provenance]} detail={node.provenance === "plan" ? "planning_artifacts, read by id and by content sha" : node.provenance === "receipt" ? "the Run's Generation Receipt, checked against its own hashes" : "the project's record"} />
      </div>
      <p className={cn("text-2xs [overflow-wrap:anywhere]", node.link.state === "broken" ? "text-danger" : node.link.state === "missing" ? "text-warm" : "text-fg/80")}>{node.link.claim}</p>
      {node.detail && <p className="text-2xs text-muted">{node.detail}</p>}
      {node.media?.kind === "image" && (
        <figure className="max-w-[16rem]">
          {/* The Run's own output at its own shape: width and height are the file's, read on the server. */}
          <img src={node.media.url} alt={node.title} loading="lazy" width={node.media.width ?? undefined} height={node.media.height ?? undefined} className="block h-auto w-full rounded border border-line bg-black" />
          {node.media.width && node.media.height ? <figcaption className="font-mono text-3xs text-muted">{node.media.width}×{node.media.height}</figcaption> : null}
        </figure>
      )}
      {node.media?.kind === "video" && clipSeconds !== null && <FrameGrab url={node.media.url} seconds={clipSeconds} fps={view.clip?.fps ?? 24} />}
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
      {node.kind === "origin" && node.text ? <Paragraph text={node.text.text} phrase={node.link.phrase} /> : node.text ? <SpanText text={node.text} /> : null}
      {node.link.phrase && node.kind === "origin" && <p className="text-2xs text-fg/85">The phrase: “{node.link.phrase}” ({node.link.label}).</p>}
      {node.firsts.length > 0 && (
        <div className="text-2xs">
          <p className="text-muted">Runs of this thread&apos;s words held here and in no record upstream of it (each run whole, three words or more, quoted as this record holds it; each says how the thread&apos;s words match it):</p>
          <ul className="mt-0.5 space-y-0.5">
            {node.firsts.slice(0, 8).map((first) => (
              <li key={first.text} data-first-match={first.match} className="text-fg/85 [overflow-wrap:anywhere]">
                “{first.text.length > 160 ? `${first.text.slice(0, 157)}…` : first.text}”{" "}
                <span className={cn("font-mono text-3xs uppercase tracking-wider", first.match === "exact" ? "text-muted" : "text-warm")}>{first.match === "exact" ? "exact phrase" : "same words, other case"}</span>
              </li>
            ))}
            {node.firsts.length > 8 && <li className="text-muted">and {node.firsts.length - 8} more</li>}
          </ul>
        </div>
      )}
      <Checks checks={node.link.checks} />
    </li>
  );
}

export interface FilmThreadPanelProps {
  readonly projectId: string;
  readonly shotId: string;
  /** The film second the thread was pulled at. */
  readonly t: number;
  /** Film seconds per clip second (the export's retiming), 1 when it plays at its own speed. */
  readonly ratio: number;
  readonly onClose: () => void;
  /** Opens The Unmade on this shot: what else was written for its slot and section. */
  readonly onUnmade?: () => void;
}

export function FilmThreadPanel({ projectId, shotId, t, ratio, onClose, onUnmade }: FilmThreadPanelProps) {
  const [view, setView] = useState<FilmThreadView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setView(null);
    setError(null);
    const controller = new AbortController();
    fetchFilmThread(projectId, shotId, t, controller.signal).then(setView, (cause) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [projectId, shotId, t]);

  /* Pulled by a key or a button: bring it into view once, where it opened. */
  useEffect(() => {
    sectionRef.current?.scrollIntoView?.({ block: "start" });
  }, [shotId, t]);

  const clipSeconds = view?.cut && view.t !== null ? Math.max(0, (view.t - view.cut.start) / (ratio > 0 ? ratio : 1)) : null;
  const counts = view?.counts;
  return (
    <section ref={sectionRef} aria-label="The thread" className="min-w-0 scroll-mt-(--sticky-top) space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">The thread</h3>
        <ProvenanceTag kind="receipt" detail="every Run's receipt, checked against its own hashes; each file re-hashed now where it is on this host" />
        <ProvenanceTag kind="plan" detail="the planning records each pass read, by content sha" />
        <ProvenanceTag kind="depiction" detail="the spine, the indents and the colours are drawn: a picture of the links, not a measurement" />
        {onUnmade && <button type="button" onClick={onUnmade} title="Opens The Unmade on this shot: every other answer and version written for its slot and its section" className="focusable ml-auto rounded-md border border-brand-violet/50 bg-brand-violet/10 px-2 py-0.5 text-2xs text-fg hover:bg-brand-violet/20">Its unmade siblings</button>}
        <button type="button" onClick={onClose} className={cn("focusable rounded-md border border-line px-2 py-0.5 text-2xs text-muted hover:text-fg", !onUnmade && "ml-auto")}>Close the thread</button>
      </div>
      {error && <p className="text-meta text-danger">{error}</p>}
      {!view && !error && <p className="text-meta text-muted">Following the shot back by hash…</p>}
      {view && counts && (
        <>
          <p className="text-meta text-fg/90">
            Shot {view.index + 1} · {view.label}: {counts.hops} hops. {counts.verified} verified (by sha or exact phrase), {counts.named} named by record, {counts.missing} not found, {counts.broken} broken.
          </p>
          <ul className="space-y-0.5 text-2xs text-muted">
            {view.notes.map((note) => <li key={note}>{note}</li>)}
            <li>A dashed line is a hop that is broken or whose evidence is not there; it is drawn, never skipped.</li>
          </ul>
          <ol aria-label="Hops, from the frame back to the first words" className="min-w-0 space-y-1">
            {view.nodes.map((node) => <Hop key={node.id} node={node} view={view} clipSeconds={clipSeconds} />)}
          </ol>
        </>
      )}
    </section>
  );
}
