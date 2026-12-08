import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import type { Product } from "../../../types";
import type { MerchantWholesaleDetail } from "../api/merchantWholesaleApi";
import { price, priceRange } from "../shared";
import { productTone, resolveOfferDisplayReason } from "./offerHelpers";
import { resolveOfferStatusLabel } from "./offersCatalogModel";

export interface OfferTableRowProps {
  product: Product;
  detail?: MerchantWholesaleDetail;
  dropship: boolean;
  showStock: boolean;
  canReadInventory: boolean;
  supplierName: string;
  categoryLabel: string;
  selected: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canAdjustStock: boolean;
  isMerchantActive: boolean;
  resubmitting: boolean;
  onToggleSelect: (id: string) => void;
  onOpenEditor: (product: Product) => void;
  onOpenStockAdjust: (product: Product) => void;
  onOpenCloneVariant: (product: Product) => void;
  onSuspend: (product: Product) => void;
  onResubmit: (product: Product) => void;
}

/** 单条批发商品列表行，展示主图、货源标签、阶梯价、起批、库存、状态与行内操作。 */
export function OfferTableRow({
  product,
  detail,
  dropship,
  showStock,
  canReadInventory,
  supplierName,
  categoryLabel,
  selected,
  canCreate,
  canEdit,
  canAdjustStock,
  isMerchantActive,
  resubmitting,
  onToggleSelect,
  onOpenEditor,
  onOpenStockAdjust,
  onOpenCloneVariant,
  onSuspend,
  onResubmit,
}: OfferTableRowProps) {
  const displayReason = resolveOfferDisplayReason(product);

  return (
    <div className="supplier-table-row">
      <label className="supplier-checkbox">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(product.id)}
          aria-label={`选择${product.title}`}
        />
        <i />
      </label>
      <button
        type="button"
        className="offer-product-cell"
        onClick={() => onOpenEditor(product)}
      >
        <MerchantProductVisual product={product} />
        <span>
          <b>{product.title}</b>
          <small className="offer-meta-line">
            <span>{categoryLabel}</span>
            {dropship ? (
              <i className="supplier-source-tag is-orange">
                代发 · {supplierName}
              </i>
            ) : (
              <i className="supplier-source-tag">自有仓</i>
            )}
            {detail?.mixedGroupId && (
              <i className="supplier-source-tag is-blue">支持混批</i>
            )}
          </small>
        </span>
      </button>
      <span className="offer-sku-cell">
        <b>{product.skuCode || "标准款"}</b>
        <small>{product.specs || categoryLabel}</small>
      </span>
      <span className="offer-price-cell">
        <b>{priceRange(product)}</b>
        <small>
          {(product.tiers?.length ?? 0) > 1
            ? `${product.tiers?.length} 档阶梯价`
            : "基准批发价"}
        </small>
        {product.originalPrice && <del>{price(product.originalPrice)}</del>}
      </span>
      <span className="offer-moq-cell">
        <b>
          {product.minOrderQty ?? 1} {product.unit ?? "件"}起批
        </b>
        <small>加购步长 {product.purchaseStep ?? 1}</small>
      </span>
      <span className="offer-stock-cell">
        {showStock ? (
          <>
            <b>
              {product.stock.toLocaleString()} {product.unit ?? "件"}
            </b>
            <small>已售 {(product.sold ?? 0).toLocaleString()}</small>
          </>
        ) : (
          <>
            <b className="is-muted">—</b>
            <small>{canReadInventory ? "库存待同步" : "无库存权限"}</small>
          </>
        )}
      </span>
      <span>
        <i className={`supplier-status-pill tone-${productTone(product)}`}>
          {resolveOfferStatusLabel(product.status)}
        </i>
        {displayReason && <small>{displayReason}</small>}
      </span>
      <span className="offer-actions">
        <button type="button" onClick={() => onOpenEditor(product)}>
          编辑报价
        </button>
        <button
          type="button"
          disabled={!canAdjustStock}
          title={canAdjustStock ? undefined : "当前岗位无库存调整权限"}
          onClick={() => onOpenStockAdjust(product)}
        >
          调库存
        </button>
        {canCreate && isMerchantActive && (
          <button type="button" onClick={() => onOpenCloneVariant(product)}>
            发同款新规格
          </button>
        )}
        {product.status === "PUBLISHED" && (
          <button
            type="button"
            className="is-danger"
            disabled={!canEdit}
            onClick={() => onSuspend(product)}
          >
            下架
          </button>
        )}
        {(product.status === "REJECTED" || product.status === "SUSPENDED") && (
          <button
            type="button"
            disabled={!canEdit || resubmitting}
            title={canEdit ? undefined : "当前岗位无商品提审权限"}
            onClick={() => onResubmit(product)}
          >
            {resubmitting ? "提审中…" : "重新提审"}
          </button>
        )}
      </span>
    </div>
  );
}
