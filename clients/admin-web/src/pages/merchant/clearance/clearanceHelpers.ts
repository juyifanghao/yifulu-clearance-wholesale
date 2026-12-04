import {
  centsToYuan,
  multiplyYuanQtyToCents,
  parseYuanToCents,
} from "../../../domain/money";
import { parseShanghaiInputTime } from "../../../domain/dateTime";
import {
  parseIsoTimestampMs,
  resolveClearanceLotState,
  type ClearanceLotEffectiveState,
} from "../../../domain/clearanceValidity";
import type { Product, Quote } from "../../../types";
import type { ClearanceLotRecord } from "../api/merchantClearanceApi";

export type LotTab =
  | "all"
  | "published"
  | "expired"
  | "pending"
  | "suspended"
  | "rejected";

export const CONDITION_OPTIONS: Array<{
  code: string;
  label: string;
  pill: string;
  defaultDefects: string;
}> = [
  {
    code: "NEW_OVERSTOCK",
    label: "全新尾货",
    pill: "全新尾货",
    defaultDefects: "全新未拆封库存尾货，包装完好功能正常",
  },
  {
    code: "DISPLAY_SAMPLE",
    label: "门店撤场9成新",
    pill: "门店撤场9成新",
    defaultDefects: "门店撤场陈列样品，约9成新，通电功能正常",
  },
  {
    code: "USED_EQUIPMENT",
    label: "闲置设备",
    pill: "闲置设备",
    defaultDefects: "成色良好，正常商业使用痕迹，无结构性损坏",
  },
  {
    code: "OTHER",
    label: "轻微瑕疵",
    pill: "轻微瑕疵",
    defaultDefects: "外观有轻微使用划痕或外箱破损，不影响正常使用",
  },
  {
    code: "MIXED_ASSETS",
    label: "整店撤场打包",
    pill: "整店撤场打包",
    defaultDefects: "整店撤场打包物资，按清单现场清点交接",
  },
];

export const CLEARANCE_UNIT_PILLS = ["台", "件", "组", "套", "箱"];
export const EXPIRY_DAY_PILLS = [7, 15, 30, 60];
export const STANDARD_OWNERSHIP_DECLARATION =
  "商家承诺对处置物品享有合法完整处分权，无权属争议";

export const conditionLabel = (code: string) =>
  CONDITION_OPTIONS.find((item) => item.code === code)?.label ?? code;

export const lotVisualProduct = (lot: ClearanceLotRecord): Product => ({
  id: lot.lotId,
  listingId: lot.listingId,
  stockId: lot.stockId,
  title: lot.title,
  mode: "clearance",
  category: lot.category,
  merchantName: "",
  merchantId: lot.merchantId,
  price: centsToYuan(lot.unitOrLotPriceCents),
  stock: lot.hasInventory ? Math.max(0, lot.onHand - lot.reserved) : 0,
  sold: lot.hasInventory ? lot.sold : 0,
  updatedAt: "—",
  cover: "清",
  accent: "orange",
  condition: conditionLabel(lot.disclosure.condition),
  status: lot.listingState,
  imageUrl: lot.imageUrl,
});

export const effectiveLotState = (
  lot: Pick<
    ClearanceLotRecord,
    "listingState" | "effectiveState" | "expired" | "expiresAt"
  >,
  nowMs: number = Date.now(),
): ClearanceLotEffectiveState =>
  resolveClearanceLotState(lot, nowMs).effectiveState;

export const isLotExpired = (
  lot: Pick<
    ClearanceLotRecord,
    "listingState" | "effectiveState" | "expired" | "expiresAt"
  >,
  nowMs: number = Date.now(),
): boolean => resolveClearanceLotState(lot, nowMs).expired;

export const statusTone = (state: ClearanceLotEffectiveState) => {
  if (state === "PUBLISHED") return "green";
  if (state === "PENDING_REVIEW") return "orange";
  if (state === "REJECTED") return "red";
  return "gray";
};

export const statusLabel = (state: ClearanceLotEffectiveState) => {
  if (state === "PUBLISHED") return "在售";
  if (state === "EXPIRED") return "已过期";
  if (state === "PENDING_REVIEW") return "待审核";
  if (state === "REJECTED") return "已驳回";
  return "已下架";
};

export const fallbackMockLots = (
  products: Product[],
  merchantId: string,
  canReadInventory: boolean,
): ClearanceLotRecord[] =>
  products
    .filter((item) => item.mode === "clearance")
    .map((item) => ({
      lotId: item.id,
      listingId: item.listingId || item.id,
      stockId: item.stockId || item.id,
      merchantId: item.merchantId || merchantId,
      title: item.title,
      category: item.category,
      saleMode: item.saleMode === "TAKE_ALL" ? "TAKE_ALL" : "PIECE",
      assets: [
        {
          assetRef: `AST-${item.id.toUpperCase()}`,
          name: item.title,
          quantity: item.saleMode === "TAKE_ALL" ? 1 : Math.max(1, item.stock),
          unit: item.unit || "台",
        },
      ],
      unitOrLotPriceCents: parseYuanToCents(item.price) ?? 0,
      negotiable: true,
      disclosure: {
        condition: "USED_EQUIPMENT",
        defects: item.condition || "外观轻微使用痕迹，功能正常",
        manufactureYear: 2024,
        publicLocation: "深圳总仓",
        images: ["mock_evidence_1"],
        handoverTerms: "支持现场验机点交或物流直发",
        afterSalesTerms: "按披露现状交接，签收前可核验清单",
        policyVersion: "vNext-D-2026",
        ownershipDeclaration: STANDARD_OWNERSHIP_DECLARATION,
      },
      deliveryMethods: ["SHIP", "PICKUP"],
      deliveryFeeCents: 0,
      expiresAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
      fulfillmentMode:
        item.stockSource === "DROPSHIP"
          ? "SUPPLIER_DROPSHIP"
          : "COMPANY_WAREHOUSE",
      supplierId: item.stockSource === "DROPSHIP" ? "sup-demo-1" : "",
      supplierSkuCode: "",
      supplierCostCents: null,
      lotVersion: item.contentVersion ?? 0,
      listingState: item.status,
      listingVersion: item.listingVersion ?? 0,
      reviewReason: item.reason ?? "",
      publishedAt: null,
      hasInventory: canReadInventory,
      onHand: canReadInventory ? item.stock : 0,
      reserved: 0,
      sold: canReadInventory ? (item.sold ?? 0) : 0,
      inventoryVersion: item.inventoryVersion ?? 0,
      imageUrl: item.imageUrl,
    }));

const EXPLICIT_TZ_SUFFIX_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const PLAIN_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function resolveQuoteReplyExpiryMs(
  quote: Pick<Quote, "expires" | "expiresAtIso">,
  nowMs = Date.now(),
): number {
  const maximum = nowMs + 7 * 86400_000 - 120_000;
  const isoMs = parseIsoTimestampMs(quote.expiresAtIso);
  let candidateMs: number;
  if (typeof isoMs === "number" && Number.isFinite(isoMs)) {
    candidateMs = isoMs;
  } else {
    const rawExpires = (quote.expires ?? "").trim().replace(" ", "T");
    if (!rawExpires) {
      candidateMs = Number.NaN;
    } else if (EXPLICIT_TZ_SUFFIX_RE.test(rawExpires)) {
      candidateMs = Date.parse(rawExpires);
    } else if (PLAIN_DATE_ONLY_RE.test(rawExpires)) {
      candidateMs = parseShanghaiInputTime(`${rawExpires}T00:00:00`);
    } else {
      candidateMs = parseShanghaiInputTime(rawExpires);
    }
  }
  if (
    Number.isFinite(candidateMs) &&
    candidateMs > nowMs &&
    candidateMs <= maximum
  ) {
    return candidateMs;
  }
  return Math.min(maximum, nowMs + 3 * 86400_000);
}

export function computeQuoteReplyPreview(
  unitPriceInput: string,
  quantity: number,
  referencePrice: number,
): {
  goodsCents: number;
  totalYuan: number;
  discountFold: string;
} {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return { goodsCents: 0, totalYuan: 0, discountFold: "" };
  }
  const goodsCents = multiplyYuanQtyToCents(unitPriceInput, quantity);
  if (goodsCents === null || goodsCents <= 0) {
    return { goodsCents: 0, totalYuan: 0, discountFold: "" };
  }
  const totalYuan = centsToYuan(goodsCents);
  const effectiveUnitYuan = totalYuan / quantity;
  const discountFold =
    referencePrice > 0 &&
    effectiveUnitYuan > 0 &&
    effectiveUnitYuan < referencePrice
      ? ((effectiveUnitYuan / referencePrice) * 10)
          .toFixed(1)
          .replace(/\.0$/, "")
      : "";
  return { goodsCents, totalYuan, discountFold };
}
