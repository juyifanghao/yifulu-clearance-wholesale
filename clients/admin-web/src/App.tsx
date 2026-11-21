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
import { MerchantDashboard, PlatformDashboard } from "./pages/Dashboards";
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

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace>(() =>
    window.location.hash === "#buyer"
      ? "buyer"
      : window.location.hash === "#merchant"
        ? "merchant"
        : "platform",
  );
  const [section, setSection] = useState<Section>("dashboard");
  const [products, setProducts] = useState<Product[]>(initialProducts);
  const [toastMessages, setToastMessages] = useState<ToastMessage[]>([]);
  const [merchantList, setMerchantList] = useState<Merchant[]>(merchantSeed);
  const [orderList, setOrderList] = useState<Order[]>(orderSeed);
  const [quoteList, setQuoteList] = useState<Quote[]>(quoteSeed);
  const [afterSalesList, setAfterSalesList] = useState<AfterSalesItem[]>([]);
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
      .then(setLiveUser)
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
        const [products, orders, quotes, afterSales] = await Promise.all([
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
          api.loadQuotes(
            workspace === "platform" ? "platform" : "merchant",
            merchantId,
          ),
          api.loadAfterSales(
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
  const changeWorkspace = (next: Workspace) => {
    setWorkspace(next);
    setSection("dashboard");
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
    const onNavigate = (next: Section) => setSection(next);
    let page: ReactNode;
    if (section === "dashboard")
      page = isPlatform ? (
        <PlatformDashboard
          products={products}
          orders={orderList}
          merchants={merchantList}
          onNavigate={onNavigate}
        />
      ) : (
        <MerchantDashboard
          products={products}
          orders={orderList}
          quotes={quoteList}
          merchantId={liveUser?.merchants[0]?.id}
          merchantName={liveUser?.merchants[0]?.name}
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
      page = (
        <ProductPage
          mode="wholesale"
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
    else if (section === "products")
      page = (
        <ProductPage
          mode="all"
          products={products}
          isPlatform={isPlatform}
          onSave={saveProduct}
          onStatus={updateStatus}
          onNavigate={onNavigate}
        />
      );
    else if (section === "orders")
      page = (
        <OrdersPage
          orders={
            isPlatform
              ? orderList
              : orderList.filter(
                  (order) =>
                    order.merchant ===
                    (liveUser?.merchants[0]?.name ?? "华东商用设备仓"),
                )
          }
          merchantName={liveUser?.merchants[0]?.name}
          isPlatform={isPlatform}
          onNotify={notify}
        />
      );
    else if (section === "quotes")
      page = <QuotesPage quotes={quoteList} onNotify={notify} />;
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
    const permissions = isPlatform
      ? liveUser?.permissions
      : liveUser?.merchants[0]?.permissions;
    return (
      <Shell
        workspace={workspace}
        section={section}
        permissions={permissions}
        merchantName={liveUser?.merchants[0]?.name}
        onWorkspaceChange={changeWorkspace}
        onSectionChange={setSection}
      >
        {page}
      </Shell>
    );
  }, [
    workspace,
    section,
    products,
    merchantList,
    orderList,
    quoteList,
    afterSalesList,
    liveUser,
  ]);
  if (api.isLive() && workspace !== "buyer" && !liveUser)
    return (
      <>
        <LiveLogin
          onLoggedIn={(user) => {
            setLiveUser(user);
            setWorkspace(
              user.platformRoles?.length
                ? "platform"
                : user.merchants.length
                  ? "merchant"
                  : "buyer",
            );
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
