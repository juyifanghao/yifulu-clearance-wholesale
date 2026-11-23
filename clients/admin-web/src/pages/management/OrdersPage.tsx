import { useState } from "react";
import type {
  Order,
  Product,
  ToastMessage,
} from "../../types";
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
  PAYMENT_STATE_LABEL,
} from "../../constants/domainLabels";

const exportOrderRows = (orders: Order[]) => {
  const rows = [
    ["订单号", "所属商家", "买家", "板块", "商品", "金额", "交付方式", "状态", "下单时间"],
    ...orders.map((order) => [
      order.id,
      order.merchant,
      order.buyer,
      modeLabel[order.mode],
      order.item,
      String(order.amount),
      order.delivery,
      order.status,
      order.createdAt,
    ]),
  ];
  const csv = rows
    .map((row) =>
      row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `订单列表-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
};

export function OrdersPage({
  orders,
  products = [],
  isPlatform,
}: {
  orders: Order[];
  products?: Product[];
  isPlatform: boolean;
  merchantName?: string;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部订单");
  const [query, setQuery] = useState("");
  const [scene, setScene] = useState("全部场景");
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const tabs = ["全部订单", "待付款", "待发货", "配送中", "售后中", "已完成"];
  const visible = orders.filter(
    (order) =>
      (tab === "全部订单" || order.status === tab) &&
      (scene === "全部场景" || modeLabel[order.mode] === scene) &&
      (!query ||
        `${order.id}${order.buyer}${order.merchant}${order.item}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())),
  );
  const pendingShipments = orders.filter(
    (order) => order.status === "待发货",
  ).length;
  const afterSales = orders.filter((order) => order.status === "售后中").length;
  const paidAmount = orders
    .filter((order) => order.status !== "待付款")
    .reduce((sum, order) => sum + order.amount, 0);

  const buildOrderThumbProduct = (order: Order): Product => {
    const firstLine = order.lines?.[0];
    const matched = firstLine
      ? products.find(
          (p) =>
            p.id === firstLine.stockId ||
            p.listingId === firstLine.listingId ||
            p.id === firstLine.listingId,
        )
      : products.find((p) => order.item.includes(p.title));
    return {
      id: firstLine?.listingId ?? firstLine?.stockId ?? order.id,
      title: firstLine?.title ?? order.item,
      mode: order.mode,
      category: matched?.category ?? "日用百货",
      merchantName: order.merchant,
      merchantId: order.merchantId ?? "m-001",
      price: order.amount,
      stock: 1,
      sold: 1,
      updatedAt: order.createdAt,
      cover: "品",
      accent: matched?.accent ?? (order.mode === "clearance" ? "orange" : "blue"),
      status: "PUBLISHED",
      imageUrl: order.imageUrl ?? firstLine?.imageUrl ?? matched?.imageUrl,
    };
  };

  return (
    <div className="list-page">
      <PageTitle
        title={isPlatform ? "订单管理" : "交易订单"}
        action={
          <button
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
      <div className="order-summary">
        <div>
          <span>订单总数</span>
          <b>{orders.length}</b>
          <em>全部板块</em>
        </div>
        <div>
          <span>待商家发货</span>
          <b>{pendingShipments}</b>
          <em className="warn">履约跟进</em>
        </div>
        <div>
          <span>售后处理中</span>
          <b>{afterSales}</b>
          <em className="danger">争议关注</em>
        </div>
        <div>
          <span>累计成交额</span>
          <b>{money(paidAmount)}</b>
          <em>已付订单合计</em>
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
        </div>
        <select value={scene} onChange={(e) => setScene(e.target.value)}>
          <option>全部场景</option>
          <option>企业清仓</option>
          <option>批发市场</option>
        </select>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {tabs.map((item) => (
            <button
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}
              <em>
                {item === "全部订单"
                  ? visible.length
                  : orders.filter((order) => order.status === item).length}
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
            <span>交付方式</span>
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
          <EmptyState title="没有匹配订单" desc="换个状态或关键词试试" />
        )}
      </div>
      {detailOrder && (
        <div className="modal-backdrop" onClick={() => setDetailOrder(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>订单详情</h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setDetailOrder(null)}
                aria-label="关闭订单详情"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="editor-body detail-modal-body">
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
                  <dt>收货人</dt>
                  <dd>{detailOrder.buyer}</dd>
                </div>
                <div>
                  <dt>交易板块</dt>
                  <dd>{modeLabel[detailOrder.mode]}</dd>
                </div>
                <div>
                  <dt>订单状态</dt>
                  <dd>
                    <StatusBadge status={detailOrder.status} />
                  </dd>
                </div>
                <div>
                  <dt>付款状态</dt>
                  <dd>
                    {detailOrder.paymentState
                      ? (PAYMENT_STATE_LABEL[detailOrder.paymentState] ??
                        detailOrder.paymentState)
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt>订单总额</dt>
                  <dd>{money(detailOrder.amount)}</dd>
                </div>
                <div>
                  <dt>交付方式</dt>
                  <dd>
                    {detailOrder.delivery === "自提" ? "到店自提" : "快递发货"}
                  </dd>
                </div>
                <div>
                  <dt>联系人与电话</dt>
                  <dd>
                    {detailOrder.deliveryInfo?.receiver || "—"} ·{" "}
                    {detailOrder.deliveryInfo?.phone || "—"}
                  </dd>
                </div>
                <div>
                  <dt>收货或自提门店</dt>
                  <dd>
                    {detailOrder.deliveryInfo?.pickupPointName
                      ? `${detailOrder.deliveryInfo.pickupPointName} · ${detailOrder.deliveryInfo.address}`
                      : detailOrder.deliveryInfo?.address || "—"}
                  </dd>
                </div>
                <div className="full">
                  <dt>商品明细</dt>
                  <dd>
                    {detailOrder.lines?.length
                      ? detailOrder.lines
                          .map(
                            (line) =>
                              `${line.title} × ${line.quantity}（已发 ${line.shipped} / 已收 ${line.received}，${money(line.amount)}）`,
                          )
                          .join("；")
                      : detailOrder.item}
                  </dd>
                </div>
              </dl>
            </div>
            <div className="modal-footer">
              <span />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDetailOrder(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
