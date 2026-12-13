/**
 * BOARD-CHECK PRECISION ON REAL BOARDS (design §8.4). A local script, never a
 * gate and never an npm test: the boards it reads derive from the owner's
 * private bible, so their words stay on the machine that holds them.
 *
 * It GETs each board (read-only) from a running Cockpit, runs the SAME checks
 * the approval and the build run (`lintStoryboardBoard`, from this checkout),
 * and prints what fires, by rule and severity, with the words each matched.
 * A rule may fire on at most two panels that are not confirmed defects, after
 * the flagged images are opened; this prints the list to open.
 *
 *   node --experimental-strip-types --conditions react-server \
 *     --import ./scripts/register-path-aliases.mjs scripts/board-lint-precision.mjs \
 *     decdcc9d-439c-4a22-bcf7-818cca47db56 e20174a7-cfdd-44d1-90a6-e6eb3741bad9
 *
 * COCKPIT_URL overrides the default http://127.0.0.1:3001. Planned boards are
 * checked without their planning design (this reads the board, not the
 * planning store); the findings route on the Cockpit itself reads both.
 */

const lint = await import("@/lib/projects/board-lint");

const base = (process.env.COCKPIT_URL || "http://127.0.0.1:3001").replace(/\/$/, "");
const ids = process.argv.slice(2);
if (ids.length === 0) {
  console.error("Name one or more project ids.");
  process.exit(2);
}

async function get(path) {
  const response = await fetch(`${base}${path}`);
  if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
  return response.json();
}

const characters = await get("/api/characters").catch(() => null);
const libraryNames = Array.isArray(characters?.characters) ? characters.characters.map((c) => c.name) : [];

for (const id of ids) {
  const { board } = await get(`/api/projects/${encodeURIComponent(id)}/storyboard-board`);
  const payload = await get(`/api/projects/${encodeURIComponent(id)}`);
  const project = payload.project ?? payload;
  const findings = lint.lintStoryboardBoard({
    board,
    songDurationSeconds: project.song?.durationSeconds ?? null,
    fps: project.fps,
    nobody: project.castPolicy === "none",
    libraryNames,
  });
  const index = new Map(board.panels.map((panel) => [panel.id, panel.order]));
  const counts = {};
  for (const finding of findings) counts[`${finding.code} ${finding.severity}`] = (counts[`${finding.code} ${finding.severity}`] ?? 0) + 1;
  console.log(`\n${id}: ${board.panels.length} panels, ${lint.storyboardBoardLintMode(board)} board, ${findings.length} findings`);
  for (const [key, count] of Object.entries(counts)) console.log(`  ${key.padEnd(12)} ${count}`);
  for (const finding of findings) {
    const where = finding.scope.kind === "panel" ? `panel index ${index.get(finding.scope.id)}` : finding.scope.id ?? "board";
    console.log(`  ${finding.code.padEnd(4)} ${finding.severity.padEnd(6)} ${where.padEnd(18)} ${finding.segment ?? ""} | ${(finding.match ?? finding.observed ?? "").slice(0, 100)}`);
  }
}
