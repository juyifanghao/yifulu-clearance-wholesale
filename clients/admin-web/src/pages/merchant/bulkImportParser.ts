import { parseYuanToCents as parseAuthoritativeYuanToCents } from "../../domain/money";
import type {
  ClearanceImportRowDTO,
  DeliveryMethod,
  TierRequestDTO,
  WholesaleImportRowDTO,
} from "../../generated/contracts";

export const MAX_BULK_IMPORT_ROWS = 50;

export interface BulkParseError {
  rowIndex: number;
  message: string;
}

export interface ParsedBulkResult<T> {
  rows: T[];
  parseErrors: BulkParseError[];
  totalDataRows: number;
}

export const WHOLESALE_CSV_TEMPLATE = [
  "skuCode,title,category,unit,minOrderQty,purchaseStep,tiers,deliveryMethods,deliveryFeeYuan,stock,images,description,spuId",
  "SKU-2026-001,加厚瓦楞打包纸箱 40x30x25cm,GENERAL,箱,10,5,1:12.50;10:10.80;50:9.50,SHIP|PICKUP,0,500,,工厂直供五层加厚纸箱支持同店混批,SPU-BOX-40",
  "SKU-2026-002,透明高粘封箱胶带 60mmx100m,GENERAL,卷,20,10,1:4.20;20:3.60;100:3.10,SHIP,15,1200,,高粘耐磨封箱胶带整箱发货,SPU-TAPE-60",
].join("\n");

export const VALID_DISCLOSURE_CONDITIONS = [
  "NEW_OVERSTOCK",
  "DISPLAY_SAMPLE",
  "USED_EQUIPMENT",
  "MIXED_ASSETS",
  "OTHER",
] as const;

export const DEFAULT_CLEARANCE_CONDITION = "USED_EQUIPMENT";

const VALID_DISCLOSURE_CONDITION_SET = new Set<string>(
  VALID_DISCLOSURE_CONDITIONS,
);

export const CLEARANCE_CSV_TEMPLATE = [
  "title,category,saleMode,assetRef,assetName,assetQty,assetUnit,priceYuan,negotiable,condition,publicLocation,defects,handoverTerms,afterSalesTerms,deliveryMethods,deliveryFeeYuan,expiresAt,images",
  "某食品厂搬迁清仓商用立式冷柜,GENERAL,PIECE,ASSET-FRIDGE-01,双门商用不锈钢冷柜,5,台,2800.00,true,USED_EQUIPMENT,江苏苏州工业园区仓库,机身侧面轻微使用划痕制冷正常,支持预约看货现场通电验收自提,二手清仓设备验货交接后无商业质保,PICKUP|SHIP,0,2027-06-30T16:00:00Z,",
  "办公园区退租整批人体工学办公椅,GENERAL,TAKE_ALL,ASSET-CHAIR-LOT01,网布人体工学办公椅,60,把,9600.00,true,DISPLAY_SAMPLE,浙江杭州滨江园区B栋,九成新少量扶手磨损已集中码放,需整批提走可协助联系货车装车,整批明示现状处置交接签收为准,PICKUP,0,2027-06-30T16:00:00Z,",
].join("\n");

/**
 * 解析 CSV 或从 Excel 直接复制粘贴的制表符（TSV）表格文本。
 * 支持 UTF-8 BOM、CRLF/LF 换行以及 RFC-4180 双引号包裹字段。
 */
export function parseDelimitedTable(rawText: string): string[][] {
  const cleaned = String(rawText || "").replace(/^\uFEFF/, "");
  if (!cleaned.trim()) return [];

  const firstNonEmptyLine =
    cleaned
      .split(/\r?\n/)
      .find((line) => line.trim().length > 0) ?? "";
  const tabCount = (firstNonEmptyLine.match(/\t/g) || []).length;
  const commaCount = (firstNonEmptyLine.match(/,/g) || []).length;
  const delimiter = tabCount > 0 && tabCount >= commaCount ? "\t" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") {
        i += 1;
      }
      row.push(field.trim());
      field = "";
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else if (ch === "\n") {
      row.push(field.trim());
      field = "";
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function parseNonNegativeYuanField(raw: string): number | null {
  const normalized = String(raw || "").trim().replace(/^[¥￥]/, "");
  if (!normalized) return null;
  const cents = parseAuthoritativeYuanToCents(normalized);
  if (cents === null || cents < 0) return null;
  return cents;
}

function parsePositiveInt(raw: string, fallback?: number): number | null {
  const s = String(raw || "").trim();
  if (!s) return fallback ?? null;
  if (!/^\d+$/.test(s)) return null;
  const n = Number.parseInt(s, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseNonNegativeInt(raw: string, fallback?: number): number | null {
  const s = String(raw || "").trim();
  if (!s) return fallback ?? null;
  if (!/^\d+$/.test(s)) return null;
  const n = Number.parseInt(s, 10);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function parseDeliveryMethods(
  raw: string,
  fallback: DeliveryMethod[],
): DeliveryMethod[] | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [...fallback];
  const parts = trimmed
    .split(/[|,;/\s]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const valid: DeliveryMethod[] = [];
  for (const p of parts) {
    if (p !== "SHIP" && p !== "PICKUP") {
      return null;
    }
    if (!valid.includes(p)) {
      valid.push(p);
    }
  }
  return valid.length > 0 ? valid : null;
}

function parseImageIds(raw: string, fallbackIds?: string[]): string[] {
  const parts = String(raw || "")
    .split(/[|;,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length > 0) return parts;
  return (fallbackIds ?? []).filter((id) => id.trim().length > 0);
}

function parseTiers(raw: string): TierRequestDTO[] | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  if (/^\d+(?:\.\d{1,2})?$/.test(text)) {
    const cents = parseNonNegativeYuanField(text);
    if (cents === null || cents <= 0) return null;
    return [{ threshold: 1, unitPriceCents: cents }];
  }
  const segments = text
    .split(/[;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return null;
  const tiers: TierRequestDTO[] = [];
  for (const seg of segments) {
    const pair = seg.split(/[:：]/).map((s) => s.trim());
    if (pair.length !== 2) return null;
    const threshold = parsePositiveInt(pair[0]);
    const cents = parseNonNegativeYuanField(pair[1]);
    if (threshold === null || cents === null || cents <= 0) return null;
    tiers.push({ threshold, unitPriceCents: cents });
  }
  return tiers;
}

function isWholesaleHeaderRow(cells: string[]): boolean {
  const first = (cells[0] || "").toLowerCase();
  return (
    first === "skucode" ||
    first === "sku" ||
    first.includes("货号") ||
    first.includes("sku编码")
  );
}

function isClearanceHeaderRow(cells: string[]): boolean {
  const first = (cells[0] || "").toLowerCase();
  const second = (cells[1] || "").toLowerCase();
  return (
    first === "title" ||
    first.includes("标题") ||
    second === "category" ||
    second.includes("类目")
  );
}

export function parseWholesaleImportText(
  rawText: string,
  options?: { defaultImageIds?: string[]; defaultCategory?: string },
): ParsedBulkResult<WholesaleImportRowDTO> {
  const table = parseDelimitedTable(rawText);
  if (table.length === 0) {
    return { rows: [], parseErrors: [], totalDataRows: 0 };
  }
  const dataRows = isWholesaleHeaderRow(table[0]) ? table.slice(1) : table;
  const rows: WholesaleImportRowDTO[] = [];
  const parseErrors: BulkParseError[] = [];

  if (dataRows.length > MAX_BULK_IMPORT_ROWS) {
    parseErrors.push({
      rowIndex: MAX_BULK_IMPORT_ROWS + 1,
      message: `单次最多导入 ${MAX_BULK_IMPORT_ROWS} 行，当前共 ${dataRows.length} 行，请分批粘贴`,
    });
  }

  for (let i = 0; i < dataRows.length; i += 1) {
    const rowIndex = i + 1;
    const cells = dataRows[i];
    const skuCode = (cells[0] || "").trim();
    const title = (cells[1] || "").trim();
    const category = (cells[2] || options?.defaultCategory || "").trim();
    const unit = (cells[3] || "件").trim();
    const minOrderQty = parsePositiveInt(cells[4], 1);
    const purchaseStep = parsePositiveInt(cells[5], 1);
    const tiers = parseTiers(cells[6] || "");
    const deliveryMethods = parseDeliveryMethods(cells[7] || "", ["SHIP"]);
    const deliveryFeeCents = parseNonNegativeYuanField(cells[8] || "0");
    const stock = parseNonNegativeInt(cells[9], 0);
    const images = parseImageIds(cells[10] || "", options?.defaultImageIds);
    const description = (cells[11] || title || "源头批发直供").trim();
    const spuId = (cells[12] || skuCode).trim();

    let rowHasError = false;
    if (!skuCode || !title) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message: "第 " + rowIndex + " 行缺少必填字段：SKU 编码或商品标题",
      });
    }
    if (!tiers) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message:
          "第 " +
          rowIndex +
          " 行阶梯价格格式无效（示例：1:12.50;10:10.00）",
      });
    }
    if (
      minOrderQty === null ||
      purchaseStep === null ||
      stock === null ||
      deliveryFeeCents === null
    ) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message: "第 " + rowIndex + " 行起批量、步进、库存或运费数字格式错误",
      });
    }
    if (deliveryMethods === null) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message: "第 " + rowIndex + " 行交付方式格式错误（仅支持快递或自提）",
      });
    }

    if (
      !rowHasError &&
      minOrderQty !== null &&
      purchaseStep !== null &&
      tiers !== null &&
      deliveryMethods !== null &&
      deliveryFeeCents !== null &&
      stock !== null
    ) {
      rows.push({
        spuId: spuId || skuCode,
        skuCode,
        title,
        category,
        unit,
        minOrderQty,
        purchaseStep,
        tiers,
        mixedGroupId: "",
        deliveryMethods,
        deliveryFeeCents,
        description,
        images,
        stock,
        specs: {},
      });
    }
  }

  return { rows, parseErrors, totalDataRows: dataRows.length };
}

export function parseClearanceImportText(
  rawText: string,
  options?: {
    defaultImageIds?: string[];
    defaultCategory?: string;
    defaultExpiresAt?: string;
  },
): ParsedBulkResult<ClearanceImportRowDTO> {
  const table = parseDelimitedTable(rawText);
  if (table.length === 0) {
    return { rows: [], parseErrors: [], totalDataRows: 0 };
  }
  const dataRows = isClearanceHeaderRow(table[0]) ? table.slice(1) : table;
  const rows: ClearanceImportRowDTO[] = [];
  const parseErrors: BulkParseError[] = [];

  if (dataRows.length > MAX_BULK_IMPORT_ROWS) {
    parseErrors.push({
      rowIndex: MAX_BULK_IMPORT_ROWS + 1,
      message: `单次最多导入 ${MAX_BULK_IMPORT_ROWS} 行，当前共 ${dataRows.length} 行，请分批粘贴`,
    });
  }

  const fallbackExpiry =
    options?.defaultExpiresAt ||
    new Date(Date.now() + 30 * 86400 * 1000).toISOString();

  for (let i = 0; i < dataRows.length; i += 1) {
    const rowIndex = i + 1;
    const cells = dataRows[i];
    const title = (cells[0] || "").trim();
    const category = (cells[1] || options?.defaultCategory || "").trim();
    const saleMode = (cells[2] || "PIECE").trim().toUpperCase();
    const assetRef = (cells[3] || "").trim();
    const assetName = (cells[4] || title).trim();
    const assetQty = parsePositiveInt(cells[5], 1);
    const assetUnit = (cells[6] || "件").trim();
    const priceCents = parseNonNegativeYuanField(cells[7] || "");
    const negotiableRaw = (cells[8] || "false").trim().toLowerCase();
    const negotiable =
      negotiableRaw === "true" ||
      negotiableRaw === "1" ||
      negotiableRaw === "是" ||
      negotiableRaw === "yes";
    const condition = (cells[9] || DEFAULT_CLEARANCE_CONDITION)
      .trim()
      .toUpperCase();
    const publicLocation = (cells[10] || "卖家仓库").trim();
    const defects = (cells[11] || "明示清仓货源，以现场核验与图文披露为准").trim();
    const handoverTerms = (cells[12] || "支持预约看货与现场交接验收").trim();
    const afterSalesTerms = (cells[13] || "企业清仓商品按交接验收结果履约").trim();
    const deliveryMethods = parseDeliveryMethods(cells[14] || "", [
      "PICKUP",
      "SHIP",
    ]);
    const deliveryFeeCents = parseNonNegativeYuanField(cells[15] || "0");
    const expiresAt = (cells[16] || fallbackExpiry).trim();
    const images = parseImageIds(cells[17] || "", options?.defaultImageIds);

    let rowHasError = false;
    if (!title || !assetRef) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message: "第 " + rowIndex + " 行缺少必填字段：标题或资产编号",
      });
    }
    if (saleMode !== "PIECE" && saleMode !== "TAKE_ALL") {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message: "第 " + rowIndex + " 行销售模式无效（仅支持按件零售或整批打包）",
      });
    }
    if (!VALID_DISCLOSURE_CONDITION_SET.has(condition)) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message:
          "第 " +
          rowIndex +
          " 行商品成色无效（仅支持全新尾货、展示样机、二手设备、混合资产或其他对应枚举值）",
      });
    }
    if (priceCents === null || priceCents <= 0) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message: "第 " + rowIndex + " 行清仓价格无效（单位：元，须大于 0）",
      });
    }
    if (assetQty === null || deliveryFeeCents === null) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message: "第 " + rowIndex + " 行资产数量或运费格式错误",
      });
    }
    if (deliveryMethods === null) {
      rowHasError = true;
      parseErrors.push({
        rowIndex,
        message: "第 " + rowIndex + " 行交付方式格式错误（仅支持快递或自提）",
      });
    }

    if (
      !rowHasError &&
      assetQty !== null &&
      priceCents !== null &&
      deliveryMethods !== null &&
      deliveryFeeCents !== null
    ) {
      rows.push({
        title,
        category,
        saleMode,
        assets: [
          {
            assetRef,
            name: assetName,
            quantity: assetQty,
            unit: assetUnit,
          },
        ],
        priceCents,
        negotiable,
        disclosure: {
          condition,
          defects,
          manufactureYear: null,
          publicLocation,
          images,
          handoverTerms,
          afterSalesTerms,
          policyVersion: "v1",
          ownershipDeclaration: "卖家承诺合法拥有处置权",
        },
        deliveryMethods,
        deliveryFeeCents,
        expiresAt,
      });
    }
  }

  return { rows, parseErrors, totalDataRows: dataRows.length };
}
