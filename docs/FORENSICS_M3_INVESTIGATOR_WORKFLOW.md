# Investigator questions, findings and reports

M3 adds analyst documentation to the existing Forensics workspace. It reuses
preserved originals, sealed receipts and governed display derivatives. Opening
a question, selecting a location or returning to a finding starts no analysis.

In an open case, add a question and associate its preserved sources. In the
image, video or audio viewer, select a location and choose **Add finding**.
Record the observation, choose its question and optionally attach exact
instrument findings. Interpretation, hypothesis, limitations and analyst review
are separate fields. An observation may cite no measurement.

Locations retain their measurement domain:

- Image rectangles use native stored-raster pixel edges, with an exclusive
  right and bottom edge. Fit, zoom, pan and declared EXIF orientation affect
  display only. The governed PNG and native artifact remain separately bound.
- Video intervals use rational display-relative seconds. Provisional navigation
  indexes remain distinct from F7.2 native ordinals. **Use retained native
  frames** selects actual source-bound frames; primary PTS, time base and clock
  origin must support an unambiguous join. A two-frame inspection does not
  establish coverage of every frame in a larger bookmarked interval.
- Audio intervals use occupied decoder-output sample frames: stream, integer
  sample rate, start and count. Whole-recording waveform/playback, a marked
  interval and bounded native measurement coverage remain distinct. Browser
  playback is approximate; its clock does not define saved sample boundaries.

**Correct / review finding** appends a complete new revision. Earlier wording,
anchor, question association and status remain available. Questions can be
revised or explicitly closed; a finding retains its exact question revision.
Request identities are durable and case-bound, and stale correction parents
refuse rather than overwrite a competing revision. New writes use the existing
origin checks, bounded JSON and audit write fence; there is no database migration.

In **Reports**, select questions, exact finding revisions and existing supporting
receipt packages. The investigator report leads with questions, observations,
interpretations and limitations, then shows source-bound visual references and
technical references. Image figures annotate the retained PNG; video figures
use retained, actually cited F7.2 PNGs; audio figures present existing envelope
bins. None is a new native measurement.

The prospective contracts are `forensic-investigator-record/v1`,
`forensic-investigator-report/v1` and `forensic-investigator-export/v1`.
The export retains the frozen analyst snapshot, unchanged F14 technical report,
exact existing receipt packages and declared original inclusion. Historical
report renderers and sealed packages remain authoritative under their original
contracts. The source-closure owner requires the new offline verifier companion
when staging `verify-forensic-bundle.py`.

Verify a downloaded package with the trusted source checkout's existing command:

```sh
python3 scripts/verify-forensic-bundle.py PATH_TO_ARCHIVE
```

The verifier checks retained artifacts, correction relationships, citation
coverage, visual derivations and exact report rendering. A hash preserves an
analyst statement; it does not establish its truth. Analyst review is neither
independent scientific qualification nor owner HUMAN KEEP. Authenticity,
causation, physical capture time and uninspected coverage remain UNKNOWN.

M3 changes no native implementation, analyzer specification, GPU authority or
LEGO admission. F5 remains EXPERIMENTAL / UNQUALIFIED; #18 remains DEFERRED.
