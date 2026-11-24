import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  initialProducts,
  merchants as merchantSeed,
  orders as orderSeed,
  quotes as quoteSeed,
} from "./mock";
import { api } from "./services/api";
import type {
  AfterSalesItem,
  DashboardSummary,
  LiveUser,
  Merchant,
  Order,
  PlatformInvoiceItem,
  PlatformPaymentItem,
  PlatformPendingCounts,
  PlatformRefundItem,
  PlatformSection,
  Product,
  ProductStatus,
  Quote,
  SearchSeed,
  ShopInfo,
  ToastMessage,
  Workspace,
} from "./types";
import { EmptyState, Shell, Toasts, canSeeSection } from "./components/ui";
import { PlatformDashboard } from "./pages/Dashboards";
import { SupplierShell } from "./components/SupplierShell";
import { MerchantDashboardPage } from "./pages/merchant/MerchantDashboardPage";
import { OffersPage } from "./pages/merchant/OffersPage";
import { ClearanceLotsPage } from "./pages/merchant/ClearanceLotsPage";
import { InquiriesPage } from "./pages/merchant/InquiriesPage";
import { ShippingPage } from "./pages/merchant/ShippingPage";
import { MerchantAfterSalesPage } from "./pages/merchant/MerchantAfterSalesPage";
import { StoreSettingsPage } from "./pages/merchant/StoreSettingsPage";
import { SuppliersPage } from "./pages/merchant/SuppliersPage";
import { SupplierPortalPage } from "./pages/SupplierPortalPage";
import { ProductPage } from "./pages/Products";
import { PlatformFinancePage } from "./pages/PlatformFinancePage";
import {
  AfterSalesPage,
  InventoryPage,
  MerchantsPage,
  OrdersPage,
  PermissionsPage,
  QuotesPage,
  SettingsPage,
} from "./pages/Management";
import { BuyerApp, LiveLogin, LiveOnboarding } from "./pages/Buyer";
import { StorefrontApp } from "./pages/storefront/StorefrontApp";

const hasAnyPermission = (
  granted: string[] | undefined,
  required: string[],
): boolean =>
  Boolean(granted && required.some((permission) => granted.includes(permission)));

const backofficeWorkspacesForUser = (user: LiveUser): Workspace[] => {
  const result: Workspace[] = [];
  if ((user.platformRoles?.length ?? 0) > 0 || (user.permissions?.length ?? 0) > 0) {
    result.push("platform");
  }
  if ((user.merchants?.length ?? 0) > 0) {
    result.push("merchant");
  }
  if ((user.suppliers?.length ?? 0) > 0) {
    result.push("supplier");
  }
  return result;
};

const workspacesForUser = (user: LiveUser): Workspace[] => [
  ...backofficeWorkspacesForUser(user),
  "buyer",
];

const defaultWorkspaceForUser = (user: LiveUser): Workspace => {
  const allowed = backofficeWorkspacesForUser(user);
  return allowed[0] ?? "buyer";
};

const workspaceFromHash = (rawHash: string): Workspace => {
  if (rawHash === "#merchant") return "merchant";
  if (rawHash === "#supplier") return "supplier";
  if (rawHash === "#platform") return "platform";
  return "buyer";
};

const platformRoleNameMap: Record<string, string> = {
  ADMIN: "平台管理员",
  REVIEWER: "准入与商品审核员",
  FINANCE: "财务核验员",
  SUPPORT: "售后与客服专员",
};

const merchantRoleNameMap: Record<string, string> = {
  CATALOG: "商品与报价专员",
  FULFILLMENT: "仓储履约专员",
  AFTERSALES: "售后服务专员",
};

const formatPlatformRole = (user: LiveUser | null): string => {
  if (!user) return "平台岗位";
  if (!user.platformRoles?.length) return "平台自定义角色";
  return user.platformRoles
    .map((code) => platformRoleNameMap[code] ?? code)
    .join(" / ");
};

const formatMerchantRole = (
  merchant: LiveUser["merchants"][number] | undefined,
): string => {
  if (!merchant) return "商家成员";
  if (merchant.owner) return "企业主账号";
  if (!merchant.roles?.length) return "商家成员";
  return merchant.roles
    .map((code) => merchantRoleNameMap[code] ?? code)
    .join(" / ");
};

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace>(() =>
    workspaceFromHash(window.location.hash),
  );
  const [section, setSection] = useState<PlatformSection>("dashboard");
  const [dashboardWindow, setDashboardWindow] = useState<"7d" | "30d">("7d");
  const [products, setProducts] = useState<Product[]>(() =>
    api.isLive() ? [] : initialProducts,
  );
  const [toastMessages, setToastMessages] = useState<ToastMessage[]>([]);
  const [merchantList, setMerchantList] = useState<Merchant[]>(() =>
    api.isLive() ? [] : merchantSeed,
  );
  const [orderList, setOrderList] = useState<Order[]>(() =>
    api.isLive() ? [] : orderSeed,
  );
  const [quoteList, setQuoteList] = useState<Quote[]>(() =>
    api.isLive() ? [] : quoteSeed,
  );
  const [afterSalesList, setAfterSalesList] = useState<AfterSalesItem[]>([]);
  const [dashboardSummary, setDashboardSummary] =
    useState<DashboardSummary | null>(null);
  const [shopInfo, setShopInfo] = useState<ShopInfo | null>(null);
  const [liveUser, setLiveUser] = useState<LiveUser | null>(null);
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null);
  const [pendingFinanceCount, setPendingFinanceCount] = useState<number>(0);
  const [sessionChecking, setSessionChecking] = useState(() =>
    Boolean(api.isLive() && api.hasSession()),
  );
  const [liveLoading, setLiveLoading] = useState(false);

  const notify = useCallback(
    (text: string, tone: ToastMessage["tone"] = "success") => {
      const id = Date.now() + Math.random();
      setToastMessages((items) => [
        ...items.filter((item) => item.text !== text).slice(-1),
        { id, text, tone },
      ]);
      window.setTimeout(
        () =>
          setToastMessages((items) => items.filter((item) => item.id !== id)),
        2600,
      );
    },
    [],
  );

  const clearLiveDatasets = useCallback(() => {
    setMerchantList([]);
    setProducts([]);
    setOrderList([]);
    setQuoteList([]);
    setAfterSalesList([]);
    setDashboardSummary(null);
    setShopInfo(null);
    setPendingFinanceCount(0);
  }, []);

  useEffect(() => {
    const targetHash =
      workspace === "buyer"
        ? api.isLive()
          ? "#market"
          : "#buyer"
        : `#${workspace}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
  }, [workspace]);

  useEffect(() => {
    const onHashChange = () => {
      const next = workspaceFromHash(window.location.hash);
      setWorkspace((prev) => (prev === next ? prev : next));
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    if (!api.isLive()) {
      setSessionChecking(false);
      return;
    }
    if (!api.hasSession()) {
      setSessionChecking(false);
      return;
    }
    let cancelled = false;
    setSessionChecking(true);
    api
      .me()
      .then((user) => {
        if (cancelled) return;
        setLiveUser(user);
      })
      .catch(() => {
        if (!cancelled) {
          api.clearSession();
          setLiveUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setSessionChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const expired = () => {
      clearLiveDatasets();
      setLiveUser(null);
      setSection("dashboard");
      notify("登录会话已过期，请重新登录", "warning");
    };
    window.addEventListener("market-auth-expired", expired);
    return () => window.removeEventListener("market-auth-expired", expired);
  }, [clearLiveDatasets, notify]);

  const availableWorkspaces: Workspace[] = useMemo(
    () =>
      api.isLive()
        ? liveUser
          ? workspacesForUser(liveUser)
          : ["buyer"]
        : ["platform", "merchant", "buyer"],
    [liveUser],
  );

  useEffect(() => {
    if (!api.isLive() || !liveUser) return;
    if (workspace === "buyer") {
      setLiveLoading(false);
      return;
    }
    const allowedBackoffice = backofficeWorkspacesForUser(liveUser);
    if (allowedBackoffice.length === 0) {
      clearLiveDatasets();
      setLiveLoading(false);
      return;
    }
    if (!allowedBackoffice.includes(workspace)) {
      setWorkspace(allowedBackoffice[0]);
      setSection("dashboard");
      return;
    }
    if (workspace === "supplier") {
      clearLiveDatasets();
      setLiveLoading(false);
      return;
    }
    let cancelled = false;
    const isPlatform = workspace === "platform";
    const currentMerchant = liveUser.merchants[0];
    const merchantId = isPlatform ? undefined : currentMerchant?.id;
    if (!isPlatform && !merchantId) {
      clearLiveDatasets();
      setLiveLoading(false);
      return;
    }

    const platformPerms = liveUser.permissions ?? [];
    const merchantPerms = currentMerchant?.permissions ?? [];
    const isOwner = Boolean(currentMerchant?.owner);

    const canReadMerchants = isPlatform
      ? hasAnyPermission(platformPerms, ["platform.merchant.review"])
      : false;
    const canReadProducts = isPlatform
      ? hasAnyPermission(platformPerms, [
          "platform.clearance.review",
          "platform.wholesale.review",
          "platform.catalog.manage",
        ])
      : isOwner ||
        hasAnyPermission(merchantPerms, [
          "merchant.clearance.create",
          "merchant.clearance.edit",
          "merchant.wholesale.create",
          "merchant.wholesale.edit",
          "merchant.inventory.read",
        ]);
    const canReadInventory = isPlatform
      ? Boolean(liveUser.platformRoles?.includes("ADMIN"))
      : isOwner ||
        hasAnyPermission(merchantPerms, [
          "merchant.inventory.read",
          "merchant.inventory.adjust",
        ]);
    const canReadOrders = isPlatform
      ? hasAnyPermission(platformPerms, [
          "platform.order.read",
          "platform.aftersales.decide",
        ])
      : isOwner ||
        hasAnyPermission(merchantPerms, [
          "merchant.order.read",
          "merchant.order.ship",
          "merchant.pickup.verify",
        ]);
    const canReadQuotes = !isPlatform
      ? isOwner ||
        hasAnyPermission(merchantPerms, [
          "merchant.quote.read",
          "merchant.quote.reply",
        ])
      : false;
    const canReadAfterSales = isPlatform
      ? hasAnyPermission(platformPerms, ["platform.aftersales.decide"])
      : isOwner ||
        hasAnyPermission(merchantPerms, [
          "merchant.aftersales.read",
          "merchant.aftersales.review",
          "merchant.refund.request",
        ]);
    const canReadDashboard = isPlatform
      ? platformPerms.length > 0
      : isOwner || merchantPerms.length > 0;
    const canReadFinance = isPlatform
      ? hasAnyPermission(platformPerms, [
          "platform.payment.verify",
          "platform.reconciliation.read",
        ])
      : false;
    const canLoadShop =
      !isPlatform && Boolean(merchantId) && currentMerchant?.state === "ACTIVE";

    const load = async () => {
      setLiveLoading(true);
      clearLiveDatasets();
      const scope = isPlatform ? "platform" : "merchant";

      let merchants: Merchant[] = [];
      if (isPlatform) {
        if (canReadMerchants) {
          const mRes = await Promise.allSettled([api.loadMerchants("platform")]);
          if (mRes[0].status === "fulfilled") {
            merchants = mRes[0].value;
          }
        }
      } else {
        merchants = liveUser.merchants.map(
          (item) =>
            ({
              id: item.id,
              name: item.name,
              owner: item.owner ? liveUser.login : "成员",
              category: "已授权经营类目",
              status:
                item.state === "ACTIVE"
                  ? "ACTIVE"
                  : item.state === "SUSPENDED"
                    ? "SUSPENDED"
                    : "PENDING",
              products: 0,
              paidAmount: 0,
              joinedAt: "—",
              logo: item.name.slice(0, 1) || "商",
            }) as Merchant,
        );
      }

      const [
        productsRes,
        ordersRes,
        quotesRes,
        afterSalesRes,
        dashboardRes,
        shopRes,
        payBadgeRes,
        refundBadgeRes,
        invoiceBadgeRes,
      ] = await Promise.allSettled([
        canReadProducts
          ? api.loadProducts(scope, merchantId, merchants, canReadInventory)
          : Promise.resolve([] as Product[]),
        canReadOrders
          ? api.loadOrders(scope, merchantId, merchants)
          : Promise.resolve([] as Order[]),
        canReadQuotes && merchantId
          ? api.loadQuotes("merchant", merchantId)
          : Promise.resolve([] as Quote[]),
        canReadAfterSales
          ? api.loadAfterSales(scope, merchantId)
          : Promise.resolve([] as AfterSalesItem[]),
        canReadDashboard
          ? api.loadDashboard(scope, merchantId, dashboardWindow)
          : Promise.resolve(null),
        canLoadShop && merchantId
          ? api.loadShop(merchantId)
          : Promise.resolve(null),
        canReadFinance
          ? api.query<PlatformPaymentItem>("payments", "platform")
          : Promise.resolve({ items: [] as PlatformPaymentItem[] }),
        canReadFinance
          ? api.query<PlatformRefundItem>("refunds", "platform")
          : Promise.resolve({ items: [] as PlatformRefundItem[] }),
        canReadFinance
          ? api.query<PlatformInvoiceItem>("invoices", "platform")
          : Promise.resolve({ items: [] as PlatformInvoiceItem[] }),
      ]);

      if (cancelled) return;

      const resolvedShop =
        shopRes.status === "fulfilled" ? shopRes.value : null;
      const effectiveMerchants =
        !isPlatform && resolvedShop?.shopName
          ? merchants.map((m) =>
              m.id === resolvedShop.merchantId
                ? { ...m, name: resolvedShop.shopName }
                : m,
            )
          : merchants;

      if (canReadFinance) {
        const pCount =
          payBadgeRes.status === "fulfilled"
            ? payBadgeRes.value.items.filter((p) => p.state === "PENDING")
                .length
            : 0;
        const rCount =
          refundBadgeRes.status === "fulfilled"
            ? refundBadgeRes.value.items.filter(
                (r) => r.state === "REQUESTED" || r.state === "UNKNOWN",
              ).length
            : 0;
        const iCount =
          invoiceBadgeRes.status === "fulfilled"
            ? invoiceBadgeRes.value.items.filter(
                (inv) =>
                  inv.state === "REQUESTED" ||
                  inv.state === "RED_FLUSH_PENDING",
              ).length
            : 0;
        setPendingFinanceCount(pCount + rCount + iCount);
      }

      setMerchantList(effectiveMerchants);
      setProducts(productsRes.status === "fulfilled" ? productsRes.value : []);
      setOrderList(ordersRes.status === "fulfilled" ? ordersRes.value : []);
      setQuoteList(quotesRes.status === "fulfilled" ? quotesRes.value : []);
      setAfterSalesList(
        afterSalesRes.status === "fulfilled" ? afterSalesRes.value : [],
      );
      setDashboardSummary(
        dashboardRes.status === "fulfilled" ? dashboardRes.value : null,
      );
      setShopInfo(resolvedShop);

      const unexpectedFailure = [
        productsRes,
        ordersRes,
        quotesRes,
        afterSalesRes,
        dashboardRes,
      ].find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected" &&
          (result.reason as { code?: string } | undefined)?.code !== "FORBIDDEN",
      );
      if (unexpectedFailure) {
        notify(
          unexpectedFailure.reason instanceof Error
            ? unexpectedFailure.reason.message
            : "部分工作台数据读取失败，请稍后刷新重试",
          "warning",
        );
      }
      setLiveLoading(false);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [workspace, liveUser, dashboardWindow, clearLiveDatasets, notify]);

  const changeWorkspace = useCallback(
    (next: Workspace) => {
      if (next === "buyer") {
        setWorkspace("buyer");
        return;
      }
      if (api.isLive() && !liveUser) {
        setWorkspace(next);
        setSection("dashboard");
        return;
      }
      if (!availableWorkspaces.includes(next)) {
        notify("当前账号没有该工作空间权限", "warning");
        return;
      }
      setWorkspace(next);
      setSection("dashboard");
    },
    [availableWorkspaces, liveUser, notify],
  );

  const handleLogout = useCallback(async () => {
    const logoutReq = api.logout();
    clearLiveDatasets();
    setLiveUser(null);
    setSection("dashboard");
    setWorkspace("buyer");
    notify("已安全退出登录", "info");
    await logoutReq;
  }, [clearLiveDatasets, notify]);

  const saveProduct = useCallback(
    (product: Product) => {
      setProducts((items) => [product, ...items]);
      notify(
        api.isLive()
          ? "商品已提交，等待平台审核"
          : "商品已保存，提交后等待平台审核",
        "success",
      );
    },
    [notify],
  );
  const updateStatus = useCallback(
    async (product: Product, status: ProductStatus) => {
      try {
        const updated = await api.updateProductStatus(product, status);
        setProducts((items) =>
          items.map((item) => (item.id === product.id ? updated : item)),
        );
        notify(
          status === "PUBLISHED" ? "审核通过，商品已上架" : "商品已下架",
          "success",
        );
      } catch (error) {
        notify(
          error instanceof Error ? error.message : "操作失败，请重试",
          "warning",
        );
      }
    },
    [notify],
  );
  const updateQuote = useCallback((quote: Quote) => {
    setQuoteList((items) =>
      items.map((item) => (item.id === quote.id ? quote : item)),
    );
  }, []);
  const updateOrder = useCallback((order: Order) => {
    setOrderList((items) =>
      items.map((item) => (item.id === order.id ? order : item)),
    );
  }, []);
  const updateMerchant = useCallback((updated: Merchant) => {
    setMerchantList((items) =>
      items.map((item) => (item.id === updated.id ? updated : item)),
    );
    setProducts((items) =>
      items.map((item) =>
        item.merchantId === updated.id
          ? {
              ...item,
              merchantName: updated.name || item.merchantName,
              sellerType: updated.sellerType ?? item.sellerType,
            }
          : item,
      ),
    );
  }, []);
  const updateProduct = useCallback((updated: Product) => {
    setProducts((items) =>
      items.map((item) => (item.id === updated.id ? updated : item)),
    );
  }, []);
  const updateAfterSales = useCallback((updated: AfterSalesItem) => {
    setAfterSalesList((items) =>
      items.map((item) => (item.id === updated.id ? updated : item)),
    );
  }, []);
  const syncAfterFinanceAction = useCallback(() => {
    if (!api.isLive() || !liveUser) return;
    const perms = liveUser.permissions ?? [];
    if (
      hasAnyPermission(perms, [
        "platform.order.read",
        "platform.aftersales.decide",
      ])
    ) {
      void api
        .loadOrders("platform", undefined, merchantList)
        .then(setOrderList)
        .catch(() => undefined);
    }
    if (hasAnyPermission(perms, ["platform.aftersales.decide"])) {
      void api
        .loadAfterSales("platform")
        .then(setAfterSalesList)
        .catch(() => undefined);
    }
    if (
      hasAnyPermission(perms, [
        "platform.payment.verify",
        "platform.reconciliation.read",
      ])
    ) {
      void Promise.allSettled([
        api.query<PlatformPaymentItem>("payments", "platform"),
        api.query<PlatformRefundItem>("refunds", "platform"),
        api.query<PlatformInvoiceItem>("invoices", "platform"),
      ]).then(([pRes, rRes, iRes]) => {
        const pCount =
          pRes.status === "fulfilled"
            ? pRes.value.items.filter((p) => p.state === "PENDING").length
            : 0;
        const rCount =
          rRes.status === "fulfilled"
            ? rRes.value.items.filter(
                (r) => r.state === "REQUESTED" || r.state === "UNKNOWN",
              ).length
            : 0;
        const iCount =
          iRes.status === "fulfilled"
            ? iRes.value.items.filter(
                (inv) =>
                  inv.state === "REQUESTED" ||
                  inv.state === "RED_FLUSH_PENDING",
              ).length
            : 0;
        setPendingFinanceCount(pCount + rCount + iCount);
      });
    }
    if (perms.length > 0) {
      void api
        .loadDashboard("platform", undefined, dashboardWindow)
        .then(setDashboardSummary)
        .catch(() => undefined);
    }
  }, [liveUser, merchantList, dashboardWindow]);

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
            : order.status !== "待付款" && order.status !== "已关闭"),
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
          liveUser={liveUser}
          availableWorkspaces={availableWorkspaces}
          onWorkspaceChange={changeWorkspace}
          onLogout={api.isLive() ? () => void handleLogout() : undefined}
          onNotify={notify}
        />
      );
    const isPlatform = workspace === "platform";
    const currentMerchant = liveUser?.merchants[0];
    const merchantId = currentMerchant?.id ?? "m-001";
    const merchantName = api.isLive()
      ? shopInfo?.shopName || currentMerchant?.name || "未命名商家"
      : (merchantSeed[0]?.name ?? "演示商家");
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
    const permissions = api.isLive()
      ? isPlatform
        ? (liveUser?.permissions ?? [])
        : currentMerchant?.owner
          ? undefined
          : (currentMerchant?.permissions ?? [])
      : undefined;
    const memberMerchantIds = liveUser?.merchants.map((m) => m.id) ?? [];
    const pendingOrderCount = isPlatform
      ? orderList.filter(
          (item) => item.status === "待发货" || item.status === "部分发货",
        ).length
      : dashboardSummary?.pendingShipments != null
        ? Number(dashboardSummary.pendingShipments)
        : orderList.filter(
            (item) => item.status === "待发货" || item.status === "部分发货",
          ).length;

    const onNavigate = (next: PlatformSection) => {
      if (!canSeeSection(isPlatform ? "platform" : "merchant", next, permissions)) {
        notify("当前角色没有该模块的访问权限", "warning");
        return;
      }
      setSection(next);
    };

    const sectionPermitted = canSeeSection(
      isPlatform ? "platform" : "merchant",
      section,
      permissions,
    );

    const refreshMerchantProducts = async () => {
      if (!api.isLive() || !currentMerchant?.id) return;
      try {
        const refreshed = await api.loadProducts(
          "merchant",
          currentMerchant.id,
          merchantList,
          true,
        );
        setProducts(refreshed);
      } catch {
        // Keep current list on transient refresh failure
      }
    };
    const refreshMerchantAfterSales = async () => {
      if (!api.isLive() || !currentMerchant?.id) return;
      try {
        const refreshed = await api.loadAfterSales(
          "merchant",
          currentMerchant.id,
        );
        setAfterSalesList(refreshed);
      } catch {
        // Keep current list on transient refresh failure
      }
    };
    const currentSellerType = (
      currentMerchant as
        | (LiveUser["merchants"][number] & { sellerType?: string })
        | undefined
    )?.sellerType;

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
          summary={dashboardSummary}
          permissions={permissions}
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
          summary={dashboardSummary}
          permissions={permissions}
          userName={userName}
          merchantName={merchantName}
          onNavigate={onNavigate}
        />
      );
    else if (section === "merchants")
      page = (
        <MerchantsPage
          merchants={enrichedMerchants}
          permissions={permissions}
          liveUserId={liveUser?.id}
          memberMerchantIds={memberMerchantIds}
          searchSeed={searchSeed}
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
          permissions={permissions}
          memberMerchantIds={memberMerchantIds}
          isPlatform={isPlatform}
          searchSeed={searchSeed}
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
          permissions={permissions}
          onRefreshProducts={refreshMerchantProducts}
          onNotify={notify}
        />
      );
    else if (section === "wholesale")
      page = isPlatform ? (
        <ProductPage
          mode="wholesale"
          products={products}
          permissions={permissions}
          memberMerchantIds={memberMerchantIds}
          isPlatform
          searchSeed={searchSeed}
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
          permissions={permissions}
          onProductsChange={(next) =>
            setProducts((items) => [
              ...items.filter((item) => item.merchantId !== merchantId),
              ...next,
            ])
          }
          onRefreshProducts={refreshMerchantProducts}
          onStatus={updateStatus}
          onNotify={notify}
        />
      );
    else if (section === "products")
      page = isPlatform ? (
        <ProductPage
          mode="all"
          products={products}
          permissions={permissions}
          memberMerchantIds={memberMerchantIds}
          isPlatform={isPlatform}
          searchSeed={searchSeed}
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
          permissions={permissions}
          onProductsChange={(next) =>
            setProducts((items) => [
              ...items.filter((item) => item.merchantId !== merchantId),
              ...next,
            ])
          }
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
          onNotify={notify}
        />
      ) : (
        <ShippingPage
          orders={orderList.filter(
            (item) => item.status !== "待付款" && item.status !== "已关闭",
          )}
          products={products}
          merchantId={currentMerchant?.id}
          permissions={permissions}
          onOrderChange={updateOrder}
          onNotify={notify}
        />
      );
    else if (section === "quotes")
      page = isPlatform ? (
        <QuotesPage quotes={quoteList} onNotify={notify} />
      ) : (
        <InquiriesPage
          quotes={quoteList}
          products={products}
          permissions={permissions}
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
          permissions={permissions}
          onProductUpdated={updateProduct}
          onNotify={notify}
        />
      );
    else if (section === "suppliers" && !isPlatform)
      page = (
        <SuppliersPage
          merchantId={currentMerchant?.id}
          permissions={permissions}
          onNotify={notify}
        />
      );
    else if (section === "aftersales")
      page = isPlatform ? (
        <AfterSalesPage
          isPlatform={isPlatform}
          items={afterSalesList}
          permissions={permissions}
          liveUserId={liveUser?.id}
          memberMerchantIds={memberMerchantIds}
          onAfterSalesUpdated={updateAfterSales}
          onNavigate={onNavigate}
          onNotify={notify}
        />
      ) : (
        <MerchantAfterSalesPage
          merchantId={currentMerchant?.id}
          fallbackItems={afterSalesList}
          permissions={permissions}
          onRefreshAfterSales={refreshMerchantAfterSales}
          onNotify={notify}
        />
      );
    else if (section === "finance" && isPlatform)
      page = (
        <PlatformFinancePage
          merchants={enrichedMerchants}
          permissions={permissions}
          liveUserId={liveUser?.id}
          memberMerchantIds={memberMerchantIds}
          onNotify={notify}
          onFinanceMutated={syncAfterFinanceAction}
        />
      );
    else if (section === "permissions")
      page = (
        <PermissionsPage
          isPlatform={isPlatform}
          liveUser={liveUser}
          merchants={enrichedMerchants}
          onNotify={notify}
        />
      );
    else
      page = isPlatform ? (
        <SettingsPage
          isPlatform={isPlatform}
          liveUser={liveUser}
          permissions={permissions}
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
          permissions={permissions}
          onShopSaved={setShopInfo}
          onNotify={notify}
        />
      );
    if (isPlatform) {
      const pendingCounts: PlatformPendingCounts = {
        merchants:
          dashboardSummary?.pendingMerchantReviews != null
            ? Number(dashboardSummary.pendingMerchantReviews)
            : enrichedMerchants.filter((m) => m.status === "PENDING").length,
        clearance:
          dashboardSummary?.pendingClearanceReviews != null
            ? Number(dashboardSummary.pendingClearanceReviews)
            : products.filter(
                (p) => p.mode === "clearance" && p.status === "PENDING_REVIEW",
              ).length,
        wholesale:
          dashboardSummary?.pendingWholesaleReviews != null
            ? Number(dashboardSummary.pendingWholesaleReviews)
            : products.filter(
                (p) => p.mode === "wholesale" && p.status === "PENDING_REVIEW",
              ).length,
        orders: pendingOrderCount,
        aftersales:
          dashboardSummary?.disputedAfterSales != null
            ? Number(dashboardSummary.disputedAfterSales)
            : afterSalesList.filter(
                (a) => a.status === "平台介入" || a.rawState === "DISPUTED",
              ).length,
        finance: api.isLive() ? pendingFinanceCount : 2,
      };
      return (
        <Shell
          workspace={workspace}
          section={section}
          permissions={permissions}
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
          {page}
        </Shell>
      );
    }
    return (
      <SupplierShell
        section={section === "finance" ? "dashboard" : section}
        permissions={permissions}
        merchantName={merchantName}
        merchantState={api.isLive() ? currentMerchant?.state : undefined}
        sellerType={api.isLive() ? currentSellerType : undefined}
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
        {page}
      </SupplierShell>
    );
  }, [
    workspace,
    section,
    dashboardWindow,
    products,
    merchantList,
    enrichedMerchants,
    orderList,
    quoteList,
    afterSalesList,
    dashboardSummary,
    shopInfo,
    liveUser,
    searchSeed,
    pendingFinanceCount,
    availableWorkspaces,
    changeWorkspace,
    handleLogout,
    handleQuickSearchSelect,
    notify,
    saveProduct,
    updateStatus,
    updateQuote,
    updateOrder,
    updateMerchant,
    updateProduct,
    updateAfterSales,
    syncAfterFinanceAction,
  ]);

  if (api.isLive() && workspace === "buyer") {
    return (
      <>
        <StorefrontApp
          user={liveUser}
          onUserChange={setLiveUser}
          onSwitchWorkspace={changeWorkspace}
          onLogout={handleLogout}
          onNotify={notify}
        />
        <Toasts messages={toastMessages} />
      </>
    );
  }
  if (api.isLive() && sessionChecking) {
    return (
      <div className="live-loading">
        <div className="loading-spinner" />
        <span>正在验证登录会话…</span>
      </div>
    );
  }
  if (api.isLive() && !liveUser) {
    return (
      <>
        <LiveLogin
          onGoStorefront={() => setWorkspace("buyer")}
          onLoggedIn={(user, registered) => {
            clearLiveDatasets();
            setLiveUser(user);
            setSection("dashboard");
            const allowedBackoffice = backofficeWorkspacesForUser(user);
            setWorkspace(
              allowedBackoffice.includes(workspace)
                ? workspace
                : defaultWorkspaceForUser(user),
            );
            if (registered) {
              notify("账号注册成功", "success");
            }
          }}
        />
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
        <LiveOnboarding
          user={liveUser}
          onGoStorefront={() => setWorkspace("buyer")}
          onRefreshUser={(next) => {
            setLiveUser(next);
            const allowed = backofficeWorkspacesForUser(next);
            if (allowed.length > 0) {
              setSection("dashboard");
              setWorkspace(allowed[0]);
            }
          }}
          onLogout={() => void handleLogout()}
          onNotify={notify}
        />
        <Toasts messages={toastMessages} />
      </>
    );
  }
  if (api.isLive() && liveLoading) {
    return (
      <div className="live-loading">
        <div className="loading-spinner" />
        <span>正在读取权限和工作台数据…</span>
      </div>
    );
  }
  return (
    <>
      <div className="app-root">{content}</div>
      <Toasts messages={toastMessages} />
    </>
  );
}
