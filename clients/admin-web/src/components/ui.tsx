import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { productStatusLabel } from "../mock";
import type {
  Merchant,
  Order,
  PlatformPendingCounts,
  PlatformSection,
  Product,
  ProductMode,
  ProductStatus,
  Section,
  SellerType,
  ToastMessage,
  Workspace,
} from "../types";
import { copyTextToClipboard } from "../utils/clipboard";
import type { QueryErrorInfo } from "../utils/useRequestEpoch";
import { hasOpenOverlay } from "./Overlays";

export const money = (value: number) =>
  `¥${value.toLocaleString("zh-CN", {
    minimumFractionDigits: value < 10 && value % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;

export const compactMoney = (value: number) =>
  value >= 10000 ? `¥${(value / 10000).toFixed(1)}万` : money(value);

export const modeLabel: Record<ProductMode, string> = {
  clearance: "企业清仓",
  wholesale: "批发市场",
};

export const CATEGORY_LABELS: Record<string, string> = {
  GENERAL: "日用百货",
  HARDWARE: "五金工具",
  APPAREL: "服装鞋帽",
  OFFICE: "办公文具",
  PACKAGING: "包装耗材",
  EQUIPMENT: "商用设备",
  DISPLAY: "展示陈列",
  FURNITURE: "商用家具",
  CATERING: "餐饮耗材",
};

export const formatCategory = (raw?: string | null): string => {
  if (!raw) return "未分类";
  const trimmed = raw.trim();
  if (!trimmed) return "未分类";
  const upper = trimmed.toUpperCase();
  if (CATEGORY_LABELS[upper]) return CATEGORY_LABELS[upper];
  return trimmed;
};

export const formatCategories = (
  raw?: string | string[] | null,
  separator = " · ",
): string => {
  const parts = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[/,，·]+/)
      : [];
  const translated = Array.from(
    new Set(
      parts
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => formatCategory(item)),
    ),
  );
  return translated.length > 0 ? translated.join(separator) : "综合百货";
};

export const maskPhone = (phone?: string | null): string => {
  if (!phone) return "";
  const trimmed = phone.trim();
  if (!trimmed || trimmed === "—") return "";
  if (/^1\d{10}$/.test(trimmed)) {
    return `${trimmed.slice(0, 3)}****${trimmed.slice(7)}`;
  }
  return trimmed;
};

export const shortCode = (id?: string | null, len = 8): string => {
  if (!id) return "—";
  const raw = id.trim();
  if (!raw) return "—";
  if (/^(SKU-|SPU-|INV-|RED-|RECON-|DEMO-|ITEM-)/i.test(raw)) {
    return raw.length > 18 ? `${raw.slice(0, 16)}` : raw;
  }
  const stripped = raw.replace(
    /^(pay_ord_|refund_ord_|ord_|pay_|refund_|mer_|usr_|lst_|lot_|off_|quo_|as_|disp_|ship_|sup_|inv_|wxs_|recon_|role_|rb_|file_|SIMULATED_TX_|SIMULATED_REFUND_)/i,
    "",
  );
  const clean = stripped.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (!clean) return raw.slice(0, len).toUpperCase();
  return clean.slice(0, len);
};

export const shortId = (id?: string | null, len = 8): string => {
  if (!id || !id.trim()) return "—";
  const raw = id.trim();
  if (/^(SKU-|SPU-|INV-|RED-|RECON-|DEMO-|ITEM-)/i.test(raw)) {
    return raw;
  }
  if (/^SIMULATED_TX_/i.test(raw)) {
    return `模拟流水 #${shortCode(raw, 8)}`;
  }
  if (/^SIMULATED_REFUND_/i.test(raw)) {
    return `模拟退单 #${shortCode(raw, 8)}`;
  }
  return `#${shortCode(raw, len)}`;
};

export const formatBuyerContact = (
  receiver?: string | null,
  phone?: string | null,
  fallbackLabel = "采购客户",
): string => {
  const rec = receiver && receiver !== "—" ? receiver.trim() : "";
  const masked = maskPhone(phone);
  if (rec && masked) return `${rec} · ${masked}`;
  if (rec) return rec;
  if (masked) return `${fallbackLabel} · ${masked}`;
  return fallbackLabel;
};

export const PERMISSION_LABELS: Record<string, string> = {
  "platform.merchant.review": "商家准入与身份治理",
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

export const sellerTypeLabel: Record<SellerType, string> = {
  SELF_OPERATED: "自营",
  FACTORY: "工厂",
  MERCHANT: "商家",
};

export const sellerTypeFullLabel: Record<SellerType, string> = {
  SELF_OPERATED: "平台自营",
  FACTORY: "源头工厂",
  MERCHANT: "认证商家",
};

export function SellerTypeBadge({
  sellerType,
}: {
  sellerType?: SellerType | string | null;
}) {
  if (
    sellerType !== "SELF_OPERATED" &&
    sellerType !== "FACTORY" &&
    sellerType !== "MERCHANT"
  ) {
    return null;
  }
  const cls =
    sellerType === "SELF_OPERATED"
      ? "seller-self"
      : sellerType === "FACTORY"
        ? "seller-factory"
        : "seller-merchant";
  return (
    <span
      className={`seller-badge ${cls}`}
      title={sellerTypeFullLabel[sellerType]}
    >
      {sellerTypeLabel[sellerType]}
    </span>
  );
}

export function StatusBadge({
  status,
  tone,
}: {
  status: string;
  tone?: "blue" | "green" | "orange" | "red" | "gray";
}) {
  const inferred =
    tone ||
    (status.includes("待") ||
    status.includes("介入") ||
    status.includes("处理中") ||
    status.includes("退款中") ||
    status === "PENDING_REVIEW" ||
    status === "REQUESTED" ||
    status === "PENDING"
      ? "orange"
      : status.includes("完成") ||
          status.includes("经营中") ||
          status.includes("营业中") ||
          status.includes("在售") ||
          status.includes("一致") ||
          status.includes("已到账") ||
          status.includes("已退款") ||
          status.includes("已核验") ||
          status.includes("已开票") ||
          status.includes("已同步") ||
          status.includes("正常合作") ||
          status.includes("启用") ||
          status === "PUBLISHED" ||
          status === "ACTIVE" ||
          status === "SUCCEEDED" ||
          status === "VERIFIED"
        ? "green"
        : status.includes("售后") ||
            status.includes("驳回") ||
            status.includes("暂停") ||
            status.includes("差异") ||
            status.includes("异常") ||
            status.includes("失败") ||
            status.includes("耗尽") ||
            status.includes("停用") ||
            status === "REJECTED" ||
            status === "SUSPENDED"
          ? "red"
          : "gray");
  const text = productStatusLabel[status as ProductStatus] || status;
  return (
    <span className={`status status-${inferred}`}>
      <i />
      {text}
    </span>
  );
}

export function Avatar({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  return <span className={`avatar ${className}`}>{text.slice(0, 1)}</span>;
}

export function Toasts({ messages }: { messages: ToastMessage[] }) {
  return (
    <div className="toast-stack">
      {messages.map((message) => (
        <div key={message.id} className={`toast toast-${message.tone}`}>
          <span className="toast-dot" />
          {message.text}
        </div>
      ))}
    </div>
  );
}

const platformMenuGroups: Array<{
  group: string;
  items: Array<{
    section: PlatformSection;
    label: string;
    icon: string;
  }>;
}> = [
  {
    group: "经营概览",
    items: [{ section: "dashboard", label: "经营概览", icon: "grid" }],
  },
  {
    group: "准入与商品",
    items: [
      { section: "merchants", label: "商家准入与治理", icon: "shop" },
      { section: "clearance", label: "企业清仓审核", icon: "box" },
      { section: "wholesale", label: "批发商品审核", icon: "box" },
      { section: "products", label: "类目与商品", icon: "clipboard" },
    ],
  },
  {
    group: "履约与财务",
    items: [
      { section: "orders", label: "订单监管", icon: "truck" },
      { section: "aftersales", label: "售后与纠纷", icon: "shield" },
      { section: "finance", label: "财务与对账", icon: "coins" },
    ],
  },
  {
    group: "系统治理",
    items: [
      { section: "permissions", label: "角色与权限", icon: "users" },
      { section: "settings", label: "系统设置与审计", icon: "settings" },
    ],
  },
];

const merchantMenuGroups: Array<{
  group: string;
  items: Array<{
    section: Section;
    label: string;
    icon: string;
  }>;
}> = [
  {
    group: "经营概览",
    items: [
      { section: "dashboard", label: "经营概览", icon: "grid" },
      { section: "clearance", label: "企业清仓", icon: "box" },
      { section: "wholesale", label: "批发商品", icon: "box" },
    ],
  },
  {
    group: "交易与履约",
    items: [
      { section: "inventory", label: "库存与价格", icon: "chart" },
      { section: "quotes", label: "询价与报价", icon: "clipboard" },
      { section: "orders", label: "交易订单", icon: "truck" },
      { section: "aftersales", label: "售后服务", icon: "shield" },
    ],
  },
  {
    group: "店铺治理",
    items: [
      { section: "permissions", label: "员工与权限", icon: "users" },
      { section: "settings", label: "店铺设置", icon: "shop" },
    ],
  },
];

export function canSeeSection(
  workspace: "platform" | "merchant",
  section: PlatformSection,
  permissions?: string[],
) {
  if (!permissions) return true;
  if (section === "dashboard" || section === "settings") return true;
  const required: Partial<Record<PlatformSection, string[]>> =
    workspace === "platform"
      ? {
          merchants: ["platform.merchant.review"],
          clearance: ["platform.clearance.review", "platform.catalog.manage"],
          wholesale: ["platform.wholesale.review", "platform.catalog.manage"],
          products: [
            "platform.catalog.manage",
            "platform.clearance.review",
            "platform.wholesale.review",
          ],
          orders: ["platform.order.read", "platform.aftersales.decide"],
          aftersales: ["platform.aftersales.decide"],
          finance: ["platform.payment.verify", "platform.reconciliation.read"],
          permissions: ["platform.role.manage"],
        }
      : {
          products: [
            "merchant.wholesale.create",
            "merchant.wholesale.edit",
            "merchant.clearance.create",
            "merchant.clearance.edit",
            "merchant.inventory.read",
          ],
          clearance: [
            "merchant.clearance.create",
            "merchant.clearance.edit",
            "merchant.inventory.read",
          ],
          wholesale: [
            "merchant.wholesale.create",
            "merchant.wholesale.edit",
            "merchant.inventory.read",
          ],
          inventory: ["merchant.inventory.read", "merchant.inventory.adjust"],
          suppliers: [
            "merchant.staff.manage",
            "merchant.order.read",
            "merchant.order.ship",
            "merchant.wholesale.create",
            "merchant.wholesale.edit",
          ],
          quotes: ["merchant.quote.read", "merchant.quote.reply"],
          orders: [
            "merchant.order.read",
            "merchant.order.ship",
            "merchant.pickup.verify",
          ],
          aftersales: [
            "merchant.aftersales.read",
            "merchant.aftersales.review",
            "merchant.refund.request",
          ],
          permissions: ["merchant.staff.manage"],
        };
  return Boolean(
    required[section]?.some((permission) => permissions.includes(permission)),
  );
}

interface SearchHit {
  key: string;
  kind: "商品" | "订单" | "商家";
  title: string;
  sub: string;
  target: PlatformSection;
  filterKeyword: string;
}

const isEditableElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
};

const WORKSPACE_NAME_LABEL: Record<Workspace, string> = {
  platform: "平台管理端",
  merchant: "商家工作台",
  supplier: "代发供应商门户",
  buyer: "采购商城",
};

export function QuickSearchBar({
  workspace,
  permissions,
  products = [],
  orders = [],
  merchants = [],
  onNavigate,
  onSelectSearch,
  className = "",
}: {
  workspace: "platform" | "merchant";
  permissions?: string[];
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  onNavigate: (section: PlatformSection) => void;
  onSelectSearch?: (section: PlatformSection, keyword: string) => void;
  className?: string;
}) {
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "/" && hasOpenOverlay()) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        if (hasOpenOverlay()) return;
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setFocused(true);
        return;
      }
      if (
        event.key === "/" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        inputRef.current?.focus();
        setFocused(true);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (
        wrapRef.current &&
        event.target instanceof Node &&
        !wrapRef.current.contains(event.target)
      ) {
        setFocused(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  const hits = useMemo(() => {
    const keyword = q.trim().toLowerCase();
    if (!keyword) return [] as SearchHit[];
    const result: SearchHit[] = [];

    if (canSeeSection(workspace, "products", permissions)) {
      for (const p of products) {
        const hay = `${p.title} ${p.skuCode ?? ""} ${formatCategory(p.category)} ${p.merchantName}`.toLowerCase();
        if (hay.includes(keyword)) {
          const target: PlatformSection =
            workspace === "merchant"
              ? p.mode === "clearance"
                ? "clearance"
                : "products"
              : "products";
          result.push({
            key: `p-${p.id}`,
            kind: "商品",
            title: p.title,
            sub: `${p.merchantName} · ${formatCategory(p.category)} · ${money(p.price)}`,
            target,
            filterKeyword: p.title,
          });
          if (result.length >= 4) break;
        }
      }
    }

    if (canSeeSection(workspace, "orders", permissions)) {
      for (const o of orders) {
        const hay = `${o.id} ${shortCode(o.id)} ${o.buyer} ${o.item} ${o.merchant}`.toLowerCase();
        if (hay.includes(keyword)) {
          result.push({
            key: `o-${o.id}`,
            kind: "订单",
            title: `${shortId(o.id)} · ${o.item}`,
            sub: `${o.buyer} · ${money(o.amount)} · ${o.status}`,
            target: "orders",
            filterKeyword: o.id,
          });
          if (result.length >= 7) break;
        }
      }
    }

    if (workspace === "platform" && canSeeSection("platform", "merchants", permissions)) {
      for (const m of merchants) {
        const hay = `${m.name} ${m.id} ${formatCategories(m.category)} ${m.servicePhone ?? ""}`.toLowerCase();
        if (hay.includes(keyword)) {
          result.push({
            key: `m-${m.id}`,
            kind: "商家",
            title: m.name,
            sub: `${formatCategories(m.category)} · ${m.products} 款商品`,
            target: "merchants",
            filterKeyword: m.name,
          });
          if (result.length >= 9) break;
        }
      }
    }

    return result.slice(0, 8);
  }, [q, workspace, permissions, products, orders, merchants]);

  useEffect(() => {
    setActiveIndex(0);
  }, [q]);

  const selectHit = (hit: SearchHit) => {
    onSelectSearch?.(hit.target, hit.filterKeyword);
    onNavigate(hit.target);
    setQ("");
    setFocused(false);
    inputRef.current?.blur();
  };

  return (
    <div className={`quick-search-wrap ${className}`.trim()} ref={wrapRef}>
      <div className={`global-search ${focused ? "is-focused" : ""}`}>
        <Icon name="search" size={15} />
        <input
          ref={inputRef}
          value={q}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setFocused(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && hits.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev + 1) % hits.length);
            } else if (e.key === "ArrowUp" && hits.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev - 1 + hits.length) % hits.length);
            } else if (e.key === "Enter" && hits[activeIndex]) {
              e.preventDefault();
              selectHit(hits[activeIndex]);
            } else if (e.key === "Escape") {
              setQ("");
              setFocused(false);
              inputRef.current?.blur();
            }
          }}
          placeholder={
            workspace === "platform"
              ? "搜索商品、订单或商家…"
              : "搜索商品、订单或收货人…"
          }
          aria-label="全局快捷搜索"
        />
        {!q && !focused && <kbd className="search-kbd">Ctrl K</kbd>}
        {q && (
          <button
            type="button"
            className="quick-search-clear"
            onClick={() => {
              setQ("");
              inputRef.current?.focus();
            }}
            aria-label="清空搜索"
          >
            <Icon name="close" size={13} />
          </button>
        )}
      </div>
      {focused && q.trim().length > 0 && (
        <div className="quick-search-dropdown" role="listbox">
          {hits.length > 0 ? (
            <>
              {hits.map((hit, idx) => (
                <button
                  type="button"
                  key={hit.key}
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`quick-search-item ${idx === activeIndex ? "is-highlighted" : ""}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectHit(hit)}
                >
                  <span className="quick-search-tag">{hit.kind}</span>
                  <span className="quick-search-main">
                    <b>{hit.title}</b>
                    <small>{hit.sub}</small>
                  </span>
                  <Icon name="chevron" size={14} />
                </button>
              ))}
              <div className="quick-search-foot">
                <span>↑↓ 选择 · Enter 直达筛选 · Esc 关闭</span>
              </div>
            </>
          ) : (
            <div className="quick-search-empty">未找到匹配项，试试其他关键词</div>
          )}
        </div>
      )}
    </div>
  );
}

export function Shell({
  workspace,
  section,
  permissions,
  merchantName = "当前商家",
  userName,
  userRoleLabel,
  pendingOrderCount,
  pendingCounts,
  products,
  orders,
  merchants,
  availableWorkspaces = ["platform"],
  onWorkspaceChange,
  onSectionChange,
  onQuickSearchSelect,
  onLogout,
  children,
}: {
  workspace: "platform" | "merchant";
  section: PlatformSection;
  permissions?: string[];
  merchantName?: string;
  userName?: string;
  userRoleLabel?: string;
  pendingOrderCount?: number;
  pendingCounts?: PlatformPendingCounts;
  products?: Product[];
  orders?: Order[];
  merchants?: Merchant[];
  availableWorkspaces?: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onSectionChange: (section: PlatformSection) => void;
  onQuickSearchSelect?: (section: PlatformSection, keyword: string) => void;
  onLogout?: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!accountOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        accountRef.current &&
        event.target instanceof Node &&
        !accountRef.current.contains(event.target)
      ) {
        setAccountOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !hasOpenOverlay()) {
        setAccountOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [accountOpen]);

  const rawGroups =
    workspace === "platform" ? platformMenuGroups : merchantMenuGroups;
  const visibleGroups = rawGroups
    .map((group) => ({
      group: group.group,
      items: group.items.filter((item) =>
        canSeeSection(workspace, item.section, permissions),
      ),
    }))
    .filter((group) => group.items.length > 0);
  const flatMenu = visibleGroups.flatMap((g) => g.items);

  const title = workspace === "platform" ? "平台管理" : "商家工作台";
  const displayUser =
    userName || (workspace === "platform" ? "平台账号" : merchantName);
  const displayRole =
    userRoleLabel || (workspace === "platform" ? "平台岗位" : "商家成员");
  const roleChips = displayRole
    .split(" / ")
    .map((item) => item.trim())
    .filter(Boolean);

  const badgeForSection = (sec: PlatformSection): number => {
    if (workspace === "platform") {
      if (sec === "merchants") return pendingCounts?.merchants ?? 0;
      if (sec === "clearance") return pendingCounts?.clearance ?? 0;
      if (sec === "wholesale") return pendingCounts?.wholesale ?? 0;
      if (sec === "aftersales") return pendingCounts?.aftersales ?? 0;
      if (sec === "finance") return pendingCounts?.finance ?? 0;
      if (sec === "orders") {
        return pendingCounts?.orders ?? pendingOrderCount ?? 0;
      }
    }
    if (sec === "orders") return pendingOrderCount ?? 0;
    return 0;
  };

  return (
    <div className={`console-shell ${mobileOpen ? "sidebar-open" : ""}`}>
      <aside className="sidebar">
        <div className="brand-wrap">
          <div className="brand-mark">易</div>
          <div>
            <div className="brand-name">易富路</div>
            <div className="brand-caption">清仓与批发运营中心</div>
          </div>
          <button
            type="button"
            className="sidebar-close"
            onClick={() => setMobileOpen(false)}
            aria-label="收起侧栏"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="workspace-switch">
          <span className="workspace-icon">
            <Icon
              name={workspace === "platform" ? "shield" : "shop"}
              size={15}
            />
          </span>
          <select
            value={workspace}
            onChange={(e) => onWorkspaceChange(e.target.value as Workspace)}
            aria-label="切换工作台"
          >
            {availableWorkspaces.includes("platform") && (
              <option value="platform">平台管理端</option>
            )}
            {availableWorkspaces.includes("merchant") && (
              <option value="merchant">商家工作台</option>
            )}
            {availableWorkspaces.includes("supplier") && (
              <option value="supplier">代发供应商门户</option>
            )}
            {availableWorkspaces.includes("buyer") && (
              <option value="buyer">采购商城</option>
            )}
          </select>
          <Icon name="down" size={14} />
        </div>
        <nav className="side-nav" aria-label="主导航">
          {visibleGroups.map((group) => (
            <div className="side-nav-group" key={group.group}>
              <div className="sidebar-label">{group.group}</div>
              {group.items.map((item) => {
                const count = badgeForSection(item.section);
                return (
                  <button
                    type="button"
                    key={item.section}
                    className={`side-link ${section === item.section ? "active" : ""}`}
                    onClick={() => {
                      onSectionChange(item.section);
                      setMobileOpen(false);
                    }}
                  >
                    <Icon name={item.icon} size={17} />
                    <span>{item.label}</span>
                    {count > 0 && <span className="menu-count">{count}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-user">
            <Avatar text={displayUser} />
            <div>
              <b>{displayUser}</b>
              <span>{displayRole}</span>
            </div>
            {onLogout && (
              <button
                type="button"
                className="sidebar-logout-btn"
                onClick={onLogout}
                title="退出登录"
                aria-label="退出登录"
              >
                <Icon name="logout" size={16} />
              </button>
            )}
          </div>
        </div>
      </aside>
      <div className="shell-body">
        <header className="topbar">
          <button
            type="button"
            className="mobile-menu"
            onClick={() => setMobileOpen(true)}
            aria-label="展开菜单"
          >
            <Icon name="grid" size={20} />
          </button>
          <div className="breadcrumb">
            <span>{title}</span>
            <Icon name="chevron" size={14} />
            <strong>
              {flatMenu.find((item) => item.section === section)?.label ||
                "经营概览"}
            </strong>
          </div>
          <div className="topbar-actions">
            <QuickSearchBar
              workspace={workspace}
              permissions={permissions}
              products={products}
              orders={orders}
              merchants={merchants}
              onNavigate={onSectionChange}
              onSelectSearch={onQuickSearchSelect}
            />
            <a href="#market" className="storefront-jump-link">
              <Icon name="cart" size={15} />
              <span>逛采购商城</span>
            </a>
            <div className="account-popover-wrap" ref={accountRef}>
              <button
                type="button"
                className={`top-avatar-btn ${accountOpen ? "is-open" : ""}`}
                onClick={() => setAccountOpen((prev) => !prev)}
                aria-expanded={accountOpen}
                aria-label="账号与工作台菜单"
              >
                <Avatar text={displayUser} />
                <span className="top-avatar-meta">
                  <b>{displayUser}</b>
                  <small>{roleChips[0] ?? displayRole}</small>
                </span>
                <Icon name="down" size={13} />
              </button>
              {accountOpen && (
                <div className="account-popover" role="menu">
                  <div className="account-popover-head">
                    <Avatar text={displayUser} className="avatar-lg" />
                    <div>
                      <b>{displayUser}</b>
                      <div className="account-role-pills">
                        {roleChips.map((chip) => (
                          <span key={chip} className="account-role-pill">
                            {chip}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  {availableWorkspaces.length > 1 && (
                    <div className="account-popover-group">
                      <span className="account-popover-label">切换工作台</span>
                      {availableWorkspaces.map((ws) => (
                        <button
                          key={ws}
                          type="button"
                          className={`account-popover-item ${ws === workspace ? "is-current" : ""}`}
                          onClick={() => {
                            setAccountOpen(false);
                            onWorkspaceChange(ws);
                          }}
                        >
                          <Icon
                            name={
                              ws === "platform"
                                ? "shield"
                                : ws === "buyer"
                                  ? "cart"
                                  : "shop"
                            }
                            size={15}
                          />
                          <span>{WORKSPACE_NAME_LABEL[ws]}</span>
                          {ws === workspace && <em>当前</em>}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="account-popover-group">
                    <button
                      type="button"
                      className="account-popover-item"
                      onClick={() => {
                        setAccountOpen(false);
                        onSectionChange("settings");
                      }}
                    >
                      <Icon name="settings" size={15} />
                      <span>
                        {workspace === "platform"
                          ? "系统运行与审计日志"
                          : "店铺设置"}
                      </span>
                    </button>
                    {onLogout && (
                      <button
                        type="button"
                        className="account-popover-item is-danger"
                        onClick={() => {
                          setAccountOpen(false);
                          onLogout();
                        }}
                      >
                        <Icon name="logout" size={15} />
                        <span>退出当前账号</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}

export function PageTitle({
  title,
  desc,
  action,
  children,
}: {
  eyebrow?: string;
  title: string;
  desc?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      <div className="page-title-actions">
        {action}
        {children}
      </div>
    </div>
  );
}

export function StatCard({
  label,
  value,
  delta,
  icon,
  tone = "blue",
  disabled = false,
  title,
  onClick,
}: {
  label: string;
  value: string;
  delta?: string;
  icon: string;
  tone?: string;
  disabled?: boolean;
  title?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`stat-card stat-${tone}`}
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      <div className="stat-head">
        <span>{label}</span>
        <span className="stat-icon">
          <Icon name={icon} size={18} />
        </span>
      </div>
      <strong>{value}</strong>
      {delta && (
        <div className="stat-foot">
          <span>{delta}</span>
          <Icon name="arrow" size={14} />
        </div>
      )}
    </button>
  );
}

export function TrendChart({ color = "#2563eb" }: { color?: string }) {
  return (
    <div className="trend-chart">
      <svg
        viewBox="0 0 700 190"
        preserveAspectRatio="none"
        role="img"
        aria-label="近七日趋势图"
      >
        <defs>
          <linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".18" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0 158 C54 149 63 116 104 130 S174 117 218 126 S287 97 332 111 S394 100 440 90 S490 114 535 84 S600 86 700 40 L700 190 L0 190Z"
          fill="url(#chartFill)"
        />
        <path
          d="M0 158 C54 149 63 116 104 130 S174 117 218 126 S287 97 332 111 S394 100 440 90 S490 114 535 84 S600 86 700 40"
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
      <div className="chart-labels">
        <span>11/10</span>
        <span>11/11</span>
        <span>11/12</span>
        <span>11/13</span>
        <span>11/14</span>
        <span>11/15</span>
        <span>11/16</span>
      </div>
    </div>
  );
}

export function Panel({
  title,
  action,
  children,
  className = "",
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({
  title = "暂无数据",
  desc = "换个筛选条件再试试",
}: {
  title?: string;
  desc?: string;
}) {
  return (
    <div className="empty-state">
      <div className="empty-illustration">
        <Icon name="box" size={28} strokeWidth={1.5} />
      </div>
      <b>{title}</b>
      <span>{desc}</span>
    </div>
  );
}

export function QueryErrorBanner({
  error,
  onRetry,
  compact = false,
  title,
}: {
  error: QueryErrorInfo | string | null | undefined;
  onRetry?: () => void;
  compact?: boolean;
  title?: string;
}) {
  if (!error) return null;
  if (typeof error === "string" && !error.trim()) return null;

  const kind = typeof error === "string" ? "network" : error.kind;
  const rawMessage =
    typeof error === "string"
      ? error.trim()
      : error.message.trim() || "网络连接异常，请稍后重试";

  const iconName =
    kind === "unauthorized"
      ? "user"
      : kind === "forbidden"
        ? "shield"
        : "alert";

  const bannerMessage =
    kind === "unauthorized"
      ? "登录会话已失效，请重新登录后继续操作"
      : kind === "forbidden"
        ? "当前账号暂无该模块访问权限，或所属主体已停用"
        : `${title ?? "数据加载失败"}：${rawMessage}`;

  return (
    <div
      className={`query-error-banner is-${kind} ${compact ? "is-compact" : ""}`.trim()}
      role="alert"
    >
      <span className="query-error-banner-icon">
        <Icon name={iconName} size={compact ? 15 : 17} />
      </span>
      <div className="query-error-banner-body">
        <span>{bannerMessage}</span>
      </div>
      {kind === "network" && onRetry && (
        <button
          type="button"
          className="btn btn-secondary btn-xs query-error-retry-btn"
          onClick={onRetry}
        >
          <Icon name="refresh" size={13} />
          <span>重新加载</span>
        </button>
      )}
    </div>
  );
}
