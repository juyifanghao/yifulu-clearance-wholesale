import { useContext, useEffect, useState } from "react";
import { QueryClient, QueryClientContext, notifyManager } from "@tanstack/react-query";
import { registerSessionResetListener } from "../services/api";

// 仅在测试环境启用同步刷新通知，避免 setTimeout(0) 宏任务滞后导致乐观校准与 act 断言失步；
// 生产环境恢复 TanStack Query 默认批处理与 structuralSharing。
const IS_TEST_ENV =
  import.meta.env.MODE === "test" || Boolean(import.meta.env.VITEST);

if (IS_TEST_ENV) {
  notifyManager.setScheduler((callback) => {
    callback();
  });
}

export const RUNTIME_HEALTH_QUERY_KEY = ["runtime-health"] as const;

const activeQueryClients = new Set<QueryClient>();

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        structuralSharing: true,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

export function clearSessionScopedQueries(client: QueryClient): void {
  const isSessionScoped = (query: { readonly queryKey: readonly unknown[] }) =>
    query.queryKey[0] !== RUNTIME_HEALTH_QUERY_KEY[0];
  void client.cancelQueries({ predicate: isSessionScoped });
  client.removeQueries({ predicate: isSessionScoped });
}

export function registerAppQueryClient(client: QueryClient): () => void {
  activeQueryClients.add(client);
  return () => {
    activeQueryClients.delete(client);
  };
}

registerSessionResetListener(() => {
  for (const client of activeQueryClients) {
    clearSessionScopedQueries(client);
  }
});

/**
 * 读取宿主 QueryClientProvider 注入的实例；若单测直接裸挂 Hook（未包裹 Provider），
 * 自动降级为当前挂载周期隔离的 QueryClient 并在卸载与会话重置时清理缓存。
 */
export function useAppQueryClient(): QueryClient {
  const contextClient = useContext(QueryClientContext);
  const [fallbackClient] = useState<QueryClient | null>(() =>
    contextClient ? null : createAppQueryClient(),
  );
  const resolvedClient = contextClient ?? fallbackClient ?? createAppQueryClient();

  useEffect(() => {
    if (contextClient) return undefined;
    const unregister = registerAppQueryClient(resolvedClient);
    return () => {
      unregister();
      void resolvedClient.cancelQueries();
      resolvedClient.clear();
    };
  }, [contextClient, resolvedClient]);

  return resolvedClient;
}
