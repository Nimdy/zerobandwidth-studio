# Director conversation and Advanced operations

Owner requirement, 2026-10-20: an artist must be able to complete a film through
ordinary Director conversation, or use Advanced controls. Both paths operate on
the same authoritative project records and validated operation handlers.

This supersedes the button-only admission and workspace-only review assumptions
in issues #157
and #163 of the private engineering repository, and the
2026-09-14 amendment in `adr/2026-09-08-artist-direction.md`. Historical records
and buttons remain; a button is an alternative interaction, not the authority
itself. This requirement does not make arbitrary model output executable.

For the motion-instruction handoff, the conversation carries the exact displayed
candidate's message, candidate hash and Shot identity. An explicit natural request
to save resolves that immutable proposal through the existing candidate Save
handler, source-mutation reservation and store transaction. The model cannot
supply replacement text or decide acceptance. Questions, generic assent and
preview context alone are not permission to save. A changed opening, instruction,
source revision or newer proposal refuses the operation. Stable request identities
and the existing acceptance record handle reconnect and replay.

Saving motion text is distinct from visually approving a still or clip, granting
GPU allowance, or submitting generation. The acknowledgement and follow-up read
identify the saved instruction and ask for the next bounded motion review. They do
not send the artist to a manual Save control or claim that animation happened.

The CPU browser regression uses the actual Director component, HTTP handlers,
planning runner, candidate issuer and Save owner with isolated synthetic assets
and a controlled model response. It tests the conversational operation handoff;
it is not evidence of creative model quality, real GPU execution, or complete
story-to-export conversational capability. Each remaining operation must be
connected and qualified through its existing owner before claiming that full
product acceptance criterion is met. Production Echo visual decisions remain the
artist's decisions.

A bounded motion-test proposal reads the saved Shot, opening bytes, package,
timing and seeds. Explicit one-Run approval in chat binds that displayed proposal
and uses the existing render admission, worker and guardian. The clip allowance
has its own source-bound ledger records; unrelated asset or still allowances do
not pay for motion. Run, receipt and allowance reservation commit together.
Reconnect returns the same Run, including after failed or stopped execution;
an interrupted admission reconciles through the existing same-Run owner.
No variants, replacement retries or visual acceptance follow from that approval.
Current image verdicts and playable clips are available in the Director review.

An explicit conversational KEEP or REJECT of a named Shot's clip carries the
displayed project, Shot, output locator, Run and byte hash. Advanced and Director
use the same clip approval and manual review owners. Approval commits only the
reviewed take; rejection preserves it and requests a revised proposal, without
admitting a replacement. Read-only review, refresh and request replay consume no
generation allowance. An interrupted decision reconciles its existing receipt;
an older request cannot overwrite a later artist verdict.

Review attribution follows the recorded conversation entry. An explicit
“As the simulated filmmaker, …” entry records an agent review; it does not
claim the owner's personal visual judgment. Ordinary owner entries and manual
review callers retain their existing human attribution. Agent media reviews
remain separate from owner-approval counts and claims.

An attribution mistake is corrected by appending an exact-event-bound receipt
correction. The original event, verdict, note, Run and media bytes remain intact;
the new event links the original event and the recorded correction request.
The historical `human-verdict` link name remains readable, with the payload's
actor identifying human or agent provenance. Correction admits no generation.

For later clean-start onboarding qualification: a selected, unchanged full-figure
`front` source can already be cast even when managed Headshot/Body slots are
empty. `characterIdentityBound()` and `characterBaselineReadiness()` describe
different operations. Director should explain the distinction and offer review
of the existing face/clothed figure or nonhuman construction, using the current
source rather than inventing a new identity. Conversational re-presentation and
confirmation of completed character references remain to qualify; they are not
prerequisites for animating Echo's existing opening images. Preserve the DGX
full-figure source requirement rather than substituting a headshot-only source.
