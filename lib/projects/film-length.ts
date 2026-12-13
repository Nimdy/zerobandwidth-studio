/**
 * A FILM LENGTH AS AN ARTIST TYPES IT (the Brief step's Length row, 2026-11-16): "3:00", "180", "45s", "2.5m" or
 * "3 minutes" → seconds; null for anything that is not a length. Range checks belong to the caller and the project
 * PATCH (lib/projects/validate.ts). Client-safe and pure.
 */
export function parseLengthInput(text: string): number | null {
  const value = text.trim().toLowerCase();
  const clock = /^(\d{1,2}):([0-5]\d)$/.exec(value);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const minutes = /^(\d{1,2}(?:\.\d+)?)\s*m(?:in(?:utes?)?)?$/.exec(value);
  if (minutes) return Math.round(Number(minutes[1]) * 60);
  const seconds = /^(\d{1,3})\s*(?:s(?:ec(?:onds?)?)?)?$/.exec(value);
  return seconds ? Number(seconds[1]) : null;
}
