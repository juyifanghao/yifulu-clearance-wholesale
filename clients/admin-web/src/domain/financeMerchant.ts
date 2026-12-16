import type { Merchant, SellerType } from "../types";
import { shortId } from "../utils/format";

export interface FinanceMerchantRef {
  merchantId: string;
  _merchantName?: string | null;
  _sellerType?: SellerType | null;
}

export function buildFinanceMerchantNameMap(
  merchants: readonly Pick<Merchant, "id" | "name">[],
  ...collections: ReadonlyArray<readonly FinanceMerchantRef[]>
): Map<string, string> {
  const map = new Map<string, string>();
  for (const merchant of merchants) {
    const name = merchant.name?.trim();
    if (merchant.id && name) map.set(merchant.id, name);
  }
  for (const rows of collections) {
    for (const row of rows) {
      const id = row.merchantId?.trim();
      const name = row._merchantName?.trim();
      if (id && name && !map.has(id)) map.set(id, name);
    }
  }
  return map;
}

export const PLATFORM_RECONCILIATION_MERCHANT_LABEL = "平台级汇总（跨商家）";

export function formatUnknownMerchantLabel(merchantId?: string | null): string {
  const id = merchantId?.trim() ?? "";
  return id ? `未知商家（${shortId(id, 6)}）` : "未知商家";
}

export function resolveReconciliationMerchantName(
  item: FinanceMerchantRef,
  merchantNames?: ReadonlyMap<string, string>,
): string {
  const id = item.merchantId?.trim() ?? "";
  if (!id) {
    return item._merchantName?.trim() || PLATFORM_RECONCILIATION_MERCHANT_LABEL;
  }
  return resolveFinanceMerchantName(item, merchantNames);
}

export function resolveReconciliationMerchantSearchName(
  item: FinanceMerchantRef,
  merchantNames?: ReadonlyMap<string, string>,
): string {
  const id = item.merchantId?.trim() ?? "";
  if (!id) {
    const fromRow = item._merchantName?.trim();
    return fromRow
      ? `${fromRow} ${PLATFORM_RECONCILIATION_MERCHANT_LABEL}`
      : PLATFORM_RECONCILIATION_MERCHANT_LABEL;
  }
  return resolveFinanceMerchantSearchName(item, merchantNames);
}

export function resolveFinanceMerchantName(
  item: FinanceMerchantRef,
  merchantNames?: ReadonlyMap<string, string>,
): string {
  const fromRow = item._merchantName?.trim();
  if (fromRow) return fromRow;
  const fromMap = item.merchantId ? merchantNames?.get(item.merchantId)?.trim() : "";
  if (fromMap) return fromMap;
  return formatUnknownMerchantLabel(item.merchantId);
}

export function resolveFinanceMerchantSearchName(
  item: FinanceMerchantRef,
  merchantNames?: ReadonlyMap<string, string>,
): string {
  const fromRow = item._merchantName?.trim();
  if (fromRow) return fromRow;
  const fromMap = item.merchantId ? merchantNames?.get(item.merchantId)?.trim() : "";
  return fromMap || "";
}

export function formatFinanceMerchantOptionLabel(
  merchantId: string,
  merchantNames?: ReadonlyMap<string, string>,
): string {
  const trimmed = merchantId.trim();
  if (!trimmed) return PLATFORM_RECONCILIATION_MERCHANT_LABEL;
  const name = merchantNames?.get(trimmed)?.trim();
  return name
    ? `${name}（${shortId(trimmed, 6)}）`
    : formatUnknownMerchantLabel(trimmed);
}

export function collectKnownFinanceMerchantIds(
  merchants: readonly Pick<Merchant, "id">[],
  ...collections: ReadonlyArray<readonly FinanceMerchantRef[]>
): string[] {
  const ids = new Set<string>();
  for (const merchant of merchants) {
    const id = merchant.id?.trim();
    if (id) ids.add(id);
  }
  for (const rows of collections) {
    for (const row of rows) {
      const id = row.merchantId?.trim();
      if (id) ids.add(id);
    }
  }
  return Array.from(ids);
}
