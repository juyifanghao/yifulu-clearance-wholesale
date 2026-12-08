import { useCallback, useState } from "react";
import { api } from "../../../services/api";
import type { Product, ProductStatus, ToastMessage } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import { resubmitMerchantListing } from "../api/merchantListingApi";
import {
  applyOfferResubmitPatch,
  applyOfferStatusPatch,
  selectBatchResubmitTargets,
  selectBatchSuspendTargets,
} from "./offersCatalogModel";

export interface UseOffersActionsParams {
  products: Product[];
  wholesale: Product[];
  canEdit: boolean;
  mapLiveItems: (mapper: (items: Product[]) => Product[]) => void;
  updateProduct: (updated: Product) => void;
  onProductsChange: (products: Product[]) => void;
  onRefreshProducts?: () => Promise<void> | void;
  onStatus: (
    product: Product,
    status: ProductStatus,
  ) => Promise<boolean | void> | boolean | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 管理批发商品单条与批量下架、重新提审流程及并发忙态。 */
export function useOffersActions({
  products,
  wholesale,
  canEdit,
  mapLiveItems,
  updateProduct,
  onProductsChange,
  onRefreshProducts,
  onStatus,
  onNotify,
}: UseOffersActionsParams) {
  const [resubmittingId, setResubmittingId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  const handleStatusChange = useCallback(
    async (product: Product, nextStatus: ProductStatus): Promise<boolean> => {
      const ok = await onStatus(product, nextStatus);
      if (ok === false) return false;
      mapLiveItems((items) =>
        items.map((item) =>
          item.id === product.id
            ? applyOfferStatusPatch(item, nextStatus)
            : item,
        ),
      );
      return true;
    },
    [onStatus, mapLiveItems],
  );

  const handleResubmit = useCallback(
    async (product: Product) => {
      if (!canEdit) {
        onNotify("当前账号没有商品提审权限", "warning");
        return;
      }
      const targetListingId = product.listingId || product.id;
      setResubmittingId(product.id);
      try {
        if (api.isLive()) {
          await resubmitMerchantListing(targetListingId);
        }
        updateProduct(applyOfferResubmitPatch(product));
        await onRefreshProducts?.();
        onNotify("商品已重新提交平台审核", "success");
      } catch (error) {
        onNotify(formatMerchantError(error, "重新提审失败"), "warning");
      } finally {
        setResubmittingId(null);
      }
    },
    [canEdit, onNotify, updateProduct, onRefreshProducts],
  );

  const batchSuspend = useCallback(
    async (selected: ReadonlySet<string>, onCleared: () => void) => {
      const targets = selectBatchSuspendTargets(wholesale, selected);
      if (targets.length === 0) {
        onNotify("所选商品中没有可下架的在售商品", "warning");
        return;
      }
      if (!canEdit) {
        onNotify("当前账号没有商品下架权限", "warning");
        return;
      }
      setBatchBusy(true);
      try {
        let succeeded = 0;
        for (const product of targets) {
          if (await handleStatusChange(product, "SUSPENDED")) {
            succeeded += 1;
          }
        }
        if (succeeded > 0) {
          onCleared();
          onNotify(`已完成 ${succeeded} 个商品下架`, "success");
        }
      } finally {
        setBatchBusy(false);
      }
    },
    [wholesale, canEdit, onNotify, handleStatusChange],
  );

  const batchResubmit = useCallback(
    async (selected: ReadonlySet<string>, onCleared: () => void) => {
      const targets = selectBatchResubmitTargets(wholesale, selected);
      if (targets.length === 0) {
        onNotify("所选商品中没有已下架或已驳回的商品", "warning");
        return;
      }
      if (!canEdit) {
        onNotify("当前账号没有商品提审权限", "warning");
        return;
      }
      setBatchBusy(true);
      try {
        for (const product of targets) {
          if (api.isLive()) {
            await resubmitMerchantListing(product.listingId || product.id);
          }
        }
        const targetIds = new Set(targets.map((item) => item.id));
        const patch = (item: Product): Product =>
          targetIds.has(item.id) ? applyOfferResubmitPatch(item) : item;
        mapLiveItems((items) => items.map(patch));
        onProductsChange(products.map(patch));
        onCleared();
        await onRefreshProducts?.();
        onNotify(`已批量提交 ${targets.length} 个商品重新审核`, "success");
      } catch (error) {
        onNotify(formatMerchantError(error, "批量提审失败"), "warning");
      } finally {
        setBatchBusy(false);
      }
    },
    [
      wholesale,
      canEdit,
      onNotify,
      mapLiveItems,
      onProductsChange,
      products,
      onRefreshProducts,
    ],
  );

  return {
    resubmittingId,
    batchBusy,
    handleStatusChange,
    handleResubmit,
    batchSuspend,
    batchResubmit,
  };
}
