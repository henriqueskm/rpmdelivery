import type { Request } from "@playwright/test";

// Next can cancel an Auth RSC stream when navigation replaces the current page, and leaving or
// reloading the panel cancels its background iFood read (the next panel asks again).
// Keep HTTP failures, API failures and every other network error as test failures.
export function isCancelledAuthNavigation(request: Request) {
  const url = new URL(request.url());
  const aborted = request.failure()?.errorText === "net::ERR_ABORTED" && request.resourceType() === "fetch";
  return aborted && ((request.headers().rsc === "1"
    && url.searchParams.has("_rsc")
    && ["/login", "/cadastro"].includes(url.pathname))
    || url.pathname === "/functions/v1/ifood-sync");
}
