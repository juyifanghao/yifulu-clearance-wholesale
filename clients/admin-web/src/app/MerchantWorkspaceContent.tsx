import { Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import { ShopOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Empty, Select, Space, Tag } from "antd";
import { MerchantResubmitModal } from "../components/MerchantResubmitModal";
import { ConsoleLayout } from "../components/console/ConsoleLayout";
import {
  canReadWorkspaceResource,
  canSeeSection,
  type AccessContext,
} from "../domain/accessControl";
import { pickPreferredMerchant } from "../domain/merchantEntry";
import { isOrderPaidActive } from "../domain/orderModel";
import type { PagedResourceKey } from "../hooks/useWorkspaceDatasets";
import {
  MERCHANT_SELLER_TYPE_META,
  normalizeMerchantSellerType,
  useMerchantDashboardSummaryQuery,
  useMerchantQualificationQuery,
} from "../queries/merchantQueries";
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
import { createQuickSearchSeed } from "./AppWorkspaceHelpers";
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
  SuppliersPage,
  WorkspaceLoadingFallback,
} from "./workspaceLazyPages";

const MERCHANT_STATE_NOTICE: Readonly<Record<string, string>> = {
  APPLIED:
    "您的商家入驻正在等待平台审核，审核通过后店铺与商品即可公开销售。",
  SUSPENDED: "当前店铺已暂停营业，请联系平台运营恢复。",
  REJECTED: "商家入驻申请未通过，请核对资料后重新提交。",
};

function merchantOptionSuffix(state?: string): string {
  if (!state || state === "ACTIVE") return "";
  if (state === "SUSPENDED") return "（已暂停）";
  if (state === "APPLIED") return "（待审核）";
  if (state === "REJECTED") return "（已驳回）";
  return "";
}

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
  pendingOrderCount?: number;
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

/**
 * 商家店铺工作台视图装配与模块权限守卫组件（ConsoleLayout 千牛橙 #ff5000 主题）：
 * - 统一承载多店铺切换器、卖家主体标签、入驻驳回重新提审横幅与轻量 `dashboardSummary` 待办角标；
 * - 核心商品与设置页走 `merchantQueries` TanStack Query 缓存，存量运营页保持 100% 兼容渲染。
 */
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
    dashboardWindow,
    products,
    merchantProducts,
    enrichedMerchants,
    orderList,
    quoteList,
    afterSalesList,
    dashboardSummary,
    shopInfo,
    searchSeed: externalSearchSeed,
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

  const [resubmitOpen, setResubmitOpen] = useState(false);
  const [quickSearchSeed, setQuickSearchSeed] = useState<SearchSeed | null>(null);
  const searchSeed = quickSearchSeed ?? externalSearchSeed;

  const effectiveSection: PlatformSection =
    section === "finance" ? "dashboard" : section;

  const canReadDashboard = canReadWorkspaceResource(access, "dashboard");
  const summaryQuery = useMerchantDashboardSummaryQuery(
    liveUser?.id,
    merchantId,
    dashboardWindow,
    canReadDashboard,
  );

  const resolvedSummary = useMemo(() => {
    if (
      summaryQuery.data?.scope === "merchant" &&
      (!summaryQuery.data.merchantId || summaryQuery.data.merchantId === merchantId)
    ) {
      return summaryQuery.data;
    }
    if (
      dashboardSummary?.scope === "merchant" &&
      dashboardSummary.merchantId === merchantId
    ) {
      return dashboardSummary;
    }
    return null;
  }, [dashboardSummary, merchantId, summaryQuery.data]);

  const merchantState = currentMerchant?.state;
  const merchantOwner = Boolean(currentMerchant?.owner);
  const isRejected = merchantState === "REJECTED";
  const qualificationQuery = useMerchantQualificationQuery(
    liveUser?.id,
    currentMerchant?.id,
    isRejected && Boolean(currentMerchant?.id),
  );
  const rejectionReason = qualificationQuery.data?.reason ?? "";

  const handleQuickSearchSelect = useCallback(
    (target: PlatformSection, keyword: string) => {
      setQuickSearchSeed(createQuickSearchSeed(target, keyword));
    },
    [],
  );

  const onNavigate = useCallback(
    (next: PlatformSection) => {
      if (!canSeeSection("merchant", next, access)) {
        onNotify("当前角色没有该模块的访问权限", "warning");
        return;
      }
      onSectionChange(next);
    },
    [access, onNotify, onSectionChange],
  );

  const sectionPermitted = canSeeSection("merchant", effectiveSection, access);

  let page: ReactNode;
  if (!sectionPermitted) {
    page = (
      <Card className="border-line shadow-card">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <div className="space-y-1 py-2">
              <div className="text-console font-semibold text-ink-primary">
                暂无该模块访问权限
              </div>
              <div className="text-dense text-ink-muted">
                当前账号角色未被授予此模块的读取权限，请从左侧菜单选择已授权模块。
              </div>
            </div>
          }
        />
      </Card>
    );
  } else if (effectiveSection === "dashboard") {
    page = renderDashboardPage ? (
      renderDashboardPage(onNavigate)
    ) : (
      <MerchantDashboardPage
        liveUserId={liveUser?.id}
        merchantId={merchantId}
        products={merchantProducts}
        orders={orderList}
        quotes={quoteList}
        afterSales={afterSalesList}
        summary={resolvedSummary}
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
  } else if (effectiveSection === "merchants") {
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
  } else if (effectiveSection === "clearance") {
    page = (
      <ClearanceLotsPage
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        merchantState={currentMerchant?.state}
        products={merchantProducts}
        access={access}
        onRefreshProducts={onRefreshMerchantProducts}
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "wholesale" || effectiveSection === "products") {
    page = (
      <OffersPage
        liveUserId={liveUser?.id}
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
  } else if (effectiveSection === "orders") {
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
  } else if (effectiveSection === "quotes") {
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
  } else if (effectiveSection === "inventory") {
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
  } else if (effectiveSection === "suppliers") {
    page = (
      <SuppliersPage
        merchantId={currentMerchant?.id}
        access={access}
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "aftersales") {
    page = (
      <MerchantAfterSalesPage
        merchantId={currentMerchant?.id}
        access={access}
        onRefreshAfterSales={onRefreshMerchantAfterSales}
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "permissions") {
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
  const showMerchantSwitcher = multiMerchants.length > 1;
  const activeMerchantValue =
    currentMerchant?.id ?? pickPreferredMerchant(multiMerchants)?.id ?? "";

  const sellerBadge = currentMerchant?.sellerType
    ? MERCHANT_SELLER_TYPE_META[
        normalizeMerchantSellerType(currentMerchant.sellerType)
      ]
    : undefined;

  const stateNotice =
    merchantState && merchantState !== "ACTIVE"
      ? (MERCHANT_STATE_NOTICE[merchantState] ?? "当前店铺状态待核实")
      : "";

  const siderExtra = showMerchantSwitcher ? (
    <Select
      value={activeMerchantValue}
      onChange={onSelectMerchant}
      aria-label="切换当前经营店铺"
      className="w-full"
      suffixIcon={<ShopOutlined />}
      options={multiMerchants.map((shop) => ({
        value: shop.id,
        label: `${shop.name}${merchantOptionSuffix(shop.state)}`,
      }))}
    />
  ) : undefined;

  const headerExtra = sellerBadge ? (
    <Tag
      color={sellerBadge.color}
      variant="filled"
      className="m-0 font-medium"
      title="卖家类型"
    >
      {sellerBadge.label}
    </Tag>
  ) : undefined;

  const bannerNode =
    stateNotice || workspaceLoadError ? (
      <Space orientation="vertical" size={8} className="w-full">
        {stateNotice && (
          <Alert
            type={
              isRejected || merchantState === "SUSPENDED" ? "error" : "warning"
            }
            showIcon
            title={stateNotice}
            description={
              isRejected && (rejectionReason || !merchantOwner) ? (
                <div className="space-y-1 text-dense">
                  {rejectionReason && <div>审核意见：{rejectionReason}</div>}
                  {!merchantOwner && (
                    <div>请联系店铺主账号修改并重新提交资料</div>
                  )}
                </div>
              ) : undefined
            }
            action={
              isRejected && merchantOwner && currentMerchant?.id ? (
                <Button
                  size="small"
                  danger
                  onClick={() => setResubmitOpen(true)}
                >
                  修改并重新提交资料
                </Button>
              ) : undefined
            }
          />
        )}
        {workspaceLoadError && (
          <Alert
            type="warning"
            showIcon
            title="店铺工作台数据加载异常"
            description={workspaceLoadError.message}
            action={
              <Button size="small" onClick={onRetryLoad}>
                重新加载
              </Button>
            }
          />
        )}
      </Space>
    ) : undefined;

  return (
    <>
      <ConsoleLayout
        surface="merchant"
        section={effectiveSection}
        access={access}
        merchantName={merchantName}
        userName={merchantName || userName}
        userRoleLabel={userRoleLabel}
        dashboardSummary={resolvedSummary}
        products={merchantProducts}
        orders={orderList}
        availableWorkspaces={availableWorkspaces}
        onWorkspaceChange={onWorkspaceChange}
        onSectionChange={(next) => {
          if (next !== "finance") onSectionChange(next);
        }}
        onQuickSearchSelect={handleQuickSearchSelect}
        onLogout={onLogout}
        siderExtra={siderExtra}
        headerExtra={headerExtra}
        banner={bannerNode}
      >
        <div key={workspaceScopeKey}>
          <Suspense fallback={<WorkspaceLoadingFallback />}>{page}</Suspense>
        </div>
      </ConsoleLayout>

      {isRejected && merchantOwner && currentMerchant?.id && (
        <MerchantResubmitModal
          open={resubmitOpen}
          merchantId={currentMerchant.id}
          merchantName={merchantName}
          onClose={() => setResubmitOpen(false)}
          onApplied={(updatedUser) => {
            setResubmitOpen(false);
            onMerchantResubmitted?.(updatedUser);
          }}
          onNotify={onNotify}
        />
      )}
    </>
  );
}
