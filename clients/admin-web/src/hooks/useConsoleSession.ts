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

export const formatPlatformRole = (user: LiveUser | null): string => {
  if (!user) return "平台岗位";
  if (!user.platformRoles?.length) return "平台自定义角色";
  return user.platformRoles
    .map((code) => platformRoleNameMap[code] ?? code)
    .join(" / ");
};

export const formatMerchantRole = (
  merchant: LiveUser["merchants"][number] | undefined,
): string => {
  if (!merchant) return "商家成员";
  if (merchant.owner) return "企业主账号";
  if (!merchant.roles?.length) return "商家成员";
  return merchant.roles
    .map((code) => merchantRoleNameMap[code] ?? code)
    .join(" / ");
};

export function computeAvailableWorkspaces(
  isLive: boolean,
  pcStorefrontEnabled: boolean,
  user: LiveUser | null | undefined,
): Workspace[] {
  if (!isLive) return ["platform", "merchant", "buyer"];
  if (pcStorefrontEnabled) {
    return user ? workspacesForUser(user) : ["buyer"];
  }
  return user ? backofficeWorkspacesForUser(user) : [];
}

export function useConsoleSession(pcStorefrontEnabled: boolean) {
  const [liveUser, setLiveUser] = useState<LiveUser | null>(null);
  const [selectedMerchantId, setSelectedMerchantId] = useState<string>("");
  const [sessionChecking, setSessionChecking] = useState(() =>
    Boolean(api.isLive() && api.hasSession()),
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
    if (!api.isLive()) {
      setSessionChecking(false);
      return;
    }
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
    () => computeAvailableWorkspaces(api.isLive(), pcStorefrontEnabled, liveUser),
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
