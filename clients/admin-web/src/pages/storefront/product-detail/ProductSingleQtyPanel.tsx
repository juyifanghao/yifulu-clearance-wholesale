import {
  computeNextTierHint,
  formatSpecSummary,
  formatYuan,
} from "../storefrontFormat";
import type { CatalogDetail } from "../storefrontTypes";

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
    <div className="space-y-3">
      {!isClearance && formatSpecSummary(detail.specs) && (
        <div className="flex flex-wrap items-center gap-3 text-dense">
          <span className="w-16 shrink-0 font-medium text-ink-muted">
            产品规格
          </span>
          <div className="font-medium text-ink-storefront">
            {formatSpecSummary(detail.specs)}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-start gap-3 text-dense">
        <span className="w-16 shrink-0 pt-2 font-medium text-ink-muted">
          采购数量
        </span>
        <div className="flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            {isTakeAll ? (
              <div className="rounded-lg border border-rose-200 bg-status-crimson-soft/50 px-3 py-1.5 text-dense">
                <b className="font-bold text-status-crimson">1 整批</b>
                <span className="ml-1 text-ink-secondary">
                  （整批打包出售，含清单共 {detail.assets?.length ?? 1} 项实物）
                </span>
              </div>
            ) : (
              <>
                <div className="inline-flex h-9 items-center overflow-hidden rounded-lg border border-line-strong bg-surface">
                  <button
                    type="button"
                    disabled={safeQty <= effectiveInputMin}
                    onClick={() => onStepQty(-1)}
                    aria-label="减少数量"
                    className="inline-flex h-full w-8 items-center justify-center bg-canvas-subtle font-bold text-ink-secondary hover:bg-line disabled:opacity-40"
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
                    className="h-full w-18 border-x border-line bg-surface text-center text-console font-bold text-ink-storefront tabular-nums outline-none"
                  />
                  <button
                    type="button"
                    disabled={safeQty + stepQty > detail.available}
                    onClick={() => onStepQty(1)}
                    aria-label="增加数量"
                    className="inline-flex h-full w-8 items-center justify-center bg-canvas-subtle font-bold text-ink-secondary hover:bg-line disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
                <span className="text-caption text-ink-muted">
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
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-storefront-border bg-brand-storefront-soft/75 px-3 py-2 text-caption text-ink-secondary">
              <span>
                再加 <b className="text-brand-storefront">{nextTierHint.addQty}</b>{" "}
                {unit}单价立降至{" "}
                <b className="text-brand-storefront">
                  ¥{formatYuan(nextTierHint.nextUnitCents)}/{unit}
                </b>
                ，立省{" "}
                <b className="text-brand-storefront">
                  ¥{formatYuan(nextTierHint.saveTotalCents)}
                </b>
              </span>
              <button
                type="button"
                className="rounded-md bg-brand-storefront px-2.5 py-1 text-2xs font-bold text-white hover:bg-brand-storefront-hover"
                onClick={() => onChangeQtyText(String(nextTierHint.targetQty))}
              >
                一键凑够{nextTierHint.targetQty}
                {unit}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
