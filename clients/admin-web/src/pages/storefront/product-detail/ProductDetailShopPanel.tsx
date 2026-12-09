import { useState } from "react";
import type { CatalogDetail, PickupPointItem } from "../storefrontTypes";
import * as storefrontApiMod from "../storefrontApi";
import { SellerBadge, SfIcon } from "../StorefrontIcons";

interface ProductDetailShopPanelProps {
  detail: Pick<
    CatalogDetail,
    "merchantId" | "merchantName" | "sellerType" | "scene"
  > & { logoRef?: string };
  shopLogoRef?: string;
  isClearance?: boolean;
  pickupStores: PickupPointItem[];
  onOpenShop: (merchantId: string) => void;
}

export function ProductDetailShopPanel({
  detail,
  shopLogoRef,
  isClearance,
  pickupStores,
  onOpenShop,
}: ProductDetailShopPanelProps) {
  const [failedLogoKey, setFailedLogoKey] = useState("");
  const clearanceMode = isClearance ?? detail.scene === "CLEARANCE";
  const resolvedLogoRef = (shopLogoRef || detail.logoRef || "").trim();
  const currentLogoKey = resolvedLogoRef
    ? `${detail.merchantId}::${resolvedLogoRef}`
    : "";
  const logoFailed = Boolean(currentLogoKey && failedLogoKey === currentLogoKey);
  const logoSrc =
    typeof storefrontApiMod.shopLogoUrl === "function"
      ? storefrontApiMod.shopLogoUrl(detail.merchantId)
      : `/api/shops/${encodeURIComponent(detail.merchantId)}/logo`;

  return (
    <aside className="sf-detail-shop-panel">
      <div className="sf-shop-card-head">
        <div className="sf-shop-avatar">
          {resolvedLogoRef && !logoFailed ? (
            <img
              src={logoSrc}
              alt={detail.merchantName}
              className="sf-shop-logo-img"
              onError={() => setFailedLogoKey(currentLogoKey)}
            />
          ) : (
            detail.merchantName.slice(0, 1)
          )}
        </div>
        <div>
          <SellerBadge sellerType={detail.sellerType} />
          <h3>{detail.merchantName}</h3>
        </div>
      </div>

      <button
        type="button"
        className="sf-btn sf-btn-outline sf-btn-block"
        onClick={() => onOpenShop(detail.merchantId)}
      >
        <SfIcon name="shop" size={16} />
        进入店铺主页
      </button>

      {pickupStores.length > 0 && (
        <div className="sf-shop-stores-box">
          <div className="sf-shop-stores-title">
            <SfIcon name="location" size={15} />
            <b>自提门店（{pickupStores.length} 家）</b>
          </div>
          <ul className="sf-shop-stores-list">
            {pickupStores.map((pt) => (
              <li key={pt.id}>
                <strong>{pt.name}</strong>
                <p>{pt.address}</p>
                <small>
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

      <div className="sf-shop-guarantees">
        <div>
          <SfIcon name="shield" size={14} />
          <span>实名认证企业</span>
        </div>
        <div>
          <SfIcon name="check" size={14} />
          <span>
            {clearanceMode ? "实拍验货 · 资质核验" : "阶梯批价 · 下单锁库"}
          </span>
        </div>
      </div>
    </aside>
  );
}
