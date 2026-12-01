import {
  resolveAccessContext, backofficeWorkspacesForUser, workspacesForUser, defaultWorkspaceForUser,
  canSeeSection, canReadWorkspaceResource, getAccessEpochKey,
} from "./domain/accessControl";
import {
  isOrderAwaitingShipment,
  isOrderPaidActive,
} from "./domain/orderModel";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "./services/api";
import { mergeById } from "./utils/mergeById";
import type {
  AfterSalesItem,
  DashboardSummary,
  LiveUser,
  Merchant,
  Order,
  PlatformPendingCounts,
  PlatformSection,
  Product,
  ProductStatus,
  Quote,
  SearchSeed,
  ShopInfo,
  ToastMessage,
  Workspace,
} from "./types";
import {
  EmptyState,
  QueryErrorBanner,
  Shell,
  Toasts,
} from "./components/ui";
import { classifyQueryError, type QueryErrorInfo } from "./utils/useRequestEpoch";

const PlatformDashboard = lazy(() =>
  import("./pages/Dashboards").then((m) => ({ default: m.PlatformDashboard })),
);
const SupplierShell = lazy(() =>
  import("./components/SupplierShell").then((m) => ({
    default: m.SupplierShell,
  })),
);
const MerchantDashboardPage = lazy(() =>
  import("./pages/merchant/MerchantDashboardPage").then((m) => ({
    default: m.MerchantDashboardPage,
  })),
);
const OffersPage = lazy(() =>
  import("./pages/merchant/OffersPage").then((m) => ({
    default: m.OffersPage,
  })),
);
const ClearanceLotsPage = lazy(() =>
  import("./pages/merchant/ClearanceLotsPage").then((m) => ({
    default: m.ClearanceLotsPage,
  })),
);
const InquiriesPage = lazy(() =>
  import("./pages/merchant/InquiriesPage").then((m) => ({
    default: m.InquiriesPage,
  })),
);
const ShippingPage = lazy(() =>
  import("./pages/merchant/ShippingPage").then((m) => ({
    default: m.ShippingPage,
  })),
);
const MerchantAfterSalesPage = lazy(() =>
  import("./pages/merchant/MerchantAfterSalesPage").then((m) => ({
    default: m.MerchantAfterSalesPage,
  })),
);
const StoreSettingsPage = lazy(() =>
  import("./pages/merchant/StoreSettingsPage").then((m) => ({
    default: m.StoreSettingsPage,
  })),
);
const SuppliersPage = lazy(() =>
  import("./pages/merchant/SuppliersPage").then((m) => ({
    default: m.SuppliersPage,
  })),
);
const SupplierPortalPage = lazy(() =>
  import("./pages/SupplierPortalPage").then((m) => ({
    default: m.SupplierPortalPage,
  })),
);
const ProductPage = lazy(() =>
  import("./pages/Products").then((m) => ({ default: m.ProductPage })),
);
const PlatformFinancePage = lazy(() =>
  import("./pages/PlatformFinancePage").then((m) => ({
    default: m.PlatformFinancePage,
  })),
);
const AfterSalesPage = lazy(() =>
  import("./pages/management/AfterSalesPage").then((m) => ({
    default: m.AfterSalesPage,
  })),
);
const InventoryPage = lazy(() =>
  import("./pages/management/InventoryPage").then((m) => ({
    default: m.InventoryPage,
  })),
);
const MerchantsPage = lazy(() =>
  import("./pages/management/MerchantsPage").then((m) => ({
    default: m.MerchantsPage,
  })),
);
const OrdersPage = lazy(() =>
  import("./pages/management/OrdersPage").then((m) => ({
    default: m.OrdersPage,
  })),
);
const PermissionsPage = lazy(() =>
  import("./pages/management/PermissionsPage").then((m) => ({
    default: m.PermissionsPage,
  })),
);
const QuotesPage = lazy(() =>
  import("./pages/management/QuotesPage").then((m) => ({
    default: m.QuotesPage,
  })),
);
const SettingsPage = lazy(() =>
  import("./pages/management/SettingsPage").then((m) => ({
    default: m.SettingsPage,
  })),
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
  import("./pages/storefront/StorefrontApp").then((m) => ({
    default: m.StorefrontApp,
  })),
);

function WorkspaceLoadingFallback() {
  return (
    <div className="live-loading">
      <div className="loading-spinner" />
      <span>加载中…</span>
    </div>
  );
}

type PagedResourceKey =
  | "merchants"
  | "products"
  | "orders"
  | "quotes"
  | "afterSales";

const workspaceFromHash = (rawHash: string): Workspace => {
  if (rawHash === "#merchant" || rawHash.startsWith("#merchant/")) {
    return "merchant";
  }
  if (rawHash === "#supplier" || rawHash.startsWith("#supplier/")) {
    return "supplier";
  }
  if (rawHash === "#platform" || rawHash.startsWith("#platform/")) {
    return "platform";
  }
  return "buyer";
};

const VALID_SECTIONS = new Set<string>([
  "dashboard",
  "merchants",
  "products",
  "clearance",
  "wholesale",
  "orders",
  "aftersales",
  "quotes",
  "inventory",
  "suppliers",
  "permissions",
  "settings",
  "finance",
]);

const sectionFromHash = (rawHash: string): PlatformSection | null => {
  for (const prefix of ["#platform/", "#merchant/"]) {
    if (rawHash.startsWith(prefix)) {
      const candidate = rawHash.slice(prefix.length).split(/[/?#]/)[0];
      if (VALID_SECTIONS.has(candidate)) {
        return candidate as PlatformSection;
      }
    }
  }
  return null;
};

const syncHashForWorkspace = (targetWorkspace: Workspace) => {
  const currentHash = window.location.hash;
  if (targetWorkspace === "buyer") {
    const baseBuyerHash = api.isLive() ? "#market" : "#buyer";
    const validBuyerHash = api.isLive()
      ? currentHash === "#market" || currentHash.startsWith("#market/")
      : currentHash === "#buyer" || currentHash.startsWith("#buyer/");
    if (!validBuyerHash) {
      window.history.replaceState(null, "", baseBuyerHash);
    }
    return;
  }
  const baseHash = `#${targetWorkspace}`;
  const validWorkspaceHash =
    currentHash === baseHash || currentHash.startsWith(`${baseHash}/`);
  if (!validWorkspaceHash) {
    window.history.replaceState(null, "", baseHash);
  }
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
  const [section, setSection] = useState<PlatformSection>(
    () => sectionFromHash(window.location.hash) ?? "dashboard",
  );
  const [dashboardWindow, setDashboardWindow] = useState<"7d" | "30d">("7d");
  const [products, setProducts] = useState<Product[]>([]);
  const [toastMessages, setToastMessages] = useState<ToastMessage[]>([]);
  const [merchantList, setMerchantList] = useState<Merchant[]>([]);
  const [demoMerchantName, setDemoMerchantName] = useState("演示商家");
  const [orderList, setOrderList] = useState<Order[]>([]);
  const [quoteList, setQuoteList] = useState<Quote[]>([]);
  const [afterSalesList, setAfterSalesList] = useState<AfterSalesItem[]>([]);
  const [dashboardSummary, setDashboardSummary] =
    useState<DashboardSummary | null>(null);
  const [shopInfo, setShopInfo] = useState<ShopInfo | null>(null);
  const [liveUser, setLiveUser] = useState<LiveUser | null>(null);
  const [pcStorefrontEnabled, setPcStorefrontEnabled] = useState<boolean>(
    () => !api.isLive(),
  );
  const [allowedSellerTypes, setAllowedSellerTypes] = useState<
    Array<"SELF_OPERATED" | "FACTORY" | "MERCHANT"> | undefined
  >(undefined);
  const [healthChecking, setHealthChecking] = useState<boolean>(() =>
    api.isLive(),
  );
  const [selectedMerchantId, setSelectedMerchantId] = useState<string>("");
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null);
  const [nextCursors, setNextCursors] = useState<
    Partial<Record<PagedResourceKey, string | null>>
  >({});
  const [loadingMoreKey, setLoadingMoreKey] = useState<PagedResourceKey | null>(
    null,
  );
  const [workspaceLoadError, setWorkspaceLoadError] =
    useState<QueryErrorInfo | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [sessionChecking, setSessionChecking] = useState(() =>
    Boolean(api.isLive() && api.hasSession()),
  );
  const [liveLoading, setLiveLoading] = useState(false);

  const workspaceEpochRef = useRef(0);

  const currentMerchant = useMemo(() => {
    if (!liveUser?.merchants?.length) return undefined;
    return (
      liveUser.merchants.find((m) => m.id === selectedMerchantId) ??
      liveUser.merchants[0]
    );
  }, [liveUser, selectedMerchantId]);
  const access = useMemo(() => resolveAccessContext({
    isLive: api.isLive(), sessionChecking, workspace, liveUser, currentMerchant,
  }), [sessionChecking, workspace, liveUser, currentMerchant]);


  useEffect(() => {
    if (!liveUser?.merchants?.length) {
      if (selectedMerchantId) setSelectedMerchantId("");
      return;
    }
    if (!liveUser.merchants.some((m) => m.id === selectedMerchantId)) {
      setSelectedMerchantId(liveUser.merchants[0].id);
    }
  }, [liveUser, selectedMerchantId]);

  const workspaceScopeKey = `${liveUser?.id ?? "anon"}:${workspace}:${currentMerchant?.id ?? "none"}`;

  useEffect(() => {
    workspaceEpochRef.current += 1;
  }, [workspaceScopeKey]);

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
    setNextCursors({});
    setLoadingMoreKey(null);
    setWorkspaceLoadError(null);
  }, []);

  const retryWorkspaceLoad = useCallback(() => {
    setReloadSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!api.isLive()) {
      let cancelled = false;
      void import("./mock").then((m) => {
        if (cancelled) return;
        setProducts(m.initialProducts);
        setMerchantList(m.merchants);
        setOrderList(m.orders);
        setQuoteList(m.quotes);
        if (m.merchants[0]?.name) {
          setDemoMerchantName(m.merchants[0].name);
        }
      });
      return () => {
        cancelled = true;
      };
    }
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
      workspaceEpochRef.current += 1;
      clearLiveDatasets();
      setLiveUser(null);
      setSelectedMerchantId("");
      setSection("dashboard");
      notify("登录会话已过期，请重新登录", "warning");
    };
    window.addEventListener("market-auth-expired", expired);
    return () => window.removeEventListener("market-auth-expired", expired);
  }, [clearLiveDatasets, notify]);

  const availableWorkspaces: Workspace[] = useMemo(
    () =>
      api.isLive()
        ? pcStorefrontEnabled
          ? liveUser
            ? workspacesForUser(liveUser)
            : ["buyer"]
          : liveUser
            ? backofficeWorkspacesForUser(liveUser)
            : []
        : ["platform", "merchant", "buyer"],
    [liveUser, pcStorefrontEnabled],
  );

  useEffect(() => {
    if (!api.isLive() || sessionChecking || !liveUser) return;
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
      syncHashForWorkspace(allowedBackoffice[0]);
      setWorkspace(allowedBackoffice[0]);
      setSection("dashboard");
      return;
    }
    if (workspace === "supplier") {
      clearLiveDatasets();
      setLiveLoading(false);
      return;
    }
    const isPlatform = workspace === "platform";
    const merchantId = isPlatform ? undefined : currentMerchant?.id;
    if (access.kind !== "authenticated") {
      clearLiveDatasets();
      setLiveLoading(false);
      return;
    }

    workspaceEpochRef.current += 1;
    const reqEpoch = workspaceEpochRef.current;

    const canReadMerchants = canReadWorkspaceResource(access, "merchants");
    const canReadProducts = canReadWorkspaceResource(access, "products");
    const canReadInventory = canReadWorkspaceResource(access, "inventory");
    const canReadOrders = canReadWorkspaceResource(access, "orders");
    const canReadQuotes = canReadWorkspaceResource(access, "quotes");
    const canReadAfterSales = canReadWorkspaceResource(access, "afterSales");
    const canReadDashboard = canReadWorkspaceResource(access, "dashboard");
    const canLoadShop =
      !isPlatform && Boolean(merchantId) && currentMerchant?.state === "ACTIVE";

    const load = async () => {
      setLiveLoading(true);
      clearLiveDatasets();
      const scope = isPlatform ? "platform" : "merchant";

      let merchants: Merchant[] = [];
      let merchantsCursor: string | null = null;
      let merchantLoadFailed: PromiseRejectedResult | undefined;
      if (isPlatform) {
        if (canReadMerchants) {
          const mRes = await Promise.allSettled([
            api.loadMerchantsPage("platform"),
          ]);
          if (workspaceEpochRef.current !== reqEpoch) return;
          if (mRes[0].status === "fulfilled") {
            merchants = mRes[0].value.items;
            merchantsCursor = mRes[0].value.nextCursor ?? null;
          } else {
            merchantLoadFailed = mRes[0];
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
              sellerType: item.sellerType,
              products: 0,
              paidAmount: 0,
              joinedAt: "—",
              logo: item.name.slice(0, 1) || "商",
            }) as Merchant,
        );
      }

      const emptyPage = <T,>() =>
        Promise.resolve({ items: [] as T[], nextCursor: null });

      const [
        productsRes,
        ordersRes,
        quotesRes,
        afterSalesRes,
        dashboardRes,
        shopRes,
      ] = await Promise.allSettled([
        canReadProducts
          ? api.loadProductsPage(scope, merchantId, merchants, canReadInventory)
          : emptyPage<Product>(),
        canReadOrders
          ? api.loadOrdersPage(scope, merchantId, merchants)
          : emptyPage<Order>(),
        canReadQuotes && merchantId
          ? api.loadQuotesPage("merchant", merchantId)
          : emptyPage<Quote>(),
        canReadAfterSales
          ? api.loadAfterSalesPage(scope, merchantId)
          : emptyPage<AfterSalesItem>(),
        canReadDashboard
          ? api.loadDashboard(scope, merchantId, dashboardWindow)
          : Promise.resolve(null),
        canLoadShop && merchantId
          ? api.loadShop(merchantId)
          : Promise.resolve(null),
      ]);

      if (workspaceEpochRef.current !== reqEpoch) return;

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

      setMerchantList(effectiveMerchants);
      setProducts(
        productsRes.status === "fulfilled" ? productsRes.value.items : [],
      );
      setOrderList(
        ordersRes.status === "fulfilled" ? ordersRes.value.items : [],
      );
      setQuoteList(
        quotesRes.status === "fulfilled" ? quotesRes.value.items : [],
      );
      setAfterSalesList(
        afterSalesRes.status === "fulfilled" ? afterSalesRes.value.items : [],
      );
      setNextCursors({
        merchants: merchantsCursor,
        products:
          productsRes.status === "fulfilled"
            ? (productsRes.value.nextCursor ?? null)
            : null,
        orders:
          ordersRes.status === "fulfilled"
            ? (ordersRes.value.nextCursor ?? null)
            : null,
        quotes:
          quotesRes.status === "fulfilled"
            ? (quotesRes.value.nextCursor ?? null)
            : null,
        afterSales:
          afterSalesRes.status === "fulfilled"
            ? (afterSalesRes.value.nextCursor ?? null)
            : null,
      });
      setDashboardSummary(
        dashboardRes.status === "fulfilled" ? dashboardRes.value : null,
      );
      setShopInfo(resolvedShop);

      const candidateFailures = [
        ...(merchantLoadFailed ? [merchantLoadFailed] : []),
        productsRes,
        ordersRes,
        quotesRes,
        afterSalesRes,
        dashboardRes,
      ];
      const unexpectedFailure = candidateFailures.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected" &&
          (result.reason as { code?: string; status?: number } | undefined)
            ?.code !== "FORBIDDEN" &&
          (result.reason as { status?: number } | undefined)?.status !== 403,
      );
      if (unexpectedFailure) {
        const classified = classifyQueryError(
          unexpectedFailure.reason,
          "部分工作台数据读取失败，请检查网络或点击重新加载",
        );
        setWorkspaceLoadError(classified);
        notify(classified.message, "warning");
      }
      setLiveLoading(false);
    };

    void load();
    return () => {
      workspaceEpochRef.current += 1;
    };
  }, [
    workspace,
    liveUser,
    sessionChecking,
    access,
    currentMerchant,
    dashboardWindow,
    reloadSeq,
    clearLiveDatasets,
    notify,
  ]);

  const changeWorkspace = useCallback(
    (next: Workspace) => {
      if (next === "buyer") {
        if (api.isLive() && !pcStorefrontEnabled) {
          const fallback = liveUser
            ? (backofficeWorkspacesForUser(liveUser)[0] ?? "platform")
            : "platform";
          syncHashForWorkspace(fallback);
          setWorkspace(fallback);
          return;
        }
        syncHashForWorkspace("buyer");
        setWorkspace("buyer");
        return;
      }
      if (api.isLive() && !liveUser) {
        syncHashForWorkspace(next);
        setWorkspace(next);
        setSection("dashboard");
        return;
      }
      if (!availableWorkspaces.includes(next)) {
        notify("当前账号没有该工作空间权限", "warning");
        return;
      }
      syncHashForWorkspace(next);
      setWorkspace(next);
      setSection("dashboard");
    },
    [availableWorkspaces, liveUser, notify, pcStorefrontEnabled],
  );

  const handleSelectMerchant = useCallback(
    (nextMerchantId: string) => {
      if (!nextMerchantId || nextMerchantId === currentMerchant?.id) return;
      workspaceEpochRef.current += 1;
      clearLiveDatasets();
      setSelectedMerchantId(nextMerchantId);
    },
    [currentMerchant?.id, clearLiveDatasets],
  );

  const handleLogout = useCallback(async () => {
    workspaceEpochRef.current += 1;
    const logoutReq = api.logout();
    clearLiveDatasets();
    setLiveUser(null);
    setSelectedMerchantId("");
    setSection("dashboard");
    const nextWs: Workspace =
      api.isLive() && !pcStorefrontEnabled ? "platform" : "buyer";
    syncHashForWorkspace(nextWs);
    setWorkspace(nextWs);
    notify("已安全退出登录", "info");
    await logoutReq;
  }, [clearLiveDatasets, notify, pcStorefrontEnabled]);

  const handleLoadMoreResource = useCallback(
    async (key: PagedResourceKey) => {
      const cursor = nextCursors[key];
      if (!cursor || loadingMoreKey || !api.isLive() || !liveUser) return;
      const reqEpoch = workspaceEpochRef.current;
      const isPlatform = workspace === "platform";
      const scope = isPlatform ? "platform" : "merchant";
      const merchantId = isPlatform ? undefined : currentMerchant?.id;
      if (!canReadWorkspaceResource(access, key)) return;
      const canReadInventory = canReadWorkspaceResource(access, "inventory");
      setLoadingMoreKey(key);
      try {
        if (key === "merchants") {
          const page = await api.loadMerchantsPage("platform", undefined, {
            cursor,
          });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setMerchantList((prev) => mergeById(prev, page.items));
          setNextCursors((prev) => ({
            ...prev,
            merchants: page.nextCursor ?? null,
          }));
        } else if (key === "products") {
          const page = await api.loadProductsPage(
            scope,
            merchantId,
            merchantList,
            canReadInventory,
            { cursor },
          );
          if (workspaceEpochRef.current !== reqEpoch) return;
          setProducts((prev) => mergeById(prev, page.items));
          setNextCursors((prev) => ({
            ...prev,
            products: page.nextCursor ?? null,
          }));
        } else if (key === "orders") {
          const page = await api.loadOrdersPage(scope, merchantId, merchantList, {
            cursor,
          });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setOrderList((prev) => mergeById(prev, page.items));
          setNextCursors((prev) => ({
            ...prev,
            orders: page.nextCursor ?? null,
          }));
        } else if (key === "quotes") {
          const page = await api.loadQuotesPage(scope, merchantId, { cursor });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setQuoteList((prev) => mergeById(prev, page.items));
          setNextCursors((prev) => ({
            ...prev,
            quotes: page.nextCursor ?? null,
          }));
        } else {
          const page = await api.loadAfterSalesPage(scope, merchantId, {
            cursor,
          });
          if (workspaceEpochRef.current !== reqEpoch) return;
          setAfterSalesList((prev) => mergeById(prev, page.items));
          setNextCursors((prev) => ({
            ...prev,
            afterSales: page.nextCursor ?? null,
          }));
        }
      } catch (cause) {
        if (workspaceEpochRef.current === reqEpoch) {
          notify(
            cause instanceof Error ? cause.message : "加载更多数据失败",
            "warning",
          );
        }
      } finally {
        if (workspaceEpochRef.current === reqEpoch) {
          setLoadingMoreKey(null);
        }
      }
    },
    [
      nextCursors,
      loadingMoreKey,
      liveUser,
      access,
      workspace,
      currentMerchant,
      merchantList,
      notify,
    ],
  );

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
      const reqEpoch = workspaceEpochRef.current;
      try {
        const updated = await api.updateProductStatus(product, status);
        if (workspaceEpochRef.current !== reqEpoch) return;
        setProducts((items) =>
          items.map((item) => (item.id === product.id ? updated : item)),
        );
        notify(
          status === "PUBLISHED" ? "审核通过，商品已上架" : "商品已下架",
          "success",
        );
      } catch (error) {
        if (workspaceEpochRef.current === reqEpoch) {
          notify(
            error instanceof Error ? error.message : "操作失败，请重试",
            "warning",
          );
        }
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
    const reqEpoch = workspaceEpochRef.current;
    if (access.kind !== "authenticated" || access.scope !== "platform") return;
    if (canReadWorkspaceResource(access, "orders")) {
      void api
        .loadOrdersPage("platform", undefined, merchantList)
        .then((page) => {
          if (workspaceEpochRef.current !== reqEpoch) return;
          setOrderList(page.items);
          setNextCursors((prev) => ({
            ...prev,
            orders: page.nextCursor ?? null,
          }));
        })
        .catch(() => undefined);
    }
    if (canReadWorkspaceResource(access, "afterSales")) {
      void api
        .loadAfterSalesPage("platform")
        .then((page) => {
          if (workspaceEpochRef.current !== reqEpoch) return;
          setAfterSalesList(page.items);
          setNextCursors((prev) => ({
            ...prev,
            afterSales: page.nextCursor ?? null,
          }));
        })
        .catch(() => undefined);
    }
    if (canReadWorkspaceResource(access, "dashboard")) {
      void api
        .loadDashboard("platform", undefined, dashboardWindow)
        .then((summary) => {
          if (workspaceEpochRef.current !== reqEpoch) return;
          setDashboardSummary(summary);
        })
        .catch(() => {
          if (workspaceEpochRef.current === reqEpoch) setDashboardSummary(null);
        });
    }
  }, [access, liveUser, merchantList, dashboardWindow]);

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

    const canReadMerchantInv = canReadWorkspaceResource(access, "inventory");

    const refreshMerchantProducts = async () => {
      if (!api.isLive() || !currentMerchant?.id) return;
      const reqEpoch = workspaceEpochRef.current;
      const targetMerchantId = currentMerchant.id;
      try {
        const refreshed = await api.loadProductsPage(
          "merchant",
          targetMerchantId,
          merchantList,
          canReadMerchantInv,
        );
        if (workspaceEpochRef.current !== reqEpoch) return;
        setProducts(refreshed.items);
        setNextCursors((prev) => ({
          ...prev,
          products: refreshed.nextCursor ?? null,
        }));
      } catch {
        // Keep current list on transient refresh failure
      }
    };
    const refreshMerchantAfterSales = async () => {
      if (!api.isLive() || !currentMerchant?.id) return;
      const reqEpoch = workspaceEpochRef.current;
      const targetMerchantId = currentMerchant.id;
      try {
        const refreshed = await api.loadAfterSalesPage(
          "merchant",
          targetMerchantId,
        );
        if (workspaceEpochRef.current !== reqEpoch) return;
        setAfterSalesList(refreshed.items);
        setNextCursors((prev) => ({
          ...prev,
          afterSales: refreshed.nextCursor ?? null,
        }));
      } catch {
        // Keep current list on transient refresh failure
      }
    };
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
    else if (section === "wholesale")
      page = isPlatform ? (
        <ProductPage
          mode="wholesale"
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
        <OffersPage
          products={merchantProducts}
          merchantId={currentMerchant?.id}
          merchantName={merchantName}
          merchantState={currentMerchant?.state}
          access={access}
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
        finance: api.isLive()
          ? (dashboardSummary?.pendingPayments ?? 0) + (dashboardSummary?.pendingRefunds ?? 0)
            + (dashboardSummary?.pendingInvoices ?? 0)
          : 2,
      };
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
        sellerType={api.isLive() ? currentSellerType : undefined}
        merchants={api.isLive() ? multiMerchants : undefined}
        selectedMerchantId={currentMerchant?.id}
        onSelectMerchant={handleSelectMerchant}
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
    workspace,
    workspaceScopeKey,
    section,
    dashboardWindow,
    products,
    merchantList,
    demoMerchantName,
    enrichedMerchants,
    orderList,
    quoteList,
    afterSalesList,
    dashboardSummary,
    shopInfo,
    liveUser,
    access,
    currentMerchant,
    searchSeed,
    nextCursors,
    loadingMoreKey,
    workspaceLoadError,
    availableWorkspaces,
    changeWorkspace,
    handleSelectMerchant,
    handleLoadMoreResource,
    handleLogout,
    handleQuickSearchSelect,
    retryWorkspaceLoad,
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
              workspaceEpochRef.current += 1;
              clearLiveDatasets();
              setLiveUser(user);
              setSelectedMerchantId(user.merchants?.[0]?.id ?? "");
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
              workspaceEpochRef.current += 1;
              setLiveUser(next);
              setSelectedMerchantId(next.merchants?.[0]?.id ?? "");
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
