import { SearchOutlined } from "@ant-design/icons";
import {
  Button,
  DatePicker,
  Input,
  Select,
  Tabs,
  Tag,
  type TableProps,
} from "antd";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { ConsoleTableCard } from "../../../components/console/ConsoleTableCard";
import { CopyId, Icon } from "../../../components/primitives";
import { ProductThumb } from "../../../components/ProductThumb";
import { Avatar } from "../../../components/ui/StatusBadges";
import {
  PLATFORM_ORDER_TABS,
  PLATFORM_ORDER_TAB_LABELS,
  resolveOrderStatusCode,
  type PlatformOrderTab,
} from "../../../domain/orderModel";
import type { Order, Product } from "../../../types";
import { modeLabel, money } from "../../../utils/format";
import { ORDER_SCENE_OPTIONS } from "./ordersPageModel";

export interface OrdersTableSectionProps {
  visible: Order[];
  tab: PlatformOrderTab;
  tabCounts: Record<PlatformOrderTab, number>;
  query: string;
  scene: string;
  dateRange: [string, string] | null;
  loading?: boolean;
  hasMoreOrders: boolean;
  loadingMoreOrders: boolean;
  resolveThumbProduct: (order: Order) => Product;
  onTabChange: (tab: PlatformOrderTab) => void;
  onQueryChange: (query: string) => void;
  onSceneChange: (scene: string) => void;
  onDateRangeChange: (range: [string, string] | null) => void;
  onOpenDetail: (order: Order) => void;
  onLoadMoreOrders?: () => void;
}

/** 订单页状态页签、筛选栏与数据表格子组件（ConsoleTableCard + Ant Design v6） */
export function OrdersTableSection({
  visible,
  tab,
  tabCounts,
  query,
  scene,
  loading = false,
  hasMoreOrders,
  loadingMoreOrders,
  resolveThumbProduct,
  onTabChange,
  onQueryChange,
  onSceneChange,
  onDateRangeChange,
  onOpenDetail,
  onLoadMoreOrders,
}: OrdersTableSectionProps) {
  const columns: TableProps<Order>["columns"] = [
    {
      title: "订单信息",
      key: "orderInfo",
      render: (_, order) => (
        <div>
          <div>
            <CopyId id={order.id} />
          </div>
          <div className="mt-0.5 text-caption text-ink-muted">
            {modeLabel[order.mode]} · {order.merchant}
          </div>
        </div>
      ),
    },
    {
      title: "收货买家",
      key: "buyer",
      render: (_, order) => (
        <div className="flex items-center gap-2">
          <Avatar text={order.buyer} />
          <div className="min-w-0">
            <div className="text-console font-medium text-ink-primary">
              {order.buyer}
            </div>
            {order.deliveryInfo?.address &&
              order.deliveryInfo.address !== "—" && (
                <div className="max-w-44 truncate text-caption text-ink-muted">
                  {order.deliveryInfo.address}
                </div>
              )}
          </div>
        </div>
      ),
    },
    {
      title: "商品明细",
      key: "items",
      render: (_, order) => {
        const thumbProduct = resolveThumbProduct(order);
        return (
          <div className="flex items-center gap-2.5">
            <ProductThumb product={thumbProduct} />
            <div className="min-w-0">
              <div className="max-w-52 truncate text-console font-medium text-ink-primary">
                {order.item}
              </div>
              {order.lines && order.lines.length > 1 && (
                <div className="text-caption text-ink-muted">
                  共 {order.lines.length} 项商品
                </div>
              )}
            </div>
          </div>
        );
      },
    },
    {
      title: "订单金额",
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
      title: "配送方式",
      key: "delivery",
      render: (_, order) => (
        <div className="space-y-0.5">
          <Tag className="m-0 inline-flex items-center gap-1">
            <Icon
              name={order.delivery === "自提" ? "shop" : "truck"}
              size={13}
            />
            <span>{order.delivery === "自提" ? "到店自提" : "快递发货"}</span>
          </Tag>
          {order.deliveryInfo?.pickupPointName && (
            <div className="text-caption text-ink-muted">
              {order.deliveryInfo.pickupPointName}
            </div>
          )}
        </div>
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
      title: "下单时间",
      dataIndex: "createdAt",
      key: "createdAt",
      render: (createdAt: string) => (
        <span className="text-dense text-ink-muted">{createdAt}</span>
      ),
    },
    {
      title: "操作",
      key: "actions",
      fixed: "right",
      render: (_, order) => (
        <Button type="link" size="small" onClick={() => onOpenDetail(order)}>
          查看详情
        </Button>
      ),
    },
  ];

  return (
    <ConsoleTableCard<Order>
      header={
        <Tabs
          activeKey={tab}
          onChange={(key) => onTabChange(key as PlatformOrderTab)}
          className="-mb-px"
          items={PLATFORM_ORDER_TABS.map((item) => ({
            key: item,
            label: `${PLATFORM_ORDER_TAB_LABELS[item]} (${tabCounts[item]})`,
          }))}
        />
      }
      toolbar={
        <>
          <Input
            allowClear
            prefix={<SearchOutlined className="text-ink-placeholder" />}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="搜索订单编号、店铺、收货人、11位手机号或商品"
            className="w-72 sm:w-84"
          />
          <Select
            value={scene}
            onChange={onSceneChange}
            aria-label="按板块筛选"
            className="w-36"
            options={ORDER_SCENE_OPTIONS.map((opt) => ({
              label: opt,
              value: opt,
            }))}
          />
          <DatePicker.RangePicker
            allowClear
            placeholder={["下单开始日期", "下单结束日期"]}
            onChange={(_, dateStrings) => {
              const [start, end] = dateStrings;
              onDateRangeChange(start && end ? [start, end] : null);
            }}
          />
        </>
      }
      columns={columns}
      dataSource={visible}
      rowKey="id"
      loading={loading}
      hasMore={hasMoreOrders}
      loadingMore={loadingMoreOrders}
      onLoadMore={onLoadMoreOrders}
      loadMoreText="加载更多订单"
      emptyTitle="没有匹配订单"
      emptyDescription="换个状态标签、日期范围或关键词试试"
    />
  );
}
