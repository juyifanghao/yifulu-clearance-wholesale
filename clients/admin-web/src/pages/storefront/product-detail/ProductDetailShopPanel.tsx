import { useState } from "react";
import { Check, FileText, MapPin, Phone, ShieldCheck, Store } from "lucide-react";
import type { MerchantTaxPolicyDTO } from "../../../generated/contracts";
import { useStorefrontShopQuery } from "../../../queries/storefrontQueries";
import { SF_BTN_OUTLINE, SellerBadge } from "../StorefrontPrimitives";
import * as storefrontApiMod from "../storefrontApi";
import { formatTaxPolicyDisclosure } from "../storefrontFormat";
import type { CatalogDetail, PickupPointItem } from "../storefrontTypes";

interface ProductDetailShopPanelProps {
  detail: Pick<
    CatalogDetail,
    "merchantId" | "merchantName" | "sellerType" | "scene"
  > & { logoRef?: string };
  shopLogoRef?: string;
  taxPolicy?: MerchantTaxPolicyDTO | null;
  isClearance?: boolean;
  pickupStores: PickupPointItem[];
  onOpenShop: (merchantId: string) => void;
}

export function ProductDetailShopPanel({
  detail,
  shopLogoRef,
  taxPolicy,
  isClearance,
  pickupStores,
  onOpenShop,
}: ProductDetailShopPanelProps) {
  const [failedLogoKey, setFailedLogoKey] = useState("");
  const shopQuery = useStorefrontShopQuery(
    detail.merchantId,
    Boolean(detail.merchantId),
  );
  const servicePhone = (shopQuery.data?.servicePhone ?? "").trim();
  const clearanceMode = isClearance ?? detail.scene === "CLEARANCE";
  const taxDisclosure = formatTaxPolicyDisclosure(taxPolicy, detail.sellerType);
  const resolvedLogoRef = (shopLogoRef || detail.logoRef || "").trim();
  const currentLogoKey = resolvedLogoRef
    ? `${detail.merchantId}::${resolvedLogoRef}`
    : "";
  const logoFailed = Boolean(
    currentLogoKey && failedLogoKey === currentLogoKey,
  );
  const logoSrc =
    typeof storefrontApiMod.shopLogoUrl === "function"
      ? storefrontApiMod.shopLogoUrl(detail.merchantId, resolvedLogoRef)
      : `/api/shops/${encodeURIComponent(detail.merchantId)}/logo`;

  return (
    <aside className="flex flex-col justify-between gap-4 rounded-xl border border-line bg-canvas-subtle/65 p-4">
      <div className="space-y-3.5">
        <div className="flex items-center gap-3">
          <div className="inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-brand-storefront-soft text-base font-extrabold text-brand-storefront">
            {resolvedLogoRef && !logoFailed ? (
              <img
                src={logoSrc}
                alt={detail.merchantName}
                className="h-full w-full object-cover"
                onError={() => setFailedLogoKey(currentLogoKey)}
              />
            ) : (
              detail.merchantName.slice(0, 1)
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <SellerBadge sellerType={detail.sellerType} />
            <h3 className="truncate text-console font-bold text-ink-storefront">
              {detail.merchantName}
            </h3>
          </div>
        </div>

        <button
          type="button"
          className={`${SF_BTN_OUTLINE} w-full`}
          onClick={() => onOpenShop(detail.merchantId)}
        >
          <Store size={15} />
          进入店铺主页
        </button>

        {servicePhone && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-caption">
            <span className="inline-flex items-center gap-1.5 text-ink-muted">
              <Phone size={13} className="shrink-0 text-brand-storefront" />
              <span>客服热线</span>
            </span>
            <strong className="font-semibold text-ink-storefront">
              {servicePhone}
            </strong>
          </div>
        )}

        {taxDisclosure && (
          <div
            className="space-y-1.5 rounded-lg border border-line bg-surface p-3"
            data-testid="product-detail-tax-policy-disclosure"
          >
            <div className="flex items-center gap-1.5 text-dense font-bold text-ink-storefront">
              <FileText
                size={14}
                className={
                  taxDisclosure.supportsOnlineInvoicing
                    ? "shrink-0 text-status-success-emerald"
                    : "shrink-0 text-ink-muted"
                }
              />
              <b>税票与开票政策</b>
            </div>
            <div>
              <span
                className={`inline-block rounded px-2 py-0.5 text-caption font-semibold ${
                  taxDisclosure.supportsOnlineInvoicing
                    ? "bg-status-success-soft text-status-success-ink"
                    : "bg-canvas-muted text-ink-secondary"
                }`}
              >
                {taxDisclosure.badgeText}
              </span>
            </div>
            <p className="text-caption leading-relaxed text-ink-secondary">
              {taxDisclosure.summaryText}
            </p>
          </div>
        )}

        {pickupStores.length > 0 && (
          <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
            <div className="flex items-center gap-1.5 text-dense font-bold text-ink-storefront">
              <MapPin size={14} className="text-status-success-emerald" />
              <b>自提门店（{pickupStores.length} 家）</b>
            </div>
            <ul className="space-y-2 text-caption">
              {pickupStores.map((pt) => (
                <li
                  key={pt.id}
                  className="border-t border-line/60 pt-1.5 first:border-t-0 first:pt-0"
                >
                  <strong className="block font-semibold text-ink-storefront">
                    {pt.name}
                  </strong>
                  <p className="text-ink-secondary">{pt.address}</p>
                  <small className="text-2xs text-ink-muted">
                    {pt.businessHours
                      ? `营业 ${pt.businessHours}`
                      : "支持预约自提"}
                    {pt.contactPhone ? ` · ${pt.contactPhone}` : ""}
                  </small>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="space-y-1.5 border-t border-line pt-3 text-caption text-ink-muted">
        <div className="flex items-center gap-1.5">
          <ShieldCheck size={13} className="shrink-0 text-brand-storefront" />
          <span>实名认证企业</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Check size={13} className="shrink-0 text-brand-storefront" />
          <span>
            {clearanceMode ? "实拍验货 · 资质核验" : "阶梯批价 · 下单锁库"}
          </span>
        </div>
      </div>
    </aside>
  );
}
