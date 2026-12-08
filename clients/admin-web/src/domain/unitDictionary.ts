export const UNIT_MAX_LENGTH = 30;

/**
 * 常用行业扩展计价单位字典（Issue #325）：
 * 覆盖重量/体积、长度/面积、包装/整装单位，供批发与清仓发布一键选用。
 */
export const EXTENDED_INDUSTRY_UNITS: readonly string[] = [
  "公斤",
  "kg",
  "吨",
  "米",
  "平方米",
  "升",
  "打",
  "条",
  "张",
  "片",
  "双",
  "桶",
  "瓶",
  "袋",
  "盒",
  "托",
];

export const CUSTOM_UNIT_INPUT_HINT =
  "支持直接输入任意自定义计价单位（≤30字符），如 公斤、米、平方米、托、桶；同一类商品请固定单一写法（如统一用 kg 或 公斤），避免混批/对账口径分裂。";

const RECENT_CUSTOM_UNITS_PREFIX = "yifulu.recentUnits";
const MAX_RECENT_UNITS = 6;

function storageKey(scope: string): string {
  return `${RECENT_CUSTOM_UNITS_PREFIX}.${scope}`;
}

/** 读取当前工作台最近使用过的自定义计价单位 */
export function readRecentCustomUnits(
  scope: string,
  builtInUnits: readonly string[] = [],
): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(storageKey(scope));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const builtInSet = new Set(builtInUnits);
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item.length <= UNIT_MAX_LENGTH && !builtInSet.has(item))
      .slice(0, MAX_RECENT_UNITS);
  } catch {
    return [];
  }
}

/** 记录商家刚输入的自定义计价单位（自动去重并保留最近 6 个） */
export function saveRecentCustomUnit(
  unit: string,
  scope: string,
  builtInUnits: readonly string[] = [],
): string[] {
  const normalized = unit.trim().slice(0, UNIT_MAX_LENGTH);
  const current = readRecentCustomUnits(scope, builtInUnits);
  if (!normalized || builtInUnits.includes(normalized)) {
    return current;
  }
  const next = [normalized, ...current.filter((item) => item !== normalized)].slice(
    0,
    MAX_RECENT_UNITS,
  );
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(storageKey(scope), JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}
