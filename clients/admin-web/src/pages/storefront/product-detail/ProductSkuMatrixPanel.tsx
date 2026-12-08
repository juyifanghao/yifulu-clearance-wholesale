import type { CatalogDetail, SiblingSkuItem } from "../storefrontTypes";
import {
  formatTierColumns,
  formatYuan,
  fulfillmentModeInfo,
  matchWholesaleTier,
  snapQuantity,
} from "../storefrontFormat";
import { isWholesaleSkuPurchasable, skuLabelOf } from "./productDetailMatrix";

interface ProductSkuMatrixPanelProps {
  activeId: string;
  detail: Pick<
    CatalogDetail,
    "fulfillmentMode" | "deliveryFeeCents" | "mixedPolicy"
  >;
  siblings: SiblingSkuItem[];
  skuDrafts: Record<string, string>;
  delistedSiblingIds?: ReadonlySet<string>;
  siblingNotice?: string;
  onSelectActiveSku: (listingId: string) => void;
  onChangeSkuDraft: (listingId: string, value: string) => void;
  onStepSku: (sku: SiblingSkuItem, delta: number) => void;
  onBlurSku: (sku: SiblingSkuItem) => void;
}

export function ProductSkuMatrixPanel({
  activeId,
  detail,
  siblings,
  skuDrafts,
  delistedSiblingIds,
  siblingNotice,
  onSelectActiveSku,
  onChangeSkuDraft,
  onStepSku,
  onBlurSku,
}: ProductSkuMatrixPanelProps) {
  return (
    <div className="sf-sku-matrix-box">
      <div className="sf-sku-matrix-head">
        <b>选择规格（{siblings.length} 款）</b>
      </div>
      {siblingNotice && (
        <div className="sf-inline-notice" role="status">
          {siblingNotice}
        </div>
      )}
      <div className="sf-sku-matrix-scroll">
        <table className="sf-sku-matrix-table">
          <thead>
            <tr>
              <th>规格型号</th>
              <th>阶梯批价</th>
              <th>起批 / 步长</th>
              <th>现货库存</th>
              <th>采购数量</th>
            </tr>
          </thead>
          <tbody>
            {siblings.map((sku) => {
              const isDelisted = Boolean(delistedSiblingIds?.has(sku.listingId));
              const purchasable = isWholesaleSkuPurchasable(
                sku,
                detail.mixedPolicy,
                delistedSiblingIds,
              );
              const soldOut = !purchasable;
              const rawQty = soldOut
                ? 0
                : Math.max(
                    0,
                    Math.floor(Number(skuDrafts[sku.listingId] ?? "0") || 0),
                  );
              const skuTiers = formatTierColumns(
                sku.tiers,
                sku.minOrderQty,
                sku.unit,
              );
              const activeTier =
                rawQty > 0 ? matchWholesaleTier(sku.tiers, rawQty) : null;
              const displayUnitCents = activeTier
                ? activeTier.unitPriceCents
                : sku.priceCents;

              return (
                <tr
                  key={sku.listingId}
                  className={`${rawQty > 0 ? "is-selected-row" : ""} ${sku.listingId === activeId ? "is-viewing-row" : ""}`}
                >
                  <td>
                    <button
                      type="button"
                      className="sf-sku-row-name"
                      disabled={isDelisted}
                      onClick={() => onSelectActiveSku(sku.listingId)}
                    >
                      <b>{skuLabelOf(sku)}</b>
                      {sku.listingId === activeId && <em>当前</em>}
                    </button>
                    <div className="sf-sku-fulfill-row">
                      <span
                        className={`sf-sku-fulfill-badge ${sku.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-dropship" : "is-warehouse"}`}
                      >
                        {
                          fulfillmentModeInfo(
                            sku.fulfillmentMode ?? detail.fulfillmentMode,
                          ).badge
                        }
                      </span>
                      <small className="sf-sku-fee-note">
                        {(sku.deliveryFeeCents ??
                          detail.deliveryFeeCents ??
                          0) > 0
                          ? `运费 ¥${formatYuan(sku.deliveryFeeCents ?? detail.deliveryFeeCents)}`
                          : "包邮"}
                      </small>
                    </div>
                  </td>
                  <td>
                    <div className="sf-sku-row-tiers">
                      <b className="sf-sku-active-price">
                        ¥{formatYuan(displayUnitCents)}/{sku.unit}
                      </b>
                      {skuTiers.length >= 2 && (
                        <div className="sf-sku-tier-mini-pills">
                          {skuTiers.map((t) => (
                            <button
                              key={t.threshold}
                              type="button"
                              disabled={soldOut}
                              className={`sf-sku-tier-chip ${activeTier?.threshold === t.threshold ? "is-hit" : ""}`}
                              onClick={() => {
                                const snapped = snapQuantity(
                                  Math.max(sku.minOrderQty || 1, t.clickQty),
                                  sku.minOrderQty || 1,
                                  sku.purchaseStep || 1,
                                  sku.available,
                                );
                                onChangeSkuDraft(
                                  sku.listingId,
                                  String(snapped),
                                );
                              }}
                            >
                              {t.rangeLabel} ¥{formatYuan(t.priceCents)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </td>
                  <td>
                    <span className="sf-sku-rule-text">
                      {sku.minOrderQty}
                      {sku.unit}起
                      {sku.purchaseStep > 1
                        ? ` · +${sku.purchaseStep}${sku.unit}`
                        : ""}
                    </span>
                  </td>
                  <td>
                    {isDelisted ? (
                      <span className="sf-sku-soldout">已下架</span>
                    ) : sku.available <= 0 || sku.availability !== "AVAILABLE" ? (
                      <span className="sf-sku-soldout">缺货</span>
                    ) : soldOut ? (
                      <span className="sf-sku-soldout">
                        库存不足（仅剩 {sku.available} {sku.unit}）
                      </span>
                    ) : (
                      <span className="sf-sku-stock">
                        {sku.available} {sku.unit}
                      </span>
                    )}
                  </td>
                  <td>
                    <div className="sf-stepper sf-stepper-sm">
                      <button
                        type="button"
                        disabled={soldOut || rawQty <= 0}
                        onClick={() => onStepSku(sku, -1)}
                        aria-label={`减少 ${skuLabelOf(sku)}`}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={sku.available}
                        disabled={soldOut}
                        value={soldOut ? "0" : (skuDrafts[sku.listingId] ?? "0")}
                        onChange={(e) =>
                          onChangeSkuDraft(sku.listingId, e.target.value)
                        }
                        onBlur={() => onBlurSku(sku)}
                        aria-label={`${skuLabelOf(sku)} 采购数量`}
                      />
                      <button
                        type="button"
                        disabled={
                          soldOut ||
                          rawQty + (sku.purchaseStep || 1) > sku.available
                        }
                        onClick={() => onStepSku(sku, 1)}
                        aria-label={`增加 ${skuLabelOf(sku)}`}
                      >
                        +
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
