import type { Key } from "react";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Input,
  Select,
  Space,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../../components/console/ConsoleTableCard";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId } from "../../../components/primitives";
import {
  pickOrderPrimaryWechatSync,
  resolveWechatSyncPresentation,
} from "../../../constants/domainLabels";
import { formatMoneyYuan } from "../../../domain/money";
import type { MerchantShipment } from "../../../queries/merchantQueries";
import type {
  Order,
  Product,
  ToastMessage,
  WechatShippingSyncItem,
} from "../../../types";
import {
  availableToShip,
  deliveryDisplayLabel,
  exportOrders,
  orderVisualProduct,
  quantityToShip,
  resolveShippingOrderStatusDisplay,
  tabForOrder,
  warehouseLines,
  type ShippingTab,
} from "./shippingHelpers";
import {
  isShippingOrderAfterSalesBlocked,
  type ShippingCounts,
  type ShippingFilterState,
} from "./shippingPageModel";

export interface ShippingOrdersTableProps {
  products: Product[];
  shipmentsByOrder: Map<string, MerchantShipment[]>;
  wechatSyncByOrder: Map<string, WechatShippingSyncItem[]>;
  readyPickupOrderIds: Set<string>;
  mergedOrdersCount: number;
  filtered: Order[];
  filters: ShippingFilterState;
  counts: ShippingCounts;
  warehouses: string[];
  activeSelectedKeys: Key[];
  canShip: boolean;
  canVerifyPickup: boolean;
  quickBusyOrderId: string | null;
  rowPickupCodes: Record<string, string>;
  stationBusy: boolean;
  isInitialLoading: boolean;
  autoSearchingOrders: boolean;
  autoSearchLimitReached: boolean;
  autoSearchMaxPages: number;
  hasMoreCursor: boolean;
  loadingMore: boolean;
  isRefreshing: boolean;
  loadError: boolean;
  onSelectTab: (tab: ShippingTab) => void;
  onPatchFilters: (patch: Partial<ShippingFilterState>) => void;
  onManualRefresh: () => void;
  onLoadMore: () => void;
  onSelectionChange: (keys: Key[]) => void;
  onClearSelection: () => void;
  onRowPickupCodeChange: (orderId: string, code: string) => void;
  onQuickReadyPickup: (order: Order) => void;
  onLookupOrderPickup: (orderId: string, code: string) => void;
  onOpenShip: (orderId: string) => void;
  onOpenDetail: (orderId: string) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function ShippingOrdersTable({
  products,
  shipmentsByOrder,
  wechatSyncByOrder,
  readyPickupOrderIds,
  mergedOrdersCount,
  filtered,
  filters,
  counts,
  warehouses,
  activeSelectedKeys,
  canShip,
  canVerifyPickup,
  quickBusyOrderId,
  rowPickupCodes,
  stationBusy,
  isInitialLoading,
  autoSearchingOrders,
  autoSearchLimitReached,
  autoSearchMaxPages,
  hasMoreCursor,
  loadingMore,
  isRefreshing,
  loadError,
  onSelectTab,
  onPatchFilters,
  onManualRefresh,
  onLoadMore,
  onSelectionChange,
  onClearSelection,
  onRowPickupCodeChange,
  onQuickReadyPickup,
  onLookupOrderPickup,
  onOpenShip,
  onOpenDetail,
  onNotify,
}: ShippingOrdersTableProps) {
  const cursorSuffix = hasMoreCursor ? "+" : "";

  const columns: TableProps<Order>["columns"] = [
    {
      title: "订单与网点",
      key: "order",
      width: 185,
      render: (_, order) => (
        <div className="space-y-0.5">
          <CopyId id={order.id} />
          <div className="text-caption text-ink-muted">
            {deliveryDisplayLabel(order.delivery)}
            {order.deliveryInfo?.pickupPointName
              ? ` · ${order.deliveryInfo.pickupPointName}`
              : order.warehouse
                ? ` · ${order.warehouse}`
                : ""}
          </div>
        </div>
      ),
    },
    {
      title: "收货联系人",
      dataIndex: "buyer",
      key: "buyer",
      width: 110,
      render: (buyer: string) => (
        <span className="text-dense font-medium text-ink-primary">{buyer}</span>
      ),
    },
    {
      title: "商品与发货进度",
      key: "product",
      width: 240,
      render: (_, order) => {
        const lines = warehouseLines(order);
        const total = lines.reduce(
          (sum, line) => sum + quantityToShip(line),
          0,
        );
        const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
        return (
          <div className="flex items-center gap-2.5">
            <MerchantProductVisual
              product={orderVisualProduct(order, products)}
            />
            <div className="min-w-0 space-y-0.5">
              <div className="max-w-[180px] truncate text-dense font-semibold text-ink-primary">
                {lines[0]?.title ?? order.item}
              </div>
              <div className="text-caption text-ink-muted">
                应发 {total.toLocaleString()} · 已发 {shipped.toLocaleString()}
              </div>
            </div>
          </div>
        );
      },
    },
    {
      title: "订单金额",
      key: "amount",
      width: 105,
      render: (_, order) => (
        <strong className="text-console font-semibold text-ink-primary">
          {formatMoneyYuan(order.amount)}
        </strong>
      ),
    },
    {
      title: "履约与微信同步状态",
      key: "status",
      width: 150,
      render: (_, order) => {
        const orderShips = shipmentsByOrder.get(order.id) ?? [];
        const readyPickupShipmentsForOrder = orderShips.filter(
          (s) => s.method === "PICKUP" && s.state === "READY",
        );
        const statusDisplay = resolveShippingOrderStatusDisplay(
          order,
          readyPickupShipmentsForOrder.length > 0,
        );
        const wxRecords = wechatSyncByOrder.get(order.id) ?? [];
        const primaryWx = pickOrderPrimaryWechatSync(wxRecords);
        const primaryWxPresentation = primaryWx
          ? resolveWechatSyncPresentation(primaryWx)
          : null;
        return (
          <Space orientation="vertical" size={4}>
            <Tag color={statusDisplay.color} className="m-0">
              {statusDisplay.label}
            </Tag>
            {!statusDisplay.afterSalesBlocked &&
              readyPickupShipmentsForOrder.length > 1 && (
                <Tag color="orange" className="m-0">
                  共 {readyPickupShipmentsForOrder.length} 批待自提
                </Tag>
              )}
            {primaryWxPresentation && (
              <ConsoleStatusTag
                domain="wechatShipping"
                code={primaryWxPresentation.statusCode}
              />
            )}
          </Space>
        );
      },
    },
    {
      title: "下单时间",
      dataIndex: "createdAt",
      key: "createdAt",
      width: 140,
      render: (val: string) => (
        <span className="text-caption text-ink-muted">{val}</span>
      ),
    },
    {
      title: "快捷操作",
      key: "actions",
      fixed: "right",
      width: 310,
      render: (_, order) => {
        const lines = warehouseLines(order);
        const orderShips = shipmentsByOrder.get(order.id) ?? [];
        const readyPickupShipmentsForOrder = orderShips.filter(
          (s) => s.method === "PICKUP" && s.state === "READY",
        );
        const hasReadyPickup = readyPickupShipmentsForOrder.length > 0;
        const afterSalesBlocked = isShippingOrderAfterSalesBlocked(order);
        const orderTab = tabForOrder(order);
        const canShipNow =
          canShip &&
          (orderTab === "WAIT" || orderTab === "PARTIAL") &&
          !afterSalesBlocked &&
          lines.some((line) => availableToShip(line) > 0);
        const inlinePickupDisabled =
          !canVerifyPickup || afterSalesBlocked || stationBusy;
        const inlinePickupTitle = !canVerifyPickup
          ? "当前岗位无自提核销权限"
          : afterSalesBlocked
            ? "订单存在处理中的售后申请，暂不可核销提货"
            : undefined;

        return (
          <Space size={6} wrap onClick={(e) => e.stopPropagation()}>
            {canShipNow &&
              (order.delivery === "自提" ? (
                hasReadyPickup ? (
                  <Button size="small" onClick={() => onOpenShip(order.id)}>
                    继续备货
                  </Button>
                ) : (
                  <Button
                    size="small"
                    type="primary"
                    loading={quickBusyOrderId === order.id}
                    disabled={!canShip || Boolean(quickBusyOrderId)}
                    onClick={() => onQuickReadyPickup(order)}
                  >
                    {quickBusyOrderId === order.id
                      ? "通知中…"
                      : "备妥通知自提"}
                  </Button>
                )
              ) : order.delivery === "物流" ? (
                <Button
                  size="small"
                  type="primary"
                  disabled={!canShip}
                  onClick={() => onOpenShip(order.id)}
                >
                  {orderTab === "PARTIAL" ? "继续发货" : "去发货"}
                </Button>
              ) : null)}

            {hasReadyPickup && (
              <Space.Compact size="small">
                <Input
                  value={rowPickupCodes[order.id] ?? ""}
                  maxLength={10}
                  inputMode="numeric"
                  disabled={inlinePickupDisabled}
                  title={inlinePickupTitle}
                  onChange={(e) =>
                    onRowPickupCodeChange(order.id, e.target.value)
                  }
                  onPressEnter={(e) => {
                    e.preventDefault();
                    if (!canVerifyPickup || afterSalesBlocked) return;
                    onLookupOrderPickup(
                      order.id,
                      rowPickupCodes[order.id] ?? "",
                    );
                  }}
                  placeholder="提货码"
                  aria-label="列表快捷提货码输入"
                  className="w-24"
                />
                <Button
                  type="primary"
                  disabled={inlinePickupDisabled}
                  title={inlinePickupTitle}
                  onClick={() => {
                    if (!canVerifyPickup || afterSalesBlocked) return;
                    onLookupOrderPickup(
                      order.id,
                      rowPickupCodes[order.id] ?? "",
                    );
                  }}
                >
                  核对交付数量
                </Button>
              </Space.Compact>
            )}

            <Button size="small" onClick={() => onOpenDetail(order.id)}>
              查看详情
            </Button>
          </Space>
        );
      },
    },
  ];

  return (
    <ConsoleTableCard<Order>
      header={
        <Tabs
          activeKey={filters.tab}
          onChange={(key) => onSelectTab(key as ShippingTab)}
          className="mb-0"
          items={[
            {
              key: "WAIT",
              label: `待发货 (${counts.WAIT}${cursorSuffix})`,
            },
            {
              key: "PARTIAL",
              label: `部分发货 (${counts.PARTIAL}${cursorSuffix})`,
            },
            {
              key: "PICKUP_WAIT",
              label: `待自提 (${loadError ? "—" : `${counts.PICKUP_WAIT}${cursorSuffix}`})`,
            },
            {
              key: "SHIPPED",
              label: `已发货 (${counts.SHIPPED}${cursorSuffix})`,
            },
            {
              key: "AFTER_SALES",
              label: `售后冻结 (${counts.AFTER_SALES}${cursorSuffix})`,
            },
            {
              key: "DONE",
              label: `已完成 (${counts.DONE}${cursorSuffix})`,
            },
          ]}
        />
      }
      banner={
        autoSearchLimitReached && !loadError ? (
          <Alert
            type="info"
            showIcon
            title={`已自动检索前 ${autoSearchMaxPages} 页仍未命中，仍有更多订单可继续加载`}
            action={
              <Button
                size="small"
                loading={loadingMore}
                onClick={onLoadMore}
              >
                继续加载
              </Button>
            }
          />
        ) : hasMoreCursor && !loadError ? (
          <Alert
            type="info"
            showIcon
            title={`当前列表与页签计数基于已加载的前 ${mergedOrdersCount} 笔订单，点击底部“加载更多”可加载全部历史订单`}
          />
        ) : undefined
      }
      toolbar={
        <>
          <Input
            allowClear
            prefix={<SearchOutlined className="text-ink-placeholder" />}
            value={filters.query}
            onChange={(e) => onPatchFilters({ query: e.target.value })}
            placeholder="订单号 / 手机 / 商品"
            aria-label="搜索订单"
            className="w-72"
          />
          <Select
            value={filters.warehouse}
            onChange={(val) => onPatchFilters({ warehouse: val })}
            aria-label="发货仓库"
            className="w-40"
            options={[
              { value: "全部仓库", label: "全部仓库" },
              ...warehouses.map((item) => ({ value: item, label: item })),
            ]}
          />
          <Select
            value={filters.delivery}
            onChange={(val) => onPatchFilters({ delivery: val })}
            aria-label="发货方式"
            className="w-36"
            options={[
              { value: "全部方式", label: "全部方式" },
              { value: "物流", label: "快递发货" },
              { value: "自提", label: "到店自提" },
            ]}
          />
        </>
      }
      toolbarExtra={
        <Button
          icon={<ReloadOutlined />}
          loading={isRefreshing}
          disabled={isRefreshing}
          onClick={onManualRefresh}
        >
          刷新
        </Button>
      }
      selectionBar={
        activeSelectedKeys.length > 0 ? (
          <>
            <span>已选 {activeSelectedKeys.length} 笔订单</span>
            <Space size={8}>
              <Button
                size="small"
                disabled={activeSelectedKeys.length === 0}
                onClick={() => {
                  const set = new Set(activeSelectedKeys.map(String));
                  const selectedVisibleOrders = filtered.filter((o) =>
                    set.has(o.id),
                  );
                  if (selectedVisibleOrders.length === 0) return;
                  exportOrders(selectedVisibleOrders, readyPickupOrderIds);
                  onNotify("已选订单 CSV 已导出", "success");
                }}
              >
                导出已选订单
              </Button>
              <Button size="small" type="link" onClick={onClearSelection}>
                清空选择
              </Button>
            </Space>
          </>
        ) : undefined
      }
      columns={columns}
      dataSource={filtered}
      rowKey="id"
      rowSelection={{
        selectedRowKeys: activeSelectedKeys,
        onChange: onSelectionChange,
      }}
      onRow={(record) => ({
        onClick: (event) => {
          const target = event.target as HTMLElement | null;
          if (
            target?.closest(
              'button, input, textarea, select, a, label, .ant-checkbox-wrapper, .ant-btn, .ant-input-affix-wrapper, [role="button"]',
            )
          ) {
            return;
          }
          const selection = window.getSelection?.();
          if (selection && selection.toString().trim().length > 0) {
            return;
          }
          onOpenDetail(record.id);
        },
        className: "cursor-pointer",
      })}
      loading={isInitialLoading || autoSearchingOrders}
      hasMore={hasMoreCursor}
      loadingMore={loadingMore}
      onLoadMore={onLoadMore}
      loadedSummary={`当前筛选 ${filtered.length} 单（累计加载 ${mergedOrdersCount} 单）`}
      loadMoreText="加载更多"
      emptyTitle="暂无订单"
    />
  );
}
