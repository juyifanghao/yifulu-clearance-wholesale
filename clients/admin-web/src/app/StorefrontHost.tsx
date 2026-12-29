import { Toasts } from "../components/ui/StatusBadges";
import { BRAND } from "../generated/brand";
import { StorefrontApp } from "../pages/storefront/StorefrontApp";
import type { LiveUser, ToastMessage, Workspace } from "../types";

export function StorefrontHostFallback() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas-storefront text-console text-ink-muted">
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-line border-t-brand-storefront" />
      <span>正在进入{BRAND.brandName}批发商城…</span>
    </div>
  );
}

export interface StorefrontHostProps {
  user: LiveUser | null;
  sessionChecking?: boolean;
  toastMessages: ToastMessage[];
  onUserChange: (next: LiveUser | null) => void;
  onSwitchWorkspace: (
    workspace: Workspace,
    userOverride?: LiveUser | null,
  ) => void;
  onLogout: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/**
 * PC 买家批发商城独立顶层宿主：
 * 严禁导入 antd、@ant-design/icons、ConsoleThemeProvider 或任何管理后台工作台模块，
 * 确保商城首屏 StorefrontHost / StorefrontApp 对 vendor-antd 保持 0 引用。
 */
export function StorefrontHost({
  user,
  sessionChecking = false,
  toastMessages,
  onUserChange,
  onSwitchWorkspace,
  onLogout,
  onNotify,
}: StorefrontHostProps) {
  return (
    <>
      <StorefrontApp
        user={user}
        sessionChecking={sessionChecking}
        onUserChange={onUserChange}
        onSwitchWorkspace={onSwitchWorkspace}
        onLogout={onLogout}
        onNotify={onNotify}
      />
      <Toasts messages={toastMessages} />
    </>
  );
}

export default StorefrontHost;
