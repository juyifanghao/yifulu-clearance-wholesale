import { useCallback, useEffect, useRef } from "react";

export function useFinanceWriteGuard() {
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isMounted = useCallback(() => mountedRef.current, []);

  const runExclusive = useCallback(
    async (
      setBusy: (busy: boolean) => void,
      task: (guard: { isMounted: () => boolean }) => Promise<void>,
      onError?: (cause: unknown) => void,
    ): Promise<boolean> => {
      if (inFlightRef.current || !mountedRef.current) return false;
      inFlightRef.current = true;
      setBusy(true);
      try {
        await task({ isMounted });
        return true;
      } catch (cause) {
        if (mountedRef.current) {
          onError?.(cause);
        }
        return false;
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current) {
          setBusy(false);
        }
      }
    },
    [isMounted],
  );

  return { runExclusive, isMounted };
}
