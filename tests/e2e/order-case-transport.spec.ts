import { expect, test } from "@playwright/test";
import { authClient } from "@/shared/api";
import { imageApi } from "@/entities/image";
import { adminOrderCasesApi, orderCasesApi } from "@/entities/order";
import { decodeAdminCase, decodeCaseList } from "@/entities/order/api/orderCaseResponse";

const invalidIds = ["85.0000000000000001", "85.0", "8.5e1", '"85"', "9007199254740993", "-1", "0"];
const detail = (extra = "") => `{"orderCase":{"id":85,"orderId":17,"version":0,"resolvedBy":null}${extra}}`;
const dispute = { orderId: 17, kind: "DISPUTE", comment: "Спор" } as const;

test("case GETs validate source tokens and keep incomplete rows distinct from an empty page", async () => {
  const previous = authClient.defaults.adapter;
  let raw = "";
  authClient.defaults.adapter = async config => ({ config, data: raw, status: 200, statusText: "OK", headers: {} });
  try {
    raw = detail(',"orderImages":[85],"caseImages":null,"paymentProofImageId":null');
    expect(await adminOrderCasesApi.detail(85)).toMatchObject({ orderCase: { version: 0, resolvedBy: null }, orderImages: [85], caseImages: null });
    await expect(adminOrderCasesApi.detail(86)).rejects.toThrow();
    for (const kind of [42, {}, [], " "]) {
      raw = detail().replace('"id":85', `"id":85,"kind":${JSON.stringify(kind)}`);
      await expect(adminOrderCasesApi.detail(85)).rejects.toThrow();
    }
    for (const token of invalidIds) {
      raw = detail().replace('"resolvedBy":null', `"state":"RESOLVED","resolvedBy":${token}`);
      expect((await adminOrderCasesApi.detail(85)).orderCase?.resolvedBy).toBeNull();
      for (const field of ["caseId", "orderId", "openedBy"]) {
        raw = `[{"caseId":17},{"${field}":${token}}]`;
        expect(await adminOrderCasesApi.list("OPEN", 0)).toEqual([{ caseId: 17 }, {}]);
      }
      const good = detail();
      const damaged = [
        ...["id", "orderId", "openedBy", "resolvedBy"].map(key => `{"orderCase":{"orderId":17,"id":85,"${key}":${token}}}`),
        ...["buyerId", "sellerId", "productId", "paymentProofImageId"].map(key => detail(`,"${key}":${token}`)),
        ...["orderImages", "caseImages"].map(key => detail(`,"${key}":[17,${token}]`)),
      ];
      if (token !== "0") damaged.push(good.replace('"version":0', `"version":${token}`));
      for (const row of damaged) {
        raw = row;
        await expect(adminOrderCasesApi.detail(85)).rejects.toThrow();
        raw = `[${row},${good}]`;
        expect(await orderCasesApi.list(17)).toEqual([{}, JSON.parse(good)]);
      }
    }
    for (const value of ["[null]", "{}", "85", '"85"']) {
      raw = detail(`,"caseImages":${value}`);
      await expect(adminOrderCasesApi.detail(85)).rejects.toThrow();
    }
    raw = "[]"; expect(await adminOrderCasesApi.list("OPEN", 0)).toEqual([]);
    for (raw of ["", "null", "{}"]) await expect(adminOrderCasesApi.list("OPEN", 0)).rejects.toThrow();
  } finally { authClient.defaults.adapter = previous; }
});

test("without reviver source a numeric identity cannot authorize a write", () => {
  const original = JSON.parse;
  JSON.parse = (text, reviver) => original(text, function (key, value) { return reviver ? reviver.call(this, key, value) : value; });
  try {
    expect(() => decodeAdminCase(detail(), 85)).toThrow();
    expect(decodeCaseList('[{"caseId":85}]')).toEqual([{}]);
  } finally { JSON.parse = original; }
});

test("create, resolve and Telegram only accept an exact HTTP 200 receipt", async () => {
  const previous = authClient.defaults.adapter;
  let raw = "85", status = 200;
  authClient.defaults.adapter = async config => ({ config, data: raw, status, statusText: "", headers: {} });
  const create = [() => orderCasesApi.create(dispute), () => orderCasesApi.create({ ...dispute, kind: "PAYMENT_APPEAL" })];
  const admin = [() => adminOrderCasesApi.resolve(85, { outcome: "BUYER", comment: "Да" }), () => adminOrderCasesApi.telegram(85, "https://t.me/test")];
  try {
    for (const write of [...create, ...admin]) {
      status = 200; raw = " \t85\r\n";
      expect(await write()).toBe(85);
      for (raw of [...invalidIds, "", "null", "{}", "[]"]) await expect(write()).rejects.toThrow();
      for (status of [201, 202, 204]) { raw = "85"; await expect(write()).rejects.toThrow(); }
    }
    status = 200; raw = "999";
    for (const write of admin) await expect(write()).rejects.toThrow();
  } finally { authClient.defaults.adapter = previous; }
});

test("one multipart file requires one exact ID in the upload response", async () => {
  const previous = authClient.defaults.adapter;
  let raw = "[85]";
  authClient.defaults.adapter = async config => ({ config, data: raw, status: 200, statusText: "OK", headers: {} });
  const upload = () => imageApi.saveOrderImage(new File(["x"], "proof"), 17, undefined, true);
  try {
    expect(await upload()).toEqual([85]);
    for (raw of ["", "null", "[]", "[null]", "[85,85]", "[85,86]", ...invalidIds.map(value => `[${value}]`)]) {
      await expect(upload()).rejects.toThrow();
    }
  } finally { authClient.defaults.adapter = previous; }
});
