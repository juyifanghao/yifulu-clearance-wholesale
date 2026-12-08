import { useCallback, useState } from "react";
import { formatShanghaiTimeOnly } from "../../../domain/dateTime";
import type {
  PiiEncryptionStatusInfo,
  PiiReencryptResult,
  SystemJobsResult,
  ToastMessage,
} from "../../../types";
import {
  classifyQueryError,
  type QueryErrorInfo,
} from "../../../utils/useRequestEpoch";
import {
  DEMO_PII_ENCRYPTION_STATUS,
  DEMO_SYSTEM_JOBS_RESULT,
  formatPiiReencryptNotice,
  formatSystemJobsNotice,
} from "./settingsModel";

export interface PlatformOpsToolsApi {
  isLive: () => boolean;
  loadPiiEncryptionStatus: () => Promise<PiiEncryptionStatusInfo>;
  reencryptPii: (batchLimit?: number) => Promise<PiiReencryptResult>;
  runSystemJobs: () => Promise<SystemJobsResult>;
}

/**
 * 封装平台管理员专用的定时巡检任务执行与 PII 敏感聚合加密状态/轮换状态机。
 */
export function usePlatformOpsTools({
  isPlatform,
  isAdmin,
  canReadAudit,
  opsApi,
  onReloadAudit,
  onNotify,
}: {
  isPlatform: boolean;
  isAdmin: boolean;
  canReadAudit: boolean;
  opsApi: PlatformOpsToolsApi;
  onReloadAudit: () => Promise<void>;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [jobsRunning, setJobsRunning] = useState(false);
  const [lastJobsResult, setLastJobsResult] =
    useState<SystemJobsResult | null>(null);
  const [lastJobsAt, setLastJobsAt] = useState("");

  const [piiStatus, setPiiStatus] =
    useState<PiiEncryptionStatusInfo | null>(null);
  const [piiLoading, setPiiLoading] = useState(false);
  const [piiRotating, setPiiRotating] = useState(false);
  const [piiError, setPiiError] = useState<QueryErrorInfo | null>(null);

  const loadPiiStatus = useCallback(async () => {
    if (!isPlatform || !isAdmin) return;
    if (!opsApi.isLive()) {
      setPiiStatus(DEMO_PII_ENCRYPTION_STATUS);
      setPiiError(null);
      return;
    }
    setPiiLoading(true);
    setPiiError(null);
    try {
      const res = await opsApi.loadPiiEncryptionStatus();
      setPiiStatus(res);
    } catch (cause) {
      setPiiError(
        classifyQueryError(cause, "读取敏感聚合加密状态失败，请稍后重试"),
      );
    } finally {
      setPiiLoading(false);
    }
  }, [isAdmin, isPlatform, opsApi]);

  const handleReencryptPii = async () => {
    if (!isAdmin || piiRotating) return;
    setPiiRotating(true);
    try {
      if (opsApi.isLive()) {
        const res = await opsApi.reencryptPii(200);
        await loadPiiStatus();
        if (canReadAudit) {
          void onReloadAudit();
        }
        const notice = formatPiiReencryptNotice(res);
        onNotify?.(notice.text, notice.tone);
      } else {
        onNotify?.("演示环境：敏感聚合已完成模拟重加密校验", "success");
      }
    } catch (cause) {
      onNotify?.(
        cause instanceof Error ? cause.message : "执行敏感数据重加密失败",
        "warning",
      );
    } finally {
      setPiiRotating(false);
    }
  };

  const handleRunSystemJobs = async () => {
    if (!isAdmin) return;
    setJobsRunning(true);
    try {
      const res: SystemJobsResult = opsApi.isLive()
        ? await opsApi.runSystemJobs()
        : DEMO_SYSTEM_JOBS_RESULT;
      setLastJobsResult(res);
      setLastJobsAt(formatShanghaiTimeOnly());
      onNotify?.(formatSystemJobsNotice(res), "success");
      if (canReadAudit && opsApi.isLive()) {
        void onReloadAudit();
      }
    } catch (cause) {
      onNotify?.(
        cause instanceof Error ? cause.message : "执行系统巡检失败",
        "warning",
      );
    } finally {
      setJobsRunning(false);
    }
  };

  return {
    jobsRunning,
    lastJobsResult,
    lastJobsAt,
    piiStatus,
    piiLoading,
    piiRotating,
    piiError,
    loadPiiStatus,
    handleReencryptPii,
    handleRunSystemJobs,
  };
}
