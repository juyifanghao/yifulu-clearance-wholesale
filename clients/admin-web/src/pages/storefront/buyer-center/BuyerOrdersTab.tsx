import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { QueryErrorBanner } from "../../../components/ui";
import type { QueryErrorInfo } from "../../../utils/useRequestEpoch";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import { orderStatusInfo, shortDocNo } from "../storefrontFormat";
import { SfIcon } from "../StorefrontIcons";
import type {
  BuyerOrder,
  BuyerOrderBucket,
  BuyerPayment,
  BuyerShipment,
  BuyerVoucher,
  InvoiceRequestItem,
  ShopDetail,
} from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";
import type {
  InvoiceModalTarget,
  OrderBucketCounts,
} from "./buyerCenterModels";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "../app/storefrontCatalogRules";
import { BuyerOrderCard } from "./BuyerOrderCard";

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
  const [orderBucket, setOrderBucket] =
    useState<BuyerOrderBucket>(initialOrderBucket);
  const [orderSearch, setOrderSearch] = useState("");
  const [actionBusyId, setActionBusyId] = useState("");
  const tabMountedRef = useRef(true);

  useEffect(() => {
    setOrderBucket(initialOrderBucket);
  }, [initialOrderBucket]);

  useEffect(() => {
    tabMountedRef.current = true;
    return () => {
      tabMountedRef.current = false;
    };
  }, []);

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
        const hay = `${o.id} ${docShort} ${shopName} ${lineTitles}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, orderBucket, orderSearch, paymentByOrderId, shopsById]);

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
            onNotify(translateStorefrontError(cause, "再次加购失败"), "warning");
          }
        }
      },
    );

  const filterTabs: ReadonlyArray<readonly [BuyerOrderBucket, string, number]> = [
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
    <section className="sf-center-panel">
      <div className="sf-order-toolbar">
        <div className="sf-order-filter-tabs" role="tablist">
          {filterTabs.map(([bucket, label, cnt]) => (
            <button
              key={bucket}
              type="button"
              role="tab"
              aria-selected={orderBucket === bucket}
              className={orderBucket === bucket ? "is-active" : ""}
              onClick={() => setOrderBucket(bucket)}
            >
              {label}
              {cnt > 0 && <em>{cnt}</em>}
            </button>
          ))}
        </div>

        <div className="sf-order-search-box">
          <SfIcon name="search" size={15} />
          <input
            type="text"
            value={orderSearch}
            onChange={(e) => setOrderSearch(e.target.value)}
            placeholder="搜商品名称 / 订单号 / 店铺…"
            aria-label="搜索采购订单"
          />
          {orderSearch && (
            <button
              type="button"
              className="sf-search-clear"
              onClick={() => setOrderSearch("")}
              aria-label="清空订单搜索"
            >
              <SfIcon name="close" size={13} />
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

      {ordersError && filteredOrders.length === 0 ? null : filteredOrders.length ===
        0 ? (
        <div className="sf-state-box">
          <h3>
            {orderSearch.trim() ? "没有匹配的采购订单" : "当前状态下暂无采购订单"}
          </h3>
          <p>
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
              className="sf-btn sf-btn-outline"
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
              className="sf-btn sf-btn-primary"
              onClick={onBackToMarket}
            >
              前往采购商城
            </button>
          )}
        </div>
      ) : (
        <div className="sf-order-list">
          {filteredOrders.map((order) => (
            <BuyerOrderCard
              key={order.id}
              order={order}
              orderPayment={paymentByOrderId.get(order.id)}
              latestVoucher={latestVoucherByOrderId.get(order.id)}
              shop={shopsById[order.merchantId]}
              orderShipments={shipments.filter((s) => s.orderId === order.id)}
              existingInv={invoicesByOrder.get(order.id)}
              highlighted={highlightOrderId === order.id}
              pickupCodes={pickupCodes}
              quoteNowMs={quoteNowMs}
              actionBusyId={actionBusyId}
              onOpenShop={onOpenShop}
              onOpenProductById={onOpenProductById}
              onCopyText={onCopyText}
              onPickupCodeLoaded={onPickupCodeLoaded}
              onPickupCodeError={onPickupCodeError}
              onOpenTracking={onOpenTracking}
              onConfirmReceive={(sh, cum) => void handleConfirmReceive(sh, cum)}
              onReorder={(o) => void handleReorder(o)}
              onCancelOrder={(id) => void handleCancelOrder(id)}
              onPayOrder={onPayOrder}
              onOpenInvoiceModal={onOpenInvoiceModal}
              onOpenAfterSales={onOpenAfterSales}
            />
          ))}
        </div>
      )}
    </section>
  );
}
