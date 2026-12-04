import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");

async function loadPermissionModules() {
  const src = fileURLToPath(new URL("../../clients/admin-web/src/", import.meta.url)).replaceAll("\\", "/");
  const entry = "virtual:permission-members-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: () => null } });
  try {
    return (await runnerImport(entry, {
      configFile: false,
      plugins: [{
        name: "permission-members-test-entry",
        resolveId(id) { if (id === entry) return "\0" + entry; },
        load(id) {
          if (id === "\0" + entry) {
            return [
              `export * from "/@fs/${src}domain/permissionMembers.ts";`,
              `export { PermissionsPage } from "/@fs/${src}pages/management/PermissionsPage.tsx";`,
              `export { RoleBindingsSection } from "/@fs/${src}components/RoleBindingsSection.tsx";`,
              `export { AccountQuickPickBar } from "/@fs/${src}components/Overlays.tsx";`,
            ].join("\n");
          }
        },
      }],
    })).module;
  } finally {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else delete globalThis.sessionStorage;
  }
}

const {
  buildMemberAccountIndex,
  buildQuickPickAccounts,
  formatMemberTargetLabel,
  formatSelectedAccountHint,
  matchesRoleBindingKeyword,
  normalizeRoleBindingItem,
  resolveBindingMemberDisplay,
  PermissionsPage,
  RoleBindingsSection,
  AccountQuickPickBar,
} = await loadPermissionModules();

const LIVE_ADMIN = { id: "usr_admin_001", login: "market_admin" };
const LIVE_MERCHANT_OWNER = { id: "usr_seller_001", login: "demo_seller_self" };

const RAW_BINDINGS = [
  {
    id: "rb_1", version: 0, ownerId: "usr_102e1025abcd", scopeType: "MERCHANT", scopeId: "m_self_1",
    roleId: "role_catalog", enabled: true, _ownerLogin: "t11_staff_revoke", _ownerStatus: "ACTIVE",
  },
  {
    id: "rb_2", version: 0, ownerId: "usr_102e1025abcd", scopeType: "MERCHANT", scopeId: "m_self_1",
    roleId: "role_fulfill", enabled: true, _ownerLogin: "t11_staff_revoke", _ownerStatus: "ACTIVE",
  },
  {
    id: "rb_3", version: 1, ownerId: "usr_9cdf8e081234", scopeType: "MERCHANT", scopeId: "m_self_1",
    roleId: "role_fulfill", enabled: true, _ownerLogin: "t11_staff_disable", _ownerStatus: "DISABLED",
  },
  {
    id: "rb_4", version: 2, ownerId: "usr_del_deadbeef", scopeType: "MERCHANT", scopeId: "m_self_1",
    roleId: "role_catalog", enabled: false, _ownerLogin: null, _ownerStatus: "DELETED",
  },
  {
    id: "rb_5", version: 0, ownerId: "usr_orphan_cafe99", scopeType: "MERCHANT", scopeId: "m_self_1",
    roleId: "role_catalog", enabled: false, _ownerLogin: null, _ownerStatus: null,
  },
];

test("permissionMembers normalizes enriched bindings, deduplicates multi-role staff, builds clear quick-pick labels, and degrades missing/deleted users honestly", () => {
  const bindings = RAW_BINDINGS.map(normalizeRoleBindingItem);
  assert.equal(bindings[0].ownerLogin, "t11_staff_revoke");
  assert.equal(bindings[0].ownerStatus, "ACTIVE");
  assert.equal(bindings[2].ownerLogin, "t11_staff_disable");
  assert.equal(bindings[2].ownerStatus, "DISABLED");
  assert.equal(bindings[3].ownerLogin, null);
  assert.equal(bindings[3].ownerStatus, "DELETED");
  assert.equal(bindings[4].ownerLogin, null);
  assert.equal(bindings[4].ownerStatus, null);

  // Defense-in-depth: deleted_ raw string is never treated as a real login
  const rawDeletedLeak = normalizeRoleBindingItem({
    id: "rb_leak", ownerId: "usr_x", scopeType: "PLATFORM", scopeId: "",
    roleId: "role_x", enabled: false, _ownerLogin: "deleted_usr_x", _ownerStatus: "DELETED",
  });
  assert.equal(rawDeletedLeak.ownerLogin, null);

  // Display resolution for active, disabled, deleted, and missing profiles
  const activeDisplay = resolveBindingMemberDisplay(bindings[0], LIVE_MERCHANT_OWNER);
  assert.equal(activeDisplay.primaryLabel, "t11_staff_revoke");
  assert.equal(activeDisplay.hasLogin, true);
  assert.equal(activeDisplay.statusTag, null);
  assert.ok(activeDisplay.confirmTargetLabel.includes("t11_staff_revoke"));

  const disabledDisplay = resolveBindingMemberDisplay(bindings[2], LIVE_MERCHANT_OWNER);
  assert.equal(disabledDisplay.primaryLabel, "t11_staff_disable");
  assert.equal(disabledDisplay.hasLogin, true);
  assert.deepEqual(disabledDisplay.statusTag, { label: "账号已停用", tone: "red" });

  const deletedDisplay = resolveBindingMemberDisplay(bindings[3], LIVE_MERCHANT_OWNER);
  assert.equal(deletedDisplay.primaryLabel, "已注销账号");
  assert.equal(deletedDisplay.hasLogin, false);
  assert.ok(!deletedDisplay.primaryLabel.includes("deleted_"));

  const orphanDisplay = resolveBindingMemberDisplay(bindings[4], LIVE_MERCHANT_OWNER);
  assert.equal(orphanDisplay.primaryLabel, "缺失账号档案");
  assert.equal(orphanDisplay.hasLogin, false);

  // Quick-pick accounts prioritize bound staff over merchant list, deduplicate multi-role staff, and NEVER output "已授权成员 #..."
  const manyMerchants = Array.from({ length: 8 }, (_, idx) => ({
    ownerId: `usr_merchant_owner_${idx}`,
    name: `示例商家${idx}`,
  }));
  const quickPick = buildQuickPickAccounts({
    liveUser: LIVE_ADMIN,
    bindings,
    merchants: manyMerchants,
  });
  const byId = new Map(quickPick);
  assert.equal(byId.get(LIVE_ADMIN.id), "当前账号（market_admin）");
  assert.ok(byId.get("usr_102e1025abcd")?.startsWith("t11_staff_revoke（"), `got: ${byId.get("usr_102e1025abcd")}`);
  assert.ok(byId.get("usr_9cdf8e081234")?.includes("t11_staff_disable") && byId.get("usr_9cdf8e081234")?.includes("已停用"));
  assert.ok(byId.get("usr_del_deadbeef")?.startsWith("已注销账号（"));
  assert.ok(byId.get("usr_orphan_cafe99")?.startsWith("缺失账号档案（"));
  for (const [, label] of quickPick) {
    assert.ok(!label.includes("已授权成员 #"), `legacy opaque hash label must not appear: ${label}`);
  }
  // Multi-role employee must appear only once in quick-pick
  assert.equal(quickPick.filter(([uid]) => uid === "usr_102e1025abcd").length, 1);

  // Status-management quick-pick excludes self AND permanently deleted accounts
  const manageable = buildQuickPickAccounts({
    liveUser: LIVE_ADMIN,
    bindings,
    merchants: manyMerchants,
    excludeSelf: true,
    excludeDeleted: true,
  });
  assert.equal(manageable.some(([uid]) => uid === LIVE_ADMIN.id), false);
  assert.equal(manageable.some(([uid]) => uid === "usr_del_deadbeef"), false);
  assert.equal(manageable.some(([uid]) => uid === "usr_9cdf8e081234"), true);

  // Account index target label & selected hint + keyword search
  const index = buildMemberAccountIndex(LIVE_ADMIN, bindings, manyMerchants);
  assert.ok(formatMemberTargetLabel("usr_102e1025abcd", index).startsWith("t11_staff_revoke（"));
  assert.ok(formatSelectedAccountHint("usr_9cdf8e081234", index)?.includes("t11_staff_disable"));
  assert.ok(formatSelectedAccountHint("usr_9cdf8e081234", index)?.includes("已停用"));
  assert.equal(formatSelectedAccountHint("usr_unknown_manual", index), null);

  assert.equal(matchesRoleBindingKeyword(bindings[0], "t11_staff_revoke", "商品运营专员", "自营店"), true);
  assert.equal(matchesRoleBindingKeyword(bindings[0], "t11_staff_disable", "商品运营专员", "自营店"), false);
  assert.equal(matchesRoleBindingKeyword(bindings[0], "商品运营", "商品运营专员", "自营店"), true);
  assert.equal(matchesRoleBindingKeyword(bindings[4], "orphan_cafe", "商品运营专员", "自营店"), true);
});

test("RoleBindingsSection renders real member logins in both merchant and platform modes with secondary short ID and honest degradation", () => {
  const bindings = RAW_BINDINGS.map(normalizeRoleBindingItem);
  const roleById = new Map([
    ["role_catalog", { id: "role_catalog", code: "CATALOG", name: "商品运营专员" }],
    ["role_fulfill", { id: "role_fulfill", code: "FULFILLMENT", name: "订单履约专员" }],
  ]);
  const merchantNameById = new Map([["m_self_1", "易富路自营供应链中心"]]);
  const noop = () => {};

  // Merchant mode: multi-role employee shows login on both rows + disabled/deleted/orphan rows render honestly
  const merchantHtml = renderToStaticMarkup(React.createElement(RoleBindingsSection, {
    isLive: true,
    isPlatform: false,
    isAdmin: false,
    canManageRoles: true,
    liveUser: LIVE_MERCHANT_OWNER,
    bindings,
    roleById,
    merchantNameById,
    loadError: null,
    keyword: "",
    onKeywordChange: noop,
    onRefresh: noop,
    onManageUserStatus: noop,
    onToggleBinding: noop,
  }));
  // t11_staff_revoke appears twice (two roles for same employee)
  const revokeMatches = merchantHtml.match(/t11_staff_revoke/g) ?? [];
  assert.ok(revokeMatches.length >= 2, `expected multi-role employee login on both rows, got ${revokeMatches.length}`);
  assert.ok(merchantHtml.includes("t11_staff_disable"));
  assert.ok(merchantHtml.includes("账号已停用"));
  assert.ok(merchantHtml.includes("已注销账号"));
  assert.ok(merchantHtml.includes("缺失账号档案"));
  assert.ok(merchantHtml.includes("易富路自营供应链中心"));
  // Secondary short ID copy buttons remain present
  assert.ok(merchantHtml.includes("#102E1025") || merchantHtml.includes("102E1025"));

  // Keyword filter by login isolates the target member row cleanly
  const filteredHtml = renderToStaticMarkup(React.createElement(RoleBindingsSection, {
    isLive: true,
    isPlatform: false,
    isAdmin: false,
    canManageRoles: true,
    liveUser: LIVE_MERCHANT_OWNER,
    bindings,
    roleById,
    merchantNameById,
    loadError: null,
    keyword: "t11_staff_disable",
    onKeywordChange: noop,
    onRefresh: noop,
    onManageUserStatus: noop,
    onToggleBinding: noop,
  }));
  assert.ok(filteredHtml.includes("t11_staff_disable"));
  assert.ok(!filteredHtml.includes("t11_staff_revoke"));

  const unmatchedHtml = renderToStaticMarkup(React.createElement(RoleBindingsSection, {
    isLive: true,
    isPlatform: false,
    isAdmin: false,
    canManageRoles: true,
    liveUser: LIVE_MERCHANT_OWNER,
    bindings,
    roleById,
    merchantNameById,
    loadError: null,
    keyword: "nonexistent_staff_xyz",
    onKeywordChange: noop,
    onRefresh: noop,
    onManageUserStatus: noop,
    onToggleBinding: noop,
  }));
  assert.ok(unmatchedHtml.includes("未找到匹配"));

  // Platform mode: renders platform member logins, account control button, and quick-pick bar with real logins
  const platformBindings = [
    normalizeRoleBindingItem({
      id: "rb_p1", version: 0, ownerId: "usr_p_rev_112233", scopeType: "PLATFORM", scopeId: "",
      roleId: "role_rev", enabled: true, _ownerLogin: "platform_reviewer_01", _ownerStatus: "ACTIVE",
    }),
    normalizeRoleBindingItem({
      id: "rb_p2", version: 0, ownerId: "usr_p_dis_445566", scopeType: "PLATFORM", scopeId: "",
      roleId: "role_fin", enabled: true, _ownerLogin: "platform_finance_02", _ownerStatus: "DISABLED",
    }),
  ];
  const platformRoles = new Map([
    ["role_rev", { id: "role_rev", code: "REVIEWER", name: "审核员" }],
    ["role_fin", { id: "role_fin", code: "FINANCE", name: "财务员" }],
  ]);
  const platformHtml = renderToStaticMarkup(React.createElement(RoleBindingsSection, {
    isLive: true,
    isPlatform: true,
    isAdmin: true,
    canManageRoles: true,
    liveUser: LIVE_ADMIN,
    bindings: platformBindings,
    roleById: platformRoles,
    merchantNameById: new Map(),
    loadError: null,
    keyword: "",
    onKeywordChange: noop,
    onRefresh: noop,
    onManageUserStatus: noop,
    onToggleBinding: noop,
  }));
  assert.ok(platformHtml.includes("platform_reviewer_01"));
  assert.ok(platformHtml.includes("platform_finance_02"));
  assert.ok(platformHtml.includes("账号已停用"));
  assert.ok(platformHtml.includes("账号管控"));

  // Quick-pick bar renders real logins instead of opaque hashes
  const quickPickHtml = renderToStaticMarkup(React.createElement(AccountQuickPickBar, {
    accounts: buildQuickPickAccounts({ liveUser: LIVE_ADMIN, bindings: platformBindings, excludeSelf: true }),
    value: "usr_p_dis_445566",
    onSelect: noop,
    label: "快捷选择成员：",
  }));
  assert.ok(quickPickHtml.includes("platform_reviewer_01"));
  assert.ok(quickPickHtml.includes("platform_finance_02"));
  assert.ok(!quickPickHtml.includes("已授权成员 #"));

  // PermissionsPage smoke renders cleanly in both platform & merchant modes
  const merchantPageHtml = renderToStaticMarkup(React.createElement(PermissionsPage, {
    isPlatform: false,
    liveUser: { id: LIVE_MERCHANT_OWNER.id, login: LIVE_MERCHANT_OWNER.login, platformRoles: [], permissions: [], merchants: [] },
    merchantId: "m_self_1",
    merchants: [],
    access: {
      kind: "authenticated", scope: "merchant", userId: LIVE_MERCHANT_OWNER.id,
      permissions: ["merchant.staff.manage"], platformRoles: [], memberMerchantIds: ["m_self_1"],
    },
    onNotify: noop,
  }));
  assert.ok(merchantPageHtml.includes("已授权成员与角色绑定"));

  const platformPageHtml = renderToStaticMarkup(React.createElement(PermissionsPage, {
    isPlatform: true,
    liveUser: { id: LIVE_ADMIN.id, login: LIVE_ADMIN.login, platformRoles: ["ADMIN"], permissions: ["platform.role.manage"], merchants: [] },
    merchants: [],
    access: {
      kind: "authenticated", scope: "platform", userId: LIVE_ADMIN.id,
      permissions: ["platform.role.manage"], platformRoles: ["ADMIN"], memberMerchantIds: [],
    },
    onNotify: noop,
  }));
  assert.ok(platformPageHtml.includes("账号启用/停用"));
  assert.ok(platformPageHtml.includes("授予平台岗位"));
});

test("static regression guard: PermissionsPage uses enrich=true for roleBindings, has no opaque quick-pick fallback, and zero inline styles", () => {
  const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");
  const pageSrc = read("clients/admin-web/src/pages/management/PermissionsPage.tsx");
  const sectionSrc = read("clients/admin-web/src/components/RoleBindingsSection.tsx");
  assert.ok(
    pageSrc.includes('"roleBindings"') && pageSrc.includes("enrich: true"),
    "PermissionsPage must query roleBindings with enrich: true",
  );
  assert.ok(
    !pageSrc.includes("已授权成员 ${shortId"),
    "PermissionsPage must not fall back to opaque `已授权成员 #hash` quick-pick labels",
  );
  assert.ok(!pageSrc.includes("style={{"), "PermissionsPage must not use inline styles");
  assert.ok(!sectionSrc.includes("style={{"), "RoleBindingsSection must not use inline styles");
  for (const sub of [
    "RoleEditorDrawer.tsx",
    "PlatformRoleGrantModal.tsx",
    "RoleBindingModal.tsx",
    "UserStatusModal.tsx",
  ]) {
    const subSrc = read(`clients/admin-web/src/pages/management/permissions/${sub}`);
    assert.ok(!subSrc.includes("style={{"), `${sub} must not use inline styles`);
    assert.ok(!subSrc.includes("已授权成员 ${shortId"), `${sub} must not use opaque quick-pick labels`);
  }
});

import "./fe-permissions-modals.test.mjs";
