import { useEffect, useEffectEvent } from "react";
import {
  parseStorefrontHash,
  replaceStorefrontHash,
  type ParsedStorefrontRoute,
} from "./storefrontRouting";

export interface StorefrontLocationSyncHandlers {
  suppressMountResetRef: { current: boolean };
  initialRawHashRef: { current: string };
  onDismissOverlays: () => void;
  onApplyRoute: (route: ParsedStorefrontRoute) => void;
}

/**
 * Synchronizes storefront page view with `window.location.hash` on browser Back/Forward
 * (`popstate`) or manual URL hash edits (`hashchange`).
 * Dismisses transient overlays (such as CheckoutModal / CartDrawer / AuthModal) whenever
 * a storefront location transition is applied, while preserving initial deep-link restoration.
 */
export function syncStorefrontFromHash(
  currentHash: string,
  handlers: StorefrontLocationSyncHandlers,
): ParsedStorefrontRoute | null {
  if (
    handlers.suppressMountResetRef.current &&
    currentHash === "#market" &&
    handlers.initialRawHashRef.current.startsWith("#market/")
  ) {
    replaceStorefrontHash(handlers.initialRawHashRef.current);
    handlers.suppressMountResetRef.current = false;
    return null;
  }

  const parsed = parseStorefrontHash(currentHash);
  if (!parsed) return null;

  handlers.onDismissOverlays();
  handlers.onApplyRoute(parsed);
  return parsed;
}

export function useStorefrontLocationSync(
  handlers: StorefrontLocationSyncHandlers,
): void {
  const onLocationChange = useEffectEvent(() => {
    syncStorefrontFromHash(window.location.hash, handlers);
  });

  useEffect(() => {
    const listener = () => onLocationChange();
    window.addEventListener("popstate", listener);
    window.addEventListener("hashchange", listener);
    return () => {
      window.removeEventListener("popstate", listener);
      window.removeEventListener("hashchange", listener);
    };
  }, []);
}
