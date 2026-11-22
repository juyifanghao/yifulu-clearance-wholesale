import { useCallback, useEffect, useMemo, useState } from "react";
import { MerchantProductVisual } from "../../components/MerchantProductVisual";
import { CopyId, EmptyState, Icon, shortCode } from "../../components/ui";
import { api } from "../../services/api";
import type { Order, Product, ToastMessage } from "../../types";
import {
  formatMerchantError,
  loadMerchantShipments,
  verifyMerchantPickupCode,
  type MerchantShipment,
} from "./merchantApi";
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

const CARRIER_PILLS = [
  "顺丰速运",
  "中通快运",
  "德邦快递",
  "安能物流",
  "京东物流",
];

const deliveryDisplayLabel = (delivery: Order["delivery"]) =>
  delivery === "自提" ? "到店自提" : "快递发货";

const orderVisualProduct = (order: Order, products: Product[]): Product => {
  const firstLine = order.lines?.[0];
  const matched = products.find(
    (product) =>
      product.id === firstLine?.stockId ||
      product.id === firstLine?.listingId ||
      product.listingId === firstLine?.listingId ||
      (firstLine && product.title.includes(firstLine.title.split(" · ")[0])),
  );
  if (matched) {
    return {
      ...matched,
      imageUrl: order.imageUrl ?? firstLine?.imageUrl ?? matched.imageUrl,
    };
  }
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
    cover: "品",
    accent: order.mode === "wholesale" ? "steel" : "wood",
    imageUrl: order.imageUrl ?? firstLine?.imageUrl,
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
  merchantId,
  permissions,
  loading = false,
  onOrderChange,
  onNotify,
}: {
  orders: Order[];
  products: Product[];
  merchantId?: string;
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
    orders.find((order) => order.status === "待发货")?.id ??
      orders[0]?.id ??
      null,
  );
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("detail");
  const [editorKey, setEditorKey] = useState(0);
  const [shipments, setShipments] = useState<MerchantShipment[]>([]);
  const [quickBusyOrderId, setQuickBusyOrderId] = useState<string | null>(null);
  const [rowPickupCodes, setRowPickupCodes] = useState<Record<string, string>>(
    {},
  );
  const [rowVerifyBusyId, setRowVerifyBusyId] = useState<string | null>(null);

  const effectiveMerchantId =
    merchantId || orders[0]?.merchantId || products[0]?.merchantId || "";
  const canShip =
    !permissions || permissions.includes("merchant.order.ship");
  const canVerifyPickup =
    !permissions || permissions.includes("merchant.pickup.verify");

  const reloadShipments = useCallback(async () => {
    if (!api.isLive() || !effectiveMerchantId) return;
    try {
      const list = await loadMerchantShipments(effectiveMerchantId);
      setShipments(list);
    } catch {
      // Shipments read uses same permission set as orders; ignore transient failure
    }
  }, [effectiveMerchantId]);

  useEffect(() => {
    void reloadShipments();
  }, [reloadShipments, orders.length]);

  const shipmentsByOrder = useMemo(() => {
    const map = new Map<string, MerchantShipment[]>();
    for (const s of shipments) {
      const arr = map.get(s.orderId) ?? [];
      arr.push(s);
      map.set(s.orderId, arr);
    }
    return map;
  }, [shipments]);

  const readyPickupShipments = useMemo(
    () =>
      shipments.filter((s) => s.method === "PICKUP" && s.state === "READY"),
    [shipments],
  );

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
  const warehouses = useMemo(
    () =>
      Array.from(
        new Set(orders.map((order) => order.warehouse).filter(Boolean)),
      ) as string[],
    [orders],
  );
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

  const quickReadyPickup = async (order: Order) => {
    if (!canShip) {
      onNotify("当前岗位无发货备货权限", "warning");
      return;
    }
    const active = Object.fromEntries(
      (order.lines ?? [])
        .map((line) => [line.id, Math.max(0, line.quantity - line.shipped)])
        .filter(([, qty]) => Number(qty) > 0),
    );
    if (Object.keys(active).length === 0) {
      onNotify("该订单商品已全部备妥", "info");
      return;
    }
    const fallbackLoc =
      order.deliveryInfo?.pickupPointId
        ? ""
        : order.deliveryInfo?.address && order.deliveryInfo.address !== "—"
          ? order.deliveryInfo.address
          : "门店自提处";
    setQuickBusyOrderId(order.id);
    try {
      const updated = await api.shipOrder(order, {
        quantities: active,
        carrier: "",
        trackingNo: "",
        pickupLocation: fallbackLoc,
        pickupExpiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
      });
      onOrderChange(updated);
      await reloadShipments();
      setSelectedId(updated.id);
      setTab(tabForOrder(updated));
      setDrawerMode("detail");
      onNotify("已备妥并通知买家到店自提（7天内有效）", "success");
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "自提备货提交失败",
        "warning",
      );
    } finally {
      setQuickBusyOrderId(null);
    }
  };

  const quickVerifyRowPickup = async (
    order: Order,
    shipment: MerchantShipment,
  ) => {
    if (!canVerifyPickup) {
      onNotify("当前岗位无提货码核销权限", "warning");
      return;
    }
    const code = (rowPickupCodes[shipment.id] ?? "").trim();
    if (!code) {
      onNotify("请先输入8位提货码", "warning");
      return;
    }
    setRowVerifyBusyId(shipment.id);
    try {
      const verified = await verifyMerchantPickupCode(shipment.id, code);
      setShipments((prev) =>
        prev.map((s) => (s.id === verified.id ? verified : s)),
      );
      const completedLines = (order.lines ?? []).map((line) => ({
        ...line,
        shipped: line.quantity,
        received: line.quantity,
      }));
      const completedOrder: Order = {
        ...order,
        status: "已完成",
        state: "COMPLETED",
        version: (order.version ?? 0) + 1,
        lines: completedLines,
      };
      onOrderChange(completedOrder);
      setSelectedId(order.id);
      setTab("DONE");
      onNotify("提货码核销成功，订单已完成交接", "success");
    } catch (cause) {
      onNotify(formatMerchantError(cause, "提货码核销未通过"), "warning");
    } finally {
      setRowVerifyBusyId(null);
    }
  };

  return (
    <div className="supplier-list-page shipping-page">
      <SupplierPageHeading
        title="订单发货"
        action={
          <button
            className="supplier-outline-button"
            onClick={() => exportOrders(filtered)}
          >
            <Icon name="external" size={15} />
            导出 CSV
          </button>
        }
      />
      <SupplierKpiStrip
        className="shipping-kpis"
        items={[
          {
            label: "待发货订单",
            value: counts.WAIT,
            helper: counts.WAIT ? "优先安排出库" : "当前已全部处理",
            onClick: () => setTab("WAIT"),
          },
          {
            label: "部分发货",
            value: counts.PARTIAL,
            helper: "待发剩余数量",
            onClick: () => setTab("PARTIAL"),
          },
          {
            label: "待自提核销",
            value: readyPickupShipments.length,
            dot: readyPickupShipments.length > 0 ? "orange" : "gray",
            helper: "买家到店凭码核销",
            onClick: () => {
              setTab("SHIPPED");
              if (readyPickupShipments[0]) {
                openDetail(readyPickupShipments[0].orderId);
              }
            },
          },
          {
            label: "已发 / 配送中",
            value: todayShipped,
            helper: "物流与自提合计",
          },
          {
            label: "已完成交接",
            value: counts.DONE,
            dot: "green",
            helper: "签收或核销完结",
            onClick: () => setTab("DONE"),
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
              {warehouses.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <select
              value={delivery}
              onChange={(event) => setDelivery(event.target.value)}
              aria-label="发货方式"
            >
              <option value="全部方式">全部方式</option>
              <option value="物流">快递发货</option>
              <option value="自提">到店自提</option>
            </select>
            <button
              className="supplier-primary-button"
              onClick={() => {
                void reloadShipments();
                onNotify("已刷新订单与自提状态", "info");
              }}
            >
              刷新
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
                <span>订单信息</span>
                <span>收货联系人</span>
                <span>商品与履约量</span>
                <span>订单金额</span>
                <span>状态</span>
                <span>下单时间</span>
                <span>快捷操作</span>
              </div>
              {filtered.map((order) => {
                const lines = order.lines ?? [];
                const total = lines.reduce((sum, line) => sum + line.quantity, 0);
                const shipped = lines.reduce(
                  (sum, line) => sum + line.shipped,
                  0,
                );
                const orderShips = shipmentsByOrder.get(order.id) ?? [];
                const readyPickupShipment = orderShips.find(
                  (s) => s.method === "PICKUP" && s.state === "READY",
                );
                const hasReadyPickup = Boolean(readyPickupShipment);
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
                      <CopyId id={order.id} />
                      <small>
                        {deliveryDisplayLabel(order.delivery)}
                        {order.deliveryInfo?.pickupPointName
                          ? ` · ${order.deliveryInfo.pickupPointName}`
                          : order.warehouse
                            ? ` · ${order.warehouse}`
                            : ""}
                      </small>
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
                        {hasReadyPickup ? "待自提" : order.status}
                      </i>
                    </span>
                    <span>{order.createdAt}</span>
                    <span
                      className="shipping-row-actions"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {order.status === "待发货" ||
                      order.status === "部分发货" ? (
                        order.delivery === "自提" ? (
                          <button
                            type="button"
                            className="is-primary"
                            disabled={
                              !canShip || quickBusyOrderId === order.id
                            }
                            onClick={() => void quickReadyPickup(order)}
                          >
                            {quickBusyOrderId === order.id
                              ? "通知中…"
                              : "备妥通知自提"}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="is-primary"
                            onClick={() => openShip(order.id)}
                          >
                            {order.status === "部分发货" ? "继续发货" : "发货"}
                          </button>
                        )
                      ) : readyPickupShipment ? (
                        <div className="inline-pickup-verify">
                          <input
                            value={rowPickupCodes[readyPickupShipment.id] ?? ""}
                            onChange={(e) =>
                              setRowPickupCodes((prev) => ({
                                ...prev,
                                [readyPickupShipment.id]: e.target.value,
                              }))
                            }
                            placeholder="输入提货码"
                            aria-label="列表快捷提货码输入"
                          />
                          <button
                            type="button"
                            className="is-primary"
                            disabled={
                              !canVerifyPickup ||
                              rowVerifyBusyId === readyPickupShipment.id
                            }
                            onClick={() =>
                              void quickVerifyRowPickup(
                                order,
                                readyPickupShipment,
                              )
                            }
                          >
                            {rowVerifyBusyId === readyPickupShipment.id
                              ? "核销…"
                              : "立即核销"}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openDetail(order.id)}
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
            </div>
            <span>共 {filtered.length} 条</span>
          </div>
        </section>
        {selectedOrder && selectedProduct ? (
          <OrderDrawer
            key={`${selectedOrder.id}-${drawerMode}-${editorKey}`}
            order={selectedOrder}
            product={selectedProduct}
            orderShipments={shipmentsByOrder.get(selectedOrder.id) ?? []}
            mode={drawerMode}
            canShip={canShip}
            canVerifyPickup={canVerifyPickup}
            onModeChange={setDrawerMode}
            onShipmentCreated={async (updated) => {
              onOrderChange(updated);
              await reloadShipments();
              setTab(tabForOrder(updated));
              setDrawerMode("detail");
            }}
            onPickupVerified={(updatedShipment) => {
              setShipments((prev) =>
                prev.map((s) =>
                  s.id === updatedShipment.id ? updatedShipment : s,
                ),
              );
              const completedLines = (selectedOrder.lines ?? []).map((line) => ({
                ...line,
                shipped: line.quantity,
                received: line.quantity,
              }));
              const completedOrder: Order = {
                ...selectedOrder,
                status: "已完成",
                state: "COMPLETED",
                version: (selectedOrder.version ?? 0) + 1,
                lines: completedLines,
              };
              onOrderChange(completedOrder);
              setTab("DONE");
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
  orderShipments,
  mode,
  canShip,
  canVerifyPickup,
  onModeChange,
  onShipmentCreated,
  onPickupVerified,
  onNotify,
  onClose,
}: {
  order: Order;
  product: Product;
  orderShipments: MerchantShipment[];
  mode: DrawerMode;
  canShip: boolean;
  canVerifyPickup: boolean;
  onModeChange: (mode: DrawerMode) => void;
  onShipmentCreated: (order: Order) => Promise<void> | void;
  onPickupVerified: (shipment: MerchantShipment) => void;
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
  const [pickupLocation, setPickupLocation] = useState(() => {
    const snappedName = order.deliveryInfo?.pickupPointName;
    const addr = order.deliveryInfo?.address;
    if (snappedName && addr && addr !== "—") return `${snappedName} · ${addr}`;
    if (addr && addr !== "—") return addr;
    return `${order.warehouse ?? "默认门店"} · 自提处`;
  });
  const [pickupExpiresAt, setPickupExpiresAt] = useState(
    formatDateTimeInput(new Date(Date.now() + 7 * 86400_000)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});
  const [verifyingShipmentId, setVerifyingShipmentId] = useState<string | null>(
    null,
  );
  const [pickupError, setPickupError] = useState("");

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
      await onShipmentCreated(updated);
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

  const handleVerifyPickup = async (shipment: MerchantShipment) => {
    if (!canVerifyPickup) {
      setPickupError("当前岗位无核销提货码权限");
      return;
    }
    const code = (pickupCodes[shipment.id] ?? "").trim();
    if (!code) {
      setPickupError("请输入买家出示的自提核销码");
      return;
    }
    setPickupError("");
    setVerifyingShipmentId(shipment.id);
    try {
      const verified = await verifyMerchantPickupCode(shipment.id, code);
      onPickupVerified(verified);
      onNotify("提货码核销成功，订单已完成交接", "success");
    } catch (cause) {
      setPickupError(formatMerchantError(cause, "提货码核销未通过"));
    } finally {
      setVerifyingShipmentId(null);
    }
  };

  return (
    <SupplierDrawer
      title={mode === "detail" ? "订单详情" : "发货确认"}
      subtitle={`${shortCode(order.id)} · ${order.status}`}
      onClose={onClose}
      className="order-drawer"
    >
      <div className="order-drawer-scroll">
        <div className="order-drawer-product">
          <MerchantProductVisual product={product} />
          <div>
            <b>{lines[0]?.title ?? order.item}</b>
            <span>
              {order.deliveryInfo?.pickupPointName
                ? `${order.deliveryInfo.pickupPointName} · ${order.deliveryInfo.address}`
                : (order.deliveryInfo?.address ?? "—")}
            </span>
            <small>
              应发 {total.toLocaleString()} · 已发 {shipped.toLocaleString()}
            </small>
          </div>
        </div>
        <div className="order-section-title">订单信息</div>
        {mode === "detail" ? (
          <dl className="order-info-list">
            <div>
              <dt>订单编号</dt>
              <dd>
                <CopyId id={order.id} />
              </dd>
            </div>
            <div>
              <dt>收货人</dt>
              <dd>
                {order.deliveryInfo?.receiver || order.buyer}
                {order.deliveryInfo?.phone
                  ? ` · ${order.deliveryInfo.phone}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>收货或自提地点</dt>
              <dd>
                {order.deliveryInfo?.pickupPointName
                  ? `${order.deliveryInfo.pickupPointName} · ${order.deliveryInfo.address}`
                  : (order.deliveryInfo?.address ?? "—")}
              </dd>
            </div>
            <div>
              <dt>交付方式</dt>
              <dd>{deliveryDisplayLabel(order.delivery)}</dd>
            </div>
            <div>
              <dt>订单金额</dt>
              <dd className="is-price">{price(order.amount)}</dd>
            </div>
          </dl>
        ) : (
          <div className="shipment-compact-info">
            <div>
              <span>收货联系人</span>
              <b>{order.buyer}</b>
            </div>
            <div>
              <span>收货或自提地址</span>
              <b>{order.deliveryInfo?.address ?? "—"}</b>
            </div>
            <div>
              <span>交付方式</span>
              <b>{deliveryDisplayLabel(order.delivery)}</b>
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
          <svg
            className="fulfillment-progress-svg"
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <rect x="0" y="0" width="100" height="6" rx="3" fill="#ebeff5" />
            <rect
              x="0"
              y="0"
              width={total ? Math.min(100, (shipped / total) * 100) : 0}
              height="6"
              rx="3"
              fill="#ff5b0a"
            />
          </svg>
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

            {orderShipments.length > 0 && (
              <>
                <div className="order-section-title">发货与自提记录</div>
                <div className="merchant-shipment-list">
                  {orderShipments.map((shipment) => {
                    const isReadyPickup =
                      shipment.method === "PICKUP" && shipment.state === "READY";
                    return (
                      <div
                        className="merchant-shipment-card"
                        key={shipment.id}
                      >
                        <div className="merchant-shipment-head">
                          <b>
                            {shipment.method === "PICKUP"
                              ? `门店自提单 ${shortCode(shipment.id)}`
                              : `${shipment.carrier} · ${shipment.trackingNo}`}
                          </b>
                          <i
                            className={`supplier-status-pill ${
                              shipment.state === "RECEIVED"
                                ? "tone-green"
                                : isReadyPickup
                                  ? "tone-orange"
                                  : "tone-blue"
                            }`}
                          >
                            {shipment.state === "READY"
                              ? "待自提"
                              : shipment.state === "RECEIVED"
                                ? "已提货"
                                : "运输中"}
                          </i>
                        </div>
                        {shipment.method === "PICKUP" && (
                          <small>
                            自提门店：{shipment.pickupLocation || "门店自提处"} ·
                            有效期至{" "}
                            {shipment.pickupExpiresAt
                              .replace("T", " ")
                              .slice(0, 16)}
                          </small>
                        )}
                        {isReadyPickup && (
                          <div className="merchant-pickup-verify-box">
                            <label className="supplier-form-field">
                              <span>8位提货码核销</span>
                              <div className="merchant-pickup-verify-row">
                                <input
                                  value={pickupCodes[shipment.id] ?? ""}
                                  onChange={(e) => {
                                    setPickupError("");
                                    setPickupCodes((prev) => ({
                                      ...prev,
                                      [shipment.id]: e.target.value,
                                    }));
                                  }}
                                  placeholder="输入提货码"
                                  aria-label="核销提货码输入框"
                                />
                                <button
                                  type="button"
                                  className="supplier-primary-button"
                                  disabled={
                                    !canVerifyPickup ||
                                    verifyingShipmentId === shipment.id
                                  }
                                  title={
                                    canVerifyPickup
                                      ? undefined
                                      : "当前岗位无自提核销权限"
                                  }
                                  onClick={() =>
                                    void handleVerifyPickup(shipment)
                                  }
                                >
                                  {verifyingShipmentId === shipment.id
                                    ? "核销中…"
                                    : "立即核销"}
                                </button>
                              </div>
                            </label>
                            {pickupError && (
                              <div className="supplier-inline-error pickup-verify-error">
                                <Icon name="alert" size={15} />
                                {pickupError}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="order-section-title">本次发货数量（已默认填满剩余可发量）</div>
            <div className="shipment-quantity-list">
              {lines.map((line) => {
                const max = line.quantity - line.shipped;
                return (
                  <label key={line.id}>
                    <span>
                      <b>{line.title}</b>
                      <small>待发 {max.toLocaleString()} 件</small>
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
              <>
                <div className="quick-pill-bar mb-10">
                  {CARRIER_PILLS.map((pill) => (
                    <button
                      type="button"
                      key={pill}
                      className={`quick-pill ${
                        carrier === pill ? "is-active" : ""
                      }`}
                      onClick={() => setCarrier(pill)}
                    >
                      {pill}
                    </button>
                  ))}
                </div>
                <div className="supplier-form-grid-2 shipment-logistics">
                  <label className="supplier-form-field">
                    <span>
                      快递公司 <em>*</em>
                    </span>
                    <select
                      value={carrier}
                      onChange={(event) => setCarrier(event.target.value)}
                    >
                      {CARRIER_PILLS.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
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
              </>
            ) : (
              <div className="supplier-form-grid-2 shipment-logistics">
                <label className="supplier-form-field">
                  <span>自提门店地点</span>
                  <input
                    value={pickupLocation}
                    onChange={(event) => setPickupLocation(event.target.value)}
                  />
                </label>
                <label className="supplier-form-field">
                  <span>自提有效期（默认7天）</span>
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
              <span>本次最多可发 {remaining.toLocaleString()} 件。</span>
            </div>
          </>
        )}
      </div>
      <div className="supplier-drawer-footer order-drawer-footer">
        {mode === "detail" ? (
          <>
            <span />
            {(order.status === "待发货" || order.status === "部分发货") &&
              (order.delivery === "自提" ? (
                <button
                  type="button"
                  className="supplier-primary-button wide"
                  disabled={!canShip || busy}
                  onClick={() => void confirmShipment()}
                >
                  {busy
                    ? "通知中…"
                    : canShip
                      ? "备妥通知自提"
                      : "无发货权限"}
                </button>
              ) : (
                <button
                  type="button"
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
              ))}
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
