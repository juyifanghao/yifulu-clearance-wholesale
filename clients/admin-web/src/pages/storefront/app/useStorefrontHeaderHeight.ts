import { useEffect, type RefObject } from "react";

/** 监听商城吸顶头部实际高度并同步至 `--sf-header-height` CSS 变量，供详情页/店铺页返回导航栏精准吸顶定位（Issue #334）。 */
export function useStorefrontHeaderHeight(headerRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const el = headerRef.current;
    if (!el) return;
    const syncHeaderHeight = () => {
      const height = Math.round(el.getBoundingClientRect?.().height ?? 0);
      const rootStyle = document?.documentElement?.style;
      if (height > 0 && rootStyle && typeof rootStyle.setProperty === "function") {
        rootStyle.setProperty("--sf-header-height", `${height}px`);
      }
    };
    syncHeaderHeight();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(syncHeaderHeight);
      ro.observe(el);
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("resize", syncHeaderHeight);
    }
    return () => {
      ro?.disconnect();
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("resize", syncHeaderHeight);
      }
      const rootStyle = document?.documentElement?.style;
      if (rootStyle && typeof rootStyle.removeProperty === "function") {
        rootStyle.removeProperty("--sf-header-height");
      }
    };
  }, [headerRef]);
}
