// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Serve the deployed atlas to authenticated browser tests. This Worker has
 * one service binding and no Cloudflare API credentials or public zone route. */
import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";

const privateCache = { "Cache-Control": "private, no-store" };

/** Hash the complete Basic header, including the account name. The password
 * is 32 random bytes, so the Worker only needs a non-reversible verifier. */
function authorized(request, env) {
  const header = request.headers.get("Authorization");
  const expires = Number(env.CHECK_EXPIRES);
  if (!header || !Number.isFinite(expires) || Date.now() >= expires) return false;
  const expected = Buffer.from(env.CHECK_AUTH_SHA256 ?? "", "hex");
  const actual = createHash("sha256").update(header).digest();
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== "https://railmap-checks.chinay.workers.dev") {
      return new Response(null, { status: 404, headers: privateCache });
    }
    if (!authorized(request, env)) {
      return new Response(null, {
        status: 401,
        headers: { ...privateCache, "WWW-Authenticate": 'Basic realm="Railmap checks"' }
      });
    }
    const { method } = request;
    if (method !== "GET" && method !== "HEAD") {
      return new Response(null, { status: 405, headers: { ...privateCache, Allow: "GET, HEAD" } });
    }

    // Build a fresh request. Credentials, cookies and caller-supplied headers
    // must never reach the production Worker, even during an HTTP redirect.
    const target = "https://railmap.chinay.dev" + url.pathname + url.search;
    const asset = await env.RAILMAP.fetch(new Request(target, { method, redirect: "manual" }));
    const response = new Response(asset.body, asset);
    response.headers.set("Cache-Control", privateCache["Cache-Control"]);
    return response;
  }
};
