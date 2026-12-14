import { expect, type Page, type Route } from "@playwright/test";

interface FixtureCartItem {
  product: { id: number; price: number; currency: string };
}

export const checkoutFixtureToken = (id: number) => `fixture.${Buffer.from(JSON.stringify({ id })).toString("base64url")}.test`;

export function checkoutPreviewResponse(route: Route, cartItems: readonly FixtureCartItem[]) {
  const request = route.request().postDataJSON() as { code?: string; items: { productId: number; count: number }[] };
  const lines = request.items.map(({ productId, count }) => {
    const product = cartItems.find(item => item.product.id === productId)?.product;
    expect(product, "preview uses a real fixture cart item").toBeDefined();
    const price = (product!.price * count).toFixed(2);
    return { productId, count, currency: product!.currency, originalGoodsAmount: price, discountAmount: "0.00", goodsAmount: price };
  }).sort((a, b) => a.productId - b.productId);
  return { code: null, sellerId: null, currency: null, eligibleGoodsAmount: null, discountAmount: "0.00", items: lines,
    quote: `fixture-quote-${lines.map(line => `${line.productId}x${line.count}`).join("-")}` };
}

export async function setupCheckoutPreview(
  page: Page, cart: () => readonly FixtureCartItem[], reply: (route: Route, body: unknown) => Promise<void>,
) {
  await page.route("**/order/promo/preview", route => reply(route,
    route.request().method() === "OPTIONS" ? null : checkoutPreviewResponse(route, cart())));
}

export function expectCheckoutHeaders(route: Route) {
  const headers = route.request().headers();
  expect(headers["x-checkout-quote"]).toBeTruthy();
  expect(headers["idempotency-key"]).toMatch(/^[a-f0-9-]{36}$/i);
  return headers;
}
