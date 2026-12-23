import { useEffect, useMemo, useState } from "react";
import { Button, Empty, Table, type TableProps } from "antd";
import { ConsoleStatusTag } from "../../components/console/ConsoleStatusTag";
import { CopyId } from "../../components/primitives";
import { ProductThumb } from "../../components/ProductThumb";
import { resolveOrderStatusCode } from "../../domain/orderModel";
import { api } from "../../services/api";
import type { Order, Product } from "../../types";
import { money } from "../../utils/format";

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
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

/** 平台经营看板“最新订单”迷你表格（Ant Design v6 Table + 实时缩略图懒加载）。 */
export function OrderMiniTable({
  orders,
  products = [],
  loading = false,
  error = null,
  onRetry,
}: OrderMiniTableProps) {
  const [lazyThumbs, setLazyThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    if (orders.length === 0) return;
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

  const columns = useMemo<NonNullable<TableProps<Order>["columns"]>>(
    () => [
      {
        title: "商品与单号",
        key: "product",
        render: (_, order) => {
          const orderWithLazy = lazyThumbs[order.id]
            ? { ...order, imageUrl: order.imageUrl ?? lazyThumbs[order.id] }
            : order;
          const thumbProduct = resolveOrderThumbProduct(
            orderWithLazy,
            products,
          );
          return (
            <div className="flex min-w-0 items-center gap-2.5">
              <ProductThumb product={thumbProduct} />
              <div className="min-w-0">
                <div className="max-w-56 truncate text-console font-medium text-ink-primary">
                  {order.lines?.[0]?.title ?? order.item}
                </div>
                <div className="mt-0.5 text-caption text-ink-muted">
                  <CopyId id={order.id} />
                </div>
              </div>
            </div>
          );
        },
      },
      {
        title: "收货客户",
        dataIndex: "buyer",
        key: "buyer",
        render: (buyer: string) => (
          <span className="text-console text-ink-secondary">{buyer}</span>
        ),
      },
      {
        title: "金额",
        dataIndex: "amount",
        key: "amount",
        align: "right",
        render: (amount: number) => (
          <strong className="font-semibold text-ink-primary">
            {money(amount)}
          </strong>
        ),
      },
      {
        title: "状态",
        key: "status",
        render: (_, order) => (
          <ConsoleStatusTag
            domain="order"
            code={resolveOrderStatusCode(order)}
            labelOverride={order.status}
          />
        ),
      },
    ],
    [lazyThumbs, products],
  );

  if (error && orders.length === 0) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={error}
      >
        {onRetry && (
          <Button size="small" onClick={onRetry}>
            重新加载
          </Button>
        )}
      </Empty>
    );
  }

  return (
    <Table<Order>
      columns={columns}
      dataSource={orders}
      rowKey="id"
      size="small"
      loading={loading}
      pagination={false}
      scroll={{ x: "max-content" }}
      locale={{
        emptyText: (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="暂无订单记录"
          />
        ),
      }}
    />
  );
}
