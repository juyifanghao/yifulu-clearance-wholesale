import { useMemo, type ReactNode } from "react";
import { App as AntdApp, ConfigProvider, type ThemeConfig } from "antd";
import zhCN from "antd/locale/zh_CN";

export type ConsoleThemeSurface = "platform" | "merchant" | "supplier";

export type ConsoleThemeTokens = NonNullable<ThemeConfig["token"]>;

const BASE_CONSOLE_THEME_TOKEN: ConsoleThemeTokens = Object.freeze({
  fontFamily:
    'Inter, "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
  fontSize: 13,
  fontSizeSM: 12,
  fontSizeLG: 15,
  fontSizeHeading1: 26,
  colorText: "#0f172a",
  colorTextSecondary: "#475569",
  colorTextTertiary: "#64748b",
  colorTextQuaternary: "#94a3b8",
  colorBgContainer: "#ffffff",
  colorBgElevated: "#ffffff",
  colorBorder: "#e5e7eb",
  colorBorderSecondary: "#f1f5f9",
  colorSuccess: "#16a34a",
  colorSuccessBg: "#ecfdf5",
  colorError: "#dc2626",
  colorErrorBg: "#fef2f2",
  borderRadius: 8,
  borderRadiusSM: 6,
  borderRadiusLG: 12,
});

/**
 * 平台运营治理与财务后台主题令牌（保留飞书蓝 #2563eb 视觉识别资产）
 */
export const PLATFORM_THEME_TOKEN: ConsoleThemeTokens = Object.freeze({
  ...BASE_CONSOLE_THEME_TOKEN,
  colorPrimary: "#2563eb",
  colorPrimaryHover: "#3b82f6",
  colorPrimaryActive: "#1d4ed8",
  colorPrimaryBg: "#eff6ff",
  colorPrimaryBorder: "#dbeafe",
  colorInfo: "#2563eb",
  colorInfoBg: "#eff6ff",
  colorLink: "#2563eb",
  colorLinkHover: "#3b82f6",
  colorLinkActive: "#1d4ed8",
  colorWarning: "#ea580c",
  colorWarningBg: "#fff7ed",
  colorBgLayout: "#f8fafc",
});

/**
 * 商家工作台与代发供应商门户主题令牌（保留千牛橙 #ff5000 视觉识别资产）
 */
export const MERCHANT_THEME_TOKEN: ConsoleThemeTokens = Object.freeze({
  ...BASE_CONSOLE_THEME_TOKEN,
  colorPrimary: "#ff5000",
  colorPrimaryHover: "#e64500",
  colorPrimaryActive: "#e04600",
  colorPrimaryBg: "#fff4ed",
  colorPrimaryBorder: "#ffc2a3",
  colorInfo: "#2563eb",
  colorInfoBg: "#eff6ff",
  colorLink: "#ff5000",
  colorLinkHover: "#e64500",
  colorLinkActive: "#e04600",
  colorWarning: "#d97706",
  colorWarningBg: "#fffbeb",
  colorBgLayout: "#f6f8fb",
});

export function resolveConsoleThemeToken(
  surface: ConsoleThemeSurface,
): ConsoleThemeTokens {
  return surface === "platform" ? PLATFORM_THEME_TOKEN : MERCHANT_THEME_TOKEN;
}

export interface ConsoleThemeProviderProps {
  surface: ConsoleThemeSurface;
  children: ReactNode;
  /**
   * 桥接期默认使用 `false`（Fragment 挂载），避免在未迁移的存量 `.app-root` 容器内额外包裹 `.ant-app` div。
   */
  appComponent?: "div" | false;
}

export function ConsoleThemeProvider({
  surface,
  children,
  appComponent = false,
}: ConsoleThemeProviderProps) {
  const themeConfig = useMemo<ThemeConfig>(() => {
    const cssVarKey =
      surface === "platform" ? "yifulu-platform" : "yifulu-merchant";
    return {
      // Ant Design v6 默认启用 CSS Variables，cssVar 配置项接收 { prefix, key } 实现多主题作用域隔离。
      cssVar: {
        prefix: "ant",
        key: cssVarKey,
      },
      token: resolveConsoleThemeToken(surface),
    };
  }, [surface]);

  return (
    <ConfigProvider locale={zhCN} theme={themeConfig}>
      <AntdApp component={appComponent}>{children}</AntdApp>
    </ConfigProvider>
  );
}
