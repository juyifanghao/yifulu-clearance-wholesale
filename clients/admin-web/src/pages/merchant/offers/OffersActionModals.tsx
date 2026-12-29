import { useEffect, useState, type Key } from "react";
import { Alert, Button, Input, Modal, Space } from "antd";
import { parseYuanToCents } from "../../../domain/money";
import { useAppQueryClient } from "../../../hooks/useAppQueryClient";
import {
  merchantQueryKeys,
  type MerchantMixedPolicy,
  type MerchantWholesaleDetail,
} from "../../../queries/merchantQueries";
import { httpClient } from "../../../services/httpClient";
import type {
  CategoryOption,
  Product,
  SupplierItem,
  ToastMessage,
} from "../../../types";
import { formatCategory } from "../../../utils/format";
import { BulkListingImportDrawer } from "../BulkListingImportDrawer";
import { MixedBatchPolicyDrawer } from "./MixedBatchPolicyDrawer";
import { QuoteEditor } from "./QuoteEditor";
import { StockAdjustDrawer } from "./StockAdjustDrawer";
import { WholesaleCreateDrawer } from "./WholesaleCreateDrawer";
import {
  hasOfferInventoryAccess,
  type OffersOverlayState,
} from "./offersCatalogModel";

export interface OffersActionModalsProps {
  liveUserId?: string;
  merchantId: string;
  merchantName?: string;
  propFirstMerchantName?: string;
  overlay: OffersOverlayState;
  bulkImportOpen: boolean;
  batchRepriceOpen: boolean;
  batchRepriceBusy: boolean;
  selectedRowKeys: Key[];
  wholesale: Product[];
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  mixedPolicies: MerchantMixedPolicy[];
  offerDetails: Map<string, MerchantWholesaleDetail>;
  categoryLabelMap: ReadonlyMap<string, string>;
  inventoryKnownIds: ReadonlySet<string>;
  hasMore: boolean;
  canCreate: boolean;
  canCreateEffective: boolean;
  canEdit: boolean;
  canEditEffective: boolean;
  canAdjustStock: boolean;
  canAdjustStockEffective: boolean;
  canReadInventory: boolean;
  isMerchantActive: boolean;
  effectiveSelfOperated: boolean;
  resolveDetail: (product: Product) => MerchantWholesaleDetail | undefined;
  onSetOverlay: (next: OffersOverlayState) => void;
  onCloseOverlay: () => void;
  onCloseBulkImport: () => void;
  onCloseBatchReprice: () => void;
  onBatchRepriceBusyChange: (busy: boolean) => void;
  onClearSelection: () => void;
  onResetToAllFirstPage: () => void;
  onRefreshAll: () => Promise<void>;
  onRefreshProducts?: () => Promise<void> | void;
  onCloneVariant: (product: Product) => void;
  onResubmitOne: (product: Product) => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function OffersActionModals({
  liveUserId,
  merchantId,
  merchantName,
  propFirstMerchantName,
  overlay,
  bulkImportOpen,
  batchRepriceOpen,
  batchRepriceBusy,
  selectedRowKeys,
  wholesale,
  categoryOptions,
  approvedCategories,
  suppliers,
  mixedPolicies,
  offerDetails,
  categoryLabelMap,
  inventoryKnownIds,
  hasMore,
  canCreate,
  canCreateEffective,
  canEdit,
  canEditEffective,
  canAdjustStock,
  canAdjustStockEffective,
  canReadInventory,
  isMerchantActive,
  effectiveSelfOperated,
  resolveDetail,
  onSetOverlay,
  onCloseOverlay,
  onCloseBulkImport,
  onCloseBatchReprice,
  onBatchRepriceBusyChange,
  onClearSelection,
  onResetToAllFirstPage,
  onRefreshAll,
  onRefreshProducts,
  onCloneVariant,
  onResubmitOne,
  onNotify,
}: OffersActionModalsProps) {
  const queryClient = useAppQueryClient();
  const [batchRepriceYuan, setBatchRepriceYuan] = useState("");
  const [batchRepriceError, setBatchRepriceError] = useState("");

  useEffect(() => {
    if (batchRepriceOpen) {
      setBatchRepriceError("");
      setBatchRepriceYuan("");
    }
  }, [batchRepriceOpen]);

  return (
    <>
      {overlay.kind === "creating" && (
        <WholesaleCreateDrawer
          liveUserId={liveUserId}
          merchantId={merchantId}
          merchantName={merchantName || propFirstMerchantName || "当前商家"}
          categoryOptions={categoryOptions}
          approvedCategories={approvedCategories}
          suppliers={suppliers}
          mixedPolicies={mixedPolicies}
          seed={overlay.seed}
          initialMode={overlay.initialMode}
          defaultMixedGroupId={overlay.defaultMixedGroupId}
          canCreate={canCreateEffective}
          isSelfOperated={effectiveSelfOperated}
          onOpenMixedSettings={() => onSetOverlay({ kind: "mixed" })}
          onClose={onCloseOverlay}
          onBatchItemCreated={() => undefined}
          onCompleted={async (count, usedBatchMode) => {
            const hadSeed = Boolean(overlay.seed);
            onCloseOverlay();
            onClearSelection();
            onResetToAllFirstPage();
            await onRefreshProducts?.();
            onNotify(
              effectiveSelfOperated
                ? usedBatchMode
                  ? `已批量发布 ${count} 个自营规格并直接上架生效`
                  : "自营批发商品已直接上架生效"
                : usedBatchMode
                  ? `已批量发布 ${count} 个同款多规格商品并提交平台审核`
                  : hadSeed
                    ? "同款新规格已发布并提交审核"
                    : "批发商品已创建并提交平台审核",
              "success",
            );
          }}
        />
      )}

      {overlay.kind === "mixed" && (
        <MixedBatchPolicyDrawer
          liveUserId={liveUserId}
          merchantId={merchantId}
          policies={mixedPolicies}
          offerDetails={offerDetails}
          hasMoreOffers={hasMore}
          canCreate={canCreateEffective}
          readOnlyReason={
            !canCreate
              ? "当前岗位无新增混批规则权限，仅支持只读查看"
              : !isMerchantActive
                ? "当前店铺非营业状态，混批规则仅支持只读查看"
                : undefined
          }
          onPolicyCreated={() => {
            onNotify("同店混批规则已创建生效", "success");
          }}
          onPublishWithPolicy={(policyId) =>
            onSetOverlay({
              kind: "creating",
              initialMode: "BATCH",
              defaultMixedGroupId: policyId,
            })
          }
          onClose={onCloseOverlay}
        />
      )}

      {overlay.kind === "stock" && (
        <StockAdjustDrawer
          liveUserId={liveUserId}
          product={overlay.product}
          canAdjust={canAdjustStockEffective}
          readOnlyReason={
            !canAdjustStock
              ? "当前岗位无库存调整权限，仅支持只读查看"
              : !isMerchantActive
                ? "当前店铺非营业状态，库存仅支持只读查看"
                : undefined
          }
          onClose={onCloseOverlay}
          onAdjusted={async () => {
            onCloseOverlay();
            await onRefreshProducts?.();
            onNotify("库存调整已生效", "success");
          }}
        />
      )}

      {overlay.kind === "editor" && (
        <QuoteEditor
          liveUserId={liveUserId}
          product={overlay.product}
          initialTab={overlay.initialTab}
          initialDetail={resolveDetail(overlay.product)}
          hasStockAccess={hasOfferInventoryAccess(overlay.product, {
            canReadInventory,
            inventoryKnownIds,
          })}
          canReadInventory={canReadInventory}
          suppliers={suppliers}
          categoryLabel={
            categoryLabelMap.get(overlay.product.category) ??
            formatCategory(overlay.product.category)
          }
          canEdit={canEditEffective}
          readOnlyReason={
            !canEdit
              ? "当前岗位无商品编辑权限，仅支持只读查看"
              : !isMerchantActive
                ? "当前店铺非营业状态，商品与报价仅支持只读查看"
                : undefined
          }
          canClone={canCreateEffective}
          isSelfOperated={effectiveSelfOperated}
          onCloneVariant={() => onCloneVariant(overlay.product)}
          onClose={onCloseOverlay}
          onResubmit={
            overlay.product.status === "REJECTED" ||
            overlay.product.status === "SUSPENDED"
              ? async () => {
                  await onResubmitOne(overlay.product);
                  onCloseOverlay();
                }
              : undefined
          }
          onSaved={() => {
            void onRefreshProducts?.();
            onCloseOverlay();
          }}
          onNotify={onNotify}
        />
      )}

      <Modal
        open={batchRepriceOpen}
        destroyOnHidden
        title={`批量统一调价（已选 ${selectedRowKeys.length} 款）`}
        mask={{ closable: !batchRepriceBusy }}
        closable={!batchRepriceBusy}
        onCancel={() => !batchRepriceBusy && onCloseBatchReprice()}
        footer={
          <Space>
            <Button disabled={batchRepriceBusy} onClick={onCloseBatchReprice}>
              取消
            </Button>
            <Button
              type="primary"
              loading={batchRepriceBusy}
              onClick={async () => {
                const cents = parseYuanToCents(batchRepriceYuan);
                if (cents === null || cents <= 0) {
                  setBatchRepriceError("请输入大于 0 的统一批发单价（元）");
                  return;
                }
                const selectedSet = new Set(selectedRowKeys.map(String));
                const targets = wholesale.filter((item) =>
                  selectedSet.has(item.id),
                );
                if (targets.length === 0) {
                  setBatchRepriceError("请先勾选要调价的商品");
                  return;
                }
                onBatchRepriceBusyChange(true);
                setBatchRepriceError("");
                let okCount = 0;
                let failCount = 0;
                try {
                  for (const item of targets) {
                    const detail = resolveDetail(item);
                    const minOrderQty = Math.max(1, item.minOrderQty ?? 1);
                    const purchaseStep = Math.max(1, item.purchaseStep ?? 1);
                    try {
                      await httpClient.command(
                        "wholesale.reprice",
                        {
                          offerId: item.offerId || item.id,
                          expectedVersion:
                            detail?.version ?? item.offerVersion ?? 1,
                          minOrderQty,
                          purchaseStep,
                          tiers: [
                            { threshold: minOrderQty, unitPriceCents: cents },
                          ],
                        },
                        { surface: "merchant" },
                      );
                      okCount += 1;
                    } catch {
                      failCount += 1;
                    }
                  }
                  await queryClient.invalidateQueries({
                    queryKey: merchantQueryKeys.wholesaleCatalogPrefix(
                      liveUserId,
                      merchantId,
                    ),
                  });
                  await onRefreshProducts?.();
                  onCloseBatchReprice();
                  onClearSelection();
                  onNotify(
                    `批量调价完成：成功 ${okCount} 款${failCount > 0 ? `，失败 ${failCount} 款` : ""}${effectiveSelfOperated ? "（自营商品已实时生效）" : ""}`,
                    failCount > 0 ? "warning" : "success",
                  );
                } finally {
                  onBatchRepriceBusyChange(false);
                }
              }}
            >
              确认批量调价
            </Button>
          </Space>
        }
      >
        <div className="space-y-3 pt-1">
          <Alert
            type="info"
            showIcon
            title={
              effectiveSelfOperated
                ? "自营店铺调价将直接在线生效，不触发停售复审；买家刷新或提交订单时将自动按新价校验。"
                : "将把已选商品统一设为单档批发价（保留各商品原起批量与采购步长），调价后按规则提交复核。"
            }
          />
          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              统一批发单价（元）{" "}
              <em className="not-italic text-status-danger">*</em>
            </span>
            <Input
              prefix="¥"
              inputMode="decimal"
              value={batchRepriceYuan}
              onChange={(e) => setBatchRepriceYuan(e.target.value)}
              placeholder="如 18.50"
              aria-label="批量统一批发单价"
            />
          </label>
          {batchRepriceError && (
            <Alert type="error" showIcon title={batchRepriceError} />
          )}
        </div>
      </Modal>

      <BulkListingImportDrawer
        open={bulkImportOpen}
        merchantId={merchantId}
        initialScene="WHOLESALE"
        defaultCategory={approvedCategories[0] || "GENERAL"}
        canImport={canCreateEffective}
        onClose={onCloseBulkImport}
        onImported={async (res) => {
          onCloseBulkImport();
          onResetToAllFirstPage();
          await onRefreshAll();
          await onRefreshProducts?.();
          onNotify(
            `已批量导入 ${res.createdCount} 款批发商品并提交平台审核`,
            "success",
          );
        }}
      />
    </>
  );
}
