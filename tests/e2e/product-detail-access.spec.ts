import { expect, test, type Page, type Route } from "@playwright/test";
import { fulfillJson, image, orderFixture, png } from "./helpers/mobileAccount";
import { giveawayFixture } from "./helpers/giveaway";
import { checkoutFixtureToken, checkoutPreviewResponse } from "./helpers/checkout";
import { apiImageRequestPath } from "@/shared/lib/image/apiImage";
import sharp from "sharp";

const api = "http://127.0.0.1:9";
const fixture = process.env.PLAYWRIGHT_FIXTURE_API_URL ??
  `http://127.0.0.1:${process.env.PLAYWRIGHT_FIXTURE_API_PORT ?? Number(process.env.PLAYWRIGHT_PORT ?? 3000) + 1}`;
const protectedPath = "/catalog/9401/detail";
const ordinaryPath = "/catalog/901/detail";
const ageTitle = "Товар доступен только с 18 лет";
const protectedName = "Проверочный товар 18+";
const protectedDescription = "Уникальное описание закрытой карточки";
const restricted = { code: "ADULT_CONTENT_RESTRICTED", message: "This product is available only to users aged 18 or older." };
const product = {
  ...orderFixture(1, "BOOKED", 1).product,
  id: 9401,
  name: protectedName,
  description: protectedDescription,
  imageIds: [77],
  reviews: [],
  participantId: 42,
};

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

async function mockSession(page: Page, baseURL: string, access?: string, refresh?: string) {
  await page.context().addCookies([
    ...(access ? [{ name: "access_token", value: access, url: baseURL }] : []),
    ...(refresh ? [{ name: "refresh_token", value: refresh, url: baseURL }] : []),
  ]);
  await page.route("**/api/config", route => fulfillJson(route, { apiUrl: api }));
  await page.route("https://mc.yandex.ru/**", route => route.abort());
  await page.route(api + "/**", route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/auth/profile" || pathname === "/participant") {
      return fulfillJson(route, {
        id: 11, login: "test-user", role: "USER", fullName: "Тестовый пользователь",
        mail: "fixture@example.test", addresses: [], accounts: [], transfers: [], socialNetworks: [],
      });
    }
    if (pathname === "/auth/login" && route.request().method() === "POST") {
      const mail = route.request().postDataJSON().mail;
      return fulfillJson(route, { access_token: mail.startsWith("minor") ? "minor" : "adult" });
    }
    if (pathname === "/images/metadata") return fulfillJson(route, [image]);
    return fulfillJson(route, []);
  });
}

async function logout(page: Page) {
  await page.getByRole("navigation", { name: "Действия в шапке сайта" })
    .getByRole("link", { name: "Профиль", exact: true }).click();
  await page.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/login/);
}

async function login(page: Page, role: "adult" | "minor") {
  await page.getByLabel(/^Email/).fill(`${role}@example.test`);
  await page.getByLabel(/^Пароль/).fill("fixture-password");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
}

async function mockProduct(page: Page, respond: (route: Route, bearer?: string) => unknown) {
  await page.route(api + "/product/9401", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    await respond(route, route.request().headers().authorization);
  });
}

test.skip(!!process.env.TEST_BASE_URL && !process.env.PLAYWRIGHT_FIXTURE_API_URL, "Requires SSR API fixture");

test("public HTML and Flight retain ordinary SEO and omit the protected data", async ({ request }) => {
  for (const flight of [false, true]) {
    const headers: Record<string, string> = flight ? { RSC: "1" } : { "User-Agent": "Googlebot" };
    const normal = await request.get(ordinaryPath, { headers });
    const adult = await request.get(protectedPath, { headers });
    expect(normal.ok() && adult.ok()).toBe(true);
    expect(adult.headers()["cache-control"]).toMatch(/no-store/);
    if (flight) expect(adult.headers()["content-type"]).toContain("text/x-component");
    const normalBody = await normal.text();
    const adultBody = await adult.text();
    expect(normalBody).toContain("Тестовая коллекционная фигурка");
    expect(adultBody).toContain("Товар 18+");
    for (const secret of [protectedName, protectedDescription, image.mediumUrl]) expect(adultBody).not.toContain(secret);
    if (!flight) {
      expect(normalBody).toContain('property="og:title" content="Тестовая коллекционная фигурка"');
      expect(adultBody).toMatch(/<meta name="robots" content="[^"]*noindex/);
    }
  }
});

for (const role of ["guest", "minor", "unknown-age", "admin", "adult"]) {
  test(`direct URL respects the server verdict for ${role}`, async ({ page, baseURL }) => {
    const reads: Array<string | undefined> = [];
    await mockSession(page, baseURL!, role === "guest" ? undefined : role);
    await mockProduct(page, (route, bearer) => {
      reads.push(bearer);
      return bearer === "Bearer adult" ? fulfillJson(route, product) : fulfillJson(route, restricted, 403);
    });
    await page.goto(protectedPath);
    if (role === "adult") {
      await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
      await expect(page.getByRole("img", { name: `${protectedName} 1` })).toHaveAttribute("src", image.mediumUrl);
      await expect(page.locator(`head link[rel="preload"][as="image"][href="${image.mediumUrl}"]`)).toHaveCount(0);
    } else {
      await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
      await expect(page.getByRole("heading", { name: protectedName })).toHaveCount(0);
      const signIn = page.getByRole("main").getByRole("link", { name: "Войти" });
      if (role === "guest") await expect(signIn).toHaveAttribute("href", /redirect=%2Fcatalog%2F9401%2Fdetail/);
      else await expect(signIn).toHaveCount(0);
    }
    expect(reads).toEqual(role === "guest" ? [] : [`Bearer ${role}`]);
  });
}

test("protected gallery uses direct URLs in the preview, thumbnails and fullscreen", async ({ page, baseURL }) => {
  const localImage = new URL("/__playwright-image-sizing.png", baseURL!).href;
  const first = {
    ...image,
    mediumUrl: `${localImage}?size=medium`,
    thumbnailUrl: `${localImage}?size=thumbnail`,
    originalUrl: `${localImage}?size=original`,
  };
  await mockSession(page, baseURL!, "adult");
  await mockProduct(page, route => fulfillJson(route, { ...product, imageIds: [77, 78] }));
  await page.route(api + "/images/metadata?*", route => fulfillJson(route, [first, { ...first, id: 78 }]));
  await page.goto(protectedPath);
  const gallery = page.getByTestId("product-gallery");
  const preview = gallery.getByRole("img", { name: `${protectedName} 1`, exact: true });
  await expect(preview).toHaveAttribute("src", first.mediumUrl);
  await expect(gallery.locator('img[srcset]')).toHaveCount(0);
  await expect(gallery.getByRole("img", { name: `${protectedName} миниатюра 1` })).toHaveAttribute("src", first.thumbnailUrl);
  await gallery.getByRole("button", { name: "Открыть полноэкранную галерею" }).click();
  const fullscreen = page.getByRole("dialog", { name: "Полноэкранная галерея изображений товара" });
  await expect(fullscreen.getByRole("img", { name: `${protectedName} 1` })).toHaveAttribute("src", first.originalUrl);
});

test("v1.43 gallery reads each variant with JWT and releases object URLs on logout", async ({ page, baseURL }) => {
  const variants = ["original", "medium", "thumbnail"];
  const reads: string[] = [];
  const metadata = [77, 78].map(id => ({
    ...image,
    id,
    originalUrl: `${api}/images/${id}/original`,
    mediumUrl: `${api}/images/${id}/medium`,
    thumbnailUrl: `${api}/images/${id}/thumbnail`,
  }));
  await page.addInitScript(() => {
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = url => {
      document.documentElement.dataset.revokedImage = url;
      revoke(url);
    };
  });
  await mockSession(page, baseURL!, "adult");
  await mockProduct(page, (route, bearer) => bearer === "Bearer adult"
    ? fulfillJson(route, { ...product, imageIds: [77, 78] })
    : fulfillJson(route, restricted, 403));
  await page.route(api + "/images/metadata?*", route => fulfillJson(route,
    route.request().headers().authorization === "Bearer adult" ? metadata : []));
  await page.route(/\/images\/\d+\/(original|medium|thumbnail)$/, route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (route.request().headers().authorization !== "Bearer adult") return fulfillJson(route, null, 404);
    reads.push(new URL(route.request().url()).pathname.split("/").at(-1)!);
    return route.fulfill({ body: Buffer.from(png, "base64"), contentType: "image/png",
      headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
  });
  await page.goto(protectedPath);
  const gallery = page.getByTestId("product-gallery");
  const preview = gallery.getByRole("img", { name: `${protectedName} 1`, exact: true });
  await expect(preview).toHaveAttribute("src", /^blob:/);
  await expect(gallery.getByRole("img", { name: `${protectedName} миниатюра 1` })).toHaveAttribute("src", /^blob:/);
  expect(reads).not.toContain("original");
  await gallery.getByRole("button", { name: "Открыть полноэкранную галерею" }).click();
  const fullscreen = page.getByRole("dialog", { name: "Полноэкранная галерея изображений товара" });
  await expect(fullscreen.getByRole("img", { name: `${protectedName} 1` })).toHaveAttribute("src", /^blob:/);
  expect(new Set(reads)).toEqual(new Set(variants));
  await expect(gallery.locator("img[srcset]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await logout(page);
  await expect(page.locator("html")).toHaveAttribute("data-revoked-image", /^blob:/);
  await page.goto(protectedPath);
  await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
  await expect(page.locator("main img[src^='blob:']")).toHaveCount(0);
});

test("v1.43 giveaway drops stale fields after access is denied and on history traversal", async ({ page, baseURL }) => {
  const secret = "Защищённый приз из v1.43";
  const url = "/giveaways/8101";
  let allowed = true;
  await mockSession(page, baseURL!, "adult");
  await page.route(api + "/giveaways/products/8101", route => {
    if (route.request().headers().authorization !== "Bearer adult" || !allowed) return fulfillJson(route, restricted, 403);
    return fulfillJson(route, giveawayFixture({ name: secret, imageIds: [], startAt: new Date(Date.now() - 60_000).toISOString(),
      endAt: new Date(Date.now() + 600_000).toISOString(), status: "ACTIVE" }));
  });
  await page.goto(url);
  await expect(page.getByRole("heading", { name: secret })).toBeVisible();
  await expect(page.getByRole("link", { name: "Участвовать в Telegram" })).toBeVisible();
  allowed = false;
  await page.getByRole("button", { name: "Обновить розыгрыш" }).click();
  await expect(page.getByRole("heading", { name: "Розыгрыш недоступен" })).toBeVisible();
  await expect(page.getByText(secret)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Участвовать в Telegram" })).toHaveCount(0);
  await page.getByRole("link", { name: "На главную" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${url}$`));
  await expect(page.getByRole("heading", { name: "Розыгрыш недоступен" })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(secret)).toHaveCount(0);
});

test("v1.43 cached and late adult suggestions cannot appear to a minor", async ({ page, baseURL }) => {
  const secret = "Закрытая подсказка v1.43";
  const started = deferred();
  const pending = deferred();
  const finished = deferred();
  const reads: (string | undefined)[] = [];
  await mockSession(page, baseURL!, "adult");
  await page.route(api + "/products/names/find?*", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const bearer = route.request().headers().authorization;
    reads.push(bearer);
    if (bearer !== "Bearer adult") return fulfillJson(route, ["Обычная подсказка"]);
    if (new URL(route.request().url()).searchParams.get("name") === "поздняя") {
      started.release();
      await pending.promise;
      try { await fulfillJson(route, [secret]); }
      finally { finished.release(); }
    } else {
      await fulfillJson(route, [secret]);
    }
  });
  await page.goto(ordinaryPath);
  await expect(page.getByRole("heading", { name: "Тестовая коллекционная фигурка", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Профиль", exact: true })).toHaveAttribute("href", "/dashboard");
  const search = page.getByRole("combobox", { name: "поиск по сайту" });
  await search.click();
  await search.fill("подсказка");
  await expect(page.getByRole("option", { name: secret, exact: true })).toBeVisible();
  await search.fill("поздняя");
  await started.promise;
  try {
    await logout(page);
    await search.click();
    await search.fill("подсказка");
    await expect(page.getByRole("option", { name: "Обычная подсказка", exact: true })).toBeVisible();
    expect(reads).toContain(undefined);
    await search.press("Escape");
    await login(page, "minor");
    await expect(page).not.toHaveURL(/\/auth\/login/);
    await search.click();
    await search.fill("подсказка");
    await expect(page.getByRole("option", { name: "Обычная подсказка", exact: true })).toBeVisible();
    await search.fill("поздняя");
    await expect.poll(() => reads.filter(bearer => bearer === "Bearer minor")).toHaveLength(2);
  } finally {
    pending.release();
  }
  await finished.promise;
  await expect(page.getByText(secret, { exact: true })).toHaveCount(0);
});

test("v1.43 another tab's logout drops age content without replacing the current document", async ({ context, page, baseURL }) => {
  await page.addInitScript(() => {
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = url => { document.documentElement.dataset.revokedImage = url; revoke(url); };
  });
  await mockSession(page, baseURL!, "adult");
  await mockProduct(page, (route, bearer) => bearer === "Bearer adult"
    ? fulfillJson(route, product) : fulfillJson(route, restricted, 403));
  await page.route(api + "/images/metadata?*", route => fulfillJson(route,
    route.request().headers().authorization === "Bearer adult" ? [{ ...image,
      mediumUrl: `${api}/images/77/medium`, thumbnailUrl: `${api}/images/77/thumbnail`,
      originalUrl: `${api}/images/77/original`,
    }] : []));
  await page.route(/\/images\/77\/(medium|thumbnail|original)$/, route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (route.request().headers().authorization !== "Bearer adult") return fulfillJson(route, null, 404);
    return route.fulfill({ body: Buffer.from(png, "base64"), contentType: "image/png",
      headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
  });
  await page.goto(protectedPath);
  await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
  await expect(page.getByRole("img", { name: `${protectedName} 1` })).toHaveAttribute("src", /^blob:/);
  const documentStartedAt = await page.evaluate(() => performance.timeOrigin);

  const neighbor = await context.newPage();
  await mockSession(neighbor, baseURL!, "adult");
  await neighbor.goto("/dashboard");
  await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(neighbor).toHaveURL(/\/auth\/login/);
  await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Войти", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: protectedName })).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-revoked-image", /^blob:/);
  await login(neighbor, "minor");
  await expect(neighbor).not.toHaveURL(/\/auth\/login/);
  await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
  await expect(page.locator("main img[src^='blob:']")).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);
});

test("image variants can only be read from the configured API and exact path", () => {
  const base = "https://backend.example/api";
  expect(apiImageRequestPath("https://backend.example/api/images/5/original", base)).toBe("/images/5/original");
  for (const url of [
    "https://other.example/api/images/5/original", "https://backend.example/images/5/original",
    "https://user@backend.example/api/images/5/original", "https://backend.example/api/images/5/original?secret=x",
    "https://backend.example/api/images/5/wrong", "https://backend.example/api/images/5/original/extra",
  ]) expect(apiImageRequestPath(url, base)).toBeUndefined();
});

const qaImageName = "QA-05 проверка изображений";
const qaMetadata = [77, 78].map(id => ({
  ...image, id,
  mediumUrl: `${api}/images/${id}/medium`,
  thumbnailUrl: `${api}/images/${id}/thumbnail`,
  originalUrl: `${api}/images/${id}/original`,
}));

async function qaImageResponse(route: Route, status = 200) {
  if (status !== 200 || route.request().method() === "OPTIONS") return fulfillJson(route, null, status);
  const body = route.request().url().includes("/78/")
    ? await sharp({ create: { width: 2, height: 1, channels: 3, background: "red" } }).png().toBuffer()
    : Buffer.from(png, "base64");
  return route.fulfill({ contentType: "image/png", body,
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
}

async function qaCatalog(page: Page, baseURL: string) {
  await mockSession(page, baseURL);
  await page.route(api + "/products/find", route => fulfillJson(route, [{
    ...orderFixture(1, "BOOKED", 1).product, name: qaImageName, imageId: 77,
  }]));
  await page.route(api + "/images/metadata?*", route => fulfillJson(route, qaMetadata.slice(0, 1)));
}

async function trackImageUrls(page: Page) {
  await page.addInitScript(() => {
    const created: string[] = [], revoked: string[] = [];
    Object.assign(window, { qaImageUrls: { created, revoked } });
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); created.push(url); return url; };
    URL.revokeObjectURL = url => { revoked.push(url); revoke(url); };
  });
}

const imageUrls = (page: Page) => page.evaluate(() => (window as unknown as {
  qaImageUrls: { created: string[]; revoked: string[] };
}).qaImageUrls);

test("C02 catalog image lifecycle across consecutive access checks", async ({ page, baseURL }) => {
  await qaCatalog(page, baseURL!);
  await trackImageUrls(page);
  let reads = 0, metadata = 0, status = 200, changed = false, networkFailure = false, metadataPresent = true;
  let gate = deferred(); gate.release();
  await page.route(api + "/images/metadata?*", route => {
    if (route.request().method() === "GET") metadata++;
    return fulfillJson(route, metadataPresent ? qaMetadata.slice(0, 1) : []);
  });
  await page.route(api + "/images/77/medium", async route => {
    if (route.request().method() === "OPTIONS") return qaImageResponse(route);
    reads++;
    await gate.promise;
    if (networkFailure) return route.abort("failed");
    if (changed && status === 200) return route.fulfill({ contentType: "image/png",
      body: await sharp({ create: { width: 3, height: 1, channels: 3, background: "red" } }).png().toBuffer(),
      headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
    return qaImageResponse(route, status);
  });
  await page.goto("/catalog/search?query=qa05");
  const preview = page.getByRole("img", { name: qaImageName, exact: true });
  const loading = page.getByLabel("Загрузка изображения", { exact: true });
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1);
  await expect(loading).toHaveCount(0);
  const box = await preview.boundingBox();
  await preview.evaluate(img => {
    const root = img.parentElement!;
    const stats = { images: 0, skeletons: 0, loads: 0 };
    Object.assign(window, { c02Stats: stats, c02FirstImage: img });
    root.addEventListener("load", event => { if (event.target instanceof HTMLImageElement) stats.loads++; }, true);
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        stats.images += Number(node.matches("img")) + node.querySelectorAll("img").length;
        const label = '[aria-label="Загрузка изображения"]';
        stats.skeletons += Number(node.matches(label)) + node.querySelectorAll(label).length;
      }
    }).observe(root, { subtree: true, childList: true });
  });
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  for (let cycle = 0; cycle < 3; cycle++) {
    const before = reads;
    const previous = (await preview.getAttribute("src"))!;
    gate = deferred();
    try {
      await focus();
      await expect.poll(() => reads).toBe(before + 1);
      await expect(preview).toHaveCount(0);
      await expect(loading).toBeVisible();
      await expect.poll(async () => (await imageUrls(page)).revoked).toContain(previous);
      expect(await page.evaluate(() => {
        const img = (window as unknown as { c02FirstImage: HTMLImageElement }).c02FirstImage;
        return { connected: img.isConnected, src: img.getAttribute("src"), hidden: img.hidden };
      })).toEqual({ connected: true, src: null, hidden: true });
    } finally { gate.release(); }
    await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1);
    await expect(loading).toHaveCount(0);
    expect(await preview.boundingBox()).toEqual(box);
    expect(reads).toBe(before + 1);
  }
  const lifecycle = await page.evaluate(() => (window as unknown as { c02Stats: object }).c02Stats);
  expect(lifecycle).toEqual({ images: 0, skeletons: 3, loads: 3 });
  expect(metadata).toBe(1);
  console.log("C02 catalog", { reads, metadata, ...lifecycle,
    created: (await imageUrls(page)).created.length, revoked: (await imageUrls(page)).revoked.length });
  changed = true;
  await focus();
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(3);
  expect(reads).toBe(5);
  status = 404;
  await focus();
  await expect(page.getByText("Изображение недоступно", { exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  expect(reads).toBe(6);
  const urls = await imageUrls(page);
  expect(new Set(urls.revoked)).toEqual(new Set(urls.created));
  status = 200;
  await focus();
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(3);
  await expect(loading).toHaveCount(0);
  expect(reads).toBe(7);
  networkFailure = true;
  await focus();
  await expect(page.getByText("Изображение недоступно", { exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  expect(reads).toBe(8);
  networkFailure = false;
  await focus();
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(3);
  await expect(loading).toHaveCount(0);
  expect(reads).toBe(9);
  await page.getByRole("link", { name: "О нас", exact: true }).first().click();
  await expect(page).toHaveURL(/\/about$/);
  await expect.poll(async () => {
    const urls = await imageUrls(page);
    return urls.created.every(url => urls.revoked.includes(url));
  }).toBe(true);
  metadataPresent = false;
  await page.goto("/catalog/search?query=qa05");
  await expect(page.getByText("Изображение недоступно", { exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  expect(reads).toBe(9);
  metadataPresent = true;
  await page.reload();
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(3);
  expect(reads).toBe(10);
});

test("C02 protected detail focus counts variant reads before and after the detail verification", async ({ page, baseURL }) => {
  await mockSession(page, baseURL!, "adult");
  await trackImageUrls(page);
  let details = 0, metadata = 0, variants: string[] = [], allowed = true;
  let detailGate = deferred(); detailGate.release();
  await mockProduct(page, async route => { details++; await detailGate.promise; return allowed
    ? fulfillJson(route, product) : fulfillJson(route, restricted, 403); });
  await page.route(api + "/images/metadata?*", route => {
    if (route.request().method() === "GET") metadata++;
    return fulfillJson(route, qaMetadata.slice(0, 1));
  });
  await page.route(/\/images\/77\/(original|medium|thumbnail)$/, route => {
    if (route.request().method() === "GET") variants.push(new URL(route.request().url()).pathname);
    return qaImageResponse(route);
  });
  await page.goto(protectedPath);
  const gallery = page.getByTestId("product-gallery");
  const preview = gallery.getByRole("img", { name: `${protectedName} 1`, exact: true });
  await expect(preview).toHaveAttribute("src", /^blob:/);
  const initial = { details, metadata, variants: variants.slice() };
  const before = (await imageUrls(page)).created.length;
  detailGate = deferred();
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => details).toBe(initial.details + 1);
    await expect(gallery).toHaveCount(0);
    expect(variants).toEqual(initial.variants);
    console.log("C02 detail pending", { details, metadata, variants: variants.slice(initial.variants.length) });
  } finally { detailGate.release(); }
  await expect(preview).toHaveAttribute("src", /^blob:/);
  expect(variants.slice(initial.variants.length)).toEqual(["/images/77/medium"]);
  console.log("C02 detail settled", { initial, details, metadata, variants: variants.slice(initial.variants.length),
    created: (await imageUrls(page)).created.length - before, revoked: (await imageUrls(page)).revoked.length });
  const afterFocus = { details, variants: variants.slice() };
  detailGate = deferred();
  try {
    await page.context().setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect(gallery).toHaveCount(0);
    expect(details).toBe(afterFocus.details);
    expect(variants).toEqual(afterFocus.variants);
    await page.context().setOffline(false);
    await expect.poll(() => details).toBe(afterFocus.details + 1);
    await expect(gallery).toHaveCount(0);
    expect(variants).toEqual(afterFocus.variants);
  } finally { detailGate.release(); await page.context().setOffline(false); }
  await expect(preview).toHaveAttribute("src", /^blob:/);
  expect(variants.slice(afterFocus.variants.length)).toEqual(["/images/77/medium"]);
  const beforeDenial = variants.length;
  allowed = false;
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
  await expect(gallery).toHaveCount(0);
  expect(variants).toHaveLength(beforeDenial);
  await expect.poll(async () => {
    const urls = await imageUrls(page);
    return urls.created.every(url => urls.revoked.includes(url));
  }).toBe(true);
});

for (const width of [1280, 393]) {
  test(`QA-05 initial and reload image requests show loading at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    await qaCatalog(page, baseURL!);
    let gate = deferred(), started = deferred();
    await page.route(api + "/images/77/medium", async route => {
      if (route.request().method() === "OPTIONS") return qaImageResponse(route);
      started.release(); await gate.promise; return qaImageResponse(route);
    });
    for (const reload of [false, true]) {
      if (reload) { gate = deferred(); started = deferred(); await page.reload({ waitUntil: "domcontentloaded" }); }
      else await page.goto("/catalog/search?query=qa05", { waitUntil: "domcontentloaded" });
      try {
        await started.promise;
        await expect(page.getByText(qaImageName, { exact: true })).toBeVisible();
        await expect(page.getByLabel("Загрузка изображения", { exact: true })).toBeVisible({ timeout: 3000 });
        await expect(page.getByText("Изображение недоступно", { exact: true })).toHaveCount(0);
      } finally { gate.release(); }
      await expect(page.getByRole("img", { name: qaImageName, exact: true })).toHaveAttribute("src", /^blob:/);
    }
  });

  test(`QA-05 focus rechecks mutable public image access at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    await qaCatalog(page, baseURL!);
    await trackImageUrls(page);
    let reads = 0, status = 200, gate = deferred();
    await page.route(api + "/images/77/medium", async route => {
      if (route.request().method() === "OPTIONS") return qaImageResponse(route);
      if (++reads > 1) await gate.promise;
      return qaImageResponse(route, status);
    });
    await page.goto("/catalog/search?query=qa05", { waitUntil: "domcontentloaded" });
    const preview = page.getByRole("img", { name: qaImageName, exact: true });
    await expect(preview).toHaveAttribute("src", /^blob:/);
    const first = (await preview.getAttribute("src"))!;
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    try {
      await focus();
      await expect.poll(() => reads).toBe(2);
      await expect(preview).toHaveCount(0);
      await expect(page.getByLabel("Загрузка изображения", { exact: true })).toBeVisible({ timeout: 3000 });
      await expect(page.getByText("Изображение недоступно", { exact: true })).toHaveCount(0);
      await expect.poll(async () => (await imageUrls(page)).revoked).toContain(first);
    } finally { gate.release(); }
    await expect(preview).toHaveAttribute("src", /^blob:/);
    const second = (await preview.getAttribute("src"))!;
    expect(second).not.toBe(first);
    gate = deferred(); status = 404;
    try {
      await focus();
      await expect.poll(() => reads).toBe(3);
      await expect(preview).toHaveCount(0);
    } finally { gate.release(); }
    await expect(page.getByText("Изображение недоступно", { exact: true })).toBeVisible();
    await expect.poll(async () => (await imageUrls(page)).revoked).toContain(second);
    await expect(preview).toHaveCount(0);
    const urls = await imageUrls(page);
    expect(new Set(urls.revoked)).toEqual(new Set(urls.created));
  });

  test(`QA-05 switching fullscreen photos shows loading and releases the previous photo at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockSession(page, baseURL!, "adult");
    await mockProduct(page, route => fulfillJson(route, { ...product, imageIds: [77, 78] }));
    await page.route(api + "/images/metadata?*", route => fulfillJson(route, qaMetadata));
    await trackImageUrls(page);
    const started = deferred(), gate = deferred();
    await page.route(/\/images\/\d+\/(original|medium|thumbnail)$/, async route => {
      if (route.request().method() !== "OPTIONS" && route.request().url().endsWith("/78/original")) {
        started.release(); await gate.promise;
      }
      return qaImageResponse(route);
    });
    await page.goto(protectedPath, { waitUntil: "domcontentloaded" });
    const gallery = page.getByTestId("product-gallery");
    await expect(gallery.getByRole("img", { name: `${protectedName} 1`, exact: true })).toHaveAttribute("src", /^blob:/);
    await gallery.getByRole("button", { name: "Открыть полноэкранную галерею" }).click();
    const fullscreen = page.getByRole("dialog", { name: "Полноэкранная галерея изображений товара" });
    const first = fullscreen.getByRole("img", { name: `${protectedName} 1`, exact: true });
    await expect(first).toHaveAttribute("src", /^blob:/);
    await expect.poll(() => first.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1);
    const firstUrl = (await first.getAttribute("src"))!;
    try {
      await page.keyboard.press("ArrowRight");
      await started.promise;
      await expect(first).toHaveCount(0);
      await expect(fullscreen.getByLabel("Загрузка изображения", { exact: true })).toBeVisible({ timeout: 3000 });
      await expect(fullscreen.getByText("Изображение недоступно", { exact: true })).toHaveCount(0);
      await expect.poll(async () => (await imageUrls(page)).revoked).toContain(firstUrl);
    } finally { gate.release(); }
    const second = fullscreen.getByRole("img", { name: `${protectedName} 2`, exact: true });
    await expect(second).toHaveAttribute("src", /^blob:/);
    await expect.poll(() => second.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(2);
    const secondUrl = (await second.getAttribute("src"))!;
    expect(secondUrl).not.toBe(firstUrl);
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await imageUrls(page)).revoked).toContain(secondUrl);
  });
}

test("QA-05 checkout shows loading instead of missing photo during API thumbnail read", async ({ page, baseURL }) => {
  await mockSession(page, baseURL!, checkoutFixtureToken(11));
  const cart = [{ product: { ...product, imageId: 77 }, count: 1, availableCount: product.count, enoughStock: true }];
  await page.route(api + "/basket/find", route => fulfillJson(route, cart));
  await page.route(api + "/images/metadata?*", route => fulfillJson(route, qaMetadata.slice(0, 1)));
  await page.route(api + "/order/promo/preview", route => fulfillJson(route,
    route.request().method() === "OPTIONS" ? null : checkoutPreviewResponse(route, cart)));
  await trackImageUrls(page);
  let gate = deferred(), started = deferred(), reads = 0, status = 200;
  await page.route(api + "/images/77/thumbnail", async route => {
    if (route.request().method() === "OPTIONS") return qaImageResponse(route);
    reads++; started.release(); await gate.promise; return qaImageResponse(route, status);
  });
  await page.goto("/checkout");
  const card = page.getByTestId(`checkout-cart-item-${product.id}`);
  try {
    await started.promise;
    await expect(card.getByLabel("Загрузка изображения", { exact: true })).toBeVisible();
    await expect(card.getByLabel("Нет фото", { exact: true })).toHaveCount(0);
  } finally { gate.release(); }
  const preview = card.getByRole("img", { name: protectedName, exact: true });
  await expect(preview).toHaveAttribute("src", /^blob:/);
  await expect(card.getByLabel("Загрузка изображения", { exact: true })).toHaveCount(0);
  const initialUrl = (await preview.getAttribute("src"))!;
  await preview.evaluate(img => Object.assign(window, { c02CheckoutImage: img }));
  gate = deferred(); started = deferred();
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await started.promise;
    await expect(preview).toHaveCount(0);
    await expect(card.getByLabel("Загрузка изображения", { exact: true })).toBeVisible();
    await expect.poll(async () => (await imageUrls(page)).revoked).toContain(initialUrl);
    expect(await page.evaluate(() => {
      const img = (window as unknown as { c02CheckoutImage: HTMLImageElement }).c02CheckoutImage;
      return img.isConnected && img.hidden && !img.hasAttribute("src");
    })).toBe(true);
  } finally { gate.release(); }
  await expect(preview).toHaveAttribute("src", /^blob:/);
  await expect(card.getByLabel("Загрузка изображения", { exact: true })).toHaveCount(0);
  expect(await preview.evaluate(img => img === (window as unknown as { c02CheckoutImage: HTMLImageElement }).c02CheckoutImage)).toBe(true);
  expect(reads).toBe(2);
  status = 404;
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(card.getByLabel("Нет фото", { exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  expect(reads).toBe(3);
});

test("QA-05 a static public image stays mounted on focus", async ({ page, baseURL }) => {
  await qaCatalog(page, baseURL!);
  await page.route(api + "/images/metadata?*", route => fulfillJson(route, [image]));
  await page.goto("/catalog/search?query=qa05", { waitUntil: "domcontentloaded" });
  const preview = page.getByRole("img", { name: qaImageName, exact: true });
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1);
  const src = await preview.getAttribute("src");
  expect(await preview.evaluate(async img => {
    window.dispatchEvent(new Event("visibilitychange"));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return img.isConnected;
  })).toBe(true);
  await expect(preview).toHaveAttribute("src", src!);
  await expect(page.getByText("Изображение недоступно", { exact: true })).toHaveCount(0);
});

test("QA-05 a paused access check hides the old URL until reconnect", async ({ page, baseURL }) => {
  await qaCatalog(page, baseURL!);
  await trackImageUrls(page);
  let reads = 0;
  await page.route(api + "/images/77/medium", route => {
    if (route.request().method() !== "OPTIONS") reads++;
    return qaImageResponse(route);
  });
  await page.goto("/catalog/search?query=qa05", { waitUntil: "domcontentloaded" });
  const preview = page.getByRole("img", { name: qaImageName, exact: true });
  await expect(preview).toHaveAttribute("src", /^blob:/);
  const before = (await preview.getAttribute("src"))!;
  try {
    await page.context().setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect(preview).toHaveCount(0);
    await expect(page.getByLabel("Загрузка изображения", { exact: true })).toBeVisible();
    await expect.poll(async () => (await imageUrls(page)).revoked).toContain(before);
    expect(reads).toBe(1);
  } finally { await page.context().setOffline(false); }
  await expect.poll(() => reads).toBe(2);
  await expect(preview).toHaveAttribute("src", /^blob:/);
  expect(await preview.getAttribute("src")).not.toBe(before);
});

test("QA-05 failed API and decode responses show the error and a successful recheck recovers", async ({ page, baseURL }) => {
  await qaCatalog(page, baseURL!);
  await trackImageUrls(page);
  let mode: "server" | "decode" | "ok" = "server";
  let reads = 0;
  await page.route(api + "/images/77/medium", route => {
    if (route.request().method() === "OPTIONS") return qaImageResponse(route);
    reads++;
    if (mode === "server") return qaImageResponse(route, 500);
    if (mode === "decode") return route.fulfill({ contentType: "image/png", body: "broken image", headers: { "Access-Control-Allow-Origin": "*" } });
    return qaImageResponse(route);
  });
  await page.goto("/catalog/search?query=qa05", { waitUntil: "domcontentloaded" });
  const error = page.getByText("Изображение недоступно", { exact: true });
  const preview = page.getByRole("img", { name: qaImageName, exact: true });
  await expect(error).toBeVisible();
  expect(reads).toBe(1);
  mode = "decode";
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(2);
  await expect.poll(async () => (await imageUrls(page)).created.length).toBe(1);
  await expect(error).toBeVisible();
  await expect(preview).toHaveCount(0);
  mode = "ok";
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => reads).toBe(3);
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1);
  await expect(error).toHaveCount(0);
});

test("QA-05 a late original cannot restore an adult image after cross-tab account change", async ({ context, page, baseURL }) => {
  await trackImageUrls(page);
  await mockSession(page, baseURL!, "adult");
  await mockProduct(page, (route, bearer) => bearer === "Bearer adult"
    ? fulfillJson(route, product) : fulfillJson(route, restricted, 403));
  await page.route(api + "/images/metadata?*", route => fulfillJson(route,
    route.request().headers().authorization === "Bearer adult" ? qaMetadata.slice(0, 1) : []));
  const started = deferred(), gate = deferred(), finished = deferred();
  await page.route(/\/images\/77\/(original|medium|thumbnail)$/, async route => {
    if (route.request().method() === "OPTIONS") return qaImageResponse(route);
    if (route.request().headers().authorization !== "Bearer adult") return qaImageResponse(route, 404);
    if (!route.request().url().endsWith("/original")) return qaImageResponse(route);
    started.release(); await gate.promise;
    try { await qaImageResponse(route); }
    finally { finished.release(); }
  });
  await page.goto(protectedPath, { waitUntil: "domcontentloaded" });
  const gallery = page.getByTestId("product-gallery");
  await expect(gallery.getByRole("img", { name: `${protectedName} 1`, exact: true })).toHaveAttribute("src", /^blob:/);
  const documentStartedAt = await page.evaluate(() => performance.timeOrigin);
  await gallery.getByRole("button", { name: "Открыть полноэкранную галерею" }).click();
  await started.promise;
  let created: string[] = [];
  try {
    const neighbor = await context.newPage();
    await mockSession(neighbor, baseURL!, "adult");
    await neighbor.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
    await expect(neighbor).toHaveURL(/\/auth\/login/);
    await login(neighbor, "minor");
    await expect(neighbor).not.toHaveURL(/\/auth\/login/);
    await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
    await expect(page.locator("img[src^='blob:']")).toHaveCount(0);
    await expect.poll(async () => {
      const urls = await imageUrls(page);
      return urls.created.every(url => urls.revoked.includes(url));
    }).toBe(true);
    created = (await imageUrls(page)).created;
    expect(created.length).toBeGreaterThan(0);
  } finally { gate.release(); }
  await finished.promise;
  await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
  await expect(page.locator("img[src^='blob:']")).toHaveCount(0);
  expect((await imageUrls(page)).created).toEqual(created);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);
});

test("sign-in, reload, and navigation from the catalog recheck the adult card", async ({ page, baseURL }) => {
  const reads: Array<string | undefined> = [];
  await mockSession(page, baseURL!);
  await mockProduct(page, (route, bearer) => {
    reads.push(bearer);
    return bearer === "Bearer adult" ? fulfillJson(route, product) : fulfillJson(route, restricted, 403);
  });
  await page.route(api + "/products/find", route => fulfillJson(route, [
    { ...product, imageId: 0, sellerId: 42 },
    { ...product, id: 901, name: "Обычная карточка из каталога", imageId: 0, sellerId: 42 },
  ]));
  await page.goto(protectedPath);
  await page.getByRole("main").getByRole("link", { name: "Войти" }).click();
  await login(page, "adult");
  await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
  await page.getByRole("banner").getByRole("link", { name: "Figurzilla" }).click();
  await page.locator(`a[href="${ordinaryPath}"]`).first().click();
  await expect(page.getByRole("heading", { name: "Тестовая коллекционная фигурка", exact: true })).toBeVisible();
  await page.goBack();
  await page.locator(`a[href="${protectedPath}"]`).first().click();
  await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
  expect(reads).toEqual(["Bearer adult", "Bearer adult", "Bearer adult"]);
});

for (const mode of ["restore", "refresh", "rejected refresh"] as const) {
  test(`waits for ${mode} before rendering a final state`, async ({ page, baseURL }) => {
    const reads: Array<string | undefined> = [];
    const started = deferred();
    const gate = deferred();
    await mockSession(page, baseURL!, mode === "restore" ? undefined : "expired", "fixture-refresh");
    await mockProduct(page, (route, bearer) => {
      reads.push(bearer);
      return bearer === "Bearer expired" ? fulfillJson(route, null, 401) : fulfillJson(route, product);
    });
    await page.route(api + "/auth/refresh", async route => {
      if (route.request().method() === "OPTIONS") return route.fulfill({
        status: 204,
        headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "x-refresh-token" },
      });
      started.release();
      await gate.promise;
      return fulfillJson(route, mode === "rejected refresh" ? null : "adult", mode === "rejected refresh" ? 401 : 200);
    });
    await page.goto(protectedPath);
    try {
      await started.promise;
      await expect(page.getByRole("heading", { name: ageTitle })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Требуется вход" })).toHaveCount(0);
      expect(reads).toEqual(mode === "restore" ? [] : ["Bearer expired"]);
    } finally { gate.release(); }
    if (mode === "rejected refresh") {
      await expect(page).toHaveURL(/\/auth\/login$/);
      expect((await page.context().cookies()).some(cookie =>
        cookie.name === "access_token" || cookie.name === "refresh_token",
      )).toBe(false);
      await page.goBack();
      await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
    } else {
      await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
    }
    expect(reads).toEqual(mode === "restore" ? ["Bearer adult"]
      : mode === "refresh" ? ["Bearer expired", "Bearer adult"]
      : ["Bearer expired"]);
  });
}

test("logout and a minor login discard an in-flight adult response", async ({ page, baseURL }) => {
  const started = deferred();
  const gate = deferred();
  const finished = deferred();
  await mockSession(page, baseURL!, "adult");
  await mockProduct(page, async (route, bearer) => {
    if (bearer !== "Bearer adult") return fulfillJson(route, restricted, 403);
    started.release();
    await gate.promise;
    try { await fulfillJson(route, product); }
    finally { finished.release(); }
  });
  await page.goto(protectedPath);
  await started.promise;
  try {
    await logout(page);
    await page.goto(`/auth/login?redirect=${encodeURIComponent(protectedPath)}`);
    await login(page, "minor");
    await expect(page).toHaveURL(new RegExp(`${protectedPath}$`));
    await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
  } finally { gate.release(); }
  await finished.promise;
  await expect(page.getByRole("heading", { name: protectedName })).toHaveCount(0);
});

test("an already displayed adult card stays hidden while a rejected session is refreshed", async ({ page, baseURL }) => {
  const started = deferred();
  const gate = deferred();
  let accepted = true;
  await mockSession(page, baseURL!, "adult", "fixture-refresh");
  await mockProduct(page, route => accepted ? fulfillJson(route, product) : fulfillJson(route, null, 401));
  await page.route(api + "/auth/refresh", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({
      status: 204,
      headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "x-refresh-token" },
    });
    started.release();
    await gate.promise;
    return fulfillJson(route, null, 401);
  });
  await page.goto(protectedPath);
  const heading = page.getByRole("heading", { name: protectedName });
  await expect(heading).toBeVisible();
  try {
    accepted = false;
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await started.promise;
    await expect(heading).toHaveCount(0);
    await expect(page.getByText(protectedDescription)).toHaveCount(0);
  } finally {
    gate.release();
  }
  await expect(page).toHaveURL(/\/auth\/login$/);
  await expect(heading).toHaveCount(0);
});

test("client navigation between product cards preserves the document and isolates each product", async ({ page, baseURL }) => {
  await mockSession(page, baseURL!, "adult");
  await mockProduct(page, route => fulfillJson(route, product));
  await page.route(api + "/products/find", route => fulfillJson(route, [{ ...product, imageId: 0, sellerId: 42 }]));
  await page.goto(ordinaryPath);
  const ordinaryHeading = page.getByRole("heading", { name: "Тестовая коллекционная фигурка", exact: true });
  const protectedHeading = page.getByRole("heading", { name: protectedName, exact: true });
  await expect(ordinaryHeading).toBeVisible();
  const documentStartedAt = await page.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
    return performance.timeOrigin;
  });
  await page.locator(`main a[href="${protectedPath}"]`).first().click();
  await expect(protectedHeading).toBeVisible();
  await expect(ordinaryHeading).toHaveCount(0);
  await page.goBack();
  await expect(ordinaryHeading).toBeVisible();
  await expect(protectedHeading).toHaveCount(0);
  await page.goForward();
  await expect(protectedHeading).toBeVisible();
  await expect(ordinaryHeading).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);
});

test("card to checkout and browser back keep the authenticated cart and document", async ({ page, baseURL }) => {
  await mockSession(page, baseURL!, checkoutFixtureToken(11));
  await mockProduct(page, route => fulfillJson(route, product));
  const cart = [{
    product, count: 1, availableCount: product.count, enoughStock: true,
  }];
  await page.route(api + "/basket/find", route => fulfillJson(route, cart));
  await page.route(api + "/order/promo/preview", route => fulfillJson(route,
    route.request().method() === "OPTIONS" ? null : checkoutPreviewResponse(route, cart)));
  await page.goto(protectedPath);
  await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
  const documentStartedAt = await page.evaluate(() => performance.timeOrigin);
  const checkout = page.getByTestId("product-purchase-action").getByRole("button", { name: "В корзине", exact: true });
  await checkout.click();
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByText(protectedName, { exact: true }).first()).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
  await expect(checkout).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByText(protectedName, { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);
});

test("persisted page lifecycle hides the old card and reinitializes from current cookies once", async ({ page, baseURL }) => {
  await mockSession(page, baseURL!, "adult");
  await mockProduct(page, route => fulfillJson(route, product));
  await page.goto(protectedPath);
  const heading = page.getByRole("heading", { name: protectedName });
  await expect(heading).toBeVisible();
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  await expect(heading).toHaveCount(0);
  await expect(page.getByTestId("product-details-skeleton")).toBeVisible();
  await page.context().clearCookies({ name: "access_token" });
  let documentRequests = 0;
  page.on("request", request => {
    if (request.resourceType() === "document") documentRequests++;
  });
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
  await expect(heading).toHaveCount(0);
  expect(documentRequests).toBe(1);
});

for (const error of ["other 403", "401", "404", "500", "network"] as const) {
  test(`distinguishes ${error} from age restrictions`, async ({ page, baseURL }) => {
    await mockSession(page, baseURL!, "adult");
    let reads = 0;
    await mockProduct(page, route => {
      reads++;
      if (reads > 1) return fulfillJson(route, product);
      if (error === "network") return route.abort("failed");
      return fulfillJson(route, { code: "OTHER_ERROR", message: "Product request failed" }, error === "other 403" ? 403 : Number(error));
    });
    await page.goto(protectedPath);
    const title = { "other 403": "Нет доступа к товару", 401: "Требуется вход", 404: "Товар не найден",
      500: "Не удалось открыть товар", network: "Не удалось открыть товар" }[error];
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByRole("heading", { name: ageTitle })).toHaveCount(0);
    expect(reads).toBe(1);
    if (error === "500" || error === "network") {
      if (error === "network") await expect(page.getByText(/Проверьте подключение/)).toBeVisible();
      await page.getByRole("button", { name: "Обновить", exact: true }).click();
      await expect(page.getByRole("heading", { name: protectedName })).toBeVisible();
      expect(reads).toBe(2);
    }
  });
}

test("browser history rechecks a previously public card after reclassification", async ({ page, request, baseURL }) => {
  await mockSession(page, baseURL!);
  const toggle = (restricted: boolean) => request.post(`${fixture}/__test/product-age?restricted=${restricted}`);
  const path = "/catalog/9402/detail";
  const formerName = "Товар до смены категории";
  expect((await toggle(false)).ok()).toBe(true);
  try {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: formerName })).toBeVisible();
    await expect(page.getByRole("img", { name: `${formerName} 1`, exact: true })).toHaveAttribute("srcset", /\/_next\/image\?url=/);
    const documentStartedAt = await page.evaluate(() => performance.timeOrigin);
    await page.getByRole("banner").getByRole("link", { name: "Figurzilla" }).click();
    await expect(page).toHaveURL(new URL("/", baseURL!).href);
    await expect(page).not.toHaveTitle(new RegExp(formerName));
    await page.evaluate(formerName => {
      const observer = new MutationObserver(() => {
        if (document.querySelector("main h1")?.textContent === formerName || document.title.includes(formerName)) {
          sessionStorage.setItem("f11-replayed-public-product", "true");
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    }, formerName);
    expect((await toggle(true)).ok()).toBe(true);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
    await expect(page).toHaveTitle(/Товар 18\+/);
    await expect(page.getByRole("heading", { name: formerName })).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem("f11-replayed-public-product"))).toBeNull();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);
    await page.goForward();
    await expect(page).toHaveURL(new URL("/", baseURL!).href);
    await page.goBack();
    await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);
  } finally {
    expect((await toggle(false)).ok()).toBe(true);
  }
});
