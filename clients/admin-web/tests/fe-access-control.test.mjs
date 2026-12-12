import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(new URL("../package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const source = new URL("../src/domain/accessControl.ts", import.meta.url);
const { module: accessControl } = await runnerImport(fileURLToPath(source), { configFile: false });
const {
  ANONYMOUS_ACCESS, LOADING_ACCESS, MERCHANT_PERM_GROUPS, MERCHANT_PERMISSION_CODES,
  PLATFORM_PERM_GROUPS, PLATFORM_PERMISSION_CODES, PERMISSION_LABELS, SECTION_PERMISSIONS, getPermissionLabel,
  backofficeWorkspacesForUser, defaultWorkspaceForUser, workspacesForUser, resolveAccessContext,
  hasPermission, hasAnyPermission, canSeeSection, canReadWorkspaceResource, isPlatformAdmin, getAccessEpochKey,
} = accessControl;

const member = { id: "shop", state: "ACTIVE", roles: ["STAFF"], permissions: ["merchant.order.ship"] };
const user = { id: "account", merchants: [member], platformRoles: ["ADMIN"], permissions: ["platform.order.read"] };
const resolve = (workspace, overrides) => resolveAccessContext({
  workspace, isLive: true, liveUser: user, currentMerchant: member, ...overrides,
});
const owner = resolve("merchant", { liveUser: { ...user, merchants: [{ ...member, owner: true }] } });
const resources = ["merchants", "products", "inventory", "orders", "quotes", "appointments", "afterSales", "dashboard"];

test("absent or unresolved access denies every capability", () => {
  for (const access of [undefined, null, LOADING_ACCESS, ANONYMOUS_ACCESS]) {
    for (const code of [...PLATFORM_PERMISSION_CODES, ...MERCHANT_PERMISSION_CODES]) {
      assert.equal(hasPermission(access, code), false);
      assert.equal(hasAnyPermission(access, [code]), false);
    }
    for (const scope of ["platform", "merchant"]) {
      for (const section of ["dashboard", "settings", "orders"]) assert.equal(canSeeSection(scope, section, access), false);
    }
    for (const resource of resources) assert.equal(canReadWorkspaceResource(access, resource), false);
    assert.equal(isPlatformAdmin(access), false);
  }
});

test("resolver handles checking, non-backoffice scopes and stale or missing membership", () => {
  assert.equal(resolve("platform", { sessionChecking: true }), LOADING_ACCESS);
  assert.equal(resolve("platform", { liveUser: null }), ANONYMOUS_ACCESS);
  for (const workspace of ["supplier", "buyer"]) {
    for (const isLive of [true, false]) assert.equal(resolve(workspace, { isLive }), ANONYMOUS_ACCESS);
  }
  for (const currentMerchant of [null, undefined, { id: "foreign", owner: true }]) {
    assert.equal(resolve("merchant", { currentMerchant }), ANONYMOUS_ACCESS);
  }
  for (const id of [undefined, ""]) {
    const malformed = { id, owner: true };
    assert.equal(resolve("merchant", { currentMerchant: malformed, liveUser: { ...user, merchants: [malformed] } }), ANONYMOUS_ACCESS);
  }
  const access = resolve("merchant", { currentMerchant: { id: member.id, owner: true, permissions: MERCHANT_PERMISSION_CODES } });
  assert.equal(access.isMerchantOwner, false);
  assert.equal(access.merchantState, member.state);
  assert.deepEqual(access.permissions, member.permissions);
  assert.notEqual(access.permissions, member.permissions);
  assert.ok(Object.isFrozen(access.permissions) && Object.isFrozen(access.merchantRoles));
  const platform = resolve("platform");
  for (const array of [platform.platformRoles, platform.memberMerchantIds, platform.permissions]) assert.ok(Object.isFrozen(array));
});

test("owners and authenticated accounts stay within their scope", () => {
  const platformWithMerchantGrant = resolve("platform", {
    liveUser: { ...user, permissions: ["merchant.order.read"] },
  });
  assert.equal(hasPermission(platformWithMerchantGrant, "merchant.order.read"), false);
  for (const scope of ["platform", "merchant"]) {
    assert.deepEqual(
      resolve(scope, { sessionChecking: true, liveUser: null }),
      { kind: "loading" },
    );
    for (const access of [resolve(scope), ...(scope === "merchant" ? [owner] : [])]) {
      const platform = scope === "platform";
      assert.equal(canSeeSection(scope, platform ? "suppliers" : "finance", access), false);
      assert.equal(canSeeSection(scope, "constructor", access), false);
      assert.equal(canSeeSection(platform ? "merchant" : "platform", "dashboard", access), false);
      assert.equal(canSeeSection(scope, "settings", access), true);
      assert.equal(hasPermission(access, platform ? "merchant.order.read" : "platform.order.read"), false);
      assert.equal(hasPermission(access, scope + ".unknown.code"), false);
      assert.equal(hasAnyPermission(access, []), false);
      assert.equal(isPlatformAdmin(access), platform);
    }
    if (scope === "merchant") {
      for (const code of MERCHANT_PERMISSION_CODES) {
        assert.equal(hasPermission(owner, code), true);
      }
    }
  }
});

test("resource reads distinguish section visibility, role, owner and explicit grants", () => {
  const dashboardOnly = resolve("platform", { liveUser: { ...user, platformRoles: ["VIEWER"], permissions: [] } });
  assert.equal(canSeeSection("platform", "dashboard", dashboardOnly), true);
  for (const [access, allowed] of [
    [dashboardOnly, []],
    [resolve("platform"), ["orders", "inventory", "dashboard"]],
    [resolve("platform", { liveUser: { ...user, platformRoles: [], permissions: ["platform.aftersales.decide", "platform.merchant.review", "platform.catalog.manage"] } }),
      ["merchants", "products", "orders", "afterSales", "dashboard"]],
    [resolve("merchant"), ["orders", "dashboard"]],
    [owner, ["products", "inventory", "orders", "quotes", "appointments", "afterSales", "dashboard"]],
    [resolve("merchant", { liveUser: { ...user, merchants: [{ ...member, permissions: ["merchant.clearance.edit"] }] } }),
      ["products", "appointments", "dashboard"]],
    [resolve("platform", { liveUser: { ...user, platformRoles: [], permissions: ["platform.payment.verify"] } }),
      ["afterSales", "dashboard"]],
    [resolve("merchant", { liveUser: { ...user, merchants: [{ id: member.id }] } }), []],
  ]) {
    for (const key of resources) assert.equal(canReadWorkspaceResource(access, key), allowed.includes(key), key);
  }
});

test("non-platform users cannot resolve platform access or view platform dashboard/settings (#559)", () => {
  const nonPlatformResolved = resolve("platform", {
    liveUser: { ...user, platformRoles: [], permissions: [] },
  });
  assert.equal(nonPlatformResolved, ANONYMOUS_ACCESS);
  assert.equal(canSeeSection("platform", "dashboard", nonPlatformResolved), false);
  assert.equal(canSeeSection("platform", "settings", nonPlatformResolved), false);

  const syntheticEmptyPlatform = {
    kind: "authenticated",
    scope: "platform",
    userId: user.id,
    platformRoles: [],
    permissions: [],
    memberMerchantIds: [member.id],
  };
  assert.equal(canSeeSection("platform", "dashboard", syntheticEmptyPlatform), false);
  assert.equal(canSeeSection("platform", "settings", syntheticEmptyPlatform), false);

  const permissionOnlyPlatform = resolve("platform", {
    liveUser: { ...user, platformRoles: [], permissions: ["platform.payment.verify"] },
  });
  assert.equal(permissionOnlyPlatform.kind, "authenticated");
  assert.equal(canSeeSection("platform", "dashboard", permissionOnlyPlatform), true);
  assert.equal(canSeeSection("platform", "settings", permissionOnlyPlatform), true);
  assert.equal(canSeeSection("platform", "finance", permissionOnlyPlatform), true);
});

test("only finance grants expose the platform finance section", () => {
  for (const code of PLATFORM_PERMISSION_CODES) {
    const access = resolve("platform", { liveUser: { ...user, permissions: [code] } });
    assert.equal(canSeeSection("platform", "finance", access),
      ["platform.payment.verify", "platform.reconciliation.read"].includes(code), code);
  }
});

test("workspace preference and capability order", () => {
  assert.deepEqual(workspacesForUser(null), ["buyer"]);
  assert.equal(defaultWorkspaceForUser(undefined), "buyer");
  assert.deepEqual(backofficeWorkspacesForUser({ suppliers: [{}] }), ["supplier"]);
  assert.deepEqual(backofficeWorkspacesForUser({ permissions: ["platform.order.read"] }), ["platform"]);
  assert.deepEqual(backofficeWorkspacesForUser({ platformRoles: ["ADMIN"] }), ["platform"]);
  assert.deepEqual(workspacesForUser({ ...user, suppliers: [{}] }), ["platform", "merchant", "supplier", "buyer"]);
  assert.equal(defaultWorkspaceForUser(user), "platform");
});

test("immutable permission codes, groups and labels cover each other exactly", () => {
  assert.equal(Object.getPrototypeOf(PERMISSION_LABELS), null);
  assert.ok(Object.isFrozen(PERMISSION_LABELS));
  assert.equal(PERMISSION_LABELS.constructor, undefined);
  assert.equal(getPermissionLabel("constructor"), "constructor");
  assert.equal(getPermissionLabel("unknown"), "unknown");
  for (const [scope, size, codes, groups] of [
    ["platform", 10, PLATFORM_PERMISSION_CODES, PLATFORM_PERM_GROUPS],
    ["merchant", 16, MERCHANT_PERMISSION_CODES, MERCHANT_PERM_GROUPS],
  ]) {
    const grouped = groups.flatMap(group => group.codes);
    assert.ok(Object.isFrozen(codes) && Object.isFrozen(groups));
    assert.ok(groups.every(group => Object.isFrozen(group) && Object.isFrozen(group.codes)));
    assert.equal(codes.length, size);
    assert.equal(new Set(codes).size, size);
    assert.deepEqual(grouped.toSorted(), codes.toSorted());
    for (const code of codes) {
      assert.ok(code.startsWith(scope + "."));
      assert.equal(getPermissionLabel(code), PERMISSION_LABELS[code]);
    }
  }
  assert.deepEqual(Object.keys(PERMISSION_LABELS).sort(), [...PLATFORM_PERMISSION_CODES, ...MERCHANT_PERMISSION_CODES].sort());
});

test("section permission tables have frozen arrays and prototype-free workspace maps", () => {
  assert.ok(Object.isFrozen(SECTION_PERMISSIONS));
  for (const sections of Object.values(SECTION_PERMISSIONS)) {
    assert.ok(Object.isFrozen(sections));
    assert.equal(Object.getPrototypeOf(sections), null);
    assert.ok(Object.values(sections).every(Object.isFrozen));
  }
});

test("clearance.edit grants merchant inquiry section and appointments read without quotes read (#436), and payment.verify grants platform aftersales section (#454)", () => {
  const clearanceEditor = resolve("merchant", {
    liveUser: {
      ...user,
      merchants: [{ ...member, permissions: ["merchant.clearance.edit"] }],
    },
  });
  assert.equal(canSeeSection("merchant", "quotes", clearanceEditor), true);
  assert.equal(canReadWorkspaceResource(clearanceEditor, "appointments"), true);
  assert.equal(canReadWorkspaceResource(clearanceEditor, "quotes"), false);

  const financeVerifier = resolve("platform", {
    liveUser: {
      ...user,
      platformRoles: [],
      permissions: ["platform.payment.verify"],
    },
  });
  assert.equal(canSeeSection("platform", "aftersales", financeVerifier), true);
  assert.equal(canReadWorkspaceResource(financeVerifier, "afterSales"), true);
});

test("epoch tracks identity, membership and authority independently of grant order", () => {

  const base = { ...resolve("platform"), platformRoles: ["ADMIN", "STAFF"], permissions: ["a", "b"] };
  const key = getAccessEpochKey(base);
  assert.equal(getAccessEpochKey({ ...base, platformRoles: ["STAFF", "ADMIN", "STAFF"], permissions: ["b", "a", "b"] }), key);
  for (const change of [{ userId: "other" }, { platformRoles: [] }, { permissions: [] }, { memberMerchantIds: [] }]) {
    assert.notEqual(getAccessEpochKey({ ...base, ...change }), key);
  }
  const contexts = [owner, { ...owner, merchantId: "other" }, { ...owner, isMerchantOwner: false },
    { ...owner, merchantRoles: ["MANAGER"] }, { ...owner, merchantState: "SUSPENDED" },
    base, LOADING_ACCESS, ANONYMOUS_ACCESS];
  assert.equal(new Set(contexts.map(getAccessEpochKey)).size, contexts.length);
});


