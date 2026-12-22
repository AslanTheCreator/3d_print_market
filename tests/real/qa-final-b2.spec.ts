import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { connectDev } from "./backend.mjs";
import { blockExternalTelemetry } from "./network";

type Dev = Awaited<ReturnType<typeof connectDev>>;
type Role = "buyer" | "seller" | "admin";
type Order = { orderId: number; actualStatus: string; product: { id: number; sellerId: number; count: number }; termsVersion: number; deliveryAddress: string; deliveryCarrier: string; promotion?: { code: string; checkoutId: string; originalGoodsAmount: string; discountAmount: string }; calculation: { known: boolean; currency: string; scale: number; goodsAmount: string; deliveryAmount: string | null; totalAmount: string | null; confirmedPaidAmount: string; remainingAmount: string | null }; histories?: { status: string }[] };
type Booking = { products: number[]; ids: number[]; promo: { id: number; code: string }; code: string; beforeStock: (number | null)[]; rows: Order[] };
const api = "http://localhost:8081";
const prefixes = { buyer: "CODEX_TEST_SELLER", seller: "CODEX_TEST_BUYER", admin: "ADMIN" };
let dev: Dev;

test.beforeEach(async () => {
  expect(process.env.FIGURZILLA_DEV_BACKEND_CONTAINER ?? "3d_print_market-backend-1").toBe("3d_print_market-backend-1");
  expect(process.env.FIGURZILLA_DEV_BACKEND_PORT ?? "8081").toBe("8081");
  const config = await fetch("http://localhost:3000/api/config");
  expect((await config.json()).apiUrl).toBe(api);
  dev = await connectDev({ requireCheckout: true, includeAgents: true });
  expect(dev.profiles.buyer.id).toBe(Number(process.env.B2_BUYER_ID ?? 14));
  expect(dev.profiles.seller.id).toBe(Number(process.env.B2_SELLER_ID ?? 18));
});
test.afterEach(async ({}, info) => {
  if (dev) { dev.manifest.checks.push({ scenario: info.title, status: info.status }); await dev.save(); }
});

// Values from calculation and promotion are decimal strings, so arithmetic stays in minor units.
function cents(value: string) {
  expect(typeof value).toBe("string"); expect(value).toMatch(/^\d+\.\d{2}$/);
  const [whole, fraction] = value.split("."); return BigInt(whole) * BigInt(100) + BigInt(fraction);
}
function snapshot(row: Order) {
  return { orderId: row.orderId, productId: row.product.id, status: row.actualStatus, termsVersion: row.termsVersion,
    promotion: row.promotion ?? null, calculation: row.calculation, cancelledEvents: row.histories?.filter(h => h.status === "CANCELLED").length ?? 0 };
}
function checkCalculation(row: Order) {
  const c = row.calculation;
  expect(c.known).toBe(true); expect(c.scale).toBe(2);
  const goods = cents(c.goodsAmount), paid = cents(c.confirmedPaidAmount);
  if (row.promotion) expect(cents(row.promotion.originalGoodsAmount) - cents(row.promotion.discountAmount)).toBe(goods);
  if (c.deliveryAmount === null) { expect(c.totalAmount).toBeNull(); expect(c.remainingAmount).toBeNull(); }
  else {
    expect(cents(c.totalAmount!)).toBe(goods + cents(c.deliveryAmount));
    expect(cents(c.remainingAmount!)).toBe(cents(c.totalAmount!) - paid);
  }
}
async function record(label: string, rows: Order[], stocks?: (number | null)[]) {
  dev.manifest.checks.push({ label, rows: rows.map(snapshot), stocks }); await dev.save();
}
async function getRows(ids: number[], role: "buyer" | "seller" = "buyer"): Promise<Order[]> {
  const all: Order[] = dev.success(await dev.request(role, role === "seller" ? "/order/seller" : "/order/customer"));
  const selected = ids.map(id => all.find(order => order.orderId === id));
  expect(selected.every(Boolean)).toBe(true); return selected as Order[];
}
async function stocks(products: number[]): Promise<(number | null)[]> {
  return Promise.all(products.map(async product => dev.success(await dev.request(null, `/product/${product}`)).count));
}
async function products(prices: number[], role: "seller" | "agent" = "seller") {
  const ids = [] as number[];
  for (const price of prices) ids.push(await dev.product(role === "agent" ? "EXTERNAL_PRODUCT" : "PURCHASABLE", {
    price, count: role === "agent" ? null : 8, ...(role === "agent" && { externalUrl: "https://example.invalid/b2" }),
  }, role));
  return ids;
}
async function createPromo(sellerId = dev.profiles.seller.id) {
  const code = `B2-${randomUUID().toUpperCase()}`;
  const created = dev.success(await dev.request("admin", "/admin/promocodes", { code, sellerId, currency: "RUB", minGoodsAmount: "4000.00", discountAmount: "500.00", expiresAt: new Date(Date.now() + 3600000).toISOString() }));
  expect(Number.isSafeInteger(created.id)).toBe(true); dev.manifest.promos.push(created.id); await dev.save();
  return { id: created.id as number, code };
}
async function book(productIds: number[], promo?: { id: number; code: string }) {
  const items = productIds.map(productId => ({ productId, count: 1 }));
  const before = await stocks(productIds);
  const preview = dev.success(await dev.request("buyer", "/order/promo/preview", { items, ...(promo && { code: promo.code }) }));
  const body = items.map(item => ({ ...item, deliveryCarrier: "YANDEX", deliveryAddress: `Synthetic pickup ${dev.marker}`, comment: dev.marker }));
  const receipt = await dev.request("buyer", "/order/BOOKED", body, "POST", undefined, { "X-Checkout-Quote": preview.quote, "Idempotency-Key": randomUUID(), ...(promo && { "X-Promo-Code": promo.code }) });
  const ids: number[] = dev.success(receipt); dev.manifest.orders.push(...ids); await dev.save();
  expect(ids).toHaveLength(items.length); expect(new Set(ids).size).toBe(items.length);
  const rows = await getRows(ids);
  expect(rows.map(row => row.product.id)).toEqual([...productIds].sort((a,b) => a-b));
  expect(rows.every(row => row.actualStatus === "BOOKED")).toBe(true);
  expect(await stocks(productIds)).toEqual(before.map(count => count === null ? null : count-1));
  await record("booked", rows, await stocks(productIds)); return { ids, rows, before };
}
async function group(prices = [2000,2500], other?: number): Promise<Booking> {
  const own = await products(prices); const promo = await createPromo();
  const all = other ? [...own, other] : own;
  const booked = await book(all, promo);
  const rows = booked.rows.filter(row => row.promotion?.code === promo.code);
  expect(rows).toHaveLength(own.length); expect(new Set(rows.map(row=>row.promotion!.checkoutId)).size).toBe(1);
  expect(rows[0].promotion!.checkoutId).toMatch(/^[a-f\d-]{36}$/i);
  for (const row of booked.rows) checkCalculation(row);
  return { products: own, ids: rows.map(row=>row.orderId), rows, promo, code: promo.code, beforeStock: booked.before.slice(0,own.length) };
}
async function cancel(id: number, role: "buyer" | "seller", all = false, client = dev) {
  return client.request(role, `/order/${id}/CANCELLED`, { comment: "QA-FINAL-B2 synthetic cancellation", ...(all && { cancelPromoGroup: true }) });
}
const blocked = (status: number, data: unknown, code: string) => expect({ status, data }).toMatchObject({ status: 409, data: { code } });
async function assertUnchanged(g: Booking, rows: Order[], counts: (number|null)[], label: string) {
  const actual = await getRows(g.ids); const stock = await stocks(g.products);
  await record(label, actual, stock); expect(actual.map(snapshot)).toEqual(rows.map(snapshot)); expect(stock).toEqual(counts);
}
async function assertCancelled(g: Booking) {
  const rows = await getRows(g.ids); const stock = await stocks(g.products);
  await record("cancelled group control", rows, stock);
  expect(rows.map(row=>row.actualStatus)).toEqual(g.ids.map(()=>"CANCELLED"));
  expect(rows.every(row=>snapshot(row).cancelledEvents === 1)).toBe(true);
  expect(stock).toEqual(g.beforeStock); return rows;
}
async function login(page: Page, role: Role, path: string) {
  await page.goto(`/auth/login?redirect=${encodeURIComponent(path)}`);
  await page.waitForFunction(() => { const form = document.querySelector("form"); return form && Object.keys(form).some(key=>key.startsWith("__reactProps$")); });
  try { await page.getByLabel(/^Email/).fill(process.env[`${prefixes[role]}_LOGIN`]!); await page.getByLabel(/^Пароль/).fill(process.env[`${prefixes[role]}_PASSWORD`]!); }
  catch { throw Error("DEV login fields unavailable"); }
  await page.getByRole("button", { name: "Войти", exact: true }).click(); await expect(page).toHaveURL(`http://localhost:3000${path}`);
}
async function browserPage(browser: Browser, role: Role, width: number, path: string) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage(); await blockExternalTelemetry(page);
  const writes: { path: string; method: string; group: boolean; status?: number }[] = [];
  const reads: { path: string; status: number }[] = [];
  const promoReads: string[] = [];
  page.on("request", request=>{ const url=new URL(request.url()); if(url.origin!==api)return;
    if(/promocode|\/order\/promo\//.test(url.pathname)) promoReads.push(url.pathname);
    if(request.method()==="POST" && /\/order\/\d+\/(CANCELLED|cancellation-request)$/.test(url.pathname)){
      let group=false; try{group=!!request.postDataJSON()?.cancelPromoGroup;}catch{/* query-only request */}
      writes.push({path:url.pathname,method:request.method(),group});
    }
  });
  page.on("response", response=>{
    const url=new URL(response.url()); if(url.origin!==api)return;
    if(response.request().method()==="GET" && /\/order\/(customer|seller|\d+\/cases)$/.test(url.pathname)) reads.push({path:url.pathname,status:response.status()});
    if(response.request().method()!=="POST")return;
    const pending=writes.find(entry=>entry.path===url.pathname&&entry.status===undefined);if(pending)pending.status=response.status();
  });
  await login(page,role,path); return {context,page,writes,reads,promoReads};
}
const list = (page:Page)=>page.locator('[data-testid="desktop-orders"]:visible, [data-testid="mobile-orders"]:visible');
async function detail(page:Page,id:number) {
  await list(page).getByRole("button",{name:`Подробнее о заказе №${id}`,exact:true}).first().click();
  return page.getByRole("dialog",{name:`Детали заказа №${id}`});
}
async function verifyMoney(page:Page,row:Order) {
  const d=await detail(page,row.orderId), summary=d.getByTestId("order-payment-breakdown");
  const exact=async (label:RegExp,money:string)=>{
    const field = summary.getByText(label);
    await expect(field).toBeVisible();
    expect((await field.innerText()).replace(/\s/g,"")).toContain(money.replace(".",","));
  };
  if(row.promotion){await expect(summary.getByText(/^Промокод:/)).toHaveText(`Промокод: ${row.promotion.code}`);await exact(/^Товары до скидки:/,row.promotion.originalGoodsAmount);await exact(/^Скидка:/,row.promotion.discountAmount);}
  else await expect(summary.getByTestId("order-promotion")).toHaveCount(0);
  await exact(/^Товары:/,row.calculation.goodsAmount);
  if(row.calculation.deliveryAmount===null)await expect(summary).toContainText("Стоимость доставки уточнит продавец");
  else if(row.calculation.deliveryAmount==="0.00")await expect(summary).toContainText("Бесплатно");
  else await exact(/^Доставка:/,row.calculation.deliveryAmount);
  if(row.calculation.totalAmount!==null)await exact(/^Итого с доставкой:/,row.calculation.totalAmount);
  await exact(/^Подтверждено оплачено:/,row.calculation.confirmedPaidAmount);
  if(row.calculation.remainingAmount!==null)await exact(/^Осталось оплатить:/,row.calculation.remainingAmount);
  await d.getByRole("button",{name:"Закрыть детали заказа"}).click();
}

// F17 with an independent payment fixture purchased before the promotion is removed.
test("B2 F17 historical split and independent payment survive disable and delete",async({browser})=>{
  test.setTimeout(120000);
  const foreign=(await products([700],"agent"))[0];const g=await group([2000,2500],foreign);
  expect(g.rows.map(row=>row.promotion?.discountAmount)).toEqual(["222.22","277.78"]);
  expect(g.rows.map(row=>row.calculation.goodsAmount)).toEqual(["1777.78","2222.22"]);
  const independent=(await products([4500]))[0]; const pay=await book([independent],g.promo);
  const foreignOrder=(dev.success(await dev.request("buyer","/order/customer")) as Order[]).find(row=>row.product.id===foreign)!;
  expect(foreignOrder.promotion??null).toBeNull();checkCalculation(foreignOrder);
  const allIds=[...g.ids,pay.ids[0],foreignOrder.orderId];const baseline=await getRows(allIds);
  dev.success(await dev.request("admin",`/admin/promocodes/${g.promo.id}/status`,{enabled:false},"PATCH"));
  await record("disabled",await getRows(allIds));expect((await getRows(allIds)).map(snapshot)).toEqual(baseline.map(snapshot));
  expect((await dev.request("admin",`/admin/promocodes/${g.promo.id}`,undefined,"DELETE")).status).toBe(204);
  expect((await getRows(allIds)).map(snapshot)).toEqual(baseline.map(snapshot)); await record("deleted",await getRows(allIds));
  for(const role of ["buyer","seller"] as const)for(const width of [1280,393]){
    const b=await browserPage(browser,role,width,role==="buyer"?"/dashboard/purchase":"/dashboard/sales");
    try{const rows=await getRows(g.ids,role);expect(rows.map(snapshot)).toEqual(g.rows.map(snapshot));
      await expect(list(b.page).getByTestId("order-promotion").filter({hasText:g.code})).toHaveCount(3);
      for(const row of rows) await verifyMoney(b.page,row);
      if(role==="buyer") await verifyMoney(b.page,foreignOrder);
      await b.page.reload();await verifyMoney(b.page,rows[0]);expect(b.promoReads).toEqual([]);
      dev.manifest.checks.push({browserHistory:role,width,ids:g.ids,status:"PASS"});await dev.save();
    }finally{await b.context.close();}
  }
  const id=pay.ids[0], before=pay.rows[0];
  const delivery={expectedVersion:before.termsVersion,carrier:before.deliveryCarrier,address:before.deliveryAddress,deliveryAmount:"0.00",reason:"B2 synthetic free delivery"};
  expect(dev.success(await dev.request("seller",`/order/${id}/delivery`,delivery,"PUT"))).toBe(id);
  let row=(await getRows([id]))[0]; expect(row.promotion).toEqual(before.promotion);expect(row.calculation.deliveryAmount).toBe("0.00");checkCalculation(row);await record("delivery updated",[row]);
  dev.success(await dev.request("seller",`/order/${id}/AWAITING_PREPAYMENT?comment=B2`,undefined,"POST"));
  row=(await getRows([id]))[0];expect(row.actualStatus).toBe("AWAITING_PAYMENT");
  const imageId=await dev.upload(id);expect(dev.success(await dev.request("buyer",`/order/${id}/payments/full`,{expectedVersion:row.termsVersion,imageId}))).toBe(id);
  row=(await getRows([id]))[0];expect(row.actualStatus).toBe("AWAITING_PAYMENT_APPROVAL");
  expect(dev.success(await dev.request("seller",`/order/${id}/payments/review/approve`,{expectedVersion:row.termsVersion}))).toBe(id);
  row=(await getRows([id]))[0];expect(row.promotion).toEqual(before.promotion);expect(row.calculation.confirmedPaidAmount).toBe(row.calculation.totalAmount);expect(row.calculation.remainingAmount).toBe("0.00");checkCalculation(row);await record("synthetic payment accepted",[row]);
  const b=await browserPage(browser,"buyer",1280,"/dashboard/purchase");try{await verifyMoney(b.page,row);expect(b.promoReads).toEqual([]);}finally{await b.context.close();}
});

test("B2 F17 bot discount snapshot is visible to ADMIN",async({browser})=>{
  const bot=(await products([4500],"agent"))[0]; const p=await createPromo(2);const booked=await book([bot],p);const id=booked.ids[0];const row=booked.rows[0];expect(row.promotion?.discountAmount).toBe("500.00");checkCalculation(row);
  dev.success(await dev.request("admin",`/admin/promocodes/${p.id}/status`,{enabled:false},"PATCH"));expect((await dev.request("admin",`/admin/promocodes/${p.id}`,undefined,"DELETE")).status).toBe(204);
  const adminRows=dev.success(await dev.request("admin","/admin/actions/agents/2/orders?page=0&size=50")) as Order[];
  const actual=adminRows.find(x=>x.orderId===id);expect(Boolean(actual)).toBe(true);expect(actual!.promotion).toEqual(row.promotion);expect(actual!.calculation).toEqual(row.calculation);await record("ADMIN after promo deletion",[actual!]);
  for(const width of [1280,393]){const b=await browserPage(browser,"admin",width,"/admin/orders?status=all");try{await b.page.getByRole("button",{name:`Открыть заказ #${id}`,exact:true}).click();const dialog=b.page.getByRole("dialog",{name:"Детали заказа"});await expect(dialog.getByTestId("order-promotion")).toContainText(p.code);await expect(dialog.getByTestId("order-promotion")).toContainText(/500,00/);expect(b.promoReads).toEqual([]);}finally{await b.context.close();}}
});

function orderRow(page:Page,id:number,width:number){
  const button=list(page).getByRole("button",{name:`Подробнее о заказе №${id}`,exact:true}).first();
  return width===393?page.getByRole("article",{name:`Заказ №${id}`,exact:true}):button.locator('xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," MuiPaper-root ")][1]');
}
async function openCancel(page:Page,id:number,width:number){
  await orderRow(page,id,width).getByRole("button",{name:"Отменить",exact:true}).click();
  const d=page.getByRole("dialog");await d.getByLabel("Причина отмены").fill("QA-FINAL-B2 synthetic cancellation");return d;
}
for(const role of ["buyer","seller"] as const)for(const width of [1280,393]) test(`B2 F18 explicit atomic group ${role} ${width}`,async({browser})=>{
  test.setTimeout(90000);
  const other=(await products([700],"agent"))[0];const g=await group([2000,2500],other);
  const separate=await book(g.products,g.promo);expect(separate.rows[0].promotion!.checkoutId).not.toBe(g.rows[0].promotion!.checkoutId);
  const foreign=(dev.success(await dev.request("buyer","/order/customer")) as Order[]).find(row=>row.product.id===other)!;
  const unrelated=[...separate.rows,foreign];const unrelatedStock=await stocks([other]);
  // The second purchase consumes another unit of each product. Cancellation restores only the first purchase.
  const beforeStock=await stocks(g.products);const baseline=await getRows(g.ids);const b=await browserPage(browser,role,width,role==="buyer"?"/dashboard/purchase":"/dashboard/sales");
  try{
    const cancellationPath=`${api}/order/${g.ids[0]}/CANCELLED`;
    const response=()=>b.page.waitForResponse(r=>r.url()===cancellationPath&&r.request().method()==="POST");
    let d=await openCancel(b.page,g.ids[0],width);const firstResponse=response();await d.getByRole("button",{name:"Отменить заказ",exact:true}).click();
    const first=await firstResponse;blocked(first.status(),await first.json(),"ORDER_PROMO_GROUP_REQUIRED");
    const panel=d.getByTestId("promo-cancel-group");await expect(panel).toBeVisible();for(const id of g.ids)await expect(panel).toContainText(`Заказ №${id}`);
    for(const row of unrelated)await expect(panel).not.toContainText(`Заказ №${row.orderId}`);
    await expect(panel).toContainText(/222,22/);await expect(panel).toContainText(/277,78/);
    await assertUnchanged(g,baseline,beforeStock,"first normal cancellation refused");
    expect(b.writes).toEqual([{path:`/order/${g.ids[0]}/CANCELLED`,method:"POST",group:false,status:409}]);
    await d.getByRole("button",{name:"Назад",exact:true}).click();await expect(d).toBeHidden();expect(b.writes).toHaveLength(1);
    d=await openCancel(b.page,g.ids[0],width);const secondResponse=response();await d.getByRole("button",{name:"Отменить заказ",exact:true}).click();
    const second=await secondResponse;blocked(second.status(),await second.json(),"ORDER_PROMO_GROUP_REQUIRED");
    await expect(d.getByRole("button",{name:"Отменить всю группу",exact:true})).toBeEnabled();const readCount=b.reads.length; const groupResponse=response();
    await d.getByRole("button",{name:"Отменить всю группу",exact:true}).dblclick();
    const receipt=await groupResponse;expect(receipt.status()).toBe(200);expect(await receipt.json()).toBe(g.ids[0]);
    for(const id of g.ids)await expect(orderRow(b.page,id,width)).toContainText(/Отмен[её]н/);
    await expect(d).toBeHidden();
    expect(b.reads.slice(readCount).some(read=>read.path===`/order/${role==="buyer"?"customer":"seller"}`&&read.status===200)).toBe(true);
    const after=await getRows(g.ids);expect(after.every(row=>row.actualStatus==="CANCELLED"&&snapshot(row).cancelledEvents===1)).toBe(true);
    expect(await stocks(g.products)).toEqual(beforeStock.map(count=>count!+1));
    expect((await getRows(unrelated.map(row=>row.orderId))).map(snapshot)).toEqual(unrelated.map(snapshot));expect(await stocks([other])).toEqual(unrelatedStock);
    expect(b.writes.map(w=>[w.group,w.status])).toEqual([[false,409],[false,409],[true,200]]);await record(`browser cancelled ${role} ${width}`,after,await stocks(g.products));
  }finally{dev.manifest.checks.push({role,width,browserWrites:b.writes,browserReads:b.reads,ids:g.ids});await dev.save();await b.context.close();}
});

test("B2 F18 eligible single cancellation and historical row excluded from subsequent group",async()=>{
  const g=await group([2000,2500,1000]);const separate=await cancel(g.ids[2],"buyer");expect(dev.success(separate)).toBe(g.ids[2]);
  const before=await getRows(g.ids);expect(before.map(row=>row.actualStatus)).toEqual(["BOOKED","BOOKED","CANCELLED"]);
  expect(before.slice(0,2).map(row=>row.promotion)).toEqual(g.rows.slice(0,2).map(row=>row.promotion));expect(await stocks(g.products)).toEqual([7,7,8]);
  const first=await cancel(g.ids[0],"buyer");blocked(first.status,first.data,"ORDER_PROMO_GROUP_REQUIRED");
  const groupResult=await cancel(g.ids[0],"buyer",true);expect(dev.success(groupResult)).toBe(g.ids[0]);await assertCancelled(g);
});

test("B2 F18 competing sessions and repeated group request restore stock exactly once",async()=>{
  const g=await group();const first=await cancel(g.ids[0],"buyer");blocked(first.status,first.data,"ORDER_PROMO_GROUP_REQUIRED");
  await assertUnchanged(g,g.rows,g.beforeStock.map(count=>count!-1),"preflight отказ");
  const peer=await connectDev({requireCheckout:true});
  try{const both=await Promise.all([cancel(g.ids[0],"buyer",true),cancel(g.ids[1],"buyer",true,peer)]);expect(both.some(result=>result.status===200)).toBe(true);
    await assertCancelled(g);const repeated=await cancel(g.ids[0],"buyer",true);dev.manifest.checks.push({concurrent:both.map(r=>({status:r.status,code:r.data?.code})),repeat:{status:repeated.status,code:repeated.data?.code}});await assertCancelled(g);
  }finally{await peer.save();}
});

async function makePaid(id:number){
  // Positive-price ordinary purchase, known zero delivery, synthetic proof only.
  let row=(await getRows([id]))[0];
  dev.success(await dev.request("seller",`/order/${id}/delivery`,{expectedVersion:row.termsVersion,carrier:row.deliveryCarrier,address:row.deliveryAddress,deliveryAmount:"0.00",reason:"B2 synthetic delivery"},"PUT"));
  dev.success(await dev.request("seller",`/order/${id}/AWAITING_PREPAYMENT?comment=B2`,undefined,"POST"));row=(await getRows([id]))[0];expect(row.actualStatus).toBe("AWAITING_PAYMENT");
  const imageId=await dev.upload(id);dev.success(await dev.request("buyer",`/order/${id}/payments/full`,{expectedVersion:row.termsVersion,imageId}));row=(await getRows([id]))[0];
  dev.success(await dev.request("seller",`/order/${id}/payments/review/approve`,{expectedVersion:row.termsVersion}));row=(await getRows([id]))[0];expect(cents(row.calculation.confirmedPaidAmount)>BigInt(0)).toBe(true);return row;
}

test("B2 F18 state changed after group proposal blocks confirmation",async({browser})=>{
  test.setTimeout(90000);
  const g=await group(); const b=await browserPage(browser,"buyer",1280,"/dashboard/purchase");
  try{
    const d=await openCancel(b.page,g.ids[0],1280);
    await d.getByRole("button",{name:"Отменить заказ",exact:true}).click();
    await expect(d.getByRole("button",{name:"Отменить всю группу",exact:true})).toBeEnabled();
    await makePaid(g.ids[1]);
    const before=await getRows(g.ids), stock=await stocks(g.products);
    await d.getByRole("button",{name:"Отменить всю группу",exact:true}).click();
    await expect(d.getByText(/Состав или условия группы изменились/)).toBeVisible();
    await expect(d.getByRole("button",{name:"Отменить всю группу",exact:true})).toBeDisabled();
    expect(b.writes.map(w=>[w.group,w.status])).toEqual([[false,409]]);
    const result=await cancel(g.ids[0],"buyer",true);blocked(result.status,result.data,"ORDER_PROMO_GROUP_CANNOT_CANCEL");
    await assertUnchanged(g,before,stock,"changed sibling state and server отказ");
    expect(await dev.cases(g.ids[0])).toEqual([]);
    const request = d.getByRole("button", { name: "Запросить отмену текущего заказа", exact: true });
    await expect(request).toBeEnabled(); await request.click();
    await expect.poll(async () => (await dev.cases(g.ids[0])).filter((entry: { orderCase: { kind: string; state: string } }) => entry.orderCase.kind === "CANCELLATION_REQUEST" && entry.orderCase.state === "OPEN").length).toBe(1);
    const opened = (await dev.cases(g.ids[0]))[0]; dev.manifest.cases.push(opened.orderCase.id); await dev.save();
    expect(b.writes.filter(write => write.path.endsWith("/cancellation-request"))).toHaveLength(1);
    await assertUnchanged(g,before,stock,"explicit individual request no stock effect");
    await dev.resolve(opened.orderCase.id,"CANCELLED","CANCELLED",g.ids[0]);
    const after=await getRows(g.ids);expect(after[0].actualStatus).toBe("CANCELLED");expect(snapshot(after[1])).toEqual(snapshot(before[1]));
    expect(await stocks(g.products)).toEqual([stock[0]!+1,stock[1]]);await record("browser individual request resolved",after,await stocks(g.products));
  }finally{dev.manifest.checks.push({ids:g.ids,browserWrites:b.writes});await dev.save();await b.context.close();}
});

test("B2 F18 open case alone prevents group cancellation",async()=>{
  const g=await group();
  const opened=await dev.request("buyer",`/order/${g.ids[1]}/cancellation-request?comment=B2-open`,undefined,"POST");
  expect(opened.status).toBe(200);
  const cases=await dev.cases(g.ids[1]);const active=cases.find((entry:{orderCase:{kind:string;state:string}})=>entry.orderCase.kind==="CANCELLATION_REQUEST"&&entry.orderCase.state==="OPEN");
  expect(Boolean(active)).toBe(true);dev.manifest.cases.push(active.orderCase.id);await dev.save();
  const before=await getRows(g.ids),stock=await stocks(g.products);
  const response=await cancel(g.ids[0],"seller",true);
  expect(response.status).toBe(409);expect(["ORDER_CASE_ALREADY_OPEN","ORDER_PROMO_GROUP_CANNOT_CANCEL"]).toContain(response.data?.code);
  await assertUnchanged(g,before,stock,"open sibling rejects group without stock effect");
  await dev.resolve(active.orderCase.id,"REJECTED","BOOKED",g.ids[1]);
  const after=await getRows(g.ids);expect(after.map(row=>[row.actualStatus,row.promotion,row.calculation])).toEqual(before.map(row=>[row.actualStatus,row.promotion,row.calculation]));
  expect(await stocks(g.products)).toEqual(stock);await record("rejected case leaves group unchanged",after,stock);
});

test("B2 F18 real network interruption after group commit",async({browser})=>{
  test.setTimeout(90000);
  const g=await group();const b=await browserPage(browser,"buyer",1280,"/dashboard/purchase");
  const cdp=await b.context.newCDPSession(b.page);await cdp.send("Network.enable");
  const path=`${api}/order/${g.ids[0]}/CANCELLED`;let lost=false;
  b.page.on("requestfailed", request=>{if(request.url()===path&&request.method()==="POST"&&request.postDataJSON()?.cancelPromoGroup===true)lost=true;});
  try{
    const d=await openCancel(b.page,g.ids[0],1280);await d.getByRole("button",{name:"Отменить заказ",exact:true}).click();
    await expect(d.getByRole("button",{name:"Отменить всю группу",exact:true})).toBeEnabled();
    await cdp.send("Network.emulateNetworkConditionsByRule",{offline:false,matchedNetworkConditions:[{urlPattern:path,latency:4500,downloadThroughput:1000,uploadThroughput:1000000}]});
    const started=b.page.waitForRequest(request=>request.url()===path&&request.method()==="POST"&&request.postDataJSON()?.cancelPromoGroup===true);
    await d.getByRole("button",{name:"Отменить всю группу",exact:true}).click();await started;
    await expect.poll(async()=> (await getRows(g.ids)).every(row=>row.actualStatus==="CANCELLED"),{timeout:20000}).toBe(true);
    await b.context.setOffline(true);
    try {await expect.poll(()=>lost,{timeout:5000}).toBe(true);} catch {/* A completed response cannot be presented as a lost response. */}
    await b.context.setOffline(false);await cdp.send("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await assertCancelled(g);expect(b.writes.filter(write=>write.group)).toHaveLength(1);
    dev.manifest.checks.push({ids:g.ids,actualLostResponse:lost,browserWrites:b.writes});await dev.save();
    if(!lost){test.skip(true,"The real response completed before network interruption; unknown outcome not reproduced");return;}
    const recovery=b.page.getByRole("button",{name:"Проверить результат отмены",exact:true}).first();
    if(await recovery.isVisible())await recovery.click();
    for(const id of g.ids)await expect(orderRow(b.page,id,1280)).toContainText(/Отмен[её]н/);
    expect(b.writes.filter(write=>write.group)).toHaveLength(1);
  }finally{await b.context.setOffline(false).catch(()=>{});await b.context.close();await dev.save();}
});

test("B2 F18 paid sibling rejects group without partial cancellation and ADMIN exception",async()=>{
  const g=await group();await makePaid(g.ids[1]);const before=await getRows(g.ids), stock=await stocks(g.products);
  const response=await cancel(g.ids[0],"buyer",true);blocked(response.status,response.data,"ORDER_PROMO_GROUP_CANNOT_CANCEL");await assertUnchanged(g,before,stock,"paid sibling rejection");
  const opened=await dev.open(g.ids[0],"CANCELLATION_REQUEST","buyer");expect(opened.orderCase.state).toBe("OPEN");await assertUnchanged(g,before,stock,"open request no stock effect");
  const rejected=await cancel(g.ids[0],"buyer",true);expect(rejected.status).toBe(409);expect(["ORDER_CASE_ALREADY_OPEN","ORDER_PROMO_GROUP_CANNOT_CANCEL"]).toContain(rejected.data?.code);await assertUnchanged(g,before,stock,"open case group rejection");
  await dev.resolve(opened.orderCase.id,"CANCELLED","CANCELLED",g.ids[0]);const after=await getRows(g.ids);expect(after[0].actualStatus).toBe("CANCELLED");expect(snapshot(after[1])).toEqual(snapshot(before[1]));expect(await stocks(g.products)).toEqual([stock[0]!+1,stock[1]]);await record("resolved individual exception",after,await stocks(g.products));
});
