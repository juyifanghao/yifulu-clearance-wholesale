import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { RUNTIME_HEALTH_QUERY_KEY, useAppQueryClient } from "../hooks/useAppQueryClient";
import { api } from "../services/api";

export type AllowedSellerType = "SELF_OPERATED" | "FACTORY" | "MERCHANT";

/**
 * 探测在线后端 /api/health 的功能开关（PC 商城开放状态与允许入驻主体类型）。
 * 基于 TanStack Query 缓存探测结果，保持 fail-closed 语义：请求异常时主动关闭 PC 商城入口并结束探测态。
 */
export function useRuntimeHealth(
  onPcStorefrontEnabled: (enabled: boolean) => void,
) {
  const queryClient = useAppQueryClient();
  const callbackRef = useRef(onPcStorefrontEnabled);

  useEffect(() => {
    callbackRef.current = onPcStorefrontEnabled;
  }, [onPcStorefrontEnabled]);

  const healthQuery = useQuery(
    {
      queryKey: RUNTIME_HEALTH_QUERY_KEY,
      queryFn: async ({ signal }) => {
        try {
          const h = await api.health(signal);
          if (!signal.aborted) {
            callbackRef.current(Boolean(h && h.pcStorefrontEnabled !== false));
          }
          return h ?? null;
        } catch (error) {
          if (!signal.aborted) {
            callbackRef.current(false);
          }
          throw error;
        }
      },
      staleTime: Infinity,
      gcTime: Infinity,
      retry: false,
      refetchOnWindowFocus: false,
    },
    queryClient,
  );

  useEffect(() => {
    if (healthQuery.isSuccess) {
      callbackRef.current(
        Boolean(healthQuery.data && healthQuery.data.pcStorefrontEnabled !== false),
      );
    } else if (healthQuery.isError) {
      callbackRef.current(false);
    }
  }, [healthQuery.data, healthQuery.isError, healthQuery.isSuccess, onPcStorefrontEnabled]);

  const allowedSellerTypes = Array.isArray(healthQuery.data?.allowedSellerTypes)
    ? healthQuery.data.allowedSellerTypes
    : undefined;
  const enabledScenes = Array.isArray(healthQuery.data?.enabledScenes)
    ? healthQuery.data.enabledScenes
    : undefined;
  const siteNotice =
    typeof healthQuery.data?.siteNotice === "string"
      ? healthQuery.data.siteNotice.trim()
      : "";

  return {
    healthChecking: healthQuery.isPending,
    allowedSellerTypes,
    enabledScenes,
    siteNotice,
  };
}
