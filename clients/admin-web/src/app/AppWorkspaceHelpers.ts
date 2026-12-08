import {
  backofficeWorkspacesForUser,
  defaultWorkspaceForUser,
} from "../domain/accessControl";
import { resolveSyncedHash } from "../domain/navigation";
import { isOrderAwaitingShipment } from "../domain/orderModel";
import {
  formatMerchantRole,
  formatPlatformRole,
} from "../hooks/useConsoleSession";
import type {
  DashboardSummary,
  LiveUser,
  Order,
  PlatformSection,
  SearchSeed,
  ShopInfo,
  Workspace,
} from "../types";

export interface WorkspaceSwitchDecision {
  readonly action: "switch" | "deny";
  readonly workspace?: Workspace;
  readonly resetSection?: boolean;
  readonly warningMessage?: string;
}

export interface WorkspaceIdentitySummary {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly userName: string;
  readonly userRoleLabel: string;
  readonly memberMerchantIds: string[];
}

/** 计算工作区对应的标准 URL Hash，并在发生变化时通过回调写入 history */
export function syncHashForWorkspace(
  targetWorkspace: Workspace,
  currentHash: string,
  isLive: boolean,
  replaceHash: (nextHash: string) => void,
): string | null {
  const nextHash = resolveSyncedHash(targetWorkspace, currentHash, isLive);
  if (nextHash !== null) {
    replaceHash(nextHash);
  }
  return nextHash;
}

/** 当在线模式关闭 PC 买家商城时，计算当前账号应回退的后台工作台 */
export function resolveBackofficeFallbackWorkspace(
  liveUser: LiveUser | null,
): Workspace {
  return liveUser
    ? (backofficeWorkspacesForUser(liveUser)[0] ?? "platform")
    : "platform";
}

/** 登录成功后依据当前工作台偏好、账号权限与 PC 商城开关决定落点工作台 */
export function resolvePostLoginWorkspace({
  user,
  currentWorkspace,
  pcStorefrontEnabled,
}: {
  user: LiveUser;
  currentWorkspace: Workspace;
  pcStorefrontEnabled: boolean;
}): Workspace {
  const allowedBackoffice = backofficeWorkspacesForUser(user);
  const candidateWs = allowedBackoffice.includes(currentWorkspace)
    ? currentWorkspace
    : defaultWorkspaceForUser(user);
  return !pcStorefrontEnabled && candidateWs === "buyer"
    ? (allowedBackoffice[0] ?? "platform")
    : candidateWs;
}

/** 工作台切换守卫：区分买家商城开关、未登录后台切换与已登录权限校验 */
export function resolveWorkspaceSwitchDecision({
  next,
  isLive,
  pcStorefrontEnabled,
  liveUser,
  availableWorkspaces,
}: {
  next: Workspace;
  isLive: boolean;
  pcStorefrontEnabled: boolean;
  liveUser: LiveUser | null;
  availableWorkspaces: readonly Workspace[];
}): WorkspaceSwitchDecision {
  if (next === "buyer") {
    if (isLive && !pcStorefrontEnabled) {
      return {
        action: "switch",
        workspace: resolveBackofficeFallbackWorkspace(liveUser),
        resetSection: false,
      };
    }
    return { action: "switch", workspace: "buyer", resetSection: false };
  }
  if (isLive && !liveUser) {
    return { action: "switch", workspace: next, resetSection: true };
  }
  if (!availableWorkspaces.includes(next)) {
    return {
      action: "deny",
      warningMessage: "当前账号没有该工作空间权限",
    };
  }
  return { action: "switch", workspace: next, resetSection: true };
}

/** 生成顶栏快捷搜索跳转种子对象 */
export function createQuickSearchSeed(
  section: PlatformSection,
  keyword: string,
  seq = Date.now(),
): SearchSeed {
  return { section, keyword, seq };
}

/** 汇总当前工作台壳层头部所需的商家名、操作员姓名与角色标签 */
export function resolveWorkspaceIdentity({
  isLive,
  isPlatform,
  liveUser,
  currentMerchant,
  shopInfo,
  demoMerchantName,
}: {
  isLive: boolean;
  isPlatform: boolean;
  liveUser: LiveUser | null;
  currentMerchant: LiveUser["merchants"][number] | undefined;
  shopInfo: ShopInfo | null;
  demoMerchantName: string;
}): WorkspaceIdentitySummary {
  const merchantId = currentMerchant?.id ?? "m-001";
  const merchantName = isLive
    ? shopInfo?.shopName || currentMerchant?.name || "未命名商家"
    : demoMerchantName;
  const userName = isLive
    ? (liveUser?.login ?? "")
    : isPlatform
      ? "平台演示员"
      : "商家演示员";
  const userRoleLabel = isLive
    ? isPlatform
      ? formatPlatformRole(liveUser)
      : formatMerchantRole(currentMerchant)
    : isPlatform
      ? "演示管理员"
      : "演示负责人";
  const memberMerchantIds = liveUser?.merchants.map((m) => m.id) ?? [];
  return {
    merchantId,
    merchantName,
    userName,
    userRoleLabel,
    memberMerchantIds,
  };
}

/** 计算待发货订单角标数（商家端优先采用服务端摘要字段） */
export function resolvePendingOrderCount({
  isPlatform,
  orderList,
  dashboardSummary,
}: {
  isPlatform: boolean;
  orderList: readonly Order[];
  dashboardSummary: DashboardSummary | null;
}): number {
  return isPlatform
    ? orderList.filter(isOrderAwaitingShipment).length
    : dashboardSummary?.pendingShipments != null
      ? Number(dashboardSummary.pendingShipments)
      : orderList.filter(isOrderAwaitingShipment).length;
}
