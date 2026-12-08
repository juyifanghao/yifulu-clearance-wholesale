import { Suspense } from "react";
import { Toasts } from "../components/ui";
import { backofficeWorkspacesForUser } from "../domain/accessControl";
import type { LiveUser, ToastMessage, Workspace } from "../types";
import type { AllowedSellerType } from "./useRuntimeHealth";
import { LiveLogin, LiveOnboarding, WorkspaceLoadingFallback } from "./workspaceLazyPages";

export interface AppAuthGateProps {
  readonly mode: "login" | "onboarding";
  readonly liveUser: LiveUser | null;
  readonly pcStorefrontEnabled: boolean;
  readonly allowedSellerTypes: readonly AllowedSellerType[] | undefined;
  readonly toastMessages: ToastMessage[];
  readonly onGoStorefront?: () => void;
  readonly onLoggedIn: (user: LiveUser, registered?: boolean) => void;
  readonly onRefreshUser: (next: LiveUser) => void;
  readonly onLogout: () => void;
  readonly onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 在线后台未登录态与无后台角色入驻引导态的壳层门禁组件 */
export function AppAuthGate({
  mode,
  liveUser,
  pcStorefrontEnabled,
  allowedSellerTypes,
  toastMessages,
  onGoStorefront,
  onLoggedIn,
  onRefreshUser,
  onLogout,
  onNotify,
}: AppAuthGateProps) {
  return (
    <>
      <Suspense fallback={<WorkspaceLoadingFallback />}>
        {mode === "login" || !liveUser ? (
          <LiveLogin
            onGoStorefront={pcStorefrontEnabled ? onGoStorefront : undefined}
            onLoggedIn={onLoggedIn}
          />
        ) : (
          <LiveOnboarding
            user={liveUser}
            allowMerchantApply={
              !allowedSellerTypes ||
              allowedSellerTypes.some((t) => t !== "SELF_OPERATED")
            }
            onGoStorefront={pcStorefrontEnabled ? onGoStorefront : undefined}
            onRefreshUser={onRefreshUser}
            onLogout={onLogout}
            onNotify={onNotify}
          />
        )}
      </Suspense>
      <Toasts messages={toastMessages} />
    </>
  );
}

/** 判断在线登录用户是否需要进入入驻引导页 */
export function needsBackofficeOnboarding(user: LiveUser | null): boolean {
  return Boolean(user && backofficeWorkspacesForUser(user).length === 0);
}

export type AppAuthRedirectHandler = (next: Workspace) => void;
