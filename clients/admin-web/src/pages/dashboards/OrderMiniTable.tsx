import { useEffect, useState } from "react";
import { api } from "../../services/api";
import type { Order, Product } from "../../types";
import { ProductThumb } from "../../components/ProductThumb";
import { CopyId, StatusBadge, money } from "../../components/ui";

/** 为平台最新订单行匹配对应的商品缩略图模型（缺失时回退构造占位商品）。 */
export function resolveOrderThumbProduct(
  order: Order,
  products: readonly Product[],
): Product {
  const firstLine = order.lines?.[0];
  const matched = products.find(
    (product) =>
      (firstLine?.listingId && product.listingId === firstLine.listingId) ||
      (firstLine?.stockId && product.id === firstLine.stockId) ||
      (firstLine?.title && product.title === firstLine.title),
  );
  if (matched) {
    return order.imageUrl && !matched.imageUrl
      ? { ...matched, imageUrl: order.imageUrl }
      : matched;
  }
  return {
    id: order.id,
    title: firstLine?.title ?? order.item,
    mode: order.mode,
    status: "PUBLISHED",
    merchantId: order.merchantId ?? "",
    merchantName: order.merchant,
    category: "GENERAL",
    price: order.amount,
    stock: 1,
    sold: 0,
    updatedAt: order.createdAt,
    cover: (firstLine?.title ?? order.item).slice(0, 1) || "品",
    accent: order.mode === "wholesale" ? "blue" : "orange",
    imageUrl: order.imageUrl,
  };
}

export interface OrderMiniTableProps {
  orders: Order[];
  products?: Product[];
}

/** 平台经营看板“最新订单”迷你表格（含实时模式缩略图懒加载）。 */
export function OrderMiniTable({ orders, products = [] }: OrderMiniTableProps) {
  const [lazyThumbs, setLazyThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!api.isLive() || orders.length === 0) return;
    let cancelled = false;
    for (const order of orders.slice(0, 5)) {
      if (!order.evidenceId || order.imageUrl) continue;
      const firstLine = order.lines?.[0];
      const matched = products.find(
        (product) =>
          (firstLine?.listingId && product.listingId === firstLine.listingId) ||
          (firstLine?.stockId && product.id === firstLine.stockId) ||
          (firstLine?.title && product.title === firstLine.title),
      );
      if (matched?.imageUrl) continue;
      if (lazyThumbs[order.id]) continue;
      void api
        .fetchOrderMediaObjectUrl(order.id, order.evidenceId)
        .then((url) => {
          if (!cancelled && url) {
            setLazyThumbs((prev) => ({ ...prev, [order.id]: url }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [orders, products, lazyThumbs]);

  return (
    <div className="mini-order-table">
      <div className="table-head">
        <span>商品与单号</span>
        <span>收货客户</span>
        <span>金额</span>
        <span>状态</span>
      </div>
      {orders.map((order) => {
        const orderWithLazy = lazyThumbs[order.id]
          ? { ...order, imageUrl: order.imageUrl ?? lazyThumbs[order.id] }
          : order;
        const thumbProduct = resolveOrderThumbProduct(orderWithLazy, products);
        return (
          <div className="table-row" key={order.id}>
            <span className="mini-order-product">
              <ProductThumb product={thumbProduct} />
              <span>
                <b>{order.lines?.[0]?.title ?? order.item}</b>
                <CopyId id={order.id} />
              </span>
            </span>
            <span className="mini-order-buyer">{order.buyer}</span>
            <strong>{money(order.amount)}</strong>
            <StatusBadge status={order.status} />
          </div>
        );
      })}
      {orders.length === 0 && (
        <div className="empty-inline">暂无成交订单记录</div>
      )}
    </div>
  );
}
