import { useCallback, useEffect, useMemo, useState } from "react";
import { nextExpiryDelayMs } from "../domain/clearanceValidity";

/**
 * 事件驱动的精准到期时间推进器：
 * - 基于当前活跃记录截止时间集合调度单次 `setTimeout`（支持跨 1 小时地平线多跳唤醒，零轮询空转）；
 * - 监听标签页切回前台（`visibilitychange`）与窗口聚焦（`focus`）即时校准系统时钟，防止休眠节流后状态滞后。
 */
export function useExpiryClock(
  isoTimestamps: ReadonlyArray<string | null | undefined>,
): [number, () => void] {
  const [nowMs, setNowMs] = useState(() => Date.now());

  const refreshNow = useCallback(() => {
    setNowMs(Date.now());
  }, []);

  const signature = useMemo(
    () =>
      isoTimestamps
        .filter((item): item is string => typeof item === "string" && item.length > 0)
        .sort()
        .join("|"),
    [isoTimestamps],
  );

  useEffect(() => {
    setNowMs(Date.now());
  }, [signature]);

  useEffect(() => {
    const delay = nextExpiryDelayMs(isoTimestamps, nowMs);
    if (delay === null) return undefined;
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
    }, delay);
    return () => window.clearTimeout(timer);
  }, [isoTimestamps, signature, nowMs]);

  useEffect(() => {
    const handleVisibility = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    };
    const handleFocus = () => {
      setNowMs(Date.now());
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleFocus);
    }
    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleFocus);
      }
    };
  }, []);

  return [nowMs, refreshNow];
}
