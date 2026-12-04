import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
async function loadDomain(file) {
  const source = new URL("../../clients/admin-web/src/domain/" + file, import.meta.url);
  return (await runnerImport(fileURLToPath(source), { configFile: false })).module;
}
const {
  VALID_SECTIONS, PLATFORM_MENU_GROUPS, SHELL_MERCHANT_MENU_GROUPS, SUPPLIER_NAV_GROUPS,
  SUPPLIER_PAGE_META, getSupplierPageMeta, workspaceFromHash, sectionFromHash, resolveSyncedHash,
} = await loadDomain("navigation.ts");
const { canSeeSection } = await loadDomain("accessControl.ts");

test("workspace routing matches whole path segments", () => {
  for (const [hash, expected] of [
    ["#platform", "platform"], ["#platform/finance", "platform"],
    ["#merchant", "merchant"], ["#merchant/orders?x=1", "merchant"],
    ["#supplier", "supplier"], ["#supplier/dispatches", "supplier"],
    ["#market", "buyer"], ["#buyer", "buyer"], ["", "buyer"],
    ["#unknown", "buyer"], ["#platformx", "buyer"],
  ]) assert.equal(workspaceFromHash(hash), expected, hash);
});

test("section routing reads the first platform or merchant path segment", () => {
  for (const [hash, expected] of [
    ["#platform/finance", "finance"], ["#platform/orders?q=1", "orders"],
    ["#merchant/suppliers#top", "suppliers"], ["#merchant/orders/123", "orders"],
    ["#supplier/orders", null], ["#platform/unknown", null], ["#platform/", null],
    ["#platform/constructor", null], ["", null],
  ]) assert.equal(sectionFromHash(hash), expected, hash);
});

test("hash sync preserves workspace paths and selects the buyer base for the mode", () => {
  for (const live of [false, true]) {
    for (const [workspace, base] of [
      ["buyer", live ? "#market" : "#buyer"], ["platform", "#platform"],
      ["merchant", "#merchant"], ["supplier", "#supplier"],
    ]) {
      for (const hash of [base, base + "/finance", base + "/shop/1"]) {
        assert.equal(resolveSyncedHash(workspace, hash, live), null, hash);
      }
      for (const hash of ["", base + "x", "#unknown/orders"]) {
        assert.equal(resolveSyncedHash(workspace, hash, live), base, hash);
      }
    }
    assert.equal(resolveSyncedHash("buyer", live ? "#buyer" : "#market", live), live ? "#market" : "#buyer");
  }
});

const sections = [
  "dashboard", "merchants", "products", "clearance", "wholesale", "orders",
  "aftersales", "quotes", "inventory", "suppliers", "permissions", "settings",
];

test("valid sections are immutable and every menu entry is visible in its demo scope", () => {
  assert.deepEqual([...VALID_SECTIONS], [...sections, "finance"]);
  assert.ok(Object.isFrozen(VALID_SECTIONS));
  for (const method of ["add", "delete", "clear"]) assert.equal(VALID_SECTIONS[method], undefined);
  VALID_SECTIONS.forEach((_value, _key, set) => assert.equal(set, VALID_SECTIONS));
  for (const [scope, groups] of [
    ["platform", PLATFORM_MENU_GROUPS], ["merchant", SHELL_MERCHANT_MENU_GROUPS],
    ["merchant", SUPPLIER_NAV_GROUPS],
  ]) {
    assert.ok(Object.isFrozen(groups));
    for (const group of groups) {
      assert.ok(Object.isFrozen(group) && Object.isFrozen(group.items));
      for (const item of group.items) {
        assert.ok(Object.isFrozen(item));
        assert.ok(VALID_SECTIONS.has(item.section), item.section);
        assert.equal(canSeeSection(scope, item.section, { kind: "demo", scope }), true, item.section);
      }
    }
  }
});

test("supplier breadcrumbs cover all merchant sections and fall back for unknown keys", () => {
  assert.deepEqual(Object.keys(SUPPLIER_PAGE_META).sort(), [...sections].sort());
  assert.equal(Object.getPrototypeOf(SUPPLIER_PAGE_META), null);
  assert.equal(SUPPLIER_PAGE_META.constructor, undefined);
  assert.ok(Object.isFrozen(SUPPLIER_PAGE_META));
  for (const section of sections) {
    assert.equal(getSupplierPageMeta(section), SUPPLIER_PAGE_META[section]);
    assert.ok(Object.isFrozen(SUPPLIER_PAGE_META[section]));
  }
  for (const key of ["unknown", "finance", "constructor", "__proto__"]) {
    assert.equal(getSupplierPageMeta(key), SUPPLIER_PAGE_META.dashboard);
  }
});

import "./fe-store-settings.test.mjs";
