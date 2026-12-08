import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../../services/api";
import type {
  CategoryOption,
  SupplierItem,
  ToastMessage,
} from "../../../types";
import { loadSceneCategories } from "../api/merchantListingApi";
import { loadMerchantStorefront } from "../api/merchantStoreApi";
import { loadMerchantSuppliers } from "../api/merchantSupplierApi";
import {
  loadMerchantMixedPolicies,
  type MerchantMixedPolicy,
} from "../api/merchantWholesaleApi";

interface CatalogMetadataState {
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  mixedPolicies: MerchantMixedPolicy[];
}

export interface UseOffersReferenceDataParams {
  effectiveMerchantId: string;
  merchantName?: string;
  merchantState?: string;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 加载并缓存批发类目字典、商户经营类目、代发厂家与同店混批规则。 */
export function useOffersReferenceData({
  effectiveMerchantId,
  merchantName,
  merchantState,
  onNotify,
}: UseOffersReferenceDataParams) {
  const [metadata, setMetadata] = useState<CatalogMetadataState>({
    categoryOptions: [],
    approvedCategories: [],
    suppliers: [],
    mixedPolicies: [],
  });

  // 切换商户时清空商户专属元信息，保留场景类目字典直至刷新完成
  useEffect(() => {
    setMetadata((prev) => ({
      ...prev,
      approvedCategories: [],
      suppliers: [],
      mixedPolicies: [],
    }));
  }, [effectiveMerchantId]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void Promise.all([
      loadSceneCategories("WHOLESALE", controller.signal).catch(
        () => [] as CategoryOption[],
      ),
      api.isLive() && effectiveMerchantId
        ? loadMerchantStorefront(effectiveMerchantId, undefined, merchantName, {
            merchantState,
            signal: controller.signal,
          }).catch(() => null)
        : Promise.resolve(null),
      loadMerchantSuppliers(effectiveMerchantId, controller.signal).catch(
        () => [] as SupplierItem[],
      ),
      loadMerchantMixedPolicies(effectiveMerchantId, controller.signal).catch(
        () => [] as MerchantMixedPolicy[],
      ),
    ]).then(([categoryOptions, shop, suppliers, mixedPolicies]) => {
      if (cancelled) return;
      setMetadata({
        categoryOptions,
        approvedCategories: shop?.categories?.length ? shop.categories : [],
        suppliers,
        mixedPolicies,
      });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [effectiveMerchantId, merchantName, merchantState]);

  const categoryLabelMap = useMemo(
    () =>
      new Map(metadata.categoryOptions.map((item) => [item.code, item.name])),
    [metadata.categoryOptions],
  );

  const supplierNameMap = useMemo(
    () => new Map(metadata.suppliers.map((item) => [item.id, item.name])),
    [metadata.suppliers],
  );

  const recordMixedPolicyCreated = useCallback(
    (createdPolicy: MerchantMixedPolicy) => {
      setMetadata((prev) => ({
        ...prev,
        mixedPolicies: [createdPolicy, ...prev.mixedPolicies],
      }));
      onNotify("同店混批规则已创建生效", "success");
    },
    [onNotify],
  );

  return {
    categoryOptions: metadata.categoryOptions,
    approvedCategories: metadata.approvedCategories,
    suppliers: metadata.suppliers,
    mixedPolicies: metadata.mixedPolicies,
    categoryLabelMap,
    supplierNameMap,
    recordMixedPolicyCreated,
  };
}
