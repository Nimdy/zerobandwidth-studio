"use client";
import * as React from "react";
import { buttonClass } from "@/components/ui/primitives";
import { Notice } from "@/components/ui/workbench";
import { Cell, Eyebrow, Tag } from "@/components/rnd/riemann/riemann-instruments";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import { RECORDED_KEY_SPACE_RUN, type RecordedKeySpaceRow } from "@/lib/riemann/research/key-space-recorded";
import {
  P_SIZE_BUCKETS, RECORDED_FAMILIES, buildKeySpaceCertificateRequest, marginWords, parseKeySpaceCertificateLayer, recordedRows, styleComparison,
  type KeySpaceCertificateLayer,
} from "@/lib/riemann/ui/key-space";
import { describeRun, formatProgress, isComputationRun, newIdempotencyKey, type CapabilitiesView } from "@/lib/riemann/ui/view-model";

/**
 * H-ZK-4 IN THE ADVANCED WORKSTATION (Experiments, hypothesis H-ZK-4, 2026-12-03). Two parts, both under the
 * hypothesis's own workbench rather than a new view:
 *  - THE RECORDED CERTIFICATES: every published parameter set of the offline qualification run qual-80e1f2d8 (the
 *    command-line engines on the DGX Spark), labelled recorded/offline. A row's "Verify here" admits the governed
 *    key-space-certificate computation for that set (POST /api/riemann/computations, one request under its own
 *    Idempotency-Key), and the row then shows what THIS installation computed, read from the run's verified layer.
 *  - KEY-SET STYLES ACROSS p SIZES: the recorded margins in bits, per style and prime size.
 * Reads are GETs (the layers of this installation's completed certificate runs); nothing starts until a press.
 */

/** This installation's verified certificate runs, by set id (the newest per set), read from their immutable layers. */
function useVerifiedCertificates(lab: RiemannLabState): ReadonlyMap<string, KeySpaceCertificateLayer & { readonly runId: string }> {
  const runs = lab.runs.phase === "ready" ? lab.runs.runs : [];
  const ids = runs.filter((run) => run.computation === "key-space-certificate" && run.state === "completed").map((run) => run.runId).slice(0, 12);
  const key = ids.join("|");
  const [layers, setLayers] = React.useState<Readonly<Record<string, KeySpaceCertificateLayer | null>>>({});
  React.useEffect(() => {
    let live = true;
    const wanted = key ? key.split("|") : [];
    for (const runId of wanted) {
      if (runId in layers) continue;
      void (async () => {
        try {
          const response = await fetch(`/api/riemann/atlas/layers/${runId}`, { cache: "force-cache" });
          const body = await response.json().catch(() => null);
          const layer = response.ok ? parseKeySpaceCertificateLayer(body) : null;
          if (live) setLayers((current) => ({ ...current, [runId]: layer }));
        } catch {
          if (live) setLayers((current) => ({ ...current, [runId]: null }));
        }
      })();
    }
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return React.useMemo(() => {
    const out = new Map<string, KeySpaceCertificateLayer & { runId: string }>();
    for (const runId of ids) {
      const layer = layers[runId];
      if (layer && !out.has(layer.setId)) out.set(layer.setId, { ...layer, runId });
    }
    return out;
  }, [key, layers]); // eslint-disable-line react-hooks/exhaustive-deps
}

const STATUS_WORDS: Readonly<Record<RecordedKeySpaceRow["status"], string>> = {
  CERTIFIED: "certified", NOT_CERTIFIED: "not certified", MISSING: "not evaluated", UNRECOGNISED: "not evaluated",
};

const n4 = (value: number | null) => (value === null ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 4 }));

export function KeySpaceRecordedPanel({ capabilities, lab, onEvidence }: { capabilities: CapabilitiesView; lab: RiemannLabState; onEvidence: (runId: string) => void }) {
  const [filter, setFilter] = React.useState("all");
  const [pending, setPending] = React.useState<{ setId: string; key: string } | null>(null);
  const keys = React.useRef(new Map<string, string>());
  const rows = recordedRows(filter);
  const verified = useVerifiedCertificates(lab);
  const availability = capabilities.computations.keySpaceCertificate;
  const watched = lab.watched?.run ?? null;
  const running = watched && isComputationRun(watched) && describeRun(watched).active ? watched : null;
  const mine = running && running.computation === "key-space-certificate" && lab.computeSubmit.phase === "done" && lab.computeSubmit.result === running.runId ? running : null;
  const busy = lab.computeSubmit.phase === "working" && lab.computeKind === "key-space-certificate";
  const verify = (setId: string) => {
    const built = buildKeySpaceCertificateRequest(availability.limits, setId);
    if (!built.ok) return;
    const key = keys.current.get(setId) ?? newIdempotencyKey();
    keys.current.set(setId, key);
    setPending({ setId, key });
    void lab.compute(built.request, key);
  };
  const styles = styleComparison();
  const certifiedCount = rows.filter((r) => r.status === "CERTIFIED").length;
  return (
    <Cell id="riemann-key-space" title="Recorded certificates · key-space injectivity" hue="violet"
      meta={<Tag hue="violet">recorded in offline qualification run {RECORDED_KEY_SPACE_RUN.run}</Tag>}>
      <div className="space-y-3">
        <p className="max-w-4xl text-meta leading-relaxed text-fg/85">
          Each row is a published CSIDH-family parameter set as the offline run recorded it: the command-line engines on the project&apos;s DGX Spark ({RECORDED_KEY_SPACE_RUN.where}).
          These numbers were <b className="text-fg">recorded offline, not measured on this installation</b>. <i>margin</i> = log₂(p + 4) − log₂ W in bits; positive means certified: distinct keys give distinct public curves (Theorem T).
          Not certified is not a collision. <i>every split</i> is H-ZK-5&apos;s relaxed margin for sets with CTIDH batches or WOMBats (recorded offline in run qual-d93db7b0): positive means certified under every split through a batch, which makes a meet-in-the-middle search&apos;s &quot;no spurious collision&quot; a theorem. Nothing here is a hardness, uniformity or post-quantum security claim.
        </p>
        <p className="text-meta text-muted">
          <b className="text-fg">Verify here</b> sends one governed computation, <span className="font-mono">POST /api/riemann/computations {"{"}&quot;kind&quot;: &quot;key-space-certificate&quot;, &quot;setId&quot;: …{"}"}</span>, under its own Idempotency-Key;
          the server re-derives every level of W before serving it, and the row then shows what this machine computed.
        </p>
        {!availability.available && <Notice tone="info" title="Verification is not offered here">{availability.reason ?? "The capabilities route does not offer the key-space certificate computation."}</Notice>}
        {mine && pending && <p role="status" className="text-meta font-semibold text-fg">{`${describeRun(mine).label}: ${pending.setId} · ${formatProgress(mine)}`}</p>}
        {lab.computeSubmit.phase === "failed" && lab.computeKind === "key-space-certificate" && <Notice tone="error" title="Not admitted">{lab.computeSubmit.message}</Notice>}
        <div role="radiogroup" aria-label="Scheme family" className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Eyebrow className="mr-1">Family</Eyebrow>
          {RECORDED_FAMILIES.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} onClick={() => setFilter(f.id)}
              className={`focusable rounded-full border px-2.5 py-1 text-meta font-semibold ${filter === f.id ? "border-accent/60 bg-accent/10 text-fg" : "border-line text-muted hover:text-fg"}`}>{f.label}</button>
          ))}
          <span className="ml-auto text-meta text-muted">{rows.length} sets · {certifiedCount} certified (recorded)</span>
        </div>
        <div className="max-h-[32rem] max-w-full overflow-auto rounded-lg border border-line/70">
          <table className="w-full min-w-[66rem] text-meta tabular-nums">
            <caption className="sr-only">Recorded injectivity certificates of the published parameter sets (offline run {RECORDED_KEY_SPACE_RUN.run}), and this installation&apos;s own verification</caption>
            <thead className="sticky top-0 bg-panel text-2xs text-muted">
              <tr>
                <th scope="col" className="px-2 py-1.5 text-left font-medium">Parameter set</th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">p bits</th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">keyed primes</th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">log₂ keys</th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">log₂ W</th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">margin (bits)</th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">level</th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium" title="H-ZK-5 part A (offline run qual-d93db7b0): the margin under every split through a batch, which covers a meet-in-the-middle search">every split (bits)</th>
                <th scope="col" className="px-2 py-1.5 text-left font-medium">recorded (offline)</th>
                <th scope="col" className="px-2 py-1.5 text-left font-medium">on this machine</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const here = verified.get(row.id);
                const evaluated = row.status === "CERTIFIED" || row.status === "NOT_CERTIFIED";
                const thisOne = pending?.setId === row.id && (busy || Boolean(mine));
                const blocked = !availability.available || !evaluated || busy || Boolean(running);
                return (
                  <tr key={row.id} className="border-t border-line/60 align-top">
                    <th scope="row" className="max-w-[22rem] px-2 py-1.5 text-left font-normal"><span className="block break-words text-fg">{row.scheme}</span><span className="block text-2xs text-muted">{row.variant}{row.note ? ` · ${row.note}` : ""}</span></th>
                    <td className="px-2 py-1.5 text-right">{row.pBits.toLocaleString("en-US")} <span className="text-2xs text-muted">({row.pMod8} mod 8)</span></td>
                    <td className="px-2 py-1.5 text-right">{row.nKeyed ?? "—"}</td>
                    <td className="px-2 py-1.5 text-right">{n4(row.log2Keys)}</td>
                    <td className="px-2 py-1.5 text-right">{n4(row.log2W)}</td>
                    <td className={`px-2 py-1.5 text-right font-semibold ${row.marginBits === null ? "text-muted" : row.marginBits > 0 ? "text-good" : "text-warm"}`}>{row.marginBits === null ? "—" : `${row.marginBits > 0 ? "+" : ""}${n4(row.marginBits)}`}</td>
                    <td className="px-2 py-1.5 text-right">{row.level ?? "—"}</td>
                    <td className={`px-2 py-1.5 text-right ${row.relaxedMarginBits === null ? "text-muted" : row.relaxedMarginBits > 0 ? "text-good" : "text-warm"}`}>{row.relaxedMarginBits === null ? "—" : `${row.relaxedMarginBits > 0 ? "+" : ""}${n4(row.relaxedMarginBits)}`}</td>
                    <td className="px-2 py-1.5"><Tag hue={row.status === "CERTIFIED" ? "good" : row.status === "NOT_CERTIFIED" ? "warm" : "neutral"}>{STATUS_WORDS[row.status]}</Tag></td>
                    <td className="px-2 py-1.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {here && (
                          <button type="button" onClick={() => onEvidence(here.runId)} title="Open this run's evidence" className="focusable rounded-sm text-left hover:underline">
                            <Tag hue={here.agreesWithRecord ? "good" : "danger"}>{here.agreesWithRecord ? "✓ matches the record" : "✗ differs from the record"}{here.marginBits !== null ? ` · ${here.marginBits > 0 ? "+" : ""}${n4(here.marginBits)}` : ""}</Tag>
                          </button>
                        )}
                        {evaluated && (
                          <button type="button" disabled={blocked} onClick={() => verify(row.id)}
                            title={!availability.available ? availability.reason ?? undefined : running ? "Waits for the running computation to finish." : undefined}
                            className={buttonClass("subtle", "sm")}>{thisOne ? "Verifying…" : here ? "Verify again" : "Verify here"}</button>
                        )}
                        {!evaluated && <span className="text-2xs text-muted">not evaluated by the run</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <section aria-labelledby="riemann-key-styles-title" className="min-w-0 space-y-2">
          <div id="riemann-key-styles-title"><Eyebrow hue="violet">Key-set styles across p sizes · recorded margins (bits)</Eyebrow></div>
          <div className="max-w-full overflow-x-auto rounded-lg border border-line/70">
            <table className="w-full min-w-[52rem] text-meta tabular-nums">
              <caption className="sr-only">Recorded certificate margins in bits by key-set style and prime size; positive means certified</caption>
              <thead className="text-2xs text-muted">
                <tr><th scope="col" className="px-2 py-1.5 text-left font-medium">Style</th>{P_SIZE_BUCKETS.map((b) => <th key={b} scope="col" className="px-2 py-1.5 text-right font-medium">{b.toLocaleString("en-US")}</th>)}</tr>
              </thead>
              <tbody>
                {styles.map((s) => (
                  <tr key={s.style} className="border-t border-line/60">
                    <th scope="row" className="px-2 py-1.5 text-left font-normal text-fg">{s.label}</th>
                    {P_SIZE_BUCKETS.map((b) => {
                      const cell = s.cells[b];
                      if (!cell) return <td key={b} className="px-2 py-1.5 text-right text-muted">—</td>;
                      const tone = cell.min > 0 ? "text-good" : cell.max < 0 ? "text-warm" : "text-fg";
                      return <td key={b} className={`px-2 py-1.5 text-right font-semibold ${tone}`} title={`${cell.sets} set${cell.sets === 1 ? "" : "s"}`}>{cell.min === cell.max ? marginWords(cell.min) : `${marginWords(cell.min)} … ${marginWords(cell.max)}`}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-meta text-muted">Columns are prime sizes in bits (each set placed at the nearest). A range covers several sets of one style and size. + is certified, − is not; the sign is in the text, the colour only repeats it. Recorded offline ({RECORDED_KEY_SPACE_RUN.run}).</p>
        </section>
        {lab.runs.phase === "unreadable" && <p className="text-meta text-muted">This installation&apos;s runs could not be read ({lab.runs.reason}); the &quot;on this machine&quot; column shows nothing until they can.</p>}
      </div>
    </Cell>
  );
}
