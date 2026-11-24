import { useEffect, useState, type ReactNode } from "react";
import {
  extractSnapshotFirstImage,
  sellerBadgeInfo,
  splitPriceParts,
} from "./storefrontFormat";
import {
  getCachedListingImage,
  mediaUrlOf,
  storefrontApi,
} from "./storefrontApi";

export type SfIconName =
  | "all"
  | "general"
  | "hardware"
  | "apparel"
  | "office"
  | "packaging"
  | "equipment"
  | "display"
  | "search"
  | "cart"
  | "shop"
  | "location"
  | "shield"
  | "truck"
  | "spark"
  | "tag"
  | "check"
  | "close"
  | "copy"
  | "invoice"
  | "phone"
  | "clock"
  | "user"
  | "arrowRight"
  | "arrowUp"
  | "chevronLeft"
  | "trash"
  | "refresh"
  | "gavel"
  | "calendar"
  | "wechat"
  | "eye"
  | "eyeOff"
  | "upload"
  | "plus"
  | "history";

const ICON_PATHS: Record<SfIconName, ReactNode> = {
  all: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.6" />
      <rect x="14" y="3" width="7" height="7" rx="1.6" />
      <rect x="3" y="14" width="7" height="7" rx="1.6" />
      <rect x="14" y="14" width="7" height="7" rx="1.6" />
    </>
  ),
  general: (
    <>
      <path d="M4 9h16l-1.5 10.5a2 2 0 0 1-2 1.5h-9a2 2 0 0 1-2-1.5L4 9Z" />
      <path d="M8 9V6.5a4 4 0 0 1 8 0V9" />
      <path d="M9.5 13.5h5" />
    </>
  ),
  hardware: (
    <>
      <path d="M14.7 6.3a4.5 4.5 0 0 0-5.9 5.9L4 17l3 3 4.8-4.8a4.5 4.5 0 0 0 5.9-5.9l-2.6 2.6-2-2 2.6-2.6Z" />
    </>
  ),
  apparel: (
    <>
      <path d="m9 4 3 2 3-2 5 3.5-2.2 3.5L16 9.8V20H8V9.8L6.2 11 4 7.5 9 4Z" />
    </>
  ),
  office: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M8.5 8h7M8.5 12h7M8.5 16h4.5" />
    </>
  ),
  packaging: (
    <>
      <path d="m12 2.8 8.2 4.6v9.2L12 12 3.8 7.4V7.4L12 2.8Z" />
      <path d="m3.8 7.4 8.2 4.6 8.2-4.6M12 12v9.2M3.8 7.4v9.2l8.2 4.6 8.2-4.6V7.4" />
    </>
  ),
  equipment: (
    <>
      <rect x="3" y="5" width="18" height="13" rx="2" />
      <path d="M3 11h18M7 18v3M17 18v3M8 8h2M13 8h3" />
    </>
  ),
  display: (
    <>
      <path d="M5 3v18M19 3v18M5 7h14M5 12.5h14M5 18h14" />
      <rect x="7.5" y="4.5" width="3.5" height="2.5" rx="0.4" />
      <rect x="13" y="9.8" width="3.5" height="2.7" rx="0.4" />
    </>
  ),
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 4.8 4.8" />
    </>
  ),
  cart: (
    <>
      <path d="M3 4h2.2l2.1 10.5h9.8l2.6-7.5H6.2" />
      <circle cx="9.2" cy="19" r="1.6" />
      <circle cx="16.8" cy="19" r="1.6" />
    </>
  ),
  shop: (
    <>
      <path d="M4 10h16v10H4z" />
      <path d="m3 10 2-6h14l2 6M9 20v-6h6v6" />
    </>
  ),
  location: (
    <>
      <path d="M12 21s7-5.6 7-11.2A7 7 0 0 0 5 9.8C5 15.4 12 21 12 21Z" />
      <circle cx="12" cy="9.8" r="2.5" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 19.5 6v5.8c0 4.8-3.2 7.9-7.5 9.2-4.3-1.3-7.5-4.4-7.5-9.2V6L12 3Z" />
      <path d="m8.8 12 2.2 2.2 4.5-4.6" />
    </>
  ),
  truck: (
    <>
      <path d="M2.5 6h11.5v10H2.5zM14 9.5h4.2l3.3 3.3V16H14z" />
      <circle cx="7" cy="18" r="2" />
      <circle cx="18" cy="18" r="2" />
    </>
  ),
  spark: (
    <>
      <path d="m13 2-8 11h6l-1 9 9-12h-6l0-8Z" />
    </>
  ),
  tag: (
    <>
      <path d="M20.4 13.4 13.4 20.4a2 2 0 0 1-2.8 0L3.5 13.3V4h9.3l7.6 7.6a2 2 0 0 1 0 2.8Z" />
      <circle cx="8" cy="8.2" r="1.4" />
    </>
  ),
  check: <path d="m5 12.5 4.2 4.2L19 7" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  invoice: (
    <>
      <path d="M5 3h14v18l-2.5-1.8L14 21l-2-1.8L10 21l-2.5-1.8L5 21V3Z" />
      <path d="M8.5 8h7M8.5 12h7M8.5 15.5h4" />
    </>
  ),
  phone: (
    <path d="M6.6 3.8h3l1.4 3.8-2 1.6a12.5 12.5 0 0 0 5.6 5.6l1.6-2 3.8 1.4v3a2 2 0 0 1-2.2 2A16 16 0 0 1 4.6 6a2 2 0 0 1 2-2.2Z" />
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5l3.2 2" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.5 20.2c.6-3.8 3.2-5.7 7.5-5.7s6.9 1.9 7.5 5.7" />
    </>
  ),
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" />,
  chevronLeft: <path d="m15 18-6-6 6-6" />,
  trash: (
    <>
      <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5L17.5 7" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0 2 5.3M20 4v7h-7" />
    </>
  ),
  gavel: (
    <>
      <path d="m14 4 6 6M9 9l6 6M5 19l6-6M3 21h8" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M8 3v4M16 3v4M3.5 9.8h17" />
    </>
  ),
  wechat: (
    <>
      <path d="M9.5 4.5C5.6 4.5 2.5 7.1 2.5 10.3c0 1.8 1 3.4 2.6 4.5L4.5 17l2.5-1.3c.8.2 1.6.3 2.5.3 3.9 0 7-2.6 7-5.7s-3.1-5.8-7-5.8Z" />
      <path d="M15.8 10.8c3.2 0 5.7 2.1 5.7 4.7 0 1.5-.8 2.8-2.2 3.7l.5 1.8-2.1-1.1c-.6.2-1.2.3-1.9.3-3.2 0-5.7-2.1-5.7-4.7s2.5-4.7 5.7-4.7Z" />
    </>
  ),
  eye: (
    <>
      <path d="M2.2 12s3.6-6.5 9.8-6.5 9.8 6.5 9.8 6.5-3.6 6.5-9.8 6.5S2.2 12 2.2 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.7A9.8 9.8 0 0 1 12 5.5c6.2 0 9.8 6.5 9.8 6.5a17.2 17.2 0 0 1-3.4 4.2M6.4 8.2A17.6 17.6 0 0 0 2.2 12s3.6 6.5 9.8 6.5c1.5 0 2.9-.4 4.1-1" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4M7.5 8.5 12 4l4.5 4.5" />
      <path d="M4 16.5v2a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-2" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7.5v4.8l3.2 1.9" />
    </>
  ),
};

export function categoryIconName(code: string | undefined | null): SfIconName {
  switch (code) {
    case "GENERAL":
      return "general";
    case "HARDWARE":
      return "hardware";
    case "APPAREL":
      return "apparel";
    case "OFFICE":
      return "office";
    case "PACKAGING":
      return "packaging";
    case "EQUIPMENT":
      return "equipment";
    case "DISPLAY":
      return "display";
    default:
      return "all";
  }
}

export function SfIcon({
  name,
  size = 18,
  className = "",
}: {
  name: SfIconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className ? `sf-icon ${className}` : "sf-icon"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[name] ?? ICON_PATHS.all}
    </svg>
  );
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
  return (
    <span className={`sf-seller-badge sf-seller-${info.tone}`}>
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
  return (
    <span className={`sf-price sf-price-${size}`}>
      <em className="sf-price-currency">¥</em>
      <strong className="sf-price-whole">{whole}</strong>
      <span className="sf-price-fraction">.{fraction}</span>
      {suffix && <small className="sf-price-suffix">{suffix}</small>}
    </span>
  );
}

function IllustrationFallback({
  category,
  title,
}: {
  category?: string;
  title: string;
}) {
  const iconName = categoryIconName(category);
  const toneClass = category
    ? `sf-illus-${category.toLowerCase()}`
    : "sf-illus-general";
  return (
    <div className={`sf-photo-fallback ${toneClass}`} aria-label={title}>
      <SfIcon name={iconName} size={36} />
      <span>{title.slice(0, 6)}</span>
    </div>
  );
}

export function ProductPhoto({
  listingId,
  imageId,
  category,
  title,
  className = "",
  eager = false,
}: {
  listingId: string;
  imageId?: string | null;
  category?: string;
  title: string;
  className?: string;
  eager?: boolean;
}) {
  const resolvedId = imageId || getCachedListingImage(listingId);
  const [failedSrc, setFailedSrc] = useState("");
  const src = resolvedId ? mediaUrlOf(listingId, resolvedId) : "";

  if (!src || failedSrc === src) {
    return (
      <div className={`sf-photo-box ${className}`}>
        <IllustrationFallback category={category} title={title} />
      </div>
    );
  }

  return (
    <div className={`sf-photo-box ${className}`}>
      <img
        className="sf-photo-img"
        src={src}
        alt={title}
        loading={eager ? "eager" : "lazy"}
        onError={() => setFailedSrc(src)}
      />
    </div>
  );
}

export function OrderPhoto({
  orderId,
  listingId,
  disclosureSnapshot,
  title,
}: {
  orderId: string;
  listingId: string;
  disclosureSnapshot?: string;
  title: string;
}) {
  const snapshotImageId =
    extractSnapshotFirstImage(disclosureSnapshot) ||
    getCachedListingImage(listingId);
  const publicSrc =
    listingId && snapshotImageId ? mediaUrlOf(listingId, snapshotImageId) : "";
  const [publicFailed, setPublicFailed] = useState(false);
  const [blobUrl, setBlobUrl] = useState("");
  const [blobFailed, setBlobFailed] = useState(false);

  useEffect(() => {
    setPublicFailed(false);
    setBlobFailed(false);
    setBlobUrl("");
  }, [orderId, listingId, snapshotImageId]);

  useEffect(() => {
    if (!publicFailed || !orderId || !snapshotImageId) return;
    let cancelled = false;
    let created = "";
    storefrontApi
      .fetchOrderMediaObjectUrl(orderId, snapshotImageId)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        created = url;
        setBlobUrl(url);
      })
      .catch(() => {
        if (!cancelled) setBlobFailed(true);
      });
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [publicFailed, orderId, snapshotImageId]);

  if (publicSrc && !publicFailed) {
    return (
      <div className="sf-photo-box sf-order-thumb">
        <img
          className="sf-photo-img"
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
      <div className="sf-photo-box sf-order-thumb">
        <img
          className="sf-photo-img"
          src={blobUrl}
          alt={title}
          onError={() => setBlobFailed(true)}
        />
      </div>
    );
  }

  return (
    <div className="sf-photo-box sf-order-thumb">
      <IllustrationFallback title={title} />
    </div>
  );
}
