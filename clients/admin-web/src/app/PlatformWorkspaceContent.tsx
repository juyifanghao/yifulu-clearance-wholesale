import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Card, Empty } from "antd";
import { ConsoleLayout } from "../components/console/ConsoleLayout";
import {
  canReadWorkspaceResource,
  canSeeSection,
  getAccessEpochKey,
  hasPermission,
  type AccessContext,
} from "../domain/accessControl";
import { isSectionEnabledByScenes } from "../domain/navigation";
import { useAppQueryClient } from "../hooks/useAppQueryClient";
import {
  searchPublishedCatalogQuickHits,
  usePlatformCategoriesQuery,
  usePlatformProductsQuery,
} from "../queries/platform/platformCatalogQueries";
import { financeQueryKeys } from "../queries/financeQueries";
import {
  platformQueryKeys,
  usePlatformDashboardSummaryQuery,
} from "../queries/platform/platformDashboardQueries";
import { useGovernanceRolesQuery } from "../queries/platform/platformGovernanceQueries";
import { usePlatformMerchantsQuery } from "../queries/platform/platformMerchantsQueries";
import { usePlatformOrdersQuery } from "../queries/platform/platformOrdersQueries";
import { flattenInfinitePages } from "../queries/supplierQueries";
import type {
  LiveUser,
  MarketScene,
  PlatformSection,
  SearchSeed,
  ToastMessage,
  Workspace,
} from "../types";
import { registerCategoryLabels } from "../utils/format";
import {
  createQuickSearchSeed,
  resolveWorkspaceIdentity,
} from "./AppWorkspaceHelpers";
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
  WorkspaceLoadingFallback,
} from "./workspaceLazyPages";

const BUILTIN_PLATFORM_ROLE_CODES = new Set([
  "ADMIN",
  "REVIEWER",
  "FINANCE",
  "SUPPORT",
]);

function doesPlatformSearchSeedMatchSection(
  seedSection: PlatformSection,
  activeSection: PlatformSection,
): boolean {
  if (seedSection === activeSection) return true;
  return (
    seedSection === "products" &&
    (activeSection === "clearance" || activeSection === "wholesale")
  );
}

export interface PlatformWorkspaceContentProps {
  workspaceScopeKey: string;
  section: PlatformSection;
  access: AccessContext;
  enabledScenes?: readonly MarketScene[];
  liveUser: LiveUser | null;
  availableWorkspaces: Workspace[];
  onWorkspaceChange: (next: Workspace) => void;
  onSectionChange: (next: PlatformSection) => void;
  onLogout?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 平台治理端视图装配与模块权限守卫组件：
 * - 彻底拆解原 34+ props 巨石钻取，各业务页面通过 `queries/platform/*` 子域模块按需自主订阅缓存；
 * - 壳层侧边栏待办角标仅消费轻量 `dashboardSummary` Query，零首屏 10 页订单串行拉取。
 */
export function PlatformWorkspaceContent({
  workspaceScopeKey,
  section,
  access,
  enabledScenes,
  liveUser,
  availableWorkspaces,
  onWorkspaceChange,
  onSectionChange,
  onLogout,
  onNotify,
}: PlatformWorkspaceContentProps) {
  const queryClient = useAppQueryClient();
  const [dashboardWindow, setDashboardWindow] = useState<"7d" | "30d">("7d");
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null);
  const [quickSearchActivated, setQuickSearchActivated] = useState(false);
  const searchSeedSeqRef = useRef(0);
  const pendingSearchTargetRef = useRef<PlatformSection | null>(null);
  const prevSectionRef = useRef<PlatformSection>(section);

  const canManageRoles = hasPermission(access, "platform.role.manage");
  const hasCustomPlatformRole = Boolean(
    liveUser?.platformRoles?.some(
      (code) => !BUILTIN_PLATFORM_ROLE_CODES.has(code),
    ),
  );
  const rolesQuery = useGovernanceRolesQuery(liveUser?.id, {
    isPlatform: true,
    enabled: Boolean(canManageRoles && hasCustomPlatformRole),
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

  const currentMerchant = liveUser?.merchants[0];
  const identity = useMemo(
    () =>
      resolveWorkspaceIdentity({
        isPlatform: true,
        liveUser,
        currentMerchant,
        shopInfo: null,
        roleNameByCode,
      }),
    [liveUser, currentMerchant, roleNameByCode],
  );

  const canReadDashboard = canReadWorkspaceResource(access, "dashboard");
  const canReadMerchants = canReadWorkspaceResource(access, "merchants");
  const canReadProducts = canReadWorkspaceResource(access, "products");
  const canReadInventory = canReadWorkspaceResource(access, "inventory");
  const canReadOrders = canReadWorkspaceResource(access, "orders");

  // 轻量级看板摘要（驱动左侧导航待办角标）
  const summaryQuery = usePlatformDashboardSummaryQuery(
    liveUser?.id,
    dashboardWindow,
    canReadDashboard,
  );
  // 仅在具备商品或商家读权限时预注册动态类目字典，避免无类目域岗位产生多余请求
  const platformCategoriesQuery = usePlatformCategoriesQuery(
    liveUser?.id,
    Boolean(liveUser?.id) && (canReadProducts || canReadMerchants),
  );
  useEffect(() => {
    if (platformCategoriesQuery.data && platformCategoriesQuery.data.length > 0) {
      registerCategoryLabels(platformCategoriesQuery.data);
    }
  }, [platformCategoriesQuery.data]);
  const categoryLabels = useMemo(() => {
    if (!platformCategoriesQuery.data?.length) return undefined;
    const map = new Map<string, string>();
    for (const item of platformCategoriesQuery.data) {
      const code = item.code?.trim().toUpperCase();
      const name = item.name?.trim();
      if (code && name) map.set(code, name);
    }
    return map;
  }, [platformCategoriesQuery.data]);

  // 仅在打开财务工作台（补充商家名称映射）或用户主动聚焦顶栏快捷搜索时按需拉取单页数据
  const needSharedMerchants =
    (section === "finance" || quickSearchActivated) && canReadMerchants;
  const needSharedOrders =
    (section === "finance" || quickSearchActivated) && canReadOrders;
  const needSharedProducts = quickSearchActivated && canReadProducts;

  const sharedMerchantsQuery = usePlatformMerchantsQuery(
    liveUser?.id,
    needSharedMerchants,
  );
  const sharedOrdersQuery = usePlatformOrdersQuery(liveUser?.id, {
    enabled: needSharedOrders,
  });
  const sharedProductsQuery = usePlatformProductsQuery(liveUser?.id, {
    enabled: needSharedProducts,
    canReadInventory,
  });

  const sharedMerchants = useMemo(
    () => flattenInfinitePages(sharedMerchantsQuery.data?.pages),
    [sharedMerchantsQuery.data?.pages],
  );
  const sharedOrders = useMemo(
    () => flattenInfinitePages(sharedOrdersQuery.data?.pages),
    [sharedOrdersQuery.data?.pages],
  );
  const sharedProducts = useMemo(
    () => flattenInfinitePages(sharedProductsQuery.data?.pages),
    [sharedProductsQuery.data?.pages],
  );

  useEffect(() => {
    if (prevSectionRef.current !== section) {
      prevSectionRef.current = section;
      setSearchSeed((prev) =>
        prev && doesPlatformSearchSeedMatchSection(prev.section, section)
          ? prev
          : null,
      );
    }
  }, [section]);

  const handleQuickSearchSelect = useCallback(
    (target: PlatformSection, keyword: string) => {
      const nextSeq = Math.max(Date.now(), searchSeedSeqRef.current + 1);
      searchSeedSeqRef.current = nextSeq;
      pendingSearchTargetRef.current = target;
      setSearchSeed(createQuickSearchSeed(target, keyword, nextSeq));
    },
    [],
  );

  const handleQuickSearchRemoteProducts = useCallback(
    (keyword: string, options: { scene?: MarketScene; signal: AbortSignal }) =>
      searchPublishedCatalogQuickHits({
        keyword,
        surface: "platform",
        scene: options.scene,
        signal: options.signal,
      }),
    [],
  );

  const handleFinanceMutated = useCallback(() => {
    const uid = liveUser?.id;
    void queryClient.invalidateQueries({
      queryKey: financeQueryKeys.prefix(uid),
    });
    void queryClient.invalidateQueries({
      queryKey: platformQueryKeys.dashboardPrefix(uid),
    });
    void queryClient.invalidateQueries({
      queryKey: platformQueryKeys.ordersPrefix(uid),
    });
    void queryClient.invalidateQueries({
      queryKey: platformQueryKeys.afterSalesPrefix(uid),
    });
    void queryClient.invalidateQueries({
      queryKey: platformQueryKeys.inventoryPrefix(uid),
    });
    void queryClient.invalidateQueries({
      queryKey: platformQueryKeys.auditLogsPrefix(uid),
    });
  }, [queryClient, liveUser?.id]);

  const handleShellSectionChange = useCallback(
    (next: PlatformSection) => {
      if (
        pendingSearchTargetRef.current &&
        doesPlatformSearchSeedMatchSection(pendingSearchTargetRef.current, next)
      ) {
        pendingSearchTargetRef.current = null;
      } else {
        pendingSearchTargetRef.current = null;
        setSearchSeed(null);
      }
      onSectionChange(next);
    },
    [onSectionChange],
  );

  const onNavigate = useCallback(
    (next: PlatformSection) => {
      if (!isSectionEnabledByScenes("platform", next, enabledScenes)) {
        onNotify("当前系统运行模式未开启该板块", "warning");
        return;
      }
      if (!canSeeSection("platform", next, access)) {
        onNotify("当前角色没有该模块的访问权限", "warning");
        return;
      }
      handleShellSectionChange(next);
    },
    [access, enabledScenes, handleShellSectionChange, onNotify],
  );

  const sectionEnabledByScene = isSectionEnabledByScenes(
    "platform",
    section,
    enabledScenes,
  );
  const sectionPermitted =
    sectionEnabledByScene && canSeeSection("platform", section, access);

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
  } else if (section === "dashboard") {
    page = (
      <PlatformDashboard
        liveUserId={liveUser?.id}
        access={access}
        enabledScenes={enabledScenes}
        windowValue={dashboardWindow}
        onWindowChange={setDashboardWindow}
        onNavigate={onNavigate}
      />
    );
  } else if (section === "merchants") {
    page = (
      <MerchantsPage
        access={access}
        liveUserId={liveUser?.id}
        memberMerchantIds={identity.memberMerchantIds}
        searchSeed={searchSeed}
        onNotify={onNotify}
      />
    );
  } else if (section === "clearance") {
    page = (
      <ProductPage
        mode="clearance"
        isPlatform
        liveUserId={liveUser?.id}
        merchantId={currentMerchant?.id}
        access={access}
        memberMerchantIds={identity.memberMerchantIds}
        searchSeed={searchSeed}
        onNotify={onNotify}
        onNavigate={onNavigate}
      />
    );
  } else if (section === "wholesale" || section === "products") {
    page = (
      <ProductPage
        mode={section === "wholesale" ? "wholesale" : "all"}
        isPlatform
        liveUserId={liveUser?.id}
        access={access}
        memberMerchantIds={identity.memberMerchantIds}
        searchSeed={searchSeed}
        onNotify={onNotify}
        onNavigate={onNavigate}
      />
    );
  } else if (section === "orders") {
    page = (
      <OrdersPage
        isPlatform
        liveUserId={liveUser?.id}
        access={access}
        merchantName={identity.merchantName}
        searchSeed={searchSeed}
        onNotify={onNotify}
      />
    );
  } else if (section === "quotes") {
    page = (
      <QuotesPage
        liveUserId={liveUser?.id}
        access={access}
        onNotify={onNotify}
      />
    );
  } else if (section === "inventory") {
    page = (
      <InventoryPage
        liveUserId={liveUser?.id}
        access={access}
        enabledScenes={enabledScenes}
        onNotify={onNotify}
      />
    );
  } else if (section === "aftersales") {
    page = (
      <AfterSalesPage
        isPlatform
        liveUserId={liveUser?.id}
        access={access}
        memberMerchantIds={identity.memberMerchantIds}
        onNavigate={onNavigate}
        onNotify={onNotify}
      />
    );
  } else if (section === "finance") {
    page = (
      <PlatformFinancePage
        key={getAccessEpochKey(access)}
        merchants={sharedMerchants}
        orders={sharedOrders}
        access={access}
        liveUserId={liveUser?.id}
        memberMerchantIds={identity.memberMerchantIds}
        onNotify={onNotify}
        onFinanceMutated={handleFinanceMutated}
      />
    );
  } else if (section === "permissions") {
    page = (
      <PermissionsPage
        isPlatform
        access={access}
        liveUser={liveUser}
        merchantId={currentMerchant?.id}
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
        merchantName={identity.merchantName}
        onNotify={onNotify}
      />
    );
  }

  return (
    <ConsoleLayout
      surface="platform"
      section={section}
      access={access}
      enabledScenes={enabledScenes}
      merchantName={identity.merchantName}
      userName={identity.userName}
      userRoleLabel={identity.userRoleLabel}
      dashboardSummary={
        summaryQuery.data?.scope === "platform" ? summaryQuery.data : null
      }
      products={sharedProducts}
      orders={sharedOrders}
      merchants={sharedMerchants}
      quickSearchHasMore={Boolean(
        sharedProductsQuery.hasNextPage ||
          sharedOrdersQuery.hasNextPage ||
          sharedMerchantsQuery.hasNextPage,
      )}
      categoryLabels={categoryLabels}
      onQuickSearchRemoteProducts={handleQuickSearchRemoteProducts}
      availableWorkspaces={availableWorkspaces}
      onWorkspaceChange={onWorkspaceChange}
      onSectionChange={handleShellSectionChange}
      onQuickSearchSelect={handleQuickSearchSelect}
      onQuickSearchFocus={() => setQuickSearchActivated(true)}
      onLogout={onLogout}
    >
      <div key={workspaceScopeKey}>
        <Suspense fallback={<WorkspaceLoadingFallback />}>{page}</Suspense>
      </div>
    </ConsoleLayout>
  );
}
