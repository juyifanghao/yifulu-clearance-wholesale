import { useEffect, useState } from "react";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type { Product } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import {
  adjustMerchantStock,
  loadInventoryItem,
  type InventorySnapshot,
} from "../api/merchantListingApi";
import { SupplierDrawer } from "../shared";
import { STOCK_DELTA_PILLS, STOCK_REASON_PILLS } from "./offerHelpers";

export function StockAdjustDrawer({
  product,
  canAdjust,
  onClose,
  onAdjusted,
}: {
  product: Product;
  canAdjust: boolean;
  onClose: () => void;
  onAdjusted: (snapshot: InventorySnapshot) => Promise<void> | void;
}) {
  const stockId = product.stockId || product.offerId || product.id;
  const [snapshot, setSnapshot] = useState<InventorySnapshot>(() => ({
    id: stockId,
    version: product.inventoryVersion ?? 0,
    merchantId: product.merchantId,
    onHand: product.stock,
    reserved: 0,
    sold: product.sold ?? 0,
    refundRestockQuota: product.refundRestockQuota ?? 0,
    replenishable: product.replenishable ?? product.mode !== "clearance",
  }));
  const [loadingSnap, setLoadingSnap] = useState(() => api.isLive());
  const [direction, setDirection] = useState<"ADD" | "SUB">("ADD");
  const [quantity, setQuantity] = useState("50");
  const [reason, setReason] = useState("新批次到货入库");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const dirty =
    direction !== "ADD" || quantity !== "50" || reason !== "新批次到货入库";

  useEffect(() => {
    if (!api.isLive()) return;
    let cancelled = false;
    setLoadingSnap(true);
    loadInventoryItem(stockId)
      .then((item) => {
        if (!cancelled) setSnapshot(item);
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(formatMerchantError(cause, "读取实时库存失败"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSnap(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stockId]);

  const submit = async () => {
    if (!canAdjust) {
      setError("当前账号没有库存调整权限");
      return;
    }
    const num = Number(quantity);
    if (!Number.isInteger(num) || num <= 0) {
      setError("调整数量必须为正整数");
      return;
    }
    const delta = direction === "ADD" ? num : -num;
    if (direction === "ADD" && !snapshot.replenishable) {
      setError("该库存项不支持补货增加");
      return;
    }
    if (snapshot.onHand + delta < snapshot.reserved) {
      setError(
        `扣减后实物在库（${snapshot.onHand + delta}）不能低于买家已锁定的待发库存（${snapshot.reserved}）`,
      );
      return;
    }
    if (!reason.trim()) {
      setError("请选择或填写库存变动原因");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const updated = api.isLive()
        ? await adjustMerchantStock({
            stockId: snapshot.id,
            expectedVersion: snapshot.version,
            delta,
            reason: reason.trim(),
          })
        : {
            ...snapshot,
            version: snapshot.version + 1,
            onHand: snapshot.onHand + delta,
          };
      await onAdjusted(updated);
    } catch (cause) {
      setError(formatMerchantError(cause, "库存调整失败"));
    } finally {
      setBusy(false);
    }
  };

  const available = Math.max(0, snapshot.onHand - snapshot.reserved);
  const nextAvailable =
    Number.isInteger(Number(quantity)) && Number(quantity) > 0
      ? Math.max(
          0,
          snapshot.onHand +
            (direction === "ADD" ? Number(quantity) : -Number(quantity)) -
            snapshot.reserved,
        )
      : null;

  return (
    <SupplierDrawer
      title="快捷调整库存"
      subtitle={product.title}
      dirty={dirty}
      busy={busy}
      onClose={onClose}
      className="quote-editor-drawer stock-adjust-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="merchant-stat-boxes">
          <div>
            <span>实物在库</span>
            <b>{loadingSnap ? "…" : snapshot.onHand.toLocaleString()}</b>
          </div>
          <div>
            <span>锁定待发</span>
            <b>{loadingSnap ? "…" : snapshot.reserved.toLocaleString()}</b>
          </div>
          <div>
            <span>当前可售</span>
            <b className="is-accent">
              {loadingSnap ? "…" : available.toLocaleString()}
            </b>
          </div>
          <div>
            <span>调整后可售</span>
            <b className="is-accent">
              {nextAvailable != null
                ? `${nextAvailable.toLocaleString()} ${product.unit ?? "件"}`
                : "—"}
            </b>
          </div>
        </div>

        <div className="quote-editor-section">
          <h3>一键选择变动原因</h3>
          <div className="quick-pill-bar mb-10">
            {STOCK_REASON_PILLS.map((item) => (
              <button
                type="button"
                key={item.label}
                className={`quick-pill ${
                  reason === item.text && direction === item.dir
                    ? "is-active"
                    : ""
                }`}
                onClick={() => {
                  setDirection(item.dir);
                  setReason(item.text);
                }}
              >
                {item.dir === "ADD" ? `+ ${item.label}` : `- ${item.label}`}
              </button>
            ))}
          </div>

          <div className="quote-mode-options">
            <label>
              <input
                type="radio"
                checked={direction === "ADD"}
                onChange={() => setDirection("ADD")}
              />
              <i />
              <span>增加入库（+）</span>
            </label>
            <label>
              <input
                type="radio"
                checked={direction === "SUB"}
                onChange={() => setDirection("SUB")}
              />
              <i />
              <span>盘亏核减（-）</span>
            </label>
          </div>

          <div className="quote-field-grid">
            <div className="supplier-form-field supplier-field-span-2">
              <span>
                本次{direction === "ADD" ? "入库补货" : "盘亏核减"}数量{" "}
                <em>*</em>
              </span>
              <div className="supplier-suffix-input">
                <input
                  value={quantity}
                  inputMode="numeric"
                  onChange={(e) => setQuantity(e.target.value)}
                  aria-label="本次调整数量"
                />
                <i>{product.unit ?? "件"}</i>
              </div>
              <div className="quick-pill-bar">
                {STOCK_DELTA_PILLS.map((deltaVal) => (
                  <button
                    type="button"
                    key={deltaVal}
                    className={`quick-pill ${
                      Number(quantity) === deltaVal ? "is-active" : ""
                    }`}
                    onClick={() => setQuantity(String(deltaVal))}
                  >
                    {direction === "ADD" ? `+${deltaVal}` : `-${deltaVal}`}
                  </button>
                ))}
              </div>
            </div>

            <label className="supplier-form-field supplier-field-span-2">
              <span>
                变动备注 <em>*</em>
              </span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="例如：新批次到货入库 / 仓库盘点核减"
                aria-label="库存调整原因"
              />
            </label>
          </div>
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={busy}
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="supplier-primary-button"
          disabled={!canAdjust || loadingSnap || busy}
          onClick={() => void submit()}
        >
          {busy ? "提交中…" : "确认更新库存"}
        </button>
      </div>
    </SupplierDrawer>
  );
}
