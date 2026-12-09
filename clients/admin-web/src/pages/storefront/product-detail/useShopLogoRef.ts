import { useEffect, useState } from "react";
import { storefrontApi } from "../storefrontApi";

/**
 * Loads the merchant's uploaded logoRef for product detail shop card rendering,
 * guarding against stale responses when switching between merchants.
 */
export function useShopLogoRef(merchantId: string): string {
  const [logoState, setLogoState] = useState<{
    merchantId: string;
    logoRef: string;
  }>({ merchantId: "", logoRef: "" });

  const targetMerchantId = merchantId.trim();

  useEffect(() => {
    if (!targetMerchantId || typeof storefrontApi.loadShop !== "function") {
      return;
    }
    let cancelled = false;
    storefrontApi
      .loadShop(targetMerchantId)
      .then((shop) => {
        if (cancelled) return;
        const resolvedMerchantId =
          typeof shop?.merchantId === "string" && shop.merchantId.trim()
            ? shop.merchantId.trim()
            : targetMerchantId;
        if (resolvedMerchantId !== targetMerchantId) return;
        setLogoState({
          merchantId: targetMerchantId,
          logoRef: typeof shop?.logoRef === "string" ? shop.logoRef.trim() : "",
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLogoState({ merchantId: targetMerchantId, logoRef: "" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [targetMerchantId]);

  return logoState.merchantId === targetMerchantId ? logoState.logoRef : "";
}
