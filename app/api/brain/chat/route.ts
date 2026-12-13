import { NextResponse, type NextRequest } from "next/server";
import { BrainError, brainChat } from "@/lib/brain/client";
import {
  brainstormMessages,
  splitSuggestion,
  type ChatMsg,
} from "@/lib/brain/prompts";

export const dynamic = "force-dynamic";

/**
 * "Talk it out" brainstorm chat: the user thinks aloud about a character or
 * location; every brain reply ends with its current best one-line description
 * (parsed out as `suggestion`) so the UI can offer one-click Apply.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    topic?: "character" | "location";
    fields?: Record<string, string | undefined>;
    current?: string;
    messages?: ChatMsg[];
  } | null;

  if (
    (body?.topic !== "character" && body?.topic !== "location") ||
    !Array.isArray(body.messages) ||
    body.messages.length === 0
  ) {
    return NextResponse.json(
      { error: "Body must be { topic: 'character'|'location', messages: [...] }." },
      { status: 400 },
    );
  }
  const history = body.messages
    .filter(
      (m): m is ChatMsg =>
        !!m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string",
    )
    .slice(-12);

  try {
    const text = await brainChat(
      brainstormMessages({
        topic: body.topic,
        fields: body.fields ?? {},
        current: body.current,
        history,
      }),
      { maxTokens: 350, temperature: 0.8 },
    );
    const { reply, suggestion } = splitSuggestion(text);
    return NextResponse.json({ reply, suggestion });
  } catch (error) {
    if (error instanceof BrainError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("The brainstorm chat failed", error);
    return NextResponse.json({ error: "Brain request failed." }, { status: 502 });
  }
}
