export const dynamic = "force-dynamic";

/**
 * RETIRED: answers 410 with `code: "retired"` and writes nothing.
 *
 * This passed the artist's gates on their behalf: it chose the first of the board's directions, made every cast card
 * that had a drawn proof official, and approved the board as `by: "autopilot"`, with nobody reviewing any of them. Its
 * decision log lived only in the HTTP response. Nothing called it, and the Director was barred from it. The gates are
 * the artist's: choose the direction, make each cast member official, and approve the board in its build panel
 * (Approve this board). Boards it approved keep their record and still read as "approved by a one-shot run". The path
 * stays in the route table so a deployed build keeps its file list; it reads no body, imports no writer and fails
 * closed.
 */
export async function POST() {
  return Response.json({
    error: "Passing the artist's gates for them is retired: it chose a direction, made cast cards official and approved the board with nobody reviewing them. Choose the direction, make each cast member official, and approve the board yourself in its build panel.",
    code: "retired",
  }, { status: 410 });
}
