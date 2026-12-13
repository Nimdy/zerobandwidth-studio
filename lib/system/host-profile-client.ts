/* Which machine this is, read once per page from the system route (its profile decides which lanes run here). */
let hostReading: Promise<string | null> | null = null;
export function readHostProfile(): Promise<string | null> {
  hostReading ??= fetch("/api/system", { cache: "no-store" })
    .then(async (response) => response.ok ? ((await response.json()) as { platform?: { profileId?: string } }).platform?.profileId ?? null : null)
    .catch(() => { hostReading = null; return null; });
  return hostReading;
}

/** Forget the reading, so the next asks again (a test that changes machines between mounts). */
export function forgetHostProfileReading(): void {
  hostReading = null;
}
