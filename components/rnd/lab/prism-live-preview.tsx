"use client";
import { useEffect, useState } from "react";
import { COMFY_EVENTS_URL } from "@/lib/comfy/events-url";
import { labPrismPreviewNotice, type LabPrismPreview } from "@/lib/lab/lab-prism-preview";

/** Existing progress stream wakes reads. RGB arrives first; one bounded tiny
 * request per newly observed source follows, with no timer or retry after failure. */
export function LabPrismLivePreview({ runId, observationRevision }: { runId: string; observationRevision?:number }) {
  const [answer, setAnswer] = useState<LabPrismPreview | null>(null);
  const [tiny, setTiny] = useState<LabPrismPreview | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);
  const [error, setError] = useState<{ runId: string; reason: string } | null>(null);
  useEffect(() => {
    let current = true, pending = false, again = false, complete = false, tinyPending = false;
    let latest: LabPrismPreview | null = null;
    const attempted = new Set<string>(), abort = new AbortController();
    const events = new EventSource(COMFY_EVENTS_URL);
    const parse = async (response: Response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : `Preview answered ${response.status}.`);
      if (!body || body.runId !== runId || body.source !== "live-unsealed-callback-x0" || !Array.isArray(body.images)) throw new Error("Preview did not identify this Run.");
      return body as LabPrismPreview;
    };
    const improve = async (): Promise<void> => {
      if (!current || tinyPending || latest?.owner === "workflow-worker" || !latest?.images.some(image => !attempted.has(`${image.callbackIndex}:${image.sha256}`))) return;
      const source = latest.images.find(image => !attempted.has(`${image.callbackIndex}:${image.sha256}`))!;
      attempted.add(`${source.callbackIndex}:${source.sha256}`);
      tinyPending = true; setPreparing(runId);
      try {
        const body = await parse(await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/preview?depiction=tiny&callback=${source.callbackIndex}&sha256=${encodeURIComponent(source.sha256)}`, { cache: "no-store", signal: abort.signal }));
        if (current) setTiny(previous => ({ ...body, images: body.images.map(image => image.tiny ? image : previous?.runId === runId ? previous.images.find(prior => prior.sha256 === image.sha256 && prior.callbackIndex === image.callbackIndex && prior.tiny) ?? image : image) }));
      } catch (failure) {
        if (current) setTiny(previous => ({ runId, promptId: runId, status: "unavailable", source: "live-unsealed-callback-x0", images: previous?.runId === runId ? previous.images : [], reason: null,
          tinyReason: failure instanceof Error ? failure.message : "CPU preview unavailable; RGB depiction retained." }));
      } finally { tinyPending = false; if (current) { setPreparing(null); void improve(); } }
    };
    const read = async () => {
      if (!current || complete) return;
      if (pending) { again = true; return; }
      pending = true;
      try {
        const body = await parse(await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/preview`, { cache: "no-store", signal: abort.signal }));
        if (current) { latest = body; setAnswer(body); setError(null); complete = body.owner === "workflow-worker" ? body.observation?.sealed === true : body.images.length === 2; if (complete) events.close(); void improve(); }
      } catch (failure) { if (current) setError({ runId, reason: failure instanceof Error ? failure.message : "Live depiction unavailable." }); }
      finally { pending = false; if (again) { again = false; void read(); } }
    };
    events.onopen = () => { void read(); };
    events.onmessage = (event) => { try { if (labPrismPreviewNotice(JSON.parse(event.data), runId)) void read(); } catch { /* notice is not evidence */ } };
    void read();
    return () => { current = false; abort.abort(); events.close(); };
  }, [runId, observationRevision]);
  const own = answer?.runId === runId ? answer : null;
  const ownTiny = tiny?.runId === runId ? tiny : null;
  const images = own?.images.map(image => ownTiny?.images.find(candidate => candidate.sha256 === image.sha256 && candidate.callbackIndex === image.callbackIndex && candidate.tiny) ?? image) ?? [];
  const hasTiny = images.some(image => image.tiny);
  return <span className="flex h-full w-full flex-col overflow-hidden px-2 py-1 text-2xs text-muted" aria-label="Early motion preview">
    <span className="block shrink-0">Early motion preview · approximate</span>
    {images.map((image) => <span key={image.callbackIndex} className="flex min-h-0 flex-1 flex-col">
      <span className="block shrink-0">{image.tiny ? `Step ${image.step} · output frames ${image.tiny.outputFrames.join(", ")} · tiny CPU` : `Step ${image.step} · latent cells ${image.latentFrames.join(", ")}`}</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image.png} alt={`Run ${runId.slice(0, 8)} approximate stage-1 step ${image.step} ${image.tiny ? "CPU decode" : "latent RGB depiction"}`} className="block min-h-0 w-full flex-1 object-contain" style={{ imageRendering: image.tiny ? "auto" : "pixelated" }} />
    </span>)}
    <span className="line-clamp-2 shrink-0" title={ownTiny?.tinyReason ?? undefined}>{preparing === runId ? "Preparing CPU preview; RGB remains visible…" : error?.runId === runId ? error.reason : ownTiny?.tinyReason ? "CPU preview unavailable; latent RGB retained." : own?.reason ?? (images.length ? "" : "Waiting for this Run's step 2/3 callbacks…")}</span>
    <span className="block shrink-0">{own?.owner === "workflow-worker" ? "Worker-recorded approximate frames; face facts are advisory." : hasTiny ? "Approximate CPU decode; not final VAE frames or a face check." : "Gross framing only; not a decoded frame or face check."}</span>
  </span>;
}
