import { SF_ALERT_NOTICE } from "../StorefrontPrimitives";
import {
  formatTierColumns,
  formatYuan,
  fulfillmentModeInfo,
  matchWholesaleTier,
  snapQuantity,
} from "../storefrontFormat";
import type { CatalogDetail, SiblingSkuItem } from "../storefrontTypes";
import {
  isSkuMixedWaivedForCart,
  isWholesaleSkuPurchasable,
  skuLabelOf,
} from "./productDetailMatrix";

interface ProductSkuMatrixPanelProps {
  activeId: string;
  detail: Pick<
    CatalogDetail,
    "fulfillmentMode" | "deliveryFeeCents" | "freightPolicy" | "mixedPolicy"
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

function resolveSkuFreightLabel(
  detail: Pick<CatalogDetail, "deliveryFeeCents" | "freightPolicy">,
  sku: Pick<SiblingSkuItem, "deliveryFeeCents">,
): string {
  const fp = detail.freightPolicy;
  if (fp?.mode === "FREIGHT_COLLECT") {
    return "专线到付";
  }
  if (fp?.mode === "NEGOTIATED_FREIGHT") {
    return "协商运费";
  }
  if (fp?.mode === "FREE") {
    return "包邮";
  }
  if (fp?.mode === "PER_UNIT" || fp?.mode === "BY_WEIGHT") {
    return "按量/按重计费";
  }
  const fixedFeeCents =
    fp?.mode === "FIXED"
      ? (fp.fixedFeeCents ?? sku.deliveryFeeCents ?? detail.deliveryFeeCents ?? 0)
      : (sku.deliveryFeeCents ?? detail.deliveryFeeCents ?? 0);
  return fixedFeeCents > 0 ? `运费 ¥${formatYuan(fixedFeeCents)}` : "包邮";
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
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line bg-canvas-subtle px-3.5 py-2 text-dense font-bold text-ink-storefront">
        <b>选择规格（{siblings.length} 款）</b>
      </div>
      {siblingNotice && (
        <div className={`m-2.5 ${SF_ALERT_NOTICE}`} role="status">
          {siblingNotice}
        </div>
      )}
      <div className="max-h-80 overflow-x-auto overflow-y-auto">
        <table className="w-full border-collapse text-left text-dense">
          <thead className="sticky top-0 z-10 border-b border-line bg-canvas-subtle text-caption font-semibold text-ink-muted">
            <tr>
              <th className="px-3 py-2">规格型号</th>
              <th className="px-3 py-2">阶梯批价</th>
              <th className="px-3 py-2">起批 / 步长</th>
              <th className="px-3 py-2">现货库存</th>
              <th className="px-3 py-2 text-right">采购数量</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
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
                  className={`transition-colors ${
                    rawQty > 0
                      ? "bg-brand-storefront-soft/45"
                      : sku.listingId === activeId
                        ? "bg-canvas-subtle/70"
                        : "hover:bg-canvas-subtle/40"
                  }`}
                >
                  <td className="px-3 py-2.5 align-middle">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 text-left font-semibold text-ink-storefront hover:text-brand-storefront disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={isDelisted}
                      onClick={() => onSelectActiveSku(sku.listingId)}
                    >
                      <b>{skuLabelOf(sku)}</b>
                      {sku.listingId === activeId && (
                        <em className="rounded bg-brand-storefront-soft px-1.5 py-0.5 text-2xs font-bold not-italic text-brand-storefront">
                          当前
                        </em>
                      )}
                    </button>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-2xs font-semibold ${
                          sku.fulfillmentMode === "SUPPLIER_DROPSHIP"
                            ? "bg-purple-50 text-status-purple"
                            : "bg-status-info-soft text-status-info"
                        }`}
                      >
                        {
                          fulfillmentModeInfo(
                            sku.fulfillmentMode ?? detail.fulfillmentMode,
                          ).badge
                        }
                      </span>
                      <small className="text-2xs text-ink-muted">
                        {resolveSkuFreightLabel(detail, sku)}
                      </small>
                    </div>
                  </td>

                  <td className="px-3 py-2.5 align-middle">
                    <div className="space-y-1">
                      <b className="block font-bold text-brand-storefront tabular-nums">
                        ¥{formatYuan(displayUnitCents)}/{sku.unit}
                      </b>
                      {(sku.unitsPerPackage ?? 1) > 1 &&
                        (sku.packagingSpecText ||
                          sku.referenceBaseUnitPriceText) && (
                          <small className="block text-2xs text-ink-secondary">
                            {[
                              sku.packagingSpecText,
                              sku.referenceBaseUnitPriceText,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        )}
                      {skuTiers.length >= 2 && (
                        <div className="flex flex-wrap gap-1">
                          {skuTiers.map((t) => (
                            <button
                              key={t.threshold}
                              type="button"
                              disabled={soldOut}
                              className={`rounded border px-1.5 py-0.5 text-2xs transition-colors disabled:opacity-45 ${
                                activeTier?.threshold === t.threshold
                                  ? "border-brand-storefront bg-brand-storefront text-white"
                                  : "border-line bg-surface text-ink-muted hover:border-brand-storefront hover:text-brand-storefront"
                              }`}
                              onClick={() => {
                                const snapped = snapQuantity(
                                  Math.max(sku.minOrderQty || 1, t.clickQty),
                                  sku.minOrderQty || 1,
                                  sku.purchaseStep || 1,
                                  sku.available,
                                  isSkuMixedWaivedForCart(
                                    sku,
                                    detail.mixedPolicy,
                                  ),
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

                  <td className="px-3 py-2.5 align-middle text-caption text-ink-muted">
                    {sku.minOrderQty}
                    {sku.unit}起
                    {sku.purchaseStep > 1
                      ? ` · +${sku.purchaseStep}${sku.unit}`
                      : ""}
                  </td>

                  <td className="px-3 py-2.5 align-middle text-caption">
                    {isDelisted ? (
                      <span className="font-semibold text-status-danger">
                        已下架
                      </span>
                    ) : sku.available <= 0 ||
                      sku.availability !== "AVAILABLE" ? (
                      <span className="font-semibold text-status-danger">
                        缺货
                      </span>
                    ) : soldOut ? (
                      <span className="font-semibold text-status-warning">
                        库存不足（仅剩 {sku.available} {sku.unit}）
                      </span>
                    ) : (
                      <span className="font-medium text-ink-secondary tabular-nums">
                        {sku.available} {sku.unit}
                      </span>
                    )}
                  </td>

                  <td className="px-3 py-2.5 text-right align-middle">
                    <div className="inline-flex h-8 items-center overflow-hidden rounded-lg border border-line-strong bg-surface">
                      <button
                        type="button"
                        disabled={soldOut || rawQty <= 0}
                        onClick={() => onStepSku(sku, -1)}
                        aria-label={`减少 ${skuLabelOf(sku)}`}
                        className="inline-flex h-full w-7 items-center justify-center bg-canvas-subtle font-bold text-ink-secondary hover:bg-line disabled:opacity-40"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={sku.available}
                        disabled={soldOut}
                        value={
                          soldOut ? "0" : (skuDrafts[sku.listingId] ?? "0")
                        }
                        onChange={(e) =>
                          onChangeSkuDraft(sku.listingId, e.target.value)
                        }
                        onBlur={() => onBlurSku(sku)}
                        aria-label={`${skuLabelOf(sku)} 采购数量`}
                        className="h-full w-14 border-x border-line bg-surface text-center text-dense font-semibold text-ink-storefront tabular-nums outline-none disabled:bg-canvas-subtle"
                      />
                      <button
                        type="button"
                        disabled={
                          soldOut ||
                          rawQty + (sku.purchaseStep || 1) > sku.available
                        }
                        onClick={() => onStepSku(sku, 1)}
                        aria-label={`增加 ${skuLabelOf(sku)}`}
                        className="inline-flex h-full w-7 items-center justify-center bg-canvas-subtle font-bold text-ink-secondary hover:bg-line disabled:opacity-40"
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
