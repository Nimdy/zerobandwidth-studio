import "server-only";

/**
 * Public diagnostic projections must not reveal the host account or its home
 * directory. Preserve the useful path suffix while replacing only the
 * machine-identifying home prefix, so logs remain actionable without exposing
 * `/home/<user>`, `/mnt/<drive>/Users/<user>`, or Windows user paths.
 */
const PRIVATE_HOME_PREFIXES = [
  /\/mnt\/[a-z]\/Users\/[^/\s"'<>]+/gi,
  /\/[a-z]\/Users\/[^/\s"'<>]+/gi,
  /\/home\/[^/\s"'<>]+/g,
  /\/Users\/[^/\s"'<>]+/g,
  /\/root(?=\/|\b)/g,
  /[a-z]:\\Users\\[^\\\s"'<>]+/gi,
  /\\\\wsl(?:\.localhost)?\\[^\\\s"'<>]+\\home\\[^\\\s"'<>]+/gi,
];

export function redactPrivateHostPathText(value: string): string {
  return PRIVATE_HOME_PREFIXES.reduce(
    (redacted, pattern) => redacted.replace(pattern, "[private-path]"),
    value,
  );
}

export function redactPublicDiagnosticValue(value: unknown): unknown {
  if (typeof value === "string") return redactPrivateHostPathText(value);
  if (Array.isArray(value)) return value.map(redactPublicDiagnosticValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        redactPublicDiagnosticValue(entry),
      ]),
    );
  }
  return value;
}
