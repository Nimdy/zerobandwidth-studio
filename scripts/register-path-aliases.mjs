import { register } from "node:module";

register(new URL("./path-alias-resolver.mjs", import.meta.url));
