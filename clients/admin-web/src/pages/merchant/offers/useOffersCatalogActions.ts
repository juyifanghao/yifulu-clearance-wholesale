import { useCallback, type Dispatch, type Key, type SetStateAction } from "react";
import type { InfiniteData } from "@tanstack/react-query";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import {
  formatMerchantClientError,
  merchantQueryKeys,
  useArchiveMerchantListingMutation,
  useBatchMerchantListingMutation,
  useResubmitMerchantListingMutation,
  useSuspendMerchantListingMutation,
  type MerchantWholesaleCatalogPage,
} from "../../../queries/merchantQueries";
import type { Product, ToastMessage } from "../../../types";
import {
  applyOfferResubmitPatch,
  applyOfferStatusPatch,
  retainUnresolvedSelectionKeys,
  selectBatchResubmitTargets,
  selectBatchSuspendTargets,
} from "./offersCatalogModel";

export interface UseOffersCatalogActionsOptions {
  liveUserId?: string;
  effectiveMerchantId: string;
  wholesale: Product[];
  selectedIdSet: ReadonlySet<string>;
  canEdit: boolean;
  canSuspendEffective: boolean;
  isMerchantActive: boolean;
  inactiveShopReason: string;
  setSelectedRowKeys: Dispatch<SetStateAction<Key[]>>;
  onRefreshProducts?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function useOffersCatalogActions({
  liveUserId,
  effectiveMerchantId,
  wholesale,
  selectedIdSet,
  canEdit,
  canSuspendEffective,
  isMerchantActive,
  inactiveShopReason,
  setSelectedRowKeys,
  onRefreshProducts,
  onNotify,
}: UseOffersCatalogActionsOptions) {
  const queryClient = useAppQueryClient();
  const suspendMutation = useSuspendMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const resubmitMutation = useResubmitMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const archiveMutation = useArchiveMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );
  const batchMutation = useBatchMerchantListingMutation(
    liveUserId,
    effectiveMerchantId,
  );

  const patchCachedCatalogStatuses = useCallback(
    (
      listingIds: ReadonlyArray<string>,
      action: "suspend" | "resubmit",
    ) => {
      if (listingIds.length === 0) return;
      const listingIdSet = new Set(listingIds);
      queryClient.setQueriesData<InfiniteData<MerchantWholesaleCatalogPage>>(
        {
          queryKey: merchantQueryKeys.wholesaleCatalogPrefix(
            liveUserId,
            effectiveMerchantId,
          ),
        },
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            pages: prev.pages.map((page) => ({
              ...page,
              items: page.items.map((item) => {
                const key = item.listingId || item.id;
                if (!listingIdSet.has(key)) return item;
                return action === "suspend"
                  ? applyOfferStatusPatch(item, "SUSPENDED")
                  : applyOfferResubmitPatch(item);
              }),
            })),
          };
        },
      );
    },
    [effectiveMerchantId, liveUserId, queryClient],
  );

  const handleArchiveOne = useCallback(
    async (product: Product) => {
      try {
        const outcome = await archiveMutation.submitAsync({
          listingId: product.listingId || product.id,
          reason: "商家归档清理",
        });
        if (!outcome.executed) return;
        await onRefreshProducts?.();
        onNotify("商品已归档清理，原货号（SKU）已释放可复用", "success");
      } catch (cause) {
        onNotify(
          formatMerchantClientError(
            cause,
            "归档失败，仅允许未出单的下架/驳回商品归档",
          ),
          "warning",
        );
      }
    },
    [archiveMutation, onNotify, onRefreshProducts],
  );

  const handleSuspendOne = useCallback(
    async (product: Product, options?: { silent?: boolean }) => {
      if (!canSuspendEffective) {
        if (!options?.silent) {
          onNotify("当前岗位无商品下架权限", "warning");
        }
        return;
      }
      const listingId = product.listingId || product.id;
      try {
        const outcome = await suspendMutation.submitAsync({
          listingId,
          reason: "工作台下架",
        });
        if (!outcome.executed) return;
        patchCachedCatalogStatuses([listingId], "suspend");
        setSelectedRowKeys((prev) =>
          prev.filter((key) => String(key) !== product.id),
        );
        await onRefreshProducts?.();
        if (!options?.silent) {
          onNotify("商品已下架", "success");
        }
      } catch (cause) {
        if (!options?.silent) {
          onNotify(
            formatMerchantClientError(cause, "下架商品失败"),
            "warning",
          );
        }
      }
    },
    [
      canSuspendEffective,
      onNotify,
      onRefreshProducts,
      patchCachedCatalogStatuses,
      setSelectedRowKeys,
      suspendMutation,
    ],
  );

  const handleResubmitOne = useCallback(
    async (product: Product) => {
      if (!canEdit) {
        onNotify("当前岗位无商品提审权限", "warning");
        return;
      }
      if (!isMerchantActive) {
        onNotify(inactiveShopReason, "warning");
        return;
      }
      const listingId = product.listingId || product.id;
      try {
        const outcome = await resubmitMutation.submitAsync({ listingId });
        if (!outcome.executed) return;
        patchCachedCatalogStatuses([listingId], "resubmit");
        setSelectedRowKeys((prev) =>
          prev.filter((key) => String(key) !== product.id),
        );
        await onRefreshProducts?.();
        onNotify("商品已重新提交平台审核", "success");
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "重新提审失败"),
          "warning",
        );
      }
    },
    [
      canEdit,
      inactiveShopReason,
      isMerchantActive,
      onNotify,
      onRefreshProducts,
      patchCachedCatalogStatuses,
      resubmitMutation,
      setSelectedRowKeys,
    ],
  );

  const handleBatchAction = useCallback(
    async (action: "suspend" | "resubmit") => {
      if (action === "suspend") {
        if (!canSuspendEffective) {
          onNotify("当前岗位无批量操作权限", "warning");
          return;
        }
      } else {
        if (!canEdit) {
          onNotify("当前岗位无批量操作权限", "warning");
          return;
        }
        if (!isMerchantActive) {
          onNotify(inactiveShopReason, "warning");
          return;
        }
      }
      const targets =
        action === "suspend"
          ? selectBatchSuspendTargets(wholesale, selectedIdSet)
          : selectBatchResubmitTargets(wholesale, selectedIdSet);
      if (targets.length === 0) {
        onNotify(
          action === "suspend"
            ? "所选商品中没有可下架的在售商品"
            : "所选商品中没有可重新提审的已下架或驳回商品",
          "info",
        );
        return;
      }
      try {
        const outcome = await batchMutation.submitAsync({
          action,
          listingIds: targets.map((p) => p.listingId || p.id),
        });
        if (!outcome.executed) return;
        const {
          succeededCount,
          failedCount,
          succeededListingIds,
          failedItems,
        } = outcome.data;
        if (succeededCount > 0) {
          patchCachedCatalogStatuses(succeededListingIds, action);
          setSelectedRowKeys((prev) =>
            retainUnresolvedSelectionKeys(
              prev.map(String),
              targets,
              succeededListingIds,
            ),
          );
          await onRefreshProducts?.();
        }
        const firstReason = failedItems[0]?.reason;
        if (failedCount === 0) {
          onNotify(
            action === "suspend"
              ? `已批量下架 ${succeededCount} 款商品`
              : `已批量重新提审 ${succeededCount} 款商品`,
            "success",
          );
        } else if (succeededCount > 0) {
          onNotify(
            action === "suspend"
              ? `已下架 ${succeededCount} 项，失败 ${failedCount} 项${firstReason ? `（${firstReason}）` : ""}`
              : `已提交 ${succeededCount} 项，失败 ${failedCount} 项${firstReason ? `（${firstReason}）` : ""}`,
            "warning",
          );
        } else {
          onNotify(
            action === "suspend"
              ? `批量下架失败（${failedCount} 项）${firstReason ? `：${firstReason}` : "，请重试"}`
              : `批量重新提审失败（${failedCount} 项）${firstReason ? `：${firstReason}` : "，请重试"}`,
            "warning",
          );
        }
      } catch (cause) {
        onNotify(
          formatMerchantClientError(cause, "批量操作未完全完成，请重试"),
          "warning",
        );
      }
    },
    [
      batchMutation,
      canEdit,
      canSuspendEffective,
      inactiveShopReason,
      isMerchantActive,
      onNotify,
      onRefreshProducts,
      patchCachedCatalogStatuses,
      selectedIdSet,
      setSelectedRowKeys,
      wholesale,
    ],
  );

  return {
    handleArchiveOne,
    handleSuspendOne,
    handleResubmitOne,
    handleBatchAction,
    suspendPending: suspendMutation.isPending,
    resubmitPending: resubmitMutation.isPending,
    archivePending: archiveMutation.isPending,
    batchPending: batchMutation.isPending,
  };
}
