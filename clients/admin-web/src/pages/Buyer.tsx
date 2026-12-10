import { Suspense, lazy } from "react";
import type { LiveUser, Product, ToastMessage, Workspace } from "../types";

/**
 * 零 Ant Design 静态依赖桥接壳：
 * 确保 PC 采购商城 `StorefrontApp` chunk 及其 `__vite__mapDeps` 静态预加载清单对 `vendor-antd` 保持 0 引用，
 * 仅在用户主动打开登录/开店弹窗或进入后台引导页时按需加载 Ant Design v6 视图。
 */
const StorefrontAuthModalView = lazy(() =>
  import("./buyer/BuyerAntdViews").then((m) => ({
    default: m.StorefrontAuthModalView,
  })),
);
const StorefrontOpenShopModalView = lazy(() =>
  import("./buyer/BuyerAntdViews").then((m) => ({
    default: m.StorefrontOpenShopModalView,
  })),
);
const LiveLoginView = lazy(() =>
  import("./buyer/BuyerAntdViews").then((m) => ({
    default: m.LiveLoginView,
  })),
);
const LiveOnboardingView = lazy(() =>
  import("./buyer/BuyerAntdViews").then((m) => ({
    default: m.LiveOnboardingView,
  })),
);
const BuyerAppView = lazy(() =>
  import("./buyer/BuyerAntdViews").then((m) => ({
    default: m.BuyerAppView,
  })),
);

export function StorefrontAuthModal(props: {
  open: boolean;
  initialMode?: "login" | "register";
  promptText?: string;
  onClose: () => void;
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
}) {
  if (!props.open) return null;
  return (
    <Suspense fallback={null}>
      <StorefrontAuthModalView {...props} />
    </Suspense>
  );
}

export function StorefrontOpenShopModal(props: {
  open: boolean;
  user?: LiveUser | null;
  onClose: () => void;
  onApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  if (!props.open) return null;
  return (
    <Suspense fallback={null}>
      <StorefrontOpenShopModalView {...props} />
    </Suspense>
  );
}

export function LiveLogin(props: {
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
  onGoStorefront?: () => void;
}) {
  return (
    <Suspense fallback={null}>
      <LiveLoginView {...props} />
    </Suspense>
  );
}

export function LiveOnboarding(props: {
  user: LiveUser;
  allowMerchantApply?: boolean;
  onRefreshUser: (next: LiveUser) => void;
  onLogout: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onGoStorefront?: () => void;
}) {
  return (
    <Suspense fallback={null}>
      <LiveOnboardingView {...props} />
    </Suspense>
  );
}

export function BuyerApp(props: {
  products: Product[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  return (
    <Suspense fallback={null}>
      <BuyerAppView {...props} />
    </Suspense>
  );
}
