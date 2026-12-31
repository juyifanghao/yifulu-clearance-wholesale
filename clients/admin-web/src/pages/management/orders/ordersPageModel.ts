import { modeLabel } from "../../../utils/format";
import {
  ORDER_RAW_STATE_LABEL,
  PAYMENT_STATE_LABEL,
} from "../../../constants/domainLabels";
import { formatShanghaiDate } from "../../../domain/dateTime";
import {
  countPlatformOrderTabs,
  isOrderAwaitingShipment,
  isOrderClosedOrIssue,
  isOrderPaidActive,
  matchesPlatformOrderTab,
  orderPaymentStateFallbackLabel,
  type PlatformOrderTab,
} from "../../../domain/orderModel";
import type { Order, OrderLineItem, Product } from "../../../types";
import { downloadCsvFile } from "../../../utils/csv";

/** 订单 CSV 导出列头 */
export const ORDER_CSV_HEADERS: string[] = [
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

/** 订单板块筛选项 */
export const ORDER_SCENE_OPTIONS = ["全部板块", "企业清仓", "批发市场"] as const;

export interface OrdersSummary {
  totalCount: number;
  tabCounts: Record<PlatformOrderTab, number>;
  pendingShipments: number;
  closedOrException: number;
  paidAmount: number;
}

export interface PendingOrderMediaTask {
  orderId: string;
  evidenceId: string;
}

/** 构造订单 CSV 导出数据行 */
export function buildOrderExportRows(
  orders: readonly Order[],
): Array<Array<unknown>> {
  return orders.map((order) => [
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
}

/** 导出当前可见订单为安全 CSV 文件 */
export function exportOrderRows(orders: Order[]): void {
  downloadCsvFile(
    `订单列表-${formatShanghaiDate()}.csv`,
    ORDER_CSV_HEADERS,
    buildOrderExportRows(orders),
  );
}

/** 按状态页签、交易板块与搜索关键词筛选订单 */
export function filterOrders(
  orders: readonly Order[],
  {
    tab,
    scene,
    query,
  }: {
    tab: PlatformOrderTab;
    scene: string;
    query: string;
  },
): Order[] {
  const normalizedQuery = query.trim().replace(/^#+/, "").toLowerCase();
  return orders.filter(
    (order) =>
      matchesPlatformOrderTab(order, tab) &&
      (scene === "全部板块" || modeLabel[order.mode] === scene) &&
      (!normalizedQuery ||
        `${order.id}${order.buyer}${order.merchant}${order.item}`
          .toLowerCase()
          .includes(normalizedQuery)),
  );
}

/** 汇总订单顶部 KPI 与各状态页签计数 */
export function buildOrdersSummary(orders: readonly Order[]): OrdersSummary {
  const tabCounts = countPlatformOrderTabs(orders);
  const pendingShipments = orders.filter(isOrderAwaitingShipment).length;
  const closedOrException = orders.filter(isOrderClosedOrIssue).length;
  const paidAmount = orders
    .filter((order) =>
      order.paymentState
        ? order.paymentState === "PAID"
        : isOrderPaidActive(order),
    )
    .reduce((sum, order) => sum + order.amount, 0);

  return {
    totalCount: orders.length,
    tabCounts,
    pendingShipments,
    closedOrException,
    paidAmount,
  };
}

/** 为订单或指定商品行匹配本地已加载商品 */
export function matchOrderProduct(
  order: Order,
  products: readonly Product[],
  line?: OrderLineItem,
): Product | undefined {
  const targetLine = line ?? order.lines?.[0];
  return targetLine
    ? products.find(
        (product) =>
          product.id === targetLine.stockId ||
          product.listingId === targetLine.listingId ||
          product.id === targetLine.listingId,
      )
    : products.find((product) => order.item.includes(product.title));
}

/** 构造用于 ProductThumb 渲染的订单缩略图商品快照 */
export function buildOrderThumbProduct({
  order,
  products,
  lazyMediaUrls,
  getCachedOrderMediaUrl,
  line,
}: {
  order: Order;
  products: readonly Product[];
  lazyMediaUrls: Record<string, string>;
  getCachedOrderMediaUrl: (
    orderId: string,
    evidenceId?: string,
  ) => string | undefined;
  line?: OrderLineItem;
}): Product {
  const targetLine = line ?? order.lines?.[0];
  const matched = matchOrderProduct(order, products, line);
  const evId = targetLine?.evidenceId ?? order.evidenceId;
  const lazyKey = evId ? `${order.id}:${evId}` : "";
  const resolvedImg =
    targetLine?.imageUrl ??
    order.imageUrl ??
    matched?.imageUrl ??
    (lazyKey
      ? (lazyMediaUrls[lazyKey] ?? getCachedOrderMediaUrl(order.id, evId))
      : undefined);

  return {
    id: targetLine?.listingId ?? targetLine?.stockId ?? order.id,
    title: targetLine?.title ?? order.item,
    mode: order.mode,
    category: matched?.category ?? "日用百货",
    merchantName: order.merchant,
    merchantId: order.merchantId ?? "",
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
}

/** 收集待懒加载的订单与详情行凭证图片任务（首屏最多前 24 条） */
export function collectPendingOrderMediaTasks({
  visible,
  detailOrder,
  products,
  lazyMediaUrls,
  getCachedOrderMediaUrl,
  skipKeys,
}: {
  visible: readonly Order[];
  detailOrder: Order | null;
  products: readonly Product[];
  lazyMediaUrls: Record<string, string>;
  getCachedOrderMediaUrl: (
    orderId: string,
    evidenceId?: string,
  ) => string | undefined;
  skipKeys?: ReadonlySet<string>;
}): PendingOrderMediaTask[] {
  const queue: PendingOrderMediaTask[] = [];
  const queuedKeys = new Set<string>();
  const shouldEnqueue = (orderId: string, evidenceId: string) => {
    const key = `${orderId}:${evidenceId}`;
    if (
      queuedKeys.has(key) ||
      skipKeys?.has(key) ||
      lazyMediaUrls[key] ||
      getCachedOrderMediaUrl(orderId, evidenceId)
    ) {
      return false;
    }
    queuedKeys.add(key);
    return true;
  };
  for (const order of visible.slice(0, 24)) {
    if (!order.evidenceId || order.imageUrl) continue;
    const firstLine = order.lines?.[0];
    const matched = firstLine
      ? products.find(
          (product) =>
            product.id === firstLine.stockId ||
            product.listingId === firstLine.listingId ||
            product.id === firstLine.listingId,
        )
      : undefined;
    if (matched?.imageUrl) continue;
    if (shouldEnqueue(order.id, order.evidenceId)) {
      queue.push({ orderId: order.id, evidenceId: order.evidenceId });
    }
  }
  if (detailOrder?.lines) {
    for (const line of detailOrder.lines) {
      if (!line.evidenceId || line.imageUrl) continue;
      if (shouldEnqueue(detailOrder.id, line.evidenceId)) {
        queue.push({ orderId: detailOrder.id, evidenceId: line.evidenceId });
      }
    }
  }
  return queue;
}

/** 解析订单详情抽屉展示的订单阶段文案 */
export function resolveOrderRawStateLabel(
  order: Pick<Order, "state" | "status">,
): string {
  return order.state
    ? (ORDER_RAW_STATE_LABEL[order.state] ?? order.status)
    : order.status;
}

/** 解析订单详情抽屉展示的资金状态文案 */
export function resolveOrderPaymentStateLabel(order: Order): string {
  return order.paymentState
    ? (PAYMENT_STATE_LABEL[order.paymentState] ?? order.paymentState)
    : orderPaymentStateFallbackLabel(order);
}
