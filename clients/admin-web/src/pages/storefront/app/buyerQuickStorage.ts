const FAVORITES_KEY_PREFIX = "yifulu.buyer.favorites.v1";
const FOOTPRINTS_KEY_PREFIX = "yifulu.buyer.footprints.v1";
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
  return readIdList(`${FAVORITES_KEY_PREFIX}.${scopeSuffix(userId)}`);
}

export function toggleFavoriteId(
  listingId: string,
  userId?: string | null,
): { ids: string[]; added: boolean } {
  const key = `${FAVORITES_KEY_PREFIX}.${scopeSuffix(userId)}`;
  const existing = readIdList(key);
  const exists = existing.includes(listingId);
  const next = exists
    ? existing.filter((id) => id !== listingId)
    : [listingId, ...existing].slice(0, MAX_FAVORITES);
  writeIdList(key, next);
  return { ids: next, added: !exists };
}

export function loadFootprintIds(userId?: string | null): string[] {
  return readIdList(`${FOOTPRINTS_KEY_PREFIX}.${scopeSuffix(userId)}`);
}

export function recordFootprintId(
  listingId: string,
  userId?: string | null,
): string[] {
  const trimmed = listingId.trim();
  if (!trimmed) return loadFootprintIds(userId);
  const key = `${FOOTPRINTS_KEY_PREFIX}.${scopeSuffix(userId)}`;
  const existing = readIdList(key).filter((id) => id !== trimmed);
  const next = [trimmed, ...existing].slice(0, MAX_FOOTPRINTS);
  writeIdList(key, next);
  return next;
}

export function clearFootprintIds(userId?: string | null): string[] {
  const key = `${FOOTPRINTS_KEY_PREFIX}.${scopeSuffix(userId)}`;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
  return [];
}
