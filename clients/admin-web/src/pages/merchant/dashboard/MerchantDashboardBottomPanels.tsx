import { useMemo } from "react";
import { ArrowRightOutlined } from "@ant-design/icons";
import { Button, Card, Col, Empty, Row, Table, Tag, type TableProps } from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId } from "../../../components/primitives";
import {
  isQuotaOnlyRestock,
  isTakeAllClearance,
} from "../../../domain/managementConsole";
import {
  resolveDashboardOrderVisualProduct,
  type MerchantStockAlertState,
} from "../../../domain/merchantStockAlert";
import { formatMoneyYuan } from "../../../domain/money";
import {
  isOrderMerchantPendingShipment,
  resolveOrderStatusCode,
} from "../../../domain/orderModel";
import type { Order, Product, Quote, Section } from "../../../types";
import { formatDashboardQuoteMeta } from "./merchantDashboardModel";

const DISABLED_PANEL_LINK_CLASS = "!text-ink-placeholder !cursor-not-allowed";

export interface MerchantDashboardBottomPanelsProps {
  products: Product[];
  orders: Order[];
  pendingQuotes: Quote[];
  pendingQuoteCount: number | null;
  stockAlert: MerchantStockAlertState;
  clearanceEnabled?: boolean;
  canOrders: boolean;
  canShipOrders?: boolean;
  canQuotes: boolean;
  canInventory: boolean;
  canAdjustInventory?: boolean;
  ordersLoading?: boolean;
  loadingMoreProducts: boolean;
  onLoadMoreProducts?: () => void;
  onNavigate: (section: Section) => void;
}

/** 商家经营看板底部三栏面板：最近订单（Antd Table）、待处理询价与库存预警。 */
export function MerchantDashboardBottomPanels({
  products,
  orders,
  pendingQuotes,
  pendingQuoteCount,
  stockAlert,
  clearanceEnabled = true,
  canOrders,
  canShipOrders = true,
  canQuotes,
  canInventory,
  canAdjustInventory = true,
  ordersLoading = false,
  loadingMoreProducts,
  onLoadMoreProducts,
  onNavigate,
}: MerchantDashboardBottomPanelsProps) {
  const orderColumns = useMemo<NonNullable<TableProps<Order>["columns"]>>(
    () => [
      {
        title: "订单编号",
        dataIndex: "id",
        key: "id",
        render: (id: string) => <CopyId id={id} />,
      },
      {
        title: "商品信息",
        key: "item",
        render: (_, order) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <MerchantProductVisual
              product={resolveDashboardOrderVisualProduct(order, products)}
              size="sm"
              className="h-9 w-9 shrink-0 flex-none"
            />
            <div className="min-w-0 flex-1">
              <div className="max-w-48 truncate text-console font-semibold text-ink-primary">
                {order.item}
              </div>
              <div className="truncate text-caption text-ink-muted">
                {order.buyer}
              </div>
            </div>
          </div>
        ),
      },
      {
        title: "金额",
        dataIndex: "amount",
        key: "amount",
        align: "right",
        render: (amount: number) => (
          <strong className="font-semibold text-ink-primary">
            {formatMoneyYuan(amount)}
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
      {
        title: "操作",
        key: "action",
        align: "right",
        render: (_, order) => (
          <Button
            type="link"
            size="small"
            disabled={!canOrders}
            className={!canOrders ? DISABLED_PANEL_LINK_CLASS : undefined}
            onClick={() => onNavigate("orders")}
          >
            {canShipOrders && isOrderMerchantPendingShipment(order)
              ? "去发货"
              : "查看"}
          </Button>
        ),
      },
    ],
    [canOrders, canShipOrders, onNavigate, products],
  );

  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={clearanceEnabled ? 12 : 16}>
        <Card
          title="最近订单"
          className="h-full border-line shadow-card"
          extra={
            <Button
              type="link"
              size="small"
              disabled={!canOrders}
              className={!canOrders ? DISABLED_PANEL_LINK_CLASS : undefined}
              title={canOrders ? undefined : "当前岗位无订单访问权限"}
              onClick={() => onNavigate("orders")}
            >
              全部订单 <ArrowRightOutlined />
            </Button>
          }
        >
          <Table<Order>
            columns={orderColumns}
            dataSource={orders.slice(0, 5)}
            rowKey="id"
            size="small"
            loading={ordersLoading}
            pagination={false}
            scroll={{ x: "max-content" }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    <div className="space-y-1 py-1">
                      <div className="text-console font-medium text-ink-secondary">
                        {canOrders ? "暂无订单" : "无订单读取权限"}
                      </div>
                      <div className="text-dense text-ink-muted">
                        {canOrders
                          ? "订单生成后会展示在这里"
                          : "当前岗位未授权读取订单列表"}
                      </div>
                    </div>
                  }
                />
              ),
            }}
          />
        </Card>
      </Col>

      {clearanceEnabled && (
        <Col xs={24} md={12} xl={6}>
          <Card
            title={`待处理询价 (${canQuotes && pendingQuoteCount !== null ? pendingQuoteCount : "—"})`}
            className="h-full border-line shadow-card"
            extra={
              <Button
                type="link"
                size="small"
                disabled={!canQuotes}
                className={!canQuotes ? DISABLED_PANEL_LINK_CLASS : undefined}
                title={canQuotes ? undefined : "当前岗位无询盘访问权限"}
                onClick={() => onNavigate("quotes")}
              >
                全部询盘 <ArrowRightOutlined />
              </Button>
            }
          >
            {pendingQuotes.length > 0 ? (
              <div className="space-y-2.5">
                {pendingQuotes.slice(0, 4).map((quote) => (
                  <button
                    type="button"
                    key={quote.id}
                    disabled={!canQuotes}
                    onClick={() => onNavigate("quotes")}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-line bg-canvas-subtle px-3 py-2.5 text-left transition hover:border-brand-merchant-border hover:bg-brand-merchant-soft disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-console font-semibold text-ink-primary">
                        {quote.product}
                      </div>
                      <div className="mt-0.5 truncate text-caption text-ink-muted">
                        {formatDashboardQuoteMeta(quote)}
                      </div>
                    </div>
                    <Tag color="orange" variant="filled" className="m-0 shrink-0">
                      去报价
                    </Tag>
                  </button>
                ))}
              </div>
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  <div className="space-y-1 py-1">
                    <div className="text-console font-medium text-ink-secondary">
                      {canQuotes ? "暂无待处理询价" : "无询盘读取权限"}
                    </div>
                    <div className="text-dense text-ink-muted">
                      {canQuotes
                        ? "新的客户询价会显示在这里"
                        : "当前岗位未授权读取客户询盘"}
                    </div>
                  </div>
                }
              />
            )}
          </Card>
        </Col>
      )}

      <Col xs={24} md={clearanceEnabled ? 12 : 24} xl={clearanceEnabled ? 6 : 8}>
        <Card
          title={`库存预警 (${stockAlert.headerCount})`}
          className="h-full border-line shadow-card"
          extra={
            <Button
              type="link"
              size="small"
              disabled={!canInventory}
              className={!canInventory ? DISABLED_PANEL_LINK_CLASS : undefined}
              title={canInventory ? undefined : "当前岗位无库存访问权限"}
              onClick={() => onNavigate("inventory")}
            >
              库存明细 <ArrowRightOutlined />
            </Button>
          }
        >
          {stockAlert.items.length > 0 ? (
            <div className="space-y-2.5">
              {stockAlert.items.map((product) => {
                const canReplenish =
                  canAdjustInventory && !isQuotaOnlyRestock(product);
                const unitLabel =
                  product.unit?.trim() ||
                  (isTakeAllClearance(product)
                    ? "批"
                    : product.assets?.[0]?.unit?.trim()) ||
                  "件";
                return (
                  <button
                    type="button"
                    key={product.id}
                    disabled={!canInventory}
                    onClick={() => onNavigate("inventory")}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-canvas-subtle px-3 py-2 text-left transition hover:border-brand-merchant-border hover:bg-brand-merchant-soft disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <MerchantProductVisual
                      product={product}
                      size="sm"
                      className="h-9 w-9 shrink-0 flex-none"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-console font-semibold text-ink-primary">
                        {product.title}
                      </div>
                      <div className="mt-0.5 text-caption text-ink-muted">
                        当前可售{" "}
                        <strong className="text-status-danger">
                          {product.stock.toLocaleString()}
                        </strong>{" "}
                        {unitLabel}
                      </div>
                    </div>
                    <Tag
                      color={canReplenish ? "warning" : "default"}
                      variant="filled"
                      className="m-0 shrink-0"
                    >
                      {canReplenish ? "补货" : "查看"}
                    </Tag>
                  </button>
                );
              })}
              {stockAlert.kind === "list" && stockAlert.desc && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-caption text-ink-muted">
                  <span>{stockAlert.desc}</span>
                  {stockAlert.primaryAction === "load_more" &&
                    onLoadMoreProducts && (
                      <Button
                        size="small"
                        loading={loadingMoreProducts}
                        onClick={onLoadMoreProducts}
                      >
                        {loadingMoreProducts ? "正在加载…" : "立即加载更多商品"}
                      </Button>
                    )}
                </div>
              )}
            </div>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className="space-y-1.5 py-1">
                  <div className="text-console font-medium text-ink-secondary">
                    {stockAlert.title}
                  </div>
                  {stockAlert.desc && (
                    <div className="text-dense text-ink-muted">
                      {stockAlert.desc}
                    </div>
                  )}
                  {stockAlert.primaryAction !== null && (
                    <div className="pt-1">
                      {stockAlert.primaryAction === "load_more" &&
                      onLoadMoreProducts ? (
                        <Button
                          size="small"
                          loading={loadingMoreProducts}
                          onClick={onLoadMoreProducts}
                        >
                          {loadingMoreProducts
                            ? "正在加载…"
                            : "立即加载更多商品"}
                        </Button>
                      ) : (
                        <Button
                          size="small"
                          onClick={() => onNavigate("inventory")}
                        >
                          前往库存明细
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              }
            />
          )}
        </Card>
      </Col>
    </Row>
  );
}
