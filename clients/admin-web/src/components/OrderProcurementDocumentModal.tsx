import { useEffect, useState } from "react";
import { CopyOutlined, PrinterOutlined } from "@ant-design/icons";
import { Alert, Button, Descriptions, Modal, Skeleton, Table, Tag, type TableProps } from "antd";
import type { ErrorSurface } from "../domain/errorCatalog";
import { formatShanghaiDateTime } from "../domain/dateTime";
import { centsToYuan } from "../domain/money";
import type {
  OrderProcurementDocumentResponseDTO,
  OrderProcurementDocumentResponseDTOProcurementLineDTO,
} from "../generated/contracts";
import { formatClientError, httpClient } from "../services/httpClient";
import { money } from "../utils/format";

export interface OrderProcurementDocumentModalProps {
  orderId: string | null;
  surface: ErrorSurface;
  onClose: () => void;
  onNotify?: (text: string, tone?: "success" | "info" | "warning") => void;
}

function sellerTypeText(sellerType?: string): string {
  if (sellerType === "SELF_OPERATED") return "平台自营";
  if (sellerType === "FACTORY") return "认证源头工厂";
  if (sellerType === "MERCHANT") return "认证入驻商家";
  return sellerType || "认证卖家";
}

function deliveryMethodText(method?: string): string {
  return method === "PICKUP" ? "门店自提" : "快递物流配送";
}

function fulfillmentSummaryText(summary?: string): string {
  if (!summary) return "商家自发";
  return summary
    .split(",")
    .map((part) => {
      const token = part.trim();
      if (token === "SUPPLIER_DROPSHIP") return "供应商代发";
      if (token === "MERCHANT_STOCK") return "商家仓直发";
      return token;
    })
    .filter(Boolean)
    .join(" / ");
}

/**
 * 权威《采购订单确认单》查看与打印弹窗（基于 GET /api/orders/{orderId}/document）。
 */
export function OrderProcurementDocumentModal({
  orderId,
  surface,
  onClose,
  onNotify,
}: OrderProcurementDocumentModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<OrderProcurementDocumentResponseDTO | null>(
    null,
  );

  useEffect(() => {
    if (!orderId) {
      setDoc(null);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const res = await httpClient.request<OrderProcurementDocumentResponseDTO>(
          `/api/orders/${encodeURIComponent(orderId)}/document`,
          { signal: controller.signal },
          { surface },
        );
        if (!controller.signal.aborted) {
          setDoc(res);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setDoc(null);
          setError(
            formatClientError(cause, surface, "采购订单确认单加载失败，请稍后重试"),
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();
    return () => controller.abort();
  }, [orderId, surface]);

  const handleCopyDigest = async () => {
    if (!doc?.antiCounterfeitSha256) return;
    try {
      await navigator.clipboard?.writeText(doc.antiCounterfeitSha256);
      onNotify?.("防伪 SHA-256 摘要已复制", "info");
    } catch {
      onNotify?.("复制失败，请手动选中复制", "warning");
    }
  };

  const handlePrint = () => {
    if (typeof window !== "undefined" && typeof window.print === "function") {
      window.print();
    }
  };

  const columns: TableProps<OrderProcurementDocumentResponseDTOProcurementLineDTO>["columns"] =
    [
      {
        title: "商品与规格 / 清仓披露",
        key: "title",
        render: (_, line) => (
          <div>
            <div className="font-medium text-ink-primary">{line.title}</div>
            {line.specAndDisclosureSummary && (
              <div className="mt-0.5 text-caption text-ink-muted">
                {line.specAndDisclosureSummary}
              </div>
            )}
          </div>
        ),
      },
      {
        title: "数量",
        dataIndex: "quantity",
        key: "quantity",
        align: "right",
        width: 72,
      },
      {
        title: "单价",
        dataIndex: "unitPriceCents",
        key: "unitPriceCents",
        align: "right",
        width: 100,
        render: (cents: number) => money(centsToYuan(cents)),
      },
      {
        title: "行小计",
        dataIndex: "lineSubtotalCents",
        key: "lineSubtotalCents",
        align: "right",
        width: 110,
        render: (cents: number) => (
          <strong>{money(centsToYuan(cents))}</strong>
        ),
      },
    ];

  return (
    <Modal
      open={Boolean(orderId)}
      onCancel={onClose}
      width={780}
      title="采购订单确认单"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            icon={<CopyOutlined />}
            disabled={!doc}
            onClick={() => void handleCopyDigest()}
          >
            复制防伪摘要
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="primary"
              icon={<PrinterOutlined />}
              disabled={!doc}
              onClick={handlePrint}
            >
              打印确认单
            </Button>
            <Button onClick={onClose}>关闭</Button>
          </div>
        </div>
      }
    >
      {loading && <Skeleton active paragraph={{ rows: 6 }} />}
      {!loading && error && (
        <Alert type="error" showIcon title="无法加载采购订单确认单" description={error} />
      )}
      {!loading && doc && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas-subtle px-4 py-3">
            <div>
              <div className="text-base font-bold text-ink-primary">
                《采购订单确认单》 · {doc.documentNo}
              </div>
              <div className="mt-0.5 text-caption text-ink-muted">
                生成时间：{formatShanghaiDateTime(doc.generatedAt)} · 订单创建：
                {formatShanghaiDateTime(doc.orderCreatedAt)}
              </div>
            </div>
            <Tag color="blue" variant="filled">
              {doc.scene === "CLEARANCE" ? "清仓专区" : "批发专区"} ·{" "}
              {sellerTypeText(doc.sellerType)}
            </Tag>
          </div>

          <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="卖方法定主体">
              {doc.sellerLegalName}
            </Descriptions.Item>
            <Descriptions.Item label="店铺名称">{doc.shopName}</Descriptions.Item>
            <Descriptions.Item label="买方账号标识">
              <span className="font-mono">{doc.buyerId}</span>
            </Descriptions.Item>
            <Descriptions.Item label="收款账户引用">
              <span className="font-mono">{doc.payeeRefSummary}</span>
            </Descriptions.Item>
            <Descriptions.Item label="交付与履约方式">
              {deliveryMethodText(doc.deliveryMethod)} ·{" "}
              {fulfillmentSummaryText(doc.fulfillmentModesSummary)}
            </Descriptions.Item>
            <Descriptions.Item label="订单 / 资金状态">
              {doc.orderState} / {doc.paymentState}
            </Descriptions.Item>
            <Descriptions.Item label="卖家税票承诺" span={2}>
              {doc.taxPromiseSummary}
            </Descriptions.Item>
            <Descriptions.Item label="防伪 SHA-256 摘要" span={2}>
              <span className="break-all font-mono text-xs text-ink-secondary">
                {doc.antiCounterfeitSha256}
              </span>
            </Descriptions.Item>
          </Descriptions>

          <Table<OrderProcurementDocumentResponseDTOProcurementLineDTO>
            size="small"
            rowKey="lineId"
            pagination={false}
            columns={columns}
            dataSource={doc.lines}
            scroll={{ x: "max-content" }}
          />

          <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-canvas-subtle px-4 py-3 text-dense sm:grid-cols-5">
            <div>
              <div className="text-caption text-ink-muted">货款小计</div>
              <div className="font-semibold">
                {money(centsToYuan(doc.goodsCents))}
              </div>
            </div>
            <div>
              <div className="text-caption text-ink-muted">运费</div>
              <div className="font-semibold">
                {money(centsToYuan(doc.freightCents))}
              </div>
            </div>
            <div>
              <div className="text-caption text-ink-muted">订单总额</div>
              <div className="font-semibold">
                {money(centsToYuan(doc.totalCents))}
              </div>
            </div>
            <div>
              <div className="text-caption text-ink-muted">已退金额</div>
              <div className="font-semibold">
                {money(centsToYuan(doc.refundedCents))}
              </div>
            </div>
            <div>
              <div className="text-caption text-ink-muted">净实付金额</div>
              <div className="font-bold text-ink-primary">
                {money(centsToYuan(doc.netPaidCents))}
              </div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
