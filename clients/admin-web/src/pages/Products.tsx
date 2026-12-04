import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, PageTitle, formatCategory } from "../components/ui";
import { productStatusLabel } from "../constants/domainLabels";
import { ANONYMOUS_ACCESS, hasPermission, type AccessContext } from "../domain/accessControl";
import { api } from "../services/api";
import type {
  PlatformSection, Product, ProductMode, ProductStatus, SearchSeed, ToastMessage,
} from "../types";
import { CategoryDictionaryModal } from "./products/CategoryDictionaryModal";
import { ProductEditor } from "./products/ProductEditor";
import { ProductInspectionDrawer } from "./products/ProductInspectionDrawer";
import {
  ProductBatchSuspendModal, ProductRejectModal, ProductSuspendModal,
  type ProductActionModalState,
} from "./products/ProductModerationModals";
import { ProductTable } from "./products/ProductTable";
import { buildProductStatusTabs, getProductPageTitle } from "./products/productHelpers";

export { ProductEditor };

export function ProductPage({
  mode, products, isPlatform, merchantId, access = ANONYMOUS_ACCESS,
  memberMerchantIds = [], searchSeed, hasMoreProducts = false, loadingMoreProducts = false,
  onLoadMoreProducts, onSave, onStatus, onProductUpdated, onNotify, onNavigate,
}: {
  mode: ProductMode | "all";
  products: Product[];
  isPlatform: boolean;
  merchantId?: string;
  access?: AccessContext;
  memberMerchantIds?: string[];
  searchSeed?: SearchSeed | null;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  onSave: (product: Product) => void;
  onStatus: (product: Product, status: ProductStatus) => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
  onNavigate: (section: PlatformSection) => void;
}) {
  const modeProducts = useMemo(
    () => products.filter((product) => mode === "all" || product.mode === mode),
    [products, mode],
  );
  const pendingCountInMode = useMemo(
    () => modeProducts.filter((p) => p.status === "PENDING_REVIEW").length,
    [modeProducts],
  );

  const [filter, setFilter] = useState(() => ({
    query: "",
    status: isPlatform && mode !== "all" && pendingCountInMode > 0 ? "待审核" : "全部状态",
    category: "全部类目",
  }));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [actionModal, setActionModal] = useState<ProductActionModalState>(null);
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editor, setEditor] = useState<{ open: boolean; mode: ProductMode }>({
    open: false,
    mode: mode === "wholesale" ? "wholesale" : "clearance",
  });

  const prevModeRef = useRef(mode);
  useEffect(() => {
    if (prevModeRef.current !== mode) {
      prevModeRef.current = mode;
      setSelectedIds(new Set());
      setFilter((prev) => ({
        ...prev,
        status: isPlatform && mode !== "all" && pendingCountInMode > 0 ? "待审核" : "全部状态",
      }));
    }
  }, [mode, isPlatform, pendingCountInMode]);

  useEffect(() => {
    if (!searchSeed) return;
    if (searchSeed.section === "products" || searchSeed.section === mode) {
      setFilter((prev) => ({ ...prev, query: searchSeed.keyword, status: "全部状态" }));
    }
  }, [searchSeed, mode]);

  const detailProduct = useMemo(
    () => (detailId ? (products.find((p) => p.id === detailId) ?? null) : null),
    [detailId, products],
  );

  const canManageCatalog = hasPermission(access, "platform.catalog.manage");
  const categories = Array.from(
    new Set(modeProducts.map((product) => product.category).filter(Boolean)),
  );
  const filtered = modeProducts.filter(
    (product) =>
      (!filter.query ||
        `${product.title}${product.merchantName}${product.category}${formatCategory(product.category)}${product.skuCode ?? ""}`
          .toLowerCase()
          .includes(filter.query.trim().toLowerCase())) &&
      (filter.category === "全部类目" || product.category === filter.category) &&
      (filter.status === "全部状态" || productStatusLabel[product.status] === filter.status),
  );

  const canReviewProduct = (product: Product) => {
    if (memberMerchantIds.includes(product.merchantId)) return false;
    const needed =
      product.mode === "clearance"
        ? "platform.clearance.review"
        : "platform.wholesale.review";
    return hasPermission(access, needed);
  };

  const canSuspendProduct = (product: Product) => {
    if (isPlatform) {
      return canManageCatalog && !memberMerchantIds.includes(product.merchantId);
    }
    return true;
  };

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((item) => selectedIds.has(item.id));

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) filtered.forEach((item) => next.delete(item.id));
      else filtered.forEach((item) => next.add(item.id));
      return next;
    });
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedProducts = useMemo(
    () => modeProducts.filter((p) => selectedIds.has(p.id)),
    [modeProducts, selectedIds],
  );
  const batchApprovable = selectedProducts.filter(
    (p) => isPlatform && p.status === "PENDING_REVIEW" && !p.conditionReviewRequired && canReviewProduct(p),
  );
  const batchSuspendable = selectedProducts.filter(
    (p) => p.status === "PUBLISHED" && canSuspendProduct(p),
  );

  const handleBatchApprove = async () => {
    if (batchApprovable.length === 0) return;
    setBatchBusy(true);
    let ok = 0;
    let failed = 0;
    for (const item of batchApprovable) {
      try {
        const updated = await api.updateProductStatus(item, "PUBLISHED");
        onProductUpdated?.(updated);
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    setBatchBusy(false);
    setSelectedIds(new Set());
    if (ok > 0) {
      onNotify?.(
        failed > 0
          ? `批量审核完成：通过 ${ok} 款，${failed} 款因状态冲突跳过`
          : `已批量审核通过 ${ok} 款商品并同步上架`,
        failed > 0 ? "info" : "success",
      );
    } else {
      onNotify?.("所选商品未能完成审核，请刷新列表重试", "warning");
    }
  };

  const handleBatchSuspend = async (reason: string) => {
    if (batchSuspendable.length === 0) return;
    setBatchBusy(true);
    let ok = 0;
    let failed = 0;
    for (const item of batchSuspendable) {
      try {
        const updated = isPlatform
          ? await api.suspendListingWithReason(item, reason)
          : await api.updateProductStatus(item, "SUSPENDED");
        onProductUpdated?.(updated);
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    setBatchBusy(false);
    setActionModal(null);
    setSelectedIds(new Set());
    if (ok > 0) {
      onNotify?.(
        failed > 0 ? `已下架 ${ok} 款商品，${failed} 款操作失败` : `已批量下架 ${ok} 款商品`,
        "info",
      );
    } else {
      onNotify?.("批量下架未成功，请刷新后重试", "warning");
    }
  };

  const title = getProductPageTitle(isPlatform, mode);
  const openEditor = () =>
    setEditor({ open: true, mode: mode === "wholesale" ? "wholesale" : "clearance" });
  const statusTabs = buildProductStatusTabs(modeProducts);

  return (
    <div className="list-page">
      <PageTitle
        title={title}
        action={
          !isPlatform && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={api.isLive()}
              title={api.isLive() ? "请在商家工作台的「清仓批次」或「商品与报价」发布商品" : undefined}
              onClick={openEditor}
            >
              <Icon name="plus" size={16} />
              {mode === "clearance" ? "发布清仓商品" : "发布批发商品"}
            </button>
          )
        }
      >
        {isPlatform && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canManageCatalog}
            title={canManageCatalog ? undefined : "当前角色无类目管理权限"}
            onClick={() => setCategoryModalOpen(true)}
          >
            <Icon name="clipboard" size={16} />
            类目管理
          </button>
        )}
        {isPlatform && mode !== "all" && (
          <button type="button" className="btn btn-secondary" onClick={() => onNavigate("products")}>
            <Icon name="list" size={16} />
            全部商品
          </button>
        )}
      </PageTitle>

      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={filter.query}
            onChange={(e) => setFilter((prev) => ({ ...prev, query: e.target.value }))}
            placeholder="搜索商品名称、货号、商家或类目"
          />
          {filter.query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => setFilter((prev) => ({ ...prev, query: "" }))}
              aria-label="清空关键词"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={filter.category}
          onChange={(e) => setFilter((prev) => ({ ...prev, category: e.target.value }))}
          aria-label="按商品类目筛选"
        >
          <option value="全部类目">全部类目</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {formatCategory(cat)}
            </option>
          ))}
        </select>
        <span className="filter-spacer" />
      </div>

      {selectedProducts.length > 0 && (
        <div className="batch-action-bar" role="region" aria-label="批量操作栏">
          <span className="batch-count">
            已勾选 <b>{selectedProducts.length}</b> 款商品
          </span>
          <div className="batch-buttons">
            {isPlatform && (
              <button
                type="button"
                className="btn btn-primary btn-xs"
                disabled={batchBusy || batchApprovable.length === 0}
                title={batchApprovable.length === 0 ? "勾选项中没有您可审核通过的待审商品" : undefined}
                onClick={() => void handleBatchApprove()}
              >
                <Icon name="check" size={14} />
                批量审核通过（{batchApprovable.length}）
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={batchBusy || batchSuspendable.length === 0}
              title={batchSuspendable.length === 0 ? "勾选项中没有您可下架的在售商品" : undefined}
              onClick={() => setActionModal({ kind: "batchSuspend" })}
            >
              批量下架（{batchSuspendable.length}）
            </button>
            <button
              type="button"
              className="link-button"
              disabled={batchBusy}
              onClick={() => setSelectedIds(new Set())}
            >
              取消选择
            </button>
          </div>
        </div>
      )}

      <ProductTable
        mode={mode}
        isPlatform={isPlatform}
        status={filter.status}
        statusTabs={statusTabs}
        filtered={filtered}
        selectedIds={selectedIds}
        allFilteredSelected={allFilteredSelected}
        canManageCatalog={canManageCatalog}
        memberMerchantIds={memberMerchantIds}
        hasMoreProducts={hasMoreProducts}
        loadingMoreProducts={loadingMoreProducts}
        canReviewProduct={canReviewProduct}
        onStatusChange={(status) => setFilter((prev) => ({ ...prev, status }))}
        onToggleSelectAll={toggleSelectAll}
        onToggleSelectRow={toggleSelectRow}
        onOpenDetail={setDetailId}
        onStatus={onStatus}
        onOpenReject={(product) => setActionModal({ kind: "reject", product })}
        onOpenSuspend={(product) => setActionModal({ kind: "suspend", product })}
        onLoadMoreProducts={onLoadMoreProducts}
      />

      <ProductInspectionDrawer
        detailProduct={detailProduct}
        isPlatform={isPlatform}
        memberMerchantIds={memberMerchantIds}
        canReviewProduct={canReviewProduct}
        canSuspendProduct={canSuspendProduct}
        onClose={() => setDetailId(null)}
        onApprove={(product) => onStatus(product, "PUBLISHED")}
        onOpenReject={(product) => setActionModal({ kind: "reject", product })}
        onOpenSuspend={(product) => setActionModal({ kind: "suspend", product })}
      />

      {actionModal?.kind === "reject" && (
        <ProductRejectModal
          key={actionModal.product.id}
          product={actionModal.product}
          onClose={() => setActionModal(null)}
          onProductUpdated={onProductUpdated}
          onNotify={onNotify}
        />
      )}

      {actionModal?.kind === "suspend" && (
        <ProductSuspendModal
          key={actionModal.product.id}
          product={actionModal.product}
          onClose={() => setActionModal(null)}
          onProductUpdated={onProductUpdated}
          onNotify={onNotify}
        />
      )}

      {actionModal?.kind === "batchSuspend" && (
        <ProductBatchSuspendModal
          isPlatform={isPlatform}
          count={batchSuspendable.length}
          busy={batchBusy}
          onSubmit={handleBatchSuspend}
          onClose={() => setActionModal(null)}
        />
      )}

      {categoryModalOpen && isPlatform && (
        <CategoryDictionaryModal onClose={() => setCategoryModalOpen(false)} onNotify={onNotify} />
      )}
      {editor.open && !api.isLive() && (
        <ProductEditor
          mode={editor.mode}
          merchantId={merchantId}
          onClose={() => setEditor({ ...editor, open: false })}
          onSave={(product) => {
            onSave(product);
            setEditor({ ...editor, open: false });
          }}
        />
      )}
    </div>
  );
}
