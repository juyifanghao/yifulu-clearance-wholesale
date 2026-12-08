import { formatCategory } from "../../../components/ui";
import type {
  CategoryOption,
  Product,
  SupplierItem,
  ToastMessage,
} from "../../../types";
import type { InventorySnapshot } from "../api/merchantListingApi";
import type {
  MerchantMixedPolicy,
  MerchantWholesaleDetail,
} from "../api/merchantWholesaleApi";
import { MixedBatchPolicyDrawer } from "./MixedBatchPolicyDrawer";
import { QuoteEditor } from "./QuoteEditor";
import { StockAdjustDrawer } from "./StockAdjustDrawer";
import { WholesaleCreateDrawer } from "./WholesaleCreateDrawer";
import type { OffersOverlayState } from "./offersCatalogModel";

export interface OffersDrawersHostProps {
  overlay: OffersOverlayState;
  effectiveMerchantId: string;
  merchantDisplayName: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  mixedPolicies: MerchantMixedPolicy[];
  offerDetails: Map<string, MerchantWholesaleDetail>;
  categoryLabelMap: ReadonlyMap<string, string>;
  canCreate: boolean;
  canEdit: boolean;
  canAdjustStock: boolean;
  canReadInventory: boolean;
  isMerchantActive: boolean;
  resolveDetail: (product: Product) => MerchantWholesaleDetail | undefined;
  hasProductInventoryAccess: (product: Product) => boolean;
  onCloseOverlay: () => void;
  onOpenMixedDrawer: () => void;
  onOpenCreateWithPolicy: (policyId: string) => void;
  onOpenCloneVariant: (product: Product) => void;
  onBatchItemCreated: (
    product: Product,
    detail: MerchantWholesaleDetail,
  ) => void;
  onCreateCompleted: (
    count: number,
    usedBatchMode: boolean,
    hadSeed: boolean,
  ) => Promise<void>;
  onPolicyCreated: (policy: MerchantMixedPolicy) => void;
  onStockAdjusted: (product: Product, snap: InventorySnapshot) => Promise<void>;
  onResubmit: (product: Product) => Promise<void>;
  onOfferSaved: (
    updated: Product,
    updatedDetail?: MerchantWholesaleDetail,
  ) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

/** 统一托管批发商品页的 4 个互斥抽屉（发布商品、混批规则、调库存、编辑报价）。 */
export function OffersDrawersHost({
  overlay,
  effectiveMerchantId,
  merchantDisplayName,
  categoryOptions,
  approvedCategories,
  suppliers,
  mixedPolicies,
  offerDetails,
  categoryLabelMap,
  canCreate,
  canEdit,
  canAdjustStock,
  canReadInventory,
  isMerchantActive,
  resolveDetail,
  hasProductInventoryAccess,
  onCloseOverlay,
  onOpenMixedDrawer,
  onOpenCreateWithPolicy,
  onOpenCloneVariant,
  onBatchItemCreated,
  onCreateCompleted,
  onPolicyCreated,
  onStockAdjusted,
  onResubmit,
  onOfferSaved,
  onNotify,
}: OffersDrawersHostProps) {
  if (overlay.kind === "creating") {
    const hadSeed = Boolean(overlay.seed);
    return (
      <WholesaleCreateDrawer
        merchantId={effectiveMerchantId}
        merchantName={merchantDisplayName}
        categoryOptions={categoryOptions}
        approvedCategories={approvedCategories}
        suppliers={suppliers}
        mixedPolicies={mixedPolicies}
        seed={overlay.seed}
        initialMode={overlay.initialMode}
        defaultMixedGroupId={overlay.defaultMixedGroupId}
        canCreate={canCreate && isMerchantActive}
        onOpenMixedSettings={onOpenMixedDrawer}
        onClose={onCloseOverlay}
        onBatchItemCreated={onBatchItemCreated}
        onCompleted={(count, usedBatchMode) =>
          onCreateCompleted(count, usedBatchMode, hadSeed)
        }
      />
    );
  }

  if (overlay.kind === "mixed") {
    return (
      <MixedBatchPolicyDrawer
        merchantId={effectiveMerchantId}
        policies={mixedPolicies}
        offerDetails={offerDetails}
        canCreate={canCreate && isMerchantActive}
        onPolicyCreated={onPolicyCreated}
        onPublishWithPolicy={onOpenCreateWithPolicy}
        onClose={onCloseOverlay}
      />
    );
  }

  if (overlay.kind === "stock") {
    const stockTarget = overlay.product;
    return (
      <StockAdjustDrawer
        product={stockTarget}
        canAdjust={canAdjustStock}
        onClose={onCloseOverlay}
        onAdjusted={async (snap) => {
          onCloseOverlay();
          await onStockAdjusted(stockTarget, snap);
        }}
      />
    );
  }

  if (overlay.kind === "editor") {
    const target = overlay.product;
    return (
      <QuoteEditor
        product={target}
        initialTab={overlay.initialTab}
        initialDetail={resolveDetail(target)}
        hasStockAccess={hasProductInventoryAccess(target)}
        canReadInventory={canReadInventory}
        suppliers={suppliers}
        categoryLabel={
          categoryLabelMap.get(target.category) ??
          formatCategory(target.category)
        }
        canEdit={canEdit}
        canClone={canCreate && isMerchantActive}
        onCloneVariant={() => onOpenCloneVariant(target)}
        onClose={onCloseOverlay}
        onResubmit={
          target.status === "REJECTED" || target.status === "SUSPENDED"
            ? async () => {
                await onResubmit(target);
                onCloseOverlay();
              }
            : undefined
        }
        onSaved={(updated, updatedDetail) => {
          onOfferSaved(updated, updatedDetail);
          onCloseOverlay();
        }}
        onNotify={onNotify}
      />
    );
  }

  return null;
}
