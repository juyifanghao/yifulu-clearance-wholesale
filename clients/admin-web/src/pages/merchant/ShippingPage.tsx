import { useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { EmptyState, Icon } from "../../components/ui";
import { api } from "../../services/api";
import type { Order, Product, ToastMessage } from "../../types";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  formatDateTimeInput,
  price,
} from "./shared";

type ShippingTab = "WAIT" | "PARTIAL" | "SHIPPED" | "DONE" | "EXCEPTION";
type DrawerMode = "detail" | "ship";

const tabForOrder = (order: Order): ShippingTab => {
  if (order.status === "待发货") return "WAIT";
  if (order.status === "部分发货") return "PARTIAL";
  if (order.status === "已完成") return "DONE";
  if (order.status === "发货异常") return "EXCEPTION";
  return "SHIPPED";
};

const orderStatusTone = (status: Order["status"]) => {
  if (status === "待发货") return "orange";
  if (status === "部分发货") return "blue";
  if (status === "已完成") return "gray";
  if (status === "发货异常") return "red";
  return "green";
};

const orderVisualProduct = (order: Order, products: Product[]): Product => {
  const firstLine = order.lines?.[0];
  const matched = products.find(
    (product) =>
      product.id === firstLine?.stockId ||
      product.listingId === firstLine?.listingId ||
      (firstLine && product.title.includes(firstLine.title.split(" · ")[0])),
  );
  if (matched) return matched;
  return {
    id: order.id,
    title: firstLine?.title ?? order.item,
    mode: order.mode,
    status: "PUBLISHED",
    merchantId: order.merchantId ?? "m-001",
    merchantName: order.merchant,
    category: order.mode === "wholesale" ? "工程材料" : "清仓商品",
    price: order.amount,
    stock: firstLine?.quantity ?? 1,
    sold: 0,
    updatedAt: order.createdAt,
    cover: "货",
    accent: order.mode === "wholesale" ? "steel" : "wood",
  };
};

const exportOrders = (orders: Order[]) => {
  const rows = [
    [
      "订单编号",
      "采购企业",
      "商品",
      "订单金额",
      "已发数量",
      "状态",
      "下单时间",
      "交付方式",
    ],
    ...orders.map((order) => [
      order.id,
      order.buyer,
      order.item,
      String(order.amount),
      String(
        order.lines?.reduce((sum, line) => sum + line.shipped, 0) ?? 0,
      ),
      order.status,
      order.createdAt,
      order.delivery,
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
  link.download = `订单发货-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
};

export function ShippingPage({
  orders,
  products,
  permissions,
  loading = false,
  onOrderChange,
  onNotify,
}: {
  orders: Order[];
  products: Product[];
  permissions?: string[];
  loading?: boolean;
  onOrderChange: (order: Order) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<ShippingTab>("WAIT");
  const [query, setQuery] = useState("");
  const [warehouse, setWarehouse] = useState("全部仓库");
  const [delivery, setDelivery] = useState("全部方式");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(
    orders.find((order) => order.status === "待发货")?.id ?? orders[0]?.id ?? null,
  );
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("detail");
  const [editorKey, setEditorKey] = useState(0);
  const canShip =
    !permissions ||
    permissions.includes("merchant.order.ship") ||
    permissions.includes("merchant.order.read");
  const counts = {
    WAIT: orders.filter((order) => order.status === "待发货").length,
    PARTIAL: orders.filter((order) => order.status === "部分发货").length,
    SHIPPED: orders.filter(
      (order) =>
        order.status === "已发货" || order.status === "配送中",
    ).length,
    DONE: orders.filter((order) => order.status === "已完成").length,
    EXCEPTION: orders.filter((order) => order.status === "发货异常").length,
  };
  const filtered = orders.filter((order) => {
    if (tabForOrder(order) !== tab) return false;
    if (
      query &&
      !`${order.id}${order.buyer}${order.item}`.includes(query)
    )
      return false;
    if (warehouse !== "全部仓库" && order.warehouse !== warehouse) return false;
    if (delivery !== "全部方式" && order.delivery !== delivery) return false;
    return true;
  });
  const selectedOrder =
    orders.find((order) => order.id === selectedId) ?? filtered[0] ?? null;
  const selectedProduct = useMemo(
    () => (selectedOrder ? orderVisualProduct(selectedOrder, products) : null),
    [selectedOrder, products],
  );
  const todayShipped = orders.filter(
    (order) =>
      order.status === "已发货" ||
      order.status === "配送中" ||
      order.status === "已完成",
  ).length;

  const openDetail = (id: string) => {
    setSelectedId(id);
    setDrawerMode("detail");
    setEditorKey((value) => value + 1);
  };
  const openShip = (id: string) => {
    setSelectedId(id);
    setDrawerMode("ship");
    setEditorKey((value) => value + 1);
  };

  return (
    <div className="supplier-list-page shipping-page">
      <SupplierPageHeading
        title="订单发货"
        description="核对收货信息，分批发货并跟踪物流进度。"
        action={
          <button
            className="supplier-outline-button"
            onClick={() => exportOrders(filtered)}
          >
            <Icon name="external" size={15} />
            导出订单
          </button>
        }
      />
      <SupplierKpiStrip
        className="shipping-kpis"
        items={[
          {
            label: "待发货订单",
            value: counts.WAIT,
            helper: counts.WAIT ? "含优先处理订单" : "当前已全部处理",
            onClick: () => setTab("WAIT"),
          },
          {
            label: "部分发货",
            value: counts.PARTIAL,
            helper: "待完成剩余数量",
            onClick: () => setTab("PARTIAL"),
          },
          {
            label: "今天已发货",
            value: todayShipped,
            helper: "按当前已加载订单统计",
          },
          {
            label: "发货异常",
            value: counts.EXCEPTION,
            helper: "物流单号待核实",
            onClick: () => setTab("EXCEPTION"),
          },
        ]}
      />
      <div className="shipping-workspace">
        <section className="supplier-table-card shipping-table-card">
          <SupplierTabs
            value={tab}
            onChange={setTab}
            items={[
              { value: "WAIT", label: "待发货", count: counts.WAIT },
              { value: "PARTIAL", label: "部分发货", count: counts.PARTIAL },
              { value: "SHIPPED", label: "已发货", count: counts.SHIPPED },
              { value: "DONE", label: "已完成", count: counts.DONE },
              { value: "EXCEPTION", label: "发货异常", count: counts.EXCEPTION },
            ]}
          />
          <div className="shipping-filter-row">
            <label className="supplier-search">
              <Icon name="search" size={17} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索订单号 / 采购企业 / 商品"
                aria-label="搜索订单"
              />
            </label>
            <select
              value={warehouse}
              onChange={(event) => setWarehouse(event.target.value)}
              aria-label="发货仓库"
            >
              <option>全部仓库</option>
              <option>南昌总仓</option>
              <option>赣州仓</option>
            </select>
            <select
              value={delivery}
              onChange={(event) => setDelivery(event.target.value)}
              aria-label="发货方式"
            >
              <option>全部方式</option>
              <option>物流</option>
              <option>自提</option>
            </select>
            <button
              className="supplier-primary-button"
              onClick={() => onNotify("筛选条件已应用", "info")}
            >
              查询
            </button>
          </div>
          {loading ? (
            <SupplierTableSkeleton rows={6} />
          ) : (
            <div className="supplier-table shipping-table">
              <div className="supplier-table-head">
                <label className="supplier-checkbox">
                  <input
                    type="checkbox"
                    aria-label="全选订单"
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? new Set(filtered.map((order) => order.id))
                          : new Set(),
                      )
                    }
                  />
                  <i />
                </label>
                <span>订单编号</span>
                <span>采购企业</span>
                <span>商品 / 规格</span>
                <span>订单金额</span>
                <span>发货状态</span>
                <span>下单时间</span>
                <span>操作</span>
              </div>
              {filtered.map((order) => {
                const lines = order.lines ?? [];
                const total = lines.reduce((sum, line) => sum + line.quantity, 0);
                const shipped = lines.reduce(
                  (sum, line) => sum + line.shipped,
                  0,
                );
                return (
                  <div
                    className={`supplier-table-row ${
                      selectedOrder?.id === order.id ? "is-selected" : ""
                    }`}
                    key={order.id}
                    onClick={() => openDetail(order.id)}
                  >
                    <label
                      className="supplier-checkbox"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(order.id)}
                        onChange={() =>
                          setSelected((previous) => {
                            const next = new Set(previous);
                            if (next.has(order.id)) next.delete(order.id);
                            else next.add(order.id);
                            return next;
                          })
                        }
                        aria-label={`选择订单${order.id}`}
                      />
                      <i />
                    </label>
                    <span className="shipping-order-id">
                      <b>{order.id}</b>
                      <small>{order.delivery} · {order.warehouse}</small>
                    </span>
                    <span className="shipping-buyer">{order.buyer}</span>
                    <span className="shipping-product">
                      <MerchantProductVisual
                        product={orderVisualProduct(order, products)}
                      />
                      <span>
                        <b>{lines[0]?.title ?? order.item}</b>
                        <small>
                          应发 {total.toLocaleString()} · 已发{" "}
                          {shipped.toLocaleString()}
                        </small>
                      </span>
                    </span>
                    <span className="shipping-amount">{price(order.amount)}</span>
                    <span>
                      <i
                        className={`supplier-status-pill tone-${orderStatusTone(
                          order.status,
                        )}`}
                      >
                        {order.status}
                      </i>
                    </span>
                    <span>{order.createdAt}</span>
                    <span className="shipping-row-actions">
                      {order.status === "待发货" ||
                      order.status === "部分发货" ? (
                        <button
                          className="is-primary"
                          onClick={(event) => {
                            event.stopPropagation();
                            openShip(order.id);
                          }}
                        >
                          {order.status === "部分发货" ? "继续发货" : "发货"}
                        </button>
                      ) : (
                        <button
                          onClick={(event) => {
                            event.stopPropagation();
                            openDetail(order.id);
                          }}
                        >
                          查看物流
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              {filtered.length === 0 && (
                <EmptyState
                  title="当前没有匹配订单"
                  desc="切换发货状态或调整筛选条件后再试"
                />
              )}
            </div>
          )}
          <div className="supplier-table-footer shipping-footer">
            <div>
              <span>已选 {selected.size} 单</span>
              <button
                onClick={() =>
                  onNotify(
                    selected.size
                      ? "批量发货需要逐单填写物流信息，请选择订单后单个确认"
                      : "请先选择需要发货的订单",
                    "info",
                  )
                }
              >
                <Icon name="package" size={14} />
                批量发货
              </button>
              <button
                onClick={() =>
                  onNotify(
                    "面单打印接口尚未接入；当前不会生成虚假面单",
                    "warning",
                  )
                }
              >
                <Icon name="print" size={14} />
                批量打印面单
              </button>
            </div>
            <span>共 {filtered.length} 条</span>
          </div>
        </section>
        {selectedOrder && selectedProduct ? (
          <OrderDrawer
            key={`${selectedOrder.id}-${drawerMode}-${editorKey}`}
            order={selectedOrder}
            product={selectedProduct}
            mode={drawerMode}
            canShip={canShip}
            onModeChange={setDrawerMode}
            onOrderChange={(updated) => {
              onOrderChange(updated);
              setTab(tabForOrder(updated));
              setDrawerMode("detail");
            }}
            onNotify={onNotify}
            onClose={() => setSelectedId(null)}
          />
        ) : (
          <aside className="supplier-drawer shipping-empty-drawer">
            <EmptyState
              title="选择一条订单"
              desc="在左侧列表选择订单后查看详情与发货操作"
            />
          </aside>
        )}
      </div>
    </div>
  );
}

function OrderDrawer({
  order,
  product,
  mode,
  canShip,
  onModeChange,
  onOrderChange,
  onNotify,
  onClose,
}: {
  order: Order;
  product: Product;
  mode: DrawerMode;
  canShip: boolean;
  onModeChange: (mode: DrawerMode) => void;
  onOrderChange: (order: Order) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  const lines = order.lines ?? [];
  const [quantities, setQuantities] = useState<Record<string, number>>(
    Object.fromEntries(
      lines.map((line) => [line.id, Math.max(0, line.quantity - line.shipped)]),
    ),
  );
  const [carrier, setCarrier] = useState("顺丰速运");
  const [trackingNo, setTrackingNo] = useState("");
  const [pickupLocation, setPickupLocation] = useState(
    `${order.warehouse ?? "默认仓"} · 自提区`,
  );
  const [pickupExpiresAt, setPickupExpiresAt] = useState(
    formatDateTimeInput(new Date(Date.now() + 24 * 3600_000)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const total = lines.reduce((sum, line) => sum + line.quantity, 0);
  const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
  const remaining = Math.max(0, total - shipped);

  const confirmShipment = async () => {
    if (!canShip) {
      setError("当前账号没有发货权限");
      return;
    }
    const active = Object.fromEntries(
      Object.entries(quantities).filter(([, value]) => value > 0),
    );
    if (Object.keys(active).length === 0) {
      setError("请至少填写一个商品本次发货数量");
      return;
    }
    for (const line of lines) {
      const value = Number(quantities[line.id] ?? 0);
      const max = line.quantity - line.shipped;
      if (!Number.isInteger(value) || value < 0 || value > max) {
        setError(`“${line.title}”本次发货数量超出可发范围`);
        return;
      }
    }
    if (order.delivery === "物流") {
      if (!carrier.trim()) {
        setError("请选择物流公司");
        return;
      }
      if (!trackingNo.trim()) {
        setError("请填写真实物流单号");
        return;
      }
    } else {
      if (!pickupLocation.trim()) {
        setError("请填写自提地点");
        return;
      }
      if (new Date(pickupExpiresAt).getTime() <= Date.now()) {
        setError("自提有效期必须晚于当前时间");
        return;
      }
    }
    setError("");
    setBusy(true);
    try {
      const updated = await api.shipOrder(order, {
        quantities: active,
        carrier,
        trackingNo,
        pickupLocation,
        pickupExpiresAt: new Date(pickupExpiresAt).toISOString(),
      });
      onOrderChange(updated);
      onNotify(
        order.delivery === "自提"
          ? "自提备货已确认，请等待采购方凭码提货"
          : "发货已提交并记录真实物流单号",
        "success",
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "发货提交失败，请重试",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <SupplierDrawer
      title={mode === "detail" ? "订单详情" : "发货确认"}
      subtitle={`订单 ${order.id} · ${order.status}`}
      onClose={onClose}
      className="order-drawer"
    >
      <div className="order-drawer-scroll">
        <div className="order-drawer-product">
          <MerchantProductVisual product={product} />
          <div>
            <b>{lines[0]?.title ?? order.item}</b>
            <span>{order.deliveryInfo?.address ?? "—"}</span>
            <small>
              应发 {total.toLocaleString()} · 已发 {shipped.toLocaleString()}
            </small>
          </div>
        </div>
        <div className="order-section-title">订单信息</div>
        {mode === "detail" ? (
          <dl className="order-info-list">
            <div>
              <dt>采购企业</dt>
              <dd>{order.buyer}</dd>
            </div>
            <div>
              <dt>收货人</dt>
              <dd>
                {order.deliveryInfo?.receiver} · {order.deliveryInfo?.phone}
              </dd>
            </div>
            <div>
              <dt>收货地址</dt>
              <dd>{order.deliveryInfo?.address ?? "—"}</dd>
            </div>
            <div>
              <dt>发货方式</dt>
              <dd>{order.delivery}</dd>
            </div>
            <div>
              <dt>发货仓库</dt>
              <dd>{order.warehouse ?? "默认仓"}</dd>
            </div>
            <div>
              <dt>订单金额</dt>
              <dd className="is-price">{price(order.amount)}</dd>
            </div>
          </dl>
        ) : (
          <div className="shipment-compact-info">
            <div>
              <span>采购企业</span>
              <b>{order.buyer}</b>
            </div>
            <div>
              <span>收货地址</span>
              <b>{order.deliveryInfo?.address ?? "—"}</b>
            </div>
            <div>
              <span>交付信息</span>
              <b>
                {order.delivery} · {order.warehouse ?? "默认仓"}
              </b>
            </div>
          </div>
        )}
        <div className="fulfillment-progress">
          <div>
            <span>履约进度</span>
            <b>
              {shipped.toLocaleString()} / {total.toLocaleString()}
            </b>
          </div>
          <span>
            <i style={{ width: `${total ? (shipped / total) * 100 : 0}%` }} />
          </span>
        </div>
        {mode === "detail" ? (
          <>
            <div className="order-section-title">商品明细</div>
            <div className="order-line-list">
              {lines.map((line) => (
                <div key={line.id}>
                  <span>
                    <b>{line.title}</b>
                    <small>
                      应发 {line.quantity.toLocaleString()} · 已发{" "}
                      {line.shipped.toLocaleString()}
                    </small>
                  </span>
                  <b>{price(line.amount)}</b>
                </div>
              ))}
            </div>
            <div className="supplier-readonly-note">
              <Icon name="shield" size={16} />
              <span>
                发货提交会校验订单已支付、无售后冻结和累计发货数量，重复提交使用幂等键保护。
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="order-section-title">本次发货</div>
            <div className="shipment-quantity-list">
              {lines.map((line) => {
                const max = line.quantity - line.shipped;
                return (
                  <label key={line.id}>
                    <span>
                      <b>{line.title}</b>
                      <small>剩余 {max.toLocaleString()} 可发</small>
                    </span>
                    <div className="supplier-suffix-input">
                      <input
                        value={quantities[line.id] ?? 0}
                        inputMode="numeric"
                        aria-label={`${line.title}本次发货数量`}
                        onChange={(event) =>
                          setQuantities((previous) => ({
                            ...previous,
                            [line.id]: Number(event.target.value),
                          }))
                        }
                      />
                      <i>件</i>
                    </div>
                  </label>
                );
              })}
            </div>
            {order.delivery === "物流" ? (
              <div className="supplier-form-grid-2 shipment-logistics">
                <label className="supplier-form-field">
                  <span>
                    物流公司 <em>*</em>
                  </span>
                  <select
                    value={carrier}
                    onChange={(event) => setCarrier(event.target.value)}
                  >
                    <option>顺丰速运</option>
                    <option>京东物流</option>
                    <option>德邦物流</option>
                    <option>中通快运</option>
                    <option>安能物流</option>
                  </select>
                </label>
                <label className="supplier-form-field">
                  <span>
                    物流单号 <em>*</em>
                  </span>
                  <input
                    value={trackingNo}
                    onChange={(event) => setTrackingNo(event.target.value)}
                    placeholder="请填写真实物流单号"
                  />
                </label>
              </div>
            ) : (
              <div className="supplier-form-grid-2 shipment-logistics">
                <label className="supplier-form-field">
                  <span>自提地点</span>
                  <input
                    value={pickupLocation}
                    onChange={(event) => setPickupLocation(event.target.value)}
                  />
                </label>
                <label className="supplier-form-field">
                  <span>自提有效期</span>
                  <input
                    type="datetime-local"
                    value={pickupExpiresAt}
                    onChange={(event) => setPickupExpiresAt(event.target.value)}
                  />
                </label>
              </div>
            )}
            {error && (
              <div className="supplier-inline-error">
                <Icon name="alert" size={15} />
                {error}
              </div>
            )}
            <div className="supplier-readonly-note">
              <Icon name="shield" size={16} />
              <span>
                本次最多可发 {remaining.toLocaleString()} 件。发货前请核对实物数量、收货地址与物流单号；重复提交不会生成第二次发货记录。
              </span>
            </div>
          </>
        )}
      </div>
      <div className="supplier-drawer-footer order-drawer-footer">
        {mode === "detail" ? (
          <>
            <button
              className="supplier-outline-button"
              onClick={() =>
                onNotify(
                  "面单打印接口尚未接入，当前不会生成虚假面单",
                  "warning",
                )
              }
            >
              <Icon name="print" size={15} />
              打印面单
            </button>
            {(order.status === "待发货" ||
              order.status === "部分发货") && (
              <button
                className="supplier-primary-button wide"
                disabled={!canShip}
                onClick={() => onModeChange("ship")}
              >
                {canShip
                  ? order.status === "部分发货"
                    ? "继续发货"
                    : "去发货"
                  : "无发货权限"}
              </button>
            )}
          </>
        ) : (
          <>
            <button
              className="supplier-outline-button"
              onClick={() => onModeChange("detail")}
            >
              取消
            </button>
            <button
              className="supplier-primary-button"
              disabled={!canShip || busy}
              onClick={() => void confirmShipment()}
            >
              {busy ? "提交中…" : "确认发货"}
            </button>
          </>
        )}
      </div>
    </SupplierDrawer>
  );
}
