import type { ReactNode } from "react";
import { EmptyState, QueryErrorBanner, Shell } from "../components/ui";
import {
  canSeeSection,
  getAccessEpochKey,
  type AccessContext,
} from "../domain/accessControl";
import {
  computePlatformPendingCounts,
  type PagedResourceKey,
} from "../hooks/useWorkspaceDatasets";
import { api } from "../services/api";
import type {
  AfterSalesItem,
  DashboardSummary,
  LiveUser,
  Merchant,
  Order,
  PlatformSection,
  Product,
  ProductStatus,
  Quote,
  SearchSeed,
  ShopInfo,
  ToastMessage,
  Workspace,
} from "../types";
import type { QueryErrorInfo } from "../utils/useRequestEpoch";
import {
  AfterSalesPage,
  InventoryPage,
  MerchantsPage,
  OrdersPage,
  PermissionsPage,
  PlatformDashboard,
  PlatformFinancePage,
  ProductPage,
  QuotesPage,
  SettingsPage,
} from "./workspaceLazyPages";

export interface PlatformWorkspaceContentProps {
  workspaceScopeKey: string;
  section: PlatformSection;
  access: AccessContext;
  liveUser: LiveUser | null;
  currentMerchant: LiveUser["merchants"][number] | undefined;
  merchantName: string;
  userName: string;
  userRoleLabel: string;
  memberMerchantIds: string[];
  pendingOrderCount: number;
  dashboardWindow: "7d" | "30d";
  products: Product[];
  merchantProducts: Product[];
  enrichedMerchants: Merchant[];
  orderList: Order[];
  quoteList: Quote[];
  afterSalesList: AfterSalesItem[];
  dashboardSummary: DashboardSummary | null;
  shopInfo: ShopInfo | null;
  searchSeed: SearchSeed | null;
  nextCursors: Partial<Record<PagedResourceKey, string | null>>;
  loadingMoreKey: PagedResourceKey | null;
  workspaceLoadError: QueryErrorInfo | null;
  availableWorkspaces: Workspace[];
  onWorkspaceChange: (next: Workspace) => void;
  onSectionChange: (next: PlatformSection) => void;
  onDashboardWindowChange: (next: "7d" | "30d") => void;
  onQuickSearchSelect: (target: PlatformSection, keyword: string) => void;
  onLogout?: () => void;
  onRetryLoad: () => void;
  onLoadMoreResource: (key: PagedResourceKey) => void;
  onSaveProduct: (product: Product) => void;
  onUpdateStatus: (product: Product, status: ProductStatus) => Promise<boolean>;
  onUpdateOrder: (order: Order) => void;
  onUpdateMerchant: (merchant: Merchant) => void;
  onUpdateProduct: (product: Product) => void;
  onUpdateAfterSales: (item: AfterSalesItem) => void;
  onSyncAfterFinanceAction: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 平台管理端视图装配与模块权限守卫组件 */
export function PlatformWorkspaceContent(props: PlatformWorkspaceContentProps) {
  const {
    workspaceScopeKey,
    section,
    access,
    liveUser,
    currentMerchant,
    merchantName,
    userName,
    userRoleLabel,
    memberMerchantIds,
    pendingOrderCount,
    dashboardWindow,
    products,
    merchantProducts,
    enrichedMerchants,
    orderList,
    quoteList,
    afterSalesList,
    dashboardSummary,
    shopInfo,
    searchSeed,
    nextCursors,
    loadingMoreKey,
    workspaceLoadError,
    availableWorkspaces,
    onWorkspaceChange,
    onSectionChange,
    onDashboardWindowChange,
    onQuickSearchSelect,
    onLogout,
    onRetryLoad,
    onLoadMoreResource,
    onSaveProduct,
    onUpdateStatus,
    onUpdateOrder,
    onUpdateMerchant,
    onUpdateProduct,
    onUpdateAfterSales,
    onSyncAfterFinanceAction,
    onNotify,
  } = props;

  const onNavigate = (next: PlatformSection) => {
    if (!canSeeSection("platform", next, access)) {
      onNotify("当前角色没有该模块的访问权限", "warning");
      return;
    }
    onSectionChange(next);
  };

  const sectionPermitted = canSeeSection("platform", section, access);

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
  } else if (section === "dashboard") {
    page = (
      <PlatformDashboard
        products={products}
        orders={orderList}
        merchants={enrichedMerchants}
        afterSales={afterSalesList}
        summary={
          dashboardSummary?.scope === "platform" ? dashboardSummary : null
        }
        access={access}
        windowValue={dashboardWindow}
        onWindowChange={api.isLive() ? onDashboardWindowChange : undefined}
        onNavigate={onNavigate}
      />
    );
  } else if (section === "merchants") {
    page = (
      <MerchantsPage
        merchants={enrichedMerchants}
        access={access}
        liveUserId={liveUser?.id}
        memberMerchantIds={memberMerchantIds}
        searchSeed={searchSeed}
        hasMoreMerchants={Boolean(nextCursors.merchants)}
        loadingMoreMerchants={loadingMoreKey === "merchants"}
        onLoadMoreMerchants={() => onLoadMoreResource("merchants")}
        onMerchantUpdated={onUpdateMerchant}
        onNotify={onNotify}
      />
    );
  } else if (section === "clearance") {
    page = (
      <ProductPage
        mode="clearance"
        products={products}
        merchantId={currentMerchant?.id}
        access={access}
        memberMerchantIds={memberMerchantIds}
        isPlatform
        searchSeed={searchSeed}
        hasMoreProducts={Boolean(nextCursors.products)}
        loadingMoreProducts={loadingMoreKey === "products"}
        onLoadMoreProducts={() => onLoadMoreResource("products")}
        onSave={onSaveProduct}
        onStatus={onUpdateStatus}
        onProductUpdated={onUpdateProduct}
        onNotify={onNotify}
        onNavigate={onNavigate}
      />
    );
  } else if (section === "wholesale" || section === "products") {
    page = (
      <ProductPage
        mode={section === "wholesale" ? "wholesale" : "all"}
        products={products}
        access={access}
        memberMerchantIds={memberMerchantIds}
        isPlatform
        searchSeed={searchSeed}
        hasMoreProducts={Boolean(nextCursors.products)}
        loadingMoreProducts={loadingMoreKey === "products"}
        onLoadMoreProducts={() => onLoadMoreResource("products")}
        onSave={onSaveProduct}
        onStatus={onUpdateStatus}
        onProductUpdated={onUpdateProduct}
        onNotify={onNotify}
        onNavigate={onNavigate}
      />
    );
  } else if (section === "orders") {
    page = (
      <OrdersPage
        orders={orderList}
        products={products}
        merchantName={merchantName}
        isPlatform
        searchSeed={searchSeed}
        hasMoreOrders={Boolean(nextCursors.orders)}
        loadingMoreOrders={loadingMoreKey === "orders"}
        onLoadMoreOrders={() => onLoadMoreResource("orders")}
        onOrderRefreshed={onUpdateOrder}
        onNotify={onNotify}
      />
    );
  } else if (section === "quotes") {
    page = (
      <QuotesPage
        quotes={quoteList}
        hasMoreQuotes={Boolean(nextCursors.quotes)}
        loadingMoreQuotes={loadingMoreKey === "quotes"}
        onLoadMoreQuotes={() => onLoadMoreResource("quotes")}
        onNotify={onNotify}
      />
    );
  } else if (section === "inventory") {
    page = (
      <InventoryPage
        products={merchantProducts}
        merchantId={currentMerchant?.id}
        access={access}
        hasMoreProducts={Boolean(nextCursors.products)}
        loadingMoreProducts={loadingMoreKey === "products"}
        onLoadMoreProducts={() => onLoadMoreResource("products")}
        onProductUpdated={onUpdateProduct}
        onNotify={onNotify}
      />
    );
  } else if (section === "aftersales") {
    page = (
      <AfterSalesPage
        isPlatform
        items={afterSalesList}
        access={access}
        liveUserId={liveUser?.id}
        memberMerchantIds={memberMerchantIds}
        hasMoreAfterSales={Boolean(nextCursors.afterSales)}
        loadingMoreAfterSales={loadingMoreKey === "afterSales"}
        onLoadMoreAfterSales={() => onLoadMoreResource("afterSales")}
        onAfterSalesUpdated={onUpdateAfterSales}
        onNavigate={onNavigate}
        onNotify={onNotify}
      />
    );
  } else if (section === "finance") {
    page = (
      <PlatformFinancePage
        key={getAccessEpochKey(access)}
        merchants={enrichedMerchants}
        orders={orderList}
        access={access}
        liveUserId={liveUser?.id}
        memberMerchantIds={memberMerchantIds}
        onNotify={onNotify}
        onFinanceMutated={onSyncAfterFinanceAction}
      />
    );
  } else if (section === "permissions") {
    page = (
      <PermissionsPage
        access={access}
        isPlatform
        liveUser={liveUser}
        merchantId={currentMerchant?.id}
        merchants={enrichedMerchants}
        onNotify={onNotify}
      />
    );
  } else {
    page = (
      <SettingsPage
        isPlatform
        liveUser={liveUser}
        merchantId={currentMerchant?.id}
        access={access}
        merchantName={merchantName}
        shopInfo={shopInfo}
        onNotify={onNotify}
      />
    );
  }

  const pendingCounts = computePlatformPendingCounts({
    dashboardSummary,
    enrichedMerchants,
    products,
    pendingOrderCount,
    afterSalesList,
    isLive: api.isLive(),
  });

  return (
    <Shell
      workspace="platform"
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
      onWorkspaceChange={onWorkspaceChange}
      onSectionChange={onSectionChange}
      onQuickSearchSelect={onQuickSearchSelect}
      onLogout={onLogout}
    >
      <QueryErrorBanner
        error={workspaceLoadError}
        title="工作台数据加载异常"
        onRetry={onRetryLoad}
      />
      <div key={workspaceScopeKey}>{page}</div>
    </Shell>
  );
}
