import { expect, test } from "@playwright/test";
import { AxiosError } from "axios";
import { authClient } from "@/shared/api";
import { adminPromoCodeApi } from "../../src/entities/promo-code/api/adminPromoCodeApi";
import { matchesPromoCreation, normalizePromoCode, parsePromoAmount, parsePromoExpiry, promoCurrencies, type PromoCode } from "../../src/entities/promo-code/model/promoCode";

test("validates promo codes before uppercase and preserves decimal digits", () => {
  expect(normalizePromoCode("  ab_c-2 ")).toBe("AB_C-2");
  expect(normalizePromoCode("a".repeat(64))).toBe("A".repeat(64));
  for (const invalid of ["", "a".repeat(65), "a b", "ß", "а"]) expect(normalizePromoCode(invalid)).toBeNull();
  expect(parsePromoAmount("99999999999999999.99", false)).toBe("99999999999999999.99");
  expect(parsePromoAmount(" 0,01 ", true)).toBe("0.01");
  expect(parsePromoAmount("0.00", false)).toBe("0.00");
  for (const invalid of ["0", "0.00", "-1", "1e3", "1.001", "100000000000000000", "1 000"]) {
    expect(parsePromoAmount(invalid, true)).toBeNull();
  }
});

test("interprets the input as Moscow time and rejects past or rolled-over dates", () => {
  const now = Date.parse("2027-01-31T20:59:59Z");
  expect(parsePromoExpiry("2027-02-01T00:00", now)).toBe("2027-01-31T21:00:00.000Z");
  expect(parsePromoExpiry("2027-01-31T23:59", now)).toBeNull();
  expect(parsePromoExpiry("2027-02-30T12:00", now)).toBeNull();
  expect(parsePromoExpiry("2028-02-29T12:40", now)).toBe("2028-02-29T09:40:00.000Z");
});

test("C07-D2 receipt and recovery compare exact amounts, identity and actual expiry across currencies", () => {
  for (const currency of promoCurrencies) {
    const input = { code: "FIGURE-EXACT", sellerId: 18, currency, discountAmount: "500.00",
      minGoodsAmount: "99999999999999999.99", expiresAt: "2099-01-31T21:00:00.000Z" };
    const row: PromoCode = { ...input, id: 101, status: "ACTIVE", enabled: true, discountAmount: "00500",
      expiresAt: "2099-02-01T00:00:00+03:00" };
    expect(matchesPromoCreation(row, input)).toBe(true);
    for (const changed of [{ id: 0 }, { id: 1.5 }, { sellerId: 19 }, { code: "OTHER" },
      { minGoodsAmount: "99999999999999999.98" }, { discountAmount: "500.01" },
      { expiresAt: "2099-02-01T00:00:01+03:00" }, { expiresAt: "2099-02-01T00:00:00.000000001+03:00" },
      { expiresAt: "2099-01-31T21:00:00" }]) expect(matchesPromoCreation({ ...row, ...changed }, input)).toBe(false);
  }
});

for (const legacy of [false, true]) {
  test(`C07-D2 CR-01 promo API validates original identifier tokens (${legacy ? "without reviver context" : "native parser"})`, async () => {
    const originalAdapter = authClient.defaults.adapter;
    const parse = JSON.parse;
    const signal = new AbortController().signal;
    const input = {
      code: "EXACT", sellerId: Number.MAX_SAFE_INTEGER, currency: "GBP" as const,
      discountAmount: "500.01", minGoodsAmount: "99999999999999999.99", expiresAt: "2099-01-31T21:00:00.000Z",
    };
    const record = (id: string, sellerId: string) =>
      `{"\\u0069d": ${id}, "seller\\u0049d" : ${sellerId},${JSON.stringify({ ...input, sellerId: undefined, status: "ACTIVE", enabled: true, note: '"id":101.0000000000000001 \\ "sellerId":0' }).slice(1)}`;
    let response = record("101", String(input.sellerId));
    authClient.defaults.adapter = async config => {
      const list = config.method === "get" && config.url === "/admin/promocodes";
      if (config.method === "post" || config.method === "patch") expect(config.replayAfterRefresh).toBe(false);
      return { data: list ? `[ ${response} ]` : response, status: config.method === "post" ? 201 : 200,
        statusText: "OK", headers: {}, config };
    };
    if (legacy) JSON.parse = (text, reviver) => parse(text, reviver && function(key, value) { return reviver.call(this, key, value); });
    const list = () => adminPromoCodeApi.list({ page: 0, size: 20 }, signal);
    const detail = () => adminPromoCodeApi.detail(101, signal);
    const create = () => adminPromoCodeApi.create(input, signal);
    const patch = () => adminPromoCodeApi.setEnabled(101, true, signal);
    try {
      const expected = { ...input, id: 101, status: "ACTIVE", enabled: true };
      expect(await list()).toMatchObject([expected]);
      for (const read of [detail, create, patch]) expect(await read()).toMatchObject(expected);
      response = record(String(Number.MAX_SAFE_INTEGER), String(input.sellerId));
      expect((await list())[0].id).toBe(Number.MAX_SAFE_INTEGER);
      for (const token of ["101.00000000000000001", "101.5", "101e0", '"101"', "0", "-1", "null", "true",
        "9007199254740992", "9007199254740991.1"]) {
        response = record(token, String(input.sellerId));
        for (const read of [list, detail, create, patch]) await expect(read()).rejects.toThrow();
      }
      for (const token of ["9007199254740991.1", "9007199254740992", "1.5", "1e0", "0", "-1", '"9007199254740991"', "null"]) {
        response = record("101", token);
        for (const read of [list, detail, create, patch]) await expect(read()).rejects.toThrow();
      }
      response = record("102", String(input.sellerId));
      await expect(detail()).rejects.toThrow();
      await expect(patch()).rejects.toThrow();
      response = record("101", String(input.sellerId)).replace("{", '{"id":101.00000000000000001,');
      for (const read of [list, detail, create, patch]) await expect(read()).rejects.toThrow();
      response = record("101", String(input.sellerId)).slice(0, -1);
      for (const read of [list, detail, create, patch]) await expect(read()).rejects.toThrow();

      authClient.defaults.adapter = async config => {
        throw new AxiosError("Conflict", "ERR_BAD_REQUEST", config, undefined, {
          data: '{"code":"PROMO_CODE_DUPLICATE","message":"Refused","details":{"id":101.00000000000000001}}',
          status: 409, statusText: "Conflict", headers: {}, config,
        });
      };
      await expect(create()).rejects.toMatchObject({ code: "PROMO_CODE_DUPLICATE", statusCode: 409 });
    } finally {
      JSON.parse = parse;
      authClient.defaults.adapter = originalAdapter;
    }
  });
}
