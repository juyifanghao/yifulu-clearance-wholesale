import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueries } from "@tanstack/react-query";
import { ShopOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Empty, Select, Space, Tag } from "antd";
import { MerchantResubmitModal } from "../components/MerchantResubmitModal";
import { ConsoleLayout } from "../components/console/ConsoleLayout";
import {
  canReadWorkspaceResource,
  canSeeSection,
  hasPermission,
  type AccessContext,
} from "../domain/accessControl";
import { pickPreferredMerchant } from "../domain/merchantEntry";
import {
  isClearanceSceneEnabled,
  isSectionEnabledByScenes,
  isWholesaleSceneEnabled,
} from "../domain/navigation";
import { useAppQueryClient } from "../hooks/useAppQueryClient";
import {
  MERCHANT_SELLER_TYPE_META,
  flattenInfinitePages,
  isForbiddenQueryError,
  merchantQueryKeys,
  normalizeMerchantSellerType,
  useMerchantDashboardSummaryQuery,
  useMerchantOrdersQuery,
  useMerchantQualificationQuery,
  useMerchantSceneCategoriesQuery,
  useMerchantStorefrontQuery,
} from "../queries/merchantQueries";
import { registerCategoryLabels } from "../utils/format";
import {
  searchPublishedCatalogQuickHits,
  usePlatformInventoryQuery,
} from "../queries/platform/platformCatalogQueries";
import { useGovernanceRolesQuery } from "../queries/platform/platformGovernanceQueries";
import { fetchShopSafe } from "../queries/platform/platformMerchantsQueries";
import type {
  LiveUser,
  MarketScene,
  PlatformSection,
  SearchSeed,
  ShopInfo,
  ToastMessage,
  Workspace,
} from "../types";
import {
  createQuickSearchSeed,
  resolveWorkspaceIdentity,
} from "./AppWorkspaceHelpers";
import type { AllowedSellerType } from "./useRuntimeHealth";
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

function doesSearchSeedMatchSection(
  seedSection: PlatformSection,
  activeSection: PlatformSection,
): boolean {
  if (seedSection === activeSection) return true;
  return (
    (seedSection === "products" && activeSection === "wholesale") ||
    (seedSection === "wholesale" && activeSection === "products")
  );
}

interface MerchantNavIntent {
  inquiryScene?: "quotes" | "appointments";
  appointmentTab?: string;
}

interface MerchantInquiryNavSeed {
  seq: number;
  scene?: "quotes" | "appointments";
  aptTab?: string;
}

const BUILTIN_MERCHANT_ROLE_CODES = new Set([
  "CATALOG",
  "FULFILLMENT",
  "AFTERSALES",
]);

export interface MerchantWorkspaceContentProps {
  workspaceScopeKey: string;
  section: PlatformSection;
  access: AccessContext;
  allowedSellerTypes?: readonly AllowedSellerType[];
  enabledScenes?: readonly MarketScene[];
  liveUser: LiveUser | null;
  currentMerchant: LiveUser["merchants"][number] | undefined;
  availableWorkspaces: Workspace[];
  onSelectMerchant: (nextMerchantId: string) => void;
  onMerchantResubmitted?: (updatedUser: LiveUser) => void;
  onWorkspaceChange: (next: Workspace) => void;
  onSectionChange: (next: PlatformSection) => void;
  onLogout?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 商家店铺工作台视图装配与模块权限守卫组件（ConsoleLayout 千牛橙 #ff5000 主题）：
 * - 彻底告别原 `useWorkspaceDatasets` 34+ props 巨石钻取，全部模块通过 `merchantQueries.ts` 按 `(userId, merchantId)` 自主订阅；
 * - 统一承载多店铺切换器、卖家主体标签、入驻驳回重新提审横幅与轻量 `dashboardSummary` 待办角标。
 */
export function MerchantWorkspaceContent({
  workspaceScopeKey,
  section,
  access,
  allowedSellerTypes,
  enabledScenes,
  liveUser,
  currentMerchant,
  availableWorkspaces,
  onSelectMerchant,
  onMerchantResubmitted,
  onWorkspaceChange,
  onSectionChange,
  onLogout,
  onNotify,
}: MerchantWorkspaceContentProps) {
  const queryClient = useAppQueryClient();
  const [dashboardWindow, setDashboardWindow] = useState<"7d" | "30d">("7d");
  const [resubmitOpen, setResubmitOpen] = useState(false);
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null);
  const [inquiryNavSeed, setInquiryNavSeed] =
    useState<MerchantInquiryNavSeed | null>(null);
  const [quickSearchActivated, setQuickSearchActivated] = useState(false);
  const [savedShopOverride, setSavedShopOverride] = useState<ShopInfo | null>(
    null,
  );
  const searchSeedSeqRef = useRef(0);
  const inquiryNavSeqRef = useRef(0);
  const pendingSearchTargetRef = useRef<PlatformSection | null>(null);

  const merchantId = currentMerchant?.id ?? "";
  const merchantState = currentMerchant?.state;
  const merchantOwner = Boolean(currentMerchant?.owner);
  const isRejected = merchantState === "REJECTED";
  const externalMerchantEntryEnabled =
    !allowedSellerTypes ||
    allowedSellerTypes.some((t) => t !== "SELF_OPERATED");
  const canResubmitMerchant =
    isRejected &&
    merchantOwner &&
    Boolean(currentMerchant?.id) &&
    externalMerchantEntryEnabled;

  const storefrontQuery = useMerchantStorefrontQuery(
    liveUser?.id,
    currentMerchant?.id,
    {
      fallbackSellerType: currentMerchant?.sellerType,
      fallbackName: currentMerchant?.name,
      merchantState,
      enabled: Boolean(currentMerchant?.id),
    },
  );

  // 仅当具备商品读权限时在工作区根部预注册自定义类目字典，避免在看板/订单页冷启动暴露 扩展类目（CODE）
  const canReadCatalogCategories = canReadWorkspaceResource(access, "products");
  const wholesaleCategoriesQuery = useMerchantSceneCategoriesQuery(
    liveUser?.id,
    currentMerchant?.id,
    "WHOLESALE",
    Boolean(
      liveUser?.id &&
        currentMerchant?.id &&
        canReadCatalogCategories &&
        isWholesaleSceneEnabled(enabledScenes),
    ),
  );
  const clearanceCategoriesQuery = useMerchantSceneCategoriesQuery(
    liveUser?.id,
    currentMerchant?.id,
    "CLEARANCE",
    Boolean(
      liveUser?.id &&
        currentMerchant?.id &&
        canReadCatalogCategories &&
        isClearanceSceneEnabled(enabledScenes),
    ),
  );
  const mergedCategories = useMemo(
    () => [
      ...(wholesaleCategoriesQuery.data ?? []),
      ...(clearanceCategoriesQuery.data ?? []),
    ],
    [wholesaleCategoriesQuery.data, clearanceCategoriesQuery.data],
  );
  const categoryLabels = useMemo(() => {
    if (mergedCategories.length === 0) return undefined;
    const map = new Map<string, string>();
    for (const item of mergedCategories) {
      const code = item.code?.trim().toUpperCase();
      const name = item.name?.trim();
      if (code && name) map.set(code, name);
    }
    return map;
  }, [mergedCategories]);
  useEffect(() => {
    if (mergedCategories.length > 0) {
      registerCategoryLabels(mergedCategories);
    }
  }, [mergedCategories]);

  const effectiveShopInfo: ShopInfo | null = useMemo(() => {
    if (
      merchantId &&
      savedShopOverride &&
      savedShopOverride.merchantId === merchantId
    ) {
      return savedShopOverride;
    }
    if (!storefrontQuery.data) return null;
    return {
      merchantId: storefrontQuery.data.merchantId,
      sellerType: storefrontQuery.data.sellerType,
      shopName: storefrontQuery.data.shopName,
      logoRef: storefrontQuery.data.logoRef,
      intro: storefrontQuery.data.intro,
      servicePhone: storefrontQuery.data.servicePhone,
      pickupAddress: storefrontQuery.data.pickupAddress,
      categories: storefrontQuery.data.categories,
    };
  }, [merchantId, savedShopOverride, storefrontQuery.data]);

  const canManageStaff = hasPermission(access, "merchant.staff.manage");
  const hasCustomMerchantRole =
    !merchantOwner &&
    Boolean(
      currentMerchant?.roles?.some(
        (code) => !BUILTIN_MERCHANT_ROLE_CODES.has(code),
      ),
    );
  const rolesQuery = useGovernanceRolesQuery(liveUser?.id, {
    isPlatform: false,
    merchantId: currentMerchant?.id,
    enabled: Boolean(currentMerchant?.id && canManageStaff && hasCustomMerchantRole),
  });
  const roleNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const role of rolesQuery.data?.roles ?? []) {
      if (role.code && role.name) {
        map.set(role.code, role.name);
      }
    }
    return map;
  }, [rolesQuery.data?.roles]);

  const identity = useMemo(
    () =>
      resolveWorkspaceIdentity({
        isPlatform: false,
        liveUser,
        currentMerchant,
        shopInfo: effectiveShopInfo,
        roleNameByCode,
      }),
    [liveUser, currentMerchant, effectiveShopInfo, roleNameByCode],
  );

  const effectiveSection: PlatformSection =
    section === "finance" ? "dashboard" : section;

  const canReadDashboard = canReadWorkspaceResource(access, "dashboard");
  const canReadProducts = canReadWorkspaceResource(access, "products");
  const canReadInventory = canReadWorkspaceResource(access, "inventory");
  const canReadOrders = canReadWorkspaceResource(access, "orders");

  const summaryQuery = useMerchantDashboardSummaryQuery(
    liveUser?.id,
    merchantId,
    dashboardWindow,
    Boolean(merchantId && canReadDashboard),
  );

  const resolvedSummary =
    Boolean(merchantId) &&
    summaryQuery.data?.scope === "merchant" &&
    (!summaryQuery.data.merchantId ||
      summaryQuery.data.merchantId === merchantId)
      ? summaryQuery.data
      : null;

  const handleRefreshDashboard = useCallback(async () => {
    if (!canReadDashboard || !merchantId) return;
    const result = await summaryQuery.refetch();
    if (result.isError && !isForbiddenQueryError(result.error)) {
      throw result.error ?? new Error("工作台看板摘要刷新失败");
    }
  }, [canReadDashboard, merchantId, summaryQuery]);

  const qualificationQuery = useMerchantQualificationQuery(
    liveUser?.id,
    currentMerchant?.id,
    isRejected && Boolean(currentMerchant?.id),
  );
  const rejectionReason = qualificationQuery.data?.reason ?? "";

  // 仅在用户聚焦顶栏快捷搜索框时按需拉取单页全板块商品（含批发与清仓）与订单数据
  const quickSearchProductsQuery = usePlatformInventoryQuery(liveUser?.id, {
    scope: "merchant",
    merchantId: currentMerchant?.id,
    fallbackMerchantName: identity.merchantName,
    canReadInventory,
    enabled: Boolean(
      quickSearchActivated && currentMerchant?.id && canReadProducts,
    ),
  });
  const quickSearchOrdersQuery = useMerchantOrdersQuery(
    liveUser?.id,
    currentMerchant?.id,
    {
      merchantName: identity.merchantName,
      enabled: Boolean(quickSearchActivated && currentMerchant?.id && canReadOrders),
    },
  );

  const quickSearchProducts = useMemo(
    () => flattenInfinitePages(quickSearchProductsQuery.data?.pages),
    [quickSearchProductsQuery.data?.pages],
  );
  const quickSearchOrders = useMemo(
    () => flattenInfinitePages(quickSearchOrdersQuery.data?.pages),
    [quickSearchOrdersQuery.data?.pages],
  );

  const prevSectionRef = useRef<PlatformSection>(effectiveSection);
  const prevMerchantIdRef = useRef<string>(merchantId);

  useEffect(() => {
    if (prevSectionRef.current !== effectiveSection) {
      prevSectionRef.current = effectiveSection;
      setSearchSeed((prev) =>
        prev && doesSearchSeedMatchSection(prev.section, effectiveSection)
          ? prev
          : null,
      );
      if (effectiveSection !== "quotes") {
        setInquiryNavSeed(null);
      }
    }
  }, [effectiveSection]);

  useEffect(() => {
    if (prevMerchantIdRef.current !== merchantId) {
      prevMerchantIdRef.current = merchantId;
      pendingSearchTargetRef.current = null;
      setSearchSeed(null);
      setInquiryNavSeed(null);
    }
  }, [merchantId]);

  const handleQuickSearchRemoteProducts = useCallback(
    (keyword: string, options: { scene?: MarketScene; signal: AbortSignal }) => {
      if (!currentMerchant?.id) return Promise.resolve([]);
      return searchPublishedCatalogQuickHits({
        keyword,
        surface: "merchant",
        merchantId: currentMerchant.id,
        scene: options.scene,
        signal: options.signal,
      });
    },
    [currentMerchant?.id],
  );

  const handleQuickSearchSelect = useCallback(
    (target: PlatformSection, keyword: string) => {
      const nextSeq = Math.max(Date.now(), searchSeedSeqRef.current + 1);
      searchSeedSeqRef.current = nextSeq;
      pendingSearchTargetRef.current = target;
      setSearchSeed(createQuickSearchSeed(target, keyword, nextSeq));
    },
    [],
  );

  const handleSelectMerchant = useCallback(
    (nextMerchantId: string) => {
      pendingSearchTargetRef.current = null;
      setSearchSeed(null);
      setInquiryNavSeed(null);
      onSelectMerchant(nextMerchantId);
    },
    [onSelectMerchant],
  );

  const onNavigate = useCallback(
    (next: PlatformSection, navIntent?: MerchantNavIntent) => {
      if (!isSectionEnabledByScenes("merchant", next, enabledScenes)) {
        onNotify("当前系统运行模式未开启该板块", "warning");
        return;
      }
      if (!canSeeSection("merchant", next, access)) {
        onNotify("当前角色没有该模块的访问权限", "warning");
        return;
      }
      if (
        pendingSearchTargetRef.current &&
        doesSearchSeedMatchSection(pendingSearchTargetRef.current, next)
      ) {
        pendingSearchTargetRef.current = null;
      } else {
        pendingSearchTargetRef.current = null;
        setSearchSeed(null);
      }
      if (next === "quotes" && navIntent) {
        inquiryNavSeqRef.current += 1;
        setInquiryNavSeed({
          seq: inquiryNavSeqRef.current,
          scene: navIntent.inquiryScene,
          aptTab: navIntent.appointmentTab,
        });
      } else if (next !== "quotes") {
        setInquiryNavSeed(null);
      }
      onSectionChange(next);
    },
    [access, enabledScenes, onNotify, onSectionChange],
  );

  const sectionEnabledByScene = isSectionEnabledByScenes(
    "merchant",
    effectiveSection,
    enabledScenes,
  );
  const sectionPermitted =
    sectionEnabledByScene && canSeeSection("merchant", effectiveSection, access);

  let page: ReactNode;
  if (!sectionPermitted) {
    page = (
      <Card className="border-line shadow-card">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <div className="space-y-1 py-2">
              <div className="text-console font-semibold text-ink-primary">
                {sectionEnabledByScene ? "暂无该模块访问权限" : "当前模式未开启该业务板块"}
              </div>
              <div className="text-dense text-ink-muted">
                {sectionEnabledByScene
                  ? "当前账号角色未被授予此模块的读取权限，请从左侧菜单选择已授权模块。"
                  : "当前部署环境已关闭该场景入口，请从左侧菜单选择其他已启用模块。"}
              </div>
            </div>
          }
        />
      </Card>
    );
  } else if (effectiveSection === "dashboard") {
    page = (
      <MerchantDashboardPage
        liveUserId={liveUser?.id}
        merchantId={merchantId}
        summary={resolvedSummary}
        summaryError={summaryQuery.error}
        summaryTransitioning={
          summaryQuery.isPlaceholderData && summaryQuery.isFetching
        }
        access={access}
        enabledScenes={enabledScenes}
        userName={identity.userName}
        merchantName={identity.merchantName}
        loading={
          Boolean(merchantId && canReadDashboard) &&
          summaryQuery.isPending &&
          !summaryQuery.isPlaceholderData
        }
        windowValue={dashboardWindow}
        onWindowChange={setDashboardWindow}
        onRefresh={handleRefreshDashboard}
        onNotify={onNotify}
        onNavigate={onNavigate}
      />
    );
  } else if (effectiveSection === "merchants") {
    page = (
      <MerchantsPage
        access={access}
        liveUserId={liveUser?.id}
        memberMerchantIds={identity.memberMerchantIds}
        searchSeed={searchSeed}
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "clearance") {
    page = (
      <ClearanceLotsPage
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        merchantState={currentMerchant?.state}
        isSelfOperated={
          (effectiveShopInfo?.sellerType ?? currentMerchant?.sellerType) ===
          "SELF_OPERATED"
        }
        searchSeed={searchSeed}
        access={access}
        onNotify={onNotify}
      />
    );
  } else if (
    effectiveSection === "wholesale" ||
    effectiveSection === "products"
  ) {
    page = (
      <OffersPage
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        merchantName={identity.merchantName}
        merchantState={currentMerchant?.state}
        isSelfOperated={
          (effectiveShopInfo?.sellerType ?? currentMerchant?.sellerType) ===
          "SELF_OPERATED"
        }
        searchSeed={searchSeed}
        access={access}
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "orders") {
    page = (
      <ShippingPage
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        merchantName={identity.merchantName}
        searchSeed={searchSeed}
        access={access}
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "quotes") {
    page = (
      <InquiriesPage
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        merchantState={currentMerchant?.state}
        navSeed={inquiryNavSeed}
        access={access}
        merchantName={identity.merchantName}
        onOpenOrder={
          canReadOrders
            ? (orderId) => {
                handleQuickSearchSelect("orders", orderId);
                onNavigate("orders");
              }
            : undefined
        }
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "inventory") {
    page = (
      <InventoryPage
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        merchantState={currentMerchant?.state}
        access={access}
        enabledScenes={enabledScenes}
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "suppliers") {
    page = (
      <SuppliersPage
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        merchantState={currentMerchant?.state}
        access={access}
        onNotify={onNotify}
      />
    );
  } else if (effectiveSection === "aftersales") {
    page = (
      <MerchantAfterSalesPage
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        merchantState={currentMerchant?.state}
        access={access}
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
        merchantState={currentMerchant?.state}
        onNotify={onNotify}
      />
    );
  } else {
    page = (
      <StoreSettingsPage
        merchantId={currentMerchant?.id}
        merchantName={identity.merchantName}
        merchantState={currentMerchant?.state}
        liveUser={liveUser}
        shopInfo={effectiveShopInfo}
        access={access}
        onShopSaved={setSavedShopOverride}
        onNotify={onNotify}
      />
    );
  }

  const multiMerchants = useMemo(
    () => liveUser?.merchants ?? [],
    [liveUser?.merchants],
  );
  const showMerchantSwitcher = multiMerchants.length > 1;
  const activeMerchantValue =
    currentMerchant?.id ?? pickPreferredMerchant(multiMerchants)?.id ?? "";

  const siblingShops = useMemo(
    () =>
      showMerchantSwitcher
        ? multiMerchants.filter((shop) => shop.id !== currentMerchant?.id)
        : [],
    [showMerchantSwitcher, multiMerchants, currentMerchant?.id],
  );
  const siblingShopQueries = useQueries(
    {
      queries: siblingShops.map((shop) => ({
        queryKey: merchantQueryKeys.storefront(liveUser?.id, shop.id, shop.state),
        staleTime: 60_000,
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          fetchShopSafe(shop.id, "merchant", signal),
      })),
    },
    queryClient,
  );
  const shopNameByMerchantId = useMemo(() => {
    const map = new Map<string, string>();
    if (currentMerchant?.id && effectiveShopInfo?.shopName) {
      map.set(currentMerchant.id, effectiveShopInfo.shopName);
    }
    siblingShops.forEach((shop, idx) => {
      const resolved = siblingShopQueries[idx]?.data?.shopName?.trim();
      if (resolved) {
        map.set(shop.id, resolved);
      }
    });
    return map;
  }, [
    currentMerchant?.id,
    effectiveShopInfo?.shopName,
    siblingShops,
    siblingShopQueries,
  ]);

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
      onChange={handleSelectMerchant}
      aria-label="切换当前经营店铺"
      className="w-full"
      suffixIcon={<ShopOutlined />}
      options={multiMerchants.map((shop) => ({
        value: shop.id,
        label: `${shopNameByMerchantId.get(shop.id) || shop.name}${merchantOptionSuffix(shop.state)}`,
      }))}
    />
  ) : undefined;

  const headerExtra = sellerBadge ? (
    <Tag
      color={sellerBadge.color}
      variant="filled"
      className="m-0 shrink-0 whitespace-nowrap font-medium"
      title="卖家类型"
    >
      {sellerBadge.label}
    </Tag>
  ) : undefined;

  const bannerNode = stateNotice ? (
    <Space orientation="vertical" size={8} className="w-full">
      <Alert
        type={
          isRejected || merchantState === "SUSPENDED" ? "error" : "warning"
        }
        showIcon
        title={stateNotice}
        description={
          isRejected &&
          (rejectionReason || !merchantOwner || !externalMerchantEntryEnabled) ? (
            <div className="space-y-1 text-dense">
              {rejectionReason && <div>审核意见：{rejectionReason}</div>}
              {!merchantOwner && (
                <div>请联系店铺主账号修改并重新提交资料</div>
              )}
              {merchantOwner && !externalMerchantEntryEnabled && (
                <div>当前环境仅开放平台自营供货模式，暂未开放外部商家入驻重提申请</div>
              )}
            </div>
          ) : undefined
        }
        action={
          canResubmitMerchant ? (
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
    </Space>
  ) : undefined;

  return (
    <>
      <ConsoleLayout
        surface="merchant"
        section={effectiveSection}
        access={access}
        enabledScenes={enabledScenes}
        merchantName={identity.merchantName}
        userName={identity.merchantName || identity.userName}
        userRoleLabel={identity.userRoleLabel}
        dashboardSummary={resolvedSummary}
        products={quickSearchProducts}
        orders={quickSearchOrders}
        quickSearchHasMore={Boolean(
          quickSearchProductsQuery.hasNextPage ||
            quickSearchOrdersQuery.hasNextPage,
        )}
        categoryLabels={categoryLabels}
        onQuickSearchRemoteProducts={handleQuickSearchRemoteProducts}
        availableWorkspaces={availableWorkspaces}
        onWorkspaceChange={onWorkspaceChange}
        onSectionChange={(next) => {
          if (next === "finance") return;
          if (
            pendingSearchTargetRef.current &&
            doesSearchSeedMatchSection(pendingSearchTargetRef.current, next)
          ) {
            pendingSearchTargetRef.current = null;
          } else {
            pendingSearchTargetRef.current = null;
            setSearchSeed(null);
            if (next !== "quotes") {
              setInquiryNavSeed(null);
            }
          }
          onSectionChange(next);
        }}
        onQuickSearchSelect={handleQuickSearchSelect}
        onQuickSearchFocus={() => setQuickSearchActivated(true)}
        onLogout={onLogout}
        siderExtra={siderExtra}
        headerExtra={headerExtra}
        banner={bannerNode}
      >
        <div key={workspaceScopeKey}>
          <Suspense fallback={<WorkspaceLoadingFallback />}>{page}</Suspense>
        </div>
      </ConsoleLayout>

      {canResubmitMerchant && currentMerchant?.id && (
        <MerchantResubmitModal
          open={resubmitOpen}
          merchantId={currentMerchant.id}
          merchantName={identity.merchantName}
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
