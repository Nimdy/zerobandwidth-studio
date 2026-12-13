/**
 * Loader for the LIVE suite.
 *
 * Deliberately NOT `tests/setup.mjs`. That one redirects every data path —
 * project store, Cockpit database, ComfyUI input and output — into a throwaway
 * sandbox so a hermetic test can never touch real content. That is exactly right
 * for the hermetic suite and exactly wrong here: these tests assert against the
 * server's REAL stores, and a sandboxed process would be reading an empty
 * database while the server wrote to the actual one, so every assertion would
 * fail for a reason that has nothing to do with the product.
 *
 * What it keeps is the path-alias resolver, so live tests can import `@/lib/...`
 * to reuse the app's own constants instead of restating them. Restating them is
 * how a test ends up asserting a number the app stopped using.
 */

import { register } from "node:module";

register(new URL("../../scripts/path-alias-resolver.mjs", import.meta.url));
