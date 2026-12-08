import type { CatalogDetail } from "../storefrontTypes";
import {
  computeNextTierHint,
  formatSpecSummary,
  formatYuan,
} from "../storefrontFormat";

interface ProductSingleQtyPanelProps {
  detail: Pick<CatalogDetail, "specs" | "assets" | "available">;
  isClearance: boolean;
  isTakeAll: boolean;
  qtyText: string;
  safeQty: number;
  minQty: number;
  inputMinQty?: number;
  stepQty: number;
  unit: string;
  nextTierHint: ReturnType<typeof computeNextTierHint>;
  onChangeQtyText: (value: string) => void;
  onStepQty: (delta: number) => void;
  onBlurQty: () => void;
}

export function ProductSingleQtyPanel({
  detail,
  isClearance,
  isTakeAll,
  qtyText,
  safeQty,
  minQty,
  inputMinQty,
  stepQty,
  unit,
  nextTierHint,
  onChangeQtyText,
  onStepQty,
  onBlurQty,
}: ProductSingleQtyPanelProps) {
  const effectiveInputMin = inputMinQty ?? minQty;
  return (
    <>
      {!isClearance && formatSpecSummary(detail.specs) && (
        <div className="sf-meta-row">
          <span className="sf-meta-label">产品规格</span>
          <div className="sf-meta-val">{formatSpecSummary(detail.specs)}</div>
        </div>
      )}

      <div className="sf-meta-row sf-qty-row">
        <span className="sf-meta-label">采购数量</span>
        <div className="sf-qty-control-stack">
          <div className="sf-qty-control-wrap">
            {isTakeAll ? (
              <div className="sf-takeall-fixed">
                <b>1 整批</b>
                <span>
                  （整批打包出售，含清单共 {detail.assets?.length ?? 1} 项实物）
                </span>
              </div>
            ) : (
              <>
                <div className="sf-stepper">
                  <button
                    type="button"
                    disabled={safeQty <= effectiveInputMin}
                    onClick={() => onStepQty(-1)}
                    aria-label="减少数量"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    value={qtyText}
                    min={effectiveInputMin}
                    step={stepQty}
                    onChange={(e) => onChangeQtyText(e.target.value)}
                    onBlur={onBlurQty}
                    aria-label="采购数量"
                  />
                  <button
                    type="button"
                    disabled={safeQty + stepQty > detail.available}
                    onClick={() => onStepQty(1)}
                    aria-label="增加数量"
                  >
                    +
                  </button>
                </div>
                <span className="sf-qty-rule">
                  {minQty}
                  {unit}起批
                  {stepQty > 1 ? ` · 每次加减 ${stepQty}${unit}` : ""} · 可售{" "}
                  {detail.available}
                  {unit}
                </span>
              </>
            )}
          </div>

          {nextTierHint && (
            <div className="sf-tier-upsell-bar">
              <span>
                再加 <b>{nextTierHint.addQty}</b> {unit}单价立降至{" "}
                <b>
                  ¥{formatYuan(nextTierHint.nextUnitCents)}/{unit}
                </b>
                ，立省 <b>¥{formatYuan(nextTierHint.saveTotalCents)}</b>
              </span>
              <button
                type="button"
                className="sf-tier-upsell-btn"
                onClick={() => onChangeQtyText(String(nextTierHint.targetQty))}
              >
                一键凑够{nextTierHint.targetQty}
                {unit}
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
