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

export function formatUnknownMerchantLabel(merchantId?: string | null): string {
  const id = merchantId?.trim() ?? "";
  return id ? `未知商家（${shortId(id, 6)}）` : "未知商家";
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
  const name = merchantNames?.get(merchantId)?.trim();
  return name ? `${name}（${shortId(merchantId, 6)}）` : formatUnknownMerchantLabel(merchantId);
}

export function collectKnownFinanceMerchantIds(
  merchants: readonly Pick<Merchant, "id">[],
  ...collections: ReadonlyArray<readonly FinanceMerchantRef[]>
): string[] {
  const ids = new Set<string>();
  for (const merchant of merchants) {
    if (merchant.id) ids.add(merchant.id);
  }
  for (const rows of collections) {
    for (const row of rows) {
      if (row.merchantId) ids.add(row.merchantId);
    }
  }
  return Array.from(ids);
}
