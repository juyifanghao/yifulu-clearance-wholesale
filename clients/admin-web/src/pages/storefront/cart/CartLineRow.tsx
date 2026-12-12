import { Trash2 } from "lucide-react";
import {
  PriceDisplay,
  ProductPhoto,
  StorefrontCheckbox,
} from "../StorefrontPrimitives";
import {
  cartStatusLabelOf,
  formatSpecSummary,
  formatYuan,
} from "../storefrontFormat";
import type { CartLineView, CartMerchantGroup } from "../storefrontTypes";
import {
  computeLineFixQty,
  computeNextSteppedQty,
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
  const canStepUp =
    computeNextSteppedQty(group, line, draftVal, 1) > numDraft;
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
    <div
      className={`flex items-start gap-2.5 p-3.5 ${
        unavailable ? "bg-canvas-subtle/80 opacity-75" : ""
      }`}
    >
      <div className="pt-1">
        <StorefrontCheckbox
          checked={Boolean(line.selected)}
          disabled={busy || (unavailable && !line.selected)}
          onCheckedChange={(checked) =>
            onToggleSelected(line.listingId, line.quantity, checked)
          }
          ariaLabel={`勾选 ${line.title}`}
        />
      </div>

      <button
        type="button"
        className="shrink-0"
        onClick={() => onOpenProduct(line.listingId)}
      >
        <ProductPhoto
          listingId={line.listingId}
          imageId={imageId}
          title={line.title}
          className="h-16 w-16 rounded-lg border border-line"
        />
      </button>

      <div className="min-w-0 flex-1 space-y-1.5">
        <button
          type="button"
          className="line-clamp-2 text-left text-dense font-semibold text-ink-storefront hover:text-brand-storefront"
          onClick={() => onOpenProduct(line.listingId)}
        >
          {line.title}
        </button>
        {specSummary && (
          <small className="block text-caption text-ink-muted">
            {specSummary}
          </small>
        )}
        {metaParts.length > 0 && (
          <small className="block text-caption text-ink-muted">
            {metaParts.join(" · ")}
          </small>
        )}
        {line.versionChanged && (
          <div>
            <span className="inline-block rounded bg-status-warning-soft px-1.5 py-0.5 text-2xs font-semibold text-status-warning-ink">
              价格或规则已更新
            </span>
          </div>
        )}

        <div className="flex items-baseline justify-between gap-2 text-caption text-ink-secondary">
          <span>
            单价 <b>¥{formatYuan(line.unitPriceCents)}</b>/{unit}
          </span>
          <PriceDisplay cents={line.lineSubtotalCents} size="sm" />
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="inline-flex h-7 items-center overflow-hidden rounded-md border border-line-strong bg-surface">
            <button
              type="button"
              disabled={busy || unavailable || numDraft <= minAllowed}
              onClick={() => onStepQty(group, line, -1)}
              aria-label="减少数量"
              className="inline-flex h-full w-6.5 items-center justify-center bg-canvas-subtle font-bold text-ink-secondary hover:bg-line disabled:opacity-40"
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
              className="h-full w-13 border-x border-line bg-surface text-center text-caption font-semibold text-ink-storefront tabular-nums outline-none disabled:bg-canvas-subtle"
            />
            <button
              type="button"
              disabled={
                busy ||
                unavailable ||
                !canStepUp ||
                numDraft + stepQty > (line.available ?? 9999)
              }
              onClick={() => onStepQty(group, line, 1)}
              aria-label="增加数量"
              className="inline-flex h-full w-6.5 items-center justify-center bg-canvas-subtle font-bold text-ink-secondary hover:bg-line disabled:opacity-40"
            >
              +
            </button>
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-1 text-caption text-ink-muted hover:text-status-danger disabled:opacity-50"
            disabled={busy}
            onClick={() => onRemoveLine(line.listingId)}
            title="移除该商品"
          >
            <Trash2 size={13} />
            移除
          </button>
        </div>

        {warnText && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md bg-status-warning-soft px-2 py-1 text-caption">
            <span className="font-medium text-status-warning-ink">
              {warnText}
            </span>
            {fixQty > 0 && fixQty <= (line.available ?? 9999) && (
              <button
                type="button"
                className="rounded bg-brand-storefront px-2 py-0.5 text-2xs font-bold text-white hover:bg-brand-storefront-hover disabled:opacity-50"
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
