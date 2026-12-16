import type { Workspace, PlatformSection, LiveUser } from "../types";

function permissionGroups<const Code extends string>(groups: { title: string; codes: Code[] }[]) {
  return Object.freeze(groups.map(({ title, codes }) => Object.freeze({ title, codes: Object.freeze(codes) })));
}

export const PLATFORM_PERM_GROUPS = permissionGroups([
  {
    title: "商家与商品审核",
    codes: [
      "platform.merchant.review",
      "platform.clearance.review",
      "platform.wholesale.review",
      "platform.catalog.manage",
    ],
  },
  {
    title: "订单与售后仲裁",
    codes: ["platform.order.read", "platform.aftersales.decide"],
  },
  {
    title: "财务核验与对账",
    codes: ["platform.payment.verify", "platform.reconciliation.read"],
  },
  {
    title: "系统与权限",
    codes: ["platform.role.manage", "platform.audit.read"],
  },
]);

export const MERCHANT_PERM_GROUPS = permissionGroups([
  {
    title: "商品与清仓发布",
    codes: [
      "merchant.clearance.create",
      "merchant.clearance.edit",
      "merchant.wholesale.create",
      "merchant.wholesale.edit",
    ],
  },
  {
    title: "库存与询盘报价",
    codes: [
      "merchant.inventory.read",
      "merchant.inventory.adjust",
      "merchant.quote.read",
      "merchant.quote.reply",
    ],
  },
  {
    title: "订单发货与核销",
    codes: [
      "merchant.order.read",
      "merchant.order.ship",
      "merchant.pickup.verify",
    ],
  },
  {
    title: "售后与店铺管理",
    codes: [
      "merchant.aftersales.read",
      "merchant.aftersales.review",
      "merchant.refund.request",
      "merchant.staff.manage",
      "merchant.shop.edit",
    ],
  },
]);

export const PLATFORM_PERMISSION_CODES = Object.freeze(PLATFORM_PERM_GROUPS.flatMap(group => group.codes));
export const MERCHANT_PERMISSION_CODES = Object.freeze(MERCHANT_PERM_GROUPS.flatMap(group => group.codes));
export type PlatformPermissionCode = typeof PLATFORM_PERMISSION_CODES[number];
export type MerchantPermissionCode = typeof MERCHANT_PERMISSION_CODES[number];
export type PermissionCode = PlatformPermissionCode | MerchantPermissionCode;

export const PERMISSION_LABELS: Readonly<Record<string, string>> = Object.freeze(Object.assign(Object.create(null), {
  "platform.merchant.review": "商家审核与管理",
  "platform.clearance.review": "清仓商品上架审核",
  "platform.wholesale.review": "批发商品上架审核",
  "platform.catalog.manage": "全平台类目与商品管理",
  "platform.order.read": "全平台订单查阅",
  "platform.aftersales.decide": "售后争议平台裁决",
  "platform.payment.verify": "收款核验、退款与开票",
  "platform.reconciliation.read": "渠道账单核对",
  "platform.role.manage": "平台岗位与权限分配",
  "platform.audit.read": "平台操作日志查阅",
  "merchant.clearance.create": "发布清仓批次",
  "merchant.clearance.edit": "编辑与下架清仓批次",
  "merchant.wholesale.create": "发布批发商品",
  "merchant.wholesale.edit": "编辑报价与上下架",
  "merchant.inventory.read": "库存明细查看",
  "merchant.inventory.adjust": "库存盘点增减",
  "merchant.quote.read": "客户询价查看",
  "merchant.quote.reply": "客户询价报价回复",
  "merchant.order.read": "交易订单查看",
  "merchant.order.ship": "订单发货与备货",
  "merchant.pickup.verify": "门店自提码核销",
  "merchant.aftersales.read": "售后工单查看",
  "merchant.aftersales.review": "售后初审与退货验货",
  "merchant.refund.request": "发起售后退款单",
  "merchant.staff.manage": "员工权限与代发商管理",
  "merchant.shop.edit": "店铺资料与门店维护",
} satisfies Record<PermissionCode, string>));

export function getPermissionLabel(code: string): string {
  return PERMISSION_LABELS[code] ?? code;
}

export type AccessScope = "platform" | "merchant";
export type AccessContext =
  | { readonly kind: "loading" }
  | { readonly kind: "anonymous" }
  | {
      readonly kind: "authenticated";
      readonly scope: "platform";
      readonly userId: string;
      readonly platformRoles: readonly string[];
      readonly permissions: readonly string[];
      readonly memberMerchantIds: readonly string[];
    }
  | {
      readonly kind: "authenticated";
      readonly scope: "merchant";
      readonly userId: string;
      readonly merchantId: string;
      readonly merchantState?: string;
      readonly isMerchantOwner: boolean;
      readonly merchantRoles: readonly string[];
      readonly permissions: readonly string[];
    };

export const LOADING_ACCESS = Object.freeze({ kind: "loading" } as const);
export const ANONYMOUS_ACCESS = Object.freeze({ kind: "anonymous" } as const);
type User = LiveUser | null | undefined;

export function resolveAccessContext({ sessionChecking, workspace, liveUser, currentMerchant }: {
  sessionChecking?: boolean; workspace: Workspace; liveUser: User;
  currentMerchant?: LiveUser["merchants"][number] | null;
}): AccessContext {
  if (sessionChecking) return LOADING_ACCESS;
  if (!liveUser) return ANONYMOUS_ACCESS;
  if (workspace === "platform") {
    if (!hasPlatformWorkspace(liveUser)) return ANONYMOUS_ACCESS;
    return {
      kind: "authenticated", scope: workspace, userId: liveUser.id,
      platformRoles: Object.freeze([...(liveUser.platformRoles ?? [])]),
      permissions: Object.freeze([...(liveUser.permissions ?? [])]),
      memberMerchantIds: Object.freeze((liveUser.merchants ?? []).map(m => m.id)),
    };
  }
  if (workspace !== "merchant" || !currentMerchant?.id) return ANONYMOUS_ACCESS;
  const matched = liveUser.merchants?.find(m => m?.id === currentMerchant.id);
  if (!matched) return ANONYMOUS_ACCESS;
  return {
    kind: "authenticated", scope: workspace, userId: liveUser.id,
    merchantId: matched.id, merchantState: matched.state, isMerchantOwner: Boolean(matched.owner),
    merchantRoles: Object.freeze([...(matched.roles ?? [])]),
    permissions: Object.freeze([...(matched.permissions ?? [])]),
  };
}

export const hasPlatformWorkspace = (user: User) =>
  Boolean(user && ((user.platformRoles?.length ?? 0) > 0 || (user.permissions?.length ?? 0) > 0));
export const hasMerchantWorkspace = (user: User) => Boolean(user?.merchants?.length);
export const hasSupplierWorkspace = (user: User) => Boolean(user?.suppliers?.length);

export function backofficeWorkspacesForUser(user: User): Workspace[] {
  const result: Workspace[] = [];
  if (hasPlatformWorkspace(user)) result.push("platform");
  if (hasMerchantWorkspace(user)) result.push("merchant");
  if (hasSupplierWorkspace(user)) result.push("supplier");
  return result;
}
export const workspacesForUser = (user: User): Workspace[] => [...backofficeWorkspacesForUser(user), "buyer"];
export const defaultWorkspaceForUser = (user: User): Workspace => backofficeWorkspacesForUser(user)[0] ?? "buyer";

type SectionPermissions = Readonly<Partial<Record<PlatformSection, readonly PermissionCode[]>>>;
function freezeSections(sections: SectionPermissions): SectionPermissions {
  for (const permissions of Object.values(sections)) Object.freeze(permissions);
  return Object.freeze(Object.assign(Object.create(null), sections));
}

export const SECTION_PERMISSIONS: Readonly<Record<AccessScope, SectionPermissions>> = Object.freeze({
  platform: freezeSections({
    merchants: ["platform.merchant.review"],
    clearance: ["platform.clearance.review", "platform.catalog.manage"],
    wholesale: ["platform.wholesale.review", "platform.catalog.manage"],
    products: [
      "platform.catalog.manage",
      "platform.clearance.review",
      "platform.wholesale.review",
    ],
    orders: ["platform.order.read", "platform.aftersales.decide"],
    aftersales: ["platform.aftersales.decide", "platform.payment.verify"],
    finance: ["platform.payment.verify", "platform.reconciliation.read"],
    permissions: ["platform.role.manage"],
  }),
  merchant: freezeSections({
    products: [
      "merchant.wholesale.create",
      "merchant.wholesale.edit",
      "merchant.clearance.create",
      "merchant.clearance.edit",
      "merchant.inventory.read",
    ],
    clearance: [
      "merchant.clearance.create",
      "merchant.clearance.edit",
      "merchant.inventory.read",
    ],
    wholesale: [
      "merchant.wholesale.create",
      "merchant.wholesale.edit",
      "merchant.inventory.read",
    ],
    inventory: ["merchant.inventory.read", "merchant.inventory.adjust"],
    suppliers: [
      "merchant.staff.manage",
      "merchant.order.read",
      "merchant.order.ship",
      "merchant.wholesale.create",
      "merchant.wholesale.edit",
    ],
    quotes: [
      "merchant.quote.read",
      "merchant.quote.reply",
      "merchant.clearance.edit",
    ],
    orders: [
      "merchant.order.read",
      "merchant.order.ship",
      "merchant.pickup.verify",
    ],
    aftersales: [
      "merchant.aftersales.read",
      "merchant.aftersales.review",
      "merchant.refund.request",
    ],
    permissions: ["merchant.staff.manage"],
  }),
});

type MaybeAccess = AccessContext | null | undefined;
function hasScope(access: MaybeAccess): access is Extract<AccessContext, { scope: AccessScope }> {
  return access?.kind === "authenticated";
}

export function hasPermission(access: MaybeAccess, permission: PermissionCode): boolean {
  if (!hasScope(access) || !PERMISSION_LABELS[permission] || !permission.startsWith(access.scope + ".")) return false;
  return (access.scope === "merchant" && access.isMerchantOwner) || access.permissions.includes(permission);
}

export function hasAnyPermission(access: MaybeAccess, permissions: readonly PermissionCode[]): boolean {
  return permissions.some(permission => hasPermission(access, permission));
}

export function canSeeSection(workspace: AccessScope, section: PlatformSection, access: MaybeAccess): boolean {
  if (!hasScope(access) || access.scope !== workspace) return false;
  if (
    access.scope === "platform" &&
    access.platformRoles.length === 0 &&
    access.permissions.length === 0
  ) {
    return false;
  }
  if (section === "dashboard" || section === "settings") return true;
  const required = SECTION_PERMISSIONS[workspace][section];
  return Array.isArray(required) && hasAnyPermission(access, required);
}

export function isPlatformAdmin(access: MaybeAccess): boolean {
  return hasScope(access) && access.scope === "platform" && access.platformRoles.includes("ADMIN");
}

type Resource = "merchants" | "products" | "inventory" | "orders" | "quotes" | "appointments" | "afterSales" | "dashboard";
export function canReadWorkspaceResource(access: MaybeAccess, resource: Resource): boolean {
  if (!hasScope(access)) return false;
  switch (resource) {
    case "merchants": return hasPermission(access, "platform.merchant.review");
    case "inventory": return access.scope === "platform" ? isPlatformAdmin(access) : canSeeSection("merchant", resource, access);
    case "products":
    case "orders": return canSeeSection(access.scope, resource, access);
    case "quotes":
      return access.scope === "merchant" && hasAnyPermission(access, ["merchant.quote.read", "merchant.quote.reply"]);
    case "appointments":
      return access.scope === "merchant" && hasAnyPermission(access, ["merchant.quote.read", "merchant.quote.reply", "merchant.clearance.edit"]);
    case "afterSales": return canSeeSection(access.scope, "aftersales", access);
    case "dashboard": return (access.scope === "merchant" && access.isMerchantOwner) || access.permissions.length > 0;
    default: return false;
  }
}

const sortedUnique = (values: readonly string[]) => [...new Set(values)].sort();
export function getAccessEpochKey(access: AccessContext): string {
  if (!hasScope(access)) return access.kind;
  return JSON.stringify([access.kind, access.scope, access.userId, sortedUnique(access.permissions),
    ...(access.scope === "platform"
      ? [sortedUnique(access.platformRoles), sortedUnique(access.memberMerchantIds)]
      : [access.merchantId, access.isMerchantOwner, sortedUnique(access.merchantRoles), access.merchantState]),
  ]);
}

export interface MerchantActionPolicy {
  readonly effectiveState: string | undefined;
  readonly isMerchantActive: boolean;
  readonly canCreateWholesale: boolean;
  readonly canEditWholesale: boolean;
  /** 允许暂停营业（SUSPENDED）商家主动下架在售批发商品以收敛风险敞口，仅禁发品/编辑/重提。 */
  readonly canSuspendWholesale: boolean;
  readonly canCreateClearance: boolean;
  readonly canEditClearance: boolean;
  /** 允许暂停营业（SUSPENDED）商家主动下架在售清仓批次以收敛风险敞口，仅禁发品/编辑/重提。 */
  readonly canSuspendClearance: boolean;
  readonly canAdjustInventory: boolean;
  readonly canManageSuppliers: boolean;
  /** 允许暂停营业（SUSPENDED）商家吊销泄露的打单密钥或移除已绑定操作员止损，仅禁新增/编辑/轮换/新增绑定。 */
  readonly canRevokeSupplierAccess: boolean;
  readonly canReplyQuotes: boolean;
  readonly canReplyAppointments: boolean;
}

/**
 * 商家后台统一的「RBAC 权限 × 店铺经营状态」能力策略投影：
 * - 商业供给扩张型操作（发布、编辑、重提、库存调整、供应商建档/轮换/新增绑定、对外报价与看货确认）严格要求 `isMerchantActive`；
 * - 防御性风险收敛操作（`listing.suspend` 主动下架、供应商密钥吊销与操作员移除止损）在 `SUSPENDED` 态仍允许具备对应权限的商家执行，保持与后端对称。
 */
export function resolveMerchantActionPolicy(
  access: MaybeAccess,
  merchantStateOverride?: string | null,
): MerchantActionPolicy {
  const effectiveState =
    merchantStateOverride ??
    (hasScope(access) && access.scope === "merchant"
      ? access.merchantState
      : undefined);
  const isMerchantActive = !effectiveState || effectiveState === "ACTIVE";
  const hasWholesaleEdit = hasPermission(access, "merchant.wholesale.edit");
  const hasClearanceEdit = hasPermission(access, "merchant.clearance.edit");
  const hasStaffManage = hasPermission(access, "merchant.staff.manage");

  return {
    effectiveState,
    isMerchantActive,
    canCreateWholesale:
      hasPermission(access, "merchant.wholesale.create") && isMerchantActive,
    canEditWholesale: hasWholesaleEdit && isMerchantActive,
    canSuspendWholesale: hasWholesaleEdit,
    canCreateClearance:
      hasPermission(access, "merchant.clearance.create") && isMerchantActive,
    canEditClearance: hasClearanceEdit && isMerchantActive,
    canSuspendClearance: hasClearanceEdit,
    canAdjustInventory:
      hasPermission(access, "merchant.inventory.adjust") && isMerchantActive,
    canManageSuppliers: hasStaffManage && isMerchantActive,
    canRevokeSupplierAccess: hasStaffManage,
    canReplyQuotes:
      hasPermission(access, "merchant.quote.reply") && isMerchantActive,
    canReplyAppointments: hasClearanceEdit && isMerchantActive,
  };
}
