import type { BuyerOrder, SavedBuyerAddress } from "./storefrontTypes";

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
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is SavedBuyerAddress =>
          Boolean(
            x &&
              typeof x === "object" &&
              typeof (x as SavedBuyerAddress).receiver === "string" &&
              typeof (x as SavedBuyerAddress).phone === "string" &&
              typeof (x as SavedBuyerAddress).address === "string",
          ),
      )
      .slice(0, 12);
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
    .slice(0, 12);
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

export function persistUserAddress(
  userId: string | undefined,
  entry: {
    id?: string;
    receiver: string;
    phone: string;
    address: string;
    makeDefault?: boolean;
  },
  existingList: SavedBuyerAddress[],
): SavedBuyerAddress[] {
  if (!userId) return existingList;
  const clean = {
    receiver: entry.receiver.trim(),
    phone: entry.phone.trim(),
    address: entry.address.trim(),
  };
  if (!clean.receiver || !clean.phone || !clean.address) return existingList;
  const fp = addressFingerprint(clean);
  const savedOnly = existingList.filter((item) => item.source !== "history");
  const makeDefault = entry.makeDefault ?? true;
  const deduped = savedOnly.filter(
    (item) => item.id !== entry.id && addressFingerprint(item) !== fp,
  );
  const target: SavedBuyerAddress = {
    id: entry.id && !entry.id.startsWith("hist_") ? entry.id : `addr_${Date.now()}`,
    receiver: clean.receiver,
    phone: clean.phone,
    address: clean.address,
    isDefault: makeDefault || deduped.length === 0,
    source: "saved" as const,
  };
  const next: SavedBuyerAddress[] = makeDefault
    ? [target, ...deduped.map((item) => ({ ...item, isDefault: false }))]
    : [...deduped, target];
  return writeUserAddressBook(userId, next);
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
