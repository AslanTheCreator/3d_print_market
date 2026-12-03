import { expect, type Page } from "@playwright/test";
import { fulfillJson } from "./mobileAccount";

export async function checkCaseRefresh(page: Page, baseURL: string, routePattern: string, method: "POST" | "PUT", submit: () => Promise<void>) {
  const context = page.context();
  await context.addCookies([{ name: "refresh_token", value: "fixture-refresh", url: baseURL },
    { name: "token_created_at", value: String(Date.now()), url: baseURL }]);
  let writes = 0, refreshes = 0;
  await page.route(routePattern, route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe(method);
    writes++;
    return fulfillJson(route, { code: "TOKEN_INVALID_OR_EXPIRED", message: "Истёк токен" }, 401);
  });
  await page.route("**/auth/refresh", route => {
    if (route.request().method() === "POST") refreshes++;
    return fulfillJson(route, "renewed");
  });
  await submit();
  await expect.poll(async () => (await context.cookies(baseURL)).find(cookie => cookie.name === "access_token")?.value).toBe("renewed");
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await context.setOffline(false);
  await page.waitForLoadState("networkidle");
  expect({ writes, refreshes }).toEqual({ writes: 1, refreshes: 1 });
}
