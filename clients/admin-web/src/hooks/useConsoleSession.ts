import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { backofficeWorkspacesForUser, workspacesForUser } from "../domain/accessControl";
import { pickPreferredMerchant } from "../domain/merchantEntry";
import { api } from "../services/api";
import {
  SESSION_CLEARED_EVENT,
  SESSION_EXPIRED_EVENT,
  resolveSessionClearedReason,
  type SessionClearedReason,
} from "../services/sessionGuard";
import type { LiveUser, Workspace } from "../types";

const platformRoleNameMap: Record<string, string> = {
  ADMIN: "平台管理员",
  REVIEWER: "准入与商品审核员",
  FINANCE: "财务核验员",
  SUPPORT: "售后与客服专员",
};

const merchantRoleNameMap: Record<string, string> = {
  CATALOG: "商品与报价专员",
  FULFILLMENT: "仓储履约专员",
  AFTERSALES: "售后服务专员",
};

const CHINESE_CHAR_RE = /[\u4e00-\u9fff]/;

function inferMerchantCustomRoleLabel(permissions?: readonly string[]): string {
  if (!permissions?.length) return "自定义岗位成员";
  const domains = new Set<string>();
  const actionsByDomain = new Map<string, Set<string>>();
  for (const perm of permissions) {
    const [, domain, action] = perm.split(".");
    if (!domain) continue;
    domains.add(domain);
    const set = actionsByDomain.get(domain) ?? new Set<string>();
    if (action) set.add(action);
    actionsByDomain.set(domain, set);
  }
  if (domains.size === 1) {
    const [only] = domains;
    const actions = actionsByDomain.get(only) ?? new Set<string>();
    if (only === "pickup") return "自提核销专员";
    if (only === "inventory") {
      return actions.has("adjust") ? "库存管理专员" : "库存查看专员";
    }
    if (only === "order") {
      return actions.has("ship") ? "订单发货专员" : "订单查看专员";
    }
    if (only === "quote") {
      return actions.has("reply") ? "询盘报价专员" : "询盘查看专员";
    }
    if (only === "aftersales" || only === "refund") return "售后服务专员";
    if (only === "wholesale" || only === "clearance") return "商品运营专员";
    if (only === "shop") return "店铺维护专员";
    if (only === "staff") return "成员权限管理员";
  }
  if (
    domains.size === 2 &&
    domains.has("order") &&
    domains.has("pickup")
  ) {
    return "订单履约专员";
  }
  if (
    domains.size === 2 &&
    domains.has("aftersales") &&
    domains.has("refund")
  ) {
    return "售后服务专员";
  }
  if (
    domains.size === 2 &&
    domains.has("wholesale") &&
    domains.has("clearance")
  ) {
    return "商品运营专员";
  }
  if (domains.has("staff")) return "店铺运营管理";
  return "自定义岗位成员";
}

function inferPlatformCustomRoleLabel(permissions?: readonly string[]): string {
  if (!permissions?.length) return "平台自定义岗位";
  const domains = new Set<string>();
  for (const perm of permissions) {
    const [, domain] = perm.split(".");
    if (domain) domains.add(domain);
  }
  if (domains.size === 1) {
    const [only] = domains;
    if (only === "merchant") return "商家审核专员";
    if (only === "clearance" || only === "wholesale" || only === "catalog") {
      return "商品审核专员";
    }
    if (only === "order") return "订单监管专员";
    if (only === "aftersales") return "售后裁决专员";
    if (only === "payment" || only === "reconciliation") return "财务核验专员";
    if (only === "role") return "权限管理员";
    if (only === "audit") return "审计查看员";
  }
  return "平台自定义岗位";
}

export const formatPlatformRole = (
  user: LiveUser | null,
  roleNameByCode?: ReadonlyMap<string, string>,
): string => {
  if (!user) return "平台岗位";
  if (!user.platformRoles?.length) return "平台自定义岗位";
  const fallback = inferPlatformCustomRoleLabel(user.permissions);
  const labels = user.platformRoles.map((code) => {
    const customName = roleNameByCode?.get(code)?.trim();
    if (customName) return customName;
    if (platformRoleNameMap[code]) return platformRoleNameMap[code];
    if (CHINESE_CHAR_RE.test(code)) return code;
    return fallback;
  });
  return Array.from(new Set(labels)).join(" / ");
};

export const formatMerchantRole = (
  merchant: LiveUser["merchants"][number] | undefined,
  roleNameByCode?: ReadonlyMap<string, string>,
): string => {
  if (!merchant) return "商家成员";
  if (merchant.owner) return "企业主账号";
  if (!merchant.roles?.length) return "商家成员";
  const fallback = inferMerchantCustomRoleLabel(merchant.permissions);
  const labels = merchant.roles.map((code) => {
    const customName = roleNameByCode?.get(code)?.trim();
    if (customName) return customName;
    if (merchantRoleNameMap[code]) return merchantRoleNameMap[code];
    if (CHINESE_CHAR_RE.test(code)) return code;
    return fallback;
  });
  return Array.from(new Set(labels)).join(" / ");
};

export function computeAvailableWorkspaces(
  pcStorefrontEnabled: boolean,
  user: LiveUser | null | undefined,
): Workspace[] {
  if (pcStorefrontEnabled) {
    return user ? workspacesForUser(user) : ["buyer"];
  }
  return user ? backofficeWorkspacesForUser(user) : [];
}

export function useConsoleSession(pcStorefrontEnabled: boolean) {
  const [liveUser, setLiveUser] = useState<LiveUser | null>(null);
  const [selectedMerchantId, setSelectedMerchantId] = useState<string>("");
  const [sessionChecking, setSessionChecking] = useState(() =>
    Boolean(api.hasSession()),
  );

  const currentMerchant = useMemo(() => {
    if (!liveUser?.merchants?.length) return undefined;
    return (
      liveUser.merchants.find((m) => m.id === selectedMerchantId) ??
      pickPreferredMerchant(liveUser.merchants)
    );
  }, [liveUser, selectedMerchantId]);

  useEffect(() => {
    if (!liveUser?.merchants?.length) {
      if (selectedMerchantId) setSelectedMerchantId("");
      return;
    }
    if (!liveUser.merchants.some((m) => m.id === selectedMerchantId)) {
      setSelectedMerchantId(pickPreferredMerchant(liveUser.merchants)?.id ?? "");
    }
  }, [liveUser, selectedMerchantId]);

  const restoreEpoch = useRef(0);
  useEffect(() => {
    if (!api.hasSession()) {
      setSessionChecking(false);
      return;
    }
    const epoch = restoreEpoch.current;
    setSessionChecking(true);
    api
      .me()
      .then((user) => {
        if (epoch !== restoreEpoch.current) return;
        setLiveUser(user);
      })
      .catch(() => {
        if (epoch === restoreEpoch.current) {
          api.clearSession();
          setLiveUser(null);
        }
      })
      .finally(() => {
        if (epoch === restoreEpoch.current) setSessionChecking(false);
      });
    return () => {
      restoreEpoch.current += 1;
    };
  }, []);

  const availableWorkspaces: Workspace[] = useMemo(
    () => computeAvailableWorkspaces(pcStorefrontEnabled, liveUser),
    [liveUser, pcStorefrontEnabled],
  );

  const resetSession = useCallback(() => {
    restoreEpoch.current += 1;
    setSessionChecking(false);
    setLiveUser(null);
    setSelectedMerchantId("");
  }, []);

  const logout = useCallback((onLoggedOut: () => void) => {
    const request = api.logout();
    resetSession();
    onLoggedOut();
    return request;
  }, [resetSession]);

  return { resetSession, availableWorkspaces, logout, liveUser, setLiveUser, sessionChecking, currentMerchant, selectedMerchantId, setSelectedMerchantId };
}

export function useConsoleSessionExpiry(
  resetSession: () => void,
  onSessionExpired: (reason: SessionClearedReason) => void,
) {
  const handleSessionEnded = useEffectEvent((reason: SessionClearedReason) => {
    resetSession();
    onSessionExpired(reason);
  });

  useEffect(() => {
    const expired = (event: Event) =>
      handleSessionEnded(resolveSessionClearedReason(event, "expired"));
    const cleared = (event: Event) =>
      handleSessionEnded(resolveSessionClearedReason(event, "account_deleted"));
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    window.addEventListener(SESSION_CLEARED_EVENT, cleared);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
      window.removeEventListener(SESSION_CLEARED_EVENT, cleared);
    };
  }, []);
}
