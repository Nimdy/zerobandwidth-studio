# Forensics Lab repository gates (#62)

Stabilization phase S1 brings the Forensics Lab into the three repository gates that `npm test` already enforces for the rest of the product. Nothing here changes an analyzer, receipt, coordinate, verifier or scientific claim.

## Control registry (`tests/live/control-registry.mjs`)

The scanner (`scripts/scan-ui-controls.mjs`) found 297 Forensics control lines with no entry. It also found 23 entries for controls that no longer exist:
- 21 belonged to the pre-analyst `forensics-workspace.tsx`, whose controls moved into the analyst panels;
- the geometry and spatial Run buttons had changed code.

Every Forensics line now has an entry written against its rendered code. That makes 353 entries: 42 LIVE and 311 LOCAL. The stale keys are removed, and the geometry and spatial classifications carry over to the new keys.

**LIVE** marks a line that reaches a server mutation, plus the existing receipt comparison read. Each LIVE entry names its endpoint, its effect and the test that drives the actual control (`verification: isolated`, with its boundary):

| Endpoint | Controls |
| --- | --- |
| `POST /api/forensics/cases` | Create a forensic case |
| `POST /api/forensics/cases/[id]/evidence` | Acquire a source file |
| `POST /api/forensics/experiments` | Run inspection, every instrument's Run/Prepare/Inspect (F6–F10, geometry, spatial, photo preview), Inspect selected interval |
| `POST /api/forensics/attempts/[id]/cancel` | Stop inspection (History and the interval panel) |
| `POST /api/forensics/cases/[id]/notes` | Append an analyst note |
| `POST /api/forensics/cases/[id]/investigation` | Save an investigation question; Save a finding |
| `POST /api/forensics/cases/[id]/lineage` | Record a lineage declaration |
| `POST /api/forensics/exports` | Export the evidence bundle; Export a declaration with its endpoint receipt |
| `POST /api/forensics/cases/[id]/reports` | Create case report |
| `POST /api/forensics/cases/[id]/investigator-reports` | Create investigator report |
| `POST /api/forensics/recovery` | Recover interrupted acquisitions |
| `POST /api/forensics/research-scenes/[sceneId]/render` | LEGO reference viewer: Start/Stop navigation, and every camera control while navigation is on |
| `GET /api/forensics/compare` | Compare two recorded receipts |

**LOCAL** covers navigation, task and tab switching, disclosures, sealed-receipt choosers that only read, playback and zoom, and draft fields. A draft field names the control that submits it.

Some lines carry both a draft and its submit; the submit makes the line LIVE. No mutating control is LOCAL. The LEGO reference viewer's camera controls are LIVE because, while navigation is on, each settled change admits a GPU render for that session.

Two LIVE controls had no test that pressed them, so this phase adds one for each. A deliberate mutation of each control makes its test fail:
- `the governed video navigation preparation admits its exact stream policy once through the workspace admission`;
- `the interval panel hands each result action its exact attempt or receipt and Stop requests only that cancellation`.

## Select primitive

The nine raw `<select>` elements now use `Select` from `components/ui/primitives.tsx`, keeping their labels, values, options, disabled states and handlers:
- `investigator-workbench.tsx`: question status, finding question, citation relation and coverage, review status;
- `investigator-report-workbench.tsx`: supporting package;
- `research-scene-viewer.tsx`: scene display mode, both source-camera choices.

The primitive draws its chevron as a background image. The three module rules that set `background` on those selects now set `background-color`, so the arrow shows. The investigator editor gains right padding for it.

## Public-alpha route manifest (`lib/recovery/public-alpha-route-mutation-manifest.json`)

| Route | Disposition |
| --- | --- |
| `POST forensics/cases/[id]/investigation` | planning-inventory: an append-only analyst record |
| `POST forensics/cases/[id]/investigator-reports` | planning-inventory: a private offline-verifiable archive |
| `POST forensics/cases/[id]/lineage` | planning-inventory: an append-only declaration |
| `POST forensics/cases/[id]/reports` | planning-inventory: a private offline-verifiable archive |
| `DELETE forensics/research-scenes/[sceneId]/render/[jobId]` | operational-cleanup: stops the session's own render |
| `POST forensics/research-scenes/[sceneId]/render` | delegated-fence: the deployed LEGO viewer's render facade |

All six already enforce the same-origin mutation check and JSON size limits. No access boundary changed.

**Open owner decision.** The research render route admits a GPU render of F5 research work, which is EXPERIMENTAL and UNQUALIFIED. It fails closed unless `FORENSICS_RESEARCH_SCENES=lego-30k/v1` is configured. Production has that setting because the LEGO viewer was deployed under owner authorization in #13. Its manifest entry records that existing boundary and approves nothing new. Whether research rendering belongs in an external public-alpha release is the owner's decision (#18).
