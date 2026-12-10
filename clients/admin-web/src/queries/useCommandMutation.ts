import { useCallback, useRef } from "react";
import { useMutation, type QueryKey } from "@tanstack/react-query";
import type {
  CommandName,
  CommandPayloads,
  CommandResultMap,
} from "../generated/contracts";
import { useAppQueryClient } from "../hooks/useAppQueryClient";
import {
  httpClient,
  type ClientSurface,
  type ExecuteCommandOptions,
} from "../services/httpClient";

export type InvalidateQueryKeysResolver<TData, TVariables> =
  | ReadonlyArray<QueryKey>
  | ((data: TData, variables: TVariables) => ReadonlyArray<QueryKey>);

interface BaseCommandMutationConfig<TData, TVariables> {
  /**
   * 命令成功后自动按领域前缀失效的 QueryKey 列表（如 merchant orders + dashboardSummary）。
   */
  invalidateKeys?: InvalidateQueryKeysResolver<TData, TVariables>;
  onSuccess?: (data: TData, variables: TVariables) => void | Promise<void>;
  onError?: (error: unknown, variables: TVariables) => void;
  onSettled?: (
    data: TData | undefined,
    error: unknown,
    variables: TVariables,
  ) => void;
}

export interface TypedCommandMutationOptions<
  N extends CommandName,
  TData = CommandResultMap[N],
> extends BaseCommandMutationConfig<TData, CommandPayloads[N]> {
  command: N;
  surface?: ClientSurface;
  commandOptions?:
    | Omit<ExecuteCommandOptions, "surface">
    | ((
        variables: CommandPayloads[N],
      ) => Omit<ExecuteCommandOptions, "surface">);
  mutationFn?: (variables: CommandPayloads[N]) => Promise<TData>;
}

export interface CustomCommandMutationOptions<TVariables, TData = unknown>
  extends BaseCommandMutationConfig<TData, TVariables> {
  command?: undefined;
  mutationFn: (variables: TVariables) => Promise<TData>;
}

export type UseCommandMutationOptions<
  TVariables,
  TData = unknown,
  N extends CommandName = CommandName,
> =
  | TypedCommandMutationOptions<N, TData>
  | CustomCommandMutationOptions<TVariables, TData>;

export interface CommandMutationHandle<TVariables, TData> {
  /**
   * 同步互斥触发（适用于按钮 onClick）：若已有请求在途，同步拦截并返回 false，绝不发出第二次请求。
   */
  submit: (variables: TVariables) => boolean;
  /**
   * 同步互斥异步执行：若已有请求在途，同步拦截并返回 `{ executed: false }`；否则执行命令并返回 `{ executed: true, data }`。
   */
  submitAsync: (
    variables: TVariables,
  ) => Promise<{ executed: true; data: TData } | { executed: false }>;
  isPending: boolean;
  isError: boolean;
  isSuccess: boolean;
  error: unknown;
  data: TData | undefined;
  isLocked: () => boolean;
  reset: () => void;
}

/**
 * 统一写命令提交 Hook：
 * 1. 内置同步 `inFlightRef` 互斥锁，在同一事件循环内拦截并发双点，替代手写 `useFinanceWriteGuard` / `createSupplierWriteGate`；
 * 2. 命令成功后自动按领域前缀调用 `queryClient.invalidateQueries({ queryKey })` 刷新关联视图。
 */
export function useCommandMutation<
  N extends CommandName,
  TData = CommandResultMap[N],
>(
  options: TypedCommandMutationOptions<N, TData>,
): CommandMutationHandle<CommandPayloads[N], TData>;
export function useCommandMutation<TVariables, TData = unknown>(
  options: CustomCommandMutationOptions<TVariables, TData>,
): CommandMutationHandle<TVariables, TData>;
export function useCommandMutation<TVariables, TData = unknown>(
  options:
    | TypedCommandMutationOptions<CommandName, TData>
    | CustomCommandMutationOptions<TVariables, TData>,
): CommandMutationHandle<TVariables, TData> {
  const queryClient = useAppQueryClient();
  const inFlightRef = useRef(false);

  const mutation = useMutation<TData, unknown, TVariables>(
    {
      mutationFn: async (variables: TVariables) => {
        if (options.command !== undefined) {
          const payload = variables as CommandPayloads[typeof options.command];
          if (options.mutationFn) {
            return options.mutationFn(payload);
          }
          const extraOptions =
            typeof options.commandOptions === "function"
              ? options.commandOptions(payload)
              : options.commandOptions;
          return httpClient.command<typeof options.command, TData>(
            options.command,
            payload,
            {
              ...extraOptions,
              surface: options.surface ?? "platform",
            },
          );
        }
        return options.mutationFn(variables);
      },
      onSuccess: async (data, variables) => {
        const rawKeys = options.invalidateKeys;
        const resolvedKeys: ReadonlyArray<QueryKey> =
          typeof rawKeys === "function"
            ? (
                rawKeys as (
                  result: TData,
                  vars: TVariables,
                ) => ReadonlyArray<QueryKey>
              )(data, variables)
            : (rawKeys ?? []);
        if (resolvedKeys.length > 0) {
          await Promise.all(
            resolvedKeys.map((queryKey) =>
              queryClient.invalidateQueries({ queryKey }),
            ),
          );
        }
        if (options.onSuccess) {
          await (
            options.onSuccess as (
              result: TData,
              vars: TVariables,
            ) => void | Promise<void>
          )(data, variables);
        }
      },
      onError: (error, variables) => {
        if (options.onError) {
          (options.onError as (err: unknown, vars: TVariables) => void)(
            error,
            variables,
          );
        }
      },
      onSettled: (data, error, variables) => {
        if (options.onSettled) {
          (
            options.onSettled as (
              result: TData | undefined,
              err: unknown,
              vars: TVariables,
            ) => void
          )(data, error, variables);
        }
      },
    },
    queryClient,
  );

  const rawMutateAsync = mutation.mutateAsync;
  const rawReset = mutation.reset;

  const submitAsync = useCallback(
    async (
      variables: TVariables,
    ): Promise<{ executed: true; data: TData } | { executed: false }> => {
      if (inFlightRef.current) {
        return { executed: false };
      }
      inFlightRef.current = true;
      try {
        const data = await rawMutateAsync(variables);
        return { executed: true, data };
      } finally {
        inFlightRef.current = false;
      }
    },
    [rawMutateAsync],
  );

  const submit = useCallback(
    (variables: TVariables): boolean => {
      if (inFlightRef.current) {
        return false;
      }
      inFlightRef.current = true;
      void rawMutateAsync(variables)
        .catch(() => {
          // 错误已通过 onError 回调与 mutation.error 暴露，防止按钮点击处理器产生未捕获 Promise 拒绝。
        })
        .finally(() => {
          inFlightRef.current = false;
        });
      return true;
    },
    [rawMutateAsync],
  );

  const isLocked = useCallback(() => inFlightRef.current, []);

  return {
    submit,
    submitAsync,
    isPending: mutation.isPending,
    isError: mutation.isError,
    isSuccess: mutation.isSuccess,
    error: mutation.error,
    data: mutation.data,
    isLocked,
    reset: rawReset,
  };
}
