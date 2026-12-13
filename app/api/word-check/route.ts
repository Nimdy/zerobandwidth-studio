import { NextResponse, type NextRequest } from "next/server.js";
import { WordCheckRequestError, labWordRisks, parseWordCheckRequest } from "@/lib/projects/word-risks";
import { listCharacters } from "@/lib/projects/character-store";
import { listAdapters } from "@/lib/adapters/adapter-store";

export const dynamic = "force-dynamic";

/**
 * POST: the R&D Lab's Word check. Every word or phrase in the posted still or motion words that
 * an existing measured check flags, found in place, with the check's code, why it is drawn and where that was
 * measured (lib/projects/word-risks.ts). A READ computed from its body: nothing is stored, queued, rendered or sent
 * to a model. It is a POST only because the words can be long.
 *
 * Outside app/api/lab on purpose: the Lab's purity guard keeps the planning checks and the advisories this reads out
 * of every Lab route and module (tests/lab-purity.test.mjs), and nothing the Lab admits imports this.
 */
export async function POST(request: NextRequest) {
  try {
    const { text, options } = parseWordCheckRequest(await request.json().catch(() => null));
    /* W22 needs names to look for: the library's characters, read here (a read; the check itself stays pure). */
    const libraryNames = (await listCharacters()).map((character) => character.name).filter((name): name is string => typeof name === "string");
    /* A clip names its person by the adapter trigger, so its person is found by it too. */
    const adapterTriggers = [...new Set(listAdapters({ limit: 500 }).map((adapter) => adapter.trigger))];
    return NextResponse.json(labWordRisks(text, { ...options, libraryNames, adapterTriggers }), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof WordCheckRequestError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("The Word check failed", error);
    return NextResponse.json({ error: "The words could not be checked." }, { status: 500 });
  }
}
