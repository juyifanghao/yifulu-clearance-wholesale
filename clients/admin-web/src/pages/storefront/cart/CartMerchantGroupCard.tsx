import type { CartLineView, CartMerchantGroup } from "../storefrontTypes";
import { PriceDisplay, SellerBadge, SfIcon } from "../StorefrontIcons";
import { InlinePopconfirm } from "../StorefrontWidgets";
import {
  computeGroupSelectionSummary,
  formatMixProgressText,
} from "./cartDrawerModel";
import { CartLineRow } from "./CartLineRow";

export interface CartMerchantGroupCardProps {
  group: CartMerchantGroup;
  busyListingId: string;
  batchBusy: boolean;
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

/**
 * 进货单商家分组卡片（含店铺全选、混批进度条、商品行列表与分店结算脚）。
 */
export function CartMerchantGroupCard({
  group,
  busyListingId,
  batchBusy,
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
  const { selectableLines, allGroupSelected, blockedHint } =
    computeGroupSelectionSummary(group);

  return (
    <section className="sf-cart-group-card">
      <div className="sf-cart-group-head sf-cart-group-head-row">
        <label className="sf-cart-shop-select">
          <input
            type="checkbox"
            checked={allGroupSelected}
            disabled={batchBusy || selectableLines.length === 0}
            onChange={(e) => onToggleShopAll(group, e.target.checked)}
            aria-label={`全选 ${group.merchantName} 商品`}
          />
          <span>全选</span>
        </label>
        <button
          type="button"
          className="sf-cart-shop-link"
          onClick={() => onOpenShop(group.merchantId)}
        >
          <SellerBadge sellerType={group.sellerType} short />
          <b>{group.merchantName}</b>
          <span>进店 &gt;</span>
        </button>
        {group.selectedCount > 1 && (
          <InlinePopconfirm
            prompt={`移除已选 ${group.selectedCount} 款？`}
            disabled={batchBusy}
            triggerClassName="sf-cart-del-btn"
            onConfirm={() => onRemoveSelectedInShop(group)}
          >
            批量移除
          </InlinePopconfirm>
        )}
      </div>

      {group.mixedProgress.map((prog) => (
        <div key={prog.mixedGroupId} className="sf-mix-bar-box">
          <div className="sf-mix-bar-text">
            <SfIcon name="spark" size={14} />
            <span>{formatMixProgressText(prog)}</span>
          </div>
          <progress
            className={`sf-mix-progress ${prog.satisfied ? "is-done" : ""}`}
            value={Math.min(prog.current, Math.max(1, prog.minimum))}
            max={Math.max(1, prog.minimum)}
          />
        </div>
      ))}

      <div className="sf-cart-lines">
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

      <div className="sf-cart-group-foot">
        <div className="sf-cart-subtotal">
          <span>已选 {group.selectedCount} 款 · 货款小计：</span>
          <PriceDisplay cents={group.selectedGoodsCents} size="md" />
          {!group.canCheckout && (
            <small className="sf-cart-foot-hint">{blockedHint}</small>
          )}
        </div>
        <button
          type="button"
          className="sf-btn sf-btn-primary"
          disabled={!group.canCheckout}
          title={!group.canCheckout ? blockedHint : "单独结算本店商品"}
          onClick={() => onCheckoutGroup(group)}
        >
          去结算
        </button>
      </div>
    </section>
  );
}
