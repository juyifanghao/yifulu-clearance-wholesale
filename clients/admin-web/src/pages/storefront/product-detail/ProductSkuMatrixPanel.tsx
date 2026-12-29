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
      <div className="flex items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-3.5 py-2 text-dense font-bold text-ink-storefront">
        <b className="whitespace-nowrap">选择规格（{siblings.length} 款）</b>
        <span className="hidden text-caption font-normal text-ink-muted sm:inline">
          点击阶梯批价可快速凑单
        </span>
      </div>
      {siblingNotice && (
        <div className={`m-2.5 ${SF_ALERT_NOTICE}`} role="status">
          {siblingNotice}
        </div>
      )}
      <ul
        role="list"
        className="m-0 max-h-96 list-none divide-y divide-line overflow-y-auto p-0"
      >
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
          const packagingHint =
            (sku.unitsPerPackage ?? 1) > 1
              ? [sku.packagingSpecText, sku.referenceBaseUnitPriceText]
                  .filter(Boolean)
                  .join(" · ")
              : "";
          const label = skuLabelOf(sku);

          return (
            <li
              key={sku.listingId}
              role="listitem"
              className={`flex flex-col gap-2.5 px-3.5 py-3 transition-colors sm:flex-row sm:items-center sm:justify-between sm:gap-4 ${
                rawQty > 0
                  ? "bg-brand-storefront-soft/45"
                  : sku.listingId === activeId
                    ? "bg-canvas-subtle/70"
                    : "hover:bg-canvas-subtle/40"
              }`}
            >
              {/* Left Zone */}
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  <button
                    type="button"
                    className="inline-flex min-w-0 items-center gap-1.5 text-left text-console font-semibold text-ink-storefront hover:text-brand-storefront disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={isDelisted}
                    onClick={() => onSelectActiveSku(sku.listingId)}
                  >
                    <b className="break-words">{label}</b>
                    {sku.listingId === activeId && (
                      <em className="shrink-0 whitespace-nowrap rounded bg-brand-storefront-soft px-1.5 py-0.5 text-2xs font-bold not-italic text-brand-storefront">
                        当前
                      </em>
                    )}
                  </button>
                  {packagingHint && (
                    <small className="text-2xs text-ink-secondary">
                      {packagingHint}
                    </small>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-2xs font-semibold ${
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
                  <small className="whitespace-nowrap text-2xs text-ink-muted">
                    {resolveSkuFreightLabel(detail, sku)}
                  </small>
                </div>

                {skuTiers.length >= 2 && (
                  <div className="flex flex-wrap gap-1.5">
                    {skuTiers.map((t) => {
                      const isActiveTier = activeTier?.threshold === t.threshold;
                      return (
                        <button
                          key={t.threshold}
                          type="button"
                          disabled={soldOut}
                          aria-pressed={isActiveTier}
                          className={`rounded border px-2 py-0.5 text-2xs whitespace-nowrap transition-colors disabled:opacity-45 ${
                            isActiveTier
                              ? "border-brand-storefront bg-brand-storefront font-semibold text-white"
                              : "border-line bg-surface text-ink-muted hover:border-brand-storefront hover:text-brand-storefront"
                          }`}
                          onClick={() => {
                            const snapped = snapQuantity(
                              Math.max(sku.minOrderQty || 1, t.clickQty),
                              sku.minOrderQty || 1,
                              sku.purchaseStep || 1,
                              sku.available,
                              isSkuMixedWaivedForCart(sku, detail.mixedPolicy),
                            );
                            onChangeSkuDraft(sku.listingId, String(snapped));
                          }}
                        >
                          {t.rangeLabel} ¥{formatYuan(t.priceCents)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right Zone */}
              <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                <div className="text-right">
                  <b className="block whitespace-nowrap text-console font-bold text-brand-storefront tabular-nums">
                    ¥{formatYuan(displayUnitCents)}/{sku.unit}
                  </b>
                  <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1 text-2xs text-ink-muted sm:flex-nowrap sm:whitespace-nowrap">
                    <span>
                      {sku.minOrderQty}
                      {sku.unit}起批
                      {sku.purchaseStep > 1
                        ? ` · +${sku.purchaseStep}${sku.unit}`
                        : ""}
                    </span>
                    <span aria-hidden="true">·</span>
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
                        库存 {sku.available} {sku.unit}
                      </span>
                    )}
                  </div>
                </div>

                <div className="inline-flex h-8 shrink-0 items-center overflow-hidden rounded-lg border border-line-strong bg-surface">
                  <button
                    type="button"
                    disabled={soldOut || rawQty <= 0}
                    onClick={() => onStepSku(sku, -1)}
                    aria-label={`减少 ${label}`}
                    className="inline-flex h-full w-7 items-center justify-center bg-canvas-subtle font-bold text-ink-secondary hover:bg-line disabled:opacity-40"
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
                    aria-label={`${label} 采购数量`}
                    className="h-full w-14 border-x border-line bg-surface text-center text-dense font-semibold text-ink-storefront tabular-nums outline-none disabled:bg-canvas-subtle"
                  />
                  <button
                    type="button"
                    disabled={
                      soldOut ||
                      rawQty + (sku.purchaseStep || 1) > sku.available
                    }
                    onClick={() => onStepSku(sku, 1)}
                    aria-label={`增加 ${label}`}
                    className="inline-flex h-full w-7 items-center justify-center bg-canvas-subtle font-bold text-ink-secondary hover:bg-line disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
