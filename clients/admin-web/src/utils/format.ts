import type { ProductMode } from "../types";

export { formatMoneyYuan as money, formatCompactMoneyYuan as compactMoney } from "../domain/money";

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

const DYNAMIC_CATEGORY_LABELS = new Map<string, string>();
const RAW_CATEGORY_CODE_RE = /^[A-Z][A-Z0-9_]+$/;

/** 注册动态拉取的平台类目名称映射，供全局 `formatCategory` / `formatCategories` 统一解析。 */
export const registerCategoryLabels = (
  categories: ReadonlyArray<{ code?: string | null; name?: string | null }>,
): void => {
  for (const item of categories) {
    const code = item.code?.trim().toUpperCase();
    const name = item.name?.trim();
    if (code && name) {
      DYNAMIC_CATEGORY_LABELS.set(code, name);
    }
  }
};

export const formatCategory = (
  raw?: string | null,
  customLabels?: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
): string => {
  if (!raw) return "未分类";
  const trimmed = raw.trim();
  if (!trimmed) return "未分类";
  const upper = trimmed.toUpperCase();
  if (customLabels) {
    const customHit =
      customLabels instanceof Map
        ? customLabels.get(upper) ?? customLabels.get(trimmed)
        : (customLabels as Readonly<Record<string, string>>)[upper] ??
          (customLabels as Readonly<Record<string, string>>)[trimmed];
    if (customHit) return customHit;
  }
  const dynamicHit = DYNAMIC_CATEGORY_LABELS.get(upper);
  if (dynamicHit) return dynamicHit;
  if (CATEGORY_LABELS[upper]) return CATEGORY_LABELS[upper];
  if (RAW_CATEGORY_CODE_RE.test(trimmed)) {
    return `扩展类目（${trimmed}）`;
  }
  return trimmed;
};

export const formatCategories = (
  raw?: string | string[] | null,
  separator = " · ",
  customLabels?: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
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
        .map((item) => formatCategory(item, customLabels)),
    ),
  );
  return translated.length > 0 ? translated.join(separator) : "综合百货";
};

const MAINLAND_MOBILE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/;

export const extractMainlandMobile = (text?: string | null): string => {
  if (!text) return "";
  const match = String(text).match(MAINLAND_MOBILE_RE);
  return match ? match[0] : "";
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

const SHORT_CODE_PREFIX_RE =
  /^(SIMULATED_REFUND_|SIMULATED_TX_|refund_ord_|refund_as_|pay_ord_|late_ord_|inv_ord_|voucher_|checkout_|refund_|quote_|recon_|audit_|late_|disp_|ship_|role_|file_|invp_|unit_|bind_|ord_|pay_|mer_|usr_|lst_|lot_|off_|quo_|sup_|inv_|wxs_|mix_|apt_|as_|rb_|pp_)/i;

export const shortCode = (id?: string | null, len = 8): string => {
  if (!id) return "—";
  const raw = id.trim();
  if (!raw) return "—";
  if (/^(SKU-|SPU-|INV-|RED-|RECON-|DEMO-|ITEM-)/i.test(raw)) {
    return raw.length > 18 ? `${raw.slice(0, 16)}` : raw;
  }
  const stripped = raw.replace(SHORT_CODE_PREFIX_RE, "");
  const clean = stripped.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (!clean) {
    const fallback = raw.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    return (fallback || raw.toUpperCase()).slice(0, len);
  }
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
  const trimmedReceiver = receiver && receiver !== "—" ? receiver.trim() : "";
  const rec = trimmedReceiver && !/^\*+$/.test(trimmedReceiver) ? trimmedReceiver : "";
  const masked = maskPhone(phone);
  if (rec && masked) return `${rec} · ${masked}`;
  if (rec) return rec;
  if (masked) return `${fallbackLabel} · ${masked}`;
  return fallbackLabel;
};
