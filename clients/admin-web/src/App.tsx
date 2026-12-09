import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { AppAuthGate, needsBackofficeOnboarding } from "./app/AppAuthGate";
import {
  buildWorkspaceSectionPath,
  createHashRouterWindow,
  createQuickSearchSeed,
  hashFromRouterLocation,
  hashToRouterPath,
  resolveBackofficeFallbackWorkspace,
  resolvePendingOrderCount,
  resolvePostLoginWorkspace,
  resolveWorkspaceIdentity,
  resolveWorkspaceSwitchDecision,
} from "./app/AppWorkspaceHelpers";
import { MerchantWorkspaceContent } from "./app/MerchantWorkspaceContent";
import { PlatformWorkspaceContent } from "./app/PlatformWorkspaceContent";
import { useRuntimeHealth } from "./app/useRuntimeHealth";
import {
  ConsoleThemeProvider,
  MerchantDashboardPage,
  SupplierPortalPage,
  WorkspaceLoadingFallback,
} from "./app/workspaceLazyPages";
import { Toasts } from "./components/ui";
import { backofficeWorkspacesForUser, resolveAccessContext } from "./domain/accessControl";
import { pickPreferredMerchant } from "./domain/merchantEntry";
import { resolveSyncedHash, sectionFromHash, workspaceFromHash } from "./domain/navigation";
import { isOrderPaidActive } from "./domain/orderModel";
import { createAppQueryClient, registerAppQueryClient } from "./hooks/useAppQueryClient";
import { computeAvailableWorkspaces, useConsoleSession, useConsoleSessionExpiry } from "./hooks/useConsoleSession";
import { useConsoleToasts } from "./hooks/useConsoleToasts";
import { useWorkspaceDatasets } from "./hooks/useWorkspaceDatasets";
import { shouldNotifySessionExpired } from "./services/sessionGuard";
import type { LiveUser, PlatformSection, SearchSeed, Workspace } from "./types";

const StorefrontApp = lazy(() =>
  import("./pages/storefront/StorefrontApp").then((m) => ({ default: m.StorefrontApp })),
);

function AppConsoleShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const routeHash = hashFromRouterLocation(location);
  const workspace = workspaceFromHash(routeHash);
  const section: PlatformSection = sectionFromHash(routeHash) ?? "dashboard";

  const [dashboardWindow, setDashboardWindow] = useState<"7d" | "30d">("7d");
  const [pcStorefrontEnabled, setPcStorefrontEnabled] = useState<boolean>(false);
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null);

  const { healthChecking, allowedSellerTypes } = useRuntimeHealth(setPcStorefrontEnabled);
  const { toastMessages, notify } = useConsoleToasts();
  const {
    liveUser, setLiveUser, currentMerchant, setSelectedMerchantId,
    sessionChecking, availableWorkspaces, logout, resetSession,
  } = useConsoleSession(pcStorefrontEnabled);
  const access = useMemo(() => resolveAccessContext({
    sessionChecking, workspace, liveUser, currentMerchant,
  }), [sessionChecking, workspace, liveUser, currentMerchant]);

  const syncWorkspaceRoute = useCallback(
    (targetWorkspace: Workspace, resetSection = false) => {
      if (resetSection && targetWorkspace !== "buyer") {
        navigate(buildWorkspaceSectionPath(targetWorkspace, "dashboard"), { replace: true });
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
      navigate(buildWorkspaceSectionPath(workspace, nextSection), { replace: true });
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
  }, [workspace, pcStorefrontEnabled, healthChecking, liveUser, syncWorkspaceRoute]);

  const onRedirect = useCallback((next: Workspace) => {
    syncWorkspaceRoute(next, true);
  }, [syncWorkspaceRoute]);

  const {
    merchantList, products, orderList, quoteList, afterSalesList, dashboardSummary,
    shopInfo, setShopInfo, nextCursors, loadingMoreKey,
    workspaceLoadError, liveLoading, clearLiveDatasets, bumpWorkspaceEpoch,
    retryWorkspaceLoad, handleLoadMoreResource, refreshMerchantProducts, refreshMerchantAfterSales,
    saveProduct, updateStatus, updateQuote, updateOrder, updateMerchant, updateProduct,
    replaceMerchantProducts, updateAfterSales, syncAfterFinanceAction, workspaceScopeKey,
  } = useWorkspaceDatasets({
    workspace, liveUser, sessionChecking, currentMerchant, access, dashboardWindow, notify, onRedirect,
  });

  useConsoleSessionExpiry(resetSession, (reason) => {
    bumpWorkspaceEpoch();
    clearLiveDatasets();
    if (workspace !== "buyer" && section !== "dashboard") {
      syncWorkspaceRoute(workspace, true);
    }
    if (reason === "account_disabled") {
      notify("当前账号已被停用，请联系平台管理员", "warning");
    } else if (shouldNotifySessionExpired(reason)) {
      notify("登录会话已过期，请重新登录", "warning");
    }
  });

  const changeWorkspace = useCallback((next: Workspace, userOverride?: LiveUser | null) => {
    const effectiveUser = userOverride !== undefined ? userOverride : liveUser;
    const effectiveWorkspaces =
      userOverride !== undefined
        ? computeAvailableWorkspaces(pcStorefrontEnabled, effectiveUser)
        : availableWorkspaces;
    const decision = resolveWorkspaceSwitchDecision({
      next, pcStorefrontEnabled,
      liveUser: effectiveUser, availableWorkspaces: effectiveWorkspaces,
    });
    if (decision.action === "deny") {
      if (decision.warningMessage) notify(decision.warningMessage, "warning");
      return;
    }
    if (userOverride !== undefined && next === "merchant") {
      const preferredMerchant = pickPreferredMerchant(userOverride?.merchants);
      if (preferredMerchant) setSelectedMerchantId(preferredMerchant.id);
    }
    if (decision.workspace) {
      syncWorkspaceRoute(decision.workspace, Boolean(decision.resetSection));
    }
  }, [availableWorkspaces, liveUser, notify, pcStorefrontEnabled, setSelectedMerchantId, syncWorkspaceRoute]);

  const handleSelectMerchant = useCallback((nextMerchantId: string) => {
    if (!nextMerchantId || nextMerchantId === currentMerchant?.id) return;
    bumpWorkspaceEpoch();
    clearLiveDatasets();
    setSelectedMerchantId(nextMerchantId);
  }, [currentMerchant?.id, bumpWorkspaceEpoch, clearLiveDatasets, setSelectedMerchantId]);

  const handleMerchantResubmitted = useCallback((updatedUser: LiveUser) => {
    bumpWorkspaceEpoch();
    clearLiveDatasets();
    setLiveUser(updatedUser);
  }, [bumpWorkspaceEpoch, clearLiveDatasets, setLiveUser]);

  const handleLogout = useCallback(() => {
    bumpWorkspaceEpoch();
    return logout(() => {
      clearLiveDatasets();
      onRedirect(!pcStorefrontEnabled ? "platform" : "buyer");
      notify("已安全退出登录", "info");
    });
  }, [bumpWorkspaceEpoch, clearLiveDatasets, logout, notify, onRedirect, pcStorefrontEnabled]);

  const handleQuickSearchSelect = useCallback((target: PlatformSection, keyword: string) => {
    setSearchSeed(createQuickSearchSeed(target, keyword));
  }, []);

  const handleLoggedIn = useCallback((user: LiveUser, registered?: boolean) => {
    bumpWorkspaceEpoch();
    clearLiveDatasets();
    setLiveUser(user);
    setSelectedMerchantId(pickPreferredMerchant(user.merchants)?.id ?? "");
    const nextWs = resolvePostLoginWorkspace({ user, currentWorkspace: workspace, pcStorefrontEnabled });
    syncWorkspaceRoute(nextWs, true);
    if (registered) notify("账号注册成功", "success");
  }, [bumpWorkspaceEpoch, clearLiveDatasets, setLiveUser, setSelectedMerchantId, workspace, pcStorefrontEnabled, syncWorkspaceRoute, notify]);

  const handleRefreshOnboardingUser = useCallback((next: LiveUser) => {
    bumpWorkspaceEpoch();
    setLiveUser(next);
    setSelectedMerchantId(pickPreferredMerchant(next.merchants)?.id ?? "");
    const allowed = backofficeWorkspacesForUser(next);
    if (allowed.length > 0) {
      syncWorkspaceRoute(allowed[0], true);
    }
  }, [bumpWorkspaceEpoch, setLiveUser, setSelectedMerchantId, syncWorkspaceRoute]);

  const enrichedMerchants = useMemo(() => {
    return merchantList.map((merchant) => {
      const mProducts = products.filter((item) => item.merchantId === merchant.id);
      const publishedCount = mProducts.filter((item) => item.status === "PUBLISHED").length;
      const mPaidOrders = orderList.filter(
        (order) => order.merchantId === merchant.id &&
          (order.paymentState ? order.paymentState === "PAID" : isOrderPaidActive(order)),
      );
      return {
        ...merchant,
        products: mProducts.length,
        publishedProducts: publishedCount,
        paidAmount: mPaidOrders.reduce((sum, order) => sum + order.amount, 0),
        paidOrderCount: mPaidOrders.length,
      };
    });
  }, [merchantList, products, orderList]);

  if (workspace === "buyer" && healthChecking) return <WorkspaceLoadingFallback />;
  if (workspace === "buyer" && pcStorefrontEnabled) {
    return (
      <>
        <Suspense fallback={<WorkspaceLoadingFallback />}>
          <StorefrontApp
            user={liveUser} sessionChecking={sessionChecking} onUserChange={setLiveUser}
            onSwitchWorkspace={changeWorkspace} onLogout={handleLogout} onNotify={notify}
          />
        </Suspense>
        <Toasts messages={toastMessages} />
      </>
    );
  }
  if (workspace === "buyer" || sessionChecking) return <WorkspaceLoadingFallback />;
  if (!liveUser || needsBackofficeOnboarding(liveUser)) {
    return (
      <AppAuthGate
        mode={liveUser ? "onboarding" : "login"} liveUser={liveUser}
        pcStorefrontEnabled={pcStorefrontEnabled} allowedSellerTypes={allowedSellerTypes}
        toastMessages={toastMessages} onGoStorefront={() => changeWorkspace("buyer")}
        onLoggedIn={handleLoggedIn} onRefreshUser={handleRefreshOnboardingUser}
        onLogout={() => void handleLogout()} onNotify={notify}
      />
    );
  }
  if (liveLoading) return <WorkspaceLoadingFallback />;

  const isPlatform = workspace === "platform";
  const identity = resolveWorkspaceIdentity({
    isPlatform, liveUser, currentMerchant, shopInfo,
  });
  const merchantProducts = products.filter((p) => p.merchantId === identity.merchantId);
  const pendingOrderCount = resolvePendingOrderCount({ isPlatform, orderList, dashboardSummary });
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
              element={(
                <SupplierPortalPage
                  key={workspaceScopeKey} liveUser={liveUser} availableWorkspaces={availableWorkspaces}
                  onWorkspaceChange={changeWorkspace} onLogout={liveLogout} onNotify={notify}
                />
              )}
            />
            <Route
              path="/platform/*"
              element={(
                <PlatformWorkspaceContent
                  workspaceScopeKey={workspaceScopeKey} section={section} access={access}
                  liveUser={liveUser} currentMerchant={currentMerchant} merchantName={identity.merchantName}
                  userName={identity.userName} userRoleLabel={identity.userRoleLabel}
                  memberMerchantIds={identity.memberMerchantIds} pendingOrderCount={pendingOrderCount}
                  dashboardWindow={dashboardWindow} products={products} merchantProducts={merchantProducts}
                  enrichedMerchants={enrichedMerchants} orderList={orderList} quoteList={quoteList}
                  afterSalesList={afterSalesList} dashboardSummary={dashboardSummary} shopInfo={shopInfo}
                  searchSeed={searchSeed} nextCursors={nextCursors} loadingMoreKey={loadingMoreKey}
                  workspaceLoadError={workspaceLoadError} availableWorkspaces={availableWorkspaces}
                  onWorkspaceChange={changeWorkspace} onSectionChange={handleSectionChange}
                  onDashboardWindowChange={setDashboardWindow} onQuickSearchSelect={handleQuickSearchSelect}
                  onLogout={liveLogout} onRetryLoad={retryWorkspaceLoad}
                  onLoadMoreResource={(k) => void handleLoadMoreResource(k)} onSaveProduct={saveProduct}
                  onUpdateStatus={updateStatus} onUpdateOrder={updateOrder} onUpdateMerchant={updateMerchant}
                  onUpdateProduct={updateProduct} onUpdateAfterSales={updateAfterSales}
                  onSyncAfterFinanceAction={syncAfterFinanceAction} onNotify={notify}
                />
              )}
            />
            <Route
              path="/merchant/*"
              element={(
                <MerchantWorkspaceContent
                  workspaceScopeKey={workspaceScopeKey} section={section} access={access} liveUser={liveUser}
                  currentMerchant={currentMerchant} merchantId={identity.merchantId}
                  merchantName={identity.merchantName} userName={identity.userName}
                  userRoleLabel={identity.userRoleLabel} memberMerchantIds={identity.memberMerchantIds}
                  pendingOrderCount={pendingOrderCount} dashboardWindow={dashboardWindow} products={products}
                  merchantProducts={merchantProducts} enrichedMerchants={enrichedMerchants} orderList={orderList}
                  quoteList={quoteList} afterSalesList={afterSalesList} dashboardSummary={dashboardSummary}
                  shopInfo={shopInfo} searchSeed={searchSeed} nextCursors={nextCursors}
                  loadingMoreKey={loadingMoreKey} workspaceLoadError={workspaceLoadError}
                  availableWorkspaces={availableWorkspaces} onSelectMerchant={handleSelectMerchant}
                  onMerchantResubmitted={handleMerchantResubmitted}
                  onWorkspaceChange={changeWorkspace} onSectionChange={handleSectionChange}
                  onDashboardWindowChange={setDashboardWindow} onLogout={liveLogout}
                  onRetryLoad={retryWorkspaceLoad} onLoadMoreResource={(k) => void handleLoadMoreResource(k)}
                  onRefreshMerchantProducts={refreshMerchantProducts}
                  onRefreshMerchantAfterSales={refreshMerchantAfterSales} onUpdateStatus={updateStatus}
                  onUpdateQuote={updateQuote} onUpdateOrder={updateOrder} onUpdateMerchant={updateMerchant}
                  onUpdateProduct={updateProduct} onReplaceMerchantProducts={replaceMerchantProducts}
                  onShopSaved={setShopInfo} onNotify={notify}
                  renderDashboardPage={(onNavigate) => (
                    <MerchantDashboardPage
                      products={merchantProducts} orders={orderList} quotes={quoteList} afterSales={afterSalesList}
                      summary={dashboardSummary?.scope === "merchant" && dashboardSummary.merchantId === identity.merchantId ? dashboardSummary : null}
                      access={access} userName={identity.userName} merchantName={identity.merchantName}
                      hasMoreProducts={Boolean(nextCursors.products)} loadingMoreProducts={loadingMoreKey === "products"}
                      onLoadMoreProducts={() => void handleLoadMoreResource("products")}
                      windowValue={dashboardWindow} onWindowChange={setDashboardWindow}
                      onRefresh={retryWorkspaceLoad} onNavigate={onNavigate}
                    />
                  )}
                />
              )}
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
    () => (typeof window !== "undefined" ? createHashRouterWindow(window) : undefined),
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
