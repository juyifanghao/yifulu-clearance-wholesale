import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Search, X } from "lucide-react";
import { QueryErrorBanner } from "../../../components/ui/LayoutPrimitives";
import type { QueryErrorInfo } from "../../../utils/queryError";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "../app/storefrontCatalogRules";
import {
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_STATE_BOX,
} from "../StorefrontPrimitives";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { orderStatusInfo, shortDocNo } from "../storefrontFormat";
import type {
  BuyerOrder,
  BuyerOrderBucket,
  BuyerPayment,
  BuyerShipment,
  BuyerVoucher,
  InvoiceRequestItem,
  ShopDetail,
} from "../storefrontTypes";
import { BuyerOrderCard } from "./BuyerOrderCard";
import type { KeyedActionGate } from "./buyerCenterGuards";
import type {
  InvoiceModalTarget,
  OrderBucketCounts,
} from "./buyerCenterModels";

export function BuyerOrdersTab({
  actionGateRef,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  initialOrderBucket,
  orders,
  shipments,
  shopsById,
  paymentByOrderId,
  latestVoucherByOrderId,
  invoicesByOrder,
  bucketCounts,
  highlightOrderId,
  pickupCodes,
  quoteNowMs,
  ordersError,
  shipmentsError = null,
  paymentsError = null,
  vouchersError = null,
  onReload,
  onBackToMarket,
  onOpenShop,
  onOpenProductById,
  onCopyText,
  onPickupCodeLoaded,
  onPickupCodeError,
  onOpenTracking,
  onPayOrder,
  onReorder,
  onOpenInvoiceModal,
  onOpenAfterSales,
  onDataChanged,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  capabilities?: StorefrontCapabilities;
  initialOrderBucket: BuyerOrderBucket;
  orders: BuyerOrder[];
  shipments: BuyerShipment[];
  shopsById: Record<string, ShopDetail>;
  paymentByOrderId: Map<string, BuyerPayment>;
  latestVoucherByOrderId: Map<string, BuyerVoucher>;
  invoicesByOrder: Map<string, InvoiceRequestItem>;
  bucketCounts: OrderBucketCounts;
  highlightOrderId?: string;
  pickupCodes: Record<string, string>;
  quoteNowMs: number;
  ordersError: QueryErrorInfo | null;
  shipmentsError?: QueryErrorInfo | null;
  paymentsError?: QueryErrorInfo | null;
  vouchersError?: QueryErrorInfo | null;
  onReload: () => Promise<void>;
  onBackToMarket: () => void;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onCopyText: (value: string, label: string) => void;
  onPickupCodeLoaded: (shipmentId: string, code: string) => void;
  onPickupCodeError: (message: string) => void;
  onOpenTracking: (shipment: BuyerShipment) => void;
  onPayOrder: (order: BuyerOrder) => void;
  onReorder: (
    entries: Array<{ listingId: string; quantity: number }>,
  ) => Promise<void>;
  onOpenInvoiceModal: (target: InvoiceModalTarget) => void;
  onOpenAfterSales: (order: BuyerOrder) => void;
  onDataChanged?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const cleanHighlightId = highlightOrderId?.trim() ?? "";
  const [orderBucket, setOrderBucket] = useState<BuyerOrderBucket>(() =>
    cleanHighlightId ? "ALL" : initialOrderBucket,
  );
  const [orderSearch, setOrderSearch] = useState("");
  const [actionBusyId, setActionBusyId] = useState("");
  const tabMountedRef = useRef(true);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const orderNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const lastScrolledOrderIdRef = useRef("");

  useEffect(() => {
    setOrderBucket(cleanHighlightId ? "ALL" : initialOrderBucket);
  }, [cleanHighlightId, initialOrderBucket]);

  useEffect(() => {
    if (!cleanHighlightId) {
      lastScrolledOrderIdRef.current = "";
      return;
    }
    setOrderBucket("ALL");
    setOrderSearch("");
  }, [cleanHighlightId]);

  useEffect(() => {
    tabMountedRef.current = true;
    return () => {
      tabMountedRef.current = false;
    };
  }, []);

  const shipmentsByOrderId = useMemo(() => {
    type ShipmentWithHistory = BuyerShipment & {
      trackingCorrectionCount?: number;
      previousCarrier?: string;
      previousTrackingNo?: string;
    };
    const map = new Map<string, ShipmentWithHistory[]>();
    for (const shipment of shipments as ShipmentWithHistory[]) {
      const list = map.get(shipment.orderId);
      if (list) list.push(shipment);
      else map.set(shipment.orderId, [shipment]);
    }
    return map;
  }, [shipments]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    const sorted = [...orders].sort((a, b) =>
      String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")),
    );
    return sorted.filter((o) => {
      if (
        orderBucket !== "ALL" &&
        orderStatusInfo(o, paymentByOrderId.get(o.id)).bucket !== orderBucket
      ) {
        return false;
      }
      if (q) {
        const shopName = shopsById[o.merchantId]?.shopName ?? "";
        const lineTitles = o.lines.map((l) => l.title).join(" ");
        const docShort = shortDocNo(o.id).toLowerCase();
        const trackingTokens = (shipmentsByOrderId.get(o.id) ?? [])
          .flatMap((s) => [
            s.trackingNo ?? "",
            s.previousTrackingNo ?? "",
            s.carrier ?? "",
            s.previousCarrier ?? "",
          ])
          .join(" ");
        const hay =
          `${o.id} ${docShort} #${docShort} ${shopName} ${lineTitles} ${trackingTokens}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    orders,
    orderBucket,
    orderSearch,
    paymentByOrderId,
    shopsById,
    shipmentsByOrderId,
  ]);

  const targetOrderVisible = useMemo(
    () =>
      Boolean(cleanHighlightId) &&
      filteredOrders.some((order) => order.id === cleanHighlightId),
    [cleanHighlightId, filteredOrders],
  );

  useEffect(() => {
    if (!cleanHighlightId || !targetOrderVisible) return;
    if (lastScrolledOrderIdRef.current === cleanHighlightId) return;
    const el =
      orderNodeMapRef.current.get(cleanHighlightId) ??
      Array.from(
        listContainerRef.current?.querySelectorAll<HTMLElement>(
          "[data-buyer-order-id]",
        ) ?? [],
      ).find((node) => node.dataset.buyerOrderId === cleanHighlightId) ??
      null;
    if (!el) return;
    lastScrolledOrderIdRef.current = cleanHighlightId;
    el.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [cleanHighlightId, targetOrderVisible]);

  const runOrderAction = (
    lockKey: string,
    busyId: string,
    task: (epoch: number) => Promise<void>,
  ) =>
    actionGateRef.current.runExclusive(lockKey, task, (busy) => {
      if (!tabMountedRef.current) return;
      setActionBusyId((prev) => (busy ? busyId : prev === busyId ? "" : prev));
    });

  const handleCancelOrder = (orderId: string) =>
    runOrderAction(`cancel:${orderId}`, orderId, async (epoch) => {
      try {
        const cancelled = await storefrontApi.cancelOrder(orderId);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        if (cancelled?.state === "CLOSING") {
          onNotify("已提交关单核实申请，待财务确认未到账后释放库存", "info");
        } else {
          onNotify("订单已取消", "info");
        }
        await onReload();
        if (actionGateRef.current.isCurrent(epoch)) onDataChanged?.();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause, "取消订单失败"), "warning");
        }
      }
    });

  const handleConfirmOrderFreight = (order: BuyerOrder, accept: boolean) =>
    runOrderAction(
      `confirmFreight:${order.id}`,
      `freight_${order.id}`,
      async (epoch) => {
        try {
          const updated = await storefrontApi.confirmOrderFreight(
            order.id,
            accept,
            accept ? order.totalCents : null,
          );
          if (!actionGateRef.current.isCurrent(epoch)) return;
          if (accept) {
            onNotify("已确认核定运费，请完成订单支付", "success");
          } else {
            onNotify("已拒绝核定运费并取消订单，预占库存已释放", "info");
          }
          await onReload();
          if (!actionGateRef.current.isCurrent(epoch)) return;
          onDataChanged?.();
          if (accept && updated && updated.state === "PENDING_PAYMENT") {
            onPayOrder(updated);
          }
        } catch (cause) {
          if (actionGateRef.current.isCurrent(epoch)) {
            onNotify(
              translateStorefrontError(
                cause,
                accept ? "确认核定运费失败" : "拒绝核定运费失败",
              ),
              "warning",
            );
          }
        }
      },
    );

  const handleConfirmReceive = (
    shipment: BuyerShipment,
    cumulative: Record<string, number>,
  ) =>
    runOrderAction(`receive:${shipment.id}`, shipment.id, async (epoch) => {
      try {
        await storefrontApi.receiveShipment(shipment.id, cumulative);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已登记本次签收", "success");
        await onReload();
        if (actionGateRef.current.isCurrent(epoch)) onDataChanged?.();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause, "确认收货失败"), "warning");
        }
      }
    });

  const handleReorder = (order: BuyerOrder) =>
    runOrderAction(
      `reorder:${order.id}`,
      `reorder_${order.id}`,
      async (epoch) => {
        try {
          await onReorder(
            order.lines.map((l) => ({
              listingId: l.listingId,
              quantity: l.quantity,
            })),
          );
        } catch (cause) {
          if (actionGateRef.current.isCurrent(epoch)) {
            onNotify(
              translateStorefrontError(cause, "再次加购失败"),
              "warning",
            );
          }
        }
      },
    );

  const filterTabs: ReadonlyArray<readonly [BuyerOrderBucket, string, number]> =
    [
      ["ALL", "全部订单", bucketCounts.ALL],
      ["PENDING_PAY", "待付款", bucketCounts.PENDING_PAY],
      ["PENDING_SHIP", "待发货·待备货", bucketCounts.PENDING_SHIP],
      ["PENDING_RECEIVE", "待收货", bucketCounts.PENDING_RECEIVE],
      ["PENDING_PICKUP", "待自提", bucketCounts.PENDING_PICKUP],
      ...(bucketCounts.EXCEPTION > 0 || orderBucket === "EXCEPTION"
        ? ([["EXCEPTION", "异常/核实中", bucketCounts.EXCEPTION]] as const)
        : []),
      ["DONE", "已完成", bucketCounts.DONE],
    ];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-card">
        <Tabs.Root
          value={orderBucket}
          onValueChange={(val) => setOrderBucket(val as BuyerOrderBucket)}
        >
          <Tabs.List
            aria-label="订单状态筛选"
            className="flex flex-wrap items-center gap-1"
          >
            {filterTabs.map(([bucket, label, cnt]) => {
              const active = orderBucket === bucket;
              return (
                <Tabs.Tab
                  key={bucket}
                  value={bucket}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-dense font-semibold transition-colors ${
                    active
                      ? "bg-brand-storefront text-white shadow-xs"
                      : "text-ink-secondary hover:bg-canvas-storefront hover:text-ink-storefront"
                  }`}
                >
                  <span>{label}</span>
                  {cnt > 0 && (
                    <em
                      className={`rounded-full px-1.5 py-0.2 text-2xs font-bold not-italic ${
                        active
                          ? "bg-white/20 text-white"
                          : "bg-brand-storefront-soft text-brand-storefront"
                      }`}
                    >
                      {cnt}
                    </em>
                  )}
                </Tabs.Tab>
              );
            })}
          </Tabs.List>
        </Tabs.Root>

        <div className="relative flex items-center">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 text-ink-muted"
          />
          <input
            type="text"
            value={orderSearch}
            maxLength={100}
            onChange={(e) => setOrderSearch(e.target.value)}
            className="h-9 w-64 rounded-lg border border-line-strong bg-surface pr-8 pl-8 text-dense text-ink-storefront outline-none focus:border-brand-storefront focus:ring-2 focus:ring-brand-storefront/15 sm:w-72"
            placeholder="搜商品名称 / 订单号 / 运单号 / 店铺…"
            aria-label="搜索采购订单"
          />
          {orderSearch && (
            <button
              type="button"
              className="absolute right-2 inline-flex h-5 w-5 items-center justify-center rounded-full text-ink-muted hover:bg-canvas-storefront hover:text-ink-storefront"
              onClick={() => setOrderSearch("")}
              aria-label="清空订单搜索"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {ordersError && (
        <QueryErrorBanner
          error={ordersError}
          title="采购订单加载失败"
          onRetry={() => void onReload()}
        />
      )}
      {shipmentsError && (
        <QueryErrorBanner
          error={shipmentsError}
          title="物流与履约信息加载失败"
          onRetry={() => void onReload()}
        />
      )}
      {paymentsError && (
        <QueryErrorBanner
          error={paymentsError}
          title="支付记录加载失败"
          onRetry={() => void onReload()}
        />
      )}
      {vouchersError && (
        <QueryErrorBanner
          error={vouchersError}
          title="对公转账水单加载失败"
          onRetry={() => void onReload()}
        />
      )}

      {ordersError && filteredOrders.length === 0 ? null : filteredOrders.length ===
        0 ? (
        <div className={SF_STATE_BOX}>
          <h3 className="text-base font-bold text-ink-storefront">
            {orderSearch.trim()
              ? "没有匹配的采购订单"
              : "当前状态下暂无采购订单"}
          </h3>
          <p className="text-console text-ink-muted">
            {orderSearch.trim()
              ? "请尝试更换关键词或切换到“全部订单”"
              : capabilities.wholesaleEnabled && capabilities.clearanceEnabled
                ? "前往源头大市场选购批发好货或企业清仓设备"
                : capabilities.clearanceEnabled
                  ? "前往大市场选购企业清仓好货"
                  : "前往源头大市场选购批发好货"}
          </p>
          {orderSearch.trim() ? (
            <button
              type="button"
              className={SF_BTN_OUTLINE}
              onClick={() => {
                setOrderSearch("");
                setOrderBucket("ALL");
              }}
            >
              清空订单筛选
            </button>
          ) : (
            <button
              type="button"
              className={SF_BTN_PRIMARY}
              onClick={onBackToMarket}
            >
              前往采购商城
            </button>
          )}
        </div>
      ) : (
        <div ref={listContainerRef} className="space-y-3.5">
          {filteredOrders.map((order) => (
            <div
              key={order.id}
              data-buyer-order-id={order.id}
              ref={(node) => {
                if (node) {
                  orderNodeMapRef.current.set(order.id, node);
                } else {
                  orderNodeMapRef.current.delete(order.id);
                }
              }}
            >
              <BuyerOrderCard
                order={order}
                orderPayment={paymentByOrderId.get(order.id)}
                latestVoucher={latestVoucherByOrderId.get(order.id)}
                shop={shopsById[order.merchantId]}
                orderShipments={shipmentsByOrderId.get(order.id) ?? []}
                shipmentsError={shipmentsError}
                existingInv={invoicesByOrder.get(order.id)}
                highlighted={
                  cleanHighlightId !== "" && cleanHighlightId === order.id
                }
                pickupCodes={pickupCodes}
                quoteNowMs={quoteNowMs}
                actionBusyId={actionBusyId}
                onReload={() => void onReload()}
                onNotify={onNotify}
                onOpenShop={onOpenShop}
                onOpenProductById={onOpenProductById}
                onCopyText={onCopyText}
                onPickupCodeLoaded={onPickupCodeLoaded}
                onPickupCodeError={onPickupCodeError}
                onOpenTracking={onOpenTracking}
                onConfirmReceive={(sh, cum) => void handleConfirmReceive(sh, cum)}
                onReorder={(o) => void handleReorder(o)}
                onCancelOrder={(id) => void handleCancelOrder(id)}
                onConfirmOrderFreight={(o, accept) =>
                  void handleConfirmOrderFreight(o, accept)
                }
                onPayOrder={onPayOrder}
                onOpenInvoiceModal={onOpenInvoiceModal}
                onOpenAfterSales={onOpenAfterSales}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
