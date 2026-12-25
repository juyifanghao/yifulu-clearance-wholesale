import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Button, Descriptions, Space, Tag } from "antd";
import { InvoiceHistory } from "../../../components/InvoiceHistory";
import { CopyId } from "../../../components/ui";
import { formatShanghaiDateTime } from "../../../constants/domainLabels";
import { describeInvoiceSummary } from "../../../domain/invoicePresentation";
import { formatMoneyFromCents } from "../../../domain/money";
import { fetchFinanceResource } from "../../../queries/financeQueries";
import type { PlatformInvoiceItem } from "../../../types";
import { copyTextToClipboard } from "../../../utils/clipboard";
import {
  formatFinanceRedFlushReason,
  isSelfOperatedPlatformInvoice,
} from "../financePageModel";

function CopyTextButton({
  value,
  label = "复制",
}: {
  value?: string | null;
  label?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!value || !value.trim()) return null;
  const target = value.trim();

  const handleCopy = async (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    const ok = await copyTextToClipboard(target);
    if (!mountedRef.current) return;
    setState(ok ? "copied" : "failed");
    timerRef.current = window.setTimeout(
      () => {
        if (mountedRef.current) setState("idle");
        timerRef.current = null;
      },
      ok ? 1600 : 2600,
    );
  };

  return (
    <Button
      size="small"
      type="link"
      className="h-auto p-0 text-caption"
      onClick={(e) => void handleCopy(e)}
    >
      {state === "copied"
        ? "已复制 ✓"
        : state === "failed"
          ? "复制受限，请选中复制"
          : label}
    </Button>
  );
}

export function InvoiceSummaryCards({
  item,
  isSpecial,
  showHistory,
  onOpenEvidencePdf,
}: {
  item: PlatformInvoiceItem;
  isSpecial: boolean;
  showHistory: boolean;
  onOpenEvidencePdf: (evidenceId: string, label: string) => Promise<void>;
}) {
  const hasArchiveInfo = Boolean(
    item.invoiceNo ||
      item.redFlushInvoiceNo ||
      item.redFlushReason ||
      item.rejectReason,
  );
  const modalDocSummary = hasArchiveInfo ? describeInvoiceSummary(item) : null;

  const selfOperated = isSelfOperatedPlatformInvoice(item);

  return (
    <div className="space-y-4">
      <Descriptions
        size="small"
        bordered
        column={2}
        items={[
          {
            key: "issuerMode",
            label: "开票义务主体",
            span: 2,
            children: selfOperated ? (
              <Tag color="green" variant="filled" className="m-0">
                平台自营开票
              </Tag>
            ) : (
              <Tag color="default" variant="filled" className="m-0">
                商家直开（仅审计查看）
              </Tag>
            ),
          },
          {
            key: "order",
            label: selfOperated ? "关联自营订单" : "关联商家订单",
            children: <CopyId id={item.orderId} />,
          },
          {
            key: "amount",
            label: "可开票金额",
            children: (
              <strong>{formatMoneyFromCents(item.amountCents)}</strong>
            ),
          },
          {
            key: "type",
            label: "发票票种",
            children: (
              <Tag
                color={isSpecial ? "purple" : "blue"}
                variant="filled"
                className="m-0"
              >
                {isSpecial ? "增值税专用发票" : "增值税普通发票"}
              </Tag>
            ),
          },
          {
            key: "email",
            label: "接收电子邮箱",
            children: (
              <Space size={6} wrap>
                <span>{item.email || "未填写邮箱"}</span>
                <CopyTextButton value={item.email} />
              </Space>
            ),
          },
          {
            key: "title",
            label: "发票抬头名称",
            span: 2,
            children: (
              <Space size={6} wrap>
                <b>{item.title}</b>
                <CopyTextButton value={item.title} label="复制抬头" />
              </Space>
            ),
          },
          {
            key: "taxId",
            label: "税号",
            span: 2,
            children: (
              <Space size={6} wrap>
                <b>{item.taxId || "个人抬头无税号"}</b>
                <CopyTextButton value={item.taxId} label="复制税号" />
              </Space>
            ),
          },
        ]}
      />

      {(isSpecial ||
        item.bankName ||
        item.bankAccount ||
        item.registerAddress ||
        item.registerPhone) && (
        <Descriptions
          size="small"
          bordered
          title="专票开票信息"
          column={2}
          items={[
            {
              key: "bankName",
              label: "开户银行",
              children: (
                <Space size={6} wrap>
                  <span>{item.bankName || "—"}</span>
                  <CopyTextButton value={item.bankName} />
                </Space>
              ),
            },
            {
              key: "bankAccount",
              label: "银行账号",
              children: (
                <Space size={6} wrap>
                  <span>{item.bankAccount || "—"}</span>
                  <CopyTextButton value={item.bankAccount} />
                </Space>
              ),
            },
            {
              key: "address",
              label: "企业注册地址",
              children: (
                <Space size={6} wrap>
                  <span>{item.registerAddress || "—"}</span>
                  <CopyTextButton value={item.registerAddress} />
                </Space>
              ),
            },
            {
              key: "phone",
              label: "企业注册电话",
              children: (
                <Space size={6} wrap>
                  <span>{item.registerPhone || "—"}</span>
                  <CopyTextButton value={item.registerPhone} />
                </Space>
              ),
            },
          ]}
        />
      )}

      {showHistory &&
        (item.invoiceNo ||
          item.redFlushInvoiceNo ||
          Boolean(item.history?.length)) && (
          <InvoiceHistory
            key={`${item.id}:${item.version}`}
            load={() =>
              fetchFinanceResource<PlatformInvoiceItem>("invoices", item.id)
            }
            download={onOpenEvidencePdf}
            currentState={item.state}
            currentInvoiceNo={item.invoiceNo}
          />
        )}

      {modalDocSummary && (
        <Descriptions
          size="small"
          bordered
          title="开具与红冲归档记录"
          column={2}
          items={[
            ...(item.invoiceNo
              ? [
                  {
                    key: "blueNo",
                    label: modalDocSummary.currentBlueLabel,
                    children: (
                      <Space size={6} wrap>
                        <b>{item.invoiceNo}</b>
                        <CopyTextButton value={item.invoiceNo} />
                      </Space>
                    ),
                  },
                ]
              : []),
            ...(item.redFlushInvoiceNo
              ? [
                  {
                    key: "redNo",
                    label: modalDocSummary.financeRedFlushDetailTerm,
                    children: (
                      <Space size={6} wrap>
                        <b>{item.redFlushInvoiceNo}</b>
                        <CopyTextButton value={item.redFlushInvoiceNo} />
                      </Space>
                    ),
                  },
                ]
              : []),
            ...(item.redFlushedAt
              ? [
                  {
                    key: "redAt",
                    label: modalDocSummary.isHistoricalRedFlush
                      ? "历史红冲登记时间"
                      : "红冲登记时间",
                    children: formatShanghaiDateTime(item.redFlushedAt),
                  },
                ]
              : []),
            ...(item.redFlushReason
              ? [
                  {
                    key: "redReason",
                    label: modalDocSummary.isHistoricalRedFlush
                      ? "历史红冲触发原因"
                      : "红冲触发原因",
                    span: 2,
                    children: (
                      <span title={item.redFlushReason ?? undefined}>
                        {formatFinanceRedFlushReason(item.redFlushReason)}
                      </span>
                    ),
                  },
                ]
              : []),
            ...(item.rejectReason
              ? [
                  {
                    key: "rejectReason",
                    label: "最近驳回原因",
                    span: 2,
                    children: item.rejectReason,
                  },
                ]
              : []),
          ]}
        />
      )}
    </div>
  );
}
