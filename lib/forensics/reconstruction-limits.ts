/** The governed reconstruction job's sealed-PLY limits (issue #18), mirrored from forensics-server/reconstruction_policy.py.
 * Shared by the server reader (reconstruction-parameters.ts re-exports the limit) and the browser display of a case's
 * trained splat (scene-source-types.ts), so a splat the job can seal is a splat the workspace can draw. */

/** reconstruction_policy.DERIVED_ARTIFACT_LIMIT: the job seals no exported PLY larger than this. */
export const RECONSTRUCTION_PLY_LIMIT = 512 * 1024 ** 2;
/** reconstruction_policy.PLY_BYTES_PER_GAUSSIAN: 62 float32 fields per Gaussian (position, normal, SH3, opacity, scale, rotation). */
export const RECONSTRUCTION_PLY_BYTES_PER_GAUSSIAN = 62 * 4;
/** The header room the policy reserves when it admits a configuration (hardMaxGaussians * 248 + 65536 <= the limit). */
export const RECONSTRUCTION_PLY_HEADER_ALLOWANCE = 65536;
/** The most Gaussians any configuration the policy admits can export: its hardMaxGaussians bound solved for the limit. */
export const RECONSTRUCTION_MAX_GAUSSIANS = Math.floor((RECONSTRUCTION_PLY_LIMIT - RECONSTRUCTION_PLY_HEADER_ALLOWANCE) / RECONSTRUCTION_PLY_BYTES_PER_GAUSSIAN);
