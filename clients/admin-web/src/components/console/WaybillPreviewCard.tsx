import { useEffect, useRef, useState } from "react";
import { CopyOutlined, PrinterOutlined } from "@ant-design/icons";
import { Alert, Button, Space, Tag } from "antd";
import { isRecord } from "../../services/apiBoundary";
import type { WaybillIssueResult } from "../../types";
import { copyTextToClipboard } from "../../utils/clipboard";

export interface ParsedWaybillLabel {
  sandbox?: boolean;
  watermark?: string;
  carrierCode?: string;
  carrierName?: string;
  trackingNo?: string;
  routingCode?: string;
  senderName?: string;
  senderPhone?: string;
  senderAddress?: string;
  receiverName?: string;
  receiverPhone?: string;
  receiverAddress?: string;
  itemSummary?: string;
}

export function parseWaybillLabel(
  rawPayload?: string | null,
): ParsedWaybillLabel | null {
  if (!rawPayload) return null;
  try {
    const parsed: unknown = JSON.parse(rawPayload);
    if (!isRecord(parsed)) return null;
    const optStr = (val: unknown): string | undefined =>
      typeof val === "string" ? val : undefined;
    return {
      sandbox: typeof parsed.sandbox === "boolean" ? parsed.sandbox : undefined,
      watermark: optStr(parsed.watermark),
      carrierCode: optStr(parsed.carrierCode),
      carrierName: optStr(parsed.carrierName),
      trackingNo: optStr(parsed.trackingNo),
      routingCode: optStr(parsed.routingCode),
      senderName: optStr(parsed.senderName),
      senderPhone: optStr(parsed.senderPhone),
      senderAddress: optStr(parsed.senderAddress),
      receiverName: optStr(parsed.receiverName),
      receiverPhone: optStr(parsed.receiverPhone),
      receiverAddress: optStr(parsed.receiverAddress),
      itemSummary: optStr(parsed.itemSummary),
    };
  } catch {
    return null;
  }
}

export function WaybillPreviewCard({
  waybill,
}: {
  waybill: WaybillIssueResult;
}) {
  const label = parseWaybillLabel(waybill.printPayload);
  const isSandbox = Boolean(label?.sandbox || waybill.provider === "SIMULATOR");
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(waybill.trackingNo);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1500);
  };

  return (
    <div
      role="region"
      aria-label="电子面单预览"
      className="space-y-2.5 rounded-lg border border-dashed border-line-strong bg-canvas-subtle p-3.5"
    >
      {isSandbox && (
        <Alert
          type="warning"
          showIcon
          title={
            label?.watermark ||
            "模拟电子面单 · 仅供沙箱联调（非真实快递凭证）"
          }
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Space size={6} wrap>
          <Tag color="orange" variant="filled" className="m-0 font-mono">
            {label?.routingCode || waybill.carrierCode}
          </Tag>
          <span className="text-dense font-semibold text-ink-primary">
            {label?.carrierName || waybill.carrierCode} · 电子面单
          </span>
        </Space>
        <Space size={4}>
          <Button
            size="small"
            icon={<CopyOutlined />}
            onClick={() => void handleCopy()}
          >
            {copied ? "已复制" : "复制单号"}
          </Button>
          <Button
            size="small"
            icon={<PrinterOutlined />}
            onClick={() => {
              if (typeof window !== "undefined" && typeof window.print === "function") {
                window.print();
              }
            }}
          >
            打印面单
          </Button>
        </Space>
      </div>

      <div className="rounded-md border border-line bg-surface px-3 py-2 font-mono text-console font-semibold tracking-wide text-ink-primary">
        运单号：{waybill.trackingNo}
      </div>

      <div className="space-y-1 text-caption text-ink-secondary">
        {(label?.receiverName || label?.receiverAddress) && (
          <div>
            <b className="text-ink-primary">收：</b>
            {[label.receiverName, label.receiverPhone, label.receiverAddress]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
        {(label?.senderName || label?.senderAddress) && (
          <div>
            <b className="text-ink-primary">寄：</b>
            {[label.senderName, label.senderPhone, label.senderAddress]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
        {label?.itemSummary && (
          <div>
            <b className="text-ink-primary">货品：</b>
            {label.itemSummary}
          </div>
        )}
      </div>
    </div>
  );
}
