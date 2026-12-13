/**
 * A word diff (moved unchanged from the telemetry dashboard, 2026-11-24, wave 2 corr-2): the dashboard's prompt
 * comparison and the Director's "What changed from version N" (`components/director/revision-diff.tsx`) read one owner.
 * Pure and client-safe.
 */
export type WordDiffSegment = { op: "same" | "del" | "add"; text: string };

/** Word-level LCS diff — small inputs (prompts), good enough to show the changed clause. */
export function wordDiff(a: string, b: string): { op: "same" | "del" | "add"; text: string }[] {
  const aw = a.split(/\s+/).filter(Boolean);
  const bw = b.split(/\s+/).filter(Boolean);
  const n = aw.length;
  const m = bw.length;
  if (n * m > 250_000) return [{ op: "same", text: "(prompts too large to diff)" }];
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = aw[i] === bw[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: { op: "same" | "del" | "add"; text: string }[] = [];
  const push = (op: "same" | "del" | "add", text: string) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += ` ${text}`;
    else out.push({ op, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (aw[i] === bw[j]) { push("same", aw[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push("del", aw[i]); i++; }
    else { push("add", bw[j]); j++; }
  }
  while (i < n) { push("del", aw[i]); i++; }
  while (j < m) { push("add", bw[j]); j++; }
  return out;
}
