import { checkoutFixtureToken, expectCheckoutHeaders, setupCheckoutPreview } from "./helpers/checkout";
import {
  expect,
  type BrowserContext,
  type Page,
  type Route,
  test,
} from "@playwright/test";
import { expectNoOverflow, orderFixture } from "./helpers/mobileAccount";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-checkout-quote, idempotency-key, x-promo-code",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
};

const authenticate = async (
  context: BrowserContext,
  baseURL: string | undefined,
) => {
  if (!baseURL) {
    throw new Error("Playwright baseURL is required for auth cookie setup");
  }

  await context.addCookies([
    {
      name: "access_token",
      value: checkoutFixtureToken(999),
      url: baseURL,
    },
  ]);
};

const fulfillJson = async (route: Route, body: unknown) => {
  if (route.request().method() === "OPTIONS") {
    await route.fulfill({ status: 204, headers: corsHeaders });
    return;
  }

  await route.fulfill({
    status: 200,
    headers: corsHeaders,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
};

const fulfillError = async (route: Route) => {
  await route.fulfill({
    status: 500,
    headers: corsHeaders,
    contentType: "application/json",
    body: JSON.stringify({
      code: "CART_UPDATE_FAILED",
      message: "Не удалось обновить корзину",
      status: 500,
    }),
  });
};

const createCartItem = ({
  id,
  name,
  count,
  availableCount,
  enoughStock,
  availability = "PURCHASABLE",
  externalUrl = null,
  sellerId = 10,
  sellerLogin = "stock-seller",
}: {
  id: number;
  name: string;
  count: number;
  availableCount: number | null;
  enoughStock: boolean;
  availability?: "PURCHASABLE" | "PREORDER" | "EXTERNAL_PRODUCT";
  externalUrl?: string | null;
  sellerId?: number;
  sellerLogin?: string;
}) => ({
  product: {
    id,
    name,
    count: availableCount,
    price: 1000 * id,
    prepaymentAmount: 0,
    currency: "RUB",
    categories: [{ id: 1, name: "Фигурки", childs: [] }],
    imageId: 0,
    sellerId,
    expirationDate: "2030-01-01T00:00:00.000Z",
    status: "ACTIVE",
    availability,
    externalUrl,
    sellerLogin,
    sellerRating: 5,
    totalReviews: 1,
    createdAt: "2030-01-01T00:00:00.000Z",
  },
  count,
  availableCount,
  enoughStock,
});

type CartFixture = ReturnType<typeof createCartItem>;

interface CheckoutApiController {
  cartItems: CartFixture[];
  basketMode: "success" | "failure";
  putMode: "success" | "failure" | "deferred-success";
  putGate: Promise<void> | null;
  basketFindRequests: number;
  putRequests: Array<{ productId: number; count: number }>;
  orderDataProductIds: number[];
  orderCreateMode: "success" | "product-not-purchasable";
  orderCreateRequests: Array<
    Array<{
      productId: number;
      count: number;
      addressId: number;
      transferId: number;
      comment: string;
    }>
  >;
}

const setupCheckoutApi = async (
  page: Page,
  cartItems: CartFixture[],
): Promise<CheckoutApiController> => {
  await page.route("https://mc.yandex.ru/**", (route) =>
    route.fulfill({ status: 200, body: "" }),
  );
  const controller: CheckoutApiController = {
    cartItems,
    basketMode: "success",
    putMode: "success",
    putGate: null,
    basketFindRequests: 0,
    putRequests: [],
    orderDataProductIds: [],
    orderCreateMode: "success",
    orderCreateRequests: [],
  };

  await page.route("**/basket/find", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await fulfillJson(route, null);
      return;
    }

    controller.basketFindRequests += 1;

    if (controller.basketMode === "failure") {
      await fulfillError(route);
      return;
    }

    await fulfillJson(route, controller.cartItems);
  });

  await page.route("**/basket?productId=*", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await fulfillJson(route, null);
      return;
    }

    const url = new URL(route.request().url());
    const productId = Number(url.searchParams.get("productId"));
    const count = Number(url.searchParams.get("count"));
    controller.putRequests.push({ productId, count });

    if (controller.putMode === "failure") {
      await fulfillError(route);
      return;
    }

    if (controller.putMode === "deferred-success") {
      await controller.putGate;
    }

    const item = controller.cartItems.find(
      (cartItem) => cartItem.product.id === productId,
    );

    if (item) {
      item.count = count;
      item.enoughStock =
        item.availableCount === null || count <= item.availableCount;
    }

    await route.fulfill({ status: 200, headers: corsHeaders, body: "" });
  });

  await setupCheckoutPreview(page, () => controller.cartItems, fulfillJson);
  await page.route("**/auth/profile", (route) =>
    fulfillJson(route, {
      id: 999,
      fullName: "Тестовый покупатель",
      login: "stock-buyer",
      role: "USER",
      email: "buyer@example.com",
      imageId: null,
      image: [],
      exp: 0,
      type: "access",
    }),
  );
  await page.route("**/address", (route) =>
    fulfillJson(route, [
      {
        id: 50,
        country: "Россия",
        city: "Москва",
        street: "Тестовая",
        houseNumber: "1",
        apartmentNumber: "",
        index: 101000,
        status: "ACTIVE",
        fullAddress: "Россия, Москва, Тестовая, 1",
      },
    ]),
  );
  await page.route("**/dictionary?type=*", (route) =>
    fulfillJson(route, [
      {
        type: "SHOPPING_METHODS",
        value: "PRODUCT_PICKUP",
        description: "Самовывоз",
      },
    ]),
  );
  await page.route("**/order?productId=*", async (route) => {
    const url = new URL(route.request().url());
    const productId = Number(url.searchParams.get("productId"));
    controller.orderDataProductIds.push(productId);

    await fulfillJson(route, {
      addresses: [],
      sellerTransfers: [
        {
          id: 100 + productId,
          sending: "PRODUCT_PICKUP",
          price: 0,
          currency: "RUB",
          participantId:
            controller.cartItems.find(
              (item) => item.product.id === productId,
            )?.product.sellerId ?? 10,
          status: "ACTIVE",
        },
      ],
    });
  });
  await page.route("**/order/BOOKED", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await fulfillJson(route, null);
      return;
    }

    const payload = route.request().postDataJSON() as CheckoutApiController["orderCreateRequests"][number];
    expectCheckoutHeaders(route);
    controller.orderCreateRequests.push(payload);

    if (controller.orderCreateMode === "product-not-purchasable") {
      const productId = payload[0]?.productId;
      const item = controller.cartItems.find(
        (cartItem) => cartItem.product.id === productId,
      );

      if (item) {
        item.availableCount = 0;
        item.product.count = 0;
        item.enoughStock = false;
      }

      await route.fulfill({
        status: 400,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          code: "PRODUCT_NOT_PURCHASABLE",
          message: "Product is not purchasable",
          status: 400,
        }),
      });
      return;
    }

    controller.cartItems = controller.cartItems.filter(item => !payload.some(line => line.productId === item.product.id));
    await fulfillJson(route, payload.map(({ productId }) => 100 + productId));
  });

  return controller;
};

const openReadyCheckout = async (page: Page) => {
  await page.goto("/checkout", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "Оформление заказа" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByText("Тестовая 1", { exact: true }).click();
};

const getIncrementButton = (page: Page, productId: number) =>
  page
    .getByTestId(`checkout-cart-item-${productId}`)
    .getByRole("button", { name: /^Увеличить количество / });

const getQuantityCounter = (page: Page, productId: number) =>
  getIncrementButton(page, productId).locator("..");

const createResponseGate = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
};

for (const scenario of [
  { carrier: "OZON", label: "Ozon", width: 1280, address: "А", multiple: false, result: "success" },
  { carrier: "YANDEX", label: "Яндекс", width: 393, address: "Я".repeat(2000), multiple: true, result: "success" },
  { carrier: "RUSSIAN_POST", label: "Почта России", width: 393, address: "Москва, ПВЗ", multiple: false, result: "stock" },
  { carrier: "YANDEX", label: "Яндекс", width: 1280, address: "Москва", multiple: true, result: "batch-stock" },
  { carrier: "OZON", label: "Ozon", width: 1280, address: "Москва, ПВЗ", multiple: false, result: "lost" },
  { carrier: "YANDEX", label: "Яндекс", width: 1280, address: "Москва, ПВЗ", multiple: true, result: "incomplete" },
]) {
  test(`carrier checkout ${scenario.carrier} at ${scenario.width}px: ${scenario.result}`, async ({ context, page, baseURL }) => {
    await page.setViewportSize({ width: scenario.width, height: 900 });
    await authenticate(context, baseURL);
    const first = createCartItem({ id: 1, name: "Фигурка A", count: 2, availableCount: 8, enoughStock: true });
    const second = createCartItem({ id: 2, name: "Фигурка B", count: 3, availableCount: 8, enoughStock: true, sellerId: 11, sellerLogin: "other-seller" });
    const controller = await setupCheckoutApi(page, scenario.multiple ? [first, second] : [first]);
    const posts: unknown[] = [];
    const orders: unknown[] = [];
    const gate = createResponseGate();
    await page.route("**/order/customer", route => fulfillJson(route, orders));
    await page.route("**/order/BOOKED", async route => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      posts.push(route.request().postDataJSON());
      await gate.promise;
      if (scenario.result === "lost") return route.abort("connectionfailed");
      if (scenario.result === "incomplete") return fulfillJson(route, [501]);
      if (scenario.result === "stock" || scenario.result === "batch-stock") {
        return route.fulfill({ status: 400, headers: corsHeaders, json: { code: "NOT_ENOUGH_STOCK", message: "Недостаточно товара на складе" } });
      }
      for (const [index, item] of controller.cartItems.entries()) {
        const order = orderFixture(501 + index, "BOOKED", 1);
        orders.push({
          ...order,
          product: { ...order.product, name: item.product.name, count: item.count },
          deliveryCarrier: scenario.carrier, deliveryAddress: scenario.address,
          transfer: { ...order.transfer, imageId: null },
          calculation: { ...order.calculation!, deliveryAmount: null, totalAmount: null, remainingAmount: null },
        });
      }
      const submitted = route.request().postDataJSON() as { productId: number; count: number }[];
      controller.cartItems = controller.cartItems.filter(item => !submitted.some(
        line => line.productId === item.product.id && line.count === item.count,
      ));
      return fulfillJson(route, scenario.multiple ? [501, 502] : [501]);
    });
    await page.goto("/checkout");
    const submit = page.getByRole("button", { name: "Оформить заказ", exact: true });
    await page.getByRole("radio", { name: "Служба доставки и новый адрес" }).check();
    const carrier = page.getByRole("combobox", { name: /Служба доставки/ });
    const address = page.getByRole("textbox", { name: /Адрес доставки или ПВЗ/ });
    await carrier.focus();
    await page.keyboard.press("Space");
    await page.getByRole("option", { name: scenario.label, exact: true }).click();
    await expect(submit).toBeDisabled();
    await address.fill("   ");
    await expect(address).toHaveAttribute("aria-invalid", "true");
    await address.fill("Я".repeat(2001));
    await expect(page.getByText("Адрес должен содержать не более 2000 символов").first()).toBeVisible();
    await expect(submit).toBeDisabled();
    await address.fill(scenario.address);
    await expect(address).toHaveAttribute("aria-invalid", "false");
    await expect(page.getByTestId("checkout-summary-delivery-total")).toHaveText("Стоимость доставки уточнит продавец");
    await expect(page.getByTestId("checkout-summary-order-total")).toHaveText("Пока неизвестно");
    if (scenario.width === 393) await expectNoOverflow(page);
    await expect(submit).toBeEnabled();
    await submit.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    try {
      await expect.poll(() => posts.length).toBe(1);
      expect(posts).toEqual([(scenario.multiple ? [first, second] : [first]).map(item => ({
        productId: item.product.id, count: item.count, deliveryCarrier: scenario.carrier, deliveryAddress: scenario.address,
      }))]);
    } finally { gate.release(); }
    if (scenario.result === "success") {
      await expect(page.getByRole("heading", { name: scenario.multiple ? "Заказы оформлены!" : "Заказ оформлен!", exact: true })).toBeVisible();
      await expect(page.getByTestId("checkout-success-count")).toHaveText(`Оформлено заказов: ${scenario.multiple ? 2 : 1}`);
      await expect(page).toHaveURL(/\/checkout$/);
      await expect(page.getByTestId("checkout-result-dialog")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Вернуться к корзине" })).toHaveCount(0);
      await expectNoOverflow(page);
      await expect(page.getByTestId("checkout-cart-item-1")).toHaveCount(0);
      expect(controller.cartItems).toHaveLength(0);
      await page.getByRole("button", { name: "Перейти в мои покупки" }).click();
      const list = page.getByTestId("orders-list");
      const details = list.getByRole("button", { name: /Подробнее о заказе №/ });
      await expect(details).toHaveCount(scenario.multiple ? 2 : 1);
      for (const button of await details.all()) {
        await button.click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.getByTestId("order-delivery")).toContainText(`Служба доставки: ${scenario.label}`);
        await expect(dialog.getByTestId("order-delivery")).toContainText(scenario.address);
        await dialog.getByRole("button", { name: "Закрыть детали заказа" }).click();
      }
    } else {
      if (scenario.result === "stock" || scenario.result === "batch-stock") {
        const dialog = page.getByRole("dialog");
        await expect(dialog.getByText(/Недостаточно товара на складе/)).toHaveCount(1);
        await expect(dialog.getByText(/Не удалось оформить заказы/)).toBeVisible();
        await expect(dialog.getByRole("listitem").filter({ hasText: /Недостаточно/ })).toHaveCount(0);
        await dialog.getByRole("button", { name: "Вернуться к оформлению" }).click();
        await expect(page.getByTestId("checkout-cart-item-1")).toBeVisible();
      } else {
        await expect(page.getByRole("heading", { name: "Результат оформления неизвестен" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toBeEnabled();
        await expect(page.getByRole("button", { name: "Мои покупки" })).toBeVisible();
        await expect(submit).toHaveCount(0);
      }
      expect(controller.cartItems).toHaveLength(scenario.multiple ? 2 : 1);
      expect(posts).toHaveLength(1);
    }
  });
}

for (const omitEdited of [false, true]) {
  test(`carrier checkout keeps the edited quantity and added item after success: missing=${omitEdited}`, async ({ context, page, baseURL }) => {
    await authenticate(context, baseURL);
    const item = (id: number, count: number) => createCartItem({ id, name: `Фигурка ${id}`, count, availableCount: 10, enoughStock: true });
    const controller = await setupCheckoutApi(page, [item(1, 5), item(2, 1)]);
    const gate = createResponseGate();
    const posts: unknown[] = [];
    await page.route("**/order/BOOKED", async route => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      posts.push(route.request().postDataJSON());
      await gate.promise;
      controller.cartItems = controller.cartItems.filter(line => line.product.id !== 2 && !(omitEdited && line.product.id === 1));
      return fulfillJson(route, [501, 502]);
    });
    await page.goto("/checkout");
    await page.getByRole("radio", { name: "Служба доставки и новый адрес" }).check();
    await page.getByRole("combobox", { name: /Служба доставки/ }).click();
    await page.getByRole("option", { name: "Ozon" }).click();
    await page.getByRole("textbox", { name: /Адрес доставки или ПВЗ/ }).fill("ПВЗ");
    await page.getByRole("button", { name: "Оформить заказ", exact: true }).click();
    try {
      await expect.poll(() => posts.length).toBe(1);
      expect(posts[0]).toEqual([5, 1].map((count, index) => ({
        productId: index + 1, count, deliveryCarrier: "OZON", deliveryAddress: "ПВЗ",
      })));
      controller.cartItems.push(item(3, 1)); // concurrent addition returned by the quantity control GET
      await getIncrementButton(page, 1).click();
      await expect.poll(() => controller.putRequests).toEqual([{ productId: 1, count: 6 }]);
      await expect(page.getByTestId("checkout-cart-item-3")).toBeVisible();
    } finally { gate.release(); }
    await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 2");
    await expect(page.getByTestId("checkout-success")).toHaveCount(0);
    await expect(page.getByTestId("checkout-cart-item-2")).toHaveCount(0);
    if (omitEdited) {
      await expect(page.getByText("Фигурка 1 — 6 шт.")).toBeVisible();
      controller.cartItems.push(item(1, 6));
      await page.getByRole("button", { name: "Обновить корзину" }).click();
    }
    await expect(getQuantityCounter(page, 1)).toContainText("6");
    await expect(page.getByTestId("checkout-cart-item-3")).toBeVisible();
    expect(posts).toHaveLength(1);
  });
}

for (const olderPutOutcome of ["success", "failure"] as const) {
  test(`mounted quantity queue preserves the latest edit after older PUT ${olderPutOutcome}, delayed read and validation retry`, async ({
    context, page, baseURL,
  }, testInfo) => {
    // P07 / FTA-036: docs/core-flows.md «Корзина и checkout» и
    // docs/api-and-auth.md «Server и client state»: optimistic revision,
    // обязательное контрольное чтение и запрет submit до проверки остатка.
    await authenticate(context, baseURL);
    const controller = await setupCheckoutApi(page, [createCartItem({
      id: 1, name: "Товар с очередью количества", count: 1,
      availableCount: 10, enoughStock: true,
    })]);
    await openReadyCheckout(page);
    const submit = page.getByRole("button", { name: "Оформить заказ", exact: true });
    const blocker = page.getByTestId("checkout-submit-blocker");
    const retry = page.getByTestId("checkout-stock-validation-retry");
    const availability = page.getByTestId("checkout-stock-availability-1");
    const quantity = (count: number) =>
      getQuantityCounter(page, 1).getByText(String(count), { exact: true });
    await expect(submit).toBeEnabled();
    const initialReads = controller.basketFindRequests;
    const putGates = [createResponseGate(), createResponseGate()];
    const readPlan = [
      { gate: createResponseGate(), status: 200, availableCount: 8 },
      { gate: createResponseGate(), status: 500, availableCount: 8 },
      { gate: createResponseGate(), status: 200, availableCount: 5 },
    ];
    const reads: Array<{
      method: string; count: number; availableCount: number; status: number;
      phase: "held" | "fulfilled";
    }> = [];
    const putMethods: string[] = [];
    const readHandler = async (route: Route) => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      controller.basketFindRequests++;
      const planned = readPlan[reads.length];
      if (!planned) return fulfillError(route);
      // Snapshot фиксируется при отправке чтения, а не после release:
      // поздний ответ действительно содержит прежнее серверное количество.
      const snapshot = createCartItem({
        id: 1, name: "Товар с очередью количества",
        count: controller.cartItems[0].count,
        availableCount: planned.availableCount, enoughStock: true,
      });
      const entry: (typeof reads)[number] = {
        method: route.request().method(), count: snapshot.count,
        availableCount: planned.availableCount, status: planned.status, phase: "held",
      };
      reads.push(entry);
      await planned.gate.promise;
      if (planned.status === 500) await fulfillError(route);
      else {
        controller.cartItems = [snapshot];
        await fulfillJson(route, [snapshot]);
      }
      entry.phase = "fulfilled";
    };
    await page.route("**/basket/find", readHandler);
    await page.route("**/basket?productId=*", async (route) => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      const url = new URL(route.request().url());
      const request = {
        productId: Number(url.searchParams.get("productId")),
        count: Number(url.searchParams.get("count")),
      };
      const gate = putGates[controller.putRequests.length];
      controller.putRequests.push(request);
      putMethods.push(route.request().method());
      if (!gate) return fulfillError(route);
      await gate.promise;
      if (gate === putGates[0] && olderPutOutcome === "failure") return fulfillError(route);
      controller.cartItems[0].count = request.count;
      await route.fulfill({ status: 200, headers: corsHeaders, body: "" });
    });
    const expectPending = async () => {
      await expect(quantity(5)).toBeVisible();
      await expect(blocker).toHaveText("Синхронизируем количество товаров");
      await expect(submit).toBeDisabled();
      await expect(retry).toHaveCount(0);
      expect(controller.orderCreateRequests).toEqual([]);
    };

    try {
      // Одна временная база; 499/500 ms проверяют настоящий mounted debounce.
      await page.clock.install({ time: new Date("2026-10-14T10:00:00.000Z") });
      await page.clock.pauseAt(new Date("2026-10-14T10:01:00.000Z"));
      const increment = getIncrementButton(page, 1);
      await increment.press("Enter");
      await expect(quantity(2)).toBeVisible();
      await expect(submit).toBeDisabled();
      await page.clock.runFor(250);
      await increment.press("Enter");
      await expect(quantity(3)).toBeVisible();
      await page.clock.runFor(499);
      expect(controller.putRequests).toEqual([]);
      expect(controller.basketFindRequests).toBe(initialReads);
      await page.clock.runFor(1);
      await expect.poll(() => controller.putRequests).toEqual([{ productId: 1, count: 3 }]);

      await increment.press("Enter");
      await page.clock.runFor(250);
      await increment.press("Enter");
      await expectPending();
      await page.clock.runFor(499);
      expect(controller.putRequests).toEqual([{ productId: 1, count: 3 }]);
      await page.clock.runFor(1);
      await page.clock.resume();
      await expectPending();
      expect(controller.putRequests).toEqual([{ productId: 1, count: 3 }]);
      expect(reads).toEqual([]);

      putGates[0].release();
      await expect.poll(() => reads.length).toBe(1);
      expect(reads[0]).toEqual({ method: "POST", count: olderPutOutcome === "success" ? 3 : 1,
        availableCount: 8, status: 200, phase: "held" });
      await expectPending();
      expect(controller.putRequests).toEqual([{ productId: 1, count: 3 }]);
      await expect(availability).toHaveText("Доступно: 10 шт.");

      readPlan[0].gate.release();
      await expect(availability).toHaveText("Доступно: 8 шт.");
      await expect.poll(() => controller.putRequests).toEqual([
        { productId: 1, count: 3 }, { productId: 1, count: 5 },
      ]);
      await expectPending();
      expect(controller.basketFindRequests).toBe(initialReads + 1);
      expect(reads[0].phase).toBe("fulfilled");

      putGates[1].release();
      await expect.poll(() => reads.length).toBe(2);
      await expectPending();
      expect(reads[1]).toEqual({ method: "POST", count: 5,
        availableCount: 8, status: 500, phase: "held" });
      readPlan[1].gate.release();
      await expect(blocker).toHaveText("Не удалось проверить актуальные остатки");
      await expect(quantity(5)).toBeVisible();
      await expect(submit).toBeDisabled();
      await expect(retry).toHaveText("Повторить проверку");
      await expect(retry).toBeEnabled();
      expect(controller.orderCreateRequests).toEqual([]);
      expect(controller.basketFindRequests).toBe(initialReads + 2);

      await retry.click();
      await expect.poll(() => reads.length).toBe(3);
      await expect(quantity(5)).toBeVisible();
      await expect(submit).toBeDisabled();
      await expect(blocker).toHaveText("Синхронизируем количество товаров");
      await expect(retry).toHaveCount(0);
      await expect(availability).toHaveText("Доступно: 8 шт.");
      expect(reads[2]).toEqual({ method: "POST", count: 5,
        availableCount: 5, status: 200, phase: "held" });
      expect(controller.putRequests).toEqual([
        { productId: 1, count: 3 }, { productId: 1, count: 5 },
      ]);
      expect(controller.orderCreateRequests).toEqual([]);

      readPlan[2].gate.release();
      await expect(availability).toHaveText("Доступно: 5 шт.");
      await expect(quantity(5)).toBeVisible();
      await expect(increment).toBeDisabled();
      await expect(submit).toBeEnabled();
      await expect(blocker).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      expect(controller.basketFindRequests).toBe(initialReads + 3);
      expect(reads.map(read => read.phase)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
      expect(putMethods).toEqual(["PUT", "PUT"]);

      // После проверки очереди обычный helper обслуживает invalidation оформления.
      await page.unroute("**/basket/find", readHandler);
      await submit.click();
      await expect(page.getByRole("heading", { name: "Заказ оформлен!", exact: true })).toBeVisible();
      expect(controller.orderCreateRequests).toEqual([[{
        productId: 1, count: 5, addressId: 50, transferId: 101, comment: "",
      }]]);
    } finally {
      putGates.forEach(gate => gate.release());
      readPlan.forEach(read => read.gate.release());
      await testInfo.attach("quantity-queue-responses", {
        body: JSON.stringify({ olderPutOutcome, puts: controller.putRequests,
          putMethods, reads, orders: controller.orderCreateRequests }, null, 2),
        contentType: "application/json",
      });
    }
  });
}

test("explicit empty selection survives quantity confirmation and refetch", async ({ context, page, baseURL }) => {
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, [1, 2].map(id => createCartItem({ id, name: `Товар ${id}`, count: 1, availableCount: 10, enoughStock: true })));
  await openReadyCheckout(page);
  await expect(page.getByRole("checkbox", { name: "Выбрать все товары" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Выбрать все товары" }).uncheck();
  await getIncrementButton(page, 1).click();
  await expect.poll(() => controller.putRequests.length).toBe(1);
  await expect(getQuantityCounter(page, 1)).toContainText("2");
  const reads = controller.basketFindRequests;
  await page.clock.setFixedTime(Date.now() + 6 * 60_000);
  await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
  await expect.poll(() => controller.basketFindRequests).toBeGreaterThan(reads);
  await expect(page.getByRole("checkbox", { name: "Выбрать товар Товар 1", exact: true })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Оформить заказ" })).toBeDisabled();
  expect(controller.orderCreateRequests).toEqual([]);
});

test("C03 partial success returns to unselected items and full success offers continuation to the shop", async ({ context, page, baseURL }) => {
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, [1, 2].map(id => createCartItem({ id, name: `Товар ${id}`, count: 1, availableCount: 10, enoughStock: true })));
  await openReadyCheckout(page);
  await page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true }).uncheck();
  await page.getByRole("button", { name: "Оформить заказ", exact: true }).click();
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 1");
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Мои покупки", exact: true })).toBeVisible();
  await expect(page.getByTestId("checkout-cart-item-1")).toHaveCount(0);
  await expect(page.getByTestId("checkout-cart-item-2")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true })).not.toBeChecked();
  expect(controller.orderCreateRequests.map(batch => batch.map(order => order.productId))).toEqual([[1]]);
  await page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true }).check();
  const submit = page.getByRole("button", { name: "Оформить заказ", exact: true });
  await expect(submit).toBeEnabled();
  await expect(page.getByTestId("checkout-summary-products-total")).toContainText("2 000");
  await submit.click();
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 1");
  await expect(page.getByTestId("checkout-success")).toBeVisible();
  await expect(page.getByRole("button", { name: "Вернуться к корзине" })).toHaveCount(0);
  await page.getByRole("button", { name: "Продолжить покупки" }).click();
  await expect(page).toHaveURL(baseURL + "/");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Корзина пуста" })).toBeVisible();
  expect(controller.orderCreateRequests.map(batch => batch.map(order => order.productId))).toEqual([[1], [2]]);
});

test("C03 product detail checkout entry uses the common cart and full success", async ({ context, page, baseURL }) => {
  test.skip(Boolean(process.env.TEST_BASE_URL) && !process.env.PLAYWRIGHT_FIXTURE_API_URL, "Requires the SSR fixture");
  await authenticate(context, baseURL);
  const item = createCartItem({ id: 902, name: "Внешний товар", count: 1, availableCount: null, enoughStock: true, availability: "EXTERNAL_PRODUCT" });
  const controller = await setupCheckoutApi(page, [item]);
  await page.route("**/product/902", route => fulfillJson(route, item.product));
  await page.goto("/catalog/902/detail");
  const purchase = page.getByTestId("product-details").filter({ visible: true }).getByTestId("product-purchase-action");
  await purchase.getByRole("button", { name: "В корзине", exact: true }).click();
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByTestId("checkout-cart-item-902")).toBeVisible();
  await page.getByText("Тестовая 1", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Оформить заказ", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Оформить заказ", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Заказ оформлен!", exact: true })).toBeVisible();
  await expect(page.getByText("Обновляем корзину. Заказы уже подтверждены.")).toHaveCount(0);
  await expect(page.getByTestId("checkout-success")).toBeVisible();
  expect(controller.cartItems).toEqual([]);
  expect(controller.orderCreateRequests).toEqual([[{ productId: 902, count: 1, addressId: 50, transferId: 1002, comment: "" }]]);
});

test("removing the last selected item does not select excluded products", async ({ context, page, baseURL }) => {
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, [1, 2].map(id => createCartItem({ id, name: `Товар ${id}`, count: 1, availableCount: 10, enoughStock: true })));
  await page.route("**/basket?productId=*", async route => {
    if (route.request().method() === "DELETE") controller.cartItems = controller.cartItems.filter(item => item.product.id !== 1);
    await fulfillJson(route, null);
  });
  await openReadyCheckout(page);
  await page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true }).uncheck();
  await page.getByTestId("checkout-cart-item-1").getByRole("button", { name: /Удалить/ }).click();
  await expect(page.getByTestId("checkout-cart-item-1")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Оформить заказ" })).toBeDisabled();
});

for (const outcome of ["lost", "server-error", "invalid-receipt"] as const) {
  test(`unknown batch ${outcome} survives navigation and offers only the exact retry`, async ({ context, page, baseURL }) => {
    await authenticate(context, baseURL);
    const controller = await setupCheckoutApi(page, [
      createCartItem({ id: 1, name: "Товар 1", count: 1, availableCount: 10, enoughStock: true }),
      createCartItem({ id: 2, name: "Товар 2", count: 1, availableCount: 10, enoughStock: true }),
    ]);
    const writes: { body: string | null; key: string; quote: string }[] = [];
    await page.route("**/order/BOOKED", async route => {
      if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
      const headers = expectCheckoutHeaders(route);
      writes.push({ body: route.request().postData(), key: headers["idempotency-key"], quote: headers["x-checkout-quote"] });
      if (writes.length > 1) {
        controller.cartItems = [];
        return fulfillJson(route, [101, 102]);
      }
      if (outcome === "server-error") return fulfillError(route);
      if (outcome === "invalid-receipt") return fulfillJson(route, [101]);
      await route.abort("failed");
    });
    await openReadyCheckout(page);
    await page.getByRole("button", { name: "Оформить заказ" }).click();
    await expect(page.getByRole("heading", { name: "Результат оформления неизвестен" })).toBeVisible();
    await page.getByRole("button", { name: "Мои покупки", exact: true }).click();
    await expect(page).toHaveURL(/dashboard\/purchase/);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Результат оформления неизвестен" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Оформить заказ" })).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0].body!).map((order: { productId: number }) => order.productId)).toEqual([1, 2]);
    await page.getByRole("button", { name: "Повторить исходную попытку" }).click();
    await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 2");
    expect(writes).toEqual([writes[0], writes[0]]);
  });
}

test("a confirmed write remains successful through failed control reads and remount", async ({ context, page, baseURL }) => {
  await authenticate(context, baseURL);
  const items = [createCartItem({ id: 1, name: "Товар", count: 1, availableCount: 10, enoughStock: true })];
  const controller = await setupCheckoutApi(page, items);
  let broken = false;
  let cartFailures = 0;
  let orderFailures = 0;
  const cartRead = createResponseGate();
  const confirmedOrders: ReturnType<typeof orderFixture>[] = [];
  await page.route("**/basket/find", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (!broken) return fulfillJson(route, confirmedOrders.length ? [] : items);
    cartFailures++;
    await cartRead.promise;
    return fulfillError(route);
  });
  await page.route("**/order/customer", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (!broken) return fulfillJson(route, confirmedOrders);
    orderFailures++;
    return fulfillError(route);
  });
  await page.route("**/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expectCheckoutHeaders(route);
    controller.orderCreateRequests.push(route.request().postDataJSON());
    confirmedOrders.push(orderFixture(101, "BOOKED", 1));
    broken = true;
    return fulfillJson(route, [101]);
  });
  await openReadyCheckout(page);
  await page.getByRole("button", { name: "Оформить заказ" }).click();
  try {
    await expect(page.getByRole("heading", { name: "Заказ оформлен!", exact: true })).toBeVisible();
    await expect(page.getByText("Обновляем корзину. Заказы уже подтверждены.")).toBeVisible();
    await expect.poll(() => cartFailures).toBeGreaterThan(0);
    await expect(page.getByRole("button", { name: "Вернуться к корзине" })).toHaveCount(0);
  } finally { cartRead.release(); }
  await expect(page.getByText("Не удалось обновить корзину после оформления.")).toBeVisible();
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 1");
  await expect.poll(() => orderFailures).toBeGreaterThan(0);
  expect(controller.orderCreateRequests).toEqual([[{ productId: 1, count: 1, addressId: 50, transferId: 101, comment: "" }]]);
  broken = false;
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await expect(page.getByText("Не удалось обновить корзину после оформления.")).toHaveCount(0);
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 1");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Повторить исходную попытку" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Корзина пуста" })).toBeVisible();
  expect(controller.orderCreateRequests).toHaveLength(1);
});

test("C03 failed cart read keeps a confirmed partial result until a safe retry", async ({ context, page, baseURL }) => {
  await authenticate(context, baseURL);
  const items = [1, 2].map(id => createCartItem({ id, name: `Товар ${id}`, count: 1, availableCount: 10, enoughStock: true }));
  const controller = await setupCheckoutApi(page, items);
  const previews: unknown[] = [];
  await page.route("**/order/promo/preview", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    previews.push(route.request().postDataJSON());
    await route.fallback();
  });
  await page.route("**/order/BOOKED", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expectCheckoutHeaders(route);
    controller.orderCreateRequests.push(route.request().postDataJSON());
    controller.cartItems = [items[1]];
    controller.cartItems[0].count = 3;
    controller.basketMode = "failure";
    return fulfillJson(route, [101]);
  });
  await openReadyCheckout(page);
  await page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true }).uncheck();
  await page.getByRole("button", { name: "Оформить заказ", exact: true }).click();
  await expect(page.getByText("Не удалось обновить корзину после оформления.")).toBeVisible();
  await expect(page.getByTestId("checkout-success")).toBeVisible();
  await expect(page.getByTestId("checkout-cart-item-2")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Оформить заказ", exact: true })).toHaveCount(0);
  expect(controller.orderCreateRequests).toHaveLength(1);
  const reads = controller.basketFindRequests;
  controller.basketMode = "success";
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  await expect(page.getByTestId("checkout-success-count")).toHaveText("Оформлено заказов: 1");
  await expect(page.getByTestId("checkout-cart-item-1")).toHaveCount(0);
  await expect(getQuantityCounter(page, 2)).toContainText("3");
  const remaining = page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true });
  await expect(remaining).not.toBeChecked();
  await remaining.check();
  await expect(page.getByTestId("checkout-summary-products-total")).toContainText("6 000");
  await expect(page.getByRole("button", { name: "Оформить заказ", exact: true })).toBeEnabled();
  expect(previews.at(-1)).toEqual({ items: [{ productId: 2, count: 3 }] });
  expect(controller.basketFindRequests).toBeGreaterThan(reads);
  expect(controller.orderCreateRequests).toHaveLength(1);
});

test("C03 control read follows a delayed quantity read from before booking", async ({ context, page, baseURL }) => {
  await authenticate(context, baseURL);
  const item = (id: number, count: number) => createCartItem({ id, name: `Товар ${id}`, count, availableCount: 10, enoughStock: true });
  const controller = await setupCheckoutApi(page, [item(1, 1), item(2, 1)]);
  const postGate = createResponseGate();
  const oldReadGate = createResponseGate();
  let booked = false;
  let oldReadStarted = false;
  let controlReads = 0;
  await page.route("**/basket/find", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    if (booked) {
      controlReads++;
      return fulfillJson(route, controller.cartItems);
    }
    if (controller.putRequests.length && !oldReadStarted) {
      oldReadStarted = true;
      const oldCart = [item(1, 1), item(2, 2)];
      await oldReadGate.promise;
      return fulfillJson(route, oldCart);
    }
    return fulfillJson(route, controller.cartItems);
  });
  await page.route("**/order/BOOKED", async route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    expectCheckoutHeaders(route);
    controller.orderCreateRequests.push(route.request().postDataJSON());
    await postGate.promise;
    controller.cartItems = [item(2, 2), item(3, 1)];
    booked = true;
    return fulfillJson(route, [101]);
  });
  await openReadyCheckout(page);
  await page.getByRole("checkbox", { name: "Выбрать товар Товар 2", exact: true }).uncheck();
  await page.getByRole("button", { name: "Оформить заказ", exact: true }).click();
  try {
    await expect.poll(() => controller.orderCreateRequests.length).toBe(1);
    await getIncrementButton(page, 2).click();
    await expect.poll(() => oldReadStarted).toBe(true);
    postGate.release();
    await expect(page.getByText("Обновляем корзину. Заказы уже подтверждены.")).toBeVisible();
    await expect(page.getByTestId("checkout-success")).toBeVisible();
    expect(controlReads).toBe(0);
  } finally {
    postGate.release();
    oldReadGate.release();
  }
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  await expect(page.getByTestId("checkout-cart-item-1")).toHaveCount(0);
  await expect(page.getByTestId("checkout-cart-item-3")).toBeVisible();
  await expect(getQuantityCounter(page, 2)).toContainText("2");
  await expect(page.getByRole("checkbox", { name: "Выбрать товар Товар 2" })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Выбрать товар Товар 3" })).not.toBeChecked();
  expect(controlReads).toBeGreaterThan(0);
  expect(controller.orderCreateRequests).toEqual([[{ productId: 1, count: 1, addressId: 50, transferId: 101, comment: "" }]]);
});

test("shows numeric and unlimited stock and ignores an unselected shortage", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  await setupCheckoutApi(page, [
    createCartItem({
      id: 1,
      name: "Ограниченный товар",
      count: 1,
      availableCount: 1,
      enoughStock: true,
    }),
    createCartItem({
      id: 2,
      name: "Неограниченный товар",
      count: 1,
      availableCount: null,
      enoughStock: true,
    }),
    createCartItem({
      id: 3,
      name: "Товар с недостатком",
      count: 2,
      availableCount: 1,
      enoughStock: false,
    }),
  ]);

  await openReadyCheckout(page);

  await expect(page.getByTestId("checkout-stock-availability-1")).toHaveText(
    "Доступно: 1 шт.",
  );
  await expect(getIncrementButton(page, 1)).toBeDisabled();
  await expect(page.getByTestId("checkout-stock-availability-2")).toHaveText(
    "Количество не ограничено",
  );
  await expect(getIncrementButton(page, 2)).toBeEnabled();

  await expect(page.getByTestId("checkout-cart-item-3")).toHaveAttribute(
    "data-stock-status",
    "insufficient",
  );
  await expect(page.getByTestId("checkout-stock-error-3")).toHaveText(
    "Недостаточно товара: в корзине 2 шт., доступно 1 шт.",
  );
  await expect(page.getByTestId("checkout-submit-blocker")).toHaveText(
    "Недостаточно товара для оформления заказа. Измените количество или снимите товар с выбора",
  );

  await page
    .getByRole("checkbox", { name: "Выбрать товар Товар с недостатком" })
    .uncheck();

  await expect(page.getByRole("button", { name: "Оформить заказ" })).toBeEnabled();
  await expect(page.getByTestId("checkout-submit-blocker")).toHaveCount(0);
});

test("keeps checkout pending until PUT and the control refetch succeed", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, [
    createCartItem({
      id: 1,
      name: "Синхронизируемый товар",
      count: 1,
      availableCount: null,
      enoughStock: true,
    }),
  ]);
  let releasePut: () => void = () => undefined;
  controller.putGate = new Promise<void>((resolve) => {
    releasePut = resolve;
  });
  controller.putMode = "deferred-success";

  await openReadyCheckout(page);
  const submitButton = page.getByRole("button", { name: "Оформить заказ" });
  await expect(submitButton).toBeEnabled();
  const initialFindRequests = controller.basketFindRequests;

  const incrementButton = getIncrementButton(page, 1);
  await incrementButton.focus();
  await page.keyboard.press("Enter");

  await expect(getQuantityCounter(page, 1).getByText("2", { exact: true })).toBeVisible();
  await expect(page.getByTestId("checkout-submit-blocker")).toHaveText(
    "Синхронизируем количество товаров",
  );
  await expect(submitButton).toBeDisabled();
  await expect.poll(() => controller.putRequests).toEqual([
    { productId: 1, count: 2 },
  ]);

  releasePut();

  await expect
    .poll(() => controller.basketFindRequests)
    .toBeGreaterThan(initialFindRequests);
  await expect(submitButton).toBeEnabled();
  await expect(page.getByTestId("checkout-submit-blocker")).toHaveCount(0);
  await expect(getQuantityCounter(page, 1).getByText("2", { exact: true })).toBeVisible();
});

test("keeps an optimistic catalog quantity when navigating to checkout", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, [
    createCartItem({
      id: 1,
      name: "Мгновенно синхронизируемый товар",
      count: 1,
      availableCount: null,
      enoughStock: true,
    }),
  ]);
  let releasePut: () => void = () => undefined;
  controller.putGate = new Promise<void>((resolve) => {
    releasePut = resolve;
  });
  controller.putMode = "deferred-success";

  await page.route("**/products/find", (route) =>
    fulfillJson(route, [controller.cartItems[0].product]),
  );
  await page.route("**/favorites/find", (route) => fulfillJson(route, []));

  await page.goto("/catalog/search?query=sync", {
    waitUntil: "domcontentloaded",
  });

  const productCard = page
    .getByText("Мгновенно синхронизируемый товар", { exact: true })
    .locator("xpath=ancestor::*[contains(@class, 'MuiCard-root')]");
  await expect(productCard).toBeVisible({ timeout: 15_000 });
  await expect(productCard.getByText("1", { exact: true })).toBeVisible();

  const catalogIncrement = productCard.getByRole("button", {
    name: "Увеличить количество Мгновенно синхронизируемый товар",
  });
  await catalogIncrement.focus();
  await page.keyboard.press("Space");
  await expect(productCard.getByText("2", { exact: true })).toBeVisible();

  await page.getByTestId("site-header").getByRole("link", {
    name: "Корзина", exact: true,
  }).click();
  await expect(
    page.getByRole("heading", { name: "Оформление заказа" }),
  ).toBeVisible({ timeout: 15_000 });

  await expect(
    getQuantityCounter(page, 1).getByText("2", { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("checkout-submit-blocker")).toHaveText(
    "Синхронизируем количество товаров",
  );
  await expect.poll(() => controller.putRequests).toEqual([
    { productId: 1, count: 2 },
  ]);

  releasePut();

  await expect.poll(() => controller.cartItems[0].count).toBe(2);
  await expect(
    getQuantityCounter(page, 1).getByText("2", { exact: true }),
  ).toBeVisible();
});

test("40 catalog cards share confirmed quantities through rollback, stock limits and logout", async ({ context, page, baseURL }) => {
  test.setTimeout(90_000);
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, Array.from({ length: 40 }, (_, i) => createCartItem({
    id: i + 1, name: `Stage 21 товар ${i + 1}`, count: 2, availableCount: 3, enoughStock: true,
  })));
  await page.route("**/products/find", route => {
    if (route.request().method() === "OPTIONS") return fulfillJson(route, null);
    const request = route.request().postDataJSON();
    return fulfillJson(route, request.pageable.lastId ? [] : controller.cartItems.map(item => item.product));
  });
  await page.route("**/favorites/find", route => fulfillJson(route, []));
  await page.route("**/participant", route => fulfillJson(route, {
    id: 999, login: "stock-buyer", fullName: "Покупатель", mail: "buyer@example.test",
    imageId: null, status: "ACTIVE", sellerStatus: "DEFAULT", addresses: [], accounts: [], transfers: [], socialNetworks: [],
  }));
  await page.goto("/catalog/search?query=stage21");
  await expect(page.getByRole("button", { name: /^Увеличить количество Stage 21 товар / })).toHaveCount(40, { timeout: 15_000 });
  const card = (id: number) => page.getByText(`Stage 21 товар ${id}`, { exact: true })
    .locator("xpath=ancestor::*[contains(@class, 'MuiCard-root')]");
  for (const id of [1, 20, 40]) await expect(card(id).getByText("2", { exact: true })).toBeVisible();
  expect(controller.basketFindRequests).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("cart-quantity-storage"))).toBeNull();
  controller.putMode = "failure";
  await card(1).getByRole("button", { name: "Увеличить количество Stage 21 товар 1", exact: true }).click();
  await expect.poll(() => controller.putRequests.length).toBe(1);
  await expect(page.getByText("Не удалось сохранить количество. Восстановлено предыдущее значение", { exact: true })).toBeVisible();
  await expect(card(1).getByText("2", { exact: true })).toBeVisible();
  await expect.poll(() => controller.basketFindRequests).toBe(2);
  controller.putMode = "success";
  await card(1).getByRole("button", { name: "Увеличить количество Stage 21 товар 1", exact: true }).click();
  await expect.poll(() => controller.basketFindRequests).toBe(3);
  await expect(card(1).getByText("3", { exact: true })).toBeVisible();
  await expect(card(1).getByRole("button", { name: "Увеличить количество Stage 21 товар 1", exact: true })).toBeDisabled();
  await expect(card(20).getByText("2", { exact: true })).toBeVisible();
  await page.getByTestId("site-header").getByRole("link", { name: "Профиль", exact: true }).click();
  await page.getByRole("button", { name: "Выход", exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/login/);
  await page.getByTestId("site-header").getByRole("combobox").fill("stage21");
  await page.getByTestId("site-header").getByRole("combobox").press("Enter");
  await expect(page).toHaveURL(/\/catalog\/search/);
  await expect(page.getByRole("button", { name: /^Увеличить количество Stage 21 товар / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Купить", exact: true })).toHaveCount(40);
});

test("rolls back a failed PUT and retries failed stock validation", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, [
    createCartItem({
      id: 1,
      name: "Товар с ошибкой синхронизации",
      count: 1,
      availableCount: null,
      enoughStock: true,
    }),
  ]);

  await openReadyCheckout(page);
  await expect(page.getByRole("button", { name: "Оформить заказ" })).toBeEnabled();
  const initialFindRequests = controller.basketFindRequests;
  controller.putMode = "failure";
  controller.basketMode = "failure";

  await getIncrementButton(page, 1).click();

  await expect.poll(() => controller.putRequests).toEqual([
    { productId: 1, count: 2 },
  ]);
  await expect(
    page.getByText(
      "Не удалось сохранить количество. Восстановлено предыдущее значение",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(getQuantityCounter(page, 1).getByText("1", { exact: true })).toBeVisible();
  await expect(page.getByTestId("checkout-submit-blocker")).toHaveText(
    "Не удалось проверить актуальные остатки",
  );
  await expect(page.getByTestId("checkout-stock-validation-retry")).toHaveText(
    "Повторить проверку",
  );

  controller.basketMode = "success";
  await page.getByTestId("checkout-stock-validation-retry").click();

  await expect
    .poll(() => controller.basketFindRequests)
    .toBeGreaterThan(initialFindRequests + 1);
  await expect(page.getByRole("button", { name: "Оформить заказ" })).toBeEnabled();
  await expect(page.getByTestId("checkout-submit-blocker")).toHaveCount(0);
  await expect(page.getByTestId("checkout-stock-validation-retry")).toHaveCount(0);
});

test("orders an external product with unlimited stock alongside a regular product", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, [
    createCartItem({
      id: 1,
      name: "Обычный товар",
      count: 1,
      availableCount: 5,
      enoughStock: true,
      sellerId: 10,
      sellerLogin: "internal-seller",
    }),
    createCartItem({
      id: 2,
      name: "Внешний товар",
      count: 3,
      availableCount: null,
      enoughStock: true,
      availability: "EXTERNAL_PRODUCT",
      externalUrl: null,
      sellerId: 20,
      sellerLogin: "external-seller",
    }),
  ]);

  await openReadyCheckout(page);

  const externalItem = page.getByTestId("checkout-cart-item-2");
  await expect(
    externalItem.getByTestId("checkout-stock-availability-2"),
  ).toHaveText("Количество не ограничено");
  await expect(
    externalItem.locator('svg[data-testid="AddIcon"]'),
  ).toHaveCount(1);
  await expect(page.getByTestId("checkout-submit-blocker")).toHaveCount(0);
  await expect.poll(() => [...controller.orderDataProductIds].sort()).toEqual([1, 2]);
  expect(controller.putRequests).toEqual([]);

  await externalItem.getByRole("button", { name: /Увеличить/ }).click();
  await expect.poll(() => controller.putRequests).toEqual([{ productId: 2, count: 4 }]);
  await expect(page.getByRole("link", { name: /Telegram/ })).toHaveCount(0);

  const submitButton = page.getByRole("button", { name: "Оформить заказ" });
  await expect(submitButton).toBeEnabled();
  await submitButton.click();

  await expect.poll(() => controller.orderCreateRequests.length).toBe(1);
  expect(controller.orderCreateRequests.flat().sort((a, b) => a.productId - b.productId)).toEqual([
    {
      productId: 1,
      count: 1,
      addressId: 50,
      transferId: 101,
      comment: "",
    },
    {
      productId: 2,
      count: 4,
      addressId: 50,
      transferId: 102,
      comment: "",
    },
  ]);
});

test("does not offer retry after PRODUCT_NOT_PURCHASABLE and refreshes the cart item", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  const controller = await setupCheckoutApi(page, [
    createCartItem({
      id: 1,
      name: "Недоступный товар",
      count: 1,
      availableCount: 5,
      enoughStock: true,
    }),
  ]);
  controller.orderCreateMode = "product-not-purchasable";

  await openReadyCheckout(page);
  await page.getByRole("button", { name: "Оформить заказ" }).click();

  const resultDialog = page.getByTestId("checkout-result-dialog");
  await expect(resultDialog).toBeVisible();
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  await expect(resultDialog).toContainText(
    "Этот товар сейчас недоступен для покупки",
  );
  await expect(
    resultDialog.getByRole("button", {
      name: "Повторить для неудачных",
    }),
  ).toHaveCount(0);

  await resultDialog
    .getByRole("button", { name: "Вернуться к оформлению" })
    .click();
  await expect(page.getByTestId("checkout-stock-availability-1")).toHaveText("Доступно: 0 шт.");
  await expect(page.getByRole("button", { name: "Оформить заказ" })).toBeDisabled();
  expect(controller.orderCreateRequests).toHaveLength(1);
});
