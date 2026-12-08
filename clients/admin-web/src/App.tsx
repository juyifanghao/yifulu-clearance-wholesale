import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { AppAuthGate, needsBackofficeOnboarding } from "./app/AppAuthGate";
import {
  createQuickSearchSeed,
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
  BuyerApp,
  MerchantDashboardPage,
  SupplierPortalPage,
  WorkspaceLoadingFallback,
} from "./app/workspaceLazyPages";
import { Toasts } from "./components/ui";
import { backofficeWorkspacesForUser, resolveAccessContext } from "./domain/accessControl";
import { pickPreferredMerchant } from "./domain/merchantEntry";
import { resolveSyncedHash, sectionFromHash, workspaceFromHash } from "./domain/navigation";
import { isOrderPaidActive } from "./domain/orderModel";
import { computeAvailableWorkspaces, useConsoleSession, useConsoleSessionExpiry } from "./hooks/useConsoleSession";
import { useConsoleToasts } from "./hooks/useConsoleToasts";
import { useWorkspaceDatasets } from "./hooks/useWorkspaceDatasets";
import { api } from "./services/api";
import { shouldNotifySessionExpired } from "./services/sessionGuard";
import type { LiveUser, PlatformSection, SearchSeed, Workspace } from "./types";

const StorefrontApp = lazy(() =>
  import("./pages/storefront/StorefrontApp").then((m) => ({ default: m.StorefrontApp })),
);

const syncHashForWorkspace = (targetWorkspace: Workspace) => {
  const nextHash = resolveSyncedHash(targetWorkspace, window.location.hash, api.isLive());
  if (nextHash !== null) window.history.replaceState(null, "", nextHash);
};

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace>(() =>
    workspaceFromHash(window.location.hash),
  );
  const [section, setSection] = useState<PlatformSection>(
    () => sectionFromHash(window.location.hash) ?? "dashboard",
  );
  const [dashboardWindow, setDashboardWindow] = useState<"7d" | "30d">("7d");
  const [pcStorefrontEnabled, setPcStorefrontEnabled] = useState<boolean>(
    () => !api.isLive(),
  );
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null);
  const { healthChecking, allowedSellerTypes } = useRuntimeHealth(setPcStorefrontEnabled);
  const { toastMessages, notify } = useConsoleToasts();
  const {
    liveUser, setLiveUser, currentMerchant, setSelectedMerchantId,
    sessionChecking, availableWorkspaces, logout, resetSession,
  } = useConsoleSession(pcStorefrontEnabled);
  const access = useMemo(() => resolveAccessContext({
    isLive: api.isLive(), sessionChecking, workspace, liveUser, currentMerchant,
  }), [sessionChecking, workspace, liveUser, currentMerchant]);

  useEffect(() => {
    if (api.isLive() && healthChecking && workspace === "buyer") return;
    if (api.isLive() && !pcStorefrontEnabled && workspace === "buyer") {
      const fallback = resolveBackofficeFallbackWorkspace(liveUser);
      syncHashForWorkspace(fallback);
      setWorkspace(fallback);
      return;
    }
    syncHashForWorkspace(workspace);
  }, [workspace, pcStorefrontEnabled, healthChecking, liveUser]);

  useEffect(() => {
    const onHashChange = () => {
      const rawHash = window.location.hash;
      const next = workspaceFromHash(rawHash);
      if (api.isLive() && !healthChecking && !pcStorefrontEnabled && next === "buyer") {
        const fallback = resolveBackofficeFallbackWorkspace(liveUser);
        syncHashForWorkspace(fallback);
        setWorkspace(fallback);
        return;
      }
      setWorkspace((prev) => (prev === next ? prev : next));
      const hashSec = sectionFromHash(rawHash);
      if (hashSec) setSection(hashSec);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [pcStorefrontEnabled, healthChecking, liveUser]);

  const onRedirect = useCallback((next: Workspace) => {
    syncHashForWorkspace(next);
    setWorkspace(next);
    setSection("dashboard");
  }, []);

  const {
    merchantList, products, orderList, quoteList, afterSalesList, dashboardSummary,
    shopInfo, setShopInfo, demoMerchantName, nextCursors, loadingMoreKey,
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
    setSection("dashboard");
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
        ? computeAvailableWorkspaces(api.isLive(), pcStorefrontEnabled, effectiveUser)
        : availableWorkspaces;
    const decision = resolveWorkspaceSwitchDecision({
      next, isLive: api.isLive(), pcStorefrontEnabled,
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
      syncHashForWorkspace(decision.workspace);
      setWorkspace(decision.workspace);
      if (decision.resetSection) setSection("dashboard");
    }
  }, [availableWorkspaces, liveUser, notify, pcStorefrontEnabled, setSelectedMerchantId]);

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
      onRedirect(api.isLive() && !pcStorefrontEnabled ? "platform" : "buyer");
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
    setSection("dashboard");
    const nextWs = resolvePostLoginWorkspace({ user, currentWorkspace: workspace, pcStorefrontEnabled });
    syncHashForWorkspace(nextWs);
    setWorkspace(nextWs);
    if (registered) notify("账号注册成功", "success");
  }, [bumpWorkspaceEpoch, clearLiveDatasets, setLiveUser, setSelectedMerchantId, workspace, pcStorefrontEnabled, notify]);

  const handleRefreshOnboardingUser = useCallback((next: LiveUser) => {
    bumpWorkspaceEpoch();
    setLiveUser(next);
    setSelectedMerchantId(pickPreferredMerchant(next.merchants)?.id ?? "");
    const allowed = backofficeWorkspacesForUser(next);
    if (allowed.length > 0) {
      setSection("dashboard");
      syncHashForWorkspace(allowed[0]);
      setWorkspace(allowed[0]);
    }
  }, [bumpWorkspaceEpoch, setLiveUser, setSelectedMerchantId]);

  const enrichedMerchants = useMemo(() => {
    if (!api.isLive()) return merchantList;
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

  if (api.isLive() && workspace === "buyer" && healthChecking) return <WorkspaceLoadingFallback />;
  if (api.isLive() && workspace === "buyer" && pcStorefrontEnabled) {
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
  if (api.isLive() && sessionChecking) return <WorkspaceLoadingFallback />;
  if (api.isLive() && (!liveUser || needsBackofficeOnboarding(liveUser))) {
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
  if (api.isLive() && liveLoading) return <WorkspaceLoadingFallback />;

  const isPlatform = workspace === "platform";
  const identity = resolveWorkspaceIdentity({
    isLive: api.isLive(), isPlatform, liveUser, currentMerchant, shopInfo, demoMerchantName,
  });
  const merchantProducts = products.filter((p) => p.merchantId === identity.merchantId);
  const pendingOrderCount = resolvePendingOrderCount({ isPlatform, orderList, dashboardSummary });
  const liveLogout = api.isLive() ? () => void handleLogout() : undefined;

  return (
    <>
      <div className="app-root" key={workspaceScopeKey}>
        <Suspense fallback={<WorkspaceLoadingFallback />}>
          {!api.isLive() && workspace === "buyer" ? (
            <BuyerApp products={products} onWorkspaceChange={changeWorkspace} onNotify={notify} />
          ) : workspace === "supplier" && liveUser ? (
            <SupplierPortalPage
              key={workspaceScopeKey} liveUser={liveUser} availableWorkspaces={availableWorkspaces}
              onWorkspaceChange={changeWorkspace} onLogout={liveLogout} onNotify={notify}
            />
          ) : isPlatform ? (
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
              onWorkspaceChange={changeWorkspace} onSectionChange={setSection}
              onDashboardWindowChange={setDashboardWindow} onQuickSearchSelect={handleQuickSearchSelect}
              onLogout={liveLogout} onRetryLoad={retryWorkspaceLoad}
              onLoadMoreResource={(k) => void handleLoadMoreResource(k)} onSaveProduct={saveProduct}
              onUpdateStatus={updateStatus} onUpdateOrder={updateOrder} onUpdateMerchant={updateMerchant}
              onUpdateProduct={updateProduct} onUpdateAfterSales={updateAfterSales}
              onSyncAfterFinanceAction={syncAfterFinanceAction} onNotify={notify}
            />
          ) : (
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
              onMerchantResubmitted={api.isLive() ? handleMerchantResubmitted : undefined}
              onWorkspaceChange={changeWorkspace} onSectionChange={setSection}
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
        </Suspense>
      </div>
      <Toasts messages={toastMessages} />
    </>
  );
}
