import { createElement, lazy } from "react";
import { withChunkReload } from "./chunkReload";

/** 集中声明各工作台与业务页面的 React.lazy 懒加载分包入口（确保 PC 商城 #market 零加载 vendor-antd） */
export const ConsoleThemeProvider = lazy(() =>
  withChunkReload(() =>
    import("../components/theme/ConsoleThemeProvider").then((m) => ({
      default: m.ConsoleThemeProvider,
    })),
  ),
);
export const ConsoleLayout = lazy(() =>
  withChunkReload(() =>
    import("../components/console/ConsoleLayout").then((m) => ({
      default: m.ConsoleLayout,
    })),
  ),
);
export const PlatformDashboard = lazy(() =>
  withChunkReload(() =>
    import("../pages/Dashboards").then((m) => ({
      default: m.PlatformDashboard,
    })),
  ),
);
export const MerchantDashboardPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/merchant/MerchantDashboardPage").then((m) => ({
      default: m.MerchantDashboardPage,
    })),
  ),
);
export const OffersPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/merchant/OffersPage").then((m) => ({
      default: m.OffersPage,
    })),
  ),
);
export const ClearanceLotsPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/merchant/ClearanceLotsPage").then((m) => ({
      default: m.ClearanceLotsPage,
    })),
  ),
);
export const InquiriesPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/merchant/InquiriesPage").then((m) => ({
      default: m.InquiriesPage,
    })),
  ),
);
export const ShippingPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/merchant/ShippingPage").then((m) => ({
      default: m.ShippingPage,
    })),
  ),
);
export const MerchantAfterSalesPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/merchant/MerchantAfterSalesPage").then((m) => ({
      default: m.MerchantAfterSalesPage,
    })),
  ),
);
export const StoreSettingsPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/merchant/StoreSettingsPage").then((m) => ({
      default: m.StoreSettingsPage,
    })),
  ),
);
export const SuppliersPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/merchant/SuppliersPage").then((m) => ({
      default: m.SuppliersPage,
    })),
  ),
);
export const SupplierPortalPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/SupplierPortalPage").then((m) => ({
      default: m.SupplierPortalPage,
    })),
  ),
);
export const ProductPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/Products").then((m) => ({ default: m.ProductPage })),
  ),
);
export const PlatformFinancePage = lazy(() =>
  withChunkReload(() =>
    import("../pages/PlatformFinancePage").then((m) => ({
      default: m.PlatformFinancePage,
    })),
  ),
);
export const AfterSalesPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/management/AfterSalesPage").then((m) => ({
      default: m.AfterSalesPage,
    })),
  ),
);
export const InventoryPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/management/InventoryPage").then((m) => ({
      default: m.InventoryPage,
    })),
  ),
);
export const MerchantsPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/management/MerchantsPage").then((m) => ({
      default: m.MerchantsPage,
    })),
  ),
);
export const OrdersPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/management/OrdersPage").then((m) => ({
      default: m.OrdersPage,
    })),
  ),
);
export const PermissionsPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/management/PermissionsPage").then((m) => ({
      default: m.PermissionsPage,
    })),
  ),
);
export const QuotesPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/management/QuotesPage").then((m) => ({
      default: m.QuotesPage,
    })),
  ),
);
export const SettingsPage = lazy(() =>
  withChunkReload(() =>
    import("../pages/management/SettingsPage").then((m) => ({
      default: m.SettingsPage,
    })),
  ),
);
export const LiveLogin = lazy(() =>
  withChunkReload(() =>
    import("../pages/Buyer").then((m) => ({ default: m.LiveLogin })),
  ),
);
export const LiveOnboarding = lazy(() =>
  withChunkReload(() =>
    import("../pages/Buyer").then((m) => ({ default: m.LiveOnboarding })),
  ),
);

/** 工作台懒加载占位骨架（零 Antd 运行时依赖，Tailwind 原语内联样式） */
export function WorkspaceLoadingFallback() {
  return createElement(
    "div",
    {
      className:
        "live-loading flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas-console text-console text-ink-muted",
    },
    createElement("div", {
      className:
        "loading-spinner h-7 w-7 animate-spin rounded-full border-2 border-line border-t-brand-merchant",
    }),
    createElement("span", null, "加载中…"),
  );
}
