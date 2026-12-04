import { ProductThumb } from "../../components/ProductThumb";
import {
  Avatar,
  EmptyState,
  SellerTypeBadge,
  StatusBadge,
  formatCategory,
  modeLabel,
  money,
} from "../../components/ui";
import { resolveClearanceLotState } from "../../domain/clearanceValidity";
import type { Product, ProductMode, ProductStatus } from "../../types";

export function ProductTable({
  mode,
  isPlatform,
  status,
  statusTabs,
  filtered,
  selectedIds,
  allFilteredSelected,
  canManageCatalog,
  memberMerchantIds,
  hasMoreProducts,
  loadingMoreProducts,
  canReviewProduct,
  onStatusChange,
  onToggleSelectAll,
  onToggleSelectRow,
  onOpenDetail,
  onStatus,
  onOpenReject,
  onOpenSuspend,
  onLoadMoreProducts,
}: {
  mode: ProductMode | "all";
  isPlatform: boolean;
  status: string;
  statusTabs: Array<{ key: string; label: string; count: number }>;
  filtered: Product[];
  selectedIds: Set<string>;
  allFilteredSelected: boolean;
  canManageCatalog: boolean;
  memberMerchantIds: string[];
  hasMoreProducts: boolean;
  loadingMoreProducts: boolean;
  canReviewProduct: (product: Product) => boolean;
  onStatusChange: (nextStatus: string) => void;
  onToggleSelectAll: () => void;
  onToggleSelectRow: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onStatus: (product: Product, status: ProductStatus) => void;
  onOpenReject: (product: Product) => void;
  onOpenSuspend: (product: Product) => void;
  onLoadMoreProducts?: () => void;
}) {
  return (
    <div className="table-card">
      <div className="table-toolbar">
        <div className="table-tabs">
          {statusTabs.map((item) => (
            <button
              type="button"
              key={item.key}
              className={status === item.key ? "active" : ""}
              onClick={() => onStatusChange(item.key)}
            >
              {item.label} <em>{item.count}</em>
            </button>
          ))}
        </div>
        <div className="table-actions">
          <span>当前筛选 {filtered.length} 款商品</span>
        </div>
      </div>
      <div className="data-table product-table">
        <div className="data-thead">
          <span className="check-cell">
            <input
              type="checkbox"
              checked={allFilteredSelected}
              onChange={onToggleSelectAll}
              aria-label="全选当前列表商品"
            />
          </span>
          <span>商品信息</span>
          <span>{isPlatform ? "所属商家" : "销售模式"}</span>
          <span>{mode === "wholesale" ? "起批 / 单价" : "参考价格"}</span>
          <span>可售 / 已售</span>
          <span>状态</span>
          <span>更新时间</span>
          <span>操作</span>
        </div>
        {filtered.map((product) => {
          const reviewAllowed = canReviewProduct(product);
          const selfOwned = memberMerchantIds.includes(product.merchantId);
          const checked = selectedIds.has(product.id);
          return (
            <div
              className={`data-tr ${checked ? "is-row-selected" : ""}`}
              key={product.id}
            >
              <span className="check-cell">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggleSelectRow(product.id)}
                  aria-label={`选择${product.title}`}
                />
              </span>
              <span className="product-info-cell">
                <ProductThumb product={product} />
                <span>
                  <b>{product.title}</b>
                  <small>
                    {formatCategory(product.category)} ·{" "}
                    {modeLabel[product.mode]}
                    {product.skuCode ? ` · ${product.skuCode}` : ""}
                    {product.stockSource === "DROPSHIP" ? " · 代发" : ""}
                  </small>
                </span>
              </span>
              <span>
                {isPlatform ? (
                  <span className="merchant-inline">
                    <Avatar text={product.merchantName} />
                    <span className="merchant-inline-name">
                      {product.merchantName}
                    </span>
                    <SellerTypeBadge sellerType={product.sellerType} />
                  </span>
                ) : product.mode === "clearance" ? (
                  product.saleMode === "TAKE_ALL" ? (
                    "整批打包"
                  ) : (
                    "按件销售"
                  )
                ) : (
                  "阶梯批发"
                )}
              </span>
              <span>
                {product.mode === "wholesale" ? (
                  <>
                    <strong className="price-text">
                      {money(product.price)}
                    </strong>
                    <small>
                      {product.minOrderQty ?? 1}
                      {product.unit ?? "件"}起批
                    </small>
                  </>
                ) : (
                  <>
                    <strong className="price-text">
                      {money(product.price)}
                    </strong>
                    <small>
                      {product.saleMode === "TAKE_ALL" ? "整批打包价" : "单件价"}
                    </small>
                  </>
                )}
              </span>
              <span>
                {product.stockRestricted ? (
                  <>
                    <b className="muted-text">—</b>
                    <small>无库存权限</small>
                  </>
                ) : (
                  <>
                    <b>{product.stock.toLocaleString()}</b>
                    <small>已售 {product.sold.toLocaleString()}</small>
                  </>
                )}
              </span>
              <span>
                <StatusBadge
                  status={
                    product.mode === "clearance" &&
                    resolveClearanceLotState({
                      listingState: product.status,
                      effectiveState: product.effectiveState,
                      expired: product.expired,
                      expiresAtIso: product.expiresAtIso,
                    }).effectiveState === "EXPIRED"
                      ? "已过期"
                      : product.status
                  }
                />
                {product.reason && product.status !== "PUBLISHED" && (
                  <small className="warning-text">{product.reason}</small>
                )}
              </span>
              <span className="muted-text">{product.updatedAt}</span>
              <span className="row-actions">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => onOpenDetail(product.id)}
                >
                  查看详情
                </button>
                {isPlatform && product.status === "PENDING_REVIEW" && (
                  <>
                    <button
                      type="button"
                      className="link-button link-green"
                      disabled={!reviewAllowed}
                      title={
                        selfOwned
                          ? "不能审核所属商家的商品"
                          : !reviewAllowed
                            ? "当前账号无对应板块商品审核权限"
                            : undefined
                      }
                      onClick={() =>
                        product.conditionReviewRequired
                          ? onOpenDetail(product.id)
                          : onStatus(product, "PUBLISHED")
                      }
                    >
                      {product.conditionReviewRequired ? "核实找回件成色" : "通过"}
                    </button>
                    <button
                      type="button"
                      className="link-button link-red"
                      disabled={!reviewAllowed}
                      title={
                        selfOwned
                          ? "不能驳回所属商家的商品"
                          : !reviewAllowed
                            ? "当前账号无对应板块商品审核权限"
                            : undefined
                      }
                      onClick={() => onOpenReject(product)}
                    >
                      驳回
                    </button>
                  </>
                )}
                {isPlatform && product.status === "PUBLISHED" && (
                  <button
                    type="button"
                    className="link-button link-red"
                    disabled={!canManageCatalog || selfOwned}
                    title={
                      selfOwned
                        ? "不能以平台身份下架所属商家商品"
                        : !canManageCatalog
                          ? "无商品管理权限"
                          : undefined
                    }
                    onClick={() => onOpenSuspend(product)}
                  >
                    下架
                  </button>
                )}
                {!isPlatform && product.status === "PUBLISHED" && (
                  <button
                    type="button"
                    className="link-button link-red"
                    onClick={() => onStatus(product, "SUSPENDED")}
                  >
                    下架
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {filtered.length === 0 && (
        <EmptyState
          title="没有找到匹配商品"
          desc="试试切换状态标签或修改关键词"
        />
      )}
      {hasMoreProducts && onLoadMoreProducts && (
        <div className="table-load-more-bar">
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            disabled={loadingMoreProducts}
            onClick={onLoadMoreProducts}
          >
            {loadingMoreProducts ? "正在加载…" : "加载更多商品"}
          </button>
        </div>
      )}
    </div>
  );
}
