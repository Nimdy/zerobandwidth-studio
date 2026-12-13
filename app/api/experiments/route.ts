export const dynamic = "force-dynamic";

/**
 * RETIRED: answers 410 with `code: "retired"` and writes nothing.
 *
 * This set up a one-axis comparison: it created a project whose shots differed in one field and accepted their still
 * directions through the bulk still-direction lane, so every arm carried a direction no one had read. Its Bench page
 * was retired earlier and nothing else called it. A one-change comparison is a Ladder in the R&D Lab, where each arm
 * is compiled beside an unchanged control. The projects it made stay ordinary, readable projects. The path stays in
 * the route table so a deployed build keeps its file list; it reads no body, imports no writer and fails closed.
 */
export async function POST() {
  return Response.json({
    error: "Setting up an experiment project is retired: it accepted still directions nobody reviewed. Compare one change at a time with a Ladder in the R&D Lab, where each arm is compiled beside an unchanged control.",
    code: "retired",
  }, { status: 410 });
}
