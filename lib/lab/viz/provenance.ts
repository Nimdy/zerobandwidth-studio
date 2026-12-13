/**
 * WHERE EACH LAYER OF THE VISUALIZE TAB COMES FROM (pure, client-safe).
 *
 * Every layer the tab draws carries one of these tags, so a viewer can tell a
 * receipt fact from a timing the flight recorder heard, a number measured from
 * the take's own pixels, a telemetry reading, the Lab Run's own row, a rule
 * THIS build computes now, and a DEPICTION: a picture of a process nobody
 * recorded (the jitter of the points, the orbit of the camera, the colours
 * arriving). A depiction is always labelled as one.
 *
 * `tap` is a tensor cockpit-taps recorded inside the model during the take
 * (the Prism, Visualize v2): a real prediction or an arm's one-step
 * counterfactual, served only when its bytes re-hash to the receipt.
 *
 * `receipt` means the Run's Generation Receipt and nothing else (review,
 * 2026-09-27: the guardian's floors, which this build computes from its own
 * profile and an env override, and the memory policy on the Run's result
 * were both tagged "receipt"). A value from another writer gets that
 * writer's kind.
 */

export type LabProvenanceKind = "receipt" | "run" | "project" | "plan" | "room" | "flight" | "trace" | "measurement" | "telemetry" | "code" | "tap" | "depiction" | "journal" | "memwatch" | "ledger" | "switch" | "training" | "preview" | "estimate";

export interface LabProvenanceStyle {
  readonly label: string;
  /** What the kind means, in one line, for the tag's title. */
  readonly meaning: string;
  /** A theme token name (no colour literal lives outside the theme). */
  readonly token: string;
}

export const LAB_PROVENANCE: Readonly<Record<LabProvenanceKind, LabProvenanceStyle>> = Object.freeze({
  receipt: { label: "receipt", meaning: "read from the Run's Generation Receipt (the graph that ran, its bindings, its artifacts)", token: "--color-accent" },
  run: { label: "run row", meaning: "the Lab Run's own row (lab_runs): what it was asked for, and the result the worker settled on it", token: "--color-accent-soft" },
  project: { label: "project", meaning: "the project's own record (Film mode): its cut list, each shot's place on the song and any beats the artist typed, as the cockpit stores them", token: "--color-line-strong" },
  plan: { label: "plan", meaning: "a Director planning record (planning_artifacts): a pass's content, hashed when it was written; an accepted one is named by that sha by the pass that read it", token: "--color-brand-chrome" },
  room: { label: "room", meaning: "a Director brain call as its room pass recorded it (room_passes): its answer, the size of its reasoning and how it stopped, written when the pass finished", token: "--color-brand-violet" },
  flight: { label: "flight", meaning: "ComfyUI's execution messages as the Lab flight recorder froze them", token: "--color-brand-violet" },
  trace: { label: "trace", meaning: "projected from the trace table's rows, which expire", token: "--color-brand-magenta" },
  measurement: { label: "measured", meaning: "measured from the take's own decoded pixels or sound (in Film mode, also the song's)", token: "--color-good" },
  telemetry: { label: "telemetry", meaning: "the Run's telemetry context: memory and engine readings", token: "--color-warm" },
  tap: { label: "tensor tap", meaning: "the model's own predictions at each step, written by cockpit-taps inside ComfyUI, hashed into the Run's receipt, and re-hashed against it before anything is derived from them (the Prism)", token: "--color-brand-chrome" },
  code: { label: "this build", meaning: "computed now by this build's own code (its hardware profile, its constants, an environment override), not a record of what applied on the Run's day", token: "--color-muted" },
  depiction: { label: "depiction", meaning: "a picture of a process that was not recorded; drawn, not measured", token: "--color-danger" },
  journal: { label: "journal", meaning: "the Spark's systemd journal (Machine mode): the kernel's and systemd's own lines, as the journal import kept them, each with its own stamp and offset", token: "--color-fg" },
  memwatch: { label: "memwatch", meaning: "the hand-run memwatch sampler (Machine mode): MemAvailable, SwapFree and the ComfyUI process's RSS every 2 s, local time dated on import", token: "--color-good" },
  ledger: { label: "ledger", meaning: "the cockpit's own Run rows (Machine mode): cockpit_jobs and planning passes, what each was, when it started and ended, and what its row records", token: "--color-accent-soft" },
  switch: { label: "switch journal", meaning: "the Cockpit's memory-mode switch journal (Machine mode): each ComfyUI restart it made, why, and when it was issued", token: "--color-brand-magenta" },
  /* The Training Studio's three (spec B19, issue #181). */
  training: { label: "training", meaning: "the Training Run's own records: the supervisor's parse of ai-toolkit's lines (the loss and lr it printed, its events), memory and nvidia-smi samples, the checkpoints as saved and hashed", token: "--color-brand-violet" },
  preview: { label: "preview", meaning: "a picture the trainer drew with its own sampler inside the run (one stage of dev, 960x544): not a Lab take, and not judged", token: "--color-brand-magenta" },
  estimate: { label: "estimate", meaning: "arithmetic from named measured inputs (G0, this run's own steps, the Lab's medians); never a measurement", token: "--color-warm" },
});

export interface LabLayer {
  readonly id: string;
  readonly name: string;
  readonly provenance: LabProvenanceKind;
  readonly detail: string;
}
