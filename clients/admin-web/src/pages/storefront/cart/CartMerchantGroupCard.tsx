import { Sparkles } from "lucide-react";
import {
  PriceDisplay,
  SF_BTN_PRIMARY,
  SellerBadge,
  StorefrontCheckbox,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import type { CartLineView, CartMerchantGroup } from "../storefrontTypes";
import { CartLineRow } from "./CartLineRow";
import {
  computeGroupSelectionSummary,
  formatMixProgressText,
} from "./cartDrawerModel";

export interface CartMerchantGroupCardProps {
  group: CartMerchantGroup;
  busyListingId: string;
  batchBusy: boolean;
  hideGroupFooter?: boolean;
  imageMap: Record<string, string>;
  draftQtys: Record<string, string>;
  onOpenShop: (merchantId: string) => void;
  onOpenProduct: (listingId: string) => void;
  onToggleShopAll: (group: CartMerchantGroup, targetSelected: boolean) => void;
  onRemoveSelectedInShop: (group: CartMerchantGroup) => void;
  onToggleLineSelected: (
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
  onCheckoutGroup: (group: CartMerchantGroup) => void;
}

export function CartMerchantGroupCard({
  group,
  busyListingId,
  batchBusy,
  hideGroupFooter = false,
  imageMap,
  draftQtys,
  onOpenShop,
  onOpenProduct,
  onToggleShopAll,
  onRemoveSelectedInShop,
  onToggleLineSelected,
  onDraftChange,
  onStepQty,
  onCommitDraftQty,
  onRemoveLine,
  onFixQty,
  onCheckoutGroup,
}: CartMerchantGroupCardProps) {
  const { selectableLines, allGroupSelected, canCheckout, blockedHint } =
    computeGroupSelectionSummary(group);

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-caption font-medium text-ink-secondary select-none">
            <StorefrontCheckbox
              checked={allGroupSelected}
              disabled={batchBusy || selectableLines.length === 0}
              onCheckedChange={(checked) => onToggleShopAll(group, checked)}
              ariaLabel={`全选 ${group.merchantName} 商品`}
            />
            <span>全选</span>
          </label>
          <button
            type="button"
            className="flex min-w-0 items-center gap-1.5 text-dense hover:text-brand-storefront"
            onClick={() => onOpenShop(group.merchantId)}
          >
            <SellerBadge sellerType={group.sellerType} short />
            <b className="truncate font-bold text-ink-storefront">
              {group.merchantName}
            </b>
            <span className="shrink-0 text-caption text-ink-muted">
              进店 &gt;
            </span>
          </button>
        </div>

        {group.selectedCount > 1 && (
          <InlinePopconfirm
            prompt={`移除已选 ${group.selectedCount} 款？`}
            disabled={batchBusy}
            triggerClassName="shrink-0 text-caption font-medium text-ink-muted hover:text-status-danger disabled:opacity-50"
            onConfirm={() => onRemoveSelectedInShop(group)}
          >
            批量移除
          </InlinePopconfirm>
        )}
      </div>

      {group.mixedProgress.map((prog) => {
        const pct = Math.min(
          100,
          Math.round((prog.current / Math.max(1, prog.minimum)) * 100),
        );
        return (
          <div
            key={prog.mixedGroupId}
            className="space-y-1.5 border-b border-line bg-brand-storefront-soft/55 px-3.5 py-2"
          >
            <div className="flex items-center gap-1.5 text-caption font-semibold text-brand-storefront">
              <Sparkles size={13} />
              <span>{formatMixProgressText(prog)}</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-brand-storefront-border/40">
              <div
                className={`h-full rounded-full transition-all ${
                  prog.satisfied
                    ? "bg-status-success"
                    : "bg-brand-storefront"
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}

      <div className="divide-y divide-line">
        {group.lines.map((line) => (
          <CartLineRow
            key={line.listingId}
            group={group}
            line={line}
            imageId={imageMap[line.listingId]}
            draftVal={draftQtys[line.listingId] ?? String(line.quantity)}
            busy={busyListingId === line.listingId || batchBusy}
            onOpenProduct={onOpenProduct}
            onToggleSelected={onToggleLineSelected}
            onDraftChange={onDraftChange}
            onStepQty={onStepQty}
            onCommitDraftQty={onCommitDraftQty}
            onRemoveLine={onRemoveLine}
            onFixQty={onFixQty}
          />
        ))}
      </div>

      {!hideGroupFooter && (
        <div className="flex items-center justify-between gap-3 border-t border-line bg-canvas-subtle/70 px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-1 text-dense text-ink-secondary">
              <span>已选 {group.selectedCount} 款 · 货款小计：</span>
              <PriceDisplay cents={group.selectedGoodsCents} size="md" />
            </div>
            {!canCheckout && blockedHint && (
              <small className="mt-0.5 block break-words text-caption font-medium text-status-warning-orange">
                {blockedHint}
              </small>
            )}
          </div>
          <button
            type="button"
            className={`${SF_BTN_PRIMARY} shrink-0 whitespace-nowrap`}
            disabled={!canCheckout}
            title={!canCheckout ? blockedHint : "单独结算本店商品"}
            onClick={() => onCheckoutGroup(group)}
          >
            去结算
          </button>
        </div>
      )}
    </section>
  );
}
