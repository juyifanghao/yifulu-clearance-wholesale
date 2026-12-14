const FAVORITES_STORAGE_NS = "yifulu.buyer.favorites.v1";
const FOOTPRINTS_STORAGE_NS = "yifulu.buyer.footprints.v1";
const MAX_FAVORITES = 60;
const MAX_FOOTPRINTS = 24;

function scopeSuffix(userId?: string | null): string {
  const normalized = (userId ?? "").trim();
  return normalized ? normalized : "guest";
}

function readIdList(key: string): string[] {
  try {
    if (typeof window === "undefined") return [];
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function writeIdList(key: string, ids: string[]): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // 忽略无痕/配额受限场景下的本地存储错误
  }
}

export function loadFavoriteIds(userId?: string | null): string[] {
  return readIdList(`${FAVORITES_STORAGE_NS}.${scopeSuffix(userId)}`);
}

export function toggleFavoriteId(
  listingId: string,
  userId?: string | null,
): { ids: string[]; added: boolean } {
  const key = `${FAVORITES_STORAGE_NS}.${scopeSuffix(userId)}`;
  const existing = readIdList(key);
  const exists = existing.includes(listingId);
  const next = exists
    ? existing.filter((id) => id !== listingId)
    : [listingId, ...existing].slice(0, MAX_FAVORITES);
  writeIdList(key, next);
  return { ids: next, added: !exists };
}

export function removeFavoriteId(
  listingId: string,
  userId?: string | null,
): string[] {
  return removeFavoriteIds([listingId], userId);
}

export function removeFavoriteIds(
  idsToRemove: ReadonlyArray<string>,
  userId?: string | null,
): string[] {
  const removeSet = new Set(
    idsToRemove.map((id) => id.trim()).filter(Boolean),
  );
  const key = `${FAVORITES_STORAGE_NS}.${scopeSuffix(userId)}`;
  const existing = readIdList(key);
  if (removeSet.size === 0) return existing;
  const next = existing.filter((id) => !removeSet.has(id));
  writeIdList(key, next);
  return next;
}

export function loadFootprintIds(userId?: string | null): string[] {
  return readIdList(`${FOOTPRINTS_STORAGE_NS}.${scopeSuffix(userId)}`);
}

export function recordFootprintId(
  listingId: string,
  userId?: string | null,
): string[] {
  const trimmed = listingId.trim();
  if (!trimmed) return loadFootprintIds(userId);
  const key = `${FOOTPRINTS_STORAGE_NS}.${scopeSuffix(userId)}`;
  const existing = readIdList(key).filter((id) => id !== trimmed);
  const next = [trimmed, ...existing].slice(0, MAX_FOOTPRINTS);
  writeIdList(key, next);
  return next;
}

export function clearFootprintIds(userId?: string | null): string[] {
  const key = `${FOOTPRINTS_STORAGE_NS}.${scopeSuffix(userId)}`;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
  return [];
}
