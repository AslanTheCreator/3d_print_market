import { expect, test } from "@playwright/test";
import { normalizePromoCode, parsePromoAmount, parsePromoExpiry } from "../../src/entities/promo-code/model/promoCode";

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
