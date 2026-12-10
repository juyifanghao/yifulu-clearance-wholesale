import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { AppAuthGate, needsBackofficeOnboarding } from "./app/AppAuthGate";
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
import {
  ConsoleThemeProvider,
  SupplierPortalPage,
  WorkspaceLoadingFallback,
} from "./app/workspaceLazyPages";
import { Toasts } from "./components/ui";
import { backofficeWorkspacesForUser, resolveAccessContext } from "./domain/accessControl";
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

const PlatformWorkspaceContent = lazy(() =>
  import("./app/PlatformWorkspaceContent").then((m) => ({
    default: m.PlatformWorkspaceContent,
  })),
);
const MerchantWorkspaceContent = lazy(() =>
  import("./app/MerchantWorkspaceContent").then((m) => ({
    default: m.MerchantWorkspaceContent,
  })),
);
const StorefrontApp = lazy(() =>
  import("./pages/storefront/StorefrontApp").then((m) => ({
    default: m.StorefrontApp,
  })),
);

function AppConsoleShell() {
  const queryClient = useAppQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const routeHash = hashFromRouterLocation(location);
  const workspace = workspaceFromHash(routeHash);
  const section: PlatformSection = sectionFromHash(routeHash) ?? "dashboard";

  const [pcStorefrontEnabled, setPcStorefrontEnabled] = useState<boolean>(false);

  const { healthChecking, allowedSellerTypes } =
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

  const access = useMemo(
    () =>
      resolveAccessContext({
        sessionChecking,
        workspace,
        liveUser,
        currentMerchant,
      }),
    [sessionChecking, workspace, liveUser, currentMerchant],
  );

  const workspaceScopeKey = `${liveUser?.id ?? "guest"}:${workspace}:${
    workspace === "merchant" ? (currentMerchant?.id ?? "none") : "global"
  }`;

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

  if (workspace === "buyer" && healthChecking) {
    return <WorkspaceLoadingFallback />;
  }
  if (workspace === "buyer" && pcStorefrontEnabled) {
    return (
      <>
        <Suspense fallback={<WorkspaceLoadingFallback />}>
          <StorefrontApp
            user={liveUser}
            sessionChecking={sessionChecking}
            onUserChange={setLiveUser}
            onSwitchWorkspace={changeWorkspace}
            onLogout={handleLogout}
            onNotify={notify}
          />
        </Suspense>
        <Toasts messages={toastMessages} />
      </>
    );
  }
  if (workspace === "buyer" || sessionChecking) {
    return <WorkspaceLoadingFallback />;
  }
  if (!liveUser || needsBackofficeOnboarding(liveUser)) {
    return (
      <AppAuthGate
        mode={liveUser ? "onboarding" : "login"}
        liveUser={liveUser}
        pcStorefrontEnabled={pcStorefrontEnabled}
        allowedSellerTypes={allowedSellerTypes}
        toastMessages={toastMessages}
        onGoStorefront={() => changeWorkspace("buyer")}
        onLoggedIn={handleLoggedIn}
        onRefreshUser={handleRefreshOnboardingUser}
        onLogout={() => void handleLogout()}
        onNotify={notify}
      />
    );
  }

  const liveLogout = () => void handleLogout();

  const consoleThemeSurface =
    workspace === "platform"
      ? "platform"
      : workspace === "supplier"
        ? "supplier"
        : "merchant";

  return (
    <>
      <div className="app-root" key={workspaceScopeKey}>
        <Suspense fallback={<WorkspaceLoadingFallback />}>
          <ConsoleThemeProvider surface={consoleThemeSurface}>
            <Routes>
              <Route
                path="/supplier/*"
                element={
                  <SupplierPortalPage
                    key={workspaceScopeKey}
                    liveUser={liveUser}
                    availableWorkspaces={availableWorkspaces}
                    onWorkspaceChange={changeWorkspace}
                    onLogout={liveLogout}
                    onNotify={notify}
                  />
                }
              />
              <Route
                path="/platform/*"
                element={
                  <PlatformWorkspaceContent
                    workspaceScopeKey={workspaceScopeKey}
                    section={section}
                    access={access}
                    liveUser={liveUser}
                    availableWorkspaces={availableWorkspaces}
                    onWorkspaceChange={changeWorkspace}
                    onSectionChange={handleSectionChange}
                    onLogout={liveLogout}
                    onNotify={notify}
                  />
                }
              />
              <Route
                path="/merchant/*"
                element={
                  <MerchantWorkspaceContent
                    workspaceScopeKey={workspaceScopeKey}
                    section={section}
                    access={access}
                    liveUser={liveUser}
                    currentMerchant={currentMerchant}
                    availableWorkspaces={availableWorkspaces}
                    onSelectMerchant={handleSelectMerchant}
                    onMerchantResubmitted={handleMerchantResubmitted}
                    onWorkspaceChange={changeWorkspace}
                    onSectionChange={handleSectionChange}
                    onLogout={liveLogout}
                    onNotify={notify}
                  />
                }
              />
              <Route path="*" element={<WorkspaceLoadingFallback />} />
            </Routes>
          </ConsoleThemeProvider>
        </Suspense>
      </div>
      <Toasts messages={toastMessages} />
    </>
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
        <AppConsoleShell />
      </HashRouter>
    </QueryClientProvider>
  );
}
