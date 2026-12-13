# F15 dry-run product corrections

These are bounded product corrections for the findings of the agent-operated F15 engineering dry run of 2026-11-04 (session `aba352f5`, 69 PASS / 0 FAIL / 5 PENDING / 2 NOT REACHED). The change is presentation and workflow only:
- no analyzer, receipt schema, archive format, verifier protocol, hash, evaluation allowlist or scientific claim changes;
- no historical record is rewritten;
- nothing here is scientific qualification, investigator beta acceptance or release approval.

## 1. Custody of a just-created artifact

**Finding.** After an investigator report was created, the only "Retain … SHA-256" message still showed the earlier case report's hash. The investigator report workbench created its archive in its own state, and the workspace message was never replaced.

**Correction.** One created-artifact notice now reports every archive creation path:
- case report;
- investigator report;
- receipt evidence bundle, including lineage export.

The notice reads only the creation response's own sealed server record:
- `exportId`, which must equal `record.id`;
- `record.sha256`;
- `record.byteLength`;
- `record.includeOriginals`;
- for a bundle, the receipt it packages.

It shows the artifact type, the artifact ID and the exact archive SHA-256. It states whether original media are included, tells the investigator to retain the hash independently, and links to that archive's download. It never shows the report SHA-256, the HTML or print digest, a nested package digest, or any value computed in the browser.

The notice is cleared when the next creation starts and when the case changes, so a failure never leaves an earlier success on screen. If the response does not identify the archive consistently, the notice says the identity is **unavailable**, offers nothing to copy, and points to the sealed record. An investigator report result is shown only while its own case is selected.

The investigator report panel now lists the same facts:
- artifact;
- export ID;
- archive SHA-256;
- archive bytes;
- original media.

**Tests.** `tests/forensics-artifact-custody.test.mjs` drives the dashboard against the real route handlers and store. Every displayed SHA-256 is compared with the archive bytes on disk. The tests cover:
1. the case report shows its own hash;
2. a later investigator report shows only its own hash;
3. the two are never interchanged, and no report, print, package or earlier-archive digest is offered;
4. switching between retained investigator reports keeps each one's identity;
5. a failed creation leaves no stale success and no hash;
6. an idempotent retry after a lost response shows the one retained archive and creates nothing new;
7. the displayed SHA-256 equals the exported bytes for case packages and receipt bundles;
8. exports with and without originals are reported from the record and not confused.

A further test refuses malformed, mismatched or digest-substituted responses.

## 2. Report navigation

The Reports task opens with a two-link **Report types** navigation:
- **Investigator report:** an investigator-authored report of questions, observations, interpretations and supporting evidence.
- **Case report:** selected case evidence, inspection records, findings and their limitations, sealed with an evidence package.

The case report is no longer inside a collapsed "Archival receipt reports · existing F14 workflow" disclosure, and no longer carries the investigator report's title. Its panels are labelled "Case report" and "Sealed case report". The APIs and both report formats are unchanged.

## 3. Finding creation

- **Record a finding** is always among the Guide's visible next actions when it applies (`partitionGuideActions`). It is never hidden in "More actions". The investigation panel also says where findings start.
- The finding drawer explains how to cite a measurement: tick the receipt, then tick each recorded finding you rely on, because a receipt alone cites nothing.
- Each cited receipt is labelled as a **receipt**. Its findings sit in a separate group, "Recorded findings of this receipt".
- A cited receipt without a selected finding is marked **Incomplete** in place, and the section summary counts incomplete citations.
- While no investigation question is selected, the disabled Save explains why, in a hint it is described by: "A finding answers an investigation question about this source. Select one above, or add one inline, to save."
- A refused save shows a "Finding not saved" error summary at the top of the form, which receives focus with a visible outline. It lists one button per correction: go to the question, or select a finding of a named receipt. Each button opens the section and focuses its first control.
- Validation messages, the zero-citation human observation, the separation of observation, interpretation and hypothesis, and the save contract are unchanged. Nothing is associated automatically.

## 4. Status

- A receipt sealed after a user stop reads **"Cancelled by user — recorded as failed completion"** in the Inspector and in every instrument workbench. The explanation says this does not indicate an analyzer malfunction.
- The source of that label is authoritative state only:
  - the receipt's own attempt status, matched by `attemptId`;
  - otherwise the recorded failure code.
- The sealed `completion` value is shown and never rewritten. A genuine failure still reads as a failure.
- The 3–5 s stale "running" came from the 5 s case refresh. The case now refreshes every 1.5 s **only while one of its attempts is queued or running**; otherwise it keeps 5 s. This is not a general polling increase.
- A newly announced report also refreshes its case once, so History and the retained-report list show it immediately.

## 5. Analyzer scope honesty

An evaluation instance can declare which installed analyzers its scope authorizes in `FORENSICS_EXECUTION_SCOPE`, a JSON object:

```json
{"schema":"forensics-execution-scope/v1","name":"F15 evaluation scope","authorized":["container","metadata"]}
```

This is **presentation only**:
- It grants, enables or refuses nothing. Enforcement stays where it is: for F15, the evaluation bridge refuses out-of-scope requests before native sees a byte.
- It is honoured only with `ZB_FORENSICS_EVALUATION=1`.
- Absent, the analyzer response and every label are exactly as before, so production is unchanged.
- Anything malformed authorizes nothing.

Under a scope, the picker marks an analyzer outside it "refused by scope". Its badge reads "Installed · Refused by F15 evaluation scope", and the guidance says a run is refused before any analysis starts and is recorded as a refusal. An authorized analyzer carries "Authorized by … · not qualification".

Availability, authorization and qualification stay separate statements. The existing UNQUALIFIED and NOT_DEMONSTRATED statements are unchanged.

**Reconciled in PR #60 (2026-11-05):** the evaluation launcher sets this variable from the verified plan's `scope.executeAnalyzers` (never a second list), and `post_start` refuses a dashboard that does not present exactly that scope. The bridge still enforces it. An excluded analyzer native does not offer reads "Unavailable · Refused by F15 evaluation scope".

## 6. Verifier wording

The receipt export toast's "Run the included verifier offline…" is gone. The created-artifact notice, the case report note and the investigator report note now all say to verify offline with your own trusted copy of the verifier, obtained separately and checked against its published SHA-256, with `--expected-sha256` and the retained value, because the copy inside an archive is not its own trust anchor.

The verifier protocol, `VERIFY.txt` inside archives, historical archives and every hash are unchanged.

## 7. Pixel Structure image-size limit (future capability decision)

**Bounds confirmed.** Pixel Structure v1 (F6.2) admits at most 4,194,304 pixels and 4,096 per side. That is about 4.2 megapixels. The bound matches its native raw-frame limit of 33,554,432 bytes, which is eight bytes per pixel at the bound, inside the frozen method's fixed CPU sandbox budget ([method](F6_2_PIXEL_METHOD.md)).

A typical 12 MP camera photo, such as 4000 × 3000 = 12,000,000 pixels, is refused at admission from its verified header, before any job starts. The refusal is preserved.

**Explanation now shown.**
- The refusal says this is the frozen bound of the method, not a defect in the image.
- It says no part of the image was measured, and no tile, resized copy or display image is measured in its place.
- It says JPEG Structure, Metadata and Container inspection still apply.
- The instrument guidance states the megapixel figure and that a 12 MP photo is outside the method.

**Decision recorded, not taken.** Supporting full-resolution camera photos is a future capability decision. It needs a new method version, either a larger validated envelope or explicit, recorded tiling with its own coverage semantics. It also needs its own resource budget, controls and qualification. Raising the constant in place would change a frozen measurement contract and is not done here.

## 8. Accessibility

**The "seven icon-only links without accessible names" were not unnamed.** They are the seven links of the closed Tools menu (Templates, Models, R&D, Runs, Telemetry, Logs, System), and each has a text name. The dry run's checker read `innerText`, which is empty for content inside a closed `<details>`. Chromium's accessibility tree, read with the menu open, names all fourteen navigation links. The navigation is unchanged.

**What was wrong.** Several icon buttons in the shell around the workspace were named only by a glyph: AI Director "◈", Theme "🎨", and the audio player's "↑", "⏮", "⏭" and "🔀". A button's content, not its `title`, is its accessible name, so a screen reader announced a symbol. Each now has an `aria-label` (AI Director, Theme, Load local audio, Previous track, Next track, Shuffle), Shuffle states `aria-pressed`, and Theme states `aria-expanded`.

**Announcements.** The created-artifact notice is inserted into a polite live region that stays mounted, so its arrival is announced. An unavailable identity is a `role="alert"`. The finding drawer's error summary is the single alert of a refused save, and it receives focus.

Keyboard reachability, visible focus and focus order were verified in the compiled browser at 1920×1080; the details are in the PR description. The shell's audio player comes first in the page's tab order. That is the shell's DOM order and is left for a separate shell change.

## Unchanged

The following are all unchanged:
- receipts, experiments, attempts and their sealed completion;
- archive formats and `VERIFY.txt`;
- the verifier;
- report schemas and HTML;
- analyzer availability and the admission path;
- the evaluation allowlist and bridge;
- F4/F5/F8.1 exclusion in F15;
- native code;
- production deployment.
