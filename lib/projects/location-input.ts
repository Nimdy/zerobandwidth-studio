import type { LocationConfig } from "./types";
import { LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH, LOCATION_WORLD_LOOK_MAX_LENGTH } from "./location-establishing-recipe";
import { validatePromptText } from "./prompt-text";

export const LOCATION_NAME_MAX_LENGTH = 80;

const CREATE_FIELDS = new Set(["name", "description", "config", "parentId"]);
/* A place's world is chosen when it is created and never moved by a patch (2026-09-29). */
const PATCH_FIELDS = new Set(["name", "description", "config", "worldLook"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LOCATION_CONFIG_FIELDS = [
  "place",
  "timeOfDay",
  "weather",
  "lighting",
  "mood",
  "palette",
  "elements",
] as const satisfies readonly (keyof LocationConfig)[];
const LOCATION_CONFIG_FIELD_SET = new Set<string>(LOCATION_CONFIG_FIELDS);

export interface LocationCreateInput {
  readonly name: string;
  readonly description: string;
  readonly config?: LocationConfig;
  /** The world this place belongs to (a top-level Location), or absent for a world of its own. */
  readonly parentId?: string;
}

export interface LocationPatchInput {
  readonly name?: string;
  readonly description?: string;
  readonly config?: LocationConfig;
  /** A world's look; null (or blank) clears it. Refused on a place by the store. */
  readonly worldLook?: string | null;
}

export class LocationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocationInputError";
  }
}

function record(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  return value as Record<string, unknown>;
}

function rejectUnknownFields(
  input: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): void {
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new LocationInputError(`Location input contains unsupported field: ${unknown[0]}.`);
  }
}

function parseCreateName(input: Record<string, unknown>): string {
  const value = Object.hasOwn(input, "name") ? input.name : "";
  const textError = validatePromptText(value, "draft");
  if (textError) throw new LocationInputError(`Location name: ${textError}`);
  if ((value as string).length > LOCATION_NAME_MAX_LENGTH) {
    throw new LocationInputError(
      `Location name must be at most ${LOCATION_NAME_MAX_LENGTH} characters.`,
    );
  }
  return (value as string).trim();
}

function parsePatchName(value: unknown): string {
  const textError = validatePromptText(value, "executable");
  if (textError) throw new LocationInputError(`Location name: ${textError}`);
  if ((value as string).length > LOCATION_NAME_MAX_LENGTH) {
    throw new LocationInputError(
      `Location name must be at most ${LOCATION_NAME_MAX_LENGTH} characters.`,
    );
  }
  return (value as string).trim();
}

function parseDescription(value: unknown): string {
  const textError = validatePromptText(value, "executable");
  if (textError) throw new LocationInputError(`Location description: ${textError}`);
  if ((value as string).length > LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH) {
    throw new LocationInputError(
      `Location description must be at most ${LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH} characters.`,
    );
  }
  return value as string;
}

function parseWorldLook(value: unknown): string | null {
  if (value === null || (typeof value === "string" && value.trim() === "")) return null;
  const textError = validatePromptText(value, "executable");
  if (textError) throw new LocationInputError(`World look: ${textError}`);
  if ((value as string).length > LOCATION_WORLD_LOOK_MAX_LENGTH) {
    throw new LocationInputError(`World look must be at most ${LOCATION_WORLD_LOOK_MAX_LENGTH} characters.`);
  }
  return (value as string).trim();
}

export function parseLocationConfig(value: unknown): LocationConfig {
  const input = record(value);
  if (!input) throw new LocationInputError("Location config must be an object.");
  const unknown = Object.keys(input).filter((key) => !LOCATION_CONFIG_FIELD_SET.has(key));
  if (unknown.length > 0) {
    throw new LocationInputError(
      `Location config contains unsupported field: ${unknown[0]}.`,
    );
  }
  const config: LocationConfig = {};
  for (const key of LOCATION_CONFIG_FIELDS) {
    if (!Object.hasOwn(input, key)) continue;
    const textError = validatePromptText(input[key], "draft");
    if (textError) throw new LocationInputError(`Location config.${key}: ${textError}`);
    config[key] = input[key] as string;
  }
  return config;
}

export function parseLocationCreateInput(value: unknown): LocationCreateInput {
  const input = record(value);
  if (!input) throw new LocationInputError("Location input must be an object.");
  rejectUnknownFields(input, CREATE_FIELDS);
  return {
    name: parseCreateName(input),
    description: parseDescription(input.description),
    ...(Object.hasOwn(input, "config") ? { config: parseLocationConfig(input.config) } : {}),
    ...(Object.hasOwn(input, "parentId") && input.parentId !== null ? { parentId: parseParentId(input.parentId) } : {}),
  };
}

function parseParentId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new LocationInputError("Location parentId must be the id of an existing location.");
  }
  return value;
}

export function parseLocationPatchInput(value: unknown): LocationPatchInput {
  const input = record(value);
  if (!input) throw new LocationInputError("Location patch must be an object.");
  rejectUnknownFields(input, PATCH_FIELDS);
  return {
    ...(Object.hasOwn(input, "name") ? { name: parsePatchName(input.name) } : {}),
    ...(Object.hasOwn(input, "description")
      ? { description: parseDescription(input.description) }
      : {}),
    ...(Object.hasOwn(input, "config") ? { config: parseLocationConfig(input.config) } : {}),
    ...(Object.hasOwn(input, "worldLook") ? { worldLook: parseWorldLook(input.worldLook) } : {}),
  };
}
