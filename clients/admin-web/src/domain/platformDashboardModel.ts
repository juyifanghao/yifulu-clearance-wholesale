import {
  canSeeSection,
  hasPermission,
  type AccessContext,
} from "./accessControl";
import { resolveClearanceLotState } from "./clearanceValidity";
import { centsToYuan, formatMoneyYuan } from "./money";
import { isOrderPendingPayment } from "./orderModel";
import { formatCategory } from "../utils/format";
import type {
  AfterSalesItem,
  DashboardSummary,
  Merchant,
  Order,
  PlatformSection,
  Product,
} from "../types";

export type PlatformDashboardWindow = "7d" | "30d";

export interface DailyBucket {
  label: string;
  gmv: number;
  count: number;
}

export interface PlatformChartPoint {
  cx: number;
  y: number;
  barH: number;
  item: DailyBucket;
}

export interface PlatformChartLayout {
  width: number;
  height: number;
  plotTop: number;
  plotBottom: number;
  plotHeight: number;
  barWidth: number;
  isDetailedDaily: boolean;
  showBarValueLabels: boolean;
  showOrderCountInAxis: boolean;
  coords: PlatformChartPoint[];
  linePath: string;
  labelIndices: number[];
}

export interface PlatformStatCardVM {
  key: "gmv" | "paidOrders" | "pendingMerchants" | "pendingProducts";
  label: string;
  value: string;
  delta?: string;
  icon: "chart" | "clipboard" | "shop" | "box";
  tone: "blue" | "purple" | "orange" | "green";
  disabled: boolean;
  title?: string;
  targetSection?: PlatformSection;
}

export interface PlatformTodoItemVM {
  key: "merchants" | "products" | "aftersales" | "finance" | "orders";
  title: string;
  subtitle: string;
  countLabel: string;
  icon: "shop" | "box" | "shield" | "coins" | "truck";
  tone: "todo-orange" | "todo-blue" | "todo-red" | "todo-green";
  targetSection: PlatformSection;
}

export interface PlatformBoardPillVM {
  key: "clearance" | "wholesale" | "pending";
  label: string;
  count: number;
  className: string;
}

export interface PlatformCategoryBarVM {
  label: string;
  clearance: number;
  wholesale: number;
  total: number;
}

export interface PlatformDashboardViewModel {
  canMerchants: boolean;
  canOrdersSection: boolean;
  canCatalogListings: boolean;
  showMoney: boolean;
  paidAmount: number;
  paidOrdersCount: number | null;
  refundedCents: number | null;
  statCards: PlatformStatCardVM[];
  todoHeaderAction: { label: string; section: PlatformSection } | null;
  todoItems: PlatformTodoItemVM[];
  catalogPanel: {
    authorized: boolean;
    canNavigateProducts: boolean;
    unauthorizedMessage: string;
    pills: PlatformBoardPillVM[];
    categories: PlatformCategoryBarVM[];
    maxCategoryTotal: number;
    emptyCategoriesMessage: string;
  };
}

export interface PlatformDashboardInput {
  products: readonly Product[];
  orders: readonly Order[];
  merchants: readonly Merchant[];
  afterSales: readonly AfterSalesItem[];
  summary?: DashboardSummary | null;
  access: AccessContext;
  windowValue: PlatformDashboardWindow;
  isLive: boolean;
  nowMs?: number;
}

function readOptionalCount(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function isProductOnSale(
  product: Product,
  nowMs: number = Date.now(),
): boolean {
  if (product.mode === "clearance") {
    return resolveClearanceLotState(
      {
        listingState: product.status,
        expiresAtIso: product.expiresAtIso,
        expiresAt: product.expiresAt,
        expired: product.expired,
        effectiveState: product.effectiveState,
      },
      nowMs,
    ).isOnSale;
  }
  return product.status === "PUBLISHED";
}

export function buildPlatformChartLayout(
  series: readonly DailyBucket[],
  windowValue: PlatformDashboardWindow,
): PlatformChartLayout {
  const width = 660;
  const height = 186;
  const plotTop = 24;
  const plotBottom = 158;
  const plotHeight = plotBottom - plotTop;
  const maxGmv = Math.max(...series.map((s) => s.gmv), 1);
  const count = Math.max(series.length, 1);
  const slotWidth = width / count;
  const barWidth = Math.min(28, Math.max(8, slotWidth * 0.42));

  const coords = series.map((item, idx) => {
    const cx = slotWidth * idx + slotWidth / 2;
    const barH =
      item.gmv > 0 ? Math.max(8, (item.gmv / maxGmv) * plotHeight) : 3;
    const y = plotBottom - barH;
    return { cx, y, barH, item };
  });

  const linePath = coords
    .map(
      (pt, idx) =>
        `${idx === 0 ? "M" : "L"}${pt.cx.toFixed(1)} ${pt.y.toFixed(1)}`,
    )
    .join(" ");

  // Drive chart density strictly by semantic window ("7d" vs "30d"),
  // never by `series.length <= 7`, because a rolling 7-day Shanghai window spans 8 calendar days.
  const isDetailedDaily = windowValue === "7d";
  const labelIndices = isDetailedDaily
    ? series.map((_, i) => i)
    : series
        .map((_, i) => i)
        .filter((i) => i % 5 === 0 || i === series.length - 1);

  return {
    width,
    height,
    plotTop,
    plotBottom,
    plotHeight,
    barWidth,
    isDetailedDaily,
    showBarValueLabels: isDetailedDaily,
    showOrderCountInAxis: isDetailedDaily,
    coords,
    linePath,
    labelIndices,
  };
}

export function buildPlatformDashboardViewModel({
  products,
  orders,
  merchants,
  afterSales,
  summary,
  access,
  windowValue,
  isLive,
  nowMs,
}: PlatformDashboardInput): PlatformDashboardViewModel {
  const serverBacked =
    isLive || access.kind === "authenticated" || summary != null;
  const parsedSummaryTime = summary?.generatedAt
    ? Date.parse(summary.generatedAt)
    : Number.NaN;
  const refNowMs =
    nowMs ?? (Number.isFinite(parsedSummaryTime) ? parsedSummaryTime : Date.now());

  const canMerchants = canSeeSection("platform", "merchants", access);
  const canClearance = canSeeSection("platform", "clearance", access);
  const canWholesale = canSeeSection("platform", "wholesale", access);
  const canCatalogListings = canClearance || canWholesale;
  const canOrdersSection = canSeeSection("platform", "orders", access);
  const canOrderRead = hasPermission(access, "platform.order.read");
  const canAfterSales = canSeeSection("platform", "aftersales", access);
  const canReconcile = hasPermission(access, "platform.reconciliation.read");
  const canFinance = canSeeSection("platform", "finance", access);

  const showMoney = serverBacked
    ? canReconcile &&
      summary != null &&
      summary.window === windowValue &&
      summary.paidGmvCents != null
    : canReconcile;

  const paidDemoOrders = serverBacked
    ? []
    : orders.filter((item) => item.paymentState === "PAID");
  const paidOrdersCount = serverBacked
    ? readOptionalCount(summary?.paidOrders)
    : paidDemoOrders.length;
  const paidAmount = serverBacked
    ? centsToYuan(summary?.paidGmvCents)
    : paidDemoOrders.reduce((sum, item) => sum + item.amount, 0);
  const refundedCents = serverBacked
    ? readOptionalCount(summary?.refundedCents)
    : 0;
  const ordersCreated = serverBacked
    ? readOptionalCount(summary?.ordersCreated)
    : orders.length;

  const pendingMerchantsCount = !canMerchants
    ? null
    : serverBacked
      ? readOptionalCount(summary?.pendingMerchantReviews)
      : merchants.filter((item) => item.status === "PENDING").length;
  const activeMerchantsCount = !canMerchants
    ? null
    : serverBacked
      ? readOptionalCount(summary?.activeMerchants)
      : merchants.filter((item) => item.status === "ACTIVE").length;

  // On-sale counts strictly include active PUBLISHED listings (never PENDING_REVIEW or expired lots).
  const publishedClearanceCount = !canClearance
    ? null
    : serverBacked
      ? readOptionalCount(summary?.publishedClearanceListings)
      : products.filter(
          (item) =>
            item.mode === "clearance" && isProductOnSale(item, refNowMs),
        ).length;
  const pendingClearanceCount = !canClearance
    ? null
    : serverBacked
      ? readOptionalCount(summary?.pendingClearanceReviews)
      : products.filter(
          (item) =>
            item.mode === "clearance" && item.status === "PENDING_REVIEW",
        ).length;

  const publishedWholesaleCount = !canWholesale
    ? null
    : serverBacked
      ? readOptionalCount(summary?.publishedWholesaleListings)
      : products.filter(
          (item) =>
            item.mode === "wholesale" && isProductOnSale(item, refNowMs),
        ).length;
  const pendingWholesaleCount = !canWholesale
    ? null
    : serverBacked
      ? readOptionalCount(summary?.pendingWholesaleReviews)
      : products.filter(
          (item) =>
            item.mode === "wholesale" && item.status === "PENDING_REVIEW",
        ).length;

  const pendingProductsCount = !canCatalogListings
    ? null
    : serverBacked
      ? readOptionalCount(summary?.pendingListingReviews) ??
        (canClearance && canWholesale
          ? pendingClearanceCount != null && pendingWholesaleCount != null
            ? pendingClearanceCount + pendingWholesaleCount
            : null
          : canClearance
            ? pendingClearanceCount
            : pendingWholesaleCount)
      : (pendingClearanceCount ?? 0) + (pendingWholesaleCount ?? 0);

  const disputedAfterSalesCount = !canAfterSales
    ? null
    : serverBacked
      ? readOptionalCount(summary?.disputedAfterSales)
      : afterSales.filter(
          (item) => item.status === "平台介入" || item.rawState === "DISPUTED",
        ).length;

  const pendingBankVouchersCount = !canFinance
    ? null
    : serverBacked
      ? readOptionalCount(summary?.pendingBankVouchers)
      : null;

  const pendingPaymentOrdersCount = !canOrderRead
    ? null
    : serverBacked
      ? readOptionalCount(summary?.pendingPaymentOrders)
      : orders.filter(isOrderPendingPayment).length;

  const productReviewTarget: PlatformSection | null =
    canClearance && canWholesale
      ? (pendingClearanceCount ?? 0) === 0 && (pendingWholesaleCount ?? 0) > 0
        ? "wholesale"
        : "clearance"
      : canClearance
        ? "clearance"
        : canWholesale
          ? "wholesale"
          : null;

  const windowLabel = windowValue === "30d" ? "近 30 天" : "近 7 天";
  const onSaleSummaryDelta =
    canClearance && canWholesale
      ? publishedClearanceCount != null && publishedWholesaleCount != null
        ? `在售商品 ${publishedClearanceCount + publishedWholesaleCount} 款`
        : null
      : canClearance
        ? publishedClearanceCount != null
          ? `清仓在售 ${publishedClearanceCount} 款`
          : null
        : canWholesale
          ? publishedWholesaleCount != null
            ? `批发在售 ${publishedWholesaleCount} 款`
            : null
          : null;

  const paidOrdersFallbackDelta =
    ordersCreated != null
      ? `${windowLabel}新建 ${ordersCreated} 笔`
      : `${windowLabel}已付笔数`;

  const pendingProductsDelta =
    canClearance && canWholesale
      ? pendingClearanceCount != null && pendingWholesaleCount != null
        ? `清仓待审 ${pendingClearanceCount} · 批发待审 ${pendingWholesaleCount}`
        : pendingClearanceCount != null
          ? `清仓待审 ${pendingClearanceCount} 款`
          : pendingWholesaleCount != null
            ? `批发待审 ${pendingWholesaleCount} 款`
            : undefined
      : canClearance && pendingClearanceCount != null
        ? `清仓待审 ${pendingClearanceCount} 款`
        : canWholesale && pendingWholesaleCount != null
          ? `批发待审 ${pendingWholesaleCount} 款`
          : undefined;

  const statCards: PlatformStatCardVM[] = [];
  if (showMoney) {
    statCards.push({
      key: "gmv",
      label: `${windowLabel}成交额`,
      value: formatMoneyYuan(paidAmount),
      delta: paidOrdersCount != null ? `${paidOrdersCount} 笔已付订单` : undefined,
      icon: "chart",
      tone: "blue",
      disabled: !canOrdersSection,
      title: canOrdersSection ? undefined : "当前角色无订单访问权限",
      targetSection: canOrdersSection ? "orders" : undefined,
    });
    statCards.push({
      key: "paidOrders",
      label: "已支付订单",
      value: paidOrdersCount != null ? String(paidOrdersCount) : "—",
      delta: onSaleSummaryDelta ?? paidOrdersFallbackDelta,
      icon: "clipboard",
      tone: "purple",
      disabled: !canOrdersSection,
      title: canOrdersSection ? undefined : "当前角色无订单访问权限",
      targetSection: canOrdersSection ? "orders" : undefined,
    });
  }
  if (canMerchants && pendingMerchantsCount != null) {
    statCards.push({
      key: "pendingMerchants",
      label: "待审核商家",
      value: String(pendingMerchantsCount),
      delta:
        activeMerchantsCount != null
          ? `营业中商家 ${activeMerchantsCount} 家`
          : undefined,
      icon: "shop",
      tone: "orange",
      disabled: false,
      targetSection: "merchants",
    });
  }
  if (canCatalogListings && pendingProductsCount != null) {
    statCards.push({
      key: "pendingProducts",
      label: "待审核商品",
      value: String(pendingProductsCount),
      delta: pendingProductsDelta,
      icon: "box",
      tone: "green",
      disabled: !productReviewTarget,
      targetSection: productReviewTarget ?? undefined,
    });
  }

  const todoItems: PlatformTodoItemVM[] = [];
  if (
    canMerchants &&
    (!serverBacked || summary == null || pendingMerchantsCount != null)
  ) {
    todoItems.push({
      key: "merchants",
      title: "商家入驻审核",
      subtitle:
        pendingMerchantsCount == null
          ? "点击进入商家入驻审核"
          : pendingMerchantsCount > 0
            ? `${pendingMerchantsCount} 家新申请待核准`
            : "全部入驻申请已处理",
      countLabel:
        pendingMerchantsCount != null ? String(pendingMerchantsCount) : "—",
      icon: "shop",
      tone: "todo-orange",
      targetSection: "merchants",
    });
  }

  if (
    canCatalogListings &&
    productReviewTarget != null &&
    (!serverBacked || summary == null || pendingProductsCount != null)
  ) {
    const productTodoSubtitle =
      pendingProductsCount == null
        ? "点击进入商品上架审核"
        : pendingProductsCount > 0
          ? canClearance &&
            canWholesale &&
            pendingClearanceCount != null &&
            pendingWholesaleCount != null
            ? `${pendingProductsCount} 款待审核（清仓 ${pendingClearanceCount} · 批发 ${pendingWholesaleCount}）`
            : canClearance && !canWholesale
              ? `${pendingProductsCount} 款清仓商品待上架审核`
              : !canClearance && canWholesale
                ? `${pendingProductsCount} 款批发商品待上架审核`
                : `${pendingProductsCount} 款商品待上架审核`
          : canClearance && !canWholesale
            ? "全部清仓提审商品已审核"
            : !canClearance && canWholesale
              ? "全部批发提审商品已审核"
              : "全部提审商品已审核";
    todoItems.push({
      key: "products",
      title: "商品上架审核",
      subtitle: productTodoSubtitle,
      countLabel:
        pendingProductsCount != null ? String(pendingProductsCount) : "—",
      icon: "box",
      tone: "todo-blue",
      targetSection: productReviewTarget,
    });
  }

  if (
    canAfterSales &&
    (!serverBacked || summary == null || disputedAfterSalesCount != null)
  ) {
    todoItems.push({
      key: "aftersales",
      title: "争议售后裁决",
      subtitle:
        disputedAfterSalesCount == null
          ? "点击进入售后争议仲裁"
          : disputedAfterSalesCount > 0
            ? `${disputedAfterSalesCount} 笔纠纷申请平台介入`
            : "当前无争议纠纷案件",
      countLabel:
        disputedAfterSalesCount != null ? String(disputedAfterSalesCount) : "—",
      icon: "shield",
      tone: "todo-red",
      targetSection: "aftersales",
    });
  }

  const hasFinanceSummaryQueue =
    summary == null ||
    summary.pendingBankVouchers != null ||
    summary.pendingPayments != null ||
    summary.pendingRefunds != null ||
    summary.pendingInvoices != null;

  if (canFinance && (!serverBacked || hasFinanceSummaryQueue)) {
    todoItems.push({
      key: "finance",
      title: "收款与退款处理",
      subtitle: "待核验银行转账",
      countLabel:
        pendingBankVouchersCount != null
          ? String(pendingBankVouchersCount)
          : "—",
      icon: "coins",
      tone: "todo-green",
      targetSection: "finance",
    });
  } else if (
    !canFinance &&
    canOrderRead &&
    (!serverBacked || summary == null || pendingPaymentOrdersCount != null)
  ) {
    todoItems.push({
      key: "orders",
      title: "待付款订单跟进",
      subtitle:
        pendingPaymentOrdersCount == null
          ? "待买家付款"
          : pendingPaymentOrdersCount > 0
            ? `${pendingPaymentOrdersCount} 笔订单待买家付款`
            : "当前无待付款订单",
      countLabel:
        pendingPaymentOrdersCount != null
          ? String(pendingPaymentOrdersCount)
          : "—",
      icon: "truck",
      tone: "todo-green",
      targetSection: "orders",
    });
  }

  const firstTodo = todoItems[0];
  const todoHeaderAction = !firstTodo
    ? null
    : firstTodo.key === "merchants"
      ? { label: "进入审核台", section: "merchants" as PlatformSection }
      : firstTodo.key === "products"
        ? { label: "进入商品审核", section: firstTodo.targetSection }
        : firstTodo.key === "aftersales"
          ? { label: "进入售后裁决", section: "aftersales" as PlatformSection }
          : firstTodo.key === "finance"
            ? { label: "进入财务工作台", section: "finance" as PlatformSection }
            : { label: "查看平台订单", section: "orders" as PlatformSection };

  const hasAnyCatalogSummaryField =
    publishedClearanceCount != null ||
    publishedWholesaleCount != null ||
    pendingProductsCount != null;
  const catalogAuthorized =
    canCatalogListings && (!serverBacked || summary == null || hasAnyCatalogSummaryField);

  const pills: PlatformBoardPillVM[] = [];
  if (catalogAuthorized) {
    if (canClearance && publishedClearanceCount != null) {
      pills.push({
        key: "clearance",
        label: "企业清仓在售",
        count: publishedClearanceCount,
        className: "is-clearance board-pill-orange",
      });
    }
    if (canWholesale && publishedWholesaleCount != null) {
      pills.push({
        key: "wholesale",
        label: "批发市场在售",
        count: publishedWholesaleCount,
        className: "is-wholesale board-pill-blue",
      });
    }
    if (pendingProductsCount != null) {
      const pendingLabel =
        canClearance && !canWholesale
          ? "待审清仓商品"
          : !canClearance && canWholesale
            ? "待审批发商品"
            : "待审商品";
      pills.push({
        key: "pending",
        label: pendingLabel,
        count: pendingProductsCount,
        className: "is-pending",
      });
    }
  }

  const categoryMap = new Map<string, PlatformCategoryBarVM>();
  if (catalogAuthorized) {
    for (const product of products) {
      const sceneAllowed =
        product.mode === "clearance" ? canClearance : canWholesale;
      if (!sceneAllowed || !isProductOnSale(product, refNowMs)) continue;
      const label = formatCategory(product.category);
      const prev = categoryMap.get(label) ?? {
        label,
        clearance: 0,
        wholesale: 0,
        total: 0,
      };
      if (product.mode === "clearance") prev.clearance += 1;
      else prev.wholesale += 1;
      prev.total += 1;
      categoryMap.set(label, prev);
    }
  }
  const categories = Array.from(categoryMap.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);
  const maxCategoryTotal = Math.max(1, ...categories.map((item) => item.total));

  const knownOnSaleTotal =
    (publishedClearanceCount ?? 0) + (publishedWholesaleCount ?? 0);
  const emptyCategoriesMessage =
    serverBacked && summary == null
      ? "商品分布统计加载中..."
      : knownOnSaleTotal > 0
        ? "暂无已加载的在售商品类目数据"
        : "商品上架后将自动统计类目分布";

  return {
    canMerchants,
    canOrdersSection,
    canCatalogListings,
    showMoney,
    paidAmount,
    paidOrdersCount,
    refundedCents,
    statCards,
    todoHeaderAction,
    todoItems,
    catalogPanel: {
      authorized: catalogAuthorized,
      canNavigateProducts: catalogAuthorized,
      unauthorizedMessage: "当前岗位暂无商品与类目查看权限",
      pills,
      categories,
      maxCategoryTotal,
      emptyCategoriesMessage,
    },
  };
}
