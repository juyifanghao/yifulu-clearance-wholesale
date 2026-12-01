import type { ProductMode } from "../types";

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
