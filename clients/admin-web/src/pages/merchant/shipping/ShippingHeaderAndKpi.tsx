import type { Key } from "react";
import {
  DownloadOutlined,
  PrinterOutlined,
  UploadOutlined,
  WechatOutlined,
} from "@ant-design/icons";
import { Alert, Button, Card, Col, Row, Space, Statistic } from "antd";
import type { Order, ToastMessage } from "../../../types";
import { printMergedPickingSheet } from "../../../utils/printSheets";
import type { QueryErrorInfo } from "../../../utils/queryError";
import {
  availableToShip,
  exportOrders,
  quantityToShip,
  warehouseLines,
  type ShippingTab,
} from "./shippingHelpers";

export interface ShippingKpiCardItem {
  key: ShippingTab;
  label: string;
  value: string | number;
  highlight?: boolean;
}

export interface ShippingHeaderAndKpiProps {
  merchantName?: string;
  isInitialLoading: boolean;
  filtered: Order[];
  activeSelectedKeys: Key[];
  canShip: boolean;
  wechatShippingError: QueryErrorInfo | null;
  wechatFailedCount: number;
  wechatSyncItemsCount: number;
  wechatHasNextPage: boolean;
  loadError: QueryErrorInfo | null;
  activeTab: ShippingTab;
  kpiCards: ShippingKpiCardItem[];
  readyPickupOrderIds: Set<string>;
  onOpenBatchImport: () => void;
  onOpenWechatModal: () => void;
  onReloadFulfillment: () => void;
  onSelectTab: (tab: ShippingTab) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function ShippingHeaderAndKpi({
  merchantName,
  isInitialLoading,
  filtered,
  activeSelectedKeys,
  canShip,
  wechatShippingError,
  wechatFailedCount,
  wechatSyncItemsCount,
  wechatHasNextPage,
  loadError,
  activeTab,
  kpiCards,
  readyPickupOrderIds,
  onOpenBatchImport,
  onOpenWechatModal,
  onReloadFulfillment,
  onSelectTab,
  onNotify,
}: ShippingHeaderAndKpiProps) {
  const wechatButtonSuffix = wechatShippingError
    ? " (读取异常)"
    : wechatFailedCount > 0
      ? ` (${wechatFailedCount}${wechatHasNextPage ? "+" : ""} 异常)`
      : wechatSyncItemsCount > 0
        ? ` (${wechatSyncItemsCount}${wechatHasNextPage ? "+" : ""})`
        : "";

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-xl font-semibold text-ink-primary">
            订单发货与自提核销
          </h1>
        </div>

        <Space wrap>
          <Button
            icon={<PrinterOutlined />}
            disabled={isInitialLoading || filtered.length === 0}
            onClick={() => {
              const targetList =
                activeSelectedKeys.length > 0
                  ? filtered.filter((o) =>
                      new Set(activeSelectedKeys.map(String)).has(o.id),
                    )
                  : filtered.filter(
                      (o) =>
                        warehouseLines(o).reduce(
                          (sum, line) => sum + availableToShip(line),
                          0,
                        ) > 0,
                    );
              if (targetList.length === 0) {
                onNotify("当前筛选下暂无待发商品可打印拣货单", "info");
                return;
              }
              printMergedPickingSheet(
                `${merchantName || "店铺"} · 合并拣货单`,
                targetList.map((o) => ({
                  refId: o.id,
                  orderId: o.id,
                  receiver: o.deliveryInfo?.receiver || o.buyer,
                  phone: o.deliveryInfo?.phone,
                  address: o.deliveryInfo?.address,
                  lines: warehouseLines(o).map((l) => ({
                    title: l.title,
                    skuCode: l.listingId,
                    qty: quantityToShip(l),
                  })),
                })),
              );
            }}
          >
            打印合并拣货单
          </Button>
          {canShip && (
            <Button
              icon={<UploadOutlined />}
              disabled={isInitialLoading}
              onClick={onOpenBatchImport}
            >
              批量导入运单
            </Button>
          )}
          <Button
            danger={Boolean(wechatShippingError || wechatFailedCount > 0)}
            icon={<WechatOutlined className="text-wechat" />}
            onClick={onOpenWechatModal}
          >
            微信发货同步状态{wechatButtonSuffix}
          </Button>
          <Button
            icon={<DownloadOutlined />}
            disabled={isInitialLoading || filtered.length === 0}
            onClick={() => {
              exportOrders(filtered, readyPickupOrderIds);
              onNotify("订单发货明细 CSV 已导出", "success");
            }}
          >
            导出订单 CSV
          </Button>
        </Space>
      </div>

      {loadError && (
        <Alert
          type="error"
          showIcon
          title="订单包裹状态同步失败"
          description={loadError.message}
          action={
            <Button size="small" onClick={onReloadFulfillment}>
              重试
            </Button>
          }
        />
      )}

      <Row gutter={[12, 12]}>
        {kpiCards.map((item) => (
          <Col xs={12} sm={8} lg={4} xl={4} key={item.key} className="flex-1">
            <Card
              size="small"
              hoverable
              onClick={() => onSelectTab(item.key)}
              className={
                activeTab === item.key
                  ? "border-brand-merchant bg-brand-merchant-soft shadow-card"
                  : "border-line bg-surface shadow-card"
              }
            >
              <Statistic
                title={
                  <span className="text-caption text-ink-secondary">
                    {item.label}
                  </span>
                }
                value={item.value}
                styles={{
                  content: {
                    color: item.highlight ? "#ff5000" : undefined,
                    fontSize: 22,
                    fontWeight: 700,
                  },
                }}
              />
            </Card>
          </Col>
        ))}
      </Row>
    </>
  );
}
