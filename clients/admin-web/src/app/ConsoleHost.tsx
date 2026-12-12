import { Suspense, lazy, useEffect, useMemo } from "react";
import { Route, Routes } from "react-router-dom";
import { Toasts } from "../components/ui";
import {
  backofficeWorkspacesForUser,
  resolveAccessContext,
} from "../domain/accessControl";
import type {
  LiveUser,
  MarketScene,
  PlatformSection,
  ToastMessage,
  Workspace,
} from "../types";
import { AppAuthGate, needsBackofficeOnboarding } from "./AppAuthGate";
import { resolveBackofficeFallbackWorkspace } from "./AppWorkspaceHelpers";
import type { AllowedSellerType } from "./useRuntimeHealth";
import {
  ConsoleThemeProvider,
  SupplierPortalPage,
  WorkspaceLoadingFallback,
} from "./workspaceLazyPages";

const PlatformWorkspaceContent = lazy(() =>
  import("./PlatformWorkspaceContent").then((m) => ({
    default: m.PlatformWorkspaceContent,
  })),
);

const MerchantWorkspaceContent = lazy(() =>
  import("./MerchantWorkspaceContent").then((m) => ({
    default: m.MerchantWorkspaceContent,
  })),
);

export interface ConsoleHostProps {
  workspace: Exclude<Workspace, "buyer">;
  section: PlatformSection;
  liveUser: LiveUser | null;
  currentMerchant: LiveUser["merchants"][number] | undefined;
  sessionChecking: boolean;
  pcStorefrontEnabled: boolean;
  allowedSellerTypes: readonly AllowedSellerType[] | undefined;
  enabledScenes?: readonly MarketScene[];
  availableWorkspaces: Workspace[];
  toastMessages: ToastMessage[];
  onGoStorefront: () => void;
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
  onRefreshOnboardingUser: (next: LiveUser) => void;
  onSelectMerchant: (merchantId: string) => void;
  onMerchantResubmitted: (updatedUser: LiveUser) => void;
  onWorkspaceChange: (
    next: Workspace,
    userOverride?: LiveUser | null,
  ) => void;
  onSectionChange: (nextSection: PlatformSection) => void;
  onLogout: () => Promise<unknown>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * 平台治理、商家中心与代发供应商后台独立顶层宿主：
 * 仅在访问 #platform/*、#merchant/*、#supplier/* 或后台登录引导态时懒加载挂载 ConsoleThemeProvider 与 Ant Design v6。
 */
export function ConsoleHost({
  workspace,
  section,
  liveUser,
  currentMerchant,
  sessionChecking,
  pcStorefrontEnabled,
  allowedSellerTypes,
  enabledScenes,
  availableWorkspaces,
  toastMessages,
  onGoStorefront,
  onLoggedIn,
  onRefreshOnboardingUser,
  onSelectMerchant,
  onMerchantResubmitted,
  onWorkspaceChange,
  onSectionChange,
  onLogout,
  onNotify,
}: ConsoleHostProps) {
  const access = useMemo(
    () =>
      resolveAccessContext({
        sessionChecking,
        workspace,
        liveUser,
        currentMerchant,
      }),
    [sessionChecking, workspace, liveUser, currentMerchant],
  );

  const allowedBackoffice = useMemo(
    () => backofficeWorkspacesForUser(liveUser),
    [liveUser],
  );
  const workspaceAuthorized = Boolean(
    liveUser &&
      availableWorkspaces.includes(workspace) &&
      allowedBackoffice.includes(workspace),
  );
  const fallbackWorkspace = liveUser
    ? resolveBackofficeFallbackWorkspace(liveUser)
    : null;

  useEffect(() => {
    if (
      !sessionChecking &&
      liveUser &&
      !needsBackofficeOnboarding(liveUser) &&
      !workspaceAuthorized &&
      fallbackWorkspace &&
      fallbackWorkspace !== workspace
    ) {
      onWorkspaceChange(fallbackWorkspace);
    }
  }, [
    sessionChecking,
    liveUser,
    workspaceAuthorized,
    fallbackWorkspace,
    workspace,
    onWorkspaceChange,
  ]);

  if (sessionChecking) {
    return <WorkspaceLoadingFallback />;
  }

  if (!liveUser || needsBackofficeOnboarding(liveUser)) {
    return (
      <AppAuthGate
        mode={liveUser ? "onboarding" : "login"}
        liveUser={liveUser}
        pcStorefrontEnabled={pcStorefrontEnabled}
        allowedSellerTypes={allowedSellerTypes}
        toastMessages={toastMessages}
        onGoStorefront={onGoStorefront}
        onLoggedIn={onLoggedIn}
        onRefreshUser={onRefreshOnboardingUser}
        onLogout={() => void onLogout()}
        onNotify={onNotify}
      />
    );
  }

  if (!workspaceAuthorized) {
    return <WorkspaceLoadingFallback />;
  }

  const workspaceScopeKey = `${liveUser.id}:${workspace}:${
    workspace === "merchant" ? (currentMerchant?.id ?? "none") : "global"
  }`;
  const liveLogout = () => void onLogout();
  const consoleThemeSurface =
    workspace === "platform"
      ? "platform"
      : workspace === "supplier"
        ? "supplier"
        : "merchant";

  return (
    <>
      <div className="app-root" key={workspaceScopeKey}>
        <Suspense fallback={<WorkspaceLoadingFallback />}>
          <ConsoleThemeProvider surface={consoleThemeSurface}>
            <Routes>
              <Route
                path="/supplier/*"
                element={
                  <SupplierPortalPage
                    key={workspaceScopeKey}
                    liveUser={liveUser}
                    availableWorkspaces={availableWorkspaces}
                    onWorkspaceChange={onWorkspaceChange}
                    onLogout={liveLogout}
                    onNotify={onNotify}
                  />
                }
              />
              <Route
                path="/platform/*"
                element={
                  <PlatformWorkspaceContent
                    workspaceScopeKey={workspaceScopeKey}
                    section={section}
                    access={access}
                    enabledScenes={enabledScenes}
                    liveUser={liveUser}
                    availableWorkspaces={availableWorkspaces}
                    onWorkspaceChange={onWorkspaceChange}
                    onSectionChange={onSectionChange}
                    onLogout={liveLogout}
                    onNotify={onNotify}
                  />
                }
              />
              <Route
                path="/merchant/*"
                element={
                  <MerchantWorkspaceContent
                    workspaceScopeKey={workspaceScopeKey}
                    section={section}
                    access={access}
                    allowedSellerTypes={allowedSellerTypes}
                    enabledScenes={enabledScenes}
                    liveUser={liveUser}
                    currentMerchant={currentMerchant}
                    availableWorkspaces={availableWorkspaces}
                    onSelectMerchant={onSelectMerchant}
                    onMerchantResubmitted={onMerchantResubmitted}
                    onWorkspaceChange={onWorkspaceChange}
                    onSectionChange={onSectionChange}
                    onLogout={liveLogout}
                    onNotify={onNotify}
                  />
                }
              />
              <Route path="*" element={<WorkspaceLoadingFallback />} />
            </Routes>
          </ConsoleThemeProvider>
        </Suspense>
      </div>
      <Toasts messages={toastMessages} />
    </>
  );
}

export default ConsoleHost;
