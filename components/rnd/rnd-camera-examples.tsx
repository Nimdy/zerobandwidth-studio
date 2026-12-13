"use client";

import { useEffect, useState } from "react";
import { CAMERA_EXAMPLES, cameraExampleTally, type CameraExample, type CameraExampleRun } from "@/lib/rnd/camera-examples";
import { viewUrl } from "@/lib/api-client";

/**
 * AN EXAMPLE PER CAMERA OPTION.
 *
 * Asked for directly: "we also need to provide Examples for each camera shot
 * possible." The obvious build is a gallery of the moves looking good; this is
 * the honest one, because rendering them WAS the experiment and nine of eleven
 * did not do what their own sentence promises.
 *
 * Every row links to the clip. The numbers here are triage — which cells to
 * open — and never the verdict, which is the rule the whole register runs on.
 */
const TONE: Record<CameraExample["verdict"], string> = {
  executes: "text-good",
  collapsed: "text-danger",
  "lost-subject": "text-danger",
  control: "text-muted",
};

const VERDICT_WORD: Record<CameraExample["verdict"], string> = {
  executes: "does what it says",
  collapsed: "did something else",
  "lost-subject": "ran off the subject",
  control: "baseline",
};

/**
 * Whether a clip is on this machine: "here", "gone" (the file server answered 404) or "unknown" (it did not answer).
 * These are the development machine's renders: a fresh install has none of them (UI review, 2026-12-12), so a clip that
 * is not here is named, not linked to a 404.
 */
type ClipPlace = "here" | "gone" | "unknown";

function Run({ run, label, place }: { run: CameraExampleRun | null; label: string; place?: ClipPlace }) {
  if (!run) {
    return <span className="text-meta text-muted">{label}: not rendered</span>;
  }
  const lost = run.lastFace === null;
  const reading = (
    <>
      <span className="text-muted">{label}</span>
      <span className={lost ? "font-semibold text-danger" : "font-semibold text-fg"}>
        {run.firstFace}
        {" → "}
        {lost ? "lost" : run.lastFace}
      </span>
      {run.ratio !== null && (
        <span className="tabular-nums text-muted">({run.ratio.toFixed(2)}×)</span>
      )}
    </>
  );
  if (place === "gone") {
    return (
      <span data-camera-clip="gone" title={`${run.cell}: the clip is not on this machine`} className="inline-flex items-baseline gap-1.5 text-meta">
        {reading}
        <span className="text-2xs text-muted">· clip not on this machine</span>
      </span>
    );
  }
  return (
    <a
      data-camera-clip={place ?? "unread"}
      href={viewUrl(run.clip)}
      target="_blank"
      rel="noreferrer"
      className="group inline-flex items-baseline gap-1.5 text-meta hover:underline"
      title={`${run.cell} — open the clip`}
    >
      {reading}
    </a>
  );
}

export function RndCameraExamples() {
  const [open, setOpen] = useState(true);
  const tally = cameraExampleTally();
  /* Where each clip is, read once when the table opens (a GET of each clip's first byte, its body dropped): a clip that is
     not on this machine is named, never linked to a 404. */
  const [places, setPlaces] = useState<Readonly<Record<string, ClipPlace>>>({});
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const runs = CAMERA_EXAMPLES.flatMap((row) => [row.house, row.tight]).filter((run): run is CameraExampleRun => run !== null);
    void Promise.all(runs.map(async (run): Promise<[string, ClipPlace]> => {
      try {
        const response = await fetch(viewUrl(run.clip), { cache: "no-store", headers: { Range: "bytes=0-0" }, signal: controller.signal });
        void response.body?.cancel().catch(() => undefined);
        return [run.cell, response.status === 404 ? "gone" : response.ok ? "here" : "unknown"];
      } catch {
        return [run.cell, "unknown"];
      }
    })).then((entries) => { if (!controller.signal.aborted) setPlaces(Object.fromEntries(entries)); });
    return () => controller.abort();
  }, [open]);
  const absent = Object.values(places).filter((place) => place === "gone").length;
  return (
    <section className="rounded-lg border border-line bg-panel/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-panel-2/40"
      >
        <span className="min-w-0">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Camera options, rendered
          </span>
          <span className="ml-2 text-meta text-muted">
            what each menu entry actually does ·{" "}
            <span className="text-good">{tally.executes} do what they say</span> ·{" "}
            <span className="text-danger">
              {tally.collapsed + tally.lost} of {tally.total} do not
            </span>
          </span>
        </span>
        <span className="shrink-0 text-meta text-muted">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-line px-3 py-3">
          <p data-camera-record className="text-meta leading-relaxed text-warm">
            A development record: these readings were measured on the development machine&apos;s own renders, and the clips are
            not part of an installation.{absent > 0 ? ` ${absent} of the clips are not on this machine, so they are named, not linked.` : ""}
          </p>
          <p className="text-meta leading-relaxed text-muted">
            One pixel-identical keyframe, one seed, one subject line; only the camera
            sentence differs, read off the shipped registry rather than retyped. The two
            columns are two OPENING FRAMES — the house rule at 174px, and the tighter
            opening where eight of ten moves were measured executing. The motion prompts
            are byte-identical across both, so the only difference is the start image.{" "}
            {tally.tightPending && (
              <span className="text-warm">The tight column is still rendering.</span>
            )}
          </p>

          <ul className="space-y-1.5">
            {CAMERA_EXAMPLES.map((row) => (
              <li
                key={row.moveId}
                className="rounded-md border border-line/70 bg-panel-2/40 px-2.5 py-2"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="text-[12px] font-semibold text-fg">{row.label}</span>
                  <span className={`text-meta font-semibold ${TONE[row.verdict]}`}>
                    {VERDICT_WORD[row.verdict]}
                  </span>
                </div>
                <p className="mt-0.5 text-2xs leading-relaxed text-muted">
                  <span className="uppercase tracking-wider">promises</span> {row.promises}
                </p>
                {row.phrase && (
                  <p className="mt-0.5 text-2xs italic leading-relaxed text-muted">
                    &ldquo;{row.phrase}&rdquo;
                  </p>
                )}
                <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <Run run={row.house} label="house 174px" place={row.house ? places[row.house.cell] : undefined} />
                  <Run run={row.tight} label="tight 206px" place={row.tight ? places[row.tight.cell] : undefined} />
                </div>
              </li>
            ))}
          </ul>

          <p className="text-2xs leading-relaxed text-muted">
            A verdict here is about the sentence this product SHIPS, not about the model.
            Scene-specific wording on a tight opening got eight of ten moves executing, and
            those cells are real — which is exactly why both columns are shown rather than
            one number.
          </p>
        </div>
      )}
    </section>
  );
}
