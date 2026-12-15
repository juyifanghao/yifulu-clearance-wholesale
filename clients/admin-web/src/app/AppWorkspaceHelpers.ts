import {
  backofficeWorkspacesForUser,
  defaultWorkspaceForUser,
} from "../domain/accessControl";
import { resolveSyncedHash } from "../domain/navigation";
import {
  isOrderAwaitingShipment,
  isOrderMerchantPendingShipment,
} from "../domain/orderModel";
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

export interface RouterLocationLike {
  readonly pathname: string;
  readonly search?: string;
  readonly hash?: string;
}

export interface WorkspaceRouteRedirectInput {
  readonly routeHash: string;
  readonly workspace: Workspace;
  readonly healthChecking: boolean;
  readonly sessionChecking: boolean;
  readonly pcStorefrontEnabled: boolean;
  readonly liveUser: LiveUser | null;
  readonly availableWorkspaces: readonly Workspace[];
}

/** 计算工作区对应的标准 URL Hash，并在发生变化时通过回调写入路由 */
export function syncHashForWorkspace(
  targetWorkspace: Workspace,
  currentHash: string,
  replaceHash: (nextHash: string) => void,
): string | null {
  const nextHash = resolveSyncedHash(targetWorkspace, currentHash);
  if (nextHash !== null) {
    replaceHash(nextHash);
  }
  return nextHash;
}

/** 将 React Router Location 还原为既有无前导斜杠 Hash（如 #platform/orders、#market） */
export function hashFromRouterLocation(location: RouterLocationLike): string {
  const trimmedPath = location.pathname.replace(/^\/+/, "");
  const search = location.search ?? "";
  const trailingHash = location.hash ?? "";
  if (!trimmedPath) {
    return search || trailingHash ? `#market${search}${trailingHash}` : "";
  }
  return `#${trimmedPath}${search}${trailingHash}`;
}

/** 将标准 Hash（如 #platform/orders、#market）转换为 HashRouter 内部路径 */
export function hashToRouterPath(targetHash: string): string {
  const withoutPound = targetHash.startsWith("#") ? targetHash.slice(1) : targetHash;
  const normalized = withoutPound.replace(/^\/+/, "");
  return normalized ? `/${normalized}` : "/market";
}

/** 生成工作台及模块对应的 HashRouter 目标路径 */
export function buildWorkspaceSectionPath(
  workspace: Workspace,
  section: PlatformSection = "dashboard",
): string {
  if (workspace === "buyer") return "/market";
  if (workspace === "supplier") return "/supplier";
  return section === "dashboard" ? `/${workspace}` : `/${workspace}/${section}`;
}

/** 将 HashRouter 默认写入的 #/foo URL 规范化为无斜杠 #foo，保持与既有商城及外链 100% 兼容 */
export function normalizeRouterHashUrl(
  url?: string | URL | null,
): string | URL | null | undefined {
  if (typeof url !== "string") return url;
  const slashHashIndex = url.indexOf("#/");
  if (slashHashIndex === -1) return url;
  const prefix = url.slice(0, slashHashIndex);
  const rest = url.slice(slashHashIndex + 2);
  return `${prefix}#${rest || "market"}`;
}

/**
 * 为 HashRouter 适配浏览器与单测宿主 Window：
 * 1. 保持既有 #market / #merchant / #platform / #supplier 无斜杠 URL 形态；
 * 2. 兼容单测最小 DOM 缺失 location.origin 与仅派发 hashchange 事件的场景。
 */
export function createHashRouterWindow(win: Window): Window {
  let fallbackState: unknown = null;
  const wrappedLocation = new Proxy(win.location, {
    get(target, prop) {
      if (prop === "origin") {
        return target.origin || "http://localhost";
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const wrappedHistory = new Proxy(win.history, {
    get(target, prop) {
      if (prop === "state") {
        return target.state ?? fallbackState;
      }
      if (prop === "pushState") {
        return (data: unknown, unused: string, url?: string | URL | null) => {
          fallbackState = data;
          target.pushState(data, unused, normalizeRouterHashUrl(url));
        };
      }
      if (prop === "replaceState") {
        return (data: unknown, unused: string, url?: string | URL | null) => {
          fallbackState = data;
          target.replaceState(data, unused, normalizeRouterHashUrl(url));
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return new Proxy(win, {
    get(target, prop) {
      if (prop === "location") return wrappedLocation;
      if (prop === "history") return wrappedHistory;
      if (prop === "addEventListener") {
        return (
          type: string,
          listener: EventListenerOrEventListenerObject,
          options?: boolean | AddEventListenerOptions,
        ) => {
          target.addEventListener(type, listener, options);
          if (type === "popstate") {
            target.addEventListener("hashchange", listener, options);
          }
        };
      }
      if (prop === "removeEventListener") {
        return (
          type: string,
          listener: EventListenerOrEventListenerObject,
          options?: boolean | EventListenerOptions,
        ) => {
          target.removeEventListener(type, listener, options);
          if (type === "popstate") {
            target.removeEventListener("hashchange", listener, options);
          }
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** 当在线模式关闭 PC 买家商城时，计算当前账号应回退的后台工作台 */
export function resolveBackofficeFallbackWorkspace(
  liveUser: LiveUser | null,
): Workspace {
  return liveUser
    ? (backofficeWorkspacesForUser(liveUser)[0] ?? "platform")
    : "platform";
}

/**
 * 顶层路由单点权威重定向投影：
 * 1. PC 商城关闭时将 #market/* 回退至当前账号首个可用后台；
 * 2. 已登录且具备后台角色的用户访问未授权后台 Hash 时回退至首个可用后台（保留纯买家入驻引导门禁）；
 * 3. 非标准根路径规范化至目标工作空间标准 Hash。
 */
export function resolveWorkspaceRouteRedirect({
  routeHash,
  workspace,
  healthChecking,
  sessionChecking,
  pcStorefrontEnabled,
  liveUser,
  availableWorkspaces,
}: WorkspaceRouteRedirectInput): string | null {
  if (workspace === "buyer") {
    if (healthChecking) return null;
    if (!pcStorefrontEnabled) {
      return buildWorkspaceSectionPath(
        resolveBackofficeFallbackWorkspace(liveUser),
        "dashboard",
      );
    }
    const syncedBuyerHash = resolveSyncedHash("buyer", routeHash);
    return syncedBuyerHash !== null ? hashToRouterPath(syncedBuyerHash) : null;
  }

  if (!healthChecking && !sessionChecking && liveUser) {
    const allowedBackoffice = backofficeWorkspacesForUser(liveUser);
    const needsOnboarding = allowedBackoffice.length === 0;
    if (
      !needsOnboarding &&
      (!availableWorkspaces.includes(workspace) ||
        !allowedBackoffice.includes(workspace))
    ) {
      const fallback = resolveBackofficeFallbackWorkspace(liveUser);
      if (fallback !== workspace) {
        return buildWorkspaceSectionPath(fallback, "dashboard");
      }
    }
  }

  const syncedHash = resolveSyncedHash(workspace, routeHash);
  return syncedHash !== null ? hashToRouterPath(syncedHash) : null;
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
  pcStorefrontEnabled,
  liveUser,
  availableWorkspaces,
}: {
  next: Workspace;
  pcStorefrontEnabled: boolean;
  liveUser: LiveUser | null;
  availableWorkspaces: readonly Workspace[];
}): WorkspaceSwitchDecision {
  if (next === "buyer") {
    if (!pcStorefrontEnabled) {
      return {
        action: "switch",
        workspace: resolveBackofficeFallbackWorkspace(liveUser),
        resetSection: false,
      };
    }
    return { action: "switch", workspace: "buyer", resetSection: false };
  }
  if (!liveUser) {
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
  isPlatform,
  liveUser,
  currentMerchant,
  shopInfo,
  roleNameByCode,
}: {
  isPlatform: boolean;
  liveUser: LiveUser | null;
  currentMerchant: LiveUser["merchants"][number] | undefined;
  shopInfo: ShopInfo | null;
  roleNameByCode?: ReadonlyMap<string, string>;
}): WorkspaceIdentitySummary {
  const merchantId = currentMerchant?.id ?? "m-001";
  const merchantName = shopInfo?.shopName || currentMerchant?.name || "未命名商家";
  const userName = liveUser?.login ?? "";
  const userRoleLabel = isPlatform
    ? formatPlatformRole(liveUser, roleNameByCode)
    : formatMerchantRole(currentMerchant, roleNameByCode);
  const memberMerchantIds = liveUser?.merchants.map((m) => m.id) ?? [];
  return {
    merchantId,
    merchantName,
    userName,
    userRoleLabel,
    memberMerchantIds,
  };
}

/** 计算待发货及待核定运费订单角标数（商家端优先采用服务端摘要字段，回退时同步排除纯代发与售后冻结单） */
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
      ? Number(dashboardSummary.pendingShipments) +
        Number(dashboardSummary.ordersByState?.AWAITING_FREIGHT_QUOTE ?? 0)
      : orderList.filter(
          (order) =>
            isOrderMerchantPendingShipment(order) ||
            order.state === "AWAITING_FREIGHT_QUOTE",
        ).length;
}
