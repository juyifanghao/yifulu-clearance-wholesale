import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, useLocation, useNavigate } from "react-router-dom";
import {
  buildWorkspaceSectionPath,
  createHashRouterWindow,
  hashFromRouterLocation,
  hashToRouterPath,
  resolveBackofficeFallbackWorkspace,
  resolvePostLoginWorkspace,
  resolveWorkspaceSwitchDecision,
} from "./app/AppWorkspaceHelpers";
import { useRuntimeHealth } from "./app/useRuntimeHealth";
import { backofficeWorkspacesForUser } from "./domain/accessControl";
import { pickPreferredMerchant } from "./domain/merchantEntry";
import { resolveSyncedHash, sectionFromHash, workspaceFromHash } from "./domain/navigation";
import {
  createAppQueryClient,
  registerAppQueryClient,
  useAppQueryClient,
} from "./hooks/useAppQueryClient";
import {
  computeAvailableWorkspaces,
  useConsoleSession,
  useConsoleSessionExpiry,
} from "./hooks/useConsoleSession";
import { useConsoleToasts } from "./hooks/useConsoleToasts";
import { queryKeys } from "./queries/queryKeys";
import { shouldNotifySessionExpired } from "./services/sessionGuard";
import type { LiveUser, PlatformSection, Workspace } from "./types";

const StorefrontHost = lazy(() =>
  import("./app/StorefrontHost").then((m) => ({ default: m.StorefrontHost })),
);
const ConsoleHost = lazy(() =>
  import("./app/ConsoleHost").then((m) => ({ default: m.ConsoleHost })),
);

function TopLevelBootFallback() {
  return (
    <div className="live-loading flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas-console text-console text-ink-muted">
      <div className="loading-spinner h-7 w-7 animate-spin rounded-full border-2 border-line border-t-brand-merchant" />
      <span>加载中…</span>
    </div>
  );
}

function DualHostRouterDispatcher() {
  const queryClient = useAppQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const routeHash = hashFromRouterLocation(location);
  const workspace = workspaceFromHash(routeHash);
  const section: PlatformSection = sectionFromHash(routeHash) ?? "dashboard";

  const [pcStorefrontEnabled, setPcStorefrontEnabled] = useState<boolean>(false);
  const { healthChecking, allowedSellerTypes, enabledScenes } =
    useRuntimeHealth(setPcStorefrontEnabled);
  const { toastMessages, notify } = useConsoleToasts();
  const {
    liveUser,
    setLiveUser,
    currentMerchant,
    setSelectedMerchantId,
    sessionChecking,
    availableWorkspaces,
    logout,
    resetSession,
  } = useConsoleSession(pcStorefrontEnabled);

  const resetBackofficeQueryCache = useCallback(() => {
    void queryClient.cancelQueries({ queryKey: queryKeys.platform.all() });
    void queryClient.cancelQueries({ queryKey: queryKeys.merchant.all() });
    void queryClient.cancelQueries({ queryKey: queryKeys.supplier.all() });
    queryClient.removeQueries({ queryKey: queryKeys.platform.all() });
    queryClient.removeQueries({ queryKey: queryKeys.merchant.all() });
    queryClient.removeQueries({ queryKey: queryKeys.supplier.all() });
  }, [queryClient]);

  const syncWorkspaceRoute = useCallback(
    (targetWorkspace: Workspace, resetSection = false) => {
      if (resetSection && targetWorkspace !== "buyer") {
        navigate(buildWorkspaceSectionPath(targetWorkspace, "dashboard"), {
          replace: true,
        });
        return;
      }
      const currentActualHash =
        typeof window !== "undefined" && window.location.hash
          ? window.location.hash
          : routeHash;
      const nextHash = resolveSyncedHash(targetWorkspace, currentActualHash);
      if (nextHash !== null) {
        navigate(hashToRouterPath(nextHash), { replace: true });
      }
    },
    [navigate, routeHash],
  );

  const handleSectionChange = useCallback(
    (nextSection: PlatformSection) => {
      navigate(buildWorkspaceSectionPath(workspace, nextSection), {
        replace: true,
      });
    },
    [navigate, workspace],
  );

  useEffect(() => {
    if (healthChecking && workspace === "buyer") return;
    if (!pcStorefrontEnabled && workspace === "buyer") {
      const fallback = resolveBackofficeFallbackWorkspace(liveUser);
      syncWorkspaceRoute(fallback, true);
      return;
    }
    syncWorkspaceRoute(workspace, false);
  }, [
    workspace,
    pcStorefrontEnabled,
    healthChecking,
    liveUser,
    syncWorkspaceRoute,
  ]);

  const onRedirect = useCallback(
    (next: Workspace) => {
      syncWorkspaceRoute(next, true);
    },
    [syncWorkspaceRoute],
  );

  useConsoleSessionExpiry(resetSession, (reason) => {
    resetBackofficeQueryCache();
    if (workspace !== "buyer" && section !== "dashboard") {
      syncWorkspaceRoute(workspace, true);
    }
    if (reason === "account_disabled") {
      notify("当前账号已被停用，请联系平台管理员", "warning");
    } else if (shouldNotifySessionExpired(reason)) {
      notify("登录会话已过期，请重新登录", "warning");
    }
  });

  const changeWorkspace = useCallback(
    (next: Workspace, userOverride?: LiveUser | null) => {
      const effectiveUser =
        userOverride !== undefined ? userOverride : liveUser;
      const effectiveWorkspaces =
        userOverride !== undefined
          ? computeAvailableWorkspaces(pcStorefrontEnabled, effectiveUser)
          : availableWorkspaces;
      const decision = resolveWorkspaceSwitchDecision({
        next,
        pcStorefrontEnabled,
        liveUser: effectiveUser,
        availableWorkspaces: effectiveWorkspaces,
      });
      if (decision.action === "deny") {
        if (decision.warningMessage) notify(decision.warningMessage, "warning");
        return;
      }
      if (userOverride !== undefined && next === "merchant") {
        const preferredMerchant = pickPreferredMerchant(
          userOverride?.merchants,
        );
        if (preferredMerchant) setSelectedMerchantId(preferredMerchant.id);
      }
      if (decision.workspace) {
        syncWorkspaceRoute(decision.workspace, Boolean(decision.resetSection));
      }
    },
    [
      availableWorkspaces,
      liveUser,
      notify,
      pcStorefrontEnabled,
      setSelectedMerchantId,
      syncWorkspaceRoute,
    ],
  );

  const handleSelectMerchant = useCallback(
    (nextMerchantId: string) => {
      if (!nextMerchantId || nextMerchantId === currentMerchant?.id) return;
      resetBackofficeQueryCache();
      setSelectedMerchantId(nextMerchantId);
    },
    [currentMerchant?.id, resetBackofficeQueryCache, setSelectedMerchantId],
  );

  const handleMerchantResubmitted = useCallback(
    (updatedUser: LiveUser) => {
      resetBackofficeQueryCache();
      setLiveUser(updatedUser);
    },
    [resetBackofficeQueryCache, setLiveUser],
  );

  const handleLogout = useCallback(() => {
    resetBackofficeQueryCache();
    return logout(() => {
      resetBackofficeQueryCache();
      onRedirect(!pcStorefrontEnabled ? "platform" : "buyer");
      notify("已安全退出登录", "info");
    });
  }, [
    logout,
    notify,
    onRedirect,
    pcStorefrontEnabled,
    resetBackofficeQueryCache,
  ]);

  const handleLoggedIn = useCallback(
    (user: LiveUser, registered?: boolean) => {
      resetBackofficeQueryCache();
      setLiveUser(user);
      setSelectedMerchantId(pickPreferredMerchant(user.merchants)?.id ?? "");
      const nextWs = resolvePostLoginWorkspace({
        user,
        currentWorkspace: workspace,
        pcStorefrontEnabled,
      });
      syncWorkspaceRoute(nextWs, true);
      if (registered) notify("账号注册成功", "success");
    },
    [
      notify,
      pcStorefrontEnabled,
      resetBackofficeQueryCache,
      setLiveUser,
      setSelectedMerchantId,
      syncWorkspaceRoute,
      workspace,
    ],
  );

  const handleRefreshOnboardingUser = useCallback(
    (next: LiveUser) => {
      resetBackofficeQueryCache();
      setLiveUser(next);
      setSelectedMerchantId(pickPreferredMerchant(next.merchants)?.id ?? "");
      const allowed = backofficeWorkspacesForUser(next);
      if (allowed.length > 0) {
        syncWorkspaceRoute(allowed[0], true);
      }
    },
    [
      resetBackofficeQueryCache,
      setLiveUser,
      setSelectedMerchantId,
      syncWorkspaceRoute,
    ],
  );

  if (workspace === "buyer") {
    if (healthChecking || !pcStorefrontEnabled) {
      return <TopLevelBootFallback />;
    }
    return (
      <Suspense fallback={<TopLevelBootFallback />}>
        <StorefrontHost
          user={liveUser}
          sessionChecking={sessionChecking}
          toastMessages={toastMessages}
          onUserChange={setLiveUser}
          onSwitchWorkspace={changeWorkspace}
          onLogout={handleLogout}
          onNotify={notify}
        />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<TopLevelBootFallback />}>
      <ConsoleHost
        workspace={workspace}
        section={section}
        liveUser={liveUser}
        currentMerchant={currentMerchant}
        sessionChecking={sessionChecking}
        pcStorefrontEnabled={pcStorefrontEnabled}
        allowedSellerTypes={allowedSellerTypes}
        enabledScenes={enabledScenes}
        availableWorkspaces={availableWorkspaces}
        toastMessages={toastMessages}
        onGoStorefront={() => changeWorkspace("buyer")}
        onLoggedIn={handleLoggedIn}
        onRefreshOnboardingUser={handleRefreshOnboardingUser}
        onSelectMerchant={handleSelectMerchant}
        onMerchantResubmitted={handleMerchantResubmitted}
        onWorkspaceChange={changeWorkspace}
        onSectionChange={handleSectionChange}
        onLogout={handleLogout}
        onNotify={notify}
      />
    </Suspense>
  );
}

export default function App() {
  const [queryClient] = useState(() => createAppQueryClient());
  const routerWindow = useMemo(
    () =>
      typeof window !== "undefined"
        ? createHashRouterWindow(window)
        : undefined,
    [],
  );

  useEffect(() => registerAppQueryClient(queryClient), [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <HashRouter useTransitions={false} window={routerWindow}>
        <DualHostRouterDispatcher />
      </HashRouter>
    </QueryClientProvider>
  );
}
