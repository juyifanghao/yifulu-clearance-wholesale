import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("Mini-Program DevTools live integration regressions", () => {
  it("account page quickAddFrequent uses cart.batchChange with items[].delta instead of cart.change", () => {
    const accountJs = fs.readFileSync(
      path.join(ROOT, "mini-program/pages/mine/index.js"),
      "utf8",
    );
    expect(accountJs).not.toContain('api.command("cart.change", { listingId, delta');
    expect(accountJs).toContain('api.command("cart.batchChange"');
    expect(accountJs).toContain("items: [{ listingId, delta: qty }]");
  });

  it("shop page computes and renders taxPolicySummary from shop.taxPolicy", () => {
    const shopJs = fs.readFileSync(
      path.join(ROOT, "mini-program/subpackages/catalog/pages/shop/index.js"),
      "utf8",
    );
    const shopWxml = fs.readFileSync(
      path.join(ROOT, "mini-program/subpackages/catalog/pages/shop/index.wxml"),
      "utf8",
    );
    expect(shopJs).toContain("summarizeTaxPolicy");
    expect(shopJs).toContain("summarizeTaxPolicy(shop.taxPolicy)");
    expect(shopWxml).toContain("taxPolicySummary");
  });
});
