import { useCallback, useEffect, useState } from "react";
import { nextExpiryDelayMs } from "../../../domain/clearanceValidity";
import { api } from "../../../services/api";
import type { Product, ToastMessage } from "../../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../../utils/useRequestEpoch";
import {
  loadMerchantClearanceLotsPage,
  type ClearanceLotRecord,
} from "../api/merchantClearanceApi";
import { formatMerchantError, isAbortError } from "../merchantApi";
import { effectiveLotState, fallbackMockLots } from "./clearanceHelpers";
import { appendUniqueClearanceLots } from "./clearanceLotsModel";

interface ClearanceCatalogState {
  lots: ClearanceLotRecord[];
  nextCursor: string | null;
  loading: boolean;
  loadError: QueryErrorInfo | null;
}

export interface UseClearanceLotsCatalogParams {
  effectiveMerchantId: string;
  canReadInventory: boolean;
  products: Product[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 管理清仓批次分页拉取、跨商户并发代际防串户、游标追加与到期自动刷新时钟。 */
export function useClearanceLotsCatalog({
  effectiveMerchantId,
  canReadInventory,
  products,
  onNotify,
}: UseClearanceLotsCatalogParams) {
  const [catalog, setCatalog] = useState<ClearanceCatalogState>(() => ({
    lots: api.isLive()
      ? []
      : fallbackMockLots(products, effectiveMerchantId, canReadInventory),
    nextCursor: null,
    loading: api.isLive(),
    loadError: null,
  }));
  const [loadingMore, setLoadingMore] = useState(false);
  const [lotNowMs, setLotNowMs] = useState(() => Date.now());

  const { nextEpoch, isCurrent, resetLoadMore, runLoadMore } =
    useRequestEpoch(effectiveMerchantId);

  // 在线模式仅在商户或库存权限上下文变更时重置列表，避免宿主 products 引用变更卡死骨架屏
  useEffect(() => {
    if (!api.isLive()) return;
    setCatalog({
      lots: [],
      nextCursor: null,
      loading: Boolean(effectiveMerchantId),
      loadError: null,
    });
  }, [effectiveMerchantId, canReadInventory]);

  // Mock 模式随商品列表、商户或库存权限变化同步本地清仓批次数据
  useEffect(() => {
    if (api.isLive()) return;
    setCatalog({
      lots: fallbackMockLots(products, effectiveMerchantId, canReadInventory),
      nextCursor: null,
      loading: false,
      loadError: null,
    });
  }, [effectiveMerchantId, canReadInventory, products]);

  const reload = useCallback(async () => {
    if (!api.isLive() || !effectiveMerchantId) {
      setCatalog((prev) =>
        prev.loading ? { ...prev, loading: false } : prev,
      );
      return;
    }
    const { epoch, signal } = nextEpoch();
    setCatalog((prev) => ({ ...prev, loading: true, loadError: null }));
    try {
      const page = await loadMerchantClearanceLotsPage(effectiveMerchantId, {
        canReadInventory,
        signal,
      });
      if (!isCurrent(epoch)) return;
      resetLoadMore();
      setCatalog({
        lots: page.items,
        nextCursor: page.nextCursor,
        loading: false,
        loadError: null,
      });
    } catch (error) {
      if (isAbortError(error) || !isCurrent(epoch)) return;
      setCatalog({
        lots: [],
        nextCursor: null,
        loading: false,
        loadError: classifyQueryError(
          error,
          "加载清仓批次列表失败，请检查网络后重试",
        ),
      });
    } finally {
      if (isCurrent(epoch)) {
        setCatalog((prev) =>
          prev.loading ? { ...prev, loading: false } : prev,
        );
      }
    }
  }, [
    effectiveMerchantId,
    canReadInventory,
    nextEpoch,
    isCurrent,
    resetLoadMore,
  ]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleLoadMore = useCallback(() => {
    if (!catalog.nextCursor || catalog.loading || !effectiveMerchantId) return;
    const activeMerchant = effectiveMerchantId;
    const cursor = catalog.nextCursor;
    return runLoadMore(
      setLoadingMore,
      async ({ signal, isCurrent: isLoadMoreCurrent }) => {
        const more = await loadMerchantClearanceLotsPage(activeMerchant, {
          canReadInventory,
          cursor,
          signal,
        });
        if (!isLoadMoreCurrent()) return;
        setCatalog((prev) => ({
          ...prev,
          lots: appendUniqueClearanceLots(prev.lots, more.items),
          nextCursor: more.nextCursor,
        }));
      },
      (error) =>
        onNotify(formatMerchantError(error, "加载更多清仓批次失败"), "warning"),
    );
  }, [
    catalog.nextCursor,
    catalog.loading,
    effectiveMerchantId,
    runLoadMore,
    canReadInventory,
    onNotify,
  ]);

  // 列表刷新后同步基准时间戳，并仅对在售清仓批次按最近截止时间调度自动翻转为已过期
  useEffect(() => {
    setLotNowMs(Date.now());
  }, [catalog.lots]);

  useEffect(() => {
    const delay = nextExpiryDelayMs(
      catalog.lots
        .filter((l) => effectiveLotState(l, lotNowMs) === "PUBLISHED")
        .map((l) => l.expiresAt),
      lotNowMs,
    );
    if (delay === null) return;
    const timer = window.setTimeout(() => setLotNowMs(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [catalog.lots, lotNowMs]);

  const updateLot = useCallback(
    (
      lotId: string,
      updater: (current: ClearanceLotRecord) => ClearanceLotRecord,
    ) => {
      setCatalog((prev) => ({
        ...prev,
        lots: prev.lots.map((item) =>
          item.lotId === lotId ? updater(item) : item,
        ),
      }));
    },
    [],
  );

  return {
    lots: catalog.lots,
    nextCursor: catalog.nextCursor,
    loading: catalog.loading,
    loadingMore,
    loadError: catalog.loadError,
    lotNowMs,
    reload,
    handleLoadMore,
    updateLot,
  };
}
