/**
 * A look's palette, each colour once (owner, 2026-11-16: "scrolling the layout on the colors is crushing spacing"). A
 * Film look repeats a name across its palette groups; the board names it once, with its first role and how many groups
 * use it.
 */
export interface LookPaletteColour { readonly name: string; readonly hex: string; readonly role: string }

export function uniquePalette(colours: readonly LookPaletteColour[]): { name: string; hex: string; role: string; uses: number }[] {
  const seen = new Map<string, { name: string; hex: string; role: string; uses: number }>();
  for (const colour of colours) {
    const key = colour.name.trim().toLowerCase(), had = seen.get(key);
    if (had) had.uses++; else seen.set(key, { name: colour.name, hex: colour.hex, role: colour.role, uses: 1 });
  }
  return [...seen.values()];
}
