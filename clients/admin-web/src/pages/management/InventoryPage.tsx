import { type AccessContext, ANONYMOUS_ACCESS, hasPermission } from "../../domain/accessControl";
import { useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type { Product, ToastMessage } from "../../types";
import { ModalDialog, PresetReasonPills } from "../../components/Overlays";
import {
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  formatCategory,
  modeLabel,
  money,
} from "../../components/ui";
import { ProductThumb } from "../../components/ProductThumb";
import { buildInventoryKpiSummary } from "../../domain/managementConsole";

const STOCK_REASON_PRESETS = [
  "日常入库补货",
  "线下出库核减",
  "盘点损溢校准",
  "退货验收入库",
];

export function InventoryPage({
  products,
  access = ANONYMOUS_ACCESS,
  hasMoreProducts = false,
  loadingMoreProducts = false,
  onLoadMoreProducts,
  onProductUpdated,
  onNotify,
}: {
  products: Product[];
  merchantId?: string;
  access?: AccessContext;
  hasMoreProducts?: boolean;
  loadingMoreProducts?: boolean;
  onLoadMoreProducts?: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [modeTab, setModeTab] = useState<"all" | "wholesale" | "clearance">(
    "all",
  );
  const [query, setQuery] = useState("");
  const [stockFilter, setStockFilter] = useState("全部库存");

  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustDir, setAdjustDir] = useState<"add" | "sub">("add");
  const [adjustQty, setAdjustQty] = useState("10");
  const [adjustReason, setAdjustReason] = useState(STOCK_REASON_PRESETS[0]);
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustError, setAdjustError] = useState("");

  const canAdjust =
    hasPermission(access, "merchant.inventory.adjust");

  const warningLine = api.isLive() ? 5 : 50;
  const scopedProducts = products.filter(
    (item) => modeTab === "all" || item.mode === modeTab,
  );
  const visible = scopedProducts.filter((product) => {
    if (
      query &&
      !`${product.title}${product.skuCode ?? ""}${product.id}${formatCategory(product.category)}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    ) {
      return false;
    }
    if (
      stockFilter === "库存预警" &&
      (product.stockRestricted || product.stock > warningLine)
    ) {
      return false;
    }
    if (
      stockFilter === "库存充足" &&
      (product.stockRestricted || product.stock <= warningLine)
    ) {
      return false;
    }
    return true;
  });

  const kpi = buildInventoryKpiSummary({
    products,
    modeTab,
    warningLine,
    hasMoreProducts,
  });

  const openAdjustModal = (product: Product) => {
    setAdjustError("");
    setAdjustDir("add");
    setAdjustQty(product.mode === "clearance" ? "1" : "10");
    setAdjustReason(STOCK_REASON_PRESETS[0]);
    setAdjustTarget(product);
  };

  const parsedQty = Math.max(0, Math.floor(Number(adjustQty) || 0));
  const signedDelta = adjustDir === "add" ? parsedQty : -parsedQty;
  const previewStock = adjustTarget
    ? Math.max(0, adjustTarget.stock + signedDelta)
    : 0;

  const submitAdjustInventory = async (event: FormEvent) => {
    event.preventDefault();
    if (!adjustTarget) return;
    if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
      setAdjustError("请输入大于 0 的整数调整数量");
      return;
    }
    if (adjustDir === "sub" && parsedQty > adjustTarget.stock) {
      setAdjustError(`核减数量不能超过当前可售库存（${adjustTarget.stock}）`);
      return;
    }
    const quotaOnly = adjustTarget.mode === "clearance" || adjustTarget.stockSource === "DROPSHIP";
    if (adjustDir === "add" && quotaOnly && parsedQty > (adjustTarget.refundRestockQuota ?? 0)) {
      setAdjustError("回补数量超过本商品的退款返仓额度");
      return;
    }
    if (!adjustReason.trim()) {
      setAdjustError("请填写库存盘点或调整原因");
      return;
    }
    setAdjustBusy(true);
    setAdjustError("");
    try {
      const updated = await api.adjustInventory(
        adjustTarget,
        signedDelta,
        adjustReason,
      );
      onProductUpdated?.(updated);
      onNotify?.(
        `「${updated.title}」库存已${adjustDir === "add" ? `增加 ${parsedQty}` : `核减 ${parsedQty}`}，当前可售 ${updated.stock}`,
        "success",
      );
      setAdjustTarget(null);
    } catch (cause) {
      setAdjustError(
        cause instanceof Error ? cause.message : "库存调整失败，请重试",
      );
    } finally {
      setAdjustBusy(false);
    }
  };

  return (
    <div className="list-page">
      <PageTitle title="库存与预警管理" />
      {kpi.partialNotice && (
        <div className="section-tip tip-orange section-tip-bar" role="status">
          <div className="section-tip-body">
            <Icon name="alert" size={16} />
            <span>{kpi.partialNotice}</span>
          </div>
          {onLoadMoreProducts && (
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreProducts}
              onClick={onLoadMoreProducts}
            >
              {loadingMoreProducts ? "正在加载…" : "立即加载更多商品"}
            </button>
          )}
        </div>
      )}
      <div className="inventory-cards">
        <div>
          <span>可售库存总量</span>
          <b>
            {kpi.allRestricted ? "—" : kpi.availableStock.toLocaleString()}
          </b>
          {kpi.availableStockNote && <small>{kpi.availableStockNote}</small>}
        </div>
        <div>
          <span>低库存预警</span>
          <b
            className={
              !kpi.allRestricted && kpi.lowStockWarnings > 0
                ? "warn-text"
                : undefined
            }
          >
            {kpi.allRestricted ? "—" : kpi.lowStockWarnings}
          </b>
          <small>{kpi.lowStockNote}</small>
        </div>
        <div>
          <span>{kpi.managedCountTitle}</span>
          <b>{kpi.managedCountDisplay}</b>
          <small>{kpi.managedCountNote}</small>
        </div>
        <div>
          <span>累计已售</span>
          <b>{kpi.allRestricted ? "—" : kpi.totalSold.toLocaleString()}</b>
          {kpi.totalSoldNote && <small>{kpi.totalSoldNote}</small>}
        </div>
      </div>

      <div className="table-card">
        <div className="table-tabs large-tabs">
          {[
            {
              key: "all" as const,
              label: "全部商品",
              count: kpi.allTabCountDisplay,
            },
            {
              key: "wholesale" as const,
              label: "批发商品",
              count: String(kpi.wholesaleCount),
            },
            {
              key: "clearance" as const,
              label: "清仓批次",
              count: String(kpi.clearanceCount),
            },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              className={modeTab === item.key ? "active" : ""}
              onClick={() => setModeTab(item.key)}
            >
              {item.label} <em>{item.count}</em>
            </button>
          ))}
        </div>

        <div className="filter-bar inner-filter">
          <div className="filter-search">
            <Icon name="search" size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索货号、商品名称或类目"
            />
            {query && (
              <button
                type="button"
                className="quick-search-clear"
                onClick={() => setQuery("")}
                aria-label="清空搜索"
              >
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
          <select
            value={stockFilter}
            onChange={(event) => setStockFilter(event.target.value)}
            aria-label="按库存水位筛选"
          >
            <option value="全部库存">全部库存水位</option>
            <option value="库存预警">低库存预警（≤{warningLine}）</option>
            <option value="库存充足">库存充足</option>
          </select>
        </div>

        <div className="data-table inventory-table">
          <div className="data-thead">
            <span>商品信息</span>
            <span>参考价格</span>
            <span>销售规则 / 仓源</span>
            <span>可售库存</span>
            <span>预警线</span>
            <span>状态</span>
            <span>操作</span>
          </div>
          {visible.map((product) => {
            const isDropship = product.stockSource === "DROPSHIP";
            const isTakeAll =
              product.mode === "clearance" && product.saleMode === "TAKE_ALL";
            const disableReason = product.stockRestricted
              ? "当前账号无库存读取与盘点权限"
              : !canAdjust
                ? "当前账号无库存盘点调整权限"
                : isDropship && !product.refundRestockQuota
                  ? "代发商品由合作供应商管理库存"
                  : isTakeAll && !product.refundRestockQuota
                    ? "整批买断清仓批次固定为 1 批，不支持增减件数"
                    : undefined;
            return (
              <div className="data-tr" key={product.id}>
                <span className="product-info-cell">
                  <ProductThumb product={product} />
                  <span>
                    <b>{product.title}</b>
                    <small>
                      {modeLabel[product.mode]} ·{" "}
                      {formatCategory(product.category)}
                      {product.skuCode ? ` · ${product.skuCode}` : ""}
                    </small>
                  </span>
                </span>
                <span>
                  <strong className="price-text">{money(product.price)}</strong>
                  <small>
                    {product.mode === "wholesale" ? "阶梯起步价" : "清仓价"}
                  </small>
                </span>
                <span>
                  <b>
                    {product.mode === "wholesale"
                      ? `${product.minOrderQty ?? 1}${product.unit ?? "件"}起批 · 步进 ${product.purchaseStep ?? 1}`
                      : product.saleMode === "TAKE_ALL"
                        ? "整批买断"
                        : "按件清仓"}
                  </b>
                  <small>{isDropship ? "合作供应商代发" : "商家自营仓"}</small>
                </span>
                <span>
                  {product.stockRestricted ? (
                    <>
                      <b className="muted-text">—</b>
                      <small>无库存权限</small>
                    </>
                  ) : (
                    <>
                      <b
                        className={
                          product.stock <= warningLine ? "warning-text" : ""
                        }
                      >
                        {product.stock.toLocaleString()}
                      </b>
                      <small>已售 {product.sold.toLocaleString()} · 可返仓 {product.refundRestockQuota ?? 0}</small>
                      {!!product.frozenLegacyRestockQuota && <small>旧额度待运营核实 {product.frozenLegacyRestockQuota}</small>}
                    </>
                  )}
                </span>
                <span>{warningLine}</span>
                <span>
                  <StatusBadge status={product.status} />
                </span>
                <span className="row-actions">
                  <button
                    type="button"
                    className="link-button"
                    disabled={Boolean(disableReason)}
                    title={disableReason}
                    onClick={() => openAdjustModal(product)}
                  >
                    调整库存
                  </button>
                </span>
              </div>
            );
          })}
        </div>
        {visible.length === 0 && (
          <EmptyState
            title="没有匹配的库存商品"
            desc={
              kpi.isPartial
                ? `当前已加载的 ${kpi.loadedTotalCount} 款商品中暂无匹配项，可点击「加载更多商品」继续排查后续分页`
                : "调整板块标签、关键词或库存筛选条件试试"
            }
          />
        )}
        {hasMoreProducts && onLoadMoreProducts && (
          <div className="table-load-more-bar">
            <span className="muted-text">
              已加载 {kpi.loadedTotalCount} 款商品，仍有更多未加载
            </span>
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

      <ModalDialog
        open={Boolean(adjustTarget)}
        dirty={Boolean(
          adjustTarget &&
            (adjustQty !== (adjustTarget.mode === "clearance" ? "1" : "10") ||
              adjustReason.trim() !== STOCK_REASON_PRESETS[0]),
        )}
        busy={adjustBusy}
        title={
          adjustTarget ? `调整商品库存 · ${adjustTarget.title}` : "调整库存"
        }
        subtitle={
          adjustTarget ? (
            <span>
              库存编号 <CopyId id={adjustTarget.stockId ?? adjustTarget.id} /> ·
              当前可售 <b>{adjustTarget.stock}</b> {adjustTarget.unit ?? "件"}
            </span>
          ) : undefined
        }
        onClose={() => !adjustBusy && setAdjustTarget(null)}
      >
        {adjustTarget && (
          <form onSubmit={submitAdjustInventory}>
            <div className="segmented modal-segmented">
              <button
                type="button"
                className={adjustDir === "add" ? "selected" : ""}
                onClick={() => {
                  setAdjustDir("add");
                  if (adjustReason === "线下出库核减") {
                    setAdjustReason("日常入库补货");
                  }
                }}
              >
                + 入库增加
              </button>
              <button
                type="button"
                disabled={adjustTarget.stockSource === "DROPSHIP" || adjustTarget.saleMode === "TAKE_ALL"}
                className={adjustDir === "sub" ? "selected" : ""}
                onClick={() => {
                  setAdjustDir("sub");
                  if (adjustReason === "日常入库补货") {
                    setAdjustReason("线下出库核减");
                  }
                }}
              >
                - 出库核减
              </button>
            </div>

            <div className="form-grid mt-14">
              <label className="form-field">
                <span>
                  {adjustDir === "add" ? "入库增加数量" : "出库核减数量"}{" "}
                  <em>*</em>
                </span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(e.target.value)}
                />
              </label>
              <div className="form-field">
                <span>调整后预计可售库存</span>
                <div className="stock-preview-pill">
                  <span>{adjustTarget.stock}</span>
                  <Icon name="arrow" size={14} />
                  <strong>{previewStock}</strong>
                  <small>{adjustTarget.unit ?? "件"}</small>
                </div>
              </div>
            </div>

            <div className="mt-14">
              <PresetReasonPills
                options={STOCK_REASON_PRESETS}
                value={adjustReason}
                onSelect={setAdjustReason}
                label="盘点事由："
              />
              <label className="form-field mt-10">
                <span>
                  调整原因说明 <em>*</em>
                </span>
                <input
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="例如：日常到货入库补货"
                />
              </label>
            </div>

            {adjustError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{adjustError}</span>
              </div>
            )}

            <div className="modal-form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={adjustBusy}
                onClick={() => setAdjustTarget(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={adjustBusy}
              >
                {adjustBusy ? "提交保存中…" : "确认更新库存"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}
