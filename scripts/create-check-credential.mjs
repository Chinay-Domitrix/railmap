// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Issue a local Playwright password and a separate verifier for Wrangler.
 * Create the directory exclusively so a second run cannot replace a working key.
 * Deployment is a separate step. See docs/maintenance.md for rotation. */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

mkdirSync(".local", { recursive: true, mode: 0o700 });
mkdirSync(".local/checks", { mode: 0o700 });
const password = randomBytes(32).toString("base64url");
const authorization = "Basic " + Buffer.from("railmap:" + password).toString("base64");
const digest = createHash("sha256").update(authorization).digest("hex");
const expires = Date.now() + 365 * 24 * 60 * 60 * 1000;
const privateFile = { flag: "wx", mode: 0o600 };

writeFileSync(".local/checks/.env", `RAILMAP_CHECK_PASSWORD=${password}\n`, privateFile);
writeFileSync(".local/checks/.dev.vars", `CHECK_AUTH_SHA256=${digest}\nCHECK_EXPIRES=${expires}\n`, privateFile);
console.log("Railmap check credential expires", new Date(expires).toISOString());
