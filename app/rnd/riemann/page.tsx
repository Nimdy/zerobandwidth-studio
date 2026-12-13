import { RiemannLab } from "@/components/rnd/riemann/riemann-lab";
import { parseRiemannLink } from "@/lib/riemann/ui/links";

export const dynamic = "force-dynamic";
export const metadata = { title: "Riemann Lab · ZeroBandwidth Studio" };

/**
 * RIEMANN LAB. The view and its subview come from the address (`?view=`, `&evidence=`, `&math=`, `&hypothesis=`,
 * `&run=`), validated: an unknown value opens the default instead of failing. Rendering the page reads nothing and
 * starts nothing; the client reads capabilities and recorded runs once mounted.
 */
export default async function RiemannPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <RiemannLab initial={parseRiemannLink(await searchParams)} />;
}
