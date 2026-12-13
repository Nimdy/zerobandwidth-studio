/**
 * THE CONTROL REGISTRY — what every control in the producer UI actually does.
 *
 * The problem this solves, in the user's words: "you know every option we have
 * in the UI is hooked to the action tested so there is no guessing about if the
 * toggling or settings or whatever of something truly is working".
 *
 * That guarantee cannot come from tests alone, because a test can only cover a
 * control someone remembered to write a test for, and the controls that go dead
 * are exactly the ones nobody remembered. So the guarantee comes from a closed
 * set instead: `scripts/scan-ui-controls.mjs` walks the source and finds every
 * interactive element; this file classifies each one; and
 * `control-coverage.test.mjs` fails if the two disagree in EITHER direction — an
 * unclassified control, or a registry entry for a control that no longer exists.
 * Adding a toggle therefore breaks the build until someone says what it does.
 *
 * THE FOUR BUCKETS
 *
 *   LIVE   — reaches a server mutation or a render. MUST name `endpoint`,
 *            `effect` (the observable change a test can assert), and `coveredBy`
 *            (the live test that asserts it). A LIVE entry with no `coveredBy`
 *            fails: "it calls an endpoint" is not evidence the endpoint works.
 *   LOCAL  — legitimately UI-only: expand/collapse, tab switch, lightbox, a
 *            filter over already-loaded data, a draft field that a separate
 *            submit control sends. MUST give `why`, so "local" cannot be used as
 *            a shrug. A draft field must name the control that submits it.
 *   PAUSED — deliberately fenced for public alpha. MUST name the `gate` that
 *            fails it closed, so the fence is auditable and can be lifted
 *            deliberately rather than found by accident.
 *   DEAD   — reaches nothing. MUST give `proof`. A DEAD entry is a BUG RECORD,
 *            not a resting state: the coverage test reports the list loudly and
 *            these are meant to be fixed or removed, not curated.
 *
 * WHY DEAD IS ALLOWED TO EXIST HERE AT ALL
 *
 * Because the alternative is worse. If the registry refused to admit a dead
 * control, the pressure would be to misfile it as LOCAL, and the honest list of
 * things that do not work would disappear — which is the exact failure the
 * Director Panel already demonstrated, where controls sat in the UI for months
 * looking operational. A named, proven DEAD entry is the useful state.
 */

/** @typedef {"LIVE" | "LOCAL" | "PAUSED" | "DEAD"} Bucket */

/**
 * Keyed by the scanner's content key: `<file>#<sha1-of-normalised-snippet>`,
 * suffixed `@n` for repeated identical snippets in one file. Position-free on
 * purpose — moving a control keeps its classification, changing what it does
 * forces a new one.
 *
 * @type {Record<string, {
 *   bucket: Bucket,
 *   label: string,
 *   endpoint?: string,
 *   method?: string,
 *   effect?: string,
 *   coveredBy?: string,
 *   why?: string,
 *   gate?: string,
 *   proof?: string,
 * }>}
 */
