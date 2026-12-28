import { expect, test } from "@playwright/test";
import { mockGuestAuth } from "./helpers/guestAuth";

for (const [path, title] of [["/checkout", "Корзина"], ["/favorites", "Избранное"]]) {
  test(`guest ${path} fits mobile screens and keeps desktop composition`, async ({ page }, testInfo) => {
    await mockGuestAuth(page);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (/hydration|did not match|hydrated but/i.test(message.text())) errors.push(message.text());
    });
    await page.goto(path);
    const guest = page.getByTestId(`unauthorized-state-${path.slice(1)}`);
    await expect(guest).toBeVisible();
    const navigation = page.getByRole("navigation", { name: "Основная навигация" });

    for (const width of [320, 375, 393, 599, 600, 768, 899, 900, 1280]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 727 });
      await page.evaluate(() => window.scrollTo(0, 0));
      const heading = guest.getByRole("heading", { level: 1, name: title, exact: true });
      await expect(heading).toBeVisible();
      await expect(heading).toHaveCSS("font-size", width < 900 ? "24px" : "18px");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

      const login = guest.getByRole("button", { name: "Войти", exact: true });
      const register = guest.getByRole("button", { name: "Создать аккаунт", exact: true });
      const loginBox = (await login.boundingBox())!;
      const registerBox = (await register.boundingBox())!;
      const catalog = guest.getByRole("link", { name: "Перейти в каталог", exact: true });
      if (width < 900) {
        await expect(navigation).toBeVisible();
        await expect(navigation.getByRole("link", { name: title, exact: true })).toHaveAttribute("aria-current", "page");
        expect(loginBox.height).toBeGreaterThanOrEqual(48);
        expect(registerBox.height).toBeGreaterThanOrEqual(48);
        expect(registerBox.y).toBeGreaterThan(loginBox.y);
        await expect(catalog).toBeVisible();
        const catalogBox = (await catalog.boundingBox())!;
        expect(catalogBox.y + catalogBox.height).toBeLessThanOrEqual((await navigation.boundingBox())!.y);
        if (path === "/favorites") {
          await expect(page.getByRole("navigation", { name: "Информация о сервисе" })).toBeVisible();
          await expect(page.locator("footer").getByText("Покупателям", { exact: true })).toBeHidden();
        }
      } else {
        await expect(navigation).toBeHidden();
        await expect(catalog).toBeHidden();
        expect(registerBox.y).toBe(loginBox.y);
        await expect(page.locator("footer").getByText("Покупателям", { exact: true })).toBeVisible();
      }
      if (width === 393 || width === 1280) await page.screenshot({ path: testInfo.outputPath(`${path.slice(1)}-${width}.png`) });
    }

    await page.setViewportSize({ width: 393, height: 727 });
    await guest.getByRole("link", { name: "Перейти в каталог" }).click();
    await expect(page).toHaveURL(/\/catalog\/search$/);
    expect(errors).toEqual([]);
  });
}

test("C05 footer disclosures preserve links, keyboard controls and responsive chrome", async ({ page }) => {
  await mockGuestAuth(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/catalog/search");
  const footer = page.locator("footer");
  const groups = [
    ["Покупателям", [["Каталог", "/catalog/search"], ["Избранное", "/favorites"], ["Корзина", "/checkout"]]],
    ["Продавцам", [["Разместить товар", "/dashboard/products/new"], ["Мои товары", "/dashboard/products"], ["Продажи", "/dashboard/sales"]]],
    ["Компания", [["О нас", "/about"], ["Контакты", "/contacts"]]],
    ["Документы", [["Пользовательское соглашение", "/user-agreement"], ["Конфиденциальность", "/privacy"]]],
  ] as const;

  for (const [title, links] of groups) {
    const control = footer.getByRole("button", { name: title, exact: true });
    await expect(control).toHaveAttribute("aria-expanded", "false");
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (const [name] of links) await expect(footer.getByRole("link", { name, exact: true })).toBeHidden();
    await control.focus();
    await page.keyboard.press("Enter");
    await expect(control).toHaveAttribute("aria-expanded", "true");
    for (const [name, href] of links) {
      const link = footer.getByRole("link", { name, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", href);
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await page.keyboard.press("Tab");
    await expect(footer.getByRole("link", { name: links[0][0], exact: true })).toBeFocused();
    await control.focus();
    await page.keyboard.press("Space");
    await expect(control).toHaveAttribute("aria-expanded", "false");
  }

  await page.setViewportSize({ width: 320, height: 568 });
  await footer.getByRole("button", { name: "Документы" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const navigation = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(navigation).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect((await footer.boundingBox())!.y + (await footer.boundingBox())!.height).toBeLessThanOrEqual((await navigation.boundingBox())!.y + 1);
  await expect(footer.locator('a[href^="mailto:"]')).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [title, links] of groups) {
    await expect(footer.getByRole("button", { name: title, exact: true })).toBeHidden();
    for (const [name, href] of links) await expect(footer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
    for (const [name] of links) await expect(footer.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await expect(navigation).toBeHidden();
  await page.getByTestId("site-header").getByRole("link", { name: "Figurzilla", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/catalog/search");
  await page.getByRole("link", { name: "Figurzilla — главная страница" }).click();
  await expect(page).toHaveURL(/\/$/);
});
