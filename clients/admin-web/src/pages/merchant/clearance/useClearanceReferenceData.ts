import { useEffect, useMemo, useState } from "react";
import { api } from "../../../services/api";
import type { CategoryOption, SupplierItem } from "../../../types";
import { loadSceneCategories } from "../api/merchantListingApi";
import { loadMerchantStorefront } from "../api/merchantStoreApi";
import { loadMerchantSuppliers } from "../api/merchantSupplierApi";

interface ClearanceReferenceState {
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
}

export interface UseClearanceReferenceDataParams {
  effectiveMerchantId: string;
  merchantState?: string;
}

/** 并行加载清仓类目字典、商户已批类目与合作代发供应商，并在切换商户时隔离商户专属数据。 */
export function useClearanceReferenceData({
  effectiveMerchantId,
  merchantState,
}: UseClearanceReferenceDataParams) {
  const [reference, setReference] = useState<ClearanceReferenceState>({
    categoryOptions: [],
    approvedCategories: [],
    suppliers: [],
  });

  // 切换商户时立即清空商户专属已批类目与代发供应商，避免旧商户元数据残留
  useEffect(() => {
    setReference((prev) => ({
      ...prev,
      approvedCategories: [],
      suppliers: [],
    }));
  }, [effectiveMerchantId]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void Promise.all([
      loadSceneCategories("CLEARANCE", controller.signal).catch(
        () => [] as CategoryOption[],
      ),
      api.isLive() && effectiveMerchantId
        ? loadMerchantStorefront(effectiveMerchantId, undefined, undefined, {
            merchantState,
            signal: controller.signal,
          }).catch(() => null)
        : Promise.resolve(null),
      loadMerchantSuppliers(effectiveMerchantId, controller.signal).catch(
        () => [] as SupplierItem[],
      ),
    ]).then(([categoryOptions, shop, suppliers]) => {
      if (cancelled) return;
      setReference({
        categoryOptions,
        approvedCategories: shop?.categories?.length ? shop.categories : [],
        suppliers,
      });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [effectiveMerchantId, merchantState]);

  const categoryNameMap = useMemo(
    () => new Map(reference.categoryOptions.map((c) => [c.code, c.name])),
    [reference.categoryOptions],
  );

  const supplierNameMap = useMemo(
    () => new Map(reference.suppliers.map((s) => [s.id, s.name])),
    [reference.suppliers],
  );

  return {
    categoryOptions: reference.categoryOptions,
    approvedCategories: reference.approvedCategories,
    suppliers: reference.suppliers,
    categoryNameMap,
    supplierNameMap,
  };
}
