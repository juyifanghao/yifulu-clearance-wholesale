import { useCallback, useMemo, useState } from "react";
import type { AccessContext } from "../../../domain/accessControl";
import type {
  AfterSalesItem,
  DashboardSummary,
  Order,
  Product,
  Quote,
} from "../../../types";
import {
  classifyQueryError,
  isAbortLikeError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../../utils/useRequestEpoch";
import {
  buildMerchantDashboardViewModel,
  formatMerchantRefreshTime,
  type MerchantDashboardViewModel,
  type TrendRange,
} from "./merchantDashboardModel";

export interface UseMerchantDashboardDataParams {
  products: Product[];
  orders: Order[];
  quotes: Quote[];
  afterSales: AfterSalesItem[];
  summary?: DashboardSummary | null;
  access: AccessContext;
  merchantName?: string;
  hasMoreProducts: boolean;
  onLoadMoreProducts?: () => void;
  windowValue?: "7d" | "30d";
  onWindowChange?: (next: "7d" | "30d") => void;
  onRefresh?: () => Promise<void> | void;
}

export interface UseMerchantDashboardDataResult {
  range: TrendRange;
  setRange: (days: TrendRange) => void;
  refreshedAt: string;
  refreshError: QueryErrorInfo | null;
  handleRefresh: () => void;
  viewModel: MerchantDashboardViewModel;
}

/**
 * 封装商家经营看板数据派生、时间窗口切换与防并发串户刷新控制。
 * 通过 useRequestEpoch 隔离商家上下文切换后的过时刷新异常，并通过 classifyQueryError 归类错误。
 */
export function useMerchantDashboardData({
  products,
  orders,
  quotes,
  afterSales,
  summary,
  access,
  merchantName,
  hasMoreProducts,
  onLoadMoreProducts,
  windowValue,
  onWindowChange,
  onRefresh,
}: UseMerchantDashboardDataParams): UseMerchantDashboardDataResult {
  const [refreshedAt, setRefreshedAt] = useState<string>(() =>
    formatMerchantRefreshTime(),
  );
  const [refreshError, setRefreshError] = useState<QueryErrorInfo | null>(null);

  const range: TrendRange = windowValue === "30d" ? 30 : 7;
  const scopeKey = `live:${summary?.merchantId ?? merchantName ?? "merchant"}`;
  const requestEpoch = useRequestEpoch(scopeKey);

  const setRange = useCallback(
    (days: TrendRange) => {
      onWindowChange?.(days === 30 ? "30d" : "7d");
    },
    [onWindowChange],
  );

  const handleRefresh = useCallback(() => {
    const { epoch } = requestEpoch.nextEpoch();
    setRefreshError(null);
    setRefreshedAt(formatMerchantRefreshTime());
    if (!onRefresh) return;
    void Promise.resolve()
      .then(() => onRefresh())
      .catch((cause: unknown) => {
        if (!requestEpoch.isCurrent(epoch) || isAbortLikeError(cause)) return;
        setRefreshError(classifyQueryError(cause, "工作台数据刷新失败，请稍后重试"));
      });
  }, [onRefresh, requestEpoch]);

  const canLoadMoreProducts = Boolean(onLoadMoreProducts);
  const viewModel = useMemo(
    () =>
      buildMerchantDashboardViewModel({
        products,
        orders,
        quotes,
        afterSales,
        summary,
        access,
        range,
        windowValue,
        hasMoreProducts,
        canLoadMoreProducts,
      }),
    [
      products,
      orders,
      quotes,
      afterSales,
      summary,
      access,
      range,
      windowValue,
      hasMoreProducts,
      canLoadMoreProducts,
    ],
  );

  return {
    range,
    setRange,
    refreshedAt,
    refreshError,
    handleRefresh,
    viewModel,
  };
}
