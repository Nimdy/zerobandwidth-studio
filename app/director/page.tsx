import { DirectorBrain } from "@/components/director-brain/director-brain";
import { brainPlaceOf } from "@/lib/director/turn-trace-view";

export const metadata = {
  title: "Director Brain · ZeroBandwidth Studio",
  description: "See and explore the AI Director: how it understands a request, what it reads, which capability and models it uses, what it may do, and what reached you, from the records. Read-only.",
};

export const dynamic = "force-dynamic";

const one = (value: string | string[] | undefined) => typeof value === "string" && value.trim() ? value.trim() : null;

/**
 * THE DIRECTOR BRAIN (2026-11-29; since 2026-12-01 the Director itself, and `?view=developer&tool=trace|architecture|routing|runtime|evidence`
 * for its technical tools; the 2026-11-30 `?view=overview|architecture|live|routing|maturity` addresses still open the right place). `?project=<id>` opens a project's turns, `?scope=machine` the header chat with no
 * project and `?scope=all` every captured turn; `&turn=<turnId>` opens one turn (a trace id or `msg:<message id>`) and
 * `&compare=<turnId>` sets the second side of a comparison. The page reads everything itself, read-only.
 */
export default async function DirectorBrainPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const scope = one(params.scope), place = brainPlaceOf(one(params.view), one(params.tool));
  return (
    <section className="w-full min-w-0">
      <DirectorBrain
        initialProject={one(params.project)}
        initialScope={scope === "machine" || scope === "all" ? scope : null}
        initialTurn={one(params.turn)}
        initialCompare={one(params.compare)}
        initialView={place.view}
        initialTool={place.tool}
      />
    </section>
  );
}
