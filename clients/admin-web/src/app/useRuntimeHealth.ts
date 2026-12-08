import { useEffect, useState } from "react";
import { api } from "../services/api";

export type AllowedSellerType = "SELF_OPERATED" | "FACTORY" | "MERCHANT";

/**
 * 探测在线后端 /api/health 的功能开关（PC 商城开放状态与允许入驻主体类型）。
 * 保持 fail-closed 语义：请求异常时主动关闭 PC 商城入口并结束探测态。
 */
export function useRuntimeHealth(
  onPcStorefrontEnabled: (enabled: boolean) => void,
) {
  const [allowedSellerTypes, setAllowedSellerTypes] = useState<
    Array<AllowedSellerType> | undefined
  >(undefined);
  const [healthChecking, setHealthChecking] = useState<boolean>(() =>
    api.isLive(),
  );

  useEffect(() => {
    if (!api.isLive()) return;
    let cancelled = false;
    setHealthChecking(true);
    void api
      .health()
      .then((h) => {
        if (!cancelled && h) {
          onPcStorefrontEnabled(h.pcStorefrontEnabled !== false);
          if (Array.isArray(h.allowedSellerTypes)) {
            setAllowedSellerTypes(h.allowedSellerTypes);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          onPcStorefrontEnabled(false);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setHealthChecking(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [onPcStorefrontEnabled]);

  return { healthChecking, allowedSellerTypes };
}
