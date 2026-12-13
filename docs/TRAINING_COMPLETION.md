# Training completion and evaluation

A subject LoRA is reused across shots and scenes. Rendering another scene does
not train it. A finished Training Run means the requested optimizer steps ended
and checkpoint files were recorded. It does not mean the artist accepted the
likeness or that a quality score passed.

The Training Studio separates these decisions:

1. **Run** keeps the trainer's previews, loss, checkpoint history and telemetry.
2. **Judge** reads finished Lab takes for a selected checkpoint and the exact
   judging words and seeds frozen into the Run. It prepares another take in
   Text → Video with visible, complete settings; rendering remains explicit.
   Strength zero keeps the same adapter graph for an untrained control.
3. **Compare** checks both receipts and records the artist's pair verdict through
   the existing verdict owner. The current Judge view is a side-by-side review;
   blind randomization and an automatic quality grade are not implemented.
4. **Use** opens the exact selected checkpoint in Text → Video. A candidate can
   be tested. Marking it available records an explicit artist decision; it does
   not select that adapter globally or add its trigger to a prompt.

Judge's report includes checkpoint hashes, tensor compatibility, recorded loss
windows, attempt timing, sampled memory, dataset/source provenance, trainer
previews, evaluation coverage and saved judgments. The JSON export retains the
underlying facts. Training loss is fit to the training set, not a likeness score.
Missing output scores, validation loss or frozen dataset inspection remain
missing. A later dataset inspection is never substituted for evidence at Start.

Existing takes are matched from executed receipt bindings, including the actual
seed and checkpoint locator, and their output identity. A controlled strength
pair additionally requires the ordinary package, the same recorded model
manifest and memory policy, no added observation workload, and only strength
differing in the recipe comparison. This is a bounded statement about recorded
execution, not a guarantee of deterministic output or model quality. Search and
pair-count limits are disclosed in the exported evaluation.

The Run strip's **Before** reference uses the plain original two-stage lane with
no adapter or observation policy. It is not a controlled comparison against the
trainer's different preview sampler. An adapted take can no longer become
Before simply because it is newer.

To improve a result, compare saved checkpoints and strengths first. If unwanted
clothing, backgrounds or captions were learned, inspect and correct the set for
a new Run. Additional steps on the same data do not diagnose that problem.

**Extend training…** creates a separate child Run from a finished ai-toolkit
Run's final weights and retained AdamW optimizer. The artist chooses additional
steps; the child keeps the frozen pictures, captions, learning rate and preview
plan, and records its parent and restoration hashes. The original Run and its
checkpoints remain available. A stopped child uses the same strict restoration
checks when resumed. The shared worker, guardian and supervisor own execution.

This continuation restores weights and optimizer moments, not an uninterrupted
random trajectory: random state was not retained and data order restarts. An
older Run's optimizer was not hashed at completion; its currently retained
snapshot is inspected and hashed when extension is requested, with that limit
in the child's lineage. More steps are an experiment, not an automatic upgrade.
The child report separates inherited steps, requested additional steps and its
own recorded loss samples.

The first live DGX continuation was verified on 2026-09-30: a separate child
advanced all 960 AdamW parameter states and the saved checkpoint from step 1,000
to 1,010. Its report contained exactly ten new finite loss observations. The
parent Run, retained weights and optimizer remained byte-identical, and both
final trainer previews were opened. This verifies continuation and preservation;
it does not show that another ten steps improve likeness. An earlier attempt
refused a legitimate Accelerate optimizer setup reload before any updates. Its
failed record is preserved; the corrected bootstrap was tested in a fresh child.

Development order after this loop: receipt-bound evaluation measurements; the
research attention taps; then the standalone guardian and workflow-diff packages
in issue #189. The guardian's admission check belongs before the ComfyUI prompt
queue executes a graph. A graph node alone cannot guard allocations that happen
before it. Pack licensing and public release are separate decisions; no 5090
measurement is implied by DGX qualification.
