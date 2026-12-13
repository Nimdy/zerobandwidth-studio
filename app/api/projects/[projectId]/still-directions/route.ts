export const dynamic = "force-dynamic";

/**
 * RETIRED: answers 410 with `code: "retired"` and writes nothing.
 *
 * This drafted, previewed and ACCEPTED a still direction for every shot that had none, in one call, so directions no
 * artist had read were bound into renders, with no record of who accepted them: on the shot they could not be told
 * apart from an artist's. It had no UI, script, Director or tooling caller; its only other caller was the experiment
 * lane, retired with it. A shot's still direction is accepted from its own still panel, through
 * `shots/[shotId]/still-direction` (preview the exact inputs and instruction, then accept). The path stays in the route
 * table so a deployed build keeps its file list; it reads no body, imports no writer and fails closed.
 */
export async function POST() {
  return Response.json({
    error: "Accepting every shot's still direction in one call is retired: it accepted directions nobody reviewed. Accept each shot's still direction in its still panel: preview the exact inputs and instruction, then accept it.",
    code: "retired",
  }, { status: 410 });
}
