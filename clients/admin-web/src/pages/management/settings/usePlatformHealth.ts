import { useCallback, useState } from "react";
import type { HealthStatus } from "../../../types";
import {
  classifyQueryError,
  type QueryErrorInfo,
} from "../../../utils/useRequestEpoch";
import { DEMO_HEALTH_STATUS } from "./settingsModel";

export interface PlatformHealthApi {
  isLive: () => boolean;
  health: () => Promise<HealthStatus>;
}

/**
 * 封装平台服务与外部通道运行状态的拉取与错误分类状态机。
 */
export function usePlatformHealth({
  isPlatform,
  healthApi,
}: {
  isPlatform: boolean;
  healthApi: PlatformHealthApi;
}) {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<QueryErrorInfo | null>(null);

  const loadHealthStatus = useCallback(async () => {
    if (!isPlatform) return;
    if (!healthApi.isLive()) {
      setHealth(DEMO_HEALTH_STATUS);
      setHealthError(null);
      return;
    }
    setHealthLoading(true);
    setHealthError(null);
    try {
      const h = await healthApi.health();
      setHealth(h);
    } catch (cause) {
      setHealthError(
        classifyQueryError(cause, "服务运行状态读取失败，请检查网络后重试"),
      );
    } finally {
      setHealthLoading(false);
    }
  }, [isPlatform, healthApi]);

  return {
    health,
    healthLoading,
    healthError,
    loadHealthStatus,
  };
}
