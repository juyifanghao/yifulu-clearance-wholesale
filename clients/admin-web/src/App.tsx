import { useEffect, useMemo, useState, type ReactNode } from "react";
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
  Product,
  ProductStatus,
  Quote,
  Section,
  ToastMessage,
  Workspace,
} from "./types";
import { Shell, Toasts } from "./components/ui";
import { PlatformDashboard } from "./pages/Dashboards";
import { SupplierShell } from "./components/SupplierShell";
import { MerchantDashboardPage } from "./pages/merchant/MerchantDashboardPage";
import { OffersPage } from "./pages/merchant/OffersPage";
import { InquiriesPage } from "./pages/merchant/InquiriesPage";
import { ShippingPage } from "./pages/merchant/ShippingPage";
import { ProductPage } from "./pages/Products";
import {
  AfterSalesPage,
  InventoryPage,
  MerchantsPage,
  OrdersPage,
  PermissionsPage,
  QuotesPage,
  SettingsPage,
} from "./pages/Management";
import { BuyerApp, LiveLogin } from "./pages/Buyer";

const workspacesForUser = (user: LiveUser): Workspace[] => [
  "buyer",
  ...(user.platformRoles?.length || user.permissions?.length
    ? (["platform"] as Workspace[])
    : []),
  ...(user.merchants?.length ? (["merchant"] as Workspace[]) : []),
];

const defaultWorkspaceForUser = (user: LiveUser): Workspace =>
  user.platformRoles?.length || user.permissions?.length
    ? "platform"
    : user.merchants.length
      ? "merchant"
      : "buyer";

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace>(() =>
    window.location.hash === "#buyer"
      ? "buyer"
      : window.location.hash === "#merchant"
        ? "merchant"
        : "platform",
  );
  const [section, setSection] = useState<Section>("dashboard");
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
  const [liveUser, setLiveUser] = useState<LiveUser | null>(null);
  const [liveLoading, setLiveLoading] = useState(
    api.isLive() && workspace !== "buyer",
  );
  const notify = (text: string, tone: ToastMessage["tone"] = "success") => {
    const id = Date.now() + Math.random();
    setToastMessages((items) => [...items, { id, text, tone }]);
    window.setTimeout(
      () => setToastMessages((items) => items.filter((item) => item.id !== id)),
      2800,
    );
  };
  useEffect(() => {
    window.location.hash = workspace === "buyer" ? "buyer" : workspace;
  }, [workspace]);
  useEffect(() => {
    if (!api.isLive() || workspace === "buyer") {
      setLiveLoading(false);
      return;
    }
    if (!api.hasSession()) {
      setLiveLoading(false);
      return;
    }
    api
      .me()
      .then((user) => {
        setLiveUser(user);
        if (!workspacesForUser(user).includes(workspace)) {
          setWorkspace(defaultWorkspaceForUser(user));
        }
      })
      .catch(() => setLiveUser(null))
      .finally(() => setLiveLoading(false));
  }, [workspace]);
  useEffect(() => {
    const expired = () => {
      setLiveUser(null);
      notify("登录已过期，请重新登录", "warning");
    };
    window.addEventListener("market-auth-expired", expired);
    return () => window.removeEventListener("market-auth-expired", expired);
  }, []);
  useEffect(() => {
    if (!api.isLive() || workspace === "buyer" || !liveUser) return;
    let cancelled = false;
    const merchantId =
      workspace === "merchant" ? liveUser.merchants[0]?.id : undefined;
    if (workspace === "merchant" && !merchantId) {
      setLiveLoading(false);
      setWorkspace(defaultWorkspaceForUser(liveUser));
      return;
    }
    const load = async () => {
      setLiveLoading(true);
      try {
        const merchants =
          workspace === "platform"
            ? await api.loadMerchants("platform")
            : liveUser.merchants.map(
                (item) =>
                  ({
                    id: item.id,
                    name: item.name,
                    owner: item.owner ? liveUser.login : "成员",
                    category: "已授权经营类目",
                    status: item.state === "ACTIVE" ? "ACTIVE" : "SUSPENDED",
                    products: 0,
                    paidAmount: 0,
                    joinedAt: "—",
                    logo: item.name.slice(0, 1),
                  }) as Merchant,
              );
        const [products, orders, quotes, afterSales, dashboard] =
          await Promise.all([
          api.loadProducts(
            workspace === "platform" ? "platform" : "merchant",
            merchantId,
            merchants,
          ),
          api.loadOrders(
            workspace === "platform" ? "platform" : "merchant",
            merchantId,
            merchants,
          ),
          workspace === "merchant"
            ? api.loadQuotes("merchant", merchantId)
            : Promise.resolve([]),
          api.loadAfterSales(
            workspace === "platform" ? "platform" : "merchant",
            merchantId,
          ),
          api.loadDashboard(
            workspace === "platform" ? "platform" : "merchant",
            merchantId,
          ),
        ]);
        if (!cancelled) {
          setMerchantList(merchants);
          setProducts(products);
          setOrderList(orders);
          setQuoteList(quotes);
          setAfterSalesList(afterSales);
          setDashboardSummary(dashboard);
        }
      } catch (cause) {
        if (!cancelled)
          notify(
            cause instanceof Error ? cause.message : "数据加载失败，请重试",
            "warning",
          );
      } finally {
        if (!cancelled) setLiveLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [workspace, liveUser]);
  const availableWorkspaces: Workspace[] = api.isLive()
    ? liveUser
      ? workspacesForUser(liveUser)
      : ["buyer"]
    : ["platform", "merchant", "buyer"];
  const changeWorkspace = (next: Workspace) => {
    if (!availableWorkspaces.includes(next)) {
      notify("当前账号没有该工作空间权限", "warning");
      return;
    }
    setWorkspace(next);
    setSection("dashboard");
    setDashboardSummary(null);
  };
  const saveProduct = (product: Product) => {
    setProducts((items) => [product, ...items]);
    notify(
      api.isLive()
        ? "商品已提交，等待平台审核"
        : "商品已保存，提交后等待平台审核",
      "success",
    );
  };
  const updateStatus = async (product: Product, status: ProductStatus) => {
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
  };
  const updateQuote = (quote: Quote) => {
    setQuoteList((items) =>
      items.map((item) => (item.id === quote.id ? quote : item)),
    );
  };
  const updateOrder = (order: Order) => {
    setOrderList((items) =>
      items.map((item) => (item.id === order.id ? order : item)),
    );
  };
  const content = useMemo(() => {
    if (workspace === "buyer")
      return (
        <BuyerApp
          products={products}
          onWorkspaceChange={changeWorkspace}
          onNotify={notify}
        />
      );
    const isPlatform = workspace === "platform";
    const merchantId = liveUser?.merchants[0]?.id ?? "m-001";
    const merchantName =
      liveUser?.merchants[0]?.name ?? "江西华盛五金有限公司";
    const merchantProducts = products.filter(
      (product) => product.merchantId === merchantId,
    );
    const permissions = isPlatform
      ? liveUser?.permissions
      : liveUser?.merchants[0]?.permissions;
    const onNavigate = (next: Section) => setSection(next);
    let page: ReactNode;
    if (section === "dashboard")
      page = isPlatform ? (
        <PlatformDashboard
          products={products}
          orders={orderList}
          merchants={merchantList}
          afterSales={afterSalesList}
          onNavigate={onNavigate}
        />
      ) : (
        <MerchantDashboardPage
          products={products}
          orders={orderList}
          quotes={quoteList}
          afterSales={afterSalesList}
          summary={dashboardSummary}
          onNavigate={onNavigate}
        />
      );
    else if (section === "merchants")
      page = <MerchantsPage merchants={merchantList} onNotify={notify} />;
    else if (section === "clearance")
      page = (
        <ProductPage
          mode="clearance"
          products={
            isPlatform
              ? products
              : products.filter(
                  (p) =>
                    p.merchantId === (liveUser?.merchants[0]?.id ?? "m-001"),
                )
          }
          merchantId={liveUser?.merchants[0]?.id}
          isPlatform={isPlatform}
          onSave={saveProduct}
          onStatus={updateStatus}
          onNavigate={onNavigate}
        />
      );
    else if (section === "wholesale")
      page = isPlatform ? (
        <ProductPage
          mode="wholesale"
          products={products}
          isPlatform
          onSave={saveProduct}
          onStatus={updateStatus}
          onNavigate={onNavigate}
        />
      ) : (
        <OffersPage
          products={merchantProducts}
          permissions={permissions}
          onProductsChange={(next) =>
            setProducts((items) => [
              ...items.filter((item) => item.merchantId !== merchantId),
              ...next,
            ])
          }
          onStatus={updateStatus}
          onNotify={notify}
        />
      );
    else if (section === "products")
      page = isPlatform ? (
        <ProductPage
          mode="all"
          products={products}
          isPlatform={isPlatform}
          onSave={saveProduct}
          onStatus={updateStatus}
          onNavigate={onNavigate}
        />
      ) : (
        <OffersPage
          products={merchantProducts}
          permissions={permissions}
          onProductsChange={(next) =>
            setProducts((items) => [
              ...items.filter((item) => item.merchantId !== merchantId),
              ...next,
            ])
          }
          onStatus={updateStatus}
          onNotify={notify}
        />
      );
    else if (section === "orders")
      page = isPlatform ? (
        <OrdersPage
          orders={orderList}
          merchantName={liveUser?.merchants[0]?.name}
          isPlatform
          onNotify={notify}
        />
      ) : (
        <ShippingPage
          orders={orderList}
          products={products}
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
          onQuoteChange={updateQuote}
          onNotify={notify}
        />
      );
    else if (section === "inventory")
      page = (
        <InventoryPage
          products={products.filter(
            (p) => p.merchantId === (liveUser?.merchants[0]?.id ?? "m-001"),
          )}
          merchantId={liveUser?.merchants[0]?.id}
          onNotify={notify}
        />
      );
    else if (section === "aftersales")
      page = (
        <AfterSalesPage
          isPlatform={isPlatform}
          items={afterSalesList}
          onNotify={notify}
        />
      );
    else if (section === "permissions")
      page = (
        <PermissionsPage
          isPlatform={isPlatform}
          liveUser={liveUser}
          onNotify={notify}
        />
      );
    else page = <SettingsPage onNotify={notify} />;
    if (isPlatform) {
      return (
      <Shell
        workspace={workspace}
        section={section}
        permissions={permissions}
        merchantName={merchantName}
        availableWorkspaces={availableWorkspaces}
        onWorkspaceChange={changeWorkspace}
        onSectionChange={setSection}
      >
        {page}
      </Shell>
      );
    }
    return (
      <SupplierShell
        section={section}
        permissions={permissions}
        merchantName={merchantName}
        availableWorkspaces={availableWorkspaces}
        onWorkspaceChange={changeWorkspace}
        onSectionChange={setSection}
      >
        {page}
      </SupplierShell>
    );
  }, [
    workspace,
    section,
    products,
    merchantList,
    orderList,
    quoteList,
    afterSalesList,
    dashboardSummary,
    liveUser,
  ]);
  if (api.isLive() && workspace !== "buyer" && !liveUser)
    return (
      <>
        <LiveLogin
          onLoggedIn={(user) => {
            setLiveUser(user);
            setWorkspace(defaultWorkspaceForUser(user));
            setLiveLoading(false);
          }}
        />
        <Toasts messages={toastMessages} />
      </>
    );
  if (api.isLive() && workspace !== "buyer" && liveLoading)
    return (
      <div className="live-loading">
        <div className="loading-spinner" />
        <span>正在读取权限和工作台数据…</span>
      </div>
    );
  return (
    <>
      <div className="app-root">{content}</div>
      <Toasts messages={toastMessages} />
    </>
  );
}
