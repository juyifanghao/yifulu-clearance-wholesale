import type { CartLineView, CartMerchantGroup } from "../storefrontTypes";
import {
  cartStatusLabelOf,
  formatSpecSummary,
  formatYuan,
} from "../storefrontFormat";
import { PriceDisplay, ProductPhoto, SfIcon } from "../StorefrontIcons";
import {
  computeLineFixQty,
  isLineUnavailable,
  minAllowedForLine,
} from "./cartDrawerModel";

export interface CartLineRowProps {
  group: CartMerchantGroup;
  line: CartLineView;
  imageId?: string;
  draftVal: string;
  busy: boolean;
  onOpenProduct: (listingId: string) => void;
  onToggleSelected: (
    listingId: string,
    quantity: number,
    selected: boolean,
  ) => void;
  onDraftChange: (listingId: string, value: string) => void;
  onStepQty: (
    group: CartMerchantGroup,
    line: CartLineView,
    delta: number,
  ) => void;
  onCommitDraftQty: (group: CartMerchantGroup, line: CartLineView) => void;
  onRemoveLine: (listingId: string) => void;
  onFixQty: (listingId: string, fixQty: number) => void;
}

/**
 * 进货单单行商品展示组件（无内部状态，保持原有 DOM 结构与交互语义）。
 */
export function CartLineRow({
  group,
  line,
  imageId,
  draftVal,
  busy,
  onOpenProduct,
  onToggleSelected,
  onDraftChange,
  onStepQty,
  onCommitDraftQty,
  onRemoveLine,
  onFixQty,
}: CartLineRowProps) {
  const unit = line.unit || "件";
  const statusText = cartStatusLabelOf(line.statusCode);
  const unavailable = isLineUnavailable(line, group);
  const numDraft = Number(draftVal) || line.quantity;
  const minAllowed = minAllowedForLine(group, line);
  const stepQty = Math.max(1, line.purchaseStep || 1);
  const fixQty = computeLineFixQty(line, group);
  const specSummary = formatSpecSummary(line.specs);
  const metaParts: string[] = [];
  if (typeof line.minOrderQty === "number" && line.minOrderQty > 0) {
    metaParts.push(`${line.minOrderQty}${unit}起批`);
  }
  if (typeof line.purchaseStep === "number" && line.purchaseStep > 1) {
    metaParts.push(`${line.purchaseStep}${unit}步长`);
  }
  if (typeof line.available === "number") {
    metaParts.push(`现货 ${line.available}${unit}`);
  }
  const warnText =
    line.statusCode === "OUT_OF_STOCK" && typeof line.available === "number"
      ? `${statusText}（当前仅剩 ${line.available}${unit}）`
      : statusText;
  const fixButtonText =
    line.statusCode === "OUT_OF_STOCK"
      ? `改为最大 ${fixQty}${unit}`
      : `凑够 ${fixQty}${unit}`;

  return (
    <div className={`sf-cart-line ${unavailable ? "is-unavailable" : ""}`}>
      <input
        type="checkbox"
        className="sf-cart-checkbox"
        checked={Boolean(line.selected)}
        disabled={busy || (unavailable && !line.selected)}
        onChange={(e) =>
          onToggleSelected(line.listingId, line.quantity, e.target.checked)
        }
        aria-label={`勾选 ${line.title}`}
      />

      <button
        type="button"
        className="sf-cart-thumb-btn"
        onClick={() => onOpenProduct(line.listingId)}
      >
        <ProductPhoto
          listingId={line.listingId}
          imageId={imageId}
          title={line.title}
          className="sf-cart-thumb"
        />
      </button>

      <div className="sf-cart-line-main">
        <button
          type="button"
          className="sf-cart-line-title"
          onClick={() => onOpenProduct(line.listingId)}
        >
          {line.title}
        </button>
        {specSummary && (
          <small className="sf-cart-line-spec">{specSummary}</small>
        )}
        {metaParts.length > 0 && (
          <small className="sf-cart-line-spec">{metaParts.join(" · ")}</small>
        )}
        {line.versionChanged && (
          <div className="sf-cart-line-warn-row">
            <span className="sf-cart-line-warn">价格或规则已更新</span>
          </div>
        )}

        <div className="sf-cart-line-price-row">
          <span>
            单价 <b>¥{formatYuan(line.unitPriceCents)}</b>/{unit}
          </span>
          <PriceDisplay cents={line.lineSubtotalCents} size="sm" />
        </div>

        <div className="sf-cart-line-controls">
          <div className="sf-stepper sf-stepper-sm">
            <button
              type="button"
              disabled={busy || unavailable || numDraft <= minAllowed}
              onClick={() => onStepQty(group, line, -1)}
              aria-label="减少数量"
            >
              −
            </button>
            <input
              type="number"
              disabled={busy || unavailable}
              value={draftVal}
              min={minAllowed}
              step={stepQty}
              onChange={(e) => onDraftChange(line.listingId, e.target.value)}
              onBlur={() => onCommitDraftQty(group, line)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onCommitDraftQty(group, line);
                }
              }}
              aria-label={`${line.title} 数量`}
            />
            <button
              type="button"
              disabled={
                busy ||
                unavailable ||
                numDraft + stepQty > (line.available ?? 9999)
              }
              onClick={() => onStepQty(group, line, 1)}
              aria-label="增加数量"
            >
              +
            </button>
          </div>
          <button
            type="button"
            className="sf-cart-del-btn"
            disabled={busy}
            onClick={() => onRemoveLine(line.listingId)}
            title="移除该商品"
          >
            <SfIcon name="trash" size={14} />
            移除
          </button>
        </div>

        {warnText && (
          <div className="sf-cart-line-warn-row">
            <span className="sf-cart-line-warn">{warnText}</span>
            {fixQty > 0 && fixQty <= (line.available ?? 9999) && (
              <button
                type="button"
                className="sf-cart-fix-btn"
                disabled={busy}
                onClick={() => onFixQty(line.listingId, fixQty)}
              >
                {fixButtonText}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
