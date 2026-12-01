import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { copyTextToClipboard } from "../utils/clipboard";
import { shortId } from "../utils/format";

export const PERMISSION_LABELS: Record<string, string> = {
  "platform.merchant.review": "商家审核与管理",
  "platform.clearance.review": "清仓商品上架审核",
  "platform.wholesale.review": "批发商品上架审核",
  "platform.catalog.manage": "全平台类目与商品管理",
  "platform.order.read": "全平台订单查阅",
  "platform.aftersales.decide": "售后争议平台裁决",
  "platform.payment.verify": "收款核验、退款与开票",
  "platform.reconciliation.read": "渠道账单核对",
  "platform.role.manage": "平台岗位与权限分配",
  "platform.audit.read": "平台操作日志查阅",
  "merchant.clearance.create": "发布清仓批次",
  "merchant.clearance.edit": "编辑与下架清仓批次",
  "merchant.wholesale.create": "发布批发商品",
  "merchant.wholesale.edit": "编辑报价与上下架",
  "merchant.inventory.read": "库存明细查看",
  "merchant.inventory.adjust": "库存盘点增减",
  "merchant.quote.read": "客户询价查看",
  "merchant.quote.reply": "客户询价报价回复",
  "merchant.order.read": "交易订单查看",
  "merchant.order.ship": "订单发货与备货",
  "merchant.pickup.verify": "门店自提码核销",
  "merchant.aftersales.read": "售后工单查看",
  "merchant.aftersales.review": "售后初审与退货验货",
  "merchant.refund.request": "发起售后退款单",
  "merchant.staff.manage": "员工权限与代发商管理",
  "merchant.shop.edit": "店铺资料与门店维护",
};

export function CopyId({
  id,
  label,
  len = 8,
  className = "",
  onCopied,
}: {
  id?: string | null;
  label?: string;
  len?: number;
  className?: string;
  onCopied?: (copiedValue: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!id) return <span className="muted-inline">—</span>;
  const display = label ?? shortId(id, len);
  const stateClass = copied
    ? "is-copied"
    : copyFailed
      ? "is-copy-failed"
      : "";

  const handleCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const ok = await copyTextToClipboard(id);
    if (!mountedRef.current) return;
    if (ok) {
      setCopyFailed(false);
      setCopied(true);
      onCopied?.(id);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1600);
    } else {
      setCopied(false);
      setCopyFailed(true);
      timerRef.current = window.setTimeout(() => {
        setCopyFailed(false);
        timerRef.current = null;
      }, 2600);
    }
  };

  return (
    <button
      type="button"
      className={`copy-id-pill ${stateClass} ${className}`.trim()}
      title={`点击复制完整编号：${id}`}
      onClick={(event) => {
        void handleCopy(event);
      }}
    >
      <span>
        {copied ? "已复制" : copyFailed ? "复制受限，请选中复制" : display}
      </span>
    </button>
  );
}

const iconPaths: Record<string, ReactNode> = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  shop: (
    <>
      <path d="M4 10h16v10H4z" />
      <path d="M3 10 5 4h14l2 6M8 10v10M16 10v10" />
    </>
  ),
  box: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z" />
      <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4.5V3h6v1.5M8 10h8M8 14h5" />
    </>
  ),
  truck: (
    <>
      <path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z" />
      <circle cx="7" cy="18" r="2" />
      <circle cx="18" cy="18" r="2" />
    </>
  ),
  chart: (
    <>
      <path d="M4 19V5M4 19h17" />
      <path d="m7 15 3-4 3 2 5-7" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 20 6v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6Z" />
      <path d="m8.5 12 2.3 2.3 4.8-5" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20c.4-3.2 2.4-5 6-5s5.6 1.8 6 5" />
      <path d="M16 5.5a3 3 0 0 1 0 5.7M17 15c2.5.3 3.8 2 4 4" />
    </>
  ),
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 5 5" />
    </>
  ),
  bell: (
    <>
      <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14M5 12h14" />
    </>
  ),
  arrow: (
    <>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </>
  ),
  chevron: <path d="m9 18 6-6-6-6" />,
  down: <path d="m6 9 6 6 6-6" />,
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M7 3v4M17 3v4M3 10h18" />
    </>
  ),
  cart: (
    <>
      <path d="M3 4h2l2 11h10l3-8H6" />
      <circle cx="9" cy="19" r="1.5" />
      <circle cx="17" cy="19" r="1.5" />
    </>
  ),
  heart: (
    <path d="M20.8 8.6c0 5.4-8.8 10-8.8 10s-8.8-4.6-8.8-10A4.6 4.6 0 0 1 12 6a4.6 4.6 0 0 1 8.8 2.6Z" />
  ),
  home: (
    <>
      <path d="m3 10 9-7 9 7v10H3z" />
      <path d="M9 20v-6h6v6" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4 21c.4-4 3-6 8-6s7.6 2 8 6" />
    </>
  ),
  back: <path d="m15 18-6-6 6-6" />,
  download: (
    <>
      <path d="M12 3v12M7 10l5 5 5-5M4 20h16" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  edit: (
    <>
      <path d="m4 16-.8 4.8L8 20l11-11-4-4Z" />
      <path d="m13 6 4 4" />
    </>
  ),
  logout: (
    <>
      <path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9" />
    </>
  ),
  question: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.8 9a2.4 2.4 0 0 1 4.7.8c0 1.6-2.5 2-2.5 3.5M12 16.5h.01" />
    </>
  ),
  list: (
    <>
      <path d="M8 6h12M8 12h12M8 18h12" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" strokeWidth="2.6" />
    </>
  ),
  inquiry: (
    <>
      <path d="M4 5h16v11H8l-4 4Z" />
      <path d="M8 9h8M8 12h5" />
    </>
  ),
  package: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z" />
      <path d="m4 7.5 8 4.5 8-4.5M12 12v9M8 5.2l8 4.5" />
    </>
  ),
  warehouse: (
    <>
      <path d="m3 9 9-5 9 5v12H3Z" />
      <path d="M7 21v-8h10v8M7 17h10" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3 2.8 20h18.4Z" />
      <path d="M12 9v5M12 17.5h.01" />
    </>
  ),
  coins: (
    <>
      <ellipse cx="9" cy="6" rx="6" ry="3" />
      <path d="M3 6v4c0 1.7 2.7 3 6 3s6-1.3 6-3V6M3 10v4c0 1.7 2.7 3 6 3" />
      <path d="M13 12c.8 1.2 2.7 2 4.5 2 2.5 0 4.5-1.1 4.5-2.5v-4C22 6.1 20 5 17.5 5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 7v5h-5M4 17v-5h5" />
      <path d="M6.1 8A7 7 0 0 1 19 11M5 13a7 7 0 0 0 12.9 3" />
    </>
  ),
  print: (
    <>
      <path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" />
      <path d="M7 14h10v7H7Z" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6M20 4l-9 9" />
      <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
    </>
  ),
};

export function Icon({
  name,
  size = 18,
  strokeWidth = 1.8,
}: {
  name: string;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {iconPaths[name] || iconPaths.grid}
    </svg>
  );
}
