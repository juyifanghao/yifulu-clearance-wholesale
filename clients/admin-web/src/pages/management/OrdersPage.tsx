import { useEffect, useState } from "react";
import { api } from "../../services/api";
import type {
  Order,
  OrderLineItem,
  Product,
  SearchSeed,
  ToastMessage,
} from "../../types";
import { Drawer } from "../../components/Overlays";
import {
  Avatar,
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  modeLabel,
  money,
} from "../../components/ui";
import { ProductThumb } from "../../components/ProductThumb";
import {
  ORDER_RAW_STATE_LABEL,
  PAYMENT_STATE_LABEL,
} from "../../constants/domainLabels";
import { downloadCsvFile } from "../../utils/csv";

const exportOrderRows = (orders: Order[]) => {
  const headers = [
    "订单号",
    "所属商家",
    "买家",
    "板块",
    "商品",
    "金额",
    "交付方式",
    "状态",
    "下单时间",
  ];
  const rows = orders.map((order) => [
    order.id,
    order.merchant,
    order.buyer,
    modeLabel[order.mode],
    order.item,
    order.amount,
    order.delivery,
    order.status,
    order.createdAt,
  ]);
  downloadCsvFile(
    `订单列表-${new Date().toISOString().slice(0, 10)}.csv`,
    headers,
    rows,
  );
};

const matchesOrderTab = (order: Order, tab: string): boolean => {
  if (tab === "全部订单") return true;
  if (tab === "已发货") {
    return (
      order.status === "已发货" ||
      order.status === "部分发货" ||
      order.status === "配送中" ||
      order.status === "待收货"
    );
  }
  return order.status === tab;
};

export function OrdersPage({
  orders,
  products = [],
  isPlatform,
  searchSeed,
  hasMoreOrders = false,
  loadingMoreOrders = false,
  onLoadMoreOrders,
  onOrderRefreshed,
  onNotify,
}: {
  orders: Order[];
  products?: Product[];
  isPlatform: boolean;
  merchantName?: string;
  searchSeed?: SearchSeed | null;
  hasMoreOrders?: boolean;
  loadingMoreOrders?: boolean;
  onLoadMoreOrders?: () => void;
  onOrderRefreshed?: (order: Order) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部订单");
  const [query, setQuery] = useState("");
  const [scene, setScene] = useState("全部板块");
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const [refreshingDetail, setRefreshingDetail] = useState(false);
  const [lazyMediaUrls, setLazyMediaUrls] = useState<Record<string, string>>(
    {},
  );

  useEffect(() => {
    if (searchSeed?.section === "orders") {
      setQuery(searchSeed.keyword);
      setTab("全部订单");
    }
  }, [searchSeed]);

  const tabs = ["全部订单", "待付款", "待发货", "已发货", "已完成", "已关闭"];
  const visible = orders.filter(
    (order) =>
      matchesOrderTab(order, tab) &&
      (scene === "全部板块" || modeLabel[order.mode] === scene) &&
      (!query ||
        `${order.id}${order.buyer}${order.merchant}${order.item}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())),
  );

  const pendingShipments = orders.filter(
    (order) => order.status === "待发货" || order.status === "部分发货",
  ).length;
  const closedOrException = orders.filter(
    (order) =>
      order.status === "已关闭" ||
      order.status === "发货异常" ||
      order.status === "售后中",
  ).length;
  const paidAmount = orders
    .filter((order) =>
      order.paymentState
        ? order.paymentState === "PAID"
        : order.status !== "待付款" && order.status !== "已关闭",
    )
    .reduce((sum, order) => sum + order.amount, 0);

  const buildOrderThumbProduct = (
    order: Order,
    line?: OrderLineItem,
  ): Product => {
    const targetLine = line ?? order.lines?.[0];
    const matched = targetLine
      ? products.find(
          (p) =>
            p.id === targetLine.stockId ||
            p.listingId === targetLine.listingId ||
            p.id === targetLine.listingId,
        )
      : products.find((p) => order.item.includes(p.title));
    const evId = targetLine?.evidenceId ?? order.evidenceId;
    const lazyKey = evId ? `${order.id}:${evId}` : "";
    const resolvedImg =
      targetLine?.imageUrl ??
      order.imageUrl ??
      matched?.imageUrl ??
      (lazyKey
        ? (lazyMediaUrls[lazyKey] ?? api.getCachedOrderMediaUrl(order.id, evId))
        : undefined);
    return {
      id: targetLine?.listingId ?? targetLine?.stockId ?? order.id,
      title: targetLine?.title ?? order.item,
      mode: order.mode,
      category: matched?.category ?? "日用百货",
      merchantName: order.merchant,
      merchantId: order.merchantId ?? "m-001",
      price: targetLine?.amount ?? order.amount,
      stock: 1,
      sold: 1,
      updatedAt: order.createdAt,
      cover: "品",
      accent:
        matched?.accent ?? (order.mode === "clearance" ? "orange" : "blue"),
      status: "PUBLISHED",
      imageUrl: resolvedImg,
    };
  };

  useEffect(() => {
    if (!api.isLive()) return;
    let cancelled = false;
    const queue: Array<{ orderId: string; evidenceId: string }> = [];
    for (const order of visible.slice(0, 24)) {
      if (!order.evidenceId || order.imageUrl) continue;
      const firstLine = order.lines?.[0];
      const matched = firstLine
        ? products.find(
            (p) =>
              p.id === firstLine.stockId ||
              p.listingId === firstLine.listingId ||
              p.id === firstLine.listingId,
          )
        : undefined;
      if (matched?.imageUrl) continue;
      const key = `${order.id}:${order.evidenceId}`;
      if (lazyMediaUrls[key] || api.getCachedOrderMediaUrl(order.id, order.evidenceId)) {
        continue;
      }
      queue.push({ orderId: order.id, evidenceId: order.evidenceId });
    }
    if (detailOrder?.lines) {
      for (const line of detailOrder.lines) {
        if (!line.evidenceId || line.imageUrl) continue;
        const key = `${detailOrder.id}:${line.evidenceId}`;
        if (!lazyMediaUrls[key]) {
          queue.push({ orderId: detailOrder.id, evidenceId: line.evidenceId });
        }
      }
    }
    if (queue.length === 0) return;

    const runWorkers = async () => {
      let cursor = 0;
      const worker = async () => {
        while (!cancelled && cursor < queue.length) {
          const item = queue[cursor];
          cursor += 1;
          const url = await api.fetchOrderMediaObjectUrl(
            item.orderId,
            item.evidenceId,
          );
          if (!cancelled && url) {
            const key = `${item.orderId}:${item.evidenceId}`;
            setLazyMediaUrls((prev) =>
              prev[key] === url ? prev : { ...prev, [key]: url },
            );
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, () => worker()),
      );
    };
    void runWorkers();
    return () => {
      cancelled = true;
    };
  }, [visible, detailOrder, products, lazyMediaUrls]);

  const handleRefreshDetailOrder = async () => {
    if (!detailOrder || !api.isLive() || refreshingDetail) return;
    setRefreshingDetail(true);
    try {
      const fresh = await api.loadOrder(detailOrder.id, products);
      setDetailOrder(fresh);
      onOrderRefreshed?.(fresh);
      onNotify?.("订单最新履约与资金状态已同步", "info");
    } catch (cause) {
      onNotify?.(
        cause instanceof Error ? cause.message : "刷新订单状态失败",
        "warning",
      );
    } finally {
      setRefreshingDetail(false);
    }
  };

  return (
    <div className="list-page">
      <PageTitle
        title={isPlatform ? "订单监管" : "交易订单"}
        action={
          <button
            type="button"
            className="btn btn-secondary"
            disabled={visible.length === 0}
            title={visible.length === 0 ? "当前没有可导出的订单" : undefined}
            onClick={() => exportOrderRows(visible)}
          >
            <Icon name="download" size={16} />
            导出 CSV
          </button>
        }
      />
      <div
        className="order-summary"
        title={
          hasMoreOrders
            ? "基于已加载订单统计，点击列表底部「加载更多」可纳入更多记录"
            : undefined
        }
      >
        <div>
          <span>{hasMoreOrders ? "已加载订单" : "订单总数"}</span>
          <b>{`${orders.length}${hasMoreOrders ? "+" : ""}`}</b>
        </div>
        <div>
          <span>待商家发货</span>
          <b>{`${pendingShipments}${hasMoreOrders ? "+" : ""}`}</b>
        </div>
        <div>
          <span>已关闭 / 异常</span>
          <b>{`${closedOrException}${hasMoreOrders ? "+" : ""}`}</b>
        </div>
        <div>
          <span>{hasMoreOrders ? "已加载实付额" : "已付成交额"}</span>
          <b>{`${money(paidAmount)}${hasMoreOrders ? "+" : ""}`}</b>
        </div>
      </div>
      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索订单编号、店铺、收货人或商品名称"
          />
          {query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => setQuery("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={scene}
          onChange={(e) => setScene(e.target.value)}
          aria-label="按板块筛选"
        >
          <option value="全部板块">全部板块</option>
          <option value="企业清仓">企业清仓</option>
          <option value="批发市场">批发市场</option>
        </select>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {tabs.map((item) => (
            <button
              type="button"
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}
              <em>
                {item === "全部订单"
                  ? orders.length
                  : orders.filter((order) => matchesOrderTab(order, item))
                      .length}
              </em>
            </button>
          ))}
        </div>
        <div className="data-table orders-table">
          <div className="data-thead">
            <span>订单信息</span>
            <span>收货买家</span>
            <span>商品明细</span>
            <span>订单金额</span>
            <span>配送方式</span>
            <span>状态</span>
            <span>下单时间</span>
            <span>操作</span>
          </div>
          {visible.map((order) => {
            const thumbProduct = buildOrderThumbProduct(order);
            return (
              <div className="data-tr" key={order.id}>
                <span>
                  <CopyId id={order.id} />
                  <small>
                    {modeLabel[order.mode]} · {order.merchant}
                  </small>
                </span>
                <span className="buyer-cell">
                  <Avatar text={order.buyer} />
                  <span>
                    <b>{order.buyer}</b>
                    {order.deliveryInfo?.address &&
                      order.deliveryInfo.address !== "—" && (
                        <small className="muted-text">
                          {order.deliveryInfo.address}
                        </small>
                      )}
                  </span>
                </span>
                <span className="product-info-cell">
                  <ProductThumb product={thumbProduct} />
                  <span>
                    <b>{order.item}</b>
                    {order.lines && order.lines.length > 1 && (
                      <small>共 {order.lines.length} 项商品</small>
                    )}
                  </span>
                </span>
                <span>
                  <strong className="price-text">{money(order.amount)}</strong>
                </span>
                <span>
                  <span className="delivery-tag">
                    <Icon
                      name={order.delivery === "自提" ? "shop" : "truck"}
                      size={14}
                    />
                    {order.delivery === "自提" ? "到店自提" : "快递发货"}
                  </span>
                  {order.deliveryInfo?.pickupPointName && (
                    <small className="muted-text">
                      {order.deliveryInfo.pickupPointName}
                    </small>
                  )}
                </span>
                <span>
                  <StatusBadge status={order.status} />
                </span>
                <span className="muted-text">{order.createdAt}</span>
                <span className="row-actions">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setDetailOrder(order)}
                  >
                    查看详情
                  </button>
                </span>
              </div>
            );
          })}
        </div>
        {visible.length === 0 && (
          <EmptyState title="没有匹配订单" desc="换个状态标签或关键词试试" />
        )}
        {hasMoreOrders && onLoadMoreOrders && (
          <div className="table-load-more-bar">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreOrders}
              onClick={onLoadMoreOrders}
            >
              {loadingMoreOrders ? "正在加载…" : "加载更多订单"}
            </button>
          </div>
        )}
      </div>

      <Drawer
        open={Boolean(detailOrder)}
        width="lg"
        title="订单详情"
        badge={detailOrder ? <StatusBadge status={detailOrder.status} /> : null}
        subtitle={
          detailOrder ? (
            <span>
              {modeLabel[detailOrder.mode]} · 所属店铺：{detailOrder.merchant} ·
              下单于 {detailOrder.createdAt}
            </span>
          ) : null
        }
        onClose={() => setDetailOrder(null)}
        footer={
          <>
            {api.isLive() && detailOrder ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={refreshingDetail}
                onClick={() => void handleRefreshDetailOrder()}
              >
                <Icon name="refresh" size={14} />
                {refreshingDetail ? "同步中…" : "刷新最新状态"}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDetailOrder(null)}
            >
              关闭
            </button>
          </>
        }
      >
        {detailOrder && (
          <>
            <dl className="detail-kv-grid">
              <div>
                <dt>订单编号</dt>
                <dd>
                  <CopyId id={detailOrder.id} />
                </dd>
              </div>
              <div>
                <dt>所属店铺</dt>
                <dd>{detailOrder.merchant}</dd>
              </div>
              <div>
                <dt>订单阶段</dt>
                <dd>
                  {detailOrder.state
                    ? (ORDER_RAW_STATE_LABEL[detailOrder.state] ??
                      detailOrder.status)
                    : detailOrder.status}
                </dd>
              </div>
              <div>
                <dt>资金状态</dt>
                <dd>
                  {detailOrder.paymentState
                    ? (PAYMENT_STATE_LABEL[detailOrder.paymentState] ??
                      detailOrder.paymentState)
                    : detailOrder.status === "待付款"
                      ? "待支付"
                      : "已支付"}
                </dd>
              </div>
              <div>
                <dt>应付总额</dt>
                <dd>
                  <strong className="price-text">
                    {money(detailOrder.amount)}
                  </strong>
                </dd>
              </div>
              <div>
                <dt>交付方式</dt>
                <dd>
                  {detailOrder.delivery === "自提" ? "门店自提" : "快递物流配送"}
                </dd>
              </div>
              <div>
                <dt>收货人与联系电话</dt>
                <dd>
                  {detailOrder.deliveryInfo?.receiver || detailOrder.buyer}
                  {detailOrder.deliveryInfo?.phone &&
                  detailOrder.deliveryInfo.phone !== "—"
                    ? ` · ${detailOrder.deliveryInfo.phone}`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>
                  {detailOrder.delivery === "自提"
                    ? "自提门店与地址"
                    : "收货详细地址"}
                </dt>
                <dd>
                  {detailOrder.deliveryInfo?.pickupPointName
                    ? `${detailOrder.deliveryInfo.pickupPointName} · ${detailOrder.deliveryInfo.address}`
                    : detailOrder.deliveryInfo?.address || "—"}
                </dd>
              </div>
              {detailOrder.deliveryInfo?.pickupPointHours && (
                <div className="full">
                  <dt>门店营业时间与电话</dt>
                  <dd>
                    {detailOrder.deliveryInfo.pickupPointHours}
                    {detailOrder.deliveryInfo.pickupPointPhone
                      ? ` · ${detailOrder.deliveryInfo.pickupPointPhone}`
                      : ""}
                  </dd>
                </div>
              )}
            </dl>

            <div className="drawer-sub-section">
              <div className="form-section-title">
                订单商品明细（{detailOrder.lines?.length ?? 1} 项）
              </div>
              {detailOrder.lines && detailOrder.lines.length > 0 ? (
                <div className="drawer-line-table">
                  <div className="drawer-line-head">
                    <span>商品信息</span>
                    <span>下单数</span>
                    <span>已发 / 已收</span>
                    <span>行小计</span>
                  </div>
                  {detailOrder.lines.map((line) => (
                    <div className="drawer-line-row" key={line.id}>
                      <span className="product-info-cell">
                        <ProductThumb
                          product={buildOrderThumbProduct(detailOrder, line)}
                        />
                        <span>
                          <b>{line.title}</b>
                          {line.listingId && (
                            <small>
                              <CopyId id={line.listingId} />
                            </small>
                          )}
                        </span>
                      </span>
                      <span>
                        <b>{line.quantity}</b>
                      </span>
                      <span>
                        已发 <b>{line.shipped}</b> / 已收 <b>{line.received}</b>
                      </span>
                      <strong className="price-text">
                        {money(line.amount)}
                      </strong>
                    </div>
                  ))}
                  <div className="drawer-line-foot">
                    <span>订单实付/应付合计</span>
                    <strong>{money(detailOrder.amount)}</strong>
                  </div>
                </div>
              ) : (
                <div className="detail-kv-grid">
                  <div className="full">
                    <dt>采购商品</dt>
                    <dd>{detailOrder.item}</dd>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </Drawer>
    </div>
  );
}
