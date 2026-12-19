// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

// stage.mjs copies this module beside the configured guard and range index.
// Only the guard calls the asset binding, after checking the host and login.
import guard from "./guard.mjs";
import spans from "./ranges.mjs";

export default {
  fetch(request, env) {
    const assets = {
      async fetch(authorized) {
        const { pathname } = new URL(authorized.url);
        const match = /^\/(object|range)\/(base|676|677|715|716)\.json$/.exec(pathname);
        if (!match) return env.RAILMAP.fetch(authorized);
        const [, source, part] = match;
        const result =
          source === "range"
            ? await env.BENCH.get("packed", { range: spans[part] })
            : await env.BENCH.get(part + ".json");
        if (!result) return new Response(null, { status: 404 });
        return new Response(result.body, { headers: { "Content-Type": "application/json" } });
      }
    };
    return guard.fetch(request, { ...env, RAILMAP: assets });
  }
};
