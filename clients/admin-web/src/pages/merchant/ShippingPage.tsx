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
  copyTextToClipboard,
  formatDateTimeInput,
  price,
} from "./shared";

type ShippingTab = "WAIT" | "PARTIAL" | "PICKUP_WAIT" | "SHIPPED" | "DONE";
type DrawerMode = "detail" | "ship";

const tabForOrder = (order: Order): ShippingTab => {
  if (order.status === "待发货") return "WAIT";
  if (order.status === "部分发货") return "PARTIAL";
  if (order.status === "已完成") return "DONE";
  return "SHIPPED";
};

const orderStatusTone = (status: Order["status"], hasReadyPickup = false) => {
  if (hasReadyPickup) return "orange";
  if (status === "待发货") return "orange";
  if (status === "部分发货") return "blue";
  if (status === "已完成") return "gray";
  return "green";
};

const CARRIER_PILLS = [
  "顺丰速运",
  "中通快递",
  "圆通速递",
  "韵达快递",
  "申通快递",
  "京东物流",
  "德邦快递",
];

const deliveryDisplayLabel = (delivery: Order["delivery"]) =>
  delivery === "自提" ? "到店自提" : "快递发货";

const formatReceiverCopyText = (order: Order): string => {
  const rec = order.deliveryInfo?.receiver || order.buyer;
  const phone =
    order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
      ? order.deliveryInfo.phone
      : "";
  const addr = order.deliveryInfo?.pickupPointName
    ? `${order.deliveryInfo.pickupPointName} · ${order.deliveryInfo.address}`
    : (order.deliveryInfo?.address ?? "");
  return [rec, phone, addr].filter(Boolean).join(" ");
};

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
      "采购客户",
      "商品明细",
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
      deliveryDisplayLabel(order.delivery),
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("detail");
  const [editorKey, setEditorKey] = useState(0);
  const [shipments, setShipments] = useState<MerchantShipment[]>([]);
  const [quickBusyOrderId, setQuickBusyOrderId] = useState<string | null>(null);
  const [rowPickupCodes, setRowPickupCodes] = useState<Record<string, string>>(
    {},
  );
  const [rowVerifyBusyId, setRowVerifyBusyId] = useState<string | null>(null);

  // Top pickup verification station state
  const [stationShipmentId, setStationShipmentId] = useState("");
  const [stationCode, setStationCode] = useState("");
  const [stationBusy, setStationBusy] = useState(false);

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
      // Ignore transient failure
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

  useEffect(() => {
    if (
      readyPickupShipments.length > 0 &&
      !readyPickupShipments.some((s) => s.id === stationShipmentId)
    ) {
      setStationShipmentId(readyPickupShipments[0].id);
    }
  }, [readyPickupShipments, stationShipmentId]);

  const readyPickupOrderIds = useMemo(
    () => new Set(readyPickupShipments.map((s) => s.orderId)),
    [readyPickupShipments],
  );

  const counts = {
    WAIT: orders.filter((order) => order.status === "待发货").length,
    PARTIAL: orders.filter((order) => order.status === "部分发货").length,
    PICKUP_WAIT: readyPickupShipments.length,
    SHIPPED: orders.filter(
      (order) => order.status === "已发货" || order.status === "配送中",
    ).length,
    DONE: orders.filter((order) => order.status === "已完成").length,
  };

  const warehouses = useMemo(
    () =>
      Array.from(
        new Set(orders.map((order) => order.warehouse).filter(Boolean)),
      ) as string[],
    [orders],
  );

  const filtered = orders.filter((order) => {
    if (tab === "PICKUP_WAIT") {
      if (!readyPickupOrderIds.has(order.id)) return false;
    } else if (tabForOrder(order) !== tab) {
      return false;
    }
    if (
      query &&
      !`${order.id}${order.buyer}${order.item}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    ) {
      return false;
    }
    if (warehouse !== "全部仓库" && order.warehouse !== warehouse) return false;
    if (delivery !== "全部方式" && order.delivery !== delivery) return false;
    return true;
  });

  const selectedOrder = selectedId
    ? (orders.find((order) => order.id === selectedId) ?? null)
    : null;
  const selectedProduct = useMemo(
    () => (selectedOrder ? orderVisualProduct(selectedOrder, products) : null),
    [selectedOrder, products],
  );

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
    const fallbackLoc = order.deliveryInfo?.pickupPointId
      ? ""
      : order.deliveryInfo?.address && order.deliveryInfo.address !== "—"
        ? order.deliveryInfo.address
        : "门店自提处";
    const expiresIso = new Date(Date.now() + 7 * 86400_000).toISOString();
    setQuickBusyOrderId(order.id);
    try {
      const updated = await api.shipOrder(order, {
        quantities: active,
        carrier: "",
        trackingNo: "",
        pickupLocation: fallbackLoc,
        pickupExpiresAt: expiresIso,
      });
      onOrderChange(updated);
      if (api.isLive()) {
        await reloadShipments();
      } else {
        const mockShipment: MerchantShipment = {
          id: `ship_pk_${Date.now()}`,
          version: 0,
          ownerId: order.buyerId ?? "",
          merchantId: effectiveMerchantId,
          orderId: order.id,
          method: "PICKUP",
          quantities: active,
          received: {},
          carrier: "",
          trackingNo: "",
          pickupLocation:
            order.deliveryInfo?.pickupPointName || fallbackLoc || "门店自提处",
          pickupExpiresAt: expiresIso,
          state: "READY",
        };
        setShipments((prev) => [mockShipment, ...prev]);
      }
      setTab("PICKUP_WAIT");
      onNotify("已备妥并通知买家到店自提（7天内有效）", "success");
    } catch (cause) {
      onNotify(
        formatMerchantError(cause, "自提备货提交失败"),
        "warning",
      );
    } finally {
      setQuickBusyOrderId(null);
    }
  };

  const applyVerifiedPickupState = (
    order: Order,
    verified: MerchantShipment,
  ) => {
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
    setTab("DONE");
    onNotify("提货码核销成功，订单已完成交接", "success");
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
      onNotify("请输入买家出示的提货码", "warning");
      return;
    }
    setRowVerifyBusyId(shipment.id);
    try {
      const verified = api.isLive()
        ? await verifyMerchantPickupCode(shipment.id, code)
        : { ...shipment, state: "RECEIVED" as const, version: shipment.version + 1 };
      applyVerifiedPickupState(order, verified);
    } catch (cause) {
      onNotify(formatMerchantError(cause, "提货码核销未通过"), "warning");
    } finally {
      setRowVerifyBusyId(null);
    }
  };

  const submitStationVerify = async () => {
    if (!canVerifyPickup) {
      onNotify("当前岗位无提货码核销权限", "warning");
      return;
    }
    const targetShipment = readyPickupShipments.find(
      (s) => s.id === stationShipmentId,
    );
    if (!targetShipment) {
      onNotify("当前暂无待核销的自提单", "info");
      return;
    }
    const trimmed = stationCode.trim();
    if (!trimmed) {
      onNotify("请输入买家出示的 8 位提货码", "warning");
      return;
    }
    const targetOrder = orders.find((o) => o.id === targetShipment.orderId);
    setStationBusy(true);
    try {
      const verified = api.isLive()
        ? await verifyMerchantPickupCode(targetShipment.id, trimmed)
        : {
            ...targetShipment,
            state: "RECEIVED" as const,
            version: targetShipment.version + 1,
          };
      setStationCode("");
      if (targetOrder) {
        applyVerifiedPickupState(targetOrder, verified);
      } else {
        await reloadShipments();
        onNotify("提货码核销成功", "success");
      }
    } catch (cause) {
      onNotify(formatMerchantError(cause, "提货码核销未通过"), "warning");
    } finally {
      setStationBusy(false);
    }
  };

  return (
    <div className="supplier-list-page shipping-page">
      <SupplierPageHeading
        title="订单发货"
        action={
          <button
            type="button"
            className="supplier-outline-button"
            onClick={() => exportOrders(filtered)}
          >
            <Icon name="download" size={15} />
            导出订单 CSV
          </button>
        }
      />
      <SupplierKpiStrip
        className="shipping-kpis"
        items={[
          {
            label: "待发货订单",
            value: counts.WAIT,
            dot: counts.WAIT > 0 ? "orange" : "gray",
            helper: counts.WAIT ? "优先安排出库" : "当前已全部处理",
            active: tab === "WAIT",
            onClick: () => setTab("WAIT"),
          },
          {
            label: "部分发货",
            value: counts.PARTIAL,
            dot: "blue",
            helper: "拆单待发余量",
            active: tab === "PARTIAL",
            onClick: () => setTab("PARTIAL"),
          },
          {
            label: "待自提核销",
            value: counts.PICKUP_WAIT,
            dot: counts.PICKUP_WAIT > 0 ? "orange" : "gray",
            helper: "到店凭码核销",
            active: tab === "PICKUP_WAIT",
            onClick: () => setTab("PICKUP_WAIT"),
          },
          {
            label: "已发 / 运输中",
            value: counts.SHIPPED,
            dot: "green",
            helper: "等待买家签收",
            active: tab === "SHIPPED",
            onClick: () => setTab("SHIPPED"),
          },
          {
            label: "已完成交接",
            value: counts.DONE,
            dot: "gray",
            helper: "签收或核销完结",
            active: tab === "DONE",
            onClick: () => setTab("DONE"),
          },
        ]}
      />

      {(readyPickupShipments.length > 0 || tab === "PICKUP_WAIT") && (
        <section className="pickup-station-banner" aria-label="到店自提核销台">
          <div className="pickup-station-info">
            <span className="pickup-station-icon">
              <Icon name="shop" size={20} />
            </span>
            <div>
              <b>到店自提核销台</b>
              <small>
                {readyPickupShipments.length > 0
                  ? `当前有 ${readyPickupShipments.length} 笔备妥待提订单，输入买家出示的提货码按回车即可核销`
                  : "买家下单选择自提并由门店点击「备妥通知自提」后，可在此快速凭码核销"}
              </small>
            </div>
          </div>
          {readyPickupShipments.length > 0 && (
            <div className="pickup-station-controls">
              <select
                value={stationShipmentId}
                onChange={(e) => setStationShipmentId(e.target.value)}
                aria-label="选择待自提核销单"
              >
                {readyPickupShipments.map((sh) => {
                  const ord = orders.find((o) => o.id === sh.orderId);
                  return (
                    <option key={sh.id} value={sh.id}>
                      #{shortCode(sh.orderId)} · {ord?.buyer ?? "自提客户"} ·{" "}
                      {sh.pickupLocation || "门店自提"}
                    </option>
                  );
                })}
              </select>
              <input
                value={stationCode}
                onChange={(e) => setStationCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void submitStationVerify();
                  }
                }}
                placeholder="输入 8 位提货码（回车核销）"
                aria-label="自提核销台提货码"
              />
              <button
                type="button"
                className="supplier-primary-button"
                disabled={!canVerifyPickup || stationBusy}
                onClick={() => void submitStationVerify()}
              >
                {stationBusy ? "核销中…" : "立即核销"}
              </button>
            </div>
          )}
        </section>
      )}

      <div className="shipping-workspace">
        <section className="supplier-table-card shipping-table-card">
          <SupplierTabs
            value={tab}
            onChange={setTab}
            items={[
              { value: "WAIT", label: "待发货", count: counts.WAIT },
              { value: "PARTIAL", label: "部分发货", count: counts.PARTIAL },
              {
                value: "PICKUP_WAIT",
                label: "待自提",
                count: counts.PICKUP_WAIT,
              },
              { value: "SHIPPED", label: "已发货", count: counts.SHIPPED },
              { value: "DONE", label: "已完成", count: counts.DONE },
            ]}
          />
          <div className="shipping-filter-row">
            <label className="supplier-search">
              <Icon name="search" size={17} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索订单号 / 收货联系人 / 商品名称"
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
              type="button"
              className="supplier-outline-button"
              onClick={() => {
                void reloadShipments();
                onNotify("已同步最新发货与自提状态", "info");
              }}
            >
              <Icon name="refresh" size={15} />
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
                    checked={
                      filtered.length > 0 &&
                      filtered.every((o) => selected.has(o.id))
                    }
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
                <span>订单与网点</span>
                <span>收货联系人</span>
                <span>商品与履约量</span>
                <span>订单金额</span>
                <span>状态</span>
                <span>下单时间</span>
                <span>快捷操作</span>
              </div>
              {filtered.map((order) => {
                const lines = order.lines ?? [];
                const total = lines.reduce(
                  (sum, line) => sum + line.quantity,
                  0,
                );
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
                          hasReadyPickup,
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
                            {order.status === "部分发货" ? "继续发货" : "去发货"}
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
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void quickVerifyRowPickup(
                                  order,
                                  readyPickupShipment,
                                );
                              }
                            }}
                            placeholder="提货码"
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
                          查看详情
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              {filtered.length === 0 && (
                <EmptyState
                  title="当前没有匹配订单"
                  desc="切换状态标签或调整筛选条件后再试"
                />
              )}
            </div>
          )}
          <div className="supplier-table-footer shipping-footer">
            <div>
              <span>已选 {selected.size} 单</span>
              {selected.size > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    exportOrders(orders.filter((o) => selected.has(o.id)))
                  }
                >
                  导出已选订单
                </button>
              )}
            </div>
            <span>共 {filtered.length} 条</span>
          </div>
        </section>

        {selectedOrder && selectedProduct && (
          <OrderDrawer
            key={`${selectedOrder.id}-${drawerMode}-${editorKey}`}
            order={selectedOrder}
            product={selectedProduct}
            orderShipments={shipmentsByOrder.get(selectedOrder.id) ?? []}
            mode={drawerMode}
            canShip={canShip}
            canVerifyPickup={canVerifyPickup}
            onModeChange={setDrawerMode}
            onShipmentCreated={async (updated, createdMockPickup) => {
              onOrderChange(updated);
              if (api.isLive()) {
                await reloadShipments();
              } else if (createdMockPickup) {
                setShipments((prev) => [createdMockPickup, ...prev]);
              }
              setTab(
                updated.delivery === "自提"
                  ? "PICKUP_WAIT"
                  : tabForOrder(updated),
              );
              setDrawerMode("detail");
            }}
            onPickupVerified={(updatedShipment) => {
              applyVerifiedPickupState(selectedOrder, updatedShipment);
            }}
            onNotify={onNotify}
            onClose={() => setSelectedId(null)}
          />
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
  onShipmentCreated: (
    order: Order,
    mockPickupShipment?: MerchantShipment,
  ) => Promise<void> | void;
  onPickupVerified: (shipment: MerchantShipment) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  const lines = order.lines ?? [];
  const [splitShipping, setSplitShipping] = useState(false);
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
  const [copiedAddr, setCopiedAddr] = useState(false);

  const [pickupCodes, setPickupCodes] = useState<Record<string, string>>({});
  const [verifyingShipmentId, setVerifyingShipmentId] = useState<string | null>(
    null,
  );
  const [pickupError, setPickupError] = useState("");

  const total = lines.reduce((sum, line) => sum + line.quantity, 0);
  const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
  const remaining = Math.max(0, total - shipped);

  const handleCopyReceiver = async () => {
    const ok = await copyTextToClipboard(formatReceiverCopyText(order));
    if (ok) {
      setCopiedAddr(true);
      window.setTimeout(() => setCopiedAddr(false), 1500);
      onNotify("收件人联系信息已复制", "success");
    }
  };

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
        setError("请选择或填写承运物流公司");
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
      const expiresIso = new Date(pickupExpiresAt).toISOString();
      const updated = await api.shipOrder(order, {
        quantities: active,
        carrier: carrier.trim(),
        trackingNo: trackingNo.trim(),
        pickupLocation: pickupLocation.trim(),
        pickupExpiresAt: expiresIso,
      });
      const mockPickup: MerchantShipment | undefined =
        !api.isLive() && order.delivery === "自提"
          ? {
              id: `ship_pk_${Date.now()}`,
              version: 0,
              ownerId: order.buyerId ?? "",
              merchantId: order.merchantId ?? "",
              orderId: order.id,
              method: "PICKUP",
              quantities: active,
              received: {},
              carrier: "",
              trackingNo: "",
              pickupLocation: pickupLocation.trim(),
              pickupExpiresAt: expiresIso,
              state: "READY",
            }
          : undefined;
      await onShipmentCreated(updated, mockPickup);
      onNotify(
        order.delivery === "自提"
          ? "已通知买家到店凭码自提"
          : "物流单号已录入并完成发货",
        "success",
      );
    } catch (cause) {
      setError(formatMerchantError(cause, "发货提交失败，请重试"));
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
      const verified = api.isLive()
        ? await verifyMerchantPickupCode(shipment.id, code)
        : {
            ...shipment,
            state: "RECEIVED" as const,
            version: shipment.version + 1,
          };
      onPickupVerified(verified);
    } catch (cause) {
      setPickupError(formatMerchantError(cause, "提货码核销未通过"));
    } finally {
      setVerifyingShipmentId(null);
    }
  };

  return (
    <SupplierDrawer
      title={mode === "detail" ? "订单详情" : "录单发货"}
      subtitle={`订单 #${shortCode(order.id)} · ${order.status}`}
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

        <div className="order-section-head">
          <span className="order-section-title">收件与交付信息</span>
          <button
            type="button"
            className="copy-action-btn"
            onClick={() => void handleCopyReceiver()}
          >
            {copiedAddr ? "已复制收件信息" : "复制收件信息"}
          </button>
        </div>

        {mode === "detail" ? (
          <dl className="order-info-list">
            <div>
              <dt>订单编号</dt>
              <dd>
                <CopyId id={order.id} />
              </dd>
            </div>
            <div>
              <dt>收货联系人</dt>
              <dd>
                {order.deliveryInfo?.receiver || order.buyer}
                {order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
                  ? ` · ${order.deliveryInfo.phone}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>收货 / 自提地址</dt>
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
              <dt>订单总额</dt>
              <dd className="is-price">{price(order.amount)}</dd>
            </div>
          </dl>
        ) : (
          <div className="shipment-compact-info">
            <div>
              <span>收货联系人</span>
              <b>
                {order.deliveryInfo?.receiver || order.buyer}
                {order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
                  ? ` · ${order.deliveryInfo.phone}`
                  : ""}
              </b>
            </div>
            <div>
              <span>详细地址</span>
              <b>{order.deliveryInfo?.address ?? "—"}</b>
            </div>
          </div>
        )}

        <div className="fulfillment-progress">
          <div>
            <span>商品发货进度</span>
            <b>
              {shipped.toLocaleString()} / {total.toLocaleString()} 件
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
                <div className="order-section-title">包裹与自提记录</div>
                <div className="merchant-shipment-list">
                  {orderShipments.map((shipment) => {
                    const isReadyPickup =
                      shipment.method === "PICKUP" &&
                      shipment.state === "READY";
                    return (
                      <div
                        className="merchant-shipment-card"
                        key={shipment.id}
                      >
                        <div className="merchant-shipment-head">
                          <b>
                            {shipment.method === "PICKUP"
                              ? `门店自提单 #${shortCode(shipment.id)}`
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
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      void handleVerifyPickup(shipment);
                                    }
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
            {order.delivery === "物流" ? (
              <>
                <div className="shipment-carrier-section">
                  <div className="order-section-title">选择常用快递或自定义输入</div>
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
                  <label className="supplier-form-field">
                    <span>
                      快递物流公司 <em>*</em>
                    </span>
                    <input
                      value={carrier}
                      onChange={(event) => setCarrier(event.target.value)}
                      placeholder="输入快递或快运公司名称"
                    />
                  </label>
                </div>

                <div className="shipment-logistics">
                  <label className="supplier-form-field">
                    <span>
                      物流运单号 <em>*</em>
                    </span>
                    <input
                      value={trackingNo}
                      autoFocus
                      onChange={(event) => setTrackingNo(event.target.value)}
                      placeholder="请填写真实物流单号"
                    />
                  </label>
                </div>
              </>
            ) : (
              <div className="supplier-form-grid-2 mt-12">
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

            <div className="split-ship-box">
              <div className="split-ship-summary">
                <span>
                  本次默认整单齐发：共 <b>{remaining.toLocaleString()}</b> 件
                </span>
                <button
                  type="button"
                  className="copy-action-btn"
                  onClick={() => setSplitShipping((prev) => !prev)}
                >
                  {splitShipping ? "收起分批设置" : "拆单分批发货"}
                </button>
              </div>
              {splitShipping && (
                <div className="shipment-quantity-list mt-10">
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
              )}
            </div>

            {error && (
              <div className="supplier-inline-error">
                <Icon name="alert" size={15} />
                {error}
              </div>
            )}
          </>
        )}
      </div>
      <div className="supplier-drawer-footer order-drawer-footer">
        {mode === "detail" ? (
          <>
            <button
              type="button"
              className="supplier-outline-button"
              onClick={onClose}
            >
              关闭
            </button>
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
              type="button"
              className="supplier-outline-button"
              onClick={() => onModeChange("detail")}
            >
              返回详情
            </button>
            <button
              type="button"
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
