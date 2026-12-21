import { expect, type Page } from "@playwright/test";
import { fulfillJson } from "./mobileAccount";

export function createRefreshSession(page: Page, baseURL: string) {
  const context = page.context();
  const token = (revision: string) => `fixture.${Buffer.from(JSON.stringify({ id: 1, jti: revision })).toString("base64url")}.test`;
  const initialAccessToken = token("initial");
  const renewedAccessToken = token("renewed");
  const refreshToken = "fixture-refresh";
  let refreshes = 0;
  const snapshot = () => page.evaluate(() => ({
    generation: localStorage.getItem("figurzilla:auth-generation"),
    documentTime: performance.timeOrigin,
  }));

  async function prepare() {
    // Both credentials must exist before AuthProvider captures the session.
    await context.addCookies([
      { name: "access_token", value: initialAccessToken, url: baseURL },
      { name: "refresh_token", value: refreshToken, url: baseURL },
      { name: "token_created_at", value: String(Date.now()), url: baseURL },
    ]);
    await page.route("**/auth/refresh", route => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: {
        "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "x-refresh-token",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      } });
      expect(route.request().method()).toBe("POST");
      expect(route.request().headers()["x-refresh-token"]).toBe(refreshToken);
      refreshes++;
      return fulfillJson(route, renewedAccessToken);
    });
  }

  async function beforeRefresh() {
    expect(refreshes).toBe(0);
    return snapshot();
  }

  async function expectRefreshed(before: Awaited<ReturnType<typeof snapshot>>) {
    await expect.poll(async () => (await context.cookies(baseURL)).find(cookie => cookie.name === "access_token")?.value).toBe(renewedAccessToken);
    expect((await context.cookies(baseURL)).find(cookie => cookie.name === "refresh_token")?.value).toBe(refreshToken);
    expect(await snapshot()).toEqual(before);
    expect(refreshes).toBe(1);
  }

  async function reconnect() {
    await page.waitForLoadState("networkidle");
    try {
      await context.setOffline(true);
      await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    } finally { await context.setOffline(false); }
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
    await page.waitForLoadState("networkidle");
  }

  return { prepare, beforeRefresh, expectRefreshed, reconnect, initialAccessToken, renewedAccessToken };
}

export type RefreshSession = ReturnType<typeof createRefreshSession>;

export async function checkCaseRefresh(page: Page, session: RefreshSession, routePattern: string, method: "POST" | "PUT", submit: () => Promise<void>) {
  const before = await session.beforeRefresh();
  let writes = 0;
  await page.route(routePattern, route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expect(route.request().method()).toBe(method);
    expect(route.request().headers().authorization).toBe(`Bearer ${session.initialAccessToken}`);
    writes++;
    return fulfillJson(route, { code: "TOKEN_INVALID_OR_EXPIRED", message: "Истёк токен" }, 401);
  });
  await submit();
  await session.expectRefreshed(before);
  await session.reconnect();
  await session.expectRefreshed(before);
  expect(writes).toBe(1);
}
