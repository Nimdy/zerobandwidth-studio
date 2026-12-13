import "server-only";

export const DEVELOPER_FIXTURE_ENV = "COCKPIT_DEV_FIXTURES" as const;

/**
 * Private qualification fixtures are an explicit server-side capability.
 *
 * Unit tests receive the capability automatically through NODE_TEST_CONTEXT so
 * deterministic contract fixtures remain usable. Every normal dev/production
 * process fails closed unless the operator deliberately sets the flag to `1`.
 */
export function developerQualificationFixturesEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env[DEVELOPER_FIXTURE_ENV] === "1") return true;
  if (env[DEVELOPER_FIXTURE_ENV] === "0") return false;
  return Boolean(env.NODE_TEST_CONTEXT);
}

export function developerFixtureUnavailableResponse(
  env: NodeJS.ProcessEnv = process.env,
): Response | null {
  if (developerQualificationFixturesEnabled(env)) return null;
  return Response.json(
    {
      error: "Developer qualification fixtures are not installed or enabled.",
      code: "developer_fixtures_disabled",
    },
    { status: 404 },
  );
}

export function guardDeveloperFixtureHandler<Args extends readonly unknown[]>(
  handler: (...args: Args) => Response | Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args): Promise<Response> => {
    const unavailable = developerFixtureUnavailableResponse();
    return unavailable ?? handler(...args);
  };
}
