import { expect, type Locator, type Page, test } from "@playwright/test";

const fixtureAvailable =
  !process.env.TEST_BASE_URL ||
  Boolean(process.env.PLAYWRIGHT_FIXTURE_API_URL);

const expectMinimumTouchTarget = async (locator: Locator) => {
  const box = await locator.boundingBox();

  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
};

const expectSizeCloseTo = async (
  locator: Locator,
  expectedWidth: number | undefined,
  expectedHeight: number,
) => {
  const box = await locator.boundingBox();

  expect(box).not.toBeNull();
  if (expectedWidth !== undefined) {
    expect(Math.abs(box!.width - expectedWidth)).toBeLessThanOrEqual(0.5);
  }
  expect(Math.abs(box!.height - expectedHeight)).toBeLessThanOrEqual(0.5);
};

const swipeHorizontally = async (
  page: Page,
  locator: Locator,
  direction: "left" | "right",
) => {
  await locator.scrollIntoViewIfNeeded();
  await expect.poll(() => locator.evaluate((element) =>
    element.getAnimations({ subtree: true }).every((animation) =>
      animation.playState !== "running",
    ),
  )).toBe(true);
  const box = await locator.boundingBox();

  if (!box) {
    throw new Error("Swipe target must have a layout box");
  }

  // Swiper requires more than half a slide for a slow drag, even after its initial movement threshold.
  const deltaX = box.width * (direction === "left" ? -0.82 : 0.82);
  const startX = box.x + (box.width - deltaX) / 2;
  const startY = box.y + box.height / 2;
  const session = await page.context().newCDPSession(page);

  try {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: startX, y: startY }],
    });
    for (let step = 1; step <= 4; step += 1) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: startX + (deltaX * step) / 4, y: startY }],
      });
      await page.waitForTimeout(16);
    }
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await session.detach();
  }
};

test("mobile shell exposes compact bars with 44px hit areas", async ({
  page,
}) => {
  await page.goto("/favorites", { waitUntil: "domcontentloaded" });

  const header = page.getByTestId("site-header");
  const searchTrigger = header.getByRole("button", {
    name: "Открыть поиск",
  });
  const brand = header.getByRole("link", {
    name: "Figurzilla — главная страница",
  });
  const mobileNavigation = page.getByRole("navigation", {
    name: "Основная навигация",
  });

  await expectSizeCloseTo(header, undefined, 56);
  await expectSizeCloseTo(searchTrigger, undefined, 48);
  await expectSizeCloseTo(brand, 44, 44);
  await expectSizeCloseTo(mobileNavigation, undefined, 64);

  await expectMinimumTouchTarget(searchTrigger);
  await expectMinimumTouchTarget(brand);
  for (const label of [
    "Главная",
    "Категории",
    "Избранное",
    "Корзина",
    "Профиль",
  ]) {
    await expectMinimumTouchTarget(
      mobileNavigation.getByRole("link", { name: label, exact: true }),
    );
  }
});

test("mobile gallery hides arrow controls and keeps fullscreen targets accessible", async ({
  page,
}) => {
  test.skip(!fixtureAvailable, "Product fixture is not configured");

  await page.goto("/catalog/901/detail", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForLoadState("load");
  await page.waitForTimeout(1000);

  const gallery = page.getByTestId("product-gallery");
  const openFullscreen = gallery.getByTestId("gallery-image-trigger");
  const previous = gallery.locator(
    'button[aria-label="Предыдущее изображение"]',
  );
  const next = gallery.locator('button[aria-label="Следующее изображение"]');

  await expect(openFullscreen).toBeVisible({ timeout: 15_000 });
  await expectMinimumTouchTarget(openFullscreen);
  await expect(previous).toBeHidden();
  await expect(next).toBeHidden();

  const thumbnails = gallery.locator("button[aria-pressed]");
  const firstThumbnail = thumbnails.nth(0);
  const secondThumbnail = thumbnails.nth(1);

  await swipeHorizontally(page, openFullscreen, "left");
  await expect(secondThumbnail).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await swipeHorizontally(page, openFullscreen, "right");
  await expect(firstThumbnail).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await openFullscreen.click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  const fullscreenNext = dialog.locator(
    'button[aria-label="Следующее изображение"]',
  );
  const fullscreenPrevious = dialog.locator(
    'button[aria-label="Предыдущее изображение"]',
  );
  const firstIndicator = dialog.getByRole("button", {
    name: "Показать изображение 1 из 2",
  });
  const secondIndicator = dialog.getByRole("button", {
    name: "Показать изображение 2 из 2",
  });
  const close = dialog.getByRole("button", {
    name: "Закрыть полноэкранную галерею",
  });
  const imageStage = dialog.getByTestId("fullscreen-image-stage");

  await expect(fullscreenPrevious).toBeHidden();
  await expect(fullscreenNext).toBeHidden();
  await expectMinimumTouchTarget(firstIndicator);
  await expectMinimumTouchTarget(secondIndicator);
  await expectMinimumTouchTarget(close);

  await swipeHorizontally(page, imageStage, "left");
  await expect(dialog.getByText("2 / 2", { exact: true })).toBeVisible();
  await expect(secondIndicator).toHaveAttribute("aria-current", "true");

  await swipeHorizontally(page, imageStage, "right");
  await expect(dialog.getByText("1 / 2", { exact: true })).toBeVisible();
  await expect(firstIndicator).toHaveAttribute("aria-current", "true");
});
