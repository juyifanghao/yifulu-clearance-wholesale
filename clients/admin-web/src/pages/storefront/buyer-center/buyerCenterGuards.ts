/**
 * Scoped concurrency and stale-response gates for BuyerCenter async workflows.
 * Pure TypeScript (no React dependency) so Tab subcomponents and tests share one contract.
 */

export interface LatestRequestGate {
  activate: () => void;
  begin: () => number;
  isCurrent: (seq: number) => boolean;
  invalidate: () => void;
  dispose: () => void;
}

export function createLatestRequestGate(): LatestRequestGate {
  let seq = 0;
  let active = true;
  return {
    activate() {
      active = true;
    },
    begin() {
      seq += 1;
      return seq;
    },
    isCurrent(token: number) {
      return active && seq === token;
    },
    invalidate() {
      seq += 1;
    },
    dispose() {
      active = false;
      seq += 1;
    },
  };
}

export interface KeyedActionGate {
  activate: () => void;
  isCurrent: (epoch: number) => boolean;
  resetSession: () => void;
  dispose: () => void;
  runExclusive: (
    lockKey: string,
    task: (epoch: number) => Promise<void>,
    onBusyChange?: (busy: boolean) => void,
  ) => Promise<void>;
}

export function createKeyedActionGate(): KeyedActionGate {
  let epoch = 0;
  let disposed = false;
  const inFlight = new Set<string>();

  const isCurrent = (token: number) => !disposed && epoch === token;

  return {
    activate() {
      disposed = false;
    },
    isCurrent,
    resetSession() {
      epoch += 1;
      inFlight.clear();
    },
    dispose() {
      disposed = true;
      epoch += 1;
      inFlight.clear();
    },
    async runExclusive(lockKey, task, onBusyChange) {
      if (disposed || inFlight.has(lockKey)) return;
      const token = epoch;
      inFlight.add(lockKey);
      onBusyChange?.(true);
      try {
        await task(token);
      } finally {
        if (epoch === token) {
          inFlight.delete(lockKey);
        }
        if (isCurrent(token)) {
          onBusyChange?.(false);
        }
      }
    },
  };
}
