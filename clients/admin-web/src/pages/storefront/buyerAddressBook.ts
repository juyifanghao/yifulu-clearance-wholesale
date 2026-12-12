import { isRecord } from "../../services/apiBoundary";
import { isValidContactPhone } from "./address-book/addressBookFormModel";
import type { BuyerOrder, SavedBuyerAddress } from "./storefrontTypes";

export const MAX_SAVED_ADDRESSES = 12;
export const MAX_SAVED_ADDRESSES_MESSAGE =
  "最多保存 12 条常用收货地址，请先删除不再使用的地址";

export interface PersistUserAddressEntry {
  id?: string;
  receiver: string;
  phone: string;
  address: string;
  makeDefault?: boolean;
}

export type PersistUserAddressResult =
  | { ok: true; list: SavedBuyerAddress[] }
  | {
      ok: false;
      reason: "NO_USER" | "INVALID" | "LIMIT_REACHED";
      error: string;
      list: SavedBuyerAddress[];
    };

export function addressStorageKeyOf(userId: string): string {
  return `yifulu.buyer.addresses.${userId}`;
}

export function addressFingerprint(a: {
  receiver: string;
  phone: string;
  address: string;
}): string {
  return `${a.receiver.trim()}|${a.phone.trim()}|${a.address.trim()}`;
}

export function readUserAddressBook(
  userId: string | undefined,
): SavedBuyerAddress[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(addressStorageKeyOf(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is SavedBuyerAddress =>
          isRecord(x) &&
          typeof x.id === "string" &&
          x.id.trim().length > 0 &&
          typeof x.receiver === "string" &&
          typeof x.phone === "string" &&
          typeof x.address === "string",
      )
      .slice(0, MAX_SAVED_ADDRESSES);
  } catch {
    return [];
  }
}

export function writeUserAddressBook(
  userId: string | undefined,
  list: SavedBuyerAddress[],
): SavedBuyerAddress[] {
  if (!userId) return list;
  const trimmed = list
    .filter((x) => x.source !== "history")
    .slice(0, MAX_SAVED_ADDRESSES);
  if (trimmed.length > 0 && !trimmed.some((item) => item.isDefault)) {
    trimmed[0] = { ...trimmed[0], isDefault: true };
  }
  try {
    localStorage.setItem(addressStorageKeyOf(userId), JSON.stringify(trimmed));
  } catch {
    // Ignore storage write failure
  }
  return trimmed;
}

export function tryPersistUserAddress(
  userId: string | undefined,
  entry: PersistUserAddressEntry,
  existingList: SavedBuyerAddress[],
): PersistUserAddressResult {
  const savedOnly = existingList.filter((item) => item.source !== "history");
  if (!userId) {
    return {
      ok: false,
      reason: "NO_USER",
      error: "请先登录后再保存常用收货地址",
      list: savedOnly,
    };
  }
  const clean = {
    receiver: entry.receiver.trim(),
    phone: entry.phone.trim(),
    address: entry.address.trim(),
  };
  if (!clean.receiver || !clean.phone || !clean.address) {
    return {
      ok: false,
      reason: "INVALID",
      error: "请填写完整的收货人、联系电话与收货地址",
      list: savedOnly,
    };
  }
  if (!isValidContactPhone(clean.phone)) {
    return {
      ok: false,
      reason: "INVALID",
      error: "请填写有效的收货人联系电话",
      list: savedOnly,
    };
  }
  const fp = addressFingerprint(clean);
  const isEditingExisting = Boolean(
    entry.id &&
      !entry.id.startsWith("hist_") &&
      savedOnly.some((item) => item.id === entry.id),
  );
  const deduped = savedOnly.filter(
    (item) => item.id !== entry.id && addressFingerprint(item) !== fp,
  );
  if (!isEditingExisting && deduped.length >= MAX_SAVED_ADDRESSES) {
    return {
      ok: false,
      reason: "LIMIT_REACHED",
      error: MAX_SAVED_ADDRESSES_MESSAGE,
      list: savedOnly,
    };
  }
  const makeDefault = entry.makeDefault ?? true;
  const target: SavedBuyerAddress = {
    id:
      entry.id && !entry.id.startsWith("hist_")
        ? entry.id
        : `addr_${Date.now()}`,
    receiver: clean.receiver,
    phone: clean.phone,
    address: clean.address,
    isDefault: makeDefault || deduped.length === 0,
    source: "saved" as const,
  };
  const next: SavedBuyerAddress[] = makeDefault
    ? [target, ...deduped.map((item) => ({ ...item, isDefault: false }))]
    : [...deduped, target];
  return { ok: true, list: writeUserAddressBook(userId, next) };
}

export function persistUserAddress(
  userId: string | undefined,
  entry: PersistUserAddressEntry,
  existingList: SavedBuyerAddress[],
): SavedBuyerAddress[] {
  const result = tryPersistUserAddress(userId, entry, existingList);
  return result.ok ? result.list : existingList;
}

export function deleteUserAddress(
  userId: string | undefined,
  addressId: string,
  existingList: SavedBuyerAddress[],
): SavedBuyerAddress[] {
  if (!userId) return existingList;
  const next = existingList.filter(
    (item) => item.source !== "history" && item.id !== addressId,
  );
  return writeUserAddressBook(userId, next);
}

export function setDefaultUserAddress(
  userId: string | undefined,
  addressId: string,
  existingList: SavedBuyerAddress[],
): SavedBuyerAddress[] {
  if (!userId) return existingList;
  const savedOnly = existingList.filter((item) => item.source !== "history");
  const hit = savedOnly.find((item) => item.id === addressId);
  if (!hit) return savedOnly;
  const next = [
    { ...hit, isDefault: true },
    ...savedOnly
      .filter((item) => item.id !== addressId)
      .map((item) => ({ ...item, isDefault: false })),
  ];
  return writeUserAddressBook(userId, next);
}

export function mergeOrdersIntoAddresses(
  localList: SavedBuyerAddress[],
  orders: BuyerOrder[],
): SavedBuyerAddress[] {
  const seen = new Set(localList.map(addressFingerprint));
  const merged = [...localList];
  const sortedOrders = [...orders].sort((a, b) =>
    String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")),
  );
  for (const order of sortedOrders) {
    const d = order.delivery;
    if (
      d &&
      d.method === "SHIP" &&
      d.receiver?.trim() &&
      d.phone?.trim() &&
      d.address?.trim()
    ) {
      const candidate = {
        receiver: d.receiver.trim(),
        phone: d.phone.trim(),
        address: d.address.trim(),
      };
      const fp = addressFingerprint(candidate);
      if (!seen.has(fp)) {
        seen.add(fp);
        merged.push({
          id: `hist_${order.id}`,
          ...candidate,
          isDefault: merged.length === 0,
          source: "history",
        });
      }
    }
    if (merged.length >= 10) break;
  }
  return merged;
}
