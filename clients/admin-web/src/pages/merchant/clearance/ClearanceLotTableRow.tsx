import { formatShanghaiDate } from "../../../domain/dateTime";
import { formatMoneyFromCents } from "../../../domain/money";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { formatCategory } from "../../../components/ui";
import type { ClearanceLotRecord } from "../api/merchantClearanceApi";
import {
  conditionLabel,
  effectiveLotState,
  isLotExpired,
  lotVisualProduct,
  statusLabel,
  statusTone,
} from "./clearanceHelpers";

export interface ClearanceLotTableRowProps {
  lot: ClearanceLotRecord;
  lotNowMs: number;
  canReadInventory: boolean;
  canEdit: boolean;
  busy: boolean;
  categoryNameMap: ReadonlyMap<string, string>;
  supplierNameMap: ReadonlyMap<string, string>;
  onEdit: (lot: ClearanceLotRecord) => void;
  onSuspend: (lot: ClearanceLotRecord) => void;
  onResubmit: (lot: ClearanceLotRecord) => void;
}

/** 单个清仓批次表格行：完整展示商品主图、售卖模式、价格、库存、成色截止日、有效状态与行级操作。 */
export function ClearanceLotTableRow({
  lot,
  lotNowMs,
  canReadInventory,
  canEdit,
  busy,
  categoryNameMap,
  supplierNameMap,
  onEdit,
  onSuspend,
  onResubmit,
}: ClearanceLotTableRowProps) {
  const showStock = canReadInventory && lot.hasInventory;
  const available = showStock ? Math.max(0, lot.onHand - lot.reserved) : 0;
  const isDropship = lot.fulfillmentMode === "SUPPLIER_DROPSHIP";
  const supplierName = lot.supplierId
    ? (supplierNameMap.get(lot.supplierId) ?? "合作厂家")
    : "合作厂家";
  const state = effectiveLotState(lot, lotNowMs);

  return (
    <div className="supplier-table-row" onClick={() => onEdit(lot)}>
      <span className="offer-product-cell clearance-lot-main">
        <MerchantProductVisual product={lotVisualProduct(lot)} />
        <span>
          <b>{lot.title}</b>
          <small className="offer-meta-line">
            <span>
              {categoryNameMap.get(lot.category) ??
                formatCategory(lot.category)}{" "}
              ·{" "}
              {lot.saleMode === "TAKE_ALL"
                ? `含 ${lot.assets.length} 项物品`
                : `按${lot.assets[0]?.unit ?? "件"}售卖`}
            </span>
            {isDropship && (
              <i className="supplier-source-tag is-orange">
                代发 · {supplierName}
              </i>
            )}
          </small>
        </span>
      </span>
      <span>
        <i
          className={`supplier-source-tag ${
            lot.saleMode === "TAKE_ALL" ? "is-blue" : ""
          }`}
        >
          {lot.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"}
        </i>
        <small>{lot.negotiable ? "支持议价" : "一口价"}</small>
      </span>
      <span>
        <b>{formatMoneyFromCents(lot.unitOrLotPriceCents)}</b>
        <small>
          {lot.saleMode === "TAKE_ALL"
            ? "整批总价"
            : `每${lot.assets[0]?.unit ?? "件"}`}
        </small>
      </span>
      <span>
        {showStock ? (
          <>
            <b>可售 {available}</b>
            <small>
              锁定 {lot.reserved} · 已售 {lot.sold}
            </small>
          </>
        ) : (
          <>
            <b className="is-muted">—</b>
            <small>{canReadInventory ? "库存待同步" : "无库存权限"}</small>
          </>
        )}
      </span>
      <span>
        <b>{conditionLabel(lot.disclosure.condition)}</b>
        <small>
          截止 {formatShanghaiDate(lot.expiresAt) || "—"}
          {isLotExpired(lot, lotNowMs) && state !== "EXPIRED"
            ? " · 已过截止日"
            : ""}
        </small>
      </span>
      <span>
        <i className={`supplier-status-pill tone-${statusTone(state)}`}>
          {statusLabel(state)}
        </i>
        {lot.reviewReason && <small>{lot.reviewReason}</small>}
      </span>
      <span className="offer-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => onEdit(lot)}>
          编辑
        </button>
        {lot.listingState === "PUBLISHED" && (
          <button
            type="button"
            className="is-danger"
            disabled={!canEdit || busy}
            onClick={() => onSuspend(lot)}
          >
            {busy ? "处理中…" : "下架"}
          </button>
        )}
        {(lot.listingState === "SUSPENDED" ||
          lot.listingState === "REJECTED") && (
          <button
            type="button"
            disabled={!canEdit || busy}
            onClick={() => onResubmit(lot)}
          >
            {busy ? "提审中…" : "重新提审"}
          </button>
        )}
      </span>
    </div>
  );
}
