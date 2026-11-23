import { useState } from "react";
import { api } from "../../services/api";
import type {
  Product,
  ToastMessage,
} from "../../types";
import {
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  money,
} from "../../components/ui";
import { ProductThumb } from "../../components/ProductThumb";

export function InventoryPage({
  products,
}: {
  products: Product[];
  merchantId?: string;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [query, setQuery] = useState("");
  const [stockFilter, setStockFilter] = useState("全部库存");
  const warningLine = api.isLive() ? 5 : 100;
  const wholesale = products.filter((item) => item.mode === "wholesale");
  const visible = wholesale.filter((product) => {
    if (
      query &&
      !`${product.title}${product.skuCode ?? ""}${product.id}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
      return false;
    if (stockFilter === "库存预警" && product.stock > warningLine) return false;
    if (stockFilter === "库存充足" && product.stock <= warningLine)
      return false;
    return true;
  });
  const available = wholesale.reduce((sum, product) => sum + product.stock, 0);
  const warnings = wholesale.filter(
    (product) => product.stock <= warningLine,
  ).length;
  return (
    <div className="list-page">
      <PageTitle title="库存总览" />
      <div className="inventory-cards">
        <div>
          <span>可售库存总量</span>
          <b>{available.toLocaleString()}</b>
          <small>现货可售</small>
        </div>
        <div>
          <span>低库存预警</span>
          <b className="warn-text">{warnings}</b>
          <small>低于或等于 {warningLine} 件</small>
        </div>
        <div>
          <span>在管规格数</span>
          <b>
            {wholesale.reduce(
              (sum, product) => sum + (product.skuCount ?? 0),
              0,
            )}
          </b>
          <small>批发商品规格</small>
        </div>
        <div>
          <span>待审核商品</span>
          <b className="danger-text">
            {
              wholesale.filter((product) => product.status === "PENDING_REVIEW")
                .length
            }
          </b>
          <small>平台审核中</small>
        </div>
      </div>
      <div className="table-card">
        <div className="filter-bar inner-filter">
          <div className="filter-search">
            <Icon name="search" size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索货号、商品名称"
            />
          </div>
          <select
            value={stockFilter}
            onChange={(event) => setStockFilter(event.target.value)}
          >
            <option>全部库存</option>
            <option>库存预警</option>
            <option>库存充足</option>
          </select>
        </div>
        <div className="data-table inventory-table">
          <div className="data-thead">
            <span>商品信息</span>
            <span>起始批发价</span>
            <span>起批门槛</span>
            <span>可售库存</span>
            <span>安全库存线</span>
            <span>状态</span>
          </div>
          {visible.map((product) => (
            <div className="data-tr" key={product.id}>
              <span className="product-info-cell">
                <ProductThumb product={product} />
                <span>
                  <b>{product.title}</b>
                  <small>
                    <CopyId id={product.id} />
                  </small>
                </span>
              </span>
              <span>
                <strong className="price-text">{money(product.price)}</strong>
                <small>阶梯起步价</small>
              </span>
              <span>
                {product.minOrderQty} 件起批 · 步进 {product.purchaseStep}
              </span>
              <span>
                <b
                  className={
                    product.stock <= warningLine ? "warning-text" : ""
                  }
                >
                  {product.stock.toLocaleString()}
                </b>
                <small>已售 {product.sold.toLocaleString()}</small>
              </span>
              <span>{warningLine}</span>
              <span>
                <StatusBadge status={product.status} />
              </span>
            </div>
          ))}
        </div>
        {visible.length === 0 && (
          <EmptyState title="没有匹配的库存商品" desc="调整关键词或库存筛选试试" />
        )}
      </div>
    </div>
  );
}
