import { NextResponse, type NextRequest } from "next/server.js";
import { WordPiecesRequestError, parseWordPiecesRequest } from "@/lib/projects/word-pieces";
import { readWordPiecesFor } from "@/lib/training/word-pieces-server";
import { listCharacters } from "@/lib/projects/character-store";
import { listAdapters } from "@/lib/adapters/adapter-store";

export const dynamic = "force-dynamic";

/**
 * POST { text, kind }: how the text encoder each kind of words goes to splits them. Each word's
 * pieces exactly as the real tokenizer writes them, with where each stands in the words, the trigger check's rule on
 * each word (a name the tokenizer splits into two pieces that are words of their own reads as those two words), the
 * library's character names and adapter
 * triggers marked, and which encoder and tokenizer read them, with the tokenizer's hashes. Clip words: LTX 2.5's Gemma
 * tokenizer, read from its text-encoder file as the trigger check reads it. Still words: the FLUX.2 klein lanes' Qwen
 * tokenizer, as ComfyUI builds it; where that cannot be read, the answer says still words are not tokenized, never
 * LTX's pieces. A READ: CPU only, nothing stored, no weights read. A POST only because the words can be long.
 */
export async function POST(request: NextRequest) {
  try {
    const { text, kind } = parseWordPiecesRequest(await request.json().catch(() => null));
    const libraryNames = (await listCharacters()).map((character) => character.name).filter((name): name is string => typeof name === "string");
    const adapters = listAdapters({ limit: 500 }).map((adapter) => ({ sha256: adapter.sha256, subject: adapter.subject, state: adapter.state, trigger: adapter.trigger }));
    return NextResponse.json(await readWordPiecesFor({ text, kind, libraryNames, adapters }), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof WordPiecesRequestError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading the words' pieces failed", error);
    return NextResponse.json({ error: "The words could not be split into the tokenizer's pieces." }, { status: 500 });
  }
}
