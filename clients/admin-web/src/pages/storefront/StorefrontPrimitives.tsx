import { useEffect, useState, type ReactNode } from "react";
import { Checkbox } from "@base-ui/react/checkbox";
import { Dialog } from "@base-ui/react/dialog";
import {
  Check,
  FileText,
  Layers,
  LayoutGrid,
  Monitor,
  Package,
  Shirt,
  ShoppingBag,
  Wrench,
  X,
} from "lucide-react";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import { readListingSnapshotFromCache } from "../../queries/storefrontQueries";
import {
  fallbackMediaProxyUrlOf,
  isDirectPublicMediaUrl,
  mediaUrlOf,
  storefrontApi,
} from "./storefrontApi";
import {
  extractSnapshotFirstImage,
  sellerBadgeInfo,
  splitPriceParts,
} from "./storefrontFormat";

export const SF_CONTAINER =
  "mx-auto w-full max-w-[1380px] px-4 sm:px-6 lg:pr-[88px] 2xl:max-w-[1400px] 2xl:px-6";

export const SF_BTN_BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors select-none disabled:cursor-not-allowed disabled:opacity-50";
export const SF_BTN_MD = `${SF_BTN_BASE} h-9 px-4 text-console`;
export const SF_BTN_SM = `${SF_BTN_BASE} h-7.5 px-3 text-dense`;
export const SF_BTN_LG = `${SF_BTN_BASE} h-11 px-5 text-sm`;

export const SF_BTN_PRIMARY = `${SF_BTN_MD} bg-brand-storefront text-white shadow-xs hover:bg-brand-storefront-hover`;
export const SF_BTN_PRIMARY_SM = `${SF_BTN_SM} bg-brand-storefront text-white shadow-xs hover:bg-brand-storefront-hover`;
export const SF_BTN_BUY_NOW = `${SF_BTN_LG} bg-gradient-to-r from-brand-storefront-accent to-brand-storefront text-white shadow-sm hover:from-brand-storefront hover:to-brand-storefront-deep`;
export const SF_BTN_ADD_CART = `${SF_BTN_LG} border border-brand-storefront-border bg-brand-storefront-soft text-brand-storefront hover:bg-brand-storefront-soft-hover`;
export const SF_BTN_OUTLINE = `${SF_BTN_MD} border border-line-strong bg-surface text-ink-storefront hover:border-brand-storefront hover:text-brand-storefront`;
export const SF_BTN_OUTLINE_SM = `${SF_BTN_SM} border border-line-strong bg-surface text-ink-storefront hover:border-brand-storefront hover:text-brand-storefront`;
export const SF_BTN_GHOST = `${SF_BTN_MD} border border-transparent bg-canvas-storefront text-ink-secondary hover:bg-line hover:text-ink-storefront`;
export const SF_BTN_GHOST_SM = `${SF_BTN_SM} border border-transparent bg-canvas-storefront text-ink-secondary hover:bg-line hover:text-ink-storefront`;

export const SF_INPUT_INLINE =
  "h-9 rounded-lg border border-line-strong bg-surface px-3 text-console text-ink-storefront outline-none transition-colors placeholder:text-ink-placeholder focus:border-brand-storefront focus:ring-2 focus:ring-brand-storefront/15 disabled:bg-canvas-subtle disabled:text-ink-muted";
export const SF_INPUT = `${SF_INPUT_INLINE} w-full`;
export const SF_SELECT =
  "h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-console text-ink-storefront outline-none transition-colors focus:border-brand-storefront focus:ring-2 focus:ring-brand-storefront/15 disabled:bg-canvas-subtle";
export const SF_TEXTAREA =
  "w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-console text-ink-storefront outline-none transition-colors placeholder:text-ink-placeholder focus:border-brand-storefront focus:ring-2 focus:ring-brand-storefront/15";

export const SF_ALERT_ERROR =
  "rounded-lg border border-red-200 bg-status-danger-soft px-3.5 py-2.5 text-dense font-medium text-status-danger";
export const SF_ALERT_NOTICE =
  "rounded-lg border border-brand-storefront-border bg-brand-storefront-soft px-3.5 py-2.5 text-dense text-ink-secondary";
export const SF_ALERT_SUCCESS =
  "rounded-lg border border-emerald-200 bg-status-success-soft px-3.5 py-2.5 text-dense font-medium text-status-success-ink";
export const SF_STATE_BOX =
  "flex flex-col items-center justify-center gap-2.5 rounded-xl border border-line bg-surface px-6 py-12 text-center shadow-card";
export const SF_SPINNER =
  "h-7 w-7 animate-spin rounded-full border-2 border-line border-t-brand-storefront";

export function CategoryLucideIcon({
  code,
  size = 16,
  className = "",
}: {
  code?: string | null;
  size?: number;
  className?: string;
}) {
  switch (code) {
    case "GENERAL":
      return <ShoppingBag size={size} className={className} aria-hidden="true" />;
    case "HARDWARE":
      return <Wrench size={size} className={className} aria-hidden="true" />;
    case "APPAREL":
      return <Shirt size={size} className={className} aria-hidden="true" />;
    case "OFFICE":
      return <FileText size={size} className={className} aria-hidden="true" />;
    case "PACKAGING":
      return <Package size={size} className={className} aria-hidden="true" />;
    case "EQUIPMENT":
      return <Monitor size={size} className={className} aria-hidden="true" />;
    case "DISPLAY":
      return <Layers size={size} className={className} aria-hidden="true" />;
    default:
      return <LayoutGrid size={size} className={className} aria-hidden="true" />;
  }
}

export function SellerBadge({
  sellerType,
  short = false,
}: {
  sellerType?: string | null;
  short?: boolean;
}) {
  const info = sellerBadgeInfo(sellerType);
  if (!info) return null;
  const toneClass =
    info.tone === "self"
      ? "bg-brand-storefront text-white"
      : info.tone === "factory"
        ? "border border-sky-200 bg-status-info-soft text-status-info"
        : "border border-amber-200 bg-status-warning-soft text-status-warning-ink";
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-2xs font-bold leading-none ${toneClass}`}
    >
      {short ? info.shortLabel : info.label}
    </span>
  );
}

export function PriceDisplay({
  cents,
  suffix = "",
  size = "md",
}: {
  cents: number | undefined | null;
  suffix?: string;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const { whole, fraction } = splitPriceParts(cents);
  const wholeClass =
    size === "xl"
      ? "text-2xl font-extrabold"
      : size === "lg"
        ? "text-xl font-extrabold"
        : size === "sm"
          ? "text-sm font-bold"
          : "text-lg font-extrabold";
  const fracClass =
    size === "xl" ? "text-sm font-bold" : "text-dense font-semibold";
  return (
    <span className="inline-flex max-w-full items-baseline gap-0.5 overflow-hidden font-sans whitespace-nowrap text-brand-storefront tabular-nums">
      <em className="text-dense font-bold not-italic">¥</em>
      <strong className={`${wholeClass} tracking-tight`}>{whole}</strong>
      <span className={fracClass}>.{fraction}</span>
      {suffix && (
        <small className="ml-0.5 text-caption font-normal text-ink-muted">
          {suffix}
        </small>
      )}
    </span>
  );
}

const COMPACT_THUMB_CLASS_RE = /\b(?:h|w|size)-(?:[6-9]|1[0-6])\b/;

export function IllustrationFallback({
  category,
  title,
  compact = false,
}: {
  category?: string;
  title: string;
  compact?: boolean;
}) {
  const shortLabel =
    Array.from(title.trim()).slice(0, compact ? 4 : 6).join("") || "货源";
  return (
    <div
      className={
        compact
          ? "flex h-full w-full flex-col items-center justify-center gap-0.5 overflow-hidden bg-gradient-to-br from-brand-storefront-soft via-canvas-subtle to-amber-50/70 p-1 text-center text-brand-storefront/80"
          : "flex h-full w-full flex-col items-center justify-center gap-1.5 overflow-hidden bg-gradient-to-br from-brand-storefront-soft via-canvas-subtle to-amber-50/70 p-2 text-center text-brand-storefront/80"
      }
      aria-label={title}
    >
      <CategoryLucideIcon code={category} size={compact ? 18 : 30} />
      <span
        className={
          compact
            ? "block max-w-full truncate px-0.5 text-[10px] leading-tight font-medium text-ink-muted"
            : "block max-w-full truncate px-1 text-2xs leading-tight font-medium text-ink-muted"
        }
      >
        {shortLabel}
      </span>
    </div>
  );
}

export function ProductPhoto({
  listingId,
  imageId,
  publicUrl,
  fallbackImageId,
  category,
  title,
  className = "",
  eager = false,
  fetchPriority,
}: {
  listingId: string;
  imageId?: string | null;
  publicUrl?: string | null;
  fallbackImageId?: string | null;
  category?: string;
  title: string;
  className?: string;
  eager?: boolean;
  fetchPriority?: "high" | "low" | "auto";
}) {
  const queryClient = useAppQueryClient();
  const cachedSnap = readListingSnapshotFromCache(queryClient, listingId);
  const resolvedRef = (
    publicUrl?.trim() ||
    imageId?.trim() ||
    cachedSnap?.firstImage ||
    ""
  ).trim();
  const primarySrc = resolvedRef ? mediaUrlOf(listingId, resolvedRef) : "";
  const rawFallbackId = (
    fallbackImageId?.trim() ||
    (!isDirectPublicMediaUrl(imageId) ? imageId?.trim() : "") ||
    ""
  ).trim();
  const secondarySrc =
    rawFallbackId && primarySrc !== fallbackMediaProxyUrlOf(listingId, rawFallbackId)
      ? fallbackMediaProxyUrlOf(listingId, rawFallbackId)
      : "";

  const [failedPrimary, setFailedPrimary] = useState("");
  const [failedSecondary, setFailedSecondary] = useState("");

  const activeSrc =
    primarySrc && failedPrimary !== primarySrc
      ? primarySrc
      : secondarySrc && failedSecondary !== secondarySrc
        ? secondarySrc
        : "";

  return (
    <div
      className={`relative overflow-hidden bg-canvas-subtle ${className}`}
    >
      {activeSrc ? (
        <img
          className="h-full w-full object-cover"
          src={activeSrc}
          alt={title}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={fetchPriority}
          onError={() => {
            if (activeSrc === primarySrc) setFailedPrimary(primarySrc);
            else setFailedSecondary(secondarySrc);
          }}
        />
      ) : (
        <IllustrationFallback
          category={category}
          title={title}
          compact={COMPACT_THUMB_CLASS_RE.test(className)}
        />
      )}
    </div>
  );
}

export function OrderPhoto({
  orderId,
  listingId,
  disclosureSnapshot,
  fallbackImageId,
  title,
  className = "h-14 w-14 shrink-0 rounded-lg border border-line",
}: {
  orderId: string;
  listingId: string;
  disclosureSnapshot?: string;
  fallbackImageId?: string;
  title: string;
  className?: string;
}) {
  const queryClient = useAppQueryClient();
  const snapshotImageId =
    extractSnapshotFirstImage(disclosureSnapshot) ||
    readListingSnapshotFromCache(queryClient, listingId)?.firstImage ||
    fallbackImageId?.trim() ||
    "";
  const directPublic = isDirectPublicMediaUrl(snapshotImageId);
  const useOrderMedia = Boolean(orderId && snapshotImageId && !directPublic);
  const publicSrc =
    !useOrderMedia && listingId && snapshotImageId
      ? mediaUrlOf(listingId, snapshotImageId)
      : "";
  const cachedOrderMediaUrl = useOrderMedia
    ? (storefrontApi.getCachedOrderMediaUrl?.(orderId, snapshotImageId) ?? "")
    : "";
  const [publicFailed, setPublicFailed] = useState(false);
  const [blobUrl, setBlobUrl] = useState(cachedOrderMediaUrl);
  const [blobFailed, setBlobFailed] = useState(false);

  useEffect(() => {
    setPublicFailed(false);
    setBlobFailed(false);
    setBlobUrl(cachedOrderMediaUrl);
  }, [orderId, listingId, snapshotImageId, cachedOrderMediaUrl]);

  useEffect(() => {
    if (!useOrderMedia || cachedOrderMediaUrl) {
      return;
    }
    let cancelled = false;
    storefrontApi
      .fetchOrderMediaObjectUrl(orderId, snapshotImageId)
      .then((url) => {
        if (!cancelled && url) {
          setBlobUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) setBlobFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [useOrderMedia, orderId, snapshotImageId, cachedOrderMediaUrl]);

  if (publicSrc && !publicFailed) {
    return (
      <div className={`relative overflow-hidden bg-canvas-subtle ${className}`}>
        <img
          className="h-full w-full object-cover"
          src={publicSrc}
          alt={title}
          loading="lazy"
          onError={() => setPublicFailed(true)}
        />
      </div>
    );
  }

  if (blobUrl && !blobFailed) {
    return (
      <div className={`relative overflow-hidden bg-canvas-subtle ${className}`}>
        <img
          className="h-full w-full object-cover"
          src={blobUrl}
          alt={title}
          onError={() => setBlobFailed(true)}
        />
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden bg-canvas-subtle ${className}`}>
      <IllustrationFallback
        title={title}
        compact={COMPACT_THUMB_CLASS_RE.test(className)}
      />
    </div>
  );
}

export function StorefrontCheckbox({
  checked,
  disabled = false,
  onCheckedChange,
  ariaLabel,
  className = "",
}: {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <Checkbox.Root
      checked={checked}
      disabled={disabled}
      onCheckedChange={(next) => onCheckedChange(Boolean(next))}
      aria-label={ariaLabel}
      className={`inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-storefront/30 disabled:cursor-not-allowed disabled:opacity-45 ${
        checked
          ? "border-brand-storefront bg-brand-storefront text-white"
          : "border-line-slate-strong bg-surface text-transparent hover:border-brand-storefront"
      } ${className}`}
    >
      <Checkbox.Indicator className="flex items-center justify-center">
        <Check size={12} strokeWidth={3} />
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}

export function StorefrontDialog({
  open,
  onClose,
  ariaLabel,
  title,
  closeLabel = "关闭弹窗",
  maxWidthClass = "max-w-lg",
  disableDismiss = false,
  headerSlot,
  children,
}: {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  title?: ReactNode;
  closeLabel?: string;
  maxWidthClass?: string;
  disableDismiss?: boolean;
  headerSlot?: ReactNode;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <Dialog.Root
      open={open}
      disablePointerDismissal={disableDismiss}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !disableDismiss) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px]" />
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4">
          <Dialog.Popup
            aria-label={ariaLabel}
            className={`relative my-auto flex max-h-[90vh] w-full ${maxWidthClass} flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink-storefront shadow-modal outline-none`}
          >
            {headerSlot ?? (
              <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
                <Dialog.Title className="m-0 text-base font-bold text-ink-storefront">
                  {title ?? ariaLabel}
                </Dialog.Title>
                <Dialog.Close
                  disabled={disableDismiss}
                  aria-label={closeLabel}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas-storefront hover:text-ink-storefront disabled:opacity-40"
                >
                  <X size={18} />
                </Dialog.Close>
              </div>
            )}
            {children}
          </Dialog.Popup>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function StorefrontDrawer({
  open,
  onClose,
  ariaLabel,
  disableDismiss = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  disableDismiss?: boolean;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <Dialog.Root
      open={open}
      disablePointerDismissal={disableDismiss}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !disableDismiss) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px]" />
        <Dialog.Popup
          aria-label={ariaLabel}
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col border-l border-line bg-surface text-ink-storefront shadow-modal outline-none"
        >
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
