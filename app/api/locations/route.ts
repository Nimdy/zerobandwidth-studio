import { NextResponse, type NextRequest } from "next/server";
import { createLocation, listLocations, LocationPlaceError } from "@/lib/projects/location-store";
import {
  LocationInputError,
  parseLocationCreateInput,
} from "@/lib/projects/location-input";

export const dynamic = "force-dynamic";

/**
 * Lists every Location in the library, worlds and places, most recently updated first.
 * Returns `{ locations }`. Writes nothing.
 */
export async function GET() {
  return NextResponse.json({ locations: await listLocations() });
}

/**
 * Creates a Location: a world, or a place in a world when `parentId` is given. No picture is rendered.
 * Body: `name`, `description`, optional `config` (place, timeOfDay, weather, lighting, mood, palette,
 * elements) and optional `parentId`; any other field is refused.
 * Returns `{ location }`. 400 on invalid input or when `parentId` names a place rather than a world;
 * 404 when the `parentId` world no longer exists.
 */
export async function POST(request: NextRequest) {
  let input;
  try {
    input = parseLocationCreateInput(await request.json().catch(() => null));
  } catch (error) {
    if (error instanceof LocationInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
  try {
    /* `parentId` makes the new Location a place in that world; refused when the world is gone or is itself a place. */
    const location = await createLocation(input);
    return NextResponse.json({ location });
  } catch (error) {
    if (error instanceof LocationPlaceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
