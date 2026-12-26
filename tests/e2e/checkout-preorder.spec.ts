import { checkoutFixtureToken, expectCheckoutHeaders, setupCheckoutPreview } from "./helpers/checkout";
import {
  expect,
  type BrowserContext,
  type Page,
  type Route,
  test,
} from "@playwright/test";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-checkout-quote, idempotency-key, x-promo-code",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

const createProduct = ({
  id,
  name,
  availability,
  price,
  prepaymentAmount,
}: {
  id: number;
  name: string;
  availability: "PURCHASABLE" | "PREORDER" | "EXTERNAL_PRODUCT";
  price: number;
  prepaymentAmount: number;
}) => ({
  id,
  name,
  count: availability === "EXTERNAL_PRODUCT" ? null : 10,
  price,
  prepaymentAmount,
  currency: "RUB",
  categories: [{ id: 1, name: "Фигурки", childs: [] }],
  imageId: 0,
  sellerId: 10,
  expirationDate: "2030-01-01T00:00:00.000Z",
  status: "ACTIVE",
  availability,
  externalUrl: "",
  sellerLogin: "preorder-seller",
  sellerRating: 5,
  totalReviews: 1,
  createdAt: "2030-01-01T00:00:00.000Z",
});

type ProductFixture = ReturnType<typeof createProduct>;

const createCartItem = (product: ProductFixture, count: number) => ({
  product,
  count,
  availableCount: product.count,
  enoughStock: true,
});

const setupCheckoutApi = async (
  page: Page,
  cartItems: ReturnType<typeof createCartItem>[],
) => {
  const orderRequests: unknown[] = [];

  await page.route("**/basket/find", (route) =>
    fulfillJson(route, cartItems),
  );
  await setupCheckoutPreview(page, () => cartItems, fulfillJson);
  await page.route("**/auth/profile", (route) =>
    fulfillJson(route, {
      id: 999,
      fullName: "Тестовый покупатель",
      login: "preorder-buyer",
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
        value: "TRANSPORT_COMPANY",
        description: "Транспортная компания",
      },
    ]),
  );
  await page.route("**/order?productId=*", (route) =>
    fulfillJson(route, {
      addresses: [],
      sellerTransfers: [
        {
          id: 101,
          sending: "TRANSPORT_COMPANY",
          price: 500,
          currency: "RUB",
          participantId: 10,
          status: "ACTIVE",
        },
      ],
    }),
  );
  await page.route("**/order/BOOKED", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await fulfillJson(route, null);
      return;
    }

    expectCheckoutHeaders(route);
    const request = route.request().postDataJSON() as { productId: number }[];
    orderRequests.push(request);
    for (const { productId } of request) {
      const index = cartItems.findIndex(item => item.product.id === productId);
      if (index >= 0) cartItems.splice(index, 1);
    }
    await fulfillJson(route, request.map(({ productId }) => 100 + productId));
  });

  return orderRequests;
};

const openCheckout = async (page: Page) => {
  await page.goto("/checkout", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "Оформление заказа" }),
  ).toBeVisible({ timeout: 15_000 });
};

test("shows preorder breakdown while checkout total stays based on full prices", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  await setupCheckoutApi(page, [
    createCartItem(
      createProduct({
        id: 1,
        name: "Предзаказная фигурка",
        availability: "PREORDER",
        price: 1_000,
        prepaymentAmount: 250,
      }),
      2,
    ),
    createCartItem(
      createProduct({
        id: 2,
        name: "Обычная фигурка",
        availability: "PURCHASABLE",
        price: 2_000,
        prepaymentAmount: 0,
      }),
      1,
    ),
  ]);

  await openCheckout(page);

  const preorderCard = page.getByTestId("checkout-cart-item-1");
  await expect(
    preorderCard.getByTestId("checkout-preorder-badge-1"),
  ).toHaveText("Предзаказ");
  await expect(
    preorderCard.getByTestId("checkout-preorder-total-1"),
  ).toContainText("2 000");
  await expect(preorderCard.getByTestId("checkout-preorder-finance-1")).toHaveText("Размер предоплаты и остаток к оплате будут указаны в заказе.");
  await expect(preorderCard.getByTestId("checkout-preorder-prepayment-1")).toHaveCount(0);

  const regularCard = page.getByTestId("checkout-cart-item-2");
  await expect(
    regularCard.locator('[data-testid^="checkout-preorder-"]'),
  ).toHaveCount(0);

  await expect(
    page.getByTestId("checkout-summary-products-total"),
  ).toContainText("4 000");
  await expect(
    page.getByTestId("checkout-summary-order-total"),
  ).toContainText("4 500");
});

test("explains preorder payment stages in a successful result", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  const orderRequests = await setupCheckoutApi(page, [
    createCartItem(
      createProduct({
        id: 1,
        name: "Предзаказная фигурка",
        availability: "PREORDER",
        price: 1_000,
        prepaymentAmount: 250,
      }),
      1,
    ),
    createCartItem(
      createProduct({
        id: 2,
        name: "Обычная фигурка",
        availability: "PURCHASABLE",
        price: 2_000,
        prepaymentAmount: 0,
      }),
      1,
    ),
  ]);

  await openCheckout(page);
  await page
    .getByRole("checkbox", { name: "Выбрать товар Обычная фигурка" })
    .uncheck();
  await page.getByText("Тестовая 1", { exact: true }).click();
  await page.getByRole("button", { name: "Оформить заказ" }).click();

  await expect.poll(() => orderRequests.length).toBe(1);
  const notice = page.getByRole("status").filter({ hasText: "Оформлено заказов: 1" });
  await expect(notice).toBeVisible();
  await expect(page.getByTestId("checkout-success")).toHaveCount(0);
  await expect(page.getByTestId("checkout-cart-item-1")).toHaveCount(0);
  await expect(page.getByTestId("checkout-cart-item-2")).toBeVisible();
  await expect(notice).toContainText(
    "Для заказа с предоплатой продавец сначала подтвердит заказ",
  );
  await expect(notice).toContainText(
    "Внесите предоплату на следующем этапе",
  );
});

test("shows accurate preorder guidance after the cart is completed", async ({
  context,
  page,
  baseURL,
}) => {
  await authenticate(context, baseURL);
  await setupCheckoutApi(page, [
    createCartItem(
      createProduct({
        id: 1,
        name: "Предзаказная фигурка",
        availability: "PREORDER",
        price: 1_000,
        prepaymentAmount: 250,
      }),
      1,
    ),
  ]);

  await openCheckout(page);
  await page.getByText("Тестовая 1", { exact: true }).click();
  await page.getByRole("button", { name: "Оформить заказ" }).click();

  await expect(
    page.getByRole("heading", { name: "Заказ оформлен!" }),
  ).toBeVisible();
  await expect(page.getByText("Что дальше с заказом")).toBeVisible();
  await expect(
    page.getByText("Внесите предоплату на следующем этапе."),
  ).toBeVisible();
  await expect(
    page.getByText("После подтверждения предоплаты оплатите остаток."),
  ).toBeVisible();
});

for (const prepaymentAmount of [0, 250]) {
  test(`creates an unlimited external order with prepayment ${prepaymentAmount}`, async ({ context, page, baseURL }) => {
    await authenticate(context, baseURL);
    const requests = await setupCheckoutApi(page, [
      createCartItem(createProduct({
        id: 1,
        name: "Внешняя фигурка",
        availability: "EXTERNAL_PRODUCT",
        price: 1_000,
        prepaymentAmount,
      }), 3),
    ]);
    await openCheckout(page);
    const item = page.getByTestId("checkout-cart-item-1");
    await expect(item.getByTestId("checkout-stock-availability-1")).toHaveText("Количество не ограничено");
    await expect(item.getByTestId("checkout-preorder-badge-1")).toHaveCount(0);
    if (prepaymentAmount > 0) {
      await expect(item.getByTestId("checkout-preorder-finance-1")).toContainText("Размер предоплаты и остаток к оплате будут указаны в заказе.");
      await expect(item.getByTestId("checkout-preorder-prepayment-1")).toHaveCount(0);
    } else {
      await expect(item.getByTestId("checkout-preorder-finance-1")).toHaveCount(0);
    }
    await page.getByText("Тестовая 1", { exact: true }).click();
    await page.getByRole("button", { name: "Оформить заказ" }).click();
    await expect.poll(() => requests).toEqual([[{
      productId: 1, count: 3, addressId: 50, transferId: 101, comment: "",
    }]]);
    await expect(page.getByRole("heading", { name: "Заказ оформлен!" })).toBeVisible();
    if (prepaymentAmount > 0) {
      await expect(page.getByText("Внесите предоплату на следующем этапе.")).toBeVisible();
    } else {
      await expect(page.getByText("Внесите предоплату на следующем этапе.")).toHaveCount(0);
    }
  });
}
