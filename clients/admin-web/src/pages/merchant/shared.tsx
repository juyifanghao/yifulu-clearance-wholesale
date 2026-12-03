import { formatMoneyYuan as price } from "../../domain/money";
import { isRecord } from "../../services/apiBoundary";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useOverlayLayer } from "../../components/Overlays";
import { Icon } from "../../components/ui";
import type { Product, WaybillIssueResult } from "../../types";
import { copyTextToClipboard } from "../../utils/clipboard";

export { copyTextToClipboard, price };

export const priceRange = (product: Product) => {
  if (!product.tiers?.length) return price(product.price);
  const values = product.tiers.map((tier) => tier.unitPrice);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  return minVal === maxVal
    ? price(minVal)
    : `${price(minVal)} - ${price(maxVal)}`;
};

export function SupplierPageHeading({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="supplier-page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="supplier-page-heading-actions">{action}</div>}
    </div>
  );
}

export function SupplierKpiStrip({
  items,
  className = "",
}: {
  items: Array<{
    label: string;
    value: string | number;
    helper?: string;
    dot?: "green" | "gray" | "orange" | "red" | "blue";
    active?: boolean;
    onClick?: () => void;
  }>;
  className?: string;
}) {
  return (
    <div className={`supplier-kpi-strip ${className}`.trim()}>
      {items.map((item) => {
        const classes = [
          item.onClick ? "is-clickable" : "",
          item.active ? "is-active" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            type="button"
            key={item.label}
            className={classes}
            onClick={item.onClick}
            disabled={!item.onClick}
          >
            <span className="supplier-kpi-label">
              {item.dot && <i className={`kpi-dot kpi-dot-${item.dot}`} />}
              {item.label}
            </span>
            <b>{item.value}</b>
            {item.helper && <small>{item.helper}</small>}
          </button>
        );
      })}
    </div>
  );
}

export function SupplierTabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="supplier-tabs" role="tablist">
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          aria-selected={item.value === value}
          className={item.value === value ? "is-active" : ""}
          onClick={() => onChange(item.value)}
        >
          {item.label}
          {typeof item.count === "number" && <em>({item.count})</em>}
        </button>
      ))}
    </div>
  );
}

export function SupplierDrawer({
  title,
  subtitle,
  dirty = false,
  busy = false,
  dirtyConfirmMessage,
  onClose,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  dirty?: boolean;
  busy?: boolean;
  dirtyConfirmMessage?: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const drawerRef = useRef<HTMLElement | null>(null);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);

  useEffect(() => {
    if (!dirty) {
      setDirtyConfirmOpen(false);
    }
  }, [dirty]);

  const requestClose = useCallback(() => {
    if (busy) return;
    if (dirty) {
      setDirtyConfirmOpen(true);
      return;
    }
    onClose();
  }, [busy, dirty, onClose]);

  useOverlayLayer(true, {
    onEscape: requestClose,
    containerRef: drawerRef,
    trapFocus: true,
  });

  return (
    <>
      <div
        className="supplier-drawer-backdrop"
        onClick={requestClose}
        aria-hidden="true"
      />
      <aside
        ref={drawerRef}
        tabIndex={-1}
        className={`supplier-drawer ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="supplier-drawer-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            type="button"
            className="supplier-drawer-close"
            disabled={busy}
            onClick={requestClose}
            aria-label="关闭抽屉"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        {dirty && dirtyConfirmOpen && (
          <div className="overlay-dirty-confirm supplier-dirty-confirm" role="alert">
            <div className="overlay-dirty-confirm-text">
              <Icon name="alert" size={16} />
              <span>
                {dirtyConfirmMessage ??
                  "当前填写的内容尚未提交保存，确认放弃已编辑内容吗？"}
              </span>
            </div>
            <div className="overlay-dirty-confirm-actions">
              <button
                type="button"
                className="supplier-outline-button supplier-btn-xs"
                disabled={busy}
                onClick={() => setDirtyConfirmOpen(false)}
              >
                继续编辑
              </button>
              <button
                type="button"
                className="supplier-outline-button is-danger-outline supplier-btn-xs"
                disabled={busy}
                onClick={() => {
                  setDirtyConfirmOpen(false);
                  onClose();
                }}
              >
                放弃修改
              </button>
            </div>
          </div>
        )}
        {children}
      </aside>
    </>
  );
}

export function SupplierTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="supplier-table-skeleton" aria-label="数据加载中">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index}>
          <i />
          <span />
          <span />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}

export { formatDateTimeInput } from "../../domain/dateTime";

interface ParsedWaybillLabel {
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
  return (
    <div className="waybill-preview-card" role="region" aria-label="电子面单预览">
      {isSandbox && (
        <div className="waybill-preview-watermark">
          {label?.watermark || "模拟电子面单 · 仅供沙箱联调（非真实快递凭证）"}
        </div>
      )}
      <div className="waybill-preview-top">
        <span className="waybill-preview-routing">
          {label?.routingCode || waybill.carrierCode}
        </span>
        <span className="waybill-preview-carrier">
          {label?.carrierName || waybill.carrierCode} · 电子面单
        </span>
      </div>
      <div className="waybill-preview-barcode">
        运单号：{waybill.trackingNo}
      </div>
      <div className="waybill-preview-meta">
        {(label?.receiverName || label?.receiverAddress) && (
          <div>
            <b>收：</b>
            {[label.receiverName, label.receiverPhone, label.receiverAddress]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
        {(label?.senderName || label?.senderAddress) && (
          <div>
            <b>寄：</b>
            {[label.senderName, label.senderPhone, label.senderAddress]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
        {label?.itemSummary && (
          <div>
            <b>货品：</b>
            {label.itemSummary}
          </div>
        )}
      </div>
    </div>
  );
}
