import type { RefObject } from "react";
import { formatShanghaiDateTime } from "../../../domain/dateTime";
import { CopyId, Icon } from "../../../components/ui";
import type { PickupStationState } from "./shippingPageModel";

export function PickupVerificationStation({
  stationRef,
  readyPickupCount,
  canVerifyPickup,
  station,
  onCodeChange,
  onLookup,
  onResetPreview,
  handleStationConfirmHandover,
}: {
  stationRef: RefObject<HTMLElement | null>;
  readyPickupCount: number;
  canVerifyPickup: boolean;
  station: PickupStationState;
  onCodeChange: (value: string) => void;
  onLookup: () => void;
  onResetPreview: () => void;
  handleStationConfirmHandover: () => Promise<void> | void;
}) {
  const { code, lookupBusy, verifyBusy, preview, error } = station;

  return (
    <section
      ref={stationRef}
      className="pickup-station-banner"
      aria-label="到店自提核销台"
    >
      <div className="pickup-station-top">
        <div className="pickup-station-info">
          <span className="pickup-station-icon">
            <Icon name="shop" size={20} />
          </span>
          <div>
            <b>到店自提核销台</b>
            <small>
              {readyPickupCount > 0
                ? `待自提 ${readyPickupCount} 笔`
                : "扫码或输 8 位提货码"}
            </small>
          </div>
        </div>
        <div className="pickup-station-controls">
          <input
            value={code}
            maxLength={10}
            inputMode="numeric"
            disabled={!canVerifyPickup || lookupBusy || verifyBusy}
            onChange={(e) => onCodeChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onLookup();
              }
            }}
            placeholder="输入或扫码 8 位提货码（回车核查）"
            aria-label="自提核销台提货码"
          />
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canVerifyPickup || lookupBusy || verifyBusy}
            title={canVerifyPickup ? undefined : "当前岗位无自提核销权限"}
            onClick={onLookup}
          >
            {lookupBusy ? "核查中…" : "核查提货单"}
          </button>
        </div>
      </div>

      {error && (
        <div className="supplier-inline-error pickup-station-error" role="alert">
          <Icon name="alert" size={15} />
          <span>{error}</span>
        </div>
      )}

      {preview && (
        <div
          className="pickup-preview-card"
          role="region"
          aria-label="待交付商品核对卡片"
        >
          <div className="pickup-preview-head">
            <div className="pickup-preview-meta">
              <span>
                订单 <CopyId id={preview.orderId} />
              </span>
              <b>
                提货人：{preview.receiver || "自提客户"}
                {preview.phone && preview.phone !== "—"
                  ? ` · ${preview.phone}`
                  : ""}
              </b>
              <small>
                自提点：{preview.pickupLocation || "门店自提处"}
                {preview.pickupExpiresAt
                  ? ` · 有效期至 ${formatShanghaiDateTime(preview.pickupExpiresAt)}`
                  : ""}
              </small>
            </div>
            <span
              className={`supplier-status-pill ${
                preview.willCompleteOrder ? "tone-green" : "tone-blue"
              }`}
            >
              {preview.willCompleteOrder
                ? "核销后整单完结"
                : "分批提货 · 本次核销后订单仍有未结明细"}
            </span>
          </div>

          <div className="pickup-preview-lines">
            {preview.lines.map((line) => (
              <div className="pickup-preview-line" key={line.lineId}>
                <b>{line.title}</b>
                <span>
                  本次交付 <strong>{line.shipmentQty}</strong> 件 / 订购总件数{" "}
                  {line.orderedQty} 件
                  {line.receivedQty > 0
                    ? `（此前已交接 ${line.receivedQty} 件）`
                    : ""}
                </span>
              </div>
            ))}
          </div>

          <div className="pickup-preview-actions">
            <button
              type="button"
              className="supplier-outline-button"
              disabled={verifyBusy}
              onClick={onResetPreview}
            >
              重新输入
            </button>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={verifyBusy || !canVerifyPickup}
              onClick={() => void handleStationConfirmHandover()}
            >
              {verifyBusy ? "核销交接中…" : "确认当面交付并核销"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
