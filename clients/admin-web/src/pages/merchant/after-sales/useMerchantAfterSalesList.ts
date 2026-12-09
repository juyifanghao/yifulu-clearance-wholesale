import { useCallback, useEffect, useState } from "react";
import type { ToastMessage } from "../../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../../utils/useRequestEpoch";
import { formatMerchantError, isAbortError } from "../merchantApi";
import {
  loadMerchantAfterSales,
  type MerchantAfterSalesDetail,
} from "../api/merchantAfterSalesApi";
import {
  loadMerchantStorefront,
  type MerchantStorefrontView,
} from "../api/merchantStoreApi";
import { mergeAfterSalesPages } from "./afterSalesModel";

export interface UseMerchantAfterSalesListOptions {
  effectiveMerchantId: string;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 商家端售后列表数据加载与并发防串户 Hook：
 * - 通过 useRequestEpoch 隔离跨商户切换期间的在途刷新与分页加载请求；
 * - 并行拉取本店退货收件地址（storefront），并在切换商户或卸载时中止在途请求。
 */
export function useMerchantAfterSalesList({
  effectiveMerchantId,
  onNotify,
}: UseMerchantAfterSalesListOptions) {
  const [cases, setCases] = useState<MerchantAfterSalesDetail[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [storefront, setStorefront] = useState<MerchantStorefrontView | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { nextEpoch, isCurrent, resetLoadMore, runLoadMore } =
    useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
    setSelectedId(null);
    setNextCursor(null);
    setStorefront(null);
    setLoadError(null);
    setCases([]);
    setLoading(true);
  }, [effectiveMerchantId]);

  const reload = useCallback(async () => {
    if (!effectiveMerchantId) {
      setLoading(false);
      return;
    }
    const { epoch, signal } = nextEpoch();
    setLoading(true);
    setLoadError(null);
    try {
      const page = await loadMerchantAfterSales(effectiveMerchantId, {
        signal,
      });
      if (!isCurrent(epoch)) return;
      resetLoadMore();
      setCases(page.items);
      setNextCursor(page.nextCursor);
      setLoadError(null);
    } catch (error) {
      if (isAbortError(error) || !isCurrent(epoch)) return;
      setCases([]);
      setNextCursor(null);
      setLoadError(
        classifyQueryError(error, "读取售后工单失败，请检查网络后重试"),
      );
    } finally {
      if (isCurrent(epoch)) {
        setLoading(false);
      }
    }
  }, [effectiveMerchantId, nextEpoch, isCurrent, resetLoadMore]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    loadMerchantStorefront(effectiveMerchantId, undefined, undefined, {
      signal: controller.signal,
    })
      .then((view) => {
        if (!cancelled) setStorefront(view);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [effectiveMerchantId]);

  const handleLoadMore = useCallback(() => {
    if (!nextCursor || loading || !effectiveMerchantId) return;
    const activeMerchant = effectiveMerchantId;
    const cursor = nextCursor;
    return runLoadMore(
      setLoadingMore,
      async ({ signal, isCurrent: isLoadMoreCurrent }) => {
        const more = await loadMerchantAfterSales(activeMerchant, {
          cursor,
          signal,
        });
        if (!isLoadMoreCurrent()) return;
        setCases((prev) => mergeAfterSalesPages(prev, more.items));
        setNextCursor(more.nextCursor);
      },
      (error) =>
        onNotify(formatMerchantError(error, "加载更多售后工单失败"), "warning"),
    );
  }, [effectiveMerchantId, loading, nextCursor, onNotify, runLoadMore]);

  return {
    cases,
    nextCursor,
    storefront,
    loading,
    loadingMore,
    loadError,
    selectedId,
    setSelectedId,
    reload,
    handleLoadMore,
  };
}
