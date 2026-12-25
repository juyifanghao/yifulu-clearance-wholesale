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
import { money, shortId } from "../utils/format";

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
  if (sellerType === "DISTRIBUTOR") return "认证经销商";
  if (sellerType === "INDIVIDUAL") return "认证个体商户";
  return sellerType || "认证卖家";
}

function deliveryMethodText(method?: string): string {
  return method === "PICKUP" ? "门店自提" : "快递物流配送";
}

function fulfillmentSummaryText(summary?: string): string {
  if (!summary) return "商家自有仓直发";
  return summary
    .split(",")
    .map((part) => {
      const token = part.trim();
      if (token === "COMPANY_WAREHOUSE" || token === "MERCHANT_STOCK") {
        return "商家自有仓直发";
      }
      if (token === "SUPPLIER_DROPSHIP") return "合作工厂直发";
      if (token === "MIXED") return "混合履约";
      return token;
    })
    .filter(Boolean)
    .join(" / ");
}

function orderStateText(state?: string): string {
  switch (state) {
    case "AWAITING_FREIGHT_QUOTE":
      return "待商家核定运费";
    case "AWAITING_FREIGHT_CONFIRM":
      return "待确认核定运费";
    case "PENDING_PAYMENT":
      return "待支付";
    case "CLOSING":
      return "关单处理中";
    case "ACTIVE":
      return "履约进行中";
    case "COMPLETED":
      return "已完成";
    case "CANCELLED":
      return "已取消";
    case "CLOSED":
      return "已关闭";
    case "PAYMENT_EXCEPTION":
      return "支付异常待处理";
    default:
      return state || "处理中";
  }
}

function formatBuyerAccountLabel(buyerId?: string | null): string {
  const raw = (buyerId ?? "").trim();
  if (!raw) return "—";
  return `采购账号 ${shortId(raw, 8)}`;
}

const OVER_MASKED_PAYEE_RE = /^[a-zA-Z0-9]{1,2}\*\*\*[a-zA-Z0-9]{0,2}$/;

function formatPayeeAccountSummary(
  payeeRefSummary?: string | null,
  sellerType?: string,
): string {
  const raw = (payeeRefSummary ?? "").trim();
  if (!raw) return "未绑定收款引用";
  if (OVER_MASKED_PAYEE_RE.test(raw)) {
    const lower = raw.toLowerCase();
    if (lower === "de***lf") {
      return sellerType === "SELF_OPERATED"
        ? "平台自营结算户（默认收款户）"
        : "平台默认托管结算户";
    }
    const tail = raw.slice(-2).replace(/\*/g, "").toUpperCase();
    if (lower.startsWith("wx***")) {
      return tail ? `微信商户结算户（尾号 ${tail}）` : "微信商户结算户";
    }
    return tail
      ? `${sellerType === "SELF_OPERATED" ? "平台自营结算户" : "认证卖家结算户"}（尾号 ${tail}）`
      : sellerType === "SELF_OPERATED"
        ? "平台自营结算户"
        : "认证卖家结算户";
  }
  return raw;
}

function paymentStateText(paymentState?: string): string {
  switch (paymentState) {
    case "UNPAID":
      return "待支付";
    case "PAID":
      return "已付款";
    case "CAPTURED_EXCEPTION":
      return "异常入账待退";
    case "REFUNDED_EXCEPTION":
      return "异常款已退回";
    default:
      return paymentState || "—";
  }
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
          <div className="min-w-0 whitespace-normal break-words">
            <div className="font-medium text-ink-primary break-words">
              {line.title}
            </div>
            {line.specAndDisclosureSummary && (
              <div
                className="mt-0.5 text-caption text-ink-muted whitespace-normal break-words"
                style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
              >
                {line.specAndDisclosureSummary}
              </div>
            )}
          </div>
        ),
      },
      {
        title: <span className="whitespace-nowrap">数量</span>,
        dataIndex: "quantity",
        key: "quantity",
        align: "right",
        width: 72,
        render: (qty: number) => (
          <span className="whitespace-nowrap tabular-nums">{qty}</span>
        ),
      },
      {
        title: <span className="whitespace-nowrap">单价</span>,
        dataIndex: "unitPriceCents",
        key: "unitPriceCents",
        align: "right",
        width: 108,
        render: (cents: number) => (
          <span className="whitespace-nowrap tabular-nums">
            {money(centsToYuan(cents))}
          </span>
        ),
      },
      {
        title: <span className="whitespace-nowrap">行小计</span>,
        dataIndex: "lineSubtotalCents",
        key: "lineSubtotalCents",
        align: "right",
        width: 118,
        render: (cents: number) => (
          <strong className="whitespace-nowrap tabular-nums">
            {money(centsToYuan(cents))}
          </strong>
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

          <Descriptions
            bordered
            size="small"
            column={{ xs: 1, sm: 2 }}
            styles={{ label: { whiteSpace: "nowrap", width: 148 } }}
          >
            <Descriptions.Item label="卖方法定主体">
              {doc.sellerLegalName}
            </Descriptions.Item>
            <Descriptions.Item label="店铺名称">{doc.shopName}</Descriptions.Item>
            <Descriptions.Item label="买方账号标识">
              <span className="whitespace-nowrap font-medium text-ink-primary">
                {formatBuyerAccountLabel(doc.buyerId)}
              </span>
            </Descriptions.Item>
            <Descriptions.Item label="收款账户引用">
              <span className="text-ink-primary">
                {formatPayeeAccountSummary(doc.payeeRefSummary, doc.sellerType)}
              </span>
            </Descriptions.Item>
            <Descriptions.Item label="交付与履约方式">
              {deliveryMethodText(doc.deliveryMethod)} ·{" "}
              {fulfillmentSummaryText(doc.fulfillmentModesSummary)}
            </Descriptions.Item>
            <Descriptions.Item label="订单 / 资金状态">
              <span className="whitespace-nowrap">
                {orderStateText(doc.orderState)} /{" "}
                {paymentStateText(doc.paymentState)}
              </span>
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
            tableLayout="fixed"
            pagination={false}
            columns={columns}
            dataSource={doc.lines}
          />

          <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-canvas-subtle px-4 py-3 text-dense sm:grid-cols-5">
            <div>
              <div className="whitespace-nowrap text-caption text-ink-muted">货款小计</div>
              <div className="whitespace-nowrap font-semibold tabular-nums">
                {money(centsToYuan(doc.goodsCents))}
              </div>
            </div>
            <div>
              <div className="whitespace-nowrap text-caption text-ink-muted">运费</div>
              <div className="whitespace-nowrap font-semibold tabular-nums">
                {money(centsToYuan(doc.freightCents))}
              </div>
            </div>
            <div>
              <div className="whitespace-nowrap text-caption text-ink-muted">订单总额</div>
              <div className="whitespace-nowrap font-semibold tabular-nums">
                {money(centsToYuan(doc.totalCents))}
              </div>
            </div>
            <div>
              <div className="whitespace-nowrap text-caption text-ink-muted">已退金额</div>
              <div className="whitespace-nowrap font-semibold tabular-nums">
                {money(centsToYuan(doc.refundedCents))}
              </div>
            </div>
            <div>
              <div className="whitespace-nowrap text-caption text-ink-muted">净实付金额</div>
              <div className="whitespace-nowrap font-bold tabular-nums text-ink-primary">
                {money(centsToYuan(doc.netPaidCents))}
              </div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
