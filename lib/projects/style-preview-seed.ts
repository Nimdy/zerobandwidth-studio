/**
 * THE SEED THE 43 MEASURED PROBES WERE RENDERED AT.
 *
 * Its own tiny module because the browser needs it and the Recipe contract is
 * `server-only` -- importing that from the playground would drag `server-only`
 * into a client bundle and fail the build. The contract re-exports this rather
 * than declaring its own, so there is still one number.
 *
 * Why it is the default a producer gets: a new style rendered at this seed is
 * comparable with every proof already in the library, and comparing is the
 * whole point. A different seed answers the other real question -- is this
 * style a one-seed fluke -- which is why the lane accepts one at all.
 */
export const STYLE_PREVIEW_REFERENCE_SEED = 77001;
