import type { ReactNode } from "react";
import { EmptyState, QueryErrorBanner } from "../components/ui";
import { canSeeSection, type AccessContext } from "../domain/accessControl";
import { isOrderPaidActive } from "../domain/orderModel";
import type { PagedResourceKey } from "../hooks/useWorkspaceDatasets";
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
  ClearanceLotsPage,
  InquiriesPage,
  InventoryPage,
  MerchantAfterSalesPage,
  MerchantDashboardPage,
  MerchantsPage,
  OffersPage,
  PermissionsPage,
  ShippingPage,
  StoreSettingsPage,
  SupplierShell,
  SuppliersPage,
} from "./workspaceLazyPages";

export interface MerchantWorkspaceContentProps {
  workspaceScopeKey: string;
  section: PlatformSection;
  access: AccessContext;
  liveUser: LiveUser | null;
  currentMerchant: LiveUser["merchants"][number] | undefined;
  merchantId: string;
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
  renderDashboardPage?: (
    onNavigate: (next: PlatformSection) => void,
  ) => ReactNode;
  onSelectMerchant: (nextMerchantId: string) => void;
  onMerchantResubmitted?: (updatedUser: LiveUser) => void;
  onWorkspaceChange: (next: Workspace) => void;
  onSectionChange: (next: PlatformSection) => void;
  onDashboardWindowChange: (next: "7d" | "30d") => void;
  onLogout?: () => void;
  onRetryLoad: () => void;
  onLoadMoreResource: (key: PagedResourceKey) => void;
  onRefreshMerchantProducts: () => Promise<void>;
  onRefreshMerchantAfterSales: () => Promise<void>;
  onUpdateStatus: (product: Product, status: ProductStatus) => Promise<boolean>;
  onUpdateQuote: (quote: Quote) => void;
  onUpdateOrder: (order: Order) => void;
  onUpdateMerchant: (merchant: Merchant) => void;
  onUpdateProduct: (product: Product) => void;
  onReplaceMerchantProducts: (merchantId: string, next: Product[]) => void;
  onShopSaved: (shop: ShopInfo | null) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 商家店铺工作台视图装配与模块权限守卫组件 */
export function MerchantWorkspaceContent(props: MerchantWorkspaceContentProps) {
  const {
    workspaceScopeKey,
    section,
    access,
    liveUser,
    currentMerchant,
    merchantId,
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
    renderDashboardPage,
    onSelectMerchant,
    onMerchantResubmitted,
    onWorkspaceChange,
    onSectionChange,
    onDashboardWindowChange,
    onLogout,
    onRetryLoad,
    onLoadMoreResource,
    onRefreshMerchantProducts,
    onRefreshMerchantAfterSales,
    onUpdateStatus,
    onUpdateQuote,
    onUpdateOrder,
    onUpdateMerchant,
    onUpdateProduct,
    onReplaceMerchantProducts,
    onShopSaved,
    onNotify,
  } = props;

  const onNavigate = (next: PlatformSection) => {
    if (!canSeeSection("merchant", next, access)) {
      onNotify("当前角色没有该模块的访问权限", "warning");
      return;
    }
    onSectionChange(next);
  };

  const sectionPermitted = canSeeSection("merchant", section, access);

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
    page = renderDashboardPage ? (
      renderDashboardPage(onNavigate)
    ) : (
      <MerchantDashboardPage
        products={merchantProducts}
        orders={orderList}
        quotes={quoteList}
        afterSales={afterSalesList}
        summary={
          dashboardSummary?.scope === "merchant" &&
          dashboardSummary.merchantId === merchantId
            ? dashboardSummary
            : null
        }
        access={access}
        userName={userName}
        merchantName={merchantName}
        hasMoreProducts={Boolean(nextCursors.products)}
        loadingMoreProducts={loadingMoreKey === "products"}
        onLoadMoreProducts={() => onLoadMoreResource("products")}
        windowValue={dashboardWindow}
        onWindowChange={onDashboardWindowChange}
        onRefresh={onRetryLoad}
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
      <ClearanceLotsPage
        merchantId={currentMerchant?.id}
        merchantState={currentMerchant?.state}
        products={merchantProducts}
        access={access}
        onRefreshProducts={onRefreshMerchantProducts}
        onNotify={onNotify}
      />
    );
  } else if (section === "wholesale" || section === "products") {
    page = (
      <OffersPage
        products={merchantProducts}
        merchantId={currentMerchant?.id}
        merchantName={merchantName}
        merchantState={currentMerchant?.state}
        access={access}
        onProductsChange={(next) => onReplaceMerchantProducts(merchantId, next)}
        onRefreshProducts={onRefreshMerchantProducts}
        onStatus={onUpdateStatus}
        onNotify={onNotify}
      />
    );
  } else if (section === "orders") {
    page = (
      <ShippingPage
        orders={orderList.filter(isOrderPaidActive)}
        products={products}
        merchantId={currentMerchant?.id}
        access={access}
        onOrderChange={onUpdateOrder}
        onNotify={onNotify}
      />
    );
  } else if (section === "quotes") {
    page = (
      <InquiriesPage
        quotes={quoteList}
        products={products}
        access={access}
        merchantName={merchantName}
        onQuoteChange={onUpdateQuote}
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
  } else if (section === "suppliers") {
    page = (
      <SuppliersPage
        merchantId={currentMerchant?.id}
        access={access}
        onNotify={onNotify}
      />
    );
  } else if (section === "aftersales") {
    page = (
      <MerchantAfterSalesPage
        merchantId={currentMerchant?.id}
        fallbackItems={afterSalesList}
        access={access}
        onRefreshAfterSales={onRefreshMerchantAfterSales}
        onNotify={onNotify}
      />
    );
  } else if (section === "permissions") {
    page = (
      <PermissionsPage
        access={access}
        isPlatform={false}
        liveUser={liveUser}
        merchantId={currentMerchant?.id}
        merchants={enrichedMerchants}
        onNotify={onNotify}
      />
    );
  } else {
    page = (
      <StoreSettingsPage
        merchantId={currentMerchant?.id}
        merchantName={merchantName}
        merchantState={currentMerchant?.state}
        liveUser={liveUser}
        shopInfo={shopInfo}
        access={access}
        onShopSaved={onShopSaved}
        onNotify={onNotify}
      />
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
      sellerType={api.isLive() ? currentMerchant?.sellerType : undefined}
      merchants={api.isLive() ? multiMerchants : undefined}
      selectedMerchantId={currentMerchant?.id}
      onSelectMerchant={onSelectMerchant}
      onMerchantResubmitted={onMerchantResubmitted}
      onNotify={api.isLive() ? onNotify : undefined}
      userName={userName}
      userRoleLabel={userRoleLabel}
      pendingOrderCount={pendingOrderCount}
      products={merchantProducts}
      orders={orderList}
      availableWorkspaces={availableWorkspaces}
      onWorkspaceChange={onWorkspaceChange}
      onSectionChange={onSectionChange}
      onLogout={onLogout}
    >
      <QueryErrorBanner
        error={workspaceLoadError}
        title="店铺工作台数据加载异常"
        onRetry={onRetryLoad}
      />
      <div key={workspaceScopeKey}>{page}</div>
    </SupplierShell>
  );
}
