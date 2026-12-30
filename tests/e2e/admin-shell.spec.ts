import { expect, test } from "@playwright/test";
import { setupAdmin } from "./helpers/admin";
import { expectNoOverflow } from "./helpers/mobileAccount";

const sections = [["Заказы", "orders"], ["Обращения", "order-cases"], ["Товары", "products"], ["Розыгрыши", "giveaways"], ["Промокоды", "promocodes"], ["Боты", "agents"]] as const;

test("C07-A1 desktop shell preserves brand, page and network while collapsing and reloading", async ({ page, baseURL }, testInfo) => {
  const state = await setupAdmin(page, baseURL);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/orders?status=all");
  await expect(page.getByRole("button", { name: "Открыть заказ #201" })).toBeVisible();
  const sidebar = page.getByTestId("admin-sidebar");
  const brand = page.getByTestId("admin-brand");
  const menu = page.getByRole("navigation", { name: "Разделы администрирования" });
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(232);
  for (const [label] of sections) await expect(menu.getByRole("link", { name: label, exact: true })).toBeInViewport();
  expect((await menu.getByRole("link", { name: "В личный кабинет" }).boundingBox())!.y).toBeGreaterThan(800);
  const brandBounds = await brand.boundingBox();
  const mainWidth = (await page.getByRole("main").boundingBox())!.width;
  const reads = state.reads.length;
  const url = page.url();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("sidebar-expanded.png") });
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(64);
  expect(await brand.boundingBox()).toEqual(brandBounds);
  expect((await page.getByRole("main").boundingBox())!.width).toBeGreaterThan(mainWidth);
  expect(page.url()).toBe(url);
  expect(state.reads).toHaveLength(reads);
  await expect(menu.getByRole("link", { name: "Заказы", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(menu.getByText("Операции", { exact: true })).toHaveCount(0);
  await menu.getByRole("link", { name: "Боты", exact: true }).hover();
  await expect(page.getByRole("tooltip")).toHaveText("Боты");
  await page.mouse.move(400, 60);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("sidebar-collapsed.png") });
  await page.reload();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(64);
  await page.getByRole("button", { name: "Открыть заказ #201" }).click();
  const details = page.getByRole("dialog", { name: "Детали заказа" });
  await expect(details).toBeVisible();
  await page.locator('button[aria-label="Развернуть боковую панель"]').evaluate(button => (button as HTMLButtonElement).click());
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(232);
  await expect(details).toBeVisible();
  await page.locator('button[aria-label="Свернуть боковую панель"]').evaluate(button => (button as HTMLButtonElement).click());
  await details.getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(details).toBeHidden();
  for (const [label, path] of sections) {
    await menu.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/${path}(?:[/?#]|$)`));
    await expect(menu.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
  }
  await page.goto("/admin/agents/2?tab=settings");
  await expect(menu.getByRole("link", { name: "Боты", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(232);
  expect(await brand.boundingBox()).toEqual(brandBounds);
  await expectNoOverflow(page);
});

test("C07-A1 logout retains the existing auth transition", async ({ page, baseURL }) => {
  await setupAdmin(page, baseURL);
  await page.goto("/admin/orders");
  await expect(page.getByTestId("admin-topbar")).toBeVisible();
  await page.getByRole("button", { name: "Выйти", exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/login/);
  await expect(page.getByTestId("admin-topbar")).toHaveCount(0);
});

test("C07-A1 mobile drawer restores focus and preserves desktop preference", async ({ page, baseURL }, testInfo) => {
  await setupAdmin(page, baseURL);
  await page.addInitScript(() => localStorage.setItem("figurzilla.admin.sidebar.collapsed", "true"));
  await page.setViewportSize({ width: 393, height: 727 });
  await page.goto("/admin/orders");
  await expect(page.getByRole("button", { name: "Открыть заказ #201" })).toBeVisible();
  const toggle = page.getByRole("button", { name: "Открыть меню админки" });
  await expect(toggle).toBeVisible();
  await expect(page.getByTestId("admin-sidebar")).toHaveCount(0);
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("mobile-topbar.png") });
  await toggle.focus(); await page.keyboard.press("Enter");
  const menu = page.getByRole("navigation", { name: "Разделы администрирования" });
  for (const [label] of sections) await expect(menu.getByRole("link", { name: label, exact: true })).toBeInViewport();
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("mobile-menu.png") });
  await page.keyboard.press("Escape"); await expect(toggle).toBeFocused();
  for (const width of [320, 393, 768, 1280]) {
    await page.setViewportSize({ width, height: 727 });
    await expectNoOverflow(page);
  }
  await expect.poll(async () => (await page.getByTestId("admin-sidebar").boundingBox())?.width).toBe(64);
});

test("C07-A1 denied sidebar storage still permits toggling in the current document", async ({ page, baseURL }) => {
  await setupAdmin(page, baseURL);
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
    Storage.prototype.getItem = function(key) {
      if (key === "figurzilla.admin.sidebar.collapsed") throw new Error("Unavailable");
      return get.call(this, key);
    };
    Storage.prototype.setItem = function(key, value) {
      if (key === "figurzilla.admin.sidebar.collapsed") throw new Error("Unavailable");
      set.call(this, key, value);
    };
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin/orders");
  const sidebar = page.getByTestId("admin-sidebar");
  await page.getByRole("button", { name: "Свернуть боковую панель" }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(64);
  await page.getByRole("button", { name: "Развернуть боковую панель" }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(232);
});
