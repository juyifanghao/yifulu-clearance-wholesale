import { resolveSyncedHash, sectionFromHash, workspaceFromHash } from "./domain/navigation";
import {
  resolveAccessContext, backofficeWorkspacesForUser, defaultWorkspaceForUser,
  canSeeSection, getAccessEpochKey,
} from "./domain/accessControl";
import { isOrderAwaitingShipment, isOrderPaidActive } from "./domain/orderModel";
import { pickPreferredMerchant } from "./domain/merchantEntry";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api } from "./services/api";
import { shouldNotifySessionExpired } from "./services/sessionGuard";
import type { LiveUser, PlatformSection, SearchSeed, Workspace } from "./types";
import {
  computeAvailableWorkspaces,
  useConsoleSession,
  useConsoleSessionExpiry,
  formatPlatformRole,
  formatMerchantRole,
} from "./hooks/useConsoleSession";
import { useConsoleToasts } from "./hooks/useConsoleToasts";
import { computePlatformPendingCounts, useWorkspaceDatasets } from "./hooks/useWorkspaceDatasets";
import {
  EmptyState,
  QueryErrorBanner,
  Shell,
  Toasts,
} from "./components/ui";

const PlatformDashboard = lazy(() =>
  import("./pages/Dashboards").then((m) => ({ default: m.PlatformDashboard })),
);
const SupplierShell = lazy(() =>
  import("./components/SupplierShell").then((m) => ({ default: m.SupplierShell })),
);
const MerchantDashboardPage = lazy(() =>
  import("./pages/merchant/MerchantDashboardPage").then((m) => ({ default: m.MerchantDashboardPage })),
);
const OffersPage = lazy(() =>
  import("./pages/merchant/OffersPage").then((m) => ({ default: m.OffersPage })),
);
const ClearanceLotsPage = lazy(() =>
  import("./pages/merchant/ClearanceLotsPage").then((m) => ({ default: m.ClearanceLotsPage })),
);
const InquiriesPage = lazy(() =>
  import("./pages/merchant/InquiriesPage").then((m) => ({ default: m.InquiriesPage })),
);
const ShippingPage = lazy(() =>
  import("./pages/merchant/ShippingPage").then((m) => ({ default: m.ShippingPage })),
);
const MerchantAfterSalesPage = lazy(() =>
  import("./pages/merchant/MerchantAfterSalesPage").then((m) => ({ default: m.MerchantAfterSalesPage })),
);
const StoreSettingsPage = lazy(() =>
  import("./pages/merchant/StoreSettingsPage").then((m) => ({ default: m.StoreSettingsPage })),
);
const SuppliersPage = lazy(() =>
  import("./pages/merchant/SuppliersPage").then((m) => ({ default: m.SuppliersPage })),
);
const SupplierPortalPage = lazy(() =>
  import("./pages/SupplierPortalPage").then((m) => ({ default: m.SupplierPortalPage })),
);
const ProductPage = lazy(() =>
  import("./pages/Products").then((m) => ({ default: m.ProductPage })),
);
const PlatformFinancePage = lazy(() =>
  import("./pages/PlatformFinancePage").then((m) => ({ default: m.PlatformFinancePage })),
);
const AfterSalesPage = lazy(() =>
  import("./pages/management/AfterSalesPage").then((m) => ({ default: m.AfterSalesPage })),
);
const InventoryPage = lazy(() =>
  import("./pages/management/InventoryPage").then((m) => ({ default: m.InventoryPage })),
);
const MerchantsPage = lazy(() =>
  import("./pages/management/MerchantsPage").then((m) => ({ default: m.MerchantsPage })),
);
const OrdersPage = lazy(() =>
  import("./pages/management/OrdersPage").then((m) => ({ default: m.OrdersPage })),
);
const PermissionsPage = lazy(() =>
  import("./pages/management/PermissionsPage").then((m) => ({ default: m.PermissionsPage })),
);
const QuotesPage = lazy(() =>
  import("./pages/management/QuotesPage").then((m) => ({ default: m.QuotesPage })),
);
const SettingsPage = lazy(() =>
  import("./pages/management/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const BuyerApp = lazy(() =>
  import("./pages/Buyer").then((m) => ({ default: m.BuyerApp })),
);
const LiveLogin = lazy(() =>
  import("./pages/Buyer").then((m) => ({ default: m.LiveLogin })),
);
const LiveOnboarding = lazy(() =>
  import("./pages/Buyer").then((m) => ({ default: m.LiveOnboarding })),
);
const StorefrontApp = lazy(() =>
  import("./pages/storefront/StorefrontApp").then((m) => ({ default: m.StorefrontApp })),
);

function WorkspaceLoadingFallback() {
  return (
    <div className="live-loading">
      <div className="loading-spinner" />
      <span>加载中…</span>
    </div>
  );
}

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
  const [allowedSellerTypes, setAllowedSellerTypes] = useState<
    Array<"SELF_OPERATED" | "FACTORY" | "MERCHANT"> | undefined
  >(undefined);
  const [healthChecking, setHealthChecking] = useState<boolean>(() =>
    api.isLive(),
  );
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null);
  const { toastMessages, notify } = useConsoleToasts();
  const {
    liveUser, setLiveUser, currentMerchant, setSelectedMerchantId, sessionChecking, availableWorkspaces, logout, resetSession,
  } = useConsoleSession(pcStorefrontEnabled);
  const access = useMemo(() => resolveAccessContext({
    isLive: api.isLive(), sessionChecking, workspace, liveUser, currentMerchant,
  }), [sessionChecking, workspace, liveUser, currentMerchant]);

  useEffect(() => {
    if (!api.isLive()) return;
    let cancelled = false;
    setHealthChecking(true);
    void api
      .health()
      .then((h) => {
        if (!cancelled && h) {
          setPcStorefrontEnabled(h.pcStorefrontEnabled !== false);
          if (Array.isArray(h.allowedSellerTypes)) {
            setAllowedSellerTypes(h.allowedSellerTypes);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPcStorefrontEnabled(false);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setHealthChecking(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (api.isLive() && healthChecking && workspace === "buyer") {
      return;
    }
    if (api.isLive() && !pcStorefrontEnabled && workspace === "buyer") {
      const fallback = liveUser
        ? (backofficeWorkspacesForUser(liveUser)[0] ?? "platform")
        : "platform";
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
        const fallback = liveUser
          ? (backofficeWorkspacesForUser(liveUser)[0] ?? "platform")
          : "platform";
        syncHashForWorkspace(fallback);
        setWorkspace(fallback);
        return;
      }
      setWorkspace((prev) => (prev === next ? prev : next));
      const hashSec = sectionFromHash(rawHash);
      if (hashSec) {
        setSection(hashSec);
      }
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

  const changeWorkspace = useCallback(
    (next: Workspace, userOverride?: LiveUser | null) => {
      const effectiveUser = userOverride !== undefined ? userOverride : liveUser;
      const effectiveWorkspaces =
        userOverride !== undefined
          ? computeAvailableWorkspaces(
              api.isLive(),
              pcStorefrontEnabled,
              effectiveUser,
            )
          : availableWorkspaces;
      if (next === "buyer") {
        if (api.isLive() && !pcStorefrontEnabled) {
          const fallback = effectiveUser
            ? (backofficeWorkspacesForUser(effectiveUser)[0] ?? "platform")
            : "platform";
          syncHashForWorkspace(fallback);
          setWorkspace(fallback);
          return;
        }
        syncHashForWorkspace("buyer");
        setWorkspace("buyer");
        return;
      }
      if (api.isLive() && !effectiveUser) {
        syncHashForWorkspace(next);
        setWorkspace(next);
        setSection("dashboard");
        return;
      }
      if (!effectiveWorkspaces.includes(next)) {
        notify("当前账号没有该工作空间权限", "warning");
        return;
      }
      if (userOverride !== undefined && next === "merchant") {
        const preferredMerchant = pickPreferredMerchant(userOverride?.merchants);
        if (preferredMerchant) {
          setSelectedMerchantId(preferredMerchant.id);
        }
      }
      syncHashForWorkspace(next);
      setWorkspace(next);
      setSection("dashboard");
    },
    [availableWorkspaces, liveUser, notify, pcStorefrontEnabled, setSelectedMerchantId],
  );

  const handleSelectMerchant = useCallback(
    (nextMerchantId: string) => {
      if (!nextMerchantId || nextMerchantId === currentMerchant?.id) return;
      bumpWorkspaceEpoch();
      clearLiveDatasets();
      setSelectedMerchantId(nextMerchantId);
    },
    [currentMerchant?.id, bumpWorkspaceEpoch, clearLiveDatasets, setSelectedMerchantId],
  );

  const handleMerchantResubmitted = useCallback(
    (updatedUser: LiveUser) => {
      bumpWorkspaceEpoch();
      clearLiveDatasets();
      setLiveUser(updatedUser);
    },
    [bumpWorkspaceEpoch, clearLiveDatasets, setLiveUser],
  );

  const handleLogout = useCallback(() => {
    bumpWorkspaceEpoch();
    return logout(() => {
      clearLiveDatasets();
      onRedirect(api.isLive() && !pcStorefrontEnabled ? "platform" : "buyer");
      notify("已安全退出登录", "info");
    });
  }, [bumpWorkspaceEpoch, clearLiveDatasets, logout, notify, onRedirect, pcStorefrontEnabled]);

  const handleQuickSearchSelect = useCallback(
    (target: PlatformSection, keyword: string) => {
      setSearchSeed({ section: target, keyword, seq: Date.now() });
    },
    [],
  );

  const enrichedMerchants = useMemo(() => {
    if (!api.isLive()) return merchantList;
    return merchantList.map((merchant) => {
      const mProducts = products.filter(
        (item) => item.merchantId === merchant.id,
      );
      const publishedCount = mProducts.filter(
        (item) => item.status === "PUBLISHED",
      ).length;
      const mPaidOrders = orderList.filter(
        (order) =>
          order.merchantId === merchant.id &&
          (order.paymentState
            ? order.paymentState === "PAID"
            : isOrderPaidActive(order)),
      );
      const paidSum = mPaidOrders.reduce((sum, order) => sum + order.amount, 0);
      return {
        ...merchant,
        products: mProducts.length,
        publishedProducts: publishedCount,
        paidAmount: paidSum,
        paidOrderCount: mPaidOrders.length,
      };
    });
  }, [merchantList, products, orderList]);

  const content = useMemo(() => {
    if (!api.isLive() && workspace === "buyer")
      return (
        <BuyerApp
          products={products}
          onWorkspaceChange={changeWorkspace}
          onNotify={notify}
        />
      );
    if (workspace === "supplier" && liveUser)
      return (
        <SupplierPortalPage
          key={workspaceScopeKey}
          liveUser={liveUser}
          availableWorkspaces={availableWorkspaces}
          onWorkspaceChange={changeWorkspace}
          onLogout={api.isLive() ? () => void handleLogout() : undefined}
          onNotify={notify}
        />
      );
    const isPlatform = workspace === "platform";
    const merchantId = currentMerchant?.id ?? "m-001";
    const merchantName = api.isLive()
      ? shopInfo?.shopName || currentMerchant?.name || "未命名商家"
      : demoMerchantName;
    const userName = api.isLive()
      ? (liveUser?.login ?? "")
      : isPlatform
        ? "平台演示员"
        : "商家演示员";
    const userRoleLabel = api.isLive()
      ? isPlatform
        ? formatPlatformRole(liveUser)
        : formatMerchantRole(currentMerchant)
      : isPlatform
        ? "演示管理员"
        : "演示负责人";
    const merchantProducts = products.filter(
      (product) => product.merchantId === merchantId,
    );
    const memberMerchantIds = liveUser?.merchants.map((m) => m.id) ?? [];
    const pendingOrderCount = isPlatform
      ? orderList.filter(isOrderAwaitingShipment).length
      : dashboardSummary?.pendingShipments != null
        ? Number(dashboardSummary.pendingShipments)
        : orderList.filter(isOrderAwaitingShipment).length;

    const onNavigate = (next: PlatformSection) => {
      if (!canSeeSection(isPlatform ? "platform" : "merchant", next, access)) {
        notify("当前角色没有该模块的访问权限", "warning");
        return;
      }
      setSection(next);
    };

    const sectionPermitted = canSeeSection(
      isPlatform ? "platform" : "merchant",
      section,
      access,
    );

    const currentSellerType = currentMerchant?.sellerType;

    let page: ReactNode;
    if (!sectionPermitted) {
      page = (
        <div className="list-page">
          <div className="table-card">
            <EmptyState
              title="暂无该模块访问权限"
              desc="当前账号角色未被授予此模块的读取权限，请从左侧菜单选择已授权模块。"
            />
          </div>
        </div>
      );
    } else if (section === "dashboard")
      page = isPlatform ? (
        <PlatformDashboard
          products={products}
          orders={orderList}
          merchants={enrichedMerchants}
          afterSales={afterSalesList}
          summary={dashboardSummary?.scope === "platform" ? dashboardSummary : null}
          access={access}
          windowValue={dashboardWindow}
          onWindowChange={api.isLive() ? setDashboardWindow : undefined}
          onNavigate={onNavigate}
        />
      ) : (
        <MerchantDashboardPage
          products={merchantProducts}
          orders={orderList}
          quotes={quoteList}
          afterSales={afterSalesList}
          summary={dashboardSummary?.scope === "merchant" && dashboardSummary.merchantId === merchantId ? dashboardSummary : null}
          access={access}
          userName={userName}
          merchantName={merchantName}
          hasMoreProducts={Boolean(nextCursors.products)}
          loadingMoreProducts={loadingMoreKey === "products"}
          onLoadMoreProducts={() => void handleLoadMoreResource("products")}
          windowValue={dashboardWindow}
          onWindowChange={setDashboardWindow}
          onRefresh={retryWorkspaceLoad}
          onNavigate={onNavigate}
        />
      );
    else if (section === "merchants")
      page = (
        <MerchantsPage
          merchants={enrichedMerchants}
          access={access}
          liveUserId={liveUser?.id}
          memberMerchantIds={memberMerchantIds}
          searchSeed={searchSeed}
          hasMoreMerchants={Boolean(nextCursors.merchants)}
          loadingMoreMerchants={loadingMoreKey === "merchants"}
          onLoadMoreMerchants={() => void handleLoadMoreResource("merchants")}
          onMerchantUpdated={updateMerchant}
          onNotify={notify}
        />
      );
    else if (section === "clearance")
      page = isPlatform ? (
        <ProductPage
          mode="clearance"
          products={products}
          merchantId={currentMerchant?.id}
          access={access}
          memberMerchantIds={memberMerchantIds}
          isPlatform={isPlatform}
          searchSeed={searchSeed}
          hasMoreProducts={Boolean(nextCursors.products)}
          loadingMoreProducts={loadingMoreKey === "products"}
          onLoadMoreProducts={() => void handleLoadMoreResource("products")}
          onSave={saveProduct}
          onStatus={updateStatus}
          onProductUpdated={updateProduct}
          onNotify={notify}
          onNavigate={onNavigate}
        />
      ) : (
        <ClearanceLotsPage
          merchantId={currentMerchant?.id}
          merchantState={currentMerchant?.state}
          products={merchantProducts}
          access={access}
          onRefreshProducts={refreshMerchantProducts}
          onNotify={notify}
        />
      );
    else if (section === "wholesale" || section === "products")
      page = isPlatform ? (
        <ProductPage
          mode={section === "wholesale" ? "wholesale" : "all"}
          products={products}
          access={access}
          memberMerchantIds={memberMerchantIds}
          isPlatform
          searchSeed={searchSeed}
          hasMoreProducts={Boolean(nextCursors.products)}
          loadingMoreProducts={loadingMoreKey === "products"}
          onLoadMoreProducts={() => void handleLoadMoreResource("products")}
          onSave={saveProduct}
          onStatus={updateStatus}
          onProductUpdated={updateProduct}
          onNotify={notify}
          onNavigate={onNavigate}
        />
      ) : (
        <OffersPage
          products={merchantProducts}
          merchantId={currentMerchant?.id}
          merchantName={merchantName}
          merchantState={currentMerchant?.state}
          access={access}
          onProductsChange={(next) => replaceMerchantProducts(merchantId, next)}
          onRefreshProducts={refreshMerchantProducts}
          onStatus={updateStatus}
          onNotify={notify}
        />
      );
    else if (section === "orders")
      page = isPlatform ? (
        <OrdersPage
          orders={orderList}
          products={products}
          merchantName={merchantName}
          isPlatform
          searchSeed={searchSeed}
          hasMoreOrders={Boolean(nextCursors.orders)}
          loadingMoreOrders={loadingMoreKey === "orders"}
          onLoadMoreOrders={() => void handleLoadMoreResource("orders")}
          onOrderRefreshed={updateOrder}
          onNotify={notify}
        />
      ) : (
        <ShippingPage
          orders={orderList.filter(isOrderPaidActive)}
          products={products}
          merchantId={currentMerchant?.id}
          access={access}
          onOrderChange={updateOrder}
          onNotify={notify}
        />
      );
    else if (section === "quotes")
      page = isPlatform ? (
        <QuotesPage
          quotes={quoteList}
          hasMoreQuotes={Boolean(nextCursors.quotes)}
          loadingMoreQuotes={loadingMoreKey === "quotes"}
          onLoadMoreQuotes={() => void handleLoadMoreResource("quotes")}
          onNotify={notify}
        />
      ) : (
        <InquiriesPage
          quotes={quoteList}
          products={products}
          access={access}
          merchantName={merchantName}
          onQuoteChange={updateQuote}
          onNotify={notify}
        />
      );
    else if (section === "inventory")
      page = (
        <InventoryPage
          products={merchantProducts}
          merchantId={currentMerchant?.id}
          access={access}
          hasMoreProducts={Boolean(nextCursors.products)}
          loadingMoreProducts={loadingMoreKey === "products"}
          onLoadMoreProducts={() => void handleLoadMoreResource("products")}
          onProductUpdated={updateProduct}
          onNotify={notify}
        />
      );
    else if (section === "suppliers" && !isPlatform)
      page = (
        <SuppliersPage
          merchantId={currentMerchant?.id}
          access={access}
          onNotify={notify}
        />
      );
    else if (section === "aftersales")
      page = isPlatform ? (
        <AfterSalesPage
          isPlatform={isPlatform}
          items={afterSalesList}
          access={access}
          liveUserId={liveUser?.id}
          memberMerchantIds={memberMerchantIds}
          hasMoreAfterSales={Boolean(nextCursors.afterSales)}
          loadingMoreAfterSales={loadingMoreKey === "afterSales"}
          onLoadMoreAfterSales={() => void handleLoadMoreResource("afterSales")}
          onAfterSalesUpdated={updateAfterSales}
          onNavigate={onNavigate}
          onNotify={notify}
        />
      ) : (
        <MerchantAfterSalesPage
          merchantId={currentMerchant?.id}
          fallbackItems={afterSalesList}
          access={access}
          onRefreshAfterSales={refreshMerchantAfterSales}
          onNotify={notify}
        />
      );
    else if (section === "finance" && isPlatform)
      page = (
        <PlatformFinancePage
          key={getAccessEpochKey(access)}
          merchants={enrichedMerchants}
          orders={orderList}
          access={access}
          liveUserId={liveUser?.id}
          memberMerchantIds={memberMerchantIds}
          onNotify={notify}
          onFinanceMutated={syncAfterFinanceAction}
        />
      );
    else if (section === "permissions")
      page = (
        <PermissionsPage
          access={access}
          isPlatform={isPlatform}
          liveUser={liveUser}
          merchantId={currentMerchant?.id}
          merchants={enrichedMerchants}
          onNotify={notify}
        />
      );
    else
      page = isPlatform ? (
        <SettingsPage
          isPlatform={isPlatform}
          liveUser={liveUser}
          merchantId={currentMerchant?.id}
          access={access}
          merchantName={merchantName}
          shopInfo={shopInfo}
          onNotify={notify}
        />
      ) : (
        <StoreSettingsPage
          merchantId={currentMerchant?.id}
          merchantName={merchantName}
          merchantState={currentMerchant?.state}
          liveUser={liveUser}
          shopInfo={shopInfo}
          access={access}
          onShopSaved={setShopInfo}
          onNotify={notify}
        />
      );

    if (isPlatform) {
      const pendingCounts = computePlatformPendingCounts({
        dashboardSummary, enrichedMerchants, products, pendingOrderCount, afterSalesList, isLive: api.isLive(),
      });
      return (
        <Shell
          workspace={workspace}
          section={section}
          access={access}
          merchantName={merchantName}
          userName={userName}
          userRoleLabel={userRoleLabel}
          pendingOrderCount={pendingOrderCount}
          pendingCounts={pendingCounts}
          products={products}
          orders={orderList}
          merchants={enrichedMerchants}
          availableWorkspaces={availableWorkspaces}
          onWorkspaceChange={changeWorkspace}
          onSectionChange={setSection}
          onQuickSearchSelect={handleQuickSearchSelect}
          onLogout={api.isLive() ? () => void handleLogout() : undefined}
        >
          <QueryErrorBanner
            error={workspaceLoadError}
            title="工作台数据加载异常"
            onRetry={retryWorkspaceLoad}
          />
          <div key={workspaceScopeKey}>{page}</div>
        </Shell>
      );
    }

    const multiMerchants = liveUser?.merchants ?? [];
    return (
      <SupplierShell
        section={section === "finance" ? "dashboard" : section}
        access={access}
        merchantName={merchantName}
        merchantState={api.isLive() ? currentMerchant?.state : undefined}
        merchantOwner={api.isLive() ? Boolean(currentMerchant?.owner) : false}
        sellerType={api.isLive() ? currentSellerType : undefined}
        merchants={api.isLive() ? multiMerchants : undefined}
        selectedMerchantId={currentMerchant?.id}
        onSelectMerchant={handleSelectMerchant}
        onMerchantResubmitted={api.isLive() ? handleMerchantResubmitted : undefined}
        onNotify={api.isLive() ? notify : undefined}
        userName={userName}
        userRoleLabel={userRoleLabel}
        pendingOrderCount={pendingOrderCount}
        products={merchantProducts}
        orders={orderList}
        availableWorkspaces={availableWorkspaces}
        onWorkspaceChange={changeWorkspace}
        onSectionChange={setSection}
        onLogout={api.isLive() ? () => void handleLogout() : undefined}
      >
        <QueryErrorBanner
          error={workspaceLoadError}
          title="店铺工作台数据加载异常"
          onRetry={retryWorkspaceLoad}
        />
        <div key={workspaceScopeKey}>{page}</div>
      </SupplierShell>
    );
  }, [
    workspace, workspaceScopeKey, section, dashboardWindow, products, demoMerchantName,
    enrichedMerchants, orderList, quoteList, afterSalesList, dashboardSummary, shopInfo,
    liveUser, access, currentMerchant, searchSeed, nextCursors, loadingMoreKey, workspaceLoadError,
    availableWorkspaces, changeWorkspace, handleSelectMerchant, handleMerchantResubmitted, handleLoadMoreResource,
    handleLogout, handleQuickSearchSelect, retryWorkspaceLoad, notify, saveProduct, updateStatus,
    updateQuote, updateOrder, updateMerchant, updateProduct, replaceMerchantProducts, updateAfterSales,
    syncAfterFinanceAction, refreshMerchantProducts, refreshMerchantAfterSales, setShopInfo,
  ]);

  if (api.isLive() && workspace === "buyer" && healthChecking) {
    return <WorkspaceLoadingFallback />;
  }
  if (api.isLive() && workspace === "buyer" && pcStorefrontEnabled) {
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
  if (api.isLive() && sessionChecking) {
    return <WorkspaceLoadingFallback />;
  }
  if (api.isLive() && !liveUser) {
    return (
      <>
        <Suspense fallback={<WorkspaceLoadingFallback />}>
          <LiveLogin
            onGoStorefront={
              pcStorefrontEnabled ? () => changeWorkspace("buyer") : undefined
            }
            onLoggedIn={(user, registered) => {
              bumpWorkspaceEpoch();
              clearLiveDatasets();
              setLiveUser(user);
              setSelectedMerchantId(pickPreferredMerchant(user.merchants)?.id ?? "");
              setSection("dashboard");
              const allowedBackoffice = backofficeWorkspacesForUser(user);
              const candidateWs = allowedBackoffice.includes(workspace)
                ? workspace
                : defaultWorkspaceForUser(user);
              const nextWs =
                !pcStorefrontEnabled && candidateWs === "buyer"
                  ? (allowedBackoffice[0] ?? "platform")
                  : candidateWs;
              syncHashForWorkspace(nextWs);
              setWorkspace(nextWs);
              if (registered) {
                notify("账号注册成功", "success");
              }
            }}
          />
        </Suspense>
        <Toasts messages={toastMessages} />
      </>
    );
  }
  if (
    api.isLive() &&
    liveUser &&
    backofficeWorkspacesForUser(liveUser).length === 0
  ) {
    return (
      <>
        <Suspense fallback={<WorkspaceLoadingFallback />}>
          <LiveOnboarding
            user={liveUser}
            allowMerchantApply={
              !allowedSellerTypes ||
              allowedSellerTypes.some((t) => t !== "SELF_OPERATED")
            }
            onGoStorefront={
              pcStorefrontEnabled ? () => changeWorkspace("buyer") : undefined
            }
            onRefreshUser={(next) => {
              bumpWorkspaceEpoch();
              setLiveUser(next);
              setSelectedMerchantId(pickPreferredMerchant(next.merchants)?.id ?? "");
              const allowed = backofficeWorkspacesForUser(next);
              if (allowed.length > 0) {
                setSection("dashboard");
                syncHashForWorkspace(allowed[0]);
                setWorkspace(allowed[0]);
              }
            }}
            onLogout={() => void handleLogout()}
            onNotify={notify}
          />
        </Suspense>
        <Toasts messages={toastMessages} />
      </>
    );
  }
  if (api.isLive() && liveLoading) {
    return <WorkspaceLoadingFallback />;
  }
  return (
    <>
      <div className="app-root" key={workspaceScopeKey}>
        <Suspense fallback={<WorkspaceLoadingFallback />}>{content}</Suspense>
      </div>
      <Toasts messages={toastMessages} />
    </>
  );
}
