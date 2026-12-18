// SPDX-License-Identifier: AGPL-3.0-only
// See NOTICE.md in the repository root for the section 7(d) non-endorsement term.

/** Only expose the requested asset and our own descriptions. A proxy's error page,
 * redirect URL or status text can contain private information or active markup. */
export class AssetError extends Error {
  readonly url: string;

  constructor(
    path: string,
    readonly reason: string,
    readonly advice: string,
    cause?: unknown
  ) {
    const url = location.origin + path;
    super([reason, url, advice].join("\n"), { cause });
    this.url = url;
  }
}

/** Validate the response before a JSON, SVG or font decoder sees it. Fetch
 * exposes no HTTP status when the browser itself rejects the request. */
export async function fetchAsset(path: string, options?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(path, options);
  } catch (cause) {
    if (options?.signal?.aborted) throw cause;
    throw new AssetError(path, "No response received", "Check your connection and browser settings.", cause);
  }

  const status = "HTTP " + response.status;
  // Cloudflare identifies challenges explicitly. A 403 alone cannot tell us
  // whether a site rule, a corporate gateway or another intermediary denied access.
  if (response.headers.get("cf-mitigated") === "challenge") {
    throw new AssetError(
      path,
      "Verification required (" + status + ")",
      "Reload the page to complete the Cloudflare security check."
    );
  }
  if ([401, 403, 451].includes(response.status)) {
    throw new AssetError(
      path,
      "Access denied (" + status + ")",
      "A network filter or site security rule may have blocked this file. On a managed network, ask your administrator to review this URL."
    );
  }
  if (!response.ok) throw new AssetError(path, "File unavailable (" + status + ")", "");
  if (/^text\/html\b/i.test(response.headers.get("content-type") ?? "")) {
    throw new AssetError(
      path,
      "Unexpected web page (" + status + ")",
      "A sign-in page or network filter may have replaced the requested file."
    );
  }
  return response;
}

/** Use the existing live region even when the map fails before React mounts.
 * Keep the usual retry instructions for errors with no more specific remedy. */
export function showLoadError(element: HTMLElement, error: unknown, title: string, retry: string) {
  if (error instanceof AssetError) {
    const heading = document.createElement("strong");
    heading.textContent = title;
    const file = document.createElement("code");
    file.textContent = error.url;
    element.replaceChildren(heading, error.reason, file, error.advice || retry);
  } else {
    element.textContent = title + ". " + retry;
  }
  element.hidden = false;
}
