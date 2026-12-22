import { expect, test, type Browser, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { connectDev } from "./backend.mjs";
import { blockExternalTelemetry } from "./network";

type Dev = Awaited<ReturnType<typeof connectDev>>;
type Role = "seller" | "buyer" | "admin" | "minor";
const api = "http://localhost:8081";
const prefixes = { seller: "CODEX_TEST_BUYER", buyer: "CODEX_TEST_SELLER", admin: "ADMIN", minor: "B1_MINOR" };
const ageTitle = "Товар доступен только с 18 лет";

async function connectB1() {
  expect(process.env.FIGURZILLA_DEV_INTEGRATION).toBe("true");
  expect(process.env.FIGURZILLA_DEV_BACKEND_CONTAINER ?? "3d_print_market-backend-1").toBe("3d_print_market-backend-1");
  expect(process.env.FIGURZILLA_DEV_BACKEND_PORT ?? "8081").toBe("8081");
  const digest = execFileSync("docker", ["inspect", "3d_print_market-backend-1", "--format", "{{.Image}}"], { encoding: "utf8" }).trim();
  expect(digest).toBe("sha256:a9f30c23d540dee13813b96e5c1c766eefaa1b400cd5a3c187e03a73c297d492");
  const config = await fetch("http://localhost:3000/api/config");
  expect((await config.json()).apiUrl).toBe(api);
  return connectDev();
}

async function login(page: Page, role: Role, path: string) {
  await page.goto(`/auth/login?redirect=${encodeURIComponent(path)}`);
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return form && Object.keys(form).some(key => key.startsWith("__reactProps$"));
  });
  try {
    await page.getByLabel(/^Email/).fill(process.env[`${prefixes[role]}_LOGIN`]!);
    await page.getByLabel(/^Пароль/).fill(process.env[`${prefixes[role]}_PASSWORD`]!);
  } catch { throw new Error("DEV login fields unavailable"); }
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL(`http://localhost:3000${path}`);
}

async function openPage(browser: Browser, width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const cdp = await blockExternalTelemetry(page);
  await page.addInitScript(() => {
    const revoked: string[] = [];
    Object.assign(window, { b1Revoked: revoked });
    const original = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = url => { revoked.push(url); original(url); };
  });
  return { context, page, cdp };
}

async function upload(dev: Dev, role: string, width: number, colour: string, entityId?: number) {
  const bytes = await sharp({ create: { width, height: 120, channels: 3, background: colour } }).png().toBuffer();
  const form = new FormData();
  form.append("files", new Blob([new Uint8Array(bytes)], { type: "image/png" }), `${dev.marker}-${width}.png`);
  const result = await dev.request(role, `/images?tag=PRODUCT${entityId ? `&entityId=${entityId}` : ""}`, form, "POST", true);
  if (result.status === 200 && Array.isArray(result.data)) {
    dev.manifest.images.push(...result.data); await dev.save();
  }
  return result;
}

function categoriesFrom(value: unknown): { id: number; name: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => [{ id: item.id, name: item.name }, ...categoriesFrom(item.childs)]);
}

async function selectCategory(page: Page, from: string, to: string) {
  const picker = page.getByRole("combobox", { name: "Категория" });
  await expect(picker).toContainText(from);
  await picker.click();
  await page.getByRole("option", { name: from, exact: true }).click();
  await page.getByRole("option", { name: to, exact: true }).click();
  await page.keyboard.press("Escape");
}

async function readyPhoto(page: Page, name: string) {
  const img = page.getByRole("img", { name, exact: true });
  await expect(img).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => img.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  return (await img.getAttribute("src"))!;
}

function revoked(page: Page) {
  return page.evaluate(() => (window as unknown as { b1Revoked: string[] }).b1Revoked);
}

// A single acceptance run retains the same marked fixtures and records independent outcomes.
test("QA-FINAL-B1 real product ownership, images and age access", async ({ browser }, testInfo) => {
  test.setTimeout(300_000);
  const dev = await connectB1();
  const results: { name: string; status: string; detail?: string }[] = [];
  const check = async (name: string, body: () => Promise<void>) => {
    try { await body(); results.push({ name, status: "PASS" }); }
    catch (error) {
      const detail = error instanceof Error ? error.message.split("\n")[0].replace(/\x1b\[[0-9;]*m/g, "") : "Unknown failure";
      results.push({ name, status: "FAIL", detail });
    }
    dev.manifest.checks.push({ scenario: results.at(-1) }); await dev.save();
  };
  const categories = categoriesFrom(dev.success(await dev.request(null, "/categories")));
  const ordinary = categories.find(c => c.id === 32)!, adult = categories.find(c => c.id === 131)!;
  expect(Boolean(ordinary && adult)).toBe(true);
  let imageIds = [] as number[];
  for (const [width, colour] of [[160, "#435e7a"], [320, "#a67333"]] as const) imageIds.push(...dev.success(await upload(dev, "seller", width, colour)));
  const name = `B1 ${dev.marker} neutral`;
  const body = { name, description: "Synthetic QA-FINAL-B1", price: 100, count: 10, currency: "RUB", originality: "ORIGINAL", availability: "PURCHASABLE", categoryIds: [32], imageIds, used: false };
  let id = await dev.product("PURCHASABLE", body);
  let path = `/catalog/${id}/detail`, edit = `/dashboard/products/${id}/edit`; let owner: Role = "seller";
  const read = async (role: Role | null = owner) => dev.success(await dev.request(role, `/product/${id}`));
  const assertStored = async (categoryId: number, title = name) => {
    const stored = await read();
    expect(stored.id).toBe(id); expect(stored.name).toBe(title);
    expect(stored.imageIds).toEqual(imageIds); expect(stored.categories.map((c: { id: number }) => c.id)).toEqual([categoryId]);
  };
  let currentName = name;
  const withBrowser = async (role: Role | null, route: string, fn: (page: Page) => Promise<void>, width = 1280) => {
    const { context, page } = await openPage(browser, width);
    try { if (role) await login(page, role, route); else await page.goto(route); await fn(page); }
    finally { await context.close(); }
  };
  await check("QA03 owner UI edit and reread", async () => {
    await withBrowser("seller", edit, async page => {
      await expect(page.getByRole("form", { name: "Форма товара" })).toBeVisible();
      await readyPhoto(page, "Изображение 1");
      await readyPhoto(page, "Изображение 2");
      const changed = `${name} edited`;
      await page.getByRole("textbox", { name: "Название товара" }).fill(changed);
      await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard\/products$/);
      await assertStored(32, changed); currentName = changed;
    });
  });
  for (const role of ["buyer", "admin"] as const) {
    await check(`QA03 ${role} foreign browser editor blocked`, async () => {
      await withBrowser(role, edit, async page => {
        await expect(page.getByText("Нет доступа к редактированию товара", { exact: true })).toBeVisible();
        await expect(page.getByRole("form", { name: "Форма товара" })).toHaveCount(0);
        await expect(page.locator('input[type="file"]')).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Сохранить изменения" })).toHaveCount(0);
      });
    });
    await check(`QA03 ${role} foreign API PUT denied`, async () => {
      const result = await dev.request(role, `/product/${id}`, { ...body, name: currentName }, "PUT");
      expect([401, 403, 404]).toContain(result.status);
      await assertStored(32, currentName);
    });
  }
  await check("F13 ADMIN bot external product editor", async () => {
    const botName = `${name} bot`;
    const bot = await dev.product("EXTERNAL_PRODUCT", { name: botName, externalUrl: "https://example.invalid/b1", count: null }, "agent");
    await withBrowser("admin", `/admin/products/${bot}`, async page => {
      const save = page.getByRole("button", { name: "Сохранить изменения", exact: true });
      await expect(save).toBeEnabled();
      const field = page.getByRole("textbox", { name: /Название/ });
      await field.fill(`${botName} edited`); await save.click();
      await expect(page.getByText("Изменения сохранены", { exact: true })).toBeVisible();
      const actual = dev.success(await dev.request("admin", `/admin/actions/products/${bot}`));
      expect(actual.id).toBe(bot); expect(actual.name).toBe(`${botName} edited`);
    });
  });
  for (const width of [1280,393]) {
    await check(`QA05 guest catalogue load and reload ${width}`, async () => {
      const { context, page, cdp } = await openPage(browser, width);
      try {
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 1300, downloadThroughput: 800_000, uploadThroughput: 800_000 });
        await page.goto(`/catalog/search?query=${encodeURIComponent(currentName)}`);
        const card = page.locator(`a[href="${path}"]`).first();
        for (const reload of [false,true]) {
          if (reload) await page.reload();
          await expect(card).toBeVisible();
          await expect(card.getByLabel("Загрузка изображения", { exact: true })).toBeVisible();
          await expect(card.getByText("Изображение недоступно", { exact: true })).toHaveCount(0);
          await readyPhoto(page, currentName);
        }
      } finally { await context.close(); }
    });
    await check(`QA05 gallery switching, fullscreen and revoke ${width}`, async () => {
      const { context, page, cdp } = await openPage(browser, width);
      try {
        await page.goto(path);
        const gallery = page.getByTestId("product-gallery");
        await readyPhoto(page, `${currentName} 1`);
        await gallery.getByRole("img", { name: `${currentName} миниатюра 2` }).click();
        await readyPhoto(page, `${currentName} 2`);
        await expect(gallery.locator(".swiper-slide-active").getByRole("img", { name: `${currentName} 2`, exact: true })).toBeVisible();
        await gallery.getByRole("button", { name: "Открыть полноэкранную галерею" }).click();
        const fullscreen = page.getByRole("dialog", { name: "Полноэкранная галерея изображений товара" });
        const second = fullscreen.getByRole("img", { name: `${currentName} 2`, exact: true });
        await expect(second).toHaveAttribute("src", /^blob:/);
        const prior = (await second.getAttribute("src"))!;
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 700, downloadThroughput: 800_000, uploadThroughput: 800_000 });
        await page.keyboard.press("ArrowLeft");
        await expect(fullscreen.getByLabel("Загрузка изображения", { exact: true })).toBeVisible();
        await expect(fullscreen.getByText("Изображение недоступно", { exact: true })).toHaveCount(0);
        const original = fullscreen.getByRole("img", { name: `${currentName} 1`, exact: true });
        await expect(original).toHaveAttribute("src", /^blob:/);
        await expect.poll(() => original.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(160);
        await expect.poll(() => revoked(page)).toContain(prior);
        const originalUrl = (await original.getAttribute("src"))!;
        await page.keyboard.press("Escape"); await expect.poll(() => revoked(page)).toContain(originalUrl);
      } finally { await context.close(); }
    });
    await check(`QA05 focus, offline and reconnect ${width}`, async () => {
      const { context, page, cdp } = await openPage(browser, width);
      try {
        await page.goto(`/catalog/search?query=${encodeURIComponent(currentName)}`);
        const card = page.locator(`a[href="${path}"]`).first();
        const first = await readyPhoto(page, currentName);
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 800, downloadThroughput: 800_000, uploadThroughput: 800_000 });
        const neighbor = await context.newPage(); await blockExternalTelemetry(neighbor);
        await neighbor.goto("/about"); await neighbor.bringToFront(); await page.bringToFront();
        await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
        await expect(card.getByLabel("Загрузка изображения", { exact: true })).toBeVisible();
        await expect(card.getByText("Изображение недоступно", { exact: true })).toHaveCount(0);
        await expect.poll(() => revoked(page)).toContain(first);
        const second = await readyPhoto(page, currentName);
        await context.setOffline(true);
        await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
        await expect(card.getByLabel("Загрузка изображения", { exact: true })).toBeVisible();
        await expect.poll(() => revoked(page)).toContain(second);
        await context.setOffline(false);
        await readyPhoto(page, currentName);
      } finally { await context.close(); }
    });
  }
  for (const width of [1280,393]) await check(`QA05 checkout real thumbnail loading ${width}`, async () => {
    dev.success(await dev.request("buyer", `/basket?productId=${id}&count=1`, undefined, "POST"));
    try {
      const { context, page, cdp } = await openPage(browser, width);
      try {
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 800, downloadThroughput: 400_000, uploadThroughput: 400_000 });
        await login(page, "buyer", "/checkout");
        const card = page.locator(`a[href="${path}"]`).first();
        await expect(card).toBeVisible();
        await expect(card.getByLabel("Загрузка изображения", { exact: true })).toBeVisible();
        await expect(card.getByLabel("Нет фото", { exact: true })).toHaveCount(0);
        await readyPhoto(page, currentName);
      } finally { await context.close(); }
    } finally { dev.success(await dev.request("buyer", `/basket?productId=${id}`, undefined, "DELETE")); }
  });
  for (const role of ["buyer","admin"] as const) await check(`QA03 ${role} direct image delete has no effect`, async () => {
    const result = await dev.request(role, `/images?ids=${imageIds[0]}&tag=PRODUCT`, undefined, "DELETE");
    expect([200,401,403,404]).toContain(result.status);
    expect((await dev.request("seller", `/images/${imageIds[0]}/original`)).status).toBe(200); await assertStored(32, currentName);
  });
  await check("QA03 unconfirmed owner category restriction", async () => {
    await withBrowser("seller", edit, async page => {
      await selectCategory(page, ordinary.name, adult.name);
      await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard\/products$/);
    });
    const stored = dev.success(await dev.request("buyer", `/product/${id}`));
    expect(stored.categories.map((c: { id: number }) => c.id)).toEqual([131]);
    expect((await dev.request("seller", `/product/${id}`)).status).toBe(403);
    await withBrowser("seller", edit, async page => {
      await expect(page.getByRole("form", { name: "Форма товара" })).toHaveCount(0);
      await expect(page.locator('input[type="file"]')).toHaveCount(0);
    });
  });
  owner = "buyer";
  imageIds = [];
  for (const [width, colour] of [[160, "#435e7a"], [320, "#a67333"]] as const) imageIds.push(...dev.success(await upload(dev, owner, width, colour)));
  currentName = `${name} adult owner`;
  id = await dev.product("PURCHASABLE", { ...body, name: currentName, imageIds }, owner);
  path = `/catalog/${id}/detail`; edit = `/dashboard/products/${id}/edit`;
  await check("QA03 owner UI ordinary to adult category", async () => {
    await withBrowser(owner, edit, async page => {
      await selectCategory(page, ordinary.name, adult.name);
      await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard\/products$/);
    });
    await assertStored(131, currentName);
  });
  const protectedRead = await dev.request(owner, `/product/${id}`);
  const protectedProduct = protectedRead.status === 200 && protectedRead.data.categories.some((c: { id: number }) => c.id === 131);
  if (!protectedProduct) {
    results.push({ name: "F12 protected fixture", status: "BLOCKED", detail: "owner UI did not establish adult fixture" });
  } else {
    for (const role of [null,"seller","buyer","admin"] as const) {
      await check(`F12 role ${role ?? "guest"} protected detail, metadata, variants, suggestions`, async () => {
        const detail = await dev.request(role, `/product/${id}`);
        const allowed = detail.status === 200;
        expect([200,403]).toContain(detail.status);
        expect(allowed).toBe(role === "buyer");
        const metadata = await dev.request(role, `/images/metadata?${imageIds.map(x => `ids=${x}`).join("&")}`);
        expect(metadata.status).toBe(200); expect(metadata.data.length).toBe(allowed ? imageIds.length : 0);
        for (const image of imageIds) for (const variant of ["thumbnail","medium","original"]) {
          const response = await dev.request(role, `/images/${image}/${variant}`);
          expect(response.status).toBe(allowed ? 200 : 404);
        }
        const suggestions = await dev.request(role, `/products/names/find?name=${encodeURIComponent(currentName)}`, undefined, "POST");
        expect(suggestions.status).toBe(200);
        expect(JSON.stringify(suggestions.data).includes(currentName)).toBe(allowed);
        dev.manifest.checks.push({ ageAccessRole: role ?? "guest", allowed, product: id });
        await withBrowser(role, path, async page => {
          if (allowed) { await expect(page.getByRole("heading", { name: currentName, exact: true })).toBeVisible(); await readyPhoto(page, `${currentName} 1`); }
          else { await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible(); await expect(page.getByRole("heading", { name: currentName, exact: true })).toHaveCount(0); }
          await page.reload();
          await expect(page.getByRole("heading", { name: allowed ? currentName : ageTitle, exact: true })).toBeVisible();
        });
      });
    }
    await check("F12 public SSR and legacy optimizer deny protected product", async () => {
      const response = await fetch(`http://localhost:3000${path}`);
      expect((await response.text()).includes(currentName)).toBe(false);
      const url = `http://localhost:9000/product-bucket/medium/${imageIds[0]}.png`;
      const result = await fetch(`http://localhost:3000/_next/image?url=${encodeURIComponent(url)}&w=640&q=75`);
      expect(result.status).toBe(400);
    });
    await check("F12 logout invalidates protected card and blobs", async () => {
      const { context, page } = await openPage(browser);
      try {
        await login(page, owner, path);
        const before = await readyPhoto(page, `${currentName} 1`);
        const neighbor = await context.newPage(); await blockExternalTelemetry(neighbor);
        await neighbor.goto("/dashboard");
        await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
        await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
        await expect.poll(() => revoked(page)).toContain(before);
        await expect(page.getByRole("heading", { name: currentName, exact: true })).toHaveCount(0);
        await page.reload(); await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
      } finally { await context.close(); }
    });
    await check("QA03 owner reopen adult and return to ordinary", async () => {
      await withBrowser(owner, edit, async page => {
        await readyPhoto(page, "Изображение 1");
        await page.getByRole("textbox", { name: "Название товара" }).fill(`${currentName} adult edit`);
        await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
        await expect(page).toHaveURL(/\/dashboard\/products$/);
        currentName += " adult edit"; await assertStored(131, currentName);
        await page.goto(edit); await selectCategory(page, adult.name, ordinary.name);
        await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
        await expect(page).toHaveURL(/\/dashboard\/products$/);
        await assertStored(32, currentName); await page.goto(edit); await readyPhoto(page, "Изображение 1"); await readyPhoto(page, "Изображение 2");
      });
    });
  }
  await testInfo.attach("B1 outcomes", { body: JSON.stringify({ product: id, results }, null, 2), contentType:"application/json" });
  await dev.save();
  expect(results.filter(result => result.status !== "PASS")).toEqual([]);
});

test("QA-FINAL-B1 registered minor cannot recover protected image after adult logout", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  expect(Boolean(process.env.B1_MINOR_LOGIN && process.env.B1_MINOR_PASSWORD)).toBe(true);
  const dev = await connectB1();
  const name = `B1 ${dev.marker} minor-boundary`;
  const images: number[] = dev.success(await upload(dev, "buyer", 160, "#435e7a"));
  const data = { name, description: "Synthetic DEV fixture", price: 100, count: 10, currency: "RUB", originality: "ORIGINAL", availability: "PURCHASABLE", categoryIds: [32], imageIds: images, used: false };
  const id = await dev.product("PURCHASABLE", data, "buyer");
  const path = `/catalog/${id}/detail`;
  const { context, page, cdp } = await openPage(browser);
  try {
    dev.success(await dev.request("buyer", `/product/${id}`, { ...data, categoryIds: [131] }, "PUT"));
    expect(dev.success(await dev.request("buyer", `/product/${id}`)).categories.map((category: { id: number }) => category.id)).toEqual([131]);
    await login(page, "buyer", path);
    const old = await readyPhoto(page, `${name} 1`);
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 2000, downloadThroughput: 200_000, uploadThroughput: 200_000 });
    const pending = page.waitForRequest(request => request.url() === `${api}/images/${images[0]}/original` && request.method() === "GET");
    await page.getByRole("button", { name: "Открыть полноэкранную галерею" }).click();
    await pending;
    const neighbor = await context.newPage(); await blockExternalTelemetry(neighbor);
    await neighbor.goto("/dashboard");
    await neighbor.getByRole("button", { name: "Выход", exact: true }).click();
    await login(neighbor, "minor", "/dashboard");
    await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
    await expect.poll(() => revoked(page)).toContain(old);
    await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const statuses = await neighbor.evaluate(async ({ id, images, name }) => {
      const token = decodeURIComponent(document.cookie.split("; ").find(cookie => cookie.startsWith("access_token="))?.slice("access_token=".length) ?? "");
      const headers = { Authorization: `Bearer ${token}` };
      const base = "http://localhost:8081";
      const paths = [ `/product/${id}`, ...images.flatMap(image => ["thumbnail", "medium", "original"].map(variant => `/images/${image}/${variant}`)) ];
      const reads = await Promise.all(paths.map(async path => ({ path, status: (await fetch(base + path, { headers })).status })));
      const profile = await fetch(base + "/auth/profile", { headers });
      const suggestions = await fetch(base + `/products/names/find?name=${encodeURIComponent(name)}`, { method: "POST", headers });
      return { reads, profileId: (await profile.json()).id, role: (await (await fetch(base + "/auth/profile", { headers })).json()).role, suggestionStatus: suggestions.status, leaked: (await suggestions.text()).includes(name) };
    }, { id, images, name });
    dev.manifest.checks.push({ minor: statuses, product: id }); await dev.save();
    expect(statuses.profileId).toBe(Number(process.env.B1_MINOR_ID)); expect(statuses.role).toBe("USER");
    expect(statuses.reads.map(read => read.status)).toEqual([403,404,404,404]);
    expect(statuses.suggestionStatus).toBe(200); expect(statuses.leaked).toBe(false);
    await page.reload(); await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
    await page.goto("/about"); await page.goBack(); await expect(page.getByRole("heading", { name: ageTitle })).toBeVisible();
    await testInfo.attach("minor access", { body: JSON.stringify({ product: id, ...statuses }), contentType: "application/json" });
  } finally { await context.close(); await dev.save(); }
});

test("QA-FINAL-B1 foreign image upload and binding cannot change the marked product", async () => {
  const dev = await connectB1();
  const id = Number(process.env.B1_PRODUCT_ID);
  expect(Number.isSafeInteger(id) && id > 0).toBe(true);
  const initial = dev.success(await dev.request("buyer", `/product/${id}`));
  expect(initial.name.startsWith("B1 S12-")).toBe(true);
  expect(initial.participantId).toBe(dev.profiles.buyer.id);
  dev.manifest.checks.push({ targetProduct: id, ownershipConfirmed: true }); await dev.save();
  const before = [...initial.imageIds];
  const foreignUpload = await upload(dev, "seller", 96, "#536c60", id);
  try {
    expect([400,401,403,404]).toContain(foreignUpload.status);
    expect(dev.success(await dev.request("buyer", `/product/${id}`)).imageIds).toEqual(before);
    const ownUpload = dev.success(await upload(dev, "seller", 96, "#536c60"));
    const { name, description, price, count, currency, originality, availability, prepaymentAmount, used } = initial;
    const candidate = { name, description, price, count, currency, originality, availability, prepaymentAmount, used,
      categoryIds: initial.categories.map((category: { id: number }) => category.id), imageIds: [...before, ...ownUpload] };
    const binding = await dev.request("seller", `/product/${id}`, candidate, "PUT");
    expect([401,403,404]).toContain(binding.status);
    expect(dev.success(await dev.request("buyer", `/product/${id}`)).imageIds).toEqual(before);
  } finally { await dev.save(); }
});

test("QA-FINAL-B1 ADMIN cannot use bot editor for an ordinary seller's product", async ({ browser }) => {
  const dev = await connectB1();
  const id = Number(process.env.B1_OWNER_PRODUCT_ID);
  expect(Number.isSafeInteger(id) && id > 0).toBe(true);
  const initial = dev.success(await dev.request("seller", `/product/${id}`));
  expect(initial.name.startsWith("B1 S12-")).toBe(true);
  expect(initial.participantId).toBe(dev.profiles.seller.id);
  expect(initial.availability).toBe("PURCHASABLE");
  const { context, page } = await openPage(browser);
  try {
    await login(page, "admin", `/catalog/${id}/detail`);
    await expect(page.getByRole("heading", { name: initial.name, exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Редактировать", exact: true })).toHaveCount(0);
    await page.goto(`/admin/products/${id}`);
    await expect(page.getByText(/Владелец не входит|Этот тип товара недоступен|не удалось загрузить|товар не найден/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Сохранить изменения", exact: true })).toHaveCount(0);
    const { name, description, price, count, currency, originality, availability, prepaymentAmount, used, imageIds } = initial;
    const candidate = { name, description, price, count, currency, originality, availability, prepaymentAmount, used, imageIds,
      categoryIds: initial.categories.map((category: { id: number }) => category.id) };
    const result = await dev.request("admin", `/admin/actions/agents/${dev.profiles.seller.id}/products/${id}`, candidate, "PUT");
    expect([400,401,403,404]).toContain(result.status);
    const actual = dev.success(await dev.request("seller", `/product/${id}`));
    expect(actual.name).toBe(name); expect(actual.imageIds).toEqual(imageIds);
  } finally { await context.close(); await dev.save(); }
});

for (const width of [1280,393]) test(`QA-FINAL-B1 real image transport failure can recover on reconnect ${width}`, async ({ browser }) => {
  const dev = await connectB1();
  const id = Number(process.env.B1_PRODUCT_ID);
  expect(Number.isSafeInteger(id) && id > 0).toBe(true);
  const product = dev.success(await dev.request("buyer", `/product/${id}`));
  expect(product.name.startsWith("B1 S12-")).toBe(true);
  expect(product.participantId).toBe(dev.profiles.buyer.id);
  const { context, page, cdp } = await openPage(browser, width);
  try {
    await page.goto(`/catalog/search?query=${encodeURIComponent(product.name)}`);
    const card = page.locator(`a[href="/catalog/${id}/detail"]`).first();
    await readyPhoto(page, product.name);
    const imagePath = `/images/${product.imageIds[0]}/medium`;
    // Transport offline without changing navigator.onLine: the real HTTP read fails
    // instead of TanStack Query only pausing the access check.
    await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await cdp.send("Network.overrideNetworkState", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    const failed = page.waitForEvent("requestfailed", { predicate: request => request.url() === api + imagePath, timeout: 5000 });
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await failed;
    dev.manifest.checks.push({ product: id, path: imagePath, width, transport: "requestfailed" }); await dev.save();
    await expect(card.getByText("Изображение недоступно", { exact: true })).toBeVisible();
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await readyPhoto(page, product.name);
    dev.manifest.checks.push({ product: id, path: imagePath, width, recovered: true });
  } finally { await context.close(); await dev.save(); }
});
